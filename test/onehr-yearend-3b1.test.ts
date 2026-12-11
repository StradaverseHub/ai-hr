import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as emodel from '../packs/performance/onehr/yearend-tbox-enforce-model';
import * as rmodel from '../packs/performance/onehr/yearend-tbox-round2-model';
import * as move from '../packs/performance/onehr/yearend-talent-move-service';
import * as rsvc from '../packs/performance/onehr/yearend-tbox-round2-service';

// Year-End slice 3b-1: Talent Box Round 2 state and gates (OneHR app.py @ cc994df2), held to OneHR's own Python
// (scripts/onehr-parity/yearend_3b1.py derives the fixture; synthetic rows only). Part A: all 336 cases through a case -> world
// adapter. Part B (a later helper) adds hand-written TS mutants for the 180 guard tags in the block marked MUTANTS below.
interface Call { fn: string; args?: unknown[]; kw?: Record<string, unknown> }
interface Stubs {
  company_short?: Record<string, string>; bg_names?: Record<string, string>; co_names?: Record<string, string>;
  org_map?: Record<string, string[]>; now?: string; resolve?: 'ok' | 'abort'; super_remark?: string | null;
  no_period?: boolean; active_cycle?: number;
}
type Row = Record<string, unknown>;
interface Case { id: string; guards: string[]; world: Record<string, Row[]>; ctx: rmodel.R2Ctx; stubs: Stubs; calls: Call[] }
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-3b1.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-3b1-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected]));
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
const MODEL = 'yearend-tbox-round2-model.ts';
const SERVICE = 'yearend-tbox-round2-service.ts';
const DEFAULT_NOW = '2026-12-10 12:00:00';
const CYCLE_ID = 8;

type M = typeof rmodel;
type S = typeof rsvc;
interface Build { m: M; s: S }
const MODS: Record<string, unknown> = { './yearend-tbox-enforce-model': emodel };
function loadAny(file: string, edits: [string, string][], over: Record<string, unknown> = {}): Record<string, unknown> {
  let src = readFileSync(join(ROOT, file), 'utf8');
  for (const [from, to] of edits) {
    expect(src.split(from).length - 1, `edit must match exactly once: ${from}`).toBe(1);
    src = src.replace(from, () => to);
  }
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  const req = (q: string): unknown => {
    if (q in over) return over[q];
    if (q in MODS) return MODS[q];
    throw new Error(`unexpected import ${q}`);
  };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, req);
  return mod.exports;
}
/** The model and service with one edit in `file`; an edit to the model is handed to the service through its import. */
function build(file: string, edits: [string, string][]): Build {
  if (file === MODEL) {
    const m = loadAny(MODEL, edits) as unknown as M;
    return { m, s: loadAny(SERVICE, [], { './yearend-tbox-round2-model': m }) as unknown as S };
  }
  return { m: rmodel, s: loadAny(SERVICE, edits) as unknown as S };
}
const REAL: Build = { m: rmodel, s: rsvc };

const norm = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
const copy = <T,>(v: T): T => (v === undefined || v === null ? v : JSON.parse(JSON.stringify(v)));

const ROUND_COLS = ['id', 'period_id', 'cycle_id', 'business_group', 'company', 'forecast_pct', 'actual_pct', 'curve_before', 'curve_after',
  'r1_taken_at', 'actual_set_at', 'actual_set_by', 'actual_remark', 'mode', 'opened_at', 'opened_by', 'remark', 'due_at', 'cleared_bg_lock',
  'emailed_at', 'reminded_at', 'locked_at', 'locked_by'];
const USER_COLS = ['id', 'role', 'admin_bg', 'full_name', 'company', 'business_group', 'department', 'bgceo_bg', 'buceo_company', 'left_at'];
/** A SQLite row: every column present, the unset ones NULL. */
const full = (cols: string[], r: Row): Row => Object.fromEntries(cols.map((c) => [c, r[c] ?? null]));

/** Run one case's calls in order against one world, as the Python oracle does; the result is {calls}. */
async function run(c: Case, b: Build): Promise<unknown> {
  const { m, s } = b;
  const st = c.stubs;
  const w = c.world;
  const rounds = (w.tb_rounds ?? []).map((r) => full(ROUND_COLS, r)) as unknown as rmodel.R2Row[];
  const store = new s.MemoryRound2Store({
    calib_unit_joins: (w.calib_unit_joins ?? []) as unknown as rmodel.JoinRow[], tb_rounds: rounds,
    talent_box_bu_locks: (w.talent_box_bu_locks ?? []) as never, leader_releases: (w.leader_releases ?? []) as never,
    result_releases: (w.result_releases ?? []) as never, talent_releases: (w.talent_releases ?? []) as never,
  });
  const env: rsvc.Round2Env = {
    nowMyt: () => st.now ?? DEFAULT_NOW,
    activeCycleId: () => st.active_cycle ?? CYCLE_ID,
    activePeriod: () => (st.no_period ? null : { id: 7 }),
    companyShort: (co) => st.company_short?.[co] ?? null,
    displayBg: (bg) => (bg ? st.bg_names?.[bg] || bg : bg),
    displayCompany: (bg, co) => (co ? st.co_names?.[`${bg}|${co}`] || co : co),
    orgMap: () => st.org_map ?? {},
    resolve: () => (st.resolve === 'abort' ? null : copy(c.ctx)),
    superRemark: () => st.super_remark ?? null,
  };
  const userOf = (id: number): Row | null => { const r = (w.users ?? []).find((x) => x.id === id); return r ? full(USER_COLS, r) : null; };
  const arg = (a: unknown): unknown => {
    if (a !== null && typeof a === 'object' && !Array.isArray(a) && Object.keys(a as object).length === 1) {
      const k = Object.keys(a as object)[0];
      const v = (a as Record<string, unknown>)[k];
      if (k === '$db') return store;
      if (k === '$ctx') return copy(c.ctx);
      if (k === '$user') return userOf(v as number);
      if (k === '$round') return rounds.find((r) => r.id === v) ?? null;
      if (k === '$date') return v;
    }
    return copy(a);
  };
  const out: unknown[] = [];
  for (const call of c.calls) {
    const x = (call.args ?? []).map(arg) as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
    const k: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const [key, v] of Object.entries(call.kw ?? {})) k[key] = arg(v);
    try {
      const res: Record<string, unknown> = { ret: null };
      if (call.fn === '_tb_r2_moves_since_round1') {
        const marks = new Map<number, rmodel.R2Mark>(Object.entries(x[1] as Record<string, rmodel.R2Mark>).map(([id, v]) => [Number(id), v]));
        m.tbR2MovesSinceRound1(x[0], marks);
        res.after = norm(x[0]);
      } else {
        res.ret = norm(await dispatch(call.fn, x, k, store, env, m, s));
      }
      out.push(res);
    } catch (e) {
      out.push({ raised: (e as Error).name });
    }
  }
  return { calls: out };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function dispatch(fn: string, x: any[], k: Record<string, any>, st: rsvc.Round2Store, env: rsvc.Round2Env, m: M, s: S): Promise<unknown> {
  switch (fn) {
    case '_tb_round_row': return s.round2Row(st, env, x[1], x[2], x[3]);
    case '_tb_round_state': return s.round2State(st, env, x[0]);
    case '_tb_round_unit_open': return s.round2UnitOpen(st, env, x[1], x[2], x[3]);
    case '_tb_round_open_units': return s.round2OpenUnits(st, env, x[1], x[2]);
    case '_tb_round_remark_of': return s.round2RemarkOf(st, env, x[1]);
    case '_tb_round_group': return s.round2Group(st, env, x[1], x[2], x[3]);
    case '_tb_round_rows_of': return s.round2RowsOf(st, env, x[1], x[2], x[3]);
    case '_tb_round_label': return s.round2Label(st, env, x[0], x[1]);
    case '_tb_round_ctx': return s.round2Ctx(st, env, x[1], x[2]);
    case '_tb_round_locked': return s.round2Locked(st, env, x[1], x[2]);
    case '_tb_round_released': return s.round2Released(st, env, x[1], x[2]);
    case '_tb_round_release_hold': return s.round2ReleaseHold(st, env, x[1], x[2]);
    case '_tb_round_open_note': return s.round2OpenNote(st, env, x[1], x[2]);
    case '_tb_r1_super_move_refusal': return s.round2R1SuperMoveRefusal(st, env, x[1], x[2], x[3], k.behalf ?? false);
    case '_tb_r1_gp_take': return s.round2R1GpTake(st, env, x[1], x[2], x[3], x[4], k.behalf ?? false);
    case '_tb_round_move_gate': return s.round2MoveGate(st, env, x[1], x[2], x[3], x[4]);
    case '_tb_round_bgceo_lock_refusal': return s.round2BgceoLockRefusal(st, env, x[1], x[2], x[3]);
    case '_tb_round_whole_lock_refusal': return s.round2WholeLockRefusal(st, env, x[1]);
    case '_tb_round_due_on': return s.round2DueOn(env, x[0], x[1]);
    case '_tb_round_actor': return s.round2Actor(st, env, x[1], x[2], x[3], k.applying ?? false);
    case '_tb_r2_when': return m.tbR2When(x[0], k.clock ?? false);
    case '_tb_r2_on': return m.tbR2On(x[0]);
    case '_tb_r2_cell_key': return m.tbR2CellKey(x[0], x[1]);
    default: throw new Error(`unknown fn ${fn}`);
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

describe('Year-End slice 3b-1: Round 2 state and gates, TS vs OneHR (cc994df2)', () => {
  it('the fixture covers every case once', () => {
    expect(CASES).toHaveLength(336);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(336);
    for (const c of CASES) expect(EXPECTED.has(c.id), c.id).toBe(true);
  });
  for (const c of CASES) {
    it(`case ${c.id}`, async () => {
      expect(await run(c, REAL)).toEqual(EXPECTED.get(c.id));
    });
  }

  it('the move service hooks run the Round 2 rules over the same store', async () => {
    const c = CASES.find((x) => x.calls.some((k) => k.fn === '_tb_round_move_gate' && (k.args?.[2] as string) === 'bgceo')) ?? CASES[0];
    const store = new rsvc.MemoryRound2Store({ calib_unit_joins: [], tb_rounds: [], talent_box_bu_locks: [], leader_releases: [], result_releases: [], talent_releases: [] });
    const env = { nowMyt: () => DEFAULT_NOW, activeCycleId: () => CYCLE_ID, activePeriod: () => ({ id: 7 }), companyShort: () => null,
      displayBg: (b: string | null) => b, displayCompany: (_b: string | null, co: string | null) => co, orgMap: () => ({}), resolve: () => null, superRemark: () => null } as rsvc.Round2Env;
    const h = move.round2Hooks(store, env);
    expect(await h.roundMoveGate(null as never, 'bu', c.ctx as never, 1)).toEqual([null, null]); // only the BG CEO tier is gated
    expect(await move.round2RemarkReader(store, env)(99)).toBeNull(); // no such round
  });

  // MUTANTS (part B): one hand-written TS mutant per guard tag (180 tags), each killed by a case tagged with it, or a specific
  // EQUIVALENT proof. Use `build(file, edits)` with `loadAny` (an edit must match once) and compare `run(c, mutant)` over the
  // cases whose `guards` include the tag against EXPECTED.
  it('the mutant harness loads the unedited sources', async () => {
    const b = build(MODEL, []);
    expect(Object.keys(b.m)).toEqual(expect.arrayContaining(['roundState', 'moveGate']));
    const c = CASES[0];
    expect(await run(c, b)).toEqual(EXPECTED.get(c.id));
  });
});
