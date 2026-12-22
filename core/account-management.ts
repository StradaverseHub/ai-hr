/** Security Center account actions. Each read/write re-proves complete target scope inside its transaction. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {appendEvent,actorOf} from '../db/events';
import {isAdmin} from '../lib/authz-model';
import {internalSelected,internalIssuer} from '../lib/internal-auth/config';
import {readRecord,writeRecord,revokeCredentialsSessions,type AuthSql} from '../lib/internal-auth/record-store';
import type {Credential} from '../lib/internal-auth/credential';
import {accountAvailable,recoveryExemptionActive,type RecoveryExemption} from '../lib/internal-auth/account-state';
import {cancelRecoveryExemption,recoveryExemptionKey,settleRecoveryExemption,validRecoveryExemptionEnd,writeRecoveryExemption} from '../lib/internal-auth/recovery-exemption';
import {replacePassword,generateTemporaryPassword} from '../lib/internal-auth/password-policy';
import {isCalendarDate} from '../lib/calendar-date';
import {todayInKualaLumpur} from '../lib/hr-date';
import {requestRecovery} from '../lib/internal-auth/recovery';
import {loginFailuresKey,type LoginFailures} from '../lib/internal-auth/login-lockout';
import {effectivePasswordPolicy} from '../lib/internal-auth/password-policy';
import {deleteRecord} from '../lib/internal-auth/record-store';
import {loginKey} from '../lib/internal-auth/service';
import {pgErrorChain} from '../lib/db-error';
import {lockAccessConfigurationWriteTx} from './access-configuration-lock';
import {revokeRoleTx} from './admin';
import {revokeAssistantTx} from './assistant-grant';
import {assertGroupAdminRemainsTx} from './auth';

/** Adapt parameterized canonical auth IO to the existing RLS transaction. Never interpolate values as SQL. */
export function authSql(tx:Tx):AuthSql {
 return {unsafe:async(query:string,values:unknown[]=[])=>{
  const parts=query.split(/(\$\d+)/g);
  return tx.execute(sql.join(parts.map(part=>/^\$\d+$/.test(part)?sql`${values[Number(part.slice(1))-1]}`:sql.raw(part)),sql``));
 }} as unknown as AuthSql;
}
async function withAccount<T>(ctx:SessionContext,userId:string,operation:(tx:Tx,auth:AuthSql,c:Credential)=>Promise<T>):Promise<T>{
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 if(!internalSelected()||!ctx.userId||!isAdmin(ctx)||! /^[0-9a-f-]{36}$/i.test(userId))throw Error('forbidden');
 return withTenant(ctx,async tx=>{
  const issuer=internalIssuer(ctx.tenantId);
  const [identity]=await tx.execute(sql`select app.account_management_subject(${userId}::uuid,${issuer}) subject`) as unknown as {subject:string}[];
  if(!identity?.subject)throw Error('forbidden');
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'internal-auth:'+identity.subject},0))`);
  // Re-admit after acquiring the same serialization lock as login/recovery and session refresh.
  await tx.execute(sql`select app.account_management_subject(${userId}::uuid,${issuer})`);
  const auth=authSql(tx),c=await readRecord<Credential>(auth,`credential:${identity.subject}`,true);
  if(!c||c.subject!==identity.subject||c.tenantId!==ctx.tenantId||c.issuer!==issuer)throw Error('forbidden');
  return operation(tx,auth,c);
 });
}
/** status 'pending' (board 179689a3): a first-time login temporary password is set and the login has never been used. */
export type AccountSummary={name?:string|null;username:string;email:string;status:'active'|'suspended'|'expired'|'preparing'|'pending';activeUntil:string|null;mustChange:boolean;temporaryPasswordExpiresAt:number|null;exemptionUntil:number|null;
 /** Board 179689a3: the current first-time login temporary password was already used at a sign-in that did not finish. */
 temporaryPasswordUsed?:boolean;
 /** Board 0735d1b7: when the password was locked by failed attempts (epoch ms), or null when it is not locked now. A lock
  *  the Password Policy's automatic unlock has already released reads as not locked (the next sign-in clears it). */
 lockedAt?:number|null};
/** Whether a stored failed-attempt record still locks the password now, under the tenant's Password Policy. The same
 * rule as sign-in admission (lib/internal-auth/login-lockout.ts): lockout off, or an automatic unlock window that has
 * passed, means not locked. Pure. */
export function passwordLockedAt(failures:LoginFailures|null,requirements:{lockoutEnabled:boolean;autoUnlock:boolean;unlockMinutes:number}|undefined,now=Date.now()):number|null{
 if(!failures||failures.lockedAt===null||!requirements?.lockoutEnabled)return null;
 if(requirements.autoUnlock&&now>=failures.lockedAt+requirements.unlockMinutes*60_000)return null;
 return failures.lockedAt;
}
const accountStatus=(c:Credential):AccountSummary['status']=>!c.enabled?'preparing':c.pendingActivation?'pending':c.suspended?'suspended':!accountAvailable(c)?'expired':'active';
/** The read settles an ended authenticator pause (deleted and audited once as expired) under the account lock. */
export function readManagedAccount(ctx:SessionContext,userId:string){return withAccount(ctx,userId,async(tx,auth,c):Promise<AccountSummary>=>{
 const exemption=await settleRecoveryExemption(auth,c);
 // Read under the same subject lock as sign-in admission, so the page and a concurrent sign-in agree.
 const failures=await readRecord<LoginFailures>(auth,loginFailuresKey(c.subject)),policy=await effectivePasswordPolicy(auth,c.tenantId);
 const [person]=await tx.execute(sql`select p.full_name from app_user au left join person p on p.id=au.person_id and p.tenant_id=au.tenant_id where au.id=${userId}::uuid and au.tenant_id=${ctx.tenantId}::uuid`) as unknown as {full_name:string|null}[];
 return {name:person?.full_name??null,username:c.username,email:c.email,status:accountStatus(c),activeUntil:c.accountActiveUntil??null,mustChange:c.mustChange,temporaryPasswordExpiresAt:c.temporaryPasswordExpiresAt??null,exemptionUntil:exemption?.expiresAt??null,
  temporaryPasswordUsed:Boolean(c.temporaryPasswordUsed),lockedAt:passwordLockedAt(failures,policy.requirements)};
});}
/** A policy-conforming candidate for the Reset Password dialog. Nothing is stored or audited; the admin may edit it. */
export function generateManagedAccountPassword(ctx:SessionContext,userId:string){return withAccount(ctx,userId,async(_tx,auth,c)=>{
 if(!c.enabled||c.pendingActivation||!accountAvailable(c))throw Error('invalid');
 return generateTemporaryPassword(auth,c);
});}
export type AccountCommand=
 |{type:'suspend'|'reactivate';reason:string}
 |{type:'expiry';reason:string;activeUntil:string|null}
 |{type:'temporary-password';reason?:string;password?:string;minutes:number}
 |{type:'recovery-exemption';reason:string;expiresAt:number}
 |{type:'recovery-exemption-cancel';reason?:string}
 |{type:'reset-email';reason:string};
/** Reason is required (5-500) for every command except issuing a temporary password and switching the
 * authenticator check back on. A supplied reason keeps the same bounds. */
const OPTIONAL_REASON=new Set(['temporary-password','recovery-exemption-cancel']);
export async function manageAccount(ctx:SessionContext,userId:string,command:AccountCommand){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 command=structuredClone(command);
 if(!['suspend','reactivate','expiry','temporary-password','recovery-exemption','recovery-exemption-cancel','reset-email'].includes(command.type))throw Error('invalid');
 if(command.reason!==undefined&&typeof command.reason!=='string')throw Error('invalid');
 const reason=(command.reason??'').trim();
 if((reason.length>0||!OPTIONAL_REASON.has(command.type))&&(reason.length<5||reason.length>500))throw Error('invalid');
 const result=await withAccount(ctx,userId,async(tx,auth,c)=>{
  // Provisioning/activation retains its existing owner; a login still Pending Activation has its own First-time login
  // owner (core/first-login-password.ts, board 179689a3).
  if(!c.enabled||c.pendingActivation)throw Error('invalid');
  let password:string|undefined;
  if(command.type==='recovery-exemption-cancel'){
   // Restoring the check changes no credential, so sessions stay. Nothing active means nothing to audit.
   const active=await cancelRecoveryExemption(auth,c);
   if(active)await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'app-user',aggregateId:userId,eventType:'app-user.account-recovery-exemption-cancelled',actor:actorOf(ctx),payload:{...(reason?{reason}:{}),expiresAt:active.expiresAt}});
   return {password,organization:c.organization,username:c.username};
  }
  const metadata:Record<string,unknown>={...(reason?{reason}:{}),beforeStatus:c.suspended?'suspended':accountAvailable(c)?'active':'expired'};
  if(command.type==='suspend'){c.suspended=true;}
  if(command.type==='reactivate'){
   if(c.accountActiveUntil&&c.accountActiveUntil<todayInKualaLumpur())throw Error('expired');
   c.suspended=false;
  }
  if(command.type==='expiry'){
   if(command.activeUntil!==null&&!isCalendarDate(command.activeUntil))throw Error('invalid');
   metadata.before=c.accountActiveUntil??null;c.accountActiveUntil=command.activeUntil;metadata.after=command.activeUntil;
  }
  if(command.type==='temporary-password'){
   if(!accountAvailable(c)||!Number.isSafeInteger(command.minutes)||command.minutes<5||command.minutes>1440)throw Error('invalid');
   if(command.password!==undefined&&typeof command.password!=='string')throw Error('invalid');
   password=command.password||await generateTemporaryPassword(auth,c);
   await replacePassword(auth,c,password);c.mustChange=true;c.temporaryPasswordUsed=false;c.temporaryPasswordExpiresAt=Date.now()+command.minutes*60_000;
   metadata.expiresAt=c.temporaryPasswordExpiresAt;
  }
  if(command.type==='recovery-exemption'){
   // An absolute end chosen by the administrator, at most 7 days ahead. Single use; MFA stays mandatory.
   if(!accountAvailable(c)||!validRecoveryExemptionEnd(command.expiresAt))throw Error('invalid');
   await writeRecoveryExemption(auth,c,command.expiresAt,reason);
   metadata.purpose='password-reset';metadata.expiresAt=command.expiresAt;
  }
  if(command.type==='reset-email'&&(!accountAvailable(c)||!c.emailVerified))throw Error('invalid');
  // Credential-version rotation invalidates challenges and remembered factors as well as live sessions.
  c.version=randomUUID();
  await revokeCredentialsSessions(auth,c.subject);
  await writeRecord(auth,`credential:${c.subject}`,c,c.subject);
  metadata.afterStatus=c.suspended?'suspended':accountAvailable(c)?'active':'expired';
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'app-user',aggregateId:userId,eventType:`app-user.account-${command.type}`,actor:actorOf(ctx),payload:metadata});
  return {password,organization:c.organization,username:c.username};
 });
 let delivery:'sent'|'failed'|'skipped'|'uncertain'|undefined;
 if(command.type==='reset-email'){
  delivery='uncertain';
  try{await requestRecovery(result.organization,result.username,undefined,attempt=>attempt(),false,'en',status=>{delivery=status;});}catch{delivery='failed';}
 }
 return {password:result.password,delivery};
}

/** Board 0735d1b7 — a login merged away under its master: end every internal session inside the caller's transaction
 * (core/login-merge.ts, which already holds the exclusive Access lock; account_management_subject takes the same lock
 * first, then the subject lock, the order manageAccount uses). Rotates the credential version as suspend does, which
 * also invalidates challenges and remembered factors, and revokes its sessions. The credential itself is kept, never
 * deleted, so Undo merge needs no credential change. False when sign-in is not the embedded HR login or the login has
 * no internal credential; the merge's archived_at already refuses the login at sign-in and on the next page load. */
export async function endManagedAccountSessionsTx(tx:Tx,ctx:SessionContext,userId:string):Promise<boolean>{
 if(!internalSelected()||!/^[0-9a-f-]{36}$/i.test(userId))return false;
 const issuer=internalIssuer(ctx.tenantId);
 const [identity]=await tx.execute(sql`select app.account_management_subject(${userId}::uuid,${issuer}) subject`) as unknown as {subject:string|null}[];
 if(!identity?.subject)return false;
 await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'internal-auth:'+identity.subject},0))`);
 const auth=authSql(tx),c=await readRecord<Credential>(auth,`credential:${identity.subject}`,true);
 if(!c||c.subject!==identity.subject||c.tenantId!==ctx.tenantId||c.issuer!==issuer)return false;
 c.version=randomUUID();
 await revokeCredentialsSessions(auth,c.subject);
 await writeRecord(auth,`credential:${c.subject}`,c,c.subject);
 return true;
}

/** Board 0735d1b7 — the account page's facts that do not need the internal credential: the login, its person, the
 * Personnel Profile it links to, its roles with company scope and its AI assistant grant. Row security decides what the
 * administrator sees (a login outside their companies is simply absent); one statement. Never changes anything. */
export type AccountOverview={id:string;personId:string|null;name:string|null;email:string|null;loginSuffix:string|null;
 archivedAt:string|null;leftEmployment:boolean;hasEmployment:boolean;employeeCode:string|null;profileEmploymentId:string|null;
 roles:{id:string;role:string;companyId:string|null;company:string|null}[];assistantGranted:boolean;
 /** Board 15c75a96: the login was deleted (migration 7700). Who, when and why are filled for group administrators only. */
 deletion?:{deletedAt:string|null;deletedByName:string|null;reason:string|null}|null};
export async function readAccountOverview(ctx:SessionContext,userId:string):Promise<AccountOverview|null>{
 if(!ctx.userId||!isAdmin(ctx)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId))return null;
 return withTenant(ctx,async tx=>{
  const [row]=await tx.execute<{id:string;person_id:string|null;name:string|null;email:string|null;subject:string|null;archived_at:Date|string|null;
   blocked:boolean;has_employment:boolean;employee_code:string|null;profile_employment_id:string|null;roles:AccountOverview['roles']|null;assistant:boolean;
   deleted:boolean;deleted_at:Date|string|null;deleted_by_name:string|null;deletion_reason:string|null}>(sql`
   select u.id::text,u.person_id::text,p.full_name as name,p.primary_email as email,u.workos_user_id as subject,u.archived_at,
    app.login_blocked(u.id) as blocked,
    exists(select 1 from employment e where e.tenant_id=u.tenant_id and e.person_id=u.person_id) as has_employment,
    (select string_agg(distinct e.employee_code,', ') from employment e where e.tenant_id=u.tenant_id and e.person_id=u.person_id and e.terminated_on is null) as employee_code,
    (select e.id::text from employment e where e.tenant_id=u.tenant_id and e.person_id=u.person_id
      order by (e.terminated_on is null) desc,e.hired_on desc nulls last,e.id limit 1) as profile_employment_id,
    (select jsonb_agg(jsonb_build_object('id',r.id,'role',r.role,'companyId',r.company_id,'company',c.legal_name) order by r.role,c.legal_name nulls first,r.id)
      from role_assignment r left join company c on c.id=r.company_id and c.tenant_id=r.tenant_id where r.tenant_id=u.tenant_id and r.app_user_id=u.id) as roles,
    exists(select 1 from assistant_grant g where g.tenant_id=u.tenant_id and g.app_user_id=u.id and g.revoked_at is null) as assistant,
    exists(select 1 from app.deleted_login_ids() x where x.app_user_id=u.id) as deleted,
    del.deleted_at,del.deleted_by_name,del.reason as deletion_reason
   from app_user u left join person p on p.id=u.person_id and p.tenant_id=u.tenant_id
   left join lateral app.login_deletion_fact(u.id) del on true
   where u.tenant_id=${ctx.tenantId}::uuid and u.id=${userId}::uuid`);
  if(!row)return null;
  return{id:row.id,personId:row.person_id,name:row.name,email:row.email,loginSuffix:row.name?null:(row.subject??'').slice(-6),
   archivedAt:row.archived_at===null?null:new Date(row.archived_at).toISOString(),leftEmployment:row.archived_at===null&&Boolean(row.blocked),
   hasEmployment:Boolean(row.has_employment),employeeCode:row.employee_code,profileEmploymentId:row.profile_employment_id,roles:row.roles??[],assistantGranted:Boolean(row.assistant),
   deletion:row.deleted?{deletedAt:row.deleted_at===null?null:new Date(row.deleted_at).toISOString(),deletedByName:row.deleted_by_name,reason:row.deletion_reason}:null};
 });
}

export type ManagedDirectoryAccount=Pick<AccountSummary,'username'|'status'|'activeUntil'|'exemptionUntil'>;
/** Batched directory projection. A denied identity has no metadata and no account action link.
 * Read-only: an ended authenticator pause shows as required here and is settled by the next locked read. */
export async function readManagedAccountDirectory(ctx:SessionContext,userIds:string[]){
 if(!internalSelected()||!ctx.userId||!isAdmin(ctx))return {};
 return withTenant(ctx,async tx=>{
  const result:Record<string,ManagedDirectoryAccount>={};
  const auth=authSql(tx),issuer=internalIssuer(ctx.tenantId),now=Date.now();
  for(const id of [...new Set(userIds)].sort()){
   const [identity]=await tx.execute(sql`select app.account_management_subject(${id}::uuid,${issuer}) subject`) as unknown as {subject:string|null}[];
   if(!identity?.subject)continue;
   const c=await readRecord<Credential>(auth,`credential:${identity.subject}`);
   if(!c||c.subject!==identity.subject||c.tenantId!==ctx.tenantId||c.issuer!==issuer)continue;
   const exemption=await readRecord<RecoveryExemption>(auth,recoveryExemptionKey(c.subject));
   result[id]={username:c.username,status:accountStatus(c),activeUntil:c.accountActiveUntil??null,exemptionUntil:exemption&&recoveryExemptionActive(exemption,now)?exemption.expiresAt:null};
  }
  return result;
 });
}
/** Board b390f05c — why a login's account actions are or are not available, for the account page and the Users list.
 * One read-only statement for any number of logins (migration 8940): no Access configuration lock, no row lock and no
 * per-login call. It never admits an action; every command still goes through app.account_management_subject. Callers
 * pass only logins they have already read under row security. Empty unless sign-in is the embedded HR login. */
export type AccountAccessReason={reason:'ok'|'out_of_scope'|'other_provider'|'no_login';personId:string|null;canCreate:boolean;companies:string[]};
export async function readAccountAccessReasons(ctx:SessionContext,userIds:readonly string[]):Promise<Record<string,AccountAccessReason>>{
 const ids=[...new Set(userIds.filter(id=>/^[0-9a-f-]{36}$/i.test(id)).map(id=>id.toLowerCase()))].sort();
 if(!internalSelected()||!ctx.userId||!isAdmin(ctx)||!ids.length)return {};
 const rows=await withTenant(ctx,tx=>tx.execute(sql`select app_user_id::text,reason,person_id::text,can_create,companies
  from app.account_access_reasons(${`{${ids.join(',')}}`}::uuid[],${internalIssuer(ctx.tenantId)})`)) as unknown as
  {app_user_id:string;reason:AccountAccessReason['reason'];person_id:string|null;can_create:boolean;companies:string[]|null}[];
 return Object.fromEntries(rows.map(row=>[row.app_user_id,{reason:row.reason,personId:row.person_id,canCreate:Boolean(row.can_create),companies:row.companies??[]}]));
}
/** Security history beyond the account-* commands. Payload fields are an allowlist (reason, expiresAt); no secret is ever read. */
const HISTORY_EVENTS=['app-user.recovery-exemption-consumed','app-user.recovery-exemption-expired','app-user.logged-in','app-user.password-reset','app-user.mfa-enrolled','app-user.password-unlocked','app-user.merged','app-user.merge-undone',
 // Board 179689a3: the first session after a first-time login temporary password, and an invitation withdrawing it.
 'app-user.first-login-activated','app-user.first-login-password-withdrawn'];
export type AccountHistoryEvent={event_type:string;occurred_at:Date|string;actor_id:string|null;actor_name:string|null;reason:string|null;expires_at:string|null};
export function readManagedAccountHistory(ctx:SessionContext,userId:string,limit=50){
 const bounded=Math.max(1,Math.min(50,Math.trunc(limit)||50));
 return withAccount(ctx,userId,async(tx,auth,c)=>{
  await settleRecoveryExemption(auth,c);
  // 0bf0b3f9 D3 option A: the actor's name comes from app.actor_display_names (one call over this page's ids), not a
  // person join under row security, so a company-scoped administrator still sees who acted (e.g. a group administrator).
  const rows=await tx.execute(sql`with h as (select d.event_type,d.occurred_at,d.sequence,d.actor_id,d.payload->>'reason' reason,d.payload->>'expiresAt' expires_at
   from domain_event d
   where d.tenant_id=${ctx.tenantId}::uuid and d.aggregate_type='app-user' and d.aggregate_id=${userId}::uuid
   and (d.event_type like 'app-user.account-%' or d.event_type in (${sql.join(HISTORY_EVENTS.map(e=>sql`${e}`),sql`,`)}))
   order by d.occurred_at desc,d.sequence desc limit ${bounded})
   select h.event_type,h.occurred_at,h.actor_id,actor.full_name actor_name,h.reason,h.expires_at
   from h left join app.actor_display_names((select array_agg(distinct x.actor_id) from h x)) actor on actor.id=h.actor_id
   order by h.occurred_at desc,h.sequence desc`);
  return rows as unknown as AccountHistoryEvent[];
 });
}

/* ───────────── Board 15c75a96: edit an External User's sign-in details and delete an External login ─────────────
 * External: the login's Personnel Profile holds no employment, or the login has no person (GLOSSARY "External user").
 * Group administration only, in three places: here (fail fast), the account page, and the database admission
 * app.external_login_admit (migration 7700), which re-proves group administration, the target in this tenant, External
 * under the person and employment row locks, not the actor's own login, not merged away, not deleted, and a target
 * that ranks strictly below the actor. Embedded HR login only; a compatibility provider refuses. One transaction per
 * command: the exclusive Access lock, the admission, the subject lock (the order login, recovery and manageAccount use),
 * the database facts, the encrypted auth records and the audit event commit together. No email is sent, and no
 * password, authenticator secret, recovery code or link is ever read into an event. */
export type ExternalAccountErrorCode='forbidden'|'invalid'|'own-login'|'internal'|'merged'|'merge-master'|'higher-authority'|
 'operator'|'deleted'|'username-taken'|'email-taken'|'unchanged'|'confirmation'|'last-admin'|'preparing'|'provider';
export class ExternalAccountError extends Error{
 constructor(readonly code:ExternalAccountErrorCode){super(code);this.name='ExternalAccountError';}
}
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USERNAME_RE=/^[a-z0-9][a-z0-9._@+-]{2,63}$/;
const EMAIL_RE=/^\S+@[^\s@]+\.[^\s@]+$/;
/** The database refusal as a stable code. Unknown errors keep propagating unchanged. */
function externalRefusal(error:unknown):never{
 if(error instanceof ExternalAccountError)throw error;
 const text=pgErrorChain(error).map(link=>link.message??'').join(' | ');
 const codes:[RegExp,ExternalAccountErrorCode][]=[[/own login/,'own-login'],[/internal login/,'internal'],[/merged login/,'merged'],
  [/merge master/,'merge-master'],[/higher authority/,'higher-authority'],[/installation operator/,'operator'],[/deleted login/,'deleted'],
  [/username held|manual_identity_username_uq/,'username-taken'],[/email held/,'email-taken'],[/invalid (?:email|username|reason)/,'invalid'],[/forbidden/,'forbidden']];
 for(const [pattern,code] of codes)if(pattern.test(text))throw new ExternalAccountError(code);
 throw error;
}
/** Group-wide administrator (a roles-only context is group-wide, as core/auth.ts treats it). */
function groupAdministrator(ctx:SessionContext){
 const grants=ctx.grants??(ctx.roles??[]).map(role=>({role,companyId:null as string|null}));
 return Boolean(ctx.userId)&&grants.some(g=>g.role==='super_admin'||(g.role==='hr_admin'&&g.companyId==null));
}
function externalPreconditions(ctx:SessionContext,userId:string){
 if(!internalSelected())throw new ExternalAccountError('provider');
 if(!ctx.userId||!groupAdministrator(ctx)||!UUID_RE.test(userId))throw new ExternalAccountError('forbidden');
 if(userId.toLowerCase()===ctx.userId.toLowerCase())throw new ExternalAccountError('own-login');
}
const reasonOf=(value:unknown)=>{const text=typeof value==='string'?value.trim():'';if(text.length<5||text.length>500)throw new ExternalAccountError('invalid');return text;};
/** Admission inside the caller's transaction, before and after the subject lock (the withAccount order). */
async function admitExternalTx(tx:Tx,ctx:SessionContext,userId:string,action:'edit'|'delete'){
 const issuer=internalIssuer(ctx.tenantId);
 const admit=async()=>{
  const rows=await tx.execute<{subject:string;person_id:string|null}>(sql`select subject,person_id::text as person_id from app.external_login_admit(${userId}::uuid,${issuer},${action})`).catch(externalRefusal);
  return rows[0];
 };
 const first=await admit();
 if(!first?.subject)throw new ExternalAccountError('forbidden');
 await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'internal-auth:'+first.subject},0))`);
 const again=await admit();
 if(again?.subject!==first.subject)throw new ExternalAccountError('forbidden');
 const auth=authSql(tx),c=await readRecord<Credential>(auth,`credential:${first.subject}`,true);
 if(!c||c.subject!==first.subject||c.tenantId!==ctx.tenantId||c.issuer!==issuer)throw new ExternalAccountError('forbidden');
 return {auth,c,issuer,personId:first.person_id};
}

export type ExternalAccountDetailsInput={username?:string|null;email?:string|null;reason:string};
/** Edit sign-in details: a new username, a new email, or both. The username is unique per organisation (the login
 * index, locked after the subject lock as invitation acceptance does) and not held by another manual setup; the email
 * is not held by another person's live login or open invitation. Both stores move together: the encrypted credential
 * (username, recovery email) and the person's work email. The password, authenticator secret and recovery codes stay
 * as they are; the credential version rotates and every session, refresh token and challenge ends. */
export async function changeExternalAccountDetails(ctx:SessionContext,userId:string,input:ExternalAccountDetailsInput){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 externalPreconditions(ctx,userId);
 const reason=reasonOf(input?.reason);
 const rawUsername=typeof input?.username==='string'?input.username.trim().toLowerCase():'';
 const rawEmail=typeof input?.email==='string'?input.email.trim().toLowerCase():'';
 if(rawUsername&&(!USERNAME_RE.test(rawUsername)||rawUsername.startsWith('service-account-')))throw new ExternalAccountError('invalid');
 if(rawEmail&&(rawEmail.length>255||!EMAIL_RE.test(rawEmail)))throw new ExternalAccountError('invalid');
 if(!rawUsername&&!rawEmail)throw new ExternalAccountError('invalid');
 return withTenant(ctx,async tx=>{
  await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
  const {auth,c,issuer}=await admitExternalTx(tx,ctx,userId,'edit');
  // An unfinished manual setup keeps its existing owner (Resume / Cancel).
  if(!c.enabled||c.pendingActivation)throw new ExternalAccountError('preparing');
  const before={username:c.username,email:c.email};
  const username=rawUsername&&rawUsername!==c.username?rawUsername:null;
  const email=rawEmail&&rawEmail!==c.email?rawEmail:null;
  if(!username&&!email)throw new ExternalAccountError('unchanged');
  if(username){
   const nextKey=loginKey(c.organization,username);
   await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'internal-auth:'+nextKey},0))`);
   if(await readRecord(auth,nextKey,true))throw new ExternalAccountError('username-taken');
  }
  await tx.execute(sql`select person_id from app.external_login_change_details(${userId}::uuid,${issuer},${username},${email})`).catch(externalRefusal);
  if(username){
   await writeRecord(auth,loginKey(c.organization,username),{subject:c.subject},c.subject);
   await deleteRecord(auth,loginKey(c.organization,c.username));
   c.username=username;
  }
  // assertActiveCredential requires a verified recovery address; an administrator-corrected address keeps it verified.
  if(email){c.email=email;c.emailVerified=true;}
  c.version=randomUUID();
  await revokeCredentialsSessions(auth,c.subject);
  await writeRecord(auth,`credential:${c.subject}`,c,c.subject);
  const after={username:c.username,email:c.email};
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'app-user',aggregateId:userId,eventType:'app-user.account-details-changed',actor:actorOf(ctx),
   payload:{reason,before,after,sessionsEnded:true}});
  return {username:c.username,email:c.email};
 });
}

export type DeleteExternalAccountInput={reason:string;confirmation:string};
/** Delete (tombstone) an External login. The typed confirmation must equal the login's username. In one transaction:
 * the deletion fact, archived_at and every identity binding revoked (app.external_login_delete); the login index, the
 * credential and every private auth record of the subject deleted; every role revoked through revokeRoleTx and the
 * AI assistant through revokeAssistantTx (their own audit events); the person's open invitations revoked; one
 * app-user.account-deleted event. The app_user and person rows and every reference to them stay, so history still
 * names who did what. A deleted login cannot be restored. */
export async function deleteExternalAccount(ctx:SessionContext,userId:string,input:DeleteExternalAccountInput){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 externalPreconditions(ctx,userId);
 const reason=reasonOf(input?.reason);
 const confirmation=typeof input?.confirmation==='string'?input.confirmation.trim().toLowerCase():'';
 if(!confirmation)throw new ExternalAccountError('confirmation');
 return withTenant(ctx,async tx=>{
  await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
  const {auth,c,issuer}=await admitExternalTx(tx,ctx,userId,'delete');
  if(confirmation!==c.username)throw new ExternalAccountError('confirmation');
  try{await assertGroupAdminRemainsTx(tx,[userId]);}catch{throw new ExternalAccountError('last-admin');}
  const roles=await tx.execute<{id:string;role:string;company_id:string|null}>(sql`select id::text,role::text,company_id::text from role_assignment
   where tenant_id=${ctx.tenantId}::uuid and app_user_id=${userId}::uuid order by role,company_id nulls first,id`);
  const [assistant]=await tx.execute<{id:string}>(sql`select id::text from assistant_grant where tenant_id=${ctx.tenantId}::uuid and app_user_id=${userId}::uuid and revoked_at is null`);
  const [deleted]=await tx.execute<{subject:string;person_id:string|null;identities_revoked:number}>(sql`select subject,person_id::text as person_id,identities_revoked
   from app.external_login_delete(${userId}::uuid,${issuer},${reason})`).catch(externalRefusal);
  if(deleted?.subject!==c.subject)throw new ExternalAccountError('forbidden');
  await deleteRecord(auth,loginKey(c.organization,c.username));
  await deleteRecord(auth,`credential:${c.subject}`);
  const [forgot]=await tx.execute<{n:number}>(sql`select app.internal_auth_forget(${c.subject}::uuid) as n`);
  for(const role of roles)await revokeRoleTx(tx,ctx,{roleAssignmentId:role.id});
  if(assistant)await revokeAssistantTx(tx,ctx,{appUserId:userId});
  const invitations=deleted.person_id?await tx.execute<{id:string;email:string}>(sql`update app_invitation set status='revoked'
   where tenant_id=${ctx.tenantId}::uuid and person_id=${deleted.person_id}::uuid and status='pending' returning id::text,email`):[];
  for(const invitation of invitations)await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'app-invitation',aggregateId:invitation.id,
   eventType:'app-user.invitation.revoked',actor:actorOf(ctx),payload:{email:invitation.email}});
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'app-user',aggregateId:userId,eventType:'app-user.account-deleted',actor:actorOf(ctx),
   payload:{reason,username:c.username,email:c.email,rolesRemoved:roles.map(r=>({role:r.role,companyId:r.company_id})),assistantRemoved:Boolean(assistant),
    identitiesRevoked:Number(deleted.identities_revoked),authRecordsRemoved:Number(forgot?.n??0),invitationsRevoked:invitations.length}});
  return {username:c.username};
 });
}

/** The tenant's deleted logins, one statement (the Users list and duplicate tabs leave them out). Any administrator. */
export async function listDeletedLoginIds(ctx:SessionContext):Promise<Set<string>>{
 if(!ctx.userId||!isAdmin(ctx))return new Set();
 return withTenant(ctx,async tx=>{
  const rows=await tx.execute<{app_user_id:string}>(sql`select app_user_id::text from app.deleted_login_ids()`);
  return new Set([...rows].map(r=>r.app_user_id));
 });
}
