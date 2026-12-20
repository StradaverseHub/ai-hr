import type {ReactNode} from 'react';
import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Card,PageHeader,inputCls} from '@/components/ui';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {rewardMatricesView,type RewardMeritVersion} from '@/packs/rewards/libraries';
import {rewardBranchRatingsView} from '@/packs/rewards/service';
import {BRANCH_SEGMENTS,DEFAULT_BRANCH_FACTORS,DEFAULT_MERIT_MATRIX,MATRIX_GRADES,MERIT_POSITIONS,defaultBonusMonths,meritMatrixDifferences,meritRowWarnings,type MeritMatrix} from '@/packs/rewards/matrices-model';
import {performances,talents} from '@/packs/rewards/model';
import {saveBonusMonthsAction,saveBranchFactorsAction,saveMeritMatrixAction} from './actions';
import {BranchRatingTable} from './branch-rating-table';

type Tab='merit'|'bonus'|'branch';
type Search={year?:string;tab?:string;confirm?:string;section?:string;fill?:string;import?:string;importName?:string;a?:string;b?:string};
const fmt=(n:number,scale:number,fixed=false)=>fixed?(n/scale).toFixed(2):String(Math.round(n/scale*100)/100);
const pct=(bp:number)=>Number.isFinite(bp)?(bp/100).toFixed(1):'';
/** An import preview travels in the address as 15 basis-point values (talent rows × Below / In / Above), never saved. */
function importedMatrix(raw:string|undefined):MeritMatrix|null{
 const cells=(raw??'').split(',').map(Number);
 if(cells.length!==15||cells.some(v=>!Number.isInteger(v)||v<0||v>10000))return null;
 return Object.fromEntries(talents.map((t,i)=>[t,cells.slice(i*3,i*3+3)])) as MeritMatrix;
}

/** Boards 5cbc73b6 and e87723c4 — Reward Desk › Configuration › Matrices: three tabs (Merit matrix · Bonus months ·
 * Branch factors) and a Reward year picker. The merit matrix is one group-wide, versioned matrix per reward year
 * (draft / active / superseded, migration 8130): Copy from the previous year, Import from Excel with a preview, the
 * template, Save as draft, Save and make active, Compare versions and the version history; a row out of order is a
 * warning only. New reviews take the active version and Team Review pre-fills merit % from it; released reviews keep
 * theirs. Bonus months and branch factors are unchanged (library versions, ADR 0137). Every save needs a reason and is
 * logged in Activity. The page read is one statement (rewardMatricesView); nothing is calculated here. */
export default async function MatricesPage({searchParams}:{searchParams:Promise<Search>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams,t=await getTranslations('rewardMatrices');
 const year=Number(sp.year)>=2000&&Number(sp.year)<=2200?Number(sp.year):Number(todayInKualaLumpur().slice(0,4));
 const tab:Tab=sp.tab==='bonus'||sp.tab==='branch'?sp.tab:'merit';
 const view=await rewardMatricesView(s,year).catch(()=>null);
 // 36a2e10b + a40dcebd: the Branch performance rating table is read on the Branch factors tab only (one statement), and
 // by a PBP who holds no Matrices right (the table alone, read only).
 const ratings=tab==='branch'||!view?.canView.merit?await rewardBranchRatingsView(s,year).catch(()=>null):null;
 const ratingTable=(factors:Record<string,readonly number[]>)=>ratings?<BranchRatingTable key={ratings.rows.map(r=>`${r.id}:${r.revision}`).join(',')} year={year} view={ratings} factors={factors}/>:null;
 if((!view||!view.canView.merit)&&ratings)return<div className="space-y-4"><PageHeader title={t('title')} description={t('ratingsOnly')}/>{ratingTable({})}</div>;
 if(!view||!view.canView.merit)return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;
 const href=(next:Partial<Record<'tab'|'year'|'fill',string>>)=>`/admin/rewards/matrices?${new URLSearchParams({year:String(year),tab,...next})}`;
 const tabs:{key:Tab;label:string}[]=[{key:'merit',label:t('tabs.merit')},{key:'bonus',label:t('tabs.bonus')},{key:'branch',label:t('tabs.branch')}];
 const editLibraries=view.canManage.bonus;
 const box=(edit:boolean,name:string,value:string,dev:boolean,label:string,suffix?:string)=>edit
  ?<span className="inline-flex items-center gap-1.5"><input name={name} defaultValue={value} inputMode="decimal" aria-label={label} required
    className={`w-20 rounded-md border px-2 py-1 text-right tabular-nums ${dev?'border-primary bg-primary/10 font-semibold':'border-border bg-background'}`}/>{suffix&&<span className="text-xs text-muted-foreground">{suffix}</span>}</span>
  :<span className={`tabular-nums ${dev?'font-semibold text-primary':''}`}>{value}{suffix?` ${suffix}`:''}</span>;
 const head=(left:string,right:string)=><div className="mt-2 flex flex-wrap items-baseline justify-between gap-2 px-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground"><h2>{left}</h2><span>{right}</span></div>;
 const reasonField=<label className="grid min-w-72 flex-1 gap-1 text-sm">{t('reason')}<input name="reason" required minLength={10} maxLength={4000} className={inputCls}/></label>;
 const saveBar=(section:string,resetLabel:string)=>editLibraries?<div className="space-y-2 px-1 pt-2">
  {sp.confirm&&sp.section===section&&<input type="hidden" name="summaryDigest" value={sp.confirm}/>}
  <div className="flex flex-wrap items-end gap-2">{reasonField}
   <Button type="submit" name="reset" value="0">{t('save')}</Button><Button type="submit" name="reset" value="1" variant="ghost" className="text-primary">{resetLabel}</Button></div></div>:null;
 const form=(id:string,action:(data:FormData)=>Promise<unknown>,children:ReactNode,extra?:Record<string,string>)=><ActionNavigateForm id={id} action={action as never} className="space-y-1"><input type="hidden" name="year" value={year}/>
  {Object.entries(extra??{}).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}{children}</ActionNavigateForm>;
 const table=(cols:string[],rows:ReactNode,min='min-w-[640px]')=><div className="overflow-x-auto rounded-lg border border-border bg-card"><table className={`w-full ${min} text-sm`}>
  <thead><tr className="border-b border-border text-xs uppercase tracking-[0.08em] text-muted-foreground">{cols.map((c,i)=><th key={c+i} scope="col" className={`px-3 py-2.5 ${i?'text-right':'text-left'}`}>{c}</th>)}</tr></thead>
  <tbody className="divide-y divide-border">{rows}</tbody></table></div>;
 const position=(p:typeof MERIT_POSITIONS[number])=>t(`merit.positions.${p}`);
 const stateBadge=(state:RewardMeritVersion['state'])=><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${state==='active'?'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400':state==='draft'?'bg-muted text-foreground':'bg-muted text-muted-foreground'}`}>{t(`merit.states.${state}`)}</span>;
 const savedOn=(v:RewardMeritVersion)=>`${v.savedByName??t('merit.someone')} · ${new Date(v.savedAt).toLocaleDateString('en-MY',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kuala_Lumpur'})}`;


 /** Compare versions: the cells that differ between two versions of the year (nothing when they are the same). */
 const meritCompare=(a?:RewardMeritVersion,b?:RewardMeritVersion)=>{
  if(!a||!b||a.id===b.id)return null;
  const diff=meritMatrixDifferences(a.matrix,b.matrix);
  return<div className="space-y-2" data-merit-compare>
   <h3 className="text-sm font-semibold">{t('merit.compareTitle',{from:a.revision,to:b.revision})}</h3>
   {diff.length?<table className="w-full text-sm"><thead><tr className="text-xs text-muted-foreground"><th scope="col" className="py-1 text-left">{t('merit.cell')}</th><th scope="col" className="py-1 text-right">{t('merit.versionShort',{revision:a.revision})}</th><th scope="col" className="py-1 text-right">{t('merit.versionShort',{revision:b.revision})}</th></tr></thead>
    <tbody className="divide-y divide-border">{diff.map(d=><tr key={`${d.talent}:${d.position}`}><th scope="row" className="py-1 text-left font-medium">{d.talent} · {position(d.position)}</th><td className="py-1 text-right tabular-nums">{pct(d.before)}%</td><td className="py-1 text-right tabular-nums font-semibold">{pct(d.after)}%</td></tr>)}</tbody></table>
    :<p className="text-sm text-muted-foreground">{t('merit.same')}</p>}
  </div>;
 };

 // ── Merit matrix tab ────────────────────────────────────────────────────────────────────────────────────────────
 const merit=()=>{
  const manage=view.canManage.merit,active=view.merit.version,draft=view.meritDraft;
  const imported=importedMatrix(sp.import),copy=sp.fill==='copy'&&view.meritPrevious?view.meritPrevious.matrix:null,defaults=sp.fill==='default'?DEFAULT_MERIT_MATRIX:null;
  // What the grid shows: an import preview, copied or default values (not saved yet), else the draft being edited,
  // else the active version (the shipped defaults while the year has none).
  const shown=imported??copy??defaults??draft?.matrix??view.merit.matrix;
  const source=imported?'imported':copy?'copied':defaults?'default':'entered';
  const editing=draft??active;
  const warnings=meritRowWarnings(shown);
  const nextRevision=Math.max(0,...view.meritVersions.map(v=>v.revision))+1;
  const a=view.meritVersions.find(v=>v.id===sp.a),b=view.meritVersions.find(v=>v.id===sp.b);
  return<div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
   <Card className="space-y-3 p-4 sm:p-5" data-merit-matrix>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
     <h2 className="text-base font-semibold">{editing?t('merit.versionTitle',{year,revision:editing.revision}):t('merit.defaultTitle',{year})} {editing&&stateBadge(editing.state)}</h2>
     <span className="text-xs text-muted-foreground">{t('merit.scope')}</span>
    </div>
    {(imported||copy||defaults)&&<p role="status" className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">{imported?t('merit.importPreview',{file:sp.importName??'Excel'}):copy?t('merit.copyPreview',{year:view.meritPrevious!.year,revision:view.meritPrevious!.revision}):t('merit.defaultPreview')}</p>}
    {form('mx-merit',saveMeritMatrixAction,<>
     {draft&&<><input type="hidden" name="draftId" value={draft.id}/><input type="hidden" name="lock" value={draft.lock}/></>}
     <input type="hidden" name="source" value={source}/>
     {table([t('merit.talent'),...MERIT_POSITIONS.map(position)],talents.map(tal=><tr key={tal}><th scope="row" className="px-3 py-2.5 text-left font-bold">{tal}</th>
      {[0,1,2].map(i=><td key={i} className="px-3 py-2 text-right">{box(manage,`${tal}.${i}`,pct(shown[tal][i]),!!editing&&shown[tal][i]!==editing.matrix[tal][i],`${tal} ${position(MERIT_POSITIONS[i])}`,'%')}</td>)}</tr>),'min-w-[480px]')}
     <p className="px-1 pt-1 text-sm text-muted-foreground">{t('note')}</p>
     {active&&active.released>0&&<p role="note" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">{t('merit.locked',{revision:active.revision,count:active.released,next:draft?.revision??nextRevision})}</p>}
     {manage&&<div className="space-y-2 pt-2">
      <div className="flex flex-wrap items-end gap-2">{reasonField}</div>
      <div className="flex flex-wrap gap-2">
       <Button type="submit" name="mode" value="draft" variant="secondary">{t('merit.saveDraft')}</Button>
       <Button type="submit" name="mode" value="active">{t('merit.saveActive')}</Button>
       {draft&&<Button type="submit" name="mode" value="discard" variant="ghost" className="text-primary">{t('merit.discard',{revision:draft.revision})}</Button>}
      </div></div>}
    </>)}
    {manage&&<div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-sm">
     {view.meritPrevious?<Link href={href({fill:'copy'})} className="rounded-md border border-border px-3 py-1.5 font-semibold hover:bg-muted">{t('merit.copyFrom',{year:view.meritPrevious.year})}</Link>
      :<span className="rounded-md border border-dashed border-border px-3 py-1.5 text-muted-foreground" title={t('merit.noPrevious',{year:year-1})}>{t('merit.copyFrom',{year:year-1})}</span>}
     <a href={`/admin/rewards/matrices/merit-template?year=${year}`} className="rounded-md border border-border px-3 py-1.5 font-semibold hover:bg-muted">{t('merit.template')}</a>
     <Link href={href({fill:'default'})} className="rounded-md px-3 py-1.5 text-primary hover:underline">{t('merit.fillDefault',{year})}</Link>
     {form('mx-merit-import',saveMeritMatrixAction,<div className="flex flex-wrap items-center gap-2">
      <label className="text-sm">{t('merit.importLabel')} <input type="file" name="file" required accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="ml-1 text-sm"/></label>
      <Button type="submit" name="mode" value="import" variant="secondary">{t('merit.import')}</Button></div>)}
    </div>}
   </Card>
   <div className="space-y-4">
    <Card className="space-y-3 p-4 sm:p-5" data-merit-history>
     <h2 className="text-base font-semibold">{t('merit.history')}</h2>
     {view.meritVersions.length?table([t('merit.version'),t('merit.status'),t('merit.usedBy'),t('merit.saved')],view.meritVersions.map(v=><tr key={v.id}>
      <th scope="row" className="px-3 py-2 text-left font-semibold">{v.revision}</th><td className="px-3 py-2 text-right">{stateBadge(v.state)}</td>
      <td className="px-3 py-2 text-right">{v.reviews?t('merit.usedByCount',{count:v.reviews,released:v.released}):'—'}</td><td className="px-3 py-2 text-right text-xs">{savedOn(v)}</td></tr>),'min-w-[340px]')
      :<p className="text-sm text-muted-foreground">{t('merit.noVersions',{year})}</p>}
     {view.meritVersions.length>1&&<form action="/admin/rewards/matrices" className="flex flex-wrap items-end gap-2 text-sm">
      <input type="hidden" name="year" value={year}/><input type="hidden" name="tab" value="merit"/>
      {(['a','b'] as const).map((k,i)=><label key={k} className="grid gap-1">{t(i?'merit.compareTo':'merit.compareFrom')}<select name={k} defaultValue={(i?b:a)?.id??view.meritVersions[i===0?1:0].id} className={inputCls}>
       {view.meritVersions.map(v=><option key={v.id} value={v.id}>{t('merit.versionOption',{revision:v.revision,state:t(`merit.states.${v.state}`)})}</option>)}</select></label>)}
      <button type="submit" className="rounded-md border border-border px-3 py-1.5 font-semibold hover:bg-muted">{t('merit.compare')}</button></form>}
     {meritCompare(a,b)}
    </Card>
    <Card className="space-y-2 p-4 sm:p-5" data-merit-check>
     <h2 className="text-base font-semibold">{t('merit.checkTitle')}</h2>
     {warnings.length?<ul role="note" className="space-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
      {warnings.map(w=><li key={`${w.talent}:${w.position}`}>{t('merit.orderWarning',{talent:w.talent,position:position(w.position),value:pct(w.value),previousPosition:position(w.position==='in'?'below':'in'),previous:pct(w.previous)})}</li>)}</ul>
      :<p className="text-sm">{t('merit.orderOk')}</p>}
     <p className="text-xs text-muted-foreground">{t('merit.rule')}</p>
    </Card>
   </div>
  </div>;
 };

 // ── Bonus months and branch factors tabs (5cbc73b6, unchanged) ─────────────────────────────────────────────────
 const bonus=()=><>{form('mx-bonus',saveBonusMonthsAction,<>
   {head(t('bonus.title'),t('bonus.subtitle',{year}))}
   {table([t('bonus.grade'),...performances],MATRIX_GRADES.map(g=><tr key={g}><th scope="row" className="px-3 py-2.5 text-left font-bold">JG {g}</th>
    {performances.map((p,i)=><td key={p} className="px-3 py-2 text-right">{box(editLibraries,`${g}.${i}`,fmt(view.bonus.rows[g][i],10000),view.bonus.rows[g][i]!==defaultBonusMonths(g)[i],`JG ${g} ${p}`,t('bonus.mo'))}</td>)}</tr>))}
   {saveBar('bonus',t('bonus.reset'))}</>,{tab:'bonus'})}
  <p className="px-1 text-xs text-muted-foreground">{t('storageLibrary',{name:view.bonus.library?.name??t('defaultValues')})}</p></>;
 const branch=()=><>{form('mx-branch',saveBranchFactorsAction,<>
   {head(t('branch.title'),t('branch.subtitle'))}
   {table([t('branch.segment'),...performances.map(p=>t('branch.column',{rating:p}))],BRANCH_SEGMENTS.map(seg=><tr key={seg}><th scope="row" className="px-3 py-2.5 text-left font-bold">{t(`branch.segments.${seg}`)}</th>
    {performances.map((p,i)=><td key={p} className="px-3 py-2 text-right">{box(editLibraries,`${seg}.${i}`,fmt(view.branch.factors[seg][i],10000,true),view.branch.factors[seg][i]!==DEFAULT_BRANCH_FACTORS[seg][i],`${seg} ${t('branch.column',{rating:p})}`)}</td>)}</tr>))}
   {saveBar('branch',t('branch.reset'))}</>,{tab:'branch'})}
  <p className="px-1 text-xs text-muted-foreground">{t('storageLibrary',{name:view.branch.library?.name??t('defaultValues')})}</p>
  {ratingTable(view.branch.factors)}
  {view.branchReviews.length>0&&<details className="text-sm" data-branch-rating-tables><summary className="cursor-pointer px-1 font-semibold">{t('branch.reviewViews',{year})}</summary>
   <ul className="mt-2 divide-y divide-border rounded-lg border border-border bg-card">{view.branchReviews.map(r=><li key={r.unitId} className="flex items-center justify-between gap-2 px-3 py-2">
    <span>{r.company}</span><Link href={`/admin/rewards/matrices/branch-ratings?unit=${r.unitId}`} className="font-semibold text-primary hover:underline">{t('branch.openRatings')}</Link></li>)}</ul></details>}</>;

 return<div className="space-y-4">
  <PageHeader title={t('title')} description={t('description')} actions={<form action="/admin/rewards/matrices" className="flex items-center gap-2 text-sm">
   <input type="hidden" name="tab" value={tab}/><label htmlFor="mx-year" className="text-muted-foreground">{t('year')}</label>
   <input id="mx-year" name="year" type="number" min={2000} max={2200} defaultValue={year} className="w-24 rounded-md border border-border bg-background px-2 py-1"/><button type="submit" className="rounded-md border border-border px-2 py-1 font-semibold">{t('show')}</button></form>}/>
  <nav aria-label={t('tabs.label')} className="flex gap-1 overflow-x-auto border-b border-border">
   {tabs.map(x=><Link key={x.key} href={href({tab:x.key})} aria-current={x.key===tab?'page':undefined}
    className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors ${x.key===tab?'border-primary font-medium text-primary':'border-transparent text-muted-foreground hover:text-foreground'}`}>{x.label}</Link>)}
  </nav>
  {tab==='merit'?merit():tab==='bonus'?bonus():branch()}
  {!(tab==='merit'?view.canManage.merit:editLibraries)&&<div className="rounded-lg border border-border px-4 py-3 text-sm text-muted-foreground">{t('viewOnly')}</div>}
 </div>;
}

