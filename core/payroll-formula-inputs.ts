/** Read-only Native input selection shared by payroll generation and saved-formula simulation.
 * These helpers select evidence, never attach/consume a transaction or calculate a Pay Item.
 * Callers retain the Native feature gates, employee/company authorization and run routing. */
import {and,eq,gte,inArray,isNull,lt,lte,or,sql} from 'drizzle-orm';
import type {PayRule} from '../db/schema';
import type {Tx} from '../db/client';
import {attendance,employment,employmentPayComponent,payComponent,payrollBatchComponent,payrollIndividualTxn} from '../db/schema';
import {collectableCycleIds,intendedCycleFilter} from '../packs/payroll/service';
import {payrollExclusionCoversDay,payrollTenureCoversDay} from './payroll-employment-eligibility';
const formulaContext=sql<{ordinaryRate?:string;hoursPerDay?:string;rate?:string}|null>`${payComponent}.formula_context`;
const componentColumns={
 amount:employmentPayComponent.amount,code:payComponent.code,name:payComponent.name,kind:payComponent.kind,
 epf:payComponent.includedInEpf,socso:payComponent.includedInSocsoEis,pcb:payComponent.includedInPcb,hrdf:payComponent.includedInHrdfBase,
 nonPayable:payComponent.isNonPayable,orpOvertime:payComponent.orpOvertime,orpUnpaidLeave:payComponent.orpUnpaidLeave,
 prorates:payComponent.prorates,rounding:payComponent.roundingMethod,rule:payComponent.rule,resolutionOrder:payComponent.resolutionOrder,formulaContext,
 epfBonus2012:payComponent.epfBonus2012,pcbRemunerationType:payComponent.pcbRemunerationType,pcbExemptionCode:payComponent.pcbExemptionCode,
 displayCategory:payComponent.displayCategory,eaFormLine:payComponent.eaFormLine,
};
/** 5bca6164 — `proratingFrom`: the earliest salary cut-off window start of the run, when it opens before the calendar
 * month. A prorating, rule-free row that ENDED in [proratingFrom, periodStart) is then also returned, marked
 * `beforeMonth`, so the days a cut-off window owns before the 1st are not lost. Every other row is selected exactly as
 * before, and without `proratingFrom` the statement's rows are the calendar month's alone. */
export async function readPayrollComponentInputsTx(tx:Tx,p:{employmentIds:string[];periodStart:string;periodEnd:string;batchId?:string;proratingFrom?:string}){
 // An empty authorized selection cannot widen into a whole-run or whole-tenant read.
 const inMonth=and(lte(employmentPayComponent.validFrom,p.periodEnd),or(isNull(employmentPayComponent.validTo),gte(employmentPayComponent.validTo,p.periodStart)));
 const beforeMonth=p.proratingFrom&&p.proratingFrom<p.periodStart?and(gte(employmentPayComponent.validTo,p.proratingFrom),lt(employmentPayComponent.validTo,p.periodStart),
  sql`coalesce(${employmentPayComponent.prorateOverride},${payComponent.prorates})`,sql`(${payComponent.rule} is null or ${payComponent.rule}->>'kind'='fixed')`):undefined;
 const recurring=p.employmentIds.length?await tx.select({...componentColumns,sourceId:employmentPayComponent.id,employmentId:employmentPayComponent.employmentId,prorateOverride:employmentPayComponent.prorateOverride,
   validFrom:employmentPayComponent.validFrom,validTo:employmentPayComponent.validTo,beforeMonth:sql<boolean>`(${employmentPayComponent.validTo} is not null and ${employmentPayComponent.validTo}<${p.periodStart}::date)`})
  .from(employmentPayComponent).innerJoin(payComponent,eq(payComponent.id,employmentPayComponent.componentId))
  .where(and(inArray(employmentPayComponent.employmentId,p.employmentIds),beforeMonth?or(inMonth,beforeMonth):inMonth,isNull(employmentPayComponent.supersededAt))).orderBy(payComponent.code,employmentPayComponent.id):[];
 // db45b286 — `catalogRule` is the pay item's saved rule, also for a row whose own `rule` is blank because an attendance
 // allowance formula already priced it: the ORP totals ask how the ITEM is worked out, not how this row is.
 // valid_to is INCLUSIVE, exactly as the existing Native recurring owner. Archived catalogue rows
 // are deliberately not filtered here: generation's canonical reader does not discard their money.
 const batch=p.batchId&&p.employmentIds.length?await tx.select({...componentColumns,sourceId:payrollBatchComponent.id,oneOff:sql<boolean>`true`,employmentId:payrollBatchComponent.employmentId,amount:payrollBatchComponent.amount,rounding:sql<string>`case when exists(select 1 from payroll_attendance_allowance_source s where s.batch_id=${payrollBatchComponent.batchId} and s.employment_id=${payrollBatchComponent.employmentId} and s.component_id=${payrollBatchComponent.componentId} and s.formula_result_id is not null) then 'none' else ${payComponent.roundingMethod} end`,rule:sql<PayRule|null>`case when exists(select 1 from payroll_attendance_allowance_source s where s.batch_id=${payrollBatchComponent.batchId} and s.employment_id=${payrollBatchComponent.employmentId} and s.component_id=${payrollBatchComponent.componentId} and s.formula_result_id is not null) then null else ${payComponent.rule} end`,catalogRule:payComponent.rule,prorates:sql<boolean>`case when exists(select 1 from payroll_attendance_allowance_source s where s.batch_id=${payrollBatchComponent.batchId} and s.employment_id=${payrollBatchComponent.employmentId} and s.component_id=${payrollBatchComponent.componentId} and s.formula_result_id is not null) then false else ${payComponent.prorates} end`})
  .from(payrollBatchComponent).innerJoin(payComponent,eq(payComponent.id,payrollBatchComponent.componentId))
  .where(and(eq(payrollBatchComponent.batchId,p.batchId),inArray(payrollBatchComponent.employmentId,p.employmentIds))).orderBy(payComponent.code,payrollBatchComponent.id):[];
 return {recurring,batch};
}
export type PayrollComponentInputRows=Awaited<ReturnType<typeof readPayrollComponentInputsTx>>;
export async function readPayrollIndividualLedgerTx(tx:Tx,p:{batchId?:string;employmentIds?:string[];unattached?:{companyId:string;payPeriod:string;payrollCycleId:string|null;runType:string}}){
 if(p.employmentIds&&p.employmentIds.length===0)return [];
 const predicates=[];
 if(p.batchId)predicates.push(and(eq(payrollIndividualTxn.batchId,p.batchId),or(isNull(payrollIndividualTxn.consumedBatchId),eq(payrollIndividualTxn.consumedBatchId,p.batchId))));
 if(p.unattached){const collection=await collectableCycleIds(tx,p.unattached);if(!collection.collectsNothing)predicates.push(and(isNull(payrollIndividualTxn.batchId),isNull(payrollIndividualTxn.consumedBatchId),eq(payrollIndividualTxn.companyId,p.unattached.companyId),eq(payrollIndividualTxn.payPeriod,p.unattached.payPeriod),intendedCycleFilter(collection)));}
 if(!predicates.length)return [];
 return tx.select({
  id:payrollIndividualTxn.id,employmentId:payrollIndividualTxn.employmentId,kind:payrollIndividualTxn.kind,amount:payrollIndividualTxn.amount,quantity:payrollIndividualTxn.quantity,unit:payrollIndividualTxn.unit,calculationMethod:payrollIndividualTxn.calculationMethod,pricingSource:payrollIndividualTxn.pricingSource,notes:payrollIndividualTxn.notes,componentId:payrollIndividualTxn.componentId,
  batchId:payrollIndividualTxn.batchId,consumedBatchId:payrollIndividualTxn.consumedBatchId,intendedCycleId:payrollIndividualTxn.intendedCycleId,source:payrollIndividualTxn.source,sourceRef:payrollIndividualTxn.sourceRef,txnDate:payrollIndividualTxn.txnDate,
  compCode:payComponent.code,compName:payComponent.name,compKind:payComponent.kind,compEpf:payComponent.includedInEpf,compSocso:payComponent.includedInSocsoEis,compPcb:payComponent.includedInPcb,compHrdf:payComponent.includedInHrdfBase,
  compNonPayable:payComponent.isNonPayable,compProrates:payComponent.prorates,compRounding:payComponent.roundingMethod,compRule:payComponent.rule,compResolutionOrder:payComponent.resolutionOrder,compFormulaContext:formulaContext,
  compEpfBonus2012:payComponent.epfBonus2012,compPcbRemunerationType:payComponent.pcbRemunerationType,compPcbExemptionCode:payComponent.pcbExemptionCode,compDisplayCategory:payComponent.displayCategory,compEaFormLine:payComponent.eaFormLine,
  // db45b286 — the ticks of the two ORP totals, so that a run knows the items of a total from its own rows.
  compOrpOvertime:payComponent.orpOvertime,compOrpUnpaidLeave:payComponent.orpUnpaidLeave,
 }).from(payrollIndividualTxn).leftJoin(payComponent,eq(payComponent.id,payrollIndividualTxn.componentId)).where(and(or(...predicates),p.employmentIds?inArray(payrollIndividualTxn.employmentId,p.employmentIds):undefined)).orderBy(payrollIndividualTxn.id);
}
export type PayrollIndividualLedgerRows=Awaited<ReturnType<typeof readPayrollIndividualLedgerTx>>;
/** `companyId` (board 6c833a14): the paying company; its Payroll Exclusion days add no worked hours.
 * Board 11feba6f: a day outside the employment's payroll tenure (after the pay end, before the hire date) adds none
 * either, for every caller — the run and the formula test read the same paid days. */
export async function readPayrollAttendanceHoursTx(tx:Tx,p:{employmentIds:string[];periodStart:string;periodEnd:string;companyId?:string}):Promise<Map<string,number>>{
 const hours=new Map<string,number>();if(!p.employmentIds.length)return hours;
 const rows=await tx.select({employmentId:attendance.employmentId,minutes:sql<string>`coalesce(sum(${attendance.workedMinutes}),0)`}).from(attendance)
  .innerJoin(employment,eq(employment.id,attendance.employmentId))
  .where(and(inArray(attendance.employmentId,p.employmentIds),gte(attendance.attendanceDate,p.periodStart),lte(attendance.attendanceDate,p.periodEnd),payrollTenureCoversDay(attendance.attendanceDate),
  p.companyId?sql`not ${payrollExclusionCoversDay(p.companyId,attendance.tenantId,attendance.employmentId,attendance.attendanceDate)}`:undefined)).groupBy(attendance.employmentId).orderBy(attendance.employmentId);
 // Native attendance scope is a legacy Number boundary. Missing rows stay absent; the caller owns
 // the canonical no-attendance=>zero-hours rule, distinct from an unavailable source/permission.
 for(const row of rows)hours.set(row.employmentId,Number(row.minutes)/60);return hours;
}
