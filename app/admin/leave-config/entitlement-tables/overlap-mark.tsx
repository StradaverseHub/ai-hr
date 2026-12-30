/**
 * 1472380d: the "Overlapped Tables" label of an entitlement table: a sign, the words and the number of employees another table of
 * the leave type has too. The whole label opens the panel that settles them (./overlap-panel.tsx), so it is a link in words and
 * never a colour alone. Used by the leave type's own list and by the list of every leave type's tables.
 */
import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { tableDateCls } from '@/components/ui';
import { badgeVariants } from '@/components/ui/badge';
import { formatDmy } from '@/lib/date-display';
import { cn } from '@/lib/utils';

export function OverlapMark({ employees, table, href, from = null, invite = false }: {
  employees: number;
  table: string;
  href: string;
  /** The day the overlap starts, where it is still to come and the table itself does not start on it. */
  from?: string | null;
  /** Also says in words what the link opens: once in a list, on its first label. */
  invite?: boolean;
}) {
  const t = useTranslations('admin.entitlementSelection.overlap');
  const day = from ? formatDmy(from) : null;
  const label = day ? t('markFrom', { count: employees, date: day }) : t('mark', { count: employees });
  const [before, after] = day ? label.split(day) : [label, ''];
  return (
    <a
      href={href}
      aria-label={`${label}. ${t('viewOf', { table })}`}
      className="group/overlap mt-1 block max-w-full rounded-md font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      data-testid="entitlement-overlap-mark"
    >
      {/* The sign stands in the line, so a long word has the whole width of a narrow column. */}
      <span data-ui-badge className={cn(badgeVariants({ variant: 'warning' }), 'inline-block! rounded-md! px-1.5 leading-4 whitespace-normal! normal-case')}>
        <TriangleAlert className="mr-1 inline size-3.5 align-text-bottom" aria-hidden />
        {before}
        {/* A date breaks after its hyphens unless it is told not to. */}
        {day ? <span className={tableDateCls}>{day}</span> : null}
        {after}
      </span>
      {invite ? <span className="mt-1 block text-xs text-primary underline underline-offset-4 group-hover/overlap:no-underline">{t('view')}</span> : null}
    </a>
  );
}
