/** Board 44c00a5d: full Rewards set-up rights for Group Rewards, CTRO and HR Admin for the whole group, on the real
 * database. Owns the test of app.reward_full_config_admin() (migration 8050) and its wiring (8070) and the delete /
 * archive / restore infrastructure and draft review delete (8080):
 *  - the predicate: whole-group Group Rewards / CTRO grants and group administrators hold it; a company-scoped setup
 *    grant, a company HR Admin, a review seat, View as and an archived login do not; another tenant's grant never counts;
 *  - every wired authority admits a whole-group CTRO for every company and keeps a company HR Admin bounded;
 *  - the last-holder guard, the whole-group role change log and the change-log recipients (never the actor);
 *  - delete an unused item, archive an item a review past Draft uses (with its count), restore, the reason, the
 *    change-log rows, a refused new binding of a removed item, and tenant isolation;
 *  - draft review delete by a whole-group CTRO, with a reason, logged.
 * Fictional data only. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {adminCtx,closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {historicalRewardDraft} from './rewards-historical-fixture';
import {establishRewardMembership,migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {deleteRewardReview} from '../packs/rewards/maintenance';
import {previewRewardSourceRefresh,saveRewardSourceRefresh,getRewardSeniorMembership,previewRewardSeniorMembership,saveRewardSeniorMembership} from '../packs/rewards/service';
import {rewardCycleDataCheck} from '../packs/rewards/data-check';
import {rewardFullConfigAdminTx,removeRewardConfigItem,restoreRewardConfigItem,rewardConfigItemRemoval,rewardConfigItemUsage,RewardConfigItemError} from '../packs/rewards/full-config';
import {rewardRulesPage} from '../packs/rewards/limit-controls';
import {rewardMenuDestinations,rewardNavigation} from '../packs/rewards/access-policy';
import {pgSqlState} from '../lib/db-error';
import {todayInKualaLumpur} from '../lib/hr-date';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';

const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
let b:Base;
beforeAll(migrateRewardMembershipFixture,600_000);afterAll(closeAll);
// Board 6b85f06a (8890): Security Center roles give no Rewards access. The "group administrator" and "company HR Admin"
// actors below hold the HR Admin (Rewards) grants the 8890 carry-over keeps for them (test/helpers/rewards-owner.ts).
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');await keepCarriedRewardsAdmin(adminCtx(b));});

type Actor=SessionContext&{personId:string;employmentId:string};
async function person(name:string,base=b):Promise<Actor>{
 const hired=await hireEmployee(adminCtx(base),{person:{fullName:name,primaryEmail:randomUUID()+'@full-config.test'},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',employeeCode:'FC-'+randomUUID().slice(0,6),hiredOn:'2024-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,'employee');
 return{...adminCtx(base),userId,personId:hired.personId,employmentId:hired.employmentId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as Actor;
}
const groupGrant=(base:Base,userId:string,role:'gr'|'ctro'|'ec')=>owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${base.tenantId}::uuid,${userId}::uuid,${role},true,1)`);
async function wholeGroup(role:'gr'|'ctro'|'ec',name=`Fictional whole-group ${role}`,base=b){const a=await person(name,base);await groupGrant(base,a.userId!,role);return a;}
async function companyHrAdmin(companyId:string,name='Fictional company HR Admin'){
 const a=await person(name);await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:a.userId!,companyId,role:'hr_admin'});
 const ctx={...a,roles:['employee','hr_admin'],grants:[{role:'employee',companyId:null},{role:'hr_admin',companyId}]} as Actor;
 await keepCarriedRewardsAdmin(ctx);return ctx;
}
const one=async<T>(ctx:SessionContext,statement:ReturnType<typeof sql>)=>(await withTenant(ctx,tx=>tx.execute<{v:T}>(statement)))[0].v;
const full=(ctx:SessionContext)=>withTenant(ctx,rewardFullConfigAdminTx);
async function otherCompany(name='Fictional second company'){const [c]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:name}).returning();return c.id;}
async function errorOf(promise:Promise<unknown>){return promise.then(()=>null,error=>error as Error);}

describe('app.reward_full_config_admin() (8050) and its wiring (8070)',()=>{
 it('holds for whole-group Group Rewards, CTRO and group administrators only',async()=>{
  const gr=await wholeGroup('gr'),ctro=await wholeGroup('ctro'),ec=await wholeGroup('ec');
  const setupGr=await person('Fictional company setup Group Rewards');
  await owner.db.execute(sql`insert into reward_setup_grant(tenant_id,user_id,company_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${setupGr.userId}::uuid,${b.companyId}::uuid,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional company-scoped setup authority')`);
  const hrA=await companyHrAdmin(b.companyId),plain=await person('Fictional employee');
  expect([await full(gr),await full(ctro),await full(adminCtx(b))]).toEqual([true,true,true]);
  expect([await full(ec),await full(setupGr),await full(hrA),await full(plain)]).toEqual([false,false,false,false]);
  // An inactive grant, an archived login and View as all refuse. (df0567ea: another Group Rewards keeps the role held.)
  await wholeGroup('gr','Fictional second Group Rewards');
  await owner.db.execute(sql`update reward_group_role_grant set active=false where user_id=${gr.userId}::uuid`);
  expect(await full(gr)).toBe(false);
  await owner.db.update(schema.appUser).set({archivedAt:new Date()}).where(eq(schema.appUser.id,ctro.userId!));
  expect(await full(ctro)).toBe(false);
  const viewer=await wholeGroup('ctro','Fictional viewing CTRO');
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`insert into reward_access_view_session(tenant_id,viewer_id,target_id) values(${b.tenantId}::uuid,${viewer.userId}::uuid,${plain.userId}::uuid)`);});
  expect(await full(viewer)).toBe(false);
  // Another tenant's whole-group grant never reaches this tenant, and this tenant's never reaches it.
  const b2=await seedBase();await setModule(b2.tenantId,'rewards','active');
  const foreign=await wholeGroup('ctro','Fictional foreign CTRO',b2);
  expect(await full(foreign)).toBe(true);
  expect(await full({...foreign,tenantId:b.tenantId})).toBe(false);
 },120_000);

 it('admits a whole-group CTRO to every set-up authority for every company, and keeps a company HR Admin bounded',async()=>{
  const ctro=await wholeGroup('ctro'),second=await otherCompany(),hrA=await companyHrAdmin(b.companyId);
  const authority=(ctx:SessionContext,company:string)=>withTenant(ctx,async tx=>(await tx.execute<Record<string,unknown>>(sql`select
    app.reward_config_editor(${company}::uuid) as editor,app.reward_config_editor(null) as "groupEditor",
    coalesce(app.reward_cycle_readiness_allowed(),false) as readiness,coalesce(app.reward_org_edit_allowed(),false) as org,
    app.reward_limit_controls_access() as limits,coalesce(app.reward_history_upload_authorized(${company}::uuid),false) as history,
    app.reward_role_permission_immediate() as grid,app.reward_page_grant_writer(${company}::uuid) as "pageGrant",
    app.reward_setup_page_allowed(${company}::uuid,'pat.manage','manage') as pat,app.reward_config_page_allowed(null,'salary.view','manage') as salary,
    app.reward_actor_page_level('datacentre.view') as "dataCentre",app.reward_actor_page_level('approvalmatrix.view') as "approvalMatrix"`))[0]);
  for(const company of [b.companyId,second])expect(await authority(ctro,company)).toEqual({editor:true,groupEditor:true,readiness:true,org:true,limits:'edit',history:true,grid:true,pageGrant:true,pat:true,salary:true,dataCentre:'full',approvalMatrix:'full'});
  // The company HR Admin edits its own company only and opens no group-wide page.
  expect(await authority(hrA,b.companyId)).toMatchObject({editor:true,groupEditor:false,readiness:false,org:false,limits:null,history:false,grid:false,pageGrant:false,salary:false});
  expect(await authority(hrA,second)).toMatchObject({editor:false,pat:false});
  // The menu follows the predicate: the whole-group CTRO sees the Configuration lines.
  const menu=await rewardMenuDestinations(ctro);
  for(const href of ['/admin/rewards/organisation','/admin/rewards/data-centre','/admin/rewards/budgets-limits','/admin/rewards/eligibility','/admin/rewards/exemptions','/admin/rewards/approval-matrix','/admin/rewards/cycle-readiness'])
   expect(menu,href).toContain(href);
  expect(await rewardNavigation(ctro)).toEqual(expect.arrayContaining(['/rewards/history-upload','/admin/rewards/salary-structures','/admin/rewards/access']));
  // An unscoped employee gets nothing.
  expect(await rewardMenuDestinations(await person('Fictional plain employee'))).not.toContain('/admin/rewards/organisation');
 },120_000);

 it('keeps the fixed rules fixed: own line, approval order and no salary reduction stay locked on the grid',async()=>{
  const ctro=await wholeGroup('ctro');
  const locked=await withTenant(ctro,async tx=>(await tx.execute<Record<string,boolean>>(sql`select
    app.reward_role_permission_locked('gr','review.decide') as "approvalOrder",app.reward_role_permission_locked('ctro','review.decide') as "ctroStep",
    app.reward_role_default_level('hr_admin','review.decide') as "hrAdminStep",app.reward_role_permission_locked('ctro','salary.view') as "alwaysFull",
    app.reward_role_level_options('hr_admin','access.manage') as options`))[0]);
  expect(locked).toEqual({approvalOrder:true,ctroStep:true,hrAdminStep:'none',alwaysFull:true,options:['full']});
  // The own-line governance row is not a cell anyone can write, including the three roles.
  const own=await errorOf(withTenant(adminCtx(b),tx=>tx.execute(sql`insert into reward_role_permission(tenant_id,role,capability,level,allowed,changed_by,reason) values(app.current_tenant_id(),'bu','own.never','none',false,app.current_user_id(),'Raw own-line write attempt')`)));
  expect(own).not.toBeNull();
  const narrow=await errorOf(withTenant(adminCtx(b),tx=>tx.execute(sql`insert into reward_role_permission(tenant_id,role,capability,level,allowed,changed_by,reason) values(app.current_tenant_id(),'hr_admin','datacentre.view','none',false,app.current_user_id(),'Raw narrowing of an always-Full cell')`)));
  expect(pgSqlState(narrow)).toBe('42501');
 },60_000);

 // Board df0567ea (8120) extends this guard to one rule per role, with dates: the last current live holder of Group
 // Rewards, CTRO or HR Admin cannot be switched off or ended, whoever else holds another role.
 it('refuses to end the last current holder of a role, and logs whole-group role changes with the reason',async()=>{
  const gr=await wholeGroup('gr'),second=await wholeGroup('gr','Fictional second Group Rewards');
  // Two Group Rewards holders: revoking one is allowed, and logged once.
  const revoked=await withTenant(adminCtx(b),tx=>tx.execute<{r:number}>(sql`select app.reward_save_group_role(${gr.userId}::uuid,'gr',false,1,'Fictional revocation for the last-holder check') as r`));
  expect(revoked[0].r).toBe(2);
  const log=await owner.db.execute<{area:string;action:string;item_id:string;reason:string;actor_id:string;summary:{lines:{before:string;after:string}[]}}>(sql`select area,action,item_id::text,reason,actor_id::text,summary from reward_config_change where tenant_id=${b.tenantId}::uuid and area='group_role'`);
  expect(log.map(r=>[r.action,r.item_id,r.reason,r.actor_id])).toEqual([['revoked',gr.userId,'Fictional revocation for the last-holder check',b.adminUserId]]);
  expect(log[0].summary.lines[0]).toMatchObject({before:expect.stringMatching(/^Active/),after:expect.stringMatching(/^Revoked/)});
  // The last current Group Rewards stays, even with a live group administrator and a live CTRO.
  await groupGrant(b,(await person('Fictional CTRO holder')).userId!,'ctro');
  const message=(error:unknown)=>String((error as {cause?:{message?:string}}).cause?.message??error);
  const refused=await errorOf(owner.db.execute(sql`update reward_group_role_grant set active=false where user_id=${second.userId}::uuid and role='gr'`));
  expect(pgSqlState(refused)).toBe('42501');expect(message(refused)).toMatch(/reward-last-full-config-holder: gr/);
  const ended=await errorOf(owner.db.execute(sql`update reward_group_role_grant set valid_to=${today}::date-1 where user_id=${second.userId}::uuid and role='gr'`));
  expect(message(ended)).toMatch(/reward-last-full-config-holder: gr/);
  // A holder whose login has already ended is no loss.
  await owner.db.update(schema.appUser).set({archivedAt:new Date()}).where(eq(schema.appUser.id,second.userId!));
  await owner.db.execute(sql`update reward_group_role_grant set active=false where user_id=${second.userId}::uuid and role='gr'`);
 },120_000);

 it('shows the Rules page as editable for the full set-up authority only',async()=>{
  const gr=await entitledCtx(b),[bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'FC',name:'Fictional rules unit'}).returning();
  const subject=await hireEmployee(gr,{person:{fullName:'Fictional rules reviewee',primaryEmail:randomUUID()+'@full-config.test'},companyId:b.companyId,departmentId:b.deptA,businessUnitId:bu.id,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  await setCompensation(gr,{employmentId:subject.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
  await owner.db.update(schema.employment).set({confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,subject.employmentId));
  await createApprovedRewardUnit(gr,{name:'Fictional rules review',year,companyId:b.companyId,businessUnitId:bu.id,snapshotDate:today});
  // A whole-group CTRO without any review seat reads every cycle and may edit.
  const ctro=await wholeGroup('ctro');
  const page=await rewardRulesPage(ctro,null);
  expect(page?.edit).toBe(true);expect(page?.cycle.year).toBe(year);
  expect(await rewardRulesPage(await person('Fictional rules outsider'),null)).toBeNull();
 },180_000);
});

describe('Deleting safely (8080)',()=>{
 async function approvedUnit(){
  const gr=await entitledCtx(b),[bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'FD',name:'Fictional delete unit'}).returning();
  const subject=await hireEmployee(gr,{person:{fullName:'Fictional delete reviewee',primaryEmail:randomUUID()+'@full-config.test'},companyId:b.companyId,departmentId:b.deptA,businessUnitId:bu.id,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  await setCompensation(gr,{employmentId:subject.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
  await owner.db.update(schema.employment).set({confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,subject.employmentId));
  const unitId=await createApprovedRewardUnit(gr,{name:'Fictional delete review',year,companyId:b.companyId,businessUnitId:bu.id,snapshotDate:today});
  const [binding]=await owner.db.execute<{library:string;plan:string;pat:string}>(sql`select v.library_id::text as library,p.group_id::text as plan,s.pat_version_id::text as pat
   from reward_unit_setup s join reward_library_version v on v.id=s.salary_version_id join reward_plan_setup p on p.version_id=s.plan_version_id and p.tenant_id=s.tenant_id where s.unit_id=${unitId}::uuid`);
  return{unitId,...binding};
 }
 const changes=(area?:string)=>owner.db.execute<{area:string;action:string;item_id:string;reason:string;actor_id:string;restored_from:string|null;high_impact:boolean}>(sql`select area,action,item_id::text,reason,actor_id::text,restored_from,high_impact from reward_config_change where tenant_id=${b.tenantId}::uuid and action in('deleted','archived','restored','review-deleted') ${area?sql`and area=${area}`:sql``} order by at,id`);

 it('deletes an unused library, archives the plan, library and PAT a released review uses (with its count), and restores',async()=>{
  const {unitId,library,plan,pat}=await approvedUnit();
  const ctro=await wholeGroup('ctro');
  // While the review is a draft nothing counts as used: the unused second library is deleted outright.
  const [spare]=await owner.db.execute<{id:string}>(sql`insert into reward_library(tenant_id,kind,name,year,created_by) values(${b.tenantId}::uuid,'bonus','Fictional spare bonus',${year},${b.adminUserId}::uuid) returning id::text`);
  expect(await rewardConfigItemUsage(ctro,'library',spare.id)).toBe(0);
  expect(await removeRewardConfigItem(ctro,{kind:'library',itemId:spare.id,reason:'Fictional duplicate structure'})).toEqual({state:'deleted',usedBy:0,label:`Fictional spare bonus ${year}`});
  // The review moves past Draft: its library, plan and PAT are archived, not deleted.
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`update reward_unit set status='bg' where id=${unitId}::uuid`);});
  expect(await rewardConfigItemUsage(ctro,'library',library)).toBe(1);
  expect(await removeRewardConfigItem(ctro,{kind:'library',itemId:library,reason:'Fictional replaced by a revised item'})).toMatchObject({state:'archived',usedBy:1});
  // 6ea6a6fc: the plan's review is live (BU CEO step), so the plan goes only together with cancelling it.
  await expect(removeRewardConfigItem(ctro,{kind:'plan',itemId:plan,reason:'Fictional replaced by a revised item'})).rejects.toMatchObject({code:'reviews'});
  expect(await removeRewardConfigItem(ctro,{kind:'plan',itemId:plan,reason:'Fictional replaced by a revised item',cancelReviews:true})).toMatchObject({state:'archived',usedBy:1,cancelled:1});
  expect(await removeRewardConfigItem(ctro,{kind:'pat',itemId:pat,reason:'Fictional replaced by a revised item'})).toMatchObject({state:'archived',usedBy:1});
  // The review keeps the version it used.
  const [kept]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_unit_setup s join reward_library_version v on v.id=s.salary_version_id where s.unit_id=${unitId}::uuid and v.library_id=${library}::uuid`);
  expect(kept.n).toBe(1);
  // The page read: hidden ids and the removed list for the full set-up authority; a company HR Admin sees no list.
  const read=await rewardConfigItemRemoval(ctro,'library');
  expect(read.allowed).toBe(true);expect([...read.removedIds].sort()).toEqual([library,spare.id].sort());
  expect(read.removed.map(r=>[r.itemId,r.state,r.usedBy])).toEqual(expect.arrayContaining([[library,'archived',1],[spare.id,'deleted',0]]));
  const hrA=await companyHrAdmin(b.companyId);
  expect((await rewardConfigItemRemoval(hrA,'library')).removed).toEqual([]);
  // Refusals: a short reason, the company HR Admin, removing twice.
  await expect(removeRewardConfigItem(ctro,{kind:'library',itemId:spare.id,reason:'short'})).rejects.toMatchObject({code:'reason'});
  await expect(restoreRewardConfigItem(hrA,{kind:'library',itemId:spare.id,reason:'Fictional restore without authority'})).rejects.toMatchObject({code:'forbidden'});
  await expect(removeRewardConfigItem(ctro,{kind:'library',itemId:spare.id,reason:'Fictional duplicate structure again'})).rejects.toBeInstanceOf(RewardConfigItemError);
  // A removed item is never bound again.
  const second=await otherCompany();
  const bound=await errorOf(owner.db.execute(sql`insert into reward_plan_company(tenant_id,company_id,year,plan_version_id,salary_version_id,bonus_version_id)
   select tenant_id,${second}::uuid,year,plan_version_id,salary_version_id,bonus_version_id from reward_plan_company where tenant_id=${b.tenantId}::uuid and company_id=${b.companyId}::uuid limit 1`));
  expect(String((bound as {cause?:{message?:string}}|null)?.cause?.message??bound)).toMatch(/reward-config-item-removed/);
  // Restore from the history: the item lists and binds again.
  expect(await restoreRewardConfigItem(ctro,{kind:'library',itemId:spare.id,reason:'Fictional structure needed after all'})).toMatchObject({state:'active',before:'deleted'});
  expect((await rewardConfigItemRemoval(ctro,'library')).removedIds).toEqual([library]);
  // Every outcome is in the change log with the actor and the reason; archive is high impact.
  const rows=await changes();
  expect(rows.map(r=>[r.area,r.action,r.item_id,r.actor_id])).toEqual([
   ['bonus','deleted',spare.id,ctro.userId],['salary','archived',library,ctro.userId],['plan','archived',plan,ctro.userId],['pat','archived',pat,ctro.userId],['bonus','restored',spare.id,ctro.userId]]);
  expect(rows.find(r=>r.action==='archived')?.high_impact).toBe(true);
  expect(rows.at(-1)).toMatchObject({reason:'Fictional structure needed after all',restored_from:'deleted'});
  // The change reaches the other set-up roles, never the actor.
  const gr=await wholeGroup('gr','Fictional notified Group Rewards');
  const [change]=await owner.db.execute<{id:string}>(sql`select id::text from reward_config_change where tenant_id=${b.tenantId}::uuid and action='restored'`);
  const recipients=(await withTenant(adminCtx(b),tx=>tx.execute<{id:string}>(sql`select r::text as id from app.reward_config_change_recipients(${change.id}::uuid) r`))).map(r=>r.id);
  expect(recipients).toContain(gr.employmentId);expect(recipients).not.toContain(ctro.employmentId);
  // Another tenant sees and touches nothing of this tenant's.
  const b2=await seedBase();await setModule(b2.tenantId,'rewards','active');
  const foreign=await wholeGroup('ctro','Fictional foreign CTRO',b2);
  expect((await rewardConfigItemRemoval(foreign,'library')).removed).toEqual([]);
  await expect(restoreRewardConfigItem(foreign,{kind:'library',itemId:library,reason:'Fictional cross-tenant restore'})).rejects.toBeInstanceOf(RewardConfigItemError);
  expect(await one<number|null>(foreign,sql`select app.reward_config_item_usage('library',${library}::uuid) as v`)).toBeNull();
  // The table is reached only through the definers.
  const direct=await errorOf(withTenant(ctro,tx=>tx.execute(sql`select * from reward_config_item_state`)));
  expect(pgSqlState(direct)).toBe('42501');
 },240_000);

 it('lets a whole-group CTRO delete an unused draft review with a reason, logged in Activity',async()=>{
  const admin=await entitledCtx(b),[bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'DRAFT',name:'Fictional draft unit'}).returning();
  const hire=await establishRewardMembership(admin,{tenantId:b.tenantId,companyId:b.companyId,businessUnitId:bu.id,departmentId:b.deptA,year});
  const id=await historicalRewardDraft(admin,{name:'Fictional deletable draft',year,companyId:b.companyId,businessUnitId:bu.id,snapshotDate:today,employmentId:hire.employmentId});
  const ctro=await wholeGroup('ctro');
  const [unit]=await owner.db.select({revision:schema.rewardUnit.revision}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,id));
  expect(await one<string|null>(ctro,sql`select app.reward_deletion_reason(${id}::uuid) as v`)).toBeNull();
  await expect(deleteRewardReview(ctro,id,unit.revision,id,'short')).rejects.toMatchObject({code:'reason'});
  // A company HR Admin of another company cannot.
  const outsider=await companyHrAdmin(await otherCompany(),'Fictional other company HR Admin');
  await expect(deleteRewardReview(outsider,id,unit.revision,id,'Fictional attempt outside scope')).rejects.toThrow();
  expect(await deleteRewardReview(ctro,id,unit.revision,id,'Fictional draft created by mistake')).toEqual({alreadyDeleted:false});
  const [tomb]=await owner.db.select({deletedBy:schema.rewardUnit.deletedBy}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,id));
  expect(tomb.deletedBy).toBe(ctro.userId);
  expect((await changes('plan')).map(r=>[r.action,r.item_id,r.reason,r.actor_id])).toEqual([['review-deleted',id,'Fictional draft created by mistake',ctro.userId]]);
 },180_000);
});

describe('Data operations without a review seat (8080 sections 8 and 9)',()=>{
 /** A whole-group HR Admin (group administrator) who holds no seat on any review. */
 async function groupHrAdmin(name='Fictional group HR Admin without a seat'){
  const a=await person(name);await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:a.userId!,companyId:null,role:'hr_admin'});
  const r={...a,roles:['employee','hr_admin'],grants:[{role:'employee',companyId:null},{role:'hr_admin',companyId:null}]} as Actor;
  await keepCarriedRewardsAdmin(r);
  return r;
 }
 async function draftUnit(){
  const gr=await entitledCtx(b),[bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'DATA',name:'Fictional data unit'}).returning();
  for(const n of [1,2]){
   const subject=await hireEmployee(gr,{person:{fullName:'Fictional data reviewee '+n,primaryEmail:randomUUID()+'@full-config.test'},companyId:b.companyId,departmentId:b.deptA,businessUnitId:bu.id,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
   await setCompensation(gr,{employmentId:subject.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
   await owner.db.update(schema.employment).set({confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,subject.employmentId));
  }
  const unitId=await createApprovedRewardUnit(gr,{name:'Fictional data review',year,companyId:b.companyId,businessUnitId:bu.id,snapshotDate:today});
  return unitId;
 }
 const revisionOf=async(unitId:string)=>(await owner.db.select({revision:schema.rewardUnit.revision}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,unitId)))[0].revision;

 it('lets a group HR Admin without a seat refresh the snapshot, set the Senior plan list and run the data check',async()=>{
  const unitId=await draftUnit(),hr=await groupHrAdmin();
  // No review seat: the only role is the whole-group HR Admin (Rewards) grant itself (8890).
  expect(await one<string[]>(hr,sql`select array(select app.reward_roles(${unitId}::uuid)) as v`)).toEqual(['hr_admin']);
  // Snapshot refresh: preview and apply, as the Data Centre cycle refresh does for each review.
  const revision=await revisionOf(unitId);
  const preview=await previewRewardSourceRefresh(hr,unitId,revision);
  expect(preview.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(await saveRewardSourceRefresh(hr,unitId,revision,preview.asOf,preview.digest)).toMatchObject({changed:expect.any(Number)});
  const events=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from domain_event where tenant_id=${b.tenantId}::uuid and aggregate_id=${unitId}::uuid and event_type='reward-unit.sources-refreshed' and actor_id=${hr.userId}::uuid`);
  expect(events[0].n).toBe(1);
  // Senior plan list: read, preview and save.
  const senior=await getRewardSeniorMembership(hr,unitId);
  expect(senior.unitId).toBe(unitId);
  const now=await revisionOf(unitId),selection={employmentIds:[],adoptLegacy:true};
  const seniorPreview=await previewRewardSeniorMembership(hr,unitId,now,selection);
  await saveRewardSeniorMembership(hr,unitId,now,selection,seniorPreview.digest);
  const history=await owner.db.execute<{actor_id:string}>(sql`select actor_id::text from reward_governance_history where unit_id=${unitId}::uuid and kind='senior-selection-proposed'`);
  expect(history.map(h=>h.actor_id)).toEqual([hr.userId]);
  // The Data Centre data check covers the review.
  const check=await rewardCycleDataCheck(hr);
  expect(check).not.toBeNull();
  // 8890: the administrator is a whole-group HR Admin (Rewards), and that grant is itself a Rewards role (as it was for
  // every holder before 8890), so the review's entries are readable to it; a Security Center role alone reads none.
  expect((await withTenant(hr,tx=>tx.execute(sql`select id from reward_entry where unit_id=${unitId}::uuid`))).length).toBeGreaterThan(0);
 },300_000);

 it('keeps a company HR Admin outside its scope and anyone viewing as refused',async()=>{
  const unitId=await draftUnit(),revision=await revisionOf(unitId);
  const outsider=await companyHrAdmin(await otherCompany(),'Fictional other company HR Admin');
  await expect(previewRewardSourceRefresh(outsider,unitId,revision)).rejects.toThrow();
  await expect(getRewardSeniorMembership(outsider,unitId)).rejects.toThrow();
  expect(await rewardCycleDataCheck(outsider)).toBeNull();
  // The company's own HR Admin keeps today's rights: no seat, no data operation on the review.
  const own=await companyHrAdmin(b.companyId,'Fictional company HR Admin of the review');
  await expect(previewRewardSourceRefresh(own,unitId,revision)).rejects.toThrow();
  expect(await one<unknown>(own,sql`select app.reward_full_config_delegate_begin(${unitId}::uuid,'snapshot.refresh') as v`)).toBeNull();
  // A group HR Admin viewing as someone is refused, and a forged mark admits nothing.
  const viewer=await groupHrAdmin('Fictional viewing group HR Admin'),plain=await person('Fictional view target');
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`insert into reward_access_view_session(tenant_id,viewer_id,target_id) values(${b.tenantId}::uuid,${viewer.userId}::uuid,${plain.userId}::uuid)`);});
  await expect(previewRewardSourceRefresh(viewer,unitId,revision)).rejects.toThrow();
  expect(await withTenant(outsider,async tx=>{await tx.execute(sql`select set_config('app.reward_full_config_delegate',txid_current()::text||':'||${unitId},true)`);
   return tx.execute(sql`select id from reward_entry where unit_id=${unitId}::uuid`);})).toEqual([]);
  // Other operations never opt in: no approval step or figures for the seatless administrator.
  expect(await one<unknown>(await groupHrAdmin('Fictional third group HR Admin'),sql`select app.reward_full_config_delegate_begin(${unitId}::uuid,'review.decide') as v`)).toBeNull();
 },300_000);
});

