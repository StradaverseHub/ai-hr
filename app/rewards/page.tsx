import {getLocale,getTranslations} from 'next-intl/server';
import {redirect} from 'next/navigation';
import {scopedSession,getScopeIds} from '@/lib/scope';
import {requireModule} from '@/lib/authz';
import {ErrorBanner} from '@/components/ui';
import {dateTimeFormatter} from '@/lib/date-time-formatter';
import {HR_LOCAL_TZ} from '@/lib/hr-date';
import {greetingFor} from '@/lib/today/audience';
import {viewerIdentity} from '@/lib/viewer';
import {rewardVisibleCompanies} from '@/packs/rewards/access-policy';
import {getRewardDashboardPreference,rewardOffcycleDashboard} from '@/packs/rewards/service';
import {decodeRewardDashboardPreference} from '@/packs/rewards/dashboard-model';
import {rewardHome} from '@/packs/rewards/home';
import {rewardBusinessUnitLines} from '@/packs/rewards/budget-sharing';
import {formatMoney} from '@/lib/money';
import {rewardCycleReadinessCard} from '@/packs/rewards/readiness';
import {rewardHomeCompanies,rewardHomePayrollOnly,rewardHomeSort} from '@/packs/rewards/home-model';
import type {RewardRole} from '@/packs/rewards/model';
import {rewardReviewsRedirect,type RewardReviewFilters} from '@/packs/rewards/review-list-model';
import {RewardHomeKindSwitch} from './home/kind-switch';
import {RewardHomeBusinessUnitPicker} from './home/business-unit-picker';
import {RewardHomeYearPicker} from './home/year-picker';
import {RewardHomeCompaniesCard} from './home/companies-card';
import {RewardHomeReadinessCard} from './home/readiness-card';
import {RewardHomeOffcycle} from './home/offcycle-home';

type Search=RewardReviewFilters&{error?:string;bu?:string;co?:string;basis?:string;year?:string;sort?:string;dir?:string};
const one=(value:unknown)=>typeof value==='string'?value:undefined;

/** Reward Desk › Home (board 2a0572ae): the v42 Home for each role. docs/adr/2026-11-30-reward-desk-home.md. */
export default async function RewardsPage({searchParams}:{searchParams:Promise<Search>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=await searchParams;
 // Keep saved and incoming review-list links useful: All reviews is gone (board ab2ec873), so they open Approvals › List.
 if(['plan','cycle','company','unit','businessGroup','stage','waiting'].some(key=>sp[key as keyof RewardReviewFilters]))redirect(rewardReviewsRedirect(sp));
 const companies=await rewardVisibleCompanies(s),allowedIds=companies.map(c=>c.id),scopeIds=companies.some(c=>c.wholeGroup)?allowedIds:await getScopeIds(allowedIds);
 const [home,preference,viewer,t,locale]=await Promise.all([rewardHome(s,scopeIds,{businessUnit:one(sp.bu)??null,year:/^\d{4}$/.test(one(sp.year)??'')?Number(sp.year):null}),getRewardDashboardPreference(s),
  viewerIdentity(s).catch(()=>null),getTranslations('rewardHome'),getLocale()]);
 const payrollOnly=rewardHomePayrollOnly(home.roles);
 // Payroll has no off-cycle side (v42); everyone else keeps the saved Year-end cycle / Off-cycle choice.
 const kind=payrollOnly?'annual':decodeRewardDashboardPreference(preference).kind;
 const query=Object.fromEntries(['bu','co','basis','year'].flatMap(key=>{const v=one(sp[key as keyof Search]);return v?[[key,v]]:[];}));

 const tag=locale==='en'?'en-GB':locale,longDate=(iso:string)=>dateTimeFormatter(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`));
 const hour=Number(dateTimeFormatter('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:HR_LOCAL_TZ}).format(new Date()));
 const period=greetingFor(hour),name=viewer?.name?.trim();
 const cycleName=home.cycle?.names.join(' · ')??null;
 const primary:RewardRole|null=home.roles[0]??null;
 const roleLabel=(role:RewardRole)=>t(`roles.${role}`);
 const names=(list:string[])=>list.length<=3?list.join(' · '):t('companyCount',{count:list.length});
 const companyNames=(role:RewardRole)=>[...new Set(home.scope.filter(row=>row.roles.includes(role)).map(row=>row.company))];
 const unitNames=(role:RewardRole)=>[...new Set(home.scope.filter(row=>row.roles.includes(role)).map(row=>row.businessUnit))].join(' · ');
 const scopeOf=(role:RewardRole)=>{
  if(role==='gr'||role==='ctro'||role==='ec')return home.wholeGroup?t('scope.group'):names(companyNames(role));
  if(role==='bg')return unitNames('bg');
  if(role==='bu')return names(companyNames('bu'));
  return `${names(companyNames(role))} · ${t(role==='payroll'?'scope.payroll':'scope.viewOnly')}`;
 };
 // 182c7136: the reward year's data is as at 31 December, provisional until the final data is taken; a year that ended
 // before the nightly sync keeps its reviews' own data date.
 const yearEnd=home.cycle?longDate(`${home.cycle.year}-12-31`):null,yearState=home.yearData?.state??'provisional';
 const dataAsAt=!home.cycle?null:yearState==='legacy'?(home.snapshot?t('dataAsAt',{date:longDate(home.snapshot)}):null)
  :yearState==='final'?t('dataAsAtFinal',{date:yearEnd!}):t('dataAsAtProvisional',{date:yearEnd!});
 const eyebrow=[t('eyebrow'),cycleName&&t('eyebrowCycle',{cycle:cycleName}),dataAsAt].filter(Boolean).join(' · ');
 const flat=primary==='bu'||primary==='bg';
 const shownCompanies=new Set(home.rows.map(row=>row.companyId)).size;
 const picked=home.businessUnit?home.businessUnits.find(bu=>bu.id===home.businessUnit)?.label??null:null;
 // v42: Company CEO and BU CEO name their own scope; wider views name the picked business unit or all of them.
 const showing=[t('showing',{scope:primary==='bu'?companyNames('bu').join(' · '):primary==='bg'?unitNames('bg'):picked??(home.businessUnits.length===1?home.businessUnits[0].label:t('allBusinessUnits'))}),
  t('companyCount',{count:shownCompanies}),cycleName&&t('yearEndReview',{cycle:cycleName}),dataAsAt].filter(Boolean).join(' · ');

 // Off-cycle side: the company picked from the pills, else the companies of the business unit in view.
 const pills=rewardHomeCompanies(home.rows).map(c=>({...c,waiting:home.offcycleWaiting.some(w=>w.companyId===c.id)}));
 const company=one(sp.co)&&pills.some(c=>c.id===sp.co)?sp.co!:null;
 const offcycleScope=company?[company]:home.businessUnit?pills.map(c=>c.id):scopeIds;
 // Board 343ae9cf: Group Rewards' Cycle readiness card (the readiness owner returns null to anyone else).
 const [offcycle,readiness]=await Promise.all([kind==='offcycle'?rewardOffcycleDashboard(s,offcycleScope):null,
  kind!=='offcycle'&&home.roles.includes('gr')&&home.cycle?rewardCycleReadinessCard(s):null]);
 // Board 189d139a: the BU CEO's Business Unit line (total pool, used and balance across the companies sharing budget).
 // Read only for a BU CEO with at least two reviews in an active exemption (rewardHome's sharesBudget, no extra read
 // otherwise); a review the reader cannot open leaves the line out rather than failing Home.
 const bgRows=home.rows.filter(row=>row.sharesBudget&&row.roles.includes('bg')&&row.stage!=='preparing');
 const unitLines=kind!=='offcycle'&&bgRows.length>=2?await rewardBusinessUnitLines(s,bgRows.map(row=>row.id)).catch(()=>[]):[];
 const unitLabel=(id:string)=>home.rows.find(row=>row.businessUnitId===id)?.businessUnit??'';
 const money=(cents:number)=>formatMoney(cents/100,'MYR',locale);
 // Monthly / Annual: the URL choice, else the saved dashboard display period.
 const basis=one(sp.basis),offcyclePeriod=basis==='annual'||basis==='monthly'?basis:decodeRewardDashboardPreference(preference).period;

 return <div className="w-full space-y-6">
  <header className="space-y-1.5 border-b border-border pb-5">
   <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground" data-testid="reward-home-eyebrow">{eyebrow}</p>
   <h1 className="text-2xl font-semibold tracking-tight">{name?t(`greeting.${period}`,{name}):t(`greeting.${period}Plain`)}</h1>
   {primary&&<p className="text-sm text-muted-foreground" data-testid="reward-home-role">{roleLabel(primary)} · {scopeOf(primary)}</p>}
  </header>
  <ErrorBanner message={sp.error}/>
  {/* 0015f666: the cycle timeline's activities and milestones this viewer's role owns, from 7 days before they start. */}
  {(home.reminders?.length??0)>0&&<section className="rounded-lg border border-border bg-card p-4" data-testid="reward-home-reminders" aria-labelledby="reward-home-reminders-title">
   <h2 id="reward-home-reminders-title" className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">{t('reminders.title')}</h2>
   <ul className="mt-2 divide-y divide-border text-sm">{home.reminders!.map(r=><li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
    <span className="font-medium">{r.name}<span className="ml-2 text-xs font-normal text-muted-foreground">{t(`reminders.kinds.${r.kind}`)} · {roleLabel(r.ownerRole as RewardRole)}</span></span>
    <span className={r.overdue?'font-semibold text-red-700 dark:text-red-400':'text-muted-foreground'}>
     {r.kind==='milestone'?longDate(r.start):t('reminders.range',{from:longDate(r.start),to:longDate(r.end)})}{r.overdue?` · ${t('reminders.overdue')}`:''}</span></li>)}</ul>
  </section>}
  {!payrollOnly&&home.roles.length>0&&<RewardHomeKindSwitch kind={kind} offcycleWaiting={home.offcycleWaiting.length>0}/>}
  {(home.cycle&&(home.years?.length??0)>0||home.businessUnits.length>1&&!flat)&&<div className="flex flex-wrap items-end gap-4">
   {home.cycle&&home.years&&home.years.length>0&&<RewardHomeYearPicker years={home.years} value={home.cycle.year} query={query}/>}
   {home.businessUnits.length>1&&!flat&&<RewardHomeBusinessUnitPicker units={home.businessUnits} value={home.businessUnit} query={query}/>}</div>}
  {!scopeIds.length?<p role="status" className="text-sm text-muted-foreground">{t('empty.noScope')}</p>
   :!home.cycle?<p role="status" className="text-sm text-muted-foreground">{t('empty.noCycle')}</p>
   :<>
    <div className="space-y-1 text-sm text-muted-foreground"><p data-testid="reward-home-showing">{showing}</p>
     <p>{t('yourRole',{roles:home.roles.map(roleLabel).join(', ')})}</p></div>
    {offcycle?<RewardHomeOffcycle value={offcycle} today={home.today} companies={pills} company={company} period={offcyclePeriod} waitingIds={home.offcycleWaiting.map(w=>w.id)} query={query}/>
     :<>
      <RewardHomeReadinessCard value={readiness}/>
      {unitLines.map(line=><section key={line.businessUnitId} className="rounded-lg border border-border bg-card p-4 text-sm" data-testid="reward-home-unit-line" aria-label={t('unitLine.label',{unit:unitLabel(line.businessUnitId)})}>
       <h2 className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">{t('unitLine.title',{unit:unitLabel(line.businessUnitId),count:line.companies})}</h2>
       <dl className="mt-2 grid gap-2 sm:grid-cols-2">{(['salary','bonus'] as const).flatMap(budget=>{const x=line[budget];return x?[<div key={budget}>
        <dt className="font-medium">{t(`unitLine.${budget}`)}</dt>
        <dd className={`tabular-nums ${x.balanceCents<0?'text-destructive':'text-muted-foreground'}`}>{t('unitLine.figures',{pool:money(x.poolCents),used:money(x.usedCents),balance:money(x.balanceCents)})}</dd></div>]:[];})}</dl>
      </section>)}
      <RewardHomeCompaniesCard home={home} flat={flat} sort={rewardHomeSort(sp.sort)} dir={sp.dir==='desc'?'desc':'asc'}
       query={Object.fromEntries(['bu','year','sort','dir'].flatMap(key=>{const v=one(sp[key as keyof Search]);return v?[[key,v]]:[];}))}/>
     </>}
   </>}
 </div>;
}
