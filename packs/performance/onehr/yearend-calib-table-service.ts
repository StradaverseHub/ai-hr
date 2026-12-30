// The BU CEO's and calibrator's calibration tables: load, move one person, reset, lock. Bands come from `shownBand`,
// writes from yearend-calibration-writes.ts. A calibrator of a BU calibration group acts at the BU CEO's tier with the
// scope key `grp:<id>`. Who may do what, the population and every blocked state arrive in `TableDeps`.
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import type { Band } from './core-bands';
import { chairOn, liveSnapshots, type LivePerson } from './core-live-result';
import { loadLiveRows, type LiveLoaderDeps } from './yearend-live-loader';
import type { LockRow } from './yearend-calib-lock-gate';
import { shownBand, type CalibAxis, type NewlyConfirmed, type ScopedBandFacts } from './yearend-released-band';
import { closedReasons, lockScope, moveBand, resetScope, scopeRemarks, unlockScope, type CalibScope } from './yearend-calibration-writes';
import {
  ALREADY_LOCKED, BG_NO_LOCK, chooseBand, curveRows, LOCK_DONE, movedWords, NO_SEAT, NOBODY_SCORED, NOT_FINAL,
  NOT_IN_SCOPE, OWN_BAND, OWN_BAND_BG, remarkOver, RESET_DONE, SCOPE_LOCKED, SET_BY_GROUP_PEOPLE, SWITCHED_OFF, TABLE_BANDS,
  UNLOCK_AFTER, UNLOCK_REMARK, UNLOCK_SUPER_ONLY, BG_NO_UNLOCK, waitingWords, type CurveRow, type TableRow,
} from './yearend-calib-table-model';

/** The part of the ACCESS.md shape this screen asks. */
export interface TableAccess {
  isSuper: boolean;
  viewerId: number;
  module(key: 'pm' | 'calibration'): boolean;
  leaderRefusal(ability: 'bu.move' | 'cg.move' | 'bg.view' | 'bg.move' | 'bu.lock' | 'cg.lock', cycle: { name: string | null; unitOut: null }): string | null;
}
/** `loadCalibFacts` of yearend-calib-facts.ts has this shape. */
export type LoadCalibFacts = (
  calcTx: Tx, appTx: Tx, tenantId: string, cycleId: number, subjectIds: readonly number[],
  live: ReadonlyMap<string, LivePerson>, deps: LiveLoaderDeps,
) => Promise<{ newlyConfirmed: NewlyConfirmed; of(subjectId: number): ScopedBandFacts }>;

export interface TablePerson { id: number; name: string; company: string }
export interface TableDeps {
  tenantId: string;
  cycle: { id: number; name: string | null };
  calcTx: Tx;
  live: LiveLoaderDeps;
  facts: LoadCalibFacts;
  access: TableAccess;
  /** A super admin, the BU CEO of a member unit, or the group's calibrator. */
  seatHeld: boolean;
  /** 'bg' is the BG CEO, who acts at the `bgceo` tier over the whole business group. */
  seat: 'bu' | 'cg' | 'bg';
  /** The company's name (units calibrated together: the lead), `grp:<id>`, or the business group. */
  scopeKey: string;

  /** The business group the scope is in: a unit's lock is kept by business group and unit. */
  businessGroup: string;
  /** The unit's or group's name, for the unlock words. */
  name?: string;
  /** Every member unit's scope key; a lock covers them all. */
  memberKeys: readonly string[];
  /** Unit: its members' people less calibration-group members and its own BU CEO. Group: its members. */
  people: readonly TablePerson[];
  /** The unit's profit-after-tax achievement; null when none is entered. */
  pat: number | null;
  /** The BG CEO's close, for any member unit, or (with a person) for that person's own unit. */
  closedByBg(axis: CalibAxis, person?: TablePerson): Promise<string | null>;
  /** The same answer as `closedByBg(axis, person)` for many people, from one read. */
  closedEach?(axis: CalibAxis, people: TablePerson[]): Promise<Map<number, string | null>>;
  /** The window is closed and no late pass runs. */
  windowClosed(axis: CalibAxis): Promise<string | null>;
  /** `_join_read_only_msg`: another BU CEO of units calibrated together. */
  joinReadOnly: string | null;
  /** Results are released to leaders, so no reset. */
  releasedRefusal(axis: CalibAxis): Promise<string | null>;
  /** Names of those below whose submission is still awaited. */
  waitingOn(axis: CalibAxis): Promise<readonly string[]>;
  /** This seat locks on the Talent Box, not on this table. */
  lockedOnTalentBox: boolean;
  /** Why this seat can't lock on this table: it locks on the Talent Box, or the cycle has no step list. */
  tableLockRefusal(): Promise<string | null>;
  /** The curve rule with its tolerance, lifted by a running special pass. */
  curveRefusal(axis: CalibAxis, curve: readonly CurveRow[]): Promise<string | null>;
  /** The same rule over the Talent Box's own rows. */
  boxCurve(axis: CalibAxis, rows: readonly LockRow[]): Promise<string | null>;
  textRefusal(text: string): string | null;
  /** What the page shows of the table (the BG CEO's unit filter and curve); writes always take the whole table. */
  show?(axis: CalibAxis, table: CalibTable): CalibTable;
}
export interface CalibTable {
  /** Shown in place of the PAT chip. */
  heading?: string;
  rows: TableRow[];
  curve: CurveRow[];
  pat: number | null;
  locked: boolean;
  /** Why nothing on the table can be changed; null when it can. */
  closedReason: string | null;
}
export type TableResult = { ok: false; error: string } | { ok: true; message: string; table: CalibTable };

const tierOf = (deps: TableDeps) => (deps.seat === 'bg' ? 'bgceo' as const : 'buceo' as const);
const scopeOf = (deps: TableDeps, axis: CalibAxis, scopeKey = deps.scopeKey): CalibScope =>
  ({ cycleId: deps.cycle.id, axis, tier: tierOf(deps), scopeKey });

function seatGate(deps: TableDeps, axis: CalibAxis): string | null {
  if (!deps.access.module(axis === 'pm' ? 'pm' : 'calibration')) return SWITCHED_OFF;
  return deps.seatHeld ? null : NO_SEAT;
}
function gate(deps: TableDeps, axis: CalibAxis): string | null {
  const off = seatGate(deps, axis);
  if (off) return off;
  const cycle = { name: deps.cycle.name, unitOut: null };
  if (deps.seat === 'bg') return deps.access.leaderRefusal('bg.view', cycle) ?? deps.access.leaderRefusal('bg.move', cycle);
  return deps.access.leaderRefusal(deps.seat === 'cg' ? 'cg.move' : 'bu.move', cycle);
}

/** The session scopes these people sit under. Units calibrated together keep each person on their own unit's session, and
 * the database takes a unit's own people only. A unit with nobody has no part. */
function unitParts(deps: TableDeps, ids: readonly number[]): { key: string; ids: number[] }[] {
  if (deps.memberKeys.length < 2) return ids.length ? [{ key: deps.scopeKey, ids: [...ids] }] : [];
  const company = new Map(deps.people.map((p) => [p.id, p.company]));
  return deps.memberKeys.map((key) => ({ key, ids: ids.filter((i) => company.get(i) === key) })).filter((p) => p.ids.length);
}

/** The units of this scope already locked: units calibrated together each keep a session of their own. */
async function lockedKeys(tx: Tx, deps: TableDeps, axis: CalibAxis): Promise<string[]> {
  const s = y.onehrYeCalibSession;
  const rows = await tx.select({ key: s.scopeKey }).from(s).where(and(eq(s.tenantId, deps.tenantId),
    eq(s.cycleId, deps.cycle.id), eq(s.axis, axis), eq(s.tier, tierOf(deps)), inArray(s.scopeKey, [...deps.memberKeys]),
    inArray(s.businessGroup, ['', deps.businessGroup]), isNotNull(s.lockedAt)));
  return rows.map((r) => r.key);
}

/** One locked member unit closes the joined set. */
const isLocked = async (tx: Tx, deps: TableDeps, axis: CalibAxis): Promise<boolean> =>
  (await lockedKeys(tx, deps, axis)).length > 0;

export async function loadCalibTable(tx: Tx, deps: TableDeps, axis: CalibAxis): Promise<CalibTable> {
  return tableFor(tx, deps, axis, gate(deps, axis));
}
/** The table with the closed reason already settled; a lock passes null, having asked its own switches. */
export async function tableFor(tx: Tx, deps: TableDeps, axis: CalibAxis, off: string | null): Promise<CalibTable> {
  const ids = deps.people.map((p) => p.id);
  if (off || !ids.length) return { rows: [], curve: curveRows(axis, [], deps.pat), pat: deps.pat, locked: false, closedReason: off };
  const scope = scopeOf(deps, axis);
  const locked = await isLocked(tx, deps, axis);
  const closedReason = locked ? SCOPE_LOCKED
    : await deps.closedByBg(axis) ?? await deps.windowClosed(axis) ?? deps.joinReadOnly;
  const live = liveSnapshots(await loadLiveRows(deps.calcTx, deps.tenantId, scope.cycleId, ids, deps.live), chairOn(deps.live.env));
  const facts = await deps.facts(deps.calcTx, tx, deps.tenantId, scope.cycleId, ids, live, deps.live);
  const remarks: Awaited<ReturnType<typeof scopeRemarks>> = [];
  for (const part of unitParts(deps, ids)) remarks.push(...await scopeRemarks(tx, scopeOf(deps, axis, part.key), part.ids));
  const own = new Map(remarks.filter((r) => r.tier === tierOf(deps)).map((r) => [r.subjectId, r]));
  const below = new Map(remarks.filter((r) => r.tier === 'hod').map((r) => [r.subjectId, r]));

  const rows: TableRow[] = [];
  for (const p of deps.people) {
    const person = live.get(String(p.id));
    if (!person) continue;
    const f = facts.of(p.id);
    const band = shownBand(person, axis, tierOf(deps), scope.scopeKey, f);
    const set = own.get(p.id);
    const isSelf = p.id === deps.access.viewerId;
    const setByGroupPeople = Boolean(set?.setByGroupPeople);
    // A potential that came up before both halves are in is no band this seat was handed.
    const cameIn = axis === 'pot' && !f.potReviewFinal ? null : band.cameIn;
    const reason = isSelf ? (deps.seat === 'bg' ? OWN_BAND_BG : OWN_BAND)
      : closedReason ?? await deps.closedByBg(axis, p) ?? (axis === 'pm' && band.cameIn === null ? NOT_FINAL : null);
    rows.push({
      subjectId: p.id, name: p.name, company: p.company, cameIn, cameInNote: band.cameInNote, shown: band.shown,
      isDefault: band.isDefault, newlyConfirmed: facts.newlyConfirmed.ids.has(p.id), hodNote: below.get(p.id)?.remark ?? '',
      remark: set?.remark ?? '', setByGroupPeople, isSelf, canMove: reason === null, reason,
    });
  }
  return { rows, curve: curveRows(axis, rows, deps.pat), pat: deps.pat, locked, closedReason };
}

/** The screen sends the person, the band and the remark; the server works out everything else again. */
export async function moveCalibBand(tx: Tx, deps: TableDeps, axis: CalibAxis, subjectId: number, band: string, remarkIn: string): Promise<TableResult> {
  const no = (error: string): TableResult => ({ ok: false, error });
  const off = gate(deps, axis);
  if (off) return no(off);
  if (subjectId === deps.access.viewerId) return no(deps.seat === 'bg' ? OWN_BAND_BG : OWN_BAND);
  const person = deps.people.find((p) => p.id === subjectId);
  if (!person) return no(NOT_IN_SCOPE);
  if (!TABLE_BANDS[axis].some(([b]) => b === band)) return no(chooseBand(axis));
  const remark = remarkIn.trim();
  const bad = deps.textRefusal(remark) ?? remarkOver(remark);
  if (bad) return no(bad);
  if (await isLocked(tx, deps, axis)) return no(SCOPE_LOCKED);
  const higher = await deps.closedByBg(axis, person) ?? await deps.windowClosed(axis) ?? deps.joinReadOnly;
  if (higher) return no(higher);
  const row = (await loadCalibTable(tx, deps, axis)).rows.find((r) => r.subjectId === subjectId);
  if (!row) return no(NOT_IN_SCOPE);
  if (axis === 'pm' && !row.canMove && row.reason === NOT_FINAL) return no(NOT_FINAL);
  // Changing Group People's row takes a new remark of this seat's own.
  if (row.setByGroupPeople && band !== row.shown && (!remark || remark === row.remark)) return no(SET_BY_GROUP_PEOPLE);
  await moveBand(tx, scopeOf(deps, axis, unitParts(deps, [subjectId])[0]?.key), subjectId, band as Band, row.cameIn, remark);
  return { ok: true, message: movedWords(person.name, band), table: await loadCalibTable(tx, deps, axis) };
}

export async function resetCalibTable(tx: Tx, deps: TableDeps, axis: CalibAxis): Promise<TableResult> {
  const no = (error: string): TableResult => ({ ok: false, error });
  const off = gate(deps, axis);
  if (off) return no(off);
  if (await isLocked(tx, deps, axis)) return no(SCOPE_LOCKED);
  const blocked = await deps.closedByBg(axis) ?? await deps.releasedRefusal(axis) ?? await deps.windowClosed(axis) ?? deps.joinReadOnly;
  if (blocked) return no(blocked);
  const table = await loadCalibTable(tx, deps, axis);
  // Group People's rows stay unless a super admin resets.
  // So do people closed above this seat (a unit already locked on the Talent Box).
  const ids: number[] = [];
  for (const r of table.rows) {
    if (r.isSelf || (!deps.access.isSuper && r.setByGroupPeople)) continue;
    const person = deps.people.find((p) => p.id === r.subjectId);
    if (person && !await deps.closedByBg(axis, person)) ids.push(r.subjectId);
  }
  for (const part of unitParts(deps, ids)) await resetScope(tx, scopeOf(deps, axis, part.key), part.ids);
  return { ok: true, message: RESET_DONE, table: await loadCalibTable(tx, deps, axis) };
}

export async function lockCalibTable(tx: Tx, deps: TableDeps, axis: CalibAxis): Promise<TableResult> {
  const no = (error: string): TableResult => ({ ok: false, error });
  // The lock asks its own switch, not the move switch.
  const off = seatGate(deps, axis);
  if (off) return no(off);
  if (deps.seat === 'bg') return no(BG_NO_LOCK);
  const lockOff = deps.access.leaderRefusal(deps.seat === 'cg' ? 'cg.lock' : 'bu.lock', { name: deps.cycle.name, unitOut: null });
  if (lockOff) return no(lockOff);
  const box = await deps.tableLockRefusal();
  if (box) return no(box);
  const already = await lockedKeys(tx, deps, axis);
  if (already.includes(deps.scopeKey)) return no(ALREADY_LOCKED);
  const blocked = waitingWords(await deps.waitingOn(axis)) ?? await deps.windowClosed(axis) ?? deps.joinReadOnly
    ?? await deps.closedByBg(axis);
  if (blocked) return no(blocked);
  const table = await tableFor(tx, deps, axis, null);
  if (axis === 'pot' && !table.rows.some((r) => r.shown !== null && !r.isDefault)) return no(NOBODY_SCORED);
  const curve = await deps.curveRefusal(axis, table.curve);
  if (curve) return no(curve);
  // Units calibrated together lock as one, each with its own people only; a unit with nobody has nothing to lock.
  for (const part of unitParts(deps, table.rows.map((r) => r.subjectId))) {
    if (!already.includes(part.key)) await lockScope(tx, scopeOf(deps, axis, part.key), part.ids);
  }
  return { ok: true, message: LOCK_DONE, table: await loadCalibTable(tx, deps, axis) };
}

/** The unit or group the super admin can unlock here, by name; null when there is nothing to unlock. The BG CEO's lock
 * is the Talent Box's and is not reopened from this table. */
export async function unlockTarget(tx: Tx, deps: TableDeps): Promise<string | null> {
  if (!deps.access.isSuper || deps.seat === 'bg') return null;
  const locked = await isLocked(tx, deps, 'pm') || await isLocked(tx, deps, 'pot');
  return locked ? deps.name ?? deps.scopeKey : null;
}

/** The super admin's reopen: performance and potential together, for every locked unit of the scope. Moves stay. All
 * refusals come before the first write; the database clears the locks and writes the audit row. */
export async function unlockCalibTable(tx: Tx, deps: TableDeps, axis: CalibAxis, remarkIn: string): Promise<TableResult> {
  const no = (error: string): TableResult => ({ ok: false, error });
  if (!deps.access.isSuper) return no(UNLOCK_SUPER_ONLY);
  if (deps.seat === 'bg') return no(BG_NO_UNLOCK);
  const name = deps.name ?? deps.scopeKey;
  const locked = new Set([...await lockedKeys(tx, deps, 'pm'), ...await lockedKeys(tx, deps, 'pot')]);
  if (!locked.size) return no(`${name} isn't locked.`);
  const parts = unitParts(deps, deps.people.map((p) => p.id)).filter((p) => locked.has(p.key));
  // A locked unit with nobody left on it can't be reached: the database wants its people.
  if (!parts.length) return no(`${name} has nobody to reopen it for, so it stays locked.`);
  const shut: string[] = [];
  for (const part of parts) {
    for (const a of ['pm', 'pot'] as const) shut.push(...await closedReasons(tx, scopeOf(deps, a, part.key), part.ids));
  }
  if (shut.includes('released')) return no(`Results are released to leaders for ${name}, so it can't be unlocked.`);
  if (shut.length) return no(`The BG CEO locked ${name}. The higher rank's lock wins: unlock it first.`);
  // Past the deadline OneHR reopens with a late pass, which isn't given from here.
  const late = await deps.windowClosed('pm') ?? await deps.windowClosed('pot');
  if (late) return no(late);
  const remark = String(remarkIn).trim();
  if (!remark) return no(UNLOCK_REMARK);
  const bad = remarkOver(remark) ?? deps.textRefusal(remark);
  if (bad) return no(bad);
  for (const part of parts) {
    await unlockScope(tx, { cycleId: deps.cycle.id, tier: tierOf(deps), scopeKey: part.key }, part.ids, remark);
  }
  return {
    ok: true, message: `${name} is unlocked, performance and potential together. ${UNLOCK_AFTER}`,
    table: await loadCalibTable(tx, deps, axis),
  };
}

