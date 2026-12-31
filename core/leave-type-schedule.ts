/**
 * dea9ee30 — THE AUTOMATIC ENTITLEMENT SCHEDULER OF ONE LEAVE TYPE, AS SETTINGS: the save, the stop, and what the section on
 * Leave Policy shows (80f9d462; it stood on Basic Information). The run itself is core/leave-entitlement-scheduler.ts; the rules both read are lib/leave-schedule.ts.
 *
 * NO ROW MEANS NEVER SAVED (owner decision D4). Such a leave type keeps today's monthly run (scripts/accrue-earned.ts). Once HR
 * has saved the section, on or off, only the section decides.
 *
 * WHAT A SAVE CHANGES. The settings row and one audit event with both sides. Never a ledger row: leave already given stays, and
 * what is still due is added by the next run.
 *
 * WHEN THE SYSTEM TURNS IT OFF. A leave type that is made inactive, loses its earning method, or stops having a yearly
 * entitlement cannot be on a schedule. `stopLeaveTypeScheduleTx` runs at the end of every write that can do that
 * (core/admin.ts), in the same transaction, and keeps the reason, which the section shows. It never turns itself on again.
 * Those writes hold the leave configuration lock alone, and a save of this section joins it, so neither misses the other.
 *
 * WHO. An administrator, asked here and again by the table's row security; the tab's action asks first. The leave type is read
 * with the tenant, so another tenant's is not found.
 */
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { leaveType, leaveTypeSchedule } from '../db/schema';
import { isAdmin, isGroupAdmin, withEffectiveGrants } from '../lib/authz-model';
import { creditRunCovers, isEarnedMethod } from '../lib/leave-earning';
import { generationRunStatus, readGenerationTotals, type GenerationRunStatus } from '../lib/leave-generation-status';
import {
  DEFAULT_SCHEDULE_HOUR,
  isScheduleHour,
  newJoinersFrom,
  nextSlot,
  scheduleBlockOf,
  schedulerReporting,
  type ScheduleBlock,
  type ScheduledLeaveType,
} from '../lib/leave-schedule';
import { todayInKualaLumpur } from '../lib/hr-date';
import { leaveEarningColumns } from './leave';
import { lockLeaveDependenciesWaitTx } from './leave-dependency-lock';
import { followsReplacementCredit, followsReplacementCreditTx } from './replacement-leave-link';
import { inTenantTransaction } from './tenant-transaction';

export type LeaveTypeScheduleSettings = { enabled: boolean; hour: number; existing: boolean; newJoiners: boolean };

/** A save the rules refuse, with a closed reason the screen translates. */
export type LeaveTypeScheduleRefusal = ScheduleBlock | 'hour' | 'missing';
export class LeaveTypeScheduleError extends Error {
  constructor(readonly reason: LeaveTypeScheduleRefusal) {
    super(`The Automatic Entitlement Scheduler could not be saved (${reason}).`);
    this.name = 'LeaveTypeScheduleError';
  }
}

/** The leave type and why it cannot be on a schedule. `lock`: no other save may change the answer before this one ends. */
async function blockOfTx(tx: Tx, ctx: SessionContext, leaveTypeId: string, lock: boolean): Promise<{ block: ScheduleBlock | null } | null> {
  const read = tx
    .select({ ...leaveEarningColumns, accrualMethod: leaveType.accrualMethod, accrualUnconfigured: leaveType.accrualUnconfigured, archivedAt: leaveType.archivedAt })
    .from(leaveType)
    .where(and(eq(leaveType.tenantId, ctx.tenantId), eq(leaveType.id, leaveTypeId)))
    .limit(1);
  const [type] = lock ? await read.for('share') : await read;
  return type ? { block: scheduleBlockOf(type, await followsReplacementCreditTx(tx, ctx, type)) } : null;
}

const settingsOf = (row: { enabled: boolean; runHour: number; includeExisting: boolean; includeNewJoiners: boolean }): LeaveTypeScheduleSettings => ({
  enabled: row.enabled,
  hour: row.runHour,
  existing: row.includeExisting,
  newJoiners: row.includeNewJoiners,
});

/** Saves the section. The same settings again write nothing, so a run that is due is not put off by a Save that changed nothing.
 *  80f9d462: on without an employee group is off. The section is optional and never stops the Save it is part of. */
export async function saveLeaveTypeSchedule(
  ctx: SessionContext,
  p: { leaveTypeId: string } & LeaveTypeScheduleSettings,
  outerTx?: Tx,
): Promise<{ changed: boolean }> {
  if (!isAdmin(ctx)) throw new Error('Only an HR administrator can change the Automatic Entitlement Scheduler.');
  if (!isScheduleHour(p.hour)) throw new LeaveTypeScheduleError('hour');
  const enabled = p.enabled && (p.existing || p.newJoiners);
  const after: LeaveTypeScheduleSettings = { enabled, hour: p.hour, existing: p.existing, newJoiners: p.newJoiners };
  return inTenantTransaction(ctx, outerTx, async (tx) => {
    // Shared: applications and runs go on beside it, a write that could stop the schedule does not. 0daeb440: it waits its turn
    // behind such a write, up to five seconds, instead of refusing at the first moment.
    await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, []);
    const type = await blockOfTx(tx, ctx, p.leaveTypeId, true);
    if (!type) throw new LeaveTypeScheduleError('missing');
    // Turning it off is always possible; so is keeping the time and groups of one that is off.
    if (enabled && type.block) throw new LeaveTypeScheduleError(type.block);
    const [row] = await tx.select().from(leaveTypeSchedule).where(eq(leaveTypeSchedule.leaveTypeId, p.leaveTypeId)).for('update');
    const before = row ? settingsOf(row) : null;
    if (before && row.stoppedReason === null && before.enabled === after.enabled && before.hour === after.hour && before.existing === after.existing && before.newJoiners === after.newJoiners) {
      return { changed: false };
    }
    // Since when each group is on without a break: kept while it stays on, so a missed year end is still made up.
    const since = (on: boolean, was: Date | null | undefined) => (after.enabled && on ? (was ?? sql`now()`) : null);
    const values = {
      enabled: after.enabled,
      runHour: after.hour,
      includeExisting: after.existing,
      includeNewJoiners: after.newJoiners,
      existingSince: since(after.existing, row?.existingSince),
      newJoinersSince: since(after.newJoiners, row?.newJoinersSince),
      stoppedReason: null,
      savedBy: ctx.userId ?? null,
      savedAt: sql`now()`,
    };
    await tx
      .insert(leaveTypeSchedule)
      .values({ leaveTypeId: p.leaveTypeId, tenantId: ctx.tenantId, ...values })
      .onConflictDoUpdate({ target: leaveTypeSchedule.leaveTypeId, set: values });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: p.leaveTypeId,
      eventType: 'leave-type.schedule-set',
      actor: actorOf(ctx),
      payload: { before, after },
    });
    return { changed: true };
  });
}

/** Whether the leave type is on a schedule, as a column of the caller's own statement, so a leave type without one costs none more.
 *  Only for a caller that already holds the leave configuration lock alone: no save of the section can then be under way. */
export const onScheduleSql = (leaveTypeId: string): SQL<boolean> =>
  sql<boolean>`exists (select 1 from leave_type_schedule own where own.leave_type_id = ${leaveTypeId}::uuid and own.enabled)`;

/** Turns the schedule off when the leave type, as it stands now in this transaction, cannot be on one. Nothing to do otherwise. */
export async function stopLeaveTypeScheduleTx(tx: Tx, ctx: SessionContext, leaveTypeId: string): Promise<void> {
  const [row] = await tx
    .select()
    .from(leaveTypeSchedule)
    .where(and(eq(leaveTypeSchedule.leaveTypeId, leaveTypeId), eq(leaveTypeSchedule.enabled, true)))
    .for('update');
  if (!row) return;
  const reason = (await blockOfTx(tx, ctx, leaveTypeId, false))?.block;
  if (!reason) return;
  await tx
    .update(leaveTypeSchedule)
    .set({ enabled: false, existingSince: null, newJoinersSince: null, stoppedReason: reason, savedBy: ctx.userId ?? null, savedAt: sql`now()` })
    .where(eq(leaveTypeSchedule.leaveTypeId, leaveTypeId));
  const before = settingsOf(row);
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'leave-type',
    aggregateId: leaveTypeId,
    eventType: 'leave-type.schedule-stopped',
    actor: actorOf(ctx),
    payload: { before, after: { ...before, enabled: false }, reason },
  });
}

/**
 * D4 — what is left for the monthly run (scripts/accrue-earned.ts): `{}` where no leave type has a schedule row, so that run is
 * exactly what it was; otherwise the leave types it covers that have none. Null when none is left: the run must then be stepped
 * over, because an empty list of leave types reads as all of them.
 */
export async function monthlyRunScope(ctx: SessionContext): Promise<{ leaveTypeIds?: string[] } | null> {
  return withTenant(ctx, async (tx) => {
    const saved = await tx.select({ id: leaveTypeSchedule.leaveTypeId }).from(leaveTypeSchedule);
    if (saved.length === 0) return {};
    const own = new Set(saved.map((r) => r.id));
    const types = await tx
      .select({ id: leaveType.id, ...leaveEarningColumns, accrualMethod: leaveType.accrualMethod })
      .from(leaveType)
      .where(and(eq(leaveType.tenantId, ctx.tenantId), isNull(leaveType.archivedAt)));
    const leaveTypeIds = types.filter((t) => creditRunCovers(t) && !own.has(t.id)).map((t) => t.id);
    return leaveTypeIds.length > 0 ? { leaveTypeIds } : null;
  });
}

/** What the section shows. Instants are ISO strings. */
export type LeaveTypeScheduleView = LeaveTypeScheduleSettings & {
  /** Why it cannot be turned on, or null. */
  block: ScheduleBlock | null;
  /** Why the system turned it off, and when; null when HR did, or while it is on. */
  stopped: { reason: ScheduleBlock; at: string } | null;
  /** Never saved, and the monthly run adds this leave type's leave: "Disabled" alone would not be the whole truth (D4). */
  monthlyRun: boolean;
  /** 1 January of this year: who is a New Joiner today. */
  newJoinersFrom: string;
  /** The newest automatic run that holds this leave type, as it went for this type. The employee groups of that hour together. */
  last: {
    at: string;
    status: GenerationRunStatus;
    /** Employees. Null while it runs, when it stopped before any employee, and for an administrator of some companies only. */
    added: number | null;
    failed: number | null;
  } | null;
  /** Null while it is off, and while the background scheduler has not been heard from. */
  next: string | null;
};

/** What the database holds of one leave type's schedule: its row, and the runs of the newest hour that held the leave type. */
export type StoredLeaveTypeSchedule = {
  schedule: {
    enabled: boolean; run_hour: number; include_existing: boolean; include_new_joiners: boolean; stopped_reason: ScheduleBlock | null;
    saved_at: string; checked_at: string | null;
  } | null;
  runs: LastRun[] | null;
};
type LastRun = { status: string; at: string; summary: unknown };

/**
 * The same, as a column of Leave Policy's own statement over the leave types (core/read.ts listLeaveTypeApplicationRules),
 * so opening the tab costs no statement more. Null for every other leave type, and for all of them when no id is given.
 */
export function leaveTypeScheduleSql(leaveTypeId: string | null): SQL<StoredLeaveTypeSchedule | null> {
  if (leaveTypeId === null) return sql<StoredLeaveTypeSchedule | null>`null::json`;
  const holdsType = (run: 'newest' | 'run') => sql`${sql.raw(run)}.tenant_id = leave_type.tenant_id and ${sql.raw(run)}.execution_type = 'scheduler'
    and ${sql.raw(run)}.leave_type_ids @> jsonb_build_array(${leaveTypeId}::text)`;
  return sql<StoredLeaveTypeSchedule | null>`case when leave_type.id = ${leaveTypeId}::uuid then json_build_object(
    'schedule', (select row_to_json(stored) from (select own.enabled, own.run_hour, own.include_existing, own.include_new_joiners, own.stopped_reason, own.saved_at,
        (select max(looked.checked_at) from leave_type_schedule looked where looked.tenant_id = own.tenant_id and looked.enabled) as checked_at
      from leave_type_schedule own where own.leave_type_id = leave_type.id) stored),
    'runs', (select json_agg(json_build_object('status', run.status, 'at', coalesce(run.started_at, run.created_at), 'summary', run.summary))
      from leave_generation_run run where ${holdsType('run')} and run.slot_at = (
        select newest.slot_at from leave_generation_run newest where ${holdsType('newest')} order by newest.slot_at desc limit 1))) end`;
}

/** What the section shows of it. `type`: the leave type as the page has read it. */
export function leaveTypeScheduleView(
  ctx: SessionContext,
  type: ScheduledLeaveType & { id: string },
  stored: StoredLeaveTypeSchedule | null,
  now: Date = new Date(),
): LeaveTypeScheduleView {
  if (!isAdmin(ctx)) throw new Error('Only an HR administrator can see the Automatic Entitlement Scheduler.');
  const s = stored?.schedule ?? null;
  const block = scheduleBlockOf(type, followsReplacementCredit(type, ctx));
  const savedAt = s ? new Date(s.saved_at) : now;
  const reporting = s !== null && schedulerReporting({ checkedAt: s.checked_at ? new Date(s.checked_at) : null, savedAt, now });
  return {
    enabled: s?.enabled ?? false,
    hour: s?.run_hour ?? DEFAULT_SCHEDULE_HOUR,
    existing: s?.include_existing ?? false,
    newJoiners: s?.include_new_joiners ?? false,
    block,
    stopped: s?.stopped_reason ? { reason: s.stopped_reason, at: savedAt.toISOString() } : null,
    // The run visits every Annual Leave, and adds days only for a method that builds up.
    monthlyRun: s === null && block === null && creditRunCovers(type) && isEarnedMethod(type.accrualMethod),
    newJoinersFrom: newJoinersFrom(todayInKualaLumpur(now)),
    last: lastExecution(stored?.runs ?? [], type.id, isGroupAdmin(withEffectiveGrants(ctx))),
    next: s?.enabled && reporting ? nextSlot(s.run_hour, now).at.toISOString() : null,
  };
}

/** One hour has a run for each employee group. Together they are this leave type's last execution, by the one status rule. */
function lastExecution(runs: readonly LastRun[], leaveTypeId: string, seesEveryCompany: boolean): LeaveTypeScheduleView['last'] {
  if (runs.length === 0) return null;
  const at = new Date(Math.min(...runs.map((r) => new Date(r.at).getTime()))).toISOString();
  if (runs.some((r) => r.status === 'running')) return { at, status: 'running', added: null, failed: null };
  const totals = runs.map((r) => readGenerationTotals(r.summary));
  const own = totals.flatMap((t) => t?.types.filter((x) => x.leaveTypeId === leaveTypeId) ?? []);
  const sum = (of: (t: (typeof own)[number]) => number) => own.reduce((n, t) => n + of(t), 0);
  const added = sum((t) => t.added);
  const failed = sum((t) => t.failed);
  const others = sum((t) => t.upToDate + Object.values(t.notGranted).reduce((n, x) => n + x, 0));
  // A run without totals stopped before its first employee. One with no line for this leave type had nobody to look at.
  const stopped = totals.some((t) => t === null);
  const counted = seesEveryCompany && totals.some((t) => t !== null);
  return {
    at,
    status: generationRunStatus({ processed: added + others > 0, error: failed > 0 || stopped }),
    added: counted ? added : null,
    failed: counted ? failed : null,
  };
}
