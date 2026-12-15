/** Board 179689a3 — First-time login temporary password for Pending Activation accounts (core/first-login-password.ts,
 * lib/internal-auth/service.ts, migration 7900) on real private storage, real HR bindings and real invitations. It proves:
 *  - the login stays Pending Activation until its first session, which needs the forced password change (even with the
 *    Password Policy's first-change switch off) and authenticator enrolment; the temporary password is then burned;
 *  - replacing invalidates the previous password and any half-finished sign-in at once; expired and used passwords fail;
 *  - the username starts as the Employee ID, is unique per organisation (two organisations may share one), can be
 *    renamed only while pending;
 *  - invitation and temporary password coexist: whichever completes first wins and withdraws the other, also when both
 *    finish at the same moment (exactly one identity, one way in);
 *  - company-scoped administrators, a role ranked the same as or above the actor, the actor's own login and another
 *    tenant are refused; lockout and rate limits apply;
 *  - the password is never in an audit payload, a log line, a stored record in readable form or a result.
 * All people, emails and passwords are invented. */
import {randomUUID} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {generate} from 'otplib';
import {sql} from 'drizzle-orm';
import {client,withTenant,type SessionContext} from '../db/client';
import {bootstrapInternalOwner} from '../lib/internal-auth/bootstrap';
import {readRecord,writeRecord} from '../lib/internal-auth/store';
import {changeInitialPassword,credentialByLogin,readSession,startLogin,verifyMfa,type AuthReply} from '../lib/internal-auth/service';
import {startInvitation} from '../lib/internal-auth/invitations';
import {inviteUser,type AuthProvider} from '../core/auth';
import {hireEmployee} from '../core/org';
import {todayInKualaLumpur} from '../lib/hr-date';
import {NEW_PASSWORD_REQUIREMENTS} from '../lib/password-policy';
import {savePasswordPolicy} from '../core/password-policy';
import {manageAccount,readManagedAccount,readManagedAccountDirectory,readManagedAccountHistory} from '../core/account-management';
import {FirstLoginPasswordError,readFirstLoginSettings,replaceFirstLoginPassword,setFirstLoginPasswordForPerson} from '../core/first-login-password';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

let base:Base;
const ownerPassword='Fictional admin passphrase 722!';
const P1='Fictional first temporary 381!',P2='Fictional second temporary 492!',P3='Fictional third temporary 503!';
const FINAL='Fictional chosen password 614!',INVITED='Fictional invited password 725!';
const provider:AuthProvider={sendInvitation:async()=>({invitationId:'test'}),revokeInvitation:async()=>{},sendPasswordReset:async()=>{},endSession:async()=>{}};
const group=():SessionContext=>({...adminCtx(base),grants:[{role:'hr_admin',companyId:null}]});
beforeAll(migrateTestDb);
beforeEach(async()=>{
 await resetDb();base=await seedBase();
 vi.stubEnv('AUTH_PROVIDER','internal');vi.stubEnv('AUTH_PUBLIC_ORIGIN','https://hr.test');vi.stubEnv('AUTH_SESSION_KEY','9'.repeat(64));
 vi.stubEnv('AUTH_DEFAULT_ORGANIZATION','alpha');
 await bootstrapInternalOwner(owner.client,{appUserId:base.adminUserId,organization:'alpha',username:'owner',email:'owner@example.test',password:ownerPassword,installationOperator:true});
});
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});afterAll(closeAll);

function challenge(value:AuthReply){if(!('challenge' in value))throw new Error('Expected a challenge');return value.challenge;}
function completed(value:AuthReply){if(value.step!=='complete')throw new Error('Expected a session');return value;}
async function pendingPerson(code='EMP-1042',email=`nur.${randomUUID().slice(0,8)}@example.test`){
 const hired=await hireEmployee(group(),{person:{fullName:'Fictional Nur Example',primaryEmail:email},companyId:base.companyId,departmentId:base.deptA,
  employmentType:'full_time',hiredOn:todayInKualaLumpur(),employeeCode:code});
 return {personId:hired.personId,email};
}
async function setFirst(personId:string,username='emp-1042',password=P1,hours=72,ctx:SessionContext=group()){
 return setFirstLoginPasswordForPerson(ctx,{id:randomUUID(),personId,username,password,confirmPassword:password,hours,role:'employee',companyId:null,attested:true});
}
async function loginOf(personId:string){
 const [row]=await owner.client`select id::text from app_user where tenant_id=${base.tenantId}::uuid and person_id=${personId}::uuid`;
 return row.id as string;
}
async function finishFirstSignIn(username:string,password:string,native=false){
 const login=await startLogin({organization:'alpha',username,password,native});
 expect(login.step).toBe('password');
 const setup=await changeInitialPassword(challenge(login),FINAL,native);
 if(setup.step!=='enroll'||!setup.secret)throw new Error('Expected authenticator enrolment');
 return completed(await verifyMfa(challenge(setup),await generate({secret:setup.secret}),native));
}
async function expectCode(promise:Promise<unknown>,code:string){
 await expect(promise).rejects.toSatisfy((error:unknown)=>error instanceof FirstLoginPasswordError&&error.code===code);
}

describe('first-time login temporary password (board 179689a3)',()=>{
 it('stays Pending until the first session; the change is forced with forceFirstChange off and MFA comes before any session',async()=>{
  await savePasswordPolicy(group(),{enabled:false,interval:90,unit:'days',requirements:{...NEW_PASSWORD_REQUIREMENTS,minLength:12,forceFirstChange:false}},0);
  const {personId}=await pendingPerson();
  const before=Date.now(),result=await setFirst(personId);
  expect(result).toEqual({username:'emp-1042',organization:'alpha',expiresAt:expect.any(Number)});
  expect(result.expiresAt-before).toBeGreaterThanOrEqual(72*3600_000-5_000);expect(result.expiresAt-Date.now()).toBeLessThanOrEqual(72*3600_000);
  const userId=await loginOf(personId);
  const c=(await credentialByLogin('alpha','emp-1042'))!;
  expect(c).toMatchObject({enabled:true,mustChange:true,pendingActivation:true,temporaryPasswordUsed:false,temporaryPasswordExpiresAt:result.expiresAt});
  expect((await readManagedAccount(group(),userId)).status).toBe('pending');
  expect((await readManagedAccountDirectory(group(),[userId]))[userId].status).toBe('pending');
  const [mark]=await owner.client`select awaiting_first_login_since,status from app_manual_identity_enrollment where person_id=${personId}::uuid`;
  expect(mark.status).toBe('active');expect(mark.awaiting_first_login_since).not.toBeNull();
  // Old Reset Password and other account commands stay with their own owner: refused while pending.
  await expect(manageAccount(group(),userId,{type:'suspend',reason:'Fictional review reason'})).rejects.toThrow('invalid');

  const login=await startLogin({organization:'alpha',username:'EMP-1042',password:P1,native:false});
  expect(login.step).toBe('password');expect(await readSession(challenge(login))).toBeNull();
  const setup=await changeInitialPassword(challenge(login),FINAL);
  if(setup.step!=='enroll'||!setup.secret)throw new Error('Expected enrolment');
  // Password changed but no authenticator yet: still pending, still no session.
  expect((await readManagedAccount(group(),userId)).status).toBe('pending');
  const sessions=await owner.client`select count(*)::int n from app_internal_auth_record where owner_id=${c.subject}::uuid and record_key like 'session:%'`;
  expect(sessions[0].n).toBe(0);
  const signedIn=completed(await verifyMfa(challenge(setup),await generate({secret:setup.secret})));
  expect(await readSession(signedIn.access_token)).not.toBeNull();
  expect((await readManagedAccount(group(),userId)).status).toBe('active');
  expect((await credentialByLogin('alpha','emp-1042'))!.pendingActivation).toBeUndefined();
  const [cleared]=await owner.client`select awaiting_first_login_since from app_manual_identity_enrollment where person_id=${personId}::uuid`;
  expect(cleared.awaiting_first_login_since).toBeNull();
  await expect(startLogin({organization:'alpha',username:'emp-1042',password:P1,native:false})).rejects.toMatchObject({code:'invalidLogin'});
  // Once Active the First-time login commands refuse; the username can no longer change here.
  await expectCode(replaceFirstLoginPassword(group(),userId,{username:'renamed.late',password:P2,confirmPassword:P2,hours:24}),'not-pending');
  const history=(await readManagedAccountHistory(group(),userId)).map(e=>e.event_type);
  expect(history).toEqual(expect.arrayContaining(['app-user.account-first-login-password-set','app-user.first-login-activated']));
 });

 it('activates through the native sign-in too',async()=>{
  const {personId}=await pendingPerson('EMP-2001');
  await setFirst(personId,'emp-2001');
  await finishFirstSignIn('emp-2001',P1,true);
  expect((await readManagedAccount(group(),await loginOf(personId))).status).toBe('active');
 });

 it('replacing invalidates the previous password and any half-finished sign-in; expired and used passwords are refused',async()=>{
  const {personId}=await pendingPerson();
  await setFirst(personId);const userId=await loginOf(personId);
  await replaceFirstLoginPassword(group(),userId,{password:P2,confirmPassword:P2,hours:24});
  await expect(startLogin({organization:'alpha',username:'emp-1042',password:P1,native:false})).rejects.toMatchObject({code:'invalidLogin'});
  // P2 starts a sign-in, which uses it up; the employee stops before finishing.
  const halfway=await startLogin({organization:'alpha',username:'emp-1042',password:P2,native:false});
  await expect(startLogin({organization:'alpha',username:'emp-1042',password:P2,native:false})).rejects.toMatchObject({code:'temporaryExpired'});
  expect(await readManagedAccount(group(),userId)).toMatchObject({status:'pending',temporaryPasswordUsed:true});
  await replaceFirstLoginPassword(group(),userId,{password:P3,confirmPassword:P3,hours:168});
  await expect(changeInitialPassword(challenge(halfway),FINAL)).rejects.toMatchObject({code:'invalidChallenge'});
  expect((await credentialByLogin('alpha','emp-1042'))!.temporaryPasswordExpiresAt!-Date.now()).toBeGreaterThan(167*3600_000);
  // Expiry: the same password after its end is refused.
  const c=(await credentialByLogin('alpha','emp-1042'))!;
  await writeRecord(client,`credential:${c.subject}`,{...c,temporaryPasswordExpiresAt:Date.now()-1000},c.subject);
  await expect(startLogin({organization:'alpha',username:'emp-1042',password:P3,native:false})).rejects.toMatchObject({code:'temporaryExpired'});
  // Mismatch, unsupported lifetimes and policy are refused before anything changes.
  await expectCode(replaceFirstLoginPassword(group(),userId,{password:P1,confirmPassword:P2,hours:24}),'mismatch');
  await expectCode(replaceFirstLoginPassword(group(),userId,{password:P1,confirmPassword:P1,hours:48}),'invalid');
  await expectCode(replaceFirstLoginPassword(group(),userId,{password:'short',confirmPassword:'short',hours:24}),'password-policy');
  const events=await owner.client`select payload from domain_event where tenant_id=${base.tenantId}::uuid and event_type='app-user.account-first-login-password-replaced' order by sequence`;
  expect(events.map(e=>e.payload.expiresAt)).toHaveLength(2);
 });

 it('starts the username as the Employee ID, keeps it unique per organisation and renames only while pending',async()=>{
  const {personId}=await pendingPerson();
  await expectCode(setFirst(personId,'owner'),'username-taken');
  await setFirst(personId,'emp-1042');const userId=await loginOf(personId);
  const second=await pendingPerson('EMP-1043');
  await expectCode(setFirst(second.personId,'emp-1042'),'username-taken');
  await expectCode(replaceFirstLoginPassword(group(),userId,{username:'owner',password:P2,confirmPassword:P2,hours:24}),'username-taken');
  const renamed=await replaceFirstLoginPassword(group(),userId,{username:'Nur.Example',password:P2,confirmPassword:P2,hours:24});
  expect(renamed.username).toBe('nur.example');
  expect(await credentialByLogin('alpha','emp-1042')).toBeNull();
  expect((await credentialByLogin('alpha','nur.example'))?.pendingActivation).toBe(true);
  const [enrollment]=await owner.client`select username from app_manual_identity_enrollment where person_id=${personId}::uuid`;
  expect(enrollment.username).toBe('nur.example');
  const event=await owner.client`select payload from domain_event where tenant_id=${base.tenantId}::uuid and event_type='app-user.account-first-login-password-replaced'`;
  expect(event[0].payload).toMatchObject({usernameBefore:'emp-1042',usernameAfter:'nur.example'});
  // The old name is free again; a second person in the same organisation can take it.
  await setFirst(second.personId,'emp-1042');
  // Another organisation may use the same username.
  const other=await seedBase();
  await bootstrapInternalOwner(owner.client,{appUserId:other.adminUserId,organization:'beta',username:'owner',email:'owner.beta@example.test',password:ownerPassword,installationOperator:false});
  const otherGroup={...adminCtx(other),grants:[{role:'hr_admin',companyId:null}]};
  const hired=await hireEmployee(otherGroup,{person:{fullName:'Fictional Beta Person',primaryEmail:'beta.person@example.test'},companyId:other.companyId,departmentId:other.deptA,
   employmentType:'full_time',hiredOn:todayInKualaLumpur(),employeeCode:'EMP-1042'});
  expect(await setFirstLoginPasswordForPerson(otherGroup,{id:randomUUID(),personId:hired.personId,username:'nur.example',password:P1,confirmPassword:P1,hours:24,role:'employee',companyId:null,attested:true}))
   .toMatchObject({organization:'beta',username:'nur.example'});
 });

 it('an invitation completed first withdraws the temporary password, even with the same username',async()=>{
  const {personId,email}=await pendingPerson();
  const invite=await inviteUser(group(),{email,role:'employee',personId},provider);
  await setFirst(personId);const userId=await loginOf(personId);
  const manual=(await credentialByLogin('alpha','emp-1042'))!;
  const setup=await startInvitation(invite.token,'emp-1042',INVITED,false);
  if(setup.step!=='enroll'||!setup.secret)throw new Error('Expected invitation enrolment');
  expect(await verifyMfa(challenge(setup),await generate({secret:setup.secret}))).toMatchObject({step:'activated',organization:'alpha'});
  await expect(startLogin({organization:'alpha',username:'emp-1042',password:P1,native:false})).rejects.toMatchObject({code:'invalidLogin'});
  const now=(await credentialByLogin('alpha','emp-1042'))!;
  expect(now.subject).not.toBe(manual.subject);expect(now.pendingActivation).toBeUndefined();
  expect(await readRecord(client,`credential:${manual.subject}`)).toBeNull();
  const identities=await owner.client`select subject,revoked_at is null as live from app_external_identity where app_user_id=${userId}::uuid order by created_at`;
  expect(identities.filter(i=>i.live).map(i=>i.subject)).toEqual([now.subject]);
  const [enrollment]=await owner.client`select awaiting_first_login_since,released_at from app_manual_identity_enrollment where person_id=${personId}::uuid`;
  expect(enrollment.awaiting_first_login_since).toBeNull();expect(enrollment.released_at).not.toBeNull();
  // Same login (id kept), now Active; the withdrawal is in its history.
  expect((await readManagedAccount(group(),userId)).status).toBe('active');
  expect((await readManagedAccountHistory(group(),userId)).map(e=>e.event_type)).toContain('app-user.first-login-password-withdrawn');
  await expectCode(replaceFirstLoginPassword(group(),userId,{password:P2,confirmPassword:P2,hours:24}),'not-pending');
 });

 it('a temporary password completed first withdraws the open invitation',async()=>{
  const {personId,email}=await pendingPerson();
  const invite=await inviteUser(group(),{email,role:'employee',personId},provider);
  await setFirst(personId);
  await finishFirstSignIn('emp-1042',P1);
  const [inv]=await owner.client`select status from app_invitation where id=${invite.invitationId}::uuid`;
  expect(inv.status).toBe('revoked');
  await expect(startInvitation(invite.token,'another.name',INVITED,false)).rejects.toMatchObject({code:'invalidChallenge'});
  const revoked=await owner.client`select actor_type,payload from domain_event where aggregate_id=${invite.invitationId}::uuid and event_type='app-user.invitation.revoked'`;
  expect(revoked).toHaveLength(1);expect(revoked[0].payload).toMatchObject({reason:'first-login-password'});
 });

 it.each([0,1,2])('both first sign-ins finishing together leave exactly one identity and one way in (round %i)',async()=>{
  const {personId,email}=await pendingPerson();
  const invite=await inviteUser(group(),{email,role:'employee',personId},provider);
  await setFirst(personId);const userId=await loginOf(personId);
  const login=await startLogin({organization:'alpha',username:'emp-1042',password:P1,native:false});
  const temp=await changeInitialPassword(challenge(login),FINAL);
  const inv=await startInvitation(invite.token,'nur.invited',INVITED,false);
  if(temp.step!=='enroll'||!temp.secret||inv.step!=='enroll'||!inv.secret)throw new Error('Expected two enrolments');
  const [a,b]=[await generate({secret:temp.secret}),await generate({secret:inv.secret})];
  const outcomes=await Promise.allSettled([verifyMfa(challenge(temp),a),verifyMfa(challenge(inv),b)]);
  expect(outcomes.filter(o=>o.status==='fulfilled')).toHaveLength(1);
  const live=await owner.client`select subject from app_external_identity where app_user_id=${userId}::uuid and revoked_at is null`;
  expect(live).toHaveLength(1);
  const [invitation]=await owner.client`select status from app_invitation where id=${invite.invitationId}::uuid`;
  if(outcomes[0].status==='fulfilled'){
   expect(invitation.status).toBe('revoked');expect(await credentialByLogin('alpha','nur.invited')).toBeNull();
   expect((await credentialByLogin('alpha','emp-1042'))!.subject).toBe(live[0].subject);
  }else{
   expect(invitation.status).toBe('accepted');expect(await credentialByLogin('alpha','emp-1042')).toBeNull();
   expect((await credentialByLogin('alpha','nur.invited'))!.subject).toBe(live[0].subject);
  }
  expect((await readManagedAccount(group(),userId)).status).toBe('active');
 });

 it('refuses company-scoped administrators, a role as high as the actor, the actor’s own login and another tenant',async()=>{
  const {personId}=await pendingPerson();
  const company={...adminCtx(base),grants:[{role:'hr_admin',companyId:base.companyId}]};
  await expectCode(setFirst(personId,'emp-1042',P1,72,company),'forbidden');
  for(const [role,companyId] of [['hr_admin',null],['super_admin',null]] as const)
   await expectCode(setFirstLoginPasswordForPerson(group(),{id:randomUUID(),personId,username:'emp-1042',password:P1,confirmPassword:P1,hours:72,role,companyId,attested:true}),'higher-authority');
  await expectCode(setFirstLoginPasswordForPerson(group(),{id:randomUUID(),personId,username:'emp-1042',password:P1,confirmPassword:P1,hours:72,role:'employee',companyId:null,attested:false}),'invalid');
  // The database refuses the same role for the same actor (live grants), whatever the caller claims.
  const issuer='https://hr.test/auth/'+base.tenantId;
  const admitted=(ctx:SessionContext,role:string)=>withTenant(ctx,async tx=>(await tx.execute<{ok:boolean}>(sql`select app.first_login_role_admitted(${issuer},${role},null) as ok`))[0].ok);
  expect(await admitted(group(),'hr_admin')).toBe(false);expect(await admitted(group(),'employee')).toBe(true);
  // A real company-scoped HR administrator with an embedded identity is refused by the database too.
  const scoped=await createAppUser(base.tenantId,null,'hr_admin');
  await owner.client`update role_assignment set company_id=${base.companyId}::uuid where app_user_id=${scoped}::uuid`;
  await owner.client`insert into app_external_identity(issuer,subject,app_user_id) values(${issuer},${randomUUID()},${scoped}::uuid)`;
  const scopedCtx={...adminCtx(base),userId:scoped,grants:[{role:'hr_admin',companyId:base.companyId}]};
  expect(await admitted(scopedCtx,'employee')).toBe(false);
  await setFirst(personId);const userId=await loginOf(personId);
  await expectCode(replaceFirstLoginPassword(company,userId,{password:P2,confirmPassword:P2,hours:24}),'forbidden');
  await expect(withTenant(scopedCtx,tx=>tx.execute(sql`select app.first_login_password_admit(${userId}::uuid,${issuer},null,true)`))).rejects.toThrow();
  await expectCode(replaceFirstLoginPassword(group(),base.adminUserId,{password:P2,confirmPassword:P2,hours:24}),'own-login');
  // A pending login that ranks with the actor (a group hr_admin grant added) is refused by the database admission.
  await owner.client`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${base.tenantId}::uuid,${userId}::uuid,'hr_admin',null)`;
  await expectCode(replaceFirstLoginPassword(group(),userId,{password:P2,confirmPassword:P2,hours:24}),'higher-authority');
  await owner.client`delete from role_assignment where app_user_id=${userId}::uuid and role='hr_admin'`;
  // Another tenant's administrator sees neither the person nor the login.
  const other=await seedBase(),otherGroup={...adminCtx(other),grants:[{role:'hr_admin',companyId:null}]};
  const second=await pendingPerson('EMP-1050');
  await expectCode(setFirst(second.personId,'emp-1050',P1,72,otherGroup),'forbidden');
  await expectCode(replaceFirstLoginPassword(otherGroup,userId,{password:P2,confirmPassword:P2,hours:24}),'forbidden');
  await expect(startLogin({organization:'alpha',username:'emp-1042',password:P2,native:false})).rejects.toMatchObject({code:'invalidLogin'});
  // A plain manual login that is not pending is not this command's to change.
  const plain=await createAppUser(base.tenantId,null,'employee');
  await expectCode(replaceFirstLoginPassword(group(),plain,{password:P2,confirmPassword:P2,hours:24}),'forbidden');
 });

 it('applies the Password Policy lockout and the sign-in rate limit to a pending login',async()=>{
  await savePasswordPolicy(group(),{enabled:false,interval:90,unit:'days',requirements:{...NEW_PASSWORD_REQUIREMENTS,lockoutEnabled:true,failedAttempts:2}},0);
  const {personId}=await pendingPerson();await setFirst(personId);
  for(let i=0;i<2;i++)await expect(startLogin({organization:'alpha',username:'emp-1042',password:'wrong guess',native:false})).rejects.toMatchObject({code:'invalidLogin'});
  await expect(startLogin({organization:'alpha',username:'emp-1042',password:P1,native:false})).rejects.toMatchObject({code:'accountUnavailable'});
  expect(typeof (await readManagedAccount(group(),await loginOf(personId))).lockedAt).toBe('number');
  const second=await pendingPerson('EMP-1060');await setFirst(second.personId,'emp-1060');
  await savePasswordPolicy(group(),{enabled:false,interval:90,unit:'days',requirements:{...NEW_PASSWORD_REQUIREMENTS,lockoutEnabled:false}},1);
  for(let i=0;i<10;i++)await startLogin({organization:'alpha',username:'emp-1060',password:'wrong guess',native:false}).catch(()=>null);
  await expect(startLogin({organization:'alpha',username:'emp-1060',password:P1,native:false})).rejects.toMatchObject({code:'rateLimited'});
 },120_000);

 it('never writes the temporary password into an event, a log line, a readable stored record or a result',async()=>{
  const logged:unknown[]=[];
  for(const level of ['log','info','warn','error','debug'] as const)vi.spyOn(console,level).mockImplementation((...args:unknown[])=>{logged.push(args);});
  const {personId,email}=await pendingPerson();
  await inviteUser(group(),{email,role:'employee',personId},provider);
  const set=await setFirst(personId);const userId=await loginOf(personId);
  const replaced=await replaceFirstLoginPassword(group(),userId,{username:'nur.private',password:P2,confirmPassword:P2,hours:24});
  await finishFirstSignIn('nur.private',P2);
  const secrets=[P1,P2,FINAL];
  const text=JSON.stringify({set,replaced,logged,settings:await readFirstLoginSettings(group())});
  const events=await owner.client`select coalesce(payload::text,'') as payload from domain_event where tenant_id=${base.tenantId}::uuid`;
  const records=await owner.client`select sealed from app_internal_auth_record`;
  for(const secret of secrets){
   expect(text).not.toContain(secret);
   expect(events.some(e=>e.payload.includes(secret))).toBe(false);
   expect(records.some(r=>String(r.sealed).includes(secret))).toBe(false);
  }
  const set_=await owner.client`select payload from domain_event where event_type='app-user.account-first-login-password-set' and aggregate_id=${userId}::uuid`;
  expect(Object.keys(set_[0].payload).sort()).toEqual(['expiresAt','invitationOpen','username']);
  expect(set_[0].payload.invitationOpen).toBe(true);
 });
});

