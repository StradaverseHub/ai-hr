'use client';

/**
 * PREVIOUS BALANCE, ADJUSTMENT, NEW BALANCE, employee by employee (board 864b2f2d): the table the details of an adjustment
 * and Review & Process both show, with its search box and its pages.
 *
 * IT HOLDS STILL. Every row has one height, every column one width, and the table keeps the height of a full page from the
 * start, so a search, a shorter last page or a slow answer never moves the headings or the buttons below it.
 */
import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { PagedSearchBox, PagedSearchPager, type PagedSearch } from '@/components/paged-search';
import { tableAmountCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { dayPluralCategory } from '@/lib/day-format';
import { balanceDays, signedDays } from '@/lib/leave-adjustment-list';
import { cn } from '@/lib/utils';

export type BalanceLine = {
  id: string;
  name: string;
  employeeCode: string | null;
  leaveType: string;
  previous: number;
  /** Signed. Null when the balance is frozen and was, or will be, left alone. */
  adjustment: number | null;
  next: number;
};

const ROW_HEIGHT = 56;
/** The padding is ours in every theme: one that pads the tables of a page more would make a row taller than the place kept. */
const cellCls = 'px-3 py-1!';

export function AdjustmentBalances({
  list,
  lines,
  severalTypes,
  expected,
}: {
  list: PagedSearch;
  lines: readonly BalanceLine[];
  /** More than one leave type: a column says which one the line is about. */
  severalTypes: boolean;
  /** Lines on the first page before any search, known before they are read. */
  expected: number;
}) {
  const tBalances = useTranslations('admin.leaveAdjustments.balances');
  const columns = severalTypes ? 5 : 4;
  const query = list.search.trim();
  const empty = list.page !== null && lines.length === 0;
  const spare = Math.max(0, expected - lines.length - (empty ? 1 : 0));
  return (
    <section aria-label={tBalances('title')} className="space-y-3" data-testid="adjustment-balances">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{tBalances('title')}</h2>
        <PagedSearchBox list={list} label={tBalances('search')} placeholder={tBalances('search')} className="w-full sm:w-72" />
      </div>
      <div className={tableWrapCls}>
        <table className={cn('w-full table-fixed text-sm', severalTypes ? 'min-w-[48rem]' : 'min-w-[38rem]')} aria-busy={list.busy}>
          <colgroup>
            <col />
            {severalTypes ? <col className="w-44" /> : null}
            <col className="w-36" />
            <col className="w-36" />
            <col className="w-36" />
          </colgroup>
          <thead className={theadCls}>
            <tr>
              <th scope="col" className={thCls}>{tBalances('employee')}</th>
              {severalTypes ? <th scope="col" className={thCls}>{tBalances('leaveType')}</th> : null}
              <th scope="col" className={cn(thCls, 'text-right')}>{tBalances('previous')}</th>
              <th scope="col" className={cn(thCls, 'text-right')}>{tBalances('adjustment')}</th>
              <th scope="col" className={cn(thCls, 'text-right')}>{tBalances('next')}</th>
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {lines.map((line) => (
              <tr key={line.id} style={{ height: ROW_HEIGHT }}>
                <td className={cellCls}>
                  <span className="block truncate" title={line.name}>{line.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{line.employeeCode}</span>
                </td>
                {severalTypes ? (
                  <td className={cellCls}>
                    <span className="line-clamp-2" title={line.leaveType}>{line.leaveType}</span>
                  </td>
                ) : null}
                <td className={cn(cellCls, tableAmountCls)}>{balanceDays(line.previous)}</td>
                <td className={cn(cellCls, line.adjustment === null ? 'text-right text-muted-foreground' : tableAmountCls)}>
                  {line.adjustment === null ? tBalances('skipped') : signedDays(line.adjustment)}
                </td>
                <td className={cn(cellCls, 'font-semibold', tableAmountCls)}>{balanceDays(line.next)}</td>
              </tr>
            ))}
            {empty ? (
              <tr style={{ height: ROW_HEIGHT }}>
                <td colSpan={columns} className={cn(cellCls, 'text-muted-foreground')}>
                  {query ? tBalances('noMatch', { query }) : tBalances('none')}
                </td>
              </tr>
            ) : null}
            {spare > 0 ? (
              <tr aria-hidden>
                <td colSpan={columns} style={{ height: spare * ROW_HEIGHT }} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <PagedSearchPager list={list} />
    </section>
  );
}

/** "+1.00 days": the amount with its unit, in the reader's language. */
export function useDayAmount(): (days: number) => string {
  const t = useTranslations('admin.leaveAdjustments');
  const locale = useLocale();
  return (days) => t('days', { amount: signedDays(days), unit: dayPluralCategory(Math.abs(days), locale) });
}

/** One fact of an adjustment: its name above, its value below. */
export function AdjustmentFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 min-h-5 text-sm text-foreground [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
