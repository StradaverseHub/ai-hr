import type {ReactNode} from 'react';
import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Card,ErrorBanner,Field,PageHeader,inputCls} from '@/components/ui';
import {REWARD_DATES_ROUTE_ROWS,rewardCycleSettingsDefaults,rewardOrganisation,rewardSettingsBanner,type RewardCycleSettings} from '@/packs/rewards/organisation';
import {DateField} from './date-field';
import {OffcycleSection} from './offcycle-section';
import {resetEligibilityAction,saveEligibilityDateAction} from './actions';

type Search={cycle?:string;error?:string;field?:string;value?:string;issue?:string;at?:string};
const ISSUES=['missing','reversed','caseAfterBu','routeOrder','returnedOrder','grade','windowAfterBu','startAfterEnd'] as const;

/** Board 08405a0f — Reward Desk › Configuration › Eligibility & dates, as v42 cfgDates (Group Rewards 07): the checks
 * banner, the ELIGIBILITY card (joiner, confirmation and confirmation-with-pay-change cut-offs, the salary increase
 * exclusion window added to v42, the off-cycle blocked window and the performance year), the CYCLE DATES card (review
 * snapshot, PIP / ER decision date and the seven route dates shared with Organisation & route) and "Reset eligibility and
 * dates to default". A failed check saves nothing and the field says why. Group Rewards edits; CTRO and the Executive
 * Chairman read; everyone else sees "You don't have access". One statement (packs/rewards/organisation.ts).
 * Board c0085e6b: the OFF-CYCLE section (moved from Off-Cycle) follows the two cards, read in the same statement. */
export default async function EligibilityPage({searchParams}:{searchParams:Promise<Search>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams,t=await getTranslations('rewardEligibility');
 const read=await rewardOrganisation(s,sp.cycle??null,'eligibility');
 if(!read.allowed)return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;
 const data=read.value;
 if(!data)return<div className="space-y-4"><PageHeader title={t('title')} description={t('description')}/><Card className="p-5 text-sm text-muted-foreground">{t('noCycle')}</Card></div>;
 const locale=await getLocale(),ed=data.canEdit,set=data.settings,defaults=rewardCycleSettingsDefaults(data.cycle.year);
 const day=(iso:string|null|undefined)=>iso&&/^\d{4}-\d{2}-\d{2}/.test(iso)?new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso.slice(0,10)}T00:00:00Z`)):(iso??'');
 const fields={cycleId:data.cycle.id,revision:String(data.revision),settings:JSON.stringify(set)};
 // c0d8f827: the window opening date has no default; it is optional and can be cleared.
 const failed=sp.field&&sp.issue&&(ISSUES as readonly string[]).includes(sp.issue)?{field:sp.field,value:sp.value??'',issue:sp.issue,at:sp.at??''}:null;
 const labelOf=(field:string)=>t.has(`labels.${field.replace('.','_')}`)?t(`labels.${field.replace('.','_')}`):t('cycleDates');
 const issueText=(key:string,at:string)=>t(`issues.${key}`,{date:at?`, ${day(at)}`:''});
 const value=(key:string)=>key.startsWith('due.')?set.due[key.slice(4) as keyof RewardCycleSettings['due']]??'':String(set[key as keyof RewardCycleSettings]??'');
 const defaultOf=(key:string)=>key.startsWith('due.')?defaults.due[key.slice(4) as keyof RewardCycleSettings['due']]??'':key==='windowOpens'?'':String(defaults[key as keyof RewardCycleSettings]??'');
 const input=(key:string,label:string)=>ed
  ?<DateField fields={fields} field={key} value={value(key)} label={label} invalid={failed?.field===key||data.issues.some(i=>i.field===key)} changed={value(key)!==defaultOf(key)}/>
  :<span className="font-mono text-[13px]">{day(value(key))||'—'}</span>;
 const fieldError=(...keys:string[])=>failed&&keys.includes(failed.field)?<p role="alert" className="mt-1 text-[12.5px] text-destructive">{t('failedLine',{label:labelOf(failed.field),value:day(failed.value)||failed.value})} · {issueText(failed.issue,failed.at)}</p>:null;
 const row=(key:string,label:string,help:ReactNode,extra?:ReactNode)=><div className="flex flex-wrap items-start justify-between gap-3 border-b border-border py-3 last:border-b-0">
  <div className="min-w-0 max-w-md"><div className="text-sm">{label}{extra}</div>{help&&<div className="text-[12.5px] text-muted-foreground">{help}</div>}{fieldError(key)}</div>{input(key,label)}</div>;
 const range=(from:string,to:string,label:string,help:string,added=false)=><div className={`flex flex-wrap items-start justify-between gap-3 py-3 ${added?'my-1 rounded-lg border border-dashed border-amber-400 bg-amber-50/60 px-3 dark:border-amber-700 dark:bg-amber-950/30':'border-b border-border last:border-b-0'}`}>
  <div className="min-w-0 max-w-md"><div className="text-sm">{label}{added&&<span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold uppercase text-amber-800 dark:bg-amber-900 dark:text-amber-100">{t('added')}</span>}</div>
   <div className="text-[12.5px] text-muted-foreground">{help}</div>{fieldError(from,to)}</div>
  <div className="flex flex-col items-end gap-1">{input(from,t('fromLabel',{label}))}<span className="text-xs text-muted-foreground">{t('to')}</span>{input(to,t('toLabel',{label}))}</div></div>;
 const banner=rewardSettingsBanner(data.issues),allOk=banner.cutoffs&&banner.ranges&&banner.caseDate;
 const check=(ok:boolean,text:string)=><span className={`inline-flex items-center gap-1 ${ok?'':'font-semibold'}`}>{ok?'✓':'✕'} {text}</span>;
 return<div className="w-full space-y-4">
  <PageHeader title={t('title')} description={t('description')}/>
  {data.cycles.length>1&&<form className="flex flex-wrap items-end gap-3"><Field label={t('cycle')}><select name="cycle" defaultValue={data.cycle.id} className={inputCls}>{data.cycles.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field><Button variant="outline">{t('show')}</Button></form>}
  <ErrorBanner message={sp.error}/>
  <div role="status" data-testid="eligibility-checks" className={`flex flex-wrap gap-x-6 gap-y-1 rounded-lg border px-4 py-2.5 text-sm ${allOk&&!failed?'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100':'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100'}`}>
   {check(banner.cutoffs,t('checks.cutoffs'))}{check(banner.ranges,t('checks.ranges'))}{check(banner.caseDate,t('checks.caseDate',{date:day(set.due.bu)}))}
  </div>
  {failed&&<div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
   <b>{t('failedTitle')}</b> {t('failedLine',{label:labelOf(failed.field),value:day(failed.value)||failed.value})} · {issueText(failed.issue,failed.at)}</div>}
  {!data.saved&&<p className="rounded-lg bg-muted px-3.5 py-2.5 text-[12.5px] text-muted-foreground">{t('notSaved')}</p>}
  <div className="grid gap-3.5 lg:grid-cols-2">
   <Card className="px-4 pb-2 pt-4"><h2 className="mb-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">{t('eligibility')}</h2>
    {row('joinedBefore',t('labels.joinedBefore'),t('help.joinedBefore'))}
    {row('confirmedBy',t('labels.confirmedBy'),t('help.confirmedBy'))}
    {row('confirmationPayChangeFrom',t('labels.confirmationPayChangeFrom'),t('help.confirmationPayChangeFrom'))}
    {range('blockedFrom','blockedTo',t('labels.exclusion'),t('help.exclusion'),true)}
    {range('offcycleBlockedFrom','offcycleBlockedTo',t('labels.offcycle'),t('help.offcycle'))}
    {range('performanceYearFrom','performanceYearTo',t('labels.performanceYear'),t('help.performanceYear'))}
   </Card>
   <Card className="px-4 pb-2 pt-4"><h2 className="mb-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">{t('cycleDates')}</h2>
    {row('windowOpens',t('labels.windowOpens'),t('help.windowOpens'),ed&&set.windowOpens?<ActionNavigateForm action={saveEligibilityDateAction} className="ml-2 inline">
     {Object.entries(fields).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}<input type="hidden" name="field" value="windowOpens"/><input type="hidden" name="value" value=""/>
     <button type="submit" className="text-xs font-semibold text-primary hover:underline">{t('clear')}</button></ActionNavigateForm>:null)}
    {/* 182c7136: fixed at 31 December of the reward year; read-only for everyone. */}
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border py-3" data-testid="eligibility-snapshot-fixed">
     <div className="min-w-0 max-w-md"><div className="text-sm">{t('labels.snapshotDate')}</div><div className="text-[12.5px] text-muted-foreground">{t('help.snapshotDateFixed')}</div></div>
     <span className="font-mono text-[13px]">{t('fixed',{date:day(`${data.cycle.year}-12-31`)})}</span></div>
    {row('caseDecisionBy',t('labels.caseDecisionBy'),t('help.caseDecisionBy'))}
    {REWARD_DATES_ROUTE_ROWS.map(k=><div key={k}>{row(`due.${k}`,t(`labels.due_${k}`),t(`help.due_${k}`))}</div>)}
    <p className="py-3 text-[12.5px] text-muted-foreground">{t('routeNote')} <Link href={`/admin/rewards/organisation?cycle=${data.cycle.id}#org-route`} className="text-primary hover:underline">{t('routeLink')} ›</Link></p>
   </Card>
  </div>
  {data.offcycle&&<OffcycleSection value={data.offcycle}/>}
  <p className="text-[12.5px] text-muted-foreground">{t('reachNote')}</p>
  {ed&&<ActionNavigateForm action={resetEligibilityAction}>
   {Object.entries({...fields,year:String(data.cycle.year),grade:String(set.offcycleEcGrade)}).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}
   <button type="submit" className="text-sm font-semibold text-primary hover:underline">{t('reset')}</button>
  </ActionNavigateForm>}
  {data.saved&&data.updatedAt&&<p className="text-xs text-muted-foreground">{t('lastSaved',{name:data.updatedByName??t('groupRewards'),date:day(data.updatedAt)})}</p>}
  {!ed&&<p className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{t('viewOnly')}</p>}
 </div>;
}
