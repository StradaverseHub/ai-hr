'use client';
import { ExportDownloadLink } from '@/components/export-download-link';
import { useState } from 'react';
import { useLocale,useTranslations } from 'next-intl';
import type { getAssessmentProgress,getAssessmentAssessorProgress } from '@/packs/performance/service';
import { filterProgressRows,groupProgress,progressPersonRow,progressStages,type ProgressLevel,type ProgressModule } from '@/packs/performance/onehr/progress-model';
import { Button,Card,Field,inputCls } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
type Person={key:string;name:string;code:string|null;href:string|null};
export function ProgressTable({assessment,assessors,initial,fixed=false,f360=null}:{f360?:string[]|null;fixed?:boolean;initial?:{kind:'assessments'|'assessors';group:string;company:string};assessment:Awaited<ReturnType<typeof getAssessmentProgress>>;assessors:Awaited<ReturnType<typeof getAssessmentAssessorProgress>>}){
 const t=useTranslations('onehr'),locale=useLocale();
 const [kind,setKind]=useState<'assessments'|'assessors'>(initial?.kind??'assessments'),[view,setView]=useState<'group'|'person'>('group'),[module,setModule]=useState<ProgressModule>(assessment.filter.module),[state,setState]=useState('notdone'),[q,setQ]=useState(''),[company,setCompany]=useState(initial?.company??''),[department,setDepartment]=useState(''),[group,setGroup]=useState(initial?.group??''),[page,setPage]=useState(0),[open,setOpen]=useState<{title:string;people:Person[]}|null>(null);
 const byGroup=kind==='assessments'&&view==='group';
 const place={module,kind:assessment.kind,businessGroup:group,company,department};
 // By group counts everyone in the place picked; By person also narrows by search and status.
 const placed=filterProgressRows(assessment.rows,{...place,state:'all'});
 const searched=filterProgressRows(assessment.rows,{...place,q,state:'all'});
 const rows=filterProgressRows(assessment.rows,{...place,q,state});
 const raters=assessors.filter(r=>(!q||[r.name,r.code,r.company,r.department].some(s=>s?.toLocaleLowerCase().includes(q.toLocaleLowerCase())))&&(!company||r.company===company)&&(!department||r.department===department)&&(!group||r.group===group));
 const raterRows=raters.filter(r=>state==='all'||(state==='notdone'?r.state!=='done':r.state===state));
 const total=kind==='assessments'?rows.length:raterRows.length,pages=Math.max(1,Math.ceil(total/50)),current=Math.min(page,pages-1);
 const status=(label:string)=>t(`progressAdmin.labels.${label}`);
 const person=(r:typeof assessment.rows[number]):Person=>({key:r.reviewId,name:r.name,code:r.code,href:`/performance/review/${r.reviewId}`});
 const count=(n:number,title:string,people:Person[])=>n?<button type="button" className="text-primary underline tabular-nums" onClick={()=>setOpen({title,people})}>{n}</button>:<span className="tabular-nums">0</span>;
 // The level one down from the place picked; a reader with one group starts at its companies.
 const level:ProgressLevel=company?'department':group||new Set(placed.map(r=>r.group)).size<=1?'company':'group';
 const grouped=groupProgress(placed,module,assessment.kind,level);
 const steps=grouped.total.steps.map(s=>t(`progressAdmin.steps.${s.key}`));
 const params=new URLSearchParams({kind,module,state:byGroup?'all':state,q:byGroup?'':q,company,department,businessGroup:group});if(kind==='assessments'&&company){const selected=assessment.rows.find(r=>r.company===company);if(selected)params.set('companyId',selected.companyId);}
 const exportHref=`/performance/${assessment.cycle.id}/progress/export?${params}`;
 const open360=new Set(f360??[]);
 const all=kind==='assessments'?assessment.rows:assessors;
 const stateOptions=kind==='assessments'?progressStages(module,assessment.kind):['pending','active','done'];
 const optionLabel=(s:string)=>s==='all'||s==='notdone'||kind==='assessors'?t(`progressAdmin.states.${s}`):status(s);
 const head=(keys:string[])=><thead><tr>{keys.map(k=><th className="whitespace-nowrap p-3" key={k}>{t(k)}</th>)}</tr></thead>;
 const table=(children:React.ReactNode)=><div className="overflow-x-auto"><table className="w-full text-left text-sm">{children}</table></div>;
 const groupRow=(g:typeof grouped.total,name:string,key:string,strong=false)=><tr key={key} className={strong?'font-semibold':undefined}><td className="p-3">{name}</td><td className="p-3">{count(g.people.length,name,g.people.map(person))}</td>{g.steps.map((s,i)=><td className="whitespace-nowrap p-3" key={s.key}>{count(s.people.length,`${name} · ${steps[i]}`,s.people.map(person))} <span className="text-muted-foreground">({Math.round(100*s.people.length/(g.people.length||1))}%)</span></td>)}<td className="p-3">{count(g.notYet.length,`${name} · ${t('progressAdmin.notYet')}`,g.notYet.map(person))}</td></tr>;
 return <Card className="space-y-4 p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">{t('progressAdmin.title')}</h2><ExportDownloadLink className="text-sm text-primary underline" href={exportHref}>{t(kind==='assessments'?'progressAdmin.export':'progressAdmin.exportCsv')}</ExportDownloadLink></div>
  {f360&&<div className="flex flex-wrap gap-4">{(['responses','results'] as const).map(k=><ExportDownloadLink key={k} className="text-sm text-primary underline" href={`/performance/onehr/f360/export/${assessment.cycle.id}/${k}`}>{k==='responses'?'360 responses (Excel)':'360 results (Excel)'}</ExportDownloadLink>)}</div>}
  <p className="max-w-3xl text-sm text-muted-foreground">{t('progressAdmin.help')}</p>
  {!fixed&&<div className="flex flex-wrap gap-2" role="group" aria-label={t('progressAdmin.title')}>{(['assessments','assessors'] as const).map(k=><Button key={k} type="button" variant="secondary" aria-pressed={kind===k} onClick={()=>{setKind(k);setState('notdone');setPage(0);}}>{t(`progressAdmin.${k}`)}</Button>)}</div>}
  {kind==='assessments'&&<div className="flex flex-wrap gap-2" role="group" aria-label={t('progressAdmin.title')}>{(['group','person'] as const).map(v=><Button key={v} type="button" variant="secondary" aria-pressed={view===v} onClick={()=>{setView(v);setPage(0);}}>{t(v==='group'?'progressAdmin.byGroup':'progressAdmin.byPerson')}</Button>)}</div>}
  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
   {kind==='assessments'&&!fixed&&<Field label={t('progressAdmin.module')}><select aria-label={t('progressAdmin.module')} value={module} onChange={e=>{setModule(e.target.value as ProgressModule);setState('notdone');setPage(0);}} className={inputCls}>{assessment.availableModules.map(m=><option key={m} value={m}>{t(`progressAdmin.modules.${m}`)}</option>)}</select></Field>}
   {!byGroup&&<><Field label={t('progressAdmin.search')}><input aria-label={t('progressAdmin.search')} value={q} onChange={e=>{setQ(e.target.value);setPage(0);}} className={inputCls}/></Field>
   <Field label={t('progressAdmin.state')}><select aria-label={t('progressAdmin.state')} value={state} onChange={e=>{setState(e.target.value);setPage(0);}} className={inputCls}>{['notdone','all',...stateOptions].map(s=><option key={s} value={s}>{optionLabel(s)}</option>)}</select></Field></>}
   {([{key:'businessGroup',value:group,set:setGroup,values:all.map(r=>r.group)},{key:'company',value:company,set:setCompany,values:all.map(r=>r.company)},{key:'department',value:department,set:setDepartment,values:all.map(r=>r.department)}] as const).map(f=><Field key={f.key} label={t(`progressAdmin.${f.key}`)}><select aria-label={t(`progressAdmin.${f.key}`)} value={f.value} onChange={e=>{f.set(e.target.value);setPage(0);}} className={inputCls}><option value="">{t('progressAdmin.states.all')}</option>{[...new Set(f.values)].filter(Boolean).sort().map(v=><option key={v} value={v}>{v}</option>)}</select></Field>)}
  </div>
  {kind==='assessments'?<div className="flex flex-wrap gap-5 text-sm">{progressStages(module,assessment.kind).map(s=>{const people=(byGroup?placed:searched).filter(r=>r.cells[module]!.label===s);return <p key={s}>{status(s)} <b className="ml-2">{count(people.length,status(s),people.map(person))}</b></p>;})}</div>
  :<div className="flex flex-wrap gap-5 text-sm">{(['pending','active','done'] as const).map(s=>{const people=raters.filter(r=>r.state===s);return <p key={s}>{t(`progressAdmin.states.${s}`)} <b className="ml-2">{count(people.length,t(`progressAdmin.states.${s}`),people.map(r=>({key:r.employmentId,name:r.name,code:r.code,href:null})))}</b></p>;})}</div>}
  {byGroup?(!grouped.total.people.length?<p className="py-4 text-sm text-muted-foreground">{t('progressAdmin.empty')}</p>:<>
    {grouped.behind&&<p className="text-sm text-muted-foreground">{t('progressAdmin.behind',{name:grouped.behind.name||t('progressAdmin.noneOnFile'),count:grouped.behind.notYet.length})}</p>}
    {table(<><thead><tr><th className="whitespace-nowrap p-3">{t(`progressAdmin.${level==='group'?'businessGroup':level}`)}</th><th className="whitespace-nowrap p-3">{t('progressAdmin.people')}</th>{steps.map(s=><th className="whitespace-nowrap p-3" key={s}>{s}</th>)}<th className="whitespace-nowrap p-3">{t('progressAdmin.notYet')}</th></tr></thead><tbody className="divide-y divide-border">{grouped.groups.map(g=>groupRow(g,g.name||t('progressAdmin.noneOnFile'),`g:${g.name}`))}{groupRow(grouped.total,t('progressAdmin.allRows'),'total',true)}</tbody></>)}
   </>)
  :<>{!total?<p className="py-4 text-sm text-muted-foreground">{t('progressAdmin.empty')}</p>:kind==='assessments'?table(<>{head(['progressAdmin.employeeId','progressAdmin.name','progressAdmin.businessGroup','progressAdmin.company','progressAdmin.department','progressAdmin.jobGrade','progressAdmin.jobTitle','progressAdmin.manager','progressAdmin.state','progressAdmin.detail','progressAdmin.lastChange'])}<tbody className="divide-y divide-border">{rows.slice(current*50,(current+1)*50).map(r=><tr key={r.reviewId}>{progressPersonRow(r,module,status).map((value,i)=><td className="p-3" key={i}>{i===1?<><a className="text-primary underline" href={`/performance/review/${r.reviewId}`}>{value}</a>{open360.has(r.reviewId)&&<a className="ml-3 text-xs text-primary underline" href={`/performance/onehr/f360/${r.reviewId}`}>360</a>}</>:value||'—'}</td>)}</tr>)}</tbody></>)
   :table(<>{head(['employee','progressAdmin.company','progressAdmin.department','progressAdmin.state','progressAdmin.assigned','progressAdmin.lastLogin'])}<tbody className="divide-y divide-border">{raterRows.slice(current*50,(current+1)*50).map(r=><tr key={r.employmentId}><td className="p-3">{r.name}<span className="mt-1 block text-xs text-muted-foreground">{r.code??'—'}</span></td><td className="p-3">{r.company}</td><td className="p-3">{r.department||'—'}</td><td className="p-3">{t(`progressAdmin.states.${r.state}`)}</td><td className="p-3 tabular-nums">{`${r.done} / ${r.assigned}`}</td><td className="whitespace-nowrap p-3">{r.lastLogin?new Intl.DateTimeFormat(locale,{timeZone:'Asia/Kuala_Lumpur',dateStyle:'medium',timeStyle:'short'}).format(new Date(r.lastLogin)):t('progressAdmin.noLogin')}</td></tr>)}</tbody></>)}
  <div className="flex items-center justify-between gap-3 text-sm"><span>{t('progressAdmin.page',{page:current+1,pages,total})}</span><div className="flex gap-2"><Button type="button" variant="secondary" disabled={current===0} onClick={()=>setPage(current-1)}>{t('participants.previous')}</Button><Button type="button" variant="secondary" disabled={current+1>=pages} onClick={()=>setPage(current+1)}>{t('participants.next')}</Button></div></div></>}
  {open&&<Drawer open onOpenChange={()=>setOpen(null)} title={open.title}><ul className="divide-y divide-border text-sm">{open.people.map(p=><li className="py-2" key={p.key}>{p.href?<a className="text-primary underline" href={p.href}>{p.name}</a>:p.name}<span className="block text-xs text-muted-foreground">{p.code??'—'}</span></li>)}</ul></Drawer>}
 </Card>;
}
