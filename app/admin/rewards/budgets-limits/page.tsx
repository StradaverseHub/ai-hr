import {getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {rewardLimitControls,rewardBudgetsLimitsKeys} from '@/packs/rewards/limit-controls';
import {RewardSetupError} from '@/packs/rewards/setup-model';
import {Button,Card,Field,PageHeader,inputCls} from '@/components/ui';
import {LimitControlReviews} from '../limit-controls/reviews';
import {BudgetsLimitsEditor,type BudgetsLimitsValues} from './editor';

/** Board ce856fee — Reward Desk › Configuration › Budgets & limits, as v42 cfg 'limits': the standard plan and JG H plan
 * salary increase pools, the bonus budget (target bonus months, the bonus budget cap and the under-utilisation floor) and
 * the per-person limits and standards, with "Reset budgets and limits to default" at the foot. The values are the reward
 * year's Limit Controls version (reward_limit_version, docs/adr/2026-11-12-rewards-limit-controls.md), the single owner
 * every check in Team Review, Off-Cycle and Rules reads. Group Rewards edits, CTRO and EC view, everyone else (a direct
 * link included) sees "You don't have access". Target bonus months belong to company PAT (Organisation & route) and are
 * shown here read-only. Below v42's four cards, AIHR keeps the reviews already in the approval route (which keep the
 * version they were submitted with until Group Rewards applies a newer one) and the version history. */
export default async function BudgetsLimitsPage({searchParams}:{searchParams:Promise<{year?:string}>}){
 await requireModule('rewards');const {s}=await scopedSession(),t=await getTranslations('rewardDeskBudgets'),p=await searchParams;
 const requested=Number(p.year),year=Number.isInteger(requested)&&requested>=2000&&requested<=2200?requested:Number(todayInKualaLumpur().slice(0,4));
 let data;
 try{data=await rewardLimitControls(s,year);}
 catch(e){if(!(e instanceof RewardSetupError))throw e;return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;}
 const locale=await getLocale(),tag=locale==='en'?'en-GB':locale,time=new Intl.DateTimeFormat(tag,{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'});
 const values=Object.fromEntries(rewardBudgetsLimitsKeys.map(key=>[key,data.values[key].value])) as BudgetsLimitsValues;
 const years=[...new Set([year,...data.years])].sort((a,b)=>b-a),revision=data.version?.revision??0;
 return<div className="w-full space-y-5">
  <PageHeader title={t('title')} description={t('description')}/>
  <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
   <form className="flex flex-wrap items-end gap-3"><Field label={t('year')}><select name="year" defaultValue={year} className={inputCls}>{years.map(y=><option key={y} value={y}>{y}</option>)}</select></Field><Button variant="outline">{t('show')}</Button></form>
   <p className="text-sm text-muted-foreground">{data.version?t('versionLine',{version:data.version.revision,year}):t('baselineLine',{year})}</p>
  </div>
  <BudgetsLimitsEditor key={`${year}:${revision}`} year={year} revision={revision} canEdit={data.canEdit} values={values} targetMonths={data.targetMonths}/>
  {!data.canEdit&&<p role="note" className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{t('viewOnly')}</p>}
  <details className="rounded-lg border border-border bg-card p-4 sm:p-5">
   <summary className="cursor-pointer font-semibold">{t('reviewsHeading')}</summary>
   <p className="mt-2 text-sm text-muted-foreground">{t('reviewsHelp')}</p>
   <div className="mt-3"><LimitControlReviews key={`${year}:${revision}`} year={year} revision={data.version?.revision??null} canEdit={data.canEdit} reviews={data.reviews} truncated={data.reviewsTruncated}/></div>
  </details>
  <details className="rounded-lg border border-border bg-card p-4 sm:p-5">
   <summary className="cursor-pointer font-semibold">{t('historyHeading')}</summary>
   {data.versions.length?<ol className="mt-3 divide-y divide-border text-sm">{data.versions.map(v=><li key={v.id} className="py-2"><span className="font-medium">{t('version',{version:v.revision})}</span> · {v.createdByName??t('unknownPerson')} · {time.format(new Date(v.createdAt))}<span className="block text-muted-foreground [overflow-wrap:anywhere]">{v.reason}</span></li>)}</ol>
    :<p className="mt-3 text-sm text-muted-foreground">{t('noVersions')}</p>}
  </details>
 </div>;
}
