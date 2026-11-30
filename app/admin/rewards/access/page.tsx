import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {notFound} from 'next/navigation';
import {requireModule} from '@/lib/authz';
import {scopedSession,getScopeIds} from '@/lib/scope';
import {rewardAccessRequests,rewardAccessAdministration} from '@/packs/rewards/service';
import {RewardPersonalPages} from './personal-pages';
import {rewardPersonalPages,rewardAccessPageEntry,rewardSetupEntry} from '@/packs/rewards/access-policy';
import {rewardRolePermissionEntry,rewardRolePermissionGrid} from '@/packs/rewards/role-permission-grid';
import {PageHeader,ErrorBanner} from '@/components/ui';
import {RewardAccessEditor} from './access-editor';
import {RewardAccessRequests} from './requests';
import {RewardRolePermissions} from './role-permissions';
import {WholeGroupRoles} from './whole-group-roles';
import { RewardReviewActivity } from './review-activity';
import { RewardApprovalMatrix } from './approval-matrix';
import {RewardAccessUsers} from './users';
import {rewardGroupRoleDirectory} from '@/packs/rewards/group-roles';
export default async function RewardAccessPage({searchParams}:{searchParams:Promise<{tab?:string;cycle?:string;review?:string;actor?:string;subject?:string;copy?:string;policyError?:string;groupRoleError?:string}>}){
 await requireModule('rewards');const{s}=await scopedSession(),t=await getTranslations('rewardsAccess'),v=await getTranslations('rewardDeskAccess'),p=await getTranslations('rewardAccessPolicy'),c=await getTranslations('rewardsAccessControl'),b=await getTranslations('rewardsAccessBatch'),sp=await searchParams;
 const setup=await rewardSetupEntry(s);
 const setupLink=setup.bootstrap?<Link href="/admin/rewards/setup-access" className="text-sm text-primary underline">{(await getTranslations('nav'))('rewardsManageSetup')}</Link>:null;
 const groupRoles=setup.bootstrap?<WholeGroupRoles session={s} error={sp.groupRoleError}/>:null;
 const {companies,groupRewards}=await rewardAccessPageEntry(s);
 // Board db14e49c: HR Admin and whole-group CTRO open the Role permissions tab only (no user list, no reward figures).
 const roleEntry=await rewardRolePermissionEntry(s);
 const roleGrid=async()=>roleEntry.reader?await rewardRolePermissionGrid(s).catch(()=>null):null;
 const roleOnly=async()=>{const grid=await roleGrid();return grid?<section aria-label={p('rolePermissions')} className="space-y-3"><h2 className="font-semibold">{p('rolePermissions')}</h2><RewardRolePermissions grid={grid}/></section>:null;};
 if(!companies.length){
  if(!setup.bootstrap&&!roleEntry.immediate)notFound();
  return <div data-tour="rewards-access" className="w-full space-y-6"><PageHeader title={v('title')} description={v('description')}/>{setupLink}{groupRoles}{roleEntry.immediate&&await roleOnly()}</div>;
 }
 const scopeIds=await getScopeIds(companies.map(c=>c.id));
 const value=await rewardAccessAdministration(s,scopeIds),requests=(await rewardAccessRequests(s)).filter(q=>q.changes.every(c=>value.reviews.some(r=>r.id===c.unitId)));
 if(!groupRewards)return <div data-tour="rewards-access" className="w-full space-y-6">
  <PageHeader title={v('title')} description={v('description')}/>{setupLink}{groupRoles}
  <RewardAccessRequests requests={requests} value={value}/>
  <RewardAccessEditor value={value} requests={requests} showPolicyTools={false}/>
  {roleEntry.immediate&&await roleOnly()}
 </div>;
 const permissions=await roleGrid(),pages=await rewardPersonalPages(s);
 // Board f156ce40: the earlier "Approval role coverage" tab is the Users tab's coverage detail; Approval Matrix is its own page.
 const tab=sp.tab==='activity'?'activity':!permissions||sp.tab==='users'||sp.tab==='matrix'?'users':'roles',count=new Set(value.members.filter(m=>!m.disabled).map(m=>m.userId)).size;
 const directory=tab==='users'?await rewardGroupRoleDirectory(s).catch(()=>[]):[];
 const seg=(on:boolean)=>`inline-flex min-h-9 items-center gap-1.5 rounded-md px-4 text-sm ${on?'bg-primary font-semibold text-primary-foreground':'text-foreground hover:bg-muted'}`;
 return <div data-tour="rewards-access" className="w-full space-y-6"><PageHeader title={v('title')} description={v('description')}/>{setupLink}
  {sp.policyError&&<ErrorBanner message={p('error')}/>}<RewardAccessRequests requests={requests} value={value}/>
  <div className="flex flex-wrap gap-3"><Link href="/admin/rewards/access/export" className="rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">{c('export')}</Link><Link href="/admin/rewards/access/audit" className="rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">{c('exportAudit')}</Link><Link href="/admin/rewards/access?tab=users&copy=1" className="rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">{b('copyOpen')}</Link></div>
  <nav aria-label={p('tabs')} className="flex flex-wrap items-center justify-between gap-3"><span className="flex gap-1 rounded-lg border border-border bg-card p-1">
   <Link href="/admin/rewards/access?tab=roles" aria-current={tab==='roles'?'page':undefined} className={seg(tab==='roles')}>{p('rolePermissions')}</Link>
   <Link href="/admin/rewards/access?tab=users" aria-current={tab==='users'?'page':undefined} className={seg(tab==='users')}>{v('usersTab')} <span className="text-xs opacity-80">{count}</span></Link></span>
   <Link href="/admin/rewards/access?tab=activity" aria-current={tab==='activity'?'page':undefined} className="text-sm font-semibold text-primary hover:underline">{t('reviewActivity.title')} ›</Link></nav>
  {tab==='activity'?<RewardReviewActivity session={s} value={value} reviewId={sp.review} actorId={sp.actor} subjectId={sp.subject}/>:tab==='roles'&&permissions?<RewardRolePermissions grid={permissions} holders={value.members.filter(m=>!m.disabled).map(m=>({role:m.role,name:m.name,proxy:!!m.coversUserId}))}/>
   :<div className="space-y-5"><RewardAccessUsers value={value} directory={directory} pages={pages} selfUserId={s.userId??null}/>
    <details open={sp.tab==='matrix'||!!sp.cycle} className="rounded-lg border border-border bg-card p-4"><summary className="cursor-pointer font-semibold">{v('coverageDetail')}</summary><div className="mt-3"><RewardApprovalMatrix value={value} cycleId={sp.cycle} groupSession={setup.bootstrap ? s : undefined}/></div></details>
    <h2 className="pt-2 font-semibold">{v('seatsHeading')}</h2>{groupRoles}<RewardAccessEditor value={value} requests={requests} initialCopy={sp.copy==='1'}/><RewardPersonalPages value={value} pages={pages}/></div>}
 </div>;
}
