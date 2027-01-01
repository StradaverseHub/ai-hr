'use client';
/** Who a change or a generate left without a review, and what to do about it. Names only where the reader may see the person. */
import { useTranslations } from 'next-intl';
import { employeeLabel } from '@/lib/employee-code';
import type { LeftOutView } from '@/packs/performance/onehr/leader-seat-model';

export function LeftOut({ items }: { items: LeftOutView[] }) {
  const t = useTranslations('onehr.leaders');
  if (!items.length) return null;
  return (
    <ul className="space-y-2 text-sm">
      {items.map(({ reason, leaders, count, names }) => (
        <li key={reason} className="space-y-1">
          <p>{t(`leftOut.${reason}`, { leaders, count })}</p>
          {names.length > 0 && (
            <ul className="max-h-48 list-disc overflow-y-auto pl-5 text-muted-foreground [overflow-wrap:anywhere]">
              {names.map((n, i) => <li key={`${n.employeeCode ?? n.name}-${i}`}>{employeeLabel(n.employeeCode, n.name)}</li>)}
            </ul>
          )}
          {names.length > 0 && names.length < count && <p className="text-muted-foreground">{t('leftOut.notShown', { count: count - names.length })}</p>}
        </li>
      ))}
    </ul>
  );
}
