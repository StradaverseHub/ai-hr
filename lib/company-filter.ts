/**
 * PAGE-LEVEL company selection, resolved from a URL query parameter (20e759a0).
 *
 * WHY THIS IS NOT THE COMPANY SCOPE COOKIE, and this is the whole reason the helper exists rather than
 * the page just reading `company_scope`. `lib/scope.ts getScopeIds` is GLOBAL — one cookie shared by
 * Roster, Payroll, Personnel and every other screen. A configuration page that narrowed itself by
 * writing that cookie would silently re-scope the entire product for the admin, which is the opposite
 * of "let me configure one company without leaving this screen".
 *
 * So the global scope stays the OUTER bound (the caller still filters companies by `scopeIds`) and this
 * picks ONE from inside it, carried in the address so a link opens on the same company.
 *
 * THE FALLBACK IS LOAD-BEARING. `absent or unrecognised ⇒ the first visible company` is not defensive
 * padding: a bookmark kept after a company is archived, a scope cookie narrowed since the link was
 * copied, or simply the first visit with no parameter at all must all render a usable page. Returning
 * "nothing selected" would render an empty configuration screen that looks broken.
 *
 * Pure and dependency-free on purpose — it is unit-tested directly (test/replacement-leave-controls.test.ts)
 * rather than pinned by scanning the page source for a string.
 */

/**
 * Resolve `?company=` against the companies the caller may actually see.
 *
 * @param raw        the query parameter, exactly as it arrived (may be undefined / junk / stale).
 * @param visibleIds the in-scope company ids, in the order they are rendered.
 * @returns one id from `visibleIds`, or `null` when there is nothing to show at all. An older link's `?company=all` (the
 *   stacked view of every company, gone with cc6006e7) opens the first company like any other unknown value.
 */
export function resolveCompanyFilter(
  raw: string | undefined,
  visibleIds: readonly string[],
): string | null {
  if (raw && visibleIds.includes(raw)) return raw;
  return visibleIds[0] ?? null;
}

/** Every company of the list: how the address says it, because one id for each of them can be longer than a request may be. */
const EVERY = 'all';

/**
 * The same for a page that opens SEVERAL companies together (29246f3d stage 2): `?company=` may be repeated, or say `all`. What
 * is not visible is left out, and nothing left opens the first, by the rule above. In the order they are listed.
 */
export function resolveCompaniesFilter(raw: string | string[] | undefined, visibleIds: readonly string[]): string[] {
  const asked = new Set([raw].flat());
  const chosen = visibleIds.filter((id) => asked.has(EVERY) || asked.has(id));
  return chosen.length ? chosen : visibleIds.slice(0, 1);
}

/** The query that opens `ids`, out of a list of `listed` companies. */
export const companiesQuery = (ids: readonly string[], listed: number): string =>
  (ids.length > 1 && ids.length === listed ? [EVERY] : ids).map((id) => `company=${encodeURIComponent(id)}`).join('&');
