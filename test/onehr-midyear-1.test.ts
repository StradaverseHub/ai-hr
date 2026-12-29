import { describe, expect, it } from 'vitest';
import * as m from '../packs/performance/onehr/midyear-checkin-model';
import {
  MIDYEAR_ABILITIES, MIDYEAR_PERMISSIONS, midyearCan, midyearScopesFor, type MidYearAbility,
} from '../packs/performance/onehr/midyear-permissions';
import casesDoc from '../scripts/onehr-parity/cases-midyear-1.json';
import fixture from '../scripts/onehr-parity/fixtures/midyear-1-cc994df2.json';

// Mid-Year slice 1, the KPI check-in. Expected values come from scripts/onehr-parity/slice_midyear_1.py running
// OneHR's own window_closed / cycle_row_is_mid_year / _agent_figure / _rating_line_error / _review_record_one /
// _review_do_confirm at cc994df2 on these synthetic rows; never hand-edited.
type Obj = Record<string, unknown>;
type Case = Obj & { id: string; kind: string; guards: string[]; world?: Obj };
const doc = casesDoc as unknown as { defaults: { world: Obj; window: Obj; line: Obj }; cases: Case[] };
const cases = doc.cases;
const expected = new Map((fixture as { results: { id: string; expected: unknown }[] }).results.map((r) => [r.id, r.expected]));

/** The same merge as slice_midyear_1.world_of: defaults.world, then the case's world, the window, each line. */
function worldOf(c: Case): m.CheckInWorld {
  const cw = (c.world ?? {}) as Obj;
  const w = { ...doc.defaults.world, ...cw } as Obj;
  w.window = { ...doc.defaults.window, ...((cw.window ?? {}) as Obj) };
  w.lines = ((w.lines ?? []) as Obj[]).map((ln) => ({ ...doc.defaults.line, ...ln }));
  return w as unknown as m.CheckInWorld;
}
const VAL: Record<string, number> = { nan: NaN, inf: Infinity, '-inf': -Infinity };

type Model = typeof m;
function run(c: Case, mod: Model = m): unknown {
  const w = worldOf(c);
  switch (c.kind) {
    case 'half': return { midYear: mod.isMidYear(c.cycle as m.CycleRow), earlyYear: mod.isEarlyYear(c.cycle as m.CycleRow) };
    case 'figure': return mod.checkInFigure(c.raw, (c.unit as string | null) ?? null, (c.arg as string) ?? 'actual_value', Boolean(c.pctOk));
    case 'rating': return mod.ratingLineError(c.line as Parameters<Model['ratingLineError']>[0], c.val as number | null);
    case 'window': return mod.windowClosed(w.window);
    case 'record': {
      const v = typeof c.val === 'string' ? VAL[c.val] : Number(c.val);
      return mod.recordGate(w, c.kpiId as number, v);
    }
    case 'confirm': return mod.confirmGate(w);
    default: throw new Error(`unknown kind ${c.kind}`);
  }
}

describe('Mid-Year slice 1: parity with OneHR (cc994df2)', () => {
  it('has every case in the fixture and no more', () => {
    expect(cases.length).toBeGreaterThan(100);
    expect([...expected.keys()].sort()).toEqual(cases.map((c) => c.id).sort());
  });
  for (const c of cases) {
    it(`${c.kind} ${c.id}`, () => {
      const got = run(c);
      const want = expected.get(c.id);
      expect(Array.isArray(got) ? got : JSON.parse(JSON.stringify(got))).toEqual(want);
    });
  }
});

describe('Mid-Year slice 1: guards flip their answer', () => {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const W = (id: string, patch: Partial<m.CheckInWindow>) => {
    const w = worldOf(byId.get(id)!);
    return { ...w, window: { ...w.window, ...patch } };
  };
  it('window: a closed window refuses, each pass lets it through, quick start only before it opens', () => {
    const closed = W('w_closed', {});
    expect(m.windowClosed(closed.window)).toMatch(/closed on/);
    for (const p of ['reopenPass', 'latePass', 'addedPass'] as const) expect(m.windowClosed({ ...closed.window, [p]: true })).toBeNull();
    expect(m.windowClosed({ ...closed.window, quickStartPass: true })).toMatch(/closed on/);
    const early = W('w_not_open', {});
    expect(m.windowClosed({ ...early.window, quickStartPass: true })).toBeNull();
    expect(m.windowClosed({ ...early.window, reopenPass: true })).toMatch(/opens on/);
  });
  it('record: each refusal clears when its cause is removed', () => {
    const w = worldOf(byId.get('rec_ok')!);
    expect(m.recordGate(w, 1, 12).ok).toBe(true);
    expect(m.recordGate(w, 1, NaN).error).toBe('not a finite number');
    expect(m.recordGate(w, 9, 12).error).toBe('that KPI is not yours this period');
    expect(m.recordGate({ ...w, buLevelNames: ['sales'] }, 1, 12).ok).toBe(false);
    expect(m.recordGate({ ...w, sessionLockedAt: '2026-06-10 10:00:00' }, 1, 12).error).toBe(m.PM_LOCKED_SAYS);
    expect(m.recordGate({ ...w, window: { ...w.window, now: '2026-08-01 09:00' } }, 1, 12).ok).toBe(false);
  });
  it('confirm: the file gate needs evidence on and unified; the remark gate needs unified', () => {
    const w = worldOf(byId.get('conf_file_missing')!);
    expect(m.confirmGate(w).ok).toBe(false);
    expect(m.confirmGate({ ...w, evidenceOn: false }).ok).toBe(true);
    expect(m.confirmGate({ ...w, unified: false }).ok).toBe(true);
    const r = worldOf(byId.get('conf_remark_missing')!);
    expect(m.confirmGate(r).ok).toBe(false);
    expect(m.confirmGate({ ...r, overallRemark: 'Done' }).ok).toBe(true);
  });
  it('confirm never returns a Total KPI score', () => {
    const out = m.confirmGate(worldOf(byId.get('conf_ok')!));
    expect(Object.keys(out).sort()).toEqual(['error', 'lockedAfter', 'ok', 'promoted']);
  });
});

describe('Mid-Year slice 1: permissions', () => {
  const all = Object.keys(MIDYEAR_ABILITIES) as MidYearAbility[];
  it('only the person keys, saves and submits, and only their own', () => {
    for (const a of all.filter((x) => MIDYEAR_ABILITIES[x].write && x.startsWith('performance.checkin.'))) {
      for (const [role, rows] of Object.entries(MIDYEAR_PERMISSIONS)) {
        const scopes = rows.filter(([ab]) => ab === a).map(([, s]) => s);
        expect(scopes, `${role} ${a}`).toEqual(role === 'employee' ? ['self'] : []);
      }
    }
  });
  it('line manager reads reports; admins read in scope; leaders above the LM get nothing here', () => {
    expect(midyearScopesFor(['line_manager'], 'performance.team_checkin.view')).toEqual(['reports']);
    expect(midyearScopesFor(['bu_admin', 'bg_admin'], 'performance.admin_checkin.view')).toEqual(['business_group', 'unit']);
    expect(midyearCan(['super_admin'], 'performance.checkin.edit')).toBe(false);
    for (const r of ['hod', 'bu_ceo', 'calibrator', 'bg_ceo', 'group_chief'] as const) {
      // the check-in only: the HOD's Department Review (slice 3) is its own ability
      expect(all.filter((a) => a.includes('checkin')).some((a) => midyearCan([r], a))).toBe(false);
    }
  });
});
