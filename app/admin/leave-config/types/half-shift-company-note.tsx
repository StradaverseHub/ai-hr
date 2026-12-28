'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';

/**
 * c3d7050f: the note beside "Allow Full-Day Deduction for Half-Day Shifts". The company-wide setting (Special Setting >
 * Half-day deduction) already deducts a full day for every leave type in the companies it is on for, so HR is told how many
 * of the companies they manage have it on and where it is set. Either setting is enough: unticking the box here does not
 * switch the company setting off. Nothing is drawn when no such company has it on.
 */
export function HalfShiftCompanyNote({ companies, href }: { companies: number; href: string }) {
  const t = useTranslations('admin.leave');
  const tNav = useTranslations('nav');
  if (companies <= 0) return null;
  return (
    <p
      data-testid="half-shift-company-note"
      className="rounded-lg border border-sky-200 bg-sky-50/50 px-3 py-2 text-xs text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300"
    >
      {t('halfShiftCompanies', { count: companies })}{' '}
      <Link href={href} className="font-medium text-primary hover:underline">
        {tNav('leaveSpecialSetting')}
      </Link>
    </p>
  );
}
