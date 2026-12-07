'use client';
/** Board ae15b9d4 — the Organisation & route controls that save on change (v42 data-chg): the auto-saving select and the
 * approval-route timeline (27025296: the seat pickers and PAT cells moved into the Companies grid, ./grid.tsx). Each one submits an
 * <ActionNavigateForm>; the server action re-checks everything. */
import {useState,type MouseEvent,type PointerEvent as ReactPointerEvent,type ReactNode} from 'react';
import {useFormStatus} from 'react-dom';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {inputCls} from '@/components/ui';
import {REWARD_ROUTE_STEPS,rewardAddDays,rewardRouteTimeline,rewardShiftRouteDue,type RewardRouteStepKey} from '@/packs/rewards/organisation-model';
import {moveRouteDueAction,setEcGradeAction} from './actions';

type Hidden=Record<string,string>;
const HiddenFields=({fields}:{fields:Hidden})=><>{Object.entries(fields).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}</>;

/** 27025296: a GET form's select that applies straight away (the Reward cycle picker; no Show button). */
export function SubmitOnChange({name,defaultValue,className,options,label}:{name:string;defaultValue:string;className?:string;options:{value:string;label:string}[];label?:string}){
 return<select name={name} defaultValue={defaultValue} aria-label={label} onChange={e=>e.currentTarget.form?.requestSubmit()} className={className}>
  {options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
 </select>;
}

/** A select that saves when changed (the Executive Chairman threshold grade). */
export function AutoSelect({fields,name,value,label,options}:{fields:Hidden;name:string;value:string;label:string;options:{value:string;label:string}[]}){
 return<ActionNavigateForm action={setEcGradeAction} className="shrink-0"><HiddenFields fields={fields}/>
  <select name={name} defaultValue={value} aria-label={label} onChange={e=>e.currentTarget.form?.requestSubmit()} className={`${inputCls} h-8 min-w-[130px]`}>
   {options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
 </ActionNavigateForm>;
}

type StepText={name:string;what:string;earlier:string;later:string;dateLabel:string;fixed:string};
/** v42 routeGantt: month headings, the today marker, one bar per step from the previous due date to its own with its
 *  days, and (for Group Rewards) a drag handle on the bar's end, ◀ ▶ and a date picker. A step cannot end before the
 *  one ahead of it (v42 gShift). */
export function RouteTimeline({fields,due,windowStart,today,canEdit,steps,locale,drag,todayLabel,bar}:{
 fields:Hidden;due:Record<RewardRouteStepKey,string>;windowStart:string;today:string;canEdit:boolean;steps:Record<RewardRouteStepKey,StepText>;locale:string;drag:string;todayLabel:string;
 bar:string;
}){
 const [preview,setPreview]=useState<{key:RewardRouteStepKey;date:string}|null>(null);
 const shown=preview?{...due,[preview.key]:preview.date}:due;
 const g=rewardRouteTimeline(shown,windowStart,today);
 const fmt=(iso:string,o:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{...o,timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`));
 const submit=(form:HTMLFormElement|null,key:RewardRouteStepKey,date:string)=>{
  if(!form)return;
  (form.elements.namedItem('step') as HTMLInputElement).value=key;(form.elements.namedItem('date') as HTMLInputElement).value=date;form.requestSubmit();
 };
 const onDown=(key:RewardRouteStepKey)=>(e:ReactPointerEvent<HTMLSpanElement>)=>{
  const handle=e.currentTarget,track=handle.closest('[data-track]') as HTMLElement|null,form=handle.closest('form');
  if(!track||!canEdit)return;
  e.preventDefault();handle.setPointerCapture(e.pointerId);
  const at=(x:number)=>{const r=track.getBoundingClientRect(),pct=Math.max(0,Math.min(1,(x-r.left)/r.width));return rewardShiftRouteDue(due,windowStart,key,rewardAddDays(windowStart,Math.round(pct*g.span)))??due[key];};
  const move=(ev:PointerEvent)=>setPreview({key,date:at(ev.clientX)});
  const up=(ev:PointerEvent)=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',up);const date=at(ev.clientX);setPreview(null);if(date!==due[key])submit(form,key,date);};
  handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',up);
 };
 return<ActionNavigateForm action={moveRouteDueAction}><HiddenFields fields={fields}/><input type="hidden" name="step" defaultValue=""/><input type="hidden" name="date" defaultValue=""/>
  <div className="mt-3 overflow-x-auto"><div className="min-w-[760px] space-y-1.5">
   <div className="grid grid-cols-[200px_1fr_210px] items-end gap-3"><div/>
    <div className="relative h-6 border-b border-border">{g.months.map(m=><span key={m.iso} className="absolute bottom-1 border-l border-border pl-1 text-[11.5px] text-muted-foreground" style={{left:`${m.left.toFixed(2)}%`}}>{fmt(m.iso,{month:'short',year:'2-digit'})}</span>)}
     {g.today!==null&&<span className="absolute -bottom-[220px] top-0 z-10 w-0.5 bg-red-600/80" style={{left:`${g.today.toFixed(2)}%`}} title={todayLabel}/>}</div><div/></div>
   {g.steps.map(s=>{const text=steps[s.key],narrow=s.width<6;return<div key={s.key} className="grid grid-cols-[200px_1fr_210px] items-center gap-3">
    <div className="leading-tight"><b className="text-[13px]">{REWARD_ROUTE_STEPS.indexOf(s.key)+1}. {text.name}</b><div className="text-xs text-muted-foreground">{text.what}</div></div>
    <div data-track className="relative h-7 rounded-md bg-muted/60">
     <div className={`absolute top-0.5 bottom-0.5 rounded ${s.key==='payroll'?'bg-emerald-700':'bg-neutral-700 dark:bg-neutral-400'}`} style={{left:`${s.left.toFixed(2)}%`,width:`${s.width.toFixed(2)}%`}} title={bar.replace('{from}',fmt(s.from,{day:'2-digit',month:'short',year:'numeric'})).replace('{to}',fmt(s.to,{day:'2-digit',month:'short',year:'numeric'})).replace('{days}',String(s.days))}>
      <span className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[11.5px] font-semibold ${narrow?'left-full ml-5 text-foreground':'left-1/2 -translate-x-1/2 text-white dark:text-neutral-900'}`}>{s.days}d</span>
      {canEdit&&<span role="presentation" title={drag} onPointerDown={onDown(s.key)} className="absolute -right-1.5 top-1/2 h-6 w-3 -translate-y-1/2 cursor-ew-resize touch-none rounded-sm border-2 border-neutral-700 bg-background dark:border-neutral-300"/>}
     </div>
    </div>
    <div className="flex items-center gap-1.5">{canEdit?<>
     <StepButton label={text.earlier} onClick={e=>{const v=rewardShiftRouteDue(due,windowStart,s.key,rewardAddDays(due[s.key],-1));if(v)submit(e.currentTarget.form,s.key,v);}}>◀</StepButton>
     <input type="date" aria-label={text.dateLabel} defaultValue={due[s.key]} key={due[s.key]} className={`${inputCls} h-8 w-[140px] tabular-nums`}
      onChange={e=>{const v=e.currentTarget.value;if(/^\d{4}-\d{2}-\d{2}$/.test(v)&&v>='2000-01-01'&&v!==due[s.key])submit(e.currentTarget.form,s.key,v);}}/>
     <StepButton label={text.later} onClick={e=>{const v=rewardShiftRouteDue(due,windowStart,s.key,rewardAddDays(due[s.key],1));if(v)submit(e.currentTarget.form,s.key,v);}}>▶</StepButton>
    </>:<span className="font-mono text-[13px]">{text.fixed}</span>}</div>
   </div>;})}
  </div></div>
 </ActionNavigateForm>;
}
function StepButton({label,onClick,children}:{label:string;onClick:(e:MouseEvent<HTMLButtonElement>)=>void;children:ReactNode}){
 const {pending}=useFormStatus();
 return<button type="button" aria-label={label} title={label} disabled={pending} onClick={onClick} className="grid size-8 place-items-center rounded-md border border-input bg-background text-[11px] hover:bg-muted disabled:opacity-60">{children}</button>;
}
