/**
 * 80f9d462 — THE TICKS NEW JOINERS AND RESIGNEES OF ONE LEAVE TYPE, AS SETTINGS: the save, and what "Allow proration" on Leave Policy
 * shows. What a tick means, and for whom, is lib/leave-proration.ts; the engines read the rows with the leave type
 * (core/leave-proration-rules.ts).
 *
 * WHAT A SAVE CHANGES. It adds one row that counts from today and one audit event with both sides. Never a ledger row: a person
 * follows the row in force when they joined, or when their last day was recorded, so nobody's balance moves (owner decision D6). The
 * Leave Cycle and the legal minimum of the new row are the ones in force. A change of the Leave Cycle writes its own row, by the
 * trigger of migration 11160, also when the background job makes the change.
 *
 * THE TICKS ARE SAVED WHATEVER THE LEAVE CYCLE IS. Where they decide nothing now they are grey on the screen, and count again once the
 * Leave Cycle or the Earning Method lets them.
 *
 * WHO. An administrator, asked here and again by the table's row security; the tab's action asks first. The leave type is read
 * with the tenant, so another tenant's is not found.
 */
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { leaveType, leaveTypeProrationRule } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { leaveTypeHasNoBalance } from '../lib/leave-entitlement-type';
import { lockLeaveDependenciesWaitTx } from './leave-dependency-lock';
import { followsReplacementCredit, type FollowingFact } from './replacement-leave-link';
import { inTenantTransaction } from './tenant-transaction';

/** `joiners`: New Joiners get the part of the year from the joining date. `leavers`: Resignees keep the part up to the last day. */
export type LeaveTypeProrationTicks = { joiners: boolean; leavers: boolean };

/** The leave type is no longer there, or is another organisation's. */
export class LeaveTypeProrationError extends Error {
  readonly reason = 'missing';
  constructor() {
    super('The proration of this leave type could not be saved: the leave type is no longer there.');
    this.name = 'LeaveTypeProrationError';
  }
}

/** Saves the two ticks. The same ticks again write nothing. */
export async function saveLeaveTypeProration(ctx: SessionContext, p: { leaveTypeId: string } & LeaveTypeProrationTicks, outerTx?: Tx): Promise<{ changed: boolean }> {
  if (!isAdmin(ctx)) throw new Error('Only an HR administrator can change the proration of a leave type.');
  return inTenantTransaction(ctx, outerTx, async (tx) => {
    // Shared, like the scheduler beside it (core/leave-type-schedule.ts): runs and applications go on.
    await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, []);
    // Alone on the leave type: a change of its Leave Cycle writes a row too, and the two must not be read past each other.
    const [type] = await tx.select({ id: leaveType.id }).from(leaveType).where(and(eq(leaveType.tenantId, ctx.tenantId), eq(leaveType.id, p.leaveTypeId))).for('no key update');
    if (!type) throw new LeaveTypeProrationError();
    const [last] = await tx
      .select()
      .from(leaveTypeProrationRule)
      .where(and(eq(leaveTypeProrationRule.tenantId, ctx.tenantId), eq(leaveTypeProrationRule.leaveTypeId, p.leaveTypeId)))
      .orderBy(desc(leaveTypeProrationRule.effectiveFrom), desc(leaveTypeProrationRule.savedAt))
      .limit(1);
    // Every leave type has a row from the moment it is created (migration 11160).
    if (!last) throw new LeaveTypeProrationError();
    const before: LeaveTypeProrationTicks = { joiners: last.prorateJoiners, leavers: last.prorateLeavers };
    const after: LeaveTypeProrationTicks = { joiners: p.joiners, leavers: p.leavers };
    if (before.joiners === after.joiners && before.leavers === after.leavers) return { changed: false };
    await tx.insert(leaveTypeProrationRule).values({
      tenantId: ctx.tenantId,
      leaveTypeId: p.leaveTypeId,
      cycle: last.cycle,
      prorateJoiners: after.joiners,
      prorateLeavers: after.leavers,
      keepsFullDays: last.keepsFullDays,
      // Never before the last row: on the day of the release that one counts from the next day.
      effectiveFrom: sql`greatest((now() at time zone 'Asia/Kuala_Lumpur')::date, ${last.effectiveFrom}::date)`,
      savedBy: ctx.userId ?? null,
    });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: p.leaveTypeId,
      eventType: 'leave-type.proration-set',
      actor: actorOf(ctx),
      payload: { before, after },
    });
    return { changed: true };
  });
}

/** What the section needs of the database: the ticks in force and what can make them grey. */
export type LeaveTypeProrationView = LeaveTypeProrationTicks & {
  /** The days are treated as a legal minimum that everybody gets in full (owner decision D1). */
  keepsFullDays: boolean;
  /** For a leave type without a Leave Cycle of its own: 'anniversary' when every company has that one, 'calendar' otherwise. */
  companyCycle: 'anniversary' | 'calendar';
};

/** The same as a column of the statement that reads the scheduler of the leave type (core/read.ts listLeaveTypeApplicationRules), so
 *  opening the tab costs no statement more. Null for every other leave type, and for all of them when no id is given. */
export function leaveTypeProrationSql(leaveTypeId: string | null): SQL<LeaveTypeProrationView | null> {
  if (leaveTypeId === null) return sql<LeaveTypeProrationView | null>`null::json`;
  return sql<LeaveTypeProrationView | null>`case when leave_type.id = ${leaveTypeId}::uuid then (select json_build_object(
      'joiners', own.prorate_joiners, 'leavers', own.prorate_leavers, 'keepsFullDays', own.keeps_full_days,
      'companyCycle', case when (select bool_and(c.leave_cycle = 'anniversary') from company c where c.tenant_id = own.tenant_id) then 'anniversary' else 'calendar' end)
    from leave_type_proration_rule own where own.leave_type_id = leave_type.id and own.tenant_id = leave_type.tenant_id
    order by own.effective_from desc, own.saved_at desc limit 1) end`;
}

/** Whether Leave Policy has the section at all: not for a leave type that gives no days of its own over a year. */
export function leaveTypeHasProration(ctx: SessionContext, type: FollowingFact & { entitlementType: string | null; balanceSourceTypeId: string | null }): boolean {
  return !leaveTypeHasNoBalance(type) && !followsReplacementCredit(type, ctx) && type.balanceSourceTypeId == null;
}
