// The Talent Box step of a named BU CEO or calibrator: Performance, then Potential, then the box. Who is named, the
// Save of each part, what is left, and the super admin's list with Add and Remove.
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import type { LeaderAbility, LeaderCycle } from './access-leader';
import { NO_SEAT, SWITCHED_OFF } from './yearend-calib-table-model';
import { loadTalentBox } from './yearend-talent-box-service';
import type { TableDeps } from './yearend-calib-table-service';
import { directLockRefusal, NO_CURVE, NOBODY_POTENTIAL, type BoxLockWiring, type TboxStep } from './yearend-talent-box-lock';
import type { CalibAxis } from './yearend-released-band';

export const PERFORMANCE_FIRST = 'Save Performance first.';
export const PART_LOCKED = 'Already locked.';
export const NOT_NAMED = "You can't do this.";

export type PartState = 'open' | 'saved' | 'locked';
export interface StepPart { state: PartState; /** When it was saved, UTC text; null while not saved. */ savedAt: string | null }
export interface StepState {
  named: boolean;
  /** The scope is one of the signed-in person's own; units calibrated together are not. */
  mine: boolean;
  pm: StepPart;
  pot: StepPart;
  /** Both parts saved, or both locked: the box opens for the lock. */
  ready: boolean;
  lock: 'locked' | 'part locked' | 'left to do';
}

const rowsOf = <T>(res: unknown): T[] => ((res as { rows?: T[] }).rows ?? (res as T[]));

type StateRow = { named: boolean; mine: boolean; pm_saved_at: string | null; pot_saved_at: string | null;
  pm_locked_at: string | null; pot_locked_at: string | null };

/** The signed-in person's step on one scope, in one read. */
export async function loadStepState(tx: Tx, cycleId: number, scopeKey: string, businessGroup: string): Promise<StepState> {
  const [r] = rowsOf<StateRow>(await tx.execute(
    sql`SELECT * FROM app.onehr_ye_tbox_state(${cycleId}::integer, ${scopeKey}::text, ${businessGroup}::text)`));
  const part = (saved: string | null | undefined, locked: string | null | undefined): StepPart =>
    ({ state: locked ? 'locked' : saved ? 'saved' : 'open', savedAt: saved ?? null });
  const pm = part(r?.pm_saved_at, r?.pm_locked_at);
  const pot = part(r?.pot_saved_at, r?.pot_locked_at);
  const locks = [pm, pot].filter((p) => p.state === 'locked').length;
  return {
    named: r?.named === true, mine: r?.mine === true, pm, pot,
    ready: pm.state !== 'open' && pot.state !== 'open',
    lock: locks === 2 ? 'locked' : locks === 1 ? 'part locked' : 'left to do',
  };
}

/** The list and the Saves as the lock asks them. Answers for the signed-in person only. */
export const stepOf = (state: StepState): TboxStep => ({
  named: () => Promise.resolve(state.named),
  ready: () => Promise.resolve(state.ready),
});

/** Why the signed-in person can't lock on a calibration table, or null. */
export async function tableLockRefusal(tx: Tx, deps: TableDeps): Promise<string | null> {
  return directLockRefusal(stepOf(await loadStepState(tx, deps.cycle.id, deps.scopeKey, deps.businessGroup)), deps);
}

/** Whether this screen shows the step: a named person on their own group or unit. */
export const showsStep = (state: StepState): boolean => state.named && state.mine;

/** Saves one part. The same gates as the lock, then the curve, then the database writes it once. */
export async function saveStepPart(tx: Tx, deps: TableDeps, axis: CalibAxis, wiring: Pick<BoxLockWiring, 'curve'>): Promise<string> {
  if (!deps.access.module('pm')) return SWITCHED_OFF;
  if (!deps.seatHeld) return NO_SEAT;
  const refusal = deps.access.leaderRefusal as unknown as (a: LeaderAbility, c: LeaderCycle) => string | null;
  const off = refusal(deps.seat === 'cg' ? 'cg.lock' : 'bu.lock', { name: deps.cycle.name, unitOut: null });
  if (off) return off;
  const closed = await deps.windowClosed(axis) ?? deps.joinReadOnly ?? await deps.closedByBg(axis);
  if (closed) return closed;
  const state = await loadStepState(tx, deps.cycle.id, deps.scopeKey, deps.businessGroup);
  if (!showsStep(state)) return NOT_NAMED;
  if (state[axis].state === 'locked') return PART_LOCKED;
  if (axis === 'pot' && state.pm.state === 'open') return PERFORMANCE_FIRST;
  if (!wiring.curve) return NO_CURVE;
  const box = await loadTalentBox(tx, deps);
  if (axis === 'pot' && !box.people.some((p) => p.pot.band !== null && !p.pot.isDefault)) return NOBODY_POTENTIAL;
  const why = await wiring.curve(axis, box.people.map((p) => ({ shown: p[axis].band, isDefault: p[axis].isDefault })));
  if (why) return why;
  const list = sql`ARRAY[${sql.join(deps.people.map((p) => sql`${p.id}`), sql`, `)}]::integer[]`;
  if (!deps.people.length) return NO_SEAT;
  await tx.execute(sql`SELECT app.onehr_ye_tbox_save(${deps.cycle.id}::integer, ${axis}::text, ${deps.scopeKey}::text, ${list})`);
  return axis === 'pm' ? 'Saved. Potential is next.' : 'Saved. The Talent Box is next.';
}

export interface StepPerson {
  id: number; name: string; employeeId: string; calibrates: string; named: boolean; locked: boolean;
}

/** Everyone named and everyone who may be, in one read; the database returns nothing to anyone but the super admin. */
export async function loadStepPeople(tx: Tx): Promise<StepPerson[]> {
  type Row = { user_id: number; full_name: string | null; employee_id: string | null; calibrates: string | null; named: boolean; locked: boolean };
  return rowsOf<Row>(await tx.execute(sql`SELECT * FROM app.onehr_ye_tbox_people()`)).map((r) => ({
    id: Number(r.user_id), name: r.full_name ?? '', employeeId: r.employee_id ?? '', calibrates: r.calibrates ?? '',
    named: r.named, locked: r.locked,
  }));
}

/** Adds or removes; answers the refusal in OneHR's words, or what was done. */
export async function changeStepPerson(tx: Tx, userId: number, add: boolean): Promise<string> {
  const fn = add ? sql`app.onehr_ye_tbox_person_add` : sql`app.onehr_ye_tbox_person_remove`;
  const [r] = rowsOf<{ refusal: string | null }>(await tx.execute(sql`SELECT ${fn}(${userId}::integer) AS refusal`));
  return r?.refusal ?? (add ? 'Talent Box step given.' : 'Talent Box step taken away.');
}
