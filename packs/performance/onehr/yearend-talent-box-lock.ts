// The BU CEO's and calibrator's Talent Box lock, and who may not lock on a calibration table because of it.
// The talent status ratio is not asked here: it holds only the BG CEO's lock (`ratioBgLockRefusal`).
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/schema/onehr_yearend';
import type { LeaderAbility, LeaderCycle } from './access-leader';
import type { CalibAxis } from './yearend-released-band';
import { LOCK_ON_TALENT_BOX, NO_SEAT, SWITCHED_OFF } from './yearend-calib-table-model';
import { loadTalentBox, type BoxResult } from './yearend-talent-box-service';
import type { TableDeps } from './yearend-calib-table-service';
import type { LockRow } from './yearend-calib-lock-gate';

export const BOX_LOCKED_DONE = 'Calibration locked and with your BG CEO.';
export const BOX_ALREADY_LOCKED = 'Already locked.';
export const NO_STEP_LIST = "The Talent Box step list isn't set up here, so this can't be locked.";
export const NO_CURVE = "The calibration curve isn't set up for this lock, so it is refused.";
export const SAVE_FIRST = 'Save Performance and Potential first, then the Talent Box locks.';
export const NOBODY_POTENTIAL = 'Nobody in this group has a potential band yet, so there is nothing to calibrate. Locking it would tell the tier above that it was reviewed.';

/** Who locks on the Talent Box (OneHR's `calib_tbox_people` and its table Saves). */
export interface TboxStep {
  named(userId: number): Promise<boolean>;
  /** Both tables saved, or both already locked. */
  ready(scopeKey: string): Promise<boolean>;
}
export interface BoxLockWiring {
  step?: TboxStep;
  /** The curve rule, as `lockGate` of `yearend-calib-lock-gate` answers it. */
  curve?: (axis: CalibAxis, rows: readonly LockRow[]) => Promise<string | null>;
}

type StepSeat = Pick<TableDeps, 'seat' | 'memberKeys'> & { access: { viewerId: number } };

/** A named calibrator's box covers their groups and their units, except units calibrated together. */
const onStep = async (step: TboxStep, deps: StepSeat): Promise<boolean> =>
  (deps.seat === 'cg' || deps.memberKeys.length === 1) && step.named(deps.access.viewerId);

/** Why this person can't lock on a calibration table, or null. Without the list, nobody can. */
export async function directLockRefusal(step: TboxStep | undefined, deps: StepSeat): Promise<string | null> {
  if (!step) return NO_STEP_LIST;
  return (await onStep(step, deps)) ? LOCK_ON_TALENT_BOX : null;
}

export async function lockTalentBox(tx: Tx, deps: TableDeps, wiring: BoxLockWiring): Promise<BoxResult> {
  const no = (error: string): BoxResult => ({ ok: false, error });
  if (!deps.access.module('pm')) return no(SWITCHED_OFF);
  if (!deps.seatHeld) return no(NO_SEAT);
  // The host hands the ability straight to the access rules; the table's type names only its move abilities.
  const refusal = deps.access.leaderRefusal as unknown as (a: LeaderAbility, c: LeaderCycle) => string | null;
  const off = refusal(deps.seat === 'cg' ? 'cg.lock' : 'bu.lock', { name: deps.cycle.name, unitOut: null });
  if (off) return no(off);
  for (const axis of ['pm', 'pot'] as const) {
    const why = await deps.windowClosed(axis) ?? deps.joinReadOnly ?? await deps.closedByBg(axis);
    if (why) return no(why);
  }
  if (!wiring.step) return no(NO_STEP_LIST);
  if (await onStep(wiring.step, deps) && !await wiring.step.ready(deps.scopeKey)) return no(SAVE_FIRST);
  if (!wiring.curve) return no(NO_CURVE);
  const box = await loadTalentBox(tx, deps);
  if (!box.people.some((p) => p.pot.band !== null && !p.pot.isDefault)) return no(NOBODY_POTENTIAL);
  for (const axis of ['pm', 'pot'] as const) {
    const why = await wiring.curve(axis, box.people.map((p) => ({ shown: p[axis].band, isDefault: p[axis].isDefault })));
    if (why) return no(why);
  }
  const t = y.onehrYeCalibSession;
  const sessions = await tx.select({ key: t.scopeKey }).from(t).where(and(eq(t.tenantId, deps.tenantId),
    eq(t.cycleId, deps.cycle.id), inArray(t.axis, ['pm', 'pot']), eq(t.tier, 'buceo'), inArray(t.scopeKey, [...deps.memberKeys]),
    isNotNull(t.lockedAt)));
  const open = deps.memberKeys.filter((key) => sessions.filter((x) => x.key === key).length < 2);
  if (!open.length) return no(BOX_ALREADY_LOCKED);
  // A database refusal throws, so the caller's transaction drops every unit and any special pass used.
  for (const key of open) {
    // Units calibrated together keep one session each, holding that unit's own people.
    const own = key.startsWith('grp:') ? deps.people : deps.people.filter((p) => p.company === key);
    if (!own.length) continue;
    const list = sql`ARRAY[${sql.join(own.map((p) => sql`${p.id}`), sql`, `)}]::integer[]`;
    await tx.execute(sql`SELECT app.onehr_ye_tbox_lock(${deps.cycle.id}::integer, ${key}::text, ${list})`);
  }
  return { ok: true, message: BOX_LOCKED_DONE, box: await loadTalentBox(tx, deps) };
}
