'use client';
/** Boards 3d3b46d4 + 7662ab33 — Cycle readiness › Companies, as the approved mockup
 * (docs/mockups/3d3b46d4-cycle-readiness-companies.png): instant filters (Business Unit, Status, company name; no Filter
 * button), one row per company review with its nine live checks as ticks and crosses (a cross links to the page where
 * it is fixed and says what is missing on hover), its status and who opened it. Open selected / Open all Ready open
 * companies whose checks all pass straight away; when any chosen company has a failing check, a dialog lists what fails
 * and a reason of at least 10 characters is required. The server re-checks everything (openCompaniesAction). */
import {useMemo,useRef,useState,useTransition} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {useTranslations} from 'next-intl';
import {Button,inputCls,tableWrapCls,tbodyCls,thCls,theadCls} from '@/components/ui';
import {REWARD_COMPANY_CHECKS,REWARD_COMPANY_CHECK_PAGES,REWARD_COMPANY_NO_REVIEW_CHECKS,REWARD_COMPANY_NO_REVIEW_PAGE,REWARD_COMPANY_STATUSES,rewardCompanyOpenable,rewardCompanyRowKey,
 rewardCompanyRowsShown,rewardCompanyStatus,type RewardCompanyCheck,type RewardCompanyRow,type RewardCompanyStatus} from '@/packs/rewards/readiness-model';
import {openCompaniesAction,type OpenCompaniesResult} from './actions';

type Props={cycleId:string;year:number;cycleOpen:boolean;rows:RewardCompanyRow[];locale:string;checklist:boolean};
const STATUS_TONE:Record<RewardCompanyStatus,string>={
 noReview:'bg-muted text-muted-foreground',
 notReady:'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-100',
 ready:'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100',
 opened:'bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-100',
};

export function CompaniesTable({cycleId,year,cycleOpen,rows,locale,checklist}:Props){
 const t=useTranslations('rewardReadiness'),router=useRouter(),[pending,start]=useTransition();
 const [businessUnit,setBusinessUnit]=useState(''),[status,setStatus]=useState<RewardCompanyStatus|'all'>('all'),[query,setQuery]=useState('');
 const [selected,setSelected]=useState<ReadonlySet<string>>(new Set());
 const [asking,setAsking]=useState<RewardCompanyRow[]|null>(null),[reason,setReason]=useState('');
 const [result,setResult]=useState<OpenCompaniesResult|null>(null);
 const dialog=useRef<HTMLDialogElement>(null);
 const units=useMemo(()=>[...new Map(rows.filter(r=>r.businessUnitCode).map(r=>[r.businessUnitCode!,r.businessUnitName])).entries()].sort(([a],[b])=>a.localeCompare(b)),[rows]);
 const shown=rewardCompanyRowsShown(rows,{businessUnit,status,query});
 const counts=Object.fromEntries(REWARD_COMPANY_STATUSES.map(s=>[s,rows.filter(r=>rewardCompanyStatus(r)===s).length])) as Record<RewardCompanyStatus,number>;
 // c0d8f827: a company without a review yet is listed (Review not created) but never opened from here.
 const openable=shown.filter(rewardCompanyOpenable),chosen=rows.filter(r=>r.unitId!==null&&selected.has(r.unitId)&&rewardCompanyOpenable(r));
 const readyRows=rows.filter(r=>rewardCompanyOpenable(r)&&!r.failing.length);
 const day=(iso:string|null)=>iso?new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{day:'numeric',month:'short',year:'numeric',timeZone:iso.length===10?'UTC':'Asia/Kuala_Lumpur'}).format(new Date(iso.length===10?`${iso}T00:00:00Z`:iso)):'—';
 const role=(code:string)=>t(`roles.${code}`);
 const label=(row:RewardCompanyRow,check:RewardCompanyCheck)=>check==='dataBlockers'&&row.failing.includes('dataBlockers')?t('companies.checks.blockers',{count:row.dataBlockers}):t(`companies.checks.${check}`);
 const missing=(row:RewardCompanyRow,check:RewardCompanyCheck)=>check==='approvalRoles'?t('companies.missing.approvalRoles',{roles:row.missingRoles.map(role).join(', ')})
  :check==='dataBlockers'?t('companies.missing.dataBlockers',{count:row.dataBlockers}):check==='pat'?t('companies.missing.pat',{year}):t(`companies.missing.${check}`);
 const toggle=(id:string)=>setSelected(prev=>{const next=new Set(prev);if(next.has(id))next.delete(id);else next.add(id);return next;});
 const allShownChosen=openable.length>0&&openable.every(r=>r.unitId!==null&&selected.has(r.unitId));
 const submit=(list:RewardCompanyRow[],why?:string)=>{setResult(null);start(async()=>{
  const outcome=await openCompaniesAction({cycleId,unitIds:list.flatMap(r=>r.unitId?[r.unitId]:[]),reason:why});
  setResult(outcome);
  if(outcome.ok){dialog.current?.close();setAsking(null);setReason('');setSelected(new Set());redrawPageKeepingFrame(router);}
 });};
 const open=(list:RewardCompanyRow[])=>{
  if(!list.length)return;
  if(list.some(r=>r.failing.length)){setAsking(list);setReason('');setResult(null);dialog.current?.showModal();}
  else submit(list);
 };
 const failingRows=(asking??[]).filter(r=>r.failing.length);
 return<div className="space-y-3">
  {!cycleOpen&&<p role="note" className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{t('companies.cycleClosed')} {checklist&&<Link href={`/admin/rewards/cycle-readiness?cycle=${cycleId}`} className="font-semibold text-primary hover:underline">{t('companies.toChecklist')} ›</Link>}</p>}
  <div className="flex flex-wrap items-end gap-3">
   <label className="grid gap-1 text-[13px] text-muted-foreground">{t('companies.filters.businessUnit')}
    <select aria-label={t('companies.filters.businessUnit')} value={businessUnit} onChange={e=>setBusinessUnit(e.target.value)} className={`${inputCls} min-w-44`}>
     <option value="">{t('companies.filters.allUnits')}</option>{units.map(([code,name])=><option key={code} value={code}>{name?`${code} · ${name}`:code}</option>)}</select></label>
   <div className="grid gap-1 text-[13px] text-muted-foreground"><span id="rd-co-status">{t('companies.filters.status')}</span>
    <div role="radiogroup" aria-labelledby="rd-co-status" className="inline-flex flex-wrap rounded-md border border-input bg-background p-0.5">
     {(['all',...REWARD_COMPANY_STATUSES] as const).map(s=><button key={s} type="button" role="radio" aria-checked={status===s} onClick={()=>setStatus(s)}
      className={`min-h-9 rounded px-3 text-sm font-semibold ${status===s?'bg-primary text-primary-foreground':'text-foreground hover:bg-muted'}`}>
      {t(`companies.status.${s}`)} <span className="tabular-nums">{s==='all'?rows.length:counts[s]}</span></button>)}</div></div>
   <label className="grid gap-1 text-[13px] text-muted-foreground">{t('companies.filters.search')}
    <input type="search" aria-label={t('companies.filters.search')} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t('companies.filters.searchPlaceholder')} className={`${inputCls} min-w-52`}/></label>
   <div className="ml-auto flex flex-wrap gap-2">
    <Button type="button" variant="outline" disabled={pending||!cycleOpen||!chosen.length} onClick={()=>open(chosen)}>{t('companies.openSelected',{count:chosen.length})}</Button>
    <Button type="button" disabled={pending||!cycleOpen||!readyRows.length} onClick={()=>open(readyRows)}>{t('companies.openReady',{count:readyRows.length})}</Button>
   </div>
  </div>
  {result&&!asking&&<p role="status" className={`rounded-lg px-3.5 py-3 text-sm ${result.ok?'bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100':'bg-destructive/10 text-destructive'}`}>
   {result.ok?<>{t('companies.opened',{count:result.opened})}{result.refused.length>0&&<> {t('companies.notOpened',{companies:result.refused.map(r=>r.company).join(', ')})}</>}</>:result.error}</p>}
  <div className={`${tableWrapCls} bg-card`}><table className="w-full min-w-[1100px] text-sm">
   <thead className={theadCls}><tr>
    <th scope="col" className={`${thCls} w-10`}><input type="checkbox" aria-label={t('companies.selectAll')} checked={allShownChosen} disabled={!openable.length||!cycleOpen}
     onChange={()=>setSelected(prev=>{const next=new Set(prev);for(const r of openable){if(!r.unitId)continue;if(allShownChosen)next.delete(r.unitId);else next.add(r.unitId);}return next;})} className="size-4 accent-primary"/></th>
    {(['company','businessUnit','planType','snapshot','checks','status','openedOn','openedBy'] as const).map(k=><th key={k} scope="col" className={thCls}>{t(`companies.columns.${k}`)}</th>)}
   </tr></thead>
   <tbody className={tbodyCls}>{shown.map(row=>{const st=rewardCompanyStatus(row),unitId=row.unitId;return<tr key={rewardCompanyRowKey(row)} className="align-top">
    <td className="px-3 py-3">{unitId&&rewardCompanyOpenable(row)&&<input type="checkbox" checked={selected.has(unitId)} disabled={!cycleOpen} onChange={()=>toggle(unitId)}
     aria-label={t('companies.select',{company:row.company})} className="size-4 accent-primary"/>}</td>
    <td className="px-3 py-3 font-semibold [overflow-wrap:anywhere]">{unitId?<Link href={`/rewards/${unitId}`} className="hover:underline">{row.company}</Link>:<>{row.company}
     <div className="mt-1 text-xs font-normal"><Link href={REWARD_COMPANY_NO_REVIEW_PAGE} className="text-primary underline underline-offset-2">{t('companies.noReviewLink')} ›</Link></div></>}</td>
    <td className="px-3 py-3">{row.businessUnitCode??'—'}{row.businessUnitName&&<div className="text-xs text-muted-foreground">{row.businessUnitName}</div>}</td>
    <td className="px-3 py-3">{['standard','uploaded','no_awards'].includes(row.planType)?t(`companies.planTypes.${row.planType}`):row.planType}</td>
    <td className="whitespace-nowrap px-3 py-3 tabular-nums">{day(row.snapshotDate)}</td>
    <td className="px-3 py-3"><ul className="flex max-w-[30rem] flex-wrap gap-x-3 gap-y-1 text-[13px]" aria-label={t('companies.columns.checks')}>{(unitId?REWARD_COMPANY_CHECKS:REWARD_COMPANY_NO_REVIEW_CHECKS).map(check=>{
     const bad=row.failing.includes(check);
     return<li key={check} className="whitespace-nowrap">{bad
      ?<Link href={REWARD_COMPANY_CHECK_PAGES[check]} title={missing(row,check)} className="text-destructive underline underline-offset-2"><span aria-hidden>✗ </span><span className="sr-only">{t('companies.failed')} </span>{label(row,check)}</Link>
      :<span className="text-emerald-700 dark:text-emerald-400"><span aria-hidden>✓ </span><span className="sr-only">{t('companies.passed')} </span><span className="text-foreground">{label(row,check)}</span></span>}</li>;})}</ul></td>
    <td className="px-3 py-3"><span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_TONE[st]}`}>{t(`companies.status.${st}`)}</span></td>
    <td className="whitespace-nowrap px-3 py-3 tabular-nums">{row.opened?(row.openedAt?day(row.openedAt):<span className="text-muted-foreground">{t('companies.notRecorded')}</span>):'—'}</td>
    <td className="px-3 py-3">{row.opened?(row.openedAt?row.openedByName??'—':<span className="text-muted-foreground">{t('companies.notRecorded')}</span>):'—'}
     {row.openReason&&<div className="mt-1 max-w-56 text-xs text-muted-foreground [overflow-wrap:anywhere]">{t('companies.reasonLine',{reason:row.openReason})}</div>}</td>
   </tr>;})}</tbody></table></div>
  {!shown.length&&<p className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{rows.length?t('companies.noMatch'):t('companies.empty')}</p>}
  <p className="text-xs text-muted-foreground">{t('companies.help')}</p>
  <dialog ref={dialog} aria-labelledby="rd-open-title" onClose={()=>setAsking(null)} className="m-0 h-full max-h-none w-full max-w-none overflow-auto bg-card p-0 text-foreground backdrop:bg-black/40 sm:m-auto sm:h-auto sm:max-h-[90vh] sm:max-w-2xl sm:rounded-lg">
   {asking&&<form className="space-y-4 p-6" onSubmit={e=>{e.preventDefault();submit(asking,reason);}}>
    <h2 id="rd-open-title" className="text-lg font-semibold">{asking.length===1?t('companies.dialog.titleOne',{company:asking[0].company}):t('companies.dialog.titleMany',{count:asking.length})}</h2>
    {failingRows.map(row=><div key={row.unitId} className="space-y-1">
     <p className="text-sm text-muted-foreground">{t('companies.dialog.failing',{company:row.company,count:row.failing.length})}</p>
     <ul className="list-disc space-y-0.5 pl-6 text-sm">{row.failing.map(check=><li key={check}>{missing(row,check)}</li>)}</ul></div>)}
    <p className="text-sm text-muted-foreground">{t('companies.dialog.help')}</p>
    <label className="grid gap-1 text-sm font-medium">{t('companies.dialog.reason')}
     <textarea aria-label={t('companies.dialog.reason')} value={reason} onChange={e=>setReason(e.target.value)} required minLength={10} maxLength={2000} rows={3} className={inputCls} placeholder={t('companies.dialog.reasonPlaceholder')}/></label>
    {result&&!result.ok&&<p role="alert" className="text-sm text-destructive">{result.error}</p>}
    <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" onClick={()=>dialog.current?.close()}>{t('companies.dialog.cancel')}</Button>
     <Button type="submit" disabled={pending||reason.trim().length<10}>{t('companies.dialog.submit')}</Button></div>
   </form>}
  </dialog>
 </div>;
}
