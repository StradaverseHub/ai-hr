/** Board df0567ea against the database (migration 8120, packs/rewards/access-users.ts and group-roles.ts): Group Rewards,
 * HR Admin and CTRO are granted, edited and revoked from Access › Users in one grant store (reward_group_role_grant).
 * Board 6b85f06a (9010): Security Center roles give no Rewards access and grant nothing here.
 * Fictional data only. It proves:
 *  - who may grant: a holder of Group Rewards, HR Admin (Rewards) or CTRO for the whole group, every role including
 *    Executive Chairman; never oneself (the same login or another login of the same person); a group administrator, a
 *    company HR Admin and an ordinary employee may not (the first set-up door is in reward-access-single-owner-db); the
 *    form's people list follows the same rule;
 *  - HR Admin granted here is Rewards-only: full set-up rights and Rewards administration of every company, no role
 *    assignment, group administration or HR scope;
 *  - the one last-holder guard, per role: revoking, switching off, an end date before today and a start date after
 *    today are refused for the last current holder ("lastHolderGroup"); a live platform group-wide HR Admin does not
 *    count; a replacement lifts it;
 *  - dated validity: a grant counts only from its start date to its end date (rights and review creation);
 *  - Activity: exactly one Rewards change-log row per grant, edit and revoke, with the reason and before/after, also
 *    through the 8070 writer app.reward_save_group_role, plus the co-administrator notice;
 *  - old company-scoped set-up grants: listed "(old set-up)", edited to Whole group (the old grant ends) or revoked;
 *    platform group-wide HR Admins are not listed;
 *  - tenant isolation: another tenant's people and grants are never read or written. */
import {randomUUID} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {RewardAccessUserError,saveRewardAccessUser} from '../packs/rewards/access-users';
import {rewardGroupGrantEntry} from '../packs/rewards/group-roles';
import {rewardNavigation} from '../packs/rewards/access-policy';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createDatabaseHrDay} from './helpers/database-hr-day';

// One database HR day per case (test/helpers/database-hr-day.ts): the group-grant writers default valid_from to
// PostgreSQL's own day and judge start and end dates against it, so the case's day is the database's.
const hrDay=createDatabaseHrDay({pinNode:false,longestCaseMs:120_000});
let today:string;
const shift=(days:number)=>hrDay.day(days);
let b:Base;
beforeAll(migrateTestDb,600_000);afterAll(closeAll);
beforeEach(async context=>{today=await hrDay.pin(context);},hrDay.hookTimeoutMs);afterEach(()=>hrDay.release());
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');});

type Actor=SessionContext&{userId:string;personId:string};
async function person(name:string,base=b):Promise<Actor>{
 const hired=await hireEmployee(adminCtx(base),{person:{fullName:name,primaryEmail:randomUUID()+'@group-grants.test'},companyId:base.companyId,departmentId:base.deptA,
  employmentType:'full_time',employeeCode:'GG-'+randomUUID().slice(0,6),hiredOn:'2024-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,'employee');
 return {...adminCtx(base),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as Actor;
}
const holder=async(name:string,role:'gr'|'ctro'|'hr_admin'|'ec')=>{const a=await person(name);
 await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${a.userId}::uuid,${role},true,1)`);return a;};
const reason='Fictional whole-group grant for the test';
const input=(userId:string,role:string,over:Record<string,unknown>={})=>({kind:'group',userId,role,status:'active',revision:0,validFrom:today,validTo:null,reason,...over});
async function code(work:Promise<unknown>){const e=await work.then(()=>null,(x:unknown)=>x);expect(e).toBeInstanceOf(RewardAccessUserError);return [(e as RewardAccessUserError).code,(e as RewardAccessUserError).role];}
const grantRow=async(userId:string,role:string)=>(await owner.db.execute<{active:boolean;revision:number;valid_from:string|null;valid_to:string|null;reason:string|null;created_by:string|null}>(sql`
 select active,revision,valid_from::text,valid_to::text,reason,created_by from reward_group_role_grant where tenant_id=${b.tenantId}::uuid and user_id=${userId}::uuid and role=${role}`))[0];
const changes=()=>owner.db.execute<{action:string;item_id:string;reason:string;actor_id:string;company_ids:string[];summary:{lines:{before:string;after:string}[]}}>(sql`
 select action,item_id::text,reason,actor_id::text,company_ids::text[] as company_ids,summary from reward_config_change where tenant_id=${b.tenantId}::uuid and area='group_role' order by at,id`);
const facts=async(ctx:SessionContext)=>(await withTenant(ctx,tx=>tx.execute<Record<string,unknown>>(sql`select coalesce(app.reward_full_config_admin(),false) as full,
 coalesce(app.is_group_admin(),false) as "groupAdmin",app.reward_actor_holds_role('hr_admin') as "holdsHrAdmin",app.has_role_for('hr_admin',${b.companyId}::uuid) as "hrForCompany",
 coalesce(app.reward_admin(${b.companyId}::uuid),false) as "rewardAdmin",array(select app.reward_current_group_roles()) as roles`)))[0];

describe('who may grant',()=>{
 it('lets a holder of Group Rewards, HR Admin (Rewards) or CTRO grant every whole-group role; never oneself',async()=>{
  const gr=await holder('Fictional Group Rewards holder','gr'),ctro=await person('Fictional new CTRO'),hr=await person('Fictional Rewards HR Admin'),next=await person('Fictional next Group Rewards');
  await saveRewardAccessUser(gr,input(ctro.userId,'ctro'));
  expect(await grantRow(ctro.userId,'ctro')).toEqual({active:true,revision:1,valid_from:today,valid_to:null,reason,created_by:gr.userId});
  // The new CTRO grants HR Admin, and the Rewards-only HR Admin grants Group Rewards.
  await saveRewardAccessUser(ctro,input(hr.userId,'hr_admin',{validTo:shift(90)}));
  expect(await grantRow(hr.userId,'hr_admin')).toMatchObject({active:true,valid_from:today,valid_to:shift(90)});
  await saveRewardAccessUser(hr,input(next.userId,'gr'));
  expect((await grantRow(next.userId,'gr')).active).toBe(true);
  // 6b85f06a: Executive Chairman too is granted by full set-up rights; the group administrator may not (Group Rewards exists).
  const ec=await person('Fictional Executive Chairman');
  expect(await code(saveRewardAccessUser(adminCtx(b),input(ec.userId,'ec')))).toEqual(['forbidden',null]);
  await saveRewardAccessUser(gr,input(ec.userId,'ec'));
  expect((await grantRow(ec.userId,'ec')).active).toBe(true);
  expect(await code(saveRewardAccessUser(adminCtx(b),input((await person('Fictional admin pick')).userId,'gr')))).toEqual(['forbidden',null]);
  // Never oneself, including another login of the same person.
  expect((await code(saveRewardAccessUser(gr,input(gr.userId,'ctro'))))[0]).toBe('self');
  const twin=await createAppUser(b.tenantId,gr.personId,'employee');
  expect((await code(saveRewardAccessUser(gr,input(twin,'ctro'))))[0]).toBe('self');
  // A company HR Admin and an ordinary employee may not.
  const plain=await person('Fictional plain employee'),companyHr=await person('Fictional company HR Admin');
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:companyHr.userId,companyId:b.companyId,role:'hr_admin'});
  const companyHrCtx={...companyHr,roles:['employee','hr_admin'],grants:[{role:'employee',companyId:null},{role:'hr_admin',companyId:b.companyId}]} as SessionContext;
  const target=await person('Fictional target');
  expect((await code(saveRewardAccessUser(companyHrCtx,input(target.userId,'gr'))))[0]).toBe('forbidden');
  expect((await code(saveRewardAccessUser(plain,input(target.userId,'ctro'))))[0]).toBe('forbidden');
  expect(await grantRow(target.userId,'gr')).toBeUndefined();
  // The form's people list: holders and group administrators only.
  expect(await rewardGroupGrantEntry(plain)).toEqual({full:false,bootstrap:false,people:[]});
  expect(await rewardGroupGrantEntry(adminCtx(b))).toEqual({full:false,bootstrap:false,people:[]});
  expect(await rewardGroupGrantEntry(companyHrCtx)).toMatchObject({full:false,people:[]});
  const entry=await rewardGroupGrantEntry(gr);
  expect(entry.full).toBe(true);expect(entry.people.map(p=>p.id)).toEqual(expect.arrayContaining([target.userId,plain.userId]));
 },120_000);

 it('keeps HR Admin granted here Rewards-only: full set-up rights, no role assignment, group administration or HR scope',async()=>{
  const p=await person('Fictional Rewards-only HR Admin');
  const before=await owner.db.select({role:schema.roleAssignment.role,companyId:schema.roleAssignment.companyId}).from(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId,p.userId));
  expect(await facts(p)).toMatchObject({full:false,holdsHrAdmin:false,rewardAdmin:false});
  await saveRewardAccessUser(await holder('Fictional granting CTRO','ctro'),input(p.userId,'hr_admin'));
  // 6b85f06a: HR Admin (Rewards) for the whole group administers Rewards in every company (app.reward_admin).
  expect(await facts(p)).toEqual({full:true,groupAdmin:false,holdsHrAdmin:true,hrForCompany:false,rewardAdmin:true,roles:['hr_admin']});
  expect(await owner.db.select({role:schema.roleAssignment.role,companyId:schema.roleAssignment.companyId}).from(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId,p.userId))).toEqual(before);
  const [login]=await owner.db.select({archivedAt:schema.appUser.archivedAt}).from(schema.appUser).where(eq(schema.appUser.id,p.userId));
  expect(login.archivedAt).toBeNull();
  expect(await rewardNavigation(p)).toContain('/admin/rewards/access');
 },120_000);
});

describe('one last-holder guard, per role, with dates',()=>{
 it('refuses revoking, ending or postponing the last current Group Rewards until a replacement is added',async()=>{
  const one=await holder('Fictional Group Rewards one','gr'),two=await holder('Fictional Group Rewards two','gr');
  const admin=await holder('Fictional acting CTRO','ctro');
  await saveRewardAccessUser(admin,input(one.userId,'gr',{status:'revoked',revision:1}));
  expect(await code(saveRewardAccessUser(admin,input(two.userId,'gr',{status:'revoked',revision:1})))).toEqual(['lastHolderGroup','gr']);
  expect(await code(saveRewardAccessUser(admin,input(two.userId,'gr',{revision:1,validFrom:'2024-01-01',validTo:shift(-1)})))).toEqual(['lastHolderGroup','gr']);
  expect(await code(saveRewardAccessUser(admin,input(two.userId,'gr',{revision:1,validFrom:shift(1)})))).toEqual(['lastHolderGroup','gr']);
  expect((await grantRow(two.userId,'gr'))).toMatchObject({active:true,revision:1,valid_from:null,valid_to:null});
  // A CTRO or a group administrator is no Group Rewards holder; a replacement Group Rewards lifts the refusal.
  await holder('Fictional CTRO','ctro');
  expect((await code(saveRewardAccessUser(adminCtx(b),input(two.userId,'gr',{status:'revoked',revision:1}))))[0]).toBe('forbidden');
  expect((await code(saveRewardAccessUser(admin,input(two.userId,'gr',{status:'revoked',revision:1}))))[0]).toBe('lastHolderGroup');
  const three=await person('Fictional replacement Group Rewards');
  await saveRewardAccessUser(admin,input(three.userId,'gr'));
  await saveRewardAccessUser(admin,input(two.userId,'gr',{status:'revoked',revision:1}));
  expect(await grantRow(two.userId,'gr')).toMatchObject({active:false,revision:2});
 },120_000);

 it('never counts a live platform group-wide HR Admin or system administrator as an HR Admin (Rewards) holder',async()=>{
  const ctro=await holder('Fictional CTRO actor','ctro'),hr=await person('Fictional Rewards HR Admin');
  await saveRewardAccessUser(ctro,input(hr.userId,'hr_admin'));
  // 6b85f06a: the seeded group administrator (platform HR Admin for the whole group) and a system administrator are live,
  // yet the Rewards grant is the last HR Admin (Rewards): revoking it is refused until a Rewards replacement is added.
  const sys=await person('Fictional system administrator');
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:sys.userId,companyId:null,role:'super_admin'});
  expect(await code(saveRewardAccessUser(ctro,input(hr.userId,'hr_admin',{status:'revoked',revision:1})))).toEqual(['lastHolderGroup','hr_admin']);
  expect((await grantRow(hr.userId,'hr_admin')).active).toBe(true);
  await saveRewardAccessUser(ctro,input((await person('Fictional replacement HR Admin')).userId,'hr_admin'));
  await saveRewardAccessUser(ctro,input(hr.userId,'hr_admin',{status:'revoked',revision:1}));
  expect((await grantRow(hr.userId,'hr_admin')).active).toBe(false);
 },120_000);
});

describe('dated validity, Activity and the old store',()=>{
 it('counts a grant only from its start date to its end date',async()=>{
  const later=await person('Fictional future CTRO'),admin=await holder('Fictional acting HR Admin','hr_admin');
  await saveRewardAccessUser(admin,input(later.userId,'ctro',{validFrom:shift(10)}));
  expect(await facts(later)).toMatchObject({full:false,roles:[]});
  await owner.db.execute(sql`update reward_group_role_grant set valid_from=${today}::date where user_id=${later.userId}::uuid`);
  expect(await facts(later)).toMatchObject({full:true,roles:['ctro']});
  // Review creation needs a current whole-group Group Rewards: a future one does not count.
  const futureGr=await person('Fictional future Group Rewards');
  await saveRewardAccessUser(admin,input(futureGr.userId,'gr',{validFrom:shift(5)}));
  const reachable=async()=>(await owner.withTenant(admin,tx=>tx.execute<{r:boolean}>(sql`select app.reward_config_group_rewards_reachable() as r`)))[0].r;
  expect(await reachable()).toBe(false);
  await owner.db.execute(sql`update reward_group_role_grant set valid_from=${shift(-5)}::date where user_id=${futureGr.userId}::uuid`);
  expect(await reachable()).toBe(true);
 },120_000);

 it('writes exactly one Activity row per grant, edit and revoke with the reason, before and after, and the notice',async()=>{
  const admin=await holder('Fictional acting Group Rewards','gr'),p=await person('Fictional audited CTRO');await holder('Fictional other CTRO','ctro');
  await saveRewardAccessUser(admin,input(p.userId,'ctro',{reason:'Fictional grant reason for Activity'}));
  await saveRewardAccessUser(admin,input(p.userId,'ctro',{revision:1,validTo:shift(30),reason:'Fictional end date for Activity'}));
  await saveRewardAccessUser(admin,input(p.userId,'ctro',{revision:2,validTo:shift(30),status:'revoked',reason:'Fictional revocation for Activity'}));
  // Saving the same state again changes nothing and logs nothing.
  await saveRewardAccessUser(admin,input(p.userId,'ctro',{revision:3,validTo:shift(30),status:'revoked',reason:'Fictional repeat with no change'}));
  const log=await changes();
  expect(log.map(r=>[r.action,r.item_id,r.reason,r.actor_id])).toEqual([
   ['granted',p.userId,'Fictional grant reason for Activity',admin.userId],['edited',p.userId,'Fictional end date for Activity',admin.userId],
   ['revoked',p.userId,'Fictional revocation for Activity',admin.userId]]);
  expect(log[0].summary.lines[0]).toMatchObject({before:'none',after:`Active · Whole group · ${today} – open`});
  expect(log[1].summary.lines[0]).toMatchObject({before:`Active · Whole group · ${today} – open`,after:`Active · Whole group · ${today} – ${shift(30)}`});
  expect(log[2].summary.lines[0].after).toMatch(/^Revoked/);
  const notices=await owner.db.select({payload:schema.domainEvent.payload}).from(schema.domainEvent).where(and(eq(schema.domainEvent.tenantId,b.tenantId),eq(schema.domainEvent.eventType,'rewards-config.changed'))).orderBy(schema.domainEvent.sequence);
  expect(notices.map(n=>(n.payload as {action:string}).action)).toEqual(['granted','edited','revoked']);
  // The 8070 writer goes through the same owner: one more row.
  await withTenant(admin,tx=>tx.execute(sql`select app.reward_save_group_role(${p.userId}::uuid,'ec',true,0,'Fictional Executive Chairman via the 8070 writer')`));
  expect((await changes()).map(r=>r.action)).toEqual(['granted','edited','revoked','granted']);
  expect(await grantRow(p.userId,'ec')).toMatchObject({active:true,valid_from:today,reason:'Fictional Executive Chairman via the 8070 writer'});
 },120_000);

 it('lists old company-scoped set-up grants (never platform HR Admins), edits one to Whole group and revokes another',async()=>{
  const admin=await holder('Fictional acting CTRO','ctro'),first=await person('Fictional old set-up one'),second=await person('Fictional old set-up two'),platform=await person('Fictional platform HR Admin');
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:platform.userId,companyId:null,role:'hr_admin'});
  const oldGrant=async(userId:string)=>(await owner.db.execute<{id:string}>(sql`insert into reward_setup_grant(tenant_id,user_id,company_id,role,valid_from,created_by,reason)
   values(${b.tenantId}::uuid,${userId}::uuid,${b.companyId}::uuid,'gr','2026-06-01',${b.adminUserId}::uuid,'Fictional company-only set-up grant') returning id`))[0].id;
  const s1=await oldGrant(first.userId),s2=await oldGrant(second.userId);
  const holders=async()=>owner.withTenant(admin,tx=>tx.execute<{user_id:string;role:string;source:string;setup_id:string|null;company_name:string|null;is_current:boolean}>(sql`
   select user_id,role,source,setup_id,company_name,is_current from app.reward_access_group_holders()`));
  const listed=await holders();
  expect(listed).toEqual(expect.arrayContaining([
   expect.objectContaining({user_id:first.userId,role:'gr',source:'setup',setup_id:s1,is_current:true})]));
  expect(listed.some(h=>h.user_id===platform.userId||h.source==='security')).toBe(false);
  expect(listed.find(h=>h.setup_id===s1)?.company_name).toBeTruthy();
  // Edit to Whole group: the whole-group grant is written and the old grant ends, in one change.
  await saveRewardAccessUser(admin,{...input(first.userId,'gr',{validFrom:'2026-06-01'}),legacySetupId:s1});
  expect(await grantRow(first.userId,'gr')).toMatchObject({active:true,valid_from:'2026-06-01'});
  const setupActive=async(id:string)=>(await owner.db.execute<{active:boolean}>(sql`select active from reward_setup_grant where id=${id}::uuid`))[0].active;
  expect(await setupActive(s1)).toBe(false);
  const [converted]=await changes();
  expect(converted).toMatchObject({action:'granted',company_ids:[b.companyId]});
  expect(converted.summary.lines[0].before).toMatch(/^Old set-up/);
  // Revoke the other: a stale revision and a plain employee are refused; then it ends, once logged.
  const setup=(id:string,revision:number)=>({kind:'setup',id,revision,reason:'Fictional old set-up grant ended'});
  expect((await code(saveRewardAccessUser(admin,setup(s2,0))))[0]).toBe('changed');
  expect((await code(saveRewardAccessUser(await person('Fictional plain'),setup(s2,1))))[0]).toBe('forbidden');
  await saveRewardAccessUser(admin,setup(s2,1));
  expect(await setupActive(s2)).toBe(false);
  expect((await changes()).map(r=>r.action)).toEqual(['granted','revoked']);
  expect((await holders()).some(h=>h.source==='setup')).toBe(false);
  // The application role cannot write the old store any more.
  await expect(withTenant(admin,tx=>tx.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason)
   values(${b.tenantId}::uuid,${second.userId}::uuid,'gr',current_date,${b.adminUserId}::uuid,'Fictional forbidden direct write')`))).rejects.toThrow();
 },120_000);

 it('keeps tenants apart: another tenant\'s people and grants are never read or written',async()=>{
  const b2=await seedBase();await setModule(b2.tenantId,'rewards','active');
  const foreign=await person('Fictional foreign CTRO',b2);
  await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b2.tenantId}::uuid,${foreign.userId}::uuid,'ctro',true,1)`);
  const admin=await holder('Fictional local Group Rewards','gr');
  const listed=await owner.withTenant(admin,tx=>tx.execute<{user_id:string}>(sql`select user_id from app.reward_access_group_holders()`));
  expect(listed.some(h=>h.user_id===foreign.userId)).toBe(false);
  expect((await rewardGroupGrantEntry(admin)).people.some(p=>p.id===foreign.userId)).toBe(false);
  expect((await code(saveRewardAccessUser(admin,input(foreign.userId,'gr'))))[0]).toBe('account');
  // The foreign CTRO cannot grant in this tenant, and the application role cannot read the store.
  expect((await code(saveRewardAccessUser({...foreign,tenantId:b.tenantId,entitlements:adminCtx(b).entitlements} as SessionContext,input((await person('Fictional local')).userId,'gr'))))[0]).toBe('forbidden');
  await expect(withTenant(admin,tx=>tx.execute(sql`select * from reward_group_role_grant`))).rejects.toThrow();
 },120_000);
});
