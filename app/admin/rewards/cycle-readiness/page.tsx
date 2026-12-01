import type {ReactNode} from 'react';
import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {getSession} from '@/lib/session';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Card,ErrorBanner,Field,PageHeader,inputCls,tableWrapCls,tbodyCls,thCls,theadCls} from '@/components/ui';
import {rewardCycleCompanies,rewardCycleReadiness} from '@/packs/rewards/readiness';
import {REWARD_READINESS_FILTERS,REWARD_READINESS_ITEMS,REWARD_READINESS_SECTIONS,REWARD_READINESS_WHERE_INTERIM,rewardReadinessFilter,rewardReadinessShows,
 type RewardReadinessCheck,type RewardReadinessFilter} from '@/packs/rewards/readiness-model';
import {ReadinessTick} from './tick';
import {openRewardCycleAction} from './actions';
import {CompaniesTable} from './companies';

type Search={cycle?:string;filter?:string;error?:string;tab?:string};
type T=Awaited<ReturnType<typeof getTranslations<'rewardReadiness'>>>;

/** Boards 3d3b46d4 + 7662ab33: the Checklist and Companies tabs (?tab=companies). Whole-group Group Rewards sees both; a
 *  Rewards configuration editor without the Checklist (CTRO, HR Admin, a company-scoped Group Rewards) sees Companies for
 *  the companies they configure. */
function Tabs({t,active,cycleId,companies,checklist}:{t:T;active:'checklist'|'companies';cycleId:string|null;companies:number|null;checklist:boolean}){
 const q=(tab:'checklist'|'companies')=>{const p=new URLSearchParams({...(cycleId?{cycle:cycleId}:{}),...(tab==='companies'?{tab}:{})}).toString();return `/admin/rewards/cycle-readiness${p?`?${p}`:''}`;};
 const link=(tab:'checklist'|'companies',label:string)=><Link role="tab" aria-selected={active===tab} href={q(tab)}
  className={`-mb-px border-b-2 px-4 py-2.5 text-[15px] font-semibold ${active===tab?'border-primary text-foreground':'border-transparent text-muted-foreground hover:text-foreground'}`}>{label}</Link>;
 return<div role="tablist" aria-label={t('tabs.label')} className="flex gap-2 border-b border-border">
  {checklist&&link('checklist',t('tabs.checklist'))}
  {link('companies',companies===null?t('tabs.companiesPlain'):t('tabs.companies',{count:companies}))}
 </div>;
}

async function CompaniesView({s,sp,t}:{s:Awaited<ReturnType<typeof requireModule>>;sp:Search;t:T}){
 const read=await rewardCycleCompanies(s,sp.cycle??null);
 if(!read.allowed)return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;
 const data=read.value;
 if(!data)return<div className="space-y-4"><PageHeader title={t('title')} description={t('companies.description')}/><Card className="p-5 text-sm text-muted-foreground">{t('noCycle')}</Card></div>;
 const locale=await getLocale();
 return<div className="w-full space-y-4">
  <PageHeader title={t('title')} description={t('companies.description')}/>
  <Tabs t={t} active="companies" cycleId={sp.cycle===data.cycle.id?data.cycle.id:null} companies={data.rows.length} checklist={data.checklist}/>
  {data.cycles.length>1&&<form className="flex flex-wrap items-end gap-3"><input type="hidden" name="tab" value="companies"/>
   <Field label={t('cycle')}><select name="cycle" defaultValue={data.cycle.id} className={inputCls}>{data.cycles.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
   <Button variant="outline">{t('show')}</Button></form>}
  <CompaniesTable key={data.cycle.id} cycleId={data.cycle.id} year={data.cycle.year} cycleOpen={data.cycle.open} rows={data.rows} locale={locale} checklist={data.checklist}/>
 </div>;
}

/** Board 343ae9cf — Reward Desk › Configuration › Cycle readiness, as v42 cfgReady: the grey note, four tiles, the filter
 * (All items · Live issues · Open · Signed off, a URL parameter rendered on the server), the 34 items in their seven
 * sections with the live check, where the work is done, doer · checker and timing, and the sign-off. Only addition to
 * v42: the Window opens tile carries "Open the cycle" (or "Open the cycle anyway" with a required reason while any item
 * is open). Group Rewards only; everyone else, including a direct link, sees "You don't have access". The whole page
 * is one statement (packs/rewards/readiness.ts). */
export default async function CycleReadinessPage({searchParams}:{searchParams:Promise<Search>}){
 const s=await requireModule('rewards'),sp=await searchParams,t=await getTranslations('rewardReadiness');
 if(sp.tab==='companies')return<CompaniesView s={s} sp={sp} t={t}/>;
 const read=await rewardCycleReadiness(s,sp.cycle??null);
 // Without the Checklist, a Rewards configuration editor still has the Companies tab for the companies they configure.
 if(!read.allowed)return<CompaniesView s={s} sp={sp} t={t}/>;
 const data=read.value;
 if(!data)return<div className="space-y-4"><PageHeader title={t('title')} description={t('description')}/><Card className="p-5 text-sm text-muted-foreground">{t('noCycle')}</Card></div>;
 const locale=await getLocale(),filter=rewardReadinessFilter(sp.filter),year=data.cycle.year;
 const day=(iso:string|null)=>iso?new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(`${iso.slice(0,10)}T00:00:00Z`)):'';
 const when=(iso:string)=>new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{dateStyle:'medium',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(iso));
 const signed=new Set(Object.keys(data.signoffs)),checks=data.checks as Partial<Record<string,RewardReadinessCheck>>,sum=data.summary;
 const href=(f:RewardReadinessFilter)=>{const q=new URLSearchParams({...(sp.cycle&&sp.cycle===data.cycle.id?{cycle:data.cycle.id}:{}),...(f!=='all'?{filter:f}:{})}).toString();return `/admin/rewards/cycle-readiness${q?`?${q}`:''}`;};
 const message=(check:RewardReadinessCheck)=>check.messages.map(m=>{
  const values={...m.values};
  if(typeof values.date==='string')values.date=day(values.date);
  if(m.key==='C04.roles')values.roles=String(values.roles??'').split(',').filter(Boolean).map(r=>t(`roles.${r}`)).join(', ');
  return t(`checks.${m.key}`,values);
 }).join(' · ');
 const chip=(check:RewardReadinessCheck|undefined)=>!check||check.status==='manual'
  ?<span className="text-[12.5px] text-muted-foreground">{t('manual')}</span>
  :<span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold leading-snug ${check.status==='ok'?'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100':'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-100'}`}>{check.status==='ok'?'✓ ':''}{message(check)}</span>;
 const opened=data.cycle.openedAt;
 const tile=(label:string,value:ReactNode,sub:ReactNode,tone?:'bad'|'good',extra?:ReactNode)=><div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-card px-4 py-3.5">
  <span className="text-[12.5px] font-bold text-muted-foreground">{label}</span>
  <span className={`text-[26px] font-semibold tabular-nums ${tone==='bad'?'text-destructive':tone==='good'?'text-emerald-700 dark:text-emerald-400':''}`}>{value}</span>
  <span className="text-xs text-muted-foreground">{sub}</span>{extra}</div>;
 const openStep=opened
  ?<div className="mt-2 space-y-1 border-t border-border pt-2 text-xs"><p className="font-semibold text-emerald-700 dark:text-emerald-400">{t('openCycle.opened',{date:when(opened),name:data.cycle.openedByName??t('groupRewards')})}</p>
    {data.cycle.openReason&&<p className="text-muted-foreground [overflow-wrap:anywhere]">{t('openCycle.reasonLine',{reason:data.cycle.openReason})}</p>}</div>
  :data.cycle.releasedReview?<p className="mt-2 border-t border-border pt-2 text-xs text-muted-foreground">{t('openCycle.releasedBefore')}</p>
  :<details className="mt-2 border-t border-border pt-2 text-sm" open={!!sp.error}>
    <summary className="cursor-pointer font-semibold text-primary">{sum.open?t('openCycle.anyway'):t('openCycle.open')} ›</summary>
    <ActionNavigateForm action={openRewardCycleAction} className="mt-2 space-y-2">
     <input type="hidden" name="cycleId" value={data.cycle.id}/><input type="hidden" name="filter" value={filter}/>
     <p className="text-xs text-muted-foreground">{sum.open?t('openCycle.reasonHelp',{count:sum.open}):t('openCycle.complete')}</p>
     {sum.open>0&&<Field label={t('openCycle.reason')}><textarea name="reason" required minLength={10} maxLength={2000} rows={3} className={inputCls}/></Field>}
     <Button type="submit" size="sm">{t('openCycle.open')}</Button>
    </ActionNavigateForm>
    <p className="mt-2 text-xs text-muted-foreground">{t('openCycle.closed')}</p>
   </details>;
 const sections=REWARD_READINESS_SECTIONS.map(section=>{
  const all=REWARD_READINESS_ITEMS.filter(i=>i.section===section.key),shown=all.filter(i=>rewardReadinessShows(filter,i.code,signed,checks));
  if(!shown.length)return null;
  return<section key={section.key} className="space-y-2" aria-labelledby={`rd-sec-${section.key}`}>
   <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
    <h2 id={`rd-sec-${section.key}`}>{t(`sections.${section.key}`)} · {t('sectionCount',{done:all.filter(i=>signed.has(i.code)).length,total:all.length})}</h2><span>{t(`timings.${section.key}`)}</span></div>
   <div className={`${tableWrapCls} bg-card`}><table className="w-full min-w-[900px] table-fixed text-sm">
    <colgroup><col className="w-14"/><col/><col className="w-[250px]"/><col className="w-[170px]"/><col className="w-[170px]"/><col className="w-[90px]"/></colgroup>
    <thead className={theadCls}><tr><th scope="col" className={thCls}><span className="sr-only">{t('filters.done')}</span></th>{(['item','live','where','people','timing'] as const).map(k=><th key={k} scope="col" className={thCls}>{t(`columns.${k}`)}</th>)}</tr></thead>
    <tbody className={tbodyCls}>{shown.map(item=>{
     const sign=data.signoffs[item.code],task=t(`items.${item.code}.task`,{year}),where=REWARD_READINESS_WHERE_INTERIM[item.code];
     return<tr key={item.code} className="align-top">
      <td className="px-3 py-3"><ReadinessTick cycleId={data.cycle.id} code={item.code} signed={!!sign} filter={filter} label={t('signOff',{task})}/><div className="mt-1 font-mono text-[11px] text-muted-foreground">{item.code}</div></td>
      <td className="px-3 py-3 [overflow-wrap:anywhere]"><label htmlFor={`rd-${item.code}`} className={`cursor-pointer text-sm font-bold ${sign?'text-muted-foreground line-through':''}`}>{task}</label>
       <div className="mt-1 text-[12.5px] text-muted-foreground">{t('doneWhen',{text:t(`items.${item.code}.doneWhen`)})}</div>
       {sign&&<div className="mt-1 text-xs font-bold text-emerald-700 dark:text-emerald-400">{t('signedOffBy',{name:sign.byName??t('groupRewards'),date:when(sign.at)})}</div>}</td>
      <td className="px-3 py-3">{chip(checks[item.code])}</td>
      <td className="px-3 py-3">{where?<Link href={where} className="font-semibold text-primary hover:underline">{t(`where.${item.where}`)} ›</Link>:<span className="text-muted-foreground">{t(`where.${item.where}`)}</span>}</td>
      <td className="px-3 py-3 text-[12.5px]"><b>{t(`people.${item.doer}`)}</b><div className="text-muted-foreground">{t('checkedBy',{name:t(`people.${item.checker}`)})}</div></td>
      <td className="whitespace-nowrap px-3 py-3 font-mono text-[13px]">{item.timing}</td>
     </tr>;})}</tbody></table></div>
  </section>;
 }).filter(Boolean);
 return<div className="w-full space-y-4">
  <PageHeader title={t('title')} description={t('description')}/>
  <Tabs t={t} active="checklist" cycleId={sp.cycle&&sp.cycle===data.cycle.id?data.cycle.id:null} companies={data.companies} checklist/>
  {data.cycles.length>1&&<form className="flex flex-wrap items-end gap-3">
   <Field label={t('cycle')}><select name="cycle" defaultValue={data.cycle.id} className={inputCls}>{data.cycles.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
   {filter!=='all'&&<input type="hidden" name="filter" value={filter}/>}<Button variant="outline">{t('show')}</Button></form>}
  <ErrorBanner message={sp.error}/>
  <p role="note" className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{t('note')} {t('noteEditor')}</p>
  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
   {tile(t('tiles.signedOff'),<>{sum.signedOff} <small className="text-[13px] font-medium text-muted-foreground">{t('tiles.of',{total:sum.total})}</small></>,
    <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={sum.total} aria-valuenow={sum.signedOff} aria-label={t('tiles.signedOff')}><span className="block h-full bg-emerald-600" style={{width:`${Math.round(sum.signedOff/sum.total*100)}%`}}/></span>)}
   {tile(t('tiles.liveIssues'),sum.liveIssues,sum.liveIssues?t('tiles.liveIssuesBad'):t('tiles.liveIssuesGood'),sum.liveIssues?'bad':'good')}
   {tile(t('tiles.open'),sum.open,t('tiles.openHelp'))}
   {tile(t('tiles.window'),data.windowOpens?day(data.windowOpens):t('tiles.windowNotSet'),data.companyCeoDue?t('tiles.ceoDue',{date:day(data.companyCeoDue)}):t('tiles.ceoDueNotSet'),undefined,openStep)}
  </div>
  <nav aria-label={t('filters.label')} className="flex flex-wrap gap-1.5 pt-2">{REWARD_READINESS_FILTERS.map(f=><Link key={f} href={href(f)} aria-current={filter===f?'page':undefined}
   className={`min-h-9 rounded-md border px-3 py-1.5 text-sm transition-colors ${filter===f?'border-primary bg-primary font-semibold text-primary-foreground':'border-input bg-background hover:bg-muted'}`}>{t(`filters.${f}`)}</Link>)}</nav>
  {sections.length?<div className="space-y-5">{sections}</div>:<p className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{t('empty')}</p>}
 </div>;
}
