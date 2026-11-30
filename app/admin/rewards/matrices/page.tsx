import type {ReactNode} from 'react';
import {getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Card,PageHeader,inputCls} from '@/components/ui';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {rewardMatricesView} from '@/packs/rewards/libraries';
import {BRANCH_SEGMENTS,DEFAULT_BRANCH_FACTORS,DEFAULT_MERIT_MATRIX,MATRIX_GRADES,defaultBonusMonths} from '@/packs/rewards/matrices-model';
import {performances,talents} from '@/packs/rewards/model';
import {saveBonusMonthsAction,saveBranchFactorsAction,saveMeritMatrixAction} from './actions';

type Search={year?:string;confirm?:string;section?:string;error?:string;toast?:string};
const fmt=(n:number,scale:number,fixed=false)=>fixed?(n/scale).toFixed(2):String(Math.round(n/scale*100)/100);

/** Board 5cbc73b6 — Reward Desk › Configuration › Matrices, as v42 `cfgMatrices()`: the merit increment matrix (talent
 * rating × position in range), the bonus months matrix (job grade × performance rating, JG H to JG 22 in rank order)
 * and the branch factors (segment × branch rating), each with "Reset … to default", and v42's closing note. Highlighted
 * cells differ from the default. Group Rewards edits (Bonus Matrices page right, Full); viewers see the values. Every
 * save needs a reason and is logged in Activity. One statement (rewardMatricesView). */
export default async function MatricesPage({searchParams}:{searchParams:Promise<Search>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams,t=await getTranslations('rewardMatrices');
 const year=Number(sp.year)>=2000&&Number(sp.year)<=2200?Number(sp.year):Number(todayInKualaLumpur().slice(0,4));
 const view=await rewardMatricesView(s,year).catch(()=>null);
 if(!view||!view.canView.merit)return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;
 const edit=view.canManage.merit;
 const box=(name:string,value:string,dev:boolean,label:string,suffix?:string)=>edit
  ?<span className="inline-flex items-center gap-1.5"><input name={name} defaultValue={value} inputMode="decimal" aria-label={label} required
    className={`w-20 rounded-md border px-2 py-1 text-right tabular-nums ${dev?'border-primary bg-primary/10 font-semibold':'border-border bg-background'}`}/>{suffix&&<span className="text-xs text-muted-foreground">{suffix}</span>}</span>
  :<span className={`font-mono ${dev?'font-semibold text-primary':''}`}>{value}{suffix?` ${suffix}`:''}</span>;
 const head=(left:string,right:string)=><div className="mt-6 flex flex-wrap items-baseline justify-between gap-2 px-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground"><h2>{left}</h2><span>{right}</span></div>;
 const saveBar=(section:string,resetLabel:string)=>edit?<div className="space-y-2 px-1 pt-2">
  {sp.confirm&&sp.section===section&&<input type="hidden" name="summaryDigest" value={sp.confirm}/>}
  <div className="flex flex-wrap items-end gap-2"><label className="grid min-w-72 flex-1 gap-1 text-sm">{t('reason')}<input name="reason" required minLength={10} maxLength={4000} className={inputCls}/></label>
   <Button type="submit" name="reset" value="0">{t('save')}</Button><Button type="submit" name="reset" value="1" variant="ghost" className="text-primary">{resetLabel}</Button></div></div>:null;
 const form=(id:string,action:(data:FormData)=>Promise<unknown>,children:ReactNode)=><ActionNavigateForm id={id} action={action as never} className="space-y-1"><input type="hidden" name="year" value={year}/>{children}</ActionNavigateForm>;
 const table=(cols:string[],rows:ReactNode)=><div className="overflow-x-auto rounded-lg border border-border bg-card"><table className="w-full min-w-[640px] text-sm">
  <thead><tr className="border-b border-border text-xs uppercase tracking-[0.08em] text-muted-foreground">{cols.map((c,i)=><th key={c} scope="col" className={`px-3 py-2.5 ${i?'text-right':'text-left'}`}>{c}</th>)}</tr></thead>
  <tbody className="divide-y divide-border">{rows}</tbody></table></div>;
 return<div className="space-y-2">
  <PageHeader title={t('title')} description={t('description')}/>
  <form action="/admin/rewards/matrices" className="flex items-center gap-2 text-sm"><label htmlFor="mx-year" className="text-muted-foreground">{t('year')}</label>
   <input id="mx-year" name="year" type="number" min={2000} max={2200} defaultValue={year} className="w-24 rounded-md border border-border bg-background px-2 py-1"/><button type="submit" className="rounded-md border border-border px-2 py-1 font-semibold">{t('show')}</button></form>
  {form('mx-merit',saveMeritMatrixAction,<>
   {head(t('merit.title'),t('merit.subtitle'))}
   {table([t('merit.talent'),...['below','in','above'].map(p=>t(`merit.positions.${p}`))],talents.map(tal=><tr key={tal}><th scope="row" className="px-3 py-2.5 text-left font-bold">{tal}</th>
    {[0,1,2].map(i=><td key={i} className="px-3 py-2 text-right">{box(`${tal}.${i}`,fmt(view.merit.matrix[tal][i],100),view.merit.matrix[tal][i]!==DEFAULT_MERIT_MATRIX[tal][i],`${tal} ${t(`merit.positions.${['below','in','above'][i]}`)}`,'%')}</td>)}</tr>))}
   {saveBar('merit',t('merit.reset'))}</>)}
  {form('mx-bonus',saveBonusMonthsAction,<>
   {head(t('bonus.title'),t('bonus.subtitle',{year}))}
   {table([t('bonus.grade'),...performances],MATRIX_GRADES.map(g=><tr key={g}><th scope="row" className="px-3 py-2.5 text-left font-bold">JG {g}</th>
    {performances.map((p,i)=><td key={p} className="px-3 py-2 text-right">{box(`${g}.${i}`,fmt(view.bonus.rows[g][i],10000),view.bonus.rows[g][i]!==defaultBonusMonths(g)[i],`JG ${g} ${p}`,t('bonus.mo'))}</td>)}</tr>))}
   {saveBar('bonus',t('bonus.reset'))}</>)}
  {form('mx-branch',saveBranchFactorsAction,<>
   {head(t('branch.title'),t('branch.subtitle'))}
   {table([t('branch.segment'),...performances.map(p=>t('branch.column',{rating:p}))],BRANCH_SEGMENTS.map(seg=><tr key={seg}><th scope="row" className="px-3 py-2.5 text-left font-bold">{t(`branch.segments.${seg}`)}</th>
    {performances.map((p,i)=><td key={p} className="px-3 py-2 text-right">{box(`${seg}.${i}`,fmt(view.branch.factors[seg][i],10000,true),view.branch.factors[seg][i]!==DEFAULT_BRANCH_FACTORS[seg][i],`${seg} ${t('branch.column',{rating:p})}`)}</td>)}</tr>))}
   {saveBar('branch',t('branch.reset'))}</>)}
  <div className="mt-4 rounded-lg bg-muted px-4 py-3 text-sm">{t('note')}</div>
  {!edit&&<div className="rounded-lg border border-border px-4 py-3 text-sm text-muted-foreground">{t('viewOnly')}</div>}
  <p className="px-1 text-xs text-muted-foreground">{t('storage',{merit:view.merit.revision?t('revision',{n:view.merit.revision}):t('defaultValues'),bonus:view.bonus.library?.name??t('defaultValues'),branch:view.branch.library?.name??t('defaultValues')})}</p>
 </div>;
}
