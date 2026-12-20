/** Board 15c75a96 — Security Center > Users: edit an External User's sign-in details, correct a Pending Activation
 * email and delete (tombstone) an External login, against the real embedded HR login, its encrypted private records
 * and migration 7700's definers. Every name, username, address and password here is invented.
 *
 * It proves, with independent expected values:
 *  - rename: the new username signs in and the old one is refused; web and native sessions and refresh tokens end;
 *    the password, authenticator secret and recovery codes are byte-for-byte unchanged; the person's work email and
 *    the credential's recovery email move together; the before/after event holds no password or secret;
 *  - uniqueness: a username or email held in this organisation is refused with nothing changed; the same username or
 *    email in another organisation is allowed; an open or accepted invitation for another person holds its email;
 *  - authority: company-scoped HR administrators, managers, employees, payroll partners, a forged group claim and
 *    another tenant's login are refused in the service and in SQL; own login, merged-away login, merge master and a
 *    target ranked the same as the actor are refused; Internal users (current and former employees, and an employment
 *    inserted while the deletion waits on the person lock) are refused; a wrong typed confirmation changes nothing;
 *  - delete: the credential, login index and every subject-owned auth record are gone; identities are revoked,
 *    archived_at is set, roles, the assistant and the open invitation are revoked with their events; the app_user and
 *    person rows remain and history still names the person; the login leaves the Users list and the duplicate tabs,
 *    Restore is refused, and sign-in fails;
 *  - reuse: after a delete the same username and email make a new account with a new subject and app_user and no
 *    old grant;
 *  - Pending Activation: the old invitation token stops working and a fresh invitation goes to the corrected address
 *    with the same role and scope;
 *  - a compatibility provider refuses both actions. */
import {randomUUID,createHash} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {generate} from 'otplib';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {bootstrapInternalOwner} from '../lib/internal-auth/bootstrap';
import {changeInitialPassword,credentialByLogin,readSession,rotateRefresh,startLogin,verifyMfa,type AuthReply,type Credential} from '../lib/internal-auth/service';
import {createManualAccount} from '../core/manual-identity';
import {changeExternalAccountDetails,deleteExternalAccount,listDeletedLoginIds,readAccountOverview,ExternalAccountError} from '../core/account-management';
import {changePendingActivationEmail,inviteUser,setAppUserArchived,type AuthProvider} from '../core/auth';
import {grantAssistant} from '../core/assistant-grant';
import {assignRole} from '../core/admin';
import {readLoginDuplicates} from '../core/login-duplicates';
import {parseKeysetPageQuery} from '../lib/pagination';
import {hireEmployee} from '../core/org';
import {todayInKualaLumpur} from '../lib/hr-date';
import {pgErrorChain} from '../lib/db-error';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const temp='Temporary private passphrase 722!';
const final='A brand new secret phrase 933!';
const provider:AuthProvider={sendInvitation:async()=>({invitationId:'fictional'}),revokeInvitation:async()=>{},sendPasswordReset:async()=>{},endSession:async()=>{},emailReadiness:async()=>null};
let base:Base,other:Base;
beforeAll(migrateTestDb);
beforeEach(async()=>{
 await resetDb();base=await seedBase();other=await seedBase();
 vi.stubEnv('AUTH_PROVIDER','internal');vi.stubEnv('AUTH_PUBLIC_ORIGIN','https://hr.test');vi.stubEnv('AUTH_SESSION_KEY','9'.repeat(64));
 vi.stubEnv('AUTH_DEFAULT_ORGANIZATION','alpha');
 await bootstrapInternalOwner(owner.client,{appUserId:base.adminUserId,organization:'alpha',username:'owner',email:'owner@example.test',password:temp,installationOperator:true});
 await bootstrapInternalOwner(owner.client,{appUserId:other.adminUserId,organization:'beta',username:'owner',email:'owner.beta@example.test',password:temp,installationOperator:false});
});
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});
afterAll(closeAll);

const group=(b:Base=base):SessionContext=>({...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]});
function challenge(value:AuthReply){if(!('challenge' in value))throw new Error('Expected challenge');return value.challenge;}
function completed(value:AuthReply){if(value.step!=='complete')throw new Error('Expected full session');return value;}
const refusal=async(work:Promise<unknown>)=>{try{await work;}catch(error){return error instanceof ExternalAccountError?error.code:`other:${String((error as Error)?.message)}`;}return 'accepted';};

/** A fictional External User (a login contact with no employment) with a finished first sign-in and authenticator,
 * signed in on the web and on a phone. */
async function externalLogin(username:string,email:string,b:Base=base,org='alpha',role='employee'){
 const userId=await createManualAccount(group(b),{id:randomUUID(),personId:null,fullName:`Fictional ${username}`,username,email,role,companyId:null,password:temp,ownershipAttested:true});
 let next=await startLogin({organization:org,username,password:temp,native:true});
 if(next.step==='password')next=await changeInitialPassword(challenge(next),final,true);
 if(next.step!=='enroll'||!next.secret)throw new Error('Expected first-sign-in enrolment');
 const secret=next.secret;const phone=completed(await verifyMfa(challenge(next),await generate({secret}),true));
 const c=(await credentialByLogin(org,username))!;
 const web=await startLogin({organization:org,username,password:final,native:false});
 const browser=completed(await verifyMfa(challenge(web),await generate({secret,epoch:(c.lastStep+1)*30}),false));
 const [row]=await owner.db.execute<{person_id:string}>(sql`select person_id::text from app_user where id=${userId}::uuid`);
 return {userId,personId:row.person_id,secret,phone,browser};
}
const personEmail=async(personId:string)=>(await owner.db.execute<{e:string}>(sql`select primary_email as e from person where id=${personId}::uuid`))[0]?.e;
const authRecords=async(subject:string)=>Number((await owner.db.execute<{n:number}>(sql`select count(*)::int n from app_internal_auth_record where owner_id=${subject}::uuid`))[0].n);
const latest=async(userId:string,eventType:string)=>(await owner.db.execute<{payload:Record<string,unknown>;actor_id:string}>(sql`select payload,actor_id::text from domain_event
 where aggregate_id=${userId}::uuid and event_type=${eventType} order by sequence desc limit 1`))[0];
async function roleCtx(b:Base,role:string,companyId:string|null):Promise<SessionContext>{
 const [p]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,${`Fictional ${role}`},${`${role}-${randomUUID()}@example.test`}) returning id::text`);
 await owner.db.execute(sql`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on) values(${b.tenantId}::uuid,${p.id}::uuid,${b.companyId}::uuid,${`R-${randomUUID().slice(0,8)}`},'2020-01-01')`);
 const [u]=await owner.db.execute<{id:string}>(sql`insert into app_user(tenant_id,workos_user_id,person_id) values(${b.tenantId}::uuid,${`user_${randomUUID()}`},${p.id}::uuid) returning id::text`);
 await owner.db.execute(sql`insert into role_assignment(tenant_id,app_user_id,company_id,role) values(${b.tenantId}::uuid,${u.id}::uuid,${companyId}::uuid,${role})`);
 return {...adminCtx(b),userId:u.id,personId:p.id,roles:[role],grants:[{role,companyId}]};
}

describe('Edit sign-in details of an External User',()=>{
 it('renames and corrects the email: the new username signs in, sessions end, the authenticator is unchanged',async()=>{
  const target=await externalLogin('ext.auditor','ext.auditor@example.test');
  const before=(await credentialByLogin('alpha','ext.auditor'))!;
  expect(before.totpSecret).toBe(target.secret);expect(before.recoveryHashes.length).toBe(8);
  await changeExternalAccountDetails(group(),target.userId,{username:' EXT.Renamed ',email:'Ext.Renamed@Example.test',reason:'Corrected a typo made at creation'});
  const after=(await credentialByLogin('alpha','ext.renamed'))!;
  expect(after.subject).toBe(before.subject);
  expect([after.username,after.email,after.emailVerified]).toEqual(['ext.renamed','ext.renamed@example.test',true]);
  expect([after.password,after.totpSecret,after.recoveryHashes,after.lastStep]).toEqual([before.password,before.totpSecret,before.recoveryHashes,before.lastStep]);
  expect(after.version).not.toBe(before.version);
  expect(await credentialByLogin('alpha','ext.auditor')).toBeNull();
  expect(await personEmail(target.personId)).toBe('ext.renamed@example.test');
  // Every session and refresh token ended.
  expect(await readSession(target.browser.access_token,false)).toBeNull();
  expect(await readSession(target.phone.access_token,true)).toBeNull();
  await expect(rotateRefresh(target.phone.refresh_token!)).rejects.toMatchObject({code:'invalidLogin'});
  // The old username is refused; the new one reaches the unchanged authenticator.
  await expect(startLogin({organization:'alpha',username:'ext.auditor',password:final,native:false})).rejects.toMatchObject({code:'invalidLogin'});
  // The password is accepted under the new username and the unchanged authenticator is asked for next.
  const next=await startLogin({organization:'alpha',username:'ext.renamed',password:final,native:false});
  expect(next.step).toBe('mfa');
  const event=await latest(target.userId,'app-user.account-details-changed');
  expect(event.actor_id).toBe(base.adminUserId);
  expect(event.payload).toMatchObject({reason:'Corrected a typo made at creation',before:{username:'ext.auditor',email:'ext.auditor@example.test'},after:{username:'ext.renamed',email:'ext.renamed@example.test'}});
  const text=JSON.stringify(event.payload);
  for(const secret of [final,temp,target.secret,before.password!,...before.recoveryHashes])expect(text).not.toContain(secret);
 },60_000);

 it('refuses a username or email another account holds here, and allows the same values in another organisation',async()=>{
  const target=await externalLogin('ext.first','ext.first@example.test');
  await externalLogin('ext.second','ext.second@example.test');
  const before=(await credentialByLogin('alpha','ext.first'))!;
  expect(await refusal(changeExternalAccountDetails(group(),target.userId,{username:'ext.second',reason:'Fictional duplicate check'}))).toBe('username-taken');
  expect(await refusal(changeExternalAccountDetails(group(),target.userId,{email:'ext.second@example.test',reason:'Fictional duplicate check'}))).toBe('email-taken');
  // An open invitation and an accepted invitation for other people hold their addresses.
  await inviteUser(group(),{fullName:'Fictional Invitee',email:'invitee@example.test',role:'employee'},provider);
  expect(await refusal(changeExternalAccountDetails(group(),target.userId,{email:'invitee@example.test',reason:'Fictional duplicate check'}))).toBe('email-taken');
  const [accepted]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${base.tenantId}::uuid,'Fictional Accepted','accepted-person@example.test') returning id::text`);
  await owner.db.execute(sql`insert into app_invitation(tenant_id,email,role,person_id,token_hash,status,expires_at) values(${base.tenantId}::uuid,'accepted@example.test','employee',${accepted.id}::uuid,${randomUUID()},'accepted',now()+interval '7 days')`);
  expect(await refusal(changeExternalAccountDetails(group(),target.userId,{email:'accepted@example.test',reason:'Fictional duplicate check'}))).toBe('email-taken');
  expect(await refusal(changeExternalAccountDetails(group(),target.userId,{username:'ext.first',email:'ext.first@example.test',reason:'Fictional no-op check'}))).toBe('unchanged');
  for(const value of ['ab','service-account-x','bad name','x'.repeat(65)])
   expect(await refusal(changeExternalAccountDetails(group(),target.userId,{username:value,reason:'Fictional validation check'}))).toBe('invalid');
  expect(await refusal(changeExternalAccountDetails(group(),target.userId,{email:'not-an-address',reason:'Fictional validation check'}))).toBe('invalid');
  expect(await refusal(changeExternalAccountDetails(group(),target.userId,{email:'fine@example.test',reason:'abc'}))).toBe('invalid');
  // Nothing changed by any refusal.
  const unchanged=(await credentialByLogin('alpha','ext.first'))!;
  expect([unchanged.version,unchanged.email]).toEqual([before.version,before.email]);
  expect(await personEmail(target.personId)).toBe('ext.first@example.test');
  // The same username and email in another organisation (tenant) do not conflict.
  await externalLogin('ext.cross','cross@example.test',other,'beta');
  await changeExternalAccountDetails(group(),target.userId,{username:'ext.cross',email:'cross@example.test',reason:'Fictional cross-organisation check'});
  expect((await credentialByLogin('alpha','ext.cross'))?.subject).toBe(before.subject);
  expect((await credentialByLogin('beta','ext.cross'))?.subject).not.toBe(before.subject);
 },90_000);

 it('refuses unauthorised actors, a forged claim, another tenant, own login, peers and merged logins, in the service and in SQL',async()=>{
  const target=await externalLogin('ext.target','ext.target@example.test');
  const actors=[await roleCtx(base,'hr_admin',base.companyId),await roleCtx(base,'manager',null),await roleCtx(base,'employee',null),await roleCtx(base,'payroll_partner',base.companyId)];
  for(const actor of actors){
   expect(await refusal(changeExternalAccountDetails(actor,target.userId,{username:'ext.taken',reason:'Fictional unauthorised edit'}))).toBe('forbidden');
   expect(await refusal(deleteExternalAccount(actor,target.userId,{reason:'Fictional unauthorised delete',confirmation:'ext.target'}))).toBe('forbidden');
  }
  // A company-scoped administrator claiming group administration: the database's principal proof refuses it.
  const forged={...actors[0],grants:[{role:'hr_admin',companyId:null}]};
  expect(await refusal(changeExternalAccountDetails(forged,target.userId,{username:'ext.taken',reason:'Fictional forged claim'}))).toBe('forbidden');
  await expect(withTenant(actors[0],tx=>tx.execute(sql`select * from app.external_login_admit(${target.userId}::uuid,'x','edit')`))).rejects.toThrow();
  // Another tenant's login is invisible to this tenant's administrator.
  const foreign=await externalLogin('ext.foreign','foreign@example.test',other,'beta');
  expect(await refusal(deleteExternalAccount(group(),foreign.userId,{reason:'Fictional cross-tenant delete',confirmation:'ext.foreign'}))).toBe('forbidden');
  expect((await credentialByLogin('beta','ext.foreign'))?.enabled).toBe(true);
  // Own login, in the service and in SQL.
  expect(await refusal(deleteExternalAccount(group(),base.adminUserId,{reason:'Fictional own delete',confirmation:'owner'}))).toBe('own-login');
  const ownSql=await withTenant(group(),tx=>tx.execute(sql`select * from app.external_login_admit(${base.adminUserId}::uuid,'x','delete')`)).then(()=>null,(error:unknown)=>error);
  expect(pgErrorChain(ownSql).map(link=>link.message).join(' | ')).toContain('own login');
  // A peer group administrator (same rank as the actor) and a super administrator are refused.
  const peer=await externalLogin('ext.peer','peer@example.test');
  await assignRole(group(),{appUserId:peer.userId,role:'hr_admin'});
  expect(await refusal(changeExternalAccountDetails(group(),peer.userId,{username:'ext.peer2',reason:'Fictional peer edit'}))).toBe('higher-authority');
  expect(await refusal(deleteExternalAccount(group(),peer.userId,{reason:'Fictional peer delete',confirmation:'ext.peer'}))).toBe('higher-authority');
  // Merged away (edit and delete) and merge master (delete only; renaming a master is allowed).
  const master=await externalLogin('ext.master','master@example.test');
  await owner.db.execute(sql`insert into app_user_merge(tenant_id,master_app_user_id,merged_app_user_id,match_basis,group_key_digest,merged_by,reason)
   values(${base.tenantId}::uuid,${master.userId}::uuid,${target.userId}::uuid,'email',${'a'.repeat(64)},${base.adminUserId}::uuid,'Fictional merge')`);
  expect(await refusal(changeExternalAccountDetails(group(),target.userId,{username:'ext.taken',reason:'Fictional merged edit'}))).toBe('merged');
  expect(await refusal(deleteExternalAccount(group(),target.userId,{reason:'Fictional merged delete',confirmation:'ext.target'}))).toBe('merged');
  expect(await refusal(deleteExternalAccount(group(),master.userId,{reason:'Fictional master delete',confirmation:'ext.master'}))).toBe('merge-master');
  await changeExternalAccountDetails(group(),master.userId,{username:'ext.master2',reason:'Fictional master rename'});
  // The installation operator's login is never deleted here.
  const operator=await externalLogin('ext.operator','operator@example.test');
  const operatorSubject=(await credentialByLogin('alpha','ext.operator'))!.subject;
  await owner.db.execute(sql`insert into deployment_identity_operator(issuer,subject,test_email)
   select issuer,subject,'operator.test@example.test' from app_external_identity where subject=${operatorSubject}`);
  expect(await refusal(deleteExternalAccount(group(),operator.userId,{reason:'Fictional operator delete',confirmation:'ext.operator'}))).toBe('operator');
  expect((await credentialByLogin('alpha','ext.operator'))?.subject).toBe(operatorSubject);
  // A compatibility provider refuses both actions before any read.
  vi.stubEnv('AUTH_PROVIDER','workos');
  expect(await refusal(changeExternalAccountDetails(group(),master.userId,{username:'ext.master3',reason:'Fictional provider check'}))).toBe('provider');
  expect(await refusal(deleteExternalAccount(group(),master.userId,{reason:'Fictional provider check',confirmation:'ext.master2'}))).toBe('provider');
 },120_000);

 it('refuses Internal users: current and former employees, and an employment inserted while the delete waits',async()=>{
  const employee=await hireEmployee(group(),{person:{fullName:'Fictional Employee Login',primaryEmail:'employee.login@example.test'},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:todayInKualaLumpur()});
  const userId=await createManualAccount(group(),{id:randomUUID(),personId:employee.personId,username:'staff.login',email:'employee.login@example.test',role:'employee',companyId:null,password:temp,ownershipAttested:true});
  expect(await refusal(changeExternalAccountDetails(group(),userId,{username:'staff.renamed',reason:'Fictional internal edit'}))).toBe('internal');
  expect(await refusal(deleteExternalAccount(group(),userId,{reason:'Fictional internal delete',confirmation:'staff.login'}))).toBe('internal');
  await owner.db.execute(sql`update employment set terminated_on='2021-01-31',last_working_date='2021-01-31',hired_on='2020-01-01' where person_id=${employee.personId}::uuid`);
  expect(await refusal(deleteExternalAccount(group(),userId,{reason:'Fictional former employee delete',confirmation:'staff.login'}))).toBe('internal');
  // A concurrent hire: the employment row is inserted (uncommitted, holding the person key) before the delete starts;
  // the delete waits on the person lock and, once the hire commits, sees the employment and refuses.
  const target=await externalLogin('ext.hired','hired@example.test');
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  let inserted!:()=>void;const ready=new Promise<void>(resolve=>{inserted=resolve;});
  const hire=owner.client.begin(async tx=>{
   await tx.unsafe(`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on) values('${base.tenantId}','${target.personId}','${base.companyId}','CH-${randomUUID().slice(0,8)}','${todayInKualaLumpur()}')`);
   inserted();await gate;
  });
  await ready;
  const deletion=refusal(deleteExternalAccount(group(),target.userId,{reason:'Fictional concurrent hire delete',confirmation:'ext.hired'}));
  for(let i=0;i<50;i++){
   const [waiting]=await owner.db.execute<{n:number}>(sql`select count(*)::int n from pg_stat_activity where wait_event_type='Lock' and datname=current_database()`);
   if(Number(waiting.n)>0)break;
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  release();await hire;
  expect(await deletion).toBe('internal');
  expect((await credentialByLogin('alpha','ext.hired'))?.enabled).toBe(true);
  expect(Number((await owner.db.execute<{n:number}>(sql`select count(*)::int n from app_user_deletion where app_user_id=${target.userId}::uuid`))[0].n)).toBe(0);
 },120_000);
});

describe('Delete an External login',()=>{
 it('tombstones the login: every way in removed, records kept, history names intact, gone from listings, not restorable',async()=>{
  const target=await externalLogin('ext.leaver','leaver@example.test');
  const subject=(await credentialByLogin('alpha','ext.leaver'))!.subject;
  await assignRole(group(),{appUserId:target.userId,role:'payroll_partner',companyId:base.companyId});
  await grantAssistant(group(),{appUserId:target.userId});
  const [invitation]=await owner.db.execute<{id:string}>(sql`insert into app_invitation(tenant_id,email,role,person_id,token_hash,status,expires_at)
   values(${base.tenantId}::uuid,'leaver@example.test','employee',${target.personId}::uuid,${randomUUID()},'pending',now()+interval '7 days') returning id::text`);
  // A second login of another person sharing the work email makes a Duplicate Work Email Address group.
  const [twin]=await owner.db.execute<{id:string}>(sql`with p as (insert into person(tenant_id,full_name,primary_email) values(${base.tenantId}::uuid,'Fictional Twin','leaver@example.test') returning id)
   insert into app_user(tenant_id,workos_user_id,person_id) select ${base.tenantId}::uuid,${`user_${randomUUID()}`},id from p returning id::text`);
  const groupsOf=async()=>(await readLoginDuplicates(group(),'email',parseKeysetPageQuery({}))).groups.flatMap(g=>g.accounts.map(a=>a.appUserId));
  expect(await groupsOf()).toEqual(expect.arrayContaining([target.userId,twin.id]));
  expect(await authRecords(subject)).toBeGreaterThan(2);
  const [roleCount]=await owner.db.execute<{n:number}>(sql`select count(*)::int n from role_assignment where app_user_id=${target.userId}::uuid`);
  expect(Number(roleCount.n)).toBe(2);
  // A wrong typed confirmation changes nothing.
  expect(await refusal(deleteExternalAccount(group(),target.userId,{reason:'Fictional contract ended',confirmation:'ext.leavr'}))).toBe('confirmation');
  expect(await refusal(deleteExternalAccount(group(),target.userId,{reason:'Fictional contract ended',confirmation:''}))).toBe('confirmation');
  expect((await credentialByLogin('alpha','ext.leaver'))?.subject).toBe(subject);
  await deleteExternalAccount(group(),target.userId,{reason:'Fictional contract ended',confirmation:'EXT.Leaver'});
  // Every way in is gone.
  expect(await credentialByLogin('alpha','ext.leaver')).toBeNull();
  expect(await authRecords(subject)).toBe(0);
  expect(await readSession(target.browser.access_token,false)).toBeNull();
  await expect(rotateRefresh(target.phone.refresh_token!)).rejects.toMatchObject({code:'invalidLogin'});
  await expect(startLogin({organization:'alpha',username:'ext.leaver',password:final,native:false})).rejects.toMatchObject({code:'invalidLogin'});
  const [facts]=await owner.db.execute<{archived:boolean;live_identities:number;revoked_identities:number;roles:number;assistant:number;invitation:string;deleted_by:string;reason:string;person_name:string}>(sql`
   select u.archived_at is not null as archived,
    (select count(*)::int from app_external_identity i where i.app_user_id=u.id and i.revoked_at is null) as live_identities,
    (select count(*)::int from app_external_identity i where i.app_user_id=u.id and i.revoked_at is not null) as revoked_identities,
    (select count(*)::int from role_assignment r where r.app_user_id=u.id) as roles,
    (select count(*)::int from assistant_grant g where g.app_user_id=u.id and g.revoked_at is null) as assistant,
    (select status from app_invitation where id=${invitation.id}::uuid) as invitation,
    d.deleted_by::text,d.reason,p.full_name as person_name
   from app_user u join app_user_deletion d on d.app_user_id=u.id join person p on p.id=u.person_id where u.id=${target.userId}::uuid`);
  expect(facts).toEqual({archived:true,live_identities:0,revoked_identities:1,roles:0,assistant:0,invitation:'revoked',deleted_by:base.adminUserId,reason:'Fictional contract ended',person_name:'Fictional ext.leaver'});
  const types=(await owner.db.execute<{event_type:string}>(sql`select event_type from domain_event where tenant_id=${base.tenantId}::uuid
   and occurred_at>now()-interval '1 hour' and (aggregate_id=${target.userId}::uuid or payload->>'appUserId'=${target.userId} or aggregate_id=${invitation.id}::uuid) order by sequence`)).map(r=>r.event_type);
  expect(types.filter(t=>t==='role.revoked').length).toBe(2);
  expect(types).toEqual(expect.arrayContaining(['assistant-grant.revoked','app-user.invitation.revoked','app-user.account-deleted']));
  const deleted=await latest(target.userId,'app-user.account-deleted');
  expect(deleted.payload).toMatchObject({reason:'Fictional contract ended',username:'ext.leaver',email:'leaver@example.test',assistantRemoved:true,identitiesRevoked:1,invitationsRevoked:1});
  expect(JSON.stringify(deleted.payload)).not.toContain(final);expect(JSON.stringify(deleted.payload)).not.toContain(target.secret);
  // History still names the person: their own sign-in events resolve the actor through app_user to person.
  const [actor]=await owner.db.execute<{name:string}>(sql`select p.full_name as name from domain_event d join app_user u on u.id=d.actor_id join person p on p.id=u.person_id
   where d.actor_id=${target.userId}::uuid and d.event_type='app-user.logged-in' limit 1`);
  expect(actor?.name).toBe('Fictional ext.leaver');
  // Gone from the Users list and the duplicate tabs; the account page shows the deletion; Restore and a second
  // delete or edit are refused.
  expect([...await listDeletedLoginIds(group())]).toEqual([target.userId]);
  expect(await groupsOf()).not.toContain(target.userId);
  expect(await groupsOf()).not.toContain(twin.id);
  expect((await readAccountOverview(group(),target.userId))?.deletion).toMatchObject({reason:'Fictional contract ended',deletedByName:null});
  await expect(setAppUserArchived(group(),{appUserId:target.userId,archived:false})).rejects.toThrow('deleted');
  expect(await refusal(deleteExternalAccount(group(),target.userId,{reason:'Fictional second delete',confirmation:'ext.leaver'}))).toBe('deleted');
  expect(await refusal(changeExternalAccountDetails(group(),target.userId,{username:'ext.back',reason:'Fictional revive attempt'}))).toBe('deleted');
  // A tenant administrator of another tenant sees nothing.
  expect([...await listDeletedLoginIds(group(other))]).toEqual([]);
  // The forget definer refuses a subject that was not deleted.
  const live=(await credentialByLogin('alpha','owner'))!.subject;
  await expect(withTenant(group(),tx=>tx.execute(sql`select app.internal_auth_forget(${live}::uuid)`))).rejects.toThrow();
  expect(await authRecords(live)).toBeGreaterThan(0);
 },120_000);

 it('frees the username and email: a new account gets a new subject and app_user and no old grant',async()=>{
  const target=await externalLogin('ext.reuse','reuse@example.test');
  const old=(await credentialByLogin('alpha','ext.reuse'))!;
  await assignRole(group(),{appUserId:target.userId,role:'payroll_partner',companyId:base.companyId});
  await grantAssistant(group(),{appUserId:target.userId});
  await deleteExternalAccount(group(),target.userId,{reason:'Fictional contractor left',confirmation:'ext.reuse'});
  const next=await externalLogin('ext.reuse','reuse@example.test');
  expect(next.userId).not.toBe(target.userId);expect(next.personId).not.toBe(target.personId);
  const created=(await credentialByLogin('alpha','ext.reuse'))!;
  expect(created.subject).not.toBe(old.subject);
  const roles=(await owner.db.execute<{role:string}>(sql`select role::text from role_assignment where app_user_id=${next.userId}::uuid order by role`)).map(r=>r.role);
  expect(roles).toEqual(['employee']);
  const [assistant]=await owner.db.execute<{n:number}>(sql`select count(*)::int n from assistant_grant where app_user_id=${next.userId}::uuid`);
  expect(Number(assistant.n)).toBe(0);
  // The deleted login stays deleted and keeps no grant.
  const [deletedRoles]=await owner.db.execute<{n:number}>(sql`select count(*)::int n from role_assignment where app_user_id=${target.userId}::uuid`);
  expect(Number(deletedRoles.n)).toBe(0);
  // An invitation to the freed address for a new contact is allowed too.
  await externalLogin('ext.again','again@example.test').then(login=>deleteExternalAccount(group(),login.userId,{reason:'Fictional second contractor left',confirmation:'ext.again'}));
  await expect(inviteUser(group(),{fullName:'Fictional Returning Contact',email:'again@example.test',role:'employee'},provider)).resolves.toMatchObject({invitationId:expect.any(String)});
 },120_000);
});

describe('Correct the email of an External User still Pending Activation',()=>{
 it('replaces the open invitation with a fresh one to the corrected address, same role and scope',async()=>{
  const [p]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${base.tenantId}::uuid,'Fictional Pending Contact','pending.typo@example.test') returning id::text`);
  const sent:string[]=[];
  const recording:AuthProvider={...provider,sendInvitation:async email=>{sent.push(email);return {invitationId:'fictional'};}};
  const first=await inviteUser(group(),{personId:p.id,email:'pending.typo@example.test',role:'payroll_partner',companyId:base.companyId,emailLocale:'ms'},recording);
  const hash=(token:string)=>createHash('sha256').update(token,'utf8').digest('hex');
  expect((await owner.db.execute(sql`select * from app.internal_auth_invitation(${hash(first.token)})`)).length).toBe(1);
  const result=await changePendingActivationEmail(group(),{personId:p.id,email:'Pending.Fixed@example.test',reason:'Fictional typo in the invited address'},recording);
  expect(result.invitationReplaced).toBe(true);
  expect((await owner.db.execute(sql`select * from app.internal_auth_invitation(${hash(first.token)})`)).length).toBe(0);
  const invitations=await owner.db.execute<{id:string;email:string;role:string;company_id:string|null;email_locale:string;status:string}>(sql`select id::text,email,role::text,company_id::text,email_locale,status
   from app_invitation where person_id=${p.id}::uuid order by created_at,id`);
  expect(invitations.map(i=>[i.email,i.status])).toEqual([['pending.typo@example.test','revoked'],['pending.fixed@example.test','pending']]);
  expect(invitations[1]).toMatchObject({role:'payroll_partner',company_id:base.companyId,email_locale:'ms'});
  expect(sent.at(-1)).toBe('pending.fixed@example.test');
  expect(await personEmail(p.id)).toBe('pending.fixed@example.test');
  const event=await latest(p.id,'person.login-contact-email-changed');
  expect(event.payload).toMatchObject({reason:'Fictional typo in the invited address',before:{email:'pending.typo@example.test'},after:{email:'pending.fixed@example.test'},invitationReplaced:true});
  // Without an invitation only the email changes.
  const [q]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${base.tenantId}::uuid,'Fictional Quiet Contact','quiet.typo@example.test') returning id::text`);
  expect(await changePendingActivationEmail(group(),{personId:q.id,email:'quiet.fixed@example.test',reason:'Fictional typo before inviting'},recording)).toEqual({invitationReplaced:false});
  expect(await personEmail(q.id)).toBe('quiet.fixed@example.test');
 },60_000);

 it('refuses a held address, an Internal person, a person with a login, other tenants and non-group administrators',async()=>{
  const login=await externalLogin('ext.holder','holder@example.test');
  const [p]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${base.tenantId}::uuid,'Fictional Pending Two','pending.two@example.test') returning id::text`);
  const code=async(work:Promise<unknown>)=>work.then(()=>'accepted',(error:{code?:string})=>error?.code??'other');
  expect(await code(changePendingActivationEmail(group(),{personId:p.id,email:'holder@example.test',reason:'Fictional held address'},provider))).toBe('email-taken');
  expect(await code(changePendingActivationEmail(group(),{personId:login.personId,email:'free@example.test',reason:'Fictional has a login'},provider))).toBe('forbidden');
  const employee=await hireEmployee(group(),{person:{fullName:'Fictional Pending Employee',primaryEmail:'pending.employee@example.test'},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:todayInKualaLumpur()});
  expect(await code(changePendingActivationEmail(group(),{personId:employee.personId,email:'free@example.test',reason:'Fictional internal person'},provider))).toBe('internal');
  expect(await code(changePendingActivationEmail(group(other),{personId:p.id,email:'free@example.test',reason:'Fictional other tenant'},provider))).toBe('forbidden');
  const scoped=await roleCtx(base,'hr_admin',base.companyId);
  expect(await code(changePendingActivationEmail(scoped,{personId:p.id,email:'free@example.test',reason:'Fictional scoped admin'},provider))).toBe('forbidden');
  expect(await code(changePendingActivationEmail(group(),{personId:p.id,email:'pending.two@example.test',reason:'Fictional same address'},provider))).toBe('unchanged');
  expect(await personEmail(p.id)).toBe('pending.two@example.test');
 },60_000);
});
