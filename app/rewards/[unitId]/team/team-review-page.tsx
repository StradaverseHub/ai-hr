import Link from 'next/link';
import {BookOpen,History,Settings,Sparkles,Upload} from 'lucide-react';
import {getTranslations} from 'next-intl/server';
import type {SessionContext} from '@/db/client';
import {ErrorBanner,Field,inputCls} from '@/components/ui';
import {ScopedCommandIndex} from '@/components/scoped-command-index';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {defaultPolicy,meritMatrixRows,performances,REWARD_NOTE_MAX,rewardGradeLabelShown,rewardLumpPlanOn,talents,type RewardRole} from '@/packs/rewards/model';
import {rewardHomeDue,rewardHomeStage,REWARD_HOME_STAGE_TONE} from '@/packs/rewards/home-model';
import {previewRewardDataCorrection,rewardPayrollChoices,rewardPersonHistory,RewardError,type RewardDataCorrectionPreview} from '@/packs/rewards/service';
import {rewardReviewSyncLine} from '@/packs/rewards/data-sync-model';
import {RewardSubmit} from '../../submit-button';
import {RewardPostPanel} from '../../post-panel';
import {offcycleAction,postAction} from '../../actions';
import {rewardTeamPeople,rewardTeamTabs,REWARD_TEAM_ACTION,rewardReturnTargets} from '@/packs/rewards/team-review';
import {rewardVisibleCompanies} from '@/packs/rewards/access-policy';
import {getScopeIds} from '@/lib/scope';
import {DuePill,HomePill} from '../../home/pills';
import {changedRewardMatrixCells} from '../desk/reference-matrix';
import {ReviewDeskProvider} from '../desk/review-desk';
import {SaveStatus,StaleBanner} from '../desk/header-actions';
import {PersonDrawer} from '../desk/person-drawer';
import {OpenDetailsOnHash} from '../desk/person-note';
import {deskRow,deskSummary,deskTotals,filterDeskRows,parseDeskFilters,DESK_FILTER_KEYS,type RewardView} from '../desk/desk-model';
import {OverrideReason,TeamDecisionActions} from './decision-actions';
import {applyTeamDataCorrectionAction,dataRefreshStatusAction,lumpPlanAction,requestDataRefreshAction} from './team-actions';
import {TeamSyncLine} from './sync-line';
import {TeamLeftList,TeamCorrectionPanel} from './sync-panels';
import {TeamFlagsButton,TeamFlagsPanel} from './flags-panel';
import {TeamFilterSelects} from './filters';
import {SummaryTiles} from '../desk/summary-tiles';
import {BudgetTransfers} from './budget-transfers';
import {rewardTransferLine,type RewardUnitTransfers} from '@/packs/rewards/budget-sharing-model';
import {DataUpdateBanner} from './data-update-banner';
import {TeamPeopleTable,type TeamSortKey} from './people-table';
import {TeamPersonCard} from './person-card';
import {BonusDetail,SalaryDetail} from './sections';
import {BonusPoolTable,BonusTypeTable,TileLumpSum,type PoolPat} from './detail-tables';
import {RewardCancelReview} from '@/app/admin/rewards/review-actions';

/** 37f82412 kept: large reviews show 50 people per page; filters and search look across the whole review. */
const PAGE_SIZE=50;
export type TeamSearch={q?:string;error?:string;toast?:string;check?:string;flag?:string;person?:string;page?:string;f?:string;talent?:string;perf?:string;jg?:string;plan?:string;dept?:string;loc?:string;cc?:string;sort?:string;dir?:string;decide?:string;open?:string;refresh?:string};
const SORTS:readonly TeamSortKey[]=['name','grade','basic','merit','total','newBasic','bonus'];

/**
 * Board 251eb59b: figures first, full width — header (company · BU · cycle · stage · due, the main action, Flags (n) and
 * small Activity / Rules / set-up links), the budget tiles, then the People table; Flags open as a side drawer. Rev 2:
 * Salary increase detail and Bonus detail sit inside their tiles (closed by default), a "Bonus budget" frame holds the
 * Bonus and Lump sum tiles, and Lump sum has its own People column.
 * Board 6cf6ad1c — the Team Review company form, as v42 (Company CEO 04–09, BU CEO 03–06, Group Rewards 16 and 19, CTRO 03–05,
 * Executive Chairman 03–04, PBP 03, Payroll 03). Header with the stage, due date and role actions; company tabs; Section 1
 * Salary increase; Section 2 Bonus; Section 3 People; the Flags panel; the person card. Every figure comes from the review
 * projection (getRewardUnit) and the engine; the People facts and tabs are one set-based read each.
 */
export async function TeamReviewPage({v,sp,s,scopeIds,setupHref=null}:{v:RewardView;sp:TeamSearch;s:SessionContext;scopeIds:string[];setupHref?:string|null}){
 const {unit}=v,unitId=unit.id;
 const t=await getTranslations('rewardTeamReview'),r=await getTranslations('rewards'),h=await getTranslations('rewardHome');
 const people=await rewardTeamPeople(s,unitId);
 // Tabs use the Home's scope (whole-group roles: every company; others: the companies chosen in the scope picker).
 const visible=await rewardVisibleCompanies(s),allowed=visible.map(c=>c.id);
 const tabScope=visible.some(c=>c.wholeGroup)?allowed:(await getScopeIds(allowed)).filter(id=>allowed.includes(id));void scopeIds;
 const tabs=await rewardTeamTabs(s,tabScope,{id:unitId,businessUnitId:unit.businessUnitId,year:unit.policy.year});
 const roles=v.roles as RewardRole[];
 // Role actions (v42): the seat at the current step acts; PBP and Payroll view only.
 const decide=v.capabilities?.reviewDecide!==false&&!v.uploaded;
 const seat:RewardRole|null=unit.status==='draft'?'bu':(['bg','gr','ctro','ec'] as const).find(stage=>stage===unit.status)??null;
 const forwardAllowed=decide&&!!seat&&roles.includes(seat)&&(unit.status!=='draft'||v.canEdit);
 const forward=forwardAllowed&&seat?{action:unit.status==='draft'?'submit' as const:'approve' as const,label:REWARD_TEAM_ACTION[seat]!}:null;
 const returnTargets=decide?rewardReturnTargets(unit.status,roles):[];
 // People: filters and search run over every visible person; the table shows one page of the result.
 const filters=parseDeskFilters(sp);
 const flagCode=sp.check??sp.flag;
 const flagged=flagCode?new Set(v.flags.filter(f=>f.code===flagCode&&(!sp.check||f.severity==='exception')).map(f=>f.entryId)):null;
 // fc1ce5ce: people who left the review (left, moved to another company or their record was deleted) move to the
 // "Left the review" list below the table; the table, its chips and filters cover the people still on it.
 const base=v.rows.filter(row=>!row.source.leftOn),leftRows=v.rows.filter(row=>!!row.source.leftOn);
 let filtered=filterDeskRows(base,v.flags,filters,people).filter(row=>!flagged||flagged.has(row.id));
 // 251eb59b rev 2: Lump sum has its own column while a plan pays one and someone in the review qualifies (or holds an amount).
 const lumpColumn=(rewardLumpPlanOn(unit.policy,'standard')||rewardLumpPlanOn(unit.policy,'h'))&&base.some(row=>row.lumpEligible||row.lumpCents>0);
 const sort=SORTS.includes(sp.sort as TeamSortKey)?{key:sp.sort as TeamSortKey,dir:sp.dir==='desc'?-1 as const:1 as const}:null;
 if(sort){
  const value=(row:typeof base[number]):number|string=>sort.key==='name'?row.source.name.toLowerCase():sort.key==='grade'?(Number(row.source.grade)||0):sort.key==='basic'?row.source.basicCents
   :sort.key==='merit'?row.meritBp:sort.key==='total'?row.meritBp+row.promotionBp+row.specialBp:sort.key==='newBasic'?row.newBasicCents:lumpColumn?row.bonusCents:row.bonusCents+row.lumpCents;
  filtered=[...filtered].sort((a,b)=>{const x=value(a),y=value(b);return (x<y?-1:x>y?1:0)*sort.dir||a.source.name.localeCompare(b.source.name)||a.id.localeCompare(b.id);});
 }
 const rows=filtered.map(row=>deskRow(v,row,v.flags));
 const pageCount=Math.max(1,Math.ceil(rows.length/PAGE_SIZE));
 const page=Math.min(Math.max(0,Math.trunc(Number(sp.page)||0)),pageCount-1);
 const pageRows=rows.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE);
 const keep=Object.fromEntries([...DESK_FILTER_KEYS.filter(k=>filters[k]).map(k=>[k,String(filters[k])]),...(sp.check?[['check',sp.check]]:[]),...(sp.flag?[['flag',sp.flag]]:[]),
  ...(sort?[['sort',sort.key],['dir',sort.dir<0?'desc':'asc']]:[])]) as Record<string,string>;
 const href=(over:Record<string,string|null>,target=unitId)=>{const q=new URLSearchParams(keep);if(page&&target===unitId)q.set('page',String(page));for(const [k,value] of Object.entries(over)){if(value==null)q.delete(k);else q.set(k,value);}const text=q.toString();return `/rewards/${encodeURIComponent(target)}${text?`?${text}`:''}`;};
 const personHref=(id:string)=>href({person:id});
 const openIndex=sp.person?filtered.findIndex(row=>row.id===sp.person):-1,open=openIndex>=0?filtered[openIndex]:null;
 const history=open?await rewardPersonHistory(s,unitId,open.id):[];
 const deskRows=open&&!pageRows.some(row=>row.id===open.id)?[...pageRows,deskRow(v,open,v.flags)]:pageRows;
 const personLinks=Object.fromEntries(v.flags.filter(f=>f.entryId).map(f=>[f.entryId!,filtered.some(row=>row.id===f.entryId)?personHref(f.entryId!):`/rewards/${encodeURIComponent(unitId)}?person=${encodeURIComponent(f.entryId!)}`]));
 const sortHrefs=Object.fromEntries(SORTS.map(key=>[key,href({sort:key,dir:sort?.key===key&&sort.dir>0?'desc':'asc',page:null,person:null})])) as Record<TeamSortKey,string>;
 // Chips and filter choices count the whole visible review (as v42), before the chip itself applies.
 const chipBase=filterDeskRows(base,v.flags,{...filters,f:undefined,plan:undefined},people);
 const flaggedIds=new Set(v.flags.map(f=>f.entryId).filter(Boolean));
 const chips:[string,Record<string,string|null>,boolean,number][]=[
  ['all',{f:null,plan:null,check:null,flag:null},!filters.f&&!filters.plan&&!flagCode,chipBase.length],
  ['flagged',{f:filters.f==='flags'?null:'flags',plan:null},filters.f==='flags',chipBase.filter(row=>flaggedIds.has(row.id)).length],
  ['promotions',{f:filters.f==='promotion'?null:'promotion',plan:null},filters.f==='promotion',chipBase.filter(row=>!!row.recommendation.promotionGrade).length],
  ['jgh',{plan:filters.plan==='h'?null:'h',f:null},filters.plan==='h',chipBase.filter(row=>row.plan==='h').length],
  ['lump',{f:filters.f==='lump'?null:'lump',plan:null},filters.f==='lump',chipBase.filter(row=>row.lumpEligible).length],
 ];
 // 045cfc16: grades as System Labels › Job Grade names them ("JG 14 · Senior Executive"); an invalid one says so.
 const gradeNames=new Map(v.rows.map(row=>[row.source.grade,{label:row.gradeLabel??null,invalid:!!row.gradeInvalid}]));
 const gradeText=(grade:string)=>{const g=gradeNames.get(grade),label=rewardGradeLabelShown(grade,g?.label);return g?.invalid?`${t('people.jg',{grade})} · ${t('people.invalidGrade')}`:label?t('people.jgLabel',{grade,label}):t('people.jg',{grade});};
 const options=(pick:(row:typeof base[number])=>string|null|undefined,order?:readonly string[])=>{const set=[...new Set(base.map(pick).filter((x):x is string=>!!x))];return order?order.filter(x=>set.includes(x)):set.sort((a,b)=>a.localeCompare(b));};
 const selects:[keyof typeof filters,string,string[]][]=[
  ['talent',t('filters.talent'),options(row=>row.facts.talent,talents)],['perf',t('filters.performance'),options(row=>row.facts.performance,[...performances].reverse())],
  ['dept',t('filters.department'),options(row=>people[row.id]?.department)],['jg',t('filters.grade'),options(row=>row.source.grade).sort((a,b)=>(Number(a)||99)-(Number(b)||99)||a.localeCompare(b))],
  ['loc',t('filters.location'),options(row=>people[row.id]?.location)],['cc',t('filters.costCentre'),options(row=>people[row.id]?.costCentre)],
 ];
 // 189d139a: budget sharing within a Business Unit. Each box's line comes from the engine's budgets (own pool before
 // approved transfers) and the transfers; the server owner works out the surplus again for every command.
 const sharing=(v as {budgetTransfers?:RewardUnitTransfers|null}).budgetTransfers??null;
 const sharingBox=(budget:'salary'|'bonus')=>{
  if(!sharing||!sharing.sharing.included)return null;
  const covered=sharing.sharing[budget],mine=sharing.transfers.filter(x=>x.budget===budget);
  if(!covered&&!mine.length)return null;
  const total=(xs:readonly number[])=>xs.reduce((n,x)=>n+x,0);
  const lines=(['standard','h'] as const).map(plan=>{const b=v.budgets[plan] as typeof v.budgets[typeof plan]&{ownPools?:number[];ownBonusPoolCents?:number};
   const own=budget==='salary'?total(b.ownPools??b.pools):b.ownBonusPoolCents??b.bonusPoolCents,used=budget==='salary'?total(b.used):b.bonusUsedCents;
   return {plan,...rewardTransferLine(own,used,mine,budget,plan)};});
  const canRaise=sharing.seat.raise&&sharing.sharing.active&&covered&&!v.uploaded&&['draft','bg'].includes(unit.status);
  return <BudgetTransfers unitId={unitId} unitStatus={unit.status} budget={budget} lines={lines} seat={sharing.seat} canRaise={canRaise}
   units={sharing.units.map(u=>({unitId:u.unitId,company:u.company,status:u.status,included:u.included,uploaded:u.uploaded}))}
   transfers={mine.map(x=>({id:x.id,direction:x.direction,plan:x.plan,pool:x.pool,amountCents:x.amountCents,status:x.status,revision:x.revision,
    otherCompany:x.otherCompany,otherStatus:x.otherStatus,raisedAt:x.raisedAt,reason:x.reason,decisionReason:x.decisionReason}))}/>;
 };
 const today=todayInKualaLumpur();
 const stage=rewardHomeStage(unit.status,!!v.returned,true);
 const due=v.due&&unit.status!=='approved'&&unit.status!=='posted'?rewardHomeDue(v.due,today):null;
 // fc1ce5ce: the sync line (in the review read) and, when asked for, the correction preview (Group Rewards, CTRO, HR Admin).
 const syncLine=rewardReviewSyncLine(v.sync??null);
 const correction:{preview:RewardDataCorrectionPreview|null;error:string|null}|null=sp.refresh==='correct'&&syncLine?.refresh==='correct'
  ?await previewRewardDataCorrection(s,unitId).then(preview=>({preview,error:null}),(error:unknown)=>{if(!(error instanceof RewardError))console.error('Team Review correction preview failed',error);
   return {preview:null,error:error instanceof RewardError?error.message:t('errors.invalid')};}):null;
 // The two server panels are rendered here (awaited), so the page's tree holds plain elements.
 const correctionPanel=correction?await TeamCorrectionPanel({correction,unitId,cancelHref:href({refresh:null}),action:applyTeamDataCorrectionAction}):null;
 const leftList=leftRows.length>0?await TeamLeftList({rows:leftRows.map(row=>({id:row.id,name:row.source.name,employeeCode:row.source.employeeCode,leftOn:row.source.leftOn!,reason:row.source.leftReason??'moved'}))}):null;
 const caseLinesHidden=!roles.some(role=>role==='gr'||role==='pbp'||role==='ctro'||role==='ec');
 const editable=unit.status==='draft'&&v.canEdit;
 // a96e7457: the company lump sum is changed from the Lump sum tile, by the people the lump-sum owner lets change it.
 const lumpEditable=editable&&!v.uploaded;
 // a96e7457: "How the pool is built" for Group Rewards, the CTRO and EC (the projection's full view of this review);
 // the PAT inputs only where the projection gives them (it withholds PAT from everyone but Group Rewards).
 const poolVisible=v.fullView&&roles.some(role=>role==='gr'||role==='ctro'||role==='ec');
 const pat:PoolPat=poolVisible&&roles.includes('gr')&&v.suggestion?{targetCents:unit.policy.patTarget,actualCents:unit.policy.patActual,achievementBp:v.suggestion.achievementBp,poolMultiplierBp:v.suggestion.poolMultiplierBp}:null;
 const fields=<><input type="hidden" name="unitId" value={unitId}/><input type="hidden" name="revision" value={unit.revision}/></>;
 const policy=unit.policy,defaults=defaultPolicy(policy.year);
 const scope=r('unitBonus.appliesOnlyTo',{company:v.companyName,unit:v.name});
 const viewOnly=!rows.some(row=>row.editable.increase||row.editable.bonus||row.editable.lump)&&!forward&&!returnTargets.length;
 const anyFilter=!!(filters.talent||filters.perf||filters.jg||filters.dept||filters.loc||filters.cc);
 // 251eb59b: the former bottom links (Activity, Rules, Open set-up, the uploaded review or the advisor) as header icons,
 // each for exactly the people who saw the link before.
 const iconLinks:{href:string;label:string;icon:typeof History}[]=[
  ...(roles.some(role=>role==='gr'||role==='ctro'||role==='ec'||role==='pbp'||role==='payroll')?[{href:`/rewards/activity?${new URLSearchParams({company:unit.companyId}).toString()}`,label:t('activityLink'),icon:History}]:[]),
  ...(v.fullView?[{href:`/rewards/rules?unit=${unitId}`,label:r('rules'),icon:BookOpen}]:[]),
  ...(setupHref?[{href:setupHref,label:r('desk.openSetup'),icon:Settings}]:[]),
  ...(v.uploaded?[{href:`/rewards/${unitId}/uploaded`,label:(await getTranslations('rewardUploaded'))('open'),icon:Upload}]
   :v.fullView&&v.libraryBound?[{href:`/rewards/${unitId}/advisor`,label:(await getTranslations('rewardAdvisor'))('title'),icon:Sparkles}]:[]),
 ];
 const matrix=<div className="space-y-2"><p className="text-sm text-muted-foreground">{r('matrixHelp')} <span className="ml-1 rounded-full bg-muted px-2 py-0.5 text-xs">{r('desk.cellsAdjusted',{count:changedRewardMatrixCells(policy.meritMatrix,defaults.meritMatrix)})}</span>{v.meritBinding&&<span data-merit-binding className="ml-2 text-xs">{r('meritFromMatrices.version',{year:v.meritBinding.year,revision:v.meritBinding.revision})}</span>}</p>
  <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th scope="col" className="px-3 py-2 text-left text-xs font-semibold text-muted-foreground">{r('talent')}</th>{(['below','within','above'] as const).map(k=><th key={k} scope="col" className="px-3 py-2 text-center text-xs font-semibold text-muted-foreground">{r(k)}</th>)}</tr></thead>
   <tbody className="divide-y divide-border">{meritMatrixRows(policy.meritMatrix).map(([talent,values])=><tr key={talent}><th scope="row" className="px-3 py-2 text-left">{talent}</th>{values.map((n,i)=><td key={i} className="px-3 py-2 text-center tabular-nums">{n/100}%</td>)}</tr>)}</tbody></table></div></div>;
 return <ReviewDeskProvider key={`${unit.revision}:${page}:${JSON.stringify(keep)}`} unitId={unitId} revision={unit.revision} summary={deskSummary(v)} totals={deskTotals(rows)} flags={v.flags} rows={deskRows} filters={keep} override={!!v.overrideStep}>
 <div className="w-full space-y-4" data-team-review>
  <ScopedCommandIndex entries={v.rows.map(row=>({href:`/rewards/${unitId}?person=${row.id}`,label:row.source.name,context:row.source.employeeCode??''}))}/>
  <OpenDetailsOnHash/>
  <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
   <div className="min-w-0 space-y-1">
    <h1 className="text-2xl font-semibold leading-tight">{t('title')}</h1>
    <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><span>{v.companyName} · {v.name} · {v.cycle?.name??String(policy.year)}</span><span data-reward-year={policy.year}>{t('rewardYear',{year:policy.year})}</span>{stage&&<HomePill tone={REWARD_HOME_STAGE_TONE[stage]}>{h(`stage.${stage}`)}</HomePill>}{due&&<DuePill due={due}/>}<SaveStatus/></p>
   </div>
   <div className="flex flex-wrap items-start justify-end gap-2">
    {/* 251eb59b: the former bottom links, as small icons; each only for people who could open that page before. */}
    {iconLinks.length>0&&<nav aria-label={r('sections')} className="flex items-center gap-1">{iconLinks.map(({href:to,label,icon:Icon})=><Link key={to} href={to} aria-label={label} title={label} className="inline-flex size-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-accent hover:text-foreground"><Icon aria-hidden className="size-4"/></Link>)}</nav>}
    <TeamFlagsButton caseLinesHidden={caseLinesHidden}/>
    <TeamDecisionActions forward={forward} returnTargets={returnTargets} open={sp.decide==='return'?'return':sp.decide==='approve'||sp.decide==='submit'?'forward':null}/>
    {/* 6ea6a6fc: Cancel review, for Group Rewards, CTRO and HR Admin before Approved (cancelRewardReview decides). */}
    {v.canCancel&&<RewardCancelReview unitId={unitId} revision={unit.revision} subtitle={`${v.cycle?.name??String(policy.year)} · ${v.companyName} / ${v.name}`} from="review" variant="outline"/>}
   </div>
  </header>
  {tabs.length>1&&<nav aria-label={t('tabs.label')} className="flex flex-wrap gap-2">{tabs.map(tab=>{const active=tab.id===unitId;
   return <Link key={tab.id} href={href({person:null,page:null},tab.id)} aria-current={active?'page':undefined} className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm ${active?'border-primary bg-primary/5 font-semibold text-primary':'border-border hover:bg-accent'}`}>
    {tab.company}{tab.headcount!=null&&<span className="text-xs font-normal text-muted-foreground">{t('tabs.people',{count:tab.headcount})}</span>}
    {active&&v.flags.some(f=>f.severity==='block')?<span aria-label={t('tabs.blocked')} className="inline-block size-1.5 rounded-full bg-destructive"/>:tab.waiting&&!active?<span aria-label={t('tabs.waiting')} className="inline-block size-1.5 rounded-full bg-primary"/>:null}</Link>;})}</nav>}
  <ErrorBanner message={sp.error}/>
  <StaleBanner/>
  {/* 182c7136: the 31 Dec data update banner, with its before/after panel; the approver at this step accepts it here. */}
  {v.dataUpdate&&<DataUpdateBanner update={v.dataUpdate} unitId={unitId} revision={unit.revision}
   canAccept={decide&&!!seat&&seat!=='bu'&&roles.includes(seat)&&['bg','gr','ctro','ec'].includes(unit.status)}/>}
  {(v.bgHiddenCount??0)>0&&<p role="note" className="rounded-md bg-muted/60 px-3 py-2 text-sm">{t('notes.buDirectReports',{count:v.bgHiddenCount})}</p>}
  {v.returned&&<p role="note" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">{t('notes.returned',{reason:v.returned.reason})}</p>}
  <OverrideReason/>
  {viewOnly&&<p role="note" className="rounded-md bg-muted/60 px-3 py-2 text-sm text-muted-foreground">{roles.every(role=>role==='pbp'||role==='payroll')?t('notes.viewOnlyRole'):unit.status==='approved'||unit.status==='posted'?t('notes.locked'):t('notes.viewOnlyStep',{stage:stage?h(`stage.${stage}`):r(`stages.${unit.status}`)})}</p>}
  {/* 251eb59b rev 2: Salary increase detail and Bonus detail live inside their budget tiles (closed by default). */}
  <SummaryTiles lumpEditor={lumpEditable?<TileLumpSum value={{unitId,companyName:v.companyName,scope,editable:lumpEditable,suggestedLumpCents:v.suggestedLumpCents,lumpUnitCents:policy.lumpUnitCents,reason:policy.lumpReason??null,decision:v.lumpDecision}}/>:null}
   open={sp.open?sp.open.split(','):[]} switchLumpPlan={lumpPlanAction}
   salarySharing={sharingBox('salary')} bonusSharing={sharingBox('bonus')}
   salaryDetail={<SalaryDetail matrix={matrix}/>}
   bonusDetail={<BonusDetail>
     <BonusTypeTable/>
     {policy.bonusStructure==='branch'&&<section className="space-y-2 overflow-x-auto"><h4 className="text-sm font-semibold">{t('bonus.branch')}</h4>
      <table className="w-full text-sm"><caption className="pb-2 text-left text-xs text-muted-foreground">{r('branchGrid.factors')}</caption><thead><tr><th scope="col" className="px-2 py-1 text-left text-xs">{r('branchGrid.segment')}</th>{performances.map(k=><th key={k} scope="col" className="px-2 py-1 text-center text-xs">{k}</th>)}</tr></thead>
       <tbody className="divide-y divide-border">{Object.entries(policy.branchFactors).map(([segment,values])=><tr key={segment}><th scope="row" className="px-2 py-1 text-left">{segment}</th>{values.map((n,i)=><td key={i} className="px-2 py-1 text-center tabular-nums">{(n/10000).toFixed(2)}</td>)}</tr>)}</tbody></table>
      <table className="w-full text-sm"><caption className="pb-2 text-left text-xs text-muted-foreground">{r('branchGrid.ratings')}</caption><tbody className="divide-y divide-border">{Object.entries(policy.branchRatings).map(([branch,rating])=><tr key={branch}><th scope="row" className="px-2 py-1 text-left">{branch}</th><td className="px-2 py-1">{rating}</td></tr>)}</tbody></table>
     </section>}
     {poolVisible&&<BonusPoolTable pat={pat} targetMonthsBp={policy.targetMonthsBp}/>}
     {policy.exemptReason&&<p className="text-sm">{r('exemptionReason')}: {policy.exemptReason}</p>}
    </BonusDetail>}/>
  <div className="min-w-0 space-y-4">
    <section id="people" className="scroll-mt-6 space-y-3">
     <h2 className="text-lg font-semibold">{t('people.title')}</h2>
     <div className="flex flex-wrap items-center gap-3">
      <form className="min-w-56 flex-1">{Object.entries(keep).filter(([k])=>k!=='q').map(([k,value])=><input key={k} type="hidden" name={k} value={value}/>)}
       <input name="q" type="search" defaultValue={filters.q} aria-label={t('people.search',{company:v.companyName})} placeholder={t('people.search',{company:v.companyName})} className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"/></form>
      <nav aria-label={t('filters.label')} className="flex flex-wrap gap-1.5">{chips.filter(([key,,active,count])=>key==='all'||count>0||active).map(([key,over,active,count])=>
       <Link key={key} scroll={false} href={href({...over,page:null,person:null})} aria-current={active?'true':undefined} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] ${active?'border-primary bg-primary/5 font-semibold text-primary':'border-border hover:bg-accent'}`}>{t(`chips.${key}`)}<span className="text-xs text-muted-foreground">{count}</span></Link>)}</nav>
     </div>
     <div className="flex flex-wrap items-end gap-2">
      <TeamFilterSelects path={`/rewards/${encodeURIComponent(unitId)}`} keep={keep} allLabel={t('filters.all')}
       selects={selects.map(([key,label,values])=>({key,label,value:String(filters[key]??''),options:values.map(x=>({value:x,text:key==='jg'?gradeText(x):x}))}))}/>
      {anyFilter&&<Link href={href({talent:null,perf:null,jg:null,dept:null,loc:null,cc:null,page:null,person:null})} className="text-sm text-primary hover:underline">{t('filters.clear')}</Link>}
      <span className="ml-auto text-xs text-muted-foreground">{t('filters.showing',{shown:rows.length,total:base.length})}</span>
      <TeamSyncLine unitId={unitId} line={syncLine} correctHref={href({refresh:'correct',page:null,person:null})} request={requestDataRefreshAction} status={dataRefreshStatusAction}/>
     </div>
     {correctionPanel}
     {/* 045cfc16 rev 2: without any salary range no New grade can be picked; say where ranges are set up (to the
         reviewer who could pick one: a view-only viewer has no New grade to choose). */}
     {v.canEdit&&Object.keys(policy.ranges??{}).length===0&&<p role="note" data-no-ranges className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">{t('people.noRanges')}</p>}
     {flagCode&&<p className="text-sm">{r('desk.filters.flagCode',{code:flagCode})} <Link href={href({check:null,flag:null,page:null})} className="text-primary hover:underline">{r('showAllChecks')}</Link></p>}
     <TeamPeopleTable order={pageRows.map(row=>row.id)} personHrefs={Object.fromEntries(pageRows.map(row=>[row.id,personHref(row.id)]))} facts={people} year={policy.year} sortHrefs={sortHrefs} sort={sort} emptyText={r('noPeople')} lumpColumn={lumpColumn}/>
     {pageCount>1&&<nav aria-label={t('people.pages')} className="flex flex-wrap items-center gap-3 text-sm">
      {page>0?<Link href={href({page:page-1?String(page-1):null,person:null})} className="text-primary hover:underline">← {t('people.previous')}</Link>:<span className="text-muted-foreground">← {t('people.previous')}</span>}
      <span className="tabular-nums">{t('people.pageOf',{page:page+1,pages:pageCount,total:rows.length})}</span>
      {page<pageCount-1?<Link href={href({page:String(page+1),person:null})} className="text-primary hover:underline">{t('people.next')} →</Link>:<span className="text-muted-foreground">{t('people.next')} →</span>}
     </nav>}
     {leftList}
    </section>
    {/* Payroll loads the approved pack (H1: Post appears only when postRewardUnit's own predicate says it would succeed). */}
    {unit.status==='approved'&&<RewardPostPanel posting={v.posting} batches={await rewardPayrollChoices(s,unitId)} fields={fields} action={postAction}/>}
    {unit.status==='posted'&&roles.some(role=>['bu','bg','gr'].includes(role))&&<section id="start-offcycle" className="max-w-3xl scroll-mt-6 space-y-4 rounded-lg border border-border p-4"><h2 className="font-semibold">{r('startOffcycle')}</h2>
     <form action={offcycleAction} className="space-y-4">{fields}<div className="grid gap-4 sm:grid-cols-2"><Field label={r('type')}><select name="kind" defaultValue="adhoc" className={inputCls}><option value="adhoc">{r('kinds.adhoc')}</option><option value="midyear">{r('kinds.midyear')}</option></select></Field><Field label={r('effectiveFrom')}><input type="date" name="effectiveFrom" required className={inputCls}/></Field></div>
      <fieldset className="max-h-72 space-y-2 overflow-y-auto rounded-md border border-border p-3"><legend>{r('people')}</legend>{v.rows.map(e=><label key={e.id} className="flex gap-2 text-sm"><input type="checkbox" name="entryIds" value={e.id}/>{e.source.employeeCode} · {e.source.name}</label>)}</fieldset>
      <Field label={r('budgetException')}><textarea name="exceptionReason" rows={3} maxLength={4000} className={`${inputCls} h-auto py-2`}/></Field><RewardSubmit type="submit">{r('startOffcycle')}</RewardSubmit></form></section>}
  </div>
  <TeamFlagsPanel personLinks={personLinks} caseLinesHidden={caseLinesHidden}/>
  {open&&<PersonDrawer title={open.source.name} description={`${open.source.employeeCode} · ${gradeText(open.source.grade)} · ${r(open.plan==='ec'?'ecPlan':open.plan)}`} prevId={filtered[openIndex-1]?.id??null} nextId={filtered[openIndex+1]?.id??null} position={{index:openIndex+1,total:filtered.length}} editHref={v.fullView?`/rewards/${unitId}/people/${open.id}`:undefined}>
   <TeamPersonCard key={open.id} entryId={open.id} year={policy.year} snapshot={unit.snapshotDate} effectiveFrom={policy.effectiveFrom} history={history} noteMax={REWARD_NOTE_MAX} facts={people[open.id]??null} companyName={v.companyName} businessUnit={v.name} caseReadOnly={caseLinesHidden}
    dataChange={v.dataUpdate?.people.find(person=>person.entryId===open.id)??null} canCheckDataChange={unit.status==='draft'&&v.canEdit||unit.status==='bg'&&roles.includes('bg')}/>
  </PersonDrawer>}
 </div>
 </ReviewDeskProvider>;
}
