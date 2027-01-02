import Link from 'next/link';
import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { ChevronRight } from 'lucide-react';
import { EntitlementBreakdown } from '@/components/leave/EntitlementBreakdown';
import { ScrollRegion } from '@/components/ui/scroll-region';
import { formatDmy } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { entitlementStatusNeedsNotice, ENTITLEMENT_STATUS_LABEL_KEY } from '@/lib/entitlement-status';
import { LEAVE_FIGURE_LABEL_KEY, LEAVE_FIGURE_NS } from '@/lib/leave-figure-labels';
import { entitlementTransactionHistory, expiredNotTaken } from '@/lib/leave-entitlement-overview';
import { earnedToDateExplanation } from '@/lib/earned-to-date-explain';
import { leaveHistoryHref } from '@/lib/leave-management-link';
import { isPoolBorrower } from '@/lib/shared-leave-balance';
import type { LeaveManagementAdjustmentRecord } from '@/packs/leave/service';
import type { LeaveEntitlementDetails } from './overview-data';

type Open = Extract<LeaveEntitlementDetails, { open: true }>;

/** The day before an ISO date (UTC arithmetic on a date-only string). */
const dayBefore = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * e69ea031 — LEAVE ENTITLEMENT DETAILS AND BALANCE BREAKDOWN for the row whose Details was chosen (`?type=`).
 *
 * 6da9ffc4 — THE DRAWER'S BODY. It now opens in the right-side drawer (./entitlement-drawer.tsx), whose header keeps
 * the leave type, leave year, employee and the row's figures; this is the four sections under it, each opening and
 * closing (native <details>/<summary>, with a visible chevron), in the reporter's order:
 *   A. Entitlement Configuration — table and how it was chosen, eligibility, service band, annual entitlement,
 *      effective date, period, earning method, carry-forward rule;
 *   B. Entitlement Calculation (was "Entitlement Summary") — expected entitlement, earned to date, proration,
 *      calculation method and the existing step-by-step explanation;
 *   C. Balance Movement — Earned to Date + the balance the leave year opened with − Expired + Adjustment − Taken − shared use −
 *      Pending = Available Balance (was "Current Balance", now its total), then Overutilized; each line opens its records;
 *   D. Transaction History (new) — every credit, carry forward, expiry, adjustment and leave taken, oldest first
 *      (`entitlementTransactionHistory`, lib/leave-entitlement-overview.ts).
 * The lines of C are figures of the row and its breakdown, printed as they are: the total is the row's Available Balance, never a
 * sum computed here, and the lines above it add up to it (test/leave-balance-movement-adds-up-db.test.ts). So whatever keeps two figures
 * of the screen from adding up has a line of its own, shown when it is not 0: days over the carry-forward limit are in what the year opened
 * with and come off under Expired; the rounding of Earned to Date; leave that did not use this balance; days of it used by a leave
 * type that shares it no longer; and the pending days of the ones that share it.
 *
 * ⚠️ EVERY FIGURE IS THE OVERVIEW ROW'S OWN (Employee Balances' row, its breakdown and the breakdown's derivation),
 * so this section and the row above it cannot disagree. The supporting read (`details.records`) adds only who and
 * when, the applications' dates and status, and the entitlement table's effective date; when it failed, the parts
 * that need it say so with Retry and everything else still shows.
 *
 * ⚠️ "NOT RECORDED", NEVER A GUESS AND NEVER 0.00, for a value the system does not hold: an entitlement table with no
 * version date, an adjustment with no recorded actor, a missing breakdown fact.
 */
export async function EntitlementDetails({
  details,
  employmentId,
  retryHref,
}: {
  details: Open;
  employmentId: string;
  /** This same address (Retry). */
  retryHref: string;
}) {
  const t = await getTranslations('admin.leaveManagement.details');
  const tLm = await getTranslations('admin.leaveManagement');
  const tf = await getTranslations(LEAVE_FIGURE_NS);
  const tInq = await getTranslations('leave.inquiry');
  const tMe = await getTranslations('me');
  const { row, records } = details;
  const bd = row.breakdown!;
  const dv = bd.derivation ?? null;
  const notRecorded = <span className="text-muted-foreground" data-value="not-recorded">{t('notRecorded')}</span>;
  const days = (v: number | null | undefined) => (v == null ? notRecorded : formatDays(v));
  // Each application opens in Leave History, for this leave type and the calendar year of the leave.
  const recordsHref = (on?: string) => leaveHistoryHref(employmentId, { type: row.leaveTypeId, on });
  const borrower = isPoolBorrower(row);
  const pool = row.sharedBalance?.sourceLeaveTypeName ?? '';
  // What the leave year opened with. Brought Forward on the overview is the part of it within the limit.
  const opening = row.broughtForward == null ? null : bd.broughtForward;
  const rounding = borrower || row.ytdEntitled == null ? 0 : Math.round((bd.currentYearEntitlement - row.ytdEntitled) * 100) / 100;
  const daysWithoutBalance = row.hrExplanation.leaveYearUse?.withoutBalance ?? 0, daysNoLongerShared = row.hrExplanation.leaveYearUse?.noLongerShared ?? 0;
  const withoutBalance = row.leaveYearUse?.withoutBalance ?? [], ownWithoutBalance = withoutBalance.filter((part) => part.filedTypeId === row.leaveTypeId);
  const sharing = row.sharedBalance?.contributions ?? [];
  /** A figure of the balance: a leave type that uses another one's has none of its own, as on the overview. */
  const ofBalance = (v: number | null) => (borrower ? '—' : days(v));

  const recordsError = (
    <div role="alert" className="space-y-1 text-xs" data-testid="leave-details-records-error">
      <p className="text-destructive">{t('recordsError')}</p>
      <Link href={retryHref} className="text-primary underline underline-offset-4">{t('retry')}</Link>
    </div>
  );
  const more = (shown: boolean) =>
    shown ? <p className="text-xs text-muted-foreground">{t('more', { count: 50 })} <Link href={recordsHref(row.asOf)} className="text-primary underline underline-offset-4">{t('openRecords')}</Link></p> : null;

  // ── A. Configuration ─────────────────────────────────────────────────────────────────────────────────────
  const table = dv?.entitlement.tableName ?? row.entitlementTemplateName;
  const via = dv?.entitlement.via ?? null;
  const viaText = via === 'scheme' && dv?.entitlement.schemeName ? t('viaScheme', { scheme: dv.entitlement.schemeName })
    : via === 'sole_table' ? t('viaSole') : via === 'default_table' ? t('viaDefault') : null;
  const band = dv?.entitlement.band ?? null;
  const cycleEnd = row.cycleEnd ?? dv?.earned.cycleEnd ?? null;
  const anniversary = dv?.earned.leaveYear === 'anniversary';
  const effective = records == null ? recordsError : records.tableEffectiveOn ?? notRecorded;
  const carry = dv?.carry ?? null;

  // ── C. Adjustments: the breakdown's own items, with who and when from the supporting read where it has them ──
  // Matched by (effective date, days, reason), each record used once: the breakdown decides WHICH rows are
  // adjustments (a carry-forward forfeit or an entitlement credit is not), the record only says who and when.
  const recordKey = (r: { effectiveOn: string; days: number; reason: string | null }) => `${r.effectiveOn}|${r.days.toFixed(2)}|${r.reason ?? ''}`;
  const byKey = new Map<string, LeaveManagementAdjustmentRecord[]>();
  for (const r of records?.adjustments ?? []) byKey.set(recordKey(r), [...(byKey.get(recordKey(r)) ?? []), r]);
  const manual = (dv?.adjustments.manual ?? bd.configAdjustmentItems).map((item) => {
    const found = byKey.get(recordKey(item))?.shift() ?? null;
    return { ...item, record: found };
  });
  const system = dv?.adjustments.system ?? [];
  const stillCounted = expiredNotTaken(bd);

  // ── B. a4c7243d stage 3: Earned to Date in its own method's words, and earned-by-rule beside credited ──
  // The kernel's own operands and result (derivation.earned.byRule); nothing is worked out here. A pooled
  // borrower earns nothing of its own, so it has nothing to explain.
  const earnedExplain = borrower || row.ytdEntitled == null ? null : earnedToDateExplanation(dv?.earned.method ?? null, dv?.earned.byRule, row.ytdEntitled);
  // 7ee0135e — one line per entitlement table, when leave follows a benefit effective date and the year is on two.
  const benefitDateLines = (split: { parts: { table: 'kept' | 'current'; from: string; to: string; annualDays: number; days: number }[]; legalMinimumUsed: boolean }) => (
    <>
      {split.parts.map((part) => (
        <span key={part.table} className="block" data-benefit-table={part.table}>
          {t(part.table === 'kept' ? 'benefitDateKept' : 'benefitDateCurrent', { from: formatDmy(part.from), to: formatDmy(part.to), annual: formatDays(part.annualDays), days: formatDays(part.days) })}
        </span>
      ))}
      {split.legalMinimumUsed && <span className="block">{t('benefitDateMinimum')}</span>}
    </>
  );
  const earnedBlock = earnedExplain && (() => {
    const w = earnedExplain.working;
    const n = formatDays;
    const sentence =
      w.kind === 'benefit_date' ? t('earnedWorkingBenefitDate', { parts: w.parts.map((part) => n(part.days)).join(' + '), result: n(w.result) })
      : w.kind === 'daily' ? t('earnedWorkingDaily', { annual: n(w.annual), yearDays: w.yearDays, serviceDays: w.serviceDays, result: n(w.result) })
      : w.kind === 'monthly' ? t('earnedWorkingMonthly', { annual: n(w.annual), months: w.months, result: n(w.result) })
      : w.kind === 'quarterly' ? t('earnedWorkingQuarterly', { annual: n(w.annual), quarters: w.quarters, result: n(w.result) })
      : w.kind === 'yearly' ? t('earnedWorkingYearly', { annual: n(w.annual), result: n(w.result) })
      : t('earnedWorkingYearlyEnd', { annual: n(w.annual), end: cycleEnd ?? '—', result: n(w.result) });
    const note =
      w.kind === 'benefit_date' ? benefitDateLines(w)
      : w.kind === 'daily' ? t('earnedWorkingDailyFrom', { from: w.from })
      : w.kind === 'monthly' ? t('earnedWorkingMonthlyDay', { day: w.creditDay, from: w.from })
      : w.kind === 'quarterly' ? t('earnedWorkingQuarterlyFrom', { from: w.from })
      : null;
    return (
      <div className="space-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs" data-testid="leave-details-earned-rule" data-working={w.kind}>
        <p className="font-medium text-foreground">{t('earnedRuleTitle')}</p>
        <p className="tabular-nums text-foreground" data-testid="leave-details-earned-working">{sentence}</p>
        {note && <p className="text-muted-foreground">{note}</p>}
        {earnedExplain.roundedTo != null && <p className="text-muted-foreground" data-testid="leave-details-earned-rounded">{t('earnedWorkingRounded', { figure: n(earnedExplain.roundedTo) })}</p>}
        <p className="tabular-nums text-foreground" data-testid="leave-details-earned-vs-credited" data-differs={earnedExplain.differs ? 'true' : 'false'}>
          {t('earnedVsCredited', { date: earnedExplain.asOf, earned: n(earnedExplain.earnedByRule), credited: n(earnedExplain.credited) })}
          {' · '}
          {earnedExplain.nextCreditOn ? t('earnedNextCredit', { date: earnedExplain.nextCreditOn }) : t('earnedNoNextCredit')}
        </p>
        {earnedExplain.differs && earnedExplain.maxBalanceDays != null && earnedExplain.credited < earnedExplain.earnedByRule && (
          <p className="text-muted-foreground" data-testid="leave-details-earned-cap">{t('earnedCapNote', { cap: n(earnedExplain.maxBalanceDays) })}</p>
        )}
      </div>
    );
  })();

  /** A date is never broken in two, also inside a sentence or a period. */
  const dated = (text: string) => text.split(/(\d{4}-\d{2}-\d{2})/).map((part, i) => (i % 2 ? <span key={i} className="whitespace-nowrap">{part}</span> : part));
  /** The heading of a column of figures: it stands at the right, over them. */
  const figures = (label: string) => ({ label });
  /** One table of records, `label` says of what. Where it is wider than the panel it moves inside its own box, by touch and by keyboard. */
  const table_ = (label: string, head: (string | { label: string })[], body: ReactNode, testId: string) => (
    <div className="relative"><ScrollRegion label={label} className="overflow-x-auto pb-2">
      <table className="w-full text-xs" data-testid={testId}>
        <thead className="text-left text-muted-foreground"><tr>{head.map((h, i) => <th key={i} className={`${pad} font-medium${typeof h === 'string' ? '' : ' text-right'}`}>{typeof h === 'string' ? h : h.label}</th>)}</tr></thead>
        <tbody className="divide-y divide-border">{body}</tbody>
      </table>
    </ScrollRegion></div>
  );
  const empty = (text: string, testId: string) => <p className="text-xs text-muted-foreground" data-testid={testId}>{text}</p>;
  const pad = 'px-1 py-1 sm:px-2', td = `${pad} align-top`;
  const tdNum = `${td} text-right tabular-nums`;

  /** One Balance Movement line: its sign, label and figure, and its records behind "Show records". */
  const movement = (key: string, sign: '+' | '−' | '', label: string, figure: ReactNode, body: ReactNode | null) => (
    <div className="space-y-1 border-b border-border py-2" data-testid={`leave-details-movement-${key}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="pl-4 -indent-4 text-sm text-foreground"><span aria-hidden className="inline-block w-4 indent-0 text-muted-foreground">{sign}</span>{sign && <span className="sr-only">{sign === '+' ? t('signPlus') : t('signMinus')} </span>}{label}</span>
        <span className="text-sm font-medium tabular-nums" data-figure={key}>{figure}</span>
      </div>
      {body && (
        <details className="group/records pl-4 text-xs">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-primary [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3 transition-transform group-open/records:rotate-90 motion-reduce:transition-none" aria-hidden />{t('showRecords')}
          </summary>
          <div className="mt-1 space-y-1">{body}</div>
        </details>
      )}
    </div>
  );
  const section = (key: string, title: string, children: ReactNode) => (
    <details open className="group rounded-md border border-border" data-testid={`leave-details-section-${key}`}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-semibold text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
        <h4>{title}</h4>
      </summary>
      <div className="space-y-2 px-3 pb-3">{children}</div>
    </details>
  );
  const field = (label: string, value: ReactNode, key: string) => (
    <div className="min-w-0" data-field={key}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm text-foreground">{value}</dd></div>
  );

  const datedDays = (label: string, parts: readonly { on: string; days: number }[], testId: string) => table_(label, [t('colDate'), figures(t('colDays'))],
    [...parts].sort((a, b) => a.on.localeCompare(b.on)).map((part, i) => (
      <tr key={`${part.on}-${i}`}><td className={td}>{dated(part.on)}</td><td className={tdNum}>{formatDays(part.days)}</td></tr>
    )), testId);
  const daysByType = (label: string, parts: readonly { leaveTypeId: string; leaveType: string; days: number }[], testId: string) => table_(label, [t('colLeaveType'), figures(t('colDays'))],
    parts.filter((c) => c.days !== 0).map((c) => <tr key={c.leaveTypeId}><td className={td}>{c.leaveType}</td><td className={tdNum}>{formatDays(c.days)}</td></tr>), testId);

  const taken = borrower
    ? empty(t('borrowerNote', { pool }), 'leave-details-borrower-taken')
    : records == null ? recordsError : (
      <>
        {records.applications.length === 0 && (dv?.taken.other.length ?? 0) === 0 && ownWithoutBalance.length === 0 ? empty(t('noTaken'), 'leave-details-no-taken') : null}
        {records.applications.length > 0 && table_(tLm('colLeaveTaken'), [t('colLeaveDates'), figures(t('colDuration')), t('colStatus')], records.applications.map((a) => (
          <tr key={a.requestId} data-request-id={a.requestId}>
            <td className={td}><Link href={recordsHref(a.startDate)} className="text-primary hover:underline">{dated(a.startDate === a.endDate ? a.startDate : `${a.startDate} – ${a.endDate}`)}</Link></td>
            <td className={tdNum}>{formatDays(a.debited)}</td>
            <td className={td}>{STATUS_KEY[a.status] ? t(STATUS_KEY[a.status]) : a.status}</td>
          </tr>
        )), 'leave-details-taken')}
        {more(records.applicationsMore)}
        {ownWithoutBalance.length > 0 && <><p className="pt-1 text-muted-foreground">{t('lineWithoutBalance')}</p>{datedDays(t('lineWithoutBalance'), ownWithoutBalance, 'leave-details-taken-without-balance')}</>}
        {(dv?.taken.other.length ?? 0) > 0 && (
          <>
            <p className="pt-1 text-muted-foreground">{t('otherDeductions')}</p>
            {table_(t('otherDeductions'), [t('colDate'), t('colKind'), figures(t('colDays'))], dv!.taken.other.map((o, i) => (
              <tr key={`${o.effectiveOn}-${i}`}><td className={td}>{dated(o.effectiveOn)}</td><td className={td}>{o.kind ? t(`deduction_${o.kind}`) : (o.reason ?? notRecorded)}</td><td className={tdNum}>{formatDays(o.days)}</td></tr>
            )), 'leave-details-other-deductions')}
          </>
        )}
      </>
    );

  const pendingList = borrower ? empty(t('borrowerNote', { pool }), 'leave-details-borrower-pending')
    : (dv?.pending.length ?? 0) === 0 ? empty(t('noPending'), 'leave-details-no-pending')
    : table_(tLm('colPendingDuration'), [t('colLeaveDates'), figures(t('colDuration')), t('colStatus')], dv!.pending.map((p, i) => (
      <tr key={`${p.startDate}-${i}`}>
        <td className={td}><Link href={recordsHref(p.startDate)} className="text-primary hover:underline">{dated(p.startDate === p.endDate ? p.startDate : `${p.startDate} – ${p.endDate}`)}</Link></td>
        <td className={tdNum}>{formatDays(p.days)}</td>
        <td className={td}>{t('status_pending')}</td>
      </tr>
    )), 'leave-details-pending');

  const credits = (dv?.earned.credits.length ?? 0) === 0 ? empty(t('noCredits'), 'leave-details-no-credits')
    : table_(tf(LEAVE_FIGURE_LABEL_KEY.ytdEntitled), [t('colDate'), t('colKind'), figures(t('colDays'))], dv!.earned.credits.map((c, i) => (
      <tr key={`${c.effectiveOn}-${i}`} data-kind={c.kind}><td className={td}>{dated(c.effectiveOn)}</td><td className={td}>{t(`credit_${c.kind}`)}</td><td className={tdNum}>{formatDays(c.days)}</td></tr>
    )), 'leave-details-credits');

  // ── D. Transaction History: the records above, merged into one date-ordered list ─────────────────────────
  const history = entitlementTransactionHistory(bd, records, { borrower });
  const signed = (v: number) => (v > 0 ? `+${formatDays(v)}` : formatDays(v));
  const historyDetail = (kind: string, detail: string | null) =>
    kind === 'credit' && detail ? t(`credit_${detail}`)
      : kind === 'forfeit' && detail ? t(`forfeit_${detail}`)
      : kind === 'system_adjustment' && detail ? t(`system_${detail}`)
      : kind === 'other_deduction' && detail ? t(`deduction_${detail}`)
      : kind === 'taken' && detail && STATUS_KEY[detail] ? t(STATUS_KEY[detail])
      : null;
  const historyList = (
    <>
      {borrower && empty(t('historyBorrowerNote', { pool }), 'leave-details-history-borrower')}
      {history.recordsFailed && recordsError}
      {history.entries.length === 0 ? (history.recordsFailed ? null : empty(t('noHistory'), 'leave-details-no-history'))
        : table_(t('sectionHistory'), [t('colDate'), t('colType'), t('colReference'), t('colDescription'), figures(t('colDays')), t('colSource')], history.entries.map((e, i) => {
          const detail = historyDetail(e.kind, e.detail);
          return (
            <tr key={`${e.date}-${e.kind}-${i}`} data-kind={e.kind} data-source={e.source}>
              <td className={td}>{dated(e.date)}</td>
              <td className={td}>{t(`hist_${e.kind}`)}{detail && <span className="block text-muted-foreground">{detail}</span>}</td>
              <td className={`${td} tabular-nums`} data-col="reference">{e.reference ?? <span aria-label={t('noReference')}>—</span>}</td>
              <td className={td}>{e.requestId ? <Link href={recordsHref(e.date)} className="text-primary hover:underline">{dated(e.description ?? '')}</Link> : e.description ? dated(e.description) : '—'}</td>
              <td className={`${tdNum} ${e.days < 0 ? 'text-foreground' : 'text-emerald-800 dark:text-emerald-400'}`} data-col="days">{signed(e.days)}</td>
              <td className={td}>{t(`src_${e.source}`)}</td>
            </tr>
          );
        }), 'leave-details-history')}
      {more(history.more)}
    </>
  );

  const status = row.entitlementStatus;
  const eligibility = row.entitlementFromPool != null
    ? tMe('leaveBalanceTable.statusPooledEntitlement', { pool: row.entitlementFromPool })
    : status === 'no_eligibility_match' || status === 'no_entitlement_table' || status === 'from_credits' ? tMe(`leaveBalanceTable.${ENTITLEMENT_STATUS_LABEL_KEY[status]}`)
    : via === 'scheme' && dv?.entitlement.schemeName ? t('eligibleScheme', { scheme: dv.entitlement.schemeName })
    : t('eligible');

  return (
    <div className="space-y-3" id="leave-entitlement-details" data-testid="leave-entitlement-details" data-leave-type-id={row.leaveTypeId}>
      {section('config', t('sectionConfig'), (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          {field(t('table'), table ? <>{table}{viaText && <span className="block text-xs text-muted-foreground">{viaText}</span>}</> : t('noTable'), 'table')}
          {field(t('eligibility'), eligibility, 'eligibility')}
          {field(t('band'), band ? (band.toYears == null ? t('bandOpen', { from: band.fromYears }) : t('bandRange', { from: band.fromYears, to: band.toYears })) : notRecorded, 'band')}
          {field(t('annual'), days(bd.entitlement?.annualEntitlementDays), 'annual')}
          {field(t('effective'), effective, 'effective')}
          {field(t('period'), row.cycleStart && cycleEnd ? t(anniversary ? 'periodAnniversary' : 'periodCalendar', { from: row.cycleStart, to: cycleEnd }) : notRecorded, 'period')}
          {field(t('method'), dv?.earned.method ? t(`method_${dv.earned.method}`) : notRecorded, 'method')}
          {field(t('carry'), carry == null || carry.rule === 'not_recorded' ? notRecorded : carry.rule === 'off' ? t('carryOff')
            : carry.percent != null ? t('carryOnPercent', { days: formatDays(carry.maxDays), percent: carry.percent }) : t('carryOn', { days: formatDays(carry.maxDays) }), 'carry')}
        </dl>
      ))}

      {section('calculation', t('sectionCalculation'), (
        <>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {field(t('expected'), days(row.fullEntitlement), 'fullEntitlement')}
            {field(tf(LEAVE_FIGURE_LABEL_KEY.ytdEntitled), days(row.ytdEntitled), 'ytdEntitled')}
            {field(t('calcMethod'), dv?.earned.method ? t(`method_${dv.earned.method}`) : notRecorded, 'calcMethod')}
            {entitlementStatusNeedsNotice(status) && field(t('calcStatus'), tMe(`leaveBalanceTable.${ENTITLEMENT_STATUS_LABEL_KEY[status]}`), 'calcStatus')}
          </dl>
          {earnedBlock}
          {bd.entitlement && (
            <p className="text-xs text-muted-foreground" data-testid="leave-details-proration">
              {dv?.entitlement.benefitDate ? benefitDateLines(dv.entitlement.benefitDate)
                : bd.entitlement.prorated
                ? t('prorated', { eligible: bd.entitlement.eligibleCalendarDays ?? '—', inYear: bd.entitlement.daysInLeaveYear ?? '—', unrounded: formatDays(bd.entitlement.unroundedEntitlementDays) })
                : t('notProrated')}
              {bd.entitlement.roundingApplied ? ` ${t('rounded', { days: formatDays(bd.entitlement.displayEntitlementDays) })}` : ''}
            </p>
          )}
          <EntitlementBreakdown
            data={bd}
            summary={{ available: row.available }}
            visual={row.visual}
            asOf={row.asOf}
            triggerLabel={t('explain')}
            hrExplanation={row.hrExplanation}
            triggerClassName="whitespace-nowrap rounded-md border border-input bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-muted dark:hover:bg-muted/40"
          />
        </>
      ))}

      {section('movement', t('sectionMovement'), (
        <div>
          {movement('ytdEntitled', '', tf(LEAVE_FIGURE_LABEL_KEY.ytdEntitled), days(row.ytdEntitled), borrower ? empty(t('borrowerNote', { pool }), 'leave-details-borrower-earned') : credits)}
          {rounding !== 0 && movement('rounding', rounding > 0 ? '+' : '−', t('lineRounding'), formatDays(Math.abs(rounding)), <p>{t('roundingNote', { days: formatDays(bd.currentYearEntitlement) })}</p>)}
          {movement('broughtForward', '+', opening === row.broughtForward ? tInq('colBroughtForward') : t('lineOpening'), ofBalance(opening), borrower || (opening ?? 0) < 0 ? null : (
            bd.carriedForward > 0 || bd.broughtForward > 0 ? (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4" data-testid="leave-details-bf">
                <div><dt className="text-muted-foreground">{dated(t('bfFrom', { date: row.cycleStart ? dayBefore(row.cycleStart) : '—' }))}</dt></div>
                <div><dt className="text-muted-foreground">{t(bd.carriedForward === bd.broughtForward ? 'bfAmount' : 'bfWithinLimit')}</dt><dd>{formatDays(bd.carriedForward)}</dd></div>
                <div><dt className="text-muted-foreground">{t('bfRemaining')}</dt><dd>{formatDays(bd.carryForwardRemaining)}</dd></div>
                <div><dt className="text-muted-foreground">{t('bfExpiry')}</dt><dd>{bd.carryForwardExpiryDate ? dated(bd.carryForwardExpiryDate) : notRecorded}</dd></div>
              </dl>
            ) : empty(t('noBroughtForward'), 'leave-details-no-bf')
          ))}
          {movement('forfeitedBf', '−', tLm('colExpiredBf'), ofBalance(row.forfeitedBf == null ? null : bd.forfeitedThisCycle), borrower ? null : (
            <>
              {(dv?.forfeited.length ?? 0) === 0 ? empty(t('noForfeits'), 'leave-details-no-forfeits')
                : table_(tLm('colExpiredBf'), [t('colDate'), figures(t('colDays')), t('colReason')], dv!.forfeited.map((f, i) => (
                  <tr key={`${f.effectiveOn}-${i}`} data-kind={f.kind}><td className={td}>{dated(f.effectiveOn)}</td><td className={tdNum}>{formatDays(f.days)}</td><td className={td}>{t(`forfeit_${f.kind}`)}</td></tr>
                )), 'leave-details-forfeits')}
              {stillCounted > 0 && <p className="text-muted-foreground" data-testid="leave-details-forfeit-counted">{t('forfeitStillCounted', { days: formatDays(stillCounted) })}</p>}
            </>
          ))}
          {movement('adjustment', '+', tMe('leaveBalanceTable.colAdjustment'), ofBalance(row.adjustment), borrower ? null : (
            manual.length === 0 && system.length === 0 ? empty(t('noAdjustments'), 'leave-details-no-adjustments') : (
              <>
                {table_(tMe('leaveBalanceTable.colAdjustment'), [t('colDate'), figures(t('colDays')), t('colReason'), t('colMadeBy'), t('colMadeAt')], [
                  ...manual.map((m, i) => { const madeOn = m.record?.madeAt ?? m.record?.enteredAt; return (
                    <tr key={`m-${m.effectiveOn}-${i}`} data-adjustment="manual">
                      <td className={td}>{dated(m.effectiveOn)}</td>
                      <td className={tdNum}>{formatDays(m.days)}</td>
                      <td className={td}>{m.reason ?? notRecorded}
                        {m.record?.reversedAt && <span className="block text-muted-foreground" data-testid="leave-details-reversed">{dated(t('reversed', { name: m.record.reversedBy ?? t('notRecorded'), at: m.record.reversedAt.slice(0, 16) }))}</span>}
                      </td>
                      <td className={td} data-col="madeBy">{records == null ? recordsError : m.record?.madeBy ?? notRecorded}</td>
                      <td className={td} data-col="madeAt">{records == null ? null : madeOn ? dated(madeOn.slice(0, 16)) : notRecorded}</td>
                    </tr>
                  ); }),
                  ...system.map((s, i) => (
                    <tr key={`s-${s.effectiveOn}-${i}`} data-adjustment="system" data-kind={s.kind}>
                      <td className={td}>{dated(s.effectiveOn)}</td>
                      <td className={tdNum}>{formatDays(s.days)}</td>
                      <td className={td}>{t(`system_${s.kind}`)}</td>
                      <td className={td} data-col="madeBy">{t('automatic')}</td>
                      <td className={td} data-col="madeAt">—</td>
                    </tr>
                  )),
                ], 'leave-details-adjustments')}
                {more(records?.adjustmentsMore ?? false)}
              </>
            )
          ))}
          {movement('taken', '−', tLm('colLeaveTaken'), days(row.taken), taken)}
          {!borrower && (
            <>
              {(row.share ?? 0) !== 0 && movement('share', '−', t('lineSharedUse'), days(row.share), daysByType(t('lineSharedUse'), sharing.map((c) => ({ ...c, days: c.share })), 'leave-details-shared-use'))}
              {daysNoLongerShared !== 0 && movement('noLongerShared', '−', t('lineNoLongerShared'), formatDays(daysNoLongerShared), daysByType(t('lineNoLongerShared'), row.leaveYearUse?.noLongerShared ?? [], 'leave-details-no-longer-shared'))}
              {daysWithoutBalance !== 0 && movement('withoutBalance', '+', t('lineWithoutBalance'), formatDays(daysWithoutBalance), datedDays(t('lineWithoutBalance'), withoutBalance, 'leave-details-without-balance'))}
            </>
          )}
          {movement('pending', '−', tLm('colPendingDuration'), days(row.pending), pendingList)}
          {!borrower && (row.pendingShare ?? 0) !== 0 && movement('pendingShare', '−', t('linePendingShared'), days(row.pendingShare), daysByType(t('linePendingShared'), sharing.map((c) => ({ ...c, days: c.pendingShare })), 'leave-details-pending-shared'))}
          <dl>
            <div className="flex items-baseline justify-between gap-3 pt-2" data-field="available" data-testid="leave-details-movement-total">
              <dt className="pl-4 -indent-4 text-sm font-semibold text-foreground"><span aria-hidden className="inline-block w-4 indent-0 text-muted-foreground">=</span>{tf(LEAVE_FIGURE_LABEL_KEY.available)}</dt>
              {borrower ? (
                <dd className="text-sm text-muted-foreground" data-pooled="true">{tLm('usesPoolBalance', { pool })} · <span className="tabular-nums">{formatDays(row.available)}</span></dd>
              ) : (
                <dd className={`text-base font-semibold tabular-nums ${row.available < 0 ? 'text-destructive' : 'text-foreground'}`}>{formatDays(row.available)}</dd>
              )}
            </div>
            <div className="flex items-baseline justify-between gap-3 pt-1" data-field="overutilized">
              <dt className="text-xs text-muted-foreground">{tMe('leaveBalanceTable.colOverutilized')}</dt>
              <dd className={`text-sm tabular-nums ${(row.overutilized ?? 0) > 0 ? 'font-semibold text-destructive' : 'text-foreground'}`} data-over={(row.overutilized ?? 0) > 0 ? 'true' : undefined}>
                {days(row.overutilized)}{(row.overutilized ?? 0) > 0 && <span className="ml-1 text-xs font-normal">({t('overutilizedWord')})</span>}
              </dd>
            </div>
          </dl>
          {!borrower && <p className="pt-1 text-xs"><Link href={recordsHref(row.asOf)} className="text-primary underline underline-offset-4" data-testid="leave-details-records-link">{t('openRecords')}</Link></p>}
        </div>
      ))}

      {section('history', t('sectionHistory'), historyList)}
    </div>
  );
}

const STATUS_KEY: Record<string, string> = {
  pending: 'status_pending', approved: 'status_approved', rejected: 'status_rejected', cancelled: 'status_cancelled',
};
