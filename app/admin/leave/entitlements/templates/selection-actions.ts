'use server';

/**
 * 16282297 — the server actions of an entitlement table's selection: the Select Eligible Employees panel (search, Save
 * Selection), the table's View list, and, for the new leave type's set-up (phase B), the code check its Next uses and
 * the Review's list of employees in no table.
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
import {
  EntitlementSelectionError,
  OverlappingEntitlementSelectionError,
  cleanSelectionCriteria,
  findLeaveTypeWithCode,
  listEntitlementTableEmployees,
  listLeaveTypeUncoveredEmployees,
  reprojectEntitlementForLeaveTypeCohort,
  saveEntitlementTableSelection,
  searchEntitlementSelection,
  type OverlapConflict,
  type SelectionCursor,
  type SelectionSearchResult,
  type TableEmployee,
} from '@/packs/leave/service';

type Failure = { ok: false; error: string; conflicts?: OverlapConflict[]; conflictCount?: number };

async function failure(e: unknown): Promise<Failure> {
  const t = await getTranslations('admin.entitlementSelection');
  if (e instanceof OverlappingEntitlementSelectionError) {
    return {
      ok: false,
      error: t('overlapRefused', {
        count: e.conflictCount,
        names: e.conflicts
          .slice(0, 3)
          .map((c) => `${c.name}${c.employeeCode ? ` (${c.employeeCode})` : ''}: ${c.tables.map((x) => x.name).join(' + ')}`)
          .join('; '),
      }),
      conflicts: e.conflicts,
      conflictCount: e.conflictCount,
    };
  }
  if (e instanceof EntitlementSelectionError) {
    switch (e.code) {
      case 'empty_named':
        return { ok: false, error: t('errorEmptyNamed') };
      case 'out_of_scope':
        return { ok: false, error: t('errorOutOfScope') };
      case 'table_missing':
        return { ok: false, error: t('errorTableMissing') };
      default:
        return { ok: false, error: t('errorInvalid') };
    }
  }
  console.error('entitlement selection action failed:', e);
  return { ok: false, error: publicErrorMessage(e) };
}

/** One page of the panel: the matching employees with their ticks after the pending changes, and the two counts. */
export async function searchEntitlementSelectionAction(input: {
  templateLineageId: string;
  filter?: unknown;
  ops?: unknown;
  after?: SelectionCursor | null;
}): Promise<{ ok: true; value: SelectionSearchResult } | Failure> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await searchEntitlementSelection(s, {
        templateLineageId: String(input?.templateLineageId ?? ''),
        filter: input?.filter,
        ops: input?.ops,
        after: input?.after ?? null,
      }),
    };
  } catch (e) {
    return failure(e);
  }
}

/**
 * Save Selection. Refused, with nothing written, when the result would put an employee in two tables of the leave
 * type (the conflicts come back for the panel to list). After the commit, the leave type's balances are recalculated
 * exactly as after any eligibility rule save (`recomputeAfterSave` in ./actions.ts): a background job per employee
 * when there is a signed-in user, best effort.
 */
export async function saveEntitlementSelectionAction(input: {
  templateLineageId: string;
  mode: 'criteria' | 'named';
  criteria?: unknown;
  ops?: unknown;
}): Promise<{ ok: true; value: { memberCount: number | null; retiredRules: number } } | Failure> {
  const s = await requireAdmin();
  let saved;
  try {
    saved = await saveEntitlementTableSelection(s, {
      templateLineageId: String(input?.templateLineageId ?? ''),
      selection:
        input?.mode === 'named'
          ? { mode: 'named', ops: Array.isArray(input?.ops) ? (input.ops as never) : [] }
          : { mode: 'criteria', criteria: cleanSelectionCriteria(input?.criteria) },
    });
  } catch (e) {
    return failure(e);
  }
  try {
    if (s.userId) {
      await createLeaveRecalcJob(s, { leaveTypeId: saved.leaveTypeId, trigger: 'entitlement_selection_saved', asOf: todayInKualaLumpur() });
    } else {
      await reprojectEntitlementForLeaveTypeCohort(s, { leaveTypeId: saved.leaveTypeId, trigger: 'entitlement_selection_saved' });
    }
  } catch (e) {
    console.error(`entitlement recompute after entitlement_selection_saved failed for leave type ${saved.leaveTypeId}:`, e);
  }
  return { ok: true, value: { memberCount: saved.memberCount, retiredRules: saved.retiredRules } };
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

/** The set-up Review's "in no table" View list (phase B): the leave type's active employees no selecting table holds. */
export async function listLeaveTypeUncoveredEmployeesAction(input: {
  leaveTypeId: string;
  after?: SelectionCursor | null;
}): Promise<{ ok: true; value: { rows: TableEmployee[]; more: boolean } } | Failure> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await listLeaveTypeUncoveredEmployees(s, {
        leaveTypeId: String(input?.leaveTypeId ?? ''),
        after: input?.after ?? null,
      }),
    };
  } catch (e) {
    return failure(e);
  }
}

/** The set-up flow's Next (phase B): is this code already used by another leave type? Names the type if so. */
export async function checkLeaveTypeCodeAction(input: {
  code: string;
  country?: string;
  excludeLeaveTypeId?: string;
}): Promise<{ ok: true; taken: { code: string; name: string } | null; message: string | null } | Failure> {
  const s = await requireAdmin();
  try {
    const found = await findLeaveTypeWithCode(s, {
      code: String(input?.code ?? '').slice(0, 64),
      country: typeof input?.country === 'string' && /^[A-Z]{2}$/.test(input.country) ? input.country : undefined,
      excludeLeaveTypeId: input?.excludeLeaveTypeId || undefined,
    });
    if (!found) return { ok: true, taken: null, message: null };
    const t = await getTranslations('admin.entitlementSelection');
    return { ok: true, taken: { code: found.code, name: found.name }, message: t('codeTaken', { code: found.code, name: found.name }) };
  } catch (e) {
    return failure(e);
  }
}
