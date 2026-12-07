'use client';
import {Fragment,type ReactNode} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import {theadCls,tbodyCls} from '@/components/ui';
import {useReviewDesk} from '../desk/review-desk';
import {deskMoney} from '../desk/salary-increase-table';
import {UnitLumpSum,type UnitLumpValue} from '../lump-sum';
import type {DeskPlanBudget} from '../desk/desk-model';

/**
 * a96e7457 — the Team Review detail tables, Standard and JG H side by side. Every figure is the canonical calculated
 * budget the server put in the review desk summary (deskSummary), the same state the summary tiles read, so tiles and
 * tables agree before and after each save. Nothing is calculated here beyond adding the three category amounts for the
 * Total row (as the tiles do) and showing shares of a pool.
 */
const PLANS=['standard','h'] as const;
type Plan=typeof PLANS[number];
const cellCls='px-3 py-2 text-right tabular-nums';
const headCls='px-3 py-2 font-medium';

/** A share of a pool for display; "—" when there is no pool, and never "-0.0%". */
export function poolShare(part:number,whole:number,locale:string,digits=1){
 if(!(whole>0))return '—';
 const value=part/whole,scale=10**(digits+2);
 return new Intl.NumberFormat(locale,{style:'percent',minimumFractionDigits:digits,maximumFractionDigits:digits}).format(Math.round(value*scale)===0?0:value);
}

function GroupedHead({first,columns}:{first:string;columns:string[]}){
 const r=useTranslations('rewards');
 return <thead className={theadCls}>
  <tr><th scope="col" rowSpan={2} className={`${headCls} text-left align-bottom`}>{first}</th>
   {PLANS.map(plan=><th key={plan} scope="colgroup" colSpan={columns.length} className={`${headCls} border-l border-border text-center`}>{r(plan)}</th>)}</tr>
  <tr>{PLANS.flatMap(plan=>columns.map((label,i)=><th key={`${plan}-${i}`} scope="col" className={`${headCls} text-right ${i===0?'border-l border-border':''}`}>{label}</th>))}</tr>
 </thead>;
}

/** Narrow screens scroll the table sideways inside its frame; the page itself never scrolls horizontally. */
function Scroll({children}:{children:ReactNode}){
 return <div className="overflow-x-auto rounded-lg border border-border">{children}</div>;
}

/** Salary increase detail: Merit, Promotion, Special adjustment and Total, each plan's used / pool, headcount and % used. */
export function SalaryDetailTable(){
 const {summary}=useReviewDesk();
 const t=useTranslations('rewardTeamReview'),locale=useLocale();
 const parts=['merit','promotion','special'] as const;
 const cells=(plan:DeskPlanBudget,index:number|null)=>{
  const used=index==null?plan.salaryUsedCents:plan.used?.[index]??0,pool=index==null?plan.salaryPoolCents:plan.pools?.[index]??0;
  const people=index==null?plan.totalPeople:plan.categoryPeople?.[index];
  const over=used>pool;
  return [<td key="amount" className={`${cellCls} border-l border-border whitespace-nowrap ${over?'font-semibold text-destructive':''}`}>{t('salary.usedPool',{used:deskMoney(used,locale),pool:deskMoney(pool,locale)})}</td>,
   <td key="hc" className={cellCls}>{people??'—'}</td>,
   <td key="share" className={`${cellCls} ${over?'font-semibold text-destructive':''}`}>{poolShare(used,pool,locale,2)}</td>];
 };
 return <Scroll><table className="w-full min-w-[44rem] text-sm" data-salary-detail>
  <caption className="sr-only">{t('salary.title')}</caption>
  <GroupedHead first={t('salary.category')} columns={[t('salary.usedOfPool'),t('salary.headcount'),t('salary.used')]}/>
  <tbody className={tbodyCls}>{parts.map((part,i)=><tr key={part}><th scope="row" className="px-3 py-2 text-left font-normal">{t(`salary.${part}`)}</th>{PLANS.map(plan=><Fragment key={plan}>{cells(summary.plans[plan],i)}</Fragment>)}</tr>)}</tbody>
  <tfoot className="border-t border-border bg-muted/30 font-semibold"><tr><th scope="row" className="px-3 py-2 text-left">{t('salary.total')}</th>{PLANS.map(plan=><Fragment key={plan}>{cells(summary.plans[plan],null)}</Fragment>)}</tr></tfoot>
 </table></Scroll>;
}

/** Bonus detail · Utilisation by type: Standard bonus, Lump sum and Total (251eb59b rev 2). Standard bonus is the bonus
 *  actually recommended, so it includes any individual increase or reduction (still flagged on the person) and the three
 *  rows add up: the calculated budget's standard bonus plus increases minus reductions, the tile's bonus use less the lump
 *  sum. Only that sum is formed here; every amount is the calculated budget's. */
export function BonusTypeTable(){
 const {summary}=useReviewDesk();
 const t=useTranslations('rewardTeamReview'),r=useTranslations('rewards'),locale=useLocale();
 const amount=(b:DeskPlanBudget,key:'bonus'|'lump')=>{const x=b.bonusByType;if(!x)return 0;return key==='lump'?x.lumpCents:x.standardBonusCents+x.increasesCents-x.reductionsCents;};
 const rows:{key:'bonus'|'lump';label:string;count:'eligible'|'lump'}[]=[{key:'bonus',label:r('standardBonusCents'),count:'eligible'},{key:'lump',label:r('lumpCents'),count:'lump'}];
 const restricted=PLANS.some(plan=>!summary.plans[plan].bonusCounts);
 return <section className="space-y-2" aria-labelledby="bonus-by-type"><h4 id="bonus-by-type" className="text-sm font-semibold">{t('bonus.byType')}</h4>
  <Scroll><table className="w-full min-w-[44rem] text-sm" data-bonus-by-type>
   <caption className="sr-only">{t('bonus.byType')}</caption>
   <GroupedHead first={t('bonus.type')} columns={[t('bonus.amount'),t('salary.headcount'),t('bonus.share')]}/>
   <tbody className={tbodyCls}>{rows.map(row=><tr key={row.key}><th scope="row" className="px-3 py-2 text-left font-normal">{row.label}</th>{PLANS.map(plan=>{
    const b=summary.plans[plan],value=amount(b,row.key);
    return <Fragment key={plan}>{[<td key="amount" className={`${cellCls} border-l border-border whitespace-nowrap`}>{deskMoney(value,locale)}</td>,<td key="hc" className={cellCls}>{b.bonusCounts?.[row.count]??'—'}</td>,<td key="share" className={cellCls}>{poolShare(value,b.bonusPoolCents,locale)}</td>]}</Fragment>;
   })}</tr>)}</tbody>
   <tfoot className="border-t border-border bg-muted/30 font-semibold"><tr><th scope="row" className="px-3 py-2 text-left">{t('bonus.total')}</th>{PLANS.map(plan=>{
    const b=summary.plans[plan],over=b.bonusUsedCents>b.bonusPoolCents;
    return <Fragment key={plan}>{[<td key="amount" className={`${cellCls} border-l border-border whitespace-nowrap ${over?'text-destructive':''}`}>{deskMoney(b.bonusUsedCents,locale)}</td>,<td key="hc" className={cellCls}/>,<td key="share" className={`${cellCls} ${over?'text-destructive':''}`}>{poolShare(b.bonusUsedCents,b.bonusPoolCents,locale)}</td>]}</Fragment>;
   })}</tr></tfoot>
  </table></Scroll>
  {restricted&&<p className="text-xs text-muted-foreground">{r('bonusPresentation.restrictedCount')}</p>}
 </section>;
}

/** The PAT inputs of the pool, from the review projection. Null where the projection withholds PAT from this viewer. */
export type PoolPat={targetCents:number;actualCents:number;achievementBp:number;poolMultiplierBp:number}|null;

/** Bonus detail · How the pool is built. The page renders it only for Group Rewards, the CTRO and the Executive Chairman. */
export function BonusPoolTable({pat,targetMonthsBp}:{pat:PoolPat;targetMonthsBp:number}){
 const {summary}=useReviewDesk();
 const t=useTranslations('rewardTeamReview'),r=useTranslations('rewards'),locale=useLocale();
 const decimal=(bp:number)=>new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2}).format(bp/10000);
 const same=(value:string)=>({standard:value,h:value});
 const per=(pick:(plan:DeskPlanBudget)=>string)=>({standard:pick(summary.plans.standard),h:pick(summary.plans.h)});
 const rows:[string,Record<Plan,string>,boolean?][]=[
  [t('bonus.pool.targetPat'),same(pat?deskMoney(pat.targetCents,locale):'—')],
  [t('bonus.pool.actualPat'),same(pat?deskMoney(pat.actualCents,locale):'—')],
  [t('bonus.pool.achievement'),same(pat?poolShare(pat.achievementBp,10000,locale):'—')],
  [t('bonus.pool.targetMonths'),same(decimal(targetMonthsBp))],
  [t('bonus.pool.multiplier'),same(pat?decimal(pat.poolMultiplierBp):'—')],
  [t('bonus.pool.eligiblePayroll'),per(b=>deskMoney(b.bonusPayrollCents??0,locale))],
  [t('bonus.pool.bonusPool'),per(b=>deskMoney(b.bonusPoolCents,locale))],
  [t('bonus.pool.used'),per(b=>deskMoney(b.bonusUsedCents,locale))],
  [t('bonus.pool.balance'),per(b=>deskMoney(b.balanceCents??b.bonusPoolCents-b.bonusUsedCents,locale)),true],
 ];
 return <section className="space-y-2" aria-labelledby="bonus-pool-built" data-pool-built><h4 id="bonus-pool-built" className="text-sm font-semibold">{t('bonus.pool.title')}</h4>
  <Scroll><table className="w-full min-w-[32rem] text-sm">
   <caption className="sr-only">{t('bonus.pool.title')}</caption>
   <thead className={theadCls}><tr><th scope="col" className={`${headCls} text-left`}>{t('bonus.pool.column')}</th>{PLANS.map(plan=><th key={plan} scope="col" className={`${headCls} text-right`}>{r(plan)}</th>)}</tr></thead>
   <tbody className={tbodyCls}>{rows.map(([label,values,balance])=><tr key={label}><th scope="row" className="px-3 py-2 text-left font-normal">{label}</th>{PLANS.map(plan=>{
    const negative=balance&&(summary.plans[plan].balanceCents??0)<0;
    return <td key={plan} className={`${cellCls} whitespace-nowrap ${negative?'font-semibold text-destructive':''}`}>{values[plan]}</td>;
   })}</tr>)}</tbody>
  </table></Scroll>
  {!pat&&<p className="text-xs text-muted-foreground">{t('bonus.pool.patHidden')}</p>}
 </section>;
}

/** The company lump-sum choices opened from the Lump sum tile, always on the review's current revision (a saved cell
 *  moves the revision on without reloading the page). The lump-sum owner (UnitLumpSum, setRewardUnitLump) decides. */
export function TileLumpSum({value}:{value:Omit<UnitLumpValue,'revision'>}){
 const {revision}=useReviewDesk();
 const t=useTranslations('rewardTeamReview');
 return <div className="space-y-3"><h3 className="font-semibold">{t('bonus.changeLump')}</h3><UnitLumpSum key={revision} value={{...value,revision}}/></div>;
}
