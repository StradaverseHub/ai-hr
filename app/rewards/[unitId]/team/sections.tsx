'use client';
import type {ReactNode} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import {formatMoney} from '@/lib/money';
import {useReviewDesk} from '../desk/review-desk';
import type {DeskPlanBudget} from '../desk/desk-model';

const money=(cents:number,locale:string)=>formatMoney(cents===0?0:cents/100,'MYR',locale);
const share=(part:number,whole:number,locale:string,digits=2)=>whole>0?new Intl.NumberFormat(locale,{style:'percent',minimumFractionDigits:digits,maximumFractionDigits:digits}).format(part/whole):'—';

/** v42 numbered section heading ("1 Salary increase") with its headline figures and the +/− toggle. */
function SectionShell({id,number,title,headline,open,children}:{id:string;number:number;title:string;headline:ReactNode;open:boolean;children:ReactNode}){
 return <details id={id} open={open} className="group scroll-mt-6">
  <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 py-2 [&::-webkit-details-marker]:hidden">
   <span aria-hidden className="inline-flex size-6 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">{number}</span>
   <h2 className="text-lg font-semibold">{title}</h2>
   <span className="flex flex-wrap items-baseline gap-3 text-sm text-muted-foreground">{headline}</span>
   <span aria-hidden className="ml-auto inline-flex size-7 items-center justify-center rounded-md border border-border text-base group-open:hidden">+</span>
   <span aria-hidden className="ml-auto hidden size-7 items-center justify-center rounded-md border border-border text-base group-open:inline-flex">−</span>
  </summary>
  <div className="pt-2">{children}</div>
 </details>;
}

function PlanCard({label,plan}:{label:string;plan:DeskPlanBudget}){
 const t=useTranslations('rewardTeamReview'),locale=useLocale();
 const used=plan.used??[0,0,0],pools=plan.pools??[0,0,0],over=used.some((u,i)=>u>pools[i]);
 const parts=['merit','promotion','special'] as const;
 return <div className="min-w-0 space-y-2 rounded-lg border border-border p-4">
  <div className="flex items-start justify-between gap-2"><h3 className="font-semibold">{label}</h3>
   {over&&<span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300">{t('salary.overCategory')}</span>}</div>
  <p className="text-xs text-muted-foreground">{t('salary.planPeople',{count:plan.people??0,payroll:money(plan.payrollCents??0,locale)})}</p>
  <p><strong className={`text-2xl tabular-nums ${over?'text-destructive':''}`}>{share(plan.salaryUsedCents,plan.salaryPoolCents,locale)}</strong> <span className="text-sm text-muted-foreground">{t('salary.ofBudgetUsed')}</span></p>
  <p className="flex flex-wrap justify-between gap-2 text-xs tabular-nums text-muted-foreground"><span>{t('salary.usedOf',{used:money(plan.salaryUsedCents,locale),pool:money(plan.salaryPoolCents,locale)})}</span>
   <span className={plan.salaryPoolCents-plan.salaryUsedCents<0?'font-semibold text-destructive':''}>{t(plan.salaryPoolCents-plan.salaryUsedCents<0?'salary.over':'salary.left',{amount:money(Math.abs(plan.salaryPoolCents-plan.salaryUsedCents),locale)})}</span></p>
  <table className="w-full text-xs"><thead className="text-muted-foreground"><tr><th scope="col" className="py-1 text-left font-semibold uppercase tracking-wide">{t('salary.category')}</th><th scope="col" className="py-1 text-right font-semibold uppercase tracking-wide">{t('salary.amount')}</th><th scope="col" className="py-1 text-right font-semibold uppercase tracking-wide">{t('salary.hc')}</th><th scope="col" className="py-1 text-right font-semibold uppercase tracking-wide">{t('salary.used')}</th></tr></thead>
   <tbody className="divide-y divide-border">{parts.map((part,i)=><tr key={part}><th scope="row" className="py-1.5 text-left font-normal">{t(`salary.${part}`)}</th>
    <td className="py-1.5 text-right tabular-nums">{money(used[i],locale)}<span className="block text-muted-foreground">{t('salary.ofPool',{pool:money(pools[i],locale)})}</span></td>
    <td className="py-1.5 text-right tabular-nums">{plan.categoryPeople?.[i]??0}</td>
    <td className={`py-1.5 text-right font-semibold tabular-nums ${used[i]>pools[i]?'text-destructive':''}`}>{share(used[i],pools[i],locale)}</td></tr>)}</tbody>
   <tfoot className="border-t border-border font-semibold"><tr><th scope="row" className="py-1.5 text-left">{t('salary.total')}</th><td className="py-1.5 text-right tabular-nums">{money(plan.salaryUsedCents,locale)}</td><td/><td className="py-1.5 text-right tabular-nums">{share(plan.salaryUsedCents,plan.salaryPoolCents,locale)}</td></tr></tfoot></table>
 </div>;
}

/** Section 1 · Salary increase: the Standard and JG H plan pools (budget used, by category) and the merit matrix. Live:
 *  the figures follow every saved cell (the server's recalculated budgets). */
export function SalarySection({matrix,open=false}:{matrix:ReactNode;open?:boolean}){
 const {summary}=useReviewDesk();
 const t=useTranslations('rewardTeamReview'),r=useTranslations('rewards'),locale=useLocale();
 const hasH=(summary.plans.h.payrollCents??0)>0||summary.plans.h.salaryPoolCents>0;
 const pct=(plan:DeskPlanBudget)=>share(plan.salaryUsedCents,plan.payrollCents??0,locale);
 return <SectionShell id="salary-increase" number={1} title={t('salary.title')} open={open}
  headline={<>{(['standard',...(hasH?['h' as const]:[])] as const).map(plan=><span key={plan}>{r(plan==='h'?'h':'standard')} <strong className="text-base text-foreground tabular-nums">{pct(summary.plans[plan])}</strong></span>)}</>}>
  <div className="grid gap-3 lg:grid-cols-2"><PlanCard label={r('standard')} plan={summary.plans.standard}/>{hasH&&<PlanCard label={r('h')} plan={summary.plans.h}/>}</div>
  <details className="mt-3 rounded-lg border border-border"><summary className="cursor-pointer px-4 py-2 text-sm font-semibold">{t('salary.matrix')}</summary><div className="border-t border-border p-4">{matrix}</div></details>
 </SectionShell>;
}

/** Section 2 · Bonus: headline use per plan (live), then the pools, use by type and the lump-sum box (server content). */
export function BonusSection({children,open=false}:{children:ReactNode;open?:boolean}){
 const {summary}=useReviewDesk();
 const t=useTranslations('rewardTeamReview'),r=useTranslations('rewards'),locale=useLocale();
 const hasH=summary.plans.h.bonusPoolCents>0;
 return <SectionShell id="bonus" number={2} title={t('bonus.title')} open={open}
  headline={<>{(['standard',...(hasH?['h' as const]:[])] as const).map(plan=><span key={plan}>{r(plan==='h'?'h':'standard')} <strong className="text-base text-foreground tabular-nums">{share(summary.plans[plan].bonusUsedCents,summary.plans[plan].bonusPoolCents,locale,1)}</strong></span>)}</>}>
  {children}
 </SectionShell>;
}
