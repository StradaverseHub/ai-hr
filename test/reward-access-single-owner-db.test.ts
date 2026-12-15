/** Board 6b85f06a (migration 9010): Rewards access has one owner, Access › Users. Against the database through the real
 * service (packs/rewards/access-users.ts, group-roles.ts). Fictional data only. It proves:
 *  - Security Center roles give no Rewards access: a group-wide HR Admin, a company HR Admin and a system administrator
 *    are not Rewards administrators of any company, have no set-up rights, configure no company and open no ER case;
 *  - the first set-up door: while the group has no current Group Rewards person, the Security Center group
 *    administrator may name the first one, once, never themself and no other role; a company HR Admin may not; once a
 *    Group Rewards person exists the door is shut;
 *  - HR Admin (Rewards) for named companies: given and revoked by full set-up rights only, reaching only those companies,
 *    never set-up rights for the group; the affected person is told;
 *  - Pending confirmation (the one-time carry-over): no access while pending; only Group Rewards decides; never their own
 *    row; Keep gives exactly the chosen scope as HR Admin (Rewards) (whole group or companies); Revoke gives nothing and
 *    leaves the Security Center role untouched; a decided row cannot be decided again; each decision is one Activity row;
 *  - the quarterly review: only Group Rewards marks the list reviewed; the last review is read back with one Activity row;
 *  - tenant isolation: another tenant's Group Rewards neither sees nor decides this tenant's rows. */
import {randomUUID} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {RewardAccessUserError,markRewardAccessReviewed,rewardAccessOwnerState,saveRewardAccessUser} from '../packs/rewards/access-users';
import {rewardGroupGrantEntry} from '../packs/rewards/group-roles';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createDatabaseHrDay} from './helpers/database-hr-day';

// One database HR day per case (test/helpers/database-hr-day.ts): app.reward_access_review_mark stamps reviewedOn with
// PostgreSQL's own day, so a Node day read at module load, or a case over Kuala Lumpur midnight, named another day.
const hrDay=createDatabaseHrDay({pinNode:false});
let today:string;
let b:Base,other:string;
beforeAll(migrateTestDb,600_000);afterAll(closeAll);
beforeEach(async context=>{today=await hrDay.pin(context);},hrDay.hookTimeoutMs);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 const [c]=await owner.db.execute<{id:string}>(sql`insert into company(tenant_id,legal_name) values(${b.tenantId}::uuid,'Fictional second company') returning id::text as id`);other=c.id;
});

type Actor=SessionContext&{userId:string;personId:string};
type Claim={role:'employee'|'hr_admin'|'super_admin';companyId:string|null};
async function person(name:string,claims:Claim[]=[],base=b):Promise<Actor>{
 const hired=await hireEmployee(adminCtx(base),{person:{fullName:name,primaryEmail:randomUUID()+'@single-owner.test'},companyId:base.companyId,departmentId:base.deptA,
  employmentType:'full_time',employeeCode:'SO-'+randomUUID().slice(0,6),hiredOn:'2024-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,'employee');
 for(const c of claims)await owner.db.execute(sql`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${base.tenantId}::uuid,${userId}::uuid,${c.role},${c.companyId}::uuid)`);
 const all:Claim[]=[{role:'employee',companyId:null},...claims];
 return {...adminCtx(base),userId,personId:hired.personId,roles:[...new Set(all.map(c=>c.role))],grants:all} as Actor;
}
const holder=async(name:string,role:'gr'|'ctro'|'hr_admin',base=b)=>{const a=await person(name,[],base);
 await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${base.tenantId}::uuid,${a.userId}::uuid,${role},true,1)`);return a;};
const reason='Fictional Rewards access decision for the test';
async function code(work:Promise<unknown>){const e=await work.then(()=>null,(x:unknown)=>x);expect(e).toBeInstanceOf(RewardAccessUserError);return (e as RewardAccessUserError).code;}
const facts=async(ctx:SessionContext)=>(await withTenant(ctx,tx=>tx.execute<{full:boolean;adminOwn:boolean;adminOther:boolean;editor:string[];er:boolean;roles:string[]}>(sql`
 select coalesce(app.reward_full_config_admin(),false) as full,coalesce(app.reward_admin(${b.companyId}::uuid),false) as "adminOwn",
  coalesce(app.reward_admin(${other}::uuid),false) as "adminOther",app.reward_config_editor_companies()::text[] as editor,
  coalesce(app.reward_er_case_allowed(),false) as er,array(select app.reward_current_group_roles()) as roles`)))[0];
const NONE={full:false,adminOwn:false,adminOther:false,editor:[],er:false,roles:[]};
/** A carry-over row as 9010 lists it (the migration's own list is proved in reward-access-9010-upgrade.test.ts). */
async function carried(a:Actor,source:'super_admin'|'hr_admin_group'|'hr_admin_company',companies:string[]=[]){
 const [row]=await owner.db.execute<{id:string}>(sql`insert into reward_access_carryover(tenant_id,user_id,source_role,source_company_ids,proposed_whole_group,proposed_company_ids)
  values(${b.tenantId}::uuid,${a.userId}::uuid,${source},${`{${companies.join(',')}}`}::uuid[],${companies.length===0},${`{${companies.join(',')}}`}::uuid[]) returning id::text as id`);
 return row.id;
}
const decide=(id:string,over:Record<string,unknown>={})=>({kind:'carryover',id,revision:1,keep:true,wholeGroup:true,companyIds:[],validFrom:today,validTo:null,reason,...over});
const accessChanges=()=>owner.db.execute<{action:string;item_id:string|null;actor_id:string}>(sql`select action,item_id::text,actor_id::text from reward_config_change
 where tenant_id=${b.tenantId}::uuid and area in('access','group_role') order by at,id`);

describe('Security Center roles give no Rewards access',()=>{
 it('leaves a group-wide HR Admin, a company HR Admin and a system administrator with no Rewards rights',async()=>{
  const group=await person('Fictional Security Center HR Admin',[{role:'hr_admin',companyId:null}]);
  const company=await person('Fictional company HR Admin',[{role:'hr_admin',companyId:b.companyId}]);
  const system=await person('Fictional system administrator',[{role:'super_admin',companyId:null}]);
  for(const ctx of [group,company,system,adminCtx(b)])expect(await facts(ctx)).toEqual(NONE);
  // A Rewards grant, not the Security Center role, gives the rights.
  const gr=await holder('Fictional Group Rewards','gr');
  expect(await facts(gr)).toMatchObject({full:true,er:true,roles:['gr']});
 });
});

describe('the first set-up door',()=>{
 it('lets the group administrator name the first Group Rewards person once, never themself and no other role',async()=>{
  const sc=await person('Fictional group administrator',[{role:'hr_admin',companyId:null}]);
  const companyAdmin=await person('Fictional company administrator',[{role:'hr_admin',companyId:b.companyId}]);
  const first=await person('Fictional first Group Rewards'),ctro=await person('Fictional CTRO pick');
  expect(await rewardGroupGrantEntry(sc)).toMatchObject({full:false,bootstrap:true});
  expect(await rewardGroupGrantEntry(companyAdmin)).toMatchObject({full:false,bootstrap:false});
  const input=(userId:string,role:string)=>({kind:'group',userId,role,status:'active',revision:0,validFrom:today,validTo:null,reason});
  expect(await code(saveRewardAccessUser(sc,input(ctro.userId,'ctro')))).toBe('forbidden');
  expect(await code(saveRewardAccessUser(sc,input(sc.userId,'gr')))).toBe('self');
  expect(await code(saveRewardAccessUser(companyAdmin,input(first.userId,'gr')))).toBe('forbidden');
  await saveRewardAccessUser(sc,input(first.userId,'gr'));
  expect(await facts(first)).toMatchObject({full:true,roles:['gr']});
  // The door is shut: the administrator still has no Rewards rights and may not name another Group Rewards person.
  expect(await rewardGroupGrantEntry(sc)).toMatchObject({full:false,bootstrap:false});
  expect(await code(saveRewardAccessUser(sc,input(ctro.userId,'gr')))).toBe('forbidden');
  expect(await facts(sc)).toEqual(NONE);
  expect((await accessChanges()).map(c=>c.action)).toEqual(['bootstrap-granted']);
 });
});

describe('HR Admin (Rewards) for named companies',()=>{
 it('is given and revoked by full set-up rights only and reaches only its companies',async()=>{
  const gr=await holder('Fictional Group Rewards','gr'),hr=await person('Fictional company Rewards HR Admin');
  const companyOnly=await person('Fictional other company Rewards HR Admin');
  const input=(over:Record<string,unknown>={})=>({kind:'hr_admin',id:null,revision:0,userId:hr.userId,companyIds:[b.companyId],validFrom:today,validTo:null,status:'active',reason,...over});
  // Not by a Security Center administrator, nor by a company-scoped HR Admin (Rewards).
  expect(await code(saveRewardAccessUser(adminCtx(b),input()))).toBe('forbidden');
  await saveRewardAccessUser(gr,input({userId:companyOnly.userId,companyIds:[other]}));
  expect(await code(saveRewardAccessUser(companyOnly,input()))).toBe('forbidden');
  await saveRewardAccessUser(gr,input());
  expect(await facts(hr)).toEqual({...NONE,adminOwn:true,editor:[b.companyId]});
  const [grant]=await owner.db.execute<{id:string;revision:number;cycle_id:string|null}>(sql`select id::text,revision,cycle_id::text from reward_scope_grant
   where tenant_id=${b.tenantId}::uuid and user_id=${hr.userId}::uuid and role='hr_admin'`);
  expect(grant.cycle_id).toBeNull();
  // The affected person is told (the notice recipients of the Activity row include their employment).
  const [change]=await owner.db.execute<{id:string}>(sql`select id::text from reward_config_change where tenant_id=${b.tenantId}::uuid and area='access' and item_id=${grant.id}::uuid order by at desc limit 1`);
  const recipients=await withTenant(adminCtx(b),tx=>tx.execute<{id:string}>(sql`select r::text as id from app.reward_config_change_recipients(${change.id}::uuid) r`));
  const [job]=await owner.db.execute<{id:string}>(sql`select id::text from employment where person_id=${hr.personId}::uuid`);
  expect(recipients.map(r=>r.id)).toContain(job.id);
  // Never oneself.
  expect(await code(saveRewardAccessUser(gr,input({userId:gr.userId})))).toBe('self');
  // Revoked: the access ends.
  await saveRewardAccessUser(gr,input({id:grant.id,revision:grant.revision,status:'revoked'}));
  expect(await facts(hr)).toEqual(NONE);
 });
});

describe('Pending confirmation',()=>{
 it('gives no access while pending and only Group Rewards keeps or revokes, never their own row',async()=>{
  const gr=await holder('Fictional Group Rewards','gr'),ctro=await holder('Fictional CTRO','ctro');
  const groupAdmin=await person('Fictional carried group HR Admin',[{role:'hr_admin',companyId:null}]);
  const companyAdmin=await person('Fictional carried company HR Admin',[{role:'hr_admin',companyId:b.companyId}]);
  const system=await person('Fictional carried system administrator',[{role:'super_admin',companyId:null}]);
  const k1=await carried(groupAdmin,'hr_admin_group'),k2=await carried(companyAdmin,'hr_admin_company',[b.companyId]),k3=await carried(system,'super_admin');
  const own=await carried(gr,'hr_admin_group');
  for(const ctx of [groupAdmin,companyAdmin,system])expect(await facts(ctx)).toEqual(NONE);
  const state=await rewardAccessOwnerState(gr);
  expect(state).toMatchObject({allowed:true,canDecide:true,canReview:true});
  expect(state.carryover.map(c=>c.id).sort()).toEqual([k1,k2,k3,own].sort());
  expect(await rewardAccessOwnerState(ctro)).toMatchObject({allowed:true,canDecide:false,canReview:false});
  expect((await rewardAccessOwnerState(groupAdmin)).allowed).toBe(false);
  // Only Group Rewards decides; never their own row.
  expect(await code(saveRewardAccessUser(ctro,decide(k1)))).toBe('forbidden');
  expect(await code(saveRewardAccessUser(groupAdmin,decide(k1)))).toBe('forbidden');
  expect(await code(saveRewardAccessUser(gr,decide(own)))).toBe('self');
  // Keep for the whole group: HR Admin (Rewards) for the whole group, exactly.
  await saveRewardAccessUser(gr,decide(k1));
  expect(await facts(groupAdmin)).toMatchObject({full:true,adminOwn:true,adminOther:true,roles:['hr_admin']});
  // Keep for one company: that company only, no set-up rights for the group.
  await saveRewardAccessUser(gr,decide(k2,{wholeGroup:false,companyIds:[b.companyId]}));
  expect(await facts(companyAdmin)).toEqual({...NONE,adminOwn:true,editor:[b.companyId]});
  // Revoke: no access, the Security Center role unchanged.
  await saveRewardAccessUser(gr,decide(k3,{keep:false,wholeGroup:false,validFrom:null}));
  expect(await facts(system)).toEqual(NONE);
  const [role]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from role_assignment where app_user_id=${system.userId}::uuid and role='super_admin'`);
  expect(role.n).toBe(1);
  // A decided row cannot be decided again.
  expect(await code(saveRewardAccessUser(gr,decide(k1,{revision:1})))).toBe('changed');
  expect(await code(saveRewardAccessUser(gr,decide(k3,{revision:2,keep:true})))).toBe('changed');
  const rows=await owner.db.execute<{id:string;state:string;decided_by:string;kept_whole_group:boolean|null;kept_company_ids:string[]|null}>(sql`
   select id::text,state,decided_by::text,kept_whole_group,kept_company_ids::text[] from reward_access_carryover where tenant_id=${b.tenantId}::uuid order by id`);
  expect(rows.filter(r=>r.id!==own).map(r=>[r.id,r.state,r.decided_by,r.kept_whole_group,r.kept_company_ids]).sort()).toEqual([
   [k1,'kept',gr.userId,true,[]],[k2,'kept',gr.userId,false,[b.companyId]],[k3,'revoked',gr.userId,null,null]].sort());
  // One Activity row per decision, by Group Rewards.
  const logged=(await accessChanges()).filter(c=>c.actor_id===gr.userId);
  expect(logged).toHaveLength(3);
  expect(logged.map(c=>c.action)).toContain('carryover-revoked');
  expect((await rewardAccessOwnerState(gr)).carryover.map(c=>c.id)).toEqual([own]);
 });
});

describe('the quarterly review',()=>{
 it('lets only Group Rewards mark the list reviewed and reads the last review back',async()=>{
  const gr=await holder('Fictional Group Rewards','gr'),hr=await holder('Fictional Rewards HR Admin','hr_admin');
  expect((await rewardAccessOwnerState(gr)).lastReview).toBeNull();
  expect(await code(markRewardAccessReviewed(hr,'Fictional review attempt'))).toBe('forbidden');
  expect(await code(markRewardAccessReviewed(adminCtx(b),undefined))).toBe('forbidden');
  expect(await code(markRewardAccessReviewed(gr,'x'.repeat(2001)))).toBe('invalid');
  expect(await markRewardAccessReviewed(gr,'Fictional quarterly review of the access list')).toEqual({reviewedOn:today});
  expect((await rewardAccessOwnerState(gr)).lastReview).toEqual({on:today,by:'Fictional Group Rewards'});
  expect((await accessChanges()).map(c=>c.action)).toEqual(['list-reviewed']);
 });
});

describe('tenant isolation',()=>{
 it('never shows or decides another tenant\'s carried-over rows',async()=>{
  const sc=await person('Fictional carried administrator',[{role:'hr_admin',companyId:null}]);
  const row=await carried(sc,'hr_admin_group');
  const b2=await seedBase();await setModule(b2.tenantId,'rewards','active');
  const foreign=await holder('Fictional foreign Group Rewards','gr',b2);
  expect((await rewardAccessOwnerState(foreign)).carryover).toEqual([]);
  expect(await code(saveRewardAccessUser(foreign,decide(row)))).toBe('changed');
  const [state]=await owner.db.execute<{state:string}>(sql`select state from reward_access_carryover where id=${row}::uuid`);
  expect(state.state).toBe('pending');
 });
});
