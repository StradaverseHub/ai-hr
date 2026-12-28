/** Spreadsheet-specific admission adapts inputs, then the existing Movement owner adjudicates. */
import {and,desc,eq,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../db/client';
import {compensation,domainEvent,employment,jobGrade} from '../db/schema';
import {compensationEffectiveOn} from './comp';
import {wouldCreateAdminCycle} from './org';
import {workforceEmploymentSetPredicate} from './workforce-access';
import {deriveEmploymentStatus} from './employment-status';
import {EMPLOYMENT_TEST_RECORD_EVENT} from './movement-import-admission';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addEmploymentPeriod} from '../lib/employment-period';
import type {MovementImportRecord} from '../lib/movement-import-contract';
import type {CreateMovementInput,MovementCurrentState} from './movement';
export type MovementManagerEvidence={row:number;manager:string;marked:boolean;revision:string|null};
function cents(raw:string){if(!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(raw))throw new Error('invalid_number:incrementAmount');const [n,d='']=raw.split('.');return BigInt(n)*BigInt(100)+BigInt(d.padEnd(2,'0'));}
/** Board af21d85f — what one employee's rebuilt history has said so far, kept by the check and the commit while they apply
 * the file's rows in order. It exists only for an employee whose existing movements were just removed (never taken from a
 * request): each row is then judged on its own date against the rows before it, not against the employee's status today.
 * `confirmed`: a Confirmation row was applied. `hireMoved`: the file moved the hire, so a probation end written for the
 * previous hire date says nothing about this one. */
export type MovementRebuild={confirmed:boolean;hireMoved:boolean};
/** The probation end the rebuilt rows give: the date an extension or First Hired set, else the probation period from the
 * hire date, else (the hire did not move) the dates kept from the hire. Null: the file and the record give none. */
export function rebuiltProbationEnd(emp:{hiredOn:string;confirmationDate:string|null;extendedConfirmationDate:string|null;probationEndDate:string|null;provisionalEndOn:string|null;probationValue:string|number|null;probationUnit:string|null;probationMonths:string|number|null},rebuild:Pick<MovementRebuild,'hireMoved'>):string|null{
 return emp.extendedConfirmationDate??emp.confirmationDate??addEmploymentPeriod(emp.hiredOn,emp.probationValue??emp.probationMonths,emp.probationValue!=null?emp.probationUnit:'month')??(rebuild.hireMoved?null:emp.probationEndDate??emp.provisionalEndOn);
}
/** The Check file warning on a Confirmation dated before the probation end of the rebuilt history. */
export const MOVEMENT_CONFIRMATION_EARLY='movement_confirmation_early';
export async function movementImportRulesTx(tx:Tx,ctx:SessionContext,record:MovementImportRecord,input:CreateMovementInput,before:MovementCurrentState,behaviour:string,salaryAdapted=false,rebuild?:MovementRebuild){
 const warnings:string[]=[],references:MovementManagerEvidence[]=[];let baselineDate:string|undefined;
 // Apply this only to a genuinely different resolved manager, not an unchanged legacy reference.
 if(input.managerEmploymentId&&input.managerEmploymentId!==before.managerEmploymentId){
  await assertImportSuperiorOnDateTx(tx,ctx,{employmentId:input.employmentId,managerEmploymentId:input.managerEmploymentId,effectiveDate:input.effectiveDate,companyId:input.companyId});
  references.push({row:record.row,manager:input.managerEmploymentId,...await managerClassificationTx(tx,ctx,input.managerEmploymentId)});
  const [manager]=await tx.select({isTestRecord:employment.isTestRecord}).from(employment).where(and(eq(employment.id,input.managerEmploymentId),eq(employment.tenantId,ctx.tenantId))).limit(1);
  if(manager?.isTestRecord)throw new Error('test_superior_not_available:managerEmploymentId');
 }
 if(record.importVersion!==2)return {input,warnings,references,baselineDate};
 // Board af21d85f (owner decision, 28 December 2026) — an overwrite rebuilds a history as it was recorded, and New Event asks for
 // neither Remarks nor a new position or grade on these. Every other import keeps asking.
 if(!rebuild){
  if(['promotion','demotion'].includes(behaviour)&&!input.positionId&&!input.gradeId)throw new Error('position_or_grade_required');
  if(['salaryAdjustment','demotion','joinDateChange','groupJoinDateCorrection'].includes(behaviour)&&!input.remarks?.trim())throw new Error('required:remarks');
 }
 // Board ba3d0460 — a Transfer or Organisation Assignment Change row that changes nothing is no longer refused here:
 // the import records it as a record-only event (core/movement-import.ts, recordOnlyImportInput) with a warning.
 if(behaviour==='reportingLineChange'&&!input.managerEmploymentId)throw new Error('required:managerEmploymentId');
 if(behaviour==='employmentTypeChange'&&!input.employmentType)throw new Error('required:employmentType');
 if(behaviour==='salaryAdjustment'&&input.basicSalary===undefined)throw new Error('required:basicSalary');
 const [emp]=await tx.select().from(employment).where(eq(employment.id,input.employmentId)).limit(1);
 if(!emp)throw new Error('employee_not_available');
 if(rebuild&&['confirmation','probationExtension'].includes(behaviour)){
  // Board af21d85f — a complete past history: only an earlier Confirmation row of the file ends the probation.
  if(rebuild.confirmed)throw new Error('probation_required');
  const end=rebuiltProbationEnd(emp,rebuild);
  if(behaviour==='probationExtension'&&(!input.endDate||input.endDate<=(end??input.effectiveDate)))throw new Error('probation_end_must_be_later:endDate');
  if(behaviour==='confirmation'&&end&&input.effectiveDate<end)warnings.push(MOVEMENT_CONFIRMATION_EARLY+':'+end);
 }else if(['confirmation','probationExtension'].includes(behaviour)){
  const status=deriveEmploymentStatus({...emp,finalConfirmationDate:emp.extendedConfirmationDate??emp.confirmationDate},todayInKualaLumpur());
  if(status!=='probation')throw new Error('probation_required');
  const end=emp.extendedConfirmationDate??emp.confirmationDate??emp.probationEndDate??emp.provisionalEndOn;
  if(behaviour==='probationExtension'&&(!end||!input.endDate||input.endDate<=end))throw new Error('probation_end_must_be_later:endDate');
  if(behaviour==='confirmation'&&end&&input.effectiveDate<end)throw new Error('confirmation_before_probation_end:effectiveDate');
 }
 if(behaviour==='promotion'&&input.gradeId&&input.gradeId!==before.gradeId){
  const grades=await tx.select({id:jobGrade.id,rank:jobGrade.rank}).from(jobGrade).where(eq(jobGrade.tenantId,ctx.tenantId));
  const current=grades.find(g=>g.id===before.gradeId),next=grades.find(g=>g.id===input.gradeId);
  const confirmed=(g:typeof current)=>!!g&&g.rank>0&&grades.filter(x=>x.rank===g.rank).length===1;
  if(!confirmed(current)||!confirmed(next))warnings.push('grade_order_unknown');
  else if(next!.rank>=current!.rank)throw new Error('promotion_grade_not_higher:gradeId');
 }
 const amount=record.incrementAmount;
 // Board af21d85f — the one-row template has no Increment Amount. In an overwrite the row gives the new Basic salary, as the
 // file of previous records does; every other import keeps asking for the amount.
 if(behaviour==='increment'&&!amount&&!salaryAdapted){
  if(!rebuild||!record.wide)throw new Error('required:incrementAmount');
  if(input.basicSalary===undefined)throw new Error('required:basicSalary');
 }
 if(amount&&!salaryAdapted){
  if(!['increment','promotion','confirmation'].includes(behaviour))throw new Error('not_applicable:incrementAmount');
  if(input.basicSalary!==undefined)throw new Error('conflicting_salary_inputs');
  const increment=cents(amount);if(increment<=BigInt(0))throw new Error('positive_increment_required');
  const rows=await tx.select().from(compensation).where(and(eq(compensation.employmentId,input.employmentId),compensationEffectiveOn(input.effectiveDate))).limit(2);
  if(rows.length!==1)throw new Error('salary_effective_date_conflict');
  const basis=rows[0];baselineDate=basis.validFrom;
  if(basis.basicSalary!==before.basicSalary||basis.currency!==before.currency)throw new Error('salary_effective_date_conflict');
  const base=cents(basis.basicSalary),total=base+increment;
  if(total>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('invalid_number:incrementAmount');
  input={...input,basicSalary:Number(total)/100,currency:input.currency??basis.currency};

 }
 if(input.basicSalary!==undefined&&before.basicSalary!=null){const base=cents(before.basicSalary),next=cents(input.basicSalary.toFixed(2));if(base>BigInt(0)&&(next-base)*BigInt(100)>base*BigInt(20))warnings.push('salary_rise_over_twenty_percent');}
 const today=todayInKualaLumpur(),[y,m,d]=today.split('-').map(Number),month=new Date(Date.UTC(y,m-4,1));
 const cutoff=new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth(),Math.min(d,new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+1,0)).getUTCDate()))).toISOString().slice(0,10);
 if(input.effectiveDate<cutoff)warnings.push('backdated_over_three_months');
 return {input,warnings,references,baselineDate};
}

/**
 * Board 0eb763ed — an imported Direct Superior is judged on the row's Effective Date, the rule the Employment tab applies
 * (org.ts assertDirectSuperiorCandidateTx): one the importer may view in this tenant (otherwise the same refusal as an
 * unknown Employee ID, so nothing outside the importer's access is revealed), employed on that date, in the company the
 * employee is in on that date (an Entity Transfer row: its destination), and neither the employee nor below them in the
 * reporting lines in force from that date (no reporting loop). A superior who has since moved company or left is
 * accepted for a row dated while they were there. One bounded read per row, inside the employee's unit of work.
 */
export async function assertImportSuperiorOnDateTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;managerEmploymentId:string;effectiveDate:string;companyId?:string|null}){
 if(p.employmentId===p.managerEmploymentId)throw new Error('superior_reporting_loop:managerEmploymentId');
 const permitted=workforceEmploymentSetPredicate({tenantId:sql`e.tenant_id`,companyId:sql`e.company_id`,voidedAt:sql`e.voided_at`,importPendingAttemptId:sql`e.import_pending_attempt_id`},'view');
 // The company each employment is in on the date: its assignment in force then (the same rule as the history), else its company.
 const rows=await tx.execute<{id:string;hired_on:string;terminated_on:string|null;company_on_date:string;permitted:boolean;next_line:string|null}>(sql`
  select e.id,e.hired_on::text as hired_on,e.terminated_on::text as terminated_on,
   coalesce((select a.company_id from assignment a where a.employment_id=e.id and a.superseded_at is null and a.valid_from<=${p.effectiveDate}::date and (a.valid_to is null or a.valid_to>${p.effectiveDate}::date) order by a.valid_from desc limit 1),e.company_id)::text as company_on_date,
   (${permitted}) as permitted,
   (select min(l.valid_from)::text from reporting_line l where l.tenant_id=e.tenant_id and l.subordinate_employment_id=e.id and l.line_type='administrative' and l.superseded_at is null and l.valid_from>${p.effectiveDate}::date) as next_line
  from employment e where e.tenant_id=${ctx.tenantId}::uuid and e.id in (${p.managerEmploymentId}::uuid,${p.employmentId}::uuid)`);
 const manager=rows.find(row=>row.id===p.managerEmploymentId),subject=rows.find(row=>row.id===p.employmentId);
 if(!manager?.permitted)throw new Error('unknown_reference:managerEmploymentId');
 if(!subject)throw new Error('employee_not_available');
 if(manager.hired_on>p.effectiveDate||(manager.terminated_on&&manager.terminated_on<=p.effectiveDate))throw new Error('superior_not_employed_on_date:managerEmploymentId');
 if(manager.company_on_date!==(p.companyId??subject.company_on_date))throw new Error('superior_other_company_on_date:managerEmploymentId');
 if(await wouldCreateAdminCycle(tx,p.employmentId,p.managerEmploymentId,p.effectiveDate,subject.next_line))throw new Error('superior_reporting_loop:managerEmploymentId');
}

async function managerClassificationTx(tx:Tx,ctx:SessionContext,id:string){
 const [manager]=await tx.select({marked:employment.isTestRecord}).from(employment).where(and(eq(employment.tenantId,ctx.tenantId),eq(employment.id,id))).limit(1);if(!manager)throw new Error('preview_stale_revalidate');
 // Always-present BIGSERIAL sequence, independent from the optional audit hash-chain sequence.
 const [event]=await tx.select({revision:sql<string>`${domainEvent.sequence}::text`}).from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.aggregateType,'employment'),eq(domainEvent.aggregateId,id),eq(domainEvent.subjectEmploymentId,id),eq(domainEvent.eventType,EMPLOYMENT_TEST_RECORD_EVENT))).orderBy(desc(domainEvent.sequence),desc(domainEvent.id)).limit(1);
 return {marked:manager.marked,revision:event?.revision??null};
}
/** Replayed plans were validated against their canonical ordered shadow state. Do not replace that
 * private future baseline with today's unadvanced company or salary while checking metadata freshness. */
export async function recheckMovementManagerEvidenceTx(tx:Tx,ctx:SessionContext,references:MovementManagerEvidence[]){
 for(const reference of references){const actual=await managerClassificationTx(tx,ctx,reference.manager);if(actual.marked!==reference.marked||actual.revision!==reference.revision)throw new Error('preview_stale_revalidate');}
}
