'use server';

/**
 * 16282297 — the server actions of an entitlement table's selection. Its drawer reads the employees with the check of what saving
 * would do, and the tables to copy from (4a310717), and saves them in the leave type's one Save since 45febbb2
 * (app/admin/actions.ts `saveLeaveTypeTabAction`). The save on its own and the list of a table's employees are kept here.
 *
 * Every one asks `requireAdmin()` — the leave configuration administrator, as every other entitlement table action —
 * and reaches the services through packs/leave/service. Each is measured with `observeStatements` on the 5,000
 * employment scale fixture (test/entitlement-selection-read-budget-16282297.test.ts, registered in
 * test/read-cost-ratchets/read-budget-registry.json).
 *
 * The save answers with a value, so nothing here revalidates a path.
 */
import { requireAdmin } from '@/lib/authz';
import { todayInKualaLumpur } from '@/lib/hr-date';
import {
  cleanSelectionCriteria,
  listEntitlementSelectionSources,
  listEntitlementTableEmployees,
  saveEntitlementTableSelection,
  searchEntitlementSelection,
  type EntitlementSelectionPage,
  type PutBack,
  type SelectionCursor,
  type SelectionSource,
  type TableEmployee,
} from '@/packs/leave/service';
import { recalculateLeaveType, selectionFailure as failure, type SelectionFailure as Failure } from './selection-answer';

/** One page of the panel for the choice as it stands (nothing is stored), and on the first page what saving it would do. `newTable`:
 *  the table is being created (1472380d). */
export async function searchEntitlementSelectionAction(input: {
  templateLineageId?: string;
  newTable?: { leaveTypeId: string; name: string; validFrom: string };
  selection: unknown;
  filter?: unknown;
  view?: unknown;
  after?: SelectionCursor | null;
  size?: number;
  /** 45febbb2: what saving would do, and nobody's name. */
  figuresOnly?: boolean;
}): Promise<{ ok: true; value: EntitlementSelectionPage } | Failure> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await searchEntitlementSelection(s, {
        ...(input?.newTable
          ? { newTable: { leaveTypeId: String(input.newTable.leaveTypeId), name: String(input.newTable.name), validFrom: String(input.newTable.validFrom) } }
          : { templateLineageId: String(input?.templateLineageId ?? '') }),
        selection: input?.selection,
        filter: input?.filter,
        view: input?.view,
        after: input?.after ?? null,
        size: input?.size,
        figuresOnly: input?.figuresOnly === true,
      }),
    };
  } catch (e) {
    return failure(e);
  }
}

/** "Copy from another table": the tables of every leave type whose selection can be copied into the panel. */
export async function listEntitlementSelectionSourcesAction(input: {
  templateLineageId: string;
  leaveTypeId?: string;
}): Promise<{ ok: true; value: SelectionSource[] } | Failure> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await listEntitlementSelectionSources(s, {
        templateLineageId: String(input?.templateLineageId ?? ''),
        leaveTypeId: input?.leaveTypeId === undefined ? undefined : String(input.leaveTypeId),
      }),
    };
  } catch (e) {
    return failure(e);
  }
}

/** What a save did. `employees`: how many are in the table with it (null for a group on the default table, which the save does not
 *  count); `startsOn`: the day it takes effect, when that is after today; `recalculating`: the leave type's balances are being
 *  worked out again. */
export type SavedSelection = { memberCount: number | null; retiredRules: number; employees: number | null; startsOn: string | null; recalculating: boolean };

/**
 * Saves one table's selection. Refused, with nothing written, when the result would put an employee in two tables of the leave
 * type (the conflicts come back for the panel to list), when nobody is chosen, or when the leave type's tables are no longer
 * the ones the panel showed (`basis`, from its last check; a call without one is refused the same way). `putBack`: the employees
 * HR took out of the group who come back into it (1472380d); `takeOut`: the ones it takes out now (45febbb2).
 * After the commit, the leave type's balances are recalculated.
 */
export async function saveEntitlementSelectionAction(input: {
  templateLineageId: string;
  mode: 'criteria' | 'named';
  criteria?: unknown;
  everyone?: boolean;
  putBack?: PutBack;
  takeOut?: string[];
  ops?: unknown;
  basis: string;
}): Promise<{ ok: true; value: SavedSelection } | Failure> {
  const s = await requireAdmin();
  let saved;
  try {
    saved = await saveEntitlementTableSelection(s, {
      templateLineageId: String(input?.templateLineageId ?? ''),
      selection:
        input?.mode === 'named'
          ? { mode: 'named', ops: Array.isArray(input?.ops) ? (input.ops as never) : [] }
          : { mode: 'criteria', criteria: cleanSelectionCriteria(input?.criteria), everyone: input?.everyone === true, putBack: input?.putBack, takeOut: input?.takeOut },
      basis: typeof input?.basis === 'string' ? input.basis : '',
    });
  } catch (e) {
    return failure(e);
  }
  const today = todayInKualaLumpur();
  const recalculating = await recalculateLeaveType(s, { leaveTypeId: saved.leaveTypeId, trigger: 'entitlement_selection_saved', today });
  return {
    ok: true,
    value: {
      memberCount: saved.memberCount,
      retiredRules: saved.retiredRules,
      employees: saved.employees,
      startsOn: saved.validFrom > today ? saved.validFrom : null,
      recalculating,
    },
  };
}

/** View list: the employees a table's selection holds today, one keyset page at a time. */
export async function listEntitlementTableEmployeesAction(input: {
  templateLineageId: string;
  after?: SelectionCursor | null;
}): Promise<{ ok: true; value: { rows: TableEmployee[]; more: boolean } } | Failure> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await listEntitlementTableEmployees(s, {
        templateLineageId: String(input?.templateLineageId ?? ''),
        after: input?.after ?? null,
      }),
    };
  } catch (e) {
    return failure(e);
  }
}
