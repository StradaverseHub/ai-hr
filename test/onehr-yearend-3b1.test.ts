import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as emodel from '../packs/performance/onehr/yearend-tbox-enforce-model';
import * as rmodel from '../packs/performance/onehr/yearend-tbox-round2-model';
import * as move from '../packs/performance/onehr/yearend-talent-move-service';
import * as rsvc from '../packs/performance/onehr/yearend-tbox-round2-service';
import * as workingDays from '../packs/performance/onehr/working-days';

// Year-End slice 3b-1: Talent Box Round 2 state and gates (OneHR app.py @ cc994df2), held to OneHR's own Python
// (scripts/onehr-parity/yearend_3b1.py derives the fixture; synthetic rows only). Part A: all 336 cases through a case -> world
// adapter. Part B (the MUTANTS block at the end): a hand-written TS mutant for each of the 180 guard tags, or a proved EQUIVALENT.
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
const MODS: Record<string, unknown> = { './yearend-tbox-enforce-model': emodel, './yearend-tbox-round2-model': rmodel, './working-days': workingDays };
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
const REAL: Build = { m: rmodel, s: rsvc };

const norm = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
const copy = <T,>(v: T): T => (v === undefined || v === null ? v : JSON.parse(JSON.stringify(v)));

const ROUND_COLS = ['id', 'period_id', 'cycle_id', 'business_group', 'company', 'forecast_pct', 'actual_pct', 'curve_before', 'curve_after',
  'r1_taken_at', 'actual_set_at', 'actual_set_by', 'actual_remark', 'mode', 'opened_at', 'opened_by', 'remark', 'due_at', 'cleared_bg_lock',
  'emailed_at', 'reminded_at', 'locked_at', 'locked_by'];
const USER_COLS = ['id', 'role', 'admin_bg', 'full_name', 'company', 'business_group', 'department', 'bgceo_bg', 'buceo_company', 'left_at'];
/** A SQLite row: every column present, the unset ones NULL. */
const full = (cols: string[], r: Row): Row => Object.fromEntries(cols.map((c) => [c, r[c] ?? (c === 'cleared_bg_lock' ? 0 : null)]));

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
});

// ------------------------------------------------------------------------------------------------------ part B: the TS mutants
// Each guard tag of the 336 cases gets a hand-written source edit (a mutant) that removes or weakens that one rule; a case TAGGED with
// the tag must then change result (the same mechanism as test/onehr-yearend-3a2.test.ts; the Python twins are the MUTANTS tuple of
// scripts/onehr-parity/tests/test_yearend_3b1.py). An edit must match its source exactly once. A mutant may edit the model, the
// service, or both (a guard held twice, like the BG CEO tier check). A tag no edit can fail is EQUIVALENT: its edit is run over EVERY
// case and must change nothing, with the proof beside it.
type Pair = [from: string, to: string];
interface Mut { tags: string[]; m?: Pair[]; s?: Pair[] }
const mm = (tags: string[], ...m: Pair[]): Mut => ({ tags, m });
const ss = (tags: string[], ...s: Pair[]): Mut => ({ tags, s });

function build2(x: { m?: Pair[]; s?: Pair[] }): Build {
  const m = (x.m?.length ? loadAny(MODEL, x.m) : rmodel) as unknown as M;
  const s = (x.m?.length || x.s?.length ? loadAny(SERVICE, x.s ?? [], { './yearend-tbox-round2-model': m }) : rsvc) as unknown as S;
  return { m, s };
}

const HAND: Mut[] = [
  // _tb_round_row
  mm(['row-company'], ['if (!company) return null;\n  return p.rounds(pid)', 'return p.rounds(pid)']),
  mm(['row-key'], ['r.business_group === bg && r.company === company) ?? null', 'r.company === company) ?? null']),
  mm(['row-key'], ['r.business_group === bg && r.company === company) ?? null', 'r.business_group === bg) ?? null']),
  ss(['row-key'], ['.filter((r) => r.period_id === periodId)', '.filter(() => true)']),
  // _tb_round_state
  mm(['st-none-row'], ["if (!row || row.actual_pct === null) return 'none';", "if (row!.actual_pct === null) return 'none';"]),
  mm(['st-none-actual'], ["if (!row || row.actual_pct === null) return 'none';", "if (!row || !row.actual_pct) return 'none';"]),
  mm(['st-locked-first'], ["if (!row || row.actual_pct === null) return 'none';", "if (!row) return 'none';"]),
  mm(['st-locked'], ["if (row.locked_at) return 'locked';", "if (false) return 'locked';"]),
  mm(['st-mode'], ['  if (row.mode) {\n    const due', '  if (false) {\n    const due']),
  mm(['st-mode'], ['  if (row.mode) {\n    const due', '  if (row.mode !== null) {\n    const due']),
  mm(['st-due-null'], ['due !== null && due < utcNow(p)', 'due! < utcNow(p)']),
  mm(['st-due-mode'], ["row.mode === 'bgceo' && due !== null && due < utcNow(p)", 'due !== null && due < utcNow(p)']),
  mm(['st-due-parse'], ['const due = row.due_at ? parseWhen(row.due_at) : null;', "const due = row.due_at ? strptime(row.due_at, 'sec') : null;"]),
  mm(['st-due'], ['due !== null && due < utcNow(p)', 'due !== null && due > utcNow(p)']),
  mm(['st-due-time'], ['due !== null && due < utcNow(p)', 'due !== null && due <= utcNow(p)']),
  mm(['st-curve-same'], ["(row.curve_after || 'normal') ? 'same' : 'waiting'", "(row.curve_after || 'normal') ? 'waiting' : 'waiting'"]),
  mm(['st-curve-diff'], ["(row.curve_after || 'normal') ? 'same' : 'waiting'", "(row.curve_after || 'normal') ? 'same' : 'same'"]),
  mm(['st-curve-null'], ["(row.curve_before || 'normal') ===", 'row.curve_before ===']),
  mm(['st-curve-null'], ["=== (row.curve_after || 'normal')", '=== row.curve_after']),
  // _tb_round_unit_open
  mm(['uo-args'], ['if (!(cycleId && bg && company)) return false;', 'if (!(bg && company)) return false;']),
  mm(['uo-args'], ['if (!(cycleId && bg && company)) return false;', 'if (!(cycleId && company)) return false;']),
  mm(['uo-args'], ['if (!(cycleId && bg && company)) return false;', 'if (!(cycleId && bg)) return false;']),
  ss(['uo-period'], ['(r) => r.period_id === id || r.cycle_id === id', '(r) => r.cycle_id === id || r.cycle_id === id']),
  ss(['uo-cycle'], ['(r) => r.period_id === id || r.cycle_id === id', '(r) => r.period_id === id || r.period_id === id']),
  mm(['uo-bg'], ['r.business_group === bg && r.company === company && r.mode !== null && r.locked_at === null);', 'r.company === company && r.mode !== null && r.locked_at === null);']),
  mm(['uo-company'], ['r.business_group === bg && r.company === company && r.mode !== null && r.locked_at === null);', 'r.business_group === bg && r.mode !== null && r.locked_at === null);']),
  mm(['uo-mode'], ['r.company === company && r.mode !== null && r.locked_at === null);', 'r.company === company && r.locked_at === null);']),
  mm(['uo-locked'], ['r.company === company && r.mode !== null && r.locked_at === null);', 'r.company === company && r.mode !== null);']),
  // _tb_round_open_units
  mm(['ou-bg', 'wl-bg'], ['if (r.business_group === bg && r.mode !== null && r.locked_at === null) out[', 'if (r.mode !== null && r.locked_at === null) out[']),
  mm(['ou-filter'], ['if (r.business_group === bg && r.mode !== null && r.locked_at === null) out[', 'if (r.business_group === bg && r.mode !== null) out[']),
  mm(['ou-filter'], ['if (r.business_group === bg && r.mode !== null && r.locked_at === null) out[', 'if (r.business_group === bg && r.locked_at === null) out[']),
  mm(['ou-key'], ['out[r.company] = {', 'out[r.business_group] = {']),
  mm(['ou-state'], ['state: roundState(p, r) }', "state: 'open' }"]),
  // _tb_round_remark_of
  mm(['rm-int'], ['if (raw === null || raw === undefined) return null;', "if (raw === null || raw === undefined) throw new ValueError('int() of None');"]),
  mm(['rm-int'], ['  return null;\n}\n\n/** _tb_round_remark_of', "  throw new ValueError('invalid literal for int()');\n}\n\n/** _tb_round_remark_of"]),
  mm(['rm-open'], ['return r && r.mode !== null && r.locked_at === null ? r.remark : null;', 'return r && r.locked_at === null ? r.remark : null;']),
  mm(['rm-open'], ['return r && r.mode !== null && r.locked_at === null ? r.remark : null;', 'return r && r.mode !== null ? r.remark : null;']),
  // calib_join and _tb_round_group
  mm(['gr-args'], ['if (!(cid && bg && company)) return null;', 'if (false) return null;']),
  mm(['gr-key'], ['r.cycle_id === cid && r.business_group === bg)', 'r.business_group === bg)']),
  mm(['gr-key'], ['r.cycle_id === cid && r.business_group === bg)', 'r.cycle_id === cid)']),
  mm(['gr-none'], ['if (mem.length > 1) {', 'if (mem.length > 0) {']),
  mm(['gr-none'], ['if (!j) return { lead: company, members: [company], follow: company, join: null };', 'if (false) return { lead: company, members: [company], follow: company, join: null };']),
  mm(['gr-lead-default'], ['cof && mem.includes(cof) ? cof : r.lead }', 'cof && mem.includes(cof) ? cof : mem[mem.length - 1] }']),
  mm(['gr-join'], ['return { lead: j.lead, members: [...j.members], follow', 'return { lead: company, members: [...j.members], follow']),
  mm(['gr-follow'], ['follow: j.members.includes(j.curve_of) ? j.curve_of : j.lead, join: j }', 'follow: j.lead, join: j }']),
  mm(['gr-order'], ['members: [...j.members], follow', 'members: [...j.members].sort(), follow']),
  // _tb_round_rows_of
  mm(['rows-key'], ['p.rounds(pid).filter((r) => r.business_group === bg).map(', 'p.rounds(pid).map(']),
  mm(['rows-order'], ['return members.filter((m) => have.has(m)).map((m) => have.get(m) as R2Row);', 'return [...have.keys()].sort().map((m) => have.get(m) as R2Row);']),
  mm(['rows-partial'], ['return members.filter((m) => have.has(m)).map((m) => have.get(m) as R2Row);', 'return members.map((m) => have.get(m) as R2Row);']),
  // _talent_box_bu_label and _tb_round_label
  mm(['lb-join'], ['if (j && j.lead === company) {', 'if (j) {']),
  mm(['lb-join'], ['if (j && j.lead === company) {', 'if (false) {']),
  mm(['lb-short'], ['return p.companyShort(company) || p.displayCompany(bg, company) || company;', 'return p.displayCompany(bg, company) || company;']),
  // _tb_round_ctx
  mm(['rc-abort'], ['const ctx = p.resolve(me, bg);', "const ctx = p.resolve(me, bg) ?? (() => { throw new Error('HTTPException'); })();"]),
  mm(['rc-abort'], ['${p.displayBg(bg) || bg}', '${bg}']),
  mm(['rc-ok'], ['if (ctx) return [ctx, null];', "if (ctx) return [ctx, 'x'];"]),
  // _tb_round_locked and the BU locks
  mm(['lk-empty'], ['if (members.every((m) => locks.has(m))) return true;', 'if (members.length && members.every((m) => locks.has(m))) return true;']),
  mm(['lk-all'], ['if (members.every((m) => locks.has(m))) return true;', 'if (members.some((m) => locks.has(m))) return true;']),
  mm(['lk-sessions'], ['return !!(ctx.pm_session && ctx.pm_session.locked_at && ctx.pot_session && ctx.pot_session.locked_at);', 'return !!(ctx.pm_session && ctx.pm_session.locked_at);']),
  mm(['lk-sessions'], ['return !!(ctx.pm_session && ctx.pm_session.locked_at && ctx.pot_session && ctx.pot_session.locked_at);', 'return !!(ctx.pot_session && ctx.pot_session.locked_at);']),
  mm(['lk-sessions'], ['return !!(ctx.pm_session && ctx.pm_session.locked_at && ctx.pot_session && ctx.pot_session.locked_at);', 'return !!(ctx.pm_session || ctx.pot_session);']),
  mm(['lk-sessions'], ['return !!(ctx.pm_session && ctx.pm_session.locked_at && ctx.pot_session && ctx.pot_session.locked_at);', 'return !!((ctx.pm_session && ctx.pm_session.locked_at) || (ctx.pot_session && ctx.pot_session.locked_at));']),
  mm(['lk-key'], ['p.lockCompanies(ctx.period!.id, ctx.business_group).filter', "p.lockCompanies(ctx.period!.id, '').filter"]),
  ss(['lk-key', 'mg-nounit-key'], ['l.period_id === periodId && l.business_group === bg', 'l.business_group === bg']),
  ss(['lk-key', 'mg-nounit-key'], ['l.period_id === periodId && l.business_group === bg', 'l.period_id === periodId']),
  mm(['lk-nounit'], ["p.lockCompanies(ctx.period!.id, ctx.business_group).filter((c) => c !== '')", 'p.lockCompanies(ctx.period!.id, ctx.business_group)']),
  // _tb_round_released
  ss(['rel-leader'], ['[this.w.leader_releases, this.w.result_releases, this.w.talent_releases]', '[this.w.result_releases, this.w.talent_releases]']),
  ss(['rel-result'], ['[this.w.leader_releases, this.w.result_releases, this.w.talent_releases]', '[this.w.leader_releases, this.w.talent_releases]']),
  ss(['rel-talent'], ['[this.w.leader_releases, this.w.result_releases, this.w.talent_releases]', '[this.w.leader_releases, this.w.result_releases]']),
  ss(['rel-period-id'], ['cycleIds: [ctxPeriod(ctx), ctx.cycle_id as number]', 'cycleIds: [ctx.cycle_id as number, ctx.cycle_id as number]']),
  ss(['rel-cycle-id'], ['cycleIds: [ctxPeriod(ctx), ctx.cycle_id as number]', 'cycleIds: [ctxPeriod(ctx), ctxPeriod(ctx)]']),
  ss(['rel-cycle-key'], ['if (cycleIds.includes(r.cycle_id) && ids.includes(r.subject_id)) out.add', 'if (ids.includes(r.subject_id)) out.add']),
  mm(['rel-members'], ["ctx.population.filter((x) => members.includes(x.company || ''))", 'ctx.population.filter(() => true)']),
  ss(['rel-none'], ['return ids.some((i) => rel.hit.has(i));', 'return true;']),
  // _tb_round_release_hold
  ss(['hd-period'], ['.filter((r) => r.period_id === periodId)', '.filter(() => true)']),
  mm(['hd-waiting'], ["['waiting', 'open', 'due'].includes(roundState(p, r))", "['open', 'due'].includes(roundState(p, r))"]),
  mm(['hd-open'], ["['waiting', 'open', 'due'].includes(roundState(p, r))", "['waiting', 'due'].includes(roundState(p, r))"]),
  mm(['hd-due'], ["['waiting', 'open', 'due'].includes(roundState(p, r))", "['waiting', 'open'].includes(roundState(p, r))"]),
  mm(['hd-states'], ["['waiting', 'open', 'due'].includes(roundState(p, r))", "['waiting', 'open', 'due', 'locked', 'none', 'same'].includes(roundState(p, r))"]),
  mm(['hd-empty'], ['if (!held.size) return [];', "if (!held.size) return ['x'];"]),
  mm(['hd-key'], ["const bg = s.business_group, co = s.company || '';", 'const bg = s.business_group, co = s.company as string;']),
  mm(['hd-key'], ['if (held.has(`${bg}\\u0000${co}`)) out.add', 'if (held.has(`\\u0000${co}`)) out.add']),
  mm(['hd-dedupe'], ['out.add(roundLabel(p, bg, roundGroup(p, periodId, bg, co).lead));', 'out.add(roundLabel(p, bg, roundGroup(p, periodId, bg, co).lead) + out.size);']),
  mm(['hd-lead'], ['roundGroup(p, periodId, bg, co).lead', 'roundGroup(p, periodId, bg, co).members.slice(-1)[0]']),
  mm(['hd-sorted'], ['return [...out].sort();', 'return [...out].sort().reverse();']),
  mm(['hd-pid-key'], ['roundGroup(p, periodId, bg, co)', 'roundGroup(p, 1, bg, co)']),
  // _tb_round_open_note
  mm(['nt-super'], ["(r) => sup || r.mode === 'bgceo'", "(r) => r.mode === 'bgceo'"]),
  mm(['nt-bgceo-mode'], ["(r) => sup || r.mode === 'bgceo'", '(r) => true']),
  mm(['nt-empty'], ['return names.size ? `Round 2 is open for', 'return true ? `Round 2 is open for']),
  mm(['nt-key'], ['roundLabel(p, ctx.business_group, unitKey(p, ctx, r.company))', 'roundLabel(p, ctx.business_group, r.company)']),
  mm(['nt-dedupe'], ['roundLabel(p, ctx.business_group, unitKey(p, ctx, r.company))', 'roundLabel(p, ctx.business_group, unitKey(p, ctx, r.company)) + r.company']),
  mm(['nt-sorted'], ["[...names].sort().join(', ')}.`", "[...names].sort().reverse().join(', ')}.`"]),
  // _tb_r1_super_move_refusal
  mm(['r1-super'], ["if (!isSuper(u)) return 'Only the super admin can move people on Round 1.';", "if (false) return 'Only the super admin can move people on Round 1.';"]),
  mm(['r1-super-first'], ["if (!isSuper(u)) return 'Only the super admin can move people on Round 1.';", "if (!isSuper(u) && company) return 'Only the super admin can move people on Round 1.';"]),
  mm(['r1-company'], ["if (!company) return 'That person has no business unit.';", "if (false) return 'That person has no business unit.';"]),
  mm(['r1-cycle'], ['roundGroup(p, ctx.cycle_id || pid, bg, company).members', 'roundGroup(p, ctx.cycle_id as number, bg, company).members']),
  mm(['r1-group'], ['const members = roundGroup(p, ctx.cycle_id || pid, bg, company).members;', 'const members = [company];']),
  mm(['r1-behalf'], ['if (!behalf && !roundLocked(p, ctx, members)) return', 'if (!roundLocked(p, ctx, members)) return']),
  mm(['r1-locked'], ['if (!behalf && !roundLocked(p, ctx, members)) return', 'if (false) return']),
  mm(['r1-r2-locked'], ['if (rr.some((r) => r.locked_at)) return', 'if (false) return']),
  mm(['r1-actual'], ['if (rr.some((r) => r.actual_pct !== null)) return', 'if (rr.some((r) => r.actual_pct)) return']),
  mm(['r1-actual'], ['if (rr.some((r) => r.actual_pct !== null)) return', 'if (false) return']),
  mm(['r1-released'], ['if (roundReleased(p, ctx, members)) return "Results', 'if (false) return "Results']),
  mm(['r1-order'], ['if (rr.some((r) => r.locked_at)) return', 'if (rr.some((r) => r.locked_at) && !rr.some((r) => r.actual_pct !== null)) return']),
  mm(['r1-order'], ['if (rr.some((r) => r.actual_pct !== null)) return', 'if (rr.some((r) => r.actual_pct !== null) && !roundReleased(p, ctx, members)) return']),
  mm(['r1-clear'], ['bands can\'t be moved.";\n  return null;', 'bands can\'t be moved.";\n  return \'x\';']),
  // _tb_r1_gp_take
  mm(['gp-subject'], ['if (!(subj && subj.company)) return [null, false, justification];', 'if (!subj) return [null, false, justification];']),
  mm(['gp-subject'], ['if (!(subj && subj.company)) return [null, false, justification];', 'if (false) return [null, false, justification];']),
  mm(['gp-neither'], ['if (!(locked || behalf)) return', 'if (false) return']),
  mm(['gp-meanwhile'], ["if (locked && behalf) return ['The unit", "if (false) return ['The unit"]),
  mm(['gp-why'], ['if (why) return [why, false, justification];', 'if (false) return [why, false, justification];']),
  mm(['gp-behalf-arg'], ['r1SuperMoveRefusal(p, u, ctx, subj.company, !locked)', 'r1SuperMoveRefusal(p, u, ctx, subj.company, false)']),
  mm(['gp-fallback'], ['justification = p.superRemark() || justification;', 'justification = justification;']),
  mm(['gp-blank'], ['if (!(justification || \'\').trim()) justification = p.superRemark()', 'if (!(justification || \'\')) justification = p.superRemark()']),
  mm(['gp-need-after'], ['return [locked ? "Write your remark: Group', 'return [false ? "Write your remark: Group']),
  mm(['gp-need-before'], ["'Write your remark: a move for the BG CEO needs one.'", "'x'"]),
  mm(['gp-after', 'gp-before'], ["locked ? 'after' : 'before', justification]", "locked ? 'before' : 'after', justification]"]),
  mm(['gp-group'], ['unitMembers(p, ctx, unitKey(p, ctx, subj.company))', '[subj.company]']),
  // _tb_round_move_gate (the BG CEO tier is also checked by the service, so that mutant removes both)
  { tags: ['mg-tier'], m: [["if (tier !== 'bgceo') return [null, null];\n  const pid", 'const pid']], s: [["if (tier !== 'bgceo') return [null, null]; // only", 'if (false) return [null, null]; // only']] },
  mm(['mg-no-open'], ['if (!Object.keys(opens).length) return [null, null];', 'if (false) return [null, null];']),
  mm(['mg-subject'], ['if (!subj) return [null, null];', 'if (false) return [null, null];']),
  mm(['mg-super-ok'], ["!!(sup && (rnd.mode === 'admin' || rnd.state === 'due'))", "!!(sup && (rnd.state === 'due'))"]),
  mm(['mg-super-ok'], ["!!(sup && (rnd.mode === 'admin' || rnd.state === 'due'))", "!!(sup && (rnd.mode === 'admin'))"]),
  mm(['mg-super-ok'], ["!!(sup && (rnd.mode === 'admin' || rnd.state === 'due'))", "!!(rnd.mode === 'admin' || rnd.state === 'due')"]),
  mm(['mg-day'], ["const day = rnd.due_at ? dueDay(rnd.due_at) : '';", "const day = rnd.due_at ? lateDisp(rnd.due_at).split(',')[1] : '';"]),
  mm(['mg-due-closed'], ["if (rnd.mode === 'bgceo' && rnd.state === 'due' && !sup) return [gate", 'if (false) return [gate']),
  mm(['mg-due-super'], ["if (rnd.mode === 'bgceo' && rnd.state === 'due' && !sup) return [gate", "if (rnd.mode === 'bgceo' && rnd.state === 'due') return [gate"]),
  mm(['mg-super-wait'], ["if (rnd.mode === 'bgceo' && rnd.state === 'open' && sup) return", 'if (false) return']),
  mm(['mg-bgceo-clear'], ["if (rnd.mode === 'bgceo' && rnd.state === 'open' && sup) return", "if (rnd.mode === 'bgceo' && rnd.state === 'open') return"]),
  mm(['mg-admin-clear'], ["if (rnd.mode === 'bgceo' && rnd.state === 'open' && sup) return", "if (rnd.state === 'open' && sup) return"]),
  mm(['mg-label-key'], ['roundLabel(p, bg, unitKey(p, ctx, co))', 'roundLabel(p, bg, co)']),
  mm(['mg-unit-key'], ['const rnd = opens[co];', 'const rnd = Object.values(opens)[0];']),
  mm(['mg-unit-key'], ['const rnd = opens[co];', 'const rnd = opens[unitKey(p, ctx, co)];']),
  mm(['mg-nounit'], ["if (!co && p.lockCompanies(pid, bg).includes(''))", "if (false && p.lockCompanies(pid, bg).includes(''))"]),
  mm(['mg-nounit'], ["if (!co && p.lockCompanies(pid, bg).includes(''))", "if (!co && !p.lockCompanies(pid, bg).includes(''))"]),
  mm(['mg-nounit-co'], ["if (!co && p.lockCompanies(pid, bg).includes(''))", "if (p.lockCompanies(pid, bg).includes(''))"]),
  mm(['mg-nounit-text'], ['are locked. ${openNote(p, u, ctx)}`', "are locked. ${''}`"]),
  // _tb_round_bgceo_lock_refusal
  mm(['blr-super'], ['if (isSuper(u)) return null;\n  const members = unitMembers', 'const members = unitMembers']),
  mm(['blr-loop'], ['for (const r of Object.values(roundOpenUnits(p, ctx.period!.id, ctx.business_group))) {\n    if (members.includes', 'for (const r of Object.values(roundOpenUnits(p, ctx.period!.id, ctx.business_group)).slice(0, 1)) {\n    if (members.includes']),
  mm(['blr-member'], ["if (members.includes(r.company) && r.mode === 'bgceo' && r.state === 'due')", "if (r.mode === 'bgceo' && r.state === 'due')"]),
  mm(['blr-member'], ['const members = unitMembers(p, ctx, co);\n  for', 'const members = [co];\n  for']),
  mm(['blr-state'], ["if (members.includes(r.company) && r.mode === 'bgceo' && r.state === 'due')", "if (members.includes(r.company) && r.mode === 'bgceo')"]),
  mm(['blr-due', 'blr-day'], ['Round 2 closed on ${dueDay(r.due_at)}', "Round 2 closed on ${lateDisp(r.due_at).split(',')[1]}"]),
  mm(['blr-none'], ['  return null;\n}\n\n/** _tb_round_whole_lock_refusal', "  return 'x';\n}\n\n/** _tb_round_whole_lock_refusal"]),
  // _tb_round_whole_lock_refusal
  mm(['wl-empty'], ['if (!Object.keys(opens).length) return null;', 'if (false) return null;']),
  mm(['wl-key'], ['roundLabel(p, ctx.business_group, unitKey(p, ctx, c))', 'roundLabel(p, ctx.business_group, c)']),
  mm(['wl-dedupe'], ['roundLabel(p, ctx.business_group, unitKey(p, ctx, c))', 'roundLabel(p, ctx.business_group, unitKey(p, ctx, c)) + c']),
  mm(['wl-sorted'], ['.sort();\n  return `Round 2 is still open', '.sort().reverse();\n  return `Round 2 is still open']),
  mm(['wl-text'], [': lock that unit first.', ': lock first.']),
  // _tb_round_due_on
  mm(['do-default'], ['const today = todayIn || todayMyt(p);', 'const today = todayIn || isoStr(new Date(Date.parse(todayMyt(p)) + 86400000));']),
  mm(['do-default'], ['  if (!raw) {\n    const [y, m, dd]', '  if (false) {\n    const [y, m, dd]']),
  mm(['do-default'], ['addWorkingDays(today, TB_ROUND_WORKING_DAYS)', 'addWorkingDays(today, TB_ROUND_WORKING_DAYS - 1)']),
  mm(['do-today-arg'], ['const today = todayIn || todayMyt(p);', 'const today = todayMyt(p);']),
  mm(['do-myt'], ['fmtMin(parseWhen(p.nowMyt()) as number).slice(0, 10)', 'fmtMin(utcNow(p)).slice(0, 10)']),
  mm(['do-strip'], ["const raw = String(rawIn || '').trim();", "const raw = String(rawIn || '');"]),
  mm(['do-weekend'], ['if (d.getUTCDay() >= 1 && d.getUTCDay() <= 5) n += 1;', 'n += 1;']),
  mm(['do-slice'], ['const got = isoDate(raw.slice(0, 10));\n  if (!got) return [null, \'Pick', 'const got = isoDate(raw);\n  if (!got) return [null, \'Pick']),
  mm(['do-parse'], ["if (!got) return [null, 'Pick the lock-by day.'];", "if (!got) throw new Error('KeyError');"]),
  mm(['do-past'], ['if (d < today) return [null, "The', 'if (d <= today) return [null, "The']),
  mm(['do-past'], ['if (d < today) return [null, "The', 'if (false) return [null, "The']),
  mm(['do-future'], ['if (d < today) return [null, "The', 'if (true) return [null, "The']),
  // _tb_round_actor
  mm(['ac-period'], ['if (!period || !company) return', 'if (!company) return']),
  mm(['ac-company'], ['if (!period || !company) return', 'if (!period) return']),
  mm(['ac-bg'], ["if (!bg || !(p.orgMap()[bg] ?? []).includes(company)) return", 'if (false) return']),
  mm(['ac-pid-key'], ['const grp = roundGroup(p, pid, bg, company);', 'const grp = roundGroup(p, 1, bg, company);']),
  mm(['ac-group'], ['rows.length && rows.length === grp.members.length ?', 'rows.length ?']),
  mm(['ac-first-row'], ['roundState(p, rows[0]) : \'none\'', 'roundState(p, rows[rows.length - 1]) : \'none\'']),
  mm(['ac-first-row'], ["rows[0].mode !== 'bgceo') return none;", "rows[rows.length - 1].mode !== 'bgceo') return none;"]),
  mm(['ac-state'], ["if (st !== 'open' && st !== 'due') return none;", 'if (false) return none;']),
  mm(['ac-state'], ["if (st !== 'open' && st !== 'due') return none;", "if (st !== 'open' && st !== 'due' && st !== 'locked') return none;"]),
  mm(['ac-super'], ['  if (!isSuper(u)) {\n    if (!isBgceoOf', '  if (true) {\n    if (!isBgceoOf']),
  mm(['ac-super-first'], ['  if (!isSuper(u)) {\n    if (!isBgceoOf', '  if (!isSuper(u) || isBgceoOf(u, bg)) {\n    if (!isBgceoOf']),
  mm(['ac-bgceo'], ['  if (!isSuper(u)) {\n    if (!isBgceoOf', '  if (false) {\n    if (!isBgceoOf']),
  mm(['ac-bgceo-of'], ["if (!isBgceoOf(u, bg) || rows[0].mode !== 'bgceo') return none;", "if (rows[0].mode !== 'bgceo') return none;"]),
  mm(['ac-mode'], ["if (!isBgceoOf(u, bg) || rows[0].mode !== 'bgceo') return none;", 'if (!isBgceoOf(u, bg)) return none;']),
  mm(['ac-due-closed'], ["if (st === 'due') return [null, null, null, `Round 2 closed", "if (false) return [null, null, null, `Round 2 closed"]),
  mm(['ac-day'], ['Round 2 closed on ${dueDay(rows[0].due_at)}', "Round 2 closed on ${lateDisp(rows[0].due_at).split(',')[1]}"]),
  mm(['ac-day'], ['until ${dueDay(rows[0].due_at)}', "until ${lateDisp(rows[0].due_at).split(',')[1]}"]),
  mm(['ac-applying'], ["} else if (applying && !(rows[0].mode === 'admin' || st === 'due')) {", '} else if (false) {']),
  mm(['ac-applying'], ["} else if (applying && !(rows[0].mode === 'admin' || st === 'due')) {", "} else if (!(rows[0].mode === 'admin' || st === 'due')) {"]),
  mm(['ac-due-super'], ["} else if (applying && !(rows[0].mode === 'admin' || st === 'due')) {", "} else if (applying && !(rows[0].mode === 'admin')) {"]),
  mm(['ac-ok'], ["} else if (applying && !(rows[0].mode === 'admin' || st === 'due')) {", "} else if (applying && !(st === 'due')) {"]),
  mm(['ac-ok'], ['return [rows, grp.members, grp.lead, null];', 'return [rows.slice(0, 1), grp.members, grp.lead, null];']),
  mm(['ac-wait'], ["} else if (applying && !(rows[0].mode === 'admin' || st === 'due')) {", "} else if (applying && rows[0].mode !== 'admin') {"]),
  mm(['ac-label'], ['roundLabel(p, bg, grp.lead)', 'grp.lead']),
  // _tb_r2_when, _tb_r2_on, _tb_r2_cell_key
  mm(['wh-blank'], ["if (t === null) return '';\n  const u = new Date(t);\n  return `${dayName(u)} ${u.getUTCDate()} ${MONTHS[u.getUTCMonth()]}${clock", "if (t === null) return '?';\n  const u = new Date(t);\n  return `${dayName(u)} ${u.getUTCDate()} ${MONTHS[u.getUTCMonth()]}${clock"]),
  mm(['wh-myt'], ['strptime(String(myt(raw)).slice(0, 16)', 'strptime(String(raw).slice(0, 16)']),
  mm(['wh-clock'], ["${clock ? `, ${pad2(u.getUTCHours())}", "${false ? `, ${pad2(u.getUTCHours())}"]),
  mm(['wh-plain'], ['return `${dayName(u)} ${u.getUTCDate()} ${MONTHS[u.getUTCMonth()]}${clock', 'return `${dayName(u)} ${pad2(u.getUTCDate())} ${MONTHS[u.getUTCMonth()]}${clock']),
  mm(['on-blank'], ["if (!got) return '';", "if (!got) return '?';"]),
  mm(['on-ok'], ['return `${dayName(u)} ${u.getUTCDate()} ${MONTHS[u.getUTCMonth()]} ${u.getUTCFullYear()}`', 'return `${dayName(u)} ${pad2(u.getUTCDate())} ${MONTHS[u.getUTCMonth()]} ${u.getUTCFullYear()}`']),
  mm(['on-slice'], ['isoDate(String(iso).slice(0, 10))', 'isoDate(String(iso))']),
  mm(['ck-group'], ['? TALENT_PERF_GROUP_OF[perf] : \'None\'', "? perf : 'None'"]),
  mm(['ck-unknown'], ["? TALENT_PERF_GROUP_OF[perf] : 'None'}", "? TALENT_PERF_GROUP_OF[perf] : 'low'}"]),
  // _tb_r2_moves_since_round1
  mm(['mv-nomark'], ['const k1 = mk && mk.perf && mk.pot ?', 'const k1 = mk!.perf && mk!.pot ?']),
  mm(['mv-mark-blank'], ['const k1 = mk && mk.perf && mk.pot ?', 'const k1 = mk && mk.perf ?']),
  mm(['mv-mark-blank'], ['const k1 = mk && mk.perf && mk.pot ?', 'const k1 = mk && mk.pot ?']),
  mm(['mv-same'], ['if (k1 && k1 !== c.key && mk!.category) {', 'if (k1 && mk!.category) {']),
  mm(['mv-category-blank'], ['if (k1 && k1 !== c.key && mk!.category) {', 'if (k1 && k1 !== c.key) {']),
  mm(['mv-cat'], ['const up = a !== b ? a > b', 'const up = a !== b ? a < b']),
  mm(['mv-up'], ['{ moved: true, up, from_cat', '{ moved: true, up: !up, from_cat']),
  mm(['mv-tie'], ['const up = a !== b ? a > b', 'const up = true ? a > b']),
  mm(['mv-column-group'], ['? tbR2CellKey(mk.perf, mk.pot) : null', '? `${mk.perf}|${mk.pot}` : null']),
  mm(['mv-pot'], ['+ (TB_R2_POT_RANK[c.pot] ?? 0)', '+ 0']),
  mm(['mv-pot'], ["+ (TB_R2_POT_RANK[k1.split('|')[1]] ?? 0)", '+ 0']),
  mm(['mv-unknown'], ["indexOrThrow(TALENT_PERF_GROUP_ORDER, k1.split('|')[0])", "Math.max(0, TALENT_PERF_GROUP_ORDER.indexOf(k1.split('|')[0]))"]),
  mm(['mv-rank-default'], ['TB_R2_RANK[person.category] ?? 0', 'TB_R2_RANK[person.category] ?? 9']),
  mm(['mv-rank-default'], ['TB_R2_RANK[mk!.category!] ?? 0', 'TB_R2_RANK[mk!.category!] ?? 9']),
  mm(['mv-reset'], ['c.moved = 0;', 'c.moved = c.moved ?? 0;']),
  mm(['mv-reset'], ["Object.assign(person, { moved: false, up: false, from_cat: '', from_key: '' });", 'Object.assign(person, {});']),
  mm(['mv-count'], ['c.moved += 1;', 'c.moved += 2;']),
  mm(['mv-foot'], ['payload.cells.reduce((n, c) => n + (c.moved as number), 0)', 'payload.cells.length']),
];

/** Guards no edit can fail: the edit is run over EVERY case and must change nothing; `why` is the proof. */
interface Equiv { tags: string[]; m?: Pair[]; s?: Pair[]; why: string }
const EQUIVALENT: Equiv[] = [
  { tags: ['blr-locked'], m: [["r.mode === 'bgceo' && r.state === 'due') return `Round 2 closed on ${dueDay(r.due_at)}", "r.mode === 'bgceo' && (r.state === 'due' || r.state === 'locked')) return `Round 2 closed on ${dueDay(r.due_at)}"]],
    why: "roundOpenUnits only yields rows with locked_at === null, and roundState answers 'locked' only for a row whose locked_at is truthy, so no row reaching the loop is 'locked': accepting that state beside 'due' changes nothing (the real guard against a locked round is ou-filter)" },
  { tags: ['blr-mode'], m: [["r.mode === 'bgceo' && r.state === 'due') return `Round 2 closed on ${dueDay(r.due_at)}", "r.state === 'due') return `Round 2 closed on ${dueDay(r.due_at)}"]],
    why: "roundState gives 'due' only when row.mode === 'bgceo' (an 'admin' round is 'open' however late), so state === 'due' already implies the mode" },
  { tags: ['rel-empty'], m: [['if (!ids.length) return false;', '']],
    why: 'released() is `ids.some(...)`, which is false for an empty list, so the early return only saves the work; the service loads the same snapshot either way' },
  { tags: ['lb-fallback'], m: [['return buLabel(p, bg, lead) || lead;', 'return buLabel(p, bg, lead);']],
    why: "buLabel ends `companyShort || displayCompany || company`, so it is blank only when company itself is blank, and then `|| lead` returns that same blank lead" },
];
/** Equivalent HALVES of tags that also have a killed mutant above: the edit changes nothing over every case, each with its proof. */
const EQUIVALENT_ARMS: Equiv[] = [
  { tags: ['ac-bg'], m: [["if (!bg || !(p.orgMap()[bg] ?? []).includes(company)) return", "if (!(p.orgMap()[bg as string] ?? []).includes(company)) return"]],
    why: "a blank business group is never a key of the org map (orgMap()[null] / orgMap()[''] is undefined, read as []), so it falls to the same 'not a business unit of this cycle' refusal" },
  { tags: ['rel-members'], s: [['if (cycleIds.includes(r.cycle_id) && ids.includes(r.subject_id)) out.add', 'if (cycleIds.includes(r.cycle_id)) out.add']],
    why: "the store's subject filter is redundant: the model re-checks `ids.some(hit.has)` over the group's own people, so extra released subjects the store returns are never read (the model's company filter is the guard, killed)" },
  { tags: ['gr-lead-default'], m: [['follow: j.members.includes(j.curve_of) ? j.curve_of : j.lead, join: j }', 'follow: j.members.includes(j.curve_of) ? j.curve_of : company, join: j }']],
    why: "calibJoin sets curve_of to a member or the lead, so j.curve_of is always in j.members and roundGroup's `: j.lead` arm never runs (the calibJoin default is killed)" },
  { tags: ['mg-day'], m: [["const day = rnd.due_at ? dueDay(rnd.due_at) : '';", "const day = dueDay(rnd.due_at);"]],
    why: "dueDay of an unset due time is '' (myt(null) passes null through, lateWhen(null) is ''), so the `rnd.due_at ?` guard decides nothing (the split mutant is killed)" },
  { tags: ['gp-behalf-arg'], m: [['r1SuperMoveRefusal(p, u, ctx, subj.company, !locked)', 'r1SuperMoveRefusal(p, u, ctx, subj.company, true)']],
    why: "past the two earlier branches either locked && !behalf or !locked && behalf; with locked true the callee's own `!behalf && !roundLocked` is false for any behalf because it reads the same lock over the same members (unitMembers(unitKey(c)) = roundGroup(c).members), so behalf = true changes nothing (the behalf = false mutant is killed)" },
  { tags: ['mg-tier'], s: [["if (tier !== 'bgceo') return [null, null]; // only", 'if (false) return [null, null]; // only']],
    why: "the service's tier check duplicates the model's: removing only the service's still leaves moveGate's own check (the mutant removing both is killed)" },
  { tags: ['mg-tier'], m: [["if (tier !== 'bgceo') return [null, null];\n  const pid", 'const pid']],
    why: "likewise removing only the model's check leaves the service's, which answers [null, null] first" },
];

const TAGS = [...new Set(CASES.flatMap((c) => c.guards))].sort();
const FLAT = HAND.flatMap((h, i) => h.tags.map((tag) => [`${tag} #${i}`, tag, h] as const));

async function differs(b: Build, tag: string): Promise<boolean> {
  for (const c of CASES.filter((x) => x.guards.includes(tag))) {
    let got: unknown;
    try { got = await run(c, b); } catch { return true; }
    if (JSON.stringify(got) !== JSON.stringify(EXPECTED.get(c.id))) return true;
  }
  return false;
}

describe('Year-End slice 3b-1 part B: every guard tag is falsified in TypeScript', () => {
  it('there are 180 guard tags', () => { expect(TAGS).toHaveLength(180); });
  it('every tag has a killed mutant or an equivalent, never both, and nothing else is named', () => {
    const hand = new Set(HAND.flatMap((h) => h.tags));
    const eq = new Set(EQUIVALENT.flatMap((e) => e.tags));
    expect(TAGS.filter((t) => !hand.has(t) && !eq.has(t))).toEqual([]);
    expect([...hand].filter((t) => eq.has(t))).toEqual([]);
    expect([...hand, ...eq].filter((t) => !TAGS.includes(t))).toEqual([]);
    for (const a of EQUIVALENT_ARMS) for (const t of a.tags) expect(hand.has(t), `${t} arm needs a killed mutant`).toBe(true);
  });
  it('the unmutated source passes through the same loader', async () => {
    const b = build2({ m: [], s: [['export interface Round2Store', 'export interface Round2Store']] });
    for (const c of CASES) expect(await run(c, b)).toEqual(EXPECTED.get(c.id));
  });
  it.each(FLAT)('without %s a case tagged with it fails', async (_n, tag, h) => {
    expect(await differs(build2(h), tag)).toBe(true);
  }, 30000);
  it.each([...EQUIVALENT, ...EQUIVALENT_ARMS].map((e) => [`${e.tags.join(',')}: ${e.why.slice(0, 60)}`, e] as const))('equivalent: %s', async (_n, e) => {
    const b = build2(e);
    for (const c of CASES) expect(await run(c, b), c.id).toEqual(EXPECTED.get(c.id));
  }, 60000);
});
