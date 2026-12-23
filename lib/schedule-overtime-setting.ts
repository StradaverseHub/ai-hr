/** 2f803985 — the Schedule Group › Overtime › Overtime Setting section, as a client-safe contract.
 *
 * The section is a view over the dated group policy (lib/attendance-group-policy.ts). It never stores a
 * second copy: saving writes one append-only policy revision per company that uses the group, starting
 * tomorrow (core/attendance-overtime-setting.ts), and Attendance applies that revision from then through the
 * shared policy execution owner (ADR-0134). Manual is stored as a policy whose overtime is not enabled:
 * attendance then creates no payable overtime, clockings are kept, and HR enters overtime in Payroll.
 * No figure here is money; formulas stay with Overtime Patterns.
 *
 * 94b2edd0 — the calculation rules (Before/After Shift, Split at Midnight, Offset by Lateness, Rounding) and the choice of
 * pattern per day type left this section: they are each Overtime Pattern's Calculation Rules. A company that has not been
 * switched over still holds its own; they are shown as saved (ScheduleOvertimeOwnRules), never edited here. */
import {ATTENDANCE_POLICY_BACKDATE_LIMIT_MAX_DAYS,ATTENDANCE_POLICY_DAY_CLASSES,ATTENDANCE_POLICY_MONTHLY_LIMIT_MAX_MINUTES,attendanceGroupPolicyCalculationRules,validateAttendanceGroupPolicyV2,
 type AttendanceGroupPolicy,type AttendanceGroupPolicyV2,type AttendancePolicyDayClass,type AttendancePolicyMonthlyLimit,type StoredAttendanceGroupPolicy} from './attendance-group-policy';
import type {OvertimePatternCalculationRules} from './overtime-pattern-calculation-rules';

export const SCHEDULE_OVERTIME_AUTO_METHODS=['intersect','actual','preApproved'] as const;
export const SCHEDULE_OVERTIME_BACKDATE_MAX_DAYS=ATTENDANCE_POLICY_BACKDATE_LIMIT_MAX_DAYS;
/** A work period covers at most three calendar days (the policy contract's own ceiling). */
export const SCHEDULE_OVERTIME_DAY_MAX_MINUTES=4320;
export type ScheduleOvertimeDayLimits={minimumMinutes:number;maximumMinutes:number|null};
export type ScheduleOvertimeSetting={
 allowBackdatedWithoutClock:boolean;
 approval:'manual'|'auto';autoMethod:typeof SCHEDULE_OVERTIME_AUTO_METHODS[number];
 /** Overtime below the minimum is not counted; overtime above the maximum is cut to it. Null: no maximum. */
 days:Record<AttendancePolicyDayClass,ScheduleOvertimeDayLimits>;
 /** Overtime Backdate Control: off, or a whole number of days from 1 to 365 (null iff off). */
 backdateControl:boolean;backdateDays:number|null;
 /** e51a0471 — Limitation of Overtime Work. Absent: no limit. */
 monthlyLimit?:AttendancePolicyMonthlyLimit;
};
/** The number of hours the limit box starts with once it is ticked, and the most it accepts (the hours in 31 days). */
export const SCHEDULE_OVERTIME_LIMIT_DEFAULT_HOURS='104';
export const SCHEDULE_OVERTIME_LIMIT_MAX_HOURS=ATTENDANCE_POLICY_MONTHLY_LIMIT_MAX_MINUTES/60;
/** Typed hours (up to two decimals) as minutes, exactly: a hundredth of an hour is six tenths of a minute. Null when it is
 * not a plain positive figure of at most the hours in 31 days. */
export function scheduleOvertimeLimitMinutes(text:string):number|null{
 const match=/^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());if(!match)return null;
 const hundredths=Number(match[1])*100+Number((match[2]??'').padEnd(2,'0'));
 return hundredths>0&&hundredths<=SCHEDULE_OVERTIME_LIMIT_MAX_HOURS*100?hundredths*6/10:null;
}
/** Saved minutes back as the hours that were typed: '104', '104.5', '104.33'. */
export const scheduleOvertimeLimitHours=(minutes:number)=>String(Math.round(minutes*100/60)/100);
/** What a company that is not switched over still holds in its own setting. */
export type ScheduleOvertimeOwnRules={rules:OvertimePatternCalculationRules;patternVersionIds:Record<AttendancePolicyDayClass,string|null>};
const noLimits=()=>Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:0,maximumMinutes:null}])) as ScheduleOvertimeSetting['days'];
export function defaultScheduleOvertimeSetting(approval:ScheduleOvertimeSetting['approval']='manual'):ScheduleOvertimeSetting{
 return {allowBackdatedWithoutClock:false,approval,autoMethod:'actual',days:noLimits(),backdateControl:false,backdateDays:null};
}
/** Reopens a saved policy exactly as saved, whichever version it is. */
export function scheduleOvertimeSettingFromPolicy(policy:StoredAttendanceGroupPolicy):ScheduleOvertimeSetting{
 const ot=policy.overtime,backdateDays=ot.backdateLimitDays??null;
 return {allowBackdatedWithoutClock:ot.allowBackdatedWithoutClock,
  // A disabled stored policy is Manual: it creates no attendance overtime.
  approval:ot.enabled&&ot.approval==='auto'?'auto':'manual',autoMethod:ot.autoMethod,
  days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:ot.days[key].minimumMinutes,maximumMinutes:ot.days[key].maximumMinutes}])) as ScheduleOvertimeSetting['days'],
  backdateControl:backdateDays!==null,backdateDays,...(ot.monthlyLimit?{monthlyLimit:{...ot.monthlyLimit}}:{})};
}
export const scheduleOvertimeOwnRules=(policy:AttendanceGroupPolicy):ScheduleOvertimeOwnRules=>({rules:attendanceGroupPolicyCalculationRules(policy),
 patternVersionIds:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,policy.overtime.days[key].patternVersionId])) as ScheduleOvertimeOwnRules['patternVersionIds']});
/** Whether a save would change anything today: at least one covered company has no change already scheduled. */
export const scheduleOvertimeCanSave=(p:{companies:readonly unknown[];scheduled:readonly unknown[]})=>p.companies.length>p.scheduled.length;
/** Fields of the older form. A page opened before the change (or a crafted post) must not lose a rule silently. */
const OLDER_FIELD=/^ot(?:BeforeShift|AfterShift|SplitAtMidnight|OffsetLateness|ShowLatenessException|RoundingMode|RoundingStep|Scope|CompanyIds|EffectiveFrom|Pattern_.*)$/;
/** Read the section's own fields by VALUE. Checkboxes are absent when unticked; selects always post. */
export function parseScheduleOvertimeSetting(fd:FormData):ScheduleOvertimeSetting{
 if([...fd.keys()].some(key=>OLDER_FIELD.test(key)))
  throw new Error('Overtime calculation rules are now set in Overtime Patterns. Reload this Schedule Group and save again.');
 const on=(key:string)=>{const v=fd.get(key);return v!=null&&v!=='';};
 const approval=fd.get('otApproval');
 if(approval!=='manual'&&approval!=='auto')throw new Error('Choose an Overtime Approval Method.');
 const autoMethod=String(fd.get('otAutoMethod')??'actual');
 if(!(SCHEDULE_OVERTIME_AUTO_METHODS as readonly string[]).includes(autoMethod))throw new Error('Choose an Auto Overtime Approval Method.');
 const backdateControl=on('otBackdateControl');
 const backdateRaw=String(fd.get('otBackdateDays')??'').trim();
 // Whole days only: blank, zero, decimals, signs and anything above the maximum are refused while ticked.
 const backdateDays=backdateControl?(/^\d{1,3}$/.test(backdateRaw)?Number(backdateRaw):NaN):null;
 if(backdateDays!==null&&!(Number.isInteger(backdateDays)&&backdateDays>=1&&backdateDays<=SCHEDULE_OVERTIME_BACKDATE_MAX_DAYS))
  throw new Error(`Enter a whole number of days from 1 to ${SCHEDULE_OVERTIME_BACKDATE_MAX_DAYS} for Allow Backdate Application Within (Days).`);
 // Blank means no limit: no minimum (0) and no maximum.
 const minutes=(key:string)=>{
  const raw=String(fd.get(key)??'').trim();if(!raw)return null;
  const value=/^\d{1,4}$/.test(raw)?Number(raw):NaN;
  if(!(value<=SCHEDULE_OVERTIME_DAY_MAX_MINUTES))throw new Error(`Enter whole minutes from 0 to ${SCHEDULE_OVERTIME_DAY_MAX_MINUTES} for the minimum and maximum overtime, or leave them blank.`);
  return value;
 };
 const days=Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>{
  const minimumMinutes=minutes(`otMinimum_${key}`)??0,maximumMinutes=minutes(`otMaximum_${key}`);
  if(maximumMinutes!==null&&minimumMinutes>maximumMinutes)throw new Error('Minimum overtime minutes cannot be more than the maximum for the same day type.');
  return [key,{minimumMinutes,maximumMinutes}];
 })) as ScheduleOvertimeSetting['days'];
 // e51a0471 — the limit's hours and pay item count only while its box is ticked. Whether the pay item fits every company of the
 // save is the writer's check (core/attendance-overtime-setting.ts); a missing one is refused here.
 let monthlyLimit:AttendancePolicyMonthlyLimit|undefined;
 if(on('otMonthlyLimit')){
  const maximumMinutes=scheduleOvertimeLimitMinutes(String(fd.get('otMonthlyLimitHours')??''));
  if(maximumMinutes===null)throw new Error(`Enter the maximum overtime hours in one month: more than 0, at most ${SCHEDULE_OVERTIME_LIMIT_MAX_HOURS}, with up to two decimals.`);
  const excessPayItemId=String(fd.get('otExcessPayItem')??'').trim().toLowerCase();
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(excessPayItemId))throw new Error('Choose the pay item for overtime above the monthly maximum.');
  monthlyLimit={maximumMinutes,excessPayItemId};
 }
 // An unticked control drops any stale day count.
 return {allowBackdatedWithoutClock:on('otAllowBackdated'),approval,autoMethod:autoMethod as ScheduleOvertimeSetting['autoMethod'],days,backdateControl,backdateDays,
  ...(monthlyLimit?{monthlyLimit}:{})};
}
/** The stored policy for one company: version 2, with no calculation rule and no pattern choice. Clock pairing and grace are
 * not part of this section: they carry forward from the company's saved revision, or start from the group's own grace periods.
 * The backdate limit and the monthly limit are this save's own choices, never carried forward; off writes no key at all. */
export function scheduleOvertimeSettingPolicy(setting:ScheduleOvertimeSetting,base:{previous:StoredAttendanceGroupPolicy|null;
 lateGraceMinutes:number;earlyGraceMinutes:number}):AttendanceGroupPolicyV2{
 return validateAttendanceGroupPolicyV2({version:2,
  clock:base.previous?{...base.previous.clock}:{pairing:'auto',minimumIntervalMinutes:0,lateGraceMinutes:Math.max(0,Math.trunc(base.lateGraceMinutes)),
   earlyGraceMinutes:Math.max(0,Math.trunc(base.earlyGraceMinutes)),skipLatenessIfIncomplete:false},
  overtime:{enabled:setting.approval==='auto',allowBackdatedWithoutClock:setting.allowBackdatedWithoutClock,approval:setting.approval,autoMethod:setting.autoMethod,
   days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{...setting.days[key]}])),
   ...(setting.backdateControl?{backdateLimitDays:setting.backdateDays}:{}),...(setting.monthlyLimit?{monthlyLimit:{...setting.monthlyLimit}}:{})}},4320);
}
