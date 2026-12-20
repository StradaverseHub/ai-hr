'use client';
/** Board 0015f666 — Organisation & route › the cycle timeline: one list of the six approval steps (renamed, re-dated,
 * kept in route order, never deleted), the cycle's own activities and milestones (added, duplicated, deleted, moved by
 * drag or ↑ ↓, marked done) and the fixed 31 December data snapshot. Each row has a bar from its start to its end: drag
 * either end (a milestone's diamond moves its one date), or type the dates; the days update as you go. Any items may
 * overlap; a step ending before the one ahead of it or after the payroll date shows a warning instead of being
 * refused. Overdue rows are red; the axis has a Today line. Every change goes through an island action that answers with
 * a value (the owner re-checks authority, the revision and the dates), then the page redraws keeping the frame. */
import {useMemo,useState,type DragEvent,type PointerEvent as ReactPointerEvent} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {Button,inputCls} from '@/components/ui';
import {REWARD_ROUTE_STEPS,type RewardRouteStepKey} from '@/packs/rewards/organisation-model';
import {REWARD_TIMELINE_ROLES,rewardTimelineGeometry,rewardTimelineRows,type RewardStepDates,type RewardStepStarts,type RewardTimelineApplies,type RewardTimelineItem,
 type RewardTimelineRole,type RewardTimelineRow} from '@/packs/rewards/timeline-model';
import {copyTimelineAction,deleteTimelineItemAction,markTimelineItemDoneAction,moveRouteDueAction,reorderTimelineAction,saveTimelineItemAction} from './actions';

export type TimelineProps={
 cycleId:string;year:number;canEdit:boolean;today:string;locale:string;
 /** The Dates for scope; companyId set = that company's own step dates are edited. */
 scope:{companyId:string|null;businessUnitId:string|null};
 revision:number;settings:unknown;due:RewardStepDates;starts:RewardStepDates;
 /** The starts saved for this scope: an end-only move keeps them (absent stays absent). */
 ownStarts:RewardStepStarts;items:RewardTimelineItem[];previous:boolean;
 atStep:RewardRouteStepKey[];units:{id:string;name:string}[];companies:{id:string;name:string}[];exportHref:string;
};
type Draft={id:string|null;revision:number;kind:'activity'|'milestone';name:string;ownerRole:RewardTimelineRole|'';start:string;end:string;
 mode:'all'|'units'|'companies';ids:string[];note:string;position:number|null};
type Drag={key:string;edge:'from'|'to'|'both';from:string;to:string};

const DAY=/^\d{4}-\d{2}-\d{2}$/;
const appliesOf=(d:Draft):RewardTimelineApplies=>d.mode==='units'&&d.ids.length?{units:d.ids}:d.mode==='companies'&&d.ids.length?{companies:d.ids}:{all:true};

export function CycleTimeline(props:TimelineProps){
 const {cycleId,canEdit,today,locale,scope}=props;
 const t=useTranslations('rewardOrganisation.route'),router=useRouter();
 const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
 const [draft,setDraft]=useState<Draft|null>(null),[rename,setRename]=useState<{step:RewardRouteStepKey;name:string;revision:number}|null>(null);
 const [drag,setDrag]=useState<Drag|null>(null),[dragRow,setDragRow]=useState<string|null>(null);
 const rows=useMemo(()=>rewardTimelineRows({due:props.due,starts:props.starts,items:props.items,year:props.year,today,scope,atStep:new Set(props.atStep)}),
  [props.due,props.starts,props.items,props.year,today,scope,props.atStep]);
 const shown=rows.map(r=>drag&&drag.key===r.key?{...r,from:drag.from,to:drag.to}:r);
 const g=rewardTimelineGeometry(shown,today);
 const fmt=(iso:string,o:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{...o,timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`));
 const long=(iso:string)=>fmt(iso,{day:'2-digit',month:'short',year:'numeric'});
 const days=(from:string,to:string)=>Math.round((Date.parse(`${to}T00:00:00Z`)-Date.parse(`${from}T00:00:00Z`))/86_400_000);
 const itemOf=(id:string|null)=>props.items.find(i=>i.id===id)??null;
 const stepName=(r:RewardTimelineRow)=>r.name||t(`steps.${r.stepKey}.name`);
 const rowName=(r:RewardTimelineRow)=>r.kind==='snapshot'?t('snapshot'):r.kind==='step'?stepName(r):r.name??'';

 async function run(work:()=>Promise<{ok:true}|{error:string}>){
  setBusy(true);setError(null);
  try{const result=await work();if('error' in result){setError(result.error);return false;}redrawPageKeepingFrame(router);return true;}
  catch{setError(t('errors.failed'));return false;}
  finally{setBusy(false);}
 }
 /** Save a row's new start and end (a dragged bar end or a typed date). */
 function commitDates(r:RewardTimelineRow,from:string,to:string){
  if(!DAY.test(from)||!DAY.test(to)||(from===r.from&&to===r.to))return;
  if(r.kind==='step'&&r.stepKey){
   // A step with no saved start starts on the previous step's due date (never after its own end): moving only its end
   // keeps it so, and an end before that date is an order warning, not an error.
   const step=r.stepKey,start=from!==r.from?from:props.ownStarts[step]??null;
   if(start&&start>to){setError(t('errors.startAfterEnd'));return;}
   return run(()=>moveRouteDueAction({cycleId,companyId:scope.companyId,expectedRevision:props.revision,step,start,end:to,
    ...(scope.companyId?{due:props.due}:{settings:props.settings})}));
  }
  if(from>to){setError(t('errors.startAfterEnd'));return;}
  const it=itemOf(r.id);if(!it)return;
  return run(()=>saveTimelineItemAction({cycleId,id:it.id,expectedRevision:it.revision,item:{kind:it.kind,name:it.name,ownerRole:it.ownerRole,start:from,
   end:it.kind==='milestone'?from:to,applies:it.applies,note:it.note}}));
 }
 const onBarDown=(r:RewardTimelineRow,edge:Drag['edge'])=>(e:ReactPointerEvent<HTMLElement>)=>{
  const handle=e.currentTarget,track=handle.closest('[data-track]') as HTMLElement|null;
  if(!track||!canEdit||busy||r.fixed)return;
  e.preventDefault();e.stopPropagation();handle.setPointerCapture(e.pointerId);
  const at=(x:number)=>{const b=track.getBoundingClientRect();return g.at((x-b.left)/b.width);};
  const next=(x:number):Drag=>{const d=at(x);
   if(edge==='both')return{key:r.key,edge,from:d,to:d};
   if(edge==='from')return{key:r.key,edge,from:d>r.to?r.to:d,to:r.to};
   return{key:r.key,edge,from:r.from,to:d<r.from?r.from:d};};
  const move=(ev:PointerEvent)=>setDrag(next(ev.clientX));
  const up=(ev:PointerEvent)=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',up);const d=next(ev.clientX);setDrag(null);void commitDates(r,d.from,d.to);};
  handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',up);
 };
 /** The order sent to the owner: every added item and the six steps; the snapshot is not stored. */
 const orderOf=(list:readonly RewardTimelineRow[])=>list.filter(r=>r.kind!=='snapshot').map(r=>r.kind==='step'?`step:${r.stepKey}`:r.id!);
 function moveRow(key:string,to:number){
  const list=rows.filter(r=>r.kind!=='snapshot'),from=list.findIndex(r=>r.key===key);
  if(from<0||to<0||to>=list.length||from===to)return;
  const next=[...list];const [row]=next.splice(from,1);next.splice(to,0,row);
  const steps=next.filter(r=>r.kind==='step').map(r=>r.stepKey);
  if(steps.some((k,i)=>k!==REWARD_ROUTE_STEPS[i])){setError(t('errors.stepOrder'));return;}
  void run(()=>reorderTimelineAction({cycleId,order:orderOf(next)}));
 }
 const listIndex=(key:string)=>rows.filter(r=>r.kind!=='snapshot').findIndex(r=>r.key===key);
 const onDrop=(target:RewardTimelineRow)=>(e:DragEvent<HTMLDivElement>)=>{e.preventDefault();if(dragRow&&target.kind!=='snapshot')moveRow(dragRow,listIndex(target.key));setDragRow(null);};

 const blank=():Draft=>({id:null,revision:0,kind:'activity',name:'',ownerRole:'',start:today,end:today,mode:'all',ids:[],note:'',position:null});
 const draftOf=(it:RewardTimelineItem,copy=false):Draft=>({id:copy?null:it.id,revision:copy?0:it.revision,kind:it.kind==='milestone'?'milestone':'activity',
  name:copy?t('copyName',{name:it.name??''}).slice(0,120):it.name??'',ownerRole:it.ownerRole??'',start:it.start??today,end:it.end??it.start??today,
  mode:'units' in it.applies?'units':'companies' in it.applies?'companies':'all',ids:'units' in it.applies?it.applies.units:'companies' in it.applies?it.applies.companies:[],
  note:it.note??'',position:copy?it.position+1:null});
 async function saveDraft(){
  if(!draft)return;
  if(!draft.name.trim()){setError(t('errors.name'));return;}
  if(draft.kind==='activity'&&draft.end<draft.start){setError(t('errors.startAfterEnd'));return;}
  const ok=await run(()=>saveTimelineItemAction({cycleId,id:draft.id,expectedRevision:draft.revision,item:{kind:draft.kind,name:draft.name.trim(),ownerRole:draft.ownerRole||null,
   start:draft.start,end:draft.kind==='milestone'?null:draft.end,applies:appliesOf(draft),note:draft.note.trim()||null,...(draft.id?{}:{position:draft.position})}}));
  if(ok)setDraft(null);
 }
 async function saveRename(){
  if(!rename)return;
  const ok=await run(()=>saveTimelineItemAction({cycleId,id:null,expectedRevision:rename.revision,item:{kind:'step',stepKey:rename.step,name:rename.name.trim()||null}}));
  if(ok)setRename(null);
 }

 const roleText=(r:RewardTimelineRole|null)=>r?t(`roles.${r}`):'';
 const appliesText=(a:RewardTimelineApplies)=>'units' in a?a.units.map(id=>props.units.find(u=>u.id===id)?.name??'').filter(Boolean).join(', ')
  :'companies' in a?a.companies.map(id=>props.companies.find(c=>c.id===id)?.name??'').filter(Boolean).join(', '):t('appliesAll');
 const barTone=(r:RewardTimelineRow)=>r.overdue?'bg-red-600':r.done?'bg-emerald-600/70':r.kind==='step'?(r.stepKey==='payroll'?'bg-emerald-700':'bg-neutral-700 dark:bg-neutral-400'):'bg-sky-600';

 return<div className="mt-3 space-y-3" data-testid="org-timeline">
  {canEdit&&<div className="flex flex-wrap items-center gap-2">
   <Button type="button" size="sm" disabled={busy} onClick={()=>{setRename(null);setDraft(blank());}}>{t('add')}</Button>
   {props.previous&&!props.items.some(i=>i.kind!=='step')&&<Button type="button" size="sm" variant="outline" disabled={busy}
    onClick={()=>{if(window.confirm(t('copyConfirm',{year:props.year-1})))void run(()=>copyTimelineAction({cycleId}));}}>{t('copy')}</Button>}
   <span className="ml-auto flex gap-2 text-sm"><a className="text-primary hover:underline" href={`${props.exportHref}&format=pdf`}>{t('downloadPdf')}</a>
    <a className="text-primary hover:underline" href={`${props.exportHref}&format=xlsx`}>{t('downloadXlsx')}</a></span>
  </div>}
  {!canEdit&&<div className="flex justify-end gap-2 text-sm"><a className="text-primary hover:underline" href={`${props.exportHref}&format=pdf`}>{t('downloadPdf')}</a>
   <a className="text-primary hover:underline" href={`${props.exportHref}&format=xlsx`}>{t('downloadXlsx')}</a></div>}
  {error&&<p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{error}</p>}
  {draft&&<ItemEditor draft={draft} setDraft={setDraft} busy={busy} onSave={saveDraft} onCancel={()=>setDraft(null)} units={props.units} companies={props.companies}/>}
  {rename&&<div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-muted/40 p-3">
   <label className="grid gap-1 text-xs font-medium">{t('renameStep',{step:t(`steps.${rename.step}.name`)})}
    <input className={`${inputCls} h-8 w-64`} maxLength={120} value={rename.name} onChange={e=>setRename({...rename,name:e.currentTarget.value})}/></label>
   <Button type="button" size="sm" disabled={busy} onClick={()=>void saveRename()}>{t('save')}</Button>
   <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setRename(null)}>{t('cancel')}</Button>
   <span className="text-xs text-muted-foreground">{t('renameHelp')}</span></div>}
  <div className="overflow-x-auto"><div className="min-w-[980px] space-y-1">
   <div className="grid grid-cols-[28px_230px_1fr_300px] items-end gap-3"><div/><div className="text-xs font-medium text-muted-foreground">{t('columns.item')}</div>
    <div className="relative h-6 border-b border-border">{g.months.map(m=><span key={m.iso} className="absolute bottom-1 border-l border-border pl-1 text-[11.5px] text-muted-foreground" style={{left:`${m.left.toFixed(2)}%`}}>{fmt(m.iso,{month:'short',year:'2-digit'})}</span>)}</div>
    <div className="grid grid-cols-[118px_118px_1fr] gap-1 text-xs font-medium text-muted-foreground"><span>{t('columns.start')}</span><span>{t('columns.end')}</span><span>{t('columns.days')}</span></div></div>
   {shown.map((r,i)=>{const bar=g.bars[i],milestone=r.kind==='milestone'||r.kind==='snapshot',editable=canEdit&&!r.fixed&&!busy,item=itemOf(r.id),index=listIndex(r.key);
    return<div key={r.key} data-testid={`timeline-row-${r.kind}`} className={`grid grid-cols-[28px_230px_1fr_300px] items-center gap-3 rounded-md ${dragRow===r.key?'opacity-50':''}`}
     draggable={canEdit&&r.kind!=='snapshot'&&!busy} onDragStart={()=>setDragRow(r.key)} onDragEnd={()=>setDragRow(null)} onDragOver={e=>{if(dragRow)e.preventDefault();}} onDrop={onDrop(r)}>
     <div className="flex flex-col items-center text-[11px]">{canEdit&&r.kind!=='snapshot'&&<>
      <button type="button" aria-label={t('moveUp',{item:rowName(r)})} disabled={busy||index<=0} onClick={()=>moveRow(r.key,index-1)} className="leading-none disabled:opacity-30">▲</button>
      <span aria-hidden className="cursor-grab text-muted-foreground">⋮⋮</span>
      <button type="button" aria-label={t('moveDown',{item:rowName(r)})} disabled={busy} onClick={()=>moveRow(r.key,index+1)} className="leading-none disabled:opacity-30">▼</button></>}</div>
     <div className="min-w-0 leading-tight">
      <div className={`truncate text-[13px] font-semibold ${r.overdue?'text-red-700 dark:text-red-400':''} ${r.done?'line-through decoration-1':''}`} title={rowName(r)}>
       {r.kind==='step'?`${REWARD_ROUTE_STEPS.indexOf(r.stepKey!)+1}. `:''}{rowName(r)}</div>
      <div className="truncate text-[11.5px] text-muted-foreground">{r.kind==='step'?`${t('kinds.step')} · ${t(`steps.${r.stepKey}.what`)}`
       :r.kind==='snapshot'?t('snapshotHelp'):[t(`kinds.${r.kind}`),roleText(r.ownerRole),appliesText(r.applies)].filter(Boolean).join(' · ')}</div>
      {r.note&&<div className="truncate text-[11.5px] text-muted-foreground" title={r.note}>{r.note}</div>}
      {r.warnings.map(w=><div key={w} className="text-[11.5px] font-semibold text-amber-700 dark:text-amber-400">⚠ {t(`warnings.${w}`)}</div>)}
      {r.overdue&&<div className="text-[11.5px] font-semibold text-red-700 dark:text-red-400">{t('overdue')}</div>}
     </div>
     <div data-track className="relative h-7 rounded-md bg-muted/60">
      {g.today!==null&&<span className="absolute inset-y-0 z-10 w-0.5 bg-red-600/80" style={{left:`${g.today.toFixed(2)}%`}} title={t('today',{date:long(today)})}/>}
      {milestone?<span role="img" aria-label={`${rowName(r)} · ${long(r.from)}`} title={`${rowName(r)} · ${long(r.from)}`}
        onPointerDown={editable&&r.kind==='milestone'?onBarDown(r,'both'):undefined}
        className={`absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rotate-45 ${r.kind==='snapshot'?'bg-neutral-500':r.overdue?'bg-red-600':r.done?'bg-emerald-600':'bg-violet-600'} ${editable&&r.kind==='milestone'?'cursor-ew-resize touch-none':''}`}
        style={{left:`${bar.left.toFixed(2)}%`}}/>
       :<div className={`absolute top-0.5 bottom-0.5 rounded ${barTone(r)}`} style={{left:`${bar.left.toFixed(2)}%`,width:`${bar.width.toFixed(2)}%`}}
         title={t('barTitle',{from:long(r.from),to:long(r.to),days:r.days})}>
        <span className={`pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[11.5px] font-semibold ${bar.width<6?'left-full ml-5 text-foreground':'left-1/2 -translate-x-1/2 text-white dark:text-neutral-900'}`}>{t('days',{days:days(r.from,r.to)})}</span>
        {editable&&<><span role="presentation" title={t('dragStart')} onPointerDown={onBarDown(r,'from')} className="absolute -left-1.5 top-1/2 h-6 w-3 -translate-y-1/2 cursor-ew-resize touch-none rounded-sm border-2 border-neutral-700 bg-background dark:border-neutral-300"/>
         <span role="presentation" title={t('dragEnd')} onPointerDown={onBarDown(r,'to')} className="absolute -right-1.5 top-1/2 h-6 w-3 -translate-y-1/2 cursor-ew-resize touch-none rounded-sm border-2 border-neutral-700 bg-background dark:border-neutral-300"/></>}
       </div>}
     </div>
     <div className="grid grid-cols-[118px_118px_1fr] items-center gap-1">
      {editable?<>
       <input type="date" aria-label={t('startFor',{item:rowName(r)})} defaultValue={r.from} key={`${r.key}:from:${r.from}`} className={`${inputCls} h-8 tabular-nums`}
        onChange={e=>{const v=e.currentTarget.value;if(DAY.test(v)&&v>='2000-01-01')void commitDates(r,v,r.kind==='milestone'?v:r.to);}}/>
       {r.kind==='milestone'?<span/>:<input type="date" aria-label={t('endFor',{item:rowName(r)})} defaultValue={r.to} key={`${r.key}:to:${r.to}`} className={`${inputCls} h-8 tabular-nums`}
        onChange={e=>{const v=e.currentTarget.value;if(DAY.test(v)&&v>='2000-01-01')void commitDates(r,r.from,v);}}/>}
      </>:<><span className="font-mono text-[12.5px]">{long(r.from)}</span><span className="font-mono text-[12.5px]">{milestone?'':long(r.to)}</span></>}
      <div className="flex flex-wrap items-center justify-end gap-1 text-[12px]">
       {!milestone&&<span className="mr-1 tabular-nums text-muted-foreground">{t('days',{days:days(r.from,r.to)})}</span>}
       {canEdit&&r.kind==='step'&&<RowButton disabled={busy} onClick={()=>{setDraft(null);setRename({step:r.stepKey!,name:r.name??'',revision:r.revision});}}>{t('rename')}</RowButton>}
       {canEdit&&item&&<>
        <RowButton disabled={busy} onClick={()=>void run(()=>markTimelineItemDoneAction({cycleId,id:item.id,expectedRevision:item.revision,done:!item.doneAt}))}>{item.doneAt?t('markNotDone'):t('markDone')}</RowButton>
        <RowButton disabled={busy} onClick={()=>{setRename(null);setDraft(draftOf(item));}}>{t('edit')}</RowButton>
        <RowButton disabled={busy} onClick={()=>{setRename(null);setDraft(draftOf(item,true));}}>{t('duplicate')}</RowButton>
        <RowButton disabled={busy} onClick={()=>{if(window.confirm(t('deleteConfirm',{item:item.name??''})))void run(()=>deleteTimelineItemAction({cycleId,id:item.id,expectedRevision:item.revision}));}}>{t('delete')}</RowButton>
       </>}
       {!canEdit&&r.done&&<span className="text-emerald-700 dark:text-emerald-400">{t('done')}</span>}
      </div>
     </div>
    </div>;})}
  </div></div>
 </div>;
}

function RowButton({disabled,onClick,children}:{disabled:boolean;onClick:()=>void;children:string}){
 return<button type="button" disabled={disabled} onClick={onClick} className="rounded border border-input bg-background px-1.5 py-0.5 hover:bg-muted disabled:opacity-60">{children}</button>;
}

function ItemEditor({draft,setDraft,busy,onSave,onCancel,units,companies}:{draft:Draft;setDraft:(d:Draft)=>void;busy:boolean;onSave:()=>void;onCancel:()=>void;
 units:{id:string;name:string}[];companies:{id:string;name:string}[]}){
 const t=useTranslations('rewardOrganisation.route');
 const set=(patch:Partial<Draft>)=>setDraft({...draft,...patch});
 const choices=draft.mode==='units'?units:draft.mode==='companies'?companies:[];
 return<div className="grid gap-3 rounded-lg border border-border bg-muted/40 p-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="timeline-editor">
  <label className="grid gap-1 text-xs font-medium lg:col-span-2">{t('fields.name')}
   <input className={`${inputCls} h-8`} maxLength={120} value={draft.name} onChange={e=>set({name:e.currentTarget.value})}/></label>
  <label className="grid gap-1 text-xs font-medium">{t('fields.kind')}
   <select className={`${inputCls} h-8`} value={draft.kind} onChange={e=>set({kind:e.currentTarget.value==='milestone'?'milestone':'activity'})}>
    <option value="activity">{t('kinds.activity')}</option><option value="milestone">{t('kinds.milestone')}</option></select></label>
  <label className="grid gap-1 text-xs font-medium">{t('fields.owner')}
   <select className={`${inputCls} h-8`} value={draft.ownerRole} onChange={e=>set({ownerRole:(e.currentTarget.value||'') as Draft['ownerRole']})}>
    <option value="">{t('noOwner')}</option>{REWARD_TIMELINE_ROLES.map(r=><option key={r} value={r}>{t(`roles.${r}`)}</option>)}</select></label>
  <label className="grid gap-1 text-xs font-medium">{draft.kind==='milestone'?t('fields.date'):t('fields.start')}
   <input type="date" className={`${inputCls} h-8`} value={draft.start} onChange={e=>set({start:e.currentTarget.value})}/></label>
  {draft.kind==='activity'&&<label className="grid gap-1 text-xs font-medium">{t('fields.end')}
   <input type="date" className={`${inputCls} h-8`} value={draft.end} onChange={e=>set({end:e.currentTarget.value})}/></label>}
  <label className="grid gap-1 text-xs font-medium">{t('fields.applies')}
   <select className={`${inputCls} h-8`} value={draft.mode} onChange={e=>set({mode:e.currentTarget.value as Draft['mode'],ids:[]})}>
    <option value="all">{t('appliesAll')}</option><option value="units">{t('appliesUnits')}</option><option value="companies">{t('appliesCompanies')}</option></select></label>
  {choices.length>0&&<label className="grid gap-1 text-xs font-medium">{draft.mode==='units'?t('appliesUnits'):t('appliesCompanies')}
   <select multiple className={`${inputCls} h-24`} value={draft.ids} onChange={e=>set({ids:[...e.currentTarget.selectedOptions].map(o=>o.value).slice(0,100)})}>
    {choices.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
  <label className="grid gap-1 text-xs font-medium sm:col-span-2 lg:col-span-4">{t('fields.note')}
   <input className={`${inputCls} h-8`} maxLength={500} value={draft.note} onChange={e=>set({note:e.currentTarget.value})}/></label>
  <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
   <Button type="button" size="sm" disabled={busy} onClick={onSave}>{draft.id?t('save'):t('addSave')}</Button>
   <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>{t('cancel')}</Button>
   <span className="text-xs text-muted-foreground">{t('ownerHelp')}</span>
  </div>
 </div>;
}
