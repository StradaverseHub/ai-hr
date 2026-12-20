'use client';

import {useId,useState,type ReactNode} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {Button} from '@/components/ui/button';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {confirmAgentRunCardAction,discardAgentRunCardAction,openAgentRunCardAction,type AgentRunCardOpenResult,type AgentRunCardResult}
 from '@/app/today-agent-run-actions';
import {CancelRunButton,useRunWords,type RunGoalView} from '@/components/agent-helpers/run-status';
import {isOpenRun,runStatusKey} from '@/components/agent-helpers/run-words';

/** A run on Today: codes and the goal's own words, from core/agent-run/today.ts readTodayAgentRuns. */
export type TodayRunItem=Readonly<{runId:string;state:string;reason:string|null;goal:RunGoalView|null;waiting:boolean}>;

const TARGET='pointer-coarse:min-h-11';
const TEXT_MAX=2000;
const BOX='w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';

/** AI-native S7: "Your AI helpers" on the person's Today (ADR 2026-12-14, S7 addendum section 6).
 *
 * Open runs first, at most ten (the reader's bound), each in plain words. A run that waits for the person offers its card
 * on demand: nothing about the change is read until they open it. Confirm sends what they typed with the digest of the
 * card they saw; "Don't do it" declines it; Cancel stops an open run and withdraws a card it prepared. Each answer redraws
 * only the page below the frame. */
export function TodayAgentRuns({runs}:{runs:readonly TodayRunItem[]}){
 const {t,status}=useRunWords();
 const headingId=useId();
 if(!runs.length)return null;
 return <section aria-labelledby={headingId} data-today-agent-runs className="space-y-3 rounded-2xl border border-border bg-card p-5">
  <div className="flex flex-wrap items-baseline justify-between gap-2">
   <h2 id={headingId} className="m-0 text-base font-semibold">{t('today.title')}</h2>
   <Link href="/assistant/helpers" className="text-sm font-medium underline underline-offset-4">{t('today.manage')}</Link>
  </div>
  <p className="m-0 text-sm text-muted-foreground">{t('today.statement')}</p>
  <ul className="m-0 flex list-none flex-col gap-3 p-0">
   {runs.map(run=>{
    const line=status(run),key=runStatusKey(run.state,run.reason);
    return <li key={run.runId} data-agent-run={run.runId} data-agent-run-state={run.state} className="space-y-2 rounded-lg border border-border p-3">
     <p className="m-0 text-sm">{line}</p>
     <div className="flex flex-wrap items-center gap-2">
      {run.state==='awaiting_human'&&run.waiting&&<RunCard runId={run.runId} label={line}/>}
      {isOpenRun(run.state)&&<CancelRunButton runId={run.runId} label={line}/>}
      {(key==='done'||key==='uncertain')&&<Link href="/leave" className="text-sm font-medium underline underline-offset-4">{t('today.openMyLeave')}</Link>}
     </div>
    </li>;
   })}
  </ul>
 </section>;
}

type Opened=AgentRunCardOpenResult|{kind:'error'};

/** The card a run waits on, opened only when the person asks for it. */
function RunCard({runId,label}:{runId:string;label:string}){
 const {t,day,when}=useRunWords();
 const router=useRouter();
 const id=useId();
 const [open,setOpen]=useState(false);
 const [card,setCard]=useState<Opened|null>(null);
 const [busy,setBusy]=useState<'open'|'confirm'|'discard'|null>(null);
 const [answer,setAnswer]=useState<AgentRunCardResult|{kind:'error'}|null>(null);
 const [reason,setReason]=useState('');
 const [remark,setRemark]=useState('');

 async function show(){
  if(open){setOpen(false);return;}
  setOpen(true);
  if(card&&card.kind!=='error')return;
  setBusy('open');
  try{setCard(await openAgentRunCardAction(runId));}catch{setCard({kind:'error'});}
  finally{setBusy(null);}
 }
 const settle=(result:AgentRunCardResult)=>{
  setAnswer(result);
  if(result.kind!=='refused')redrawPageKeepingFrame(router);
 };
 async function confirm(){
  if(busy||card?.kind!=='card')return;
  if(card.remarkField&&!remark.trim())return;
  setBusy('confirm');setAnswer(null);
  try{
   settle(await confirmAgentRunCardAction({runId,reviewId:card.reviewId,shownDigest:card.shownDigest,
    ...(card.reasonField&&reason.trim()?{reason}:{}),...(card.remarkField&&remark.trim()?{employeeRemark:remark}:{})}));
  }catch{setAnswer({kind:'error'});}
  finally{setBusy(null);}
 }
 async function discard(){
  if(busy||!card||!('reviewId' in card))return;
  setBusy('discard');setAnswer(null);
  try{settle(await discardAgentRunCardAction({runId,reviewId:card.reviewId}));}catch{setAnswer({kind:'error'});}
  finally{setBusy(null);}
 }

 const toggle=<Button type="button" size="sm" onClick={show} aria-expanded={open} aria-controls={`${id}-card`} className={TARGET}>
  {open?t('today.hideCard'):t('today.openCard')}<span className="sr-only"> · {label}</span>
 </Button>;
 if(!open)return toggle;
 const outcome=answer&&(answer.kind==='done'?t('card.done'):answer.kind==='discarded'?t('card.discarded'):answer.kind==='error'?t('card.error')
  :t(`card.refused.${answer.reason}`));
 let body:ReactNode;
 if(busy==='open'||!card)body=<p role="status" className="m-0 text-sm text-muted-foreground">{t('card.loading')}</p>;
 else if(card.kind==='error')body=<p role="alert" className="m-0 text-sm text-destructive">{t('card.error')}</p>;
 else if(card.kind==='refused')body=<p role="alert" className="m-0 text-sm text-destructive">{t(`card.refused.${card.reason}`)}</p>;
 else if(card.kind==='noCard')body=<p role="status" className="m-0 text-sm text-muted-foreground">{t('card.noCard')}</p>;
 else{
  const done=answer?.kind==='done'||answer?.kind==='discarded';
  const v=card.kind==='card'?card.view:null;
  const dates=v?.startDate?(v.endDate&&v.endDate!==v.startDate?t('card.dates',{start:day(v.startDate),end:day(v.endDate)}):day(v.startDate)):null;
  body=<div className="space-y-3">
   {card.kind==='card'&&v&&<dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-agent-run-card-view>
    <dt className="text-muted-foreground">{t('card.what')}</dt><dd className="m-0">{card.change==='cancel'?t('card.cancelChange'):card.change==='apply'?t('card.applyChange'):t('card.otherChange')}</dd>
    {v.leaveType&&<><dt className="text-muted-foreground">{t('card.leaveType')}</dt><dd className="m-0">{v.leaveType}</dd></>}
    {dates&&<><dt className="text-muted-foreground">{t('card.when')}</dt><dd className="m-0">{dates}</dd></>}
    {v.durationType&&<><dt className="text-muted-foreground">{t('card.duration')}</dt><dd className="m-0">{t(`durations.${v.durationType}`)}</dd></>}
    {v.days!==null&&<><dt className="text-muted-foreground">{t('card.days')}</dt><dd className="m-0">{t('card.dayCount',{days:v.days})}</dd></>}
    {v.balanceAfter!==null&&<><dt className="text-muted-foreground">{t('card.balanceAfter')}</dt><dd className="m-0">{t('card.dayCount',{days:v.balanceAfter})}</dd></>}
   </dl>}
   {card.kind==='ownerRefused'&&<p role="status" className="m-0 text-sm">{t('card.ownerRefused')}</p>}
   {card.kind==='changed'&&<p role="status" className="m-0 text-sm">{t('card.changed')}</p>}
   <p className="m-0 text-xs text-muted-foreground">{t('card.expires',{when:when(card.expiresAt)})}</p>
   {card.kind==='card'&&!done&&card.reasonField&&<div className="space-y-1">
    <label htmlFor={`${id}-reason`} className="text-sm">{t('card.reason')}</label>
    <textarea id={`${id}-reason`} maxLength={TEXT_MAX} rows={2} value={reason} disabled={busy!==null} onChange={event=>setReason(event.target.value)} className={BOX}/>
   </div>}
   {card.kind==='card'&&!done&&card.remarkField&&<div className="space-y-1">
    <label htmlFor={`${id}-remark`} className="text-sm">{t('card.remark')}</label>
    <textarea id={`${id}-remark`} required maxLength={TEXT_MAX} rows={2} value={remark} disabled={busy!==null} onChange={event=>setRemark(event.target.value)} className={BOX}/>
   </div>}
   {!done&&<div role="group" aria-label={t('card.actions')} className="flex flex-wrap items-center gap-2">
    {card.kind==='card'&&<Button type="button" guardNavigation onClick={confirm} disabled={busy!==null||(card.remarkField&&!remark.trim())} aria-busy={busy==='confirm'} className={TARGET}>
     {busy==='confirm'?t('card.confirming'):t('card.confirm')}<span className="sr-only"> · {label}</span>
    </Button>}
    <Button type="button" variant="ghost" onClick={discard} disabled={busy!==null} aria-busy={busy==='discard'} className={`text-muted-foreground ${TARGET}`}>
     {t('card.discard')}<span className="sr-only"> · {label}</span>
    </Button>
   </div>}
  </div>;
 }
 return <div className="w-full space-y-2">
  {toggle}
  <div id={`${id}-card`} data-agent-run-card className="space-y-2 rounded-lg bg-muted/40 p-3">
   {body}
   {outcome&&<p role={answer?.kind==='refused'||answer?.kind==='error'?'alert':'status'} data-agent-run-card-outcome className="m-0 text-sm">{outcome}</p>}
  </div>
 </div>;
}
