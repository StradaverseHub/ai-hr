'use client';
/** Board ce856fee — v42 cfgGeneral's EXEMPT COMPANIES card. Group Rewards adds a company with the + button (company and a
 * required reason), changes a reason in its row, or removes the exemption with ×; each opens "Review before saving" with
 * the reviews it reaches, and the reason given there is stored. CTRO and EC see the same table read-only. */
import {useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {Plus,X} from 'lucide-react';
import {Button,inputCls,tableWrapCls,theadCls,thCls,tbodyCls} from '@/components/ui';
import type {RewardHomeTone} from '@/packs/rewards/home-model';
import {HomePill} from '../../../rewards/home/pills';
import {ReviewBeforeSavingDialog} from '../review-before-saving';
import {previewExemptionAction,saveExemptionAction,type ExemptionInput,type ExemptionReview} from './actions';

export type ExemptionView={companyId:string;company:string;businessUnits:string;stage:string;tone:RewardHomeTone;reason:string;revision:number;legacy:boolean;lastChange:string};

export function ExemptionsEditor({cycleId,canEdit,rows,choices}:{cycleId:string;canEdit:boolean;rows:ExemptionView[];choices:{id:string;name:string;revision:number}[]}){
 const t=useTranslations('rewardDeskExemptions'),router=useRouter(),[pending,start]=useTransition();
 const [adding,setAdding]=useState(false),[company,setCompany]=useState(''),[why,setWhy]=useState('');
 const [reasons,setReasons]=useState<Record<string,string>>(()=>Object.fromEntries(rows.map(r=>[r.companyId,r.reason])));
 const [review,setReview]=useState<(ExemptionReview&{input:ExemptionInput;intro:string})|null>(null),[error,setError]=useState('');
 const open=(input:ExemptionInput,intro:string)=>{setError('');start(async()=>{const result=await previewExemptionAction(input);if(result.review)setReview({...result.review,input,intro});else setError(result.error);});};
 const add=()=>{const choice=choices.find(c=>c.id===company);if(!choice){setError(t('errors.company'));return;}if(why.trim().length<10){setError(t('errors.reason'));return;}
  open({cycleId,companyId:choice.id,active:true,reason:why.trim(),expectedRevision:choice.revision},t('dialog.add',{company:choice.name}));};
 const confirm=(reason:string,digest:string)=>{if(!review)return;const input={...review.input,reason};start(async()=>{const result=await saveExemptionAction(input,reason,digest);
  if(result.ok){setReview(null);setAdding(false);router.push(`/admin/rewards/exemptions?cycle=${cycleId}&revision=${result.revision}`);}
  else{setError(result.error);if(result.review)setReview({...result.review,input,intro:review.intro});}});};
 return<div className="space-y-3">
  <section className="rounded-lg border border-border bg-card" aria-labelledby="exempt-companies">
   <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
    <h3 id="exempt-companies" className="text-xs font-medium uppercase tracking-[0.1em] text-muted-foreground">{t('table.title')}</h3>
    {canEdit&&<button type="button" onClick={()=>{setAdding(a=>!a);setError('');}} aria-expanded={adding} aria-label={t('table.addLabel')} title={t('table.add')}
     className="inline-flex size-7 items-center justify-center rounded-md border border-border bg-background hover:bg-muted"><Plus aria-hidden className="size-4"/></button>}
   </div>
   {adding&&canEdit&&<div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
    <select aria-label={t('table.company')} value={company} onChange={e=>setCompany(e.target.value)} className={`${inputCls} w-auto min-w-48`}>
     <option value="">{t('table.choose')}</option>{choices.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
    <input aria-label={t('table.reason')} value={why} onChange={e=>setWhy(e.target.value)} placeholder={t('table.reasonPlaceholder')} maxLength={2000} className={`${inputCls} min-w-56 flex-1`}/>
    <Button type="button" size="sm" disabled={pending} onClick={add}>{t('table.addButton')}</Button>
    <Button type="button" size="sm" variant="outline" disabled={pending} onClick={()=>{setAdding(false);setCompany('');setWhy('');setError('');}}>{t('table.cancel')}</Button>
   </div>}
   {rows.length?<div className={`${tableWrapCls} rounded-none border-0`}><table className="w-full min-w-[760px] text-sm">
    <thead className={theadCls}><tr>{(['company','businessUnit','status','reason','lastChange'] as const).map(k=><th key={k} scope="col" className={`${thCls} ${k==='reason'?'w-[40%]':''}`}>{t(`table.${k}`)}</th>)}<th className={thCls}><span className="sr-only">{t('table.remove')}</span></th></tr></thead>
    <tbody className={tbodyCls}>{rows.map(r=>{const value=reasons[r.companyId]??r.reason,changed=value.trim()!==r.reason;return<tr key={r.companyId} className="align-middle">
     <th scope="row" className="px-3 py-3 text-left font-bold">{r.company}</th>
     <td className="px-3 py-3">{r.businessUnits}</td>
     <td className="px-3 py-3"><HomePill tone={r.tone}>{r.stage}</HomePill></td>
     <td className="px-3 py-3">{canEdit?<span className="flex items-center gap-2">
      <input aria-label={t('table.reasonFor',{company:r.company})} value={value} maxLength={2000} placeholder={t('table.reasonPlaceholder')} onChange={e=>{const v=e.target.value;setReasons(x=>({...x,[r.companyId]:v}));}}
       className={`${inputCls} ${changed?'border-primary bg-primary/10':''}`}/>
      {changed&&<Button type="button" size="sm" variant="outline" disabled={pending||value.trim().length<10}
       onClick={()=>open({cycleId,companyId:r.companyId,active:true,reason:value.trim(),expectedRevision:r.revision},t('dialog.reason',{company:r.company}))}>{t('table.saveReason')}</Button>}</span>
      :<span className="[overflow-wrap:anywhere]">{r.reason||'—'}</span>}
      {r.legacy&&<span className="mt-1 block text-xs text-muted-foreground">{t('table.legacy')}</span>}</td>
     <td className="whitespace-nowrap px-3 py-3 text-[12.5px] text-muted-foreground">{r.lastChange}</td>
     <td className="px-3 py-3 text-right">{canEdit&&<button type="button" disabled={pending} aria-label={t('table.removeFor',{company:r.company})} title={t('table.remove')}
      onClick={()=>open({cycleId,companyId:r.companyId,active:false,reason:'',expectedRevision:r.revision},t('dialog.remove',{company:r.company}))}
      className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><X aria-hidden className="size-4"/></button>}</td>
    </tr>;})}</tbody></table></div>
   :<p className="px-4 py-3 text-[13px] text-muted-foreground">{t('table.none')}</p>}
  </section>
  {error&&!review&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <ReviewBeforeSavingDialog open={!!review} summary={review?.summary??null} digest={review?.digest??null} error={review?error:undefined} pending={pending}
   intro={review?.intro} defaultReason={review?.input.active?review.input.reason:''} submitLabel={review?.input.active===false?t('dialog.removeConfirm'):t('dialog.save')}
   onClose={()=>setReview(null)} onConfirm={confirm}/>
 </div>;
}
