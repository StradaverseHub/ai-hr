'use client';
import { ActionButton } from '@/components/ui/action-button';
import {useAssistantImportIntake} from '@/components/assistant/import-handoff';
import {useCallback,useRef,useState} from 'react';
import {useTranslations} from 'next-intl';
import Link from 'next/link';
import {buildPayrollHistoryWorkbook,PAYROLL_HISTORY_XLSX_FILENAME} from '@/lib/import-template-xlsx';
import {PAYROLL_HISTORY_HEADERS} from '@/lib/payroll-history-import-schema';
import {historyRecordKey,historyItemCounts,HISTORY_CLOSED_REASON_MAX,type HistoryRevisionPlan,type HistoryRevisionRow} from '@/lib/payroll-history-revisions';
import {confirmHistoryUploadAction} from './workflow-actions';
import {RevisionPreview} from './revision-preview';
import {HistoryJobPanel} from './history-job-progress';
import type {BulkJobProgress} from '@/lib/bulk-job';

type Code={code:string;label:string;destination:string;direction:string};
const button='inline-flex min-h-11 items-center justify-center rounded-lg border px-4 py-2 text-sm font-medium disabled:opacity-40';
export function HistoryWorkflow({codes}:{codes:Code[]}){
 const m=useTranslations('payrollHistoryMaintenance'),t=useTranslations('payroll.historyRevisions'),old=useTranslations('payroll.historyImport');
 const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<{attemptId:string;plan:HistoryRevisionPlan}|null>(null);
 const [busy,setBusy]=useState<'validate'|'confirm'|'template'|null>(null),[error,setError]=useState<string|null>(null),[confirmed,setConfirmed]=useState(false),[ticked,setTicked]=useState<Set<string>>(new Set()),[maintenanceMode,setMaintenanceMode]=useState<'replace'|'update_listed'>('replace'),[acknowledged,setAcknowledged]=useState(false),[warningsAcknowledged,setWarningsAcknowledged]=useState(false),[skipped,setSkipped]=useState(0),[done,setDone]=useState(false);
 // Board 6a93d02e — a closed month needs a reason and an explicit acknowledgement; the result counts the applied rows.
 const [closedReason,setClosedReason]=useState(''),[closedAck,setClosedAck]=useState(false),[applied,setApplied]=useState<HistoryRevisionRow[]>([]);
 const operation=useRef<string|null>(null);
 // The confirmation commits in the background; the panel follows the job and hands back its outcome.
 const [jobId,setJobId]=useState<string|null>(null);
 const finished=useCallback((job:BulkJobProgress)=>{
  setJobId(null);setBusy(null);
  if(job.state==='completed'){setSkipped(Number((job.result as {skippedReplacements?:number}|null)?.skippedReplacements??0));setDone(true);}
  else setError(job.error??t('failed'));
 },[t]);
 async function validate(){
  if(!file||busy)return;setBusy('validate');setError(null);setDone(false);setConfirmed(false);setTicked(new Set());setAcknowledged(false);setWarningsAcknowledged(false);setSkipped(0);setClosedAck(false);setApplied([]);
  try{
   operation.current??=crypto.randomUUID();
   const response=await fetch('/payroll/history-import/upload?name='+encodeURIComponent(file.name)+'&mode='+maintenanceMode,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Upload-Operation':operation.current},body:file});
   const data=await response.json();if(!response.ok)throw new Error(data.error??t('failed'));
   setPreview(data);
  }catch(error){setError(error instanceof Error?error.message:t('failed'));}finally{setBusy(null);}
 }
 // d28501b8 r2 — replacements are chosen record by record. "Import new records only" ticks none.
 async function commit(mode:'all'|'ticked'|'new'){
  if(!preview||busy)return;setBusy('confirm');setError(null);
  const selection=mode==='ticked'?{confirmReplacement:true,selectedRecordKeys:[...ticked]}:mode==='new'?{confirmReplacement:false,skipReplacements:true}:{confirmReplacement:false};
  setApplied(preview.plan.rows.filter(row=>row.operation==='create'||row.operation==='replace'&&mode==='ticked'&&ticked.has(historyRecordKey(row))));
  let following=false;
  try{const result=await confirmHistoryUploadAction({attemptId:preview.attemptId,previewHash:preview.plan.previewHash,...selection,...(!preview.plan.maintenance?{acknowledgeWarnings:warningsAcknowledged}:{}),...(mode==='ticked'&&closedRows.length?{closedMonths:{acknowledged:closedAck,reason:closedReason}}:{})});
   if(!result.ok)setError(result.error??t('failed'));else if('jobId' in result&&result.jobId){following=true;setJobId(result.jobId);}else if('result' in result&&result.result){setSkipped(result.result.skippedReplacements??0);setDone(true);}}
  catch{setError(t('failed'));}finally{if(!following)setBusy(null);}
 }
 async function template(){
  setBusy('template');setError(null);
  try{const bytes=await buildPayrollHistoryWorkbook({title:old('codeReference'),note:old('codeReferenceHint'),code:old('colCode'),label:old('colCodeLabel'),destination:old('colDestination'),direction:old('colDirection'),
    category:old('colCategory'),amountType:old('colAmountType'),sampleNote:old('sampleNote'),
    categoryNames:{basic:old('categories.basic'),earning:old('categories.earning'),deduction:old('categories.deduction'),employeeStatutory:old('categories.employeeStatutory'),employerStatutory:old('categories.employerStatutory'),payrollTotal:old('categories.payrollTotal')},
    amountTypeNames:{employee:old('amountTypes.employee'),employer:old('amountTypes.employer'),check:old('amountTypes.check')}},codes);
   const url=URL.createObjectURL(new Blob([bytes as BlobPart],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})),link=document.createElement('a');link.href=url;link.download=PAYROLL_HISTORY_XLSX_FILENAME;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch{setError(t('failed'));}finally{setBusy(null);}
 }
 useAssistantImportIntake('payroll_history',text=>{setFile(new File([text],'assistant-prepared.csv',{type:'text/csv'}));setPreview(null);operation.current=null;setDone(false);},setError);
 const replaceable=preview?preview.plan.rows.filter(row=>row.operation==='replace'):[];
 const newWarnings=preview?preview.plan.rows.filter(row=>row.operation==='create').flatMap(row=>row.warnings??[]):[];
 const warnings=[...new Set([...newWarnings,...replaceable.filter(row=>ticked.has(historyRecordKey(row))).flatMap(row=>row.warnings??[])])];
 const closedRows=replaceable.filter(row=>row.closedTarget&&ticked.has(historyRecordKey(row)));
 const closedMonths=[...new Map(closedRows.map(row=>[row.companyId+':'+row.period,row])).values()];
 const closedBlocked=closedRows.length>0&&(!closedAck||!closedReason.trim()||closedReason.length>HISTORY_CLOSED_REASON_MAX);
 const itemCounts=historyItemCounts(applied),failedRows=preview?[...new Set([...preview.plan.rows.filter(row=>row.operation==='invalid').flatMap(row=>row.rowNums),...preview.plan.issues.map(issue=>issue.rowNum)])].length:0;
 // Existing receipts retain their acknowledgement contract; reviewed maintenance uses one normal confirmation.
 const legacyAcknowledgement=!!preview&&!preview.plan.maintenance;
 const blocked=!preview||busy!==null||!confirmed||preview.plan.counts.invalid>0||preview.plan.issues.length>0;
 return <div className="space-y-6" aria-busy={busy!==null}>
  <section className="space-y-4 rounded-xl border bg-card p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="font-semibold">{t('fileTitle')}</h2><p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t('fileHint')}</p></div><ActionButton aria-busy={busy==='template'} type="button" onClick={template} disabled={busy!==null} className={button}>{busy==='template'?t('working'):t('template')}</ActionButton></div>
   <fieldset className="space-y-3 rounded-lg border border-border p-4" disabled={busy!==null}><legend className="px-1 text-sm font-medium">{m('importMode')}</legend>{(['replace','update_listed'] as const).map(mode=><label key={mode} className="flex min-h-11 cursor-pointer items-start gap-3 text-sm"><input className="mt-1" type="radio" name="history-import-mode" checked={maintenanceMode===mode} onChange={()=>{setMaintenanceMode(mode);setPreview(null);setConfirmed(false);setTicked(new Set());setAcknowledged(false);setWarningsAcknowledged(false);setClosedAck(false);setDone(false);operation.current=null;}}/><span><strong className="block font-medium">{m(mode)}</strong><span className="mt-1 block text-muted-foreground">{m(mode+'Help')}</span></span></label>)}<p className="text-sm text-muted-foreground">{m('sameColumns')}</p></fieldset>
   <p className="text-xs text-muted-foreground">{PAYROLL_HISTORY_HEADERS.join(' · ')}</p>
   <label className="block text-sm font-medium">{t('file')}<input type="file" accept=".csv,.xls,.xlsx" disabled={busy!==null} className="mt-2 block w-full rounded-lg border p-3 text-sm" onChange={event=>{setFile(event.target.files?.[0]??null);operation.current=null;setPreview(null);setDone(false);setError(null);}}/></label>
   {file&&file.size>10*1024*1024&&<p role="alert" className="text-sm text-destructive">{t('tooLarge')}</p>}
   <ActionButton guardNavigation={false} aria-busy={busy==='validate'} actionKind="uploading" type="button" onClick={validate} disabled={!file||file.size>10*1024*1024||busy!==null} className={button+' bg-primary text-primary-foreground'}>{busy==='validate'?t('validating'):t('validate')}</ActionButton>
  </section>
  {error&&<p role="alert" className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive">{error}</p>}
  {preview&&<section className="space-y-5 rounded-xl border bg-card p-5"><div className="flex flex-wrap justify-between gap-3"><h2 className="font-semibold">{done?t('results'):t('preview')}{file&&<span className="mt-1 block break-all text-sm font-normal text-muted-foreground">{file.name}</span>}</h2><Link className="text-sm font-medium text-primary underline" href={'/payroll/history-import/logs/'+preview.attemptId}>{t('openLog')}</Link></div>
   <RevisionPreview key={preview.attemptId} plan={preview.plan} selection={done||!replaceable.length?undefined:{ticked,toggle:key=>{setAcknowledged(false);setWarningsAcknowledged(false);setTicked(prev=>{const next=new Set(prev);if(!next.delete(key))next.add(key);return next;});},
    toggleAll:on=>{setAcknowledged(false);setWarningsAcknowledged(false);setTicked(on?new Set(replaceable.map(historyRecordKey)):new Set());}}}/>
   {jobId&&<HistoryJobPanel jobId={jobId} onFinished={finished}/>}
   {!done&&preview.plan.rows.some(row=>row.otherCompany)&&<div className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-50/40 p-4 text-sm dark:bg-amber-500/5"><p className="font-medium">{t('otherCompanyTitle')}</p><ul className="list-disc space-y-1 pl-5">{preview.plan.rows.filter(row=>row.otherCompany).map(row=><li key={historyRecordKey(row)}>{t('otherCompanyRow',{employee:row.employeeNo,name:row.employeeName??'',period:row.period,company:row.companyName})}</li>)}</ul></div>}
   {done?<div role="status" className="space-y-1 rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm"><p>{t('success')}{skipped>0&&<> {t('successSkipped',{count:skipped})}</>}</p>{preview.plan.maintenance&&<p className="font-medium" data-history-item-counts>{m('closedMonth.itemCounts',itemCounts)} · {m('closedMonth.failedRows',{count:failedRows})}</p>}</div>:<div className="space-y-3 border-t pt-4"><p className="text-sm text-muted-foreground">{t('atomicHint')}</p><p className="rounded-lg bg-muted/50 p-3 text-sm">{m('impactHelp')}</p>
    {replaceable.length>0&&<div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-50/40 p-4 text-sm dark:bg-amber-500/5">
     {ticked.size===0?<p>{maintenanceMode==='update_listed'?m('selectListedHint'):t('tickHint')}</p>:<>
      <p className="font-medium">{t('tickedTitle',{count:ticked.size})}</p>
      {legacyAcknowledgement&&<label className="flex min-h-11 items-start gap-3"><input type="checkbox" className="mt-1" checked={acknowledged} onChange={event=>setAcknowledged(event.target.checked)} disabled={busy!==null}/><span>{t('acknowledge')}</span></label>}
     </>}
    </div>}
    {warnings.length>0&&<div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-50/40 p-4 text-sm dark:bg-amber-500/5"><p>{legacyAcknowledgement?t('warningsTitle'):m('impact')}</p><ul className="list-disc space-y-1 pl-5">{warnings.map(w=><li key={w}>{w}</li>)}</ul>
     {legacyAcknowledgement&&<label className="flex min-h-11 items-start gap-3"><input type="checkbox" className="mt-1" checked={warningsAcknowledged} onChange={event=>setWarningsAcknowledged(event.target.checked)} disabled={busy!==null}/><span>{t('acknowledgeWarnings')}</span></label>}
    </div>}
    {closedMonths.length>0&&<div className="space-y-3 rounded-lg border border-orange-400/50 bg-orange-50/50 p-4 text-sm dark:bg-orange-500/5" data-closed-month-confirm>
     {closedMonths.map(row=><div key={row.companyId+':'+row.period} className="space-y-2"><p className="font-semibold">{m('closedMonth.title',{period:row.period,company:row.companyName})}</p>
      <p className="rounded-md border border-orange-300/60 bg-orange-50 p-3 dark:border-orange-500/30 dark:bg-orange-500/10">{row.closedTarget?.closedOn?m('closedMonth.closedOn',{date:row.closedTarget.closedOn}):m('closedMonth.closedNoDate')}</p>
      {!!row.closedTarget?.statutoryFiles.length&&<p><strong>{m('closedMonth.producedLabel')}</strong> {m('closedMonth.produced',{files:row.closedTarget.statutoryFiles.join(', ')})}</p>}
      <p><strong>{m('closedMonth.afterLabel')}</strong> {m('closedMonth.after',{period:row.period,count:closedRows.filter(other=>other.closedTarget?.batchId===row.closedTarget?.batchId).length,year:row.period.slice(0,4)})}</p></div>)}
     <label className="block font-medium">{m('closedMonth.reason')}<textarea className="mt-1 block w-full rounded-lg border p-2 text-sm font-normal" rows={2} maxLength={HISTORY_CLOSED_REASON_MAX} value={closedReason} onChange={event=>setClosedReason(event.target.value)} disabled={busy!==null} required/></label>
     <label className="flex min-h-11 items-start gap-3"><input type="checkbox" className="mt-1" checked={closedAck} onChange={event=>setClosedAck(event.target.checked)} disabled={busy!==null}/><span>{m('closedMonth.acknowledge',{months:closedMonths.map(row=>row.period).join(', ')})}</span></label>
    </div>}
    <label className="flex min-h-11 items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)} disabled={busy!==null}/><span>{t('confirmation')}</span></label>
    <div className="flex flex-wrap gap-3">
     {replaceable.length>0?<>
      <ActionButton guardNavigation={true} aria-busy={busy==='confirm'} actionKind="submitting" type="button" className={button+' bg-primary text-primary-foreground'} onClick={()=>commit('ticked')} disabled={blocked||ticked.size===0||closedBlocked||(legacyAcknowledgement&&(!acknowledged||(warnings.length>0&&!warningsAcknowledged)))}>{busy==='confirm'?t('importing'):preview.plan.maintenance?.mode==='update_listed'?m('confirmChanges'):t('confirmOverwrite')}</ActionButton>
      {preview.plan.counts.created>0&&<ActionButton guardNavigation={true} aria-busy={busy==='confirm'} actionKind="submitting" type="button" className={button} onClick={()=>commit('new')} disabled={blocked||(legacyAcknowledgement&&newWarnings.length>0&&!warningsAcknowledged)}>{t('importNewOnly')}</ActionButton>}
     </>:<ActionButton guardNavigation={true} aria-busy={busy==='confirm'} actionKind="submitting" type="button" className={button+' bg-primary text-primary-foreground'} onClick={()=>commit('all')} disabled={blocked||(legacyAcknowledgement&&newWarnings.length>0&&!warningsAcknowledged)}>{busy==='confirm'?t('importing'):t('import')}</ActionButton>}
     <button type="button" className={button} onClick={()=>{setPreview(null);setConfirmed(false);setTicked(new Set());setAcknowledged(false);setWarningsAcknowledged(false);operation.current=null;}} disabled={busy!==null}>{t('cancel')}</button></div>
   </div>}
  </section>}
 </div>;
}
