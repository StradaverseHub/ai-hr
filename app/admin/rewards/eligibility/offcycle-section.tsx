'use client';
/** Board c0085e6b: Configuration › Eligibility & dates › Off-cycle. For the reward year the page shows: year-end
 * readiness and whether the off-cycle budget year is open, the mid-year submission window, the blocked window, the
 * Executive Chairman threshold (set on Organisation & route) and each company's starting balance with the total.
 * "Open the off-cycle year" is enabled only when every year-end review is handed to Payroll; its confirmation is the
 * shared "Review before saving" dialog with the starting balances and a required reason. Earlier reward years and
 * readers without the off-cycle set-up authority see the same facts read-only. Every figure comes from the server
 * (packs/rewards/offcycle-section.ts); this island only formats it. After a save it redraws the page below the frame. */
import Link from 'next/link';
import {useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import {useLocale,useTranslations} from 'next-intl';
import {Button,Card,Field,inputCls} from '@/components/ui';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {ReviewBeforeSavingDialog} from '@/app/admin/rewards/review-before-saving';
import {previewOffcycleYearAction,saveOffcycleYearAction,type OffcycleReview} from '@/app/rewards/offcycle/settings/actions';
import type {RewardOffcycleSection} from '@/packs/rewards/offcycle-section';
import {deskMoney} from '@/app/rewards/[unitId]/desk/salary-increase-table';

const label='text-[12.5px] text-muted-foreground';
const heading='mb-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground';

export function OffcycleSection({value}:{value:RewardOffcycleSection}){
 const t=useTranslations('rewardEligibility.offcycle'),locale=useLocale(),router=useRouter(),tag=locale==='en'?'en-GB':locale;
 const day=(iso:string)=>new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso.slice(0,10)}T00:00:00Z`));
 const stamp=(at:string)=>new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(at));
 const money=(cents:number)=>deskMoney(cents,locale);
 const opened=value.opened,revision=opened?.revision??0;
 const [from,setFrom]=useState(opened?.midyearFrom??''),[to,setTo]=useState(opened?.midyearTo??'');
 const [review,setReview]=useState<OffcycleReview|null>(null),[error,setError]=useState(''),[pending,startTransition]=useTransition();
 const input={cycleId:value.cycleId,expectedRevision:revision,midyearFrom:from||null,midyearTo:to||null};
 const windowEditable=value.canEdit&&(!!opened||value.canOpen);
 const windowChanged=(opened?.midyearFrom??'')!==from||(opened?.midyearTo??'')!==to;
 const preview=()=>startTransition(async()=>{setError('');const result=await previewOffcycleYearAction(input);if(result.review)setReview(result.review);else setError(result.error);});
 const confirm=(reason:string,digest:string)=>startTransition(async()=>{
  const result=await saveOffcycleYearAction(input,reason,digest);
  if(result.ok){setReview(null);redrawPageKeepingFrame(router);}else{setError(result.error);if(result.review)setReview(result.review);}
 });
 const {total,posted,inProgress}=value.readiness;
 const balances=(caption:string)=><table className="w-full text-sm" data-testid="offcycle-balances">
  <caption className="sr-only">{caption}</caption>
  <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th scope="col" className="px-3 py-2 font-medium">{t('company')}</th><th scope="col" className="px-3 py-2 text-right font-medium">{t('startingBalance')}</th></tr></thead>
  <tbody className="divide-y divide-border">
   {value.balances.map(b=><tr key={b.companyId}><th scope="row" className="px-3 py-2 text-left font-normal">{b.company}</th><td className="px-3 py-2 text-right tabular-nums">{money(b.startCents)}</td></tr>)}
  </tbody>
  <tfoot><tr className="border-t border-border font-semibold"><th scope="row" className="px-3 py-2 text-left">{t('total')}</th><td className="px-3 py-2 text-right tabular-nums" data-testid="offcycle-balance-total">{money(value.totalCents)}</td></tr></tfoot>
 </table>;
 return<section id="offcycle" aria-labelledby="offcycle-title" className="scroll-mt-20 space-y-3.5" data-testid="offcycle-section">
  <Card className="space-y-4 px-4 py-4">
   <h2 id="offcycle-title" className={heading}>{t('title')}</h2>
   <div className="space-y-1" role="status">
    <div className={label}>{t('status')}</div>
    <p className="text-sm font-semibold" data-testid="offcycle-readiness">{total===0?t('noReviews',{year:value.year}):inProgress?t('readiness',{year:value.year,posted,total,open:inProgress}):t('readinessDone',{year:value.year,posted,total})}</p>
    <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="offcycle-open-state">{t('budgetYear',{year:value.budgetYear})}
     {opened?<span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">{t('openSince',{date:stamp(opened.openedAt)})}</span>
      :<span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-100">{t('notOpen')}</span>}</p>
   </div>
   <div className="grid gap-4 md:grid-cols-3">
    <div className="space-y-2">
     <div className={label}>{t('window')}</div>
     {windowEditable?<div className="flex flex-wrap items-end gap-2">
      <Field label={t('windowFrom')}><input type="date" value={from} onChange={e=>setFrom(e.target.value)} className={inputCls}/></Field>
      <Field label={t('windowTo')}><input type="date" value={to} onChange={e=>setTo(e.target.value)} className={inputCls}/></Field>
     </div>:<p className="font-mono text-[13px]" data-testid="offcycle-window">{opened?.midyearFrom&&opened.midyearTo?t('range',{from:day(opened.midyearFrom),to:day(opened.midyearTo)}):t('noWindow')}</p>}
     {windowEditable&&opened&&<Button type="button" variant="outline" onClick={preview} disabled={pending||!windowChanged}>{t('saveWindow')}</Button>}
     {windowEditable&&!opened&&<p className={label}>{t('windowWithOpen')}</p>}
    </div>
    <div className="space-y-1">
     <div className={label}>{t('blocked')}</div>
     <p className="rounded-md bg-muted px-3 py-2 text-sm" data-testid="offcycle-blocked">{t('range',{from:day(value.blocked.from),to:day(value.blocked.to)})}</p>
     <p className={label}>{t('blockedHelp')}</p>
    </div>
    <div className="space-y-1">
     <div className={label}>{t('ecThreshold')}</div>
     <p className="rounded-md bg-muted px-3 py-2 text-sm" data-testid="offcycle-ec">{t('grade',{grade:value.ecGrade})}</p>
     <Link href={`/admin/rewards/organisation?cycle=${value.cycleId}#org-grades`} className="text-[12.5px] text-primary hover:underline">{t('ecLink')} ›</Link>
    </div>
   </div>
   {error&&!review&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </Card>
  <Card className="space-y-3 px-4 py-4">
   <h3 className="font-semibold">{t('balancesTitle')}</h3>
   <p className={label}>{t('balancesHelp',{year:value.budgetYear})}</p>
   {value.balances.length?<div className="overflow-x-auto rounded-md border border-border">{balances(t('balancesTitle'))}</div>:<p className="text-sm text-muted-foreground">{t('noBalances')}</p>}
   {!opened&&value.canEdit&&<div className="flex flex-wrap items-center gap-3">
    <Button type="button" onClick={preview} disabled={pending||!value.canOpen} aria-describedby={value.canOpen?undefined:'offcycle-open-why'}>{t('openYear')}</Button>
    {!value.canOpen&&<p id="offcycle-open-why" className={label}>{total===0?t('openWhyNone'):t('openWhy',{total,open:inProgress})}</p>}
   </div>}
   {value.earlier&&<p className="rounded-lg bg-muted px-3.5 py-2.5 text-[12.5px] text-muted-foreground">{t('earlier')}</p>}
   {!value.earlier&&!value.canEdit&&<p className="rounded-lg bg-muted px-3.5 py-2.5 text-[12.5px] text-muted-foreground">{t('viewOnly')}</p>}
  </Card>
  <ReviewBeforeSavingDialog open={!!review} summary={review?.summary??null} digest={review?.digest??null} error={review?error:undefined} pending={pending}
   submitLabel={t(opened?'saveWindow':'openYear')} onClose={()=>setReview(null)} onConfirm={confirm}
   intro={opened?undefined:t('confirmIntro',{year:value.budgetYear})}
   details={opened?undefined:<div className="space-y-2"><h3 className="font-medium">{t('confirmBalances')}</h3>
    {value.balances.length?<div className="max-h-64 overflow-auto rounded-md border border-border">{balances(t('confirmBalances'))}</div>:<p className="text-sm text-muted-foreground">{t('noBalances')}</p>}
    <p className="text-xs text-muted-foreground">{t('confirmAudit')}</p></div>}/>
 </section>;
}
