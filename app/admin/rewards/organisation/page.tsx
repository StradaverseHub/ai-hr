import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedSession} from '@/lib/scope';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {Card,ErrorBanner,Field,PageHeader,inputCls} from '@/components/ui';
import {REWARD_EC_GRADES,rewardOrgSeatAttention,rewardOrganisation,type RewardOrgCompany,type RewardOrgSeat} from '@/packs/rewards/organisation';
import {AutoSelect,SubmitOnChange} from './controls';
import {CycleTimeline} from './timeline';
import {REWARD_GROUP_STRUCTURE_HREF} from '@/packs/rewards/review-plans-model';
import {rewardTimelineScope} from '@/packs/rewards/timeline';
import {OrgChangesNotice,OrgRowFlags} from './changes';
import {OrgCompaniesGrid,type GridCompany,type GridSeat} from './grid';

type Search={cycle?:string;route?:string;dates?:string;error?:string};

/** Board ae15b9d4 — Reward Desk › Configuration › Organisation & route, as v42 cfgOrg: the companies table grouped by
 * business unit (business unit, company, Company CEO and BU CEO picked from active employees with the Access names under
 * them, PAT target, achieved and achievement %, PBP, bonus structure), v42's note, the year-end approval route timeline,
 * the grade thresholds card and the senior leadership bonus plan card. Group Rewards edits; CTRO and the Executive
 * Chairman see it read only (with PAT); everyone else, including a direct link, sees "You don't have access". The whole
 * page is one statement (packs/rewards/organisation.ts).
 *
 * Board 3ce28eef: the reward year's one company list (every listed company, with or without a review) under Business
 * Unit heading rows, the "Organisation changes" notice, per-row flags (new, moved, renamed, a dated move to come, a named
 * person no longer active or moved), Apply / Keep for a review past Draft, and the companies not listed this year.
 *
 * Board 27025296: the companies table is one editable grid (./grid.tsx) of every active company on the Organization
 * page, with or without a Business Unit; no PBP column (PBPs get their companies in Access › Users); PAT in ringgit and
 * sen with the % to 2 decimals; the bonus structure dropdown; one "Save changes (n)". The Reward cycle picker applies
 * straight away.
 *
 * Board 0015f666: the approval route timeline becomes the editable cycle timeline (./timeline.tsx): steps with a start
 * and an end, activities and milestones, the fixed 31 December snapshot, warnings instead of the order block, Copy from
 * last year and PDF / Excel downloads. "Dates for" (All companies, a Business Unit or a company) applies straight away. */
export default async function OrganisationPage({searchParams}:{searchParams:Promise<Search>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams,t=await getTranslations('rewardOrganisation'),plansT=await getTranslations('rewardSetup'),reasonT=await getTranslations('rewardsReviewPlans.leftOutReasons');
 const read=await rewardOrganisation(s,sp.cycle??null);
 if(!read.allowed)return<div className="space-y-3"><PageHeader title={t('title')}/><Card className="space-y-2 p-5"><h2 className="font-semibold">{t('noAccess')}</h2><p className="text-sm text-muted-foreground">{t('noAccessHelp')}</p></Card></div>;
 const data=read.value;
 if(!data)return<div className="space-y-4"><PageHeader title={t('title')} description={t('description')}/><Card className="p-5 text-sm text-muted-foreground">{t('noCycle')}</Card></div>;
 const locale=await getLocale(),ed=data.canEdit,today=todayInKualaLumpur();
 const day=(iso:string|null|undefined)=>iso?new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso.slice(0,10)}T00:00:00Z`)):'';
 const shortDay=(iso:string)=>new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`));
 const cycleFields={cycleId:data.cycle.id,...(sp.route?{routeCompany:sp.route}:{})};
 const settingsJson=JSON.stringify(data.settings);
 // 0015f666: Dates for — '' (all companies), 'u:<Business Unit>' or 'c:<company>' (the old ?route=<company> still works).
 const scope=rewardTimelineScope(data,sp.dates??(sp.route?`c:${sp.route}`:''));
 const routeCompany=scope.company,routeUnit=scope.unit,units=scope.units,datesValue=scope.datesValue,windowStart=scope.windowStart;
 // 3ce28eef: the Organization page's Business Unit differs, or is not set yet, plus the row's organisation flags.
 const coreNote=(c:RewardOrgCompany)=>c.coreStatus==='ready'&&c.coreBusinessUnitId&&c.coreBusinessUnitId!==c.businessUnitId
  ?<div className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">{t('coreMismatch',{unit:c.coreBusinessUnit??''})}</div>:null;
 const seat=(x:RewardOrgSeat|null):GridSeat|null=>x?{employmentId:x.employmentId,name:x.name,code:x.code??null,position:x.position??null,revision:x.revision??null,attention:rewardOrgSeatAttention(x)}:null;
 const grid:GridCompany[]=data.companies.map(c=>({companyId:c.companyId,company:c.company,businessUnitId:c.businessUnitId,businessUnit:c.businessUnit,
  bu:seat(c.seats.bu),bg:c.businessUnitId?seat(c.seats.bg):null,
  targetCents:c.pat?.inputs.targetCents??null,achievedCents:c.pat?.inputs.actualCents??null,forecastCents:c.pat?.inputs.forecastCents??null,
  targetMonthsBp:c.pat?.inputs.targetMonthsBp??20000,patRevision:c.patRevision,
  structure:c.bonusStructure==='branch'?'branch':'standard',structureRevision:c.structureRevision??0,reviewStructure:c.reviewStructure??null}));
 const extras=Object.fromEntries(data.companies.map(c=>[c.companyId,<div key={c.companyId}>{coreNote(c)}<OrgRowFlags cycleId={data.cycle.id} companyId={c.companyId} flags={c.flags??[]} next={c.next??null} hasReview={!!c.unitId} canEdit={ed} locale={locale}/></div>]));
 const timeline=data.timeline;
 return<div className="w-full space-y-4">
  <PageHeader title={t('title')} description={t('description')}/>
  {/* 27025296: the Reward cycle picker applies straight away (no Show button). */}
  {data.cycles.length>1&&<form className="flex flex-wrap items-end gap-3"><Field label={t('cycle')}><SubmitOnChange name="cycle" defaultValue={data.cycle.id} className={inputCls} options={data.cycles.map(c=>({value:c.id,label:c.name}))}/></Field></form>}
  <ErrorBanner message={sp.error}/>
  <OrgChangesNotice year={data.year} cycleId={data.cycle.id} changes={data.changes} canEdit={ed} locale={locale}/>
  {/* Board ab2ec873: the whole-group review plans summary, formerly on All reviews (whole-group Rewards roles only). */}
  {data.plans.length>0&&<details className="rounded-lg border border-border bg-card p-4" data-testid="org-whole-group-plans">
   <summary className="cursor-pointer text-sm font-medium">{plansT('plans')} ({data.plans.length})</summary>
   <ul className="mt-3 divide-y divide-border">{data.plans.map(plan=><li key={plan.id} className="space-y-1 py-3 text-sm">
    <p className="font-medium">{plan.cycle} · {plan.year}</p>
    <p>{t('plansState',{state:plansT(plan.state),snapshot:plan.snapshot})}</p>
    <p className="text-muted-foreground">{plan.companies.join(' · ')}</p></li>)}</ul>
  </details>}
  <OrgCompaniesGrid cycleId={data.cycle.id} year={data.cycle.year} canEdit={ed} patVisible={data.patVisible} companies={grid} extras={extras}
   organizationHref={REWARD_GROUP_STRUCTURE_HREF} patHref={`/admin/rewards/pat-inputs?year=${data.cycle.year}`}/>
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
    <Field label={t('route.scope')}><SubmitOnChange name="dates" defaultValue={datesValue} className={`${inputCls} h-8`} options={[{value:'',label:t('route.scopeCycle')},
     ...units.map(u=>({value:`u:${u.id}`,label:t('route.scopeUnit',{unit:u.name})})),...data.companies.map(c=>({value:`c:${c.companyId}`,label:c.company}))]}/></Field></form>
   {routeCompany&&<p className="mt-2 text-xs text-muted-foreground">{t('route.companyNote',{company:routeCompany.company})}</p>}
   {routeUnit&&<p className="mt-2 text-xs text-muted-foreground">{t('route.unitNote',{unit:routeUnit.name})}</p>}
   {!routeCompany&&!data.saved&&<p className="mt-2 text-xs text-muted-foreground">{t('route.notSaved')}</p>}
   <CycleTimeline cycleId={data.cycle.id} year={data.cycle.year} canEdit={ed} today={today} locale={locale}
    scope={{companyId:routeCompany?.companyId??null,businessUnitId:routeUnit?.id??routeCompany?.businessUnitId??null}}
    revision={scope.revision} settings={data.settings} due={scope.due} starts={scope.starts} ownStarts={scope.ownStarts} items={timeline?.items??[]} previous={!!timeline?.previous} atStep={scope.atStep}
    units={units} companies={data.companies.map(c=>({id:c.companyId,name:c.company}))}
    exportHref={`/admin/rewards/organisation/timeline/export?cycle=${encodeURIComponent(data.cycle.id)}&dates=${encodeURIComponent(datesValue)}`}/>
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
