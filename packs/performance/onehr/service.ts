import {panelRulesTx,raterCapRefusal} from './panel-rules';
import {assessmentDefaultPolicyTx,publishAssessmentCatalogueTx} from './catalogue-default-service';
import { viewerHoldsNoHodRole } from './core-intake-store';
import { departmentReviewShut } from './department-review';
import { ONE_WAY_REFUSAL, settingDone } from './setting27-model';
import { assertRaterRemark, assertRemarkStorable } from './rater-remark';
import { moderationAbility } from './access-leader';
import { requireLeaderSwitchTx, requireTierSwitchTx } from './leader-switch-service';
import { cycleModuleKeys, cycleModuleLabels, moduleUnused, isCycleSuper, moduleChange, SUPER_REFUSAL, type CycleHalf, type CycleModuleKey, type CycleModules } from './cycle-start-model';
import { CLOSE_SUPER_REFUSAL, closeRefusal, closeRefusalFor } from './cycle-readiness-model';
import { cycleCloseBlockersTx } from './cycle-readiness-service';
import {getAssessmentInsightSourceTx} from './insight-source';
import {getAssessmentPerformanceReadingTx} from './insight-service';
import {potentialInsightSourceSchema} from './potential-insight-model';
import {calibrationFit,performanceFitPerson,potentialFitPerson,performanceFitCase,potentialFitCase,performanceFitReasons,potentialFitReasons,type PerformanceFitPerson,type PotentialFitPerson} from './calibration-fit-model';
import {competencySectionsFor} from './competency-section-model';
import {hideUnreleasedCalls,hideUnreleasedRatings,hideUnsubmittedCompetencies} from './competency-self-draft';
import { ownReleasedBands } from './yearend-released-host';
import {lockCompetencyReviewTx} from './competency-lock';
import {filledGoals,shareBlocker} from './career-plan-model';
import { feedbackClosedMessage } from './rater-model';
import { currentPrincipleComments,editLeadershipFramework,frameworkEditSchema,leadershipPrinciples } from './framework-model';
import { profitCurveFor } from './calibration-curve-model';
import { joinedCurveTx } from './joined-units';
import { lockProfitReferenceTx,profitAchievementsTx,seedCalibrationProfitTx } from './profit-service';
import { talentBandTrail,potentialReviewReady } from './talent-trail-model';
import { talentMovement,talentMoveAxes,talentOrigin } from './talent-move-model';
import { talentBoxSettings,talentMoveCapBreach,talentMoveUsage,type CapPerson,type CapUsage } from './talent-board-model';
import { finalBandExplanation,suggestBand,suggestFinalBand,type GroupMode } from './final-band-model';
import { finalBandExportRow,finalBandHeaders,finalBandsHolds,sortFinalBandRows,type FinalBandAxis,type FinalBandRow } from './final-band-export';
import { toOpenXmlReport } from '../../../lib/report-xlsx';
import { assessmentAiQuotaTx } from './ai-usage';
import { emptyHeldCalibration,heldCalibrationSchema } from './calibration-command-model';
import { defaultLibraryScoring,settingNumberSource,spreadScoring } from './setting-default-model';
import { hasLibrarySpread } from './setting-suggestion-model';
import { assessmentWorkWindowOpen,calibrationPredecessorOpen,leaderPendingEntries,leaderWorkspaceParts,ownPlanLocked,reviewWorkspaceParts,workspaceNavigationOffer,type CalibrationWorkEntry, type WorkspaceAxis, type WorkspaceNavigationOffer } from './workspace-model';
import { loadOpenings, openedPolicy, useOpenings } from './late-pass-store';
import { competencyCount,kpiCount,workspaceStatusTx,type PartCount } from './journey-status';
import { evidenceFileLimit, validateEvidenceFile } from './evidence-file-model';
import { personalPlan } from './personal-record-model';
import { evidenceCitationSchema, evidenceDetailsSchema, evidenceFieldsSchema, evidenceLinkSchema, patchEvidenceFields, standingResponses, upsertEvidenceResponse } from './evidence-model';
import { assessmentParticipantsTx , maySetMinJobGradeTx } from './participation-service';
import { talentContext, writeTalentAction } from './talent-service';
import { careerRoutes, careerDirections, careerGap, careerSkillEvidence, resolveTechnicalProfile, technicalProfilePlan } from './career-model';
import { changePanelMember, lockPanelMember, panelMembers} from './panel-membership';
import { overPanelSize, selfRating } from './panel-limits';
import { assertOverallRemark } from './journey-model';
import { onehrLabel } from './person-labels';
import { onehrEmployment } from './employment-projection';
import { frozenResultsTx,frozenVisibilityOneTx } from './frozen-visibility';
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { appUser, company, department, position, assignment, employment, jobGrade, person, reviewCycle, performanceReview, peerFeedbackRequest, onehrCycle, onehrReview, onehrPanel, onehrCalibration, onehrCalibrationEntry, onehrPlan, onehrEvidence, onehrResult, performanceAttachment, assessmentDraft, assessmentConversation, calibrationConversation, assessmentAttachmentLink, performanceKpiLibrary, assessmentCareerProfile, assessmentReviewerRemark, assessmentTalentRemark } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import {assertAiPrincipalTx} from '../../../core/ai-principal';
import {lockAccessConfigurationTx} from '../../../core/access-configuration-lock';
import {assertAssignedWorkPrincipalTx} from '../../../core/approvals';
import type {AssignedPersonalTaskMetadata} from '../../../lib/assigned-work';
import { assessmentAiStateTx } from './ai-settings';
import { isModuleEnabled,resolveEntitlementsTx,assertModuleEnabled } from '../../../core/entitlements';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { assessmentImportRecords, importKpiDefinition, importValue, kpiLibraryTemplateSchema } from './import-model';
import framework from './framework.json';
import { scaleError } from './kpi-scale';
import { settingModerator, assertCurveLock, assessmentDraftSchema, type AssessmentDraft, type DraftKind } from './journey-model';
import { keepLinkedKpis, LINKED_KPI_REFUSAL, assertWindow, earlyYearPolicy, isEarlyYearCycle, checkInAnswers, ratedPerformance, kpiApprovers, pendingKpiApprover, pendingSettingApprover, evidenceResponseSchema, careerSchema, competencySchema, defaultPolicy, frameworkFor, goalSchema, kpiSchema, kpiSettingInputSchema, pmBands, policySchema, potentialReferenceCurve, potential, potentialBands, resolveBand, scoreAnswers, scorecard, talentCategory, tiers, validateScorecard, type Competency, type FrozenResult, type KPI, type PMBand, type Policy, type PotentialBand, type Statement, type Tier, type WindowCell, letteredGrade, minimumRaters, type KpiWork } from './model';
import { calibrationPartCells, calibrationPartShut, partDays, type PartDays } from './calibration-list-model';
import { reportReleaseBelowTx } from './release-service';
import {ORGANISATION_NAME_DEFAULTS} from '../../../lib/organisation-names';
import { ADMIN_REFUSAL } from './access';
import { loadAccess } from './access-store';
import { loadKpiAdminAccess } from './kpi-admin-access';
import { mayCheckInAs } from './check-in-model';
import { STORE_TEXT_REFUSAL } from './midyear-competency-model';
import { storedTextRefusal } from './source-screen';
import { chairBarred, chairLeavesUnmoderated, followModerators, withoutBarred } from './chair-model';
import { chairState, reviewChairBarred } from './chair-state';
import { PM_CHAIR_UNMOD_WHY } from './midyear-moderation-model';
import { audit, finalizedFor, isEffectiveReviewer, isManager, isModerator, isSelf, loadCycle, loadReview, revision, touchReview, writable, assertReviewWindow, stepSubmitted } from './review-access';

const uuid = z.uuid();
const note = z.string().trim().max(4000);
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function isAdmin(tx: Tx, cycleId: string) { const [r] = await tx.execute<{ok:boolean}>(sql`select app.onehr_cycle_admin(${cycleId}::uuid) as ok`); return !!r?.ok; }
async function reviewerUnitOut(tx: Tx, reviewId: string) { const [r] = await tx.execute<{ok:boolean}>(sql`select app.onehr_reviewer_unit_out(${reviewId}::uuid) as ok`); return !!r?.ok; }
async function participates(tx: Tx, reviewId: string) { const [r] = await tx.execute<{ok:boolean}>(sql`select app.assessment_review_participates(${reviewId}::uuid) as ok`); return !!r?.ok; }
async function requireParticipant(tx: Tx, reviewId: string) { if (!await participates(tx,reviewId)) throw Error('This employee is not participating in the cycle.'); }
/** D-TM-01 (0620): a line manager reads panel membership through the definer projection, never raw rater rows,
 * so answers, remarks and principle comments stay out of reach. Dates map as drizzle maps a timestamptz column. */
type PanelMember={requestId:string;peerEmploymentId:string;relationship:string;submittedAt:Date|null;archivedAt:Date|null;resetAt:Date|null;archiveReason:string|null};
type PanelMemberRow={request_id:string;peer_employment_id:string;relationship:string;submitted_at:string|null;archived_at:string|null;reset_at:string|null;archive_reason:string|null};
const panelAt=(v:string|null)=>v==null?null:new Date(v);
const panelMember=(r:PanelMemberRow):PanelMember=>({requestId:r.request_id,peerEmploymentId:r.peer_employment_id,relationship:r.relationship,submittedAt:panelAt(r.submitted_at),archivedAt:panelAt(r.archived_at),resetAt:panelAt(r.reset_at),archiveReason:r.archive_reason});
async function managerPanel(tx:Tx,reviewId:string){return (await tx.execute<PanelMemberRow>(sql`select * from app.onehr_manager_panel(${reviewId}::uuid)`)).map(panelMember);}
async function managerPanelPeers(tx:Tx,reviewId:string){
 const rows=await tx.execute<PanelMemberRow&{peer_name:string}>(sql`select m.*,f.peer_name from app.onehr_manager_panel(${reviewId}::uuid) m join peer_feedback_request f on f.id=m.request_id where m.archived_at is null order by f.peer_name,m.request_id`);
 return rows.map(r=>{const m=panelMember(r);return {requestId:m.requestId,employmentId:m.peerEmploymentId,name:r.peer_name,relationship:m.relationship,submittedAt:m.submittedAt,archivedAt:m.archivedAt,resetAt:m.resetAt,archiveReason:m.archiveReason};});
}
async function setManagerPanelMember(tx:Tx,requestId:string,archived:boolean,relationship:string|null=null){await tx.execute(sql`select app.onehr_manager_panel_member(${requestId}::uuid,${archived}::boolean,${relationship}::text)`);}
async function canWritePlanRemark(tx:Tx,reviewId:string){const [r]=await tx.execute<{ok:boolean}>(sql`select app.assessment_plan_remark_writer(${reviewId}::uuid) as ok`);return !!r?.ok;}
async function requireAdmin(tx: Tx, cycleId: string) { if (!await isAdmin(tx,cycleId)) throw Error('Performance administrator access is required.'); }
/**
 * ADR-0142: a performance partner administers OneHR assessments but never writes the kernel review. Decide that
 * by the ACTOR's authority over the subject's company, not by whether RLS let the UPDATE through: a partner who
 * is also the subject's manager passes performance_review RLS on the manager path.
 */
async function requireKernelReviewWriter(tx: Tx, companyId: string, refusal: string) {
  const [row]=await tx.execute<{ok:boolean}>(sql`select app.can_admin_perfcomp_for(${companyId}::uuid) as ok`);
  if(!row?.ok)throw Error(refusal);
}
/** A line manager's rating uses `lm.moderate`; anyone else moderating a KPI uses `mx.moderate` (`_pm_mod_ability`). */
async function requireModerationSwitchTx(tx:Tx,ctx:SessionContext,r:Awaited<ReturnType<typeof loadReview>>) {
  const [own]=await tx.execute<{ok:boolean|null}>(sql`select app.onehr_own_employment(${r.native.reviewerEmploymentId}::uuid) as ok`);
  await requireLeaderSwitchTx(tx,ctx,r.row.cycleId,moderationAbility(!!own?.ok,false));
}
async function requireConfirmSwitchTx(tx:Tx,ctx:SessionContext,reviewId:string) {
  const r=await loadReview(tx,reviewId);await requireLeaderSwitchTx(tx,ctx,r.row.cycleId,'lm.moderate');
}
/** Who may moderate this person's KPIs. The Executive Chairman's rule takes him and his delegate out (chair-state.ts). */
async function moderatorChoices(tx:Tx,id:string){const barred=await reviewChairBarred(tx,id);const [r]=await tx.execute<{value:{id:string;name:string;personId:string}[]}>(sql`select app.onehr_moderator_choices(${id}::uuid) as value`);return (r?.value??[]).filter(m=>!barred.includes(m.id));}
async function notifyKpiApprovers(tx:Tx,ctx:SessionContext,id:string,kpis:KPI[],phase:'setting'|'results') {
 const allowed=await moderatorChoices(tx,id);
 const employmentIds=[...new Set(kpis.map(k=>phase==='setting'?pendingSettingApprover(k):pendingKpiApprover(k)).filter((id):id is string=>!!id&&allowed.some(m=>m.id===id)))];
 if(employmentIds.length)await audit(tx,ctx,id,'kpi-approval-needed',{employmentIds,phase});
}


/** One author owns one overall PM remark. The review column is only a DB-maintained compatibility cache. */
async function saveReviewerRemarkTx(tx:Tx,ctx:SessionContext,reviewId:string,text:string) {
  if(!ctx.userId)throw Error('Sign in to save your remark.');
  const remark=note.parse(text);assertOverallRemark(remark);
  const [prior]=await tx.select().from(assessmentReviewerRemark).where(and(eq(assessmentReviewerRemark.reviewId,reviewId),eq(assessmentReviewerRemark.actorUserId,ctx.userId))).for('update');
  if(prior?.remark===remark||!prior&&!remark)return;
  if(prior)await tx.update(assessmentReviewerRemark).set({remark}).where(eq(assessmentReviewerRemark.id,prior.id));
  else await tx.insert(assessmentReviewerRemark).values({tenantId:ctx.tenantId,reviewId,actorUserId:ctx.userId,actorRole:await isManager(tx,reviewId)?'line_manager':'approver',remark});
  await audit(tx,ctx,reviewId,'reviewer-remark-saved',{fields:['remark']});
}

type ReviewerRemark={actorUserId:string|null;author:string;remark:string;role:string;legacy:boolean};
async function lockedReviewerRemarksTx(tx:Tx,reviewId:string) {
  const [row]=await tx.execute<{value:ReviewerRemark[]}>(sql`select app.assessment_locked_reviewer_remarks(${reviewId}::uuid) as value`);
  return row?.value??[];
}

/** Source journey locks require the LINE MANAGER's own remark when their scoped preview changes band. */
async function assertJourneyReviewerRemark(tx:Tx,ctx:SessionContext,r:Awaited<ReturnType<typeof loadReview>>,kpis:KPI[]) {
 if(!await isManager(tx,r.row.reviewId))return;
 const [draft]=await tx.select().from(assessmentDraft).where(and(eq(assessmentDraft.reviewId,r.row.reviewId),eq(assessmentDraft.actorUserId,ctx.userId!),eq(assessmentDraft.kind,'moderation'),eq(assessmentDraft.contextId,r.row.reviewId)));
 const privateValues=draft?assessmentDraftSchema.parse(draft.payload):null;
 const mine=kpis.filter(k=>!k.hrOwned&&kpiApprovers(k).some(id=>r.native.ownEmploymentIds.includes(id)));
 const preview=mine.map(k=>{const own=k.approvalChain?.find(step=>r.native.ownEmploymentIds.includes(step.employmentId)&&step.at);return {...k,locked:true,approvedActual:own?.actual??(privateValues?.kind==='moderation'?privateValues.lines.find(l=>l.id===k.id)?.actual:null)??k.approvedActual??k.actual};});
 const self=scorecard(mine,r.cycle.policy,r.row.companyId,false),moderated=scorecard(preview,r.cycle.policy,r.row.companyId,true);
 const [remark]=await tx.select({text:assessmentReviewerRemark.remark}).from(assessmentReviewerRemark).where(and(eq(assessmentReviewerRemark.reviewId,r.row.reviewId),eq(assessmentReviewerRemark.actorUserId,ctx.userId!)));
 if(self.band&&moderated.band&&self.band!==moderated.band&&!remark?.text.trim())throw Error('Your moderation changes the overall band for your assigned KPIs. Add your overall remark before confirming.');
}

async function pruneModerationDraftTx(tx:Tx,ctx:SessionContext,reviewId:string,kpiId:string,reviewRevision:number) {
 const [draft]=await tx.select().from(assessmentDraft).where(and(eq(assessmentDraft.reviewId,reviewId),eq(assessmentDraft.actorUserId,ctx.userId!),eq(assessmentDraft.kind,'moderation'),eq(assessmentDraft.contextId,reviewId))).for('update');
 if(!draft)return;const payload=assessmentDraftSchema.parse(draft.payload);if(payload.kind!=='moderation')return;
 const lines=payload.lines.filter(l=>l.id!==kpiId);
 if(!lines.length)await clearAssessmentDraftTx(tx,ctx,reviewId,'moderation');
 else await tx.update(assessmentDraft).set({payload:{...payload,lines,remark:''},revision:draft.revision+1,reviewRevision,updatedAt:new Date()}).where(eq(assessmentDraft.id,draft.id));
}

/** Called by the existing cycle opener inside its transaction. No second roster or identity master. */
export async function initializeOnehrCycleTx(tx: Tx, ctx: SessionContext, cycleId: string, reviewIds?:string[]) {
  const [configured]=await tx.select().from(onehrCycle).where(eq(onehrCycle.cycleId,cycleId));
  if (!configured) return;
  await requireAdmin(tx,cycleId);
  const policy=policySchema.parse(configured.policy);
  const reviews=await tx.select({id:performanceReview.id,employmentId:employment.id,companyId:employment.companyId,grade:jobGrade.code}).from(performanceReview).innerJoin(employment,eq(employment.id,performanceReview.employmentId)).leftJoin(jobGrade,eq(jobGrade.id,employment.gradeId)).where(and(eq(performanceReview.cycleId,cycleId),reviewIds?inArray(performanceReview.id,reviewIds):undefined,sql`not exists(select 1 from performance_onehr_review ar where ar.review_id=${performanceReview.id})`));
  for (const r of reviews) {
    const grade=(r.grade??'').replace(/^JG\s*/i,'').trim();
    const [role]=await tx.select({department:department.name,title:position.title}).from(assignment).innerJoin(department,eq(department.id,assignment.departmentId)).leftJoin(position,eq(position.id,assignment.positionId)).where(and(eq(assignment.employmentId,r.employmentId),isNull(assignment.supersededAt),sql`${assignment.validFrom}<=${todayInKualaLumpur()}::date and (${assignment.validTo} is null or ${assignment.validTo}>${todayInKualaLumpur()}::date)`)).orderBy(desc(assignment.validFrom)).limit(1);
    const [own]=await tx.execute<{id:string|null}>(sql`select app.onehr_career_self_profile(${r.employmentId}::uuid) as id`);
    const picked=own?.id??null;
    const chosen=resolveTechnicalProfile(policy.profiles,{companyId:r.companyId,employmentId:r.employmentId,department:role?.department??'',title:role?.title??'',grade},picked);
    const statements=policy.modules.tm?frameworkFor(policy,grade):[];
    const competencies:Competency[]=(chosen?technicalProfilePlan(chosen.profile,policy.skills??[]):[]).map(s=>({...s,self:null,selfRemark:'',manager:null,managerRemark:''}));
    await tx.insert(onehrReview).values({tenantId:ctx.tenantId,reviewId:r.id,cycleId,employmentId:r.employmentId,companyId:r.companyId,grade,statements,competencies,profileId:chosen?.profile.id??null,profileMatch:chosen?.source??null});
  }
}
export async function assertStandardCycleTx(tx:Tx,cycleId:string) {
  const [r]=await tx.select({id:onehrCycle.cycleId}).from(onehrCycle).where(eq(onehrCycle.cycleId,cycleId));
  if(r)throw Error('Use the performance and talent review for this cycle.');
}
/** Archiving preserves incomplete work and the last signed rating ledger; it never finalizes results for Rewards. */
export async function prepareAssessmentClosureTx(tx:Tx,ctx:SessionContext,cycleId:string) {
  const [configured]=await tx.select().from(onehrCycle).where(eq(onehrCycle.cycleId,cycleId));
  if(!configured)return;
  if(!isCycleSuper(ctx))throw Error(CLOSE_SUPER_REFUSAL);
  await requireAdmin(tx,cycleId);
  const gate=await cycleCloseBlockersTx(tx,cycleId),refusal=closeRefusal(gate.blocking);
  if(refusal)throw Error(closeRefusalFor(gate.name,refusal));
  // D-P1-22 D8: a closed cycle keeps the unit exclusion that applied on its close day.
  await tx.execute(sql`select app.assessment_unit_exclusion_pin(${cycleId}::uuid)`);
  // History reads the leaders of this day (app.onehr_closed_day); closing again writes the later one.
  await tx.update(onehrCycle).set({closedOn:sql`(now() at time zone 'Asia/Kuala_Lumpur')::date`}).where(eq(onehrCycle.cycleId,cycleId));
  await audit(tx,ctx,cycleId,'cycle-closed',{info:gate.info.map(i=>({kind:i.kind,count:i.count}))});
}
export async function configureOnehrCycle(ctx:SessionContext,cycleId:string,expected:number|null,raw?:unknown) {
  return withPerformanceTenant(ctx,async tx=>{
    uuid.parse(cycleId);
    const [native]=await tx.select().from(reviewCycle).where(eq(reviewCycle.id,cycleId)).for('update');
    if(!native)throw Error('Cycle not found.');await requireAdmin(tx,cycleId);
    if(native.status!=='draft')throw Error('Assessment policy is fixed when the cycle opens.');
    const [held]=await tx.select({policy:onehrCycle.policy}).from(onehrCycle).where(eq(onehrCycle.cycleId,cycleId)),kept=held&&policySchema.parse(held.policy);
    // The panel size and rater cap are the super admin's (panel-rules.ts): a policy save keeps what the cycle has.
    const policy=earlyYearPolicy({...policySchema.parse(raw??await assessmentDefaultPolicyTx(tx,native.companyId)),panelTarget:kept?kept.panelTarget:5,raterCap:kept?.raterCap});
    // Once the cycle names the line manager's Grade H part, a save that leaves it out keeps it.
    if(kept?.windows.gradeh_lm&&!policy.windows.gradeh_lm)policy.windows={...policy.windows,gradeh_lm:kept.windows.gradeh_lm};
    if(raw!==undefined&&policy.half!==undefined)for(const key of cycleModuleKeys){
      const why=moduleUnused(key,policy.half,Number(native.periodStart.slice(0,4)));
      if(why&&policy.modules[key]===true)throw Error(`${cycleModuleLabels[key]} can't be switched on. ${why}.`);
    }
    const {size}=await panelRulesTx(tx,cycleId);if(policy.minValid>(size??20))throw Error(size===null?'The valid response minimum cannot be more than 20.':'The valid response minimum cannot exceed the assessor panel size.');
    for(const profile of policy.profiles){
      if(profile.companyId){const [scope]=await tx.execute<{ok:boolean}>(sql`select app.onehr_admin(${profile.companyId}::uuid) as ok`);if(!scope?.ok)throw Error('A competency profile company is outside your scope.');}
      if(profile.employmentIds?.length){const selected=await tx.select({id:onehrEmployment.id,companyId:onehrEmployment.companyId}).from(onehrEmployment).where(inArray(onehrEmployment.id,profile.employmentIds));if(selected.length!==new Set(profile.employmentIds).size||profile.companyId&&selected.some(e=>e.companyId!==profile.companyId))throw Error('Profile assignments must use visible native employments in the configured company.');}
    }
    const [existing]=await tx.select().from(onehrCycle).where(eq(onehrCycle.cycleId,cycleId));
    // The Grade H switch is changed only on its settings page (super admin): a policy save keeps it.
    policy.modules.gradeh=existing?policySchema.parse(existing.policy).modules.gradeh:undefined;
    // The framework's words are the super admin's: a policy or catalogue save by anyone else keeps them.
    const words=(p:Policy)=>JSON.stringify([p.framework,leadershipPrinciples(p)]);
    if(raw!=null&&words(policy)!==words(kept??policySchema.parse(await assessmentDefaultPolicyTx(tx,native.companyId)))&&!(await loadAccess(tx,ctx)).isSuper)throw Error(FRAMEWORK_SUPER);
    if(raw!=null)await publishAssessmentCatalogueTx(tx,ctx,cycleId,existing?policySchema.parse(existing.policy):defaultPolicy(framework),policy);
    if(existing){revision(existing.revision,expected!);await tx.update(onehrCycle).set({policy,revision:existing.revision+1}).where(eq(onehrCycle.cycleId,cycleId));}
    else {if(expected!=null)throw Error('Reload before configuring this cycle.');await tx.insert(onehrCycle).values({tenantId:ctx.tenantId,cycleId,policy});}
    await audit(tx,ctx,cycleId,'policy-configured',{policyDigest:hash(policy)});
  });
}

const FRAMEWORK_SUPER='Only the super admin changes the leadership framework.';
/** Submitted 360 forms in this cycle, for the note shown before the super admin changes its words. */
export async function frameworkSubmittedCount(ctx:SessionContext,cycleId:string):Promise<number>{
 return withPerformanceTenant(ctx,async tx=>{
  if(!(await loadAccess(tx,ctx)).isSuper)return 0;
  const members=panelMembers(tx,{cycleId});
  const [row]=await tx.select({n:sql<number>`count(*)::int`}).from(members).where(sql`${members.submittedAt} is not null and ${members.archivedAt} is null`);
  return row?.n??0;
 });
}
/** The super admin amends the active cycle's own framework; the database refreshes only unfinished reviews. */
export async function updateAssessmentFramework(ctx:SessionContext,cycleId:string,expected:number,raw:unknown){
 const edit=frameworkEditSchema.parse(raw);
 return withPerformanceTenant(ctx,async tx=>{
  if(!ctx.userId)throw Error('Sign in to edit the leadership framework.');
  if(!(await loadAccess(tx,ctx)).isSuper)throw Error(FRAMEWORK_SUPER);
  await requireAdmin(tx,cycleId);const cycle=await loadCycle(tx,cycleId,true);revision(cycle.config.revision,expected);
  if(!['draft','open','calibration'].includes(cycle.native.status))throw Error('The archived leadership framework is read-only.');
  const next=editLeadershipFramework(cycle.policy,edit,()=>randomUUID());
  await publishAssessmentCatalogueTx(tx,ctx,cycleId,cycle.policy,next);
  await tx.update(onehrCycle).set({policy:next,revision:cycle.config.revision+1}).where(eq(onehrCycle.cycleId,cycleId));
  await audit(tx,ctx,cycleId,'framework-updated',{edit,previous:{framework:cycle.policy.framework,principles:cycle.policy.leadershipPrinciples??null},next:{framework:next.framework,principles:next.leadershipPrinciples}});
 });
}

/** Operational module switches preserve all inputs, approvals and historical results. */
/** People who have saved or submitted something in each module. Lists an admin loaded do not count. */
async function moduleStartedTx(tx:Tx,cycleId:string):Promise<Record<CycleModuleKey,number>> {
 const res=await tx.execute(sql`
  WITH r AS (SELECT * FROM performance_onehr_review WHERE cycle_id=${cycleId})
  SELECT
   (SELECT count(DISTINCT r.employment_id) FROM r JOIN performance_assessment_conversation c ON c.review_id=r.review_id)::int AS review,
   (SELECT count(DISTINCT r.employment_id) FROM r WHERE r.results_submitted_at IS NOT NULL OR coalesce(r.self_remark,'')<>'' OR coalesce(r.manager_remark,'')<>''
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(r.kpis) k WHERE k->>'setting' IN ('proposed','returned') OR k->'checkIn' IS NOT NULL
       OR coalesce(k->>'note','')<>'' OR (k->>'locked')::boolean OR jsonb_array_length(coalesce(k->'settingApprovals','[]'::jsonb))>0))::int AS pm,
   (SELECT count(DISTINCT q.employment_id) FROM (
     SELECT r.employment_id FROM r JOIN performance_onehr_evidence e ON e.review_id=r.review_id
     UNION SELECT r.employment_id FROM r JOIN performance_assessment_attachment_link a ON a.review_id=r.review_id) q)::int AS evidence,
   (SELECT count(DISTINCT q.employment_id) FROM (
     SELECT r.employment_id FROM r WHERE r.competency_status IN ('submitted','reviewed')
       OR EXISTS(SELECT 1 FROM jsonb_array_elements(r.competencies) k WHERE k->>'self' IS NOT NULL OR k->>'manager' IS NOT NULL)
     UNION SELECT r.employment_id FROM r JOIN performance_onehr_panel p ON p.review_id=r.review_id WHERE p.submitted_at IS NOT NULL) q)::int AS tm,
   (SELECT count(DISTINCT r.employment_id) FROM r JOIN performance_onehr_plan p ON p.review_id=r.review_id)::int AS idp,
   (SELECT count(DISTINCT e.employment_id) FROM performance_onehr_calibration_entry e JOIN performance_onehr_calibration s ON s.id=e.session_id
     WHERE s.cycle_id=${cycleId} AND s.tier<>'hod' AND (e.locked_at IS NOT NULL OR e.performance_locked_at IS NOT NULL OR e.potential_locked_at IS NOT NULL
       OR e.performance IS DISTINCT FROM e.original_performance OR e.potential IS DISTINCT FROM e.original_potential))::int AS calibration`);
 return (res as unknown as Record<CycleModuleKey,number>[])[0];
}

export async function updateAssessmentModules(ctx:SessionContext,cycleId:string,expected:number,raw:unknown) {
 const wanted=policySchema.shape.modules.parse(raw);
 if(!isCycleSuper(ctx))throw Error(SUPER_REFUSAL);
 return withPerformanceTenant(ctx,async tx=>{
  uuid.parse(cycleId);await requireAdmin(tx,cycleId);const cycle=await loadCycle(tx,cycleId,true);revision(cycle.config.revision,expected);
  if(!['open','calibration','closed'].includes(cycle.native.status))throw Error('Change modules only in an active cycle.');
  const all=(m:typeof wanted)=>({pm:m.pm,tm:m.tm,idp:m.idp,evidence:m.evidence,calibration:m.calibration!==false,review:m.review!==false});
  const half=cycle.policy.half!==undefined?cycle.policy.half:isEarlyYearCycle(cycle.policy)?0:cycle.policy.kind==='mid_year'?1:cycle.policy.kind==='year_end'?2:null;
  const change=moduleChange({closed:cycle.native.status==='closed',half,year:Number(cycle.native.periodStart.slice(0,4)),
   was:all(cycle.policy.modules),wanted:all(wanted),started:await moduleStartedTx(tx,cycleId)});
  if('error' in change)throw Error(change.error);
  const modules={...change.modules,gradeh:cycle.policy.modules.gradeh};
  await tx.update(onehrCycle).set({policy:earlyYearPolicy({...cycle.policy,modules}),revision:cycle.config.revision+1}).where(eq(onehrCycle.cycleId,cycleId));
  await audit(tx,ctx,cycleId,'modules-updated',{previous:cycle.policy.modules,next:modules});
 });
}

/** Operational deadlines can change without reopening inputs or changing assessment rules. */
export async function updateOnehrWindows(ctx:SessionContext,cycleId:string,expected:number,raw:unknown,reason:string) {
  const sent=policySchema.shape.windows.parse(raw);z.string().trim().min(1).max(4000).parse(reason);
  return withPerformanceTenant(ctx,async tx=>{
    uuid.parse(cycleId);await requireAdmin(tx,cycleId);if(!(await loadAccess(tx,ctx)).isSuper)throw Error('Only the super admin sets part dates.');const cycle=await loadCycle(tx,cycleId,true);revision(cycle.config.revision,expected);
    if(!['open','calibration'].includes(cycle.native.status))throw Error('Change active-cycle deadlines only; closed periods are read-only.');
    const was=cycle.policy.windows.gradeh_lm,windows=was&&!sent.gradeh_lm?{...sent,gradeh_lm:was}:sent;
    await tx.update(onehrCycle).set({policy:{...cycle.policy,windows},revision:cycle.config.revision+1}).where(eq(onehrCycle.cycleId,cycleId));
    await audit(tx,ctx,cycleId,'windows-updated',{reason,previous:cycle.policy.windows,next:windows});
  });
}

/** Whole-scorecard setting. Client state cannot set approval, moderation or results. */
export async function saveOnehrKpis(ctx:SessionContext,reviewId:string,expected:number,raw:unknown,propose=false) {
 return withPerformanceTenant(ctx,tx=>saveOnehrKpisTx(tx,ctx,reviewId,expected,raw,propose));
}
export async function saveOnehrKpisTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number,raw:unknown,propose=false,aiBases:ReadonlyMap<string,number>=new Map()) {
  const inputs=z.array(kpiSettingInputSchema).max(100).parse(raw);
  if(new Set(inputs.map(k=>k.id)).size!==inputs.length)throw Error('Duplicate KPI.');
  if(new Set(inputs.map(k=>k.title)).size!==inputs.length)throw Error('A KPI title can appear only once on your scorecard.');
    const r=await loadReview(tx,reviewId,true);await writable(tx,r,'pm_setting',expected,'self');if(!r.cycle.policy.modules.pm)throw Error('Performance assessment is disabled.');if(r.cycle.policy.kpiOneWay)throw Error(ONE_WAY_REFUSAL);
    if(r.kpis.some(k=>k.setting==='approved'||k.setting==='proposed'))throw Error('The scorecard is already proposed or approved.');
    const moderators=await moderatorChoices(tx,reviewId),barred=await reviewChairBarred(tx,reviewId);
    const catalogue=await availableKpiLibraryTx(tx,r);
    if(inputs.some(k=>k.libraryId&&!catalogue.some(item=>item.id===k.libraryId)&&!r.kpis.some(old=>old.id===k.id&&old.buKpiId&&old.libraryId===k.libraryId)))throw Error('A selected library KPI is no longer available for your role.');
    const posted:KPI[]=inputs.map(k=>{
      const moderatorEmploymentId=settingModerator(r.kpis.find(old=>old.id===k.id),r.native.reviewerEmploymentId,moderators.map(m=>m.id),k.approverEmploymentIds?.filter(id=>!barred.includes(id)),k.moderatorEmploymentId&&barred.includes(k.moderatorEmploymentId)?null:k.moderatorEmploymentId);
      // The Executive Chairman's direct reports may have nobody to name: HR has nobody to assign either.
      if(propose&&!moderatorEmploymentId&&!barred.length)throw Error('HR must assign an active KPI moderator before this scorecard can be proposed.');
      const previous=r.kpis.find(old=>old.id===k.id),choice=catalogue.find(l=>l.id===k.libraryId);
      const aiBase=aiBases.get(k.id);
      const generated=choice&&aiBase!=null&&Number.isFinite(aiBase)&&aiBase>0&&hasLibrarySpread(choice)&&JSON.stringify(spreadScoring(choice.scoring,choice.spread,aiBase))===JSON.stringify(k.scoring);
      const numberSource=generated?'ai':settingNumberSource(k.scoring,choice,previous);
      return {...k,buKpiId:previous?.buKpiId,buPrev:previous?.buPrev,numberSource,moderatorSource:r.kpis.find(old=>old.id===k.id)?.moderatorSource??'line',moderatorEmploymentId,approvalChain:moderatorEmploymentId?[{employmentId:moderatorEmploymentId,actual:null,remark:'',at:null}]:[],setting:propose?'proposed':'draft',settingApprovals:[],settingRemark:'',actual:null,note:'',approvedActual:null,moderationRemark:'',locked:false};
    });
    const kpis=keepLinkedKpis(r.kpis,posted);
    const mechanism=r.cycle.policy.bBands.some(b=>b.companyId===r.row.companyId)?'B':'A';
    if(kpis.some(k=>k.scoring.mechanism!==mechanism))throw Error('Use the scoring mechanism configured for this company.');
    const configuredVariant=r.cycle.policy.bBands.find(b=>b.companyId===r.row.companyId)?.variant??'base';
    if(kpis.some(k=>k.scoring.mechanism==='B'&&k.scoring.variant!==configuredVariant))throw Error('Use the achievement variant configured for this company.');
    if(propose)validateScorecard(kpis);
    await touchReview(tx,reviewId,{kpis});await audit(tx,ctx,reviewId,propose?'scorecard-proposed':'scorecard-saved');if(propose)await notifyKpiApprovers(tx,ctx,reviewId,kpis,'setting');
    return r.row.revision+1;
}
export async function approveOnehrScorecard(ctx:SessionContext,reviewId:string,expected:number,approve:boolean,remark:string) {
  note.parse(remark);
  return withPerformanceTenant(ctx,tx=>approveOnehrScorecardTx(tx,ctx,reviewId,expected,approve,remark));
}
export async function approveOnehrScorecardTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number,approve:boolean,remark:string) {
  note.parse(remark);
    const r=await loadReview(tx,reviewId,true);await writable(tx,r,'pm_setting_approve',expected,'moderator');
    if(!r.kpis.length||!r.kpis.some(k=>k.setting==='proposed'))throw Error('The employee must propose the whole scorecard.');
    const allowed=await moderatorChoices(tx,reviewId);
    const actionable=r.kpis.filter(k=>{const id=pendingSettingApprover(k);return id&&r.native.ownEmploymentIds.includes(id)&&allowed.some(m=>m.id===id);});
    if(!actionable.length)throw Error('No proposed KPI is awaiting your turn in the approval chain.');
    if(!approve&&!remark.trim())throw Error('Explain what needs changing.');
    // A card already holding a bad scale must still be returnable, so only an approval checks it.
    if(approve)validateScorecard(r.kpis);
    const kpis=r.kpis.map(k=>{
      const pending=pendingSettingApprover(k),acts=actionable.some(a=>a.id===k.id);
      const settingApprovals=acts?[...(k.settingApprovals??[]),{employmentId:pending!,action:approve?'approved' as const:'returned' as const,remark,at:new Date().toISOString()}]:k.settingApprovals;
      return {...k,setting:!approve?'returned' as const:acts&&settingApprovals!.length===kpiApprovers(k).length?'approved' as const:k.setting,settingApprovals,settingRemark:acts||!approve?remark:k.settingRemark};
    });
    await touchReview(tx,reviewId,{kpis});await audit(tx,ctx,reviewId,approve?'scorecard-approved':'scorecard-returned',{reason:remark,kpiIds:actionable.map(k=>k.id)});
    if(approve)await notifyKpiApprovers(tx,ctx,reviewId,kpis,'setting');
}

const submittedLineWhy="Your check-in is submitted, so this can't be changed. Only a KPI that Group People added after you submitted is open for you.";
/** The lines given to someone after they submitted, still theirs to answer; empty before they submit. */
const addedKpis=(r:Awaited<ReturnType<typeof loadReview>>)=>r.row.resultsSubmittedAt?r.kpis.filter(k=>k.addedOpen):[];
/** Submit the results; once they are in, submit only the lines added since. Everything already sent stays as it was. */
export async function submitOnehrResults(ctx:SessionContext,reviewId:string,expected:number,raw:unknown,overallRemark='') {
  note.parse(overallRemark);
  const inputs=z.array(z.object({id:uuid,actual:z.number().finite(),note})).parse(raw);
  return withPerformanceTenant(ctx,async tx=>{
    const r=await loadReview(tx,reviewId,true),adding=addedKpis(r);await writable(tx,r,'pm_results',expected,'self',adding.length>0);
    if(r.cycle.policy.kind==='quarterly')throw Error('Quarterly cycles collect KPI check-in status, not numeric results.');
    if(isEarlyYearCycle(r.cycle.policy))throw Error('Only KPI setting runs in an Early Year.');
    if(!adding.length&&r.row.resultsSubmittedAt||!r.kpis.length||r.kpis.some(k=>k.setting!=='approved'))throw Error('An approved scorecard is required and results can be submitted once.');
    const ownKpis=adding.length?adding:r.kpis.filter(k=>!k.hrOwned);
    if(adding.length&&inputs.some(i=>!adding.some(k=>k.id===i.id)))throw Error(submittedLineWhy);
    if(inputs.length!==ownKpis.length||new Set(inputs.map(k=>k.id)).size!==inputs.length||ownKpis.some(k=>!inputs.some(i=>i.id===k.id)))throw Error('Provide every employee-owned KPI result. Company KPI results are filled by HR.');
    const kpis=r.kpis.map(k=>({...k,...inputs.find(i=>i.id===k.id)!}));scorecard(kpis,r.cycle.policy,r.row.companyId,false);
    if(!adding.length)assertOverallRemark(overallRemark,true);
    const [lockedProof]=r.cycle.policy.modules.evidence?await tx.execute<{value:{attachmentId:string;kpiId:string}[]}>(sql`select app.assessment_file_lock_proof(${reviewId}::uuid) as value`):[];
    const linked=(lockedProof?.value??[]).map(({attachmentId,kpiId})=>({attachmentId,kpiId}));
    // The files sent the first time stay as they were; only the added lines' own join them.
    const submittedProof=adding.length?[...r.row.submittedProof,...linked.filter(a=>adding.some(k=>k.id===a.kpiId))]:linked;
    if(r.cycle.policy.modules.evidence){
      const standout=kpis.filter(k=>{if(k.hrOwned||adding.length&&!adding.some(a=>a.id===k.id))return false;const value=scorecard([{...k,weightBp:10000}],r.cycle.policy,r.row.companyId,false);return ['AE','OU'].includes(value.band??'');});
      if(standout.some(k=>!linked.some(a=>a.kpiId===k.id)))throw Error('Attach a supporting file to every Above Expectation or Outstanding KPI before submitting.');
    }
    await clearAssessmentDraftTx(tx,ctx,reviewId,'results');
    if(adding.length){
      const answered=kpis.map(k=>adding.some(a=>a.id===k.id)?{...k,addedOpen:undefined}:k);
      await touchReview(tx,reviewId,{kpis:answered,submittedProof});await stepSubmitted(tx,r,'pm_results',true);
      await audit(tx,ctx,reviewId,'results-added-submitted',{kpis:adding.map(k=>({id:k.id,title:k.title}))});await notifyKpiApprovers(tx,ctx,reviewId,answered,'results');
      return;
    }
    await touchReview(tx,reviewId,{kpis,submittedProof,selfRemark:overallRemark,resultsSubmittedAt:new Date(),...(kpis.every(k=>k.locked)?{managerPerformance:scorecard(kpis,r.cycle.policy,r.row.companyId,true).band,managerScore:String(scorecard(kpis,r.cycle.policy,r.row.companyId,true).score)}:{})});await stepSubmitted(tx,r,'pm_results',true);await audit(tx,ctx,reviewId,'results-submitted');await notifyKpiApprovers(tx,ctx,reviewId,kpis,'results');
  });
}
export async function saveOnehrKpiCheckIn(ctx:SessionContext,reviewId:string,expected:number,kpiId:string,answer:typeof checkInAnswers[number],text:string) {
 return withPerformanceTenant(ctx,tx=>saveOnehrKpiCheckInTx(tx,ctx,reviewId,expected,kpiId,answer,text));
}
export async function saveOnehrKpiCheckInTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number,kpiId:string,answer:typeof checkInAnswers[number],text:string) {
 uuid.parse(kpiId);z.enum(checkInAnswers).parse(answer);note.parse(text);
  const r=await loadReview(tx,reviewId,true);await writable(tx,r,'pm_results',expected,'self');
  if(!r.cycle.policy.modules.pm||r.cycle.policy.kind!=='quarterly')throw Error('KPI status check-ins belong to quarterly cycles.');
  if(!mayCheckInAs(await loadAccess(tx,ctx))||(await bgLeaderCyclesTx(tx,ctx,await workspaceSessionsTx(tx))).has(r.cycle.native.id))throw Error('You have no KPI check-in in this cycle.');
  const k=r.kpis.find(k=>k.id===kpiId);if(!k||k.hrOwned)throw Error('This KPI is not yours to check in.');
  if(storedTextRefusal(text,'self'))throw Error(STORE_TEXT_REFUSAL);
  const checkIn={answer,note:text,at:new Date().toISOString(),userId:ctx.userId!};
  await touchReview(tx,reviewId,{kpis:r.kpis.map(k=>k.id===kpiId?{...k,checkIn}:k)});
  await audit(tx,ctx,reviewId,'kpi-checkin-saved',{kpiId,fields:(['answer','note'] as const).filter(field=>k.checkIn?.[field]!==checkIn[field])});
}
export async function moderateOnehrKpi(ctx:SessionContext,reviewId:string,expected:number,kpiId:string,actual:number,remark:string) {
 return withPerformanceTenant(ctx,tx=>moderateOnehrKpiTx(tx,ctx,reviewId,expected,kpiId,actual,remark));
}
export async function moderateOnehrKpiTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number,kpiId:string,actual:number,remark:string,journey=false) {
  uuid.parse(kpiId);z.number().finite().parse(actual);note.parse(remark);

    const r=await loadReview(tx,reviewId,true);await writable(tx,r,'pm_approve',expected,'moderator');
    if(!await isModerator(tx,reviewId,kpiId))throw Error('This KPI is assigned to another moderator.');
    await requireModerationSwitchTx(tx,ctx,r);
    const k=r.kpis.find(k=>k.id===kpiId);if(!r.row.resultsSubmittedAt||!k||k.locked)throw Error('This KPI is not awaiting moderation.');
    if(actual!==(k.approvedActual??k.actual)&&!remark.trim())throw Error('Explain the adjusted result.');
    const chain=k.approvalChain?.length?k.approvalChain:[{employmentId:k.moderatorEmploymentId!,actual:null,remark:'',at:null}];
    const next=chain.findIndex(step=>!step.at);if(next<0)throw Error('This KPI chain is complete.');
    const approvalChain=chain.map((step,i)=>i===next?{...step,actual,remark,at:new Date().toISOString()}:step);
    const kpis=r.kpis.map(k=>k.id===kpiId?{...k,approvalChain,approvedActual:actual,moderationRemark:remark,locked:approvalChain.every(step=>step.at!=null)}:k);
    if(journey)await assertJourneyReviewerRemark(tx,ctx,r,kpis);
    // O1 (D-P1-22): nobody can confirm the band while the stored reviewer's unit is out, so the completing lock stores it.
    const final=journey||await reviewerUnitOut(tx,reviewId)?scorecard(kpis,r.cycle.policy,r.row.companyId,true):null;
    await touchReview(tx,reviewId,{kpis,...(final?.score!=null?{managerPerformance:final.band,managerScore:String(final.score)}:{})});
    await pruneModerationDraftTx(tx,ctx,reviewId,kpiId,r.row.revision+1);if(final?.score!=null)await stepSubmitted(tx,r,'pm_approve',false);await audit(tx,ctx,reviewId,'kpi-moderated',{kpiId});await notifyKpiApprovers(tx,ctx,reviewId,kpis,'results');
}

export async function confirmOnehrPerformance(ctx:SessionContext,reviewId:string,expected:number,band:PMBand,remark:string) {
 return withPerformanceTenant(ctx,tx=>confirmOnehrPerformanceTx(tx,ctx,reviewId,expected,band,remark));
}
export async function confirmOnehrPerformanceTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number,band:PMBand,remark:string) {
  z.enum(pmBands).parse(band);note.parse(remark);
  await requireConfirmSwitchTx(tx,ctx,reviewId);

    const r=await loadReview(tx,reviewId,true);await writable(tx,r,'pm_approve',expected,'manager');
    if(!ratedPerformance(r.cycle.policy))throw Error('This cycle does not produce performance ratings.');
    const calculated=scorecard(r.kpis,r.cycle.policy,r.row.companyId,true);if(calculated.score==null)throw Error('Moderate every KPI before confirming the assessment.');
    if(band!==calculated.band)throw Error('The manager performance band is calculated from the moderated KPIs. Change the underlying result, or use the authorized calibration workflow.');
    const employee=scorecard(r.kpis,r.cycle.policy,r.row.companyId,false);
    if(employee.band!==calculated.band&&!remark.trim())throw Error('Explain why moderation changed the overall performance band.');
    if(r.row.managerPerformance)throw Error('Manager assessment is already confirmed.');
    await saveReviewerRemarkTx(tx,ctx,reviewId,remark);
    await touchReview(tx,reviewId,{managerPerformance:band,managerScore:String(calculated.score)});await stepSubmitted(tx,r,'pm_approve',false);await audit(tx,ctx,reviewId,'performance-confirmed');
}

export async function submitOnehrCompetencies(ctx:SessionContext,reviewId:string,expected:number,raw:unknown,manager=false,overallRemark='',rawSections:unknown={}) {
 return withPerformanceTenant(ctx,tx=>submitOnehrCompetenciesTx(tx,ctx,reviewId,expected,raw,manager,overallRemark,rawSections));
}
export async function submitOnehrCompetenciesTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number,raw:unknown,manager=false,overallRemark='',rawSections:unknown={}) {
  note.parse(overallRemark);
  const answers=z.record(z.string(),z.object({answer:z.enum(['yes','no']),remark:note.default('')})).parse(raw);

    const r=await loadReview(tx,reviewId,true);await writable(tx,r,manager?'tc_approve':'tc_self',expected,manager?'reviewer':'self');
    if(manager)await requireLeaderSwitchTx(tx,ctx,r.row.cycleId,'lm.competency');
    if(!r.cycle.policy.modules.tm||!r.competencies.length)throw Error('No technical competency profile is assigned.');
    const sections=competencySectionsFor(rawSections,r.competencies);
    assertOverallRemark(overallRemark,!manager);
    if(manager?r.row.competencyStatus!=='submitted':r.row.competencyStatus!=='pending')throw Error('Competencies are not awaiting this step.');
    if(Object.keys(answers).length!==r.competencies.length||r.competencies.some(c=>!answers[c.id]))throw Error('Answer every competency.');
    const competencies=r.competencies.map(c=>{const a=answers[c.id];return manager?{...c,manager:a.answer,managerRemark:a.remark}:{...c,self:a.answer,selfRemark:a.remark};});
    if(manager){await lockCompetencyReviewTx(tx,ctx,r,{competencies,remark:overallRemark,sections});return;}
    await clearAssessmentDraftTx(tx,ctx,reviewId,'competency_self');
    await touchReview(tx,reviewId,{competencies,competencySelfRemark:overallRemark,competencySelfSections:sections,competencyStatus:'submitted'});await stepSubmitted(tx,r,'tc_self',true);await audit(tx,ctx,reviewId,'competencies-submitted');
}

export async function assignOnehrPanel(ctx:SessionContext,reviewId:string,expected:number,raw:unknown) {
 return withPerformanceTenant(ctx,tx=>assignOnehrPanelTx(tx,ctx,reviewId,expected,raw));
}
/** `capAsked`: the caller asked the rater cap for its whole file in this transaction, with the raters locked. */
export async function assignOnehrPanelTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number,raw:unknown,capAsked=false) {
  const inputs=z.array(z.object({employmentId:uuid,relationship:z.enum(['line_manager','matrix_manager','peer','direct_report'])})).max(500).parse(raw);
  if(new Set(inputs.map(i=>i.employmentId)).size!==inputs.length)throw Error('A panel cannot contain the same reviewer twice.');
    const r=await loadReview(tx,reviewId,true),admin=await isAdmin(tx,r.row.cycleId);
    if(admin){
     const [participant]=await tx.execute<{ok:boolean}>(sql`select app.assessment_review_participates(${reviewId}::uuid) as ok`);if(!participant?.ok)throw Error('This employee is not participating in the cycle.');
     revision(r.row.revision,expected);if(await isSelf(tx,r.row.employmentId))throw Error('Ask another administrator to assign your panel.');
     const [frozen]=await tx.select({id:onehrResult.id}).from(onehrResult).where(eq(onehrResult.reviewId,reviewId));
     if(frozen||r.native.closedAt||!['open','calibration'].includes(r.cycle.native.status))throw Error('This assessment is finalized or closed.');
    }else await writable(tx,r,'f360',expected,'manager');
    if(!r.cycle.policy.modules.tm)throw Error('Talent assessment is disabled.');
    const {size}=await panelRulesTx(tx,r.row.cycleId);if(!letteredGrade(r.row.grade)&&overPanelSize(r.row.grade,size,inputs.length))throw Error('The panel exceeds the configured assessor limit.');
    const prior:PanelMember[]=admin?await tx.select().from(panelMembers(tx,[reviewId])):await managerPanel(tx,reviewId);
    const omitted=prior.filter(p=>!p.archivedAt&&!inputs.some(i=>i.employmentId===p.peerEmploymentId));
    if(omitted.some(p=>p.submittedAt))throw Error('Submitted reviewers must remain on the panel.');
    // ADR-0142: the person row the caller can read (manager, HR) wins; a performance partner gets the label projection.
    // Employment likewise through app.onehr_employment (VF-07): the partner reads no employment row of others.
    const [subject]=await tx.select({name:onehrLabel.labelOrPerson(person.fullName,onehrEmployment.id),personId:onehrEmployment.personId}).from(onehrEmployment).leftJoin(person,eq(person.id,onehrEmployment.personId)).where(and(eq(onehrEmployment.id,r.row.employmentId),sql`(${person.id} is not null or ${onehrLabel.visible(onehrEmployment.id)})`));
    if(!subject)throw Error('Subject not available.');
    if(!admin&&(letteredGrade(r.row.grade)?inputs.length!==1:inputs.length<minimumRaters(r.row.grade,r.cycle.policy)))throw Error('The panel is smaller than the required valid response count.');
    if(!capAsked){const full=await raterCapRefusal(tx,{cycleId:r.row.cycleId,reviewId,employmentIds:inputs.map(i=>i.employmentId)});if(full)throw Error(full);}
    const peerPeople=new Set<string>();
    for(const input of inputs){
      const [peer]=await tx.select({id:onehrEmployment.id,personId:onehrEmployment.personId,name:onehrLabel.labelOrPerson(person.fullName,onehrEmployment.id),grade:jobGrade.code}).from(onehrEmployment).leftJoin(person,eq(person.id,onehrEmployment.personId)).leftJoin(jobGrade,eq(jobGrade.id,onehrEmployment.gradeId)).where(and(eq(onehrEmployment.id,input.employmentId),sql`(${onehrEmployment.terminatedOn} is null or ${onehrEmployment.terminatedOn}>${todayInKualaLumpur()}::date)`,sql`(${person.id} is not null or ${onehrLabel.visible(onehrEmployment.id)})`));
      if(!peer||selfRating(subject,peer)||peerPeople.has(peer.personId)||!/^\d+$/.test((peer.grade??'').replace(/^JG\s*/i,'')))throw Error('Choose distinct active reviewers with numeric job grades, other than the subject.');
      peerPeople.add(peer.personId);
      if(input.relationship==='line_manager'&&peer.id!==r.native.reviewerEmploymentId)throw Error('The line manager must be the assigned manager.');
      if(!admin&&input.relationship==='matrix_manager'&&!(await moderatorChoices(tx,reviewId)).some(m=>m.id===peer.id&&m.id!==r.native.reviewerEmploymentId))throw Error('Choose a current matrix manager.');
      if(input.relationship==='direct_report'){const [edge]=await tx.execute<{ok:boolean}>(sql`select app.is_admin_report_of(${peer.id}::uuid,${r.row.employmentId}::uuid) as ok`);if(!edge?.ok)throw Error('Choose a current report of the subject.');}
      if(!/^\d+$/.test(r.row.grade)&&(inputs.length!==1||peer.id!==r.native.reviewerEmploymentId||input.relationship!=='line_manager'))throw Error('A letter-grade subject is assessed only by their line manager.');
      const existing=prior.find(p=>p.peerEmploymentId===peer.id);
      if(existing){if(existing.submittedAt){if(existing.archivedAt)throw Error('Restore archived submitted feedback through the panel controls.');if(existing.relationship!==input.relationship){if(!admin)throw Error('Only scoped HR may change a submitted reviewer relationship.');await changePanelMember(tx,existing.requestId,'relationship',input.relationship);}continue;}
       if(admin)await changePanelMember(tx,existing.requestId,'assign',input.relationship);else await setManagerPanelMember(tx,existing.requestId,false,input.relationship);
       await tx.update(peerFeedbackRequest).set({status:'pending'}).where(eq(peerFeedbackRequest.id,existing.requestId));continue;
      }
      const [request]=await tx.insert(peerFeedbackRequest).values({tenantId:ctx.tenantId,reviewId,subjectEmploymentId:r.row.employmentId,peerEmploymentId:peer.id,subjectName:subject.name,peerName:peer.name,cycleName:r.cycle.native.name,requestedByUserId:ctx.userId}).returning();
      await tx.insert(onehrPanel).values({tenantId:ctx.tenantId,requestId:request.id,reviewId,subjectEmploymentId:r.row.employmentId,peerEmploymentId:peer.id,relationship:input.relationship});
      await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'peer-feedback-request',aggregateId:request.id,eventType:'peer-feedback-request.created',actor:actorOf(ctx),payload:{reviewId}});
    }
    for(const p of omitted){if(admin)await changePanelMember(tx,p.requestId,'archive');else await setManagerPanelMember(tx,p.requestId,true);await tx.update(peerFeedbackRequest).set({status:'declined'}).where(eq(peerFeedbackRequest.id,p.requestId));}
    await touchReview(tx,reviewId,{});await audit(tx,ctx,reviewId,'panel-assigned',{count:inputs.length,removed:omitted.length,before:prior.map(p=>({requestId:p.requestId,employmentId:p.peerEmploymentId,relationship:p.relationship,archived:!!p.archivedAt,submitted:!!p.submittedAt})),after:inputs.map(p=>({employmentId:p.employmentId,relationship:p.relationship}))});
}
export async function changeAssessmentPanelState(ctx:SessionContext,reviewId:string,expected:number,requestId:string,operation:'archive'|'restore'|'reset',reason=''){
 return withPerformanceTenant(ctx,tx=>changeAssessmentPanelStateTx(tx,ctx,reviewId,expected,requestId,operation,reason));
}
export async function changeAssessmentPanelStateTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number,requestId:string,operation:'archive'|'restore'|'reset',reason='',capAsked=false){
 uuid.parse(requestId);z.enum(['archive','restore','reset']).parse(operation);note.parse(reason);
  const r=await loadReview(tx,reviewId,true);await requireAdmin(tx,r.row.cycleId);revision(r.row.revision,expected);
  if(await isSelf(tx,r.row.employmentId))throw Error('Ask another administrator to manage your panel.');
  if(!r.cycle.policy.modules.tm||!['open','calibration'].includes(r.cycle.native.status)||r.native.closedAt)throw Error('This assessment is finalized or closed.');
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${reviewId},0))`);
  const [frozen]=await tx.select({id:onehrResult.id}).from(onehrResult).where(eq(onehrResult.reviewId,reviewId));if(frozen)throw Error('This assessment is finalized.');
  const panel=await lockPanelMember(tx,reviewId,requestId);if(!panel)throw Error('Panel member not found.');
  if(operation==='archive'){
   if(panel.archivedAt)return;
   await archivePanelMemberTx(tx,ctx,reviewId,requestId,reason);return;
  }else if(operation==='restore'){
   if(!panel.archivedAt)return;
   const active=(await tx.select().from(panelMembers(tx,[reviewId]))).filter(m=>!m.archivedAt);
   const {size}=await panelRulesTx(tx,r.row.cycleId);if(overPanelSize(r.row.grade,size,active.length+1))throw Error('The panel is already at its configured assessor limit.');
   const [peer]=await tx.select({id:onehrEmployment.id}).from(onehrEmployment).where(and(eq(onehrEmployment.id,panel.peerEmploymentId),sql`(${onehrEmployment.terminatedOn} is null or ${onehrEmployment.terminatedOn}>${todayInKualaLumpur()}::date)`));if(!peer)throw Error('A departed reviewer cannot be restored.');
   if(!capAsked){const full=await raterCapRefusal(tx,{cycleId:r.row.cycleId,reviewId,employmentIds:[peer.id]});if(full)throw Error(full);}
   await changePanelMember(tx,requestId,'restore');
   await tx.update(peerFeedbackRequest).set({status:panel.submittedAt?'submitted':'pending'}).where(eq(peerFeedbackRequest.id,requestId));
  }else{
   if(panel.archivedAt||!panel.submittedAt)throw Error('Reset only an active submitted reviewer.');
   await changePanelMember(tx,requestId,'reset');
   await tx.update(peerFeedbackRequest).set({status:'pending'}).where(eq(peerFeedbackRequest.id,requestId));
  }
  await touchReview(tx,reviewId,{});await audit(tx,ctx,reviewId,`panel-${operation}`,{requestId,reason});
}
/** The keeping writer's archive body: the row stays, with its time, reason and audit, and leaves scoring. The 0540
 * release trigger revokes a released anonymous report. Callers own the admin, state, frozen and lock checks. */
async function archivePanelMemberTx(tx:Tx,ctx:SessionContext,reviewId:string,requestId:string,reason:string){
 await changePanelMember(tx,requestId,'archive',null,reason||null);
 await tx.update(peerFeedbackRequest).set({status:'declined'}).where(eq(peerFeedbackRequest.id,requestId));
 await touchReview(tx,reviewId,{});await audit(tx,ctx,reviewId,'panel-archive',{requestId,reason});
}
/** D-P1-22 save (ADR-0150): archives one review's previewed live rows through the keeping writer's body. A frozen or
 * closed review is skipped and counted (D7). The caller holds the cycle lock and has matched the preview digest. */
export async function archiveUnitExclusionPanelRowsTx(tx:Tx,ctx:SessionContext,reviewId:string,requestIds:readonly string[],reason:string){
 const r=await loadReview(tx,reviewId,true);await requireAdmin(tx,r.row.cycleId);
 if(!['open','calibration'].includes(r.cycle.native.status))throw Error('This cycle is read-only.');
 await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${reviewId},0))`);
 const [frozen]=await tx.select({id:onehrResult.id}).from(onehrResult).where(eq(onehrResult.reviewId,reviewId));
 if(frozen||r.native.closedAt)return {archived:0,skippedFrozen:requestIds.length};
 let archived=0;
 for(const requestId of requestIds){
  const panel=await lockPanelMember(tx,reviewId,requestId);
  if(!panel||panel.archivedAt)continue;
  await archivePanelMemberTx(tx,ctx,reviewId,requestId,reason);archived++;
 }
 return {archived,skippedFrozen:0};
}
type FeedbackCard={requestId:string;reviewId:string;cycleId:string;guidedReview:boolean;closed:boolean;resetAt:string|null;subject:string;statements:Statement[];answers:Record<string,'yes'|'no'>|null;remark:string;comments:Record<string,string>;submitted:boolean;frozen:boolean};
async function feedbackCard(tx:Tx,requestId:string) {uuid.parse(requestId);const [r]=await tx.execute<{value:FeedbackCard|null}>(sql`select app.onehr_feedback_card(${requestId}::uuid) as value`);if(!r?.value)throw Error('Feedback request not found or access has been removed.');return r.value;}
export async function getOnehrFeedback(ctx:SessionContext,requestId:string){return withPerformanceTenant(ctx,tx=>getOnehrFeedbackTx(tx,ctx,requestId));}
export async function getOnehrFeedbackTx(tx:Tx,ctx:SessionContext,requestId:string){
 const card=await feedbackCard(tx,requestId);
 const [draft]=await tx.select().from(assessmentDraft).where(and(eq(assessmentDraft.contextId,requestId),eq(assessmentDraft.kind,'feedback'),eq(assessmentDraft.actorUserId,ctx.userId!)));
 const ai=await assessmentAiStateTx(tx,ctx);
 const payload=draft?assessmentDraftSchema.parse(draft.payload):null;
 return {...card,aiEnabled:ai.features['360'],commandAiEnabled:ai.moduleHeld&&ai.providerConfigured,draft:draft&&payload?{...draft,payload:payload.kind==='feedback'?{...payload,comments:currentPrincipleComments(card.statements,payload.comments??{})}:payload}:null};
}
export async function raterEmploymentId(tx:Tx,requestId:string){const [row]=await tx.select({id:onehrPanel.peerEmploymentId}).from(onehrPanel).where(eq(onehrPanel.requestId,requestId));return row?.id??null;}
/** The 360 dates, with the rater's own late pass if they hold one. */
async function assertFeedbackWindow(tx:Tx,ctx:SessionContext,cycle:Awaited<ReturnType<typeof loadCycle>>,card:FeedbackCard,requestId:string){
  const rater=await raterEmploymentId(tx,requestId);
  const policy=await openedPolicy(tx,ctx,card.cycleId,cycle.policy,['f360'],rater?[rater]:[]);
  const closesAt=policy.windows.f360?.closesAt;
  if(closesAt&&Date.now()>=Date.parse(closesAt))throw Error(feedbackClosedMessage(closesAt));
  assertWindow(policy,'f360');
}
/** Why their 360 box is closed, or null: the writer's own window rule. */
export async function feedbackLocked(ctx:SessionContext,requestId:string):Promise<string|null>{return withPerformanceTenant(ctx,async tx=>{const card=await feedbackCard(tx,requestId),cycle=await loadCycle(tx,card.cycleId);try{await assertFeedbackWindow(tx,ctx,cycle,card,requestId);return null;}catch(e){if(e instanceof Error)return e.message;throw e;}});}
/** One late pass covers every form the rater still owes, so it is used up only by the last one. */
async function feedbackFinished(tx:Tx,cycleId:string,requestId:string){
  const rater=await raterEmploymentId(tx,requestId);if(!rater)return;
  const [owed]=await tx.select({id:onehrPanel.requestId}).from(onehrPanel).where(and(eq(onehrPanel.peerEmploymentId,rater),isNull(onehrPanel.submittedAt),isNull(onehrPanel.archivedAt),
    sql`app.onehr_feedback_card(${onehrPanel.requestId})->>'cycleId' = ${cycleId}`)).limit(1);
  if(!owed)await useOpenings(tx,cycleId,rater,['f360'],null);
}
// A form with no per-principle boxes says nothing about them: what is already stored (the draft's, else the
// response's) is kept. A form that sends them may blank one.
async function keptPrincipleComments(tx:Tx,ctx:SessionContext,card:FeedbackCard) {
  const [draft]=await tx.select().from(assessmentDraft).where(and(eq(assessmentDraft.contextId,card.requestId),eq(assessmentDraft.kind,'feedback'),eq(assessmentDraft.actorUserId,ctx.userId!)));
  const payload=draft?assessmentDraftSchema.parse(draft.payload):null;
  return currentPrincipleComments(card.statements,(payload?.kind==='feedback'?payload.comments:undefined)??card.comments??{});
}
export async function submitOnehrFeedback(ctx:SessionContext,requestId:string,raw:unknown,remark:string,comments?:Record<string,string>) {
  const answers=z.record(z.string(),z.enum(['yes','no'])).parse(raw);note.parse(remark);
  const sent=comments===undefined?null:z.record(z.string().max(200),z.string().trim().max(2000)).parse(comments);
  return withPerformanceTenant(ctx,async tx=>{
    // Serialize all writes and freezing for the review, including peer responses.
    const initial=await feedbackCard(tx,requestId);await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${initial.reviewId},0))`);
    const card=await feedbackCard(tx,requestId);if(card.submitted||card.frozen)throw Error('Feedback is already submitted or finalized.');
    const cycle=await loadCycle(tx,card.cycleId);if(!['open','calibration'].includes(cycle.native.status))throw Error('The cycle is closed.');await assertFeedbackWindow(tx,ctx,cycle,card,requestId);
    const principleComments=sent??await keptPrincipleComments(tx,ctx,card);
    if(Object.keys(principleComments).some(key=>!card.statements.some(s=>s.principle===key)))throw Error('Use only the assigned leadership principles.');
    const blank=card.statements.filter(st=>!answers[st.id]).length;if(blank)throw Error(`${blank} item(s) are still blank. Answer every statement before submitting.`);
    const score=scoreAnswers(card.statements,answers);assertRaterRemark(remark,score.score/score.max*100>cycle.policy.midMaxPct?'high':card.statements.every(st=>answers[st.id]==='no')?'all_developing':null,card.subject);
    await clearAssessmentDraftTx(tx,ctx,card.reviewId,'feedback',requestId);
    await tx.update(onehrPanel).set({answers,remark,principleComments,submittedAt:new Date()}).where(eq(onehrPanel.requestId,requestId));
    await tx.update(peerFeedbackRequest).set({status:'submitted'}).where(eq(peerFeedbackRequest.id,requestId));await feedbackFinished(tx,card.cycleId,requestId);await audit(tx,ctx,requestId,'feedback-submitted');
  });
}

export async function declineOnehrFeedback(ctx:SessionContext,requestId:string) {
 return withPerformanceTenant(ctx,async tx=>{
  const card=await feedbackCard(tx,requestId);await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${card.reviewId},0))`);
  const fresh=await feedbackCard(tx,requestId);if(fresh.submitted||fresh.frozen)throw Error('Feedback is already submitted or finalized.');
  const cycle=await loadCycle(tx,card.cycleId);if(!['open','calibration'].includes(cycle.native.status))throw Error('The cycle is closed.');await assertFeedbackWindow(tx,ctx,cycle,card,requestId);
  await tx.update(onehrPanel).set({archivedAt:new Date()}).where(eq(onehrPanel.requestId,requestId));
  await tx.update(peerFeedbackRequest).set({status:'declined'}).where(eq(peerFeedbackRequest.id,requestId));await audit(tx,ctx,requestId,'feedback-declined');
 });
}

type Inputs={reviewId:string;employmentId:string;companyId:string;department:string;businessGroupId:string;businessGroup:string;grade:string;name:string;performance:PMBand|null;managerScore:number|null;finalized:boolean;competencyStatus:string;competencyAssigned:boolean;competencies:Competency[];selfCompetencies:Competency[];submittedKpis:KPI[];
 /** Every rater's percentages added into one entry, only once enough have answered; never one rater's score. */
 leadership:{score:number;max:number;count:number}[];
 /** The reader may not see what the 360 says yet: no band may be worked out or shown as if it were final. */
 leadershipHeld:boolean;
 /** What a calibrator reads until the 360 closes: the bands worked out in the database, without the scores behind them. */
 leadershipBands?:{manager:PotentialBand|null;self:PotentialBand|null}|null};
/** Nothing of the 360 is shown to this reader, not even a band. */
const noBand=(input:Pick<Inputs,'leadershipHeld'|'leadershipBands'>)=>input.leadershipHeld&&!input.leadershipBands;
export async function assessment(tx:Tx,reviewId:string,policy:Policy) {
  const [participant]=await tx.execute<{ok:boolean}>(sql`select app.assessment_review_participates(${reviewId}::uuid) as ok`);if(!participant?.ok)throw Error('This employee is not participating in the cycle.');
  const [r]=await tx.execute<{value:Inputs|null}>(sql`select app.onehr_assessment_inputs(${reviewId}::uuid) as value`);if(!r?.value)throw Error('Assessment not available to this calibration scope.');
  return assessmentFromInputs(r.value,policy);
}
/** The person being reviewed never reads the raters' overall remarks (the result card holds them back too). */
const feedbackFor=(report:FrozenResult['anonymousFeedback'],self:boolean)=>report?{...report,remarks:self?[]:report.remarks}:null;
export function assessmentFromInputs(input:Inputs,policy:Policy){
  const c=input.competencies;
  const tech=input.competencyStatus==='reviewed'&&c.length?scoreAnswers(c,Object.fromEntries(c.map(s=>[s.id,s.manager??s.self!]))):null;
  const bands=input.leadershipBands??null,held={pct:null,band:bands?.manager??null,valid:bands?.manager!=null};
  const managerPotential=input.leadershipHeld?held:potential(input.leadership,tech,policy,input.grade);
  const selfTech=input.selfCompetencies.length?scoreAnswers(input.selfCompetencies,Object.fromEntries(input.selfCompetencies.map(s=>[s.id,s.self!]))):null;
  const selfPotential=input.selfCompetencies.length&&!input.leadershipHeld?potential(input.leadership,selfTech,policy,input.grade):null;
  return {...input,performance:ratedPerformance(policy)?input.performance:null,
   selfPerformance:input.submittedKpis.length?scorecard(input.submittedKpis,policy,input.companyId,false).band:null,
   selfPotential:input.leadershipHeld?bands?.self??null:selfPotential?.valid?selfPotential.band:null,
   potential:managerPotential};
}
async function decisions(tx:Tx,reviewId:string) {
  const [r]=await tx.execute<{value:{tier:Tier;mode:string;performance:PMBand|null;potential:PotentialBand|null;locked:boolean;performanceLocked:boolean;potentialLocked:boolean;pipConfirmed:boolean;promotionConfirmed:boolean;pip:boolean;promotion:boolean;specialReward:boolean}[]}>(sql`select app.onehr_decisions(${reviewId}::uuid) as value`);return r?.value??[];
}
async function resolved(tx:Tx,reviewId:string,policy:Policy) {
  return resolveAssessment(await assessment(tx,reviewId,policy),await decisions(tx,reviewId));
}
function resolveAssessment(input:ReturnType<typeof assessmentFromInputs>,rows:Awaited<ReturnType<typeof decisions>>){
  const effective=rows.filter(d=>!(d.tier==='group'&&d.mode==='blend'));
  return {input,rows,performance:resolveBand<PMBand>(input.performance,effective.map(d=>({...d,band:d.performance,locked:d.performanceLocked}))),potential:resolveBand<PotentialBand>(input.potential.band,rows.filter(d=>!(d.tier==='group'&&d.mode==='blend')).map(d=>({...d,band:d.potential,locked:d.potentialLocked})))};
}
/** Source Talent Box places everyone. Defaults stay provisional until a human locks them. */
function boxBands(result:Awaited<ReturnType<typeof resolved>>,tier:string,axis:'performance'|'potential'|'both'='both'):{performance:PMBand|null;potential:PotentialBand|null;performanceSource:string|null;potentialSource:string|null} {
 const box=['bu','bg','group','final'].includes(tier);
 const potentialBand=result.potential.source!=='manager'||potentialReviewReady(result.input.potential.valid,result.input.competencyAssigned,result.input.competencyStatus)?result.potential.band:null;
 return {
  performance:tier==='group'&&axis==='performance'?result.input.performance:result.performance.band??(box?result.input.selfPerformance??'UA':null),
  potential:potentialBand??(box&&!noBand(result.input)?result.input.selfPotential??'Low':null),
  performanceSource:tier==='group'&&axis==='performance'?result.input.performance?'manager':null:result.performance.band?result.performance.source:box&&result.input.selfPerformance?'self':box?'default':null,
  potentialSource:potentialBand?result.potential.source:noBand(result.input)?null:box&&result.input.selfPotential?'self':box?'default':null,
 };
}
/** The cycle preconditions every calibration assignment shares: hand-built scopes and generated ones (WP-B2). */
export async function calibrationAssignableCycleTx(tx:Tx,cycleId:string) {
  const cycle=await loadCycle(tx,cycleId,true);await requireAdmin(tx,cycleId);if(cycle.policy.modules.calibration===false)throw Error('Calibration is disabled.');if(cycle.policy.kind!=='year_end')throw Error('Calibration is available only in year-end cycles.');if(!ratedPerformance(cycle.policy)&&!cycle.policy.modules.tm)throw Error('This cycle has no rating axes to calibrate.');if(!['open','calibration'].includes(cycle.native.status))throw Error('Open the cycle before assigning calibration.');
  return cycle;
}
export async function createOnehrCalibration(ctx:SessionContext,cycleId:string,raw:unknown) {
  const p=z.object({name:z.string().trim().min(1).max(300),companyId:uuid.nullable(),tier:z.enum(tiers),reviewerUserIds:z.array(uuid).min(1).max(100),reviewIds:z.array(uuid).min(1).max(10000),pbtAchievement:z.number().finite().nullable(),mode:z.enum(['after','replace','blend']).default('after'),bgWeight:z.number().int().min(1).max(99).default(50)}).parse(raw);
  return withPerformanceTenant(ctx,async tx=>{
    await calibrationAssignableCycleTx(tx,cycleId);
    if(new Set(p.reviewIds).size!==p.reviewIds.length)throw Error('Duplicate assessment.');
    const reviews=await tx.select().from(onehrReview).where(and(eq(onehrReview.cycleId,cycleId),inArray(onehrReview.reviewId,p.reviewIds)));
    if(reviews.length!==p.reviewIds.length||!(await tx.execute<{ok:boolean}>(sql`select bool_and(app.assessment_review_participates(r)) as ok from unnest(array[${sql.join(p.reviewIds.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[]) r`))[0]?.ok)throw Error('Every assessment must belong to this cycle and your scope.');
    if(p.companyId!=null){const [scope]=await tx.execute<{ok:boolean}>(sql`select app.onehr_admin(${p.companyId}::uuid) as ok`);if(!scope?.ok)throw Error('Company outside your scope.');}
    if(p.tier==='bu'&&(!p.companyId||reviews.some(r=>r.companyId!==p.companyId)))throw Error('A BU calibration must cover one company.');
    await seedCalibrationProfitTx(tx,ctx,cycleId,p.companyId,p.pbtAchievement);
    const [session]=await tx.insert(onehrCalibration).values({tenantId:ctx.tenantId,cycleId,companyId:p.companyId,name:p.name,tier:p.tier,reviewerUserIds:[...new Set(p.reviewerUserIds)],pbtAchievement:null,mode:p.mode,bgWeight:p.tier==='group'&&p.mode==='blend'?p.bgWeight:50}).returning();
    for(const r of reviews)await tx.insert(onehrCalibrationEntry).values({tenantId:ctx.tenantId,sessionId:session.id,reviewId:r.reviewId,employmentId:r.employmentId});
    await audit(tx,ctx,session.id,'calibration-assigned',{tier:p.tier,count:reviews.length});return session.id;
  });
}
async function loadCalibration(tx:Tx,id:string,expected?:number) {
  uuid.parse(id);const [session]=await tx.select().from(onehrCalibration).where(eq(onehrCalibration.id,id)).for('update');if(!session)throw Error('Calibration not found or access has been removed.');
  if(expected!==undefined)revision(session.revision,expected);
  const cycle=await loadCycle(tx,session.cycleId);if(cycle.policy.modules.calibration===false)throw Error('Calibration is disabled.');
  if(session.tier==='final')await requireAdmin(tx,session.cycleId);
  return {session,cycle};
}
type Axis='performance'|'potential'|'both';
function calibrationWindows(policy:Policy,tier:Tier,axis:Axis) {
 if(tier==='hod'){if(axis!=='potential'&&ratedPerformance(policy))assertWindow(policy,'pm_hod');if(axis!=='performance'&&policy.modules.tm)assertWindow(policy,'pot_hod');}
 else if(tier==='bu'){if(axis!=='potential'&&ratedPerformance(policy))assertWindow(policy,'pm_buceo');if(axis!=='performance'&&policy.modules.tm)assertWindow(policy,'pot_buceo');}
 else if(tier==='bg')assertWindow(policy,'tb_bgceo');
}
function needsAxes(policy:Policy,axis:Axis,_tier?:string){return {pm:ratedPerformance(policy)&&axis!=='potential',pot:policy.modules.tm&&axis!=='performance'};}
function assertPrecedingTier(rows:Awaited<ReturnType<typeof decisions>>,tier:Tier,mode:string,pm:boolean,pot:boolean) {
 if(!calibrationPredecessorOpen(rows,tier,pm,pot))throw Error(tier==='bu'?'BU calibration is closed after BG locks.':'HOD calibration is closed after BU or BG locks.');
}
/** Every person in the session as the movement ceiling counts them: unit, where this tier found them, where they sit. */
async function talentCapCohortTx(tx:Tx,session:typeof onehrCalibration.$inferSelect,policy:Policy):Promise<CapPerson[]>{
 const entries=await tx.select().from(onehrCalibrationEntry).where(eq(onehrCalibrationEntry.sessionId,session.id)).orderBy(asc(onehrCalibrationEntry.reviewId));
 if(!entries.length)return [];
 const facts=await tx.execute<{id:string;participates:boolean;companyId:string|null;input:Inputs|null;decisions:Awaited<ReturnType<typeof decisions>>|null}>(sql`select e.review_id as id,app.assessment_review_participates(e.review_id) as participates,r.company_id as "companyId",app.onehr_assessment_inputs(e.review_id) as input,app.onehr_decisions(e.review_id) as decisions from performance_onehr_calibration_entry e left join performance_onehr_review r on r.review_id=e.review_id where e.session_id=${session.id}::uuid`);
 const byId=new Map(facts.map(f=>[f.id,f])),people:CapPerson[]=[];
 for(const entry of entries){
  const fact=byId.get(entry.reviewId);if(!fact?.participates)continue;
  // The reviewer's own row is never resolved for them; it still belongs to its unit's headcount, unmoved.
  if(!fact.input){if(fact.companyId)people.push({companyId:fact.companyId,from:{performance:null,potential:null},current:{performance:null,potential:null}});continue;}
  const display=boxBands(resolveAssessment(assessmentFromInputs(fact.input,policy),fact.decisions??[]),session.tier,'both');
  const current={performance:z.enum(pmBands).nullable().parse(entry.performance??display.performance),potential:z.enum(potentialBands).nullable().parse(entry.potential??display.potential)};
  people.push({companyId:fact.input.companyId,from:talentOrigin(entry,current),current});
 }
 return people;
}
/** The source's movement ceiling, enforced in the writer so a replayed or crafted move cannot pass it. */
async function assertTalentMoveCapTx(tx:Tx,session:typeof onehrCalibration.$inferSelect,policy:Policy,subject:CapPerson,next:{performance:PMBand|null;potential:PotentialBand|null}){
 const cap=talentBoxSettings(policy).moveCap;if(!cap)return;
 const breach=talentMoveCapBreach(await talentCapCohortTx(tx,session,policy),subject,next,cap.pct);if(!breach)return;
 const [unit]=await tx.select({name:company.legalName}).from(company).where(eq(company.id,subject.companyId));
 throw Error(`The category-change limit for ${unit?.name??'this business unit'} is used up: ${breach.used} of ${breach.cap} (${cap.pct}% of ${breach.headcount} ${breach.headcount===1?'person':'people'}). Return someone to their original category first, or ask HR to change the cycle's limit.`);
}
/** Per-unit ceiling usage for the board, from the same count the writer enforces; null while the ceiling is off. */
async function talentCapUsageTx(tx:Tx,session:typeof onehrCalibration.$inferSelect,policy:Policy):Promise<{pct:number;units:Record<string,CapUsage>}|null>{
 const cap=talentBoxSettings(policy).moveCap;if(!cap)return null;
 return {pct:cap.pct,units:Object.fromEntries(talentMoveUsage(await talentCapCohortTx(tx,session,policy),cap.pct))};
}
export async function saveOnehrCalibration(ctx:SessionContext,sessionId:string,expected:number,raw:unknown) {
 const p=z.object({reviewId:uuid,axis:z.enum(['performance','potential','both']).default('both'),performance:z.enum(pmBands).nullable(),potential:z.enum(potentialBands).nullable(),performanceNote:note,potentialNote:note,pip:z.boolean().default(false),promotion:z.boolean().default(false),specialReward:z.boolean().default(false),confirmTalentDecisions:z.boolean().default(false)}).parse(raw);
 return withPerformanceTenant(ctx,tx=>saveOnehrCalibrationTx(tx,ctx,sessionId,expected,p));
}
/** Talent Box's reversible move uses the same guarded writer, without deciding an unchanged axis. */
export async function moveAssessmentTalentBox(ctx:SessionContext,sessionId:string,expected:number,raw:unknown){
 const p=z.object({reviewId:uuid,performance:z.enum(pmBands).nullable(),potential:z.enum(potentialBands).nullable(),performanceNote:note,potentialNote:note}).parse(raw);
 return withPerformanceTenant(ctx,tx=>saveOnehrCalibrationTx(tx,ctx,sessionId,expected,{...p,axis:'both'},false,true));
}
/**
 * The one calibration band writer. `talentBoxMove` is the box's reversible move (only changed axes are written);
 * `enforceMoveCap` applies the box's movement ceiling to another surface that routes a leader's move through the
 * box's rules (the calibration chat). The list pages, the generic form and the fit Apply stay uncapped.
 */
export async function saveOnehrCalibrationTx(tx:Tx,ctx:SessionContext,sessionId:string,expected:number,p:{reviewId:string;axis:'performance'|'potential'|'both';performance:PMBand|null;potential:PotentialBand|null;performanceNote:string;potentialNote:string;pip?:boolean;promotion?:boolean;specialReward?:boolean;confirmTalentDecisions?:boolean},dryRun=false,talentBoxMove=false,options:{enforceMoveCap?:boolean}={}) {
  const {session,cycle}=await loadCalibration(tx,sessionId,expected);if(session.lockedAt||!['open','calibration'].includes(cycle.native.status))throw Error('This calibration is locked.');
  await requireTierSwitchTx(tx,ctx,session.cycleId,session.tier,'move');
  let {pm,pot}=needsAxes(cycle.policy,p.axis,session.tier);if(!pm&&!pot)throw Error('This assessment axis is disabled.');if(session.tier==='hod'&&(await viewerHoldsNoHodRole(tx,ctx)||await departmentReviewShut(tx,sessionId)))throw Error('A calibrator or CEO holds no HOD role.');
  calibrationWindows(cycle.policy,session.tier as Tier,p.axis);
  if(talentBoxMove&&!['bu','bg','group'].includes(session.tier))throw Error('This action belongs to the Talent Box.');
  const [entry]=await tx.select().from(onehrCalibrationEntry).where(and(eq(onehrCalibrationEntry.sessionId,sessionId),eq(onehrCalibrationEntry.reviewId,p.reviewId)));
  if(!entry||await isSelf(tx,entry.employmentId))throw Error('This assessment cannot be calibrated by you.');
  if(pm&&(session.performanceLockedAt||entry.performanceLockedAt)&&session.tier!=='final'||pot&&(session.potentialLockedAt||entry.potentialLockedAt)&&session.tier!=='final')throw Error('This assessment axis is locked.');
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${p.reviewId},0))`);
  const current=await resolved(tx,p.reviewId,cycle.policy);if(current.input.finalized)throw Error('Assessment is finalized.');
  const display=boxBands(current,session.tier,p.axis),visible={performance:z.enum(pmBands).nullable().parse(entry.performance??display.performance),potential:z.enum(potentialBands).nullable().parse(entry.potential??display.potential)};
  // A band differs from what this tier currently shows (the same comparison on every path).
  const leader=['bu','bg','group'].includes(session.tier),changed=talentMoveAxes(visible,p);
  if(talentBoxMove){assertPrecedingTier(current.rows,session.tier as Tier,session.mode,pm,pot);pm=pm&&changed.pm;pot=pot&&changed.pot;if(!pm&&!pot)return;}
  if(session.tier==='final'&&pm&&!current.input.performance)throw Error('The line manager rating must be confirmed before a final band is decided.');
  assertPrecedingTier(current.rows,session.tier as Tier,session.mode,pm,pot);
  const below=current.rows.filter(d=>tiers.indexOf(d.tier)<tiers.indexOf(session.tier as Tier)&&!(d.tier==='group'&&d.mode==='blend'));
  const baselinePm=session.tier==='group'?p.axis==='performance'?current.input.performance:boxBands(current,session.tier,p.axis).performance:resolveBand(current.input.performance,below.map(d=>({...d,band:d.performance,locked:d.performanceLocked}))).band;
  if(session.tier==='group'&&p.axis==='performance'&&!baselinePm)throw Error('The line manager rating must be confirmed before the calibration group decides.');
  const baselinePot=session.tier==='hod'&&current.input.competencyAssigned&&current.input.competencyStatus!=='reviewed'?null:resolveBand(current.input.potential.band,below.map(d=>({...d,band:d.potential,locked:d.potentialLocked}))).band;
  if(session.tier==='hod'&&(pm&&p.performance!=null&&p.performance!==baselinePm&&!p.performanceNote.trim()||pot&&p.potential!=null&&p.potential!==baselinePot&&!p.potentialNote.trim()))throw Error('Explain each changed band.');
  // APR-022 (reverses APR-011): a BU, BG or Group band change needs no reason on any surface; a given one is stored and audited.
  if(leader&&(talentBoxMove||options.enforceMoveCap))await assertTalentMoveCapTx(tx,session,cycle.policy,{companyId:current.input.companyId,from:talentOrigin(entry,visible),current:visible},{performance:pm&&changed.pm?p.performance:null,potential:pot&&changed.pot?p.potential:null});
  if((p.pip||p.promotion||p.specialReward)&&!['bg','group','final'].includes(session.tier))throw Error('Talent decisions require BG, Group or final reviewer confirmation.');
  if(p.pip||p.promotion||p.specialReward||p.confirmTalentDecisions)throw Error('Confirm talent decisions in the decision lists after locking calibration.');
  const chosenPm=pm?p.performance??entry.performance??baselinePm:entry.performance,chosenPot=pot?p.potential??entry.potential??baselinePot:entry.potential;
  if(session.tier==='hod'&&(pm&&!chosenPm||pot&&!chosenPot))throw Error('Assign a band before saving this department review.');
  if(dryRun)return;
  const final=session.tier==='final',once=session.tier==='hod',now=new Date();
  const pmLock=pm&&(final||once)&&chosenPm?now:entry.performanceLockedAt,potLock=pot&&(final||once)&&chosenPot?now:entry.potentialLockedAt;
  const axes=needsAxes(cycle.policy,'both',session.tier);
  const data={...(pm?{performance:chosenPm,performancePinned:false,performancePinSource:null,performanceNote:p.performanceNote,originalPerformance:!entry.performancePinned&&(entry.performance!=null||entry.originalPerformance!=null)?entry.originalPerformance:talentBoxMove?visible.performance:baselinePm,seenPerformance:talentBoxMove?visible.performance:baselinePm,performanceLockedAt:pmLock}:{}),...(pot?{potential:chosenPot,potentialPinned:false,potentialPinSource:null,potentialNote:p.potentialNote,originalPotential:!entry.potentialPinned&&(entry.potential!=null||entry.originalPotential!=null)?entry.originalPotential:talentBoxMove?visible.potential:baselinePot,seenPotential:talentBoxMove?visible.potential:baselinePot,potentialLockedAt:potLock}:{}),lockedAt:(!axes.pm||pmLock)&&(!axes.pot||potLock)?now:null};
  await tx.update(onehrCalibrationEntry).set(data).where(eq(onehrCalibrationEntry.id,entry.id));
  await tx.update(onehrCalibration).set({revision:session.revision+1}).where(eq(onehrCalibration.id,sessionId));
  await audit(tx,ctx,sessionId,'calibration-recorded',{reviewId:p.reviewId,axis:talentBoxMove?pm&&pot?'both':pm?'performance':'potential':p.axis,previous:{performance:entry.performance,potential:entry.potential,performanceNote:entry.performanceNote,potentialNote:entry.potentialNote},next:data});
}
/** Agreeing selected department rows is one human operation through the same per-person writer. */
export async function agreeAssessmentDepartment(ctx:SessionContext,sessionId:string,expected:number,axis:'performance'|'potential',reviewIds:string[]){
 z.enum(['performance','potential']).parse(axis);z.array(uuid).min(1).max(10000).parse(reviewIds);if(new Set(reviewIds).size!==reviewIds.length)throw Error('Select each person once.');
 return withPerformanceTenant(ctx,async tx=>{
  const {session}=await loadCalibration(tx,sessionId,expected);if(session.tier!=='hod')throw Error('This action belongs to the department reviewer.');
  for(const [i,reviewId] of reviewIds.entries())await saveOnehrCalibrationTx(tx,ctx,sessionId,expected+i,{reviewId,axis,performance:null,potential:null,performanceNote:'',potentialNote:''});
 });
}
export async function lockOnehrCalibration(ctx:SessionContext,sessionId:string,expected:number,overrideReason:string,axis:Axis='both',reviewId?:string,companyId?:string) {
 note.parse(overrideReason);z.enum(['performance','potential','both']).parse(axis);if(reviewId)uuid.parse(reviewId);if(companyId)uuid.parse(companyId);
 if(reviewId&&companyId)throw Error('Choose one person or one business unit to lock.');
 return withPerformanceTenant(ctx,tx=>lockOnehrCalibrationTx(tx,ctx,sessionId,expected,overrideReason,axis,reviewId,companyId));
}
export async function lockOnehrCalibrationTx(tx:Tx,ctx:SessionContext,sessionId:string,expected:number,overrideReason:string,axis:Axis,reviewId?:string,companyId?:string) {
  const {session,cycle}=await loadCalibration(tx,sessionId,expected);if(!['open','calibration'].includes(cycle.native.status))throw Error('Closed calibration periods are read-only.');
  await requireTierSwitchTx(tx,ctx,session.cycleId,session.tier,'lock');const {pm,pot}=needsAxes(cycle.policy,axis,session.tier);
  if(!pm&&!pot)throw Error('This assessment axis is disabled.');if(session.tier==='hod'&&await departmentReviewShut(tx,sessionId))throw Error('A calibrator or CEO holds no HOD role.');if(session.lockedAt||pm&&session.performanceLockedAt||pot&&session.potentialLockedAt)throw Error('Calibration axis is already locked.');calibrationWindows(cycle.policy,session.tier as Tier,axis);
  const [own]=await tx.execute<{present:boolean}>(sql`select app.onehr_cohort_own(${sessionId}::uuid) as present`);if(!reviewId&&!companyId&&own?.present)throw Error('A reviewer cannot lock their own calibration.');
  const entries=await tx.select().from(onehrCalibrationEntry).where(eq(onehrCalibrationEntry.sessionId,sessionId)).orderBy(asc(onehrCalibrationEntry.reviewId));if(!entries.length)throw Error('An empty cohort cannot be locked.');
  if(reviewId&&(!['group','final'].includes(session.tier)||!entries.some(e=>e.reviewId===reviewId)))throw Error('Individual locking is available only within a Group or final cohort.');
  if(companyId&&session.tier!=='bg')throw Error('Business-unit locking is available in the BG Talent Box.');
  const selected=reviewId?entries.filter(e=>e.reviewId===reviewId):companyId?[]:entries;
  if(own?.present&&session.tier==='bu'&&cycle.policy.curveStrict&&!overrideReason.trim())throw Error('A separate reviewer or explicit override reason is required to assess a distribution that includes your own result.');
  const bands:{performance:PMBand|null;potential:PotentialBand|null}[]=[];
  const pinned=new Map<string,{performance:PMBand|null;potential:PotentialBand|null;performanceSource:string|null;potentialSource:string|null}>();
  for(const e of entries){
   await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${e.reviewId},0))`);
   if(await isSelf(tx,e.employmentId)){
    if(companyId){const [ownReview]=await tx.execute<{companyId:string}>(sql`select company_id as "companyId" from performance_onehr_review where review_id=${e.reviewId}::uuid`);if(ownReview?.companyId===companyId)throw Error('A reviewer cannot lock their own calibration.');}
    else if(selected.some(x=>x.id===e.id))throw Error('A reviewer cannot lock their own calibration.');
    continue;
   }
   const r=await resolved(tx,e.reviewId,cycle.policy);
   if(companyId&&r.input.companyId===companyId)selected.push(e);if(r.input.finalized&&selected.some(x=>x.id===e.id)&&(pm&&!e.performanceLockedAt||pot&&!e.potentialLockedAt))throw Error('An assessment in this cohort is already finalized.');
   const chosen=selected.some(x=>x.id===e.id);
   if(chosen&&session.tier==='group'&&axis==='performance'&&!r.input.performance)throw Error('The line manager rating must be confirmed before the calibration group decides.');
   if(chosen)assertPrecedingTier(r.rows,session.tier as Tier,session.mode,pm,pot);
   if(chosen&&session.tier==='hod'&&(pm&&!e.performanceLockedAt||pot&&!e.potentialLockedAt))throw Error('Save each department decision before locking this review.');
   const baseline=boxBands(r,session.tier,axis);
   const effective={performance:z.enum(pmBands).nullable().parse(e.performance??baseline.performance),potential:z.enum(potentialBands).nullable().parse(e.potential??baseline.potential)};
   const valid=(!pm||!!effective.performance)&&(!pot||!!effective.potential&&(session.tier!=='hod'||r.input.potential.valid||!!e.potential||r.potential.source!=='manager'));
   if(chosen&&!valid)throw Error('Complete the enabled assessment axes and required valid responses first.');
   if(valid)bands.push(effective);
   if(chosen)pinned.set(e.id,{...effective,performanceSource:baseline.performanceSource,potentialSource:baseline.potentialSource});
  }
  if(!selected.length)throw Error('No assessments belong to this business unit.');
  if(session.tier==='bu')await lockProfitReferenceTx(tx,session.cycleId);
  const [profitUnit]=session.companyId?await tx.select({id:company.id,parent:company.parentCompanyId}).from(company).where(eq(company.id,session.companyId)):[];
  const profitFigures=await profitAchievementsTx(tx,session.cycleId,profitUnit?[profitUnit.id,...(profitUnit.parent?[profitUnit.parent]:[])]:[]);
  assertCurveLock(cycle.policy,session.tier,bands,(await joinedCurveTx(tx,session)??profitCurveFor(session.companyId??'',profitUnit?.parent??null,profitFigures)).reference,{pm,pot},overrideReason);
  const now=new Date();
  for(const e of selected){const pl=pm?e.performanceLockedAt??now:e.performanceLockedAt,tl=pot?e.potentialLockedAt??now:e.potentialLockedAt;
   if(pl===e.performanceLockedAt&&tl===e.potentialLockedAt)continue;
   const effective=pinned.get(e.id)!;
   await tx.update(onehrCalibrationEntry).set({...(pm?{performance:effective.performance,performancePinned:e.performancePinned||e.performance==null,performancePinSource:e.performancePinned?e.performancePinSource:e.performance==null?effective.performanceSource:null}:{}),...(pot?{potential:effective.potential,potentialPinned:e.potentialPinned||e.potential==null,potentialPinSource:e.potentialPinned?e.potentialPinSource:e.potential==null?effective.potentialSource:null}:{}),performanceLockedAt:pl,potentialLockedAt:tl,lockedAt:(!needsAxes(cycle.policy,'both',session.tier).pm||pl)&&(!needsAxes(cycle.policy,'both',session.tier).pot||tl)?e.lockedAt??now:null}).where(eq(onehrCalibrationEntry.id,e.id));
  }
  const updated=await tx.select().from(onehrCalibrationEntry).where(eq(onehrCalibrationEntry.sessionId,sessionId));
  const pmLock=!own?.present&&updated.every(e=>e.performanceLockedAt)?session.performanceLockedAt??now:null,potLock=!own?.present&&updated.every(e=>e.potentialLockedAt)?session.potentialLockedAt??now:null;
  const all=(!needsAxes(cycle.policy,'both',session.tier).pm||pmLock)&&(!needsAxes(cycle.policy,'both',session.tier).pot||potLock);
  await tx.update(onehrCalibration).set({performanceLockedAt:pmLock,potentialLockedAt:potLock,lockedAt:all?now:null,revision:session.revision+1}).where(eq(onehrCalibration.id,sessionId));
  await audit(tx,ctx,sessionId,'calibration-locked',{axis,reviewId:reviewId??null,companyId:companyId??null,override:!!overrideReason.trim(),reason:overrideReason});
}

/** One explicit Group confirmation, all selected calls through the same guarded locking writer. */
export async function lockAssessmentGroupPeople(ctx:SessionContext,sessionId:string,expected:number,reviewIds:string[]){
 z.array(uuid).min(1).max(10000).parse(reviewIds);if(new Set(reviewIds).size!==reviewIds.length)throw Error('Select each person once.');
 return withPerformanceTenant(ctx,async tx=>{
  const {session}=await loadCalibration(tx,sessionId,expected);if(session.tier!=='group')throw Error('This action belongs to the calibration group.');
  for(const [i,reviewId] of reviewIds.entries())await lockOnehrCalibrationTx(tx,ctx,sessionId,expected+i,'','performance',reviewId);
 });
}

/** HR can reopen an unfinalized decision; downstream confirmations must be reopened first. */
export async function unlockOnehrCalibration(ctx:SessionContext,sessionId:string,expected:number,reason:string,axis:Axis='both',reviewId?:string) {
 z.string().trim().min(1).max(4000).parse(reason);z.enum(['performance','potential','both']).parse(axis);if(reviewId)uuid.parse(reviewId);
 return withPerformanceTenant(ctx,tx=>unlockOnehrCalibrationTx(tx,ctx,sessionId,expected,reason,axis,reviewId));
}
async function unlockOnehrCalibrationTx(tx:Tx,ctx:SessionContext,sessionId:string,expected:number,reason:string,axis:Axis,reviewId?:string) {
  const {session,cycle}=await loadCalibration(tx,sessionId,expected);await requireAdmin(tx,session.cycleId);
  if(!['open','calibration'].includes(cycle.native.status))throw Error('Closed calibration periods are read-only.');
  const {pm,pot}=needsAxes(cycle.policy,axis,session.tier);if(!pm&&!pot)throw Error('This assessment axis is disabled.');
  // Nobody could lock it again, and its band would stop counting.
  if(session.tier==='hod'&&await departmentReviewShut(tx,sessionId))throw Error('A calibrator or CEO holds no HOD role.');
  const [own]=await tx.execute<{present:boolean}>(sql`select app.onehr_cohort_own(${sessionId}::uuid) as present`);if(!reviewId&&own?.present)throw Error('Ask another administrator to reopen a cohort containing your assessment.');
  const entries=await tx.select().from(onehrCalibrationEntry).where(eq(onehrCalibrationEntry.sessionId,sessionId)).orderBy(asc(onehrCalibrationEntry.reviewId));
  if(reviewId&&!entries.some(e=>e.reviewId===reviewId))throw Error('Assessment not available in this cohort.');
  const changed=[];
  for(const e of entries.filter(e=>!reviewId||e.reviewId===reviewId)){
   if(await isSelf(tx,e.employmentId))throw Error('Ask another administrator to reopen your assessment.');
   await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${e.reviewId},0))`);
   const current=await resolved(tx,e.reviewId,cycle.policy);
   if(current.input.finalized){if(reviewId)throw Error('Finalized assessments cannot reopen.');continue;}
   if(session.pipLockedAt||session.promotionLockedAt)throw Error('Reopen the confirmed talent decision lists before reopening calibration.');
   if(current.rows.some(d=>tiers.indexOf(d.tier)>tiers.indexOf(session.tier as Tier)&&(pm&&d.performanceLocked||pot&&d.potentialLocked)))throw Error('Reopen later calibration tiers first.');
   if(!(pm&&(session.performanceLockedAt||e.performanceLockedAt)||pot&&(session.potentialLockedAt||e.potentialLockedAt)))continue;
   changed.push({reviewId:e.reviewId,previous:e});
   await tx.update(onehrCalibrationEntry).set({...(pm?{performanceLockedAt:null,performancePinned:false,performancePinSource:null,...(session.tier==='final'||e.performancePinned?{performance:null,originalPerformance:null,seenPerformance:null}:{})}:{}),...(pot?{potentialLockedAt:null,potentialPinned:false,potentialPinSource:null,...(session.tier==='final'||e.potentialPinned?{potential:null,originalPotential:null,seenPotential:null}:{})}:{}),lockedAt:null}).where(eq(onehrCalibrationEntry.id,e.id));
  }
  if(!changed.length)throw Error('No unfinalized locked assessments are available to reopen.');
  const updated=await tx.select().from(onehrCalibrationEntry).where(eq(onehrCalibrationEntry.sessionId,sessionId));
  const pl=!own?.present&&updated.length&&updated.every(e=>e.performanceLockedAt)?session.performanceLockedAt:null;
  const tl=!own?.present&&updated.length&&updated.every(e=>e.potentialLockedAt)?session.potentialLockedAt:null;
  await tx.update(onehrCalibration).set({performanceLockedAt:pl||null,potentialLockedAt:tl||null,lockedAt:null,revision:session.revision+1}).where(eq(onehrCalibration.id,sessionId));
  await audit(tx,ctx,sessionId,'calibration-reopened',{axis,reason,changes:changed});
}

/** Final bands consume the existing Group and final-tier records; a suggestion never becomes a rating by itself. */
async function finalBandQueueTx(tx:Tx,ctx:SessionContext,sessionId:string) {
 // Every reader, writer and file of the final bands page comes through here: it is the super admin's alone.
 const [reader]=await tx.execute<{ok:boolean}>(sql`select app.onehr_super_panel_all() as ok`);if(!reader?.ok)throw Error('Final bands are open to the super admin only.');
 const {session,cycle}=await loadCalibration(tx,sessionId);await requireAdmin(tx,session.cycleId);
 if(session.tier!=='group'||!ratedPerformance(cycle.policy)||cycle.policy.kind!=='year_end')throw Error('Final bands are available for a year-end Group performance scope.');
 const entries=await tx.select().from(onehrCalibrationEntry).where(eq(onehrCalibrationEntry.sessionId,sessionId)).orderBy(asc(onehrCalibrationEntry.reviewId));
 const rows=[];
 for(const entry of entries){
  if(await isSelf(tx,entry.employmentId))continue;
  const r=await resolved(tx,entry.reviewId,cycle.policy);
  const bg=resolveBand(r.input.performance,r.rows.filter(d=>['hod','bu','bg'].includes(d.tier)).map(d=>({...d,band:d.performance,locked:d.performanceLocked}))).band;
  const groupLocked=!!(entry.performanceLockedAt||session.performanceLockedAt),group=groupLocked?z.enum(pmBands).nullable().parse(entry.performance):null;
  const [final]=await tx.select({entry:onehrCalibrationEntry,session:onehrCalibration}).from(onehrCalibrationEntry).innerJoin(onehrCalibration,eq(onehrCalibration.id,onehrCalibrationEntry.sessionId)).where(and(eq(onehrCalibrationEntry.reviewId,entry.reviewId),eq(onehrCalibration.tier,'final')));
  // 0bf0b3f9 D3 option A: the recording login is named by app.actor_display_names over the one chosen event (a CTE,
  // called once per statement), not by joining app_user to person under the reader's row security.
  const [decision]=final?.entry.performance?await tx.execute<{name:string;at:string}>(sql`with d as (select d.actor_id,d.tenant_id,d.occurred_at from domain_event d where d.tenant_id=${ctx.tenantId}::uuid and d.aggregate_id=${final.session.id}::uuid and d.event_type='onehr.calibration-recorded' and d.payload->>'reviewId'=${entry.reviewId} order by d.occurred_at desc,d.id desc limit 1)
   select coalesce(actor.full_name,${onehrLabel.fullNameForPerson(sql`u.person_id`)},u.id::text,d.actor_id::text,'') as name,d.occurred_at::text as at from d left join app_user u on u.id=d.actor_id and u.tenant_id=d.tenant_id left join app.actor_display_names((select array_agg(x.actor_id) from d x where x.actor_id is not null)) actor on actor.id=d.actor_id`):[];
  const ready=!!r.input.performance,suggestion=ready&&groupLocked?suggestFinalBand(bg,group,session.mode as GroupMode,session.bgWeight):null;
  rows.push({reviewId:entry.reviewId,employmentId:entry.employmentId,name:r.input.name,department:r.input.department,companyId:r.input.companyId,businessGroup:r.input.businessGroup,
   ready,finalized:r.input.finalized,bg,group,draft:groupLocked?null:entry.performance,groupLockedAt:entry.performanceLockedAt??session.performanceLockedAt,
   suggestion,waiting:!ready?'manager':!groupLocked?'group':null,
   final:final?{sessionId:final.session.id,revision:final.session.revision,performance:z.enum(pmBands).nullable().parse(final.entry.performance),reason:final.entry.performance?final.entry.performanceNote:'',by:decision?.name??'',at:decision?.at??null}:null,
   agreed:ready&&groupLocked&&!!suggestion?.band&&!final?.entry.performance&&(!bg||group===bg||session.mode!=='blend')});
 }
 rows.sort((a,b)=>a.businessGroup.localeCompare(b.businessGroup)||a.companyId.localeCompare(b.companyId)||a.department.localeCompare(b.department)||a.name.localeCompare(b.name)||a.reviewId.localeCompare(b.reviewId));
 const companies=await tx.select({id:company.id,name:company.legalName}).from(company).where(inArray(company.id,[...new Set(rows.map(r=>r.companyId))]));
 const employees=await tx.select({id:onehrEmployment.id,code:onehrEmployment.employeeCode}).from(onehrEmployment).where(inArray(onehrEmployment.id,rows.map(r=>r.employmentId)));
 const projected=rows.map(r=>({...r,company:companies.find(c=>c.id===r.companyId)?.name??'',employeeCode:employees.find(e=>e.id===r.employmentId)?.code??''}));
 return {session:{id:session.id,cycleId:session.cycleId,name:session.name,revision:session.revision,mode:session.mode as GroupMode,bgWeight:session.bgWeight},cycle:{name:cycle.native.name,status:cycle.native.status},rows:projected,sourceDigest:hash({sessionId,revision:session.revision,mode:session.mode,bgWeight:session.bgWeight,rows:projected})};
}
export async function getAssessmentFinalBands(ctx:SessionContext,sessionId:string){return withPerformanceTenant(ctx,tx=>finalBandQueueTx(tx,ctx,sessionId));}
export async function configureAssessmentGroupMode(ctx:SessionContext,sessionId:string,expected:number,mode:GroupMode,bgWeight:number){
 z.enum(['after','replace','blend']).parse(mode);z.number().int().min(1).max(99).parse(bgWeight);
 return withPerformanceTenant(ctx,async tx=>{
  const {session,cycle}=await loadCalibration(tx,sessionId,expected);await requireAdmin(tx,session.cycleId);
  if(session.tier!=='group'||!['open','calibration'].includes(cycle.native.status))throw Error('The calibration group method can change only in an open cycle.');
  const next={mode,bgWeight:mode==='blend'?bgWeight:50};
  await tx.update(onehrCalibration).set({...next,revision:session.revision+1}).where(eq(onehrCalibration.id,sessionId));
  await audit(tx,ctx,sessionId,'group-mode-configured',{previous:{mode:session.mode,bgWeight:session.bgWeight},next});
 });
}
export async function decideAssessmentFinalBands(ctx:SessionContext,sessionId:string,expectedDigest:string,raw:unknown){
 const p=z.object({action:z.enum(['decide','accept_agreed','clear','reopen']),reviewId:uuid.optional(),band:z.enum(pmBands).optional(),reason:note.default('')}).parse(raw);
 if(p.action!=='accept_agreed'&&!p.reviewId)throw Error('Choose a person.');if(p.action==='decide'&&!p.band)throw Error('Choose a performance band.');
 return withPerformanceTenant(ctx,async tx=>{
  // Lock the scope before its members, in a stable order. Re-read every input after locking the people.
  const {session,cycle}=await loadCalibration(tx,sessionId);await requireAdmin(tx,session.cycleId);
  if(session.tier!=='group'||!['open','calibration'].includes(cycle.native.status))throw Error('Final bands are read-only.');
  const members=await tx.select().from(onehrCalibrationEntry).where(eq(onehrCalibrationEntry.sessionId,sessionId)).orderBy(asc(onehrCalibrationEntry.reviewId));
  const finalScopes=await tx.select({id:onehrCalibration.id}).from(onehrCalibration).where(and(eq(onehrCalibration.cycleId,session.cycleId),eq(onehrCalibration.tier,'final'),sql`exists(select 1 from performance_onehr_calibration_entry e where e.session_id=${onehrCalibration.id} and e.review_id in (select g.review_id from performance_onehr_calibration_entry g where g.session_id=${sessionId}::uuid))`)).orderBy(asc(onehrCalibration.id)).for('update');
  // All scope locks precede person locks, matching the canonical calibration writer's lock order.
  for(const e of members)await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${e.reviewId},0))`);
  const view=await finalBandQueueTx(tx,ctx,sessionId);if(view.sourceDigest!==expectedDigest)throw Error('These calls changed. Reload before deciding.');
  const selected=p.action==='accept_agreed'?view.rows.filter(r=>r.agreed):view.rows.filter(r=>r.reviewId===p.reviewId);
  if(!selected.length)throw Error('No eligible people are available for this decision.');
  if(selected.some(r=>!r.ready||r.finalized))throw Error('A confirmed, unfinalized manager rating is required.');
  let createdReusable:string|undefined;
  for(const r of selected){
   if(p.action==='reopen'){
    if(!r.groupLockedAt||r.final?.performance)throw Error('Clear the final band before reopening the calibration group call.');
    const {session:current}=await loadCalibration(tx,sessionId);
    await unlockOnehrCalibrationTx(tx,ctx,sessionId,current.revision,p.reason||'Reopened for the calibration group reviewer.','performance',r.reviewId);continue;
   }
   if(p.action==='clear'){
    if(!r.final?.performance)throw Error('There is no final band to clear.');
    const {session:current}=await loadCalibration(tx,r.final.sessionId);
    await unlockOnehrCalibrationTx(tx,ctx,current.id,current.revision,p.reason||'Final band cleared; the confirmed calibration cascade applies.','performance',r.reviewId);continue;
   }
   const band=p.action==='accept_agreed'?r.suggestion!.band!:p.band!;
   if(band!==r.suggestion?.band&&!p.reason.trim())throw Error('A final band that differs from the suggestion needs a reason.');
   const [compatible]=!r.final&&!createdReusable&&finalScopes.length?await tx.select({id:onehrCalibration.id}).from(onehrCalibration).where(and(inArray(onehrCalibration.id,finalScopes.map(s=>s.id)),isNull(onehrCalibration.lockedAt),sql`(${onehrCalibration.companyId} is null or ${onehrCalibration.companyId}=${r.companyId}::uuid or app.is_company_descendant(${r.companyId}::uuid,${onehrCalibration.companyId}))`)).orderBy(asc(onehrCalibration.id)).limit(1):[];
   let finalId=r.final?.sessionId??createdReusable??compatible?.id;
   if(!finalId){
    const [created]=await tx.insert(onehrCalibration).values({tenantId:ctx.tenantId,cycleId:session.cycleId,companyId:session.companyId,name:`${session.name} · Final bands`,tier:'final',reviewerUserIds:[ctx.userId!]}).returning();
    finalId=createdReusable=created.id;await audit(tx,ctx,finalId,'calibration-assigned',{tier:'final',sourceSessionId:sessionId});
   }
   const {session:finalSession}=await loadCalibration(tx,finalId);
   const [existing]=await tx.select().from(onehrCalibrationEntry).where(and(eq(onehrCalibrationEntry.sessionId,finalId),eq(onehrCalibrationEntry.reviewId,r.reviewId)));
   if(!existing)await tx.insert(onehrCalibrationEntry).values({tenantId:ctx.tenantId,sessionId:finalId,reviewId:r.reviewId,employmentId:r.employmentId});
   const why=p.reason||`Final band: accepted the suggestion (${r.suggestion?finalBandExplanation[r.suggestion.why]:'human decision'}).`;
   await saveOnehrCalibrationTx(tx,ctx,finalId,finalSession.revision,{reviewId:r.reviewId,axis:'performance',performance:band,potential:null,performanceNote:why,potentialNote:''});
  }
  return {count:selected.length};
 });
}
/** Every calibration group's people in the cycle, on both axes, for the super admin's file. People are read in one batch a table. */
async function cycleFinalBandRowsTx(tx:Tx,ctx:SessionContext,cycleId:string):Promise<{cycle:string;scopes:number;rows:FinalBandRow[]}>{
 const cycle=await loadCycle(tx,cycleId),{pm,pot}=needsAxes(cycle.policy,'both');
 if(cycle.policy.kind!=='year_end')throw Error('Final bands are available for a year-end cycle.');
 const all=await tx.select({entry:onehrCalibrationEntry,session:onehrCalibration}).from(onehrCalibrationEntry).innerJoin(onehrCalibration,eq(onehrCalibration.id,onehrCalibrationEntry.sessionId)).where(eq(onehrCalibration.cycleId,cycleId));
 const members=all.filter(r=>r.session.tier==='group'),scopes=await tx.select({id:onehrCalibration.id}).from(onehrCalibration).where(and(eq(onehrCalibration.cycleId,cycleId),eq(onehrCalibration.tier,'group')));
 if(!members.length)return {cycle:cycle.native.name,scopes:scopes.length,rows:[]};
 const ids=sql.join([...new Set(members.map(r=>r.entry.reviewId))].map(id=>sql`${id}::uuid`),sql`, `);
 const sources=new Map((await tx.execute<{id:string;participates:boolean;input:Inputs|null;decisions:Awaited<ReturnType<typeof decisions>>|null}>(sql`select r.id,app.assessment_review_participates(r.id) as participates,app.onehr_assessment_inputs(r.id) as input,app.onehr_decisions(r.id) as decisions from unnest(array[${ids}]) r(id)`)).map(r=>[r.id,r]));
 // The newest decision a person has on each axis of the final tier.
 const decided=await tx.execute<{session:string;review:string;axis:string;actor:string|null;at:string}>(sql`select distinct on (d.aggregate_id,d.payload->>'reviewId',d.payload->>'axis') d.aggregate_id::text as session,d.payload->>'reviewId' as review,coalesce(d.payload->>'axis','both') as axis,d.actor_id::text as actor,d.occurred_at::text as at from domain_event d join performance_onehr_calibration s on s.id=d.aggregate_id and s.tenant_id=d.tenant_id where d.tenant_id=${ctx.tenantId}::uuid and s.cycle_id=${cycleId}::uuid and s.tier='final' and d.event_type='onehr.calibration-recorded' order by d.aggregate_id,d.payload->>'reviewId',d.payload->>'axis',d.occurred_at desc,d.id desc`);
 const actors=[...new Set([...members.flatMap(r=>r.session.reviewerUserIds),...decided.flatMap(d=>d.actor?[d.actor]:[])])];
 const names=new Map(actors.length?(await tx.execute<{id:string;name:string|null}>(sql`select id::text as id,full_name as name from app.actor_display_names(array[${sql.join(actors.map(id=>sql`${id}::uuid`),sql`, `)}])`)).map(r=>[r.id,r.name]):[]);
 const nameOf=(id:string|null)=>id?names.get(id)??'not available':'';
 const units=new Map((await tx.select({id:company.id,name:company.legalName}).from(company)).map(c=>[c.id,c.name]));
 const codes=new Map((await tx.select({id:onehrEmployment.id,code:onehrEmployment.employeeCode}).from(onehrEmployment).where(inArray(onehrEmployment.id,[...new Set(members.map(r=>r.entry.employmentId))]))).map(e=>[e.id,e.code]));
 const byReview=new Map<string,typeof all>();for(const r of all)byReview.set(r.entry.reviewId,[...(byReview.get(r.entry.reviewId)??[]),r]);
 const rows:FinalBandRow[]=[];
 for(const {entry,session} of members){
  const source=sources.get(entry.reviewId);if(!source?.participates||!source.input)continue;
  const r=resolveAssessment(assessmentFromInputs(source.input,cycle.policy),source.decisions??[]),own=byReview.get(entry.reviewId)!,final=own.find(o=>o.session.tier==='final');
  const early=r.rows.filter(d=>['hod','bu','bg'].includes(d.tier));
  const axis=<T extends string>(key:'performance'|'potential',order:readonly T[],raw:T|null,ready:boolean):FinalBandAxis=>{
   const pick=(v:string|null)=>order.find(b=>b===v)??null,filled=(e?:typeof entry)=>(key==='performance'?e?.performancePinSource:e?.potentialPinSource)==='default';
   const bg=resolveBand<T>(raw,early.map(d=>({...d,band:pick(d[key]),locked:key==='performance'?d.performanceLocked:d.potentialLocked})));
   const lockedAt=key==='performance'?entry.performanceLockedAt??session.performanceLockedAt:entry.potentialLockedAt??session.potentialLockedAt,group=lockedAt?pick(entry[key]):null;
   const band=pick(final?.entry[key]??null),event=band&&final?decided.filter(d=>d.session===final.session.id&&d.review===entry.reviewId&&(d.axis===key||d.axis==='both')).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0]:undefined;
   return {bg:bg.band,bgDefault:!!bg.band&&filled(own.find(o=>o.session.tier===bg.source)?.entry),group,groupDefault:!!group&&filled(entry),lockedAt,
    suggestion:ready&&lockedAt?suggestBand(order,bg.band,group,session.mode as GroupMode,session.bgWeight):null,
    final:band,finalDefault:!!band&&filled(final?.entry),remark:band?(key==='performance'?final?.entry.performanceNote:final?.entry.potentialNote)??'':'',by:nameOf(event?.actor??null),at:event?.at??null};
  };
  const potentialRaw=potentialReviewReady(r.input.potential.valid,r.input.competencyAssigned,r.input.competencyStatus)?r.input.potential.band:null;
  rows.push({scope:session.name,chief:session.reviewerUserIds.map(nameOf).join(', '),employeeCode:codes.get(entry.employmentId)??'not available',name:r.input.name,businessGroup:r.input.businessGroup,company:units.get(r.input.companyId)??'',department:r.input.department,
   performance:pm?axis('performance',pmBands,r.input.performance,!!r.input.performance):null,potential:pot&&!noBand(r.input)?axis('potential',potentialBands,potentialRaw,true):null});
 }
 return {cycle:cycle.native.name,scopes:scopes.length,rows:sortFinalBandRows(rows)};
}
export async function exportCycleFinalBands(ctx:SessionContext,cycleId:string){
 const data=await withPerformanceTenant(ctx,async tx=>{
  const [reader]=await tx.execute<{ok:boolean}>(sql`select app.onehr_super_panel_all() as ok`);if(!reader?.ok)throw Error('This file is not available to you.');
  const found=await cycleFinalBandRowsTx(tx,ctx,cycleId);
  await audit(tx,ctx,cycleId,'final-bands-exported',{people:found.rows.length,scopes:found.scopes});
  return found;
 });
 return toOpenXmlReport({filename:'performance-final-bands',title:'Final bands',layout:{header:data.cycle,subtitle:finalBandsHolds,description:`Group Chief scopes in the file: ${data.scopes}`},columns:finalBandHeaders,rows:data.rows.map(finalBandExportRow)});
}
export async function exportAssessmentFinalBands(ctx:SessionContext,sessionId:string){
 const view=await withPerformanceTenant(ctx,async tx=>{const found=await finalBandQueueTx(tx,ctx,sessionId);await audit(tx,ctx,sessionId,'final-bands-exported',{people:found.rows.length});return found;});
 const myt=(value:Date|string|null|undefined)=>value?new Date(new Date(value).getTime()+8*3600000).toISOString().slice(0,19).replace('T',' '):'';
 return toOpenXmlReport({filename:'performance-final-bands',title:'Final bands',columns:['Employee ID','Name',ORGANISATION_NAME_DEFAULTS.en['groupRoot.one'],ORGANISATION_NAME_DEFAULTS.en['legalEntity.one'],'Department',`${ORGANISATION_NAME_DEFAULTS.en['groupRoot.short']} call`,'Calibration group call','Calibration group locked at (MYT)','Suggested','Final','Reason','Decided by','Decided at (MYT)'],rows:view.rows.map(r=>[r.employeeCode,r.name,r.businessGroup,r.company,r.department,r.bg??'',r.group??'',myt(r.groupLockedAt),r.suggestion?.band??r.suggestion?.tie?.join(' or ')??'',r.final?.performance??'',r.final?.reason??'',r.final?.by??'',myt(r.final?.at)])});
}

async function calibrationRow(tx:Tx,ctx:SessionContext,entry:typeof onehrCalibrationEntry.$inferSelect,policy:Policy,session:typeof onehrCalibration.$inferSelect,status:string,viewAxis:Axis='both',resolvedInput?:Awaited<ReturnType<typeof resolved>>,includeTalent=true){
 const tier=session.tier;
 const r=resolvedInput??await resolved(tx,entry.reviewId,policy),talent=includeTalent?await talentContext(tx,ctx.tenantId,session,entry.reviewId,entry.employmentId):null,bands=boxBands(r,tier,viewAxis);
 const placed={performance:z.enum(pmBands).nullable().parse(entry.performance??bands.performance),potential:z.enum(potentialBands).nullable().parse(entry.potential??bands.potential)};
 const movement={...talentMovement(entry,placed),from:talentOrigin(entry,placed)};
 const managerPotential=potentialReviewReady(r.input.potential.valid,r.input.competencyAssigned,r.input.competencyStatus)?r.input.potential.band:null;
 const current={performance:z.enum(pmBands).nullable().parse(entry.performance??bands.performance),potential:z.enum(potentialBands).nullable().parse(entry.potential??bands.potential)};
 const trailSource={self:{performance:r.input.selfPerformance,potential:r.input.selfPotential},manager:{performance:r.input.performance,potential:managerPotential},decisions:r.rows,current,adjusted:{performance:entry.performance!=null&&!entry.performancePinned,potential:entry.potential!=null&&!entry.potentialPinned},sources:{performance:entry.performancePinned?entry.performancePinSource:bands.performanceSource,potential:entry.potentialPinned?entry.potentialPinSource:bands.potentialSource}};
 const bandTrails={performance:talentBandTrail(trailSource,'performance'),potential:talentBandTrail(trailSource,'potential')};
 if(tier==='hod'&&!bands.performance){bands.performance='UA';bands.performanceSource='default';}
 if(tier==='hod'&&!bands.potential&&!noBand(r.input)){bands.potential='Low';bands.potentialSource='default';}
 const canWrite={pm:false,pot:false},openAxes={pm:false,pot:false},axes=needsAxes(policy,viewAxis,tier);
 for(const axis of ['performance','potential'] as const){const pm=axis==='performance',enabled=pm?axes.pm:axes.pot,key=pm?'pm':'pot';
  if(!enabled||!['open','calibration'].includes(status)||session.lockedAt||(pm?session.performanceLockedAt:session.potentialLockedAt))continue;
  try{calibrationWindows(policy,tier as Tier,axis);assertPrecedingTier(r.rows,tier as Tier,session.mode,pm,!pm);openAxes[key]=true;canWrite[key]=!(tier==='group'&&viewAxis==='performance'&&!r.input.performance)&&!r.input.finalized&&(tier==='final'||!(pm?entry.performanceLockedAt:entry.potentialLockedAt));}catch{/* A closed workflow is displayed read-only; the writer independently checks the same guards. */}
 }
 return {bandTrails,movement,entry:{...entry,...talent?.actions,performance:z.enum(pmBands).nullable().parse(entry.performance),potential:z.enum(potentialBands).nullable().parse(entry.potential)},canWrite,openAxes,talent,companyId:r.input.companyId,department:r.input.department,businessGroupId:r.input.businessGroupId,businessGroup:r.input.businessGroup,finalized:r.input.finalized,name:r.input.name,grade:r.input.grade,priorPerformance:resolveBand(r.input.performance,r.rows.filter(d=>tiers.indexOf(d.tier)<tiers.indexOf(tier as Tier)&&!(d.tier==='group'&&d.mode==='blend')).map(d=>({...d,band:d.performance,locked:d.performanceLocked}))).band,managerPerformance:r.input.performance,managerPotential,currentPerformance:bands.performance,currentPotential:bands.potential,performanceSource:bands.performanceSource,potentialSource:bands.potentialSource,potentialPct:managerPotential?r.input.potential.pct:null,canAgreePerformance:r.input.performance!=null,canAgreePotential:r.input.potential.valid&&(!r.input.competencyAssigned||r.input.competencyStatus==='reviewed'),journey:[{tier:'self',performance:r.input.selfPerformance,potential:r.input.selfPotential},{tier:'manager',performance:r.input.performance,potential:managerPotential},...r.rows.filter(d=>tiers.indexOf(d.tier)<=tiers.indexOf(tier as Tier)).sort((a,b)=>tiers.indexOf(a.tier)-tiers.indexOf(b.tier)).map(d=>({tier:d.tier,performance:d.tier===tier||d.performanceLocked?d.performance:null,potential:d.tier===tier||d.potentialLocked?d.potential:null}))]};
}
/** Reuse the Talent Box's canonical row resolver for one selected person, never the whole roster. */
export async function getAssessmentTalentPositionTx(tx:Tx,ctx:SessionContext,reviewId:string,sessionId:string){
 const {session,cycle}=await loadCalibration(tx,sessionId);
 if(session.tier!=='bg')throw Error('This person is not in your Talent Box.');
 const [entry]=await tx.select().from(onehrCalibrationEntry).where(and(eq(onehrCalibrationEntry.sessionId,sessionId),eq(onehrCalibrationEntry.reviewId,reviewId)));
 if(!entry||await isSelf(tx,entry.employmentId))throw Error('This person is not in your Talent Box.');
 const r=await calibrationRow(tx,ctx,entry,cycle.policy,session,cycle.native.status,'both');
 return {performance:r.entry.performance??r.currentPerformance,potential:r.entry.potential??r.currentPotential,
  performanceSource:r.entry.performancePinned?r.entry.performancePinSource:r.entry.performance!=null?'reviewer':r.performanceSource,
  potentialSource:r.entry.potentialPinned?r.entry.potentialPinSource:r.entry.potential!=null?'reviewer':r.potentialSource,movedFrom:r.movement?.moved?r.movement.fromCategory:null};
}
/** A shared BG comment is not a rating and cannot alter the calibration revision. */
export async function getAssessmentTalentRemarkTx(tx:Tx,sessionId:string,reviewId:string){
 const {session,cycle}=await loadCalibration(tx,sessionId),[allowed]=await tx.execute<{ok:boolean}>(sql`select app.assessment_talent_remark_access(${reviewId}::uuid,${sessionId}::uuid) as ok`);
 if(!allowed?.ok)throw Error('This person is not in your Talent Box.');
 const [entry]=await tx.select().from(onehrCalibrationEntry).where(and(eq(onehrCalibrationEntry.sessionId,sessionId),eq(onehrCalibrationEntry.reviewId,reviewId)));
 const [stored]=await tx.select().from(assessmentTalentRemark).where(and(eq(assessmentTalentRemark.sessionId,sessionId),eq(assessmentTalentRemark.reviewId,reviewId)));
 const [frozen]=await tx.select({id:onehrResult.id}).from(onehrResult).where(eq(onehrResult.reviewId,reviewId));
 const [review]=await tx.select({closedAt:performanceReview.closedAt}).from(performanceReview).where(eq(performanceReview.id,reviewId));
 let locked=!!(!entry||frozen||review?.closedAt||!['open','calibration'].includes(cycle.native.status)||entry.lockedAt||session.lockedAt||entry.performanceLockedAt&&entry.potentialLockedAt||session.performanceLockedAt&&session.potentialLockedAt);
 try{assertWindow(cycle.policy,'tb_bgceo');}catch{locked=true;}
 return {remark:stored?.remark??'',revision:stored?.revision??0,locked};
}
export async function saveAssessmentTalentRemark(ctx:SessionContext,sessionId:string,reviewId:string,expected:number,text:string){
 uuid.parse(sessionId);uuid.parse(reviewId);const remark=note.parse(text);assertOverallRemark(remark);
 return withPerformanceTenant(ctx,async tx=>{
  const prior=await getAssessmentTalentRemarkTx(tx,sessionId,reviewId);revision(prior.revision,expected);if(prior.locked)throw Error('This Talent Box remark is locked.');
  const next=prior.revision+1;
  if(prior.revision)await tx.update(assessmentTalentRemark).set({remark,revision:next,updatedBy:ctx.userId!}).where(and(eq(assessmentTalentRemark.sessionId,sessionId),eq(assessmentTalentRemark.reviewId,reviewId)));
  else await tx.insert(assessmentTalentRemark).values({tenantId:ctx.tenantId,sessionId,reviewId,remark,revision:next,updatedBy:ctx.userId!});
  await audit(tx,ctx,sessionId,'talent-overall-remark-saved',{reviewId,fields:['remark']});return next;
 });
}
export async function getOnehrCalibration(ctx:SessionContext,sessionId:string,viewAxis:Axis='both',detail:'all'|'roster'='all') {
 z.enum(['performance','potential','both']).parse(viewAxis);return withPerformanceTenant(ctx,tx=>getOnehrCalibrationTx(tx,ctx,sessionId,viewAxis,detail));
}
/** Native cohort projection inside the actual admitted transaction. */
export async function getOnehrCalibrationTx(tx:Tx,ctx:SessionContext,sessionId:string,viewAxis:Axis='both',detail:'all'|'roster'='all') {
 z.enum(['performance','potential','both']).parse(viewAxis);
    const {session,cycle}=await loadCalibration(tx,sessionId);
    await requireTierSwitchTx(tx,ctx,session.cycleId,session.tier,'view');
    // Read the authorized cohort in bulk. The database functions retain their per-person
    // permission checks; batching removes application/database round trips, not those checks.
    const entries=await tx.select().from(onehrCalibrationEntry).where(and(eq(onehrCalibrationEntry.sessionId,sessionId),sql`not exists(select 1 from employment e join app_user u on u.person_id=e.person_id and u.tenant_id=e.tenant_id where e.id=${onehrCalibrationEntry.employmentId} and e.tenant_id=app.current_tenant_id() and u.id=app.current_user_id() and u.archived_at is null and not app.login_blocked(u.id))`)).orderBy(asc(onehrCalibrationEntry.reviewId));
    const ids=entries.map(e=>e.reviewId);
    const inputs=ids.length?await tx.execute<{id:string;participates:boolean;input:Inputs|null;decisions:Awaited<ReturnType<typeof decisions>>}>(sql`select e.review_id as id,app.assessment_review_participates(e.review_id) as participates,app.onehr_assessment_inputs(e.review_id) as input,app.onehr_decisions(e.review_id) as decisions from performance_onehr_calibration_entry e where e.session_id=${sessionId}::uuid and e.review_id in (${sql.join(ids.map(id=>sql`${id}::uuid`),sql`, `)})`):[];
    const byId=new Map(inputs.map(r=>[r.id,r]));
    const rows:Awaited<ReturnType<typeof calibrationRow>>[]=[];
    for(const entry of entries){
      const source=byId.get(entry.reviewId);
      if(!source?.participates)throw Error('This employee is not participating in the cycle.');
      if(!source.input)throw Error('Assessment not available to this calibration scope.');
      rows.push(await calibrationRow(tx,ctx,entry,cycle.policy,session,cycle.native.status,viewAxis,resolveAssessment(assessmentFromInputs(source.input,cycle.policy),source.decisions??[]),detail==='all'||!!session.lockedAt));
    }
    const [own]=await tx.execute<{present:boolean}>(sql`select app.onehr_cohort_own(${sessionId}::uuid) as present`);
    // Named reviewer or live seat holder: the one SQL owner of that notion (app.onehr_calibration_reviewer, WP-B2).
    const [reviewerRow]=await tx.execute<{ok:boolean}>(sql`select app.onehr_calibration_reviewer(${sessionId}::uuid,app.current_user_id()) as ok`);
    const companyIds=[...new Set(rows.map(r=>r.companyId))];
    const companies=companyIds.length?await tx.select({id:company.id,name:company.legalName,parent:company.parentCompanyId}).from(company).where(inArray(company.id,companyIds)):[];
    const profitFigures=await profitAchievementsTx(tx,session.cycleId,[...companyIds,...companies.flatMap(c=>c.parent?[c.parent]:[])]);
    const units=companyIds.map(id=>({id,name:companies.find(c=>c.id===id)?.name??id,locked:rows.filter(r=>r.companyId===id).every(r=>r.entry.lockedAt),profit:profitCurveFor(id,companies.find(c=>c.id===id)?.parent??null,profitFigures)}));
    const commonParent=companies.length&&companies.every(c=>c.parent&&c.parent===companies[0].parent)?companies[0].parent:null;
    const cohortCompanyId=session.companyId??(companyIds.length===1?companyIds[0]:commonParent),cohortCompany=companies.find(c=>c.id===cohortCompanyId),cohortProfit=await joinedCurveTx(tx,session)??profitCurveFor(cohortCompanyId??'',cohortCompany?.parent??null,profitFigures);
    const conversations=await tx.select({axis:calibrationConversation.axis,held:calibrationConversation.held}).from(calibrationConversation).where(and(eq(calibrationConversation.sessionId,sessionId),eq(calibrationConversation.actorUserId,ctx.userId!)));
    const held=Object.fromEntries(conversations.map(c=>{const saved=heldCalibrationSchema.parse(c.held),lines=saved.lines.filter(l=>['open','calibration'].includes(cycle.native.status)&&l.sessionRevision===session.revision&&rows.some(r=>r.entry.reviewId===l.reviewId&&!r.finalized&&!(l.axis==='performance'?r.entry.performanceLockedAt||session.performanceLockedAt:r.entry.potentialLockedAt||session.potentialLockedAt)));return [c.axis,{...saved,lines,focus:(saved.navigation?rows.some(r=>r.entry.reviewId===saved.focus):lines.some(l=>l.reviewId===saved.focus))?saved.focus:null,requestId:lines.length||saved.navigation&&rows.some(r=>r.entry.reviewId===saved.focus)?saved.requestId:null}];})) as Partial<Record<Axis,typeof emptyHeldCalibration>>;
    return {isReviewer:!!reviewerRow?.ok,canSubmit:{pm:rows.length>0&&rows.every(r=>r.openAxes.pm&&(session.tier!=='hod'||!!r.entry.performanceLockedAt)&&(!r.finalized||!!r.entry.performanceLockedAt)),pot:rows.length>0&&rows.every(r=>r.openAxes.pot&&(session.tier!=='hod'||!!r.entry.potentialLockedAt)&&(!r.finalized||!!r.entry.potentialLockedAt))},held,actorUserId:ctx.userId,units,session,canReopen:await isAdmin(tx,session.cycleId)&&['open','calibration'].includes(cycle.native.status)&&!(session.tier==='hod'&&await departmentReviewShut(tx,sessionId)),canLockCohort:!own?.present,cycle:{id:cycle.native.id,name:cycle.native.name,status:cycle.native.status},modules:{...cycle.policy.modules,pm:ratedPerformance(cycle.policy)},axes:needsAxes(cycle.policy,viewAxis,session.tier),rows,curvePolicy:{curveToleranceMode:cycle.policy.curveToleranceMode,curveTolerancePct:cycle.policy.curveTolerancePct,curveTolerancePeople:cycle.policy.curveTolerancePeople},reference:cohortCompanyId?cohortProfit.reference:null,talentBox:{grid:talentBoxSettings(cycle.policy).grid,cap:['bu','bg','group'].includes(session.tier)?await talentCapUsageTx(tx,session,cycle.policy):null}};
}

/** Selected-person detail uses the same resolver and rechecks membership on every open. */
export async function getAssessmentCalibrationPerson(ctx:SessionContext,sessionId:string,reviewId:string,viewAxis:Axis='both'){
 uuid.parse(sessionId);uuid.parse(reviewId);z.enum(['performance','potential','both']).parse(viewAxis);
 return withPerformanceTenant(ctx,async tx=>{
  const {session,cycle}=await loadCalibration(tx,sessionId);
  const [entry]=await tx.select().from(onehrCalibrationEntry).where(and(eq(onehrCalibrationEntry.sessionId,sessionId),eq(onehrCalibrationEntry.reviewId,reviewId)));
  if(!entry||await isSelf(tx,entry.employmentId))throw Error('This person is outside your calibration scope.');
  const row=await calibrationRow(tx,ctx,entry,cycle.policy,session,cycle.native.status,viewAxis);
  if(!row.talent)throw Error('Talent decisions are outside your review scope.');
  const heldRow=await tx.select({held:calibrationConversation.held}).from(calibrationConversation).where(and(eq(calibrationConversation.sessionId,sessionId),eq(calibrationConversation.actorUserId,ctx.userId!),eq(calibrationConversation.axis,viewAxis)));
  const held=heldRow[0]?heldCalibrationSchema.parse(heldRow[0].held):emptyHeldCalibration;
  return {row:{...row,entry:{...row.entry,...row.talent.actions},talent:row.talent},session,actorUserId:ctx.userId,canReopen:await isAdmin(tx,session.cycleId)&&['open','calibration'].includes(cycle.native.status)&&!(session.tier==='hod'&&await departmentReviewShut(tx,sessionId)),axes:needsAxes(cycle.policy,viewAxis,session.tier),held:{...held,lines:held.lines.filter(l=>l.reviewId===reviewId&&l.sessionRevision===session.revision&&!row.finalized&&(l.axis==='performance'?row.canWrite.pm:row.canWrite.pot))}};
 });
}
/** Same cohort/axis writer and canonical calculations as manual calibration. No private moderation or ballots leave this projection. */
async function calibrationFitContextTx(tx:Tx,ctx:SessionContext,sessionId:string,axis:'performance'|'potential',companyId:string|null){
 const {session,cycle}=await loadCalibration(tx,sessionId);
  await requireTierSwitchTx(tx,ctx,session.cycleId,session.tier,'fit');if(!['bu','bg'].includes(session.tier))throw Error('A department review has no curve to fit.');
 if(session.lockedAt||!['open','calibration'].includes(cycle.native.status)||(axis==='performance'?session.performanceLockedAt:session.potentialLockedAt))throw Error('This calibration is locked.');
 const enabled=needsAxes(cycle.policy,axis);if(!enabled.pm&&!enabled.pot)throw Error('This assessment axis is disabled.');calibrationWindows(cycle.policy,session.tier as Tier,axis);
 const entries=await tx.select().from(onehrCalibrationEntry).where(eq(onehrCalibrationEntry.sessionId,sessionId)).orderBy(asc(onehrCalibrationEntry.reviewId));
 const data=[];for(const entry of entries){if(await isSelf(tx,entry.employmentId))continue;const result=await resolved(tx,entry.reviewId,cycle.policy);if(companyId&&result.input.companyId!==companyId)continue;const row=await calibrationRow(tx,ctx,entry,cycle.policy,session,cycle.native.status,axis,result);data.push({row,result});}
 if(!data.length)throw Error('No people in this calibration scope.');
 const companyIds=[...new Set(data.map(d=>d.row.companyId))];if(companyId&&!companyIds.includes(companyId))throw Error('Company outside this calibration.');
 const companies=await tx.select({id:company.id,parent:company.parentCompanyId}).from(company).where(inArray(company.id,companyIds));
 const commonParent=companies.every(c=>c.parent&&c.parent===companies[0].parent)?companies[0].parent:null;
 const targetId=companyId??session.companyId??(companyIds.length===1?companyIds[0]:commonParent);if(axis==='performance'&&!targetId)throw Error('Select a business unit to fit its performance curve.');
 const figures=await profitAchievementsTx(tx,session.cycleId,[...companyIds,...companies.flatMap(c=>c.parent?[c.parent]:[])]),reference=axis==='performance'?(await joinedCurveTx(tx,session)??profitCurveFor(targetId??'',companies.find(c=>c.id===targetId)?.parent??null,figures)).reference:potentialReferenceCurve;
 return {session,cycle,data,reference};
}
export async function previewAssessmentCalibrationFit(ctx:SessionContext,sessionId:string,axis:'performance'|'potential',companyId:string|null=null){
 uuid.parse(sessionId);z.enum(['performance','potential']).parse(axis);uuid.nullable().parse(companyId);
 return withPerformanceTenant(ctx,async tx=>{
  const {session,result,unscored}=await calibrationFitTx(tx,ctx,sessionId,axis,companyId);
  return {sessionId,axis,companyId,revision:session.revision,moves:result.moves,withinAfter:result.withinAfter,unscored};
 });
}
/** The deterministic fit over the current cohort: the preview shows it, and Apply recomputes it to check each move. */
async function calibrationFitTx(tx:Tx,ctx:SessionContext,sessionId:string,axis:'performance'|'potential',companyId:string|null){
  const {session,cycle,data,reference}=await calibrationFitContextTx(tx,ctx,sessionId,axis,companyId),order=axis==='performance'?pmBands:potentialBands;
  const counts:Record<string,number>=Object.fromEntries(order.map(b=>[b,0])),pmPeople:PerformanceFitPerson[]=[],potPeople:PotentialFitPerson[]=[],unscored:string[]=[];
  for(const {row,result} of data){
   const current=axis==='performance'?row.entry.performance??row.currentPerformance:row.entry.potential??row.currentPotential;if(!current)continue;counts[current]++;
   if(!(axis==='performance'?row.canWrite.pm:row.canWrite.pot)||result.rows.some(d=>d.tier==='final'&&(axis==='performance'?d.performanceLocked:d.potentialLocked)))continue;
   if(axis==='performance'){
    const source=await getAssessmentInsightSourceTx(tx,ctx,row.entry.reviewId,sessionId),self=scorecard(result.input.submittedKpis,cycle.policy,row.companyId,false),score=result.input.managerScore??self.score;
    if(score==null){unscored.push(row.name);continue;}
    const cached=await getAssessmentPerformanceReadingTx(tx,ctx,source),mods=source.facts.rows.flatMap(k=>k.locked?k.moderation.map(m=>({kpi:k.kpi,from:m.from_res,to:m.to_res,why:m.why,up:k.direction==='higher is better'?m.to>m.from:m.to<m.from})):[]);
    const evidence=cycle.policy.modules.evidence?await tx.select().from(onehrEvidence).where(and(eq(onehrEvidence.employmentId,row.entry.employmentId),eq(onehrEvidence.state,'shared'))).orderBy(asc(onehrEvidence.id)):[];
    const linked=evidence.filter(e=>evidenceLinkSchema.array().parse(e.links).length>0),responses=linked.flatMap(e=>standingResponses(evidenceResponseSchema.array().parse(e.responses)));
    const [roles]=evidence.length?await tx.execute<{both:boolean}>(sql`select count(distinct (u.person_id=em.person_id))>1 as both from performance_onehr_evidence e join app_user u on u.id=e.author_user_id join app.onehr_employment em on em.id=e.employment_id where e.employment_id=${row.entry.employmentId}::uuid and e.state='shared'`):[];
    const flag=roles?.both?'both':responses.some(r=>r.stance==='dispute')?'disputed':responses.some(r=>r.stance==='endorse')?'endorsed':'none';
    pmPeople.push(performanceFitPerson({id:row.entry.reviewId,name:row.name,band:current,score,approved:result.input.performance,self_label:self.band,default:row.performanceSource==='default'&&!row.entry.performance,basis:result.input.managerScore==null?'self':'approved',mech:result.input.submittedKpis[0]?.scoring.mechanism??'A',verdict:cached?.verdict??null,remark:source.facts.remark,files:source.facts.rows.reduce((n,k)=>n+k.file_list.length,0),n_why:linked.length,why_flag:flag,mod_down:mods.filter(m=>!m.up),mod_up:mods.filter(m=>m.up),mgr_remark:(source.facts.mgr_remarks??[]).map(m=>m.remark).join(' ').trim()}));
   }else{
    const input=result.input;if(!input.potential.valid||input.potential.pct==null){unscored.push(row.name);continue;}
    const [record]=await tx.execute<{value:unknown}>(sql`select app.assessment_potential_source(${row.entry.reviewId}::uuid,${sessionId}::uuid) as value`);if(!record?.value)throw Error('Potential review access changed.');const source=potentialInsightSourceSchema.parse(record.value);
    const grade=input.grade.replace(/^JG\s*/i,'').trim(),combined=input.competencyStatus==='reviewed'&&input.competencies.length>0&&(cycle.policy.weights[grade]??10000)<10000;
    const max=frameworkFor(cycle.policy,input.grade).reduce((n,s)=>n+(s.future?1.5:1),0)+(combined?input.competencies.reduce((n,c)=>n+(c.future?1.5:1),0):0);
    if(!max){unscored.push(row.name);continue;}
    potPeople.push(potentialFitPerson({id:row.entry.reviewId,name:row.name,band:current,raw:input.potential.pct/100*max,max,basis:combined?'combined':'360_only',self_band:input.selfPotential,lm_band:input.potential.band,remark:source.competencyRemark}));
   }
  }
  const result=axis==='performance'?calibrationFit(pmBands,counts,pmPeople,reference,cycle.policy,data.length,performanceFitCase,performanceFitReasons):calibrationFit(potentialBands,counts,potPeople,reference,cycle.policy,data.length,potentialFitCase,potentialFitReasons);
  return {session,cycle,data,result,unscored};
}
/**
 * Explicit human Apply only. Stale/locked/unscored people are skipped; every accepted move uses the manual writer.
 * The fit is recomputed here from the same cohort facts the preview used, and a move it does not make (an unscored
 * person's, or any crafted one) is skipped. APR-022: no reason is required, so a move keeps the person's own note on
 * that axis (empty when they have none); nothing is generated for it.
 */
export async function applyAssessmentCalibrationFit(ctx:SessionContext,sessionId:string,axis:'performance'|'potential',companyId:string|null,raw:unknown){
 uuid.parse(sessionId);z.enum(['performance','potential']).parse(axis);uuid.nullable().parse(companyId);
 const band=axis==='performance'?z.enum(pmBands):z.enum(potentialBands),moves=z.array(z.object({id:uuid,from:band,to:band})).max(200).parse(raw);
 if(new Set(moves.map(m=>m.id)).size!==moves.length)throw Error('Select each person once.');
 return withPerformanceTenant(ctx,async tx=>{
  const {session,cycle,data,result:fit}=await calibrationFitTx(tx,ctx,sessionId,axis,companyId);let expected=session.revision;const applied:string[]=[],skipped:string[]=[];
  for(const move of moves){
   const found=data.find(d=>d.row.entry.reviewId===move.id);if(!found||!fit.moves.some(f=>f.id===move.id&&f.from===move.from&&f.to===move.to)){skipped.push(move.id);continue;}
   await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${move.id},0))`);
   const fresh=await resolved(tx,move.id,cycle.policy),row=await calibrationRow(tx,ctx,found.row.entry,cycle.policy,session,cycle.native.status,axis,fresh);
   if(companyId&&row.companyId!==companyId||!(axis==='performance'?row.canWrite.pm:row.canWrite.pot)||(axis==='performance'?row.entry.performance??row.currentPerformance:row.entry.potential??row.currentPotential)!==move.from||move.from===move.to||fresh.rows.some(d=>d.tier==='final'&&(axis==='performance'?d.performanceLocked:d.potentialLocked))||axis==='potential'&&!fresh.input.potential.valid){skipped.push(move.id);continue;}
   const payload={reviewId:move.id,axis,performance:axis==='performance'?move.to as PMBand:null,potential:axis==='potential'?move.to as PotentialBand:null,performanceNote:row.entry.performanceNote,potentialNote:row.entry.potentialNote};
   // The dry-run takes the same review lock and evaluates the same preconditions before any write.
   try{await saveOnehrCalibrationTx(tx,ctx,sessionId,expected,payload,true);}catch{skipped.push(move.id);continue;}
   await saveOnehrCalibrationTx(tx,ctx,sessionId,expected,payload);expected++;applied.push(move.id);
  }
  return {applied,skipped,revision:expected};
 });
}
/** Closes the result. Every value is read and worked out inside app.onehr_freeze_result (migration 12220); the app sends none. */
async function freezeResultTx(tx:Tx,reviewId:string){
  try{const [frozen]=await tx.execute<{id:string;digest:string}>(sql`select * from app.onehr_freeze_result(${reviewId}::uuid,'{}'::jsonb)`);return frozen;}
  catch(e){const said=(e as {cause?:{code?:string;message?:string}}).cause;if(said?.code==='55000'&&said.message)throw Error(said.message,{cause:e});throw e;}
}
export async function freezeOnehrReview(ctx:SessionContext,reviewId:string,expected:number) {
  return withPerformanceTenant(ctx,async tx=>{
    const r=await loadReview(tx,reviewId,true);await requireAdmin(tx,r.row.cycleId);revision(r.row.revision,expected);
    if(await isSelf(tx,r.row.employmentId))throw Error('Ask another administrator to finalize your assessment.');
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${reviewId},0))`);
    const [existing]=await tx.select({id:onehrResult.id}).from(onehrResult).where(eq(onehrResult.reviewId,reviewId));if(existing)return existing.id;
    if(!['open','calibration'].includes(r.cycle.native.status))throw Error('The cycle is closed.');
    const frozen=await freezeResultTx(tx,reviewId);
    // Legacy ratings stay null: OneHR's frozen record is the sole authoritative final assessment.
    // ADR-0142: performance_review stays an HR write. RLS turns a refused UPDATE into zero rows, so refuse
    // loudly instead of leaving a frozen OneHR result over an open kernel review (rolls the freeze back).
    await requireKernelReviewWriter(tx,r.row.companyId,'Only an HR administrator can finalize this assessment.');
    const closed=await tx.update(performanceReview).set({closedAt:new Date(),status:'submitted'}).where(eq(performanceReview.id,reviewId)).returning({id:performanceReview.id});
    if(!closed.length)throw Error('Only an HR administrator can finalize this assessment.');
    await audit(tx,ctx,reviewId,'assessment-frozen',{resultId:frozen.id,digest:frozen.digest});return frozen.id;
  });
}
// WP-E: the release writer (both steps, the bulk page and the notices) lives in release-service.ts.

async function careerArchitectureTx(tx:Tx,r:Awaited<ReturnType<typeof loadReview>>,career:ReturnType<typeof careerSchema.parse>,self=false,ownAnswers?:AssessmentDraft|null) {
 const [history]=await tx.execute<{value:{reviewId:string;status:string;competencies:Competency[]}[]}>(sql`select app.assessment_skill_history(${r.row.reviewId}::uuid) as value`);
 const current=self?{reviewId:r.row.reviewId,status:r.row.competencyStatus,competencies:ownAnswers?.kind==='competency_self'?r.competencies.map(c=>({...c,self:ownAnswers.answers[c.id]?.answer??c.self})):r.competencies}:undefined;
 const evidence=careerSkillEvidence(history?.value??[],current),profile=r.cycle.policy.profiles.find(p=>p.id===r.row.profileId)??null;
 const mapProfile=career.selfProfileId&&!['roster','assigned'].includes(r.row.profileMatch??'')?r.cycle.policy.profiles.find(p=>p.id===career.selfProfileId&&p.active!==false)??profile:profile;
 // Rating grades remain the immutable opening snapshot; realistic career moves use today's employment grade.
 const [identity]=await tx.select({grade:jobGrade.code}).from(onehrEmployment).leftJoin(jobGrade,eq(jobGrade.id,onehrEmployment.gradeId)).where(eq(onehrEmployment.id,r.row.employmentId));
 const routes=mapProfile?careerRoutes(mapProfile,r.cycle.policy.profiles,evidence.reviewed,r.cycle.policy.careerRoutes??[]):[];
 const directions=careerDirections(mapProfile,r.cycle.policy.profiles,evidence.reviewed,identity?identity.grade:r.row.grade,r.cycle.policy.careerRoutes??[]);
 const target=r.cycle.policy.profiles.find(p=>p.id===career.targetProfileId&&p.active!==false);
 return {routes,directions,targetGap:target?{profile:target,...careerGap(evidence.planning,target)}:null};
}
// One person has one career profile, and it stays with the latest plan year that holds it, draft or shared.
async function careerInLaterPlanTx(tx:Tx,heldReviewId:string,reviewId:string) {
 if(heldReviewId===reviewId)return false;
 const [row]=await tx.execute<{later:boolean|null}>(sql`select app.onehr_plan_year(${heldReviewId}::uuid)>app.onehr_plan_year(${reviewId}::uuid) as later`);
 return row?.later===true;
}
// `ownPlan` comes from a whole-plan save: an older plan keeps its answers on that year's plan and leaves the profile alone.
async function saveCareerTx(tx:Tx,ctx:SessionContext,r:Awaited<ReturnType<typeof loadReview>>,career:ReturnType<typeof careerSchema.parse>,expected?:number|null,ownPlan?:{career:unknown}) {
 await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`career:${r.row.employmentId}`},0))`);
 const [current]=await tx.select().from(assessmentCareerProfile).where(eq(assessmentCareerProfile.employmentId,r.row.employmentId)).for('update');
 const later=!!current&&await careerInLaterPlanTx(tx,current.reviewId,r.row.reviewId);
 if(later&&!ownPlan)throw Error('Your career answers belong to a later plan. Change them there.');
 if(!later&&expected!==undefined&&(current?.revision??null)!==expected)throw Error('Your career profile changed. Reload before saving.');
 for(const id of [career.selfProfileId,career.targetProfileId])if(id&&!r.cycle.policy.profiles.some(p=>p.id===id&&p.active!==false))throw Error('Choose an active role from the career catalogue.');
 const held=later?ownPlan?.career:current?.career,previous=held?careerSchema.parse(held):null;
 if(career.targetProfileId&&career.targetProfileId!==previous?.targetProfileId){
  const graph=await careerArchitectureTx(tx,r,career);
  if(!graph.directions.some(p=>p.id===career.targetProfileId))throw Error('Choose a next role from your current career options, within two grades of your employment grade.');
 }
 if(later)return false;
 if(current)await tx.update(assessmentCareerProfile).set({reviewId:r.row.reviewId,career,revision:current.revision+1,updatedAt:new Date()}).where(eq(assessmentCareerProfile.employmentId,r.row.employmentId));
 else await tx.insert(assessmentCareerProfile).values({tenantId:ctx.tenantId,employmentId:r.row.employmentId,reviewId:r.row.reviewId,career});
 return true;
}
export async function saveAssessmentCareerProfile(ctx:SessionContext,reviewId:string,expected:number|null,raw:unknown) {
 return withPerformanceTenant(ctx,tx=>saveAssessmentCareerProfileTx(tx,ctx,reviewId,expected,raw));
}
export async function saveAssessmentCareerProfileTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number|null,raw:unknown) {
 const career=careerSchema.parse(raw);
  const r=await loadReview(tx,reviewId);
  const self=await isSelf(tx,r.row.employmentId),admin=!self&&await isAdmin(tx,r.row.cycleId);
  if(!r.cycle.policy.modules.idp||!self&&!admin)throw Error('Only the employee or a scoped Performance administrator may update the career profile.');
  if(!admin){if(!['open','calibration'].includes(r.cycle.native.status))throw Error('This assessment period is read-only.');await assertReviewWindow(tx,r,'idp_self',true);await requireParticipant(tx,reviewId);}
  // The event log is read by administrators, so it says that the answers changed, never what they say.
  if(await saveCareerTx(tx,ctx,r,career,expected))await audit(tx,ctx,reviewId,'career-profile-saved',{byAdmin:admin});
}
export async function commentAssessmentCareerProfile(ctx:SessionContext,reviewId:string,expected:number|null,comment:string) {
 return withPerformanceTenant(ctx,tx=>commentAssessmentCareerProfileTx(tx,ctx,reviewId,expected,comment));
}
export async function commentAssessmentCareerProfileTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number|null,comment:string) {
 note.parse(comment);

  const r=await loadReview(tx,reviewId);
  if(await isSelf(tx,r.row.employmentId)||!r.cycle.policy.modules.idp||!await isEffectiveReviewer(tx,reviewId)&&!await isModerator(tx,reviewId))throw Error('Only the assigned manager may comment on the career profile.');
  await requireParticipant(tx,reviewId);
  if(!['open','calibration'].includes(r.cycle.native.status))throw Error('This assessment period is read-only.');await assertReviewWindow(tx,r,'idp_review',false);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`career:${r.row.employmentId}`},0))`);
  const [profile]=await tx.select().from(assessmentCareerProfile).where(eq(assessmentCareerProfile.employmentId,r.row.employmentId)).for('update');
  // Career answers stay hidden from the manager until the plan is shared, so a missing profile means just that.
  if(!profile)throw Error('The employee must share the plan first.');
  if(await careerInLaterPlanTx(tx,profile.reviewId,reviewId))throw Error('The career answers belong to a later plan. Comment there.');
  if((profile?.revision??null)!==expected)throw Error('The career profile changed. Reload before commenting.');
  const data={reviewId,managerComment:comment,managerUserId:ctx.userId!,managerCommentAt:new Date(),revision:(profile?.revision??0)+1,updatedAt:new Date()};
  if(profile)await tx.update(assessmentCareerProfile).set(data).where(eq(assessmentCareerProfile.employmentId,r.row.employmentId));
  else await tx.insert(assessmentCareerProfile).values({...data,tenantId:ctx.tenantId,employmentId:r.row.employmentId,career:{aspiration:'',mobility:null,mobilityNote:'',targetProfileId:null,selfProfileId:null}});
  await audit(tx,ctx,reviewId,'career-profile-commented');
}


export async function saveOnehrPlan(ctx:SessionContext,reviewId:string,expected:number|null,raw:unknown,share=false) {
 return withPerformanceTenant(ctx,tx=>saveOnehrPlanTx(tx,ctx,reviewId,expected,raw,share));
}
export async function saveOnehrPlanTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number|null,raw:unknown,share=false) {
  const p=z.object({careerRevision:z.number().int().nullable().optional(),career:careerSchema,goals:z.array(goalSchema.pick({id:true,area:true,dueOn:true,onJob:true,fromOthers:true,formalLearning:true,status:true})).max(100)}).parse(raw);
    const r=await loadReview(tx,reviewId);if(!await isSelf(tx,r.row.employmentId))throw Error('Only the employee may write their plan.');await requireParticipant(tx,reviewId);if(!r.cycle.policy.modules.idp)throw Error('Development plans are disabled.');if(r.cycle.policy.kind!=='year_end')throw Error('Write development plans at year-end; use this period to review the agreed plan.');if(!['open','calibration'].includes(r.cycle.native.status))throw Error('This assessment period is read-only.');await assertReviewWindow(tx,r,'idp_self',true);
    const year=Number(r.cycle.native.periodEnd.slice(0,4))+(r.cycle.policy.kind==='year_end'?1:0);
    const [existing]=await tx.select().from(onehrPlan).where(and(eq(onehrPlan.employmentId,r.row.employmentId),eq(onehrPlan.planYear,year))).for('update');
    if(existing){revision(existing.revision,expected!);if(existing.status!=='draft')throw Error('Career and development goals are locked after sharing.');}else if(expected!=null)throw Error('Reload this plan.');
    if(new Set(p.goals.map(g=>g.id)).size!==p.goals.length)throw Error('Duplicate development goal.');
    if(p.career.targetProfileId&&!r.cycle.policy.profiles.some(profile=>profile.id===p.career.targetProfileId))throw Error('Choose an available target profile.');
    const filled=filledGoals(p.goals);const blocker=share?shareBlocker(p.goals,p.career,r.cycle.policy):null;if(blocker)throw Error(blocker);
    await saveCareerTx(tx,ctx,r,p.career,p.careerRevision,{career:existing?.career});
    const data={career:p.career,goals:(share?filled:p.goals).map(g=>({...g,status:'not_started',managerComment:''})),status:share?'shared':'draft'};
    if(existing)await tx.update(onehrPlan).set({...data,revision:existing.revision+1}).where(eq(onehrPlan.id,existing.id));else await tx.insert(onehrPlan).values({...data,tenantId:ctx.tenantId,reviewId,employmentId:r.row.employmentId,planYear:year});if(share)await stepSubmitted(tx,r,'idp_self',true);await audit(tx,ctx,reviewId,share?'plan-shared':'plan-saved');
}
export async function reviewOnehrPlan(ctx:SessionContext,planId:string,expected:number,comment:string,conversation:string,close=false,activeReviewId?:string,heldOn?:string|null) {
 return withPerformanceTenant(ctx,tx=>reviewOnehrPlanTx(tx,ctx,planId,expected,comment,conversation,close,activeReviewId,heldOn));
}
/** OneHR's own words: an open plan is never closed without its overall remark. */
export const PLAN_NEEDS_REMARK='Write the overall remark on the plan first: it can\'t be approved without it.';
export async function reviewOnehrPlanTx(tx:Tx,ctx:SessionContext,planId:string,expected:number,comment:string,conversation:string,close=false,activeReviewId?:string,heldOn?:string|null) {
  uuid.parse(planId);note.parse(comment);note.parse(conversation);assertOverallRemark(comment);if(heldOn)z.iso.date().parse(heldOn);

    const [plan]=await tx.select().from(onehrPlan).where(eq(onehrPlan.id,planId)).for('update');if(!plan)throw Error('Plan not found.');revision(plan.revision,expected);
    const r=await loadReview(tx,activeReviewId??plan.reviewId);await requireLeaderSwitchTx(tx,ctx,r.row.cycleId,'lm.plan');if(!r.cycle.policy.modules.idp)throw Error('Development plans are disabled.');const activeYear=Number(r.cycle.native.periodEnd.slice(0,4))+(r.cycle.policy.kind==='year_end'?1:0);if(r.row.employmentId!==plan.employmentId||activeYear!==plan.planYear)throw Error('This assessment does not own the plan year.');if(await isSelf(tx,plan.employmentId)||!await isEffectiveReviewer(tx,activeReviewId??plan.reviewId)&&!await isModerator(tx,activeReviewId??plan.reviewId))throw Error('Only the assigned manager may review this plan.');await requireParticipant(tx,r.row.reviewId);if(!['open','calibration'].includes(r.cycle.native.status))throw Error('This assessment period is read-only.');await assertReviewWindow(tx,r,'idp_review',false);
    if(comment!==plan.managerComment&&!await canWritePlanRemark(tx,r.row.reviewId))throw Error('Only the eligible line manager writes the overall plan feedback.');
    if(plan.status!=='shared'&&plan.status!=='closed')throw Error('The employee must share the plan first.');if(plan.status==='closed'&&comment!==plan.managerComment)throw Error('An agreed plan remark cannot change. Record a new conversation or update goal progress instead.');
    if(close&&plan.status!=='closed'&&!comment.trim())throw Error(PLAN_NEEDS_REMARK);
    await tx.update(onehrPlan).set({managerComment:comment,conversation,conversationHeldOn:heldOn===undefined?plan.conversationHeldOn:heldOn,acknowledgedAt:conversation!==plan.conversation||heldOn!==undefined&&heldOn!==plan.conversationHeldOn?null:plan.acknowledgedAt,status:close||plan.status==='closed'?'closed':'shared',revision:plan.revision+1}).where(eq(onehrPlan.id,planId));if(close)await stepSubmitted(tx,r,'idp_review',false);await audit(tx,ctx,planId,close?'plan-closed':'plan-reviewed',{reviewId:activeReviewId??plan.reviewId,previous:{comment:plan.managerComment,conversation:plan.conversation,heldOn:plan.conversationHeldOn,status:plan.status},next:{comment,conversation,heldOn:heldOn===undefined?plan.conversationHeldOn:heldOn,status:close||plan.status==='closed'?'closed':'shared'}});
}

export async function updateOnehrGoalProgress(ctx:SessionContext,planId:string,expected:number,goalId:string,status:'not_started'|'in_progress'|'done'|'dropped',progressNote='',activeReviewId?:string) {
  uuid.parse(planId);uuid.parse(goalId);z.enum(['not_started','in_progress','done','dropped']).parse(status);z.string().trim().max(2000).parse(progressNote);
  return withPerformanceTenant(ctx,async tx=>{const [plan]=await tx.select().from(onehrPlan).where(eq(onehrPlan.id,planId)).for('update');if(!plan||!await isSelf(tx,plan.employmentId))throw Error('Plan not found.');revision(plan.revision,expected);if(plan.status==='draft')throw Error('Share the plan before updating progress.');
    const r=await loadReview(tx,activeReviewId??plan.reviewId);const year=Number(r.cycle.native.periodEnd.slice(0,4))+(r.cycle.policy.kind==='year_end'?1:0);
    if(r.row.employmentId!==plan.employmentId||year!==plan.planYear||!r.cycle.policy.modules.idp||!['open','calibration'].includes(r.cycle.native.status))throw Error('Check in through an active assessment period for this plan year.');
    await requireParticipant(tx,r.row.reviewId);
    const now=new Date().toISOString();
    const goals=z.array(goalSchema).parse(plan.goals);if(!goals.some(g=>g.id===goalId))throw Error('Goal not found.');
    await tx.update(onehrPlan).set({goals:goals.map(g=>g.id===goalId?{...g,status,progressNote,progressAt:now,checkins:[...(g.checkins??[]),{status,note:progressNote,at:now}]}:g),revision:plan.revision+1}).where(eq(onehrPlan.id,planId));await audit(tx,ctx,planId,'goal-progress-updated',{goalId,reviewId:r.row.reviewId,fields:['status','progressNote']});});
}
/** Minimal own-plan facts for an explicit acknowledgement. The native permission is current self,
 * exact revision and closed plan; it deliberately does not infer approval of ratings or add a new
 * cycle/work-window decision. Caller owns Access before protected subject reads. */
async function ownOnehrPlanAcknowledgementSourceTx(tx:Tx,ctx:SessionContext,planId:string,noWait:boolean){
 uuid.parse(planId);assertModuleEnabled(ctx,'performance');
 const query=tx.select({planId:onehrPlan.id,reviewId:onehrPlan.reviewId,employmentId:onehrPlan.employmentId,planYear:onehrPlan.planYear,
  status:onehrPlan.status,planRevision:onehrPlan.revision,acknowledgedAt:onehrPlan.acknowledgedAt,conversationHeldOn:onehrPlan.conversationHeldOn,planVersion:sql<string>`${onehrPlan}.xmin::text`})
  .from(onehrPlan).where(and(eq(onehrPlan.id,planId),eq(onehrPlan.tenantId,ctx.tenantId),
   // Reviewed own-only selection must exclude a visible subordinate BEFORE taking its row lock.
   // The canonical isSelf check below still adjudicates; this predicate only narrows lock admission.
   noWait?sql<boolean>`exists(select 1 from employment e join app_user u on u.person_id=e.person_id and u.tenant_id=e.tenant_id
    where e.id=${onehrPlan.employmentId} and e.tenant_id=app.current_tenant_id() and u.id=app.current_user_id()
     and u.archived_at is null and not app.login_blocked(u.id))`:undefined));
 const [plan]=await(noWait?query.for('update',{noWait:true}):query.for('update'));if(!plan||!await isSelf(tx,plan.employmentId))throw Error('Plan not found.');return plan;
}
export async function readOwnOnehrPlanAcknowledgementSourceTx(tx:Tx,ctx:SessionContext,planId:string){return ownOnehrPlanAcknowledgementSourceTx(tx,ctx,planId,true);}
export type ReviewedOnehrPlanAcknowledgement={employmentId:string;planVersion:string};
/** Same canonical human operation. Reviewed source metadata is refusal-only. Ordinary calls retain
 * the legacy empty payload/null subject audit and void public API. The reviewed-only native event
 * carries safe revision/time metadata and own subject, enabling exact terminal reconciliation. */
export async function acknowledgeOnehrPlanTx(tx:Tx,ctx:SessionContext,planId:string,expected:number,reviewed?:ReviewedOnehrPlanAcknowledgement){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(g=>({...g}))};const id=planId,expectedRevision=expected,checked=reviewed?{...reviewed}:undefined;
 // An employee's own acknowledgement changes no configuration: shared Access. The plan row lock and its
 // revision check serialise two acknowledgements of the same plan; Access editors still exclude it.
 await lockAccessConfigurationTx(tx,ctx.tenantId);
 const plan=await ownOnehrPlanAcknowledgementSourceTx(tx,ctx,id,Boolean(checked));revision(plan.planRevision,expectedRevision);
 if(checked&&(checked.employmentId!==plan.employmentId||checked.planVersion!==plan.planVersion||plan.acknowledgedAt!==null))throw Error('This record changed. Reload before saving.');
 if(plan.status!=='closed')throw Error('A recorded career conversation is required.');
 const acknowledgedAt=new Date(),planRevision=plan.planRevision+1;
 await tx.update(onehrPlan).set({acknowledgedAt,revision:planRevision}).where(eq(onehrPlan.id,id));
 let eventId:string|null=null;
 if(checked)eventId=await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'onehr',aggregateId:id,eventType:'onehr.plan-acknowledged',actor:actorOf(ctx),subjectEmploymentId:plan.employmentId,
  payload:{version:1,planRevision,acknowledgedAt:acknowledgedAt.toISOString()}},{returnId:true});
 else await audit(tx,ctx,id,'plan-acknowledged');
 return {planId:id,employmentId:plan.employmentId,reviewId:plan.reviewId,planRevision,acknowledgedAt,eventId};
}
export async function acknowledgeOnehrPlan(ctx:SessionContext,planId:string,expected:number):Promise<void> {
 const current={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(g=>({...g}))},id=planId,expectedRevision=expected;uuid.parse(id);
 await withPerformanceTenant(current,tx=>acknowledgeOnehrPlanTx(tx,current,id,expectedRevision));
}
/** The database function holds every rule (scoped administrator, not oneself, reason, running cycle, not released) and files the audit event. */
export async function reopenAssessmentPlan(ctx:SessionContext,planId:string,expected:number,reason:string){
 uuid.parse(planId);
 return withPerformanceTenant(ctx,async tx=>{await tx.execute(sql`select app.onehr_reopen_plan(${planId}::uuid,${expected}::integer,${reason})`);});
}
/** Submitted KPI results go back to the person: their answers return to their private draft, and the approval steps start again. */
export async function reopenOnehrKpiResults(ctx:SessionContext,reviewId:string,expected:number,reason:string){
 uuid.parse(reviewId);
 return withPerformanceTenant(ctx,async tx=>{await tx.execute(sql`select app.onehr_reopen_kpi_results(${reviewId}::uuid,${expected}::integer,${reason})`);});
}
async function validateEvidenceLinks(r:Awaited<ReturnType<typeof loadReview>>,links:z.infer<typeof evidenceLinkSchema>[]){
 for(const link of links)if(link.kind==='kpi'?!r.kpis.some(k=>k.id===link.id&&!k.hrOwned):link.kind==='skill'?!r.competencies.some(c=>c.id===link.id):!(r.row.statements as Statement[]).some(s=>s.principle===link.id))throw Error('Choose an employee-owned KPI, assigned competency or leadership principle.');
}
export async function addOnehrEvidence(ctx:SessionContext,reviewId:string,raw:unknown) {
 return withPerformanceTenant(ctx,tx=>addOnehrEvidenceTx(tx,ctx,reviewId,raw));
}
export async function addOnehrEvidenceTx(tx:Tx,ctx:SessionContext,reviewId:string,raw:unknown) {
 const p=evidenceFieldsSchema.extend({state:z.enum(['draft','shared']),supersedesId:uuid.nullable(),links:evidenceLinkSchema.array().max(30)}).parse(raw);
  const r=await loadReview(tx,reviewId),self=await isSelf(tx,r.row.employmentId);
  if(!r.cycle.policy.modules.evidence)throw Error('Evidence is disabled.');
  if(!self&&!await isManager(tx,reviewId)&&!await isModerator(tx,reviewId))throw Error('Only the employee or assigned manager may add evidence.');
  await requireParticipant(tx,reviewId);
  if(!self&&p.links.length)throw Error('Only the employee may link evidence to their assessment.');
  await validateEvidenceLinks(r,p.links);
  if(p.supersedesId){const [previous]=await tx.select().from(onehrEvidence).where(eq(onehrEvidence.id,p.supersedesId));if(!previous||previous.employmentId!==r.row.employmentId||previous.authorUserId!==ctx.userId||previous.state!=='shared')throw Error('Correct only your own shared evidence.');}
  const {kind,body,occurredOn,state,supersedesId,links,...details}=p;
  const [entry]=await tx.insert(onehrEvidence).values({kind,body,occurredOn,details,state:self?state:'shared',supersedesId,links,tenantId:ctx.tenantId,reviewId,employmentId:r.row.employmentId,authorUserId:ctx.userId!}).returning();
  await audit(tx,ctx,entry.id,'evidence-added');return entry.id;
}
export async function editAssessmentEvidence(ctx:SessionContext,id:string,expected:number,raw:unknown){
 uuid.parse(id);
 return withPerformanceTenant(ctx,async tx=>{
  const [e]=await tx.select().from(onehrEvidence).where(eq(onehrEvidence.id,id)).for('update');
  if(!e||e.authorUserId!==ctx.userId)throw Error('Edit only evidence you wrote.');revision(e.revision,expected);if(e.state!=='draft')throw Error('Shared evidence cannot be edited. Add a correction instead.');
  const r=await loadReview(tx,e.reviewId);if(!r.cycle.policy.modules.evidence)throw Error('Evidence is disabled.');
  const next=patchEvidenceFields({kind:e.kind as z.infer<typeof evidenceFieldsSchema>['kind'],body:e.body,occurredOn:e.occurredOn,...evidenceDetailsSchema.parse(e.details)},raw),{kind,body,occurredOn,...details}=next;
  await tx.update(onehrEvidence).set({kind,body,occurredOn,details,revision:e.revision+1}).where(eq(onehrEvidence.id,id));await audit(tx,ctx,id,'evidence-draft-edited');
 });
}
export async function linkAssessmentEvidence(ctx:SessionContext,reviewId:string,id:string,expected:number,raw:unknown,link=true){
 uuid.parse(id);const target=evidenceLinkSchema.parse(raw);z.boolean().parse(link);
 return withPerformanceTenant(ctx,async tx=>{
  const r=await loadReview(tx,reviewId);if(!r.cycle.policy.modules.evidence||!await isSelf(tx,r.row.employmentId))throw Error('Only the employee may change their evidence links.');
  const [e]=await tx.select().from(onehrEvidence).where(eq(onehrEvidence.id,id)).for('update');if(!e||e.employmentId!==r.row.employmentId||e.state==='retracted')throw Error('Evidence not found.');revision(e.revision,expected);
  await validateEvidenceLinks(r,[target]);const previous=evidenceLinkSchema.array().parse(e.links),exists=previous.some(l=>l.kind===target.kind&&l.id===target.id);
  const links=link?exists?previous:[...previous,target]:previous.filter(l=>l.kind!==target.kind||l.id!==target.id);
  if(links.length>30)throw Error('One evidence item can link to at most 30 assessment items.');
  await tx.update(onehrEvidence).set({links,revision:e.revision+1}).where(eq(onehrEvidence.id,id));await audit(tx,ctx,id,link?'evidence-linked':'evidence-unlinked',{target,reviewId});
 });
}
export async function citeAssessmentEvidence(ctx:SessionContext,reviewId:string,id:string,expected:number,stance:z.infer<typeof evidenceCitationSchema>['stance'],decisionKind:z.infer<typeof evidenceCitationSchema>['decisionKind']){
 uuid.parse(id);const citation=evidenceCitationSchema.parse({userId:ctx.userId,stance,decisionKind,at:new Date().toISOString()});
 return withPerformanceTenant(ctx,async tx=>{
  const r=await loadReview(tx,reviewId);if(!r.cycle.policy.modules.evidence||!await isSelf(tx,r.row.employmentId)&&!await isManager(tx,reviewId)&&!await isModerator(tx,reviewId))throw Error('This evidence decision is not assigned to you.');
  const [e]=await tx.select().from(onehrEvidence).where(eq(onehrEvidence.id,id)).for('update');if(!e||e.employmentId!==r.row.employmentId||e.state!=='shared')throw Error('Cite only shared evidence.');revision(e.revision,expected);
  const previous=evidenceCitationSchema.array().parse(e.citations),found=previous.some(c=>c.userId===ctx.userId&&c.decisionKind===decisionKind);
  const citations=found?previous.map(c=>c.userId===ctx.userId&&c.decisionKind===decisionKind?citation:c):[...previous,citation];
  await tx.update(onehrEvidence).set({citations,revision:e.revision+1}).where(eq(onehrEvidence.id,id));await audit(tx,ctx,id,'evidence-cited',{reviewId,fields:['stance']});
 });
}
export async function changeOnehrEvidenceState(ctx:SessionContext,id:string,state:'shared'|'retracted') {
  uuid.parse(id);z.enum(['shared','retracted']).parse(state);return withPerformanceTenant(ctx,async tx=>{const [e]=await tx.select().from(onehrEvidence).where(eq(onehrEvidence.id,id)).for('update');if(!e||e.authorUserId!==ctx.userId)throw Error('Only the author may change this evidence.');if(state==='shared'&&e.state!=='draft'||state==='retracted'&&e.state!=='shared')throw Error('This evidence cannot change to that state.');await tx.update(onehrEvidence).set({state,revision:e.revision+1}).where(eq(onehrEvidence.id,id));await audit(tx,ctx,id,`evidence-${state}`);});
}

export async function respondOnehrEvidence(ctx:SessionContext,id:string,stance:'endorse'|'dispute',text:string,activeReviewId?:string) {
 uuid.parse(id);const response=evidenceResponseSchema.parse({userId:ctx.userId,stance,note:text,at:new Date().toISOString()});
 return withPerformanceTenant(ctx,async tx=>{
  const [e]=await tx.select().from(onehrEvidence).where(eq(onehrEvidence.id,id)).for('update');
  if(!e||e.state!=='shared'||e.authorUserId===ctx.userId)throw Error('Respond only to shared evidence from another author.');
  const context=await loadReview(tx,activeReviewId??e.reviewId);if(context.row.employmentId!==e.employmentId||!context.cycle.policy.modules.evidence||!await isSelf(tx,e.employmentId)&&!await isManager(tx,activeReviewId??e.reviewId)&&!await isModerator(tx,activeReviewId??e.reviewId))throw Error('Only the employee or assigned manager may respond.');
  const responses=evidenceResponseSchema.array().parse(e.responses);
  await tx.update(onehrEvidence).set({responses:upsertEvidenceResponse(responses,response),revision:e.revision+1}).where(eq(onehrEvidence.id,id));await audit(tx,ctx,id,'evidence-response-recorded',{fields:['stance','note']});
 });
}

/** Validate the evidence edge while the native file writer remains the only byte-store writer. */
export async function prepareAssessmentEvidenceFileTx(tx:Tx,ctx:SessionContext,reviewId:string,evidenceId:string,fileName:string,sizeBytes:number) {
 uuid.parse(evidenceId);uuid.parse(reviewId);validateEvidenceFile(fileName,sizeBytes);
 const [e]=await tx.select().from(onehrEvidence).where(eq(onehrEvidence.id,evidenceId)).for('update');
 if(!e||e.authorUserId!==ctx.userId||!(e.state==='draft'||e.state==='shared'&&e.kind==='recognition'))throw Error('Attach only to your draft or shared review recognition.');
 const [context]=await tx.select({employmentId:onehrReview.employmentId}).from(onehrReview).where(eq(onehrReview.reviewId,reviewId));
 // The author can keep proof on a historical entry; an unrelated review cannot be used as its context.
 if(reviewId!==e.reviewId&&context?.employmentId!==e.employmentId)throw Error('Evidence does not belong to this assessment.');
 await requireParticipant(tx,reviewId);
 const files=await tx.select({id:performanceAttachment.id}).from(performanceAttachment).where(and(eq(performanceAttachment.evidenceId,evidenceId),isNull(performanceAttachment.removedAt)));
 if(files.length>=evidenceFileLimit)throw Error(`That's the limit -- up to ${evidenceFileLimit} files each; remove one to add another.`);
 return {id:e.reviewId,employmentId:e.employmentId,evidenceId,auditSubject:e.state==='shared'};
}
export async function prepareAssessmentKpiFileTx(tx:Tx,ctx:SessionContext,reviewId:string,kpiId:string,fileName:string,sizeBytes:number) {
 uuid.parse(kpiId);const r=await loadReview(tx,reviewId,true);validateEvidenceFile(fileName,sizeBytes);
 if(!r.cycle.policy.modules.evidence||!await isSelf(tx,r.row.employmentId))throw Error('Attach supporting files to your own KPI.');
 if(!['open','calibration'].includes(r.cycle.native.status)||r.row.resultsSubmittedAt&&!addedKpis(r).some(k=>k.id===kpiId)||r.native.closedAt)throw Error("Your check-in is locked -- files can't be added now.");
 const kpi=r.kpis.find(k=>k.id===kpiId);if(!kpi)throw Error('Choose an employee-owned KPI.');
 if(kpi.hrOwned)throw Error('Group People fills this KPI -- no supporting file is needed.');
 const [existing]=await tx.select().from(onehrEvidence).where(and(eq(onehrEvidence.employmentId,r.row.employmentId),eq(onehrEvidence.authorUserId,ctx.userId!),eq(onehrEvidence.kind,'recognition'),eq(onehrEvidence.state,'shared'),sql`${onehrEvidence.links} @> ${JSON.stringify([{kind:'kpi',id:kpiId}])}::jsonb`)).orderBy(desc(onehrEvidence.createdAt),desc(onehrEvidence.id)).limit(1);
 let evidenceId=existing?.id;
 if(!evidenceId){const [created]=await tx.insert(onehrEvidence).values({tenantId:ctx.tenantId,employmentId:r.row.employmentId,reviewId,authorUserId:ctx.userId!,kind:'recognition',body:'',occurredOn:todayInKualaLumpur(),state:'shared',details:evidenceDetailsSchema.parse({fileOnly:true}),links:[{kind:'kpi',id:kpiId}]}).returning({id:onehrEvidence.id});evidenceId=created.id;await audit(tx,ctx,reviewId,'file-evidence-created',{evidenceId,kpiId});}
 // OneHR's card counts a KPI's files whichever entry carries them.
 if((await assessmentKpiFilesTx(tx,reviewId)).filter(f=>f.kpiId===kpiId).length>=evidenceFileLimit)throw Error(`That's the limit -- up to ${evidenceFileLimit} files each; remove one to add another.`);
 return prepareAssessmentEvidenceFileTx(tx,ctx,reviewId,evidenceId,fileName,sizeBytes);
}
async function assessmentKpiFilesTx(tx:Tx,reviewId:string) {
 const [row]=await tx.execute<{value:{id:string;tenantId:string;reviewId:string;attachmentId:string;kpiId:string;createdAt:string}[]}>(sql`select app.assessment_kpi_file_links(${reviewId}::uuid) as value`);
 return row?.value??[];
}
export async function removeAssessmentEvidenceFile(ctx:SessionContext,reviewId:string,attachmentId:string) {
 uuid.parse(attachmentId);uuid.parse(reviewId);
 return withPerformanceTenant(ctx,async tx=>{
  await tx.execute(sql`select app.assessment_file_lock_targets(${attachmentId}::uuid)`);
  const [file]=await tx.select().from(performanceAttachment).where(eq(performanceAttachment.id,attachmentId)).for('update');
  if(!file||file.uploadedByUserId!==ctx.userId||!file.evidenceId||file.removedAt)throw Error('Supporting file not found.');
  const [entry]=await tx.select().from(onehrEvidence).where(eq(onehrEvidence.id,file.evidenceId)).for('update');
  if(!entry||entry.authorUserId!==ctx.userId||!(entry.state==='draft'||entry.state==='shared'&&entry.kind==='recognition'))throw Error('Only the author may remove this supporting file.');
  const [context]=await tx.select({employmentId:onehrReview.employmentId}).from(onehrReview).where(eq(onehrReview.reviewId,reviewId));
  if(reviewId!==entry.reviewId&&context?.employmentId!==entry.employmentId)throw Error('Supporting file not found.');
  await requireParticipant(tx,reviewId);
  await tx.execute(sql`select app.assessment_file_remove(${attachmentId}::uuid)`);
  await audit(tx,ctx,entry.reviewId,'evidence-file-removed',{attachmentId,evidenceId:entry.id});
 });
}

/** The existing native attachment writer remains the owner of file storage. */
export async function onehrAttachmentSubjectTx(tx:Tx,reviewId:string) {
 const [configured]=await tx.select().from(onehrReview).where(eq(onehrReview.reviewId,reviewId));if(!configured)return null;
 const r=await loadReview(tx,reviewId);if(!r.cycle.policy.modules.evidence||!await isSelf(tx,r.row.employmentId)&&!await isManager(tx,reviewId))throw Error('Only the employee or assigned manager may attach evidence.');
 return {id:r.row.reviewId,employmentId:r.row.employmentId};
}

/** Assignment rosters stay in HR configuration; review and career screens need role definitions only. */
function reviewProfile(profile:Policy['profiles'][number]){const visible={...profile};delete visible.employmentIds;return visible;}

type ResultCard={id:string;digest:string|null;frozen:boolean;performanceReleasedAt:string|null;potentialReleasedAt:string|null;talentReleasedAt:string|null;feedbackReleasedAt:string|null;result:Pick<FrozenResult,'performance'|'potential'|'talent'|'performanceSource'|'potentialSource'|'feedback'|'anonymousFeedback'>};
/** Own-person projection returns only expressly released ratings and anonymous feedback. */
export async function getOnehrReview(ctx:SessionContext,reviewId:string) {return withPerformanceTenant(ctx,tx=>getOnehrReviewTx(tx,ctx,reviewId));}
export async function getOnehrReviewTx(tx:Tx,ctx:SessionContext,reviewId:string) {
    uuid.parse(reviewId);const [exists]=await tx.select().from(onehrReview).where(eq(onehrReview.reviewId,reviewId));if(!exists)return null;
    const r=await loadReview(tx,reviewId);const self=await isSelf(tx,r.row.employmentId);
        // One-way KPI setting: the person reads the manager's lines once they are final, not while they are being set.
        if(self&&r.cycle.policy.kpiOneWay)r.kpis=r.kpis.filter(k=>k.hrOwned||k.setting==='approved');
        const manager=!self&&await isManager(tx,reviewId),admin=!self&&await isAdmin(tx,r.row.cycleId),moderator=!self&&!manager&&await isModerator(tx,reviewId),reviewer=!self&&!manager&&await isEffectiveReviewer(tx,reviewId);if(!self&&!manager&&!admin&&!moderator&&!reviewer)throw Error('Assessment is not assigned to you.');
    if(!self)hideUnsubmittedCompetencies(r);
    // D-P1-22: PM stays with the stored reviewer and the approvers; the one-level-up reviewer sees competencies and plans.
    const pmHidden=(moderator||reviewer)&&!admin,tmHidden=moderator&&!reviewer&&!admin;
    const name={name:r.native.name};const moderators=await moderatorChoices(tx,reviewId);
    r.kpis=withoutBarred(r.kpis,await reviewChairBarred(tx,reviewId));
    const [stored]=self||admin?[]:await frozenResultsTx(tx,[reviewId],true);
    const [card]=self||admin?await tx.execute<{value:ResultCard|null}>(sql`select app.onehr_result_card(${reviewId}::uuid) as value`):[];
    const record=self||admin?card?.value:stored?{...stored,frozen:true}:null;
    // A person's own open review holds their manager's side of each part only once that part is released to them.
    const managerRated=!!r.row.managerPerformance,shown={performance:!!record?.performanceReleasedAt,potential:!!record?.potentialReleasedAt};
    if(self&&['open','calibration'].includes(r.cycle.native.status)&&!(shown.performance&&shown.potential)){
      const bands=(await ownReleasedBands(tx,ctx,[{key:r.row.cycleId,periodEnd:r.cycle.native.periodEnd,kind:r.cycle.policy.kind}])).get(r.row.cycleId);
      if(!shown.potential&&!bands?.potential)hideUnreleasedCalls(r);
      if(!shown.performance&&!bands?.performance){hideUnreleasedRatings(r);shown.performance=false;}else shown.performance=true;
    }else shown.performance=true;
    const result=record?.result as ResultCard['result']|undefined;
    // WP-E (E-1): a leader who is not a cycle administrator reads a frozen band only once it is released to
    // leaders. RLS still admits the row (the frozen-guards need it); the projection masks it.
    const leaderSees=!self&&!admin&&stored?await frozenVisibilityOneTx(tx,reviewId):null;
    const [participant]=await tx.execute<{ok:boolean}>(sql`select app.assessment_review_participates(${reviewId}::uuid) as ok`);
    const leadership=(manager||reviewer||admin)&&participant?.ok?await assessment(tx,reviewId,r.cycle.policy):null;
    const planYear=Number(r.cycle.native.periodEnd.slice(0,4))+(r.cycle.policy.kind==='year_end'?1:0);
    const storedPlans=(await tx.select().from(onehrPlan).where(and(eq(onehrPlan.employmentId,r.row.employmentId),eq(onehrPlan.planYear,planYear)))).map(p=>({...p,career:careerSchema.parse(p.career),goals:z.array(goalSchema).parse(p.goals)}));
    const [activePlanCycle]=self?await tx.select({periodEnd:reviewCycle.periodEnd,policy:onehrCycle.policy}).from(onehrReview).innerJoin(reviewCycle,eq(reviewCycle.id,onehrReview.cycleId)).innerJoin(onehrCycle,eq(onehrCycle.cycleId,onehrReview.cycleId)).where(and(eq(onehrReview.employmentId,r.row.employmentId),sql`${reviewCycle.status} in ('open','calibration')`)).orderBy(desc(reviewCycle.periodEnd),asc(onehrReview.reviewId)).limit(1):[];
    const activePlanningYear=activePlanCycle?Number(activePlanCycle.periodEnd.slice(0,4))+(policySchema.parse(activePlanCycle.policy).kind==='year_end'?1:0):null;
    const plans=self?storedPlans.map(p=>personalPlan(p,activePlanningYear)):storedPlans;
    const [careerRow]=await tx.select().from(assessmentCareerProfile).where(eq(assessmentCareerProfile.employmentId,r.row.employmentId));
    // An older plan shows its own year's answers, never those of a later plan. Another reader who sees this plan but no
    // profile is in the same place: the profile belongs to a later plan that is still private.
    const yearPlan=storedPlans[0],careerInLaterPlan=careerRow?await careerInLaterPlanTx(tx,careerRow.reviewId,reviewId):!self&&!!yearPlan;
    const careerProfile=!careerInLaterPlan?careerRow:yearPlan?{employmentId:r.row.employmentId,tenantId:ctx.tenantId,reviewId,career:yearPlan.career,managerComment:'',managerUserId:null,managerCommentAt:null,revision:careerRow?.revision??0,updatedAt:yearPlan.createdAt}:undefined;
    // The plan's status for an administrator, whatever the plan's rules let this reader load.
    const [planState]=admin?await tx.execute<{status:string}>(sql`select status from app.onehr_plan_status_for_admin(${r.row.employmentId}::uuid) where plan_year=${planYear}`):[];
    const feedbackReport=result&&(!self||record!.feedbackReleasedAt)?result.feedback:[];
    const choices=manager||admin?await tx.select({id:onehrEmployment.id,name:onehrLabel.labelOrPerson(person.fullName,onehrEmployment.id),code:onehrEmployment.employeeCode}).from(onehrEmployment).leftJoin(person,eq(person.id,onehrEmployment.personId)).where(and(sql`not exists(select 1 from app.onehr_employment sub where sub.id=${r.row.employmentId}::uuid and sub.person_id=${onehrEmployment.personId})`,sql`(${onehrEmployment.terminatedOn} is null or ${onehrEmployment.terminatedOn}>${todayInKualaLumpur()}::date)`,sql`(${person.id} is not null or ${onehrLabel.visible(onehrEmployment.id)})`)):[];
    const evidence=r.cycle.policy.modules.evidence?await tx.select().from(onehrEvidence).where(and(eq(onehrEvidence.employmentId,r.row.employmentId),sql`${onehrEvidence.state}<>'retracted'`)).orderBy(desc(onehrEvidence.occurredOn),desc(onehrEvidence.id)):[];
    const [evidencePeople]=evidence.length?await tx.execute<{names:Record<string,string>}>(sql`select app.assessment_evidence_people(array[${sql.join(evidence.map(e=>sql`${e.id}::uuid`),sql`, `)}]::uuid[]) as names`):[];
    const attachmentLinks=await assessmentKpiFilesTx(tx,reviewId);
    const attachments=r.cycle.policy.modules.evidence?await tx.select({id:performanceAttachment.id,fileName:performanceAttachment.fileName,sizeBytes:performanceAttachment.sizeBytes,evidenceId:performanceAttachment.evidenceId,canRemove:sql<boolean>`app.assessment_file_removable(${performanceAttachment.id})`}).from(performanceAttachment).where(and(isNull(performanceAttachment.removedAt),sql`(${performanceAttachment.reviewId}=${reviewId}::uuid ${attachmentLinks.length?sql`or ${inArray(performanceAttachment.id,attachmentLinks.map(l=>l.attachmentId))}`:sql``} or ${performanceAttachment.evidenceId} in (select id from performance_onehr_evidence where employment_id=${r.row.employmentId}::uuid))`)).orderBy(asc(performanceAttachment.createdAt),asc(performanceAttachment.id)):[];
    const members=panelMembers(tx,[reviewId]);
    const peers=admin?await tx.select({requestId:members.requestId,employmentId:members.peerEmploymentId,name:peerFeedbackRequest.peerName,relationship:members.relationship,submittedAt:members.submittedAt,archivedAt:members.archivedAt,resetAt:members.resetAt,archiveReason:members.archiveReason}).from(members).innerJoin(peerFeedbackRequest,eq(peerFeedbackRequest.id,members.requestId)).orderBy(asc(peerFeedbackRequest.peerName),asc(members.requestId)):manager?await managerPanelPeers(tx,reviewId):[];
    const aiState=await assessmentAiStateTx(tx,ctx),aiEnabled=(self||manager||moderator||reviewer)&&aiState.moduleHeld&&aiState.providerConfigured,aiFeatures=aiState.features;
    const drafts=await tx.select().from(assessmentDraft).where(and(eq(assessmentDraft.reviewId,reviewId),eq(assessmentDraft.actorUserId,ctx.userId!)));
    const [ownReviewer]=await tx.select({remark:assessmentReviewerRemark.remark}).from(assessmentReviewerRemark).where(and(eq(assessmentReviewerRemark.reviewId,reviewId),eq(assessmentReviewerRemark.actorUserId,ctx.userId!)));
    const ownReviewerRemark=ownReviewer?.remark??'',reviewerRemarks=shown.performance?await lockedReviewerRemarksTx(tx,reviewId):[];
    const kpiLibrary=(r.cycle.policy.kpiOneWay?manager&&!settingDone(r.kpis):self&&!r.kpis.some(k=>['proposed','approved'].includes(k.setting)))?await availableKpiLibraryTx(tx,r):[];
    const profile=r.cycle.policy.profiles.find(p=>p.id===r.row.profileId)??null;
    const ownDraft=self?drafts.find(d=>d.kind==='competency_self'):null;
    const ownAnswers=ownDraft?assessmentDraftSchema.parse(ownDraft.payload):null;
    const careerGraph=self||manager||reviewer||admin?await careerArchitectureTx(tx,r,careerSchema.parse(careerProfile?.career??{aspiration:'',mobility:null,mobilityNote:'',targetProfileId:null}),self,ownAnswers):{routes:[],directions:[],targetGap:null};
    const developmentQuota=self&&r.cycle.policy.modules.idp&&aiFeatures.idp?await assessmentAiQuotaTx(tx,ctx,`idp_goals:${r.cycle.native.id}`):null;
    const careerDraftQuota=self&&r.cycle.policy.modules.idp&&aiFeatures.idp?await assessmentAiQuotaTx(tx,ctx,`career_draft:${r.cycle.native.id}`):null;
    const visiblePolicy={...await openedPolicy(tx,ctx,r.row.cycleId,r.cycle.policy,self?['pm_results','tc_self','idp_self']:['pm_approve','tc_approve','idp_review'],self?[r.row.employmentId]:r.native.ownEmploymentIds,r.row.employmentId),profiles:r.cycle.policy.profiles.map(reviewProfile)};
    // The line manager's own open steps on this report whose date has passed for others: the part and the two times, never the reason.
    const managerOpen:Record<string,{until:string;closedAt:string}>={};
    if(manager){const openings=await loadOpenings(tx,ctx,r.row.cycleId,r.native.ownEmploymentIds);
      for(const cell of ['pm_approve','tc_approve','idp_review'] as const){const closedAt=r.cycle.policy.windows?.[cell]?.closesAt;if(!closedAt||Date.now()<Date.parse(closedAt))continue;
        for(const own of r.native.ownEmploymentIds){const o=openings.get(own,cell,r.row.employmentId),until=o.reopenUntil??o.latePassUntil;if(until&&(!managerOpen[cell]||Date.parse(until)>Date.parse(managerOpen[cell].until)))managerOpen[cell]={until,closedAt};}}}
    return {managerOpen,developmentQuota,careerDraftQuota,participating:!!participant?.ok,careerInLaterPlan,careerProfile:careerProfile?{...careerProfile,career:careerSchema.parse(careerProfile.career)}:null,careerRoutes:careerGraph.routes.map(route=>({...route,profile:reviewProfile(route.profile)})),careerDirections:careerGraph.directions.map(reviewProfile),careerTargetGap:careerGraph.targetGap?{...careerGraph.targetGap,profile:reviewProfile(careerGraph.targetGap.profile)}:null,profile:profile?reviewProfile(profile):null,profileMatch:r.row.profileMatch,companyId:r.row.companyId,kpiLibrary,ownReviewerRemark,reviewerRemarks,drafts:drafts.map(d=>{const payload=assessmentDraftSchema.parse(d.payload);return {...d,payload:payload.kind==='moderation'?{...payload,remark:ownReviewerRemark}:payload};}),attachmentLinks,managerRated:!pmHidden&&managerRated,calculatedPerformance:pmHidden||!shown.performance?null:scorecard(r.kpis,r.cycle.policy,r.row.companyId,true).band,selfRemark:pmHidden?'':r.row.selfRemark,competencySelfSections:tmHidden?{}:r.row.competencySelfSections,competencyManagerSections:tmHidden?{}:r.row.competencyManagerSections,competencySelfRemark:tmHidden?'':r.row.competencySelfRemark,competencyManagerRemark:tmHidden?'':r.row.competencyManagerRemark,aiEnabled,aiFeatures,viewerUserId:ctx.userId,reviewId,name:name?.name??'',cycle:{id:r.cycle.native.id,name:r.cycle.native.name,status:r.cycle.native.status},policy:pmHidden?{...visiblePolicy,modules:{pm:moderator,tm:reviewer&&visiblePolicy.modules.tm,idp:visiblePolicy.modules.idp,evidence:false}}:visiblePolicy,grade:r.row.grade,revision:r.row.revision,self,manager,planReviewer:manager||moderator||reviewer,planLocked:self&&ownPlanLocked(r.cycle.policy,{kpis:r.kpis,competenciesAssigned:r.competencies.length>0,competencyStatus:r.row.competencyStatus,resultsSubmitted:!!r.row.resultsSubmittedAt,managerPerformance:managerRated?'rated':null}),planRemarkWriter:await canWritePlanRemark(tx,reviewId),admin,moderator,reviewer,moderators:self||manager||admin?moderators.map(({id,name})=>({id,name})):[],mechanism:r.cycle.policy.bBands.some(b=>b.companyId===r.row.companyId)?'B' as const:'A' as const,reviewerEmploymentId:r.native.reviewerEmploymentId,assignedKpiIds:r.kpis.filter(k=>!k.hrOwned&&kpiApprovers(k).some(id=>r.native.ownEmploymentIds.includes(id))).map(k=>k.id),canApproveSettingIds:r.kpis.filter(k=>{const next=pendingSettingApprover(k);return next&&r.native.ownEmploymentIds.includes(next)&&moderators.some(m=>m.id===next);}).map(k=>k.id),canModerateIds:r.kpis.filter(k=>{const next=pendingKpiApprover(k);return next&&r.native.ownEmploymentIds.includes(next)&&moderators.some(m=>m.id===next);}).map(k=>k.id),
      kpis:pmHidden?r.kpis.filter(k=>kpiApprovers(k).some(id=>r.native.ownEmploymentIds.includes(id))):r.kpis,competencies:tmHidden?[]:r.competencies,competencyStatus:r.row.competencyStatus,resultsSubmitted:!!r.row.resultsSubmittedAt,managerPerformance:pmHidden?null:r.row.managerPerformance,managerScore:pmHidden||r.row.managerScore==null?null:Number(r.row.managerScore),managerRemark:pmHidden?'':reviewerRemarks.find(n=>n.role==='Line manager')?.remark??'',
      potential:leadership?.potential.band??null,potentialHeld:!!leadership&&noBand(leadership),finalized:!!record?.frozen||!!r.native.closedAt||r.cycle.native.status==='closed'||!participant?.ok,competencyFinalized:!!r.native.closedAt||r.cycle.native.status==='closed'||!participant?.ok||!!record?.frozen&&await finalizedFor(tx,reviewId,true),result:result?{id:record!.id,digest:record!.digest,interim:!record!.frozen,performance:self?(record!.performanceReleasedAt?result.performance:null):leaderSees&&!leaderSees.performance?null:result.performance,potential:self?(record!.potentialReleasedAt?result.potential:null):leaderSees&&!leaderSees.potential?null:result.potential,talent:self?(record!.talentReleasedAt?result.talent:null):leaderSees&&!leaderSees.talent?null:result.talent,performanceReleased:!!record!.performanceReleasedAt,potentialReleased:!!record!.potentialReleasedAt,talentReleased:!!record!.talentReleasedAt,feedbackReleased:!!record!.feedbackReleasedAt}:null,reportBelow:admin?await reportReleaseBelowTx(tx,r.row,r.cycle.policy):null,plans,planStatus:planState?.status??plans[0]?.status??null,planYear,feedbackReport,anonymousFeedback:result&&record!.feedbackReleasedAt?feedbackFor(result.anonymousFeedback,self):null,evidence:evidence.map(e=>({...e,authorName:evidencePeople?.names[e.authorUserId]??'',files:attachments.filter(a=>a.evidenceId===e.id),details:evidenceDetailsSchema.parse(e.details),links:evidenceLinkSchema.array().parse(e.links),citations:evidenceCitationSchema.array().parse(e.citations).map(c=>({...c,name:evidencePeople?.names[c.userId]??''})),responses:standingResponses(evidenceResponseSchema.array().parse(e.responses)).map(c=>({...c,name:evidencePeople?.names[c.userId]??''}))})),attachments,peers,choices};
}
export async function getOnehrCycle(ctx:SessionContext,cycleId:string) {
  return withPerformanceTenant(ctx,async tx=>{uuid.parse(cycleId);const [config]=await tx.select().from(onehrCycle).where(eq(onehrCycle.cycleId,cycleId));if(!config)return null;await requireAdmin(tx,cycleId);const cycle=await loadCycle(tx,cycleId);
    const reviews=await tx.select({reviewId:onehrReview.reviewId,employmentId:onehrReview.employmentId,revision:onehrReview.revision,kpis:onehrReview.kpis,grade:onehrReview.grade,name:onehrLabel.labelOrPerson(person.fullName,onehrEmployment.id),managerPerformance:onehrReview.managerPerformance,frozenId:sql<string|null>`case when ${performanceReview.closedAt} is not null then ${performanceReview.id} end`}).from(onehrReview).innerJoin(onehrEmployment,eq(onehrEmployment.id,onehrReview.employmentId)).leftJoin(person,eq(person.id,onehrEmployment.personId)).innerJoin(performanceReview,eq(performanceReview.id,onehrReview.reviewId)).where(and(eq(onehrReview.cycleId,cycleId),sql`(${person.id} is not null or ${onehrLabel.visible(onehrEmployment.id)})`));
    const users=await tx.select({id:appUser.id,name:sql<string|null>`coalesce(${person.fullName},${onehrLabel.fullNameForPerson(appUser.personId)})`,email:person.primaryEmail}).from(appUser).leftJoin(person,eq(person.id,appUser.personId)).where(and(isNull(appUser.archivedAt),sql`not app.login_blocked(${appUser.id})`));
    const companies=await tx.select({id:company.id,name:company.legalName,profitEligible:cycle.native.companyId?sql<boolean>`(${company.id}=${cycle.native.companyId}::uuid or app.is_company_descendant(${company.id},${cycle.native.companyId}::uuid) or app.is_company_descendant(${cycle.native.companyId}::uuid,${company.id}))`:sql<boolean>`true`}).from(company).where(sql`app.onehr_admin(${company.id})`);
    return {profitAchievements:await profitAchievementsTx(tx,cycleId),cycle:cycle.native,policy:cycle.policy,revision:config.revision,participants:await assessmentParticipantsTx(tx,cycleId),minJobGrade:config.minJobGrade,maySetMinJobGrade:await maySetMinJobGradeTx(tx),kpiNames:[...new Set(reviews.flatMap(r=>kpiSchema.array().parse(r.kpis).map(k=>k.title)))].sort(),reviews:reviews.map(({kpis,...r})=>r),users,companies,sessions:await tx.select().from(onehrCalibration).where(eq(onehrCalibration.cycleId,cycleId))};});
}
/** Minimal OWN work metadata in the caller's actual transaction. No full review/result/panel,
 * KPI answers, names, ratings, remarks, plan goals or private publication content is retrieved.
 * The configured OneHR-cycle predicate is the canonical standard/OneHR distinction used by
 * assertStandardCycleTx; a shared performance_review header is not a second standard review.
 */
export type OwnPerformanceWorkStatus=Readonly<{framework:'standard'|'onehr';artifact:'review'|'plan';reviewId:string;planId:string|null;
 cycleName:string;periodEnd:string;status:string;released:boolean|null}>;
/** Choice metadata ONLY, never source preparations or list-row locks. Eligibility mirrors the
 * two distinct native acknowledgement owners; no ratings, notes, KPI/plan narratives are selected. */
export async function ownPerformanceAcknowledgementChoicesTx(tx:Tx,supplied:SessionContext,limit=25){
 const ctx={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};if(!Number.isInteger(limit)||limit<1||limit>25)throw Error('Performance choices unavailable.');
 await assertAiPrincipalTx(tx,ctx);assertModuleEnabled({...ctx,entitlements:await resolveEntitlementsTx(tx,ctx.tenantId)},'performance');if(!ctx.personId)return {items:[],truncated:false};
 const own=and(eq(employment.tenantId,ctx.tenantId),eq(employment.personId,ctx.personId),sql`app.is_self_person(${employment.personId})`);
 const reviews=await tx.select({sourceId:performanceReview.id,employmentId:performanceReview.employmentId,cycleName:reviewCycle.name,periodStart:reviewCycle.periodStart,periodEnd:reviewCycle.periodEnd})
  .from(performanceReview).innerJoin(reviewCycle,and(eq(reviewCycle.id,performanceReview.cycleId),eq(reviewCycle.tenantId,performanceReview.tenantId))).innerJoin(employment,and(eq(employment.id,performanceReview.employmentId),eq(employment.tenantId,performanceReview.tenantId)))
  .where(and(own,eq(performanceReview.tenantId,ctx.tenantId),eq(performanceReview.status,'submitted'),sql`${reviewCycle.releasedAt} is not null`,sql`not exists(select 1 from performance_onehr_cycle configured where configured.cycle_id=${performanceReview.cycleId} and configured.tenant_id=${performanceReview.tenantId})`))
  .orderBy(desc(reviewCycle.periodEnd),asc(performanceReview.id)).limit(limit+1);
 const plans=await tx.select({sourceId:onehrPlan.id,employmentId:onehrPlan.employmentId,reviewId:onehrPlan.reviewId,planYear:onehrPlan.planYear,conversationHeldOn:onehrPlan.conversationHeldOn})
  .from(onehrPlan).innerJoin(employment,and(eq(employment.id,onehrPlan.employmentId),eq(employment.tenantId,onehrPlan.tenantId)))
  .where(and(own,eq(onehrPlan.tenantId,ctx.tenantId),eq(onehrPlan.status,'closed'),isNull(onehrPlan.acknowledgedAt)))
  .orderBy(desc(onehrPlan.planYear),asc(onehrPlan.id)).limit(limit+1);
 const items=[...reviews.map(row=>({action:'performance.review.acknowledge' as const,...row})),...plans.map(row=>({action:'performance.onehr.plan.acknowledge' as const,...row}))];
 // Stable interleaving prevents one engine being silently omitted whenever the other fills its list.
 const ordered:typeof items=[];for(let n=0;n<Math.max(reviews.length,plans.length);n++){if(reviews[n])ordered.push({action:'performance.review.acknowledge',...reviews[n]});if(plans[n])ordered.push({action:'performance.onehr.plan.acknowledge',...plans[n]});}
 return {items:ordered.slice(0,limit),truncated:items.length>limit};
}

export async function ownPerformanceWorkStatusesTx(tx:Tx,supplied:SessionContext,limit=25):Promise<{rows:OwnPerformanceWorkStatus[];truncated:boolean}>{
 const ctx={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
 if(!Number.isInteger(limit)||limit<1||limit>25)throw Error('Performance work is unavailable.');
 await assertAiPrincipalTx(tx,ctx);assertModuleEnabled({...ctx,entitlements:await resolveEntitlementsTx(tx,ctx.tenantId)},'performance');
 if(!ctx.personId)return {rows:[],truncated:false};
 const own=and(eq(employment.tenantId,ctx.tenantId),eq(employment.personId,ctx.personId),sql`app.is_self_person(${employment.personId})`);
 const standard=await tx.select({reviewId:performanceReview.id,cycleName:reviewCycle.name,periodEnd:reviewCycle.periodEnd,status:performanceReview.status,released:sql<boolean>`${reviewCycle.releasedAt} is not null`})
  .from(performanceReview).innerJoin(reviewCycle,and(eq(reviewCycle.id,performanceReview.cycleId),eq(reviewCycle.tenantId,performanceReview.tenantId)))
  .innerJoin(employment,and(eq(employment.id,performanceReview.employmentId),eq(employment.tenantId,performanceReview.tenantId)))
  .where(and(own,eq(performanceReview.tenantId,ctx.tenantId),sql`not exists(select 1 from performance_onehr_cycle configured where configured.cycle_id=${performanceReview.cycleId} and configured.tenant_id=${performanceReview.tenantId})`))
  .orderBy(desc(reviewCycle.periodEnd),asc(performanceReview.id)).limit(limit+1);
 const visibleModern=and(own,eq(onehrReview.tenantId,ctx.tenantId),sql`app.onehr_review_header(${onehrReview.reviewId}) is not null`,sql`(app.assessment_review_participates(${onehrReview.reviewId}) or ${reviewCycle.status}='closed')`);
 const modern=await tx.select({reviewId:onehrReview.reviewId,cycleName:reviewCycle.name,periodEnd:reviewCycle.periodEnd,status:reviewCycle.status})
  .from(onehrReview).innerJoin(reviewCycle,and(eq(reviewCycle.id,onehrReview.cycleId),eq(reviewCycle.tenantId,onehrReview.tenantId)))
  .innerJoin(employment,and(eq(employment.id,onehrReview.employmentId),eq(employment.tenantId,onehrReview.tenantId))).where(visibleModern)
  .orderBy(desc(reviewCycle.periodEnd),asc(onehrReview.reviewId)).limit(limit+1);
 // Own draft-plan metadata is already permitted by onehr_plan_access; no unpublished contents are
 // selected. Link through the actual source review, retaining its current canonical visibility.
 const plans=await tx.select({planId:onehrPlan.id,reviewId:onehrReview.reviewId,cycleName:reviewCycle.name,periodEnd:reviewCycle.periodEnd,status:onehrPlan.status})
  .from(onehrPlan).innerJoin(onehrReview,and(eq(onehrReview.reviewId,onehrPlan.reviewId),eq(onehrReview.tenantId,onehrPlan.tenantId),eq(onehrReview.employmentId,onehrPlan.employmentId)))
  .innerJoin(reviewCycle,and(eq(reviewCycle.id,onehrReview.cycleId),eq(reviewCycle.tenantId,onehrReview.tenantId)))
  .innerJoin(employment,and(eq(employment.id,onehrPlan.employmentId),eq(employment.tenantId,onehrPlan.tenantId))).where(visibleModern)
  .orderBy(desc(reviewCycle.periodEnd),asc(onehrPlan.id)).limit(limit+1);
 const rows:OwnPerformanceWorkStatus[]=[...standard.map(row=>({...row,framework:'standard' as const,artifact:'review' as const,planId:null})),
  ...modern.map(row=>({...row,framework:'onehr' as const,artifact:'review' as const,planId:null,released:null})),
  ...plans.map(row=>({...row,framework:'onehr' as const,artifact:'plan' as const,released:null}))];
 rows.sort((a,b)=>b.periodEnd.localeCompare(a.periodEnd)||a.framework.localeCompare(b.framework)||a.artifact.localeCompare(b.artifact)||(a.planId??a.reviewId).localeCompare(b.planId??b.reviewId));
 return {rows:rows.slice(0,limit),truncated:rows.length>limit};
}

export async function onehrAssignments(ctx:SessionContext) {
  return withPerformanceTenant(ctx,async tx=>({reviews:await tx.select({id:onehrReview.reviewId,cycle:reviewCycle.name,cycleStatus:reviewCycle.status,periodEnd:reviewCycle.periodEnd,name:sql<string>`app.onehr_review_header(${onehrReview.reviewId})->>'name'`}).from(onehrReview).innerJoin(reviewCycle,eq(reviewCycle.id,onehrReview.cycleId)).where(sql`(app.assessment_review_participates(${onehrReview.reviewId}) or ${reviewCycle.status}='closed') and (app.onehr_manager(${onehrReview.reviewId}) or app.onehr_effective_reviewer(${onehrReview.reviewId}) or app.onehr_moderator(${onehrReview.reviewId}) or exists(select 1 from employment e where e.id=${onehrReview.employmentId} and app.is_self_person(e.person_id)))`).orderBy(desc(reviewCycle.periodEnd)),sessions:await tx.select({id:onehrCalibration.id,name:onehrCalibration.name,lockedAt:onehrCalibration.lockedAt}).from(onehrCalibration).orderBy(desc(onehrCalibration.createdAt)),feedback:await tx.select({id:onehrPanel.requestId,subject:peerFeedbackRequest.subjectName}).from(onehrPanel).innerJoin(peerFeedbackRequest,eq(peerFeedbackRequest.id,onehrPanel.requestId)).where(and(isNull(onehrPanel.submittedAt),isNull(onehrPanel.archivedAt),sql`app.onehr_feedback_card(${onehrPanel.requestId})->>'closed'='false'`,sql`exists(select 1 from employment e where e.id=${onehrPanel.peerEmploymentId} and app.is_self_person(e.person_id))`))}));
}
function pendingOnehrFeedbackWhere(ctx:SessionContext){
 return and(eq(peerFeedbackRequest.tenantId,ctx.tenantId),eq(peerFeedbackRequest.status,'pending'),isNull(onehrPanel.submittedAt),isNull(onehrPanel.archivedAt),
    sql`app.onehr_feedback_card(${onehrPanel.requestId})->>'closed'='false'`,
    sql`EXISTS (SELECT 1 FROM public.employment peer WHERE peer.id=${onehrPanel.peerEmploymentId}
      AND peer.tenant_id=${peerFeedbackRequest.tenantId} AND app.is_self_person(peer.person_id))`);
}
/** pendingOnehrFeedbackTaskMetadata in the one-statement Home task read (core/account-task-bundle.ts): the owner's rows in
 * its order, each with the review cycle (status and configured policy) loadCycle would read for its cycle id, under the
 * same RLS. pendingOnehrFeedbackTasksFromBundle runs the owner's cycle and window checks on them. */
export function pendingOnehrFeedbackTaskBundleSql(ctx:SessionContext){
 return sql`(select coalesce(jsonb_agg(jsonb_build_object('id',feedback_row.id,'subjectName',feedback_row.subject_name,'sourceUpdatedAt',feedback_row.source_updated_at,
   'cycleId',feedback_row.cycle_id,'cycles',(select coalesce(jsonb_agg(jsonb_build_object('status',${reviewCycle.status},'policy',${onehrCycle.policy})),'[]'::jsonb)
     from ${reviewCycle} inner join ${onehrCycle} on ${eq(onehrCycle.cycleId,reviewCycle.id)}
     where ${reviewCycle.id}=case when feedback_row.cycle_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then feedback_row.cycle_id::uuid end))
   order by feedback_row.source_updated_at desc,feedback_row.id),'[]'::jsonb)
  from (select ${onehrPanel.requestId} as id,${peerFeedbackRequest.subjectName} as subject_name,${peerFeedbackRequest.createdAt} as source_updated_at,
    app.onehr_feedback_card(${onehrPanel.requestId})->>'cycleId' as cycle_id
   from ${onehrPanel} inner join ${peerFeedbackRequest} on ${eq(peerFeedbackRequest.id,onehrPanel.requestId)} where ${pendingOnehrFeedbackWhere(ctx)}) feedback_row)`;
}
/** The owner's loop over the bundled rows: loadCycle's id parse, single cycle and policy parse, then its status and window
 * checks. Anything loadCycle would throw throws here too, and the owner then reads (and throws) itself. */
export function pendingOnehrFeedbackTasksFromBundle(value:unknown):AssignedPersonalTaskMetadata[]{
 const rows=value as {id:string;subjectName:string;sourceUpdatedAt:string;cycleId:string;cycles:{status:string;policy:unknown}[]}[];
 const cycles=new Map<string,{status:string;policy:z.infer<typeof policySchema>}>(),result:AssignedPersonalTaskMetadata[]=[];
 for(const row of rows){
  let cycle=cycles.get(row.cycleId);
  if(!cycle){
   uuid.parse(row.cycleId);
   if(row.cycles.length!==1)throw Error('Performance review cycle not found.');
   cycle={status:row.cycles[0].status,policy:policySchema.parse(row.cycles[0].policy)};cycles.set(row.cycleId,cycle);
  }
  if(!['open','calibration'].includes(cycle.status)||!assessmentWorkWindowOpen(cycle.policy,'f360'))continue;
  result.push({id:row.id,kind:'feedback',subjectName:row.subjectName,sourceUpdatedAt:new Date(row.sourceUpdatedAt),linkPath:`/performance/assessment/feedback/${row.id}`});
 }
 return result;
}
/** Form assignment metadata, repeating the canonical feedback owner's current window and frozen
 * recipient gates. No feedback answers, remarks, draft or assessment ratings enter this projection. */
export function pendingOnehrFeedbackTaskMetadata(ctx:SessionContext):Promise<AssignedPersonalTaskMetadata[]>{
 return withPerformanceTenant(ctx,async tx=>{
  await assertAssignedWorkPrincipalTx(tx,ctx);
  const rows=await tx.select({id:onehrPanel.requestId,subjectName:peerFeedbackRequest.subjectName,
   sourceUpdatedAt:peerFeedbackRequest.createdAt,cycleId:sql<string>`app.onehr_feedback_card(${onehrPanel.requestId})->>'cycleId'`})
   .from(onehrPanel).innerJoin(peerFeedbackRequest,eq(peerFeedbackRequest.id,onehrPanel.requestId))
   .where(pendingOnehrFeedbackWhere(ctx))
   .orderBy(desc(peerFeedbackRequest.createdAt),onehrPanel.requestId);
  const cycles=new Map<string,Awaited<ReturnType<typeof loadCycle>>>(),result:AssignedPersonalTaskMetadata[]=[];
  for(const row of rows){
   let cycle=cycles.get(row.cycleId);
   if(!cycle){cycle=await loadCycle(tx,row.cycleId);cycles.set(row.cycleId,cycle);}
   if(!['open','calibration'].includes(cycle.native.status)||!assessmentWorkWindowOpen(cycle.policy,'f360'))continue;
   result.push({id:row.id,kind:'feedback',subjectName:row.subjectName,sourceUpdatedAt:row.sourceUpdatedAt,linkPath:`/performance/assessment/feedback/${row.id}`});
  }
  return result;
 });
}
/** Rewards consumes this immutable projection under its own transaction and company authorization. */
export async function onehrRewardResultTx(tx:Tx,employmentId:string,year:number,rewardUnitId:string) {
  const [r]=await tx.execute<{value:{id:string;reviewId:string;cycleId:string;digest:string;frozenAt:string;performance:PMBand|null;potential:PotentialBand|null;talent:FrozenResult['talent'];pip:boolean;promotion:boolean;specialReward:boolean;policyDigest:string;confirmedGrade?:string;confirmedTitle?:string;pipReason?:string;promotionReason?:string;specialRewardReason?:string}|null}>(sql`select app.reward_onehr_source(${rewardUnitId}::uuid,${employmentId}::uuid,${year}) as value`);
  return r?.value??null;
}

/** onehrRewardResultTx for every listed employment of one review in one statement: the same native projection per
 * employment, keyed by employment id (Rewards review creation, staging 11 November 2026). */
export async function onehrRewardResultsTx(tx:Tx,employmentIds:readonly string[],year:number,rewardUnitId:string) {
  const out=new Map<string,{id:string;reviewId:string;cycleId:string;digest:string;frozenAt:string;performance:PMBand|null;potential:PotentialBand|null;talent:FrozenResult['talent'];pip:boolean;promotion:boolean;specialReward:boolean;policyDigest:string;confirmedGrade?:string;confirmedTitle?:string;pipReason?:string;promotionReason?:string;specialRewardReason?:string}|null>();
  if(!employmentIds.length)return out;
  const rows=await tx.execute<{employment_id:string;value:{id:string;reviewId:string;cycleId:string;digest:string;frozenAt:string;performance:PMBand|null;potential:PotentialBand|null;talent:FrozenResult['talent'];pip:boolean;promotion:boolean;specialReward:boolean;policyDigest:string;confirmedGrade?:string;confirmedTitle?:string;pipReason?:string;promotionReason?:string;specialRewardReason?:string}|null}>(sql`select x.employment_id::text as employment_id,
    app.reward_onehr_source(${rewardUnitId}::uuid,x.employment_id,${year}) as value
    from unnest(${`{${employmentIds.join(',')}}`}::uuid[]) as x(employment_id)`);
  for(const row of rows)out.set(row.employment_id,row.value??null);
  return out;
}

export async function reassignOnehrReviewer(ctx:SessionContext,reviewId:string,expected:number,reviewerEmploymentId:string) {
 uuid.parse(reviewerEmploymentId);
 return withPerformanceTenant(ctx,async tx=>{
  const r=await loadReview(tx,reviewId,true);await requireAdmin(tx,r.row.cycleId);revision(r.row.revision,expected);
  if(r.row.managerPerformance||r.kpis.some(k=>k.locked||k.settingApprovals?.length||k.approvalChain?.some(step=>step.at))||r.row.competencyStatus==='reviewed')throw Error('Reassignment is closed after manager assessment begins.');
  const [reviewer]=await tx.select({personId:onehrEmployment.personId,terminatedOn:onehrEmployment.terminatedOn}).from(onehrEmployment).where(eq(onehrEmployment.id,reviewerEmploymentId));
  const [subject]=await tx.select({personId:onehrEmployment.personId}).from(onehrEmployment).where(eq(onehrEmployment.id,r.row.employmentId));
  const [nativeScope]=await tx.execute<{ok:boolean}>(sql`select app.is_admin_report_of(${r.row.employmentId}::uuid,${reviewerEmploymentId}::uuid) or app.heads_department_of(${r.row.employmentId}::uuid,${reviewerEmploymentId}::uuid) as ok`);
  if(!reviewer||!subject||reviewer.personId===subject.personId||!nativeScope?.ok||reviewer.terminatedOn&&reviewer.terminatedOn<=todayInKualaLumpur())throw Error('Choose an active reviewer other than the subject.');
  const [frozen]=await tx.select({id:onehrResult.id}).from(onehrResult).where(eq(onehrResult.reviewId,reviewId));if(frozen||r.native.closedAt||r.cycle.native.status==='closed')throw Error('Assessment is finalized.');
  // ADR-0142: the reviewer lives on the kernel review, an HR write; refuse instead of a silent zero-row update.
  await requireKernelReviewWriter(tx,r.row.companyId,'Only an HR administrator can reassign the reviewer.');
  const moved=await tx.update(performanceReview).set({reviewerEmploymentId}).where(eq(performanceReview.id,reviewId)).returning({id:performanceReview.id});
  if(!moved.length)throw Error('Only an HR administrator can reassign the reviewer.');
  const seat=await chairState(tx),old=r.native.reviewerEmploymentId;
  // With no reviewer before, the new one takes the lines that name nobody.
  const kpis=old?followModerators(seat,r.row.employmentId,old,reviewerEmploymentId,r.kpis):withoutBarred(r.kpis.map(k=>({...k,moderatorEmploymentId:k.moderatorEmploymentId??reviewerEmploymentId})),chairBarred(seat,r.row.employmentId,reviewerEmploymentId));
  await touchReview(tx,reviewId,{kpis});await audit(tx,ctx,reviewId,'reviewer-reassigned',{reviewerEmploymentId});
 });
}

export type LineStayReason='other-reviewer'|'assessment-started'|'finalised';
export interface LineReviewFollow { moves:string[]; stays:{cycle:string;why:LineStayReason}[] }
/**
 * The open assessments that follow a line manager change (part of OneHR `_line_changed`): the assigned reviewer, and the
 * KPI moderator and approval steps that named the old manager, pass to the new one. Submitted and finalised work stays
 * with whoever did it. The preview and the write call this one decision; `dryRun` writes nothing.
 */
export async function followLineManagerReviewsTx(tx:Tx,ctx:SessionContext,change:{employmentId:string;from:string|null;to:string},dryRun:boolean):Promise<LineReviewFollow> {
 const out:LineReviewFollow={moves:[],stays:[]};
 const ids=await tx.select({reviewId:onehrReview.reviewId}).from(onehrReview).where(eq(onehrReview.employmentId,change.employmentId)).orderBy(asc(onehrReview.reviewId));
 for(const {reviewId} of ids){
  const r=await loadReview(tx,reviewId,!dryRun);
  if(r.native.closedAt||r.cycle.native.status==='closed')continue;
  const old=r.native.reviewerEmploymentId,cycle=r.cycle.native.name;
  if(old!==change.from){out.stays.push({cycle,why:'other-reviewer'});continue;}
  const [frozen]=await tx.select({id:onehrResult.id}).from(onehrResult).where(eq(onehrResult.reviewId,reviewId));
  if(frozen){out.stays.push({cycle,why:'finalised'});continue;}
  if(r.row.managerPerformance||r.kpis.some(k=>k.locked||k.settingApprovals?.length||k.approvalChain?.some(step=>step.at))||r.row.competencyStatus==='reviewed'){out.stays.push({cycle,why:'assessment-started'});continue;}
  await requireAdmin(tx,r.row.cycleId);
  await requireKernelReviewWriter(tx,r.row.companyId,'Only an HR administrator can reassign the reviewer.');
  out.moves.push(cycle);
  if(dryRun)continue;
  const moved=await tx.update(performanceReview).set({reviewerEmploymentId:change.to}).where(eq(performanceReview.id,reviewId)).returning({id:performanceReview.id});
  if(!moved.length)throw Error('Only an HR administrator can reassign the reviewer.');
  // A moderator that was never set stays unset, except on a move away from an Executive Chairman who does not moderate.
  await touchReview(tx,reviewId,{kpis:followModerators(await chairState(tx),r.row.employmentId,old,change.to,r.kpis)});
  await audit(tx,ctx,reviewId,'reviewer-reassigned',{reviewerEmploymentId:change.to});
 }
 return out;
}

/** Canonical final labels for native report consumers, with result RLS and module policy unchanged. WP-E (E-1):
 * a row the caller reads only as the line manager shows a band once it is released to leaders. */
export async function onehrReportResultsTx(tx:Tx,reviewIds:string[]) {
 if(!reviewIds.length)return new Map<string,{performance:PMBand|null;potential:PotentialBand|null;talent:FrozenResult['talent'];id:string;digest:string|null}>();
 const results=await frozenResultsTx(tx,reviewIds);
 return new Map(results.map(r=>[r.reviewId,{performance:r.result.performance,potential:r.result.potential,talent:r.result.talent,id:r.id,digest:r.digest}]));
}

async function clearAssessmentDraftTx(tx:Tx,ctx:SessionContext,reviewId:string,kind:DraftKind,contextId=reviewId) {
  await tx.delete(assessmentDraft).where(and(eq(assessmentDraft.reviewId,reviewId),eq(assessmentDraft.actorUserId,ctx.userId!),eq(assessmentDraft.kind,kind),eq(assessmentDraft.contextId,contextId)));
}

/** Private autosave. It cannot publish results, approve a rating, or become another actor's AI context. */
export async function saveAssessmentDraft(ctx:SessionContext,reviewId:string,expectedReview:number,expectedDraft:number|null,raw:unknown,contextId=reviewId) {
  return withPerformanceTenant(ctx,tx=>saveAssessmentDraftTx(tx,ctx,reviewId,expectedReview,expectedDraft,raw,contextId));
}

export async function saveAssessmentDraftTx(tx:Tx,ctx:SessionContext,reviewId:string,expectedReview:number,expectedDraft:number|null,raw:unknown,contextId=reviewId) {
  uuid.parse(reviewId);uuid.parse(contextId);const payload=assessmentDraftSchema.parse(raw);if(payload.kind==='feedback')assertRemarkStorable(payload.remark);else assertOverallRemark(payload.remark);
  if(!ctx.userId)throw Error('Sign in to save your draft.');
  let reviewRevision=expectedReview;
  if(payload.kind==='feedback'){
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${reviewId},0))`);
    const card=await feedbackCard(tx,contextId);if(card.reviewId!==reviewId)throw Error('Feedback belongs to another assessment.');
    if(card.submitted||card.frozen)throw Error('Feedback is already submitted or finalized.');
    const cycle=await loadCycle(tx,card.cycleId);if(!['open','calibration'].includes(cycle.native.status))throw Error('The cycle is closed.');await assertFeedbackWindow(tx,ctx,cycle,card,contextId);
    if(Object.keys(payload.comments??{}).some(key=>!card.statements.some(s=>s.principle===key)))throw Error('Use only the assigned leadership principles.');
    if(Object.keys(payload.answers).some(id=>!card.statements.some(st=>st.id===id)))throw Error('Use only the assigned feedback statements.');
    payload.comments??=await keptPrincipleComments(tx,ctx,card);
    reviewRevision=0;
  }else{
    if(contextId!==reviewId)throw Error('Invalid assessment draft context.');
    const r=await loadReview(tx,reviewId,true);
    const cells={results:'pm_results',moderation:'pm_approve',competency_self:'tc_self',competency_manager:'tc_approve'} as const;
    const adding=payload.kind==='results'?addedKpis(r):[];
    await writable(tx,r,cells[payload.kind],expectedReview,payload.kind==='moderation'?'moderator':payload.kind==='competency_manager'?'reviewer':'self',adding.length>0);
    if(payload.kind==='results'||payload.kind==='moderation'){
      if(!ratedPerformance(r.cycle.policy))throw Error('This cycle does not collect numeric results.');
      if(payload.kind==='results'&&(r.row.resultsSubmittedAt&&!adding.length||r.kpis.some(k=>k.setting!=='approved')))throw Error('An approved scorecard awaiting your results is required.');
      if(adding.length&&payload.lines.some(l=>!adding.some(k=>k.id===l.id)))throw Error(submittedLineWhy);
      if(payload.kind==='moderation'&&(!r.row.resultsSubmittedAt||r.row.managerPerformance))throw Error('Submitted results awaiting moderation are required.');
      if(new Set(payload.lines.map(l=>l.id)).size!==payload.lines.length)throw Error('Duplicate KPI.');
      for(const line of payload.lines){
        const k=r.kpis.find(k=>k.id===line.id);if(!k)throw Error('KPI not found.');
        if(k.hrOwned)throw Error('Company KPI results are filled by HR.');
        if(payload.kind==='moderation'&&(k.locked||!await isModerator(tx,reviewId,k.id)))throw Error('This KPI is not awaiting your moderation.');
      }
    }else{
      if(!r.cycle.policy.modules.tm||!r.competencies.length)throw Error('No competency assessment is assigned.');
      if(payload.kind==='competency_self'?r.row.competencyStatus!=='pending':r.row.competencyStatus!=='submitted')throw Error('Competencies are not awaiting this step.');
      competencySectionsFor(payload.sections??{},r.competencies);
      if(Object.keys(payload.answers).some(id=>!r.competencies.some(c=>c.id===id)))throw Error('Use only the assigned competencies.');
    }
  }
  const [prior]=await tx.select().from(assessmentDraft).where(and(eq(assessmentDraft.reviewId,reviewId),eq(assessmentDraft.actorUserId,ctx.userId!),eq(assessmentDraft.kind,payload.kind),eq(assessmentDraft.contextId,contextId))).for('update');
  if(prior)revision(prior.revision,expectedDraft!);else if(expectedDraft!=null)throw Error('This draft changed. Reload before saving.');
  // Keep a single master for the author's words; numeric draft values remain private in the draft.
  if(payload.kind==='moderation'){await saveReviewerRemarkTx(tx,ctx,reviewId,payload.remark);payload.remark='';}
  const data={payload,reviewRevision,updatedAt:new Date()};
  const [saved]=prior?await tx.update(assessmentDraft).set({...data,revision:prior.revision+1}).where(eq(assessmentDraft.id,prior.id)).returning():await tx.insert(assessmentDraft).values({...data,tenantId:ctx.tenantId,reviewId,actorUserId:ctx.userId!,contextId,kind:payload.kind}).returning();
  return {revision:saved.revision,updatedAt:saved.updatedAt};
}

/** Attachments retain the kernel's storage and authorization; this link supplies KPI-level provenance. */
export async function linkAssessmentAttachmentTx(tx:Tx,ctx:SessionContext,reviewId:string,attachmentId:string,kpiId:string) {
  uuid.parse(attachmentId);uuid.parse(kpiId);const r=await loadReview(tx,reviewId);
  if(!r.cycle.policy.modules.evidence||!await isSelf(tx,r.row.employmentId)&&!await isManager(tx,reviewId))throw Error('Evidence is not available for this assessment.');
  if(r.row.resultsSubmittedAt&&!addedKpis(r).some(k=>k.id===kpiId))throw Error('KPI evidence links are fixed when results are submitted.');
  if(!r.kpis.some(k=>k.id===kpiId&&!k.hrOwned))throw Error('Choose an employee-owned KPI. Company KPI results do not require employee evidence.');
  const [attachment]=await tx.select({id:performanceAttachment.id,reviewId:performanceAttachment.reviewId,author:performanceAttachment.uploadedByUserId}).from(performanceAttachment).where(eq(performanceAttachment.id,attachmentId));
  if(!attachment||attachment.reviewId!==reviewId||attachment.author!==ctx.userId)throw Error('Choose a file you uploaded to this assessment.');
  await tx.insert(assessmentAttachmentLink).values({tenantId:ctx.tenantId,reviewId,attachmentId,kpiId}).onConflictDoNothing();
  await audit(tx,ctx,reviewId,'kpi-evidence-linked',{attachmentId,kpiId});
}

export type PerformanceWorkspaceItem={key:string;id:string;kind:'review'|'feedback'|'calibration';cycleId:string;cycle:string;periodEnd:string;view:'mine'|'team'|'dept'|'bu'|'bg'|'group';module:'pm'|'tm'|'idp'|'cal';axis?:WorkspaceAxis;state:'open'|'waiting'|'done'|'later';title:string;stage:string;locked:boolean;pending?:number;cell?:WindowCell, days?:PartDays,/** Its window is closed or not open yet: the chat never offers it. */shut?:boolean;count?:PartCount;relationship?:string};
/** Current pending graph, read under the dispatcher's real tenant scope; no event-supplied recipients. */
export async function assessmentReviewTaskRecipientsTx(tx:Tx,reviewId:string,task:'setting'|'results'|'competencies'|'plan'){
 uuid.parse(reviewId);z.enum(['setting','results','competencies','plan']).parse(task);
 const [scope]=await tx.execute<{tenantId:string}>(sql`select app.current_tenant_id() as "tenantId"`);
 if(!scope?.tenantId)return [];
 const entitlements=await resolveEntitlementsTx(tx,scope.tenantId);
 if(!isModuleEnabled({tenantId:scope.tenantId,entitlements},'performance'))return [];
 // The reminder job reads no review: it asks for the facts a notice is worked out from, never the words in one.
 const [row]=await tx.execute<{cycleId:string;employmentId:string;kpis:KpiWork[];competenciesAssigned:boolean;competencyStatus:typeof onehrReview.$inferSelect['competencyStatus'];resultsSubmitted:boolean;managerRated:boolean}>(sql`select cycle_id as "cycleId",employment_id as "employmentId",kpis,competencies_assigned as "competenciesAssigned",competency_status as "competencyStatus",results_submitted as "resultsSubmitted",manager_rated as "managerRated" from app.onehr_review_task_facts(${reviewId}::uuid)`);
 const [native]=await tx.select().from(performanceReview).where(eq(performanceReview.id,reviewId));
 if(!row||!native)return [];
 const r={row,native:{reviewerEmploymentId:native.reviewerEmploymentId,closedAt:native.closedAt},cycle:await loadCycle(tx,row.cycleId),kpis:row.kpis};
 if(!['open','calibration'].includes(r.cycle.native.status))return [];
 const [participant]=await tx.execute<{ok:boolean}>(sql`select app.assessment_review_participates(${reviewId}::uuid) as ok`);
 if(!participant?.ok)return [];
 if(task!=='plan'&&(r.native.closedAt||await finalizedFor(tx,reviewId,task==='competencies')))return [];
 r.kpis=withoutBarred(r.kpis,await reviewChairBarred(tx,reviewId));
 const allowed=await moderatorChoices(tx,reviewId),assigned=new Set(r.kpis.filter(k=>!k.hrOwned).flatMap(kpiApprovers));
 // D-P1-22: competencies and the plan go to the effective reviewer; an approver whose unit is out cannot act.
 const [effective]=await tx.execute<{id:string|null}>(sql`select app.onehr_effective_reviewer_employment(${reviewId}::uuid) as id`);
 const reviewerId=effective?.id??null;
 const pool=[...new Set([...allowed.filter(m=>assigned.has(m.id)).map(m=>m.id),...(reviewerId?[reviewerId]:[])])].sort();
 const out=pool.length?new Set((await tx.execute<{id:string}>(sql`select x.id::text as id from unnest(array[${sql.join(pool.map(id=>sql`${id}::uuid`),sql`,`)}]::uuid[]) x(id) where app.assessment_unit_out(${r.row.cycleId}::uuid,x.id)`)).map(x=>x.id)):new Set<string>();
 const candidates=pool.filter(id=>!out.has(id));
 const year=Number(r.cycle.native.periodEnd.slice(0,4))+(r.cycle.policy.kind==='year_end'?1:0);
 const [plan]=task==='plan'?await tx.select({status:onehrPlan.status}).from(onehrPlan).where(and(eq(onehrPlan.employmentId,r.row.employmentId),eq(onehrPlan.planYear,year))):[];
 // The reminder job reads no plan: it asks for the status alone.
 const [due]=task==='plan'&&!plan?await tx.execute<{status:string}>(sql`select status from app.onehr_plan_reminder_status(${r.row.cycleId}::uuid,${r.row.employmentId}::uuid)`):[];
 const facts={kpis:r.kpis,competenciesAssigned:r.row.competenciesAssigned,competencyStatus:r.row.competencyStatus,resultsSubmitted:r.row.resultsSubmitted,managerPerformance:r.row.managerRated?'rated':null,planStatus:plan?.status??due?.status??null};
 const matches=candidates.filter(id=>reviewWorkspaceParts(r.cycle.policy,facts,{self:false,manager:id===reviewerId,employmentIds:[id]}).some(part=>part.state==='open'&&assessmentWorkWindowOpen(r.cycle.policy,part.cell)&&(task==='setting'?part.module==='pm'&&part.stage==='setting':task==='results'?part.module==='pm'&&part.stage==='moderation':task==='competencies'?part.module==='tm':part.module==='idp')));
 if(!matches.length)return [];
 const live=await tx.select({id:employment.id}).from(employment).innerJoin(appUser,and(eq(appUser.personId,employment.personId),eq(appUser.tenantId,employment.tenantId))).where(and(inArray(employment.id,matches),isNull(appUser.archivedAt),sql`not app.login_blocked(${appUser.id})`,sql`(${employment.terminatedOn} is null or ${employment.terminatedOn}>${todayInKualaLumpur()}::date)`));
 return [...new Set(live.map(e=>e.id))].sort();
}
/** A worklist projection, not a second workflow state store. Every card derives from current assignments. */
export async function performanceWorkspace(ctx:SessionContext) {return withPerformanceTenant(ctx,tx=>performanceWorkspaceTx(tx,ctx));}
/** Same native projection in the actual caller transaction; the caller owns fresh module authority. */
export async function performanceWorkspaceTx(tx:Tx,ctx:SessionContext) {
  const sessions=await workspaceSessionsTx(tx);
  const items=[...await reviewWorkspaceItemsTx(tx,ctx),...await feedbackWorkspaceItemsTx(tx),...await calibrationWorkspaceItemsTx(tx,ctx,sessions)];
  return visibleWorkspaceItems(items,await bgLeaderCyclesTx(tx,ctx,sessions));
}
/**
 * Sidebar offer (Talent, Development and its lock) for the review journey. The SAME item derivation as
 * performanceWorkspace — the same review, feedback and BG-leader reads, the same reviewWorkspaceParts — minus
 * the two reads the offer cannot depend on: calibration items (module 'cal' only; the per-session
 * assessment_calibration_work call is the expensive part) and the plan status (it moves an IDP card between
 * states, never whether the card exists or is locked). Feedback cards (TM only) are read only when the
 * reviews leave Talent unanswered. The review read still pays onehr_review RLS per row, as the workspace and
 * the shared task list (onehr/tasks.ts) already do on every request. test/p1-performance-nav-offer.test.ts pins it against
 * workspaceNavigationOffer(performanceWorkspace()).
 */
export async function performanceNavigationOffer(ctx:SessionContext):Promise<WorkspaceNavigationOffer> {
 if(!ctx.userId||!isModuleEnabled(ctx,'performance'))return {tm:false,idp:'none'};
 return withPerformanceTenant(ctx,async tx=>{
  const bgLeaderCycles=await bgLeaderCyclesTx(tx,ctx,await workspaceSessionsTx(tx));
  const reviews=visibleWorkspaceItems(await reviewWorkspaceItemsTx(tx,null),bgLeaderCycles),fromReviews=workspaceNavigationOffer(reviews);
  // Feedback cards are TM items only: read them only when the reviews have not already offered Talent.
  return fromReviews.tm?fromReviews:workspaceNavigationOffer(visibleWorkspaceItems([...reviews,...await feedbackWorkspaceItemsTx(tx)],bgLeaderCycles));
 });
}
/** `statusFor` null: only which parts exist (the menu's question), so no plan and no draft is read. */
async function reviewWorkspaceItemsTx(tx:Tx,statusFor:SessionContext|null) {
  const items:PerformanceWorkspaceItem[]=[];
  const reviews=await tx.select({row:onehrReview,cycle:reviewCycle,policy:onehrCycle.policy,header:sql<{name:string;reviewerEmploymentId:string|null;ownEmploymentIds:string[]}>`app.onehr_review_header(${onehrReview.reviewId})`,self:sql<boolean>`exists(select 1 from employment e where e.id=${onehrReview.employmentId} and app.is_self_person(e.person_id))`,manager:sql<boolean>`app.onehr_effective_reviewer(${onehrReview.reviewId})`})
   .from(onehrReview).innerJoin(reviewCycle,eq(reviewCycle.id,onehrReview.cycleId)).innerJoin(onehrCycle,eq(onehrCycle.cycleId,onehrReview.cycleId))
   .where(sql`${reviewCycle.status}<>'closed' and app.assessment_review_participates(${onehrReview.reviewId}) and (app.onehr_effective_reviewer(${onehrReview.reviewId}) or app.onehr_moderator(${onehrReview.reviewId}) or exists(select 1 from employment e where e.id=${onehrReview.employmentId} and app.is_self_person(e.person_id)))`).orderBy(desc(reviewCycle.periodEnd),asc(onehrReview.reviewId));
  const planYear=(policy:z.infer<typeof policySchema>,periodEnd:string)=>policy.modules.idp&&policy.kind==='year_end'?Number(periodEnd.slice(0,4))+1:null;
  const status=statusFor&&await workspaceStatusTx(tx,statusFor,reviews.map(r=>({reviewId:r.row.reviewId,employmentId:r.row.employmentId,self:r.self,planYear:planYear(policySchema.parse(r.policy),r.cycle.periodEnd)})));
  const seat=await chairState(tx);
  for(const {row,cycle,policy:raw,header,self,manager} of reviews){
   const policy=policySchema.parse(raw),competencies=competencySchema.array().parse(row.competencies),kpis=withoutBarred(kpiSchema.array().parse(row.kpis),chairBarred(seat,row.employmentId,header.reviewerEmploymentId)),closed=cycle.status==='closed';
   const base={id:row.reviewId,kind:'review' as const,cycleId:cycle.id,cycle:cycle.name,periodEnd:cycle.periodEnd,view:self?'mine' as const:'team' as const,title:header.name,locked:false};
   const added={pm:!!row.resultsSubmittedAt&&kpis.some(k=>k.addedOpen),tm:row.competencyStatus==='submitted'&&competencies.some(c=>c.addedOpen)};
   const parts=reviewWorkspaceParts(policy,{kpis,competencyAdded:added.tm,competenciesAssigned:competencies.length>0,competencyStatus:row.competencyStatus,resultsSubmitted:!!row.resultsSubmittedAt,managerPerformance:row.managerPerformance,planStatus:status?.plan(row.employmentId,planYear(policy,cycle.periodEnd))??null},{self,manager,employmentIds:header.ownEmploymentIds});
   const count=(part:{module:string;stage:string})=>!status||!self?undefined:part.stage==='competency'?competencyCount(competencies,status.draft(row.reviewId,'competency_self')):part.module==='pm'&&part.stage!=='setting'?kpiCount(kpis,!!row.resultsSubmittedAt,status.draft(row.reviewId,'results')):undefined;
   for(const part of parts)items.push({...base,key:`${row.reviewId}.${part.module}`,...part,state:closed?'done':part.state,count:count(part),days:partDays(policy,[part.cell]),...(!assessmentWorkWindowOpen(policy,part.cell)&&!(self&&part.module!=='idp'&&added[part.module])&&{shut:true})});
  }
  return items;
}
/**
 * The facts the feedback card reads: the workspace's own review and colleague-feedback items (no calibration, so no
 * leader finish), with each listed review's person, its KPI lines and whether its cycle is an Early Year.
 */
export async function journeyFinishFactsTx(tx:Tx,ctx:SessionContext) {
  const sessions=await workspaceSessionsTx(tx);
  const items=visibleWorkspaceItems([...await reviewWorkspaceItemsTx(tx,ctx),...await feedbackWorkspaceItemsTx(tx)],await bgLeaderCyclesTx(tx,ctx,sessions));
  const reviewIds=items.filter(i=>i.kind==='review').map(i=>i.id),cycleIds=[...new Set(items.map(i=>i.cycleId))];
  const reviews=reviewIds.length?await tx.select({reviewId:onehrReview.reviewId,employmentId:onehrReview.employmentId,kpis:onehrReview.kpis}).from(onehrReview).where(inArray(onehrReview.reviewId,reviewIds)):[];
  const cycles=cycleIds.length?await tx.select({cycleId:onehrCycle.cycleId,policy:onehrCycle.policy}).from(onehrCycle).where(inArray(onehrCycle.cycleId,cycleIds)):[];
  return {items,leaderParts:await journeyLeaderPartsTx(tx,ctx,sessions),
    reviews:new Map(reviews.map(r=>[r.reviewId,{employmentId:r.employmentId,kpis:kpiSchema.array().parse(r.kpis)}])),
    cycles:new Map(cycles.map(c=>[c.cycleId,policySchema.parse(c.policy)]))};
}
/**
 * The sign-off parts of the calibration sessions the viewer is a named reviewer or seat holder of (seeing a session as an
 * administrator is not enough), each done only by the session's own locks.
 */
async function journeyLeaderPartsTx(tx:Tx,ctx:SessionContext,sessions:WorkspaceSessionRow[]) {
  if(!sessions.length)return [];
  const named=new Set((await tx.select({id:onehrCalibration.id}).from(onehrCalibration).where(and(inArray(onehrCalibration.id,sessions.map(s=>s.session.id)),sql`app.onehr_calibration_reviewer(${onehrCalibration.id},app.current_user_id())`))).map(r=>r.id));
  const noHod=sessions.some(s=>s.session.tier==='hod'&&named.has(s.session.id))&&await viewerHoldsNoHodRole(tx,ctx);
  return sessions.filter(({session})=>named.has(session.id)&&!(session.tier==='hod'&&noHod)).map(({session,cycle,policy:raw})=>{
    const policy=policySchema.parse(raw),tier=session.tier as Tier;
    return {cycleId:cycle.id,periodEnd:cycle.periodEnd,policy,tier,parts:leaderWorkspaceParts(policy,tier,session)};
  });
}
async function feedbackWorkspaceItemsTx(tx:Tx) {
  const items:PerformanceWorkspaceItem[]=[];
  const feedback=await tx.select({panel:onehrPanel,subject:peerFeedbackRequest.subjectName,cycle:reviewCycle,policy:onehrCycle.policy}).from(onehrPanel).innerJoin(peerFeedbackRequest,eq(peerFeedbackRequest.id,onehrPanel.requestId)).innerJoin(reviewCycle,eq(reviewCycle.id,sql`(app.onehr_feedback_card(${onehrPanel.requestId})->>'cycleId')::uuid`)).innerJoin(onehrCycle,eq(onehrCycle.cycleId,reviewCycle.id)).where(and(isNull(onehrPanel.archivedAt),sql`${reviewCycle.status}<>'closed' and app.onehr_feedback_card(${onehrPanel.requestId}) is not null`));
  for(const {panel,subject,cycle,policy} of feedback)items.push({key:panel.requestId,id:panel.requestId,kind:'feedback',cycleId:cycle.id,cycle:cycle.name,periodEnd:cycle.periodEnd,view:'mine',module:'tm',state:panel.submittedAt?'done':'open',title:subject,stage:'feedback',locked:false,relationship:panel.relationship,...(!assessmentWorkWindowOpen(policySchema.parse(policy),'f360')&&{shut:true})});
  return items;
}
function workspaceSessionsTx(tx:Tx) {
  return tx.select({session:onehrCalibration,cycle:reviewCycle,policy:onehrCycle.policy}).from(onehrCalibration).innerJoin(reviewCycle,eq(reviewCycle.id,onehrCalibration.cycleId)).innerJoin(onehrCycle,eq(onehrCycle.cycleId,onehrCalibration.cycleId)).where(sql`coalesce((${onehrCycle.policy}->'modules'->>'calibration')::boolean,true) and ${reviewCycle.status}<>'closed'`).orderBy(desc(reviewCycle.periodEnd),asc(onehrCalibration.id));
}
type WorkspaceSessionRow=Awaited<ReturnType<typeof workspaceSessionsTx>>[number];
async function calibrationWorkspaceItemsTx(tx:Tx,ctx:SessionContext,sessions:WorkspaceSessionRow[]) {
  const items:PerformanceWorkspaceItem[]=[];
  // A calibrator or CEO holds no HOD role: no Department review step, whatever a session's reviewer list says.
  const noHod=sessions.some(s=>s.session.tier==='hod')&&await viewerHoldsNoHodRole(tx,ctx);
  for(const {session,cycle,policy:raw} of sessions){
   if(session.tier==='hod'&&noHod)continue;
   const view=session.tier==='hod'?'dept':session.tier==='final'?'group':session.tier as 'bu'|'bg'|'group';
   const policy=policySchema.parse(raw),parts=leaderWorkspaceParts(policy,session.tier as Tier,session);
   const [work]=await tx.execute<{entries:CalibrationWorkEntry[]}>(sql`select app.assessment_calibration_work(${session.id}::uuid) as entries`);
   const entries=(work?.entries??[]).filter(entry=>entry.personId!==ctx.personId);
   for(const part of parts)if(entries.length&&!leaderPendingEntries(policy,session.tier as Tier,part.axis,entries).length)part.state=session.tier==='group'&&!entries.some(entry=>entry.performanceLocked)&&entries.some(entry=>!entry.frozen)?'waiting':'done';
   for(const part of parts)items.push({key:`${session.id}.${part.stage}`,id:session.id,kind:'calibration',cycleId:cycle.id,cycle:cycle.name,periodEnd:cycle.periodEnd,view,title:session.name,locked:false,...part,pending:leaderPendingEntries(policy,session.tier as Tier,part.axis,entries).length,days:partDays(policy,calibrationPartCells(policy,session.tier as Tier,part.axis)),...(calibrationPartShut(policy,session.tier as Tier,part.axis)&&{shut:true})});
  }
  return items;
}
async function bgLeaderCyclesTx(tx:Tx,ctx:SessionContext,sessions:WorkspaceSessionRow[]) {
  const bgLeaderCycles=new Set<string>();
  // A BG leader is a named reviewer or the live BG CEO seat holder (app.onehr_calibration_reviewer, WP-B2).
  for(const {session} of sessions)if(session.tier==='bg'&&!bgLeaderCycles.has(session.cycleId)&&(await tx.execute<{ok:boolean}>(sql`select app.onehr_calibration_reviewer(${session.id}::uuid,app.current_user_id()) as ok`))[0]?.ok&&!await isAdmin(tx,session.cycleId))bgLeaderCycles.add(session.cycleId);
  return bgLeaderCycles;
}
function visibleWorkspaceItems(items:PerformanceWorkspaceItem[],bgLeaderCycles:Set<string>) {
  // A BG leader's own assessment is not requested. Mine remains only while they owe a colleague feedback.
  return items.filter(i=>!bgLeaderCycles.has(i.cycleId)||i.view!=='mine'||i.kind==='feedback'&&i.state==='open').sort((a,b)=>b.periodEnd.localeCompare(a.periodEnd)||a.title.localeCompare(b.title)||a.key.localeCompare(b.key));
}

export async function saveAssessmentTalentDecision(ctx:SessionContext,sessionId:string,expected:number,reviewId:string,kind:'pip'|'promotion'|'specialReward'|'nomination',selected:boolean,reason:string,details:{grade?:string;title?:string;talentRevision?:number}={}) {
 uuid.parse(reviewId);z.enum(['pip','promotion','specialReward','nomination']).parse(kind);note.parse(reason);
 const grade=z.string().trim().max(20).parse(details.grade??''),title=z.string().trim().max(120).parse(details.title??'');
 return withPerformanceTenant(ctx,async tx=>{
  const {session,cycle}=await loadCalibration(tx,sessionId,expected);
  if(kind==='specialReward'||kind==='nomination'){if(kind==='nomination'&&session.tier!=='bg')throw Error('Only the BG reviewer can nominate from the Talent Box.');if(!['bu','bg','group','final'].includes(session.tier)||session.lockedAt)throw Error('Special reward pins belong to an open Talent Box.');}
  else if(!['bg','group','final'].includes(session.tier)||!session.lockedAt)throw Error(`Lock the ${ORGANISATION_NAME_DEFAULTS.en['groupRoot.one']} CEO or calibration group calibration before confirming talent decisions.`);
  if(!['open','calibration'].includes(cycle.native.status))throw Error('The cycle is closed.');
  if(kind==='pip'&&session.pipLockedAt||kind==='promotion'&&session.promotionLockedAt)throw Error('Reopen this decision list before changing it.');
  const [entry]=await tx.select().from(onehrCalibrationEntry).where(and(eq(onehrCalibrationEntry.sessionId,sessionId),eq(onehrCalibrationEntry.reviewId,reviewId)));
  if(!entry||await isSelf(tx,entry.employmentId))throw Error('You cannot decide this assessment.');
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${reviewId},0))`);
  const current=await resolved(tx,reviewId,cycle.policy);if(current.input.finalized)throw Error('Finalized talent decisions are immutable.');
  calibrationWindows(cycle.policy,session.tier as Tier,'both');
  if(kind==='specialReward'||kind==='nomination'){if(entry.lockedAt)throw Error('This business unit is already locked.');assertPrecedingTier(current.rows,session.tier as Tier,session.mode,true,true);}
  const category=talentCategory(z.enum(pmBands).nullable().parse(entry.performance??boxBands(current,session.tier).performance),z.enum(potentialBands).nullable().parse(entry.potential??boxBands(current,session.tier).potential));
  const talent=await talentContext(tx,ctx.tenantId,session,reviewId,entry.employmentId);
  if(kind==='promotion'&&!talent.promotionEligible)throw Error('This person has no nomination or qualifying promotion history.');
  if(kind==='pip'&&category!=='PIP/Improvement'||(kind==='specialReward'||kind==='nomination')&&(category==null||category==='PIP/Improvement'))throw Error('This decision is not available for the calibrated talent category.');
  if(kind==='specialReward'&&!selected)reason='';
  await writeTalentAction(tx,sessionId,reviewId,kind,selected,reason,grade,title,details.talentRevision??talent.revision);
  await tx.update(onehrCalibration).set({revision:session.revision+1}).where(eq(onehrCalibration.id,sessionId));
  await audit(tx,ctx,sessionId,'talent-decision-saved',{reviewId,kind,previous:kind==='nomination'?talent.actions.nominations:talent.actions[kind],selected,reason,grade,title});
 });
}
export async function confirmAssessmentTalentList(ctx:SessionContext,sessionId:string,expected:number,kind:'pip'|'promotion',reopen=false,reason='') {
 z.enum(['pip','promotion']).parse(kind);note.parse(reason);
 return withPerformanceTenant(ctx,async tx=>{
  const {session,cycle}=await loadCalibration(tx,sessionId,expected);
  if(!['bg','group','final'].includes(session.tier)||!session.lockedAt)throw Error('Lock calibration before confirming the talent lists.');
  if(!['open','calibration'].includes(cycle.native.status))throw Error('The cycle is closed.');
  const [own]=await tx.execute<{present:boolean}>(sql`select app.onehr_cohort_own(${sessionId}::uuid) as present`);
  if(own?.present)throw Error('A separate reviewer must confirm a list containing your assessment.');
  const prior=kind==='pip'?session.pipLockedAt:session.promotionLockedAt;
  if(reopen?!prior:!!prior)throw Error(reopen?'This list is already open.':'This list is already confirmed.');
  const entries=await tx.select().from(onehrCalibrationEntry).where(eq(onehrCalibrationEntry.sessionId,sessionId)).orderBy(asc(onehrCalibrationEntry.reviewId));
  if(!entries.length)throw Error('An empty decision list cannot be confirmed.');
  for(const entry of entries){
   await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${entry.reviewId},0))`);
   if((await resolved(tx,entry.reviewId,cycle.policy)).input.finalized)throw Error('A finalized assessment prevents this list from changing.');
  }
  await tx.update(onehrCalibration).set({...(kind==='pip'?{pipLockedAt:reopen?null:new Date()}:{promotionLockedAt:reopen?null:new Date()}),revision:session.revision+1}).where(eq(onehrCalibration.id,sessionId));
  await audit(tx,ctx,sessionId,reopen?'talent-list-reopened':'talent-list-confirmed',{kind,reason,reviewIds:entries.map(e=>e.reviewId)});
 });
}

/** Used by the native cycle creator so a configured draft and its assessment policy appear atomically. */
export async function configureAssessmentCycleTx(tx:Tx,ctx:SessionContext,cycleId:string,start?:{half:CycleHalf;modules:CycleModules;kpiSetting:boolean}) {
 await requireAdmin(tx,cycleId);
 const [native]=await tx.select({companyId:reviewCycle.companyId}).from(reviewCycle).where(eq(reviewCycle.id,cycleId));if(!native)throw Error('Cycle not found.');
 const base=await assessmentDefaultPolicyTx(tx,native.companyId);
 // Every module is stored, on or off, so nothing is left to a default.
 const policy=start?policySchema.parse({...base,kind:start.half===0?'early_year':start.half===1?'mid_year':start.half===2?'year_end':base.kind,half:start.half,
  modules:start.modules,kpiOneWay:start.half===0?start.kpiSetting:undefined}):base;
 await tx.insert(onehrCycle).values({tenantId:ctx.tenantId,cycleId,policy});
 await audit(tx,ctx,cycleId,'policy-configured',{policyDigest:hash(policy),...(start?{half:start.half,modules:start.modules,kpiSetting:start.kpiSetting}:{})});
}

/** The journey's single human confirmation publishes every assigned moderation draft atomically. */
export async function submitAssessmentModeration(ctx:SessionContext,reviewId:string,expected:number,raw:unknown,overallRemark:string) {
 return withPerformanceTenant(ctx,tx=>submitAssessmentModerationTx(tx,ctx,reviewId,expected,raw,overallRemark));
}
export async function submitAssessmentModerationTx(tx:Tx,ctx:SessionContext,reviewId:string,expected:number,raw:unknown,overallRemark:string) {
 const lines=z.array(z.object({id:uuid,actual:z.number().finite(),note})).min(1).max(100).parse(raw);note.parse(overallRemark);

  const r=await loadReview(tx,reviewId,true);await writable(tx,r,'pm_approve',expected,'moderator');
  if(!r.row.resultsSubmittedAt||r.row.managerPerformance)throw Error('Submitted results awaiting moderation are required.');
  const assigned:KPI[]=[];for(const k of r.kpis)if(!k.locked&&await isModerator(tx,reviewId,k.id))assigned.push(k);
  if(lines.length!==assigned.length||new Set(lines.map(l=>l.id)).size!==lines.length||assigned.some(k=>!lines.some(l=>l.id===k.id)))throw Error('Provide every KPI awaiting your moderation.');
  const now=new Date().toISOString();
  const kpis=r.kpis.map(k=>{
   const line=lines.find(l=>l.id===k.id);if(!line)return k;
   if(line.actual!==k.actual&&!line.note.trim())throw Error('Explain each adjusted KPI result.');
   const chain=k.approvalChain?.length?k.approvalChain:[{employmentId:k.moderatorEmploymentId!,actual:null,remark:'',at:null}];
   const next=chain.findIndex(step=>!step.at);if(next<0)throw Error('This moderation has already been confirmed.');
   const approvalChain=chain.map((step,i)=>i===next?{...step,actual:line.actual,remark:line.note,at:now}:step);
   return {...k,approvalChain,approvedActual:line.actual,moderationRemark:line.note,locked:approvalChain.every(step=>!!step.at)};
  });
  const final=scorecard(kpis,r.cycle.policy,r.row.companyId,true);
  await saveReviewerRemarkTx(tx,ctx,reviewId,overallRemark);
  await assertJourneyReviewerRemark(tx,ctx,r,kpis);
  await clearAssessmentDraftTx(tx,ctx,reviewId,'moderation');
  await touchReview(tx,reviewId,{kpis,...(final.score!=null?{managerPerformance:final.band,managerScore:String(final.score)}:{})});
  await stepSubmitted(tx,r,'pm_approve',false);
  await audit(tx,ctx,reviewId,'moderation-submitted',{kpiIds:lines.map(l=>l.id),complete:final.score!=null});
  await notifyKpiApprovers(tx,ctx,reviewId,kpis,'results');
}


export async function assignAssessmentKpiModerator(ctx:SessionContext,reviewId:string,expected:number,kpiId:string,moderatorEmploymentId:string) {
 uuid.parse(kpiId);uuid.parse(moderatorEmploymentId);
 return withPerformanceTenant(ctx,async tx=>{
  const r=await loadReview(tx,reviewId,true);await requireAdmin(tx,r.row.cycleId);revision(r.row.revision,expected);
  if(!['open','calibration'].includes(r.cycle.native.status)||r.native.closedAt)throw Error('This cycle is read-only.');
  if(chairLeavesUnmoderated(await chairState(tx),r.row.employmentId,r.native.reviewerEmploymentId))throw Error(PM_CHAIR_UNMOD_WHY);
  await writeKpiApprovalChainTx(tx,ctx,r,r.kpis,kpiId,[moderatorEmploymentId],moderatorEmploymentId===r.native.reviewerEmploymentId?'line':'matrix',true);
 });
}
/** The single KPI moderator writer's body: replaces one untouched line's whole approval chain. Refuses an acted-on
 * line; every approver must be an active employee other than the subject. Returns the review's KPIs as written. */
async function writeKpiApprovalChainTx(tx:Tx,ctx:SessionContext,r:Awaited<ReturnType<typeof loadReview>>,kpis:KPI[],kpiId:string,chain:readonly string[],source:'line'|'matrix',notify:boolean,extra:Record<string,unknown>={}){
  const k=kpis.find(k=>k.id===kpiId);if(!k)throw Error('KPI not found.');
  if(k.locked||k.approvalChain?.some(a=>a.at))throw Error('An acted-on KPI moderator cannot change.');
  const [subject]=await tx.select({personId:onehrEmployment.personId}).from(onehrEmployment).where(eq(onehrEmployment.id,r.row.employmentId));
  if(!chain.length||chain.length>10||new Set(chain).size!==chain.length)throw Error('Choose an active employee other than the subject within your scope.');
  for(const employmentId of chain){
   const [candidate]=await tx.select({personId:onehrEmployment.personId,terminatedOn:onehrEmployment.terminatedOn}).from(onehrEmployment).where(eq(onehrEmployment.id,employmentId));
   if(!candidate||!subject||candidate.personId===subject.personId||candidate.terminatedOn&&candidate.terminatedOn<=todayInKualaLumpur())throw Error('Choose an active employee other than the subject within your scope.');
  }
  const updated={...k,moderatorEmploymentId:chain[0],moderatorSource:source,approvalChain:chain.map(employmentId=>({employmentId,actual:null,remark:'',at:null}))};
  const next=kpis.map(item=>item.id===kpiId?updated:item);
  await touchReview(tx,r.row.reviewId,{kpis:next});
  await audit(tx,ctx,r.row.reviewId,'kpi-moderator-assigned',{kpiId,previous:k.moderatorEmploymentId,moderatorEmploymentId:chain[0],...extra});
  if(notify)await notifyKpiApprovers(tx,ctx,r.row.reviewId,[updated],r.row.resultsSubmittedAt?'results':'setting');
  return next;
}
/** D-P1-22 save (ADR-0150): moves one review's previewed untouched KPI lines to their new de-duplicated chains
 * (moderatorSource 'matrix') through the moderator writer's body, with no notices (D10). A line acted on, locked or
 * HR-filled since the preview is left as it is and counted; a frozen or closed review is skipped (D7). */
export async function moveUnitExclusionKpiLinesTx(tx:Tx,ctx:SessionContext,reviewId:string,moves:readonly {kpiId:string;to:readonly string[]}[],ruleId:string){
 const r=await loadReview(tx,reviewId,true);await requireAdmin(tx,r.row.cycleId);
 if(!['open','calibration'].includes(r.cycle.native.status))throw Error('This cycle is read-only.');
 const [frozen]=await tx.select({id:onehrResult.id}).from(onehrResult).where(eq(onehrResult.reviewId,reviewId));
 if(frozen||r.native.closedAt)return {moved:0,skipped:moves.length};
 let kpis=r.kpis,moved=0,skipped=0;
 for(const move of moves){
  const k=kpis.find(item=>item.id===move.kpiId);
  if(!k||k.hrOwned||k.locked||k.approvalChain?.some(a=>a.at)){skipped++;continue;}
  kpis=await writeKpiApprovalChainTx(tx,ctx,r,kpis,move.kpiId,move.to,'matrix',false,{previousChain:kpiApprovers(k),approvalChain:[...move.to],reason:'unit_exclusion',ruleId});
  moved++;
 }
 return {moved,skipped};
}
export async function editAssessmentDevelopmentGoal(ctx:SessionContext,reviewId:string,planId:string,expected:number,goalId:string,raw:unknown) {
 return withPerformanceTenant(ctx,tx=>editAssessmentDevelopmentGoalTx(tx,ctx,reviewId,planId,expected,goalId,raw));
}
export async function editAssessmentDevelopmentGoalTx(tx:Tx,ctx:SessionContext,reviewId:string,planId:string,expected:number,goalId:string,raw:unknown) {
 uuid.parse(planId);uuid.parse(goalId);
 const patch=goalSchema.pick({area:true,dueOn:true,onJob:true,fromOthers:true,formalLearning:true,managerComment:true}).parse(raw);if(!patch.area.trim())throw Error('Name the development goal.');

  const r=await loadReview(tx,reviewId);if(!await isEffectiveReviewer(tx,reviewId)&&!await isModerator(tx,reviewId)||await isSelf(tx,r.row.employmentId))throw Error('Only the assigned KPI reviewer may edit a shared development goal.');
  await requireParticipant(tx,reviewId);
  if(!r.cycle.policy.modules.idp||!['open','calibration'].includes(r.cycle.native.status))throw Error('Development review is not open.');await assertReviewWindow(tx,r,'idp_review',false);
  const [plan]=await tx.select().from(onehrPlan).where(eq(onehrPlan.id,planId)).for('update');
  const year=Number(r.cycle.native.periodEnd.slice(0,4))+(r.cycle.policy.kind==='year_end'?1:0);
  if(!plan||plan.employmentId!==r.row.employmentId||plan.planYear!==year)throw Error('This plan does not belong to this review.');
  revision(plan.revision,expected);if(plan.status!=='shared')throw Error('Only shared, open development plans can be edited.');
  const goals=goalSchema.array().parse(plan.goals),previous=goals.find(g=>g.id===goalId);if(!previous)throw Error('Goal not found.');
  const [editor]=await tx.select({name:person.fullName}).from(appUser).innerJoin(person,eq(person.id,appUser.personId)).where(eq(appUser.id,ctx.userId!));
  const next={...previous,...patch,editedByName:editor?.name??'',editedAt:new Date().toISOString()};
  await tx.update(onehrPlan).set({goals:goals.map(g=>g.id===goalId?next:g),revision:plan.revision+1}).where(eq(onehrPlan.id,planId));
  await audit(tx,ctx,planId,'development-goal-reviewed',{reviewId,goalId,fields:(Object.keys(patch) as (keyof typeof patch)[]).filter(field=>(previous[field]??'')!==(patch[field]??''))});
}


type AssessmentImportKind='targets'|'library';
/** Preview and commit run the same resolution and validation against the current native roster. */
export async function importAssessmentKpis(ctx:SessionContext,cycleId:string,csv:string,kind:AssessmentImportKind,expectedPreview?:string) {
 z.enum(['targets','library']).parse(kind);const records=assessmentImportRecords(csv);
 return withPerformanceTenant(ctx,async tx=>{
  const cycle=await loadCycle(tx,cycleId,true);await requireAdmin(tx,cycleId);if(!(await loadAccess(tx,ctx)).isSuper)throw Error(ADMIN_REFUSAL);
  if(cycle.native.status==='closed'||!cycle.policy.modules.pm)throw Error('KPI configuration is not open for this cycle.');
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${ctx.tenantId}:performance-kpi-import`},0))`);
  const companies=await tx.select({id:company.id,name:company.legalName}).from(company).where(sql`app.onehr_admin(${company.id})`).orderBy(asc(company.id));
  const departments=await tx.select({id:department.id,name:department.name,companyId:department.companyId}).from(department).where(isNull(department.archivedAt));
  const employees=await tx.select({id:onehrEmployment.id,personId:onehrEmployment.personId,code:onehrEmployment.employeeCode,companyId:onehrEmployment.companyId,terminatedOn:onehrEmployment.terminatedOn}).from(onehrEmployment).orderBy(asc(onehrEmployment.id));
  const reviews=await tx.select({row:onehrReview,reviewerEmploymentId:performanceReview.reviewerEmploymentId,closedAt:performanceReview.closedAt}).from(onehrReview).innerJoin(performanceReview,eq(performanceReview.id,onehrReview.reviewId)).where(and(eq(onehrReview.cycleId,cycleId),sql`app.assessment_review_participates(${onehrReview.reviewId})`));
  const seat=await chairState(tx);
  const library=kind==='library'?await tx.select().from(performanceKpiLibrary).orderBy(asc(performanceKpiLibrary.id)):[];
  const errors:string[]=[],seen=new Set<string>();
  const targets=new Map<string,{row:typeof onehrReview.$inferSelect;kpis:KPI[]}>();
  const catalogue:{existing:typeof performanceKpiLibrary.$inferSelect|undefined;data:typeof performanceKpiLibrary.$inferInsert}[]=[];
  const preview:{row:number;subject:string;title:string;action:'create'|'update'|'skip';note:string}[]=[];
  function resolveName<T extends {id:string;name:string}>(items:T[],value:string,label:string):T {
   const matches=items.filter(i=>i.id===value||i.name.toLowerCase()===value.toLowerCase());
   if(matches.length!==1)throw Error(`${label} must identify exactly one native record in your scope: ${value}.`);return matches[0];
  }
  function resolveEmployee(value:string,meant?:(e:(typeof employees)[number])=>boolean){
   let matches=employees.filter(e=>e.id===value||e.code===value);
   // a1412a3d — an Employee ID kept on Rehired names several periods of ONE person: the row means the one in this
   // cycle (or the active one), and anything still not unique is refused, never guessed.
   if(matches.length>1&&meant&&new Set(matches.map(e=>e.personId)).size===1){const narrowed=matches.filter(meant);if(narrowed.length===1)matches=narrowed;}
   if(matches.length!==1)throw Error(`Employee ID must identify exactly one employment in your scope: ${value}.`);return matches[0];
  }
  for(const [index,record] of records.entries()){
   try{
    if(kind==='targets'){
     const employee=resolveEmployee(importValue(record,'Employee ID','eid','id','staff id'),e=>reviews.some(r=>r.row.employmentId===e.id));
     const review=reviews.find(r=>r.row.employmentId===employee.id);
     const title=importValue(record,'KPI','KPI name');
     if(!review){preview.push({row:index+2,subject:employee.code??employee.id,title,action:'skip',note:'Not a participant in this cycle.'});continue;}
     if(review.closedAt)throw Error('A finalized assessment cannot be changed.');
     const key=`${review.row.reviewId}:${title}`;if(seen.has(key))throw Error('This employee and KPI occur more than once.');seen.add(key);
     const config=cycle.policy.bBands.find(b=>b.companyId===review.row.companyId);
     const definition=importKpiDefinition(record,config?'B':'A',config?.variant??'base');
     const wrongScale=scaleError(definition.scoring,definition.title);if(wrongScale)throw Error(wrongScale);
     const current=targets.get(review.row.reviewId)??{row:review.row,kpis:kpiSchema.array().parse(review.row.kpis)};
     const previous=current.kpis.find(k=>k.title===definition.title);
     if(previous?.locked||previous?.approvalChain?.some(a=>a.at)){preview.push({row:index+2,subject:employee.code??employee.id,title,action:'skip',note:'A moderator has already acted on this KPI.'});continue;}
     if(previous?.buKpiId){preview.push({row:index+2,subject:employee.code??employee.id,title,action:'skip',note:LINKED_KPI_REFUSAL});continue;}
     const matrix=importValue(record,'Matrix manager ID','Matrix manager employee id','matrix manager');
     const candidate=matrix?resolveEmployee(matrix,e=>!e.terminatedOn||e.terminatedOn>todayInKualaLumpur()):employees.find(e=>e.id===review.reviewerEmploymentId);
     if(matrix&&candidate&&(candidate.personId===employee.personId||candidate.terminatedOn&&candidate.terminatedOn<=todayInKualaLumpur()))throw Error('A matrix manager must be an active person other than the subject.');
     const barred=chairBarred(seat,review.row.employmentId,review.reviewerEmploymentId);
     const moderatorEmploymentId=candidate&&!barred.includes(candidate.id)&&candidate.personId!==employee.personId&&(!candidate.terminatedOn||candidate.terminatedOn>todayInKualaLumpur())?candidate.id:null;
     const next=kpiSchema.parse({...previous,id:previous?.id??randomUUID(),title:definition.title,category:definition.category,description:definition.description,weightBp:definition.weightBp,unit:definition.unit,scoring:definition.scoring,moderatorEmploymentId,moderatorSource:matrix?'matrix':'line',approvalChain:moderatorEmploymentId?[{employmentId:moderatorEmploymentId,actual:null,remark:'',at:null}]:[],setting:'approved',settingApprovals:[],settingRemark:'Agreed offline; imported by HR.',actual:previous?.actual??null,note:previous?.note??'',approvedActual:null,moderationRemark:'',locked:false});
     current.kpis=previous?current.kpis.map(k=>k.id===previous.id?next:k):[...current.kpis,next];targets.set(review.row.reviewId,current);
     preview.push({row:index+2,subject:employee.code??employee.id,title,action:previous?'update':'create',note:moderatorEmploymentId?'':barred.length?PM_CHAIR_UNMOD_WHY:'No moderator resolved. HR must assign one.'});
    }else{
     const groupValue=importValue(record,'Business Group','bg');
     const group=groupValue&&groupValue!=='*'?resolveName(companies,groupValue,'Business Group'):null;
     const companyValue=importValue(record,'Company','bu');
     const scope=companyValue&&companyValue!=='*'?resolveName(companies,companyValue,'Company'):null;
     if(!group&&!scope)throw Error('Specify a native Business Group or Company scope.');
     if(group&&scope){const [inside]=await tx.execute<{ok:boolean}>(sql`select app.is_company_descendant(${scope.id}::uuid,${group.id}::uuid) as ok`);if(!inside?.ok)throw Error('The company is outside the selected group.');}
     const deptValue=importValue(record,'Department','dept');
     const dept=deptValue&&deptValue!=='*'?resolveName(departments.filter(d=>!scope||d.companyId===scope.id),deptValue,'Department'):null;
     if(dept&&group){const [inside]=await tx.execute<{ok:boolean}>(sql`select app.is_company_descendant(${dept.companyId}::uuid,${group.id}::uuid) as ok`);if(!inside?.ok)throw Error('The department is outside the selected group.');}
     const tier=z.number().int().min(0).max(4).parse(Number(importValue(record,'Tier','Tier band','tier_n')||0));
     const grade=importValue(record,'Job Grade','jg').replace(/^JG\s*/i,'');const grades=grade&&grade!=='*'?[grade]:[],departmentIds=dept?[dept.id]:[];
     const config=cycle.policy.bBands.find(b=>b.companyId===(scope?.id??group?.id));
     const template=importKpiDefinition(record,config?'B':'A',config?.variant??'base',true);
     const key=JSON.stringify([group?.id??null,scope?.id??null,departmentIds,tier,grades,template.title]);if(seen.has(key))throw Error('This library scope and KPI occur more than once.');seen.add(key);
     const existing=library.find(l=>l.groupCompanyId===(group?.id??null)&&l.companyId===(scope?.id??null)&&l.tier===tier&&JSON.stringify(l.grades)===JSON.stringify(grades)&&JSON.stringify(l.departmentIds)===JSON.stringify(departmentIds)&&l.name===template.title);
     catalogue.push({existing,data:{tenantId:ctx.tenantId,companyId:scope?.id??null,groupCompanyId:group?.id??null,tier,grades,departmentIds,name:template.title,description:template.description,template,archivedAt:null}});
     preview.push({row:index+2,subject:scope?.name??group!.name,title:template.title,action:existing?'update':'create',note:''});
    }
   }catch(error){errors.push(`Row ${index+2}: ${error instanceof z.ZodError?error.issues.map(i=>i.message).join('; '):error instanceof Error?error.message:'Invalid row.'}`);}
  }
  // IDs for new KPI lines are generated at commit; the preview token closes over data and current revisions.
  const token=hash({cycleRevision:cycle.config.revision,csv,kind,preview,targets:[...targets].map(([id,r])=>({id,revision:r.row.revision})),catalogue:catalogue.map(r=>({data:r.data,id:r.existing?.id,revision:r.existing?.revision}))});
  const result={preview,errors,token,created:preview.filter(p=>p.action==='create').length,updated:preview.filter(p=>p.action==='update').length,skipped:preview.filter(p=>p.action==='skip').length,applied:false};
  if(expectedPreview===undefined)return result;
  if(errors.length)throw Error(`Import rejected; no changes applied. ${errors.slice(0,10).join(' ')}`);
  if(expectedPreview!==token)throw Error('The roster, catalogue or cycle changed. Preview this import again.');
  for(const [reviewId,target] of targets){
   const current=await loadReview(tx,reviewId,true);revision(current.row.revision,target.row.revision);
   await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${reviewId},0))`);
   if(current.native.closedAt)throw Error('An assessment was finalized. Preview the import again.');
   await touchReview(tx,reviewId,{kpis:target.kpis});
   // The event log is read by administrators: which KPIs came in, never the figures or remarks on them.
   const kpiIds=target.kpis.map(k=>k.id);
   await audit(tx,ctx,reviewId,'kpis-imported',{employmentId:current.row.employmentId,kpiIds,count:kpiIds.length});
  }
  for(const row of catalogue){
   if(row.existing)await tx.update(performanceKpiLibrary).set({...row.data,revision:row.existing.revision+1}).where(eq(performanceKpiLibrary.id,row.existing.id));
   else await tx.insert(performanceKpiLibrary).values(row.data);
  }
  await audit(tx,ctx,cycleId,kind==='targets'?'kpi-import-completed':'kpi-library-imported',{created:result.created,updated:result.updated,skipped:result.skipped});
  return {...result,applied:true};
 });
}

export async function availableKpiLibraryTx(tx:Tx,r:Awaited<ReturnType<typeof loadReview>>) {
 const grade=r.row.grade.replace(/^JG\s*/i,''),n=Number(grade),index=r.cycle.policy.framework.findIndex(f=>/^\d+$/.test(grade)?n>=f.gradeMin&&n<=f.gradeMax:f.letters.includes(grade)||f.letters.includes('*'));
 const rows=await tx.select().from(performanceKpiLibrary).where(and(isNull(performanceKpiLibrary.archivedAt),
  sql`(${performanceKpiLibrary.companyId} is null or ${performanceKpiLibrary.companyId}=${r.row.companyId}::uuid)`,
  sql`(${performanceKpiLibrary.groupCompanyId} is null or app.is_company_descendant(${r.row.companyId}::uuid,${performanceKpiLibrary.groupCompanyId}))`,
  sql`(cardinality(${performanceKpiLibrary.grades})=0 or ${grade}=any(${performanceKpiLibrary.grades}))`,
  sql`(${performanceKpiLibrary.tier}=0 or ${performanceKpiLibrary.tier}=${index+1})`,
  sql`(cardinality(${performanceKpiLibrary.departmentIds})=0 or exists(select 1 from app.onehr_assignment a where a.employment_id=${r.row.employmentId}::uuid and a.department_id=any(${performanceKpiLibrary.departmentIds}) and a.valid_from<=${todayInKualaLumpur()}::date and (a.valid_to is null or a.valid_to>${todayInKualaLumpur()}::date) and a.superseded_at is null))`,
 )).orderBy(asc(performanceKpiLibrary.name),asc(performanceKpiLibrary.id));
 const mechanism=r.cycle.policy.bBands.some(b=>b.companyId===r.row.companyId)?'B':'A';
 const priorRows=await tx.select({kpis:onehrReview.kpis}).from(onehrReview).innerJoin(reviewCycle,eq(reviewCycle.id,onehrReview.cycleId)).where(and(eq(onehrReview.employmentId,r.row.employmentId),sql`${reviewCycle.periodEnd}<${r.cycle.native.periodEnd}::date`)).orderBy(desc(reviewCycle.periodEnd),asc(onehrReview.reviewId));
 const previous=new Map<string,KPI['scoring']>();for(const row of priorRows)for(const k of kpiSchema.array().parse(row.kpis))if(!previous.has(k.title))previous.set(k.title,k.scoring);
 return rows.map(row=>({id:row.id,revision:row.revision,...kpiLibraryTemplateSchema.parse(row.template)})).filter(row=>row.scoring.mechanism===mechanism).map(row=>{const defaults=defaultLibraryScoring(row,previous.get(row.title));return {...row,defaultScoring:defaults.scoring,numberSource:defaults.numberSource};});
}

/** HR fills one shared company KPI. Acted-on lines are reported and never overwritten. */
export async function fillAssessmentCompanyKpi(ctx:SessionContext,cycleId:string,raw:unknown,expectedPreview?:string) {
 const input=z.object({companyId:uuid.nullable(),title:z.string().trim().min(1).max(300),actual:z.number().finite(),note}).parse(raw);
 return withPerformanceTenant(ctx,async tx=>{
  const cycle=await loadCycle(tx,cycleId,true);await requireAdmin(tx,cycleId);if(!(await loadKpiAdminAccess(tx,ctx,cycleId)).admin('pm.bu_kpi'))throw Error(ADMIN_REFUSAL);
  if(!['open','calibration'].includes(cycle.native.status)||!ratedPerformance(cycle.policy))throw Error('Company KPI results require an open performance results cycle.');
  if(input.companyId){const [scope]=await tx.execute<{ok:boolean}>(sql`select app.onehr_admin(${input.companyId}::uuid) as ok`);if(!scope?.ok)throw Error('Company outside your scope.');}
  const rows=await tx.select().from(onehrReview).where(and(eq(onehrReview.cycleId,cycleId),sql`app.assessment_review_participates(${onehrReview.reviewId})`,input.companyId?eq(onehrReview.companyId,input.companyId):undefined)).orderBy(asc(onehrReview.reviewId)).for('update');
  const preview:{reviewId:string;kpiId:string;employee:string;action:'fill'|'skip';reason:string}[]=[],changes:{row:typeof onehrReview.$inferSelect;kpis:KPI[]}[]=[];
  for(const row of rows){
   const kpis=kpiSchema.array().parse(row.kpis);if(!kpis.some(k=>k.title===input.title))continue;
   const review=await loadReview(tx,row.reviewId);let changed=false;
   const next=kpis.map(k=>{
    if(k.title!==input.title)return k;
    const reason=review.native.closedAt?'Finalized assessment.':k.locked?'KPI is already locked.':k.approvalChain?.some(a=>a.at)?'A moderator has already acted.':!k.hrOwned&&(k.actual!=null||k.note)?'The employee has already answered this KPI.':scaleError(k.scoring,k.title)??'';
    preview.push({reviewId:row.reviewId,kpiId:k.id,employee:review.native.name,action:reason?'skip':'fill',reason});
    if(reason)return k;changed=true;
    return {...k,hrOwned:true,actual:input.actual,approvedActual:input.actual,note:input.note,moderationRemark:input.note,locked:true,setting:'approved' as const};
   });
   if(changed)changes.push({row,kpis:next});
  }
  if(!preview.length)throw Error('No matching KPI lines were found in this cycle and company scope.');
  const token=hash({input,cycleRevision:cycle.config.revision,preview,revisions:changes.map(c=>[c.row.reviewId,c.row.revision])});
  if(expectedPreview===undefined)return {preview,token,applied:false};
  if(expectedPreview!==token)throw Error('The assessments changed. Preview the company KPI fill again.');
  for(const {row,kpis} of changes){
   await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${row.reviewId},0))`);
   const final=scorecard(kpis,cycle.policy,row.companyId,true);
   await touchReview(tx,row.reviewId,{kpis,...(row.resultsSubmittedAt&&final.score!=null?{managerPerformance:final.band,managerScore:String(final.score)}:{})});
   // Any administrator may read this event: whose card and which lines, never a result, score or remark.
   const kpiIds=preview.filter(p=>p.reviewId===row.reviewId&&p.action==='fill').map(p=>p.kpiId);
   await audit(tx,ctx,row.reviewId,'company-kpi-filled',{employmentId:row.employmentId,kpiIds,count:kpiIds.length});
  }
  return {preview,token,applied:true};
 });
}

/** HR may correct an unstarted profile; neither submitted answers nor a private saved answer is discarded. */
export async function assignAssessmentProfile(ctx:SessionContext,reviewId:string,expected:number,profileId:string) {
 uuid.parse(profileId);
 return withPerformanceTenant(ctx,async tx=>{
  const r=await loadReview(tx,reviewId,true);await requireAdmin(tx,r.row.cycleId);revision(r.row.revision,expected);
  if(await isSelf(tx,r.row.employmentId))throw Error('Ask another administrator to assign your competency profile.');
  if(!r.cycle.policy.modules.tm||!['open','calibration'].includes(r.cycle.native.status))throw Error('Open a cycle with competency assessment enabled.');
  const [started]=await tx.execute<{yes:boolean}>(sql`select app.assessment_competency_started(${reviewId}::uuid) as yes`);
  if(started?.yes)throw Error('This competency assessment has started. Preserve the existing answers and assignments.');
  const profile=r.cycle.policy.profiles.find(p=>p.id===profileId&&p.active!==false&&(p.companyId==null||p.companyId===r.row.companyId));
  if(!profile)throw Error('Choose an available profile for this company.');
  const competencies=technicalProfilePlan(profile,r.cycle.policy.skills??[]).map(s=>({...s,self:null,manager:null,selfRemark:'',managerRemark:''}));
  await touchReview(tx,reviewId,{competencies,profileId,profileMatch:'assigned'});
  await audit(tx,ctx,reviewId,'competency-profile-assigned',{previousProfileId:r.row.profileId,profileId,statements:competencies.map(s=>s.id)});
 });
}
