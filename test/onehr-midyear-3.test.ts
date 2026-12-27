import { describe, expect, it } from 'vitest';
import * as m from '../packs/performance/onehr/midyear-hod-review-model';
import { hodHasRole, type SeatWorld } from '../packs/performance/onehr/core-seats';
import { MIDYEAR_PERMISSIONS, midyearScopesFor } from '../packs/performance/onehr/midyear-permissions';
import casesDoc from '../scripts/onehr-parity/cases-midyear-3.json';
import fixture from '../scripts/onehr-parity/fixtures/midyear-3-cc994df2.json';

// Mid-Year slice 3: the HOD's Department Review. Expected values come from scripts/onehr-parity/slice_midyear_3.py
// running OneHR's own code at cc994df2 on these synthetic rows; never hand-edited.
type Obj = Record<string, unknown>;
type Case = Obj & { id: string; kind: string; guards: string[]; world?: Obj };
const doc = casesDoc as unknown as { defaults: { world: Obj; user: Obj }; cases: Case[] };
const cases = doc.cases;
const expected = new Map((fixture as { results: { id: string; expected: unknown }[] }).results.map((r) => [r.id, r.expected]));

/** The same merge and the same shims as slice_midyear_3.world_of / namespace. */
function worldOf(c: Case, log: unknown[][]): m.HodWorld & { actor: number; message: string | null; applyErr: string | null } {
  const w = { ...doc.defaults.world, ...(c.world ?? {}) } as Obj;
  w.users = ((w.users ?? []) as Obj[]).map((p) => ({ ...doc.defaults.user, full_name: `Person ${String(p.id)}`, ...p }));
  w.sessions = ((w.sessions ?? []) as Obj[]).map((s) => ({ business_group: null, locked_at: null, ...s }));
  const passes = (w.passes ?? {}) as Record<string, string[]>;
  const hit = (cell: string, scope: readonly string[] | null) => {
    const p = passes[cell] ?? [];
    return scope === null ? p.length > 0 : scope.some((x) => p.includes(x));
  };
  const closed = (w.windowClosed ?? {}) as Record<string, string>;
  w.windowClosed = (cell: string, scope: readonly string[] | null) => (closed[cell] && !hit(cell, scope) ? closed[cell] : null);
  w.latePass = hit;
  const applyErr = (w.applyErr ?? null) as string | null;
  w.apply = (call: m.ApplyCall) => {
    log.push(call.axis === 'pm' ? ['pm', call.tier, call.pid, call.band, call.text] : ['pot', call.pid, call.band, call.text]);
    return applyErr;
  };
  return w as unknown as ReturnType<typeof worldOf>;
}

function run(c: Case): unknown {
  const log: unknown[][] = [];
  const w = worldOf(c, log);
  const s = (k: string) => c[k] as never;
  switch (c.kind) {
    case 'remarkNeeded': return m.hodRemarkNeeded(s('tier'), s('newBand'), s('cameIn'), s('justification'));
    case 'remarkOver': return m.calibRemarkOver(s('tier'), s('text'));
    case 'keepSaved': return m.hodKeepSavedRemark(s('justification'), s('saved'), w.message);
    case 'rank': return m.deptReviewRank(s('adjusted'), s('needsBand'), s('notTheirs'));
    case 'unassigned': {
      const people = m.deptReviewUnassigned(s('rows'), s('pot'));
      return { people, msg: people.length ? m.deptReviewUnassignedMsg(people, s('pot')) : null };
    }
    case 'savedMsg': return { msg: m.hodSavedMsg(s('name')), noReset: m.HOD_NO_RESET_MSG, remarkMsg: m.HOD_REMARK_MSG };
    case 'submitted': return m.hodReviewSubmitted(s('axes'));
    case 'holders': {
      const ids = c.ids as number[];
      return { hasRole: ids.map((i) => m.reviewHodHasRole(w, i)), withReview: m.hodIdsWithReview(w, ids),
        skip: ids.map((i) => [m.hodReviewSkipsEveryone(w, i) ? ' AND 0' : '', []]) };
    }
    case 'open': return m.hodReviewsOpen(w, s('cycle'), (c.bg ?? null) as string | null, (c.company ?? null) as string | null, s('axis'));
    case 'axes': return Object.fromEntries([...m.hodReviewAxes(w, s('ids'))].map(([k, v]) => [String(k), v]));
    case 'closed': {
      const pop = w.users.filter((u) => (c.population as number[]).includes(u.id)).sort((a, b) => a.id - b.id);
      return { closed: m.hodReviewClosed(w, s('axis'), s('cycle'), pop, (c.hod ?? null) as number | null, Boolean(c.skipWindow)),
        info: m.hodHigherLockInfo(w, s('axis'), s('cycle'), pop) };
    }
    case 'saved': return { already: m.hodSavedAlready(w, s('axis'), (c.session ?? null) as number | null, s('subject')),
      pass: m.hodPassReedit(w, s('axis'), (c.session ?? null) as number | null) };
    case 'reedit': return { reedit: m.deptReviewReedit(w, w.actor, s('stage'), (c.data ?? null) as m.OverviewData | null),
      pass: m.hodReeditPass(w, w.actor, s('stage')) };
    case 'complete': return m.deptReviewComplete(w, s('stage'));
    case 'afterSubmit': {
      const [other, line, chips] = m.deptReviewAfterSubmit(w, s('stage'));
      return { other, line, chips };
    }
    case 'person': return m.deptReviewPerson(w, s('stage'), c.want);
    case 'saveRemark': {
      const [row, e] = m.deptReviewSaveRemark(w, s('stage'), s('pid'), (c.text ?? null) as string | null, (c.band ?? null) as string | null);
      return { ok: row !== null, err: e, calls: log };
    }
    default: throw new Error(`unknown kind ${c.kind}`);
  }
}

describe('Mid-Year slice 3: the HOD Department Review matches OneHR (cc994df2)', () => {
  it('has a derived expectation for every case', () => {
    expect(cases.length).toBeGreaterThan(80);
    for (const c of cases) expect(expected.has(c.id), c.id).toBe(true);
  });
  for (const c of cases) {
    it(`${c.id} [${c.guards.join(', ')}]`, () => {
      expect(run(c)).toEqual(expected.get(c.id));
    });
  }
});

describe('Mid-Year slice 3: the seat read is slice A\'s', () => {
  it('holdersFromSeats + reviewHodHasRole equals core-seats hodHasRole', () => {
    const sw: SeatWorld = {
      people: [
        { id: '1', isAdmin: false, hodId: null, bgCeoOf: null, buCeoBg: null, buCeoCompany: null },
        { id: '2', isAdmin: false, hodId: null, bgCeoOf: 'BG1', buCeoBg: null, buCeoCompany: null },
        { id: '3', isAdmin: false, hodId: null, bgCeoOf: null, buCeoBg: null, buCeoCompany: null },
        { id: '4', isAdmin: false, hodId: null, bgCeoOf: null, buCeoBg: null, buCeoCompany: null },
      ],
      buCeoSeats: [{ businessGroup: 'BG1', company: 'U1', holderId: '3' }],
      buCalibrationGroups: [{ id: 'g', name: 'G', businessGroup: 'BG1', company: 'U1', calibratorId: '4', active: true }],
      groupChiefGroups: [],
    };
    const h = m.holdersFromSeats(sw);
    const w = { ceo: h.ceo, cal: h.cal } as unknown as m.HodWorld;
    for (const id of ['1', '2', '3', '4']) expect(m.reviewHodHasRole(w, Number(id))).toBe(hodHasRole(sw, id));
    expect(m.reviewHodHasRole(w, 1)).toBe(true);
    expect(m.reviewHodHasRole(w, 4)).toBe(false);
  });
});

describe('Mid-Year slice 3: who may act', () => {
  it('only the HOD acts on a Department Review, over their department', () => {
    expect(midyearScopesFor(['hod'], 'performance.dept_review.act')).toEqual(['department']);
    for (const r of Object.keys(MIDYEAR_PERMISSIONS) as (keyof typeof MIDYEAR_PERMISSIONS)[]) {
      if (r !== 'hod') expect(midyearScopesFor([r], 'performance.dept_review.act'), r).toEqual([]);
    }
  });
});
