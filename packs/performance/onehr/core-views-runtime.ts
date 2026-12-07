/**
 * Performance Core slice D — the runtime seam between the pages / download routes and slice C's read service.
 *
 * What is wired today and what is not (re-scope §1; slice F wires the rest at the merge with the HR master):
 *  - The viewer's employment comes from ai-hr's own `myEmploymentsTx` (the signed-in person's first employment).
 *  - The viewer's Core roles are `employee` only. Seats (HOD, BU CEO, calibrator, BG CEO, Group Chief), "manages
 *    someone" and admin grants come from slice F through `coreRolesOf`; until then My team, Leader and the admin list
 *    are refused by the service itself, never faked here.
 *  - `peopleInReach` is NOT YET WIRED: `notYetWiredPeopleInReach` returns an empty population, never invented people.
 *    Slice F replaces it with the HR-master resolver (OneHR `leader_role_of` app.py:43466 at cc994df2).
 * Pages and routes take a `CoreViewsRuntime` so tests inject a synthetic store and viewer; nothing here decides access:
 * every gate is slice A's table, applied inside slice C's functions.
 */
import { myEmploymentsTx } from '@/core/read';
import type { SessionContext, Tx } from '@/db/client';
import type { CorePerson, CoreReadOptions, CoreReadStore, CoreViewer } from './core-read-service';
import { createDrizzleCoreStore } from './core-read-store';
import type { CoreRole, CoreScope } from './core-permissions';

/** The 2027 KPI record and the 2026 Year-End history the launch views read (re-scope §1 items 1-3). */
export const CORE_VIEW_OPTIONS: CoreReadOptions = { year: 2027, historyLabel: '2026 Year-End' };

/** NOT YET WIRED (slice F): the people a viewer reaches. An empty population, never fake people. */
export const notYetWiredPeopleInReach: (viewerEmploymentId: string, reach: CoreScope) => Promise<CorePerson[]> = async () => [];

/** Roles until slice F supplies seats, lines and admin grants: every signed-in person is an employee. */
export const NOT_YET_WIRED_ROLES: readonly CoreRole[] = ['employee'];

export interface CoreViewsRuntime { store: CoreReadStore; viewer: CoreViewer | null; options: CoreReadOptions }

/** The live runtime inside a tenant transaction. `viewer` is null when the session has no employment. */
export async function coreViewsRuntime(tx: Tx, s: SessionContext): Promise<CoreViewsRuntime> {
  const rows = await myEmploymentsTx(tx, s);
  const employmentId = rows[0]?.employmentId ?? null;
  return {
    store: createDrizzleCoreStore(tx, notYetWiredPeopleInReach),
    viewer: employmentId ? { employmentId, roles: NOT_YET_WIRED_ROLES } : null,
    options: CORE_VIEW_OPTIONS,
  };
}

/** Shown when the signed-in person has no employment to read (no record exists to open). */
export const NO_EMPLOYMENT = 'There is no employment record to show.';

/** The service's own refusal words (core-read-service.ts), the only errors shown to the person. */
export const CORE_REFUSALS: ReadonlySet<string> = new Set([
  'You cannot open My KPIs.', 'You cannot download My KPIs.',
  'My team is for line managers.', 'Team KPIs are for line managers.',
  'The Leader view is for HODs, BU CEOs, calibrators, BG CEOs and Group Chiefs.',
  'The KPI list is for Group People admins.', 'The KPI list download is for Group People admins.',
]);

/** The refusal message when `e` is one of the service's refusals; null for any other error (which is rethrown). */
export function refusalOf(e: unknown): string | null {
  return e instanceof Error && CORE_REFUSALS.has(e.message) ? e.message : null;
}

/** Run one service read; a refusal comes back as `{ refused }`, every other error propagates. */
export async function readOrRefusal<T>(rt: CoreViewsRuntime, read: (rt: CoreViewsRuntime & { viewer: CoreViewer }) => Promise<T>): Promise<{ value: T } | { refused: string }> {
  if (!rt.viewer) return { refused: NO_EMPLOYMENT };
  try {
    return { value: await read({ ...rt, viewer: rt.viewer }) };
  } catch (e) {
    const refused = refusalOf(e);
    if (refused) return { refused };
    throw e;
  }
}
