/** Board 0bf0b3f9 follow-up (commit 025c62fc0a): Lifecycle V9 names configured people through app.actor_display_names.
 *
 * Since migration 10360 a company-scoped HR administrator no longer reads the person row of someone employed only in
 * another company of the same tenant. The V9 configuration builder and workspace used to join app_user to person under
 * row security, so such a configured person showed as "User". They now name the logins their stored configuration
 * references through the names-only definer, without opening the person row.
 *
 * Fixture, all fictional, one tenant with companies C1 (the base company) and C2:
 *  - OUT, a login whose person is employed only in C2; IN, a login whose person is employed in C1;
 *  - both are members of one shared assignment group in the stored lifecycle configuration;
 *  - H1, an HR administrator scoped to C1, given lifecycle onboarding and offboarding page access the way the
 *    configuration stores it (lc_onboarding_config.data.access).
 * Everything H1 reads goes through the restricted application role; row security is not mocked. Expected names come
 * from an independent owner read of person.full_name. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createCompany,createDepartment} from '../core/admin';
import {hireEmployee} from '../core/org';
import {storedUuidsIn} from '../core/actor-display-names';
import {v9Configuration,v9Setup,v9Workspace} from '../packs/lifecycle/service';

const HIRED='2024-01-02',GROUP_ID='actor-names-0bf0b3f9';
let b:Base,c2:string,H1:SessionContext;
const ids={outPerson:'',outUser:'',inPerson:'',inUser:'',h1Person:''};
const groupWide=(base:Base):SessionContext=>({tenantId:base.tenantId,userId:base.adminUserId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]});

async function hire(name:string,companyId:string,departmentId:string){
 return hireEmployee({...await entitledCtx(b),grants:[{role:'hr_admin',companyId:null}]},
  {person:{fullName:name,primaryEmail:`${name.toLowerCase().replace(/\s+/g,'.')}.${randomUUID().slice(0,8)}@actor-names.test`},companyId,departmentId,employmentType:'full_time',hiredOn:HIRED});
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'lifecycle','active');
 c2=(await createCompany(groupWide(b),{legalName:'Fictional Actor Names Second Sdn Bhd',country:'MY',currency:'MYR'})).id;
 const c2dept=(await createDepartment(groupWide(b),{companyId:c2,name:'Fictional Actor Names Operations'})).id;
 ids.outPerson=(await hire('Actor Names Outside Member',c2,c2dept)).personId;
 ids.outUser=await createAppUser(b.tenantId,ids.outPerson,'employee');
 ids.inPerson=(await hire('Actor Names Inside Member',b.companyId,b.deptA)).personId;
 ids.inUser=await createAppUser(b.tenantId,ids.inPerson,'employee');
 ids.h1Person=(await hire('Actor Names C1 Administrator',b.companyId,b.deptB)).personId;
 const h1User=await createAppUser(b.tenantId,ids.h1Person,'hr_admin');
 await owner.db.execute(sql`update public.role_assignment set company_id=${b.companyId}::uuid where app_user_id=${h1User}::uuid and role='hr_admin'`);
 H1={...await entitledCtx(b,['hr_admin']),userId:h1User,personId:ids.h1Person,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}]};
 // The group-wide administrator configures V9 as the existing lifecycle suites do; then the stored configuration gains
 // one shared group with both members and page access for H1 (what the configuration screens would store).
 await v9Setup(await entitledCtx(b));
 const group={id:GROUP_ID,name:'Fictional cross-company reviewers',members:[ids.outUser,ids.inUser],limit:10};
 await owner.db.execute(sql`update lc_onboarding_config set data=jsonb_set(data,'{groups}',coalesce(data->'groups','[]'::jsonb)||${JSON.stringify([group])}::jsonb)
  ||jsonb_build_object('access',coalesce(data->'access','{}'::jsonb)
   ||jsonb_build_object('onboarding',coalesce(data#>'{access,onboarding}','[]'::jsonb)||jsonb_build_array(${h1User}::text),
                        'offboarding',coalesce(data#>'{access,offboarding}','[]'::jsonb)||jsonb_build_array(${h1User}::text)))
  where tenant_id=${b.tenantId}::uuid`);
},300_000);
afterAll(closeAll);

/** Independent owner read: login id → person.full_name. */
async function ownerNames(userIds:string[]){
 const rows=await owner.client<{id:string;name:string}[]>`select u.id::text as id,p.full_name as name from app_user u join person p on p.id=u.person_id where u.id = any(${userIds}::uuid[])`;
 return Object.fromEntries(rows.map(r=>[r.id,r.name]));
}

describe('0bf0b3f9: Lifecycle V9 names configured people of another company for a company-scoped administrator',()=>{
 it('fixture: the stored configuration holds the shared group and H1\'s page access (independent owner read)',async()=>{
  const [row]=await owner.client<{members:string[];onboarding:string[];offboarding:string[]}[]>`select
   (select g->'members' from jsonb_array_elements(data->'groups') g where g->>'id'=${GROUP_ID}) as members,
   data#>'{access,onboarding}' as onboarding,data#>'{access,offboarding}' as offboarding
   from lc_onboarding_config where tenant_id=${b.tenantId}::uuid`;
  expect(row.members).toEqual([ids.outUser,ids.inUser]);
  expect(row.onboarding).toContain(H1.userId);
  expect(row.offboarding).toContain(H1.userId);
  const expected=await ownerNames([ids.outUser,ids.inUser]);
  expect(expected[ids.outUser]).toBeTruthy();
  expect(expected[ids.inUser]).toBeTruthy();
  expect(expected[ids.outUser]).not.toBe(expected[ids.inUser]);
 });

 it('the C1 administrator still cannot read the C2-only person row; a row-security join would have shown "User"',async()=>{
  const seen=await withTenant(H1,async tx=>({
   outside:(await tx.execute(sql`select 1 from person where id=${ids.outPerson}::uuid`)).length,
   inside:(await tx.execute(sql`select 1 from person where id=${ids.inPerson}::uuid`)).length,
   joined:(await tx.execute<{name:string}>(sql`select coalesce(p.full_name,'User') as name from app_user u left join person p on p.id=u.person_id and p.tenant_id=u.tenant_id where u.id=${ids.outUser}::uuid`)).map(r=>r.name)}));
  expect(seen).toEqual({outside:0,inside:1,joined:['User']});
 });

 it('v9Configuration names the C2-only group member with the real full name (and the C1 member too)',async()=>{
  const expected=await ownerNames([ids.outUser,ids.inUser,H1.userId!]);
  const view=await v9Configuration(H1);
  expect(view.config?.groups.find(g=>g.id===GROUP_ID)?.members).toEqual([ids.outUser,ids.inUser]);
  const named=(list:{id:string;name:string}[]|undefined,id:string)=>list?.find(u=>u.id===id)?.name;
  for(const list of [view.users,view.nativeDocumentRoutingChoices?.people]){
   expect(named(list,ids.outUser)).toBe(expected[ids.outUser]);
   expect(named(list,ids.inUser)).toBe(expected[ids.inUser]);
  }
  expect(named(view.users,ids.outUser)).not.toMatch(/^(User|)$/);
  expect(named(view.users,ids.outUser)).not.toBe(ids.outUser);
  expect(view.actor).toEqual({id:H1.userId,name:expected[H1.userId!]});
  // Naming opened nothing: the person row stays unreadable after the call.
  expect(await withTenant(H1,async tx=>(await tx.execute(sql`select 1 from person where id=${ids.outPerson}::uuid`)).length)).toBe(0);
 });

 it('v9Workspace names the C2-only group member in its user options with the real full name',async()=>{
  const expected=await ownerNames([ids.outUser,ids.inUser]);
  const workspace=await v9Workspace(H1);
  expect(workspace.config?.groups.find(g=>g.id===GROUP_ID)?.members).toEqual([ids.outUser,ids.inUser]);
  const named=(id:string)=>workspace.options.users.find(u=>u.id===id)?.name;
  expect(named(ids.outUser)).toBe(expected[ids.outUser]);
  expect(named(ids.inUser)).toBe(expected[ids.inUser]);
  expect(workspace.options.nativeDocumentRoutingChoices?.people.find(u=>u.id===ids.outUser)?.name).toBe(expected[ids.outUser]);
  expect(await withTenant(H1,async tx=>(await tx.execute(sql`select 1 from person where id=${ids.outPerson}::uuid`)).length)).toBe(0);
 });
});

describe('storedUuidsIn',()=>{
 it('finds ids in nested objects, arrays, object keys and person:<id> role strings, lower-cased and de-duplicated',()=>{
  const a='0F8FAD5B-D9CB-469F-A165-70867728950E',b2='7c9e6679-7425-40de-944b-e07fc1f90ae7',c='16fd2706-8baf-433b-82eb-8c7fada847da',d='886313e1-3b8a-5372-9b90-0c9aee199e5d';
  const found=storedUuidsIn([
   {groups:[{id:'not-an-id',members:[a,b2]}],steps:[{to:`person:${c}`,cc:['role:hr',`person:${a.toLowerCase()}`]}]},
   {[d.toUpperCase()]:{nested:null},'person:not-a-key':1},
   a,
   null,undefined,42,
  ]);
  expect([...found].sort()).toEqual([a.toLowerCase(),b2,c,d].sort());
  expect(new Set(found).size).toBe(found.length);
  expect(storedUuidsIn([])).toEqual([]);
  expect(storedUuidsIn([{name:'no ids here'},['person:'] ])).toEqual([]);
 });
});
