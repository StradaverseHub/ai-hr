import Link from 'next/link';
import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { EntitlementBreakdown } from '@/components/leave/EntitlementBreakdown';
import { formatDays } from '@/lib/day-format';
import { LEAVE_FIGURE_LABEL_KEY, LEAVE_FIGURE_NS } from '@/lib/leave-figure-labels';
import { isPoolBorrower } from '@/lib/shared-leave-balance';
import type { LeaveManagementAdjustmentRecord } from '@/packs/leave/service';
import type { LeaveEntitlementDetails } from './overview-data';
import { WorkspaceViewLink } from './workspace-client';

type Open = Extract<LeaveEntitlementDetails, { open: true }>;

/** The day before an ISO date (UTC arithmetic on a date-only string). */
const dayBefore = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * e69ea031 — LEAVE ENTITLEMENT DETAILS AND BALANCE BREAKDOWN, below the overview on the same tab, for the row whose
 * View details was chosen (`?type=`). Four collapsible sections (native <details>, so they work without script):
 * Entitlement Configuration, Entitlement Summary, Balance Movement (each figure with its records) and Current
 * Balance.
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
  year,
  backHref,
  retryHref,
}: {
  details: Open;
  employmentId: string;
  year: number;
  /** The workspace address without `?type=`, anchored at the row (Back to Overview). */
  backHref: string;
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
  // Each application opens in Employee Leave Record, filtered to this employee and leave type (until the workspace's
  // own Leave Taken and Leave History tabs are built).
  const recordsHref = `/leave/employee-records?emp=${encodeURIComponent(employmentId)}&type=${encodeURIComponent(row.leaveTypeId)}`;
  const borrower = isPoolBorrower(row);
  const pool = row.sharedBalance?.sourceLeaveTypeName ?? '';

  const recordsError = (
    <div role="alert" className="space-y-1 text-xs" data-testid="leave-details-records-error">
      <p className="text-destructive">{t('recordsError')}</p>
      <Link href={retryHref} className="text-primary underline underline-offset-4">{t('retry')}</Link>
    </div>
  );
  const more = (shown: boolean) =>
    shown ? <p className="text-xs text-muted-foreground">{t('more', { count: 50 })} <Link href={recordsHref} className="text-primary underline underline-offset-4">{t('openRecords')}</Link></p> : null;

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

  const table_ = (head: string[], body: ReactNode, testId: string) => (
    <div className="overflow-x-auto">
      <table className="w-full text-xs" data-testid={testId}>
        <thead className="text-left text-muted-foreground"><tr>{head.map((h) => <th key={h} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-border">{body}</tbody>
      </table>
    </div>
  );
  const empty = (text: string, testId: string) => <p className="text-xs text-muted-foreground" data-testid={testId}>{text}</p>;
  const td = 'px-2 py-1 align-top';
  const tdNum = `${td} text-right tabular-nums`;

  const movement = (key: string, label: string, figure: ReactNode, body: ReactNode) => (
    <div className="space-y-1 border-b border-border py-2 last:border-b-0" data-testid={`leave-details-movement-${key}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-foreground">{label}</span>
        <span className="text-sm font-medium tabular-nums" data-figure={key}>{figure}</span>
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer text-primary">{t('showRecords')}</summary>
        <div className="mt-1 space-y-1">{body}</div>
      </details>
    </div>
  );
  const section = (key: string, title: string, children: ReactNode) => (
    <details open className="rounded-md border border-border" data-testid={`leave-details-section-${key}`}>
      <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-foreground">{title}</summary>
      <div className="space-y-2 px-3 pb-3">{children}</div>
    </details>
  );
  const field = (label: string, value: ReactNode, key: string) => (
    <div className="min-w-0" data-field={key}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm text-foreground">{value}</dd></div>
  );

  const taken = borrower
    ? empty(t('borrowerNote', { pool }), 'leave-details-borrower-taken')
    : records == null ? recordsError : (
      <>
        {records.applications.length === 0 && (dv?.taken.other.length ?? 0) === 0 ? empty(t('noTaken'), 'leave-details-no-taken') : null}
        {records.applications.length > 0 && table_([t('colLeaveDates'), t('colDuration'), t('colStatus')], records.applications.map((a) => (
          <tr key={a.requestId} data-request-id={a.requestId}>
            <td className={td}><Link href={recordsHref} className="text-primary hover:underline">{a.startDate === a.endDate ? a.startDate : `${a.startDate} – ${a.endDate}`}</Link></td>
            <td className={tdNum}>{formatDays(a.debited)}</td>
            <td className={td}>{STATUS_KEY[a.status] ? t(STATUS_KEY[a.status]) : a.status}</td>
          </tr>
        )), 'leave-details-taken')}
        {more(records.applicationsMore)}
        {(dv?.taken.other.length ?? 0) > 0 && (
          <>
            <p className="pt-1 text-muted-foreground">{t('otherDeductions')}</p>
            {table_([t('colDate'), t('colKind'), t('colDays')], dv!.taken.other.map((o, i) => (
              <tr key={`${o.effectiveOn}-${i}`}><td className={td}>{o.effectiveOn}</td><td className={td}>{o.kind ? t(`deduction_${o.kind}`) : (o.reason ?? notRecorded)}</td><td className={tdNum}>{formatDays(o.days)}</td></tr>
            )), 'leave-details-other-deductions')}
          </>
        )}
      </>
    );

  const pendingList = borrower ? empty(t('borrowerNote', { pool }), 'leave-details-borrower-pending')
    : (dv?.pending.length ?? 0) === 0 ? empty(t('noPending'), 'leave-details-no-pending')
    : table_([t('colLeaveDates'), t('colDuration'), t('colStatus')], dv!.pending.map((p, i) => (
      <tr key={`${p.startDate}-${i}`}>
        <td className={td}><Link href={recordsHref} className="text-primary hover:underline">{p.startDate === p.endDate ? p.startDate : `${p.startDate} – ${p.endDate}`}</Link></td>
        <td className={tdNum}>{formatDays(p.days)}</td>
        <td className={td}>{t('status_pending')}</td>
      </tr>
    )), 'leave-details-pending');

  return (
    <Card className="space-y-3 p-4" id="leave-entitlement-details" data-testid="leave-entitlement-details" data-leave-type-id={row.leaveTypeId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-foreground">{t('title', { type: row.leaveType, year })}</h3>
        <WorkspaceViewLink href={backHref} viewKey={`${year}|`} scope="details" className="text-sm text-primary underline underline-offset-4" data-testid="leave-details-back">
          {t('back')}
        </WorkspaceViewLink>
      </div>

      {section('config', t('sectionConfig'), (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          {field(t('leaveType'), row.leaveType, 'leaveType')}
          {field(t('table'), table ? <>{table}{viaText && <span className="block text-xs text-muted-foreground">{viaText}</span>}</> : t('noTable'), 'table')}
          {field(t('band'), band ? (band.toYears == null ? t('bandOpen', { from: band.fromYears }) : t('bandRange', { from: band.fromYears, to: band.toYears })) : notRecorded, 'band')}
          {field(t('annual'), days(bd.entitlement?.annualEntitlementDays), 'annual')}
          {field(t('effective'), effective, 'effective')}
          {field(t('period'), row.cycleStart && cycleEnd ? t(anniversary ? 'periodAnniversary' : 'periodCalendar', { from: row.cycleStart, to: cycleEnd }) : notRecorded, 'period')}
          {field(t('method'), dv?.earned.method ? t(`method_${dv.earned.method}`) : notRecorded, 'method')}
          {field(t('carry'), carry == null || carry.rule === 'not_recorded' ? notRecorded : carry.rule === 'off' ? t('carryOff')
            : carry.percent != null ? t('carryOnPercent', { days: formatDays(carry.maxDays), percent: carry.percent }) : t('carryOn', { days: formatDays(carry.maxDays) }), 'carry')}
        </dl>
      ))}

      {section('summary', t('sectionSummary'), (
        <>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {field(tLm('colTotalEntitlement'), days(row.fullEntitlement), 'fullEntitlement')}
            {field(tf(LEAVE_FIGURE_LABEL_KEY.ytdEntitled), days(row.ytdEntitled), 'ytdEntitled')}
          </dl>
          {bd.entitlement && (
            <p className="text-xs text-muted-foreground" data-testid="leave-details-proration">
              {bd.entitlement.prorated
                ? t('prorated', { eligible: bd.entitlement.eligibleCalendarDays ?? '—', inYear: bd.entitlement.daysInLeaveYear ?? '—', unrounded: formatDays(bd.entitlement.unroundedEntitlementDays) })
                : t('notProrated')}
              {bd.entitlement.roundingApplied ? ` ${t('rounded', { days: formatDays(bd.entitlement.displayEntitlementDays) })}` : ''}
            </p>
          )}
          <p className="pt-1 text-xs font-medium text-foreground">{t('credits')}</p>
          {(dv?.earned.credits.length ?? 0) === 0 ? empty(t('noCredits'), 'leave-details-no-credits')
            : table_([t('colDate'), t('colKind'), t('colDays')], dv!.earned.credits.map((c, i) => (
              <tr key={`${c.effectiveOn}-${i}`} data-kind={c.kind}><td className={td}>{c.effectiveOn}</td><td className={td}>{t(`credit_${c.kind}`)}</td><td className={tdNum}>{formatDays(c.days)}</td></tr>
            )), 'leave-details-credits')}
        </>
      ))}

      {section('movement', t('sectionMovement'), (
        <div>
          {movement('broughtForward', tInq('colBroughtForward'), days(row.broughtForward), (
            bd.carriedForward > 0 || bd.broughtForward > 0 ? (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4" data-testid="leave-details-bf">
                <div><dt className="text-muted-foreground">{t('bfFrom', { date: row.cycleStart ? dayBefore(row.cycleStart) : '—' })}</dt></div>
                <div><dt className="text-muted-foreground">{t('bfAmount')}</dt><dd>{formatDays(bd.carriedForward)}</dd></div>
                <div><dt className="text-muted-foreground">{t('bfRemaining')}</dt><dd>{formatDays(bd.carryForwardRemaining)}</dd></div>
                <div><dt className="text-muted-foreground">{t('bfExpiry')}</dt><dd>{bd.carryForwardExpiryDate ?? notRecorded}</dd></div>
              </dl>
            ) : empty(t('noBroughtForward'), 'leave-details-no-bf')
          ))}
          {movement('forfeitedBf', tLm('colExpiredBf'), days(row.forfeitedBf), (
            (dv?.forfeited.length ?? 0) === 0 ? empty(t('noForfeits'), 'leave-details-no-forfeits')
              : table_([t('colDate'), t('colDays'), t('colReason')], dv!.forfeited.map((f, i) => (
                <tr key={`${f.effectiveOn}-${i}`} data-kind={f.kind}><td className={td}>{f.effectiveOn}</td><td className={tdNum}>{formatDays(f.days)}</td><td className={td}>{t(`forfeit_${f.kind}`)}</td></tr>
              )), 'leave-details-forfeits')
          ))}
          {movement('adjustment', tMe('leaveBalanceTable.colAdjustment'), days(row.adjustment), (
            manual.length === 0 && system.length === 0 ? empty(t('noAdjustments'), 'leave-details-no-adjustments') : (
              <>
                {table_([t('colDate'), t('colDays'), t('colReason'), t('colMadeBy'), t('colMadeAt')], [
                  ...manual.map((m, i) => (
                    <tr key={`m-${m.effectiveOn}-${i}`} data-adjustment="manual">
                      <td className={td}>{m.effectiveOn}</td>
                      <td className={tdNum}>{formatDays(m.days)}</td>
                      <td className={td}>{m.reason ?? notRecorded}
                        {m.record?.reversedAt && <span className="block text-muted-foreground" data-testid="leave-details-reversed">{t('reversed', { name: m.record.reversedBy ?? t('notRecorded'), at: m.record.reversedAt.slice(0, 16) })}</span>}
                      </td>
                      <td className={td} data-col="madeBy">{records == null ? recordsError : m.record?.madeBy ?? notRecorded}</td>
                      <td className={td} data-col="madeAt">{records == null ? null : (m.record?.madeAt ?? m.record?.enteredAt)?.slice(0, 16) ?? notRecorded}</td>
                    </tr>
                  )),
                  ...system.map((s, i) => (
                    <tr key={`s-${s.effectiveOn}-${i}`} data-adjustment="system" data-kind={s.kind}>
                      <td className={td}>{s.effectiveOn}</td>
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
          {movement('taken', tLm('colLeaveTaken'), days(row.taken), taken)}
          {movement('pending', tLm('colPendingDuration'), days(row.pending), pendingList)}
          {!borrower && <p className="pt-1 text-xs"><Link href={recordsHref} className="text-primary underline underline-offset-4" data-testid="leave-details-records-link">{t('openRecords')}</Link></p>}
        </div>
      ))}

      {section('balance', t('sectionBalance'), (
        <>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            <div data-field="available"><dt className="text-xs text-muted-foreground">{tf(LEAVE_FIGURE_LABEL_KEY.available)}</dt>
              <dd className={`text-base font-semibold tabular-nums ${row.available < 0 ? 'text-destructive' : 'text-foreground'}`}>{formatDays(row.available)}</dd></div>
            <div data-field="overutilized"><dt className="text-xs text-muted-foreground">{tMe('leaveBalanceTable.colOverutilized')}</dt>
              <dd className={`text-sm tabular-nums ${(row.overutilized ?? 0) > 0 ? 'font-semibold text-destructive' : 'text-foreground'}`} data-over={(row.overutilized ?? 0) > 0 ? 'true' : undefined}>{days(row.overutilized)}</dd></div>
          </dl>
          <EntitlementBreakdown
            data={bd}
            summary={{ available: row.available }}
            visual={row.visual}
            asOf={row.asOf}
            action="/leave/employee-balances"
            hiddenParams={{ emp: employmentId }}
            triggerLabel={t('explain')}
            hrExplanation={row.hrExplanation}
            triggerClassName="whitespace-nowrap rounded-md border border-input bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-muted dark:hover:bg-muted/40"
          />
        </>
      ))}
    </Card>
  );
}

const STATUS_KEY: Record<string, string> = {
  pending: 'status_pending', approved: 'status_approved', rejected: 'status_rejected', cancelled: 'status_cancelled',
};
