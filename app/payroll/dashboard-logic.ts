/**
 * 7f6ca478 — the Payroll Process dashboard's filter arithmetic, kept pure so it can be unit-tested
 * without a DOM or a database AND imported from both the server page and its `'use client'` filter bar.
 * (Same arrangement as ./process/selection-logic.ts, and for the same reason.)
 *
 * The whole screen is driven by the address bar: ?year=2026&m=5&m=6&company=…&cycle=…&status=…
 * Nothing about the selection is stored per user — saved filter preferences are deliberately OUT of
 * scope for this piece of work (they are a new per-user write path, not layout), so a copied URL is
 * the only "saved view" and it works for everybody.
 */
import { payrollImportGroupKey, payrollMonthKey } from '@/lib/payroll-month';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { payrollCloseCycleLabel } from '@/core/payslip-cycle-label';

/** Month numbers as the URL and the timeline speak them: 1 = January … 12 = December. */
export const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

/**
 * The explicit "every month" value carried in the URL as `?m=all`.
 *
 * e440991b point 7 gives an ABSENT `?m` a meaning it did not have — "open on the current month" — and
 * that costs the address bar the ability to say "all twelve" by saying nothing. Unticking the last
 * month in the timeline would otherwise snap straight back to the current one, which is a worse trap
 * than the default it was added to fix. `dashboardHref` emits this token for an empty month set, so
 * the two states are distinguishable and every URL the UI builds round-trips exactly.
 */
export const ALL_MONTHS = 'all';

/**
 * The month (1-12) the TENANT is currently in.
 *
 * Through the tenant clock, never `new Date().getMonth()`. app/payroll/page.tsx already takes this
 * care with the year and says why: between 00:00 and 08:00 MYT the UTC date is still the previous
 * day, so on 1 January at 00:30 MYT `new Date()` says December of last year. On a screen organised by
 * year AND month that is two wrong defaults at once, for eight hours, on the one morning of the year
 * when someone is most likely to be opening a payroll run.
 */
export const currentTenantMonth = (now?: Date): number =>
  Number(todayInKualaLumpur(now).slice(5, 7));

/**
 * How far either side of "this year" the year <select> reaches. The arrows are NOT clamped to this
 * window — `yearOptions` always includes the selected year, so stepping past the edge extends the list
 * rather than dead-ending. A tenant whose oldest run is 2019 can still reach it; the window only decides
 * what the dropdown offers without being asked.
 */
const YEAR_BACK = 5;
const YEAR_FORWARD = 1;

/** 'YYYY-MM' for one (year, month1). */
export const periodOf = (year: number, month1: number): string =>
  `${year}-${String(month1).padStart(2, '0')}`;

/** The twelve periods of a year, ascending — the dashboard's ONE bounded read window. */
export const periodsForYear = (year: number): string[] => MONTHS.map((m) => periodOf(year, m));

/** The month number (1-12) of a 'YYYY-MM' period, or null if it is not one. */
export function monthOfPeriod(period: string): number | null {
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.exec(period);
  return m ? Number(m[1]) : null;
}

/**
 * Resolve the ?year param. Anything that is not a plausible four-digit year falls back to the CALLER'S
 * "this year" — which the page must derive through the tenant timezone (todayInKualaLumpur), not
 * `new Date().getFullYear()`: between 00:00 and 08:00 MYT on 1 January those two disagree, and on a
 * year-month timeline that means opening on the wrong year for eight hours every New Year.
 */
export function parseYear(raw: string | string[] | undefined, thisYear: number): number {
  const first = Array.isArray(raw) ? raw[0] : raw;
  const n = Number(first);
  return Number.isInteger(n) && n >= 1900 && n <= 2999 ? n : thisYear;
}

/**
 * Resolve the repeated ?m params into a sorted, de-duplicated set of month numbers.
 *
 * An EMPTY result still means "the whole year", not "nothing" — that is what keeps the timeline
 * usable. Out-of-range and non-numeric values are dropped rather than clamped, so a hand-typed ?m=13
 * quietly means "no such month" instead of silently becoming December.
 *
 * e440991b POINT 7 — WHAT AN ABSENT `?m` MEANS CHANGED. It used to mean "the whole year", so opening
 * /payroll showed all twelve months at once; the reporter's complaint is that the screen does not open
 * on the month they are working in. It now means `[defaultMonth]`, and the default is the TENANT's
 * current month (see `currentTenantMonth` — a UTC-derived default opens January on December for the
 * first eight hours of the year).
 *
 * Three states, not two, and they are deliberately distinguishable:
 *   - param ABSENT      ⇒ [defaultMonth]  — "I just opened the screen"
 *   - `?m=all`          ⇒ []              — "I unticked everything; show me the year"
 *   - `?m=5&m=6`        ⇒ [5, 6]
 * Without the middle case, unticking the last month would silently re-select the current one and the
 * whole-year view would be unreachable from the UI. `dashboardHref` emits `?m=all` for an empty set,
 * so every link the screen builds round-trips through here unchanged.
 */
export function parseMonths(
  raw: string | string[] | undefined,
  defaultMonth: number = currentTenantMonth(),
): number[] {
  if (raw == null) return [defaultMonth];
  const list = Array.isArray(raw) ? raw : [raw];
  const out = new Set<number>();
  for (const item of list) {
    for (const part of item.split(',')) {
      const trimmed = part.trim();
      if (trimmed === ALL_MONTHS) return []; // explicit whole-year, wins over anything else in the param
      const n = Number(trimmed);
      if (Number.isInteger(n) && n >= 1 && n <= 12) out.add(n);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * fd8156d4 — did the address name a period? Only `?year` and `?m` count: every link the screen builds
 * (dashboardHref, and through it the Back round trip of d75b0c11) writes both, so a reader who has chosen
 * anything keeps it, and only a bare first entry is defaulted.
 */
export const hasExplicitPeriod = (raw: { year?: string | string[]; m?: string | string[] }): boolean =>
  raw.year != null || raw.m != null;

/**
 * fd8156d4 — the year and months the dashboard shows. With no `?year`/`?m` it opens on `latestPeriod`
 * (the latest payroll period created in the reader's company scope, core/payroll.ts
 * latestPayrollDashboardPeriod), whatever today's date is; with none created, on the tenant's current
 * month as before. Any explicit param keeps today's parsing exactly.
 */
export function resolveDashboardPeriod(
  raw: { year?: string | string[]; m?: string | string[] },
  latestPeriod: string | null | undefined,
  thisYear: number,
  currentMonth: number = currentTenantMonth(),
): { year: number; months: number[] } {
  if (!hasExplicitPeriod(raw) && latestPeriod) {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(latestPeriod);
    if (match) return { year: Number(match[1]), months: [Number(match[2])] };
  }
  return { year: parseYear(raw.year, thisYear), months: parseMonths(raw.m, currentMonth) };
}

/** Repeated-param values as a string[] (a single string becomes a 1-element array). */
export const asArray = (v: string | string[] | undefined): string[] =>
  v == null ? [] : Array.isArray(v) ? v : v ? [v] : [];

/**
 * The periods the GRID should show: the ticked months, or all twelve when none is ticked.
 *
 * Note this is NOT what is fetched. The read always asks for the whole year (periodsForYear) so the
 * timeline can put a run count on every month cell — a month you have not ticked still has to show you
 * whether there is anything in it, or the timeline is just twelve inert buttons.
 */
export const selectedPeriods = (year: number, months: readonly number[]): string[] =>
  (months.length ? [...months] : [...MONTHS]).map((m) => periodOf(year, m));

/** Years the dropdown offers: a window around `thisYear`, always including `selected`. */
export function yearOptions(selected: number, thisYear: number): number[] {
  const lo = Math.min(thisYear - YEAR_BACK, selected);
  const hi = Math.max(thisYear + YEAR_FORWARD, selected);
  return Array.from({ length: hi - lo + 1 }, (_, i) => hi - i);
}

/** One month cell of the timeline. */
export type MonthCell = { month: number; label: string; selected: boolean; runs: number };

/**
 * The twelve timeline cells for a year: label, selection state, and how many runs the year's fetched
 * rows put in that month. `labels` is 12 PRE-TRANSLATED short month names (the server formats them
 * with Intl against the request locale — month names are calendar data, not product copy, so they do
 * not belong in the message catalogs).
 */
export function monthCells(
  labels: readonly string[],
  months: readonly number[],
  rows: readonly { payPeriod: string }[],
): MonthCell[] {
  const counts = new Map<number, number>();
  for (const r of rows) {
    const m = monthOfPeriod(r.payPeriod);
    if (m != null) counts.set(m, (counts.get(m) ?? 0) + 1);
  }
  const picked = new Set(months);
  return MONTHS.map((m) => ({
    month: m,
    label: labels[m - 1] ?? String(m),
    selected: picked.has(m),
    runs: counts.get(m) ?? 0,
  }));
}

/**
 * ── 0b326d5f (r256) — "REPROCESS REQUIRED", A DISPLAY STATE DERIVED FROM THE MARK ────────────────
 *
 * The reporter asked for a fourth payroll status. There is not one, and this build does not add one:
 * `payrollStatusEnum` is exactly ('draft','processed','closed') and db/schema.ts says so at the
 * `needsRecalcAt` column in as many words — "the mark is an ATTRIBUTE of a processed run, so nothing
 * that switches on status has to learn a new value". Every report, export, permission and service
 * predicate that already understands 'processed' therefore keeps working untouched, and a run that owes
 * a recalculation genuinely IS still processed; it is just stale.
 *
 * What was missing was the SIGNAL. The mechanism has been live since 49e7e0a2 — a one-off transaction
 * added, changed or removed on a processed run stamps `needs_recalc_at` with the exact employments, and
 * `closeBatch` refuses while it is set — but the Payroll Process listing still rendered those runs as a
 * plain "Processed", so nothing told the administrator the figures were out of date until Close was
 * refused. Measured on production 2026-09-08: SIX runs were carrying the mark and every one of them
 * read as Processed on this screen.
 *
 * ONE derivation, exported, for the same reason lib/payroll-publication.ts exists: the badge, the
 * affected-employee count and the STATUS FILTER all have to agree about which runs are stale, and three
 * inline `status === 'processed' && needsRecalcAt != null` tests are how they start disagreeing.
 */
export const REPROCESS_REQUIRED = 'reprocess_required';

/** The shape any of this reads — `listBatches` rows carry all three; tests may carry only `status`. */
export type RecalcMarkedRow = {
  status: string;
  needsRecalcAt?: Date | string | null;
  recalcEmploymentIds?: unknown;
  /**
   * a1a80747 r2 — how many employees this processed run still owes processing, each once, as the Payroll Process list
   * reads it (core/payroll-view.ts `payrollRunOutstandingCounts`): the mark narrowed to payslips on the run, plus new or
   * pending employees with no payslip and employees held for income tax review (the rule Close uses). Absent ⇒ the run's
   * own mark is all there is to go on, exactly as before this item.
   */
  outstandingCount?: number | null;
  /**
   * a1a80747 r3 — of those, the employees skipped for income tax on the run (core/payroll-view.ts
   * `payrollRunOutstandingCounts` `held`): they are on the run's Skipped tab, so `outstandingCount` leaves them out and
   * the row names them on a line of their own. They still hold Close shut, so they still make the run Reprocess Required.
   */
  heldCount?: number | null;
};

/**
 * Does this run's own mark say its figures are stale?
 *
 * CLOSED IS NEVER STALE, whatever the flag says, and that is a rule rather than a defensive habit: the
 * reporter asked for exactly this ("it shall not override Closed status automatically"), a closed run is
 * immutable, and `unlockClosedBatch` flips closed → processed WITHOUT clearing `needs_recalc_at` — so a
 * run that was marked, then closed through an older path, would otherwise shout on a screen where there
 * is nothing the administrator can do about it. Keying on `status === 'processed'` (never on
 * `status !== 'draft'`) makes closed silent by construction.
 */
export function needsReprocess(b: RecalcMarkedRow): boolean {
  // a1a80747 r2 — OR anyone still owed processing on it (a new or pending employee with no payslip yet, or one held for
  // income tax review): the run is not finished, and Close already refuses it for exactly those people.
  return b.status === 'processed' && (b.needsRecalcAt != null || (b.outstandingCount ?? 0) > 0 || (b.heldCount ?? 0) > 0);
}

/** What the listing SHOWS for a run: the stored status, or the derived state when the mark is set. */
export function payrollListState(b: RecalcMarkedRow): string {
  return needsReprocess(b) ? REPROCESS_REQUIRED : b.status;
}

/**
 * The employments this run is waiting on — the count the row prints, and exactly the set the selective
 * reprocess arrives pre-ticked with (app/payroll/[batchId]/reprocess reads the same column).
 *
 * Empty for a run that is not stale, so a leftover `recalc_employment_ids` on a cleared or closed run
 * can never put a count on screen. De-duplicated and type-filtered because the column is `jsonb`: what
 * comes back is whatever was written, not a checked `string[]`.
 */
export function reprocessEmploymentIds(b: RecalcMarkedRow): string[] {
  // The MARK's own set: a leftover id list on a run whose mark is cleared names nobody, whatever else it owes.
  if (b.status !== 'processed' || b.needsRecalcAt == null) return [];
  const ids = b.recalcEmploymentIds;
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((x): x is string => typeof x === 'string' && x.length > 0))];
}

/**
 * a1a80747 r2 — THE NUMBER UNDER "Reprocess Required": employees still owed processing on this run, each once. It is the
 * number the run's Reprocess Required tab counts (core/payroll.ts `runOutstandingTx` is the one owner of both). Zero for a
 * run that is not stale, so a closed or draft run can never carry a count. Without a stored answer it is the mark's own
 * set (`reprocessEmploymentIds`), as before.
 */
/**
 * a1a80747 r3 — THE "HELD FOR INCOME TAX REVIEW" LINE under Reprocess Required: employees skipped for income tax on this
 * run, the number its Skipped tab's held group shows. Zero for a run that is not stale (closed and draft never carry it).
 */
export function reprocessHeldCount(b: RecalcMarkedRow): number {
  if (!needsReprocess(b)) return 0;
  return typeof b.heldCount === 'number' && Number.isFinite(b.heldCount) ? Math.max(0, Math.trunc(b.heldCount)) : 0;
}

export function reprocessAffectedCount(b: RecalcMarkedRow): number {
  if (!needsReprocess(b)) return 0;
  if (typeof b.outstandingCount === 'number' && Number.isFinite(b.outstandingCount)) return Math.max(0, Math.trunc(b.outstandingCount));
  return reprocessEmploymentIds(b).length;
}

/**
 * ── fd8156d4 — PAYROLL CYCLE NAMES ON THE DASHBOARD ─────────────────────────────────────────────────
 *
 * The Payroll Cycle column and dropdown show the configured cycle name (payroll_cycle.name, "Monthly")
 * instead of the run type ("Regular"). Filter values carry a prefix so they can never collide with the
 * run-type values older links used:
 *   - `name:<lower-case name>`  a configured cycle, matched by name across companies
 *   - `type:<run type>`         a run with no configured cycle, by the run type it shows today
 *   - `regular`, `bonus`, …     an OLD link's bare run type, which still filters by run type exactly as before
 */
export const cycleNameKey = (name: string): string => `name:${name.trim().toLowerCase()}`;
export const cycleTypeKey = (runType: string): string => `type:${runType}`;

export type DashboardCycleRow = {
  runType: string;
  filterRunType?: string | null;
  payrollCycleName?: string | null;
};

/** The dropdown value a run files under: its configured cycle's name, else its run type. */
export function dashboardCycleKey(r: DashboardCycleRow): string {
  const name = typeof r.payrollCycleName === 'string' ? r.payrollCycleName.trim() : '';
  return name ? cycleNameKey(name) : cycleTypeKey(r.filterRunType ?? r.runType);
}

/**
 * What the Payroll Cycle column says. Imported history keeps "<imported cycle> - By Import"; any other
 * run shows its configured cycle's name, else its run-type word. The run's free-text remarks (the label
 * an off-cycle preset snapshots, e.g. "Advance Salary") still follow, unless they only repeat the name.
 */
export function dashboardCycleLabel(
  r: DashboardCycleRow & {
    historyImportAttemptId?: string | null;
    historyImportCycleName?: string | null;
    remarks?: string | null;
  },
  runTypeLabel: string,
): string {
  const label = payrollCloseCycleLabel(r, runTypeLabel);
  if (r.historyImportAttemptId) return label;
  const remarks = typeof r.remarks === 'string' ? r.remarks.trim() : '';
  return remarks && remarks.toLowerCase() !== label.trim().toLowerCase() ? `${label} — ${remarks}` : label;
}

/**
 * The Payroll Cycle dropdown: the configured names in scope (catalogue order), any other cycle name a
 * run of the year carries (an archived cycle), the run-type fallbacks for runs with no cycle so nothing
 * becomes unfilterable, and finally whatever is selected so an old `?cycle=regular` link still shows.
 */
export function cycleFilterOptions(
  configuredNames: readonly string[],
  rows: readonly DashboardCycleRow[],
  selected: readonly string[],
  runTypeLabels: Readonly<Record<string, string>>,
): { value: string; label: string }[] {
  const out = new Map<string, string>();
  for (const name of configuredNames) {
    const trimmed = name.trim();
    if (trimmed && !out.has(cycleNameKey(trimmed))) out.set(cycleNameKey(trimmed), trimmed);
  }
  const extraNames = new Map<string, string>();
  const types = new Set<string>();
  for (const r of rows) {
    const key = dashboardCycleKey(r);
    if (key.startsWith('name:')) {
      if (!out.has(key) && !extraNames.has(key)) extraNames.set(key, r.payrollCycleName!.trim());
    } else types.add(key.slice('type:'.length));
  }
  for (const [key, label] of [...extraNames].sort((a, b) => a[1].localeCompare(b[1]))) out.set(key, label);
  const typeOrder = Object.keys(runTypeLabels);
  for (const t of [...types].sort((a, b) => typeOrder.indexOf(a) - typeOrder.indexOf(b))) {
    out.set(cycleTypeKey(t), runTypeLabels[t] ?? t);
  }
  for (const v of selected) {
    if (out.has(v)) continue;
    if (v.startsWith('name:')) out.set(v, v.slice('name:'.length));
    else if (v.startsWith('type:')) out.set(v, runTypeLabels[v.slice('type:'.length)] ?? v.slice('type:'.length));
    else out.set(v, runTypeLabels[v] ?? v);
  }
  return [...out].map(([value, label]) => ({ value, label }));
}

/**
 * Apply the non-period filters in JS over the year's already-fetched rows.
 *
 * The PERIOD narrowing happens in SQL (listBatches takes the period set); company / cycle / status are
 * applied here because the read window is at most one year of runs and re-querying on every chip would
 * buy nothing. Every filter is a plain intersection — an empty selection means "no filter", never
 * "nothing", which keeps "All companies" as the default without a magic sentinel value.
 */
export function applyFilters<
  T extends {
    payPeriod: string;
    companyId: string;
    runType: string;
    /** b240c0ff — set by listBatches; imported history filters under its imported cycle's run type. */
    filterRunType?: string | null;
    /** fd8156d4 — the configured cycle's name; the dropdown's `name:` values match it. */
    payrollCycleName?: string | null;
    status: string;
    needsRecalcAt?: Date | string | null;
    /** a1a80747 r2 — the outstanding count, so the status filter and the badge read one derivation. */
    outstandingCount?: number | null;
    /** a1a80747 r3 — and the held count, which also keeps a run Reprocess Required. */
    heldCount?: number | null;
  },
>(
  rows: readonly T[],
  f: { periods: readonly string[]; companyIds: readonly string[]; cycles: readonly string[]; statuses: readonly string[] },
): T[] {
  const periods = new Set(f.periods);
  const companies = new Set(f.companyIds);
  const cycles = new Set(f.cycles);
  const statuses = new Set(f.statuses);
  return rows.filter(
    (r) =>
      periods.has(r.payPeriod) &&
      (companies.size === 0 || companies.has(r.companyId)) &&
      // fd8156d4 — a dropdown value (`name:` / `type:`) matches the run's cycle key; a bare run type from
      // an older link keeps matching the run type exactly as it did before cycle names were shown.
      (cycles.size === 0 || cycles.has(r.filterRunType ?? r.runType) || cycles.has(dashboardCycleKey(r))) &&
      // 0b326d5f — the status filter reaches the DERIVED state as well as the stored one, and the two
      // are OR-ed rather than swapped. That is the decision, stated: "Processed" still means every
      // processed run INCLUDING the stale ones (the plan's promise that nothing which already
      // understands 'processed' changes meaning), and REPROCESS_REQUIRED narrows to just the stale
      // ones. Without this a chip would be on screen that the single-select filter could not reach.
      (statuses.size === 0 || statuses.has(r.status) || statuses.has(payrollListState(r))),
  );
}

/**
 * The summary tiles across the top: one count per REAL run state.
 *
 * The request asked for five tiles — Total, Draft, Processing, Completed and Failed. Three of those
 * states do not exist and cannot be counted, because they do not exist as data: `payroll_status` is
 * exactly ('draft','processed','closed'). Generation is synchronous and transactional, so there is no
 * moment at which a run is "processing" and nothing survives a run that fails. Counting a state that
 * cannot occur would put a permanent, authoritative "Failed: 0" on the screen — a reassurance the
 * system is in no position to give. So the tiles report what is real.
 */
export type StatusSummary = { total: number; draft: number; processed: number; closed: number };

export function summarise(rows: readonly { status: string }[]): StatusSummary {
  return {
    total: rows.length,
    draft: rows.filter((r) => r.status === 'draft').length,
    processed: rows.filter((r) => r.status === 'processed').length,
    closed: rows.filter((r) => r.status === 'closed').length,
  };
}

/** The dashboard's filter state, as it travels between the address bar, the page and the filter bar. */
export type DashboardFilters = {
  year: number;
  months: number[];
  companyIds: string[];
  cycles: string[];
  statuses: string[];
};

/**
 * Build the dashboard's address for a filter state. `page`/`size` are deliberately NOT carried: changing
 * a filter changes which rows exist, so staying on page 4 would land the reader past the end of the new
 * result and show them an empty table they did not ask for.
 */
export function dashboardHref(f: DashboardFilters, basePath = '/payroll'): string {
  const sp = new URLSearchParams();
  sp.set('year', String(f.year));
  // e440991b point 7 — an empty month set is written EXPLICITLY as ?m=all. Omitting it would produce a
  // URL that `parseMonths` reads as "just opened, default to this month", so unticking the last month
  // would bounce the reader back to the current one and the whole-year view would be unreachable.
  if (f.months.length === 0) sp.append('m', ALL_MONTHS);
  else for (const m of f.months) sp.append('m', String(m));
  for (const c of f.companyIds) sp.append('company', c);
  for (const c of f.cycles) sp.append('cycle', c);
  for (const s of f.statuses) sp.append('status', s);
  return `${basePath}?${sp.toString()}`;
}

/** Tick / untick ONE month, returning the next sorted month set. */
export function toggleMonth(months: readonly number[], month: number): number[] {
  const next = new Set(months);
  if (next.has(month)) next.delete(month);
  else next.add(month);
  return [...next].sort((a, b) => a - b);
}

/**
 * 02e2e6f6 — ONE "By Import" ROW PER COMPANY, PERIOD AND PAY CYCLE.
 *
 * Several imports of the same month used to list as several rows (one per import), so one month could read four
 * times. They are combined ON SCREEN only: every import stays its own run behind the row, which is what lets the
 * grouped view revert one of them on its own. Native runs pass through untouched and in place.
 *
 * Grouped from the ONE listBatches read the page already makes (no second read, no per-row call): its imported rows'
 * employee counts and totals come from `payroll_history_effective_batch`, which counts a record only in the run that
 * holds its EFFECTIVE revision. A history record is unique per company, employee, period and cycle, so the runs of one
 * group never count the same employee twice and their counts and net pay simply add up (the effective revision wins
 * when two imports touched the same employee). Net pay is added in whole sen, never as floating ringgit.
 *
 * The first run of a group in list order represents it (its id is the row's key and its View/Revert anchor);
 * `importBatchIds` lists every run combined, in list order.
 */
export type ImportGroupFields = { importCount?: number; importBatchIds?: string[] };
export function groupImportRows<
  T extends {
    id: string;
    companyId: string;
    payPeriod: string;
    payrollCycleId?: string | null;
    historyImportAttemptId?: string | null;
    historyImportCycleName?: string | null;
    employeeCount: number | null;
    totals: unknown;
  },
>(rows: readonly T[]): (T & ImportGroupFields)[] {
  const out: (T & ImportGroupFields)[] = [];
  const groups = new Map<string, { row: T & ImportGroupFields; employees: number; netSen: number; hasNet: boolean }>();
  for (const row of rows) {
    if (!row.historyImportAttemptId) {
      out.push(row);
      continue;
    }
    const key = importGroupKey(row);
    const net = (row.totals as { net?: unknown } | null)?.net;
    const netSen = typeof net === 'number' && Number.isFinite(net) ? Math.round(net * 100) : 0;
    const group = groups.get(key);
    if (!group) {
      const first: T & ImportGroupFields = { ...row, importCount: 1, importBatchIds: [row.id] };
      groups.set(key, { row: first, employees: row.employeeCount ?? 0, netSen, hasNet: typeof net === 'number' });
      out.push(first);
      continue;
    }
    group.employees += row.employeeCount ?? 0;
    group.netSen += netSen;
    group.hasNet ||= typeof net === 'number';
    group.row.importCount = (group.row.importCount ?? 1) + 1;
    group.row.importBatchIds!.push(row.id);
  }
  for (const group of groups.values()) {
    if ((group.row.importCount ?? 1) < 2) continue;
    group.row.employeeCount = group.employees;
    // Only the net pay the row prints: the first run's other totals would describe one import, not the group.
    group.row.totals = group.hasNet ? { net: group.netSen / 100 } : null;
  }
  return out;
}

/** 02e2e6f6 — the identity of a combined "By Import" row: company, period, the configured cycle, and the cycle name the
 * history was imported under (case and spacing ignored), so two differently named cycles never merge. */
export function importGroupKey(row: {
  companyId: string;
  payPeriod: string;
  payrollCycleId?: string | null;
  historyImportCycleName?: string | null;
}): string {
  return payrollImportGroupKey(row);
}

/**
 * 2c3ed4c6 — ONE ROW PER COMPANY, PAYROLL MONTH AND PAYROLL CYCLE, whatever the source (ADR 2026-12-17 payroll month).
 *
 * The AIHR run of a month and the Payroll History imports it treats as already paid are one row: an import counts against
 * the run that would otherwise pay its employees — the month's REGULAR run for an import of a regular cycle (the regular
 * run pays every regular cycle of the company, core/payroll.ts collectableCycleIds), or the run of the same cycle for any
 * other cycle. That is the same rule the run uses to skip those employees (payrollImportedHistoryCoversPeriod), so the row
 * and the run never disagree about who is whose. Imports with no such AIHR run in the page combine among themselves
 * exactly as groupImportRows does (company, period, cycle and imported cycle name).
 *
 * In memory over the ONE listBatches read the page already makes. Counts and net pay come from
 * `payroll_history_effective_batch`, which counts a result only in the run holding it as EFFECTIVE (an import over an
 * AIHR payslip moves the employee to the import), so adding the runs of one row counts every employee once. Net pay is
 * added in whole sen. The AIHR run represents the row (its id, status and actions); an import-only row is represented by
 * its first import in list order. Storage keeps every run separate.
 */
export type PayrollMonthRowFields = ImportGroupFields & {
  /** Where the row's employees came from. */
  monthSource: 'native' | 'import' | 'both';
  /** Employees on the AIHR run (effective results) — 0 for an import-only row. */
  nativeEmployeeCount: number;
  /** Employees whose month came from an import — 0 when there is none. */
  importEmployeeCount: number;
};
type MonthRowInput = {
  id: string;
  companyId: string;
  payPeriod: string;
  runType: string;
  filterRunType?: string | null;
  payrollCycleId?: string | null;
  historyImportAttemptId?: string | null;
  historyImportCycleName?: string | null;
  employeeCount: number | null;
  totals: unknown;
};
const netSenOf = (totals: unknown): number | null => {
  const net = (totals as { net?: unknown } | null)?.net;
  return typeof net === 'number' && Number.isFinite(net) ? Math.round(net * 100) : null;
};
const nativeMonthKey = payrollMonthKey;
export function groupPayrollMonthRows<T extends MonthRowInput>(rows: readonly T[]): (T & PayrollMonthRowFields)[] {
  type Acc = { row: T & PayrollMonthRowFields; netSen: number; hasNet: boolean; merged: boolean };
  const natives = new Map<string, Acc>();
  const accOf = new Map<string, Acc>();
  // First pass: every AIHR run, in place, indexed by the month key its covered imports look up (first in list order).
  for (const row of rows) {
    if (row.historyImportAttemptId) continue;
    const sen = netSenOf(row.totals);
    const acc: Acc = {
      row: { ...row, importCount: 0, importBatchIds: [], monthSource: 'native', nativeEmployeeCount: row.employeeCount ?? 0, importEmployeeCount: 0 },
      netSen: sen ?? 0,
      hasNet: sen !== null,
      merged: false,
    };
    accOf.set(row.id, acc);
    const key = nativeMonthKey(row);
    if (key && !natives.has(key)) natives.set(key, acc);
  }
  const out: (T & PayrollMonthRowFields)[] = [];
  const importOnly = new Map<string, Acc>();
  for (const row of rows) {
    if (!row.historyImportAttemptId) {
      out.push(accOf.get(row.id)!.row);
      continue;
    }
    const sen = netSenOf(row.totals);
    const employees = row.employeeCount ?? 0;
    const key = nativeMonthKey({ ...row, runType: row.filterRunType ?? row.runType });
    const target = (key ? natives.get(key) : undefined) ?? importOnly.get(importGroupKey(row));
    if (!target) {
      const acc: Acc = {
        row: { ...row, importCount: 1, importBatchIds: [row.id], monthSource: 'import', nativeEmployeeCount: 0, importEmployeeCount: employees },
        netSen: sen ?? 0,
        hasNet: sen !== null,
        merged: false,
      };
      importOnly.set(importGroupKey(row), acc);
      out.push(acc.row);
      continue;
    }
    target.row.importCount = (target.row.importCount ?? 0) + 1;
    target.row.importBatchIds!.push(row.id);
    target.row.importEmployeeCount += employees;
    if (target.row.monthSource === 'native') target.row.monthSource = 'both';
    target.netSen += sen ?? 0;
    target.hasNet ||= sen !== null;
    target.merged = true;
  }
  // A row that took in more than its own run prints the added figures (only the net pay the row shows: the first run's
  // other totals would describe one run, not the row).
  for (const acc of [...accOf.values(), ...importOnly.values()]) {
    if (!acc.merged) continue;
    acc.row.employeeCount = acc.row.nativeEmployeeCount + acc.row.importEmployeeCount;
    acc.row.totals = acc.hasNet ? { net: acc.netSen / 100 } : null;
  }
  return out;
}
/** 2c3ed4c6 — the first imported run of a row (the anchor its Revert and the month view's import list start from). */
export function monthRowImportAnchor(row: { id: string; historyImportAttemptId?: string | null; importBatchIds?: string[] }): string | null {
  return row.historyImportAttemptId ? row.id : (row.importBatchIds?.[0] ?? null);
}
