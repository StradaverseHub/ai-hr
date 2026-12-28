import { ExportDownloadLink } from '@/components/export-download-link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Download } from 'lucide-react';

import { scopedSession } from '@/lib/scope';
import { Button, Card, EmployeeCode, Input, btnGhost } from '@/components/ui';
import { Field } from '@/components/monolith';
import { MONO_LABEL, MONO_NUM } from '@/components/monolith/classes';
import { InquiryNote } from '@/components/leave/inquiry-note';
import { LeaveDetailsDrawer, LeaveTableBox, LeaveYearAndDate, ViewDetailsLink } from '@/components/leave/leave-details-client';
import { dayPluralCategory, formatDays } from '@/lib/day-format';
import {
  ENTITLEMENT_STATUS_LABEL_KEY,
  ENTITLEMENT_STATUS_TIP_KEY,
  entitlementStatusNeedsNotice,
} from '@/lib/entitlement-status';
import { leaveDetailsButtonId, spacedDate, spacedRange } from '@/lib/leave-details';
import { isPoolBorrower, pooledEntitlementCaption } from '@/lib/shared-leave-balance';
import { cn } from '@/lib/utils';
import type { SelfBalanceRow } from '../employee-balances/rows';
import { LEAVE_DETAILS_SCREEN_COLUMNS, leaveDetailsExportHref, leaveDetailsHref, leaveDetailsScreenFigures, loadLeaveDetailsScreen, type LeaveDetailsRow } from './data';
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
 * HR's exact helpers and keys (`pooledEntitlementCaption`, the status maps), so the two screens also say the same words.
 *
 * ── TWO THEMES ────────────────────────────────────────────────────────────────────────────────────────────
 * Classic classes first, Monolith appended under `monolith:` (r400's pattern), so Classic is the screen it
 * would be without Monolith and Monolith paints the board: kicker, 56px title, hairline rows, mono figures.
 *
 * ── 6c8fb705 AND 21d5254a ─────────────────────────────────────────────────────────────────────────────────
 * Seven columns, and one action. The leave cycle is shown as dates; Available stands out, and shows under the leave name as
 * well where the table is wider than its box; the table scrolls inside that box with its headings, Leave Type and Action
 * held in place; leave booked after the date is named under the table. View Details opens everything else about one balance
 * beside the page (./panel.tsx): how it is worked out in plain sentences, the figures that are not in the table, and the
 * records behind it. Only that one leave type's working is sent to the browser. The Excel file keeps HR's sixteen columns.
 *
 * SERVER COMPONENT. The islands it mounts (InquiryNote, LeaveTableBox, Field, Button) receive strings,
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
  const tManagement = await getTranslations('admin.leaveManagement');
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

  /** HR's Earned to Date caption — pooled (muted) or a status that needs a word (amber) — beside Entitlement here. */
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

  /** The leave year as dates, or that the leave is given per event. */
  const periodText = (r: LeaveDetailsRow) =>
    r.period?.kind === 'range' ? spacedRange(r.period.start, r.period.end) : r.period?.kind === 'event' ? t('perEvent') : null;
  /** The same in the table, where the two dates may stand under each other but neither is ever broken in two. */
  const periodCell = (r: LeaveDetailsRow) =>
    r.period?.kind === 'range' && r.period.start !== r.period.end ? (
      <><span className="whitespace-nowrap">{spacedDate(r.period.start)} –</span> <span className="whitespace-nowrap">{spacedDate(r.period.end)}</span></>
    ) : periodText(r) ?? '—';
  const typeName = (r: LeaveDetailsRow) => (r.code && r.code !== r.leaveType ? `${r.leaveType} (${r.code})` : r.leaveType);
  const daysArg = (v: number) => ({ v: formatDays(v), cat: dayPluralCategory(v, locale) });
  const openHref = (r: LeaveDetailsRow, show?: number) => leaveDetailsHref({ asOf, today, q, type: r.leaveTypeId, show });

  // Layout: HR's measured asymmetry (026e16b9) — headings wrap on their spaces, figures never wrap. The box scrolls both
  // ways: the headings stay at its top, Leave Type at its left and Action at its right, so each needs a background nothing
  // shows through. What lies over what: the two corner headings 30, headings 20, held cells 10.
  // Borders belong to the cells (border-separate): a collapsed border does not travel with a held cell.
  // The whole table shows from 57rem of room; below that the middle slides, and below 40rem (a phone) the held columns are
  // narrow, so that there is a middle to see.
  const line = 'border-b border-border monolith:border-hairline';
  const thBase = cn('sticky top-0 z-20 bg-muted px-2 py-2 align-bottom font-medium', line, MONO_LABEL, 'monolith:border-ink monolith:bg-background monolith:px-1.5 monolith:text-[10px] monolith:text-mid');
  // The first lines of a row stand on one line, whatever their size and with or without the note beside a figure.
  const tdBase = cn('px-2 py-2 align-baseline monolith:px-1.5', line);
  const tdNum = cn(tdBase, 'whitespace-nowrap text-right', MONO_NUM, 'monolith:text-[13px]');
  const held = 'sticky z-10 bg-card monolith:bg-background';
  const nameWidth = 'block max-w-28 break-words @min-[40rem]:max-w-none';
  // Available stands out in every theme; the tint is mixed into the surface, so it hides what scrolls under the heading.
  const tint = 'bg-[color-mix(in_srgb,var(--primary)_9%,var(--card))]';
  const tintHead = 'bg-[color-mix(in_srgb,var(--primary)_16%,var(--muted))] text-foreground monolith:bg-[color-mix(in_srgb,var(--primary)_16%,var(--background))] monolith:text-ink';
  const cols = LEAVE_DETAILS_SCREEN_COLUMNS.map((c) => ({ ...c, label: tCol(`${c.ns}.${c.key}`) }));
  const action =
    'inline-block w-min text-center @min-[40rem]:w-auto @min-[40rem]:whitespace-nowrap rounded-md border border-input bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-muted dark:hover:bg-muted/40 monolith:rounded-none monolith:border-0 monolith:border-b monolith:border-ink monolith:bg-transparent monolith:px-0.5 monolith:text-[14px] monolith:hover:border-signal-text monolith:hover:bg-transparent monolith:hover:text-signal-text';
  const booked = rows.filter((r) => r.bookedAfter > 0);

  return (
    <div className="w-full min-w-0 space-y-5">
      {header}

      {/* WHO THIS IS — the session's own employment, said once, with the read-only label the plan names. Below lg always on
          two lines: were it left to the room, a list short enough to need no page scroll bar would move everything under it. */}
      <section
        aria-label={t('viewOnly')}
        data-testid="leave-details-identity"
        className="flex flex-col gap-x-4 gap-y-1 rounded-md border border-border bg-card px-4 py-3 lg:flex-row lg:flex-wrap lg:items-baseline lg:justify-between monolith:rounded-none monolith:border-x-0 monolith:border-b-hairline monolith:border-t-ink monolith:bg-transparent monolith:px-0"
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
          <LeaveTableBox label={t('scrollHint')} className="report-scroll max-h-[max(16rem,min(65dvh,calc(100dvh-22rem)))] overflow-auto overscroll-x-contain lg:max-h-[max(22rem,min(65dvh,calc(100dvh-28.5rem)))] monolith:lg:max-h-[max(21rem,min(65dvh,calc(100dvh-35rem)))] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
            <table className="w-full min-w-[34rem] border-separate border-spacing-0 text-sm @min-[40rem]:min-w-[57rem]" data-testid="leave-details-table">
              <caption className="sr-only">{t('tableLabel')}</caption>
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  {cols.map((c) => (
                    <th
                      key={c.id}
                      scope="col"
                      data-column={c.id}
                      className={cn(
                        thBase,
                        c.align === 'right' && 'text-right',
                        c.id === 'leaveType' && 'left-0 z-30 border-r monolith:border-r-hairline @min-[57rem]:border-r-0',
                        c.id === 'available' && tintHead,
                        c.id === 'action' && 'right-0 z-30 border-l monolith:border-l-hairline',
                      )}
                    >
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const shown = leaveDetailsScreenFigures(r);
                  return (
                    <tr key={r.leaveTypeId} data-testid="leave-details-row" data-leave-type={r.leaveTypeId}>
                      <th scope="row" className={cn(tdBase, 'left-0 border-r text-left font-normal @min-[57rem]:border-r-0', held)}>
                        <span className={cn(nameWidth, 'font-semibold text-foreground monolith:font-medium')}>{r.leaveType}</span>
                        {r.code && r.code !== r.leaveType && (
                          <span className={cn(nameWidth, 'text-xs text-muted-foreground monolith:text-mid')} data-testid="leave-details-code">{r.code}</span>
                        )}
                        {isPoolBorrower(r) && (
                          <span className={cn(nameWidth, 'text-xs text-muted-foreground monolith:text-mid')} data-testid="leave-details-uses-pool">
                            {tManagement('usesPoolBalance', { pool: r.sharedBalance!.sourceLeaveTypeName })}
                          </span>
                        )}
                        {shown.available != null && (
                          <span className="mt-0.5 block text-xs font-semibold tabular-nums text-foreground @min-[57rem]:hidden" data-testid="leave-details-available-here">
                            {t('availableIn', { days: formatDays(shown.available) })}
                          </span>
                        )}
                      </th>
                      <td className={cn(tdBase, '@min-[40rem]:whitespace-nowrap')} data-testid="leave-details-period">
                        <span className="block text-foreground">{periodCell(r)}</span>
                        <span className="block text-xs text-muted-foreground monolith:text-mid">
                          {r.period?.kind === 'event' ? t('perEventUpTo', daysArg(r.period.perEvent)) : r.entitlementYear && t('entitlementYear', { year: r.entitlementYear })}
                        </span>
                      </td>
                      <td className={tdNum} data-cell="fullEntitlement">
                        <span data-days="">{formatDays(shown.fullEntitlement)}</span>
                        {entitlementCaptionCell(r)}
                      </td>
                      <td className={tdNum} data-cell="taken">{formatDays(shown.taken)}</td>
                      <td className={tdNum} data-cell="pending">{formatDays(shown.pending)}</td>
                      <td className={cn(tdNum, tint, 'text-base font-bold text-foreground monolith:text-[15px]')} data-testid="leave-details-available" data-cell="available">
                        {formatDays(shown.available)}
                      </td>
                      <td className={cn(tdBase, 'right-0 border-l align-top monolith:pr-2', held)} data-cell="action">
                        <ViewDetailsLink href={openHref(r)} id={leaveDetailsButtonId(r.leaveTypeId)} label={t('viewDetailsOf', { type: r.leaveType })} className={action}>
                          {t('viewDetails')}
                        </ViewDetailsLink>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </LeaveTableBox>
        )}
      </Card>

      {booked.length > 0 && (
        <ul className="space-y-1 rounded-md border border-border bg-muted/50 px-4 py-3 text-sm text-foreground monolith:rounded-none" data-testid="leave-details-booked-after">
          {booked.map((r) => (
            <li key={r.leaveTypeId} data-leave-type={r.leaveTypeId}>
              {t('bookedNote', { type: r.leaveType, ...daysArg(r.bookedAfter) })}
              {/* Its records are in the panel, but not where a figure is hidden from employees. */}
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
        {panel && <LeaveDetailsPanelBody panel={panel} asOf={asOf} today={today} period={periodText(panel.row)} moreHref={(show) => openHref(panel.row, show)} />}
      </LeaveDetailsDrawer>
    </div>
  );
}
