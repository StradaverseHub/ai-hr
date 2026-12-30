// The BU CEO's and calibrator's Talent Box lock, and who may not lock on a calibration table because of it.
// The talent status ratio is not asked here: it holds only the BG CEO's lock (`ratioBgLockRefusal`).
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/schema/onehr_yearend';
import type { LeaderAbility, LeaderCycle } from './access-leader';
import type { CalibAxis } from './yearend-released-band';
import { LOCK_ON_TALENT_BOX, NO_SEAT, SWITCHED_OFF } from './yearend-calib-table-model';
import { loadTalentBox, unitLocked, type BoxResult } from './yearend-talent-box-service';
import { boxStamp } from './yearend-talent-box-stamp';
import type { BoxDeps } from './yearend-talent-box-service';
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
  // Units calibrated together keep one session each, holding that unit's own people.
  const ownOf = (key: string) => (key.startsWith('grp:') ? deps.people : deps.people.filter((p) => p.company === key));
  const open: string[] = [];
  for (const key of deps.memberKeys) {
    const ids = ownOf(key).map((p) => p.id);
    if (!(await unitLocked(tx, deps.cycle.id, 'pm', key, ids) && await unitLocked(tx, deps.cycle.id, 'pot', key, ids))) open.push(key);
  }
  if (!open.length) return no(BOX_ALREADY_LOCKED);
  // A database refusal throws, so the caller's transaction drops every unit and any special pass used.
  for (const key of open) {
    const own = ownOf(key);
    if (!own.length) continue;
    const list = sql`ARRAY[${sql.join(own.map((p) => sql`${p.id}`), sql`, `)}]::integer[]`;
    await tx.execute(sql`SELECT app.onehr_ye_tbox_lock(${deps.cycle.id}::integer, ${key}::text, ${list})`);
  }
  return { ok: true, message: BOX_LOCKED_DONE, box: await loadTalentBox(tx, deps) };
}

export const BOX_CHANGED = 'The Talent Box changed since you opened it. Check it, then lock again.';
export const NOBODY_HERE = 'Nobody is in this box yet, so there is nothing to lock.';

/** The BG CEO's lock: the whole group, both axes, in the caller's one transaction. `seen` is the stamp of the page's box. */
export async function lockBgTalentBox(tx: Tx, deps: BoxDeps, seen: string): Promise<BoxResult> {
  const no = (error: string): BoxResult => ({ ok: false, error });
  if (!deps.access.module('pm')) return no(SWITCHED_OFF);
  if (deps.seat !== 'bg' || !deps.seatHeld) return no(NO_SEAT);
  const refusal = deps.access.leaderRefusal as unknown as (a: LeaderAbility, c: LeaderCycle) => string | null;
  const off = refusal('bg.lock', { name: deps.cycle.name, unitOut: null });
  if (off) return no(off);
  for (const axis of ['pm', 'pot'] as const) {
    const why = await deps.windowClosed(axis);
    if (why) return no(why);
  }
  if (!deps.wholeRefusal || !deps.ratioLock) return no(NO_CURVE);
  const open = await deps.wholeRefusal() ?? await deps.releasedRefusal?.();
  if (open) return no(open);
  const box = await loadTalentBox(tx, deps);
  if (!box.people.length) return no(NOBODY_HERE);
  if (boxStamp(box.people) !== seen) return no(BOX_CHANGED);
  const ratio = await deps.ratioLock(box.people);
  if (ratio.refusal) return no(ratio.refusal);
  const ids = box.people.map((p) => p.id);
  const list = sql`ARRAY[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::integer[]`;
  let locked = 0;
  for (const axis of ['pm', 'pot']) {
    const res: unknown = await tx.execute(sql`SELECT app.onehr_ye_bg_tbox_locked(${deps.cycle.id}::integer, ${axis}::text, ${deps.scopeKey}::text, ${list}) AS locked`);
    const [row] = ((res as { rows?: { locked?: boolean }[] }).rows ?? res) as { locked?: boolean }[];
    if (row?.locked === true) locked += 1;
  }
  if (locked === 2) return no(BOX_ALREADY_LOCKED);
  // A database refusal throws, so the caller's transaction drops both axes and any special pass used.
  await ratio.usePass?.(ids);
  await tx.execute(sql`SELECT app.onehr_ye_bg_tbox_lock(${deps.cycle.id}::integer, ${deps.scopeKey}::text, ${list})`);
  return { ok: true, message: BOX_LOCKED_DONE, box: await loadTalentBox(tx, deps) };
}
