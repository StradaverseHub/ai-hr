'use client';
import {useState,useTransition} from 'react';
import {useTranslations} from 'next-intl';
import {performanceGuideExportAction,performanceGuideReportAction} from '../onehr-actions';
import type {PerformanceGuidePlace,PerformanceGuideReport} from '@/packs/performance/onehr/guide-service';
import {Button,Field,inputCls} from '@/components/ui';

type Filter={companyId:string;businessGroup:string;department:string};
const EVERYONE:Filter={companyId:'',businessGroup:'',department:''};
const when=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',dateStyle:'medium',timeStyle:'short'});
/** One choice each, with its people counted, in the order the log sends them. */
function choices(places:PerformanceGuidePlace[],value:(p:PerformanceGuidePlace)=>string,name:(p:PerformanceGuidePlace)=>string){
 const all=new Map<string,{name:string;people:number}>();
 for(const p of places){const had=all.get(value(p));if(value(p))all.set(value(p),{name:name(p),people:(had?.people??0)+p.people});}
 return [...all].map(([key,c])=>({key,label:`${c.name} (${c.people})`}));
}

/** Ask OneHR questions, the super admin's: this week's counts, then the questions it could not answer. Never who asked.
 * Picked in order, as in OneHR: business group, then its unit, then its department. */
export function PerformanceGuideReportPanel(){
 const t=useTranslations('onehr.ask'),[report,setReport]=useState<PerformanceGuideReport|null>(null),[error,setError]=useState(''),[filter,setFilter]=useState(EVERYONE),[pending,start]=useTransition();
 const sent=(f:Filter)=>Object.fromEntries(Object.entries(f).filter(([,v])=>v));
 function load(next:Filter){setFilter(next);start(async()=>{setError('');const r=await performanceGuideReportAction(sent(next));if('error'in r){setReport(null);setError(r.error??t('noMatches'));}else setReport(r);});}
 function download(){start(async()=>{setError('');const r=await performanceGuideExportAction(sent(filter));if('error'in r){setError(r.error??t('noMatches'));return;}const url=URL.createObjectURL(new Blob([new Uint8Array(r.bytes)],{type:r.type})),a=document.createElement('a');a.href=url;a.download=r.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});}
 const pick=(label:string,value:string,all:string,options:{key:string;label:string}[],set:(v:string)=>void)=><Field label={label}><select aria-label={label} disabled={pending} className={inputCls} value={value} onChange={e=>set(e.target.value)}><option value="">{all}</option>{options.map(o=><option key={o.key} value={o.key}>{o.label}</option>)}</select></Field>;
 const places=report?.places??[],inGroup=places.filter(p=>p.businessGroup===filter.businessGroup),inUnit=inGroup.filter(p=>p.companyId===filter.companyId),unit=inUnit[0]?.company??'';
 const week=report?.week,total=week?week.answered+week.unanswered+week.declined:0;
 const tiles=week?[
  {key:'asked',n:total,note:t('askedNote',{count:week.people})},
  {key:'unanswered',n:week.unanswered,note:week.unanswered?t('unansweredNote',{percent:Math.round(100*week.unanswered/total)}):t('unansweredNone')},
  {key:'declined',n:week.declined,note:t('declinedNote')},
 ] as const:[];
 return <details className="rounded-lg border border-border bg-card p-5" onToggle={e=>{if(e.currentTarget.open&&!report&&!pending)load(filter);}}><summary className="cursor-pointer font-semibold">{t('reportTitle')}</summary><div className="mt-4 space-y-4" aria-busy={pending}><p className="max-w-3xl text-sm text-muted-foreground">{t('reportHelp')}</p>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {report&&<>
   <dl className="grid gap-3 sm:grid-cols-3">{tiles.map(k=><div key={k.key} className="rounded-md border border-border p-3"><dt className="text-xs text-muted-foreground">{t(k.key)}</dt><dd className="text-xl font-semibold tabular-nums">{k.n}</dd><dd className="text-xs text-muted-foreground">{k.note}</dd></div>)}</dl>
   <div className="grid gap-3 sm:grid-cols-3">
    {pick(t('businessGroup'),filter.businessGroup,t('all'),choices(places,p=>p.businessGroup,p=>p.businessGroup),v=>load({...EVERYONE,businessGroup:v}))}
    {filter.businessGroup&&pick(t('company'),filter.companyId,t('allOf',{name:filter.businessGroup}),choices(inGroup,p=>p.companyId,p=>p.company),v=>load({...filter,companyId:v,department:''}))}
    {filter.companyId&&pick(t('department'),filter.department,t('allOf',{name:unit}),choices(inUnit,p=>p.department,p=>p.department),v=>load({...filter,department:v}))}
   </div>
   <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-sm font-semibold">{t('listTitle')}</h3><Button type="button" disabled={pending} onClick={download}>{t('download')}</Button></div>
   {!report.rows.length?<p className="text-sm text-muted-foreground">{t(filter.businessGroup?'emptyChoice':'empty')}</p>
   :<div className="max-h-96 overflow-auto"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-card"><tr>{[t('when'),t('questionCol'),t('businessGroup'),t('place')].map(h=><th key={h} className="whitespace-nowrap p-3">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-border">{report.rows.map((r,i)=><tr key={i} className="align-top"><td className="whitespace-nowrap p-3">{when.format(new Date(r.at))}</td><td className="min-w-64 break-words p-3">{r.question}</td><td className="p-3">{r.businessGroup||'—'}</td><td className="p-3">{[r.company,r.department].filter(Boolean).join(' · ')||'—'}</td></tr>)}</tbody></table></div>}
  </>}
 </div></details>;
}
