'use client';

import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {useLocale,useTranslations} from 'next-intl';
import {Button} from '@/components/ui/button';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {dateTimeFormatter} from '@/lib/date-time-formatter';
import {HR_LOCAL_TZ,formatCalendarDayLong} from '@/lib/hr-date';
import {cancelAgentRunAction} from '@/app/today-agent-run-actions';
import {runReasonKey,runStatusKey} from './run-words';

/** What a run was asked to do (Today's reader gives it; the runs lists do not). */
export type RunGoalView=Readonly<{intent:string|null;startDate:string|null;endDate:string|null;leaveTypeName:string|null}>;

/** The plain words for a run, shared by Today, the AI helpers page and AI Centre. Dates are calendar days through the HR
 * date owner; instants are Kuala Lumpur time. */
export function useRunWords(){
 const t=useTranslations('agentHelpers');
 const locale=useLocale();
 const day=(value:string)=>formatCalendarDayLong(value,locale);
 const when=(iso:string)=>{
  const at=new Date(iso);
  return Number.isFinite(at.getTime())?dateTimeFormatter(locale,{dateStyle:'medium',timeStyle:'short',timeZone:HR_LOCAL_TZ}).format(at):'';
 };
 const status=(run:Readonly<{state:string;reason:string|null;goal?:RunGoalView|null}>):string=>{
  const key=runStatusKey(run.state,run.reason);
  if(key==='working'){
   const goal=run.goal;
   if(goal?.intent==='cancel')return t('state.workingCancel');
   if(goal?.intent==='apply'&&goal.startDate){
    const end=goal.endDate??goal.startDate;
    return end===goal.startDate?t('state.workingApplyDay',{day:day(goal.startDate)}):t('state.workingApply',{start:day(goal.startDate),end:day(end)});
   }
   return t('state.working');
  }
  if(key==='stopped')return t('state.stopped',{reason:t(`reason.${runReasonKey(run.reason)}`)});
  return t(`state.${key}`);
 };
 return {t,day,when,status};
}

/** Cancel for one of the person's own open runs: the run stops, and a card it prepared is withdrawn with it. */
export function CancelRunButton({runId,label}:{runId:string;label:string}){
 const t=useTranslations('agentHelpers');
 const router=useRouter();
 const [busy,setBusy]=useState(false);
 const [refused,setRefused]=useState(false);
 async function cancel(){
  if(busy)return;
  setBusy(true);setRefused(false);
  try{
   const result=await cancelAgentRunAction(runId);
   if(result.kind==='cancelled')redrawPageKeepingFrame(router);
   else setRefused(true);
  }catch{setRefused(true);}
  finally{setBusy(false);}
 }
 return <span className="inline-flex flex-wrap items-center gap-2">
  <Button type="button" variant="outline" size="sm" onClick={cancel} disabled={busy} aria-busy={busy} className="pointer-coarse:min-h-11">
   {busy?t('runs.cancelling'):t('runs.cancel')}<span className="sr-only"> · {label}</span>
  </Button>
  {refused&&<span role="alert" className="text-sm text-destructive">{t('runs.cancelRefused')}</span>}
 </span>;
}
