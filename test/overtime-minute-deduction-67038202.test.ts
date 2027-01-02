/** Board 67038202 — Overtime Minute Deduction: the minutes of a break that employees really take during overtime come off the day once,
 * after the Schedule Group's limits and before the range and the rounding. Pure (no database). Every expected number is worked out by
 * hand beside its case; the shift is 09:00 to 18:00 unless a case says otherwise. The way from a clock to a payslip and to Replacement
 * Credit is in overtime-minute-deduction-67038202-db.test.ts, the screens in overtime-minute-deduction-67038202.dom.test.tsx. */
import {createTranslator,type AbstractIntlMessages} from 'next-intl';
import {describe,expect,it} from 'vitest';
import {attendancePolicyClockPlacement,attendancePolicySchedulePlacement,attendancePolicyWorkPlacement,type PolicySchedulePlacementInput} from '../core/attendance-policy-schedule';
import type {AttendancePolicyExecutionContext} from '../core/attendance';
import {finalizePolicyOvertimeDuration,limitPolicyOvertimeDuration} from '../core/attendance-calc';
import {composePayrollOvertime,type PayrollOvertimePatternLine} from '../core/payroll-overtime-pattern';
import {overtimeDeductionRuleText,overtimeDeductionText} from '../components/overtime-deduction-text';
import {overtimeDeductionForm,readOvertimeDeductionForm} from '../components/overtime-patterns/minute-deduction-card';
import {ATTENDANCE_POLICY_DAY_CLASSES,attendanceGroupPolicyCalculationRules,attendanceGroupPolicyV2From,attendancePolicyRules,effectiveAttendanceGroupPolicy,validateAttendanceGroupPolicy,
 type AttendanceGroupPolicy,type AttendancePolicyPatternBinding} from '../lib/attendance-group-policy';
import {attendancePolicyClockMillisecondEvidence} from '../lib/attendance-policy-clocks';
import type {PolicyCalendarProof} from '../lib/attendance-policy-calendar';
import {creditTiersAfterBreak,extendedHoursCreditDays} from '../lib/extended-hours';
import {overtimeDeductionNote,overtimeMinutesToDeduct,readOvertimeDeductionFigures,type OvertimeDeductionFigures} from '../lib/overtime-minute-deduction';
import type {OvertimeMonthlyLimitEvidence} from '../lib/overtime-monthly-limit';
import {defaultOvertimePatternCalculationRules,parseOvertimePatternCalculationRules,type OvertimeMinuteDeduction,type OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import {blankOvertimePattern,overtimeEditorDefinition} from '../lib/overtime-pattern-editor-scope';
import {withOvertimeDayTypes} from '../lib/overtime-pattern-guided';
import {overtimePatternRanges} from '../lib/overtime-pattern-ranges';
import {validateOvertimePattern,validateOvertimePatternDraft} from '../lib/overtime-pattern-schema';
import {overtimeSettingsPreview,overtimeSettingsToDefinition,type OvertimeSettingsRow} from '../lib/overtime-pattern-settings';
import {prepareOvertimeStarter} from '../lib/overtime-pattern-starters';
import {formulaOvertimeRecord,wholeOvertimeMinutes} from '../lib/overtime-records';
import {overtimeRulesMonth,overtimeRulesPlanGroups,type OvertimeComparedDay} from '../lib/overtime-rules-comparison';
import {attendancePolicyBreakTaken,attendancePolicyMinuteDeduction,deriveAttendancePolicyDurationProposal,type PolicyDurationProposal,type PolicyDurationProposalInputV2} from '../packs/attendance/policy-duration';
import {attendancePolicyExecutionProposal} from '../packs/attendance/policy-execution-proposal';
import type {PolicyFormulaInput} from '../packs/attendance/policy-formula-input';
import {attendancePolicyUnclockedWorkComparison,attendancePolicyWorkInput,type PolicyWorkInput} from '../packs/attendance/policy-work-input';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';

const messages={en,ms,ta,th,vi:viMessages,zh} as unknown as Record<'en'|'ms'|'ta'|'th'|'vi'|'zh',AbstractIntlMessages>;
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const DATE='2026-10-23',NEXT='2026-10-24',companyId=id(2),versionId=id(4),assignmentId=id(5),ITEM_A=id(20),ITEM_B=id(21);
const WITHIN:OvertimeMinuteDeduction={condition:'upTo',minutes:30,upToMinutes:180,breakConfirmed:true};
const ALWAYS:OvertimeMinuteDeduction={condition:'always',minutes:30,breakConfirmed:true};
const PLAIN:OvertimePatternCalculationRules={beforeShift:false,afterShift:true,splitAtMidnight:false,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'none',step:null}};
const DOWN15={mode:'down',step:15} as const;
type Limits={minimum?:number;maximum?:number;approved?:number};
function groupPolicy(limits:Limits={},own:OvertimePatternCalculationRules=PLAIN,backdated=false):AttendanceGroupPolicy{
 const {minuteDeduction:_pattern,...rules}=own;
 return validateAttendanceGroupPolicy({version:1,clock:{pairing:'auto',minimumIntervalMinutes:0,lateGraceMinutes:0,earlyGraceMinutes:0,skipLatenessIfIncomplete:false},
  overtime:{enabled:true,...rules,allowBackdatedWithoutClock:backdated,approval:'auto',autoMethod:limits.approved===undefined?'actual':'intersect',
   days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:limits.minimum??0,maximumMinutes:limits.maximum??null,patternVersionId:versionId}]))}},4320);
}
type DayClass='normal'|'rest'|'publicHoliday'|'off';
const MONEY={normal:'workday',off:'workday',rest:'rest_day',publicHoliday:'holiday'} as const;
const calendar=(date:string,dayClass:DayClass='normal'):PolicyCalendarProof=>({state:'known',date,companyId,dayClass,moneyDay:MONEY[dayClass],references:['fictional-calendar:'+date]});
const calculated=(value:PolicyDurationProposal)=>{if(value.status!=='calculated')throw Error('Expected a calculated day, got '+JSON.stringify(value));return value;};
const figures=(value:Partial<OvertimeDeductionFigures>):OvertimeDeductionFigures=>({condition:'upTo',configured:30,upTo:180,actual:120,eligible:120,breakAlreadyOut:0,deducted:30,result:90,...value});

/** The duration owner alone: `minutes` of overtime right after the shift. */
function owner(p:{minutes:number;deduction?:OvertimeMinuteDeduction;rules?:Partial<OvertimePatternCalculationRules>;limits?:Limits;alreadyOut?:number;ranges?:OvertimeSettingsRow[];nextClass?:DayClass}){
 const end=18*60,limits=p.limits??{},work=[{from:end,to:end+p.minutes}];
 const ranges=p.ranges?overtimePatternRanges(validateOvertimePattern(overtimeSettingsToDefinition(withOvertimeDayTypes(blankOvertimePattern({code:'MYR',minorScale:2}),['workday','rest_day']),{rows:p.ranges,dayHours:''}))):null;
 const input:PolicyDurationProposalInputV2={sourceDate:DATE,companyId,periodMinutes:4320,policy:attendanceGroupPolicyV2From(groupPolicy(limits)),
  patternRules:{rules:{...PLAIN,...p.rules,...(p.deduction?{minuteDeduction:p.deduction}:{})}},...(p.deduction?{breakAlreadyOutMinutes:p.alreadyOut??0}:{}),
  workedIntervals:[{from:540,to:end+p.minutes}],eligibleActualIntervals:work,eligiblePlannedIntervals:limits.approved===undefined?null:[{from:end,to:end+limits.approved}],
  unpaidIntervals:[],lateOffsetIntervals:[],calendar:[calendar(DATE),calendar(NEXT,p.nextClass)],method:limits.approved===undefined?'actual':'intersect',approval:'policyAuto',
  allocationByClass:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,'earliest'])) as PolicyDurationProposalInputV2['allocationByClass'],
  rangesByDate:ranges?{[DATE]:ranges,[NEXT]:ranges}:{}};
 return calculated(deriveAttendancePolicyDurationProposal(input));
}

type Span=[string,string];
/** Clock times of the source date; an hour of 24 and more is the next day. */
const at=(text:string)=>{const [h,m]=text.split(':').map(Number);return h*60+m;};
const LUNCH:NonNullable<PolicySchedulePlacementInput['breakPeriods']>[number]={start:'13:00',end:'14:00'};
/** The composition Attendance, Payroll and Replacement Credit share, from the schedule and the clocks of a switched-over day. */
function day(p:{worked:Span[];dayClass?:DayClass;deduction?:OvertimeMinuteDeduction;rules?:Partial<OvertimePatternCalculationRules>;shift?:Partial<PolicySchedulePlacementInput>;nextClass?:DayClass;attested?:boolean}){
 const dayClass=p.dayClass??'normal',rules:OvertimePatternCalculationRules={...PLAIN,...p.rules,...(p.deduction?{minuteDeduction:p.deduction}:{})};
 const binding:AttendancePolicyPatternBinding={storedVersion:2,state:'known',sourceDate:DATE,assignmentId,patternVersionId:versionId,rules,
  dates:[{date:DATE,dayClass,assignmentId,patternVersionId:versionId},...(rules.splitAtMidnight?[{date:NEXT,dayClass:p.nextClass??'normal' as const,assignmentId,patternVersionId:versionId}]:[])]};
 const {policy,pattern}=effectiveAttendanceGroupPolicy(attendanceGroupPolicyV2From(groupPolicy({},PLAIN,p.attested)),4320,binding);
 expect(pattern?.state).toBe('known');
 const shift:PolicySchedulePlacementInput={start:'09:00',end:'18:00',crossesMidnight:false,dailyCutoffMinutes:null,durationOnly:false,flexiDuration:false,dayType:MONEY[dayClass],
  breakMinutes:60,breakPeriods:[LUNCH],flexibleBreakMinutes:null,otWindows:null,includeGraceInLateness:false,includeGraceInEarlyOut:false,...p.shift};
 const context:Extract<AttendancePolicyExecutionContext,{state:'policy'}>={state:'policy',employmentId:id(6),date:DATE,companyId,timeZone:'Asia/Kuala_Lumpur',
  selected:{id:id(3),companyId,ruleId:id(7),ordinal:1,effectiveFrom:DATE,policy,pattern,activation:{epoch:1,actorUserId:id(8),recordedAt:'2026-10-22T00:00:00.000Z',reason:'Fictional setting'}},
  resolvedClock:policy.clock,schedule:{...shift,breakPeriods:shift.breakPeriods?.map(row=>({...row}))??null,source:'default-shift',shiftId:null,ruleId:id(7),normalMinutes:480},
  calendar:[calendar(DATE,dayClass),calendar(NEXT,p.nextClass)],clockPlacement:attendancePolicyClockPlacement(shift),workPlacement:attendancePolicyWorkPlacement(shift),placement:attendancePolicySchedulePlacement(shift,policy)};
 let work:PolicyWorkInput;
 if(p.attested){
  const midnight=Date.parse(DATE+'T00:00:00+08:00'),compared=attendancePolicyUnclockedWorkComparison(context,{version:1,completeWorkedDay:true,sourceDate:DATE,reason:'Fictional testimony',
   intervals:p.worked.map(([from,to])=>({fromEpochMillisecond:midnight+at(from)*60000,toEpochMillisecond:midnight+at(to)*60000}))},midnight+3*86400000);
  if(compared.state!=='known')throw Error('Expected attested work');work=compared.work;
 }else work=attendancePolicyWorkInput(context,attendancePolicyClockMillisecondEvidence(p.worked.flatMap(([from,to],index)=>[
  {id:`in_${index}`,atMilliseconds:at(from)*60000,direction:'in' as const},{id:`out_${index}`,atMilliseconds:at(to)*60000,direction:'out' as const}]),policy.clock,4320));
 const definition=prepareOvertimeStarter('ot15','day','earliest');
 // As the real reader does: the source date alone, and the next date only where the overtime is split at midnight.
 const formulas:PolicyFormulaInput={state:'known',authority:'sourceOnly',references:(rules.splitAtMidnight?[DATE,NEXT]:[DATE]).map(date=>{const on=date===DATE?dayClass:p.nextClass??'normal';
  return {state:'known',date,dayClass:on,moneyDay:MONEY[on],versionId,definition,definitionDigest:'a'.repeat(64),activeState:{id:id(9),sequence:1,effectiveFrom:DATE},earningReferences:[]};})};
 const result=attendancePolicyExecutionProposal(context,work,formulas);
 if(result.state!=='proposed')throw Error('Expected a proposal, got '+JSON.stringify(result));
 return calculated(result.duration);
}
const taken=(value:ReturnType<typeof day>)=>({eligible:value.minuteDeduction?.eligible,out:value.minuteDeduction?.breakAlreadyOut,deducted:value.minuteDeduction?.deducted,paid:value.payableMinutes});

describe('67038202 · what a setting may hold',()=>{
 const parse=(minuteDeduction:unknown,draft=false)=>parseOvertimePatternCalculationRules({...PLAIN,minuteDeduction},'calculationRules',draft).minuteDeduction;
 it('keeps both conditions exactly, and only a limit that applies',()=>{
  expect(parse(WITHIN)).toEqual({condition:'upTo',minutes:30,upToMinutes:180,breakConfirmed:true});
  expect(parse(ALWAYS)).toEqual({condition:'always',minutes:30,breakConfirmed:true});
  expect(parse({...WITHIN,minutes:1,upToMinutes:1})).toMatchObject({minutes:1,upToMinutes:1});
  expect(parse({...WITHIN,minutes:1440,upToMinutes:1440})).toMatchObject({minutes:1440,upToMinutes:1440});
 });
 /** A draft is as strict as a version that is switched on: an unfinished deduction is never stored. */
 it.each<[string,unknown,string]>([
  ['no confirmation',{condition:'upTo',minutes:30,upToMinutes:180},'breakConfirmed'],
  ['a confirmation that is not ticked',{...WITHIN,breakConfirmed:false},'breakConfirmed'],
  ['a confirmation that only looks ticked',{...WITHIN,breakConfirmed:'true'},'breakConfirmed'],
  ['no minutes',{condition:'always',breakConfirmed:true},'minutes'],
  ['zero minutes',{...ALWAYS,minutes:0},'minutes'],
  ['more than a day',{...ALWAYS,minutes:1441},'minutes'],
  ['part of a minute',{...ALWAYS,minutes:30.5},'minutes'],
  ['minutes as text',{...ALWAYS,minutes:'30'},'minutes'],
  ['the first condition without its limit',{condition:'upTo',minutes:30,breakConfirmed:true},'upToMinutes'],
  ['a limit of zero',{...WITHIN,upToMinutes:0},'upToMinutes'],
  ['a limit beside the second condition',{...ALWAYS,upToMinutes:180},'upToMinutes'],
  ['another condition',{...WITHIN,condition:'sometimes'},'condition'],
  ['an unknown key',{...WITHIN,note:'x'},'note'],
  ['off written as false',false,'minuteDeduction'],
  ['off written as null',null,'minuteDeduction'],
 ])('refuses %s, in a draft as well',(_name,value,path)=>{
  for(const draft of [true,false]){
   let issue:{path:string}|undefined;try{parse(value,draft);}catch(error){issue=(error as {issue:{path:string}}).issue;}
   expect(issue?.path,'draft '+draft).toMatch(new RegExp(path+'$'));
  }
 });
 it('cannot be combined with the older deductions of a formula pattern',()=>{
  const definition=prepareOvertimeStarter('ot15','day','earliest');
  definition.currency={code:'MYR',minorScale:2};
  expect(validateOvertimePatternDraft({...definition,calculationRules:{...PLAIN,minuteDeduction:WITHIN}}).calculationRules?.minuteDeduction).toEqual(WITHIN);
  const older={...definition,deductions:[{id:'older',resource:'lateIn',basis:'day',unit:'minutes',when:{id:'older_when',type:'constant',value:true},amount:{id:'older_minutes',type:'literal',unit:'minutes',value:'15'}}]};
  expect(validateOvertimePatternDraft({...older,calculationRules:PLAIN}).deductions).toHaveLength(1);
  expect(()=>validateOvertimePatternDraft({...older,calculationRules:{...PLAIN,minuteDeduction:WITHIN}})).toThrow('already has deductions of its own');
 });
 it('leaves a definition without it byte for byte as it was, and takes it from the editor only when it is posted',()=>{
  const saved={...blankOvertimePattern({code:'MYR',minorScale:2}),calculationRules:{...PLAIN}};
  const read=validateOvertimePatternDraft(structuredClone(saved));
  expect(JSON.stringify(read.calculationRules)).toBe('{"beforeShift":false,"afterShift":true,"splitAtMidnight":false,"offsetLateness":false,"showLatenessExceptionAfterOffset":false,"rounding":{"mode":"none","step":null}}');
  expect(JSON.stringify(validateOvertimePatternDraft(read))).toBe(JSON.stringify(read));
  expect(Object.hasOwn(defaultOvertimePatternCalculationRules(),'minuteDeduction')).toBe(false);
  // What the editor posts is validated by the same draft check before it is stored.
  const edit=(calculationRules:unknown)=>validateOvertimePatternDraft(overtimeEditorDefinition(read,{eligibility:read.eligibility,calculationRules},'MYR')).calculationRules;
  expect(edit({...PLAIN,minuteDeduction:WITHIN})).toEqual({...PLAIN,minuteDeduction:WITHIN});
  expect(()=>edit({...PLAIN,minuteDeduction:{...WITHIN,breakConfirmed:false}})).toThrow('Confirm that employees take these minutes as a break');
 });
 it('the form says which fields are missing, and holds no half setting',()=>{
  const form=overtimeDeductionForm(undefined);
  expect(form).toEqual({on:false,condition:'upTo',minutes:'',upToMinutes:'',confirmed:false});
  expect(readOvertimeDeductionForm(form)).toEqual({missing:[]});
  expect(readOvertimeDeductionForm({...form,on:true})).toEqual({missing:['minutes','upToMinutes','breakConfirmed']});
  expect(readOvertimeDeductionForm({...form,on:true,condition:'always'})).toEqual({missing:['minutes','breakConfirmed']});
  expect(readOvertimeDeductionForm({on:true,condition:'upTo',minutes:' 30 ',upToMinutes:'180',confirmed:true})).toEqual({missing:[],value:WITHIN});
  expect(readOvertimeDeductionForm({on:true,condition:'always',minutes:'30',upToMinutes:'180',confirmed:true})).toEqual({missing:[],value:ALWAYS});
  for(const saved of [WITHIN,ALWAYS])expect(readOvertimeDeductionForm(overtimeDeductionForm(saved)).value).toEqual(saved);
 });
});

describe('67038202 · the examples of the request',()=>{
 /** [overtime, left before rounding, paid with Round Down to 15]. */
 it.each([[60,30,30],[100,70,60],[120,90,90],[150,120,120],[180,150,150],[181,181,180],[240,240,240],[30,0,0],[20,0,0]])
 ('30 minutes, only up to 180: %i minutes leave %i, and %i after rounding',(minutes,left,rounded)=>{
  expect(owner({minutes,deduction:WITHIN}).payableMinutes).toBe(left);
  expect(owner({minutes,deduction:WITHIN,rules:{rounding:DOWN15}}).payableMinutes).toBe(rounded);
  expect(minutes-overtimeMinutesToDeduct(WITHIN,minutes)).toBe(left);
 });
 it.each([[120,90,90],[181,151,150],[240,210,210],[500,470,465],[30,0,0],[20,0,0]])
 ('30 minutes always: %i minutes leave %i, and %i after rounding',(minutes,left,rounded)=>{
  expect(owner({minutes,deduction:ALWAYS}).payableMinutes).toBe(left);
  expect(owner({minutes,deduction:ALWAYS,rules:{rounding:DOWN15}}).payableMinutes).toBe(rounded);
 });
 it('records what it did, before the rounding',()=>{
  expect(owner({minutes:181,deduction:WITHIN,rules:{rounding:DOWN15}}).minuteDeduction).toEqual(figures({actual:181,eligible:181,deducted:0,result:181}));
  expect(owner({minutes:100,deduction:WITHIN,rules:{rounding:DOWN15}}).minuteDeduction).toEqual(figures({actual:100,eligible:100,result:70}));
  expect(owner({minutes:20,deduction:ALWAYS}).minuteDeduction).toEqual(figures({condition:'always',upTo:null,actual:20,eligible:20,deducted:20,result:0}));
 });
});

describe('67038202 · after the limits, before the range and the rounding (D3)',()=>{
 const steps=(value:ReturnType<typeof owner>)=>value.classes[0].steps.filter(step=>step.before!==step.after).map(step=>[step.kind,step.before,step.after]);
 it('a minimum of 60 is asked of the 60 minutes worked, not of the 30 left',()=>{
  const value=owner({minutes:60,deduction:WITHIN,limits:{minimum:60}});
  expect(value.payableMinutes).toBe(30);expect(steps(value)).toEqual([['minuteDeduction',60,30]]);
  const below=owner({minutes:59,deduction:WITHIN,limits:{minimum:60}});
  expect(below.payableMinutes).toBe(0);expect(below.minuteDeduction).toMatchObject({eligible:0,deducted:0,result:0});
  expect(attendancePolicyMinuteDeduction(below),'nothing to explain on a day without overtime').toBeNull();
 });
 it('a maximum of 120 comes first: 200 minutes are 120, within the limit of 180, and leave 90',()=>{
  const value=owner({minutes:200,deduction:WITHIN,limits:{maximum:120},rules:{rounding:{mode:'down',step:60}}});
  expect(steps(value)).toEqual([['maximum',200,120],['minuteDeduction',120,90],['rounding',90,60]]);
  expect(value.minuteDeduction).toEqual(figures({actual:200,eligible:120}));
 });
 it('approved overtime below the time worked comes first: 210 worked, 120 approved, 90 left',()=>{
  const value=owner({minutes:210,deduction:WITHIN,limits:{approved:120}});
  expect(value.payableMinutes).toBe(90);expect(value.minuteDeduction).toEqual(figures({actual:210,eligible:120}));
 });
 it('500 minutes less 30 use the range for 470',()=>{
  const row=(from:string,to:string,earningItemId:string):OvertimeSettingsRow=>({from,to,rounding:'none',roundTo:'',unit:'hours',earningItemId,remark:''});
  const ranges=[row('0','480',ITEM_A),row('481','',ITEM_B)];
  expect(owner({minutes:500,ranges}).classes[0].range).toMatchObject({tierId:'ot_ranges_1',minutes:500});
  const less=owner({minutes:500,ranges,deduction:ALWAYS});
  expect(less.classes[0].range).toMatchObject({tierId:'ot_ranges_0',minutes:470});expect(less.payableMinutes).toBe(470);
 });
 it('a range that rounds does it once, on what is left: 120 less 30 is 90, down to 60',()=>{
  const ranges:OvertimeSettingsRow[]=[{from:'0',to:'',rounding:'down',roundTo:'60',unit:'hours',earningItemId:ITEM_A,remark:''}];
  const value=owner({minutes:120,ranges,deduction:WITHIN,rules:{rounding:{mode:'up',step:45}}});
  expect(value.payableMinutes).toBe(60);expect(value.classes[0].range).toMatchObject({minutes:90,roundedBy:'range'});
 });
 it('the parts still add up to the minutes worked, and the paid minutes keep a place on the clock',()=>{
  const value=owner({minutes:120,deduction:WITHIN});
  expect(value.classes[0].eligibleMinutes).toBe(120);expect(value.parts.map(part=>part.minutes)).toEqual([120]);
  expect(value.parts.flatMap(part=>part.allocations)).toEqual([{from:1080,to:1170}]);expect(value.classes[0].unplacedPayableMinutes).toBe(0);
 });
 it('the limits are one function: the finalizer starts from the same result',()=>{
  const input={policy:groupPolicy({minimum:60,maximum:120}).overtime,dayClass:'normal' as const,approvedEligibleMinutes:200,preApprovedLimitMinutes:null,periodMinutes:4320};
  expect(limitPolicyOvertimeDuration(input)).toMatchObject({status:'known',minutes:120,open:true});
  expect(finalizePolicyOvertimeDuration(input)).toMatchObject({minutes:120});
  expect(finalizePolicyOvertimeDuration({...input,deductMinutes:0})).toEqual(finalizePolicyOvertimeDuration(input));
  expect(finalizePolicyOvertimeDuration({...input,deductMinutes:130})).toMatchObject({minutes:0});
  for(const deductMinutes of [-1,1.5,4321])expect(()=>finalizePolicyOvertimeDuration({...input,deductMinutes})).toThrow('Invalid overtime minute deduction');
 });
 it('never guesses the break that is already out',()=>{
  const input=attendanceGroupPolicyV2From(groupPolicy());
  expect(()=>deriveAttendancePolicyDurationProposal({sourceDate:DATE,companyId,periodMinutes:4320,policy:input,patternRules:{rules:{...PLAIN,minuteDeduction:WITHIN}},workedIntervals:[{from:540,to:1200}],
   eligibleActualIntervals:[{from:1080,to:1200}],eligiblePlannedIntervals:null,unpaidIntervals:[],lateOffsetIntervals:[],calendar:[calendar(DATE)],method:'actual',approval:'policyAuto',allocationByClass:{normal:'earliest'}}))
   .toThrow('needs the break minutes already taken off');
 });
});

describe('67038202 · once a day, from the day\'s total (D2)',()=>{
 it('before and after the shift: 60 and 120 are 180, so 150 count; one minute more and nothing is taken off',()=>{
  expect(taken(day({worked:[['08:00','20:00']],rules:{beforeShift:true},deduction:WITHIN}))).toEqual({eligible:180,out:0,deducted:30,paid:150});
  expect(taken(day({worked:[['07:59','20:00']],rules:{beforeShift:true},deduction:WITHIN}))).toEqual({eligible:181,out:0,deducted:0,paid:181});
 });
 it('split at midnight: the earliest date gives first, the next date only what is missing',()=>{
  const perDate=(value:ReturnType<typeof day>)=>value.classes.map(row=>[row.calendarDate,row.dayClass,row.payableMinutes]);
  // 18:00 to midnight is 360, midnight to 02:00 is 120: one deduction, not one for each date.
  const long=day({worked:[['09:00','26:00']],rules:{splitAtMidnight:true},deduction:ALWAYS,nextClass:'rest'});
  expect(perDate(long)).toEqual([[DATE,'normal',330],[NEXT,'rest',120]]);expect(taken(long)).toEqual({eligible:480,out:0,deducted:30,paid:450});
  // A shift to 23:45 leaves 15 minutes before midnight: 15 come off there and 15 off the next date.
  const short=day({worked:[['14:45','26:00']],rules:{splitAtMidnight:true},deduction:ALWAYS,nextClass:'rest',shift:{start:'14:45',end:'23:45',breakMinutes:0,breakPeriods:null}});
  expect(perDate(short)).toEqual([[DATE,'normal',0],[NEXT,'rest',105]]);expect(taken(short)).toEqual({eligible:135,out:0,deducted:30,paid:105});
 });
 it('the limit is asked of both dates together: 240 and 60 are 300, above 180',()=>{
  const value=day({worked:[['11:00','25:00']],rules:{splitAtMidnight:true},deduction:WITHIN,shift:{start:'11:00',end:'20:00',breakMinutes:0,breakPeriods:null}});
  expect(value.classes.map(row=>row.payableMinutes)).toEqual([240,60]);expect(taken(value)).toEqual({eligible:300,out:0,deducted:0,paid:300});
 });
});

describe('67038202 · a break is never taken off twice (D4)',()=>{
 const AFTER:NonNullable<PolicySchedulePlacementInput['breakPeriods']>[number]={breakType:'after_shift',start:'18:00',end:'18:20'};
 it('the shift\'s own break after the shift took 20: 10 more',()=>{
  // 18:00 to 21:00 is 180; less the 20 is 160; less 10 is 150.
  expect(taken(day({worked:[['09:00','21:00']],deduction:WITHIN,shift:{breakPeriods:[LUNCH,AFTER]}}))).toEqual({eligible:160,out:20,deducted:10,paid:150});
 });
 it('clocked out for 20 minutes during overtime: 10 more; for 30 or longer: nothing',()=>{
  expect(taken(day({worked:[['09:00','19:00'],['19:20','21:00']],deduction:WITHIN}))).toEqual({eligible:160,out:20,deducted:10,paid:150});
  expect(taken(day({worked:[['09:00','19:00'],['19:30','21:00']],deduction:WITHIN}))).toEqual({eligible:150,out:30,deducted:0,paid:150});
  expect(taken(day({worked:[['09:00','19:00'],['19:45','21:00']],deduction:WITHIN}))).toEqual({eligible:135,out:45,deducted:0,paid:135});
 });
 it('a clock-out over the shift\'s own break counts each minute once: 18:00 to 18:30 around a break to 18:20 is 30',()=>{
  expect(taken(day({worked:[['09:00','18:00'],['18:30','21:00']],deduction:WITHIN,shift:{breakPeriods:[LUNCH,AFTER]}}))).toEqual({eligible:150,out:30,deducted:0,paid:150});
 });
 it('time that could not have been overtime is no break of the overtime: clocked out before the shift, with overtime after it only',()=>{
  expect(taken(day({worked:[['07:00','08:00'],['08:30','20:00']],deduction:ALWAYS}))).toEqual({eligible:120,out:0,deducted:30,paid:90});
  // With overtime before the shift as well, the same half hour is the break.
  expect(taken(day({worked:[['07:00','08:00'],['08:30','20:00']],rules:{beforeShift:true},deduction:ALWAYS}))).toEqual({eligible:210,out:30,deducted:0,paid:210});
 });
 /** A rest day with a shift of 09:00 to 18:00 and lunch from 13:00 to 14:00, worked from 09:00 to 20:00. The whole day is overtime and the
  * lunch is never work: 600 minutes without a clock-out. */
 it.each<[string,Span[],{eligible:number;out:number;deducted:number;paid:number}]>([
  ['no clock-out: the scheduled lunch is not a break of the overtime, so all 30',[['09:00','20:00']],{eligible:600,out:0,deducted:30,paid:570}],
  ['clocked out 16:00 to 16:30: nothing more',[['09:00','16:00'],['16:30','20:00']],{eligible:570,out:30,deducted:0,paid:570}],
  ['clocked out 16:00 to 16:20: 10 more',[['09:00','16:00'],['16:20','20:00']],{eligible:580,out:20,deducted:10,paid:570}],
  ['clocked out 13:00 to 14:00, the scheduled lunch: all 30',[['09:00','13:00'],['14:00','20:00']],{eligible:600,out:0,deducted:30,paid:570}],
  ['clocked out 12:45 to 14:00: 15 more',[['09:00','12:45'],['14:00','20:00']],{eligible:585,out:15,deducted:15,paid:570}],
 ])('rest day, %s',(_name,worked,expected)=>{
  expect(taken(day({worked,dayClass:'rest',deduction:ALWAYS}))).toEqual(expected);
  expect(taken(day({worked,dayClass:'publicHoliday',deduction:ALWAYS})),'a public holiday').toEqual(expected);
 });
 it('off day: overtime is counted outside the scheduled hours only, as today, so only a clock-out there has taken a break',()=>{
  expect(taken(day({worked:[['09:00','16:00'],['16:30','20:00']],dayClass:'off',deduction:ALWAYS}))).toEqual({eligible:120,out:0,deducted:30,paid:90});
  expect(taken(day({worked:[['09:00','19:00'],['19:20','21:00']],dayClass:'off',deduction:ALWAYS}))).toEqual({eligible:160,out:20,deducted:10,paid:150});
 });
 it('rest day, a break after the shift as well: only the rest of the 30',()=>{
  // 09:00 to 21:00 is 720, less the lunch and the 20 minutes is 640.
  expect(taken(day({worked:[['09:00','21:00']],dayClass:'rest',deduction:ALWAYS,shift:{breakPeriods:[LUNCH,AFTER]}}))).toEqual({eligible:640,out:20,deducted:10,paid:630});
 });
 it('working day: the same clock-outs inside the shift change nothing',()=>{
  for(const worked of [[['09:00','16:00'],['16:30','20:00']],[['09:00','16:00'],['16:20','20:00']],[['09:00','13:00'],['14:00','20:00']],[['09:00','12:45'],['14:00','20:00']]] as Span[][])
   expect(taken(day({worked,deduction:ALWAYS}))).toEqual({eligible:120,out:0,deducted:30,paid:90});
 });
 it('work that HR attested without clocks follows the same rule',()=>{
  expect(taken(day({worked:[['09:00','19:00'],['19:20','21:00']],deduction:WITHIN,attested:true}))).toEqual({eligible:160,out:20,deducted:10,paid:150});
  expect(taken(day({worked:[['09:00','16:00'],['16:20','20:00']],dayClass:'rest',deduction:ALWAYS,attested:true}))).toEqual({eligible:580,out:20,deducted:10,paid:570});
 });
 it('Replacement Credit takes off only the rest of its own break after shift end',()=>{
  const tiers={extendedHalfDayMinutes:120,extendedFullDayMinutes:240,extendedBreakMinutes:30,extendedGraceMinutes:0};
  // 180 minutes: the day keeps 150 and the credit counts the same 150, not 120.
  const value=day({worked:[['09:00','21:00']],deduction:WITHIN});
  expect(value.payableMinutes).toBe(150);expect(attendancePolicyBreakTaken(value)).toBe(30);
  expect(extendedHoursCreditDays(150,creditTiersAfterBreak(tiers,attendancePolicyBreakTaken(value)))).toEqual({countedMinutes:150,days:0.5});
  // Only 10 were taken and 20 were out: one break of 30 in all.
  const clockedOut=day({worked:[['09:00','19:00'],['19:20','21:00']],deduction:WITHIN});
  expect(attendancePolicyBreakTaken(clockedOut)).toBe(30);
  // A shorter break of the day leaves the rest to the credit: 30 less 10 is 20.
  expect(creditTiersAfterBreak(tiers,10)).toEqual({...tiers,extendedBreakMinutes:20});
  expect(creditTiersAfterBreak(tiers,45)).toEqual({...tiers,extendedBreakMinutes:0});
  // Without the deduction the credit works as it did.
  expect(attendancePolicyBreakTaken(day({worked:[['09:00','19:00'],['19:20','21:00']]}))).toBe(0);
  expect(creditTiersAfterBreak(tiers,undefined)).toBe(tiers);expect(creditTiersAfterBreak(tiers,0)).toBe(tiers);
 });
});

describe('67038202 · the setting off, or not for this Schedule Group: nothing changes',()=>{
 it('a day without it has neither the figures nor a step for them',()=>{
  for(const worked of [[['08:00','21:00']],[['09:00','19:00'],['19:20','26:00']]] as Span[][]){
   const value=day({worked,rules:{beforeShift:true,splitAtMidnight:true,rounding:DOWN15}}),text=JSON.stringify(value);
   expect(text).not.toContain('minuteDeduction');expect(Object.keys(value)).toEqual(['status','authority','intervalBasis','lateOffsetMinutes','selectionSteps','parts','classes','payableMinutes']);
   expect(attendancePolicyMinuteDeduction(value)).toBeNull();
  }
 });
 it('a setting with its own rules ignores the pattern, whatever it holds',()=>{
  const policy=groupPolicy({},{...PLAIN,rounding:DOWN15}),off=attendancePolicyRules(policy,4320);
  const on=attendancePolicyRules(policy,4320,{rules:{...PLAIN,minuteDeduction:ALWAYS},patternVersionIds:{normal:versionId}});
  expect(JSON.stringify(on)).toBe(JSON.stringify(off));expect(Object.hasOwn(on,'minuteDeduction')).toBe(false);
  expect(Object.hasOwn(attendanceGroupPolicyCalculationRules(policy),'minuteDeduction')).toBe(false);
 });
 it('a switched-over setting reads it beside the policy, which keeps its shape',()=>{
  const switched=attendanceGroupPolicyV2From(groupPolicy()),read=(rules:OvertimePatternCalculationRules)=>attendancePolicyRules(switched,4320,{rules,patternVersionIds:{normal:versionId}});
  const on=read({...PLAIN,minuteDeduction:ALWAYS}),off=read(PLAIN);
  if(on.state!=='known'||off.state!=='known')throw Error('Expected known rules');
  expect(on.minuteDeduction).toEqual(ALWAYS);expect(Object.hasOwn(off,'minuteDeduction')).toBe(false);
  expect(JSON.stringify(on.policy)).toBe(JSON.stringify(off.policy));
  // Manual approval has overtime off in the setting: no pattern, no deduction.
  const manual=attendancePolicyRules(attendanceGroupPolicyV2From({...groupPolicy(),overtime:{...groupPolicy().overtime,enabled:false,approval:'manual'}}),4320,{rules:{...PLAIN,minuteDeduction:ALWAYS}});
  expect(manual.state).toBe('known');expect(Object.hasOwn(manual,'minuteDeduction')).toBe(false);
 });
});

describe('67038202 · what is kept for the screens',()=>{
 it('reads recorded figures back, and nothing that does not add up',()=>{
  expect(readOvertimeDeductionFigures(JSON.parse(JSON.stringify(figures({}))))).toEqual(figures({}));
  expect(readOvertimeDeductionFigures(figures({condition:'always',upTo:null}))).toMatchObject({condition:'always',upTo:null});
  for(const wrong of [null,undefined,[],'30',{},figures({result:91}),figures({deducted:31,result:89}),figures({upTo:null}),figures({condition:'always'}),figures({eligible:-1}),figures({actual:-1}),figures({actual:undefined}),figures({configured:0}),{...figures({}),eligible:'120'}])
   expect(readOvertimeDeductionFigures(wrong),JSON.stringify(wrong)).toBeNull();
 });
 it('a day\'s record carries them only from its own mark',()=>{
  const stored={status:'ready' as const,durationStatus:'ready' as const,payableExact:{unit:'minutes' as const,numerator:'90',denominator:'1'},sourceId:id(30),calculationId:id(31),versionId};
  const trace=(more:object)=>({overtimePattern:{status:'recorded',sourceId:id(30),calculationId:id(31),revision:1,...more}});
  expect(formulaOvertimeRecord(trace({minuteDeduction:figures({})}),stored)).toMatchObject({status:'ready',minuteDeduction:figures({})});
  // A mark from before the setting, one without the minutes worked, and one that does not add up: the payable record stays, without a sentence.
  const {actual:_worked,...without}=figures({});
  for(const more of [{},{minuteDeduction:without},{minuteDeduction:figures({result:1})}])expect(formulaOvertimeRecord(trace(more),stored),JSON.stringify(more)).toEqual(
   {status:'ready',cashStatus:'ready',reason:null,payableExact:{unit:'minutes',numerator:'90',denominator:'1'},sourceId:id(30),calculationId:id(31),versionId});
  expect(wholeOvertimeMinutes({unit:'minutes',numerator:'180',denominator:'2'})).toBe(90);expect(wholeOvertimeMinutes({unit:'minutes',numerator:'181',denominator:'2'})).toBeNull();expect(wholeOvertimeMinutes(null)).toBeNull();
 });
 it('says why in words',()=>{
  const note=(value:Partial<OvertimeDeductionFigures>,payable:number|null)=>overtimeDeductionNote(figures(value),payable);
  expect(note({},90)).toEqual({kind:'deducted',eligible:120,deducted:30,breakAlreadyOut:0,rounded:false});
  expect(note({eligible:100,result:70},60)).toMatchObject({kind:'deducted',rounded:true});
  expect(note({eligible:181,deducted:0,result:181},180)).toEqual({kind:'overLimit',upTo:180});
  expect(note({eligible:150,breakAlreadyOut:30,deducted:0,result:150},150)).toEqual({kind:'alreadyOut',breakAlreadyOut:30});
  expect(note({eligible:0,deducted:0,result:0},0)).toBeNull();
 });
 const translator=(locale:keyof typeof messages,errors:unknown[]=[])=>createTranslator({locale,messages:messages[locale],namespace:'attendance.minuteDeduction',onError:error=>{errors.push(error);}}) as unknown as Parameters<typeof overtimeDeductionText>[0];
 it('in English',()=>{
  const t=translator('en'),text=(value:Partial<OvertimeDeductionFigures>,payable:number|null)=>overtimeDeductionText(t,figures(value),payable);
  expect(text({},90)).toBe('2h 00m less 30 minutes for a break');
  expect(text({eligible:100,result:70},60)).toBe('1h 40m less 30 minutes for a break, then rounded');
  expect(text({eligible:160,breakAlreadyOut:20,deducted:10,result:150},150)).toBe('2h 40m less 10 minutes for a break (20 were already taken off)');
  expect(text({configured:1,deducted:1,result:119},119)).toBe('2h 00m less 1 minute for a break');
  expect(text({eligible:181,deducted:0,result:181},181)).toBe('No break deducted: more than 180 minutes');
  expect(text({eligible:150,breakAlreadyOut:30,deducted:0,result:150},150)).toBe('No break deducted: 30 minutes were already taken off');
  expect(text({eligible:0,deducted:0,result:0},0)).toBeNull();
  expect([overtimeDeductionRuleText(t,WITHIN),overtimeDeductionRuleText(t,ALWAYS)]).toEqual(['30 minutes, up to 180 minutes a day','30 minutes a day']);
 });
 it.each(Object.keys(messages) as (keyof typeof messages)[])('every sentence exists in %s and names its minutes',locale=>{
  const errors:unknown[]=[],t=translator(locale,errors);
  const sentences=[overtimeDeductionText(t,figures({eligible:100,result:70}),60),overtimeDeductionText(t,figures({eligible:160,breakAlreadyOut:20,deducted:10,result:150}),150),overtimeDeductionText(t,figures({eligible:181,deducted:0,result:181}),181),
   overtimeDeductionText(t,figures({eligible:150,breakAlreadyOut:30,deducted:0,result:150}),150),overtimeDeductionRuleText(t,WITHIN),overtimeDeductionRuleText(t,ALWAYS)];
  expect(errors).toEqual([]);
  for(const [index,needed] of [['30'],['10','20'],['180'],['30'],['30','180'],['30']].entries())for(const minutes of needed)expect(sentences[index],String(index)).toContain(minutes);
  if(locale!=='en')expect(sentences[2]).not.toBe('No break deducted: more than 180 minutes');
 });
});

describe('67038202 · the example in the editor and the check before a switch-over',()=>{
 const rows:OvertimeSettingsRow[]=[{from:'0',to:'480',rounding:'down',roundTo:'30',unit:'hours',earningItemId:ITEM_A,remark:''},{from:'481',to:'',rounding:'none',roundTo:'',unit:'hours',earningItemId:ITEM_B,remark:''}];
 const preview=(minutes:number,deduction?:OvertimeMinuteDeduction)=>overtimeSettingsPreview({rows,dayHours:''},minutes,'workday',['workday'],()=>'hours',deduction);
 it('follows the same order: the deduction, the range, the rounding',()=>{
  expect(preview(500,ALWAYS)).toMatchObject({state:'ready',row:0,afterDeduction:470,rounded:450,quantity:'7.50',earningItemId:ITEM_A});
  expect(preview(181,WITHIN)).toMatchObject({afterDeduction:181,rounded:180});
  expect(preview(20,ALWAYS)).toMatchObject({afterDeduction:0,rounded:0});
  expect(Object.hasOwn(preview(500),'afterDeduction')).toBe(false);expect(preview(500)).toMatchObject({row:1,rounded:500});
 });
 it('a pattern with a deduction differs from the group\'s own rules, which never had one',()=>{
  const policy=groupPolicy(),group={ruleId:'rule',name:'Fictional office',revisionId:'revision',policy};
  const state=(rules:OvertimePatternCalculationRules)=>overtimeRulesPlanGroups({groups:[group],named:[{versionId,patternId:'work',name:'Fictional work'}],live:[{versionId,patternId:'work',name:'Fictional work',rules}]})[0].patterns[0].state;
  expect([state(PLAIN),state({...PLAIN,minuteDeduction:ALWAYS})]).toEqual(['same','different']);
 });
 it('keeps the minutes taken off beside the day they changed',()=>{
  const base:OvertimeComparedDay={date:'2026-10-01',groupId:'rule',paidMinutes:120,proposedMinutes:120,paidMinorUnits:3600,proposedMinorUnits:3600,amount:'same'};
  const month=overtimeRulesMonth([base,{...base,date:'2026-10-02',proposedMinutes:90,proposedMinorUnits:2700,amount:'different',minutesDeducted:30},{...base,date:'2026-10-05',proposedMinutes:105,proposedMinorUnits:3150,amount:'different'}]);
  expect(month.days).toEqual([{date:'2026-10-02',paidMinutes:120,proposedMinutes:90,amount:'different',minutesDeducted:30},{date:'2026-10-05',paidMinutes:120,proposedMinutes:105,amount:'different'}]);
 });
});

describe('67038202 · minutes that HR adds in Payroll for a break that was worked (D5)',()=>{
 const line=(cents:string,minutes:string):PayrollOvertimePatternLine=>({sourceId:'source',calculationId:'calculation',sourceRevision:1,settlementId:'claim',employmentId:'employee',date:DATE,dayType:'workday',lineId:'line',earningItemId:ITEM_A,
  earningItemCode:'OT',earningItemName:'Fictional overtime',treatment:{epf:false,socso:true,pcb:true,hrdf:false},floorEvidence:{countryMinimumApplicable:true,minimumMinorUnits:'0',periodEnd:'2026-10-31'},amountMinorUnits:cents,
  payableMinutes:{unit:'minutes',numerator:minutes,denominator:'1'},evidence:{} as PayrollOvertimePatternLine['evidence']});
 /** RM 27.00 for the 90 minutes that count, and RM 9.00 typed for the 30 that were worked. */
 const typed={lines:[line('2700','90')],legacy:{workday:9,restDay:0,holiday:0,minutes:null}};
 const monthlyLimit={v:1,maximumMinutes:6240} as unknown as OvertimeMonthlyLimitEvidence;
 it('are paid on top, and replace nothing',()=>{
  expect(composePayrollOvertime({config:null,...typed}).capped).toBe(36);
 });
 it('do not go through while the Payroll Policy has a maximum of hours a month, until the Schedule Group has its own limit',()=>{
  const config={overtime:{maxHoursPerMonth:104}};
  expect(()=>composePayrollOvertime({config,...typed})).toThrowError(expect.objectContaining({code:'unknownHours'}));
  expect(composePayrollOvertime({config,...typed,monthlyLimit}).capped).toBe(36);
 });
});
