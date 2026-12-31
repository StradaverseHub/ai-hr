/**
 * ea12f4c1 — ENTITLEMENT TYPE: does a leave type give days, or is every day taken unpaid leave?
 *
 * `leave_type.entitlement_type` (migration 10910) has two values. `balance` is every leave type as it was: employees are
 * given days and each application uses them. `none` is No Balance: no days are given, no balance is asked or kept, and
 * every day an application counts is unpaid leave. Nobody compares the column by hand: `leaveTypeHasNoBalance` is the one
 * question, asked by the submission, the edit, the preview, the approval, the figures under the form, the engines that
 * give days, the checks and the configuration screens.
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

/** d5444f97 — whether payroll may have days of this leave type to deduct, so a pay item names the deduction: every day of an
 *  unpaid one, and with Allow Unpaid Leave the days the balance does not cover. (A No Balance type is always unpaid; its stored
 *  Allow Unpaid Leave is unread.) */
export function leaveTypeMayBeUnpaid(
  lt: { paid?: boolean | null; allowUnpaidLeave?: boolean | null; entitlementType?: string | null } | null | undefined,
): boolean {
  return lt?.paid === false || leaveTypeHasNoBalance(lt) || lt?.allowUnpaidLeave === true;
}

/** Owner decision D5: the leave types whose days the law, a balance or a credit gives. No Balance is refused for them. */
export const NO_BALANCE_REFUSED_ROLES = [
  'annual', 'sick', 'hospitalization', 'maternity', 'paternity', 'emergency', 'replacement',
] as const satisfies readonly LeaveTypeRole[];

/** Is No Balance refused for this type because of what it is? The recorded role decides, the seeded code only without one. */
export function noBalanceRefusedFor(lt: { role?: string | null; code?: string | null } | null | undefined): boolean {
  return NO_BALANCE_REFUSED_ROLES.some((role) => leaveTypeIs(lt, role));
}
