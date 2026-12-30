// The BU CEO's and calibrator's Talent Box: the box and its moves. A move sets performance and potential together,
// as up to two `moveBand` calls in the caller's one transaction. Seat, population and blocked states are `TableDeps`,
// the same as the calibration tables. Lock, ratio and Round 2 are not here.
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import type { Band } from './core-bands';
import { chairOn, liveSnapshots } from './core-live-result';
import { loadLiveRows } from './yearend-live-loader';
import { shownBand, type CalibAxis } from './yearend-released-band';
import { moveBand, scopeRemarks, type CalibScope } from './yearend-calibration-writes';
import {
  chooseBand, NO_SEAT, NOT_FINAL, NOT_IN_SCOPE, OWN_BAND, SET_BY_GROUP_PEOPLE, SWITCHED_OFF, TABLE_BANDS,
} from './yearend-calib-table-model';
import { calibRemarkOver, LOCKED_MSG, NOTHING_MSG, talentCategory } from './yearend-talent-move-model';
import type { TableDeps, TablePerson } from './yearend-calib-table-service';

const AXES: readonly CalibAxis[] = ['pm', 'pot'];

export interface BoxAxis {
  band: string | null;
  /** True while nobody has given this band: the person is not placed yet. */
  isDefault: boolean;
  cameIn: string | null;
  /** This seat's own remark. */
  remark: string;
  setByGroupPeople: boolean;
}
export interface BoxPerson { id: number; name: string; company: string; pm: BoxAxis; pot: BoxAxis; placed: boolean;
  /** Why a move of this person is refused, in the server's words; null when they can still be moved. */
  reason: string | null }
export interface TalentBox {
  /** Never the reader. */
  people: BoxPerson[];
  pat: number | null;
  locked: boolean;
  /** Why nothing in the box can be changed; null when it can. */
  closedReason: string | null;
}
export type BoxResult = { ok: false; error: string } | { ok: true; message: string; box: TalentBox };

function gate(deps: TableDeps): string | null {
  if (!deps.access.module('pm')) return SWITCHED_OFF;
  if (!deps.seatHeld) return NO_SEAT;
  return deps.access.leaderRefusal(deps.seat === 'cg' ? 'cg.move' : 'bu.move', { name: deps.cycle.name, unitOut: null });
}

/** Either axis locked locks the box. */
/** Locked for these people, each on their own business group's session: one unit name can sit in two groups. */
export async function unitLocked(tx: Tx, cycleId: number, axis: CalibAxis, scope: string, ids: number[]): Promise<boolean> {
  const list = sql`ARRAY[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::integer[]`;
  const res: unknown = await tx.execute(sql`SELECT app.onehr_ye_tbox_locked(${cycleId}::integer, ${axis}::text, ${scope}::text, ${list}) AS locked`);
  const [row] = (res as { rows?: { locked: boolean }[] }).rows ?? (res as { locked: boolean }[]);
  return row?.locked === true;
}

async function isLocked(tx: Tx, deps: TableDeps): Promise<boolean> {
  const ids = deps.people.map((p) => p.id);
  for (const axis of AXES) if (await unitLocked(tx, deps.cycle.id, axis, deps.scopeKey, ids)) return true;
  return false;
}

const scopeOf = (deps: TableDeps, axis: CalibAxis): CalibScope =>
  ({ cycleId: deps.cycle.id, axis, tier: 'buceo', scopeKey: deps.scopeKey });

async function blocked(deps: TableDeps, person?: TablePerson): Promise<string | null> {
  for (const axis of AXES) {
    const why = await deps.windowClosed(axis) ?? await deps.closedByBg(axis, person);
    if (why) return why;
  }
  return deps.joinReadOnly;
}

/** `blocked` for each person, from one read an axis. */
async function blockedEach(deps: TableDeps, people: TablePerson[]): Promise<Map<number, string | null>> {
  const out = new Map<number, string | null>(people.map((p) => [p.id, null]));
  for (const axis of AXES) {
    const shut = await deps.windowClosed(axis);
    const each = !shut && deps.closedEach ? await deps.closedEach(axis, people) : null;
    for (const p of people) {
      if (out.get(p.id)) continue;
      out.set(p.id, shut ?? (each ? each.get(p.id) ?? null : await deps.closedByBg(axis, p)));
    }
  }
  for (const [id, why] of out) out.set(id, why ?? deps.joinReadOnly);
  return out;
}

export async function loadTalentBox(tx: Tx, deps: TableDeps): Promise<TalentBox> {
  const off = gate(deps);
  const others = deps.people.filter((p) => p.id !== deps.access.viewerId);
  if (off || !others.length) return { people: [], pat: deps.pat, locked: false, closedReason: off };
  const ids = others.map((p) => p.id);
  const locked = await isLocked(tx, deps);
  const closedReason = locked ? LOCKED_MSG : await blocked(deps);
  const live = liveSnapshots(await loadLiveRows(deps.calcTx, deps.tenantId, deps.cycle.id, ids, deps.live), chairOn(deps.live.env));
  const facts = await deps.facts(deps.calcTx, tx, deps.tenantId, deps.cycle.id, ids, live, deps.live);
  const own = async (axis: CalibAxis) => new Map((await scopeRemarks(tx, scopeOf(deps, axis), ids))
    .filter((r) => r.tier === 'buceo').map((r) => [r.subjectId, r]));
  const remarks = { pm: await own('pm'), pot: await own('pot') };

  const shut = locked ? null : await blockedEach(deps, others);
  const people: BoxPerson[] = [];
  for (const p of others) {
    const person = live.get(String(p.id));
    if (!person) continue;
    const f = facts.of(p.id);
    const axisOf = (axis: CalibAxis): BoxAxis => {
      const band = shownBand(person, axis, 'buceo', deps.scopeKey, f);
      const set = remarks[axis].get(p.id);
      return {
        band: band.shown, isDefault: band.isDefault,
        // A potential that came up before both halves are in is no band this seat was handed.
        cameIn: axis === 'pot' && !f.potReviewFinal ? null : band.cameIn,
        remark: set?.remark ?? '', setByGroupPeople: Boolean(set?.setByGroupPeople),
      };
    };
    const pm = axisOf('pm');
    const pot = axisOf('pot');
    const placed = pm.band !== null && pot.band !== null && !pm.isDefault && !pot.isDefault;
    people.push({ id: p.id, name: p.name, company: p.company, pm, pot, placed, reason: shut ? shut.get(p.id) ?? null : LOCKED_MSG });
  }
  return { people, pat: deps.pat, locked, closedReason };
}

/** The screen sends the person, both bands and the remark; the server works out everything else again. Every refusal of
 * either axis comes before the first write; a database refusal throws, so the caller's transaction drops both. */
export async function moveTalentBox(
  tx: Tx, deps: TableDeps, subjectId: number, perf: string, potential: string, remarkIn: string,
): Promise<BoxResult> {
  const no = (error: string): BoxResult => ({ ok: false, error });
  const off = gate(deps);
  if (off) return no(off);
  if (subjectId === deps.access.viewerId) return no(OWN_BAND);
  const person = deps.people.find((p) => p.id === subjectId);
  if (!person) return no(NOT_IN_SCOPE);
  const wanted = { pm: perf, pot: potential };
  for (const axis of AXES) if (!TABLE_BANDS[axis].some(([b]) => b === wanted[axis])) return no(chooseBand(axis));
  const remark = remarkIn.trim();
  const bad = deps.textRefusal(remark) ?? calibRemarkOver('buceo', remark);
  if (bad) return no(bad);
  if (deps.access.isSuper && !remark) return no('Add a remark saying why you are changing this band.');
  if (await isLocked(tx, deps)) return no(LOCKED_MSG);
  const why = await blocked(deps, person);
  if (why) return no(why);
  const row = (await loadTalentBox(tx, deps)).people.find((r) => r.id === subjectId);
  if (!row) return no(NOT_IN_SCOPE);
  // A default is nobody's choice, so choosing the same band still places the person.
  const changed = AXES.filter((axis) => row[axis].isDefault || row[axis].band !== wanted[axis]);
  if (!changed.length) return no(NOTHING_MSG);
  if (changed.includes('pm') && row.pm.cameIn === null) return no(NOT_FINAL);
  // Changing Group People's row takes a new remark of this seat's own.
  if (changed.some((axis) => row[axis].setByGroupPeople && (!remark || remark === row[axis].remark))) return no(SET_BY_GROUP_PEOPLE);
  for (const axis of changed) await moveBand(tx, scopeOf(deps, axis), subjectId, wanted[axis] as Band, row[axis].cameIn, remark);
  return { ok: true, message: `${person.name} moved to ${talentCategory(perf, potential)}.`, box: await loadTalentBox(tx, deps) };
}
