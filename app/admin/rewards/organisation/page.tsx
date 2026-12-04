import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Card,ErrorBanner,Field,PageHeader,inputCls,tableWrapCls,tbodyCls,thCls,theadCls} from '@/components/ui';
import {REWARD_EC_GRADES,REWARD_ROUTE_STEPS,rewardOrgGroups,rewardOrgSeatAttention,rewardOrganisation,rewardPatAchievement,type RewardOrgCompany,type RewardRouteStepKey} from '@/packs/rewards/organisation';
import {REWARD_GROUP_STRUCTURE_HREF} from '@/packs/rewards/review-plans-model';
import {AutoSelect,PatCell,RouteTimeline,SeatPicker} from './controls';
import {OrgChangesNotice,OrgRowFlags} from './changes';
import {savePatAction} from './actions';

type Search={cycle?:string;route?:string;error?:string;pat?:string;target?:string;achieved?:string;digest?:string;reach?:string};

/** Board ae15b9d4 — Reward Desk › Configuration › Organisation & route, as v42 cfgOrg: the companies table grouped by
 * business unit (business unit, company, Company CEO and BU CEO picked from active employees with the Access names under
 * them, PAT target, achieved and achievement %, PBP, bonus structure), v42's note, the year-end approval route timeline,
 * the grade thresholds card and the senior leadership bonus plan card. Group Rewards edits; CTRO and the Executive
 * Chairman see it read only (with PAT); everyone else, including a direct link, sees "You don't have access". The whole
 * page is one statement (packs/rewards/organisation.ts).
 *
 * Board 3ce28eef: the reward year's one company list (every listed company, with or without a review) under Business
 * Unit heading rows, the "Organisation changes" notice, per-row flags (new, moved, renamed, a dated move to come, a named
 * person no longer active or moved), Apply / Keep for a review past Draft, and the companies not listed this year. */
export default async function OrganisationPage({searchParams}:{searchParams:Promise<Search>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams,t=await getTranslations('rewardOrganisation'),plansT=await getTranslations('rewardSetup'),reasonT=await getTranslations('rewardsReviewPlans.leftOutReasons');
 const read=await rewardOrganisation(s,sp.cycle??null);
 if(!read.allowed)return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;
 const data=read.value;
 if(!data)return<div className="space-y-4"><PageHeader title={t('title')} description={t('description')}/><Card className="p-5 text-sm text-muted-foreground">{t('noCycle')}</Card></div>;
 const locale=await getLocale(),ed=data.canEdit,today=todayInKualaLumpur();
 const day=(iso:string|null|undefined)=>iso?new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso.slice(0,10)}T00:00:00Z`)):'';
 const shortDay=(iso:string)=>new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`));
 const money=(cents:number|null|undefined)=>cents==null?'':String(Math.round(cents/100));
 const cycleFields={cycleId:data.cycle.id,...(sp.route?{routeCompany:sp.route}:{})};
 const settingsJson=JSON.stringify(data.settings);
 const routeCompany=data.companies.find(c=>c.companyId===sp.route)??null;
 const due:Record<RewardRouteStepKey,string>=routeCompany?.calendar&&REWARD_ROUTE_STEPS.every(k=>routeCompany.calendar![k])
  ?Object.fromEntries(REWARD_ROUTE_STEPS.map(k=>[k,routeCompany.calendar![k]!])) as Record<RewardRouteStepKey,string>
  :Object.fromEntries(REWARD_ROUTE_STEPS.map(k=>[k,data.settings.due[k]])) as Record<RewardRouteStepKey,string>;
 // c0d8f827: the timeline starts on the window opening date set in Eligibility & dates, when it is set.
 const windowStart=data.settings.windowOpens&&data.settings.windowOpens<=due.bu?data.settings.windowOpens:data.settings.offcycleBlockedFrom<=due.bu?data.settings.offcycleBlockedFrom:due.bu;
 const access=(names:string[])=>names.length?names.join(', '):t('accessNone');
 const seat=(c:RewardOrgCompany,key:'bu'|'bg'|'pbp')=>{
  const current=c.seats[key],scope=key==='bg'?c.businessUnitId:c.companyId,scopeName=key==='bg'?c.businessUnit??'':c.company;
  // 3ce28eef: a company without a Business Unit has no BU CEO seat to name.
  if(!scope)return<span className="text-[13px] text-muted-foreground">{t('notSet')}</span>;
  if(!ed)return<span className="text-[13px]">{current?<>{current.name}{current.grade?<span className="text-muted-foreground"> · JG {current.grade}</span>:null}</>:<span className="text-muted-foreground">{t('notSet')}</span>}</span>;
  return<SeatPicker fields={{...cycleFields,companyId:c.companyId,seat:key,scopeId:scope}} current={current?{name:current.name,grade:current.grade}:null}
   label={t('pickLabel',{seat:t(`columns.${key==='bu'?'companyCeo':key==='bg'?'buCeo':'pbp'}`),scope:scopeName})} placeholder={t('pick')} searchLabel={t('search')} noMatches={t('noMatches')} clearLabel={t('clear')}/>;
 };
 // 3ce28eef: "Company CEO no longer active – choose a replacement" (or changed position after being named).
 const inactive=(c:RewardOrgCompany,key:'bu'|'bg'|'pbp')=>{const a=rewardOrgSeatAttention(c.seats[key]);return a?<div className="mt-0.5 text-[11px] font-semibold text-destructive">{t(`sync.seat.${a}`,{seat:t(`columns.${key==='bu'?'companyCeo':key==='bg'?'buCeo':'pbp'}`)})}</div>:null;};
 const patFields=(c:RewardOrgCompany)=>({...cycleFields,companyId:c.companyId,year:String(data.cycle.year),revision:String(c.patRevision),
  target:money(c.pat?.inputs.targetCents),achieved:money(c.pat?.inputs.actualCents),forecast:c.pat?.inputs.forecastCents==null?'':String(c.pat.inputs.forecastCents),targetMonthsBp:String(c.pat?.inputs.targetMonthsBp??20000)});
 const omit=(f:Record<string,string>,key:string)=>Object.fromEntries(Object.entries(f).filter(([k])=>k!==key));
 const review=sp.pat&&sp.digest?data.companies.find(c=>c.companyId===sp.pat):null;
 const coreNote=(c:RewardOrgCompany)=>c.coreStatus==='ready'&&c.coreBusinessUnitId&&c.coreBusinessUnitId!==c.businessUnitId
  ?<div className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">{t('coreMismatch',{unit:c.coreBusinessUnit??''})}</div>
  :c.coreStatus==='pending'?<div className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">{t('coreMissing')}</div>:null;
 const columnCount=4+(data.patVisible?3:0)+2;
 const rowOf=(c:RewardOrgCompany)=>{
  const achieved=c.pat?.inputs.actualCents??c.pat?.inputs.forecastCents??null,pct=rewardPatAchievement(c.pat?.inputs.targetCents,achieved);
  return<tr key={c.companyId} id={`org-${c.companyId}`} className="align-top">
   <td className="px-3 py-3 text-[13px]">{c.businessUnit??'—'}{coreNote(c)}</td>
   <td className="px-3 py-3 text-[13px] font-bold">{c.company}<OrgRowFlags cycleId={data.cycle.id} companyId={c.companyId} flags={c.flags??[]} next={c.next??null} hasReview={!!c.unitId} canEdit={ed} locale={locale}/></td>
   <td className="px-3 py-3">{seat(c,'bu')}{inactive(c,'bu')}<div className="mt-1 text-[11px] text-muted-foreground">{t('access',{names:access(c.access.bu)})}</div></td>
   <td className="px-3 py-3">{seat(c,'bg')}{inactive(c,'bg')}<div className="mt-1 text-[11px] text-muted-foreground">{t('access',{names:access(c.access.bg)})} · {t('appliesTo',{unit:c.businessUnit??''})}</div></td>
   {data.patVisible&&<>
    <td className="px-3 py-3">{ed?<PatCell fields={omit(patFields(c),'target')} name="target" value={money(c.pat?.inputs.targetCents)} label={t('patTargetFor',{company:c.company})}/>:<span className="tabular-nums">{money(c.pat?.inputs.targetCents)||'—'}</span>}</td>
    <td className="px-3 py-3">{ed?<PatCell fields={omit(patFields(c),'achieved')} name="achieved" value={money(c.pat?.inputs.actualCents)} label={t('patAchievedFor',{company:c.company})}/>:<span className="tabular-nums">{money(achieved)||'—'}</span>}
     {c.pat&&c.pat.inputs.actualCents==null&&c.pat.inputs.forecastCents!=null&&<div className="mt-1 text-[11px] text-muted-foreground">{t('forecastShown',{value:money(c.pat.inputs.forecastCents)})}</div>}</td>
    <td className="px-3 py-3 text-right"><b className={`font-mono text-[13px] ${pct?pct.met?'text-emerald-700 dark:text-emerald-400':'text-amber-700 dark:text-amber-400':''}`}>{pct?.pct??'—'}</b><div className="text-[11px] text-muted-foreground">{t('achievedOverTarget')}</div></td>
   </>}
   <td className="px-3 py-3">{seat(c,'pbp')}{inactive(c,'pbp')}</td>
   <td className="px-3 py-3 text-[13px]">{c.bonusStructure==='branch'?t('structure.branch'):c.bonusStructure==='standard'?t('structure.standard'):'—'}</td>
  </tr>;
 };
 // 3ce28eef: Business Unit heading rows (a new Business Unit appears as a new heading), companies under each.
 const rows=rewardOrgGroups(data.companies).flatMap(g=>[<tr key={`bu-${g.businessUnitId??'none'}`} className="bg-muted/40" data-bu-heading>
   <td colSpan={columnCount} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">{g.businessUnit??t('sync.noBusinessUnit')} · {g.companies.length}</td></tr>,
  ...g.companies.map(rowOf)]);
 const stepText=Object.fromEntries(REWARD_ROUTE_STEPS.map(k=>{const name=t(`route.steps.${k}.name`);return[k,{name,what:t(`route.steps.${k}.what`),earlier:t('route.earlier',{step:name}),later:t('route.later',{step:name}),
  dateLabel:k==='payroll'?t('route.payrollDate',{step:name}):t('route.dueDate',{step:name}),fixed:k==='payroll'?t('route.pay',{date:day(due[k])}):t('route.due',{date:day(due[k])})}];}));
 const routeRevision=routeCompany?String(routeCompany.calendar?.revision??0):String(data.revision);
 return<div className="w-full space-y-4">
  <PageHeader title={t('title')} description={t('description')}/>
  {data.cycles.length>1&&<form className="flex flex-wrap items-end gap-3"><Field label={t('cycle')}><select name="cycle" defaultValue={data.cycle.id} className={inputCls}>{data.cycles.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field><Button variant="outline">{t('show')}</Button></form>}
  <ErrorBanner message={sp.error}/>
  <OrgChangesNotice year={data.year} cycleId={data.cycle.id} changes={data.changes} canEdit={ed} locale={locale}/>
  {review&&ed&&<Card className="space-y-2 border-amber-300 p-4 dark:border-amber-800" role="alert">
   <p className="text-sm font-semibold">{t('pat.review',{company:review.company,count:Number(sp.reach)||0})}</p>
   <ActionNavigateForm action={savePatAction} className="flex flex-wrap items-end gap-3">
    {Object.entries({...patFields(review),target:sp.target??'',achieved:sp.achieved??'',digest:sp.digest??''}).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}
    <Field label={t('pat.reason')}><input name="reason" required minLength={10} maxLength={4000} className={`${inputCls} w-[360px]`}/></Field>
    <Button type="submit" size="sm">{t('pat.confirm')}</Button>
    <Link href={`/admin/rewards/organisation?cycle=${data.cycle.id}`} className="self-center text-sm text-primary hover:underline">{t('pat.cancel')}</Link>
   </ActionNavigateForm>
  </Card>}
  <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-4 px-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
   <h2>{t('companiesTitle',{companies:data.companies.length,units:data.businessUnits})}</h2>
   <span className="flex flex-wrap gap-x-4 gap-y-1 normal-case tracking-normal">
    <Link href="/admin/rewards/review-plans" className="text-[13px] font-semibold text-primary hover:underline">{t('plansLink')} ›</Link>
    {/* Board ab2ec873: PAT versions, imports and the export stay on PAT Inputs, opened from here. */}
    {data.patVisible&&<Link href={`/admin/rewards/pat-inputs?year=${data.cycle.year}`} className="text-[13px] font-semibold text-primary hover:underline">{t('patInputsLink')} ›</Link>}
   </span>
  </div>
  {/* Board ab2ec873: the whole-group review plans summary, formerly on All reviews (whole-group Rewards roles only). */}
  {data.plans.length>0&&<details className="rounded-lg border border-border bg-card p-4" data-testid="org-whole-group-plans">
   <summary className="cursor-pointer text-sm font-medium">{plansT('plans')} ({data.plans.length})</summary>
   <ul className="mt-3 divide-y divide-border">{data.plans.map(plan=><li key={plan.id} className="space-y-1 py-3 text-sm">
    <p className="font-medium">{plan.cycle} · {plan.year}</p>
    <p>{t('plansState',{state:plansT(plan.state),snapshot:plan.snapshot})}</p>
    <p className="text-muted-foreground">{plan.companies.join(' · ')}</p></li>)}</ul>
  </details>}
  <div className={`${tableWrapCls} bg-card`}><table className="w-full min-w-[1280px] text-sm">
   <thead className={theadCls}><tr>{(['businessUnit','company','companyCeo','buCeo',...(data.patVisible?['patTarget','patAchieved','patPct']:[]),'pbp','bonusStructure'] as string[]).map(k=>
    <th key={k} scope="col" className={`${thCls} ${k==='patPct'?'text-right':''}`}>{t(`columns.${k}`)}</th>)}</tr></thead>
   <tbody className={tbodyCls}>{rows}</tbody></table></div>
  <p className="text-[12.5px] text-muted-foreground">{t('tableNote')} <Link href={REWARD_GROUP_STRUCTURE_HREF} className="text-primary hover:underline">{t('coreLink')}</Link></p>
  {/* 3ce28eef: companies left out of this reward year, with the reason and date. */}
  {data.notListed.length>0&&<details id="org-not-listed" className="rounded-lg border border-border bg-card p-4" data-testid="org-not-listed">
   <summary className="cursor-pointer text-sm font-medium">{t('sync.notListed.title',{count:data.notListed.length})}</summary>
   <p className="mt-2 text-xs text-muted-foreground">{t('sync.notListed.help')}</p>
   <ul className="mt-2 divide-y divide-border text-[13px]">{data.notListed.map(n=><li key={n.companyId} className="flex flex-wrap justify-between gap-2 py-1.5">
    <span className="font-medium">{n.company}</span><span className="text-muted-foreground">{reasonT.has(n.reason)?reasonT(n.reason):n.reason}{n.since?` · ${t('sync.notListed.since',{date:day(n.since)})}`:''}</span></li>)}</ul>
  </details>}
  <Card id="org-route" className="p-4">
   <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">{t('route.title')}</h2>
    <span className="text-xs text-muted-foreground">{t('route.windowOpens',{date:shortDay(windowStart)})}</span></div>
   <form className="mt-2 flex flex-wrap items-end gap-2"><input type="hidden" name="cycle" value={data.cycle.id}/>
    <Field label={t('route.scope')}><select name="route" defaultValue={routeCompany?.companyId??''} className={`${inputCls} h-8`}><option value="">{t('route.scopeCycle')}</option>{data.companies.map(c=><option key={c.companyId} value={c.companyId}>{c.company}</option>)}</select></Field>
    <Button variant="outline" size="sm">{t('show')}</Button></form>
   {routeCompany&&<p className="mt-2 text-xs text-muted-foreground">{t('route.companyNote',{company:routeCompany.company})}</p>}
   {!routeCompany&&!data.saved&&<p className="mt-2 text-xs text-muted-foreground">{t('route.notSaved')}</p>}
   <RouteTimeline fields={{...cycleFields,revision:routeRevision,settings:settingsJson,due:JSON.stringify(due),windowStart}} due={due} windowStart={windowStart} today={today} canEdit={ed}
    steps={stepText as never} locale={locale} drag={t('route.drag')} todayLabel={t('route.today',{date:day(today)})} bar={t.raw('route.barTitle') as string}/>
   <p className="mt-2 text-[12.5px] text-muted-foreground">{ed?t('route.helpEdit')+' ':''}{t('route.help')} <Link href={`/admin/rewards/eligibility?cycle=${data.cycle.id}`} className="text-primary hover:underline">{t('route.datesLink')}</Link></p>
  </Card>
  <div className="grid gap-3.5 lg:grid-cols-2">
   <Card id="org-grades" className="p-4"><h2 className="mb-2 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">{t('grades.title')}</h2>
    <div className="flex items-start justify-between gap-3"><div><div className="text-sm">{t('grades.label')}</div><div className="text-xs text-muted-foreground">{t('grades.help')}</div></div>
     {ed?<AutoSelect fields={{...cycleFields,revision:String(data.revision),settings:settingsJson}} name="grade" value={String(data.settings.offcycleEcGrade)} label={t('grades.label')}
      options={REWARD_EC_GRADES.map(g=>({value:String(g),label:t('grades.option',{grade:g})}))}/>:<span className="font-mono text-sm">{t('grades.option',{grade:data.settings.offcycleEcGrade})}</span>}</div>
   </Card>
   <Card className="p-4"><h2 className="mb-1 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">{t('senior.title',{count:data.senior.length})}</h2>
    <p className="mb-2 text-[12.5px] text-muted-foreground">{t('senior.help')}</p>
    <div className="flex flex-wrap gap-2">{data.senior.length?data.senior.map(p=><span key={p.employmentId} className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-[13px]">{p.name}<span className="text-[11.5px] text-muted-foreground"> · {t('senior.chip',{grade:p.grade??'—',company:p.company??''})}</span></span>)
     :<span className="text-sm text-muted-foreground">{t('senior.none')}</span>}</div>
    {/* Board ab2ec873: who is on the plan is chosen on each company's own set-up (its senior step), not the old list. */}
    {ed&&<p className="mt-2 text-xs text-muted-foreground">{t('senior.manage')} {data.companies.filter(c=>c.unitId).map((c,i)=><span key={c.unitId}>{i>0?' · ':''}<Link href={`/admin/rewards/review-setup/${encodeURIComponent(c.unitId!)}?step=senior`} className="text-primary hover:underline">{c.company}</Link></span>)}</p>}
   </Card>
  </div>
  {!ed&&<p className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">{t('viewOnly')}</p>}
 </div>;
}
