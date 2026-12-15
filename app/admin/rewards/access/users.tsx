import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import type {RewardAccessAdministration} from '@/packs/rewards/service';
import type {rewardPersonalPages} from '@/packs/rewards/access-policy';
import {accessCoverageBanner,accessReviewDue,buildAccessUserRows,type RewardAccessOwnerState,type RewardAccessScopeRows} from '@/packs/rewards/access-users-model';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {RewardAccessUsersTable} from './users-table';

/** 6b85f06a: the extra page pills use the menu names (rewardDeskAccess.extra.*), not the Role permissions grid's keys. */
const EXTRA_KEY:Record<string,string>={'review.view':'review','analytics.view':'analytics','approvals.view':'approvals','rules.view':'rules'};

/** Board b47378d2 (with 5785648f) — v42 Access · Users: the coverage banner by company and Business Unit, then one user
 * table in route order with its inline Add / Edit form. Read from the owners only: Organisation & route seats and
 * scope grants (app.reward_access_scope_rows), whole-group grants and per-review seats (rewardAccessAdministration),
 * and extra pages (reward_page_grant). Board 6b85f06a: Company CEO and BU CEO change here through Organisation & route's
 * one record; Pending confirmation rows and the quarterly review come from app.reward_access_owner_state. */
const NO_OWNER:RewardAccessOwnerState={allowed:false,canDecide:false,canReview:false,lastReview:null,carryover:[],companies:[]};
export async function RewardAccessUsers({value,scope,pages,groupPeople=[],cycleId,selfUserId,canEditGroup,bootstrap=false,canEditEc=canEditGroup,canEditExtras,canEditOrg=false,owner=NO_OWNER}:{value:RewardAccessAdministration;scope:RewardAccessScopeRows;groupPeople?:{id:string;name:string;email?:string|null}[];
 pages:readonly Awaited<ReturnType<typeof rewardPersonalPages>>[number][];cycleId:string|null;selfUserId:string|null;canEditGroup:boolean;bootstrap?:boolean;canEditEc?:boolean;canEditExtras:boolean;canEditOrg?:boolean;owner?:RewardAccessOwnerState}){
 const t=await getTranslations('rewardDeskAccess');
 const today=todayInKualaLumpur();
 const rows=buildAccessUserRows({reviews:value.reviews,members:value.members,wholeGroup:value.wholeGroup,scope,pages,cycleId,today,carryover:owner.carryover,
  pageLabel:(capability,company)=>`${t(`extra.${EXTRA_KEY[capability]??'review'}`)} · ${company}`.trim()});
 const banner=accessCoverageBanner(value.reviews,cycleId);
 const current=value.reviews.filter(r=>r.cycleId===cycleId);
 const companies=[...new Map(current.map(r=>[r.companyId,{id:r.companyId,name:r.company}])).values()].sort((a,b)=>a.name.localeCompare(b.name));
 const buCeo=new Map(scope.org.filter(o=>o.seat==='bg'&&o.userId&&o.employed).map(o=>[o.scopeId,{userId:o.userId,name:o.name}]));
 const units=[...new Map(current.map(r=>[r.businessUnitId,{id:r.businessUnitId,name:r.unit,buCeoUserId:buCeo.get(r.businessUnitId)?.userId??null,buCeoName:buCeo.get(r.businessUnitId)?.name??null}])).values()].sort((a,b)=>a.name.localeCompare(b.name));
 const people=[...new Map([...groupPeople.map(u=>({id:u.id,name:u.name,description:u.email??''})),
  ...value.users.map(u=>({id:u.id,name:u.name??u.email??t('users.unnamed'),description:[u.employeeCode,u.jobTitle,u.companyName,u.email].filter(Boolean).join(' · ')}))].map(u=>[u.id,u])).values()];
 // Extra pages a person holds today (any company), for the form's pills.
 const extrasByUser:Record<string,string[]>={};
 for(const p of pages)if(p.active)extrasByUser[p.userId]=[...new Set([...(extrasByUser[p.userId]??[]),p.capability])];
 const unitRevisions=Object.fromEntries(value.reviews.map(r=>[r.id,r.revision]));
 const gaps=[...banner.companies.map(c=>t('users.noCompanyCeo',{company:c})),...banner.units.map(u=>t('users.noBuCeo',{unit:u}))];
 const groupGaps=banner.group.map(g=>t('users.groupGap',{role:t(`roles.${g.role}`),count:g.reviews}));
 const ok=!gaps.length&&!groupGaps.length&&!scope.conflicts.length;
 // 6b85f06a: with no annual cycle there is no coverage to describe; the "No annual review cycle yet" banner is gone.
 const showBanner=banner.reviews>0||gaps.length>0||scope.conflicts.length>0;
 return<div className="space-y-3">
  {showBanner&&<div role="status" className={`rounded-lg border px-4 py-3 text-sm ${ok?'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200':'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100'}`}>
   {gaps.length?<>{gaps.join(' · ')}. <Link href="/admin/rewards/organisation" className="font-semibold text-primary underline">{t('users.setInOrganisation')}</Link>. </>:banner.reviews?<>{t('users.covered')} </>:null}
   {groupGaps.length?<>{groupGaps.join(' · ')}.</>:banner.reviews?t('users.groupCovered'):null}
   {scope.conflicts.length>0&&<details className="mt-2"><summary className="cursor-pointer font-semibold">{t('users.conflicts',{count:scope.conflicts.length})}</summary>
    <ul className="mt-1 list-disc space-y-0.5 pl-5">{scope.conflicts.map(c=><li key={`${c.seat}:${c.scopeId}:${c.kind}`}>{t(`users.conflict.${c.kind}`,{role:t(`roles.${c.seat}`),scope:c.scopeName??'—',people:c.people.map(p=>p.name).join(', ')})}</li>)}</ul>
    <Link href="/admin/rewards/organisation" className="text-primary underline">{t('users.setInOrganisation')}</Link></details>}
  </div>}
  <RewardAccessUsersTable rows={rows} people={people} companies={companies} units={units} cycleId={cycleId} canEditGroup={canEditGroup} bootstrap={bootstrap} canEditEc={canEditEc} canEditExtras={canEditExtras}
   canEditOrg={canEditOrg} selfUserId={selfUserId} extrasByUser={extrasByUser} unitRevisions={unitRevisions} allCompanies={owner.companies}
   review={owner.allowed?{last:owner.lastReview,due:accessReviewDue(owner.lastReview?.on??null,today),canReview:owner.canReview}:null} canDecide={owner.canDecide}/>
  <p className="text-xs text-muted-foreground">{t('users.help')}</p>
 </div>;
}
