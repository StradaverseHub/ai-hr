/**
 * The Leave pack's tool contracts (AI-native rebuild, slice S1 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * The pilot: twelve of the functions `./service` exports, each declared once with core/tool-contract's defineTool.
 * Six reads, one preview and five changes. A contract DESCRIBES a function; it changes nothing about it. Every
 * adapter below is one call to the facade's own export with the caller's SessionContext, so the owner's guards and
 * row-level security decide exactly as they do for a page.
 *
 * Server-only, like `./service`, and deliberately not imported by `./index` (the client-safe declaration). It
 * registers with the kernel when it loads, the same wiring as packs/claims/payroll.ts; packs/register-tools.ts is
 * the one importer. Nothing at run time loads it yet.
 *
 * What an adapter supplies itself, because a caller must not:
 *  - today's date, from the HR date owner;
 *  - nothing else. Trusted server context an owner accepts (an open transaction, a team scope a page resolved, a
 *    consent the person ticks) is not an input here and is never passed.
 *
 * Whose records: several owners take an employment id and read or change whatever the caller may see. They are not
 * limited to the caller's own record, so their contracts say `visible_scope` / `others`, never `self`.
 *
 * Coverage: test/tool-contract-pack-drift.test.ts fails when a function `./service` exports has neither a contract
 * here, an internal mark below, nor a place on the shrinking pending list (test/tool-contract-coverage/).
 */
import {z} from 'zod';
import {TOOL_ID_LIST_MAX,defineTool,registerPackTools,type ToolContract,type ToolInternalRule,type ToolRefusalRule} from '../../core/tool-contract';
import type {DisclosureClass,FieldType,SemanticField} from '../../core/semantic-model/types';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {
 CombinedLeaveApplicationTooLongError,CombinedLeaveLimitExceededError,DuplicateLeaveApplicationError,InsufficientLeaveBalanceError,
 InsufficientLeaveBalanceOnSubmitError,LEAVE_TEAM_MINIMUM_MAX,LeaveAdvanceNoticeRequiredError,LeaveApplyNotAllowedError,LeaveBackdatingNotAllowedError,
 LeaveBalanceFrozenError,LeaveCancellationDateInvalidError,LeaveCancellationNotAllowedError,LeaveCancellationTooCloseError,LeaveCancellationTooLateError,
 LeaveDocumentRequiredError,LeaveDurationNotAllowedError,LeaveIneligibleError,LeaveNoDaysInRangeError,LeaveOnBehalfNotAllowedError,
 LeaveOverrideConsentRequiredError,LeaveRemarkRequiredError,LeaveStaleStepError,LeaveTeamMinimumError,LeaveTypeApplicationTooLongError,
 LeaveYearApplicationLimitExceededError,LeaveYearNotOpenError,MissingRejectReasonError,NegativeLeaveBalanceLimitExceededError,
 ReplacementCreditCancellationBlockedError,UnpaidConsentRequiredError,
 actionableLeaveRequests,cancelOwnLeave,decideLeave,leaveTeamPresence,listLeaveTeamMinimums,listOwnLeaveCreditHistory,myCurrentLeaveCards,
 myTeamLeaveProjection,previewLeaveDeduction,requestLeave,requestLeaveCancellation,setLeaveTeamMinimum,
} from './service';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<SemanticField,'values'|'of'|'screen'>>={}):SemanticField=>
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
const TEXT_MAX=500,CANCEL_DATES_MAX=366;
const LEAVE_STATUS=['pending','approved','rejected','cancelled'] as const;
const holidayWarning=[f('country','label','full','Country of the holiday calendar.'),f('state','label','full','State of the holiday calendar.'),f('year','integer','full','Calendar year.'),
 f('loaded','integer','full','Public holidays loaded for that year.'),f('required','integer','full','The fewest the law expects.')];

// ── Reads ────────────────────────────────────────────────────────────────────────────────────────────────────────

const balance=defineTool({
 name:'leave.balance',pack:'leave',effect:'read',
 purpose:'Leave balance today for one employment the caller can see, one row per leave type: what can still be applied for and what waits for approval.',
 owner:'packs/leave/service.ts#myCurrentLeaveCards',ownerFunction:myCurrentLeaveCards,
 input:z.strictObject({employmentId:id}),
 call:(owner,ctx,input)=>owner(ctx,input.employmentId,{today:todayInKualaLumpur()}),
 output:{shape:'list',audience:'visible_scope',fields:[
  // Screened, as the semantic model screens it for a team member: the employment need not be the caller's own.
  f('leaveTypeId','id','never','Record id of the leave type.'),leaveTypeName('leaveType'),
  f('annualLeave','boolean','full','Whether the type is annual leave: an entitlement earned through the year.'),
  f('canApplyFor','number','bands','Days that can still be applied for.'),f('pending','number','bands','Days waiting for approval.')]},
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
 purpose:'Who is away: approved and pending leave of the listed employments the caller can see, with each day in the window.',
 owner:'packs/leave/service.ts#myTeamLeaveProjection',ownerFunction:myTeamLeaveProjection,
 input:z.strictObject({employmentIds:ids,from:date,to:date}),
 call:(owner,ctx,input)=>owner(ctx,{employmentIds:input.employmentIds,from:input.from,to:input.to,today:todayInKualaLumpur()}),
 output:{shape:'list',audience:'visible_scope',fields:[
  f('requestId','id','never','Record id of the leave request.'),f('employmentId','id','never','Record id of the employment.'),
  f('leaveTypeId','id','never','Record id of the leave type.'),f('code','code','never','Leave type code.'),leaveTypeName('name'),
  f('color','label','never','Display colour of the leave type; it stays in the product.'),
  f('session','enum','full','Full day, a half day or hours.',{values:['AM','PM','hourly','full_day']}),
  f('fromTime','time','minimum','Start time for hourly leave.'),f('toTime','time','minimum','End time for hourly leave.'),
  f('dates','list','minimum','Each day the leave covers.',{of:[f('date','date','minimum','The day.'),f('days','number','minimum','How much of the day.'),
   f('status','enum','full','Approved or still pending.',{values:['approved','pending']})]})]},
});

const requestsToDecide=defineTool({
 name:'leave.requests_to_decide',pack:'leave',effect:'read',
 purpose:'Pending leave requests of the listed employments that the caller is the one to decide now.',
 owner:'packs/leave/service.ts#actionableLeaveRequests',ownerFunction:actionableLeaveRequests,
 input:z.strictObject({employmentIds:ids}),
 call:(owner,ctx,input)=>owner(ctx,{employmentIds:input.employmentIds}),
 output:{shape:'list',audience:'assigned_approver',fields:[
  f('requestId','id','never','Record id of the leave request.'),f('employmentId','id','never','Record id of the applicant\'s employment.'),
  f('leaveTypeId','id','never','Record id of the leave type.'),leaveTypeName('leaveType'),
  f('startDate','date','minimum','First day.'),f('endDate','date','minimum','Last day.'),f('days','number','minimum','Day quantity.'),
  f('appliedAt','datetime','minimum','When it was applied for.'),f('dateDecisionRequired','boolean','full','Whether each date is decided on its own.'),
  f('dates','list','minimum','The dates to decide.',{of:[f('id','id','never','Record id of the date.'),f('date','date','minimum','The day.'),
   f('days','number','minimum','How much of the day.'),f('status','enum','full','Where the date stands.',{values:LEAVE_STATUS})]})]},
});

const teamPresenceForRequest=defineTool({
 name:'leave.team_presence_for_request',pack:'leave',effect:'read',
 purpose:'For one leave request the caller can see: how many of the applicant\'s team would be present on each day if it were approved, against the company\'s minimum.',
 owner:'packs/leave/service.ts#leaveTeamPresence',ownerFunction:leaveTeamPresence,
 input:z.strictObject({leaveRequestId:id}),
 call:(owner,ctx,input)=>owner(ctx,{leaveRequestId:input.leaveRequestId,today:todayInKualaLumpur()}),
 output:{shape:'object',audience:'assigned_approver',fields:[
  f('kind','enum','full','No minimum set, no team to count, or a count per day.',{values:['no_minimum','no_team','presence']}),
  f('minimum','integer','full','The company\'s minimum number of people present.'),f('teamSize','integer','bands','How many people the team has.'),
  f('days','list','minimum','Each day of the request.',{of:[f('date','date','minimum','The day.'),f('present','integer','bands','How many of the team would be present.')]})]},
 refusals:[refusalSaying('request_not_readable','The leave request could not be read.'),
  refusalSaying('too_long_to_check','The leave request is too long to check day by day.')],
});

const teamMinimums=defineTool({
 name:'leave.team_minimums',pack:'leave',effect:'read',
 purpose:'The "minimum people present" leave setting of each company the caller administers.',
 owner:'packs/leave/service.ts#listLeaveTeamMinimums',ownerFunction:listLeaveTeamMinimums,
 input:z.strictObject({}),
 call:(owner,ctx)=>owner(ctx),
 output:{shape:'list',audience:'admin',fields:[f('companyId','id','never','Record id of the company.'),f('name','label','minimum','Company name.'),
  f('minimum','integer','full','The minimum number of people present, or none.')]},
});

// ── Preview ──────────────────────────────────────────────────────────────────────────────────────────────────────

const previewApplication=defineTool({
 name:'leave.preview_application',pack:'leave',effect:'preview',
 purpose:'What a leave application would deduct and leave on the balance, without applying.',
 owner:'packs/leave/service.ts#previewLeaveDeduction',ownerFunction:previewLeaveDeduction,
 input:z.strictObject({employmentId:id,leaveTypeId:id,startDate:date,endDate:date,durationType:dayDuration.optional()}),
 call:(owner,ctx,input)=>owner(ctx,{...input,today:todayInKualaLumpur()}),
 output:{shape:'object',audience:'visible_scope',fields:[
  f('days','number','minimum','Days the application would deduct.'),f('balanceAvailable','number','bands','Recorded balance before.'),
  f('balanceAfter','number','bands','Recorded balance after.'),f('hasHalfScheduleDate','boolean','full','Whether a half working day falls in the range.'),
  f('isEmergencySplit','boolean','full','Whether the days would be split across leave types at submission.'),
  f('availableBalance','number','bands','Balance after pending requests, before.'),f('availableAfter','number','bands','Balance after pending requests, after.'),
  f('unpaidDays','number','bands','Days the balance would not cover.'),
  f('holidayWarnings','list','full','Holiday calendars that look incomplete for the range.',{of:holidayWarning}),
  f('dayRows','list','never','Per-day detail for the apply form; not offered through this contract.'),
  f('overrides','list','never','Application rules that would change the request; not offered through this contract.')]},
});

// ── Changes: declared, not invocable in this slice ───────────────────────────────────────────────────────────────

const apply=defineTool({
 name:'leave.apply',pack:'leave',effect:'change',
 purpose:'Apply for leave over a date range, as full days or a half day, for an employment the caller may apply for.',
 owner:'packs/leave/service.ts#requestLeave',ownerFunction:requestLeave,
 input:z.strictObject({employmentId:id,leaveTypeId:id,startDate:date,endDate:date,durationType:dayDuration.optional(),
  reason:z.string().min(1).max(TEXT_MAX).optional(),employeeRemark:z.string().min(1).max(TEXT_MAX).optional()}),
 call:(owner,ctx,input)=>owner(ctx,{...input,today:todayInKualaLumpur()}),
 // The owner lets an administrator apply for someone else, so this is not limited to the caller's own leave.
 facts:{undo:{possible:true,how:'While it is pending the applicant withdraws it. Once approved, the applicant asks for the approved dates back, which the leave type\'s rules may refuse.',
   with:['leave.cancel_own_request','leave.request_cancellation']},movesMoney:false,affects:'others',regulated:false,alwaysAPerson:null},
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
  refusal('unpaid_consent_required',UnpaidConsentRequiredError),refusal('override_consent_required',LeaveOverrideConsentRequiredError),
  refusal('leave_year_not_open',LeaveYearNotOpenError),refusal('balance_frozen',LeaveBalanceFrozenError),
  refusal('application_too_long',LeaveTypeApplicationTooLongError,CombinedLeaveApplicationTooLongError),
  refusal('application_limit_exceeded',LeaveYearApplicationLimitExceededError,CombinedLeaveLimitExceededError)],
});

const cancelOwnRequest=defineTool({
 name:'leave.cancel_own_request',pack:'leave',effect:'change',
 purpose:'Withdraw the caller\'s own leave request while it is still pending.',
 owner:'packs/leave/service.ts#cancelOwnLeave',ownerFunction:cancelOwnLeave,
 input:z.strictObject({leaveRequestId:id}),
 call:(owner,ctx,input)=>owner(ctx,{leaveRequestId:input.leaveRequestId}),
 facts:{undo:{possible:false,why:'A withdrawn request stays withdrawn. The person can apply again, which is a new request with its own approval.'},
  movesMoney:false,affects:'self',regulated:false,alwaysAPerson:null},
 output:{shape:'object',audience:'self',fields:[f('previousStatus','enum','full','What the request was before.',{values:['pending']}),
  f('restoredDays','number','minimum','Days given back to the balance.')]},
 refusals:[refusal('cancellation_not_allowed',LeaveCancellationNotAllowedError),requestNotFound],
});

const decideRequest=defineTool({
 name:'leave.decide_request',pack:'leave',effect:'change',
 purpose:'Approve or reject a leave request that waits for the caller\'s decision.',
 owner:'packs/leave/service.ts#decideLeave',ownerFunction:decideLeave,
 input:z.strictObject({leaveRequestId:id,decision:z.enum(['approved','rejected']),rejectReason:z.string().min(1).max(TEXT_MAX).optional()}),
 call:(owner,ctx,input)=>owner(ctx,{leaveRequestId:input.leaveRequestId,decision:input.decision,rejectReason:input.rejectReason}),
 // Money: approving a request that has unpaid days lowers that person's pay in the next payroll. Regulated:
 // annual, sick and maternity leave are statutory, so a rejection can have Employment Act consequences.
 facts:{undo:{possible:false,why:'The decider cannot take a decision back. An approved leave is given back through the cancellation flow or by HR; a rejected one needs a new application.'},
  movesMoney:true,affects:'others',regulated:true,alwaysAPerson:null},
 output:{shape:'object',audience:'assigned_approver',fields:[f('status','enum','full','Where the request stands after the decision.',{values:['approved','rejected','pending']}),
  f('advancedTo','label','full','The kind of approver it moved on to, when another step follows.')]},
 // The balance is checked again when the last step approves.
 refusals:[refusal('reject_reason_required',MissingRejectReasonError),refusal('stale_step',LeaveStaleStepError),
  refusal('insufficient_balance',InsufficientLeaveBalanceError),refusal('negative_balance_limit',NegativeLeaveBalanceLimitExceededError),requestNotFound],
});

const requestCancellation=defineTool({
 name:'leave.request_cancellation',pack:'leave',effect:'change',
 purpose:'Ask for dates of the caller\'s own approved leave to be cancelled and given back.',
 owner:'packs/leave/service.ts#requestLeaveCancellation',ownerFunction:requestLeaveCancellation,
 input:z.strictObject({leaveRequestId:id,cancelDates:z.array(date).min(1).max(CANCEL_DATES_MAX),reason:z.string().min(1).max(TEXT_MAX).optional()}),
 call:(owner,ctx,input)=>owner(ctx,{leaveRequestId:input.leaveRequestId,cancelDates:input.cancelDates,reason:input.reason,today:todayInKualaLumpur()}),
 facts:{undo:{possible:false,why:'Cancelled dates go back to the balance. Taking them again is a new application.'},
  movesMoney:false,affects:'self',regulated:false,alwaysAPerson:null},
 output:{shape:'object',audience:'self',fields:[f('cancellationRequestId','id','never','Record id of the cancellation request.'),
  f('requestedDays','number','minimum','Days asked back.'),f('status','enum','full','Approved at once, or waiting for approval.',{values:['approved','pending']}),
  f('restoredDays','number','minimum','Days given back, when it was approved at once.')]},
 // The first rule that recognises the error names it, and the credit refusal is a kind of "not allowed": it goes first.
 refusals:[refusal('credit_already_used',ReplacementCreditCancellationBlockedError),refusal('date_invalid',LeaveCancellationDateInvalidError),
  refusal('too_late',LeaveCancellationTooLateError),refusal('too_close',LeaveCancellationTooCloseError),
  refusal('cancellation_not_allowed',LeaveCancellationNotAllowedError),requestNotFound],
});

const setTeamMinimum=defineTool({
 name:'leave.set_team_minimum',pack:'leave',effect:'change',
 purpose:'Set or clear the "minimum people present" leave setting of one company the caller administers.',
 owner:'packs/leave/service.ts#setLeaveTeamMinimum',ownerFunction:setLeaveTeamMinimum,
 input:z.strictObject({companyId:id,minimum:z.int().min(0).max(LEAVE_TEAM_MINIMUM_MAX).nullable()}),
 call:(owner,ctx,input)=>owner(ctx,{companyId:input.companyId,minimum:input.minimum}),
 facts:{undo:{possible:true,how:'Save the earlier number again; the audit event holds the value before and after.',with:['leave.set_team_minimum']},
  movesMoney:false,affects:'many',regulated:false,alwaysAPerson:null},
 output:{shape:'object',audience:'admin',fields:[f('companyId','id','never','Record id of the company.'),f('before','integer','full','The minimum before.'),
  f('after','integer','full','The minimum after.'),f('changed','boolean','full','Whether anything changed.')]},
 refusals:[{code:'not_allowed',when:error=>error instanceof LeaveTeamMinimumError&&error.code==='not_allowed'},
  {code:'invalid',when:error=>error instanceof LeaveTeamMinimumError&&error.code==='invalid'}],
});

export const LEAVE_TOOLS:readonly ToolContract[]=Object.freeze([balance,ownCreditHistory,teamAway,requestsToDecide,teamPresenceForRequest,teamMinimums,
 previewApplication,apply,cancelOwnRequest,decideRequest,requestCancellation,setTeamMinimum]);

/** Facade functions that are not tools, each with the reason. Everything else without a contract is on the pending
 * list until it is converted. */
export const LEAVE_TOOL_INTERNAL:readonly ToolInternalRule[]=Object.freeze([
 {suffix:'Tx',reason:'A composition variant: it runs only inside a transaction its caller already holds, so no tool call can run it on its own.'},
 {suffix:'Sql',reason:'Builds a SQL fragment for an owner\'s statement; it reads nothing by itself.'},
 {names:['todayInKualaLumpur'],reason:'The HR date owner (lib/hr-date.ts), re-exported by the facade. Not a Leave function.'},
 {names:['completedYearsAt','serviceYearsAt'],reason:'Shared date arithmetic (lib/completed-years.ts), re-exported by the facade. Not a Leave function.'},
]);

registerPackTools({pack:'leave',contracts:LEAVE_TOOLS,internal:LEAVE_TOOL_INTERNAL});
