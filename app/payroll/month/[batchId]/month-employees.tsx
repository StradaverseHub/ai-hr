'use client';
import Link from 'next/link';
import {useCallback,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {ActionButton} from '@/components/ui/action-button';
import {previewHistoryRevertAction,revertHistoryUploadAction} from '../../history-import/workflow-actions';
import {HistoryJobPanel} from '../../history-import/history-job-progress';
import {HistoryMaintenanceImpacts} from '../../history-import/maintenance-impact';
import {RevisionPreview} from '../../history-import/revision-preview';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import type {HistoryRevisionPlan} from '@/lib/payroll-history-revisions';
import type {PayrollHistoryMaintenanceImpact} from '@/lib/payroll-history-maintenance';
import type {BulkJobProgress} from '@/lib/bulk-job';
import type {PayrollMonthSource,PayrollMonthStatus} from '@/lib/payroll-month';

/** One employee of the month view, already labelled and formatted by the server page. */
export type MonthEmployeeRow={employmentId:string;code:string;name:string;source:PayrollMonthSource;status:PayrollMonthStatus;
 from:string;fromHref:string|null;net:string;attemptId:string|null;cycleId:string|null};

const STATUS_PILL:Record<PayrollMonthStatus,string>={
 processed:'bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-400',
 reprocess_required:'bg-amber-100 text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/40',
 closed:'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400',
 imported:'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300',
 not_processed:'bg-muted text-muted-foreground',
};
const TH='px-3 py-2 text-left text-xs font-medium text-muted-foreground';
const TD='px-3 py-2 text-sm';

/**
 * 2c3ed4c6 — the month view's employees, and "Revert selected": tick By Import employees (of one pay cycle at a time;
 * a System Processed employee is never offered), give a reason, review, confirm. The review is the service's own
 * (previewPayrollHistoryRevert with the chosen employees): each employee and month that will be removed, with the
 * before-and-after values, and what those results were already used for (a bank file exported, a statutory return
 * generated, a later month calculated from them). Confirming always needs the tick; the service refuses a revert of
 * results that were already used without it. The removal runs as one all-or-nothing background job; the screen follows
 * it, then redraws below the frame. The service re-checks everything at review and again at confirmation.
 */
export function MonthEmployees({rows,revert,companyId,period}:{rows:MonthEmployeeRow[];revert:boolean;companyId:string;period:string}){
 const t=useTranslations('payroll.month'),g=useTranslations('payroll.historyGroup'),m=useTranslations('payrollHistoryMaintenance'),h=useTranslations('payroll.historyRevisions'),router=useRouter();
 const [chosen,setChosen]=useState<Set<string>>(()=>new Set()),[reason,setReason]=useState('');
 const picked=rows.filter(row=>chosen.has(row.employmentId)),cycleId=picked[0]?.cycleId??null;
 const selectable=(row:MonthEmployeeRow)=>revert&&row.source==='import'&&!!row.attemptId&&!!row.cycleId&&(cycleId===null||row.cycleId===cycleId);
 const [review,setReview]=useState<{attemptId:string;count:number;previewHash:string;plan:HistoryRevisionPlan|null;impact:PayrollHistoryMaintenanceImpact[];used:boolean}|null>(null);
 const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[jobId,setJobId]=useState<string|null>(null);
 const reset=()=>{setReview(null);setConfirmed(false);};
 const toggle=(id:string,on:boolean)=>{reset();setChosen(prior=>{const next=new Set(prior);if(on)next.add(id);else next.delete(id);return next;});};
 async function start(){
  if(!picked.length||!cycleId||!reason.trim())return;setBusy(true);setError(null);reset();
  try{
   const result=await previewHistoryRevertAction(picked[0].attemptId!,{scope:{companyId,period,cycleId,employmentIds:picked.map(row=>row.employmentId)},reason});
   if(!result.ok)setError(result.error??h('failed'));
   else setReview({attemptId:result.result.attemptId,count:result.result.count,previewHash:result.result.previewHash,plan:result.result.plan??null,impact:result.result.impact??[],used:result.result.acknowledgementRequired===true});
  }catch{setError(h('failed'));}finally{setBusy(false);}
 }
 const finished=useCallback((job:BulkJobProgress)=>{setJobId(null);setBusy(false);setReview(null);setConfirmed(false);if(job.state!=='completed')setError(job.error??h('failed'));else setChosen(new Set());redrawPageKeepingFrame(router);},[router,h]);
 async function confirm(){
  if(!review)return;setBusy(true);setError(null);let following=false;
  try{const result=await revertHistoryUploadAction(review.attemptId,review.previewHash,{acknowledgeWarnings:confirmed});if(!result.ok){setError(result.error??h('failed'));reset();}else{following=true;setJobId(result.jobId);}}
  catch{setError(h('failed'));reset();}finally{if(!following)setBusy(false);}
 }
 const field='min-h-11 w-full rounded-lg border px-3 py-2 text-sm';
 return <div className="space-y-3" data-payroll-month-employees>
  <div className="relative overflow-x-auto"><table className="w-full">
   <thead><tr>
    {revert&&<th className={`${TH} w-10`}><span className="sr-only">{t('colSelect')}</span></th>}
    <th className={TH}>{g('colEmployeeCode')}</th><th className={TH}>{g('colEmployee')}</th><th className={TH}>{t('colSource')}</th>
    <th className={TH}>{t('colStatus')}</th><th className={TH}>{t('colFrom')}</th><th className={`${TH} text-right`}>{t('colNetPay')}</th>
   </tr></thead>
   <tbody className="divide-y">{rows.map(row=>{const on=chosen.has(row.employmentId);return <tr key={row.employmentId} data-payroll-month-employee={row.employmentId} data-source={row.source} data-status={row.status} className={on?'bg-primary/5':undefined}>
    {revert&&<td className={TD}>{row.source==='import'
     ?<input type="checkbox" className="size-4" aria-label={t('selectEmployee',{name:row.name})} checked={on} disabled={busy||!!jobId||(!on&&!selectable(row))} onChange={event=>toggle(row.employmentId,event.target.checked)}/>
     :null}</td>}
    <td className={`${TD} tabular-nums`}>{row.code}</td>
    <td className={TD}>{row.name}</td>
    <td className={TD}><span className={`inline-flex rounded-full border px-2 py-0.5 text-xs ${row.source==='import'?'border-violet-300 text-violet-700 dark:text-violet-300':'text-muted-foreground'}`}>{t(`source.${row.source}`)}</span></td>
    <td className={TD}><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_PILL[row.status]}`}>{t(`status.${row.status}`)}</span></td>
    <td className={`${TD} text-muted-foreground`}>{row.fromHref?<Link className="hover:underline" href={row.fromHref}>{row.from}</Link>:row.from}</td>
    <td className={`${TD} text-right tabular-nums`}>{row.net}</td>
   </tr>;})}</tbody>
  </table></div>
  {revert&&<div className="space-y-3 border-t pt-3">
   <p className="text-xs text-muted-foreground">{t('selectHelp')}</p>
   {picked.length>0&&!review&&<div className="space-y-3">
    <p className="text-sm font-medium" role="status">{t('selectedCount',{n:picked.length})}</p>
    <label className="block space-y-1 text-sm"><span className="font-medium">{g('revertReason')}</span>
     <textarea className={field} rows={2} maxLength={2000} required value={reason} disabled={busy} onChange={event=>setReason(event.target.value)}/>
     <span className="block text-xs text-muted-foreground">{g('revertReasonHelp')}</span></label>
    <ActionButton type="button" className="min-h-11 rounded-lg border border-amber-400 px-4 py-2 text-sm font-medium disabled:opacity-40" disabled={busy||!reason.trim()} aria-busy={busy} onClick={start}>{busy?h('working'):t('revertSelected',{n:picked.length})}</ActionButton>
   </div>}
   {review&&<section className="space-y-3 rounded-lg border p-4" aria-labelledby="payroll-month-revert-review" data-payroll-month-revert-review>
    <h3 id="payroll-month-revert-review" className="font-semibold">{t('reviewHeading')}</h3>
    <p className="text-sm">{m('revertReview',{count:review.count})}</p>
    {review.plan&&<RevisionPreview plan={review.plan}/>}
    <p className="text-sm text-muted-foreground">{t('reviewUnchanged')}</p>
    {review.used&&<div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:bg-amber-500/10"><p className="font-medium">{t('usedHeading')}</p><p>{g('revertImpactHelp')}</p><HistoryMaintenanceImpacts items={review.impact}/></div>}
    {!review.used&&review.impact.length>0&&<HistoryMaintenanceImpacts items={review.impact}/>}
    {review.count===0&&<p role="status" className="text-sm">{m('noChange')}</p>}
    <label className="flex min-h-11 items-start gap-3 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)} className="mt-1"/><span>{review.used?t('acknowledgeUsed'):h('revertAcknowledgement')}</span></label>
    <p className="text-xs text-muted-foreground">{t('afterRevert')}</p>
    <div className="flex flex-wrap gap-3">
     <ActionButton guardNavigation aria-busy={busy} type="button" disabled={busy} className="min-h-11 rounded-lg border px-4 py-2 text-sm" onClick={reset}>{h('cancel')}</ActionButton>
     <ActionButton guardNavigation aria-busy={busy} type="button" disabled={!confirmed||busy||review.count===0} className="min-h-11 rounded-lg border border-destructive px-4 py-2 text-sm font-medium text-destructive disabled:opacity-40" onClick={confirm}>{busy?h('working'):t('revertRecords',{n:review.count})}</ActionButton>
    </div>
   </section>}
  </div>}
  {jobId&&<HistoryJobPanel jobId={jobId} onFinished={finished}/>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </div>;
}
