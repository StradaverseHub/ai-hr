import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {scopedSession,getScopeIds} from '@/lib/scope';
import {requireModule} from '@/lib/authz';
import {ErrorBanner} from '@/components/ui';
import {formatMoney} from '@/lib/money';
import {dateTimeFormatter} from '@/lib/date-time-formatter';
import {rewardVisibleCompanies} from '@/packs/rewards/access-policy';
import {rewardApprovalsV42,REWARD_TEAM_ACTION,rewardReturnTargets,type RewardApprovalsRow} from '@/packs/rewards/team-review';
import {rewardHomeDue,REWARD_HOME_STAGE_TONE} from '@/packs/rewards/home-model';
import type {RewardRole} from '@/packs/rewards/model';
import {DuePill,HomePill} from '../home/pills';

type Search={view?:string;bu?:string;co?:string;error?:string;toast?:string};
const STEPS=[['draft','bu'],['bg','bg'],['gr','gr'],['ctro','ctro'],['ec','ec'],['approved','payroll']] as const;
const ORDER=['draft','returned','bg','gr','ctro','ec','approved'];
const STEP_NUMBER:Record<string,number>={draft:1,returned:1,bg:2,gr:3,ctro:4,ec:5,approved:6};

/**
 * Board efe64e48 — Reward Desk › Approvals, as v42's Approvals view: Waiting on you, then Elsewhere on the route, as a Matrix
 * (one column per step of the year-end route) or a List. Stage, due dates, headcount and whose step it is come from the Home
 * read (set-based); salary increase, bonus, exceptions and blocking flags are the engine's figures per review (see
 * packs/rewards/team-review.ts). Decisions open the company form, where the role's action and its rules live.
 */
export default async function RewardApprovalsPage({searchParams}:{searchParams:Promise<Search>}){
 await requireModule('rewards');
 const {s}=await scopedSession(),sp=await searchParams;
 const companies=await rewardVisibleCompanies(s),allowedIds=companies.map(c=>c.id),scopeIds=companies.some(c=>c.wholeGroup)?allowedIds:await getScopeIds(allowedIds);
 const board=await rewardApprovalsV42(s,scopeIds);
 const t=await getTranslations('rewardApprovals'),h=await getTranslations('rewardHome'),team=await getTranslations('rewardTeamReview'),locale=await getLocale();
 const tag=locale==='en'?'en-GB':locale;
 const when=(iso:string)=>dateTimeFormatter(tag,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(iso));
 const money=(cents:number)=>formatMoney(cents===0?0:cents/100,'MYR',locale);
 const percent=(bp:number|null)=>bp==null?'—':`${new Intl.NumberFormat(locale,{minimumFractionDigits:1,maximumFractionDigits:1}).format(bp/100)}%`;
 const view=sp.view==='list'?'list':'matrix';
 const units=[...new Map(board.rows.map(row=>[row.businessUnitId,row.businessUnit])).entries()].sort((a,b)=>a[1].localeCompare(b[1]));
 const bu=units.some(([id])=>id===sp.bu)?sp.bu:undefined;
 const inBu=board.rows.filter(row=>!bu||row.businessUnitId===bu);
 const co=inBu.some(row=>row.companyId===sp.co)?sp.co:undefined;
 const rows=inBu.filter(row=>!co||row.companyId===co).sort((a,b)=>a.businessUnit.localeCompare(b.businessUnit)||ORDER.indexOf(a.stage)-ORDER.indexOf(b.stage)||a.company.localeCompare(b.company));
 const mine=rows.filter(row=>row.waiting),rest=rows.filter(row=>!row.waiting);
 const href=(over:Partial<Record<keyof Search,string|null>>)=>{const q=new URLSearchParams(Object.entries({view:view==='list'?'list':null,bu:bu??null,co:co??null,...over}).flatMap(([k,v])=>v?[[k,v]]:[])).toString();return `/rewards/approvals${q?`?${q}`:''}`;};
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
 const th='whitespace-normal break-words px-2 py-2 align-bottom text-[11px] font-semibold uppercase leading-4 tracking-wide text-muted-foreground';
 const matrix=(list:RewardApprovalsRow[])=>{const groups=[...new Set(list.map(row=>row.businessUnit))];return <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[78rem] table-fixed text-sm">
  <thead><tr><th rowSpan={2} scope="col" className={`${th} w-40 text-left align-bottom`}>{t('company')}</th><th rowSpan={2} scope="col" className={`${th} w-32 text-right`}>{t('salary')}</th><th rowSpan={2} scope="col" className={`${th} w-32 text-right`}>{t('bonus')}</th><th rowSpan={2} scope="col" className={`${th} w-16 text-right align-bottom`}>{t('flags')}</th>
   <th colSpan={6} scope="colgroup" className={`${th} border-b-2 border-primary text-center`}>{t('route')}</th><th rowSpan={2} className="w-28"><span className="sr-only">{t('action')}</span></th></tr>
   <tr>{STEPS.map(([stage,seat],i)=><th key={stage} scope="col" className={`${th} text-center`}><span className="mx-auto mb-0.5 block w-fit rounded-full bg-muted px-1.5 text-[10px]">{i+1}</span><span className="block">{t(`steps.${seat}.name`)}</span><span className="block font-normal normal-case tracking-normal">{t(`steps.${seat}.does`)}</span></th>)}</tr></thead>
  <tbody>{groups.flatMap(group=>[<tr key={`g-${group}`} className="bg-primary/5"><th colSpan={11} scope="colgroup" className="px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-primary">{group}</th></tr>,
   ...list.filter(row=>row.businessUnit===group).map(row=><tr key={row.id} className={`border-t border-border align-top ${row.waiting&&(row.figures?.blocking??0)>0?'bg-red-50/60 dark:bg-red-950/20':''}`}>
    <th scope="row" className="px-2 py-2 text-left font-normal"><Link href={`/rewards/${row.id}`} className="font-semibold hover:text-primary hover:underline">{row.company}</Link><span className="block text-xs text-muted-foreground">{row.headcount==null?'—':t('people',{count:row.headcount})}</span></th>
    <td className="px-2 py-2 text-right tabular-nums">{salary(row)}</td><td className="px-2 py-2 text-right tabular-nums">{bonus(row)}</td><td className="px-2 py-2 text-right">{flags(row)}</td>
    {STEPS.map((_,i)=><td key={i} className="px-1 py-2">{stepCell(row,i)}</td>)}<td className="px-2 py-2 text-right">{actions(row)}</td></tr>)])}</tbody></table></div>;};
 const list=(items:RewardApprovalsRow[])=><div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[52rem] text-sm">
  <thead><tr>{['company','stage','dueColumn','peopleColumn','salary','bonus','exceptions','blocking'].map(k=><th key={k} scope="col" className={`${th} ${['peopleColumn','salary','bonus','exceptions','blocking'].includes(k)?'text-right':'text-left'}`}>{t(k)}</th>)}<th scope="col" className={`${th} text-right`}>{t('action')}</th></tr></thead>
  <tbody className="divide-y divide-border">{items.map(row=>{const due=row.due&&row.stage!=='approved'?rewardHomeDue(row.due,board.today):null;return <tr key={row.id} className="align-top">
   <th scope="row" className="px-2 py-2 text-left font-normal"><Link href={`/rewards/${row.id}`} className="font-semibold hover:text-primary hover:underline">{row.company}</Link><span className="block text-xs text-muted-foreground">{row.businessUnit}</span></th>
   <td className="px-2 py-2"><HomePill tone={REWARD_HOME_STAGE_TONE[row.stage]}>{h(`stage.${row.stage}`)}</HomePill><span className="block text-xs text-muted-foreground">{t('stepOf',{step:STEP_NUMBER[row.stage]??1,steps:6})}</span></td>
   <td className="px-2 py-2">{due?<DuePill due={due} prefix={false}/>:<span className="text-muted-foreground">—</span>}</td>
   <td className="px-2 py-2 text-right tabular-nums">{row.headcount??'—'}</td><td className="px-2 py-2 text-right tabular-nums">{salary(row)}</td><td className="px-2 py-2 text-right tabular-nums">{bonus(row)}</td>
   <td className="px-2 py-2 text-right">{row.figures?.exceptions?<HomePill tone="exc">{row.figures.exceptions}</HomePill>:<span className="text-muted-foreground">0</span>}</td>
   <td className="px-2 py-2 text-right">{row.figures?.blocking?<HomePill tone="block">{row.figures.blocking}</HomePill>:<span className="text-muted-foreground">0</span>}</td>
   <td className="px-2 py-2 text-right">{actions(row)}</td></tr>;})}</tbody></table></div>;
 const show=(items:RewardApprovalsRow[])=>view==='list'?list(items):matrix(items);
 const companyChips=[...new Map(inBu.map(row=>[row.companyId,row])).values()].sort((a,b)=>a.company.localeCompare(b.company));
 return <div className="w-full space-y-5" data-reward-approvals>
  <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
   <div><h1 className="text-2xl font-semibold">{t('title')}</h1><p className="text-sm text-muted-foreground">{stepPhrase}</p></div>
   <div role="tablist" aria-label={t('viewLabel')} className="inline-flex rounded-lg border border-border p-0.5">{(['matrix','list'] as const).map(key=>
    <Link key={key} role="tab" aria-selected={view===key} href={href({view:key==='list'?'list':null})} className={`rounded-md px-3 py-1.5 text-sm font-medium ${view===key?'bg-primary text-primary-foreground':'text-muted-foreground hover:text-foreground'}`}>{t(`views.${key}`)}</Link>)}</div>
  </header>
  <ErrorBanner message={sp.error}/>
  {units.length>1&&<form className="space-y-1"><label className="block text-sm font-medium" htmlFor="approvals-bu">{t('businessUnit')}</label>
   {view==='list'&&<input type="hidden" name="view" value="list"/>}
   <select id="approvals-bu" name="bu" defaultValue={bu??''} className="h-9 rounded-md border border-border bg-background px-2 text-sm"><option value="">{t('allBusinessUnits')}</option>{units.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
   <button type="submit" className="ml-2 h-9 rounded-md border border-border px-3 text-sm">{t('apply')}</button></form>}
  {companyChips.length>1&&<nav aria-label={t('companies')} className="flex flex-wrap gap-2">
   <Link href={href({co:null})} aria-current={!co?'true':undefined} className={`rounded-full border px-3 py-1 text-sm ${!co?'border-primary bg-primary/5 font-semibold text-primary':'border-border hover:bg-accent'}`}>{t('allCompanies')}</Link>
   {companyChips.map(row=><Link key={row.companyId} href={href({co:row.companyId})} aria-current={co===row.companyId?'true':undefined} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${co===row.companyId?'border-primary bg-primary/5 font-semibold text-primary':'border-border hover:bg-accent'}`}>{row.company}{row.headcount!=null&&<span className="text-xs text-muted-foreground">{t('people',{count:row.headcount})}</span>}{(row.figures?.blocking??0)>0&&<span aria-label={t('blocking')} className="size-1.5 rounded-full bg-destructive"/>}</Link>)}
  </nav>}
  {board.cycle&&<p className="text-sm">{t('showing',{scope:co?rows[0]?.company??'':bu?units.find(([id])=>id===bu)?.[1]??'':t('allBusinessUnits'),count:new Set(rows.map(row=>row.companyId)).size,cycle:board.cycle.names.join(' · ')})}</p>}
  <section className="space-y-2"><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('waiting',{count:mine.length})}</h2>{mine.length?show(mine):<p className="rounded-md bg-muted/50 px-3 py-2 text-sm">{t('nothingWaiting')}</p>}</section>
  {rest.length>0&&<section className="space-y-2"><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('elsewhere',{count:rest.length})}</h2>{show(rest)}
   <p className="text-xs text-muted-foreground">{t('footnote')}</p></section>}
  {!board.rows.length&&<p className="text-sm text-muted-foreground">{t('empty')}</p>}
 </div>;
}
