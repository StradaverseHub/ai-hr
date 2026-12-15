import type {ReactNode} from 'react';
import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Field,inputCls} from '@/components/ui';
import {HomePill} from '@/app/rewards/home/pills';
import type {BulkJobProgress} from '@/lib/bulk-job';
import {MATRIX_GRADES,resolveRewardSalaryRange,type SalaryOverride} from '@/packs/rewards/matrices-model';
import type {RewardDataSets} from '@/packs/rewards/data-check-model';
import type {RewardMatricesView} from '@/packs/rewards/libraries';
import {RewardHistoryUploadEditor} from '@/app/rewards/history-upload/upload-editor';
import {saveSalaryStructureAction,uploadSalaryStructureAction} from './actions';
import {dataCentreHref,type DataCentreSearch} from './href';

const rm=(cents:number)=>(cents/100).toLocaleString('en-MY',{maximumFractionDigits:2});

/** v42 `datacentre()` Data sets: Ratings and reward history beside the Salary structure (Upload or edit). Group Rewards
 * only. Board 88e26a6f removed the Employee data and Company data boxes: employee data syncs nightly from Employee Core
 * and company data is read from Organisation & route, so only the salary structure is maintained here.
 * Board 5932fc04 rev 2: the tab reads its own reward year (app.reward_data_sets), so it is there with no annual review
 * running; the ratings line then says the ratings come in with the year's review. */
export async function DataSetsView({sets,sp,year,structure,history}:{sets:RewardDataSets;sp:DataCentreSearch;year:number;
 structure:RewardMatricesView|null;history:{companies:{id:string;name:string}[];progress:BulkJobProgress|null}|null}){
 const t=await getTranslations('rewardDataCentre');
 const back=dataCentreHref(sp,{tab:'up'});
 const card=(title:string,source:ReactNode,description:string,children:ReactNode,id?:string)=><section id={id} className="space-y-3 rounded-xl border border-border bg-card p-5">
  <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="text-lg font-semibold">{title}</h2>{source}</div>
  <p className="text-sm text-muted-foreground">{description}</p>{children}</section>;
 const stat=(title:string,line:ReactNode)=><div className="rounded-lg bg-muted px-4 py-3"><b className="block">{title}</b><span className="text-sm text-muted-foreground">{line}</span></div>;
 const ratings=card(t('sets.ratings.title'),<HomePill tone="ok">{t('sets.ratings.source')}</HomePill>,t('sets.ratings.description'),<>
  {stat(t('sets.ratings.ratings'),sets.reviews>0?t('sets.ratings.ratingsLine',{rated:sets.rated,people:sets.people,missing:Math.max(0,sets.people-sets.rated)}):t('sets.ratings.noReview',{year}))}
  {stat(t('sets.ratings.history'),t('sets.ratings.historyLine'))}
  {history?<div className="space-y-2"><RewardHistoryUploadEditor companies={history.companies} initialProgress={history.progress}/>
    <Link href={dataCentreHref(sp,{tab:'up',panel:null})} className="text-sm font-semibold text-primary">{t('close')}</Link></div>
   :<Link href={dataCentreHref(sp,{tab:'up',panel:'history'},'#dc-ratings')} className="text-sm font-semibold text-primary hover:underline">{t('sets.ratings.upload')} ›</Link>}</>,'dc-ratings');
 return<div className="space-y-4">
  <div className="rounded-lg bg-muted px-4 py-3 text-sm">{t('sets.note')}</div>
  <div className="grid gap-4 xl:grid-cols-2">
   <div className="space-y-4">{ratings}</div>
   <div className="space-y-4">{structure&&<SalaryStructureCard structure={structure} sp={sp} year={year} back={back} canManage={structure.canManage.salary}/>}</div>
  </div>
 </div>;
}

/** v42 Salary structure card and `stEditor()`: one group structure plus agreed company or business-unit overrides; a
 * person is measured against their company range, else their business unit's, else the group's. */
async function SalaryStructureCard({structure,sp,year,back,canManage}:{structure:RewardMatricesView;sp:DataCentreSearch;year:number;back:string;canManage:boolean}){
 const t=await getTranslations('rewardDataCentre');
 const scope=sp.scope??'';
 const [kind,id]=scope.split(':');
 const override=(k:string,i:string)=>structure.overrides.find(o=>o.scopeKind===k&&o.scopeId===i)?.data??null;
 const own:SalaryOverride|null=scope?override(kind==='company'?'company':'business_unit',id):null;
 const groupRows=structure.salary.rows;
 const groupSet=MATRIX_GRADES.filter(g=>groupRows[g]).length;
 const editing=sp.panel==='structure';
 const tab=(value:string,label:string,count?:number)=><Link key={value||'group'} href={dataCentreHref(sp,{tab:'up',panel:'structure',scope:value||null},'#dc-structure')}
  className={`rounded-md px-2.5 py-1 text-sm ${scope===value?'bg-primary text-primary-foreground':'hover:bg-muted'}`}>{label}{count?<span className="ml-1 opacity-70">{count}</span>:null}</Link>;
 const cell=(grade:string,k:'min'|'mid'|'max')=>{
  const field=k==='min'?'minimumCents':k==='mid'?'midpointCents':'maximumCents';
  const mine=scope?own?.rows[grade]:groupRows[grade];
  const inherited=scope?resolveRewardSalaryRange(grade,{group:groupRows}):null;
  return<input name={`${grade}.${k}`} inputMode="decimal" defaultValue={mine?String(mine[field]/100):''} placeholder={inherited?String(inherited.range[field]/100):''} disabled={!canManage}
   aria-label={t('structure.cellLabel',{grade,column:t(`structure.${k}`)})} className="w-28 rounded-md border border-border bg-background px-2 py-1 text-right tabular-nums"/>;
 };
 return<section id="dc-structure" className="space-y-3 rounded-xl border border-border bg-card p-5">
  <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="text-lg font-semibold">{t('structure.title')}</h2><HomePill tone="info">{t('structure.source')}</HomePill></div>
  <p className="text-sm text-muted-foreground">{t('structure.description')}</p>
  <div className="rounded-lg bg-muted px-4 py-3"><b className="block">{t('structure.group')}</b><span className="text-sm text-muted-foreground">{groupSet===MATRIX_GRADES.length?t('structure.groupSet',{name:structure.salary.library?.name??''}):t('structure.groupMissing',{count:MATRIX_GRADES.length-groupSet})}
   {structure.overrides.length>0&&<> · {t('structure.overrides',{count:structure.overrides.length})}</>}</span></div>
  <details className="text-sm"><summary className="cursor-pointer font-semibold">{t('structure.columns')}</summary><div className="mt-2 flex flex-wrap gap-1">
   {(['scope','grade','min','mid','max'] as const).map(c=><HomePill key={c} tone={c==='scope'?'mute':'info'}>{t(`structure.columnNames.${c}`)}</HomePill>)}</div></details>
  <div className="flex flex-wrap items-center gap-2">
   <a href={`/admin/rewards/data-centre/template?format=xlsx&year=${year}`} className="rounded-md border border-border px-3 py-2 text-sm font-semibold">{t('structure.excel')}</a>
   <a href={`/admin/rewards/data-centre/template?format=csv&year=${year}`} className="text-sm font-semibold text-primary">CSV</a>
   {canManage&&<Link href={dataCentreHref(sp,{tab:'up',panel:editing?null:'structure'},'#dc-structure')} className="rounded-md border border-border px-3 py-2 text-sm font-semibold">{editing?t('structure.editing'):t('structure.edit')}</Link>}
   <Link href={`/admin/rewards/salary-structures?year=${year}&view=versions`} className="text-sm text-primary hover:underline">{t('structure.versions')}</Link>
  </div>
  {canManage&&<ActionNavigateForm action={uploadSalaryStructureAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-dashed border-border p-3">
   <input type="hidden" name="back" value={back}/><input type="hidden" name="year" value={year}/>{sp.confirm&&<input type="hidden" name="summaryDigest" value={sp.confirm}/>}
   <label className="grid gap-1 text-sm">{t('structure.file')}<input type="file" name="file" accept=".csv,.xlsx" required className="text-sm"/></label>
   <label className="grid min-w-64 flex-1 gap-1 text-sm">{t('structure.reason')}<input name="reason" required minLength={10} maxLength={4000} className={inputCls}/></label>
   <Button type="submit">{t('structure.upload')}</Button>
  </ActionNavigateForm>}
  {editing&&canManage&&<ActionNavigateForm action={saveSalaryStructureAction} className="space-y-3 rounded-lg border border-primary/40 p-4">
   <input type="hidden" name="back" value={dataCentreHref(sp,{tab:'up',panel:'structure'},'#dc-structure')}/><input type="hidden" name="year" value={year}/><input type="hidden" name="scope" value={scope}/>
   {sp.confirm&&<input type="hidden" name="summaryDigest" value={sp.confirm}/>}
   <p className="text-xs font-bold uppercase tracking-[0.1em]">{t('structure.editTitle')}</p>
   <p className="text-sm text-muted-foreground">{scope?t('structure.scopeHelp'):t('structure.groupHelp')}</p>
   <nav aria-label={t('structure.scopes')} className="flex flex-wrap items-center gap-1">{tab('',t('structure.groupTab'))}
    <span className="ml-2 text-xs font-bold uppercase text-muted-foreground">{t('structure.buTab')}</span>
    {structure.scopes.businessUnits.map(b=>tab(`business_unit:${b.id}`,b.name,Object.keys(override('business_unit',b.id)?.rows??{}).length))}
    <span className="ml-2 text-xs font-bold uppercase text-muted-foreground">{t('structure.companyTab')}</span>
    {structure.scopes.companies.map(c=>tab(`company:${c.id}`,c.name,Object.keys(override('company',c.id)?.rows??{}).length))}</nav>
   <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm"><thead><tr className="text-left text-xs uppercase tracking-[0.08em] text-muted-foreground">
    <th scope="col" className="py-1.5">{t('structure.grade')}</th><th scope="col" className="py-1.5 text-right">{t('structure.min')}</th><th scope="col" className="py-1.5 text-right">{t('structure.mid')}</th><th scope="col" className="py-1.5 text-right">{t('structure.max')}</th><th scope="col" className="py-1.5">{t('structure.sourceCol')}</th></tr></thead>
    <tbody className="divide-y divide-border">{MATRIX_GRADES.map(g=>{const mine=scope?own?.rows[g]:groupRows[g];
     return<tr key={g}><td className="py-1.5 font-semibold">JG {g}</td><td className="py-1.5 text-right">{cell(g,'min')}</td><td className="py-1.5 text-right">{cell(g,'mid')}</td><td className="py-1.5 text-right">{cell(g,'max')}</td>
      <td className="py-1.5 text-muted-foreground">{mine?(scope?t('structure.own'):t('structure.groupTab')):scope&&groupRows[g]?t('structure.fromGroup',{range:`${rm(groupRows[g]!.minimumCents)}–${rm(groupRows[g]!.maximumCents)}`}):t('structure.noRange')}</td></tr>;})}</tbody></table></div>
   <Field label={t('structure.reason')}><input name="reason" required minLength={10} maxLength={4000} className={inputCls}/></Field>
   <p className="text-xs text-muted-foreground">{t('structure.resolution')}</p>
   <div className="flex gap-2"><Button type="submit">{t('structure.save')}</Button><Link href={dataCentreHref(sp,{tab:'up',panel:null,scope:null})} className="inline-flex items-center rounded-md border border-border px-3 text-sm font-semibold">{t('cancel')}</Link></div>
  </ActionNavigateForm>}
 </section>;
}

/** 5932fc04 rev 2: the Data sets reward year (this year and the 2 previous years), a plain GET form like the cycle picker. */
export async function DataSetsYearPicker({sets}:{sets:RewardDataSets}){
 const t=await getTranslations('rewardDataCentre');
 return<form action="/admin/rewards/data-centre" className="flex items-center gap-2 text-sm">
  <input type="hidden" name="tab" value="up"/>
  <label htmlFor="dc-year" className="text-muted-foreground">{t('sets.year')}</label>
  <select id="dc-year" name="year" defaultValue={String(sets.year)} className="rounded-md border border-border bg-background px-2 py-1">
   {sets.years.map(y=><option key={y} value={y}>{y}</option>)}</select>
  <button type="submit" className="rounded-md border border-border px-2 py-1 font-semibold">{t('show')}</button>
 </form>;
}
