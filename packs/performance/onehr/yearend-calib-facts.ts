// The three facts a band needs that are not on the live rows (`ScopedBandFacts`), for a whole population at once:
// the person's own overall (`pm_self_overalls(provisional=True)`), who is newly confirmed (`newly_confirmed_ids`) and
// whether their potential review has both halves (`_pot_review_final`). `calcTx` is the calculation login (or the super
// admin's), `appTx` the signed-in person's.
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import { chairOn, type LivePerson } from './core-live-result';
import type { Band } from './core-bands';
import { finalOveralls, overallData, type OverallRows } from './yearend-overalls';
import { loadOverallRows } from './yearend-overalls-loader';
import { CHAIR_KEYS, competencyUnreviewedChair } from './yearend-pot360-loader';
import type { LiveLoaderDeps } from './yearend-live-loader';
import type { NewlyConfirmed, ScopedBandFacts } from './yearend-released-band';

const PM_BANDS: ReadonlySet<string> = new Set(['UA', 'BE', 'ME', 'AE', 'OU']);
const POT_BANDS: ReadonlySet<string> = new Set(['Low', 'Mid', 'High']);

export async function loadNewlyConfirmed(appTx: Tx, cycleId: number): Promise<NewlyConfirmed> {
  const rows = await appTx.execute(sql`SELECT subject_id, conf_potential FROM app.onehr_ye_newly_confirmed(${cycleId})`) as unknown as
    { subject_id: number; conf_potential: string | null }[];
  const ids = new Set<number>();
  const pot: Record<string, Band> = {};
  for (const r of rows) {
    ids.add(r.subject_id);
    if (r.conf_potential && POT_BANDS.has(r.conf_potential)) pot[String(r.subject_id)] = r.conf_potential as Band;
  }
  return { ids, pot };
}

/** What the person entered themselves: every KPI line submitted, no approval needed and none applied. Never a part figure. */
function ownRows(rows: OverallRows, cycleId: number): OverallRows {
  const mine = new Set(rows.targets.filter((t) => t.cycleId === cycleId).map((t) => t.id));
  return {
    ...rows,
    approvals: rows.approvals.filter((a) => !mine.has(a.targetId)),
    results: rows.results.map((r) => (mine.has(r.targetId) && !r.draft ? { ...r, admin_filled: 1 } : r)),
  };
}

/** `comp` half of `_pot_review_final`: reviewed, or nothing assigned, or submitted and nobody reviews it. */
async function competencyDone(tx: Tx, tenantId: string, cycleId: number, ids: number[], env: LiveLoaderDeps['env']): Promise<Set<number>> {
  const ta = y.onehrYeTcAssessment, tg = y.onehrYeTcAssignment, s = y.onehrYeAppSetting, p = y.onehrYePerson;
  const status = new Map((await tx.select({ id: ta.subjectId, status: ta.status }).from(ta)
    .where(and(eq(ta.tenantId, tenantId), eq(ta.cycleId, cycleId), inArray(ta.subjectId, ids)))).map((r) => [r.id, r.status]));
  const assigned = new Set((await tx.selectDistinct({ id: tg.subjectId }).from(tg)
    .where(and(eq(tg.tenantId, tenantId), eq(tg.cycleId, cycleId), inArray(tg.subjectId, ids)))).map((r) => r.id));
  const settings = Object.fromEntries((await tx.select({ key: s.key, value: s.value }).from(s)
    .where(and(eq(s.tenantId, tenantId), inArray(s.key, [CHAIR_KEYS.chair, CHAIR_KEYS.team])))).map((r) => [r.key, r.value]));
  const chairId = Number(settings[CHAIR_KEYS.chair]);
  const persons = await tx.select({ id: p.id, role: p.role, leftAt: p.leftAt, jobGrade: p.jobGrade, managerId: p.managerId }).from(p)
    .where(and(eq(p.tenantId, tenantId), inArray(p.id, Number.isSafeInteger(chairId) ? [...ids, chairId] : ids)));
  const chair = chairOn(env) ? competencyUnreviewedChair(settings, persons) : null;
  const managerOf = new Map(persons.map((r) => [r.id, r.managerId]));
  return new Set(ids.filter((id) => !assigned.has(id) || status.get(id) === 'reviewed'
    || (status.get(id) === 'submitted' && chair !== null && id !== chair && managerOf.get(id) === chair)));
}

export interface CalibFacts {
  newlyConfirmed: NewlyConfirmed;
  of(subjectId: number): ScopedBandFacts;
}

/** `live` is `liveSnapshots` of the same people, so the 360 is read once. */
export async function loadCalibFacts(
  calcTx: Tx, appTx: Tx, tenantId: string, cycleId: number, subjectIds: readonly number[],
  live: ReadonlyMap<string, LivePerson>, deps: LiveLoaderDeps,
): Promise<CalibFacts> {
  const ids = [...new Set(subjectIds)];
  const newlyConfirmed = await loadNewlyConfirmed(appTx, cycleId);
  if (!ids.length) return { newlyConfirmed, of: () => ({ ownEntry: null, newlyConfirmed, potReviewFinal: false }) };
  const own = finalOveralls(overallData(ownRows(await loadOverallRows(calcTx, tenantId, cycleId, ids), cycleId), deps.names), cycleId, ids).overalls;
  const done = await competencyDone(calcTx, tenantId, cycleId, ids, deps.env);
  return {
    newlyConfirmed,
    of(subjectId) {
      const label = own.get(subjectId)?.label ?? null;
      return {
        ownEntry: label !== null && PM_BANDS.has(label) ? label as Band : null,
        newlyConfirmed,
        potReviewFinal: Boolean(live.get(String(subjectId))?.potInput.raw360?.scoreValid) && done.has(subjectId),
      };
    },
  };
}
