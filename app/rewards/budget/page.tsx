import Link from 'next/link';
import {Fragment,type ReactNode} from 'react';
import {notFound} from 'next/navigation';
import {getLocale,getTranslations} from 'next-intl/server';
import {scopedSession,getScopeIds} from '@/lib/scope';
import {requireModule} from '@/lib/authz';
import {dateTimeFormatter} from '@/lib/date-time-formatter';
import {rewardVisibleCompanies} from '@/packs/rewards/access-policy';
import {rewardBudget} from '@/packs/rewards/budget';
import {addRewardBudgetPlans,rewardBudgetBand,rewardBudgetCommonPools,rewardBudgetPoolTotal,rewardBudgetShare,rewardBudgetUsedTotal,
 type RewardBudgetBand,type RewardBudgetPlan,type RewardBudgetRow} from '@/packs/rewards/budget-model';
import {RewardDeskScopeBar} from './scope-bar';

type Search={bu?:string;co?:string;tab?:string};
const one=(value:unknown)=>typeof value==='string'&&value.length<=80?value:undefined;
const bandCls:Record<RewardBudgetBand,string>={
 warn:'bg-amber-500/15 text-amber-800 dark:text-amber-300',ok:'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
 exc:'bg-purple-500/15 text-purple-800 dark:text-purple-300',block:'bg-red-500/15 text-red-700 dark:text-red-300',
};
const th='px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground';

/** Reward Desk › Budget (board efe64e48, stage 4): v42 budAll, opened from Quick actions. Group Rewards, CTRO, Executive
 * Chairman and the PBP team. Every amount is an engine output of the company's own review, read set-based by
 * packs/rewards/budget.ts; the page lays them out and adds companies together (docs/adr/2026-11-30-reward-desk-offcycle-analytics-budget.md). */
export default async function RewardBudgetPage({searchParams}:{searchParams?:Promise<Search>}){
 await requireModule('rewards');const {s}=await scopedSession(),sp=(await searchParams)??{};
 const companies=await rewardVisibleCompanies(s),allowedIds=companies.map(c=>c.id),scopeIds=companies.some(c=>c.wholeGroup)?allowedIds:await getScopeIds(allowedIds);
 const [value,t,nav,locale]=await Promise.all([rewardBudget(s,scopeIds,{businessUnit:one(sp.bu)??null,company:one(sp.co)??null}),
  getTranslations('rewardDeskBudget'),getTranslations('nav'),getLocale()]);
 if(!value.allowed)notFound();
 const tab=sp.tab==='bonus'?'bonus':'salary';
 const tag=locale==='en'?'en-GB':locale;
 const currency=new Intl.NumberFormat(tag,{style:'currency',currency:'MYR',currencyDisplay:'code',minimumFractionDigits:2,maximumFractionDigits:2});
 const money=(cents:number)=>currency.format(cents/100);
 const pct=(share:number|null,digits=1)=>share===null?'—':new Intl.NumberFormat(tag,{style:'percent',minimumFractionDigits:digits,maximumFractionDigits:digits}).format(share);
 const bp=(points:number)=>new Intl.NumberFormat(tag,{style:'percent',maximumFractionDigits:2}).format(points/10000);
 const longDate=(iso:string)=>dateTimeFormatter(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`));
 const query=Object.fromEntries((['bu','co','tab'] as const).flatMap(key=>{const v=one(sp[key]);return v?[[key,v]]:[];}));
 const tabHref=(next:'salary'|'bonus')=>{const q=new URLSearchParams(query);if(next==='bonus')q.set('tab','bonus');else q.delete('tab');const text=q.toString();return text?`/rewards/budget?${text}`:'/rewards/budget';};

 const rows=value.rows,hRows=rows.filter(r=>r.h);
 const S=addRewardBudgetPlans(rows.map(r=>r.standard)),H=addRewardBudgetPlans(hRows.map(r=>r.h!));
 const picked=value.businessUnit?value.businessUnits.find(b=>b.id===value.businessUnit)?.label??null:null;
 const shownCompanies=value.company?value.companies.filter(c=>c.id===value.company):value.companies;
 const showing=[t('showing',{scope:picked??(value.businessUnits.length===1?value.businessUnits[0].label:t('allBusinessUnits'))}),
  t('companyCount',{count:shownCompanies.length}),value.cycle&&t('yearEndReview',{cycle:value.cycle}),value.snapshot&&t('dataAsAt',{date:longDate(value.snapshot)})].filter(Boolean).join(' · ');
 const subtitle=shownCompanies.length===1?shownCompanies[0].label:t('combined',{companies:shownCompanies.map(c=>c.label).join(' · ')});
 const perMonth=t('perMonth');
 const sPools=rewardBudgetCommonPools(rows.map(r=>r.standardPoolBp)),hPools=rewardBudgetCommonPools(hRows.map(r=>r.hPoolBp));
 const planHeading=(plan:'standard'|'h',pools:[number,number,number]|null)=>pools?t(plan==='standard'?'standardPlanBudget':'hPlanBudgetPercents',{merit:bp(pools[0]),promotion:bp(pools[1]),special:bp(pools[2])}):t(plan==='standard'?'standardPlan':'hPlanBudget');
 const capBp=rewardBudgetCommonPools(rows.map(r=>[r.poolCapBp,r.underUseBp,0]))?.[0]??null;

 const kpi=(key:string,label:string,main:ReactNode,detail:string,over:boolean)=><div key={key} className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card p-4" data-testid={`budget-kpi-${key}`}>
  <span className="text-xs font-semibold text-muted-foreground">{label}</span>
  <span className={`text-2xl font-semibold tabular-nums ${over?'text-red-700 dark:text-red-400':''}`}>{main}</span>
  <span className="text-xs text-muted-foreground">{detail}</span></div>;
 const bonusBandOf=(plan:RewardBudgetPlan,list:RewardBudgetRow[])=>rewardBudgetBand(plan.bonusUsedCents,plan.bonusPoolCents,list[0]?.underUseBp??8000,list[0]?.poolCapBp??10000,list.length===1&&list[0].exempt);
 const sOver=rewardBudgetUsedTotal(S)>rewardBudgetPoolTotal(S),hOver=rewardBudgetUsedTotal(H)>rewardBudgetPoolTotal(H);
 const kpis=<div className="grid gap-3 md:grid-cols-3">
  {kpi('salary',t('kpiSalary'),pct(rewardBudgetShare(rewardBudgetUsedTotal(S),S.payrollCents),2),t('kpiSalaryDetail',{pool:pct(rewardBudgetShare(rewardBudgetPoolTotal(S),S.payrollCents),0),amount:money(rewardBudgetUsedTotal(S))+perMonth}),sOver)}
  {kpi('bonus',t('kpiBonus'),pct(rewardBudgetShare(S.bonusUsedCents,S.bonusPoolCents)),t('kpiBonusDetail',{used:money(S.bonusUsedCents),pool:money(S.bonusPoolCents)}),!!capBp&&S.bonusUsedCents*10000>S.bonusPoolCents*capBp)}
  {hRows.length>0&&kpi('h',t('kpiH'),<>{pct(rewardBudgetShare(rewardBudgetUsedTotal(H),H.payrollCents),2)} <small className="text-xs font-normal text-muted-foreground">{t('increaseWord')}</small> · {pct(rewardBudgetShare(H.bonusUsedCents,H.bonusPoolCents))} <small className="text-xs font-normal text-muted-foreground">{t('bonusWord')}</small></>,
   t('kpiHDetail',{companies:hRows.length,staff:H.people}),hOver)}
 </div>;

 const companyCell=(r:RewardBudgetRow)=><td className="px-3 py-2.5 align-top">
  <Link href={`/rewards/${r.unitId}`} prefetch={false} className="font-semibold text-primary hover:underline">{r.company}</Link>
  {r.exempt&&<span title={t('exemptTitle')} className="ml-2 rounded-full bg-purple-500/15 px-2 py-0.5 text-[10px] font-semibold text-purple-800 dark:text-purple-300">{t('exempt')}</span>}
  <div className="text-xs text-muted-foreground">{r.businessUnit}</div></td>;
 const label=(text:string)=><td className="px-3 py-2.5 font-semibold">{text}</td>;
 const salaryCell=(used:number,pool:number,payroll:number,bold=false)=><td className="px-3 py-2.5 text-right tabular-nums">
  <span className={`${used>pool?'font-bold text-red-700 dark:text-red-400':bold?'font-semibold':''}`}>{pct(rewardBudgetShare(used,payroll),2)}</span>
  <span className="block text-xs text-muted-foreground">{money(used)}</span></td>;
 const salaryRow=(key:string,head:ReactNode,plan:RewardBudgetPlan,total=false)=><tr key={key} className={total?'border-t-2 border-border font-semibold':'border-t border-border'}>
  {head}<td className="px-3 py-2.5 text-right tabular-nums">{money(plan.payrollCents)}</td>
  {[0,1,2].map(i=><Fragment key={i}>{salaryCell(plan.used[i],plan.pools[i],plan.payrollCents)}</Fragment>)}
  {salaryCell(rewardBudgetUsedTotal(plan),rewardBudgetPoolTotal(plan),plan.payrollCents,true)}</tr>;
 const bonusRow=(key:string,head:ReactNode,plan:RewardBudgetPlan,band:RewardBudgetBand,total=false)=>{const adj=plan.increasesCents-plan.reductionsCents;
  return <tr key={key} className={total?'border-t-2 border-border font-semibold':'border-t border-border'}>{head}
   <td className="px-3 py-2.5 text-right tabular-nums">{money(plan.bonusPoolCents)}</td>
   <td className="px-3 py-2.5 text-right tabular-nums">{money(plan.standardBonusCents)}</td>
   <td className="px-3 py-2.5 text-right tabular-nums">{adj?`${adj>0?'+':'−'}${money(Math.abs(adj))}`:<span className="text-muted-foreground">—</span>}</td>
   <td className="px-3 py-2.5 text-right tabular-nums">{plan.lumpCents?money(plan.lumpCents):<span className="text-muted-foreground">—</span>}</td>
   <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{money(plan.bonusUsedCents)}</td>
   <td className="px-3 py-2.5 text-right"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${bandCls[band]}`}>{pct(rewardBudgetShare(plan.bonusUsedCents,plan.bonusPoolCents))}</span></td></tr>;};
 const block=(text:string,span:number)=><tr className="border-t border-border bg-muted/40"><td colSpan={span} className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{text}</td></tr>;
 const salaryTable=<table className="w-full min-w-[46rem] text-sm" data-testid="budget-salary-table"><thead className="bg-muted/50 text-left"><tr>
   <th scope="col" className={th}>{t('company')}</th>{(['eligiblePayroll','merit','promotion','special','total'] as const).map(k=><th key={k} scope="col" className={`${th} text-right`}>{t(k)}</th>)}</tr></thead>
  <tbody>{block(planHeading('standard',sPools),6)}{rows.map(r=>salaryRow(r.unitId,companyCell(r),r.standard))}
   {rows.length>1&&salaryRow('s-total',label(t('standardTotal')),S,true)}
   {hRows.length>0&&<>{block(planHeading('h',hPools),6)}{hRows.map(r=>salaryRow(`h-${r.unitId}`,companyCell(r),r.h!))}
    {hRows.length>1&&salaryRow('h-total',label(t('hTotal')),H,true)}</>}</tbody></table>;
 const bonusTable=<table className="w-full min-w-[46rem] text-sm" data-testid="budget-bonus-table"><thead className="bg-muted/50 text-left"><tr>
   <th scope="col" className={th}>{t('company')}</th>{(['bonusPool','standardBonus','individualAdj','lumpSum','utilised','ofPool'] as const).map(k=><th key={k} scope="col" className={`${th} text-right`}>{t(k)}</th>)}</tr></thead>
  <tbody>{block(t('standardPlan'),7)}{rows.map(r=>bonusRow(r.unitId,companyCell(r),r.standard,bonusBandOf(r.standard,[r])))}
   {rows.length>1&&bonusRow('s-total',label(t('standardTotal')),S,bonusBandOf(S,rows),true)}
   {hRows.length>0&&<>{block(t('hPlanPool'),7)}{hRows.map(r=>bonusRow(`h-${r.unitId}`,companyCell(r),r.h!,bonusBandOf(r.h!,[r])))}
    {hRows.length>1&&bonusRow('h-total',label(t('hTotal')),H,bonusBandOf(H,hRows),true)}</>}</tbody></table>;

 return <div className="w-full space-y-5">
  <header className="space-y-1 border-b border-border pb-4"><h1 className="text-2xl font-semibold tracking-tight">{nav('rewardDeskBudget')}</h1>
   {shownCompanies.length>0&&<p className="text-sm text-muted-foreground" data-testid="budget-subtitle">{subtitle}</p>}</header>
  <RewardDeskScopeBar path="/rewards/budget" query={query} units={value.businessUnits} unit={value.businessUnit} companies={value.companies} company={value.company} showing={showing}
   labels={{businessUnit:t('businessUnit'),allBusinessUnits:t('allBusinessUnits'),allCompanies:t('allCompanies'),companies:t('companies'),
    options:value.businessUnits.map(b=>t('businessUnitOption',{label:b.label,count:b.companies})),people:value.companies.map(c=>c.people===null?null:t('people',{count:c.people}))}}/>
  {value.withheld.map(w=><p key={`${w.company}-${w.reason}`} role="status" className="text-sm text-muted-foreground">{t(w.reason==='uploaded'?'withheldUploaded':'withheldRestricted',{company:w.company})}</p>)}
  {value.preparing.map(p=><p key={p.unitId} role="status" className="text-sm text-muted-foreground">{p.expectedRelease?t('preparingOn',{company:p.company,date:longDate(p.expectedRelease)}):t('preparing',{company:p.company})}</p>)}
  {!rows.length?<p role="status" className="rounded-xl border border-border p-5 text-sm text-muted-foreground">{t('empty')}</p>:<>
   {kpis}
   <nav aria-label={t('view')} className="inline-flex rounded-lg border border-border bg-card p-0.5 text-sm">
    {(['salary','bonus'] as const).map(key=><Link key={key} href={tabHref(key)} aria-current={tab===key?'page':undefined} prefetch={false}
     className={`inline-flex min-h-8 items-center rounded-md px-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${tab===key?'bg-primary text-primary-foreground':'text-muted-foreground hover:text-foreground'}`}>{t(key)}</Link>)}
   </nav>
   <div className="overflow-x-auto rounded-xl border border-border bg-card">{tab==='salary'?salaryTable:bonusTable}</div>
   <p className="text-xs text-muted-foreground">{tab==='salary'?t('salaryNote'):t('bonusNote',{cap:capBp===null?t('ownCap'):bp(capBp)})}</p>
  </>}
 </div>;
}
