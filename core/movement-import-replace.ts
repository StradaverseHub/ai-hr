/**
 * Board 0fa3eb53 step 1 (ADR 2026-12-16 movement import replace) — "Remove all existing Movement events before import".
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
 */
import {and,desc,eq,gt} from 'drizzle-orm';
import type {SessionContext,Tx} from '../db/client';
import {domainEvent} from '../db/schema';
import {appendEvent,actorOf} from '../db/events';
import {MOVEMENT_HISTORY_REPLACED_EVENT,MovementNotCorrectableError,movementLedgerMarkerTx,movementReplacementPlanTx,reverseMovementForImportTx} from './movement';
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
const sentence=(error:unknown)=>error instanceof Error&&!('query'in error)&&!('cause'in error)?error.message.slice(0,500):'';
export type MovementHistoryRemoval={reversed:{id:string;kind:string;effectiveDate:string}[];withdrawn:string[];closedPayrollPeriods:string[]};
/** Steps 1 and 2: the withdrawals and the rollbacks, in the caller's transaction (the employee's savepoint). */
export async function removeMovementHistoryTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;attemptId:string|null;budget?:()=>void}):Promise<MovementHistoryRemoval>{
 const plan=await movementReplacementPlanTx(tx,ctx,p.employmentId);
 if(plan.blocker)throw new MovementReplaceBlocked({reason:plan.blocker.reason,kind:plan.blocker.kind,effectiveDate:plan.blocker.effectiveDate});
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
export async function correctHireFromImportTx(tx:Tx,ctx:SessionContext,input:CorrectHireDetailsInput):Promise<{changed:boolean;eventId:string|null;hiredOn:string|null;closedPayrollPeriods:string[]}>{
 const marker=await movementLedgerMarkerTx(tx,ctx,input.employmentId);
 try{
  // A refusal inside the owner must not leave half a correction in the employee's savepoint.
  const result=await tx.transaction(correction=>correctHireDetails(ctx,input,correction));
  const [event]=await tx.select({id:domainEvent.id,payload:domainEvent.payload}).from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.subjectEmploymentId,input.employmentId),eq(domainEvent.eventType,HIRE_CORRECTED_EVENT),gt(domainEvent.sequence,marker))).orderBy(desc(domainEvent.sequence)).limit(1);
  const periods=(event?.payload as {payrollAdjustmentReview?:{periods?:unknown}}|null)?.payrollAdjustmentReview?.periods;
  return{changed:true,eventId:event?.id??null,hiredOn:result.hiredOn,closedPayrollPeriods:Array.isArray(periods)?periods.filter((period):period is string=>typeof period==='string'):[]};
 }catch(error){
  if(error instanceof HireCorrectionNoChangeError)return{changed:false,eventId:null,hiredOn:null,closedPayrollPeriods:[]};
  throw error;
 }
}
/** Step 4: the marker Employment History folds by. Written once per replaced employee, after the owners' events. */
export async function recordMovementHistoryReplacedTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;attemptId:string;removal:MovementHistoryRemoval;hireCorrectionEventId:string|null;created:number}){
 await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'employment',aggregateId:p.employmentId,eventType:MOVEMENT_HISTORY_REPLACED_EVENT,actor:actorOf(ctx),subjectEmploymentId:p.employmentId,payload:{
  attemptId:p.attemptId,reversed:p.removal.reversed.length,withdrawn:p.removal.withdrawn.length,created:p.created,
  reversedMovementIds:p.removal.reversed.map(row=>row.id),withdrawnCorrectionIds:p.removal.withdrawn,
  hireCorrectionEventId:p.hireCorrectionEventId,closedPayrollPeriods:p.removal.closedPayrollPeriods,closedPayrollProtected:true}});
}
