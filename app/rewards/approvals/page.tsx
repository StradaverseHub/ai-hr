import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {scopedSession,getScopeIds} from '@/lib/scope';
import {requireModule} from '@/lib/authz';
import {ErrorBanner} from '@/components/ui';
import {formatMoney} from '@/lib/money';
import {dateTimeFormatter} from '@/lib/date-time-formatter';
import {rewardNavigation,rewardVisibleCompanies} from '@/packs/rewards/access-policy';
import {rewardApprovalsOther,rewardApprovalsV42,rewardReviewArchive,REWARD_TEAM_ACTION,rewardReturnTargets,type RewardApprovalsOtherRow,type RewardApprovalsRow} from '@/packs/rewards/team-review';
import {rewardHomeDue,REWARD_HOME_STAGE_TONE,type RewardHomeTone} from '@/packs/rewards/home-model';
import type {RewardRole} from '@/packs/rewards/model';
import {rewardPromotionNominations} from '@/packs/rewards/service';
import {RewardCancelReview,RewardRestoreReview,RewardReviewActions} from '@/app/admin/rewards/review-actions';
import {rewardDataAsAt} from '@/packs/rewards/data-sync-model';
import {DuePill,HomePill} from '../home/pills';

/** List view (board ab2ec873, what All reviews offered): cycle, others ("Show finished, cancelled and unreleased
 *  reviews"), after (the next page of those), and the filters old All reviews links carry (stage, waiting, plan). The
 *  Promotions view: company, year, page. deleted / cancelled / deletionError come back from the row actions. */
type Search={view?:string;bu?:string;co?:string;sort?:string;dir?:string;error?:string;toast?:string;cycle?:string;others?:string;after?:string;stage?:string;waiting?:string;plan?:string;
 company?:string;year?:string;page?:string;deleted?:string;cancelled?:string;restored?:string;deletionError?:string};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id=(value:unknown)=>typeof value==='string'&&UUID.test(value)?value:null;
const LIST_STAGES=['draft','returned','bg','gr','ctro','ec','approved','posted','rejected','withdrawn'] as const;
type ListStage=typeof LIST_STAGES[number];
const OFF_ROUTE:readonly ListStage[]=['posted','rejected','withdrawn'];
const STATUS_TONE:Record<ListStage,RewardHomeTone>={...REWARD_HOME_STAGE_TONE,rejected:'block',withdrawn:'mute'};
const STEPS=[['draft','bu'],['bg','bg'],['gr','gr'],['ctro','ctro'],['ec','ec'],['approved','payroll']] as const;
const ORDER=['draft','returned','bg','gr','ctro','ec','approved'];
const STEP_NUMBER:Record<string,number>={draft:1,returned:1,bg:2,gr:3,ctro:4,ec:5,approved:6};
/** v42: every column of the Approvals table sorts (sort=<column>&dir=asc|desc); without a choice, business unit, route
 *  order, then company. Figures absent ("—": before release or on an unchecked upload) and missing dates sort last. */
const SORTS=['company','year','dataAsAt','stage','due','people','salary','bonus','exceptions','blocking'] as const;
type SortKey=typeof SORTS[number];
const SORT_VALUE:Record<SortKey,(row:RewardApprovalsRow)=>string|number|null>={
 company:row=>row.company,year:()=>0,dataAsAt:row=>row.dataDate??null,stage:row=>ORDER.indexOf(row.stage),due:row=>row.stage==='approved'?row.payrollDue:row.due,people:row=>row.headcount,
 salary:row=>row.figures?.increaseCents??null,bonus:row=>row.figures?.bonusCents??null,exceptions:row=>row.figures?.exceptions??null,blocking:row=>row.figures?.blocking??null};
const defaultOrder=(a:RewardApprovalsRow,b:RewardApprovalsRow)=>a.businessUnit.localeCompare(b.businessUnit)||ORDER.indexOf(a.stage)-ORDER.indexOf(b.stage)||a.company.localeCompare(b.company)||a.id.localeCompare(b.id);
function sortRows(rows:RewardApprovalsRow[],sort:SortKey|null,dir:'asc'|'desc'){
 if(!sort)return [...rows].sort(defaultOrder);
 const sign=dir==='desc'?-1:1,value=SORT_VALUE[sort];
 return [...rows].sort((a,b)=>{const x=value(a),y=value(b);
  if(x==null||y==null)return x==null&&y==null?defaultOrder(a,b):x==null?1:-1;
  return (typeof x==='string'?x.localeCompare(String(y)):x-(y as number))*sign||defaultOrder(a,b);});
}

/**
 * Board efe64e48 — Reward Desk › Approvals, as v42's Approvals view: Waiting on you, then Elsewhere on the route, as a Matrix
 * (one column per step of the year-end route) or a List. Stage, due dates, headcount and whose step it is come from the Home
 * read (set-based); salary increase, bonus, exceptions and blocking flags are the engine's figures for every listed review,
 * read set-based by option C (packs/rewards/team-review.ts, service.ts reviewListSummariesTx). Every column sorts.
 * Decisions open the company form, where the role's action and its rules live; Approve is disabled while a row blocks.
 */
export default async function RewardApprovalsPage({searchParams}:{searchParams:Promise<Search>}){
 await requireModule('rewards');
 const {s}=await scopedSession(),sp=await searchParams;
 const companies=await rewardVisibleCompanies(s),allowedIds=companies.map(c=>c.id),scopeIds=companies.some(c=>c.wholeGroup)?allowedIds:await getScopeIds(allowedIds);
 // Board ab2ec873: Promotion nominations is a view of Approvals for whoever could open that page (Group Rewards by default).
 if(sp.view==='promotions')return <RewardApprovalsPromotions scopeIds={scopeIds} sp={sp} navigation={()=>rewardNavigation(s)} session={s}/>;
 // Board 6ea6a6fc: cancelled reviews leave the route and the List; they are listed in Archived reviews (old stage links too).
 if(sp.view==='archived'||(sp.view==='list'&&sp.stage==='withdrawn'))return <RewardApprovalsArchived scopeIds={scopeIds} sp={sp} session={s}/>;
 const board=await rewardApprovalsV42(s,scopeIds);
 const t=await getTranslations('rewardApprovals'),h=await getTranslations('rewardHome'),team=await getTranslations('rewardTeamReview'),locale=await getLocale();
 const [deletion,configuration]=await Promise.all([getTranslations('rewardsDeletion'),getTranslations('rewardsConfig')]);
 const tag=locale==='en'?'en-GB':locale;
 const when=(iso:string)=>dateTimeFormatter(tag,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(iso));
 const money=(cents:number)=>formatMoney(cents===0?0:cents/100,'MYR',locale);
 const percent=(bp:number|null)=>bp==null?'—':`${new Intl.NumberFormat(locale,{minimumFractionDigits:1,maximumFractionDigits:1}).format(bp/100)}%`;
 const view=sp.view==='list'?'list':'matrix';
 const units=[...new Map(board.rows.map(row=>[row.businessUnitId,row.businessUnit])).entries()].sort((a,b)=>a[1].localeCompare(b[1]));
 const bu=units.some(([id])=>id===sp.bu)?sp.bu:undefined;
 const inBu=board.rows.filter(row=>!bu||row.businessUnitId===bu);
 const co=inBu.some(row=>row.companyId===sp.co)?sp.co:undefined;
 // Board ab2ec873 (List view): the filters an old All reviews link carries, the cycle picker and the reviews off the route.
 const stage=view==='list'&&(LIST_STAGES as readonly string[]).includes(sp.stage??'')?sp.stage as ListStage:null;
 const waitingOnly=view==='list'&&sp.waiting==='1';
 const plan=view==='list'?id(sp.plan):null;
 const others=view==='list'&&(sp.others==='1'||(!!stage&&OFF_ROUTE.includes(stage)));
 const listed=inBu.filter(row=>!co||row.companyId===co).filter(row=>!stage||row.stage===stage);
 const other=view==='list'?await rewardApprovalsOther(s,scopeIds,{cycleId:id(sp.cycle),others,liveIds:board.rows.map(row=>row.id),plan,stage,
  businessUnit:bu??(board.rows.length?null:id(sp.bu)),company:co??(board.rows.length?null:id(sp.co)),after:id(sp.after),currentYear:board.cycle?.year??null}):null;
 // An earlier cycle or a plan's reviews replace the route board (those rows carry stage and headcount only).
 const boardShown=!other||(other.current&&!plan);
 const sort=(SORTS as readonly string[]).includes(sp.sort??'')?sp.sort as SortKey:null,dir:'asc'|'desc'=sort&&sp.dir==='desc'?'desc':'asc';
 const rows=sortRows(boardShown?listed:[],sort,dir);
 const mine=rows.filter(row=>row.waiting),rest=waitingOnly?[]:rows.filter(row=>!row.waiting);
 const href=(over:Partial<Record<keyof Search,string|null>>)=>{const q=new URLSearchParams(Object.entries({view:view==='list'?'list':null,bu:bu??null,co:co??null,sort,dir:sort&&dir==='desc'?'desc':null,
  ...(view==='list'?{cycle:id(sp.cycle),others:sp.others==='1'?'1':null,stage,waiting:waitingOnly?'1':null,plan}:{}),...over}).flatMap(([k,v])=>v?[[k,v]]:[])).toString();return `/rewards/approvals${q?`?${q}`:''}`;};
 // Group Rewards' row actions (View, Edit or Edit deadlines, Cancel, Delete an unused draft), gated as on All reviews by
 // the companies the viewer maintains; every action's service still decides.
 // 6ea6a6fc: Group Rewards, CTRO or HR Admin without the company's maintenance still get Cancel review (canCancel).
 const manage=new Map((other?.actions??[]).filter(row=>row.maintain||row.canCancel).map(row=>[row.id,row]));
 const manageCell=(row:RewardApprovalsOtherRow|undefined)=>row?.maintain?<RewardReviewActions review={row}/>
  :row?.canCancel?<RewardCancelReview unitId={row.id} revision={row.revision} subtitle={`${row.cycle} · ${row.company} / ${row.unit}`}/>:null;
 // The viewer's own step phrase (v42 "Your step: Send to CTRO or return to BU / company.").
 const seats=(board.roles as RewardRole[]).filter(role=>REWARD_TEAM_ACTION[role]);
 const stepPhrase=seats.length?t('yourStep',{action:seats.map(role=>team(`actions.${REWARD_TEAM_ACTION[role]}`)).join(' / '),returns:seats.some(role=>role!=='bu')?'yes':'no'}):t('followOnly');
 const actions=(row:RewardApprovalsRow)=>{
  if(!row.waiting)return <Link href={`/rewards/${row.id}`} className="text-sm text-muted-foreground hover:text-primary">{t('open')}</Link>;
  const seat=row.stage==='draft'||row.stage==='returned'?'bu':row.stage as RewardRole;
  const label=REWARD_TEAM_ACTION[seat],blocked=(row.figures?.blocking??0)>0,returns=rewardReturnTargets(row.stage==='returned'?'draft':row.stage as 'draft',row.roles);
  return <span className="inline-flex flex-col items-end gap-1">
   {returns.length>0&&<Link href={`/rewards/${row.id}?decide=return`} className="rounded-md border border-destructive/40 px-3 py-1 text-xs font-semibold text-destructive hover:bg-destructive/5">{t('return')}</Link>}
   {label&&(blocked?<span title={team('actions.blocked',{count:row.figures!.blocking})} aria-disabled className="rounded-md bg-primary/40 px-3 py-1 text-xs font-semibold text-primary-foreground">{team(`short.${label}`)}</span>
    :<Link href={`/rewards/${row.id}?decide=${seat==='bu'?'submit':'approve'}`} className="rounded-md bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground hover:bg-primary/90">{team(`short.${label}`)}</Link>)}
  </span>;
 };
 const salary=(row:RewardApprovalsRow)=>row.figures?<>{money(row.figures.increaseCents)}<span className={`block text-xs ${row.figures.salaryOver?'font-semibold text-destructive':'text-muted-foreground'}`}>{t('ofPool',{percent:percent(row.figures.poolShareBp)})}</span></>:'—';
 const bonus=(row:RewardApprovalsRow)=>row.figures?<>{money(row.figures.bonusCents)}<span className="block"><HomePill tone={row.figures.bonusOver?'block':(row.figures.bonusShareBp??0)<8000?'warn':'ok'}>{percent(row.figures.bonusShareBp)}</HomePill></span></>:'—';
 const flags=(row:RewardApprovalsRow)=>!row.figures?'—':<span className="inline-flex gap-1">{row.figures.blocking>0&&<HomePill tone="block" title={t('blocking')}>{row.figures.blocking}</HomePill>}{row.figures.exceptions>0&&<HomePill tone="exc" title={t('exceptions')}>{row.figures.exceptions}</HomePill>}{!row.figures.blocking&&!row.figures.exceptions&&<span className="text-muted-foreground">0</span>}</span>;
 const stepCell=(row:RewardApprovalsRow,index:number)=>{
  const current=STEPS.findIndex(([stage])=>stage===(row.stage==='returned'?'draft':row.stage));
  const [stage,seat]=STEPS[index];
  if(index<current){const done=row.done[stage as 'draft'];return <div className="rounded-md bg-emerald-50 px-2 py-1 text-center text-xs text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300"><b>✓ {t('done')}</b><small className="block">{done?when(done):' '}</small></div>;}
  if(index===current){
   if(row.stage==='approved')return <div className="rounded-md bg-emerald-100 px-2 py-1 text-center text-xs font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">{t('ready')}<small className="block font-normal">{row.payrollDue?t('payOn',{date:dateTimeFormatter(tag,{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(`${row.payrollDue}T00:00:00Z`))}):' '}</small></div>;
   const due=row.due?rewardHomeDue(row.due,board.today):null,mineStep=row.waiting&&row.roles.includes(seat as RewardRole);
   return <div className={`rounded-md border px-2 py-1 text-center text-xs ${mineStep?'border-primary bg-primary text-primary-foreground':row.stage==='returned'?'border-amber-400 text-amber-900 dark:text-amber-200':'border-primary/50 text-primary'}`}>
    <b>{row.stage==='returned'?`↩ ${t('returned')}`:mineStep?`● ${t('yourStepCell')}`:`● ${t('withThem')}`}</b><small className="block">{due?(due.days<0?t('overdue',{date:dateTimeFormatter(tag,{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(`${due.date}T00:00:00Z`))}):t('due',{date:dateTimeFormatter(tag,{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(`${due.date}T00:00:00Z`))})):' '}</small></div>;
  }
  return <div className="text-center text-muted-foreground" aria-label={t('pending')}>○</div>;
 };
 // 182c7136: the reward year and its data date (31 December, provisional until the final data is taken), with the
 // "Updated to 31 Dec data" flag of a review the final data or a late correction changed (the Home read's values).
 const year=board.cycle?.year??null,yearState=board.yearData?.state??'provisional';
 const longDate=(iso:string)=>dateTimeFormatter(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`));
 const updated=(row:RewardApprovalsRow)=>row.dataUpdate?<span className="mt-1 block" data-testid="reward-approvals-data-updated"><HomePill tone={row.dataUpdate.pendingAccept?'warn':'info'} className="text-[10.5px]">
  {h('dataUpdated',{count:row.dataUpdate.changed})}{row.dataUpdate.pendingAccept?` · ${h('dataUpdatedAccept')}`:''}</HomePill></span>:null;
 const dataCell=(row:RewardApprovalsRow)=>{if(year===null)return <td className="px-2 py-2 text-muted-foreground">—</td>;const asAt=rewardDataAsAt(year,row.dataDate??null,yearState);
  return <td className="px-2 py-2 whitespace-nowrap" data-testid="reward-approvals-data-as-at" data-state={asAt.state}
   title={asAt.state==='provisional'?(asAt.using?h('dataAsAtHint',{date:longDate(asAt.using),final:longDate(`${year}-12-31`)}):h('dataAsAtHintNone',{final:longDate(`${year}-12-31`)})):undefined}>
   {longDate(asAt.date)}{asAt.state!=='legacy'&&<span className="block text-xs text-muted-foreground">{h(asAt.state==='final'?'final':'provisional')}</span>}{updated(row)}</td>;};
 const th='whitespace-normal break-words px-2 py-2 align-bottom text-[11px] font-semibold uppercase leading-4 tracking-wide text-muted-foreground';
 // A sortable column heading: a link that sorts by it (ascending first, then descending), with aria-sort on the heading.
 const sortable=(key:SortKey,label:string,className:string,extra:{rowSpan?:number}={})=><th key={key} scope="col" {...extra} className={`${th} ${className}`}
  aria-sort={sort===key?(dir==='desc'?'descending':'ascending'):undefined} data-sort={key}>
  <Link href={href({sort:key,dir:sort===key&&dir==='asc'?'desc':null})} className={`inline-flex items-center gap-1 hover:text-foreground ${className.includes('text-right')?'justify-end':''}`}>{label}<span aria-hidden className={sort===key?'text-foreground':'opacity-40'}>{sort===key&&dir==='desc'?'▼':'▲'}</span></Link></th>;
 const matrix=(list:RewardApprovalsRow[])=>{const groups=[...new Set(list.map(row=>row.businessUnit))];return <div className="relative overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[78rem] table-fixed text-sm">
  <thead><tr>{sortable('company',t('company'),'w-40 text-left align-bottom',{rowSpan:2})}{sortable('salary',t('salary'),'w-32 text-right',{rowSpan:2})}{sortable('bonus',t('bonus'),'w-32 text-right',{rowSpan:2})}{sortable('blocking',t('flags'),'w-16 text-right align-bottom',{rowSpan:2})}
   <th colSpan={6} scope="colgroup" className={`${th} border-b-2 border-primary text-center`}>{t('route')}</th><th rowSpan={2} className="w-28"><span className="sr-only">{t('action')}</span></th></tr>
   <tr>{STEPS.map(([stage,seat],i)=><th key={stage} scope="col" className={`${th} text-center`}><span className="mx-auto mb-0.5 block w-fit rounded-full bg-muted px-1.5 text-[10px]">{i+1}</span><span className="block">{t(`steps.${seat}.name`)}</span><span className="block font-normal normal-case tracking-normal">{t(`steps.${seat}.does`)}</span></th>)}</tr></thead>
  <tbody>{groups.flatMap(group=>[<tr key={`g-${group}`} className="bg-primary/5"><th colSpan={11} scope="colgroup" className="px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-primary">{group}</th></tr>,
   ...list.filter(row=>row.businessUnit===group).map(row=><tr key={row.id} className={`border-t border-border align-top ${row.waiting&&(row.figures?.blocking??0)>0?'bg-red-50/60 dark:bg-red-950/20':''}`}>
    <th scope="row" className="px-2 py-2 text-left font-normal"><Link href={`/rewards/${row.id}`} className="font-semibold hover:text-primary hover:underline">{row.company}</Link><span className="block text-xs text-muted-foreground">{row.headcount==null?'—':t('people',{count:row.headcount})}</span>{updated(row)}</th>
    <td className="px-2 py-2 text-right tabular-nums">{salary(row)}</td><td className="px-2 py-2 text-right tabular-nums">{bonus(row)}</td><td className="px-2 py-2 text-right">{flags(row)}</td>
    {STEPS.map((_,i)=><td key={i} className="px-1 py-2">{stepCell(row,i)}</td>)}<td className="px-2 py-2 text-right">{actions(row)}</td></tr>)])}</tbody></table></div>;};
 const list=(items:RewardApprovalsRow[])=><div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[62rem] text-sm">
  <thead><tr>{([['company','company'],['year','yearColumn'],['dataAsAt','dataAsAtColumn'],['stage','stage'],['due','dueColumn'],['people','peopleColumn'],['salary','salary'],['bonus','bonus'],['exceptions','exceptions'],['blocking','blocking']] as const).map(([key,label])=>sortable(key,t(label),['people','salary','bonus','exceptions','blocking'].includes(key)?'text-right':'text-left'))}<th scope="col" className={`${th} text-right`}>{t('action')}</th>{manage.size>0&&<th scope="col" className={`${th} text-left`}>{t('others.manage')}</th>}</tr></thead>
  <tbody className="divide-y divide-border">{items.map(row=>{const due=row.due&&row.stage!=='approved'?rewardHomeDue(row.due,board.today):null;return <tr key={row.id} className="align-top">
   <th scope="row" className="px-2 py-2 text-left font-normal"><Link href={`/rewards/${row.id}`} className="font-semibold hover:text-primary hover:underline">{row.company}</Link><span className="block text-xs text-muted-foreground">{row.businessUnit}</span></th>
   <td className="px-2 py-2 tabular-nums">{year??'—'}</td>{dataCell(row)}
   <td className="px-2 py-2"><HomePill tone={REWARD_HOME_STAGE_TONE[row.stage]}>{h(`stage.${row.stage}`)}</HomePill><span className="block text-xs text-muted-foreground">{t('stepOf',{step:STEP_NUMBER[row.stage]??1,steps:6})}</span></td>
   <td className="px-2 py-2">{due?<DuePill due={due} prefix={false}/>:<span className="text-muted-foreground">—</span>}</td>
   <td className="px-2 py-2 text-right tabular-nums">{row.headcount??'—'}</td><td className="px-2 py-2 text-right tabular-nums">{salary(row)}</td><td className="px-2 py-2 text-right tabular-nums">{bonus(row)}</td>
   <td className="px-2 py-2 text-right">{row.figures?.exceptions?<HomePill tone="exc">{row.figures.exceptions}</HomePill>:<span className="text-muted-foreground">0</span>}</td>
   <td className="px-2 py-2 text-right">{row.figures?.blocking?<HomePill tone="block">{row.figures.blocking}</HomePill>:<span className="text-muted-foreground">0</span>}</td>
   <td className="px-2 py-2 text-right">{actions(row)}</td>{manage.size>0&&<td className="px-2 py-2">{manageCell(manage.get(row.id))}</td>}</tr>;})}</tbody></table></div>;
 const show=(items:RewardApprovalsRow[])=>view==='list'?list(items):matrix(items);
 const companyChips=[...new Map(inBu.map(row=>[row.companyId,row])).values()].sort((a,b)=>a.company.localeCompare(b.company));
 return <div className="w-full space-y-5" data-reward-approvals>
  <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
   <div><h1 className="text-2xl font-semibold">{t('title')}</h1><p className="text-sm text-muted-foreground">{stepPhrase}</p></div>
   <div role="tablist" aria-label={t('viewLabel')} className="inline-flex rounded-lg border border-border p-0.5">{(['matrix','list',...(board.promotions?['promotions'] as const:[]),...(archiveTab(board.roles)?['archived'] as const:[])] as const).map(key=>
    <Link key={key} role="tab" aria-selected={view===key} href={key==='promotions'||key==='archived'?`/rewards/approvals?view=${key}`:href({view:key==='list'?'list':null,...(key==='matrix'?{cycle:null,others:null,after:null,stage:null,waiting:null,plan:null}:{})})} className={`rounded-md px-3 py-1.5 text-sm font-medium ${view===key?'bg-primary text-primary-foreground':'text-muted-foreground hover:text-foreground'}`}>{t(`views.${key}`)}</Link>)}</div>
  </header>
  <ErrorBanner message={sp.error}/>
  <ErrorBanner message={sp.deletionError?deletion('error'):undefined}/>
  {sp.deleted==='1'&&<p role="status" className="text-sm">{deletion('saved')}</p>}
  {sp.cancelled==='1'&&<p role="status" className="text-sm">{configuration('actions.cancelledSaved')}</p>}
  {other&&<div className="flex flex-wrap items-end gap-3" data-approvals-list-controls>
   {other.cycles.length>0&&<form className="flex items-end gap-2" action="/rewards/approvals">
    <input type="hidden" name="view" value="list"/>{others&&<input type="hidden" name="others" value="1"/>}
    <label className="space-y-1 text-sm font-medium" htmlFor="approvals-cycle"><span className="block">{t('cycle')}</span>
     <select id="approvals-cycle" name="cycle" defaultValue={other.cycleId??''} className="h-9 rounded-md border border-border bg-background px-2 text-sm">
      <option value="">{board.cycle?t('currentCycle',{cycle:board.cycle.names.join(' · ')}):t('currentCycleNone')}</option>
      {other.cycles.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <button type="submit" className="h-9 rounded-md border border-border px-3 text-sm">{t('apply')}</button></form>}
   {other.current&&!plan&&<Link href={href({others:others?null:'1',after:null,stage:stage&&OFF_ROUTE.includes(stage)?null:stage})} aria-pressed={others} data-testid="approvals-show-others"
    className={`inline-flex h-9 items-center rounded-md border px-3 text-sm ${others?'border-primary bg-primary/5 font-semibold text-primary':'border-border hover:bg-accent'}`}>{t(others?'others.hide':'others.show')}</Link>}
   {(stage||waitingOnly||plan)&&<p className="text-sm text-muted-foreground">{t(plan?'others.plan':'others.filtered')} <Link href={href({stage:null,waiting:null,plan:null,after:null})} className="text-primary underline">{t('others.clear')}</Link></p>}
  </div>}
  {units.length>1&&boardShown&&<form className="space-y-1"><label className="block text-sm font-medium" htmlFor="approvals-bu">{t('businessUnit')}</label>
   {view==='list'&&<input type="hidden" name="view" value="list"/>}
   <select id="approvals-bu" name="bu" defaultValue={bu??''} className="h-9 rounded-md border border-border bg-background px-2 text-sm"><option value="">{t('allBusinessUnits')}</option>{units.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
   <button type="submit" className="ml-2 h-9 rounded-md border border-border px-3 text-sm">{t('apply')}</button></form>}
  {companyChips.length>1&&boardShown&&<nav aria-label={t('companies')} className="flex flex-wrap gap-2">
   <Link href={href({co:null})} aria-current={!co?'true':undefined} className={`rounded-full border px-3 py-1 text-sm ${!co?'border-primary bg-primary/5 font-semibold text-primary':'border-border hover:bg-accent'}`}>{t('allCompanies')}</Link>
   {companyChips.map(row=><Link key={row.companyId} href={href({co:row.companyId})} aria-current={co===row.companyId?'true':undefined} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${co===row.companyId?'border-primary bg-primary/5 font-semibold text-primary':'border-border hover:bg-accent'}`}>{row.company}{row.headcount!=null&&<span className="text-xs text-muted-foreground">{t('people',{count:row.headcount})}</span>}{(row.figures?.blocking??0)>0&&<span aria-label={t('blocking')} className="size-1.5 rounded-full bg-destructive"/>}</Link>)}
  </nav>}
  {boardShown&&<>
   {board.cycle&&<p className="text-sm">{t('showing',{scope:co?rows[0]?.company??'':bu?units.find(([id])=>id===bu)?.[1]??'':t('allBusinessUnits'),count:new Set(rows.map(row=>row.companyId)).size,cycle:board.cycle.names.join(' · ')})}</p>}
   <section className="space-y-2"><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('waiting',{count:mine.length})}</h2>{mine.length?show(mine):<p className="rounded-md bg-muted/50 px-3 py-2 text-sm">{t('nothingWaiting')}</p>}</section>
   {rest.length>0&&<section className="space-y-2"><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('elsewhere',{count:rest.length})}</h2>{show(rest)}
    <p className="text-xs text-muted-foreground">{t('footnote')}</p></section>}
   {!board.rows.length&&<p className="text-sm text-muted-foreground">{t('empty')}</p>}
  </>}
  {other&&(!other.current||others||plan)&&<section className="space-y-2" data-approvals-others>
   <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{other.current?t('others.title',{count:other.rows.length,more:other.next?'yes':'no'})
    :t('others.earlierTitle',{cycle:other.cycles.find(c=>c.id===other.cycleId)?.name??''})}</h2>
   <p className="text-xs text-muted-foreground">{t('others.help')}</p>
   <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[44rem] text-sm" data-tour="rewards-review-units">
    <thead><tr>{(['company','cycle','stage','peopleColumn'] as const).map(k=><th key={k} scope="col" className={`${th} ${k==='peopleColumn'?'text-right':'text-left'}`}>{t(k)}</th>)}<th scope="col" className={`${th} text-left`}>{t('others.manage')}</th></tr></thead>
    <tbody className="divide-y divide-border">{other.rows.map(row=>{const status=(row.returned?'returned':row.status) as ListStage;return <tr key={row.id} className="align-top">
     <th scope="row" className="px-2 py-2 text-left font-normal"><Link href={`/rewards/${row.id}`} className="font-semibold hover:text-primary hover:underline">{row.company}</Link><span className="block text-xs text-muted-foreground">{row.unit}</span></th>
     <td className="px-2 py-2">{row.cycle}</td>
     <td className="px-2 py-2"><HomePill tone={STATUS_TONE[status]??'mute'}>{(LIST_STAGES as readonly string[]).includes(status)?t(`status.${status}`):row.status}</HomePill></td>
     <td className="px-2 py-2 text-right tabular-nums">{row.headcount??'—'}</td>
     <td className="px-2 py-2">{manageCell(row)??<Link href={`/rewards/${row.id}`} className="text-sm text-muted-foreground hover:text-primary">{t('open')}</Link>}</td></tr>;})}
     {!other.rows.length&&<tr><td colSpan={5} className="px-2 py-3 text-sm text-muted-foreground">{t('others.empty')}</td></tr>}</tbody></table></div>
   {(id(sp.after)||other.next)&&<nav className="flex gap-4 text-sm" aria-label={t('others.pages')}>
    {id(sp.after)&&<Link href={href({after:null})} className="text-primary underline">{t('others.first')}</Link>}
    {other.next&&<Link href={href({after:other.next})} className="text-primary underline">{t('others.next')}</Link>}</nav>}
  </section>}
 </div>;
}

/** 6ea6a6fc: the Archived reviews tab is shown to Group Rewards, CTRO and the Executive Chairman (the read decides again). */
const archiveTab=(roles:readonly string[])=>roles.some(role=>role==='gr'||role==='ctro'||role==='ec');

/** Board 6ea6a6fc: Approvals › Archived reviews. Cancelled reviews, read-only (View opens the review), with who cancelled,
 *  when and why and the step it was at, and Restore with a reason where the viewer may restore; then the data check: live
 *  reviews whose review plan was removed, with Cancel review. One read (rewardReviewArchive); every action's service
 *  still decides. Anyone else sees that the list is for Group Rewards, CTRO and the Executive Chairman. */
async function RewardApprovalsArchived({scopeIds,sp,session}:{scopeIds:string[];sp:Search;session:Parameters<typeof rewardReviewArchive>[0]}){
 const [t,configuration,locale]=await Promise.all([getTranslations('rewardApprovals'),getTranslations('rewardsConfig'),getLocale()]);
 const read=await rewardReviewArchive(session,scopeIds);
 const tag=locale==='en'?'en-GB':locale;
 const when=(iso:string)=>dateTimeFormatter(tag,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(iso));
 const stageName=(stage:string|null)=>stage&&['draft','bg','gr','ctro','ec','approved'].includes(stage)?t(`status.${stage}`):'—';
 const tabs=(['matrix','list','archived'] as const).map(key=><Link key={key} role="tab" aria-selected={key==='archived'}
  href={key==='archived'?'/rewards/approvals?view=archived':key==='list'?'/rewards/approvals?view=list':'/rewards/approvals'}
  className={`rounded-md px-3 py-1.5 text-sm font-medium ${key==='archived'?'bg-primary text-primary-foreground':'text-muted-foreground hover:text-foreground'}`}>{t(`views.${key}`)}</Link>);
 const th='px-2 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground';
 return <div className="w-full space-y-5" data-reward-approvals data-testid="approvals-archived">
  <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
   <div><h1 className="text-2xl font-semibold">{t('title')}</h1><p className="text-sm text-muted-foreground">{t('archived.help')}</p></div>
   <div role="tablist" aria-label={t('viewLabel')} className="inline-flex rounded-lg border border-border p-0.5">{tabs}</div></header>
  <ErrorBanner message={sp.error}/>
  {sp.cancelled==='1'&&<p role="status" className="text-sm">{configuration('actions.cancelledSaved')}</p>}
  {sp.restored==='1'&&<p role="status" className="text-sm">{configuration('actions.restoredSaved')}</p>}
  {!read.allowed?<p role="status" data-testid="approvals-archived-refused">{t('archived.noAccess')}</p>:<>
  <section className="space-y-2"><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('archived.title',{count:read.archived.length})}</h2>
   <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[56rem] text-sm" data-testid="approvals-archived-list">
    <thead><tr>{(['company','cycle','archived.atStep','archived.cancelled','archived.reason'] as const).map(k=><th key={k} scope="col" className={th}>{t(k)}</th>)}<th scope="col" className={th}>{t('others.manage')}</th></tr></thead>
    <tbody className="divide-y divide-border">{read.archived.map(row=><tr key={row.id} className="align-top">
     <th scope="row" className="px-2 py-2 text-left font-normal"><Link href={`/rewards/${row.id}`} className="font-semibold hover:text-primary hover:underline">{row.company}</Link><span className="block text-xs text-muted-foreground">{row.businessUnit}</span></th>
     <td className="px-2 py-2">{row.cycle}</td>
     <td className="px-2 py-2"><HomePill tone="mute">{t('status.withdrawn')}</HomePill><span className="block text-xs text-muted-foreground">{t('archived.fromStep',{step:stageName(row.fromStage)})}</span></td>
     <td className="px-2 py-2 whitespace-nowrap">{row.cancelledAt?when(row.cancelledAt):'—'}<span className="block text-xs text-muted-foreground">{row.cancelledBy??t('archived.someone')}</span></td>
     <td className="px-2 py-2 max-w-xs break-words">{row.reason||'—'}</td>
     <td className="px-2 py-2"><span className="inline-flex flex-wrap items-center gap-1"><Link href={`/rewards/${row.id}`} className="text-sm text-muted-foreground hover:text-primary">{t('open')}</Link>
      {row.canRestore&&<RewardRestoreReview unitId={row.id} revision={row.revision} subtitle={`${row.cycle} · ${row.company} / ${row.businessUnit}`}/>}</span></td></tr>)}
     {!read.archived.length&&<tr><td colSpan={6} className="px-2 py-3 text-sm text-muted-foreground">{t('archived.empty')}</td></tr>}</tbody></table></div></section>
  <section className="space-y-2" data-testid="approvals-orphans"><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('archived.orphansTitle',{count:read.orphans.length})}</h2>
   <p className="text-xs text-muted-foreground">{t('archived.orphansHelp')}</p>
   <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[44rem] text-sm">
    <thead><tr>{(['company','cycle','stage'] as const).map(k=><th key={k} scope="col" className={th}>{t(k)}</th>)}<th scope="col" className={th}>{t('others.manage')}</th></tr></thead>
    <tbody className="divide-y divide-border">{read.orphans.map(row=><tr key={row.id} className="align-top">
     <th scope="row" className="px-2 py-2 text-left font-normal"><Link href={`/rewards/${row.id}`} className="font-semibold hover:text-primary hover:underline">{row.company}</Link><span className="block text-xs text-muted-foreground">{row.businessUnit}</span></th>
     <td className="px-2 py-2">{row.cycle}</td>
     <td className="px-2 py-2"><HomePill tone={REWARD_HOME_STAGE_TONE[row.status]}>{t(`status.${row.status}`)}</HomePill></td>
     <td className="px-2 py-2">{row.canCancel?<RewardCancelReview unitId={row.id} revision={row.revision} subtitle={`${row.cycle} · ${row.company} / ${row.businessUnit}`} from="archived"/>
      :<Link href={`/rewards/${row.id}`} className="text-sm text-muted-foreground hover:text-primary">{t('open')}</Link>}</td></tr>)}
     {!read.orphans.length&&<tr><td colSpan={4} className="px-2 py-3 text-sm text-muted-foreground">{t('archived.orphansEmpty')}</td></tr>}</tbody></table></div></section>
  </>}
 </div>;
}

/** Board ab2ec873: Approvals › Promotions, the former Promotion nominations page. Every nominated person across the
 *  companies in scope (rewardPromotionNominations: paged, each review's own row and senior confidentiality rules). Open to
 *  whoever could open Promotion nominations: a company where the viewer holds the Group Rewards seat with the Promotion
 *  nominations row, or the page fact. Anyone else is refused here, so the old address leaks nothing. */
async function RewardApprovalsPromotions({scopeIds,sp,navigation,session}:{scopeIds:string[];sp:Search;navigation:()=>Promise<string[]>;session:Parameters<typeof rewardPromotionNominations>[0]}){
 const [t,r]=await Promise.all([getTranslations('rewardApprovals'),getTranslations('rewards')]);
 const companyId=sp.company&&scopeIds.includes(sp.company)?sp.company:'';
 const year=typeof sp.year==='string'&&/^20[0-9]{2}$/.test(sp.year)?Number(sp.year):undefined;
 const requested=typeof sp.page==='string'&&/^\d{1,5}$/.test(sp.page)?Number(sp.page):1;
 const read=await rewardPromotionNominations(session,scopeIds,{companyId,year,page:requested});
 const allowed=read.companies.length>0||(await navigation()).includes('/rewards/promotions');
 const tabs=(['matrix','list',...(allowed?['promotions'] as const:[])] as const).map(key=><Link key={key} role="tab" aria-selected={key==='promotions'}
  href={key==='promotions'?'/rewards/approvals?view=promotions':key==='list'?'/rewards/approvals?view=list':'/rewards/approvals'}
  className={`rounded-md px-3 py-1.5 text-sm font-medium ${key==='promotions'?'bg-primary text-primary-foreground':'text-muted-foreground hover:text-foreground'}`}>{t(`views.${key}`)}</Link>);
 const header=<header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
  <div><h1 className="text-2xl font-semibold">{t('title')}</h1><p className="text-sm text-muted-foreground">{allowed?t('promotions.help'):t('promotions.noAccessHelp')}</p></div>
  <div role="tablist" aria-label={t('viewLabel')} className="inline-flex rounded-lg border border-border p-0.5">{tabs}</div></header>;
 if(!allowed)return <div className="w-full space-y-5" data-reward-approvals>{header}<p role="status" data-testid="approvals-promotions-refused">{t('promotions.noAccess')}</p></div>;
 const url=(page:number)=>'/rewards/approvals?'+new URLSearchParams({view:'promotions',...(companyId?{company:companyId}:{}),year:String(read.year),page:String(page)});
 const th='px-2 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground';
 return <div className="w-full space-y-5" data-reward-approvals>{header}
  <form method="get" action="/rewards/approvals" className="flex flex-wrap items-end gap-3"><input type="hidden" name="view" value="promotions"/>
   <label className="space-y-1 text-sm font-medium" htmlFor="promotions-company"><span className="block">{r('company')}</span>
    <select id="promotions-company" name="company" defaultValue={companyId} className="h-9 rounded-md border border-border bg-background px-2 text-sm">
     <option value="">{r('reviewList.all')}</option>{read.companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
   <label className="space-y-1 text-sm font-medium" htmlFor="promotions-year"><span className="block">{r('year')}</span>
    <input id="promotions-year" name="year" type="number" min={2000} max={2099} defaultValue={read.year} className="h-9 w-28 rounded-md border border-border bg-background px-2 text-sm"/></label>
   <button type="submit" className="h-9 rounded-md border border-border px-3 text-sm">{t('apply')}</button></form>
  <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[52rem] text-sm" data-testid="approvals-promotions">
   <thead><tr>{(['employee','company','unit','cycle','grade','decisionReason'] as const).map(k=><th key={k} scope="col" className={th}>{r(k)}</th>)}</tr></thead>
   <tbody className="divide-y divide-border">{read.nominations.map(row=><tr key={`${row.reviewId}:${row.id}`} className="align-top">
    <th scope="row" className="px-2 py-2 text-left font-normal"><Link className="font-semibold text-primary hover:underline" href={`/rewards/${row.reviewId}?person=${row.id}`}>{row.name}</Link></th>
    <td className="px-2 py-2">{row.company}</td><td className="px-2 py-2">{row.unit}</td><td className="px-2 py-2">{row.cycle}</td>
    <td className="whitespace-nowrap px-2 py-2">{row.grade} → {row.proposed}</td><td className="px-2 py-2">{row.reason||'—'}</td></tr>)}
    {!read.nominations.length&&<tr><td className="px-2 py-3 text-sm text-muted-foreground" colSpan={6}>{r('noPromotionNominations')}</td></tr>}</tbody></table></div>
  {read.maxPage>1&&<nav className="flex gap-4 text-sm" aria-label={t('views.promotions')}>
   {read.page>1&&<Link href={url(read.page-1)} className="text-primary underline">{r('promotionPrevious')}</Link>}
   <span>{read.page} / {read.maxPage}</span>
   {read.page<read.maxPage&&<Link href={url(read.page+1)} className="text-primary underline">{r('promotionNext')}</Link>}</nav>}
 </div>;
}
