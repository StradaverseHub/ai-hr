/** Board 179689a3 — Security Center > Users: First-time login temporary password for Pending Activation accounts
 * (ADR-0117 amendment of 1 December 2026).
 *
 * Two commands, both embedded HR login only and both group administration only (Super Admin, or HR Admin for the whole
 * group: the people who can already set up logins), never on a login ranked the same as or above the actor:
 *  - setFirstLoginPasswordForPerson: a person waiting for a login, with or without an open invitation, gets a login
 *    through the existing manual setup (core/manual-identity.ts) with a temporary password that expires (24 hours,
 *    72 hours or 7 days), works once and must be changed at first sign-in whatever the Password Policy says. The login
 *    stays Pending Activation until its first session (forced change, then authenticator enrolment).
 *  - replaceFirstLoginPassword: while that login has never been used, a new temporary password (and optionally a new
 *    username) replaces the previous one at once: the credential version rotates, so the old password, every challenge
 *    and any half-finished sign-in stop working.
 * An open invitation stays open; whichever the employee completes first activates the account and withdraws the other
 * (lib/internal-auth/service.ts and migration 7900). The password is never stored readable, never returned, never an
 * audit field and never emailed; only the panel that typed or generated it holds it, until it is closed. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {appendEvent,actorOf} from '../db/events';
import {pgErrorChain} from '../lib/db-error';
import {internalIssuer,internalSelected} from '../lib/internal-auth/config';
import type {Credential} from '../lib/internal-auth/credential';
import {InternalAuthError} from '../lib/internal-auth/errors';
import {replacePassword} from '../lib/internal-auth/password-policy';
import {deleteRecord,readRecord,revokeCredentialsSessions,writeRecord} from '../lib/internal-auth/record-store';
import {loginKey,type Organization} from '../lib/internal-auth/service';
import {readAuthRecord} from '../lib/internal-auth/store';
import {ManualIdentityError} from '../lib/identity/manual-model';
import {DEFAULT_PASSWORD_POLICY,passwordPolicyKey,validatePasswordPolicy,type PasswordPolicyState,type PasswordRequirements} from '../lib/password-policy';
import {FIRST_LOGIN_ROLES,canonicalUsername,grantsRank,isFirstLoginHours,roleRank,usernameAllowed} from '../lib/first-login-password';
import {readActivationPerson} from './account-activation';
import {authSql} from './account-management';
import {createManualAccount} from './manual-identity';

export type FirstLoginErrorCode='provider'|'forbidden'|'invalid'|'mismatch'|'password-policy'|'username-taken'|'higher-authority'|
 'own-login'|'not-pending'|'no-email'|'setup-in-progress'|'conflict'|'unavailable';
export class FirstLoginPasswordError extends Error{
 constructor(readonly code:FirstLoginErrorCode){super(code);this.name='FirstLoginPasswordError';}
}
export type FirstLoginResult={username:string;organization:string;expiresAt:number};

const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function grantsOf(ctx:SessionContext){return ctx.grants??(ctx.roles??[]).map(role=>({role,companyId:null as string|null}));}
/** Group-wide administrator (a roles-only context is group-wide, as core/auth.ts treats it). */
function groupAdministrator(ctx:SessionContext){
 return Boolean(ctx.userId)&&grantsOf(ctx).some(g=>g.role==='super_admin'||(g.role==='hr_admin'&&g.companyId==null));
}
function preconditions(ctx:SessionContext){
 if(!internalSelected())throw new FirstLoginPasswordError('provider');
 if(!ctx.userId||!groupAdministrator(ctx))throw new FirstLoginPasswordError('forbidden');
}
function expiryOf(hours:unknown){
 const value=typeof hours==='string'?Number(hours):hours;
 if(!isFirstLoginHours(value))throw new FirstLoginPasswordError('invalid');
 return Date.now()+value*3600_000;
}
function passwordsOf(input:{password?:unknown;confirmPassword?:unknown}){
 const password=typeof input.password==='string'?input.password:'',confirm=typeof input.confirmPassword==='string'?input.confirmPassword:'';
 if(!password||password.length>128)throw new FirstLoginPasswordError('invalid');
 if(password!==confirm)throw new FirstLoginPasswordError('mismatch');
 return password;
}
function usernameOf(value:unknown){
 const username=canonicalUsername(typeof value==='string'?value:'');
 if(!usernameAllowed(username))throw new FirstLoginPasswordError('invalid');
 return username;
}
/** A stable refusal code. Unknown errors keep propagating unchanged (and are redacted by the action). */
function refusal(error:unknown):never{
 if(error instanceof FirstLoginPasswordError)throw error;
 if(error instanceof InternalAuthError)throw new FirstLoginPasswordError(error.code==='passwordPolicy'||error.code==='historyReused'?'password-policy':error.code==='conflict'?'conflict':'unavailable');
 if(error instanceof ManualIdentityError)throw new FirstLoginPasswordError(error.code==='forbidden'?'forbidden':error.code==='conflict'?'conflict':
  error.code==='invalid'?'password-policy':error.code==='target'?'forbidden':'unavailable');
 const text=pgErrorChain(error).map(link=>link.message??'').join(' | ');
 const codes:[RegExp,FirstLoginErrorCode][]=[[/own login/,'own-login'],[/higher authority/,'higher-authority'],[/not pending|deleted login|merged login/,'not-pending'],
  [/manual_identity_username_uq/,'username-taken'],[/invalid username/,'invalid'],[/forbidden/,'forbidden']];
 for(const [pattern,code] of codes)if(pattern.test(text))throw new FirstLoginPasswordError(code);
 throw error;
}
async function organizationCode(tenantId:string){
 const org=await readAuthRecord<Organization>(`tenant:${tenantId}`);
 if(!org||org.tenantId!==tenantId)throw new FirstLoginPasswordError('unavailable');
 return org.code;
}

export type FirstLoginSettings={organization:string;requirements:PasswordRequirements|null};
/** What the panel needs besides the target: the organisation code employees sign in with and the saved Password Policy
 * requirements (null: the installed legacy rule). Null when the panel does not apply (another provider, not a group
 * administrator). Two keyed reads; nothing secret. */
export async function readFirstLoginSettings(ctx:SessionContext):Promise<FirstLoginSettings|null>{
 if(!internalSelected()||!ctx.userId||!groupAdministrator(ctx))return null;
 const [org,state]=await Promise.all([readAuthRecord<Organization>(`tenant:${ctx.tenantId}`),readAuthRecord<PasswordPolicyState>(passwordPolicyKey(ctx.tenantId))]);
 if(!org||org.tenantId!==ctx.tenantId)return null;
 return {organization:org.code,requirements:(state?validatePasswordPolicy(state.policy):DEFAULT_PASSWORD_POLICY).requirements??null};
}

export type FirstLoginForPersonInput={id:string;personId:string;username:string;password:string;confirmPassword:string;hours:number|string;
 role:string;companyId:string|null;attested:boolean};
/** First set for a person waiting for a login. The intended role ranks strictly below the actor, here and in the
 * database (app.first_login_role_admitted under live grants); the manual setup re-proves group administration, the
 * person and the username in its own definers. */
export async function setFirstLoginPasswordForPerson(ctx:SessionContext,input:FirstLoginForPersonInput):Promise<FirstLoginResult>{
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 preconditions(ctx);
 const expiresAt=expiryOf(input?.hours),password=passwordsOf(input??{}),username=usernameOf(input?.username);
 const role=typeof input?.role==='string'?input.role:'',companyId=input?.companyId??null;
 if(!UUID_RE.test(input?.id??'')||!UUID_RE.test(input?.personId??'')||!(FIRST_LOGIN_ROLES as readonly string[]).includes(role)||(companyId!==null&&!UUID_RE.test(companyId))||
  (role==='super_admin'&&companyId!==null)||input.attested!==true)throw new FirstLoginPasswordError('invalid');
 if(roleRank(role,companyId)>=grantsRank(grantsOf(ctx)))throw new FirstLoginPasswordError('higher-authority');
 const person=await readActivationPerson(ctx,input.personId).catch(()=>null);
 if(!person)throw new FirstLoginPasswordError('forbidden');
 if(person.setupInProgress)throw new FirstLoginPasswordError('setup-in-progress');
 if(!person.email)throw new FirstLoginPasswordError('no-email');
 const issuer=internalIssuer(ctx.tenantId);
 const admitted=await withTenant(ctx,async tx=>{
  const [row]=await tx.execute<{ok:boolean}>(sql`select app.first_login_role_admitted(${issuer},${role},${companyId}::uuid) as ok`);
  return row?.ok===true;
 });
 if(!admitted)throw new FirstLoginPasswordError('higher-authority');
 const organization=await organizationCode(ctx.tenantId);
 // A plain answer for the common case; the manual setup re-proves it under its own locks (createDisabledCredential).
 if(await readAuthRecord(loginKey(organization,username)))throw new FirstLoginPasswordError('username-taken');
 try{
  await createManualAccount(ctx,{id:input.id,personId:input.personId,username,email:person.email.trim().toLowerCase(),role,companyId,password,ownershipAttested:true},
   undefined,{expiresAt,invitationOpen:Boolean(person.invitation)});
 }catch(error){refusal(error);}
 return {username,organization,expiresAt};
}

export type FirstLoginReplaceInput={username?:string|null;password:string;confirmPassword:string;hours:number|string};
/** Replace the temporary password (and optionally the username) of a login still Pending Activation. One transaction:
 * the exclusive Access lock and scope proof (app.first_login_password_admit), the subject lock (the order sign-in and
 * every account action use), the new username's index lock, then the credential, the enrollment and the audit event. */
export async function replaceFirstLoginPassword(ctx:SessionContext,userId:string,input:FirstLoginReplaceInput):Promise<FirstLoginResult>{
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 preconditions(ctx);
 if(!UUID_RE.test(userId??''))throw new FirstLoginPasswordError('forbidden');
 if(userId.toLowerCase()===ctx.userId!.toLowerCase())throw new FirstLoginPasswordError('own-login');
 const expiresAt=expiryOf(input?.hours),password=passwordsOf(input??{});
 const requested=typeof input?.username==='string'&&input.username.trim()?usernameOf(input.username):null;
 const result=await withTenant(ctx,async tx=>{
  const issuer=internalIssuer(ctx.tenantId);
  const admit=async(apply:boolean,username:string|null)=>{
   const [row]=await tx.execute<{subject:string|null}>(sql`select app.first_login_password_admit(${userId}::uuid,${issuer},${username},${apply}) as subject`).catch(refusal);
   if(!row?.subject)throw new FirstLoginPasswordError('forbidden');
   return row.subject;
  };
  const subject=await admit(false,null);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'internal-auth:'+subject},0))`);
  if(await admit(false,null)!==subject)throw new FirstLoginPasswordError('forbidden');
  const auth=authSql(tx),c=await readRecord<Credential>(auth,`credential:${subject}`,true);
  if(!c||c.subject!==subject||c.tenantId!==ctx.tenantId||c.issuer!==issuer)throw new FirstLoginPasswordError('forbidden');
  if(!c.enabled||!c.pendingActivation)throw new FirstLoginPasswordError('not-pending');
  const before=c.username,next=requested&&requested!==c.username?requested:null;
  if(next){
   const key=loginKey(c.organization,next);
   await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'internal-auth:'+key},0))`);
   if(await readRecord(auth,key,true))throw new FirstLoginPasswordError('username-taken');
  }
  await admit(true,next);
  if(next){
   await writeRecord(auth,loginKey(c.organization,next),{subject:c.subject},c.subject);
   await deleteRecord(auth,loginKey(c.organization,before));
   c.username=next;
  }
  // Policy and history are checked against the final username; a refusal rolls every write above back.
  await replacePassword(auth,c,password).catch(refusal);
  c.mustChange=true;c.temporaryPasswordUsed=false;c.temporaryPasswordExpiresAt=expiresAt;c.pendingActivation=true;
  // Version rotation ends the previous temporary password's challenges and any half-finished first sign-in.
  c.version=randomUUID();
  await revokeCredentialsSessions(auth,c.subject);
  await writeRecord(auth,`credential:${c.subject}`,c,c.subject);
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'app-user',aggregateId:userId,eventType:'app-user.account-first-login-password-replaced',actor:actorOf(ctx),
   payload:{expiresAt,...(next?{usernameBefore:before,usernameAfter:next}:{})}});
  return {username:c.username,organization:c.organization,expiresAt};
 });
 return result;
}
