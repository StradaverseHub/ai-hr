import { ActionButton } from '@/components/ui/action-button';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requireAdmin } from '@/lib/authz';
import { listHolidayGroups } from '@/core/admin';
// 0e276da0 (r269) — the day count / missing-day count each named calendar carries this year.
import { holidayCalendarCoverage } from '@/core/holidays';
import { Card, ErrorBanner, PageHeader, SectionHeader, btnGhost, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
// 2f9fa1de — the holidays each group holds and the employees using it, for every group in one statement.
import { holidayGroupUsage, holidayGroupYearsNotSetUp } from '@/core/holiday-group-usage';
import { HolidayTabs } from '@/components/holiday-tabs';
import { paginateRows, parsePageQuery } from '@/lib/pagination';
import { Pager } from '@/components/pager';
import { deleteHolidayGroupAction } from '../../actions';

/**
 * Holiday Group tab (66b8f5a8) — a simple list of the reusable holiday groups. Columns: code, name, status
 * + Edit / Delete actions; an "Add New" button in the top-right opens the dedicated add page (not a popup).
 * Groups are shared across the whole organisation (no company assignment) — already true today.
 *
 * PAGED SINCE 9da61c86, for the same reason its sibling Holiday tab is: it is a list of records, and the
 * bar is a framework rather than a control that appears once a list gets big (see showPager). Most tenants
 * will see one page and the record count — which is the point, because until now the screen said neither.
 *
 * 2f9fa1de (stage 1) — FULL WIDTH (pageWideCls, like the other System Configuration lists), a search over code and
 * name (`q`, kept across pages), and two counts per group: the holidays it holds itself (a multi-state holiday counts
 * once) and the employees whose calendar today is the group. Both counts come from ONE set-based statement for every
 * group (core/holiday-group-usage.ts), never a read per group.
 *
 * 66b9acc6 (stage 2, owner decision D1) — a group is the holidays ticked for each year. For each loaded year from this
 * year on, the list says how many groups have not set that year up and how many employees they cover (those employees
 * follow the group's older automatic holidays meanwhile), and each such group names its years. One more set-based
 * statement for every group and year (holidayGroupYearsNotSetUp).
 */
export default async function HolidayGroupsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; page?: string; size?: string; q?: string }>;
}) {
  const s = await requireAdmin();
  const t = await getTranslations('admin.holidayGroups');
  // 0e276da0 — the shared coverage vocabulary (the Locations screen and the group page say the same).
  const tc = await getTranslations('admin.holidayCoverage');
  const sp = await searchParams;
  const { error } = sp;
  const query = (sp.q ?? '').trim();
  const [allGroups, coverage, usage, notSetUp] = await Promise.all([
    listHolidayGroups(s),
    holidayCalendarCoverage(s),
    holidayGroupUsage(s),
    holidayGroupYearsNotSetUp(s),
  ]);
  const notSetUpYearsOf = (groupId: string) => notSetUp.filter((y) => y.groupIds.includes(groupId)).map((y) => y.year);
  // The tenant's group catalogue is already read whole for the list; the search narrows it here.
  const needle = query.toLowerCase();
  const groups = needle
    ? allGroups.filter((g) => g.name.toLowerCase().includes(needle) || (g.code ?? '').toLowerCase().includes(needle))
    : allGroups;
  const coverageById = new Map(coverage.map((c) => [c.groupId, c]));
  /**
   * 0e276da0 — the one-line state of a STAND-ALONE (Custom) calendar: how many public holidays it holds
   * this year and how many gazetted days it leaves out. Nothing is shown for Standard/Extended, which
   * still get the gazette and so can never strip a day. Literal keys for test/i18n-coverage check C.
   */
  const coverageSummary = (groupId: string) => {
    const c = coverageById.get(groupId);
    if (!c || !c.standalone) return null;
    if (c.held === 0) return { text: tc('summaryEmpty'), atRisk: true };
    if (c.missing.length > 0)
      return { text: tc('summaryMissing', { held: c.held, missing: c.missing.length }), atRisk: true };
    return { text: tc('summaryComplete', { held: c.held }), atRisk: false };
  };
  const pq = parsePageQuery(sp);
  const { rows: pageGroups, state: pgState } = paginateRows(groups, pq);

  return (
    <div className={pageWideCls}>
      <PageHeader
        title={t('pageTitle')}
        description={t('pageDescription')}
        actions={
          <Link href="/admin/holidays/groups/new" className={btnPrimary}>
            {t('addNew')}
          </Link>
        }
      />
      <HolidayTabs active="groups" />
      <ErrorBanner message={error} />
      {notSetUp.length > 0 && (
        <div
          role="status"
          data-testid="holiday-groups-not-set-up"
          className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300"
        >
          <ul className="space-y-1">
            {notSetUp.map((y) => (
              <li key={y.year}>
                {t('notSetUpSummary', { year: String(y.year), groups: y.groupIds.length, employees: y.employees })}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs">{t('notSetUpSummaryHint')}</p>
        </div>
      )}

      <Card className="overflow-hidden">
        <SectionHeader title={t('pageTitle')} count={groups.length} />
        {/* 2f9fa1de — search by code or name. A plain GET form: the page (not the rows-per-page) resets. */}
        <form method="get" role="search" className="flex flex-wrap items-end gap-2 border-b border-border px-4 py-3">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('searchLabel')}
            <input name="q" defaultValue={query} placeholder={t('searchPlaceholder')} className={`${inputCls} w-80 max-w-full`} />
          </label>
          {sp.size && <input type="hidden" name="size" value={sp.size} />}
          <button className={btnPrimary}>{t('searchApply')}</button>
          {query && (
            <Link href="/admin/holidays/groups" className={btnGhost}>
              {t('searchClear')}
            </Link>
          )}
        </form>
        {groups.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            {query ? t('noMatch', { query }) : t('empty')}
          </p>
        ) : (
          <>
            {/* The record count and the rows-per-page choice, on the same bar every other list carries. */}
            <Pager basePath="/admin/holidays/groups" params={{ q: query || undefined }} state={pgState} />
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2">{t('codeCol')}</th>
                  <th className="px-4 py-2">{t('nameCol')}</th>
                  <th className="px-4 py-2 text-right" title={t('holidaysColHint')}>{t('holidaysCol')}</th>
                  <th className="px-4 py-2 text-right" title={t('employeesColHint')}>{t('employeesCol')}</th>
                  <th className="px-4 py-2">{t('statusCol')}</th>
                  <th className="px-4 py-2 text-right">{t('editAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pageGroups.map((g) => (
                  <tr key={g.id}>
                    <td className="px-4 py-2 font-mono text-muted-foreground">{g.code ?? '—'}</td>
                    <td className="px-4 py-2 font-medium text-foreground">
                      {g.name}
                      {g.parentName && (
                        <span className="ml-2 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                          {t('inheritsFrom', { name: g.parentName })}
                        </span>
                      )}
                      {notSetUpYearsOf(g.id).length > 0 && (
                        <span
                          className="mt-0.5 block text-xs font-normal text-amber-700 dark:text-amber-400"
                          data-testid="holiday-group-not-set-up-years"
                        >
                          {t('notSetUpYears', { years: notSetUpYearsOf(g.id).join(', ') })}
                        </span>
                      )}
                      {/* 0e276da0 — a stand-alone calendar's coverage, so a thin one is visible from the
                          list. Amber is a warning, not a refusal; Edit still saves whatever HR wants. */}
                      {coverageSummary(g.id) && (
                        <span
                          className={`mt-0.5 block text-xs font-normal ${
                            coverageSummary(g.id)!.atRisk
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-muted-foreground'
                          }`}
                        >
                          {coverageSummary(g.id)!.text}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums" data-testid="holiday-group-holidays">
                      {usage.get(g.id)?.holidays ?? 0}
                    </td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums" data-testid="holiday-group-employees">
                      {usage.get(g.id)?.employees ?? 0}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">
                      {g.active ? t('statusActive') : t('statusInactive')}
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex items-center justify-end gap-3">
                        <Link
                          href={`/admin/holidays/groups/${g.id}`}
                          className="text-sm font-medium text-indigo-600 transition-colors hover:text-indigo-500 dark:text-indigo-400 dark:hover:text-indigo-300"
                        >
                          {t('editAction')}
                        </Link>
                        <form action={deleteHolidayGroupAction}>
                          <input type="hidden" name="id" value={g.id} />
                          <ActionButton actionKind="deleting" className="text-sm text-muted-foreground transition-colors hover:text-red-500">
                            {t('deleteAction')}
                          </ActionButton>
                        </form>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
