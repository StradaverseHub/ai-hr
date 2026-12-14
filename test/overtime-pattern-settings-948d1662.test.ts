/** Board 948d1662 — Overtime Settings as whole-minute ranges: each day's overtime falls into exactly one range, whose
 * rounding decides the final minutes, whose Convert unit decides the quantity, and whose Pay Item receives it. The
 * pattern never prices money for these ranges. Pure (no database). Every figure is invented. */
import {describe,expect,it} from 'vitest';
import {analyzeOvertimePattern,validateOvertimePattern,validateOvertimePatternDraft} from '../lib/overtime-pattern-schema';
import {evaluateOvertimePattern,evaluateOvertimePatternDuration,evaluateOvertimePolicyPart} from '../lib/overtime-pattern-evaluate';
import {parseRecordedOvertimeEvaluation} from '../lib/overtime-pattern-result';
import {blankOvertimePattern} from '../lib/overtime-pattern-editor-scope';
import {withOvertimeDayTypes} from '../lib/overtime-pattern-guided';
import {blankOvertimeSettings,definitionToOvertimeSettings,overtimeDayHoursToMinutes,overtimeDayMinutesToHours,overtimeSettingsPreview,overtimeSettingsProblems,overtimeSettingsToDefinition,parseOvertimeSettings,type OvertimeSettings} from '../lib/overtime-pattern-settings';
import {overtimePayItemFits,overtimePayItemQuantityUnit,type OvertimePayItemFacts} from '../core/overtime-pattern-pay-item';
import {overtimeQuantityPattern,type OvertimeFact,type OvertimeInput,type OvertimePattern} from '../lib/overtime-pattern-model';
import type {OvertimePolicyBinding} from '../lib/overtime-pattern-binding';

const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const date='2026-03-02',currency={code:'MYR',minorScale:2},hourItem=uuid(20),dayItem=uuid(21);
const fact=<T,>(value:T,owner:'attendance'|'approval'|'personnel'|'payroll'='attendance'):OvertimeFact<T>=>({state:'known',value,provenance:{owner,reference:'fixture',asOf:date,basis:'recorded'}});
const workdays=()=>withOvertimeDayTypes(blankOvertimePattern(currency),['workday','rest_day']);
/** The plan's example: under an hour is not paid; 1-2 hours rounds down to the half hour; 2 hours and above posts
 * days at 8 hours a day, rounded down to 15 minutes. */
const settings=():OvertimeSettings=>({rows:[
 {from:'0',to:'59',rounding:'down',roundTo:'60',unit:'hours',earningItemId:hourItem,remark:'Under an hour is not paid'},
 {from:'60',to:'119',rounding:'down',roundTo:'30',unit:'hours',earningItemId:hourItem,remark:''},
 {from:'120',to:'',rounding:'down',roundTo:'15',unit:'days',earningItemId:dayItem,remark:''},
],dayHours:'8'});
const pattern=(value=settings())=>validateOvertimePattern(overtimeSettingsToDefinition(workdays(),value));
function day(minutes:string,dayType='workday'):OvertimeInput {
 return {mode:'actual',sessionGranularity:'recorded',layer:'raw',source:{tenantId:uuid(1),employmentId:uuid(2),attendanceId:uuid(3),date,inputDigest:'a'.repeat(64),approvalDigest:'b'.repeat(64)},patternVersionId:uuid(4),assignmentId:uuid(5),currency:{...currency},
  facts:{employmentId:fact(uuid(2),'personnel'),companyId:fact(uuid(10),'personnel'),dayType:fact(dayType),actualWorkingMinutes:fact(minutes),requiredWorkingMinutes:fact('0'),lateMinutes:fact('0'),basicSalary:fact('2000','payroll'),calculationBase:fact('2080','payroll')},
  resources:[],approval:{status:'approved',minutes:fact(minutes,'approval'),provenance:{owner:'approval',reference:uuid(6),asOf:date,basis:'recorded'}},
  segments:[{id:'segment_1',sessionId:'session_1',dayType:fact(dayType),clock:{state:'unknown',reason:'fixture'},rawMinutes:fact(minutes),approvedMinutes:fact(minutes,'approval')}]};
}
function ready(definition:OvertimePattern,minutes:string,dayType='workday') {
 const result=evaluateOvertimePattern(definition,day(minutes,dayType));
 if(result.status==='refused')throw new Error(JSON.stringify(result.issues));
 return result;
}

describe('the range table projects onto one whole-day rate (board 948d1662)',()=>{
 it('round-trips the table through the canonical definition and activates',()=>{
  const definition=overtimeSettingsToDefinition(workdays(),settings());
  expect(definition).toMatchObject({eligibilityBasis:'day',durationAllocation:'earliest',durationRounding:null,paymentCap:null,deductions:[],definitions:[],dayMinutes:'480'});
  expect(definition.rates).toHaveLength(1);
  expect(definition.rates[0]).toMatchObject({id:'ot_ranges',accumulation:'day',tierMode:'whole',timeBand:null,when:{type:'constant',value:true}});
  // To is inclusive on screen and exclusive in the definition: 0-59 is [0, 60).
  expect(definition.rates[0].tiers.map(tier=>[tier.from,tier.to])).toEqual([['0','60'],['60','120'],['120',null]]);
  expect(definition.rates[0].tiers[0]).toMatchObject({payment:{method:'quantity',unit:'hours'},mapping:{earningItemId:hourItem,currency:'MYR'},rounding:{step:'60',mode:'down'},remark:'Under an hour is not paid'});
  expect(definition.rates[0].tiers[1]).not.toHaveProperty('remark');
  const valid=validateOvertimePattern(definition);
  expect(overtimeQuantityPattern(valid)).toBe(true);
  expect(analyzeOvertimePattern(valid).issues.filter(issue=>issue.severity==='error')).toEqual([]);
  expect(definitionToOvertimeSettings(valid)).toEqual(settings());
  expect(definitionToOvertimeSettings(validateOvertimePatternDraft(JSON.parse(JSON.stringify(definition))))).toEqual(settings());
 });
 it('keeps the day types in the pattern eligibility, so a day type that is not ticked is not paid',()=>{
  const result=evaluateOvertimePattern(pattern(),day('180','holiday'));
  expect(result.status).not.toBe('ready');
  if(result.status==='ready')throw new Error('A holiday is not ticked');
 });
 it('converts hours in one day exactly and leaves anything else as typed for activation to refuse',()=>{
  expect(overtimeDayHoursToMinutes('8')).toBe('480');expect(overtimeDayHoursToMinutes('7.5')).toBe('450');expect(overtimeDayHoursToMinutes('7.33')).toBe('7.33');
  expect(overtimeDayHoursToMinutes('x')).toBe('x');expect(overtimeDayMinutesToHours('450')).toBe('7.5');expect(overtimeDayMinutesToHours('481')).toBe('');
 });
});

describe('each day falls into exactly one range, rounded once (board 948d1662)',()=>{
 it.each([
  // minutes, rounded minutes, unit, numerator, denominator, Pay Item
  ['45','0',null,null,null,null],
  ['59','0',null,null,null,null],
  ['60','60','hours','1','1',hourItem],
  ['89','60','hours','1','1',hourItem],
  ['119','90','hours','3','2',hourItem],
  ['120','120','days','1','4',dayItem],
  ['134','120','days','1','4',dayItem],
  ['135','135','days','9','32',dayItem],
 ] as const)('%s minutes -> %s minutes',(minutes,rounded,unit,numerator,denominator,item)=>{
  const result=ready(pattern(),minutes);
  expect(result.payableMinutes).toMatchObject({numerator:rounded,denominator:'1'});
  // The pattern never prices these ranges: the Pay Item does, in Payroll.
  expect(result.amountMinorUnits).toBe('0');
  if(unit===null){expect(result.lines).toEqual([]);expect(result.status).toBe('ineligible');return;}
  expect(result.status).toBe('ready');expect(result.lines).toHaveLength(1);
  expect(result.lines[0]).toMatchObject({amountMinorUnits:'0',quantity:{unit,numerator,denominator},mapping:{earningItemId:item}});
  // Duration (TOIL) and cash agree on the rounded minutes.
  const duration=evaluateOvertimePatternDuration(pattern(),day(minutes));
  expect(duration.status).toBe('ready');if(duration.status==='ready')expect(duration.payableMinutes).toMatchObject({numerator:rounded,denominator:'1'});
 });
 it('posts minutes as the rounded minutes, and applies no rounding when a range has none',()=>{
  const value:OvertimeSettings={rows:[{from:'0',to:'',rounding:'none',roundTo:'',unit:'minutes',earningItemId:hourItem,remark:''}],dayHours:''};
  const result=ready(pattern(value),'47');
  expect(result.lines[0].quantity).toEqual({unit:'minutes',numerator:'47',denominator:'1'});
 });
 it('never pays more minutes than worked: a range that rounds up is held to the actual minutes',()=>{
  // Existing rounding semantics (owner question recorded in the PR): 70 minutes rounded up to 30 stays 70.
  const value:OvertimeSettings={rows:[{from:'0',to:'',rounding:'up',roundTo:'30',unit:'hours',earningItemId:hourItem,remark:''}],dayHours:''};
  const result=ready(pattern(value),'70');
  expect(result.payableMinutes).toMatchObject({numerator:'70',denominator:'1'});
  expect(result.lines[0].quantity).toEqual({unit:'hours',numerator:'7',denominator:'6'});
 });
 it('selects the range from the day total, not from the rounded value',()=>{
  // 61 minutes is in 60-119 (round down to 30 -> 60), not re-selected after rounding.
  const result=ready(pattern(),'61');
  expect(result.trace.some(step=>step.kind==='rounding'&&step.id==='range-ot_ranges_1')).toBe(true);
 });
 it('holds a day above a closed last range for review instead of paying it',()=>{
  const value:OvertimeSettings={rows:[{from:'0',to:'119',rounding:'none',roundTo:'',unit:'hours',earningItemId:hourItem,remark:''}],dayHours:''};
  const result=evaluateOvertimePattern(pattern(value),day('130'));
  expect(result.status).toBe('refused');if(result.status==='refused')expect(result.issues[0].code).toBe('uncovered');
 });
 it('keeps the recorded quantity through the result parser and refuses a quantity line that carries money',()=>{
  const result=ready(pattern(),'135');
  const parsed=parseRecordedOvertimeEvaluation(JSON.parse(JSON.stringify(result)));
  expect(parsed).toEqual(result);
  const tampered=JSON.parse(JSON.stringify(result));tampered.lines[0].amountMinorUnits='100';
  expect(parseRecordedOvertimeEvaluation(tampered)).toBeNull();
  const badUnit=JSON.parse(JSON.stringify(result));badUnit.lines[0].quantity.unit='weeks';
  expect(parseRecordedOvertimeEvaluation(badUnit)).toBeNull();
 });
 it('refuses a range pattern selected through a Schedule Group policy (that policy owns its own rounding)',()=>{
  const input:OvertimeInput<OvertimePolicyBinding>={...day('90'),assignmentId:null,policyBinding:{kind:'attendanceGroupPolicy',revisionId:uuid(7),dayClass:'normal',calendarDate:date,dayOffset:0}};
  const result=evaluateOvertimePolicyPart(pattern(),input);
  expect(result.status).toBe('refused');if(result.status==='refused')expect(result.issues[0]).toMatchObject({code:'invalid',path:'pattern'});
 });
});

describe('activation refuses an incomplete or unsafe range table (board 948d1662)',()=>{
 const refuse=(value:OvertimeSettings|OvertimePattern)=>()=>validateOvertimePattern('rates' in value?value:overtimeSettingsToDefinition(workdays(),value));
 const rows=settings().rows;
 it.each([
  ['a gap between ranges',{...settings(),rows:[rows[0],{...rows[1],from:'61'},rows[2]]}],
  ['an overlap',{...settings(),rows:[rows[0],{...rows[1],from:'50'},rows[2]]}],
  ['a first range that does not start at 0',{...settings(),rows:[{...rows[0],from:'1'},rows[1],rows[2]]}],
  ['a range in decimal minutes',{...settings(),rows:[{...rows[0],to:'59.5'},{...rows[1],from:'60.5'},rows[2]]}],
  ['a range without a unit',{...settings(),rows:[{...rows[0],unit:''},rows[1],rows[2]]}],
  ['a Round to of 0',{...settings(),rows:[{...rows[0],roundTo:'0'},rows[1],rows[2]]}],
  ['Days without the hours in one day',{...settings(),dayHours:''}],
  ['more than 24 hours in one day',{...settings(),dayHours:'25'}],
  ['a range without a Pay Item',{...settings(),rows:[{...rows[0],earningItemId:''},rows[1],rows[2]]}],
  ['a remark over 500 characters',{...settings(),rows:[{...rows[0],remark:'x'.repeat(501)},rows[1],rows[2]]}],
 ] as [string,OvertimeSettings][])('%s',(_label,value)=>{expect(refuse(value)).toThrow();});
 it('refuses mixing money and quantity tiers, pattern rounding and caps',()=>{
  const base=overtimeSettingsToDefinition(workdays(),settings());
  const money={...base,rates:[{...base.rates[0],tiers:[{...base.rates[0].tiers[0],payment:{method:'flat' as const,basis:'day' as const,chargeId:'day',amount:{id:'amount',type:'literal' as const,unit:'money' as const,currency:'MYR',value:'10'}}},...base.rates[0].tiers.slice(1)]}]};
  expect(refuse(money)).toThrow();
  expect(refuse({...base,durationRounding:{step:'15',mode:'down'}})).toThrow();
  expect(refuse({...base,durationCap:{id:'cap',type:'literal',unit:'minutes',value:'600'}})).toThrow();
  expect(refuse({...base,rates:[{...base.rates[0],tierMode:'marginal'}]})).toThrow();
 });
 it('keeps an incomplete table as a draft so nothing typed is lost',()=>{
  const draft=validateOvertimePatternDraft(JSON.parse(JSON.stringify(overtimeSettingsToDefinition(workdays(),{...settings(),rows:[{...rows[0],unit:'',earningItemId:''}],dayHours:''}))));
  expect(definitionToOvertimeSettings(draft)).toEqual({rows:[{...rows[0],unit:'',earningItemId:''}],dayHours:''});
 });
});

describe('editor checks, posted table and the posting preview (board 948d1662)',()=>{
 it('lists problems next to the table',()=>{
  expect(overtimeSettingsProblems(settings())).toEqual([]);
  expect(overtimeSettingsProblems(blankOvertimeSettings())).toEqual(['unit','earningItem']);
  const rows=settings().rows;
  expect(overtimeSettingsProblems({...settings(),rows:[{...rows[0],from:'5'},rows[1],rows[2]]})).toContain('firstFrom');
  expect(overtimeSettingsProblems({...settings(),rows:[rows[0],{...rows[1],from:'70'},rows[2]]})).toContain('gap');
  expect(overtimeSettingsProblems({...settings(),rows:[rows[0],{...rows[1],to:'40'},{...rows[2],from:'41'}]})).toContain('order');
  expect(overtimeSettingsProblems({...settings(),rows:[{...rows[0],to:'1.5'},rows[1],rows[2]]})).toContain('whole');
  expect(overtimeSettingsProblems({...settings(),rows:[rows[0],rows[1],{...rows[2],to:'600'}]})).toContain('openEnded');
  expect(overtimeSettingsProblems({...settings(),dayHours:''})).toContain('dayHours');
  expect(overtimeSettingsProblems({...settings(),rows:[{...rows[0],rounding:'down',roundTo:''},rows[1],rows[2]]})).toContain('roundTo');
 });
 it('refuses a malformed posted table and keeps a valid one as typed',()=>{
  expect(parseOvertimeSettings(settings())).toEqual(settings());
  for(const raw of [
   {rows:[{...settings().rows[0],rounding:'sideways'}],dayHours:''},
   {rows:[{...settings().rows[0],unit:'weeks'}],dayHours:''},
   {rows:[{...settings().rows[0],earningItemId:'not-an-id'}],dayHours:''},
   {rows:[{...settings().rows[0],rate:'1.5'}],dayHours:''},
   {rows:[{...settings().rows[0],remark:'x'.repeat(501)}],dayHours:''},
   {rows:[],monthlyHours:'208',earningItemId:''},
   {rows:Array.from({length:65},()=>settings().rows[0]),dayHours:''},
  ])expect(()=>parseOvertimeSettings(raw),JSON.stringify(raw).slice(0,80)).toThrow();
 });
 it('previews the range, rounded minutes, quantity and Pay Item the calculation would use',()=>{
  const included=['workday','rest_day'];
  expect(overtimeSettingsPreview(settings(),45,'workday',included)).toEqual({state:'ready',row:0,from:'0',to:'59',rounded:0,unit:'hours',quantity:'0.00',earningItemId:hourItem});
  expect(overtimeSettingsPreview(settings(),119,'workday',included)).toMatchObject({state:'ready',row:1,rounded:90,quantity:'1.50'});
  expect(overtimeSettingsPreview(settings(),135,'rest_day',included)).toMatchObject({state:'ready',row:2,rounded:135,unit:'days',quantity:'0.28',earningItemId:dayItem});
  expect(overtimeSettingsPreview(settings(),60,'holiday',included)).toEqual({state:'notIncluded'});
  expect(overtimeSettingsPreview({...settings(),dayHours:''},60,'workday',included)).toEqual({state:'incomplete'});
  // The preview and the calculation agree on the rounded minutes.
  for(const minutes of [45,59,60,89,119,120,134,135]){
   const preview=overtimeSettingsPreview(settings(),minutes,'workday',included);
   expect(preview.state==='ready'&&String(preview.rounded)).toBe(ready(pattern(),String(minutes)).payableMinutes.numerator);
  }
 });
});

describe('which Pay Items can receive a range (board 948d1662)',()=>{
 const item=(patch:Partial<OvertimePayItemFacts>={}):OvertimePayItemFacts=>({kind:'allowance',isNonPayable:false,archivedAt:null,pendingInputKind:null,rule:{kind:'per_hour',rate:12},appliedCompanyIds:null,...patch});
 it('offers active payable earnings priced by hours or by days, for every company of the pattern',()=>{
  expect(overtimePayItemQuantityUnit(item())).toBe('hours');
  expect(overtimePayItemQuantityUnit(item({rule:{kind:'per_day',rate:90}}))).toBe('days');
  expect(overtimePayItemFits(item(),'minutes',[uuid(10)])).toBe(true);
  expect(overtimePayItemFits(item(),'hours',[uuid(10)])).toBe(true);
  expect(overtimePayItemFits(item(),'days',[uuid(10)])).toBe(false);
  expect(overtimePayItemFits(item({appliedCompanyIds:[uuid(10)]}),'hours',[uuid(10),uuid(11)])).toBe(false);
  expect(overtimePayItemFits(item({appliedCompanyIds:[uuid(10),uuid(11)]}),'hours',[uuid(10),uuid(11)])).toBe(true);
 });
 it.each([
  ['a fixed amount',item({rule:{kind:'fixed'}})],
  ['no rule',item({rule:null})],
  ['a formula builder',item({rule:{kind:'formula_builder',formulaId:uuid(30),dependencies:[]}})],
  ['an archived item',item({archivedAt:new Date('2026-01-01')})],
  ['a non-payable item',item({isNonPayable:true})],
  ['a deduction',item({kind:'deduction'})],
 ] as const)('refuses %s',(_label,value)=>{
  expect(overtimePayItemQuantityUnit(value)).toBeNull();
  expect(overtimePayItemFits(value,'hours',[uuid(10)])).toBe(false);
 });
});
