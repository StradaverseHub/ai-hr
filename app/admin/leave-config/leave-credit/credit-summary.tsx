import { getLocale, getTranslations } from 'next-intl/server';
import type { CreditRegisterSummary } from '@/packs/leave/service';
import { formatDmy } from '@/lib/date-display';
import { DAY_DASH, dayPluralCategory, formatDays } from '@/lib/day-format';
import { cn } from '@/lib/utils';

/**
 * 939767d3 D1 — the figures over the list, one set by one rule: they are the list's own columns added up over every credit the
 * filters leave, not over the page. Under them stands whose figures they are. Each figure and each line has its place whatever it
 * says, so applying a filter moves nothing below: a figure is one line up to 99999.50 days. The word for days stands beside it at
 * its own size. Tamil's is so long that a phone, or five cards beside the menu, has no room for that; there the word is small.
 */
export async function CreditSummary({ summary, employee }: { summary: CreditRegisterSummary; employee: string | null }) {
  const [t, tDays, locale] = await Promise.all([getTranslations('admin.leaveCreditRegister'), getTranslations('leaveDetails'), getLocale()]);
  const days = (value: number) => tDays('days', { v: formatDays(value), cat: dayPluralCategory(value, locale) });
  // Asked of the language, not of the figure, so the cards of a row look alike.
  const longWord = days(0).length - formatDays(0).length > ' days'.length;
  const inDays = (value: number) => {
    const text = days(value), number = formatDays(value), end = text.indexOf(number) + number.length;
    return <>{text.slice(0, end)}<span className={longWord ? '@max-[10.25rem]:text-xs @max-[10.25rem]:font-medium' : undefined}>{text.slice(end)}</span></>;
  };
  const next = summary.nextExpiry;
  const whose = employee ?? t('summaryEveryone');
  const nextNote = next ? `${next.employeeName ?? t('nextExpiryEmployees', { count: next.employees })}, ${days(next.days)}` : t('nextExpiryNone');
  const figures = [
    { key: 'available', label: t('availableBalance'), value: inDays(summary.available) },
    { key: 'used', label: t('used'), value: inDays(summary.used) },
    { key: 'expired', label: t('expired'), value: inDays(summary.expired) },
    { key: 'paidOut', label: t('paidOut'), value: inDays(summary.paidOut) },
    { key: 'nextExpiry', label: t('nextExpiry'), value: next ? formatDmy(next.on) : DAY_DASH, note: nextNote },
  ];
  return (
    <section className="@container" data-testid="earned-credit-summary">
      <dl className="grid grid-cols-2 gap-3 @2xl:grid-cols-3 @4xl:grid-cols-5">
        {figures.map((figure) => (
          <div key={figure.key} data-figure={figure.key} className={cn('min-w-0 rounded-xl border border-border bg-card px-4 py-3', figure.note && 'col-span-2 @4xl:col-span-1')}>
            <dt className="text-xs text-muted-foreground">{figure.label}</dt>
            <dd className="@container mt-1 whitespace-nowrap text-lg font-semibold tabular-nums text-foreground">{figure.value}</dd>
            {figure.note && <dd title={figure.note} className="mt-0.5 line-clamp-2 h-8 text-xs leading-4 @sm:line-clamp-1 @sm:h-4 @4xl:line-clamp-2 @4xl:h-8 text-muted-foreground [overflow-wrap:anywhere]">{figure.note}</dd>}
          </div>
        ))}
      </dl>
      <p className="mt-2 flex flex-col gap-x-1 text-xs text-muted-foreground @2xl:flex-row" data-testid="credit-summary-whose">
        <span title={whose} className="min-w-0 truncate font-medium text-foreground">{whose}</span>
        <span className="shrink-0">{t('summaryFollows')}</span>
      </p>
    </section>
  );
}
