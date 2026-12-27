/**
 * Board 0fa3eb53 step 1 (ADR 2026-12-16 movement import replace) — "Overwrite All Existing Movement Records".
 *
 * "Remove" never deletes: domain_event is append-only and owner decision 9064cffb keeps Employment History as evidence
 * ("an employment history that can be silently emptied is no longer evidence"). For one employee, inside that
 * employee's import savepoint (all or nothing per employee), this module only composes the existing owners:
 *  1. withdraws every Information Corrected record the 8160 owner can withdraw (withdrawInformationCorrectionTx), newest
 *     first. They are withdrawn before the rollbacks because Roll Back refuses a movement a later live correction
 *     protects (reversalGuardTx); a withdrawn correction protects nothing;
 *  2. rolls back every live Movement event newest first through the import's Roll Back owner
 *     (reverseMovementForImportTx: correctabilityOf, reversalGuardTx and the closed-payroll authority), so no later live
 *     movement is ever replayed;
 *  3. corrects the hire from the file's Hired row through Correct hire details (correctHireDetails with the caller's
 *     transaction), which appends employment.hire.corrected and never edits employment.hired;
 *  4. appends one marker (MOVEMENT_HISTORY_REPLACED_EVENT) naming the import, the rows it rolled back and the hire
 *     correction, so Employment History folds exactly those rows into one line.
 * The import then applies the file's other rows (core/movement-import.ts). Which events to roll back comes from the
 * Movement owner (movementReplacementPlanTx); an employee with a Rehired event, a Contract Personnel posting or a row
 * Roll Back refuses is not changed at all.
 *
 * Board af21d85f (amendment to the ADR) — "Overwrite All Existing Movement Records": the file's rows are the employee's
 * complete history, First Hired included. So before anything is removed, movementReplaceBaselineTx settles what only the
 * record as it stands can say: no decision waits in Personnel Postings, HR maintains every company of the history, which
 * records are about to be replaced, the details of today, and the payroll policy and cost sharing of today's company. After
 * the last row that applies today, settleReplacedHistoryTx requires the same company as before and puts that policy and that
 * cost sharing back. Every refusal leaves the employee whole and unchanged (MovementReplaceBlocked in its savepoint).
 */
import {randomUUID} from 'node:crypto';
import {and,asc,desc,eq,gt,isNull,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../db/client';
import {assignment,domainEvent,employment,employmentCostAllocationHead,employmentCostAllocationRow,employmentCostAllocationSet,location} from '../db/schema';
import {appendEvent,actorOf} from '../db/events';
import {MOVEMENT_HISTORY_REPLACED_EVENT,MovementNotCorrectableError,movementCurrentStateTx,movementLedgerMarkerTx,movementReplacementRecordsTx,reverseMovementForImportTx,type MovementReplacementPlan} from './movement';
import {deriveEmploymentStatus} from './employment-status';
import {saveEmploymentCostAllocations} from './employment-cost-allocations';
import {companyMaintenanceTx} from './hire-employment-information';
import {withProtectedMovementHistoryTx} from './movement-payroll-protection';
import {canWriteMovementHistoryPayTx} from './movement-history-pay';
import {capturePreviousHistoryTx,movementPostingsTx,type MovementPreviousHistory} from './movement-import-previous';
import {assignPolicy} from '../packs/payroll/service';
import {setCostAllocation,setEmploymentInfo,type CostAllocationEntry} from './org';
import {formatAllocationPercent,type AllocationSource} from '../lib/employment-cost-allocation';
import {todayInKualaLumpur} from '../lib/hr-date';
import {labelUsableByCompany} from './system-labels';
import {withdrawInformationCorrectionTx} from './information-correction';
import {correctHireDetails,HIRE_CORRECTED_EVENT,HireCorrectionNoChangeError,type CorrectHireDetailsInput} from './hire-correction';
import type {MovementReplaceSummary} from '../lib/movement-import-contract';

/** The word HR types to confirm a replace import (the server checks it before the import is queued). */
export const MOVEMENT_REPLACE_CONFIRMATION='REPLACE';
/** The Roll Back and withdrawal reason every removed event carries. */
export const movementReplaceReason=(attemptId:string|null)=>`Replaced by movement import ${attemptId??'check'}`;
/** The hire correction's reason; the Hired row's own Reason follows it. */
export const movementReplaceHireReason=(attemptId:string|null,remarks?:string|null)=>`Movement import ${attemptId??'check'}${remarks?.trim()?': '+remarks.trim():''}`;
type Blocked=NonNullable<MovementReplaceSummary['blocked']>;
/** The employee cannot be replaced: it is left unchanged and shown as excluded with the reason. */
export class MovementReplaceBlocked extends Error{
 constructor(readonly blocked:Blocked){super('movement_replace_blocked_'+blocked.reason+(blocked.detail?':'+blocked.detail:''));this.name='MovementReplaceBlocked';}
}
/** The employee's details on the day of the import, with the status HR sees and the first day of the salary in force. */
export type MovementEmploymentNow={state:Awaited<ReturnType<typeof movementCurrentStateTx>>;record:typeof employment.$inferSelect;status:string;salaryFrom:string|null;joinDate:string|null;confirmationDate:string|null;hiredOn:string};
export async function movementEmploymentNowTx(tx:Tx,employmentId:string):Promise<MovementEmploymentNow>{
 const today=todayInKualaLumpur(),state=await movementCurrentStateTx(tx,employmentId);
 // The outer row is named in full: a single-table selection renders its columns unqualified, which would bind inside.
 const [row]=await tx.select({record:employment,salaryFrom:sql<string|null>`(select max(c.valid_from)::text from compensation c where c.employment_id=employment.id and c.tenant_id=employment.tenant_id and c.superseded_at is null and c.valid_from<=${today}::date and (c.valid_to is null or c.valid_to>${today}::date))`}).from(employment).where(eq(employment.id,employmentId)).limit(1);
 if(!row)throw new Error('employee_not_available');
 const record=row.record,confirmationDate=record.extendedConfirmationDate??record.confirmationDate;
 return{state,record,salaryFrom:row.salaryFrom,status:deriveEmploymentStatus({...record,finalConfirmationDate:confirmationDate},today),joinDate:record.joinDate,confirmationDate,hiredOn:record.hiredOn};
}
type AllocationSet={id:string;companyId:string;validFrom:string;validTo:string|null;source:string;rows:{costCenterId:string;hundredths:number}[]};
/** The live cost sharing with percentages, oldest first (an empty set only marks where a split ended). */
async function liveAllocationsTx(tx:Tx,ctx:SessionContext,employmentId:string):Promise<AllocationSet[]>{
 const rows=await tx.select({id:employmentCostAllocationSet.id,companyId:employmentCostAllocationSet.companyId,validFrom:employmentCostAllocationSet.validFrom,validTo:employmentCostAllocationSet.validTo,source:employmentCostAllocationSet.source,costCenterId:employmentCostAllocationRow.costCenterId,hundredths:employmentCostAllocationRow.hundredths})
  .from(employmentCostAllocationSet).innerJoin(employmentCostAllocationRow,and(eq(employmentCostAllocationRow.setId,employmentCostAllocationSet.id),eq(employmentCostAllocationRow.tenantId,employmentCostAllocationSet.tenantId)))
  .where(and(eq(employmentCostAllocationSet.tenantId,ctx.tenantId),eq(employmentCostAllocationSet.employmentId,employmentId),isNull(employmentCostAllocationSet.supersededAt)))
  .orderBy(asc(employmentCostAllocationSet.validFrom),asc(employmentCostAllocationSet.id),asc(employmentCostAllocationRow.costCenterId));
 const sets=new Map<string,AllocationSet>();
 for(const {costCenterId,hundredths,...set}of rows){const known=sets.get(set.id)??{...set,rows:[]};known.rows.push({costCenterId,hundredths});sets.set(set.id,known);}
 return[...sets.values()];
}
async function recordAllocationTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string;set:Pick<AllocationSet,'rows'|'source'>|null}){
 const [head]=await tx.select({revision:employmentCostAllocationHead.revision}).from(employmentCostAllocationHead).where(eq(employmentCostAllocationHead.employmentId,p.employmentId));
 await saveEmploymentCostAllocations(ctx,{employmentId:p.employmentId,effectiveDate:p.date,expectedRevision:head?.revision??0,operation:p.set?'replace':'clear',rows:(p.set?.rows??[]).map(row=>({costCenterId:row.costCenterId,percentage:formatAllocationPercent(row.hundredths)}))},{existingTx:tx,source:(p.set?.source as AllocationSource|undefined)??'manual'});
}
type CompanyPeriod={companyId:string;from:string;to:string|null};
/** The dated history as periods in one company, in order. */
export async function movementCompanyPeriodsTx(tx:Tx,ctx:SessionContext,employmentId:string):Promise<CompanyPeriod[]>{
 const rows=await tx.select({companyId:assignment.companyId,from:assignment.validFrom,to:assignment.validTo}).from(assignment).where(and(eq(assignment.tenantId,ctx.tenantId),eq(assignment.employmentId,employmentId),isNull(assignment.supersededAt))).orderBy(asc(assignment.validFrom),asc(assignment.id));
 const periods:CompanyPeriod[]=[];
 for(const row of rows){
  if(!row.companyId||row.to===row.from)continue;
  const last=periods.at(-1);
  if(last&&last.companyId===row.companyId&&last.to===row.from)last.to=row.to;else periods.push({companyId:row.companyId,from:row.from,to:row.to});
 }
 return periods;
}
/** What only the record as it stands can say, read before anything is removed. */
export type MovementReplaceBaseline={plan:MovementReplacementPlan;now:MovementEmploymentNow;previous:MovementPreviousHistory;payVisible:boolean;companies:Map<string,string>;allocations:AllocationSet[]};
/**
 * Board af21d85f — the refusals that come before the removal, and the baseline the rebuilt history is compared with:
 *  - a Rehired event, a Contract Personnel posting or a row Roll Back refuses (movementReplacementPlanTx);
 *  - a decision waiting in Personnel Postings, or a future movement an approved Offboarding decision scheduled (10770):
 *    removing the history underneath it would leave that decision about an employee it no longer describes;
 *  - a company of the present history that HR may not maintain: the employee is left out whole, never half replaced.
 */
export async function movementReplaceBaselineTx(tx:Tx,ctx:SessionContext,p:{employmentId:string}):Promise<MovementReplaceBaseline>{
 const {plan,records}=await movementReplacementRecordsTx(tx,ctx,p.employmentId);
 if(plan.blocker)throw new MovementReplaceBlocked({reason:plan.blocker.reason,kind:plan.blocker.kind,effectiveDate:plan.blocker.effectiveDate});
 const now=await movementEmploymentNowTx(tx,p.employmentId);
 const {rows,maintained}=await companyMaintenanceTx(tx,ctx,[now.record.companyId,...(await movementCompanyPeriodsTx(tx,ctx,p.employmentId)).map(period=>period.companyId)]);
 if(!maintained)throw new MovementReplaceBlocked({reason:'companies'});
 const postings=await movementPostingsTx(tx,p.employmentId),waiting=postings.find(posting=>posting.status==='pending');
 if(waiting)throw new MovementReplaceBlocked({reason:'waitingDecision',source:waiting.source,kind:waiting.eventType});
 for(const posting of postings){
  const scheduled=posting.source==='offboarding'?plan.movements.find(movement=>movement.pending&&movement.id===posting.movementId):undefined;
  if(scheduled)throw new MovementReplaceBlocked({reason:'waitingDecision',source:posting.source,kind:posting.eventType,effectiveDate:scheduled.effectiveDate});
 }
 const companies=new Map(rows.map(row=>[row.id,row.name] as const));
 return{plan,now,companies,payVisible:await canWriteMovementHistoryPayTx(tx,p.employmentId,[...companies.keys()]),
  previous:await capturePreviousHistoryTx(tx,ctx,{employmentId:p.employmentId,plan,records,postings}),allocations:await liveAllocationsTx(tx,ctx,p.employmentId)};
}
/** Between the removal and the rebuild: a split saved for a company is ended where it starts, so an Entity Transfer of the
 * file is not refused for it (`moves`: the file names a company), nor left on dates the removal moved to another company.
 * settleReplacedHistoryTx puts back every split that still applies. */
export async function releaseCostAllocationsTx(tx:Tx,ctx:SessionContext,employmentId:string,moves:boolean){
 const live=await liveAllocationsTx(tx,ctx,employmentId);if(!live.length)return;
 const periods=await movementCompanyPeriodsTx(tx,ctx,employmentId);
 const elsewhere=(set:AllocationSet)=>periods.some(period=>period.companyId!==set.companyId&&(set.validTo===null||period.from<set.validTo)&&(period.to===null||period.to>set.validFrom));
 for(const set of live)if(moves||elsewhere(set))await recordAllocationTx(tx,ctx,{employmentId,date:set.validFrom,set:null});
}
/** Set the Confirmation Date (and end any extension) as the hire correction's own private leg does: untagged as a movement
 * of its own, inside the closed-payroll preservation owner. A date from the original employee import is no movement, so the
 * removal leaves it; when the file states the confirmation itself, the old date must not outlive the history it came from. */
export async function setReplacedConfirmationTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;confirmationDate:string|null;effectiveDate:string;reason:string}){
 const [emp]=await tx.select({confirmationDate:employment.confirmationDate,extendedConfirmationDate:employment.extendedConfirmationDate}).from(employment).where(eq(employment.id,p.employmentId)).limit(1);
 if(!emp||(emp.confirmationDate===p.confirmationDate&&emp.extendedConfirmationDate===null))return;
 await withProtectedMovementHistoryTx(tx,ctx,p.employmentId,()=>setEmploymentInfo(ctx,{employmentId:p.employmentId,confirmationDate:p.confirmationDate,...(emp.extendedConfirmationDate!==null?{extendedConfirmationDate:null}:{}),
  movement:{type:emp.extendedConfirmationDate!==null?'probationExtension':'orgAssignmentChange',groupId:randomUUID(),secondary:true,effectiveDate:p.effectiveDate,remarks:p.reason}},tx),detail=>new MovementReplaceBlocked({reason:'protected',detail}));
}
/**
 * Board af21d85f — after the last row that applies today: the employee must be in the same company as before (an import
 * never moves an employee between companies as a side effect of an incomplete file), and the payroll policy and the cost
 * sharing of that company, which a hire company correction and an Entity Transfer both clear, are put back through their own
 * owners. A split is recorded again where its own dates meet the periods the rebuilt history has the employee in its
 * company. When one cannot be put back the employee is left out. Returns the employee's details today.
 */
export async function settleReplacedHistoryTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;baseline:MovementReplaceBaseline}):Promise<MovementEmploymentNow>{
 const {baseline,employmentId}=p,before=baseline.now.record,after=await movementEmploymentNowTx(tx,employmentId);
 if(after.record.companyId!==before.companyId)throw new MovementReplaceBlocked({reason:'finalCompany',company:after.state.companyName,currentCompany:baseline.now.state.companyName});
 try{
  await tx.transaction(async settle=>{
   if(before.payrollPolicyId&&after.record.payrollPolicyId!==before.payrollPolicyId)await assignPolicy(ctx,{employmentId,policyId:before.payrollPolicyId},settle);
   if(before.costAllocation!=null&&JSON.stringify(after.record.costAllocation)!==JSON.stringify(before.costAllocation))await setCostAllocation(ctx,{employmentId,allocations:before.costAllocation as CostAllocationEntry[]},settle);
   if(baseline.allocations.length)await restoreAllocationsTx(settle,ctx,employmentId,baseline.allocations);
  });
 }catch(error){
  // A lock or serialization conflict is the caller's to retry; the owner's own refusal leaves the employee out.
  const raised=error as {cause?:{code?:unknown};code?:unknown}|null,code=[raised?.cause?.code,raised?.code].find((value):value is string=>typeof value==='string'&&/^[0-9A-Z]{5}$/.test(value));
  if(code&&code!=='23514'&&code!=='42501')throw error;
  const detail=sentence(error);throw new MovementReplaceBlocked({reason:'settings',...(detail?{detail}:{})});
 }
 return after;
}
async function restoreAllocationsTx(tx:Tx,ctx:SessionContext,employmentId:string,saved:readonly AllocationSet[]){
 const periods=await movementCompanyPeriodsTx(tx,ctx,employmentId),earlier=(a:string|null,b:string|null)=>a===null?b:b===null?a:a<b?a:b;
 const wanted=saved.flatMap(set=>periods.flatMap(period=>{
  const from=set.validFrom>period.from?set.validFrom:period.from,to=earlier(set.validTo,period.to);
  return period.companyId===set.companyId&&(to===null||from<to)?[{set,from,to}]:[];
 })).sort((a,b)=>a.from.localeCompare(b.from));
 const same=(live:AllocationSet,want:(typeof wanted)[number])=>live.companyId===want.set.companyId&&live.validFrom===want.from&&live.validTo===want.to&&JSON.stringify(live.rows)===JSON.stringify(want.set.rows);
 const live=await liveAllocationsTx(tx,ctx,employmentId);
 for(const set of live)if(!wanted.some(want=>same(set,want)))await recordAllocationTx(tx,ctx,{employmentId,date:set.validFrom,set:null});
 for(const [index,want]of wanted.entries()){
  if(live.some(set=>same(set,want)))continue;
  await recordAllocationTx(tx,ctx,{employmentId,date:want.from,set:want.set});
  if(want.to!==null&&wanted[index+1]?.from!==want.to)await recordAllocationTx(tx,ctx,{employmentId,date:want.to,set:null});
 }
 // The database's own rule that a split applies only in its company, asked now: at commit it could only fail the whole batch.
 for(const mode of [sql`immediate`,sql`deferred`])await tx.execute(sql`set constraints public.cost_allocation_assignment_company,public.cost_allocation_employment_company,public.cost_allocation_set_company ${mode}`);
}
const sentence=(error:unknown)=>error instanceof Error&&!('query'in error)&&!('cause'in error)?error.message.slice(0,500):'';
export type MovementHistoryRemoval={reversed:{id:string;kind:string;effectiveDate:string}[];withdrawn:string[];closedPayrollPeriods:string[]};
/** Steps 1 and 2: the withdrawals and the rollbacks, in the caller's transaction (the employee's savepoint). */
export async function removeMovementHistoryTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;attemptId:string|null;plan:MovementReplacementPlan;budget?:()=>void}):Promise<MovementHistoryRemoval>{
 const plan=p.plan;
 const reason=movementReplaceReason(p.attemptId),marker=await movementLedgerMarkerTx(tx,ctx,p.employmentId);
 for(const correction of plan.corrections){
  p.budget?.();
  // The 8160 owner's own refusal (for example a Group Join Date it cannot restore) leaves the employee unchanged.
  try{await withdrawInformationCorrectionTx(tx,ctx,{employmentId:p.employmentId,eventId:correction.id,reason});}
  catch(error){const detail=sentence(error);if(!detail)throw error;throw new MovementReplaceBlocked({reason:'protected',detail});}
 }
 for(const movement of plan.movements){
  p.budget?.();
  try{await reverseMovementForImportTx(tx,ctx,p.employmentId,movement.id,reason);}
  catch(error){if(error instanceof MovementNotCorrectableError)throw new MovementReplaceBlocked({reason:'protected',kind:movement.kind,effectiveDate:movement.effectiveDate,detail:sentence(error)});throw error;}
 }
 // The closed months each rollback was entered across, as its own reversal event recorded them (bounded: this
 // employee's events after the marker).
 const reversals=plan.movements.length?await tx.select({payload:domainEvent.payload}).from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.subjectEmploymentId,p.employmentId),eq(domainEvent.eventType,'employment.movement.reversed'),gt(domainEvent.sequence,marker))):[];
 const closed=new Set<string>();
 for(const row of reversals){const periods=(row.payload as {closedPayrollPeriods?:unknown}|null)?.closedPayrollPeriods;if(Array.isArray(periods))for(const period of periods)if(typeof period==='string')closed.add(period);}
 return{reversed:plan.movements.map(({id,kind,effectiveDate})=>({id,kind,effectiveDate})),withdrawn:plan.corrections.map(c=>c.id),closedPayrollPeriods:[...closed].sort()};
}
/** Step 3: the file's Hired row through Correct hire details, in the caller's transaction. `changed` false: every value
 * already matched the hire. The event id and the closed months the correction reaches come from its own event. */
export async function correctHireFromImportTx(tx:Tx,ctx:SessionContext,input:CorrectHireDetailsInput):Promise<{changed:boolean;eventId:string|null;hiredOn:string|null;closedPayrollPeriods:string[];salaryId?:string}>{
 const marker=await movementLedgerMarkerTx(tx,ctx,input.employmentId);
 try{
  // A refusal inside the owner must not leave half a correction in the employee's savepoint.
  const result=await tx.transaction(correction=>correctHireDetails(ctx,input,correction));
  const [event]=await tx.select({id:domainEvent.id,payload:domainEvent.payload}).from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.subjectEmploymentId,input.employmentId),eq(domainEvent.eventType,HIRE_CORRECTED_EVENT),gt(domainEvent.sequence,marker))).orderBy(desc(domainEvent.sequence)).limit(1);
  const periods=(event?.payload as {payrollAdjustmentReview?:{periods?:unknown}}|null)?.payrollAdjustmentReview?.periods;
  // Board af21d85f — the record that holds the corrected hire salary, for Import History (a reference, never the figure).
  const [salary]=input.basicSalary===undefined?[]:await tx.select({id:domainEvent.aggregateId}).from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.subjectEmploymentId,input.employmentId),eq(domainEvent.eventType,'compensation.hire-corrected'),gt(domainEvent.sequence,marker))).orderBy(desc(domainEvent.sequence)).limit(1);
  return{...(salary?{salaryId:salary.id}:{}),changed:true,eventId:event?.id??null,hiredOn:result.hiredOn,closedPayrollPeriods:Array.isArray(periods)?periods.filter((period):period is string=>typeof period==='string'):[]};
 }catch(error){
  if(error instanceof HireCorrectionNoChangeError)return{changed:false,eventId:null,hiredOn:null,closedPayrollPeriods:[]};
  throw error;
 }
}
/**
 * Board af21d85f — after a First Hired row that names another company: every organisation detail the records still carry
 * must be one their company can use. The database asks the same at commit (assignment_label_criteria_check), when it could
 * only fail the save without saying why; asked here, the check leaves the employee out and names what First Hired must
 * give. A Cost Centre has no column in the file, so it says to settle it in Personnel first.
 */
export async function assertHireDetailsUsableTx(tx:Tx,ctx:SessionContext,employmentId:string){
 const rows=await tx.select().from(assignment).where(and(eq(assignment.tenantId,ctx.tenantId),eq(assignment.employmentId,employmentId),isNull(assignment.supersededAt)));
 const issues=new Set<string>(),asked=new Set<string>();
 for(const row of rows){
  if(!row.companyId)continue;
  for(const [kind,field]of [['department','departmentId'],['position','positionId'],['business_unit','businessUnitId'],['cost_center','costCenterId']] as const){
   const id=row[field],key=[row.companyId,field,id].join(':');if(!id||asked.has(key))continue;asked.add(key);
   if(!await labelUsableByCompany(tx,ctx.tenantId,kind,id,row.companyId))issues.add(field==='costCenterId'?'movement_replace_hire_cost_center':'movement_replace_hire_detail:'+field);
  }
  if(row.locationId){const [site]=await tx.select({companyId:location.companyId}).from(location).where(eq(location.id,row.locationId)).limit(1);if(site?.companyId!==row.companyId)issues.add('movement_replace_hire_detail:locationId');}
 }
 if(issues.size)throw new Error([...issues].join('; '));
}
/** Step 4: the marker Employment History folds by. Written once per replaced employee, after the owners' events. */
export async function recordMovementHistoryReplacedTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;attemptId:string;removal:MovementHistoryRemoval;hireCorrectionEventId:string|null;created:number}){
 await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'employment',aggregateId:p.employmentId,eventType:MOVEMENT_HISTORY_REPLACED_EVENT,actor:actorOf(ctx),subjectEmploymentId:p.employmentId,payload:{
  attemptId:p.attemptId,reversed:p.removal.reversed.length,withdrawn:p.removal.withdrawn.length,created:p.created,
  reversedMovementIds:p.removal.reversed.map(row=>row.id),withdrawnCorrectionIds:p.removal.withdrawn,
  hireCorrectionEventId:p.hireCorrectionEventId,closedPayrollPeriods:p.removal.closedPayrollPeriods,closedPayrollProtected:true}});
}
