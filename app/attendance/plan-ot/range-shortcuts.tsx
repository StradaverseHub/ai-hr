import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { selfOvertimeShortcutRanges, type SelfOvertimeRange } from '@/lib/self-overtime-window';

/**
 * Board 9f7e15ef, decision D1 — "This month" and "Last month" stay as small shortcuts that fill From and To.
 *
 * Kept on its own so it can be taken out again: delete this file and its one use in ./page.tsx, and nothing else
 * changes (the dates, the filter and every address work without it).
 */
export async function RangeShortcuts({ today, range, hrefFor }: {
  today: string;
  range: SelfOvertimeRange;
  hrefFor: (range: { from: string; to: string }) => string;
}) {
  const t = await getTranslations('me');
  const { thisMonth, lastMonth } = selfOvertimeShortcutRanges(today);
  const shortcuts = [
    { key: 'thisMonth', label: t('otPresetThisMonth'), to: thisMonth },
    { key: 'lastMonth', label: t('otPresetLastMonth'), to: lastMonth },
  ];
  return (
    <p className="pb-2 text-xs text-muted-foreground" data-range-shortcuts>
      {t('otWindowShortcuts')}{' '}
      {shortcuts.map((s, i) => {
        const on = range.from === s.to.from && range.to === s.to.to;
        return (
          <span key={s.key}>
            {i > 0 && ' · '}
            <Link
              href={hrefFor(s.to)}
              aria-current={on ? 'true' : undefined}
              className={`underline-offset-2 hover:underline ${on ? 'font-semibold text-foreground' : 'font-medium text-primary'}`}
            >
              {s.label}
            </Link>
          </span>
        );
      })}
    </p>
  );
}
