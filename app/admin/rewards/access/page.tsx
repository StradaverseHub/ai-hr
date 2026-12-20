import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {notFound} from 'next/navigation';
import {requireModule} from '@/lib/authz';
import {scopedSession,getScopeIds} from '@/lib/scope';
import {rewardAccessRequests,rewardAccessAdministration} from '@/packs/rewards/service';
import {rewardPersonalPages,rewardAccessPageEntry,rewardSetupEntry} from '@/packs/rewards/access-policy';
import {rewardGroupGrantEntry} from '@/packs/rewards/group-roles';
import {rewardRolePermissionEntry,rewardRolePermissionGrid} from '@/packs/rewards/role-permission-grid';
import {rewardAccessOwnerState,rewardAccessScopeRows} from '@/packs/rewards/access-users';
import {currentAccessCycle,rewardActiveAccessUserCount} from '@/packs/rewards/access-users-model';
import {PageHeader,ErrorBanner} from '@/components/ui';
import {RewardAccessRequests} from './requests';
import {RewardRolePermissions} from './role-permissions';
import {RewardAccessUsers} from './users';
import {RewardAccessCopyPanel} from './copy-panel';

/** Reward Desk › Access (boards f156ce40, 5785648f, b47378d2, df0567ea, 6b85f06a): Role permissions and Users. Users is one
 * table with an Actions menu per row and a coverage banner by company; waiting requests show only when something is waiting.
 * Board 6b85f06a: this page is the one owner of Rewards access. Security Center roles give none. Every Rewards role is
 * granted here by a holder of Group Rewards, HR Admin (Rewards) or CTRO for the whole group; a group administrator only
 * names the first Group Rewards while the company group has none. Pending confirmation rows (the one-time carry-over)
 * are kept or revoked by Group Rewards, who also marks the list as reviewed each quarter. Activity is under the menu. */
export default async function RewardAccessPage({searchParams}:{searchParams:Promise<{tab?:string;copy?:string;policyError?:string}>}){
 await requireModule('rewards');const{s}=await scopedSession(),v=await getTranslations('rewardDeskAccess'),p=await getTranslations('rewardAccessPolicy'),c=await getTranslations('rewardsAccessControl'),b=await getTranslations('rewardsAccessBatch'),sp=await searchParams;
 const setup=await rewardSetupEntry(s),grantEntry=await rewardGroupGrantEntry(s),ownerState=await rewardAccessOwnerState(s);
 const {companies,groupRewards}=await rewardAccessPageEntry(s);
 // Board db14e49c: HR Admin and whole-group CTRO open the Role permissions tab only (no user list, no reward figures).
 const roleEntry=await rewardRolePermissionEntry(s);
 const roleGrid=async()=>roleEntry.reader?await rewardRolePermissionGrid(s).catch(()=>null):null;
 if(!companies.length&&!setup.bootstrap&&!grantEntry.full&&!ownerState.allowed){
  if(!roleEntry.immediate)notFound();
  const grid=await roleGrid();
  return <div data-tour="rewards-access" className="w-full space-y-6"><PageHeader title={v('title')} description={v('description')}/>
   {grid&&<section aria-label={p('rolePermissions')} className="space-y-3"><h2 className="font-semibold">{p('rolePermissions')}</h2><RewardRolePermissions grid={grid}/></section>}</div>;
 }
 const scopeIds=companies.length?await getScopeIds(companies.map(c=>c.id)):[];
 const value=await rewardAccessAdministration(s,scopeIds);
 const requests=(await rewardAccessRequests(s)).filter(q=>q.changes.every(c=>value.reviews.some(r=>r.id===c.unitId)));
 const pending=requests.filter(q=>q.status==='pending');
 // HR Admin and whole-group CTRO keep their Role permissions tab (board db14e49c) beside the Users table.
 const permissions=groupRewards||roleEntry.immediate?await roleGrid():null,pages=setup.manage?[...await rewardPersonalPages(s)]:[];
 const cycleId=currentAccessCycle(value.reviews),scope=await rewardAccessScopeRows(s,cycleId);
 // Whole-group roles may be granted before any review exists: a holder of Group Rewards, HR Admin (Rewards) or CTRO picks
 // from the current employees' logins (df0567ea); a group administrator only the first Group Rewards (6b85f06a).
 const groupPeople=grantEntry.people.map(u=>({id:u.id,name:u.name,email:u.email}));
 const tab=sp.tab==='roles'&&permissions?'roles':'users',count=rewardActiveAccessUserCount(value.members,value.wholeGroup);
 const seg=(on:boolean)=>`inline-flex min-h-9 items-center gap-1.5 rounded-md px-4 text-sm ${on?'bg-primary font-semibold text-primary-foreground':'text-foreground hover:bg-muted'}`;
 const copyOpen=sp.copy==='1'&&tab==='users'&&new Set(value.reviews.filter(r=>r.kind==='annual').map(r=>r.cycleId)).size>1;
 return <div data-tour="rewards-access" className="w-full space-y-6">
  <div className="flex flex-wrap items-start justify-between gap-3"><PageHeader title={v('title')} description={v('description')}/>
   {permissions?<nav aria-label={p('tabs')}><span className="flex gap-1 rounded-lg border border-border bg-card p-1">
    <Link href="/admin/rewards/access?tab=roles" aria-current={tab==='roles'?'page':undefined} className={seg(tab==='roles')}>{p('rolePermissions')}</Link>
    <Link href="/admin/rewards/access?tab=users" aria-current={tab==='users'?'page':undefined} className={seg(tab==='users')}>{v('usersTab')} <span className="text-xs opacity-80">{count}</span></Link></span></nav>
   :<p className="text-sm font-semibold">{v('usersTab')} <span className="text-xs text-muted-foreground">{count}</span></p>}</div>
  {sp.policyError&&<ErrorBanner message={p('error')}/>}
  {pending.length>0&&<RewardAccessRequests requests={requests} value={value}/>}
  {tab==='roles'&&permissions?<RewardRolePermissions grid={permissions} holders={value.members.filter(m=>!m.disabled).map(m=>({role:m.role,name:m.name,proxy:!!m.coversUserId}))}/>
  :<div className="space-y-5">
   {/* Exports and the cycle copy stay Group Rewards-only, as their routes are. */}
   {groupRewards&&value.reviews.length>0&&<div className="flex flex-wrap gap-3"><Link href="/admin/rewards/access/export" className="rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">{c('export')}</Link><Link href="/admin/rewards/access/audit" className="rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">{c('exportAudit')}</Link>
    <Link href="/admin/rewards/access?tab=users&copy=1" className="rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">{b('copyOpen')}</Link></div>}
   {copyOpen&&<RewardAccessCopyPanel value={value}/>}
   {await RewardAccessUsers({value,scope,pages,groupPeople,cycleId,selfUserId:s.userId??null,canEditGroup:grantEntry.full,bootstrap:grantEntry.bootstrap&&!grantEntry.full,canEditEc:grantEntry.full,canEditExtras:setup.manage,
    canEditOrg:groupRewards||grantEntry.full,owner:ownerState})}
   <p className="text-xs text-muted-foreground"><Link href="/rewards/activity" className="text-primary underline">{v('users.activityLink')}</Link></p>
  </div>}
 </div>;
}
