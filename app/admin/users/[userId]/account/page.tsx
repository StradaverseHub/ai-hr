import Link from 'next/link';
import type {ReactNode} from 'react';
import {notFound} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {X} from 'lucide-react';
import {requireAdmin,isGroupAdmin} from '@/lib/authz';
import {readAccountAccessReasons,readAccountOverview,readManagedAccount,readManagedAccountHistory,type AccountAccessReason,type AccountSummary} from '@/core/account-management';
import {readLastSignIns} from '@/core/last-sign-in';
import {readLoginMergeState} from '@/core/login-merge';
import {adminCompanies,listCompanies} from '@/core/read';
import {internalSelected} from '@/lib/internal-auth/config';
import {formatDmy,formatDmyTime} from '@/lib/date-display';
import {ActionButton} from '@/components/ui/action-button';
import {Field,RoleTag,btnGhost,inputCls} from '@/components/ui';
import {archiveUserAction,assignRoleAction,revokeRoleAction,setAssistantGrantAction} from '../../../actions';
import {ROLES} from '../../data';
import {ManualSubmit} from '../../manual-submit';
import {PasswordUnlock} from '../../password-unlock';
import {SecurityPageHeader} from '../../security-page';
import {AccountControls,type EditCommand} from './account-controls';
import {AuthenticatorControlDialog,ResetPasswordDialog} from './account-dialogs';
import {historyLabelKey,historyShowsActor} from './history-model';
import {LoginMergePanel} from './merge-panel';
import {ExternalAccountPanel} from './external-account-panel';
import {readFirstLoginSettings} from '@/core/first-login-password';
import {FirstLoginPanel} from '../../first-login-panel';

/** Board 0735d1b7 — one page per login, opened by View/Edit on Security Center > Users: Account information, Account
 * actions (only those that fit the account's status), Edit account information (everything the old in-list Edit panel
 * held), the login merge facts and Security history. Every action keeps its existing owner, authority and audit; this
 * page adds no account command. A login whose internal credential the administrator may not manage (outside their
 * companies, or sign-in owned by another provider) still shows its summary and roles, with the reason the credential
 * actions are unavailable, instead of a missing page. */
type Tier='active'|'pending'|'inactive';
/** Board 15c75a96 — the same ranking as the database admission (migration 7700): super_admin 3, group hr_admin 2,
 * company hr_admin 1, others 0. Edit sign-in details and Delete account are offered only for a lower-ranked target. */
const rank=(grants:readonly {role:string;companyId:string|null}[])=>Math.max(0,...grants.map(g=>g.role==='super_admin'?3:g.role==='hr_admin'?(g.companyId?1:2):0));
type Status=AccountSummary['status']|'archived'|'left';
export default async function AccountPage({params}:{params:Promise<{userId:string}>}){
 const ctx=await requireAdmin(),{userId}=await params;
 const overview=await readAccountOverview(ctx,userId).catch(()=>null);if(!overview)notFound();
 const groupAdmin=isGroupAdmin(ctx),internal=internalSelected();
 const [t,h,u,d,accountRead,history,lastSignIns,mergeState,companies]=await Promise.all([
  getTranslations('accountManagement'),getTranslations('accountManagement.historyEvent'),getTranslations('admin.users'),getTranslations('admin.users.directory'),
  // Board b390f05c: keep why the read failed. 'forbidden' means this login's credential is not one the administrator may
  // manage (the reason is read below); anything else is a load failure, never a restriction message.
  readManagedAccount(ctx,userId).then(value=>({value,failed:false}),(error:unknown)=>({value:null,failed:!(error instanceof Error&&error.message==='forbidden')})),
  readManagedAccountHistory(ctx,userId).catch(()=>null),
  readLastSignIns(ctx,[userId]),
  groupAdmin?readLoginMergeState(ctx,userId).catch(()=>null):Promise.resolve(null),
  groupAdmin?listCompanies(ctx):adminCompanies(ctx),
 ]);
 const account=accountRead.value;
 const mergedAway=Boolean(mergeState?.mergedInto);
 const deletion=overview.deletion??null;
 const status:Status=overview.archivedAt?'archived':overview.leftEmployment?'left':account?.status??'active';
 const tier:Tier=status==='preparing'||status==='pending'?'pending':status==='active'?'active':'inactive';
 const name=overview.name??(account?.name||null)??u('unlinkedLogin',{id:overview.loginSuffix??''});
 const action=`${btnGhost.replace('h-9','min-h-11')} whitespace-normal`;
 const returnTo=`/admin/users/${overview.id}/account`;
 const companyName=(id:string|null,known:string|null)=>id?known??companies.find(c=>c.id===id)?.name??d('unknownCompany'):u('groupWide');
 const kind=overview.personId&&overview.hasEmployment?'internal':'external';
 const signedIn=lastSignIns[overview.id];
 // Board 15c75a96: Edit sign-in details and Delete account, for an External login only (Internal logins keep the
 // existing rules). The owner and the database re-check every condition.
 const external=groupAdmin&&internal&&kind==='external'&&!deletion&&!mergedAway&&Boolean(account)&&status!=='preparing'&&status!=='pending'
  &&overview.id.toLowerCase()!==String(ctx.userId??'').toLowerCase()
  &&rank(overview.roles.map(r=>({role:r.role,companyId:r.companyId})))<rank(ctx.grants??(ctx.roles??[]).map(role=>({role,companyId:null})));
 // The account's own commands, by status (board 07c98c36 owners). Reactivate and expiry need an enabled credential.
 const accountCommands:EditCommand[]=!account?[]:status==='active'?['reset-email']:status==='suspended'?['reactivate']:[];
 const editCommands:EditCommand[]=!account||status==='archived'||status==='left'||status==='preparing'||status==='pending'?[]:status==='active'?['suspend','expiry']:['expiry'];
 // Board 179689a3: First-time login while the login has never been used. Group administration, never the actor's own
 // login, and only for a target ranked strictly below the actor (the owner and the database re-check every condition).
 const firstLogin=status==='pending'&&account&&groupAdmin&&internal&&!mergedAway&&overview.id.toLowerCase()!==String(ctx.userId??'').toLowerCase()
  &&rank(overview.roles.map(r=>({role:r.role,companyId:r.companyId})))<rank(ctx.grants??(ctx.roles??[]).map(role=>({role,companyId:null})))
  ?await readFirstLoginSettings(ctx).catch(()=>null):null;
 // Board b390f05c: the actual reason the credential actions are unavailable, from one read-only statement (migration
 // 8940). It never admits an action: every command still goes through app.account_management_subject.
 const access=!account&&tier!=='inactive'&&internal&&!accountRead.failed?(await readAccountAccessReasons(ctx,[overview.id]).catch(():Record<string,AccountAccessReason>=>({})))[overview.id.toLowerCase()]??null:null;
 const noLogin=access?.reason==='no_login';
 const createHref=noLogin&&access?.canCreate&&access.personId?`/admin/users/create?activate=${encodeURIComponent(access.personId)}`:null;
 const unavailable=account||tier==='inactive'?null:!internal?d('unavailableProvider'):accountRead.failed||!access||access.reason==='ok'?d('signIn.loadFailed')
  :noLogin?d(createHref?'signIn.noLogin':groupAdmin?'signIn.noLoginBlocked':'signIn.noLoginGroupOnly')
  :access.reason==='other_provider'?d('signIn.otherProvider'):access.companies.length?d('signIn.outOfScope',{companies:access.companies.join(', ')}):d('signIn.groupOnly');
 const roleOptions:readonly string[]=groupAdmin?ROLES:['hr_admin'];
 const canEditRoles=status==='active'&&!mergedAway;
 const info:[string,ReactNode][]=[
  [d('employeeId'),overview.employeeCode??'—'],
  [t('username'),<span key="u" className="break-all font-mono text-sm">{account?.username??'—'}</span>],
  [d('email'),<span key="e" className="break-all">{account?.email??overview.email??'—'}</span>],
  ...(groupAdmin?[[d('userTypeColumn'),d(`userTypeValue.${kind}`)] as [string,ReactNode]]:[]),
  [d('accountStatus'),<span key="s">{d(`tier.${deletion?'inactive':noLogin?'pending':tier}`)}{deletion?<span className="block text-sm text-muted-foreground">{t('external.statusDeleted')}</span>
   :noLogin?<span className="block text-sm text-muted-foreground">{u('status.noLogin')}</span>
   :status!==tier&&<span className="block text-sm text-muted-foreground">{t(`statusDetail.${status}`)}</span>}</span>],
  [d('lastLogin'),signedIn?formatDmyTime(signedIn):d('neverLoggedIn')],
  [t('activeUntil'),account?.activeUntil?formatDmy(account.activeUntil):'—'],
  [t('authenticator.requirement'),account?.exemptionUntil?t('pausedUntil',{until:formatDmyTime(new Date(account.exemptionUntil))}):account?t('authenticator.statusRequired'):'—'],
 ];
 return <div className="mx-auto w-full space-y-6"><SecurityPageHeader title={t('pageTitle',{name})} back="users"/>
 <section aria-labelledby="account-information" className="space-y-3"><h2 id="account-information" className="font-medium">{t('section.information')}</h2>
  <dl className="grid gap-4 rounded-lg border border-border p-5 sm:grid-cols-2 lg:grid-cols-4">{info.map(([label,value])=><div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="break-words font-medium">{value}</dd></div>)}
   {overview.profileEmploymentId&&<div className="sm:col-span-2 lg:col-span-4"><dt className="text-sm text-muted-foreground">{t('personnelProfile')}</dt><dd><Link href={`/admin/personnel/${overview.profileEmploymentId}`} className="text-primary underline underline-offset-4">{t('openPersonnelProfile')}</Link></dd></div>}
  </dl></section>
 {deletion&&<section aria-labelledby="account-deleted" className="space-y-3"><h2 id="account-deleted" className="font-medium">{t('external.deletedTitle')}</h2>
  <div role="status" className="space-y-1 rounded-lg border border-border bg-muted/40 p-5 text-sm">
   <p>{deletion.deletedAt?t('external.deletedBy',{name:deletion.deletedByName??t('system'),at:formatDmyTime(deletion.deletedAt)}):t('external.deletedNotice')}</p>
   {deletion.reason&&<p>{t('external.deletedReason',{reason:deletion.reason})}</p>}
   <p className="text-muted-foreground">{t('external.deletedHelp')}</p></div></section>}
 {!deletion&&<>
 <section aria-labelledby="account-actions" className="space-y-3"><h2 id="account-actions" className="font-medium">{t('section.actions')}</h2>
  {unavailable&&<div className="space-y-3 rounded-lg border border-border bg-muted/40 p-4"><p role="status" className="text-sm text-muted-foreground">{unavailable}</p>
   {createHref&&<Link href={createHref} className={action}>{d('signIn.createLogin')}</Link>}</div>}
  {status==='active'&&account&&<div className="flex flex-wrap gap-2"><ResetPasswordDialog userId={userId} name={name} username={account.username} triggerClassName={action}/><AuthenticatorControlDialog userId={userId} name={name} exemptionUntil={account.exemptionUntil} triggerClassName={action}/></div>}
  {accountCommands.length>0&&<AccountControls userId={userId} allowed={accountCommands}/>}
  {status==='active'&&account?.lockedAt&&groupAdmin&&internal&&<PasswordUnlock userId={userId} lockedAt={account.lockedAt}/>}
  {status==='expired'&&<p className="text-sm text-muted-foreground">{t('expiredHelp')}</p>}
  {status==='preparing'&&<div className="space-y-2"><p className="text-sm text-muted-foreground">{t('preparingHelp')}</p>{groupAdmin&&<Link href="/admin/users/create" className={action}>{u('resumeActivation')}</Link>}</div>}
  {status==='pending'&&!firstLogin&&<p className="text-sm text-muted-foreground">{t('pendingHelp')}</p>}
  {status==='pending'&&firstLogin&&account&&<FirstLoginPanel mode="replace" targetId={overview.id} name={name} organization={firstLogin.organization} email={account.email}
   requirements={firstLogin.requirements} defaultUsername={account.username} currentExpiresAt={account.temporaryPasswordExpiresAt} currentUsed={Boolean(account.temporaryPasswordUsed)}/>}
  {status==='left'&&<p className="rounded-lg border border-border bg-muted/40 p-4 text-sm">{u('archivedCauseLeft')} {t('leftHelp')}</p>}
  {status==='archived'&&!mergedAway&&<div className="space-y-2"><p className="text-sm text-muted-foreground">{u('archivedCauseManual')}</p>
   {groupAdmin&&<form action={archiveUserAction}><input type="hidden" name="appUserId" value={overview.id}/><input type="hidden" name="archived" value="false"/><input type="hidden" name="returnTo" value={returnTo}/><ManualSubmit variant="outline">{u('restore')}</ManualSubmit></form>}</div>}
  {status==='archived'&&mergedAway&&<p className="text-sm text-muted-foreground">{t('mergedHelp')}</p>}
 </section>
 <section aria-labelledby="account-edit" className="space-y-4"><h2 id="account-edit" className="font-medium">{t('section.edit')}</h2>
  <div className="space-y-3 rounded-lg border border-border p-5"><h3 className="text-sm font-medium">{d('assignedRoles')}</h3>
   {overview.roles.length?<ul className="space-y-2">{overview.roles.map(g=><li key={g.id} className="flex flex-wrap items-center gap-2 text-sm"><RoleTag role={g.role} label={u(`role.${g.role}`)}/><span>{companyName(g.companyId,g.company)}</span>
    {canEditRoles&&(groupAdmin||(g.role==='hr_admin'&&g.companyId))&&<form action={revokeRoleAction} className="ml-auto"><input type="hidden" name="roleAssignmentId" value={g.id}/><input type="hidden" name="returnTo" value={returnTo}/><ActionButton type="submit" className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm text-destructive hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" aria-label={d('removeRole',{role:u(`role.${g.role}`),scope:companyName(g.companyId,g.company)})}><X aria-hidden="true" className="size-4"/>{d('remove')}</ActionButton></form>}
   </li>)}</ul>:<p className="text-sm text-muted-foreground">{u('noRoles')}</p>}
   {canEditRoles&&<form data-tour="admin-assign" action={assignRoleAction} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
    <input type="hidden" name="appUserId" value={overview.id}/><input type="hidden" name="returnTo" value={returnTo}/>
    <Field label={u('inviteRole')}><select name="role" required defaultValue="" className={inputCls}><option value="" disabled>{d('chooseRole')}</option>{roleOptions.map(r=><option key={r} value={r}>{u(`role.${r}`)}</option>)}</select></Field>
    <Field label={u('inviteScope')}><select name="companyId" required={!groupAdmin} defaultValue="" className={inputCls}>{groupAdmin?<option value="">{u('groupWide')}</option>:<option value="" disabled>{d('chooseCompany')}</option>}{companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
    <ManualSubmit variant="outline">{u('addRole')}</ManualSubmit>
   </form>}
  </div>
  {editCommands.length>0&&!mergedAway&&<AccountControls userId={userId} allowed={editCommands}/>}
  {groupAdmin&&status!=='preparing'&&!mergedAway&&<div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border p-5">
   <form action={setAssistantGrantAction} className="flex flex-wrap items-center gap-3"><span className="text-sm text-muted-foreground">{d('assistant')}: {d(overview.assistantGranted?'enabled':'off')}</span><input type="hidden" name="appUserId" value={overview.id}/><input type="hidden" name="granted" value={overview.assistantGranted?'false':'true'}/><input type="hidden" name="returnTo" value={returnTo}/><ManualSubmit variant="outline">{u(overview.assistantGranted?'assistantRevoke':'assistantGrant')}</ManualSubmit></form>
   {status!=='archived'&&status!=='left'&&<form action={archiveUserAction}><input type="hidden" name="appUserId" value={overview.id}/><input type="hidden" name="archived" value="true"/><input type="hidden" name="returnTo" value={returnTo}/><ManualSubmit variant="outline">{u('archive')}</ManualSubmit></form>}
  </div>}
 </section>
 {external&&account&&<ExternalAccountPanel userId={overview.id} name={name} username={account.username} email={account.email}
  deleteBlocked={mergeState?.mergedLogins.length?'merge-master':null}/>}
 <LoginMergePanel userId={userId} state={mergeState}/>
 </>}
 {history&&<section className="space-y-3" aria-labelledby="account-history"><h2 id="account-history" className="font-medium">{t('history')}</h2>{history.length?<ul className="divide-y divide-border rounded-lg border border-border">{history.map((event,index)=>{
  const until=event.expires_at&&/^\d+$/.test(event.expires_at)?formatDmyTime(new Date(Number(event.expires_at))):'';
  const text=h(historyLabelKey(event.event_type),{until});
  return <li key={index} className="space-y-1 p-4 text-sm"><p>{historyShowsActor(event.event_type)?h('byActor',{event:text,actor:event.actor_name??t('system')}):text}</p><p className="tabular-nums text-muted-foreground">{formatDmyTime(new Date(event.occurred_at))}</p>{event.reason&&<p>{event.reason}</p>}</li>;})}</ul>:<p className="text-sm text-muted-foreground">{t('noHistory')}</p>}</section>}
 </div>;
}
