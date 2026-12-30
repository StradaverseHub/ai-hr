// Department Review by the HOD: load the table, save one person (the last Save submits), the super admin's unlock.
// Bands come from `shownBand`, writes from yearend-calibration-writes.ts. Who may do what arrives in `DeptDeps`: the
// shared access rule, the window, the late pass and the HOD's population are the host's to supply.
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import type { Band } from './core-bands';
import { chairOn, liveSnapshots } from './core-live-result';
import { loadLiveRows, type LiveLoaderDeps } from './yearend-live-loader';
import { shownBand, type CalibAxis, type ScopedBand } from './yearend-released-band';
import { loadCalibFacts } from './yearend-calib-facts';
import { lockScope, moveBand, scopeRemarks, unlockScope, type CalibScope } from './yearend-calibration-writes';
import { hodScopeKey } from './yearend-calibration-hod-model';
import {
  bandCounts, complete, DEPT_BANDS, higherLockWords, NOT_IN_SCOPE, orderRows, OWN_BAND, REMARK_NEEDED, remarkRefusal,
  savedRefusal, SUBMITTED, unassignedMessage, type DeptRow,
} from './yearend-dept-review-model';

/** The part of the ACCESS.md shape this screen asks. */
export interface DeptAccess {
  isSuper: boolean;
  viewerId: number;
  module(key: 'pm' | 'calibration'): boolean;
  leaderRefusal(ability: 'hod.move', cycle: { name: string | null; unitOut: null }): string | null;
}
export interface DeptPerson { id: number; name: string; company: string }
export interface DeptDeps {
  tenantId: string;
  cycle: { id: number; name: string | null };
  /** The calculation login: the live results. */
  calcTx: Tx;
  live: LiveLoaderDeps;
  access: DeptAccess;
  /** `hodPopulation` of the signed-in HOD, in name order. Empty for anyone who holds no HOD role. */
  people: readonly DeptPerson[];
  /** `window_closed("pm_hod" | "pot_hod", scope=[hod_id])`. */
  windowClosed(cell: 'pm_hod' | 'pot_hod'): Promise<string | null>;
  /** This HOD's own late pass is running. */
  latePass(cell: 'pm_hod' | 'pot_hod'): Promise<boolean>;
  /** `stored_text_refusal`. */
  textRefusal(text: string): string | null;
}
export interface DeptReview {
  rows: DeptRow[];
  bandCounts: ReturnType<typeof bandCounts>;
  unassigned: string | null;
  closedReason: string | null;
  submitted: boolean;
}

const cellOf = (axis: CalibAxis): 'pm_hod' | 'pot_hod' => (axis === 'pm' ? 'pm_hod' : 'pot_hod');
const scopeOf = (deps: DeptDeps, axis: CalibAxis): CalibScope =>
  ({ cycleId: deps.cycle.id, axis, tier: 'hod', scopeKey: hodScopeKey(deps.access.viewerId) });

function gate(deps: DeptDeps, axis: CalibAxis): string | null {
  const module = axis === 'pm' ? 'pm' : 'calibration';
  if (!deps.access.module(module)) return 'This part is switched off.';
  return deps.access.leaderRefusal('hod.move', { name: deps.cycle.name, unitOut: null });
}

async function higherLock(tx: Tx, deps: DeptDeps, axis: CalibAxis): Promise<string | null> {
  const ids = `{${deps.people.map((p) => Math.trunc(p.id)).join(',')}}`;
  const rows = await tx.execute(sql`SELECT c.subject_id, c.reason, EXISTS (SELECT 1 FROM app.onehr_ye_calib_groups_of(ARRAY[c.subject_id])) AS grouped
    FROM app.onehr_ye_calib_closed(${deps.cycle.id}::integer, ${axis}::text, 'hod'::text, ${ids}::integer[]) c WHERE c.reason IS NOT NULL`) as unknown as
    { subject_id: number; reason: string; grouped: boolean }[];
  const company = new Map(deps.people.map((p) => [p.id, p.company]));
  const words = rows.map((r) => higherLockWords(r.reason, company.get(r.subject_id) ?? '', r.grouped)).sort();
  return words[0] ?? null;
}

export async function loadDeptReview(tx: Tx, deps: DeptDeps, axis: CalibAxis): Promise<DeptReview> {
  const off = gate(deps, axis);
  const ids = deps.people.map((p) => p.id);
  if (off || !ids.length) return { rows: [], bandCounts: bandCounts(axis, []), unassigned: null, closedReason: off, submitted: false };
  const scope = scopeOf(deps, axis);
  const s = y.onehrYeCalibSession;
  const sessions = await tx.select({ lockedAt: s.lockedAt }).from(s).where(and(eq(s.tenantId, deps.tenantId),
    eq(s.cycleId, scope.cycleId), eq(s.axis, axis), eq(s.tier, 'hod'), eq(s.scopeKey, scope.scopeKey)));
  const submitted = sessions.some((r) => r.lockedAt !== null);
  const closedReason = await deps.windowClosed(cellOf(axis)) ?? await higherLock(tx, deps, axis);
  const late = await deps.latePass(cellOf(axis));
  const live = liveSnapshots(await loadLiveRows(deps.calcTx, deps.tenantId, scope.cycleId, ids, deps.live), chairOn(deps.live.env));
  const facts = await loadCalibFacts(deps.calcTx, tx, deps.tenantId, scope.cycleId, ids, live, deps.live);
  const mine = new Map((await scopeRemarks(tx, scope, ids)).filter((r) => r.tier === 'hod').map((r) => [r.subjectId, r]));

  const rows: DeptRow[] = [];
  for (const p of deps.people) {
    const person = live.get(String(p.id));
    if (!person) continue;
    const band: ScopedBand = shownBand(person, axis, 'hod', scope.scopeKey, facts.of(p.id));
    const set = mine.get(p.id);
    const isSelf = p.id === deps.access.viewerId;
    const setByGroupPeople = Boolean(set?.setByGroupPeople);
    const saved = Boolean(set) && !setByGroupPeople && !late;
    // A potential that came up before both halves are in is no band the HOD was handed.
    const cameIn = axis === 'pot' && !facts.of(p.id).potReviewFinal ? null : band.cameIn;
    const reason = isSelf ? OWN_BAND : setByGroupPeople ? 'Set by Group People' : submitted && !late ? SUBMITTED
      : closedReason ?? (saved ? savedRefusal(p.name) : null);
    rows.push({
      subjectId: p.id, name: p.name, company: p.company, cameIn, cameInNote: band.cameInNote, shown: band.shown,
      isDefault: band.isDefault, hasCameIn: band.cameIn !== null, newlyConfirmed: facts.newlyConfirmed.ids.has(p.id),
      remark: set?.remark ?? '', saved, setByGroupPeople, isSelf, canMove: reason === null, reason,
    });
  }
  const ordered = orderRows(rows);
  return { rows: ordered, bandCounts: bandCounts(axis, ordered), unassigned: unassignedMessage(axis, ordered), closedReason, submitted };
}

export type DeptSave = { ok: false; error: string } | { ok: true; review: DeptReview; submittedNow: boolean };

/** The screen sends the person, the band and the remark; the server works out everything else again. */
export async function saveDeptBand(tx: Tx, deps: DeptDeps, axis: CalibAxis, subjectId: number, band: string, remarkIn: string): Promise<DeptSave> {
  const no = (error: string): DeptSave => ({ ok: false, error });
  const off = gate(deps, axis);
  if (off) return no(off);
  if (subjectId === deps.access.viewerId) return no(OWN_BAND);
  if (!deps.people.some((p) => p.id === subjectId)) return no(NOT_IN_SCOPE);
  if (!DEPT_BANDS[axis].some(([b]) => b === band)) return no(axis === 'pm' ? 'Choose a performance band.' : 'Choose Low, Mid, or High.');
  const remark = remarkIn.trim();
  const bad = deps.textRefusal(remark) ?? remarkRefusal(remark);
  if (bad) return no(bad);
  const row = (await loadDeptReview(tx, deps, axis)).rows.find((r) => r.subjectId === subjectId);
  if (!row) return no(NOT_IN_SCOPE);
  if (!row.canMove) return no(row.reason ?? NOT_IN_SCOPE);
  if (row.cameIn !== null && band !== row.cameIn && !remark) return no(REMARK_NEEDED);
  const scope = scopeOf(deps, axis);
  await moveBand(tx, scope, subjectId, band as Band, row.cameIn, remark);
  let review = await loadDeptReview(tx, deps, axis);
  const submittedNow = !review.submitted && !review.closedReason && complete(axis, review.rows);
  if (submittedNow) {
    await lockScope(tx, scope, deps.people.map((p) => p.id));
    review = await loadDeptReview(tx, deps, axis);
  }
  return { ok: true, review, submittedNow };
}

/** The super admin alone reopens a submitted review; both axes, always with a remark. */
export async function unlockDeptReview(tx: Tx, access: DeptAccess, cycleId: number, hodId: number, subjectIds: readonly number[], remark: string): Promise<string | null> {
  if (!access.isSuper) return 'Only the super admin can unlock a department review.';
  if (!remark.trim()) return 'Add a remark: why is this review being unlocked?';
  await unlockScope(tx, { cycleId, tier: 'hod', scopeKey: hodScopeKey(hodId) }, subjectIds, remark.trim());
  return null;
}
