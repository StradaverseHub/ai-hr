/**
 * Leave Encashment (ADR-0069) — LEAVE-SIDE ONLY: the Annual Leave balances frozen at a resignation, and what HR may still
 * do with them. Deliberately does NO salary math, NO RM conversion, NO payroll logic — see ADR-0069 for the full scope
 * boundary and the enforcement design (one DB trigger + one UX pre-check + sweep skip-filters).
 *
 * a708233b — NOTHING FREEZES A BALANCE ANY MORE. The per-company Encashment policy and the freeze it switched on when a
 * resignation was accepted are gone: accepting a resignation leaves the balance and every waiting Annual Leave request as
 * they are, and payroll's leaver list shows the live balance. `leave_encashment_policy` and its rows stay in the database
 * and nothing reads them. A balance that was frozen before still counts, exactly as before: payroll uses its figure
 * (`encashableDaysForEmployment`), the ledger trigger blocks writes, and HR can adjust or unfreeze it on Personnel.
 */
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { annualLeaveTypeOf } from '../lib/leave-type-role';
import { leaveDaysAreThisSystems } from './leave-charge';
import { lockLeaveDependenciesTx, lockLeaveDependencyReadConfigurationTx } from './leave-dependency-lock';
import {
  employment,
  leaveEncashmentSnapshot,
  leaveRequest,
  leaveType,
} from '../db/schema';

export class LeaveEncashmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LeaveEncashmentError';
  }
}

/** Stable message prefix so the client can map this to a translated string (messages/*.json
 *  people.encashment / leave error keys) without depending on the full English sentence. */
export const LEAVE_BALANCE_FROZEN_PREFIX = 'LEAVE_BALANCE_FROZEN';

export class LeaveBalanceFrozenError extends LeaveEncashmentError {
  constructor(message = `${LEAVE_BALANCE_FROZEN_PREFIX}: this leave balance is frozen for encashment and cannot be changed.`) {
    super(message);
    this.name = 'LeaveBalanceFrozenError';
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ─── a frozen balance ──────────────────────────────────────────────────────────────────────────────────────────

/** The active (status='frozen') snapshot for an employment+type, if any. Used by the requestLeave
 *  pre-check and the sweep skip-filters. */
export async function frozenSnapshotFor(tx: Tx, employmentId: string, leaveTypeId: string) {
  const [row] = await tx
    .select()
    .from(leaveEncashmentSnapshot)
    .where(
      and(
        eq(leaveEncashmentSnapshot.employmentId, employmentId),
        eq(leaveEncashmentSnapshot.leaveTypeId, leaveTypeId),
        eq(leaveEncashmentSnapshot.status, 'frozen'),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The tenant's Annual Leave type id, or null if none exists (documented skip — see ADR-0069 §5/§8).
 *
 *  d5444f97 — found by what the type IS (lib/leave-type-role.ts: its role, the seeded code only for a type nobody has
 *  classified), never by the code ANNUAL alone. A tenant that archived the seeded ANNUAL and runs Annual Leave under its
 *  own code was otherwise read at the archived type's old balance. Payroll's leaver list asks here for the live balance,
 *  so it is the same leave type a balance was frozen for. */
export async function annualLeaveTypeIdTx(tx: Tx, tenantId: string): Promise<string | null> {
  const types = await tx
    .select({ id: leaveType.id, role: leaveType.role, code: leaveType.code, archivedAt: leaveType.archivedAt })
    .from(leaveType)
    .where(eq(leaveType.tenantId, tenantId));
  return annualLeaveTypeOf(types)?.id ?? null;
}

// ─── overrides ───────────────────────────────────────────────────────────────────────────────────────

/** Participating order: configuration -> employment -> snapshot. The initial read nominates an
 * RLS-visible subject only. Every refusal must leave the entire caller transaction rolled back. */
async function lockedEncashmentSnapshotTx(tx: Tx, ctx: SessionContext, snapshotId: string) {
  await lockLeaveDependencyReadConfigurationTx(tx, ctx.tenantId);
  const [nominated] = await tx.select({ employmentId: leaveEncashmentSnapshot.employmentId })
    .from(leaveEncashmentSnapshot).where(eq(leaveEncashmentSnapshot.id, snapshotId)).limit(1);
  if (!nominated) throw new LeaveEncashmentError('Leave encashment snapshot not found (or not visible).');
  await lockLeaveDependenciesTx(tx, ctx.tenantId, [nominated.employmentId]);
  const snap = await (async () => {
    try {
      const [row] = await tx.select().from(leaveEncashmentSnapshot)
        .where(eq(leaveEncashmentSnapshot.id, snapshotId)).limit(1).for('update', { noWait: true });
      return row;
    } catch {
      throw new LeaveEncashmentError('That encashment snapshot is busy; review it again.');
    }
  })();
  if (!snap || snap.employmentId !== nominated.employmentId) {
    throw new LeaveEncashmentError('That encashment snapshot changed; review it again.');
  }
  return snap;
}

/** Admin-only (RLS), reason mandatory. Re-opens ledger writes for this employment+type by flipping the
 *  snapshot to 'unfrozen' (the freeze trigger's EXISTS predicate no longer matches). */
export async function unfreezeEncashment(ctx: SessionContext, p: { snapshotId: string; reason: string }) {
  const snapshotId = p.snapshotId;
  const reason = p.reason?.trim();
  if (!reason) throw new LeaveEncashmentError('A reason is required to unfreeze a leave encashment snapshot.');
  return withTenant(ctx, async (tx) => {
    const snap = await lockedEncashmentSnapshotTx(tx, ctx, snapshotId);
    if (snap.status !== 'frozen') throw new LeaveEncashmentError('This snapshot is already unfrozen.');
    await tx
      .update(leaveEncashmentSnapshot)
      .set({ status: 'unfrozen', updatedAt: sql`now()` })
      .where(eq(leaveEncashmentSnapshot.id, snap.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-encashment-snapshot',
      aggregateId: snap.id,
      eventType: 'leave-encashment.unfrozen',
      actor: actorOf(ctx),
      subjectEmploymentId: snap.employmentId,
      payload: { reason },
    });
    return { status: 'unfrozen' as const };
  });
}

/** Admin-only (RLS), reason mandatory. Sets the manual override figure AND re-locks (status -> 'frozen') —
 *  there is no separate "recalculate" verb; unfreeze + adjust are the two HR powers the request grants. */
export async function adjustEncashment(
  ctx: SessionContext,
  p: { snapshotId: string; overrideDays: number; reason: string },
) {
  const snapshotId = p.snapshotId;
  const reason = p.reason?.trim();
  if (!reason) throw new LeaveEncashmentError('A reason is required to adjust a leave encashment figure.');
  if (!(Number.isFinite(p.overrideDays) && p.overrideDays >= 0)) {
    throw new LeaveEncashmentError('The adjusted figure must be zero or a positive number of days.');
  }
  const overrideDays = round2(p.overrideDays);
  return withTenant(ctx, async (tx) => {
    const snap = await lockedEncashmentSnapshotTx(tx, ctx, snapshotId);
    const before = { overrideDays: snap.overrideDays, status: snap.status };
    await tx
      .update(leaveEncashmentSnapshot)
      .set({ overrideDays: overrideDays.toFixed(2), overrideReason: reason, status: 'frozen', updatedAt: sql`now()` })
      .where(eq(leaveEncashmentSnapshot.id, snap.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-encashment-snapshot',
      aggregateId: snap.id,
      eventType: 'leave-encashment.adjusted',
      actor: actorOf(ctx),
      subjectEmploymentId: snap.employmentId,
      payload: { before, after: { overrideDays, status: 'frozen' }, reason },
    });
    return { status: 'frozen' as const, overrideDays };
  });
}

// ─── reads ───────────────────────────────────────────────────────────────────────────────────────────

/** Approved Annual Leave days for an employment dated AFTER the last working day — already debited at
 *  approval, but never to be taken (the employee's last working day has passed). Powers the "N day(s) fall
 *  after the last working day" hint on the people-page card; the correction path is unfreeze -> cancel
 *  those requests -> adjust (re-locks). Read-only, no events.append (CLAUDE.md skip rule).
 *
 *  3f15ffdb (r362) — MIGRATED HISTORY WAS EXCLUDED, because this hint's premise ("already debited at
 *  approval") was false for it: a record loaded by Leave History Data Import carried no ledger debit by
 *  design (migration 0490). Counting one would have raised a hint whose own documented remedy does not
 *  work — cancelling such a request gives back nothing, correctly, since nothing was ever charged — and
 *  would have sent an HR admin round a loop that cannot close.
 *
 *  ⚠️ r367 (073233bb) — THE PREMISE IS NOW TRUE FOR MOST OF THEM, SO THE TEST MOVED TO THE LEDGER. The
 *  import writes the matching debit by default, so a charged imported record dated after the last working
 *  day IS a debited day that will never be taken — exactly what this hint is for — and its remedy now
 *  works, because cancelling it reverses a real charge. Excluding it would have been the new defect:
 *  encashment frozen off a ledger balance that includes days the employee cannot take, with nothing on
 *  the card saying so, in the one figure this whole item exists because it is PAID OUT.
 *
 *  `leaveDaysAreThisSystems()` (core/leave-charge.ts) is the same predicate core/payroll.ts now uses: an
 *  UNCHARGED imported record is still excluded — r362's reasoning above applies to it word for word, and
 *  `openingBalancesAreNet = true` still produces it — and everything else is counted as before. */
export async function approvedLeaveDaysAfter(
  tx: Tx,
  employmentId: string,
  leaveTypeId: string,
  lastWorkingDay: string,
): Promise<number> {
  const [row] = await tx
    .select({ sum: sql<string>`coalesce(sum(${leaveRequest.days}), 0)` })
    .from(leaveRequest)
    .where(
      and(
        eq(leaveRequest.employmentId, employmentId),
        eq(leaveRequest.leaveTypeId, leaveTypeId),
        eq(leaveRequest.status, 'approved'),
        leaveDaysAreThisSystems(),
        gt(leaveRequest.startDate, lastWorkingDay),
      ),
    );
  return Number(row?.sum ?? 0);
}

export type EncashmentSnapshotView = {
  id: string;
  leaveTypeId: string;
  balanceDays: number;
  encashableDays: number;
  overrideDays: number | null;
  days: number; // effective = overrideDays ?? encashableDays
  status: 'frozen' | 'unfrozen';
  calculatedAsOf: string;
  overrideReason: string | null;
};

/** The most recent snapshot for an employment (any leave type — currently always Annual Leave), for the
 *  people-page card. Null if none exists: nothing has frozen a balance since a708233b. */
export function encashmentSnapshotForEmployment(ctx: SessionContext, employmentId: string) {
  return withTenant(ctx, tx => encashmentSnapshotForEmploymentTx(tx, ctx, employmentId));
}

/** Explicit owner read seam for a caller-held scoped report snapshot. */
export async function encashmentSnapshotForEmploymentTx(tx: Tx, ctx: SessionContext, employmentId: string) {
    const [row] = await tx
      .select()
      .from(leaveEncashmentSnapshot)
      .where(eq(leaveEncashmentSnapshot.employmentId, employmentId))
      .orderBy(sql`${leaveEncashmentSnapshot.createdAt} desc`)
      .limit(1);
    if (!row) return null;
    return encashmentSnapshotView(row);
  }

/** Set-wise form of encashmentSnapshotForEmploymentTx for a caller-held scoped snapshot (the Personnel
 *  export): the same RLS read and the same latest-by-`created_at desc` pick per employment, in ONE
 *  statement for every employment. An employment with no snapshot is absent from the map (the single
 *  read's null). */
export async function encashmentSnapshotsForEmploymentsTx(
  tx: Tx,
  ctx: SessionContext,
  employmentIds: readonly string[],
): Promise<Map<string, EncashmentSnapshotView>> {
  const ids = [...new Set(employmentIds)];
  const views = new Map<string, EncashmentSnapshotView>();
  if (!ids.length) return views;
  const rows = await tx
    .selectDistinctOn([leaveEncashmentSnapshot.employmentId])
    .from(leaveEncashmentSnapshot)
    .where(inArray(leaveEncashmentSnapshot.employmentId, ids))
    .orderBy(leaveEncashmentSnapshot.employmentId, sql`${leaveEncashmentSnapshot.createdAt} desc`);
  for (const row of rows) views.set(row.employmentId, encashmentSnapshotView(row));
  return views;
}

function encashmentSnapshotView(row: typeof leaveEncashmentSnapshot.$inferSelect): EncashmentSnapshotView {
  const encashableDays = Number(row.encashableDays);
  const overrideDays = row.overrideDays != null ? Number(row.overrideDays) : null;
  return {
    id: row.id,
    leaveTypeId: row.leaveTypeId,
    balanceDays: Number(row.balanceDays),
    encashableDays,
    overrideDays,
    days: overrideDays ?? encashableDays,
    status: row.status,
    calculatedAsOf: row.calculatedAsOf,
    overrideReason: row.overrideReason,
  };
}

export type EncashmentForPayroll = {
  leaveTypeId: string;
  days: number; // effective figure = overrideDays ?? encashableDays
  balanceDays: number;
  status: 'frozen' | 'unfrozen';
  calculatedAsOf: string;
  overridden: boolean;
};

/**
 * THE Payroll integration point. This product has no external/HTTP API between modules — every module
 * boundary here is an in-process exported function (core/payroll.ts already reads leave_ledger directly).
 * This export IS the "API design for Payroll integration" deliverable: Payroll gets day-counts only, never
 * money. Must run inside an existing transaction (payroll's leaverAdvisory already holds one).
 */
export async function encashableDaysForEmployment(tx: Tx, employmentId: string): Promise<EncashmentForPayroll | null> {
  const [row] = await tx
    .select()
    .from(leaveEncashmentSnapshot)
    .where(and(eq(leaveEncashmentSnapshot.employmentId, employmentId), eq(leaveEncashmentSnapshot.status, 'frozen')))
    // d5444f97 — one frozen row per leave type is allowed, and the type that is Annual Leave can change (a new code after
    // the old one is archived). The latest one answers, as it does on the employee's profile card above.
    .orderBy(sql`${leaveEncashmentSnapshot.createdAt} desc`)
    .limit(1);
  if (!row) return null;
  const encashableDays = Number(row.encashableDays);
  const overrideDays = row.overrideDays != null ? Number(row.overrideDays) : null;
  return {
    leaveTypeId: row.leaveTypeId,
    days: overrideDays ?? encashableDays,
    balanceDays: Number(row.balanceDays),
    status: row.status,
    calculatedAsOf: row.calculatedAsOf,
    overridden: overrideDays != null,
  };
}
