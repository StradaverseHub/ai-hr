'use client';

import {useEffect,useId,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {Button} from '@/components/ui/button';
import {inputCls} from '@/components/ui';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {agentHelperRunFormAction,grantAgentHelperAction,startAgentHelperRunAction,stopAgentHelperAction,type HelperGrantResult,
 type HelperRunFormResult,type HelperRunResult} from '@/app/assistant/helpers/actions';
import type {AgentHelpersPageData,HelperCompany,HelperView} from './reads';
import {RUN_DURATIONS,isOpenRun} from './run-words';
import {CancelRunButton,useRunWords} from './run-status';

const TARGET='pointer-coarse:min-h-11';
const CARD='space-y-3 rounded-2xl border border-border bg-card p-5';
const NOTE='m-0 rounded-lg border border-border bg-muted/50 p-3 text-sm';

/** AI-native S7: the AI helpers page (ADR 2026-12-14, S7 addendum section 5). The person's own helpers, the form that
 * turns on (or changes, or renews) the Leave helper, Run now, and their runs. Everything shown comes from the page's
 * reads; every press goes to a server action that checks the caller and lets the owner's service decide. When AI
 * helpers are not turned on for the group, AI is stopped, or the person may not use AI Centre, the page says so plainly
 * and offers neither the form nor Run now; an existing helper can still be stopped. */
export function AgentHelpersScreen({data}:{data:AgentHelpersPageData}){
 const {t}=useRunWords();
 const [renewing,setRenewing]=useState(false);
 const offer=data.grant!==null;
 const notice=!data.mayUse?t('notice.notAllowed'):!data.enabled?t('notice.off'):data.aiStopped===true?t('notice.stopped')
  :data.aiStopped===null?t('notice.unknown'):null;
 const helper=data.helpers[0]??null;
 return <div className="space-y-5" data-agent-helpers>
  {notice&&<p role="status" data-agent-helpers-notice className={NOTE}>{notice}</p>}
  <section className={CARD} aria-labelledby="agent-helpers-leave">
   <h2 id="agent-helpers-leave" className="m-0 text-base font-semibold">{t('leaveName')}</h2>
   <p className="m-0 text-sm">{t('leaveAbout')}</p>
   <p className="m-0 text-sm text-muted-foreground" data-agent-helpers-confirm-note>{t('confirmNote')}</p>
  </section>
  <section className={CARD} aria-labelledby="agent-helpers-list">
   <h2 id="agent-helpers-list" className="m-0 text-base font-semibold">{t('helpers.title')}</h2>
   {data.helpers.length===0?<p className="m-0 text-sm text-muted-foreground">{t('helpers.none')}</p>
    :<ul className="m-0 flex list-none flex-col gap-3 p-0">
     {data.helpers.map(item=><HelperRow key={item.mandateId} helper={item} offerRun={offer} onRenew={offer?()=>setRenewing(value=>!value):null} renewing={renewing}/>)}
    </ul>}
  </section>
  {offer&&data.grant&&(!helper||renewing)&&<GrantForm data={data} grant={data.grant} helper={helper} onDone={()=>setRenewing(false)}/>}
  <RunsList data={data}/>
 </div>;
}

function HelperRow({helper,offerRun,onRenew,renewing}:{helper:HelperView;offerRun:boolean;onRenew:(()=>void)|null;renewing:boolean}){
 const {t,when}=useRunWords();
 const router=useRouter();
 const [running,setRunning]=useState(false);
 const [stopping,setStopping]=useState<'ask'|'busy'|null>(null);
 const [stopAnswer,setStopAnswer]=useState<string|null>(null);
 async function stop(){
  setStopping('busy');setStopAnswer(null);
  try{
   const result=await stopAgentHelperAction(helper.mandateId);
   if(result.kind==='stopped'){setStopAnswer(t('helpers.stopped'));redrawPageKeepingFrame(router);}
   else setStopAnswer(t(`helpers.stopRefused.${result.reason}`));
  }catch{setStopAnswer(t('helpers.stopError'));}
  finally{setStopping(null);}
 }
 return <li data-agent-helper={helper.mandateId} className="space-y-2 rounded-lg border border-border p-4">
  <p className="m-0 font-medium">{t('leaveName')}</p>
  <dl className="m-0 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
   <dt className="text-muted-foreground">{t('helpers.companies')}</dt><dd className="m-0">{helper.companies.map(company=>company.name).join(', ')}</dd>
   <dt className="text-muted-foreground">{t('helpers.allowed')}</dt><dd className="m-0">{t('helpers.validUntil',{date:when(helper.validUntil)})}</dd>
   <dt className="text-muted-foreground">{t('helpers.limitsLabel')}</dt>
   <dd className="m-0">{t('helpers.limits',{runs:helper.limits.runsPerDay,changes:helper.limits.changesPerDay,steps:helper.limits.stepsPerRun})}</dd>
   <dt className="text-muted-foreground">{t('helpers.notifyLabel')}</dt><dd className="m-0">{helper.notify==='daily_summary'?t('helpers.notifyDaily'):t('helpers.notifyEach')}</dd>
   <dt className="text-muted-foreground">{t('helpers.spendingLabel')}</dt>
   <dd className="m-0">{helper.spending.length?helper.spending.map(row=>t('helpers.spendingLimit',{company:row.company,amount:row.usd})).join(' '):t('helpers.spendingNone')}</dd>
  </dl>
  <div className="flex flex-wrap items-center gap-2">
   {offerRun&&<Button type="button" size="sm" onClick={()=>setRunning(value=>!value)} aria-expanded={running} className={TARGET}>{t('helpers.runNow')}</Button>}
   {onRenew&&<Button type="button" size="sm" variant="outline" onClick={onRenew} aria-expanded={renewing} className={TARGET}>{t('helpers.renew')}</Button>}
   {stopping===null&&<Button type="button" size="sm" variant="ghost" onClick={()=>setStopping('ask')} className={`text-muted-foreground ${TARGET}`}>{t('helpers.stop')}</Button>}
  </div>
  {stopping!==null&&<div role="group" aria-label={t('helpers.stop')} className="space-y-2 rounded-lg bg-muted/40 p-3">
   <p className="m-0 text-sm">{t('helpers.stopNote')}</p>
   <div className="flex flex-wrap gap-2">
    <Button type="button" size="sm" variant="destructive" onClick={stop} disabled={stopping==='busy'} aria-busy={stopping==='busy'} className={TARGET}>{t('helpers.stopConfirm')}</Button>
    <Button type="button" size="sm" variant="outline" onClick={()=>setStopping(null)} disabled={stopping==='busy'} className={TARGET}>{t('helpers.keep')}</Button>
   </div>
  </div>}
  {stopAnswer&&<p role="status" data-agent-helper-stop className="m-0 text-sm">{stopAnswer}</p>}
  {running&&<RunNowForm helper={helper} onClose={()=>setRunning(false)}/>}
 </li>;
}

function GrantForm({data,grant,helper,onDone}:{data:AgentHelpersPageData;grant:NonNullable<AgentHelpersPageData['grant']>;helper:HelperView|null;onDone:()=>void}){
 const {t,day}=useRunWords();
 const router=useRouter();
 const id=useId();
 const caps=data.caps;
 const offered=new Set(grant.companies.map(company=>company.companyId));
 const [companies,setCompanies]=useState<readonly string[]>(()=>{
  const kept=(helper?.companies??[]).map(company=>company.companyId).filter(companyId=>offered.has(companyId));
  return kept.length?kept:grant.companies.length===1?[grant.companies[0].companyId]:[];
 });
 const clamp=(value:number|undefined,max:number,fallback:number)=>Math.min(max,Math.max(1,value??fallback));
 const [validUntil,setValidUntil]=useState(data.defaultDay);
 const [runsPerDay,setRunsPerDay]=useState(String(clamp(helper?.limits.runsPerDay,caps.maxRunsPerDay,caps.maxRunsPerDay)));
 const [changesPerDay,setChangesPerDay]=useState(String(clamp(helper?.limits.changesPerDay,caps.maxChangesPerDay,caps.maxChangesPerDay)));
 const [stepsPerRun,setStepsPerRun]=useState(String(clamp(helper?.limits.stepsPerRun,caps.maxStepsPerRun,caps.maxStepsPerRun)));
 const [notify,setNotify]=useState<'each_action'|'daily_summary'>(helper?.notify??'each_action');
 const [busy,setBusy]=useState(false);
 const [answer,setAnswer]=useState<HelperGrantResult|{kind:'error'}|null>(null);
 if(!grant.agentReady)return <section className={CARD} aria-labelledby={`${id}-title`}>
  <h2 id={`${id}-title`} className="m-0 text-base font-semibold">{t('grant.title')}</h2>
  <p role="status" className="m-0 text-sm">{t('grant.noAgent')}</p>
 </section>;
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy||!companies.length)return;
  setBusy(true);setAnswer(null);
  try{
   const result=await grantAgentHelperAction({companyIds:companies,validUntil,runsPerDay:Number(runsPerDay),changesPerDay:Number(changesPerDay),
    stepsPerRun:Number(stepsPerRun),notify});
   setAnswer(result);
   if(result.kind==='granted'){onDone();redrawPageKeepingFrame(router);}
  }catch{setAnswer({kind:'error'});}
  finally{setBusy(false);}
 }
 const number=(key:string,label:string,value:string,set:(value:string)=>void,max:number)=><div className="space-y-1">
  <label htmlFor={`${id}-${key}`} className="text-sm font-medium">{label}</label>
  <input id={`${id}-${key}`} name={key} type="number" required min={1} max={max} step={1} value={value} onChange={event=>set(event.target.value)}
   className={inputCls} aria-describedby={`${id}-${key}-help`}/>
  <p id={`${id}-${key}-help`} className="m-0 text-xs text-muted-foreground">{t('grant.capHelp',{max})}</p>
 </div>;
 return <section className={CARD} aria-labelledby={`${id}-title`} data-agent-helper-grant>
  <h2 id={`${id}-title`} className="m-0 text-base font-semibold">{helper?t('grant.renewTitle'):t('grant.title')}</h2>
  <p className="m-0 text-sm text-muted-foreground">{t('confirmNote')}</p>
  {helper&&<p className="m-0 text-sm text-muted-foreground">{t('grant.replaces')}</p>}
  {grant.companies.length===0?<p role="status" className="m-0 text-sm">{t('grant.noCompanies')}</p>:
  <form onSubmit={submit} className="space-y-4">
   <fieldset className="space-y-2" disabled={busy}>
    <legend className="text-sm font-medium">{t('grant.companies')}</legend>
    {grant.companies.map((company:HelperCompany)=><label key={company.companyId} className={`flex items-center gap-2 text-sm ${TARGET}`}>
     <input type="checkbox" name="companyIds" value={company.companyId} checked={companies.includes(company.companyId)} className="size-4"
      onChange={event=>setCompanies(current=>event.target.checked?[...current,company.companyId]:current.filter(value=>value!==company.companyId))}/>
     {company.name}
    </label>)}
   </fieldset>
   <fieldset className="grid gap-4 sm:grid-cols-2" disabled={busy}>
    <div className="space-y-1">
     <label htmlFor={`${id}-validUntil`} className="text-sm font-medium">{t('grant.validUntil')}</label>
     <input id={`${id}-validUntil`} name="validUntil" type="date" required min={data.today} max={data.maxDay} value={validUntil}
      onChange={event=>setValidUntil(event.target.value)} className={inputCls} aria-describedby={`${id}-validUntil-help`}/>
     <p id={`${id}-validUntil-help`} className="m-0 text-xs text-muted-foreground">{t('grant.validHelp',{days:caps.maxValidityDays,date:day(data.maxDay)})}</p>
    </div>
    {number('runsPerDay',t('grant.runsPerDay'),runsPerDay,setRunsPerDay,caps.maxRunsPerDay)}
    {number('changesPerDay',t('grant.changesPerDay'),changesPerDay,setChangesPerDay,caps.maxChangesPerDay)}
    {number('stepsPerRun',t('grant.stepsPerRun'),stepsPerRun,setStepsPerRun,caps.maxStepsPerRun)}
   </fieldset>
   <fieldset className="space-y-2" disabled={busy}>
    <legend className="text-sm font-medium">{t('grant.notify')}</legend>
    {(['each_action','daily_summary'] as const).map(value=><label key={value} className={`flex items-center gap-2 text-sm ${TARGET}`}>
     <input type="radio" name="notify" value={value} checked={notify===value} onChange={()=>setNotify(value)} className="size-4"/>
     {value==='each_action'?t('grant.notifyEach'):t('grant.notifyDaily')}
    </label>)}
   </fieldset>
   <Button type="submit" disabled={busy||!companies.length} aria-busy={busy} guardNavigation className={TARGET}>
    {busy?t('grant.saving'):helper?t('grant.submitRenew'):t('grant.submit')}
   </Button>
  </form>}
  {answer&&<p role={answer.kind==='granted'?'status':'alert'} data-agent-helper-grant-answer className="m-0 text-sm">
   {answer.kind==='granted'?t('grant.saved'):answer.kind==='error'?t('grant.refused.unavailable'):t(`grant.refused.${answer.reason}`)}
  </p>}
 </section>;
}

type RunForm=Extract<HelperRunFormResult,{kind:'form'}>;
/** Run now: a small form for one company of the helper, drawn with a fresh operation key from the server, so a double
 * submit starts one run. Apply needs a leave type and the dates; cancel needs one of the person's own pending requests. */
function RunNowForm({helper,onClose}:{helper:HelperView;onClose:()=>void}){
 const {t,day}=useRunWords();
 const router=useRouter();
 const id=useId();
 const [companyId,setCompanyId]=useState(helper.companies[0]?.companyId??'');
 const [form,setForm]=useState<RunForm|null>(null);
 const [loadAnswer,setLoadAnswer]=useState<string|null>(null);
 const [intent,setIntent]=useState<'apply'|'cancel'>('apply');
 const [leaveTypeId,setLeaveTypeId]=useState('');
 const [startDate,setStartDate]=useState('');
 const [endDate,setEndDate]=useState('');
 const [durationType,setDurationType]=useState<string>('full_day');
 const [leaveRequestId,setLeaveRequestId]=useState('');
 const [busy,setBusy]=useState(false);
 const [answer,setAnswer]=useState<HelperRunResult|{kind:'error'}|null>(null);

 // The form is drawn for one company at a time: choosing another draws it again, with its own fresh operation key.
 useEffect(()=>{
  if(!companyId)return;
  let current=true;
  setForm(null);setLoadAnswer(null);setAnswer(null);
  agentHelperRunFormAction({helperId:helper.mandateId,companyId}).then(result=>{
   if(!current)return;
   if(result.kind==='form'){
    setForm(result);
    setLeaveTypeId(result.leaveTypes[0]?.leaveTypeId??'');
    setLeaveRequestId(result.pendingRequests[0]?.leaveRequestId??'');
   }else setLoadAnswer(`run.refused.${result.reason}`);
  },()=>{if(current)setLoadAnswer('run.refused.unavailable');});
  return()=>{current=false;};
 },[companyId,helper.mandateId]);

 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy||!form)return;
  setBusy(true);setAnswer(null);
  try{
   const result=await startAgentHelperRunAction(intent==='cancel'
    ?{helperId:helper.mandateId,companyId,operationKey:form.operationKey,intent:'cancel',leaveRequestId}
    :{helperId:helper.mandateId,companyId,operationKey:form.operationKey,intent:'apply',leaveTypeId,startDate,endDate:endDate||startDate,durationType});
   setAnswer(result);
   if(result.kind==='started')redrawPageKeepingFrame(router);
  }catch{setAnswer({kind:'error'});}
  finally{setBusy(false);}
 }
 const started=answer?.kind==='started';
 return <div data-agent-helper-run-now className="space-y-3 rounded-lg bg-muted/40 p-3">
  <p className="m-0 text-sm font-medium">{t('run.title')}</p>
  {helper.companies.length>1&&<div className="space-y-1">
   <label htmlFor={`${id}-company`} className="text-sm">{t('run.company')}</label>
   <select id={`${id}-company`} value={companyId} onChange={event=>setCompanyId(event.target.value)} className={inputCls} disabled={busy||started}>
    {helper.companies.map(company=><option key={company.companyId} value={company.companyId}>{company.name}</option>)}
   </select>
  </div>}
  {loadAnswer?<p role="alert" className="m-0 text-sm text-destructive">{t(loadAnswer)}</p>
   :!form?<p role="status" className="m-0 text-sm text-muted-foreground">{t('run.loading')}</p>
   :started?null:
   <form onSubmit={submit} className="space-y-3" data-operation-key={form.operationKey}>
    <fieldset className="space-y-2" disabled={busy}>
     <legend className="text-sm">{t('run.intent')}</legend>
     {(['apply','cancel'] as const).map(value=><label key={value} className={`flex items-center gap-2 text-sm ${TARGET}`}>
      <input type="radio" name="intent" value={value} checked={intent===value} onChange={()=>setIntent(value)} className="size-4"/>
      {value==='apply'?t('run.apply'):t('run.cancel')}
     </label>)}
    </fieldset>
    {intent==='apply'?(form.leaveTypes.length===0?<p role="status" className="m-0 text-sm">{t('run.noTypes')}</p>:
     <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy}>
      <div className="space-y-1 sm:col-span-2">
       <label htmlFor={`${id}-type`} className="text-sm">{t('run.leaveType')}</label>
       <select id={`${id}-type`} required value={leaveTypeId} onChange={event=>setLeaveTypeId(event.target.value)} className={inputCls}>
        {form.leaveTypes.map(type=><option key={type.leaveTypeId} value={type.leaveTypeId}>{t('run.leaveTypeOption',{name:type.name,days:type.canApplyFor})}</option>)}
       </select>
      </div>
      <div className="space-y-1">
       <label htmlFor={`${id}-start`} className="text-sm">{t('run.startDate')}</label>
       <input id={`${id}-start`} type="date" required value={startDate} onChange={event=>setStartDate(event.target.value)} className={inputCls}/>
      </div>
      <div className="space-y-1">
       <label htmlFor={`${id}-end`} className="text-sm">{t('run.endDate')}</label>
       <input id={`${id}-end`} type="date" min={startDate||undefined} value={endDate} onChange={event=>setEndDate(event.target.value)} className={inputCls}/>
      </div>
      <div className="space-y-1 sm:col-span-2">
       <label htmlFor={`${id}-duration`} className="text-sm">{t('run.duration')}</label>
       <select id={`${id}-duration`} value={durationType} onChange={event=>setDurationType(event.target.value)} className={inputCls}>
        {RUN_DURATIONS.map(value=><option key={value} value={value}>{t(`durations.${value}`)}</option>)}
       </select>
      </div>
     </fieldset>)
    :(form.pendingRequests.length===0?<p role="status" className="m-0 text-sm">{t('run.noRequests')}</p>:
     <div className="space-y-1">
      <label htmlFor={`${id}-request`} className="text-sm">{t('run.request')}</label>
      <select id={`${id}-request`} required value={leaveRequestId} onChange={event=>setLeaveRequestId(event.target.value)} className={inputCls} disabled={busy}>
       {form.pendingRequests.map(request=><option key={request.leaveRequestId} value={request.leaveRequestId}>
        {t('run.requestOption',{type:request.leaveTypeName,start:day(request.startDate),end:day(request.endDate)})}</option>)}
      </select>
     </div>)}
    <div className="flex flex-wrap gap-2">
     <Button type="submit" size="sm" guardNavigation aria-busy={busy}
      disabled={busy||(intent==='apply'?!leaveTypeId||!startDate:!leaveRequestId)} className={TARGET}>{busy?t('run.starting'):t('run.start')}</Button>
     <Button type="button" size="sm" variant="ghost" onClick={onClose} disabled={busy} className={TARGET}>{t('run.close')}</Button>
    </div>
   </form>}
  {answer&&<p role={answer.kind==='started'?'status':'alert'} data-agent-helper-run-answer className="m-0 text-sm">
   {answer.kind==='started'?(answer.existing?t('run.existing'):t('run.started')):answer.kind==='error'?t('run.refused.unavailable')
    :t(`run.refused.${answer.reason}`)}
  </p>}
 </div>;
}

function RunsList({data}:{data:AgentHelpersPageData}){
 const {t,when,status}=useRunWords();
 return <section className={CARD} aria-labelledby="agent-helpers-runs" data-agent-helper-runs>
  <h2 id="agent-helpers-runs" className="m-0 text-base font-semibold">{t('runs.title')}</h2>
  {data.runs.length===0?<p className="m-0 text-sm text-muted-foreground">{t('runs.none')}</p>:
   <ul className="m-0 flex list-none flex-col gap-2 p-0">
    {data.runs.map(run=>{
     const line=status(run);
     return <li key={run.runId} data-agent-run={run.runId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
      <div className="min-w-0 space-y-0.5">
       <p className="m-0 text-sm">{line}</p>
       <p className="m-0 text-xs text-muted-foreground">{[t('runs.started',{when:when(run.createdAt)}),run.companyName].filter(Boolean).join(' · ')}</p>
      </div>
      {isOpenRun(run.state)&&(run.cancelRequested?<span className="text-sm text-muted-foreground">{t('runs.cancelRequested')}</span>
       :<CancelRunButton runId={run.runId} label={line}/>)}
     </li>;
    })}
   </ul>}
  <nav aria-label={t('runs.pages')} className="flex flex-wrap gap-3 text-sm">
   {data.paged&&<Link href="/assistant/helpers" className="font-medium underline underline-offset-4">{t('runs.newest')}</Link>}
   {data.next&&<Link href={`/assistant/helpers?${data.next}`} className="font-medium underline underline-offset-4">{t('runs.more')}</Link>}
  </nav>
 </section>;
}
