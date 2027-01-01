import { withProfileFollowTx } from '../performance/onehr/profile-change-store';
import { lockAccessConfigurationReadTx } from '../../core/access-configuration-lock';
// Kernel and physical worker consumers enter Rewards through its public boundary.
export {rewardPlanReviewsJobHandler} from './review-plans-job';
export {rewardPersonHistoryJobHandler} from './person-history-worker';
export {rewardCycleRefreshJobHandler} from './cycle-refresh-job';
export {rewardDataSyncJobHandler} from './data-sync-job';
// 36a2e10b + a40dcebd: the Branch performance rating table and Data Centre YER Branch (migration 8290).
export {rewardBranchRecalcJobHandler,rewardBranchRatingsView,saveRewardBranchRatings,copyRewardBranchRatings,previewRewardBranchRatingUpload,
 rewardYerBranchView,rewardYerTemplate,previewRewardYerUpload,saveRewardYerBranches,copyRewardYerBranches,RewardBranchError,REWARD_YER_PAGE_SIZE,
 // 6035dd7a: the headcount side panel.
 rewardBranchHeadcountPeople,REWARD_BRANCH_HEADCOUNT_PAGE_SIZE} from './branch-ratings';
export type {RewardBranchRatingsView,RewardBranchRatingRow,RewardYerView,RewardYerRow,RewardYerFilter,RewardBranchRatingInput,
 RewardBranchCount,RewardBranchHeadcountKind,RewardBranchHeadcountPage,RewardBranchHeadcountPerson,RewardBranchIneligibleReason} from './branch-ratings';
export {rewardErCaseUploadJobHandler} from './er-case-upload-job';
export {runRewardPlanCompanyTick} from './review-plans-outbox';
import { applyRewardCell, parseRewardCellValue, rewardCellSuggestion, type RewardCellField } from './review-cell';
import { recordRewardPersonHistoryTx } from './person-history';
import { formatMoney } from '../../lib/money';
import { pgErrorChain, pgSqlState } from '../../lib/db-error';
import { emptyRewardPreparation, REWARD_PREPARATION_STEPS } from './preparation-model';
import {aiCentreActivity} from '../../lib/ai/centre-activity';
import {assertAiCentreRunningTx} from '../../core/ai-centre-control';
import {rewardArchitectureForSourceTx,rewardArchitectureSourceSchema} from './architecture-source';
import {settleReadGroup} from '../../lib/settle-read-group';
import {advisorNeedsOverrideReason} from './advisor-model';
import {calculateUploadedRewards} from './uploaded-awards-model';
import {assertRewardCapabilityTx,assertRewardWritableTx} from './access-policy';
import {personnelGroupingReadinessTx} from '../../core/personnel-quality';
import {employedByCompanyDuring} from '../../core/employment-company';
import {mobileRewardPersonBlock} from './mobile-review-projection';
import {rewardRefreshCategories,rewardRefreshedFacts,rewardSourceChangeCounts,rewardSourceChanges,type RewardRefreshCategory,type RewardSourceChange,type RewardSourceLeaver} from './source-changes';
import type { Tx as AiReadTx } from '../../db/client';
import { withCanonicalAiReadTx } from '../../core/ai-read-transaction';
import { actorDisplayNameSql } from '../../core/actor-display-names';
import {withModulePresentationRead} from '../../core/module-presentation-read';
import { lockAccessConfigurationWriteTx } from '../../core/access-configuration-lock';
import { isAdmin } from '../../lib/authz-model';
import { isDeepStrictEqual } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { type AnyColumn, and, asc, desc, eq, inArray, isNull, lte, or, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../db/client';
import { actorOf, appendEvent, appendEvents } from '../../db/events';
import { appUser, assignment, businessUnit, company, compensation, domainEvent, employment, jobGrade, movementEventType, payrollBatch, payrollInput, performanceReview, reviewCycle, person, rewardCalendar, rewardCycle, rewardDecision, rewardEntry, rewardMember, rewardUnit, rewardGovernance, rewardGovernanceHistory, rewardSeniorEvidence, rewardGovernancePublic, rewardSeniorAward } from '../../db/schema';
import { assertModuleGate, withRewardsTenant } from '../../core/module-gate';
import { setCompensation } from '../../core/comp';
import { setEmploymentGrade } from '../../core/org';
import { lockLeaveDependencyConfigurationTx, lockLeaveDependenciesTx } from '../../core/leave-dependency-lock';
import { setPayrollInput } from '../payroll/service';
import { todayInKualaLumpur } from '../../lib/hr-date';
import type { PackTaskItem } from '../../lib/assigned-work';
import { calculateRewards, ratio, increase, payWindowReasons, type CalculatedEntry, type RewardMultiplierSuggestion } from './engine';
import { analyticsTotals, emptyAnalyticsTotals, type AnalyticsRow } from './analytics-model';
import {approvedPlanPolicyTx} from './plan-configuration';
import {latestConfirmedPatTx} from './pat-inputs';
import type {PatVersion} from './setup-query-owner';
import {setupAuthority,setupLock} from './setup-data';
import {assertRewardConfigReviewed,recordRewardConfigChangeTx,rewardConfigSummary,rewardConfigSummaryDigest,type RewardConfigSummary} from './config-change';
import {setupYear} from './setup-model';
import {pinRewardLimitsOnSubmitTx,pinRewardOffcycleLimitsOnSubmitTx,rewardLimitsForUnitTx,rewardOffcycleLimitsTx,rewardOffcycleLimitsFrom,rewardUnitLimitsFrom} from './limit-controls';
import { emptyGovernance, effectiveRewardPolicy, poolStatus, unitInputSchema, confirmedSeniorAwards, seniorGrade, maySeeSeniorAmounts, redactPatPolicy, seniorAwardSchema, governanceBasis,governanceHistoryProjection,seniorSourceFingerprint,type RewardPublicGovernance,type RewardGovernance, type SeniorAward } from './governance-model';
import { assertRewardPolicyGrids } from './policy-grid-validation';
import { onehrRewardResultTx, onehrRewardResultsTx } from '../performance/service';
import { decisionActorRole, exclusionWindowOutsideYear, factsFromOnehr, isSeniorPlanMember, returnedState, rewardCalibrationPreselect, rewardCaseUndecided, rewardNormalisedGrade, type RewardReturnTarget, type RewardGradeLabel, type RewardGradeCheck } from './model';
import {rewardPolicyForReviewTx} from './policy-groups';
import { deriveConfidentialityTx, sourceWithFloor } from './confidentiality';
import {governanceProjection} from './governance-projection';
import {planRewardDataUpdate,rewardDataStage,rewardRosterBlockedMessage,rewardSourceRosterSchema} from './data-update';
import {rewardDataAsAt,type RewardUnitSyncState,type RewardYearDataState} from './data-sync-model';
export {rewardCompanyExclusions,changeRewardCompanyExclusion,rewardPolicyHistory,rewardPolicyHiddenCount} from './shared-governance';
export type {RewardCompanyExclusion,RewardPolicyHistory} from './shared-governance';
export {rewardPolicyMemberships,rewardPolicyTaken,saveRewardPolicyGroup,listRewardPolicyGroups,rewardSharedPolicyChoices,rewardPolicyGroupUsage,RewardPolicyGroupError} from './policy-groups';
export type {RewardPolicyTaken,RewardSharedChoice,RewardPolicySummary} from './policy-groups';
import { calculateOffcycle, offcyclePayPosition, offcycleBudgetYear, offcycleMidyearOpen, offcycleReturnSeat, offcycleRoute, offcycleTransition, offcycleUnitYearEndExclusion, offcycleEntryEffectiveFrom, type OffcycleBalance } from './offcycle';
import { rewardOffcycleBlockedWindow, rewardOffcycleEcGrade, type RewardOffcycleRules } from './organisation-offcycle';
import { belowConfidentialityFloor, rewardDataChangeUnchecked, REWARD_DATA_CHECK_FIGURES, rewardLumpPlanSwitchAllowed, rewardLumpPlanOn, REWARD_LUMP_PLAN_STAGES, bpSchema, canEditStage, defaultPolicy, emptyFacts, emptyRecommendation, factsSchema, isoDateSchema, offcycleReasonCategories, policySchema, recommendationSchema, rewardRoles, roleChangeSchema, transition, visibleEntry, type Recommendation, type RewardEntry, type RewardFacts, type RewardPolicy, type RewardRole, type RewardSource } from './model';

import { emptyRewardCalendar, rewardCalendarSchema, rewardDaysUntil, rewardNextSeat, rewardRouteProgress, rewardStageDue, rewardStageSeat, rewardStageStep, type RewardCalendarValues, type RewardRouteStep } from './calendar';
export { rewardCalendarStages, rewardOffcycleSlaStages, emptyRewardCalendar, rewardDueWording, rewardNextSeat, rewardRouteProgress } from './calendar';
export type { RewardCalendarValues, RewardCalendarStage, RewardOffcycleSlaStage, RewardRouteStep } from './calendar';
import {changeRewardMember} from './maintenance';
import {rewardCatchUpMode,rewardMeritBinding,withBoundMerit,type RewardMeritFacts} from './merit-binding';
import {withBranchTable} from './branch-ratings-model';
export {rewardAccessCompanies,rewardAccessSingleAdminCompanies,rewardAccessRequests,decideRewardAccessRequest,rewardAccessAdministration,previewRewardAccessChange,saveRewardAccessChange,rewardDeletionEligibility,deleteRewardReview,RewardMaintenanceError} from './maintenance';
export type {RewardAccessRequest,RewardAccessChange,RewardAccessAdministration,RewardDeletionReason} from './maintenance';
export {previewRewardAccessBatch,saveRewardAccessBatch,previewRewardAccessCopy} from './maintenance';
export type {RewardAccessBatch,RewardAccessCopyProposal} from './maintenance';
import { wholeGroupCoverageTx,activeRewardLogin,missingRewardRoles,rewardRequiredRoles,rewardRoleLabels,rewardUnitCoverage} from './coverage';
export {rewardRoleLabels,rewardRequiredRoles,rewardUnitCoverage} from './coverage';
export type {RewardUnitCoverage,RewardRoleCoverage} from './coverage';
export { rewardNavigation, rewardMenuDestinations } from './access-policy';
/** cd72f915 — required-role coverage for the configuration list's "roles missing" badge (same predicate as submission). */
export async function rewardCoverageForUnits(ctx: SessionContext, unitIds: string[]) { return withRewardsTenant(ctx, tx => rewardUnitCoverage(tx, unitIds)); }

export { calculateRewards } from './engine';
export { defaultPolicy } from './model';
/** 37f82412 — Group Rewards, CTRO and EC see the full review; every other seat gets the simplified approver view. */
export const rewardFullView = (roles: readonly RewardRole[]) => roles.some(role => role === 'gr' || role === 'ctro' || role === 'ec');
export class RewardError extends Error { constructor(message: string) { super(message); this.name = 'RewardError'; } }
const idSchema = z.uuid();
// Board 5785648f (owner, 2 December 2026): every Reward Desk screen shows a Business Unit by its name, falling back to
// its code, never the short label (the earlier label-first display read as "GCHCE").
const businessUnitDisplayName = sql<string>`coalesce(nullif(trim(${businessUnit.name}),''),${businessUnit.code})`;
const moneyToCents = (v: string) => Math.round(Number(v) * 100);
// b945f0cc: the recorded year-end exclusion is an outcome of the final approval, not a reviewed input.
const digestOffcycle = (details: typeof rewardUnit.$inferSelect['offcycle']) => { if (!details) return details; const { yearEndExclusion: _exclusion, ecFromGrade: _ec, ...reviewed } = details; return reviewed; };
export const rewardReviewDigest = (unit: typeof rewardUnit.$inferSelect, entries: RewardEntry[]) => createHash('sha256').update(JSON.stringify({ policy: unit.policy, kind: unit.kind, parentUnitId: unit.parentUnitId, offcycle: digestOffcycle(unit.offcycle),uploadedAwardDigest:unit.uploadedAwardDigest, entries: [...entries].sort((a, b) => a.id.localeCompare(b.id)).map(e => ({ id: e.id, source: e.source, facts: e.facts, recommendation: e.recommendation })) })).digest('hex');
const digest=rewardReviewDigest;

async function rolesFor(tx: Tx, unitId: string): Promise<RewardRole[]> {
  const result = await tx.execute<{ role: RewardRole }>(sql`select app.reward_roles(${unitId}::uuid) as role`);
  return result.map(r => r.role);
}
/** Reads are internal calculation inputs; outbound projections below redact private facts by role. */
async function governanceStateTx(tx:Tx,unitId:string):Promise<RewardGovernance|null>{
 const [ready]=await tx.execute<{ready:boolean}>(sql`select to_regclass('public.reward_governance') is not null as ready`);
 if(!ready?.ready)return null;
 const [row]=await tx.select().from(rewardGovernance).where(eq(rewardGovernance.unitId,unitId));
 return row?.state??null;
}
async function governancePublicTx(tx:Tx,unitId:string):Promise<RewardPublicGovernance|null>{
 const [ready]=await tx.execute<{ready:boolean}>(sql`select to_regclass('public.reward_governance_public') is not null as ready`);if(!ready?.ready)return null;
 const [row]=await tx.select().from(rewardGovernancePublic).where(eq(rewardGovernancePublic.unitId,unitId));return row?.snapshot??null;
}
async function seniorAwardsTx(tx:Tx,unitId:string,posting=false):Promise<Record<string,SeniorAward>>{
 const [ready]=await tx.execute<{ready:boolean}>(sql`select to_regclass('public.reward_senior_award') is not null as ready`);if(!ready?.ready)return {};
 if(posting){const [row]=await tx.execute<{awards:Record<string,SeniorAward>}>(sql`select app.reward_senior_awards_for_post(${unitId}::uuid) as awards`);return row?.awards??{};}
 return Object.fromEntries((await tx.select().from(rewardSeniorAward).where(eq(rewardSeniorAward.unitId,unitId))).map(row=>[row.entryId,row.award]));
}
async function projectGovernanceTx(tx:Tx,ctx:SessionContext,unitId:string,state:RewardGovernance,delegated=false){
 const [unit]=await tx.select().from(rewardUnit).where(eq(rewardUnit.id,unitId)),entries=await tx.select().from(rewardEntry).where(eq(rewardEntry.unitId,unitId)).orderBy(asc(rewardEntry.id));
 const policy=effectiveRewardPolicy(unit.policy,state),result=calculateRewards(entries,policy,{poolStatus:poolStatus(state),seniorAwards:confirmedSeniorAwards(state,entries)});
 const snapshot:RewardPublicGovernance={status:poolStatus(state),pools:{standard:result.budgets.standard.bonusPoolCents,h:result.budgets.h.bonusPoolCents},targetMonthsBp:policy.targetMonthsBp,multiplierBp:policy.bonusStructure==='branch'?10000:policy.multiplierBp,branchRatings:policy.branchRatings,selectionConfirmed:!!state.selection?.confirmedBy,previousPools:state.previousPools,basis:governanceBasis(unit.policy,entries)};
 await tx.insert(rewardGovernancePublic).values({tenantId:ctx.tenantId,unitId,snapshot}).onConflictDoUpdate({target:rewardGovernancePublic.unitId,set:{snapshot}});
 // Derived amount projection has stricter SELECT custody than the public budget snapshot.
 await tx.delete(rewardSeniorAward).where(eq(rewardSeniorAward.unitId,unitId));
 for(const [entryId,award]of Object.entries(state.awards))await tx.insert(rewardSeniorAward).values({tenantId:ctx.tenantId,unitId,entryId,award});
 // 44c00a5d: a delegated (seatless) set-up save records the basis through the owner path (migration 8080).
 if(delegated)await tx.execute(sql`select app.reward_full_config_record_pat_basis(${unitId}::uuid,${snapshot.basis},${result.budgets.standard.bonusPayrollCents}::bigint,${result.budgets.h.bonusPayrollCents}::bigint)`);
 else await tx.execute(sql`select app.reward_record_pat_basis(${unitId}::uuid,${snapshot.basis},${result.budgets.standard.bonusPayrollCents}::bigint,${result.budgets.h.bonusPayrollCents}::bigint)`);
}
async function saveGovernanceTx(tx:Tx,ctx:SessionContext,unitId:string,before:RewardGovernance|null,after:RewardGovernance,kind:string,reason:string,resetToDraft=false){
 const actor=idSchema.parse(ctx.userId);
 if(before?.preparation?.state==='released'&&after.preparation?.state==='released'&&!isDeepStrictEqual(before,after))throw new RewardError('Unit set-up is locked. Request a controlled change and give a reason.');
 await tx.insert(rewardGovernance).values({tenantId:ctx.tenantId,unitId,state:after}).onConflictDoUpdate({target:rewardGovernance.unitId,set:{state:after,updatedAt:new Date()}});
 await tx.insert(rewardGovernanceHistory).values({tenantId:ctx.tenantId,unitId,actorId:actor,kind,reason,before,after});
 if(resetToDraft)await tx.update(rewardUnit).set({status:'draft',approvedDigest:null}).where(eq(rewardUnit.id,unitId));
 const [savedUnit]=await tx.select({policy:rewardUnit.policy}).from(rewardUnit).where(eq(rewardUnit.id,unitId));
 await tx.update(rewardUnit).set({policy:{...savedUnit.policy,unitGovernanceDigest:createHash('sha256').update(JSON.stringify(after)).digest('hex')}}).where(eq(rewardUnit.id,unitId));
 await projectGovernanceTx(tx,ctx,unitId,after);
 await touch(tx,unitId);
 // Monetary before/after is retained in the private history, never generic notification payloads.
 await stamp(tx,ctx,unitId,kind,{privateHistory:true});
}
function governanceAuthority(unit:typeof rewardUnit.$inferSelect,roles:RewardRole[],revision:number){
 assertRevision(unit,revision);assertUnlocked(unit);
 if(unit.kind!=='annual'||!roles.includes('gr'))throw new RewardError('Group Rewards access to a draft annual review is required.');
}
/** One change-log row and co-administrator notice for a review set-up decision (board 60f1fdcd). Lines name the
 * decision, never an amount; rows about named reviewees carry their entries so the reviewee never sees them. */
async function recordGovernanceChangeTx(tx:Tx,ctx:SessionContext,unit:typeof rewardUnit.$inferSelect,area:'exemption'|'senior'|'preparation',action:string,item:string,reason:string,lines:{key:string;label:string;before:string|null;after:string|null}[],entryIds:string[]=[],summary?:RewardConfigSummary){
 const [label]=await tx.execute<{name:string|null}>(sql`select legal_name as name from company where id=${unit.companyId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
 const itemLabel=`${item} · ${label?.name??'Review'} ${unit.policy.year}`;
 await recordRewardConfigChangeTx(tx,ctx,{area,action,itemId:unit.id,itemLabel,companyIds:[unit.companyId],versionRef:String(unit.revision),reason,summary:summary??rewardConfigSummary({area,itemLabel,lines}),subjectUnitId:entryIds.length?unit.id:null,subjectEntryIds:entryIds});
}
function reasonForGovernance(reason:string){return z.string().trim().min(10).max(2000).parse(reason);}
export async function getRewardUnitGovernance(ctx:SessionContext,unitId:string){
 return withRewardsTenant(ctx,async tx=>{
  const {unit,roles,entries,seniorAmounts}=await load(tx,unitId),state=await governanceStateTx(tx,unitId),publicState=await governancePublicTx(tx,unitId),effective=effectiveRewardPolicy(unit.policy,state),awardProjection=await seniorAwardsTx(tx,unitId);
  const calculated=await calculateUnit(tx,unit,entries);
  const visible=entries.filter(entry=>visibleEntry(entry,roles,ctx.personId)),senior=visible.filter(entry=>isSeniorPlanMember(unit.policy,entry.facts,entry.source.grade));
  const canAmounts=seniorAmounts,isGr=roles.includes('gr');
  const [ready]=await tx.execute<{ready:boolean}>(sql`select to_regclass('public.reward_governance') is not null as ready`);
  const [setupPat]=await tx.execute<{pool_recalculation_required:boolean}>(sql`select pool_recalculation_required from reward_unit_setup where unit_id=${unitId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
  return {unitId,revision:unit.revision,companyPatBound:!!setupPat,patBasisStale:!!setupPat&&publicState?.basis!==governanceBasis(unit.policy,entries),patRecalculationRequired:!!setupPat?.pool_recalculation_required,canEdit:isGr&&unit.status==='draft'&&unit.kind==='annual',isGr,canAmounts,managed:!!publicState,
   available:ready?.ready===true,legacyInputs:isGr?{forecastCents:null,actualCents:unit.policy.patActual,targetCents:unit.policy.patTarget,targetMonthsBp:unit.policy.targetMonthsBp,multiplierBp:unit.policy.bonusStructure==='branch'?10000:unit.policy.multiplierBp,branchRatings:unit.policy.branchRatings}:null,
   poolStatus:publicState?.status??'legacy',inputs:isGr?(state?.inputs??null):null,selection:isGr?state?.selection??null:null,
   exemption:isGr?state?.exemption??null:null,previousPools:publicState?.previousPools??null,
   pools:{standard:calculated.budgets.standard.bonusPoolCents,h:calculated.budgets.h.bonusPoolCents},
   branches:isGr?[...new Set(entries.filter(entry=>entry.facts.branch).map(entry=>entry.facts.branch))].sort():[],
   senior:senior.map(entry=>({entryId:entry.id,employmentId:entry.employmentId,name:entry.source.name,employeeCode:entry.source.employeeCode,grade:entry.source.grade,
    basicCents:canAmounts?entry.source.basicCents:null,award:canAmounts?awardProjection[entry.id]??null:null,awaiting:!awardProjection[entry.id]?.confirmedBy})),
   totals:canAmounts?{count:senior.length,incrementCents:senior.reduce((n,e)=>n+Math.max(0,(awardProjection[e.id]?.confirmedBy?awardProjection[e.id].newBasicCents:e.source.basicCents)-e.source.basicCents),0),bonusCents:senior.reduce((n,e)=>n+(awardProjection[e.id]?.confirmedBy?awardProjection[e.id].bonusCents:0),0)}:null,
   // 0bf0b3f9 D3 option A: governance history actors named through app.actor_display_names inside the history statement
   // (actorNameOf), not through person RLS and not by a second statement.
   history:isGr&&ready?.ready?(await tx.select({id:rewardGovernanceHistory.id,kind:rewardGovernanceHistory.kind,reason:rewardGovernanceHistory.reason,actorId:rewardGovernanceHistory.actorId,actorName:actorNameOf(rewardGovernanceHistory.actorId),createdAt:rewardGovernanceHistory.createdAt,before:rewardGovernanceHistory.before,after:rewardGovernanceHistory.after}).from(rewardGovernanceHistory).where(eq(rewardGovernanceHistory.unitId,unitId)).orderBy(desc(rewardGovernanceHistory.createdAt),desc(rewardGovernanceHistory.id))).map(event=>({...event,before:governanceHistoryProjection(event.before,visible),after:governanceHistoryProjection(event.after,visible)})):[],
  };
 });
}
export async function saveRewardUnitInputs(ctx:SessionContext,unitId:string,revision:number,raw:unknown,reason:string){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 const inputs=unitInputSchema.parse(raw),why=reasonForGovernance(reason);
 return withRewardsTenant(ctx,async tx=>{
  const {unit,roles,entries}=await load(tx,unitId,true);governanceAuthority(unit,roles,revision);
  const [binding]=await tx.execute<{pat_version_id:string}>(sql`select pat_version_id from reward_unit_setup where unit_id=${unitId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
  if(binding){const current=await governanceStateTx(tx,unitId);if(!current?.inputs||(['targetCents','forecastCents','actualCents','targetMonthsBp'] as const).some(key=>inputs[key]!==current.inputs![key]))throw new RewardError('Company PAT figures are read-only here. Update them in PAT Inputs.');}
  if(unit.policy.bonusStructure==='branch'&&inputs.multiplierBp!==10000)throw new RewardError('PPCH unit multiplier must be fixed at 1.00.');
  const before=await governanceStateTx(tx,unitId),prior=before??emptyGovernance(),oldPublic=await governancePublicTx(tx,unitId),old=calculateRewards(entries,effectiveRewardPolicy(unit.policy,before));
  const after:RewardGovernance={...prior,inputs,previousPools:{standard:old.budgets.standard.bonusPoolCents,h:old.budgets.h.bonusPoolCents}};
  await saveGovernanceTx(tx,ctx,unitId,before,after,'unit-inputs-updated',why);
  const currentPublic=await governancePublicTx(tx,unitId);
  if(oldPublic?.status!==currentPublic?.status||!isDeepStrictEqual(oldPublic?.pools,currentPublic?.pools))await stamp(tx,ctx,unitId,'final-pool-changed',{revision:revision+1});
 });
}
export async function proposeRewardExemption(ctx:SessionContext,unitId:string,revision:number,reason:string){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 const why=reasonForGovernance(reason);
 return withRewardsTenant(ctx,async tx=>{
  const {unit,roles}=await load(tx,unitId,true);governanceAuthority(unit,roles,revision);
  // Board 60f1fdcd: the exemption is active when saved; no second person checks it.
  const actor=idSchema.parse(ctx.userId),before=await governanceStateTx(tx,unitId),after={...(before??emptyGovernance()),exemption:{reason:why,proposedBy:actor,confirmedBy:actor,confirmedAt:new Date().toISOString()}};
  await saveGovernanceTx(tx,ctx,unitId,before,after,'exemption-proposed',why);
  await recordGovernanceChangeTx(tx,ctx,unit,'exemption','saved','Budget-cap exemption',why,[{key:'exemption',label:'Budget-cap exemption',before:before?.exemption?'On':'Off',after:'On'}]);
 });
}
export async function confirmRewardGovernance(ctx:SessionContext,unitId:string,revision:number,kind:'selection'|'exemption'|'award',entryId?:string){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 return withRewardsTenant(ctx,async tx=>{
  const {unit,roles,entries}=await load(tx,unitId,true);governanceAuthority(unit,roles,revision);
  const before=await governanceStateTx(tx,unitId);if(!before)throw new RewardError('There is no pending decision to confirm.');
  const after:RewardGovernance=structuredClone(before),decision=kind==='selection'?after.selection:kind==='exemption'?after.exemption:entryId?after.awards[entryId]:null;
  if(!decision)throw new RewardError('There is no draft decision to make active.');
  // Board 60f1fdcd: saves are active; a legacy draft becomes active in one step by any Group Rewards user.
  if(decision.confirmedBy)return;
  if(kind==='award'){
   const entry=entries.find(entry=>entry.id===entryId);if(!entry||!visibleEntry(entry,roles,ctx.personId)||!isSeniorPlanMember(unit.policy,entry.facts,entry.source.grade))throw new RewardError('This Senior plan entry is not available.');
   const award=after.awards[entry.id];if(award.sourceFingerprint!==seniorSourceFingerprint(entry))throw new RewardError('Employee salary or grade changed. Enter and check the offline decision again.');
   if(award.newBasicCents<entry.source.basicCents)throw new RewardError('The approved salary must not be below the current salary.');
   const [fresh]=await tx.execute<{current:boolean}>(sql`select app.reward_senior_source_current(${unitId}::uuid,${entry.id}::uuid) as current`);
   if(!fresh?.current)throw new RewardError('Salary data changed after the snapshot. Return and refresh the review.');
  }
  decision.confirmedBy=idSchema.parse(ctx.userId);decision.confirmedAt=new Date().toISOString();
  await saveGovernanceTx(tx,ctx,unitId,before,after,`${kind}-confirmed`,'Made active by Group Rewards');
  await recordGovernanceChangeTx(tx,ctx,unit,kind==='exemption'?'exemption':'senior','activated',kind==='selection'?'Senior plan membership':kind==='award'?'Senior plan award':'Budget-cap exemption','Made a saved draft active',[{key:kind,label:kind,before:'Draft',after:'Active'}],kind==='award'&&entryId?[entryId]:[]);
 });
}
export async function saveRewardSeniorAward(ctx:SessionContext,unitId:string,revision:number,raw:unknown){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 const input=seniorAwardSchema.parse(raw);
 return withRewardsTenant(ctx,async tx=>{
  const {unit,roles,entries}=await load(tx,unitId,true);governanceAuthority(unit,roles,revision);
  const entry=entries.find(entry=>entry.id===input.entryId);
  if(!entry||!visibleEntry(entry,roles,ctx.personId)||!isSeniorPlanMember(unit.policy,entry.facts,entry.source.grade)||!seniorGrade(entry.source.grade))throw new RewardError('Select an eligible Senior plan member first.');
  const newBasicCents=input.newBasicCents??entry.source.basicCents+increase(entry.source.basicCents,input.incrementBp!);
  if(newBasicCents<entry.source.basicCents)throw new RewardError('The new basic salary must not be lower than the current salary.');
  const before=await governanceStateTx(tx,unitId),after:RewardGovernance=structuredClone(before??emptyGovernance());
  if(!after.selection?.confirmedBy)throw new RewardError('Save the Senior plan membership before entering amounts.');
  const [fresh]=await tx.execute<{current:boolean}>(sql`select app.reward_senior_source_current(${unitId}::uuid,${entry.id}::uuid) as current`);
  if(!fresh?.current)throw new RewardError('Salary data changed after the snapshot. Return and refresh the review.');
  const evidence:SeniorAward['evidence']=[...(after.awards[entry.id]?.evidence??[])];
  let evidenceBytes=0;
  for(const file of input.evidence){
   if(!/^[A-Za-z0-9+/]*={0,2}$/.test(file.content))throw new RewardError('Invalid evidence file.');
   const bytes=Buffer.from(file.content,'base64');evidenceBytes+=bytes.length;if(evidenceBytes>10*1024*1024)throw new RewardError('Evidence files exceed the total upload limit.');if(!bytes.length||bytes.length>10*1024*1024)throw new RewardError('Evidence must be a nonempty PDF, PNG or JPEG of at most 10 MB.');
   if(file.mime==='application/pdf'&&!bytes.subarray(0,5).equals(Buffer.from('%PDF-'))||file.mime==='image/png'&&!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||file.mime==='image/jpeg'&&!(bytes[0]===255&&bytes[1]===216&&bytes[2]===255))throw new RewardError('Evidence file contents do not match the supported format.');
   const id=randomUUID();await tx.insert(rewardSeniorEvidence).values({id,tenantId:ctx.tenantId,unitId,entryId:entry.id,uploadedBy:idSchema.parse(ctx.userId),name:file.name,mime:file.mime,content:file.content});
   evidence.push({id,name:file.name,mime:file.mime,size:bytes.length});
  }
  const actor=idSchema.parse(ctx.userId),hadAward=!!before?.awards?.[entry.id];
  after.awards[entry.id]={newBasicCents,sourceFingerprint:seniorSourceFingerprint(entry),bonusCents:input.bonusCents,approvalDate:input.approvalDate,approvalReference:input.approvalReference,reason:input.reason,evidence,proposedBy:actor,confirmedBy:actor,confirmedAt:new Date().toISOString()};
  await saveGovernanceTx(tx,ctx,unitId,before,after,'senior-award-proposed',input.reason);
  // The change log names the award, never its amounts; the entry keeps the row from its own reviewee.
  await recordGovernanceChangeTx(tx,ctx,unit,'senior','saved','Senior plan award',input.reason,[{key:'award',label:'Senior plan award',before:hadAward?'Recorded':null,after:'Recorded'}],[entry.id]);
 });
}
export async function readRewardSeniorEvidence(ctx:SessionContext,unitId:string,evidenceId:string){
 idSchema.parse(evidenceId);
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);const {roles,entries,seniorAmounts}=await load(tx,unitId);if(!seniorAmounts)throw new RewardError('Senior plan evidence is restricted.');
  const [file]=await tx.select().from(rewardSeniorEvidence).where(and(eq(rewardSeniorEvidence.unitId,unitId),eq(rewardSeniorEvidence.id,evidenceId)));
  const entry=file&&entries.find(entry=>entry.id===file.entryId);if(!file||!entry||!visibleEntry(entry,roles,ctx.personId))throw new RewardError('Evidence is not available.');
  return {name:file.name,mime:file.mime,content:file.content};
 });
}

/** Board b945f0cc: one off-cycle balance per company and cycle. With `lock`, every posted annual review of the request's
 * company and cycle is locked in id order (the annual parent locks), serializing every decision against that balance.
 * An annual review returns zeros without locking anything. */
async function funding(tx: Tx, unitId: string, lock = false): Promise<OffcycleBalance & { duplicate: boolean }> {
  const [r] = await tx.execute<{ value: { frozen: number | string; committed: number | string; available: number | string; duplicate: boolean } }>(sql`select app.reward_offcycle_company_funding(${unitId}::uuid, ${lock}) as value`);
  return fundingFrom(r.value);
}
export async function annualRewardCalculationTx(tx:Tx,unit:typeof rewardUnit.$inferSelect,entries:RewardEntry[],posting=false){
    const state=await governanceStateTx(tx,unit.id),publicState=await governancePublicTx(tx,unit.id),awards=await seniorAwardsTx(tx,unit.id,posting);
    const {merit,grades}=await rewardUnitMeritTx(tx,unit.id);
    return annualRewardCalculationInputs(unit,entries,state,publicState,awards,await rewardLimitsForUnitTx(tx,unit),merit,rewardGradeCheck(unit,grades));
}
/** e87723c4 — the review's merit facts (bound Matrices version, catch-up mode) and, 045cfc16, the System Labels job
 *  grades: one statement. */
async function rewardUnitMeritTx(tx:Tx,unitId:string):Promise<{merit:RewardMeritFacts;grades:RewardGradeLabel[]}>{
  const [row]=await tx.execute<{merit:RewardMeritFacts;grades:RewardGradeLabel[]}>(sql`select app.reward_unit_merit(${unitId}::uuid) as merit,${rewardGradeLabelsSql} as grades`);
  return {merit:row?.merit??null,grades:row?.grades??[]};
}
/** 045cfc16 — System Labels › Job Grade as the engine reads it (RewardGradeLabel): one tenant-wide value, always read inside
 *  a statement the calculation already runs, so no reader gains a statement. Archived grades are included so a snapshot's
 *  grade id still finds its (inactive) row. */
export const rewardGradeLabelsSql=sql`(select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'code',g.code,'label',g.name,'rank',g.rank,'active',g.archived_at is null,
 'scope',coalesce(to_jsonb(g.scope_company_ids),'[]'::jsonb)) order by g.rank,g.code,g.id),'[]'::jsonb) from job_grade g where g.tenant_id=app.current_tenant_id())`;
/** The grade check of one annual review: its company, and whether its figures are frozen (anything after the draft). */
export function rewardGradeCheck(unit:{companyId:string;status:string},grades:readonly RewardGradeLabel[]|null|undefined):RewardGradeCheck|undefined{
  // A tenant without any System Labels job grade has nothing to check against: the earlier rules apply.
  return grades&&grades.length?{list:grades,companyId:unit.companyId,frozen:unit.status!=='draft'}:undefined;
}
/** Board efe64e48 (v42 Budget): the pure part of annualRewardCalculationTx, so a set-based reader that has already read
 * the governance state, public snapshot, Senior awards and Limit Controls of many reviews (packs/rewards/budget.ts) runs
 * the same engine inputs in memory. One owner: annualRewardCalculationTx calls it too. */
export function annualRewardCalculationInputs(unit:{policy:RewardPolicy},entries:RewardEntry[],state:RewardGovernance|null,publicState:RewardPublicGovernance|null,
 awards:Record<string,SeniorAward>,limits:import('./limit-controls-model').RewardLimits,merit:RewardMeritFacts,grades?:RewardGradeCheck){
    const calculationState=state?{...state,awards}: {...emptyGovernance(),awards};
    // e87723c4: a review bound to a Matrices merit version prices merit from that version (app.reward_unit_merit).
    const own=withBoundMerit(unit.policy,merit);
    const reviewPolicy=state?effectiveRewardPolicy(own,state):publicState?{...own,patActual:0,patTarget:100,targetMonthsBp:publicState.targetMonthsBp,multiplierBp:publicState.multiplierBp,branchRatings:publicState.branchRatings,exemptReason:''}:own;
    // 36a2e10b + a40dcebd: a branch-factor review that uses the Branch performance rating table prices each person from
    // the table's rating of their Data Centre YER Branch and segment (app.reward_unit_merit 'branch'; UA is nil). The
    // stored entries and digest are untouched; a review approved or posted before the change keeps its own values.
    const {policy,entries:priced}=withBranchTable(reviewPolicy,entries,merit?.branch);
    // Board fc804e8c: every annual calculation uses the review's confirmed Limit Controls (baseline when none).
    // e87723c4: catch-up candidates are flagged, except in reviews released before that change (rewardCatchUpMode).
    const controls:NonNullable<Parameters<typeof calculateRewards>[2]>={poolStatus:publicState?.status??'legacy',...(publicState?{bonusPools:publicState.pools}:{}),seniorAwards:confirmedSeniorAwards(calculationState,entries),limits,catchUp:rewardCatchUpMode(merit),...(grades?{grades}:{})};
    return {policy,controls,publicState,entries:priced};
}
type UploadedAward=import('./uploaded-awards-model').UploadedAward;
type RewardLimitsValue=import('./limit-controls-model').RewardLimits;
/** Board efe64e48, option C ("Until C"): everything calculateUnit reads for one review. calculateUnitFactsTx reads it for one
 * review; reviewFinancialProjectionsTx reads the same function and table values for many reviews in a fixed number of
 * statements. calculateUnitFrom is the one calculation over these facts, so both paths share every figure and flag. */
type UnitCalculationFacts=
 |{source:'uploaded';awards:UploadedAward[];grades:string[];validation:{valid:boolean;warnings:boolean}|null}
 |{source:'annual';state:RewardGovernance|null;publicState:RewardPublicGovernance|null;seniorAwards:Record<string,SeniorAward>;limits:RewardLimitsValue;merit:RewardMeritFacts;grades:RewardGradeLabel[]|null}
 |{source:'offcycle';available:OffcycleBalance&{duplicate:boolean};limits:RewardLimitsValue};
/** The architecture grades an uploaded award may name (tenant-wide; the same statement for every review). */
const uploadedGradesSql=sql`select app.architecture_grade(code) as code from job_grade where tenant_id=app.current_tenant_id() and app.architecture_grade_assignable(id) and app.architecture_grade(code) is not null group by app.architecture_grade(code) having count(*)=1`;
function fundingFrom(value:{frozen:number|string;committed:number|string;available:number|string;duplicate:boolean}):OffcycleBalance&{duplicate:boolean}{
  return { frozenCents: Number(value.frozen), committedCents: Number(value.committed), availableCents: Number(value.available), duplicate: value.duplicate };
}
async function calculateUnitFactsTx(tx:Tx,unit:typeof rewardUnit.$inferSelect,entries:RewardEntry[],posting=false):Promise<UnitCalculationFacts>{
  // e87723c4: the annual review's merit facts ride on the upload check (no extra statement).
  // 045cfc16: and the System Labels job grades, in the same statement.
  const [upload]=await tx.execute<{present:boolean;merit:RewardMeritFacts;grades:RewardGradeLabel[]|null}>(sql`select exists(select 1 from reward_uploaded_review where unit_id=${unit.id}::uuid and tenant_id=app.current_tenant_id()) as present,
   case when ${unit.kind}='annual' then app.reward_unit_merit(${unit.id}::uuid) end as merit,case when ${unit.kind}='annual' then ${rewardGradeLabelsSql} end as grades`);
  if(upload?.present){
    const awards=posting?(await tx.execute<{value:UploadedAward[]}>(sql`select app.reward_uploaded_awards_for_post(${unit.id}::uuid) as value`))[0]?.value??[]:(await tx.execute<{award:UploadedAward}>(sql`select award from reward_uploaded_award where unit_id=${unit.id}::uuid and tenant_id=app.current_tenant_id()`)).map(r=>r.award);
    const grades=(await tx.execute<{code:string}>(uploadedGradesSql)).map(g=>g.code);
    if(unit.status==='posted')return {source:'uploaded',awards,grades,validation:null};
    const [validation]=await tx.execute<{value:{valid:boolean;warnings:boolean}}>(sql`select app.reward_uploaded_validation(${unit.id}::uuid) as value`);
    return {source:'uploaded',awards,grades,validation:validation?.value??null};
  }
  if(unit.kind==='annual'){
    const state=await governanceStateTx(tx,unit.id),publicState=await governancePublicTx(tx,unit.id),seniorAwards=await seniorAwardsTx(tx,unit.id,posting);
    return {source:'annual',state,publicState,seniorAwards,limits:await rewardLimitsForUnitTx(tx,unit),merit:upload?.merit??null,grades:upload?.grades??null};
  }
  const available=await funding(tx,unit.id);
  return {source:'offcycle',available,limits:await rewardOffcycleLimitsTx(tx,unit)};
}
/** The deterministic calculation of one review from its facts (no reads). The engine stays the money owner. */
function calculateUnitFrom(unit:typeof rewardUnit.$inferSelect,entries:RewardEntry[],facts:UnitCalculationFacts,posting=false){
  if(facts.source==='uploaded'){const awards=facts.awards;const appliedGrades=unit.status==='posted'?[...new Set(awards.flatMap(award=>award.newGrade?[award.newGrade]:[]))]:facts.grades;const result=calculateUploadedRewards(entries,unit.policy,awards,appliedGrades);
  if(unit.status==='posted'){result.flags=result.flags.filter(flag=>flag.code!=='UPL-01');return result;}
  const validation=facts.validation;if(validation?.valid)result.flags=result.flags.filter(f=>f.code!=='UPL-01'||!f.message.startsWith('Upload and independently'));else if(!result.flags.some(f=>f.severity==='block'))result.flags.push({severity:'block',code:'UPL-01',message:'An uploaded record needs correction by its authorized reviewer.'});if(validation?.warnings&&!result.flags.some(f=>f.code==='UPL-02'))result.flags.push({severity:'warning',code:'UPL-02',message:'restricted'});if(posting){const authorizedIds=new Set(awards.map(a=>a.employmentId));result.rows=result.rows.filter(row=>authorizedIds.has(row.source.employmentId));}return result;}

  if (facts.source === 'annual') {
    const {policy,controls,publicState,entries:priced}=annualRewardCalculationInputs(unit,entries,facts.state,facts.publicState,facts.seniorAwards,facts.limits,facts.merit,rewardGradeCheck(unit,facts.grades));
    const result=calculateRewards(priced,policy,controls);
    if(publicState&&publicState.basis!==governanceBasis(unit.policy,entries))result.flags.push({severity:'block',code:'PAT-STALE',message:'Eligibility or employee source facts changed. Group Rewards must review and refresh the unit budget inputs.'});
    return result;
  }
  const available = facts.available;
  // An off-cycle request's facts are read only for a non-annual review (calculateUnitFactsTx, reviewFinancialProjectionsTx).
  const result = calculateOffcycle(entries, unit.policy, unit.kind as Exclude<typeof unit.kind, 'annual'>, unit.offcycle!, available, facts.limits);
  if (available.duplicate) result.flags.push({ severity: 'block', code: 'OC-12', message: 'An employee already has an open off-cycle request against this annual review.' });
  return result;
}
async function calculateUnit(tx: Tx, unit: typeof rewardUnit.$inferSelect, entries: RewardEntry[],posting=false) {
  return calculateUnitFrom(unit,entries,await calculateUnitFactsTx(tx,unit,entries,posting),posting);
}
/**
 * Who may post a fully approved review to payroll (H1). The ONE owner of this rule: postRewardUnit's guard
 * and the review page's Post button both ask it, so the button can never offer what the guard refuses.
 * Posting needs BOTH the unit's payroll seat AND fresh company HR administration, because the salary and
 * grade writers it calls are administrator-owned. Who MAY post is unchanged here (DR-13 is not decided).
 */
export type RewardPostingAuthority = 'allowed' | 'no-seat' | 'needs-admin';
async function rewardPostingAuthorityTx(tx: Tx, unit: { companyId: string }, roles: readonly RewardRole[]): Promise<RewardPostingAuthority> {
  if (!roles.includes('payroll')) return 'no-seat';
  const [r] = await tx.execute<{ ok: boolean }>(sql`select app.reward_admin(${unit.companyId}::uuid) as ok`);
  return rewardPostingAuthorityFrom(roles, r?.ok ?? null);
}
/** The pure part: the payroll seat, then app.reward_admin of the review's company (read only for a payroll seat). */
function rewardPostingAuthorityFrom(roles: readonly RewardRole[], admin: boolean | null): RewardPostingAuthority {
  if (!roles.includes('payroll')) return 'no-seat';
  return admin ? 'allowed' : 'needs-admin';
}
/** The posting predicate for a caller without a transaction. True only when postRewardUnit's guard passes. */
export async function canPostRewardUnit(ctx: SessionContext, unitId: string): Promise<boolean> {
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles } = await load(tx, unitId);
    return (await rewardPostingAuthorityTx(tx, unit, roles)) === 'allowed';
  });
}
/** Assistant shortcut OFFER only, never a grant: does this login currently administer Rewards for any
 * company in its tenant? Same app.reward_admin predicate every Rewards administrator writer and the
 * Assistant posting review require. Read-only; a failure throws and the caller keeps the link hidden. */
export async function administersRewardsForAnyCompany(ctx: SessionContext): Promise<boolean> {
  return withRewardsTenant(ctx, async tx => {
    await tx.execute(sql`SET TRANSACTION READ ONLY`);
    const [r] = await tx.execute<{ ok: boolean }>(sql`select exists(select 1 from public.company c where c.tenant_id=app.current_tenant_id() and app.reward_admin(c.id)) as ok`);
    return r?.ok === true;
  });
}
async function requireAdmin(tx: Tx, companyId: string) {
  const [r] = await tx.execute<{ ok: boolean }>(sql`select app.reward_admin(${companyId}::uuid) as ok`);
  if (!r?.ok) throw new RewardError('Company administrator access is required.');
}
/** Board 44c00a5d: a set-up data operation a whole-group full set-up authority without a seat on the review may run
 * (app.reward_full_config_delegate_begin, migration 8080). Decisions and figures never opt in. */
type RewardSetupDelegate='snapshot.refresh'|'senior.manage';
type RewardDelegation={operation:RewardSetupDelegate;required:boolean;released:boolean;uploaded:boolean};
async function load(tx: Tx, unitId: string, lock = false,capability:import('./access-policy-model').RewardCapability='review.view',delegate?:RewardSetupDelegate) {
  idSchema.parse(unitId);
  if(lock)await assertRewardWritableTx(tx);
  // 44c00a5d: without a Group Rewards seat on the review, a set-up data operation may run as the whole-group full set-up
  // authority, for this review only and never on the actor's own line (row security), with Group Rewards' set-up view.
  let roles = await rolesFor(tx, unitId);let delegated:RewardDelegation|null=null;
  if(delegate&&!roles.includes('gr')){
    const [d]=await tx.execute<{value:RewardDelegation|null}>(sql`select app.reward_full_config_delegate_begin(${unitId}::uuid,${delegate}) as value`);
    if(d?.value){delegated=d.value;roles=[...roles,'gr'];}
  }
  if(delegated){if(delegated.uploaded)throw new RewardError('An uploaded review is maintained from its Uploaded awards page.');}
  else{
  const [preparation]=await tx.execute<{value:RewardPreparationView|null}>(sql`select app.reward_preparation_view(${unitId}::uuid) as value`);
  if(preparation?.value?.uploaded&&!preparation.value.released&&!preparation.value.canInspect)throw new RewardError('This uploaded review needs an independent current-file check before it is available.');
  }
  const query = tx.select().from(rewardUnit).where(eq(rewardUnit.id, unitId));
  const [unit] = await (lock ? query.for('update') : query);
  if (!unit || unit.deletedAt) throw new RewardError('Reward unit not found or access has been removed.');
  if(!delegated)await assertRewardCapabilityTx(tx,unitId,capability);
  if (!roles.length) throw new RewardError('Ask an administrator to assign your Reward Desk role for this unit.');
  // A delegated change never alters a review whose set-up was released (the seat path checks it through the
  // preparation view, which a delegate cannot read).
  if(delegated&&lock&&delegated.required&&delegated.released)throw new RewardError('Unit set-up is locked. Request a controlled change and give a reason.');
  const entries = await tx.select().from(rewardEntry).where(eq(rewardEntry.unitId, unitId)).orderBy(asc(rewardEntry.id));
  // An explicitly authorized Review Plans rebind preserves the current approver. Only the exact
  // rebind revision may adopt the freshly calculated native digest; unrelated stale inputs still refuse.
  if(lock&&unit.status!=='draft'&&!['approved','posted','withdrawn','rejected'].includes(unit.status)){
    const [rebind]=await tx.execute<{consumed:boolean}>(sql`select app.reward_review_plan_consume_rebind(${unitId}::uuid,${unit.revision}) as consumed`);
    if(rebind?.consumed){unit.approvedDigest=digest(unit,entries);await tx.update(rewardUnit).set({approvedDigest:unit.approvedDigest}).where(and(eq(rewardUnit.id,unitId),eq(rewardUnit.revision,unit.revision)));}
  }

  const awards=await tx.execute<{entryId:string;award:import('./uploaded-awards-model').UploadedAward}>(sql`select entry_id as "entryId",award from reward_uploaded_award where unit_id=${unitId}::uuid and tenant_id=app.current_tenant_id()`);
  const directReports = new Set((await tx.execute<{ id:string }>(sql`
    select app.reward_group_ec_direct_reports(${unitId}::uuid) as id
  `)).map(row=>row.id));
  // Board db14e49c: the Role permissions rows for restricted (EC) direct reports and Senior plan amounts. At their
  // step keeps the existing entry rule; View only shows the rows without entering them; Senior amounts need View only.
  const [levels]=await tx.execute<{restricted:number;senior:number}>(sql`select app.reward_level_rank(app.reward_unit_level(${unitId}::uuid,'restricted.view')) as restricted,app.reward_level_rank(app.reward_unit_level(${unitId}::uuid,'senior.manage')) as senior`);
  return { unit, roles, delegated, ...loadedEntriesFrom(roles,entries,directReports,delegated?{restricted:2,senior:3}:levels,awards) };
}
/** The pure part of load: each entry's Group EC direct report, restricted (EC) and uploaded-award facts, and whether the
 *  viewer may see Senior plan amounts. Shared by load and reviewFinancialProjectionsTx (board efe64e48, option C). */
function loadedEntriesFrom<E extends {id:string;employmentId:string}>(roles:readonly RewardRole[],entries:readonly E[],directReports:ReadonlySet<string>,
  levels:{restricted:number|null;senior:number|null}|undefined,awards:readonly {entryId:string;award:import('./uploaded-awards-model').UploadedAward}[]){
  const restrictedHidden=(levels?.restricted??0)<1,restrictedReadOnly=(levels?.restricted??0)<2,seniorAmounts=maySeeSeniorAmounts([...roles])&&(levels?.senior??0)>=1;
  return { seniorAmounts, entries:entries.map(e=>({...e,groupEcDirectReport:directReports.has(e.employmentId),restrictedHidden,restrictedReadOnly,uploadedAward:awards.find(a=>a.entryId===e.id)?.award??null})) };
}
function assertRevision(unit: typeof rewardUnit.$inferSelect, revision: number) {
  if (!Number.isInteger(revision) || unit.revision !== revision) throw new RewardError('This review changed in another session. Reload before saving.');
}
function assertUnlocked(unit: typeof rewardUnit.$inferSelect) {
  if (unit.status !== 'draft') throw new RewardError('Return the unit to draft before changing its approved inputs.');
}
async function stamp(tx: Tx, ctx: SessionContext, unitId: string, event: string, payload: Record<string, unknown> = {}, returnEventId = false, eventId?: string) {
  return appendEvent(tx, { id: eventId, tenantId: ctx.tenantId, aggregateType: 'reward-unit', aggregateId: unitId, eventType: `reward-unit.${event}`, actor: actorOf(ctx), payload }, {returnId:returnEventId});
}
async function touch(tx: Tx, unitId: string) {
  await tx.update(rewardUnit).set({ revision: sql`${rewardUnit.revision}+1`, approvedDigest: null, updatedAt: new Date() }).where(eq(rewardUnit.id, unitId));
}

/**
 * Approval history, newest first by (created_at DESC, id DESC). Reads only rows reward_decision RLS
 * already grants this viewer. Person RLS is never widened: the actor is named through app.actor_display_names
 * (name only, inside the same statement, actorNameOf); when no name comes back the screen falls back to the actor's Reward Desk role.
 */
// 0bf0b3f9 D3 option A: no app_user->person join under the reader's row security. The actor is named through the
// names-only app.actor_display_names inside the same statement (as the Audit Trail page does), so naming adds no
// statement to any page or action: an output expression, evaluated once per returned row with that row's one id.
function actorNameOf(actorId: AnyColumn) {
  return actorDisplayNameSql(actorId);
}
const decisionColumns = { id: rewardDecision.id, action: rewardDecision.action, fromStage: rewardDecision.fromStage, toStage: rewardDecision.toStage, actorId: rewardDecision.actorId, actorName: actorNameOf(rewardDecision.actorId), reason: rewardDecision.reason, createdAt: rewardDecision.createdAt, revision: rewardDecision.revision, roleSummaryConfirmed: rewardDecision.roleSummaryConfirmed };
type DecisionRead = { actorId: string | null; fromStage: string };
const withActorRole = <D extends DecisionRead>(rows: D[], members: readonly { role: string; userId: string }[]) =>
  rows.map(d => ({ ...d, actorRole: decisionActorRole(d.fromStage, members.filter(m => m.userId === d.actorId).map(m => m.role as RewardRole)) }));
async function decisionHistory(tx: Tx, unitId: string, members: { role: string; userId: string }[]) {
  const rows = await tx.select(decisionColumns)
    .from(rewardDecision)
    .where(eq(rewardDecision.unitId, unitId)).orderBy(desc(rewardDecision.createdAt), desc(rewardDecision.id));
  return withActorRole(rows, members);
}
type DecisionRow = Awaited<ReturnType<typeof decisionHistory>>[number];
/** Returned state and due dates of one review from its decisions (newest first) and its company calendar. One owner for
 *  the review page and the set-based Approvals board. */
function reviewDueFrom(unit: typeof rewardUnit.$inferSelect, decisions: DecisionRow[], calendar: RewardCalendarValues | null) {
  const returned = returnedProjection(unit, decisions[0]);
  // The latest decision is the one that moved the review to its current step (or returned it).
  const entered = decisions[0] && decisions[0].toStage === unit.status ? todayInKualaLumpur(new Date(decisions[0].createdAt)) : null;
  const due = rewardStageDue(calendar, { kind: unit.kind, status: unit.status, returned: !!returned, enteredOn: entered });
  // The payroll step's calendar date, whatever the current step (annual only; an off-cycle request has none).
  const payrollDue = rewardStageDue(calendar, { kind: unit.kind, status: 'approved', returned: false, enteredOn: null });
  return { returned, due, payrollDue };
}
function returnedProjection(unit: typeof rewardUnit.$inferSelect, latest: DecisionRow | undefined) {
  const state = returnedState(unit.status, latest, offcycleReturnSeat(unit.offcycle) === 'bg');
  return state && latest ? { reason: state.reason, at: state.at, fromStage: state.fromStage, toSeat: state.toSeat, actorName: latest.actorName ?? null, actorRole: latest.actorRole } : null;
}

/** The full pay-bearing review projection. Never return hidden internal entries or EC aggregates. */
export async function getRewardUnit(ctx: SessionContext, unitId: string) {
  await withRewardsTenant(ctx,tx=>tx.execute(sql`select app.reward_access_observe(${unitId}::uuid)`));
  return withRewardsTenant(ctx, tx => reviewProjectionTx(tx, ctx, unitId));
}
export function exportRewardReview(ctx:SessionContext,unitId:string,format:'review'|'template'|'excluded'='review'){
  return withRewardsTenant(ctx,async tx=>{
    await assertRewardWritableTx(tx);
    const projection=await reviewProjectionTx(tx,ctx,unitId);
    if(!projection.roles.includes('gr'))throw new RewardError('Group Rewards access is required.');
    await stamp(tx,ctx,unitId,'review-exported',{format});
    // 182c7136: the review export's header carries the reward year and its "Data as at" (one statement, review format only).
    if(format!=='review')return {...projection,dataAsAt:null};
    const year=projection.unit.policy.year;
    const [y]=await tx.execute<{state:RewardYearDataState|null}>(sql`select app.reward_year_data_states()->${String(year)}->>'state' as state`);
    return {...projection,dataAsAt:{year,...rewardDataAsAt(year,projection.unit.snapshotDate??null,y?.state??'provisional')}};
  });
}

/** The single owner of complete unit calculation, current authority and monetary privacy filtering.
 * Compact lists and full reviews both retain the same native role/roster reads, governance passes,
 * independent Senior confirmation and hidden-record flags. Nothing here is cached between calls. */
async function reviewFinancialProjectionTx(tx: Tx, ctx: SessionContext, unitId: string, capability: import('./access-policy-model').RewardCapability = 'review.view') {
  const { unit, roles, entries, seniorAmounts } = await load(tx, unitId, false, capability);
  const [caps]=await tx.execute<{value:RewardReviewCaps}>(sql`select ${reviewCapsSql(sql`${unitId}::uuid`)} as value`);
  const [uploadedReview]=await tx.execute<{present:boolean;pending:boolean}>(sql`select true as present,(current_version=0 or checked_version is distinct from current_version) as pending from reward_uploaded_review where unit_id=${unitId}::uuid and tenant_id=app.current_tenant_id()`);
  const [groupScope]=await tx.execute<{wholeGroup:boolean}>(sql`select exists(select 1 from app.reward_current_group_roles()) as "wholeGroup"`);
  assertUploadOpen(uploadedReview,roles,groupScope);
  // 182c7136: the calculation facts are kept so the 31 Dec before/after panel reruns the same engine on the earlier data.
  const facts = await calculateUnitFactsTx(tx, unit, entries), calculated = calculateUnitFrom(unit, entries, facts);
  const state=await governanceStateTx(tx,unitId),publicState=await governancePublicTx(tx,unitId);
  return {...financialProjectionFrom(ctx,{unit,roles,entries,seniorAmounts,caps,uploadedReview,groupScope,calculated,state,publicState}),facts};
}
type RewardReviewCaps={figuresEdit:boolean;reviewDecide:boolean;batch:boolean;dataCheck:boolean;snapshotRefresh:boolean;offcycleRaise:boolean;notesAdd:boolean;casesDecide:boolean};
/** The review's capability facts (Role permissions grid), as one SQL value for one review or, in the set-based reader, each. */
const reviewCapsSql=(unit:ReturnType<typeof sql>)=>sql`jsonb_build_object('figuresEdit',app.reward_capability(${unit},'figures.edit') and (not exists(select 1 from app.reward_current_group_roles()) or app.reward_group_figures_stage_allowed(${unit})),'reviewDecide',app.reward_capability(${unit},'review.decide'),'batch',app.reward_capability(${unit},'review.batch'),'dataCheck',app.reward_capability(${unit},'data.check'),'snapshotRefresh',app.reward_capability(${unit},'snapshot.refresh'),'offcycleRaise',app.reward_capability(${unit},'offcycle.raise'),'notesAdd',app.reward_capability(${unit},'notes.add'),'casesDecide',app.reward_capability(${unit},'cases.decide'))`;
function assertUploadOpen(uploadedReview:{pending:boolean}|undefined,roles:readonly RewardRole[],groupScope:{wholeGroup:boolean}|undefined){
  if(uploadedReview?.pending&&!roles.includes('gr')&&!groupScope?.wholeGroup)throw new RewardError('This upload is a draft. Group Rewards must make it active before the BU review opens.');
}
type FinancialProjectionInput={unit:typeof rewardUnit.$inferSelect;roles:RewardRole[];entries:Awaited<ReturnType<typeof load>>['entries'];seniorAmounts:boolean;
  caps:{value:RewardReviewCaps}|undefined;uploadedReview:{present:boolean;pending:boolean}|undefined;groupScope:{wholeGroup:boolean}|undefined;
  calculated:ReturnType<typeof calculateUnitFrom>;state:RewardGovernance|null;publicState:RewardPublicGovernance|null};
/** The pure part of the financial projection: visibility, Senior plan concealment, flags, route and edit right. One owner for
 *  the per-review read above and the set-based reader below. */
function financialProjectionFrom(ctx:SessionContext,{unit,roles,entries,seniorAmounts,caps,uploadedReview,groupScope,calculated,state,publicState}:FinancialProjectionInput){
  const effectivePolicy=state?effectiveRewardPolicy(unit.policy,state):publicState?{...unit.policy,multiplierBp:publicState.multiplierBp,branchRatings:publicState.branchRatings,targetMonthsBp:publicState.targetMonthsBp}:unit.policy;
  if(publicState&&!publicState.selectionConfirmed&&roles.includes('bu')&&!roles.includes('gr'))throw new RewardError('Senior plan membership is a draft. Group Rewards must make it active before the BU review can open.');
  const visible = calculated.rows.filter(e => visibleEntry(e, roles, ctx.personId)).map(entry=>{
    if(seniorAmounts||!isSeniorPlanMember(unit.policy,entry.facts,entry.source.grade))return entry;
    return {...entry,suggestedMeritBp:0,suggestedPromotionBp:0,suggestedSpecialBp:0,suggestedSpecialCents:0,suggestedMultiplierBp:0,suggestedLumpCents:0,paidBonusMonthsBp:0,recommendation:emptyRecommendation(),newBasicCents:entry.source.basicCents,bonusCents:0,meritCents:0,promotionCents:0,specialCents:0,lumpCents:0};
  });
  const visibleIds = new Set(visible.map(e => e.id));
  const flags = calculated.flags.filter(f => !f.entryId || visibleIds.has(f.entryId));
  const hiddenBlocks = calculated.flags.filter(f => f.entryId && !visibleIds.has(f.entryId) && f.severity === 'block').length;
  if (hiddenBlocks) flags.push({ severity: 'block', code: 'ACCESS-01', message: 'A restricted record needs review by its authorised reviewer.' });
  const route: RewardRole[] = unit.kind === 'annual' ? ['bu', 'bg', 'gr', 'ctro', 'ec'] : offcycleRoute(unit.kind, unit.offcycle!, entries);
  const canEdit = !!caps?.value.figuresEdit && (canEditStage(unit.status, roles) || unit.kind !== 'annual' && unit.status === 'draft' && roles.includes('bg'));
  return { unit, roles, entries, calculated, state, publicState, effectivePolicy, visible, visibleIds, flags, route, canEdit, caps, uploadedReview, groupScope, seniorAmounts };
}
type FinancialProjection=ReturnType<typeof financialProjectionFrom>;
type ReviewFacts={id:string;preparation:{uploaded?:boolean;released?:boolean;canInspect?:boolean}|null;roles:RewardRole[];allowed:boolean|null;
  ecReports:string[];restricted:number|null;senior:number|null;caps:RewardReviewCaps|null;uploadedReview:{present:boolean;pending:boolean}|null;wholeGroup:boolean;
  state:RewardGovernance|null;publicState:RewardPublicGovernance|null;seniorAwards:Record<string,SeniorAward>|null;
  unitLimit:{version:import('./limit-controls').StoredVersion|null}|null;unitMerit:RewardMeritFacts;gradeLabels:RewardGradeLabel[]|null;budgetExemption:boolean|null;budgetTransfers:unknown;offcycleLimit:{version:import('./limit-controls').StoredVersion|null}|null;
  funding:{frozen:number|string;committed:number|string;available:number|string;duplicate:boolean}|null;validation:{valid:boolean;warnings:boolean}|null;payrollAdmin:boolean|null};
/**
 * Board efe64e48, option C (owner, 1 December 2026: "Until C"): the financial projection of MANY reviews in a fixed number
 * of statements, whatever their number (docs/SCALE-AND-RELEASE-RULES.md rule 2). It reads exactly what the per-review path
 * (load, the capability and level reads, governance, uploads and calculateUnit's reads) reads, as set-based statements:
 *  1. per review, in one statement: preparation state, seats, the capability, Group EC direct reports, restricted and Senior
 *     levels, the capability grid facts, upload state and validation, governance state and public snapshot, Senior plan
 *     awards, Limit Controls (annual) or off-cycle limits and company funding (off-cycle), and the posting administrator
 *     check. Functions that refuse a viewer without a seat run only where the per-review path would call them;
 *  2. the reviews; 3. their entries; 4. their uploaded awards; 5. the uploaded grade list, only when a review has an upload.
 * Then calculateUnitFrom and financialProjectionFrom, the same pure code as the per-review path, run in memory per review.
 * Results are in the order of `unitIds`; a review that the per-review path would refuse throws the same error, the first
 * in that order. Parity with the per-review path: test/reward-desk-batched-projection-db.test.ts.
 */
async function reviewFinancialProjectionsTx(tx:Tx,ctx:SessionContext,unitIds:readonly string[],capability:import('./access-policy-model').RewardCapability='review.view'):Promise<(FinancialProjection&{posting:RewardPostingAuthority})[]>{
  const ids=[...new Set(unitIds)];
  for(const id of ids)idSchema.parse(id);
  if(!ids.length)return [];
  const wanted=sql`unnest(string_to_array(${ids.join(',')},',')::uuid[]) with ordinality as w(id,ord)`;
  const upload=sql`exists(select 1 from reward_uploaded_review x where x.unit_id=w.id and x.tenant_id=app.current_tenant_id())`;
  const facts=[...await tx.execute<ReviewFacts>(sql`
   select w.id::text as id,
    (select jsonb_build_object('uploaded',pv.v->'uploaded','released',pv.v->'released','canInspect',pv.v->'canInspect') from (select app.reward_preparation_view(w.id) as v) pv where pv.v is not null) as preparation,
    r.roles,app.reward_capability(w.id,${capability}) as allowed,
    array(select app.reward_group_ec_direct_reports(w.id))::text[] as "ecReports",
    app.reward_level_rank(app.reward_unit_level(w.id,'restricted.view')) as restricted,app.reward_level_rank(app.reward_unit_level(w.id,'senior.manage')) as senior,
    ${reviewCapsSql(sql`w.id`)} as caps,
    (select jsonb_build_object('present',true,'pending',(x.current_version=0 or x.checked_version is distinct from x.current_version)) from reward_uploaded_review x where x.unit_id=w.id and x.tenant_id=app.current_tenant_id()) as "uploadedReview",
    exists(select 1 from app.reward_current_group_roles()) as "wholeGroup",
    (select g.state from reward_governance g where g.unit_id=w.id) as state,
    (select p.snapshot from reward_governance_public p where p.unit_id=w.id) as "publicState",
    (select jsonb_object_agg(a.entry_id::text,a.award) from reward_senior_award a where a.unit_id=w.id) as "seniorAwards",
    case when u.kind='annual' then app.reward_unit_limit_version(w.id) end as "unitLimit",
    case when u.kind='annual' then app.reward_unit_merit(w.id) end as "unitMerit",
    case when u.kind='annual' then ${rewardGradeLabelsSql} end as "gradeLabels",
    case when u.kind='annual' then app.reward_unit_budget_exemption(w.id) end as "budgetExemption",
    case when u.kind='annual' then app.reward_unit_budget_transfers(w.id) end as "budgetTransfers",
    case when u.kind<>'annual' then app.reward_offcycle_limit_version(w.id) end as "offcycleLimit",
    case when u.kind<>'annual' and cardinality(r.roles)>0 and not ${upload} then app.reward_offcycle_company_funding(w.id,false) end as funding,
    case when cardinality(r.roles)>0 and u.status<>'posted' and ${upload} then app.reward_uploaded_validation(w.id) end as validation,
    case when 'payroll'=any(r.roles) then app.reward_admin(u.company_id) end as "payrollAdmin"
   from ${wanted}
   left join reward_unit u on u.id=w.id
   cross join lateral (select array(select app.reward_roles(w.id))::text[] as roles) r
   order by w.ord`)];
  const units=new Map((await tx.select().from(rewardUnit).where(inArray(rewardUnit.id,ids))).map(unit=>[unit.id,unit]));
  const entryRows=await tx.select().from(rewardEntry).where(inArray(rewardEntry.unitId,ids)).orderBy(asc(rewardEntry.unitId),asc(rewardEntry.id));
  // The per-review reads take uploaded awards in table order; ctid keeps that order within each review.
  const awardRows=[...await tx.execute<{unitId:string;entryId:string;award:UploadedAward}>(sql`select unit_id::text as "unitId",entry_id::text as "entryId",award
   from reward_uploaded_award where tenant_id=app.current_tenant_id() and unit_id=any(string_to_array(${ids.join(',')},',')::uuid[]) order by unit_id,ctid`)];
  const grades=facts.some(f=>f.uploadedReview?.present)?(await tx.execute<{code:string}>(uploadedGradesSql)).map(g=>g.code):[];
  const entriesOf=new Map<string,(typeof entryRows)[number][]>(),awardsOf=new Map<string,typeof awardRows>();
  for(const row of entryRows){const list=entriesOf.get(row.unitId)??[];list.push(row);entriesOf.set(row.unitId,list);}
  for(const row of awardRows){const list=awardsOf.get(row.unitId)??[];list.push(row);awardsOf.set(row.unitId,list);}
  return facts.map(f=>{
    // load's refusals, in its order.
    if(f.preparation?.uploaded&&!f.preparation.released&&!f.preparation.canInspect)throw new RewardError('This uploaded review needs an independent current-file check before it is available.');
    const unit=units.get(f.id);
    if (!unit || unit.deletedAt) throw new RewardError('Reward unit not found or access has been removed.');
    if(!f.allowed)throw new Error('Your Rewards role does not permit this action.');
    const roles=f.roles;
    if (!roles.length) throw new RewardError('Ask an administrator to assign your Reward Desk role for this unit.');
    const unitAwards=awardsOf.get(f.id)??[];
    const {entries,seniorAmounts}=loadedEntriesFrom(roles,entriesOf.get(f.id)??[],new Set(f.ecReports),{restricted:f.restricted,senior:f.senior},unitAwards);
    const caps=f.caps?{value:f.caps}:undefined,uploadedReview=f.uploadedReview??undefined,groupScope={wholeGroup:f.wholeGroup};
    assertUploadOpen(uploadedReview,roles,groupScope);
    const calculationFacts:UnitCalculationFacts=uploadedReview?.present?{source:'uploaded',awards:unitAwards.map(a=>a.award),grades,validation:unit.status==='posted'?null:f.validation}
      :unit.kind==='annual'?{source:'annual',state:f.state,publicState:f.publicState,seniorAwards:f.seniorAwards??{},limits:rewardUnitLimitsFrom(unit,f.unitLimit,f.budgetExemption,f.budgetTransfers),merit:f.unitMerit??null,grades:f.gradeLabels??null}
      :{source:'offcycle',available:fundingFrom(f.funding!),limits:rewardOffcycleLimitsFrom(unit,f.offcycleLimit)};
    const calculated=calculateUnitFrom(unit,entries,calculationFacts);
    const projection=financialProjectionFrom(ctx,{unit,roles,entries,seniorAmounts,caps,uploadedReview,groupScope,calculated,state:f.state,publicState:f.publicState});
    return {...projection,posting:rewardPostingAuthorityFrom(roles,f.payrollAdmin)};
  });
}

/** Board 189d139a: the engine's budgets of year-end reviews, worked out under the reader's own review authority by the
 *  set-based reader above (a fixed number of statements). Every entry counts, whatever the reader may see, because
 *  calculateUnitFrom runs before visibility is applied. The budget-sharing commands read the giving and receiving
 *  companies' surplus from it (packs/rewards/budget-sharing.ts). */
export async function rewardUnitBudgetsTx(tx:Tx,ctx:SessionContext,unitIds:readonly string[]){
  const projections=await reviewFinancialProjectionsTx(tx,ctx,unitIds);
  return new Map(projections.map(p=>[p.unit.id,{unit:p.unit,budgets:p.calculated.budgets,flags:p.calculated.flags}]));
}

/**
 * Full review metadata for getRewardUnit and the Approvals board. Financial calculation, current
 * authority, own-person exclusion and flag filtering are owned by reviewFinancialProjectionTx above,
 * which the compact list also uses. Detail-only reads remain here.
 */
/** 182c7136 — the "Updated to 31 Dec data" panel of a review: the latest update the final data (or a late correction)
 * applied, whether this step must still accept it, and each changed person the viewer may see with their figures before
 * and after, both worked out by the same engine over the same calculation facts (the earlier sources kept by the update
 * against the current ones). Senior plan amounts stay hidden where the review hides them. No statement of its own. */
type RewardDataUpdateRaw={runId:string;mode:'final'|'correction'|'nightly'|'catchup'|'request';asOf:string;at:string;changed:number;counts:Record<string,number>;stage:string;needsAccept:boolean;acceptedAt:string|null;
  acceptedBy:string|null;pendingAccept:boolean;people:{employmentId:string;entryId:string|null;categories:string[];prior:RewardSource|null}[]};
export type RewardDataUpdateFigures={grade:string;basicCents:number;meritBp:number|null;newBasicCents:number|null;bonusCents:number|null;bonusEligible:boolean|null;left:boolean};
export type RewardDataUpdateView=Omit<RewardDataUpdateRaw,'people'>&{people:{entryId:string;name:string;employeeCode:string;categories:string[];before:RewardDataUpdateFigures|null;after:RewardDataUpdateFigures}[];hidden:number};
function rewardDataUpdateFrom(raw:RewardDataUpdateRaw|null,input:{unit:typeof rewardUnit.$inferSelect;entries:RewardEntry[];facts:UnitCalculationFacts;visible:CalculatedEntry[];seniorAmounts:boolean}):RewardDataUpdateView|null{
  if(!raw||input.facts.source!=='annual')return null;
  const {people,...meta}=raw;
  const prior=new Map(people.filter(p=>p.entryId).map(p=>[p.entryId!,p]));
  // Before: joiners were not on the review; everyone else carries the source the update replaced.
  const before=input.entries.filter(e=>{const p=prior.get(e.id);return !p||!!p.prior;}).map(e=>{const p=prior.get(e.id);return p?.prior?{...e,source:p.prior}:e;});
  const beforeRows=new Map(calculateUnitFrom(input.unit,before,input.facts).rows.map(row=>[row.id,row]));
  const visible=new Map(input.visible.map(row=>[row.id,row]));
  const figures=(row:CalculatedEntry):RewardDataUpdateFigures=>{
    const hidden=!input.seniorAmounts&&isSeniorPlanMember(input.unit.policy,row.facts,row.source.grade);
    return {grade:row.source.grade,basicCents:row.source.basicCents,left:!!row.source.leftOn,meritBp:hidden?null:row.meritBp,newBasicCents:hidden?null:row.newBasicCents,
      bonusCents:hidden?null:row.bonusCents+row.lumpCents,bonusEligible:hidden?null:row.bonusEligible};
  };
  const shown=people.flatMap(p=>{const after=p.entryId?visible.get(p.entryId):undefined;if(!after)return [];const b=beforeRows.get(after.id);
    return [{entryId:after.id,name:after.source.name,employeeCode:after.source.employeeCode,categories:p.categories,before:b?figures(b):null,after:figures(after)}];});
  return {...meta,people:shown,hidden:people.length-shown.length};
}
async function reviewProjectionTx(tx: Tx, ctx: SessionContext, unitId: string,capability:import('./access-policy-model').RewardCapability='review.view', includeAnalytics = false) {
  {
    const { unit, roles, entries, calculated, state, publicState, effectivePolicy, visible, visibleIds, flags,
      route, canEdit, caps, uploadedReview, groupScope, seniorAmounts, facts } = await reviewFinancialProjectionTx(tx, ctx, unitId, capability);
    const [cycle] = await tx.select().from(rewardCycle).where(eq(rewardCycle.id, unit.cycleId));
    const [bu] = await tx.select({ name: businessUnitDisplayName }).from(businessUnit).where(eq(businessUnit.id, unit.businessUnitId));
    // 9070acae: a review is always one company and one unit; the page names both on every save.
    const [co] = await tx.select({ name: company.legalName }).from(company).where(eq(company.id, unit.companyId));
    const members = await tx.select({ id: rewardMember.id, role: rewardMember.role, userId: rewardMember.userId }).from(rewardMember).where(eq(rewardMember.unitId, unitId)).orderBy(asc(rewardMember.role), asc(rewardMember.userId));
    const decisions = await decisionHistory(tx, unitId, members);
    const { returned, due, payrollDue } = reviewDueFrom(unit, decisions, await calendarTx(tx, unit.cycleId, unit.companyId));
    // EC totals are derived ONLY from the rows the viewer may see (including the own-person exclusion).
    const ecRows = visible.filter(e => e.plan === 'ec');
    const bonusCounts = (plan: 'standard' | 'h') => {
      const group = calculated.rows.filter(e => e.plan === plan&&!isSeniorPlanMember(unit.policy,e.facts,e.source.grade));
      // Do not infer confidential category membership from the visible subset or expose hidden counts.
      if (group.some(e => !visibleIds.has(e.id))) return null;
      return { eligible: group.filter(e => e.bonusEligible).length,
        increases: group.filter(e => e.bonusCents > e.standardBonusCents).length,
        reductions: group.filter(e => e.bonusCents < e.standardBonusCents).length,
        lump: group.filter(e => e.lumpCents > 0).length };
    };
    // 8ad87ae8: people left out of the salary-increase base for a pay change, under the same hidden-record rule.
    const payWindow = (plan: 'standard' | 'h') => calculated.rows.some(e => e.plan === plan && !visibleIds.has(e.id)) ? null
      : { count: calculated.budgets[plan].excludedCount, payrollCents: calculated.budgets[plan].excludedPayrollCents,
        // 5932fc04: people an active IR / ER case takes out of the pool base (count and salary only; no case detail).
        irErCount: calculated.budgets[plan].irErCount, irErPayrollCents: calculated.budgets[plan].irErPayrollCents };
    // 4e3e1af7: who withheld the unit lump sum and when; the name only where the viewer may see that person.
    const [lumpDecision] = unit.policy.lumpUnitCents === 0 ? await tx.select({ at: domainEvent.occurredAt, actorName: person.fullName }).from(domainEvent)
      .leftJoin(appUser, eq(appUser.id, domainEvent.actorId)).leftJoin(person, and(eq(person.id, appUser.personId), visibleSeatHolder))
      .where(and(eq(domainEvent.aggregateType, 'reward-unit'), eq(domainEvent.aggregateId, unitId), eq(domainEvent.eventType, 'reward-unit.lump-updated'))).orderBy(desc(domainEvent.occurredAt)).limit(1) : [];
    // 182c7136: the review's latest 31 Dec data update rides in this statement (app.reward_data_update_view, migration 8270).
    // 251eb59b rev 2: whether this viewer is HR Admin (Rewards) and a configuration editor for the company rides in the
    // same statement (the lump-sum plan switches), so the review read gains no statement.
    // 6ea6a6fc: canCancel is cancelRewardReview's one decider, projected for the header's Cancel review (the service decides).
    // fc1ce5ce: the Team Review sync line (app.reward_unit_sync_state, migration 8860) rides in the same statement.
    const [libraryBinding]=await tx.execute<{bound:boolean;merit:RewardMeritFacts;dataUpdate:RewardDataUpdateRaw|null;rewardAdmin:boolean;configEditor:boolean;canCancel:boolean;sync:RewardUnitSyncState|null}>(sql`select exists(select 1 from reward_unit_setup where unit_id=${unitId}::uuid and tenant_id=${ctx.tenantId}::uuid) as bound,app.reward_unit_merit(${unitId}::uuid) as merit,case when ${unit.kind}='annual' then app.reward_data_update_view(${unitId}::uuid) end as "dataUpdate",
      case when ${unit.kind}='annual' then coalesce(app.reward_admin(${unit.companyId}::uuid),false) else false end as "rewardAdmin",case when ${unit.kind}='annual' then coalesce(app.reward_config_editor(${unit.companyId}::uuid),false) else false end as "configEditor",
      (${unit.status} not in ('approved','posted','withdrawn','rejected') and app.reward_review_cancel_allowed(${unitId}::uuid)) as "canCancel",
      case when ${unit.kind}='annual' then app.reward_unit_sync_state(${unitId}::uuid) end as sync`);
    const dataUpdate = rewardDataUpdateFrom(libraryBinding?.dataUpdate ?? null, { unit, entries, facts, visible, seniorAmounts });
    const fullView = rewardFullView(roles);
    const analytics = includeAnalytics ? await analyticsRowsTx(tx, ctx, {
      unit, roles, rows: calculated.rows, flags, state, effectivePolicy, publicState, uploaded: !!uploadedReview?.present, seniorAmounts,
    }) : null;
    return { ...(analytics ? { analytics } : {}), dataUpdate, libraryBound:libraryBinding?.bound??false,canCancel:libraryBinding?.canCancel===true,sync:libraryBinding?.sync??null,...(caps?{capabilities:{...caps.value,snapshotRefresh:!uploadedReview?.present&&caps.value.snapshotRefresh}}:{}),uploaded:uploadedReview?.present??false,uploadedSummary:uploadedReview?.present?{people:visible.filter(row=>entries.some(e=>e.id===row.id&&e.uploadedAward!==null)).length,incrementCents:visible.reduce((n,e)=>n+e.newBasicCents-e.source.basicCents,0),bonusCents:visible.reduce((n,e)=>n+e.bonusCents,0),lumpCents:visible.reduce((n,e)=>n+e.lumpCents,0)}:null,meritBinding:rewardMeritBinding(libraryBinding?.merit),unit:{...unit,policy:redactPatPolicy(withBoundMerit(effectivePolicy,libraryBinding?.merit),roles)}, poolStatus:publicState?.status??'legacy',seniorAmountsVisible:seniorAmounts, cycle, route, due, payrollDue, name: bu?.name ?? 'Business unit', companyName: co?.name ?? '', roles, members, decisions, returned,
      // 37f82412: pay position before and after (basis points of the approved midpoint), worked out here so
      // the screen never does pay arithmetic. Null where the figures are hidden or no midpoint is configured.
      rows: visible.map(e=>{const {uploadedAward:_award,groupEcDirectReport:_groupEc,restrictedHidden:_hidden,restrictedReadOnly:_readOnly,...safe}=e as typeof e&{uploadedAward?:unknown;groupEcDirectReport?:boolean;restrictedHidden?:boolean;restrictedReadOnly?:boolean};
        const hiddenSenior=!seniorAmounts&&isSeniorPlanMember(unit.policy,e.facts,e.source.grade);
        const midpoint=unit.policy.ranges?.[e.recommendation.promotionGrade??e.source.grade]?.[1];
        const position=(cents:number)=>hiddenSenior||!midpoint?null:ratio(cents,10000,midpoint,'nearest');
        // b945f0cc: position in range (below / within / above) before and after, for the single-person off-cycle view.
        const range=hiddenSenior?null:offcyclePayPosition(unit.policy,e);
        return {...safe,restrictedReadOnly:!!_readOnly && (e.facts.confidentiality === 'ec' || !!_groupEc),crBeforeBp:position(e.source.basicCents),crAfterBp:position(e.newBasicCents),rangeBefore:range?.before.position??null,rangeAfter:range?.after.position??null,totalIncreaseBp:hiddenSenior?null:e.meritBp+e.promotionBp+e.specialBp};}), flags, hiddenCount: entries.length - visible.length,
      // b945f0cc: the company off-cycle balance this request is checked against (aggregates only).
      offcycleBalance: 'offcycleBalance' in calculated ? calculated.offcycleBalance : null,
      budgets: { standard: calculated.budgets.standard, h: calculated.budgets.h },
      // 189d139a: the review's budget-sharing transfers (null outside a Business Unit with a sharing exemption).
      budgetTransfers: facts.source === 'annual' ? facts.limits.transfers ?? null : null,
      bonusCounts: { standard: bonusCounts('standard'), h: bonusCounts('h') },
      payWindow: { standard: payWindow('standard'), h: payWindow('h') },
      lumpDecision: unit.policy.lumpUnitCents === 0 ? { at: lumpDecision ? todayInKualaLumpur(new Date(lumpDecision.at)) : null, actorName: lumpDecision?.actorName ?? null, reason: unit.policy.lumpReason ?? null } : null,
      // 37f82412: one flag decides the simplified approver view (BU CEO, BG CEO, proxy, PBP). The approver
      // projection leaves out the calculation workings, so hiding them is not only a screen choice.
      fullView,
      ec: fullView ? { count: ecRows.length, referenceCents: Math.round(ecRows.reduce((v, e) => v + e.source.basicCents, 0) * .07), incrementCents: ecRows.reduce((v, e) => v + e.newBasicCents - e.source.basicCents, 0), bonusCents: ecRows.reduce((v, e) => v + e.bonusCents + e.lumpCents, 0) } : null,
      suggestedLumpCents: calculated.suggestedLumpCents, lumpUnitCents: calculated.lumpUnitCents,
      suggestedMultiplierBp: calculated.suggestedMultiplierBp, suggestion: (roles.includes('gr')&&'suggestion' in calculated ? calculated.suggestion : null) as RewardMultiplierSuggestion | null, lumpWorking: fullView ? calculated.lumpWorking : [],
      approvalStageEdit: (!!groupScope?.wholeGroup || unit.kind === 'annual' && unit.status === 'ctro') && !uploadedReview?.present &&
        !!caps?.value.figuresEdit && ['gr','ctro','ec'].includes(unit.status) && roles.includes(unit.status as RewardRole),
      // 6cf6ad1c: figure changes at the CTRO step are recorded as overrides with a reason.
      overrideStep: unit.kind === 'annual' && unit.status === 'ctro' && roles.includes('ctro') && !uploadedReview?.present && !!caps?.value.figuresEdit,
      // v42 note for the Company CEO: BU CEO direct reports (BG-confidential) not listed; company totals include them.
      bgHiddenCount: roles.every(role => role === 'bu' || role === 'pbp') ? entries.filter(e => !visibleIds.has(e.id) && e.facts.confidentiality === 'bg' && e.source.personId !== ctx.personId).length : 0,
      canEdit, canConfigure: roles.includes('gr') && unit.status === 'draft' && unit.kind === 'annual',
      // 251eb59b rev 2: the Lump sum tile's Standard / JG H plan switches.
      canSwitchLumpPlans: rewardLumpPlanSwitchAllowed({ kind: unit.kind, status: unit.status, uploaded: !!uploadedReview?.present, roles,
        rewardAdmin: !!libraryBinding?.rewardAdmin, configEditor: !!libraryBinding?.configEditor }),
      posting: await rewardPostingAuthorityTx(tx, unit, roles),
    };
  }
}

// Latest decision by (created_at DESC, id DESC), read through reward_decision RLS: a viewer who cannot
// read the unit's decisions sees no Returned state rather than a widened read.
const latestDecisionActionSql = sql<string | null>`(select d.action from reward_decision d where d.unit_id=${rewardUnit.id} order by d.created_at desc, d.id desc limit 1)`;
/** Derived Returned seat for list rows: null unless the draft's latest decision is a return. */
const returnedSeatSql = sql<'bu' | 'bg' | null>`case when ${rewardUnit.status}='draft' and ${latestDecisionActionSql}='return' then case when ${rewardUnit.offcycle}->>'bgOrigin'='true' or coalesce(${rewardUnit.offcycle}->>'exceptionReason','')<>'' then 'bg' else 'bu' end end`;

/**
 * Reviews returned to a seat the viewer holds (the BU CEO, or the BG CEO for a BG-originated off-cycle
 * request). The reason is the one reward_decision RLS already lets this viewer read; no pay is returned.
 */
export async function returnedRewardUnits(ctx: SessionContext, companyIds?: string[]) {
  return withRewardsTenant(ctx, async tx => {
    if (companyIds && !companyIds.length) return [];
    const rows = await tx.select({ id: rewardUnit.id, kind: rewardUnit.kind, name: businessUnitDisplayName, cycle: rewardCycle.name, toSeat: returnedSeatSql,
      company: rewardCompanyNameSql, due: rewardStageDueSql })
      .from(rewardUnit).innerJoin(rewardCycle, eq(rewardCycle.id, rewardUnit.cycleId)).innerJoin(businessUnit, eq(businessUnit.id, rewardUnit.businessUnitId))
      .where(and(isNull(rewardUnit.deletedAt), eq(rewardUnit.status, 'draft'), ...(companyIds ? [inArray(rewardUnit.companyId, companyIds)] : []),
        sql`${latestDecisionActionSql}='return'`,
        sql`(case when ${rewardUnit.offcycle}->>'bgOrigin'='true' or coalesce(${rewardUnit.offcycle}->>'exceptionReason','')<>'' then 'bg' else 'bu' end) in (select app.reward_roles(${rewardUnit.id}))`))
      .orderBy(asc(rewardUnit.updatedAt), asc(rewardUnit.id));
    const out = [];
    for (const row of rows) {
      // 0bf0b3f9 D3 option A: the actor named in this same statement through app.actor_display_names (actorNameOf).
      const [latest] = await tx.select({ action: rewardDecision.action, fromStage: rewardDecision.fromStage, toStage: rewardDecision.toStage, reason: rewardDecision.reason, actorId: rewardDecision.actorId, actorName: actorNameOf(rewardDecision.actorId), createdAt: rewardDecision.createdAt })
        .from(rewardDecision)
        .where(eq(rewardDecision.unitId, row.id)).orderBy(desc(rewardDecision.createdAt), desc(rewardDecision.id)).limit(1);
      const state = returnedState('draft', latest, row.toSeat === 'bg');
      if (state) out.push({ id: row.id, kind: row.kind, name: row.name, cycle: row.cycle, company: row.company, due: row.due, toSeat: state.toSeat, reason: state.reason, returnedAt: state.at, actorName: latest.actorName ?? null });
    }
    return out;
  });
}

// Seat holders' names use the canonical workforce read (as Reward access administration does), never general person RLS.
const visibleSeatHolder = sql<boolean>`app.access_workforce_person(${person.id}, 'workforce.view')`;
const ANNUAL_ROUTE: RewardRole[] = ['bu', 'bg', 'gr', 'ctro', 'ec'];
/**
 * The Rewards configuration list (7a8102a7). Besides the row it returns, per review: the current seat and its
 * active holders (a name only where the viewer may read that person), the calendar due date, and totals only
 * — people and verified counts — read through reward_entry RLS: null when the viewer holds no seat on the
 * review, never a partial count, and never any pay or a per-category count.
 */
export async function listRewardUnits(ctx: SessionContext, companyIds: string[], existingTx?: AiReadTx) {
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  companyIds = companyIds.slice();
  if(!existingTx)await observeRewardConfigurationAccess(ctx);

  return withCanonicalAiReadTx(ctx, existingTx, 'rewards', withRewardsTenant, tx=>listRewardUnitsTx(tx,companyIds));
}
/** Native audit is deliberately a separately committed WRITE before the presentation snapshot. */
const rewardConfigurationObservation=sql`select app.reward_access_observe(NULL::uuid)`;
async function observeRewardConfigurationAccess(ctx:SessionContext){
  await withRewardsTenant(ctx,tx=>tx.execute(rewardConfigurationObservation));
}
/** Preserve the old configuration landing's observer after it moves to Plans. */
export async function observeRewardPlanLandingAccess(supplied:SessionContext){
  const ctx={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
  if(!ctx.userId||ctx.agent||ctx.entitlementsExempt!==undefined||ctx.statutoryOverride!==undefined)return;
  await withRewardsTenant(ctx,tx=>tx.execute(sql`${rewardConfigurationObservation}
    where app.principal_snapshot_current() is true
      and (${isAdmin(ctx)} or exists(select 1 from company c
        where c.tenant_id=app.current_tenant_id() and app.reward_setup_allowed(NULL,'manage')))`));
}
export type RewardConfigurationFilters={cycle?:string;company?:string;unit?:string;stage?:string};
/** UI choices are snapshot facts; commands retain their current authority and revalidation. */
export async function rewardConfigurationListView(ctx:SessionContext,companyIds:string[],filters:RewardConfigurationFilters={}){
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  companyIds=companyIds.slice();filters={...filters};
  await observeRewardConfigurationAccess(ctx);
  return withModulePresentationRead(ctx,'rewards',async tx=>{
    const all=await listRewardUnitsTx(tx,companyIds);
    const units=all.filter(u=>(!filters.cycle||u.cycleId===filters.cycle)&&(!filters.company||u.companyId===filters.company)&&(!filters.unit||u.businessUnitId===filters.unit)&&(!filters.stage||u.status===filters.stage));
    const coverage=new Map((await rewardUnitCoverage(tx,units.filter(u=>!['posted','withdrawn','rejected'].includes(u.status)).map(u=>u.id))).map(c=>[c.unitId,c.missing.length]));
    return {all,units,coverage};
  });
}
async function listRewardUnitsTx(tx:Tx,companyIds:string[]){
    if (!companyIds.length) return [];
    const seated = sql`exists(select 1 from app.reward_roles(${rewardUnit.id}))`;
    const rows = await tx.select({ id: rewardUnit.id, cycleId: rewardCycle.id, cycle: rewardCycle.name, kind: rewardUnit.kind, year: rewardCycle.year, companyId: rewardUnit.companyId, company: company.legalName, businessUnitId: rewardUnit.businessUnitId, unit: businessUnitDisplayName, status: rewardUnit.status, returnedTo: returnedSeatSql, revision: rewardUnit.revision, canConfigure:sql<boolean>`${rewardUnit.status}='draft' and ${rewardUnit.kind}='annual' and 'gr' in (select app.reward_roles(${rewardUnit.id}))`, deletionReason:sql<import('./maintenance').RewardDeletionReason|null>`case when app.reward_admin(${rewardUnit.companyId}) or coalesce(app.reward_full_config_admin(),false) then app.reward_deletion_reason(${rewardUnit.id}) else 'locked' end`,
      bgOrigin: sql<boolean>`(coalesce(${rewardUnit.offcycle}->>'bgOrigin','false')='true' or coalesce(${rewardUnit.offcycle}->>'exceptionReason','')<>'')`,
      effectiveFrom: sql<string | null>`${rewardUnit.policy}->>'effectiveFrom'`,
      people: sql<number | null>`case when ${seated} then (select count(*)::int from reward_entry e where e.unit_id=${rewardUnit.id}) end`,
      verified: sql<number | null>`case when ${seated} then (select count(*)::int from reward_entry e where e.unit_id=${rewardUnit.id} and e.facts->>'reviewed'='true') end`,
      // 56595838: the shared configuration version the review started from, and whether its own settings changed since.
      policyOrigin: sql<{ versionId: string; revision: number; name: string; changed: boolean } | null>`app.reward_policy_unit_origin(${rewardUnit.id})`,
      // 62e743ed, 6ea6a6fc: cancelRewardReview's decider, projected for the row actions (the service still decides).
      canCancel: sql<boolean>`${rewardUnit.status} not in ('approved','posted','withdrawn','rejected') and app.reward_review_cancel_allowed(${rewardUnit.id})` })
      .from(rewardUnit).innerJoin(rewardCycle, eq(rewardCycle.id, rewardUnit.cycleId)).innerJoin(company, eq(company.id, rewardUnit.companyId)).innerJoin(businessUnit, eq(businessUnit.id, rewardUnit.businessUnitId))
      .where(and(inArray(rewardUnit.companyId, companyIds),isNull(rewardUnit.deletedAt))).orderBy(desc(rewardCycle.year), asc(rewardCycle.name), asc(businessUnitDisplayName), asc(rewardUnit.id));
    if (!rows.length) return [];
    const ids = rows.map(r => r.id);
    // Off-cycle seats: only the first seat depends on the request's route; later stages are their own seat.
    const routeOf = (r: typeof rows[number]): RewardRole[] => r.kind === 'annual' ? ANNUAL_ROUTE : [r.bgOrigin ? 'bg' : 'bu', 'bg', 'gr', 'ctro', 'ec'];
    const holders = await tx.select({ unitId: rewardMember.unitId, role: rewardMember.role, name: person.fullName }).from(rewardMember)
      .innerJoin(appUser, and(eq(appUser.id, rewardMember.userId), isNull(appUser.archivedAt), sql`not app.login_blocked(${appUser.id})`))
      .leftJoin(person, and(eq(person.id, appUser.personId), visibleSeatHolder))
      .where(and(inArray(rewardMember.unitId, ids),sql`app.reward_member_eligible(${rewardMember.id})`)).orderBy(asc(person.fullName), asc(rewardMember.userId));
    const calendars = new Map((await tx.select().from(rewardCalendar).where(inArray(rewardCalendar.cycleId, [...new Set(rows.map(r => r.cycleId))])))
      .map(c => [`${c.cycleId}:${c.companyId}`, calendarValues(c)]));
    const offcycle = rows.filter(r => r.kind !== 'annual').map(r => r.id);
    const decisions = offcycle.length ? await tx.select({ unitId: rewardDecision.unitId, toStage: rewardDecision.toStage, createdAt: rewardDecision.createdAt }).from(rewardDecision).where(inArray(rewardDecision.unitId, offcycle)).orderBy(desc(rewardDecision.createdAt), desc(rewardDecision.id)) : [];
    // Who cancelled, when and why: the audit event (domain_event RLS: administrators), the actor's name only where readable.
    const withdrawn = rows.filter(r => r.status === 'withdrawn').map(r => r.id);
    const cancellations = withdrawn.length ? await tx.select({ unitId: domainEvent.aggregateId, at: domainEvent.occurredAt, reason: sql<string | null>`${domainEvent.payload}->>'reason'`, actorName: person.fullName }).from(domainEvent)
      .leftJoin(appUser, eq(appUser.id, domainEvent.actorId)).leftJoin(person, and(eq(person.id, appUser.personId), visibleSeatHolder))
      .where(and(eq(domainEvent.aggregateType, 'reward-unit'), eq(domainEvent.eventType, 'reward-unit.cancelled'), inArray(domainEvent.aggregateId, withdrawn))).orderBy(desc(domainEvent.occurredAt)) : [];
    const uploadStates=await tx.execute<{unitId:string;pending:boolean}>(sql`select unit_id as "unitId",(current_version=0 or checked_version is distinct from current_version) as pending from reward_uploaded_review where tenant_id=app.current_tenant_id() and unit_id in (${sql.join(ids.map(id=>sql`${id}::uuid`),sql`, `)})`);const uploadedIds=new Set(uploadStates.map(r=>r.unitId));
    const today = todayInKualaLumpur();
    return rows.map(r => {
      const seat = rewardStageSeat(r.status, routeOf(r));
      const latest = decisions.find(d => d.unitId === r.id);
      const due = rewardStageDue(calendars.get(`${r.cycleId}:${r.companyId}`) ?? null, { kind: r.kind, status: r.status, returned: !!r.returnedTo, enteredOn: latest && latest.toStage === r.status ? todayInKualaLumpur(new Date(latest.createdAt)) : null });
      const c = cancellations.find(x => x.unitId === r.id);
      return { ...r,...(uploadedIds.has(r.id)?{uploaded:true as const,uploadPending:uploadStates.find(u=>u.unitId===r.id)?.pending??false}:{}), seat, holders: seat ? holders.filter(h => h.unitId === r.id && h.role === seat).map(h => h.name ?? null) : [], due, daysUntilDue: due ? rewardDaysUntil(due, today) : null,
        cancellation: c ? { on: todayInKualaLumpur(new Date(c.at)), reason: c.reason ?? '', by: c.actorName ?? null } : null };
    });
}

export async function rewardSetupChoices(ctx: SessionContext, companyIds: string[],options:{includeArchived?:boolean;sharedPolicy?:boolean;fields?:readonly ('units'|'users'|'cycles')[]}={}) {
  return withRewardsTenant(ctx, async tx => {
    // Outer qualifiers stay literal: Drizzle strips Column qualifiers in single-table SELECT fields.
    const companies = companyIds.length ? await tx.select({ id: company.id, name: company.legalName,archived:sql<boolean>`${company.archivedAt} is not null`,excludedYears:sql<number[]>`array(select e.year from reward_company_exclusion e where e.tenant_id="company"."tenant_id" and e.company_id="company"."id" and e.ended_at is null order by e.year)` }).from(company).where(and(options.sharedPolicy?undefined:isNull(company.archivedAt),inArray(company.id, companyIds),sql`app.reward_admin(${company.id})`,options.sharedPolicy?eq(company.currency,'MYR'):undefined)).orderBy(asc(company.legalName)) : [];
    if (!companies.length) return { companies: [], units: [], users: [], cycles: [] };
    const fields = options.fields ?? ['units', 'users', 'cycles'];
    const units = fields.includes('units') ? await tx.select({ id: businessUnit.id, companyId: businessUnit.companyId, name:businessUnitDisplayName, global: businessUnit.isGlobal,archived:sql<boolean>`${businessUnit.archivedAt} is not null` }).from(businessUnit).where(and(options.includeArchived?undefined:isNull(businessUnit.archivedAt), or(inArray(businessUnit.companyId, companies.map(c => c.id)), eq(businessUnit.isGlobal, true)))).orderBy(asc(businessUnit.code),asc(businessUnit.id)) : [];
    const users = fields.includes('users') ? await tx.select({ id: appUser.id, name: person.fullName, email: person.primaryEmail }).from(appUser).innerJoin(person, and(eq(person.id, appUser.personId),sql`app.access_workforce_person(${person.id}, 'workforce.view')`)).where(and(isNull(appUser.archivedAt), sql`not app.login_blocked(${appUser.id})`)).orderBy(asc(person.fullName), asc(appUser.id)) : [];
    const cycles = fields.includes('cycles') ? await tx.select({ id: rewardCycle.id, name: rewardCycle.name, year: rewardCycle.year }).from(rewardCycle).orderBy(desc(rewardCycle.year), asc(rewardCycle.name)) : [];
    return { companies, units, users, cycles };
  });
}

/** Configuration carries policy and participants, never the employee salary roster. */
export async function getRewardConfiguration(ctx: SessionContext, unitId: string) {
  idSchema.parse(unitId);
  return withRewardsTenant(ctx, async tx => {
    const [unit] = await tx.select().from(rewardUnit).where(eq(rewardUnit.id, unitId));
    if (!unit || unit.deletedAt) throw new RewardError('Reward unit not found or access has been removed.');
    const roles = await rolesFor(tx, unitId);
    const [prep]=await tx.execute<{value:RewardPreparationView|null}>(sql`select app.reward_preparation_view(${unitId}::uuid) as value`);
    if(prep?.value?.required&&!prep.value.setupVisible)throw new RewardError('You do not have access to Unit set-up.');
    const [admin] = await tx.execute<{ ok: boolean }>(sql`select app.reward_admin(${unit.companyId}::uuid) as ok`);
    if (!admin?.ok && !roles.includes('gr')) throw new RewardError('Rewards configuration requires company administrator or Group Rewards access.');
    const [cycle] = await tx.select({ name: rewardCycle.name, year: rewardCycle.year }).from(rewardCycle).where(eq(rewardCycle.id, unit.cycleId));
    const [bu] = await tx.select({ name: businessUnitDisplayName }).from(businessUnit).where(eq(businessUnit.id, unit.businessUnitId));
    const members = await tx.select({ id: rewardMember.id, userId: rewardMember.userId, role: rewardMember.role }).from(rewardMember).where(eq(rewardMember.unitId, unitId)).orderBy(asc(rewardMember.role), asc(rewardMember.userId));
    const [originRow]=await tx.execute<{origin:{versionId:string;revision:number;name:string;changed:boolean}|null}>(sql`select app.reward_policy_unit_origin(${unitId}::uuid) as origin`);
    const [libraryBinding]=await tx.execute<{bound:boolean;merit:RewardMeritFacts}>(sql`select exists(select 1 from reward_unit_setup where unit_id=${unitId}::uuid and tenant_id=${ctx.tenantId}::uuid) as bound,app.reward_unit_merit(${unitId}::uuid) as merit`);
    // fc804e8c follow-up: once the reward year has a Limit Controls version, the pools and lump-sum settings are read-only here.
    const limitsOwned=(await rewardLimitsForUnitTx(tx,unit)).source==='version';
    return { libraryBound:libraryBinding?.bound??false,limitsOwned,meritBinding:rewardMeritBinding(libraryBinding?.merit),unit:{...unit,policy:redactPatPolicy(withBoundMerit(effectiveRewardPolicy(unit.policy,await governanceStateTx(tx,unitId)),libraryBinding?.merit),roles)}, cycle, name: bu?.name ?? 'Business unit', members,canReadPat:roles.includes('gr'),policyOrigin:originRow?.origin??null,
      canConfigure: !(prep?.value?.required&&prep.value.released) && roles.includes('gr') && unit.status === 'draft' && unit.kind === 'annual',
      canManageMembers: !!admin?.ok && unit.status === 'draft',
    };
  });
}

export type PlannedRewardUnitInput={name?:string;year:number;companyId:string;businessUnitId:string;cycleId?:string;snapshotDate:string;sharedPolicyVersionId?:string;approvedPlanVersionId?:string};
export async function createRewardUnit(ctx:SessionContext,raw:PlannedRewardUnitInput){
 if(!raw.approvedPlanVersionId)throw new RewardError('Create unit reviews from an approved (active) Shared Rewards Configuration.');
 return withRewardsTenant(ctx,tx=>createRewardUnitTx(tx,ctx,raw));
}
/** Internal transaction seam used by approved bulk creation; SQL rechecks all authority and frozen bindings. */
export async function createRewardUnitTx(tx:Tx,ctx:SessionContext,raw:PlannedRewardUnitInput){
 const version=idSchema.parse(raw.approvedPlanVersionId),companyId=idSchema.parse(raw.companyId),businessUnitId=idSchema.parse(raw.businessUnitId);
 await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
 await setupLock(tx,ctx,'plans');
 await setupLock(tx,ctx,'pat:'+companyId+':'+setupYear.parse(raw.year));
 const resolved=await approvedPlanPolicyTx(tx,ctx,version,companyId,businessUnitId);
 if(raw.year!==resolved.setup.year||raw.snapshotDate!==resolved.setup.snapshotDate||raw.name&&raw.name!==resolved.setup.cycleName||raw.cycleId)throw new RewardError('Use the frozen approved plan cycle, year and snapshot date.');
 const [created]=await tx.execute<{id:string}>(sql`select app.reward_config_create_planned_unit(${version}::uuid,${raw.companyId}::uuid,${raw.businessUnitId}::uuid) as id`);
 const binding=await completePlannedRewardUnitTx(tx,ctx,created.id);
 // The completion reads the binding the SQL creator stored; it is the plan, libraries and PAT resolved above.
 if(binding.planVersionId!==version||binding.salaryVersionId!==resolved.binding.salaryVersionId||binding.bonusVersionId!==resolved.binding.bonusVersionId||binding.patVersionId!==resolved.pat.id)throw new RewardError('Use the frozen approved plan cycle, year and snapshot date.');
 return created.id;
}

/**
 * The one completion of a review the SQL creator (app.reward_config_create_planned_unit) has just inserted from an
 * approved plan, shared by createRewardUnitTx and the Review Plans job (packs/rewards/review-plans-job.ts), for every
 * creator: Group Rewards (seated) and, since board 9f987772, CTRO and HR Admin, who hold no seat on the review. It runs
 * in the creating transaction, after the creator, and takes no lock of its own: each caller keeps its locks.
 *
 * The owner reader app.reward_config_created_unit_source admits only the review this transaction's creation lease names
 * and returns its entries, binding, confidentiality floors (6fd08f37; BG/EC seats assigned later re-derive through the
 * access commit), OneHR results and job architecture. The engine computes the governance state, the public budget
 * snapshot and the payroll basis here in TypeScript, exactly as before; app.reward_config_created_unit_complete stores
 * them (enriched entries, governance row, digest, public projection, PAT basis) and closes the lease. No money is
 * computed in SQL beyond the PAT basis fingerprint the installed recorder already computes.
 */
export async function completePlannedRewardUnitTx(tx:Tx,ctx:SessionContext,unitId:string){
 const [read]=await tx.execute<{value:unknown}>(sql`select app.reward_config_created_unit_source(${idSchema.parse(unitId)}::uuid) as value`);
 const created=createdUnitSourceSchema.parse(read?.value);
 const {unit,binding}=created;
 const entries:RewardEntryRow[]=created.entries.map(entry=>({...entry,caseEffects:entry.caseEffects??null,createdAt:new Date(entry.createdAt),updatedAt:new Date(entry.updatedAt)}));
 const floors=new Map(created.floors.map(floor=>[floor.employmentId,{level:floor.level,managerEmploymentId:floor.managerEmploymentId}]));
 const enriched=entries.map((entry):RewardEntryRow=>{
  const raw=created.architecture[entry.employmentId],architecture=raw===undefined||raw===null?null:rewardArchitectureSourceSchema.parse(raw);
  const source=sourceWithFloor({...entry.source,onehr:(created.onehr[entry.employmentId]??null) as RewardEntryRow['source']['onehr'],architecture},floors.get(entry.employmentId));
  return {...entry,source,facts:{...entry.facts,confidentiality:source.confidentialityFloor??'standard'}};
 });
 const inputs=binding.inputs,state:RewardGovernance={...emptyGovernance(),inputs:{...inputs,multiplierBp:unit.policy.bonusStructure==='branch'?10000:null,branchRatings:{}},selection:{employmentIds:[],proposedBy:idSchema.parse(ctx.userId),confirmedBy:null,confirmedAt:null}};
 const digest=createHash('sha256').update(JSON.stringify(state)).digest('hex');
 const {snapshot,standardPayrollCents,hPayrollCents}=governanceProjection({...unit.policy,unitGovernanceDigest:digest},enriched,state);
 await tx.execute(sql`select app.reward_config_created_unit_complete(${unit.id}::uuid,${JSON.stringify(enriched.map(e=>({id:e.id,source:e.source,facts:e.facts})))}::text::jsonb,
  ${JSON.stringify(state)}::text::jsonb,${digest},${JSON.stringify(snapshot)}::text::jsonb,${standardPayrollCents}::bigint,${hPayrollCents}::bigint)`);
 await stamp(tx,ctx,unit.id,'created',{cycleId:unit.cycleId,employeeCount:entries.length,sharedPolicyVersionId:binding.planVersionId,salaryVersionId:binding.salaryVersionId,bonusVersionId:binding.bonusVersionId,patVersionId:binding.patVersionId});
 return {planVersionId:binding.planVersionId,salaryVersionId:binding.salaryVersionId,bonusVersionId:binding.bonusVersionId,patVersionId:binding.patVersionId};
}
type RewardEntryRow=typeof rewardEntry.$inferSelect;
const createdUnitSourceSchema=z.object({
 unit:z.object({id:idSchema,cycleId:idSchema,companyId:idSchema,snapshotDate:z.string(),policy:z.custom<RewardPolicy>(value=>!!value&&typeof value==='object')}),
 binding:z.object({planVersionId:idSchema,salaryVersionId:idSchema,bonusVersionId:idSchema,patVersionId:idSchema,inputs:z.custom<PatVersion['inputs']>(value=>!!value&&typeof value==='object')}),
 entries:z.array(z.object({id:idSchema,tenantId:idSchema,unitId:idSchema,employmentId:idSchema,source:z.custom<RewardEntryRow['source']>(value=>!!value&&typeof value==='object'),
  facts:z.custom<RewardEntryRow['facts']>(value=>!!value&&typeof value==='object'),recommendation:z.custom<RewardEntryRow['recommendation']>(value=>!!value&&typeof value==='object'),
  // 5932fc04 (8410): the entry's IR / ER case projection, stamped on insert; absent from a pre-8410 reader means none.
  caseEffects:z.custom<RewardEntryRow['caseEffects']>(value=>value===null||!!value&&typeof value==='object').nullable().optional(),
  enactedCompensationId:idSchema.nullable(),createdAt:z.string(),updatedAt:z.string()})),
 floors:z.array(z.object({employmentId:idSchema,level:z.enum(['bg','ec']),managerEmploymentId:idSchema})),
 onehr:z.record(z.string(),z.unknown()),architecture:z.record(z.string(),z.unknown()),
});

export async function saveRewardPolicy(ctx: SessionContext, unitId: string, revision: number, raw: unknown) {
  const parsed = policySchema.parse(raw);
  return withRewardsTenant(ctx, async tx => {
    await assertRewardPreparationMutableTx(tx,unitId);
    const { unit, roles } = await load(tx, unitId, true); assertRevision(unit, revision); assertUnlocked(unit);
    // bcd7cc0f: the unit multiplier has one writer (saveRewardMultiplier), which previews it and records a reason.
    // 4e3e1af7 / 8ad87ae8: the lump reason and pay-window decisions also have their own writers.
    const { lumpReason: _lr, payWindowKeep: _pk, unitGovernanceDigest:_gd, ...settings } = parsed;
    const policy: RewardPolicy = { ...settings, multiplierBp: unit.policy.multiplierBp, ...(unit.policy.unitGovernanceDigest?{unitGovernanceDigest:unit.policy.unitGovernanceDigest}:{}),
      ...(unit.policy.lumpReason ? { lumpReason: unit.policy.lumpReason } : {}), ...(unit.policy.payWindowKeep ? { payWindowKeep: unit.policy.payWindowKeep } : {}) };
    if (!roles.includes('gr')) throw new RewardError('Only Group Rewards may change policy.');
    // fc804e8c follow-up: with a Limit Controls version for the year, Limit Controls own the pools and lump-sum settings;
    // the review keeps its stored values unchanged (they are not used while the version applies).
    if ((await rewardLimitsForUnitTx(tx, unit)).source === 'version') Object.assign(policy, { standardPools: unit.policy.standardPools, hPools: unit.policy.hPools, lumpShareBp: unit.policy.lumpShareBp, lumpStepCents: unit.policy.lumpStepCents, lumpCapCents: unit.policy.lumpCapCents });
    const [libraryBinding]=await tx.execute<{bound:boolean;merit:RewardMeritFacts}>(sql`select exists(select 1 from reward_unit_setup where unit_id=${unitId}::uuid and tenant_id=${ctx.tenantId}::uuid) as bound,app.reward_unit_merit(${unitId}::uuid) as merit`);// e87723c4: a review bound to a Matrices merit version keeps its stored matrix; the version owns the merit %.
    if(libraryBinding?.merit?.version)policy.meritMatrix=unit.policy.meritMatrix;
    if(libraryBinding?.bound&&(['ranges','bonusMatrix','bonusStructure','branchFactors']as const).some(key=>!isDeepStrictEqual(policy[key],unit.policy[key])))throw new RewardError('Consumed salary and bonus libraries are read-only. Approve a new plan version for future reviews.');
    assertRewardPolicyGrids(policy);
    const governance=await governanceStateTx(tx,unitId);
    for(const key of ['patActual','patTarget','targetMonthsBp','multiplierBp','branchRatings','exemptReason'] as const)Object.assign(policy,{[key]:unit.policy[key]});
    if (unit.kind !== 'annual') throw new RewardError('Off-cycle reviews inherit their annual policy.');
    if (policy.year !== unit.policy.year) throw new RewardError('The reward year cannot change after the roster is created.');
    if (policy.seniorMembershipMode !== unit.policy.seniorMembershipMode ||
        policy.seniorMembershipMode !== 'named-members' && !isDeepStrictEqual(policy.seniorGrades, unit.policy.seniorGrades)) {
      throw new RewardError('Preview and confirm named Senior Plan membership before changing the legacy eligibility rule.');
    }
    await tx.update(rewardUnit).set({ policy }).where(eq(rewardUnit.id, unitId)); await touch(tx, unitId);
    // Field-level before/after of the changed policy keys (62e743ed); policy inputs only, never employee pay.
    const changed = (Object.keys(policy) as (keyof RewardPolicy)[]).filter(k => !isDeepStrictEqual(policy[k], unit.policy[k]));
    await stamp(tx, ctx, unitId, 'policy-updated', { revision: unit.revision + 1, before: Object.fromEntries(changed.map(k => [k, unit.policy[k] ?? null])), after: Object.fromEntries(changed.map(k => [k, policy[k] ?? null])) });
  });
}

/**
 * bcd7cc0f — the unit bonus multiplier override (Group Rewards, Draft annual review, standard structure).
 * A preview recalculates both plans with the candidate and binds the result to the actor, revision and inputs;
 * the save refuses a stale preview, a reason under 10 characters, and any plan above 100% of its bonus pool
 * unless the review already holds a budget-cap exemption. Utilisation is returned as rates, never amounts.
 */
const multiplierInputSchema = bpSchema.nullable();
function assertMultiplierAuthority(unit: typeof rewardUnit.$inferSelect, revision: number, roles: RewardRole[]) {
  assertRevision(unit, revision); assertUnlocked(unit);
  if (!roles.includes('gr')) throw new RewardError('Only Group Rewards may change the unit multiplier.');
  if (unit.kind !== 'annual') throw new RewardError('Off-cycle reviews inherit their annual policy.');
  if (unit.policy.bonusStructure === 'branch') throw new RewardError('The unit multiplier is not used because this review uses branch factors.');
}
function prepareRewardMultiplier(ctx: SessionContext, unit: typeof rewardUnit.$inferSelect, entries: RewardEntry[], multiplierBp: number | null,controls:import('./engine').RewardCalculationControls={}) {
  const now = calculateRewards(entries, unit.policy,controls), next = calculateRewards(entries, { ...unit.policy, multiplierBp },controls);
  const utilisation = (b: { bonusUsedCents: number; bonusPoolCents: number }) => b.bonusPoolCents > 0 ? ratio(b.bonusUsedCents, 10000, b.bonusPoolCents, 'nearest') : null;
  // Board fc804e8c: "over" is the confirmed bonus pool cap (100% on the baseline).
  const capBp = controls.limits?.values['bonus.poolCap'].value ?? 10000;
  const plans = (['standard', 'h'] as const).map(plan => ({ plan, nowBp: utilisation(now.budgets[plan]), afterBp: utilisation(next.budgets[plan]), over: next.budgets[plan].bonusUsedCents * 10000 > next.budgets[plan].bonusPoolCents * capBp }));
  // Board ce856fee: the company's exemption for the cycle (Configuration › Exemptions) decides when it has one.
  const exempt = controls.limits?.budgetExemption ?? !!unit.policy.exemptReason;
  const token = createHash('sha256').update(JSON.stringify({ actor: { userId: ctx.userId, personId: ctx.personId }, unitId: unit.id, revision: unit.revision, snapshot: digest(unit, entries), multiplierBp })).digest('hex');
  return { unitId: unit.id, revision: unit.revision, beforeBp: unit.policy.multiplierBp, requestedBp: multiplierBp, effectiveBp: multiplierBp ?? next.suggestedMultiplierBp, plans, exempt, blocked: (controls.poolStatus==='final'||!exempt) && plans.some(p => p.over), digest: token };
}
export async function previewRewardMultiplier(ctx: SessionContext, unitId: string, revision: number, multiplierBp: number | null) {
  const value = multiplierInputSchema.parse(multiplierBp);
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId);
    assertMultiplierAuthority(unit, revision, roles);
    const state=await governanceStateTx(tx,unitId),publicState=await governancePublicTx(tx,unitId);
    return prepareRewardMultiplier(ctx, {...unit,policy:effectiveRewardPolicy(unit.policy,state)}, entries, value,{...(publicState?{bonusPools:publicState.pools,poolStatus:publicState.status}:{}),limits:await rewardLimitsForUnitTx(tx,unit)});
  });
}
export async function saveRewardMultiplier(ctx: SessionContext, unitId: string, revision: number, multiplierBp: number | null, reason: string, previewDigest: string) {
  const value = multiplierInputSchema.parse(multiplierBp); z.string().regex(/^[a-f0-9]{64}$/).parse(previewDigest);
  const why = z.string().trim().max(2000).parse(reason);
  if (why.length < 10) throw new RewardError('Explain the unit multiplier change in at least 10 characters.');
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId, true);
    assertMultiplierAuthority(unit, revision, roles);
    const state=await governanceStateTx(tx,unitId),publicState=await governancePublicTx(tx,unitId),effective=effectiveRewardPolicy(unit.policy,state);
    const prepared = prepareRewardMultiplier(ctx, {...unit,policy:effective}, entries, value,{...(publicState?{bonusPools:publicState.pools,poolStatus:publicState.status}:{}),limits:await rewardLimitsForUnitTx(tx,unit)});
    if (prepared.digest !== previewDigest) throw new RewardError('The review changed. Check the impact again before saving.');
    if (prepared.blocked) throw new RewardError(publicState?.status==='final'?'A plan would exceed 100% of its final bonus pool. A budget exemption does not bypass the final-pool cap.':'A plan would exceed 100% of its bonus pool and this review has no budget-cap exemption.');
    if(state?.inputs)await saveGovernanceTx(tx,ctx,unitId,state,{...state,inputs:{...state.inputs,multiplierBp:value}},'unit-inputs-updated',why);
    else {await tx.update(rewardUnit).set({ policy: { ...unit.policy, multiplierBp: value } }).where(eq(rewardUnit.id, unitId)); await touch(tx, unitId);}
    await stamp(tx, ctx, unitId, 'multiplier-updated', { revision: unit.revision + 1, before: effective.multiplierBp, after: value, reason: why });
  });
}

const seniorSelectionSchema = z.object({
  employmentIds: z.array(idSchema).max(5000),
  adoptLegacy: z.boolean(),
}).strict();
export type SeniorPlanSelection = z.infer<typeof seniorSelectionSchema>;
type SeniorRosterEntry = RewardEntry & { employmentId: string };

function seniorMembershipProjection(unit: typeof rewardUnit.$inferSelect, entries: SeniorRosterEntry[], roles: RewardRole[], ctx: SessionContext) {
  return {
    mode: unit.policy.seniorMembershipMode ?? ('legacy-grades' as const),
    rows: entries.filter(entry => visibleEntry(entry, roles, ctx.personId)).map(entry => ({
      employmentId: entry.employmentId, name: entry.source.name, employeeCode: entry.source.employeeCode,
      member: isSeniorPlanMember(unit.policy, entry.facts, entry.source.grade),eligible:seniorGrade(entry.source.grade),grade:entry.source.grade,
    })),
  };
}
function assertSeniorSelectionAuthority(unit: typeof rewardUnit.$inferSelect, revision: number, roles: RewardRole[]) {
  assertRevision(unit, revision); assertUnlocked(unit);
  if (unit.kind !== 'annual' || !roles.includes('gr')) throw new RewardError('Only Group Rewards may configure Senior Plan membership in a draft annual review.');
}

/** A separate, intentionally pay-free projection; administrative role management never loads this roster. */
export async function getRewardSeniorMembership(ctx: SessionContext, unitId: string) {
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId, false, 'review.view', 'senior.manage');
    if (!roles.includes('gr')) throw new RewardError('Group Rewards membership access is required.');
    return { unitId, revision: unit.revision, canEdit: unit.kind === 'annual' && unit.status === 'draft', ...seniorMembershipProjection(unit, entries, roles, ctx) };
  });
}

function prepareSeniorSelection(ctx: SessionContext, unit: typeof rewardUnit.$inferSelect, entries: SeniorRosterEntry[], roles: RewardRole[], raw: unknown) {
  const input = seniorSelectionSchema.parse(raw);
  const selected = new Set(input.employmentIds);
  if (selected.size !== input.employmentIds.length) throw new RewardError('Select each employee only once.');
  const visible = new Set(entries.filter(entry => visibleEntry(entry, roles, ctx.personId)).map(entry => entry.employmentId));
  if (input.employmentIds.some(id => !visible.has(id))) throw new RewardError('A selected employee is not in your visible review roster. Reload the review.');
  if (input.employmentIds.some(id => !entries.some(entry=>entry.employmentId===id&&seniorGrade(entry.source.grade)))) throw new RewardError('Only employees in JG 21, 22 or 23 may be selected for the Senior plan.');
  const legacy = unit.policy.seniorMembershipMode !== 'named-members';
  if (legacy && !input.adoptLegacy) throw new RewardError('Confirm conversion from the saved grade rule to named membership.');
  const updated = entries.map(entry => {
    const before = isSeniorPlanMember(unit.policy, entry.facts, entry.source.grade);
    // Preserve effective membership of own-person/otherwise hidden entries during conversion.
    const after = visible.has(entry.employmentId) ? selected.has(entry.employmentId) : before;
    return { ...entry, facts: { ...entry.facts, seniorPlan: after, reviewed: before === after ? entry.facts.reviewed : false } };
  });
  const token = createHash('sha256').update(JSON.stringify({
    actor: { userId: ctx.userId, personId: ctx.personId }, unitId: unit.id, revision: unit.revision,
    snapshot: digest(unit, entries), rosterIds: entries.map(entry => [entry.id, entry.employmentId]), selected: [...selected].sort(), adoptLegacy: input.adoptLegacy,
  })).digest('hex');
  const projection = seniorMembershipProjection(unit, entries, roles, ctx);
  return { token, updated, projection, selected, legacy };
}

export async function previewRewardSeniorMembership(ctx: SessionContext, unitId: string, revision: number, raw: unknown) {
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId, false, 'review.view', 'senior.manage');
    assertSeniorSelectionAuthority(unit, revision, roles);
    const prepared = prepareSeniorSelection(ctx, unit, entries, roles, raw);
    return { unitId, revision, digest: prepared.token, convertingLegacy: prepared.legacy,
      rows: prepared.projection.rows.map(row => ({ ...row, nextMember: prepared.selected.has(row.employmentId) })),
    };
  });
}

export async function saveRewardSeniorMembership(ctx: SessionContext, unitId: string, revision: number, raw: unknown, previewDigest: string) {
  z.string().regex(/^[a-f0-9]{64}$/).parse(previewDigest);
  return withRewardsTenant(ctx, async tx => {
    await assertRewardPreparationMutableTx(tx,unitId);
    const { unit, roles, entries, delegated } = await load(tx, unitId, true, 'review.view', 'senior.manage');
    assertSeniorSelectionAuthority(unit, revision, roles);
    const prepared = prepareSeniorSelection(ctx, unit, entries, roles, raw);
    if (prepared.token !== previewDigest) throw new RewardError('Membership or the review changed. Preview it again before saving.');
    const changedIds: string[] = [];
    const previous = new Map(entries.map(entry => [entry.id, entry]));
    for (const entry of prepared.updated) {
      const old = previous.get(entry.id)!;
      if (isDeepStrictEqual(old.facts, entry.facts)) continue;
      await tx.update(rewardEntry).set({ facts: entry.facts, updatedAt: new Date() }).where(eq(rewardEntry.id, entry.id));
      changedIds.push(entry.employmentId);
    }
    await tx.update(rewardUnit).set({ policy: { ...unit.policy, seniorMembershipMode: 'named-members' } }).where(eq(rewardUnit.id, unitId));
    await touch(tx, unitId);
    await stamp(tx, ctx, unitId, 'senior-membership-updated', { revision: unit.revision + 1, convertedLegacy: prepared.legacy, changedEmploymentIds: changedIds });
    const prior=await governanceStateTx(tx,unitId),state=prior??emptyGovernance();
    const selectedIds=new Set(prepared.updated.filter(entry=>entry.facts.seniorPlan).map(entry=>entry.id));
    const actor=idSchema.parse(ctx.userId);
    const after:RewardGovernance={...state,selection:{employmentIds:prepared.updated.filter(entry=>entry.facts.seniorPlan).map(entry=>entry.employmentId),proposedBy:actor,confirmedBy:actor,confirmedAt:new Date().toISOString()},awards:Object.fromEntries(Object.entries(state.awards).filter(([id])=>selectedIds.has(id)))};
    // touch was already performed for the roster write; persist the checkpoint atomically without another revision.
    await tx.insert(rewardGovernance).values({tenantId:ctx.tenantId,unitId,state:after}).onConflictDoUpdate({target:rewardGovernance.unitId,set:{state:after,updatedAt:new Date()}});
    await tx.insert(rewardGovernanceHistory).values({tenantId:ctx.tenantId,unitId,actorId:idSchema.parse(ctx.userId),kind:'senior-selection-proposed',reason:'Senior plan membership saved by Group Rewards',before:prior,after});
    await projectGovernanceTx(tx,ctx,unitId,after,!!delegated);
    await tx.update(rewardUnit).set({policy:{...unit.policy,seniorMembershipMode:'named-members',unitGovernanceDigest:createHash('sha256').update(JSON.stringify(after)).digest('hex')}}).where(eq(rewardUnit.id,unitId));
    // Board 60f1fdcd: the saved membership is active; the change log names the members' entries so a member never
    // reads the row about their own selection.
    await recordGovernanceChangeTx(tx,ctx,unit,'senior','saved','Senior plan membership','Senior plan membership saved by Group Rewards',
     [{key:'members',label:'Senior plan members',before:prior?.selection?String(prior.selection.employmentIds.length):null,after:String(after.selection!.employmentIds.length)}],[...selectedIds]);
  });
}

export async function setRewardMember(ctx: SessionContext, unitId: string, revision: number, userId: string, role: RewardRole, remove = false) {
  return changeRewardMember(ctx,unitId,revision,userId,role,remove);
}

const confidentialityFloorMessage = 'This person is marked confidential from their reporting line in People. Group Rewards can make the marking stricter, never lower.';
export async function saveRewardEntry(ctx: SessionContext, unitId: string, revision: number, entryId: string, recommendation: unknown, facts?: unknown, returnProjection = false, cellPatch?: { field: RewardCellField; value: string; overrideReason?: string }) {
  idSchema.parse(entryId); let rec = recommendationSchema.parse(recommendation);
  let validatedFacts = facts === undefined ? undefined : factsSchema.parse(facts);
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId, true); assertRevision(unit, revision);
    const entry = entries.find(e => e.id === entryId);
    if (!entry || !visibleEntry(entry, roles, ctx.personId)) throw new RewardError('This reward record is not available to you.');
    if (cellPatch) {
      if (unit.kind !== 'annual' || isSeniorPlanMember(unit.policy, entry.facts, entry.source.grade) || entry.source.leftOn || ((entry.facts.confidentiality === 'ec' || entry.groupEcDirectReport) && entry.restrictedReadOnly)) throw new RewardError('This value cannot be changed here at this step.');
      let parsed = parseRewardCellValue(cellPatch.field, cellPatch.value);
      const calculated = await calculateUnit(tx, unit, entries);
      const row = calculated.rows.find(item => item.id === entryId)!;
      // 4f76a39f: no salary range for the grade means no increase until the range is set up.
      if (row.rangeMissing && parsed != null && (['meritBp','promotionBp','specialBp'] as RewardCellField[]).includes(cellPatch.field)) throw new RewardError('Set up the salary range for this grade before entering an increase.');
      // 045cfc16: an invalid current grade gets no increase or promotion until it is fixed in System Labels.
      if (row.gradeInvalid && parsed != null && (['meritBp','promotionBp','specialBp','promotionGrade','multiplierBp','lumpCents'] as RewardCellField[]).includes(cellPatch.field)) throw new RewardError('Fix the job grade in System Labels › Job Grade before entering an amount for this person.');
      // 4f76a39f: typing the calculated figure is no change, so the cell keeps following the calculation.
      if (typeof parsed === 'number' && parsed === rewardCellSuggestion(row, cellPatch.field)) parsed = null;
      const caseField = ['erDecision','pipDecision','caseReason'].includes(cellPatch.field);
      const award = typeof parsed === 'object' && parsed !== null ? parsed.award : cellPatch.field === 'multiplierBp' ? 'bonus' : cellPatch.field === 'lumpCents' ? 'lump' : 'increase';
      if (caseField) {
        // 112d05a0 (Team Review part): PIP and ER cases are decided by Group Rewards with the PBP before the cycle opens;
        // the Company CEO sees the outcome read-only.
        if (unit.status !== 'draft' || !roles.includes('gr') || (cellPatch.field === 'erDecision' ? !entry.facts.erCase : cellPatch.field === 'pipDecision' ? !entry.facts.pipCase : !entry.facts.erCase && !entry.facts.pipCase)) throw new RewardError('This value cannot be changed here at this step.');
      } else if (!['note','reason'].includes(cellPatch.field)) {
        if (row.plan === 'ec' || (award === 'increase' && !!row.payChange && payWindowReasons.includes(row.incrementReason)) || (award === 'bonus' && !row.bonusEligible) || (award === 'lump' && !row.lumpEligible)) throw new RewardError('This value cannot be changed here at this step.');
        if (cellPatch.field === 'promotionGrade' && parsed && !row.allowedPromotionGrades.includes(String(parsed))) throw new RewardError('Choose an allowed promotion grade.');
        // 6cf6ad1c: a successor only for a nomination, picked from active staff in the review's business unit.
        if (cellPatch.field === 'successorEmploymentId' && parsed) {
          if (!entry.recommendation.promotionGrade) throw new RewardError('Choose the new grade before naming a successor.');
          const [allowed] = await tx.execute<{ id: string }>(sql`select employment_id as id from app.reward_successor_candidates(${unitId}::uuid,${entryId}::uuid,null,${String(parsed)}::uuid,1)`);
          if (!allowed) throw new RewardError('Choose a successor from the active staff in this business unit.');
        }
      }
      const patched = applyRewardCell(entry, cellPatch.field, parsed);
      rec = recommendationSchema.parse(patched.recommendation);
      validatedFacts = patched.facts === undefined ? undefined : factsSchema.parse(patched.facts);
    }
    const [scope] = await tx.execute<{ wholeGroup: boolean; stageAllowed: boolean }>(sql`
      select exists(select 1 from app.reward_current_group_roles()) as "wholeGroup",
        app.reward_group_figures_stage_allowed(${unitId}::uuid) as "stageAllowed"
    `);
    // 37f82412: the BG CEO may also change recommendations while the annual review is at the BG CEO step,
    // under the same submitted-digest check as the whole-group approval-step edit below.
    const bgStageEdit = unit.kind === 'annual' && unit.status === 'bg' && roles.includes('bg');
    // 6cf6ad1c: the CTRO's seat may change figures at the CTRO step; every figure change there is an override (below).
    const ctroOverride = unit.kind === 'annual' && unit.status === 'ctro' && roles.includes('ctro');
    const approvalStageEdit = bgStageEdit || ctroOverride || scope?.wholeGroup && ['gr','ctro','ec'].includes(unit.status)
      && roles.includes(unit.status as RewardRole) && scope.stageAllowed;
    if (scope?.wholeGroup && !scope.stageAllowed) throw new RewardError('You can edit figures only at your approval step.');
    if (!approvalStageEdit) assertUnlocked(unit);
    if (approvalStageEdit && unit.approvedDigest !== digest(unit, entries)) {
      throw new RewardError('The inputs changed after submission. Return this review to draft.');
    }
    await assertRewardCapabilityTx(tx,unitId,'figures.edit');
    if((await tx.execute<{uploaded:boolean}>(sql`select exists(select 1 from reward_uploaded_review where unit_id=${unitId}::uuid) as uploaded`))[0]?.uploaded)throw new RewardError('Use the Uploaded awards adjustment form to change this amount with a reason.');
    // 37f82412: forms that do not carry the person-panel note keep the one already saved.
    if (rec.note === undefined && entry.recommendation.note !== undefined) rec = { ...rec, note: entry.recommendation.note };
    if (rec.withhold === undefined && entry.recommendation.withhold !== undefined) rec = { ...rec, withhold: entry.recommendation.withhold };
    // 36a2e10b + a40dcebd: while the review prices from the tables, Data Centre owns the YER Branch and bonus segment
    // and the review keeps its stored values; any other review still owns its own (rewardUsesBranchTablesTx).
    if (validatedFacts && await rewardUsesBranchTablesTx(tx, unit)) validatedFacts = { ...validatedFacts, branch: entry.facts.branch, segment: entry.facts.segment };
    if (approvalStageEdit && validatedFacts && !isDeepStrictEqual(validatedFacts, entry.facts)) {
      throw new RewardError('Only the recommendation can change at this approval step.');
    }
    const canEC = entry.facts.confidentiality === 'ec' && roles.some(r => ['gr', 'ctro', 'ec'].includes(r)) && !entry.restrictedReadOnly;
    if ((entry.facts.confidentiality === 'ec' || entry.groupEcDirectReport) && entry.restrictedReadOnly) throw new RewardError('Your Rewards role can view restricted direct reports but not enter rewards for them.');
    if (!canEditStage(unit.status, roles) && !(unit.kind !== 'annual' && roles.includes('bg')) && !canEC) throw new RewardError('You cannot edit this reward recommendation.');
    if (entry.facts.confidentiality !== 'ec' && rec.bonusCents != null) throw new RewardError('Use the bonus multiplier for a standard or JG H employee.');
    if(rec.reason!==entry.recommendation.reason||(rec.note??'')!==(entry.recommendation.note??''))await assertRewardCapabilityTx(tx,unitId,'notes.add');
    if(validatedFacts&&(validatedFacts.erDecision!==entry.facts.erDecision||validatedFacts.pipDecision!==entry.facts.pipDecision||validatedFacts.caseReason!==entry.facts.caseReason))await assertRewardCapabilityTx(tx,unitId,'cases.decide');
    if (validatedFacts && !roles.includes('gr')) {
      const { erDecision: _er, pipDecision: _pip, caseReason: _reason, ...oldClassification } = entry.facts;
      const { erDecision: _newEr, pipDecision: _newPip, caseReason: _newReason, ...newClassification } = validatedFacts;
      if (!isDeepStrictEqual(oldClassification, newClassification)) throw new RewardError('Only Group Rewards may verify employee inputs.');
      if (validatedFacts.erDecision !== entry.facts.erDecision || validatedFacts.pipDecision !== entry.facts.pipDecision || validatedFacts.caseReason !== entry.facts.caseReason) throw new RewardError('Group Rewards records PIP and ER decisions with the PBP on the Data check.');
    }
    if(validatedFacts&&validatedFacts.seniorPlan!==entry.facts.seniorPlan)throw new RewardError('Use the checked Senior membership workflow to change selection.');
    if (validatedFacts && belowConfidentialityFloor(validatedFacts, entry.source)) throw new RewardError(confidentialityFloorMessage);
    const [advice]=await tx.execute<{id:string;sourceDigest:string;recommendation:typeof rec}>(sql`select id,source_digest as "sourceDigest",recommendation from reward_advisor_suggestion where unit_id=${unitId}::uuid and entry_id=${entryId}::uuid and status='pending' and unit_revision=${unit.revision} order by created_at desc,id desc limit 1`);
    if(advice){const {rewardAdvisorSettingTx,advisorFingerprintTx}=await import('./advisor');const setting=await rewardAdvisorSettingTx(tx,unitId);if(setting.settings.enabled&&unit.status==='draft'&&advice.sourceDigest===await advisorFingerprintTx(tx,unitId)){if(advisorNeedsOverrideReason(rec,advice.recommendation,setting.settings.overrideThresholdBp)&&rec.reason.trim().length<10)throw new RewardError('Explain the difference from the advisor suggestion in at least 10 characters.');await tx.execute(sql`update reward_advisor_suggestion set status='adjusted',decided_by=app.current_user_id(),decided_at=now(),decision_reason=${rec.reason},final_recommendation=${JSON.stringify(rec)}::jsonb where id=${advice.id}::uuid`);}}
    // fc1ce5ce: editing a figure of a person flagged "Data changed since recommendation" (DATA-06) checks the change.
    const factsNow = validatedFacts ?? entry.facts;
    if (rewardDataChangeUnchecked(factsNow) && REWARD_DATA_CHECK_FIGURES.some(key => !isDeepStrictEqual(entry.recommendation[key] ?? null, rec[key] ?? null)))
      validatedFacts = { ...factsNow, dataUpdate: { ...factsNow.dataUpdate!, checkedAt: new Date().toISOString(), ...(ctx.userId ? { checkedBy: ctx.userId } : {}), checkedHow: 'edited' } };
    await tx.update(rewardEntry).set({ recommendation: rec, ...(validatedFacts ? { facts: validatedFacts } : {}), updatedAt: new Date() }).where(eq(rewardEntry.id, entryId));
    if (approvalStageEdit) {
      // Digest the entries as stored: jsonb reorders object keys, so the in-memory recommendation would not
      // hash the same as the row the next approval reads back.
      const revised = await tx.select().from(rewardEntry).where(eq(rewardEntry.unitId, unitId)).orderBy(asc(rewardEntry.id));
      await tx.update(rewardUnit).set({
        revision: unit.revision + 1, approvedDigest: digest(unit, revised), updatedAt: new Date(),
      }).where(eq(rewardUnit.id, unitId));
    } else {
      await touch(tx, unitId);
    }
    const changes = Object.keys(rec).filter(key => !isDeepStrictEqual(entry.recommendation[key as keyof typeof rec], rec[key as keyof typeof rec])).map(field => ({ field, before: entry.recommendation[field as keyof typeof rec] ?? null, after: rec[field as keyof typeof rec] ?? null }));
    // 112d05a0 / ADR-0099: audit payloads never carry case notes; the reason text stays on the entry only.
    if (validatedFacts) for (const field of ['erDecision','pipDecision'] as const) if (entry.facts[field] !== validatedFacts[field]) changes.push({ field, before: entry.facts[field], after: validatedFacts[field] });
    if (validatedFacts && validatedFacts.caseReason !== entry.facts.caseReason) changes.push({ field: 'caseReason', before: null, after: null });
    // 6cf6ad1c: at the CTRO step a figure change is an override: a reward_decision row with the reason and, beside it,
    // each field's value before and after (app.reward_override_record). The pack is locked once the EC approves.
    const overrideChanges = ctroOverride ? changes.filter(change => REWARD_OVERRIDE_FIELDS.includes(change.field)) : [];
    if (overrideChanges.length) {
      const overrideReason = z.string().trim().max(2000).parse(cellPatch?.overrideReason ?? '');
      if (overrideReason.length < 10) throw new RewardError('Give a reason of at least 10 characters for this override.');
      const [override] = await tx.insert(rewardDecision).values({ tenantId: ctx.tenantId, unitId, actorId: ctx.userId!, revision: unit.revision, action: 'override', fromStage: 'ctro', toStage: 'ctro', reason: overrideReason, digest: approvalStageEdit ? digest(unit, await tx.select().from(rewardEntry).where(eq(rewardEntry.unitId, unitId)).orderBy(asc(rewardEntry.id))) : '' }).returning({ id: rewardDecision.id });
      await tx.execute(sql`select app.reward_override_record(${override.id}::uuid,${entryId}::uuid,${JSON.stringify(overrideChanges)}::jsonb)`);
    }
    // 045cfc16 rev 2: every nomination, change and removal also records the person's current grade.
    const currentGrade = changes.some(change => change.field === 'promotionGrade') ? rewardNormalisedGrade(entry.source.grade ?? '') || null : undefined;
    await stamp(tx, ctx, unitId, 'recommendation-updated', { entryId, revision: unit.revision + 1, stage: unit.status, changes, ...(currentGrade !== undefined ? { currentGrade } : {}), reason: Object.values(rec.withhold ?? {}).join('; ') || rec.reason || null });
    if (returnProjection) return reviewProjectionTx(tx, ctx, unitId);
  });
}

/** Native cell writer derives the patch from the locked stored entry and returns its committed projection. */
export async function saveRewardEntryCell(ctx: SessionContext, unitId: string, revision: number, entryId: string, field: RewardCellField, value: string, overrideReason?: string) {
  return saveRewardEntry(ctx, unitId, revision, entryId, emptyRecommendation(), undefined, true, { field, value, ...(overrideReason !== undefined ? { overrideReason } : {}) });
}
/** 6cf6ad1c — the recommendation fields whose change at the CTRO step is recorded as an override (figures, the
 *  promotion and its successor, and withholding). Text notes and the business case are not overrides. */
export const REWARD_OVERRIDE_FIELDS: readonly string[] = ['meritBp', 'promotionGrade', 'promotionBp', 'specialBp', 'multiplierBp', 'bonusCents', 'lumpCents', 'withhold', 'successorEmploymentId'];

export async function importRewardFacts(ctx: SessionContext, unitId: string, revision: number, rows: { employmentId: string; facts: RewardFacts }[]) {
  const input = z.array(z.object({ employmentId: idSchema, facts: factsSchema })).min(1).max(10000).parse(rows);
  return withRewardsTenant(ctx, async tx => {
    await assertRewardPreparationMutableTx(tx,unitId);
    const { unit, roles, entries } = await load(tx, unitId, true);await assertRewardCapabilityTx(tx,unitId,'data.check'); assertRevision(unit, revision); assertUnlocked(unit);
    if (!roles.includes('gr')) throw new RewardError('Only Group Rewards may import ratings and classifications.');
    const seen = new Set<string>(), tables = await rewardUsesBranchTablesTx(tx, unit);
    for (const row of input) {
      const e = entries.find(e => e.employmentId === row.employmentId);
      if (!e || !visibleEntry(e, roles, ctx.personId) || seen.has(row.employmentId)) throw new RewardError('The import contains a duplicate or unavailable employee. Nothing was imported.');
      if(row.facts.seniorPlan!==e.facts.seniorPlan)throw new RewardError('Use the checked Senior membership workflow to change selection.');
      seen.add(row.employmentId);
      if (belowConfidentialityFloor(row.facts, e.source)) throw new RewardError(`${confidentialityFloorMessage} Nothing was imported.`);
      // 36a2e10b + a40dcebd: the facts file does not change the YER Branch or segment of a review that prices from the
      // tables (Data Centre owns them); any other review keeps owning its own, as before.
      await tx.update(rewardEntry).set({ facts: tables ? { ...row.facts, branch: e.facts.branch, segment: e.facts.segment } : row.facts, updatedAt: new Date() }).where(eq(rewardEntry.id, e.id));
    }
    await touch(tx, unitId); await stamp(tx, ctx, unitId, 'facts-imported', { count: input.length, revision: unit.revision + 1 });
  });
}

/** Board 112d05a0 — Group Rewards records a PIP or ER decision on the Data check, with the PBP it was agreed with,
 *  before the company opens to its Company CEO. Marking or unmarking an ER case goes through the same command. The
 *  decision stays on reward_entry.facts (erCase / pipCase, erDecision / pipDecision, caseReason) in the shape the
 *  engine already reads; caseDecidedBy / caseDecidedAt / caseAgreedWith* record who, when and with whom. The audit
 *  event carries the outcome, the actor and the PBP, never the reason text (ADR-0099). */
// 5932fc04: IR / ER cases are recorded on Data Centre › IR / ER cases (packs/rewards/er-cases.ts) and apply without a
// decision; marking a person as an ER case here is gone. The PIP decision stays. The older ER decision stays only for an
// Employee Core ER mark with no case in the list (reward_entry.case_effects null), so such a review never stalls.
export const rewardCaseDecisionSchema = z.discriminatedUnion('field', [
  z.object({ field: z.literal('er'), outcome: z.enum(['in', 'out']) }).strict(),
  z.object({ field: z.literal('pip'), outcome: z.enum(['lift', 'confirm']) }).strict(),
]);
export async function recordRewardCaseDecision(ctx: SessionContext, raw: { unitId: string; entryId: string; revision: number; decision: unknown; reason: string; agreedWithUserId?: string | null; agreedWithName?: string | null }) {
  const unitId = idSchema.parse(raw.unitId), entryId = idSchema.parse(raw.entryId), revision = z.number().int().nonnegative().parse(raw.revision);
  const decision = rewardCaseDecisionSchema.parse(raw.decision);
  const reason = z.string().trim().min(10, 'Give a reason of at least 10 characters.').max(3000).parse(raw.reason);
  const agreedWithUserId = raw.agreedWithUserId ? idSchema.parse(raw.agreedWithUserId) : null;
  const typedName = raw.agreedWithName ? z.string().trim().min(2).max(200).parse(raw.agreedWithName) : null;
  return withRewardsTenant(ctx, async tx => {
    await assertRewardWritableTx(tx);
    const { unit, roles, entries } = await load(tx, unitId, true); assertRevision(unit, revision);
    if (!roles.includes('gr')) throw new RewardError('Only Group Rewards records PIP and ER decisions.');
    await assertRewardCapabilityTx(tx, unitId, 'cases.decide');
    const [whole] = await tx.execute<{ allowed: boolean }>(sql`select coalesce(app.reward_cycle_readiness_allowed(),false) as allowed`);
    if (!whole?.allowed) throw new RewardError('Only Group Rewards records PIP and ER decisions.');
    const [open] = await tx.execute<{ released: boolean; required: boolean }>(sql`select coalesce((app.reward_preparation_view(${unitId}::uuid)->>'released')::boolean,false) as released,
      coalesce((select preparation_required from reward_unit where id=${unitId}::uuid),false) as required`);
    if (unit.kind !== 'annual' || unit.status !== 'draft' || open?.released || !open?.required) throw new RewardError('Reopen the company to change a decision.');
    const entry = entries.find(e => e.id === entryId);
    if (!entry || !visibleEntry(entry, roles, ctx.personId) || entry.source.leftOn) throw new RewardError('This reward record is not available to you.');
    const f = factsSchema.parse(entry.facts);
    if (decision.field === 'er' && (!f.erCase || entry.caseEffects) || decision.field === 'pip' && !f.pipCase) throw new RewardError('This person has no such case to decide.');
    // The PBP the decision was agreed with: one of the company's PBP seats, or (before Organisation & route names one) a typed name.
    let agreedWithName = typedName;
    if (agreedWithUserId) {
      const [seat] = await tx.execute<{ name: string | null }>(sql`select p.full_name as name from reward_member m join app_user u on u.id=m.user_id and u.tenant_id=m.tenant_id
        left join person p on p.id=u.person_id and p.tenant_id=u.tenant_id where m.unit_id=${unitId}::uuid and m.tenant_id=${ctx.tenantId}::uuid and m.role='pbp'
        and m.user_id=${agreedWithUserId}::uuid and (m.valid_to is null or m.valid_to>=${todayInKualaLumpur()}::date) limit 1`);
      if (!seat) throw new RewardError('Choose the PBP of this company.');
      agreedWithName = seat.name ?? typedName;
    }
    if (!agreedWithName && !agreedWithUserId) throw new RewardError('Name the PBP the decision was agreed with.');
    const before = decision.field === 'er' ? f.erDecision : f.pipDecision;
    const next: RewardFacts = decision.field === 'er' ? { ...f, erDecision: decision.outcome } : { ...f, pipDecision: decision.outcome };
    const stampFacts: RewardFacts = factsSchema.parse({ ...next, caseReason: reason, caseDecidedBy: idSchema.parse(ctx.userId), caseDecidedAt: new Date().toISOString(),
      ...(agreedWithName ? { caseAgreedWithUserId: agreedWithUserId, caseAgreedWithName: agreedWithName } : {}) });
    await tx.update(rewardEntry).set({ facts: stampFacts, updatedAt: new Date() }).where(eq(rewardEntry.id, entryId));
    await touch(tx, unitId);
    await stamp(tx, ctx, unitId, 'case-decided', { entryId, field: decision.field, before, after: decision.outcome, agreedWithUserId, revision: unit.revision + 1 });
    return { unitId, revision: unit.revision + 1 };
  });
}

/** 36a2e10b + a40dcebd: whether a review prices from the Branch performance rating table and Data Centre's YER Branch
 *  (app.reward_unit_merit's 'branch' facts, migration 8290 §17). Only then does Data Centre own each person's YER Branch
 *  and segment; a review that is not branch-factor (no statement), is legacy, or whose year has no table data keeps
 *  owning its own values, so its facts file and person page still change them and a stale view of them is refused. */
async function rewardUsesBranchTablesTx(tx: Tx, unit: { id: string; policy: { bonusStructure: string } }): Promise<boolean> {
  if (unit.policy.bonusStructure !== 'branch') return false;
  const [row] = await tx.execute<{ uses: boolean }>(sql`select coalesce(jsonb_typeof(app.reward_unit_merit(${unit.id}::uuid)->'branch')='object',false) as uses`);
  return row?.uses === true;
}

/** Board 5cbc73b6 — the Branch rating table (v42 `branchPop()`): each branch of a branch-factor review with its
 *  bonus-eligible staff, its performance rating and each segment's factor and staff count. No pay figure.
 *  36a2e10b + a40dcebd: read only. A review that uses the Branch performance rating table shows its company's rows of
 *  that table (Matrices › Branch factors owns the ratings; Data Centre owns each person's YER Branch and segment); a
 *  review approved or posted before the change shows its own earlier ratings. Nobody rates branches here any more. */
export async function rewardBranchRatingTable(ctx: SessionContext, unitId: string) {
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId);
    const [binding] = await tx.execute<{ merit: RewardMeritFacts }>(sql`select app.reward_unit_merit(${unitId}::uuid) as merit`);
    const table = binding?.merit?.branch ?? null;
    const visible = entries.filter(e => visibleEntry(e, roles, ctx.personId) && !e.source.leftOn);
    const calculated = await calculateUnit(tx, unit, visible);
    const eligible = calculated.rows.filter(r => r.bonusEligible && r.plan !== 'ec');
    let ratings: Record<string, string>, names: Record<string, string>;
    if (table) { ratings = table.ratings; names = table.names ?? {}; }
    else {
      const state = await governanceStateTx(tx, unitId).catch(() => null), publicState = await governancePublicTx(tx, unitId);
      ratings = state?.inputs?.branchRatings ?? publicState?.branchRatings ?? unit.policy.branchRatings; names = {};
    }
    const branches = [...new Set([...Object.keys(names), ...eligible.map(e => e.facts.branch)].filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const segments = Object.keys(unit.policy.branchFactors);
    const factors = table ? Object.fromEntries(Object.entries(unit.policy.branchFactors).map(([seg, row]) => [seg, [0, ...row.slice(1)]])) as typeof unit.policy.branchFactors : unit.policy.branchFactors;
    return { unitId, year: unit.policy.year, branch: unit.policy.bonusStructure === 'branch', fromTable: !!table, segments, factors,
      rows: branches.map(code => ({ name: code, title: names[code] ?? null, rating: ratings[code] ?? null, eligible: eligible.filter(r => r.facts.branch === code).length,
        bySegment: Object.fromEntries(segments.map(seg => [seg, eligible.filter(r => r.facts.branch === code && r.facts.segment === seg).length])) })) };
  });
}

/** 40bf44f7 — what a source refresh changes, by category: one pure rule (source-changes.ts), shared with the
 *  182c7136 nightly and 31 December data sync. */
export { rewardRefreshCategories, type RewardRefreshCategory } from './source-changes';
type RefreshChange = RewardSourceChange<typeof rewardEntry.$inferSelect>;
const refreshedFacts = (c: RefreshChange): RewardFacts => rewardRefreshedFacts(c);

async function planSourceRefreshTx(tx: Tx, ctx: SessionContext, unit: typeof rewardUnit.$inferSelect, roles: RewardRole[], entries: (typeof rewardEntry.$inferSelect)[], revision: number, rawAsOf: unknown) {
  assertRevision(unit, revision); assertUnlocked(unit);
  if (!roles.includes('gr')) throw new RewardError('Only Group Rewards may refresh the roster.');
  if (unit.kind !== 'annual') throw new RewardError('Create a replacement off-cycle request if its salary snapshot is stale.');
  const today = todayInKualaLumpur(), asOf = rawAsOf == null || rawAsOf === '' ? today : isoDateSchema.parse(rawAsOf);
  if (asOf > today) throw new RewardError('The snapshot date cannot be in the future.');
  if (asOf < unit.snapshotDate) throw new RewardError('Refresh to a date on or after the current snapshot date.');
  // 182c7136: one roster owner. The review's roster as at asOf is the same set-based statement the nightly and 31 Dec
  // sync read (app.reward_source_roster, migration 8270: the creator's source with its OneHR, architecture and
  // confidentiality floor), instead of a read per person. A data reason is named, never an invisible omission.
  const [read] = await tx.execute<{ value: unknown }>(sql`select app.reward_source_roster(${unit.id}::uuid,${asOf}::date) as value`);
  const parsed = rewardSourceRosterSchema.parse(read?.value);
  if ('blocked' in parsed) throw new RewardError(rewardRosterBlockedMessage(parsed));
  const roster = new Map(Object.entries(parsed.roster));
  const leaver = (id: string): RewardSourceLeaver => parsed.left[id] ?? { terminatedOn: null, movedOn: null };
  const changes: RefreshChange[] = rewardSourceChanges(entries, roster, asOf, leaver, unit.policy);
  const token = createHash('sha256').update(JSON.stringify({
    actor: { userId: ctx.userId, personId: ctx.personId }, unitId: unit.id, revision: unit.revision, from: unit.snapshotDate, asOf,
    snapshot: digest(unit, entries), changes: changes.map(c => [c.employmentId, c.categories, c.source]),
  })).digest('hex');
  return { asOf, changes, token };
}

/** Not an uploaded review, and (182c7136) not a reward year whose 31 December data is final: from then on a review's data
 *  changes only through "Refresh 31 Dec data" in Data Centre, with a reason. One statement. */
async function assertRefreshableTx(tx: Tx, unit: typeof rewardUnit.$inferSelect) {
  const [row] = await tx.execute<{ uploaded: boolean; state: string | null }>(sql`select exists(select 1 from reward_uploaded_review where unit_id=${unit.id}::uuid) as uploaded,app.reward_year_data_states()->${String(unit.policy.year)}->>'state' as state`);
  if (row?.uploaded) throw new RewardError('Refresh Payroll sources from the Uploaded awards page.');
  if (row?.state === 'final') throw new RewardError(`The ${unit.policy.year} data is final as at 31 Dec ${unit.policy.year}. Use Refresh 31 Dec data in Data Centre, with a reason.`);
}
export type RewardRefreshPerson = { employmentId: string; name: string; employeeCode: string };
/** Read-only preview. Names are limited to what visibleEntry lets this viewer see; hidden people are not counted. */
export async function previewRewardSourceRefresh(ctx: SessionContext, unitId: string, revision: number, asOf?: string) {
  return withRewardsTenant(ctx, tx => previewRewardSourceRefreshTx(tx, ctx, unitId, revision, asOf));
}
/** e19d105a — the same preview inside the caller's transaction (the cycle refresh job's preview step). */
export async function previewRewardSourceRefreshTx(tx: Tx, ctx: SessionContext, unitId: string, revision: number, asOf?: string) {
  {
    const { unit, roles, entries, delegated } = await load(tx, unitId, false, 'review.view', 'snapshot.refresh');if(!delegated)await assertRewardCapabilityTx(tx,unitId,'snapshot.refresh');
    await assertRefreshableTx(tx, unit);
    const plan = await planSourceRefreshTx(tx, ctx, unit, roles, entries, revision, asOf);
    const people = Object.fromEntries(rewardRefreshCategories.map(c => [c, [] as RewardRefreshPerson[]])) as Record<RewardRefreshCategory, RewardRefreshPerson[]>;
    for (const c of plan.changes) {
      const shown: RewardEntry = { id: c.entry?.id ?? c.employmentId, source: c.source, facts: refreshedFacts(c), recommendation: c.entry?.recommendation ?? emptyRecommendation() };
      if (!visibleEntry({ ...shown, facts: { ...shown.facts, reviewed: true } }, roles, ctx.personId)) continue;
      for (const category of c.categories) people[category].push({ employmentId: c.employmentId, name: c.source.name, employeeCode: c.source.employeeCode });
    }
    return { unitId, revision, from: unit.snapshotDate, asOf: plan.asOf, digest: plan.token, people };
  }
}

/** Applies exactly the previewed refresh. Leavers are kept and marked; only changed entries need verification again. */
export async function saveRewardSourceRefresh(ctx: SessionContext, unitId: string, revision: number, asOf: string, previewDigest: string) {
  return withRewardsTenant(ctx, tx => saveRewardSourceRefreshTx(tx, ctx, unitId, revision, asOf, previewDigest));
}
/** e19d105a — the same apply inside the caller's transaction (one cycle refresh job step per review). */
export async function saveRewardSourceRefreshTx(tx: Tx, ctx: SessionContext, unitId: string, revision: number, asOf: string, previewDigest: string) {
  z.string().regex(/^[a-f0-9]{64}$/).parse(previewDigest);
  const date = isoDateSchema.parse(asOf);
  {
    await assertRewardPreparationMutableTx(tx,unitId);
    const { unit, roles, entries, delegated } = await load(tx, unitId, true, 'review.view', 'snapshot.refresh');if(!delegated)await assertRewardCapabilityTx(tx,unitId,'snapshot.refresh');
    await assertRefreshableTx(tx, unit);
    const plan = await planSourceRefreshTx(tx, ctx, unit, roles, entries, revision, date);
    if (plan.token !== previewDigest) throw new RewardError('The source records or the review changed. Preview the refresh again before confirming.');
    await tx.update(rewardUnit).set({ snapshotDate: plan.asOf }).where(eq(rewardUnit.id, unitId));
    for (const c of plan.changes) {
      if (c.entry) await tx.update(rewardEntry).set({ source: c.source, facts: refreshedFacts(c), updatedAt: new Date() }).where(eq(rewardEntry.id, c.entry.id));
      else await tx.insert(rewardEntry).values({ tenantId: ctx.tenantId, unitId, employmentId: c.employmentId, source: c.source, facts: refreshedFacts(c), recommendation: emptyRecommendation() });
    }
    await touch(tx, unitId);
    const counts = rewardSourceChangeCounts(plan.changes);
    await stamp(tx, ctx, unitId, 'sources-refreshed', { revision: unit.revision + 1, from: unit.snapshotDate, asOf: plan.asOf, counts, changed: plan.changes.length });
    return { changed: plan.changes.length };
  }
}

/** Preview and confirm in one call (scripts and tests). The Data centre always shows the preview first. */
export async function refreshRewardSources(ctx: SessionContext, unitId: string, revision: number, asOf?: string) {
  const preview = await previewRewardSourceRefresh(ctx, unitId, revision, asOf);
  await saveRewardSourceRefresh(ctx, unitId, revision, preview.asOf, preview.digest);
}

/** 182c7136 — the approver at the review's current step accepts the 31 Dec data update applied to it (recorded on the
 *  review's Activity), so the updated inputs are pinned for approval. Authorize first (app.reward_data_update_accept:
 *  their own seat at that step with the decide capability, not viewing as someone else); the review is not changed
 *  otherwise. Returning the review instead works as today. */
/** The refusals the 31 Dec update functions raise are written for the reader (migration 8270): they surface as
 *  RewardError; any other database error stays a database error (lib/public-error.ts). */
async function dataUpdateRefusals<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (error) {
    const state = pgSqlState(error);
    if (state === '42501' || state === '22023') throw new RewardError(pgErrorChain(error).find(link => link.code === state)?.message ?? 'This could not be saved.');
    if (state === '55P03' || state === '40001') throw new RewardError('The review is being changed elsewhere. Try again in a moment.');
    throw error;
  }
}
export async function acceptRewardDataUpdate(ctx: SessionContext, unitId: string, revision: number) {
  idSchema.parse(unitId);
  return dataUpdateRefusals(() => withRewardsTenant(ctx, async tx => {
    const [accepted] = await tx.execute<{ value: { runId: string; changed: number; stage: string } }>(sql`select app.reward_data_update_accept(${unitId}::uuid) as value`);
    const { unit, entries } = await load(tx, unitId, true, 'review.decide'); assertRevision(unit, revision);
    await tx.update(rewardUnit).set({ approvedDigest: digest(unit, entries) }).where(eq(rewardUnit.id, unitId));
    await stamp(tx, ctx, unitId, 'data-update-accepted', { runId: accepted?.value.runId, changed: accepted?.value.changed, stage: accepted?.value.stage, revision: unit.revision });
    return { changed: accepted?.value.changed ?? 0 };
  }));
}

/** 182c7136 — a late correction after the final data ("Refresh 31 Dec data", Data Centre): whole-group Group Rewards
 *  refreshes one review's 31 December data, previewed first, then applied with a reason in one transaction by the same
 *  roster, plan and recorder as the final run (data-update.ts): a review still being prepared is refreshed, one released
 *  or with an approver keeps its step and facts (the approver accepts the update), one approved for payroll is only
 *  compared. Activity records it under the person's name with the reason (app.reward_data_sync_finish). */
export type RewardDataCorrectionPreview = { unitId: string; revision: number; asOf: string; stage: 'open' | 'route' | 'settled'; digest: string;
  counts: Record<string, number>; people: (RewardRefreshPerson & { categories: RewardRefreshCategory[] })[]; hidden: number };
async function correctionPlanTx(tx: Tx, ctx: SessionContext, unitId: string, lock: boolean, runId: string | null) {
  // fc1ce5ce: Group Rewards, the CTRO or HR Admin (Rewards) (app.reward_data_correction_allowed, migration 8860).
  const [auth] = await tx.execute<{ ok: boolean }>(sql`select app.principal_snapshot_current() and app.reward_not_viewing_as() and coalesce(app.reward_data_correction_allowed(${unitId}::uuid),false) as ok`);
  if (!auth?.ok) throw new RewardError('Only Group Rewards, the CTRO or HR Admin (Rewards) can correct this review\'s data.');
  const { unit, roles, entries } = await load(tx, unitId, lock);
  const [yearState] = await tx.execute<{ state: string | null }>(sql`select app.reward_year_data_states()->${String(unit.policy.year)}->>'state' as state`);
  // Before the 31 Dec data is final the correction reads today's data (never past 31 December); after, 31 December.
  const yearEnd = `${unit.policy.year}-12-31`, today = todayInKualaLumpur();
  const asOf = yearState?.state === 'final' || today > yearEnd ? yearEnd : today;
  const [meta] = await tx.execute<{ prep: RewardPreparationView | null; required: boolean; state: string | null; roster: unknown }>(sql`select app.reward_preparation_view(${unitId}::uuid) as prep,
   coalesce((select preparation_required from reward_unit where id=${unitId}::uuid),false) as required,
   app.reward_year_data_states()->${String(unit.policy.year)}->>'state' as state,app.reward_source_roster(${unitId}::uuid,${asOf}::date) as roster`);
  if (meta?.state === 'legacy') throw new RewardError('This year\'s data is kept as it was reviewed.');
  const stage = rewardDataStage({ kind: unit.kind, status: unit.status, preparationRequired: meta.required }, meta.prep);
  if (!stage) throw new RewardError('This review cannot be refreshed from Employee Core.');
  const roster = rewardSourceRosterSchema.parse(meta.roster);
  if ('blocked' in roster) throw new RewardError(rewardRosterBlockedMessage(roster));
  const governance = runId && stage === 'route' ? { state: await governanceStateTx(tx, unitId), publicState: await governancePublicTx(tx, unitId) } : undefined;
  const plan = planRewardDataUpdate({ entries, roster, asOf, policy: unit.policy, stage, runId: runId ?? '00000000-0000-4000-8000-000000000000', governance });
  const token = createHash('sha256').update(JSON.stringify({ actor: { userId: ctx.userId, personId: ctx.personId }, unitId, revision: unit.revision, stage, asOf,
    changes: plan.changes.map(c => [c.employmentId, c.categories, c.source]) })).digest('hex');
  return { unit, roles, entries, asOf, stage, plan: { ...plan, rosterCount: Object.keys(roster.roster).length }, token };
}
export async function previewRewardDataCorrection(ctx: SessionContext, unitId: string): Promise<RewardDataCorrectionPreview> {
  idSchema.parse(unitId);
  return dataUpdateRefusals(() => withRewardsTenant(ctx, async tx => {
    const { unit, roles, asOf, stage, plan, token } = await correctionPlanTx(tx, ctx, unitId, false, null);
    const people = plan.changes.filter(c => visibleEntry({ id: c.entry?.id ?? c.employmentId, source: c.source, facts: { ...(c.entry?.facts ?? emptyFacts()), reviewed: true }, recommendation: c.entry?.recommendation ?? emptyRecommendation() }, roles, ctx.personId))
      .map(c => ({ employmentId: c.employmentId, name: c.source.name, employeeCode: c.source.employeeCode, categories: c.categories }));
    return { unitId, revision: unit.revision, asOf, stage, digest: token, counts: plan.counts, people, hidden: plan.changes.length - people.length };
  }));
}
export async function applyRewardDataCorrection(ctx: SessionContext, unitId: string, revision: number, previewDigest: string, reason: string) {
  idSchema.parse(unitId); z.string().regex(/^[a-f0-9]{64}$/).parse(previewDigest);
  const why = z.string().trim().max(4000).parse(reason);
  if (why.length < 10) throw new RewardError('Give a reason of at least 10 characters.');
  return dataUpdateRefusals(() => withRewardsTenant(ctx, async tx => {
    // Authorize first: the run is opened only for whole-group Group Rewards, a final year and a reason (migration 8270).
    const [run] = await tx.execute<{ id: string }>(sql`select app.reward_data_correction_begin(${unitId}::uuid,${why}) as id`);
    const runId = idSchema.parse(run?.id);
    const { unit, stage, plan, token } = await correctionPlanTx(tx, ctx, unitId, true, runId);
    assertRevision(unit, revision);
    if (token !== previewDigest) throw new RewardError('The source records or the review changed. Preview the refresh again before confirming.');
    await tx.execute(sql`select app.reward_data_sync_record(${runId}::uuid,${unitId}::uuid,${unit.revision}::integer,${stage},null,${JSON.stringify(plan.payload)}::text::jsonb,
     ${JSON.stringify({ ...plan.counts, _roster: plan.rosterCount })}::text::jsonb,${plan.projection ? JSON.stringify(plan.projection) : null}::text::jsonb)`);
    const [done] = await tx.execute<{ value: { state: string; changedRecords: number; pendingReviews: number } }>(sql`select app.reward_data_sync_finish(${runId}::uuid,1) as value`);
    return { stage, changed: plan.changes.length, applied: stage !== 'settled', state: done?.value.state ?? 'done' };
  }));
}

/** fc1ce5ce — "Refresh data" on Team Review: anyone who can view the annual review asks for one update of it from
 *  Employee Core (app.reward_data_sync_request, migration 8860). The update itself runs in the worker as the Rewards
 *  sync's system kind, never in this request. Returns the request's state ('pending' or 'running', or 'fresh' when the
 *  review was checked in the last 10 minutes). */
export type RewardDataRefreshRequest = { state: 'pending' | 'running' | 'fresh'; requestedAt?: string; checkedAt?: string };
export async function requestRewardDataRefresh(ctx: SessionContext, unitId: string): Promise<RewardDataRefreshRequest> {
  idSchema.parse(unitId);
  return dataUpdateRefusals(() => withRewardsTenant(ctx, async tx => {
    const [row] = await tx.execute<{ value: RewardDataRefreshRequest }>(sql`select app.reward_data_sync_request(${unitId}::uuid) as value`);
    return row!.value;
  }));
}
/** fc1ce5ce — the Team Review sync line and the Refresh status poll: one statement (app.reward_unit_sync_state). */
export async function rewardDataRefreshStatus(ctx: SessionContext, unitId: string): Promise<RewardUnitSyncState | null> {
  idSchema.parse(unitId);
  return withRewardsTenant(ctx, async tx => {
    const [row] = await tx.execute<{ value: RewardUnitSyncState | null }>(sql`select app.reward_unit_sync_state(${unitId}::uuid) as value`);
    return row?.value ?? null;
  });
}
/** fc1ce5ce — "Checked – keep recommendation" on a person flagged "Data changed since recommendation" (DATA-06): the
 *  reviewer at draft (the seat that edits figures) or the BU CEO at their step keeps the recommendation as it is. The
 *  check is recorded on the entry and on the review's Activity; at the BU CEO step the approval pin follows. */
export async function confirmRewardDataChange(ctx: SessionContext, unitId: string, revision: number, entryId: string) {
  idSchema.parse(unitId); idSchema.parse(entryId);
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId, true); assertRevision(unit, revision);
    const entry = entries.find(e => e.id === entryId);
    if (!entry || !visibleEntry(entry, roles, ctx.personId)) throw new RewardError('This reward record is not available to you.');
    if (!rewardDataChangeUnchecked(entry.facts)) throw new RewardError('There is no data change to check for this person.');
    const draftSeat = unit.status === 'draft' && canEditStage(unit.status, roles), bgSeat = unit.status === 'bg' && roles.includes('bg');
    if (!draftSeat && !bgSeat) throw new RewardError('Only the reviewer at this step can check this change.');
    await assertRewardCapabilityTx(tx, unitId, draftSeat ? 'figures.edit' : 'review.decide');
    if (bgSeat && unit.approvedDigest !== digest(unit, entries)) throw new RewardError('The inputs changed after submission. Return this review to draft.');
    const facts: RewardFacts = { ...entry.facts, dataUpdate: { ...entry.facts.dataUpdate!, checkedAt: new Date().toISOString(), ...(ctx.userId ? { checkedBy: ctx.userId } : {}), checkedHow: 'kept' } };
    // The entry's write policies decide too (a whole-group Group Rewards role edits figures only at its own step): a
    // refused write is a refusal, never a silent success.
    const written = await tx.update(rewardEntry).set({ facts: factsSchema.parse(facts), updatedAt: new Date() }).where(eq(rewardEntry.id, entryId)).returning({ id: rewardEntry.id });
    if (!written.length) throw new RewardError('Only the reviewer at this step can check this change.');
    if (draftSeat) await touch(tx, unitId);
    else {
      const revised = await tx.select().from(rewardEntry).where(eq(rewardEntry.unitId, unitId)).orderBy(asc(rewardEntry.id));
      await tx.update(rewardUnit).set({ revision: unit.revision + 1, approvedDigest: digest(unit, revised), updatedAt: new Date() }).where(eq(rewardUnit.id, unitId));
    }
    await stamp(tx, ctx, unitId, 'data-change-checked', { entryId, revision: unit.revision + 1, stage: unit.status, runId: entry.facts.dataUpdate!.runId, categories: entry.facts.dataUpdate!.categories });
    return { revision: unit.revision + 1 };
  });
}

/**
 * 4e3e1af7 — the unit lump sum is one of three explicit choices, so a cleared box or a typed 0 can no longer
 * withhold the token for a whole unit: follow the suggestion, set a positive amount, or withhold with a reason.
 * Every change records the old and new amount, the choice and the reason.
 */
const lumpReasonSchema = z.string().trim().max(1000).default('');
const lumpChoiceSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('auto'), reason: lumpReasonSchema }).strict(),
  z.object({ mode: z.literal('set'), cents: z.number().int().min(1).max(100_000_000_000), reason: lumpReasonSchema }).strict(),
  z.object({ mode: z.literal('withhold'), reason: lumpReasonSchema }).strict(),
]);
export type RewardLumpChoice = z.input<typeof lumpChoiceSchema>;
export async function setRewardUnitLump(ctx: SessionContext, unitId: string, revision: number, raw: RewardLumpChoice) {
  const choice = lumpChoiceSchema.parse(raw);
  if (choice.mode === 'withhold' && choice.reason.length < 10) throw new RewardError('Explain why the lump sum is withheld, in at least 10 characters.');
  const value = choice.mode === 'auto' ? null : choice.mode === 'set' ? choice.cents : 0;
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles } = await load(tx, unitId, true); assertRevision(unit, revision); assertUnlocked(unit);
    if (!canEditStage(unit.status, roles)) throw new RewardError('You cannot change this unit recommendation.');
    if((await tx.execute(sql`select 1 from reward_uploaded_review where unit_id=${unit.id}::uuid`)).length)throw new RewardError('Use the Uploaded awards page for recorded amounts.');
    const { lumpReason: _old, ...rest } = unit.policy;
    await tx.update(rewardUnit).set({ policy: { ...rest, lumpUnitCents: value, ...(choice.reason ? { lumpReason: choice.reason } : {}) } }).where(eq(rewardUnit.id, unitId));
    await touch(tx, unitId);
    await stamp(tx, ctx, unitId, 'lump-updated', { revision: unit.revision + 1, mode: choice.mode, before: unit.policy.lumpUnitCents, after: value, reason: choice.reason || null });
  });
}

/**
 * 251eb59b rev 2 — switch one plan's lump sum on or off (the Lump sum tile's "Standard plan" / "JG H plan" switches).
 * Off: that plan pays no lump sum, its people's inputs are hidden and the suggestion and bonus pool use leave it out;
 * amounts already typed stay stored and come back when the plan is switched on again (the engine reads policy.lumpPlans).
 * Authority: Group Rewards or the CTRO on the review, or HR Admin (Rewards) for the company, who also edit the company's
 * Rewards configuration; annual reviews from draft until approved, never an uploaded review. Command = authority +
 * transition + audit in one transaction: the change log row (Activity › Configuration, who / when / plan / on or off)
 * and the review event are written with the change. After submission the switch re-pins the submitted inputs, as a
 * figure change at the approval step does, so the next approval reads the switched review.
 */
const lumpPlanSchema = z.object({ plan: z.enum(['standard', 'h']), on: z.boolean() }).strict();
export type RewardLumpPlanSwitch = z.input<typeof lumpPlanSchema>;
export async function setRewardLumpPlan(ctx: SessionContext, unitId: string, revision: number, raw: RewardLumpPlanSwitch) {
  const { plan, on } = lumpPlanSchema.parse(raw);
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId, true); assertRevision(unit, revision);
    if (unit.kind !== 'annual') throw new RewardError('Off-cycle reviews have no lump sum.');
    if (!(REWARD_LUMP_PLAN_STAGES as readonly string[]).includes(unit.status)) throw new RewardError('The lump sum plans can be changed only until the review is approved.');
    const uploaded = (await tx.execute(sql`select 1 from reward_uploaded_review where unit_id=${unit.id}::uuid`)).length > 0;
    if (uploaded) throw new RewardError('Use the Uploaded awards page for recorded amounts.');
    const [authority] = await tx.execute<{ rewardAdmin: boolean; configEditor: boolean; company: string | null }>(sql`select coalesce(app.reward_admin(${unit.companyId}::uuid),false) as "rewardAdmin",
      coalesce(app.reward_config_editor(${unit.companyId}::uuid),false) as "configEditor",(select legal_name from company where id=${unit.companyId}::uuid and tenant_id=${ctx.tenantId}::uuid) as company`);
    if (!rewardLumpPlanSwitchAllowed({ kind: unit.kind, status: unit.status, uploaded, roles, rewardAdmin: !!authority?.rewardAdmin, configEditor: !!authority?.configEditor }))
      throw new RewardError('Only Group Rewards, the CTRO or HR Admin (Rewards) can switch a lump sum plan on or off.');
    const before = rewardLumpPlanOn(unit.policy, plan);
    if (before === on) return { changed: false, revision: unit.revision };
    if (unit.status !== 'draft' && unit.approvedDigest !== digest(unit, entries)) throw new RewardError('The inputs changed after submission. Return this review to draft.');
    await tx.update(rewardUnit).set({ policy: { ...unit.policy, lumpPlans: { ...unit.policy.lumpPlans, [plan]: on } } }).where(eq(rewardUnit.id, unitId));
    if (unit.status === 'draft') await touch(tx, unitId);
    else {
      // Digest the policy as stored (jsonb reorders object keys), as the approval reads it back.
      const [saved] = await tx.select().from(rewardUnit).where(eq(rewardUnit.id, unitId));
      await tx.update(rewardUnit).set({ revision: unit.revision + 1, approvedDigest: digest(saved, entries), updatedAt: new Date() }).where(eq(rewardUnit.id, unitId));
    }
    const planLabel = plan === 'h' ? 'JG H plan' : 'Standard plan', state = (value: boolean) => value ? 'On' : 'Off';
    const itemLabel = `Lump sum · ${authority?.company ?? 'Review'} ${unit.policy.year}`;
    await recordRewardConfigChangeTx(tx, ctx, { area: 'plan', action: 'lump-plan', itemId: unit.id, itemLabel, companyIds: [unit.companyId], versionRef: String(unit.revision + 1),
      reason: `${planLabel} lump sum switched ${on ? 'on' : 'off'}.`,
      summary: rewardConfigSummary({ area: 'plan', itemLabel, lines: [{ key: `lump.${plan}`, label: `Lump sum · ${planLabel}`, before: state(before), after: state(on) }] }) });
    await stamp(tx, ctx, unitId, 'lump-plan-updated', { revision: unit.revision + 1, plan, before, after: on, stage: unit.status });
    return { changed: true, revision: unit.revision + 1 };
  });
}

/**
 * c28db2f0 — what a candidate unit lump sum does to each plan, before it is saved. Read-only: the same engine
 * calculation the review uses, with only the unit amount replaced. Headcounts follow bonusCounts' rule and are
 * withheld when the plan holds a record this viewer may not see; amounts are plan totals the budget tab shows.
 */
export async function previewRewardLump(ctx: SessionContext, unitId: string, revision: number, cents: number | null) {
  const value = z.number().int().min(0).max(100_000_000_000).nullable().parse(cents);
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId); assertRevision(unit, revision);
    if (unit.kind !== 'annual') throw new RewardError('Off-cycle reviews have no unit lump sum.');
    if((await tx.execute(sql`select 1 from reward_uploaded_review where unit_id=${unit.id}::uuid`)).length)throw new RewardError('Uploaded awards have no planned lump sum pool.');
    const {policy,controls,entries:priced}=await annualRewardCalculationTx(tx,unit,entries);
    const result = calculateRewards(priced, { ...policy, lumpUnitCents: value }, controls);
    const plans = (['standard', 'h'] as const).map(plan => {
      const group = result.rows.filter(x => x.plan === plan), b = result.budgets[plan];
      const hidden = group.some(x => !visibleEntry(x, roles, ctx.personId));
      return { plan, count: hidden ? null : group.filter(x => x.lumpEligible).length,
        amendments: hidden ? null : group.filter(x => x.lumpEligible && x.recommendation.lumpCents != null && x.lumpCents !== result.lumpUnitCents).length,
        lumpCents: b.lumpCents, balanceCents: b.balanceCents, usedBp: b.bonusPoolCents > 0 ? ratio(b.bonusUsedCents, 10000, b.bonusPoolCents, 'nearest') : null, over: b.bonusUsedCents > b.bonusPoolCents };
    });
    return { unitId, revision: unit.revision, lumpUnitCents: result.lumpUnitCents, suggestedLumpCents: result.suggestedLumpCents, exempt: controls.limits?.budgetExemption ?? !!policy.exemptReason, plans };
  });
}

/**
 * 8ad87ae8 — Group Rewards keeps one person eligible for the salary increase despite a basic-salary change in
 * the exclusion window (for example a payroll correction), or removes that decision. Both need a reason and are
 * recorded. Stored on the review, so a refresh or an input import never loses it.
 */
export async function setRewardPayWindowKeep(ctx: SessionContext, unitId: string, revision: number, entryId: string, keep: boolean, reason: string) {
  idSchema.parse(entryId); z.boolean().parse(keep);
  const why = z.string().trim().max(1000).parse(reason);
  if (why.length < 10) throw new RewardError('Explain the decision in at least 10 characters.');
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId, true); assertRevision(unit, revision); assertUnlocked(unit);
    if (!roles.includes('gr') || unit.kind !== 'annual' || unit.status !== 'draft') throw new RewardError('Only Group Rewards may change pay-change eligibility in a draft annual review.');
    const entry = entries.find(e => e.id === entryId);
    if (!entry || !visibleEntry(entry, roles, ctx.personId)) throw new RewardError('This reward record is not available to you.');
    if (!calculateRewards([entry], unit.policy).rows[0].payChange) throw new RewardError('This person has no salary change in the exclusion window.');
    const kept = { ...(unit.policy.payWindowKeep ?? {}) }, before = entry.employmentId in kept;
    if (keep) kept[entry.employmentId] = why; else delete kept[entry.employmentId];
    const { payWindowKeep: _old, ...rest } = unit.policy;
    await tx.update(rewardUnit).set({ policy: { ...rest, ...(Object.keys(kept).length ? { payWindowKeep: kept } : {}) } }).where(eq(rewardUnit.id, unitId));
    await touch(tx, unitId);
    await stamp(tx, ctx, unitId, 'pay-window-updated', { revision: unit.revision + 1, entryId, before, after: keep, reason: why });
  });
}

/** Board b945f0cc: the off-cycle year of a cycle (opened by Group Rewards once the year-end cycle closed). */
export type RewardOffcycleYear = { cycleId: string; openedAt: string; midyearFrom: string | null; midyearTo: string | null; revision: number };
async function offcycleYearTx(tx: Tx, cycleId: string): Promise<RewardOffcycleYear | null> {
  const [row] = await tx.execute<RewardOffcycleYear>(sql`select cycle_id as "cycleId",opened_at::text as "openedAt",midyear_from::text as "midyearFrom",midyear_to::text as "midyearTo",revision
   from reward_offcycle_year where tenant_id=app.current_tenant_id() and cycle_id=${cycleId}::uuid`);
  return row ?? null;
}
/** "1 October 2026": the long date of the off-cycle refusals (fixed English, like the other RewardError texts). */
const offcycleLongDate = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
/** Off-cycle decision rules beyond the route: the subject never decides their own request; submission and approval
 * need an open off-cycle year and fall outside the off-cycle blocked window (board c0085e6b: the window saved on
 * Eligibility & dates, else 1 October - 31 January); a mid-year set is submitted only inside the mid-year window.
 * Returns, rejections and withdrawals stay available. Returns the stored rules (one statement with the open year) so a
 * submission pins its cycle's Executive Chairman threshold. */
async function assertOffcycleDecisionAllowedTx(tx: Tx, ctx: SessionContext, unit: typeof rewardUnit.$inferSelect, entries: RewardEntry[], action: 'submit' | 'approve' | 'return' | 'reject' | 'withdraw'): Promise<RewardOffcycleRules | null> {
  if (ctx.personId && entries.some(e => e.source.personId === ctx.personId)) throw new RewardError('This request is about you. Another seat holder must decide it.');
  if (action !== 'submit' && action !== 'approve') return null;
  const today = todayInKualaLumpur();
  const [read] = await tx.execute<{ year: { midyearFrom: string | null; midyearTo: string | null } | null; rules: RewardOffcycleRules | null }>(sql`select
   (select jsonb_build_object('midyearFrom',midyear_from::text,'midyearTo',midyear_to::text) from reward_offcycle_year where tenant_id=app.current_tenant_id() and cycle_id=${unit.cycleId}::uuid) as year,
   app.reward_offcycle_rules(${unit.cycleId}::uuid,${today}::date) as rules`);
  const blocked = rewardOffcycleBlockedWindow(read?.rules, today);
  if (blocked) throw new RewardError(`Off-cycle requests cannot be submitted or approved from ${offcycleLongDate(blocked.from)} to ${offcycleLongDate(blocked.to)}.`);
  const year = read?.year;
  if (!year) throw new RewardError('Group Rewards has not opened the off-cycle year for this cycle.');
  if (action === 'submit' && unit.kind === 'midyear' && !offcycleMidyearOpen({ from: year.midyearFrom, to: year.midyearTo }, today)) throw new RewardError('Mid-year recommendations can be submitted only inside the mid-year window.');
  return read?.rules ?? null;
}
export async function decideRewardUnit(ctx: SessionContext, unitId: string, revision: number, action: 'submit' | 'approve' | 'return' | 'reject' | 'withdraw', reason: string, acknowledged = false, returnTo: RewardReturnTarget = 'bu') {
  z.enum(['submit', 'approve', 'return', 'reject', 'withdraw']).parse(action); reason = z.string().trim().max(4000).parse(reason); z.enum(['bu', 'bg']).parse(returnTo);
  return withRewardsTenant(ctx, tx => decideRewardUnitTx(tx, ctx, unitId, revision, action, reason, acknowledged, returnTo));
}

/** Supplied-transaction seam; native decision body below is preserved byte for byte. */
export async function decideRewardUnitTx(tx: Tx, ctx: SessionContext, unitId: string, revision: number, action: 'submit' | 'approve' | 'return' | 'reject' | 'withdraw', reason: string, acknowledged = false, returnTo: RewardReturnTarget = 'bu') {
  assertModuleGate(ctx, 'rewards');
  z.enum(['submit', 'approve', 'return', 'reject', 'withdraw']).parse(action); reason = z.string().trim().max(4000).parse(reason);
    idSchema.parse(unitId);const [uploadKind]=await tx.execute<{present:boolean}>(sql`select exists(select 1 from reward_uploaded_review where unit_id=${unitId}::uuid and tenant_id=app.current_tenant_id()) as present`);if(uploadKind?.present)await tx.execute(sql`select app.access_configuration_write_lock()`);await funding(tx, unitId, true);
    const { unit, roles, entries } = await load(tx, unitId, true);
  // 182c7136: and whether a 31 Dec data update applied at this step still needs the approver's acceptance (same statement).
  const [preparationAdmission]=await tx.execute<{value:RewardPreparationView|null;dataPending:boolean}>(sql`select app.reward_preparation_view(${unitId}::uuid) as value,app.reward_data_update_pending(${unitId}::uuid) as "dataPending"`);
  if(preparationAdmission?.value?.required&&!preparationAdmission.value.released)throw new RewardError('Unit set-up must be released before a review decision.'); assertRevision(unit, revision);
  if(action==='approve'&&preparationAdmission?.dataPending)throw new RewardError('Accept the 31 Dec update first. It changed this review after it reached your step.');
    await assertRewardCapabilityTx(tx,unitId,'review.decide');// 606b13aa: withdrawing a draft is the preparing seat's action (raise), like submitting it.
    if(unit.kind!=='annual')await assertRewardCapabilityTx(tx,unitId,action==='submit'||action==='withdraw'?'offcycle.raise':'offcycle.decide');
    const route = unit.kind === 'annual' ? ['bu', 'bg', 'gr', 'ctro', 'ec'] as RewardRole[] : offcycleRoute(unit.kind, unit.offcycle!, entries);
    if (unit.kind === 'annual' && (action === 'reject' || action === 'withdraw')) throw new RewardError('Return an annual review to draft instead.');
    const [uploaded]=await tx.execute<{currentVersion:number;checkedVersion:number|null}>(sql`select current_version as "currentVersion",checked_version as "checkedVersion" from reward_uploaded_review where unit_id=${unitId}::uuid and tenant_id=app.current_tenant_id()`);
    if(uploaded&&(action==='submit'||action==='approve')&&(!uploaded.currentVersion||uploaded.currentVersion!==uploaded.checkedVersion))throw new RewardError('Make the current upload active before the review route starts.');
    const governance=unit.kind==='annual'&&!uploaded?await governancePublicTx(tx,unitId):null;
    // 6cf6ad1c: Group Rewards, CTRO and EC may return an annual review to the BU CEO instead of the Company CEO.
    if (returnTo === 'bg' && (unit.kind !== 'annual' || action !== 'return' || uploaded)) throw new RewardError('Only an annual review can be returned to the BU CEO.');
    const next = unit.kind === 'annual' ? transition(unit.status, roles, action as 'submit' | 'approve' | 'return', returnTo) : offcycleTransition(unit.status, roles, action, route);
    // 189d139a: a review cannot pass Group Rewards while one of its budget-sharing transfers still waits for approval
    // (packs/rewards/budget-sharing.ts). Raising needs both reviews before Group Rewards, so none can appear later.
    if (unit.kind === 'annual' && unit.status === 'gr' && action === 'approve' && !uploaded
      && (await rewardLimitsForUnitTx(tx, unit)).transfers?.transfers.some(x => x.status === 'requested'))
      throw new RewardError('Approve or return the waiting budget transfer first.');
    if (unit.kind !== 'annual' && action === 'approve' && entries.some(e => visibleEntry(e, roles, ctx.personId) && e.recommendation.promotionGrade) && !acknowledged) throw new RewardError('Acknowledge that you reviewed the current and proposed role summaries.');
    const offcycleRules = unit.kind !== 'annual' ? await assertOffcycleDecisionAllowedTx(tx, ctx, unit, entries, action) : null;
    if (['return', 'reject', 'withdraw'].includes(action) && reason.length < 10) throw new RewardError('Explain why the unit is being returned (at least 10 characters).');
    const hash = digest(unit, entries), calculated = await calculateUnit(tx, unit, entries);
    if (action === 'submit' || action === 'approve') {
      const [setup]=await tx.execute<{pool_recalculation_required:boolean}>(sql`select pool_recalculation_required from reward_unit_setup where unit_id=${unitId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
      if(setup?.pool_recalculation_required)throw new RewardError('Company PAT changed. Return to draft and adopt the confirmed pool before submitting again.');
      if (!entries.length) throw new RewardError('A review needs at least one employee.');
      if(governance){
        if(entries.some(entry=>isSeniorPlanMember(unit.policy,entry.facts,entry.source.grade)&&!seniorGrade(entry.source.grade)))throw new RewardError('Senior plan membership is limited to JG 21–23. Correct selection before submission.');
        if(!governance.selectionConfirmed)throw new RewardError('Group Rewards must save Senior plan membership before the BU review opens.');
        if(['ctro','ec','approved'].includes(next)&&governance.status!=='final')throw new RewardError('The unit bonus pool must be Final (Actual) before CTRO or EC approval.');
      }
      if (calculated.flags.some(f => f.severity === 'block')) throw new RewardError('Resolve all blocking checks, including restricted records, before proceeding.');
      if (calculated.flags.some(f => ['exception', 'warning'].includes(f.severity)) && reason.length < 10) throw new RewardError('Record why the exceptions and warnings are acceptable.');
      const members = await tx.select({ role: rewardMember.role }).from(rewardMember).innerJoin(appUser, eq(appUser.id, rewardMember.userId)).where(and(eq(rewardMember.unitId, unitId),sql`app.reward_member_eligible(${rewardMember.id})`));
      const missing = missingRewardRoles(rewardRequiredRoles(unit, entries), [...members, ...await wholeGroupCoverageTx(tx, unitId)]);
      if (missing.length) throw new RewardError(`Assign every approval role and the payroll handoff before submitting. Missing: ${missing.map(role => rewardRoleLabels[role]).join(', ')}.`);
      if (unit.status !== 'draft' && unit.approvedDigest !== hash) throw new RewardError('The inputs changed after submission. Return this review to draft.');
      // A person must not sign consecutive stages of the same revision, even if granted both roles.
      const [prior] = await tx.select().from(rewardDecision).where(and(
        eq(rewardDecision.unitId, unitId), eq(rewardDecision.toStage, unit.status), sql`${rewardDecision.action}<>'override'`,
      )).orderBy(desc(rewardDecision.createdAt), desc(rewardDecision.id)).limit(1);
      if (prior?.actorId === ctx.userId && action === 'approve') throw new RewardError('A different reviewer must sign the next approval stage.');
    }
    // Board fc804e8c: a submitted annual review keeps the Limit Controls version it was checked with.
    if (action === 'submit' && unit.kind === 'annual' && unit.status === 'draft' && !uploaded) await pinRewardLimitsOnSubmitTx(tx, unitId, await rewardLimitsForUnitTx(tx, unit));
    // Board b945f0cc: a submitted off-cycle request keeps the Limit Controls version it was checked with.
    if (action === 'submit' && unit.kind !== 'annual' && unit.status === 'draft') await pinRewardOffcycleLimitsOnSubmitTx(tx, unitId, await rewardOffcycleLimitsTx(tx, unit));
    // An approved effective date between 1 October and 31 December is recorded as that year's year-end exclusion.
    // 606b13aa: evaluated per recommendation (a mid-year set keeps one effective date per recommendation).
    const exclusion = next === 'approved' ? offcycleUnitYearEndExclusion(unit.policy, entries) : null;
    // 606b13aa: the route is fixed when the request is sent: submission pins the Executive Chairman threshold. It is
    // kept out of the approval digest (like yearEndExclusion) so pinning never looks like an input change.
    // c0085e6b: the threshold pinned is the request's cycle's saved grade (Organisation & route), else JG 22.
    const ecFromGrade = unit.offcycle?.ecFromGrade ?? (action === 'submit' && unit.status === 'draft' ? rewardOffcycleEcGrade(offcycleRules) : undefined);
    const offcycleDetails = unit.kind !== 'annual' && unit.offcycle ? { ...digestOffcycle(unit.offcycle)!, ...(exclusion ? { yearEndExclusion: exclusion } : {}), ...(ecFromGrade !== undefined && !['return', 'reject', 'withdraw'].includes(action) ? { ecFromGrade } : {}) } : null;
    const roleSummaryConfirmed = unit.kind !== 'annual' && action === 'approve' && acknowledged && entries.some(e => visibleEntry(e, roles, ctx.personId) && e.recommendation.promotionGrade);
    await tx.insert(rewardDecision).values({ tenantId: ctx.tenantId, unitId, actorId: ctx.userId!, revision, action, fromStage: unit.status, toStage: next, reason, digest: hash, ...(roleSummaryConfirmed ? { roleSummaryConfirmed: true } : {}) });
    // A return to the BU CEO keeps the submitted inputs pinned (approvedDigest), so the BU CEO can change and approve again.
    await tx.update(rewardUnit).set({ status: next, approvedDigest: ['return', 'reject', 'withdraw'].includes(action) && next !== 'bg' ? null : hash, ...(action === 'return' ? { revision: revision + 1 } : {}), ...(unit.kind !== 'annual' ? { reservedCents: { standard: calculated.budgets.standard.used[0], h: calculated.budgets.h.used[0] }, offcycle: offcycleDetails } : {}), updatedAt: new Date() }).where(eq(rewardUnit.id, unitId));
    // 606b13aa: an approver's confirmation that they read the role change summary is kept with the decision and its event.
    // The annual payload stays {from,to,revision}: the native return proof (app.assistant_rewards_return_native_effect)
    // finds its event by that exact shape. Off-cycle routing events also name the action.
    await stamp(tx, ctx, unitId, next === 'approved' ? 'approved' : 'routed', { from: unit.status, to: next, revision, ...(unit.kind !== 'annual' ? { action } : {}), ...(roleSummaryConfirmed ? { roleSummaryConfirmed: true } : {}) });
    return next;
}

/** Annual-only admission uses the same native transition and private digest owner. */
export async function reviewAnnualRewardReturnTx(tx: Tx, ctx: SessionContext, unitId: string, revision: number) {
  assertModuleGate(ctx, 'rewards'); idSchema.parse(unitId);
  await funding(tx, unitId, true);
  const { unit, roles, entries } = await load(tx, unitId, true); assertRevision(unit, revision);
  if (unit.kind !== 'annual') throw new RewardError('Open the native off-cycle review for this decision.');
  const after = transition(unit.status, roles, 'return');
  const [source] = await tx.execute<{ xmin: string }>(sql`select xmin::text as xmin from reward_unit where id=${unitId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
  if (!source || after !== 'draft') throw new RewardError('The annual return source is unavailable.');
  return { unitId, companyId: unit.companyId, revision, before: unit.status, after, returnedTo: 'bu' as const,
    decisionDigest: digest(unit, entries), fingerprint: createHash('sha256').update(JSON.stringify([unit, digest(unit, entries), source.xmin])).digest('hex') };
}
/** One annual review only; no Assistant transport is enabled by this native facade. */
export async function returnAnnualRewardReviewTx(tx: Tx, ctx: SessionContext, unitId: string, revision: number, reason: string) {
  const source = await reviewAnnualRewardReturnTx(tx, ctx, unitId, revision);
  const stage = await decideRewardUnitTx(tx, ctx, unitId, revision, 'return', reason);
  return { stage, source };
}
export async function returnAnnualRewardReview(ctx: SessionContext, unitId: string, revision: number, reason: string) {
  return withRewardsTenant(ctx, tx => returnAnnualRewardReviewTx(tx, ctx, unitId, revision, reason));
}

/**
 * Cancel a review that has not reached Approved (62e743ed, 6ea6a6fc). Authority (app.reward_review_cancel_allowed, the
 * one decider): the whole-group full set-up authority (Group Rewards, CTRO, HR Admin, a group administrator), the
 * company's HR Admin, or a Group Rewards / CTRO seat on the review. An Approved or Posted review cannot be cancelled
 * (it is on its way to payroll; corrections go through an off-cycle review). The review keeps every entry and decision
 * read-only; status 'withdrawn' (shown as Cancelled) leaves the approval route, the task list, the board, the notices
 * and posting, frees the company's year, and stops reward_funding counting an off-cycle request's reservation.
 */
export async function cancelRewardReview(ctx: SessionContext, unitId: string, revision: number, reason: string) {
  idSchema.parse(unitId); reason = z.string().trim().max(4000).parse(reason);
  if (reason.length < 10) throw new RewardError('Explain why the review is being cancelled (at least 10 characters).');
  return withRewardsTenant(ctx, tx => cancelRewardReviewTx(tx, ctx, unitId, revision, reason));
}

const REVIEW_LIFECYCLE_ERRORS: Record<string, string> = {
  scope: 'Only Group Rewards, CTRO or the company HR Admin may cancel or restore this review.',
  reason: 'Explain why (at least 10 characters).',
  missing: 'Reward unit not found or access has been removed.',
  changed: 'This review changed in another session. Reload before saving.',
  approved: 'An approved review is on its way to payroll and cannot be cancelled. Correct it through an off-cycle change.',
  closed: 'This review can no longer be cancelled.',
  uploaded: 'An uploaded review can be cancelled only by Group Rewards or the company HR Admin, and cannot be restored.',
  state: 'Only a cancelled review can be restored.',
  unknown: 'The step this review was cancelled at is not recorded, so it cannot be restored.',
  plan: 'The review plan of this review has been removed, so it cannot be restored.',
  taken: 'Another review now exists for this company and year, so this one cannot be restored.',
  funding: 'The company off-cycle balance no longer covers this request, so it cannot be restored.',
  duplicate: 'Another open request now covers one of these people, so this one cannot be restored.',
};
const ReviewLifecycleResult = z.object({ error: z.string() }).passthrough();
function reviewLifecycleOutcome<T extends z.ZodTypeAny>(value: unknown, shape: T): z.infer<T> {
  const failed = ReviewLifecycleResult.safeParse(value);
  if (failed.success) throw new RewardError(REVIEW_LIFECYCLE_ERRORS[failed.data.error] ?? 'This review can no longer be changed.');
  return shape.parse(value);
}
const CancelledReview = z.object({ unitId: z.guid(), fromStage: z.enum(['draft', 'bg', 'gr', 'ctro', 'ec']), revision: z.number().int(), hash: z.string().regex(/^[0-9a-f]{64}$/),
  priorDigest: z.string().nullable(), companyId: z.guid(), company: z.string(), year: z.number().int(), by: z.enum(['gr', 'ctro', 'hr_admin']) }).passthrough();
const RestoredReview = z.object({ unitId: z.guid(), toStage: z.enum(['draft', 'bg', 'gr', 'ctro', 'ec', 'approved']), revision: z.number().int(), currentRevision: z.number().int(),
  companyId: z.guid(), company: z.string(), year: z.number().int() }).passthrough();

/** Native transaction seam for reviewed cancellation. Caller owns rollback of the entire transaction. The owner
 * definer proves the authority, the revision and the state, locks the review then its annual parent (the off-cycle
 * funding order), cancels it and writes Activity's change-log row; this stamps the audit event in the same
 * transaction (the notification source and the Assistant custody proof). */
export async function cancelRewardReviewTx(tx: Tx, ctx: SessionContext, unitId: string, revision: number, reason: string) {
  assertModuleGate(ctx, 'rewards');
  idSchema.parse(unitId); reason = z.string().trim().min(10).max(4000).parse(reason);
  if (!Number.isInteger(revision)) throw new RewardError('This review changed in another session. Reload before saving.');
  const [row] = await tx.execute<{ result: unknown }>(sql`select app.reward_review_cancel_apply(${unitId}::uuid,${revision}::integer,${reason}) as result`);
  const done = reviewLifecycleOutcome(row?.result, CancelledReview);
  // Preallocation preserves the native insert-only audit path for users who cannot read unscoped audit rows. The
  // enclosing custody verifier still requires the actual top-TX event.
  const eventId = randomUUID();
  await stamp(tx, ctx, unitId, 'cancelled', { cancelRowHash: done.hash, fromStage: done.fromStage, reason, revision, before: { status: done.fromStage, revision },
    after: { status: 'withdrawn', revision: revision + 1 }, priorDigest: done.priorDigest, companyId: done.companyId, company: done.company, year: done.year, by: done.by, source: 'review' }, false, eventId);
  return { unitId, eventId, cancelledRevision: revision, currentRevision: revision + 1, status: 'withdrawn' as const };
}

/**
 * Restore a cancelled review (6ea6a6fc) with a reason, to the step its latest cancellation recorded. Same authority
 * as cancel. Refused when its review plan was removed, another review now holds the company's year, or (an off-cycle
 * request past Draft) the company's off-cycle balance no longer covers it; an uploaded review is not restored.
 */
export async function restoreRewardReview(ctx: SessionContext, unitId: string, revision: number, reason: string) {
  idSchema.parse(unitId); reason = z.string().trim().max(4000).parse(reason);
  if (reason.length < 10) throw new RewardError('Explain why the review is being restored (at least 10 characters).');
  return withRewardsTenant(ctx, tx => restoreRewardReviewTx(tx, ctx, unitId, revision, reason));
}

export async function restoreRewardReviewTx(tx: Tx, ctx: SessionContext, unitId: string, revision: number, reason: string) {
  assertModuleGate(ctx, 'rewards');
  idSchema.parse(unitId); reason = z.string().trim().min(10).max(4000).parse(reason);
  if (!Number.isInteger(revision)) throw new RewardError('This review changed in another session. Reload before saving.');
  const [row] = await tx.execute<{ result: unknown }>(sql`select app.reward_review_restore_apply(${unitId}::uuid,${revision}::integer,${reason}) as result`);
  const done = reviewLifecycleOutcome(row?.result, RestoredReview);
  const eventId = randomUUID();
  await stamp(tx, ctx, unitId, 'restored', { toStage: done.toStage, reason, revision, before: { status: 'withdrawn', revision }, after: { status: done.toStage, revision: done.currentRevision },
    companyId: done.companyId, company: done.company, year: done.year }, false, eventId);
  return { unitId, eventId, restoredRevision: revision, currentRevision: done.currentRevision, status: done.toStage };
}

export async function rewardPayrollChoices(ctx: SessionContext, unitId: string) {
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles } = await load(tx, unitId);
    if (!roles.includes('payroll')) return [];
    return tx.select({ id: payrollBatch.id, period: payrollBatch.payPeriod }).from(payrollBatch).where(and(eq(payrollBatch.companyId, unit.companyId), eq(payrollBatch.status, 'draft'))).orderBy(desc(payrollBatch.payPeriod), asc(payrollBatch.id));
  });
}

async function prepareRewardPostTx(tx:Tx,ctx:SessionContext,unitId:string,revision:number,batchId?:string,reviewed=false){
    idSchema.parse(unitId); await funding(tx, unitId, true);
    const { unit, roles, entries } = await load(tx, unitId, true); assertRevision(unit, revision);
    const authority = await rewardPostingAuthorityTx(tx, unit, roles);
    if (authority === 'no-seat') throw new RewardError('The assigned payroll role is required.');
    if (authority === 'needs-admin') throw new RewardError('Company administrator access is required.');
    if (unit.status === 'posted') return { alreadyPosted: true as const,unit,roles,entries };
    if(unit.kind==='annual'){const [cycle]=await tx.execute<{ready:boolean}>(sql`select app.reward_uploaded_cycle_ready(${unitId}::uuid) as ready`);if(!cycle?.ready)throw new RewardError('Every participating Uploaded awards review must finish approval before this cycle goes to Payroll.');}
    if (unit.status !== 'approved' || unit.approvedDigest !== digest(unit, entries)) throw new RewardError('Only the unchanged, fully approved review can be posted.');
    const [uploaded]=await tx.execute<{checkedBy:string;checkedAt:string}>(sql`select checked_by as "checkedBy",checked_at::text as "checkedAt" from reward_uploaded_review where unit_id=${unitId}::uuid and tenant_id=app.current_tenant_id() and checked_version=current_version and current_version>0`);
    const postingAwards=await seniorAwardsTx(tx,unitId,true);
    if(!uploaded&&unit.kind==='annual'&&entries.some(entry=>isSeniorPlanMember(unit.policy,entry.facts,entry.source.grade)&&(!postingAwards[entry.id]?.confirmedBy||postingAwards[entry.id].sourceFingerprint!==seniorSourceFingerprint(entry))))throw new RewardError('Every Senior plan member needs an independently confirmed offline decision before payroll transfer.');
    const result = await calculateUnit(tx, unit, entries,true);
    if (result.flags.some(f => f.severity === 'block')) throw new RewardError('The approved review no longer passes validation.');
    const hasBonus = result.rows.some(e => e.bonusCents + e.lumpCents > 0||!uploaded&&isSeniorPlanMember(unit.policy,e.facts,e.source.grade));
    if (hasBonus && !batchId) throw new RewardError('Select a draft payroll batch for the bonus and lump-sum awards.');
    if (batchId) {
      const query=tx.select().from(payrollBatch).where(eq(payrollBatch.id,batchId));
      const [batch]=await (reviewed ? query.for('update',{noWait:true}) : query.for('update'));
      if (!batch || batch.companyId !== unit.companyId || batch.status !== 'draft') throw new RewardError('The payroll batch must be a draft in this company.');
    }
    return {alreadyPosted:false as const,unit,roles,entries,result,postingAwards,uploaded};
}

async function currentRewardPostEmployeeTx(tx:Tx,unit:typeof rewardUnit.$inferSelect,e:Awaited<ReturnType<typeof calculateUnit>>['rows'][number],reviewed=false){
      const [emp] = await tx.select().from(employment).where(eq(employment.id, e.source.employmentId)).for('update',reviewed?{noWait:true}:undefined);
      if (!emp || emp.companyId !== unit.companyId || emp.terminatedOn || emp.gradeId !== e.source.gradeId) throw new RewardError('An employee changed company, grade or employment status. Return and refresh the review.');
      if(isSeniorPlanMember(unit.policy,e.facts,e.source.grade)){
        const [grade]=await tx.select({code:jobGrade.code}).from(jobGrade).where(eq(jobGrade.id,emp.gradeId!)).for('share',reviewed?{noWait:true}:undefined);
        const currentGrade=(grade?.code??'').replace(/^JG\s*/i,'').trim();
        if(currentGrade!==e.source.grade||!seniorGrade(currentGrade))throw new RewardError('The Senior employee grade changed after the snapshot. Return and refresh the review.');
      }
      const [cur] = await tx.select().from(compensation).where(and(eq(compensation.employmentId, emp.id), isNull(compensation.validTo), isNull(compensation.supersededAt))).for('update',reviewed?{noWait:true}:undefined);
      if (!cur || cur.id !== e.source.compensationId || moneyToCents(cur.basicSalary) !== e.source.basicCents || cur.currency !== e.source.currency || cur.payMode !== e.source.payMode) throw new RewardError('Salary data changed after the snapshot. Return and refresh the review.');
      return {emp,cur};
}

async function postRewardEffectTx(tx:Tx,ctx:SessionContext,unitId:string,revision:number,batchId:string|undefined,
 prepared:Extract<Awaited<ReturnType<typeof prepareRewardPostTx>>,{alreadyPosted:false}>,returnEventId=false){
 const {unit,result}=prepared;
    // 606b13aa: a mid-year set posts each recommendation on its own effective date. Salary rows are future-dated; a
    // promotion (Job Grade is undated) posts only on its own day, so it waits and the set stays approved until its last
    // recommendation is posted. Recommendations already enacted are not posted twice.
    const today = todayInKualaLumpur();
    const enacted = unit.kind === 'midyear' ? new Set((await tx.select({ id: rewardEntry.id }).from(rewardEntry).where(and(eq(rewardEntry.unitId, unitId), sql`${rewardEntry.enactedCompensationId} is not null`))).map(r => r.id)) : new Set<string>();
    const waits = (e: (typeof result.rows)[number]) => unit.kind === 'midyear' && !!e.recommendation.promotionGrade && !e.source.leftOn && offcycleEntryEffectiveFrom(unit.policy, e.recommendation) !== today;
    const postRows = result.rows.filter(e => !enacted.has(e.id) && !waits(e));
    const waiting = result.rows.filter(e => !enacted.has(e.id) && waits(e));
    if (unit.kind === 'midyear' && !postRows.length) throw new RewardError('Nothing in this mid-year set is due yet: a promotion is posted on its own effective date.');
    // Deterministic lock order makes simultaneous reward units on the same people serialize.
    for (const e of [...postRows].sort((a, b) => a.source.employmentId.localeCompare(b.source.employmentId))) {
      const {emp,cur}=await currentRewardPostEmployeeTx(tx,unit,e);
      const effectiveFrom = unit.kind === 'annual' ? unit.policy.effectiveFrom : offcycleEntryEffectiveFrom(unit.policy, e.recommendation);
      if (e.newBasicCents !== e.source.basicCents) {
        if (effectiveFrom <= cur.validFrom) throw new RewardError('The salary effective date must follow the current salary record.');
        const comp = await setCompensation(ctx, { employmentId: emp.id, basicSalary: e.newBasicCents / 100, effectiveFrom, remarks: `${isSeniorPlanMember(unit.policy,e.facts,e.source.grade)?'Senior plan — ':''}Approved Reward Desk review ${unitId}` }, tx);
        await tx.update(rewardEntry).set({ enactedCompensationId: comp.compensationId }).where(eq(rewardEntry.id, e.id));
      }
      // 40bf44f7: a leaver's retained recommendation is a record only; it never changes their grade.
      if (e.recommendation.promotionGrade && !e.source.leftOn && !isSeniorPlanMember(unit.policy,e.facts,e.source.grade)) {
        // Grade is currently an undated employment attribute: do not silently apply a future promotion today.
        if (effectiveFrom !== today) throw new RewardError('A promotion must be posted on its effective date because Job Grade is not effective-dated.');
        const matches=prepared.uploaded?await tx.select({id:jobGrade.id}).from(jobGrade).where(and(sql`app.architecture_grade(${jobGrade.code})=${e.recommendation.promotionGrade}`,sql`app.architecture_grade_assignable(${jobGrade.id})`)).limit(2):null;
        const grade=matches?(matches.length===1?matches[0]:null):(await tx.select().from(jobGrade).where(isNull(jobGrade.archivedAt))).find(g=>g.code.replace(/^JG\s*/i,'')===e.recommendation.promotionGrade);
        if (!grade) throw new RewardError('The approved promotion grade does not exist in Job Grades.');
        await withProfileFollowTx(tx, ctx, emp.id, () => setEmploymentGrade(ctx, { employmentId: emp.id, gradeId: grade.id }, tx));
      }
      const award = e.bonusCents + e.lumpCents;
      if ((award||!prepared.uploaded&&isSeniorPlanMember(unit.policy,e.facts,e.source.grade)) && batchId) {
        const [existing] = await tx.select().from(payrollInput).where(and(eq(payrollInput.batchId, batchId), eq(payrollInput.employmentId, emp.id))).for('update');
        await setPayrollInput(ctx, { batchId, employmentId: emp.id, overtimeAmount: Number(existing?.overtimeAmount ?? 0), bonusAmount: Number(existing?.bonusAmount ?? 0) + award / 100, tp1Deduction: Number(existing?.tp1Deduction ?? 0), zakat: Number(existing?.zakat ?? 0), otSource: 'preserve', tp1SourceMode: 'preserve' }, tx);
        if(isSeniorPlanMember(unit.policy,e.facts,e.source.grade)&&!prepared.uploaded){
          const decision=prepared.postingAwards[e.id];
          if(!decision?.confirmedBy||!decision.confirmedAt)throw new RewardError('Senior decision lost its independent confirmation.');
          const source={unitId,entryId:e.id,revision,plan:'Senior plan' as const,confirmedBy:decision.confirmedBy,confirmedAt:decision.confirmedAt,historicalOnly:true as const};
          const sources=[...(existing?.rewardProvenance??[]).filter(item=>item.unitId!==unitId||item.entryId!==e.id),source];
          if(sources.length>100)throw new RewardError('This payroll input has too many historical reward sources.');
          await tx.update(payrollInput).set({rewardProvenance:sources}).where(and(eq(payrollInput.batchId,batchId),eq(payrollInput.employmentId,emp.id)));
        }
      }
      if(prepared.uploaded&&batchId){const [currentInput]=await tx.select().from(payrollInput).where(and(eq(payrollInput.batchId,batchId),eq(payrollInput.employmentId,emp.id)));if(currentInput){const source={unitId,entryId:e.id,revision,plan:'Uploaded award' as const,confirmedBy:prepared.uploaded.checkedBy,confirmedAt:prepared.uploaded.checkedAt,historicalOnly:true as const};await tx.update(payrollInput).set({rewardProvenance:[...currentInput.rewardProvenance.filter(p=>p.unitId!==unitId||p.entryId!==e.id),source]}).where(and(eq(payrollInput.batchId,batchId),eq(payrollInput.employmentId,emp.id)));}}
    }
    await recordRewardPersonHistoryTx(tx, ctx, unit, postRows);
    if (waiting.length) {
      // Every mid-year row raises the salary (OC-08), so enactedCompensationId marks each posted row.
      const partialEventId = await stamp(tx, ctx, unitId, 'posted-partial', { batchId: batchId ?? null, revision, postedEntryIds: postRows.map(e => e.id), waitingEntryIds: waiting.map(e => e.id) }, returnEventId);
      return { alreadyPosted: false, ...(returnEventId ? { postedEventId: partialEventId } : {}) };
    }
    await tx.update(rewardUnit).set({ status: 'posted', fundingCents: unit.kind === 'annual' ? { standard: result.budgets.standard.pools.reduce((n, amount, i) => n + Math.max(0, amount - result.budgets.standard.used[i]), 0), h: result.budgets.h.pools.reduce((n, amount, i) => n + Math.max(0, amount - result.budgets.h.used[i]), 0) } : unit.fundingCents, postedBatchId: batchId ?? null, postedAt: new Date(), updatedAt: new Date() }).where(eq(rewardUnit.id, unitId));
    const postedEventId=await stamp(tx, ctx, unitId, 'posted', { batchId: batchId ?? null, revision, seniorPlanEntryIds:result.rows.filter(entry=>isSeniorPlanMember(unit.policy,entry.facts,entry.source.grade)).map(entry=>entry.id) },returnEventId);
    return { alreadyPosted: false, ...(returnEventId?{postedEventId}: {}) };
}

export async function postRewardUnit(ctx: SessionContext, unitId: string, revision: number, batchId?: string) {
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  if (batchId) idSchema.parse(batchId);
  assertModuleGate(ctx, 'payroll');
  return withRewardsTenant(ctx, async tx => {
    // Posting can enact an approved grade change. Own the graph interval before funding/source,
    // credit/Payroll or employment locks rather than upgrading at the later grade-writer call.
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    const prepared=await prepareRewardPostTx(tx,ctx,unitId,revision,batchId);
    if(prepared.alreadyPosted)return {alreadyPosted:true};
    return postRewardEffectTx(tx,ctx,unitId,revision,batchId,prepared);

  });
}

type ReviewedRewardPostSelection={unitId:string;revision:number;batchId:string|null};
// A JS array interpolated into a drizzle sql template becomes a ROW of parameters, not a uuid[]; build an
// explicit typed array (empty-safe) as the other review owners do.
const rewardUuidArray=(ids:readonly string[])=>sql`ARRAY[${sql.join(ids.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[]`;
const captureRewardPostContext=(ctx:SessionContext):SessionContext=>({...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(g=>({...g}))});
async function reviewedRewardPostPrincipalTx(tx:Tx,ctx:SessionContext){
 const grants=ctx.grants??(ctx.roles??[]).map(role=>({role,companyId:null}));const roles=ctx.roles??Array.from(new Set(grants.map(g=>g.role)));
 const [proof]=await tx.execute<{allowed:boolean}>(sql`select exists(select 1 from public.app_user u where u.id=${ctx.userId??null}::uuid
  and u.tenant_id=${ctx.tenantId}::uuid and u.id=app.current_user_id() and u.tenant_id=app.current_tenant_id()
  and u.person_id is not distinct from ${ctx.personId??null}::uuid and u.archived_at is null and not app.login_blocked(u.id)
  and current_setting('transaction_isolation')='read committed' and app.principal_snapshot_current()
  and current_setting('app.roles',true)=${roles.join(',')} and current_setting('app.grants',true)::jsonb=${JSON.stringify(grants)}::jsonb) as allowed`);
 if(!proof?.allowed)throw new RewardError('Current Rewards principal is unavailable.');
}
async function reviewedRewardPostAuthorityTx(tx:Tx,ctx:SessionContext,unitId:string){
 await reviewedRewardPostPrincipalTx(tx,ctx);
 idSchema.parse(unitId);
 const [nominee]=await tx.select({id:rewardUnit.id,companyId:rewardUnit.companyId,parentUnitId:rewardUnit.parentUnitId,deletedAt:rewardUnit.deletedAt})
  .from(rewardUnit).where(eq(rewardUnit.id,unitId));
 if(!nominee||nominee.deletedAt)throw new RewardError('Reward unit not found or access has been removed.');
 // H1: the same single posting-authority owner as postRewardUnit and the review page's Post button.
 const roles=await rolesFor(tx,unitId),authority=await rewardPostingAuthorityTx(tx,nominee,roles);
 if(authority==='no-seat')throw new RewardError('The assigned payroll role is required.');
 if(authority==='needs-admin')throw new RewardError('Company administrator access is required.');
 return nominee;
}
/** Advisory post-selection metadata only. No entries, compensation, budgets or hidden-person
 * arrays are loaded. Native prepare remains the sole posting eligibility/calculation owner. */
export async function reviewedRewardPostChoiceMetadataTx(tx:Tx,supplied:SessionContext){
 const ctx=captureRewardPostContext(supplied);await tx.execute(sql`select app.access_configuration_write_lock()`);await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);await reviewedRewardPostPrincipalTx(tx,ctx);
 const nominees=await tx.select({id:rewardUnit.id}).from(rewardUnit).where(and(eq(rewardUnit.tenantId,ctx.tenantId),isNull(rewardUnit.deletedAt),eq(rewardUnit.status,'approved'),sql`exists(select 1 from app.reward_roles(${rewardUnit.id}) as assigned(role) where assigned.role='payroll')`,sql`app.reward_admin(${rewardUnit.companyId})`)).orderBy(asc(rewardUnit.id)).limit(21);
 const units=[];
 for(const nominated of nominees.slice(0,20)){
  const owned=await reviewedRewardPostAuthorityTx(tx,ctx,nominated.id);
  const [row]=await tx.select({unitId:rewardUnit.id,revision:rewardUnit.revision,companyName:company.legalName,name:businessUnitDisplayName,cycleName:rewardCycle.name,year:rewardCycle.year,kind:rewardUnit.kind}).from(rewardUnit).innerJoin(company,eq(company.id,rewardUnit.companyId)).innerJoin(rewardCycle,eq(rewardCycle.id,rewardUnit.cycleId)).innerJoin(businessUnit,eq(businessUnit.id,rewardUnit.businessUnitId)).where(and(eq(rewardUnit.id,owned.id),eq(rewardUnit.status,'approved'),isNull(rewardUnit.deletedAt)));
  if(!row)throw new RewardError('The selected Rewards metadata changed.');
  const batches=await tx.select({id:payrollBatch.id,payPeriod:payrollBatch.payPeriod}).from(payrollBatch).where(and(eq(payrollBatch.tenantId,ctx.tenantId),eq(payrollBatch.companyId,owned.companyId),eq(payrollBatch.status,'draft'))).orderBy(desc(payrollBatch.payPeriod),asc(payrollBatch.id)).limit(21);
  units.push({...row,batches:batches.slice(0,20),batchesTruncated:batches.length>20});
 }
 return {units,truncated:nominees.length>20};
}
export async function lockReviewedRewardPostSourceTx(tx:Tx,supplied:SessionContext,unitId:string){
 const ctx=captureRewardPostContext(supplied),id=idSchema.parse(unitId);
 await tx.execute(sql`select app.access_configuration_write_lock()`);await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
 // Minimal selection/current native role and company authority BEFORE funding, private entries or employee locks.
 const nominee=await reviewedRewardPostAuthorityTx(tx,ctx,id);
 if(nominee.parentUnitId)await tx.select({id:rewardUnit.id}).from(rewardUnit).where(eq(rewardUnit.id,nominee.parentUnitId)).for('update',{noWait:true});
 await tx.select({id:rewardUnit.id}).from(rewardUnit).where(eq(rewardUnit.id,id)).for('update',{noWait:true});
 const current=await reviewedRewardPostAuthorityTx(tx,ctx,id);if(JSON.stringify(current)!==JSON.stringify(nominee))throw new RewardError('The reward unit source changed.');
 return {ctx,unit:current};
}
async function reviewedRewardPostPreflightTx(tx:Tx,supplied:SessionContext,selection:ReviewedRewardPostSelection){
 const p=structuredClone(selection);if(p.batchId)idSchema.parse(p.batchId);const {ctx}=await lockReviewedRewardPostSourceTx(tx,supplied,p.unitId);
 const prepared=await prepareRewardPostTx(tx,ctx,p.unitId,p.revision,p.batchId??undefined,true);
 if(prepared.alreadyPosted)throw new RewardError('Reopen the recorded posting instead of preparing another.');
 const {unit,result,roles,entries}=prepared;
 await tx.select({id:rewardEntry.id}).from(rewardEntry).where(eq(rewardEntry.unitId,unit.id)).orderBy(asc(rewardEntry.id)).for('update',{noWait:true});
 // The canonical unit lock protects all native entry writers. Re-read exact rows after explicit ownership
 // as well, so no directly changed version can be reviewed and then silently enacted.
 const locked=await load(tx,unit.id);if(JSON.stringify(locked.entries)!==JSON.stringify(entries))throw new RewardError('The reward entries changed.');
 const subjects=[...new Set(result.rows.map(row=>row.source.employmentId))].sort();
 await lockLeaveDependenciesTx(tx,ctx.tenantId,subjects);
 const protectedSource=await load(tx,unit.id);if(!isDeepStrictEqual(protectedSource.entries,locked.entries))throw new RewardError('The whole reward source set changed.');
 const sourceRows=[];
 for(const row of [...result.rows].sort((a,b)=>a.source.employmentId.localeCompare(b.source.employmentId))){
  const {emp,cur}=await currentRewardPostEmployeeTx(tx,unit,row,true);
  let input:typeof payrollInput.$inferSelect|undefined;
  if(p.batchId&&row.bonusCents+row.lumpCents){const [existing]=await tx.select().from(payrollInput).where(and(eq(payrollInput.batchId,p.batchId),eq(payrollInput.employmentId,emp.id))).for('update',{noWait:true});input=existing;}
  sourceRows.push({employmentId:emp.id,compensationId:cur.id,payrollInputId:input?.id??null});
 }
 const [batch]=p.batchId?await tx.select({id:payrollBatch.id,payPeriod:payrollBatch.payPeriod}).from(payrollBatch).where(eq(payrollBatch.id,p.batchId)):[];
 const visible=result.rows.filter(row=>visibleEntry(row,roles,ctx.personId));
 const [cycle]=await tx.select({id:rewardCycle.id,name:rewardCycle.name,year:rewardCycle.year}).from(rewardCycle).where(eq(rewardCycle.id,unit.cycleId));
 const [bu]=await tx.select({name:businessUnitDisplayName}).from(businessUnit).where(eq(businessUnit.id,unit.businessUnitId));
 if(!cycle||!bu)throw new RewardError('The reward cycle or business unit changed.');
 const review={unitId:unit.id,revision:unit.revision,companyId:unit.companyId,businessUnitId:unit.businessUnitId,name:bu.name,cycleName:cycle.name,year:cycle.year,kind:unit.kind,effectiveFrom:unit.policy.effectiveFrom,
  batch:batch??null,hiddenCount:entries.length-visible.length,
  rows:visible.map(row=>({entryId:row.id,employmentId:row.source.employmentId,employeeCode:row.source.employeeCode,name:row.source.name,currency:row.source.currency,
   basicCents:row.source.basicCents,newBasicCents:row.newBasicCents,promotionGrade:row.recommendation.promotionGrade,
   bonusCents:row.bonusCents,lumpCents:row.lumpCents})),
  scope:'whole_approved_unit_including_restricted_records' as const,consequence:'salary_grade_and_draft_payroll_inputs_not_processed_or_paid' as const};
 const versions=await tx.execute(sql`select
  (select jsonb_agg(jsonb_build_array(u.id,u.xmin::text) order by u.id) from public.reward_unit u where u.id=${unit.id}::uuid or u.id=${unit.parentUnitId}::uuid or u.parent_unit_id=${unit.parentUnitId}::uuid) as units,
  (select jsonb_agg(jsonb_build_array(e.id,e.xmin::text) order by e.id) from public.reward_entry e where e.unit_id=${unit.id}::uuid) as entries,
  (select jsonb_agg(jsonb_build_array(e.id,e.xmin::text) order by e.id) from public.employment e where e.id=any(${rewardUuidArray(result.rows.map(row=>row.source.employmentId))})) as employments,
  (select jsonb_agg(jsonb_build_array(c.id,c.xmin::text) order by c.id) from public.compensation c where c.id=any(${rewardUuidArray(sourceRows.map(row=>row.compensationId))})) as compensations,
  (select jsonb_agg(jsonb_build_array(g.id,g.xmin::text) order by g.id) from public.job_grade g) as grades,
  (select b.xmin::text from public.payroll_batch b where b.id=${p.batchId}::uuid) as batch,
  (select jsonb_agg(jsonb_build_array(i.id,i.xmin::text) order by i.id) from public.payroll_input i where i.batch_id=${p.batchId}::uuid and i.employment_id=any(${rewardUuidArray(result.rows.map(row=>row.source.employmentId))})) as inputs`);
 const available=await funding(tx,unit.id);
 const reviewedDigest=createHash('sha256').update(JSON.stringify(['reviewed-rewards-post:v1',{tenantId:ctx.tenantId,userId:ctx.userId,personId:ctx.personId??null},p,unit,entries,result,sourceRows,versions,available,review])).digest('hex');
 return{ctx,p,prepared,review,reviewedDigest};
}
export async function prepareReviewedRewardPostTx(tx:Tx,ctx:SessionContext,p:ReviewedRewardPostSelection){const prepared=await reviewedRewardPostPreflightTx(tx,ctx,p);return{review:prepared.review,reviewedDigest:prepared.reviewedDigest};}
export async function postReviewedRewardUnitTx(tx:Tx,ctx:SessionContext,p:ReviewedRewardPostSelection,reviewedDigest:string){
 const prepared=await reviewedRewardPostPreflightTx(tx,ctx,p);if(prepared.reviewedDigest!==reviewedDigest)throw new RewardError('The approved posting source changed.');
 const effect=await postRewardEffectTx(tx,prepared.ctx,prepared.p.unitId,prepared.p.revision,prepared.p.batchId??undefined,prepared.prepared,true);
 if(!effect.postedEventId)throw new RewardError('The native posting event is unavailable.');
 const receipt=await readReviewedRewardPostReferenceTx(tx,prepared.ctx,{unitId:prepared.p.unitId,postedEventId:effect.postedEventId});
 if(!receipt)throw new RewardError('The canonical posting reference is unavailable.');return receipt;
}
/** Exact original-actor native unit posting plus CURRENT root metadata. No old salary text, hidden
 * employee/input IDs, payslip/payment claim, or automatic second posting on a completed retry. */
export async function readReviewedRewardPostReferenceTx(tx:Tx,supplied:SessionContext,reference:{unitId:string;postedEventId:string}){
 const p={...reference},{ctx}=await lockReviewedRewardPostSourceTx(tx,supplied,p.unitId);
 const [row]=await tx.execute<{unitId:string;postedEventId:string;currentStatus:typeof rewardUnit.$inferSelect['status'];currentRevision:number;postedRevision:number;postedBatchId:string|null}>(sql`select u.id as "unitId",d.id as "postedEventId",u.status as "currentStatus",u.revision as "currentRevision",(d.payload->>'revision')::integer as "postedRevision",u.posted_batch_id as "postedBatchId"
  from public.reward_unit u join public.domain_event d on d.tenant_id=u.tenant_id and d.aggregate_id=u.id
  where u.id=${p.unitId}::uuid and u.tenant_id=${ctx.tenantId}::uuid and u.deleted_at is null and d.id=${p.postedEventId}::uuid
   and d.aggregate_type='reward-unit' and d.event_type='reward-unit.posted' and d.actor_type='user' and d.actor_id=${ctx.userId}::uuid
   and (d.payload->>'batchId')::uuid is not distinct from u.posted_batch_id`);
 return row??null;
}

export async function createOffcycleReview(ctx: SessionContext, parentId: string, raw: { kind: 'adhoc' | 'midyear'; entryIds: string[]; effectiveFrom: string; exceptionReason: string }) {
  idSchema.parse(parentId);
  const p = z.object({ kind: z.enum(['adhoc', 'midyear']), entryIds: z.array(idSchema).min(1).max(10000), effectiveFrom: isoDateSchema, exceptionReason: z.string().trim().max(4000) }).parse(raw);
  if (p.kind === 'adhoc' && p.entryIds.length !== 1) throw new RewardError('Select exactly one employee for an ad-hoc request.');
  if (new Set(p.entryIds).size !== p.entryIds.length) throw new RewardError('Select each employee only once.');
  if (p.exceptionReason && (p.kind !== 'adhoc' || p.exceptionReason.length < 30)) throw new RewardError('A budget exception is available only for an ad-hoc request and needs a reason of at least 30 characters.');
  return withRewardsTenant(ctx, tx => createOffcycleReviewTx(tx, ctx, parentId, p));
}
/** Supplied-transaction seam for createOffcycleReview (606b13aa: the Off-Cycle sheet creates and fills in one transaction). */
async function createOffcycleReviewTx(tx: Tx, ctx: SessionContext, parentId: string, p: { kind: 'adhoc' | 'midyear'; entryIds: string[]; effectiveFrom: string; exceptionReason: string }) {
  {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    const { unit: parent, roles, entries } = await load(tx, parentId, true);await assertRewardCapabilityTx(tx,parentId,'offcycle.raise');
    if (parent.kind !== 'annual' || parent.status !== 'posted') throw new RewardError('Use a posted annual review as the funding source.');
    // Board b945f0cc: off-cycle requests are switched on once Group Rewards opens the off-cycle year.
    if (!await offcycleYearTx(tx, parent.cycleId)) throw new RewardError('Group Rewards has not opened the off-cycle year for this cycle.');
    if (!roles.some(r => ['bu', 'bg', 'gr'].includes(r))) throw new RewardError('BU, BG or Group Rewards access is required.');
    if (p.effectiveFrom <= parent.policy.effectiveFrom) throw new RewardError('The off-cycle effective date must follow the annual award.');
    const selected = p.entryIds.map(id => entries.find(e => e.id === id));
    if (selected.some(e => !e || !visibleEntry(e, roles, ctx.personId))) throw new RewardError('The request contains an unavailable employee.');
    const chosen = selected as typeof entries;
    const bgOrigin = !roles.includes('bu') && !roles.includes('gr') && roles.includes('bg');
    if (bgOrigin && (p.kind !== 'adhoc' || chosen.some(e => e.facts.confidentiality !== 'bg'))) throw new RewardError('BG may originate an ad-hoc request for a BG direct report.');
    const id = randomUUID();
    const [unit] = await tx.insert(rewardUnit).values({ id, tenantId: ctx.tenantId, createdBy: ctx.userId!, cycleId: parent.cycleId, companyId: parent.companyId, businessUnitId: parent.businessUnitId,
      kind: p.kind, parentUnitId: parent.id, offcycle: { exceptionReason: p.exceptionReason, bgOrigin },
      policy: { ...parent.policy, effectiveFrom: p.effectiveFrom }, snapshotDate: todayInKualaLumpur(),
    }).returning();
    const members = await tx.select({ userId: rewardMember.userId, role: rewardMember.role,validFrom:rewardMember.validFrom,validTo:rewardMember.validTo,coversUserId:rewardMember.coversUserId,restoredReason:rewardMember.restoredReason,restoredFingerprint:rewardMember.restoredFingerprint }).from(rewardMember).where(and(eq(rewardMember.unitId,parentId),sql`app.reward_member_eligible(${rewardMember.id})`));
    for (const m of members) await tx.insert(rewardMember).values({ tenantId: ctx.tenantId, unitId: id,...m });
    for (const e of chosen) {
      const [record] = await tx.execute<{ source: Partial<RewardSource> | null }>(sql`select app.reward_current_source(${parentId}::uuid, ${e.employmentId}::uuid) as source`);
      if (!record.source) throw new RewardError('An employee has left this company or has no current salary.');
      const source = { ...e.source, ...record.source };
      if (source.lastPayChange && p.effectiveFrom <= source.lastPayChange) throw new RewardError('The effective date must follow the current salary record.');
      await tx.insert(rewardEntry).values({ tenantId: ctx.tenantId, unitId: id, employmentId: e.employmentId, source, facts: e.facts, recommendation: emptyRecommendation() });
    }
    await stamp(tx, ctx, id, 'created', { parentId, kind: unit.kind, employeeCount: chosen.length });
    return id;
  }
}
/* ------------------------------------------------------------------------------------------------------------------
 * Board 606b13aa (Reward Desk v42 Off-Cycle; docs/adr/2026-11-30-reward-desk-offcycle-analytics-budget.md): one sheet
 * raises a request. The service resolves the person's closed year-end review itself (no review chooser), appends a
 * mid-year recommendation to the company's one set, keeps each recommendation's own effective date and stores only the
 * requester's role change summary. Every check of createOffcycleReview still applies.
 * ------------------------------------------------------------------------------------------------------------------ */
const offcycleRequestFields = {
  type: z.enum(['increment', 'promotion']), reasonCategory: z.enum(offcycleReasonCategories), increaseBp: z.number().int().min(0).max(10000),
  promotionGrade: z.string().trim().max(30).nullable(), effectiveFrom: isoDateSchema, justification: z.string().trim().max(4000),
  roleChange: roleChangeSchema.nullable(),
};
export const offcycleRequestInputSchema = z.object(offcycleRequestFields).strict();
export const offcycleNewRequestSchema = z.object({ ...offcycleRequestFields, companyId: idSchema, kind: z.enum(['adhoc', 'midyear']), employmentId: idSchema, exceptionReason: z.string().trim().max(4000) }).strict();
export type OffcycleRequestInput = z.input<typeof offcycleRequestInputSchema>;
export type OffcycleNewRequestInput = z.input<typeof offcycleNewRequestSchema>;
/** The stored recommendation of a sheet request: an increment is a merit percentage with its reason category; a
 * promotion is the new grade with its increase and the role change summary. */
export function offcycleRecommendation(input: z.output<typeof offcycleRequestInputSchema>): Recommendation {
  const base = emptyRecommendation();
  return input.type === 'promotion'
    ? { ...base, promotionGrade: input.promotionGrade, promotionBp: input.increaseBp, reason: input.justification, effectiveFrom: input.effectiveFrom, ...(input.roleChange ? { roleChange: input.roleChange } : {}) }
    : { ...base, meritBp: input.increaseBp, reason: input.justification, reasonCategory: input.reasonCategory, effectiveFrom: input.effectiveFrom };
}
function assertOffcycleRequestShape(input: z.output<typeof offcycleRequestInputSchema>) {
  if (input.type === 'promotion' && !input.promotionGrade) throw new RewardError('Choose the new job grade.');
  if (input.type === 'increment' && input.promotionGrade) throw new RewardError('An increment keeps the current job grade.');
}
/** The person's posted annual review of the latest open off-cycle year for the company. */
async function offcycleFundingParentTx(tx: Tx, companyId: string, employmentId: string) {
  const [row] = await tx.execute<{ unitId: string; entryId: string; cycleId: string }>(sql`select u.id::text as "unitId",e.id::text as "entryId",u.cycle_id::text as "cycleId"
   from reward_unit u join reward_offcycle_year o on o.cycle_id=u.cycle_id and o.tenant_id=u.tenant_id
   join reward_cycle y on y.id=u.cycle_id and y.tenant_id=u.tenant_id
   join reward_entry e on e.unit_id=u.id and e.tenant_id=u.tenant_id and e.employment_id=${employmentId}::uuid
   where u.tenant_id=app.current_tenant_id() and u.company_id=${companyId}::uuid and u.kind='annual' and u.status='posted' and u.deleted_at is null
   order by y.year desc,o.opened_at desc,u.id limit 1`);
  if (!row) throw new RewardError('Choose a person from the company’s closed year-end review.');
  return row;
}
/** Adds one person to the company's mid-year set of the cycle, creating the set on the first recommendation. The
 * company's posted annual reviews are locked first (the order app.reward_offcycle_company_funding uses), so two adds
 * serialize; migration 7990 refuses a second open set as a backstop. */
async function addToMidyearSetTx(tx: Tx, ctx: SessionContext, parent: { unitId: string; entryId: string; cycleId: string }, companyId: string, effectiveFrom: string) {
  await tx.execute(sql`select 1 from reward_unit p where p.tenant_id=app.current_tenant_id() and p.cycle_id=${parent.cycleId}::uuid and p.company_id=${companyId}::uuid
   and p.kind='annual' and p.status='posted' and p.deleted_at is null order by p.id for update`);
  const [open] = await tx.execute<{ id: string; status: string }>(sql`select id::text as id,status from reward_unit where tenant_id=app.current_tenant_id() and cycle_id=${parent.cycleId}::uuid
   and company_id=${companyId}::uuid and kind='midyear' and deleted_at is null and status not in ('withdrawn','rejected') order by created_at desc,id desc limit 1`);
  if (!open) {
    const unitId = await createOffcycleReviewTx(tx, ctx, parent.unitId, { kind: 'midyear', entryIds: [parent.entryId], effectiveFrom, exceptionReason: '' });
    const [entry] = await tx.select({ id: rewardEntry.id }).from(rewardEntry).where(eq(rewardEntry.unitId, unitId));
    await stamp(tx, ctx, unitId, 'recommendation-added', { entryId: entry.id, fundingUnitId: parent.unitId });
    return { unitId, entryId: entry.id };
  }
  if (open.status !== 'draft') throw new RewardError('The company’s mid-year set is already with the next approver.');
  const { unit: set, roles } = await load(tx, open.id, true);
  await assertRewardCapabilityTx(tx, open.id, 'offcycle.raise');
  if (!roles.some(r => r === 'bu' || r === 'gr')) throw new RewardError('The Company CEO or Group Rewards adds recommendations to a mid-year set.');
  const { unit: annual, roles: annualRoles, entries } = await load(tx, parent.unitId);
  await assertRewardCapabilityTx(tx, parent.unitId, 'offcycle.raise');
  const chosen = entries.find(e => e.id === parent.entryId);
  if (!chosen || !visibleEntry(chosen, annualRoles, ctx.personId)) throw new RewardError('The request contains an unavailable employee.');
  if (effectiveFrom <= annual.policy.effectiveFrom) throw new RewardError('The off-cycle effective date must follow the annual award.');
  const [present] = await tx.execute<{ present: boolean }>(sql`select exists(select 1 from reward_entry where unit_id=${set.id}::uuid and tenant_id=app.current_tenant_id() and employment_id=${chosen.employmentId}::uuid) as present`);
  if (present?.present) throw new RewardError('This person is already in the company’s mid-year set.');
  const [record] = await tx.execute<{ source: Partial<RewardSource> | null }>(sql`select app.reward_current_source(${parent.unitId}::uuid, ${chosen.employmentId}::uuid) as source`);
  if (!record?.source) throw new RewardError('An employee has left this company or has no current salary.');
  const source = { ...chosen.source, ...record.source, fundingUnitId: parent.unitId };
  if (source.lastPayChange && effectiveFrom <= source.lastPayChange) throw new RewardError('The effective date must follow the current salary record.');
  const [entry] = await tx.insert(rewardEntry).values({ tenantId: ctx.tenantId, unitId: set.id, employmentId: chosen.employmentId, source, facts: chosen.facts, recommendation: emptyRecommendation() }).returning({ id: rewardEntry.id });
  await touch(tx, set.id);
  await stamp(tx, ctx, set.id, 'recommendation-added', { entryId: entry.id, fundingUnitId: parent.unitId });
  return { unitId: set.id, entryId: entry.id };
}
/** Raise an ad hoc request (optionally submitting it at once) or add a mid-year recommendation, from the Off-Cycle sheet. */
export async function createOffcycleRequest(ctx: SessionContext, raw: unknown, submit = false): Promise<{ unitId: string; entryId: string; status: string }> {
  const p = offcycleNewRequestSchema.parse(raw);
  assertOffcycleRequestShape(p);
  if (p.kind === 'midyear' && p.exceptionReason) throw new RewardError('A budget exception is available only for an ad-hoc request and needs a reason of at least 30 characters.');
  if (p.kind === 'midyear' && submit) throw new RewardError('Mid-year recommendations go to the BU CEO with the company’s set.');
  const rec = recommendationSchema.parse(offcycleRecommendation(p));
  return withRewardsTenant(ctx, async tx => {
    const parent = await offcycleFundingParentTx(tx, p.companyId, p.employmentId);
    let target: { unitId: string; entryId: string };
    if (p.kind === 'adhoc') {
      const unitId = await createOffcycleReviewTx(tx, ctx, parent.unitId, { kind: 'adhoc', entryIds: [parent.entryId], effectiveFrom: p.effectiveFrom, exceptionReason: p.exceptionReason });
      const [entry] = await tx.select({ id: rewardEntry.id }).from(rewardEntry).where(eq(rewardEntry.unitId, unitId));
      target = { unitId, entryId: entry.id };
    } else target = await addToMidyearSetTx(tx, ctx, parent, p.companyId, p.effectiveFrom);
    await tx.update(rewardEntry).set({ recommendation: rec, updatedAt: new Date() }).where(and(eq(rewardEntry.id, target.entryId), eq(rewardEntry.unitId, target.unitId)));
    await touch(tx, target.unitId);
    await stamp(tx, ctx, target.unitId, 'recommendation-updated', { entryId: target.entryId, stage: 'draft', changes: Object.keys(rec).map(field => ({ field, before: null, after: rec[field as keyof typeof rec] ?? null })), reason: rec.reason || null });
    if (!submit) return { ...target, status: 'draft' };
    const [unit] = await tx.select({ revision: rewardUnit.revision }).from(rewardUnit).where(eq(rewardUnit.id, target.unitId));
    const status = await decideRewardUnitTx(tx, ctx, target.unitId, unit.revision, 'submit', p.justification);
    return { ...target, status };
  });
}
/** Edit a draft request or mid-year recommendation from the sheet. Dates follow the annual award and the current salary
 * record; every other rule is saveRewardEntry's. */
export async function updateOffcycleRequest(ctx: SessionContext, unitId: string, revision: number, entryId: string, raw: unknown) {
  idSchema.parse(unitId); idSchema.parse(entryId);
  const p = offcycleRequestInputSchema.parse(raw);
  assertOffcycleRequestShape(p);
  const [row] = await withRewardsTenant(ctx, tx => tx.execute<{ kind: string; annualFrom: string; lastPayChange: string | null }>(sql`select u.kind,a.policy->>'effectiveFrom' as "annualFrom",e.source->>'lastPayChange' as "lastPayChange"
   from reward_unit u join reward_entry e on e.unit_id=u.id and e.tenant_id=u.tenant_id and e.id=${entryId}::uuid
   join reward_unit a on a.id=coalesce((e.source->>'fundingUnitId')::uuid,u.parent_unit_id) and a.tenant_id=u.tenant_id
   where u.id=${unitId}::uuid and u.tenant_id=app.current_tenant_id() and exists(select 1 from app.reward_roles(u.id))`));
  if (!row || row.kind === 'annual') throw new RewardError('This reward record is not available to you.');
  if (p.effectiveFrom <= row.annualFrom) throw new RewardError('The off-cycle effective date must follow the annual award.');
  if (row.lastPayChange && p.effectiveFrom <= row.lastPayChange) throw new RewardError('The effective date must follow the current salary record.');
  return saveRewardEntry(ctx, unitId, revision, entryId, recommendationSchema.parse(offcycleRecommendation(p)));
}
/** v42 "Remove from set": a recommendation leaves a mid-year set that is still being prepared (app.reward_midyear_remove_entry). */
export async function removeOffcycleRecommendation(ctx: SessionContext, unitId: string, revision: number, entryId: string) {
  idSchema.parse(entryId);
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId, true); assertRevision(unit, revision);
    if (unit.kind !== 'midyear' || unit.status !== 'draft') throw new RewardError('Only a mid-year set being prepared can change.');
    await assertRewardCapabilityTx(tx, unitId, 'offcycle.raise');
    const entry = entries.find(e => e.id === entryId);
    if (!entry || !visibleEntry(entry, roles, ctx.personId)) throw new RewardError('This reward record is not available to you.');
    await tx.execute(sql`select app.reward_midyear_remove_entry(${unitId}::uuid,${entryId}::uuid)`);
    await touch(tx, unitId);
    await stamp(tx, ctx, unitId, 'recommendation-removed', { entryId, employmentId: entry.employmentId });
  });
}

/** Board f25224d0 (v42 bell): the due date of the step a unit is waiting at, from its company's reward calendar. */
const rewardStageDueSql = sql<string | null>`(select (case ${rewardUnit.status} when 'bg' then c.bg_due when 'gr' then c.gr_due when 'ctro' then c.ctro_due when 'ec' then c.ec_due
  when 'draft' then coalesce(c.returned_due, c.bu_due) end)::text from reward_calendar c where c.tenant_id=${rewardUnit.tenantId} and c.cycle_id=${rewardUnit.cycleId} and c.company_id=${rewardUnit.companyId})`;
const rewardCompanyNameSql = sql<string>`(select c.legal_name from company c where c.id=${rewardUnit.companyId} and c.tenant_id=${rewardUnit.tenantId})`;
export async function pendingRewardReviews(ctx: SessionContext, companyIds: string[]) {
  return withRewardsTenant(ctx, async tx => {
    if (!companyIds.length) return [];
    return tx.select({ id: rewardUnit.id, kind: rewardUnit.kind, status: rewardUnit.status, name: businessUnitDisplayName, cycle: rewardCycle.name,
      company: rewardCompanyNameSql, due: rewardStageDueSql })
      .from(rewardUnit).innerJoin(rewardCycle, eq(rewardCycle.id, rewardUnit.cycleId)).innerJoin(businessUnit, eq(businessUnit.id, rewardUnit.businessUnitId))
      .where(and(inArray(rewardUnit.companyId, companyIds), sql`${rewardUnit.status} in ('bg','gr','ctro','ec')`, sql`${rewardUnit.status} in (select app.reward_roles(${rewardUnit.id}))`))
      .orderBy(asc(rewardUnit.createdAt), asc(rewardUnit.id));
  });
}

export {
  rewardAccessSuspensionEventRecipients, rewardAccessSuspensionRecipients, rewardNotificationRecipients,
  rewardPoolNotificationRecipients, rewardUploadCheckerRecipients,
} from './notification-recipients';

/** Explicit Group Rewards import. Re-opens fact verification and invalidates approval digests. */
export async function importOnehrRewardResults(ctx: SessionContext, unitId: string, expected: number) {
  return withRewardsTenant(ctx, async tx => {
    const { unit, roles, entries } = await load(tx, unitId, true);
    assertRevision(unit, expected); assertUnlocked(unit);
    if (!roles.includes('gr') || unit.kind !== 'annual') throw new RewardError('Only Group Rewards may import annual assessment results.');
    const visible = entries.filter(entry => visibleEntry(entry, roles, ctx.personId));
    // One statement for every visible person's frozen result (SCALE rule 2), the same projection per employment.
    const results = await onehrRewardResultsTx(tx, visible.map(entry => entry.source.employmentId), unit.policy.year, unit.id);
    // 045cfc16: the allowed New grades come from the calculation (System Labels, Limit Controls, salary ranges).
    const allowed = new Map((await calculateUnit(tx, unit, entries)).rows.map(row => [row.id, row.allowedPromotionGrades]));
    let imported = 0;
    const preselected: { entryId: string; grade: string; currentGrade: string | null }[] = [];
    for (const entry of visible) {
      const onehr = results.get(entry.source.employmentId);
      if (!onehr) continue;
      // 045cfc16: a person nominated in calibration gets the confirmed grade pre-selected, marked "From calibration",
      // when it is allowed and no reviewer has chosen a grade or "No promotion". Written in the same update.
      const confirmed = rewardCalibrationPreselect(entry.recommendation, onehr, allowed.get(entry.id) ?? []);
      const recommendation = confirmed ? { ...entry.recommendation, promotionGrade: confirmed, promotionBp: null, promotionSource: 'calibration' as const } : entry.recommendation;
      if (confirmed) preselected.push({ entryId: entry.id, grade: confirmed, currentGrade: rewardNormalisedGrade(entry.source.grade ?? '') || null });
      await tx.update(rewardEntry).set({ source: {...entry.source, onehr, onehrFactImport:{resultId:onehr.id,digest:onehr.digest,importedAt:new Date().toISOString()}, performanceReviewId:onehr.reviewId, performanceRating:null}, facts:factsFromOnehr(onehr,entry.facts), recommendation, updatedAt:new Date() }).where(eq(rewardEntry.id,entry.id));
      imported++;
    }
    if (!imported) throw new RewardError('No finalized assessment results are available for this roster and reward year.');
    await touch(tx,unitId); await stamp(tx,ctx,unitId,'onehr-results-imported',{count:imported,preselected:preselected.length});
    // Every calibration pre-selection is in Activity as a recommendation change, all in one statement.
    if (preselected.length) await appendEvents(tx, preselected.map(p => ({ tenantId: ctx.tenantId, aggregateType: 'reward-unit', aggregateId: unitId, eventType: 'reward-unit.recommendation-updated', actor: actorOf(ctx),
      payload: { entryId: p.entryId, revision: unit.revision + 1, stage: unit.status, changes: [{ field: 'promotionGrade', before: null, after: p.grade }], currentGrade: p.currentGrade, reason: 'From talent calibration' } })));
    return { imported };
  });
}

const REWARD_TASK_APPROVAL_STAGES = ['bg', 'gr', 'ctro', 'ec'] as const;

/**
 * The native suspension observation (0681 app.reward_access_observe) is a separately committed WRITE before the task
 * presentation, and a failure still blocks it. It records only a member state not yet recorded; the read-only probe
 * (5081 app.reward_access_observation_due) answers exactly that for the current login, so the write runs whenever it
 * has something to record and is skipped only when it would record nothing. The probe reads inside the caller's
 * snapshot (one shared statement on Home) instead of a write transaction on every read.
 */
async function observeRewardAccessWhenDue(ctx: SessionContext) {
  const [probe] = await withRewardsTenant(ctx, tx => tx.execute<{ due: boolean | null }>(sql`select app.reward_access_observation_due(NULL::uuid) as due`));
  if (probe?.due !== false) await withRewardsTenant(ctx, tx => tx.execute(sql`select app.reward_access_observe(NULL::uuid)`));
}

/**
 * Rewards work awaiting the viewer, projected into the shared task list (WP-A1; core/approvals-inbox.ts
 * PACK_TASK_SOURCES). Two owners decide the rows; this function only supplies what the shared list needs:
 *
 *   - `pendingRewardReviews` — the queue /approvals already renders as its Rewards card: a unit at an
 *     approval stage (bg, gr, ctro, ec) that `app.reward_roles` says is THIS viewer's stage. A BU or PBP
 *     member therefore sees nothing while the unit sits at BG; the BG member sees it.
 *   - `returnedRewardUnits` — a draft whose latest decision is a return, for the viewer holding the seat it
 *     was returned to (BU CEO, or BG CEO for a BG-originated off-cycle request). Its reason and actor are
 *     NOT projected.
 *
 * The first read is the cheap exit and the unscoped company source: the units the viewer can read at all
 * (RLS) that sit at an approval stage or are drafts whose latest decision is a return. A viewer with none
 * (almost everyone, on almost every page) costs one query. `pendingRewardReviews` takes company ids and
 * answers [] for none, but Home and My tasks ask without a company selection, so the companies come from
 * that read — a superset of the queue, which still decides every row.
 *
 * Payload: id, kind, subject name, owner timestamp and link. No pay, budget, band, recommendation, return
 * reason or actor.
 */
export async function pendingRewardTasks(ctx: SessionContext, scopeIds: string[] | undefined): Promise<PackTaskItem[]> {
  await observeRewardAccessWhenDue(ctx);
  const readable = await withRewardsTenant(ctx, (tx) => tx
    .select({ id: rewardUnit.id, companyId: rewardUnit.companyId, status: rewardUnit.status, createdAt: rewardUnit.createdAt })
    .from(rewardUnit)
    .where(rewardTaskUnitWhere()));
  if (!readable.length) return [];
  const atApproval = readable.filter((u) => u.status !== 'draft');
  const companyIds = scopeIds ?? [...new Set(atApproval.map((u) => u.companyId))];
  const [queue, returned] = await settleReadGroup([
    ()=>atApproval.length ? pendingRewardReviews(ctx, companyIds) : Promise.resolve([]),
    ()=>atApproval.length < readable.length ? returnedRewardUnits(ctx, scopeIds) : Promise.resolve([]),
  ]);
  return combineRewardTasks(readable, queue, returned);
}

type RewardTaskUnit = { id: string; companyId: string; status: string; createdAt: Date };
type RewardTaskRow = { id: string; name: string; cycle: string; company?: string | null; due?: string | null };
function combineRewardTasks(readable: readonly RewardTaskUnit[], queue: readonly RewardTaskRow[],
  returned: readonly (RewardTaskRow & { returnedAt: string })[]): PackTaskItem[] {
  const atApproval = readable.filter((u) => u.status !== 'draft');
  const createdAt = new Map(atApproval.map((u) => [u.id, u.createdAt]));
  // A unit that entered the queue between the two reads has no owner time here; it is left to the next
  // read rather than given a guessed age (lib/assigned-work.ts: never a guessed task age).
  const approvals: PackTaskItem[] = queue.flatMap((r) => {
    const at = createdAt.get(r.id);
    return at ? [{ id: r.id, kind: 'rewardReview' as const, subjectName: `${r.cycle} · ${r.name}`, createdAt: at.toISOString(), linkPath: `/rewards/${r.id}?view=approvals`,
      ...(r.company ? { reward: { company: r.company, due: r.due ?? null, returned: false } } : {}) }] : [];
  });
  // A unit is a draft or at an approval stage, never both; the reads are separate, so a unit that moved
  // between them is listed once (its approval-stage row wins).
  const listed = new Set(approvals.map((t) => t.id));
  const back: PackTaskItem[] = returned.filter((r) => !listed.has(r.id)).map((r) => ({
    id: r.id, kind: 'rewardReview' as const, subjectName: `${r.cycle} · ${r.name}`, createdAt: r.returnedAt, linkPath: `/rewards/${r.id}`,
    ...(r.company ? { reward: { company: r.company, due: r.due ?? null, returned: true } } : {}),
  }));
  return [...approvals, ...back];
}

function rewardTaskUnitWhere() {
  return and(isNull(rewardUnit.deletedAt), or(
    inArray(rewardUnit.status, [...REWARD_TASK_APPROVAL_STAGES]),
    and(eq(rewardUnit.status, 'draft'), sql`${latestDecisionActionSql}='return'`),
  ));
}
/** pendingRewardTasks(ctx, scopeIds) in the one-statement Home task read (core/account-task-bundle.ts), in the caller's
 * session: the owner's observation probe, and when nothing is due (the owner then writes nothing) its readable units,
 * pendingRewardReviews' queue under the owner's company list (the scope, or the companies of the readable units at an
 * approval stage) and returnedRewardUnits' drafts with each one's latest decision, each read only where the owner reads
 * it and with the owner's predicates and order. The owner's TypeScript combines them (combineRewardTasks). With an
 * observation due the owner runs itself, its write first (decision 4). */
export function pendingRewardTasksBundleSql(scopeIds?: readonly string[]) {
  const scope = scopeIds === undefined ? null : sql`array[${sql.join(scopeIds.map((id) => sql`${id}::uuid`), sql`, `)}]::uuid[]`;
  const queueCompanies = scope ?? sql`array(select queue_unit.company_id from ${rewardUnit} queue_unit where queue_unit.id=any(reward_readable.approval_ids))`;
  const queue = sql`(select coalesce(jsonb_agg(jsonb_build_object('id',${rewardUnit.id},'name',${businessUnitDisplayName},'cycle',${rewardCycle.name},'company',${rewardCompanyNameSql},'due',${rewardStageDueSql}) order by ${rewardUnit.createdAt},${rewardUnit.id}),'[]'::jsonb)
    from ${rewardUnit} inner join ${rewardCycle} on ${eq(rewardCycle.id, rewardUnit.cycleId)} inner join ${businessUnit} on ${eq(businessUnit.id, rewardUnit.businessUnitId)}
    where ${rewardUnit.companyId}=any(${queueCompanies}) and ${rewardUnit.status} in ('bg','gr','ctro','ec') and ${rewardUnit.status} in (select app.reward_roles(${rewardUnit.id})))`;
  const returned = sql`(select coalesce(jsonb_agg(jsonb_build_object('id',${rewardUnit.id},'name',${businessUnitDisplayName},'cycle',${rewardCycle.name},'company',${rewardCompanyNameSql},'due',${rewardStageDueSql},'toSeat',${returnedSeatSql},
      'latest',(select jsonb_build_object('action',${rewardDecision.action},'fromStage',${rewardDecision.fromStage},'toStage',${rewardDecision.toStage},'reason',${rewardDecision.reason},
        'actorId',${rewardDecision.actorId},'createdAt',${rewardDecision.createdAt}) from ${rewardDecision} where ${eq(rewardDecision.unitId, rewardUnit.id)}
       order by ${rewardDecision.createdAt} desc,${rewardDecision.id} desc limit 1)) order by ${rewardUnit.updatedAt},${rewardUnit.id}),'[]'::jsonb)
    from ${rewardUnit} inner join ${rewardCycle} on ${eq(rewardCycle.id, rewardUnit.cycleId)} inner join ${businessUnit} on ${eq(businessUnit.id, rewardUnit.businessUnitId)}
    where ${isNull(rewardUnit.deletedAt)} and ${rewardUnit.status}='draft' ${scope ? sql`and ${rewardUnit.companyId}=any(${scope})` : sql``}
     and ${latestDecisionActionSql}='return'
     and (case when ${rewardUnit.offcycle}->>'bgOrigin'='true' or coalesce(${rewardUnit.offcycle}->>'exceptionReason','')<>'' then 'bg' else 'bu' end) in (select app.reward_roles(${rewardUnit.id})))`;
  return sql`(select jsonb_build_object('due',reward_probe.due,'readable',reward_readable.units,
    'queue',case when reward_probe.due is distinct from false or cardinality(reward_readable.approval_ids)=0 then null else ${queue} end,
    'returned',case when reward_probe.due is distinct from false or not reward_readable.drafts then null else ${returned} end)
   from (select app.reward_access_observation_due(NULL::uuid) as due) reward_probe
   cross join lateral (select case when reward_probe.due is distinct from false then null else coalesce(jsonb_agg(jsonb_build_object('id',${rewardUnit.id},'companyId',${rewardUnit.companyId},
      'status',${rewardUnit.status},'createdAt',${rewardUnit.createdAt})),'[]'::jsonb) end as units,
     coalesce(array_agg(${rewardUnit.id}) filter(where ${rewardUnit.status}<>'draft'),'{}'::uuid[]) as approval_ids,
     coalesce(bool_or(${rewardUnit.status}='draft'),false) as drafts
    from ${rewardUnit} where reward_probe.due is false and ${rewardTaskUnitWhere()}) reward_readable)`;
}
type BundleRewardUnit = { id: string; companyId: string; status: string; createdAt: string };
type BundleReturnedUnit = { id: string; name: string; cycle: string; company?: string | null; due?: string | null; toSeat: string | null; latest: { action: string; fromStage: string; toStage: string; reason: string; actorId: string; createdAt: string } | null };
export function pendingRewardTasksFromBundle(value: unknown): PackTaskItem[] | null {
  const section = value as { due: boolean | null; readable: BundleRewardUnit[] | null; queue: RewardTaskRow[] | null; returned: BundleReturnedUnit[] | null };
  if (section.due !== false || !section.readable) return null;
  const readable = section.readable.map((u) => ({ id: u.id, companyId: u.companyId, status: u.status, createdAt: new Date(u.createdAt) }));
  if (!readable.length) return [];
  // returnedRewardUnits' own projection of each draft's latest decision.
  const returned = (section.returned ?? []).flatMap((row) => {
    const state = returnedState('draft', row.latest, row.toSeat === 'bg');
    return state ? [{ id: row.id, name: row.name, cycle: row.cycle, company: row.company, due: row.due, returnedAt: state.at }] : [];
  });
  return combineRewardTasks(readable, section.queue ?? [], returned);
}

// ── Reward calendar (migration 0646) ────────────────────────────────────────────────────────────────────

type CalendarRow = typeof rewardCalendar.$inferSelect;
const calendarValues = (r: CalendarRow): RewardCalendarValues => ({
  due: { bu: r.buDue, returned: r.returnedDue, bg: r.bgDue, gr: r.grDue, ctro: r.ctroDue, ec: r.ecDue, payroll: r.payrollDue },
  caseDue: r.caseDue,
  offcycleDays: { bg: r.offcycleBgDays, gr: r.offcycleGrDays, ctro: r.offcycleCtroDays, ec: r.offcycleEcDays, returned: r.offcycleReturnedDays },
});
/** The calendar for a (cycle, company), read through reward_calendar RLS; null when none is set or readable. */
async function calendarTx(tx: Tx, cycleId: string, companyId: string): Promise<RewardCalendarValues | null> {
  const [row] = await tx.select().from(rewardCalendar).where(and(eq(rewardCalendar.cycleId, cycleId), eq(rewardCalendar.companyId, companyId)));
  return row ? calendarValues(row) : null;
}
async function calendarUnit(tx: Tx, unitId: string) {
  idSchema.parse(unitId);
  const [unit] = await tx.select({ id: rewardUnit.id, cycleId: rewardUnit.cycleId, companyId: rewardUnit.companyId, deletedAt: rewardUnit.deletedAt }).from(rewardUnit).where(eq(rewardUnit.id, unitId));
  if (!unit || unit.deletedAt) throw new RewardError('Reward unit not found or access has been removed.');
  const [access] = await tx.execute<{ read: boolean; write: boolean }>(sql`select app.reward_calendar_access(${unit.cycleId}::uuid, ${unit.companyId}::uuid, false) as read, app.reward_calendar_access(${unit.cycleId}::uuid, ${unit.companyId}::uuid, true) as write`);
  if (!access?.read) throw new RewardError('Ask an administrator to assign your Reward Desk role for this unit.');
  return { unit, canEdit: !!access.write };
}

/** The reward calendar of the review's cycle in the review's company. Dates only; no pay. */
export async function getRewardCalendar(ctx: SessionContext, unitId: string) {
  return withRewardsTenant(ctx, async tx => {
    const { unit, canEdit } = await calendarUnit(tx, unitId);
    const [row] = await tx.select().from(rewardCalendar).where(and(eq(rewardCalendar.cycleId, unit.cycleId), eq(rewardCalendar.companyId, unit.companyId)));
    return { cycleId: unit.cycleId, companyId: unit.companyId, revision: row?.revision ?? 0, values: row ? calendarValues(row) : emptyRewardCalendar(), canEdit };
  });
}

/**
 * Save the calendar for the review's (cycle, company). Writers: a company HR administrator or the Group
 * Rewards seat (enforced again by reward_calendar RLS). `revision` is what the editor opened: 0 for a calendar
 * not yet created. A stale form is refused rather than overwriting another person's dates.
 */
export async function saveRewardCalendar(ctx: SessionContext, unitId: string, revision: number, raw: unknown) {
  return withRewardsTenant(ctx, async tx => (await saveRewardCalendarTx(tx, ctx, unitId, revision, raw)).revision);
}

/** Same native owner, composed with Assistant custody in its supplied transaction. */
export async function saveRewardCalendarTx(tx: Tx, ctx: SessionContext, unitId: string, revision: number, raw: unknown) {
  assertModuleGate(ctx, 'rewards');
  const values = rewardCalendarSchema.parse(raw);
  z.number().int().nonnegative().parse(revision);
  const { unit, canEdit } = await calendarUnit(tx, unitId);
  if (!canEdit) throw new RewardError('The reward calendar is maintained by Group Rewards or a company HR administrator.');
  const [existing] = await tx.select().from(rewardCalendar).where(and(eq(rewardCalendar.cycleId, unit.cycleId), eq(rewardCalendar.companyId, unit.companyId))).for('update');
  if ((existing?.revision ?? 0) !== revision) throw new RewardError('The reward calendar changed in another session. Reload before saving.');
  const columns = {
    buDue: values.due.bu, returnedDue: values.due.returned, bgDue: values.due.bg, grDue: values.due.gr, ctroDue: values.due.ctro, ecDue: values.due.ec, payrollDue: values.due.payroll,
    caseDue: values.caseDue,
    offcycleBgDays: values.offcycleDays.bg, offcycleGrDays: values.offcycleDays.gr, offcycleCtroDays: values.offcycleDays.ctro, offcycleEcDays: values.offcycleDays.ec, offcycleReturnedDays: values.offcycleDays.returned,
    updatedBy: ctx.userId!, updatedAt: new Date(),
  };
  const [saved] = existing
    ? await tx.update(rewardCalendar).set({ ...columns, revision: existing.revision + 1 }).where(eq(rewardCalendar.id, existing.id)).returning({ id: rewardCalendar.id, revision: rewardCalendar.revision })
    : await tx.insert(rewardCalendar).values({ tenantId: ctx.tenantId, cycleId: unit.cycleId, companyId: unit.companyId, ...columns }).returning({ id: rewardCalendar.id, revision: rewardCalendar.revision });
  const eventId = randomUUID();
  const [proof] = await tx.execute<{ hash: string }>(sql`select encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex') as hash from reward_calendar c where c.id=${saved.id}::uuid`);
  // Deadlines stay editable after launch (62e743ed): the audit carries the dates before and after.
  await appendEvent(tx, { id: eventId, tenantId: ctx.tenantId, aggregateType: 'reward-calendar', aggregateId: saved.id, eventType: 'reward-calendar.updated', actor: actorOf(ctx), payload: { cycleId: unit.cycleId, companyId: unit.companyId, revision: saved.revision, values, before: existing ? calendarValues(existing) : null, after: values, calendarRowHash: proof.hash } });
  return { calendarId: saved.id, cycleId: unit.cycleId, companyId: unit.companyId, revision: saved.revision, eventId };
}

// ── Approvals board (P1 WP-G) ────────────────────────────────────────────────────────────────────────────

const BOARD_STAGES = ['draft', 'bg', 'gr', 'ctro', 'ec', 'approved'] as const;
type ReviewProjection = Awaited<ReturnType<typeof reviewProjectionTx>>;
export type RewardBoardAction = 'submit' | 'approve' | 'post';
export type RewardBoardRow = {
  id: string; kind: 'annual' | 'adhoc' | 'midyear'; name: string; cycle: string; companyId: string; company: string;
  cycleId?: string; businessUnitId?: string;
  status: typeof BOARD_STAGES[number]; revision: number; returnedTo: 'bu' | 'bg' | null;
  seat: RewardRole | null; step: { step: number; steps: number } | null;
  /** Every step of the route with its state (rewardRouteProgress); null once the review has left the route. */
  progress: RewardRouteStep[] | null;
  /** Where a decision at the current step sends the review (rewardNextSeat); null at payroll or off the route. */
  nextSeat: RewardRole | null;
  due: string | null; daysUntilDue: number | null;
  /** The calendar's payroll date for this review (annual only), shown on the Matrix view's payroll column. */
  payrollDue: string | null;
  waiting: boolean; action: RewardBoardAction | null; canReturn: boolean;
  /** Waiting on the viewer, no blocking check and nothing that needs a written reason: the decision needs no note. */
  ready: boolean;
  /** Visible people only. Money is null ("—") when the viewer can see no record of the review. */
  people: number;
  salary: { increaseCents: number; poolCents: number; poolShareBp: number | null; overLimit: boolean } | null;
  bonus: { totalCents: number; budgetCents: number; budgetShareBp: number | null; overLimit: boolean } | null;
  exceptions: number; blocking: number;batchAllowed?:boolean;
};

/**
 * A summary of the canonical financial projection: `rows` and `flags` already enforce THIS viewer's
 * visibility and hidden-record blocks. Money is summed only from visible pooled plans (standard/JG H);
 * the Executive plan consumes no pool. The full board adds detail metadata separately.
 */
type BoardSummaryInput = Pick<ReviewProjection, 'flags' | 'budgets' | 'roles' | 'route' | 'canEdit' | 'posting' | 'uploaded' | 'capabilities'> & {
  rows: readonly Omit<ReviewProjection['rows'][number], 'crBeforeBp' | 'crAfterBp' | 'rangeBefore' | 'rangeAfter' | 'totalIncreaseBp' | 'restrictedReadOnly'>[];
  unit: Pick<ReviewProjection['unit'], 'kind' | 'status'>;
};
/** Shared summary arithmetic and stage authority: never a second implementation of review truth. */
function boardSummary(v: BoardSummaryInput): Pick<RewardBoardRow, 'waiting' | 'action' | 'canReturn' | 'ready' | 'people' | 'salary' | 'bonus' | 'exceptions' | 'blocking' | 'batchAllowed'> {
  const { unit } = v;
  const seat = rewardStageSeat(unit.status, v.route);
  const waiting = seat === 'payroll' ? v.posting === 'allowed' : v.capabilities?.reviewDecide !== false && !!seat && v.roles.includes(seat) && (unit.status !== 'draft' || v.canEdit);
  const action: RewardBoardAction | null = !waiting ? null : unit.status === 'draft' ? 'submit' : unit.status === 'approved' ? 'post' : 'approve';
  const blocking = v.flags.filter(f => f.severity === 'block').length, exceptions = v.flags.filter(f => f.severity === 'exception').length;
  const needsReason = v.flags.some(f => f.severity === 'exception' || f.severity === 'warning');
  // An off-cycle promotion needs the approver's explicit role-summary acknowledgement on the review page.
  const needsAcknowledgement = unit.kind !== 'annual' && v.rows.some(r => r.recommendation.promotionGrade);
  const pooled = v.uploaded?v.rows:v.rows.filter(r => r.plan === 'standard' || r.plan === 'h');
  const plans = ['standard', 'h'] as const;
  const seen = v.rows.length > 0;
  const usedBy = (plan: 'standard' | 'h') => { const g = pooled.filter(r => r.plan === plan); return [g.reduce((n, r) => n + r.meritCents, 0), g.reduce((n, r) => n + r.promotionCents, 0), g.reduce((n, r) => n + r.specialCents, 0)]; };
  const increaseCents = pooled.reduce((n, r) => n + r.newBasicCents - r.source.basicCents, 0);
  const poolCents = plans.reduce((n, p) => n + v.budgets[p].pools.reduce((a, b) => a + b, 0), 0);
  const salaryOver = plans.some(p => usedBy(p).some((used, i) => used > v.budgets[p].pools[i]));
  const annual = unit.kind === 'annual';
  const bonusOf = (plan: 'standard' | 'h') => pooled.filter(r => r.plan === plan).reduce((n, r) => n + r.bonusCents + r.lumpCents, 0);
  const totalCents = v.uploaded?pooled.reduce((sum,row)=>sum+row.bonusCents+row.lumpCents,0):plans.reduce((n, p) => n + bonusOf(p), 0), budgetCents = plans.reduce((n, p) => n + v.budgets[p].bonusPoolCents, 0);
  return {
    waiting, action, canReturn: waiting && action === 'approve',
    ready: waiting && (action === 'approve' || action === 'submit') && blocking === 0 && !needsReason && !needsAcknowledgement,
    people: v.rows.length,batchAllowed:v.capabilities?.batch!==false,
    salary: seen ? { increaseCents, poolCents, poolShareBp: poolCents > 0 ? Math.round(increaseCents * 10000 / poolCents) : null, overLimit: !v.uploaded&&salaryOver } : null,
    bonus: seen && annual ? { totalCents, budgetCents, budgetShareBp: budgetCents > 0 ? Math.round(totalCents * 10000 / budgetCents) : null, overLimit: !v.uploaded&&plans.some(p => bonusOf(p) > v.budgets[p].bonusPoolCents) } : null,
    exceptions, blocking,
  };
}

type BoardRowInput = BoardSummaryInput & Pick<ReviewProjection, 'name' | 'decisions' | 'returned' | 'due' | 'payrollDue'> & {
  unit: Pick<ReviewProjection['unit'], 'id' | 'kind' | 'status' | 'revision' | 'cycleId' | 'businessUnitId' | 'companyId'>;
};
function boardRow(v: BoardRowInput, meta: { cycle: string; company: string }, today: string): RewardBoardRow {
  const { unit } = v, status = unit.status as typeof BOARD_STAGES[number];
  const seat = rewardStageSeat(unit.status, v.route), step = rewardStageStep(unit.status, v.route);
  return {
    id: unit.id, kind: unit.kind, name: v.name, cycle: meta.cycle, cycleId: unit.cycleId, businessUnitId: unit.businessUnitId, companyId: unit.companyId, company: meta.company,
    status, revision: unit.revision, returnedTo: v.returned?.toSeat ?? null, seat, step,
    progress: rewardRouteProgress(unit.status, v.route, v.decisions), nextSeat: rewardNextSeat(unit.status, v.route),
    due: v.due, daysUntilDue: v.due ? rewardDaysUntil(v.due, today) : null, payrollDue: v.payrollDue,
    ...boardSummary(v),
  };
}

type ReviewListSummary = { status: typeof rewardUnit.$inferSelect['status']; route: RewardRole[]; summary: ReturnType<typeof boardSummary>; flags: FinancialProjection['flags']; verified: number };
function listSummaryFrom(facts: FinancialProjection, posting: RewardPostingAuthority): ReviewListSummary {
  const summary = boardSummary({
    unit: facts.unit, roles: facts.roles, route: facts.route, canEdit: facts.canEdit, uploaded: facts.uploadedReview?.present ?? false,
    capabilities: facts.caps?.value,
    rows: facts.visible, flags: facts.flags,
    budgets: { standard: facts.calculated.budgets.standard, h: facts.calculated.budgets.h },
    posting,
  });
  return { status: facts.unit.status, route: facts.route, summary, flags: facts.flags, verified: facts.visible.filter(row => row.facts.reviewed).length };
}
/** One review's list summary, read per review. Kept as the parity reference of reviewListSummariesTx (option C). */
export async function reviewListSummaryTx(tx: Tx, ctx: SessionContext, unitId: string): Promise<ReviewListSummary> {
  const facts = await reviewFinancialProjectionTx(tx, ctx, unitId);
  return listSummaryFrom(facts, await rewardPostingAuthorityTx(tx, facts.unit, facts.roles));
}
/** Board efe64e48, option C: the list summaries of many reviews in a fixed number of statements (reviewFinancialProjectionsTx),
 *  equal field for field to reviewListSummaryTx per review. Keyed by review id; the same refusals in the order given. */
export async function reviewListSummariesTx(tx: Tx, ctx: SessionContext, unitIds: readonly string[]): Promise<Map<string, ReviewListSummary>> {
  const projections = await reviewFinancialProjectionsTx(tx, ctx, unitIds);
  return new Map(projections.map(p => [p.unit.id, listSummaryFrom(p, p.posting)]));
}

/** The board's detail reads for many reviews (option C): business unit names, seats, decisions and company calendars, one
 *  statement each, then the same pure row as the per-review board. */
async function boardRowsTx(tx: Tx, ctx: SessionContext, units: readonly { id: string; cycle: string; company: string }[], today: string): Promise<RewardBoardRow[]> {
  if (!units.length) return [];
  const projections = await reviewFinancialProjectionsTx(tx, ctx, units.map(u => u.id), 'approvals.view');
  const ids = projections.map(p => p.unit.id);
  const buNames = new Map((await tx.select({ id: businessUnit.id, name: businessUnitDisplayName }).from(businessUnit)
    .where(inArray(businessUnit.id, [...new Set(projections.map(p => p.unit.businessUnitId))]))).map(row => [row.id, row.name]));
  const members = await tx.select({ unitId: rewardMember.unitId, id: rewardMember.id, role: rewardMember.role, userId: rewardMember.userId }).from(rewardMember)
    .where(inArray(rewardMember.unitId, ids)).orderBy(asc(rewardMember.unitId), asc(rewardMember.role), asc(rewardMember.userId));
  // 0bf0b3f9 D3 option A: actors named inside this statement (decisionColumns.actorName), not through person RLS.
  const decisions = await tx.select({ unitId: rewardDecision.unitId, ...decisionColumns })
    .from(rewardDecision)
    .where(inArray(rewardDecision.unitId, ids)).orderBy(desc(rewardDecision.createdAt), desc(rewardDecision.id));
  const calendars = new Map((await tx.select().from(rewardCalendar).where(inArray(rewardCalendar.cycleId, [...new Set(projections.map(p => p.unit.cycleId))])))
    .map(c => [`${c.cycleId}:${c.companyId}`, calendarValues(c)]));
  const meta = new Map(units.map(u => [u.id, u]));
  return projections.map(p => {
    const unit = p.unit;
    const history = withActorRole(decisions.filter(d => d.unitId === unit.id).map(({ unitId: _unit, ...d }) => d), members.filter(m => m.unitId === unit.id));
    const { returned, due, payrollDue } = reviewDueFrom(unit, history, calendars.get(`${unit.cycleId}:${unit.companyId}`) ?? null);
    return boardRow({ unit, name: buNames.get(unit.businessUnitId) ?? 'Business unit', decisions: history, returned, due, payrollDue,
      flags: p.flags, budgets: { standard: p.calculated.budgets.standard, h: p.calculated.budgets.h }, roles: p.roles, route: p.route, canEdit: p.canEdit,
      posting: p.posting, uploaded: p.uploadedReview?.present ?? false, capabilities: p.caps?.value, rows: p.visible }, meta.get(unit.id)!, today);
  });
}

const boardUnitsSql = (companyIds: string[]) => and(inArray(rewardUnit.companyId, companyIds), isNull(rewardUnit.deletedAt), inArray(rewardUnit.status, [...BOARD_STAGES]),
  sql`app.reward_capability(${rewardUnit.id},'approvals.view')`, sql`(exists(select 1 from app.reward_current_group_roles()) or not exists(
    select 1 from reward_uploaded_review r where r.unit_id=${rewardUnit.id}
    and (r.current_version=0 or r.checked_version is distinct from r.current_version)))`);
async function boardUnitsTx(tx: Tx, companyIds: string[]) {
  return tx.select({ id: rewardUnit.id, cycle: rewardCycle.name, company: company.legalName })
    .from(rewardUnit).innerJoin(rewardCycle, eq(rewardCycle.id, rewardUnit.cycleId)).innerJoin(company, eq(company.id, rewardUnit.companyId))
    .where(boardUnitsSql(companyIds))
    .orderBy(asc(company.legalName), asc(rewardCycle.name), asc(rewardUnit.id));
}
/**
 * The Approvals board (RW-03 WP-7): every live review on the route on which the viewer holds a Reward Desk
 * seat, in the companies of the viewer's current scope. Option C (board efe64e48): the reviews are read set-based
 * (reviewFinancialProjectionsTx and boardRowsTx, a fixed number of statements however many reviews), with the same pure
 * calculation, visibility and flags as the review page's own read (reviewProjectionTx), so the two screens cannot drift.
 */
export async function rewardApprovalsBoard(ctx: SessionContext, companyIds: string[]) {
  await withRewardsTenant(ctx,tx=>tx.execute(sql`select app.reward_access_observe(NULL::uuid)`));
  return withRewardsTenant(ctx, async tx => {
    if (!companyIds.length) return [] as RewardBoardRow[];
    return boardRowsTx(tx, ctx, await boardUnitsTx(tx, companyIds), todayInKualaLumpur());
  });
}
/** Parity reference for option C (test/reward-desk-batched-projection-db.test.ts only; no page calls it): the board and list
 *  summaries as the per-review path read them before option C, through the review page's own projection. */
export async function rewardPerReviewParityReference(ctx: SessionContext, companyIds: string[], unitIds: readonly string[]) {
  return withRewardsTenant(ctx, async tx => {
    const today = todayInKualaLumpur(), board: RewardBoardRow[] = [], summaries = new Map<string, ReviewListSummary>();
    for (const u of companyIds.length ? await boardUnitsTx(tx, companyIds) : []) board.push(boardRow(await reviewProjectionTx(tx, ctx, u.id, 'approvals.view'), u, today));
    for (const id of unitIds) summaries.set(id, await reviewListSummaryTx(tx, ctx, id));
    return { board, summaries };
  });
}

/** 9040c2eb / b4729de7: the list shares the canonical review/board financial and privacy projection.
 * Detail-only metadata is not hydrated just to discard it. Option C (board efe64e48): seats and the review.view capability
 * are read for every listed review in one statement, and the financial summaries set-based (reviewListSummariesTx).
 * An administrator without a seat receives metadata only. Empty-state scope checks return booleans,
 * never names or counts from reviews outside the selected company scope. */
export async function listRewardReviewStatus(ctx:SessionContext,companyIds:string[],{includeCreationPlan=false}:{includeCreationPlan?:boolean}={}){
 return withRewardsTenant(ctx,async tx=>{
  const units=await listRewardUnitsTx(tx,companyIds),today=todayInKualaLumpur(),year=Number(today.slice(0,4));
  // Only All Reviews filters by the approved plan that actually created a review.
  const bindings=includeCreationPlan&&units.length?await tx.execute<{unitId:string;planVersionId:string}>(sql`
   select unit_id as "unitId",plan_version_id as "planVersionId" from reward_unit_setup
   where tenant_id=app.current_tenant_id() and unit_id in (${sql.join(units.map(unit=>sql`${unit.id}::uuid`),sql`, `)})`):[];
  const planByUnit=new Map(bindings.map(binding=>[binding.unitId,binding.planVersionId]));
  // The viewer's seats on every listed review, and review.view where a seat exists (as the per-review rolesFor + capability).
  const access=new Map(units.length?(await tx.execute<{id:string;roles:RewardRole[];allowed:boolean|null}>(sql`
   select w.id::text as id,r.roles,case when cardinality(r.roles)>0 then app.reward_capability(w.id,'review.view') end as allowed
   from unnest(string_to_array(${units.map(unit=>unit.id).join(',')},',')::uuid[]) with ordinality as w(id,ord)
   cross join lateral (select array(select app.reward_roles(w.id))::text[] as roles) r order by w.ord`)).map(row=>[row.id,row]):[]);
  const rolesOf=(id:string)=>access.get(id)?.roles??[];
  const listed=units.filter(unit=>!rolesOf(unit.id).length||access.get(unit.id)?.allowed);
  const summaries=await reviewListSummariesTx(tx,ctx,listed.filter(unit=>rolesOf(unit.id).length&&!(unit.uploadPending&&!rolesOf(unit.id).includes('gr'))).map(unit=>unit.id));
  const rows=[];
  for(const row of listed){
   const unit={...row,...(includeCreationPlan?{creationPlanVersionId:planByUnit.get(row.id)??null}:{})};
   const roles=rolesOf(unit.id);
   if(unit.uploadPending&&!roles.includes('gr')){rows.push({...unit,people:null,verified:null,roles,waiting:false,salary:null,bonus:null,blocking:null,exceptions:null,laterSeats:[] as RewardRole[]});continue;}
   if(!roles.length){rows.push({...unit,roles,waiting:false,salary:null,bonus:null,blocking:null,exceptions:null,laterSeats:[] as RewardRole[]});continue;}
   const projection=summaries.get(unit.id)!,board=projection.summary;
   const step=rewardStageStep(projection.status,projection.route);
   const laterSeats=step?([...projection.route,'payroll'] as RewardRole[]).filter((seat,index)=>index>=step.step&&roles.includes(seat)):[];
   const byRule=new Map<string,{code:string;severity:(typeof projection.flags)[number]['severity'];count:number}>();
   for(const flag of projection.flags){
    const key=flag.severity+':'+flag.code;
    const group=byRule.get(key)??{code:flag.code,severity:flag.severity,count:0};
    group.count++;
    byRule.set(key,group);
   }
   const priority={block:0,exception:1,warning:2,review:3};
   const flagSummary=[...byRule.values()].sort((a,b)=>priority[a.severity]-priority[b.severity]||a.code.localeCompare(b.code));
   rows.push({...unit,people:board.people,verified:projection.verified,roles,waiting:board.waiting,salary:board.salary,bonus:board.bonus,blocking:board.blocking,exceptions:board.exceptions,laterSeats,flagSummary});
  }
  let emptyReason:'noScope'|'noCycle'|'noRole'|'otherScope'|null=null;
  if(!rows.length){
   if(!companyIds.length)emptyReason='noScope';
   else{
    const [access]=await tx.execute<{admin:boolean;has_seat:boolean;has_cycle:boolean}>(sql`select
     exists(select 1 from company c where c.id in ${sql`(${sql.join(companyIds.map(id=>sql`${id}::uuid`),sql`,`)})`} and app.reward_admin(c.id)) as admin,
     exists(select 1 from reward_unit r where r.deleted_at is null and exists(select 1 from app.reward_roles(r.id))) as has_seat,
     exists(select 1 from reward_cycle c join reward_unit r on r.cycle_id=c.id where c.year=${year} and r.deleted_at is null and r.company_id in ${sql`(${sql.join(companyIds.map(id=>sql`${id}::uuid`),sql`,`)})`}) as has_cycle`);
    emptyReason=access?.admin&&!access.has_cycle?'noCycle':!access?.has_seat?'noRole':'otherScope';
   }
  }
  return {rows,emptyReason,year};
 });
}
export type RewardReviewListRow=Awaited<ReturnType<typeof listRewardReviewStatus>>['rows'][number];

const sendReadySchema = z.array(z.object({ unitId: idSchema, revision: z.number().int().positive() }).strict()).max(500);
export type RewardSendReadyResult = { sent: string[]; skipped: string[]; refused: { id: string; name: string; message: string }[] };

/**
 * "Send all ready": approve every review that is waiting on the viewer at an approval step (BG, Group
 * Rewards, CTRO, EC) and needs no written reason. `seen` is the (unit, revision) list of the page the viewer
 * opened. Each unit goes through decideRewardUnit — the same decision the review page's Approve button makes,
 * in its own transaction, with the revision the viewer saw, so a review that changed since is refused and the
 * others still proceed. Units the viewer did not see are left alone. ADR-0099 order is decideRewardUnit's.
 */
export async function sendReadyRewardUnits(ctx: SessionContext, companyIds: string[], seen: unknown): Promise<RewardSendReadyResult> {
  const opened = new Map(sendReadySchema.parse(seen).map(s => [s.unitId, s.revision]));
  const board = await rewardApprovalsBoard(ctx, companyIds);
  const result: RewardSendReadyResult = { sent: [], skipped: [], refused: [] };
  for (const row of board) {
    const revision = opened.get(row.id);
    if (revision === undefined || !row.waiting || row.action !== 'approve') continue;
    if (!row.ready) { result.skipped.push(row.id); continue; }
    try { await withRewardsTenant(ctx,async tx=>{await assertRewardCapabilityTx(tx,row.id,'review.batch');return decideRewardUnitTx(tx,ctx,row.id,revision,'approve','');}); result.sent.push(row.id); }
    catch (error) { result.refused.push({ id: row.id, name: `${row.cycle} · ${row.name}`, message: error instanceof RewardError ? error.message : 'This review could not be sent.' }); }
  }
  return result;
}

/** Current native review verification metadata only. No observations, amounts, recommendations or ratings. */
export async function rewardsAnalysisSourceTx(tx:Tx,ctx:SessionContext,companyIds:readonly string[],unitId?:string){
 if(!companyIds.length)throw Error('Rewards analysis requires a company scope.');
 const available=await listRewardUnits(ctx,[...companyIds],tx);
 const scoped=[];
 for(const unit of available){
  // 6ea6a6fc: a cancelled (or rejected) review is not analysed.
  if(unitId&&unit.id!==unitId||unit.uploadPending||unit.status==='withdrawn'||unit.status==='rejected')continue;
  const [cap]=await tx.execute<{allowed:boolean}>(sql`select app.reward_capability(${unit.id}::uuid,'analytics.view') as allowed`);
  if(cap?.allowed)scoped.push(unit);
 }
 const latest=Math.max(...scoped.map(unit=>unit.year)),units=unitId?scoped:scoped.filter(unit=>unit.year===latest);
 if(!units.length)throw Error('A complete authorized rewards review is unavailable.');
 const rows=[];
 for(const unit of units){
  const view=await reviewProjectionTx(tx,ctx,unit.id,'analytics.view');
  for(const entry of view.rows)rows.push({personId:entry.source.personId,conditions:{facts_verification_share:entry.facts.reviewed}});
 }
 if(!rows.length)throw Error('A complete authorized rewards review is unavailable.');
 return {selection:units.map(unit=>unit.id).sort().join(','),rows};
}

/** Mobile review is an explicit outbound projection. Senior amounts never enter the payload. */
export async function prepareMobileRewardReview(ctx:SessionContext,unitId:string,tx?:Tx):Promise<import('../../lib/mobile-api/pack-form').PreparedPackReview>{
 const {block,action,textField,boolField}=await import('../../lib/mobile-api/pack-form');
 if(tx)await tx.select({id:rewardUnit.id}).from(rewardUnit).where(eq(rewardUnit.id,unitId)).for('update');
 const v=tx?await reviewProjectionTx(tx,ctx,unitId):await getRewardUnit(ctx,unitId),u=v.unit;
 const blocks=[block('scope',`${v.companyName} · ${v.name}`,[['Cycle',v.cycle?.name],['Review',u.kind],['Stage',u.status],['Next due',v.due]])];
 for(const r of v.rows){
  const hidden=isSeniorPlanMember(u.policy,r.facts,r.source.grade)&&!v.seniorAmountsVisible;
  const person=mobileRewardPersonBlock(r,hidden);
  person.rows.push(...v.flags.filter(f=>f.entryId===r.id).map(f=>({label:f.severity,value:f.message})));
  blocks.push(person);
 }
 const privatePopulation=v.hiddenCount>0||v.rows.some(r=>isSeniorPlanMember(u.policy,r.facts,r.source.grade)&&!v.seniorAmountsVisible);
 if(privatePopulation)blocks.push(block('budget-privacy','Unit budgets',[['Visibility','Restricted population totals remain with the authorized reward reviewer.']]));
 else for(const plan of ['standard','h'] as const){const b=v.budgets[plan],money=(n:number)=>formatMoney(n===0?0:n/100,'MYR');blocks.push(block(`budget-${plan}`,`${plan==='h'?'JG H':'Standard'} budgets`,[['Payroll base',money(b.payrollCents)],...b.pools.map((p,i)=>[`${['Merit','Promotion','Special'][i]} pool`,money(p)] as [string,unknown]),...b.used.map((p,i)=>[`${['Merit','Promotion','Special'][i]} used`,money(p)] as [string,unknown]),['Bonus pool',money(b.bonusPoolCents)],['Bonus used',money(b.bonusUsedCents)],['Lump sum',money(b.lumpCents)],['Balance',money(b.balanceCents)]]));}
 blocks.push(block('checks','Review checks',v.flags.filter(f=>!f.entryId).map(f=>[f.severity,f.message])));
 for(const [i,d] of v.decisions.entries())blocks.push(block(`decision-${i}`,'Decision history',[['From',d.fromStage],['To',d.toStage],['Reason',d.reason],['Date',d.createdAt]]));
 const editable=u.status==='draft'&&v.canEdit,canSubmit=editable&&v.roles.includes(v.route[0]),canApprove=['bg','gr','ctro','ec'].some(r=>r===u.status&&v.roles.includes(r as RewardRole));
 const candidates:( 'submit'|'approve'|'return'|'reject'|'withdraw')[]=u.kind==='annual'?['submit','approve','return']:['submit','approve','return','reject','withdraw'];
 const actions=candidates.flatMap(a=>{
  const allowed=a==='submit'?canSubmit:a==='withdraw'?editable&&(canSubmit||v.roles.includes('gr')):a==='return'?canApprove||u.status==='approved'&&v.roles.some(r=>['gr','ctro','ec'].includes(r)):canApprove;
  if(!allowed)return [];
  try{
   const next=u.kind==='annual'?transition(u.status,v.roles,a as 'submit'|'approve'|'return'):offcycleTransition(u.status,v.roles,a,v.route);
   const required=['return','reject','withdraw'].includes(a)||['submit','approve'].includes(a)&&v.flags.some(f=>['warning','exception'].includes(f.severity));
   const reason={...textField('reason','Decision reason','',required),...(required?{minLength:10}:{})};
   const fields=[reason];
   if(u.kind!=='annual'&&a==='approve'&&v.rows.some(r=>r.recommendation.promotionGrade))fields.push(boolField('acknowledged','I reviewed the current and proposed role summaries',true));
   return [action(a,a[0].toUpperCase()+a.slice(1),`Move this ${v.companyName} / ${v.name} review from ${u.status} to ${next}. The canonical reward checks still apply.`,fields)];
  }catch{return [];}
 });
 return {people:v.rows.map(r=>({id:r.id,name:r.source.name})),view:{title:`${v.companyName} · ${v.name}`,revision:u.revision,blocks,documents:[],actions},run:async(tx,a,values)=>{
  await decideRewardUnitTx(tx,ctx,unitId,u.revision,z.enum(['submit','approve','return','reject','withdraw']).parse(a),String(values.reason??''),values.acknowledged===true);return 'recorded';
 }};
}

/** Rebuild the draft pool from current eligibility and its already applied PAT inputs. */
export async function refreshRewardPatBasis(ctx:SessionContext,unitId:string,revision:number,reason:string){
 const why=reasonForGovernance(reason);
 return withRewardsTenant(ctx,async tx=>{
  const {unit,roles,entries}=await load(tx,unitId,true);governanceAuthority(unit,roles,revision);
  const [binding]=await tx.execute<{pool_recalculation_required:boolean}>(sql`select pool_recalculation_required from reward_unit_setup where unit_id=${unitId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
  const before=await governanceStateTx(tx,unitId),publicState=await governancePublicTx(tx,unitId);
  if(!binding||!before?.inputs)throw new RewardError('This review has no applied company PAT inputs.');
  if(binding.pool_recalculation_required)throw new RewardError('Apply the confirmed company PAT inputs first.');
  if(publicState?.basis===governanceBasis(unit.policy,entries))return;
  await saveGovernanceTx(tx,ctx,unitId,before,{...before,previousPools:publicState?.pools??null},'pat-eligibility-refreshed',why);
 });
}

/** Company PAT adoption preserves old pools and invalidates the review revision under its existing lock. */
export async function adoptConfirmedCompanyPat(ctx:SessionContext,unitId:string,revision:number,reason:string){
 const why=reasonForGovernance(reason);return withRewardsTenant(ctx,async tx=>{const {unit,roles,entries}=await load(tx,unitId,true);governanceAuthority(unit,roles,revision);await setupAuthority(tx,unit.companyId,'manage');
 const [binding]=await tx.execute<{pat_version_id:string}>(sql`select pat_version_id from reward_unit_setup where unit_id=${unitId}::uuid and tenant_id=${ctx.tenantId}::uuid for update`);if(!binding)throw new RewardError('This historical review keeps its own recorded PAT inputs.');
 const latest=await latestConfirmedPatTx(tx,ctx,unit.companyId,unit.policy.year);if(!latest)throw new RewardError('Confirm the company PAT inputs first.');
 const before=await governanceStateTx(tx,unitId),prior=before??emptyGovernance(),old=await calculateUnit(tx,unit,entries);
 const after:RewardGovernance={...prior,inputs:{...latest.inputs,multiplierBp:unit.policy.bonusStructure==='branch'?10000:prior.inputs?.multiplierBp??null,branchRatings:prior.inputs?.branchRatings??{}},previousPools:{standard:old.budgets.standard.bonusPoolCents,h:old.budgets.h.bonusPoolCents}};
 await tx.execute(sql`update reward_unit_setup set previous_pat_version_id=pat_version_id,pat_version_id=${latest.id}::uuid,pool_recalculation_required=false,updated_at=now() where unit_id=${unitId}::uuid and tenant_id=${ctx.tenantId}::uuid`);await saveGovernanceTx(tx,ctx,unitId,before,after,'company-pat-adopted',why);return latest.id;
 });
}
/** Internal extension seam: scoped read or locked mutation with native state/calculation ownership. */
export async function withRewardReviewExtension<T>(ctx:SessionContext,unitId:string,mutating:boolean,fn:(tx:Tx,state:Awaited<ReturnType<typeof load>>,calculated:Awaited<ReturnType<typeof calculateUnit>>,commands:{recalculate:(entries:RewardEntry[])=>ReturnType<typeof calculateUnit>;touch:()=>Promise<void>;stamp:(action:string,payload:Record<string,unknown>)=>Promise<unknown>})=>Promise<T>):Promise<T>{
 return withRewardsTenant(ctx,async tx=>{if(mutating&&aiCentreActivity(ctx.tenantId))await assertAiCentreRunningTx(tx,ctx);if(mutating)await tx.execute(sql`select app.access_configuration_write_lock()`);const state=await load(tx,unitId,mutating);const calculated=await calculateUnit(tx,state.unit,state.entries);return fn(tx,state,calculated,{recalculate:(entries)=>calculateUnit(tx,state.unit,entries),touch:()=>touch(tx,unitId),stamp:(action,payload)=>stamp(tx,ctx,unitId,action,payload)});});
}
/** History capture mutates no access graph. Hold shared access authority and only the selected review row. */
export async function withRewardHistoryBackfill<T>(ctx: SessionContext, unitId: string, apply: boolean, fn: (tx: Tx, state: Awaited<ReturnType<typeof load>>, calculated: Awaited<ReturnType<typeof calculateUnit>>, commands: { stamp: (action: string, payload: Record<string,unknown>) => Promise<unknown> }) => Promise<T>): Promise<T> {
  return withRewardsTenant(ctx, async tx => {
    await lockAccessConfigurationReadTx(tx, ctx.tenantId);
    const state = await load(tx, unitId, apply);
    const calculated = await calculateUnit(tx, state.unit, state.entries);
    return fn(tx, state, calculated, { stamp: (action,payload) => stamp(tx,ctx,unitId,action,payload) });
  });
}
/** Read-only extension projection; unlike getRewardUnit it performs no access-observation write. */
export function readOnlyRewardProjection(ctx:SessionContext,unitId:string){return withRewardsTenant(ctx,async tx=>{await tx.execute(sql`SET TRANSACTION READ ONLY`);return reviewProjectionTx(tx,ctx,unitId);});}

/** Analytics reads the same calculated snapshot as the unit review, with its own outbound privacy contract. */
export async function rewardAnalyticsProjection(tx: Tx, ctx: SessionContext, id: string) {
  const view = await reviewProjectionTx(tx, ctx, id, 'analytics.view', true);
  if (!view.analytics) throw new RewardError('Rewards Analytics is unavailable.');
  const board = boardRow(view, { cycle: view.cycle?.name ?? '', company: view.companyName }, todayInKualaLumpur());
  return {
    ...view.analytics,
    revision: view.unit.revision,
    updatedAt: view.unit.updatedAt.toISOString(),
    reviewSalaryCents: board.salary?.increaseCents ?? 0,
    reviewBonusCents: board.bonus?.totalCents ?? 0,
    blockers: board.blocking,
    staleBasis: view.flags.some(flag => flag.code === 'PAT-STALE'),
    poolCents: view.uploaded ? null : board.bonus?.budgetCents ?? null,
  };
}

async function analyticsRowsTx(tx: Tx, ctx: SessionContext, input: {
  unit: typeof rewardUnit.$inferSelect; roles: RewardRole[];
  rows: (CalculatedEntry & { groupEcDirectReport?: boolean })[]; flags: import('./model').RewardFlag[];
  state: RewardGovernance | null; effectivePolicy: RewardPolicy; publicState: RewardPublicGovernance | null;
  uploaded: boolean; seniorAmounts?: boolean;
}) {
  const { unit, roles, rows, flags, state, effectivePolicy, publicState, uploaded } = input;
  const privileged = maySeeSeniorAmounts(roles) && input.seniorAmounts !== false;
  const visible = rows.filter(row => row.activeInReview && visibleEntry(row, roles, ctx.personId) &&
    (privileged || !isSeniorPlanMember(unit.policy, row.facts, row.source.grade)));
  const protectedBg = rows.filter(row => row.activeInReview && !privileged &&
    roles.includes('bu') && !roles.includes('bg') && !visibleEntry(row, roles, ctx.personId) &&
    row.source.personId !== ctx.personId && row.facts.reviewed && row.facts.confidentiality === 'bg' &&
    row.source.confidentialityFloor === 'bg' && !row.groupEcDirectReport && !isSeniorPlanMember(unit.policy, row.facts, row.source.grade));
  const departmentRows = visible.length ? await tx.execute<{ employmentId: string; id: string; name: string }>(sql`
    select source.employment_id as "employmentId", d.id, d.name
      from reward_entry source
      join lateral (
        select a.department_id
          from assignment a
         where a.tenant_id = source.tenant_id and a.employment_id = source.employment_id
           and a.valid_from <= ${unit.snapshotDate}::date and (a.valid_to is null or a.valid_to > ${unit.snapshotDate}::date)
           and a.superseded_at is null
           and (source.source->>'assignmentId' is null or a.id::text = source.source->>'assignmentId')
         order by a.valid_from desc, a.id desc
         limit 1
      ) a on true
      join department d on d.tenant_id = source.tenant_id and d.id = a.department_id
     where source.tenant_id = app.current_tenant_id() and source.unit_id = ${unit.id}::uuid
       and source.id in (${sql.join(visible.map(row => sql`${row.id}::uuid`), sql`, `)})
  `) : [];
  const departments = new Map(departmentRows.map(({ employmentId, id, name }) => [employmentId, { id, name }]));
  const entryFlags = new Map<string, { exceptions: number; blockers: number }>();
  for (const flag of flags) {
    if (!flag.entryId || (flag.severity !== 'exception' && flag.severity !== 'block')) continue;
    const counts = entryFlags.get(flag.entryId) ?? { exceptions: 0, blockers: 0 };
    if (flag.severity === 'exception') counts.exceptions++;
    else counts.blockers++;
    entryFlags.set(flag.entryId, counts);
  }
  const mapRow = (row: CalculatedEntry): AnalyticsRow => {
    const { source, recommendation } = row;
    const known = source.basicCents > 0 && source.currency === 'MYR' && !!source.compensationId && ['monthly', 'custom_period'].includes(source.payMode);
    const grade = source.grade;
    const excludedByPayWindow = payWindowReasons.includes(row.incrementReason);
    const after = excludedByPayWindow ? source.basicCents : row.newBasicCents;
    const afterGrade = recommendation.promotionGrade && (row.promotionCents > 0 || row.incrementEligible)
      ? recommendation.promotionGrade : grade;
    return {
      id: row.id, unitId: unit.id, name: source.name, employeeCode: source.employeeCode,
      grade, talent: row.facts.talent, performance: row.facts.performance,
      department: departments.get(source.employmentId) ?? null,
      beforeCents: known ? source.basicCents : null, afterCents: known ? after : null,
      meritCents: known ? row.meritCents : 0, promotionCents: known ? row.promotionCents : 0, specialCents: known ? row.specialCents : 0,
      beforeRange: grade === '23' ? null : effectivePolicy.ranges[grade] ?? null,
      afterRange: afterGrade === '23' ? null : effectivePolicy.ranges[afterGrade] ?? null,
      promoted: afterGrade !== grade, incrementRun: row.incrementEligible && known && !excludedByPayWindow, excludedByPayWindow,
      bonusEligible: row.bonusEligible, bonusBasicCents: known && row.bonusBasicCents > 0 ? row.bonusBasicCents : null,
      bonusCents: row.bonusCents, lumpCents: row.lumpCents,
      pooled: uploaded || row.plan !== 'ec',
      ...(entryFlags.get(row.id) ?? { exceptions: 0, blockers: 0 }),
    };
  };
  let patPolicy = effectivePolicy;
  let hasPatSource = !!state || !publicState;
  // CTRO and EC use the native privileged setup projection. Its result never crosses this boundary.
  if (privileged && !state && !uploaded && !roles.includes('gr')) {
    const [preparation] = await tx.execute<{ state: RewardGovernance | null }>(sql`
      select app.reward_preparation_view(${unit.id}::uuid)->'stateForSetup' as state
    `);
    if (preparation?.state) {
      patPolicy = effectiveRewardPolicy(unit.policy, preparation.state);
      hasPatSource = true;
    } else if (!publicState) patPolicy = unit.policy;
  }
  const patAchievement = privileged && !uploaded && hasPatSource && publicState?.status !== 'not-set' && patPolicy.patTarget > 0
    ? patPolicy.patActual / patPolicy.patTarget : null;
  // Cohorts smaller than three are suppressed per unit. Combining or removing units cannot expose
  // a singleton by subtraction. This contribution is never added to any identified slice or export row.
  const canAggregateBg = protectedBg.length >= 3;
  return {
    rows: visible.map(mapRow),
    protectedTotals: canAggregateBg ? analyticsTotals(protectedBg.map(mapRow)) : emptyAnalyticsTotals(),
    protectedIncluded: canAggregateBg, protectedWithheld: protectedBg.length > 0 && !canAggregateBg,
    canSeePat: privileged, patAchievement,
    branchFactors: effectivePolicy.bonusStructure === 'branch',
  };
}

/** Cross-unit nominations reuse the unit review's native row and senior confidentiality rules. */
export async function rewardPromotionNominations(ctx: SessionContext, companyIds: string[], filters: {
  companyId: string; year?: number; page: number;
}) {
  const year = filters.year ?? Number(todayInKualaLumpur().slice(0, 4));
  const perPage = 8;
  if (!companyIds.length) return { year, page: 1, maxPage: 1, companies: [], nominations: [] };
  return withRewardsTenant(ctx, async tx => {
    const companies = await tx.selectDistinct({ id: company.id, name: company.legalName })
      .from(company).innerJoin(rewardUnit, eq(rewardUnit.companyId, company.id))
      .where(and(inArray(company.id, companyIds), eq(rewardUnit.tenantId, ctx.tenantId), isNull(rewardUnit.deletedAt),
        eq(rewardUnit.kind, 'annual'),
        sql`app.reward_capability(${rewardUnit.id},'review.view') and 'gr' in (select app.reward_roles(${rewardUnit.id})) and app.reward_level_rank(app.reward_unit_level(${rewardUnit.id},'promotions.view'))>=1`))
      .orderBy(asc(company.legalName), asc(company.id));
    const ids = companies.map(c => c.id);
    if (!ids.length) return { year, page: 1, maxPage: 1, companies, nominations: [] };
    const where = and(inArray(rewardUnit.companyId, ids), eq(rewardUnit.tenantId, ctx.tenantId), isNull(rewardUnit.deletedAt),
      eq(rewardUnit.kind, 'annual'), eq(rewardCycle.year, year),
      filters.companyId ? eq(rewardUnit.companyId, filters.companyId) : undefined,
      sql`app.reward_capability(${rewardUnit.id},'review.view') and 'gr' in (select app.reward_roles(${rewardUnit.id})) and app.reward_level_rank(app.reward_unit_level(${rewardUnit.id},'promotions.view'))>=1`);
    const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(rewardUnit)
      .innerJoin(rewardCycle, eq(rewardCycle.id, rewardUnit.cycleId)).where(where);
    const maxPage = Math.max(1, Math.ceil((count?.n ?? 0) / perPage));
    const page = Math.max(1, Math.min(maxPage, filters.page));
    const units = await tx.select({ id: rewardUnit.id, cycle: rewardCycle.name }).from(rewardUnit)
      .innerJoin(rewardCycle, eq(rewardCycle.id, rewardUnit.cycleId)).where(where)
      .orderBy(asc(rewardCycle.name), asc(rewardUnit.companyId), asc(rewardUnit.businessUnitId), asc(rewardUnit.id))
      .limit(perPage).offset((page - 1) * perPage);
    const nominations: { id: string; reviewId: string; company: string; unit: string; cycle: string; name: string; grade: string; proposed: string; reason: string }[] = [];
    for (const unit of units) {
      try {
        const review = await reviewProjectionTx(tx, ctx, unit.id);
        for (const row of review.rows) {
          const proposed = row.recommendation.promotionGrade;
          if (proposed) nominations.push({ id: row.id, reviewId: unit.id, company: review.companyName,
            unit: review.name, cycle: unit.cycle, name: row.source.name, grade: row.source.grade, proposed, reason: row.recommendation.reason });
        }
      } catch (error) {
        // A seat can be unavailable until uploads or senior selection are independently checked.
        if (!(error instanceof RewardError)) throw error;
      }
    }
    return { year, page, maxPage, companies, nominations };
  });
}

// The unit's existing governance record is the sole owner of preparation evidence.
export type RewardPreparationView = {
 unitId:string;required:boolean;released:boolean;setupVisible:boolean;isGr:boolean;uploaded?:boolean;canInspect?:boolean;
 expectedRelease:string|null;preparation:import('./preparation-model').RewardPreparation|null;
 applied:{salary:{name:string;version:number;confirmed:boolean};bonus:{name:string;version:number;confirmed:boolean}}|null;origin:{name:string;revision:number;versionId:string}|null;
 history:{id:string;kind:string;reason:string;actorName:string|null;at:string}[];
 actorNames:Record<string,string>;namedDoer:boolean;personId:string|null;independentChecker:boolean;stateForSetup:RewardGovernance|null;
};
export async function getRewardPreparationStatus(ctx:SessionContext,unitId:string){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 idSchema.parse(unitId);
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{value:RewardPreparationView|null}>(sql`select app.reward_preparation_view(${unitId}::uuid) as value`);
  if(!row?.value)throw new RewardError('You do not have access to this unit.');
  return row.value;
 });
}

function preparationBasis(unit:typeof rewardUnit.$inferSelect,entries:RewardEntry[],state:RewardGovernance){
 // 251eb59b rev 2: the lump-sum plan switches are unit-owned, like the unit lump sum, so they leave the set-up basis alone.
 const {unitGovernanceDigest:_digest,lumpUnitCents:_lump,lumpReason:_reason,lumpPlans:_plans,...policy}=unit.policy;
 const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'
  ?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)])):value;
 return createHash('sha256').update(JSON.stringify(canonical({snapshotDate:unit.snapshotDate,policy,
  entries:[...entries].sort((a,b)=>a.id.localeCompare(b.id)).map(entry=>({id:entry.id,source:entry.source,facts:entry.facts})),
  inputs:state.inputs,selection:state.selection,exemption:state.exemption}))).digest('hex');
}

async function preparationReadinessTx(tx:Tx,ctx:SessionContext,unit:typeof rewardUnit.$inferSelect,roles:RewardRole[],entries:Awaited<ReturnType<typeof load>>['entries'],state:RewardGovernance){
 const refresh=await planSourceRefreshTx(tx,ctx,unit,roles,entries,unit.revision,unit.snapshotDate);
 const [binding]=await tx.execute<{salary_version_id:string;bonus_version_id:string;pool_recalculation_required:boolean}>(sql`select salary_version_id,bonus_version_id,pool_recalculation_required from reward_unit_setup where unit_id=${unit.id}::uuid and tenant_id=${ctx.tenantId}::uuid`);
 const publicState=await governancePublicTx(tx,unit.id);
 const present=entries.filter(entry=>!entry.source.leftOn),personIds=present.map(entry=>entry.source.personId);
 return {
  snapshot:refresh.changes.length===0,
  // 112d05a0: every PIP and ER case is decided by Group Rewards on the Data check before release.
  data:present.every(entry=>entry.facts.reviewed&&entry.facts.performance&&entry.facts.talent&&!rewardCaseUndecided(entry.facts,entry.caseEffects))&&new Set(personIds).size===personIds.length,
  // 70d5e7c5: a window outside the review's own year blocks this step until Group Rewards fixes it.
  excluded:refresh.changes.length===0&&!!unit.policy.blockedFrom&&!!unit.policy.blockedTo&&!exclusionWindowOutsideYear(unit.policy),
  senior:!!state.selection?.confirmedBy&&entries.filter(entry=>entry.facts.seniorPlan).every(entry=>seniorGrade(entry.source.grade)),
  budget:!!state.inputs&&poolStatus(state)!=='not-set'&&!binding?.pool_recalculation_required&&publicState?.basis===governanceBasis(unit.policy,entries),
  applied:!!unit.policyGroupVersionId&&!!binding?.salary_version_id&&!!binding?.bonus_version_id,
 };
}

export async function getRewardPreparationChecklist(ctx:SessionContext,unitId:string){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 const access=await getRewardPreparationStatus(ctx,unitId);
 if(!access.setupVisible)throw new RewardError('You do not have access to Unit set-up.');
 return withRewardsTenant(ctx,async tx=>{
  const {unit,roles,entries}=await load(tx,unitId);
  const state=access.stateForSetup??await governanceStateTx(tx,unitId)??emptyGovernance();
  const preparation=state.preparation??emptyRewardPreparation();
  // CTRO/EC receive the bounded proof projection and view links, without reading private salary inputs.
  const checks=access.required&&roles.includes('gr')&&unit.status==='draft'?await preparationReadinessTx(tx,ctx,unit,roles,entries,state):null;
  const [viewing]=await tx.execute<{value:boolean}>(sql`select exists(select 1 from reward_access_view_session where tenant_id=app.current_tenant_id() and viewer_id=app.current_user_id() and ended_at is null and expires_at>now()) as value`);
  return {access,unitId,revision:unit.revision,preparation,basis:preparationBasis(unit,entries,state),checks,
   canEdit:access.namedDoer&&roles.includes('gr')&&unit.kind==='annual'&&unit.status==='draft'&&!viewing?.value,
   canReopen:access.required&&access.namedDoer&&roles.includes('gr')&&unit.kind==='annual'&&!['posted','withdrawn','rejected'].includes(unit.status)&&!viewing?.value,needsReopen:unit.status!=='draft',
   snapshotDate:unit.snapshotDate,companyId:unit.companyId,branch:unit.policy.bonusStructure==='branch',budgetInputs:state.inputs,
   status:unit.status,year:unit.policy.year,exclusionWindow:{from:unit.policy.blockedFrom,to:unit.policy.blockedTo,outsideYear:exclusionWindowOutsideYear(unit.policy)}};
 });
}

/** 70d5e7c5's Review Set-up list was replaced by Cycle readiness › Companies (board 3d3b46d4, packs/rewards/readiness.ts,
 *  migration 8010): readiness per company is the live checks, and Released means really opened. */
/** 9f987772: Review Set-up for the creator of a review who holds no seat on it, view only: company, cycle, snapshot,
 *  each step's confirmation (who and when), expected release, release status and history. Null when the viewer did
 *  not create it or no longer edits its company. Never entries, checks or budget inputs. */
export type RewardCreatorSetupView = { unitId: string; company: string; unit: string; cycle: string; snapshotDate: string; legacy: boolean;
  released: boolean; expectedRelease: string | null; steps: Partial<Record<string, { actorPersonId: string | null; at: string | null }>>;
  actorNames: Record<string, string>; history: { id: string; kind: string; reason: string; actorName: string | null; at: string }[] };
export async function getRewardCreatorSetup(ctx: SessionContext, unitId: string): Promise<RewardCreatorSetupView | null> {
  const id = idSchema.parse(unitId);
  return withRewardsTenant(ctx, async tx => {
    const [row] = await tx.execute<{ unitId: string; company: string; unit: string; cycle: string; snapshotDate: string; legacy: boolean; view: { released?: boolean; expectedRelease?: string | null;
      preparation?: { steps?: RewardCreatorSetupView['steps'] }; actorNames?: Record<string, string>; history?: RewardCreatorSetupView['history'] } }>(sql`select unit_id as "unitId", company, unit, cycle,
      snapshot_date::text as "snapshotDate", legacy, view from app.reward_config_creator_setup_rows() where unit_id=${id}::uuid`);
    if (!row) return null;
    return { unitId: row.unitId, company: row.company, unit: row.unit, cycle: row.cycle, snapshotDate: row.snapshotDate, legacy: row.legacy,
      // 7662ab33: a review from before checked preparation is not released by that alone.
      released: !row.legacy && !!row.view?.released, expectedRelease: row.view?.expectedRelease ?? null, steps: row.view?.preparation?.steps ?? {},
      actorNames: row.view?.actorNames ?? {}, history: row.view?.history ?? [] };
  });
}

export async function changeRewardPreparation(ctx:SessionContext,unitId:string,revision:number,raw:unknown){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 const command=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('expected'),date:isoDateSchema}).strict(),
  z.object({kind:z.literal('confirm'),step:z.enum(REWARD_PREPARATION_STEPS),basis:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
  z.object({kind:z.literal('release'),basis:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(10).max(2000),summaryDigest:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
  z.object({kind:z.literal('reopen'),reason:z.string().trim().min(10).max(2000)}).strict(),
 ]).parse(raw);
 // Board 3d3b46d4 / 7662ab33: an annual review opens to its Company CEO only from Cycle readiness › Companies, through
 // the live per-company checks (approval roles, PAT, data) and a recorded reason when any fails (openRewardCompanies).
 if(command.kind==='release')throw new RewardError('Open this company to its Company CEO from Cycle readiness › Companies.');
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  const {unit,roles,entries}=await load(tx,unitId,true);
  if(command.kind==='reopen'){assertRevision(unit,revision);if(unit.kind!=='annual'||!roles.includes('gr')||['posted','withdrawn','rejected'].includes(unit.status))throw new RewardError('Group Rewards can reopen only a live annual review.');}
  else{governanceAuthority(unit,roles,revision);await assertRewardCapabilityTx(tx,unitId,'snapshot.refresh');}
  const [admission]=await tx.execute<{required:boolean;uploaded:boolean}>(sql`select coalesce((value->>'required')::boolean,false) as required,coalesce((value->>'uploaded')::boolean,false) as uploaded from (select app.reward_preparation_view(${unitId}::uuid) as value) mode`);
  if(admission?.uploaded)throw new RewardError('Use Uploaded awards and its independent current-file check for this review.');
  if(!admission?.required)throw new RewardError('Legacy review preparation history is not recorded. New annual reviews use the checked release process.');
  const before=await governanceStateTx(tx,unitId),after=structuredClone(before??emptyGovernance());
  const preparation=after.preparation??emptyRewardPreparation();after.preparation=preparation;
  const actor=idSchema.parse(ctx.userId),basis=preparationBasis(unit,entries,after);
  const [identity]=await tx.execute<{value:RewardPreparationView}>(sql`select app.reward_preparation_view(${unitId}::uuid) as value`);
  const actorPersonId=identity?.value?.personId;
  if(!actorPersonId)throw new RewardError('A person-backed Group Rewards account is required.');
  if(command.kind==='reopen'){
   if(preparation.state!=='released'&&unit.status==='draft')throw new RewardError('This review is already being prepared.');
   preparation.state='preparing';preparation.steps={};preparation.changeReason=command.reason;
   preparation.releasedBy=null;preparation.releasedByPersonId=null;preparation.releasedAt=null;preparation.releaseBasis=null;
  }else{
   if(preparation.state==='released')throw new RewardError('Unit set-up is locked. Request a controlled change and give a reason.');
   if(command.kind==='expected')preparation.expectedRelease=command.date;
   else{
    if(command.basis!==basis)throw new RewardError('This review changed in another session. Reload before confirming preparation.');
    const checks=await preparationReadinessTx(tx,ctx,unit,roles,entries,after);
    if(!checks[command.step])throw new RewardError(`Complete the ${command.step} preparation requirement before confirming it.`);
    preparation.steps[command.step]={basis,actorId:actor,actorPersonId,at:new Date().toISOString()};
   }
  }
  await saveGovernanceTx(tx,ctx,unitId,before,after,'preparation-'+command.kind,command.kind==='reopen'?command.reason:'Group Rewards preparation '+command.kind,command.kind==='reopen'&&unit.status!=='draft');
  if(command.kind==='reopen')await stamp(tx,ctx,unitId,'preparation-changed',{to:unit.status});
  return {unitId,revision:revision+1};
 });
}

async function assertRewardPreparationMutableTx(tx:Tx,unitId:string){
 const [row]=await tx.execute<{value:RewardPreparationView|null}>(sql`select app.reward_preparation_view(${unitId}::uuid) as value`);
 if(row?.value?.required&&row.value.released)throw new RewardError('Unit set-up is locked. Request a controlled change and give a reason.');
}

/** Salary-free saved presentation choices. They never confer a scope or authorize a read. */
export async function getRewardDashboardPreference(ctx:SessionContext){
 return withRewardsTenant(ctx,async tx=>{const [row]=await tx.execute<{prefs:Record<string,unknown>|null}>(sql`select app.list_preferences_get() as prefs`);return row?.prefs?.rewardDashboard??null;});
}
/**
 * 356ae8c1: stores a bounded, structurally valid choice for the current login only. Every dashboard read
 * intersects it with the viewer's live reviews, so a stale or foreign id can never widen a read and the
 * save needs no review projection. Saves for one login are serialized and applied in arrival order.
 */
export async function saveRewardDashboardPreference(ctx:SessionContext,companyIds:string[],raw:unknown){
 if(!companyIds.length)throw new RewardError('Rewards is not available in your current scope.');
 const {storedRewardDashboardPreference}=await import('./dashboard-model');
 const value=storedRewardDashboardPreference(raw);
 return withRewardsTenant(ctx,async tx=>{
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`list-prefs:${ctx.tenantId}:${ctx.userId}`},0))`);
  const [row]=await tx.execute<{prefs:Record<string,unknown>|null}>(sql`select app.list_preferences_get() as prefs`);
  const envelope=row?.prefs&&typeof row.prefs==='object'&&!Array.isArray(row.prefs)?row.prefs:{};
  // Personal presentation preference: no business event, HR data or authorization changes.
  await tx.execute(sql`select app.list_preferences_set(${JSON.stringify({...envelope,rewardDashboard:value})}::jsonb)`);
  return value;
 });
}
type RewardDashboardNotice={unitId:string;companyId:string;company:string;businessUnitId:string;unit:string;cycle:string;year:number;expectedRelease:string|null};
const DASHBOARD_PRIVILEGED:readonly RewardRole[]=['gr','ctro','ec'];
/**
 * Bounded dashboard output contains no personal lines, source records, recommendations, private PAT inputs
 * or set-up status. 4de410ed: reviews still being prepared (including those Group Rewards, CTRO and EC can
 * already inspect) are withheld before aggregation and contribute only a "being prepared" notice.
 * 81a7b286: figures add each selected released company's own budget; overruns are judged per company first.
 */
export async function rewardDashboard(ctx:SessionContext,companyIds:string[],preference:unknown){
 const model=await import('./dashboard-model');
 const kind:import('./dashboard-model').RewardDashboardKind='annual';
 const list=await listRewardReviewStatus(ctx,companyIds);
 // 6ea6a6fc: a cancelled (or rejected) review leaves Cycle readiness.
 const visible=list.rows.filter(row=>row.kind===kind&&row.roles.length&&row.status!=='withdrawn'&&row.status!=='rejected');
 const privileged=(row:{roles:readonly string[]})=>row.roles.some(role=>DASHBOARD_PRIVILEGED.includes(role as RewardRole));
 return withRewardsTenant(ctx,async tx=>{
  // Group Rewards, CTRO and EC hold their seats before release; one statement reads every such release state.
  const inspectable=visible.filter(privileged).map(row=>row.id);
  const states=inspectable.length?await tx.execute<{id:string;released:boolean;expectedRelease:string|null}>(sql`
   select u.id::text as id,coalesce((v.value->>'released')::boolean,false) as released,v.value->>'expectedRelease' as "expectedRelease"
   from unnest(array[${sql.join(inspectable.map(id=>sql`${id}::uuid`),sql`, `)}]) as u(id) cross join lateral (select app.reward_preparation_view(u.id) as value) v`):[];
  const state=new Map(states.map(row=>[row.id,row]));
  // Ordinary seats only exist on released reviews (app.reward_roles), so those rows are released.
  const released=(row:{id:string;roles:readonly string[]})=>!privileged(row)||state.get(row.id)?.released===true;
  const notices=companyIds.length?(await tx.execute<RewardDashboardNotice>(sql`select * from app.reward_preparation_notices_v2()`)).filter(notice=>companyIds.includes(notice.companyId)):[];
  type Candidate={id:string;businessUnitId:string;businessUnit:string;companyId:string;company:string;cycle:string;year:number;released:boolean;expectedRelease:string|null;row:typeof visible[number]|null};
  const candidates:Candidate[]=[
   ...visible.map(row=>({id:row.id,businessUnitId:row.businessUnitId,businessUnit:row.unit,companyId:row.companyId,company:row.company,cycle:row.cycle,year:row.year,
    released:released(row),expectedRelease:state.get(row.id)?.expectedRelease??null,row})),
   ...notices.map(notice=>({id:notice.unitId,businessUnitId:notice.businessUnitId,businessUnit:notice.unit,companyId:notice.companyId,company:notice.company,cycle:notice.cycle,year:notice.year,
    released:false,expectedRelease:notice.expectedRelease,row:null})),
  ];
  // 81a7b286: the budget bars, company pills and context line cover one review year, the latest by default. A saved
  // year outside the viewer's live released years falls back to the latest. Waiting on you is not limited to it.
  const years=model.rewardDashboardYears(candidates);
  const year=model.rewardDashboardYear(preference,years)??list.year;
  const current=candidates.filter(c=>c.year===year);
  const canSelectAll=visible.length>0&&visible.every(privileged);
  const choice={...model.rewardDashboardPreference(preference,current,canSelectAll,candidates),kind,year};
  const businessUnits=[...new Map(current.map(c=>[c.businessUnitId,{id:c.businessUnitId,label:c.businessUnit}])).values()]
   .sort((a,b)=>a.label.localeCompare(b.label)||a.id.localeCompare(b.id));
  const inUnit=current.filter(c=>choice.businessUnit===model.REWARD_DASHBOARD_ALL||c.businessUnitId===choice.businessUnit);
  const pills=new Map<string,{id:string;label:string;headcount:number|null;blocked:boolean;preparing:boolean}>();
  for(const c of inUnit){
   const pill=pills.get(c.companyId)??{id:c.companyId,label:c.company,headcount:null,blocked:false,preparing:true};
   // Only released, visible headcounts and blocker counts are disclosed.
   if(c.released&&c.row){pill.preparing=false;pill.headcount=c.row.people===null?pill.headcount:(pill.headcount??0)+c.row.people;pill.blocked||=(c.row.blocking??0)>0;}
   pills.set(c.companyId,pill);
  }
  const companies=[...pills.values()].sort((a,b)=>a.label.localeCompare(b.label)||a.id.localeCompare(b.id));
  const selected=inUnit.filter(c=>model.inRewardDashboardSelection(choice,c));
  const releasedSelected=selected.filter(c=>c.released&&c.row);
  const preparing=selected.filter(c=>!c.released).map(c=>({unitId:c.id,company:c.company,expectedRelease:c.expectedRelease}))
   .sort((a,b)=>a.company.localeCompare(b.company)||a.unitId.localeCompare(b.unitId));
  const figureUnits:import('./dashboard-model').RewardDashboardFigureUnit[]=[],excluded:{company:string;reason:'restricted'|'uploaded'}[]=[];
  const snapshots:string[]=[],roles=new Set<string>();
  for(const c of releasedSelected){
   const v=await reviewProjectionTx(tx,ctx,c.id);
   snapshots.push(v.unit.snapshotDate);for(const role of v.roles)roles.add(role);
   // Native unit budgets deliberately include BG direct reports as aggregate-only contributions.
   // Own-person, EC and concealed Senior records still withhold the entire company budget.
   const internal=await load(tx,c.id);
   const restricted=internal.entries.some(entry=>{
    const seniorHidden=isSeniorPlanMember(v.unit.policy,entry.facts,entry.source.grade)&&!v.seniorAmountsVisible;
    const permittedBgAggregate=entry.facts.reviewed&&entry.facts.confidentiality==='bg'&&!entry.groupEcDirectReport&&entry.source.personId!==ctx.personId&&!seniorHidden;
    return seniorHidden||!visibleEntry(entry,v.roles,ctx.personId)&&!permittedBgAggregate;
   });
   if(restricted||v.uploaded){excluded.push({company:c.company,reason:restricted?'restricted':'uploaded'});continue;}
   figureUnits.push({company:c.company,budgets:{standard:v.budgets.standard,h:v.budgets.h}});
  }
  excluded.sort((a,b)=>a.company.localeCompare(b.company));
  const figures=model.aggregateRewardDashboardFigures(figureUnits);
  const cycle=model.rewardDashboardCommon(releasedSelected.map(c=>c.cycle)),snapshot=model.rewardDashboardCommon(snapshots);
  const context=releasedSelected.length?{
   businessUnit:choice.businessUnit===model.REWARD_DASHBOARD_ALL?null:businessUnits.find(bu=>bu.id===choice.businessUnit)?.label??null,
   companies:new Set(releasedSelected.map(c=>c.companyId)).size,cycle:cycle.value,cycleVaries:cycle.varies,snapshot:snapshot.value,snapshotVaries:snapshot.varies,
  }:null;
  // Waiting on you keeps every released annual review in the selection from every year, whatever year is picked.
  const waiting=visible.filter(row=>row.waiting&&released(row)&&model.inRewardDashboardSelection(choice,row))
   .map(row=>({id:row.id,company:row.company,name:row.unit,due:row.due,daysUntilDue:row.daysUntilDue,blocking:row.blocking??0,exceptions:row.exceptions??0}))
   .sort((a,b)=>(a.due??'9999').localeCompare(b.due??'9999')||a.id.localeCompare(b.id));
  return {kind,year,years,choice,canSelectAll,businessUnits,companies,context,figures,excluded,preparing,waiting,
   roles:[...roles].sort(),emptyReason:list.emptyReason};
 });
}
export type RewardDashboard=Awaited<ReturnType<typeof rewardDashboard>>;

/** Metadata only, from the original dated preparation audience. No raw unit/policy row is exposed. */
export function rewardPreparationNotices(ctx:SessionContext){return withRewardsTenant(ctx,tx=>tx.execute<{unitId:string;companyId:string;company:string;unit:string;cycle:string;expectedRelease:string|null}>(sql`select * from app.reward_preparation_notices()`));}

/* ------------------------------------------------------------------------------------------------------------------
 * Board b945f0cc: Off-cycle and Mid-year recommendations (docs/adr/2026-11-12-rewards-offcycle-company-balance.md).
 * ------------------------------------------------------------------------------------------------------------------ */
export type RewardOffcycleBalance={companyId:string;company:string;frozenCents:number;heldCents:number;consumedCents:number;availableCents:number};
export type RewardOffcycleRequest={id:string;kind:'adhoc'|'midyear';exception:boolean;status:string;returned:boolean;company:string;unit:string;effectiveFrom:string|null;due:string|null;daysUntilDue:number|null;people:number|null};
const OFFCYCLE_REQUEST_STATES=['draft','bg','gr','ctro','ec','approved'];
/** The Off-cycle side of the reviewer dashboard: the latest open off-cycle year in scope, each company's balance (one
 * set-based statement, aggregates only) and the viewer's requests with their status and due date. Requests about the
 * viewer are never listed. Drafts hold no budget. */
export type RewardOffcycleDashboard={cycle:{id:string;name:string;year:number}|null;balances:RewardOffcycleBalance[];requests:RewardOffcycleRequest[];
 canRaise:boolean;canConfigure:boolean;/** c0085e6b: the blocked window today falls in, or null. */blackout:{from:string;to:string}|null;midyearOpen:boolean;window:{from:string|null;to:string|null}|null};
export async function rewardOffcycleDashboard(ctx:SessionContext,companyIds:string[]):Promise<RewardOffcycleDashboard>{
 return withRewardsTenant(ctx,async tx=>{
  const today=todayInKualaLumpur();
  if(!companyIds.length)return{cycle:null,balances:[],requests:[],canRaise:false,canConfigure:false,blackout:rewardOffcycleBlockedWindow(null,today),midyearOpen:false,window:null};
  const scope=sql`ARRAY[${sql.join(companyIds.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[]`;
  // c0085e6b: the open year, the set-up authority and the stored blocked windows in one statement.
  const [head]=await tx.execute<{cycle:{id:string;name:string;year:number;midyearFrom:string|null;midyearTo:string|null}|null;allowed:boolean;rules:RewardOffcycleRules|null}>(sql`select
   (select to_jsonb(x) from (select c.id,c.name,c.year,y.midyear_from::text as "midyearFrom",y.midyear_to::text as "midyearTo"
    from reward_offcycle_year y join reward_cycle c on c.id=y.cycle_id and c.tenant_id=y.tenant_id
    where y.tenant_id=app.current_tenant_id() and exists(select 1 from reward_unit u where u.cycle_id=c.id and u.tenant_id=c.tenant_id and u.kind='annual' and u.status='posted' and u.company_id=any(${scope}))
    order by c.year desc,y.opened_at desc,c.id limit 1) x) as cycle,
   coalesce(app.reward_offcycle_config_allowed(),false) as allowed,app.reward_offcycle_rules(null,${today}::date) as rules`);
  const cycle=head?.cycle??null,whole={allowed:!!head?.allowed},blackout=rewardOffcycleBlockedWindow(head?.rules,today);
  if(!cycle)return{cycle:null,balances:[],requests:[],canRaise:false,canConfigure:whole.allowed,blackout,midyearOpen:false,window:null};
  const balances=await tx.execute<RewardOffcycleBalance>(sql`select b.company_id as "companyId",c.legal_name as company,b.frozen_cents::bigint::float8 as "frozenCents",b.held_cents::float8 as "heldCents",b.consumed_cents::float8 as "consumedCents",b.available_cents::float8 as "availableCents"
   from app.reward_offcycle_balances(${cycle.id}::uuid) b join company c on c.id=b.company_id and c.tenant_id=app.current_tenant_id() where b.company_id=any(${scope}) order by c.legal_name,b.company_id`);
  // The viewer's requests in this cycle: seat holder or creator, never a request about the viewer.
  const units=(await listRewardUnitsTx(tx,companyIds)).filter(u=>u.kind!=='annual'&&u.cycleId===cycle.id&&OFFCYCLE_REQUEST_STATES.includes(u.status));
  const ids=units.map(u=>u.id);
  const mine=ids.length?new Set((await tx.execute<{id:string}>(sql`select u.id::text as id from reward_unit u where u.tenant_id=app.current_tenant_id() and u.id=any(${rewardUuidArray(ids)})
   and (u.created_by=app.current_user_id() or exists(select 1 from app.reward_roles(u.id)))
   and not exists(select 1 from reward_entry e join employment m on m.id=e.employment_id and m.tenant_id=e.tenant_id where e.unit_id=u.id and e.tenant_id=u.tenant_id and m.person_id=${ctx.personId??null}::uuid)`)).map(r=>r.id)):new Set<string>();
  const exceptions=ids.length?new Set((await tx.execute<{id:string}>(sql`select id::text as id from reward_unit where tenant_id=app.current_tenant_id() and id=any(${rewardUuidArray(ids)}) and coalesce(offcycle->>'exceptionReason','')<>''`)).map(r=>r.id)):new Set<string>();
  const requests:RewardOffcycleRequest[]=units.filter(u=>mine.has(u.id)).map(u=>({id:u.id,kind:u.kind as 'adhoc'|'midyear',exception:exceptions.has(u.id),status:u.status,returned:!!u.returnedTo,company:u.company,unit:u.unit,effectiveFrom:u.effectiveFrom,due:u.due,daysUntilDue:u.daysUntilDue,people:u.people}))
   .sort((a,b)=>(a.due??'9999').localeCompare(b.due??'9999')||a.company.localeCompare(b.company)||a.id.localeCompare(b.id));
  const [raise]=await tx.execute<{allowed:boolean}>(sql`select exists(select 1 from reward_unit u where u.tenant_id=app.current_tenant_id() and u.cycle_id=${cycle.id}::uuid and u.kind='annual' and u.status='posted' and u.deleted_at is null and u.company_id=any(${scope})
   and exists(select 1 from app.reward_roles(u.id) r where r in('bu','bg','gr')) and app.reward_capability(u.id,'offcycle.raise')) as allowed`);
  const window={from:cycle.midyearFrom,to:cycle.midyearTo};
  return{cycle:{id:cycle.id,name:cycle.name,year:Number(cycle.year)},balances:[...balances].map(b=>({...b,frozenCents:Number(b.frozenCents),heldCents:Number(b.heldCents),consumedCents:Number(b.consumedCents),availableCents:Number(b.availableCents)})),
   requests,canRaise:!!raise?.allowed,canConfigure:whole.allowed,blackout,midyearOpen:offcycleMidyearOpen(window,today),window};
 });
}

/** The funding reviews (posted annual reviews of an open off-cycle year) the viewer may raise a request from. */
export async function rewardOffcycleSources(ctx:SessionContext,companyIds:string[]){
 return withRewardsTenant(ctx,async tx=>{
  if(!companyIds.length)return[];
  return [...await tx.execute<{id:string;company:string;unit:string;cycle:string;year:number}>(sql`select u.id::text as id,c.legal_name as company,coalesce(nullif(trim(b.label),''),b.name,b.code) as unit,y.name as cycle,y.year
   from reward_unit u join reward_cycle y on y.id=u.cycle_id and y.tenant_id=u.tenant_id join reward_offcycle_year o on o.cycle_id=y.id and o.tenant_id=y.tenant_id
   join company c on c.id=u.company_id and c.tenant_id=u.tenant_id join business_unit b on b.id=u.business_unit_id and b.tenant_id=u.tenant_id
   where u.tenant_id=app.current_tenant_id() and u.kind='annual' and u.status='posted' and u.deleted_at is null and u.company_id=any(ARRAY[${sql.join(companyIds.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[])
    and exists(select 1 from app.reward_roles(u.id) r where r in('bu','bg','gr')) and app.reward_capability(u.id,'offcycle.raise')
   order by y.year desc,c.legal_name,3,u.id limit 500`)];
 });
}

const offcycleYearInputSchema=z.object({cycleId:z.uuid(),expectedRevision:z.number().int().min(0),midyearFrom:isoDateSchema.nullable(),midyearTo:isoDateSchema.nullable()}).strict()
 .refine(v=>(v.midyearFrom===null)===(v.midyearTo===null)&&(!v.midyearFrom||!v.midyearTo||v.midyearFrom<=v.midyearTo),'Enter both mid-year window dates, the start on or before the end.');
/** Board c0085e6b: the off-cycle set-up authority is app.reward_offcycle_config_allowed (migration 8140): whole-group
 * Group Rewards set-up, or Group Rewards, CTRO or HR Admin for the whole group (app.reward_full_config_admin), never while
 * viewing as someone else. The definer re-checks it. */
async function requireOffcycleConfigTx(tx:Tx){
 const [row]=await tx.execute<{allowed:boolean}>(sql`select coalesce(app.reward_offcycle_config_allowed(),false) as allowed`);
 if(!row?.allowed)throw new RewardError('Off-cycle set-up is available to Group Rewards, HR Admin and CTRO for the whole group only.');
}
async function offcycleYearSummaryTx(tx:Tx,input:z.output<typeof offcycleYearInputSchema>){
 // c0085e6b: earlier reward years (a later year has a year-end review) are read-only; the definer refuses them too.
 // The fact comes from the section definer (reviews are row-secured; the set-up authority is already proven here).
 const [cycle]=await tx.execute<{name:string;year:number;earlier:boolean}>(sql`select w.name,w.year,coalesce((app.reward_offcycle_section(w.id)->>'earlier')::boolean,false) as earlier
  from reward_cycle w where w.id=${input.cycleId}::uuid and w.tenant_id=app.current_tenant_id()`);
 if(!cycle)throw new RewardError('Reward cycle not found.');
 if(cycle.earlier)throw new RewardError('Earlier reward years are read-only.');
 const current=await offcycleYearTx(tx,input.cycleId);
 if((current?.revision??0)!==input.expectedRevision)throw new RewardError('Off-cycle settings changed. Reload before saving.');
 if(!current){
  // The database function enforces the same rule; this gives the editor a plain refusal before the summary.
  const [ready]=await tx.execute<{value:{posted:number;open:number}|null}>(sql`select app.reward_offcycle_cycle_readiness(${input.cycleId}::uuid) as value`);
  if(!ready?.value||Number(ready.value.posted)===0||Number(ready.value.open)>0)throw new RewardError('Every year-end review must finish EC approval and the payroll hand-off before the off-cycle year opens.');
 }
 const window=(from:string|null,to:string|null)=>from&&to?`${from} – ${to}`:null;
 const lines=[...(!current?[{key:'state',label:'Off-cycle year',before:'Closed',after:'Open'}]:[]),
  ...(window(current?.midyearFrom??null,current?.midyearTo??null)!==window(input.midyearFrom,input.midyearTo)?[{key:'midyear',label:'Mid-year submission window',before:window(current?.midyearFrom??null,current?.midyearTo??null),after:window(input.midyearFrom,input.midyearTo)}]:[])];
 return rewardConfigSummary({area:'offcycle',itemLabel:`Off-cycle year · ${cycle.name}`,lines,affected:[],highImpact:[...(!current?['open-offcycle' as const]:[]),...(lines.some(l=>l.key==='midyear')?['offcycle-window' as const]:[])]});
}
/** "Review before saving" for opening the off-cycle year or changing the mid-year window. */
export async function previewRewardOffcycleYearSave(ctx:SessionContext,raw:unknown){
 const input=offcycleYearInputSchema.parse(raw);
 return withRewardsTenant(ctx,async tx=>{await requireOffcycleConfigTx(tx);const summary=await offcycleYearSummaryTx(tx,input);return{summary,digest:rewardConfigSummaryDigest(summary)};});
}
/** Board 60f1fdcd direct save: the reviewed summary, a reason and one change-log row; no second person. */
export async function saveRewardOffcycleYear(ctx:SessionContext,raw:unknown){
 const parsed=z.object({reason:z.string().max(4000).default(''),summaryDigest:z.string().nullable().optional()}).passthrough().parse(raw);
 const {reason:_reason,summaryDigest:_digest,...rest}=parsed;
 const input=offcycleYearInputSchema.parse(rest);
 return withRewardsTenant(ctx,async tx=>{
  await requireOffcycleConfigTx(tx);
  const summary=await offcycleYearSummaryTx(tx,input);
  if(!summary.changedCount)throw new RewardError('Nothing changed.');
  const reason=assertRewardConfigReviewed(summary,{reason:parsed.reason,digest:parsed.summaryDigest});
  const [row]=await tx.execute<{revision:number}>(sql`select app.reward_offcycle_year_save(${input.cycleId}::uuid,${input.expectedRevision},${input.midyearFrom}::date,${input.midyearTo}::date) as revision`);
  await recordRewardConfigChangeTx(tx,ctx,{area:'offcycle',action:input.expectedRevision===0?'opened':'saved',itemId:input.cycleId,itemLabel:summary.itemLabel,companyIds:[],versionRef:String(row.revision),reason,summary});
  // c0085e6b: opening tells each company's Company CEOs (app.reward_offcycle_opened_recipients): one notice per company
  // with a posted year-end review, read and written set-based (one statement each, whatever the number of companies).
  // The notice names the company and the budget year and links to its balance on Off-Cycle; no amount enters the
  // append-only event log (ADR-0030), the balance is read live there.
  if(input.expectedRevision===0){
   const companies=[...await tx.execute<{companyId:string;company:string;cycle:string;year:number;annualFrom:string|null}>(sql`select b.company_id::text as "companyId",co.legal_name as company,c.name as cycle,c.year,
     (select min(u.policy->>'effectiveFrom') from reward_unit u where u.tenant_id=c.tenant_id and u.cycle_id=c.id and u.kind='annual' and u.status='posted' and u.deleted_at is null) as "annualFrom"
    from reward_cycle c cross join lateral app.reward_offcycle_balances(c.id) b join company co on co.id=b.company_id and co.tenant_id=c.tenant_id
    where c.id=${input.cycleId}::uuid and c.tenant_id=app.current_tenant_id() order by co.legal_name,b.company_id`)];
   await appendEvents(tx,companies.map(c=>({tenantId:ctx.tenantId,aggregateType:'reward-cycle',aggregateId:input.cycleId,eventType:'reward-offcycle.opened',actor:actorOf(ctx),
    payload:{cycleId:input.cycleId,companyId:c.companyId,company:c.company,cycle:c.cycle,budgetYear:offcycleBudgetYear(Number(c.year),c.annualFrom)}})));
  }
  return{revision:row.revision};
 });
}

/** Public history boundary; consumers keep authorization and persistence behind the Rewards pack. */
export { rewardPersonHistory } from './person-history';
export type { RewardPersonHistoryRow } from './person-history';
export { previewRewardPersonHistoryImport, importRewardPersonHistory, rewardPersonHistoryImportProgress, latestRewardPersonHistoryImport, rewardHistoryUploadCompanies, REWARD_HISTORY_IMPORT_KIND } from './person-history-upload';
export { backfillRewardPersonHistory } from './person-history-backfill';
