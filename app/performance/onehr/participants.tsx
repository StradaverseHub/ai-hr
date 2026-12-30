'use client';
import { useState } from 'react';
import { Button, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { onehrCycleAction } from '../onehr-actions';
import { participantList, type ParticipantShow } from '@/packs/performance/onehr/participation-model';
import type { assessmentParticipantsTx } from '@/packs/performance/service';
type Participant=Awaited<ReturnType<typeof assessmentParticipantsTx>>[number];
export function AssessmentParticipants({cycleId,cycleName,revision,minJobGrade,maySetMinJobGrade,participants,frozenEmploymentIds,labels,returnTo}:{cycleId:string;cycleName:string;revision:number;minJobGrade:number|null;maySetMinJobGrade:boolean;participants:Participant[];frozenEmploymentIds:string[];labels:Record<string,string>;returnTo?:string}){
 const [query,setQuery]=useState(''),[show,setShow]=useState<ParticipantShow>('out'),[page,setPage]=useState(0);
 const list=participantList(participants,show);
 const filtered=list.rows.filter(p=>p.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
 const pages=Math.max(1,Math.ceil(filtered.length/50)),current=Math.min(page,pages-1);
 const shows=(['out','moved','changed','below','gradeh','unit','all'] as const).filter(k=>['out','changed','all'].includes(k)||list.counts[k]>0||k===show);
 const act=(p:Participant,mode:'add'|'remove'|'clear',word:string=mode,confirm?:string)=>{
  const key=confirm??{add:'confirmAdd',remove:'confirmRemove',clear:'confirmClear'}[mode];
  return <form action={onehrCycleAction}><input type="hidden" name="cycleId" value={cycleId}/>{returnTo&&<input type="hidden" name="returnTo" value={returnTo}/>}<input type="hidden" name="revision" value={revision}/><input type="hidden" name="employmentId" value={p.employmentId}/><input type="hidden" name="participantRevision" value={p.revision??''}/><input type="hidden" name="action" value="participation"/><input type="hidden" name="mode" value={mode}/>
   <ConfirmSubmit title={labels[`${key}Title`]} description={labels[key].replace(/\{(who|cycle)\}/g,(_,k)=>k==='who'?p.name:cycleName)} confirmLabel={labels[word]} disabled={frozenEmploymentIds.includes(p.employmentId)} variant={word==='clear'?'ghost':'secondary'}>{labels[word]}</ConfirmSubmit></form>;
 };
 return <details className="space-y-4"><summary className="cursor-pointer font-semibold">{labels.title} ({list.takingPart}/{participants.length})</summary><p className="text-sm text-muted-foreground">{labels.help}</p>
  {maySetMinJobGrade&&<form action={onehrCycleAction} className="flex flex-wrap items-end justify-end gap-2"><input type="hidden" name="cycleId" value={cycleId}/>{returnTo&&<input type="hidden" name="returnTo" value={returnTo}/>}<input type="hidden" name="revision" value={revision}/><input type="hidden" name="action" value="min-grade"/><label className="text-sm">{labels.minGrade}<input key={minJobGrade??''} name="minJobGrade" type="number" min={1} max={40} defaultValue={minJobGrade??''} placeholder={labels.everyone} className={inputCls}/></label><ConfirmSubmit title={labels.confirmMinGradeTitle} description={labels.confirmMinGrade.replace('{cycle}',cycleName)} confirmLabel={labels.changeIt} variant="secondary">{labels.changeIt}</ConfirmSubmit></form>}
  <div className="flex flex-wrap gap-3"><input aria-label={labels.search} placeholder={labels.search} value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}} className={inputCls}/><select aria-label={labels.filter} value={show} onChange={e=>{setShow(e.target.value as ParticipantShow);setPage(0);}} className={inputCls}>{shows.map(k=><option key={k} value={k}>{labels[k].replace('{grade}',String(minJobGrade??''))} ({list.counts[k]})</option>)}</select></div>
  <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-3">{labels.employee}</th><th className="p-3">{labels.status}</th><th className="p-3 text-right">{labels.actions}</th></tr></thead><tbody className="divide-y divide-border">{filtered.slice(current*50,(current+1)*50).map(p=><tr key={p.employmentId}><td className="p-3">{p.name}</td><td className="p-3">{labels[p.reason]}{p.moved&&<span className="block text-xs text-muted-foreground">{labels[p.moved==='in'?'movedIn':'movedOut']}</span>}{!p.hasReview&&<span className="block text-xs text-muted-foreground">{labels.noReview}</span>}</td><td className="p-3">{p.reason!=='grade_h'&&p.reason!=='unit_out'&&<div className="flex flex-wrap justify-end gap-2">{p.override&&act(p,'clear')}{p.takingPart&&!p.override&&!p.hasReview&&act(p,'clear','createReview','confirmCreate')}{p.reason!=='below_min_grade'&&act(p,p.takingPart?'remove':'add')}</div>}</td></tr>)}</tbody></table></div>
  {!filtered.length&&<p className="text-sm text-muted-foreground">{labels.empty}</p>}{pages>1&&<div className="flex items-center justify-between"><Button variant="ghost" disabled={current===0} onClick={()=>setPage(current-1)}>{labels.previous}</Button><span className="text-sm">{current+1}/{pages}</span><Button variant="ghost" disabled={current>=pages-1} onClick={()=>setPage(current+1)}>{labels.next}</Button></div>}
 </details>;
}
