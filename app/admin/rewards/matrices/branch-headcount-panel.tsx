'use client';
/** Board 6035dd7a — the side panel behind a headcount on the Branch performance rating table: the people counted for a
 * branch (or the untagged people, or those whose Data Centre value names another company's branch), with name, job
 * grade, segment and whether they are bonus-eligible (and why not), and where their YER Branch came from. One keyset
 * page at a time (branchHeadcountPeopleAction, one statement). Names follow the Data Centre YER Branch list's rules;
 * anyone else who can open the table sees the numbers only. */
import {useEffect,useState} from 'react';
import {useTranslations} from 'next-intl';
import {Button} from '@/components/ui';
import type {RewardBranchHeadcountKind,RewardBranchHeadcountPage,RewardBranchHeadcountPerson} from '@/packs/rewards/branch-ratings';
import {branchHeadcountPeopleAction} from './branch-rating-actions';

export type HeadcountPanelTarget={kind:RewardBranchHeadcountKind;branchId:string|null;label:string;company:string|null;count:number};
const day=(iso:string)=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso.slice(0,10)}T00:00:00Z`));
const SEGMENTS=['Sales','Non-sales','Non-exec'] as const;

export function BranchHeadcountPanel({year,target,onClose}:{year:number;target:HeadcountPanelTarget;onClose:()=>void}){
 const t=useTranslations('rewardBranchRatings');
 const [page,setPage]=useState<RewardBranchHeadcountPage|null>(null),[rows,setRows]=useState<RewardBranchHeadcountPerson[]>([]);
 const [state,setState]=useState<'loading'|'ready'|'numbers'|'error'>('loading'),[error,setError]=useState('');
 async function load(after:[string,string,string]|null){
  setState('loading');setError('');
  try{
   const r=await branchHeadcountPeopleAction(year,target.kind,target.branchId,after);
   if(!r.ok){setError(r.error);setState('error');return;}
   if(!r.value){setState('numbers');return;}
   setPage(r.value);setRows(list=>after?[...list,...r.value!.rows]:r.value!.rows);setState('ready');
  }catch{setError(t('errors.failed'));setState('error');}
 }
 // The panel reads its first page when it opens for a target (the parent remounts it for another target).
 useEffect(()=>{void load(null);},[]);
 useEffect(()=>{const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};window.addEventListener('keydown',esc);return()=>window.removeEventListener('keydown',esc);},[onClose]);
 const title=target.kind==='branch'?t('panel.title',{branch:target.label,count:target.count}):target.kind==='untagged'?t('panel.untaggedTitle',{count:target.count}):t('panel.crossTitle',{count:target.count});
 const segment=(s:string|null)=>s&&(SEGMENTS as readonly string[]).includes(s)?t(`yer.segments.${s as typeof SEGMENTS[number]}`):'—';
 const eligible=(r:RewardBranchHeadcountPerson)=>r.eligible===null?<span className="text-muted-foreground">—</span>
  :<><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.eligible?'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300':'bg-muted text-foreground'}`}>{r.eligible?t('panel.yes'):t('panel.no')}</span>
   {!r.eligible&&r.reason&&<span className="mt-1 block text-xs text-muted-foreground">{t(`panel.reasons.${r.reason}`)}</span>}</>;
 const last=rows.at(-1);
 return<div className="fixed inset-0 z-50 flex justify-end bg-black/20" data-branch-headcount-panel onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
  <aside role="dialog" aria-modal="true" aria-label={title} className="flex h-full w-full max-w-xl flex-col gap-3 overflow-y-auto border-l border-border bg-card p-5 shadow-xl">
   <div className="flex items-start justify-between gap-3">
    <div><h3 className="text-base font-semibold">{title}</h3>
     {page&&<p className="text-sm text-muted-foreground">{[target.company,page.provisional?t('panel.asAtProvisional',{date:day(page.refDate)}):t('panel.asAt',{date:day(page.refDate)})].filter(Boolean).join(' · ')}</p>}</div>
    <Button type="button" variant="ghost" onClick={onClose}>{t('panel.close')}</Button>
   </div>
   {state==='numbers'&&<p className="rounded-md bg-muted px-3 py-2 text-sm" data-branch-panel-numbers>{t('panel.numbersOnly')}</p>}
   {state==='error'&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   {rows.length>0&&<table className="w-full text-sm">
    <thead><tr className="border-b border-border text-left text-xs uppercase tracking-[0.08em] text-muted-foreground">
     {[t('panel.name'),t('panel.grade'),t('panel.segment'),t('panel.eligible')].map(c=><th key={c} scope="col" className="px-2 py-2">{c}</th>)}</tr></thead>
    <tbody className="divide-y divide-border">{rows.map(r=><tr key={r.employmentId} data-panel-person={r.employeeCode||r.employmentId}>
     <td className="px-2 py-2"><span className="block">{r.name}</span><span className="text-xs text-muted-foreground">{[r.employeeCode,target.kind!=='branch'?r.company:null].filter(Boolean).join(' · ')}</span>
      {r.source==='employee_record'&&<span className="block text-xs text-muted-foreground">{t('panel.fromRecord')}</span>}
      {target.kind==='cross'&&r.branchCode&&<span className="block text-xs text-red-700 dark:text-red-300">{t('panel.crossBranch',{code:r.branchCode})}</span>}</td>
     <td className="px-2 py-2">{r.grade??'—'}</td><td className="px-2 py-2">{segment(r.segment)}</td><td className="px-2 py-2">{eligible(r)}</td></tr>)}</tbody></table>}
   {state==='ready'&&!rows.length&&<p className="text-sm text-muted-foreground">{t('panel.none')}</p>}
   {state==='loading'&&<p role="status" className="text-sm">{t('working')}</p>}
   {page&&page.more&&last&&state!=='loading'&&<p className="text-sm">{t('panel.moreCount',{count:Math.max(0,page.total-rows.length)})} · <button type="button" className="font-semibold text-primary" onClick={()=>void load(last.key)}>{t('panel.more')}</button></p>}
   {page&&page.total<target.count&&target.kind==='branch'&&<p className="text-xs text-muted-foreground">{t('panel.scoped',{shown:page.total,count:target.count})}</p>}
   <p className="mt-auto text-xs text-muted-foreground">{t('panel.namesOnly')}</p>
  </aside>
 </div>;
}
