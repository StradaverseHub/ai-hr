'use client';
import { createContext,useContext,useEffect,useRef,useState,type Dispatch,type SetStateAction,type ReactNode } from 'react';
import type { JourneyStep } from '@/packs/performance/onehr/competency-journey-model';
type Progress={answered:number;total:number;remark:boolean;submitted:boolean};
/** The steps of a part that works them out itself (its card is not a draft form), and where each one goes. */
type PartName={short:string;full:string};
/** `count`: how many are in, for the step that counts; `frac`: how much of its ring that fills. */
type ShownStep<K extends string=string>=Omit<JourneyStep,'key'>&{key:K;count?:number|string;frac?:number};
type PartSteps={name:PartName;steps:ShownStep[];go:(key:string)=>void};
type Labels=[string,string,string];
const JourneyContext=createContext<{progress:Progress;setProgress:Dispatch<SetStateAction<Progress>>;labels:Labels;part:PartSteps|null;setPart:(part:PartSteps|null)=>void}|null>(null);
export function JourneyProgressProvider({children,initial,labels}:{children:ReactNode;initial:Progress;labels:Labels}){
 const [progress,setProgress]=useState(initial),[part,setPart]=useState<PartSteps|null>(null);return <JourneyContext.Provider value={{progress,setProgress,labels,part,setPart}}>{children}</JourneyContext.Provider>;
}
function jump(index:number){
 const form=document.querySelector<HTMLFormElement>('form[data-assessment-draft]');if(!form)return;
 const target=index===0?form.querySelector<HTMLElement>('table')??form.querySelector<HTMLElement>('input[type="number"],select'):index===1?form.querySelector<HTMLElement>('[name="overallRemark"],[name="remark"]'):form.querySelector<HTMLElement>('[data-journey-confirm]');
 if(!target)return;const viewport=target.closest<HTMLElement>('[data-review-scroll]');if(viewport)viewport.scrollTo({top:viewport.scrollTop+target.getBoundingClientRect().top-viewport.getBoundingClientRect().top-12});else target.scrollIntoView({block:'center'});(target.matches('table')?target.querySelector<HTMLElement>('input[type="number"]'):target)?.focus({preventScroll:true});
}
function Steps({progress,labels}:{progress:Progress;labels:Labels}){
 const completed=[progress.total>0&&progress.answered===progress.total,progress.remark,progress.submitted],current=completed.findIndex(done=>!done);
 return <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" aria-label={labels.join(' · ')}>{labels.map((label,index)=><li key={label}><button type="button" onClick={()=>jump(index)} aria-current={current===index?'step':undefined} className={`flex min-h-11 items-center gap-1.5 rounded-md px-1.5 ${completed[index]?'text-primary':current===index?'font-semibold':'text-muted-foreground'}`}><span className="flex size-5 items-center justify-center rounded-full border border-current tabular-nums" aria-hidden="true">{completed[index]?'✓':index+1}</span><span>{label}{' '}{index===0&&progress.total>0&&<span className="ml-1.5 tabular-nums">{progress.answered}/{progress.total}</span>}</span></button></li>)}</ol>;
}
/** Puts a part's own steps in the module bar while its screen is open. */
export function usePartSteps<K extends string>({short,full}:PartName,steps:ShownStep<K>[],go:(key:K)=>void){
 const setPart=useContext(JourneyContext)?.setPart,latest=useRef(go),shown=JSON.stringify(steps);
 useEffect(()=>{latest.current=go;});
 useEffect(()=>{setPart?.({name:{short,full},steps:JSON.parse(shown) as ShownStep[],go:key=>latest.current(key as K)});return()=>setPart?.(null);},[setPart,shown,short,full]);
}
const ring='flex size-[22px] flex-none items-center justify-center rounded-full border-[1.5px] tabular-nums text-[0.6875rem] font-bold',ticked='border-emerald-700 bg-emerald-700 text-white';
function StepMark({step,index}:{step:ShownStep;index:number}){
 if(step.done)return <span aria-hidden="true" className={`${ring} ${ticked}`}>✓</span>;
 if(step.count===undefined)return <span aria-hidden="true" className={`${ring} bg-card ${step.current?'border-primary':'border-muted-foreground/40'}`}>{index+1}</span>;
 return <span aria-hidden="true" style={{background:`conic-gradient(var(--primary) ${Math.round((step.frac??0)*360)}deg,var(--border) 0)`}} className="flex size-6 flex-none items-center justify-center rounded-full"><span className="flex size-[18px] items-center justify-center rounded-full bg-card text-[max(10px,0.625rem)] font-bold tabular-nums">{step.count}</span></span>;
}
function OwnSteps({name,steps,go}:PartSteps){
 if(steps.length&&steps.every(s=>s.done))return <span title={`${name.full} — submitted`} className="flex min-h-10 items-center gap-1.5 px-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300"><span aria-hidden="true" className={`${ring} ${ticked}`}>✓</span><span className="max-sm:sr-only">Submitted</span></span>;
 const tone=(s:ShownStep)=>s.done?'text-emerald-700 dark:text-emerald-300':s.current?'text-primary':'text-muted-foreground';
 return <ol aria-label={name.full} className="flex flex-wrap items-center gap-y-1 text-xs"><li aria-hidden="true" className="mr-1 text-[0.6875rem] font-bold max-sm:hidden">{name.short}</li>{steps.map((s,index)=><li key={s.key} className={`flex items-center ${index===Math.max(0,steps.findIndex(x=>x.current))?'':'max-sm:hidden'}`}>{index>0&&<span aria-hidden="true" className="h-0.5 w-3.5 bg-border max-sm:hidden"/>}<button type="button" title={`${s.label} — ${s.tip.replaceAll(' -- ',' — ')}`} onClick={()=>go(s.key)} aria-current={s.current?'step':undefined} className={`flex min-h-10 items-center gap-1.5 rounded-md px-1.5 text-[0.6875rem] font-bold ${tone(s)}`}><StepMark step={s} index={index}/>{s.label}</button></li>)}</ol>;
}
export function JourneySteps(){const context=useContext(JourneyContext);return context?.part?<OwnSteps {...context.part}/>:context?<Steps progress={context.progress} labels={context.labels}/>:null;}
/** The source module bar and widget share one derived progress state. */
export function JourneyPanel({children,initial,labels}:{children:ReactNode;initial:Progress;labels:Labels}) {
 const shared=useContext(JourneyContext),[local,setLocal]=useState(initial),progress=shared?.progress??local,setProgress=shared?.setProgress??setLocal;
 return <div onChange={event=>{
  const target=event.target;if(!(target instanceof HTMLInputElement||target instanceof HTMLTextAreaElement||target instanceof HTMLSelectElement))return;
  const form=target.form;if(!form?.hasAttribute('data-assessment-draft'))return;
  const data=new FormData(form),kind=String(data.get('draftKind')??'');
  const ids=data.getAll(kind==='results'||kind==='moderation'?'kpiId':'statementId').map(String);
  const answered=ids.filter(id=>String(data.get(kind==='results'||kind==='moderation'?`${id}.actual`:`answer.${id}`)??'').trim()!=='').length;
  setProgress(p=>({...p,answered,total:ids.length,remark:!!String(data.get(kind==='feedback'?'remark':'overallRemark')??'').trim()}));
 }}>
  {!shared&&<div className="border-b border-border px-5 py-2"><Steps progress={progress} labels={labels}/></div>}{children}
 </div>;
}
