import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {classifyRewardCompany,rewardCompanyClassifications} from '../packs/rewards/company-classification';
import {completeSharedRewardPolicy,establishRewardMembership,migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {randomUUID} from 'node:crypto';
import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import * as s from '../db/schema';
import {hireEmployee} from '../core/org';
import {client as applicationClient,withTenant,type SessionContext} from '../db/client';
import {migrateTestDb,resetDb,seedBase,setModule,entitledCtx,owner,closeAll,type Base} from './harness';
import {createOffcycleReview,changeRewardCompanyExclusion,rewardCompanyExclusions,rewardPolicyHistory,rewardPolicyHiddenCount,saveRewardPolicyGroup,defaultPolicy,createRewardUnit,rewardSetupChoices} from '../packs/rewards/service';
import {todayInKualaLumpur} from '../lib/hr-date';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';
let b:Base,admin:SessionContext,companyB:string,buA:string,buB:string;
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
beforeAll(migrateRewardMembershipFixture);
beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);await keepCarriedRewardsAdmin(admin);
 const [company]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional company B'}).returning();companyB=company.id;
 const units=await owner.withTenant(admin,tx=>tx.insert(s.businessUnit).values([{tenantId:b.tenantId,companyId:b.companyId,code:'GOV-A',name:'Unit A',label:'Unit A'},{tenantId:b.tenantId,companyId:companyB,code:'GOV-B',name:'Unit B',label:'Unit B'}]).returning());
 buA=units.find(row=>row.code==='GOV-A')!.id;buB=units.find(row=>row.code==='GOV-B')!.id;
 await establishRewardMembership(admin,{tenantId:b.tenantId,companyId:b.companyId,businessUnitId:buA,departmentId:b.deptA,year});
 await establishRewardMembership(admin,{tenantId:b.tenantId,companyId:companyB,businessUnitId:buB,year});
});
afterAll(closeAll);
/** 8890: a company HR Admin (Rewards) grant follows the test's move of the person's administered company (fixture write). */
const moveRewardsScope=(userId:string,companyId:string)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
 await tx.execute(sql`update reward_scope_grant set company_ids=array[${companyId}::uuid] where tenant_id=${b.tenantId}::uuid and user_id=${userId}::uuid and role='hr_admin' and status='active'`);});
const group=(targets=[{companyId:b.companyId,businessUnitId:buA}])=>saveRewardPolicyGroup(admin,{groupId:null,expectedRevision:0,name:`Fictional ${randomUUID()}`,policy:completeSharedRewardPolicy(year),targets});
describe('shared Rewards company participation and history',()=>{
 it('stores explicit identity designations, rejects alias chains and forged audits, and preserves saved policy targets',async()=>{
  const saved=await group([{companyId:b.companyId,businessUnitId:buA},{companyId:companyB,businessUnitId:buB}]);
  const before=await owner.db.select().from(s.company).where(eq(s.company.id,companyB));
  await classifyRewardCompany(admin,{companyId:companyB,disposition:'alias',canonicalCompanyId:b.companyId,reason:'Verified registration records identify the same legal entity'});
  expect(await rewardCompanyClassifications(admin)).toEqual([expect.objectContaining({companyId:companyB,disposition:'alias',canonicalCompanyId:b.companyId})]);
  await expect(classifyRewardCompany(admin,{companyId:b.companyId,disposition:'test_demo',canonicalCompanyId:null,reason:'Would incorrectly hide the canonical entity'})).rejects.toThrow();
  await expect(classifyRewardCompany(admin,{companyId:b.companyId,disposition:'alias',canonicalCompanyId:companyB,reason:'Must not accept a duplicate identity chain'})).rejects.toThrow();
  await expect(withTenant(admin,tx=>tx.execute(sql`update reward_company_classification set disposition='visible'`))).rejects.toBeDefined();
  await expect(withTenant(admin,tx=>tx.insert(s.domainEvent).values({tenantId:b.tenantId,aggregateType:'reward-company-classification',aggregateId:companyB,eventType:'reward.company-classified',actorType:'user',actorId:admin.userId!,payload:{}}))).rejects.toBeDefined();
  const [scopedUser]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:`classification_${randomUUID()}`}).returning();
  await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:scopedUser.id,role:'hr_admin',companyId:b.companyId});
  const scoped={...admin,userId:scopedUser.id,personId:null,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}]} satisfies SessionContext;
  await keepCarriedRewardsAdmin(scoped);
  expect(await rewardCompanyClassifications(scoped)).toEqual([]);
  await owner.db.update(s.roleAssignment).set({companyId:companyB}).where(eq(s.roleAssignment.appUserId,scopedUser.id));await moveRewardsScope(scopedUser.id,companyB);
  const aliasScoped={...scoped,grants:[{role:'hr_admin',companyId:companyB}]};
  expect(await rewardCompanyClassifications(aliasScoped)).toEqual([expect.objectContaining({companyId:companyB,disposition:'alias',canonicalCompanyId:null})]);
  await owner.db.update(s.roleAssignment).set({companyId:b.companyId}).where(eq(s.roleAssignment.appUserId,scopedUser.id));await moveRewardsScope(scopedUser.id,b.companyId);
  await expect(classifyRewardCompany(scoped,{companyId:companyB,disposition:'visible',canonicalCompanyId:null,reason:'Out of scope designation must be refused'})).rejects.toBeDefined();
  await expect(classifyRewardCompany(scoped,{companyId:b.companyId,disposition:'alias',canonicalCompanyId:companyB,reason:'Out of scope canonical identity must be refused'})).rejects.toBeDefined();
  expect(await owner.db.select().from(s.company).where(eq(s.company.id,companyB))).toEqual(before);
  expect((await rewardPolicyHistory(admin,saved.groupId))[0].version.targets).toEqual(saved.targets);
  await classifyRewardCompany(admin,{companyId:companyB,disposition:'test_demo',canonicalCompanyId:null,reason:'Business owner explicitly verified this test-only entity'});
  const events=await owner.db.select().from(s.domainEvent).where(eq(s.domainEvent.aggregateId,companyB));expect(events.filter(e=>e.eventType==='reward.company-classified')).toHaveLength(2);
 });
 it('records exclusion and ending reasons, denies new shared coverage/reviews, and leaves old reviews intact',async()=>{
  await expect(withTenant(admin,tx=>tx.execute(sql`select app.reward_company_exclusion_change(${b.companyId}::uuid,${year},repeat(chr(12)||chr(160),12),NULL)`))).rejects.toBeDefined();
  const v=await group(),review=await createApprovedRewardUnit(admin,{name:'Fictional cycle',year,companyId:b.companyId,businessUnitId:buA,snapshotDate:today,sharedPolicyVersionId:v.versionId});
  const before=await owner.db.select().from(s.rewardUnit).where(eq(s.rewardUnit.id,review));
  const id=await changeRewardCompanyExclusion(admin,{companyId:b.companyId,year,reason:'No rewards cycle for this year',endId:null});
  const [exclusion]=await rewardCompanyExclusions(admin,year);expect(exclusion).toMatchObject({id,companyId:b.companyId,reason:'No rewards cycle for this year',endedAt:null});
  expect((await rewardSetupChoices(admin,[b.companyId],{sharedPolicy:true})).companies[0].excludedYears).toEqual([year]);
  await expect(saveRewardPolicyGroup(admin,{groupId:v.groupId,expectedRevision:1,name:v.name,policy:v.policy,targets:v.targets})).rejects.toMatchObject({code:'excluded'});
  await expect(createRewardUnit(admin,{name:'Refused cycle',year,companyId:b.companyId,businessUnitId:buA,snapshotDate:today,approvedPlanVersionId:v.versionId})).rejects.toThrow('Choose an active legal employer included in this reward year.');
  expect(await owner.db.select().from(s.rewardUnit).where(eq(s.rewardUnit.id,review))).toEqual(before);
  await changeRewardCompanyExclusion(admin,{companyId:b.companyId,year,reason:'Company is taking part again',endId:id});
  expect((await rewardCompanyExclusions(admin,year))[0]).toMatchObject({id,endReason:'Company is taking part again'});
  const events=await owner.db.select({type:s.domainEvent.eventType}).from(s.domainEvent).where(eq(s.domainEvent.aggregateId,id)).orderBy(s.domainEvent.occurredAt,s.domainEvent.id);
  expect(events.map(row=>row.type).sort()).toEqual(['reward.company-excluded','reward.company-exclusion-ended']);
 });
 it('keeps scope, immutable versions, hidden counts and current-group authority separate',async()=>{
  const [departmentB]=await owner.db.insert(s.department).values({tenantId:b.tenantId,companyId:companyB,name:'Private company B department'}).returning();
  const hired=await hireEmployee(admin,{person:{fullName:'Private creator in company B',primaryEmail:'private-creator@example.test'},companyId:companyB,departmentId:departmentB.id,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  await owner.db.update(s.appUser).set({personId:hired.personId}).where(eq(s.appUser.id,admin.userId!));
  const v1=await group([{companyId:b.companyId,businessUnitId:buA},{companyId:companyB,businessUnitId:buB}]);
  await saveRewardPolicyGroup(admin,{groupId:v1.groupId,expectedRevision:1,name:v1.name,policy:v1.policy,targets:[{companyId:b.companyId,businessUnitId:buA}]});
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:`gov_${randomUUID()}`}).returning();
  await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,role:'hr_admin',companyId:b.companyId});
  const scoped={...admin,userId:user.id,personId:null,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}]} satisfies SessionContext;
  await keepCarriedRewardsAdmin(scoped);
  const history=await rewardPolicyHistory(scoped,v1.groupId);expect(history.map(row=>row.version.revision)).toEqual([2]);expect(history[0].current).toBe(true);expect(history[0].savedBy).toBeNull();
  await changeRewardCompanyExclusion(admin,{companyId:b.companyId,year,reason:'A company-year participation choice',endId:null});
  expect((await rewardCompanyExclusions(scoped,year))[0].createdBy).toBeNull();
  await group([{companyId:companyB,businessUnitId:buB}]);expect(await rewardPolicyHiddenCount(scoped)).toBe(1);
  await expect(changeRewardCompanyExclusion(scoped,{companyId:companyB,year,reason:'Unauthorized exclusion attempt',endId:null})).rejects.toBeDefined();
  expect((await rewardCompanyExclusions(scoped,year)).map(row=>row.companyId)).toEqual([b.companyId]);
  await expect(withTenant(scoped,tx=>tx.insert(s.domainEvent).values({tenantId:b.tenantId,aggregateType:'reward-company-exclusion',aggregateId:randomUUID(),eventType:'reward.company-excluded',actorType:'user',actorId:user.id,payload:{}}))).rejects.toBeDefined();
  await expect(withTenant(scoped,tx=>tx.execute(sql`update reward_company_exclusion set reason='Forbidden direct update'`))).rejects.toBeDefined();
 });
 it('waits for access/workforce custody before looking up an off-cycle parent',async()=>{
  let ready!:()=>void,release!:()=>void;
  const held=new Promise<void>(resolve=>{ready=resolve;}),finish=new Promise<void>(resolve=>{release=resolve;});
  const holder=owner.withTenant(admin,async tx=>{await tx.execute(sql`select app.access_configuration_write_lock()`);ready();await finish;});
  await held;
  const attempt=createOffcycleReview(admin,randomUUID(),{kind:'adhoc',entryIds:[randomUUID()],effectiveFrom:`${year+1}-02-01`,exceptionReason:''}).then(()=>({ok:true}),error=>({ok:false,error}));
  try{
   await expect.poll(async()=>{const [row]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from pg_stat_activity where datname=current_database() and state='active' and wait_event_type='Lock' and query like '%select app.access_configuration_write_lock()%'`);return row.n;},{timeout:5000}).toBeGreaterThan(0);
  }finally{release();await holder;}
  expect((await attempt).ok).toBe(false);
 });
 it('refuses an old repeatable-read snapshot after a new company exclusion is committed',async()=>{
  await expect(applicationClient.begin('isolation level repeatable read',async tx=>{
   await tx`select set_config('app.tenant_id',${admin.tenantId},true),set_config('app.user_id',${admin.userId!},true),set_config('app.roles','hr_admin',true),set_config('app.grants',${JSON.stringify(admin.grants??[{role:'hr_admin',companyId:null}])},true)`;
   await tx`select count(*) from reward_company_exclusion`;
   await changeRewardCompanyExclusion(admin,{companyId:b.companyId,year,reason:'Company excluded after snapshot was pinned',endId:null});
   await tx`select app.reward_policy_group_commit(NULL,0,'Stale snapshot must not save',${JSON.stringify(completeSharedRewardPolicy(year))}::jsonb,${JSON.stringify([{companyId:b.companyId,businessUnitId:buA}])}::jsonb)`;
  })).rejects.toMatchObject({code:'40001'});
 });
 it('orders versions newest first and derives archived and locked states from stored owners',async()=>{
  const v=await group();const review=await createApprovedRewardUnit(admin,{name:'Locked history cycle',year,companyId:b.companyId,businessUnitId:buA,snapshotDate:today,sharedPolicyVersionId:v.versionId});
  await owner.db.update(s.rewardUnit).set({status:'bg'}).where(eq(s.rewardUnit.id,review));
  expect((await rewardPolicyHistory(admin,v.groupId))[0]).toMatchObject({locked:true,usageCount:1});
  await saveRewardPolicyGroup(admin,{groupId:v.groupId,expectedRevision:1,name:v.name,policy:{...v.policy,standardPools:[600,100,100]},targets:[]});
  const history=await rewardPolicyHistory(admin,v.groupId);expect(history.map(row=>row.version.revision)).toEqual([2,1]);
  expect(history[0]).toMatchObject({current:true,locked:false,usageCount:0,version:{targets:[]}});expect(history[1].version.targets).toEqual(v.targets);
 });
});
