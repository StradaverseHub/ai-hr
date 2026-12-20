'use client';
import type {ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import {SalaryDetailTable} from './detail-tables';

/**
 * 251eb59b rev 2 — the contents of the two tile details (desk/summary-tiles.tsx TileDetail owns the "+" / "−" disclosure,
 * the section ids and the open state). The used / pool headline figures are the tile's own bars, so they are not repeated.
 */

/** Salary increase detail: one table with the Standard and JG H plans side by side, then the merit matrix (closed). */
export function SalaryDetail({matrix}:{matrix:ReactNode}){
 const t=useTranslations('rewardTeamReview');
 return <>
  <SalaryDetailTable/>
  <details className="group/matrix rounded-lg border border-border"><summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
   <h4 className="text-sm font-semibold">{t('salary.matrix')}</h4>
   <span aria-hidden className="ml-auto inline-flex size-6 items-center justify-center rounded-md border border-border text-sm group-open/matrix:hidden">+</span>
   <span aria-hidden className="ml-auto hidden size-6 items-center justify-center rounded-md border border-border text-sm group-open/matrix:inline-flex">−</span>
  </summary><div className="border-t border-border p-4">{matrix}</div></details>
 </>;
}

/** Bonus detail: utilisation by type, branch factors where they apply and, for Group Rewards, the CTRO and EC, how the
 *  pool is built (server content). */
export function BonusDetail({children}:{children:ReactNode}){
 return <>{children}</>;
}
