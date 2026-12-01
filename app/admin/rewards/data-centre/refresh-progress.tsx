'use client';
import {useEffect,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {bulkJobActive,bulkJobPercent,type BulkJobProgress} from '@/lib/bulk-job';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {cycleRefreshProgressAction} from './actions';

/** The running cycle refresh job: polls its own progress every four seconds and, once it ends, draws the page again below
 *  the app frame (redrawPageKeepingFrame, ADR 0181 rule 4), never the whole tree. */
export function RefreshProgress({initial}:{initial:BulkJobProgress}){
 const t=useTranslations('rewardDataCentre'),router=useRouter(),[progress,setProgress]=useState(initial);
 useEffect(()=>{
  if(!bulkJobActive(progress.state))return;let active=true;
  const timer=setInterval(async()=>{const r=await cycleRefreshProgressAction(initial.id).catch(()=>null);if(!active||!r?.ok)return;setProgress(r.progress);if(!bulkJobActive(r.progress.state))redrawPageKeepingFrame(router);},4000);
  return()=>{active=false;clearInterval(timer);};
 },[initial.id,progress.state,router]);
 return<div role="status" className="space-y-1 text-sm"><p>{t('refresh.running',{done:progress.stepsDone,total:progress.stepsTotal})}</p>
  <div className="h-2 w-full overflow-hidden rounded bg-muted"><div className="h-full bg-primary" style={{width:`${bulkJobPercent(progress)}%`}}/></div></div>;
}
