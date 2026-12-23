/** Board 94b2edd0 — the check's stored shapes, without a database (lib/overtime-rules-comparison.ts, packs/attendance/
 * overtime-comparison.ts): what a Schedule Group needs from its Overtime Patterns, how compared days become an employee's
 * month, and that the job kind is registered once. The recalculation itself is proven on real clocks and closed months in
 * overtime-rules-switch-94b2edd0-check-db.test.ts. */
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {overtimeRulesGroupReady,overtimeRulesMonth,overtimeRulesPlanGroups,OVERTIME_DAY_UNAVAILABLE,OVERTIME_RULES_COMPARISON_JOB,type OvertimeComparedDay} from '../lib/overtime-rules-comparison';
import {ATTENDANCE_POLICY_DAY_CLASSES,type AttendanceGroupPolicy} from '../lib/attendance-group-policy';
import type {OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import {BULK_JOB_HANDLERS} from '../core/bulk-job-handlers';
import {BULK_JOB_LANES} from '../core/bulk-job-lanes';
import {BULK_JOB_NOTICES} from '../lib/bulk-job';
import en from '../messages/en.json';

const RULES:OvertimePatternCalculationRules={beforeShift:false,afterShift:true,splitAtMidnight:false,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'none',step:null}};
const UP:OvertimePatternCalculationRules={...RULES,rounding:{mode:'up',step:30}};
function group(name:string,rules:OvertimePatternCalculationRules,patterns:Partial<Record<string,string>>,enabled=true){
 const policy:AttendanceGroupPolicy={version:1,clock:{pairing:'auto',minimumIntervalMinutes:0,lateGraceMinutes:0,earlyGraceMinutes:0,skipLatenessIfIncomplete:false},
  overtime:{enabled,...rules,allowBackdatedWithoutClock:false,approval:'auto',autoMethod:'actual',
   days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:0,maximumMinutes:null,patternVersionId:patterns[key]??null}])) as AttendanceGroupPolicy['overtime']['days']}};
 return {ruleId:'rule-'+name,name,revisionId:'revision-'+name,policy};
}
const named=(versionId:string,patternId:string)=>({versionId,patternId,name:'Fictional '+patternId});
const live=(versionId:string,patternId:string,rules:OvertimePatternCalculationRules|null)=>({versionId,patternId,name:'Fictional '+patternId,rules});

describe('94b2edd0 · what each Schedule Group needs',()=>{
 it('compares each pattern a group on Auto uses with the group\'s own rules',()=>{
  const plan=overtimeRulesPlanGroups({groups:[group('office',UP,{normal:'work-1',off:'work-1',rest:'rest-1',publicHoliday:'gone-1'}),group('manual',UP,{normal:'work-1'},false)],
   named:[named('work-1','work'),named('rest-1','rest'),named('gone-1','gone')],
   // The workday pattern has moved on to version 2, which already carries the rules; the rest day one says something else.
   live:[live('work-2','work',UP),live('rest-1','rest',RULES)]});
  expect(plan).toEqual([{ruleId:'rule-office',name:'office',revisionId:'revision-office',rules:UP,patterns:[
   {patternId:'work',versionId:'work-2',name:'Fictional work',dayClasses:['normal','off'],state:'same',copy:false},
   {patternId:'rest',versionId:'rest-1',name:'Fictional rest',dayClasses:['rest'],state:'different',copy:false},
   {patternId:'gone',versionId:'gone-1',name:'Fictional gone',dayClasses:['publicHoliday'],state:'missing',copy:false}]}]);
 });
 it('proposes a copy when one pattern serves two rule sets; the set the pattern already holds keeps it',()=>{
  const groups=[group('first',RULES,{normal:'work-1'}),group('second',UP,{normal:'work-1'}),group('third',UP,{normal:'work-1'})];
  const copies=(rules:OvertimePatternCalculationRules|null)=>overtimeRulesPlanGroups({groups,named:[named('work-1','work')],live:[live('work-1','work',rules)]}).map(row=>[row.name,row.patterns[0].state,row.patterns[0].copy]);
  expect(copies(null)).toEqual([['first','missing',false],['second','missing',true],['third','missing',true]]);
  expect(copies(UP)).toEqual([['first','different',true],['second','same',false],['third','same',false]]);
 });
 it('an exception switch without the offset is not a difference',()=>{
  const plan=overtimeRulesPlanGroups({groups:[group('office',RULES,{normal:'work-1'})],named:[named('work-1','work')],live:[live('work-1','work',{...RULES,showLatenessExceptionAfterOffset:true})]});
  expect(plan[0].patterns[0].state).toBe('same');
 });
 it('a group is ready only when every pattern it uses is active with Calculation Rules',()=>{
  const ready=(patterns:Partial<Record<string,string>>)=>overtimeRulesGroupReady(overtimeRulesPlanGroups({groups:[group('office',UP,patterns)],
   named:[named('work-1','work'),named('rest-1','rest'),named('gone-1','gone')],live:[live('work-1','work',UP),live('rest-1','rest',RULES)]})[0]);
  expect(ready({normal:'work-1'})).toBe(true);
  // Other rules are HR's decision, not a missing pattern.
  expect(ready({normal:'work-1',rest:'rest-1'})).toBe(true);
  expect(ready({normal:'work-1',publicHoliday:'gone-1'})).toBe(false);
  expect(ready({}),'on Auto without any pattern').toBe(false);
 });
});

describe('94b2edd0 · an employee\'s month',()=>{
 const same:OvertimeComparedDay={date:'2029-10-01',groupId:'rule-office',paidMinutes:60,proposedMinutes:60,paidMinorUnits:1800,proposedMinorUnits:1800,amount:'same'};
 it('adds the days up and keeps only the ones that differ',()=>{
  const less:OvertimeComparedDay={date:'2029-10-02',groupId:'rule-office',paidMinutes:45,proposedMinutes:30,paidMinorUnits:1350,proposedMinorUnits:900,amount:'different'};
  expect(overtimeRulesMonth([same,less])).toEqual({paidMinutes:105,proposedMinutes:90,daysCompared:2,daysDiffering:1,daysUnavailable:0,amountState:'different',paidMinorUnits:3150,proposedMinorUnits:2700,
   days:[{date:'2029-10-02',paidMinutes:45,proposedMinutes:30,amount:'different'}],notCompared:{},groupDays:{'rule-office':2},quantities:[]});
  expect(overtimeRulesMonth([same])).toMatchObject({daysDiffering:0,amountState:'same',days:[]});
 });
 it('differences that cancel out in the month, or in the total alone, are still differences',()=>{
  const up:OvertimeComparedDay={...same,date:'2029-10-03',proposedMinutes:75,proposedMinorUnits:2250,amount:'different'},down:OvertimeComparedDay={...same,date:'2029-10-04',proposedMinutes:45,proposedMinorUnits:1350,amount:'different'};
  const otherItem:OvertimeComparedDay={...same,date:'2029-10-05',amount:'different'};
  expect(overtimeRulesMonth([up,down])).toMatchObject({paidMinutes:120,proposedMinutes:120,daysDiffering:2,amountState:'different',paidMinorUnits:3600,proposedMinorUnits:3600});
  expect(overtimeRulesMonth([otherItem])).toMatchObject({daysDiffering:1,amountState:'different'});
 });
 it('a paid day that could not be worked out is a difference with its reason, is not a compared day, and leaves the month without an amount',()=>{
  const lost:OvertimeComparedDay={...same,date:'2029-10-06',proposedMinutes:null,proposedMinorUnits:null,amount:'unavailable',reason:'noPattern'};
  expect(overtimeRulesMonth([same,lost])).toMatchObject({paidMinutes:120,proposedMinutes:60,daysCompared:1,daysDiffering:1,daysUnavailable:1,amountState:'unavailable',proposedMinorUnits:null,
   days:[{date:'2029-10-06',proposedMinutes:null,reason:'noPattern'}],notCompared:{noPattern:1},groupDays:{'rule-office':1}});
  // Paid an amount nobody knows: still paid.
  expect(overtimeRulesMonth([{...lost,paidMinutes:0,paidMinorUnits:null}])).toMatchObject({daysCompared:0,daysDiffering:1,notCompared:{noPattern:1},groupDays:{}});
 });
 it('days nobody was paid for and nobody compared are counted with their reason, never as "no difference"; they need no decision',()=>{
  const left=(date:string,reason:'manualThen'|'noSetting'|'notRecalculated'):OvertimeComparedDay=>({date,groupId:null,paidMinutes:0,proposedMinutes:null,paidMinorUnits:0,proposedMinorUnits:null,amount:'unavailable',reason});
  expect(overtimeRulesMonth([left('2029-10-06','manualThen'),left('2029-10-07','manualThen'),left('2029-10-08','notRecalculated'),same])).toEqual({paidMinutes:60,proposedMinutes:60,daysCompared:1,
   daysDiffering:0,daysUnavailable:0,amountState:'same',paidMinorUnits:1800,proposedMinorUnits:1800,days:[],notCompared:{manualThen:2,notRecalculated:1},groupDays:{'rule-office':1},quantities:[]});
  expect(overtimeRulesMonth([left('2029-10-06','noSetting')])).toMatchObject({daysCompared:0,daysDiffering:0,notCompared:{noSetting:1},groupDays:{}});
 });
 it('a quantity that Payroll prices leaves the month without an amount and is added up on its own',()=>{
  const hours=(date:string,paid:number,proposed:number):OvertimeComparedDay=>({date,groupId:'rule-office',paidMinutes:paid*60,proposedMinutes:proposed*60,paidMinorUnits:null,proposedMinorUnits:null,
   amount:paid===proposed?'same':'different',quantities:[{componentId:'item-hours',unit:'hours',paid,proposed}]});
  expect(overtimeRulesMonth([hours('2029-10-01',2,1.5),hours('2029-10-02',0.1,0.1),hours('2029-10-03',0.2,0.2),same])).toMatchObject({paidMinutes:198,proposedMinutes:168,daysCompared:4,daysDiffering:1,
   amountState:'different',paidMinorUnits:null,proposedMinorUnits:null,quantities:[{componentId:'item-hours',unit:'hours',paid:2.3,proposed:1.8}]});
 });
 it('a day that was recorded without an amount leaves the paid quantity unknown for the month; without a proposed amount there is no quantity',()=>{
  const day=(date:string,paid:number|null,proposed:number):OvertimeComparedDay=>({date,groupId:'rule-office',paidMinutes:120,proposedMinutes:proposed*60,paidMinorUnits:null,proposedMinorUnits:null,
   amount:paid===null?'unavailable':'different',...(paid===null?{reason:'notPriced' as const}:{}),quantities:[{componentId:'item-hours',unit:'hours',paid,proposed}]});
  // 1.5 and 1 hour with the pattern's rules; what was paid is known for the second day only.
  const month=overtimeRulesMonth([day('2029-10-01',null,1.5),day('2029-10-02',2,1),same]);
  expect(month).toMatchObject({daysCompared:3,daysDiffering:2,amountState:'unavailable',quantities:[{componentId:'item-hours',unit:'hours',paid:null,proposed:2.5}]});
  // A day whose rules pay nothing has a known amount of 0, and no quantity of its own.
  const none:OvertimeComparedDay={...same,date:'2029-10-03',proposedMinutes:0,proposedMinorUnits:0,paidMinorUnits:null,amount:'unavailable',reason:'notPriced'};
  expect(overtimeRulesMonth([none,day('2029-10-02',2,1)]).quantities).toEqual([{componentId:'item-hours',unit:'hours',paid:null,proposed:1}]);
  // One day that nobody can work out: a total without it would be too small.
  const lost:OvertimeComparedDay={...same,date:'2029-10-04',proposedMinutes:null,proposedMinorUnits:null,amount:'unavailable',reason:'noPattern'};
  expect(overtimeRulesMonth([day('2029-10-01',null,1.5),lost]).quantities).toEqual([]);
 });
});

describe('94b2edd0 · one owner each',()=>{
 it('the job kind is registered once, in the default lane, with a notice; every reason has words',()=>{
  expect(BULK_JOB_HANDLERS.filter(handler=>handler.kind===OVERTIME_RULES_COMPARISON_JOB)).toHaveLength(1);
  expect(BULK_JOB_LANES.default).toContain(OVERTIME_RULES_COMPARISON_JOB);
  expect(BULK_JOB_NOTICES[OVERTIME_RULES_COMPARISON_JOB]).toEqual({messages:'overtimeRulesComparison',linkPath:'/admin/attendance/schedule'});
  expect(Object.keys(en.overtimeRulesSwitch.unavailable).sort()).toEqual([...OVERTIME_DAY_UNAVAILABLE].sort());
 });
 it('every entry point asks the one permission function, which alone names the administrator rule',()=>{
  const owner=readFileSync(new URL('../core/overtime-rules-switch.ts',import.meta.url),'utf8'),job=readFileSync(new URL('../core/overtime-rules-comparison-job.ts',import.meta.url),'utf8');
  const entries=['startOvertimeRulesComparison','overtimeRulesSwitchView','acceptOvertimeRulesDifferences','acceptOvertimeRulesGroups','switchOvertimeRules'];
  for(const name of entries){
   const start=owner.indexOf('export function '+name+'(');expect(start,name).toBeGreaterThan(0);
   const end=owner.indexOf('\n}\n',start);expect(owner.slice(start,end),name).toContain('overtimeRulesAdministratorTx(tx,ctx,');
  }
  expect(job.match(/overtimeRulesAdministratorTx\(tx,ctx,input\.companyId\)/g)).toHaveLength(2);
  expect(owner.match(/scheduleGroupAdministratorSql\(\)/g),'used by the one permission function only').toHaveLength(1);
  // The comparison itself is reusable: it knows nothing of the switch-over.
  const comparison=readFileSync(new URL('../packs/attendance/overtime-comparison.ts',import.meta.url),'utf8');
  expect(comparison).not.toMatch(/from '[^']*overtime-rules-switch'|overtimeRulesSwitch|proposedOvertimeInputTx/);
 });
});
