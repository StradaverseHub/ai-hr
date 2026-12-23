/** Board 94b2edd0, step 2 — a version-2 Schedule Group setting takes its calculation rules from the Overtime Pattern resolved
 * for the day. The same 288 literal cells pinned for an unswitched company (overtime-rules-pinned-grid.ts) must come out of
 * a switched one whose pattern holds the same rules; without resolved rules nothing is calculated and nothing is guessed. */
import {describe,expect,it} from 'vitest';
import {attendancePolicySchedulePlacement,type PolicySchedulePlacementInput} from '../core/attendance-policy-schedule';
import type {AttendancePolicyExecutionContext} from '../core/attendance';
import {withAttendancePolicyPattern,type ResolvedAttendanceGroupPolicy} from '../core/attendance-group-policy';
import {ATTENDANCE_GROUP_POLICY_RULE_KEYS,ATTENDANCE_POLICY_DAY_CLASSES,attendanceGroupPolicyCalculationRules,attendanceGroupPolicyV2From,attendancePolicyPatternVersionOn,
 effectiveAttendanceGroupPolicy,validateAttendanceGroupPolicy,validateEffectiveAttendanceGroupPolicy,validateStoredAttendanceGroupPolicy,
 type AttendanceGroupPolicy,type AttendancePolicyDayClass,type AttendancePolicyPatternBinding} from '../lib/attendance-group-policy';
import {intersectAttendancePolicyIntervals} from '../lib/attendance-policy-intervals';
import type {PolicyCalendarProof} from '../lib/attendance-policy-calendar';
import {overtimeDayTypesOverlap} from '../lib/overtime-pattern-guided';
import type {OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import {prepareOvertimeStarter} from '../lib/overtime-pattern-starters';
import {attendancePolicyLatenessAfterOffset,deriveAttendancePolicyDurationProposal,type PolicyDurationProposalInput,type PolicyDurationProposalInputV2} from '../packs/attendance/policy-duration';
import {attendancePolicyExecutionProposal} from '../packs/attendance/policy-execution-proposal';
import type {PolicyFormulaInput} from '../packs/attendance/policy-formula-input';
import type {PolicyWorkInput} from '../packs/attendance/policy-work-input';
import {resolveAttendancePolicyPattern,type PolicyPatternCandidate} from '../packs/attendance/policy-pattern-rules';
import {PINNED_DAYS,pinnedCases,type PinnedCase} from './helpers/overtime-rules-pinned-grid';

const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const companyId=id(2),workdayPattern=id(1),restPattern=id(11),assignmentId=id(21),restAssignment=id(22);
const SOURCE='2026-11-10',NEXT='2026-11-11';
const calendar=(date:string,dayClass:AttendancePolicyDayClass='normal'):PolicyCalendarProof=>({state:'known',date,companyId,dayClass,
 moneyDay:dayClass==='normal'||dayClass==='off'?'workday':dayClass==='rest'?'rest_day':'holiday',references:['fictional-calendar:'+date]});
const shift:PolicySchedulePlacementInput={start:'09:00',end:'18:00',crossesMidnight:false,dailyCutoffMinutes:null,durationOnly:false,flexiDuration:false,
 dayType:'workday',breakMinutes:0,breakPeriods:null,flexibleBreakMinutes:null,otWindows:null,includeGraceInLateness:false,includeGraceInEarlyOut:false};
/** The version-1 setting today, and what a switch-over turns it into. */
function groupPolicy(rules:PinnedCase['rules'],over:Partial<AttendanceGroupPolicy['overtime']>={}):AttendanceGroupPolicy{
 return validateAttendanceGroupPolicy({version:1,clock:{pairing:'auto',minimumIntervalMinutes:0,lateGraceMinutes:0,earlyGraceMinutes:0,skipLatenessIfIncomplete:false},
  overtime:{enabled:true,...rules,allowBackdatedWithoutClock:false,approval:'auto',autoMethod:'actual',
   days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:0,maximumMinutes:null,patternVersionId:workdayPattern}])),...over}},4320);
}
const bindingFor=(rules:OvertimePatternCalculationRules,dates:Extract<AttendancePolicyPatternBinding,{state:'known'}>['dates']=[SOURCE,NEXT].slice(0,rules.splitAtMidnight?2:1)
 .map(date=>({date,dayClass:'normal' as const,assignmentId,patternVersionId:workdayPattern}))):Extract<AttendancePolicyPatternBinding,{state:'known'}>=>
 ({storedVersion:2,state:'known',sourceDate:SOURCE,assignmentId,patternVersionId:workdayPattern,rules,dates});
/** The duration owner's input for a switched company: the group's own fields plus the resolved pattern's rules. */
function input(today:AttendanceGroupPolicy,day:keyof typeof PINNED_DAYS,over:Partial<PolicyDurationProposalInput>={}):PolicyDurationProposalInputV2{
 const rules=attendanceGroupPolicyCalculationRules(today),effective=effectiveAttendanceGroupPolicy(attendanceGroupPolicyV2From(today),4320,bindingFor(rules));
 expect(effective.pattern?.state).toBe('known');
 const placement=attendancePolicySchedulePlacement(shift,effective.policy);
 if(placement.state!=='known')throw Error('Expected a known placement, got '+placement.reason);
 const worked=PINNED_DAYS[day].worked;
 return {sourceDate:SOURCE,companyId,periodMinutes:4320,workedIntervals:worked,
  eligibleActualIntervals:intersectAttendancePolicyIntervals(worked,placement.eligibilityWindows,4320),eligiblePlannedIntervals:null,unpaidIntervals:[],
  lateOffsetIntervals:PINNED_DAYS[day].late,calendar:[calendar(SOURCE),calendar(NEXT)],method:today.overtime.autoMethod,approval:'policyAuto',
  allocationByClass:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,'earliest'])) as PolicyDurationProposalInput['allocationByClass'],...over,
  policy:attendanceGroupPolicyV2From(today),patternRules:{rules}};
}
function calculated(value:PolicyDurationProposalInputV2){
 const result=deriveAttendancePolicyDurationProposal(value);
 if(result.status!=='calculated')throw Error('Expected a calculated proposal, got '+JSON.stringify(result));
 return result;
}
const cell=(result:ReturnType<typeof calculated>,split:boolean)=>{
 const on=(date:string)=>{const row=result.classes.find(entry=>entry.calendarDate===date);return row?String(row.payableMinutes):'-';};
 return split?on(SOURCE)+'/'+on(NEXT):on(SOURCE);
};
const all={beforeShift:true,afterShift:true,splitAtMidnight:true,offsetLateness:true,rounding:{mode:'down',step:15}} as const;

describe('94b2edd0 · a switched company whose pattern holds the same rules',()=>{
 it.each(['early','late'] as const)('%s day: reaches every pinned cell of the unswitched company',day=>{
  const cases=pinnedCases().filter(row=>row.day===day);expect(cases).toHaveLength(144);
  const actual=cases.map(row=>({flags:row.flags,rounding:row.rounding,minutes:cell(calculated(input(groupPolicy(row.rules),day)),row.rules.splitAtMidnight)}));
  expect(actual).toEqual(cases.map(row=>({flags:row.flags,rounding:row.rounding,minutes:row.expected})));
 });
 it('shows the lateness the offset could not absorb only when the pattern asks for it',()=>{
  const worked={workedIntervals:[{from:563,to:1080},{from:1440,to:1450}],eligibleActualIntervals:[{from:1440,to:1450}]};
  const today=groupPolicy({...all,rounding:{mode:'none',step:null}},{showLatenessExceptionAfterOffset:true}),value=input(today,'late',worked);
  expect(attendancePolicyLatenessAfterOffset(attendanceGroupPolicyV2From(today),calculated(value),value.patternRules)).toEqual({lateMinutes:23,offsetMinutes:10,remainingMinutes:13});
  const silent=groupPolicy({...all,rounding:{mode:'none',step:null}}),quiet=input(silent,'late',worked);
  expect(attendancePolicyLatenessAfterOffset(attendanceGroupPolicyV2From(silent),calculated(quiet),quiet.patternRules)).toBeNull();
 });
 it('keeps the Schedule Group\'s own per-day-type minimum and maximum',()=>{
  const today=groupPolicy({...all,offsetLateness:false,rounding:{mode:'up',step:45}});
  today.overtime.days.normal={...today.overtime.days.normal,maximumMinutes:300};today.overtime.days.rest={...today.overtime.days.rest,minimumMinutes:140};
  const result=calculated(input(today,'early',{calendar:[calendar(SOURCE),calendar(NEXT,'rest')]}));
  expect(result.classes.map(row=>[row.calendarDate,row.dayClass,row.payableMinutes])).toEqual([[SOURCE,'normal',300],[NEXT,'rest',0]]);
 });
});

describe('94b2edd0 · the policy a version-2 revision resolves to',()=>{
 const today=groupPolicy(all,{showLatenessExceptionAfterOffset:true,backdateLimitDays:7}),stored=attendanceGroupPolicyV2From(today);
 it('drops the moved rules and the per-day-type pattern, and nothing else',()=>{
  expect(ATTENDANCE_GROUP_POLICY_RULE_KEYS.filter(key=>Object.hasOwn(stored.overtime,key))).toEqual([]);
  expect(Object.values(stored.overtime.days).flatMap(day=>Object.keys(day))).not.toContain('patternVersionId');
  expect(stored).toEqual({version:2,clock:today.clock,overtime:{enabled:true,allowBackdatedWithoutClock:false,approval:'auto',autoMethod:'actual',backdateLimitDays:7,
   days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:0,maximumMinutes:null}]))}});
  expect(validateStoredAttendanceGroupPolicy(JSON.parse(JSON.stringify(stored)),4320)).toEqual(stored);
  expect(()=>validateStoredAttendanceGroupPolicy({...stored,overtime:{...stored.overtime,beforeShift:true}},4320)).toThrow('Unsupported property');
 });
 it('version 1 resolves to the stored bytes and names no pattern source',()=>{
  const effective=effectiveAttendanceGroupPolicy(today,4320,bindingFor({...attendanceGroupPolicyCalculationRules(today),beforeShift:false}));
  expect(Object.keys(effective)).toEqual(['policy']);expect(JSON.stringify(effective.policy)).toBe(JSON.stringify(today));
  const revision:ResolvedAttendanceGroupPolicy={id:id(3),companyId,ruleId:id(4),ordinal:1,effectiveFrom:SOURCE,policy:today,activation:{epoch:1,actorUserId:id(5),recordedAt:'2026-11-09T00:00:00.000Z',reason:'Fictional'}};
  expect(withAttendancePolicyPattern(revision,bindingFor(attendanceGroupPolicyCalculationRules(today)))).toBe(revision);
 });
 it('without a resolved pattern every moved rule is off and the reason is kept; the group\'s own fields stay readable',()=>{
  for(const binding of [undefined,{storedVersion:2,state:'unavailable',reason:'patternRulesUnavailable',detail:'none'} as const]){
   const effective=effectiveAttendanceGroupPolicy(stored,4320,binding);
   expect(effective.pattern).toEqual({storedVersion:2,state:'unavailable',reason:'patternRulesUnavailable',detail:binding?'none':'notResolved'});
   expect(effective.policy.overtime).toMatchObject({enabled:true,beforeShift:false,afterShift:false,splitAtMidnight:false,offsetLateness:false,rounding:{mode:'none',step:null},backdateLimitDays:7});
   expect(attendancePolicyPatternVersionOn(effective,SOURCE,'normal')).toBeNull();
  }
 });
 it('Manual needs no pattern',()=>{
  const manual=attendanceGroupPolicyV2From(groupPolicy(all,{enabled:false,approval:'manual'}));
  const effective=effectiveAttendanceGroupPolicy(manual,4320);
  expect(effective.pattern).toEqual({storedVersion:2,state:'notRequired'});expect(effective.policy.overtime.enabled).toBe(false);
 });
 it('names the pattern that prices each date, and evidence that was altered is refused',()=>{
  const rules=attendanceGroupPolicyCalculationRules(today);
  const binding=bindingFor(rules,[{date:SOURCE,dayClass:'normal',assignmentId,patternVersionId:workdayPattern},{date:NEXT,dayClass:'rest',assignmentId:restAssignment,patternVersionId:restPattern}]);
  const effective=effectiveAttendanceGroupPolicy(stored,4320,binding);
  expect(attendancePolicyPatternVersionOn(effective,SOURCE,'normal')).toBe(workdayPattern);
  expect(attendancePolicyPatternVersionOn(effective,NEXT,'rest')).toBe(restPattern);
  expect(attendancePolicyPatternVersionOn(effective,NEXT,'normal')).toBeNull();
  expect(()=>validateEffectiveAttendanceGroupPolicy(JSON.parse(JSON.stringify(effective)),4320)).not.toThrow();
  const altered=structuredClone(effective);altered.policy.overtime.beforeShift=false;
  expect(()=>validateEffectiveAttendanceGroupPolicy(altered,4320)).toThrow('does not match the Overtime Pattern');
 });
});

describe('94b2edd0 · nothing is calculated without resolved rules',()=>{
 it('the duration owner refuses a version-2 setting with no, malformed or partial rules',()=>{
  const value=input(groupPolicy(all),'early');
  for(const patternRules of [undefined,null,{rules:undefined},{rules:{beforeShift:true}},{rules:{...value.patternRules!.rules as object,rounding:{mode:'up',step:20}}}])
   expect(deriveAttendancePolicyDurationProposal({...value,patternRules}),JSON.stringify(patternRules)).toEqual({status:'unavailable',reason:'patternRulesUnavailable',authority:'proposalOnly'});
 });
 /** The composition Attendance, Payroll and TOIL share, for one switched day that did or did not find its pattern. */
 function composed(binding:AttendancePolicyPatternBinding|undefined){
  const today=groupPolicy(all),{policy,pattern}=effectiveAttendanceGroupPolicy(attendanceGroupPolicyV2From(today),4320,binding);
  const placement=pattern?.state==='unavailable'?{state:'unavailable' as const,authority:'sourceOnly' as const,reason:'patternRulesUnavailable' as const}:attendancePolicySchedulePlacement(shift,policy);
  const context:Extract<AttendancePolicyExecutionContext,{state:'policy'}>={state:'policy',employmentId:id(6),date:SOURCE,companyId,timeZone:'Asia/Kuala_Lumpur',
   selected:{id:id(3),companyId,ruleId:id(4),ordinal:1,effectiveFrom:SOURCE,policy,pattern,activation:{epoch:1,actorUserId:id(5),recordedAt:'2026-11-09T00:00:00.000Z',reason:'Fictional switch'}},
   resolvedClock:policy.clock,schedule:{source:'default-shift',shiftId:null,ruleId:id(4),start:'09:00',end:'18:00',crossesMidnight:false,dailyCutoffMinutes:null,durationOnly:false,
    flexiDuration:false,normalMinutes:540,breakMinutes:0,breakPeriods:null,flexibleBreakMinutes:null},placement,calendar:[calendar(SOURCE),calendar(NEXT)]};
  const worked=[...PINNED_DAYS.late.worked];
  const work:PolicyWorkInput={state:'known',authority:'sourceOnly',periodMinutes:4320,workedIntervals:worked,
   eligibleActualIntervals:placement.state==='known'?intersectAttendancePolicyIntervals(worked,placement.eligibilityWindows,4320):[],unpaidIntervals:[],lateOffsetIntervals:[...PINNED_DAYS.late.late],lateMinutes:23,earlyOutMinutes:0};
  const definition=prepareOvertimeStarter('ot15','day','earliest');
  const formulas:PolicyFormulaInput={state:'known',authority:'sourceOnly',references:[SOURCE,NEXT].map(date=>({state:'known',date,dayClass:'normal',moneyDay:'workday',versionId:workdayPattern,
   definition,definitionDigest:'a'.repeat(64),activeState:{id:id(7),sequence:1,effectiveFrom:SOURCE},earningReferences:[]}))};
  return attendancePolicyExecutionProposal(context,work,formulas);
 }
 it('the shared composition refuses the day with patternRulesUnavailable',()=>{
  expect(composed(undefined)).toEqual({state:'unavailable',authority:'proposalOnly',reason:'patternRulesUnavailable'});
 });
 it('and calculates the pinned minutes once the pattern is found: 337 rounded down to 330, then 137 to 135',()=>{
  const result=composed(bindingFor(attendanceGroupPolicyCalculationRules(groupPolicy(all))));
  if(result.state!=='proposed'||result.duration.status!=='calculated')throw Error('Expected a proposal, got '+JSON.stringify(result));
  expect(result.duration.classes.map(row=>[row.calendarDate,row.payableMinutes])).toEqual([[SOURCE,330],[NEXT,135]]);
  expect(result.formulaParts.map(part=>[part.date,part.versionId])).toEqual([[SOURCE,workdayPattern],[NEXT,workdayPattern]]);
 });
});

describe('94b2edd0 · day-type-aware patterns',()=>{
 const rules=attendanceGroupPolicyCalculationRules(groupPolicy(all));
 const known=(value:string)=>({state:'known' as const,value,provenance:{owner:'attendance' as const,reference:'fictional-day',asOf:SOURCE,basis:'recorded' as const}});
 const facts={companyId:known(companyId),employmentId:known(id(6))};
 const candidate=(n:number,eligibility:PolicyPatternCandidate['definition']['eligibility'],employees:string[],priority=100):PolicyPatternCandidate=>({assignmentId:id(n),patternVersionId:id(n+100),priority,
  from:SOURCE,to:null,companyIds:[companyId],target:{type:'individual',employmentIds:employees},definition:{eligibility,calculationRules:rules}});
 const days=(...values:string[]):PolicyPatternCandidate['definition']['eligibility']=>({id:'eligibility',type:'group',logic:'and',children:[{id:'days',type:'selection',field:'dayType',operator:'in',values}]});
 it('two patterns conflict only when a day type is in both; an unread or open list overlaps everything',()=>{
  expect(overtimeDayTypesOverlap(['workday'],['rest_day','holiday'])).toBe(false);
  expect(overtimeDayTypesOverlap(['workday','off_day'],['off_day'])).toBe(true);
  expect(overtimeDayTypesOverlap(null,['workday'])).toBe(true);expect(overtimeDayTypesOverlap(['workday'],null)).toBe(true);
 });
 it('a Workday and a Rest Day pattern share one priority, and each day finds its own',()=>{
  const candidates=[candidate(31,days('workday'),[id(6)]),candidate(32,days('rest_day'),[id(6)])];
  expect(resolveAttendancePolicyPattern({candidates,facts,date:SOURCE,dayClass:'normal'})).toMatchObject({status:'selected',assignmentId:id(31)});
  expect(resolveAttendancePolicyPattern({candidates,facts,date:SOURCE,dayClass:'rest'})).toMatchObject({status:'selected',assignmentId:id(32)});
  expect(resolveAttendancePolicyPattern({candidates,facts,date:SOURCE,dayClass:'publicHoliday'})).toEqual({status:'none'});
 });
 it('an advanced pattern whose day types cannot be read refuses only an employee it could apply to',()=>{
  const unreadable:PolicyPatternCandidate['definition']['eligibility']={id:'eligibility',type:'group',logic:'or',children:[{id:'days',type:'selection',field:'dayType',operator:'in',values:['workday']},
   {id:'group',type:'selection',field:'scheduleGroupId',operator:'in',values:[id(4)]}]};
  const mine=candidate(31,days('workday'),[id(6)]);
  expect(resolveAttendancePolicyPattern({candidates:[mine,candidate(32,unreadable,[id(66)])],facts,date:SOURCE,dayClass:'normal'})).toMatchObject({status:'selected',assignmentId:id(31)});
  expect(resolveAttendancePolicyPattern({candidates:[candidate(32,unreadable,[id(6)])],facts,date:SOURCE,dayClass:'normal'})).toMatchObject({status:'refused',reason:'dayTypesUnknown'});
 });
});
