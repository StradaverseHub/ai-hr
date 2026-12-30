'use client';
import {useEffect,useRef,useState,useTransition} from 'react';
import {useTranslations} from 'next-intl';
import {askPerformanceGuideAction,openPerformanceGuideAction} from '../onehr-actions';
import {GuidePanelView,type GuideOpening,type GuideTurn} from './guide-panel-view';
/** This conversation is component state only: it is cleared when the page is left. */
export function PerformanceGuide(){
 const t=useTranslations('onehr.ask'),dialog=useRef<HTMLDialogElement>(null),input=useRef<HTMLTextAreaElement>(null),bottom=useRef<HTMLDivElement>(null),[question,setQuestion]=useState(''),[turns,setTurns]=useState<GuideTurn[]>([]),[opening,setOpening]=useState<GuideOpening>(),[openError,setOpenError]=useState<string>(),[pending,start]=useTransition();
 useEffect(()=>{bottom.current?.scrollIntoView({block:'nearest'});},[turns]);
 // Read on every opening, so the line and the questions are what is true now.
 function open(){dialog.current?.showModal();setOpenError(undefined);
  void openPerformanceGuideAction().then(result=>{if('error'in result){setOpening(undefined);setOpenError(result.error);}else setOpening(result);});
 }
 function send(raw:string){const value=raw.trim();if(!value||pending)return;
  const history=turns.flatMap(turn=>[{role:'user' as const,content:turn.question},...(turn.reply?[{role:'agent' as const,content:turn.reply.text.slice(0,600)}]:[])]).slice(-10);
  setQuestion('');setTurns(old=>[...old,{question:value}]);
  start(async()=>{const result=await askPerformanceGuideAction(value,history);setTurns(old=>old.map((turn,i)=>i===old.length-1?{...turn,...('error'in result?{error:result.error}:{reply:result})}:turn));input.current?.focus();});
 }
 return <><button type="button" onClick={open} className="min-h-11 rounded-md border border-border bg-card px-4 text-sm font-medium hover:bg-muted">{t('title')}</button>
 <dialog ref={dialog} aria-label={t('title')} className="fixed inset-y-0 left-0 right-auto m-0 h-dvh max-h-dvh w-full max-w-lg border-r border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/30">
  <GuidePanelView opening={opening} openError={openError} turns={turns} pending={pending} question={question} input={input} bottom={bottom} onQuestion={setQuestion} onAsk={send} onClose={()=>dialog.current?.close()}/>
 </dialog></>;
}
