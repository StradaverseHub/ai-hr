'use client';

import { useTranslations } from 'next-intl';
import { DAY_DASH, formatDays } from '@/lib/day-format';

/**
 * c507f512 Stage 2 — the three figures of Edit & Resubmit in one line: what can be applied for, what this application
 * takes, and what is left once it is approved. It counts nothing itself; `components/leave-duration-fields.tsx` passes the
 * figures of the service's own preview and summary. A figure HR hides, or one being counted again, reads a dash in the
 * same place, so the line never changes its size.
 */
export function LeaveFiguresStrip({ available, thisApplication, left, busy }: {
  available: number | null | undefined;
  thisApplication: number | null | undefined;
  left: number | null;
  busy: boolean;
}) {
  const t = useTranslations('leave');
  const tMe = useTranslations('me');
  const figures: [string, number | null | undefined][] = [
    [t('breakdown.field.available'), available],
    [t('resubmit.thisApplication'), thisApplication],
    [t('resubmit.leftAfter'), left],
  ];
  return (
    <dl data-testid="resubmit-figures" aria-live="polite" aria-busy={busy} className="grid grid-cols-3 gap-3 rounded-lg bg-muted/50 px-3 py-2.5">
      {figures.map(([label, value]) => (
        <div key={label} className="flex min-w-0 flex-col justify-between">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 truncate text-sm font-semibold tabular-nums text-foreground">
            {value == null ? DAY_DASH : tMe('leaveBalanceTable.daysValue', { value: formatDays(value) })}
          </dd>
        </div>
      ))}
    </dl>
  );
}
