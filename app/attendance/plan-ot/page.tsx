import type { ReactNode } from 'react';
import { formatMinutesToHM } from '@/lib/overtime-duration';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { myEmployment, reportingLinesFor } from '@/core/read';
import { OWN_OVERTIME_RECORD_STATUSES, myOvertimePlanCounts, myOvertimePlans, otPlanCalendarMonth } from '@/packs/attendance/service';
import type { OvertimePlanSort } from '@/packs/attendance/service';
import {
  Button,
  Card,
  ErrorBanner,
  PageHeader,
  inputCls,
  pageWideCls,
  tableWrapCls,
  tbodyCls,
  theadCls,
  thCls,
} from '@/components/ui';
import { Pager } from '@/components/pager';
import { AttendanceWorkflowProgress } from '@/components/attendance-workflow-progress';
import { attendanceStageLevelNumber } from '@/lib/attendance-workflow';
import { pageHref, pageState, parsePageQuery } from '@/lib/pagination';
import {
  SELF_OVERTIME_PATH as LIST_PATH,
  dayAfterSelfOvertimeRange,
  resolveSelfOvertimeRange,
  selfOvertimeRangeParams,
} from '@/lib/self-overtime-window';
import { OvertimeApplyPanel } from './apply/apply-panel';
import { LaterApplications } from './later-applications';
import { OvertimeMonthCard, overtimeMonthFigures } from './month-card';
import { RangeShortcuts } from './range-shortcuts';
import { OtPlanCalendar, type OtCalendarCell, type OtCalendarPlanStatus } from '@/components/ot-plan-calendar';
import { addMonths, isMonthParam, monthRange } from '@/lib/roster-month';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { myWithdrawOvertimePlan } from '@/app/me/actions';
import { withdrawableTogether, WithdrawApplication } from './withdraw-application';
import { autoPreplannedWithdrawalCause } from '@/lib/auto-preplanned-overtime';
import { formatDmy } from '@/lib/date-display';
import { OvertimeSource, Pill, REQUEST_STATUSES, statusLabel, type RequestStatus } from '../request-ui';
import { OvertimeRecordsView } from './overtime-records-view';

/**
 * My Attendance > Self Overtime — the employee's own overtime plans, on a screen of their own.
 *
 * ⚠️ THIS FILE IS A DELIBERATE REVERSAL, AND THE HISTORY MATTERS. 1e9145d4 moved the overtime list ONTO
 * this route; 2166ef79 moved it OFF again, onto the shared My Attendance screen as a fourth tab, and left
 * this file as a one-line redirect into that tab — both times because that is what the reporter asked for
 * at the time. c6bb5f5a is them asking for the opposite, in writing and confirmed: Self Overtime gets its
 * own menu row AND its own page, showing overtime and nothing else. So the redirect is gone and the list
 * is rendered here.
 *
 * MOVED, NOT REBUILT — for the third time, and that is the point. Same `myOvertimePlans` read, same
 * Withdrawn-vs-Cancelled wording, same withdraw-eligibility rule mirrored from the service. A relocation
 * that re-implemented the list would be how the employee's screen and the approver's start disagreeing
 * about one plan.
 *
 * ── ce5ded11 (r362) ADDED TWO THINGS AND CHANGED NOTHING ELSE ─────────────────────────────────────────
 *  · AN APPROVED HOURS COLUMN. `myOvertimePlans` has always returned `approvedOtMinutes`; the table just
 *    never printed it, so the one figure that actually reaches payroll was the one figure the employee
 *    could not see. Requested and approved are different numbers whenever the approver trims a plan or
 *    the day is measured against what was clocked, and the eighth column is the whole change.
 *  · A TABLE / CALENDAR SWITCH over the SAME month grid the Apply screen uses
 *    (components/ot-plan-calendar.tsx), so a month is readable at a glance instead of row by row. The
 *    calendar's dates link to Apply for that date, where the day card shows what was already filed — one
 *    behaviour for "open that day", not two.
 *
 * ── f618065d (r362) — FULL WIDTH, AND THE LIST BECOMES A LIST ────────────────────────────────────────
 * The reporter raised the width; reading the screen showed the width was the smallest part of it. What
 * changed, and the reasoning that is not obvious from the diff:
 *
 *  · `pageWideCls`, and this file is now in WIDE_LIST_SCREENS (test/attendance-screens-layout.test.ts) so
 *    a cap cannot quietly come back. No side padding is added: app/layout.tsx's shell already supplies the
 *    same edges the eight attendance screens beside this one have.
 *  · STATUS CHIPS WITH COUNTS, derived from `REQUEST_STATUSES` rather than restated — the tuple is pinned
 *    against the database enum, so a fifth status cannot reach this row without someone deciding it does.
 *  · ⚠️ THE COUNTS DO NOT COME FROM THE ROWS. The list is paged; counting the fetched page would make a
 *    chip say 25 over a set of 300. `myOvertimePlanCounts` is a second GROUP BY that also yields the
 *    pager's total and the summary hours, so the screen is two queries rather than one plus a lie.
 *  · A DATE WINDOW, named by the summary line. It was open at the top by default ("Last 3 months and upcoming")
 *    because filing before the day is what this screen is FOR; 9f7e15ef below closed it and says what lies after it.
 *  · "GOES TO" ONLY WHILE PENDING. It printed the employee's CURRENT administrative manager on every row,
 *    including rejected and withdrawn ones: a statement that the request is still with that person when it
 *    was decided weeks ago, and possibly not even the right name. Same decision, same reasoning, already
 *    taken on the sibling screen (app/attendance/request-status/page.tsx).
 *  · THE DEAD WITHDRAW WORD IS GONE. The eligibility rule is UNCHANGED and deliberately wider than
 *    pending (the ticket asked for pending-only, which would remove a capability `cancelPlannedOvertime`
 *    still allows); what went is the greyed-out, non-interactive word rendered where it does nothing.
 *  · SUBMITTED ON uses `todayInKualaLumpur(createdAt)`, NOT `createdAt.toISOString().slice(0,10)`. The
 *    sibling screen's column is a UTC slice shown to a UTC+8 audience and prints the previous day for
 *    anything filed before 08:00 MYT; its own comment calls that a real pre-existing defect. This column
 *    is right from the start. Fixing that screen is deliberately not in this round.
 *
 *  · r362 could display only the employee note and answer date because rejection explanations were
 *    not then recorded. r378 adds the stored approver explanation, while legacy rows explicitly say
 *    it was not recorded. The employee note remains a distinct field.
 *
 * Withdraw confirmation, a narrow-screen block face, and 20-row paging remain outside this change.
 *
 * ── d1ac7134 (Part 1) — OVERTIME RECORDS BECOMES THE DEFAULT VIEW ────────────────────────────────────
 * The screen now opens on Overtime Records (./overtime-records-view.tsx): one row per date with overtime worked,
 * planned or applied for, with the actual clocking and the payable figure attendance recorded. The application list
 * below is UNCHANGED and is the "Applications" view (`?view=applications`), so no history is removed; its reads run
 * only on that view. The calendar view is unchanged. The date window is shared by Records and Applications.
 *
 * ── 9f7e15ef (Stage 1) — TWO DATES, THIS MONTH ON TOP, AND APPLYING ON THE SAME PAGE ─────────────────
 *  · From and To are always on screen, filled with the default range: the first day of the month three months back, to
 *    the last day of this month (lib/self-overtime-window.ts owns every date rule). The preset buttons are gone; "This
 *    month" and "Last month" stay as shortcuts that fill the two dates (./range-shortcuts.tsx).
 *  · That range ends with the month, so applications dated after it are counted and offered (./later-applications.tsx)
 *    rather than hidden. It is one more use of the same count read, made only when To is today or later.
 *  · The This month card moved here from the Apply screen (./month-card.tsx).
 *  · `?apply=1` opens the application form in the place of the list (./apply/apply-panel.tsx) and carries the view and
 *    the filters, so Cancel and an accepted application come back to where the employee was. The list's reads do not
 *    run there. /attendance/plan-ot/apply stays for on-behalf requests, chat cards and bookmarks.
 */
export default async function SelfOvertimePage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    /** Absent = Overtime Records (d1ac7134); 'applications' = the application list; 'calendar'. */
    view?: string;
    month?: string;
    /** pending | approved | rejected | cancelled (absent = All). */
    status?: string;
    /** Only ever 'custom', which says an empty From or To was left empty on purpose. */
    preset?: string;
    from?: string;
    to?: string;
    q?: string;
    sort?: string;
    dir?: string;
    page?: string;
    size?: string;
    /** Overtime Records keyset cursor (d1ac7134). */
    after?: string;
    before?: string;
    last?: string;
    count?: string;
    /** 9f7e15ef — '1' opens the application form here, for `date` (tomorrow when absent). */
    apply?: string;
    date?: string;
    /** Stage 2 — the last date of the application, when it is for several. */
    dateTo?: string;
  }>;
}) {
  const t = await getTranslations('me');
  const attendanceLabels = await getTranslations('attendance');
  const historyT = await getTranslations('attendanceHistory');
  const locale = await getLocale();
  const sp = await searchParams;
  const s = await getSession();
  const me = await myEmployment(s);

  if (!me) {
    return (
      // A one-sentence notice, so it stays centred and narrow while the SCREEN is full width.
      // `max-w-md` rather than `max-w-2xl` deliberately, the same choice and for the same reason as
      // app/attendance/requests/page.tsx: test/attendance-screens-layout.test.ts reads this file for a
      // page-level `mx-auto` + `max-w-…xl` cap, which is exactly the shape this round took off the screen.
      <div className="mx-auto max-w-md">
        <Card className="p-8 text-center">
          <h1 className="text-lg font-semibold">{t('planOtTitle')}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{t('notLinked')}</p>
        </Card>
      </div>
    );
  }

  const today = todayInKualaLumpur();
  const isCalendar = sp.view === 'calendar';
  const isApplications = sp.view === 'applications';
  const isRecords = !isCalendar && !isApplications;
  const month = isMonthParam(sp.month) ? sp.month : today.slice(0, 7);
  const { from: monthFrom, to: monthTo } = monthRange(month);

  // ── The filter state, resolved from the address ────────────────────────────────────────────────────
  // The URL whitelist is the SAME tuple the chips are drawn from, never a second copy: a filter that
  // looked right and returned nothing forever is how those two come to disagree.
  const statusFilter: RequestStatus | null = REQUEST_STATUSES.includes(sp.status as never)
    ? (sp.status as RequestStatus)
    : null;
  const q = (sp.q ?? '').trim();
  const { range: dateWindow, isDefault: isDefaultWindow } = resolveSelfOvertimeRange(sp, today);
  const sortKey: OvertimePlanSort = SORTS.includes(sp.sort as never) ? (sp.sort as OvertimePlanSort) : 'date';
  const sortDir: 'asc' | 'desc' = sp.dir === 'asc' ? 'asc' : 'desc';
  const pq = parsePageQuery(sp);
  const filter = { from: dateWindow.from, to: dateWindow.to, q: q || undefined };

  // ── Addresses. Everything rides in the URL, so a copied link opens the view its sender was reading ──
  // The window params alone, shared by Records and Applications so switching view keeps the period. The default
  // window is the one thing NOT written into the address: pinning "three months back" to a literal date would
  // freeze a bookmark's window on the day it was made, and this screen's default is deliberately relative to today.
  const windowParams: Record<string, string | undefined> = selfOvertimeRangeParams(dateWindow, isDefaultWindow);
  const viewParams: Record<string, string | undefined> = {
    view: isRecords ? undefined : 'applications',
    // Records has its own status set (OWN_OVERTIME_RECORD_STATUSES); the service whitelists it again.
    status: isRecords ? (OWN_OVERTIME_RECORD_STATUSES.includes(sp.status as never) ? sp.status : undefined) : (statusFilter ?? undefined),
    ...windowParams,
    q: q || undefined,
    sort: sortKey === 'date' && sortDir === 'desc' ? undefined : sortKey,
    dir: sortKey === 'date' && sortDir === 'desc' ? undefined : sortDir,
    size: sp.size,
  };
  // What the application form is opened over, and comes back to.
  const placeParams = isCalendar ? { view: 'calendar', month } : viewParams;
  const applyHref = pageHref(LIST_PATH, { ...placeParams, apply: 1 });
  const header = (actions?: ReactNode) => (
    <PageHeader
      title={t('planOtTitle')}
      description={
        <>
          <span>{[me.name, me.employeeCode, me.position, me.company].filter(Boolean).join(' · ')}</span>
          <span className="mt-0.5 block">{t('maSectionOvertimeHelp')}</span>
        </>
      }
      actions={actions}
    />
  );

  if (sp.apply === '1') {
    const placeHref = pageHref(LIST_PATH, placeParams);
    return (
      <div className={pageWideCls}>
        {header()}
        <ErrorBanner message={sp.error} />
        <OvertimeApplyPanel
          session={s}
          employmentId={me.employmentId}
          today={today}
          asked={{ date: sp.date, dateTo: sp.dateTo }}
          hrefBeforeDate={`${applyHref}&date=`}
          cancelHref={placeHref}
          returnQuery={placeHref.split('?')[1] ?? ''}
        />
      </div>
    );
  }

  const dayAfterWindow = isCalendar ? null : dayAfterSelfOvertimeRange(dateWindow, today);
  const [plans, lines, calendar, monthPlans, counts, figures, laterCounts] = await Promise.all([
    // The application list's two reads run only on the Applications view (d1ac7134); Records has its own read.
    isApplications
      ? myOvertimePlans(s, me.employmentId, {
          ...filter,
          status: statusFilter ?? undefined,
          sort: sortKey,
          dir: sortDir,
          limit: pq.limit,
          offset: pq.offset,
        })
      : Promise.resolve([]),
    reportingLinesFor(s, me.employmentId),
    // The calendar's two reads are paid for ONLY when the calendar is on screen. The table is the
    // default and is byte-identical to what it costs today.
    isCalendar ? otPlanCalendarMonth(s, me.employmentId, month) : Promise.resolve([]),
    isCalendar
      ? myOvertimePlans(s, me.employmentId, { from: monthFrom, to: monthTo, limit: 200 })
      : Promise.resolve([]),
    // ⚠️ The SAME `filter` the rows were read with, minus the status — that is what makes every chip's
    // number describe the same set the list underneath is a page of.
    isApplications ? myOvertimePlanCounts(s, me.employmentId, filter) : Promise.resolve([]),
    overtimeMonthFigures(s, me.employmentId, today),
    // What lies after To, whatever its status: one count, and only when To is today or later.
    dayAfterWindow ? myOvertimePlanCounts(s, me.employmentId, { from: dayAfterWindow }) : Promise.resolve([]),
  ]);
  // Who the plan goes to. Resolved from the administrative reporting line — the edge assertCanDecide routes
  // the decision along — falling back to HR rather than blank, because "nobody" is never the answer.
  const approver = lines.managers.find((m) => m.lineType === 'administrative')?.name ?? t('otGoesToUnknown');

  const byStatus = new Map(counts.map((c) => [c.status, c]));
  const chipCount = (st: RequestStatus | null) =>
    st ? (byStatus.get(st)?.count ?? 0) : counts.reduce((n, c) => n + c.count, 0);
  const total = chipCount(statusFilter);
  // "Hours requested" is the only figure true of every row in a mixed list: approvedOtMinutes is null on
  // pending, rejected and withdrawn rows, so a mixed sum of it would not be a number of anything.
  const requestedMinutes = statusFilter
    ? (byStatus.get(statusFilter)?.requestedMinutes ?? 0)
    : counts.reduce((n, c) => n + c.requestedMinutes, 0);
  const approvedMinutes = byStatus.get('approved')?.approvedMinutes ?? 0;
  const state = pageState(pq, total, plans.length);

  const hrefFor = (over: Record<string, string | number | undefined>) => pageHref(LIST_PATH, viewParams, over);
  // A page step is the one thing a filter change must NOT keep: page 4 of the old filter is nowhere in
  // the new one. `page` is absent from viewParams, so every link below already drops it.
  const sortHref = (key: OvertimePlanSort) =>
    hrefFor({ sort: key, dir: sortKey === key && sortDir === 'desc' ? 'asc' : 'desc' });
  // The filter panel is a plain GET form carrying only its OWN fields, so every other param the screen
  // reads has to ride along as a hidden input — otherwise applying a search would silently reset the
  // chip and the sort. Same treatment as the history filter on app/leave. `custom` always rides along:
  // it is what keeps an emptied date an open end instead of a return to the default range.
  const formHidden: [string, string][] = Object.entries({ ...viewParams, q: undefined, from: undefined, to: undefined, preset: 'custom' })
    .flatMap(([k, v]) => (v ? [[k, v] as [string, string]] : []));
  const filtered = statusFilter != null || q !== '' || !isDefaultWindow || sortKey !== 'date' || sortDir !== 'desc';

  // ⚠️ EVERY EMPTY STATE NAMES THE PERIOD, and the old one did not. `otNoPlans` read "You have not filed
  // any overtime plans yet" — which the default window makes false the moment an employee's only plan is
  // four months old. A caption that asserts something untrue is worse than one that is merely terse.
  const EMPTY: Record<RequestStatus, string> = {
    pending: t('otEmptyPending'),
    approved: t('otEmptyApproved'),
    rejected: t('otEmptyRejected'),
    cancelled: t('otEmptyWithdrawn'),
  };
  const emptyMessage = statusFilter ? EMPTY[statusFilter] : t('otEmptyAll');
  const windowCaption = dateWindow.to
    ? t('otWindowRange', { from: dateWindow.from ? formatDmy(dateWindow.from) : '—', to: formatDmy(dateWindow.to) })
    : dateWindow.from
      ? t('otWindowFrom', { from: formatDmy(dateWindow.from) })
      : '';

  // Mirrored from cancelPlannedOvertime so the control is not offered where the service would refuse it. The SERVICE is the
  // authority.
  const canWithdrawPlan = (p: (typeof plans)[number]) =>
    p.status === 'pending' || (p.status === 'approved' && p.appliedAt == null && p.attendanceDate >= today);
  const together = withdrawableTogether(plans, canWithdrawPlan);

  // One dot per date, the most live plan on it — the same precedence the Apply screen uses.
  const DOT_RANK: Record<OtCalendarPlanStatus, number> = { pending: 4, approved: 3, rejected: 2, cancelled: 1 };
  const dotByDate = new Map<string, OtCalendarPlanStatus>();
  for (const p of monthPlans) {
    const prev = dotByDate.get(p.attendanceDate);
    if (!prev || DOT_RANK[p.status] > DOT_RANK[prev]) dotByDate.set(p.attendanceDate, p.status);
  }
  const cells: OtCalendarCell[] = calendar.map((d) => ({
    date: d.date,
    kind: d.kind,
    noRosterEntry: d.source === 'policy',
    plan: dotByDate.get(d.date) ?? null,
  }));
  const monthFmt = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const dowFmt = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  // 2024-01-01 is a Monday, so 1…7 names Monday…Sunday — the week isoWeekdayOf counts in.
  const weekdayLabels = [1, 2, 3, 4, 5, 6, 7].map((d) => dowFmt.format(new Date(Date.UTC(2024, 0, d))));
  const viewHref = (v: 'records' | 'applications' | 'calendar') =>
    v === 'calendar'
      ? `/attendance/plan-ot?view=calendar&month=${month}`
      : pageHref(LIST_PATH, { ...windowParams, view: v === 'applications' ? 'applications' : undefined }, {});
  const toggleCls = (on: boolean) =>
    `rounded-md px-2.5 py-1 text-xs font-medium ${on ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`;
  const sortTh = (key: OvertimePlanSort, label: string) => {
    const on = sortKey === key;
    return (
      <th className={thCls} aria-sort={on ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <Link href={sortHref(key)} aria-label={t('otSortBy', { column: label })} className="inline-flex items-center gap-1 hover:text-foreground">
          {label}
          <span aria-hidden="true">{on ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}</span>
        </Link>
      </th>
    );
  };

  return (
    <div className={pageWideCls}>
      {header(
        <Button asChild size="sm">
          <Link href={applyHref}>{t('maApplyOvertime')}</Link>
        </Button>,
      )}

      <ErrorBanner message={sp.error} />

      <OvertimeMonthCard figures={figures} today={today} />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <span className="text-sm font-semibold">{isRecords ? t('otRecTitle') : t('maSectionOvertime')}</span>
          <div className="inline-flex items-center gap-1 rounded-md border border-border p-0.5">
            <Link href={viewHref('records')} className={toggleCls(isRecords)} aria-current={isRecords ? 'page' : undefined}>
              {t('otRecViewRecords')}
            </Link>
            <Link href={viewHref('applications')} className={toggleCls(isApplications)} aria-current={isApplications ? 'page' : undefined}>
              {t('otRecViewApplications')}
            </Link>
            <Link href={viewHref('calendar')} className={toggleCls(isCalendar)} aria-current={isCalendar ? 'page' : undefined}>
              {t('otViewCalendar')}
            </Link>
          </div>
        </div>

        {isCalendar ? (
          <div className="p-4">
            <OtPlanCalendar
              month={month}
              monthLabel={monthFmt.format(new Date(`${monthFrom}T00:00:00Z`))}
              weekdayLabels={weekdayLabels}
              days={cells}
              // Nothing is "selected" on this screen: the calendar is a reading of the month, not a
              // picker, so no date is filled in and every one of them is equally clickable.
              selected=""
              today={today}
              dayHrefBase={LIST_PATH}
              dayHrefSuffix={`&apply=1&view=calendar&month=${month}`}
              prevHref={`/attendance/plan-ot?view=calendar&month=${addMonths(month, -1)}`}
              nextHref={`/attendance/plan-ot?view=calendar&month=${addMonths(month, 1)}`}
              compact
            />
            <p className="mt-3 text-[11px] text-muted-foreground">{t('otViewCalendarHelp')}</p>
          </div>
        ) : (
          <>
            <form method="get" action={LIST_PATH} className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
              {formHidden.map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
              {/* 9f7e15ef — From and To are always here and keep their width, whatever range is on screen. */}
              <label className="flex w-40 flex-col gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {t('fromLabel')}
                <input key={dateWindow.from ?? ''} type="date" name="from" defaultValue={dateWindow.from ?? ''} className={inputCls} />
              </label>
              <label className="flex w-40 flex-col gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {t('toLabel')}
                <input key={dateWindow.to ?? ''} type="date" name="to" defaultValue={dateWindow.to ?? ''} className={inputCls} />
              </label>
              {/* Search reads the application's reason, so it belongs to the Applications view only. */}
              {isApplications && <label className="flex flex-col gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {t('otSearchLabel')}
                <input name="q" defaultValue={q} placeholder={t('otSearchPlaceholder')} className={inputCls} />
              </label>}
              <Button type="submit" size="sm" variant="outline">
                {t('otFilterApply')}
              </Button>
              <RangeShortcuts
                today={today}
                range={dateWindow}
                hrefFor={(to) => hrefFor({ preset: undefined, ...to })}
              />
              {filtered && (
                <Link href={isApplications ? `${LIST_PATH}?view=applications` : LIST_PATH} className="pb-2 text-xs font-medium text-primary underline-offset-2 hover:underline">
                  {t('otResetFilters')}
                </Link>
              )}
            </form>
            {/* The status, the search and the page are left out of "Show them": each could hide what it promises. */}
            <LaterApplications
              to={dateWindow.to}
              counts={laterCounts}
              hrefTo={(latest) => hrefFor({ status: undefined, q: undefined, ...selfOvertimeRangeParams({ from: dateWindow.from, to: latest }, false) })}
            />

            {/* THE CHIPS. Derived from the ONE tuple, never restated — and labelled through
                statusLabel(…, true), which is what turns the stored `cancelled` into "Withdrawn". */}
            {isApplications && <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
              {STATUS_FILTERS.map((f) => {
                const on = (f ?? null) === statusFilter;
                return (
                  <Link
                    key={f ?? 'all'}
                    href={hrefFor({ status: f ?? undefined })}
                    // Not visible: without it, colour is the ONLY carrier of which filter is applied, so
                    // a screen reader hears five identical links.
                    aria-current={on ? 'true' : undefined}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      on ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-accent'
                    }`}
                  >
                    {f == null ? t('maFilterAll') : statusLabel(f, t, true)}{' '}
                    <span className="tabular-nums opacity-80">{chipCount(f ?? null)}</span>
                  </Link>
                );
              })}
            </div>}

            {isRecords && (
              <OvertimeRecordsView
                session={s}
                employmentId={me.employmentId}
                searchParams={sp}
                period={dateWindow}
                basePath={LIST_PATH}
                viewParams={windowParams}
                approverFallback={approver}
              />
            )}
            {isApplications && <>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border px-4 py-2.5 text-sm">
              <span className="font-medium">{t('otSummaryRequests', { count: total })}</span>
              <span className="text-muted-foreground">·</span>
              <span className="font-medium tabular-nums">
                {t('otSummaryHoursRequested', { hours: formatMinutesToHM(requestedMinutes) })}
              </span>
              {/* Only on the Approved chip. Approved hours can be LOWER than requested — the approver may
                  trim a plan, or the rule may measure the day against what was actually clocked. */}
              {statusFilter === 'approved' && (
                <>
                  <span className="text-muted-foreground">·</span>
                  <span className="font-medium tabular-nums">
                    {t('otSummaryHoursApproved', { hours: formatMinutesToHM(approvedMinutes) })}
                  </span>
                </>
              )}
              {windowCaption && <span className="text-xs text-muted-foreground">{windowCaption}</span>}
            </div>
            <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">{t('otPolicyPlanTotalsHelp')}</p>

            <Pager basePath={LIST_PATH} params={viewParams} state={state} />
            {plans.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">{emptyMessage}</p>
            ) : (
              <div className={tableWrapCls}>
                <table className="w-full text-sm">
                  <thead className={theadCls}>
                    <tr>
                      {sortTh('date', t('otDateColumn'))}
                      <th className={thCls}>{t('otPlannedTimeColumn')}</th>
                      <th className={thCls}>{t('otSourceColumn')}</th>
                      {sortTh('hours', t('otHoursColumn'))}
                      {/* ce5ded11 — the figure that actually reaches payroll, which was fetched and never
                          printed. Blank until a decision exists: a plan still waiting has no approved figure,
                          and echoing the requested one there would claim an approval nobody has given. */}
                      <th className={thCls}>{t('otApprovedHoursColumn')}</th>
                      <th className={thCls}>{t('reasonRequired')}</th>
                      <th className={thCls}>{t('otGoesToColumn')}</th>
                      {sortTh('submitted', t('maColSubmitted'))}
                      <th className={thCls}>{t('otStatusColumn')}</th>
                      <th className={thCls} />
                    </tr>
                  </thead>
                  <tbody className={tbodyCls}>
                    {plans.map((p) => {
                      const canWithdraw = canWithdrawPlan(p);
                      const autoWithdrawal = p.status === 'cancelled' ? autoPreplannedWithdrawalCause(p.cancellationReason) : null;
                      return (
                        <tr key={p.id}>
                          <td className="whitespace-nowrap px-3 py-2 tabular-nums">{dowFmt.format(new Date(`${p.attendanceDate}T00:00:00Z`))} {formatDmy(p.attendanceDate)}</td>
                          <td className="px-3 py-2 tabular-nums text-muted-foreground">
                            {p.plannedStartTime && p.plannedEndTime
                              ? `${p.plannedStartTime.slice(0, 5)} – ${p.plannedEndTime.slice(0, 5)}`
                              : '—'}
                          </td>
                          <td className="px-3 py-2">
                            <OvertimeSource autoPreplanned={p.autoPreplanned} submittedByName={p.workflow?.submittedByName} t={t} />
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {p.requestedOtMinutes != null ? formatMinutesToHM(p.requestedOtMinutes) : '—'}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {p.approvedOtMinutes != null ? formatMinutesToHM(p.approvedOtMinutes) : '—'}
                          </td>
                          {/* The wide page's room goes here, and anything still too long is shortened on
                              screen with the whole of it on the native title — the house pattern; there is
                              no Tooltip component in this codebase. */}
                          <td
                            className="max-w-[28rem] truncate px-3 py-2"
                            // The note is inside the truncating cell, so it has to be inside the title
                            // too — the plan's promise is that anything shortened on screen can be read
                            // by resting on it, and that is the whole cell, not the first line of it.
                            title={[p.reason, p.remark].filter(Boolean).join('\n')}
                          >


                            <span className="text-muted-foreground">{p.reason ?? ''}</span>
                            {/* The EMPLOYEE's own optional note, which the plan promised on a rejected row
                                in place of the approver's reason the system does not hold. Same shape as
                                the sibling screen: italic, underneath, never mistaken for the reason. */}
                            {p.remark && <span className="block text-[11px] italic text-muted-foreground">{p.remark}</span>}
                          </td>
                          {/* ⚠️ ONLY WHILE IT IS STILL TRUE — see the header. */}
                          <td className="px-3 py-2 text-muted-foreground">{p.status === 'pending'
                            ? p.assignedApproverNames == null ? approver : p.assignedApproverNames.join(' / ') || t('otWorkflowGoesTo')
                            : '—'}
                            {/* 237c31e6 — where it waits in the route ("Level n of N"), and the whole approval progress
                                (every level, its status and approver name · Employee ID) one click away. The panel is the
                                same component every other screen shows, from the same frozen request. */}
                            {p.status === 'pending' && p.workflow && p.workflow.stages[p.workflow.currentStage] && (
                              <span className="block text-[11px]" data-approval-level-of>
                                {historyT('levelOfTotal', { level: attendanceStageLevelNumber(p.workflow.stages[p.workflow.currentStage], p.workflow.currentStage), total: attendanceStageLevelNumber(p.workflow.stages.at(-1), p.workflow.stages.length - 1) })}
                              </span>
                            )}
                            {p.workflow && (
                              <details className="mt-1 text-xs" data-approval-progress-details>
                                <summary className="min-h-11 cursor-pointer py-2 text-primary">{historyT('viewApprovalProgress')}</summary>
                                <div className="max-w-md text-foreground"><AttendanceWorkflowProgress workflow={p.workflow} status={p.status} /></div>
                              </details>
                            )}
                          </td>
                          <td className="px-3 py-2 tabular-nums text-muted-foreground">
                            {todayInKualaLumpur(p.createdAt)}
                          </td>
                          <td className="px-3 py-2">
                            <Pill status={p.status} label={statusLabel(p.status, t, true)} />
                            {p.status === 'approved' && (
                              <div className="mt-0.5 text-[11px] text-muted-foreground">
                                {/* ⚠️ LEFT AS IT WAS, AND IT IS THE SAME UTC-SLICE DEFECT the Submitted on
                                    column above already avoids. `appliedAt` is an INSTANT, and naming it
                                    in UTC for a UTC+8 reader prints the previous day for anything counted
                                    before 08:00 MYT. It was left in the f618065d build on the reasoning
                                    that changing a shipped date is not presentational — but the stored
                                    timestamp does not move, only which calendar day we name it, and the
                                    day it named was wrong for a third of every day. Two dates on one
                                    screen resolved by two different rules is the worse outcome.

                                    test/today-in-myt-drift.test.ts does NOT catch this: it is scoped, on
                                    purpose, to the argless `new Date().toISOString()` "what date is NOW"
                                    form, because `new Date(iso).toISOString()` date-only ARITHMETIC is
                                    correct in UTC and must stay there. A stored instant rendered as a
                                    calendar day is neither, and falls in the gap between them. */}
                                {p.appliedAt
                                  ? t('otCountedOnDay', { date: todayInKualaLumpur(p.appliedAt) })
                                  : t('otNotWorkedYet')}
                              </div>
                            )}
                            {autoWithdrawal && (
                              <div className="mt-0.5 text-[11px] text-muted-foreground">{historyT(`autoPlanWithdrawn.${autoWithdrawal}`)}</div>
                            )}
                            {p.status === 'rejected' && <div className="mt-0.5 text-[11px] text-red-700 dark:text-red-300">
                              {attendanceLabels('rejectReasonLabel')}: {p.rejectReason ?? attendanceLabels('rejectNotRecorded')}
                            </div>}
                            {p.status === 'rejected' && p.decidedAt && (
                              <div className="mt-0.5 text-[11px] text-muted-foreground">
                                {t('decidedOn', { date: todayInKualaLumpur(p.decidedAt) })}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {canWithdraw ? (
                              <form action={myWithdrawOvertimePlan}>
                                <input type="hidden" name="correctionId" value={p.id} />
                                <Button type="submit" size="sm" variant="outline" aria-label={`${t('otWithdraw')} · ${p.attendanceDate}`}>
                                  {t('otWithdraw')}
                                </Button>
                              </form>
                            ) : null}
                            {together.has(p.id) && <WithdrawApplication applicationId={p.overtimeApplicationId!} date={p.attendanceDate} returnQuery={hrefFor({}).split('?')[1] ?? ''} />}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{t('otAutoPlanNote')}</p>
            </>}
          </>
        )}
      </Card>
    </div>
  );
}

/** The chip row: All, then the four stored statuses — derived from the ONE tuple, never restated. */
const STATUS_FILTERS = [null, ...REQUEST_STATUSES] as const;

/** …and the sort whitelist is the service's own list, so the address bar cannot name a column. */
const SORTS: readonly OvertimePlanSort[] = ['date', 'hours', 'submitted'];
