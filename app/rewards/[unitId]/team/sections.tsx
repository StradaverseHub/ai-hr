'use client';
import type {ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import {SalaryDetailTable} from './detail-tables';

/**
 * a96e7457 — a detail section below People, closed by default: the section name and an expand control only. The used /
 * pool headline figures live on the summary tiles at the top, so they are not repeated here.
 */
function SectionShell({id,title,open,children}:{id:string;title:string;open:boolean;children:ReactNode}){
 return <details id={id} open={open} className="group scroll-mt-6 rounded-lg border border-border">
  <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
   <h2 className="text-lg font-semibold">{title}</h2>
   <span aria-hidden className="ml-auto inline-flex size-7 items-center justify-center rounded-md border border-border text-base group-open:hidden">+</span>
   <span aria-hidden className="ml-auto hidden size-7 items-center justify-center rounded-md border border-border text-base group-open:inline-flex">−</span>
  </summary>
  <div className="space-y-4 border-t border-border p-4">{children}</div>
 </details>;
}

/** Salary increase detail: one table with the Standard and JG H plans side by side, then the merit matrix (closed). */
export function SalarySection({matrix,open=false}:{matrix:ReactNode;open?:boolean}){
 const t=useTranslations('rewardTeamReview');
 return <SectionShell id="salary-increase" title={t('salary.title')} open={open}>
  <SalaryDetailTable/>
  <details className="group/matrix rounded-lg border border-border"><summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
   <h3 className="text-sm font-semibold">{t('salary.matrix')}</h3>
   <span aria-hidden className="ml-auto inline-flex size-6 items-center justify-center rounded-md border border-border text-sm group-open/matrix:hidden">+</span>
   <span aria-hidden className="ml-auto hidden size-6 items-center justify-center rounded-md border border-border text-sm group-open/matrix:inline-flex">−</span>
  </summary><div className="border-t border-border p-4">{matrix}</div></details>
 </SectionShell>;
}

/** Bonus detail: utilisation by type, branch factors where they apply and, for Group Rewards, the CTRO and EC, how the
 *  pool is built (server content), with no further headings. */
export function BonusSection({children,open=false}:{children:ReactNode;open?:boolean}){
 const t=useTranslations('rewardTeamReview');
 return <SectionShell id="bonus" title={t('bonus.title')} open={open}>{children}</SectionShell>;
}
