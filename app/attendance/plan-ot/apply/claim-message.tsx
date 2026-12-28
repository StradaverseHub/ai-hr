'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useApplyDates } from './apply-dates';

/**
 * Board b0cdd1da — why Submit is off when OT Claimable Condition lets the employee claim no date of the range. It takes the place of
 * the sentence above Submit, whose height is reserved, so it moves nothing. It says yes or no and whom to ask; never the template,
 * its salary range or the reason. With a date left to apply for, the table's Check column says it for the others.
 */
export function ApplyClaimMessage({ onBehalf, children }: { onBehalf: boolean; children: ReactNode }) {
  const t = useTranslations('overtimeClaim.apply');
  const { items } = useApplyDates();
  const reasons = items.map(({ row }) => (row.check.state === 'blocked' ? row.check.reason : null));
  const claimBlocks = reasons.some((reason) => reason === 'notClaimable' || reason === 'leaveOnly');
  if (!claimBlocks || items.some((item) => item.selectable)) return children;
  const leaveOnly = reasons.includes('leaveOnly');
  return (
    <p role="status" className="text-xs font-medium text-red-700 dark:text-red-300" data-claim-message={leaveOnly ? 'leaveOnly' : 'none'}>
      {leaveOnly ? t(onBehalf ? 'leaveOnlyRangeBehalf' : 'leaveOnlyRange') : t(onBehalf ? 'noneBehalf' : 'none')}
      {leaveOnly && !onBehalf && <> <Link href="/leave/credit" className="font-medium underline underline-offset-2">{t('openMyLeave')}</Link></>}
    </p>
  );
}
