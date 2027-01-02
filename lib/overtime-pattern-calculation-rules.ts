/** Board 24f1f0c9 (Stage 1) — Overtime Patterns Step 3 "Calculation Rules".
 *
 * The overtime calculation rules a Schedule Group's Overtime Setting holds today (Before/After Shift Overtime, Split
 * Overtime at Midnight, Offset Overtime by Lateness, Show Lateness Exception After Offset, Overtime Rounding Method and
 * Overtime Rounding to Minute), kept per pattern version as the optional definition key `calculationRules`. A definition
 * saved before it has no key and stays byte-for-byte unchanged (same digest), like `dayMinutes` (board 948d1662).
 *
 * Meanings are exactly those of lib/attendance-group-policy.ts. The rules are read by the attendance duration owner
 * (packs/attendance/policy-duration.ts) ONLY for a version-2 group policy revision ("rules from pattern"); version-1
 * revisions keep using the group's own rules. Stage 1 writes no version-2 revision: nothing changes for any company
 * until its switch-over (Stage 2).
 *
 * Order (board 94b2edd0, owner 22 December 2026; 67038202 D3): these rules select the day's eligible minutes; the group's
 * approved limit, minimum and maximum follow; the Overtime Minute Deduction, when it is on, takes the minutes of a break off
 * the day's total; the minutes left choose one range of Step 1 (Overtime Settings) when the pattern has ranges; and they are
 * rounded once, by that range or, for a range with No Rounding, by `rounding` here (finalizePolicyOvertimeDuration in
 * core/attendance-calc.ts). Pure and client-safe; never money. */
import {OvertimePatternError} from './overtime-pattern-model';

export const OVERTIME_CALCULATION_ROUNDING_MODES=['none','down','up','nearest'] as const;
/** The same steps a stored group policy accepts (ATTENDANCE_POLICY_ROUNDING_STEPS), so a Stage 2 switch-over can copy any
 * stored rule faithfully. Kept here, not imported, to avoid an import cycle with the schema owner; a test pins equality. */
export const OVERTIME_CALCULATION_ROUNDING_STEPS=[5,10,15,30,45,60] as const;
/** What Step 3 offers: the same options as Schedule > Overtime (lib/schedule-overtime-setting.ts). */
export const OVERTIME_CALCULATION_OFFERED_MODES=['none','down','up'] as const;
export const OVERTIME_CALCULATION_OFFERED_STEPS=[15,30,45] as const;
export type OvertimeCalculationRoundingMode=typeof OVERTIME_CALCULATION_ROUNDING_MODES[number];
export type OvertimeCalculationRoundingStep=typeof OVERTIME_CALCULATION_ROUNDING_STEPS[number];
/** Board 67038202 — Overtime Minute Deduction: the minutes of a break that employees really take during overtime, taken off
 * the day's total once a day. `upTo` takes them off only while the day's overtime is at most `upToMinutes` (that minute
 * included); `always` takes them off whatever its length. `breakConfirmed` is HR's statement that the minutes are a break nobody
 * works (D5, Employment Act 1955 s.60A): a deduction without it is not a valid setting, whoever posts it. */
export const OVERTIME_MINUTE_DEDUCTION_CONDITIONS=['upTo','always'] as const;
export const OVERTIME_MINUTE_DEDUCTION_MAX=1440;
export type OvertimeMinuteDeduction={condition:'upTo';minutes:number;upToMinutes:number;breakConfirmed:true}|{condition:'always';minutes:number;breakConfirmed:true};
export type OvertimePatternCalculationRules={
 beforeShift:boolean;afterShift:boolean;splitAtMidnight:boolean;offsetLateness:boolean;
 /** Only meaningful (and only true) with offsetLateness. */
 showLatenessExceptionAfterOffset:boolean;
 /** None keeps the eligible whole minutes and has no step; every other mode has a step. A draft may hold a mode
  * whose step is not chosen yet (null); activation refuses it. */
 rounding:{mode:OvertimeCalculationRoundingMode;step:OvertimeCalculationRoundingStep|null};
 /** Absent when off, never null or false: a definition saved before it, or with it off, keeps its bytes and its digest. */
 minuteDeduction?:OvertimeMinuteDeduction;
};
const KEYS=['beforeShift','afterShift','splitAtMidnight','offsetLateness','showLatenessExceptionAfterOffset','rounding'] as const;
function refuse(path:string,detail:string):never{throw new OvertimePatternError({code:'invalid',path,severity:'error',detail});}
function plain(raw:unknown,path:string):Record<string,unknown>{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))refuse(path,'Expected a plain configuration object.');
 if(Object.values(Object.getOwnPropertyDescriptors(raw)).some(d=>'get' in d||'set' in d))refuse(path,'Executable properties are not supported.');
 return raw as Record<string,unknown>;
}
function flag(value:unknown,path:string):boolean{if(typeof value!=='boolean')refuse(path,'Choose an explicit on or off value.');return value;}

/** A whole number of minutes that a day can hold, or null: the one test the screen and the service share. */
export function overtimeDeductionMinutes(value:unknown):number|null{
 return typeof value==='number'&&Number.isInteger(value)&&value>=1&&value<=OVERTIME_MINUTE_DEDUCTION_MAX?value:null;
}
/** The same strict check for a draft and for a version that is switched on: an incomplete deduction is never saved. */
function minuteDeduction(raw:unknown,path:string):OvertimeMinuteDeduction{
 const r=plain(raw,path),condition=r.condition;
 if(condition!=='upTo'&&condition!=='always')refuse(path+'.condition','Choose a Deduction Condition.');
 const keys=['condition','minutes','breakConfirmed',...(condition==='upTo'?['upToMinutes']:[])];
 for(const key of Object.keys(r))if(!keys.includes(key))refuse(`${path}.${key}`,'Unsupported property.');
 const minutes=overtimeDeductionMinutes(r.minutes)??refuse(path+'.minutes',`Enter the Deduction Minutes as a whole number from 1 to ${OVERTIME_MINUTE_DEDUCTION_MAX}.`);
 const upToMinutes=condition==='upTo'?overtimeDeductionMinutes(r.upToMinutes)??refuse(path+'.upToMinutes',`Enter the Maximum Applicable Overtime Duration as a whole number from 1 to ${OVERTIME_MINUTE_DEDUCTION_MAX}.`):0;
 if(r.breakConfirmed!==true)refuse(path+'.breakConfirmed','Confirm that employees take these minutes as a break and do not work them.');
 return condition==='upTo'?{condition,minutes,upToMinutes,breakConfirmed:true}:{condition,minutes,breakConfirmed:true};
}

/** Strict structural validation. Every key is required (no defaults are invented), except the Overtime Minute Deduction, which
 * is absent when it is off; `draft` only lets a rounding mode wait for its step. Show Lateness Exception After Offset needs
 * Offset Overtime by Lateness. */
export function parseOvertimePatternCalculationRules(raw:unknown,path='calculationRules',draft=false):OvertimePatternCalculationRules{
 const r=plain(raw,path);
 for(const key of Object.keys(r))if(key!=='minuteDeduction'&&!(KEYS as readonly string[]).includes(key))refuse(`${path}.${key}`,'Unsupported property.');
 for(const key of KEYS)if(!Object.hasOwn(r,key))refuse(`${path}.${key}`,'Complete every calculation rule.');
 const rounding=plain(r.rounding,path+'.rounding');
 for(const key of Object.keys(rounding))if(key!=='mode'&&key!=='step')refuse(`${path}.rounding.${key}`,'Unsupported property.');
 const mode=rounding.mode;
 if(typeof mode!=='string'||!(OVERTIME_CALCULATION_ROUNDING_MODES as readonly string[]).includes(mode))refuse(path+'.rounding.mode','Choose a supported Overtime Rounding Method.');
 const step=rounding.step===undefined?null:rounding.step;
 if(mode==='none'?step!==null:!(step===null&&draft)&&!(OVERTIME_CALCULATION_ROUNDING_STEPS as readonly unknown[]).includes(step))
  refuse(path+'.rounding.step','No rounding has no step; otherwise choose the Overtime Rounding to Minute.');
 const offsetLateness=flag(r.offsetLateness,path+'.offsetLateness'),show=flag(r.showLatenessExceptionAfterOffset,path+'.showLatenessExceptionAfterOffset');
 if(show&&!offsetLateness)refuse(path+'.showLatenessExceptionAfterOffset','Show Lateness Exception After Offset needs Offset Overtime by Lateness.');
 return {beforeShift:flag(r.beforeShift,path+'.beforeShift'),afterShift:flag(r.afterShift,path+'.afterShift'),splitAtMidnight:flag(r.splitAtMidnight,path+'.splitAtMidnight'),
  offsetLateness,showLatenessExceptionAfterOffset:show,rounding:{mode:mode as OvertimeCalculationRoundingMode,step:step as OvertimeCalculationRoundingStep|null},
  ...(Object.hasOwn(r,'minuteDeduction')?{minuteDeduction:minuteDeduction(r.minuteDeduction,path+'.minuteDeduction')}:{})};
}
/** Step 3's starting values when a pattern has none yet: the same starting values as a new Schedule > Overtime setting
 * (defaultScheduleOvertimeSetting). The editor shows them from the start (67038202) and stores them only with Save draft; a
 * version switched on without rules keeps having none. */
export function defaultOvertimePatternCalculationRules():OvertimePatternCalculationRules{
 return {beforeShift:false,afterShift:true,splitAtMidnight:false,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'down',step:15}};
}
/** True when Step 3 can show and edit the saved rounding with its own options (others are kept, shown as saved). */
export function overtimeCalculationRoundingOffered(rules:Pick<OvertimePatternCalculationRules,'rounding'>):boolean{
 const {mode,step}=rules.rounding;
 return mode==='none'||(OVERTIME_CALCULATION_OFFERED_MODES as readonly string[]).includes(mode)&&(step===null||(OVERTIME_CALCULATION_OFFERED_STEPS as readonly number[]).includes(step));
}
