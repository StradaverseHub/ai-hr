/**
 * a32e894e revision 4 — WHETHER A LEAVE TYPE CAN BE DELETED, and the one reason shown when it cannot.
 *
 * A leave type is deleted only when nobody uses it and it has no history in any company of the tenant. The dialog asks
 * this for one type when Delete is pressed (`leaveTypeDeleteCheck`), and `deleteLeaveType` (core/admin.ts) asks it again
 * inside its own transaction, under the configuration lock, so what the dialog said and what the delete does cannot
 * drift: there is no second rule and no per-row answer on the list.
 *
 *   records            leave records name it: applications, balances, payments, recalculations, generation runs, benefit
 *                      periods. Asked over every company by app.leave_type_record_kinds (migration 10540), which returns
 *                      kinds and never a count, a company or an employee.
 *   approvalRules      an approval rule version of this type names a company the administrator does not administer. The
 *                      versions go with the type, and only an administrator of all their companies may remove them.
 *   replacementInUse   it is the type Replacement Credit adds to, and a company of the tenant has that switched on.
 *   balanceSource      another leave type, active or inactive, takes its balance from it.
 *   entitledToday      it is active and an entitlement table reaches somebody today: by its selection, as the default
 *                      table, or as the only table of a type without selections, which the engine gives to everyone. The
 *                      administrator's own companies are counted employee by employee; for the others,
 *                      app.leave_type_reaches_unseen answers yes when a table may reach a working employee there.
 *
 * SERVER-ONLY.
 */
import { and, eq, ne, sql } from 'drizzle-orm';

import { withTenant, type SessionContext, type Tx } from '../db/client';
import { leaveType, toilPolicy } from '../db/schema';
import { todayInKualaLumpur } from '../lib/hr-date';
import { assertAdminDelete } from './admin-delete-guard';
import { checkEntitlementTableOverlapTx } from './entitlement-selection';
import { leaveTypeTablesReachUnselectedTx } from './entitlement-template';
import { findReplacementLeaveTypeIdTx } from './toil';

/** In the order the reasons are shown: what can never be cleared first, then what somebody else must clear. */
export const LEAVE_TYPE_DELETE_BLOCKERS = ['records', 'approvalRules', 'replacementInUse', 'balanceSource', 'entitledToday'] as const;
export type LeaveTypeDeleteBlocker = (typeof LEAVE_TYPE_DELETE_BLOCKERS)[number];

export type LeaveTypeDeleteVerdict = {
  leaveTypeId: string;
  name: string;
  /** Inactive already: "make it inactive instead" is no advice then. */
  inactive: boolean;
  /** Every reason that applies, in display order. Empty: the type can be deleted. */
  blockers: LeaveTypeDeleteBlocker[];
  /** The leave types that take their balance from this one, by name. */
  balanceTakers: string[];
};

/** Thrown by `deleteLeaveType`: the type stays, with everything it has. The screens show `verdict.blockers[0]`. */
export class LeaveTypeDeleteBlockedError extends Error {
  constructor(readonly verdict: LeaveTypeDeleteVerdict, detail: string) {
    super(`This leave type cannot be deleted: ${detail}.`);
    this.name = 'LeaveTypeDeleteBlockedError';
  }
}

/** Thrown when the leave type is not there: deleted a moment ago, or never this organisation's. */
export class LeaveTypeGoneError extends Error {
  constructor() {
    super('This leave type no longer exists.');
    this.name = 'LeaveTypeGoneError';
  }
}

/** Thrown when leave was recorded under the type between the check and the delete (foreign key, 23503). */
export class LeaveTypeJustUsedError extends Error {
  constructor() {
    super('This leave type has just been used, so it was not deleted.');
    this.name = 'LeaveTypeJustUsedError';
  }
}

/** Thrown when the type Replacement Credit adds to is made inactive while a company has it switched on. */
export class LeaveTypeReplacementInUseError extends Error {
  constructor(readonly typeName: string) {
    super(`${typeName} receives Replacement Credit, which is switched on for a company. Switch Replacement Credit off first.`);
    this.name = 'LeaveTypeReplacementInUseError';
  }
}

/**
 * Whether the type's tables reach somebody working on `asOf` in the companies the caller may view: an employee a table
 * selects, or, when the engine gives everyone else a table too (the default, or the only one), any employee at all.
 */
async function reachesSomebodySeenTx(tx: Tx, p: { leaveTypeId: string; defaultLineageId: string | null; asOf: string }): Promise<boolean> {
  const overlap = await checkEntitlementTableOverlapTx(tx, { leaveTypeIds: [p.leaveTypeId], asOf: p.asOf });
  if ([...overlap.membersByTable.values()].some((n) => n > 0)) return true;
  return (overlap.uncoveredByType.get(p.leaveTypeId) ?? 0) > 0 && (await leaveTypeTablesReachUnselectedTx(tx, p));
}

/** The type is the one approved Replacement Credit is added to, and at least one company has Replacement Credit on. */
export async function leaveTypeReceivesReplacementCreditTx(tx: Tx, tenantId: string, leaveTypeId: string): Promise<boolean> {
  if ((await findReplacementLeaveTypeIdTx(tx, tenantId)) !== leaveTypeId) return false;
  const [on] = await tx
    .select({ id: toilPolicy.id })
    .from(toilPolicy)
    .where(and(eq(toilPolicy.tenantId, tenantId), eq(toilPolicy.enabled, true)))
    .limit(1);
  return !!on;
}

/** The rule. Null when the type does not exist in this tenant. `detail` names the record tables, for the log only. */
export async function evaluateLeaveTypeDeleteTx(
  tx: Tx,
  p: { tenantId: string; leaveTypeId: string; asOf: string },
): Promise<{ verdict: LeaveTypeDeleteVerdict; detail: string } | null> {
  const [type] = await tx
    .select({
      name: leaveType.name,
      archivedAt: leaveType.archivedAt,
      defaultLineage: leaveType.defaultEntitlementTemplateLineageId,
    })
    .from(leaveType)
    .where(eq(leaveType.id, p.leaveTypeId))
    .limit(1);
  if (!type) return null;

  // `own` counts the versions this administrator may supersede, asked of row security itself: a row lock is subject to the
  // table's UPDATE rule, which is the rule the delete is held to as well (8990 and 10540 share the expression).
  const [facts] = await tx.execute<{ kinds: string[]; versions: number; own: number }>(sql`select
    app.leave_type_record_kinds(${p.leaveTypeId}::uuid) as kinds,
    (select count(*)::int from leave_approval_rule where leave_type_id = ${p.leaveTypeId}::uuid) as versions,
    (select count(*)::int from (
       select id from leave_approval_rule where leave_type_id = ${p.leaveTypeId}::uuid for key share) own) as own`);
  const takers = await tx
    .select({ name: leaveType.name })
    .from(leaveType)
    .where(and(eq(leaveType.balanceSourceTypeId, p.leaveTypeId), ne(leaveType.id, p.leaveTypeId)))
    .orderBy(leaveType.name);

  const found = new Map<LeaveTypeDeleteBlocker, string>();
  if (facts.kinds.length > 0) found.set('records', `it has records (${facts.kinds.join(', ')})`);
  if (facts.own !== facts.versions) found.set('approvalRules', 'its approval rules name a company you do not administer');
  if (await leaveTypeReceivesReplacementCreditTx(tx, p.tenantId, p.leaveTypeId)) {
    found.set('replacementInUse', 'Replacement Credit is switched on and adds to it');
  }
  if (takers.length > 0) found.set('balanceSource', `another leave type takes its balance from it (${takers.map((t) => t.name).join(', ')})`);
  if (type.archivedAt == null) {
    const seen = await reachesSomebodySeenTx(tx, { leaveTypeId: p.leaveTypeId, defaultLineageId: type.defaultLineage, asOf: p.asOf });
    const [unseen] = seen ? [{ reaches: false }] : await tx.execute<{ reaches: boolean }>(
      sql`select app.leave_type_reaches_unseen(${p.leaveTypeId}::uuid, ${p.asOf}::date) as reaches`,
    );
    if (seen || unseen.reaches) found.set('entitledToday', 'employees are entitled to it today');
  }

  const blockers = LEAVE_TYPE_DELETE_BLOCKERS.filter((b) => found.has(b));
  return {
    verdict: {
      leaveTypeId: p.leaveTypeId,
      name: type.name,
      inactive: type.archivedAt != null,
      blockers,
      balanceTakers: takers.map((t) => t.name),
    },
    detail: blockers.map((b) => found.get(b)).join('; '),
  };
}

/** The Delete dialog's question, for one leave type, asked when it opens. Null when the type is gone. */
export async function leaveTypeDeleteCheck(
  ctx: SessionContext,
  p: { leaveTypeId: string; asOf?: string },
): Promise<LeaveTypeDeleteVerdict | null> {
  assertAdminDelete(ctx);
  return withTenant(ctx, async (tx) =>
    (await evaluateLeaveTypeDeleteTx(tx, {
      tenantId: ctx.tenantId, leaveTypeId: p.leaveTypeId, asOf: p.asOf ?? todayInKualaLumpur(),
    }))?.verdict ?? null);
}
