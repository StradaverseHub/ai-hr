import { ExportDownloadLink } from '@/components/export-download-link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Download } from 'lucide-react';

import { scopedSession } from '@/lib/scope';
import { Button, Card, EmployeeCode, Input, btnGhost } from '@/components/ui';
import { Field } from '@/components/monolith';
import { MONO_LABEL, MONO_NUM } from '@/components/monolith/classes';
import { InquiryNote } from '@/components/leave/inquiry-note';
import { EntitlementBreakdown } from '@/components/leave/EntitlementBreakdown';
import { LeaveDetailsDrawer, LeaveYearAndDate, ViewDetailsLink } from '@/components/leave/leave-details-client';
import { dayPluralCategory, formatDays, formatSignedDays } from '@/lib/day-format';
import {
  ENTITLEMENT_STATUS_LABEL_KEY,
  ENTITLEMENT_STATUS_TIP_KEY,
  entitlementStatusNeedsNotice,
} from '@/lib/entitlement-status';
import { leaveDetailsButtonId, spacedDate, spacedRange } from '@/lib/leave-details';
import { isPoolBorrower, otherContributors, poolBadges, pooledEntitlementCaption } from '@/lib/shared-leave-balance';
import { cn } from '@/lib/utils';
import type { SelfBalanceRow } from '../employee-balances/rows';
import { LEAVE_DETAILS_COLUMNS, leaveDetailsExportHref, leaveDetailsHref, loadLeaveDetailsScreen, type LeaveDetailsRow } from './data';
import { LeaveDetailsPanelBody } from './panel';

/**
 * r404 (42e55e2b) · MY LEAVE › LEAVE DETAILS (`/leave/details`).
 *
 * The employee's own balance for every leave type, as at a date they choose, laid out like HR's Leave Config ›
 * Employee Leave Inquiry › Employee Balances — so "why is my balance 9 days?" can be answered without HR.
 *
 * ── WHOSE ROWS ───────────────────────────────────────────────────────────────────────────────────────────
 * The signed-in person's: `loadLeaveDetailsScreen` resolves `myEmployment(session)` and reads only the date, the search
 * and which of the listed leave types is open off the address (./data.ts says why that is the entire security design). There is no employee picker, no
 * company filter, no Edit or Adjust, no Employee Leave Record tab, and the leave code and Taken figure are
 * plain text (on HR's screen they open Employee Leave Record, which employees do not have).
 *
 * ── WHICH FIGURES ─────────────────────────────────────────────────────────────────────────────────────────
 * HR's own row builder with `audience: 'self'` (app/leave/employee-balances/rows.ts). This page computes no
 * figure; every cell prints a field of the row through the shared `formatDays`, a hidden figure (Employee
 * Leave View Configuration) prints "—", exactly as HR's grid prints a figure nobody computed.
 *
 * ── HR'S SCREEN IS NOT REFACTORED ONTO A SHARED TABLE ─────────────────────────────────────────────────────
 * The plan suggested one table body for both screens. Not done, deliberately: twenty-three guards pin HR's
 * page source line by line, and the load-bearing promise — the same numbers — lives in the row builder both
 * screens read and is pinned field for field by test/r404-leave-details.test.ts. The captions below reuse
 * HR's exact helpers and keys (`pooledEntitlementCaption`, `poolBadges`, `otherContributors`, the status
 * maps), so the two screens also say the same words.
 *
 * ── TWO THEMES ────────────────────────────────────────────────────────────────────────────────────────────
 * Classic classes first, Monolith appended under `monolith:` (r400's pattern), so Classic is the screen it
 * would be without Monolith and Monolith paints the board: kicker, 56px title, hairline rows, mono figures.
 *
 * ── 6c8fb705 ──────────────────────────────────────────────────────────────────────────────────────────────
 * The leave cycle as dates instead of a bare year (the Excel file keeps Entitlement Year); Available stands out, and shows
 * under the leave name as well where the table is wider than the screen; the table scrolls both ways inside its own box,
 * headings and Leave Code held in place; leave booked after the date is named under the table; and View Details opens the
 * records behind one balance beside the page (./panel.tsx). Explain is unchanged.
 *
 * SERVER COMPONENT. The islands it mounts (InquiryNote, EntitlementBreakdown, Field, Button) receive strings,
 * plain data and ReactNodes only — no translator and no closure crosses the boundary.
 */
export default async function LeaveDetailsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { s: session } = await scopedSession();
  const locale = await getLocale();
  const t = await getTranslations('leaveDetails');
  const tNav = await getTranslations('nav');
  const tInq = await getTranslations('leave.inquiry');
  const tMe = await getTranslations('me');
  const tCol = await getTranslations();
  const sp = await searchParams;

  const { me, asOf, q, rows, today, years, panel } = await loadLeaveDetailsScreen(session, sp, locale);

  const kicker = (
    <p className={cn('text-xs font-medium uppercase tracking-wide text-muted-foreground', MONO_LABEL, 'monolith:text-mid')}>
      {tNav('myLeave')}
    </p>
  );
  const header = (
    <header className="space-y-2" data-testid="leave-details-header">
      {kicker}
      <h1 className="text-xl font-semibold tracking-tight monolith:text-[40px] monolith:font-medium monolith:leading-[1.05] monolith:tracking-[-0.04em] sm:monolith:text-[56px]">
        {t('title')}
      </h1>
      <p className="text-sm text-muted-foreground monolith:text-[17px] monolith:text-mid">{t('description')}</p>
    </header>
  );

  if (!me) {
    return (
      <div className="w-full min-w-0 space-y-6">
        {header}
        <Card className="p-8 text-center">
          <p className="text-sm text-muted-foreground" data-testid="leave-details-not-linked">
            {tMe('notLinked')}
          </p>
        </Card>
      </div>
    );
  }

  const num = (v: number | null) => formatDays(v);

  /** HR's pool badges, under Share / Pending Share on the POOL's row, and only when the figure is shown. */
  const poolBadgeCells = (r: SelfBalanceRow, which: 'share' | 'pendingShare', tipKey: 'shareBadgeTip' | 'pendingShareBadgeTip') => {
    if (r[which] == null || !r.sharedBalance || isPoolBorrower(r)) return null;
    const badges = poolBadges(r.sharedBalance, which);
    if (badges.length === 0) return null;
    return (
      <div className="mt-0.5 flex flex-wrap justify-end gap-1" data-testid={`pool-badges-${which}`}>
        {badges.map((c) => (
          <span
            key={c.leaveTypeId}
            className={cn('rounded border border-border px-1 text-xs font-medium text-muted-foreground', 'monolith:rounded-none monolith:border-ink monolith:font-mono monolith:text-[10px] monolith:text-ink')}
            title={tMe(`leaveBalanceTable.${tipKey}`, {
              v: formatDays(c[which]),
              cat: dayPluralCategory(c[which], locale),
              type: c.leaveType,
              pool: r.sharedBalance!.sourceLeaveTypeName,
            })}
          >
            {c.code ?? c.leaveType}
          </span>
        ))}
      </div>
    );
  };

  /** HR's Earned to Date caption — pooled (muted) or a status that needs a word (amber) — only when the figure is shown. */
  const entitlementCaptionCell = (r: SelfBalanceRow) => {
    if (r.ytdEntitled == null) return null;
    const pooled = pooledEntitlementCaption(r);
    if (pooled) {
      return (
        <span className="inline text-muted-foreground" data-testid="entitlement-pooled-caption">
          <InquiryNote label={tInq('noteLabel')}>
            <span>{tMe(`leaveBalanceTable.${pooled.labelKey}`, { pool: pooled.pool })}</span>
            <span className="mt-1 block">{tMe(`leaveBalanceTable.${pooled.tipKey}`, { pool: pooled.pool })}</span>
          </InquiryNote>
        </span>
      );
    }
    if (!entitlementStatusNeedsNotice(r.entitlementStatus)) return null;
    return (
      <span className="inline text-amber-700 dark:text-amber-500 monolith:text-signal-text">
        <InquiryNote label={tInq('noteLabel')}>
          <span className="text-amber-700 dark:text-amber-500 monolith:text-signal-text">{tMe(`leaveBalanceTable.${ENTITLEMENT_STATUS_LABEL_KEY[r.entitlementStatus]}`)}</span>
          <span className="mt-1 block">{tMe(`leaveBalanceTable.${ENTITLEMENT_STATUS_TIP_KEY[r.entitlementStatus]!}`)}</span>
        </InquiryNote>
      </span>
    );
  };

  const exportHref = leaveDetailsExportHref(asOf, q);
  const panelHiddenParams: Record<string, string> = q ? { q } : {};

  /** The leave year as dates, or that the leave is given per event. */
  const periodText = (r: LeaveDetailsRow) =>
    r.period?.kind === 'range' ? spacedRange(r.period.start, r.period.end) : r.period?.kind === 'event' ? t('perEvent') : null;
  const typeName = (r: LeaveDetailsRow) => (r.code && r.code !== r.leaveType ? `${r.leaveType} (${r.code})` : r.leaveType);
  const daysArg = (v: number) => ({ v: formatDays(v), cat: dayPluralCategory(v, locale) });
  const openHref = (r: LeaveDetailsRow, show?: number) => leaveDetailsHref({ asOf, today, q, type: r.leaveTypeId, show });

  // Layout: HR's measured asymmetry (026e16b9) — headings wrap on their spaces, figures never wrap. The box scrolls both
  // ways: the headings stay at its top and Leave Code at its left, so each needs a background nothing shows through.
  // Borders belong to the cells (border-separate): a collapsed border does not travel with a held cell.
  const line = 'border-b border-border monolith:border-hairline';
  const thBase = cn('sticky top-0 z-20 bg-muted px-2 py-2 align-bottom font-medium', line, MONO_LABEL, 'monolith:border-ink monolith:bg-background monolith:px-1.5 monolith:text-[10px] monolith:text-mid');
  const tdBase = cn('px-2 py-2 align-top monolith:px-1.5', line);
  const tdNum = cn(tdBase, 'whitespace-nowrap text-right', MONO_NUM, 'monolith:text-[13px]');
  const stickyCol = 'sticky left-0 z-10 bg-card monolith:bg-background';
  // Available stands out in every theme; the tint is mixed into the surface, so it hides what scrolls under the heading.
  const tint = 'bg-[color-mix(in_srgb,var(--primary)_9%,var(--card))]';
  const tintHead = 'bg-[color-mix(in_srgb,var(--primary)_16%,var(--muted))] text-foreground monolith:bg-[color-mix(in_srgb,var(--primary)_16%,var(--background))] monolith:text-ink';
  const cols = LEAVE_DETAILS_COLUMNS.map((c) => ({ ...c, label: c.id === 'entitlementYear' ? t('cyclePeriod') : tCol(`${c.ns}.${c.key}`) }));
  const action =
    'inline-block whitespace-nowrap rounded-md border border-input bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-muted dark:hover:bg-muted/40 monolith:rounded-none monolith:border-0 monolith:border-b monolith:border-ink monolith:bg-transparent monolith:px-0.5 monolith:text-[14px] monolith:hover:border-signal-text monolith:hover:bg-transparent monolith:hover:text-signal-text';
  const booked = rows.filter((r) => r.bookedAfter > 0);

  return (
    <div className="w-full min-w-0 space-y-5">
      {header}

      {/* WHO THIS IS — the session's own employment, said once, with the read-only label the plan names. */}
      <section
        aria-label={t('viewOnly')}
        data-testid="leave-details-identity"
        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-md border border-border bg-card px-4 py-3 monolith:rounded-none monolith:border-x-0 monolith:border-b-hairline monolith:border-t-ink monolith:bg-transparent monolith:px-0"
      >
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <EmployeeCode code={me.employeeCode} className="monolith:text-[13px] monolith:text-mid" />
          <span className="text-sm font-semibold text-foreground monolith:text-[17px]">{me.name}</span>
          <span className="text-sm text-muted-foreground monolith:text-mid">· {me.company}</span>
        </span>
        <span className={cn('text-xs text-muted-foreground', MONO_LABEL, 'monolith:text-mid')} data-testid="leave-details-view-only">
          {t('viewOnly')}
        </span>
      </section>

      {/* Date + search in ONE GET form to this same address. No hidden employee field: there is no employee to
          carry — the page always shows the person who is signed in. */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <form method="get" action="/leave/details" className="flex flex-wrap items-end gap-3 monolith:gap-6" data-testid="leave-details-form">
          <LeaveYearAndDate
            key={asOf}
            asOf={asOf}
            today={today}
            years={years}
            yearLabel={t('leaveYear')}
            currentLabel={t('yearCurrent', { year: today.slice(0, 4) })}
            dateLabel={tMe('leaveBalanceTable.asAtDate')}
          />
          <Field label={t('searchLabel')} className="w-60 max-w-full">
            <Input name="q" defaultValue={q ?? ''} placeholder={t('searchPlaceholder')} aria-label={t('searchLabel')} />
          </Field>
          <Button type="submit" size="sm">
            {tMe('leaveBalanceTable.apply')}
          </Button>
        </form>
        {rows.length > 0 && (
          // A plain anchor, not <Link>: a file download must not be prefetched or client-routed.
          <ExportDownloadLink
            href={exportHref}
            data-testid="leave-details-export"
            className={cn(
              btnGhost,
              'min-h-9',
              'monolith:h-auto monolith:min-h-11 monolith:rounded-none monolith:border-0 monolith:border-b monolith:border-ink monolith:bg-transparent monolith:px-0.5 monolith:text-[15px] monolith:font-medium monolith:text-ink monolith:hover:border-signal-text monolith:hover:bg-transparent monolith:hover:text-signal-text monolith:active:scale-100',
            )}
          >
            <Download className="size-4 monolith:hidden" aria-hidden />
            {t('downloadExcel')}
          </ExportDownloadLink>
        )}
      </div>

      <h2 className="text-sm font-semibold text-foreground monolith:text-[17px]" data-testid="leave-details-as-at">
        {t('balancesAsAt', { date: spacedDate(asOf) })}
      </h2>

      <Card className="@container overflow-hidden p-0">
        {rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground monolith:px-0" data-testid="leave-details-empty">
            {q ? t('noMatch') : t('noRows')}
          </p>
        ) : (
          <div
            className="report-scroll max-h-[max(16rem,min(65dvh,calc(100dvh-22rem)))] overflow-auto overscroll-x-contain lg:max-h-[max(22rem,min(65dvh,calc(100dvh-28.5rem)))] monolith:lg:max-h-[max(22rem,min(65dvh,calc(100dvh-35rem)))] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            data-testid="leave-details-scroll"
            role="region"
            tabIndex={0}
            aria-label={t('scrollHint')}
          >
            <table className="w-full min-w-[1360px] border-separate border-spacing-0 text-sm" data-testid="leave-details-table">
              <caption className="sr-only">{t('tableLabel')}</caption>
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  {cols.map((c, i) => (
                    <th
                      key={c.id}
                      scope="col"
                      data-column={c.id}
                      className={cn(thBase, c.align === 'right' && 'text-right', i === 0 && 'left-0 z-30 min-w-36', c.id === 'available' && tintHead)}
                    >
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.leaveTypeId} data-testid="leave-details-row" data-leave-type={r.leaveTypeId}>
                    <th scope="row" className={cn(tdBase, 'text-left font-normal', stickyCol)}>
                      <span className="flex items-center gap-0.5">
                        <span className="font-semibold text-foreground monolith:font-medium">{r.code || r.leaveType}</span>
                        {r.entitlementTemplateName && (
                          <InquiryNote label={tInq('noteLabel')}>{tInq('resolvedEntitlementTable', { name: r.entitlementTemplateName })}</InquiryNote>
                        )}
                        {r.sharedBalance && otherContributors(r.sharedBalance, r.leaveType).length > 0 && (
                          <InquiryNote label={tInq('noteLabel')}>
                            {tInq('sharedBalanceWith', {
                              pool: r.sharedBalance.sourceLeaveTypeName,
                              types: otherContributors(r.sharedBalance, r.leaveType).join(', '),
                            })}
                          </InquiryNote>
                        )}
                      </span>
                      {r.code && r.code !== r.leaveType && (
                        <span className="block max-w-40 truncate text-xs text-muted-foreground monolith:text-mid" title={r.leaveType}>
                          {r.leaveType}
                        </span>
                      )}
                      {r.available != null && (
                        <span className="mt-0.5 block text-xs font-semibold tabular-nums text-foreground @min-[1360px]:hidden" data-testid="leave-details-available-here">
                          {t('availableIn', { days: formatDays(r.available) })}
                        </span>
                      )}
                    </th>
                    <td className={cn(tdBase, 'whitespace-nowrap')} data-testid="leave-details-period">
                      <span className="block text-foreground">{periodText(r) ?? '—'}</span>
                      <span className="block text-xs text-muted-foreground monolith:text-mid">
                        {r.period?.kind === 'event' ? t('perEventUpTo', daysArg(r.period.perEvent)) : r.entitlementYear && t('entitlementYear', { year: r.entitlementYear })}
                      </span>
                    </td>
                    <td className={tdNum}>{num(r.fullEntitlement)}</td>
                    <td className={tdNum}>
                      <span>{num(r.ytdEntitled)}</span>
                      {entitlementCaptionCell(r)}
                    </td>
                    <td className={tdNum}>{num(r.broughtForward)}</td>
                    <td className={tdNum}>{num(r.taken)}</td>
                    <td className={tdNum}>{num(r.pending)}</td>
                    <td className={tdNum}>{formatSignedDays(r.adjustment)}</td>
                    <td className={tdNum}>
                      <div>{num(r.share)}</div>
                      {poolBadgeCells(r, 'share', 'shareBadgeTip')}
                    </td>
                    <td className={tdNum}>
                      <div>{num(r.pendingShare)}</div>
                      {poolBadgeCells(r, 'pendingShare', 'pendingShareBadgeTip')}
                    </td>
                    <td className={tdNum}>{num(r.overutilized)}</td>
                    <td className={tdNum}>{num(r.forfeitedBf)}</td>
                    <td className={cn(tdNum, 'text-foreground')}>{num(r.balance)}</td>
                    <td className={cn(tdNum, tint, 'text-base font-bold text-foreground monolith:text-[15px]')} data-testid="leave-details-available">
                      {num(r.available)}
                    </td>
                    <td className={cn(tdBase, 'whitespace-nowrap text-muted-foreground', MONO_NUM, 'monolith:text-[12px] monolith:text-mid')}>{spacedDate(asOf)}</td>
                    <td className={tdBase}>
                      {/* View Details opens the records behind the balance; Explain is the SAME read-only side-sheet HR
                          opens, fed the row's own breakdown, in the reader's voice ("you"), with the leave type's Employee
                          Leave View applied. No breakdown — none resolved, or a figure on this row is hidden from employees
                          (rows.ts `selfView`) — ⇒ an em dash and neither. */}
                      {r.breakdown && r.explainAvailable != null ? (
                        <span className="flex items-center gap-1.5">
                          <ViewDetailsLink href={openHref(r)} id={leaveDetailsButtonId(r.leaveTypeId)} label={t('viewDetailsOf', { type: r.leaveType })} className={action}>
                            {t('viewDetails')}
                          </ViewDetailsLink>
                          <EntitlementBreakdown
                            data={r.breakdown}
                            summary={{ available: r.explainAvailable }}
                            visual={r.visual}
                            asOf={asOf}
                            action="/leave/details"
                            hiddenParams={panelHiddenParams}
                            applyEssConfig
                            triggerLabel={tInq('explainAction')}
                            hrExplanation={r.hrExplanation}
                            voice="self"
                            triggerClassName={action}
                          />
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {booked.length > 0 && (
        <ul className="space-y-1 rounded-md border border-border bg-muted/50 px-4 py-3 text-sm text-foreground monolith:rounded-none" data-testid="leave-details-booked-after">
          {booked.map((r) => (
            <li key={r.leaveTypeId} data-leave-type={r.leaveTypeId}>
              {t('bookedNote', { type: r.leaveType, ...daysArg(r.bookedAfter) })}
              {r.breakdown && (
                <>
                  {' '}
                  <ViewDetailsLink href={openHref(r)} label={t('viewDetailsOf', { type: r.leaveType })} className="whitespace-nowrap font-medium text-primary underline underline-offset-4">
                    {t('viewDetails')}
                  </ViewDetailsLink>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs text-muted-foreground monolith:text-[14px] monolith:text-mid" data-testid="leave-details-footnote">
        {t('footnote')}
      </p>

      <LeaveDetailsDrawer
        openTypeId={panel?.row.leaveTypeId ?? null}
        title={panel ? typeName(panel.row) : ''}
        context={panel ? t('panel.context', { period: periodText(panel.row) ?? panel.row.entitlementYear ?? '—', date: spacedDate(asOf) }) : ''}
        closeHref={leaveDetailsHref({ asOf, today, q })}
      >
        {panel && <LeaveDetailsPanelBody panel={panel} today={today} moreHref={(show) => openHref(panel.row, show)} />}
      </LeaveDetailsDrawer>
    </div>
  );
}
