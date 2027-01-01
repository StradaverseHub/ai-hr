/**
 * ea12f4c1 — ENTITLEMENT TYPE: does a leave type keep a balance? And d5444f97 revision 5 — ALLOW UNPAID LEAVE, the one setting
 * that says which of its days are unpaid.
 *
 * `leave_type.entitlement_type` (migration 10910) has two values. `balance` is every leave type as it was: employees are
 * given days and each application uses them. `none` is No Balance: no days are given and no balance is asked or kept. Nobody
 * compares the column by hand: `leaveTypeHasNoBalance` is the one question, asked by the submission, the edit, the preview,
 * the approval, the figures under the form, the engines that give days, the checks and the configuration screens.
 *
 * NO BALANCE DOES NOT MEAN UNPAID (owner, 31 December 2026). HR sets that with one box, "Allow Unpaid Leave", which two columns
 * keep, because payroll reads `paid` and the balance checks read `allow_unpaid_leave`:
 *
 *                      box ticked                                          box not ticked
 *   Balance-Based      the days above the balance are unpaid               no day is unpaid
 *                      (paid true, allow_unpaid_leave true)                (paid true, allow_unpaid_leave false)
 *   No Balance         every day is unpaid                                 every day is paid
 *                      (paid false, allow_unpaid_leave true)               (paid true, allow_unpaid_leave false)
 *
 * `leaveTypeAllowsUnpaid` reads the box and `unpaidLeaveColumns` writes it; nothing else puts the two together. A Balance-Based
 * type with `paid` false is an older one (owner decision D3): all its days are unpaid, no screen makes one any more, and it
 * stays as it is.
 *
 * What it does NOT switch off: eligibility, advance notice, backdating, the shortest and longest application, the yearly
 * limit, shared leave groups, documents, remarks, duplicates and approval all still apply. A balance the employee holds,
 * the entitlement tables, Allow Negative Balance, the Balance Deduction Source and the "balance does not cover it"
 * override stay stored and unread, so switching back brings them all back.
 *
 * Dependency-free, like lib/leave-type-role.ts, so the engine, the screens and the phone's readers ask the same question.
 */
import { leaveTypeIs, type LeaveTypeRole } from './leave-type-role';

export const LEAVE_ENTITLEMENT_TYPES = ['balance', 'none'] as const;
export type LeaveEntitlementType = (typeof LEAVE_ENTITLEMENT_TYPES)[number];

export const isLeaveEntitlementType = (value: unknown): value is LeaveEntitlementType =>
  typeof value === 'string' && (LEAVE_ENTITLEMENT_TYPES as readonly string[]).includes(value);

/** Is this leave type No Balance? Absent (a row read without the column) reads as Balance-Based, as every type was. */
export function leaveTypeHasNoBalance(lt: { entitlementType?: string | null } | null | undefined): boolean {
  return lt?.entitlementType === 'none';
}

/** Whether an employee's balance of this leave type may drop below zero: Allow Negative Balance, set on Leave Policy. A No
 *  Balance type keeps the stored setting unread, as above: it has no balance that could. */
export function leaveTypeAllowsNegativeBalance(
  lt: { allowNegativeBalance?: boolean | null; entitlementType?: string | null } | null | undefined,
): boolean {
  return lt?.allowNegativeBalance === true && !leaveTypeHasNoBalance(lt);
}

type UnpaidColumns = { paid?: boolean | null; allowUnpaidLeave?: boolean | null; entitlementType?: string | null };

/** Is every day of this leave type unpaid, whatever its balance? Absent (a row read without the column) reads as paid. */
export function leaveTypeEveryDayUnpaid(lt: { paid?: boolean | null } | null | undefined): boolean {
  return lt?.paid === false;
}

/** "Allow Unpaid Leave" as HR sees it. A No Balance type is read from `paid`: one saved before the two columns were written
 *  together has `allow_unpaid_leave` false and is unpaid all the same. */
export function leaveTypeAllowsUnpaid(lt: UnpaidColumns | null | undefined): boolean {
  return leaveTypeHasNoBalance(lt) ? leaveTypeEveryDayUnpaid(lt) : lt?.allowUnpaidLeave === true;
}

/** The older kind (D3): it keeps a balance and every day is unpaid all the same. */
export function leaveTypeUnpaidWithBalance(lt: UnpaidColumns | null | undefined): boolean {
  return !leaveTypeHasNoBalance(lt) && leaveTypeEveryDayUnpaid(lt);
}

/** The box after the Entitlement Type changes: as it was (plan change 5). The older kind is unpaid, so it stays ticked. */
export function allowsUnpaidAfterEntitlementChange(before: UnpaidColumns): boolean {
  return leaveTypeAllowsUnpaid(before) || leaveTypeEveryDayUnpaid(before);
}

/** The two columns of the box for a leave type that is `entitlementType` after the save. `paid` is absent where the save must
 *  leave it alone: a Balance-Based type that was one before, so ticking the box never changes the older kind (D3). */
export function unpaidLeaveColumns(p: { ticked: boolean; noBalance: boolean; wasNoBalance: boolean }): { paid?: boolean; allowUnpaidLeave: boolean } {
  if (p.noBalance) return { paid: !p.ticked, allowUnpaidLeave: p.ticked };
  return { ...(p.wasNoBalance ? { paid: true } : {}), allowUnpaidLeave: p.ticked };
}

/** d5444f97 — whether payroll may have days of this leave type to deduct, so a pay item names the deduction: every day of an
 *  unpaid one, and with Allow Unpaid Leave the days the balance does not cover. */
export function leaveTypeMayBeUnpaid(lt: UnpaidColumns | null | undefined): boolean {
  return leaveTypeEveryDayUnpaid(lt) || leaveTypeAllowsUnpaid(lt);
}

/** Owner decision D5: the leave types whose days the law, a balance or a credit gives. No Balance is refused for them. */
export const NO_BALANCE_REFUSED_ROLES = [
  'annual', 'sick', 'hospitalization', 'maternity', 'paternity', 'emergency', 'replacement',
] as const satisfies readonly LeaveTypeRole[];

/** Is No Balance refused for this type because of what it is? The recorded role decides, the seeded code only without one. */
export function noBalanceRefusedFor(lt: { role?: string | null; code?: string | null } | null | undefined): boolean {
  return NO_BALANCE_REFUSED_ROLES.some((role) => leaveTypeIs(lt, role));
}
