'use server';

/**
 * 1472380d — the server actions of the page that creates an entitlement table with its employees
 * (app/admin/leave-config/entitlement-tables/create-table.tsx). Both ask `requireAdmin()`, as every other entitlement table action,
 * and reach the one owner through packs/leave/service (core/entitlement-table-create.ts). Measured on the 5,000 employment scale
 * fixture (test/entitlement-table-create-read-budget-1472380d.test.ts, registered in
 * test/read-cost-ratchets/read-budget-registry.json).
 *
 * The table is created without a navigation: the page keeps what HR typed when it is refused, and redraws itself keeping its frame
 * when it is not (`redrawPageKeepingFrame`), so nothing here revalidates a path.
 */
import { tableCarryFromForm } from '@/core/leave-table-carry';
import { requireAdmin } from '@/lib/authz';
import type { NewTableAnswer, TableDraft } from '@/lib/entitlement-table-draft';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { checkNewEntitlementTable, createEntitlementTableWithSelection, type CreatedEntitlementTable, type SelectionCursor, type ServiceBand } from '@/packs/leave/service';
import { recalculateLeaveType, selectionFailure, type SelectionFailure } from './selection-answer';

const draftOf = (p: TableDraft | undefined): TableDraft => ({
  leaveTypeId: String(p?.leaveTypeId ?? ''),
  name: String(p?.name ?? ''),
  validFrom: String(p?.validFrom ?? ''),
  selection: p?.selection ?? null,
  settled: p?.settled ?? [],
});

/** Who would be in the table, and one page of the employees another table has too for whom HR has not chosen one yet. */
export async function checkNewEntitlementTableAction(input: {
  draft: TableDraft;
  keepLineageId?: string | null;
  ops?: unknown;
  search?: string;
  after?: SelectionCursor | null;
  size?: number;
}): Promise<{ ok: true; value: NewTableAnswer } | SelectionFailure> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await checkNewEntitlementTable(s, {
        ...draftOf(input?.draft),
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

/** What was created. `startsOn`: the day it starts, when that is after today. `recalculating`: the leave type's balances are being
 *  worked out again; false when that could not be started; null for a later day, when it is not started. */
export type CreatedTable = Pick<CreatedEntitlementTable, 'lineageId' | 'name' | 'employees'> & { startsOn: string | null; recalculating: boolean | null };

/**
 * Review and Create: the table, its employees and HR's choices for the ones another table has too. All of it, or nothing. `carry`:
 * the Carry Forward fields as the form holds them (components/leave/table-carry-fields.tsx); `sameCarry`: they are the leave type's.
 */
export async function createEntitlementTableAction(input: {
  draft: TableDraft;
  serviceBands: unknown;
  carry: Record<string, string>;
  sameCarry?: boolean;
  basis: string;
}): Promise<{ ok: true; value: CreatedTable } | SelectionFailure> {
  const s = await requireAdmin();
  let created;
  try {
    const carry = input?.carry ?? {};
    created = await createEntitlementTableWithSelection(s, {
      ...draftOf(input?.draft),
      serviceBands: Array.isArray(input?.serviceBands) ? (input.serviceBands as ServiceBand[]) : [],
      carry: tableCarryFromForm((name) => (typeof carry[name] === 'string' ? carry[name] : null)),
      sameCarry: input?.sameCarry === true,
      basis: typeof input?.basis === 'string' ? input.basis : '',
    });
  } catch (e) {
    return selectionFailure(e);
  }
  const today = todayInKualaLumpur();
  const startsOn = created.validFrom > today ? created.validFrom : null;
  return {
    ok: true,
    value: {
      lineageId: created.lineageId,
      name: created.name,
      employees: created.employees,
      startsOn,
      // As for a move that starts later (./overlap-actions.ts): a recalculation answers for the day it is made.
      recalculating: startsOn === null ? await recalculateLeaveType(s, { leaveTypeId: created.leaveTypeId, trigger: 'entitlement_template_created', today }) : null,
    },
  };
}
