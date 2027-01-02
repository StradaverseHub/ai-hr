/** Shared, client-safe contract for explicitly activated Schedule Group policies.
 * Formula versions remain with Overtime Patterns. This contract neither authorizes nor approves work.
 * No old group receives these semantics merely because the new module exists. */
import {overtimeDate,overtimeInteger,overtimeKeys,overtimeObject,overtimeRefuse,overtimeUuid} from './overtime-pattern-schema';
import {parseOvertimePatternCalculationRules,type OvertimeMinuteDeduction,type OvertimePatternCalculationRules} from './overtime-pattern-calculation-rules';
import {OvertimePatternError} from './overtime-pattern-model';
export const ATTENDANCE_POLICY_DAY_CLASSES=['normal','off','rest','publicHoliday','replacementHoliday'] as const;
export type AttendancePolicyDayClass=typeof ATTENDANCE_POLICY_DAY_CLASSES[number];
/** 2f803985 adds the 45-minute step the Overtime Setting offers (15, 30, 45); 5, 10 and 60 stay valid for stored policies. */
export const ATTENDANCE_POLICY_ROUNDING_STEPS=[5,10,15,30,45,60] as const;
export type AttendanceGroupPolicy={
 version:1;
 clock:{pairing:'auto'|'firstInLastOut';minimumIntervalMinutes:number;lateGraceMinutes:number;earlyGraceMinutes:number;skipLatenessIfIncomplete:boolean};
 overtime:{enabled:boolean;beforeShift:boolean;afterShift:boolean;allowBackdatedWithoutClock:boolean;splitAtMidnight:boolean;offsetLateness:boolean;
  /** 2f803985 — show a lateness exception for lateness that remains after the overtime offset. Only valid
   * with offsetLateness. Optional so policies stored before it keep validating (absent means off). Not yet
   * consumed: exception display arrives with the ADR-0134 execution release. */
  showLatenessExceptionAfterOffset?:boolean;
  approval:'manual'|'auto';autoMethod:'actual'|'preApproved'|'intersect';rounding:{mode:'none'|'down'|'up'|'nearest';step:typeof ATTENDANCE_POLICY_ROUNDING_STEPS[number]|null};
  days:Record<AttendancePolicyDayClass,{minimumMinutes:number;maximumMinutes:number|null;patternVersionId:string|null}>;
  /** 87bd9656 — Overtime Backdate Control: how many days before the submission date an overtime application
   * may be dated. Optional so every policy stored before it keeps validating byte-identically: absent means
   * off. Never stored as null or 0. Enforced at submission (core/attendance.ts), read from the revision in
   * force on the submission date. */
  backdateLimitDays?:number;
  /** e51a0471 — Limitation of Overtime Work: how much working-day overtime one employee is paid at its own pay item in one
   * overtime cut-off period, and the pay item the time above it is paid under. Optional exactly like the backdate limit:
   * absent means off. It never changes a recorded minute or amount; Payroll reads it from the revision in force on the
   * first day of the employee's cut-off period (packs/payroll/overtime-limit.ts). */
  monthlyLimit?:AttendancePolicyMonthlyLimit};
};
/** `maximumMinutes` is the limit in minutes. The setting is typed in hours with two decimals, so a tenth of a minute can
 * occur (104.33 hours is 6,259.8 minutes) and is kept exactly. */
export type AttendancePolicyMonthlyLimit={maximumMinutes:number;excessPayItemId:string};
export const ATTENDANCE_POLICY_BACKDATE_LIMIT_MAX_DAYS=365;
/** The minutes in 31 days: no overtime cut-off period can hold more. */
export const ATTENDANCE_POLICY_MONTHLY_LIMIT_MAX_MINUTES=44_640;
function monthlyLimitOf(raw:unknown,path:string):AttendancePolicyMonthlyLimit{
 const row=overtimeObject(raw,path);overtimeKeys(row,['maximumMinutes','excessPayItemId'],path);
 const minutes=row.maximumMinutes;
 if(typeof minutes!=='number'||!(minutes>0&&minutes<=ATTENDANCE_POLICY_MONTHLY_LIMIT_MAX_MINUTES)||Math.round(minutes*10)/10!==minutes)
  overtimeRefuse('invalid',path+'.maximumMinutes','The monthly overtime limit must be more than zero and at most the hours in 31 days.');
 return {maximumMinutes:minutes,excessPayItemId:overtimeUuid(row.excessPayItemId,path+'.excessPayItemId').toLowerCase()};
}
function flag(value:unknown,path:string):boolean{
 if(typeof value!=='boolean')overtimeRefuse('invalid',path,'Choose an explicit on or off value.');return value;
}
function choice<T extends string>(value:unknown,values:readonly T[],path:string):T{
 if(typeof value!=='string'||!values.includes(value as T))overtimeRefuse('invalid',path,'Choose a supported policy option.');return value as T;
}
/** The server supplies the canonical attendance-period bound; a posted form cannot supply its own cap.
 * The expression timeline supports offsets zero through two, so no period may exceed three days. */
export function validateAttendanceGroupPolicy(raw:unknown,maxPeriodMinutes:number):AttendanceGroupPolicy{
 const max=overtimeInteger(maxPeriodMinutes,1,3*1440,'periodMinutes');
 const root=overtimeObject(raw,'policy');overtimeKeys(root,['version','clock','overtime'],'policy');
 if(root.version!==1)overtimeRefuse('invalid','policy.version','Unsupported attendance policy version.');
 const clock=overtimeObject(root.clock,'policy.clock');
 overtimeKeys(clock,['pairing','minimumIntervalMinutes','lateGraceMinutes','earlyGraceMinutes','skipLatenessIfIncomplete'],'policy.clock');
 const ot=overtimeObject(root.overtime,'policy.overtime');
 overtimeKeys(ot,['enabled','beforeShift','afterShift','allowBackdatedWithoutClock','splitAtMidnight','offsetLateness','showLatenessExceptionAfterOffset','approval','autoMethod','rounding','days','backdateLimitDays','monthlyLimit'],'policy.overtime');
 const enabled=flag(ot.enabled,'policy.overtime.enabled'),rounding=overtimeObject(ot.rounding,'policy.overtime.rounding');
 overtimeKeys(rounding,['mode','step'],'policy.overtime.rounding');
 const mode=choice(rounding.mode,['none','down','up','nearest'] as const,'policy.overtime.rounding.mode');
 if(mode==='none'?rounding.step!==null:!ATTENDANCE_POLICY_ROUNDING_STEPS.includes(rounding.step as never))
  overtimeRefuse('invalid','policy.overtime.rounding.step','No rounding requires no step; otherwise choose 5, 10, 15, 30, 45 or 60 minutes.');
 const offsetLateness=flag(ot.offsetLateness,'policy.overtime.offsetLateness');
 const showException=Object.hasOwn(ot,'showLatenessExceptionAfterOffset')?flag(ot.showLatenessExceptionAfterOffset,'policy.overtime.showLatenessExceptionAfterOffset'):undefined;
 if(showException&&!offsetLateness)overtimeRefuse('invalid','policy.overtime.showLatenessExceptionAfterOffset','Show Lateness Exception After Offset needs Offset Overtime by Lateness.');
 const rawDays=overtimeObject(ot.days,'policy.overtime.days');overtimeKeys(rawDays,[...ATTENDANCE_POLICY_DAY_CLASSES],'policy.overtime.days');
 const days={} as AttendanceGroupPolicy['overtime']['days'];
 for(const key of ATTENDANCE_POLICY_DAY_CLASSES){
  const path='policy.overtime.days.'+key,day=overtimeObject(rawDays[key],path);overtimeKeys(day,['minimumMinutes','maximumMinutes','patternVersionId'],path);
  const minimum=overtimeInteger(day.minimumMinutes,0,max,path+'.minimumMinutes'),maximum=day.maximumMinutes===null?null:overtimeInteger(day.maximumMinutes,0,max,path+'.maximumMinutes');
  if(maximum!==null&&minimum>maximum)overtimeRefuse('invalid',path,'Minimum overtime cannot exceed maximum overtime.');
  const patternVersionId=day.patternVersionId===null?null:overtimeUuid(day.patternVersionId,path+'.patternVersionId');
  if(enabled&&!patternVersionId)overtimeRefuse('invalid',path+'.patternVersionId','An enabled overtime policy needs a central pattern for each day classification.');
  days[key]={minimumMinutes:minimum,maximumMinutes:maximum,patternVersionId};
 }
 const backdateLimitDays=Object.hasOwn(ot,'backdateLimitDays')
  ?overtimeInteger(ot.backdateLimitDays,1,ATTENDANCE_POLICY_BACKDATE_LIMIT_MAX_DAYS,'policy.overtime.backdateLimitDays'):undefined;
 const monthlyLimit=Object.hasOwn(ot,'monthlyLimit')?monthlyLimitOf(ot.monthlyLimit,'policy.overtime.monthlyLimit'):undefined;
 return {version:1,clock:{pairing:choice(clock.pairing,['auto','firstInLastOut'] as const,'policy.clock.pairing'),
  minimumIntervalMinutes:overtimeInteger(clock.minimumIntervalMinutes,0,max,'policy.clock.minimumIntervalMinutes'),
  lateGraceMinutes:overtimeInteger(clock.lateGraceMinutes,0,max,'policy.clock.lateGraceMinutes'),earlyGraceMinutes:overtimeInteger(clock.earlyGraceMinutes,0,max,'policy.clock.earlyGraceMinutes'),
  skipLatenessIfIncomplete:flag(clock.skipLatenessIfIncomplete,'policy.clock.skipLatenessIfIncomplete')},
  overtime:{enabled,beforeShift:flag(ot.beforeShift,'policy.overtime.beforeShift'),afterShift:flag(ot.afterShift,'policy.overtime.afterShift'),
   allowBackdatedWithoutClock:flag(ot.allowBackdatedWithoutClock,'policy.overtime.allowBackdatedWithoutClock'),splitAtMidnight:flag(ot.splitAtMidnight,'policy.overtime.splitAtMidnight'),offsetLateness,
   ...(showException===undefined?{}:{showLatenessExceptionAfterOffset:showException}),
   approval:choice(ot.approval,['manual','auto'] as const,'policy.overtime.approval'),autoMethod:choice(ot.autoMethod,['actual','preApproved','intersect'] as const,'policy.overtime.autoMethod'),
   rounding:{mode,step:rounding.step as AttendanceGroupPolicy['overtime']['rounding']['step']},days,
   ...(backdateLimitDays===undefined?{}:{backdateLimitDays}),...(monthlyLimit===undefined?{}:{monthlyLimit})}};
}
/** Version 2: "calculation rules from the Overtime Pattern" (board 24f1f0c9 Stage 1 contract, 94b2edd0 in use).
 * The group keeps approval (Manual/Auto and the Auto method), the unclocked-request permission, Overtime Backdate
 * Control, the monthly limit (e51a0471) and the per-day-type minimum and maximum minutes (HR question 5: they stay with the Schedule Group). Before/After
 * Shift, Split at Midnight, the lateness offset (and its exception) and Overtime Rounding come from the pattern resolved
 * for the day through its Eligibility and Day Types Included; there is no per-day-type pattern choice.
 *
 * A version-2 revision is written only for a group with no earlier setting or by the company's switch-over (0581's
 * guard as restated in 10440). Version-1 revisions stay stored and readable for their dates. */
export const ATTENDANCE_GROUP_POLICY_RULE_KEYS=['beforeShift','afterShift','splitAtMidnight','offsetLateness','showLatenessExceptionAfterOffset','rounding'] as const;
export type AttendanceGroupPolicyV2={
 version:2;
 clock:AttendanceGroupPolicy['clock'];
 overtime:Pick<AttendanceGroupPolicy['overtime'],'enabled'|'allowBackdatedWithoutClock'|'approval'|'autoMethod'|'backdateLimitDays'|'monthlyLimit'>&{
  days:Record<AttendancePolicyDayClass,{minimumMinutes:number;maximumMinutes:number|null}>};
};
export type StoredAttendanceGroupPolicy=AttendanceGroupPolicy|AttendanceGroupPolicyV2;
export function validateAttendanceGroupPolicyV2(raw:unknown,maxPeriodMinutes:number):AttendanceGroupPolicyV2{
 const max=overtimeInteger(maxPeriodMinutes,1,3*1440,'periodMinutes');
 const root=overtimeObject(raw,'policy');overtimeKeys(root,['version','clock','overtime'],'policy');
 if(root.version!==2)overtimeRefuse('invalid','policy.version','Unsupported attendance policy version.');
 const ot=overtimeObject(root.overtime,'policy.overtime');
 overtimeKeys(ot,['enabled','allowBackdatedWithoutClock','approval','autoMethod','days','backdateLimitDays','monthlyLimit'],'policy.overtime');
 const rawDays=overtimeObject(ot.days,'policy.overtime.days');overtimeKeys(rawDays,[...ATTENDANCE_POLICY_DAY_CLASSES],'policy.overtime.days');
 const days={} as AttendanceGroupPolicyV2['overtime']['days'];
 for(const key of ATTENDANCE_POLICY_DAY_CLASSES){
  const path='policy.overtime.days.'+key,day=overtimeObject(rawDays[key],path);overtimeKeys(day,['minimumMinutes','maximumMinutes'],path);
  const minimum=overtimeInteger(day.minimumMinutes,0,max,path+'.minimumMinutes'),maximum=day.maximumMinutes===null?null:overtimeInteger(day.maximumMinutes,0,max,path+'.maximumMinutes');
  if(maximum!==null&&minimum>maximum)overtimeRefuse('invalid',path,'Minimum overtime cannot exceed maximum overtime.');
  days[key]={minimumMinutes:minimum,maximumMinutes:maximum};
 }
 // The clock section and the shared flags keep the version-1 meaning and validation exactly.
 const neutral={beforeShift:false,afterShift:false,splitAtMidnight:false,offsetLateness:false,rounding:{mode:'none',step:null},
  days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{...days[key],patternVersionId:null}]))};
 const v1=validateAttendanceGroupPolicy({version:1,clock:root.clock,overtime:{...ot,...neutral,enabled:false}},max);
 const {backdateLimitDays,monthlyLimit}=v1.overtime;
 return {version:2,clock:v1.clock,overtime:{enabled:flag(ot.enabled,'policy.overtime.enabled'),allowBackdatedWithoutClock:v1.overtime.allowBackdatedWithoutClock,
  approval:v1.overtime.approval,autoMethod:v1.overtime.autoMethod,days,...(backdateLimitDays===undefined?{}:{backdateLimitDays}),...(monthlyLimit===undefined?{}:{monthlyLimit})}};
}
/** Any stored revision, whichever version its dates use. */
export function validateStoredAttendanceGroupPolicy(raw:unknown,maxPeriodMinutes:number):StoredAttendanceGroupPolicy{
 const version=raw&&typeof raw==='object'?(raw as {version?:unknown}).version:undefined;
 return version===2?validateAttendanceGroupPolicyV2(raw,maxPeriodMinutes):validateAttendanceGroupPolicy(raw,maxPeriodMinutes);
}
/** The group's own fields of a version-1 (or effective) policy as version 2: the moved rules and the per-day-type pattern
 * ids are dropped, nothing else changes. The switch-over writes it; the calculation evidence is checked against it. */
export function attendanceGroupPolicyV2From(policy:AttendanceGroupPolicy):AttendanceGroupPolicyV2{
 const ot=policy.overtime;
 return {version:2,clock:{...policy.clock},overtime:{enabled:ot.enabled,allowBackdatedWithoutClock:ot.allowBackdatedWithoutClock,approval:ot.approval,autoMethod:ot.autoMethod,
  days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:ot.days[key].minimumMinutes,maximumMinutes:ot.days[key].maximumMinutes}])) as AttendanceGroupPolicyV2['overtime']['days'],
  ...(ot.backdateLimitDays===undefined?{}:{backdateLimitDays:ot.backdateLimitDays}),...(ot.monthlyLimit===undefined?{}:{monthlyLimit:{...ot.monthlyLimit}})}};
}
/** 94b2edd0 — where a version-2 revision's rules came from for one attendance day. Present ONLY on a resolved version-2
 * policy, so version-1 evidence keeps its exact fields. `dates` names the pattern pricing each calendar date of the
 * block: the source date alone unless the source pattern splits at midnight. */
export type AttendancePolicyPatternUnavailable='notResolved'|'none'|'dayTypesUnknown'|'calculationRulesMissing'|'assignment'|'calendarUnavailable'|'subjectUnavailable'|'limit';
export type AttendancePolicyPatternBinding=
 |{storedVersion:2;state:'notRequired'}
 |{storedVersion:2;state:'known';sourceDate:string;assignmentId:string;patternVersionId:string;rules:OvertimePatternCalculationRules;
   dates:{date:string;dayClass:AttendancePolicyDayClass;assignmentId:string;patternVersionId:string}[]}
 |{storedVersion:2;state:'unavailable';reason:'patternRulesUnavailable';detail:AttendancePolicyPatternUnavailable};
export type AttendancePolicyEffective={policy:AttendanceGroupPolicy;pattern?:AttendancePolicyPatternBinding};
const held=(policy:AttendanceGroupPolicyV2,detail:AttendancePolicyPatternUnavailable):AttendancePolicyEffective=>({
 // Every moved rule is off and no pattern is named, so no calculation can start from a held policy. The group's own
 // fields stay readable: clocking, approval and Overtime Backdate Control do not need the pattern.
 policy:{version:1,clock:{...policy.clock},overtime:{...policy.overtime,beforeShift:false,afterShift:false,splitAtMidnight:false,offsetLateness:false,rounding:{mode:'none',step:null},
  days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{...policy.overtime.days[key],patternVersionId:null}])) as AttendanceGroupPolicy['overtime']['days']}},
 pattern:{storedVersion:2,state:'unavailable',reason:'patternRulesUnavailable',detail}});
/** The policy every reader uses, from the stored revision. Version 1: the revision exactly as validated, nothing added.
 * Version 2 with overtime on and no resolved pattern is held (never old or default rules). */
export function effectiveAttendanceGroupPolicy(stored:StoredAttendanceGroupPolicy,maxPeriodMinutes:number,
 binding?:AttendancePolicyPatternBinding):AttendancePolicyEffective{
 const policy=validateStoredAttendanceGroupPolicy(stored,maxPeriodMinutes);
 if(policy.version===1)return {policy};
 if(!policy.overtime.enabled){
  const off=attendancePolicyRules(policy,maxPeriodMinutes);
  if(off.state!=='known')throw Error('A disabled overtime policy needs no pattern rules.');
  return {policy:off.policy,pattern:{storedVersion:2,state:'notRequired'}};
 }
 if(binding?.state!=='known')return held(policy,binding?.state==='unavailable'?binding.detail:'notResolved');
 const source=binding.dates.find(row=>row.date===binding.sourceDate);
 if(!source||source.patternVersionId!==binding.patternVersionId||source.assignmentId!==binding.assignmentId)return held(policy,'assignment');
 const resolved=attendancePolicyRules(policy,maxPeriodMinutes,{rules:binding.rules,patternVersionIds:{[source.dayClass]:source.patternVersionId}});
 return resolved.state==='known'?{policy:resolved.policy,pattern:binding}:held(policy,'calculationRulesMissing');
}
/** Validates a resolved policy read back from evidence, whichever version its revision holds. */
export function validateEffectiveAttendanceGroupPolicy(value:AttendancePolicyEffective,maxPeriodMinutes:number):void{
 if(!value.pattern){validateAttendanceGroupPolicy(value.policy,maxPeriodMinutes);return;}
 const expected=effectiveAttendanceGroupPolicy(attendanceGroupPolicyV2From(value.policy),maxPeriodMinutes,value.pattern);
 if(JSON.stringify(sorted(expected))!==JSON.stringify(sorted({policy:value.policy,pattern:value.pattern})))
  overtimeRefuse('invalid','policy.pattern','The policy does not match the Overtime Pattern it names.');
}
const sorted=(value:unknown):unknown=>Array.isArray(value)?value.map(sorted):value&&typeof value==='object'
 ?Object.fromEntries(Object.entries(value).filter(([,item])=>item!==undefined).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,item])=>[key,sorted(item)])):value;
/** The pattern version that prices one calendar date of the block: version 1 names it per day type in the setting,
 * version 2 names it per date. Null means nothing may be calculated for that date. */
export function attendancePolicyPatternVersionOn(selected:AttendancePolicyEffective,date:string,dayClass:AttendancePolicyDayClass):string|null{
 if(!selected.pattern)return selected.policy.overtime.days[dayClass].patternVersionId;
 if(selected.pattern.state!=='known')return null;
 return selected.pattern.dates.find(row=>row.date===date&&row.dayClass===dayClass)?.patternVersionId??null;
}
/** The calculation rules a version-1 revision holds, in the pattern's Step 3 shape (the switch-over check lists them). */
export function attendanceGroupPolicyCalculationRules(policy:AttendanceGroupPolicy):OvertimePatternCalculationRules{
 const ot=policy.overtime;
 return {beforeShift:ot.beforeShift,afterShift:ot.afterShift,splitAtMidnight:ot.splitAtMidnight,offsetLateness:ot.offsetLateness,
  showLatenessExceptionAfterOffset:ot.offsetLateness&&ot.showLatenessExceptionAfterOffset===true,rounding:{mode:ot.rounding.mode,step:ot.rounding.step}};
}
export type AttendancePolicyRulesSource=
 |{state:'known';source:'groupPolicy'|'pattern';policy:AttendanceGroupPolicy;
   /** 67038202: the pattern's Overtime Minute Deduction, beside the policy and never in it. Only a pattern has one: a version-1
    * revision keeps its exact shape, whatever its pattern says. */
   minuteDeduction?:OvertimeMinuteDeduction}
 |{state:'unavailable';reason:'patternRulesUnavailable'};
/** The one place the rules source is decided. Version 1: the revision exactly as validated today; anything supplied for
 * a pattern is ignored, so version-1 arithmetic stays byte-identical. Version 2: the group's own fields with the rules of
 * the pattern resolved for the day the work starts (HR question 1: that pattern's Split at Midnight governs the whole
 * block). The result is the shape the arithmetic owners already read; `patternVersionIds` names the resolved pattern
 * per day class where known. A version-2 revision with overtime on and no resolved rules is unavailable, never guessed. */
export function attendancePolicyRules(policy:StoredAttendanceGroupPolicy,maxPeriodMinutes:number,
 pattern?:{rules:unknown;patternVersionIds?:Partial<Record<AttendancePolicyDayClass,string>>}|null):AttendancePolicyRulesSource{
 const version=policy&&typeof policy==='object'?(policy as {version?:unknown}).version:undefined;
 if(version!==2)return {state:'known',source:'groupPolicy',policy:validateAttendanceGroupPolicy(policy,maxPeriodMinutes)};
 const v2=validateAttendanceGroupPolicyV2(policy,maxPeriodMinutes);
 if(v2.overtime.enabled&&(pattern?.rules===undefined||pattern.rules===null))return {state:'unavailable',reason:'patternRulesUnavailable'};
 // The pattern side is read from another owner: anything malformed there refuses this calculation (unavailable),
 // it never throws past the caller and never falls back to a default. Only known day classes may carry an id.
 let rules:OvertimePatternCalculationRules|null=null;const ids:Partial<Record<AttendancePolicyDayClass,string>>={};
 try{
  rules=pattern?.rules===undefined||pattern.rules===null?null:parseOvertimePatternCalculationRules(pattern.rules);
  const rawIds=pattern?.patternVersionIds??{};
  if(!rawIds||typeof rawIds!=='object'||Array.isArray(rawIds))return {state:'unavailable',reason:'patternRulesUnavailable'};
  for(const [key,id] of Object.entries(rawIds)){
   if(!(ATTENDANCE_POLICY_DAY_CLASSES as readonly string[]).includes(key))return {state:'unavailable',reason:'patternRulesUnavailable'};
   ids[key as AttendancePolicyDayClass]=overtimeUuid(id,'pattern.patternVersionIds.'+key);
  }
 }catch(error){if(error instanceof OvertimePatternError)return {state:'unavailable',reason:'patternRulesUnavailable'};throw error;}
 const ot=v2.overtime;
 return {state:'known',source:'pattern',...(v2.overtime.enabled&&rules?.minuteDeduction?{minuteDeduction:rules.minuteDeduction}:{}),policy:{version:1,clock:{...v2.clock},overtime:{enabled:ot.enabled,
  beforeShift:rules?.beforeShift??false,afterShift:rules?.afterShift??false,allowBackdatedWithoutClock:ot.allowBackdatedWithoutClock,
  splitAtMidnight:rules?.splitAtMidnight??false,offsetLateness:rules?.offsetLateness??false,
  ...(rules?{showLatenessExceptionAfterOffset:rules.offsetLateness&&rules.showLatenessExceptionAfterOffset}:{}),
  approval:ot.approval,autoMethod:ot.autoMethod,
  rounding:rules?{mode:rules.rounding.mode,step:rules.rounding.step}:{mode:'none',step:null},
  days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{...ot.days[key],patternVersionId:ids[key]??null}])) as AttendanceGroupPolicy['overtime']['days'],
  ...(ot.backdateLimitDays===undefined?{}:{backdateLimitDays:ot.backdateLimitDays}),...(ot.monthlyLimit===undefined?{}:{monthlyLimit:{...ot.monthlyLimit}})}}};
}
/** Activation is explicit and future-dated. Caller resolves today using the canonical HR timezone. */
export function attendanceGroupPolicyActivationDate(value:unknown,today:string){
 const date=overtimeDate(value,'effectiveFrom');overtimeDate(today,'today');
 if(date<=today)overtimeRefuse('invalid','effectiveFrom','Choose a future effective date; existing attendance and approvals keep their recorded policy.');
 return date;
}
export type EffectiveAttendanceGroupPolicy={id:string;effectiveFrom:string;effectiveTo:string|null;superseded:boolean;policy:AttendanceGroupPolicy};
/** An uncovered date is legacy mode. Ambiguous active versions refuse rather than choosing query order. */
export function attendanceGroupPolicyOn(versions:readonly EffectiveAttendanceGroupPolicy[],date:string){
 overtimeDate(date,'attendanceDate');
 const active=versions.filter(version=>!version.superseded&&version.effectiveFrom<=date&&(!version.effectiveTo||date<version.effectiveTo));
 if(active.length>1)overtimeRefuse('invalid','policy.history','Overlapping active attendance policies need correction.');
 return active[0]??null;
}
