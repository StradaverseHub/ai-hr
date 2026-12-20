'use client';
import {useEffect,useMemo,useState,useTransition} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {compareRoleDescriptions} from '@/packs/rewards/role-summary';
import {offcycleReasonCategories,type RewardRoleChange} from '@/packs/rewards/model';
import type {OffcycleCandidate,OffcyclePreview} from '@/packs/rewards/offcycle-desk';
import {deskMoney} from '../[unitId]/desk/salary-increase-table';
import {listOffcycleCandidatesAction,previewOffcycleAction,saveOffcycleRequestAction} from './actions';

type Reason=typeof offcycleReasonCategories[number];
export type OffcycleFormInitial={unitId:string|null;entryId:string|null;revision:number|null;companyId:string;employmentId:string;personLabel:string|null;
 kind:'adhoc'|'midyear';type:'increment'|'promotion';reasonCategory:Reason;increaseBp:number;promotionGrade:string|null;effectiveFrom:string;
 justification:string;roleChange:RewardRoleChange|null;exceptionReason:string};
const field='min-h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const area='min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const seg=(on:boolean)=>`min-h-9 rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${on?'bg-primary text-primary-foreground':'text-muted-foreground hover:text-foreground'}`;

/** Board 606b13aa: the v42 raise sheet body (ocSheetView, editing): person, cycle, type, reason or new grade, increase,
 * effective date, justification, and for a promotion the role change summary. The figures (new salary, CR, range
 * position, cost for the rest of the year, the company balance before and after, the checks) are the off-cycle engine's,
 * fetched from the server as the fields change; this component formats them. Job descriptions pasted for the line
 * comparison stay in the browser (compareRoleDescriptions is deterministic); only the summary written here is saved. */
export function OffcycleRequestForm({initial,companies,months,back,canSubmit,canSubmitException}:{initial:OffcycleFormInitial;companies:{id:string;label:string}[];months:string[];back:string;canSubmit:boolean;canSubmitException:boolean}){
 const t=useTranslations('rewardDeskOffcycle'),locale=useLocale(),tag=locale==='en'?'en-GB':locale;
 const money=(cents:number)=>deskMoney(cents,locale),pct=new Intl.NumberFormat(tag,{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1});
 const month=(iso:string)=>new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`));
 const editing=!!initial.unitId;
 const [companyId,setCompanyId]=useState(initial.companyId),[employmentId,setEmploymentId]=useState(initial.employmentId);
 const [kind,setKind]=useState(initial.kind),[type,setType]=useState(initial.type),[reasonCategory,setReason]=useState<Reason>(initial.reasonCategory);
 const [increaseBp,setIncrease]=useState(initial.increaseBp),[promotionGrade,setGrade]=useState(initial.promotionGrade??'');
 const [effectiveFrom,setEffective]=useState(initial.effectiveFrom),[justification,setJustification]=useState(initial.justification);
 const [roleChange,setRoleChange]=useState<RewardRoleChange>(initial.roleChange??{fromTitle:'',toTitle:'',whatChanges:'',newInRole:''});
 const [exception,setException]=useState(!!initial.exceptionReason),[exceptionReason,setExceptionReason]=useState(initial.exceptionReason);
 const [candidates,setCandidates]=useState<OffcycleCandidate[]>([]),[preview,setPreview]=useState<OffcyclePreview|null>(null),[error,setError]=useState('');
 const [jd,setJd]=useState({current:'',proposed:'',message:''});
 const [loading,startLoading]=useTransition();
 useEffect(()=>{if(editing||!companyId){setCandidates([]);return;}let live=true;
  listOffcycleCandidatesAction(companyId,kind).then(list=>{if(live)setCandidates(list);}).catch(()=>{if(live)setCandidates([]);});return()=>{live=false;};},[companyId,kind,editing]);
 const request=useMemo(()=>({type,reasonCategory,increaseBp,promotionGrade:type==='promotion'?promotionGrade||null:null,effectiveFrom,justification,
  roleChange:type==='promotion'?roleChange:null}),[type,reasonCategory,increaseBp,promotionGrade,effectiveFrom,justification,roleChange]);
 const payload={companyId,employmentId,kind,exceptionReason:kind==='adhoc'&&exception?exceptionReason:'',unitId:initial.unitId,request};
 const key=JSON.stringify({companyId,employmentId,kind,type,increaseBp,promotionGrade,effectiveFrom,exception,reasonLength:justification.length>=30?2:justification.length>=10?1:0,
  summary:type==='promotion'?roleChange.toTitle.length>0&&roleChange.whatChanges.length+roleChange.newInRole.length>=30:false,exceptionLength:exceptionReason.length>=30});
 useEffect(()=>{if(!companyId||!employmentId){setPreview(null);return;}let live=true;const timer=window.setTimeout(()=>startLoading(async()=>{
  const result=await previewOffcycleAction(payload);if(!live)return;if(result.ok){setPreview(result.preview);setError('');}else{setPreview(null);setError(result.error);}
 }),250);return()=>{live=false;window.clearTimeout(timer);};
 // eslint-disable-next-line react-hooks/exhaustive-deps -- the key lists every input the figures depend on
 },[key]);
 const blocks=preview?preview.flags.filter(f=>f.severity==='block').length:0;
 const over=preview?preview.balance.afterCents<0:false;
 const midyear=kind==='midyear'&&!exception;
 const pickLines=()=>{try{const r=compareRoleDescriptions(jd.current,jd.proposed);
  setRoleChange(rc=>({...rc,whatChanges:r.removed.join('\n'),newInRole:r.added.join('\n')}));setJd(v=>({...v,message:r.identical?t('jd.identical'):t('jd.picked',{count:r.added.length})}));}
  catch(e){setJd(v=>({...v,message:e instanceof Error?e.message:t('jd.failed')}));}};
 return <ActionNavigateForm action={saveOffcycleRequestAction} className="space-y-4" aria-describedby={error?'offcycle-form-error':undefined}>
  <input type="hidden" name="payload" value={JSON.stringify(payload)}/><input type="hidden" name="back" value={back}/>
  {initial.unitId&&<><input type="hidden" name="unitId" value={initial.unitId}/><input type="hidden" name="entryId" value={initial.entryId??''}/><input type="hidden" name="revision" value={initial.revision??0}/></>}
  <div className="space-y-4 rounded-xl border border-border bg-card p-4">
   {!editing&&<div className="grid gap-3 sm:grid-cols-2">
    <label className="space-y-1 text-sm"><span className="font-medium">{t('form.company')}</span>
     <select className={field} value={companyId} onChange={e=>{setCompanyId(e.target.value);setEmploymentId('');}}><option value="">{t('form.chooseCompany')}</option>
      {companies.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
    <label className="space-y-1 text-sm"><span className="font-medium">{t('form.employee')}</span>
     <select className={field} value={employmentId} onChange={e=>setEmploymentId(e.target.value)} disabled={!companyId}><option value="">{t('form.choosePerson')}</option>
      {candidates.map(c=><option key={c.employmentId} value={c.employmentId}>{t('form.personOption',{name:c.name,code:c.employeeCode,grade:c.grade})}</option>)}</select></label>
   </div>}
   {editing&&initial.personLabel&&<p className="text-sm"><span className="font-medium">{t('form.employee')}</span> · {initial.personLabel}</p>}
   <div className="grid gap-3 sm:grid-cols-2">
    <div className="space-y-1 text-sm"><span className="block font-medium" id="oc-cycle">{t('form.cycle')}</span>
     <div role="group" aria-labelledby="oc-cycle" className="inline-flex rounded-lg border border-border bg-card p-0.5">
      {(['midyear','adhoc'] as const).map(k=><button key={k} type="button" className={seg(kind===k)} aria-pressed={kind===k} disabled={editing} onClick={()=>{setKind(k);if(k==='midyear')setException(false);}}>{t(`form.${k}`)}</button>)}</div></div>
    <div className="space-y-1 text-sm"><span className="block font-medium" id="oc-type">{t('form.type')}</span>
     <div role="group" aria-labelledby="oc-type" className="inline-flex rounded-lg border border-border bg-card p-0.5">
      {(['increment','promotion'] as const).map(k=><button key={k} type="button" className={seg(type===k)} aria-pressed={type===k} onClick={()=>{setType(k);setIncrease(k==='promotion'?1000:500);setGrade('');}}>{t(`form.${k}`)}</button>)}</div></div>
    {type==='promotion'?<label className="space-y-1 text-sm"><span className="font-medium">{t('form.newGrade')}</span>
     <select className={field} value={promotionGrade} onChange={e=>setGrade(e.target.value)}><option value="">{t('form.choose')}</option>
      {(preview?.allowedGrades??(promotionGrade?[promotionGrade]:[])).map(g=><option key={g} value={g}>{t('form.gradeOption',{grade:g})}</option>)}</select></label>
     :<label className="space-y-1 text-sm"><span className="font-medium">{t('form.reason')}</span>
      <select className={field} value={reasonCategory} onChange={e=>setReason(e.target.value as Reason)}>{offcycleReasonCategories.map(r=><option key={r} value={r}>{t(`reasons.${r}`)}</option>)}</select></label>}
    <div className="space-y-1 text-sm"><span className="block font-medium" id="oc-increase">{t('form.increase')}</span>
     <span role="group" aria-labelledby="oc-increase" className="inline-flex items-center gap-1 rounded-lg border border-border bg-card p-0.5">
      <button type="button" className={seg(false)} aria-label={t('form.lower')} onClick={()=>setIncrease(v=>Math.max(0,v-50))}>−</button>
      <output className="min-w-16 text-center tabular-nums" aria-live="polite">{pct.format(increaseBp/10000)}</output>
      <button type="button" className={seg(false)} aria-label={t('form.raise')} onClick={()=>setIncrease(v=>Math.min(10000,v+50))}>+</button></span></div>
    <label className="space-y-1 text-sm"><span className="font-medium">{t('form.effective')}</span>
     <select className={field} value={effectiveFrom} onChange={e=>setEffective(e.target.value)}>
      {(preview?.effectiveMonths??months).map(m=><option key={m} value={m}>{month(m)}</option>)}</select></label>
   </div>
   <label className="block space-y-1 text-sm"><span className="font-medium">{t(type==='promotion'?'businessCase':'justification')}</span>
    <textarea className={area} value={justification} maxLength={4000} onChange={e=>setJustification(e.target.value)} placeholder={t(type==='promotion'?'form.businessCasePlaceholder':'form.justificationPlaceholder')}/></label>
  </div>

  {preview&&<div className="space-y-4" aria-live="polite" aria-busy={loading}>
   <div className="grid items-center gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-[1fr_auto_1fr]">
    <div><div className="text-xs text-muted-foreground">{t('sheet.basicBefore')}</div><div className="text-xl font-semibold tabular-nums">{money(preview.basicCents)}</div>
     <div className="text-xs text-muted-foreground">{t('sheet.gradeCr',{grade:preview.grade,cr:preview.crBeforeBp===null?'—':(preview.crBeforeBp/10000).toFixed(2)})}</div></div>
    <span aria-hidden="true" className="hidden text-muted-foreground sm:block">›</span>
    <div><div className="text-xs text-muted-foreground">{t('sheet.basicAfter',{date:month(effectiveFrom)})}</div><div className="text-xl font-semibold tabular-nums text-primary">{money(preview.newBasicCents)}</div>
     <div className="text-xs text-muted-foreground">{t('sheet.afterLine',{pct:pct.format(preview.increaseBp/10000),grade:preview.newGrade,cr:preview.crAfterBp===null?'—':(preview.crAfterBp/10000).toFixed(2),position:preview.positionAfter==='unknown'?'':' · '+t(`position.${preview.positionAfter}`)})}</div></div>
   </div>
   <div className="grid gap-3 sm:grid-cols-2">
    <dl className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm"><dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('sheet.request')}</dt>
     <div className="flex justify-between gap-3"><dt>{t('sheet.increase')}</dt><dd className="tabular-nums">{t('sheet.increaseValue',{amount:money(preview.deltaCents),pct:pct.format(preview.increaseBp/10000)})}</dd></div>
     <div className="flex justify-between gap-3"><dt>{t('sheet.costRest',{months:preview.cost.months})}</dt><dd className="tabular-nums">{money(preview.cost.cents)}</dd></div>
     <div className="flex justify-between gap-3"><dt>{t('sheet.effective')}</dt><dd>{month(effectiveFrom)}</dd></div></dl>
    <dl className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm"><dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('sheet.balanceCard',{company:preview.company})}</dt>
     <div className="flex justify-between gap-3"><dt>{t('sheet.leftAfterYe')}</dt><dd className="tabular-nums">{money(preview.balance.frozenCents)}</dd></div>
     <div className="flex justify-between gap-3"><dt>{t('sheet.committed')}</dt><dd className="tabular-nums">{money(preview.balance.committedCents)}</dd></div>
     <div className="flex justify-between gap-3"><dt>{t('sheet.availableBefore')}</dt><dd className="tabular-nums">{money(preview.balance.availableCents)}</dd></div>
     <div className="flex justify-between gap-3 font-semibold"><dt>{t('sheet.availableAfter')}</dt><dd className={`tabular-nums ${over?'text-destructive':''}`}>{over?t('sheet.short',{amount:money(-preview.balance.afterCents)}):money(preview.balance.afterCents)}</dd></div></dl>
   </div>
   {(over||exception)&&kind==='adhoc'&&<div className="space-y-2 rounded-xl border border-destructive/50 bg-destructive/5 p-4 text-sm">
    <p className="font-semibold text-destructive">{t('form.notEnough')}</p>
    <p>{t('form.notEnoughText',{company:preview.company,left:money(Math.max(0,preview.balance.availableCents)),cost:money(preview.deltaCents)})}</p>
    <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={exception} onChange={e=>setException(e.target.checked)}/>{t('form.raiseException')}</label>
    {exception&&<label className="block space-y-1"><span className="font-medium">{t('form.exceptionWhy')}</span>
     <textarea className={area} value={exceptionReason} maxLength={4000} onChange={e=>setExceptionReason(e.target.value)} placeholder={t('form.exceptionPlaceholder')}/></label>}
   </div>}
   {preview.flags.length>0&&<div className="rounded-xl border border-border bg-card"><div className="flex justify-between border-b border-border px-4 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><span>{t('sheet.checks')}</span><span>{t('sheet.blocking',{count:blocks})}</span></div>
    <ul className="divide-y divide-border">{preview.flags.map((f,i)=><li key={i} className="flex gap-3 px-4 py-2 text-sm"><span className={`shrink-0 text-xs font-semibold ${f.severity==='block'?'text-destructive':'text-muted-foreground'}`}>{t(`severity.${f.severity}`)}</span><span>{f.message}</span></li>)}</ul></div>}
   {!preview.limitsChecked&&<p className="text-xs text-muted-foreground">{t('form.limitsNote')}</p>}
  </div>}
  {error&&<p id="offcycle-form-error" role="alert" className="text-sm text-destructive">{error}</p>}

  {type==='promotion'&&<div className="space-y-3 rounded-xl border border-border bg-card p-4 text-sm">
   <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('roleChange.title')}</p>
   <div className="grid gap-3 sm:grid-cols-2">
    <label className="space-y-1"><span className="font-medium">{t('roleChange.fromTitle')}</span><input className={field} value={roleChange.fromTitle} maxLength={200} onChange={e=>setRoleChange(v=>({...v,fromTitle:e.target.value}))}/></label>
    <label className="space-y-1"><span className="font-medium">{t('roleChange.toTitle')}</span><input className={field} value={roleChange.toTitle} maxLength={200} onChange={e=>setRoleChange(v=>({...v,toTitle:e.target.value}))}/></label>
   </div>
   <label className="block space-y-1"><span className="font-medium">{t('roleChange.whatChanges')}</span><textarea className={area} value={roleChange.whatChanges} maxLength={4000} onChange={e=>setRoleChange(v=>({...v,whatChanges:e.target.value}))}/></label>
   <label className="block space-y-1"><span className="font-medium">{t('roleChange.newInRole')}</span><textarea className={area} value={roleChange.newInRole} maxLength={4000} onChange={e=>setRoleChange(v=>({...v,newInRole:e.target.value}))}/></label>
   <details className="rounded-md border border-border p-3"><summary className="cursor-pointer font-medium">{t('jd.compare')}</summary>
    <p className="mt-2 text-xs text-muted-foreground">{t('jd.help')}</p>
    <div className="mt-2 grid gap-3 sm:grid-cols-2">
     <label className="space-y-1"><span className="font-medium">{t('jd.current')}</span><textarea className={area} value={jd.current} onChange={e=>setJd(v=>({...v,current:e.target.value}))}/></label>
     <label className="space-y-1"><span className="font-medium">{t('jd.proposed')}</span><textarea className={area} value={jd.proposed} onChange={e=>setJd(v=>({...v,proposed:e.target.value}))}/></label>
    </div>
    <button type="button" onClick={pickLines} className="mt-2 min-h-9 rounded-md border border-border px-3 text-sm hover:bg-muted">{t('jd.pick')}</button>
    {jd.message&&<p role="status" className="mt-2 text-xs">{jd.message}</p>}</details>
   <p className="text-xs text-muted-foreground">{t('roleChange.help')}</p>
  </div>}

  <div className="flex flex-wrap items-center justify-end gap-2">
   {midyear&&<span className="flex-1 text-xs text-muted-foreground">{t('form.midyearNote')}</span>}
   {midyear?<button type="submit" name="intent" value="draft" disabled={!employmentId} className="min-h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{t('form.saveToSet')}</button>
    :<><button type="submit" name="intent" value="draft" disabled={!employmentId} className="min-h-10 rounded-md border border-border px-4 text-sm font-medium hover:bg-muted disabled:opacity-50">{t('form.saveDraft')}</button>
     {(exception?canSubmitException:canSubmit)&&<button type="submit" name="intent" value="submit" disabled={!preview||blocks>0||loading} title={blocks?t('form.clearBlocking'):undefined} className="min-h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{exception?t('form.submitException'):preview?t('form.submitTo',{seat:t(`seats.${preview.route[1]??'gr'}`)}):t('form.submit')}</button>}</>}
  </div>
 </ActionNavigateForm>;
}
