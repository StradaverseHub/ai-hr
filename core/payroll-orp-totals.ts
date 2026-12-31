/**
 * db45b286 — the two ORP totals OUTSIDE a payroll run: for pricing an entry, an import, a submission, attendance
 * overtime, the rows a run prices again, and the checks on Pay Items. The run itself works them out from the rows it
 * already holds; both use the same item list, order and sum (core/pay-rule.ts).
 *
 * MANY EMPLOYEES AT ONCE. One call reads each source once for all of its employees. Most employees are finished from
 * those reads. An employee whose figures need their own policy, days, hours or saved formula is worked out alone by the
 * formula test's own reader (core/pay-formula-runtime.ts employeeOrpTotalsTx).
 *
 * ONE MOMENT. Every total is worked out when the call is made and does not change afterwards, so the rows a caller
 * writes next cannot move it: an import confirms the figure its preview showed, and the entry and its pricing mark
 * agree. Processing works each amount out again from everything entered by then.
 */
import {and,eq,inArray,isNull,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../db/client';
import {compensation,employment,payrollBatch,payrollCycle} from '../db/schema';
import {isDatabaseError} from '../lib/db-error';
import {PayFormulaError} from '../lib/pay-formula-model';
import {lockAccessConfigurationTx} from './access-configuration-lock';
import {settingEnabled} from './entitlements';
import {employeeOrpTotalsTx,payrollComponentRows,type PayrollRowsRun} from './pay-formula-runtime';
import {payrollEmploymentEnd} from './payroll-employment-eligibility';
import {readPayrollComponentInputsTx,readPayrollIndividualLedgerTx} from './payroll-formula-inputs';
import {orpTotalClosure,payRuleReadsOperand,planOrpTotals,resolvePayComponentSet,sumOrpTotal,type OrpTotal,type OrpTotalRef,type PayRule,type PayRuleCatalogNode,type ResolvablePayComponent} from './pay-rule';

/** Refused, never a part of the total: the reader may not see this employee's pay, or a source is missing. */
export class OrpTotalUnavailableError extends PayFormulaError{constructor(message='The total is not available for this employee.'){super(message,'ORP_TOTAL_UNAVAILABLE');this.name='OrpTotalUnavailableError';}}

export type OrpTotals=Partial<Record<OrpTotalRef,OrpTotal>>;
export type OrpTotalSubject={employmentId:string;
 /** The entry's own date. It matters only for an employee who left before the month: their late claim is priced in the
  *  month the work was done. */
 workDate?:string|null};
export type OrpTotalsReader={
 /** The totals of one of the employees asked for. Throws the reason when theirs could not be worked out. */
 get(subject:OrpTotalSubject):OrpTotals};

const uuid=/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const key=(s:OrpTotalSubject)=>s.employmentId+'|'+(s.workDate??'');
/** Can this rule be worked out from the pay items and the monthly Basic Salary alone? */
const needsNoOwnFigures=(rule:PayRule|null)=>rule==null||['fixed','percent_of','qty_rate','flat_capped'].includes(rule.kind)||rule.kind==='formula'&&!(['days','hours','prorated_basic'] as const).some(ref=>payRuleReadsOperand(rule,ref));

/** The run whose rows count: the named one, else the one that collects a row of this month and cycle. A row that names no
 * cycle belongs to the regular payroll, exactly as payroll collects it (core/payroll.ts collectableCycleIds). */
async function rowsRunTx(tx:Tx,ctx:SessionContext,p:{companyId:string;payPeriod:string;batchId?:string|null;cycleId?:string|null}):Promise<PayrollRowsRun>{
 const runs=await tx.select({id:payrollBatch.id,status:payrollBatch.status,runType:payrollBatch.runType,payrollCycleId:payrollBatch.payrollCycleId}).from(payrollBatch)
  .where(and(eq(payrollBatch.tenantId,ctx.tenantId),eq(payrollBatch.companyId,p.companyId),eq(payrollBatch.payPeriod,p.payPeriod),p.batchId?eq(payrollBatch.id,p.batchId):undefined)).orderBy(payrollBatch.createdAt,payrollBatch.id);
 if(p.batchId){if(runs.length!==1)throw new OrpTotalUnavailableError('The selected payroll run is unavailable.');return {batchId:runs[0].id,payrollCycleId:runs[0].payrollCycleId,runType:runs[0].runType};}
 const [cycle]=p.cycleId&&uuid.test(p.cycleId)?await tx.select({id:payrollCycle.id,runType:payrollCycle.runType}).from(payrollCycle).where(and(eq(payrollCycle.id,p.cycleId),eq(payrollCycle.companyId,p.companyId),eq(payrollCycle.tenantId,ctx.tenantId))):[];
 if(p.cycleId&&!cycle)throw new OrpTotalUnavailableError('The payroll cycle is unavailable.');
 const collecting=runs.filter(r=>cycle?r.payrollCycleId===cycle.id||r.runType==='regular'&&cycle.runType==='regular':r.runType==='regular'),run=collecting.find(r=>r.status==='draft')??collecting[0];
 return run?{batchId:run.id,payrollCycleId:run.payrollCycleId,runType:run.runType}:{payrollCycleId:cycle?.id??null,runType:cycle?.runType??'regular'};
}

/**
 * The ORP totals of these employees for one company's payroll month. `batchId` names the run, else `cycleId` the cycle,
 * else the month's regular payroll. `attachedOnly` counts only rows already on the run, which is what the run pays when it
 * prices its own rows again. `exceptTxnIds` leaves out rows the same import or submission has just written, or the row being
 * edited. `nodes` is the catalogue with its ticks, when the caller holds it or is checking a change
 * that is not saved yet.
 */
export async function loadOrpTotalsTx(tx:Tx,ctx:SessionContext,p:{companyId:string;payPeriod:string;batchId?:string|null;cycleId?:string|null;attachedOnly?:boolean;withoutAttendanceLines?:boolean;exceptTxnIds?:readonly string[];refs:readonly OrpTotalRef[];nodes:readonly PayRuleCatalogNode[];subjects:readonly OrpTotalSubject[]}):Promise<OrpTotalsReader>{
 const subjects=new Map(p.subjects.map(s=>[key(s),s])),ids=[...new Set(p.subjects.map(s=>s.employmentId))],done=new Map<string,OrpTotals|Error>();
 const reader:OrpTotalsReader={get(s){const found=done.get(key(s));if(!found)throw new OrpTotalUnavailableError();if(found instanceof Error)throw found;return found;}};
 if(!ids.length||!p.refs.length)return reader;
 if(!uuid.test(p.companyId)||!ctx.userId||!/^\d{4}-(0[1-9]|1[0-2])$/.test(p.payPeriod)||ids.some(id=>!uuid.test(id)))throw new OrpTotalUnavailableError();
 // The payroll authority of the formula test, asked once for every employee. Row security alone would hand somebody
 // without it a smaller total instead of a refusal.
 await lockAccessConfigurationTx(tx,ctx.tenantId);
 const people=await tx.select({id:employment.id,leftOn:sql<string|null>`${payrollEmploymentEnd}::text`,
   allowed:sql<boolean>`app.principal_snapshot_current() and app.can_admin_payroll_for(${p.companyId}::uuid) and app.can_admin_payroll_employment(${employment.id})`})
  .from(employment).where(and(eq(employment.tenantId,ctx.tenantId),inArray(employment.id,ids)));
 const person=new Map(people.map(r=>[r.id,r])),allowed=ids.filter(id=>person.get(id)?.allowed);
 const start=p.payPeriod+'-01',[year,month]=p.payPeriod.split('-').map(Number),dim=new Date(Date.UTC(year,month,0)).getUTCDate(),end=p.payPeriod+'-'+String(dim).padStart(2,'0');
 const run=await rowsRunTx(tx,ctx,p),needed=orpTotalClosure(p.nodes,{totals:p.refs}).codes,{members}=planOrpTotals(p.nodes);
 const {recurring,batch}=await readPayrollComponentInputsTx(tx,{employmentIds:allowed,periodStart:start,periodEnd:end,batchId:run.batchId});
 const except=new Set(p.exceptTxnIds??[]),ledger=(settingEnabled(ctx,'payroll.individual_txn_pay_enabled')?await readPayrollIndividualLedgerTx(tx,{employmentIds:allowed,batchId:run.batchId,...(p.attachedOnly?{}:{unattached:{companyId:p.companyId,payPeriod:p.payPeriod,payrollCycleId:run.payrollCycleId,runType:run.runType}})}):[]).filter(row=>!except.has(row.id));
 // A cut-off window can open in the month before and close in the month after; a pay record that touches none of the three
 // months cannot split this one.
 const pay=allowed.length?await tx.select({employmentId:compensation.employmentId,basic:compensation.basicSalary,payMode:compensation.payMode,validFrom:compensation.validFrom,validTo:compensation.validTo}).from(compensation)
  .where(and(inArray(compensation.employmentId,allowed),isNull(compensation.supersededAt),sql`${compensation.validFrom}<=(${end}::date+31)`,sql`(${compensation.validTo} is null or ${compensation.validTo}>(${start}::date-31))`)):[];
 const group=<T extends {employmentId:string}>(rows:readonly T[])=>{const map=new Map<string,T[]>();for(const row of rows){const list=map.get(row.employmentId);if(list)list.push(row);else map.set(row.employmentId,[row]);}return map;};
 const recurringOf=group(recurring),batchOf=group(batch),ledgerOf=group(ledger),payOf=group(pay);
 const together=(employmentId:string):OrpTotals|null=>{
  const leftOn=person.get(employmentId)!.leftOn;if(leftOn&&leftOn<start)return null;
  const records=payOf.get(employmentId)??[],record=records.find(r=>r.validFrom<=end&&(r.validTo===null||r.validTo>end));
  if(!record||records.some(r=>r.payMode!=='monthly'||Number(r.basic)!==Number(record.basic)))return null;
  const rows:ResolvablePayComponent[]=payrollComponentRows({recurring:recurringOf.get(employmentId)??[],batch:batchOf.get(employmentId)??[],ledger:ledgerOf.get(employmentId)??[],withoutAttendanceLines:p.withoutAttendanceLines}).filter(c=>needed.has(c.code.trim().toUpperCase()));
  if(rows.some(c=>!needsNoOwnFigures(c.rule)))return null;
  const basic=Number(record.basic),amounts=resolvePayComponentSet(rows,{basic,daysWorked:dim,hours:0,calendarDays:dim,components:{BASIC:basic},orpTotals:{basic,members}});
  return Object.fromEntries(p.refs.map(ref=>[ref,sumOrpTotal(basic,rows.map((c,i)=>({code:c.code,amount:amounts[i],rounding:c.rounding})),members[ref])]));
 };
 const finished=new Map<string,OrpTotals|null>();
 for(const [at,subject] of subjects){
  const {employmentId}=subject;
  if(!person.get(employmentId)?.allowed){done.set(at,new OrpTotalUnavailableError());continue;}
  try{
   if(!finished.has(employmentId))finished.set(employmentId,together(employmentId));
   done.set(at,finished.get(employmentId)??await employeeOrpTotalsTx(tx,ctx,{companyId:p.companyId,employmentId,payPeriod:p.payPeriod,workDate:subject.workDate??null,run,attachedOnly:p.attachedOnly,withoutAttendanceLines:p.withoutAttendanceLines,exceptTxnIds:p.exceptTxnIds,refs:p.refs,nodes:p.nodes}));
  }catch(e){if(!(e instanceof Error)||isDatabaseError(e))throw e;done.set(at,e);}
 }
 return reader;
}
