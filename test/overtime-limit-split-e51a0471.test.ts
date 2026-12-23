/** Board e51a0471 — Limitation of Overtime Work, the arithmetic and the saved rule. The expected hours are worked out by hand
 * beside each case; money, real clocks and payslips are in the *-db tests. */
import {createTranslator} from 'next-intl';
import {describe,expect,it} from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import {composePayrollOvertime,type PayrollOvertimePatternLine} from '../core/payroll-overtime-pattern';
import {cutOffWindowFor} from '../core/payroll-policy-config';
import {validateAttendanceGroupPolicyV2} from '../lib/attendance-group-policy';
import {NO_OVERTIME_MINUTES,addOvertimeMinutes,isOvertimeLimitRefusal,overtimeLimitHoursText,overtimeLimitMinutes,overtimeLimitRefusalMessage,overtimeLimitRefusalText,overtimeLineHours,overtimeMinutes,
 overtimeMinutesOf,overtimeMinutesText,payslipOvertimeMonthlyLimit,splitOvertimeAtMonthlyLimit,type OvertimeLimitRefusal,type OvertimeMinutes,type OvertimeMonthlyLimitEvidence} from '../lib/overtime-monthly-limit';
import {defaultScheduleOvertimeSetting,parseScheduleOvertimeSetting,scheduleOvertimeLimitHours,scheduleOvertimeLimitMinutes,scheduleOvertimeSettingFromPolicy,scheduleOvertimeSettingPolicy} from '../lib/schedule-overtime-setting';

const catalogues={en,ms,ta,th,vi:viMessages,zh},ITEM='00000000-0000-4000-8000-0000000000aa';
const hours=(value:OvertimeMinutes)=>overtimeLimitHoursText(overtimeMinutesText(value));
const minutes=(value:number)=>overtimeMinutes(BigInt(value));
const LIMIT=overtimeLimitMinutes(104*60);
const split=(days:readonly (readonly [string,number])[],p:{maximum?:OvertimeMinutes;earlier?:OvertimeMinutes}={})=>splitOvertimeAtMonthlyLimit({maximum:p.maximum??LIMIT,earlier:p.earlier??NO_OVERTIME_MINUTES,
 entries:days.map(([date,at],index)=>({key:date+'#'+index,date,minutes:minutes(at)}))});
const totals=(row:{worked:OvertimeMinutes;within:OvertimeMinutes;above:OvertimeMinutes})=>[row.worked,row.within,row.above].map(hours);
/** The approved picture: 98 hours by 17 December, then 4, 6, 6 and 6. */
const PICTURE:(readonly [string,number])[]=[...Array.from({length:14},(_,index)=>[`2026-12-${String(index+1).padStart(2,'0')}`,420] as const),['2026-12-18',240],['2026-12-21',360],['2026-12-22',360],['2026-12-23',360]];

describe('e51a0471 · the split at the monthly maximum',()=>{
 it('120 hours with a maximum of 104 are 104 and 16, and the day that crosses is cut: the approved picture, line by line',()=>{
  const result=split(PICTURE);
  expect(totals(result)).toEqual(['120.00','104.00','16.00']);
  expect(result.days.slice(-4).map(day=>[day.date,...[day.worked,day.total,day.within,day.above].map(hours)])).toEqual([
   ['2026-12-18','4.00','102.00','4.00','0.00'],['2026-12-21','6.00','108.00','2.00','4.00'],['2026-12-22','6.00','114.00','0.00','6.00'],['2026-12-23','6.00','120.00','0.00','6.00']]);
 });
 it('exactly 104 hours are all within; one minute more is one minute above',()=>{
  const full=split([['2026-12-01',52*60],['2026-12-02',52*60]]);
  expect(totals(full)).toEqual(['104.00','104.00','0.00']);
  expect([...full.parts.values()].every(part=>part.above.n===BigInt(0))).toBe(true);
  const over=split([['2026-12-01',52*60],['2026-12-02',52*60],['2026-12-03',1]]);
  expect(over.above).toEqual(minutes(1));expect(over.within).toEqual(minutes(6240));
 });
 it('every line is cut into parts that add up to its minutes exactly, thirds of a minute included',()=>{
  const third=overtimeMinutes(BigInt(1000),BigInt(3));   // 333 1/3 minutes
  const result=splitOvertimeAtMonthlyLimit({maximum:overtimeLimitMinutes(500),earlier:NO_OVERTIME_MINUTES,entries:[{key:'a',date:'2026-12-01',minutes:third},{key:'b',date:'2026-12-02',minutes:third},{key:'c',date:'2026-12-02',minutes:third}]});
  expect(result.parts.get('b')).toEqual({within:overtimeMinutes(BigInt(500),BigInt(3)),above:overtimeMinutes(BigInt(500),BigInt(3))});
  for(const part of result.parts.values())expect(addOvertimeMinutes(part.within,part.above)).toEqual(third);
  expect(addOvertimeMinutes(result.within,result.above)).toEqual(minutes(1000));
  // The two lines of 2 December are one day of the record.
  expect(result.days).toHaveLength(2);expect(result.days[1].worked).toEqual(overtimeMinutes(BigInt(2000),BigInt(3)));
 });
 it('overtime of the same period in an earlier run counts first, and a maximum already used up leaves nothing within',()=>{
  const some=split([['2026-12-20',360],['2026-12-21',360]],{earlier:minutes(100*60)});
  expect(totals(some)).toEqual(['12.00','4.00','8.00']);
  expect(some.days.map(day=>hours(day.total)),'the running total starts from the earlier run').toEqual(['106.00','112.00']);
  expect(totals(split([['2026-12-20',360]],{earlier:minutes(130*60)}))).toEqual(['6.00','0.00','6.00']);
 });
 it('a maximum with hundredths of an hour is kept exactly: 104.33 hours are 6,259.8 minutes',()=>{
  expect(scheduleOvertimeLimitMinutes('104.33')).toBe(6259.8);expect(scheduleOvertimeLimitHours(6259.8)).toBe('104.33');
  const result=split([['2026-12-01',6300]],{maximum:overtimeLimitMinutes(6259.8)});
  expect(result.within).toEqual(overtimeMinutes(BigInt(62598),BigInt(10)));expect(addOvertimeMinutes(result.within,result.above)).toEqual(minutes(6300));
 });
 it('refuses entries that are not in date order instead of splitting the wrong day',()=>{expect(()=>split([['2026-12-02',60],['2026-12-01',60]])).toThrow('date order');});
 it('the same days, counted over 26 Nov to 25 Dec and over the calendar month, are split at different days',()=>{
  const days=Array.from({length:30},(_,index)=>[index<5?`2026-11-${26+index}`:`2026-12-${String(index-4).padStart(2,'0')}`,300] as const);
  const within=(window:{start:string;end:string})=>split(days.filter(([date])=>date>=window.start&&date<=window.end));
  const cutOff=cutOffWindowFor('overtime',null,{overtimeCutOffDay:26},'2026-12'),calendar=cutOffWindowFor('overtime',null,null,'2026-12');
  expect(cutOff).toEqual({start:'2026-11-26',end:'2026-12-25'});expect(calendar).toEqual({start:'2026-12-01',end:'2026-12-31'});
  // 5 hours a day. From 26 November the 21st day, 16 December, crosses 104; from 1 December it is 21 December.
  const crossing=(result:ReturnType<typeof split>)=>result.days.find(day=>day.above.n>BigInt(0))?.date;
  expect([crossing(within(cutOff)),totals(within(cutOff))]).toEqual(['2026-12-16',['150.00','104.00','46.00']]);
  expect([crossing(within(calendar)),totals(within(calendar))]).toEqual(['2026-12-21',['125.00','104.00','21.00']]);
 });
});

describe('e51a0471 · hours as a payslip prints them',()=>{
 it('the lines of one item add up to its total although each day has a third of an hour over',()=>{
  const third={numerator:'20',denominator:'1'},lines=['a','b','c'].map(line=>({line,item:'OT',minutes:third}));
  expect([...overtimeLineHours(lines).values()]).toEqual([0.33,0.34,0.33]);
  expect([...overtimeLineHours([...lines,{line:'d',item:'OTHER',minutes:third}]).values()]).toEqual([0.33,0.34,0.33,0.33]);
 });
 it('reads only a record of the shape it knows',()=>{
  const m=(value:number)=>({numerator:String(value),denominator:'1'});
  const limit={v:1,maximumMinutes:6240,excessItem:{id:ITEM,code:'OTX',name:'Fictional excess'},revisionId:'r',ruleId:'g',window:{from:'2026-11-26',to:'2026-12-25'},countedFrom:'2026-11-26',earlier:null,worked:m(7200),within:m(6240),above:m(960),
   withinItems:[],days:[],notCounted:[]} satisfies OvertimeMonthlyLimitEvidence;
  expect(payslipOvertimeMonthlyLimit({overtimePatternCash:{monthlyLimit:limit}})).toEqual(limit);
  for(const other of [null,undefined,{},{overtimePatternCash:{}},{overtimePatternCash:{monthlyLimit:{...limit,v:2}}},{overtimePatternCash:{monthlyLimit:{...limit,above:{numerator:'-1',denominator:'1'}}}}])expect(payslipOvertimeMonthlyLimit(other)).toBeNull();
  expect(overtimeMinutesOf({numerator:'1',denominator:'0'})).toBeNull();
 });
});

describe('e51a0471 · the Payroll Policy hour cap',()=>{
 const line=(id:string,cents:string,at:string):PayrollOvertimePatternLine=>({sourceId:'source-'+id,calculationId:'calc-'+id,sourceRevision:1,settlementId:'claim-'+id,employmentId:'employee',date:'2026-12-02',dayType:'workday',lineId:id,earningItemId:'earning',
  earningItemCode:'OT',earningItemName:'Configured OT',treatment:{epf:false,socso:true,pcb:true,hrdf:false},floorEvidence:{countryMinimumApplicable:false,minimumMinorUnits:'0',periodEnd:'2026-12-31'},amountMinorUnits:cents,
  payableMinutes:{unit:'minutes',numerator:at,denominator:'1'},evidence:{} as never} as PayrollOvertimePatternLine);
 const monthlyLimit={v:1} as unknown as OvertimeMonthlyLimitEvidence,legacy={workday:0,restDay:0,holiday:0,minutes:0};
 it('is not applied where the Schedule Group limits the overtime; its day types and its money cap still are',()=>{
  const p={config:{overtime:{maxHoursPerMonth:1}},legacy,lines:[line('a','20000','120')]};
  expect(composePayrollOvertime(p).capped).toBe(100);
  expect(composePayrollOvertime({...p,monthlyLimit}).capped).toBe(200);
  expect(composePayrollOvertime({...p,config:{overtime:{maxHoursPerMonth:1,maxAmount:150}},monthlyLimit}).capped).toBe(150);
  expect(composePayrollOvertime({...p,config:{overtime:{maxHoursPerMonth:1,eligibleDayTypes:['holiday']}},monthlyLimit}).capped).toBe(0);
 });
 it('without a limit the record has exactly the keys it always had',()=>{
  const evidence=composePayrollOvertime({config:null,legacy,lines:[line('a','20000','120')]}).evidence;
  expect(Object.keys(evidence)).not.toContain('monthlyLimit');
  const governed=composePayrollOvertime({config:null,legacy,lines:[line('a','20000','120')],monthlyLimit}).evidence;
  expect(Object.keys(governed)).toEqual([...Object.keys(evidence),'monthlyLimit']);
  expect({...governed,monthlyLimit:undefined}).toEqual({...evidence,monthlyLimit:undefined});
 });
});

describe('e51a0471 · the setting as posted and as saved',()=>{
 const form=(over:Record<string,string>)=>{const data=new FormData();for(const [key,value] of Object.entries({otSettingEditor:'1',otApproval:'auto',otAutoMethod:'actual',...over}))data.set(key,value);return data;};
 const parsed=(over:Record<string,string>)=>parseScheduleOvertimeSetting(form(over)).monthlyLimit;
 it('off: no key at all, even with stale hours and a stale item in the post',()=>{
  expect('monthlyLimit' in parseScheduleOvertimeSetting(form({}))).toBe(false);
  expect('monthlyLimit' in parseScheduleOvertimeSetting(form({otMonthlyLimitHours:'104',otExcessPayItem:ITEM}))).toBe(false);
  const policy=scheduleOvertimeSettingPolicy(defaultScheduleOvertimeSetting('auto'),{previous:null,lateGraceMinutes:0,earlyGraceMinutes:0});
  expect('monthlyLimit' in policy.overtime).toBe(false);expect(JSON.stringify(policy)).not.toContain('monthlyLimit');
 });
 it('on: the hours in minutes and the item, and back to the form as typed',()=>{
  expect(parsed({otMonthlyLimit:'on',otMonthlyLimitHours:'104',otExcessPayItem:ITEM.toUpperCase()})).toEqual({maximumMinutes:6240,excessPayItemId:ITEM});
  const setting=parseScheduleOvertimeSetting(form({otMonthlyLimit:'on',otMonthlyLimitHours:'104.5',otExcessPayItem:ITEM}));
  const policy=scheduleOvertimeSettingPolicy(setting,{previous:null,lateGraceMinutes:0,earlyGraceMinutes:0});
  expect(policy.overtime.monthlyLimit).toEqual({maximumMinutes:6270,excessPayItemId:ITEM});
  expect(scheduleOvertimeSettingFromPolicy(policy)).toEqual(setting);
 });
 it('a limit of the saved setting is dropped by a save without one: it is never carried forward',()=>{
  const previous=scheduleOvertimeSettingPolicy({...defaultScheduleOvertimeSetting('auto'),monthlyLimit:{maximumMinutes:6240,excessPayItemId:ITEM}},{previous:null,lateGraceMinutes:0,earlyGraceMinutes:0});
  expect('monthlyLimit' in scheduleOvertimeSettingPolicy(defaultScheduleOvertimeSetting('auto'),{previous,lateGraceMinutes:0,earlyGraceMinutes:0}).overtime).toBe(false);
 });
 it.each(['','0','0.00','-5','744.01','1000','104.125','1e2','abc'])('refuses %s hours',value=>{expect(()=>parsed({otMonthlyLimit:'on',otMonthlyLimitHours:value,otExcessPayItem:ITEM})).toThrow('maximum overtime hours');});
 it('accepts the smallest and the largest figure',()=>{
  expect(parsed({otMonthlyLimit:'on',otMonthlyLimitHours:'0.01',otExcessPayItem:ITEM})?.maximumMinutes).toBe(0.6);
  expect(parsed({otMonthlyLimit:'on',otMonthlyLimitHours:'744',otExcessPayItem:ITEM})?.maximumMinutes).toBe(44_640);
 });
 it.each(['','not-an-id',ITEM+'0'])('refuses the save without a pay item (%s)',item=>{expect(()=>parsed({otMonthlyLimit:'on',otMonthlyLimitHours:'104',otExcessPayItem:item})).toThrow('Choose the pay item');});
 it('the stored policy accepts only a whole rule: both fields, a figure in tenths of a minute within the range, nothing else',()=>{
  const policy=scheduleOvertimeSettingPolicy(defaultScheduleOvertimeSetting('auto'),{previous:null,lateGraceMinutes:0,earlyGraceMinutes:0});
  const saved=(monthlyLimit:unknown)=>validateAttendanceGroupPolicyV2({...policy,overtime:{...policy.overtime,monthlyLimit}},4320).overtime.monthlyLimit;
  expect(saved({maximumMinutes:6259.8,excessPayItemId:ITEM})).toEqual({maximumMinutes:6259.8,excessPayItemId:ITEM});
  for(const wrong of [null,{},{maximumMinutes:6240},{excessPayItemId:ITEM},{maximumMinutes:0,excessPayItemId:ITEM},{maximumMinutes:-1,excessPayItemId:ITEM},{maximumMinutes:44_641,excessPayItemId:ITEM},{maximumMinutes:6240.05,excessPayItemId:ITEM},
   {maximumMinutes:'6240',excessPayItemId:ITEM},{maximumMinutes:6240,excessPayItemId:'x'},{maximumMinutes:6240,excessPayItemId:ITEM,extra:1}])expect(()=>saved(wrong),JSON.stringify(wrong)).toThrow();
 });
});

describe('e51a0471 · what a refusal says',()=>{
 const REFUSALS:OvertimeLimitRefusal[]=[{reason:'item',item:'OTX · Fictional excess'},{reason:'dayLength',item:'OTX · Fictional excess'},{reason:'floor',item:'OTX · Fictional excess',date:'2026-12-21',employee:'Fictional Worker (E1)'},
  {reason:'changed',n:2,names:'Fictional One, Fictional Two'}];
 it('names the pay item, the employee and the day, in English and in each of the six languages',()=>{
  expect(REFUSALS.map(overtimeLimitRefusalMessage)[2]).toBe('The overtime of Fictional Worker (E1) on 21-Dec-2026 is below the legal minimum: part of it is above the monthly limit and OTX · Fictional excess pays too little for it. Review the rate of that pay item, then try again.');
  for(const [locale,messages] of Object.entries(catalogues)){
   const errors:unknown[]=[],say=createTranslator({locale,messages:messages as typeof en,namespace:'payroll.overtimeLimit.refusal',onError:error=>errors.push(error)});
   for(const refusal of REFUSALS){
    const text=overtimeLimitRefusalText(refusal,say as never);
    expect(text,locale+' '+refusal.reason).toContain(refusal.reason==='changed'?refusal.names:refusal.item);
    if(refusal.reason==='floor')for(const part of [refusal.employee,'21-Dec-2026'])expect(text,locale).toContain(part);
    if(locale==='en'&&refusal.reason!=='changed')expect(text).toBe(overtimeLimitRefusalMessage(refusal));
   }
   expect(errors,locale).toEqual([]);
  }
 });
 it('is recognised by its shape only',()=>{
  for(const refusal of REFUSALS)expect(isOvertimeLimitRefusal(JSON.parse(JSON.stringify(refusal)))).toBe(true);
  for(const other of [null,{},{reason:'item'},{reason:'floor',item:'x',date:'soon',employee:'y'},{reason:'other',item:'x'},{reason:'changed',names:'x'}])expect(isOvertimeLimitRefusal(other)).toBe(false);
 });
});
