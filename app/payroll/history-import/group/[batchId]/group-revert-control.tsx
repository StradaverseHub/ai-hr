'use client';
import {ActionButton} from '@/components/ui/action-button';
import {useCallback,useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {previewHistoryRevertAction,revertHistoryUploadAction} from '../../workflow-actions';
import {HistoryJobPanel} from '../../history-job-progress';
import {HistoryMaintenanceImpacts} from '../../maintenance-impact';
import {RevisionPreview} from '../../revision-preview';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import type {HistoryRevisionPlan} from '@/lib/payroll-history-revisions';
import type {PayrollHistoryMaintenanceImpact,PayrollHistoryRevertScope} from '@/lib/payroll-history-maintenance';
import type {BulkJobProgress} from '@/lib/bulk-job';

/**
 * 02e2e6f6 — Revert the imports of a combined "By Import" row, limited to this company, period and pay cycle.
 * Choose all of them or any of them (an import already reverted here is not offered), give one reason, review (the before-and-after values and the later months that used this history:
 * processed months are marked Reprocess Required, closed months keep what was issued and show a notice), acknowledge,
 * confirm. The chosen imports are removed by ONE reviewed removal, run as one all-or-nothing background job (one
 * transaction: if any import's revert is refused, nothing is removed); the screen follows it, then redraws below the frame.
 * The service re-checks everything at review and again at confirmation.
 */
export function GroupRevertControl({scope,imports}:{scope:PayrollHistoryRevertScope;imports:{attemptId:string;label:string}[]}){
 const g=useTranslations('payroll.historyGroup'),m=useTranslations('payrollHistoryMaintenance'),t=useTranslations('payroll.historyRevisions'),router=useRouter();
 // Kept in the row's own order (newest import first), whatever order they were ticked in.
 const [chosen,setChosen]=useState<Set<string>>(()=>new Set(imports.length===1?[imports[0].attemptId]:[])),[reason,setReason]=useState('');
 const selected=imports.filter(item=>chosen.has(item.attemptId)).map(item=>item.attemptId),anchor=selected[0]??'';
 const toggle=(id:string,on:boolean)=>{setChosen(prior=>{const next=new Set(prior);if(on)next.add(id);else next.delete(id);return next;});};
 const [count,setCount]=useState(0),[plan,setPlan]=useState<HistoryRevisionPlan|null>(null),[impact,setImpact]=useState<PayrollHistoryMaintenanceImpact[]>([]);
 const [previewHash,setPreviewHash]=useState<string|null>(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[jobId,setJobId]=useState<string|null>(null);
 const reset=()=>{setPreviewHash(null);setConfirmed(false);setPlan(null);setImpact([]);};
 async function review(){
  if(!anchor||!reason.trim())return;setBusy(true);setError(null);reset();
  try{const result=await previewHistoryRevertAction(anchor,{scope,reason,...(selected.length>1?{alsoAttemptIds:selected.slice(1)}:{})});if(!result.ok)setError(result.error??t('failed'));else{setCount(result.result.count);setPlan(result.result.plan??null);setImpact(result.result.impact??[]);setPreviewHash(result.result.previewHash);}}
  catch{setError(t('failed'));}finally{setBusy(false);}
 }
 const finished=useCallback((job:BulkJobProgress)=>{setJobId(null);setBusy(false);reset();if(job.state!=='completed')setError(job.error??t('failed'));redrawPageKeepingFrame(router);},[router,t]);
 async function revert(){
  if(!previewHash)return;setBusy(true);setError(null);let following=false;
  try{const result=await revertHistoryUploadAction(anchor,previewHash,{acknowledgeWarnings:confirmed});if(!result.ok){setError(result.error??t('failed'));reset();}else{following=true;setJobId(result.jobId);}}
  catch{setError(t('failed'));reset();}finally{if(!following)setBusy(false);}
 }
 const field='min-h-11 w-full rounded-lg border px-3 py-2 text-sm';
 return <div className="space-y-3" data-history-group-revert>
  <p className="text-sm text-muted-foreground">{g('revertHelp')}</p>
  {!previewHash?<div className="space-y-3">
   <fieldset className="space-y-2"><legend className="text-sm font-medium">{g('revertChoose')}</legend>
    {imports.length>1&&<label className="flex min-h-11 items-start gap-3 text-sm font-medium"><input type="checkbox" checked={selected.length===imports.length} disabled={busy} onChange={event=>setChosen(new Set(event.target.checked?imports.map(item=>item.attemptId):[]))} className="mt-1"/><span>{g('revertChooseAll',{n:imports.length})}</span></label>}
    {imports.map(item=><label key={item.attemptId} className="flex min-h-11 items-start gap-3 text-sm"><input type="checkbox" name="history-group-revert-import" value={item.attemptId} checked={chosen.has(item.attemptId)} disabled={busy} onChange={event=>toggle(item.attemptId,event.target.checked)} className="mt-1"/><span>{item.label}</span></label>)}
   </fieldset>
   <label className="block space-y-1 text-sm"><span className="font-medium">{g('revertReason')}</span>
    <textarea className={field} rows={3} maxLength={2000} required value={reason} disabled={busy} onChange={event=>setReason(event.target.value)}/>
    <span className="block text-xs text-muted-foreground">{g('revertReasonHelp')}</span></label>
   <ActionButton type="button" className="min-h-11 rounded-lg border px-4 py-2 text-sm font-medium disabled:opacity-40" disabled={busy||!anchor||!reason.trim()} aria-busy={busy} onClick={review}>{busy?t('working'):g('revertReview')}</ActionButton>
  </div>:<div className="space-y-3">
   <p className="text-sm">{m('revertReview',{count})}</p>{plan&&<RevisionPreview plan={plan}/>}
   <div className="space-y-2 rounded-lg bg-muted/50 p-3 text-sm"><h3 className="font-medium">{m('impact')}</h3><p>{g('revertImpactHelp')}</p><HistoryMaintenanceImpacts items={impact}/></div>
   {count===0&&<p role="status" className="text-sm">{m('noChange')}</p>}
   <label className="flex min-h-11 items-start gap-3 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)} className="mt-1"/><span>{t('revertAcknowledgement')}</span></label>
   <div className="flex flex-wrap gap-3">
    <ActionButton guardNavigation aria-busy={busy} type="button" disabled={!confirmed||busy||count===0} className="min-h-11 rounded-lg border border-destructive px-4 py-2 text-sm font-medium text-destructive disabled:opacity-40" onClick={revert}>{busy?t('working'):t('revert')}</ActionButton>
    <ActionButton guardNavigation aria-busy={busy} type="button" disabled={busy} className="min-h-11 rounded-lg border px-4 py-2 text-sm" onClick={reset}>{t('cancel')}</ActionButton>
   </div>
  </div>}
  {jobId&&<HistoryJobPanel jobId={jobId} onFinished={finished}/>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </div>;
}
