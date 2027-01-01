import Link from 'next/link';
import {useTranslations} from 'next-intl';
import type {OvertimeNotSentRow} from '@/lib/attendance-pay-results';

/** Board 77cc26d7 — approved overtime that is in no payroll, before a payroll is processed or closed. A warning only: nothing waits
 * for it. `rows` null: the check itself failed. */
export function OvertimeNotSent({rows, closing = false}: {rows: readonly OvertimeNotSentRow[] | null; closing?: boolean}) {
  const t = useTranslations('attendance.payResults.warning');
  if (rows && !rows.length) return null;
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400" data-overtime-not-sent={rows ? rows.length : 'failed'}>
      {rows === null ? <p>{t('failed')}</p> : (
        <>
          <p className="font-medium">⚠ {t('title')}</p>
          <p className="mt-0.5 text-xs">{t(closing ? 'bodyClosing' : 'body')}</p>
          <ul className="mt-1 space-y-0.5 text-xs">
            {rows.map((row) => (
              <li key={row.companyId}>{t('company', {company: row.company, employees: row.employees, days: row.days})}
                {row.href && <>{' '}<Link href={row.href} className="font-medium underline underline-offset-2">{t('open')}</Link></>}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
