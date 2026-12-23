import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { formatDmy } from '@/lib/date-display';
import type { myOvertimePlanCounts } from '@/packs/attendance/service';

/**
 * Board 9f7e15ef — applications dated after the To date are said, not hidden. The page opens on a range that ends with
 * this month, and overtime is often applied for before the month it falls in.
 *
 * `counts` is the one count read for the dates after To (packs/attendance myOvertimePlanCounts), or an empty list when
 * the range ends before today. "Show them" moves To to the latest of those dates.
 */
export async function LaterApplications({ to, counts, hrefTo }: {
  to: string | undefined;
  counts: Awaited<ReturnType<typeof myOvertimePlanCounts>>;
  hrefTo: (latest: string) => string;
}) {
  const count = counts.reduce((n, c) => n + c.count, 0);
  const latest = counts.reduce<string | null>((max, c) => (c.latestDate && (!max || c.latestDate > max) ? c.latestDate : max), null);
  if (!to || count === 0 || !latest) return null;
  const t = await getTranslations('me');
  return (
    <p
      role="status"
      data-later-applications={count}
      className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
    >
      {t('otLaterApplications', { count, date: formatDmy(to) })}{' '}
      <Link href={hrefTo(latest)} className="font-medium text-primary underline-offset-2 hover:underline">
        {t('otLaterShow')}
      </Link>
    </p>
  );
}
