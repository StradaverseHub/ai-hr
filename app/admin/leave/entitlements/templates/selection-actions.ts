'use server';

/**
 * 16282297 — the server actions of an entitlement table's selection: the Select Eligible Employees panel (search with the
 * check of what saving would do, the tables to copy from, Save Selection; 4a310717) and the table's View list.
 *
 * Every one asks `requireAdmin()` — the leave configuration administrator, as every other entitlement table action —
 * and reaches the services through packs/leave/service. Each is measured with `observeStatements` on the 5,000
 * employment scale fixture (test/entitlement-selection-read-budget-16282297.test.ts, registered in
 * test/read-cost-ratchets/read-budget-registry.json).
 *
 * The panel saves without a navigation: Save Selection answers with a value and the island redraws the page keeping
 * its frame (`redrawPageKeepingFrame`), so nothing here revalidates a path.
 */
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { createLeaveRecalcJob } from '@/core/leave-cohort-job';
import { leaveBusyText, leaveLockRefusalText, leaveSettingsBusy } from '@/app/admin/leave-config/leave-busy-text';
import type { LeaveSettingsBusy } from '@/lib/leave-settings-busy';
import {
  EntitlementSelectionError,
  OverlappingEntitlementSelectionError,
  cleanSelectionCriteria,
  listEntitlementSelectionSources,
  listEntitlementTableEmployees,
  reprojectEntitlementForLeaveTypeCohort,
  saveEntitlementTableSelection,
  searchEntitlementSelection,
  type EntitlementSelectionPage,
  type OverlapConflict,
  type SelectionCursor,
  type SelectionSource,
  type TableEmployee,
} from '@/packs/leave/service';

/**
 * `stale`: the tables changed after the panel read them; it reads them again and keeps HR's choice. `busy`: the save waited its
 * turn and did not get it (0daeb440); the panel words it with the employees still chosen, `error` is the same without them.
 */
type Failure = { ok: false; error: string; stale?: boolean; busy?: LeaveSettingsBusy; conflicts?: OverlapConflict[]; conflictCount?: number };

/** How many employees a refusal names. */
const NAMED = 3;

async function failure(e: unknown): Promise<Failure> {
  const t = await getTranslations('admin.entitlementSelection');
  if (e instanceof OverlappingEntitlementSelectionError) {
    const { conflictCount: count, otherTables } = e;
    // One other table is named once; of several, each employee's own.
    const [one] = otherTables;
    const others = new Set(otherTables.map((x) => x.lineageId));
    const named = e.conflicts
      .slice(0, NAMED)
      .map((c) => (otherTables.length === 1 ? c.name : `${c.name} (${c.tables.filter((x) => others.has(x.lineageId)).map((x) => x.name).join(', ')})`))
      .join(', ');
    const names = count > NAMED ? t('errorOverlapMore', { names: named, count: count - NAMED }) : named;
    return {
      ok: false,
      error: otherTables.length === 1 ? t('errorOverlapOne', { count, table: one.name, names }) : t('errorOverlapMany', { count, names }),
      conflicts: e.conflicts,
      conflictCount: e.conflictCount,
    };
  }
  if (e instanceof EntitlementSelectionError) {
    switch (e.code) {
      case 'empty_named':
        return { ok: false, error: t('errorNobodyTicked') };
      case 'out_of_scope':
        return { ok: false, error: t('errorOutOfScope') };
      case 'table_missing':
        return { ok: false, error: t('errorTableMissing') };
      case 'stale':
        return { ok: false, error: t('errorStale', { leaveType: e.leaveTypeName ?? '' }), stale: true };
      case 'table_stopped':
        return { ok: false, error: t('errorTableStopped') };
      case 'empty_criteria':
        return { ok: false, error: t('errorEmptyCriteria') };
      case 'no_match':
        return { ok: false, error: t('errorNoMatch') };
      case 'company_needed':
        return { ok: false, error: t('errorCompanyNeeded') };
      case 'too_many_changes':
        return { ok: false, error: t('errorTooManyChanges') };
      default:
        return { ok: false, error: t('errorInvalid') };
    }
  }
  const busy = await leaveSettingsBusy(e);
  if (busy) return { ok: false, error: await leaveBusyText(busy), busy };
  const locked = await leaveLockRefusalText(e);
  if (locked) return { ok: false, error: locked };
  console.error('entitlement selection action failed:', e);
  return { ok: false, error: publicErrorMessage(e) };
}

/** One page of the panel for the choice as it stands (nothing is stored), and on the first page what saving it would do. */
export async function searchEntitlementSelectionAction(input: {
  templateLineageId: string;
  selection: unknown;
  filter?: unknown;
  view?: unknown;
  after?: SelectionCursor | null;
  size?: number;
}): Promise<{ ok: true; value: EntitlementSelectionPage } | Failure> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await searchEntitlementSelection(s, {
        templateLineageId: String(input?.templateLineageId ?? ''),
        selection: input?.selection,
        filter: input?.filter,
        view: input?.view,
        after: input?.after ?? null,
        size: input?.size,
      }),
    };
  } catch (e) {
    return failure(e);
  }
}

/** "Copy from another table": the tables of every leave type whose selection can be copied into the panel. */
export async function listEntitlementSelectionSourcesAction(input: {
  templateLineageId: string;
}): Promise<{ ok: true; value: SelectionSource[] } | Failure> {
  const s = await requireAdmin();
  try {
    return { ok: true, value: await listEntitlementSelectionSources(s, { templateLineageId: String(input?.templateLineageId ?? '') }) };
  } catch (e) {
    return failure(e);
  }
}

/** What a save did. `employees`: how many are in the table with it (null for a group on the default table, which the save does not
 *  count); `startsOn`: the day it takes effect, when that is after today; `recalculating`: the leave type's balances are being
 *  worked out again. */
export type SavedSelection = { memberCount: number | null; retiredRules: number; employees: number | null; startsOn: string | null; recalculating: boolean };

/**
 * Save Selection. Refused, with nothing written, when the result would put an employee in two tables of the leave
 * type (the conflicts come back for the panel to list), when nobody is chosen, or when the leave type's tables are no longer
 * the ones the panel showed (`basis`, from its last check; a call without one is refused the same way). After the commit, the leave type's balances are recalculated
 * exactly as after any eligibility rule save (`recomputeAfterSave` in ./actions.ts): a background job per employee
 * when there is a signed-in user, best effort.
 */
export async function saveEntitlementSelectionAction(input: {
  templateLineageId: string;
  mode: 'criteria' | 'named';
  criteria?: unknown;
  everyone?: boolean;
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
          : { mode: 'criteria', criteria: cleanSelectionCriteria(input?.criteria), everyone: input?.everyone === true },
      basis: typeof input?.basis === 'string' ? input.basis : '',
    });
  } catch (e) {
    return failure(e);
  }
  const today = todayInKualaLumpur();
  let recalculating = true;
  try {
    if (s.userId) {
      await createLeaveRecalcJob(s, { leaveTypeId: saved.leaveTypeId, trigger: 'entitlement_selection_saved', asOf: today });
    } else {
      await reprojectEntitlementForLeaveTypeCohort(s, { leaveTypeId: saved.leaveTypeId, trigger: 'entitlement_selection_saved' });
    }
  } catch (e) {
    console.error(`entitlement recompute after entitlement_selection_saved failed for leave type ${saved.leaveTypeId}:`, e);
    recalculating = false;
  }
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
