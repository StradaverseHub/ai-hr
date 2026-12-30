/** `Pot360Port` over the onehr_ye_* tables: the rows `pot360` needs, for any number of subjects in the same nine reads (eight with
 * the extreme-rater setting off), the first being the check that the caller may see all of them. 360 answers are private: rater ids and answers live only
 * inside this call, and what comes back is pot360's row per subject (band and whether there were enough raters). */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import * as y from '../../../db/onehr-yearend-schema';
import type { Tx } from '../../../db/client';
import { chairOn } from './core-live-result';
import { pot360, type Pot360Rules, type Pot360Subject } from './yearend-pot360-model';
import { requireYearendSuper } from './yearend-super-gate';
import type { Pot360Port } from './yearend-live-loader';

export interface Pot360LoaderDeps {
  env?: Readonly<Record<string, string | undefined>>;
  /** OneHR's `_config_cycle`, whose minimum rater count applies: for an admin, the cycle they are viewing (the last closed
   * one when none is active); outside an admin's request, the active cycle. The caller says which. */
  configCycleId: number;
}

export const CHAIR_KEYS = { chair: 'exec_chair_id', team: 'exec_chair_team' } as const;

/** `_chair_norev_id(db, 'competency')`: the Chairman's person id while his Competency tick is off, else null. */
export function competencyUnreviewedChair(
  settings: Readonly<Record<string, string>>, people: readonly { id: number; role: string | null; leftAt: string | null }[],
): number | null {
  const id = /^\s*\+?\d+\s*$/.test(settings[CHAIR_KEYS.chair] ?? '') ? Number(settings[CHAIR_KEYS.chair]) : null;
  if (!people.some((p) => p.id === id && p.role !== 'admin' && p.leftAt === null)) return null;
  try {
    const saved: unknown = JSON.parse(settings[CHAIR_KEYS.team] || '{}');
    if (saved && typeof saved === 'object' && (saved as Record<string, unknown>).competency === true) return null;
  } catch { /* unreadable ticks are all off */ }
  return id;
}

export function createPot360(tx: Tx, tenantId: string, deps: Pot360LoaderDeps): Pot360Port {
  return async (cycleId, subjectIds) => {
    if (!subjectIds.length) return [];
    await requireYearendSuper(tx, tenantId, 'the 360 answers');
    const ids = [...new Set(subjectIds)];

    const c = y.onehrYeCycle;
    const cycles = await tx.select().from(c).where(eq(c.tenantId, tenantId));
    const scored = cycles.find((r) => r.id === cycleId);
    const config = cycles.find((r) => r.id === deps.configCycleId);

    const st = y.onehrYeAppSetting;
    const settings = Object.fromEntries((await tx.select({ key: st.key, value: st.value }).from(st)
      .where(eq(st.tenantId, tenantId))).map((r) => [r.key, r.value]));

    const cs = y.onehrYeCycleStatement;
    const statements = await tx.select({ tierN: cs.tierN, isFuture: cs.isFuture, count: sql<number>`count(*)::int` }).from(cs)
      .where(and(eq(cs.tenantId, tenantId), eq(cs.cycleId, cycleId))).groupBy(cs.tierN, cs.isFuture);

    const bw = y.onehrYeTcBandWeight;
    const bandWeights = await tx.select({ jobGrade: bw.jobGrade, w360: bw.w360, wTech: bw.wTech }).from(bw)
      .where(eq(bw.tenantId, tenantId));

    const a = y.onehrYeAssignment;
    const rs = y.onehrYeResponse;
    const p = y.onehrYePerson;
    const submitted = and(eq(a.tenantId, tenantId), eq(a.cycleId, cycleId), eq(a.status, 'submitted'), eq(a.archived, 0));
    const ofAssignment = and(eq(rs.tenantId, tenantId), eq(rs.assignmentId, a.id));

    // Every rater of the cycle, not only of these subjects: a rater is extreme on everything they marked.
    // With the setting off nobody is extreme, and OneHR does not ask.
    const raterMarks = settings['extremes_adjust_enabled'] !== '1' ? [] : await tx.select({
      assessorId: a.assessorId, total: sql<number>`count(*)::int`,
      yes: sql<number>`count(*) FILTER (WHERE ${rs.answer} = 'yes')::int`,
      no: sql<number>`count(*) FILTER (WHERE ${rs.answer} = 'no')::int`,
    }).from(a)
      .innerJoin(rs, ofAssignment)
      .innerJoin(p, and(eq(p.tenantId, tenantId), eq(p.id, a.assessorId), sql`${p.role} <> 'admin'`, eq(p.isDemo, 0)))
      .where(submitted).groupBy(a.assessorId);

    const answered = await tx.select({
      subjectId: a.subjectId, assignmentId: a.id, assessorId: a.assessorId,
      statementId: cs.id, isFuture: cs.isFuture, answer: rs.answer,
    }).from(a)
      .leftJoin(rs, ofAssignment)
      .leftJoin(cs, and(eq(cs.tenantId, tenantId), eq(cs.id, rs.statementId)))
      .where(and(submitted, inArray(a.subjectId, ids)))
      .orderBy(asc(a.assessorId), asc(rs.statementId));

    const ta = y.onehrYeTcAssessment;
    const tg = y.onehrYeTcAssignment;
    const ts = y.onehrYeTcScore;
    const lines = await tx.select({
      subjectId: ta.subjectId, status: ta.status, lineId: tg.id, isFuture: tg.isFuture,
      answer: ts.answer, managerAnswer: ts.managerAnswer,
    }).from(ta)
      .leftJoin(tg, and(eq(tg.tenantId, tenantId), eq(tg.cycleId, cycleId), eq(tg.subjectId, ta.subjectId)))
      .leftJoin(ts, and(eq(ts.tenantId, tenantId), eq(ts.assessmentId, ta.id), eq(ts.assignmentId, tg.id)))
      .where(and(eq(ta.tenantId, tenantId), eq(ta.cycleId, cycleId), inArray(ta.subjectId, ids)))
      .orderBy(asc(tg.id));

    const chairId = Number(settings[CHAIR_KEYS.chair]);
    const persons = await tx.select({ id: p.id, role: p.role, leftAt: p.leftAt, jobGrade: p.jobGrade, managerId: p.managerId }).from(p)
      .where(and(eq(p.tenantId, tenantId), inArray(p.id, Number.isSafeInteger(chairId) ? [...ids, chairId] : ids)));
    const person = new Map(persons.map((r) => [r.id, r]));
    const chair = chairOn(deps.env) ? competencyUnreviewedChair(settings, persons) : null;

    const ratings = new Map<number, Map<number, { assessorId: number; answers: { isFuture: number | null; answer: string | null }[] }>>();
    for (const r of answered) {
      let of = ratings.get(r.subjectId);
      if (!of) ratings.set(r.subjectId, of = new Map());
      let one = of.get(r.assignmentId);
      if (!one) of.set(r.assignmentId, one = { assessorId: r.assessorId, answers: [] });
      if (r.statementId !== null) one.answers.push({ isFuture: r.isFuture, answer: r.answer });
    }
    const tc = new Map<number, { status: string; lines: { isFuture: number | null; answer: string | null; managerAnswer: string | null }[] }>();
    for (const r of lines) {
      let one = tc.get(r.subjectId);
      if (!one) tc.set(r.subjectId, one = { status: r.status, lines: [] });
      if (r.lineId !== null) one.lines.push({ isFuture: r.isFuture, answer: r.answer, managerAnswer: r.managerAnswer });
    }

    const four = (...v: (number | null)[]) => v;
    const rules: Pot360Rules = {
      cycle: scored ? {
        noPotential: scored.noPotential, tiersJson: scored.tiersJson, lowMax: scored.lowMax, midMax: scored.midMax,
        pts360: four(scored.pts360Dc, scored.pts360Dn, scored.pts360Vc, scored.pts360Vn),
        ptsTc: four(scored.ptsTcDc, scored.ptsTcDn, scored.ptsTcVc, scored.ptsTcVn),
      } : null,
      configMinValid: config?.minValid ?? null,
      settings,
      statements: statements.flatMap((r) => (r.tierN === null ? [] : [{ tierN: r.tierN, isFuture: r.isFuture, count: r.count }])),
      bandWeights,
      raterMarks,
    };
    const subjects: Pot360Subject[] = ids.map((id) => ({
      subjectId: id,
      jobGrade: person.get(id)?.jobGrade ?? null,
      ratings: [...(ratings.get(id)?.values() ?? [])],
      tc: tc.get(id) ?? null,
      tcUnreviewedCounts: chair !== null && id !== chair && person.get(id)?.managerId === chair,
    }));
    return pot360(rules, subjects);
  };
}
