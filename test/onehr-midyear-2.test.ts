import { describe, expect, it } from 'vitest';
import * as m from '../packs/performance/onehr/midyear-moderation-model';
import { MIDYEAR_ABILITIES, MIDYEAR_PERMISSIONS, midyearScopesFor, type MidYearAbility } from '../packs/performance/onehr/midyear-permissions';
import casesDoc from '../scripts/onehr-parity/cases-midyear-2.json';
import fixture from '../scripts/onehr-parity/fixtures/midyear-2-cc994df2.json';

// Mid-Year slice 2: the line manager's assessment, on behalf, the moderation chain and the Executive Chairman's rule.
// Expected values come from scripts/onehr-parity/slice_midyear_2.py running OneHR's own code at cc994df2 on these
// synthetic rows; never hand-edited.
type Obj = Record<string, unknown>;
type Case = Obj & { id: string; kind: string; guards: string[]; world?: Obj };
const doc = casesDoc as unknown as { defaults: { world: Obj; line: Obj }; cases: Case[] };
const cases = doc.cases;
const expected = new Map((fixture as { results: { id: string; expected: unknown }[] }).results.map((r) => [r.id, r.expected]));

/** The same merge as slice_midyear_2.world_of; the stored-text screen refuses exactly the case's `screened` texts. */
function worldOf(c: Case): m.ModWorld {
  const cw = (c.world ?? {}) as Obj;
  const w = { ...doc.defaults.world, ...cw } as Obj;
  w.chair = { ...(doc.defaults.world.chair as Obj), ...((cw.chair ?? {}) as Obj) };
  w.lines = ((w.lines ?? []) as Obj[]).map((ln) => {
    const l = { ...doc.defaults.line, ...ln } as Obj;
    l.approvals = ((l.approvals ?? []) as Obj[]).map((a) => ({
      original_value: null, adjusted_value: null, justification: null, on_behalf: 0, ...a,
    }));
    if (l.result) l.result = { actual_value: null, draft: 0, admin_filled: 0, removed_at: null, ...(l.result as Obj) };
    return l;
  });
  w.drafts = ((w.drafts ?? []) as Obj[]).map((d) => ({ adjusted_value: null, justification: null, ...d }));
  const screened = (w.screened ?? []) as string[];
  w.storedTextRefusal = (t: string) => screened.includes(t);
  return w as unknown as m.ModWorld;
}

const err = (e: m.ModErr | null) => (e === null ? null : { reason: e.reason, code: e.code, msg: e.msg ?? null });
const approvals = (w: m.ModWorld) => [...w.lines].sort((a, b) => a.id - b.id).flatMap((t) => t.approvals.map((a, i) => [
  t.id, i + 1, a.action, a.original_value, a.adjusted_value, a.justification, a.acted_by, a.on_behalf ?? 0]));
const drafts = (w: m.ModWorld) => [...w.drafts].sort((a, b) => a.kpi_target_id - b.kpi_target_id || a.approver_id - b.approver_id)
  .map((d) => [d.kpi_target_id, d.approver_id, d.adjusted_value, d.justification]);
const remarks = (w: m.ModWorld) => [...w.remarks].sort((a, b) => a.subject_id - b.subject_id || a.submitted_by - b.submitted_by)
  .map((r) => [r.subject_id, r.submitted_by, r.remark]);

function run(c: Case): unknown {
  if (c.kind === 'calibSelf') return m.calibSelfMsg(c.tier as string);
  if (c.kind === 'partRefusal') return m.reportPartRefusal(c.module as string);
  const w = worldOf(c);
  const sid = w.subject;
  const me = w.actor;
  switch (c.kind) {
    case 'chair': {
      const mgr = w.users.find((u) => u.id === sid)!.manager_id;
      return {
        unmodId: m.chairUnmodId(w), unmoderated: m.chairUnmoderated(w, sid, mgr), subject: m.chairUnmodSubject(w, sid),
        sql: m.chairUnmodSql(w), ids: m.chairUnmodIds(w), delegateBarred: m.chairDelegateBarred(w, mgr, me),
        defaultModerators: m.defaultModerators(w, sid, mgr), modRefusal: m.modRefusal(w, me, sid),
        modAbility: m.modAbility(w, me, sid), behalfAbility: m.behalfAbility(w, me, sid), modOff: m.modOff(w, me, sid),
      };
    }
    case 'chain': {
      const ts = m.attachChains(w, w.lines.filter((t) => t.subject_id === sid).sort((a, b) => a.id - b.id), Boolean(c.includeDrafts));
      const mine = m.teamMine(me, ts);
      return {
        lines: ts.map((t) => ({
          id: t.id, locked: t.locked, onBehalf: t.onBehalf, hasResult: t.visible !== null, effectiveValue: t.effectiveValue,
          next: t.nextApprover ? t.nextApprover.approver_id : null, actionable: m.lineActionableBy(t, me),
          display: t.chainDisplay.map((d) => [d.status, d.value]),
        })),
        mine: mine.map((t) => t.id), approverDone: m.approverDone(me, mine), periodLocked: m.periodLockedFor(w, sid),
      };
    }
    case 'moderate': {
      const o = m.moderateCommit(w, c.kid as number, (c.raw as string | undefined) ?? null,
        (c.justification as string | undefined) ?? null, Boolean(c.requireRemark));
      const out: Obj = { ok: Boolean(o.res?.ok), err: err(o.err), approvals: approvals(o.next), drafts: drafts(o.next) };
      if (o.res) out.result = { locked: o.res.locked, effectiveValue: o.res.effectiveValue, justification: o.res.justification };
      return out;
    }
    case 'remark': {
      const o = m.managerRemarkWrite(w, sid, c.remark as string | null);
      return { ok: Boolean(o.res?.ok), err: err(o.err), remarks: remarks(o.next) };
    }
    case 'behalfState': {
      const [lines, why] = m.behalfState(w, sid);
      return { lineIds: lines.map((t) => t.id), why };
    }
    case 'behalfDraft': {
      const o = m.behalfDraft(w, sid, c.kid as number, (c.raw as string | undefined) ?? null);
      return { ok: o.res !== null, err: err(o.err), drafts: drafts(o.next) };
    }
    case 'behalfCommit': {
      const o = m.behalfCommit(w, sid);
      return { result: o.res, err: err(o.err), approvals: approvals(o.next), drafts: drafts(o.next) };
    }
    default: throw new Error(`unknown kind ${c.kind}`);
  }
}

describe('Mid-Year slice 2: parity with OneHR (cc994df2)', () => {
  it('has every case in the fixture and no more', () => {
    expect(cases.length).toBeGreaterThan(100);
    expect([...expected.keys()].sort()).toEqual(cases.map((c) => c.id).sort());
  });
  for (const c of cases) {
    it(`${c.kind} ${c.id}`, () => {
      expect(JSON.parse(JSON.stringify(run(c)))).toEqual(expected.get(c.id));
    });
  }
});

describe('Mid-Year slice 2: guards flip their answer', () => {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const W = (id: string) => worldOf(byId.get(id)!);
  it('chair rule: off when the flag is off, the tick is on, or nobody is seated', () => {
    const w = W('mod_chair_delegate');
    expect(m.moderateCommit(w, 11, '').err?.msg).toBe(m.PM_CHAIR_UNMOD_WHY);
    for (const chair of [{ on: false }, { moderate: true }, { chair: null }, { raises: true }]) {
      expect(m.moderateCommit({ ...w, chair: { ...w.chair, ...chair } }, 11, '').err?.msg ?? null).not.toBe(m.PM_CHAIR_UNMOD_WHY);
    }
  });
  it('moderation: each refusal clears when its cause goes', () => {
    const w = W('mod_rating_half');
    expect(m.moderateCommit(w, 11, '3.5').err?.reason).toBe('bad_rating');
    expect(m.moderateCommit(w, 11, '3').err).toBeNull();
    expect(m.moderateCommit({ ...w, windowClosed: { pm_approve: 'Closed.' } }, 11, '3').err?.reason).toBe('closed');
    expect(m.moderateCommit({ ...w, takesPart: false }, 11, '3').err?.reason).toBe('not_actionable');
    expect(m.moderateCommit({ ...w, actor: 4 }, 11, '3').err?.reason).toBe('not_actionable');
    expect(m.moderateCommit(w, 99, '3').err?.reason).toBe('not_found');
    expect(m.moderateCommit(w, 11, 'nan').err?.reason).toBe('bad_number');
  });
  it('moderation: the overall-move remark is the line manager\'s, and only on a band move', () => {
    const w: m.ModWorld = { ...W('mod_rating_ok'), overallMove: ['ME', 'AE'] };
    expect(m.moderateCommit(w, 11, '4', null, true).err?.reason).toBe('needs_remark');
    expect(m.moderateCommit(w, 11, '4', null, false).err).toBeNull();
    expect(m.moderateCommit({ ...w, overallMove: ['ME', 'ME'] }, 11, '4', null, true).err).toBeNull();
    expect(m.moderateCommit({ ...w, remarks: [{ subject_id: 3, submitted_by: 2, remark: 'Why.' }] }, 11, '4', null, true).err).toBeNull();
  });
  it('remark: 300 words pass, 301 are refused and nothing is stored', () => {
    const w = W('mod_rating_ok');
    expect(m.managerRemarkWrite(w, 3, Array(300).fill('w').join(' ')).err).toBeNull();
    const o = m.managerRemarkWrite(w, 3, Array(301).fill('w').join(' '));
    expect(o.err?.reason).toBe('too_long');
    expect(o.next.remarks).toEqual(w.remarks);
  });
  it('on behalf: the steps are flagged on_behalf and never a result of the person', () => {
    const ok = cases.find((c) => c.kind === 'behalfCommit' && (expected.get(c.id) as Obj).result !== null)!;
    const o = m.behalfCommit(worldOf(ok), 3);
    expect(o.res?.ok).toBe(true);
    const steps = o.next.lines.flatMap((t) => t.approvals).filter((a) => a.on_behalf === 1);
    expect(steps.length).toBe(o.res!.n);
    expect(o.next.lines.map((t) => t.result)).toEqual(worldOf(ok).lines.map((t) => t.result));
  });
  it('never returns a Total KPI score', () => {
    const o = m.moderateCommit(W('mod_rating_ok'), 11, '4');
    expect(Object.keys(o.res!).sort()).toEqual(['effectiveValue', 'justification', 'locked', 'ok']);
  });
});

describe('Mid-Year slice 2: permissions', () => {
  const all = Object.keys(MIDYEAR_ABILITIES) as MidYearAbility[];
  it('moderation, on behalf and the overall remark are the line manager\'s on reports only', () => {
    for (const a of ['performance.kpi_moderation.act', 'performance.kpi_behalf.act', 'performance.manager_remark.write'] as const) {
      expect(all).toContain(a);
      for (const [role, rows] of Object.entries(MIDYEAR_PERMISSIONS)) {
        expect(rows.filter(([ab]) => ab === a).map(([, s]) => s), `${role} ${a}`).toEqual(role === 'line_manager' ? ['reports'] : []);
      }
    }
    expect(midyearScopesFor(['super_admin'], 'performance.kpi_moderation.act')).toEqual([]);
  });
});
