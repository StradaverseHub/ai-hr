/** Board 94b2edd0 — what the switch-over check proves, and what it must not claim (the independent review's findings), on real clocks,
 * closed pay months, the real background worker and the database guard of migration 10440.
 *
 *  - A group on Auto whose pattern is missing or has no Calculation Rules cannot be switched. One whose pattern has other rules
 *    and that had no compared day waits for a reason; who, when and why is kept. A row written straight into
 *    overtime_rules_switch, past the service, meets the same two refusals.
 *  - Overtime that Payroll prices from a quantity has no amount here, never 0 and never "the same". A Schedule Group that holds its own
 *    rules recorded it without an amount (ADR 0123), so what was paid is not known; with the pattern's rules it has a quantity (owner,
 *    22 December 2026), which is shown. It waits for a reason even when the minutes are equal.
 *  - A day that was not compared is counted with its reason, and is not "no difference". When something was paid for it, it
 *    waits for a reason like any difference.
 *  - A pay month is a closed regular run that was made here: not a bonus run, not an imported one. Its days are the days
 *    Payroll paid overtime for in it, by the overtime cut-off.
 *  - Preparing the check reads the attendance of the company's own employees only; past the limit of Eligibility entries the
 *    person gets a message.
 * The fixture pays 30 sen a minute. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/admin/attendance/schedule'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {client,withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {acceptOvertimeRulesGroupsAction,startOvertimeRulesCheckAction} from '../app/admin/attendance/schedule/overtime-switch-actions';
import {overtimeSwitchView} from '../app/admin/attendance/schedule/overtime-setting-props';
import {overtimeRulesClosedDaysTx} from '../core/overtime-rules-comparison-job';
import {overtimeRulesMonth} from '../lib/overtime-rules-comparison';
import {OvertimeOwnerError} from '../packs/attendance/overtime-patterns';
import {OvertimeRulesSwitchRefused,acceptOvertimeRulesDifferences,acceptOvertimeRulesGroups,compareOvertimeDaysTx,overtimeRulesSwitchView,startOvertimeRulesComparison,switchOvertimeRules} from '../packs/attendance/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {PLAIN_RULES,assignPattern,clock,closeMonth,finishJob,hourlyEarning,insertRevision,insertSwitch,moveTo,overtimeEarning,rulesPattern,rulesWorker,scheduleGroup,versionOne,
 type FixtureOvertime,type FixtureScope} from './helpers/overtime-rules-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope,otherCompany:string,otherAdmin:SessionContext;
const hrDay=createPinnedHrDay(),day=hrDay.day,CHECKED=130,SWITCH=140;
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');
 ctx={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};f={b,ctx,day};
 otherCompany=(await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional Other Sdn Bhd'}).returning({id:s.company.id}))[0].id;
 const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'user_'+randomUUID(),personId:null}).returning({id:s.appUser.id});
 await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:otherCompany,role:'hr_admin'});
 otherAdmin={...adminCtx(b),userId:user.id,grants:[{role:'hr_admin',companyId:otherCompany}]};
 state.session=undefined;
});
const refusal=async(work:Promise<unknown>)=>{try{await work;}catch(error){return error instanceof OvertimeRulesSwitchRefused?error.code:'other: '+(error as Error).message;}return 'not refused';};
const databaseRefuses=(work:Promise<unknown>,message:RegExp)=>expect(work).rejects.toSatisfy((error:unknown)=>{for(let at:unknown=error;at instanceof Error;at=at.cause)if(message.test(at.message))return true;return false;});
const month=(offset:number)=>day(offset).slice(0,7);
/** One group on Auto from day 1, its pattern, and one worker who may never have clocked. */
async function company(p:{own?:FixtureOvertime;rules:Parameters<typeof rulesPattern>[1]['rules'];hours?:boolean;assign?:boolean;policy?:boolean;assignFrom?:number}){
 const earningId=p.hours?await hourlyEarning(f):await overtimeEarning(f),ruleId=await scheduleGroup(f,'Fictional office hours');
 const versionId=await rulesPattern(f,{earningId,name:'Fictional office pattern',rules:p.rules,hours:p.hours});
 if(p.policy!==false)await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionOne(versionId,p.own)});
 const employmentId=await rulesWorker(f,ruleId,'Fictional office worker');
 if(p.assign!==false)await assignPattern(f,versionId,[employmentId],{from:day(p.assignFrom??1)});
 return {earningId,ruleId,versionId,employmentId};
}
/** On time in, out at `until`: with nothing before the shift, the minutes after 18:00 are the overtime. */
async function work(employmentId:string,offset:number,until:string){await clock(f,employmentId,day(offset),'in','09:00:00');await clock(f,employmentId,day(offset),'out',until);}
async function check(as:SessionContext=ctx){
 const {jobId}=await startOvertimeRulesComparison(as,{companyId:b.companyId,effectiveFrom:day(SWITCH)});
 const job=await finishJob(jobId);expect(job,job.error??'').toMatchObject({state:'completed',error:null});
 return report(as);
}
async function report(as:SessionContext=ctx){const view=await overtimeRulesSwitchView(as,b.companyId);if(!view.report)throw Error('Expected a finished check');return view.report;}
const switchOver=(comparisonId:string)=>switchOvertimeRules(ctx,{companyId:b.companyId,comparisonId});
const pastTheService=(comparisonId:string)=>insertSwitch(f,{comparisonId,effectiveFrom:day(SWITCH)});
const switched=()=>owner.db.$count(s.overtimeRulesSwitch);

describe('94b2edd0 · a check that compared nothing proves nothing',()=>{
 it.each([['has no Calculation Rules',{rules:null}],['applies to nobody on the start date',{rules:PLAIN_RULES,assign:false}]] as const)('an automatic group whose pattern %s blocks the switch, in the service and in the database',async(_name,setup)=>{
  const {ruleId}=await company(setup);moveTo(f,CHECKED);
  const found=await check();
  expect(found).toMatchObject({current:true,months:[],listed:0,employees:0,days:0,differing:0,open:0,groups:[{ruleId,state:'missing',accepted:null}]});
  expect(await refusal(switchOver(found.id))).toBe('patternsMissing');
  await databaseRefuses(pastTheService(found.id),/Every automatic Schedule Group needs an active Overtime Pattern with Calculation Rules/);
  // There is nothing a reason could settle: the pattern has to be made ready first.
  expect(await refusal(acceptOvertimeRulesGroups(ctx,{companyId:b.companyId,comparisonId:found.id,ruleIds:[ruleId],reason:'Fictional reason'}))).toBe('groupChoice');
  expect(await switched()).toBe(0);
 },180_000);
 it('other rules with no compared day wait for a reason; only the company\'s own administrator gives it, and it is kept',async()=>{
  const {ruleId}=await company({own:{rounding:{mode:'up',step:30}},rules:{...PLAIN_RULES,rounding:{mode:'down',step:30}}});moveTo(f,CHECKED);
  const found=await check();
  expect(found).toMatchObject({days:0,open:0,groups:[{ruleId,state:'unproved',accepted:null,patterns:[{state:'different'}]}]});
  const waiting=async()=>{
   expect(await refusal(switchOver(found.id))).toBe('groupReason');
   await databaseRefuses(pastTheService(found.id),/A Schedule Group with other rules and no compared day must be accepted with a reason/);
  };
  await waiting();
  const accept=(over:{as?:SessionContext;companyId?:string;ruleIds?:string[];reason?:string}={})=>refusal(acceptOvertimeRulesGroups(over.as??ctx,{companyId:over.companyId??b.companyId,comparisonId:found.id,
   ruleIds:over.ruleIds??[ruleId],reason:over.reason??'Fictional forged reason'}));
  expect(await accept({reason:'  '})).toBe('reason');expect(await accept({reason:'x'.repeat(501)})).toBe('reason');
  expect(await accept({ruleIds:[]})).toBe('groupChoice');expect(await accept({ruleIds:[ruleId,randomUUID()]})).toBe('groupChoice');expect(await accept({ruleIds:['not-a-group']})).toBe('groupChoice');
  expect(await accept({as:otherAdmin})).toBe('outside');expect(await accept({as:otherAdmin,companyId:otherCompany})).toBe('notFinished');
  // The same, posted to the action by the other company's administrator, by an employee, and by nobody.
  state.session=otherAdmin;
  expect(await acceptOvertimeRulesGroupsAction(b.companyId,found.id,[ruleId],'Fictional forged reason')).toEqual({ok:false,code:'outside',error:''});
  for(const session of [{...ctx,userId:otherAdmin.userId,roles:['employee'],grants:[{role:'employee',companyId:null}]},null]){
   state.session=session;await expect(acceptOvertimeRulesGroupsAction(b.companyId,found.id,[ruleId],'Fictional forged reason')).rejects.toThrow();
  }
  expect(await owner.db.$count(s.overtimeRulesComparisonGroupAcceptance)).toBe(0);
  await waiting();

  state.session=ctx;
  expect(await acceptOvertimeRulesGroupsAction(b.companyId,found.id,[ruleId],' Fictional new rounding agreed ')).toEqual({ok:true});
  expect(await acceptOvertimeRulesGroups(ctx,{companyId:b.companyId,comparisonId:found.id,ruleIds:[ruleId],reason:'Fictional second reason'}),'the first reason stays').toEqual({accepted:0});
  expect((await report()).groups).toMatchObject([{ruleId,state:'unproved',accepted:'Fictional new rounding agreed'}]);
  const kept=await owner.db.select().from(s.overtimeRulesComparisonGroupAcceptance);
  expect(kept).toEqual([expect.objectContaining({comparisonId:found.id,ruleId,companyId:b.companyId,reason:'Fictional new rounding agreed',acceptedByUserId:ctx.userId,acceptedAt:expect.any(Date)})]);
  const events=await owner.db.select().from(s.domainEvent).where(and(eq(s.domainEvent.tenantId,b.tenantId),eq(s.domainEvent.eventType,'overtime-rules.groups-accepted')));
  expect(events.map(row=>row.payload)).toEqual([{companyId:b.companyId,groups:[ruleId],reason:'Fictional new rounding agreed'}]);
  expect(await switchOver(found.id)).toEqual({effectiveFrom:day(SWITCH),groups:1});
 },240_000);
});

describe('94b2edd0 · overtime that Payroll prices from a quantity',()=>{
 const RANGE_RULES:Parameters<typeof rulesPattern>[1]['rules']={...PLAIN_RULES,rounding:{mode:'down',step:30}};
 it('was recorded without an amount and has a quantity with the pattern\'s rules: never 0, never "the same total", and it waits for a reason',async()=>{
  const {ruleId,versionId,employmentId}=await company({own:{rounding:{mode:'up',step:30}},rules:RANGE_RULES,hours:true});
  const level=await rulesWorker(f,ruleId,'Fictional level worker');await assignPattern(f,versionId,[level]);
  // 105 minutes: 120 with the group's rounding, 90 with the pattern's. 60 minutes are 60 either way.
  await work(employmentId,2,'19:45:00');await work(level,2,'19:00:00');
  // ADR 0123 (948d1662): the money owner refuses a pattern of ranges while the group holds its own rules. The minutes are recorded, no line is.
  const kept=await owner.db.select().from(s.attendanceOvertimeCalculation);
  expect(kept.filter(row=>row.durationOutcome==='ready').map(row=>[row.payableNumerator,row.outcome,row.transferable]).sort()).toEqual([['120','refused',false],['60','refused',false]]);
  expect(await owner.db.$count(s.attendanceOvertimeLine)).toBe(0);
  await closeMonth(f,month(2),[employmentId,level]);moveTo(f,CHECKED);
  const found=await check(),row=(id:string)=>found.rows.find(at=>at.employmentId===id);
  expect(found).toMatchObject({days:2,employees:2,differing:2,open:2,groups:[{state:'ready'}]});
  // The pattern's one range does not round, so its general rounding does, down to 30: 90 minutes are 1.5 hours, 60 are 1 hour.
  for(const [id,paidMinutes,proposedMinutes,proposed] of [[employmentId,120,90,1.5],[level,60,60,1]] as const)
   expect(row(id)).toMatchObject({paidMinutes,proposedMinutes,differs:true,amount:'unavailable',paidMinorUnits:null,proposedMinorUnits:null,
    quantities:[{name:'Fictional overtime by the hour',unit:'hours',paid:null,proposed}],daysCompared:1,
    days:[{date:day(2),paidMinutes,proposedMinutes,amount:'unavailable',reason:'notPriced'}]});
  expect(await owner.db.$count(s.overtimeRulesComparisonAmount),'no amount is stored for either').toBe(0);
  expect(await refusal(switchOver(found.id))).toBe('differences');
  expect(await acceptOvertimeRulesDifferences(ctx,{companyId:b.companyId,comparisonId:found.id,employmentIds:[employmentId],reason:'Fictional checked by hand'})).toEqual({accepted:1});
  expect(await refusal(switchOver(found.id)),'equal minutes without an amount wait as well').toBe('differences');
 },240_000);
 it('hours that Payroll did price, from before the setting, are not an amount of 0',async()=>{
  const {ruleId,versionId,employmentId}=await company({rules:RANGE_RULES,hours:true,policy:false});
  await work(employmentId,5,'19:00:00');
  const lines=await owner.db.select().from(s.attendanceOvertimeLine);
  expect(lines.map(line=>[line.amountMinorUnits,line.quantityUnit]),'the pattern was used on its own that day').toEqual([['0','hours']]);
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(40),policy:versionOne(versionId)});
  await closeMonth(f,month(5),[employmentId]);moveTo(f,CHECKED);
  const found=await check();
  // One employee is listed and waits for a reason; none has a compared day.
  expect(found).toMatchObject({days:0,employees:0,listed:1,differing:1,open:1,notCompared:{noSetting:1}});
  expect(found.rows).toEqual([expect.objectContaining({employmentId,daysCompared:0,amount:'unavailable',paidMinorUnits:null,proposedMinorUnits:null,quantities:[],
   days:[expect.objectContaining({date:day(5),proposedMinutes:null,amount:'unavailable',reason:'noSetting'})]})]);
  expect(found.rows[0].paidMinutes).toBeGreaterThan(0);
  expect(await owner.db.$count(s.overtimeRulesComparisonAmount)).toBe(0);
  expect(await refusal(switchOver(found.id))).toBe('differences');
 },240_000);
});

describe('94b2edd0 · days that were not compared',()=>{
 it('days from before the setting and from the Manual time are counted with their reason; the one that was paid waits for a reason',async()=>{
  const {ruleId,versionId,employmentId}=await company({rules:PLAIN_RULES,policy:false,assignFrom:40});
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(10),policy:versionOne(null,{enabled:false,approval:'manual'})});
  await insertRevision(f,{ruleId,ordinal:2,effectiveFrom:day(40),policy:versionOne(versionId)});
  for(const offset of [5,20,45])await work(employmentId,offset,'19:15:00');
  // What the older calculation left on the first day, and Payroll paid from.
  await owner.client.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   const rows=await tx`update attendance set ot_minutes=75 where employment_id=${employmentId}::uuid and attendance_date=${day(5)}::date returning id`;expect(rows).toHaveLength(1);
  });
  for(const period of [...new Set([5,20,45].map(month))])await closeMonth(f,period,[employmentId]);
  moveTo(f,CHECKED);
  const found=await check();
  expect(found).toMatchObject({days:1,employees:1,listed:1,differing:1,open:1,notCompared:{noSetting:1,manualThen:1},groups:[{state:'ready'}]});
  expect(found.rows).toEqual([expect.objectContaining({employmentId,daysCompared:1,notCompared:{noSetting:1,manualThen:1},daysUnavailable:1,paidMinutes:150,proposedMinutes:75,amount:'unavailable',paidMinorUnits:null,
   days:[{date:day(5),paidMinutes:75,proposedMinutes:null,amount:'unavailable',reason:'noSetting'}]})]);
  expect(await refusal(switchOver(found.id))).toBe('differences');
  expect(await acceptOvertimeRulesDifferences(ctx,{companyId:b.companyId,comparisonId:found.id,employmentIds:[employmentId],reason:'Fictional checked by hand'})).toEqual({accepted:1});
  expect(await switchOver(found.id)).toEqual({effectiveFrom:day(SWITCH),groups:1});
 },240_000);
 it('a day neither side can work out is not a compared day, and not "no difference"',async()=>{
  const {employmentId}=await company({rules:PLAIN_RULES});
  const {days}=await withTenant(ctx,tx=>compareOvertimeDaysTx(tx,ctx,{employmentId,dates:[day(3)]},async()=>{throw new OvertimeOwnerError('unavailable','Fictional missing record');}));
  expect(days).toEqual([{date:day(3),groupId:null,paidMinutes:0,paidMinorUnits:0,proposedMinutes:null,proposedMinorUnits:null,amount:'unavailable',reason:'notRecalculated'}]);
  expect(overtimeRulesMonth(days)).toMatchObject({daysCompared:0,daysDiffering:0,notCompared:{notRecalculated:1},groupDays:{}});
  // A failure of the system is not a day's answer.
  await expect(withTenant(ctx,tx=>compareOvertimeDaysTx(tx,ctx,{employmentId,dates:[day(3)]},async()=>{throw new Error('Fictional outage');}))).rejects.toThrow('Fictional outage');
 },120_000);
});

describe('94b2edd0 · the closed months of the check',()=>{
 it('are regular runs that were made here: a closed bonus run or an imported run is not a month',async()=>{
  const {employmentId}=await company({rules:PLAIN_RULES});
  await work(employmentId,2,'19:00:00');
  for(const offset of [2,33,64])await closeMonth(f,month(offset),[employmentId]);
  await closeMonth(f,month(64),[employmentId],b.companyId,'bonus');
  await closeMonth(f,month(95),[employmentId],b.companyId,'bonus');
  const imported=await closeMonth(f,month(126),[employmentId]);
  await owner.client.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   expect(await tx`update payroll_batch set history_import_attempt_id=${randomUUID()}::uuid where id=${imported}::uuid returning id`).toHaveLength(1);
  });
  moveTo(f,CHECKED);
  const found=await check();
  expect([...found.months].sort()).toEqual([2,33,64].map(month));
  expect(found).toMatchObject({days:1,employees:1,differing:0});
 },180_000);
 it('hold the days Payroll paid overtime for, by the overtime cut-off and not the attendance one',async()=>{
  const cutOff={attendanceCutOffDay:16,overtimeCutOffDay:21};
  await owner.db.insert(s.companyPayrollConfig).values({tenantId:b.tenantId,companyId:b.companyId,...cutOff}).onConflictDoUpdate({target:s.companyPayrollConfig.companyId,set:cutOff});
  const {employmentId}=await company({rules:PLAIN_RULES});
  // The 18th: after the attendance cut-off, before the overtime one. The 22nd belongs to the next month either way.
  const offset=Array.from({length:40},(_,i)=>i+2).find(at=>day(at).endsWith('-18'))!;
  await work(employmentId,offset,'19:00:00');await work(employmentId,offset+4,'19:30:00');
  await closeMonth(f,month(offset),[employmentId]);moveTo(f,CHECKED);
  const found=await check();
  expect(found).toMatchObject({months:[month(offset)],days:1,employees:1,differing:0});
  expect(found.rows).toEqual([expect.objectContaining({employmentId,paidMinutes:60,proposedMinutes:60,paidMinorUnits:1_800,proposedMinorUnits:1_800})]);
 },180_000);
});

describe('94b2edd0 · what preparing the check reads',()=>{
 type Plan={'Relation Name'?:string;'Actual Rows'?:number;'Actual Loops'?:number;'Rows Removed by Filter'?:number;'Rows Removed by Index Recheck'?:number;Plans?:Plan[]};
 /** The attendance rows the database touched to find the days, by replaying the statement as it was sent. */
 async function attendanceRows(p:{runIds:string[];ruleId:string}){
  await owner.client`analyze attendance,assignment`;
  const run=await observeStatements(()=>withTenant(ctx,tx=>overtimeRulesClosedDaysTx(tx,ctx,{companyId:b.companyId,months:[month(2)],runIds:p.runIds,autoRuleIds:[p.ruleId]})));
  let rows=0,found=0;
  await client.begin(async tx=>{
   for(const statement of run.statements){
    if(isIdentityStatement(statement.sql))await tx.unsafe(statement.sql,statement.params as never[]);
    else if(/with member as/.test(statement.sql)){
     found++;
     const [row]=await tx.unsafe('explain (analyze, format json) '+statement.sql,statement.params as never[]);
     const walk=(node:Plan)=>{if(node['Relation Name']==='attendance')rows+=((node['Actual Rows']??0)+(node['Rows Removed by Filter']??0)+(node['Rows Removed by Index Recheck']??0))*(node['Actual Loops']??0);for(const child of node.Plans??[])walk(child);};
     walk(((row as Record<string,unknown>)['QUERY PLAN'] as [{Plan:Plan}])[0].Plan);
    }
   }
  });
  expect(found).toBe(1);
  return {steps:run.result.map(step=>[step.employmentId,step.dates.length]),rows,statements:run.statements.length};
 }
 it('only the attendance of the company\'s own employees, however much another company has',async()=>{
  const {ruleId,employmentId}=await company({rules:PLAIN_RULES});
  await work(employmentId,2,'19:00:00');await work(employmentId,3,'19:00:00');
  const runIds=[await closeMonth(f,month(2),[employmentId])];moveTo(f,CHECKED);
  const alone=await attendanceRows({runIds,ruleId});
  expect(alone.steps.map(([id])=>id)).toContain(employmentId);
  await owner.client.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   await tx`insert into assignment(tenant_id,employment_id,department_id,company_id,employment_type,valid_from)
    select ${b.tenantId}::uuid,md5('fictional-'||n)::uuid,${b.deptA}::uuid,${otherCompany}::uuid,'full_time',${day(-120)}::date from generate_series(1,400) n`;
   await tx`insert into attendance(tenant_id,employment_id,attendance_date,check_in_at,check_out_at,calc_trace)
    select ${b.tenantId}::uuid,md5('fictional-'||n)::uuid,${day(2)}::date+d,'09:00','19:00',jsonb_build_object('schedule',jsonb_build_object('ruleId',${ruleId}::text)) from generate_series(1,400) n,generate_series(0,9) d`;
  });
  const beside=await attendanceRows({runIds,ruleId});
  expect(beside.steps).toEqual(alone.steps);expect(beside.statements).toBe(alone.statements);
  expect(alone.rows).toBeGreaterThan(0);
  expect(beside.rows,'not the 4,000 rows of another company').toBeLessThan(alone.rows+50);
 },180_000);
 it('more Eligibility entries than one check reads give a message at every step, not an error page',async()=>{
  const {versionId}=await company({rules:PLAIN_RULES});
  await owner.client.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   await tx`insert into overtime_pattern_assignment(tenant_id,version_id,target,priority,valid_from)
    select ${b.tenantId}::uuid,${versionId}::uuid,'{"type":"individual","employmentIds":[]}'::jsonb,n%9999,${day(1)}::date from generate_series(1,2001) n`;
  });
  await owner.client`analyze overtime_pattern_assignment`;
  moveTo(f,CHECKED);
  expect(await refusal(startOvertimeRulesComparison(ctx,{companyId:b.companyId,effectiveFrom:day(SWITCH)}))).toBe('tooManyPatterns');
  expect(await overtimeSwitchView(ctx,b.companyId)).toEqual({state:'refused',code:'tooManyPatterns'});
  state.session=ctx;
  expect(await startOvertimeRulesCheckAction(b.companyId,day(SWITCH))).toEqual({ok:false,code:'tooManyPatterns',error:''});
 },240_000);
});
