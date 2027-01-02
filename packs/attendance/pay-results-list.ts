/** Board 77cc26d7 — the reads behind Attendance Payroll Results: one page of employees with their results, one employee, the
 * dates of one employee, and the approved overtime that Payroll does not have. The results themselves come from
 * attendancePayResultsTx; this file decides only in which companies, and who is on the page. Filters, order and counts are made in the
 * database, under the reader's own access, and a page is a fixed number of statements (docs/SCALE-AND-RELEASE-RULES.md rules 1 to 3). */
import {and,asc,desc,eq,inArray,isNull,lte,or,sql,type SQL} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {assignment,company,department,employment,person} from '../../db/schema';
import {uuidArrayParam} from '../../db/sql-arrays';
import {employedByAnyCompanyDuring} from '../../core/employment-company';
import {employmentSearchNarrowingTx} from '../../core/employment-search';
import {isModuleEnabled} from '../../core/entitlements';
import {withAttendanceTenant} from '../../core/module-gate';
import {adminCompaniesTx,currentAssignmentJoin} from '../../core/read';
import type {AttendancePayResult} from '../../lib/attendance-pay-results';
import {isStatementTimeout} from '../../lib/db-error';
import {organisationFilterChoices} from '../../lib/organisation-choice-label';
import {cappedTotal,keysetReadLimit,keysetSlice,listCountCap,type KeysetPageQuery,type KeysetRead} from '../../lib/pagination';
import {monthBoundsOf} from '../../lib/payroll-exclusion-dates';
import {addMonths} from '../../lib/roster-month';
import {companyCutOffPeriodsTx,companyPaidDaysTx,employmentCutOffPeriodsTx,payrollEmploymentEnd,payrollPairKey} from '../payroll/service';
import {attendancePayMonthsFor,attendancePayResultsTx} from './pay-results';

/** The most employees one page reads: every employee on it costs the work of a month of attendance. */
export const ATTENDANCE_PAY_PAGE_MAX=200;
export type AttendancePayFilter={
 /** The companies asked for. Each read keeps those where the reader is an HR administrator (attendancePayCompaniesTx). */
 companyIds:readonly string[];payMonth:string;from?:string;to?:string;departmentId?:string;q?:string;
 /** Only employees with approved overtime that was not sent to Payroll. */
 unsentOnly?:boolean};
export type AttendancePayEmployee={employmentId:string;name:string;employeeCode:string|null;department:string|null};
export type AttendancePayListRow=AttendancePayEmployee&{results:AttendancePayResult[]};
const MONTH=/^\d{4}-(0[1-9]|1[0-2])$/,like=(text:string)=>'%'+text.replace(/[\\%_]/g,'\\$&')+'%';

/** Of these companies, by name, the ones where the reader is HR Admin or Super Admin by a role that covers the company: the set of
 * app.admin_company_ids(), read once however many there are. No other role brings a company, also not for somebody who is HR in another one
 * (docs/adr/2026-12-22-hr-role-counts-in-its-own-companies.md): a manager or a payroll partner cannot read the cut-off days, and would be
 * shown the calendar month instead. The page, its filters, one employee, one date, the warning and every step of the file start here,
 * whatever their caller asked for. */
export async function attendancePayCompaniesTx(tx:Tx,companyIds:readonly string[]):Promise<{id:string;name:string}[]>{
 if(!companyIds.length)return [];
 const asked=new Set(companyIds);return (await adminCompaniesTx(tx)).filter(row=>asked.has(row.id));
}
/** The question with only those companies in it; null when none is left. */
async function inOwnCompaniesTx<T extends {companyIds:readonly string[]}>(tx:Tx,asked:T):Promise<T|null>{
 const own=await attendancePayCompaniesTx(tx,asked.companyIds);return own.length?{...asked,companyIds:own.map(row=>row.id)}:null;
}

/** Everybody whose payroll month includes a day at one of these companies: the population Payroll itself starts from. */
const population=(p:Pick<AttendancePayFilter,'companyIds'|'payMonth'>)=>{const month=monthBoundsOf(p.payMonth+'-01');
 return and(employedByAnyCompanyDuring(p.companyIds,month.start,month.end),lte(employment.hiredOn,month.end),or(isNull(payrollEmploymentEnd),sql`${payrollEmploymentEnd}>=${month.start}::date`));};
async function whereTx(tx:Tx,ctx:SessionContext,p:AttendancePayFilter){
 const q=p.q?.trim().slice(0,100);
 return and(eq(employment.tenantId,ctx.tenantId),population(p),p.departmentId?eq(assignment.departmentId,p.departmentId):undefined,
  q?sql`(${person.fullName} ilike ${like(q)} or ${employment.employeeCode} ilike ${like(q)})`:undefined,q?await employmentSearchNarrowingTx(tx,ctx,sql`${employment.id}`,q,p.companyIds,{email:false}):undefined);
}
const among=(employmentIds:Iterable<string>)=>sql`${employment.id}=any(${uuidArrayParam([...new Set(employmentIds)])})`;
const FIELDS={employmentId:employment.id,name:person.fullName,employeeCode:employment.employeeCode,department:sql<string|null>`coalesce(nullif(trim(${department.label}),''),${department.name})`};
const people=(tx:Tx)=>tx.select(FIELDS).from(employment).innerJoin(person,eq(person.id,employment.personId)).leftJoin(assignment,currentAssignmentJoin()).leftJoin(department,eq(department.id,assignment.departmentId));

/** One page of employees in name order, each with a result for every company of the filter that employed them in the month.
 * `unsentUnknown`: who has overtime that was not sent could not be told in the time a page waits, so there is no list. */
export async function attendancePayListPage(ctx:SessionContext,asked:AttendancePayFilter&{page:Pick<KeysetPageQuery,'limit'|'after'|'before'|'last'|'exactCount'|'size'>}):Promise<{rows:AttendancePayListRow[];unsentUnknown?:true}&KeysetRead>{
 if(!MONTH.test(asked.payMonth))throw new RangeError('Invalid payroll month');
 const limit=Math.min(asked.page.limit,ATTENDANCE_PAY_PAGE_MAX),nobody=()=>({rows:[],total:{count:0,capped:false},hasPrev:false,hasNext:false,anchorFound:true});
 if(!asked.companyIds.length)return nobody();
 return withAttendanceTenant(ctx,async tx=>{
  await tx.execute(sql`set local jit=off`);
  const p=await inOwnCompaniesTx(tx,asked);if(!p)return nobody();
  const chosen=await whereTx(tx,ctx,p),unsent=p.unsentOnly?await unsentWithinWaitTx(tx,ctx,{...p,
   // A department or a name makes the question smaller, so that it is answered sooner.
   employees:p.departmentId||p.q?.trim()?inArray(employment.id,tx.select({id:employment.id}).from(employment).innerJoin(person,eq(person.id,employment.personId)).leftJoin(assignment,currentAssignmentJoin()).where(chosen)):undefined}):null;
  const where=unsent?and(chosen,among([...unsent.values()].map(row=>row.employmentId))):chosen;
  const anchor=(id:string)=>sql`(select anchor_person.full_name,anchor_employment.id from employment anchor_employment join person anchor_person on anchor_person.id=anchor_employment.person_id where anchor_employment.id=${id}::uuid)`;
  const read=(cursor:Pick<KeysetPageQuery,'after'|'before'|'last'>)=>{const backwards=cursor.before!==undefined||cursor.last;
   return people(tx).where(and(where,cursor.after?sql`(${person.fullName},${employment.id})>${anchor(cursor.after)}`:cursor.before?sql`(${person.fullName},${employment.id})<${anchor(cursor.before)}`:undefined))
    .orderBy(...(backwards?[desc(person.fullName),desc(employment.id)]:[asc(person.fullName),asc(employment.id)])).limit(keysetReadLimit({limit}));};
  const cursor={after:p.page.after,before:p.page.before,last:p.page.last};
  let fetched=await read(cursor),anchorFound=true;
  // The row the page continued from is gone, or no longer visible to this reader: open the first page.
  if(!fetched.length&&(cursor.after||cursor.before)){anchorFound=false;fetched=await read({last:false});}
  const page=keysetSlice(fetched,{...(anchorFound?cursor:{last:false}),limit},anchorFound),cap=listCountCap(p.page.size);
  const bounded=tx.select({one:sql`1`.as('one')}).from(employment).innerJoin(person,eq(person.id,employment.personId)).leftJoin(assignment,currentAssignmentJoin()).where(where);
  const [{count}]=await tx.select({count:sql<number>`count(*)::int`}).from((p.page.exactCount?bounded:bounded.limit(cap+1)).as('attendance_pay_population'));
  const results=Map.groupBy(await attendancePayResultsTx(tx,ctx,{employmentIds:page.rows.map(row=>row.employmentId),companyIds:p.companyIds,payMonths:[p.payMonth],from:p.from,to:p.to}),row=>row.employmentId);
  return {rows:page.rows.map(row=>({...row,results:results.get(row.employmentId)??[]})),total:cappedTotal(Number(count),cap,p.page.exactCount),hasPrev:page.hasPrev,hasNext:page.hasNext,anchorFound};
 },{readOnlySnapshot:true}).catch(error=>{
  if(error instanceof UnsentUnknown)return {...nobody(),unsentUnknown:true as const};
  throw error;
 });
}

/** The next employees of the same list for the file, in order, without a count. `only`: the employees with overtime that was not
 * sent, which the file asks for once and not again for every step; null for everybody. */
export async function attendancePayChunkTx(tx:Tx,ctx:SessionContext,asked:Omit<AttendancePayFilter,'unsentOnly'>&{only:readonly string[]|null;after:string|null;limit:number}):Promise<AttendancePayListRow[]>{
 const p=await inOwnCompaniesTx(tx,asked);if(!p)return [];
 const where=and(await whereTx(tx,ctx,p),p.only?among(p.only):undefined);
 const rows=await people(tx).where(and(where,p.after?sql`(${person.fullName},${employment.id})>(select anchor_person.full_name,anchor_employment.id from employment anchor_employment join person anchor_person on anchor_person.id=anchor_employment.person_id where anchor_employment.id=${p.after}::uuid)`:undefined))
  .orderBy(asc(person.fullName),asc(employment.id)).limit(Math.min(p.limit,ATTENDANCE_PAY_PAGE_MAX));
 const results=Map.groupBy(await attendancePayResultsTx(tx,ctx,{employmentIds:rows.map(row=>row.employmentId),companyIds:p.companyIds,payMonths:[p.payMonth],from:p.from,to:p.to}),row=>row.employmentId);
 return rows.map(row=>({...row,results:results.get(row.employmentId)??[]}));
}

/** One employee of the list, or null when the reader may not see them at these companies in that month. */
export async function attendancePayEmployee(ctx:SessionContext,asked:{employmentId:string;companyIds:readonly string[];payMonth:string;from?:string;to?:string}):Promise<AttendancePayListRow|null>{
 if(!MONTH.test(asked.payMonth)||!asked.companyIds.length)return null;
 return withAttendanceTenant(ctx,async tx=>{
  const p=await inOwnCompaniesTx(tx,asked);if(!p)return null;
  const [row]=await people(tx).where(and(eq(employment.tenantId,ctx.tenantId),eq(employment.id,p.employmentId),population(p))).limit(1);
  return row?{...row,results:await attendancePayResultsTx(tx,ctx,{employmentIds:[row.employmentId],companyIds:p.companyIds,payMonths:[p.payMonth],from:p.from,to:p.to})}:null;
 },{readOnlySnapshot:true});
}

/** What attendance gives to Payroll on the dates from..to of one employee. Each date has its own payroll month, by the cut-off. Nothing at
 * all when none of these companies is the reader's: the screens of the day then have no such part, as for a manager. */
export async function attendancePayForDates(ctx:SessionContext,asked:{employmentId:string;companyIds:readonly string[];from:string;to:string}):Promise<AttendancePayResult[]>{
 if(!asked.companyIds.length||asked.to<asked.from)return [];
 return withAttendanceTenant(ctx,async tx=>{const p=await inOwnCompaniesTx(tx,asked);
  return p?attendancePayResultsTx(tx,ctx,{employmentIds:[p.employmentId],companyIds:p.companyIds,payMonths:attendancePayMonthsFor(p.from,p.to),from:p.from,to:p.to}):[];},{readOnlySnapshot:true});
}

/** What the filters offer: the departments of the employees on the list, and the cut-off period of each payroll month as the
 * companies set it (null where they differ; the results carry each employee's own periods). */
export async function attendancePayFilters(ctx:SessionContext,asked:{companyIds:readonly string[];payMonth:string;payMonths:readonly string[]}):Promise<{departments:{id:string;name:string}[];periods:Map<string,{start:string;end:string}|null>}>{
 if(!asked.companyIds.length||!MONTH.test(asked.payMonth))return {departments:[],periods:new Map()};
 return withAttendanceTenant(ctx,async tx=>{
  const p=await inOwnCompaniesTx(tx,asked);if(!p)return {departments:[],periods:new Map()};
  const departments=await tx.selectDistinct({id:department.id,name:sql<string>`coalesce(nullif(trim(${department.label}),''),${department.name})`,code:company.legalName}).from(employment)
   .innerJoin(assignment,currentAssignmentJoin()).innerJoin(department,eq(department.id,assignment.departmentId)).innerJoin(company,eq(company.id,department.companyId)).where(and(eq(employment.tenantId,ctx.tenantId),population(p)));
  return {departments:organisationFilterChoices(departments),periods:await companyCutOffPeriodsTx(tx,{companyIds:p.companyIds,payPeriods:p.payMonths,type:'attendance'})};
 },{readOnlySnapshot:true});
}

export type AttendancePayUnsent={employmentId:string;companyId:string;days:number};
/** Approved overtime that only HR's transfer pays (an Overtime Pattern day), and that nobody transferred: recorded, ready, approved,
 * more than zero, in no payroll and not kept as time off. The same days the results show as counted and not sent. */
const unsentDay=sql`calc.outcome='ready' and calc.duration_outcome<>'refused' and calc.transferable and calc.approval_status in ('approved','notRequired') and calc.payable_numerator ~ '[1-9]'
  and not exists(select 1 from overtime_source_settlement st where st.source_id=src.id and st.released_at is null)
  and not exists(select 1 from toil_accrual credit where credit.employment_id=src.employment_id and credit.worked_date=src.attendance_date and credit.status<>'reversed')`;
/** Those days in each employee's own overtime cut-off of the month, by payrollPairKey. One statement when there are none. It goes from
 * the employees of the companies to their own dates, so that the overtime kept from earlier years does not matter. `employees` is a
 * condition on the employment that makes them fewer. Like attendancePayResultsTx it takes the companies as given: its callers limit them. */
export async function attendancePayUnsentTx(tx:Tx,ctx:SessionContext,p:{companyIds:readonly string[];payMonth:string;from?:string;to?:string;employees?:SQL}):Promise<Map<string,AttendancePayUnsent>>{
 const out=new Map<string,AttendancePayUnsent>();if(!p.companyIds.length)return out;
 // The two calendar months that the overtime cut-off of a payroll month can touch.
 const first=monthBoundsOf(addMonths(p.payMonth,-1)+'-01').start,last=monthBoundsOf(p.payMonth+'-01').end;
 const candidates=Array.from(await tx.execute<{id:string}>(sql`select distinct src.employment_id::text as id from ${employment} join attendance_overtime_source src on src.tenant_id=${employment.tenantId} and src.employment_id=${employment.id}
  join attendance_overtime_calculation calc on calc.id=src.current_calculation_id
  where ${employment.tenantId}=${ctx.tenantId}::uuid and ${employedByAnyCompanyDuring(p.companyIds,first,last)} and src.company_id=any(${uuidArrayParam(p.companyIds)}) and src.attendance_date between ${first}::date and ${last}::date and ${unsentDay} ${p.employees?sql`and ${p.employees}`:sql``}`),row=>row.id);
 if(!candidates.length)return out;
 const employees=await tx.select({employmentId:employment.id,currentCompanyId:employment.companyId,hiredOn:employment.hiredOn,terminatedOn:payrollEmploymentEnd}).from(employment)
  .where(and(eq(employment.tenantId,ctx.tenantId),sql`${employment.id}=any(${uuidArrayParam(candidates)})`));
 const paid=[...(await companyPaidDaysTx(tx,{employees,companyIds:p.companyIds,payPeriod:p.payMonth,from:first,to:last})).values()];
 const periods=await employmentCutOffPeriodsTx(tx,{pairs:paid,payPeriod:p.payMonth,types:['overtime']});
 const spans=paid.flatMap(days=>days.within(periods.get(payrollPairKey(days))!.overtime).flatMap(span=>{const from=p.from&&p.from>span.from?p.from:span.from,to=p.to&&p.to<span.to?p.to:span.to;
  return from<=to?[{employmentId:days.employmentId,companyId:days.companyId,from,to}]:[];}));
 if(!spans.length)return out;
 const dates=(pick:(span:typeof spans[number])=>string)=>sql`${`{${spans.map(pick).join(',')}}`}::date[]`;
 const rows=await tx.execute<{employmentId:string;companyId:string;days:number}>(sql`select w.employment_id::text as "employmentId",w.company_id::text as "companyId",count(*)::int as days
  from unnest(${uuidArrayParam(spans.map(span=>span.employmentId))},${uuidArrayParam(spans.map(span=>span.companyId))},${dates(span=>span.from)},${dates(span=>span.to)}) as w(employment_id,company_id,first_day,last_day)
  join attendance_overtime_source src on src.tenant_id=${ctx.tenantId}::uuid and src.employment_id=w.employment_id and src.company_id=w.company_id and src.attendance_date between w.first_day and w.last_day
  join attendance_overtime_calculation calc on calc.id=src.current_calculation_id where ${unsentDay} group by w.employment_id,w.company_id`);
 for(const row of rows)out.set(payrollPairKey(row),{employmentId:row.employmentId,companyId:row.companyId,days:Number(row.days)});
 return out;
}

/** How long a screen waits for that answer. The row rules of the overtime tables are asked again for every date, so for some thousand
 * employees who all work by an Overtime Pattern the answer can take minutes (docs/adr/2027-01-02-attendance-payroll-results-one-reader.md). */
const UNSENT_WAIT_MS=4_000;
/** The answer did not come in time. Its own error, so that the read is not tried again, and the screen says that it does not know. */
class UnsentUnknown extends Error{constructor(){super('Overtime that was not sent to Payroll could not be told in time');this.name='UnsentUnknown';}}
async function unsentWithinWaitTx(tx:Tx,ctx:SessionContext,p:Parameters<typeof attendancePayUnsentTx>[2]){
 const [{was}]=await tx.execute<{was:string}>(sql`select setting as was,set_config('statement_timeout',least(coalesce(nullif(setting::int,0),${UNSENT_WAIT_MS}::int),${UNSENT_WAIT_MS}::int)::text,true) from pg_catalog.pg_settings where name='statement_timeout'`);
 const found=await attendancePayUnsentTx(tx,ctx,p).catch(error=>{throw isStatementTimeout(error)?new UnsentUnknown():error;});
 await tx.execute(sql`select set_config('statement_timeout',${was},true)`);
 return found;
}

/** The same, counted for each company: the warning of Payroll Process and of closing a payroll. Companies without any are left out;
 * `employmentIds` narrows it to the employees a run was asked for. Null when the reader is not HR in every one of these companies: without
 * its cut-off days the check cannot be made, and a payroll partner would be told about the calendar month. An answer that takes too long is
 * an error. The warning says both in words. */
export type AttendancePayUnsentCompany={companyId:string;company:string;employees:number;days:number};
export async function attendancePayUnsentCompanies(ctx:SessionContext,p:{companyIds:readonly string[];payMonth:string;employmentIds?:readonly string[]}):Promise<AttendancePayUnsentCompany[]|null>{
 if(!MONTH.test(p.payMonth)||!p.companyIds.length||!isModuleEnabled(ctx,'attendance'))return [];
 return withAttendanceTenant(ctx,async tx=>{
  const own=await attendancePayCompaniesTx(tx,p.companyIds);if(own.length<new Set(p.companyIds).size)return null;
  const unsent=Map.groupBy((await unsentWithinWaitTx(tx,ctx,{companyIds:own.map(row=>row.id),payMonth:p.payMonth,employees:p.employmentIds?.length?among(p.employmentIds):undefined})).values(),row=>row.companyId);
  return own.flatMap(({id,name})=>{const found=unsent.get(id);return found?[{companyId:id,company:name,employees:found.length,days:found.reduce((sum,one)=>sum+one.days,0)}]:[];});
 },{readOnlySnapshot:true});
}
