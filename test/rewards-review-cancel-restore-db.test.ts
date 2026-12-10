/** Board 6ea6a6fc (migration 8430): Cancel review, Restore, removing a review plan together with its reviews, Archived
 * reviews and the data check of reviews whose plan was removed.
 *
 * Fictional companies and people only. Each case starts from one approved annual review of the seed company with four
 * route seats held by employed people (so the cancelled-review notice has real recipients), the fixture's Group Rewards
 * seat for the administrator, and two reviewed employees. Expected values are written out, never read back from the
 * code under test. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {adminCtx,closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {configureRewardFixture,refreshRewardFixtureBudget} from './rewards-governance-fixture';
import {setRewardMember} from './rewards-access-fixture';
import {cancelRewardReview,createRewardUnit,decideRewardUnit,getRewardUnit,listRewardUnits,pendingRewardTasks,restoreRewardReview,rewardApprovalsBoard,rewardDashboard,saveRewardEntry} from '../packs/rewards/service';
import {rewardHome} from '../packs/rewards/home';
import {rewardActivity,rewardApprovalsOther,rewardReviewArchive} from '../packs/rewards/team-review';
import {rewardAnalytics} from '../packs/rewards/analytics';
import {removeRewardConfigItem,rewardConfigItemReviews} from '../packs/rewards/full-config';
import {emptyFacts} from '../packs/rewards/model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';

const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
type Actor=SessionContext&{personId:string;employmentId:string};
let b:Base,admin:SessionContext,unitId:string,buId:string;
const seats:Partial<Record<'bu'|'bg'|'ctro'|'ec',Actor>>={};
beforeAll(migrateRewardMembershipFixture,600_000);afterAll(closeAll);

/** An employed person (the Business Unit seat follows the current Business Unit assignment, so every actor is in the review's unit). */
async function person(name:string):Promise<Actor>{
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:randomUUID()+'@review-cancel.test'},companyId:b.companyId,departmentId:b.deptA,businessUnitId:buId,employmentType:'full_time',employeeCode:'RC-'+randomUUID().slice(0,6),hiredOn:`${year-2}-01-01`});
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 return{...adminCtx(b),userId,personId:hired.personId,employmentId:hired.employmentId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as Actor;
}
async function wholeGroup(role:'gr'|'ctro'|'ec'){
 const a=await person(`Fictional whole-group ${role}`);
 await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${a.userId}::uuid,${role},true,1)`);
 return a;
}
async function companyHrAdmin(companyId:string){
 const a=await person('Fictional other company HR Admin');
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:a.userId!,companyId,role:'hr_admin'});
 const r={...a,roles:['employee','hr_admin'],grants:[{role:'employee',companyId:null},{role:'hr_admin',companyId}]} as Actor;
 await keepCarriedRewardsAdmin(r);
 return r;
}
const view=()=>getRewardUnit(admin,unitId);
const unit=async(id=unitId)=>(await owner.db.execute<{status:string;revision:number;digest:string|null}>(sql`select status,revision,approved_digest as digest from reward_unit where id=${id}::uuid`))[0];
const events=(type:string,id=unitId)=>owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,id),eq(schema.domainEvent.eventType,type)));
const changes=(id=unitId)=>owner.db.execute<{action:string;reason:string;actorId:string;area:string}>(sql`select action,reason,actor_id::text as "actorId",area from reward_config_change
 where tenant_id=${b.tenantId}::uuid and subject_unit_id=${id}::uuid and action in('review-cancelled','review-restored') order by at,id`);
const allowed=async(ctx:SessionContext)=>(await withTenant(ctx,tx=>tx.execute<{ok:boolean}>(sql`select app.reward_review_cancel_allowed(${unitId}::uuid) as ok`)))[0].ok;
/** Owner-only status move for a fixture (no decision, no event): Approved / Posted without walking the whole route. */
const forceStatus=(status:string,id=unitId)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`update reward_unit set status=${status} where id=${id}::uuid`);});
async function planOf(){
 const [row]=await owner.db.execute<{group:string;version:string}>(sql`select p.group_id::text as "group",p.version_id::text as version from reward_unit_setup s
  join reward_plan_setup p on p.version_id=s.plan_version_id and p.tenant_id=s.tenant_id where s.unit_id=${unitId}::uuid`);
 return row;
}
/** The plan removed before this release (no reviews cancelled with it): one owner row, as the 8080 command writes. */
const markPlanRemoved=(group:string)=>owner.db.execute(sql`insert into reward_config_item_state(tenant_id,item_kind,item_id,state,used_by,reason,changed_by)
 values(${b.tenantId}::uuid,'plan',${group}::uuid,'archived',1,'Fictional plan removed before this release',${b.adminUserId}::uuid)`);

beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);
 const [adminPerson]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Rewards administrator',primaryEmail:'administrator@review-cancel.test'}).returning();
 await owner.db.update(schema.appUser).set({personId:adminPerson.id}).where(eq(schema.appUser.id,admin.userId!));
 admin={...admin,personId:adminPerson.id};
 await keepCarriedRewardsAdmin(admin);
 const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'RC',name:'Fictional Review Unit'}).returning();buId=bu.id;
 const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Grade 12'}).returning();
 for(const n of [1,2]){
  const hire=await hireEmployee(admin,{person:{fullName:`Fictional Reviewed Employee ${n}`,primaryEmail:`employee${n}@review-cancel.test`},companyId:b.companyId,departmentId:b.deptA,businessUnitId:bu.id,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  await owner.db.update(schema.employment).set({gradeId:grade.id,confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,hire.employmentId));
  await setCompensation(admin,{employmentId:hire.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
 }
 unitId=await createApprovedRewardUnit(admin,{name:'Fictional 2026 Annual Compensation Review',year,companyId:b.companyId,businessUnitId:bu.id,snapshotDate:today});
 for(const role of ['bu','bg','ctro','ec'] as const){
  seats[role]=await person(`Fictional ${role} approver`);
  await setRewardMember(admin,unitId,(await view()).unit.revision,seats[role]!.userId!,role);
 }
 await setRewardMember(admin,unitId,(await view()).unit.revision,admin.userId!,'payroll');
},300_000);

/** Verify both employees and submit to the BU CEO; returns the revision the review is at (a submission keeps it). */
async function submit(){
 let v=await view();
 await configureRewardFixture(admin,unitId,v.unit.revision,{...v.unit.policy,effectiveFrom:today,patActual:100,patTarget:100,ranges:{'12':[300000,500000,700000]}});
 for(const i of [0,1]){v=await view();await saveRewardEntry(admin,unitId,v.unit.revision,v.rows[i].id,v.rows[i].recommendation,{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME'});}
 await refreshRewardFixtureBudget(admin,unitId);
 const rev=(await view()).unit.revision;
 expect(await decideRewardUnit(seats.bu!,unitId,rev,'submit','Reviewed recommendations')).toBe('bg');
 return rev;
}

describe('Cancel review and Restore (6ea6a6fc)',()=>{
 it('lets Group Rewards (without HR Admin), CTRO and the company HR Admin cancel; refuses BU, EC and another company HR Admin; Restore returns the step',async()=>{
  const rev=await submit();
  expect(await unit()).toMatchObject({status:'bg',revision:rev});
  const digest=(await unit()).digest;expect(digest).toMatch(/^[0-9a-f]{64}$/);
  const gr=await wholeGroup('gr'),ctro=await wholeGroup('ctro'),ec=await wholeGroup('ec');
  const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Other Company Sdn Bhd'}).returning();
  const hrOther=await companyHrAdmin(other.id);
  // The one decider, as every surface projects it.
  expect([await allowed(gr),await allowed(ctro),await allowed(admin)]).toEqual([true,true,true]);
  expect([await allowed(seats.bu!),await allowed(seats.bg!),await allowed(ec),await allowed(hrOther)]).toEqual([false,false,false,false]);
  expect((await getRewardUnit(gr,unitId)).canCancel).toBe(true);
  expect((await getRewardUnit(seats.bg!,unitId)).canCancel).toBe(false);
  for(const refused of [seats.bu!,ec,hrOther])
   await expect(cancelRewardReview(refused,unitId,rev,'Fictional refused cancellation')).rejects.toThrow('Only Group Rewards, CTRO or the company HR Admin');
  expect(await unit()).toMatchObject({status:'bg',revision:rev});
  await expect(cancelRewardReview(gr,unitId,rev,'too short')).rejects.toThrow('at least 10 characters');
  await expect(cancelRewardReview(gr,unitId,rev-1,'Fictional stale cancellation')).rejects.toThrow('changed in another session');
  // Group Rewards without HR Admin cancels.
  const receipt=await cancelRewardReview(gr,unitId,rev,'Fictional duplicate review for this company');
  expect(receipt).toMatchObject({cancelledRevision:rev,currentRevision:rev+1,status:'withdrawn'});
  expect(await unit()).toEqual({status:'withdrawn',revision:rev+1,digest:null});
  const [cancelled]=await events('reward-unit.cancelled');
  expect(cancelled.payload).toMatchObject({fromStage:'bg',reason:'Fictional duplicate review for this company',revision:rev,priorDigest:digest,companyId:b.companyId,year,by:'gr',source:'review',
   before:{status:'bg',revision:rev},after:{status:'withdrawn',revision:rev+1}});
  expect(cancelled.actorId).toBe(gr.userId);
  await expect(cancelRewardReview(gr,unitId,rev+1,'Fictional second cancellation')).rejects.toThrow('can no longer be cancelled');
  // Restore: refused to BU and EC, then CTRO returns it to the BU CEO with its approval digest; it waits on the BU CEO again.
  for(const refused of [seats.bu!,ec])
   await expect(restoreRewardReview(refused,unitId,rev+1,'Fictional refused restore')).rejects.toThrow('Only Group Rewards, CTRO or the company HR Admin');
  const restored=await restoreRewardReview(ctro,unitId,rev+1,'Fictional cancelled by mistake');
  expect(restored).toMatchObject({restoredRevision:rev+1,currentRevision:rev+2,status:'bg'});
  expect(await unit()).toEqual({status:'bg',revision:rev+2,digest});
  const [restoredEvent]=await events('reward-unit.restored');
  expect(restoredEvent.payload).toMatchObject({toStage:'bg',reason:'Fictional cancelled by mistake',before:{status:'withdrawn',revision:rev+1},after:{status:'bg',revision:rev+2}});
  expect((await pendingRewardTasks(seats.bg!,undefined)).map(task=>task.id)).toContain(unitId);
  await expect(restoreRewardReview(ctro,unitId,rev+2,'Fictional restore of a live review')).rejects.toThrow('Only a cancelled review can be restored');
  // CTRO cancels too; the company HR Admin restores.
  await cancelRewardReview(ctro,unitId,rev+2,'Fictional CTRO stops this review');
  expect((await events('reward-unit.cancelled')).map(e=>(e.payload as {by:string}).by).sort()).toEqual(['ctro','gr']);
  await restoreRewardReview(admin,unitId,rev+3,'Fictional administrator restores it');
  expect(await unit()).toEqual({status:'bg',revision:rev+4,digest});
  // Activity's change log: every cancel and restore with who and why.
  expect((await changes()).map(r=>[r.action,r.actorId,r.reason,r.area])).toEqual([
   ['review-cancelled',gr.userId,'Fictional duplicate review for this company','plan'],['review-restored',ctro.userId,'Fictional cancelled by mistake','plan'],
   ['review-cancelled',ctro.userId,'Fictional CTRO stops this review','plan'],['review-restored',admin.userId,'Fictional administrator restores it','plan']]);
 },300_000);

 it('refuses an Approved or Posted review (on its way to payroll) and offers no Cancel there',async()=>{
  for(const status of ['approved','posted']){
   await forceStatus(status);
   const before=await unit();
   await expect(cancelRewardReview(admin,unitId,before.revision,'Fictional cancellation after approval')).rejects.toThrow('An approved review is on its way to payroll');
   expect(await unit()).toEqual(before);
   expect((await listRewardUnits(admin,[b.companyId])).find(r=>r.id===unitId)?.canCancel).toBe(false);
   expect((await getRewardUnit(admin,unitId)).canCancel).toBe(false);
  }
  expect(await events('reward-unit.cancelled')).toEqual([]);
 },300_000);

 it('takes a cancelled review off Home, Approvals, Waiting on you, Cycle readiness and Analytics, tells the waiting approvers, and logs it in Activity',async()=>{
  const rev=await submit();
  const analytics=()=>rewardAnalytics(admin,[b.companyId],{},{cycleId:'all',companyId:null,businessUnitId:null,unitId:null,groupId:null,uploaded:'include'});
  const others=()=>rewardApprovalsOther(admin,[b.companyId],{cycleId:null,others:true,liveIds:[],plan:null,stage:null,businessUnit:null,company:null,after:null,currentYear:year});
  const surfaces=async()=>({
   home:(await rewardHome(admin,[b.companyId])).rows.map(r=>r.id),
   board:(await rewardApprovalsBoard(admin,[b.companyId])).map(r=>r.id),
   list:(await others()).rows.map(r=>r.id),
   waiting:(await pendingRewardTasks(seats.bg!,undefined)).map(t=>t.id),
   readiness:(await rewardDashboard(admin,[b.companyId],null)).companies.map(c=>c.id),
   analytics:(await analytics()).units.map(u=>u.id),
  });
  expect(await surfaces()).toEqual({home:[unitId],board:[unitId],list:[unitId],waiting:[unitId],readiness:[b.companyId],analytics:[unitId]});
  await cancelRewardReview(admin,unitId,rev,'Fictional test data review');
  expect(await surfaces()).toEqual({home:[],board:[],list:[],waiting:[],readiness:[],analytics:[]});
  // The approvers waiting on it (the BU CEO seat at the BU CEO step), never the person who cancelled it.
  const [event]=await events('reward-unit.cancelled');
  const recipients=await withTenant(adminCtx(b),tx=>tx.execute<{id:string}>(sql`select r::text as id from app.reward_review_cancel_recipients(${event.id}::uuid) r`));
  expect(recipients.map(r=>r.id)).toEqual([seats.bg!.employmentId]);
  // Any other event of the review (its submission) names nobody.
  const [routed]=await events('reward-unit.routed');
  expect(await withTenant(adminCtx(b),tx=>tx.execute(sql`select r from app.reward_review_cancel_recipients(${routed.id}::uuid) r`))).toHaveLength(0);
  // Activity: who, when (the row's time) and why.
  const activity=await rewardActivity(admin,{kind:'configuration'});
  const rows=activity.rows.filter(r=>r.action==='review-cancelled');
  expect(rows.map(r=>({kind:r.kind,actorName:r.actorName,reason:r.reason}))).toEqual([{kind:'configuration',actorName:'Fictional Rewards administrator',reason:'Fictional test data review'}]);
  expect(Date.parse(rows[0].at)).toBeGreaterThan(0);
 },300_000);

 it('lists cancelled reviews read-only for Group Rewards, CTRO and EC in Archived reviews',async()=>{
  const rev=await submit();
  await cancelRewardReview(admin,unitId,rev,'Fictional merged into another review');
  const gr=await wholeGroup('gr'),ctro=await wholeGroup('ctro'),ec=await wholeGroup('ec');
  for(const [who,canRestore] of [[gr,true],[ctro,true],[ec,false]] as const){
   const read=await rewardReviewArchive(who,[b.companyId]);
   expect(read.allowed).toBe(true);
   expect(read.archived.map(r=>({id:r.id,revision:r.revision,fromStage:r.fromStage,reason:r.reason,canRestore:r.canRestore,company:r.companyId})))
    .toEqual([{id:unitId,revision:rev+1,fromStage:'bg',reason:'Fictional merged into another review',canRestore,company:b.companyId}]);
   expect(read.archived[0].cancelledAt).toBeTruthy();
  }
  // A Business Unit seat and another company's HR Admin are not shown the list.
  const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Archive Outsider Sdn Bhd'}).returning();
  expect(await rewardReviewArchive(seats.bu!,[b.companyId])).toEqual({allowed:false,archived:[],orphans:[]});
  expect(await rewardReviewArchive(await companyHrAdmin(other.id),[b.companyId])).toEqual({allowed:false,archived:[],orphans:[]});
 },300_000);
});

describe('Restore refusals and the freed company year (6ea6a6fc)',()=>{
 it('frees the company year for a new review, then refuses to restore the cancelled one over it',async()=>{
  const plan=await planOf();
  const create=()=>createRewardUnit(admin,{year,companyId:b.companyId,businessUnitId:buId,snapshotDate:today,approvedPlanVersionId:plan.version});
  // The SQL creator's refusal (the drizzle error carries it as its cause).
  const held={cause:{message:expect.stringMatching(/Company already has a review for this reward year/)}};
  await expect(create()).rejects.toMatchObject(held);
  const {revision}=await unit();
  await cancelRewardReview(admin,unitId,revision,'Fictional started from the wrong data');
  const replacement=await create();
  expect(replacement).not.toBe(unitId);
  const [year_]=await owner.db.execute<{unit:string;kind:string}>(sql`select unit_id::text as unit,kind from reward_company_year_review where tenant_id=${b.tenantId}::uuid and company_id=${b.companyId}::uuid and year=${year}`);
  expect(year_).toEqual({unit:replacement,kind:'planned'});
  await expect(restoreRewardReview(admin,unitId,revision+1,'Fictional restore over the replacement')).rejects.toThrow('Another review now exists for this company and year');
  expect((await unit()).status).toBe('withdrawn');
  // Any status but cancelled still holds the year (the replacement, a Draft).
  await expect(create()).rejects.toMatchObject(held);
 },300_000);

 it('refuses to restore a review whose review plan was removed',async()=>{
  const {revision}=await unit();
  await cancelRewardReview(admin,unitId,revision,'Fictional plan replaced this year');
  await markPlanRemoved((await planOf()).group);
  await expect(restoreRewardReview(admin,unitId,revision+1,'Fictional restore after removal')).rejects.toThrow('review plan of this review has been removed');
  expect((await unit()).status).toBe('withdrawn');
 },300_000);

 it('re-reserves an off-cycle request against the company balance and refuses when the balance no longer covers it',async()=>{
  // The annual review is posted with RM 1,000.00 of off-cycle funding; a cancelled request had reserved RM 1,500.00.
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`update reward_unit set status='posted',funding_cents='{"standard":100000,"h":0}'::jsonb where id=${unitId}::uuid`);});
  const child=randomUUID();
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`insert into reward_unit(id,tenant_id,created_by,cycle_id,company_id,business_unit_id,policy,snapshot_date,kind,parent_unit_id,offcycle,reserved_cents,status,revision)
    select ${child}::uuid,tenant_id,created_by,cycle_id,company_id,business_unit_id,policy,snapshot_date,'adhoc',id,'{}'::jsonb,'{"standard":150000,"h":0}'::jsonb,'withdrawn',3 from reward_unit where id=${unitId}::uuid`);
   await tx.execute(sql`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
    values(${b.tenantId}::uuid,'reward-unit',${child}::uuid,'reward-unit.cancelled','user',${admin.userId}::uuid,'{"fromStage":"bg","reason":"Fictional off-cycle request cancelled","priorDigest":null}'::jsonb)`);});
  await expect(restoreRewardReview(admin,child,3,'Fictional restore beyond the balance')).rejects.toThrow('off-cycle balance no longer covers this request');
  expect(await unit(child)).toMatchObject({status:'withdrawn',revision:3});
  await owner.db.execute(sql`update reward_unit set reserved_cents='{"standard":50000,"h":0}'::jsonb where id=${child}::uuid`);
  await restoreRewardReview(admin,child,3,'Fictional restore within the balance');
  expect(await unit(child)).toMatchObject({status:'bg',revision:4});
 },300_000);
});

describe('Removing a review plan with its reviews, and the data check (6ea6a6fc)',()=>{
 it('lists Drafts to cancel and Approved reviews that stay, refuses without the choice, and cancels with the plan in one transaction',async()=>{
  const plan=await planOf();
  // A second review of the same plan, already Approved · to payroll (another Business Unit).
  const [bu2]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'RC2',name:'Fictional Approved Unit'}).returning();
  const approved=randomUUID();
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`insert into reward_unit(id,tenant_id,created_by,cycle_id,company_id,business_unit_id,policy,snapshot_date,kind,status,revision)
    select ${approved}::uuid,tenant_id,created_by,cycle_id,company_id,${bu2.id}::uuid,policy,snapshot_date,'annual','approved',5 from reward_unit where id=${unitId}::uuid`);
   await tx.execute(sql`insert into reward_unit_setup(unit_id,tenant_id,plan_version_id,salary_version_id,bonus_version_id,pat_version_id)
    select ${approved}::uuid,tenant_id,plan_version_id,salary_version_id,bonus_version_id,pat_version_id from reward_unit_setup where unit_id=${unitId}::uuid`);});
  const gr=await wholeGroup('gr');
  const preview=await rewardConfigItemReviews(gr,'plan',plan.group);
  expect(preview.cancel.map(r=>({id:r.id,status:r.status,year:r.year}))).toEqual([{id:unitId,status:'draft',year}]);
  expect(preview.stay.map(r=>({id:r.id,status:r.status}))).toEqual([{id:approved,status:'approved'}]);
  expect(preview.cancelCount).toBe(1);
  // Nobody but the whole-group set-up authority sees the list.
  expect(await rewardConfigItemReviews(seats.bu!,'plan',plan.group)).toEqual({cancel:[],stay:[],cancelCount:0});
  // Without the choice the removal is refused and nothing changes.
  await expect(removeRewardConfigItem(gr,{kind:'plan',itemId:plan.group,reason:'Fictional past-year plan clean-up'})).rejects.toMatchObject({code:'reviews'});
  const removedRows=async()=>(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_config_item_state where tenant_id=${b.tenantId}::uuid and item_kind='plan' and item_id=${plan.group}::uuid`))[0].n;
  expect(await removedRows()).toBe(0);expect((await unit()).status).toBe('draft');
  // One transaction: a failure after the command leaves both the plan and its review as they were.
  await expect(withTenant(gr,async tx=>{
   const [inside]=await tx.execute<{value:{state:string;cancelled:number}}>(sql`select app.reward_config_item_remove_reviews('plan',${plan.group}::uuid,'Fictional past-year plan clean-up',true) as value`);
   expect(inside.value).toMatchObject({state:'archived',cancelled:1});
   throw new Error('Fictional failure after the removal');
  })).rejects.toThrow('Fictional failure after the removal');
  expect(await removedRows()).toBe(0);expect((await unit()).status).toBe('draft');expect(await changes()).toEqual([]);
  // With the choice: the plan is archived, its Draft cancelled with the one reason, the Approved review untouched.
  expect(await removeRewardConfigItem(gr,{kind:'plan',itemId:plan.group,reason:'Fictional past-year plan clean-up',cancelReviews:true})).toMatchObject({state:'archived',cancelled:1});
  expect(await removedRows()).toBe(1);
  expect((await unit()).status).toBe('withdrawn');expect((await unit(approved)).status).toBe('approved');
  const [event]=await events('reward-unit.cancelled');
  expect(event.payload).toMatchObject({fromStage:'draft',reason:'Fictional past-year plan clean-up',source:'plan-removed',by:'gr',companyId:b.companyId,year});
  expect((await changes()).map(r=>[r.action,r.actorId,r.reason])).toEqual([['review-cancelled',gr.userId,'Fictional past-year plan clean-up']]);
  // The draft's approvers (the Company CEO seat) are told.
  const recipients=await withTenant(adminCtx(b),tx=>tx.execute<{id:string}>(sql`select r::text as id from app.reward_review_cancel_recipients(${event.id}::uuid) r`));
  expect(recipients.map(r=>r.id)).toEqual([seats.bu!.employmentId]);
  // Restoring the plan does not restore its reviews, and the cancelled review cannot come back while the plan is removed.
  await expect(restoreRewardReview(gr,unitId,(await unit()).revision,'Fictional restore after plan removal')).rejects.toThrow('review plan of this review has been removed');
 },300_000);

 it('lists live reviews whose plan was removed in the data check, with Cancel',async()=>{
  const plan=await planOf();
  await markPlanRemoved(plan.group);
  const gr=await wholeGroup('gr');
  const before=await rewardReviewArchive(gr,[b.companyId]);
  expect(before.orphans.map(o=>({id:o.id,status:o.status,canCancel:o.canCancel,company:o.companyId}))).toEqual([{id:unitId,status:'draft',canCancel:true,company:b.companyId}]);
  expect(before.archived).toEqual([]);
  const ec=await wholeGroup('ec');
  expect((await rewardReviewArchive(ec,[b.companyId])).orphans.map(o=>[o.id,o.canCancel])).toEqual([[unitId,false]]);
  await cancelRewardReview(gr,unitId,before.orphans[0].revision,'Fictional left over from a removed plan');
  const after=await rewardReviewArchive(gr,[b.companyId]);
  expect(after.orphans).toEqual([]);
  expect(after.archived.map(a=>[a.id,a.reason,a.fromStage])).toEqual([[unitId,'Fictional left over from a removed plan','draft']]);
 },300_000);
});
