/**
 * Where a payroll draft-adjustment action sends the operator back to (7076f8af).
 *
 * The seven consolidation bridges (prefill overtime / claims / loans / shift differential / fixed zakat /
 * TP1, transfer allowances) and the per-employee input row all hard-redirected to `/payroll/<batchId>`.
 * That was correct while the only screen rendering them WAS the run screen. 7076f8af relocates that panel
 * to the Payroll Process wizard's Review step and to a screen under Transactions, and a button that yanks
 * you onto the very screen the change removes from the path is a worse bug than the one it replaces. So
 * each of those forms now posts the screen it was pressed on, and the action returns there.
 *
 * A posted destination is UNTRUSTED — it arrives in a FormData that anything can craft — so it is
 * whitelisted, not sanitised: only a path this product actually renders the panel on is accepted, and
 * anything else falls back to the run screen (today's behaviour). That rules out the open-redirect class
 * entirely; there is no scheme, host or protocol-relative form that can survive an exact-match against a
 * fixed list.
 *
 * DEPENDENCY-FREE on purpose (no next/*, no db): the actions module is `'use server'`, where every export
 * must be an async server action, so this rule cannot live there and still be unit-testable.
 */

/** The screens that render the draft-adjustment panel and may therefore ask to be returned to. */
export const ADJUSTMENT_RETURN_PATHS = ['/payroll/process', '/payroll/transactions/adjustments'] as const;

/**
 * Resolve the destination a draft-adjustment action redirects to.
 *
 * @param raw       whatever was posted as `returnTo` (may be absent, empty, or hostile)
 * @param batchId   the run being adjusted — its screen is the fallback and today's behaviour
 *
 * Accepts a bare whitelisted path, or a whitelisted path carrying a query string (the wizard resume link
 * is `/payroll/process?resume=<id>`, and the Transactions screen carries `?batchId=<id>`). The query is
 * preserved verbatim BUT only after the path before `?` matched exactly — a value like
 * `https://evil.example/payroll/process` has no whitelisted path segment and is rejected, and so is
 * `//evil.example` (protocol-relative), because neither equals a listed path.
 *
 * The returned value never carries a `toast=`/`error=` of its own: the caller appends one, and a posted
 * query that already contains those keys would double them. They are stripped here rather than in each of
 * the eight call sites.
 */
export function adjustmentReturnTo(raw: unknown, batchId: string): string {
  const fallback = `/payroll/${batchId}`;
  if (typeof raw !== 'string' || raw === '') return fallback;
  const [path, query = ''] = raw.split('?', 2);
  if (!(ADJUSTMENT_RETURN_PATHS as readonly string[]).includes(path)) return fallback;
  const kept = query
    .split('&')
    .filter((p) => p && !/^(toast|error)=/.test(p))
    .join('&');
  return kept ? `${path}?${kept}` : path;
}

/**
 * 9066bd6c — WHERE "BACK" GOES FROM A SCREEN BELOW PAYROLL PROCESS, filters and all.
 *
 * The Payroll Process list is driven entirely by the address bar (`app/payroll/dashboard-logic.ts` —
 * every control writes `?year=&m=&company=&cycle=&status=`). What loses the operator's selection is not
 * the filter bar: it is the row link and the fixed `back={{ href: '/payroll' }}` on the screens below
 * it, which throw the query away. The list therefore hands each row's links its own current query as
 * `?from=…`, and those screens send Back to the value they were given.
 *
 * WHITELISTED BY SHAPE, NOT SANITISED. A href taken straight out of `searchParams` is the open-redirect
 * shape, so the value is accepted only when it is a RELATIVE path under `/payroll`:
 *   • it must start with `/payroll`, and the next character must be end-of-string, `/` or `?` — so
 *     `/payrollevil.example` is refused as well as `/admin`;
 *   • a protocol-relative `//evil.example/payroll` fails the first rule (it does not start with
 *     `/payroll`), and so does any absolute `https://…` form, because neither begins with `/payroll`.
 * Anything else falls back to `/payroll`, which is exactly today's behaviour.
 *
 * `toast=` / `error=` are stripped for the same reason `adjustmentReturnTo` strips them: the caller
 * appends its own, and a round-tripped one would double.
 */
export function payrollListReturnTo(raw: unknown): string {
  const fallback = '/payroll';
  if (typeof raw !== 'string' || raw === '') return fallback;
  if (!raw.startsWith('/payroll')) return fallback;
  const next = raw.charAt('/payroll'.length);
  if (next !== '' && next !== '/' && next !== '?') return fallback;
  const [path, query = ''] = raw.split('?', 2);
  const kept = query
    .split('&')
    .filter((p) => p && !/^(toast|error)=/.test(p))
    .join('&');
  return kept ? `${path}?${kept}` : path;
}

/**
 * 65e2d5de — WHERE A SUCCESSFUL RESET LANDS: the list as the operator left it, MINUS the one filter that
 * would hide the run they just reset.
 *
 * `payrollListReturnTo` alone is not enough here, and the gap is specific to reset. The Payroll Process
 * list filters on status (`?status=…`, intersected in `applyFilters`), and Reset is offered on PROCESSED
 * runs ONLY — so "Status: Processed" is the natural filter to be standing in when you press it. Reset then
 * makes the run DRAFT. Handing the query back verbatim drops the operator on a filtered list that the row
 * they just acted on has fallen straight out of: a success toast over a table with no sign of the run,
 * which reads as "did that delete it?". Every other filter they set — year, months, company, cycle — still
 * matches the run and is kept untouched.
 *
 * CLEARED, NOT WIDENED, AND THE CONTROL IS WHY. The obvious alternative is to append `status=draft` and
 * keep `status=processed`, which sounds like it honours "your filters are still set" more faithfully. It
 * does not: the Status control (app/payroll/dashboard-filters.tsx) is a SINGLE `<select>` bound to
 * `filters.statuses[0]`, so a two-value query paints "Processed" in the dropdown above a table that is
 * also listing Draft rows — the filter bar would be making a false statement about the list under it, and
 * the next filter the operator touched would carry the invisible second value along. Replacing the value
 * with `draft` has the opposite problem: it is a filter they never chose, and it hides every processed run
 * they were looking at. Clearing is the only one of the three where the control and the list agree — the
 * dropdown reads "All statuses", which is exactly what is being shown.
 *
 * An EMPTY status filter already shows every status and is left exactly as it is, and so is a `status=draft`
 * that already admits the reset run. So is a destination that is not the list itself (`payrollListReturnTo`
 * also accepts `/payroll/…` sub-paths, where `status=` means nothing).
 */
export function payrollListAfterReset(raw: unknown): string {
  return payrollListShowingStatus(raw, 'draft');
}

/**
 * cdb1c6ca — the same rule for a successful CLOSE from the list's Close Batch screen. Close is offered on
 * PROCESSED rows only, so "Status: Processed" (or "Reprocess Required") is the filter the operator is most
 * likely standing in, and the run is about to read Closed. The plan promises "the row shows Closed", so a
 * status filter that would hide the closed run is cleared — for exactly the reasons set out above — and
 * every other filter is kept.
 */
export function payrollListAfterClose(raw: unknown): string {
  return payrollListShowingStatus(raw, 'closed');
}

/**
 * 02e2e6f6 — the same rule for a successful UNLOCK from the list's Unlock screen. Unlock is offered on CLOSED rows,
 * so "Status: Closed" is the filter the operator is most likely standing in, and the run is about to read Processed,
 * or Reprocess Required when the closed-run change log marked anyone on it. A status filter that would hide the
 * run as it now reads is cleared; every other filter is kept.
 */
export function payrollListAfterUnlock(raw: unknown, nowReads: 'processed' | 'reprocess_required'): string {
  return payrollListShowingStatus(raw, nowReads);
}

/** The list as left, minus a status filter that would hide a run now in `status`. */
function payrollListShowingStatus(raw: unknown, status: 'draft' | 'closed' | 'processed' | 'reprocess_required'): string {
  const dest = payrollListReturnTo(raw);
  const [path, query = ''] = dest.split('?', 2);
  if (path !== '/payroll') return dest;
  const params = query.split('&').filter(Boolean);
  // Defensive on the plural: the control emits at most one today, but `applyFilters` intersects a set.
  if (!params.some((p) => p.startsWith('status=') && p !== `status=${status}`)) return dest;
  const kept = params.filter((p) => !p.startsWith('status='));
  return kept.length > 0 ? `${path}?${kept.join('&')}` : path;
}

/** Append a `toast=`/`error=`/`job=` to a destination that may or may not already carry a query string. */
export function withQueryParam(destination: string, key: 'toast' | 'error' | 'job', value: string): string {
  return `${destination}${destination.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}`;
}

/**
 * r253 — CARRY THE OPERATOR'S FILTER SELECTION ONTO A DESTINATION A SERVER ACTION IS REDIRECTING TO.
 *
 * 9066bd6c and d75b0c11 both audited BACK LINKS and neither looked at ACTION REDIRECTS, which is where
 * the reporter's complaint actually lived. Every link out of the Payroll Process list carries `?from=`,
 * but the moment the operator pressed a BUTTON — Close payroll, Generate, Unlock, Reprocess, or any of
 * the anomaly actions — the action redirected to a HARDCODED `/payroll/<batchId>?toast=…`, the
 * destination re-rendered with no `from` at all, and its Back collapsed to the current period. Reported
 * as "click Back and it returns to September"; answered, wrongly, with "already works".
 *
 * The value arrives in a FormData, so it is UNTRUSTED and is whitelisted by shape through
 * `payrollListReturnTo` — never echoed. A refused or absent value resolves to `/payroll`, and is then
 * OMITTED rather than written out as a redundant default, so an unfiltered journey keeps exactly the
 * address it has today.
 *
 * ENCODED ON THE WAY OUT. The carried value is itself a query string, so appending it raw would make its
 * own `&m=1` a parameter of the OUTER url and Back would render `/payroll?year=2026` with the month
 * silently gone — the trap d75b0c11's case B exists to pin, one layer further along the journey.
 */
export function withPayrollFrom(destination: string, raw: unknown): string {
  const from = payrollListReturnTo(raw);
  if (from === '/payroll') return destination;
  return `${destination}${destination.includes('?') ? '&' : '?'}from=${encodeURIComponent(from)}`;
}

/**
 * 639bf4a5 rev 2 (r338) — WHERE A WORK-LOCATION SCREEN SENDS THE OPERATOR BACK TO.
 *
 * ⚠️ THIS MODULE HELD NOTHING GENERIC BEFORE THIS ROUND. Everything above is payroll: three whitelists
 * and two appenders, each pinned to `/payroll` or to `ADJUSTMENT_RETURN_PATHS`. The r338 brief asked the
 * Locations screens to "reuse the existing lib/return-to.ts helper rather than hardcoding a path"; there
 * was no helper to reuse, so the MODULE is reused and one is added here in its idiom rather than a
 * fourth private copy of the shape-whitelist being written inside app/admin/. Reported as a correction.
 *
 * WHY A WHITELIST AT ALL. The Locations listing is a company table, and Add / View / Edit each open a
 * screen of their own. Every one of those screens has to know where "back" is, and the value reaches
 * them through the ADDRESS BAR (`?from=`) and, for a Save, through a FormData — both untrusted, both the
 * open-redirect shape if echoed. So it is whitelisted BY SHAPE, exactly as `payrollListReturnTo` is:
 *   • it must start with `/admin/work-locations`, and the next character must be end-of-string, `/` or
 *     `?` — so `/admin/work-locationsevil.example` is refused as well as `/admin/users`;
 *   • `//evil.example/admin/work-locations` fails the first rule, and so does any `https://…` form.
 * Anything else falls back to the listing itself, which is where every way out leads anyway.
 *
 * THE QUERY IS KEPT (the r265 idiom the clocking stubs already preserve): the listing carries `?saved=`,
 * `?focus=` and `?error=`, and a Cancel that dropped them would land the operator on a listing that has
 * forgotten which row they were standing on. `toast=`/`error=` are stripped for the reason the two
 * helpers above strip them — the caller appends its own and a round-tripped one would double.
 */
export const WORK_LOCATIONS_LIST = '/admin/work-locations';

export function workLocationsReturnTo(raw: unknown): string {
  const fallback = WORK_LOCATIONS_LIST;
  if (typeof raw !== 'string' || raw === '') return fallback;
  if (!raw.startsWith(WORK_LOCATIONS_LIST)) return fallback;
  const next = raw.charAt(WORK_LOCATIONS_LIST.length);
  if (next !== '' && next !== '/' && next !== '?') return fallback;
  const [path, query = ''] = raw.split('?', 2);
  const kept = query
    .split('&')
    .filter((p) => p && !/^(toast|error)=/.test(p))
    .join('&');
  return kept ? `${path}?${kept}` : path;
}

/**
 * Carry the operator's place onto a link OUT of the listing (`?from=…`), the `withPayrollFrom` idiom.
 * ENCODED, because the carried value is itself a query string — appending it raw would make its own
 * `&focus=…` a parameter of the outer url. An unfiltered listing carries nothing, so the plain address
 * keeps exactly the spelling it has today.
 */
export function withWorkLocationsFrom(destination: string, raw: unknown): string {
  const from = workLocationsReturnTo(raw);
  if (from === WORK_LOCATIONS_LIST) return destination;
  return `${destination}${destination.includes('?') ? '&' : '?'}from=${encodeURIComponent(from)}`;
}
