/**
 * The Performance pack's tool contracts (AI-native rebuild, phase 4 slice P4-1 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * Two reads of the person's own My Performance page (/me/performance, reached from the Performance & Talent row), each
 * through the one owner that page renders:
 *  - performance.own_goals wraps `myGoals`: the caller's own goals, as where each stands, its cycle and its due date;
 *  - performance.own_check_ins wraps `myCheckIns`: the caller's own one-to-one meetings, as the day and where each stands.
 * Both owners answer as the caller, under row-level security, with the caller's own employments only. Both are about
 * the caller alone, so their audience is `self`.
 *
 * Performance content is sensitive. Never sent: a goal's description, measure, target, weight or progress figure, the
 * notes of a meeting, the manager's or anyone's name, and every record id. A goal's title and a cycle's name are typed
 * wording, held (`minimum`) and passed through the sensitive-label screen, so they leave as placeholders the person
 * sees restored.
 *
 * The person's own reviews (`myReviews`) stay pending: the owner returns the newer Performance & Talent reviews beside
 * the standard ones with no way to tell them apart, and those keep the status they opened with until their cycle
 * closes; the page tells them apart with a second owner (`onehrAssignments`). No rating, score or class is offered.
 *
 * Server-only, like `./service`; packs/register-tools.ts is the one importer.
 */
import {z} from 'zod';
import {registerPackTools,defineTool,type ToolContract,type ToolField,type ToolInternalRule} from '../../core/tool-contract';
import type {DisclosureClass,FieldType} from '../../core/semantic-model/types';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {myCheckIns,myGoals,type CheckinRow,type GoalRow} from './service';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<ToolField,'values'|'of'|'screen'>>={}):ToolField=>
 ({name,type,disclosure,meaning,...extra});

export const GOAL_STATUSES=Object.freeze(['active','achieved','missed','dropped'] as const);
export const CHECK_IN_STATUSES=Object.freeze(['scheduled','completed','cancelled'] as const);
/** The most goals, and the most check-ins, one read lists. */
export const OWN_GOALS_MAX=50;
export const OWN_CHECK_INS_MAX=50;

const ISO_DATE=/^\d{4}-\d{2}-\d{2}$/;
const dateOf=(value:unknown):string|null=>typeof value==='string'&&ISO_DATE.test(value)?value:null;
const textOf=(value:unknown):string|null=>typeof value==='string'&&value.trim()!==''?value:null;

/** The caller's own goals, in the owner's order (newest first), as performance.own_goals describes them. */
export function ownGoals(rows:readonly GoalRow[],today:string){
 return rows.slice(0,OWN_GOALS_MAX).map(goal=>{
  const dueOn=dateOf(goal.dueOn);
  return {title:textOf(goal.title),status:goal.status,cycle:textOf(goal.cycleName),dueOn,overdue:goal.status==='active'&&dueOn!==null&&dueOn<today};
 });
}
/** The caller's own check-ins, in the owner's order (latest day first), as performance.own_check_ins describes them. */
export function ownCheckIns(rows:readonly CheckinRow[]){
 return rows.slice(0,OWN_CHECK_INS_MAX).map(checkIn=>({scheduledOn:dateOf(checkIn.scheduledOn),status:checkIn.status}));
}

const ownGoalsTool=defineTool({
 name:'performance.own_goals',pack:'performance',effect:'read',
 purpose:'The caller\'s own goals, newest first, at most fifty: where each stands (active, achieved, missed or dropped), its cycle, its due date and whether it is past due while still active. No description, measure, target, weight or progress figure.',
 owner:'packs/performance/service.ts#myGoals',ownerFunction:myGoals,
 input:z.strictObject({}),
 call:async(owner,ctx)=>{const rows=await owner(ctx);return {goals:ownGoals(rows,todayInKualaLumpur()),moreGoals:rows.length>OWN_GOALS_MAX};},
 output:{shape:'object',audience:'self',fields:[
  f('goals','list','full','The caller\'s own goals, newest first, at most fifty.',{of:[
   f('title','label','minimum','The goal, as its owner worded it.',{screen:'sensitive_label'}),
   f('status','enum','full','Where the goal stands.',{values:GOAL_STATUSES}),
   f('cycle','label','minimum','The review cycle the goal belongs to; none for a goal outside any cycle.',{screen:'sensitive_label'}),
   f('dueOn','date','minimum','When the goal is due.'),
   f('overdue','boolean','full','Whether it is still active after its due date.')]}),
  f('moreGoals','boolean','full','Whether the caller has more goals than are listed.')]},
});

const ownCheckInsTool=defineTool({
 name:'performance.own_check_ins',pack:'performance',effect:'read',
 purpose:'The caller\'s own one-to-one check-ins with their manager, latest day first, at most fifty: the day of each and whether it is scheduled, completed or cancelled. No notes and no names.',
 owner:'packs/performance/service.ts#myCheckIns',ownerFunction:myCheckIns,
 input:z.strictObject({}),
 call:async(owner,ctx)=>{const rows=await owner(ctx);return {checkIns:ownCheckIns(rows),moreCheckIns:rows.length>OWN_CHECK_INS_MAX};},
 output:{shape:'object',audience:'self',fields:[
  f('checkIns','list','full','The caller\'s own check-ins, latest day first, at most fifty.',{of:[
   f('scheduledOn','date','minimum','The day of the check-in.'),
   f('status','enum','full','Whether it is scheduled, completed or cancelled.',{values:CHECK_IN_STATUSES})]}),
  f('moreCheckIns','boolean','full','Whether the caller has more check-ins than are listed.')]},
});

export const PERFORMANCE_TOOLS:readonly ToolContract[]=Object.freeze([ownCheckInsTool,ownGoalsTool]);

/** Facade functions that are not tools, by name with the reason (see LEAVE_TOOL_INTERNAL): there is no pattern form. */
export const PERFORMANCE_TOOL_INTERNAL:readonly ToolInternalRule[]=Object.freeze([
 {reason:'A composition variant: it runs only inside a transaction its caller already holds, so no tool call can run it on its own.',names:[
  'acknowledgeOnehrPlanTx','acknowledgeReviewTx','addOnehrEvidenceTx','approveGoalTx','approveOnehrScorecardTx','archiveUnitExclusionPanelRowsTx',
  'assertStandardCycleTx','assessmentParticipantsTx','assessmentReminderRecipientsTx','assessmentReviewTaskRecipientsTx','assignOnehrPanelTx',
  'calibrationAssignableCycleTx','cancelCheckInTx','changeAssessmentPanelStateTx','commentAssessmentCareerProfileTx','completeCheckInTx',
  'configureAssessmentCycleTx','confirmOnehrPerformanceTx','editAssessmentDevelopmentGoalTx','ensureAssessmentCycleReviewTx',
  'getAssessmentTalentPositionTx','getAssessmentTalentRemarkTx','getOnehrCalibrationTx','getOnehrFeedbackTx','getOnehrReviewTx',
  'initializeOnehrCycleTx','linkAssessmentAttachmentTx','lockOnehrCalibrationTx','moderateOnehrKpiTx','moveUnitExclusionKpiLinesTx',
  'onehrAttachmentSubjectTx','onehrReportResultsTx','onehrRewardResultTx','onehrRewardResultsTx','ownPerformanceAcknowledgementChoicesTx',
  'ownPerformanceWorkStatusesTx','performanceAnalysisSourceTx','performanceWorkspaceTx','prepareAssessmentClosureTx',
  'prepareAssessmentEvidenceFileTx','prepareAssessmentKpiFileTx','previewAssessmentParticipantsTx','readCheckInCancellationSourceTx',
  'readCheckInCompletionPlanTx','readCheckInSchedulingPlanTx','readGoalApprovalSourceTx','readOwnOnehrPlanAcknowledgementSourceTx',
  'readOwnReviewAcknowledgementSourceTx','reviewOnehrPlanTx','saveAssessmentCareerProfileTx','saveAssessmentDraftTx',
  'saveOnehrCalibrationTx','saveOnehrKpiCheckInTx','saveOnehrKpisTx','saveOnehrPlanTx','scheduleCheckInTx','snapshotAssessmentParticipantsTx',
  'submitAssessmentModerationTx','submitOnehrCompetenciesTx','unitExclusionPlanTx']},
 {reason:'A query fragment or its reader for a shared one-statement bundle (core/account-task-bundle.ts, core/pre-salary/before-payroll-bundle.ts); it is not a read on its own.',names:[
  'managerPendingReviewsBundleSql','managerPendingReviewsFromBundle','myReviewsChecklistBundleSql','myReviewsChecklistFromBundle',
  'pendingOnehrFeedbackTaskBundleSql','pendingOnehrFeedbackTasksFromBundle','pendingPerformanceTasksBundleSql','pendingPerformanceTasksFromBundle',
  'pendingStandardFeedbackTaskBundleSql','pendingStandardFeedbackTasksFromBundle']},
]);

registerPackTools({pack:'performance',contracts:PERFORMANCE_TOOLS,internal:PERFORMANCE_TOOL_INTERNAL});
