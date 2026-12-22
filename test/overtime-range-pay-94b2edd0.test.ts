/** Board 94b2edd0, part 3 (owner, 22 December 2026: "Approve paying overtime under Auto, rounded only once") — an Overtime Pattern with
 * ranges under a Schedule Group that takes its rules from Overtime Patterns. Pure (no database); every expected value is worked out
 * by hand from the figures beside it.
 *
 *  - The order is approved limit, minimum, maximum, range, one rounding. A day's minutes choose one range, once.
 *  - A range with its own rounding uses it and the general Overtime Rounding is skipped; a range with No Rounding uses the general one.
 *  - The same day gives the same range, minutes, Pay Item and quantity with a Schedule Group setting and without one.
 *  - A setting that holds its own rules (version 1) keeps the general rounding and is still refused by the money owner.
 * The way from a clock to a payslip is proven in overtime-range-pay-94b2edd0-db.test.ts. */
import {describe,expect,it} from 'vitest';
import {finalizePolicyOvertimeDuration} from '../core/attendance-calc';
import {ATTENDANCE_POLICY_DAY_CLASSES,attendanceGroupPolicyV2From,validateAttendanceGroupPolicy,type AttendanceGroupPolicy} from '../lib/attendance-group-policy';
import type {PolicyCalendarProof} from '../lib/attendance-policy-calendar';
import {blankOvertimePattern} from '../lib/overtime-pattern-editor-scope';
import {evaluateOvertimePattern,evaluateOvertimePolicyAllocatedPrice,evaluateOvertimePolicyPart} from '../lib/overtime-pattern-evaluate';
import type {OvertimePolicyBinding} from '../lib/overtime-pattern-binding';
import type {OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import {withOvertimeDayTypes} from '../lib/overtime-pattern-guided';
import type {OvertimeFact,OvertimeInput,OvertimePattern} from '../lib/overtime-pattern-model';
import {overtimePatternRanges} from '../lib/overtime-pattern-ranges';
import {validateOvertimePattern} from '../lib/overtime-pattern-schema';
import {overtimeSettingsToDefinition,type OvertimeSettings,type OvertimeSettingsRow} from '../lib/overtime-pattern-settings';
import {prepareOvertimeStarter} from '../lib/overtime-pattern-starters';
import {deriveAttendancePolicyDurationProposal,type PolicyDurationProposalInput,type PolicyDurationProposalInputV2} from '../packs/attendance/policy-duration';

const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const DATE='2026-12-08',NEXT='2026-12-09',companyId=id(2),versionId=id(4),ITEM_A=id(20),ITEM_B=id(21),ITEM_C=id(22),SHIFT_END=18*60;
type Rounding=OvertimePatternCalculationRules['rounding'];
const NONE:Rounding={mode:'none',step:null};
const row=(from:string,to:string,earningItemId:string,over:Partial<OvertimeSettingsRow>={}):OvertimeSettingsRow=>({from,to,rounding:'none',roundTo:'',unit:'hours',earningItemId,remark:'',...over});
const pattern=(rows:OvertimeSettingsRow[],dayHours='')=>validateOvertimePattern(overtimeSettingsToDefinition(withOvertimeDayTypes(blankOvertimePattern({code:'MYR',minorScale:2}),['workday','rest_day']),{rows,dayHours} satisfies OvertimeSettings));
const rules=(rounding:Rounding,splitAtMidnight=false):OvertimePatternCalculationRules=>({beforeShift:false,afterShift:true,splitAtMidnight,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding});
type Limits={minimum?:number;maximum?:number;approved?:number};
function groupPolicy(limits:Limits,own:OvertimePatternCalculationRules=rules(NONE)):AttendanceGroupPolicy{
 return validateAttendanceGroupPolicy({version:1,clock:{pairing:'auto',minimumIntervalMinutes:0,lateGraceMinutes:0,earlyGraceMinutes:0,skipLatenessIfIncomplete:false},
  overtime:{enabled:true,...own,allowBackdatedWithoutClock:false,approval:'auto',autoMethod:limits.approved===undefined?'actual':'intersect',
   days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:limits.minimum??0,maximumMinutes:limits.maximum??null,patternVersionId:versionId}]))}},4320);
}
const calendar=(date:string,dayClass:'normal'|'rest'='normal'):PolicyCalendarProof=>({state:'known',date,companyId,dayClass,moneyDay:dayClass==='rest'?'rest_day':'workday',references:['fictional-calendar:'+date]});
/** 09:00 to 18:00 is the shift; `minutes` are worked after it. `approved` is an approved plan from 18:00 on. */
function proposal(p:{pattern:OvertimePattern;general?:Rounding;minutes:number;limits?:Limits;split?:boolean;nextPattern?:OvertimePattern;nextClass?:'normal'|'rest'}){
 const limits=p.limits??{},work=[{from:SHIFT_END,to:SHIFT_END+p.minutes}],ranges=overtimePatternRanges(p.pattern),next=p.nextPattern?overtimePatternRanges(p.nextPattern):ranges;
 const input:PolicyDurationProposalInputV2={sourceDate:DATE,companyId,periodMinutes:4320,policy:attendanceGroupPolicyV2From(groupPolicy(limits)),patternRules:{rules:rules(p.general??NONE,p.split)},
  workedIntervals:[{from:540,to:SHIFT_END+p.minutes}],eligibleActualIntervals:work,eligiblePlannedIntervals:limits.approved===undefined?null:[{from:SHIFT_END,to:SHIFT_END+limits.approved}],
  unpaidIntervals:[],lateOffsetIntervals:[],calendar:[calendar(DATE),calendar(NEXT,p.nextClass)],method:limits.approved===undefined?'actual':'intersect',approval:'policyAuto',
  allocationByClass:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,'earliest'])) as PolicyDurationProposalInputV2['allocationByClass'],
  rangesByDate:{...(ranges?{[DATE]:ranges}:{}),...(next?{[NEXT]:next}:{})}};
 return deriveAttendancePolicyDurationProposal(input);
}
function calculated(value:ReturnType<typeof proposal>){if(value.status!=='calculated')throw Error('Expected a calculated day, got '+JSON.stringify(value));return value;}

const fact=<T,>(value:T,owner:'attendance'|'approval'|'personnel'|'payroll'='attendance'):OvertimeFact<T>=>({state:'known',value,provenance:{owner,reference:'fixture',asOf:DATE,basis:'recorded'}});
const base=Date.parse(DATE+'T00:00:00+08:00')/1000,clockAt=(from:number,minutes:number)=>({startEpochSeconds:String(base+from*60),localDate:DATE,localStartSecond:from*60,elapsedSeconds:minutes*60});
/** One day's block after the shift, as the money engine receives it. */
function moneyDay(minutes:number,partApproved:number,dayApproved:number){
 return {mode:'actual' as const,sessionGranularity:'recorded' as const,layer:'raw' as const,source:{tenantId:id(1),employmentId:id(6),attendanceId:id(12),date:DATE,inputDigest:'a'.repeat(64),approvalDigest:'b'.repeat(64)},
  patternVersionId:versionId,currency:{code:'MYR',minorScale:2},
  facts:{employmentId:fact(id(6),'personnel'),companyId:fact(companyId,'personnel'),dayType:fact('workday'),actualWorkingMinutes:fact(String(minutes)),requiredWorkingMinutes:fact('0'),lateMinutes:fact('0'),
   basicSalary:fact('2000','payroll'),calculationBase:fact('2080','payroll')},resources:[],
  approval:{status:'approved' as const,minutes:fact(String(dayApproved),'approval'),provenance:{owner:'approval' as const,reference:id(9),asOf:DATE,basis:'recorded' as const}},
  segments:[{id:'segment_1',sessionId:'session_1',dayType:fact('workday'),clock:fact(clockAt(SHIFT_END,minutes)),rawMinutes:fact(String(minutes)),approvedMinutes:fact(String(partApproved),'approval')}]};
}
type Paid={range:string|null;minutes:number;item:string|null;quantity:string|null};
const NOTHING:Paid={range:null,minutes:0,item:null,quantity:null};
const quantityOf=(lines:{mapping:{earningItemId:string};quantity?:{unit:string;numerator:string;denominator:string}}[])=>{
 expect(lines).toHaveLength(1);const [line]=lines;return {item:line.mapping.earningItemId,quantity:line.quantity!.numerator+'/'+line.quantity!.denominator+' '+line.quantity!.unit};
};
/** With a Schedule Group setting: the duration owner chooses the range and rounds, the money engine prices that range. */
function withGroup(p:Parameters<typeof proposal>[0]):Paid{
 const result=calculated(proposal(p)),[day]=result.classes;expect(result.classes).toHaveLength(1);expect(result.payableMinutes).toBe(day.payableMinutes);
 if(!day.range)return {...NOTHING,minutes:day.payableMinutes};
 if(day.payableMinutes===0)return {...NOTHING,range:day.range.tierId};
 const [allocation]=result.parts[0].allocations,physical=allocation.to-allocation.from;
 const binding:OvertimePolicyBinding['policyBinding']={kind:'attendanceGroupPolicy',revisionId:id(3),dayClass:'normal',calendarDate:DATE,dayOffset:0};
 const at=moneyDay(physical,physical,day.payableMinutes);
 const input:OvertimeInput<OvertimePolicyBinding>={...at,assignmentId:null,policyBinding:binding,approval:{...at.approval,status:'notRequired'}};
 const rounded=day.unplacedPayableMinutes?[{segmentId:'segment_1',minutes:day.unplacedPayableMinutes,allocationPolicy:'earliest' as const,source:input.source,policyBinding:binding,anchor:clockAt(SHIFT_END,physical)}]:[];
 const priced=evaluateOvertimePolicyAllocatedPrice(p.pattern,input,rounded,undefined,{tierId:day.range.tierId,minutes:day.range.minutes});
 if(priced.state!=='proposed')throw Error('Expected a quantity, got '+JSON.stringify(priced));
 expect(priced.minutes,'the priced minutes are the recorded ones').toBe(day.payableMinutes);expect(priced.amountMinorUnits,'the Pay Item prices it in Payroll').toBe('0');
 return {range:day.range.tierId,minutes:priced.minutes,...quantityOf(priced.lines)};
}
/** Without one: the pattern is assigned to the employee, and the engine applies the limits and chooses the range itself. */
function withoutGroup(definition:OvertimePattern,minutes:number,partApproved=minutes,dayApproved=minutes):Paid{
 const result=evaluateOvertimePattern(definition,{...moneyDay(minutes,partApproved,dayApproved),assignmentId:id(5)});
 if(result.status==='refused')throw Error('Expected a calculated day, got '+JSON.stringify(result.issues));
 const range=result.trace.find(step=>step.kind==='rounding'&&step.id.startsWith('range-'))?.id.slice('range-'.length)??null,payable=Number(result.payableMinutes.numerator)/Number(result.payableMinutes.denominator);
 return payable===0?{...NOTHING,range}:{range,minutes:payable,...quantityOf(result.lines)};
}
const A='ot_ranges_0',B='ot_ranges_1',C='ot_ranges_2';
/** 0 to 59 rounds down to 60; 60 to 119 down to 30; 120 and more has No Rounding. */
const mixed=()=>pattern([row('0','59',ITEM_A,{rounding:'down',roundTo:'60'}),row('60','119',ITEM_B,{rounding:'down',roundTo:'30'}),row('120','',ITEM_C)]);
/** No Rounding in either range. */
const plain=()=>pattern([row('0','120',ITEM_A),row('121','',ITEM_B)]);
const UP15:Rounding={mode:'up',step:15},UP30:Rounding={mode:'up',step:30},DOWN15:Rounding={mode:'down',step:15};

describe('94b2edd0 · one rounding, decided by the range',()=>{
 it.each<[string,OvertimePattern,Rounding,number,Paid,'range'|'calculationRules'|undefined]>([
  // 100 lies in 60-119, which rounds down to 30: 90 minutes. The general rounding, up to 15, would make 105 and is skipped.
  ['a range with its own rounding skips the general one',mixed(),UP15,100,{range:B,minutes:90,item:ITEM_B,quantity:'3/2 hours'},'range'],
  // 50 lies in 0-59, down to 60: nothing. The general rounding, up to 15, would have paid 60.
  ['a range that rounds down to nothing pays nothing',mixed(),UP15,50,{range:A,minutes:0,item:null,quantity:null},'range'],
  // 130 has No Rounding in its range: up to 15 gives 135 minutes, 2 hours and a quarter.
  ['a range with No Rounding uses the general one',mixed(),UP15,130,{range:C,minutes:135,item:ITEM_C,quantity:'9/4 hours'},'calculationRules'],
  // Neither rounds: 130 minutes are 130 minutes, 13/6 of an hour.
  ['neither rounds',mixed(),NONE,130,{range:C,minutes:130,item:ITEM_C,quantity:'13/6 hours'},'calculationRules'],
  // 70 rounded up to 30 would be 90. A range never pays more than the minutes themselves.
  ['a range that rounds up is held to the minutes',pattern([row('0','',ITEM_A,{rounding:'up',roundTo:'30'})]),NONE,70,{range:A,minutes:70,item:ITEM_A,quantity:'7/6 hours'},'range'],
 ])('%s',(_name,definition,general,minutes,expected,roundedBy)=>{
  expect(withGroup({pattern:definition,general,minutes})).toEqual(expected);
  expect(calculated(proposal({pattern:definition,general,minutes})).classes[0].range).toMatchObject({minutes,roundedBy});
 });
 it('minutes on a boundary belong to the range that names them, before any rounding',()=>{
  const at=(minutes:number)=>{const paid=withGroup({pattern:mixed(),general:UP15,minutes});return [paid.range,paid.minutes];};
  expect(at(59)).toEqual([A,0]);expect(at(60)).toEqual([B,60]);expect(at(119)).toEqual([B,90]);expect(at(120)).toEqual([C,120]);
 });
 it('minutes that would land in another range after rounding stay in the range they chose',()=>{
  // 115 lies in 0-119. Up to 15 gives 120, which the next range starts with: it is still paid by Item A.
  const up=pattern([row('0','119',ITEM_A),row('120','',ITEM_B)]);
  expect(withGroup({pattern:up,general:UP15,minutes:115})).toEqual({range:A,minutes:120,item:ITEM_A,quantity:'2/1 hours'});
  // 125 lies in 121 and more, which rounds down to 30: 120 minutes, paid by Item B although 0-120 holds 120.
  const down=pattern([row('0','120',ITEM_A),row('121','',ITEM_B,{rounding:'down',roundTo:'30'})]);
  expect(withGroup({pattern:down,minutes:125})).toEqual({range:B,minutes:120,item:ITEM_B,quantity:'2/1 hours'});
 });
 it('gives minutes, hours or days, whichever the range converts to: 90 minutes, 1.5 hours, 90 of 480 minutes in a day',()=>{
  const unit=(value:'minutes'|'hours'|'days')=>withGroup({pattern:pattern([row('0','',ITEM_A,{unit:value})],'8'),minutes:90}).quantity;
  expect([unit('minutes'),unit('hours'),unit('days')]).toEqual(['90/1 minutes','3/2 hours','3/16 days']);
 });
 it('minutes above a closed last range are refused, never paid at zero',()=>{
  expect(proposal({pattern:pattern([row('0','120',ITEM_A)]),minutes:130})).toEqual({status:'unavailable',authority:'proposalOnly',date:DATE,reason:'rangeNotCovered'});
 });
});

describe('94b2edd0 · the limits come before the range',()=>{
 it.each<[string,OvertimePattern,Rounding,number,Limits,Paid]>([
  ['200 worked, maximum 120: the first range',plain(),NONE,200,{maximum:120},{range:A,minutes:120,item:ITEM_A,quantity:'2/1 hours'}],
  ['200 worked, 120 approved: the first range',plain(),NONE,200,{approved:120},{range:A,minutes:120,item:ITEM_A,quantity:'2/1 hours'}],
  ['200 worked, no limit: the second range',plain(),NONE,200,{},{range:B,minutes:200,item:ITEM_B,quantity:'10/3 hours'}],
  ['40 worked, minimum 60: nothing, and no range is chosen',plain(),UP30,40,{minimum:60},NOTHING],
  // 130 becomes 100; down to 30 is 90.
  ['maximum 100, the range rounds down to 30',pattern([row('0','',ITEM_A,{rounding:'down',roundTo:'30'})]),NONE,130,{maximum:100},{range:A,minutes:90,item:ITEM_A,quantity:'3/2 hours'}],
  // 130 becomes 100; up to 30 would be 120, more than the minutes left.
  ['maximum 100, the range rounds up to 30',pattern([row('0','',ITEM_A,{rounding:'up',roundTo:'30'})]),NONE,130,{maximum:100},{range:A,minutes:100,item:ITEM_A,quantity:'5/3 hours'}],
  // 110 chose the first range; up to 15 is 120, and it stays there.
  ['No Rounding, the general rounding up to 15',plain(),UP15,110,{},{range:A,minutes:120,item:ITEM_A,quantity:'2/1 hours'}],
  // The same, but the general rounding never passes the maximum of 115.
  ['No Rounding, the general rounding up to 15, maximum 115',plain(),UP15,110,{maximum:115},{range:A,minutes:115,item:ITEM_A,quantity:'23/12 hours'}],
 ])('%s',(_name,definition,general,minutes,limits,expected)=>expect(withGroup({pattern:definition,general,minutes,limits})).toEqual(expected));
 it('every step is kept in that order, and no minutes choose no range',()=>{
  const ranges=overtimePatternRanges(mixed())!,finish=(limits:Limits,raw:number,bound:number|null,own=rules(UP15))=>finalizePolicyOvertimeDuration({policy:groupPolicy(limits,own).overtime,dayClass:'normal',
   approvedEligibleMinutes:raw,preApprovedLimitMinutes:bound,periodMinutes:4320,ranges});
  // 200, approved 118, maximum 110: 110 lies in 60-119, down to 30 is 90.
  expect(finish({maximum:110},200,118)).toEqual({status:'known',minutes:90,range:{tierId:B,from:60,to:120,minutes:110,roundedBy:'range'},
   steps:[{kind:'preApprovedLimit',before:200,after:118},{kind:'maximum',before:118,after:110},{kind:'rounding',before:110,after:90}]});
  expect(finish({},0,null)).toEqual({status:'known',minutes:0,steps:[{kind:'rounding',before:0,after:0}]});
 });
});

describe('94b2edd0 · overtime across midnight',()=>{
 const start=pattern([row('0','',ITEM_A,{rounding:'down',roundTo:'60'})]);
 const portions=(value:ReturnType<typeof proposal>)=>calculated(value).classes.map(day=>[day.calendarDate,day.payableMinutes,day.range?.tierId,day.range?.roundedBy]);
 // 18:00 to 01:15: 360 minutes before midnight and 75 after it.
 it('with the split, each date chooses among the ranges of its own pattern',()=>{
  const next=pattern([row('0','59',ITEM_B),row('60','',ITEM_C,{rounding:'down',roundTo:'30'})]);
  expect(portions(proposal({pattern:start,nextPattern:next,nextClass:'rest',general:UP30,split:true,minutes:435}))).toEqual([[DATE,360,A,'range'],[NEXT,60,B,'range']]);
 });
 it('with the split, a second range with No Rounding uses the general rounding of the day the work started: 75 up to 30 is 90',()=>{
  expect(portions(proposal({pattern:start,nextPattern:plain(),nextClass:'rest',general:UP30,split:true,minutes:435}))).toEqual([[DATE,360,A,'range'],[NEXT,90,A,'calculationRules']]);
 });
 it('without the split the whole block chooses one range of the first day: 435 down to 60 is 420',()=>{
  expect(portions(proposal({pattern:start,nextPattern:plain(),nextClass:'rest',general:UP30,minutes:435}))).toEqual([[DATE,420,A,'range']]);
 });
});

describe('94b2edd0 · with and without a Schedule Group setting',()=>{
 /** Ranges that round, beside ones that do not. The general rounding belongs to the Schedule Group side alone, so it is off. */
 const own=()=>pattern([row('0','59',ITEM_A,{rounding:'down',roundTo:'60'}),row('60','120',ITEM_B,{rounding:'up',roundTo:'30'}),row('121','',ITEM_C,{rounding:'down',roundTo:'15',unit:'days'})],'8');
 it.each<[string,OvertimePattern,number,Paid]>([
  ['200 minutes, 120 allowed',plain(),200,{range:A,minutes:120,item:ITEM_A,quantity:'2/1 hours'}],
  // 100 lies in 60-120 and is never rounded above itself.
  ['100 minutes, 120 allowed',own(),100,{range:B,minutes:100,item:ITEM_B,quantity:'5/3 hours'}],
  ['59 minutes, 120 allowed',own(),59,{range:A,minutes:0,item:null,quantity:null}],
  ['300 minutes, 120 allowed',own(),300,{range:B,minutes:120,item:ITEM_B,quantity:'2/1 hours'}],
 ])('%s: a maximum and approved minutes give the same range and Pay Item on both paths',(_name,definition,minutes,expected)=>{
  expect(withGroup({pattern:definition,minutes,limits:{maximum:120}}),'Schedule Group, maximum 120').toEqual(expected);
  expect(withGroup({pattern:definition,minutes,limits:{approved:120}}),'Schedule Group, 120 approved').toEqual(expected);
  expect(withoutGroup(definition,minutes,Math.min(minutes,120)),'assigned pattern, 120 allowed for the block').toEqual(expected);
  expect(withoutGroup(definition,minutes,minutes,120),'assigned pattern, 120 approved for the day').toEqual(expected);
 });
 it.each([1,59,60,61,120,121,134,135,200,345])('%i minutes without a limit give the same on both paths',minutes=>{
  expect(withGroup({pattern:own(),minutes})).toEqual(withoutGroup(own(),minutes));
 });
 it('an assigned pattern\'s own maximum also comes before its range: 200 held to 120 is paid by the first one',()=>{
  // The editor's range table has no maximum of its own, so this is an hourly pattern with the same two ranges.
  const starter=prepareOvertimeStarter('ot15','day','earliest'),[tier]=starter.rates[0].tiers;
  const hourly=(name:string,from:string,to:string|null,earningItemId:string):typeof tier=>({...tier,id:name,from,to,mapping:{earningItemId,currency:'MYR'},
   payment:{method:'hourly',rate:{id:name+'_rate',unit:'moneyPerHour',type:'literal',value:'12',currency:'MYR'},multiplier:{id:name+'_times',unit:'scalar',type:'literal',value:'1'}}} as typeof tier);
  const capped=validateOvertimePattern({...starter,currency:{code:'MYR',minorScale:2},eligibility:{id:'all',type:'constant',value:true},durationCap:{id:'cap',type:'literal',unit:'minutes',value:'120'},
   rates:[{...starter.rates[0],when:{id:'every',type:'constant',value:true},tierMode:'whole',tiers:[hourly('first','0','121',ITEM_A),hourly('second','121',null,ITEM_B)]}]});
  const result=evaluateOvertimePattern(capped,{...moneyDay(200,200,200),assignmentId:id(5)});
  if(result.status==='refused')throw Error(JSON.stringify(result.issues));
  // 2 hours at RM 12.
  expect([result.payableMinutes.numerator,result.amountMinorUnits,result.lines.map(line=>line.mapping.earningItemId)]).toEqual(['120','2400',[ITEM_A]]);
 });
});

describe('94b2edd0 · what stays refused',()=>{
 it('a setting that holds its own rules rounds by them, records no range, and its pattern is still not priced',()=>{
  const input:PolicyDurationProposalInput={sourceDate:DATE,companyId,periodMinutes:4320,policy:groupPolicy({},rules(UP30)),workedIntervals:[{from:540,to:SHIFT_END+100}],
   eligibleActualIntervals:[{from:SHIFT_END,to:SHIFT_END+100}],eligiblePlannedIntervals:null,unpaidIntervals:[],lateOffsetIntervals:[],calendar:[calendar(DATE)],method:'actual',approval:'policyAuto',
   allocationByClass:{normal:'earliest'}};
  const one=deriveAttendancePolicyDurationProposal(input),passed={...input,rangesByDate:{[DATE]:overtimePatternRanges(mixed())!}};
  // 100 up to 30 is 120, by the group's rounding alone, whether or not somebody passes the ranges along.
  expect(calculated(one).classes).toEqual([expect.objectContaining({eligibleMinutes:100,payableMinutes:120})]);expect(calculated(one).classes[0]).not.toHaveProperty('range');
  expect(deriveAttendancePolicyDurationProposal(passed)).toEqual(one);
  const at=moneyDay(100,100,100),bound:OvertimeInput<OvertimePolicyBinding>={...at,assignmentId:null,policyBinding:{kind:'attendanceGroupPolicy',revisionId:id(3),dayClass:'normal',calendarDate:DATE,dayOffset:0}};
  const refused=evaluateOvertimePolicyPart(mixed(),bound);
  expect(refused.status==='refused'&&refused.issues).toEqual([expect.objectContaining({code:'invalid',path:'pattern',detail:'Overtime Settings ranges are not yet available through a Schedule Group policy.'})]);
  expect(evaluateOvertimePolicyAllocatedPrice(mixed(),bound)).toMatchObject({state:'unavailable',reason:'formulaUnavailable'});
 });
 it('the money engine refuses a range or a rounding that its own table does not give',()=>{
  const price=(minutes:number,range:{tierId:string;minutes:number})=>evaluateOvertimePolicyAllocatedPrice(mixed(),{...moneyDay(minutes,minutes,minutes),assignmentId:null,
   policyBinding:{kind:'attendanceGroupPolicy',revisionId:id(3),dayClass:'normal',calendarDate:DATE,dayOffset:0}},[],undefined,range);
  expect(price(90,{tierId:B,minutes:100})).toMatchObject({state:'proposed',minutes:90});
  // 100 minutes do not lie in the third range; and in the second they round to 90, not to 95.
  expect(price(90,{tierId:C,minutes:100})).toEqual({state:'unavailable',authority:'pricingProposalOnly',reason:'durationChanged'});
  expect(price(95,{tierId:B,minutes:100})).toEqual({state:'unavailable',authority:'pricingProposalOnly',reason:'durationChanged'});
 });
 it('a pattern that prices money itself has no range table',()=>expect(overtimePatternRanges(prepareOvertimeStarter('ot15','day','earliest'))).toBeNull());
});
