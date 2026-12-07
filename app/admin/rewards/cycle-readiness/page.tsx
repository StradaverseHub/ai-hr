import type {ReactNode} from 'react';
import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {getSession} from '@/lib/session';
import {Button,Card,ErrorBanner,Field,PageHeader,inputCls,tableWrapCls,tbodyCls,thCls,theadCls} from '@/components/ui';
import {rewardCycleCompanies,rewardCycleReadiness} from '@/packs/rewards/readiness';
import {REWARD_READINESS_FILTERS,REWARD_READINESS_ITEMS,REWARD_READINESS_SECTIONS,REWARD_READINESS_WHERE_INTERIM,rewardReadinessDue,rewardReadinessFilter,rewardReadinessOverdue,rewardReadinessShows,
 type RewardReadinessCheck,type RewardReadinessFilter} from '@/packs/rewards/readiness-model';
import {ReadinessTick} from './tick';
import {OpenCycleButton} from './open-cycle';
import {CompaniesTable} from './companies';

type Search={cycle?:string;filter?:string;error?:string;tab?:string};
type T=Awaited<ReturnType<typeof getTranslations<'rewardReadiness'>>>;

/** c0d8f827: the reward year picker, always shown (one entry per reward year). */
function YearPicker({t,cycles,current,hidden}:{t:T;cycles:{id:string;year:number}[];current:string;hidden?:Record<string,string>}){
 return<form className="flex flex-wrap items-end gap-3">{Object.entries(hidden??{}).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}
  <Field label={t('rewardYear')}><select name="cycle" defaultValue={current} className={inputCls}>{cycles.map(c=><option key={c.id} value={c.id}>{t('yearOption',{year:c.year})}</option>)}</select></Field>
  <Button variant="outline">{t('show')}</Button></form>;
}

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
  <PageHeader title={t('titleYear',{year:data.cycle.year})} description={t('companies.description')}/>
  <Tabs t={t} active="companies" cycleId={sp.cycle===data.cycle.id?data.cycle.id:null} companies={data.rows.length} checklist={data.checklist}/>
  <YearPicker t={t} cycles={data.cycles} current={data.cycle.id} hidden={{tab:'companies'}}/>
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
 // c0d8f827: D03 names the ratings year (the performance year set in Eligibility & dates, normally the reward year).
 const locale=await getLocale(),filter=rewardReadinessFilter(sp.filter),year=data.ratingsYear;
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
  :check.status==='na'?<span className="inline-block rounded-full bg-muted px-2.5 py-1 text-xs font-semibold leading-snug text-muted-foreground">{message(check)}</span>
  :<span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold leading-snug ${check.status==='ok'?'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100':'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-100'}`}>{check.status==='ok'?'✓ ':''}{message(check)}</span>;
 const opened=data.cycle.openedAt;
 const tile=(label:string,value:ReactNode,sub:ReactNode,tone?:'bad'|'good',extra?:ReactNode)=><div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-card px-4 py-3.5">
  <span className="text-[12.5px] font-bold text-muted-foreground">{label}</span>
  <span className={`text-[26px] font-semibold tabular-nums ${tone==='bad'?'text-destructive':tone==='good'?'text-emerald-700 dark:text-emerald-400':''}`}>{value}</span>
  <span className="text-xs text-muted-foreground">{sub}</span>{extra}</div>;
 // c0d8f827: "Open the cycle anyway" is a button whose confirmation lists the open items and each live issue.
 const liveIssues=REWARD_READINESS_ITEMS.filter(i=>checks[i.code]?.status==='issue').map(i=>({code:i.code,task:t(`items.${i.code}.task`,{year}),message:message(checks[i.code]!)}));
 const openStep=opened
  ?<div className="mt-2 space-y-1 border-t border-border pt-2 text-xs"><p className="font-semibold text-emerald-700 dark:text-emerald-400">{t('openCycle.opened',{date:when(opened),name:data.cycle.openedByName??t('groupRewards')})}</p>
    {data.cycle.openReason&&<p className="text-muted-foreground [overflow-wrap:anywhere]">{t('openCycle.reasonLine',{reason:data.cycle.openReason})}</p>}</div>
  :data.cycle.releasedReview?<p className="mt-2 border-t border-border pt-2 text-xs text-muted-foreground">{t('openCycle.releasedBefore')}</p>
  :<OpenCycleButton cycleId={data.cycle.id} filter={filter} open={sum.open} issues={liveIssues} startOpen={!!sp.error}/>;
 // c0d8f827: the Window opens card: the date from Eligibility & dates, or where to set it; a Company CEO due date before
 // it is flagged.
 const datesHref=`/admin/rewards/eligibility?cycle=${data.cycle.id}#ed-windowOpens`;
 const ceoEarly=!!(data.windowOpens&&data.companyCeoDue&&data.companyCeoDue<=data.windowOpens);
 const windowSub=<>{data.companyCeoDue?<span className={ceoEarly?'font-semibold text-destructive':''}>{ceoEarly?t('tiles.ceoDueEarly',{date:day(data.companyCeoDue)}):t('tiles.ceoDue',{date:day(data.companyCeoDue)})}</span>:t('tiles.ceoDueNotSet')}
  {!data.windowOpens&&<Link href={datesHref} className="mt-1 block font-semibold text-primary hover:underline">{t('tiles.windowSet')} ›</Link>}</>;
 // c0d8f827: Timing shows each item's date next to its weeks once the window opening date is set; overdue items are red.
 const timing=(weeks:string,signedOff:boolean)=>{
  const due=rewardReadinessDue(weeks,data.windowOpens),late=rewardReadinessOverdue(due,data.today,signedOff);
  return<><span>{weeks}</span>{due&&<> · <span className={late?'font-semibold text-destructive':''} data-overdue={late||undefined}>{day(due)}</span>
   {late&&<span className="block font-sans text-xs font-semibold text-destructive">{t('overdue')}</span>}</>}</>;
 };
 const sections=REWARD_READINESS_SECTIONS.map(section=>{
  const all=REWARD_READINESS_ITEMS.filter(i=>i.section===section.key),shown=all.filter(i=>rewardReadinessShows(filter,i.code,signed,checks));
  if(!shown.length)return null;
  return<section key={section.key} className="space-y-2" aria-labelledby={`rd-sec-${section.key}`}>
   <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
    <h2 id={`rd-sec-${section.key}`}>{t(`sections.${section.key}`)} · {t('sectionCount',{done:all.filter(i=>signed.has(i.code)).length,total:all.length})}</h2><span>{t(`timings.${section.key}`)}</span></div>
   <div className={`${tableWrapCls} bg-card`}><table className="w-full min-w-[900px] table-fixed text-sm">
    <colgroup><col className="w-14"/><col/><col className="w-[250px]"/><col className="w-[170px]"/><col className="w-[170px]"/><col className="w-[150px]"/></colgroup>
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
      <td className="whitespace-nowrap px-3 py-3 font-mono text-[13px]">{timing(item.timing,!!sign)}</td>
     </tr>;})}</tbody></table></div>
  </section>;
 }).filter(Boolean);
 return<div className="w-full space-y-4">
  <PageHeader title={t('titleYear',{year:data.cycle.year})} description={t('description')}/>
  <Tabs t={t} active="checklist" cycleId={sp.cycle&&sp.cycle===data.cycle.id?data.cycle.id:null} companies={data.companies} checklist/>
  <YearPicker t={t} cycles={data.cycles} current={data.cycle.id} hidden={filter!=='all'?{filter}:{}}/>
  <ErrorBanner message={sp.error}/>
  <p role="note" className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{t('note')} {t('noteEditor')}</p>
  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
   {tile(t('tiles.signedOff'),<>{sum.signedOff} <small className="text-[13px] font-medium text-muted-foreground">{t('tiles.of',{total:sum.total})}</small></>,
    <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={sum.total} aria-valuenow={sum.signedOff} aria-label={t('tiles.signedOff')}><span className="block h-full bg-emerald-600" style={{width:`${Math.round(sum.signedOff/sum.total*100)}%`}}/></span>)}
   {tile(t('tiles.liveIssues'),sum.liveIssues,sum.liveIssues?t('tiles.liveIssuesBad'):t('tiles.liveIssuesGood'),sum.liveIssues?'bad':'good')}
   {tile(t('tiles.open'),sum.open,t('tiles.openHelp'))}
   {tile(t('tiles.window'),data.windowOpens?day(data.windowOpens):t('tiles.windowNotSet'),windowSub,undefined,openStep)}
  </div>
  <nav aria-label={t('filters.label')} className="flex flex-wrap gap-1.5 pt-2">{REWARD_READINESS_FILTERS.map(f=><Link key={f} href={href(f)} aria-current={filter===f?'page':undefined}
   className={`min-h-9 rounded-md border px-3 py-1.5 text-sm transition-colors ${filter===f?'border-primary bg-primary font-semibold text-primary-foreground':'border-input bg-background hover:bg-muted'}`}>{t(`filters.${f}`)}</Link>)}</nav>
  {sections.length?<div className="space-y-5">{sections}</div>:<p className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{t('empty')}</p>}
  {/* 0015f666: the cycle timeline's activities and milestones (set on Organisation & route), with their dates. */}
  <section className="space-y-2" aria-labelledby="rd-sec-timeline" data-testid="readiness-timeline">
   <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
    <h2 id="rd-sec-timeline">{t('timeline.title')} · {data.timeline.length}</h2>
    <Link href={`/admin/rewards/organisation?cycle=${data.cycle.id}#org-route`} className="normal-case tracking-normal text-primary hover:underline">{t('timeline.link')} ›</Link></div>
   {data.timeline.length?<div className={`${tableWrapCls} bg-card`}><table className="w-full min-w-[700px] text-sm">
    <thead className={theadCls}><tr>{(['item','kind','owner','dates','status'] as const).map(k=><th key={k} scope="col" className={thCls}>{t(`timeline.columns.${k}`)}</th>)}</tr></thead>
    <tbody className={tbodyCls}>{data.timeline.map(item=>{
     const end=item.end??item.start,late=!item.doneAt&&!!end&&end<data.today;
     return<tr key={item.id} className="align-top">
      <td className="px-3 py-2.5 font-semibold [overflow-wrap:anywhere]">{item.name}{item.note&&<div className="text-xs font-normal text-muted-foreground">{item.note}</div>}</td>
      <td className="px-3 py-2.5">{t(`timeline.kinds.${item.kind==='milestone'?'milestone':'activity'}`)}</td>
      <td className="px-3 py-2.5">{item.ownerRole?t(`timeline.roles.${item.ownerRole}`):'—'}</td>
      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[13px]">{item.kind==='milestone'||item.start===end?day(item.start):`${day(item.start)} – ${day(end)}`}</td>
      <td className={`px-3 py-2.5 ${late?'font-semibold text-destructive':item.doneAt?'text-emerald-700 dark:text-emerald-400':'text-muted-foreground'}`}>{item.doneAt?t('timeline.done'):late?t('overdue'):t('timeline.planned')}</td>
     </tr>;})}</tbody></table></div>
    :<p className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{t('timeline.none')}</p>}
  </section>
 </div>;
}
