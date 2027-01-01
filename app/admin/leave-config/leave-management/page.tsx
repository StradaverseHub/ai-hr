import Link from 'next/link';
import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { getLocale, getTranslations } from 'next-intl/server';
import { scopedAdmin } from '@/lib/scope';
import { isReplacementLeaveType } from '@/core/ess-view';
import { listLeaveTypes } from '@/core/read';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { Card, PageHeader, StatusBadge, pageWideCls } from '@/components/ui';
import { CollapsibleEmployeePanel, EmployeeScopePanel } from '@/components/collapsible-employee-panel';
import { LeaveConfigMap, leaveConfigPageHeader } from '@/components/leave-config-map';
import { ReplacementAvailabilityNotice } from '@/components/leave/replacement-availability-notice';
import { INQUIRY_PICKER_KEYS } from '@/lib/inquiry-picker-context';
import { LEAVE_MANAGEMENT_DEFAULT_SORT, LEAVE_MANAGEMENT_PICKER_KEYS, leaveInquiryPickerInput } from '@/lib/leave-inquiry-picker';
import { InquiryQueryError, parseInquiryQuery } from '@/lib/leave-inquiry-query';
import { LEAVE_MANAGEMENT_PATH } from '@/lib/leave-management-link';
import {
  leaveInquirySnapshot,
  leaveManagementHeaderTx,
  readLeaveInquiryPickerTx,
  type LeaveInquiryPickerPage,
  type LeaveManagementHeader,
} from '@/packs/leave/service';
import { WorkspaceSwitchGuard, WorkspaceTabs, type WorkspaceTab } from './workspace-client';
import { leaveEntitlementDetailsTx, leaveEntitlementOverviewTx, replacementAvailabilityTx, type LeaveEntitlementDetails, type LeaveEntitlementOverview } from './overview-data';
import { EntitlementOverview } from './entitlement-overview';
import { EntitlementDetails } from './entitlement-details';
import { ExportBalances } from './export-balances';
import { readReportTabTx, type ReportTabData } from './tab-data';
import { HistoryTab } from './history-tab';
import { AdjustmentsTab, PeriodBar } from './report-tabs';
import { parseReportingPeriod, reportingPeriodParams } from '@/lib/reporting-period';
import { EntitlementDrawer, type DrawerFigure } from './entitlement-drawer';
import { formatDays } from '@/lib/day-format';
import { LEAVE_FIGURE_LABEL_KEY, LEAVE_FIGURE_NS } from '@/lib/leave-figure-labels';
import { isPoolBorrower } from '@/lib/shared-leave-balance';
import { applicableOverview, groupOverviewRows } from '@/lib/leave-entitlement-overview';

/** 1e25a432 — how HR left the employee list of this screen: '0' hidden, otherwise open. A new name on purpose: until then the
 *  list closed by itself at every choice and wrote that down as `leave-management-panel`, which nobody had asked for. */
const PANEL_COOKIE = 'leave-management-list';
const ROUTE = LEAVE_MANAGEMENT_PATH;
const TABS = ['entitlement', 'history', 'adjustments'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = {
  entitlement: 'tabEntitlement',
  history: 'tabHistory',
  adjustments: 'tabAdjustments',
};
/** a8ccc5ab — the short line under the tab strip saying what the open tab answers (the reporter's wording). */
const TAB_DESCRIPTION: Record<Tab, string> = {
  entitlement: 'tabDescEntitlement',
  history: 'tabDescHistory',
  adjustments: 'tabDescAdjustments',
};
type SearchParams = Record<string, string | string[] | undefined>;

/**
 * 73772a36 — LEAVE > HR > LEAVE MANAGEMENT (revision 3 moved it out of the Settings cards). The employee workspace: the shared employee panel on the left,
 * the selected employee's header, and three tabs (Leave Entitlement, Leave History, Adjustment History). Only those: no Settings cards and no other setting appear here (plan rev 2).
 *
 * WHO AND WHAT. The same people and the same employees as Employee Leave Inquiry: `scopedAdmin` (HR administrators,
 * for the companies they administer) and ONE `leaveInquirySnapshot` (read-only, repeatable read) that admits the
 * companies, refuses an `?emp=` outside them, reads the panel's page and reads the header for the selected
 * employee. One transaction per request; no per-company or per-row read (the panel's facets and the header are one
 * statement each).
 *
 * THE ADDRESS IS THE STATE: `?emp=` (selected employee), `?tab=` (active tab, kept when the employee changes) and the
 * panel's picker keys. Nothing about one employee is held in the browser across a change of employee: the header
 * and the tab are keyed by the employment id, and the switch guard (./workspace-client.tsx) hides the outgoing
 * person the moment another is chosen.
 *
 * Leave Entitlement is the overview (faec69d3, ./overview-data.ts, read in the same snapshot, only when that tab is
 * open). a8ccc5ab built the others (./tab-data.ts), each read in the same snapshot and only when it is open.
 *
 * acb42d8f: Leave History (./history-data.ts, ./history-tab.tsx) is the one place for an employee's leave: what was applied
 * for, what was approved and what was really taken, by calendar year (`?year=`) and leave type. The Leave Taken tab is gone;
 * its old links (`?tab=taken`) open Leave History for the year of their period. Adjustment History (./report-tabs.tsx) lists
 * manual balance changes in a reporting period (`?period=`, `?from=`, `?to=`, lib/reporting-period.ts). Each tab's choice
 * rides along when moving between the tabs, as Leave Entitlement's Leave Year does.
 */
export default async function LeaveManagementPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { s: session, scopeIds } = await scopedAdmin();
  const header = await leaveConfigPageHeader('leaveManagement');
  const t = await getTranslations('admin.leaveManagement');
  const tStatus = await getTranslations('people.employeeStatus');
  const tPeople = await getTranslations('people.list');
  const tInq = await getTranslations('leave.inquiry');
  const tMe = await getTranslations('me');
  const tf = await getTranslations(LEAVE_FIGURE_NS);
  const locale = await getLocale();
  const sp = await searchParams;
  const today = todayInKualaLumpur();
  // acb42d8f — a link to the former Leave Taken tab opens Leave History, never the first tab by accident.
  const tab: Tab = sp.tab === 'taken' ? 'history' : (TABS as readonly string[]).includes(typeof sp.tab === 'string' ? sp.tab : '') ? (sp.tab as Tab) : 'entitlement';

  let picker: LeaveInquiryPickerPage;
  let profile: LeaveManagementHeader | null;
  let overview: LeaveEntitlementOverview | null;
  let details: LeaveEntitlementDetails | null;
  /** 639fc85c — leave types with entitlement tables of which none covers this employee: counted in a line, not listed. */
  let notCovered: number;
  let report: ReportTabData | null;
  /** 0c66303a — whose balances Export Balances can give: the companies of this read, and what it can be narrowed by. */
  let exported: { companies: string[]; leaveTypes: { id: string; name: string }[] };
  let replacement: Awaited<ReturnType<typeof replacementAvailabilityTx>> | null;
  // e69ea031 — `?type=`: the leave type whose Details section is open under the overview.
  const rawType = typeof sp.type === 'string' && sp.type ? sp.type : undefined;
  // faec69d3 — `?leaveYear=`: the Leave Entitlement tab's year (narrowed to the offered years by My Leave's rule).
  const rawYear = typeof sp.leaveYear === 'string' ? sp.leaveYear : undefined;
  const dashFigure = '—';
  try {
    // Only `emp` reaches the inquiry query: the workspace has no date, type or paging filters of its own.
    const query = parseInquiryQuery({ emp: sp.emp }, 'balances');
    const frame = await leaveInquirySnapshot(session, scopeIds, query, async (tx, scope) => {
      const picker = await readLeaveInquiryPickerTx(tx, session, scope.companyIds, leaveInquiryPickerInput(sp, scope.selected?.employmentId, { extended: true }), locale);
      const profile = scope.selected ? await leaveManagementHeaderTx(tx, session, scope, query, today) : null;
      const every = scope.selected && tab === 'entitlement' ? await leaveEntitlementOverviewTx(tx, session, scope, query, { today, rawYear, locale }) : null;
      // 639fc85c — the employee's own leave types only, decided here once: the table, its search and filters, the drawer, its
      // picker and Previous and Next all read this list. Never inside the reader, which counts the leave types it leaves out.
      const own = every && applicableOverview(every.rows);
      const overview = every && own ? { ...every, rows: own.rows } : null;
      const details = overview ? await leaveEntitlementDetailsTx(tx, session, scope, query, overview, rawType) : null;
      const report = scope.selected && tab !== 'entitlement' ? await readReportTabTx(tx, session, scope, query, { tab, sp, today, locale }) : null;
      const leaveTypes = await listLeaveTypes(session, { locale }, tx);
      // r219 — whether the tenant has Replacement Leave at all is read from the whole catalogue: without it there is nothing to explain.
      const replacement = every && leaveTypes.some(isReplacementLeaveType) ? await replacementAvailabilityTx(tx, session, scope, query, today) : null;
      return { picker, profile, overview, details, report, replacement, notCovered: own?.notCovered ?? 0,
        exported: { companies: scope.companies.map((c) => c.name), leaveTypes: leaveTypes.map(({ id, name }) => ({ id, name })) } };
    });
    picker = frame.picker;
    profile = frame.profile;
    overview = frame.overview;
    details = frame.details;
    notCovered = frame.notCovered;
    report = frame.report;
    exported = frame.exported;
    replacement = frame.replacement;
  } catch (error) {
    if (!(error instanceof InquiryQueryError)) throw error;
    // An `?emp=` outside the administrator's companies (or malformed) is refused, never shown.
    return (
      <WorkspaceFrame title={header.title} description={header.description}>
        <Card role="alert" className="space-y-3 p-6" data-testid="leave-management-refused">
          <p>{t('invalidSelection')}</p>
          <Link href={ROUTE} className="text-sm text-primary underline underline-offset-4">{t('startAgain')}</Link>
        </Card>
      </WorkspaceFrame>
    );
  }

  /** A tab link keeps the employee and the panel's search, and changes only the tab. */
  const pickerParams = new URLSearchParams();
  for (const key of [...INQUIRY_PICKER_KEYS, ...LEAVE_MANAGEMENT_PICKER_KEYS]) {
    const value = sp[key];
    if (typeof value === 'string' && value) pickerParams.set(key, value);
  }
  /** The panel keeps the active tab when it changes employee. Its own search comes along (1e25a432): the list is on the screen from
   *  the first moment now, so the server has to draw it as the address says, and not empty until the browser reads the address. */
  const panelPreserve: Record<string, string> = { ...Object.fromEntries(pickerParams), tab, ...(rawYear ? { leaveYear: rawYear } : {}) };
  // a8ccc5ab — Adjustment History's period, when it is a valid one, and (acb42d8f) Leave History's year.
  const periodRead = parseReportingPeriod({ period: sp.period, from: sp.from, to: sp.to }, today);
  const periodKeep: Record<string, string> = tab === 'history' || !periodRead.ok ? {} : reportingPeriodParams(periodRead.period);
  const historyYear = report?.kind === 'history' ? (report.year === report.currentYear ? undefined : String(report.year)) : typeof sp.year === 'string' ? sp.year : undefined;
  const hrefFor = (next: Tab) => {
    const qs = new URLSearchParams(pickerParams);
    if (profile) qs.set('emp', profile.employmentId);
    qs.set('tab', next);
    if (rawYear) qs.set('leaveYear', rawYear);
    if (historyYear) qs.set('year', historyYear);
    for (const [k, v] of Object.entries(next === 'adjustments' ? periodKeep : {})) qs.set(k, v);
    return `${ROUTE}?${qs.toString()}`;
  };
  /** The report tabs' address before their own period and filters: the panel's search, the employee and the tab. */
  const reportBase = { route: ROUTE, params: { ...Object.fromEntries(pickerParams), ...(profile ? { emp: profile.employmentId } : {}), tab } };
  /** Adjustment History's view, for the switch guard: a change of period or filter is a new view. Leave History stays one view:
   *  its filters and the page keep their place while the next list is on its way, and so does the open panel. */
  const reportView = report && tab !== 'history' ? `${tab}|${new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (k === 'emp' || k === 'tab' || k.startsWith('picker') ? [] : (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => [k, x])))).toString()}` : tab;
  /** What a change of leave year keeps: the employee, the tab and the panel's search. */
  const yearHidden: Record<string, string> = Object.fromEntries(pickerParams);
  if (profile) yearHidden.emp = profile.employmentId;
  yearHidden.tab = 'entitlement';
  // A change of year keeps the open leave type; the page closes it (with a note) if it does not apply that year.
  if (details?.open) yearHidden.type = details.row.leaveTypeId;
  /** The workspace address for this year, without (Back) or with (Retry) the open leave type. */
  const yearAddress = (withType: boolean) => {
    const qs = new URLSearchParams(yearHidden);
    qs.delete('type');
    if (overview && overview.selectedYear !== overview.currentYear) qs.set('leaveYear', String(overview.selectedYear));
    if (withType && details?.open) qs.set('type', details.row.leaveTypeId);
    return `${ROUTE}?${qs.toString()}`;
  };
  const tabs: WorkspaceTab[] = TABS.map((key) => ({ key, label: t(TAB_LABEL[key]), href: hrefFor(key), viewKey: key }));
  /** 6da9ffc4 — a leave type's Details drawer address: this year's workspace with that `?type=`. */
  const typeAddress = (typeId: string) => {
    const qs = new URLSearchParams(yearHidden);
    qs.delete('type');
    if (overview && overview.selectedYear !== overview.currentYear) qs.set('leaveYear', String(overview.selectedYear));
    qs.set('type', typeId);
    return `${ROUTE}?${qs.toString()}`;
  };
  const openRow = details?.open ? details.row : null;
  /** 639fc85c — a leave type that uses another one's balance has no brought forward or adjustment of its own: a dash. */
  const pooled = openRow && isPoolBorrower(openRow) ? { value: dashFigure, title: t('usesPoolBalance', { pool: openRow.sharedBalance!.sourceLeaveTypeName }) } : null;
  /** The row's seven figures, exactly as the overview prints them, repeated in the drawer's header. */
  const drawerFigures: DrawerFigure[] = openRow ? [
    { key: 'fullEntitlement', label: t('colAnnualEntitlement'), value: openRow.fullEntitlement == null ? dashFigure : formatDays(openRow.fullEntitlement) },
    { key: 'ytdEntitled', label: tf(LEAVE_FIGURE_LABEL_KEY.ytdEntitled), value: openRow.ytdEntitled == null ? dashFigure : formatDays(openRow.ytdEntitled) },
    { key: 'broughtForward', label: tInq('colBroughtForward'), ...(pooled ?? { value: openRow.broughtForward == null ? dashFigure : formatDays(openRow.broughtForward) }) },
    { key: 'adjustment', label: tMe('leaveBalanceTable.colAdjustment'), ...(pooled ?? { value: openRow.adjustment == null ? dashFigure : formatDays(openRow.adjustment) }) },
    { key: 'taken', label: t('colLeaveTaken'), value: openRow.taken == null ? dashFigure : formatDays(openRow.taken) },
    { key: 'pending', label: t('colPendingDuration'), value: formatDays(openRow.pending) },
    isPoolBorrower(openRow)
      ? { key: 'available', label: tf(LEAVE_FIGURE_LABEL_KEY.available), value: t('usesPoolBalance', { pool: openRow.sharedBalance!.sourceLeaveTypeName }) }
      : { key: 'available', label: tf(LEAVE_FIGURE_LABEL_KEY.available), value: formatDays(openRow.available), negative: openRow.available < 0 },
  ] : [];

  const panelDefaultOpen = (await cookies()).get(PANEL_COOKIE)?.value !== '0';
  const dash = '—';

  return (
    <WorkspaceFrame title={header.title} description={header.description}
      actions={<ExportBalances companies={exported.companies} departments={picker.allDepartmentOptions} leaveTypes={exported.leaveTypes} today={today} />}>
      <CollapsibleEmployeePanel
        defaultOpen={panelDefaultOpen}
        workspace={{ selected: profile?.employmentId ?? null }}
        cookieKey={PANEL_COOKIE}
        title={t('panelHeading')}
        detailHeader={
          profile ? (
            <div className="min-w-0 flex-1">
              <WorkspaceSwitchGuard employeeId={profile.employmentId} viewKey="" watchViews={false} loadingLabel={t('loading')}>
                {/* The employee header: name and Employee ID prominent, then the five profile fields. */}
                <div className="space-y-2" data-testid="leave-management-header" data-employment-id={profile.employmentId}>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h2 className="text-lg font-semibold text-foreground">{profile.name}</h2>
                    <span className="text-sm font-medium tabular-nums text-muted-foreground">
                      {t('employeeId')}: <span className="text-foreground">{profile.employeeCode ?? dash}</span>
                    </span>
                  </div>
                  {/* One line from `xl`, list open or hidden, so the tabs below keep their place; the longest two get the most of it. */}
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                    <div className="min-w-0"><dt className="text-muted-foreground">{tPeople('company')}</dt><dd className="truncate text-foreground" title={profile.company}>{profile.company}</dd></div>
                    <div className="min-w-0"><dt className="text-muted-foreground">{t('department')}</dt><dd className="truncate text-foreground" title={profile.department ?? undefined}>{profile.department ?? dash}</dd></div>
                    <div className="min-w-0"><dt className="text-muted-foreground">{t('position')}</dt><dd className="truncate text-foreground" title={profile.position ?? undefined}>{profile.position ?? dash}</dd></div>
                    <div className="min-w-0"><dt className="text-muted-foreground">{t('grade')}</dt><dd className="truncate text-foreground" title={profile.grade ?? undefined}>{profile.grade ?? dash}</dd></div>
                    <div className="min-w-0"><dt className="text-muted-foreground">{t('status')}</dt><dd><StatusBadge status={profile.status} label={tStatus(profile.status)} /></dd></div>
                  </dl>
                </div>
              </WorkspaceSwitchGuard>
            </div>
          ) : (
            <h2 className="min-w-0 flex-1 text-sm font-semibold text-foreground">{t('selectTitle')}</h2>
          )
        }
        panel={
          // The list scrolls on its own, beside the workspace (independent scroll on desktop widths).
          // 1e25a432 — it stays on the screen now, so a longer or a shorter list never changes its width: the room of its scroll bar is kept.
          <Card className="p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:[scrollbar-gutter:stable]">
            <h2 className="text-sm font-semibold">{t('panelHeading')}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t('panelHint')}</p>
            <div className="mt-3">
              <EmployeeScopePanel
                remote={{ initial: picker, endpoint: '/api/leave/inquiry/employees' }}
                selectedId={profile?.employmentId ?? null}
                basePath={ROUTE}
                selectParam="emp"
                preserve={panelPreserve}
                preservePicker
                showPositionFilter
                showGradeFilter
                showSort
                showFilterChips
                announceSelection
                besideWorkspace
                defaultSort={LEAVE_MANAGEMENT_DEFAULT_SORT}
              />
            </div>
          </Card>
        }
      >
        {profile ? (
          <div className="min-w-0 space-y-3">
            <WorkspaceTabs tabs={tabs} active={tab} label={t('tabsLabel')} />
            <p className="text-sm text-muted-foreground" data-testid="leave-management-tab-description">{t(TAB_DESCRIPTION[tab])}</p>
            <div role="tabpanel" id="leave-management-tabpanel" aria-labelledby={`leave-management-tab-${tab}`} data-testid="leave-management-tabpanel" data-tab={tab}>
              <WorkspaceSwitchGuard employeeId={profile.employmentId} viewKey={overview ? `${tab}|${overview.selectedYear}` : reportView} watchViews loadingLabel={t('loading')}>
                {tab === 'entitlement' ? (
                  overview && (
                    // 639fc85c: `data-filter-room` keeps its height while a search hides rows (OverviewFilters).
                    <div className="space-y-3" data-filter-room="">
                      {replacement && <ReplacementAvailabilityNotice availability={replacement} audience="admin" />}
                      {details && !details.open && (
                        <p role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" data-testid="leave-details-closed-note">
                          {t('details.closedNote', { year: overview.selectedYear })}
                        </p>
                      )}
                      <EntitlementOverview overview={overview} notCovered={notCovered} action={ROUTE} hidden={yearHidden} selectedType={openRow?.leaveTypeId ?? null} />
                      {/* 6da9ffc4 — the Details drawer, beside the overview (full screen below `lg`). */}
                      <EntitlementDrawer
                        open={openRow != null}
                        typeId={openRow?.leaveTypeId ?? null}
                        viewYear={overview.selectedYear}
                        title={openRow ? t('details.title', { type: openRow.leaveType, year: overview.selectedYear }) : ''}
                        context={t('details.drawerContext', { name: profile.name, code: profile.employeeCode ?? dash, year: overview.selectedYear })}
                        figures={drawerFigures}
                        options={groupOverviewRows(overview.rows).flatMap((g) => g.rows).filter((r) => r.breakdown != null && r.cycleStart != null).map((r) => ({ id: r.leaveTypeId, label: r.code ? `${r.leaveType} (${r.code})` : r.leaveType, href: typeAddress(r.leaveTypeId) }))}
                        closeHref={yearAddress(false)}
                      >
                        {details?.open && (
                          <WorkspaceSwitchGuard
                            employeeId={profile.employmentId}
                            viewKey={`${overview.selectedYear}|${details.row.leaveTypeId}`}
                            watchViews
                            viewScope="details"
                            loadingLabel={t('details.loading')}
                          >
                            <EntitlementDetails
                              details={details}
                              employmentId={profile.employmentId}
                              retryHref={yearAddress(true)}
                            />
                          </WorkspaceSwitchGuard>
                        )}
                      </EntitlementDrawer>
                    </div>
                  )
                ) : report?.kind === 'refused' ? (
                  <PeriodBar base={reportBase} keep={{}} period={null} refused={report.result} />
                ) : report?.kind === 'history' ? (
                  <HistoryTab data={report} base={reportBase} employee={{ name: profile.name, code: profile.employeeCode }} />
                ) : report?.kind === 'adjustments' ? (
                  <AdjustmentsTab data={report} base={reportBase} />
                ) : null}
              </WorkspaceSwitchGuard>
            </div>
          </div>
        ) : (
          <Card className="p-6" data-testid="leave-management-empty">
            <p className="text-sm font-medium">{t('selectTitle')}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t('selectHint')}</p>
          </Card>
        )}
      </CollapsibleEmployeePanel>
    </WorkspaceFrame>
  );
}

/** The page frame: the row's heading, then the workspace. LeaveConfigMap draws no Back to Leave Settings link here:
 * Leave Management is a Leave > HR row, not a Settings destination (73772a36 revision 3). */
function WorkspaceFrame({ title, description, actions, children }: { title: string; description: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className={pageWideCls} data-steady-width>
      <PageHeader title={title} description={description} actions={actions} actionsStay />
      <LeaveConfigMap current="leaveManagement" />
      {children}
    </div>
  );
}
