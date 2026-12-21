/**
 * The Attendance pack's tool contracts (AI-native rebuild, phase 1 slice P1-2 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * Four reads and three changes, declared exactly as packs/leave/tools.ts is: every read ends in one call to the facade's
 * own export as the caller, and a change runs only through the checkpoint, by its steps in ./changes.ts.
 *
 * Clocking in or out is not offered and never will be: a person clocks for themselves, on their own device. Rules,
 * schedules, overtime patterns and allowances decide pay, so they stay on the pending list for a person. What is not a
 * tool at all is listed by name in ./tool-internal.ts.
 *
 * Server-only, like `./service`; packs/register-tools.ts is the one importer. Coverage:
 * test/tool-contract-pack-drift.test.ts with test/tool-contract-coverage/attendance-*.json.
 */
import {z} from 'zod';
import {HomeAccessError,requireSelectedOwnHomeEmploymentId} from '../../core/employee-home';
import {defineTool,registerPackTools,type ToolContract,type ToolField} from '../../core/tool-contract';
import type {DisclosureClass,FieldType} from '../../core/semantic-model/types';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {CANCEL_OWN_REQUEST_STEPS,CORRECTION_KINDS,DECIDE_ATTENDANCE_STEPS,REQUEST_CORRECTION_STEPS} from './changes';
import {
 attendanceMonthSummaryPage,cancelOwnAttendanceCorrection,decideAttendanceCorrection,listAttendanceApplicationHistory,myAttendanceCorrectionsPage,
 requestAttendanceCorrection,teamAttendanceToday,
} from './service';
import {ATTENDANCE_TOOL_INTERNAL} from './tool-internal';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<ToolField,'values'|'of'>>={}):ToolField=>
 ({name,type,disclosure,meaning,...extra});
const id=z.guid(),day=z.iso.date(),time=z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const text=(max:number)=>z.string().min(1).max(max).optional();
const PAGE_SIZE=25,COMPANIES_MAX=50;
const STATUSES=['pending','approved','rejected','cancelled'] as const;
const statusNow=f('currentStatus','enum','full','Where the request stands after the change.',{values:STATUSES});

// ── Reads ────────────────────────────────────────────────────────────────────────

const ownRequests=defineTool({
 name:'attendance.own_requests',pack:'attendance',effect:'read',
 purpose:'The caller\'s own '+PAGE_SIZE+' newest attendance and overtime requests under one of their employments, and where each stands.',
 owner:'packs/attendance/service.ts#myAttendanceCorrectionsPage',ownerFunction:myAttendanceCorrectionsPage,
 input:z.strictObject({employmentId:id,status:z.enum(STATUSES).optional()}),
 // Row security lets a manager read a report's requests; this contract is the caller's own current employment only.
 call:async(owner,ctx,input)=>owner(ctx,await requireSelectedOwnHomeEmploymentId(ctx,input.employmentId.toLowerCase()),
  {limit:PAGE_SIZE,...(input.status?{status:input.status}:{})}),
 output:{shape:'list',audience:'self',fields:[
  f('id','id','never','Record id of the request.'),f('attendanceDate','date','minimum','The day it is about.'),
  f('requestKind','enum','full','What kind of request it is.',{values:CORRECTION_KINDS}),f('status','enum','full','Where it stands.',{values:STATUSES}),
  f('proposedCheckIn','time','minimum','The clock-in asked for.'),f('proposedCheckOut','time','minimum','The clock-out asked for.'),
  f('plannedStartTime','time','minimum','Start of the planned overtime.'),f('plannedEndTime','time','minimum','End of the planned overtime.'),
  f('requestedOtMinutes','integer','minimum','Overtime minutes asked for.'),f('createdAt','datetime','minimum','When it was sent.'),
  f('decidedAt','datetime','minimum','When it was decided.'),f('hasAttachment','boolean','full','Whether a file is attached.')]},
 refusals:[{code:'subject_not_authorised',when:error=>error instanceof HomeAccessError}],
});

const teamToday=defineTool({
 name:'attendance.team_today',pack:'attendance',effect:'read',
 purpose:'How many of the caller\'s own team are present, late, on a half day or absent today. Counts only, no names.',
 owner:'packs/attendance/service.ts#teamAttendanceToday',ownerFunction:teamAttendanceToday,
 input:z.strictObject({}),
 call:(owner,ctx)=>owner(ctx,{date:todayInKualaLumpur(),scopeIds:[]}),
 output:{shape:'object',audience:'manager',fields:[f('date','date','full','The day counted.'),f('present','integer','minimum','Present.'),
  f('late','integer','minimum','Late.'),f('halfDay','integer','minimum','On a half day.'),f('absent','integer','minimum','Absent.')]},
});

const monthSummary=defineTool({
 name:'attendance.month_summary',pack:'attendance',effect:'read',
 purpose:'One page of each employee\'s attendance for a month: days present, late, absent and on leave, hours, overtime and limits passed.',
 owner:'packs/attendance/service.ts#attendanceMonthSummaryPage',ownerFunction:attendanceMonthSummaryPage,
 input:z.strictObject({month:z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/),companyIds:z.array(id).min(1).max(COMPANIES_MAX),page:z.int().min(0).max(1000).optional()}),
 call:async(owner,ctx,input)=>{
  const page=input.page??0;
  const read=await owner(ctx,{month:input.month,companyIds:input.companyIds,page:{page,size:PAGE_SIZE,limit:PAGE_SIZE,offset:page*PAGE_SIZE}});
  return {employees:read.rows,total:read.state.total,hasNext:read.state.hasNext};
 },
 output:{shape:'object',audience:'visible_scope',fields:[
  f('employees','list','minimum','One row per employee.',{of:[f('employmentId','id','never','Record id of the employment.'),f('name','name','minimum','Whose month it is.'),
   f('employeeCode','code','never','Employee code.'),f('present','integer','minimum','Days present.'),f('late','integer','minimum','Days late.'),
   f('halfDay','integer','minimum','Half days.'),f('absent','integer','minimum','Days absent.'),f('leaveDays','number','minimum','Days on leave.'),
   f('workedMinutes','integer','minimum','Minutes worked.'),f('otWorkday','integer','minimum','Overtime minutes on working days.'),
   f('otRestDay','integer','minimum','Overtime minutes on rest days.'),f('otHoliday','integer','minimum','Overtime minutes on public holidays.'),
   f('otCapExceeded','boolean','minimum','Whether overtime passed the monthly legal limit.'),f('over45hWeek','boolean','minimum','Whether a week passed 45 hours.')]}),
  f('total','integer','minimum','How many employees in all.'),f('hasNext','boolean','full','Whether there is another page.')]},
});

const applications=defineTool({
 name:'attendance.applications',pack:'attendance',effect:'read',
 purpose:'One page of attendance and overtime requests in the caller\'s companies, newest first, for an administrator checking what still waits before payroll.',
 owner:'packs/attendance/service.ts#listAttendanceApplicationHistory',ownerFunction:listAttendanceApplicationHistory,
 input:z.strictObject({companyIds:z.array(id).min(1).max(COMPANIES_MAX),status:z.enum(['pending','approved','rejected','cancelled','withdrawn']).optional(),
  attendanceFrom:day.optional(),attendanceTo:day.optional(),page:z.int().min(1).max(1000).optional()})
  .refine(value=>!value.attendanceFrom||!value.attendanceTo||value.attendanceFrom<=value.attendanceTo,{path:['attendanceTo'],message:'the window must not end before it starts'}),
 call:async(owner,ctx,input)=>{
  const {companyIds,page,...filter}=input,read=await owner(ctx,companyIds,{...filter,page:page??1,pageSize:PAGE_SIZE});
  return {requests:read.rows,total:read.total,hasNext:read.page*read.pageSize<read.total};
 },
 output:{shape:'object',audience:'visible_scope',fields:[
  f('requests','list','minimum','The requests on this page.',{of:[f('id','id','never','Record id of the request.'),f('employmentId','id','never','Record id of the employment.'),
   f('companyId','id','never','Record id of the company.'),f('company','label','full','Company name.'),f('employee','name','minimum','Whose request it is.'),
   f('employeeCode','code','never','Employee code.'),f('attendanceDate','date','minimum','The day it is about.'),f('submittedAt','datetime','minimum','When it was sent.'),
   f('status','enum','full','Where it stands.',{values:['pending','approved','rejected','cancelled','withdrawn']}),
   f('applicationType','enum','full','An irregularity or overtime.',{values:['irregularity','self_overtime']})]}),
  f('total','integer','minimum','How many match in all.'),f('hasNext','boolean','full','Whether there is another page.')]},
});

// ── Changes: through the checkpoint only (./changes.ts) ──────────────────────────────────────────────────────

const requestCorrection=defineTool({
 name:'attendance.request_correction',pack:'attendance',effect:'change',
 purpose:'Ask for the caller\'s own attendance on one day to be corrected, or for planned overtime. It goes to their approver; nothing is recorded until then.',
 owner:'packs/attendance/service.ts#requestAttendanceCorrection',ownerFunction:requestAttendanceCorrection,
 input:z.strictObject({employmentId:id,date:day,kind:z.enum(CORRECTION_KINDS),checkIn:time.optional(),checkOut:time.optional(),plannedStart:time.optional(),
  plannedEnd:time.optional(),reason:text(1000),remark:text(1000)}),
 revision:1,humanInputs:['reason','remark'],steps:REQUEST_CORRECTION_STEPS,
 facts:{undo:{possible:true,onlyBy:'affected_person',how:'Cancel the request while it still waits for a decision. An overtime plan is withdrawn on the Approval Status page.',
   with:['attendance.cancel_own_request']},movesMoney:false,affects:'self',regulated:true,alwaysAPerson:null,changesControls:false,decision:false},
 output:{shape:'object',audience:'self',fields:[statusNow]},
});

const cancelOwnRequest=defineTool({
 name:'attendance.cancel_own_request',pack:'attendance',effect:'change',
 purpose:'Cancel the caller\'s own attendance request while it still waits for a decision. Not for overtime plans.',
 owner:'packs/attendance/service.ts#cancelOwnAttendanceCorrection',ownerFunction:cancelOwnAttendanceCorrection,
 input:z.strictObject({requestId:id}),
 revision:1,steps:CANCEL_OWN_REQUEST_STEPS,
 facts:{undo:{possible:false,why:'A cancelled request stays cancelled. The person can send a new one, which is approved again.'},
  movesMoney:false,affects:'self',regulated:false,alwaysAPerson:null,changesControls:false,decision:false},
 output:{shape:'object',audience:'self',fields:[statusNow]},
});

const decideRequest=defineTool({
 name:'attendance.decide_request',pack:'attendance',effect:'change',
 purpose:'Approve or reject another person\'s attendance or overtime request that waits for the caller\'s decision.',
 owner:'packs/attendance/service.ts#decideAttendanceCorrection',ownerFunction:decideAttendanceCorrection,
 input:z.strictObject({requestId:id,decision:z.enum(['approved','rejected']).optional(),rejectReason:text(1000)}),
 // ADR-0151: the person picks the decision, and gives the reason for a rejection, on the card.
 revision:1,humanInputs:['decision','rejectReason'],steps:DECIDE_ATTENDANCE_STEPS,
 facts:{undo:{possible:false,why:'A decision cannot be taken back here. An administrator can withdraw an approved request before payroll uses the day.'},
  movesMoney:true,affects:'others',regulated:true,alwaysAPerson:null,changesControls:false,decision:true},
 output:{shape:'object',audience:'assigned_approver',fields:[statusNow]},
});

export const ATTENDANCE_TOOLS:readonly ToolContract[]=Object.freeze([ownRequests,teamToday,monthSummary,applications,requestCorrection,cancelOwnRequest,decideRequest]);

registerPackTools({pack:'attendance',contracts:ATTENDANCE_TOOLS,internal:ATTENDANCE_TOOL_INTERNAL});
