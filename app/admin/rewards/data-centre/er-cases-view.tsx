import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Field,inputCls} from '@/components/ui';
import {HomePill} from '@/app/rewards/home/pills';
import {bulkJobActive} from '@/lib/bulk-job';
import {isRewardErCaseUploadResult,type RewardErCaseList,type RewardErCaseRow} from '@/packs/rewards/er-case-model';
import {closeErCaseAction,saveErCaseAction} from './actions';
import {ErCaseEmployeePicker,ErCaseUpload} from './er-case-client';
import {dataCentreHref,type DataCentreSearch} from './href';

/** Boards 5932fc04 + 8144aa3b — Data Centre › IR / ER cases (the mockup 5932fc04-ir-er-cases.png): the year's summary
 * with the PIP / ER decision date, the filters, the table, Add / Edit / Close and the upload (template, preview, save).
 * Only Group Rewards, HR Admin and the Group ER contact reach it; the business only ever sees "Not eligible – IR / ER
 * case" in Team Review. Every save keeps the app frame (ActionNavigateForm) and returns to this view. */
export async function ErCasesView({list,sp,tag,today}:{list:RewardErCaseList;sp:DataCentreSearch;tag:string;today:string}){
 const t=await getTranslations('rewardDataCentre.erCases');
 const day=(v:string|null)=>v?new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${v.slice(0,10)}T00:00:00Z`)):'—';
 const back=dataCentreHref(sp,{});
 const panel=sp.panel??'';
 const editing=panel.startsWith('edit:')?list.rows.find(r=>r.id===panel.slice(5))??null:null;
 const closing=panel.startsWith('close:')?list.rows.find(r=>r.id===panel.slice(6))??null:null;
 const effects=(r:Pick<RewardErCaseRow,'promotion'|'bonus'|'increment'>)=>(['promotion','bonus','increment'] as const).filter(k=>r[k]).map(k=>t(`effects.${k}`)).join(', ')||'—';
 const pages=Math.max(1,Math.ceil(list.total/list.pageSize));
 // The viewer's latest upload (saved in the background by the bulk-job kernel): progress while it runs, then its outcome.
 const job=list.upload??null,file=job?.sourceName||'file';
 const uploadLine=!job?null:bulkJobActive(job.state)?t('upload.job.running',{file,done:job.stepsDone,total:job.stepsTotal})
  :job.state==='completed'&&isRewardErCaseUploadResult(job.result)?t('upload.job.completed',{file,...job.result})
  :job.state==='cancelled'?t('upload.job.cancelled',{file}):job.state==='failed'?t('upload.job.failed',{file,error:job.error??''}):null;
 const caseForm=(row:RewardErCaseRow|null)=><ActionNavigateForm action={saveErCaseAction} className="grid max-w-3xl gap-3 rounded-lg border border-border bg-muted/30 p-4">
  <input type="hidden" name="back" value={back}/><input type="hidden" name="id" value={row?.id??''}/><input type="hidden" name="revision" value={row?.revision??0}/>
  <p className="text-sm font-semibold">{row?t('form.editTitle',{name:row.name}):t('form.addTitle')}</p>
  {row?<p className="text-sm">{row.name} · {row.employeeCode} · {row.company}</p>:<ErCaseEmployeePicker/>}
  <div className="grid gap-3 sm:grid-cols-3">
   <Field label={t('form.caseRef')}><input name="caseRef" required maxLength={80} defaultValue={row?.caseRef??''} className={inputCls}/></Field>
   <Field label={t('form.recordedOn')}><input type="date" name="recordedOn" required max={today} defaultValue={row?.recordedOn?.slice(0,10)??today} className={inputCls}/></Field>
   <Field label={t('form.rewardYear')}><input type="number" name="rewardYear" required min={2000} max={2200} defaultValue={row?.rewardYear??list.year} className={inputCls}/></Field>
  </div>
  <fieldset className="flex flex-wrap gap-4 text-sm"><legend className="mb-1 text-sm font-semibold">{t('form.effects')}</legend>
   {(['promotion','bonus','increment'] as const).map(k=><label key={k} className="inline-flex items-center gap-2"><input type="checkbox" name={k} defaultChecked={row?row[k]:true}/>{t(`form.no.${k}`)}</label>)}</fieldset>
  <Field label={t('form.note')}><textarea name="note" maxLength={2000} rows={2} defaultValue={row?.note??''} className={inputCls}/></Field>
  {row&&<Field label={t('form.reason')}><textarea name="reason" required minLength={10} maxLength={2000} rows={2} className={inputCls}/></Field>}
  <p className="text-xs text-muted-foreground">{t('form.help')}</p>
  <div className="flex gap-2"><Button type="submit" size="sm">{row?t('form.save'):t('form.add')}</Button>
   <Link href={dataCentreHref(sp,{panel:null})} className="inline-flex items-center rounded-md border border-border px-3 text-sm font-semibold">{t('cancel')}</Link></div>
 </ActionNavigateForm>;
 return<div className="space-y-4" data-testid="er-cases">
  <div className="flex flex-wrap items-start justify-between gap-3">
   <div className="space-y-1">
    <h2 className="text-lg font-semibold">{t('title')}</h2>
    <p className="text-sm" role="status">{t('summary',{year:list.year,count:list.summary.active,recent:list.summary.recent})}</p>
    <p className="text-xs text-muted-foreground">{list.caseDue?t('due',{date:day(list.caseDue)}):t('noDue')}</p>
    {uploadLine&&<p className="text-xs" role="status" data-testid="er-case-upload-job">{uploadLine}</p>}
   </div>
   <div className="flex flex-wrap gap-2">
    <Link href={dataCentreHref(sp,{panel:'add'})} className="inline-flex items-center rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground">{t('add')}</Link>
    <Link href={dataCentreHref(sp,{panel:'upload'})} className="inline-flex items-center rounded-md border border-border px-3 py-1.5 text-sm font-semibold">{t('upload.open')}</Link>
   </div>
  </div>
  {panel==='add'&&caseForm(null)}
  {editing&&caseForm(editing)}
  {closing&&<ActionNavigateForm action={closeErCaseAction} className="grid max-w-3xl gap-3 rounded-lg border border-border bg-muted/30 p-4">
   <input type="hidden" name="back" value={back}/><input type="hidden" name="id" value={closing.id}/><input type="hidden" name="revision" value={closing.revision}/>
   <p className="text-sm font-semibold">{t('close.title',{name:closing.name,ref:closing.caseRef})}</p>
   <Field label={t('close.reason')}><textarea name="reason" required minLength={10} maxLength={2000} rows={2} className={inputCls}/></Field>
   <p className="text-xs text-muted-foreground">{t('close.help')}</p>
   <div className="flex gap-2"><Button type="submit" size="sm">{t('close.save')}</Button>
    <Link href={dataCentreHref(sp,{panel:null})} className="inline-flex items-center rounded-md border border-border px-3 text-sm font-semibold">{t('cancel')}</Link></div>
  </ActionNavigateForm>}
  {panel==='upload'&&<ErCaseUpload back={back} cancelHref={dataCentreHref(sp,{panel:null})}/>}
  <form action="/admin/rewards/data-centre" className="flex flex-wrap items-end gap-2">
   <input type="hidden" name="tab" value="cases"/>
   <label className="grid gap-1 text-sm font-semibold">{t('filters.year')}
    <select name="year" defaultValue={String(list.year)} className="rounded-md border border-border bg-background px-2 py-1 font-normal">{list.years.map(y=><option key={y} value={y}>{y}</option>)}</select></label>
   <label className="grid gap-1 text-sm font-semibold">{t('filters.businessUnit')}
    <select name="bu" defaultValue={sp.bu??''} className="rounded-md border border-border bg-background px-2 py-1 font-normal"><option value="">{t('filters.all')}</option>
     {list.businessUnits.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
   <label className="grid gap-1 text-sm font-semibold">{t('filters.company')}
    <select name="company" defaultValue={sp.company??''} className="rounded-md border border-border bg-background px-2 py-1 font-normal"><option value="">{t('filters.all')}</option>
     {list.companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
   <label className="grid gap-1 text-sm font-semibold">{t('filters.status')}
    <select name="status" defaultValue={sp.status??'all'} className="rounded-md border border-border bg-background px-2 py-1 font-normal">
     {(['all','active','closed'] as const).map(s=><option key={s} value={s}>{t(`status.${s}`)}</option>)}</select></label>
   <label className="grid gap-1 text-sm font-semibold">{t('filters.search')}
    <input name="q" defaultValue={sp.q??''} maxLength={120} placeholder={t('filters.searchPlaceholder')} className="rounded-md border border-border bg-background px-2 py-1 font-normal"/></label>
   <button type="submit" className="rounded-md border border-border px-3 py-1 text-sm font-semibold">{t('filters.show')}</button>
  </form>
  <div className="overflow-x-auto rounded-lg border border-border">
   <table className="w-full min-w-[960px] text-sm">
    <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground"><tr>
     {(['employee','company','businessUnit','caseRef','recordedOn','rewardYear','effect','status','addedBy','actions'] as const).map(c=><th key={c} scope="col" className="px-3 py-2 font-semibold">{t(`columns.${c}`)}</th>)}</tr></thead>
    <tbody>{list.rows.length?list.rows.map(r=><tr key={r.id} className="border-t border-border align-top">
     <td className="px-3 py-2"><div className="font-medium">{r.name}{r.isNew&&<span className="ml-2 align-middle"><HomePill tone="ok">{t('new')}</HomePill></span>}</div><div className="text-xs text-muted-foreground">{r.employeeCode}</div></td>
     <td className="px-3 py-2">{r.company}</td><td className="px-3 py-2">{r.businessUnit??'—'}</td>
     <td className="px-3 py-2 [overflow-wrap:anywhere]">{r.caseRef}{r.source==='data_check'&&<div className="text-xs text-muted-foreground">{t('fromDataCheck')}</div>}</td>
     <td className="px-3 py-2 tabular-nums">{day(r.recordedOn)}</td><td className="px-3 py-2 tabular-nums">{r.rewardYear}</td>
     <td className="px-3 py-2">{effects(r)}</td>
     <td className="px-3 py-2"><HomePill tone={r.status==='active'?'warn':'mute'}>{t(`status.${r.status}`)}</HomePill>
      {r.status==='closed'&&r.closedReason&&<div className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.closedReason}</div>}</td>
     <td className="px-3 py-2"><div>{r.createdByName??t('system')}</div><div className="text-xs text-muted-foreground">{day(r.createdAt)}</div></td>
     <td className="px-3 py-2 whitespace-nowrap">{r.status==='active'&&<><Link href={dataCentreHref(sp,{panel:'edit:'+r.id})} className="font-semibold text-primary hover:underline">{t('edit')}</Link>
      {' · '}<Link href={dataCentreHref(sp,{panel:'close:'+r.id})} className="font-semibold text-primary hover:underline">{t('closeAction')}</Link></>}</td>
    </tr>):<tr><td colSpan={10} className="px-3 py-6 text-center text-muted-foreground">{t('empty',{year:list.year})}</td></tr>}</tbody>
   </table>
  </div>
  {pages>1&&<nav className="flex items-center gap-3 text-sm" aria-label={t('pages')}>
   {list.page>1&&<Link href={dataCentreHref(sp,{page:String(list.page-1)})} className="text-primary hover:underline">{t('previous')}</Link>}
   <span>{t('pageOf',{page:list.page,pages})}</span>
   {list.page<pages&&<Link href={dataCentreHref(sp,{page:String(list.page+1)})} className="text-primary hover:underline">{t('next')}</Link>}</nav>}
 </div>;
}
