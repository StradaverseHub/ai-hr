/**
 * Performance Core slice D — the runtime seam between the pages / download routes and slice C's read service.
 *
 * What is wired:
 *  - The viewer's employment comes from ai-hr's own `myEmploymentsTx` (the signed-in person's first employment).
 *  - The viewer's Core roles and `peopleInReach` come from `intakeForSession` (core-intake-store.ts): line manager
 *    from the administrative reporting line, HOD / BU CEO / BG CEO / calibrator / Group Chief from the seat tables,
 *    admin grants from the session (super = tenant, BG admin = business group, BU admin = unit, all view only).
 *    The resolver mirrors OneHR `leader_role_of` (app.py:43466 at cc994df2); see core-intake.ts for each rule.
 * Pages and routes take a `CoreViewsRuntime` so tests inject a synthetic store and viewer; nothing here decides access:
 * every gate is slice A's table, applied inside slice C's functions.
 */
import { myEmploymentsTx } from '@/core/read';
import type { SessionContext, Tx } from '@/db/client';
import type { AdminListStore, CoreReadOptions, CoreReadStore, CoreViewer } from './core-read-service';
import { createDrizzleCoreStore } from './core-read-store';
import { intakeForSession } from './core-intake-store';
import { adminListForSession } from './core-kpi-list-store';

/** The 2027 KPI record and the 2026 Year-End history the launch views read. */
export const CORE_VIEW_OPTIONS: CoreReadOptions = { year: 2027, historyLabel: '2026 Year-End' };

export interface CoreViewsRuntime { store: CoreReadStore; viewer: CoreViewer | null; options: CoreReadOptions }

/** The live runtime inside a tenant transaction. `viewer` is null when the session has no employment. */
export async function coreViewsRuntime(tx: Tx, s: SessionContext): Promise<CoreViewsRuntime> {
  const rows = await myEmploymentsTx(tx, s);
  const employmentId = rows[0]?.employmentId ?? null;
  const intake = await intakeForSession(tx, s);
  return {
    store: createDrizzleCoreStore(tx, intake.peopleInReach),
    viewer: employmentId ? { employmentId, roles: intake.rolesOf(employmentId) } : null,
    options: CORE_VIEW_OPTIONS,
  };
}

export interface CoreListRuntime { store: AdminListStore; viewer: CoreViewer | null; options: CoreReadOptions }

/**
 * The KPI list page's runtime: the viewer's admin grants and the companies they cover, never the whole HR master. The
 * viewer's roles are `employee` and their admin roles only; no leader role is worked out, because no leader reads this page.
 */
export async function coreListRuntime(tx: Tx, s: SessionContext): Promise<CoreListRuntime> {
  const rows = await myEmploymentsTx(tx, s);
  const employmentId = rows[0]?.employmentId ?? null;
  const { kpiRecords, history } = createDrizzleCoreStore(tx);
  const list = employmentId ? await adminListForSession(tx, s, employmentId) : null;
  return {
    store: { kpiRecords, history, adminPeoplePage: list?.adminPeoplePage ?? (() => { throw Error('The KPI list needs a viewer.'); }) },
    viewer: employmentId && list ? { employmentId, roles: list.roles } : null,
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
export async function readOrRefusal<R extends { viewer: CoreViewer | null }, T>(rt: R, read: (rt: R & { viewer: CoreViewer }) => Promise<T>): Promise<{ value: T } | { refused: string }> {
  if (!rt.viewer) return { refused: NO_EMPLOYMENT };
  try {
    return { value: await read({ ...rt, viewer: rt.viewer }) };
  } catch (e) {
    const refused = refusalOf(e);
    if (refused) return { refused };
    throw e;
  }
}
