import Link from 'next/link';
import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { AlertTriangle } from 'lucide-react';
import { Card } from '@/components/ui';
import { formatDays } from '@/lib/day-format';
import { LEAVE_FIGURE_LABEL_KEY, LEAVE_FIGURE_NS } from '@/lib/leave-figure-labels';
import { leaveAssignmentForwardHref } from '@/lib/leave-configuration-tabs';
import { detailsButtonId, groupOverviewRows, overviewFilterFacts, zeroBalanceReason } from '@/lib/leave-entitlement-overview';
import { isPoolBorrower, poolBadges } from '@/lib/shared-leave-balance';
import type { LeaveEntitlementOverview, LeaveEntitlementOverviewRow } from './overview-data';
import { LeaveYearSelect, WorkspaceViewLink } from './workspace-client';
import { OverviewFilters } from './entitlement-drawer';
import { fold } from './folded-rows';

/**
 * faec69d3 — THE LEAVE ENTITLEMENT TAB: the Leave Year selector, then one row per leave type that applies to the
 * employee, with Employee Balances' figures under the names this plan gives them.
 *
 * 6da9ffc4 — A COMPACT OVERVIEW. Seven figure columns in the reporter's order (Annual Entitlement, Earned to Date,
 * Brought Forward, Adjustment, Leave Taken, Pending, Available Balance) and Details. Expired Brought Forward and
 * Overutilized left the table for the drawer; whenever either is not zero it is still on the overview, as a label
 * under the leave type's name (Overutilized in red WITH the word, never colour alone). A search box and four quick
 * filters (./entitlement-drawer.tsx) hide rows on screen; they never change a figure. The headings stay in view
 * (sticky) and the table fits a laptop: horizontal scrolling is kept only below `lg`. 1e25a432: beside the open employee list
 * a laptop has less room than the table needs, and there every row is a block (./folded-rows.ts).
 *
 * ⚠️ A MISSING FIGURE IS "—", NEVER 0.00. `formatDays(null)` is the em dash; here it also carries a hint ("not
 * available for this leave type"), so nobody reads a missing figure as a zero balance.
 *
 * SHARED BALANCES ARE ONE BALANCE (6da9ffc4). Leave types that share a pool are grouped under one heading naming the
 * pool and every type that uses it. The pool's own row shows the shared Available Balance; a borrower's Available
 * cell says whose balance it uses instead of repeating the figure. A pooled borrower's days appear once: Employee
 * Balances' row already reports them under Share with 0.00 under Taken and Pending (2a57a007), so the borrower's row
 * says under its name how many days it used from the pool, and the pool's row how many were used as each borrower.
 *
 * WHY A FIGURE READS ZERO (6da9ffc4). A short reason under the name, from the reasons the system already works out
 * (`zeroBalanceReason`, lib/leave-entitlement-overview.ts): amber with a warning sign only where HR must change a
 * setting, grey for a normal state, nothing for a generated row.
 *
 * THE EMPLOYEE'S OWN LEAVE TYPES ONLY (639fc85c, `applicableOverview`): the page hands over a list without the leave types no
 * entitlement table gives them. One grey line under the table says how many were left out although they have tables, with a
 * link to this employee's tables: a table set up wrongly looks exactly like a leave type that does not apply.
 *
 * Details opens the right-side drawer for the row (`?type=`, ./entitlement-drawer.tsx); the row is highlighted while
 * its drawer is open and focus returns to its Details button when the drawer closes.
 */
export async function EntitlementOverview({
  overview,
  notCovered = 0,
  action,
  hidden,
  selectedType = null,
}: {
  overview: LeaveEntitlementOverview;
  /** 639fc85c — leave types with entitlement tables that are not listed because none of the tables covers this employee. */
  notCovered?: number;
  /** The workspace address and the parameters a year change keeps (employee, tab, panel search, open leave type). */
  action: string;
  hidden: Record<string, string>;
  /** e69ea031 — the leave type whose Details drawer is open (highlighted here). */
  selectedType?: string | null;
}) {
  const t = await getTranslations('admin.leaveManagement');
  const tMy = await getTranslations('leave.myLeave');
  const tInq = await getTranslations('leave.inquiry');
  const tMe = await getTranslations('me');
  const tOwn = await getTranslations('leaveDetails');
  const tf = await getTranslations(LEAVE_FIGURE_NS);
  const { rows, years, selectedYear, currentYear } = overview;
  const missing = t('missingFigure');
  const emp = encodeURIComponent(overview.employmentId);
  const tableId = 'leave-entitlement-overview-table';

  /** The column names: the headings, and above each figure where a row is a block (1e25a432). */
  const col = {
    fullEntitlement: t('colAnnualEntitlement'), ytdEntitled: tf(LEAVE_FIGURE_LABEL_KEY.ytdEntitled), broughtForward: tInq('colBroughtForward'),
    adjustment: tMe('leaveBalanceTable.colAdjustment'), taken: t('colLeaveTaken'), pending: t('colPendingDuration'), available: tf(LEAVE_FIGURE_LABEL_KEY.available),
  };

  const figure = (v: number | null) =>
    v == null ? <span title={missing} aria-label={missing} data-figure="missing">—</span> : formatDays(v);

  /** 639fc85c — Brought Forward and Adjustment belong to a balance. A leave type that uses another one's has none of its own, and
   *  repeating that balance's here would show one balance twice. */
  const ownFigure = (r: LeaveEntitlementOverviewRow, v: number | null) => {
    if (!isPoolBorrower(r)) return figure(v);
    const uses = t('usesPoolBalance', { pool: r.sharedBalance!.sourceLeaveTypeName });
    return <span title={uses} aria-label={uses} data-figure="pooled">—</span>;
  };

  const captions = (r: LeaveEntitlementOverviewRow) => {
    const notes: string[] = [];
    if (r.cycleStart && r.cycleEnd && !r.cycleStart.endsWith('-01-01')) notes.push(t('cycleCaption', { from: r.cycleStart, to: r.cycleEnd }));
    if (r.sharedBalance && isPoolBorrower(r)) {
      if (r.share) notes.push(t('borrowerShare', { pool: r.sharedBalance.sourceLeaveTypeName, v: formatDays(r.share) }));
      if (r.pendingShare) notes.push(t('borrowerPendingShare', { pool: r.sharedBalance.sourceLeaveTypeName, v: formatDays(r.pendingShare) }));
    } else if (r.sharedBalance) {
      for (const c of poolBadges(r.sharedBalance, 'share')) notes.push(t('poolShare', { type: c.leaveType, v: formatDays(c.share) }));
    }
    return notes;
  };

  /** The reason a figure reads what it reads, in its own voice (amber + warning sign, or grey). */
  const reason = (r: LeaveEntitlementOverviewRow) => {
    const z = zeroBalanceReason(r);
    if (!z) return null;
    const text = z.kind === 'pooled' ? tMe(`leaveBalanceTable.${z.labelKey}`, { pool: z.pool })
      : z.kind === 'fully_used' ? t('zeroFullyUsed')
      : z.kind === 'per_event' ? tOwn('perEvent')
      : z.kind === 'recorded_only' ? t('reasonRecordedOnly')
      : tMe(`leaveBalanceTable.${z.labelKey}`);
    const tip = z.kind === 'status' && z.tipKey ? tMe(`leaveBalanceTable.${z.tipKey}`) : undefined;
    return (
      <div
        className={`mt-0.5 flex items-start gap-1 text-xs ${z.tone === 'warn' ? 'text-amber-800 dark:text-amber-400' : 'text-muted-foreground'}`}
        data-testid="leave-entitlement-reason"
        data-tone={z.tone}
        data-reason={z.kind === 'status' ? z.labelKey : z.kind}
        title={tip}
      >
        {z.tone === 'warn' && <><AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden /><span className="sr-only">{t('needsAttention')}: </span></>}
        <span>{text}</span>
      </div>
    );
  };

  /** Expired Brought Forward and Overutilized, under the name, only when not zero; both belong to the balance (639fc85c). */
  const labels = (r: LeaveEntitlementOverviewRow) => {
    if (isPoolBorrower(r)) return null;
    const out: ReactNode[] = [];
    if ((r.forfeitedBf ?? 0) !== 0) {
      out.push(<span key="bf" data-label="forfeitedBf" className="rounded border border-border px-1 text-muted-foreground">{t('labelExpiredBf', { v: formatDays(r.forfeitedBf!) })}</span>);
    }
    if ((r.overutilized ?? 0) > 0) {
      out.push(<span key="over" data-label="overutilized" className="rounded border border-destructive/40 px-1 font-medium text-destructive">{t('labelOverutilized', { v: formatDays(r.overutilized!) })}</span>);
    }
    return out.length > 0 ? <div className="mt-1 flex flex-wrap gap-1 text-[11px]" data-testid="leave-entitlement-labels">{out}</div> : null;
  };

  const th = 'px-2 py-2 font-medium align-bottom';
  const thNum = `${th} text-right`;
  const tdNum = `whitespace-nowrap px-2 py-2 text-right align-top tabular-nums ${fold.cell}`;
  // The headings stay in view while the page scrolls (sticky top); the name column stays in view while a narrow
  // table scrolls sideways (sticky left, only while its box is too narrow to hold it).
  const stickyHead = 'sticky top-0 z-10 bg-muted';
  const stickyName = 'sticky left-0 z-[5] bg-card @min-[57.5rem]:[&:not(:lang(ta))]:static';
  const availableCls = 'bg-muted/60 font-semibold';
  const viewKeyFor = Object.fromEntries(years.map((y) => [String(y), `entitlement|${y}`]));
  /** e69ea031 — a row's Details address: this employee, tab, year and panel search, plus the leave type. */
  const detailsHref = (typeId: string) => {
    const qs = new URLSearchParams(hidden);
    qs.delete('type');
    if (selectedYear !== currentYear) qs.set('leaveYear', String(selectedYear));
    qs.set('type', typeId);
    return `${action}?${qs.toString()}`;
  };
  const groups = groupOverviewRows(rows);
  const COLS = 9;

  const rowFor = (r: LeaveEntitlementOverviewRow, poolId: string | null) => {
    const notes = captions(r);
    const selected = r.leaveTypeId === selectedType;
    const borrower = isPoolBorrower(r);
    const facts = overviewFilterFacts(r);
    return (
      <tr
        key={r.leaveTypeId}
        role="row"
        id={`leave-entitlement-row-${r.leaveTypeId}`}
        data-testid="leave-entitlement-overview-row"
        data-leave-type-id={r.leaveTypeId}
        data-selected={selected ? 'true' : undefined}
        data-filter-row=""
        data-search={facts.search}
        data-balance={facts.balance}
        data-shared={facts.shared ? 'true' : undefined}
        data-group={poolId ?? undefined}
        data-borrower={borrower ? 'true' : undefined}
        className={`${fold.row} ${selected ? 'bg-primary/10' : ''}`}
      >
        <th scope="row" role="rowheader" className={`px-2 py-2 text-left align-top font-normal ${stickyName} ${selected ? 'bg-primary/10' : ''} ${borrower ? 'pl-6' : ''} ${fold.name}`}>
          <div className="font-medium text-foreground">{r.leaveType}</div>
          {r.code && <div className="text-xs text-muted-foreground">{r.code}</div>}
          {notes.length > 0 && (
            <div className="mt-0.5 space-y-0.5 text-xs text-muted-foreground" data-testid="leave-entitlement-overview-caption">
              {notes.map((n) => <div key={n}>{n}</div>)}
            </div>
          )}
          {reason(r)}
          {labels(r)}
        </th>
        <td role="cell" data-label={col.fullEntitlement} className={tdNum} data-col="fullEntitlement">{figure(r.fullEntitlement)}</td>
        <td role="cell" data-label={col.ytdEntitled} className={tdNum} data-col="ytdEntitled">{figure(r.ytdEntitled)}</td>
        <td role="cell" data-label={col.broughtForward} className={tdNum} data-col="broughtForward">{ownFigure(r, r.broughtForward)}</td>
        <td role="cell" data-label={col.adjustment} className={tdNum} data-col="adjustment">{ownFigure(r, r.adjustment)}</td>
        <td role="cell" data-label={col.taken} className={tdNum} data-col="taken">{figure(r.taken)}</td>
        <td role="cell" data-label={col.pending} className={tdNum} data-col="pending">{figure(r.pending)}</td>
        {borrower ? (
          <td role="cell" data-label={col.available} className={`px-2 py-2 text-right align-top text-xs ${availableCls} font-normal text-muted-foreground ${fold.cell}`} data-col="available" data-pooled="true">
            {t('usesPoolBalance', { pool: r.sharedBalance!.sourceLeaveTypeName })}
          </td>
        ) : (
          <td
            role="cell"
            data-label={col.available}
            className={`${tdNum} ${availableCls} ${r.available < 0 ? 'text-destructive' : 'text-foreground'}`}
            data-col="available"
            data-negative={r.available < 0 ? 'true' : undefined}
          >
            {figure(r.available)}
          </td>
        )}
        <td role="cell" className={`px-2 py-2 align-top ${fold.action}`}>
          {r.breakdown && r.cycleStart ? (
            <WorkspaceViewLink
              href={detailsHref(r.leaveTypeId)}
              viewKey={`${selectedYear}|${r.leaveTypeId}`}
              scope="details"
              scroll={false}
              id={detailsButtonId(r.leaveTypeId)}
              data-testid="view-details"
              data-leave-type-id={r.leaveTypeId}
              aria-haspopup="dialog"
              aria-label={t('viewDetailsFor', { type: r.leaveType })}
              aria-current={selected ? 'true' : undefined}
              className="whitespace-nowrap rounded-md border border-input bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary dark:hover:bg-muted/40"
            >
              {t('viewDetails')}
            </WorkspaceViewLink>
          ) : (
            <span title={missing} className="text-muted-foreground">—</span>
          )}
        </td>
      </tr>
    );
  };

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
        <>
          <OverviewFilters
            tableId={tableId}
            rows={groups.flatMap((g) => g.rows.map((r) => ({ id: r.leaveTypeId, group: g.pool?.sourceLeaveTypeId ?? null, facts: overviewFilterFacts(r) })))}
          />
          {/* The room the table really has decides, not the screen: the menu and the employee list take some of it. From 57.5rem
              up the table fits, because its headings wrap, and they stick to the page; below that it scrolls sideways. Tamil
              words are longer and only just fit there, so in Tamil it can always scroll. On a wide screen it does not scroll
              below that, its rows are blocks (1e25a432). */}
          <div className="@container">
          <div className={`overflow-x-auto @min-[57.5rem]:[&:not(:lang(ta))]:overflow-visible ${fold.box}`} role="region" aria-label={t('overviewTitle')} tabIndex={0}>
            <table id={tableId} role="table" className={`w-full text-sm ${fold.table}`} data-wrap-headings data-testid="leave-entitlement-overview-table">
              <thead role="rowgroup" className={`text-left text-xs uppercase text-muted-foreground ${fold.head}`}>
                <tr role="row">
                  <th scope="col" role="columnheader" className={`${th} ${stickyHead} left-0 z-20 min-w-[11rem]`}>{t('colLeaveType')}</th>
                  <th scope="col" role="columnheader" className={`${thNum} ${stickyHead}`}>{col.fullEntitlement}</th>
                  <th scope="col" role="columnheader" className={`${thNum} ${stickyHead}`}>{col.ytdEntitled}</th>
                  <th scope="col" role="columnheader" className={`${thNum} ${stickyHead}`}>{col.broughtForward}</th>
                  <th scope="col" role="columnheader" className={`${thNum} ${stickyHead}`}>{col.adjustment}</th>
                  <th scope="col" role="columnheader" className={`${thNum} ${stickyHead}`}>{col.taken}</th>
                  <th scope="col" role="columnheader" className={`${thNum} ${stickyHead}`}>{col.pending}</th>
                  <th scope="col" role="columnheader" className={`${thNum} ${stickyHead} ${availableCls}`}>{col.available}</th>
                  <th scope="col" role="columnheader" className={`${th} ${stickyHead}`}>{t('colDetails')}</th>
                </tr>
              </thead>
              <tbody role="rowgroup" className={`divide-y divide-border ${fold.body}`}>
                {groups.flatMap((g) => {
                  if (!g.pool) return g.rows.map((r) => rowFor(r, null));
                  const poolId = g.pool.sourceLeaveTypeId;
                  return [
                    <tr key={`pool-${poolId}`} role="row" data-group-heading={poolId} data-testid="leave-entitlement-pool-heading" className={`bg-muted/30 ${fold.whole}`}>
                      <th scope="colgroup" role="columnheader" colSpan={COLS} className={`px-2 py-1.5 text-left text-xs font-medium text-foreground ${fold.whole} lg:@max-[57.5rem]:px-4`}>
                        {t('poolGroupHeading', { pool: g.pool.sourceLeaveTypeName, types: g.pool.contributingLeaveTypes.join(', ') })}
                      </th>
                    </tr>,
                    ...g.rows.map((r) => rowFor(r, poolId)),
                  ];
                })}
              </tbody>
            </table>
          </div>
          </div>
        </>
      )}

      {notCovered > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="leave-entitlement-overview-not-covered">
          {t('notCoveredNotice', { count: notCovered })}{' '}
          <Link href={leaveAssignmentForwardHref({ explainEmployment: overview.employmentId, explainAsOf: overview.asOf })} className="text-primary underline underline-offset-4">{t('notCoveredLink')}</Link>
        </p>
      )}
      {overview.ineligibleWithDays > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="leave-entitlement-overview-ineligible">
          {t('ineligibleNotice', { count: overview.ineligibleWithDays })}{' '}
          {overview.ineligibleNames.length > 0 && <span data-testid="leave-entitlement-overview-ineligible-names">{t('ineligibleNames', { names: overview.ineligibleNames.join(', ') })}{' '}</span>}
          <Link href={`/leave/employee-balances?emp=${emp}`} className="text-primary underline underline-offset-4">{t('ineligibleLink')}</Link>
        </p>
      )}
    </Card>
  );
}
