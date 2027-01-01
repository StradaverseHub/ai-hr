'use client';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import type { ConversationStage, ReviewMessage } from '@/packs/performance/service';
import {useTranslations} from 'next-intl';
import {ProtectedInputHelp} from '@/components/assistant/protected-input-help';
import {ThinkingIndicator} from '@/components/assistant/thinking-indicator';
import { useRouter } from 'next/navigation';
import { flushAssessmentDrafts } from '../onehr/draft-form';
import { Plus, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui';
import { ChatBubble } from '../journey/chat-bubble';
import { ChatComposer } from '../journey/chat-composer';
import { calibrationConversationAction,reviewConversationAction,keepCompetencyReflectionAction } from '../onehr-actions';
export function ReviewConversation({reviewId,stage,initial,aiEnabled,labels,children,contextId,axis}:{axis?:'performance'|'potential'|'both';contextId?:string;children?:ReactNode;reviewId:string;stage:ConversationStage|'calibration';initial:{revision:number|null;messages:ReviewMessage[];locked?:string|null;settingQuota?:{remaining:number;limit:number}};aiEnabled:boolean;labels:Record<string,string>}){
 const c=useTranslations('assistant.workspace.chat');
 const router=useRouter(),frame=useRef<HTMLElement>(null),tools=useRef<HTMLDetailsElement>(null);
 const [availableHeight,setAvailableHeight]=useState<number>();
 useEffect(()=>{
  const update=()=>{
   if(!frame.current)return;
   let boundary:HTMLElement|null=frame.current.parentElement;
   while(boundary&&!(boundary.tagName==='MAIN'&&getComputedStyle(boundary).overflowY==='auto'))boundary=boundary.parentElement;
   const bottom=boundary?.getBoundingClientRect().bottom??window.innerHeight-16,top=frame.current.getBoundingClientRect().top+(boundary?.scrollTop??0);
   setAvailableHeight(Math.max(200,bottom-top-8));
  };
  update();window.addEventListener('resize',update);
  const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(update):null;if(frame.current?.parentElement)observer?.observe(frame.current.parentElement);
  return()=>{window.removeEventListener('resize',update);observer?.disconnect();};
 },[]);
 const [conversation,setConversation]=useState(initial),[pendingText,setPendingText]=useState(''),[words,setWords]=useState(''),[error,setError]=useState(''),[pending,start]=useTransition();
 const signOffAsked=useRef<{after:ReactNode}|null>(null);
 function send(intent:'guide'|'draft'|'starter'){
  const originalWords=words;
  const text=originalWords.trim()||(intent==='starter'?labels.starter:labels.next);
  setWords('');setError('');setPendingText(text);
  start(async()=>{
   try{await flushAssessmentDrafts();}catch(e){setWords(originalWords);setError(e instanceof Error?e.message:labels.help);setPendingText('');return;}
   try{
   const result=stage==='calibration'?await calibrationConversationAction(contextId??reviewId,axis??'both',conversation.revision,crypto.randomUUID(),text):await reviewConversationAction(reviewId,stage,conversation.revision,crypto.randomUUID(),text,intent,contextId);
   if('error' in result){setWords(originalWords);setError(result.error);return;}
   setConversation(result);setError('');if('draftUpdated' in result&&result.draftUpdated)router.refresh();
   if('openSignOff' in result)signOffAsked.current={after:'draftUpdated' in result&&result.draftUpdated?children:null};
   }catch(e){setWords(originalWords);setError(e instanceof Error?e.message:labels.help);}finally{setPendingText('');}
  });
 }
 // "confirm & submit" typed: once the form is usable again, open the confirmation of its own button. Only its Confirm submits.
 // When the same words also saved something, it waits for the form that holds it, so what is submitted is what was saved.
 useEffect(()=>{const asked=signOffAsked.current;if(!asked||pending||asked.after&&asked.after===children)return;signOffAsked.current=null;frame.current?.querySelector<HTMLButtonElement>('[data-journey-confirm]')?.click();},[pending,children]);
 function keepReflection(messageId:string){
  start(async()=>{try{await flushAssessmentDrafts();const result=await keepCompetencyReflectionAction(reviewId,messageId);if('error' in result){setError(result.error);return;}setConversation(result);setError('');router.refresh();}catch(e){setError(e instanceof Error?e.message:labels.help);}});
 }
 return <section ref={frame} style={{height:availableHeight}} className="flex min-h-64 flex-col" aria-label={labels.title}>
  <h3 className="sr-only">{labels.title}</h3>
  <div data-review-scroll className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"><div role="log" aria-live="polite" aria-relevant="additions" className={conversation.messages.length?'space-y-4 px-5 py-4':''}>{conversation.messages.map(m=><article key={m.id} className="flex flex-col"><ChatBubble who={m.role==='user'?'user':'agent'} shown={m.kind==='action'||m.kind==='draft'} label={m.role==='user'?labels.you:m.kind==='action'?labels.action:m.kind==='draft'?labels.draft:labels.guide} below={m.reflection&&<div className="mt-3 space-y-3 rounded-md border border-border bg-card p-4"><b>{m.reflection.label}</b><blockquote className="whitespace-pre-wrap">{m.reflection.text}</blockquote>{m.reflection.isDraft?<Button aria-busy={pending} type="button" variant="secondary" disabled={pending||conversation.messages.some(saved=>saved.keptReflectionId===m.id)} onClick={()=>keepReflection(m.id)}>{conversation.messages.some(saved=>saved.keptReflectionId===m.id)?labels.reflectionSaved:labels.saveReflection}</Button>:<p className="text-xs text-muted-foreground">{labels.reflectionSaved}</p>}</div>}>{m.kind==='update'&&!m.guidance?labels.updated:m.text}</ChatBubble></article>)}{pending&&pendingText&&<article className="flex flex-col gap-3"><ChatBubble who="user" label={labels.you}>{pendingText}</ChatBubble><ThinkingIndicator label={c('thinking')}/></article>}</div>
  <fieldset disabled={pending} className="min-w-0 border-0 p-0">{children}</fieldset></div>
  {error&&<p role="alert" className="px-5 text-sm text-destructive">{error}</p>}
  {aiEnabled&&stage==='setting'&&<div className="mx-3.5 flex flex-wrap items-center gap-x-3 gap-y-1"><Button aria-busy={pending} type="button" variant="secondary" disabled={pending||conversation.settingQuota?.remaining===0} onClick={()=>send('starter')}>{labels.starter}</Button>{conversation.settingQuota&&<span className="text-xs text-muted-foreground">{labels.starterQuota.replace('{remaining}',String(conversation.settingQuota.remaining)).replace('{limit}',String(conversation.settingQuota.limit))}</span>}<p className="w-full text-xs text-muted-foreground">{labels.starterHelp}</p></div>}
  <ChatComposer id="review-assistant-message" value={words} onChange={setWords} onSend={()=>{if(!pending)send('guide');}} label={labels.message} placeholder={initial.locked??undefined} disabled={pending||!!initial.locked} sendDisabled={pending||!!initial.locked} sendLabel={words.trim()?labels.send:labels.next} className="sticky bottom-0"
   before={<details ref={tools} onKeyDown={e=>{if(e.key==='Escape'&&tools.current){tools.current.open=false;tools.current.querySelector('summary')?.focus();}}}>
     <summary aria-label={c('tools')} title={c('tools')} className="grid size-9 cursor-pointer list-none place-items-center rounded-lg text-muted-foreground hover:bg-muted [&::-webkit-details-marker]:hidden"><Plus aria-hidden className="size-4"/></summary>
     <div className="absolute inset-x-0 bottom-full z-10 mb-2 max-h-64 overflow-y-auto rounded-xl border border-border bg-card px-3 shadow-md"><ProtectedInputHelp kind={stage==='calibration'?'calibration':'performance'} onChoose={value=>{setWords(value);if(tools.current)tools.current.open=false;document.getElementById('review-assistant-message')?.focus();}} disabled={pending}/>{!(stage==='setting'&&aiEnabled)&&<p className="pb-3 text-xs text-muted-foreground">{labels.help}</p>}</div>
    </details>}
   after={aiEnabled&&!initial.locked&&stage!=='setting'&&words.trim()?<Button aria-busy={pending} type="button" variant="secondary" disabled={pending} onClick={()=>send('draft')} aria-label={pending?labels.preparing:labels.draft} title={labels.draft} className="size-9 min-h-9 shrink-0 px-0 text-destructive"><Sparkles size={17} aria-hidden/></Button>:null}/>

 </section>;
}
