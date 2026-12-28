/**
 * What a leave type IS, asked in one place (65f466e2). Dependency-free, so a module that cannot import core/leave.ts
 * (core/leave-encashment.ts, which core/leave.ts calls back into) asks the same question with the same answer.
 * core/leave.ts re-exports all of it; its header there says why a leave type's code is never safe to compare.
 *
 * NULL role = unclassified = pre-65f466e2 behaviour: every reader asks the role FIRST and falls back to the seeded
 * code, which keeps a tenant nobody has classified working exactly as before.
 */
export const LEAVE_TYPE_ROLES = [
  'annual',
  'sick',
  'hospitalization',
  'maternity',
  'paternity',
  'emergency',
  'replacement',
  // 72fca31d (migration 0485) — Marriage Leave. Three rules are scoped to it (one pending application at
  // a time, single→married on final approval, and the reversal) and NOTHING in the system could name the
  // type: the pack seeds no MARRIAGE row at all, `lib/leave-groups.ts` / `lib/leave-visual.ts` key the
  // string 'MARRIAGE' for DISPLAY only, and production's row is coded `MRL`. A code comparison would have
  // been dead on arrival, which is the entire lesson of 65f466e2.
  'marriage',
] as const;
export type LeaveTypeRole = (typeof LEAVE_TYPE_ROLES)[number];

/** Does this leave type play `role`? Role wins; an unclassified row falls back to the seeded code, so
 *  nothing changes for a tenant whose rows the backfill could not classify. */
export function leaveTypeIs(
  lt: { role?: string | null; code?: string | null } | null | undefined,
  role: LeaveTypeRole,
): boolean {
  if (lt == null) return false;
  if (lt.role != null && lt.role !== '') return lt.role === role;
  const code = (lt.code ?? '').toUpperCase();
  return code === role.toUpperCase();
}

/**
 * THE Annual Leave type, out of one tenant's leave types (d5444f97). A tenant can hold more than one row that is
 * Annual Leave: the seeded `ANNUAL`, archived, beside the active one under the tenant's own code. The services allow
 * one ACTIVE Annual Leave (core/admin.ts `resolveAnnualLeaveSwitch`), so the active one is the answer. With none
 * active the one archived last answers, so a tenant that only switched its Annual Leave off keeps its figures. The
 * last two comparisons only make old data with two active rows answer the same way every time: a recorded role
 * before a row recognised by its code, then the lowest id.
 */
export function annualLeaveTypeOf<T extends { id: string; role: string | null; code: string; archivedAt: Date | null }>(
  types: readonly T[],
): T | null {
  // Smaller comes first: an active row before every archived one, then the one archived last.
  const archivedOrder = (type: T) => (type.archivedAt ? -type.archivedAt.getTime() : -Infinity);
  const [first] = types.filter((type) => leaveTypeIs(type, 'annual')).sort((a, b) => {
    const left = archivedOrder(a), right = archivedOrder(b);
    if (left !== right) return left < right ? -1 : 1;
    return Number(!a.role) - Number(!b.role) || (a.id < b.id ? -1 : 1);
  });
  return first ?? null;
}
