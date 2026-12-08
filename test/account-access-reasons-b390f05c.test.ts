/** Board b390f05c — app.account_access_reasons (migration 8750) and readAccountAccessReasons: why a login's account
 * actions are unavailable, read once for many logins. Real database, fictional people. It proves:
 *  - a live HR sign-in identity reads ok for a group administrator and for a company administrator who manages it;
 *  - outside a company administrator's companies it reads out_of_scope and names only the companies they do not manage,
 *    or none when only group administration can manage it; the account actions themselves still refuse;
 *  - a live identity of another provider reads other_provider; no live identity at all reads no_login;
 *  - can_create follows app.manual_identity_target's admission (group administrator, placeholder login, no identity
 *    ever, one login for the person, not blocked, employment not ended) and is never true for a company administrator;
 *  - a non-administrator gets no rows from the function itself, and nothing is read for another provider or bad ids. */
import {randomUUID} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {sql} from 'drizzle-orm';
import * as schema from '../db/schema';
import {withTenant} from '../db/client';
import {readAccountAccessReasons,readManagedAccount} from '../core/account-management';
import {createManualAccount} from '../core/manual-identity';
import {hireEmployee} from '../core/org';
import {bootstrapInternalOwner} from '../lib/internal-auth/bootstrap';
import {internalIssuer} from '../lib/internal-auth/config';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,harnessSnapshot,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

let base:Base;
beforeAll(migrateTestDb);
beforeEach(async()=>{
 await resetDb();base=await seedBase();
 vi.stubEnv('AUTH_PROVIDER','internal');vi.stubEnv('AUTH_PUBLIC_ORIGIN','https://hr.test');vi.stubEnv('AUTH_SESSION_KEY','9'.repeat(64));
 vi.stubEnv('AUTH_DEFAULT_ORGANIZATION','alpha');
 await bootstrapInternalOwner(owner.client,{appUserId:base.adminUserId,organization:'alpha',username:'owner',email:'owner@example.test',password:'Temporary private passphrase 722!',installationOperator:true});
});
afterEach(()=>{vi.unstubAllEnvs();});afterAll(closeAll);

const group=()=>({...adminCtx(base),grants:[{role:'hr_admin',companyId:null}]});
const scoped=()=>({...adminCtx(base),grants:[{role:'hr_admin',companyId:base.companyId}]});
async function company(name:string){
 const [c]=await owner.db.insert(schema.company).values({tenantId:base.tenantId,legalName:name}).returning({id:schema.company.id});
 const [d]=await owner.db.insert(schema.department).values({tenantId:base.tenantId,companyId:c.id,name:'Fictional Desk'}).returning({id:schema.department.id});
 return {companyId:c.id,departmentId:d.id};
}
async function hire(name:string,at:{companyId:string;departmentId:string}={companyId:base.companyId,departmentId:base.deptA},hiredOn=todayInKualaLumpur()){
 const slug=name.toLowerCase().replace(/[^a-z]+/g,'.');
 const e=await hireEmployee(group(),{person:{fullName:name,primaryEmail:`${slug}@example.test`},...at,employmentType:'full_time',hiredOn});
 return {personId:e.personId,slug};
}
/** A login row that never received a sign-in identity (what activation and imports leave behind). */
async function placeholder(personId:string|null){
 const [u]=await owner.db.insert(schema.appUser).values({tenantId:base.tenantId,workosUserId:`provision:${randomUUID()}`,personId}).returning({id:schema.appUser.id});
 return u.id;
}
const identity=(appUserId:string,issuer:string,revoked=false)=>owner.db.insert(schema.appExternalIdentity)
 .values({issuer,subject:randomUUID(),appUserId,...(revoked?{revokedAt:new Date()}:{})});
const signIn=async(personId:string,slug:string)=>createManualAccount(group(),{id:randomUUID(),personId,username:slug,email:`${slug}@example.test`,role:'employee',companyId:null,password:'Temporary private passphrase 722!',ownershipAttested:true});
const shape=(reason:string,change:Record<string,unknown>={})=>({reason,canCreate:false,companies:[],...change});

describe('why a login’s account actions are unavailable (board b390f05c, migration 8750)',()=>{
 it('reads every reason for many logins in one call, and company administrators see only their side of the scope',async()=>{
  const beta=await company('Fictional Beta Sdn Bhd');
  const inside=await hire('Fictional Aina Inside');const insideUser=await signIn(inside.personId,inside.slug);
  const outside=await hire('Fictional Bala Outside',beta);const outsideUser=await signIn(outside.personId,outside.slug);
  // A company role in a company the administrator does manage is not named.
  await owner.db.insert(schema.roleAssignment).values({tenantId:base.tenantId,appUserId:outsideUser,role:'hr_admin',companyId:base.companyId});
  const none=await hire('Fictional Chen Nologin');const noneUser=await placeholder(none.personId);
  const other=await hire('Fictional Devi Keycloak');const otherUser=await placeholder(other.personId);
  await identity(otherUser,'https://keycloak.example.test/realms/fictional');
  const ids=[insideUser,outsideUser,noneUser,otherUser,base.adminUserId];

  const forGroup=await readAccountAccessReasons(group(),[...ids,randomUUID(),'not-a-uuid',insideUser.toUpperCase()]);
  expect(Object.keys(forGroup).sort()).toEqual(ids.map(id=>id.toLowerCase()).sort());
  expect(forGroup[insideUser]).toMatchObject(shape('ok',{personId:inside.personId}));
  expect(forGroup[outsideUser]).toMatchObject(shape('ok'));
  expect(forGroup[base.adminUserId]).toMatchObject(shape('ok'));
  expect(forGroup[noneUser]).toEqual({reason:'no_login',personId:none.personId,canCreate:true,companies:[]});
  expect(forGroup[otherUser]).toMatchObject(shape('other_provider',{personId:other.personId}));

  const forCompany=await readAccountAccessReasons(scoped(),ids);
  expect(forCompany[insideUser]).toMatchObject(shape('ok'));
  expect(forCompany[outsideUser]).toMatchObject(shape('out_of_scope',{companies:['Fictional Beta Sdn Bhd']}));
  // The installation owner holds a group-wide role: only group administration manages it, so no company is named.
  expect(forCompany[base.adminUserId]).toMatchObject(shape('out_of_scope',{companies:[]}));
  // A company administrator may see that a login is missing, never create one.
  expect(forCompany[noneUser]).toMatchObject(shape('no_login',{canCreate:false}));
  expect(forCompany[otherUser]).toMatchObject(shape('other_provider'));
  // The reason never admits an action: the account read still refuses outside the scope and allows inside it.
  await expect(readManagedAccount(scoped(),outsideUser)).rejects.toThrow('forbidden');
  await expect(readManagedAccount(scoped(),noneUser)).rejects.toThrow('forbidden');
  expect((await readManagedAccount(scoped(),insideUser)).username).toBe(inside.slug);
 });

 it('offers Create sign-in account only where app.manual_identity_target would admit the person',async()=>{
  const revoked=await hire('Fictional Ezra Revoked');const revokedUser=await placeholder(revoked.personId);
  await identity(revokedUser,internalIssuer(base.tenantId),true);
  const twice=await hire('Fictional Farah Twice');const twiceA=await placeholder(twice.personId),twiceB=await placeholder(twice.personId);
  const archived=await hire('Fictional Gopal Archived');const archivedUser=await placeholder(archived.personId);
  await owner.db.execute(sql`update app_user set archived_at=now() where id=${archivedUser}`);
  const ended=await hire('Fictional Hana Ended',{companyId:base.companyId,departmentId:base.deptA},'2019-01-02');const endedUser=await placeholder(ended.personId);
  await owner.db.execute(sql`update employment set terminated_on='2020-01-31' where person_id=${ended.personId}`);
  const [external]=await owner.db.insert(schema.person).values({tenantId:base.tenantId,fullName:'Fictional Ivan External',primaryEmail:'ivan@example.test'}).returning({id:schema.person.id});
  const externalUser=await placeholder(external.id);
  const personless=await placeholder(null);
  const seeded=await owner.db.insert(schema.appUser).values({tenantId:base.tenantId,workosUserId:`real-subject-${randomUUID()}`,personId:(await hire('Fictional Jo Bound')).personId}).returning({id:schema.appUser.id});

  const read=await readAccountAccessReasons(group(),[revokedUser,twiceA,twiceB,archivedUser,endedUser,externalUser,personless,seeded[0].id]);
  for(const id of [revokedUser,twiceA,twiceB,archivedUser,endedUser,personless,seeded[0].id])expect(read[id],id).toMatchObject(shape('no_login',{canCreate:false}));
  // An External User (a person with no employment) may get a login, as the Create form allows.
  expect(read[externalUser]).toMatchObject(shape('no_login',{canCreate:true,personId:external.id}));
  expect(read[personless].personId).toBeNull();
 });

 it('returns nothing to a non-administrator, another provider or an empty request',async()=>{
  const none=await hire('Fictional Kumar Nologin');const noneUser=await placeholder(none.personId);
  const employee={tenantId:base.tenantId,userId:noneUser,roles:['employee'],entitlements:harnessSnapshot(base.tenantId)};
  const rows=await withTenant(employee,tx=>tx.execute(sql`select * from app.account_access_reasons(${`{${noneUser}}`}::uuid[],${internalIssuer(base.tenantId)})`)) as unknown as unknown[];
  expect(rows).toEqual([]);
  expect(await readAccountAccessReasons(employee,[noneUser])).toEqual({});
  expect(await readAccountAccessReasons(group(),[])).toEqual({});
  vi.stubEnv('AUTH_PROVIDER','keycloak');
  expect(await readAccountAccessReasons(group(),[noneUser])).toEqual({});
 });
});
