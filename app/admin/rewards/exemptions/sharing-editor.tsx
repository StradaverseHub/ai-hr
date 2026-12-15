'use client';
/** Board 189d139a — Configuration › Exemptions, the second exemption type: "Budget sharing within Business Unit". One row
 * per Business Unit of the cycle; Group Rewards, CTRO or HR Admin (Rewards) with Limit Controls edit authority grants,
 * changes or removes it. Every field of the plan: Business Unit, companies included (all ticked by default), reward year
 * (the cycle shown), budgets covered, approved by, approval date, approval reference with optional attachments, and the
 * reason (given in "Review before saving"). Readers with view access see the same table read-only. */
import {useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {useTranslations} from 'next-intl';
import {Paperclip,Plus,X} from 'lucide-react';
import {Button,inputCls,tableWrapCls,theadCls,thCls,tbodyCls} from '@/components/ui';
import {ReviewBeforeSavingDialog} from '../review-before-saving';
import {addSharingEvidenceAction,previewSharingAction,saveSharingAction,type ExemptionReview,type SharingInput} from './actions';

export type SharingView={businessUnitId:string;businessUnit:string;companies:{id:string;name:string}[];row:null|{id:string;active:boolean;salary:boolean;bonus:boolean;
 companyIds:string[];approvedBy:string;approvalDate:string;approvalReference:string;reason:string;revision:number;lastChange:string;evidence:{id:string;name:string}[]}};
type Draft={businessUnitId:string;salary:boolean;bonus:boolean;companyIds:string[];approvedBy:string;approvalDate:string;approvalReference:string};
const FILE_LIMIT=5_000_000;

export function SharingEditor({cycleId,cycleName,canEdit,units}:{cycleId:string;cycleName:string;canEdit:boolean;units:SharingView[]}){
 const t=useTranslations('rewardDeskExemptions.sharing'),router=useRouter(),[pending,start]=useTransition();
 const [draft,setDraft]=useState<Draft|null>(null),[file,setFile]=useState<{name:string;mime:string;content:string}|null>(null);
 const [review,setReview]=useState<(ExemptionReview&{input:SharingInput;intro:string})|null>(null),[error,setError]=useState('');
 const active=units.filter(u=>u.row?.active),choices=units.filter(u=>!u.row?.active);
 const unitOf=(id:string)=>units.find(u=>u.businessUnitId===id);
 const begin=(u:SharingView)=>{setError('');setFile(null);const r=u.row?.active?u.row:null;
  setDraft({businessUnitId:u.businessUnitId,salary:r?.salary??true,bonus:r?.bonus??true,companyIds:r?.companyIds??u.companies.map(c=>c.id),
   approvedBy:r?.approvedBy??'',approvalDate:r?.approvalDate??'',approvalReference:r?.approvalReference??''});};
 const open=(input:SharingInput,intro:string)=>{setError('');start(async()=>{const result=await previewSharingAction(input);if(result.review)setReview({...result.review,input,intro});else setError(result.error);});};
 const submit=()=>{if(!draft)return;const u=unitOf(draft.businessUnitId);if(!u){setError(t('errors.unit'));return;}
  if(!draft.salary&&!draft.bonus){setError(t('errors.budgets'));return;}
  if(draft.companyIds.length<2){setError(t('errors.companies'));return;}
  if(draft.approvedBy.trim().length<2||!draft.approvalDate||!draft.approvalReference.trim()){setError(t('errors.approval'));return;}
  open({cycleId,businessUnitId:u.businessUnitId,active:true,salary:draft.salary,bonus:draft.bonus,companyIds:draft.companyIds,approvedBy:draft.approvedBy.trim(),
   approvalDate:draft.approvalDate,approvalReference:draft.approvalReference.trim(),reason:u.row?.active?u.row.reason:'',expectedRevision:u.row?.revision??0},
   u.row?.active?t('dialog.change',{unit:u.businessUnit}):t('dialog.add',{unit:u.businessUnit,cycle:cycleName}));};
 const remove=(u:SharingView)=>{if(!u.row)return;
  open({cycleId,businessUnitId:u.businessUnitId,active:false,salary:u.row.salary,bonus:u.row.bonus,companyIds:u.row.companyIds,approvedBy:u.row.approvedBy,
   approvalDate:u.row.approvalDate,approvalReference:u.row.approvalReference,reason:'',expectedRevision:u.row.revision},t('dialog.remove',{unit:u.businessUnit}));};
 const confirm=(reason:string,digest:string)=>{if(!review)return;const input={...review.input,reason};start(async()=>{
  const result=await saveSharingAction(input,reason,digest);
  if(!result.ok){setError(result.error);if(result.review)setReview({...result.review,input,intro:review.intro});return;}
  if(file&&input.active){const added=await addSharingEvidenceAction(result.id,file);if(!added.ok)setError(added.error);}
  setReview(null);setDraft(null);setFile(null);router.push(`/admin/rewards/exemptions?cycle=${cycleId}&sharing=${result.revision}`);});};
 const attach=async(f:File|undefined)=>{setFile(null);if(!f)return;
  if(f.size>FILE_LIMIT||!['application/pdf','image/png','image/jpeg'].includes(f.type)){setError(t('errors.file'));return;}
  const bytes=new Uint8Array(await f.arrayBuffer());let text='';for(const b of bytes)text+=String.fromCharCode(b);setFile({name:f.name,mime:f.type,content:btoa(text)});};
 const editing=draft&&unitOf(draft.businessUnitId);
 return<section className="space-y-3" aria-labelledby="budget-sharing">
  <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
   <h2 id="budget-sharing">{t('heading',{count:active.length})}</h2><span>{t('appliesTo')}</span></div>
  <div role="note" className="rounded-lg bg-muted px-4 py-3 text-sm"><ul className="list-disc space-y-1 pl-5">
   <li>{t('notes.what')}</li><li>{t('notes.approval')}</li><li>{t('notes.limits')}</li><li>{t('notes.remove')}</li></ul></div>
  <div className="rounded-lg border border-border bg-card">
   <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
    <h3 className="text-xs font-medium uppercase tracking-[0.1em] text-muted-foreground">{t('table.title')}</h3>
    {canEdit&&choices.length>0&&<label className="flex items-center gap-2 text-sm"><Plus aria-hidden className="size-4"/><span className="sr-only">{t('table.add')}</span>
     <select aria-label={t('table.add')} value="" onChange={e=>{const u=unitOf(e.target.value);if(u)begin(u);}} className={`${inputCls} w-auto min-w-48`}>
      <option value="">{t('table.choose')}</option>{choices.map(u=><option key={u.businessUnitId} value={u.businessUnitId}>{u.businessUnit}</option>)}</select></label>}
   </div>
   {editing&&canEdit&&draft&&<fieldset className="space-y-3 border-b border-border px-4 py-3" aria-label={t('form.label',{unit:editing.businessUnit})}>
    <legend className="sr-only">{t('form.label',{unit:editing.businessUnit})}</legend>
    <p className="text-sm font-semibold">{editing.businessUnit} · {cycleName}</p>
    <div className="flex flex-wrap gap-4 text-sm"><span className="font-medium">{t('form.companies')}</span>
     {editing.companies.map(c=><label key={c.id} className="flex items-center gap-1.5"><input type="checkbox" checked={draft.companyIds.includes(c.id)}
      onChange={e=>{const on=e.target.checked;setDraft(d=>d&&{...d,companyIds:on?[...d.companyIds,c.id]:d.companyIds.filter(id=>id!==c.id)});}}/>{c.name}</label>)}</div>
    <div className="flex flex-wrap gap-4 text-sm"><span className="font-medium">{t('form.budgets')}</span>
     <label className="flex items-center gap-1.5"><input type="checkbox" checked={draft.salary} onChange={e=>{const on=e.target.checked;setDraft(d=>d&&{...d,salary:on});}}/>{t('budget.salary')}</label>
     <label className="flex items-center gap-1.5"><input type="checkbox" checked={draft.bonus} onChange={e=>{const on=e.target.checked;setDraft(d=>d&&{...d,bonus:on});}}/>{t('budget.bonus')}</label></div>
    <div className="grid gap-3 sm:grid-cols-3">
     <label className="block text-sm">{t('form.approvedBy')}<input value={draft.approvedBy} maxLength={200} onChange={e=>{const v=e.target.value;setDraft(d=>d&&{...d,approvedBy:v});}} className={`${inputCls} mt-1`}/></label>
     <label className="block text-sm">{t('form.approvalDate')}<input type="date" value={draft.approvalDate} onChange={e=>{const v=e.target.value;setDraft(d=>d&&{...d,approvalDate:v});}} className={`${inputCls} mt-1`}/></label>
     <label className="block text-sm">{t('form.reference')}<input value={draft.approvalReference} maxLength={200} onChange={e=>{const v=e.target.value;setDraft(d=>d&&{...d,approvalReference:v});}} className={`${inputCls} mt-1`}/></label>
    </div>
    <label className="block text-sm">{t('form.attachment')}<input className="mt-1 block max-w-full text-sm" type="file" accept="application/pdf,image/png,image/jpeg" onChange={e=>void attach(e.target.files?.[0])}/></label>
    <p className="text-xs text-muted-foreground">{t('form.reasonNext')}</p>
    <div className="flex gap-2"><Button type="button" size="sm" disabled={pending} onClick={submit}>{t('form.continue')}</Button>
     <Button type="button" size="sm" variant="outline" disabled={pending} onClick={()=>{setDraft(null);setFile(null);setError('');}}>{t('form.cancel')}</Button></div>
   </fieldset>}
   {active.length?<div className={`${tableWrapCls} rounded-none border-0`}><table className="w-full min-w-[900px] text-sm">
    <thead className={theadCls}><tr>{(['businessUnit','companies','budgets','approval','reason','lastChange'] as const).map(k=><th key={k} scope="col" className={thCls}>{t(`table.${k}`)}</th>)}<th className={thCls}><span className="sr-only">{t('table.actions')}</span></th></tr></thead>
    <tbody className={tbodyCls}>{active.map(u=>{const r=u.row!,names=new Map(u.companies.map(c=>[c.id,c.name]));return<tr key={u.businessUnitId} className="align-top">
     <th scope="row" className="px-3 py-3 text-left font-bold">{u.businessUnit}</th>
     <td className="px-3 py-3">{r.companyIds.map(id=>names.get(id)??id).join(', ')}</td>
     <td className="px-3 py-3">{r.salary&&r.bonus?t('budget.both'):r.salary?t('budget.salary'):t('budget.bonus')}</td>
     <td className="px-3 py-3">{t('table.approvalLine',{by:r.approvedBy,date:r.approvalDate,reference:r.approvalReference})}
      {r.evidence.map(e=><a key={e.id} href={`/admin/rewards/exemptions/sharing-evidence/${e.id}`} className="mt-1 flex items-center gap-1 text-xs text-primary underline"><Paperclip aria-hidden className="size-3"/>{e.name}</a>)}
      {canEdit&&r.evidence.length<5&&<label className="mt-1 block text-xs text-muted-foreground">{t('table.attach')}<input type="file" className="mt-0.5 block max-w-full text-xs" accept="application/pdf,image/png,image/jpeg" disabled={pending}
       onChange={e=>{const f=e.target.files?.[0];if(!f)return;if(f.size>FILE_LIMIT||!['application/pdf','image/png','image/jpeg'].includes(f.type)){setError(t('errors.file'));return;}
        start(async()=>{const bytes=new Uint8Array(await f.arrayBuffer());let text='';for(const b of bytes)text+=String.fromCharCode(b);
         const added=await addSharingEvidenceAction(r.id,{name:f.name,mime:f.type,content:btoa(text)});if(added.ok)redrawPageKeepingFrame(router);else setError(added.error);});}}/></label>}</td>
     <td className="px-3 py-3 [overflow-wrap:anywhere]">{r.reason}</td>
     <td className="whitespace-nowrap px-3 py-3 text-[12.5px] text-muted-foreground">{r.lastChange}</td>
     <td className="whitespace-nowrap px-3 py-3 text-right">{canEdit&&<span className="inline-flex gap-1">
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={()=>begin(u)}>{t('table.change')}</Button>
      <button type="button" disabled={pending} aria-label={t('table.removeFor',{unit:u.businessUnit})} title={t('table.remove')} onClick={()=>remove(u)}
       className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><X aria-hidden className="size-4"/></button></span>}</td>
    </tr>;})}</tbody></table></div>
   :<p className="px-4 py-3 text-[13px] text-muted-foreground">{units.length?t('table.none'):t('table.noUnits')}</p>}
  </div>
  {error&&!review&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <ReviewBeforeSavingDialog open={!!review} summary={review?.summary??null} digest={review?.digest??null} error={review?error:undefined} pending={pending}
   intro={review?.intro} defaultReason={review?.input.active?review.input.reason:''} submitLabel={review?.input.active===false?t('dialog.removeConfirm'):t('dialog.save')}
   onClose={()=>setReview(null)} onConfirm={confirm}/>
 </section>;
}
