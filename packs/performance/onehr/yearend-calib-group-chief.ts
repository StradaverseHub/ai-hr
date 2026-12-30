// The Group Chief's calibration table: the people of their own calibration group, one row each, on the normal curve
// (a group can span business groups, so no one profit figure sits behind it). Bands come from `shownBand`, writes from
// yearend-calibration-writes.ts and, for the one-by-one lock, the database function of migration 12773.
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import type { Band } from './core-bands';
import { pmEffectiveBand } from './core-bands';
import { chairOn, liveSnapshots, potEffectiveBand, type LivePerson } from './core-live-result';
import { loadLiveRows, type LiveLoaderDeps } from './yearend-live-loader';
import { shownBand, type CalibAxis } from './yearend-released-band';
import { moveBand, resetScope, scopeRemarks, type CalibScope } from './yearend-calibration-writes';
import {
  chooseBand, curveRows, movedWords, NOT_FINAL, NOT_IN_SCOPE, OWN_BAND_BG, RESET_DONE, SCOPE_LOCKED,
  SET_BY_GROUP_PEOPLE, SWITCHED_OFF, TABLE_BANDS, type CurveRow, type TableRow,
} from './yearend-calib-table-model';
import type { LoadCalibFacts, TablePerson } from './yearend-calib-table-service';

export type GroupChiefAbility = 'gc.view' | 'gc.move' | 'gc.lock';

export interface GroupChiefDeps {
  tenantId: string;
  cycle: { id: number; name: string | null };
  calcTx: Tx;
  live: LiveLoaderDeps;
  facts: LoadCalibFacts;
  access: {
    isSuper: boolean;
    viewerId: number;
    module(key: 'pm' | 'calibration'): boolean;
    leaderRefusal(ability: GroupChiefAbility, cycle: { name: string | null; unitOut: null }): string | null;
  };
  groupId: number;
  name: string;
  /** The group's members (newest group wins), already checked against the seat by the host. */
  people: readonly TablePerson[];
  windowClosed(axis: CalibAxis): Promise<string | null>;
  releasedRefusal(): Promise<string | null>;
  textRefusal(text: string): string | null;
}

export interface GroupChiefRow extends TableRow {
  /** The day this person's call was locked (MYT), null while open. */
  lockedOn: string | null;
  /** What the person holds without this tier's call, performance or potential as the page's axis. */
  bgCall: Band | null;
  lockable: boolean;
}
export interface GroupChiefTable {
  rows: GroupChiefRow[];
  curve: CurveRow[];
  locked: boolean;
  closedReason: string | null;
  open: number;
  lockedCount: number;
  /** The viewer may lock people's calls here. */
  canLock: boolean;
}
export type GroupChiefResult = { ok: false; error: string } | { ok: true; message: string; table: GroupChiefTable };

export const GC_REMARK_MAX_WORDS = 300;
export const GC_SUPER_REMARK = 'Give your remark: a super admin\'s change to a band needs one.';
export const GC_GROUP_LOCKED = 'The whole group is locked already.';
export const GC_TICK = 'Tick the people to lock.';
export const personLocked = (name: string) => `${name}'s call is locked: the super admin decides the final band now.`;

const scopeOf = (deps: GroupChiefDeps, axis: CalibAxis): CalibScope =>
  ({ cycleId: deps.cycle.id, axis, tier: 'group', scopeKey: String(deps.groupId) });

const refusal = (deps: GroupChiefDeps, ability: GroupChiefAbility) =>
  deps.access.leaderRefusal(ability, { name: deps.cycle.name, unitOut: null });

const gate = (deps: GroupChiefDeps, axis: CalibAxis): string | null =>
  !deps.access.module(axis === 'pm' ? 'pm' : 'calibration') ? SWITCHED_OFF : refusal(deps, 'gc.view');

const wordsOver = (text: string): string | null => {
  const n = text.split(/\s+/).filter(Boolean).length;
  return n > GC_REMARK_MAX_WORDS ? `That remark is ${n} words, over the ${GC_REMARK_MAX_WORDS}-word limit. Shorten it and try again.` : null;
};

/** Stored as UTC text, shown as the Malaysian day. */
const day = (utc: string) => new Date(`${utc.replace(' ', 'T')}Z`).toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur',
});

async function groupLocked(tx: Tx, deps: GroupChiefDeps, axis: CalibAxis): Promise<boolean> {
  const s = y.onehrYeCalibSession;
  const rows = await tx.select({ at: s.lockedAt }).from(s).where(and(eq(s.tenantId, deps.tenantId),
    eq(s.cycleId, deps.cycle.id), eq(s.axis, axis), eq(s.tier, 'group'), eq(s.scopeKey, String(deps.groupId))));
  return rows.some((r) => r.at !== null);
}

async function personLocks(tx: Tx, deps: GroupChiefDeps, axis: CalibAxis, ids: readonly number[]): Promise<Map<number, string>> {
  const l = y.onehrYeGroupLock;
  const rows = await tx.select({ id: l.subjectId, at: l.lockedAt }).from(l).where(and(eq(l.tenantId, deps.tenantId),
    eq(l.cycleId, deps.cycle.id), eq(l.axis, axis), inArray(l.subjectId, [...ids])));
  return new Map(rows.map((r) => [r.id, r.at]));
}

async function facts(tx: Tx, deps: GroupChiefDeps, ids: readonly number[]) {
  const live: ReadonlyMap<string, LivePerson> = liveSnapshots(
    await loadLiveRows(deps.calcTx, deps.tenantId, deps.cycle.id, ids, deps.live), chairOn(deps.live.env));
  return { live, of: await deps.facts(deps.calcTx, tx, deps.tenantId, deps.cycle.id, ids, live, deps.live) };
}

const without = ['super', 'group'] as const;
const bandWithoutGroup = (person: LivePerson, axis: CalibAxis): Band | null => (axis === 'pm'
  ? pmEffectiveBand(person.pm, person.pm.lmOverall, without).band
  : potEffectiveBand(person.pot, person.potInput, without).band);

export async function loadGroupChiefTable(tx: Tx, deps: GroupChiefDeps, axis: CalibAxis): Promise<GroupChiefTable> {
  const off = gate(deps, axis);
  const ids = deps.people.map((p) => p.id);
  const empty = { rows: [], curve: curveRows(axis, [], null), locked: false, open: 0, lockedCount: 0, canLock: false };
  if (off || !ids.length) return { ...empty, closedReason: off };
  const locked = await groupLocked(tx, deps, axis);
  const window = await deps.windowClosed(axis);
  const moveOff = refusal(deps, 'gc.move');
  const closedReason = locked ? SCOPE_LOCKED : window ?? moveOff;
  const { live, of } = await facts(tx, deps, ids);
  const scope = scopeOf(deps, axis);
  const remarks = await scopeRemarks(tx, scope, ids);
  const own = new Map(remarks.filter((r) => r.tier === 'group').map((r) => [r.subjectId, r]));
  const below = new Map(remarks.filter((r) => r.tier === 'hod').map((r) => [r.subjectId, r]));
  const locks = await personLocks(tx, deps, axis, ids);
  const mayLock = !locked && !window && !refusal(deps, 'gc.lock');

  const rows: GroupChiefRow[] = [];
  for (const p of deps.people) {
    const person = live.get(String(p.id));
    if (!person) continue;
    const f = of.of(p.id);
    const band = shownBand(person, axis, 'group', scope.scopeKey, f);
    const set = own.get(p.id);
    const isSelf = p.id === deps.access.viewerId;
    const at = locks.get(p.id);
    // Potential before both halves are in is no band this seat was handed.
    const cameIn = axis === 'pot' && !f.potReviewFinal ? null : band.cameIn;
    const reason = isSelf ? OWN_BAND_BG : at ? personLocked(p.name)
      : closedReason ?? (axis === 'pm' && band.cameIn === null ? NOT_FINAL : null);
    rows.push({
      subjectId: p.id, name: p.name, company: p.company, cameIn, cameInNote: band.cameInNote, shown: band.shown,
      isDefault: band.isDefault, newlyConfirmed: of.newlyConfirmed.ids.has(p.id), hodNote: below.get(p.id)?.remark ?? '',
      remark: set?.remark ?? '', setByGroupPeople: Boolean(set?.setByGroupPeople), isSelf, canMove: reason === null, reason,
      lockedOn: at ? day(at) : null, bgCall: bandWithoutGroup(person, axis),
      // The lock takes both calls, and asks a final performance rating.
      lockable: mayLock && !isSelf && !at && person.pm.lmOverall !== null,
    });
  }
  const lockedCount = rows.filter((r) => r.lockedOn !== null).length;
  return {
    rows, curve: curveRows(axis, rows, null), locked, closedReason,
    open: rows.length - lockedCount, lockedCount, canLock: rows.some((r) => r.lockable),
  };
}

/** The screen sends the person, the band and the remark; the server works out everything else again. */
export async function moveGroupChiefBand(tx: Tx, deps: GroupChiefDeps, axis: CalibAxis, subjectId: number, band: string, remarkIn: string): Promise<GroupChiefResult> {
  const no = (error: string): GroupChiefResult => ({ ok: false, error });
  const off = gate(deps, axis) ?? refusal(deps, 'gc.move');
  if (off) return no(off);
  if (subjectId === deps.access.viewerId) return no(OWN_BAND_BG);
  if (!deps.people.some((p) => p.id === subjectId)) return no(NOT_IN_SCOPE);
  if (!TABLE_BANDS[axis].some(([b]) => b === band)) return no(chooseBand(axis));
  const remark = remarkIn.trim();
  const bad = deps.textRefusal(remark) ?? wordsOver(remark);
  if (bad) return no(bad);
  if (await groupLocked(tx, deps, axis)) return no(SCOPE_LOCKED);
  const late = await deps.windowClosed(axis);
  if (late) return no(late);
  const row = (await loadGroupChiefTable(tx, deps, axis)).rows.find((r) => r.subjectId === subjectId);
  if (!row) return no(NOT_IN_SCOPE);
  if (row.lockedOn !== null) return no(personLocked(row.name));
  if (axis === 'pm' && row.reason === NOT_FINAL) return no(NOT_FINAL);
  if (row.setByGroupPeople && band !== row.shown && (!remark || remark === row.remark)) return no(SET_BY_GROUP_PEOPLE);
  if (deps.access.isSuper && band !== row.shown && !remark) return no(GC_SUPER_REMARK);
  await moveBand(tx, scopeOf(deps, axis), subjectId, band as Band, row.cameIn, remark);
  return { ok: true, message: movedWords(row.name, band), table: await loadGroupChiefTable(tx, deps, axis) };
}

export async function resetGroupChiefTable(tx: Tx, deps: GroupChiefDeps, axis: CalibAxis): Promise<GroupChiefResult> {
  const no = (error: string): GroupChiefResult => ({ ok: false, error });
  const off = gate(deps, axis) ?? refusal(deps, 'gc.move');
  if (off) return no(off);
  if (await groupLocked(tx, deps, axis)) return no(SCOPE_LOCKED);
  const blocked = await deps.releasedRefusal() ?? await deps.windowClosed(axis);
  if (blocked) return no(blocked);
  const table = await loadGroupChiefTable(tx, deps, axis);
  // Locked calls and one's own stay; so do Group People's rows unless a super admin resets.
  const ids = table.rows.filter((r) => !r.isSelf && r.lockedOn === null && (deps.access.isSuper || !r.setByGroupPeople))
    .map((r) => r.subjectId);
  if (ids.length) await resetScope(tx, scopeOf(deps, axis), ids);
  return { ok: true, message: RESET_DONE, table: await loadGroupChiefTable(tx, deps, axis) };
}

/**
 * Lock the Group Chief's call for the ticked people, performance and potential together. One database call: the kept rows,
 * the locks and the audit row go in together or not at all. Someone not in the group or already locked is passed over;
 * one's own band and a rating that isn't final are named in the answer.
 */
export async function lockGroupChiefPeople(tx: Tx, deps: GroupChiefDeps, axis: CalibAxis, subjectIds: readonly number[]): Promise<GroupChiefResult> {
  const no = (error: string): GroupChiefResult => ({ ok: false, error });
  const off = gate(deps, 'pm') ?? refusal(deps, 'gc.lock');
  if (off) return no(off);
  const ticked = [...new Set(subjectIds)];
  if (!ticked.length) return no(GC_TICK);
  const potOn = deps.access.module('calibration');
  if (await groupLocked(tx, deps, 'pm')) return no(GC_GROUP_LOCKED);
  const blocked = await deps.releasedRefusal() ?? await deps.windowClosed('pm') ?? (potOn ? await deps.windowClosed('pot') : null);
  if (blocked) return no(blocked);
  const names = new Map(deps.people.map((p) => [p.id, p.name]));
  const inGroup = ticked.filter((i) => names.has(i));
  const locks = inGroup.length ? await personLocks(tx, deps, 'pm', inGroup) : new Map<number, string>();
  const open = inGroup.filter((i) => !locks.has(i));
  const skipped: string[] = [];
  const payload: { id: number; pm: Band | null; pot: Band | null }[] = [];
  const { live } = await facts(tx, deps, open);
  for (const id of open) {
    const person = live.get(String(id));
    if (id === deps.access.viewerId) { skipped.push("your own band is the super admin's"); continue; }
    if (!person || person.pm.lmOverall === null) { skipped.push(`${names.get(id)}'s rating isn't final yet`); continue; }
    payload.push({ id, pm: person.pm.lmOverall, pot: potOn ? bandWithoutGroup(person, 'pot') : null });
  }
  if (payload.length) {
    await tx.execute(sql`SELECT app.onehr_ye_calib_group_lock_people(${deps.cycle.id}, ${String(deps.groupId)}, ${JSON.stringify(payload)}::jsonb, ${deps.name})`);
  }
  const n = payload.length;
  const done = n ? `${n} locked: their calls go to the super admin for the final band.` : 'Nobody was locked.';
  return {
    ok: true, message: skipped.length ? `${done} Skipped: ${skipped.join('; ')}.` : done,
    table: await loadGroupChiefTable(tx, deps, axis),
  };
}

