'use client';
/** Board a40dcebd — the YER Branch upload: an Excel or CSV file is read in the browser, previewed on the server (rows
 * to add, rows to update and rejected rows with the reason) and saved only when confirmed. Save applies the accepted
 * rows; the server classifies the same file again first. */
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {Button,inputCls} from '@/components/ui';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import type {YerUploadPreview} from '@/packs/rewards/branch-ratings-model';
import {previewYerUploadAction,saveYerUploadAction} from './yer-actions';

export function YerUpload({year}:{year:number}){
 const t=useTranslations('rewardBranchRatings'),router=useRouter();
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState(''),[reason,setReason]=useState('');
 const [upload,setUpload]=useState<{name:string;csv:string;preview:YerUploadPreview}|null>(null);
 const read=async(file:File)=>{
  setError('');setStatus('');setUpload(null);
  if(file.size>5_000_000||!/\.(csv|xlsx)$/i.test(file.name)){setError(t('errors.file'));return;}
  setBusy(true);
  try{
   const csv=/\.xlsx$/i.test(file.name)?(await(await import('@/lib/spreadsheet')).workbookToCsvTexts(await file.arrayBuffer(),[],false,[],false,false,{maxRows:20001,maxCells:140007,literalCells:true})).first:await file.text();
   const r=await previewYerUploadAction(year,csv);
   if(r.ok)setUpload({name:file.name,csv,preview:r.value});else setError(r.error);
  }catch{setError(t('errors.file'));}finally{setBusy(false);}
 };
 const accepted=upload?upload.preview.add.length+upload.preview.update.length:0;
 const save=async()=>{
  if(!upload)return;setBusy(true);setError('');
  try{const r=await saveYerUploadAction(year,upload.csv,reason);
   if(r.ok){setStatus(r.value.queued?t('yer.uploadedQueued',{count:r.value.added+r.value.updated}):t('yer.uploaded',{count:r.value.added+r.value.updated}));setUpload(null);setReason('');redrawPageKeepingFrame(router);}
   else setError(r.error);}
  catch{setError(t('errors.failed'));}finally{setBusy(false);}
 };
 return<div className="space-y-3" data-yer-upload>
  <label className="flex flex-wrap items-center gap-2 text-sm">{t('yer.file')}<input type="file" accept=".csv,.xlsx" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void read(f);}} className="text-sm"/></label>
  {busy&&<p role="status" className="text-sm">{t('working')}</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {status&&<p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{status}</p>}
  {upload&&<div className="space-y-3 rounded-lg border border-border p-4 shadow-sm" data-yer-upload-preview>
   <h3 className="text-base font-semibold">{t('previewTitle',{file:upload.name})}</h3>
   <div className="flex flex-wrap gap-2 text-xs font-semibold"><span className="rounded-full bg-emerald-50 px-3 py-1 text-emerald-700">{t('toAdd',{count:upload.preview.add.length})}</span>
    <span className="rounded-full bg-sky-50 px-3 py-1 text-sky-700">{t('toUpdate',{count:upload.preview.update.length})}</span>
    {upload.preview.unchanged>0&&<span className="rounded-full bg-muted px-3 py-1 text-muted-foreground">{t('unchanged',{count:upload.preview.unchanged})}</span>}
    <span className="rounded-full bg-red-50 px-3 py-1 text-red-700">{t('rejected',{count:upload.preview.rejected.length})}</span></div>
   {upload.preview.rejected.length>0&&<div className="max-h-72 overflow-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-muted-foreground"><th scope="col" className="py-1">{t('row')}</th><th scope="col" className="py-1">{t('yer.employeeId')}</th><th scope="col" className="py-1">{t('why')}</th></tr></thead>
    <tbody className="divide-y divide-border">{upload.preview.rejected.slice(0,500).map(r=><tr key={r.line}><td className="py-1 tabular-nums">{r.line}</td><td className="py-1">{r.employeeCode}</td>
     <td className="py-1">{t(`yer.reasons.${r.reason}`,{value:r.value??'',year})}</td></tr>)}</tbody></table></div>}
   <div className="flex flex-wrap items-end gap-2"><label className="grid min-w-72 flex-1 gap-1 text-sm">{t('yer.reasonOptional')}<input value={reason} onChange={e=>setReason(e.target.value)} maxLength={4000} className={inputCls}/></label>
    <Button type="button" variant="outline" disabled={busy} onClick={()=>setUpload(null)}>{t('cancel')}</Button>
    <Button type="button" disabled={busy||!accepted||(reason.trim().length>0&&reason.trim().length<10)} onClick={save}>{t('saveRows',{count:accepted})}</Button></div>
  </div>}
 </div>;
}
