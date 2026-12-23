/**
 * The Leave pack's change steps (AI-native rebuild, slice S3a part 2 — docs/adr/2026-12-14-ai-native-rebuild.md,
 * "S1 changes the checkpoint needs").
 *
 * A change contract in ./tools.ts has no `call`: it runs only through the checkpoint (core/checkpoint), which reaches
 * these steps through the contract kernel's invokeChangeTx, in the checkpoint's own transaction, as the caller:
 *  - lock     the owner's own lock, in the owner's mode. Confirm takes it before anything else; prepare never does.
 *             A request that cannot be found is left to the preview, which refuses it.
 *  - preview  what the change would do, under this caller: the card's review, a digest of everything the card shows
 *             except what only the person types, the company, the subject and any live fact. Reads only, and never
 *             takes Access exclusively (prepare holds it shared). A refusal is an answer with a code, not an error.
 *  - commit   the owner's write, after the checkpoint compared a fresh preview with the reviewed digest. The step
 *             checks the digest again itself where the owner's own source digest differs from it.
 *  - reconcile the outcome of a receipt now, read back, for a card whose response was lost.
 *
 * Every write is the owner's own function, as the caller, in the checkpoint's transaction:
 *  - leave.cancel_own_request and leave.edit_own_request: the ADR-0151 own-leave source adapters
 *    (core/assistant-actions/own-leave-change-source.ts), which re-read and lock the request and require the reviewed
 *    values unchanged;
 *  - leave.decide_request: the reviewed decision source (prepareReviewedLeaveDecisionTx, decideReviewedLeaveTx);
 *  - leave.apply: requestLeave in the given transaction;
 *  - leave.request_cancellation: requestLeaveCancellation in the given transaction;
 *  - leave.set_team_minimum (slice S3b): setLeaveTeamMinimumTx, the company setting's owner, in the given transaction.
 *
 * Phase 0 keeps each change to what a card can show faithfully; everything else answers `use_leave_page`:
 *  - apply is for the caller's own employment only (an administrator applying for someone else uses the Leave page),
 *    and refuses a type that needs a document, a split, unpaid days or an application rule that would change it;
 *  - request_cancellation refuses a leave type that cancels approved leave without an approver, so nothing takes
 *    effect before a person decides; and leave that is split, part-day or has unpaid days;
 *  - decide_request answers only when the caller decides the current step (the same SQL as the Approvals task list);
 *    a step that list itself defers answers `use_approvals_page`. The decision and the rejection reason are the
 *    person's (ADR-0151), typed on the card: the lock step, which runs at confirm only, refuses a confirm without one.
 *
 * Human inputs (a reason, a remark, a decision) never reach a digest here: the model never gives them, and the person
 * types them after the review was drawn.
 */
import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {lockAccessConfigurationTx} from '../../core/access-configuration-lock';
import {
 OwnLeaveChangeUnavailable,confirmOwnLeaveCancellationSourceTx,confirmOwnLeaveEditSourceTx,prepareOwnLeaveCancellationSourceTx,
 prepareOwnLeaveEditSourceTx,reconcileOwnLeaveCancellationSourceTx,reconcileOwnLeaveEditSourceTx,withOwnLeaveChangeSubjectTx,
} from '../../core/assistant-actions/own-leave-change-source';
import type {GenericOwnSubject} from '../../core/assistant-actions/generic-own-review-store';
import {ToolChangeInputError,ToolChangeRefusedError,type ToolChangePreview,type ToolChangeReceipt,type ToolChangeSteps,type ToolChangeSubject} from '../../core/tool-contract';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {isAdmin} from '../../lib/authz-model';
import {resolveEssView} from '../../core/ess-view';
import {myDecidingEmploymentIdTx} from '../../core/read';
import {
 LeaveTeamMinimumError,cancelApprovedSettingOf,cancelDateRefusal,decideReviewedLeaveTx,leaveStepDecisionSql,leaveSubjectFactsSql,lockLeaveDependenciesWaitTx,
 lockLeaveRequestDependenciesTx,prepareReviewedLeaveDecisionTx,previewLeaveDeduction,previewLeaveTeamMinimumTx,requestLeave,requestLeaveCancellation,
 setLeaveTeamMinimumTx,
} from './service';

// ── Shared ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Canonical JSON: keys sorted at every level, no undefined, finite numbers only. */
function canonical(value:unknown):string{
 if(value===null||typeof value==='boolean'||typeof value==='string')return JSON.stringify(value);
 if(typeof value==='number'){if(!Number.isFinite(value))throw new TypeError('Not canonical JSON.');return JSON.stringify(value);}
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(typeof value==='object'){
  const record=value as Record<string,unknown>;
  return '{'+Object.keys(record).filter(key=>record[key]!==undefined).sort().map(key=>JSON.stringify(key)+':'+canonical(record[key])).join(',')+'}';
 }
 throw new TypeError('Not canonical JSON.');
}
const digest=(...parts:unknown[])=>createHash('sha256').update(canonical(parts),'utf8').digest('hex');
/** Who the digest was drawn for: a review is one person's. */
const callerOf=(ctx:SessionContext)=>({tenantId:ctx.tenantId,userId:ctx.userId??null,personId:ctx.personId??null});
const requestSubject=(id:string|null,employmentId:string|null):ToolChangeSubject=>
 ({kind:'leave_request',id:id?.toLowerCase()??null,employmentId:employmentId?.toLowerCase()??null});
const refused=(code:string,companyId:string|null=null,subject:ToolChangeSubject|null=null):ToolChangePreview=>({allowed:false,code,companyId,subject});
/** The request changed between the review and the write. */
const changed=()=>new ToolChangeRefusedError('changed');
const NOT_FOUND='leave request not found (or not visible)';
/** The owner's request lock (Access exclusive, the subject's leave dependencies). A request the caller cannot see is
 * left to the preview that follows, which refuses it. */
async function lockRequest(tx:Tx,ctx:SessionContext,leaveRequestId:string){
 try{await lockLeaveRequestDependenciesTx(tx,ctx,leaveRequestId);}
 catch(error){if(error instanceof Error&&error.message===NOT_FOUND)return;throw error;}
}
const rowsOf=<T>(rows:unknown)=>rows as T[];
const isDay=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value);

// ── leave.cancel_own_request and leave.edit_own_request: the ADR-0151 own-leave sources ──────────────────────────

/** The source adapters' own refusal ("use the Leave form") becomes the step's answer. */
async function ownPreview(tx:Tx,ctx:SessionContext,leaveRequestId:string,work:(fresh:SessionContext,own:GenericOwnSubject)=>Promise<ToolChangePreview>){
 try{return await withOwnLeaveChangeSubjectTx(tx,ctx,leaveRequestId,work);}
 catch(error){if(error instanceof OwnLeaveChangeUnavailable)return refused('use_leave_page');throw error;}
}
async function ownCommit(tx:Tx,ctx:SessionContext,leaveRequestId:string,work:(fresh:SessionContext,own:GenericOwnSubject)=>Promise<ToolChangeReceipt>){
 try{return await withOwnLeaveChangeSubjectTx(tx,ctx,leaveRequestId,work);}
 catch(error){if(error instanceof OwnLeaveChangeUnavailable)throw new ToolChangeRefusedError('use_leave_page');throw error;}
}
type SourceReference={subjectId:string;eventId:string;employmentId:string};
async function ownReconcile(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt,read:(tx:Tx,fresh:SessionContext,reference:SourceReference)=>Promise<unknown>){
 const subjectId=receipt.subject.id,employmentId=receipt.subject.employmentId,eventId=receipt.eventId;
 if(!subjectId||!employmentId||!eventId)throw new ToolChangeRefusedError('use_leave_page');
 return ownCommitRead(tx,ctx,subjectId,fresh=>read(tx,fresh,{subjectId,eventId,employmentId}));
}
async function ownCommitRead<T>(tx:Tx,ctx:SessionContext,leaveRequestId:string,work:(fresh:SessionContext)=>Promise<T>):Promise<T>{
 try{return await withOwnLeaveChangeSubjectTx(tx,ctx,leaveRequestId,fresh=>work(fresh));}
 catch(error){if(error instanceof OwnLeaveChangeUnavailable)throw new ToolChangeRefusedError('use_leave_page');throw error;}
}

type CancelOwnInput={leaveRequestId:string};
const cancelHuman=(own:GenericOwnSubject)=>({action:'leave.cancel' as const,contractVersion:1 as const,employmentId:own.employmentId,
 leaveRequestId:own.subjectId,cancel:true as const});
const cancelDigest=(sourceDigest:string)=>digest('leave.cancel_own_request:v1',sourceDigest);
/** Withdraw the caller's own pending plain request (cancelOwnLeaveTx through the own-leave source). */
export const CANCEL_OWN_REQUEST_STEPS:ToolChangeSteps<CancelOwnInput>=Object.freeze({
 lock:(tx:Tx,ctx:SessionContext,input:CancelOwnInput)=>lockRequest(tx,ctx,input.leaveRequestId),
 preview:(tx:Tx,ctx:SessionContext,input:CancelOwnInput)=>ownPreview(tx,ctx,input.leaveRequestId,async(fresh,own)=>{
  const source=await prepareOwnLeaveCancellationSourceTx(tx,fresh,cancelHuman(own));
  return {allowed:true,review:source.review,reviewedDigest:cancelDigest(source.reviewedDigest),companyId:own.companyId,
   subject:requestSubject(own.subjectId,own.employmentId),subjectIsCaller:true};
 }),
 commit:(tx:Tx,ctx:SessionContext,input:CancelOwnInput,reviewed:Readonly<{reviewedDigest:string}>)=>ownCommit(tx,ctx,input.leaveRequestId,async(fresh,own)=>{
  const human=cancelHuman(own),source=await prepareOwnLeaveCancellationSourceTx(tx,fresh,human);
  if(cancelDigest(source.reviewedDigest)!==reviewed.reviewedDigest)throw changed();
  const done=await confirmOwnLeaveCancellationSourceTx(tx,fresh,human,source.reviewedDigest);
  return {kind:'leave_request_withdrawn',targetId:own.subjectId,eventId:done.eventId,subject:requestSubject(own.subjectId,own.employmentId)};
 }),
 reconcile:(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt)=>ownReconcile(tx,ctx,receipt,reconcileOwnLeaveCancellationSourceTx),
});

type EditOwnInput={leaveRequestId:string;startDate:string;endDate:string;reason?:string;employeeRemark?:string};
const editHuman=(own:GenericOwnSubject,input:EditOwnInput)=>({action:'leave.edit' as const,contractVersion:1 as const,employmentId:own.employmentId,
 leaveRequestId:own.subjectId,startDate:input.startDate,endDate:input.endDate,
 ...(input.reason===undefined?{}:{reason:input.reason}),...(input.employeeRemark===undefined?{}:{employeeRemark:input.employeeRemark})});
type EditReview=Awaited<ReturnType<typeof prepareOwnLeaveEditSourceTx>>['review'];
/** The new reason and remark are the person's and are left out; the request as it is now is in. */
const editDigest=(review:EditReview)=>digest('leave.edit_own_request:v1',review.before,
 {startDate:review.after.startDate,endDate:review.after.endDate,days:review.after.days});
/** Move the dates of (and reword) the caller's own pending plain full-day request, on the same leave type. */
export const EDIT_OWN_REQUEST_STEPS:ToolChangeSteps<EditOwnInput>=Object.freeze({
 lock:(tx:Tx,ctx:SessionContext,input:EditOwnInput)=>lockRequest(tx,ctx,input.leaveRequestId),
 preview:(tx:Tx,ctx:SessionContext,input:EditOwnInput)=>ownPreview(tx,ctx,input.leaveRequestId,async(fresh,own)=>{
  if(input.startDate>input.endDate)return refused('date_invalid',own.companyId,requestSubject(own.subjectId,own.employmentId));
  const source=await prepareOwnLeaveEditSourceTx(tx,fresh,editHuman(own,input));
  return {allowed:true,review:source.review,reviewedDigest:editDigest(source.review),companyId:own.companyId,
   subject:requestSubject(own.subjectId,own.employmentId),subjectIsCaller:true};
 }),
 commit:(tx:Tx,ctx:SessionContext,input:EditOwnInput,reviewed:Readonly<{reviewedDigest:string}>)=>ownCommit(tx,ctx,input.leaveRequestId,async(fresh,own)=>{
  const human=editHuman(own,input),source=await prepareOwnLeaveEditSourceTx(tx,fresh,human);
  if(editDigest(source.review)!==reviewed.reviewedDigest)throw changed();
  const done=await confirmOwnLeaveEditSourceTx(tx,fresh,human,source.reviewedDigest);
  return {kind:'leave_request_edited',targetId:own.subjectId,eventId:done.eventId,subject:requestSubject(own.subjectId,own.employmentId)};
 }),
 reconcile:(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt)=>ownReconcile(tx,ctx,receipt,reconcileOwnLeaveEditSourceTx),
});

// ── leave.decide_request ─────────────────────────────────────────────────────────────────────────────────────────

type DecideInput={leaveRequestId:string;decision?:'approved'|'rejected';rejectReason?:string};
type DecideRow={leaveRequestId:string;employmentId:string;companyId:string;status:string;requestVersion:string;stepVersions:unknown;stepId:string|null;
 leaveTypeName:string;startDate:string;endDate:string;days:string;durationType:string;decision:string};
const DECIDE='leave.decide_request';
/** The request, its current step and whether this caller decides it, in one statement: the Approvals task list's own
 * SQL (leaveSubjectFactsSql, leaveStepDecisionSql) for one request. No lock: prepare holds Access shared only. */
async function decideFacts(tx:Tx,ctx:SessionContext,leaveRequestId:string):Promise<DecideRow|undefined>{
 const subject=sql`decide_request.employment_id`,task=sql`'leave.application'::text`;
 const facts={self:sql`decide_subject.self`,canDecide:sql`decide_subject.can_decide`};
 const step=leaveStepDecisionSql(ctx,facts,subject,{kind:sql`decide_current.approver_kind`,approver:sql`decide_current.approver_employment_id`,
  alternates:sql`decide_current.approver_alternates`},task);
 const rows=await tx.execute(sql`select decide_request.id::text as "leaveRequestId",decide_request.employment_id::text as "employmentId",
   decide_owner.company_id::text as "companyId",decide_request.status::text as status,decide_request.xmin::text as "requestVersion",
   (select jsonb_agg(jsonb_build_array(version_step.id,version_step.xmin::text) order by version_step.step_index,version_step.id)
     from public.leave_approval_step version_step where version_step.leave_request_id=decide_request.id) as "stepVersions",
   decide_current.id::text as "stepId",decide_type.name as "leaveTypeName",to_char(decide_request.start_date,'YYYY-MM-DD') as "startDate",
   to_char(decide_request.end_date,'YYYY-MM-DD') as "endDate",decide_request.days::text as days,decide_request.duration_type as "durationType",
   case when decide_request.status<>'pending' then 'not_pending'
    when decide_current.id is null and decide_chain.present then 'skip'
    when decide_current.id is null then case when ${facts.canDecide} then 'allow' else 'refuse' end
    else ${step} end as decision
  from public.leave_request decide_request
  join public.leave_type decide_type on decide_type.id=decide_request.leave_type_id and decide_type.tenant_id=decide_request.tenant_id
  cross join lateral (select subject_row.company_id from app.delegated_approval_subject(decide_request.employment_id,'leave','leave.application') subject_row) decide_owner
  cross join lateral (select exists(select 1 from public.leave_approval_step chain where chain.leave_request_id=decide_request.id) as present) decide_chain
  left join lateral (select current_step.id,current_step.approver_kind,current_step.approver_employment_id,current_step.approver_alternates
    from public.leave_approval_step current_step where current_step.leave_request_id=decide_request.id and current_step.status='pending'
    order by current_step.step_index,current_step.id limit 1) decide_current on true
  cross join lateral ${leaveSubjectFactsSql(ctx,subject,task)} decide_subject
  where decide_request.id=${leaveRequestId}::uuid and decide_request.tenant_id=${ctx.tenantId}::uuid`);
 return rowsOf<DecideRow>(rows)[0];
}
const decideInputIssue=(path:string,message:string)=>new ToolChangeInputError(DECIDE,Object.freeze([Object.freeze({path,code:'required',message})]));
/** Decide the current step of a leave request the caller decides, with the person's own decision. */
export const DECIDE_REQUEST_STEPS:ToolChangeSteps<DecideInput>=Object.freeze({
 async lock(tx:Tx,ctx:SessionContext,input:DecideInput){
  // Confirm only: the decision, and a reason for a rejection, are the person's, typed on the card.
  if(input.decision===undefined)throw decideInputIssue('decision','The person decides.');
  if(input.decision==='rejected'&&!input.rejectReason?.trim())throw decideInputIssue('rejectReason','A rejection needs the person\'s reason.');
  await lockRequest(tx,ctx,input.leaveRequestId);
 },
 async preview(tx:Tx,ctx:SessionContext,input:DecideInput):Promise<ToolChangePreview>{
  const row=await decideFacts(tx,ctx,input.leaveRequestId);
  if(!row)return refused('request_not_found');
  const subject=requestSubject(row.leaveRequestId,row.employmentId);
  if(row.decision==='not_pending')return refused('not_pending',row.companyId,subject);
  if(row.decision==='refuse'||row.decision==='skip')return refused('not_your_decision',row.companyId,subject);
  if(row.decision!=='allow')return refused('use_approvals_page',row.companyId,subject);
  const review={leaveRequestId:row.leaveRequestId,leaveTypeName:row.leaveTypeName,startDate:row.startDate,endDate:row.endDate,days:Number(row.days),
   durationType:row.durationType};
  return {allowed:true,review,companyId:row.companyId,subject,subjectIsCaller:false,
   reviewedDigest:digest('leave.decide_request:v1',callerOf(ctx),{requestVersion:row.requestVersion,stepVersions:row.stepVersions,stepId:row.stepId},review)};
 },
 async commit(tx:Tx,ctx:SessionContext,input:DecideInput){
  const decision=input.decision;
  if(decision!=='approved'&&decision!=='rejected')throw new ToolChangeRefusedError('decision_required');
  const [current]=rowsOf<{stepId:string|null}>(await tx.execute(sql`select (select step.id::text from public.leave_approval_step step
    where step.leave_request_id=request.id and step.status='pending' order by step.step_index,step.id limit 1) as "stepId"
   from public.leave_request request where request.id=${input.leaveRequestId}::uuid and request.tenant_id=${ctx.tenantId}::uuid`));
  if(!current)throw changed();
  const selection={leaveRequestId:input.leaveRequestId,currentStepId:current.stepId,decision,rejectReason:decision==='rejected'?input.rejectReason?.trim()??null:null};
  const prepared=await prepareReviewedLeaveDecisionTx(tx,ctx,selection);
  // The confirming approver or delegate is the recorded decider, resolved as /approvals resolves it.
  const decider=await myDecidingEmploymentIdTx(tx,ctx);
  const reference=await decideReviewedLeaveTx(tx,ctx,selection,prepared.reviewedDigest,decider);
  return {kind:'leave_request_decided',targetId:input.leaveRequestId,eventId:reference.decisionEventId,
   subject:requestSubject(input.leaveRequestId,reference.employmentId)};
 },
 async reconcile(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt){
  const [row]=rowsOf<{status:string;recorded:boolean}>(await tx.execute(sql`select request.status::text as status,
    exists(select 1 from public.domain_event event where event.id=${receipt.eventId}::uuid and event.tenant_id=request.tenant_id
     and event.aggregate_id=request.id and event.actor_id=${ctx.userId??null}::uuid) as recorded
   from public.leave_request request where request.id=${receipt.targetId}::uuid and request.tenant_id=${ctx.tenantId}::uuid`));
  return row?{status:row.status,recorded:row.recorded}:null;
 },
});

// ── leave.apply ──────────────────────────────────────────────────────────────────────────────────────────────────

type ApplyInput={employmentId:string;leaveTypeId:string;startDate:string;endDate:string;durationType?:'full_day'|'half_day_am'|'half_day_pm';
 halfDayEdge?:'first'|'last'|'both';reason?:string;employeeRemark?:string};
type ApplyRow={companyId:string;self:boolean;typeFound:boolean;paid:boolean;requiresDocument:boolean;remarkRequired:boolean;leaveTypeName:string|null;archived:boolean;
 essViewConfig:Record<string,boolean>|null};
/** Apply for leave on the caller's own employment (requestLeave in the checkpoint's transaction). */
export const APPLY_STEPS:ToolChangeSteps<ApplyInput>=Object.freeze({
 // requestLeave's own locks, in its order: Access shared, then the leave dependencies of the employment.
 async lock(tx:Tx,ctx:SessionContext,input:ApplyInput){
  await lockAccessConfigurationTx(tx,ctx.tenantId);
  await lockLeaveDependenciesWaitTx(tx,ctx.tenantId,[input.employmentId]);
 },
 async preview(tx:Tx,ctx:SessionContext,input:ApplyInput):Promise<ToolChangePreview>{
  const [row]=rowsOf<ApplyRow>(await tx.execute(sql`select employment.company_id::text as "companyId",app.is_self_person(employment.person_id) as self,
    leave_type.id is not null as "typeFound",coalesce(leave_type.paid,false) as paid,coalesce(leave_type.requires_document,false) as "requiresDocument",
    coalesce(leave_type.employee_remark_required,false) as "remarkRequired",leave_type.name as "leaveTypeName",leave_type.archived_at is not null as archived,
    leave_type.ess_view_config as "essViewConfig"
   from public.employment employment
   left join public.leave_type leave_type on leave_type.id=${input.leaveTypeId}::uuid and leave_type.tenant_id=employment.tenant_id
   where employment.id=${input.employmentId}::uuid and employment.tenant_id=${ctx.tenantId}::uuid`));
  // Phase 0: the caller's own employment only. An administrator applies for someone else on the Leave page.
  if(!row||row.self!==true)return refused('own_leave_only');
  const subject=requestSubject(null,input.employmentId);
  if(!row.typeFound||row.archived)return refused('leave_type_unavailable',row.companyId,subject);
  if(row.requiresDocument)return refused('use_leave_page',row.companyId,subject);
  const durationType=input.durationType??'full_day',today=todayInKualaLumpur();
  // b19e17cd: the half days on the first and last dates, when the step proposes any. requestLeave decides at confirm; an
  // absent one keeps the card, its review and its digest exactly as before.
  const edge=input.halfDayEdge?{halfDayEdge:input.halfDayEdge}:{};
  // requestLeave refuses an ordinary employee a later leave year than today's (LeaveYearNotOpenError, core/leave.ts), so
  // a card would only be refused at confirm: the person goes to the Leave page instead.
  if(Number(input.startDate.slice(0,4))>Number(today.slice(0,4))&&!isAdmin(ctx))return refused('use_leave_page',row.companyId,subject);
  const preview=await previewLeaveDeduction(ctx,{employmentId:input.employmentId,leaveTypeId:input.leaveTypeId,startDate:input.startDate,endDate:input.endDate,
   durationType,...edge,today,includeAvailableBalance:true,includeHolidayWarnings:true},tx);
  if(!Number.isFinite(preview.days)||preview.days<=0)return refused('no_days_in_range',row.companyId,subject);
  // A half day on a date this type does not count is refused at submission (D2); the Leave form explains it.
  if(preview.halfDayEdgeNotWorkingDay?.length)return refused('use_leave_page',row.companyId,subject);
  // Splits, unpaid portions and application rules are the Leave form's to explain; a card cannot show them faithfully.
  if(preview.isEmergencySplit||(preview.unpaidDays??0)>0||(preview.overrides?.length??0)>0)return refused('use_leave_page',row.companyId,subject);
  // Days the available balance does not cover are the Leave form's to explain, as the old candidate sent them there.
  if(!(typeof preview.availableBalance==='number'&&preview.availableBalance>=preview.days))return refused('use_leave_page',row.companyId,subject);
  // The figures the leave type's employee view hides (ess_view_config "available") are not kept for the card, as the
  // old cards hid them (own-leave-candidate.ts, own-leave-apply-form.ts). The digest still covers them, so a balance
  // that moves after the card is drawn makes it stale whether or not the card shows it.
  const figures={balanceAvailable:preview.balanceAvailable,balanceAfter:preview.balanceAfter,availableBalance:preview.availableBalance,
   availableAfter:preview.availableAfter};
  const shown=resolveEssView(row.essViewConfig).available;
  const review={leaveTypeName:row.leaveTypeName,startDate:input.startDate,endDate:input.endDate,durationType,...edge,days:preview.days,
   ...(shown?figures:{balanceAvailable:null,balanceAfter:null,availableBalance:null,availableAfter:null}),
   hasHalfScheduleDate:preview.hasHalfScheduleDate,holidayWarnings:preview.holidayWarnings??[],paid:row.paid,remarkRequired:row.remarkRequired};
  return {allowed:true,review,companyId:row.companyId,subject,subjectIsCaller:true,
   reviewedDigest:digest('leave.apply:v1',callerOf(ctx),{employmentId:input.employmentId.toLowerCase(),leaveTypeId:input.leaveTypeId.toLowerCase(),
    startDate:input.startDate,endDate:input.endDate,durationType,...edge},{...review,...figures},today),
   // Leave of an unpaid type lowers the person's pay.
   ...(row.paid?{}:{live:{movesMoney:true as const}})};
 },
 async commit(tx:Tx,ctx:SessionContext,input:ApplyInput,reviewed:Readonly<{review:unknown}>){
  const days=(reviewed.review as {days?:unknown}|null)?.days;
  const done=await requestLeave(ctx,{employmentId:input.employmentId,leaveTypeId:input.leaveTypeId,startDate:input.startDate,endDate:input.endDate,
   durationType:input.durationType??'full_day',...(input.halfDayEdge?{halfDayEdge:input.halfDayEdge}:{}),reason:input.reason,employeeRemark:input.employeeRemark,today:todayInKualaLumpur()},tx);
  if(done.parentGroupId!==null||done.days!==days)throw changed();
  const [event]=rowsOf<{id:string}>(await tx.execute(sql`select event.id::text as id from public.domain_event event
   where event.tenant_id=${ctx.tenantId}::uuid and event.aggregate_type='leave-request' and event.aggregate_id=${done.leaveRequestId}::uuid
    and event.event_type='leave-request.submitted' order by event.occurred_at desc,event.id desc limit 1`));
  return {kind:'leave_request_submitted',targetId:done.leaveRequestId,eventId:event?.id??null,subject:requestSubject(done.leaveRequestId,input.employmentId)};
 },
 async reconcile(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt){
  const [row]=rowsOf<{status:string}>(await tx.execute(sql`select request.status::text as status from public.leave_request request
   where request.id=${receipt.targetId}::uuid and request.tenant_id=${ctx.tenantId}::uuid`));
  return row?{status:row.status}:null;
 },
});

// ── leave.request_cancellation ───────────────────────────────────────────────────────────────────────────────────

type CancellationInput={leaveRequestId:string;cancelDates:string[];reason?:string};
type CancellationRow={leaveRequestId:string;employmentId:string;companyId:string;self:boolean;status:string;durationType:string;grouped:boolean;
 unpaidDays:string;startDate:string;endDate:string;days:string;version:string;leaveTypeName:string;role:string|null;code:string|null;
 employeeCancelApproved:boolean;cancelNoticeDays:number;cancelAutoApprove:boolean;cancelNotify:boolean};
/** Ask for dates of the caller's own approved leave back (requestLeaveCancellation in the checkpoint's transaction). */
export const REQUEST_CANCELLATION_STEPS:ToolChangeSteps<CancellationInput>=Object.freeze({
 lock:(tx:Tx,ctx:SessionContext,input:CancellationInput)=>lockRequest(tx,ctx,input.leaveRequestId),
 async preview(tx:Tx,ctx:SessionContext,input:CancellationInput):Promise<ToolChangePreview>{
  const [row]=rowsOf<CancellationRow>(await tx.execute(sql`select request.id::text as "leaveRequestId",request.employment_id::text as "employmentId",
    employment.company_id::text as "companyId",app.is_self_person(employment.person_id) as self,request.status::text as status,
    request.duration_type as "durationType",request.parent_group_id is not null as grouped,coalesce(request.unpaid_days,0)::text as "unpaidDays",
    to_char(request.start_date,'YYYY-MM-DD') as "startDate",to_char(request.end_date,'YYYY-MM-DD') as "endDate",request.days::text as days,
    request.xmin::text as version,leave_type.name as "leaveTypeName",leave_type.role,leave_type.code,
    leave_type.employee_cancel_approved as "employeeCancelApproved",leave_type.cancel_notice_days as "cancelNoticeDays",
    leave_type.cancel_auto_approve as "cancelAutoApprove",leave_type.cancel_notify as "cancelNotify"
   from public.leave_request request
   join public.employment employment on employment.id=request.employment_id and employment.tenant_id=request.tenant_id
   join public.leave_type leave_type on leave_type.id=request.leave_type_id and leave_type.tenant_id=request.tenant_id
   where request.id=${input.leaveRequestId}::uuid and request.tenant_id=${ctx.tenantId}::uuid`));
  if(!row)return refused('request_not_found');
  const subject=requestSubject(row.leaveRequestId,row.employmentId);
  // requestLeaveCancellation's own gates, read ahead so the card says no before the person confirms.
  if(row.self!==true)return refused('not_own_request',row.companyId,subject);
  if(row.status!=='approved')return refused('not_approved',row.companyId,subject);
  if(row.durationType!=='full_day'||row.grouped||Number(row.unpaidDays)>0)return refused('use_leave_page',row.companyId,subject);
  const setting=cancelApprovedSettingOf(row);
  if(!setting.allowed)return refused('cancellation_not_allowed',row.companyId,subject);
  // Phase 0: a type that gives approved leave back without an approver would take effect at confirm; the Leave page.
  if(setting.autoApprove)return refused('use_leave_page',row.companyId,subject);
  const cancelDates=[...new Set(input.cancelDates)].sort();
  if(cancelDates.some(day=>!isDay(day)||day<row.startDate||day>row.endDate))return refused('date_invalid',row.companyId,subject);
  // The owner's per-date gate (cancelDateRefusal, the same predicate as its service and both screens): a date that has
  // started, or is nearer than the type's notice, is refused here rather than offered on a card and refused at confirm.
  const today=todayInKualaLumpur(),late=cancelDates.map(day=>cancelDateRefusal(day,today,setting.noticeDays)).find(gate=>gate!==null);
  if(late==='started')return refused('too_late',row.companyId,subject);
  if(late==='too_close')return refused('too_close',row.companyId,subject);
  const review={leaveRequestId:row.leaveRequestId,leaveTypeName:row.leaveTypeName,startDate:row.startDate,endDate:row.endDate,days:Number(row.days),cancelDates};
  return {allowed:true,review,companyId:row.companyId,subject,subjectIsCaller:true,
   reviewedDigest:digest('leave.request_cancellation:v1',callerOf(ctx),{version:row.version,setting},review)};
 },
 async commit(tx:Tx,ctx:SessionContext,input:CancellationInput){
  const done=await requestLeaveCancellation(ctx,{leaveRequestId:input.leaveRequestId,cancelDates:input.cancelDates,reason:input.reason,today:todayInKualaLumpur()},tx);
  // It waits for an approver: the preview refused a type that approves it at once.
  if(done.status!=='pending')throw changed();
  const [row]=rowsOf<{employmentId:string;eventId:string|null}>(await tx.execute(sql`select request.employment_id::text as "employmentId",
    (select event.id::text from public.domain_event event where event.tenant_id=request.tenant_id and event.aggregate_type='leave-cancellation-request'
      and event.aggregate_id=${done.cancellationRequestId}::uuid and event.event_type='leave-cancellation.requested'
     order by event.occurred_at desc,event.id desc limit 1) as "eventId"
   from public.leave_request request where request.id=${input.leaveRequestId}::uuid and request.tenant_id=${ctx.tenantId}::uuid`));
  if(!row)throw changed();
  return {kind:'leave_cancellation_requested',targetId:done.cancellationRequestId,eventId:row.eventId,subject:requestSubject(input.leaveRequestId,row.employmentId)};
 },
 async reconcile(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt){
  const [row]=rowsOf<{status:string}>(await tx.execute(sql`select cancellation.status as status from public.leave_cancellation_request cancellation
   where cancellation.id=${receipt.targetId}::uuid and cancellation.tenant_id=${ctx.tenantId}::uuid`));
  return row?{status:row.status}:null;
 },
});

// ── leave.set_team_minimum ───────────────────────────────────────────────────────────────────────────────────────

type TeamMinimumInput={companyId:string;minimum:number|null};
const companySubject=(companyId:string):ToolChangeSubject=>({kind:'company',id:companyId.toLowerCase(),employmentId:null});
const teamMinimumDigest=(ctx:SessionContext,review:Readonly<{companyId:string;before:number|null;after:number|null}>)=>
 digest('leave.set_team_minimum:v1',callerOf(ctx),{companyId:review.companyId.toLowerCase(),before:review.before,after:review.after});
/** Set or clear one company's "minimum people present" (setLeaveTeamMinimumTx, slice S3b). An administrator of that company
 * only, as on the Company rules screen; the same number again is not a change, so it gets no card. */
export const SET_TEAM_MINIMUM_STEPS:ToolChangeSteps<TeamMinimumInput>=Object.freeze({
 // The owner takes no tenant-wide lock of its own (its company row lock is in its write). Access shared, as every
 // reader of the company setting holds it, so the AI control check that follows joins it.
 lock:(tx:Tx,ctx:SessionContext)=>lockAccessConfigurationTx(tx,ctx.tenantId),
 async preview(tx:Tx,ctx:SessionContext,input:TeamMinimumInput):Promise<ToolChangePreview>{
  let now:Awaited<ReturnType<typeof previewLeaveTeamMinimumTx>>;
  try{now=await previewLeaveTeamMinimumTx(tx,ctx,input);}
  catch(error){if(error instanceof LeaveTeamMinimumError)return refused(error.code);throw error;}
  const subject=companySubject(now.companyId);
  if(!now.changed)return refused('unchanged',now.companyId,subject);
  const review={companyId:now.companyId,companyName:now.companyName,before:now.before,after:now.after};
  return {allowed:true,review,companyId:now.companyId,subject,subjectIsCaller:false,reviewedDigest:teamMinimumDigest(ctx,review)};
 },
 async commit(tx:Tx,ctx:SessionContext,input:TeamMinimumInput,reviewed:Readonly<{reviewedDigest:string}>){
  let done:Awaited<ReturnType<typeof setLeaveTeamMinimumTx>>;
  try{done=await setLeaveTeamMinimumTx(tx,ctx,input);}
  catch(error){if(error instanceof LeaveTeamMinimumError)throw new ToolChangeRefusedError(error.code);throw error;}
  // The owner locked the company row before it read the value it replaced: that value must be the one the card showed.
  if(!done.changed||teamMinimumDigest(ctx,done)!==reviewed.reviewedDigest)throw changed();
  return {kind:'leave_team_minimum_set',targetId:done.companyId,eventId:done.eventId,subject:companySubject(done.companyId)};
 },
 async reconcile(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt){
  const [row]=rowsOf<{minimum:number|null}>(await tx.execute(sql`select company.leave_team_minimum_present as minimum from public.company company
   where company.id=${receipt.targetId}::uuid and company.tenant_id=${ctx.tenantId}::uuid`));
  return row?{minimum:row.minimum===null?null:Number(row.minimum)}:null;
 },
});
