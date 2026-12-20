'use client';
import {useState,useTransition} from 'react';
import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Field,inputCls} from '@/components/ui';
import {rewardErCaseTemplateCsv} from '@/packs/rewards/er-case-model';
import type {RewardErCaseUploadPreview} from '@/packs/rewards/er-cases';
import {applyErCaseUploadAction,previewErCaseUploadAction,searchErCaseEmployeesAction} from './actions';

type Person={employmentId:string;employeeCode:string;name:string;company:string};
/** 5932fc04: the Add form's employee field: current employees only, searched by name or employee ID. */
export function ErCaseEmployeePicker(){
 const t=useTranslations('rewardDataCentre.erCases');
 const [query,setQuery]=useState(''),[people,setPeople]=useState<Person[]>([]),[picked,setPicked]=useState(''),[pending,start]=useTransition();
 const search=()=>{const q=query.trim();if(q.length<2)return;start(async()=>{setPeople(await searchErCaseEmployeesAction(q));setPicked('');});};
 return<div className="grid gap-2">
  <Field label={t('form.employee')}><div className="flex gap-2">
   <input value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();search();}}} maxLength={80} placeholder={t('form.employeeSearch')} className={inputCls}/>
   <Button type="button" size="sm" variant="outline" disabled={pending||query.trim().length<2} onClick={search}>{t('form.find')}</Button></div></Field>
  <input type="hidden" name="employmentId" value={picked}/>
  {people.length>0&&<fieldset className="grid gap-1 text-sm"><legend className="sr-only">{t('form.employee')}</legend>
   {people.map(p=><label key={p.employmentId} className="inline-flex items-center gap-2"><input type="radio" name="employeePick" required checked={picked===p.employmentId} onChange={()=>setPicked(p.employmentId)}/>
    {p.name} · {p.employeeCode} · {p.company}</label>)}</fieldset>}
  {!pending&&query.trim().length>=2&&people.length===0&&<p className="text-xs text-muted-foreground">{t('form.employeeHelp')}</p>}
 </div>;
}

/** 5932fc04: Download template, then upload an Excel or CSV file; the preview lists rows to add, to update, unchanged and
 *  rejected (with the reason). Save applies the accepted rows only. */
export function ErCaseUpload({back,cancelHref}:{back:string;cancelHref:string}){
 const t=useTranslations('rewardDataCentre.erCases');
 const [preview,setPreview]=useState<RewardErCaseUploadPreview|null>(null),[error,setError]=useState<string|null>(null),[pending,start]=useTransition();
 const download=()=>{const url=URL.createObjectURL(new Blob([rewardErCaseTemplateCsv()],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download='ir-er-cases-template.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),0);};
 const check=(form:HTMLFormElement|null)=>{if(!form)return;const data=new FormData(form);start(async()=>{setError(null);setPreview(null);
  const result=await previewErCaseUploadAction(data);if(result.ok)setPreview(result.preview);else setError(result.error);});};
 const accepted=preview?preview.counts.add+preview.counts.update:0;
 return<ActionNavigateForm action={applyErCaseUploadAction} className="grid max-w-4xl gap-3 rounded-lg border border-border bg-muted/30 p-4">
  <input type="hidden" name="back" value={back}/><input type="hidden" name="token" value={preview?.token??''}/><input type="hidden" name="accepted" value={accepted}/>
  <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold">{t('upload.title')}</p>
   <Button type="button" size="sm" variant="outline" onClick={download}>{t('upload.template')}</Button></div>
  <p className="text-xs text-muted-foreground">{t('upload.help')}</p>
  <Field label={t('upload.file')}><input type="file" name="file" required accept=".csv,.xlsx" className={inputCls} onChange={()=>{setPreview(null);setError(null);}}/></Field>
  <div><Button type="button" size="sm" variant="outline" disabled={pending} onClick={e=>check(e.currentTarget.form)}>{t('upload.preview')}</Button></div>
  {error&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  {preview?.problem&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">{t(`upload.reasons.${preview.problem}`)}</p>}
  {preview&&!preview.problem&&<div className="space-y-2">
   <p className="text-sm" role="status">{t('upload.counts',preview.counts)}</p>
   <div className="max-h-80 overflow-auto rounded-md border border-border"><table className="w-full text-sm"><thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground"><tr>
    <th scope="col" className="px-2 py-1">{t('upload.line')}</th><th scope="col" className="px-2 py-1">{t('columns.employee')}</th><th scope="col" className="px-2 py-1">{t('columns.caseRef')}</th>
    <th scope="col" className="px-2 py-1">{t('columns.rewardYear')}</th><th scope="col" className="px-2 py-1">{t('upload.outcome')}</th></tr></thead>
    <tbody>{preview.rows.map(r=><tr key={r.line} className="border-t border-border"><td className="px-2 py-1 tabular-nums">{r.line}</td>
     <td className="px-2 py-1">{r.name??r.employeeCode}<div className="text-xs text-muted-foreground">{r.employeeCode}</div></td><td className="px-2 py-1">{r.caseRef}</td>
     <td className="px-2 py-1">{r.rewardYear}</td>
     <td className="px-2 py-1">{t(`upload.outcomes.${r.outcome}`)}{r.reason&&<div className="text-xs text-red-700 dark:text-red-300">{t(`upload.reasons.${r.reason}`)}</div>}</td></tr>)}</tbody></table></div>
   {accepted>0&&<Field label={t('upload.reason')}><textarea name="reason" required minLength={10} maxLength={2000} rows={2} className={inputCls}/></Field>}
  </div>}
  <div className="flex gap-2"><Button type="submit" size="sm" disabled={!preview||!!preview.problem||accepted===0}>{t('upload.save',{count:accepted})}</Button>
   <Link href={cancelHref} className="inline-flex items-center rounded-md border border-border px-3 text-sm font-semibold">{t('cancel')}</Link></div>
 </ActionNavigateForm>;
}
