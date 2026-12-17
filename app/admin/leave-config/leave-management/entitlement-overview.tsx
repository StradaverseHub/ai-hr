import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { EntitlementBreakdown } from '@/components/leave/EntitlementBreakdown';
import { formatDays } from '@/lib/day-format';
import { LEAVE_FIGURE_LABEL_KEY, LEAVE_FIGURE_NS } from '@/lib/leave-figure-labels';
import { isPoolBorrower, otherContributors, poolBadges } from '@/lib/shared-leave-balance';
import type { LeaveEntitlementOverview, LeaveEntitlementOverviewRow } from './overview-data';
import { LeaveYearSelect } from './workspace-client';

/**
 * faec69d3 — THE LEAVE ENTITLEMENT TAB: the Leave Year selector, then one row per leave type that applies to the
 * employee, with Employee Balances' figures under the names this plan gives them.
 *
 * ⚠️ A MISSING FIGURE IS "—", NEVER 0.00. `formatDays(null)` is the em dash; here it also carries a hint ("not
 * available for this leave type"), so nobody reads a missing figure as a zero balance.
 *
 * A POOLED BORROWER'S DAYS APPEAR ONCE. Employee Balances' row already reports a borrower's days under Share and
 * shows 0.00 under Taken and Pending (2a57a007); this table has no Share column, so the borrower's row says under
 * its name how many days it used from the pool's balance, and the pool's row says how many were used as each
 * borrower. The days are counted once, in the pool's Available Balance, exactly as on Employee Balances.
 *
 * View details opens the existing read-only breakdown panel from the row's own breakdown (no second read).
 */
export async function EntitlementOverview({
  overview,
  action,
  hidden,
}: {
  overview: LeaveEntitlementOverview;
  /** The workspace address and the parameters a year change keeps (employee, tab, panel search). */
  action: string;
  hidden: Record<string, string>;
}) {
  const t = await getTranslations('admin.leaveManagement');
  const tMy = await getTranslations('leave.myLeave');
  const tInq = await getTranslations('leave.inquiry');
  const tMe = await getTranslations('me');
  const tf = await getTranslations(LEAVE_FIGURE_NS);
  const { rows, years, selectedYear, currentYear } = overview;
  const missing = t('missingFigure');
  const emp = encodeURIComponent(overview.employmentId);

  const figure = (v: number | null) =>
    v == null ? <span title={missing} aria-label={missing} data-figure="missing">—</span> : formatDays(v);

  const captions = (r: LeaveEntitlementOverviewRow) => {
    const notes: string[] = [];
    if (r.cycleStart && r.cycleEnd && !r.cycleStart.endsWith('-01-01')) notes.push(t('cycleCaption', { from: r.cycleStart, to: r.cycleEnd }));
    if (r.sharedBalance && otherContributors(r.sharedBalance, r.leaveType).length > 0) {
      notes.push(tInq('sharedBalanceWith', { pool: r.sharedBalance.sourceLeaveTypeName, types: otherContributors(r.sharedBalance, r.leaveType).join(', ') }));
    }
    if (r.sharedBalance && isPoolBorrower(r)) {
      if (r.share) notes.push(t('borrowerShare', { pool: r.sharedBalance.sourceLeaveTypeName, v: formatDays(r.share) }));
      if (r.pendingShare) notes.push(t('borrowerPendingShare', { pool: r.sharedBalance.sourceLeaveTypeName, v: formatDays(r.pendingShare) }));
    } else if (r.sharedBalance) {
      for (const c of poolBadges(r.sharedBalance, 'share')) notes.push(t('poolShare', { type: c.leaveType, v: formatDays(c.share) }));
    }
    return notes;
  };

  const th = 'whitespace-nowrap px-3 py-2 font-medium';
  const thNum = `${th} text-right`;
  const tdNum = 'whitespace-nowrap px-3 py-2 text-right tabular-nums';
  const sticky = 'sticky left-0 z-10 bg-card';
  const availableCls = 'bg-muted/60 font-semibold';
  const viewKeyFor = Object.fromEntries(years.map((y) => [String(y), `entitlement|${y}`]));

  return (
    <Card className="space-y-3 p-4" data-testid="leave-entitlement-overview" data-leave-year={selectedYear} data-as-of={overview.asOf}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{t('overviewTitle')}</h3>
          <p className="text-xs text-muted-foreground">
            {selectedYear === currentYear ? t('overviewAsOfToday', { date: overview.asOf }) : t('overviewAsOfYear', { year: selectedYear })}
          </p>
        </div>
        <LeaveYearSelect
          action={action}
          hidden={hidden}
          years={years}
          selected={selectedYear}
          label={tMy('yearLabel')}
          applyLabel={tMy('yearApply')}
          viewKeyFor={viewKeyFor}
        />
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground" data-testid="leave-entitlement-overview-empty">
          {t('overviewEmpty', { year: selectedYear })}
        </p>
      ) : (
        <div className="overflow-x-auto" role="region" aria-label={t('overviewTitle')} tabIndex={0}>
          <table className="w-full text-sm" data-testid="leave-entitlement-overview-table">
            <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className={`${th} sticky left-0 z-10 bg-muted`}>{t('colLeaveType')}</th>
                <th className={thNum}>{t('colTotalEntitlement')}</th>
                <th className={thNum}>{tf(LEAVE_FIGURE_LABEL_KEY.ytdEntitled)}</th>
                <th className={thNum}>{tInq('colBroughtForward')}</th>
                <th className={thNum}>{t('colExpiredBf')}</th>
                <th className={thNum}>{tMe('leaveBalanceTable.colAdjustment')}</th>
                <th className={thNum}>{t('colLeaveTaken')}</th>
                <th className={thNum}>{t('colPendingDuration')}</th>
                <th className={`${thNum} ${availableCls}`}>{tf(LEAVE_FIGURE_LABEL_KEY.available)}</th>
                <th className={thNum}>{tMe('leaveBalanceTable.colOverutilized')}</th>
                <th className={th}>{t('colDetails')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => {
                const notes = captions(r);
                return (
                  <tr key={r.leaveTypeId} data-testid="leave-entitlement-overview-row" data-leave-type-id={r.leaveTypeId}>
                    <td className={`px-3 py-2 align-top ${sticky}`}>
                      <div className="font-medium text-foreground">{r.leaveType}</div>
                      {r.code && <div className="text-xs text-muted-foreground">{r.code}</div>}
                      {notes.length > 0 && (
                        <div className="mt-0.5 space-y-0.5 text-xs text-muted-foreground" data-testid="leave-entitlement-overview-caption">
                          {notes.map((n) => <div key={n}>{n}</div>)}
                        </div>
                      )}
                    </td>
                    <td className={tdNum} data-col="fullEntitlement">{figure(r.fullEntitlement)}</td>
                    <td className={tdNum} data-col="ytdEntitled">{figure(r.ytdEntitled)}</td>
                    <td className={tdNum} data-col="broughtForward">{figure(r.broughtForward)}</td>
                    <td className={tdNum} data-col="forfeitedBf">{figure(r.forfeitedBf)}</td>
                    <td className={tdNum} data-col="adjustment">{figure(r.adjustment)}</td>
                    <td className={tdNum} data-col="taken">{figure(r.taken)}</td>
                    <td className={tdNum} data-col="pending">{figure(r.pending)}</td>
                    <td
                      className={`${tdNum} ${availableCls} ${r.available < 0 ? 'text-destructive' : 'text-foreground'}`}
                      data-col="available"
                      data-negative={r.available < 0 ? 'true' : undefined}
                    >
                      {figure(r.available)}
                    </td>
                    <td className={tdNum} data-col="overutilized">{figure(r.overutilized)}</td>
                    <td className="px-3 py-2">
                      {r.breakdown ? (
                        <EntitlementBreakdown
                          data={r.breakdown}
                          summary={{ available: r.available }}
                          visual={r.visual}
                          asOf={r.asOf}
                          action="/leave/employee-balances"
                          hiddenParams={{ emp: overview.employmentId }}
                          triggerLabel={t('viewDetails')}
                          hrExplanation={r.hrExplanation}
                          triggerClassName="whitespace-nowrap rounded-md border border-input bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-muted dark:hover:bg-muted/40"
                        />
                      ) : (
                        <span title={missing} className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {overview.ineligibleWithDays > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="leave-entitlement-overview-ineligible">
          {t('ineligibleNotice', { count: overview.ineligibleWithDays })}{' '}
          <Link href={`/leave/employee-balances?emp=${emp}`} className="text-primary underline underline-offset-4">{t('ineligibleLink')}</Link>
        </p>
      )}
    </Card>
  );
}
