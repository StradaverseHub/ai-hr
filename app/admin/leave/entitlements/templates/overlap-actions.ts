'use server';

/**
 * 1472380d — the server actions of the Overlapped Tables panel: the employees in more than one entitlement table of a leave type,
 * and Follow This Table. Both ask `requireAdmin()`, as every other entitlement table action, and reach the one owner through
 * packs/leave/service (core/entitlement-overlap.ts). Measured on the 5,000 employment scale fixture
 * (test/entitlement-overlap-read-budget-1472380d.test.ts, registered in test/read-cost-ratchets/read-budget-registry.json).
 *
 * The panel saves without a navigation: it answers with a value and the island redraws the page keeping its
 * frame (`redrawPageKeepingFrame`), so nothing here revalidates a path.
 */
import { requireAdmin } from '@/lib/authz';
import type { EntitlementOverlapPage } from '@/lib/entitlement-overlap';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { resolveEntitlementOverlap, searchEntitlementOverlap, type SelectionCursor } from '@/packs/leave/service';
import { recalculateLeaveType, selectionFailure, type SelectionFailure } from './selection-answer';

/** One page of the employees in more than one table, and on the first page the figures and what Follow This Table would do. */
export async function searchEntitlementOverlapAction(input: {
  leaveTypeId: string;
  asOf: string;
  keepLineageId?: string | null;
  ops?: unknown;
  search?: string;
  after?: SelectionCursor | null;
  size?: number;
}): Promise<{ ok: true; value: EntitlementOverlapPage } | SelectionFailure> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await searchEntitlementOverlap(s, {
        leaveTypeId: String(input?.leaveTypeId ?? ''),
        asOf: input?.asOf,
        keepLineageId: input?.keepLineageId,
        ops: input?.ops,
        search: input?.search,
        after: input?.after ?? null,
        size: input?.size,
      }),
    };
  } catch (e) {
    return selectionFailure(e);
  }
}

/** What Follow This Table did. `startsOn`: the day it takes effect, when that is after today. `recalculating`: the leave type's
 *  balances are being worked out again; false when that could not be started; null for a later day, when it is not started.
 *  `balancesTable`: the table that starts it, when its employees are saved as they are (`OverlapMove`). */
export type FollowedTable = { table: string; employees: number; from: string[]; startsOn: string | null; recalculating: boolean | null; balancesTable: string | null };

/** Follow This Table: the ticked employees stay in the table HR chose and leave the others. All of it, or nothing. */
export async function followEntitlementTableAction(input: {
  leaveTypeId: string;
  asOf: string;
  keepLineageId: string;
  ops: unknown;
  basis: string;
}): Promise<{ ok: true; value: FollowedTable } | SelectionFailure> {
  const s = await requireAdmin();
  let resolved;
  try {
    resolved = await resolveEntitlementOverlap(s, {
      leaveTypeId: String(input?.leaveTypeId ?? ''),
      asOf: String(input?.asOf ?? ''),
      keepLineageId: String(input?.keepLineageId ?? ''),
      ops: input?.ops,
      basis: typeof input?.basis === 'string' ? input.basis : '',
    });
  } catch (e) {
    return selectionFailure(e);
  }
  const today = todayInKualaLumpur();
  const startsOn = resolved.validFrom > today ? resolved.validFrom : null;
  return {
    ok: true,
    value: {
      table: resolved.keep.name,
      employees: resolved.employees,
      from: resolved.from,
      startsOn,
      // A recalculation answers for the day it is made. For a move still to come it would find the tables of today, so none is
      // started; the panel says what that means for the balances.
      recalculating: startsOn === null ? await recalculateLeaveType(s, { leaveTypeId: resolved.leaveTypeId, trigger: 'entitlement_overlap_resolved', today }) : null,
      balancesTable: resolved.balancesTable,
    },
  };
}
