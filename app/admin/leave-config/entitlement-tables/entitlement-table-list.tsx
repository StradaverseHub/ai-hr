'use client';

/**
 * ef42c78b: ONE LEAVE TYPE'S TABLES AS ONE LIST. One row per version: those in use today and those that start later, then the
 * stopped and replaced ones under "Show earlier versions". A row's service ranges open under it and move only what is below.
 *
 * It draws and words what the block hands it (app/admin/leave/entitlements/templates/entitlement-tables-block.tsx). Who a
 * table selects and its Edit, Stop and Delete come ready made, from the block's one renderer of each, so this list and the
 * all-types list cannot disagree. No figure is worked out here: employees per table and per range are the summary's.
 */
import { ChevronDown, ChevronRight, CircleCheck, CircleDashed, History } from 'lucide-react';
import { Fragment, useId, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { maxBalanceBelowEntitlement, serviceDurationMessage, type LeaveTypeOwnTierRules, type TableCarry } from '@/app/admin/leave/entitlements/templates/entitlement-tier-display';
import { TierSettingsNotUsedNotice } from '@/app/admin/leave/entitlements/templates/tier-settings-notice';
import { InquiryNote } from '@/components/leave/inquiry-note';
import { Badge, Card, tableDateCls } from '@/components/ui';
import { formatDmy } from '@/lib/date-display';
import { DAY_DASH, dayPluralCategory, formatDays } from '@/lib/day-format';
import { BELOW_LEAVE_TYPE_HEADER, NEW_TABLE } from '@/lib/leave-configuration-tabs';
import { overlapHash, type OverlapLabel } from '@/lib/entitlement-overlap';
import { cn } from '@/lib/utils';
import { CoverageLink, ENTITLEMENT_TABLE_LIST_ID } from './coverage-cards';
import { OpenTable } from './open-table';
import { OverlapMark } from './overlap-mark';
import { OverlapPanel } from './overlap-panel';
import { OverlapsUnread } from './overlap-unread';

export type EntitlementTableRow = {
  /** The version. */
  id: string;
  lineageId: string;
  name: string;
  isDefault: boolean;
  /** 1472380d: it shares employees with another table of the leave type, from that day on. */
  overlap: OverlapLabel | null;
  status: 'current' | 'upcoming' | 'historical';
  validFrom: string;
  /** The last day it applies, or null while nothing ends it. */
  until: string | null;
  eligibility: ReactNode;
  /** Everyone who receives it today, those to review included; null when the figures could not be read. */
  employees: number | null;
  bands: { fromYears: number; toYears: number | null; days: number; carryForwardDays: number | null; maxBalanceDays: number | null; employees: number | null }[];
  carry: TableCarry | null;
  actions: ReactNode;
  /** Why the table cannot be deleted, when it cannot. */
  note: string | null;
  /** The first row of its table: what a link to the table opens at. */
  anchor: boolean;
};

const STATUS = {
  current: { icon: CircleCheck, badge: 'success' },
  upcoming: { icon: CircleDashed, badge: 'default' },
  historical: { icon: History, badge: 'default' },
} as const;

/** Percentages of what the two fixed columns leave, so the ten columns fit the page at 1280 and wider without a scroll. */
const WIDTHS = ['12%', '11%', '14.75%', '9.75%', '10%', '10.5%', '9.5%'];

/**
 * Every cell starts at the top of its row (`!`: the theme centres the cells of a table), and all first lines stand level: the
 * arrow is centred on that line whatever its size, and a control, 1.625rem high, starts 3 px above it.
 */
const CELL = 'py-3!';
const CONTROLS = 'pt-[.5625rem]! pb-3! [&_:is(a,button)]:inline-flex [&_:is(a,button)]:min-h-6.5 [&_:is(a,button)]:items-center';

/** Lowest and highest of some figures, or null where one of them is not set. */
const span = (values: readonly (number | null)[]): [number, number] | null =>
  values.length === 0 || values.some((v) => v == null) ? null : [Math.min(...(values as number[])), Math.max(...(values as number[]))];

export function EntitlementTableList({
  leaveTypeId,
  today,
  rows,
  earlier,
  ownTierRules,
  highlight,
  canAdd,
  overlapsOf,
  overlapsUnread = false,
}: {
  leaveTypeId: string;
  today: string;
  rows: readonly EntitlementTableRow[];
  /** Stopped and replaced versions, latest first. */
  earlier: readonly EntitlementTableRow[];
  ownTierRules: LeaveTypeOwnTierRules | null;
  /** The table a link came here to show. */
  highlight?: string;
  /** Whether a table can be added; the list offers it itself while it has none. */
  canAdd: boolean;
  /** The leave type's name, for the panel that settles overlapped tables. Without it no label is drawn. */
  overlapsOf?: string;
  /** Employees in several tables could not be counted for every day, so a label may be missing. */
  overlapsUnread?: boolean;
}) {
  const t = useTranslations('admin.entitlementTemplates');
  const id = useId();
  const [showEarlier, setShowEarlier] = useState(() => !rows.some((r) => r.lineageId === highlight) && earlier.some((r) => r.lineageId === highlight));
  const table = (list: readonly EntitlementTableRow[], label: string) => (
    <Rows leaveTypeId={leaveTypeId} today={today} rows={list} label={label} ownTierRules={ownTierRules} highlight={highlight} />
  );
  /** Who a table selects on a day, as its row says it. */
  const eligibilityOf = (lineageId: string, asOf: string) =>
    rows.find((r) => r.lineageId === lineageId && r.validFrom <= asOf && (r.until === null || r.until >= asOf))?.eligibility ?? null;
  return (
    <section
      id={ENTITLEMENT_TABLE_LIST_ID}
      tabIndex={-1}
      aria-label={t('list.title')}
      className={cn(BELOW_LEAVE_TYPE_HEADER, 'space-y-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/40')}
      data-testid="entitlement-table-list"
    >
      {overlapsOf ? <OverlapPanel leaveTypeId={leaveTypeId} leaveTypeName={overlapsOf} eligibilityOf={eligibilityOf} /> : null}
      {overlapsUnread && rows.length > 0 ? <OverlapsUnread /> : null}
      {rows.length === 0 ? (
        <Card>
          <div className="flex flex-wrap items-center gap-3 p-4 text-sm text-muted-foreground" data-testid="entitlement-tables-none">
            {t('list.none')}
            {canAdd ? (
              <OpenTable leaveTypeId={leaveTypeId} table={NEW_TABLE} className="font-medium text-primary underline underline-offset-4">
                {t('list.add')}
              </OpenTable>
            ) : null}
          </div>
        </Card>
      ) : (
        <Card>{table(rows, t('list.title'))}</Card>
      )}
      {earlier.length > 0 ? (
        <Card>
          <button
            type="button"
            aria-expanded={showEarlier}
            aria-controls={`${id}-earlier`}
            onClick={() => setShowEarlier((open) => !open)}
            className="flex min-h-11 w-full items-center gap-2 rounded-lg px-4 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40"
            data-testid="entitlement-earlier-toggle"
          >
            <span className="font-medium">{t('list.showEarlier')}</span>
            <span className="text-xs text-muted-foreground">{t('list.earlierCount', { count: earlier.length })}</span>
            <ChevronDown className={cn('ml-auto size-4 shrink-0 text-muted-foreground', showEarlier && 'rotate-180')} aria-hidden />
          </button>
          <div id={`${id}-earlier`} hidden={!showEarlier} className="border-t border-border">
            {table(earlier, t('list.earlierTitle'))}
          </div>
        </Card>
      ) : null}
    </section>
  );
}

function Rows({ leaveTypeId, today, rows, label, ownTierRules, highlight }: {
  leaveTypeId: string;
  today: string;
  rows: readonly EntitlementTableRow[];
  label: string;
  ownTierRules: LeaveTypeOwnTierRules | null;
  highlight?: string;
}) {
  const t = useTranslations('admin.entitlementTemplates');
  const words = useTableWords();
  const id = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const firstOverlap = rows.find((r) => r.overlap)?.id;
  const toggle = (row: string) => setOpen((prev) => {
    const next = new Set(prev);
    if (!next.delete(row)) next.add(row);
    return next;
  });
  return (
    <div className="relative overflow-x-auto">
      <table aria-label={label} className="w-full min-w-[58rem] table-fixed text-left text-sm [&_td]:align-top! [&_td]:px-2! [&_th]:px-2!" data-wrap-headings>
        <colgroup>
          <col style={{ width: '2.75rem' }} />
          {WIDTHS.map((width, i) => <col key={i} style={{ width }} />)}
          <col />
          <col style={{ width: '5.5rem' }} />
        </colgroup>
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr className="align-bottom">
            <th data-table-control><span className="sr-only">{t('yearsOfService')}</span></th>
            <th className="py-2 font-medium">{t('list.name')}</th>
            <th className="py-2 font-medium">{t('list.effective')}</th>
            <th className="py-2 font-medium">{t('list.eligibility')}</th>
            {/* The icon stands beside the last word in every language: its room is the end of the words, and it adds no width
                or height of its own, so it never goes to a line of its own. */}
            <th className="py-2 font-medium [overflow-wrap:anywhere]" data-testid="entitlement-list-employees">
              <span className="pr-4">{t('list.employees')}</span>
              <span className="-my-2 -mr-1.75 -ml-5.25 inline-flex align-middle">
                <InquiryNote label={t('list.employeesAbout')}>{t('list.employeesNote')}</InquiryNote>
              </span>
            </th>
            <th className="py-2 font-medium">{t('list.entitlement')}</th>
            <th className="py-2 font-medium">{t('list.carry')}</th>
            <th className="py-2 font-medium">{t('list.expiry')}</th>
            <th className="py-2 font-medium">{t('bandMaxBalance')}</th>
            <th className="py-2"><span className="sr-only">{t('list.actions')}</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const isOpen = open.has(r.id);
            const { icon: StatusIcon, badge } = STATUS[r.status];
            const marked = highlight === r.lineageId;
            return (
              <Fragment key={r.id}>
                <tr
                  id={r.anchor ? `table-${r.lineageId}` : undefined}
                  data-testid={`entitlement-table-row-${r.id}`}
                  className={cn(BELOW_LEAVE_TYPE_HEADER, 'border-t border-border [overflow-wrap:anywhere]', marked && 'bg-amber-50 dark:bg-amber-950/30')}
                >
                  <td data-table-control className="pt-3! pb-0!">
                    <span className="flex h-5 items-center justify-center">
                      <button
                        type="button"
                        data-table-disclosure
                        aria-expanded={isOpen}
                        aria-controls={`${id}-${r.id}`}
                        aria-label={t('list.rangesOf', { table: r.name })}
                        onClick={() => toggle(r.id)}
                        className="inline-flex size-8 shrink-0 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40"
                      >
                        <ChevronRight className={cn('size-4', isOpen && 'rotate-90')} aria-hidden />
                      </button>
                    </span>
                  </td>
                  <td className={CELL}>
                    <span className="block font-medium">{r.name}</span>
                    {r.isDefault ? <Badge variant="accent" className="mt-1 whitespace-normal! normal-case">{t('defaultTableBadge')}</Badge> : null}
                    {r.overlap ? (
                      <OverlapMark
                        employees={r.overlap.employees}
                        table={r.name}
                        href={overlapHash(r.overlap.asOf)}
                        // The page's own day needs no date, nor does the day the table itself starts.
                        from={r.overlap.asOf === today || r.overlap.asOf === r.validFrom ? null : r.overlap.asOf}
                        invite={r.id === firstOverlap}
                      />
                    ) : null}
                  </td>
                  <td className={CELL}>
                    <span className={cn('block', tableDateCls)}>{formatDmy(r.validFrom)}</span>
                    {r.until ? <span className="block text-xs text-muted-foreground">{t('list.until', { date: formatDmy(r.until) })}</span> : null}
                    <Badge variant={badge} className="mt-1 gap-1 px-2.5 whitespace-normal! normal-case">
                      <StatusIcon className="size-3.5 shrink-0" aria-hidden />
                      {t(`list.status.${r.status}`)}
                    </Badge>
                  </td>
                  <td className={CELL}>{r.eligibility}</td>
                  <td className={CELL}>
                    {r.status === 'upcoming' ? (
                      <span className="text-muted-foreground">{t('list.startsOn', { date: formatDmy(r.validFrom) })}</span>
                    ) : r.status === 'historical' || r.employees == null ? (
                      <span className="text-muted-foreground">{DAY_DASH}</span>
                    ) : (
                      <CoverageLink
                        leaveTypeId={leaveTypeId}
                        filter={{ table: r.lineageId }}
                        aria-label={t('list.employeesOf', { count: r.employees, table: r.name })}
                        className="font-medium text-primary underline-offset-4 [text-decoration-line:underline]"
                        data-testid={`entitlement-table-employees-${r.lineageId}`}
                      >
                        {r.employees}
                      </CoverageLink>
                    )}
                  </td>
                  <td className={CELL}>
                    {r.bands.length === 0 ? (
                      <span className="text-muted-foreground">{t('templateNoBands')}</span>
                    ) : (
                      <>
                        <span className="block">{words.daySpan(span(r.bands.map((b) => b.days)))}</span>
                        <span className="block text-xs text-muted-foreground">{t('list.ranges', { count: r.bands.length })}</span>
                      </>
                    )}
                  </td>
                  <td className={CELL}>{words.carry(r)}</td>
                  <td className={CELL}>{words.expiry(r.carry)}</td>
                  <td className={CELL}>{words.maximum(r)}</td>
                  <td className={CONTROLS}>{r.actions}</td>
                </tr>
                <tr id={`${id}-${r.id}`} hidden={!isOpen} data-testid={`entitlement-table-ranges-${r.id}`}>
                  <td colSpan={10} className="bg-muted/20 py-3! pl-11! pr-3!">
                    <Ranges row={r} words={words} />
                    <div className="mt-2 space-y-2">
                      <p className="text-xs text-muted-foreground">{t('maxBalanceNote')}</p>
                      {r.bands.map((b, i) => {
                        const tier = serviceDurationMessage(b);
                        return maxBalanceBelowEntitlement(b) ? (
                          <p key={i} className="text-xs text-amber-800 dark:text-amber-300">{t('maxBelowDaysTier', { tier: t(tier.key, tier.values) })}</p>
                        ) : null;
                      })}
                      {r.status === 'historical' ? null : <TierSettingsNotUsedNotice own={ownTierRules} bands={r.bands} testId={`tier-not-used-${r.id}`} />}
                      {r.note ? <p className="text-xs text-muted-foreground" data-testid={`entitlement-table-note-${r.lineageId}`}>{r.note}</p> : null}
                    </div>
                  </td>
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Ranges({ row, words }: { row: EntitlementTableRow; words: TableWords }) {
  const t = useTranslations('admin.entitlementTemplates');
  return (
    <table className="w-full table-fixed rounded-md border border-border bg-card text-left text-sm" data-wrap-headings data-testid={`entitlement-tiers-${row.id}`}>
      <thead className="bg-muted/40 text-xs text-muted-foreground">
        <tr>
          <th className="py-2 font-medium">{t('yearsOfService')}</th>
          <th className="py-2 font-medium">{t('entitledDays')}</th>
          <th className="py-2 font-medium">{t('bandCarry')}</th>
          <th className="py-2 font-medium">{t('bandMaxBalance')}</th>
          <th className="py-2 font-medium">{t('list.employeesToday')}</th>
        </tr>
      </thead>
      <tbody>
        {row.bands.map((b, i) => {
          const duration = serviceDurationMessage(b);
          return (
            <tr key={i} className="border-t border-border">
              <td className="py-2">{t(duration.key, duration.values)}</td>
              <td className="py-2">{words.days(b.days)}</td>
              <td className="py-2">{words.rangeCarry(row.carry, b.carryForwardDays)}</td>
              <td className="py-2">{b.maxBalanceDays == null ? t('bandNoLimit') : words.days(b.maxBalanceDays)}</td>
              <td className="py-2 tabular-nums">{b.employees ?? DAY_DASH}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

type TableWords = ReturnType<typeof useTableWords>;

function useTableWords() {
  const t = useTranslations('admin.entitlementTemplates');
  const locale = useLocale();
  const days = (v: number) => t('list.days', { v: formatDays(v), cat: dayPluralCategory(v, locale) });
  const daySpan = (s: [number, number] | null) =>
    s === null ? DAY_DASH : s[0] === s[1] ? days(s[0]) : t('list.daysSpan', { from: formatDays(s[0]), to: formatDays(s[1]), cat: dayPluralCategory(s[1], locale) });
  return {
    days,
    daySpan,
    carry: ({ carry, bands }: EntitlementTableRow): string => {
      if (!carry) return t('list.typeSetting');
      if (carry.method === 'none') return t('tableCarryMethodNone');
      if (carry.method === 'percent')
        return carry.days ? t('list.carryPercentUpTo', { percent: carry.percent ?? 0, v: formatDays(carry.days) }) : t('list.carryPercent', { percent: carry.percent ?? 0 });
      // A figure on a range replaces the table's own, so one of them is enough for "set per range".
      return carry.days == null || bands.some((b) => b.carryForwardDays != null) ? t('list.carryPerRange') : t('list.carryUpTo', { v: formatDays(carry.days) });
    },
    /** What one range carries: its own figure, else the table's. */
    rangeCarry: (carry: TableCarry | null, own: number | null) => {
      const figure = carry?.method === 'none' ? null : (own ?? carry?.days ?? null);
      return figure == null ? DAY_DASH : days(figure);
    },
    expiry: (carry: TableCarry | null): string => {
      if (!carry) return t('list.typeSetting');
      if (carry.method === 'none') return DAY_DASH;
      if (carry.expiryMode === 'months' && carry.expiryMonths != null) return t('list.expiryMonths', { count: carry.expiryMonths });
      if (carry.expiryMode === 'date' && carry.expiryMonth != null && carry.expiryDay != null) {
        const two = (n: number) => String(n).padStart(2, '0');
        // "31-Mar": the house date with its year taken off (any leap year, so 29 February has a name too).
        return formatDmy(`2028-${two(carry.expiryMonth)}-${two(carry.expiryDay)}`).slice(0, -5);
      }
      return t('tableCarryExpiryNever');
    },
    maximum: ({ bands }: EntitlementTableRow) =>
      bands.every((b) => b.maxBalanceDays == null) ? t('bandNoLimit') : bands.some((b) => b.maxBalanceDays == null) ? t('list.perRange') : daySpan(span(bands.map((b) => b.maxBalanceDays))),
  };
}
