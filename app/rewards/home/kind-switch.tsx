'use client';
import {useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {REWARD_DASHBOARD_KINDS,type RewardDashboardKind} from '@/packs/rewards/dashboard-model';
import {saveDashboardKindAction} from '../dashboard-actions';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';

/** v42 Year-end cycle / Off-cycle switch. The choice keeps the saved preference of the earlier switch (b945f0cc,
 * saveDashboardKindAction); the red dot shows an off-cycle request waiting at the viewer's step. */
export function RewardHomeKindSwitch({kind,offcycleWaiting}:{kind:RewardDashboardKind;offcycleWaiting:boolean}){
 const t=useTranslations('rewardHome'),router=useRouter();
 const [current,setCurrent]=useState(kind),[failed,setFailed]=useState(false),[pending,startTransition]=useTransition();
 const choose=(next:RewardDashboardKind)=>{
  if(next===current)return;
  setCurrent(next);setFailed(false);
  startTransition(async()=>{try{await saveDashboardKindAction(next);redrawPageKeepingFrame(router);}catch{setFailed(true);setCurrent(kind);}});
 };
 return <div className="space-y-2"><div role="group" aria-label={t('kindSwitch')} aria-busy={pending} className="inline-flex rounded-lg border border-border bg-card p-1 text-sm">
  {REWARD_DASHBOARD_KINDS.map(option=><button key={option} type="button" aria-pressed={current===option} onClick={()=>choose(option)}
   className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${current===option?'bg-primary text-primary-foreground':'text-muted-foreground hover:text-foreground'}`}>
   {t(`kinds.${option}`)}
   {option==='offcycle'&&offcycleWaiting&&<><span aria-hidden="true" className="size-1.5 rounded-full bg-red-600 dark:bg-red-400"/><span className="sr-only">{t('offcycleWaiting')}</span></>}
  </button>)}
 </div>{failed&&<p role="alert" className="text-sm text-destructive">{t('saveFailed')}</p>}</div>;
}
