import { ActionButton } from '@/components/ui/action-button';
import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {Card,btnGhost,btnPrimary} from '@/components/ui';
import type {SessionContext} from '@/db/client';
import {withTenant} from '@/db/client';
import {aiCentreControlState} from '@/core/ai-centre-control';
import {aiCentreFunctions,aiCentreReadControls,aiCentreJobTypes} from '@/core/ai-centre-inventory';
import {readMandateKeysTx} from '@/core/mandates/mandates';
import {delegableJobType} from '@/core/mandates/job-types';
import type {AiSettingsPart} from './sections';
import {setAiCentreFunctionAction,setAiCentreJobAction,setAiCentreStopAction} from './centre-control-actions';

/** The three controls of the whole AI Centre, for a group administrator, each with its own display read (shared with the
 * server-owner timing course; no action authority): Stop all AI at the top of AI settings, recurring work under What is
 * on, and every function in the full list. A failed read says so and offers no switch. */
export const aiCentreStopRead=(session:SessionContext)=>aiCentreControlState(session).catch(()=>null);
export const aiCentreFunctionRead=(session:SessionContext)=>aiCentreReadControls(session).catch(()=>null);
export const aiCentreJobRead=(session:SessionContext)=>withTenant(session,async tx=>Promise.all(aiCentreJobTypes().map(async id=>{
 const jobType=delegableJobType(id),keys=await readMandateKeysTx(tx,session.tenantId,jobType);
 return{jobType,enabled:keys.enablement?.enabled===true,maxValidityDays:keys.enablement?.maxValidityDays??90,maxRunsPerDay:keys.enablement?.maxRunsPerDay??1};
}))).catch(()=>null);
const label=(name:string)=>name.replaceAll('_',' ').replaceAll('.',' ');

/** One line and one button: is AI allowed to run, and stop it. Without an AI provider it says only that nothing is stopped. */
export async function AiStopControl({session,part,ready}:{session:SessionContext;part:AiSettingsPart;ready:boolean}){
 const [t,ts,state]=await Promise.all([getTranslations('aiCentre.controls'),getTranslations('aiCentre.settings.stop'),aiCentreStopRead(session)]);
 return <Card id="ai-centre-stop" className="scroll-mt-24 px-4 py-3">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <p role="status" className="text-sm font-medium" data-ai-centre-state={state?state.stopped?'stopped':'running':'unknown'}>{state?ts(state.stopped?'stopped':ready?'running':'notStopped'):t('unknown')}</p>
   {state&&<form action={setAiCentreStopAction}>
    <input type="hidden" name="show" value={part}/><input type="hidden" name="generation" value={state.generation}/><input type="hidden" name="stopped" value={String(!state.stopped)}/>
    <ActionButton actionKind="saving" type="submit" className={state.stopped?btnPrimary:btnGhost}>{ts(state.stopped?'resume':'stop')}</ActionButton>
   </form>}
  </div>
  {state!==null&&state.pending>0&&<p className="mt-1 text-xs text-muted-foreground">{t('pending',{count:state.pending})}</p>}
  <details className="text-xs text-muted-foreground"><summary className="w-fit cursor-pointer pointer-coarse:min-h-11 pointer-coarse:py-3">{ts('what')}</summary>
   <p className="mt-1 max-w-prose">{t('stopHelp')} {t('resumeHelp')}</p></details>
 </Card>;
}

/** Recurring work a person may hand over (core/mandates/job-types.ts), each on or off. */
export async function AiRecurringWork({session}:{session:SessionContext}){
 const [t,jobs]=await Promise.all([getTranslations('aiCentre.controls'),aiCentreJobRead(session)]);
 if(jobs===null)return <p role="status" className="text-sm">{t('unknown')}</p>;
 return <div>
  <p className="text-xs text-muted-foreground">{t('jobsHelp')}</p>
  <ul className="divide-y divide-border">{jobs.map(job=><li key={job.jobType} className="flex flex-wrap items-center justify-between gap-3 py-2">
   <span className="text-sm">{label(job.jobType)}</span><form action={setAiCentreJobAction}>
    <input type="hidden" name="jobType" value={job.jobType}/><input type="hidden" name="enabled" value={String(!job.enabled)}/>
    <input type="hidden" name="maxValidityDays" value={job.maxValidityDays}/><input type="hidden" name="maxRunsPerDay" value={job.maxRunsPerDay}/>
    <ActionButton actionKind="saving" className={btnGhost} type="submit" aria-label={`${t(job.enabled?'disable':'enable')} · ${label(job.jobType)}`}>{t(job.enabled?'disable':'enable')}</ActionButton>
   </form>
  </li>)}</ul>
 </div>;
}

/** Every function of the AI Centre with the control that governs it. */
export async function AiCentreFunctions({session}:{session:SessionContext}){
 const [t,features,workers,controls]=await Promise.all([getTranslations('aiCentre.controls'),getTranslations('aiManagement'),getTranslations('aiCentre.registry'),aiCentreFunctionRead(session)]);
 const functions=aiCentreFunctions();
 const functionName=(row:(typeof functions)[number])=>row.key.startsWith('feature:')&&features.has('features.'+row.name)?features('features.'+row.name):row.key.startsWith('worker:')&&workers.has('workers.'+row.key.slice(7))?workers('workers.'+row.key.slice(7)):label(row.name);
 return <div className="px-4 pb-3">
  <ul className="divide-y divide-border">{functions.map(row=><li key={row.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
     <span className="min-w-0 text-sm">{functionName(row)}</span>
     {row.control==='read'?controls===null||controls.get(row.key)===undefined?<span role="status" className="text-sm text-muted-foreground">{t('unknown')}</span>:<form action={setAiCentreFunctionAction} className="flex items-center gap-3">
      <span className="text-sm text-muted-foreground">{t(controls.get(row.key)===false?'off':'on')}</span>
      <input type="hidden" name="function" value={row.key}/><input type="hidden" name="enabled" value={String(controls.get(row.key)===false)}/>
      <ActionButton actionKind="saving" type="submit" className={btnGhost} aria-label={`${t(controls.get(row.key)===false?'enable':'disable')} · ${functionName(row)}`}>{t(controls.get(row.key)===false?'enable':'disable')}</ActionButton>
     </form>:row.control==='existing'?<Link href={row.href} className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">{t('configure')}</Link>:<span className="text-sm text-muted-foreground">{t(row.control==='platform'?'platform':'required')}</span>}
    </li>)}</ul>
  <p className="text-xs text-muted-foreground">{t('parentHelp')}</p>
 </div>;
}
