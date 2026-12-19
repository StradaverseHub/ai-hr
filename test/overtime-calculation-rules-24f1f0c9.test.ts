/** Board 24f1f0c9 (Stage 1): Overtime Patterns Step 3 Calculation Rules, per-day pattern selection by Schedule Group (an
 * advanced condition; the plain Eligibility criterion is held until Stage 2) and the version-2 ("rules from pattern") group policy path in the duration owner. Version-1 revisions must compute exactly as
 * before; a version-2 revision with the same rules must give the same minutes; nothing in Stage 1 can create version 2. */
import {describe,expect,it} from 'vitest';
import {deriveAttendancePolicyDurationProposal,attendancePolicyLatenessAfterOffset,type PolicyDurationProposalInput,type PolicyDurationProposalInputV2,type PolicyPatternRules} from '../packs/attendance/policy-duration';
import {resolveAttendancePolicyPattern,ATTENDANCE_POLICY_PATTERN_DAY_TYPE,type PolicyPatternCandidate} from '../packs/attendance/policy-pattern-rules';
import {ATTENDANCE_POLICY_DAY_CLASSES,ATTENDANCE_POLICY_ROUNDING_STEPS,attendanceGroupPolicyCalculationRules,attendancePolicyRules,validateAttendanceGroupPolicy,
 validateAttendanceGroupPolicyV2,validateStoredAttendanceGroupPolicy,type AttendanceGroupPolicy,type AttendanceGroupPolicyV2,type AttendancePolicyDayClass} from '../lib/attendance-group-policy';
import {attendancePolicySchedulePlacement,type PolicySchedulePlacementInput} from '../core/attendance-policy-schedule';
import {OVERTIME_CALCULATION_ROUNDING_STEPS,defaultOvertimePatternCalculationRules,parseOvertimePatternCalculationRules,type OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import {validateOvertimePattern,validateOvertimePatternDraft} from '../lib/overtime-pattern-schema';
import {overtimeEditorDefinition} from '../lib/overtime-pattern-editor-scope';
import {parsePlannedEligibility,OVERTIME_ELIGIBILITY_FIELDS,OVERTIME_ELIGIBILITY_GROUPS} from '../lib/overtime-pattern-eligibility';
import {resolveOvertimePattern} from '../lib/overtime-pattern-evaluate';
import type {OvertimeFacts,OvertimePattern} from '../lib/overtime-pattern-model';
import type {PolicyCalendarProof} from '../lib/attendance-policy-calendar';

const companyId='00000000-0000-4000-8000-000000000001';
const groupA='00000000-0000-4000-8000-0000000000a1',groupB='00000000-0000-4000-8000-0000000000b1';
const patternFor:Record<AttendancePolicyDayClass,string>={normal:'00000000-0000-4000-8000-000000000101',off:'00000000-0000-4000-8000-000000000102',
 rest:'00000000-0000-4000-8000-000000000102',publicHoliday:'00000000-0000-4000-8000-000000000103',replacementHoliday:'00000000-0000-4000-8000-000000000103'};
const sourceDate='2027-03-10',nextDate='2027-03-11';
const calendar=(date:string,dayClass:AttendancePolicyDayClass):PolicyCalendarProof=>({state:'known',date,companyId,dayClass,
 moneyDay:dayClass==='normal'||dayClass==='off'?'workday':dayClass==='rest'?'rest_day':'holiday',references:['fictional-calendar:'+date+':'+dayClass]});

function v1(over:Partial<AttendanceGroupPolicy['overtime']>={}):AttendanceGroupPolicy{
 return {version:1,clock:{pairing:'auto',minimumIntervalMinutes:0,lateGraceMinutes:0,earlyGraceMinutes:0,skipLatenessIfIncomplete:false},
  overtime:{enabled:true,beforeShift:true,afterShift:true,allowBackdatedWithoutClock:false,splitAtMidnight:false,offsetLateness:false,approval:'auto',autoMethod:'actual',
   rounding:{mode:'none',step:null},days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:0,maximumMinutes:null,patternVersionId:patternFor[key]}])) as AttendanceGroupPolicy['overtime']['days'],...over}};
}
/** The version-2 revision a Stage 2 switch-over would write for this version-1 revision: the moved rules and the
 * per-day-type pattern choice leave the group; everything else is kept. */
function toV2(policy:AttendanceGroupPolicy):AttendanceGroupPolicyV2{
 const {beforeShift:_b,afterShift:_a,splitAtMidnight:_s,offsetLateness:_o,showLatenessExceptionAfterOffset:_e,rounding:_r,days,...kept}=policy.overtime;
 return {version:2,clock:{...policy.clock},overtime:{...kept,days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:days[key].minimumMinutes,maximumMinutes:days[key].maximumMinutes}])) as AttendanceGroupPolicyV2['overtime']['days']}};
}
const patternRulesOf=(policy:AttendanceGroupPolicy):PolicyPatternRules=>({rules:attendanceGroupPolicyCalculationRules(policy),patternVersionIds:{...patternFor}});
function input(policy:AttendanceGroupPolicy,over:Partial<PolicyDurationProposalInput>={}):PolicyDurationProposalInput{
 return {sourceDate,companyId,periodMinutes:2880,policy,workedIntervals:[{from:480,to:1200}],eligibleActualIntervals:[{from:480,to:540},{from:1080,to:1200}],eligiblePlannedIntervals:null,
  unpaidIntervals:[],lateOffsetIntervals:null,calendar:[calendar(sourceDate,'normal')],method:'actual',approval:'policyAuto',
  allocationByClass:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,'earliest'])) as PolicyDurationProposalInput['allocationByClass'],...over};
}
/** The same day under the version-2 revision a switch-over would write, with the given pattern rules. */
function switchedInput(policy:AttendanceGroupPolicy,over:Partial<PolicyDurationProposalInput>,patternRules:PolicyPatternRules|null|undefined,v2:AttendanceGroupPolicyV2=toV2(policy)):PolicyDurationProposalInputV2{
 return {...input(policy,over),policy:v2,patternRules};
}
/** Version 1 as today and version 2 with the same rules from the pattern: identical bytes, and a nonempty result. */
function sameBothWays(policy:AttendanceGroupPolicy,over:Partial<PolicyDurationProposalInput>={},expectMinutes?:number){
 const before=JSON.stringify(deriveAttendancePolicyDurationProposal(input(policy,over)));
 const after=JSON.stringify(deriveAttendancePolicyDurationProposal(switchedInput(policy,over,patternRulesOf(policy))));
 expect(after).toBe(before);
 const parsed=JSON.parse(before);expect(parsed.status).toBe('calculated');
 if(expectMinutes!==undefined)expect(parsed.payableMinutes).toBe(expectMinutes);
 return parsed;
}
const known=(value:string|null)=>({state:'known' as const,value,provenance:{owner:'attendance' as const,reference:'fictional-day',asOf:sourceDate,basis:'recorded' as const}});
const facts=(scheduleGroupId:string):OvertimeFacts=>({companyId:known(companyId),employmentId:known('00000000-0000-4000-8000-0000000000e1'),scheduleGroupId:known(scheduleGroupId)});
const dayTypes=(values:string[]):OvertimePattern['eligibility']=>({id:'eligibility',type:'group',logic:'and',children:[{id:'days',type:'selection',field:'dayType',operator:'in',values}]});
/** A group assignment on one Schedule Group, as Stage 2 will target it (the dated fact facts.scheduleGroupId). */
function candidate(id:number,versionId:string,group:string,types:string[],rules:OvertimePatternCalculationRules|undefined,priority=100):PolicyPatternCandidate{
 return {assignmentId:`00000000-0000-4000-8000-${String(id).padStart(12,'0')}`,patternVersionId:versionId,priority,from:sourceDate,to:null,companyIds:[companyId],
  target:{type:'group',condition:{id:'eligibility',type:'group',logic:'and',children:[{id:'group',type:'selection',field:'scheduleGroupId',operator:'in',values:[group]}]}},
  definition:{eligibility:dayTypes(types),...(rules?{calculationRules:rules}:{})}};
}

describe('Step 3 Calculation Rules contract',()=>{
 it('validates every rule explicitly and never invents a default',()=>{
  const rules=defaultOvertimePatternCalculationRules();
  expect(parseOvertimePatternCalculationRules(rules)).toEqual({beforeShift:false,afterShift:true,splitAtMidnight:false,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'down',step:15}});
  expect(()=>parseOvertimePatternCalculationRules({...rules,extra:true})).toThrow('Unsupported property');
  const {splitAtMidnight:_missing,...partial}=rules;expect(()=>parseOvertimePatternCalculationRules(partial)).toThrow('Complete every calculation rule');
  expect(()=>parseOvertimePatternCalculationRules({...rules,showLatenessExceptionAfterOffset:true})).toThrow('needs Offset Overtime by Lateness');
  expect(()=>parseOvertimePatternCalculationRules({...rules,rounding:{mode:'none',step:15}})).toThrow();
  expect(()=>parseOvertimePatternCalculationRules({...rules,rounding:{mode:'up',step:20}})).toThrow();
  expect(()=>parseOvertimePatternCalculationRules({...rules,beforeShift:'yes'})).toThrow('explicit on or off');
  // A draft may wait for its step; activation (strict) refuses it.
  expect(parseOvertimePatternCalculationRules({...rules,rounding:{mode:'up',step:null}},'calculationRules',true).rounding).toEqual({mode:'up',step:null});
  expect(()=>parseOvertimePatternCalculationRules({...rules,rounding:{mode:'up',step:null}})).toThrow();
  expect([...OVERTIME_CALCULATION_ROUNDING_STEPS]).toEqual([...ATTENDANCE_POLICY_ROUNDING_STEPS]);
 });
 it('keeps a definition without rules byte-for-byte and stores rules only when posted',()=>{
  const base:OvertimePattern={v:1,currency:{code:'MYR',minorScale:2},definitions:[],eligibilityBasis:'day',durationAllocation:'earliest',eligibility:dayTypes(['workday']),
   eligibleMinutes:null,durationCap:null,durationRounding:null,deductions:[],rates:[],paymentCap:null,moneyRounding:{stage:'line',mode:'halfUp'}};
  expect(JSON.stringify(validateOvertimePatternDraft(structuredClone(base)))).toBe(JSON.stringify(base));
  expect('calculationRules' in validateOvertimePatternDraft(base)).toBe(false);
  const rules={...defaultOvertimePatternCalculationRules(),offsetLateness:true,showLatenessExceptionAfterOffset:true};
  expect(validateOvertimePatternDraft({...base,calculationRules:rules}).calculationRules).toEqual(rules);
  expect(()=>validateOvertimePatternDraft({...base,calculationRules:{...rules,offsetLateness:false}})).toThrow();
  expect(()=>validateOvertimePattern({...base,rates:[],calculationRules:{...rules,rounding:{mode:'down',step:null}}})).toThrow();
  // The editor takes the rules from the browser only when it posts them; otherwise the saved rules (or none) stay.
  expect(overtimeEditorDefinition({...base,calculationRules:rules},{eligibility:base.eligibility},'MYR').calculationRules).toEqual(rules);
  expect('calculationRules' in overtimeEditorDefinition(base,{eligibility:base.eligibility},'MYR')).toBe(false);
  const changed={...rules,splitAtMidnight:true};
  expect(overtimeEditorDefinition({...base,calculationRules:rules},{eligibility:base.eligibility,calculationRules:changed},'MYR').calculationRules).toEqual(changed);
  // Remove posts null: the saved rules go and nothing else changes.
  const removed=overtimeEditorDefinition({...base,calculationRules:rules},{eligibility:base.eligibility,calculationRules:null},'MYR');
  expect('calculationRules' in removed).toBe(false);
  expect(JSON.stringify(removed)).toBe(JSON.stringify(overtimeEditorDefinition(base,{eligibility:base.eligibility},'MYR')));
 });
});

describe('Schedule Group pattern selection',()=>{
 it('holds the plain Schedule Group Eligibility criterion until Stage 2: not offered, and refused when posted',()=>{
  // Preview reads the employment's group today; the calculation reads the attendance day's resolved schedule rule
  // (group, else shift, else Standard). Until one owner serves both, the criterion is not offered.
  expect(OVERTIME_ELIGIBILITY_FIELDS).not.toContain('scheduleGroupId');
  expect(Object.values(OVERTIME_ELIGIBILITY_GROUPS).flat()).not.toContain('scheduleGroupId');
  expect(()=>parsePlannedEligibility({v:1,criteria:{scheduleGroupId:[groupA]},employmentIds:[],priority:100,from:null})).toThrow('Choose a supported eligibility field');
 });
 it('an unknown Schedule Group refuses wherever a Schedule Group pattern could win, which is why the criterion waits',()=>{
  // Why the criterion waits: a day with no recorded schedule has an unknown group, and a candidate that could win then
  // refuses. Stage 2 must supply the group from the same dated source for every employee before offering it.
  const rules=defaultOvertimePatternCalculationRules();
  const unknownGroup:OvertimeFacts={companyId:known(companyId),employmentId:known('00000000-0000-4000-8000-0000000000e1'),scheduleGroupId:{state:'unknown',reason:'recordedScheduleGroupUnavailable'}};
  const {definition:_definition,...assignment}=candidate(1,patternFor.normal,groupA,['workday'],rules);
  expect(resolveOvertimePattern([assignment],unknownGroup,sourceDate)).toMatchObject({status:'refused'});
  expect(resolveOvertimePattern([assignment],facts(groupB),sourceDate)).toMatchObject({status:'none'});
  expect(resolveOvertimePattern([assignment],facts(groupA),sourceDate)).toMatchObject({status:'selected'});
 });
 it('picks, per day type, the same pattern the Schedule Group setting chooses today',()=>{
  const policy=v1(),rules=attendanceGroupPolicyCalculationRules(policy);
  const candidates=[candidate(1,patternFor.normal,groupA,['workday'],rules),candidate(2,patternFor.off,groupA,['off_day','rest_day'],rules),candidate(3,patternFor.publicHoliday,groupA,['holiday'],rules)];
  for(const dayClass of ATTENDANCE_POLICY_DAY_CLASSES){
   const resolved=resolveAttendancePolicyPattern({candidates,facts:facts(groupA),date:sourceDate,dayClass});
   expect(resolved).toMatchObject({status:'selected',patternVersionId:policy.overtime.days[dayClass].patternVersionId,rules});
  }
  // Another Schedule Group's employees are not picked up; a day type no pattern includes has none.
  expect(resolveAttendancePolicyPattern({candidates,facts:facts(groupB),date:sourceDate,dayClass:'normal'})).toEqual({status:'none'});
  expect(resolveAttendancePolicyPattern({candidates:candidates.slice(0,1),facts:facts(groupA),date:sourceDate,dayClass:'rest'})).toEqual({status:'none'});
  expect(ATTENDANCE_POLICY_PATTERN_DAY_TYPE).toEqual({normal:'workday',off:'off_day',rest:'rest_day',publicHoliday:'holiday',replacementHoliday:'holiday'});
 });
 it('refuses instead of guessing: equal winners, unreadable day types, a pattern without rules',()=>{
  const rules=defaultOvertimePatternCalculationRules();
  const both=[candidate(1,patternFor.normal,groupA,['workday'],rules),candidate(2,patternFor.off,groupA,['workday'],rules)];
  expect(resolveAttendancePolicyPattern({candidates:both,facts:facts(groupA),date:sourceDate,dayClass:'normal'})).toMatchObject({status:'refused',reason:'assignment'});
  const advanced={...candidate(1,patternFor.normal,groupA,['workday'],rules),definition:{eligibility:{id:'x',type:'selection' as const,field:'shiftId' as const,operator:'in' as const,values:['s']},calculationRules:rules}};
  expect(resolveAttendancePolicyPattern({candidates:[advanced],facts:facts(groupA),date:sourceDate,dayClass:'normal'})).toMatchObject({status:'refused',reason:'dayTypesUnknown'});
  expect(resolveAttendancePolicyPattern({candidates:[candidate(1,patternFor.normal,groupA,['workday'],undefined)],facts:facts(groupA),date:sourceDate,dayClass:'normal'})).toMatchObject({status:'refused',reason:'calculationRulesMissing'});
 });
});

describe('version-2 group policy: rules from the resolved pattern',()=>{
 it('cannot be written or loaded by any Stage 1 owner: only the explicit version-2 reader accepts it',()=>{
  const policy=toV2(v1());
  expect(()=>validateAttendanceGroupPolicy(policy,1440)).toThrow('Unsupported attendance policy version');
  expect(validateStoredAttendanceGroupPolicy(policy,1440)).toEqual(policy);
  expect(validateAttendanceGroupPolicyV2(policy,1440)).toEqual(policy);
  // The moved rules and the per-day-type pattern choice no longer belong to the group.
  expect(()=>validateAttendanceGroupPolicyV2({...policy,overtime:{...policy.overtime,beforeShift:true}},1440)).toThrow('Unsupported property');
  expect(()=>validateAttendanceGroupPolicyV2({...policy,overtime:{...policy.overtime,days:{...policy.overtime.days,normal:{minimumMinutes:0,maximumMinutes:null,patternVersionId:patternFor.normal}}}},1440)).toThrow();
  expect(validateAttendanceGroupPolicyV2({...policy,overtime:{...policy.overtime,backdateLimitDays:7}},1440).overtime.backdateLimitDays).toBe(7);
 });
 it('version 1 computes byte-identically and ignores anything supplied for a pattern',()=>{
  for(const policy of [v1(),v1({splitAtMidnight:true,rounding:{mode:'up',step:30}}),v1({offsetLateness:true,showLatenessExceptionAfterOffset:true})]){
   const over:Partial<PolicyDurationProposalInput>={lateOffsetIntervals:[{from:540,to:560}],workedIntervals:[{from:560,to:1530}],eligibleActualIntervals:[{from:1080,to:1530}],calendar:[calendar(sourceDate,'normal'),calendar(nextDate,'rest')]};
   const plain=JSON.stringify(deriveAttendancePolicyDurationProposal(input(policy,over)));
   const other:PolicyPatternRules={rules:{beforeShift:false,afterShift:false,splitAtMidnight:!policy.overtime.splitAtMidnight,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'down',step:45}}};
   expect(JSON.stringify(deriveAttendancePolicyDurationProposal(input(policy,{...over,patternRules:other})))).toBe(plain);
   expect(attendancePolicyRules(policy,2880,other)).toEqual({state:'known',source:'groupPolicy',policy:validateAttendanceGroupPolicy(policy,2880)});
   expect(JSON.parse(plain).status).toBe('calculated');
  }
 });
 it('refuses an enabled version 2 with no resolved rules, and Manual (off) needs none',()=>{
  expect(deriveAttendancePolicyDurationProposal(switchedInput(v1(),{},undefined))).toEqual({status:'unavailable',reason:'patternRulesUnavailable',authority:'proposalOnly'});
  expect(deriveAttendancePolicyDurationProposal(switchedInput(v1(),{},null))).toMatchObject({reason:'patternRulesUnavailable'});
  const off=v1({enabled:false});
  expect(deriveAttendancePolicyDurationProposal(switchedInput(off,{},undefined))).toEqual(deriveAttendancePolicyDurationProposal(input(off)));
  // Malformed pattern-side input refuses (unavailable) rather than throwing or defaulting.
  const unavailable={status:'unavailable',reason:'patternRulesUnavailable',authority:'proposalOnly'};
  expect(deriveAttendancePolicyDurationProposal(switchedInput(v1(),{},{rules:{beforeShift:true}}))).toEqual(unavailable);
  expect(deriveAttendancePolicyDurationProposal(switchedInput(v1(),{},{rules:'on'}))).toEqual(unavailable);
  const good=patternRulesOf(v1());
  expect(deriveAttendancePolicyDurationProposal(switchedInput(v1(),{},{...good,patternVersionIds:{normal:'not-an-id'}}))).toEqual(unavailable);
  expect(deriveAttendancePolicyDurationProposal(switchedInput(v1(),{},{...good,patternVersionIds:{weekend:patternFor.normal} as never}))).toEqual(unavailable);
  expect(deriveAttendancePolicyDurationProposal(switchedInput(v1(),{},{...good,patternVersionIds:[patternFor.normal] as never}))).toEqual(unavailable);
  expect(attendancePolicyRules(toV2(v1()),2880,{rules:{beforeShift:true}})).toEqual({state:'unavailable',reason:'patternRulesUnavailable'});
  expect(attendancePolicyLatenessAfterOffset(toV2(v1({offsetLateness:true})),{status:'calculated'} as never,{rules:{beforeShift:true}})).toBeNull();
 });
 it.each([[false,false],[true,false],[false,true],[true,true]])('gives the same before/after shift windows and minutes (before %s, after %s)',(beforeShift,afterShift)=>{
  const policy=v1({beforeShift,afterShift});
  const schedule:PolicySchedulePlacementInput={start:'09:00',end:'18:00',crossesMidnight:false,dailyCutoffMinutes:null,durationOnly:false,flexiDuration:false,dayType:'workday',
   breakMinutes:60,breakPeriods:[{start:'13:00',end:'14:00'}],flexibleBreakMinutes:null,otWindows:null,includeGraceInLateness:false,includeGraceInEarlyOut:false};
  const rules=attendancePolicyRules(toV2(policy),4320,patternRulesOf(policy));
  if(rules.state!=='known')throw Error('Expected rules');
  const today=attendancePolicySchedulePlacement(schedule,policy),switched=attendancePolicySchedulePlacement(schedule,rules.policy);
  expect(switched).toEqual(today);
  const windows=today.state==='known'?today.eligibilityWindows:null;
  expect(windows).toEqual([...(beforeShift?[{from:0,to:540}]:[]),...(afterShift?[{from:1080,to:4320}]:[])]);
  const eligible=[{from:480,to:540},{from:1080,to:1200}].filter(row=>(row.from<540&&beforeShift)||(row.from>=1080&&afterShift));
  sameBothWays(policy,{eligibleActualIntervals:eligible},(beforeShift?60:0)+(afterShift?120:0));
 });
 it.each(ATTENDANCE_POLICY_DAY_CLASSES.flatMap(first=>(['normal','rest','publicHoliday'] as const).flatMap(second=>[true,false].map(split=>({first,second,split})))))
 ('splits at midnight across day types the same way ($first -> $second, split $split)',({first,second,split})=>{
  const policy=v1({splitAtMidnight:split,rounding:{mode:'down',step:30}});
  const result=sameBothWays(policy,{workedIntervals:[{from:1300,to:1530}],eligibleActualIntervals:[{from:1395,to:1525}],calendar:[calendar(sourceDate,first),calendar(nextDate,second)]});
  expect(result.parts.map((part:{date:string})=>part.date)).toEqual(split?[sourceDate,nextDate]:[sourceDate]);
  // Independently expected: split rounds 45 and 85 down separately (30 + 60); unsplit rounds 130 down to 120.
  expect(result.payableMinutes).toBe(split?30+60:120);
 });
 it.each([{show:true},{show:false}])('offsets lateness and reports the remaining lateness the same way (exception $show)',({show})=>{
  const policy=v1({offsetLateness:true,showLatenessExceptionAfterOffset:show});
  const over:Partial<PolicyDurationProposalInput>={lateOffsetIntervals:[{from:540,to:560}],workedIntervals:[{from:560,to:1090}],eligibleActualIntervals:[{from:1080,to:1090}]};
  const result=sameBothWays(policy,over,0);
  expect(result.lateOffsetMinutes).toBe(10);
  const switched=deriveAttendancePolicyDurationProposal(switchedInput(policy,over,patternRulesOf(policy)));
  const today=attendancePolicyLatenessAfterOffset(policy,deriveAttendancePolicyDurationProposal(input(policy,over)));
  expect(attendancePolicyLatenessAfterOffset(toV2(policy),switched,patternRulesOf(policy))).toEqual(today);
  expect(today).toEqual(show?{lateMinutes:20,offsetMinutes:10,remainingMinutes:10}:null);
  expect(attendancePolicyLatenessAfterOffset(toV2(policy),switched,null)).toBeNull();
 });
 it.each((['down','up','nearest'] as const).flatMap(mode=>ATTENDANCE_POLICY_ROUNDING_STEPS.map(step=>({mode,step}))).concat([{mode:'none',step:null} as never]))
 ('rounds the same way ($mode $step)',({mode,step}:{mode:'none'|'down'|'up'|'nearest';step:typeof ATTENDANCE_POLICY_ROUNDING_STEPS[number]|null})=>{
  const policy=v1({rounding:{mode,step}} as never);
  const raw=97,result=sameBothWays(policy,{eligibleActualIntervals:[{from:1080,to:1080+raw}]});
  const expected=mode==='none'?raw:mode==='down'?Math.floor(raw/step!)*step!:mode==='up'?Math.ceil(raw/step!)*step!:Math.round(raw/step!)*step!;
  expect(result.payableMinutes).toBe(expected);
 });
 it('keeps two groups that shared one pattern with different rules unchanged through one pattern copy per group',()=>{
  const ruleA=v1({afterShift:true,beforeShift:false,rounding:{mode:'down',step:30}}),ruleB=v1({afterShift:true,beforeShift:true,rounding:{mode:'up',step:15}});
  const copyA='00000000-0000-4000-8000-0000000001a1',copyB='00000000-0000-4000-8000-0000000001b1';
  const candidates=[candidate(1,copyA,groupA,['workday','off_day','rest_day','holiday'],attendanceGroupPolicyCalculationRules(ruleA)),
   candidate(2,copyB,groupB,['workday','off_day','rest_day','holiday'],attendanceGroupPolicyCalculationRules(ruleB))];
  const over:Partial<PolicyDurationProposalInput>={eligibleActualIntervals:[{from:500,to:540},{from:1080,to:1157}]};
  const results=[[groupA,ruleA,copyA],[groupB,ruleB,copyB]].map(([group,policy,copy])=>{
   const resolved=resolveAttendancePolicyPattern({candidates,facts:facts(group as string),date:sourceDate,dayClass:'normal'});
   if(resolved.status!=='selected')throw Error('Expected a pattern');
   expect(resolved.patternVersionId).toBe(copy);
   const p=policy as AttendanceGroupPolicy;
   const day={...over,eligibleActualIntervals:p.overtime.beforeShift?over.eligibleActualIntervals:[{from:1080,to:1157}]};
   const today=deriveAttendancePolicyDurationProposal(input(p,day));
   const switched=deriveAttendancePolicyDurationProposal(switchedInput(p,day,resolved.patternRules));
   expect(JSON.stringify(switched)).toBe(JSON.stringify(today));
   return today.status==='calculated'?today.payableMinutes:null;
  });
  // Independently expected: A rounds 77 down to 60; B rounds 40 + 77 = 117 up to 120. One shared rule set could not give both.
  expect(results).toEqual([60,120]);
 });
});
