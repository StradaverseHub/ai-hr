/** Shared, client-safe contract for explicitly activated Schedule Group policies.
 * Formula versions remain with Overtime Patterns. This contract neither authorizes nor approves work.
 * No old group receives these semantics merely because the new module exists. */
import {overtimeDate,overtimeInteger,overtimeKeys,overtimeObject,overtimeRefuse,overtimeUuid} from './overtime-pattern-schema';
import {parseOvertimePatternCalculationRules,type OvertimePatternCalculationRules} from './overtime-pattern-calculation-rules';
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
  backdateLimitDays?:number};
};
export const ATTENDANCE_POLICY_BACKDATE_LIMIT_MAX_DAYS=365;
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
 overtimeKeys(ot,['enabled','beforeShift','afterShift','allowBackdatedWithoutClock','splitAtMidnight','offsetLateness','showLatenessExceptionAfterOffset','approval','autoMethod','rounding','days','backdateLimitDays'],'policy.overtime');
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
 return {version:1,clock:{pairing:choice(clock.pairing,['auto','firstInLastOut'] as const,'policy.clock.pairing'),
  minimumIntervalMinutes:overtimeInteger(clock.minimumIntervalMinutes,0,max,'policy.clock.minimumIntervalMinutes'),
  lateGraceMinutes:overtimeInteger(clock.lateGraceMinutes,0,max,'policy.clock.lateGraceMinutes'),earlyGraceMinutes:overtimeInteger(clock.earlyGraceMinutes,0,max,'policy.clock.earlyGraceMinutes'),
  skipLatenessIfIncomplete:flag(clock.skipLatenessIfIncomplete,'policy.clock.skipLatenessIfIncomplete')},
  overtime:{enabled,beforeShift:flag(ot.beforeShift,'policy.overtime.beforeShift'),afterShift:flag(ot.afterShift,'policy.overtime.afterShift'),
   allowBackdatedWithoutClock:flag(ot.allowBackdatedWithoutClock,'policy.overtime.allowBackdatedWithoutClock'),splitAtMidnight:flag(ot.splitAtMidnight,'policy.overtime.splitAtMidnight'),offsetLateness,
   ...(showException===undefined?{}:{showLatenessExceptionAfterOffset:showException}),
   approval:choice(ot.approval,['manual','auto'] as const,'policy.overtime.approval'),autoMethod:choice(ot.autoMethod,['actual','preApproved','intersect'] as const,'policy.overtime.autoMethod'),
   rounding:{mode,step:rounding.step as AttendanceGroupPolicy['overtime']['rounding']['step']},days,
   ...(backdateLimitDays===undefined?{}:{backdateLimitDays})}};
}
/** Board 24f1f0c9 (Stage 1) — version 2: "calculation rules from the Overtime Pattern".
 * The group keeps approval (Manual/Auto and the Auto method), the unclocked-request permission, Overtime Backdate
 * Control and the per-day-type minimum and maximum minutes (HR question 5: they stay with the Schedule Group). Before/After
 * Shift, Split at Midnight, the lateness offset (and its exception) and Overtime Rounding come from the pattern resolved
 * for the day through its Eligibility and Day Types Included; there is no per-day-type pattern choice.
 *
 * Nothing creates a version-2 revision in Stage 1: validateAttendanceGroupPolicy (every writer and stored reader)
 * still accepts version 1 only. The switch-over (Stage 2) is the only future writer. */
export const ATTENDANCE_GROUP_POLICY_RULE_KEYS=['beforeShift','afterShift','splitAtMidnight','offsetLateness','showLatenessExceptionAfterOffset','rounding'] as const;
export type AttendanceGroupPolicyV2={
 version:2;
 clock:AttendanceGroupPolicy['clock'];
 overtime:Pick<AttendanceGroupPolicy['overtime'],'enabled'|'allowBackdatedWithoutClock'|'approval'|'autoMethod'|'backdateLimitDays'>&{
  days:Record<AttendancePolicyDayClass,{minimumMinutes:number;maximumMinutes:number|null}>};
};
export type StoredAttendanceGroupPolicy=AttendanceGroupPolicy|AttendanceGroupPolicyV2;
export function validateAttendanceGroupPolicyV2(raw:unknown,maxPeriodMinutes:number):AttendanceGroupPolicyV2{
 const max=overtimeInteger(maxPeriodMinutes,1,3*1440,'periodMinutes');
 const root=overtimeObject(raw,'policy');overtimeKeys(root,['version','clock','overtime'],'policy');
 if(root.version!==2)overtimeRefuse('invalid','policy.version','Unsupported attendance policy version.');
 const ot=overtimeObject(root.overtime,'policy.overtime');
 overtimeKeys(ot,['enabled','allowBackdatedWithoutClock','approval','autoMethod','days','backdateLimitDays'],'policy.overtime');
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
 const backdateLimitDays=v1.overtime.backdateLimitDays;
 return {version:2,clock:v1.clock,overtime:{enabled:flag(ot.enabled,'policy.overtime.enabled'),allowBackdatedWithoutClock:v1.overtime.allowBackdatedWithoutClock,
  approval:v1.overtime.approval,autoMethod:v1.overtime.autoMethod,days,...(backdateLimitDays===undefined?{}:{backdateLimitDays})}};
}
/** Any stored revision. Readers that do not yet resolve pattern rules keep calling validateAttendanceGroupPolicy. */
export function validateStoredAttendanceGroupPolicy(raw:unknown,maxPeriodMinutes:number):StoredAttendanceGroupPolicy{
 const version=raw&&typeof raw==='object'?(raw as {version?:unknown}).version:undefined;
 return version===2?validateAttendanceGroupPolicyV2(raw,maxPeriodMinutes):validateAttendanceGroupPolicy(raw,maxPeriodMinutes);
}
/** The calculation rules a version-1 revision holds, in the pattern's Step 3 shape (Stage 2 copies them; tests compare). */
export function attendanceGroupPolicyCalculationRules(policy:AttendanceGroupPolicy):OvertimePatternCalculationRules{
 const ot=policy.overtime;
 return {beforeShift:ot.beforeShift,afterShift:ot.afterShift,splitAtMidnight:ot.splitAtMidnight,offsetLateness:ot.offsetLateness,
  showLatenessExceptionAfterOffset:ot.offsetLateness&&ot.showLatenessExceptionAfterOffset===true,rounding:{mode:ot.rounding.mode,step:ot.rounding.step}};
}
export type AttendancePolicyRulesSource=
 |{state:'known';source:'groupPolicy'|'pattern';policy:AttendanceGroupPolicy}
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
 return {state:'known',source:'pattern',policy:{version:1,clock:{...v2.clock},overtime:{enabled:ot.enabled,
  beforeShift:rules?.beforeShift??false,afterShift:rules?.afterShift??false,allowBackdatedWithoutClock:ot.allowBackdatedWithoutClock,
  splitAtMidnight:rules?.splitAtMidnight??false,offsetLateness:rules?.offsetLateness??false,
  ...(rules?{showLatenessExceptionAfterOffset:rules.offsetLateness&&rules.showLatenessExceptionAfterOffset}:{}),
  approval:ot.approval,autoMethod:ot.autoMethod,
  rounding:rules?{mode:rules.rounding.mode,step:rules.rounding.step}:{mode:'none',step:null},
  days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{...ot.days[key],patternVersionId:ids[key]??null}])) as AttendanceGroupPolicy['overtime']['days'],
  ...(ot.backdateLimitDays===undefined?{}:{backdateLimitDays:ot.backdateLimitDays})}}};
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
