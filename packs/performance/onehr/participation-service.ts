import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { assessmentParticipationSnapshot, onehrCycle, jobGrade, onehrResult, onehrReview, performanceReview, person, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { ensureAssessmentCycleReviewTx, initializeOnehrCycleTx } from '../service';
import { assessmentParticipation, gradeHOutside, serviceBeyondYear, type ParticipationOverride, type ParticipationReason } from './participation-model';
import { onehrLabel } from './person-labels';
import { onehrEmployment } from './employment-projection';

function defaultParticipation(e:{hiredOn:string;confirmationDate:string|null;terminatedOn:string|null;jobGrade:string|null},openedOn:string){
 return assessmentParticipation({left:!!e.terminatedOn&&e.terminatedOn<=todayInKualaLumpur(),yearsOfService:serviceBeyondYear(e.hiredOn,openedOn)?2:0,confirmationDate:e.confirmationDate,jobGrade:e.jobGrade},openedOn);
}
async function participantCandidates(tx:Tx,ids:string[]){
 if(!ids.length)return [];
 return tx.select({id:onehrEmployment.id,hiredOn:onehrEmployment.hiredOn,confirmationDate:onehrEmployment.confirmationDate,terminatedOn:onehrEmployment.terminatedOn,jobGrade:jobGrade.code}).from(onehrEmployment).leftJoin(jobGrade,eq(jobGrade.id,onehrEmployment.gradeId)).where(inArray(onehrEmployment.id,ids));
}
/** The snapshot's reason column records the opening rule; Grade H is worked out again on every read. */
const storedReason=(reason:ParticipationReason)=>reason==='grade_h'?'native_rule' as const:reason;
/** Preview and opening share the source confirmation predicate; standard cycles keep native eligibility. */
export async function previewAssessmentParticipantsTx(tx:Tx,ids:string[],openedOn:string){
 const rows=await participantCandidates(tx,ids);
 return rows.filter(e=>defaultParticipation(e,openedOn).takingPart).map(e=>e.id);
}
/** Snapshot the opening decision, including excluded staff, without manufacturing assessment inputs. */
export async function snapshotAssessmentParticipantsTx(tx:Tx,ctx:SessionContext,cycleId:string,candidateIds:string[],nativeEligibleIds:string[],openedOn:string){
 const [config]=await tx.select().from(onehrCycle).where(eq(onehrCycle.cycleId,cycleId)).for('update');
 if(!config)return nativeEligibleIds;
 const nativeEligible=new Set(nativeEligibleIds),takingPart:string[]=[];
 const rows=await participantCandidates(tx,candidateIds);
 await tx.update(onehrCycle).set({participationOpenedOn:openedOn}).where(eq(onehrCycle.cycleId,cycleId));
 for(const e of rows){
  const source=defaultParticipation(e,openedOn),eligibleAtOpen=nativeEligible.has(e.id)&&source.takingPart;
  if(eligibleAtOpen)takingPart.push(e.id);
  await tx.insert(assessmentParticipationSnapshot).values({tenantId:ctx.tenantId,cycleId,employmentId:e.id,eligibleAtOpen,reason:nativeEligible.has(e.id)?storedReason(source.reason):'native_rule'});
 }
 return takingPart;
}
/** HR's list includes non-participants. It never grants access to their private draft inputs. */
export async function assessmentParticipantsTx(tx:Tx,cycleId:string){
 const [cycle]=await tx.select({companyId:reviewCycle.companyId,status:reviewCycle.status,openedOn:onehrCycle.participationOpenedOn}).from(reviewCycle).innerJoin(onehrCycle,eq(onehrCycle.cycleId,reviewCycle.id)).where(eq(reviewCycle.id,cycleId));
 if(!cycle)return [];
 // ADR-0142: the person row when the caller can read it (HR: unchanged rows, names and cost), else the label
 // projection (performance partner, who cannot read person). Same companies as the onehr_admin filter.
 // VF-07: employment the same way, through app.onehr_employment (HR: its own rows, unchanged).
 const name=onehrLabel.labelOrPerson(person.fullName,onehrEmployment.id);
 // D-P1-22: the cycle exclusion rule, read through the administrators' narrow predicate; a frozen result is exempt (D7).
 const unitOut=sql<boolean>`(app.assessment_unit_out(${cycleId}::uuid,${onehrEmployment.id}) and not exists(select 1 from performance_onehr_result f where f.cycle_id=${cycleId}::uuid and f.employment_id=${onehrEmployment.id}))`;
 const rows=await tx.select({employmentId:onehrEmployment.id,name,companyId:onehrEmployment.companyId,hiredOn:onehrEmployment.hiredOn,confirmationDate:onehrEmployment.confirmationDate,terminatedOn:onehrEmployment.terminatedOn,jobGrade:jobGrade.code,snapshot:assessmentParticipationSnapshot,unitOut})
  .from(onehrEmployment).leftJoin(person,eq(person.id,onehrEmployment.personId)).leftJoin(jobGrade,eq(jobGrade.id,onehrEmployment.gradeId)).leftJoin(assessmentParticipationSnapshot,and(eq(assessmentParticipationSnapshot.employmentId,onehrEmployment.id),eq(assessmentParticipationSnapshot.cycleId,cycleId)))
  .where(and(cycle.companyId?eq(onehrEmployment.companyId,cycle.companyId):undefined,isNull(onehrEmployment.terminatedOn),sql`app.onehr_admin(${onehrEmployment.companyId})`,sql`(${person.id} is not null or ${onehrLabel.visible(onehrEmployment.id)})`)).orderBy(asc(name),asc(onehrEmployment.id));
 return rows.map(({snapshot,unitOut,...e})=>{
  const original=snapshot?{takingPart:snapshot.eligibleAtOpen,reason:snapshot.reason as ParticipationReason}:defaultParticipation(e,cycle.openedOn??todayInKualaLumpur());
  const override=snapshot?.override as ParticipationOverride;
  // Grade H first, then the unit rule; either one beats a hand-made choice.
  const outside=gradeHOutside(e.jobGrade)?'grade_h' as const:unitOut?'unit_out' as const:null;
  if(outside)return {employmentId:e.employmentId,name:e.name,companyId:e.companyId,takingPart:false,reason:outside,override,revision:snapshot?.revision??null,hasSnapshot:!!snapshot};
  return {employmentId:e.employmentId,name:e.name,companyId:e.companyId,takingPart:override?override==='add':original.takingPart,reason:override?override==='add'?'added' as const:'removed' as const:original.reason,override,revision:snapshot?.revision??null,hasSnapshot:!!snapshot};
 });
}
/** A roster override retains reviews, panels, drafts, evidence and locked history. */
export async function setAssessmentParticipation(ctx:SessionContext,cycleId:string,expectedCycle:number,employmentId:string,expectedParticipant:number|null,mode:'add'|'remove'|'clear'){
 z.uuid().parse(cycleId);z.uuid().parse(employmentId);z.enum(['add','remove','clear']).parse(mode);
 return withPerformanceTenant(ctx,async tx=>{
  const [cycle]=await tx.select().from(reviewCycle).where(eq(reviewCycle.id,cycleId)).for('no key update');
  const [scope]=await tx.execute<{ok:boolean}>(sql`select app.onehr_cycle_admin(${cycleId}::uuid) as ok`);
  if(!cycle||!scope?.ok)throw Error('Performance administrator access is required.');
  const [config]=await tx.select().from(onehrCycle).where(eq(onehrCycle.cycleId,cycleId)).for('update');
  if(!config||!['open','calibration'].includes(cycle.status))throw Error('Change participants only in an open assessment cycle.');
  if(config.revision!==expectedCycle)throw Error('The cycle changed. Reload before changing participants.');
  const [e]=await participantCandidates(tx,[employmentId]);
  const [allowed]=await tx.execute<{ok:boolean}>(sql`select exists(select 1 from app.onehr_employment e where e.id=${employmentId}::uuid and e.tenant_id=app.current_tenant_id() and app.onehr_admin(e.company_id) and (${cycle.companyId}::uuid is null or e.company_id=${cycle.companyId}::uuid)) as ok`);
  if(!e||!allowed?.ok||e.terminatedOn&&e.terminatedOn<=todayInKualaLumpur())throw Error('Choose an active employee in this cycle and your authorized company scope.');
  const [existingReview]=await tx.select({id:performanceReview.id}).from(performanceReview).where(and(eq(performanceReview.cycleId,cycleId),eq(performanceReview.employmentId,employmentId)));
  if(existingReview){await tx.select({id:onehrReview.reviewId}).from(onehrReview).where(eq(onehrReview.reviewId,existingReview.id)).for('update');const [frozen]=await tx.select({id:onehrResult.id}).from(onehrResult).where(eq(onehrResult.reviewId,existingReview.id));if(frozen)throw Error('A finalized assessment retains its participation and history.');}
  if(gradeHOutside(e.jobGrade))throw Error(mode==='add'?'This employee is on Grade H Appraisal, which is where their appraisal is, so they can\'t be added to the normal review. Nothing was changed.':'This employee is job grade H, which takes no part in the normal review, so there is nothing to take out or reset.');
  const [unit]=await tx.execute<{out:boolean}>(sql`select app.assessment_unit_out(${cycleId}::uuid,${employmentId}::uuid) as out`);
  if(mode==='add'&&unit?.out)throw Error('This employee\'s unit is not taking part in the cycle. Bring the unit back before including them.');
  const [old]=await tx.select().from(assessmentParticipationSnapshot).where(and(eq(assessmentParticipationSnapshot.cycleId,cycleId),eq(assessmentParticipationSnapshot.employmentId,employmentId))).for('update');
  if((old?.revision??null)!==expectedParticipant)throw Error('This participation record changed. Reload before saving.');
  const initial=defaultParticipation(e,config.participationOpenedOn??cycle.createdAt.toISOString().slice(0,10));
  const override=mode==='clear'?null:mode;
  if(old)await tx.update(assessmentParticipationSnapshot).set({override,revision:old.revision+1,updatedBy:ctx.userId,updatedAt:new Date()}).where(eq(assessmentParticipationSnapshot.id,old.id));
  else await tx.insert(assessmentParticipationSnapshot).values({tenantId:ctx.tenantId,cycleId,employmentId,eligibleAtOpen:initial.takingPart,reason:initial.reason,override,updatedBy:ctx.userId});
  const takingPart=override?override==='add':old?.eligibleAtOpen??initial.takingPart;
  if(takingPart&&!unit?.out&&!existingReview){
   const reviewId=await ensureAssessmentCycleReviewTx(tx,ctx,cycleId,employmentId);
   await initializeOnehrCycleTx(tx,ctx,cycleId,[reviewId]);
  }
  await tx.update(onehrCycle).set({revision:config.revision+1}).where(eq(onehrCycle.cycleId,cycleId));
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'review-cycle',aggregateId:cycleId,eventType:'review-cycle.participation-changed',actor:actorOf(ctx),payload:{employmentId,previous:old?.override??null,next:override,takingPart}});
 });
}
