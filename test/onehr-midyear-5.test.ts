import { describe, expect, it } from 'vitest';
import * as m from '../packs/performance/onehr/midyear-competency-model';
import { bgCeoRoleModules } from '../packs/performance/onehr/core-participation';
import { MIDYEAR_PERMISSIONS, midyearCan, midyearScopesFor } from '../packs/performance/onehr/midyear-permissions';
import casesDoc from '../scripts/onehr-parity/cases-midyear-5.json';
import fixture from '../scripts/onehr-parity/fixtures/midyear-5-cc994df2.json';

// Mid-Year slice 5: competencies. The parity block's expected values come from scripts/onehr-parity/slice_midyear_5.py
// running OneHR's own code at cc994df2 on these synthetic rows; never hand-edited. The card and access blocks below are
// hand-cased, each citing its app.py lines.
type Obj = Record<string, unknown>;
type Case = Obj & { id: string; kind: string; guards: string[]; world?: Obj };
const doc = casesDoc as unknown as { defaults: { world: Obj; assignment: Obj }; cases: Case[] };
const expected = new Map((fixture as { results: { id: string; expected: unknown }[] }).results.map((r) => [r.id, r.expected]));

type World = m.TcWorld & { raw: Obj; calls: string[] };
/** The same merge as slice_midyear_5.world_of / build_db. */
function worldOf(c: Case): World {
  const w = { ...doc.defaults.world, ...(c.world ?? {}) } as Obj;
  const asg = ((w.assignments ?? []) as Obj[]).map((a) => ({ ...doc.defaults.assignment, ...a }));
  return {
    raw: w, calls: [], cycle: w.cycle as number,
    skills: (w.skills as Obj[]).map((s) => ({ id: s.id as number, title: s.title as string, level: (s.level ?? null) as number | null, category: (s.category ?? null) as string | null })),
    assignments: asg.map((a) => ({ id: a.id as number, cycleId: a.cycle_id as number, subjectId: a.subject_id as number, skillId: a.skill_id as number, isFuture: !!a.is_future, seq: a.seq as number, addedOpen: !!a.added_open })),
    assessments: (w.assessments as Obj[]).map((t) => ({ id: t.id as number, cycleId: (t.cycle_id ?? w.cycle) as number, subjectId: t.subject_id as number, status: (t.status ?? 'pending') as string,
      onBehalf: !!t.on_behalf, overallRemark: (t.overall_remark ?? null) as string | null, managerOverallRemark: (t.manager_overall_remark ?? null) as string | null, reviewedBy: null })),
    scores: (w.scores as Obj[]).map((s) => ({ assessmentId: s.assessment_id as number, assignmentId: s.assignment_id as number, answer: (s.answer ?? null) as string | null,
      managerAnswer: (s.manager_answer ?? null) as string | null, remark: (s.remark ?? null) as string | null, managerRemark: (s.manager_remark ?? null) as string | null })),
    sectionRemarks: (w.sectionRemarks as Obj[]).map((r) => ({ assessmentId: r.assessment_id as number, category: r.category as string, remark: (r.remark ?? null) as string | null, managerRemark: (r.manager_remark ?? null) as string | null })),
  };
}
/** The world's knobs as the oracle's shims read them (slice_midyear_5.namespace). */
function hooksOf(w: World): m.TcHooks {
  const r = w.raw;
  const closed = r.closed as Record<string, string>, out = r.out as number[], off = r.abilityOff as string[];
  return {
    windowClosed: (cell) => closed[cell] ?? null,
    refuses: (text) => text.toLowerCase().includes('ignore previous'),
    takesPart: (id) => !out.includes(id as number),
    abilityOff: (ab) => (off.includes(ab) ? 'Switched off.' : null),
    reportIds: (mid) => (r.reports as Record<string, number[]>)[String(mid)] ?? [],
    selfClosed: (id) => (r.selfClosed as number[]).includes(id as number),
    bandMove: () => (r.bandMove as [string, string] | null) ?? null,
    moduleOff: () => (r.moduleOff as string | null) ?? null,
    ownBeforeRelease: () => !!r.ownBeforeRelease,
    points: r.points as m.TcPoints,
    record: (e) => w.calls.push(e),
  };
}
const textOf = (spec: unknown): string => {
  if (spec && typeof spec === 'object') { const s = spec as { words: number; tail?: string }; return Array.from({ length: s.words }, () => 'word').join(' ') + (s.tail ?? ''); }
  return spec as string;
};
const stateAfter = (w: World) => ({
  assessments: [...w.assessments].sort((a, b) => Number(a.id) - Number(b.id)).map((t) => [t.id, t.subjectId, t.status, t.onBehalf ? 1 : 0, t.overallRemark, t.managerOverallRemark, t.reviewedBy]),
  scores: w.scores.map((s) => [s.assessmentId, s.assignmentId, s.answer, s.managerAnswer, s.remark, s.managerRemark]),
  open: w.assignments.filter((a) => a.addedOpen).map((a) => a.id).sort((a, b) => Number(a) - Number(b)),
});
const pair = <T>([res, err]: [T | null, m.TcErr | null]) => ({ res, err });

function run(c: Case): unknown {
  const w = worldOf(c), h = hooksOf(w), cid = w.cycle;
  const me: m.TcUser = { id: w.raw.actor as number, demo: !!w.raw.demo };
  const s = (k: string) => c[k] as never;
  const assess = (sub: number) => m.assessmentOf(w, cid, sub);
  switch (c.kind) {
    case 'selfEdit': { const a = c.status === null ? null : { status: c.status as string }; return [m.tcCanSelfEdit(a), m.tcSelfEditable(me, a)]; }
    case 'addedOpen': return { open: m.tcAddedOpen(w, s('subject'), (c.cid ?? cid) as number).map((a) => a.id), row: (c.aids as (number | null)[]).map((x) => m.tcRowOpen(w, s('subject'), cid, x)) };
    case 'progress': return m.tcProgress(w, cid, s('subject'), assess(s('subject'))?.id ?? null);
    case 'score': { const id = assess(s('subject'))!.id; return (['self', 'effective', 'manager'] as const).map((src) => m.tcScore(w, h.points, id, src)); }
    case 'rows': {
      const viewer = c.viewer === undefined || c.viewer === null ? null : { id: c.viewer as number };
      const { rows, groups } = m.tcRows(w, h, cid, s('subject'), assess(s('subject'))?.id ?? null, viewer);
      return { rows: rows.map((r) => [r.assignment.id, r.answer, r.managerAnswer, r.remark, r.managerRemark, r.effective, r.moderated]),
        groups: groups.map((g) => [g.name, g.rows.map((r) => r.assignment.id), g.remark, g.managerRemark]) };
    }
    case 'setAnswer': {
      const args = { ...(c.args as Obj) };
      if ('note' in args) args.note = textOf(args.note);
      return { out: m.tcSetCompetency(w, h, me, cid, args), state: stateAfter(w) };
    }
    case 'remarkText': return m.cardRemarkTextError(textOf(c.text), h.refuses);
    case 'writeNote': { const a = m.tcGetOrCreateAssessment(w, cid, me.id); m.tcWriteOverallNote(a, textOf(c.text)); return a.overallRemark; }
    case 'context': {
      const ctx = m.tcContext(w, h, me);
      return ctx && { rows: ctx.rows.map((r) => r.assignment.id), done: ctx.done, total: ctx.total, status: ctx.status, editable: ctx.editable, addedOnly: ctx.addedOnly };
    }
    case 'remarkGate': return m.tcRemarkGate(w, h, me);
    case 'doSubmit': { const [ok, err] = m.tcDoSubmit(w, h, me, cid); return { ok, err, state: stateAfter(w), calls: w.calls }; }
    case 'override': return { ...pair(m.tcOverrideOne(w, h, me, cid, s('subject'), s('aid'), (c.answer ?? null) as string | null, (c.remark ?? null) as string | null)), state: stateAfter(w) };
    case 'behalfState': return m.tcBehalfState(w, h, me, cid, s('subject'), (c.status ?? null) as string | null);
    case 'approve': return { ...pair(m.tcApproveAssessment(w, h, me, cid, s('subject'))), state: stateAfter(w), calls: w.calls };
    case 'mgrRemark': return { ...pair(m.tcManagerRemarkWrite(w, h, me, cid, s('subject'), textOf(c.text))), state: stateAfter(w) };
    default: throw new Error(`unknown kind ${c.kind}`);
  }
}

describe('Mid-Year slice 5: parity with OneHR cc994df2', () => {
  it('has a derived result for every case', () => {
    expect(doc.cases.length).toBeGreaterThan(100);
    for (const c of doc.cases) expect(expected.has(c.id), c.id).toBe(true);
  });
  for (const c of doc.cases) it(`${c.kind}: ${c.id}`, () => expect(run(c)).toEqual(expected.get(c.id)));
});

describe('Mid-Year slice 5: the remark ceiling refuses, never trims', () => {
  const words = (n: number) => Array.from({ length: n }, () => 'w').join(' ');
  it('300 words saves, 301 is refused with the count', () => {
    expect(m.cardRemarkTextError(words(300), () => false)).toBeNull();
    expect(m.cardRemarkTextError(words(301), () => false)?.[0]).toBe('too_long');
  });
  it('counts words as Python split() does (any run of whitespace)', () => {
    expect(m.wordCount('  a\tb\n\nc  ')).toBe(3);
    expect(m.wordCount('')).toBe(0);
  });
  it('replyIsStub counts characters, not UTF-16 units', () => {
    expect(m.replyIsStub('😀😀😀😀😀')).toBe(true);
    expect(m.replyIsStub('Led the costing review')).toBe(false);
  });
});

describe('Mid-Year slice 5: the cards (hand-cased)', () => {
  const base = (): Case => ({ id: 'card', kind: 'card', guards: [], world: { assessments: [{ id: 1, subject_id: 1, status: 'submitted' }],
    scores: [{ assessment_id: 1, assignment_id: 11, answer: 'yes', remark: 'Led it' }, { assessment_id: 1, assignment_id: 12, answer: 'no' }] } });
  it("the person's card never names the level (no level number, no current / next marker)", () => {
    const w = worldOf(base());
    const ctx = m.tcContext(w, hooksOf(w), { id: 1 })!;
    const items = m.personCardItems(ctx).flatMap((g) => g.items);
    expect(items.length).toBe(5);
    const blob = JSON.stringify(items);
    for (const banned of ['level', 'Level', 'isFuture', 'future', 'next', 'Next', 'current', 'Current', 'L3', 'L4']) expect(blob).not.toContain(banned);
    // two levels of one competency share a title on the person's card
    expect(items.filter((i) => i.title === 'Cost Analysis').length).toBe(2);
  });
  it("the manager's card reads Current level / Next level, with the level number (app.py 81240-81243)", () => {
    const c = base(); (c.world as Obj).actor = 2;
    const w = worldOf(c);
    const { items } = m.managerCardItems(w, hooksOf(w), { id: 2 }, 5, 1);
    const ca = items.filter((i) => i.title === 'Cost Analysis');
    expect(ca.map((i) => [i.level, i.levelLabel, i.levelN])).toEqual([['current', 'Current level', 3], ['next', 'Next level', 4]]);
  });
  it("a draft is private: the manager sees no answer until they submit (app.py 81232)", () => {
    const c = base(); (c.world as Obj).assessments = [{ id: 1, subject_id: 1, status: 'pending' }];
    const w = worldOf(c);
    const { items, canApprove } = m.managerCardItems(w, hooksOf(w), { id: 2 }, 5, 1);
    expect(items.every((i) => i.reportAnswer === null && i.reportRemark === '' && !i.actionable)).toBe(true);
    expect(canApprove).toBe(false);
  });
  it('on behalf: what they saved shows as a starting point, their remark does not (app.py 81233-81234)', () => {
    const c = base(); Object.assign(c.world as Obj, { assessments: [{ id: 1, subject_id: 1, status: 'pending' }], selfClosed: [1] });
    const w = worldOf(c);
    const { items } = m.managerCardItems(w, hooksOf(w), { id: 2 }, 5, 1);
    expect(items[0].reportAnswer).toBe('yes');
    expect(items[0].reportRemark).toBe('');
    expect(items[0].actionable).toBe(true);
  });
  it('can approve once every competency has a standing answer (app.py 81267)', () => {
    const c = base(); (c.world as Obj).scores = [11, 12, 13, 14, 15].map((id) => ({ assessment_id: 1, assignment_id: id, answer: id === 15 ? null : 'yes', manager_answer: id === 15 ? 'no' : null }));
    const w = worldOf(c);
    expect(m.managerCardItems(w, hooksOf(w), { id: 2 }, 5, 1).canApprove).toBe(true);
    w.scores.pop();
    expect(m.managerCardItems(w, hooksOf(w), { id: 2 }, 5, 1).canApprove).toBe(false);
  });
  it('a reviewed assessment cannot be approved again, even with every moderated answer set (app.py 81267-81268)', () => {
    const c = base(); Object.assign(c.world as Obj, { assessments: [{ id: 1, subject_id: 1, status: 'reviewed' }],
      scores: [11, 12, 13, 14, 15].map((id) => ({ assessment_id: 1, assignment_id: id, answer: 'yes', manager_answer: 'yes' })) });
    const w = worldOf(c);
    expect(m.managerCardItems(w, hooksOf(w), { id: 2 }, 5, 1).canApprove).toBe(false);
  });
  it('within a category the current level comes before the next level, whatever the seq (app.py 23305)', () => {
    const w = worldOf(base());
    const a11 = w.assignments.find((a) => Number(a.id) === 11)!, a12 = w.assignments.find((a) => Number(a.id) === 12)!;
    (a11 as { seq: unknown }).seq = 9; (a12 as { seq: unknown }).seq = 0;
    const ids = m.tcAssignmentsFor(w, 5, 1).map((r) => Number(r.assignment.id));
    expect(ids.indexOf(11)).toBeLessThan(ids.indexOf(12));
  });
});

describe('Mid-Year slice 5: who takes part and who acts', () => {
  it('a BG CEO does no competency self-assessment (core-participation, Chris 2026-11-01)', () => {
    expect(bgCeoRoleModules(['pm', 'tm_rated', 'competency', 'idp'])).toEqual(['pm', 'tm_rated']);
  });
  it('their manager cannot moderate, lock or remark on someone out of the competency part', () => {
    for (const kind of ['override', 'approve', 'mgrRemark']) {
      const c: Case = { id: 'x', kind, guards: [], world: { actor: 2, out: [1], assessments: [{ id: 1, subject_id: 1, status: 'submitted' }] }, subject: 1, aid: 11, answer: 'no', text: 'x' };
      expect((run(c) as { err: m.TcErr }).err).toMatchObject({ reason: 'forbidden', code: 403 });
    }
  });
  it('the person answers and submits their own; the line manager reviews their reports; no admin role writes it', () => {
    expect(midyearScopesFor(['employee'], 'performance.competency.edit')).toEqual(['self']);
    expect(midyearScopesFor(['employee'], 'performance.competency.submit')).toEqual(['self']);
    expect(midyearScopesFor(['line_manager'], 'performance.team_competency.act')).toEqual(['reports']);
    for (const r of ['bu_admin', 'bg_admin', 'super_admin', 'hod', 'bu_ceo', 'bg_ceo', 'calibrator', 'group_chief'] as const) {
      for (const ab of ['performance.competency.edit', 'performance.competency.submit', 'performance.team_competency.act'] as const) expect(midyearCan([r], ab), `${r} ${ab}`).toBe(false);
    }
    const rows = Object.values(MIDYEAR_PERMISSIONS).flat().filter(([a]) => a.startsWith('performance.competency.') || a.startsWith('performance.team_competency.'));
    expect(rows.length).toBe(5);
  });
});

describe('Mid-Year slice 5: strip and int() as Python 3.11 does them (merge review F3)', () => {
  const base = doc.cases.find((c) => c.id === 'set-ok')!;
  const set = (args: Obj) => (run({ ...base, args }) as { out: Obj }).out;
  it('a 400-digit assignment_id is an int that matches no competency, not a missing id', () => {
    expect(m.pyInt('1'.repeat(400))).toBe(Infinity); // int() succeeds in Python
    expect(set({ assignment_id: '1'.repeat(400), answer: 'yes' })).toEqual({ ok: false, error: 'that competency is not on your list' });
    expect(set({ assignment_id: 'x', answer: 'yes' })).toEqual({ ok: false, error: 'need an assignment_id' });
  });
  it('the answer is stripped with str.strip: a trailing \\x1c is whitespace there', () => {
    expect(set({ assignment_id: 11, answer: 'yes\x1c' })).toMatchObject({ ok: true, answer: 'Demonstrate' });
    expect(set({ assignment_id: 11, answer: '\x1c Developing \x1f' })).toMatchObject({ ok: true, answer: 'Developing' });
    expect(set({ assignment_id: 11, answer: 'yes​' })).toMatchObject({ ok: false }); // U+200B is not whitespace in Python
  });
});
