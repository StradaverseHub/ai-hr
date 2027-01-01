/**
 * ea12f4c1 (owner-approved plan) — WHAT "NO BALANCE" MAY NOT BE CHOSEN FOR, AND WHAT IT LEAVES BEHIND.
 *
 * Entitlement Type is one column of `leave_type`, written by `updateLeaveType` (core/admin.ts) like every other setting of
 * the type. This file is the rule that write asks, and the question the screen asks before HR saves:
 *
 *   · refused for the leave types whose days the law, a balance or a credit gives (owner decision D5, by what the type IS:
 *     lib/leave-type-role.ts), for a type another leave type takes its days from, and for one that follows Replacement Credit;
 *   · whether its days are paid is HR's to say, with Allow Unpaid Leave (d5444f97, which replaces owner decision D1 of ea12f4c1).
 *     Refused only where another leave type relies on it: Emergency Leave takes what no balance covers as the `UNPAID` type;
 *   · employees who still have a balance of the type keep it. Nothing is written to the ledger. The save says how many they
 *     are and goes ahead only once HR has seen the number.
 *
 * Read-only: nothing here writes. Reads run under the session's tenant and row security, so an administrator is told about
 * the employees they may view.
 */
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { leaveType } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { todayInKualaLumpur } from '../lib/hr-date';
import { noBalanceRefusedFor } from '../lib/leave-entitlement-type';
import { leaveTypeIs } from '../lib/leave-type-role';
import { IN_WORKFORCE_SCOPE, activeOn } from './employee-selection';

export type NoBalanceRefusal =
  /** Annual, Medical, Hospitalization, Maternity, Paternity, Emergency or Replacement Leave. */
  | 'statutory'
  /** Other leave types take their days from this one. `names` lists them. */
  | 'balance_used'
  /** The type follows Replacement Credit. */
  | 'follows_credit'
  /** Emergency Leave takes its unpaid days as this leave type, so its days must stay unpaid. */
  | 'emergency_unpaid'
  /** The page was drawn before the leave type changed, so its unpaid setting no longer means what HR read. */
  | 'page_changed'
  /** Another leave type was pointed at a No Balance type for its days. `names` holds the No Balance type. */
  | 'source_has_no_balance'
  /** Employees have a balance of the type and HR has not confirmed their number. `employees` is the number now. */
  | 'balance_held';

/** A refusal of this feature, with a closed reason the screens translate. The message is the English fallback. */
export class LeaveTypeNoBalanceError extends Error {
  constructor(
    readonly reason: NoBalanceRefusal,
    message: string,
    readonly detail: { names?: readonly string[]; employees?: number } = {},
  ) {
    super(message);
    this.name = 'LeaveTypeNoBalanceError';
  }
}

type JudgedType = { id: string; name: string; role: string | null; code: string; followReplacementCredit: boolean };
/** How many of the leave types that use its days a refusal names. */
const NAMED_BORROWERS = 5;

/** Why this type cannot be No Balance, or null when it can. `borrowers`: the leave types that take their days from it. Pure,
 *  so the screen greys the choice out by the rule the save asks. */
export function noBalanceRefusal(type: JudgedType, borrowers: readonly string[]): LeaveTypeNoBalanceError | null {
  if (type.followReplacementCredit) {
    return new LeaveTypeNoBalanceError('follows_credit', `${type.name} follows Replacement Credit, so its days come from approved credits. Untick “Follow RL Credit” first.`);
  }
  if (noBalanceRefusedFor(type)) {
    return new LeaveTypeNoBalanceError('statutory', `${type.name} gives employees days, so it must stay Balance-Based.`);
  }
  if (borrowers.length > 0) {
    const names = borrowers.slice(0, NAMED_BORROWERS);
    return new LeaveTypeNoBalanceError('balance_used', `${names.join(', ')} takes its days from ${type.name}, so ${type.name} must stay Balance-Based.`, { names });
  }
  return null;
}

/** The leave type Emergency Leave takes its unpaid days as, by its code (core/leave.ts, the emergency split). */
const EMERGENCY_UNPAID_CODE = 'UNPAID';

/**
 * d5444f97 — asked before a leave type whose every day is unpaid stops being one. Emergency Leave without a balance source is taken
 * as Annual Leave and, for the rest, as the `UNPAID` leave type: were that one paid, payroll would no longer deduct those days. One
 * bounded statement, and only for that leave type.
 */
export async function assertEmergencyUnpaidKeptTx(tx: Tx, type: { name: string; code: string }): Promise<void> {
  if (type.code !== EMERGENCY_UNPAID_CODE) return;
  const active = await tx
    .select({ name: leaveType.name, role: leaveType.role, code: leaveType.code })
    .from(leaveType)
    .where(and(isNull(leaveType.archivedAt), isNull(leaveType.balanceSourceTypeId), or(eq(leaveType.role, 'emergency'), eq(leaveType.code, 'EMERGENCY'))))
    .orderBy(leaveType.name)
    .limit(NAMED_BORROWERS);
  const emergency = active.find((row) => leaveTypeIs(row, 'emergency'));
  if (!emergency) return;
  throw new LeaveTypeNoBalanceError('emergency_unpaid', `${emergency.name} takes the days no balance covers as ${type.name}, so every day of ${type.name} must stay unpaid.`, { names: [emergency.name] });
}

/** The same question with the types that use its days read: one bounded statement. */
async function noBalanceRefusalTx(tx: Tx, type: JudgedType): Promise<LeaveTypeNoBalanceError | null> {
  const borrowers = await tx
    .select({ name: leaveType.name })
    .from(leaveType)
    .where(eq(leaveType.balanceSourceTypeId, type.id))
    .orderBy(leaveType.name)
    .limit(NAMED_BORROWERS);
  return noBalanceRefusal(type, borrowers.map((b) => b.name));
}

/** The current employees who have a balance of the type, above or below zero. One statement, by (employment, type). */
async function employeesWithBalanceTx(tx: Tx, leaveTypeId: string, today: string): Promise<number> {
  const [row] = Array.from(
    await tx.execute<{ employees: number }>(sql`
      select count(*)::int as employees from employment
       where ${IN_WORKFORCE_SCOPE} and ${activeOn(today)}
         and coalesce((select sum(l.days) from leave_ledger l
           where l.employment_id = employment.id and l.leave_type_id = ${leaveTypeId}::uuid), 0) <> 0`),
  );
  return Number(row?.employees ?? 0);
}

/**
 * Asked by the save, under the leave configuration lock, about the type as it will be once this save commits. `switching`
 * is true when the save itself turns the type into a No Balance one: only then is there a balance to leave behind.
 * `confirmedEmployees` is the number HR saw and accepted; more than that now is asked again.
 */
export async function assertNoBalanceAllowedTx(
  tx: Tx,
  p: JudgedType & { switching: boolean; confirmedEmployees?: number; today?: string },
): Promise<void> {
  const refusal = await noBalanceRefusalTx(tx, p);
  if (refusal) throw refusal;
  if (!p.switching) return;
  const employees = await employeesWithBalanceTx(tx, p.id, p.today ?? todayInKualaLumpur());
  if (employees > (p.confirmedEmployees ?? 0)) {
    throw new LeaveTypeNoBalanceError('balance_held', `${employees} employee(s) have a balance of ${p.name}. Choose No Balance again and confirm it.`, { employees });
  }
}

/** Asked by the screen when HR chooses No Balance: how many employees have a balance, or the refusal. Nothing is written. */
export async function noBalancePreview(ctx: SessionContext, p: { leaveTypeId: string; today?: string }): Promise<{ employees: number }> {
  if (!isAdmin({ ...ctx, roles: ctx.roles ?? (ctx.grants ?? []).map((g) => g.role) })) {
    throw new Error('Only an HR administrator may change a leave type.');
  }
  return withTenant(ctx, async (tx) => {
    const [type] = await tx
      .select({ id: leaveType.id, name: leaveType.name, role: leaveType.role, code: leaveType.code, followReplacementCredit: leaveType.followReplacementCredit })
      .from(leaveType)
      .where(eq(leaveType.id, p.leaveTypeId))
      .limit(1);
    if (!type) throw new Error('Leave type not found.');
    const refusal = await noBalanceRefusalTx(tx, type);
    if (refusal) throw refusal;
    return { employees: await employeesWithBalanceTx(tx, type.id, p.today ?? todayInKualaLumpur()) };
  });
}
