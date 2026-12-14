'use client';
/** Board 27025296 — Organisation & route › Companies as one editable grid: every listed company under its Business
 * Unit (read only here, owned by the Organization page), Company CEO and BU CEO picked from active employees (name or
 * employee ID, position and ID underneath), PAT target and achieved in ringgit and sen with the achievement % worked
 * out to 2 decimals, and the bonus structure. Changed cells stay highlighted until "Save changes (n)" saves them all
 * together (one owner call, packs/rewards/organisation.ts saveRewardOrgGrid) or Discard drops them. A BU CEO applies to
 * every company of its Business Unit, so picking it on one row changes them all. A PAT change that reaches a review
 * already on its approval route asks for a reason first. Search, the Business Unit filter and "Missing only" filter the
 * rows already read (the page read is one bounded statement). */
import Link from 'next/link';
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {Button,inputCls} from '@/components/ui';
import {rewardFormatRinggit,rewardOrgGridChangedCells,rewardOrgGridPayload,rewardParseRinggit,rewardPatAchievement,
 type RewardOrgGridEdit,type RewardOrgGridRow} from '@/packs/rewards/organisation-model';
import {saveOrgGridAction,searchOrgEmployeesAction} from './actions';

export type GridPerson={employmentId:string;name:string;code:string|null;position:string|null};
export type GridSeat=GridPerson&{revision:string|null;attention:'inactive'|'moved'|null};
export type GridCompany={companyId:string;company:string;businessUnitId:string|null;businessUnit:string|null;bu:GridSeat|null;bg:GridSeat|null;
 targetCents:number|null;achievedCents:number|null;forecastCents:number|null;targetMonthsBp:number;patRevision:number;
 structure:'standard'|'branch';structureRevision:number;reviewStructure:'standard'|'branch'|null};
type Review={digest:string;lines:{label:string;before:string|null;after:string|null}[];affected:{label:string;stage:string}[]};

const changedCls='border-amber-400 bg-amber-50 dark:border-amber-600 dark:bg-amber-950/40';
const NONE='__none__';

export function OrgCompaniesGrid({cycleId,year,canEdit,patVisible,companies,extras,organizationHref,patHref}:{
 cycleId:string;year:number;canEdit:boolean;patVisible:boolean;companies:GridCompany[];extras:Record<string,ReactNode>;organizationHref:string;patHref:string;
}){
 const t=useTranslations('rewardOrganisation'),router=useRouter();
 const [edits,setEdits]=useState<Record<string,RewardOrgGridEdit>>({});
 const [texts,setTexts]=useState<Record<string,string>>({});
 const [picked,setPicked]=useState<Record<string,GridPerson>>({});
 const [query,setQuery]=useState(''),[unit,setUnit]=useState(''),[missingOnly,setMissingOnly]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[review,setReview]=useState<Review|null>(null),[reason,setReason]=useState('');
 const rows:RewardOrgGridRow[]=useMemo(()=>companies.map(c=>({companyId:c.companyId,businessUnitId:c.businessUnitId,
  bu:{employmentId:c.bu?.employmentId??null,revision:c.bu?.revision??null},bg:{employmentId:c.bg?.employmentId??null,revision:c.bg?.revision??null},
  targetCents:c.targetCents,achievedCents:c.achievedCents,forecastCents:c.forecastCents,targetMonthsBp:c.targetMonthsBp,patRevision:c.patRevision,
  structure:c.structure,structureRevision:c.structureRevision})),[companies]);
 const count=rewardOrgGridChangedCells(rows,edits);
 const invalid=Object.entries(texts).some(([,v])=>rewardParseRinggit(v)==='invalid');
 const dirty=count>0||Object.keys(texts).length>0;
 const dirtyRef=useRef(dirty);dirtyRef.current=dirty;
 useEffect(()=>{
  const guard=(e:BeforeUnloadEvent)=>{if(dirtyRef.current){e.preventDefault();e.returnValue='';}};
  window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);
 },[]);
 const person=(id:string|null|undefined,saved:GridSeat|null):GridPerson|null=>id==null?null:picked[id]??(saved?.employmentId===id?saved:null);
 const value=<K extends keyof RewardOrgGridEdit>(c:GridCompany,key:K,saved:RewardOrgGridEdit[K]):RewardOrgGridEdit[K]=>{const e=edits[c.companyId];return e&&key in e?e[key]:saved;};
 const edit=(ids:string[],patch:RewardOrgGridEdit)=>{setError(null);setEdits(prev=>{const next={...prev};for(const id of ids)next[id]={...next[id],...patch};return next;});};
 const unitCompanies=(id:string|null)=>id?companies.filter(c=>c.businessUnitId===id).map(c=>c.companyId):[];
 const isChanged=(c:GridCompany,key:keyof RewardOrgGridEdit)=>{
  const e=edits[c.companyId];if(!e||!(key in e))return false;
  const saved=key==='bu'?c.bu?.employmentId??null:key==='bg'?c.bg?.employmentId??null:key==='target'?c.targetCents:key==='achieved'?c.achievedCents:c.structure;
  return e[key]!==saved;
 };
 const missing=(c:GridCompany)=>{
  const target=value(c,'target',c.targetCents),bu=value(c,'bu',c.bu?.employmentId??null),bg=value(c,'bg',c.bg?.employmentId??null);
  return !c.businessUnitId||!bu||!bg||(patVisible&&!(target&&target>0))||!!c.bu?.attention||!!c.bg?.attention;
 };
 const needAttention=companies.filter(missing).length;
 const units=useMemo(()=>{const m=new Map<string,string>();for(const c of companies)if(c.businessUnitId)m.set(c.businessUnitId,c.businessUnit??'');return [...m].sort((a,b)=>a[1].localeCompare(b[1]));},[companies]);
 const q=query.trim().toLowerCase();
 const shown=companies.filter(c=>{
  if(unit===NONE?c.businessUnitId:unit&&c.businessUnitId!==unit)return false;
  if(missingOnly&&!missing(c))return false;
  if(!q)return true;
  const people=[person(value(c,'bu',c.bu?.employmentId??null),c.bu),person(value(c,'bg',c.bg?.employmentId??null),c.bg)];
  return [c.company,...people.flatMap(p=>p?[p.name,p.code??'']:[])].some(v=>v.toLowerCase().includes(q));
 });
 const groups:{id:string|null;name:string|null;companies:GridCompany[]}[]=[];
 for(const c of shown){const last=groups[groups.length-1];if(last&&last.id===c.businessUnitId)last.companies.push(c);else groups.push({id:c.businessUnitId,name:c.businessUnit,companies:[c]});}
 const discard=()=>{setEdits({});setTexts({});setPicked({});setError(null);setReview(null);setReason('');};
 // After a save the edits stay shown until the redrawn page brings the saved values (no flash of the old ones).
 const [redrawing,setRedrawing]=useState(false);
 useEffect(()=>{if(redrawing){discard();setRedrawing(false);}},[companies]); // eslint-disable-line react-hooks/exhaustive-deps
 const save=async(confirm?:{digest:string;reason:string})=>{
  if(busy||redrawing||invalid||!count)return;
  setBusy(true);setError(null);
  try{
   const p=rewardOrgGridPayload(rows,edits);
   const result=await saveOrgGridAction({cycleId,year,seats:p.seats,structures:p.structures,pat:p.pat,...(confirm?{summaryDigest:confirm.digest,reason:confirm.reason}:{})});
   if('review' in result){setReview(result.review);return;}
   if('error' in result){setError(result.error);return;}
   setReview(null);setReason('');dirtyRef.current=false;setRedrawing(true);redrawPageKeepingFrame(router);
  }catch{setError(t('errors.failed'));}
  finally{setBusy(false);}
 };
 const columns=['businessUnit','company','companyCeo','buCeo',...(patVisible?['patTarget','patAchieved','patPct']:[]),'bonusStructure'];
 const patCell=(c:GridCompany,key:'target'|'achieved')=>{
  const saved=key==='target'?c.targetCents:c.achievedCents,k=`${c.companyId}:${key}`,text=texts[k];
  const parsed=text===undefined?null:rewardParseRinggit(text),bad=parsed==='invalid';
  if(!canEdit)return<span className="tabular-nums">{rewardFormatRinggit(saved)||'—'}</span>;
  return<input value={text??rewardFormatRinggit(value(c,key,saved) as number|null)} inputMode="decimal" aria-label={t(key==='target'?'patTargetFor':'patAchievedFor',{company:c.company})}
   placeholder={t(key==='target'?'grid.enterTarget':'grid.enterAchieved')} aria-invalid={bad||undefined}
   onChange={e=>{const v=e.currentTarget.value;setTexts(prev=>({...prev,[k]:v}));const n=rewardParseRinggit(v);if(n!=='invalid')edit([c.companyId],{[key]:n} as RewardOrgGridEdit);}}
   onBlur={()=>{if(text!==undefined&&!bad)setTexts(prev=>{const next={...prev};delete next[k];return next;});}}
   className={`${inputCls} h-8 w-[140px] text-right tabular-nums ${bad?'border-destructive':isChanged(c,key)?changedCls:''}`}/>;
 };
 const seatCell=(c:GridCompany,key:'bu'|'bg')=>{
  const saved=key==='bu'?c.bu:c.bg,current=value(c,key,saved?.employmentId??null),shownPerson=person(current,saved);
  const attention=current===saved?.employmentId?saved?.attention:null;
  const label=t(key==='bu'?'columns.companyCeo':'columns.buCeo');
  if(key==='bg'&&!c.businessUnitId)return<span className="text-[13px] text-muted-foreground">{t('grid.needsUnit')}</span>;
  const under=shownPerson?<div className="mt-0.5 text-[11px] text-muted-foreground">{[shownPerson.position,shownPerson.code].filter(Boolean).join(' · ')}</div>:null;
  const warn=attention?<div className="mt-0.5 text-[11px] font-semibold text-destructive">{t(`sync.seat.${attention}`,{seat:label})}</div>:null;
  const mirrored=key==='bg'&&isChanged(c,'bg')&&unitCompanies(c.businessUnitId).length>1?<div className="mt-0.5 text-[11px] text-primary">{t('grid.appliesToUnit',{unit:c.businessUnit??''})}</div>:null;
  if(!canEdit)return<div><span className="text-[13px]">{shownPerson?.name??<span className="text-muted-foreground">{t('notSet')}</span>}</span>{under}{warn}</div>;
  return<div><PersonPicker current={shownPerson} changed={isChanged(c,key)} label={t('pickLabel',{seat:label,scope:key==='bg'?c.businessUnit??'':c.company})}
   onPick={p=>{if(p)setPicked(prev=>({...prev,[p.employmentId]:p}));edit(key==='bg'?unitCompanies(c.businessUnitId):[c.companyId],{[key]:p?.employmentId??null} as RewardOrgGridEdit);}}/>{under}{warn}{mirrored}</div>;
 };
 const rowOf=(c:GridCompany)=>{
  const target=value(c,'target',c.targetCents)??null,achieved=value(c,'achieved',c.achievedCents)??null,pct=rewardPatAchievement(target,achieved);
  const structure=value(c,'structure',c.structure)!;
  return<tr key={c.companyId} id={`org-${c.companyId}`} className="align-top" data-company={c.companyId}>
   <td className="px-3 py-3 text-[13px]">{c.businessUnit??'—'}</td>
   <td className="px-3 py-3 text-[13px] font-bold">{c.company}
    {!c.businessUnitId&&<div className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">{t('grid.notAssigned')} – <Link href={organizationHref} className="underline">{t('grid.setOnOrganization')}</Link></div>}
    {extras[c.companyId]}</td>
   <td className="px-3 py-3">{seatCell(c,'bu')}</td>
   <td className="px-3 py-3">{seatCell(c,'bg')}</td>
   {patVisible&&<>
    <td className="px-3 py-3">{patCell(c,'target')}{!(target&&target>0)&&<div className="mt-0.5 text-[11px] font-semibold text-destructive">{t('grid.targetMissing')}</div>}</td>
    <td className="px-3 py-3">{patCell(c,'achieved')}</td>
    <td className="px-3 py-3 text-right"><b className={`font-mono text-[13px] ${pct?pct.met?'text-emerald-700 dark:text-emerald-400':'text-amber-700 dark:text-amber-400':''}`} data-testid="org-pat-pct">{pct?.pct??'—'}</b></td>
   </>}
   <td className="px-3 py-3 text-[13px]">
    {canEdit?<select value={structure} aria-label={t('grid.structureFor',{company:c.company})} onChange={e=>edit([c.companyId],{structure:e.currentTarget.value as 'standard'|'branch'})}
     className={`${inputCls} h-8 min-w-[160px] ${isChanged(c,'structure')?changedCls:''}`}>
     <option value="standard">{t('structure.standard')}</option><option value="branch">{t('structure.branch')}</option></select>
     :<span>{t(`structure.${structure}`)}</span>}
    {structure==='branch'&&<><div className="mt-0.5 text-[11px] text-muted-foreground">{t('grid.multiplierFixed')}</div>
     <div className="mt-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">{t('grid.branchNeeded')}</div></>}
   </td>
  </tr>;
 };
 return<section className="space-y-2" data-testid="org-companies">
  <div className="flex flex-wrap items-end justify-between gap-3">
   <div><h2 className="text-base font-semibold">{t('grid.title')}</h2>
    <p className="text-[13px] text-muted-foreground">{t('grid.count',{companies:companies.length,units:units.length})}{needAttention?` · ${t('grid.attention',{count:needAttention})}`:''}</p></div>
   <div className="flex flex-wrap items-center gap-2">
    <input type="search" value={query} onChange={e=>setQuery(e.currentTarget.value)} placeholder={t('grid.search')} aria-label={t('grid.search')} className={`${inputCls} h-8 w-[260px]`}/>
    <select value={unit} onChange={e=>setUnit(e.currentTarget.value)} aria-label={t('grid.unitFilter')} className={`${inputCls} h-8 w-[200px]`}>
     <option value="">{t('grid.allUnits')}</option>{units.map(([id,name])=><option key={id} value={id}>{name}</option>)}
     {companies.some(c=>!c.businessUnitId)&&<option value={NONE}>{t('sync.noBusinessUnit')}</option>}</select>
    <label className="flex items-center gap-1.5 text-[13px]"><input type="checkbox" checked={missingOnly} onChange={e=>setMissingOnly(e.currentTarget.checked)}/>{t('grid.missingOnly')}</label>
    {patVisible&&<><Link href={patHref} className="inline-flex h-8 items-center rounded-md border border-input px-3 text-[13px] font-semibold hover:bg-muted">{t('grid.importExport')}</Link>
     <Link href={patHref} className="inline-flex h-8 items-center rounded-md border border-input px-3 text-[13px] font-semibold hover:bg-muted">{t('grid.versions')}</Link></>}
   </div>
  </div>
  <div className="overflow-x-auto rounded-lg border border-border bg-card"><table className="w-full min-w-[1180px] text-sm">
   <thead className="bg-muted/50 text-left text-xs uppercase tracking-[0.06em] text-muted-foreground"><tr>{columns.map(k=><th key={k} scope="col" className={`px-3 py-2 font-semibold ${k==='patPct'?'text-right':''}`}>{t(`columns.${k}`)}</th>)}</tr></thead>
   <tbody className="divide-y divide-border">{groups.flatMap(g=>[<tr key={`bu-${g.id??'none'}`} className="bg-muted/40" data-bu-heading>
     <td colSpan={columns.length} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">{g.name??t('sync.noBusinessUnit')} · {t('grid.groupCount',{count:g.companies.length})}</td></tr>,
    ...g.companies.map(rowOf)])}
    {!shown.length&&<tr><td colSpan={columns.length} className="px-3 py-6 text-center text-sm text-muted-foreground">{t('grid.noRows')}</td></tr>}</tbody>
  </table></div>
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3">
   <p className="max-w-[880px] text-[12.5px] text-muted-foreground">{t('grid.note')}</p>
   {canEdit&&<div className="flex items-center gap-2">
    <Button type="button" variant="outline" size="sm" disabled={!dirty||busy} onClick={discard}>{t('grid.discard')}</Button>
    <Button type="button" size="sm" disabled={!count||busy||redrawing||invalid} onClick={()=>void save()}>{t('grid.save',{count})}</Button></div>}
  </div>
  {error&&<p role="alert" className="text-sm font-semibold text-destructive">{error}</p>}
  {review&&<div role="dialog" aria-modal="true" aria-labelledby="org-grid-review" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
   <div className="w-full max-w-[640px] space-y-3 rounded-lg border border-border bg-background p-5 shadow-xl">
    <h3 id="org-grid-review" className="text-base font-semibold">{t('grid.confirmTitle',{count})}</h3>
    <p className="text-sm text-muted-foreground">{t('grid.confirmHelp',{count:review.affected.length})}</p>
    <ul className="list-disc space-y-1 pl-5 text-sm">{review.lines.map((l,i)=><li key={i}>{l.label} · {l.before??'—'} → {l.after??'—'}</li>)}</ul>
    {review.affected.length>0&&<ul className="space-y-0.5 text-xs text-muted-foreground">{review.affected.map((a,i)=><li key={i}>{a.label} · {t('grid.stage',{stage:a.stage})}</li>)}</ul>}
    <label className="block space-y-1 text-sm"><span>{t('grid.reason')}</span>
     <input value={reason} onChange={e=>setReason(e.currentTarget.value)} minLength={10} maxLength={4000} className={`${inputCls} w-full`}/></label>
    <div className="flex justify-end gap-2">
     <Button type="button" variant="outline" size="sm" onClick={()=>{setReview(null);setReason('');}}>{t('grid.back')}</Button>
     <Button type="button" size="sm" disabled={busy||reason.trim().length<10} onClick={()=>void save({digest:review.digest,reason:reason.trim()})}>{t('grid.confirm')}</Button>
    </div>
   </div>
  </div>}
 </section>;
}

/** "Select from Employee Core": active employees by name or employee ID, with position and ID under each. Picking only
 *  changes the cell; nothing is saved until "Save changes". */
function PersonPicker({current,changed,label,onPick}:{current:GridPerson|null;changed:boolean;label:string;onPick:(p:GridPerson|null)=>void}){
 const t=useTranslations('rewardOrganisation');
 const [open,setOpen]=useState(false),[q,setQ]=useState(''),[rows,setRows]=useState<(GridPerson&{grade:string|null;company:string|null})[]>([]),[busy,setBusy]=useState(false);
 useEffect(()=>{
  if(q.trim().length<2){setRows([]);return;}
  let live=true;setBusy(true);
  const timer=setTimeout(()=>{void searchOrgEmployeesAction(q).then(r=>{if(live){setRows(r.map(x=>({employmentId:x.employmentId,name:x.name,code:x.code,position:x.position??null,grade:x.grade,company:x.company})));setBusy(false);}});},250);
  return()=>{live=false;clearTimeout(timer);};
 },[q]);
 const choose=(p:GridPerson|null)=>{onPick(p);setOpen(false);setQ('');};
 return<div className="relative">
  <button type="button" aria-label={label} aria-expanded={open} onClick={()=>setOpen(v=>!v)}
   className={`flex h-8 w-full min-w-[190px] items-center justify-between gap-2 rounded-md border border-input bg-background px-2.5 text-left text-[13px] shadow-xs hover:bg-muted/50 ${changed?changedCls:''}`}>
   <span className="truncate">{current?.name??<span className="text-muted-foreground">{t('pick')}</span>}</span><span aria-hidden className="text-muted-foreground">▾</span>
  </button>
  {open&&<div className="absolute z-20 mt-1 w-[300px] space-y-1 rounded-md border border-border bg-popover p-2 shadow-lg">
   <input type="search" autoFocus value={q} onChange={e=>setQ(e.currentTarget.value)} placeholder={t('grid.pickerSearch')} aria-label={t('grid.pickerSearch')} className={`${inputCls} h-8 text-[13px]`} autoComplete="off"/>
   <div className="max-h-64 overflow-y-auto">
    {rows.map(r=><button key={r.employmentId} type="button" onClick={()=>choose(r)} className="flex w-full flex-col items-start rounded px-2 py-1.5 text-left text-[13px] hover:bg-muted">
     <b className="font-medium">{r.name}</b><span className="text-[11.5px] text-muted-foreground">{[r.position,r.code,r.company].filter(Boolean).join(' · ')}</span></button>)}
    {q.trim().length>=2&&!busy&&!rows.length&&<p className="px-2 py-1.5 text-xs text-muted-foreground">{t('noMatches')}</p>}
    {current&&<button type="button" onClick={()=>choose(null)} className="flex w-full rounded px-2 py-1.5 text-left text-[13px] text-muted-foreground hover:bg-muted">{t('clear')}</button>}
   </div>
  </div>}
 </div>;
}
