import { describe, expect, it } from 'vitest';
import * as m from '../packs/performance/onehr/midyear-panel-model';
import { MIDYEAR_PERMISSIONS, midyearCan, midyearScopesFor } from '../packs/performance/onehr/midyear-permissions';
import casesDoc from '../scripts/onehr-parity/cases-midyear-4.json';
import fixture from '../scripts/onehr-parity/fixtures/midyear-4-cc994df2.json';

// Mid-Year slice 4: 360 panels. The parity block's expected values come from scripts/onehr-parity/slice_midyear_4.py
// running OneHR's own code at cc994df2 on these synthetic rows; never hand-edited. The route-order block below is
// hand-cased (admin_panel is a Flask route), each case citing its app.py lines.
type Obj = Record<string, unknown>;
type Case = Obj & { id: string; kind: string; guards: string[]; world?: Obj };
const doc = casesDoc as unknown as { defaults: { world: Obj; user: Obj; assignment: Obj }; cases: Case[] };
const expected = new Map((fixture as { results: { id: string; expected: unknown }[] }).results.map((r) => [r.id, r.expected]));

type World = m.PanelWorld & { remarks: m.FeedbackRemark[]; rated: Record<string, boolean>; gradeh: number[][]; configCycle: number | null; actor: number };
/** The same merge as slice_midyear_4.world_of / build_db: users get "Person N" / "P000N". */
function worldOf(c: Case): World {
  const w = { ...doc.defaults.world, ...(c.world ?? {}) } as Obj;
  const users = ((w.users ?? []) as Obj[]).map((p) => ({ ...doc.defaults.user, ...p }));
  const asg = ((w.assignments ?? []) as Obj[]).map((a) => ({ ...doc.defaults.assignment, ...a }));
  return {
    settings: w.settings as m.PanelSettings,
    cycles: (w.cycles as Obj[]).map((x) => ({ id: x.id as number, panelSize: (x.panel_size ?? null) as number | null, assessorCap: (x.assessor_cap ?? null) as number | null })),
    users: users.map((u) => ({ id: u.id as number, fullName: `Person ${String(u.id)}`, employeeId: `P${String(u.id).padStart(4, '0')}`, managerId: (u.manager_id ?? null) as number | null })),
    assignments: asg.map((a) => ({ id: a.id as number, cycleId: a.cycle_id as number, subjectId: a.subject_id as number, assessorId: a.assessor_id as number, relationship: a.relationship as string,
      archived: !!a.archived, archiveReason: (a.archive_reason ?? null) as string | null, archivedBy: null, status: a.status as string, submittedAt: (a.submitted_at ?? null) as string | null,
      // The pinned oracle numbered raters by this value, so it stands in for the stored random rank.
      raterRank: String(a.submitted_at ?? '') })),
    remarks: ((w.remarks ?? []) as Obj[]).map((r) => ({ assignmentId: r.assignment_id as number, remark: r.remark as string })),
    writes: [], rated: w.rated as Record<string, boolean>, gradeh: w.gradeh as number[][], configCycle: w.configCycle as number | null, actor: w.actor as number,
  };
}
const keyed = (mp: Map<m.Id, unknown>) => Object.fromEntries([...mp].sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, v]) => [String(k), v]));
const rowsAfter = (w: World) => [...w.assignments].sort((a, b) => Number(a.id) - Number(b.id)).map((a) => [a.id, a.subjectId, a.assessorId, a.relationship, a.archived ? 1 : 0, a.archiveReason]);
const gradehOf = (w: World) => (s: m.Id, a: m.Id) => (w.gradeh.some(([x, y]) => x === s && y === a) ? 'Grade H takes no part in the 360.' : null);

function run(c: Case): unknown {
  const w = worldOf(c);
  const s = (k: string) => c[k] as never;
  const cycleRow = (id: unknown) => w.cycles.find((x) => x.id === id) ?? null;
  const configCyc = w.configCycle === null ? null : cycleRow(w.configCycle);
  switch (c.kind) {
    case 'config': {
      const cyc = c.cycle === null || c.cycle === undefined ? configCyc : cycleRow(c.cycle);
      const panelTarget = m.effectivePanelSize(w.settings, configCyc), cap = m.effectiveAssessorCap(w.settings, cyc);
      return { defaultPanel: m.defaultPanelSize(w.settings), panel: m.effectivePanelSize(w.settings, cyc), defaultCap: m.defaultAssessorCap(w.settings), cap,
        capWords: m.capWords(cap), panelTarget, targets: ((c.grades ?? []) as (string | number | null)[]).map((g) => m.targetPanelSize(g, panelTarget)) };
    }
    case 'parseCap': return m.parseCapForm(s('form'));
    case 'load': return keyed(m.assessorLoad(w.assignments, s('cycle'), s('ids')));
    case 'refusal': return m.raterCapRefusal(w, s('cycle'), s('assessor'), (c.load ?? undefined) as number | undefined);
    case 'sync': {
      const cyc = c.cycle === null ? null : cycleRow(c.cycle)?.id ?? null;
      const out = m.rated360Sync(w, w.actor, cyc, s('subject'), s('reason'), (id) => !!w.rated[String(id)]);
      return { out, rows: rowsAfter(w) };
    }
    case 'lmChange': {
      const r = m.applyLineManagerChange(w, s('subject'), s('assessor'), s('cycle'), { disposition: (c.disposition ?? 'reassign') as string, actorId: w.actor, panel: (c.panel ?? true) as boolean, gradehNo360: gradehOf(w) });
      const d = r.displaced;
      return { result: { displaced: d && { id: d.id, status: d.status, assessor_id: d.assessorId, employee_id: d.employeeId, full_name: d.fullName },
        displaced_action: r.displacedAction, assignment_action: r.assignmentAction, kpi_moved: 0, follow: [] },
      rows: rowsAfter(w), manager: w.users.find((u) => u.id === c.subject)!.managerId };
    }
    case 'order': return keyed(m.raterOrder(w.assignments, s('subjects'), s('cycle')));
    case 'resultsRemarks': return keyed(m.resultsRaterRemarks(w.assignments, w.remarks, s('subjects'), s('cycle')));
    case 'rfRemarks': return m.rf360Remarks(w, w.remarks, s('subject'), s('cycle'), s('named'), (raw) => `day ${String(raw)}`);
  }
  throw Error(`unknown kind ${c.kind}`);
}

describe('Mid-Year slice 4: parity with OneHR (cc994df2)', () => {
  it('has a fixture result for every case', () => {
    expect(doc.cases.length).toBeGreaterThan(50);
    for (const c of doc.cases) expect(expected.has(c.id), c.id).toBe(true);
  });
  for (const c of doc.cases) it(`${c.kind}: ${c.id}`, () => { expect(run(c)).toEqual(expected.get(c.id)); });
});

// ---- hand-cased: the admin_panel route's own order (a Flask route; its lines are cited per case) -----------------------
function world(rows: [number, number, number, Partial<m.PanelAssignment>?][], cap: number | null = 2): m.PanelWorld {
  return {
    settings: { assessor_cap: cap === null ? 'none' : String(cap) }, cycles: [{ id: 1, panelSize: null, assessorCap: null }],
    users: [1, 2, 3, 10, 11, 12, 13, 20].map((id) => ({ id, fullName: `Person ${id}`, employeeId: `P${id}`, managerId: null })),
    assignments: rows.map(([id, s, a, more]) => ({ id, cycleId: 1, subjectId: s, assessorId: a, relationship: 'peer', archived: false, archiveReason: null, archivedBy: null, status: 'pending', submittedAt: null, raterRank: '', ...more })),
    writes: [],
  };
}
const noGh = () => null;
const add = (w: m.PanelWorld, assessorId: number, relationship = 'peer', panelTarget: number | null = 3, extra: Partial<Parameters<typeof m.panelAddOne>[1]> = {}) =>
  m.panelAddOne(w, { subjectId: 1, assessorId, cycleId: 1, relationship, panelTarget, actorId: 99, gradehNo360: noGh, ...extra });

describe('Mid-Year slice 4: add one (admin_panel "add", app.py 123545-123625)', () => {
  it('refuses the person as their own assessor (123549)', () => {
    expect(add(world([]), 1)).toEqual({ kind: 'refused', msg: "A person can't be their own assessor." });
  });
  it('an earlier refusal (scope, left, Grade H, lowest grade) stands before the cap', () => {
    expect(add(world([[5, 2, 10], [6, 3, 10]]), 10, 'peer', 3, { refusedBefore: 'outside' })).toEqual({ kind: 'refused', msg: 'outside' });
  });
  it('the cap refuses one more for every admin (123563)', () => {
    const w = world([[5, 2, 10], [6, 3, 10]]);
    expect(add(w, 10)).toMatchObject({ kind: 'refused', msg: expect.stringContaining('Person 10 already rates 2 people') });
    expect(w.writes).toEqual([]);
  });
  it('the cap is lifted by No maximum', () => {
    expect(add(world([[5, 2, 10], [6, 3, 10]], null), 10)).toEqual({ kind: 'inserted', id: 7 });
  });
  it('a pair already active skips the cap, then is already on the panel (123561, 123600)', () => {
    expect(add(world([[5, 1, 10], [6, 3, 10]]), 10)).toEqual({ kind: 'refused', msg: 'Person 10 is already on this panel.' });
  });
  it('a line manager already on the panel at the cap is made line manager, not capped (123565)', () => {
    const w = world([[5, 1, 10], [6, 3, 10]]);
    expect(add(w, 10, 'line_manager')).toMatchObject({ kind: 'line_manager', change: { assignmentAction: 'updated' } });
    expect(w.assignments.find((a) => a.id === 5)!.relationship).toBe('line_manager');
  });
  it('a line manager bypasses the panel size (123566)', () => {
    const w = world([[5, 1, 11], [6, 1, 12], [7, 1, 13]]);
    expect(add(w, 10, 'line_manager', 3)).toMatchObject({ kind: 'line_manager', change: { assignmentAction: 'created' } });
  });
  it('the panel size refuses a fourth peer; No maximum takes it (123602)', () => {
    const rows: [number, number, number][] = [[5, 1, 11], [6, 1, 12], [7, 1, 13]];
    expect(add(world(rows), 10, 'peer', 3)).toEqual({ kind: 'refused', msg: 'This panel already has the maximum of 3 assessors — remove one before adding another.' });
    expect(add(world(rows), 10, 'peer', null)).toEqual({ kind: 'inserted', id: 8 });
  });
  it('an archived pair comes back with the chosen relationship (123606)', () => {
    const w = world([[5, 1, 10, { archived: true, archiveReason: 'x', relationship: 'peer' }]]);
    expect(add(w, 10, 'direct_report')).toEqual({ kind: 'restored', id: 5 });
    expect(w.assignments[0]).toMatchObject({ archived: false, archiveReason: null, relationship: 'direct_report' });
  });
  it('an archived pair still counts against the cap (not active)', () => {
    expect(add(world([[5, 1, 10, { archived: true }], [6, 2, 10], [7, 3, 10]]), 10)).toMatchObject({ kind: 'refused' });
  });
});

describe('Mid-Year slice 4: add ticked (admin_panel "add_suggested", app.py 123632-123695)', () => {
  const tick = (w: m.PanelWorld, picks: [number, string][], panelTarget: number | null = 3, eligible: (id: m.Id) => boolean = () => true) =>
    m.panelAddTicked(w, { subjectId: 1, cycleId: 1, panelTarget, actorId: 99, picks: picks.map(([assessorId, relationship]) => ({ assessorId, relationship })), eligible, gradehNo360: noGh });
  it('a ticked person at the cap is counted, never added (123665)', () => {
    const w = world([[5, 2, 10], [6, 3, 10]]);
    expect(tick(w, [[10, 'peer'], [11, 'peer']])).toEqual({ added: 1, capped: false, atCap: [10] });
  });
  it('stops at the free slots and says capped (123645)', () => {
    expect(tick(world([[5, 1, 13]]), [[10, 'peer'], [11, 'peer'], [12, 'peer']], 3)).toEqual({ added: 2, capped: true, atCap: [] });
  });
  it('a full panel has no slots: capped (123688)', () => {
    expect(tick(world([[5, 1, 11], [6, 1, 12], [7, 1, 13]]), [], 3)).toEqual({ added: 0, capped: true, atCap: [] });
  });
  it('No maximum: no slot limit', () => {
    expect(tick(world([[5, 1, 11], [6, 1, 12], [7, 1, 13]]), [[10, 'peer'], [20, 'peer']], null)).toEqual({ added: 2, capped: false, atCap: [] });
  });
  it('skips a bad relationship, the subject, an ineligible person and a pair already there (IntegrityError)', () => {
    const w = world([[5, 1, 11, { archived: true }]]);
    expect(tick(w, [[10, 'boss'], [1, 'peer'], [12, 'peer'], [11, 'peer']], 5, (id) => id !== 12)).toEqual({ added: 0, capped: false, atCap: [] });
  });
  it('a ticked line manager is applied and counts (123668)', () => {
    const w = world([]);
    expect(tick(w, [[10, 'line_manager']])).toEqual({ added: 1, capped: false, atCap: [] });
    expect(w.users.find((u) => u.id === 1)!.managerId).toBe(10);
  });
});

describe('Mid-Year slice 4: restore (admin_panel "restore", app.py 123742-123765)', () => {
  const restore = (w: m.PanelWorld, panelTarget: number | null = 3, gh: (s: m.Id, a: m.Id) => string | null = noGh) =>
    m.panelRestore(w, { subjectId: 1, cycleId: 1, assignmentId: 5, panelTarget, gradehNo360: gh });
  it('Grade H first, then the panel size, then the cap', () => {
    const full = world([[5, 1, 10, { archived: true }], [6, 1, 11], [7, 1, 12], [8, 1, 13], [9, 2, 10], [4, 3, 10]]);
    expect(restore(full, 3, () => 'GH')).toEqual({ kind: 'refused', msg: 'GH' });
    expect(restore(full, 3)).toEqual({ kind: 'refused', msg: "Can't restore — this panel already has the maximum of 3 assessors. Remove one first." });
    expect(restore(full, null)).toMatchObject({ kind: 'refused', msg: expect.stringContaining('already rates 2 people') });
  });
  it('restores within both limits', () => {
    const w = world([[5, 1, 10, { archived: true, archiveReason: 'x' }]]);
    expect(restore(w)).toEqual({ kind: 'restored', id: 5 });
    expect(w.assignments[0]).toMatchObject({ archived: false, archiveReason: null });
  });
});

describe('Mid-Year slice 4: rater privacy surfaces (hand-cased)', () => {
  it('the panel table keeps who and whether, never when, score or answers (119166-119169)', () => {
    expect(m.maskedPanelRow({ assessor_name: 'Person 10', assessor_eid: 'P10', relationship: 'peer', status: 'submitted', submitted_at: '2026-06-01', score: 3.2, reset_at: '2026-06-02', answers: 'link' }))
      .toEqual({ assessor_name: 'Person 10', assessor_eid: 'P10', relationship: 'peer', status: 'submitted', reset_at: true });
    expect(m.maskedPanelRow({ assessor_name: 'Person 11', status: 'pending', reset_at: null })).toEqual({ assessor_name: 'Person 11', status: 'pending', reset_at: null });
  });
  it('per-principle comments are "Rater N" by the one numbering, then text; an unranked or blank one is dropped (23660-23668)', () => {
    const out = m.numberedComments([7, 3], [
      { criterionId: 'c1', assignmentId: 3, comment: 'b' }, { criterionId: 'c1', assignmentId: 7, comment: 'z' }, { criterionId: 'c1', assignmentId: 3, comment: 'a' },
      { criterionId: 'c2', assignmentId: 9, comment: 'reopened' }, { criterionId: 'c2', assignmentId: 7, comment: '   ' }, { criterionId: 'c2', assignmentId: 7, comment: null },
    ]);
    expect([...out]).toEqual([['c1', [{ rater: 'Rater 1', rank: 1, comment: 'z' }, { rater: 'Rater 2', rank: 2, comment: 'a' }, { rater: 'Rater 2', rank: 2, comment: 'b' }]]]);
  });
  it('the masked Responses file orders by subject, then rater number, and drops an unnumbered rating (159610-159619)', () => {
    const order = new Map<m.Id, m.Id[]>([[1, [12, 11]], [2, [21, 22]]]);
    const rows = [{ subjectId: 2, assignmentId: 22, q: 'a' }, { subjectId: 2, assignmentId: 21, q: 'a' }, { subjectId: 1, assignmentId: 11, q: 'a' }, { subjectId: 1, assignmentId: 12, q: 'a' }, { subjectId: 1, assignmentId: 11, q: 'b' }, { subjectId: 1, assignmentId: 99, q: 'a' }];
    expect(m.numberResponses(rows, order).map((r) => [r.subjectId, r.rater, r.q])).toEqual([[2, 'Rater 1', 'a'], [2, 'Rater 2', 'a'], [1, 'Rater 1', 'a'], [1, 'Rater 2', 'a'], [1, 'Rater 2', 'b']]);
  });
  it('names are the super admin\'s alone', () => {
    expect(m.ratersNamedFor({ isSuper: true })).toBe(true);
    expect(m.ratersNamedFor({ isSuper: false })).toBe(false);
  });
  it('the numbered block never carries a name, relationship or date', () => {
    const w = world([[5, 1, 10, { status: 'submitted', submittedAt: '2026-06-01', relationship: 'line_manager' }]]);
    const block = m.rf360Remarks(w, [{ assignmentId: 5, remark: 'kind words' }], 1, 1, false, (d) => `day ${String(d)}`)!;
    expect(JSON.stringify(block)).not.toMatch(/Person|Line manager|2026/);
    expect(block.rows).toEqual([{ who: 'Rater 1', sub: '', text: 'kind words', none: '' }]);
  });
});

describe('Mid-Year slice 4: who has what (midyear-permissions.ts)', () => {
  it('only the super admin edits a panel, reads rater names and sets the 360 rules', () => {
    for (const a of ['performance.panel.edit', 'performance.panel.rater_names', 'performance.panel.rules'] as const) {
      for (const role of Object.keys(MIDYEAR_PERMISSIONS) as (keyof typeof MIDYEAR_PERMISSIONS)[]) expect(midyearCan([role], a), `${role} ${a}`).toBe(role === 'super_admin');
    }
  });
  it('BU and BG admins read the panel in their scope, view only', () => {
    expect(midyearScopesFor(['bu_admin'], 'performance.panel.view')).toEqual(['unit']);
    expect(midyearScopesFor(['bg_admin'], 'performance.panel.view')).toEqual(['business_group']);
    expect(midyearScopesFor(['super_admin'], 'performance.panel.view')).toEqual(['tenant']);
    for (const r of ['employee', 'line_manager', 'hod', 'bu_ceo', 'calibrator', 'bg_ceo', 'group_chief'] as const) expect(midyearCan([r], 'performance.panel.view')).toBe(false);
  });
  it('the rater cap default is OneHR\'s engine cap (build_assignments.ASSESSOR_CAP), not the bulk build\'s peerCap', () => {
    expect(m.ASSESSOR_CAP).toBe(4);
    expect(m.PANEL_TARGET).toBe(5);
  });
});
