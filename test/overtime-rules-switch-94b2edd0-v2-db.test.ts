/** Board 94b2edd0, step 2 — a version-2 Schedule Group setting stored, clocked and priced through the real writers.
 *
 * 1. The eight settings pinned for an unswitched company give the same literal minutes and money when the same rules sit in
 *    the matched Overtime Pattern instead of the group.
 * 2. No matched pattern, or a pattern without Calculation Rules: the clocks are kept, the day's overtime is refused with
 *    patternRulesUnavailable, and nothing falls back to old or default rules.
 * 3. A block that crosses midnight follows the rules of the day it starts; the next date is priced by its own pattern.
 * 4. The database refuses what the application must never write: a version-2 setting before the switch-over, a version-1 one
 *    after it, moved rules in a version-2 setting, and recorded evidence whose rules are not the pattern's own.
 * 5. Two patterns at one priority conflict only when some day type is included by both, in the service and in the database. */
import {sql} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {AttendancePolicyPatternBinding} from '../lib/attendance-group-policy';

/** Set by one case: rewrites the resolved pattern before the calculation uses it, as a faulty release could. */
const tamper=vi.hoisted(()=>({calls:0,change:null as null|((binding:unknown)=>unknown)}));
vi.mock('../packs/attendance/policy-pattern-source',async importOriginal=>{
 const actual=await importOriginal<typeof import('../packs/attendance/policy-pattern-source')>();
 return {...actual,attendancePolicyPatternBindingTx:async(...args:Parameters<typeof actual.attendancePolicyPatternBindingTx>)=>{
  tamper.calls++;const binding=await actual.attendancePolicyPatternBindingTx(...args);
  return tamper.change?tamper.change(binding) as AttendancePolicyPatternBinding:binding;
 }};
});
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {setRestDay} from '../core/roster';
import {saveScheduleGroupControl} from '../core/schedule-group-controls';
import type {OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import type {OvertimeAssignmentTarget} from '../lib/overtime-pattern-model';
import {saveOvertimePatternAssignment} from '../packs/attendance/service';
import {adminCtx,closeAll,migrateTestDb,resetDb,seedBase,setModule,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {assignPattern,clockDay,insertRevision,overtimeEarning,PLAIN_RULES,rulesPattern,rulesWorker,scheduleGroup,storedDay,versionOne,versionTwo,type FixtureScope} from './helpers/overtime-rules-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope;
const hrDay=createPinnedHrDay(),day=hrDay.day;
beforeAll(migrateTestDb);afterAll(closeAll);
afterEach(()=>{tamper.change=null;hrDay.release();});
beforeEach(async()=>{hrDay.pin();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');ctx=adminCtx(b);f={b,ctx,day};tamper.calls=0;});
const refusedWith=(value:Promise<unknown>,message:RegExp)=>expect(value).rejects.toSatisfy((error:unknown)=>{
 for(let at:unknown=error;at instanceof Error;at=at.cause)if(message.test(at.message))return true;return false;});

describe('94b2edd0 · stored minutes and money of a group whose rules come from its pattern',()=>{
 it('the eight pinned settings keep exactly their minutes and amounts',async()=>{
  const earningId=await overtimeEarning(f),actual:Record<string,unknown>={};
  const cases:[string,'early'|'late',Partial<OvertimePatternCalculationRules>][]=[
   ['after only','early',{}],
   ['before only','early',{beforeShift:true,afterShift:false}],
   ['neither','early',{afterShift:false}],
   ['before, after, split, no rounding','early',{beforeShift:true,splitAtMidnight:true}],
   ['before, after, split, up 30','early',{beforeShift:true,splitAtMidnight:true,rounding:{mode:'up',step:30}}],
   ['split, offset, down 15','late',{splitAtMidnight:true,offsetLateness:true,rounding:{mode:'down',step:15}}],
   ['offset with exception, up 45','late',{offsetLateness:true,showLatenessExceptionAfterOffset:true,rounding:{mode:'up',step:45}}],
   ['nearest 10','late',{rounding:{mode:'nearest',step:10}}],
  ];
  for(const [index,[name,arrival,rules]]of cases.entries()){
   const versionId=await rulesPattern(f,{earningId,name:'Fictional '+name,rules:{...PLAIN_RULES,...rules}}),ruleId=await scheduleGroup(f,'Fictional group '+index);
   await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionTwo()});
   const employmentId=await rulesWorker(f,ruleId,'Fictional switched worker '+index);await assignPattern(f,versionId,[employmentId]);
   await clockDay(f,employmentId,arrival,day(2),day(3));
   actual[name]=(await storedDay(f,employmentId,day(2),day(3))).result;
  }
  // The literals of overtime-rules-switch-94b2edd0-pinned-db.test.ts, unchanged.
  expect(actual).toEqual({
   'after only':{outcome:'ready',minutes:'497',parts:[[0,497]],amounts:[[0,'14910']]},
   'before only':{outcome:'ready',minutes:'47',parts:[[0,47]],amounts:[[0,'1410']]},
   'neither':{outcome:'refused',minutes:null,parts:[],amounts:[]},
   'before, after, split, no rounding':{outcome:'ready',minutes:'544',parts:[[0,407],[1,137]],amounts:[[0,'12210'],[1,'4110']]},
   'before, after, split, up 30':{outcome:'ready',minutes:'570',parts:[[0,407],[1,137]],amounts:[[0,'12600'],[1,'4500']]},
   'split, offset, down 15':{outcome:'ready',minutes:'465',parts:[[0,337],[1,137]],amounts:[[0,'9900'],[1,'4050']]},
   'offset with exception, up 45':{outcome:'ready',minutes:'495',parts:[[0,474]],amounts:[[0,'14850']]},
   'nearest 10':{outcome:'ready',minutes:'500',parts:[[0,497]],amounts:[[0,'15000']]},
  });
  expect(tamper.calls).toBeGreaterThan(0);
 },240_000);
 it('a block that starts on a workday follows the workday pattern; the rest day after midnight is priced by its own',async()=>{
  const earningId=await overtimeEarning(f),ruleId=await scheduleGroup(f,'Fictional mixed group');
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionTwo()});
  const workday=await rulesPattern(f,{earningId,name:'Fictional workday',dayTypes:['workday'],rules:{...PLAIN_RULES,splitAtMidnight:true,rounding:{mode:'up',step:30}}});
  const rest=await rulesPattern(f,{earningId,name:'Fictional rest day',dayTypes:['rest_day'],hourly:'20',rules:{...PLAIN_RULES,beforeShift:true,rounding:{mode:'down',step:45}}});
  const employmentId=await rulesWorker(f,ruleId,'Fictional night worker');
  // The same priority: they never share a day type, so they do not conflict.
  await assignPattern(f,workday,[employmentId]);await assignPattern(f,rest,[employmentId]);
  await saveScheduleGroupControl(ctx,{ruleId,kind:'duty',enabled:true});
  await setRestDay(ctx,{employmentId,shiftDate:day(3)});
  await clockDay(f,employmentId,'early',day(2),day(3));
  const stored=await storedDay(f,employmentId,day(2),day(3));
  // Before Shift is off in the workday pattern, so 08:13–09:00 does not count. 360 and 137, each rounded up to 30 as the
  // workday pattern says: 360 × 30 sen, then 150 minutes at the rest day pattern's RM 20 × 1.5 = 50 sen a minute.
  expect(stored.result).toEqual({outcome:'ready',minutes:'510',parts:[[0,360],[1,137]],amounts:[[0,'10800'],[1,'7500']]});
  expect(stored.versions).toEqual([[0,'normal',workday],[1,'rest',rest]]);
 },180_000);
 it('when the workday pattern does not split, the rest day pattern\'s own split does not reach the block',async()=>{
  const earningId=await overtimeEarning(f),ruleId=await scheduleGroup(f,'Fictional whole group');
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionTwo()});
  const workday=await rulesPattern(f,{earningId,name:'Fictional workday',dayTypes:['workday'],rules:PLAIN_RULES});
  const rest=await rulesPattern(f,{earningId,name:'Fictional rest day',dayTypes:['rest_day'],hourly:'20',rules:{...PLAIN_RULES,splitAtMidnight:true}});
  const employmentId=await rulesWorker(f,ruleId,'Fictional whole worker');
  await assignPattern(f,workday,[employmentId]);await assignPattern(f,rest,[employmentId]);
  await saveScheduleGroupControl(ctx,{ruleId,kind:'duty',enabled:true});
  await setRestDay(ctx,{employmentId,shiftDate:day(3)});
  await clockDay(f,employmentId,'early',day(2),day(3));
  const stored=await storedDay(f,employmentId,day(2),day(3));
  expect(stored.result).toEqual({outcome:'ready',minutes:'497',parts:[[0,497]],amounts:[[0,'14910']]});
  expect(stored.versions).toEqual([[0,'normal',workday]]);
 },180_000);
});

describe('94b2edd0 · no resolved rules',()=>{
 it.each(['no pattern','a pattern without Calculation Rules'] as const)('%s: the clocks are kept and overtime is refused, never guessed',async kind=>{
  const earningId=await overtimeEarning(f),ruleId=await scheduleGroup(f,'Fictional waiting group');
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionTwo()});
  const employmentId=await rulesWorker(f,ruleId,'Fictional waiting worker');
  if(kind!=='no pattern')await assignPattern(f,await rulesPattern(f,{earningId,name:'Fictional unfinished pattern',rules:null}),[employmentId]);
  await clockDay(f,employmentId,'early',day(2),day(3));
  const stored=await storedDay(f,employmentId,day(2),day(3));
  expect(stored.result).toEqual({outcome:'refused',minutes:null,parts:[],amounts:[]});
  expect(stored.evidence.policyExecutionProposal).toEqual({state:'unavailable',authority:'proposalOnly',reason:'patternRulesUnavailable'});
  expect((stored.evidence.attendanceGroupPolicy as {pattern:unknown}).pattern).toEqual({storedVersion:2,state:'unavailable',reason:'patternRulesUnavailable',
   detail:kind==='no pattern'?'none':'calculationRulesMissing'});
  expect(stored.attendance.checkInAt).toBe('08:13:00');expect(stored.attendance.checkOutAt).toBe('02:17:00');
 },180_000);
 it('Manual needs no pattern: the day is recorded and nothing goes to Payroll',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional manual group');
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionTwo({enabled:false,approval:'manual'})});
  const employmentId=await rulesWorker(f,ruleId,'Fictional manual worker');
  await clockDay(f,employmentId,'early',day(2),day(3));
  const stored=await storedDay(f,employmentId,day(2),day(3));
  expect(stored.result).toMatchObject({outcome:'refused',amounts:[]});
  expect((stored.evidence.attendanceGroupPolicy as {pattern:unknown}).pattern).toEqual({storedVersion:2,state:'notRequired'});
 },180_000);
});

describe('94b2edd0 · what the database refuses',()=>{
 it('moved rules or a per-day-type pattern in a version-2 setting, and an unknown version',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional guarded group'),two=versionTwo();
  const write=(policy:unknown)=>insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy});
  await refusedWith(write({...two,overtime:{...two.overtime,rounding:{mode:'none',step:null}}}),/Calculation rules belong to the Overtime Pattern/);
  await refusedWith(write({...two,overtime:{...two.overtime,days:{...two.overtime.days,rest:{...two.overtime.days.rest,patternVersionId:null}}}}),/no pattern choice/);
  const {off:_off,...partial}=two.overtime.days;void _off;
  await refusedWith(write({...two,overtime:{...two.overtime,days:partial}}),/five day-specific limits/);
  await refusedWith(write({...versionOne(null,{enabled:false,approval:'manual'}),version:3}),/attendance_group_policy_revision_policy_check/);
  await refusedWith(write(two).then(()=>insertRevision(f,{ruleId,ordinal:2,effectiveFrom:day(5),policy:versionOne(null,{enabled:false,approval:'manual'})})),/takes its overtime rules from Overtime Patterns/);
 },120_000);
 it('equal priorities overlap only when both patterns include some day type, in the service and past it',async()=>{
  const earningId=await overtimeEarning(f),employmentId=await rulesWorker(f,await scheduleGroup(f,'Fictional priority group'),'Fictional priority worker');
  const pattern=(name:string,dayTypes?:string[])=>rulesPattern(f,{earningId,name,rules:PLAIN_RULES,dayTypes});
  const workday=await pattern('Fictional workday',['workday']),rest=await pattern('Fictional rest and off day',['rest_day','off_day']);
  const again=await pattern('Fictional second workday',['off_day','workday']),every=await pattern('Fictional every day');
  const group:OvertimeAssignmentTarget={type:'group',condition:{id:'everyone',type:'constant',value:true}},individual:OvertimeAssignmentTarget={type:'individual',employmentIds:[employmentId]};
  const service=(versionId:string,target:OvertimeAssignmentTarget)=>saveOvertimePatternAssignment(ctx,{versionId,target,priority:100,from:day(1),to:null});
  const past=(versionId:string,target:OvertimeAssignmentTarget)=>withTenant(ctx,async tx=>{
   const [row]=await tx.insert(s.overtimePatternAssignment).values({tenantId:ctx.tenantId,versionId,target:target as never,priority:100,validFrom:day(1),validTo:null,createdBy:ctx.userId!}).returning({id:s.overtimePatternAssignment.id});
   if(target.type==='individual')await tx.insert(s.overtimePatternAssignmentEmployment).values({tenantId:ctx.tenantId,assignmentId:row.id,employmentId});
  });
  for(const target of [individual,group]){
   await service(workday,target);await service(rest,target);
   for(const versionId of [again,every]){
    await refusedWith(service(versionId,target),/Equal-priority assignments have overlapping effective scope/);
    await refusedWith(past(versionId,target),/Equal priority effective assignments have overlapping scope/);
   }
  }
 },180_000);
 /** The rows a finished check and a switch leave, written as the administrator (the services come in the next step). */
 async function switchedFrom(effectiveFrom:string){
  const comparisonId=randomUUID();
  await withTenant(ctx,async tx=>{
   await tx.execute(sql`insert into overtime_rules_comparison(id,tenant_id,company_id,bulk_job_id,effective_from,months,settings_digest,plan,created_by_user_id)
    values(${comparisonId}::uuid,${ctx.tenantId}::uuid,${b.companyId}::uuid,gen_random_uuid(),${effectiveFrom}::date,'{}'::date[],${'a'.repeat(64)},'{"version":1,"groups":[]}'::jsonb,${ctx.userId}::uuid)`);
   await tx.execute(sql`update overtime_rules_comparison set completed_at=now() where id=${comparisonId}::uuid`);
  });
  await withTenant(ctx,tx=>tx.execute(sql`insert into overtime_rules_switch(tenant_id,company_id,comparison_id,effective_from,switched_by_user_id)
   values(${ctx.tenantId}::uuid,${b.companyId}::uuid,${comparisonId}::uuid,${effectiveFrom}::date,${ctx.userId}::uuid)`));
  return comparisonId;
 }
 it('a version-2 setting over a version-1 one needs the company\'s switch, from its date; the days before it keep version 1',async()=>{
  const earningId=await overtimeEarning(f),ruleId=await scheduleGroup(f,'Fictional switching group');
  const versionId=await rulesPattern(f,{earningId,name:'Fictional switching pattern',rules:{...PLAIN_RULES,beforeShift:true,splitAtMidnight:true}});
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionOne(versionId)});
  const next=(effectiveFrom:string,policy:unknown=versionTwo())=>insertRevision(f,{ruleId,ordinal:2,effectiveFrom,policy});
  await refusedWith(next(day(5)),/Switch this company over/);
  await switchedFrom(day(5));
  await refusedWith(next(day(4)),/Switch this company over/);
  await refusedWith(next(day(6),versionOne(versionId)),/takes its overtime rules from Overtime Patterns/);
  await next(day(5));
  const employmentId=await rulesWorker(f,ruleId,'Fictional switching worker');await assignPattern(f,versionId,[employmentId]);
  await clockDay(f,employmentId,'early',day(2),day(3));await clockDay(f,employmentId,'early',day(6),day(7));
  const before=await storedDay(f,employmentId,day(2),day(3)),after=await storedDay(f,employmentId,day(6),day(7));
  expect(before.result).toEqual({outcome:'ready',minutes:'497',parts:[[0,497]],amounts:[[0,'14910']]});
  expect(before.evidence.attendanceGroupPolicy).not.toHaveProperty('pattern');
  expect(after.result).toEqual({outcome:'ready',minutes:'544',parts:[[0,407],[1,137]],amounts:[[0,'12210'],[1,'4110']]});
 },180_000);
 it('recorded evidence must hold the pattern\'s saved rules and its own pattern for each date',async()=>{
  const earningId=await overtimeEarning(f),ruleId=await scheduleGroup(f,'Fictional evidence group');
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionTwo()});
  const versionId=await rulesPattern(f,{earningId,name:'Fictional evidence pattern',rules:PLAIN_RULES}),employmentId=await rulesWorker(f,ruleId,'Fictional evidence worker');
  await assignPattern(f,versionId,[employmentId]);
  tamper.change=binding=>{const row=binding as Extract<AttendancePolicyPatternBinding,{state:'known'}>;return row.state==='known'?{...row,rules:{...row.rules,beforeShift:true}}:row;};
  await refusedWith(clockDay(f,employmentId,'early',day(2),day(3)),/not the pattern's saved Calculation Rules/);
  tamper.change=null;
  await clockDay(f,employmentId,'early',day(2),day(3));
  expect((await storedDay(f,employmentId,day(2),day(3))).result.minutes).toBe('497');
 },180_000);
});
