import { rewardConfigEditorCompanies, rewardWholeGroupSetupCompanies } from '@/packs/rewards/group-roles';
import {scopedSession} from '@/lib/scope';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {rewardPolicyHistory,listRewardPolicyGroups,rewardPolicyGroupUsage,rewardSetupChoices} from '@/packs/rewards/service';
import {Card,PageHeader} from '@/components/ui';
import {SharedRewardHistory} from '../shared/history';
import {rewardConfigItemRemoval,rewardConfigItemReviews,rewardConfigItemUsage} from '@/packs/rewards/full-config';
import {ConfigItemRemovalPanel,RemovedConfigItems} from '../config-items/removal';
export default async function SharedRewardPolicyPage({searchParams}:{searchParams:Promise<{group?:string;versions?:string;version?:string;compare?:string|string[]}>}){
 await requireModule('rewards');
 // Board 6b85f06a: Rewards grants only decide the companies (no Security Center administrator fallback); nobody else sees it.
 const {s:session}=await scopedSession(),wholeGroup=await rewardWholeGroupSetupCompanies(session);
 const editorCompanies=wholeGroup.length?wholeGroup:await rewardConfigEditorCompanies(session);
 if(!editorCompanies.length)notFound();
 const s=session,t=await getTranslations('rewards.sharedPolicy'),params=await searchParams,{group:groupId}=params;
 const groups=await listRewardPolicyGroups(s),selected=groupId?groups.find(row=>row.groupId===groupId):null;if(groupId&&!selected)notFound();
 // Board 44c00a5d: deleted and archived plans leave the list; the full set-up authority deletes, archives and restores.
 const removal=await rewardConfigItemRemoval(s,'plan'),hidden=new Set(removal.removedIds),listed=groups.filter(g=>!hidden.has(g.groupId)||g.groupId===groupId);
 const removalBack='/admin/rewards/earlier-plans',usedBy=selected&&removal.allowed&&!hidden.has(selected.groupId)?await rewardConfigItemUsage(s,'plan',selected.groupId):null;
 // 6ea6a6fc: the reviews the removal affects (live ones are cancelled with it, Approved and Posted ones stay).
 const planReviews=selected&&usedBy!==null?await rewardConfigItemReviews(s,'plan',selected.groupId):null;
 // Deliberately all permitted companies for multi-company setup, rather than the current header filter.
 const companies=editorCompanies,choices=await rewardSetupChoices(s,companies.map(company=>company.id),{includeArchived:true,sharedPolicy:true,fields:['units']});
 const selectedHistory=selected&&params.version?await rewardPolicyHistory(s,selected.groupId):[];
 const shownVersion=params.version?selectedHistory.find(row=>row.version.versionId===params.version):null;
 if(params.version&&!shownVersion)notFound();
 const usage=(selected?await rewardPolicyGroupUsage(s,selected.groupId):[]).filter(row=>!shownVersion||row.revision===shownVersion.version.revision);
 return <div className="mx-auto max-w-6xl space-y-6"><PageHeader title={(await getTranslations('rewardsReviewPlans'))('earlierPlans')} description={t('description')}/>
  <p className="text-sm text-muted-foreground">{t('currencyHelp')}</p>
  <SharedRewardHistory session={s} groups={listed} groupId={groupId} showVersions={params.versions} versionId={params.version} compare={params.compare} companies={choices.companies} units={choices.units}/>
  {selected&&<Card id="configuration-usage" className="space-y-3 p-4"><h2 className="font-semibold">{t('usage')}</h2><p className="text-sm text-muted-foreground">{t('usageHelp')}</p>{usage.length?<ul className="divide-y">{usage.map(row=><li key={row.unitId} className="py-2 text-sm"><Link className="text-primary hover:underline" href={`/admin/rewards/${row.unitId}`}>{row.cycle} · {row.company} · {row.businessUnit} · {t('version',{version:row.revision})}</Link></li>)}</ul>:<p className="text-sm text-muted-foreground">{t('unused')}</p>}</Card>}
  {selected&&usedBy!==null&&<ConfigItemRemovalPanel kind="plan" itemId={selected.groupId} name={selected.name} usedBy={usedBy} back={removalBack} reviews={planReviews??undefined}/>}
  {removal.allowed&&<RemovedConfigItems kind="plan" items={removal.removed} back={removalBack}/>}
 </div>;
}
