import { internalSelected, internalIssuer } from '../lib/internal-auth/config';
import {validatePassword,decryptRecord} from '../lib/internal-auth/crypto';
import {DEFAULT_PASSWORD_POLICY,passwordPolicyKey,validatePasswordPolicy,passwordMeetsRequirements,type PasswordPolicyState} from '../lib/password-policy';
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { appendEvent, actorOf } from '../db/events';
import { keycloakConfig, keycloakSelected } from '../lib/identity/config';
import { canonicalUuid, ManualIdentityError, manualIdentityError, validateTemporaryPassword, type ManualIdentityEnrollment } from '../lib/identity/manual-model';
import { manualAccountProvider, type ManualAccountProvider } from '../lib/identity/manual-provider';
import { ROLES } from './auth';

async function authorized(ctx:SessionContext) {
  if((!keycloakSelected()&&!internalSelected())||!ctx.userId)throw new ManualIdentityError('forbidden');
  const issuer=internalSelected()?internalIssuer(ctx.tenantId):keycloakConfig().issuer;
  const allowed=await withTenant(ctx,async tx=>{
    const rows=await tx.execute(sql`select app.manual_identity_authorized(${issuer}) allowed`) as unknown as {allowed:boolean}[];
    return rows[0]?.allowed===true;
  });
  if(!allowed)throw new ManualIdentityError('forbidden');
  return issuer;
}
async function read(tx:Tx,id:string) {
  if(!canonicalUuid.test(id))throw new ManualIdentityError('invalid');
  const rows=await tx.execute(sql`select * from app.manual_identity_read(${id}::uuid,true)`) as unknown as ManualIdentityEnrollment[];
  if(!rows[0])throw new ManualIdentityError('forbidden');
  return rows[0];
}
async function validateInitialPassword(ctx:SessionContext,tx:Tx,password:string,username:string,email:string){
 if(!internalSelected()){validateTemporaryPassword(password,username,email);return;}
 const key=passwordPolicyKey(ctx.tenantId);
 const [record]=await tx.execute(sql`select sealed from app.internal_auth_read(${key},false)`) as unknown as {sealed:string}[];
 const policy=record?validatePasswordPolicy(decryptRecord<PasswordPolicyState>(record.sealed,key).policy):DEFAULT_PASSWORD_POLICY;
 try{if(policy.requirements){if(!passwordMeetsRequirements(password,policy.requirements,username,email))throw Error();}else validatePassword(password,username,email);}
 catch{throw new ManualIdentityError('invalid');}
}
export async function listManualIdentityEnrollments(ctx:SessionContext) {
  try {
    const issuer=await authorized(ctx);
    return await withTenant(ctx,async tx=>await tx.execute(sql`select * from app.manual_identity_list(${issuer})`) as unknown as ManualIdentityEnrollment[]);
  } catch(e) {throw manualIdentityError(e);}
}
export type CreateManualAccountInput={id:string;personId:string|null;fullName?:string;username:string;email:string;role:string;companyId:string|null;password:string;ownershipAttested:boolean};

/** Board 179689a3: a first-time login temporary password (core/first-login-password.ts). The login stays Pending
 * Activation until its first session; finishing records the database mark and the audited set event in one transaction. */
export type FirstLoginSetup={expiresAt:number;invitationOpen?:boolean};
export async function createManualAccount(ctx:SessionContext,input:CreateManualAccountInput,provider?:ManualAccountProvider,firstLogin?:FirstLoginSetup) {
  try {
    const issuer=await authorized(ctx);
    const username=input.username.trim().toLowerCase(),email=input.email.trim().toLowerCase();
    if(!input.ownershipAttested||!canonicalUuid.test(input.id)||(input.personId===null ? !input.fullName?.trim() || input.fullName.trim().length>200 : !canonicalUuid.test(input.personId))||
      (input.companyId!==null&&!canonicalUuid.test(input.companyId))||!ROLES.has(input.role)||
      !/^[a-z0-9][a-z0-9._@+-]{2,63}$/.test(username)||username.startsWith('service-account-')||
      email.length>255||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)|| (input.role==='super_admin'&&input.companyId!==null))throw new ManualIdentityError('invalid');
    await withTenant(ctx,tx=>validateInitialPassword(ctx,tx,input.password,username,email));
    // Intent and attestation commit before any provider mutation. No credential is a SQL parameter.
    await withTenant(ctx,tx=>input.personId===null
      ? tx.execute(sql`select * from app.manual_identity_reserve_new_person(${input.id}::uuid,${issuer},${input.fullName!.trim()},${username},${email},${input.role},${input.companyId}::uuid)`)
      : tx.execute(sql`select * from app.manual_identity_reserve(${input.id}::uuid,${issuer},${input.personId}::uuid,${username},${email},${input.role},${input.companyId}::uuid)`));
    return await resumeManualAccount(ctx,input.id,input.password,provider,firstLogin);
  } catch(e) {throw manualIdentityError(e);}
}
export async function resumeManualAccount(ctx:SessionContext,id:string,password:string,provider?:ManualAccountProvider,firstLogin?:FirstLoginSetup) {
  try {
    const issuer=await authorized(ctx); const identity=provider??manualAccountProvider();
    // Hold the enrollment row lock across each bounded provider stage; independent workers cannot
    // create two identities or change a password while another request enables the same account.
    await withTenant(ctx,async tx=>{
      const e=await read(tx,id); if(e.issuer!==issuer)throw new ManualIdentityError('forbidden');
      if(e.status==='cancelled')throw new ManualIdentityError('conflict');
      if(e.status!=='reserved')return;
      await validateInitialPassword(ctx,tx,password,e.username,e.email);
      const subject=await identity.create(e); // disabled, no password; persist the returned exact ID first
      await tx.execute(sql`select app.manual_identity_prepare(${id}::uuid,${subject})`);
    });
    await withTenant(ctx,async tx=>{
      const e=await read(tx,id); if(e.status!=='prepared')return;
      await validateInitialPassword(ctx,tx,password,e.username,e.email);
      await (firstLogin?identity.setPassword(e,password,{expiresAt:firstLogin.expiresAt}):identity.setPassword(e,password));
      await tx.execute(sql`select app.manual_identity_link(${id}::uuid,${e.subject})`);
    });
    return await withTenant(ctx,async tx=>{
      const e=await read(tx,id);
      if(e.status==='active')return e.app_user_id!;
      if(e.status!=='linked')throw new ManualIdentityError('conflict');
      // The exact subject/person/grants binding committed in the preceding transaction.
      const awaitingFirstLogin=await identity.enable(e);
      await tx.execute(sql`select app.manual_identity_finish(${id}::uuid,false)`);
      if(awaitingFirstLogin===true){
       await tx.execute(sql`select app.manual_identity_await_first_login(${id}::uuid)`);
       // The password itself is never an event field (ADR-0117).
       if(firstLogin)await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'app-user',aggregateId:e.app_user_id!,eventType:'app-user.account-first-login-password-set',
        actor:actorOf(ctx),payload:{expiresAt:firstLogin.expiresAt,username:e.username,invitationOpen:Boolean(firstLogin.invitationOpen)}});
      }
      return e.app_user_id!;
    });
  } catch(e) {throw manualIdentityError(e);}
}
export async function cancelManualAccount(ctx:SessionContext,id:string,provider?:ManualAccountProvider) {
  try {
    await authorized(ctx); const identity=provider??manualAccountProvider();
    await withTenant(ctx,async tx=>{
      const e=await read(tx,id);
      if(e.status==='cancelled')return;
      if(!['reserved','prepared'].includes(e.status))throw new ManualIdentityError('conflict');
      await identity.cancel(e);
      await tx.execute(sql`select app.manual_identity_finish(${id}::uuid,true)`);
    });
  } catch(e) {throw manualIdentityError(e);}
}
