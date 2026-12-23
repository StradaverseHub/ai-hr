/** Home's account-grained task sources in ONE statement (docs/adr/2026-11-10-home-request-read-scope.md, decisions 7 and 10).
 *
 * The Home Tasks card and the Summary count read every workflow owner of core/approvals-inbox.ts and Home's personal
 * owners (core/employee-home-tasks.ts). Each owner opened its own reads: about thirty statements per Home stream even
 * for someone with no work at all. Here every owner's section is one sub-select of a single statement, built next to
 * the owner it reproduces (the owner and the section share their SQL text), and evaluated in the caller's own session,
 * so row-level security, delegation, organisation scope and the self-approval ban are the owner's own:
 *  - decided in SQL: Leave and leave cancellations (one sub-select; the current step's approvers in order, leaveStepDecisionSql), the
 *    resignation and employment review headers, Attendance (frozen workflow decision functions, or
 *    decisionEmploymentAuthoritySql), Leave Credit and the Claims preview with its exact count;
 *  - the owner's rows, with the owner's TypeScript run on them: Notice acknowledgements, standard and OneHR feedback,
 *    the performance review queue, assessment and calibration work, Rewards (when no access observation is due) and the
 *    onboarding interpreter;
 *  - the owner's first transaction: Profile candidates, whose locked decision transaction still runs for them.
 * A section the statement cannot answer exactly returns `null` from its owner's `FromBundle` (or its projection throws)
 * and that owner alone runs itself, unchanged, in the same snapshot: a Leave or cancellation step whose `limit 1` rows
 * disagree, an alternate id spelled other than plain UUID text once trimmed, an unknown step kind or a named step naming nobody (the owner's own
 * error), an Attendance request whose frozen subject differs, a Rewards observation that is due (a write), a cycle,
 * policy or case id the owner's parse would refuse, a module gate that would refuse or an AI Centre activity. Without a
 * login, or when the principal proof fails, or when the statement itself fails, every owner runs exactly as before.
 *
 * Module entitlements stay the caller's decision (core/approvals-inbox.ts InboxModules): a module the caller did not
 * enable contributes no sub-select and no owner call. test/performance/home-manager-card-reads.test.ts compares every
 * section with its owner for each fixture person. Read only; never cached beyond one Home response. */
import {AsyncLocalStorage} from 'node:async_hooks';
import {sql,type SQL} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {executePrepared,genericPlanSettingsStatement} from '../db/prepared-read';
import {aiCentreActivity} from '../lib/ai/centre-activity';
import {todayInKualaLumpur} from '../lib/hr-date';
import {assertModuleGate} from './module-gate';
import {callerAdministeredCompaniesSql,callerOwnEmploymentIdsSql,type TaskCallerSql} from './approvals';
import {outsideLeaveFromJson,outsideLeaveWaitingJsonSql,pendingLeaveCancellationTaskMetadata,pendingLeaveDecisionTasksBundleSql,pendingLeaveTaskMetadata,
 pendingLeaveTasksFromBundle,pendingReplacementLeaveTaskBundleSql,pendingReplacementLeaveTasksFromBundle,type OutsideLeaveTask,type OutsideLeaveWaiting} from '../packs/leave/service';
import {pendingClaimTaskPreviewBundleSql,pendingClaimTaskPreviewFromBundle} from '../packs/claims/service';
import {pendingAttendanceTaskBundleSql,pendingAttendanceTasksFromBundle} from '../packs/attendance/service';
import {pendingProfileTaskBundleSql,pendingProfileCandidatesFromBundle} from './profile';
import {pendingResignationTaskBundleSql,pendingResignationTasksFromBundle} from './offboarding';
import {pendingReviewTaskBundleSql,pendingReviewTasksFromBundle} from './employment-review';
import {pendingNoticeAcknowledgementTaskBundleSql,pendingNoticeAcknowledgementTasksFromBundle} from './notice';
import {pendingPerformanceTasksBundleSql,pendingPerformanceTasksFromBundle,pendingStandardFeedbackTaskBundleSql,
 pendingStandardFeedbackTasksFromBundle,pendingOnehrFeedbackTaskBundleSql,pendingOnehrFeedbackTasksFromBundle} from '../packs/performance/service';
import {pendingRewardTasksBundleSql,pendingRewardTasksFromBundle} from '../packs/rewards/service';
import {onboardingAssignedTasksBundleSql,onboardingAssignedTasksFromBundle} from '../packs/lifecycle/service';
import type {AssignedApprovalMetadata,AssignedPersonalTaskMetadata,PackTaskItem} from '../lib/assigned-work';

/** The Home preview's claim page, exactly core/approvals-inbox.ts loadClaimTaskSource's preview. */
export const ACCOUNT_TASK_CLAIM_PREVIEW=25;
export type AccountTaskModules={attendance:boolean;claims:boolean;performance:boolean;rewards:boolean;lifecycle:boolean};

/** Each section's owner result, or null where that owner must run itself. A module the caller did not enable is the
 * owner's absence ([] / an empty claim page), exactly as core/approvals-inbox.ts treats it. */
export type AccountTaskBundle=Readonly<{
 /** The module flags and read this statement was built for; a consumer whose own differ reads its owners. */
 modules:AccountTaskModules;
 read:AccountTaskRead;
 leave:AssignedApprovalMetadata[]|null;
 /** core/approvals-inbox.ts loadDecisionHeaders' four owners. */
 cancellations:AssignedApprovalMetadata[]|null;
 resignations:AssignedApprovalMetadata[]|null;
 managerReviews:AssignedApprovalMetadata[]|null;
 hrReviews:AssignedApprovalMetadata[]|null;
 replacement:{id:string;personId:string;employee:string|null;createdAt:Date}[]|null;
 attendance:AssignedApprovalMetadata[]|null;
 /** The Profile owner's result where its first transaction found no candidate ([]); null otherwise. */
 profile:AssignedApprovalMetadata[]|null;
 /** The Profile owner's candidates (its first transaction), for its locked decision transaction
  * (core/profile.ts pendingProfileTasksFromCandidates); null where the owner must run whole. */
 profileCandidates:AssignedApprovalMetadata[]|null;
 notices:ReturnType<typeof pendingNoticeAcknowledgementTasksFromBundle>|null;
 performance:PackTaskItem[]|null;
 rewards:PackTaskItem[]|null;
 claims:{items:AssignedApprovalMetadata[];total:number}|null;
 standardFeedback:AssignedPersonalTaskMetadata[]|null;
 onehrFeedback:AssignedPersonalTaskMetadata[]|null;
 onboarding:AssignedPersonalTaskMetadata[]|null;
}>;

/** `companyIds`: each owner's own company filter (undefined: none, Home's whole account). `personal`: also Home's
 * personal owners (feedback, onboarding). `notices`: the Notice acknowledgement owner (the approvals-only lists skip it). */
export type AccountTaskRead=Readonly<{companyIds?:readonly string[];personal:boolean;notices:boolean}>;
export const HOME_ACCOUNT_TASK_READ:AccountTaskRead=Object.freeze({personal:true,notices:true});

const ownerReads=new AsyncLocalStorage<true>();
/** Every task owner inside `work` reads on its own, as before this statement existed. Equivalence proofs only. */
export function withOwnerTaskReads<T>(work:()=>Promise<T>):Promise<T>{return ownerReads.run(true,work);}

const gateOpen=(ctx:SessionContext,code:string)=>{try{assertModuleGate(ctx,code);return true;}catch{return false;}};

/** The account task statement's sections for one read: [name, sub-select] pairs, in the statement's order. A module
 * the caller did not enable, or whose gate or AI Centre check refuses, contributes no sub-select. */
export function accountTaskStatementSections(tx:Tx,ctx:SessionContext,modules:AccountTaskModules,read:AccountTaskRead=HOME_ACCOUNT_TASK_READ,
 caller:TaskCallerSql|undefined=accountTaskCaller(ctx)):[string,SQL][]{
 const companyIds=read.companyIds===undefined?undefined:[...read.companyIds],personal=read.personal;
 const {performance,rewards,lifecycle}=sectionGates(ctx);
 const none=sql`null::jsonb`,today=todayInKualaLumpur();
 return [
  ['leave_decisions',pendingLeaveDecisionTasksBundleSql(tx,ctx,companyIds,caller)],
  ['resignations',pendingResignationTaskBundleSql(tx,ctx,companyIds,caller)],
  ['manager_reviews',pendingReviewTaskBundleSql(tx,ctx,'manager',companyIds,caller)],
  ['hr_reviews',pendingReviewTaskBundleSql(tx,ctx,'hr',companyIds,caller)],
  ['replacement',pendingReplacementLeaveTaskBundleSql(ctx,companyIds,caller)],
  ['attendance',modules.attendance?pendingAttendanceTaskBundleSql(ctx,companyIds,caller):none],
  ['profile',pendingProfileTaskBundleSql(tx,ctx,companyIds)],
  ['notices',read.notices?pendingNoticeAcknowledgementTaskBundleSql(ctx,today):none],
  ['performance',modules.performance&&performance?pendingPerformanceTasksBundleSql(ctx,caller):none],
  ['rewards',modules.rewards&&rewards?pendingRewardTasksBundleSql(companyIds):none],
  ['claims',modules.claims?pendingClaimTaskPreviewBundleSql(ctx,ACCOUNT_TASK_CLAIM_PREVIEW,companyIds,caller):none],
  ['standard_feedback',personal&&modules.performance?pendingStandardFeedbackTaskBundleSql(ctx):none],
  ['onehr_feedback',personal&&modules.performance&&performance?pendingOnehrFeedbackTaskBundleSql(ctx):none],
  ['onboarding',personal&&modules.lifecycle&&lifecycle?onboardingAssignedTasksBundleSql(ctx):none],
 ];
}
/** The caller's own employments (core/approvals.ts callerOwnEmploymentIdsSql), read once for every section that tests an
 * employment against the caller's person. */
// A cast, not `= any(sub-select)`: the sub-select's one row is the array itself.
const ACCOUNT_TASK_OWN=sql`cast((select task_caller.own_ids from task_caller) as uuid[])`;
/** The statement's opening CTE, and what each section reads from it (accountTaskCaller). An HR role given for named
 * companies adds the companies it covers, read once: a section compares the company of the row's employee with them. */
export const accountTaskCallerSql=(ctx:SessionContext)=>{
 const companies=callerAdministeredCompaniesSql(ctx);
 return sql`task_caller as materialized (select ${callerOwnEmploymentIdsSql(ctx)} as own_ids${companies?sql`,${companies} as company_ids`:sql``})`;
};
export const accountTaskCaller=(ctx:SessionContext):TaskCallerSql=>({own:ACCOUNT_TASK_OWN,
 ...(callerAdministeredCompaniesSql(ctx)?{companies:sql`cast((select task_caller.company_ids from task_caller) as uuid[])`}:{})});
/** The statement itself: the assigned-work principal proof, then every section. */
export function accountTaskStatement(sections:readonly [string,SQL][],ctx:SessionContext):SQL{
 const person=ctx.personId??null;
 return sql`with ${accountTaskCallerSql(ctx)} select (app.principal_snapshot_current()
     and (${person}::uuid is null or app.is_self_person(${person}::uuid))) as principal,
    ${sql.join(sections.map(([name,section])=>sql`${section} as ${sql.raw(name)}`),sql`,\n`)}`;
}
// A gate or AI Centre check that the owner itself would run decides only that owner: it reads on its own.
const sectionGates=(ctx:SessionContext)=>({performance:gateOpen(ctx,'performance')&&!aiCentreActivity(ctx.tenantId),rewards:gateOpen(ctx,'rewards'),lifecycle:gateOpen(ctx,'lifecycle')});

/** One Home response's account task statement. Resolves null when the owners must read on their own. */
export async function readAccountTaskBundle(ctx:SessionContext,modules:AccountTaskModules,read:AccountTaskRead=HOME_ACCOUNT_TASK_READ):Promise<AccountTaskBundle|null>{
 if(ownerReads.getStore()||!ctx.userId||ctx.agent)return null;
 const companyIds=read.companyIds===undefined?undefined:[...read.companyIds],personal=read.personal;
 const {performance,rewards,lifecycle}=sectionGates(ctx);
 let row:Record<string,unknown>|undefined;
 try{
  row=await withTenant(ctx,async tx=>{
   // The Claims and Attendance owners scope this setting to their read for the same reason: JIT compile time. With it,
   // the statement's generic plan from its first call (db/prepared-read.ts genericPlanSettingsStatement).
   await tx.execute(sql.raw(genericPlanSettingsStatement()));
   const statement=accountTaskStatement(accountTaskStatementSections(tx,ctx,modules,read),ctx);
   // A named prepared statement (db/prepared-read.ts): it planned in 106-269 ms on every call on staging. A process keeps
   // only its first two texts (PREPARED_READ_TEXT_LIMITS), so the text of an HR role given for named companies, which few
   // people send, is sent unnamed: it must not take the place of an employee's or a group administrator's.
   const [result]=callerAdministeredCompaniesSql(ctx)?await tx.execute<Record<string,unknown>>(statement)
    :await executePrepared<Record<string,unknown>>(tx,statement,'account-tasks');
   return result;
  },{readOnlySnapshot:true});
 }catch{
  // The owners report their own failures (or succeed) exactly as before.
  return null;
 }
 if(row?.principal!==true)return null;
 const result=row;
 // A section whose projection refuses its rows is that owner's to report: it reads on its own.
 const decide=<T,>(read:()=>T|null):T|null=>{try{return read();}catch{return null;}};
 const module=<T,>(enabled:boolean,gate:boolean,read:()=>T|null,absent:T):T|null=>!enabled?absent:gate?decide(read):null;
 const profileCandidates=decide(()=>pendingProfileCandidatesFromBundle(result.profile));
 let onboarding:AssignedPersonalTaskMetadata[]|null=null;
 if(personal){
  if(!modules.lifecycle)onboarding=[];
  else if(lifecycle){try{onboarding=await onboardingAssignedTasksFromBundle(result.onboarding,ctx);}catch{onboarding=null;}}
 }
 return Object.freeze({
  modules:Object.freeze({...modules}),read:Object.freeze({...read,...(companyIds?{companyIds:Object.freeze(companyIds)}:{})}),
  leave:decide(()=>pendingLeaveTasksFromBundle((result.leave_decisions as {leave:unknown}).leave)),
  cancellations:decide(()=>pendingLeaveTasksFromBundle((result.leave_decisions as {cancellations:unknown}).cancellations)),
  resignations:decide(()=>pendingResignationTasksFromBundle(result.resignations)),
  managerReviews:decide(()=>pendingReviewTasksFromBundle(result.manager_reviews)),
  hrReviews:decide(()=>pendingReviewTasksFromBundle(result.hr_reviews)),
  replacement:decide(()=>pendingReplacementLeaveTasksFromBundle(result.replacement)),
  attendance:module(modules.attendance,true,()=>pendingAttendanceTasksFromBundle(result.attendance),[]),
  profile:profileCandidates&&profileCandidates.length===0?[]:null,
  profileCandidates,
  notices:read.notices?decide(()=>pendingNoticeAcknowledgementTasksFromBundle(result.notices)):[],
  performance:module(modules.performance,performance,()=>pendingPerformanceTasksFromBundle(result.performance,companyIds,ctx),[]),
  rewards:module(modules.rewards,rewards,()=>pendingRewardTasksFromBundle(result.rewards),[]),
  claims:module(modules.claims,true,()=>pendingClaimTaskPreviewFromBundle(result.claims),{items:[],total:0}),
  standardFeedback:personal?module(modules.performance,true,()=>pendingStandardFeedbackTasksFromBundle(result.standard_feedback),[]):null,
  onehrFeedback:personal?module(modules.performance,performance,()=>pendingOnehrFeedbackTasksFromBundle(result.onehr_feedback),[]):null,
  onboarding,
 });
}

/** What the web Approvals page needs to know about leave beyond the rows the viewer's own access lists, in one statement:
 *  - `decides`: the leave requests and leave cancellations the caller decides now, for the decide controls. The ids of
 *    pendingLeaveTaskMetadata(ctx) and pendingLeaveCancellationTaskMetadata(ctx), read through the Home bundle's own leave
 *    section. Null when not asked for (an administrator, or a page that already holds the answer).
 *  - `outside`: the requests that wait for the caller and whose employee they cannot see otherwise (migration 10420), with
 *    the approved fields; `only` narrows them to one.
 * A section the statement cannot answer exactly, or a principal it does not prove, is its owner's to read (or to refuse),
 * as in readAccountTaskBundle. */
export async function approvalsLeaveTurn(ctx:SessionContext,read:{decisions:boolean;only?:{task:OutsideLeaveTask;id:string}}):Promise<{
 decides:{leave:ReadonlySet<string>;cancellations:ReadonlySet<string>}|null;outside:OutsideLeaveWaiting}>{
 const row=await withTenant(ctx,async tx=>{
  const sections:[string,SQL][]=[['outside_leave',outsideLeaveWaitingJsonSql(read.only)]];
  if(read.decisions)sections.push(['leave_decisions',pendingLeaveDecisionTasksBundleSql(tx,ctx,undefined,accountTaskCaller(ctx))]);
  const [found]=await tx.execute<Record<string,unknown>>(accountTaskStatement(sections,ctx));
  return found;
 });
 const proven=row?.principal===true;
 const outside=proven?outsideLeaveFromJson(row.outside_leave):{requests:[],cancellations:[]};
 if(!read.decisions)return {decides:null,outside};
 const decided=proven?row.leave_decisions as {leave:unknown;cancellations:unknown}:null;
 const leave=(decided&&pendingLeaveTasksFromBundle(decided.leave))??await pendingLeaveTaskMetadata(ctx);
 const cancellations=(decided&&pendingLeaveTasksFromBundle(decided.cancellations))??await pendingLeaveCancellationTaskMetadata(ctx);
 return {decides:{leave:new Set(leave.map(item=>item.id)),cancellations:new Set(cancellations.map(item=>item.id))},outside};
}
