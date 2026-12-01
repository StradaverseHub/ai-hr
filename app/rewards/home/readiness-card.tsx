import Link from 'next/link';
import {useTranslations} from 'next-intl';

export type RewardHomeReadiness={href:string;signedOff:number;total:number;liveIssues:number;open:number};

/** v42 Cycle readiness card on Group Rewards' Home: items signed off, live checks with issues (red), a progress bar
 * and Open ›. The figures come from the Cycle readiness owner (board 343ae9cf); nothing is drawn without them. */
export function RewardHomeReadinessCard({value}:{value:RewardHomeReadiness|null}){
 const t=useTranslations('rewardHome.readiness');
 if(!value)return null;
 const share=value.total>0?Math.max(0,Math.min(100,Math.round(value.signedOff*100/value.total))):0;
 return <section aria-labelledby="reward-home-readiness" className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-border bg-card px-5 py-4">
  <p className="min-w-0 flex-1 text-sm"><b id="reward-home-readiness" className="font-semibold">{t('title')}</b>
   <span className="text-muted-foreground"> · {t('signedOff',{done:value.signedOff,total:value.total})} · </span>
   {value.liveIssues>0?<span className="font-bold text-destructive">{t('issues',{count:value.liveIssues})}</span>:<span className="text-muted-foreground">{t('clear')}</span>}</p>
  <div role="progressbar" aria-label={t('progress')} aria-valuemin={0} aria-valuemax={value.total} aria-valuenow={value.signedOff}
   className="h-1.5 w-40 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:`${share}%`}}/></div>
  <Link href={value.href} className="text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t('open')}</Link>
 </section>;
}
