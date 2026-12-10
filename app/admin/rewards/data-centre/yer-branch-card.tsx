import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,inputCls} from '@/components/ui';
import {HomePill} from '@/app/rewards/home/pills';
import {BRANCH_SEGMENTS} from '@/packs/rewards/matrices-model';
import type {RewardYerView} from '@/packs/rewards/branch-ratings';
import {copyYerAction,saveYerRowAction} from './yer-actions';
import {YerUpload} from './yer-upload';
import {dataCentreHref,type DataCentreSearch} from './href';

/** Board a40dcebd — Data Centre › Data sets › YER Branch, shown when the reward year has branch-factor reviews or rows
 * in the Branch performance rating table (6035dd7a: every active employee of those companies is listed, review or not,
 * and a person without a Data Centre value shows the branch on their employee record when it is a live row).
 * The summary ("YER Branch for 2026: 412 of 418 bonus-eligible employees assigned · 6 missing"), the filters (company,
 * YER Branch, segment, missing only, name or ID), one keyset page of people with their HR branch (Employee Core, for
 * reference), YER Branch, bonus segment, source and last change, a row edit (a reason once the company form has
 * opened), Copy from the previous year, the template and the upload with its preview, for maintainers. A PBP (canManage
 * false) reads the people of their own companies on the Data check tab: no edit, copy, template or upload. */
export async function YerBranchCard({view,sp,year,tag,tab='up'}:{view:RewardYerView;sp:DataCentreSearch;year:number;tag:string;tab?:'up'|'check'}){
 const t=await getTranslations('rewardBranchRatings');
 const manage=view.canManage;
 const here=(patch:Partial<Record<'yc'|'yb'|'ys'|'ym'|'yq'|'ya'|'yedit'|'panel',string|null>>)=>dataCentreHref(sp,{tab,...patch},'#dc-yer');
 const day=(iso:string|null)=>iso?new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(iso)):'';
 const missing=(text:string)=><span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-500/10 dark:text-red-300">{text}</span>;
 const source=(r:RewardYerView['rows'][number])=>!r.source?'—':<span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.source==='edited'?'bg-sky-50 text-sky-700':'bg-muted text-muted-foreground'}`}>
  {r.source==='copied'?t('yer.sources.copied',{year:year-1}):t(`yer.sources.${r.source}`)}</span>;
 const last=view.rows.at(-1);
 const back=here({});
 return<section id="dc-yer" className="space-y-3 rounded-xl border border-border bg-card p-5" data-yer-branch>
  <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="text-lg font-semibold">{t('yer.title')}</h2><HomePill tone="info">{t('yer.source')}</HomePill></div>
  <p className="text-sm text-muted-foreground">{t('yer.description')}</p>
  {!manage&&<p className="rounded-md bg-muted px-3 py-2 text-sm" data-yer-read-only>{t('yer.readOnly')}</p>}
  <div className="rounded-lg bg-muted px-4 py-3 text-sm" data-yer-summary><b>{t('yer.summary',{year,assigned:view.total-view.missing,total:view.total})}</b>
   {view.missing>0&&<> · <span className="text-red-700 dark:text-red-300">{t('yer.missing',{count:view.missing})}</span> · {t('yer.blocks')}</>}</div>
  <form action="/admin/rewards/data-centre#dc-yer" className="flex flex-wrap items-end gap-2 text-sm" data-yer-filters>
   {(['cycle','bu','company','filter','q'] as const).map(k=>sp[k]?<input key={k} type="hidden" name={k} value={sp[k]}/>:null)}<input type="hidden" name="tab" value={tab}/>
   <select name="yc" aria-label={t('yer.company')} defaultValue={sp.yc??''} className={`${inputCls} w-auto`}><option value="">{t('yer.allCompanies')}</option>{view.companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
   <select name="yb" aria-label={t('yer.branch')} defaultValue={sp.yb??''} className={`${inputCls} w-auto`}><option value="">{t('yer.allBranches')}</option>{view.branches.map(b=><option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</select>
   <select name="ys" aria-label={t('yer.segment')} defaultValue={sp.ys??''} className={`${inputCls} w-auto`}><option value="">{t('yer.allSegments')}</option>{BRANCH_SEGMENTS.map(s=><option key={s} value={s}>{t(`yer.segments.${s}`)}</option>)}</select>
   <label className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-2"><input type="checkbox" name="ym" value="1" defaultChecked={sp.ym==='1'}/>{t('yer.missingOnly')}</label>
   <input name="yq" defaultValue={sp.yq??''} maxLength={100} placeholder={t('yer.search')} aria-label={t('yer.search')} className={`${inputCls} w-56`}/>
   <Button type="submit" variant="outline">{t('yer.apply')}</Button>
  </form>
  {manage&&<div className="flex flex-wrap items-center gap-2">
   <Link href={here({panel:sp.panel==='yer-copy'?null:'yer-copy',yedit:null})} className="rounded-md border border-border px-3 py-2 text-sm font-semibold">{t('yer.copy',{year:year-1})}</Link>
   <a href={`/admin/rewards/data-centre/yer-template?year=${year}&format=xlsx`} className="rounded-md border border-border px-3 py-2 text-sm font-semibold">{t('yer.template')}</a>
   <a href={`/admin/rewards/data-centre/yer-template?year=${year}&format=csv`} className="text-sm font-semibold text-primary">CSV</a>
   <Link href={here({panel:sp.panel==='yer-upload'?null:'yer-upload',yedit:null})} className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground">{t('upload')}</Link>
  </div>}
  {manage&&sp.panel==='yer-copy'&&<ActionNavigateForm action={copyYerAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3" data-yer-copy>
   <input type="hidden" name="back" value={here({panel:null})}/><input type="hidden" name="year" value={year}/>
   <p className="w-full text-sm">{t('yer.copyHelp',{year:year-1,count:view.previous.values})}</p>
   <label className="grid min-w-72 flex-1 gap-1 text-sm">{t('yer.reasonOptional')}<input name="reason" maxLength={4000} className={inputCls}/></label>
   <Button type="submit">{t('copyConfirm')}</Button><Link href={here({panel:null})} className="inline-flex items-center rounded-md border border-border px-3 py-2 text-sm font-semibold">{t('cancel')}</Link>
  </ActionNavigateForm>}
  {manage&&sp.panel==='yer-upload'&&<div className="rounded-lg border border-dashed border-border p-3"><p className="mb-2 text-sm text-muted-foreground">{t('yer.uploadHelp')}</p><YerUpload year={year}/></div>}
  <div className="overflow-x-auto"><table className="w-full min-w-[960px] text-sm">
   <thead><tr className="border-b border-border text-left text-xs uppercase tracking-[0.08em] text-muted-foreground">
    {['employee','company','hrBranch','branch','segment','sourceCol','updated',...(manage?['']:[])].map((c,i)=><th key={i} scope="col" className="px-2 py-2">{c?t(`yer.${c}`):''}</th>)}</tr></thead>
   <tbody className="divide-y divide-border">{view.rows.map(r=>{
    // 6035dd7a: without a Data Centre value, the branch on the employee record (when it is a live row of the person's
    // company) is the YER Branch, shown as such; only a person with neither (or without a segment) is missing.
    const dcBranch=!!r.branchId&&!r.branchArchived,missingRow=(!dcBranch&&!r.defaultBranchId)||!r.segment;
    if(manage&&sp.yedit===r.employmentId)return<tr key={r.employmentId} className="bg-primary/5"><td colSpan={8} className="px-2 py-3">
     <ActionNavigateForm action={saveYerRowAction} className="flex flex-wrap items-end gap-2" data-yer-edit>
      <input type="hidden" name="back" value={back}/><input type="hidden" name="year" value={year}/><input type="hidden" name="employmentId" value={r.employmentId}/>
      {r.revision!==null&&<input type="hidden" name="revision" value={r.revision}/>}
      <span className="min-w-48 text-sm"><b className="block">{r.name}</b><span className="text-muted-foreground">{r.employeeCode} · {r.company}</span></span>
      <label className="grid gap-1 text-sm">{t('yer.branch')}<select name="branchId" defaultValue={r.branchArchived?'':r.branchId??''} className={inputCls}><option value="">{t('yer.none')}</option>{view.branches.map(b=><option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</select></label>
      <label className="grid gap-1 text-sm">{t('yer.segment')}<select name="segment" defaultValue={r.segment??''} className={inputCls}><option value="">{t('yer.none')}</option>{BRANCH_SEGMENTS.map(s=><option key={s} value={s}>{t(`yer.segments.${s}`)}</option>)}</select></label>
      <label className="grid min-w-64 flex-1 gap-1 text-sm">{t('yer.reasonOpened')}<input name="reason" maxLength={4000} className={inputCls}/></label>
      <Button type="submit">{t('save')}</Button><Link href={here({yedit:null})} className="inline-flex items-center rounded-md border border-border px-3 py-2 text-sm font-semibold">{t('cancel')}</Link>
     </ActionNavigateForm></td></tr>;
    return<tr key={r.employmentId} className={missingRow?'bg-red-50/40 dark:bg-red-500/5':''} data-yer-row={r.employeeCode??r.employmentId}>
     <td className="px-2 py-2"><span className="block">{r.name}</span><span className="text-xs text-muted-foreground">{r.employeeCode}</span></td>
     <td className="px-2 py-2">{r.company}</td><td className="px-2 py-2 text-muted-foreground">{r.hrBranch??'—'}</td>
     <td className="px-2 py-2">{dcBranch?`${r.branchCode} · ${r.branchName}`:r.defaultBranchId?<><span className="block">{r.defaultBranchCode} · {r.defaultBranchName}</span><span className="text-xs text-muted-foreground" data-yer-default>{t('yer.fromRecord')}</span></>
      :missing(r.branchArchived?t('yer.archivedBranch',{code:r.branchCode??''}):t('yer.missingValue'))}</td>
     <td className="px-2 py-2">{r.segment?t(`yer.segments.${r.segment as typeof BRANCH_SEGMENTS[number]}`):missing(t('yer.missingValue'))}</td>
     <td className="px-2 py-2">{source(r)}</td>
     <td className="px-2 py-2 text-xs text-muted-foreground">{r.updatedAt?`${r.updatedByName??t('yer.someone')} · ${day(r.updatedAt)}`:'—'}</td>
     {manage&&<td className="px-2 py-2 text-right"><Link href={here({yedit:r.employmentId,panel:null})} className="font-semibold text-primary">{t('edit')}</Link></td>}</tr>;
   })}</tbody></table></div>
  {!view.rows.length&&<p className="text-sm text-muted-foreground">{t('yer.noRows')}</p>}
  <div className="flex gap-3 text-sm">{sp.ya&&<Link href={here({ya:null,yedit:null})} className="font-semibold text-primary">‹ {t('yer.first')}</Link>}
   {view.more&&last&&<Link href={here({ya:JSON.stringify(last.key),yedit:null})} className="font-semibold text-primary">{t('yer.next')} ›</Link>}</div>
 </section>;
}
