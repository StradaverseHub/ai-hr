import {historicalRewardDraft} from './rewards-historical-fixture';
import {confirmFixturePat,createApprovedRewardUnit} from './rewards-setup-fixture';
import {ensureAgentPrincipal,agentContext} from '../core/agent-principal';
import {resolveEntitlementsTx} from '../core/entitlements';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,desc,eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {updateJobGrade} from '../core/admin';
import {dispatchNotificationsFromSweep} from '../core/notifications';
import {getRewardUnit,getRewardUnitGovernance,saveRewardUnitInputs,confirmRewardGovernance,proposeRewardExemption,previewRewardSeniorMembership,saveRewardSeniorMembership,saveRewardSeniorAward,saveRewardEntry,postRewardUnit,decideRewardUnit} from '../packs/rewards/service';
import {configureRewardFixture,refreshRewardFixtureBudget,ensureRewardGovernanceFixtureSchema} from './rewards-governance-fixture';
import {createBatch,setPayrollInput,rewardPayrollProvenance} from '../packs/payroll/service';
import {emptyFacts} from '../packs/rewards/model';
import {owner,resetDb,seedBase,setModule,entitledCtx,createAppUser,closeAll,type Base} from './harness';
import {setRewardMember} from './rewards-access-fixture';
import {todayInKualaLumpur} from '../lib/hr-date';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
describe('unit inputs SQL custody, independent checks and stale snapshots',()=>{
 let b:Base,gr:SessionContext,checker:SessionContext,bu:SessionContext,ctro:SessionContext,payroll:SessionContext,unitId:string,businessUnitId:string,employeeId:string,entryId:string;
 const view=()=>getRewardUnit(gr,unitId);
 beforeAll(async()=>{
  // The ordinary harness installs the journal in its owned disposable worker database.
  await ensureRewardGovernanceFixtureSchema();
 });
 beforeEach(async()=>{
  await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');gr=await entitledCtx(b);
  const [adminPerson]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional GR doer',primaryEmail:'grdoer@fixture.test'}).returning();
  await owner.db.update(schema.appUser).set({personId:adminPerson.id}).where(eq(schema.appUser.id,gr.userId!));gr={...gr,personId:adminPerson.id};
  const [buRow]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'GOV',name:'Governance fixture'}).returning();
  businessUnitId=buRow.id;
  const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'21',name:'Grade21'}).returning();
  const hired=await hireEmployee(gr,{person:{fullName:'Fictional Senior employee',primaryEmail:'senior@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:`${year-2}-01-01`});employeeId=hired.employmentId;
  await owner.withTenant(gr,tx=>tx.update(schema.assignment).set({businessUnitId:buRow.id}).where(eq(schema.assignment.employmentId,employeeId)));
  await owner.db.update(schema.employment).set({gradeId:grade.id,confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,employeeId));
  await setCompensation(gr,{employmentId:employeeId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
  unitId=await createApprovedRewardUnit(gr,{name:'Unit governance fixture',year,companyId:b.companyId,businessUnitId:buRow.id,snapshotDate:today});
  async function actor(name:string,role:'gr'|'bu'|'ctro'|'payroll'){
   const [person]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:name,primaryEmail:name+'@fixture.test'}).returning();
   const userId=await createAppUser(b.tenantId,person.id,'employee');
   const ctx={...gr,userId,personId:person.id,roles:['employee'],grants:undefined};await setRewardMember(gr,unitId,(await view()).unit.revision,userId,role);return ctx;
  }
  checker=await actor('checker','gr');bu=await actor('bu','bu');ctro=await actor('ctro','ctro');payroll=await actor('payroll','payroll');
  const v=await view();entryId=v.rows[0].id;
  await saveRewardEntry(gr,unitId,v.unit.revision,entryId,v.rows[0].recommendation,{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME'});
  await confirmRewardGovernance(checker,unitId,(await view()).unit.revision,'selection');
 });
 afterAll(closeAll);
 const inputs={forecastCents:900000,actualCents:null,targetCents:1000000,targetMonthsBp:20000,multiplierBp:10000,branchRatings:{}};
 const companyPat={forecastCents:inputs.forecastCents,actualCents:inputs.actualCents,targetCents:inputs.targetCents,targetMonthsBp:inputs.targetMonthsBp};
 async function saveInputs(){await confirmFixturePat(gr,b.companyId,year,companyPat);}
 it('preserves an existing RM1 target and explicit zero Actual for the authorized legacy edit projection',async()=>{
  const historical=await historicalRewardDraft(gr,{name:'Preserved unit PAT',year:year-1,companyId:b.companyId,businessUnitId,snapshotDate:today,employmentId:employeeId});
  const before=await getRewardUnit(gr,historical);
  const legacy={...before.unit.policy,patActual:200,patTarget:100};
  await owner.db.update(schema.rewardUnit).set({policy:legacy}).where(eq(schema.rewardUnit.id,historical));
  expect((await getRewardUnitGovernance(gr,historical)).legacyInputs).toMatchObject({actualCents:200,targetCents:100});
  await owner.db.update(schema.rewardUnit).set({policy:{...legacy,patActual:0}}).where(eq(schema.rewardUnit.id,historical));
  expect((await getRewardUnitGovernance(gr,historical)).legacyInputs).toMatchObject({actualCents:0,targetCents:100});
  const [stored]=await owner.db.select().from(schema.rewardUnit).where(eq(schema.rewardUnit.id,historical));
  expect(stored.policy.patTarget).toBe(100);expect(stored.policy.patActual).toBe(0);
 });
 it('keeps raw PAT under GR SQL custody and gives approvers only exact pool snapshots',async()=>{
  await saveInputs();
  const grState=await getRewardUnitGovernance(gr,unitId);expect(grState.inputs?.forecastCents).toBe(900000);
  for(const actor of [bu,ctro,payroll]){
   const raw=await withTenant(actor,tx=>tx.select().from(schema.rewardGovernance).where(eq(schema.rewardGovernance.unitId,unitId)));expect(raw).toEqual([]);
   const data=await getRewardUnitGovernance(actor,unitId);expect(data.inputs).toBeNull();expect(data.legacyInputs).toBeNull();expect(data.history).toEqual([]);
   expect(data).not.toHaveProperty('forecastCents');expect(data).not.toHaveProperty('actualCents');expect(data).not.toHaveProperty('targetCents');expect(data.inputs).toBeNull();expect(data.pools.standard).toBe(grState.pools.standard);
   const projected=await getRewardUnit(actor,unitId);expect(projected.unit.policy.patActual).toBe(0);expect(projected.suggestion).toBeNull();
   expect(projected.budgets.standard).toEqual((await view()).budgets.standard);
  }
 });
 it('refuses same-user confirmation and serializes competing stale saves with one winner',async()=>{
  const governance=await getRewardUnitGovernance(gr,unitId);
  await expect(saveRewardUnitInputs(gr,unitId,governance.revision,inputs,'Try replacing independently checked company PAT')).rejects.toThrow(/read-only/);
  const attempts=await Promise.allSettled([
   saveRewardUnitInputs(gr,unitId,governance.revision,{...governance.inputs!,multiplierBp:9000},'First concurrent budget update'),
   saveRewardUnitInputs(gr,unitId,governance.revision,{...governance.inputs!,multiplierBp:8000},'Second concurrent budget update'),
  ]);
  expect(attempts.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(attempts.filter(x=>x.status==='rejected')).toHaveLength(1);
  // Board 60f1fdcd: the exemption is active when Group Rewards saves it; a repeated activation changes nothing.
  await proposeRewardExemption(gr,unitId,(await view()).unit.revision,'Signed reason for the budget exemption');
  expect((await getRewardUnitGovernance(gr,unitId)).exemption?.confirmedBy).toBe(gr.userId);
  await confirmRewardGovernance(checker,unitId,(await view()).unit.revision,'exemption');expect((await getRewardUnitGovernance(gr,unitId)).exemption?.confirmedBy).toBe(gr.userId);
 });
 it('makes Senior selection and amounts active on save by the same Group Rewards person, retaining prior evidence',async()=>{
  const v=await view(),selection={employmentIds:[employeeId],adoptLegacy:false},preview=await previewRewardSeniorMembership(gr,unitId,v.unit.revision,selection);
  await saveRewardSeniorMembership(gr,unitId,v.unit.revision,selection,preview.digest);
  expect((await getRewardUnitGovernance(gr,unitId)).selection?.confirmedBy).toBe(gr.userId);
  expect((await getRewardUnitGovernance(ctro,unitId)).senior).toEqual([]);
  const verified=await view();await saveRewardEntry(gr,unitId,verified.unit.revision,entryId,verified.rows[0].recommendation,{...verified.rows[0].facts,reviewed:true});
  await saveRewardSeniorAward(gr,unitId,(await view()).unit.revision,{entryId,newBasicCents:550000,incrementBp:null,bonusCents:123400,approvalReference:'OFFLINE-1',approvalDate:today,reason:'Signed offline approval recorded',evidence:[]});
  const privileged=await getRewardUnitGovernance(ctro,unitId);expect(privileged.senior[0].award).toMatchObject({newBasicCents:550000,bonusCents:123400,confirmedBy:gr.userId});
  const restricted=await getRewardUnitGovernance(bu,unitId);expect(restricted.senior[0].award).toBeNull();expect(restricted.totals).toBeNull();
  const privateRows=await withTenant(payroll,tx=>tx.select().from(schema.rewardSeniorAward).where(eq(schema.rewardSeniorAward.unitId,unitId)));expect(privateRows).toEqual([]);
  await expect(withTenant(payroll,tx=>tx.execute(sql`select app.reward_senior_awards_for_post(${unitId}::uuid)`))).rejects.toMatchObject({cause:{code:'42501',message:expect.stringContaining('posting authority')}});
 });
 it('refuses a Senior award after the live grade code changes under the same grade UUID',async()=>{
  const v=await view(),selection={employmentIds:[employeeId],adoptLegacy:false},preview=await previewRewardSeniorMembership(gr,unitId,v.unit.revision,selection);
  await saveRewardSeniorMembership(gr,unitId,v.unit.revision,selection,preview.digest);
  // Board 60f1fdcd: an award is active when saved, so the live-source check runs at save.
  const gradeId=(await view()).rows[0].source.gradeId!;
  await updateJobGrade(gr,{id:gradeId,name:'Changed fictional grade',code:'JG12'});
  await expect(saveRewardSeniorAward(gr,unitId,(await view()).unit.revision,{entryId,newBasicCents:550000,incrementBp:null,bonusCents:123400,approvalReference:'SIGNED-AFTER-GRADE-EDIT',approvalDate:today,reason:'Checked signed offline approval retained',evidence:[]})).rejects.toThrow(/changed after the snapshot/);
  expect((await getRewardUnitGovernance(gr,unitId)).senior[0].award).toBeNull();
 });
 it('dispatches a private status-neutral notice when a final pool is downgraded to Not set',async()=>{
  await setModule(b.tenantId,'notifications','active');
  const [hq]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional HQ pool reviewer company'}).returning();
  const [department]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:hq.id,name:'Fictional HQ Rewards'}).returning();
  const recipient=await hireEmployee(gr,{person:{fullName:'Fictional HQ pool notice reviewer',primaryEmail:'pool-notice@fixture.test'},companyId:hq.id,departmentId:department.id,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  const userId=await createAppUser(b.tenantId,recipient.personId,'employee');await setRewardMember(gr,unitId,(await view()).unit.revision,userId,'gr');
  expect(hq.id).not.toBe(b.companyId);
  const other=await seedBase(),otherAdmin=await entitledCtx(other);
  const foreignRecipients=await withTenant(otherAdmin,tx=>tx.execute(sql`select app.reward_pool_notification_recipients(${unitId}::uuid)`));expect(foreignRecipients).toEqual([]);
  await confirmFixturePat(gr,b.companyId,year,{...companyPat,actualCents:1000000});
  const enabled=await entitledCtx(b),system:SessionContext={tenantId:b.tenantId,roles:['hr_admin'],entitlements:enabled.entitlements};
  await dispatchNotificationsFromSweep(system,owner);
  await confirmFixturePat(gr,b.companyId,year,{...companyPat,targetCents:null,forecastCents:null,actualCents:null});
  expect((await getRewardUnitGovernance(gr,unitId)).poolStatus).toBe('not-set');
  const [event]=await owner.db.select().from(schema.domainEvent)
   .where(and(eq(schema.domainEvent.aggregateId,unitId),eq(schema.domainEvent.eventType,'reward-unit.final-pool-changed')))
   .orderBy(desc(schema.domainEvent.sequence)).limit(1);
  await dispatchNotificationsFromSweep(system,owner);
  const notices=await owner.db.select().from(schema.notification).where(and(eq(schema.notification.sourceEventId,event.id),eq(schema.notification.recipientEmploymentId,recipient.employmentId)));
  expect(notices).toHaveLength(1);expect(notices[0]).toMatchObject({kind:'rewards.final-pool-changed',title:'Rewards pool updated',linkPath:`/rewards/${unitId}#unit-governance`});
  expect(notices[0].body).toContain('pool or its status');expect(notices[0].body).not.toMatch(/final|900000|1000000/i);
  expect(event.payload).toEqual({recalculationRequired:true,privateHistory:true});
  expect((await dispatchNotificationsFromSweep(system,owner)).created).toBe(0);
  await owner.db.update(schema.employment).set({terminatedOn:today}).where(eq(schema.employment.id,recipient.employmentId));
  const remaining=await withTenant(gr,tx=>tx.execute<{id:string}>(sql`select app.reward_pool_notification_recipients(${unitId}::uuid) as id`));
  expect(remaining.map(row=>row.id)).not.toContain(recipient.employmentId);
 });
 it('invalidates public budget evidence after eligibility changes rather than exposing PAT or silently using a stale pool',async()=>{
  await saveInputs();const v=await view();await saveRewardEntry(gr,unitId,v.unit.revision,entryId,v.rows[0].recommendation,{...v.rows[0].facts,performance:'OU'});
  expect((await view()).flags).toContainEqual(expect.objectContaining({code:'PAT-STALE',severity:'block'}));
 });
 it('denies no-seat callers and named agents, including a restricted physical table owner',async()=>{
  await saveInputs();
  const [outsiderPerson]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'No-seat fictional caller',primaryEmail:'noseat@fixture.test'}).returning();
  const outsiderUser=await createAppUser(b.tenantId,outsiderPerson.id,'employee');
  const outsider:SessionContext={...gr,userId:outsiderUser,personId:outsiderPerson.id,roles:['employee'],grants:undefined};
  const snapshots=await withTenant(outsider,tx=>tx.select().from(schema.rewardGovernancePublic).where(eq(schema.rewardGovernancePublic.unitId,unitId)));expect(snapshots).toEqual([]);
  const agentId=await ensureAgentPrincipal(owner.db,b.tenantId),entitlements=await owner.db.transaction(tx=>resolveEntitlementsTx(tx,b.tenantId));
  const agent=agentContext(b.tenantId,agentId,entitlements);
  await expect(saveRewardUnitInputs(agent,unitId,(await view()).unit.revision,inputs,'Agent must not write private PAT')).rejects.toThrow();
  // The restricted owner role, its ai_hr_app membership and the table ownership exist only inside this one
  // transaction, which is always rolled back. Roles are cluster-wide: a committed GRANT ai_hr_app would be seen
  // by every other test file in the same CI batch (the draft-discard role fixture requires ai_hr_app's exact
  // membership graph), so the membership is never committed. The membership is kept because it is what makes the
  // application's row policies apply to the physical owner; without it the empty result would prove less.
  class RollbackRestrictedOwner extends Error {}
  try{
   await owner.db.transaction(async tx=>{
    await tx.execute(sql`DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='aihr_test_rewards_owner') THEN CREATE ROLE aihr_test_rewards_owner NOLOGIN NOSUPERUSER NOBYPASSRLS INHERIT; END IF; END $$`);
    await tx.execute(sql`GRANT ai_hr_app TO aihr_test_rewards_owner`);
    await tx.execute(sql`ALTER TABLE reward_governance OWNER TO aihr_test_rewards_owner`);
    await tx.execute(sql`ALTER TABLE reward_senior_award OWNER TO aihr_test_rewards_owner`);
    for(const actor of [outsider,agent]){
     await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id',${actor.userId??''},true),set_config('app.roles','employee',true),set_config('app.grants','[]',true),set_config('app.agent_principal_id',${actor.agent?.principalId??''},true)`);
     await tx.execute(sql`SET LOCAL ROLE aihr_test_rewards_owner`);
     expect(await tx.select().from(schema.rewardGovernance).where(eq(schema.rewardGovernance.unitId,unitId))).toEqual([]);
     expect(await tx.select().from(schema.rewardSeniorAward).where(eq(schema.rewardSeniorAward.unitId,unitId))).toEqual([]);
     await tx.execute(sql`RESET ROLE`);
    }
    throw new RollbackRestrictedOwner();
   });
  }catch(error){
   if(!(error instanceof RollbackRestrictedOwner))throw error;
  }finally{
   // Belt and braces: a role left by an older run of this file is removed (dropping it removes its memberships).
   await owner.db.execute(sql`DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='aihr_test_rewards_owner') THEN DROP ROLE aihr_test_rewards_owner; END IF; EXCEPTION WHEN dependent_objects_still_exist THEN RAISE WARNING 'aihr_test_rewards_owner still owns objects'; END $$`);
  }
  const [left]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from pg_auth_members m join pg_roles p on p.oid=m.roleid join pg_roles c on c.oid=m.member where p.rolname='ai_hr_app' and c.rolname='aihr_test_rewards_owner'`);expect(left.n).toBe(0);
  const [tableOwners]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from pg_tables where tablename in ('reward_governance','reward_senior_award') and tableowner='aihr_test_rewards_owner'`);expect(tableOwners.n).toBe(0);
  const [role]=await owner.db.execute<{canAssume:boolean}>(sql`select pg_has_role('ai_hr_app','ai_hr_rewards_post_reader','MEMBER') as "canAssume"`);expect(role.canAssume).toBe(false);
 });

 it('posts confirmed Senior amounts once through the dedicated reader, preserving unrelated input and historical provenance',async()=>{
  const actors:Record<string,SessionContext>={bu,ctro,gr};
  for(const role of ['bg','ec'] as const){
   const [person]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional '+role+' approver',primaryEmail:role+'-positive@fixture.test'}).returning();
   const userId=await createAppUser(b.tenantId,person.id,'employee'),actor={...gr,userId,personId:person.id,roles:['employee'],grants:undefined};
   await setRewardMember(gr,unitId,(await view()).unit.revision,userId,role);actors[role]=actor;
  }
  const [postingPerson]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Payroll administrator without GR',primaryEmail:'payroll-admin@fixture.test'}).returning();
  const postingUser=await createAppUser(b.tenantId,postingPerson.id,'hr_admin');
  const postingActor:SessionContext={...gr,userId:postingUser,personId:postingPerson.id,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]};
  await keepCarriedRewardsAdmin(postingActor);
  await setRewardMember(gr,unitId,(await view()).unit.revision,postingUser,'payroll');
  // The payroll seat beside the whole-group HR Admin (Rewards) grant the administrator holds (8890).
  expect((await getRewardUnit(postingActor,unitId)).roles).toEqual(['hr_admin','payroll']);
  let v=await view();await configureRewardFixture(gr,unitId,v.unit.revision,{...v.unit.policy,effectiveFrom:today,patActual:1000000,patTarget:1000000});
  v=await view();const selection={employmentIds:[employeeId],adoptLegacy:false},preview=await previewRewardSeniorMembership(gr,unitId,v.unit.revision,selection);
  await saveRewardSeniorMembership(gr,unitId,v.unit.revision,selection,preview.digest);await confirmRewardGovernance(checker,unitId,(await view()).unit.revision,'selection');
  v=await view();await saveRewardEntry(gr,unitId,v.unit.revision,entryId,v.rows[0].recommendation,{...v.rows[0].facts,reviewed:true});await refreshRewardFixtureBudget(gr,unitId);
  await saveRewardSeniorAward(gr,unitId,(await view()).unit.revision,{entryId,newBasicCents:550000,incrementBp:null,bonusCents:123400,approvalReference:'SIGNED-OFFLINE',approvalDate:today,reason:'Signed offline approval independently retained',evidence:[]});
  await confirmRewardGovernance(checker,unitId,(await view()).unit.revision,'award',entryId);
  const revision=(await view()).unit.revision;await decideRewardUnit(bu,unitId,revision,'submit','Reviewed the checked Senior decision');
  for(const role of ['bg','gr','ctro','ec'])await decideRewardUnit(actors[role],unitId,revision,'approve','Reviewed and accepted the decision');
  const direct=await withTenant(postingActor,tx=>tx.select().from(schema.rewardSeniorAward).where(eq(schema.rewardSeniorAward.unitId,unitId)));expect(direct).toEqual([]);
  const [bounded]=await withTenant(postingActor,tx=>tx.execute<{awards:Record<string,unknown>}>(sql`select app.reward_senior_awards_for_post(${unitId}::uuid) as awards`));
  expect(bounded.awards[entryId]).toMatchObject({newBasicCents:550000,bonusCents:123400});expect(JSON.stringify(bounded)).not.toMatch(/PAT|evidence|SIGNED-OFFLINE|approvalReference/);
  await setModule(b.tenantId,'payroll','active');const {batchId}=await createBatch(gr,{companyId:b.companyId,payPeriod:today.slice(0,7)});
  await setPayrollInput(gr,{batchId,employmentId:employeeId,overtimeAmount:123,bonusAmount:55,tp1Deduction:44,zakat:9});
  const gradeId=(await view()).rows[0].source.gradeId!;
  await updateJobGrade(gr,{id:gradeId,name:'Changed fictional grade',code:'JG12'});
  await expect(postRewardUnit(postingActor,unitId,revision,batchId)).rejects.toThrow(/grade changed/);
  const [unchanged]=await owner.db.select().from(schema.payrollInput).where(eq(schema.payrollInput.batchId,batchId));expect(unchanged.bonusAmount).toBe('55.00');expect(unchanged.rewardProvenance).toEqual([]);
  const compensationBeforeRetry=await owner.db.select().from(schema.compensation).where(eq(schema.compensation.employmentId,employeeId));expect(compensationBeforeRetry.filter(row=>row.validTo===null&&row.supersededAt===null).map(row=>row.basicSalary)).toEqual(['5000.00']);
  expect((await view()).unit.status).toBe('approved');
  await updateJobGrade(gr,{id:gradeId,name:'Restored fictional grade',code:'JG21'});
  await expect(postRewardUnit(postingActor,unitId,revision,batchId)).resolves.toMatchObject({alreadyPosted:false});
  await expect(postRewardUnit(postingActor,unitId,revision,batchId)).resolves.toMatchObject({alreadyPosted:true});
  const [input]=await owner.db.select().from(schema.payrollInput).where(eq(schema.payrollInput.batchId,batchId));
  expect(input).toMatchObject({overtimeAmount:'123.00',bonusAmount:'1289.00',tp1Deduction:'44.00',zakat:'9.00'});
  expect(input.rewardProvenance).toEqual([{unitId,entryId,revision,plan:'Senior plan',confirmedBy:gr.userId,confirmedAt:expect.any(String),historicalOnly:true}]);
  const [{sources}]=await rewardPayrollProvenance(postingActor,batchId);expect(sources).toEqual(input.rewardProvenance);
  const compensations=await owner.db.select().from(schema.compensation).where(eq(schema.compensation.employmentId,employeeId));expect(compensations.filter(row=>row.basicSalary==='5500.00')).toHaveLength(1);
  // A subsequent manual change does not convert a historical source reference into a claim that the
  // current bonus still equals the checked award.
  await setPayrollInput(gr,{batchId,employmentId:employeeId,overtimeAmount:123,bonusAmount:2000,tp1Deduction:44,zakat:9});
  expect((await rewardPayrollProvenance(postingActor,batchId))[0].sources[0].historicalOnly).toBe(true);
 });

});
