/**
 * What the server actions of an entitlement table's employees answer when a save or a read is refused, in the page's language, and
 * the recalculation that follows a save. Shared by ./selection-actions.ts (the Select Eligible Employees panel),
 * ./overlap-actions.ts (the Overlapped Tables panel, 1472380d) and ./create-actions.ts (a table created with its employees, the same
 * item). Server code only, and no action by itself.
 */
import { getTranslations } from 'next-intl/server';
import { publicErrorMessage } from '@/lib/public-error';
import { createLeaveRecalcJob } from '@/core/leave-cohort-job';
import { leaveBusyText, leaveLockRefusalText, leaveSettingsBusy } from '@/app/admin/leave-config/leave-busy-text';
import type { SessionContext } from '@/db/client';
import type { LeaveSettingsBusy } from '@/lib/leave-settings-busy';
import { SELECTION_IDS_PER_OP_MAX } from '@/lib/selection-ops';
import {
  EntitlementOverlapError,
  EntitlementSelectionError,
  NewEntitlementTableError,
  OverlappingEntitlementSelectionError,
  reprojectEntitlementForLeaveTypeCohort,
  type OverlapConflict,
} from '@/packs/leave/service';

/**
 * `stale`: the tables changed after the panel read them; it reads them again and keeps HR's choice. `busy`: the save waited its
 * turn and did not get it (0daeb440); the panel words it with the employees still chosen, `error` is the same without them.
 */
export type SelectionFailure = { ok: false; error: string; stale?: boolean; busy?: LeaveSettingsBusy; conflicts?: OverlapConflict[]; conflictCount?: number };

/** How many employees a refusal names. */
const NAMED = 3;

export async function selectionFailure(e: unknown): Promise<SelectionFailure> {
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
  if (e instanceof EntitlementOverlapError) {
    const tables = e.tables.join(', ');
    switch (e.code) {
      case 'stale':
        return { ok: false, error: t('overlap.errorStale', { leaveType: e.leaveTypeName }), stale: true };
      case 'nobody':
        return { ok: false, error: t('overlap.off.nobody') };
      case 'out_of_scope':
        return { ok: false, error: t('overlap.off.scope', { tables }) };
      case 'table_emptied':
        return { ok: false, error: t('overlap.off.emptied', { tables }) };
    }
  }
  if (e instanceof NewEntitlementTableError) {
    const tables = e.tables.join(', ');
    switch (e.code) {
      case 'stale':
        return { ok: false, error: t('create.refused.stale'), stale: true };
      case 'carry_changed':
        return { ok: false, error: t('create.refused.carryChanged'), stale: true };
      case 'unsettled':
        return { ok: false, error: t('create.refused.unsettled', { tables }), stale: true };
      case 'nobody':
        return { ok: false, error: t('create.refusal.nobody') };
      case 'company_needed':
        return { ok: false, error: t('create.refusal.company') };
      case 'out_of_scope':
        return { ok: false, error: tables ? t('create.refusal.scopeOther', { tables }) : t('create.refusal.scope') };
      case 'emptied':
        return { ok: false, error: tables ? t('create.refusal.emptiedOther', { tables }) : t('create.refusal.emptied') };
    }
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
      case 'too_many_taken_out':
        return { ok: false, error: t('errorTooManyTakenOut', { max: SELECTION_IDS_PER_OP_MAX }) };
      case 'default_keeps_all':
        return { ok: false, error: t('errorDefaultKeepsAll') };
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

/**
 * After the commit, the leave type's balances are recalculated exactly as after any eligibility rule save (`recomputeAfterSave` in
 * ./actions.ts): a background job per employee when there is a signed-in user, best effort. False: it could not be started.
 */
export async function recalculateLeaveType(s: SessionContext, p: { leaveTypeId: string; trigger: string; today: string }): Promise<boolean> {
  const { leaveTypeId, trigger } = p;
  try {
    if (s.userId) await createLeaveRecalcJob(s, { leaveTypeId, trigger, asOf: p.today });
    else await reprojectEntitlementForLeaveTypeCohort(s, { leaveTypeId, trigger });
    return true;
  } catch (e) {
    console.error(`entitlement recompute after ${trigger} failed for leave type ${leaveTypeId}:`, e);
    return false;
  }
}
