'use client';

import {useId,useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {Button} from '@/components/ui/button';
import {inputCls} from '@/components/ui';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {createLeaveAgentAction,retireLeaveAgentAction,setAgentSkillsAction,type AgentHelpersAdminResult} from '@/app/control-tower/agents/helper-actions';
import {useRunWords} from './run-status';
import type {RunView} from './run-words';

const TARGET='pointer-coarse:min-h-11';
const CARD='space-y-3 rounded-2xl border border-border bg-card p-5';

export type AgentSkillsView=Readonly<{enabled:boolean;maxValidityDays:number;maxRunsPerDay:number;maxStepsPerRun:number;maxChangesPerDay:number}>;
export type SkillBounds=Readonly<Record<'maxValidityDays'|'maxRunsPerDay'|'maxStepsPerRun'|'maxChangesPerDay',Readonly<{min:number;max:number}>>>;
export type LeaveAgentView=Readonly<{state:'none'|'active'|'retired'}>;

const answerText=(t:ReturnType<typeof useRunWords>['t'],answer:AgentHelpersAdminResult|{kind:'error'},saved:string)=>answer.kind==='saved'?saved
 :answer.kind==='error'?t('admin.refused.unavailable'):t(`admin.refused.${answer.reason}`);

/** AI-native S7: turning AI helpers on for the group (key 1) with their limits. A group administrator changes them;
 * anyone else sees them read-only. */
export function AgentSkillsCard({skills,bounds,mayChange}:{skills:AgentSkillsView;bounds:SkillBounds;mayChange:boolean}){
 const {t}=useRunWords();
 const router=useRouter();
 const id=useId();
 const [enabled,setEnabled]=useState(skills.enabled);
 const [values,setValues]=useState({maxValidityDays:String(skills.maxValidityDays),maxRunsPerDay:String(skills.maxRunsPerDay),
  maxStepsPerRun:String(skills.maxStepsPerRun),maxChangesPerDay:String(skills.maxChangesPerDay)});
 const [busy,setBusy]=useState(false);
 const [answer,setAnswer]=useState<AgentHelpersAdminResult|{kind:'error'}|null>(null);
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy)return;
  setBusy(true);setAnswer(null);
  try{
   const result=await setAgentSkillsAction({enabled,maxValidityDays:Number(values.maxValidityDays),maxRunsPerDay:Number(values.maxRunsPerDay),
    maxStepsPerRun:Number(values.maxStepsPerRun),maxChangesPerDay:Number(values.maxChangesPerDay)});
   setAnswer(result);
   if(result.kind==='saved')redrawPageKeepingFrame(router);
  }catch{setAnswer({kind:'error'});}
  finally{setBusy(false);}
 }
 const fields=(['maxValidityDays','maxRunsPerDay','maxStepsPerRun','maxChangesPerDay'] as const);
 return <section className={CARD} aria-labelledby={`${id}-title`} data-agent-skills>
  <h2 id={`${id}-title`} className="m-0 text-base font-semibold">{t('admin.skills.title')}</h2>
  <p className="m-0 text-sm text-muted-foreground">{t('admin.skills.help')}</p>
  <p role="status" className="m-0 text-sm font-medium" data-agent-skills-state>{skills.enabled?t('admin.skills.on'):t('admin.skills.off')}</p>
  {!mayChange?<>
   <p className="m-0 text-sm">{t('admin.skills.summary',{days:skills.maxValidityDays,runs:skills.maxRunsPerDay,steps:skills.maxStepsPerRun,changes:skills.maxChangesPerDay})}</p>
   <p className="m-0 text-sm text-muted-foreground">{t('admin.groupOnly')}</p>
  </>:
  <form onSubmit={submit} className="space-y-4">
   <label className={`flex items-center gap-2 text-sm ${TARGET}`}>
    <input type="checkbox" name="enabled" checked={enabled} onChange={event=>setEnabled(event.target.checked)} disabled={busy} className="size-4"/>
    {t('admin.skills.enabled')}
   </label>
   <fieldset className="grid gap-4 sm:grid-cols-2" disabled={busy}>
    {fields.map(key=><div key={key} className="space-y-1">
     <label htmlFor={`${id}-${key}`} className="text-sm font-medium">{t(`admin.skills.${key}`)}</label>
     <input id={`${id}-${key}`} name={key} type="number" required min={bounds[key].min} max={bounds[key].max} step={1} value={values[key]}
      onChange={event=>{const value=event.target.value;setValues(current=>({...current,[key]:value}));}} className={inputCls}
      aria-describedby={`${id}-${key}-help`}/>
     <p id={`${id}-${key}-help`} className="m-0 text-xs text-muted-foreground">{t('admin.skills.range',{min:bounds[key].min,max:bounds[key].max})}</p>
    </div>)}
   </fieldset>
   <Button type="submit" guardNavigation disabled={busy} aria-busy={busy} className={TARGET}>{busy?t('admin.saving'):t('admin.skills.save')}</Button>
  </form>}
  {answer&&<p role={answer.kind==='saved'?'status':'alert'} data-agent-skills-answer className="m-0 text-sm">{answerText(t,answer,t('admin.skills.saved'))}</p>}
 </section>;
}

/** AI-native S7: the Leave agent, set up or retired by a group administrator. */
export function LeaveAgentCard({agent,mayChange}:{agent:LeaveAgentView;mayChange:boolean}){
 const {t}=useRunWords();
 const router=useRouter();
 const id=useId();
 const [busy,setBusy]=useState(false);
 const [asking,setAsking]=useState(false);
 const [answer,setAnswer]=useState<AgentHelpersAdminResult|{kind:'error'}|null>(null);
 async function run(action:()=>Promise<AgentHelpersAdminResult>){
  if(busy)return;
  setBusy(true);setAnswer(null);
  try{
   const result=await action();
   setAnswer(result);
   if(result.kind==='saved'){setAsking(false);redrawPageKeepingFrame(router);}
  }catch{setAnswer({kind:'error'});}
  finally{setBusy(false);}
 }
 return <section className={CARD} aria-labelledby={`${id}-title`} data-leave-agent={agent.state}>
  <h2 id={`${id}-title`} className="m-0 text-base font-semibold">{t('leaveName')}</h2>
  <p className="m-0 text-sm text-muted-foreground">{t('leaveAbout')}</p>
  <p role="status" className="m-0 text-sm font-medium">{t(`admin.agents.${agent.state}`)}</p>
  {!mayChange?<p className="m-0 text-sm text-muted-foreground">{t('admin.groupOnly')}</p>
   :agent.state==='active'?(asking?<div role="group" aria-label={t('admin.agents.retire')} className="space-y-2 rounded-lg bg-muted/40 p-3">
     <p className="m-0 text-sm">{t('admin.agents.retireNote')}</p>
     <div className="flex flex-wrap gap-2">
      <Button type="button" variant="destructive" size="sm" onClick={()=>run(retireLeaveAgentAction)} disabled={busy} aria-busy={busy} className={TARGET}>{t('admin.agents.retireConfirm')}</Button>
      <Button type="button" variant="outline" size="sm" onClick={()=>setAsking(false)} disabled={busy} className={TARGET}>{t('admin.agents.keep')}</Button>
     </div>
    </div>:<Button type="button" variant="outline" size="sm" onClick={()=>setAsking(true)} className={TARGET}>{t('admin.agents.retire')}</Button>)
   :<Button type="button" size="sm" onClick={()=>run(createLeaveAgentAction)} disabled={busy} aria-busy={busy} className={TARGET}>{t('admin.agents.create')}</Button>}
  {answer&&<p role={answer.kind==='saved'?'status':'alert'} data-leave-agent-answer className="m-0 text-sm">{answerText(t,answer,t('admin.agents.saved'))}</p>}
 </section>;
}

/** AI-native S7: helper runs over the administrator's companies, newest first, in plain words. No action: a run is
 * stopped by the person or by stopping their helper. */
export function AdminRunsList({runs}:{runs:readonly RunView[]}){
 const {t,when,status}=useRunWords();
 if(!runs.length)return <p className="m-0 text-sm text-muted-foreground">{t('admin.runs.none')}</p>;
 return <ul className="m-0 flex list-none flex-col gap-2 p-0" data-agent-runs-admin>
  {runs.map(run=><li key={run.runId} data-agent-run={run.runId} className="space-y-0.5 rounded-lg border border-border p-3">
   <p className="m-0 text-sm">{status(run)}</p>
   <p className="m-0 text-xs text-muted-foreground">{[t('runs.started',{when:when(run.createdAt)}),run.companyName??t('admin.runs.otherCompany')].join(' · ')}</p>
  </li>)}
 </ul>;
}
