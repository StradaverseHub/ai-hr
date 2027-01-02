/** Board 77cc26d7 — THE owner of two questions every time-based pay line asks, for many employees and companies at once:
 *  - which dates of a payroll month does a type of transaction cover (the cut-off period of the employee's own Payroll Policy,
 *    else of the company, else the calendar month);
 *  - on which of those dates does this company pay this employee (the days it employed them, inside their payroll tenure and
 *    outside a Payroll Exclusion).
 *
 * The payroll run asks for one company (core/payroll.ts, attendance-deduction.ts); Attendance Payroll Results asks for the
 * employees of a page, who can belong to several. Both get the answer here, so a screen can never count a day that Payroll
 * leaves out. A fixed number of statements, whatever the number of employees or companies. */
import type {Tx} from '../../db/client';
import {companyPayrollConfig,type CutOffType} from '../../db/schema';
import {anyUuid} from '../../db/sql-arrays';
import {companySegmentsForPeriodBulk} from '../../core/employment-company';
import {payrollExclusionWindowsByCompanyTx} from '../../core/payroll-exclusion';
import {resolveAssignedPoliciesTx} from '../../core/payroll-policy';
import {cutOffWindowFor,type CompanyCutOffConfig} from '../../core/payroll-policy-config';
import {monthBoundsOf,paidStretches,windowOverlaps} from '../../lib/payroll-exclusion-dates';

/** One employee as one company's payroll sees them. Somebody who moved company in the month is two of these. */
export type PayrollPair={employmentId:string;companyId:string};
export const payrollPairKey=(pair:PayrollPair)=>`${pair.employmentId}|${pair.companyId}`;
export type PaidPeriod={start:string;end:string};
const later=(a:string,b:string)=>a>b?a:b,earlier=(a:string,b:string|null)=>b!==null&&b<a?b:a;

async function cutOffConfigsTx(tx:Tx,companyIds:readonly string[]):Promise<Map<string,CompanyCutOffConfig>>{
 return new Map((await tx.select({companyId:companyPayrollConfig.companyId,cutOffDay:companyPayrollConfig.cutOffDay,overtimeCutOffDay:companyPayrollConfig.overtimeCutOffDay,
   claimCutOffDay:companyPayrollConfig.claimCutOffDay,unpaidLeaveCutOffDay:companyPayrollConfig.unpaidLeaveCutOffDay,attendanceCutOffDay:companyPayrollConfig.attendanceCutOffDay})
  .from(companyPayrollConfig).where(anyUuid(companyPayrollConfig.companyId,[...new Set(companyIds)]))).map(({companyId,...days})=>[companyId,days satisfies CompanyCutOffConfig] as const));
}
/** The companies' own cut-off period of a month, before any Payroll Policy of an employee: null where these companies differ. One
 * statement for every month and type that is asked afterwards; the choices of a filter and the dates a close starts from, never the
 * dates of a pay line. */
export async function companyCutOffPeriodsTx(tx:Tx,companyIds:readonly string[]):Promise<(type:CutOffType,payPeriod:string,among?:readonly string[])=>PaidPeriod|null>{
 const all=[...new Set(companyIds)],configs=all.length?await cutOffConfigsTx(tx,all):new Map<string,CompanyCutOffConfig>();
 return (type,payPeriod,among=all)=>{const own=among.map(id=>cutOffWindowFor(type,null,configs.get(id)??null,payPeriod));
  return own.length&&own.every(period=>period.start===own[0].start&&period.end===own[0].end)?own[0]:null;};
}

/** Each pair's own cut-off period of `payPeriod`, for each type asked, by payrollPairKey. */
export async function employmentCutOffPeriodsTx<T extends CutOffType>(tx:Tx,p:{pairs:readonly PayrollPair[];payPeriod:string;types:readonly T[]}):Promise<Map<string,Record<T,PaidPeriod>>>{
 const out=new Map<string,Record<T,PaidPeriod>>();if(!p.pairs.length)return out;
 const configs=await cutOffConfigsTx(tx,p.pairs.map(pair=>pair.companyId));
 const policies=await resolveAssignedPoliciesTx(tx,p.pairs.map(pair=>pair.employmentId));
 for(const pair of p.pairs){
  const policy=policies.get(pair.employmentId)?.config??null,config=configs.get(pair.companyId)??null;
  out.set(payrollPairKey(pair),Object.fromEntries(p.types.map(type=>[type,cutOffWindowFor(type,policy,config,p.payPeriod)])) as Record<T,PaidPeriod>);
 }
 return out;
}

/** An employee with the facts that bound their payroll days: `terminatedOn` is the last day of payroll (payrollEmploymentEnd).
 * `employedUntil`: the recorded end of the employment itself, where the caller has read it; it is read here for those who have not. */
export type PaidDaysEmployee={employmentId:string;currentCompanyId:string;hiredOn:string;terminatedOn:string|null;employedUntil?:string|null};
export type CompanyPaidDays=PayrollPair&{
 /** The last day of the calendar month that this company employed and paid them: the day their price is read on. */
 lastDay:string;
 /** A Payroll Exclusion of this company takes some of the dates asked out of its pay. */
 excluded:(period:PaidPeriod)=>boolean;
 /** The dates of `period` this company pays, in order. */
 within:(period:PaidPeriod)=>{from:string;to:string}[]};
/** The days each of these companies pays each employee, by payrollPairKey. A company that employed them on no day of the calendar
 * month is absent: its payroll of the month does not include them, and neither is somebody whose payroll ended before the month.
 * `from` and `to` bound every period that will be asked. */
export async function companyPaidDaysTx(tx:Tx,p:{employees:readonly PaidDaysEmployee[];companyIds:readonly string[];payPeriod:string;from:string;to:string}):Promise<Map<string,CompanyPaidDays>>{
 const out=new Map<string,CompanyPaidDays>(),month=monthBoundsOf(p.payPeriod),companies=new Set(p.companyIds);
 const employees=p.employees.filter(row=>row.hiredOn<=month.end&&(row.terminatedOn===null||row.terminatedOn>=month.start));if(!employees.length||!companies.size)return out;
 const ids=employees.map(row=>row.employmentId),from=earlier(p.from,month.start),to=later(p.to,month.end);
 const tenure=employees.flatMap(({employmentId,hiredOn,employedUntil})=>employedUntil===undefined?[]:[[employmentId,{hiredOn,terminatedOn:employedUntil}] as const]);
 const segments=await companySegmentsForPeriodBulk(tx,ids,from,to,new Map(employees.map(row=>[row.employmentId,row.currentCompanyId])),tenure.length===employees.length?new Map(tenure):undefined);
 const excluded=await payrollExclusionWindowsByCompanyTx(tx,{companyIds:[...companies],employmentIds:ids,from,to});
 for(const row of employees)for(const [companyId,own] of Map.groupBy((segments.get(row.employmentId)??[]).filter(segment=>companies.has(segment.companyId)),segment=>segment.companyId)){
  const last=own.filter(segment=>segment.from<=month.end&&segment.to>=month.start).at(-1);if(!last)continue;
  const pair={employmentId:row.employmentId,companyId},windows=excluded.get(payrollPairKey(pair))??[];
  const employed=(period:PaidPeriod)=>{if(period.start<from||period.end>to)throw new RangeError('The period lies outside the dates that were read.');
   return own.flatMap(segment=>{const start=later(later(segment.from,period.start),row.hiredOn),end=earlier(earlier(segment.to,period.end),row.terminatedOn);return start<=end?[{from:start,to:end}]:[];});};
  out.set(payrollPairKey(pair),{...pair,lastDay:earlier(earlier(month.end,last.to),row.terminatedOn),
   excluded:period=>employed(period).some(span=>windows.some(window=>windowOverlaps(window,span.from,span.to))),
   within:period=>employed(period).flatMap(span=>paidStretches(span.from,span.to,windows))});
 }
 return out;
}
