import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { raterCapRefusal } from './panel-rules';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { assessmentParticipationSnapshot, onehrCycle, jobGrade, onehrResult, onehrReview, performanceReview, peerFeedbackRequest, person, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { ensureAssessmentCycleReviewTx, initializeOnehrCycleTx } from '../service';
import { assessmentParticipation, belowFloor, gradeHOutside, serviceBeyondYear, type ParticipationOverride, type ParticipationReason } from './participation-model';
import { onehrLabel } from './person-labels';
import { onehrEmployment } from './employment-projection';
import { PARTICIPANT_OUT_REASON, RATED_OUT_REASONS } from './midyear-panel-model';
import { changePanelMember, panelMembers } from './panel-membership';

function defaultParticipation(e:{hiredOn:string;confirmationDate:string|null;terminatedOn:string|null;jobGrade:string|null},openedOn:string,minJobGrade:number|null=null){
 return assessmentParticipation({left:!!e.terminatedOn&&e.terminatedOn<=todayInKualaLumpur(),yearsOfService:serviceBeyondYear(e.hiredOn,openedOn)?2:0,confirmationDate:e.confirmationDate,jobGrade:e.jobGrade,minJobGrade},openedOn);
}
/** While a cycle is open the confirmation date and service are read as they stand today; a cycle
 * that is closed, and a decision made by another rule, keep what was recorded at opening. */
function currentParticipation(e:Parameters<typeof defaultParticipation>[0],cycle:{status:string;openedOn:string|null},snapshot:{eligibleAtOpen:boolean;reason:string}|null,frozen:boolean){
 const open=['open','calibration'].includes(cycle.status)&&!frozen;
 if(snapshot&&(!open||['native_rule','existing_review'].includes(snapshot.reason)))return {takingPart:snapshot.eligibleAtOpen,reason:snapshot.reason as ParticipationReason};
 const today=todayInKualaLumpur();
 const now=defaultParticipation({...e,jobGrade:null},open?today:cycle.openedOn??today);
 return now.reason==='confirmed_after_open'&&open?{takingPart:false,reason:'not_confirmed' as const}:now;
}
async function participantCandidates(tx:Tx,ids:string[]){
 if(!ids.length)return [];
 return tx.select({id:onehrEmployment.id,hiredOn:onehrEmployment.hiredOn,confirmationDate:onehrEmployment.confirmationDate,terminatedOn:onehrEmployment.terminatedOn,jobGrade:jobGrade.code}).from(onehrEmployment).leftJoin(jobGrade,eq(jobGrade.id,onehrEmployment.gradeId)).where(inArray(onehrEmployment.id,ids));
}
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
  // The stored reason is the confirmation rule; grade rules are worked out again on every read.
  const source=defaultParticipation({...e,jobGrade:null},openedOn),eligibleAtOpen=nativeEligible.has(e.id)&&defaultParticipation(e,openedOn,config.minJobGrade).takingPart;
  if(eligibleAtOpen)takingPart.push(e.id);
  await tx.insert(assessmentParticipationSnapshot).values({tenantId:ctx.tenantId,cycleId,employmentId:e.id,eligibleAtOpen,reason:nativeEligible.has(e.id)?source.reason:'native_rule'});
 }
 return takingPart;
}
type ParticipantCycle={status:string;openedOn:string|null;minJobGrade:number|null};
type ParticipantFacts={employmentId:string;name:string;companyId:string;hiredOn:string;confirmationDate:string|null;terminatedOn:string|null;jobGrade:string|null;snapshot:{eligibleAtOpen:boolean;reason:string;override:string|null;revision:number}|null;unitOut:boolean;frozen:boolean;hasReview:boolean};
/** Who takes part and why, from one person's facts. Every list of participants asks this. */
function participantOf(person:ParticipantFacts,cycle:ParticipantCycle,dates?:ReadonlyMap<string,string>){
 const live=['open','calibration'].includes(cycle.status);
 const {snapshot,unitOut,frozen,hasReview,...row}=person;
 // A preview asks what the same rules say with a confirmation date that is not saved yet.
 const given=dates?.get(row.employmentId),e=given?{...row,confirmationDate:given}:row;
 const original=currentParticipation(e,cycle,snapshot,frozen);
 const override=snapshot?.override as ParticipationOverride;
 // Grade H first, then the lowest job grade, then the unit rule; each one beats a hand-made choice.
 const outside=gradeHOutside(e.jobGrade)?'grade_h' as const:!frozen&&belowFloor(e.jobGrade,cycle.minJobGrade)?'below_min_grade' as const:unitOut?'unit_out' as const:null;
 const base={employmentId:e.employmentId,name:e.name,companyId:e.companyId,override,revision:snapshot?.revision??null,hasSnapshot:!!snapshot,hasReview};
 if(outside)return {...base,takingPart:false,reason:outside,moved:null};
 const takingPart=override?override==='add':original.takingPart;
 // Who the confirmation date (or a year of service) has moved since the cycle opened.
 const moved=!live||!snapshot||override?null
  :takingPart&&!snapshot.eligibleAtOpen&&!defaultParticipation({...e,jobGrade:null},cycle.openedOn??todayInKualaLumpur()).takingPart?'in' as const
  :!takingPart&&snapshot.eligibleAtOpen&&original.reason==='not_confirmed'?'out' as const:null;
 return {...base,takingPart,reason:override?override==='add'?'added' as const:'removed' as const:original.reason,moved};
}
/** HR's list includes non-participants. It never grants access to their private draft inputs. */
export async function assessmentParticipantsTx(tx:Tx,cycleId:string,dates?:ReadonlyMap<string,string>){
 const [cycle]=await tx.select({companyId:reviewCycle.companyId,status:reviewCycle.status,openedOn:onehrCycle.participationOpenedOn,minJobGrade:onehrCycle.minJobGrade}).from(reviewCycle).innerJoin(onehrCycle,eq(onehrCycle.cycleId,reviewCycle.id)).where(eq(reviewCycle.id,cycleId));
 if(!cycle)return [];
 // ADR-0142: the person row when the caller can read it (HR: unchanged rows, names and cost), else the label
 // projection (performance partner, who cannot read person). Same companies as the onehr_admin filter.
 // VF-07: employment the same way, through app.onehr_employment (HR: its own rows, unchanged).
 const name=onehrLabel.labelOrPerson(person.fullName,onehrEmployment.id);
 // D-P1-22: the cycle exclusion rule, read through the administrators' narrow predicate; a frozen result is exempt (D7).
 const unitOut=sql<boolean>`(app.assessment_unit_out(${cycleId}::uuid,${onehrEmployment.id}) and not exists(select 1 from performance_onehr_result f where f.cycle_id=${cycleId}::uuid and f.employment_id=${onehrEmployment.id}))`;
 const rows=await tx.select({employmentId:onehrEmployment.id,name,companyId:onehrEmployment.companyId,hiredOn:onehrEmployment.hiredOn,confirmationDate:onehrEmployment.confirmationDate,terminatedOn:onehrEmployment.terminatedOn,jobGrade:jobGrade.code,snapshot:assessmentParticipationSnapshot,unitOut,
   frozen:sql<boolean>`exists(select 1 from performance_onehr_result f where f.cycle_id=${cycleId}::uuid and f.employment_id=${onehrEmployment.id})`,
   hasReview:sql<boolean>`exists(select 1 from performance_review pr where pr.cycle_id=${cycleId}::uuid and pr.employment_id=${onehrEmployment.id})`})
  .from(onehrEmployment).leftJoin(person,eq(person.id,onehrEmployment.personId)).leftJoin(jobGrade,eq(jobGrade.id,onehrEmployment.gradeId)).leftJoin(assessmentParticipationSnapshot,and(eq(assessmentParticipationSnapshot.employmentId,onehrEmployment.id),eq(assessmentParticipationSnapshot.cycleId,cycleId)))
  .where(and(cycle.companyId?eq(onehrEmployment.companyId,cycle.companyId):undefined,isNull(onehrEmployment.terminatedOn),sql`app.onehr_admin(${onehrEmployment.companyId})`,sql`(${person.id} is not null or ${onehrLabel.visible(onehrEmployment.id)})`)).orderBy(asc(name),asc(onehrEmployment.id));
 return rows.map(row=>participantOf(row,cycle,dates));
}
/** The same list for a report by an administrator who covers part of the group: their companies' people, never themselves (19853). */
export async function reportParticipantsTx(tx:Tx,cycleId:string){
 const [cycle]=await tx.select({status:reviewCycle.status,openedOn:onehrCycle.participationOpenedOn,minJobGrade:onehrCycle.minJobGrade}).from(reviewCycle).innerJoin(onehrCycle,eq(onehrCycle.cycleId,reviewCycle.id)).where(eq(reviewCycle.id,cycleId));
 if(!cycle)return [];
 const rows=await tx.execute<{employment_id:string;name:string;code:string|null;company_id:string;department:string;hired_on:string;confirmation_date:string|null;job_grade:string|null;eligible_at_open:boolean|null;reason:string|null;override:string|null;revision:number|null;unit_out:boolean;frozen:boolean;has_review:boolean}>(sql`select employment_id,name,code,company_id,department,hired_on::text,confirmation_date::text,job_grade,eligible_at_open,reason,override,revision,unit_out,frozen,has_review from app.onehr_report_participants(${cycleId}::uuid)`);
 return rows.map(r=>({code:r.code,department:r.department,...participantOf({employmentId:r.employment_id,name:r.name,companyId:r.company_id,hiredOn:r.hired_on,confirmationDate:r.confirmation_date,terminatedOn:null,jobGrade:r.job_grade,snapshot:r.eligible_at_open===null||r.reason===null||r.revision===null?null:{eligibleAtOpen:r.eligible_at_open,reason:r.reason,override:r.override,revision:r.revision},unitOut:r.unit_out,frozen:r.frozen,hasReview:r.has_review},cycle)}));
}
/** The 360 about one person follows their part in the cycle: taken out, every live rater row is
 * archived and its request declined; back in, the rows a take-out rule archived are restored. Rows
 * an administrator removed or a rater declined stay as they are. Panels of a closed review, or of a
 * cycle without the 360, are not touched. */
async function syncRatedPanelTx(tx:Tx,reviewId:string,takingPart:boolean){
 const [review]=await tx.select({closedAt:performanceReview.closedAt,cycleId:performanceReview.cycleId}).from(performanceReview).where(eq(performanceReview.id,reviewId));
 if(!review||review.closedAt)return 0;
 const reasons:readonly string[]=RATED_OUT_REASONS;
 const rows=(await tx.select().from(panelMembers(tx,[reviewId]))).filter(m=>takingPart?!!m.archivedAt&&reasons.includes(m.archiveReason??''):!m.archivedAt);
 let changed=0;
 for(const m of rows){
  // Someone who filled up meanwhile stays off, as on every other add. A finished answer always comes back.
  if(takingPart&&!m.submittedAt&&await raterCapRefusal(tx,{cycleId:review.cycleId,reviewId,employmentIds:[m.peerEmploymentId]}))continue;
  changed++;
  await changePanelMember(tx,m.requestId,takingPart?'restore':'archive',null,takingPart?null:PARTICIPANT_OUT_REASON);
  await tx.update(peerFeedbackRequest).set({status:takingPart?m.submittedAt?'submitted':'pending':'declined'}).where(eq(peerFeedbackRequest.id,m.requestId));
 }
 return changed;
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
  if(mode==='add'&&belowFloor(e.jobGrade,config.minJobGrade))throw Error(`This employee is below the cycle's lowest job grade (JG ${config.minJobGrade}), so they can't take part. Nothing was changed.`);
  if(mode==='add'&&unit?.out)throw Error('This employee\'s unit is not taking part in the cycle. Bring the unit back before including them.');
  const [old]=await tx.select().from(assessmentParticipationSnapshot).where(and(eq(assessmentParticipationSnapshot.cycleId,cycleId),eq(assessmentParticipationSnapshot.employmentId,employmentId))).for('update');
  if((old?.revision??null)!==expectedParticipant)throw Error('This participation record changed. Reload before saving.');
  const openedOn=config.participationOpenedOn??cycle.createdAt.toISOString().slice(0,10);
  const initial=defaultParticipation({...e,jobGrade:null},openedOn);
  const current=currentParticipation(e,{status:cycle.status,openedOn},old??null,false);
  const override=mode==='clear'?null:mode;
  if(old)await tx.update(assessmentParticipationSnapshot).set({override,revision:old.revision+1,updatedBy:ctx.userId,updatedAt:new Date()}).where(eq(assessmentParticipationSnapshot.id,old.id));
  else await tx.insert(assessmentParticipationSnapshot).values({tenantId:ctx.tenantId,cycleId,employmentId,eligibleAtOpen:initial.takingPart,reason:initial.reason,override,updatedBy:ctx.userId});
  const takingPart=!belowFloor(e.jobGrade,config.minJobGrade)&&(override?override==='add':current.takingPart);
  const panelRows=existingReview&&(config.policy as {modules?:{tm?:boolean}}).modules?.tm?await syncRatedPanelTx(tx,existingReview.id,takingPart&&!unit?.out):0;
  if(takingPart&&!unit?.out&&!existingReview){
   const reviewId=await ensureAssessmentCycleReviewTx(tx,ctx,cycleId,employmentId);
   await initializeOnehrCycleTx(tx,ctx,cycleId,[reviewId]);
  }
  await tx.update(onehrCycle).set({revision:config.revision+1}).where(eq(onehrCycle.cycleId,cycleId));
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'review-cycle',aggregateId:cycleId,eventType:'review-cycle.participation-changed',actor:actorOf(ctx),payload:{employmentId,previous:old?.override??null,next:override,takingPart,...(panelRows?{[takingPart?'raterRowsRestored':'raterRowsArchived']:panelRows}:{})}});
 });
}

/** The cycle's lowest job grade (blank = every grade). Super administrators only. It changes who
 * takes part; it does not rebuild or archive any 360 panel. */
export async function setAssessmentMinJobGrade(ctx:SessionContext,cycleId:string,expectedCycle:number,raw:string){
 z.uuid().parse(cycleId);
 const text=raw.trim();
 if(text&&!(/^\d+$/.test(text)&&Number(text)>=1&&Number(text)<=40))throw Error('The lowest job grade taking part is a number (e.g. 12), or blank for everyone.');
 const next=text?Number(text):null;
 return withPerformanceTenant(ctx,async tx=>{
  const [cycle]=await tx.select().from(reviewCycle).where(eq(reviewCycle.id,cycleId)).for('no key update');
  if(!cycle||!await maySetMinJobGradeTx(tx))throw Error('Super administrator access is required.');
  const [config]=await tx.select().from(onehrCycle).where(eq(onehrCycle.cycleId,cycleId)).for('update');
  if(!config||!['open','calibration'].includes(cycle.status))throw Error('Change participants only in an open assessment cycle.');
  if(config.revision!==expectedCycle)throw Error('The cycle changed. Reload before changing participants.');
  await tx.update(onehrCycle).set({minJobGrade:next,revision:config.revision+1}).where(eq(onehrCycle.cycleId,cycleId));
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'review-cycle',aggregateId:cycleId,eventType:'review-cycle.minimum-grade-changed',actor:actorOf(ctx),payload:{previous:config.minJobGrade,next}});
 });
}
/** The super administrator is a tenant-wide grant. */
export async function maySetMinJobGradeTx(tx:Tx){
 const [row]=await tx.execute<{ok:boolean}>(sql`select app.onehr_super_panel_all() as ok`);
 return !!row?.ok;
}
