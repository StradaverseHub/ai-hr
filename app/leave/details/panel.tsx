import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import { ShowMoreLink } from '@/components/leave/leave-details-client';
import { LeaveWorking } from '@/components/leave/leave-working';
import { dayPluralCategory, formatDays, formatSignedDays } from '@/lib/day-format';
import { DAY_TYPE_LABEL_KEY } from '@/lib/leave-credit-history';
import {
  CREDIT_STATUS_LABEL_KEY, LEAVE_RECORDS_MAX, LEAVE_RECORDS_STEP, spacedDate, spacedRange, type BalanceLine,
} from '@/lib/leave-details';
import { LEAVE_FIGURE_LABEL_KEY, LEAVE_FIGURE_NS } from '@/lib/leave-figure-labels';
import { isPoolBorrower, otherContributors, poolBadges } from '@/lib/shared-leave-balance';
import { cn } from '@/lib/utils';
import type { OwnLeaveRecordList } from '@/core/own-leave-details';
import { leaveDetailsOtherFigures, type LeaveDetailsPanel } from './data';

const th = 'px-2 py-1 font-medium';
const td = 'px-2 py-1 align-top';
const num = 'text-right tabular-nums';

/**
 * 6c8fb705 — VIEW DETAILS: what one leave type's balance is made of, in the reader's own words. The figures on top are the
 * row's own; the sum under them comes from lib/leave-details.ts and always ends on the row's Available; the lists are the
 * records behind each part, and a list with nothing in it is not shown.
 *
 * 21d5254a — and everything about the balance that is not in the table, in one place and in this order: the leave year and
 * where the days come from, the balance in short, how it is worked out line by line, the other figures, the records. The
 * lines and their sentences are the calculation's own (components/leave/leave-working.tsx, which HR's Explain shows too).
 * Leave given per event has no such lines: it would say 0.00 where the table shows a dash. Where a figure is hidden from
 * employees there are no lines, no sum and no records, since any of them would tell it.
 *
 * Replacement Leave shows its credits as well, with how much of each was used and is left. No other employee screen says so.
 */
export async function LeaveDetailsPanelBody({ panel, asOf, today, period, moreHref }: {
  panel: LeaveDetailsPanel;
  asOf: string;
  today: string;
  /** The leave year as the table writes it. */
  period: string | null;
  moreHref: (show: number) => string;
}) {
  const locale = await getLocale();
  const t = await getTranslations('leaveDetails.panel');
  const tDays = await getTranslations('leaveDetails');
  const tFigure = await getTranslations(LEAVE_FIGURE_NS);
  const tMe = await getTranslations('me.leaveBalanceTable');
  const tQuota = await getTranslations('leave.eventQuota');
  const tStatus = await getTranslations('leave.status');
  const tSystem = await getTranslations('admin.leaveManagement.details');
  const tInq = await getTranslations('leave.inquiry');
  const { row, records, replacement, line, shown } = panel;
  const daysText = (v: number, text = formatDays(v)) => tDays('days', { v: text, cat: dayPluralCategory(Math.abs(v), locale) });
  const borrower = isPoolBorrower(row), pool = row.sharedBalance?.sourceLeaveTypeName ?? '';
  const event = row.period?.kind === 'event' ? row.period : null;
  // The lines of the working, for a balance that has them and may be shown whole.
  const worked = row.breakdown != null && !event && row.available != null;

  // ── Which leave year, and where the days come from ────────────────────────────────────────────────────
  // 80f9d462 — when the leave is received, as HR reads it on Leave Policy. A date only where the scheduler will keep it.
  const received = borrower ? null : row.breakdown?.derivation?.earned.received ?? null;
  const receivedText = received
    ? [t(`release.${received.on}`, { day: received.day ?? 1 }), received.next && t('releaseNext', { date: spacedDate(received.next) })].filter(Boolean).join(' ')
    : null;
  const sharedWith = row.sharedBalance ? otherContributors(row.sharedBalance, row.leaveType) : [];
  const facts = ([
    ['cycle', tDays('col.leaveCycle'), event ? `${period} · ${tDays('perEventUpTo', { v: formatDays(event.perEvent), cat: dayPluralCategory(event.perEvent, locale) })}` : period],
    ['year', tInq('colEntitlementYear'), row.entitlementYear],
    ['table', t('entitlementTable'), row.entitlementTemplateName],
    ['received', t('received'), receivedText],
    ['shared', t('sharedBalance'), sharedWith.length > 0 ? tInq('sharedBalanceWith', { pool, types: sharedWith.join(', ') }) : null],
  ] as const).filter(([, , value]) => value);

  // ── The figures on top ────────────────────────────────────────────────────────────────────────────────
  const available = { key: 'available', label: tFigure(LEAVE_FIGURE_LABEL_KEY.available), value: formatDays(row.available) };
  const taken = { key: 'taken', label: tMe('colTaken'), value: formatDays(row.taken) };
  const tiles = borrower
    ? [{ key: 'taken', label: t('takenFrom', { pool }), value: formatDays(row.share) }, { ...available, label: t('availableFrom', { pool }) }]
    : replacement
      ? [
          { key: 'approved', label: t('credit.approved'), value: formatDays(replacement.totals.approved) },
          { key: 'used', label: t('credit.used'), value: formatDays(-replacement.totals.used) },
          { key: 'expired', label: t('credit.expired'), value: formatDays(-replacement.totals.expired) },
          available,
        ]
      : event && row.available == null
        ? [taken]
        : [
            // A part that is hidden from employees leaves the sum of the two unsaid as well.
            { key: 'earned', label: t('earned'), value: formatDays(!row.breakdown && (row.ytdEntitled == null || row.broughtForward == null) ? null : (row.ytdEntitled ?? 0) + (row.broughtForward ?? 0)) },
            { key: 'adjustment', label: tMe('colAdjustment'), value: formatSignedDays(row.adjustment) },
            taken,
            available,
          ];

  // ── The figures that are neither in the table nor a line of the working ───────────────────────────────
  /** Share is made of other leave types' days: which ones, and how many of each when there is more than one. */
  const sharedBy = (which: 'share' | 'pendingShare') => {
    const types = borrower || row[which] == null ? [] : poolBadges(row.sharedBalance, which);
    return types.length === 0 ? '' : ` (${types.map((c) => (types.length > 1 ? `${c.leaveType} ${formatDays(c[which])}` : c.leaveType)).join(', ')})`;
  };
  const otherLabel = {
    balance: t('balanceBeforePending'),
    overutilized: tMe('colOverutilized'),
    share: `${tMe('colShare')}${sharedBy('share')}`,
    pendingShare: `${tMe('colPendingShare')}${sharedBy('pendingShare')}`,
    ytdEntitled: tFigure(LEAVE_FIGURE_LABEL_KEY.ytdEntitled),
    broughtForward: worked ? t('withinLimit', { figure: tInq('colBroughtForward') }) : tInq('colBroughtForward'),
    adjustment: tMe('colAdjustment'),
    forfeitedBf: tInq('colForfeitedBf'),
  };
  const others = leaveDetailsOtherFigures(row, worked);

  // ── The records ───────────────────────────────────────────────────────────────────────────────────────
  const section = (key: string, heading: ReactNode, body: ReactNode) => (
    <section key={key} className="space-y-1.5" data-testid={`leave-details-${key}`}>
      <h3 className="text-sm font-semibold text-foreground">{heading}</h3>
      {body}
    </section>
  );
  const more = (shownCount: number, count: number) =>
    shownCount < count && (
      <p className="flex flex-wrap items-center gap-x-3 px-2 text-xs text-muted-foreground">
        <span>{t('showing', { shown: shownCount, count })}</span>
        {shown < LEAVE_RECORDS_MAX && <ShowMoreLink href={moreHref(shown + LEAVE_RECORDS_STEP)}>{t('showMore')}</ShowMoreLink>}
      </p>
    );
  const headRow = (cells: [string, boolean?][]) => (
    <thead>
      <tr className="border-b border-border text-left text-muted-foreground">
        {cells.map(([label, right]) => <th key={label} scope="col" className={cn(th, right && 'text-right')}>{label}</th>)}
      </tr>
    </thead>
  );
  const table = (head: ReactNode, body: ReactNode, className = '') => (
    <div className="overflow-x-auto">
      <table className={cn('w-full text-xs', className)}>{head}<tbody className="divide-y divide-border">{body}</tbody></table>
    </div>
  );

  const applications = (key: 'taken' | 'pending' | 'booked', list: OwnLeaveRecordList, heading: string, total: number, status: string, suffix?: string) => {
    // What Taken holds besides applications: a deduction HR or the system made on its own.
    const rest = Math.round((total - list.days) * 100) / 100;
    if (list.count === 0 && rest === 0) return null;
    return section(key, `${heading} · ${daysText(total)}${suffix ? `, ${suffix}` : ''}`, (
      <>
        {table(
          headRow([[t('col.appliedOn')], [t('col.leaveDates')], [t('col.days'), true], [t('col.status')]]),
          <>
            {list.rows.map((r) => (
              <tr key={r.id} data-record={r.id}>
                <td className={cn(td, 'whitespace-nowrap')}>{spacedDate(r.appliedOn)}</td>
                <td className={td}>
                  {spacedRange(r.startDate, r.endDate)}
                  {r.notDeducted > 0 && <span className="block text-muted-foreground">{t('notDeducted', { v: formatDays(r.notDeducted), cat: dayPluralCategory(r.notDeducted, locale) })}</span>}
                </td>
                <td className={cn(td, num)}>{formatDays(r.days)}</td>
                <td className={td}>{status}</td>
              </tr>
            ))}
            {rest !== 0 && (
              <tr data-record="other">
                <td className={td} colSpan={2}>{t('otherDeductions')}</td>
                <td className={cn(td, num)}>{formatDays(rest)}</td>
                <td className={td} />
              </tr>
            )}
          </>,
        )}
        {more(list.rows.length, list.count)}
      </>
    ));
  };

  const derivation = row.breakdown?.derivation?.adjustments;
  const adjustments: { on: string; days: number; reason: string | null }[] = borrower ? [] : replacement
    ? replacement.adjustments.map((a) => ({ on: a.effectiveOn, days: a.days, reason: a.reason }))
    : [
        ...(derivation?.manual ?? []).map((a) => ({ on: a.effectiveOn, days: a.days, reason: a.reason })),
        ...(derivation?.system ?? []).map((a) => ({ on: a.effectiveOn, days: a.days, reason: a.kind === 'ineligible_grant_reversal' ? t('notEligible') : tSystem(`system_${a.kind}`) })),
      ].filter((a) => a.days !== 0).sort((a, b) => b.on.localeCompare(a.on));
  const adjusted = replacement ? replacement.totals.adjustment : row.adjustment ?? 0;

  const sections = !records ? [] : [
    replacement && replacement.credits.length > 0 && <Credits key="credits" replacement={replacement} shown={shown} today={today} more={more} table={table} headRow={headRow} />,
    // The row's Taken also holds credits that expired, were paid out or were taken back by HR. For Replacement Leave those
    // have their own part in the sum above, so this list is the leave alone.
    applications('taken', records.taken, replacement ? t('credit.takenWith') : t('taken'), replacement ? records.taken.days : borrower ? row.share ?? 0 : row.taken ?? 0, tStatus('approved')),
    applications('pending', records.pending, t('pending'), records.pending.days, t('waiting')),
    adjustments.length > 0 && section('adjustments', `${t('adjustments')} · ${daysText(adjusted, formatSignedDays(adjusted))}`, table(
      headRow([[t('col.date')], [t('col.days'), true], [t('col.reason')]]),
      adjustments.map((a, i) => (
        <tr key={`${a.on}-${i}`}>
          <td className={cn(td, 'whitespace-nowrap')}>{spacedDate(a.on)}</td>
          <td className={cn(td, num)}>{formatSignedDays(a.days)}</td>
          <td className={cn(td, 'break-words')}>{a.reason ?? '—'}</td>
        </tr>
      )),
    )),
    applications('booked', records.booked, t('booked'), records.booked.days, tStatus('approved'), t('notDeductedYet')),
  ].filter(Boolean);

  // dea9ee30 — Daily Accrual on a schedule: what was earned since the days were last added. It is not in any figure here yet.
  const waiting = borrower ? undefined : row.breakdown?.derivation?.earned.byRule?.waiting;
  const inShort = (
    <section className="space-y-2" data-testid="leave-details-in-short">
      <h3 className="text-sm font-semibold text-foreground">{t('figures')}</h3>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map((f) => (
          <div
            key={f.key}
            data-figure={f.key}
            className={cn(
              'flex flex-col justify-between gap-1 rounded-md border border-border px-3 py-2 monolith:rounded-none',
              f.key === 'available' && 'border-primary/40 bg-[color-mix(in_srgb,var(--primary)_10%,var(--popover))]',
            )}
          >
            <dt className="text-xs text-muted-foreground">{f.label}</dt>
            <dd className={cn('text-lg tabular-nums text-foreground', f.key === 'available' ? 'font-bold' : 'font-medium')}>{f.value}</dd>
          </div>
        ))}
      </dl>

      {line && <Sum line={line} label={t('sum')} word={(key) => t(`term.${key}`)} />}
      {waiting && (
        <p className="text-xs tabular-nums text-muted-foreground" data-testid="leave-details-earned-since">
          {t('earnedSince', { days: daysText(waiting.days), date: spacedDate(waiting.addedOn) })}
        </p>
      )}
      {borrower && <p className="text-xs text-muted-foreground">{t('sharedNote', { pool })}</p>}
      {event && (
        <p className="text-xs text-muted-foreground" data-testid="leave-details-event-note">
          {[
            tQuota('notice', { perEvent: formatDays(event.perEvent) }),
            event.maxEvents != null && tQuota('maxEvents', { maxEvents: event.maxEvents }),
            event.maxTotalDays != null && tQuota('maxTotalDays', { maxDays: formatDays(event.maxTotalDays) }),
            t('eventNote'),
          ].filter(Boolean).join(' ')}
        </p>
      )}
      {replacement && replacement.expiredNotRemoved > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="leave-details-expired-in-balance">
          {t('credit.expiredInBalance', { v: formatDays(replacement.expiredNotRemoved), cat: dayPluralCategory(replacement.expiredNotRemoved, locale) })}
        </p>
      )}
      {replacement && replacement.waitingRequests > 0 && (
        <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-foreground monolith:rounded-none" data-testid="leave-details-waiting">
          {t('credit.waiting', { count: replacement.waitingRequests })}{' '}
          <Link href="/leave/credit?status=pending" className="font-medium text-primary underline underline-offset-4">{t('credit.open')}</Link>
        </p>
      )}
    </section>
  );

  return (
    <div className="space-y-5" data-testid="leave-details-panel" data-leave-type={row.leaveTypeId}>
      <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-6 gap-y-1 text-sm" data-testid="leave-details-facts">
        {facts.map(([key, label, value]) => (
          <Fragment key={key}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words text-foreground" data-fact={key}>{value}</dd>
          </Fragment>
        ))}
      </dl>
      {row.breakdown && (worked || row.ytdEntitled != null) ? (
        <LeaveWorking data={row.breakdown} available={worked ? row.available : null} asOf={asOf} hrExplanation={row.hrExplanation} heading={t('workedOut')}>
          {inShort}
        </LeaveWorking>
      ) : inShort}
      {!records && <p className="text-xs text-muted-foreground" data-testid="leave-details-no-working">{t('noWorking')}</p>}
      {section('others', t('otherFigures'), (
        <dl className="grid grid-cols-1 gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
          {others.map(({ key, days }) => (
            <div key={key} className="flex items-baseline justify-between gap-3" data-other={key}>
              <dt className="min-w-0 break-words text-muted-foreground">{otherLabel[key]}</dt>
              <dd className="shrink-0 tabular-nums text-foreground">{key === 'adjustment' ? formatSignedDays(days) : formatDays(days)}</dd>
            </div>
          ))}
        </dl>
      ))}

      {sections.length > 0 ? sections : records && <p className="text-xs text-muted-foreground">{t('none')}</p>}
    </div>
  );
}

/** `19.00 + 1.00 adjustment − 9.00 taken − 1.00 pending = 10.00`. */
function Sum({ line, label, word }: { line: BalanceLine; label: string; word: (key: Exclude<BalanceLine['terms'][number]['key'], 'earned'>) => string }) {
  return (
    <p role="group" aria-label={label} className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-sm tabular-nums text-foreground" data-testid="leave-details-sum">
      {line.terms.map(({ key, days }, i) => (
        <span key={`${key}-${i}`} data-term={key} className="whitespace-nowrap">
          {i === 0 ? formatDays(days) : `${days < 0 ? '−' : '+'} ${formatDays(Math.abs(days))}`}
          {key !== 'earned' && <span className="text-muted-foreground"> {word(key)}</span>}
        </span>
      ))}
      <span className="whitespace-nowrap font-semibold" data-term="available">= {formatDays(line.available)}</span>
    </p>
  );
}

const CREDIT_BADGE: Record<string, string> = {
  available: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  partially_used: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
};

async function Credits({ replacement, shown, today, more, table, headRow }: {
  replacement: NonNullable<LeaveDetailsPanel['replacement']>;
  shown: number;
  today: string;
  more: (shownCount: number, count: number) => ReactNode;
  table: (head: ReactNode, body: ReactNode, className?: string) => ReactNode;
  headRow: (cells: [string, boolean?][]) => ReactNode;
}) {
  const t = await getTranslations('leaveDetails.panel');
  const tCol = await getTranslations('leaveCreditHistory.col');
  const tDay = await getTranslations('replacementRequest');
  const tCredit = await getTranslations('leave.breakdown.replacement');
  const rows = replacement.credits.slice(0, shown);
  return (
    <section className="space-y-1.5" data-testid="leave-details-credits">
      <h3 className="text-sm font-semibold text-foreground">{t('credit.list')}</h3>
      <p className="text-xs text-muted-foreground">{t('credit.asOfToday', { date: spacedDate(today) })}</p>
      {table(
        headRow([
          [tCol('dateWorked')], [tCol('dayType')], [t('col.approvedCredit'), true], [t('col.used'), true], [t('col.left'), true], [t('col.creditDate')], [tCol('expiryDate')], [t('col.status')],
        ]),
        rows.map((c) => (
          <tr key={c.accrualId} data-credit={c.accrualId} data-status={c.status}>
            <td className={cn(td, 'whitespace-nowrap')}>{spacedDate(c.workedDate)}</td>
            <td className={td}>{c.dayType ? tDay(DAY_TYPE_LABEL_KEY[c.dayType]) : '—'}</td>
            <td className={cn(td, num)}>{formatDays(c.approvedDays)}</td>
            <td className={cn(td, num)}>{formatDays(c.used)}</td>
            <td className={cn(td, num, 'font-semibold')}>{formatDays(c.left)}</td>
            <td className={cn(td, 'whitespace-nowrap')}>{spacedDate(c.creditedOn)}</td>
            <td className={cn(td, 'whitespace-nowrap')}>{spacedDate(c.expiresOn)}</td>
            <td className={td}>
              <span className={cn('inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', CREDIT_BADGE[c.status] ?? 'bg-muted text-muted-foreground')}>
                {tCredit(CREDIT_STATUS_LABEL_KEY[c.status])}
              </span>
            </td>
          </tr>
        )),
        'min-w-[40rem]',
      )}
      {more(rows.length, replacement.credits.length)}
    </section>
  );
}
