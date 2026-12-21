import { ActionButton } from '@/components/ui/action-button';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { listCompanies } from '@/core/read';
import { OFFERED_HOLIDAY_TYPES, listHolidayGroups, listHolidays, listHolidayYears } from '@/core/admin';
import { groupHolidaySets } from '@/lib/holiday-sets';
import { Badge, Card, ErrorBanner, Field, PageHeader, SectionHeader, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { rowActionCls, rowActionMutedCls, rowActionsCls } from '@/components/settings-list';
import { HolidayTabs } from '@/components/holiday-tabs';
import { paginateRows, parsePageQuery } from '@/lib/pagination';
import { Pager } from '@/components/pager';
import { deleteHolidayAction } from '../actions';
import {
  HolidayDialog,
  type HolidayDialogFilter,
  type HolidayDialogLabels,
  type HolidayDialogOption,
  type HolidayDialogYearGroup,
} from './holiday-dialog';
// 66b9acc6 (stage 2) — the groups that have set each year up, for the Add dialog's group offer (one statement).
import { holidayGroupYearTicks } from '@/core/holiday-group-usage';
import { holidayStatesByCountry } from './holiday-state-options';
import { HolidayPackLoad } from './holiday-pack-load';
import { HolidayPackJobProgress, type HolidayPackJobView } from './holiday-pack-job-progress';
import { BulkJobWatch } from '@/components/bulk-job-watch';
import { bulkJobActive, type BulkJobActiveState } from '@/lib/bulk-job';
import { isHolidayPackLoadResult, latestHolidayPackLoadJob, packHolidayYears } from '@/core/holiday-pack-load';

import { todayInKualaLumpur } from '@/lib/hr-date';

/**
 * Holiday tab (66b8f5a8, simplified 3e831868) — the centralized Holiday MASTER. One tab of the two-tab
 * Holiday module (Holiday · Holiday Group).
 *
 * 3e831868 (Holiday Master Simplification): the master keeps only the fields attendance/leave actually
 * use. Holiday Code + Description are REMOVED from the form and list (the nullable columns stay in the DB
 * for backward compatibility — the resolver never read them). The list is a compact single-row table
 * (Holiday Date · Name · National/State · Type · Status · Action) so HR sees far more holidays per screen.
 * Holiday Type value 'company' is relabelled "Replacement holiday" in i18n only — the stored value + CHECK
 * constraint are unchanged.
 *
 * def44f29 — ADD / EDIT IS A DIALOG OVER THE LIST, AND NATIONAL / STATE IS CHANGEABLE. "Add holiday" was
 * an anchor jump to a form card BELOW the paged list, and every row was an inline edit form attached by
 * `form=`; National / State was read-only text with no way to set it. The reporter asked for the form in
 * a window over the list and for National / State to be changeable. So:
 *   • The rows are READ-ONLY cells now, with Edit and Remove. Edit opens holiday-dialog.tsx pre-filled;
 *     the Add button at the top of the list opens the same dialog empty. The bottom card and the detached
 *     `form=` edit forms are gone, not hidden: two ways to edit one row is how the bottom form grows back.
 *   • The dialog is a client island (the movement-type dialog's shape, 1b87e8a0) and THIS PAGE STAYS A
 *     SERVER COMPONENT feeding it serialisable values only — strings, booleans, arrays of {value,label},
 *     never a function (test/server-client-boundary.test.ts). Every label is translated HERE.
 *   • National / State options come from the country PACK's state list (countryPacks(), the same source
 *     components/holiday-group-form.tsx uses) — never a hand-typed second copy.
 *   • Remove stays a plain row form post (deleteHolidayAction): nothing on screen to lose.
 *
 * 2f9fa1de (stage 1) — ONE LINE PER HOLIDAY. A holiday for several states is one row per state tied by a set id
 * (migration 10230); the list groups the rows into sets (lib/holiday-sets.ts) and pages over the sets, so a holiday
 * shows once with its states, and its Edit and Remove change the whole set. Country shows its name in the reader's
 * language ("Malaysia (MY)", Intl.DisplayNames). Holiday Type offers Public Holiday and Company Holiday; an existing
 * Optional row keeps showing "Optional (no longer offered)". "Gazetted Public Holiday" is the stored tentative flag
 * inverted, and the list badges a public holiday that is not yet gazetted.
 *
 * PAGED SINCE 9da61c86. A holiday master accumulates a country's calendar year after year, so it is a
 * list of records and pages like every other one. The hidden filter fields below ride in the Remove form
 * AND in the dialog (as the `filter` prop) so both actions can return the admin to the view they were in.
 */
export default async function HolidaysPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; country?: string; year?: string; page?: string; size?: string }>;
}) {
  const s = await requireAdmin();
  const t = await getTranslations('admin.holidays');
  const replacementT=await getTranslations('replacementHoliday');
  const sp = await searchParams;
  const { error, country: countryParam, year: yearParam } = sp;

  const locale = await getLocale();
  const [companies, years, holidayGroups] = await Promise.all([listCompanies(s), listHolidayYears(s), listHolidayGroups(s)]);
  const countries = [...new Set(companies.map((c) => c.country))].sort();
  const country = countryParam && countries.includes(countryParam) ? countryParam : undefined;
  const year = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : undefined;

  // 0c726f32 — the person's latest Malaysia public holiday load (progress, result, affected applications), read beside
  // the list. Offered only when the tenant has a Malaysian company; the service checks the person's role covers one.
  const [holidays, packJob, groupYearTicks] = await Promise.all([
    listHolidays(s, { country, year }),
    latestHolidayPackLoadJob(s),
    holidayGroupYearTicks(s),
  ]);
  const yearGroups: Record<string, HolidayDialogYearGroup[]> = {};
  for (const g of groupYearTicks)
    (yearGroups[`${g.country}|${g.year}`] ??= []).push({ id: g.groupId, name: g.name, states: g.states, national: g.national });

  // STATIC holiday-type key map (never t(`holidayType.${x}`) — the i18n coverage test requires literal keys).
  // 2f9fa1de: 'company' is "Company Holiday" (it read "Replacement holiday" since 3e831868), and 'optional' reads
  // "Optional (no longer offered)". The stored values and the CHECK constraint are unchanged.
  const HOLIDAY_TYPES = ['public', 'company', 'optional'] as const;
  const typeLabel: Record<(typeof HOLIDAY_TYPES)[number], string> = {
    public: t('holidayType.public'),
    company: t('holidayType.company'),
    optional: t('holidayType.optional'),
  };
  // Offered: Public and Company. An Optional row's own dialog lists its current value too, so it keeps it.
  const typeOptions = OFFERED_HOLIDAY_TYPES.map((ty) => ({ value: ty as string, label: typeLabel[ty] }));
  const typeOptionsFor = (ty: string) => (ty === 'optional' ? [...typeOptions, { value: 'optional', label: typeLabel.optional }] : typeOptions);

  // 2f9fa1de — one line per holiday: the rows of a multi-state holiday are one set (lib/holiday-sets.ts).
  const holidaySets = groupHolidaySets(holidays);
  const pq = parsePageQuery(sp);
  const { rows: pageRows, state: pgState } = paginateRows(holidaySets, pq);

  // 2f9fa1de — a country by its name in the reader's language, e.g. "Malaysia (MY)"; the bare code if the runtime
  // has no name for it.
  const regionNames = new Intl.DisplayNames([locale], { type: 'region' });
  const countryName = (code: string) => {
    let label: string | undefined;
    try {
      label = regionNames.of(code);
    } catch {
      label = undefined;
    }
    return label && label !== code ? `${label} (${code})` : code;
  };
  // What a Company Holiday may belong to on Add: a Holiday Group (its own day, added on top of the group's calendar).
  // Not a company: a company-scoped row replaces that company's whole calendar for the year (core/holidays.ts Step 1).
  const scopeOwners: HolidayDialogOption[] = holidayGroups.map((g) => ({ value: `group:${g.id}`, label: g.name }));

  const today = todayInKualaLumpur();
  const packYears = countries.includes('MY') ? packHolidayYears('MY').filter((y) => y >= Number(today.slice(0, 4))) : [];
  const packResult = packJob && isHolidayPackLoadResult(packJob.result) ? packJob.result : null;
  const packRunning = !!packJob && bulkJobActive(packJob.state);
  const packProgress: HolidayPackJobView | null = packJob && packRunning
    ? {
        id: packJob.id,
        state: packJob.state as BulkJobActiveState,
        stepsDone: packJob.steps_done,
        stepsTotal: packJob.steps_total,
        waiting: packJob.transient_retries > 0,
        stopRequested: packJob.cancel_requested_at !== null,
      }
    : null;
  const packStoppedAdded = packJob?.state === 'cancelled' ? Number(packJob.counters?.added ?? 0) : 0;
  const countryCodes = countries.length ? countries : ['MY'];
  const countryOptions = countryCodes.map((c) => ({ value: c, label: countryName(c) }));
  const defaultCountry = country ?? countryCodes[0];
  // def44f29 — the National / State vocabulary, per country, from the registered packs (rung 5b, D6): the
  // island lists the states of whichever country is selected. A country with no pack lists none. The
  // helper is pinned against the pack's own list by test/holiday-dialog-shape.test.ts.
  const statesByCountry = holidayStatesByCountry();

  // Hidden fields echo the active filter AND the page so actions land back in the same view. A server
  // action cannot read the address it was posted from, so anything that must survive a Save or Remove has
  // to travel in the form — see holidaysPath in app/admin/actions.ts, the other half. The Remove form
  // carries them as these hidden inputs; the dialog carries the SAME four values as its `filter` prop.
  const filterFields = (
    <>
      <input type="hidden" name="filterCountry" value={country ?? ''} />
      <input type="hidden" name="filterYear" value={year ?? ''} />
      <input type="hidden" name="filterPage" value={String(pq.page)} />
      {/* Only when the READER chose one. pq.size resolves to the default whether or not the address says
          anything, so posting it unconditionally made the first Save rewrite a bare /admin/holidays into
          ?size=25 — an address claiming a choice nobody made. The filter form above follows the same rule. */}
      {sp.size && <input type="hidden" name="filterSize" value={String(pq.size)} />}
    </>
  );
  const dialogFilter: HolidayDialogFilter = {
    country: country ?? '',
    year: year ? String(year) : '',
    page: String(pq.page),
    size: sp.size ? String(pq.size) : '',
  };
  const typeOf = (v: string | null): (typeof HOLIDAY_TYPES)[number] =>
    v && (HOLIDAY_TYPES as readonly string[]).includes(v) ? (v as (typeof HOLIDAY_TYPES)[number]) : 'public';

  /** Add and Edit differ only in their words; the dialog itself is one component. */
  const addLabels: HolidayDialogLabels = {
    title: t('addTitle'),
    hint: t('addHint'),
    name: t('nameLabel'),
    namePlaceholder: t('namePlaceholder'),
    date: t('dateLabel'),
    nationalState: t('nationalStateLabel'),
    nationalStateHint: t('nationalStateHint'),
    national: t('national'),
    // 66b9acc6 (stage 3) — nothing ticked is not National any more; every state ticked is.
    statesNone: t('statesNone'),
    nationalHoliday: t('nationalHoliday'),
    statesRequired: t('statesRequired'),
    statesSearch: t('statesSearch'),
    statesSelectAll: t('statesSelectAll'),
    statesClear: t('statesClear'),
    // The placeholders go back in and are filled in the island (the notice-board idiom: a bare t() of a message
    // with an argument would fail to format).
    statesSelectedTemplate: t('statesSelected', { count: '{count}' }),
    statesNoMatchTemplate: t('statesNoMatch', { query: '{query}' }),
    scopeFixedHint: t('scopeFixedHint'),
    holidayType: t('holidayTypeLabel'),
    country: t('countryLabel'),
    active: t('activeLabel'),
    gazetted: t('gazettedLabel'),
    gazettedHint: t('gazettedHint'),
    appliesTo: t('appliesToLabel'),
    appliesToPlaceholder: t('appliesToPlaceholder'),
    appliesToHint: t('appliesToHint'),
    companyTypeNeedsScope: t('companyTypeNeedsScope'),
    addToGroupsTemplate: t('addToGroups', { year: '{year}' }),
    addToGroupsHint: t('addToGroupsHint'),
    submit: t('save'),
    saving: t('saving'),
    cancel: t('cancel'),
    close: t('close'),
  };
  const editLabels: HolidayDialogLabels = { ...addLabels, title: t('editTitle'), hint: t('editHint') };

  /** A business-group / holiday-group row's scope, as the badge already shows it; null for national/state
   *  rows. Static keys only (never t(`scope.${x}`) — test/i18n-coverage.test.ts). */
  const fixedScopeOf = (h: (typeof holidaySets)[number]): string | null =>
    h.companyId
      ? t('scopeBadge', { label: t('scope.group'), name: h.companyName ?? '' })
      : h.holidayGroupId
        ? t('scopeBadge', { label: t('scope.holidayGroup'), name: h.holidayGroupName ?? '' })
        : null;

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('pageTitle')} description={t('pageDescription')} actions={<Link href="/admin/holidays/replacements" className={btnPrimary}>{replacementT('title')}</Link>}/>
      <HolidayTabs active="holidays" />
      <ErrorBanner message={error} />

      {/* Filters */}
      <Card>
        <SectionHeader title={t('filtersTitle')} />
        <form method="get" className="grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-4">
          <Field label={t('countryLabel')}>
            <select name="country" defaultValue={country ?? ''} className={inputCls}>
              <option value="">{t('allCountries')}</option>
              {countries.map((c) => (
                <option key={c} value={c}>
                  {countryName(c)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('yearLabel')}>
            <select name="year" defaultValue={year ? String(year) : ''} className={inputCls}>
              <option value="">{t('allYears')}</option>
              {years.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </select>
          </Field>
          {/* The chosen rows-per-page survives a filter change; the PAGE deliberately does not, because
              page 4 of one country's calendar is not page 4 of another's. */}
          {sp.size && <input type="hidden" name="size" value={String(pq.size)} />}
          <div className="sm:col-span-2">
            <button className={btnPrimary}>{t('applyFilter')}</button>
          </div>
        </form>
      </Card>

      {/* 0c726f32 — Load Malaysia public holidays: preview, group ticks, background load, its result. */}
      {(packYears.length > 0 || packJob) && (
        <Card>
          <SectionHeader title={t('packLoad.title')} />
          {packYears.length > 0 && <HolidayPackLoad years={packYears} defaultYear={packYears[0]} />}
          {packJob && (
            <div className="space-y-3 border-t border-border p-4" data-testid="holiday-pack-job" data-state={packJob.state}>
              <BulkJobWatch running={packRunning} />
              {packProgress ? (
                <HolidayPackJobProgress job={packProgress} />
              ) : (
                <p className="text-sm font-medium">
                  {packJob.state === 'completed'
                    ? t('packLoad.jobCompleted')
                    : packJob.state === 'cancelled'
                      ? t('packLoad.jobCancelled')
                      : t('packLoad.jobFailed')}
                </p>
              )}
              {/* A stopped load has no result (finalize never ran): say what it kept. Its stored error is only
                  "Stopped at your request." in English, so the translated lines stand in for it. */}
              {packJob.state === 'cancelled' ? (
                <p className="text-sm" data-testid="holiday-pack-stopped">
                  {packStoppedAdded > 0 ? t('packLoad.stoppedKept', { count: packStoppedAdded }) : t('packLoad.stoppedNone')}
                </p>
              ) : (
                packJob.error && <ErrorBanner message={packJob.error} />
              )}
              {packResult && (
                <>
                  <p className="text-sm">
                    {t('packLoad.jobSummary', {
                      year: packResult.year,
                      added: packResult.added,
                      skipped: packResult.skipped,
                      clashes: packResult.clashes.length,
                      ticked: packResult.ticked,
                    })}
                  </p>
                  {packResult.failed > 0 && <p className="text-sm text-red-600">{t('packLoad.jobFailedSteps', { count: packResult.failed })}</p>}
                  {packResult.clashes.length > 0 && (
                    <details open className="rounded-md border border-border">
                      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{t('packLoad.clashesTitle', { count: packResult.clashes.length })}</summary>
                      <ul className="divide-y divide-border text-sm">
                        {packResult.clashes.map((c) => (
                          <li key={`${c.holidayDate}|${c.state ?? ''}`} className="px-3 py-1.5">
                            {t('packLoad.clashLine', { date: c.holidayDate, scope: c.state ?? t('national'), published: c.name, existing: c.existingName })}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {/* Read-only: leave applications made before the load whose dates hold a holiday it added. */}
                  <div className="space-y-2" data-testid="holiday-pack-affected">
                    <p className="text-sm font-medium">{t('packLoad.affectedTitle')}</p>
                    <p className="text-xs text-muted-foreground">{t('packLoad.affectedHint')}</p>
                    {packResult.affected.length === 0 ? (
                      <p className="text-sm text-muted-foreground">{t('packLoad.affectedNone')}</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                            <tr>
                              <th className="px-3 py-2 font-medium">{t('packLoad.employeeColumn')}</th>
                              <th className="px-3 py-2 font-medium">{t('packLoad.leaveColumn')}</th>
                              <th className="px-3 py-2 font-medium">{t('packLoad.datesColumn')}</th>
                              <th className="px-3 py-2 font-medium">{t('packLoad.holidayColumn')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {packResult.affected.map((a) => (
                              <tr key={a.leaveRequestId}>
                                <td className="px-3 py-1.5">{a.employeeName}{a.employeeCode && <span className="ml-2 text-muted-foreground">{a.employeeCode}</span>}</td>
                                <td className="px-3 py-1.5">{a.leaveType} · {a.status === 'approved' ? t('packLoad.statusApproved') : t('packLoad.statusPending')}</td>
                                <td className="whitespace-nowrap px-3 py-1.5 font-mono tabular-nums">{a.startDate} – {a.endDate}</td>
                                <td className="px-3 py-1.5"><span className="font-mono tabular-nums">{a.holidayDate}</span> {a.holidayName}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {packResult.affectedTruncated && <p className="text-xs text-muted-foreground">{t('packLoad.affectedTruncated', { count: packResult.affected.length })}</p>}
                  </div>
                </>
              )}
            </div>
          )}
        </Card>
      )}

      {/* Master list — compact single-row table (3e831868). Add opens the dialog over the list (def44f29). */}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="text-sm font-medium">
            {t('listTitle')}
            <span className="ml-2 text-muted-foreground">({holidaySets.length})</span>
          </div>
          <HolidayDialog
            triggerLabel={t('addHoliday')}
            triggerClassName={btnPrimary}
            id={null}
            initial={{
              name: '',
              holidayDate: today,
              states: [],
              holidayType: 'public',
              country: defaultCountry,
              active: true,
              // Owner decision (2f9fa1de): "Gazetted Public Holiday" is ticked by default when adding.
              tentative: false,
            }}
            fixedScope={null}
            countryOptions={countryOptions}
            statesByCountry={statesByCountry}
            typeOptions={typeOptions}
            scopeOwners={scopeOwners}
            yearGroups={yearGroups}
            filter={dialogFilter}
            labels={addLabels}
          />
        </div>

        {holidays.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <>
            <Pager basePath="/admin/holidays" params={{ country, year }} state={pgState} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">{t('dateLabel')}</th>
                    <th className="px-4 py-2 font-medium">{t('nameLabel')}</th>
                    <th className="px-4 py-2 font-medium">{t('nationalStateColumn')}</th>
                    <th className="px-4 py-2 font-medium">{t('holidayTypeLabel')}</th>
                    <th className="px-4 py-2 font-medium">{t('statusLabel')}</th>
                    <th className="px-4 py-2 text-right font-medium">{t('actionLabel')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pageRows.map((h) => (
                    <tr key={h.id} className="align-middle">
                      <td className="whitespace-nowrap px-4 py-2 font-mono tabular-nums">{h.holidayDate}</td>
                      <td className="px-4 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{h.name}</span>
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            {h.country}
                          </span>
                          {(h.companyId || h.holidayGroupId) && (
                            // Legacy scope badge (read-only) — company / holiday-group scoped rows.
                            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                              {fixedScopeOf(h)}
                            </span>
                          )}
                          {/* 2f9fa1de: a public holiday whose date is not yet gazetted (stored tentative). */}
                          {h.tentative && (
                            <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
                              {t('tentativeBadge')}
                            </span>
                          )}
                        </div>
                      </td>
                      {/* 2f9fa1de: every state of the set on one line; National when it has none. */}
                      <td className="px-4 py-2 text-muted-foreground" data-testid="holiday-states-cell">
                        {h.states.length ? h.states.join(', ') : t('national')}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2">{typeLabel[typeOf(h.holidayType)]}</td>
                      <td className="whitespace-nowrap px-4 py-2">
                        <Badge variant={h.active ? 'success' : 'default'}>
                          {h.active ? t('activeLabel') : t('inactiveBadge')}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2">
                        <div className={rowActionsCls}>
                          {/* Edit opens over the list, pre-filled. Closing it returns focus to THIS
                              button, so the row you were working on is still the row you are looking at. */}
                          <HolidayDialog
                            triggerLabel={t('edit')}
                            triggerClassName={rowActionCls}
                            id={h.id}
                            initial={{
                              name: h.name,
                              holidayDate: h.holidayDate,
                              states: h.states,
                              holidayType: typeOf(h.holidayType),
                              country: h.country,
                              active: h.active,
                              tentative: h.tentative,
                            }}
                            fixedScope={fixedScopeOf(h)}
                            countryOptions={[{ value: h.country, label: countryName(h.country) }]}
                            statesByCountry={statesByCountry}
                            typeOptions={typeOptionsFor(typeOf(h.holidayType))}
                            scopeOwners={scopeOwners}
                            filter={dialogFilter}
                            labels={editLabels}
                          />
                          <form action={deleteHolidayAction} className="inline-flex">
                            <input type="hidden" name="id" value={h.id} />
                            {filterFields}
                            <ActionButton actionKind="deleting"
                              title={t('remove')}
                              className={`${rowActionMutedCls} cursor-pointer hover:text-red-500`}
                            >
                              {t('remove')}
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
