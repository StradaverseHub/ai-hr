import {getLocale,getTranslations} from 'next-intl/server';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button} from '@/components/ui';
import {formatMoney} from '@/lib/money';
import {dateTimeFormatter} from '@/lib/date-time-formatter';
import {HR_LOCAL_TZ} from '@/lib/hr-date';
import {rewardRefreshCategories} from '@/packs/rewards/source-changes';
import type {RewardDataUpdateFigures,RewardDataUpdateView} from '@/packs/rewards/service';
import {acceptDataUpdateAction} from './team-actions';

/** Board 182c7136 (generalised by fc1ce5ce to every sync run: nightly, catch-up, Refresh data) — the "Updated to 31 Dec data – N people changed" banner on a review the final data (or a late
 * "Refresh 31 Dec data") changed, with each changed person's figures before and after, worked out by the engine from
 * the earlier and current sources (service.ts rewardDataUpdateFrom; people the viewer may not see are only counted,
 * Senior plan amounts stay hidden). The approver at the review's current step accepts the update here before approving
 * (recorded in Activity), or returns the review as today. */
export async function DataUpdateBanner({update,unitId,revision,canAccept}:{update:RewardDataUpdateView;unitId:string;revision:number;canAccept:boolean}){
 const t=await getTranslations('rewardTeamReview.dataUpdate'),d=await getTranslations('rewardDataCentre.refresh.categories'),locale=await getLocale();
 const tag=locale==='en'?'en-GB':locale;
 const at=(iso:string)=>dateTimeFormatter(tag,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:HR_LOCAL_TZ}).format(new Date(iso));
 const day=(iso:string)=>dateTimeFormatter(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso.slice(0,10)}T00:00:00Z`));
 const money=(cents:number|null)=>cents===null?'—':formatMoney(cents/100,'MYR',locale);
 const pct=(bp:number|null)=>bp===null?'—':`${new Intl.NumberFormat(tag,{maximumFractionDigits:2}).format(bp/100)}%`;
 const category=(key:string)=>d((rewardRefreshCategories as readonly string[]).includes(key)?key:'other');
 const pair=(before:string|null,after:string)=>before===null?<span>{after}</span>:before===after?<span>{after}</span>
  :<span><span className="text-muted-foreground line-through decoration-muted-foreground/60">{before}</span> → <b>{after}</b></span>;
 const value=(f:RewardDataUpdateFigures|null,key:'grade'|'basic'|'merit'|'newBasic'|'bonus')=>!f?null:key==='grade'?f.grade:key==='basic'?money(f.basicCents)
  :key==='merit'?pct(f.meritBp):key==='newBasic'?money(f.newBasicCents):f.bonusEligible===false?t('noBonus'):money(f.bonusCents);
 const th='px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground';
 // fc1ce5ce: the nightly, catch-up and requested updates say what changed in counts ("2 added · 3 updated · 1 left").
 const final=update.mode==='final'||update.mode==='correction'&&update.asOf.slice(5,10)==='12-31';
 const added=update.counts.joined??0,left=update.counts.left??0,updated=Math.max(0,update.changed-added-left);
 return <section aria-labelledby="reward-data-update" data-testid="reward-data-update" data-pending={update.pendingAccept?'1':'0'}
  className={`space-y-2 rounded-lg border px-4 py-3 text-sm ${update.pendingAccept?'border-amber-400 bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100':'border-sky-300 bg-sky-50 text-sky-950 dark:bg-sky-950/40 dark:text-sky-100'}`}>
  <div className="flex flex-wrap items-start justify-between gap-3">
   <div className="space-y-0.5">
    <h2 id="reward-data-update" className="font-semibold">{final?t('title',{count:update.changed}):t('titleSync',{added,updated,left})}</h2>
    <p>{t(update.mode==='correction'?(final?'lineCorrection':'lineCorrectionToday'):update.mode==='final'?'line':update.mode==='request'?'lineRequest':update.mode==='catchup'?'lineCatchup':'lineNightly',{date:day(update.asOf),at:at(update.at)})}</p>
    {update.pendingAccept?<p className="font-medium">{t(canAccept?'acceptFirst':'awaitingAccept')}</p>
     :update.acceptedAt?<p>{t('accepted',{at:at(update.acceptedAt)})}</p>:null}
   </div>
   {update.pendingAccept&&canAccept&&<ActionNavigateForm action={acceptDataUpdateAction}>
    <input type="hidden" name="unitId" value={unitId}/><input type="hidden" name="revision" value={revision}/>
    <Button type="submit" size="sm" data-testid="reward-data-update-accept">{t('accept')}</Button>
   </ActionNavigateForm>}
  </div>
  <details className="group">
   <summary className="cursor-pointer font-semibold underline-offset-2 hover:underline">{t('show')}</summary>
   <div className="mt-2 overflow-x-auto rounded-md border border-border bg-background text-foreground">
    <table className="w-full min-w-[48rem] text-sm">
     <caption className="sr-only">{t('caption')}</caption>
     <thead className="bg-muted/50"><tr><th scope="col" className={th}>{t('columns.person')}</th><th scope="col" className={th}>{t('columns.what')}</th>
      <th scope="col" className={th}>{t('columns.grade')}</th><th scope="col" className={th}>{t('columns.basic')}</th><th scope="col" className={th}>{t('columns.merit')}</th>
      <th scope="col" className={th}>{t('columns.newBasic')}</th><th scope="col" className={th}>{t('columns.bonus')}</th></tr></thead>
     <tbody className="divide-y divide-border">{update.people.map(p=><tr key={p.entryId} className="align-top" data-testid="reward-data-update-person">
      <th scope="row" className="px-2 py-1.5 text-left font-semibold">{p.name}<span className="block text-xs font-normal text-muted-foreground">{p.employeeCode}{p.before===null?` · ${t('joined')}`:''}{p.after.left?` · ${t('left')}`:''}</span></th>
      <td className="px-2 py-1.5">{p.categories.map(category).join(' · ')}</td>
      {(['grade','basic','merit','newBasic','bonus'] as const).map(key=><td key={key} className="px-2 py-1.5 tabular-nums">{pair(value(p.before,key),value(p.after,key)!)}</td>)}
     </tr>)}</tbody>
    </table>
   </div>
   {update.hidden>0&&<p className="mt-1 text-xs">{t('hidden',{count:update.hidden})}</p>}
   <p className="mt-1 text-xs">{t('help')}</p>
  </details>
 </section>;
}
