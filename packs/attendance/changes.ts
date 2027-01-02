/**
 * The Attendance pack's change steps (AI-native rebuild, phase 1 slice P1-2 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * The same shape as packs/leave/changes.ts: each change in ./tools.ts runs only through the checkpoint
 * (core/checkpoint), in its transaction, as the caller, and every write is the attendance service's own function:
 *  - attendance.request_correction  requestAttendanceCorrectionTx, for one of the caller's own employments;
 *  - attendance.cancel_own_request  cancelOwnAttendanceCorrection, while the request still waits;
 *  - attendance.decide_request      core/assistant-actions/assigned-decision-sources.ts (decideAttendanceCorrection).
 *
 * Nothing here records a clock time by itself: a correction asks an approver, and the service writes the day only when
 * a person approves it. Clock-data changes, work without clocking and on-behalf requests stay on the product's pages.
 *
 * Lock: the service's own (Access exclusive, then leave dependencies), taken at confirm before anything else. A preview
 * never takes Access itself: it reads under the mode the checkpoint holds.
 *
 * Human inputs (a reason, a remark, a decision) never reach a digest here: the person types them on the card.
 */
import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {
 AssignedDecisionUnavailable,confirmAssignedAttendanceSourceTx,prepareAssignedAttendanceSourceTx,reconcileAssignedAttendanceSourceTx,
 withAssignedAttendanceSubjectTx,
} from '../../core/assistant-actions/assigned-decision-sources';
import {withAgentActionGuard} from '../../core/assistant-actions/agent-action-guard';
import {isApprovalDecisionRefusal} from '../../core/approvals';
import {pgSqlState} from '../../lib/db-error';
import {AttendanceWorkflowError} from '../../lib/attendance-workflow';
import {OvertimeClaimNotAllowedError,OvertimeClaimUnavailableError} from '../../lib/overtime-claim';
import {plannedOvertimeMinutes} from '../../lib/overtime-duration';
import {ASSIGNED_ATTENDANCE_DECISION_ACTION} from '../../lib/assistant-actions/assigned-decision-contract';
import {ToolChangeInputError,ToolChangeRefusedError,type ToolChangePreview,type ToolChangeReceipt,type ToolChangeSteps,type ToolChangeSubject} from '../../core/tool-contract';
import {
 AttendanceCorrectionFutureDateError,AttendanceCorrectionPendingError,AttendanceWithdrawRefusedError,cancelOwnAttendanceCorrection,
 isAttendanceClosedRefusal,lockAttendanceLeaveDependenciesTx,prepareAttendanceCorrectionRequestTx,requestAttendanceCorrectionTx,type AttendanceCorrectionRequestInput,
} from './service';

const digest=(...parts:readonly unknown[])=>createHash('sha256').update(JSON.stringify(parts),'utf8').digest('hex');
const callerOf=(ctx:SessionContext)=>[ctx.tenantId,ctx.userId??null,ctx.personId??null];
const rowsOf=<T>(rows:unknown)=>rows as T[];
const subjectOf=(id:string|null,employmentId:string):ToolChangeSubject=>({kind:'attendance_request',id:id?.toLowerCase()??null,employmentId:employmentId.toLowerCase()});
const refused=(code:string):ToolChangePreview=>({allowed:false,code,companyId:null,subject:null});
const changed=()=>new ToolChangeRefusedError('changed');
const inputIssue=(contract:string,path:string,message:string)=>new ToolChangeInputError(contract,Object.freeze([Object.freeze({path,code:'required',message})]));

/** The event this transaction just wrote about one request: the receipt's proof. */
async function writtenEventTx(tx:Tx,ctx:SessionContext,requestId:string,eventType:string):Promise<string>{
 const [event]=rowsOf<{id:string}>(await tx.execute(sql`select event.id::text as id from public.domain_event event
  where event.tenant_id=${ctx.tenantId}::uuid and event.aggregate_type='attendance-correction' and event.aggregate_id=${requestId}::uuid
   and event.event_type=${eventType} and event.actor_type='user' and event.actor_id=${ctx.userId??null}::uuid and event.xmin=pg_current_xact_id()::xid
  order by event.occurred_at desc,event.id desc limit 1`));
 if(!event)throw Error('The attendance request wrote no event.');
 return event.id;
}
/** Where a request stands now, for the caller's own reading after the change. */
async function currentStatusTx(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt){
 const [row]=rowsOf<{currentStatus:string}>(await tx.execute(sql`select correction.status::text as "currentStatus" from public.attendance_correction correction
  where correction.tenant_id=${ctx.tenantId}::uuid and correction.id=${receipt.targetId}::uuid`));
 return row??null;
}

// ── attendance.request_correction ────────────────────────────────────────────────

const REQUEST='attendance.request_correction',REQUEST_PAGE='use_attendance_request_page';
export const CORRECTION_KINDS=['incomplete_entry','short_hours','absent','other','self_overtime'] as const;
export type RequestCorrectionInput={employmentId:string;date:string;kind:(typeof CORRECTION_KINDS)[number];checkIn?:string;checkOut?:string;plannedStart?:string;
 plannedEnd?:string;reason?:string;remark?:string};
/** The service needs a reason to check a request. Before the person has typed theirs the preview gives it this, and the
 * digest leaves the reason out, so it is never shown or stored. */
const REASON_NOT_YET_GIVEN='(to be given by the person)';
function serviceInput(input:RequestCorrectionInput):AttendanceCorrectionRequestInput|null{
 const base={employmentId:input.employmentId,date:input.date,reason:input.reason?.trim()||REASON_NOT_YET_GIVEN,remark:input.remark?.trim()||null,requestKind:input.kind};
 if(input.kind!=='self_overtime')return input.plannedStart||input.plannedEnd?null:{...base,checkIn:input.checkIn??null,checkOut:input.checkOut??null};
 if(!input.plannedStart||!input.plannedEnd||input.checkIn||input.checkOut)return null;
 // The Plan Overtime form's own rule: an end before the start is the next day.
 const minutes=plannedOvertimeMinutes(input.plannedStart,input.plannedEnd);
 return minutes&&minutes>0?{...base,plannedStartTime:input.plannedStart,plannedEndTime:input.plannedEnd,requestedOtMinutes:minutes}:null;
}
/** The caller, re-read, when the employment is their own. */
async function ownRequesterTx(tx:Tx,ctx:SessionContext,employmentId:string){
 const fresh=await withAgentActionGuard(tx,ctx,'attendance.correction.request');
 const [own]=rowsOf<{companyId:string}>(await tx.execute(sql`select employment.company_id::text as "companyId" from public.employment employment
  where employment.id=${employmentId}::uuid and employment.tenant_id=${fresh.tenantId}::uuid and employment.person_id=${fresh.personId??null}::uuid`));
 return own?{fresh,companyId:own.companyId}:null;
}
/** The service states most of its refusals as a plain sentence. A database error, or any error of its own class, is a
 * fault and is thrown; a typed refusal has its own code. */
function requestRefusal(error:unknown):string|null{
 if(error instanceof AttendanceCorrectionPendingError)return 'already_waiting';
 if(error instanceof AttendanceCorrectionFutureDateError)return 'future_date';
 if(error instanceof AttendanceWorkflowError)return 'no_approval_route';
 // OT Claimable Condition: only that it may not be claimed. The template and its reason are never given to the assistant.
 if(error instanceof OvertimeClaimNotAllowedError)return error.kind==='none'?'overtime_not_claimable':'overtime_pay_not_claimable';
 // A date whose attendance HR has closed (77cc26d7): the person reads it on the page; the assistant is not told that it is closed.
 if(error instanceof OvertimeClaimUnavailableError||isAttendanceClosedRefusal(error))return REQUEST_PAGE;
 return error instanceof Error&&error.constructor===Error&&!pgSqlState(error)?REQUEST_PAGE:null;
}
export const REQUEST_CORRECTION_STEPS:ToolChangeSteps<RequestCorrectionInput>=Object.freeze({
 async lock(tx:Tx,ctx:SessionContext,input:RequestCorrectionInput){
  if(!input.reason?.trim())throw inputIssue(REQUEST,'reason','The person gives the reason.');
  await lockAttendanceLeaveDependenciesTx(tx,ctx,[input.employmentId]);
 },
 async preview(tx:Tx,ctx:SessionContext,input:RequestCorrectionInput):Promise<ToolChangePreview>{
  const request=serviceInput(input);
  if(!request)return refused('times_do_not_fit_the_kind');
  const own=await ownRequesterTx(tx,ctx,input.employmentId);
  if(!own)return refused('not_own_employment');
  let prepared:Awaited<ReturnType<typeof prepareAttendanceCorrectionRequestTx>>;
  try{prepared=await prepareAttendanceCorrectionRequestTx(tx,own.fresh,request,'held');}
  catch(error){const code=requestRefusal(error);if(code)return refused(code);throw error;}
  const {reason:_reason,remark:_remark,...data}=prepared.data;
  const review={date:data.date,kind:data.requestKind,checkIn:data.checkIn,checkOut:data.checkOut,plannedStart:data.plannedStartTime,plannedEnd:data.plannedEndTime,
   overtimeMinutes:data.requestedOtMinutes,recordedCheckIn:prepared.source.original?.checkIn??null,recordedCheckOut:prepared.source.original?.checkOut??null};
  return {allowed:true,review,companyId:own.companyId,subject:subjectOf(null,input.employmentId),subjectIsCaller:true,
   reviewedDigest:digest(REQUEST+':v1',callerOf(ctx),data,prepared.source,prepared.workflow)};
 },
 async commit(tx:Tx,ctx:SessionContext,input:RequestCorrectionInput){
  // The checkpoint re-ran the preview under the same exclusive lock and compared its digest: nothing it read can move.
  const request=serviceInput(input),own=await ownRequesterTx(tx,ctx,input.employmentId);
  if(!request||!own)throw changed();
  try{
   const done=await requestAttendanceCorrectionTx(tx,own.fresh,request);
   return {kind:'attendance_request_submitted',targetId:done.correctionId,eventId:await writtenEventTx(tx,ctx,done.correctionId,'attendance-correction.requested'),
    subject:subjectOf(done.correctionId,input.employmentId)};
  }catch(error){const code=requestRefusal(error);if(code)throw new ToolChangeRefusedError(code);throw error;}
 },
 reconcile:currentStatusTx,
});

// ── attendance.cancel_own_request ────────────────────────────────────────────────

const CANCEL='attendance.cancel_own_request';
type RequestInput={requestId:string};
type OwnRequest={id:string;employmentId:string;companyId:string;date:string;kind:string|null;status:string;checkIn:string|null;checkOut:string|null;overtime:boolean};
export const CANCEL_OWN_REQUEST_STEPS:ToolChangeSteps<RequestInput>=Object.freeze({
 // cancelOwnAttendanceCorrection's own first lock; it then takes the employee's.
 lock:(tx:Tx,ctx:SessionContext)=>lockAttendanceLeaveDependenciesTx(tx,ctx,[]),
 async preview(tx:Tx,ctx:SessionContext,input:RequestInput):Promise<ToolChangePreview>{
  const [own]=rowsOf<OwnRequest>(await tx.execute(sql`select correction.id::text as id,correction.employment_id::text as "employmentId",employment.company_id::text as "companyId",
    to_char(correction.attendance_date,'YYYY-MM-DD') as date,correction.request_kind::text as kind,correction.status::text as status,
    to_char(correction.proposed_check_in,'HH24:MI') as "checkIn",to_char(correction.proposed_check_out,'HH24:MI') as "checkOut",
    (correction.request_kind is not distinct from 'self_overtime'
     or (correction.request_kind is null and correction.requested_ot_minutes is not null and correction.proposed_check_in is null and correction.proposed_check_out is null)) as overtime
   from public.attendance_correction correction join public.employment employment on employment.id=correction.employment_id and employment.tenant_id=correction.tenant_id
   where correction.id=${input.requestId}::uuid and correction.tenant_id=${ctx.tenantId}::uuid and employment.person_id=${ctx.personId??null}::uuid`));
  if(!own)return refused('not_own_request');
  const subject=subjectOf(own.id,own.employmentId);
  // An overtime plan has its own withdrawal, with its own rules, on the Approval Status page.
  if(own.overtime)return {allowed:false,code:'overtime_plan',companyId:own.companyId,subject};
  if(own.status!=='pending')return {allowed:false,code:'not_waiting',companyId:own.companyId,subject};
  const review={date:own.date,kind:own.kind,checkIn:own.checkIn,checkOut:own.checkOut};
  return {allowed:true,review,companyId:own.companyId,subject,subjectIsCaller:true,reviewedDigest:digest(CANCEL+':v1',callerOf(ctx),own.id,own.status,review)};
 },
 async commit(tx:Tx,ctx:SessionContext,input:RequestInput){
  try{await cancelOwnAttendanceCorrection(ctx,{correctionId:input.requestId},tx);}
  catch(error){if(error instanceof AttendanceWithdrawRefusedError)throw new ToolChangeRefusedError('not_waiting');throw error;}
  const [row]=rowsOf<{employmentId:string}>(await tx.execute(sql`select correction.employment_id::text as "employmentId" from public.attendance_correction correction
   where correction.id=${input.requestId}::uuid and correction.tenant_id=${ctx.tenantId}::uuid`));
  if(!row)throw changed();
  return {kind:'attendance_request_cancelled',targetId:input.requestId.toLowerCase(),eventId:await writtenEventTx(tx,ctx,input.requestId,'attendance-correction.cancelled'),
   subject:subjectOf(input.requestId,row.employmentId)};
 },
 reconcile:currentStatusTx,
});

// ── attendance.decide_request ────────────────────────────────────────────────────

const DECIDE='attendance.decide_request',APPROVALS_PAGE='use_approvals_page';
type DecideInput=RequestInput&{decision?:'approved'|'rejected';rejectReason?:string};
const decideHuman=(subject:{subjectId:string;employmentId:string},decision:'approved'|'rejected',note?:string)=>({action:ASSIGNED_ATTENDANCE_DECISION_ACTION,
 contractVersion:1 as const,employmentId:subject.employmentId,subjectId:subject.subjectId,decision,note});
const isDecisionRefusal=(error:unknown)=>error instanceof AssignedDecisionUnavailable||error instanceof AttendanceWorkflowError
 ||isApprovalDecisionRefusal(error,'attendance application')||isAttendanceClosedRefusal(error);
/** Decide a request that waits for the caller. Their own, and one they filed for someone else, are refused. */
export const DECIDE_ATTENDANCE_STEPS:ToolChangeSteps<DecideInput>=Object.freeze({
 async lock(tx:Tx,ctx:SessionContext,input:DecideInput){
  if(input.decision===undefined)throw inputIssue(DECIDE,'decision','The person decides.');
  if(input.decision==='rejected'&&!input.rejectReason?.trim())throw inputIssue(DECIDE,'rejectReason','A rejection needs the person\'s reason.');
  await lockAttendanceLeaveDependenciesTx(tx,ctx,[]);
 },
 async preview(tx:Tx,ctx:SessionContext,input:DecideInput):Promise<ToolChangePreview>{
  try{
   return await withAssignedAttendanceSubjectTx(tx,ctx,input.requestId,'pending',async(fresh,subject)=>{
    // The source's review and level are the request itself, the same for either decision.
    const source=await prepareAssignedAttendanceSourceTx(tx,fresh,decideHuman(subject,'approved'));
    return {allowed:true as const,review:source.review,reviewedDigest:digest(DECIDE+':v1',callerOf(ctx),source.reviewedDigest),companyId:subject.companyId,
     subject:subjectOf(subject.subjectId,subject.employmentId),subjectIsCaller:false};
   });
  }catch(error){if(isDecisionRefusal(error))return refused(APPROVALS_PAGE);throw error;}
 },
 async commit(tx:Tx,ctx:SessionContext,input:DecideInput,reviewed:Readonly<{reviewedDigest:string}>){
  try{
   return await withAssignedAttendanceSubjectTx(tx,ctx,input.requestId,'pending',async(fresh,subject)=>{
    if(input.decision!=='approved'&&input.decision!=='rejected')throw new ToolChangeRefusedError('decision_required');
    const human=decideHuman(subject,input.decision,input.decision==='rejected'?input.rejectReason?.trim():undefined);
    const source=await prepareAssignedAttendanceSourceTx(tx,fresh,human);
    if(digest(DECIDE+':v1',callerOf(ctx),source.reviewedDigest)!==reviewed.reviewedDigest)throw changed();
    const done=await confirmAssignedAttendanceSourceTx(tx,fresh,human,source.reviewedDigest);
    return {kind:'attendance_request_decided',targetId:subject.subjectId,eventId:done.eventId,subject:subjectOf(subject.subjectId,subject.employmentId)};
   });
  }catch(error){if(isDecisionRefusal(error))throw new ToolChangeRefusedError(APPROVALS_PAGE);throw error;}
 },
 async reconcile(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt){
  const {id,employmentId}=receipt.subject,eventId=receipt.eventId;
  if(!id||!employmentId||!eventId)return null;
  return withAssignedAttendanceSubjectTx(tx,ctx,id,'recorded',fresh=>reconcileAssignedAttendanceSourceTx(tx,fresh,{subjectId:id,eventId,employmentId}));
 },
});
