/** Board 94b2edd0 — what the database itself asks before a company is switched over (migration 10440), with rows written straight into
 * overtime_rules_switch, past the service that asks the same first.
 *
 * 1. Every automatic Schedule Group of the company must be in the finished check as it is now, and every pattern it uses must have
 *    been active with Calculation Rules. A check that compared nothing is no reason to switch: Manual groups alone are.
 * 2. A group whose pattern has other rules than its own, and that had no compared day to show the change, waits for a reason;
 *    who gave it, when and why is kept, and only the company's own administrator gives it.
 * 3. Only an administrator of the company switches it over. The guard and the table's access rule each refuse everyone else on
 *    their own; the guard calls no per-row access function (test/read-cost-function-authority.test.ts). All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {asApp} from './helpers/payroll-read-access';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {insertRevision,insertSwitch,overtimeEarning,PLAIN_RULES,planGroup,rulesPattern,scheduleGroup,switchCheck,versionOne,versionTwo,type FixtureScope} from './helpers/overtime-rules-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope,versionId:string;
const hrDay=createPinnedHrDay(),day=hrDay.day;
const NO_PATTERN=/^23514 Every automatic Schedule Group needs an active Overtime Pattern with Calculation Rules$/;
const NO_REASON=/^23514 A Schedule Group with other rules and no compared day must be accepted with a reason$/;
const NOT_THIS_GROUP=/^23514 Accept a Schedule Group of a finished check that no compared day speaks for$/;
beforeAll(migrateTestDb);afterAll(closeAll);
afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');ctx=adminCtx(b);f={b,ctx,day};
 versionId=await rulesPattern(f,{earningId:await overtimeEarning(f),name:'Fictional switching pattern',rules:PLAIN_RULES});
});
async function outcome(work:Promise<unknown>):Promise<string>{
 try{await work;return 'accepted';}
 catch(error){const e=error as {code?:string;message?:string;cause?:{code?:string;message?:string}};return `${e.cause?.code??e.code} ${e.cause?.message??e.message}`;}
}
const automatic=(ruleId:string,ordinal=1,offset=1)=>insertRevision(f,{ruleId,ordinal,effectiveFrom:day(offset),policy:versionOne(versionId)});
async function group(name:string){const ruleId=await scheduleGroup(f,name);return {ruleId,revisionId:await automatic(ruleId)};}
const check=(p:Partial<Parameters<typeof switchCheck>[1]>={})=>switchCheck(f,{effectiveFrom:day(5),groups:[],...p});
const switchOver=(comparisonId:string)=>insertSwitch(f,{comparisonId,effectiveFrom:day(5)});
const switched=()=>owner.db.$count(s.overtimeRulesSwitch);
const reasons=(comparisonId:string,ruleIds:readonly string[],over:{ctx?:SessionContext;companyId?:string}={})=>{
 const as=over.ctx??ctx;
 return withTenant(as,tx=>tx.insert(s.overtimeRulesComparisonGroupAcceptance).values(ruleIds.map(ruleId=>({comparisonId,ruleId,tenantId:as.tenantId,companyId:over.companyId??b.companyId,
  reason:'Fictional agreed rules',acceptedByUserId:as.userId!}))));
};

describe('10440: a company is not switched over on a check that compared nothing',()=>{
 it('an automatic group that is not in the check, as it is now, refuses the switch',async()=>{
  const one=await group('Fictional first group'),two=await group('Fictional second group'),both=[planGroup(one.ruleId,one.revisionId),planGroup(two.ruleId,two.revisionId)];
  expect(await outcome(check().then(switchOver)),'no group at all').toMatch(NO_PATTERN);
  expect(await outcome(check({groups:[both[0]]}).then(switchOver)),'one of two').toMatch(NO_PATTERN);
  expect(await outcome(check({groups:[both[0],planGroup(two.ruleId,randomUUID())]}).then(switchOver)),'another setting of the group').toMatch(NO_PATTERN);
  const stale=await check({groups:both});
  const later=await automatic(two.ruleId,2,3);
  expect(await outcome(switchOver(stale)),'saved again after the check').toMatch(NO_PATTERN);
  expect(await switched()).toBe(0);
  expect(await outcome(check({groups:[both[0],planGroup(two.ruleId,later)]}).then(switchOver))).toBe('accepted');
 },120_000);
 it('a pattern without Calculation Rules, or no pattern, refuses the switch, also beside a good one',async()=>{
  const one=await group('Fictional group');
  for(const states of [[],['missing'],['same','missing'],['missing','different']] as const)
   expect(await outcome(check({groups:[planGroup(one.ruleId,one.revisionId,states)]}).then(switchOver)),JSON.stringify(states)).toMatch(NO_PATTERN);
  expect(await outcome(check({groups:[{...planGroup(one.ruleId,one.revisionId),patterns:[{state:'unknown'} as never]}]}).then(switchOver)),'an unknown state').toMatch(NO_PATTERN);
  expect(await switched()).toBe(0);
  expect(await outcome(check({groups:[planGroup(one.ruleId,one.revisionId,['same','same'])]}).then(switchOver))).toBe('accepted');
 },120_000);
 it('a company with Manual groups only, or none, switches on an empty check',async()=>{
  const ruleId=await scheduleGroup(f,'Fictional manual group');
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionOne(null,{enabled:false,approval:'manual'})});
  // Automatic before, Manual now: its latest setting counts. A group that already takes its rules from patterns is done.
  const was=await group('Fictional group that became manual');
  await insertRevision(f,{ruleId:was.ruleId,ordinal:2,effectiveFrom:day(2),policy:versionOne(null,{enabled:false,approval:'manual'})});
  await insertRevision(f,{ruleId:await scheduleGroup(f,'Fictional newer group'),ordinal:1,effectiveFrom:day(1),policy:versionTwo()});
  expect(await outcome(check().then(switchOver))).toBe('accepted');
 },120_000);
 it('a plan without a list of groups is no check',async()=>{
  for(const plan of [{version:1},{version:1,groups:{}},[]])
   expect(await outcome(withTenant(ctx,tx=>tx.insert(s.overtimeRulesComparison).values({tenantId:b.tenantId,companyId:b.companyId,bulkJobId:randomUUID(),effectiveFrom:day(5),months:[],
    settingsDigest:'a'.repeat(64),plan:plan as never,createdByUserId:ctx.userId!}))),JSON.stringify(plan)).toMatch(/^23514 .*overtime_rules_comparison_plan_check/);
 },60_000);
});

describe('10440: other rules with no compared day need a reason',()=>{
 it('the switch waits for the reason of every such group, and keeps who gave it, when and why',async()=>{
  const one=await group('Fictional unproved group'),two=await group('Fictional second unproved group'),proved=await group('Fictional compared group');
  const comparisonId=await check({groups:[planGroup(one.ruleId,one.revisionId,['different']),planGroup(two.ruleId,two.revisionId,['same','different']),planGroup(proved.ruleId,proved.revisionId,['different'])],
   compared:{[proved.ruleId]:3}});
  expect(await outcome(switchOver(comparisonId))).toMatch(NO_REASON);
  await reasons(comparisonId,[one.ruleId]);
  expect(await outcome(switchOver(comparisonId)),'one of two accepted').toMatch(NO_REASON);
  expect(await switched()).toBe(0);
  await reasons(comparisonId,[two.ruleId]);
  expect(await outcome(switchOver(comparisonId))).toBe('accepted');
  const kept=await owner.db.select().from(s.overtimeRulesComparisonGroupAcceptance).where(eq(s.overtimeRulesComparisonGroupAcceptance.comparisonId,comparisonId));
  expect(kept.map(row=>[row.ruleId,row.reason,row.acceptedByUserId]).sort()).toEqual([one,two].map(row=>[row.ruleId,'Fictional agreed rules',ctx.userId]).sort());
  expect(kept.every(row=>row.acceptedAt instanceof Date)).toBe(true);
 },120_000);
 it('a reason is taken only for such a group, on a finished check; one wrong group refuses the whole statement',async()=>{
  const one=await group('Fictional unproved group'),proved=await group('Fictional compared group'),equal=await group('Fictional equal group');
  const groups=[planGroup(one.ruleId,one.revisionId,['different']),planGroup(proved.ruleId,proved.revisionId,['different']),planGroup(equal.ruleId,equal.revisionId,['same'])],compared={[proved.ruleId]:1};
  const finished=await check({groups,compared}),open=await check({groups,compared,finished:false});
  for(const wrong of [proved.ruleId,equal.ruleId,randomUUID()])for(const order of [[one.ruleId,wrong],[wrong,one.ruleId]])expect(await outcome(reasons(finished,order))).toMatch(NOT_THIS_GROUP);
  expect(await outcome(reasons(open,[one.ruleId])),'not finished').toMatch(NOT_THIS_GROUP);
  expect(await owner.db.$count(s.overtimeRulesComparisonGroupAcceptance)).toBe(0);
  await reasons(finished,[one.ruleId]);
 },120_000);
 it('no reason, another person\'s name, or another company\'s administrator is refused',async()=>{
  const one=await group('Fictional unproved group'),comparisonId=await check({groups:[planGroup(one.ruleId,one.revisionId,['different'])]});
  const [elsewhere]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional other company Sdn Bhd'}).returning({id:s.company.id});
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'fixture_'+randomUUID()}).returning({id:s.appUser.id});
  await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:elsewhere.id,role:'hr_admin'});
  const outsider:SessionContext={...ctx,userId:user.id,personId:undefined,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:elsewhere.id}]};
  expect(await outcome(reasons(comparisonId,[one.ruleId],{ctx:outsider}))).toMatch(/^42501 /);
  const write=(over:{reason?:string;acceptedByUserId?:string})=>withTenant(ctx,tx=>tx.insert(s.overtimeRulesComparisonGroupAcceptance).values({comparisonId,ruleId:one.ruleId,tenantId:b.tenantId,companyId:b.companyId,
   reason:'Fictional agreed rules',acceptedByUserId:ctx.userId!,...over}));
  expect(await outcome(write({reason:'   '}))).toMatch(/^23514 .*reason_check/);
  expect(await outcome(write({acceptedByUserId:user.id}))).toMatch(/^42501 /);
  expect(await outcome(switchOver(comparisonId))).toMatch(NO_REASON);
 },120_000);
});

describe('10440: only an administrator of the company switches it over',()=>{
 const OUTSIDE=/^42501 The switch-over is outside company administrator scope$/,NO_ADMINISTRATOR=/^42501 Overtime configuration is outside administrator scope$/,ACCESS_RULE=/^42501 .*row-level security/;
 type Role=typeof s.roleAssignment.$inferInsert['role'];
 /** A signed-in person who really holds these roles. */
 async function person(...grants:{role:Role;companyId:string}[]):Promise<SessionContext>{
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'fixture_'+randomUUID()}).returning({id:s.appUser.id});
  await owner.db.insert(s.roleAssignment).values(grants.map(grant=>({tenantId:b.tenantId,appUserId:user.id,...grant})));
  return {...ctx,userId:user.id,personId:undefined,roles:[...new Set(grants.map(grant=>grant.role))],grants};
 }
 const elsewhere=async()=>(await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional other company Sdn Bhd'}).returning({id:s.company.id}))[0].id;
 const as=(who:SessionContext,comparisonId:string,companyId=b.companyId)=>outcome(insertSwitch(f,{comparisonId,companyId,effectiveFrom:day(5),ctx:who}));
 /** The same row with one of the two layers taken away, in a transaction that is rolled back. */
 async function without(layer:'guard'|'access rule',who:SessionContext,comparisonId:string){
  const result=await asApp(who,'1',async tx=>{
   await tx.execute(sql`set local role none`);
   if(layer==='guard')await tx.execute(sql`alter table public.overtime_rules_switch disable trigger overtime_rules_switch_guard`);
   else{
    await tx.execute(sql`drop policy overtime_rules_switch_insert on public.overtime_rules_switch`);
    await tx.execute(sql`create policy fixture_open_insert on public.overtime_rules_switch for insert with check(true)`);
   }
   await tx.execute(sql`set local role ai_hr_app`);
   await tx.insert(s.overtimeRulesSwitch).values({tenantId:who.tenantId,companyId:b.companyId,comparisonId,effectiveFrom:day(5),switchedByUserId:who.userId!});
  });
  return result.error?`${result.error.code} ${result.error.message}`:'accepted';
 }
 it("another company's administrator, and a person with no administrator role anywhere, are refused by a row written past the service",async()=>{
  const other=await elsewhere(),comparisonId=await check();
  const outsider=await person({role:'hr_admin',companyId:other}),payroll=await person({role:'payroll_partner',companyId:b.companyId});
  expect(await as(outsider,comparisonId),"another company's administrator").toMatch(OUTSIDE);
  expect(await as(outsider,comparisonId,other),'the same check named for their own company').toMatch(OUTSIDE);
  expect(await as(payroll,comparisonId),'no administrator role at all').toMatch(NO_ADMINISTRATOR);
  // A role the person does not hold is no role.
  for(const who of [outsider,payroll])
   expect(await as({...who,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}]},comparisonId),'a claimed role').toMatch(OUTSIDE);
  expect(await switched()).toBe(0);
  // The company alone makes the difference: with it, the same kind of person is accepted.
  expect(await as(await person({role:'hr_admin',companyId:other},{role:'hr_admin',companyId:b.companyId}),comparisonId)).toBe('accepted');
 },120_000);
 it('the guard refuses them without the access rule, and the access rule without the guard',async()=>{
  const comparisonId=await check(),outsider=await person({role:'hr_admin',companyId:await elsewhere()}),payroll=await person({role:'payroll_partner',companyId:b.companyId});
  expect(await without('access rule',outsider,comparisonId)).toMatch(OUTSIDE);
  expect(await without('access rule',payroll,comparisonId)).toMatch(NO_ADMINISTRATOR);
  for(const who of [outsider,payroll])expect(await without('guard',who,comparisonId)).toMatch(ACCESS_RULE);
  for(const layer of ['guard','access rule'] as const)expect(await without(layer,ctx,comparisonId),layer).toBe('accepted');
  expect(await switched(),'every one of these was rolled back').toBe(0);
 },120_000);
 it("another person's name, a check of another company, one that is not finished and another start date are refused",async()=>{
  const other=await elsewhere(),comparisonId=await check(),theirs=await check({companyId:other}),open=await check({finished:false});
  const write=(over:Partial<typeof s.overtimeRulesSwitch.$inferInsert>)=>outcome(withTenant(ctx,tx=>tx.insert(s.overtimeRulesSwitch).values({tenantId:b.tenantId,companyId:b.companyId,comparisonId,
   effectiveFrom:day(5),switchedByUserId:ctx.userId!,...over})));
  expect(await write({switchedByUserId:(await person({role:'hr_admin',companyId:b.companyId})).userId!})).toMatch(OUTSIDE);
  expect(await write({comparisonId:theirs}),'a check of another company').toMatch(OUTSIDE);
  expect(await write({comparisonId:open}),'not finished').toMatch(/^23514 Switch from the start date of a finished check$/);
  expect(await write({effectiveFrom:day(6)}),'another start date').toMatch(/^23514 Switch from the start date of a finished check$/);
  expect(await switched()).toBe(0);
  expect(await write({})).toBe('accepted');
 },120_000);
});
