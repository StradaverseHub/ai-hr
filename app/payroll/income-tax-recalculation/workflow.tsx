'use client';

import { ActionButton } from '@/components/ui/action-button';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useFormatter,useTranslations} from 'next-intl';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import {formatMoney} from '@/lib/money';
import {taxBasisJobReference,taxBasisOfferedYears,taxBasisProgressPercent,type TaxBasisEmployee,type TaxBasisPreview,type TaxBasisSelection} from '@/lib/payroll-tax-basis';
import {TaxProgressBar,TaxStatePill} from './progress-bar';
import {queueTaxBasisGroupPreviewAction,queueTaxBasisGroupConfirmationAction,taxBasisGroupProgressAction,searchCurrentTaxBasisEmployeesAction} from './actions';
import {TaxBasisResults} from './results';
import {MultiSelectPopover} from '@/components/ui/multi-select-popover';

/** companies[].years (8a648e1b): that company's years with processed or closed payroll; absent, the combined `years`. */
export type TaxBasisOptions={companies:{id:string;name:string;code?:string|null;canRecalculate?:boolean;years?:number[]}[];employees:{id:string;companyId:string;employeeNo:string;name:string}[];years:number[];canRecalculate:boolean};
/** 8a648e1b — how many selected-company tags show before "+N more". */
const COMPANY_TAGS_SHOWN=10;
const input='mt-1 block w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';
const button='inline-flex items-center justify-center rounded-lg border border-border px-4 py-2 text-sm font-medium disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const primary=button+' border-primary bg-primary text-primary-foreground hover:bg-primary/90';

type CompanyPreview=Omit<TaxBasisPreview,'employees'>;
const PAGE_SIZE=30;
function combinePreviews(previews:CompanyPreview[],employees:TaxBasisEmployee[]):TaxBasisPreview{
  const sum=(key:keyof TaxBasisPreview['totals'])=>previews.some(preview=>preview.totals[key]===null)
    ?null:Math.round(previews.reduce((value,preview)=>value+preview.totals[key]!,0)*100)/100;
  return {
    ...previews[0],companyName:[...new Set(previews.map(preview=>preview.companyName))].join(', '),
    expiresAt:previews.map(preview=>preview.expiresAt).sort()[0],
    eligibleCount:previews.reduce((n,preview)=>n+preview.eligibleCount,0),
    unchangedCount:previews.reduce((n,preview)=>n+preview.unchangedCount,0),
    skippedCount:previews.reduce((n,preview)=>n+(preview.skippedCount??0),0),
    blockedCount:previews.reduce((n,preview)=>n+preview.blockedCount,0),
    recordCount:previews.reduce((n,preview)=>n+preview.recordCount,0),
    totals:{beforeTaxable:sum('beforeTaxable'),taxable:sum('taxable'),difference:sum('difference'),beforeExempt:sum('beforeExempt'),exempt:sum('exempt')},
    employees,
  };
}
function companySummaries(previews:CompanyPreview[]):CompanyPreview[]{
  const byCompany=new Map<string,CompanyPreview[]>();
  for(const preview of previews){
    const slices=byCompany.get(preview.companyId)??[];
    slices.push(preview);
    byCompany.set(preview.companyId,slices);
  }
  return [...byCompany.values()].map(slices=>combinePreviews(slices,[]));
}
const employeeKey=(employee:{id:string;companyId?:string})=>`${employee.companyId??''}:${employee.id}`;

export type TaxBasisGroupProgressLink={id:string;phase:'preview'|'confirm'};
function updateGroupProgressLink(job:TaxBasisGroupProgressLink|null){
  const url=new URL(window.location.href);
  if(job){url.searchParams.set('group',job.id);url.searchParams.set('phase',job.phase);}
  else {url.searchParams.delete('group');url.searchParams.delete('phase');}
  window.history.replaceState(null,'',url);
}

export function TaxBasisWorkflow({options,initialSelection,initialGroup,autoPreview=false,initialRefresh,refreshUnavailable=false}:{options:TaxBasisOptions;initialSelection?:TaxBasisSelection;initialGroup?:TaxBasisGroupProgressLink;autoPreview?:boolean;
  /** 8a648e1b — Refresh from the Preview Recalculation Log: these exact choices are previewed at once (never confirmed). */
  initialRefresh?:{selections:TaxBasisSelection[];operationKey:string};refreshUnavailable?:boolean}){
  const t=useTranslations('payrollTaxBasis'),format=useFormatter(),router=useRouter();
  const refresh=router.refresh;
  const [companyIds,setCompanyIds]=useState(()=>initialRefresh?initialRefresh.selections.map(selection=>selection.companyId):[initialSelection?.companyId??options.companies[0]?.id].filter((id):id is string=>!!id));
  const [showAllCompanies,setShowAllCompanies]=useState(false);
  const [previewJobId,setPreviewJobId]=useState<string|null>(null);
  const [previewCompanies,setPreviewCompanies]=useState<CompanyPreview[]>([]);
  const [resultOffset,setResultOffset]=useState(0);
  const [totalResultEmployees,setTotalResultEmployees]=useState(0);
  const [loadingResultPage,setLoadingResultPage]=useState(false);
  const [job,setJob]=useState<TaxBasisGroupProgressLink|null>(initialGroup??null);
  const [jobProgress,setJobProgress]=useState<{active:'pending'|'processing';done:number;total:number;counts:{processed:number;total:number;failures:number}|null;companies:{companyId:string;name:string;state:'pending'|'processing'|'completed'|'failed';processed:number;total:number;failures:number}[]}|null>(null);
  const [companyOutcomes,setCompanyOutcomes]=useState<{companyId:string;companyName:string;id:string|null;error:string|null;refreshable?:boolean}[]>([]);
  const autoPreviewed=useRef(false);
  const pinned=initialRefresh?.selections[0]??initialSelection;
  const [year,setYear]=useState(pinned?.year??0);
  const [upToMonth,setUpToMonth]=useState(pinned?.upToMonth??12);
  const [all,setAll]=useState(initialRefresh?initialRefresh.selections.every(selection=>selection.employmentIds===null):initialSelection?.employmentIds==null);
  const [selected,setSelected]=useState(()=>initialRefresh?initialRefresh.selections.flatMap(selection=>(selection.employmentIds??[]).map(id=>employeeKey({id,companyId:selection.companyId})))
    :initialSelection?.employmentIds?.map(id=>employeeKey({id,companyId:initialSelection.companyId}))??[]);
  const [search,setSearch]=useState('');
  const [currentMatches,setCurrentMatches]=useState<TaxBasisOptions['employees']>([]);
  const [selectedCurrent,setSelectedCurrent]=useState<TaxBasisOptions['employees']>([]);
  const [preview,setPreview]=useState<TaxBasisPreview|null>(null);
  const [busy,setBusy]=useState<'preview'|'confirm'|null>(initialGroup?.phase??null);
  const [error,setError]=useState<string|null>(null);
  const [confirmOpen,setConfirmOpen]=useState(false);
  const [acknowledged,setAcknowledged]=useState(false);
  const [employeePage,setEmployeePage]=useState(0);
  const permittedCompanies=options.companies.filter(company=>company.canRecalculate??options.canRecalculate);
  const namedCompanies=new Map(options.companies.map(company=>[company.id,company.name]));
  const byId=new Map(options.companies.map(company=>[company.id,company]));
  const permittedIds=new Set(permittedCompanies.map(company=>company.id));
  const companySet=new Set(companyIds);
  const canRecalculate=companyIds.length>0&&companyIds.every(id=>permittedCompanies.some(company=>company.id===id));
  // 8a648e1b — Selected Employees needs no company chosen first: search covers every company the user may recalculate.
  const canSelectEmployees=permittedCompanies.length>0&&companyIds.every(id=>permittedIds.has(id));
  const companyLabel=(id:string)=>{const company=byId.get(id);return company?.code?company.code+' · '+company.name:company?.name??'';};
  // 8a648e1b — years from processed or closed payroll of the selected companies only: the latest and the year before.
  // A deep-linked retry or refresh keeps its own year while those companies have processed payroll in it.
  const yearOptions=options.companies.map(company=>({id:company.id,years:company.years??options.years}));
  const processedYears=new Set(yearOptions.filter(company=>companySet.has(company.id)).flatMap(company=>company.years));
  const yearChoices=[...new Set([...taxBasisOfferedYears(yearOptions,companyIds),...(pinned&&processedYears.has(pinned.year)?[pinned.year]:[])])].sort((a,b)=>b-a);
  const selectedYear=yearChoices.includes(year)?year:yearChoices[0]??0;
  // Each employment is its own line with its own company; the same Employee ID in two companies stays two lines.
  const employees=[...new Map([...options.employees,...selectedCurrent,...currentMatches]
    .filter(employee=>permittedIds.has(employee.companyId)||companySet.has(employee.companyId)).map(employee=>[employeeKey(employee),employee])).values()];
  const selectedKeys=new Set(selected);
  const includedEmployees=employees.filter(employee=>selectedKeys.has(employeeKey(employee))&&companySet.has(employee.companyId));
  const term=search.trim().toLocaleLowerCase();
  const matching=term
    ?employees.filter(employee=>(employee.employeeNo+' '+employee.name+' '+namedCompanies.get(employee.companyId)).toLocaleLowerCase().includes(term))
    :employees.filter(employee=>companySet.has(employee.companyId));
  const pages=Math.max(1,Math.ceil(matching.length/30));
  const eligible=preview?.employees.filter(employee=>employee.status==='ready')??[];
  function invalidate(){updateGroupProgressLink(null);setPreview(null);setPreviewJobId(null);setPreviewCompanies([]);setCompanyOutcomes([]);setError(null);setConfirmOpen(false);setAcknowledged(false);}
  function changeCompanies(ids:string[]){invalidate();setCompanyIds(ids);setEmployeePage(0);}
  useEffect(()=>{
    if(all||search.trim().length<2)return;
    let cancelled=false;
    const timer=setTimeout(async()=>{
      try{
        const found=await searchCurrentTaxBasisEmployeesAction(null,search);
        if(!cancelled)setCurrentMatches(found);
      }catch{
        if(!cancelled)setCurrentMatches([]);
      }
    },250);
    return ()=>{cancelled=true;clearTimeout(timer);};
  },[all,search]);
  useEffect(()=>{
    if(!job)return;
    let cancelled=false;
    let timer:ReturnType<typeof setTimeout>;
    let failures=0;
    const poll=async()=>{
      try{
        const result=await taxBasisGroupProgressAction(job.id);
        if(cancelled)return;
        failures=0;
        const {progress}=result;
        setJobProgress({active:progress.state==='queued'||progress.state==='preparing'?'pending':'processing',done:progress.stepsDone,total:progress.stepsTotal,counts:result.counts??null,companies:result.companies??[]});
        if(progress.state==='completed'){
          if(job.phase==='preview'&&result.previews?.length){
            setPreview(combinePreviews(result.previews,result.employees));
            const summaries=companySummaries(result.previews);
            setPreviewCompanies(summaries);
            setCompanyIds(summaries.map(company=>company.companyId));
            setPreviewJobId(job.id);
            setResultOffset(0);
            setTotalResultEmployees(result.totalEmployees);
          }else if(job.phase==='confirm'&&result.batches){
            setCompanyOutcomes(result.batches);refresh();
          }else setError(progress.error??progress.errors?.[0]?.message??t('unexpectedError'));
        }else if(progress.state==='failed'||progress.state==='cancelled')setError(progress.error??t('unexpectedError'));
        else {timer=setTimeout(poll,1500);return;}
      }catch{
        if(cancelled)return;
        if(++failures<3){timer=setTimeout(poll,2000);return;}
        setError(t('unexpectedError'));
      }
      setJob(null);setBusy(null);setJobProgress(null);
    };
    void poll();
    return ()=>{cancelled=true;clearTimeout(timer);};
  },[job,refresh,t]);
  async function pageResults(offset:number){
    if(!previewJobId||loadingResultPage)return;
    setLoadingResultPage(true);setError(null);
    try{
      const result=await taxBasisGroupProgressAction(previewJobId,offset);
      if(!result.previews?.length)throw new Error();
      setPreview(combinePreviews(result.previews,result.employees));
      setResultOffset(offset);
    }catch{setError(t('unexpectedError'));}
    finally{setLoadingResultPage(false);}
  }
  function toggleEmployee(id:string){
    invalidate();
    if(selectedKeys.has(id)){
      setSelected(values=>values.filter(value=>value!==id));
      setSelectedCurrent(values=>values.filter(value=>employeeKey(value)!==id));
    }else{
      setSelected(values=>[...values,id]);
      const current=currentMatches.find(employee=>employeeKey(employee)===id);
      if(current)setSelectedCurrent(values=>[...values,current]);
      // 8a648e1b — selecting a record adds its company, so the companies used always match the ones shown.
      const companyId=employees.find(employee=>employeeKey(employee)===id)?.companyId;
      if(companyId&&!companySet.has(companyId))setCompanyIds(ids=>ids.includes(companyId)?ids:[...ids,companyId]);
    }
  }
  async function generatePreview(refresh?:{selections:TaxBasisSelection[];operationKey:string}){
    updateGroupProgressLink(null);setPreview(null);setPreviewJobId(null);setPreviewCompanies([]);
    setCompanyOutcomes([]);setError(null);setBusy('preview');
    try{
      const selections=refresh?.selections??companyIds.map(companyId=>({companyId,year:selectedYear,upToMonth,
        employmentIds:all?null:includedEmployees.filter(employee=>employee.companyId===companyId).map(employee=>employee.id),
      }));
      const id=await queueTaxBasisGroupPreviewAction(selections,refresh?.operationKey??crypto.randomUUID());
      const queued={id,phase:'preview' as const};
      updateGroupProgressLink(queued);setJob(queued);
    }catch{setError(t('unexpectedError'));setBusy(null);}
  }
  async function confirm(){
    if(!previewJobId||!preview||!acknowledged||busy)return;
    setBusy('confirm');setError(null);
    try{
      const id=await queueTaxBasisGroupConfirmationAction(previewJobId);
      const queued={id,phase:'confirm' as const};
      updateGroupProgressLink(queued);setJob(queued);setConfirmOpen(false);setPreview(null);
    }catch{
      setError(t('confirmationUnavailable'));
      setConfirmOpen(false);setPreview(null);setBusy(null);
    }finally{setAcknowledged(false);}
  }
  // d5dca0c1 — "Refresh preview" on a recalculation's details page opens here and previews the same employees at once.
  // The preview is only shown: the user still reviews and confirms it.
  useEffect(()=>{
    if(!autoPreview||autoPreviewed.current||!canRecalculate)return;
    autoPreviewed.current=true;
    const url=new URL(window.location.href);url.searchParams.delete('refresh');window.history.replaceState(null,'',url);
    void generatePreview();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once for the page's own initial selection
  },[autoPreview,canRecalculate]);
  // 8a648e1b — Refresh from the Preview Recalculation Log previews the expired job's exact choices once per job.
  const refreshedKey=useRef<string|null>(null);
  useEffect(()=>{
    if(!initialRefresh||initialGroup||refreshedKey.current===initialRefresh.operationKey)return;
    refreshedKey.current=initialRefresh.operationKey;
    const url=new URL(window.location.href);url.searchParams.delete('refreshJob');window.history.replaceState(null,'',url);
    void generatePreview(initialRefresh);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once for the page's own refresh request
  },[initialRefresh,initialGroup]);
  const money=(value:number|null)=>value===null?t('unavailable'):formatMoney(value,'MYR');
  if(options.companies.length===0||options.years.length===0)return <section className="rounded-xl border border-border p-6"><p className="text-sm text-muted-foreground">{t('noHistoryAvailable')}</p></section>;
  return <div className="space-y-6">
    {!canRecalculate&&<p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">{t('readOnly')}</p>}
    {initialSelection?.employmentIds&&<p role="status" className="rounded-lg border border-border bg-muted/30 p-4 text-sm">{t('retryHint')}</p>}
    {refreshUnavailable&&<p role="alert" className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive">{t('refreshUnavailable')}</p>}
    <section className="space-y-5 rounded-xl border border-border p-5" aria-labelledby="tax-basis-period-title">
      <fieldset disabled={busy!==null||loadingResultPage} className="space-y-5 disabled:opacity-70">
        <legend id="tax-basis-period-title" className="font-semibold">{t('recalculationPeriod')}</legend>
        <div className="grid gap-4 md:grid-cols-3">
          <div className="text-sm">
            <MultiSelectPopover label={t('company')} allLabel={t('selectCompanies')}
              options={options.companies.map(company=>({id:company.id,name:company.code?company.code+' · '+company.name:company.name}))}
              selected={companySet} onChange={next=>changeCompanies([...next])}
              searchPlaceholder={t('searchCompanies')} selectAllLabel={t('selectAllCompanies')} clearAllLabel={t('clearCompanies')}
              selectedCount={count=>t('companiesSelected',{count})} emptyLabelFor={query=>t('noCompanyMatches',{query})}
              matchOption={(option,query)=>{const company=byId.get(option.id),q=query.toLocaleLowerCase();return !!company&&(company.name.toLocaleLowerCase().includes(q)||!!company.code?.toLocaleLowerCase().includes(q));}}
              optionDisabled={option=>!companySet.has(option.id)&&!permittedIds.has(option.id)} selectAllScope="all"/>
          </div>
          {yearChoices.length?<label className="text-sm font-medium" htmlFor="tax-year">{t('year')}<select id="tax-year" disabled={!canRecalculate} className={input} value={selectedYear} onChange={event=>{invalidate();setYear(Number(event.target.value));}}>{yearChoices.map(value=><option key={value} value={value}>{value}</option>)}</select></label>
            :<div className="text-sm"><p className="font-medium">{t('year')}</p><p role="status" className="mt-2 text-xs text-muted-foreground">{t('noHistoryAvailable')}</p></div>}
          <label className="text-sm font-medium" htmlFor="tax-month">{t('upToMonth')}<select id="tax-month" disabled={!canRecalculate} className={input} value={upToMonth} onChange={event=>{invalidate();setUpToMonth(Number(event.target.value));}}>{Array.from({length:12},(_,index)=><option key={index+1} value={index+1}>{t(`months.${index+1}`)}</option>)}</select></label>
        </div>
        {companyIds.length>0&&<div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t('companiesSelected',{count:companyIds.length})}</p>
          <ul aria-label={t('selectedCompanies')} className="flex flex-wrap gap-2">
            {(showAllCompanies?companyIds:companyIds.slice(0,COMPANY_TAGS_SHOWN)).map(id=><li key={id}><button type="button" className="rounded-lg border border-border bg-muted/30 px-3 py-1.5 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={()=>changeCompanies(companyIds.filter(value=>value!==id))} aria-label={t('removeCompany',{company:companyLabel(id)})}>{companyLabel(id)} <span aria-hidden="true" className="ml-2">×</span></button></li>)}
            {!showAllCompanies&&companyIds.length>COMPANY_TAGS_SHOWN&&<li><button type="button" className="rounded-lg px-3 py-1.5 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-expanded={false} onClick={()=>setShowAllCompanies(true)}>{t('moreCompanies',{count:companyIds.length-COMPANY_TAGS_SHOWN})}</button></li>}
          </ul>
        </div>}
        {!!selectedYear&&<p className="text-xs text-muted-foreground">{t('periodHint',{year:selectedYear,month:t(`months.${upToMonth}`)})}</p>}
        <fieldset disabled={!canSelectEmployees} className="space-y-3 border-t border-border pt-5"><legend className="pt-4 font-semibold">{t('employeeSelection')}</legend>
          <div className="flex flex-wrap gap-6 text-sm"><label className="flex items-center gap-2"><input type="radio" name="tax-selection" checked={all} onChange={()=>{invalidate();setAll(true);}}/>{t('allEmployees')}</label><label className="flex items-center gap-2"><input type="radio" name="tax-selection" checked={!all} onChange={()=>{invalidate();setAll(false);}}/>{t('selectedEmployees')}</label></div>
          <p className="text-xs text-muted-foreground">{t('employeeHint')}</p>
          {!all&&<div className="space-y-3">
            <label htmlFor="tax-search" className="block text-sm font-medium">{t('searchEmployees')}<input id="tax-search" type="search" className={input} value={search} placeholder={t('searchPlaceholder')} onChange={event=>{setSearch(event.target.value);setCurrentMatches([]);setEmployeePage(0);}}/></label>
            {includedEmployees.length>0&&<ul aria-label={t('selectedEmployees')} className="flex flex-wrap gap-2">{includedEmployees.map(employee=> <li key={employeeKey(employee)}><button type="button" className="rounded-lg border border-border bg-muted/30 px-3 py-1.5 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={()=>toggleEmployee(employeeKey(employee))} aria-label={t('removeEmployee',{employee:employee.employeeNo+' · '+employee.name})}>{employee.employeeNo} · {employee.name}{companyIds.length>1&&' · '+namedCompanies.get(employee.companyId)} <span aria-hidden="true" className="ml-2">×</span></button></li>)}</ul>}
            <div className="max-h-64 overflow-y-auto rounded-lg border border-border p-2">{matching.length===0?<p className="p-3 text-sm text-muted-foreground">{t(term.length>=2?'noSearchResultsAnyCompany':'searchToFind')}</p>:matching.slice(employeePage*30,(employeePage+1)*30).map(employee=><label key={employeeKey(employee)} className="flex cursor-pointer items-center gap-3 rounded px-3 py-2 text-sm hover:bg-muted/50"><input type="checkbox" checked={selectedKeys.has(employeeKey(employee))} onChange={()=>toggleEmployee(employeeKey(employee))}/><span>{employee.employeeNo} · {employee.name}{(term||companyIds.length>1)&&' · '+namedCompanies.get(employee.companyId)}</span></label>)}</div>
            {pages>1&&<nav aria-label={t('employeePagination')} className="flex items-center justify-end gap-3 text-xs"><button type="button" className={button} disabled={employeePage===0} onClick={()=>setEmployeePage(page=>page-1)}>{t('previous')}</button><span>{t('page',{current:employeePage+1,total:pages})}</span><button type="button" className={button} disabled={employeePage+1===pages} onClick={()=>setEmployeePage(page=>page+1)}>{t('next')}</button></nav>}
          </div>}
        </fieldset>
        <div className="flex justify-end"><ActionButton guardNavigation={false} aria-busy={busy==='preview'} actionKind="generating" type="button" className={button} onClick={()=>generatePreview()} disabled={!canRecalculate||!selectedYear||(!all&&includedEmployees.length===0)}>{t(busy==='preview'?'previewing':'previewAction')}</ActionButton></div>
      </fieldset>
    </section>
    {job&&<section aria-labelledby="tax-job-title" className="space-y-3 rounded-xl border border-border p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="tax-job-title" className="font-semibold">{t(job.phase==='preview'?'previewProgressTitle':'recalculationProgressTitle')}</h2>
        <TaxStatePill state={jobProgress?.active??'pending'} label={t(`batchStates.${jobProgress?.active??'pending'}`)}/>
      </div>
      <p className="font-mono text-xs">{t('jobReference',{reference:taxBasisJobReference(job.id)})}</p>
      <TaxProgressBar percent={taxBasisProgressPercent(jobProgress?.counts?.processed??0,jobProgress?.counts?.total??0,false)} state={jobProgress?.active??'pending'} label={t('progressLabel')}/>
      {!!jobProgress?.counts?.total&&<p>{t('employeesProcessed',{processed:jobProgress.counts.processed,total:jobProgress.counts.total})}{jobProgress.counts.failures>0&&' · '+t('employeesFailedSoFar',{count:jobProgress.counts.failures})}</p>}
      <p role="status" className="text-xs text-muted-foreground">{t(job.phase==='preview'?'previewInBackground':'recalculationInBackground')}</p>
      {!!jobProgress?.companies.length&&<div className="max-h-72 overflow-y-auto rounded-lg border border-border"><table className="w-full text-left text-sm">
        <thead className="bg-muted/50"><tr><th className="p-3 font-medium">{t('company')}</th><th className="p-3 font-medium">{t('employeesColumn')}</th><th className="w-1/3 p-3 font-medium">{t('progressLabel')}</th><th className="p-3 font-medium">{t('status')}</th></tr></thead>
        <tbody>{jobProgress.companies.map(company=><tr key={company.companyId} className="border-t border-border">
          <td className="p-3">{company.name}</td>
          <td className="p-3 tabular-nums">{t('processedOfTotal',{processed:company.processed,total:company.total})}{company.failures>0&&' · '+t('failedCount',{count:company.failures})}</td>
          <td className="p-3"><TaxProgressBar percent={taxBasisProgressPercent(company.processed,company.total,company.state==='completed')} state={company.state} label={t('companyProgressFor',{company:company.name})}/></td>
          <td className="p-3"><TaxStatePill state={company.state} label={t(`batchStates.${company.state}`)}/></td>
        </tr>)}</tbody>
      </table></div>}
    </section>}
    {companyOutcomes.length>0&&<section className="space-y-3 rounded-xl border border-border p-5">
      <h2 className="font-semibold">{t('outcomes')}</h2>
      <ul className="divide-y divide-border">{companyOutcomes.map((company,index)=><li key={company.id??company.companyId+':'+index} className="flex flex-wrap justify-between gap-3 py-2 text-sm">
        <span>{company.companyName}</span>
        {company.id?<Link className="text-primary underline" href={'/payroll/income-tax-recalculation/'+company.id}>{t('viewDetails')}</Link>:<span>{company.error?company.error:t('noCompanyChanges')}</span>}
      </li>)}</ul>
      {companyOutcomes.some(company=>company.refreshable)&&canRecalculate&&<div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50/40 p-4 dark:border-amber-700 dark:bg-amber-950/10">
        <p className="max-w-3xl text-sm">{t('outdatedHint')}</p>
        <ActionButton guardNavigation={false} actionKind="generating" type="button" className={primary} onClick={()=>generatePreview()} disabled={busy!==null}>{t('refreshPreview')}</ActionButton>
      </div>}
    </section>}
    {error&&<p role="alert" className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive">{error}</p>}
    {preview&&<section className="space-y-5 rounded-xl border border-border p-5" aria-labelledby="tax-basis-preview-title">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="tax-basis-preview-title" className="font-semibold">{t('summary')}</h2><p className="text-xs text-muted-foreground">{t('previewExpires',{time:format.dateTime(new Date(preview.expiresAt),{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'})})}</p></div>
      <p className="text-sm text-muted-foreground">{preview.companyName} · {t('periodRange',{year:preview.year,month:t(`months.${preview.upToMonth}`)})} · {t(preview.selection==='all'?'allEmployees':'selectedEmployees')}</p>
      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{([{key:'beforeTaxable',value:preview.totals.beforeTaxable},{key:'afterTaxable',value:preview.totals.taxable},{key:'difference',value:preview.totals.difference},{key:'afterExempt',value:preview.totals.exempt}] as const).map(item=><div key={item.key} className="rounded-lg bg-muted/40 p-4"><dt className="text-xs text-muted-foreground">{t(item.key)}</dt><dd className="mt-2 text-lg font-semibold tabular-nums">{money(item.value)}</dd></div>)}</dl>
      <p className="text-sm">{t('previewCounts',{eligible:preview.eligibleCount,unchanged:preview.unchangedCount,blocked:preview.blockedCount,skipped:preview.skippedCount??0,records:preview.recordCount})}</p>
      <p className="text-xs text-muted-foreground">{t('totalsHint')}</p>
      <TaxBasisResults employees={preview.employees}/>
      {previewJobId&&totalResultEmployees>PAGE_SIZE&&<nav aria-label={t('employeePagination')} className="flex items-center justify-end gap-3 text-xs">
        <button type="button" className={button} disabled={!resultOffset||loadingResultPage} onClick={()=>pageResults(resultOffset-PAGE_SIZE)}>{t('previous')}</button>
        <span>{t('page',{current:resultOffset/PAGE_SIZE+1,total:Math.ceil(totalResultEmployees/PAGE_SIZE)})}</span>
        <button type="button" className={button} disabled={resultOffset+PAGE_SIZE>=totalResultEmployees||loadingResultPage} onClick={()=>pageResults(resultOffset+PAGE_SIZE)}>{t('next')}</button>
      </nav>}
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4"><p className="max-w-3xl text-xs text-muted-foreground">{t('preserved')}</p>
        <AlertDialog.Root open={confirmOpen} onOpenChange={open=>{if(!busy){setConfirmOpen(open);setAcknowledged(false);}}}>
          <AlertDialog.Trigger asChild><ActionButton aria-busy={busy==='confirm'} type="button" className={primary} disabled={busy!==null||loadingResultPage||preview.eligibleCount===0||!canRecalculate}>{t('recalculateAction',{count:preview.eligibleCount})}</ActionButton></AlertDialog.Trigger>
          <AlertDialog.Portal><AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/45"/><AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-6 text-popover-foreground shadow-xl">
            <AlertDialog.Title className="text-lg font-semibold">{t('confirmTitle')}</AlertDialog.Title>
            <AlertDialog.Description className="mt-3 text-sm text-muted-foreground">{t('confirmDescription',{company:preview.companyName,year:preview.year,month:t(`months.${preview.upToMonth}`),count:preview.eligibleCount,records:preview.recordCount})}</AlertDialog.Description>
            <ul className="my-4 max-h-44 overflow-y-auto rounded-lg border border-border p-3 text-sm">{totalResultEmployees>PAGE_SIZE||previewCompanies.length>1?previewCompanies.map(company=><li key={company.companyId} className="py-1">{company.companyName} · {t('previewCounts',{eligible:company.eligibleCount,unchanged:company.unchangedCount,skipped:company.skippedCount??0,blocked:company.blockedCount,records:company.recordCount})}</li>):eligible.map(employee=><li key={employeeKey(employee)} className="py-1">{employee.employeeNo} · {employee.name}{previewCompanies.length>1&&employee.companyName&&' · '+employee.companyName}</li>)}</ul>
            <p className="text-xs text-muted-foreground">{t('excludedHint',{blocked:preview.blockedCount,skipped:preview.skippedCount??0,unchanged:preview.unchangedCount})}</p><p className="mt-3 text-xs text-muted-foreground">{t('preserved')}</p>
            <label className="mt-4 flex items-start gap-3 text-sm"><input className="mt-1" type="checkbox" checked={acknowledged} disabled={busy!==null} onChange={event=>setAcknowledged(event.target.checked)}/><span>{t('acknowledge')}</span></label>
            <div className="mt-6 flex flex-wrap justify-end gap-3"><AlertDialog.Cancel asChild><ActionButton aria-busy={busy==='confirm'} type="button" className={button} disabled={busy!==null}>{t('cancel')}</ActionButton></AlertDialog.Cancel><ActionButton guardNavigation aria-busy={busy==='confirm'} type="button" className={primary} onClick={confirm} disabled={busy!==null||!acknowledged}>{t(busy==='confirm'?'processing':'confirmAction')}</ActionButton></div>
          </AlertDialog.Content></AlertDialog.Portal>
        </AlertDialog.Root>
      </div>
    </section>}
  </div>;
}
