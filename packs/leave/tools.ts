/**
 * The Leave pack's tool contracts (AI-native rebuild, slice S1 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * The pilot: ten of the functions `./service` exports, each declared once with core/tool-contract's defineTool.
 * Four reads, one preview and five changes. A contract DESCRIBES a function; it changes nothing about it. Every read and
 * preview adapter below ends in one call to the facade's own export as the caller, so the owner's guards and row-level
 * security decide exactly as they do for a page.
 *
 * A change has no adapter (slice S3a): it runs only through the checkpoint (core/checkpoint), through its steps in
 * ./changes.ts, each of which ends in the owner's own function as the caller in the checkpoint's transaction. Its
 * `revision` is raised whenever its input, effect or facts change; `humanInputs` are the keys only a person gives, on
 * the card.
 *
 * Server-only, like `./service`, and deliberately not imported by `./index` (the client-safe declaration). It
 * registers with the kernel when it loads, the same wiring as packs/claims/payroll.ts; packs/register-tools.ts is
 * the one importer. Nothing at run time loads it yet.
 *
 * What an adapter supplies itself, because a caller must not:
 *  - today's date, from the HR date owner;
 *  - WHOSE records may be asked about. Three owners here take employment ids and read whatever row security lets
 *    the caller see: myCurrentLeaveCards, myTeamLeaveProjection and actionableLeaveRequests. Row security is wider
 *    than the product: every product caller first cuts the ids down to the subjects My Team authorises
 *    (core/my-team.ts readMyTeam, app/api/mobile/v1/team/route.ts, core/mandates/team-absence-summary.ts). The
 *    adapters do the same, with the same resolver (core/my-team-scope.ts), and call the owner as the person that
 *    resolver found for the login. So someone who is another person's line manager on paper but holds no team role
 *    is refused here as My Team refuses them, although row security alone would let them read;
 *  - nothing else. Trusted server context an owner accepts (an open transaction, a consent the person ticks) is not
 *    an input here and is never passed.
 *
 * The team is the caller's reporting tree (My Team's "all" scope), for an administrator too. My Team's company-wide
 * "department" scope for administrators is not offered through these contracts yet: a product choice for a later
 * slice, and until then an administrator reads fewer people here than on the admin pages, never more.
 *
 * Coverage: test/tool-contract-pack-drift.test.ts fails when a function `./service` exports has neither a contract
 * here, an internal mark below, nor a place on the shrinking pending list (test/tool-contract-coverage/).
 */
import {z} from 'zod';
import type {SessionContext} from '../../db/client';
import {HomeAccessError,requireSelectedOwnHomeEmploymentId} from '../../core/employee-home';
import {MyTeamAuthorizationError,assertMyTeamAccess,resolveMyTeamScope} from '../../core/my-team-scope';
import {TOOL_ID_LIST_MAX,defineTool,registerPackTools,type ToolContract,type ToolField,type ToolInternalRule,type ToolRefusalRule} from '../../core/tool-contract';
import type {DisclosureClass,FieldType} from '../../core/semantic-model/types';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {LeaveApprovalNeedsApprovalsPageError} from '../../lib/leave-annual-replacement';
import {APPLY_STEPS,CANCEL_OWN_REQUEST_STEPS,DECIDE_REQUEST_STEPS,EDIT_OWN_REQUEST_STEPS,REQUEST_CANCELLATION_STEPS} from './changes';
import {
 AnnualLeaveDateTakenError,AnnualLeaveFullDayRequiredError,AnnualLeaveReplacementBlockedError,CombinedLeaveApplicationTooLongError,CombinedLeaveLimitExceededError,DuplicateLeaveApplicationError,InsufficientLeaveBalanceError,
 InsufficientLeaveBalanceOnSubmitError,LeaveAdvanceNoticeRequiredError,LeaveApplyNotAllowedError,LeaveBackdatingNotAllowedError,
 LeaveBalanceFrozenError,LeaveCancellationDateInvalidError,LeaveCancellationNotAllowedError,LeaveCancellationTooCloseError,LeaveCancellationTooLateError,
 LeaveDocumentRequiredError,LeaveDurationNotAllowedError,LeaveEditNotAllowedError,LeaveHalfDayEdgeNotWorkingDayError,LeaveIneligibleError,LeaveMinDaysPerApplicationError,LeaveNoDaysInRangeError,LeaveOnBehalfNotAllowedError,
 LeaveOverrideConsentRequiredError,LeaveRemarkRequiredError,LeaveStaleStepError,LeaveTypeApplicationTooLongError,
 LeaveYearApplicationLimitExceededError,LeaveYearNotOpenError,MissingRejectReasonError,NegativeLeaveBalanceLimitExceededError,
 ReplacementCreditCancellationBlockedError,UnpaidConsentRequiredError,
 actionableLeaveRequests,cancelOwnLeave,decideLeave,editLeaveRequest,listOwnLeaveCreditHistory,myCurrentLeaveCards,
 myTeamLeaveProjection,previewLeaveDeduction,requestLeave,requestLeaveCancellation,
} from './service';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<ToolField,'values'|'of'|'screen'|'handle'>>={}):ToolField=>
 ({name,type,disclosure,meaning,...extra});
/** A leave type's name can point at health, religion or family (the harness's sensitive-label screen decides). */
const leaveTypeName=(name:string)=>f(name,'label','full','Leave type name.',{screen:'sensitive_label'});

type ErrorClass=abstract new (...args:never[])=>Error;
/** The owner refused with one of its own typed errors. */
const refusal=(code:string,...errors:readonly ErrorClass[]):ToolRefusalRule=>({code,when:error=>errors.some(type=>error instanceof type)});
/** The owner refused with a plain Error: recognised by its exact sentence, since it has no type or code. */
const refusalSaying=(code:string,message:string):ToolRefusalRule=>({code,when:error=>error instanceof Error&&error.message===message});
const requestNotFound=refusalSaying('request_not_found','leave request not found (or not visible)');

const id=z.guid(),date=z.iso.date();
const ids=z.array(id).min(1).max(TOOL_ID_LIST_MAX);
/** Day-based durations. Hourly leave needs a time window and is left to a later contract. */
const dayDuration=z.enum(['full_day','half_day_am','half_day_pm']);
/** b19e17cd: full days over several dates with a half day on the first date (the afternoon off), the last (the morning
 * off) or both. The model may propose it; requestLeave decides whether the leave type allows it and on which dates. */
const halfDayEdge=z.enum(['first','last','both']);
const TEXT_MAX=500,CANCEL_DATES_MAX=366;
const LEAVE_STATUS=['pending','approved','rejected','cancelled'] as const;
const holidayWarning=[f('country','label','full','Country of the holiday calendar.'),f('state','label','full','State of the holiday calendar.'),f('year','integer','full','Calendar year.'),
 f('loaded','integer','full','Public holidays loaded for that year.'),f('required','integer','full','The fewest the law expects.')];

// ── Whose records ────────────────────────────────────────────────────────────────────────────────────────────────

/** The longest window `leave.team_away` reads, in days, both ends counted: two calendar months. The owner works per
 * employment and per day, so an open-ended range is not offered. A product choice, open to review. */
export const TEAM_AWAY_MAX_DAYS=62;
/** A calendar day as a day count, for comparing two days. Not a number for anything that is not a calendar day:
 * the comparisons below then say nothing, and the date rule itself has already refused the input. */
const dayNumber=(day:string)=>date.safeParse(day).success?Date.parse(day+'T00:00:00Z')/86_400_000:Number.NaN;
/** A record id as the database writes it. */
const lower=(recordId:string)=>recordId.toLowerCase();

type TeamSubjects=Readonly<{
 /** The caller, as the person My Team found for the login: never a person the context merely claims. */
 as:SessionContext;
 has:(employmentId:string)=>boolean}>;
/** The employments My Team authorises this caller to read: the reporting tree under the caller, in the companies
 * the caller holds a team role for. The same two steps as readMyTeam (core/my-team.ts), with the scope the mobile
 * team route uses. Throws MyTeamAuthorizationError for a caller My Team refuses. `only` narrows the question to
 * one employment; it never widens the answer. */
async function teamSubjects(ctx:SessionContext,only?:string):Promise<TeamSubjects>{
 assertMyTeamAccess(ctx);
 const scope=await resolveMyTeamScope(ctx,{view:'week' as const,scope:'all' as const,...(only===undefined?{}:{employmentId:only})});
 const authorised=new Set(scope.employees.map(employee=>employee.employmentId));
 return {as:{...ctx,personId:scope.principal.personId},has:employmentId=>authorised.has(employmentId)};
}
/** The listed employments that are in the caller's team, each once. One outside it is left out, exactly as the
 * product never asks the owner about it; it is not reported, so the answer does not say whether it exists. */
async function inTeam(ctx:SessionContext,employmentIds:readonly string[]):Promise<{as:SessionContext;employmentIds:string[]}>{
 const team=await teamSubjects(ctx);
 return {as:team.as,employmentIds:[...new Set(employmentIds.map(lower))].filter(team.has)};
}
/** The caller's own current employment, or one in the caller's team: whose balance the product shows a person.
 * Anything else throws MyTeamAuthorizationError, whatever row security would let the caller read. */
async function ownOrTeamSubject(ctx:SessionContext,employmentId:string):Promise<SessionContext>{
 try{await requireSelectedOwnHomeEmploymentId(ctx,employmentId);return ctx;}
 catch(error){if(!(error instanceof HomeAccessError))throw error;}
 const team=await teamSubjects(ctx,employmentId);
 if(!team.has(employmentId))throw new MyTeamAuthorizationError();
 return team.as;
}
/** My Team refused the caller: no team role, or (for one employment) not the caller's own and not in the team. */
const notAuthorised=(code:string):ToolRefusalRule=>refusal(code,MyTeamAuthorizationError);

// ── Reads ────────────────────────────────────────────────────────────────────────────────────────────────────────

const balance=defineTool({
 name:'leave.balance',pack:'leave',effect:'read',
 purpose:'Leave balance today for the caller\'s own employment or one in the caller\'s team, one row per leave type: what can still be applied for and what waits for approval.',
 owner:'packs/leave/service.ts#myCurrentLeaveCards',ownerFunction:myCurrentLeaveCards,
 input:z.strictObject({employmentId:id}),
 call:async(owner,ctx,input)=>{
  const employmentId=lower(input.employmentId);
  return owner(await ownOrTeamSubject(ctx,employmentId),employmentId,{today:todayInKualaLumpur()});
 },
 // Classed as about another person, the stricter treatment: the employment may be a team member's.
 output:{shape:'list',audience:'manager',fields:[
  // Still `never`: held as a record id (never sent as it is) so the agent runner can name the type by a per-run handle
  // (slice S7; core/agent-run/handles.ts declares the same path and kind).
  f('leaveTypeId','id','never','Record id of the leave type.',{handle:'leave_type'}),leaveTypeName('leaveType'),
  f('annualLeave','boolean','full','Whether the type is annual leave.'),
  f('canApplyFor','number','bands','Days that can still be applied for.'),f('pending','number','bands','Days waiting for approval.')]},
 refusals:[notAuthorised('subject_not_authorised')],
});

const ownCreditHistory=defineTool({
 name:'leave.own_credit_history',pack:'leave',effect:'read',
 purpose:'The caller\'s own Leave Credit requests (replacement leave for days worked), each with its decision and what became of the credit.',
 owner:'packs/leave/service.ts#listOwnLeaveCreditHistory',ownerFunction:listOwnLeaveCreditHistory,
 input:z.strictObject({}),
 call:(owner,ctx)=>owner(ctx),
 output:{shape:'list',audience:'self',fields:[
  f('lineId','id','never','Record id of the line.'),f('requestId','id','never','Record id of the request.'),f('requestRef','code','never','Short reference cut from the request id.'),
  f('workedDate','date','minimum','The date worked.'),f('dayType','enum','full','What the roster holds for that date.',{values:['workday','rest_day','off_day','holiday']}),
  f('fromTime','time','minimum','When the claimed work started.'),f('toTime','time','minimum','When the claimed work ended.'),
  f('hours','number','minimum','Hours claimed.'),f('days','number','minimum','Credit days on the line.'),f('submittedOn','date','minimum','When it was submitted.'),
  f('approvalStatus','enum','full','Where the request stands.',{values:LEAVE_STATUS}),
  f('decidedOn','date','minimum','The day it was decided or cancelled.'),f('decidedTime','time','minimum','The time it was decided or cancelled.'),
  f('decidedByName','name','minimum','Who decided it.'),f('decisionNote','text','never','Free text the approver typed.'),f('reason','text','never','Free text the person typed.'),
  f('shiftEnd','time','minimum','End of the shift that day.'),f('actualClockOut','time','minimum','Recorded clock-out that day.'),
  f('eligibleMinutes','integer','minimum','Minutes worked past the shift that count.'),
  f('credit','object','minimum','The credit an approved line produced.',{of:[
   f('accrualId','id','never','Record id of the credit.'),f('status','enum','full','What became of the credit.',{values:['available','used','expired','paid_out','reversed']}),
   f('expiresOn','date','minimum','When the credit expires.'),f('daysCredited','number','minimum','Days credited.'),f('used','number','minimum','Days used.'),
   f('remaining','number','minimum','Days left.'),
   f('settled','object','minimum','How the credit was settled at expiry.',{of:[f('kind','enum','full','Expired or paid out.',{values:['expired','paid_out']}),
    f('days','number','minimum','Days settled.'),f('on','date','minimum','The day it was settled.')]}),
   f('reversedOn','date','minimum','The day HR reversed it.'),
   f('usage','list','minimum','The leave applications that drew on the credit.',{of:[f('leaveRequestId','id','never','Record id of the application.'),
    f('startDate','date','minimum','First day.'),f('endDate','date','minimum','Last day.'),f('leaveTypeId','id','never','Record id of the leave type.'),
    f('days','number','minimum','Days drawn.')]})]})]},
});

const teamAway=defineTool({
 name:'leave.team_away',pack:'leave',effect:'read',
 purpose:'Who is away: approved and pending leave of the listed employments that are in the caller\'s team, with each day in a window of at most '+TEAM_AWAY_MAX_DAYS+' days.',
 owner:'packs/leave/service.ts#myTeamLeaveProjection',ownerFunction:myTeamLeaveProjection,
 // The window runs forwards and is bounded (TEAM_AWAY_MAX_DAYS). Both rules answer on `to`.
 input:z.strictObject({employmentIds:ids,from:date,to:date})
  .refine(window=>!(dayNumber(window.from)>dayNumber(window.to)),{path:['to'],message:'the window must not end before it starts'})
  .refine(window=>!(dayNumber(window.to)-dayNumber(window.from)+1>TEAM_AWAY_MAX_DAYS),{path:['to'],message:'the window may cover at most '+TEAM_AWAY_MAX_DAYS+' days'}),
 call:async(owner,ctx,input)=>{
  const team=await inTeam(ctx,input.employmentIds);
  return owner(team.as,{employmentIds:team.employmentIds,from:input.from,to:input.to,today:todayInKualaLumpur()});
 },
 output:{shape:'list',audience:'manager',fields:[
  f('requestId','id','never','Record id of the leave request.'),f('employmentId','id','never','Record id of the employment.'),
  f('leaveTypeId','id','never','Record id of the leave type.'),f('code','code','never','Leave type code.'),leaveTypeName('name'),
  f('color','label','never','Display colour of the leave type; it stays in the product.'),
  f('session','enum','full','Full day, a half day or hours.',{values:['AM','PM','hourly','full_day']}),
  f('fromTime','time','minimum','Start time for hourly leave.'),f('toTime','time','minimum','End time for hourly leave.'),
  f('dates','list','minimum','Each day the leave covers.',{of:[f('date','date','minimum','The day.'),f('days','number','minimum','How much of the day.'),
   f('status','enum','full','Approved or still pending.',{values:['approved','pending']})]})]},
 refusals:[notAuthorised('team_not_authorised')],
});

const requestsToDecide=defineTool({
 name:'leave.requests_to_decide',pack:'leave',effect:'read',
 purpose:'Pending leave requests of the listed employments in the caller\'s team that the caller is the one to decide now.',
 owner:'packs/leave/service.ts#actionableLeaveRequests',ownerFunction:actionableLeaveRequests,
 input:z.strictObject({employmentIds:ids}),
 // The owner expects "an already authorized team subset" (core/leave.ts): this is where it is made one.
 call:async(owner,ctx,input)=>{
  const team=await inTeam(ctx,input.employmentIds);
  return owner(team.as,{employmentIds:team.employmentIds});
 },
 output:{shape:'list',audience:'assigned_approver',fields:[
  f('requestId','id','never','Record id of the leave request.'),f('employmentId','id','never','Record id of the applicant\'s employment.'),
  f('leaveTypeId','id','never','Record id of the leave type.'),leaveTypeName('leaveType'),
  f('startDate','date','minimum','First day.'),f('endDate','date','minimum','Last day.'),f('days','number','minimum','Day quantity.'),
  f('appliedAt','datetime','minimum','When it was applied for.'),f('dateDecisionRequired','boolean','full','Whether each date is decided on its own.'),
  f('dates','list','minimum','The dates to decide.',{of:[f('id','id','never','Record id of the date.'),f('date','date','minimum','The day.'),
   f('days','number','minimum','How much of the day.'),f('status','enum','full','Where the date stands.',{values:LEAVE_STATUS})]})]},
 refusals:[notAuthorised('team_not_authorised')],
});

// ── Preview ──────────────────────────────────────────────────────────────────────────────────────────────────────

const previewApplication=defineTool({
 name:'leave.preview_application',pack:'leave',effect:'preview',
 purpose:'What a leave application would deduct and leave on the balance, without applying.',
 owner:'packs/leave/service.ts#previewLeaveDeduction',ownerFunction:previewLeaveDeduction,
 input:z.strictObject({employmentId:id,leaveTypeId:id,startDate:date,endDate:date,durationType:dayDuration.optional(),halfDayEdge:halfDayEdge.optional()}),
 // The kernel's read-only transaction goes to the owner as its caller-scoped transaction, so nothing can be saved.
 call:(owner,ctx,input,tx)=>owner(ctx,{...input,today:todayInKualaLumpur()},tx),
 output:{shape:'object',audience:'visible_scope',fields:[
  f('days','number','minimum','Days the application would deduct.'),f('balanceAvailable','number','bands','Recorded balance before.'),
  f('balanceAfter','number','bands','Recorded balance after.'),f('hasHalfScheduleDate','boolean','full','Whether a half working day falls in the range.'),
  f('isEmergencySplit','boolean','full','Whether the days would be split across leave types at submission.'),
  f('availableBalance','number','bands','Balance after pending requests, before.'),f('availableAfter','number','bands','Balance after pending requests, after.'),
  f('unpaidDays','number','bands','Days the balance would not cover.'),
  f('holidayWarnings','list','full','Holiday calendars that look incomplete for the range.',{of:holidayWarning}),
  f('dayRows','list','never','Per-day detail for the apply form; not offered through this contract.'),
  f('overrides','list','never','Application rules that would change the request; not offered through this contract.'),
  f('halfDayEdgeNotWorkingDay','list','never','The chosen half-day dates this leave type does not count; the application would be refused. Not offered through this contract.'),
  f('annualReplacement','list','never','The approved Annual Leave on the same dates that the approval would replace (a57a182b); the Leave page explains it. Not offered through this contract.')]},
});

// ── Changes: through the checkpoint only (./changes.ts) ──────────────────────────────────────────────────────────

const apply=defineTool({
 name:'leave.apply',pack:'leave',effect:'change',
 purpose:'Apply for leave over a date range, as full days (optionally with a half day on the first or last date) or a half day, for an employment the caller may apply for.',
 owner:'packs/leave/service.ts#requestLeave',ownerFunction:requestLeave,
 input:z.strictObject({employmentId:id,leaveTypeId:id,startDate:date,endDate:date,durationType:dayDuration.optional(),halfDayEdge:halfDayEdge.optional(),
  reason:z.string().min(1).max(TEXT_MAX).optional(),employeeRemark:z.string().min(1).max(TEXT_MAX).optional()}),
 // The reason and the remark are the person's words: they type them on the card.
 // Revision 2 (b19e17cd): the optional halfDayEdge input. Revision 3: it accepts 'both'.
 revision:3,humanInputs:['reason','employeeRemark'],steps:APPLY_STEPS,
 // The owner lets an administrator apply for someone else, so this is not limited to the caller's own leave.
 // Regulated: annual, sick and maternity leave are statutory entitlements.
 // Undo: both ways back belong to the employee alone. cancelOwnLeave and requestLeaveCancellation refuse anyone
 // who is not the person the leave is for, so `onlyBy` tells the checkpoint that the caller may not be able to
 // undo what they did: an administrator who applied on someone's behalf cannot, through these contracts.
 facts:{undo:{possible:true,onlyBy:'affected_person',
   how:'Only the employee the leave is for can undo it: they withdraw it while it is pending, or ask for approved dates back, which the leave type\'s rules may refuse. An administrator who applied on someone\'s behalf cannot undo it through these contracts.',
   with:['leave.cancel_own_request','leave.request_cancellation']},movesMoney:false,affects:'others',regulated:true,alwaysAPerson:null,
  changesControls:false,decision:false},
 output:{shape:'object',audience:'visible_scope',fields:[
  f('leaveRequestId','id','never','Record id of the new request.'),f('submittedEventId','id','never','Record id of the submission event.'),
  f('days','number','minimum','Days applied for.'),f('parentGroupId','id','never','Record id of the group, when the request was split.'),
  f('children','list','minimum','The requests it was split into.',{of:[f('id','id','never','Record id of the request.'),f('code','code','never','Leave type code.'),
   f('days','number','minimum','Days on that request.')]}),
  f('maternityAllowanceWarning','boolean','full','Whether the maternity allowance could not be confirmed.'),
  f('holidayWarnings','list','full','Holiday calendars that look incomplete for the range.',{of:holidayWarning})]},
 refusals:[refusal('insufficient_balance',InsufficientLeaveBalanceOnSubmitError),
  refusal('negative_balance_limit',NegativeLeaveBalanceLimitExceededError),refusal('duplicate_application',DuplicateLeaveApplicationError),
  refusal('not_eligible',LeaveIneligibleError),refusal('apply_not_allowed',LeaveApplyNotAllowedError),refusal('on_behalf_not_allowed',LeaveOnBehalfNotAllowedError),
  refusal('document_required',LeaveDocumentRequiredError),refusal('remark_required',LeaveRemarkRequiredError),
  refusal('advance_notice_required',LeaveAdvanceNoticeRequiredError),refusal('backdating_not_allowed',LeaveBackdatingNotAllowedError),
  refusal('no_days_in_range',LeaveNoDaysInRangeError),refusal('duration_not_allowed',LeaveDurationNotAllowedError),
  refusal('half_day_not_working_day',LeaveHalfDayEdgeNotWorkingDayError),
  // a57a182b — half a day on a date with a full day of approved Annual Leave.
  refusal('annual_leave_full_day',AnnualLeaveFullDayRequiredError),
  refusal('unpaid_consent_required',UnpaidConsentRequiredError),refusal('override_consent_required',LeaveOverrideConsentRequiredError),
  refusal('leave_year_not_open',LeaveYearNotOpenError),refusal('balance_frozen',LeaveBalanceFrozenError),
  refusal('application_too_long',LeaveTypeApplicationTooLongError,CombinedLeaveApplicationTooLongError),
  refusal('application_too_short',LeaveMinDaysPerApplicationError),
  refusal('application_limit_exceeded',LeaveYearApplicationLimitExceededError,CombinedLeaveLimitExceededError)],
});

const cancelOwnRequest=defineTool({
 name:'leave.cancel_own_request',pack:'leave',effect:'change',
 purpose:'Withdraw the caller\'s own leave request while it is still pending.',
 owner:'packs/leave/service.ts#cancelOwnLeave',ownerFunction:cancelOwnLeave,
 input:z.strictObject({leaveRequestId:id}),
 revision:1,steps:CANCEL_OWN_REQUEST_STEPS,
 facts:{undo:{possible:false,why:'A withdrawn request stays withdrawn. The person can apply again, which is a new request with its own approval.'},
  movesMoney:false,affects:'self',regulated:false,alwaysAPerson:null,changesControls:false,decision:false},
 output:{shape:'object',audience:'self',fields:[f('previousStatus','enum','full','What the request was before.',{values:['pending']}),
  f('restoredDays','number','minimum','Days given back to the balance.')]},
 refusals:[refusal('cancellation_not_allowed',LeaveCancellationNotAllowedError),requestNotFound],
});

const editOwnRequest=defineTool({
 name:'leave.edit_own_request',pack:'leave',effect:'change',
 purpose:'Move the dates of the caller\'s own pending full-day leave request, on the same leave type, while it waits for approval.',
 owner:'packs/leave/service.ts#editLeaveRequest',ownerFunction:editLeaveRequest,
 input:z.strictObject({leaveRequestId:id,startDate:date,endDate:date,
  reason:z.string().min(1).max(TEXT_MAX).optional(),employeeRemark:z.string().min(1).max(TEXT_MAX).optional()}),
 // The reason and the remark are the person's words: they type them on the card. Left out, the request keeps its own.
 revision:1,humanInputs:['reason','employeeRemark'],steps:EDIT_OWN_REQUEST_STEPS,
 // Regulated, as leave.apply is: it moves a request for statutory leave (annual, sick, maternity) to other dates.
 facts:{undo:{possible:true,onlyBy:'affected_person',how:'Edit the request again with the earlier dates while it is still pending.',with:['leave.edit_own_request']},
  movesMoney:false,affects:'self',regulated:true,alwaysAPerson:null,changesControls:false,decision:false},
 output:{shape:'object',audience:'self',fields:[f('leaveRequestId','id','never','Record id of the request.'),
  f('days','number','minimum','Days the request now deducts.')]},
 refusals:[refusal('edit_not_allowed',LeaveEditNotAllowedError),refusal('insufficient_balance',InsufficientLeaveBalanceOnSubmitError),
  refusal('negative_balance_limit',NegativeLeaveBalanceLimitExceededError),refusal('duplicate_application',DuplicateLeaveApplicationError),
  refusal('advance_notice_required',LeaveAdvanceNoticeRequiredError),refusal('backdating_not_allowed',LeaveBackdatingNotAllowedError),
  refusal('no_days_in_range',LeaveNoDaysInRangeError),refusal('annual_leave_full_day',AnnualLeaveFullDayRequiredError),refusal('leave_year_not_open',LeaveYearNotOpenError),refusal('balance_frozen',LeaveBalanceFrozenError),
  refusal('application_too_short',LeaveMinDaysPerApplicationError),requestNotFound],
});

const decideRequest=defineTool({
 name:'leave.decide_request',pack:'leave',effect:'change',
 purpose:'Approve or reject a leave request that waits for the caller\'s decision.',
 owner:'packs/leave/service.ts#decideLeave',ownerFunction:decideLeave,
 input:z.strictObject({leaveRequestId:id,decision:z.enum(['approved','rejected']).optional(),rejectReason:z.string().min(1).max(TEXT_MAX).optional()}),
 // ADR-0151: a decision on someone's leave is never the model's. The person picks it, and gives the reason for a
 // rejection, on the card; a confirm without a decision changes nothing.
 revision:1,humanInputs:['decision','rejectReason'],steps:DECIDE_REQUEST_STEPS,
 // Money: approving a request that has unpaid days lowers that person's pay in the next payroll. Regulated:
 // annual, sick and maternity leave are statutory, so a rejection can have Employment Act consequences.
 facts:{undo:{possible:false,why:'The decider cannot take a decision back. An approved leave is given back through the cancellation flow or by HR; a rejected one needs a new application.'},
  movesMoney:true,affects:'others',regulated:true,alwaysAPerson:null,changesControls:false,decision:true},
 output:{shape:'object',audience:'assigned_approver',fields:[f('status','enum','full','Where the request stands after the decision.',{values:['approved','rejected','pending']}),
  f('advancedTo','label','full','The kind of approver it moved on to, when another step follows.')]},
 // The balance is checked again when the last step approves.
 refusals:[refusal('reject_reason_required',MissingRejectReasonError),refusal('stale_step',LeaveStaleStepError),
  refusal('insufficient_balance',InsufficientLeaveBalanceError),refusal('negative_balance_limit',NegativeLeaveBalanceLimitExceededError),
  // a57a182b — approved Annual Leave on the same dates: it cannot be replaced yet, or the dates already have approved Sick Leave.
  refusal('annual_leave_replacement',AnnualLeaveReplacementBlockedError,AnnualLeaveDateTakenError),
  // The approval also replaces approved Annual Leave: it is given on Approvals, which shows the dates. A rejection is not refused.
  refusal('replaces_annual_leave',LeaveApprovalNeedsApprovalsPageError),requestNotFound],
});

const requestCancellation=defineTool({
 name:'leave.request_cancellation',pack:'leave',effect:'change',
 purpose:'Ask for dates of the caller\'s own approved leave to be cancelled and given back.',
 owner:'packs/leave/service.ts#requestLeaveCancellation',ownerFunction:requestLeaveCancellation,
 input:z.strictObject({leaveRequestId:id,cancelDates:z.array(date).min(1).max(CANCEL_DATES_MAX),reason:z.string().min(1).max(TEXT_MAX).optional()}),
 revision:1,humanInputs:['reason'],steps:REQUEST_CANCELLATION_STEPS,
 // Money: where the leave type lets approved leave be cancelled without an approver this takes effect at once, and
 // giving back days that were unpaid changes that person's pay. Regulated: it gives statutory leave back, and the
 // owner refuses dates in a payroll month that is already closed.
 facts:{undo:{possible:false,why:'Cancelled dates go back to the balance. Taking them again is a new application.'},
  movesMoney:true,affects:'self',regulated:true,alwaysAPerson:null,changesControls:false,decision:false},
 output:{shape:'object',audience:'self',fields:[f('cancellationRequestId','id','never','Record id of the cancellation request.'),
  f('requestedDays','number','minimum','Days asked back.'),f('status','enum','full','Approved at once, or waiting for approval.',{values:['approved','pending']}),
  f('restoredDays','number','minimum','Days given back, when it was approved at once.')]},
 // The first rule that recognises the error names it, and the credit refusal is a kind of "not allowed": it goes first.
 refusals:[refusal('credit_already_used',ReplacementCreditCancellationBlockedError),refusal('date_invalid',LeaveCancellationDateInvalidError),
  refusal('too_late',LeaveCancellationTooLateError),refusal('too_close',LeaveCancellationTooCloseError),
  refusal('cancellation_not_allowed',LeaveCancellationNotAllowedError),requestNotFound],
});

export const LEAVE_TOOLS:readonly ToolContract[]=Object.freeze([balance,ownCreditHistory,teamAway,requestsToDecide,
 previewApplication,apply,cancelOwnRequest,editOwnRequest,decideRequest,requestCancellation]);

/** Facade functions that are not tools, each listed by name with the reason. Everything else without a contract is
 * on the pending list until it is converted.
 *
 * By name on purpose: there is no "everything ending in Tx" rule. A new `...Tx` or `...Sql` export fails the coverage
 * check until someone reads it and either lists it here or gives it a contract, and the set below is pinned, name
 * for name, by test/tool-contract-coverage/leave-internal.json. */
export const LEAVE_TOOL_INTERNAL:readonly ToolInternalRule[]=Object.freeze([
 {reason:'A composition variant: it runs only inside a transaction its caller already holds, so no tool call can run it on its own.',names:[
  'a2cReprojectionCandidatesTx','accrueExtendedWorkdayToilTx','accrueSelfDeclaredToilTx','accrueToilTx',
  'allowanceLeaveTypesTx','annualLeaveTypeIdTx','appendLeaveImportCompletedTx','appendReplacementYearClosedMarkersTx',
  'applyLeaveAdjustmentBatchTx','applyLeaveImportGroupTx','applyLeaveImportRowTx','approvedLeaveMeasurementsTx',
  'approvedLeavePresenceByEmploymentTx','assertAdminForEmploymentTx','assertInformationLeavePeriodTx','informationLeaveCorrectionsTx','informationLeaveReviewEmploymentIdsTx','assertNoDependentAttendanceCreditTx',
  'assertLeaveDependenciesOwnedTx','assertReplacementLeaveRestorableTx','bankToilCreditTx','benefitSchemeViewTx','cancelOwnLeaveTx',
  'closeReplacementLeaveYearBatchTx','consumeReplacementLeaveTx','consumptionRootRequestIdTx','copyEntitlementTablesTx','createEntitlementTemplateTx',
  'decideReplacementLeaveRequestTx','decideReviewedLeaveTx','declaredCreditDayTx','editLeaveRequestTx','elapsedWorkingDaysTx',
  'employmentHoldsCreditsTx','encashmentSnapshotForEmploymentTx','encashmentSnapshotsForEmploymentsTx',
  'ensureReplacementLeaveTypeForSweepTx','explainEntitlementEligibilitiesTx','extendedHoursDayForEmploymentTx','extendedHoursPolicyForCompanyTx',
  'findReplacementLeaveTypeIdTx','grantDeclaredLeaveCreditsTx','grantLeaveCreditRowsTx',
  'isReplacementRequestEligibleTx','lockedToilPoliciesTx','mayAskForReplacementCreditTx','leaveBalancesTx','leaveCalendarPresenceByEmploymentTx','leaveCreditClaimReviewTx',
  'leaveCreditGrantContextTx','leaveCreditGrantDayFactsTx','leaveCreditRosterKindsTx','leaveEntitlementBreakdownTx',
  'leaveInquiryBalancePairsTx','leaveInquiryRecordsKeysetPageTx','leaveInquiryRecordsPageTx',
  'leaveTypeApplySummariesTx','leaveTypeCohortRecalcCandidatesTx','leaveTypeTablesReachUnselectedTx','leaveWorkingDaysCounterTx','listEntitlementTemplatesTx',
  'lockLeaveDependenciesTx','lockLeaveDependenciesWaitTx','lockLeaveDependencyConfigurationTx','lockLeaveDependencyConfigurationWaitTx',
  'lockLeaveDependencyReadConfigurationTx','lockLeaveReadOnlySourceConfigurationTx',
  'lockLeaveReadOnlySourceDependenciesTx','lockLeaveRequestDependenciesTx','lockPersonLeaveDependenciesWaitTx',
  'lockReviewedLeaveDecisionSourceTx','maybeAutoAccrueOnApprovalTx','nextApprovedLeavePresenceTx',
  'ownBenefitSchemeViewTx','payrollStartedForDatesTx','pendingLeaveDecisionChoiceMetadataTx','planReplacementYearCloseTx','planToilExpiryTx',
  'prepareLeaveCreditRequestTx','prepareReplacementLeaveRequestTx','prepareReviewedLeaveDecisionTx',
  'prepareReviewedReplacementLeaveRequestTx','readEarnedAccrualRunInputsTx','readEntitlementPlanTx','leaveYearsAheadTx','readLeaveInquiryPickerTx',
  'readOwnReplacementSubmissionTx','readReviewedLeaveDecisionReferenceTx','replacementExpiringSoonTx',
  'resolveEligibilityFactsTx','resolveLeaveBfImportTx','resolveLeaveHistoryImportTx','resolveWorkedDayKindTx',
  'restoreReplacementLeaveTx','runToilExpiryBatchTx','submitReviewedReplacementLeaveRequestTx',
  'updateEntitlementTemplateTx','writeToilPoliciesTx']},
 {reason:'Builds a SQL fragment for an owner\'s statement; it reads nothing by itself.',names:[
  'leaveApproverDecisionSql','leaveCalendarPresenceRowsJsonSql','leaveEmploymentEndColumns','leaveStepDecisionSql','leaveSubjectFactsSql',
  'legacyReplacementEligibilityCondition','mayAskCondition','savedRequestMembersCondition',
  'nextApprovedLeavePresenceSql','ownReplacementChecklistBundleSql','pendingLeaveCancellationCandidatesExistSql',
  'pendingLeaveDecisionCandidatesSql','pendingLeaveDecisionTasksBundleSql','pendingReplacementLeaveTaskBundleSql']},
 {reason:'Pure approval-routing arithmetic over values its caller already holds (a resolved chain, its levels, a template\'s CC '
  +'sources): it reads nothing by itself, so a tool call has nothing to ask it. Main\'s d2736b4c, classified at the phase 0 main sync '
  +'(15 December 2026).',names:['approvalDecisionOf','requiresApprovalSteps','resolveLeaveCcSources']},
 {reason:'Reads behind the approval routing administration screens (main\'s d2736b4c: the template View and Edit pages, the draft '
  +'template preview and the leave type Test panel), classified at the phase 0 main sync (15 December 2026). Approval routing is '
  +'configuration a person keeps (9520 refuses an agent\'s write to it) and no Leave tool reads it; a contract for these is the '
  +'owner\'s decision, not the merge\'s.',names:['getApprovalTemplate','previewApprovalTemplate','previewLeaveTypeApproval']},
 {reason:'The read behind Approval Flow on the leave form (board 4ba2e127): who would approve an application before it is '
  +'submitted, by name. Both server actions are on the backlog in lib/ai/agent-capability-inventory.ts, and the database '
  +'function that gives the names answers nothing to an agent. A contract is the owner\'s decision, not the build\'s.',
  names:['leaveSubmissionApprovalFlow']},
 {reason:'A composition variant of the Event / Lifetime Quota cycle (board 2e1666ba Part 3): it reads the quota already used '
  +'inside the transaction its caller holds while applying, editing or previewing an application, so no tool call can run it on '
  +'its own. Classified at the phase 0 main merge (16 December 2026).',names:['readEventQuotaTx']},
 {reason:'Pure Event / Lifetime Quota arithmetic (board 2e1666ba Part 3) over values its caller already holds (a leave type row, '
  +'the uses already read, an event date): it reads nothing by itself, so a tool call has nothing to ask it. Classified at the '
  +'phase 0 main merge (16 December 2026).',names:['eventCycleRefusedFor','eventQuotaConfig','eventQuotaReason','eventQuotaRefusal','eventQuotaStatus']},
 {reason:'Pure service-year date arithmetic for the Yearly Accrual earning method (board 2e1666ba Part 2) over dates its caller '
  +'already holds: it reads nothing by itself. Classified at the phase 0 main merge (16 December 2026).',
  names:['a2cFirstYearGrantApplies','completedServiceYearsBetween','joiningAnniversary']},
 {reason:'Pure Earned to Date working (board a4c7243d stage 3): the operands and result of the accrual kernel earnedToDateFor, '
  +'over values its caller already holds, for the Entitlement Calculation explanation. It reads nothing by itself, so a tool '
  +'call has nothing to ask it. Classified by the a4c7243d stage 3 build (18 December 2026).',
  names:['earnedByRuleAt','earnedDailyWorking','earnedPeriodWorking']},
 {reason:'Pure rule selection for leave entitlement rounding (board a76bbe93): it picks which of a resolved policy\'s two rounding '
  +'rules rounds a credited figure, over a policy its caller already holds. It reads nothing by itself, so a tool call has nothing '
  +'to ask it. Classified by the a76bbe93 build (16 December 2026).',names:['creditRoundingFor']},
 {reason:'Pure leave benefit date arithmetic (board 7ee0135e revision 3): it splits one leave year over the entitlement tables of '
  +'two Job Grades, and names the country pack\'s leave code behind a leave type\'s role, over values its caller already holds. '
  +'It reads nothing by itself, so a tool call has nothing to ask it. Classified by the 7ee0135e build (26 December 2026).',
  names:['benefitDateSplit','displayEntitlementSplit','legalMinimumFor','legalMinimumLeaveCode','splitEntitlement']},
 {reason:'Pure proration of a leave year for a new joiner and for somebody who leaves (board 80f9d462): the part of the year the ticks of '
  +'the leave type leave, the days it comes to, and the last day leave is given for, over values its caller already holds. It reads '
  +'nothing by itself, so a tool call has nothing to ask it. Classified by the 80f9d462 build (31 December 2026).',
  names:['leaveServiceEnd','leaveYearShare','leaveYearShareDays']},
 {reason:'The leave benefit date on Profile > Leave (board 7ee0135e revision 3): the comparison HR sees, the two saves and the history. '
  +'It changes how many days of leave one employee is given, the approved plan gives it no AI tool, and the agent capability '
  +'inventory keeps the screen\'s actions on the backlog; a contract for these is the owner\'s decision, not the build\'s. '
  +'Classified by the 7ee0135e build (26 December 2026).',
  names:['clearLeaveBenefitDate','leaveBenefitDateHistoryFor','leaveBenefitDateInUse','previewLeaveBenefitDate','setLeaveBenefitDate']},
 {reason:'Pure rule check for Minimum days per application (board 0a9934e0 stage 1): it compares the counted days of one '
  +'application with the minimum on a leave type row its caller already holds, and refuses a shorter one. Submission and '
  +'edit call it inside their own checks; it reads nothing by itself, so a tool call has nothing to ask it. Classified by '
  +'the 0a9934e0 build (18 December 2026).',names:['assertMinDaysPerApplication']},
 {reason:'The Employee filter of HR\'s Replacement Credit screen (board 939767d3): a search by name or Employee ID among the '
  +'employees the administrator looks after, and the one an address names. It fills a field on that screen; the approved plan '
  +'gives it no AI tool. Classified by the 939767d3 build (28 December 2026).',names:['creditEmployee','searchCreditEmployees']},
 {reason:'Pure Replacement Credit expiry rules (board 29246f3d stage 2): expiryAnchor picks the date a credit\'s expiry is '
  +'counted from out of dates and a policy its caller already holds, and grantEachOrRefuseExpired runs its caller\'s own grants '
  +'and refuses the set when a credit had already expired on approval. Neither reads anything by itself, so a tool call has '
  +'nothing to ask them. Classified by the 29246f3d stage 2 build (21 December 2026).',names:['expiryAnchor','grantEachOrRefuseExpired']},
 {reason:'Reads behind the entitlement table administration screens (board 16282297: the table cards, the Select Eligible '
  +'Employees panel and View list). Which employees an entitlement table holds is configuration a '
  +'person keeps, no Leave tool reads it, and the agent capability inventory keeps the screen\'s actions on the backlog; a '
  +'contract for these is the owner\'s decision, not the build\'s. Classified by the 16282297 build (17 December 2026).',
  names:['checkEntitlementTableOverlap','listEntitlementTableEmployees','searchEntitlementSelection']},
 {reason:'The tables the Select Eligible Employees panel can copy a selection from (board 4a310717): configuration behind the same '
  +'screen as the reads above, and the agent capability inventory keeps its action on the backlog with theirs. Classified by the '
  +'4a310717 build (28 December 2026).',names:['listEntitlementSelectionSources']},
 {reason:'The write behind Save Selection (board 16282297): it changes which employees an entitlement table holds, configuration a '
  +'person keeps through the screen (its server action is backlog:approve in lib/ai/agent-capability-inventory.ts). A contract '
  +'is the owner\'s decision, not the build\'s. Classified by the 16282297 build (17 December 2026).',
  names:['saveEntitlementTableSelection']},
 {reason:'Reads behind the "Overlapped Tables" label and its panel (board 1472380d): which employees more than one entitlement table '
  +'holds, today and on the days a table still to come starts, and how many employees HR took out of a table. They serve a screen an HR '
  +'administrator works in. A contract for any of them is the owner\'s decision, not the build\'s. Classified by the 1472380d build '
  +'(31 December 2026).',names:['entitlementOverlapsAhead','entitlementOverlapsToday','searchEntitlementOverlap','takenOutOfSelections']},
 {reason:'The write behind Follow This Table (board 1472380d): it takes the ticked employees out of the other entitlement tables, '
  +'configuration a person keeps and confirms on the screen (its server action is backlog:approve in '
  +'lib/ai/agent-capability-inventory.ts). A contract is the owner\'s decision, not the build\'s. Classified by the 1472380d build '
  +'(31 December 2026).',names:['resolveEntitlementOverlap']},
 {reason:'The page that creates an entitlement table with its employees (board 1472380d): the read says who would be in a table that '
  +'is still a draft on an HR administrator\'s screen, and the write creates it, with its employees and the overlaps that person '
  +'settled and confirmed (its server action is backlog:approve in lib/ai/agent-capability-inventory.ts). A contract is the owner\'s '
  +'decision, not the build\'s. Classified by the 1472380d build (31 December 2026).',
  names:['checkNewEntitlementTable','createEntitlementTableWithSelection']},
 {reason:'Pure check of a typed table name and its tiers (board 1472380d) over values its caller already holds: it reads nothing by '
  +'itself. Classified by the 1472380d build (31 December 2026).',names:['cleanNewTable']},
 {reason:'Pure normalisation of a posted criteria object (board 16282297): it keeps the known axes and drops the rest, over a value '
  +'its caller already holds. It reads nothing by itself, so a tool call has nothing to ask it. Classified by the 16282297 build '
  +'(17 December 2026).',names:['cleanSelectionCriteria']},
 {reason:'Pure service-year range checking (board a4c7243d stage 1): which shape rule an entitlement table\'s tiers break '
  +'(overlap, gap, open-ended tier not last) and its sentence, over values its caller already holds. It reads nothing by '
  +'itself. Classified by the a4c7243d build (18 December 2026).',names:['serviceBandRangeMessage','serviceBandRangeProblem']},
 {reason:'The HR date owner (lib/hr-date.ts), re-exported by the facade. Not a Leave function.',names:['todayInKualaLumpur']},
 {reason:'Shared date arithmetic (lib/completed-years.ts), re-exported by the facade. Not a Leave function.',names:['completedYearsAt','serviceYearsAt']},
 {reason:'Composition variants of the Leave Management workspace (board 73772a36): they read inside the Leave Inquiry snapshot '
  +'the page already holds, for the one employee that snapshot admitted, so no tool call can run them on their own. '
  +'leaveManagementYearInputsTx (board faec69d3) reads the Leave Year selector\'s inputs the same way, and '
  +'leaveManagementDetailRecordsTx (board e69ea031) the records behind one overview row.',
  names:['leaveManagementDetailRecordsTx','leaveManagementHeaderTx','leaveManagementYearInputsTx','verifiedInquirySelectionTx']},
 {reason:'Reads and writes behind Leave Settings > Leave Reasons (board f03e1456): the tenant\'s list of reasons is configuration '
  +'a person keeps through the screen (its server actions are backlog:confirm in lib/ai/agent-capability-inventory.ts), and '
  +'the application forms read the active ones to offer them. No Leave tool reads or writes the list: the apply tool keeps a '
  +'typed reason (docs/adr/2026-12-18-leave-reasons.md decision 5). A contract is the owner\'s decision, not the build\'s. '
  +'Classified by the f03e1456 build (18 December 2026).',
  names:['createLeaveReason','listActiveLeaveReasons','listLeaveReasons','renameLeaveReason','setLeaveReasonActive']},
 {reason:'A composition variant (board f03e1456): it decides the reason an application records inside the transaction '
  +'requestLeave or editLeaveRequest already holds, so no tool call can run it on its own.',
  names:['resolveLeaveReasonForApplicationTx']},
 {reason:'Pure normalisation of a typed reason name (board f03e1456) over a value its caller already holds: it reads '
  +'nothing by itself, so a tool call has nothing to ask it.',names:['cleanLeaveReasonName']},
 {reason:'Composition variants of Request on Behalf / Approve on Behalf (board 60c7dca0): the permitted companies, the chosen '
  +'employee or approver, the current step\'s approvers and an ordinary decision\'s acting record, read inside the transaction '
  +'its caller already holds, so no tool call can run them on their own.',
  names:['currentLeaveApproversTx','currentLeaveStepKindsTx','leaveOnBehalfApproverTx','leaveOnBehalfCompaniesTx','leaveOnBehalfPersonTx','leaveOnBehalfWaitingTx',
   'ordinaryLeaveActingTx']},
 {reason:'The screens and the decision of Request on Behalf / Approve on Behalf (board 60c7dca0). Acting for someone else stays '
  +'human-only: both server actions are on the backlog in lib/ai/agent-capability-inventory.ts (approve and confirm), and a '
  +'contract is the owner\'s decision, not the build\'s.',names:['decideLeaveCancellationOnBehalf','decideLeaveDatesOnBehalf','decideLeaveOnBehalf',
   'leaveOnBehalfApplicant','leaveOnBehalfApprovals','leaveOnBehalfPerson','leaveOnBehalfPurposesHeld','searchLeaveOnBehalfPeople']},
 {reason:'The approver\'s own step in a level that asks everybody at once (board bf9cab9e), for the phone\'s task screen, which '
  +'sends it back with the decision. It says which step number is the caller\'s and nothing else; no Leave tool needs it.',
  names:['callerOpenLeaveStep']},
 {reason:'Builds a SQL fragment for an owner\'s statement (board 60c7dca0, the current step\'s approvers); it reads nothing by itself.',
  names:['leaveStepApproversSql']},
 {reason:'The two reads of HR > Application History (board 40efe4ea): the screen, in one snapshot, and the people its Current '
  +'approver filter offers. For an HR administrator on that screen; it changes nothing. Whether an AI helper may list who holds '
  +'each application is the owner\'s decision, not the build\'s. Classified by the 40efe4ea build (28 December 2026).',
  names:['leaveApplicationApprovers','leaveApplicationStatus']},
 {reason:'What HR decides on HR > Application History (board 46df174c): one application, its dates, a request to cancel, or the '
  +'ticked applications together, through decideLeave and its siblings. Human actions only: the server actions are on the backlog '
  +'in lib/ai/agent-capability-inventory.ts (approve), and a contract is the owner\'s decision, not the build\'s. Classified by '
  +'the 46df174c build (31 December 2026).',
  names:['decideLeaveApplication','decideLeaveApplicationCancellation','decideLeaveApplicationDates','decideLeaveApplicationSelection']},
 {reason:'What moved to HR > Application History with board 0c66303a: HR cancels one application for the employee, through '
  +'adminCancelLeave, and the file of leave records, read whole with the filters of the list. The cancellation is a human action '
  +'only: its server action is on the backlog in lib/ai/agent-capability-inventory.ts (confirm), and a contract is the owner\'s '
  +'decision, not the build\'s. refuseLongLeaveFile is the 10,000 row limit the files share; it reads nothing. Classified by the '
  +'0c66303a build (2 January 2027).',
  names:['cancelLeaveApplication','leaveApplicationRecords','refuseLongLeaveFile']},
 {reason:'The reads of Leave > Leave Calendar (board ff39792c): the whole screen in one snapshot, its search for an employee, and the '
  +'employments the signed-in person sees on it, which its tests hold against each role. They change nothing. Whether an AI helper may say who is away is the '
  +'owner\'s decision, not the build\'s. Classified by the ff39792c build (28 December 2026).',
  names:['leaveCalendar','leaveCalendarPeople','leaveCalendarScope']},
 {reason:'Composition variants the Application History reader shares with the leave screens (board 40efe4ea): the companies an HR '
  +'administrator is admitted for, read inside a snapshot its caller already holds, so no tool call can run it on its own.',
  names:['admittedInquiryCompaniesTx']},
 {reason:'Pure shaping of an acting record its caller already holds into event payload keys (board 60c7dca0); it reads nothing.',
  names:['leaveActingPayload']},
 {reason:'Leave Management\'s Leave History and Adjustment History tabs (boards a8ccc5ab and acb42d8f): the reads run inside the '
  +'Leave Inquiry snapshot the page already holds, for the one employee that snapshot admitted, so no tool call can run them on '
  +'their own; the pure helpers (the counting and reconciliation rules, the derived history status, the reference format) work over '
  +'values their caller already holds. countedDateWeightsForSpans is the leave owner\'s day-weight rule exposed read-only for '
  +'that read (schedule and holidays resolved once). A contract for any of them is the owner\'s decision, not the build\'s. '
  +'Classified by the a8ccc5ab build (18 December 2026) and the acb42d8f build (29 December 2026: the years with leave, and the '
  +'balance behind one open application).',
  names:['automaticAdjustmentSql','countedDateWeightsForSpans','deriveLeaveHistoryStatus','leaveApplicationReference','leaveManagementAdjustmentBalanceTx',
   'leaveManagementAdjustmentsTx','leaveManagementApplicationBalanceTx','leaveManagementHistoryDetailsTx','leaveManagementHistoryTx',
   'leaveManagementLeaveYearsTx','leaveManagementTakenTx','reconcileLeaveTaken','summariseLeaveTaken']},
 {reason:'The two reads behind Generate Entitlement\'s History Log: a page of past runs (board ae9af453), and View '
  +'Results, one run\'s stored log with the not-granted employees only (board 9e2b2778 revision 2). Their siblings '
  +'(listLeaveGenerationRuns, leaveGenerationRunCsv) are on the conversion backlog; a contract for the run log is the owner\'s '
  +'decision, not the build\'s. Classified by the 9e2b2778 build (18 December 2026) and the ae9af453 build (23 December 2026).',
  names:['leaveGenerationRunResults','listLeaveGenerationRunsPage']},
 {reason:'Two more reads of the same records (board a90db304): the employees one run added leave for, a page at a time, and the runs of '
  +'one page asked for again while one is running. For the HR administrator on that screen, like the two above. Classified by the '
  +'a90db304 build (29 December 2026).',
  names:['leaveGenerationRunAdded','readLeaveGenerationRuns']},
 {reason:'Generate Entitlement, employee by employee (boards fed8129b and 470dbc9d): who a run would be for with one page of them, '
  +'everybody of one past run with the reason, whom that run failed for, and the choices "Generate Again" opens the form with. For the '
  +'HR administrator on that screen; they work nothing out. Classified by the fed8129b build (30 December 2026) and the 470dbc9d build '
  +'(31 December 2026).',
  names:['leaveGenerationRunAgain','leaveGenerationRunEmployees','leaveGenerationRunFailed','leaveGenerationSelectionPage','leaveGenerationSelectionTx']},
 {reason:'The one leave request or cancellation that waits for an approver outside the reporting line (migration 10420). The owner '
  +'decided on 22 December 2026 who sees it (that approver, in their turn, on the web and the phone) and which fields; an AI helper '
  +'is not that approver, and the database refuses the read while one is acting. A contract is the owner\'s decision, not the '
  +'build\'s. Classified by the 10420 build (22 December 2026).',
  names:['listOutsideLeaveWaiting','outsideLeaveCancellation','outsideLeaveRequest']},
 {reason:'The reads behind Replacement Credit Configuration (board cc6006e7: who may ask, the Select Eligible Employees panel, View '
  +'list, change history) and the details panel on HR > Replacement Credit. No Leave tool reads this configuration, and a contract '
  +'for these is the owner\'s decision, not the build\'s. Classified by the cc6006e7 build (23 December 2026).',
  names:['listReplacementCreditHistory','listReplacementRequestEmployees','replacementCreditDetails','replacementRequestOverview','searchReplacementRequestSelection']},
 {reason:'Reads behind HR\'s Add Replacement Credit page (board 3f49a779): one date\'s day type without its attendance row, and one '
  +'day\'s clock records for the View Attendance Records panel. For reference beside a form a person fills in (both server '
  +'actions are on the backlog in lib/ai/agent-capability-inventory.ts); a contract is the owner\'s decision, not the build\'s. '
  +'Classified by the 3f49a779 build (24 December 2026).',names:['leaveCreditAttendanceRecords','leaveCreditGrantDay']},
 {reason:'HR\'s Add Replacement Credit where HR enters the days (board 08baa4ba): the save, and what attendance holds for the dates of '
  +'the form. The number of days is a person\'s decision, typed on a screen (both server actions are on the backlog in '
  +'lib/ai/agent-capability-inventory.ts); a contract is the owner\'s decision, not the build\'s. Classified by the 08baa4ba build '
  +'(30 December 2026).',names:['grantDeclaredLeaveCredits','leaveCreditDates']},
 {reason:'Three small rules of Replacement Credit (board 08baa4ba) that read nothing by themselves: whether HR enters the days or the '
  +'times, that nobody credits their own record, and the wording of one refusal. Classified by the 08baa4ba build (30 December 2026).',
  names:['assertNotOwnRecord','overtimeClaimedForPayMessage','replacementCreditDaysFrom']},
 {reason:'The writes behind Replacement Credit Configuration (board cc6006e7): the page\'s Save, for one company or several, Start or Stop using Replacement '
  +'Credit, and Save Selection for who may ask. Each is configuration a person confirms on the screen (its server actions are on the '
  +'backlog in lib/ai/agent-capability-inventory.ts). A contract is the owner\'s decision, not the build\'s. Classified by the '
  +'cc6006e7 build (23 December 2026).',names:['saveReplacementCreditSettings','saveReplacementCreditSettingsForCompanies','saveReplacementRequestSelection','setReplacementCreditInUse']},
 {reason:'Which of several companies had their Replacement Credit settings changed since the screen was drawn: a comparison of rows the '
  +'save already holds. It reads nothing. Classified by the 29246f3d build (26 December 2026).',names:['staleToilPolicies']},
 {reason:'Whether a credit that the year-end close would still end is left (board 29246f3d revision 3): HR > Replacement Credit asks it '
  +'to show the year-end button or not. It answers yes or no for one screen. Classified by the 29246f3d build (26 December 2026).',
  names:['hasCreditsEndingAtYearClose']},
 {reason:'The same reads inside a transaction or a statement their caller already holds (migration 10420), and the shaping of the '
  +'row they return: no tool call can run them on their own.',
  names:['outsideLeaveCancellationTx','outsideLeaveFromJson','outsideLeaveRequestTx','outsideLeaveWaitingJsonSql']},
 {reason:'Whether HR has made one leave type inactive (board a32e894e revision 4): the phone\'s submit route asks it to tell an '
  +'inactive type from a badly formed request, so the refusal is the leave service\'s own. leave.apply already answers an inactive '
  +'type itself, so no tool needs it. Classified by the a32e894e build (23 December 2026).',names:['isLeaveTypeInactive']},
 {reason:'Edit & Resubmit (board c507f512 stage 2): the employee opens a rejected or cancelled application of their own on Leave '
  +'Request, changes it and sends it as a new one; the server actions are backlog:confirm in lib/ai/agent-capability-inventory.ts. '
  +'The apply tool stays as it is and cannot name an earlier application. leaveResubmissionNotes is the line an approver reads '
  +'beside such an application on the approvals screen. A contract for any of them is the owner\'s decision, not the build\'s. '
  +'Classified by the c507f512 stage 2 build (23 December 2026).',
  names:['leaveResubmissionForm','leaveResubmissionNotes','resubmitLeave']},
 {reason:'Composition variants of Edit & Resubmit (board c507f512 stage 2): the facts behind the button, and whether an earlier '
  +'start date would be refused today, and the approver\'s line about the earlier application, read inside the transaction their caller '
  +'already holds.',names:['leaveResubmissionFactsTx','leaveResubmissionNotesTx','leaveStartDateRefusalTx']},
 {reason:'Approved Sick Leave takes its dates out of approved Annual Leave (board a57a182b): what an approval would take, read for the '
  +'two approval lists, where a person reads it beside the buttons. leave.decide_request sends the approval of such a request to the '
  +'Approvals page and takes its rejection. A '
  +'contract is the owner\'s decision, not the build\'s. Classified by the a57a182b build (2 January 2027).',
  names:['annualReplacementsForApprovals']},
 {reason:'The same reads inside the transaction their caller already holds, and what a stored application says about it afterwards '
  +'(board a57a182b): no tool call can run them on their own.',
  names:['annualReplacementMarksTx','annualReplacementsForRequestsTx','annualReplacementsWaitingOutsideTx']},
 {reason:'Turns one of three refusals (board a57a182b) into the key and the facts of its sentence. It reads nothing.',names:['annualReplacementRefusal']},
 {reason:'Pure rule of Edit & Resubmit (board c507f512 stage 2) over facts its caller already holds: it reads nothing by itself.',
  names:['leaveResubmissionRefusal']},
 {reason:'Reads behind the employee picker of Leave Adjustments and Generate Entitlement (boards 864b2f2d and ae9af453): a page of the '
  +'employees an administrator can choose, and who a pasted list of Employee IDs names. They serve a screen a person fills in, and '
  +'the people tools already find an employee. Classified by the 864b2f2d build (23 December 2026).',
  names:['resolvePastedEmployees','searchEmployeePicks']},
 {reason:'Read behind the leave approval template pages (board bf9cab9e): the names of the employees a template already holds as '
  +'approvers or CC people. It serves a screen a person fills in, and the people tools already find an employee. Classified by the '
  +'bf9cab9e build (28 December 2026).',names:['readEmployeePicks']},
 {reason:'Composition variant of the Select Eligible Employees panel for an owner outside this pack (board b0cdd1da): it runs inside the '
  +'transaction its caller already holds, after the caller has checked the companies.',
  names:['searchEmployeesByCriteriaTx']},
 {reason:'Reads behind the Leave Adjustments list, its details drawer and the Add Adjustment page (board 864b2f2d): the adjustments an '
  +'HR administrator may see, one adjustment with each employee\'s balance before and after, and the same for one not yet applied. '
  +'They answer a page at a time for a screen a person works in. A contract for any of them is the owner\'s decision, not the '
  +'build\'s. Classified by the 864b2f2d build (23 December 2026).',
  names:['listAdjustmentAudience','listLeaveAdjustmentsPage','readAdjustmentStart','readLeaveAdjustmentDetails','reviewAdjustmentBalances']},
 {reason:'Composition variants of "Follow RL Credit" (board b3a88b4c): which leave types follow, who may see them, what ticking the '
  +'box means in numbers, and the refusal of a table for a following type. Each reads inside the transaction its caller already '
  +'holds, so no tool call can run it on its own; leave.balance and leave.apply already answer through them.',names:[
  'askingPoliciesTx','assertDaysNotFromCreditsOnlyTx','followBlockingTablesTx','followCountsTx','followingAmongTx',
  'followingLeaveTypeIdsTx','followsReplacementCreditTx','replacementLeaveAudienceForTypesTx','replacementLeaveAudienceTx']},
 {reason:'Builds a SQL condition of the "Follow RL Credit" audience (board b3a88b4c) for an owner\'s statement; it reads nothing by '
  +'itself.',names:['assignedCondition','audienceCondition']},
 {reason:'Pure rules of "Follow RL Credit" (board b3a88b4c) over a leave type, an audience or the tables their caller already holds: '
  +'they read nothing by themselves. sharedReplacementLeaveAudience only holds one read for the callers of a list.',
  names:['followBlockingTables','followsReplacementCredit','maySeeLeaveType','sharedReplacementLeaveAudience']},
 {reason:'Reads behind the "Follow RL Credit" box and Replacement Leave\'s Employee Assignment (board b3a88b4c): how many companies use '
  +'Replacement Credit, whom each selects, what ticking the box would change, and whether any company uses it at all. They serve '
  +'screens an HR administrator works in. A contract for any of them is the owner\'s decision, not the build\'s. Classified by the '
  +'b3a88b4c build (24 December 2026).',
  names:['followReplacementCreditPreview','followingWithoutCompany','replacementCreditCompanies','replacementLeaveSetup']},
 {reason:'Reads behind the Entitlement Table step\'s employee coverage (board ef42c78b): how many employees each table covers, a page of '
  +'them, and why one employee has their table. They serve a screen an HR administrator works in. A contract for any of them is the '
  +'owner\'s decision, not the build\'s. Classified by the ef42c78b build (26 December 2026).',
  names:['entitlementCoverageDetail','entitlementCoveragePage','entitlementCoverageSummary']},
 {reason:'Where an old address that names an eligibility rule opens now (board 4a310717): the leave type and the entitlement table of the '
  +'rule, so the page can redirect to it. It answers no question a person asks. Classified by the 4a310717 build (28 December 2026).',
  names:['entitlementTableForRuleLineage']},
 {reason:'Parts of Generate Entitlement until a chosen month (board 790f6fbc): which pairs of employee and leave type already have a '
  +'later leave cycle, read for a run that is being planned, and what the accrual calls of that run start from. The generation, its '
  +'preview and the worker compose them; neither answers a question by itself. Classified by the 790f6fbc build (28 December 2026).',
  names:['pairsWithNextCycleStarted','startGenerationAccrual']},
 {reason:'Which earned leave types the monthly run still covers (board dea9ee30): scripts/accrue-earned.ts asks it, as the system, so a '
  +'leave type with its own schedule is left to that schedule. No screen or conversation asks it.',names:['monthlyRunScope']},
 {reason:'Pure rule over a leave type its caller already holds (board 790f6fbc): whether it is earned by Monthly Accrual, so the '
  +'month of Generate Entitlement applies to it. It reads nothing by itself.',names:['usesMonthlyAccrual']},
 {reason:'Pure rules of the "Offer Emergency Leave" box of Application Rules (board 54667f1a) over the leave types and the stored '
  +'rules their caller already holds: which type is the Emergency Leave type, whether the box is ticked, and the rules after it is '
  +'saved. They read nothing by themselves. Classified by the 54667f1a build (29 December 2026).',
  names:['activeEmergencyTypeOf','offersEmergencyLeave','withEmergencyLeaveOffer']},
 {reason:'Pure rules of an application with too little notice (board 559b2b0e): which stored rule submits it as Emergency Leave, '
  +'which leave type that is among those the caller already holds, and the leave type a refusal was about. They read nothing by '
  +'themselves; leave.preview_application and leave.apply answer through them. Classified by the 559b2b0e build (30 December 2026).',
  names:['leaveTypeOfRefusal','noticeConversionRule','noticeConversionTargetOf']},
]);

registerPackTools({pack:'leave',contracts:LEAVE_TOOLS,internal:LEAVE_TOOL_INTERNAL});
