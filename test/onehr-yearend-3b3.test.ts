import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as emodel from '../packs/performance/onehr/yearend-tbox-enforce-model';
import * as rmodel from '../packs/performance/onehr/yearend-tbox-round2-model';
import * as rsvc from '../packs/performance/onehr/yearend-tbox-round2-service';
import * as wsvc from '../packs/performance/onehr/yearend-tbox-round2-write-service';
import * as fsvc from '../packs/performance/onehr/yearend-tbox-round2-fit-service';
import * as pyjson from '../packs/performance/onehr/midyear-py-json';
import * as pytext from '../packs/performance/onehr/midyear-py-text';
import * as kpimodel from '../packs/performance/onehr/midyear-kpi-import-model';
import * as tsvc from '../packs/performance/onehr/yearend-tbox-round2-routes-service';
import * as perms from '../packs/performance/onehr/yearend-permissions';
import * as nodeCrypto from 'node:crypto';
import * as srules from '../packs/performance/onehr/source-rules';
import * as sscreen from '../packs/performance/onehr/source-screen';
import * as tmove from '../packs/performance/onehr/yearend-talent-move-model';

// Year-End slice 3b-3 part 1: Talent Box Round 2 fit (Suggest with AI), Apply all and the Round 2 routes (OneHR app.py @ cc994df2), held to
// OneHR's own Python (scripts/onehr-parity/yearend_3b3.py derives the fixture; synthetic rows only). Part A: all 272 cases through a
// case -> world adapter, the Flask objects and the model hooks stubbed exactly as the oracle stubs them. Part B (the MUTANTS block at the end):
// a TS mutant per guard tag, or a proved EQUIVALENT.
interface Call { fn?: string; args?: unknown[]; route?: string; me?: number | null; method?: string; form?: Record<string, string>; headers?: Record<string, string> }
interface Stubs {
  company_short?: Record<string, string>; bg_names?: Record<string, string>; co_names?: Record<string, string>;
  org_map?: Record<string, string[]>; now?: string; super_remark?: string | null; no_period?: boolean; resolve?: 'ok' | 'abort';
  tbrows?: Record<string, { perf: string; pot: string; cat: string }>; tbrows_after?: Record<string, { perf: string; pot: string; cat: string }>;
  tbdup?: number[]; window?: string; notify?: 'raise' | { queued: number; skipped: number; skips?: [unknown, unknown, string][] };
  fitpop?: { id: number }[]; fit?: unknown; curve?: unknown; counts?: Record<string, number>; overalls?: Record<string, number | null>;
  apply?: Record<string, [boolean, string]>; apply_raise?: number[]; ability_off?: string | null; resolve_abort_at?: number; fitctx?: string;
  lock_for?: [boolean, string];
  late_check?: Record<string, string>; late_lapsed?: number[]; pat?: string; cycle?: string; limit?: string | null; whole?: boolean; lock_core?: string;
}
type Row = Record<string, unknown>;
interface Case { id: string; guards: string[]; world: Record<string, Row[]>; ctx: rmodel.R2Ctx; stubs: Stubs; calls: Call[] }
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-3b3.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-3b3-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected]));
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
const MODEL = 'yearend-tbox-round2-model.ts';
const SERVICE = 'yearend-tbox-round2-service.ts';
const WRITE = 'yearend-tbox-round2-write-service.ts';
const FIT = 'yearend-tbox-round2-fit-service.ts';
const ROUTES = 'yearend-tbox-round2-routes-service.ts';
const DEFAULT_NOW = '2026-12-10 12:00:00';
const CYCLE_ID = 8;

type W = typeof wsvc;
type F = typeof fsvc;
type R = typeof tsvc;
const MODS: Record<string, unknown> = {
  './yearend-tbox-enforce-model': emodel, './yearend-tbox-round2-model': rmodel, './yearend-tbox-round2-service': rsvc,
  './yearend-tbox-round2-write-service': wsvc, './yearend-tbox-round2-fit-service': fsvc, './yearend-permissions': perms, 'node:crypto': nodeCrypto,
  './source-rules': srules, './source-screen': sscreen, './yearend-talent-move-model': tmove,
  './midyear-py-json': pyjson, './midyear-py-text': pytext, './midyear-kpi-import-model': kpimodel,
};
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

/** A JSON value from a case file as the Mid-Year `json.loads` model has it (what the route hands the service): an object is a Map, a non-integer a PyFloat. */
const toPy = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(toPy);
  if (v !== null && typeof v === 'object') return new Map(Object.entries(v).map(([k, x]) => [k, toPy(x)]));
  if (typeof v === 'number' && !Number.isInteger(v)) return new kpimodel.PyFloat(v);
  return v;
};
const norm = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
const copy = <T,>(v: T): T => (v === undefined || v === null ? v : JSON.parse(JSON.stringify(v)));
class RuntimeError extends Error { override name = 'RuntimeError'; }

const COLS: Record<string, string[]> = {
  tb_rounds: ['id', 'period_id', 'cycle_id', 'business_group', 'company', 'forecast_pct', 'actual_pct', 'curve_before', 'curve_after',
    'r1_taken_at', 'actual_set_at', 'actual_set_by', 'actual_remark', 'mode', 'opened_at', 'opened_by', 'remark', 'due_at', 'cleared_bg_lock',
    'emailed_at', 'reminded_at', 'locked_at', 'locked_by'],
  tb_round1_marks: ['round_id', 'subject_id', 'perf_band', 'pot_band', 'category'],
  talent_box_bu_locks: ['id', 'period_id', 'cycle_id', 'business_group', 'company', 'locked_at', 'locked_by'],
  pm_calibration_sessions: ['id', 'cycle_id', 'tier', 'scope_key', 'business_group', 'scope_label', 'locked_at', 'locked_by'],
  calibration_sessions: ['id', 'cycle_id', 'tier', 'scope_key', 'business_group', 'scope_label', 'locked_at', 'locked_by'],
  pm_pbt_achievement: ['id', 'cycle_id', 'business_group', 'company', 'achievement_pct', 'updated_at', 'updated_by'],
  late_passes: ['id', 'cycle_id', 'user_id', 'cell', 'subject_id', 'scope_key', 'tier', 'business_group', 'until_at', 'reason', 'given_by', 'closed_at'],
  outbox: ['id', 'kind', 'business_group', 'reminder'],
  activity_log: ['id', 'user_id', 'action', 'detail', 'target_user_id'],
  tb_r1_fit_done: ['period_id', 'business_group', 'company', 'done_by', 'done_at', 'applied', 'skipped', 'auto', 'reverted_at', 'reverted_by', 'revert_reason', 'note_dismissed_at'],
  apply_log: ['id', 'subject_id', 'perf', 'pot', 'fit'],
  users: ['id', 'role', 'admin_bg', 'full_name', 'company', 'business_group', 'department', 'bgceo_bg', 'buceo_company', 'left_at'],
};
const SHOWN: [string, (a: Row, b: Row) => number][] = [
  ['tb_rounds', (a, b) => Number(a.id) - Number(b.id)],
  ['tb_round1_marks', (a, b) => Number(a.round_id) - Number(b.round_id) || Number(a.subject_id) - Number(b.subject_id)],
  ['talent_box_bu_locks', (a, b) => (String(a.company) < String(b.company) ? -1 : String(a.company) > String(b.company) ? 1 : 0)],
  ['pm_calibration_sessions', (a, b) => Number(a.id) - Number(b.id)],
  ['calibration_sessions', (a, b) => Number(a.id) - Number(b.id)],
  ['pm_pbt_achievement', (a, b) => Number(a.id) - Number(b.id)],
  ['late_passes', (a, b) => Number(a.id) - Number(b.id)],
  ['outbox', (a, b) => Number(a.id) - Number(b.id)],
  ['activity_log', (a, b) => Number(a.id) - Number(b.id)],
  ['tb_r1_fit_done', (a, b) => (String(a.business_group) < String(b.business_group) ? -1 : String(a.business_group) > String(b.business_group) ? 1 : String(a.company) < String(b.company) ? -1 : String(a.company) > String(b.company) ? 1 : 0)],
  ['apply_log', (a, b) => Number(a.id) - Number(b.id)],
];
const MASK = ['r1_taken_at', 'actual_set_at', 'opened_at', 'emailed_at', 'reminded_at', 'updated_at', 'done_at', 'note_dismissed_at'];
/** A SQLite row: every column present, the unset ones NULL. */
const full = (cols: string[], r: Row): Row => Object.fromEntries(cols.map((c) => [c, r[c] !== undefined ? r[c] : (c === 'cleared_bg_lock' || c === 'applied' || c === 'skipped' || c === 'auto' ? 0 : c === 'done_at' ? 'now' : null)]));
/** The oracle's dump(): non-empty shown tables, every column, the clock columns masked, a lock's default locked_at masked. */
function dump(t: Record<string, Row[]>, known: Set<unknown>): Record<string, Row[]> {
  const out: Record<string, Row[]> = {};
  for (const [name, cmp] of SHOWN) {
    const rows = [...t[name]].sort(cmp).map((r) => {
      const d = { ...r };
      for (const k of MASK) if (k in d && d[k] !== null) d[k] = 'set';
      if (name === 'talent_box_bu_locks' && !known.has(d.locked_at)) d.locked_at = 'set';
      return d;
    });
    if (rows.length) out[name] = rows;
  }
  return out;
}

const mytMs = (s: string): number => Date.parse(`${s.length === 16 ? `${s}:00` : s}`.replace(' ', 'T') + 'Z');

/** Run one case's calls in order against one world, as the Python oracle does. */
async function run(c: Case, w: W, f: F, rt: R): Promise<unknown> {
  const st = c.stubs;
  const wd = c.world;
  const t: Record<string, Row[]> = {};
  for (const name of Object.keys(COLS)) t[name] = (wd[name] ?? []).map((r) => full(COLS[name], r));
  // SQLite gives a row inserted without an id the next one (AUTOINCREMENT / INTEGER PRIMARY KEY).
  for (const name of ['apply_log', 'talent_box_bu_locks', 'late_passes', 'pm_pbt_achievement', 'pm_calibration_sessions', 'calibration_sessions', 'tb_rounds']) {
    let top = Math.max(0, ...t[name].map((r) => (typeof r.id === 'number' ? r.id : 0)));
    for (const r of t[name]) if (r.id === null) r.id = ++top;
  }
  for (const name of ['calib_unit_joins', 'leader_releases', 'result_releases', 'talent_releases']) t[name] = (wd[name] ?? []).map((r) => ({ ...r }));
  const store = new f.MemoryRound2FitStore(t as never, () => nowUtc());
  const env: rsvc.Round2Env = {
    nowMyt: () => st.now ?? DEFAULT_NOW,
    activeCycleId: () => CYCLE_ID,
    activePeriod: () => (st.no_period ? null : { id: 7 }),
    companyShort: (co) => st.company_short?.[co] ?? null,
    displayBg: (bg) => (bg ? st.bg_names?.[bg] || bg : bg),
    displayCompany: (bg, co) => (co ? st.co_names?.[`${bg}|${co}`] || co : co),
    orgMap: () => st.org_map ?? {},
    resolve: (_u, bg) => { hooks.push(['talentBoxResolve', 'bgceo', true, bg]); return st.resolve === 'abort' ? null : copy(c.ctx); },
    superRemark: () => st.super_remark ?? null,
  };
  const known = new Set<unknown>((wd.talent_box_bu_locks ?? []).map((r) => r.locked_at).filter((x) => x));
  let hooks: unknown[][] = [];
  const flag = { pat: false };
  const nowUtc = (): string => w.lateUtc(mytMs(env.nowMyt()));
  const hk: wsvc.Round2WriteHooks = {
    activeCycle: () => (st.cycle === 'none' ? null : { id: CYCLE_ID }),
    patSave: async (me, period, bg, rows, roundOk) => {
      hooks.push(['patSave', me.id, period.id, bg, rows.map((r) => [...r]), roundOk]);
      const how = st.pat ?? 'ok';
      if (how === 'raise') throw new RuntimeError('pat store down');
      if (how.startsWith('error:')) return [null, how.slice(6)];
      const stored = new Map<string, number | null>();
      for (const r of t.pm_pbt_achievement) if (r.cycle_id === period.id && r.business_group === bg) stored.set(r.company as string, r.achievement_pct as number | null);
      const changes: [string, number | null | undefined, number | null][] = [];
      for (const [co, raw] of rows) {
        const [pct] = w.patFigure(raw);
        const old = stored.get(co);
        if ((old === undefined || old === null) !== (pct === null) || (pct !== null && Math.abs((old as number) - pct) > 1e-9)) changes.push([co, old, pct]);
      }
      const audit = (detail: string): Promise<void> => store.logActivity(me.id, 'pm_pbt_set', tmove.withSuperRemark(detail, env.superRemark()));
      for (const [co, , pct] of changes) {
        if (pct === null) {
          t.pm_pbt_achievement = t.pm_pbt_achievement.filter((r) => !(r.cycle_id === period.id && r.business_group === bg && r.company === co));
          store.t.pm_pbt_achievement = t.pm_pbt_achievement as never;
          await audit(`${bg} / ${co}: cleared`);
        } else {
          const row = t.pm_pbt_achievement.find((r) => r.cycle_id === period.id && r.business_group === bg && r.company === co);
          if (row) Object.assign(row, { achievement_pct: pct, updated_at: nowUtc(), updated_by: me.id });
          else t.pm_pbt_achievement.push({ id: store.nextId('pm_pbt_achievement'), cycle_id: period.id, business_group: bg, company: co, achievement_pct: pct, updated_at: null, updated_by: me.id });
          await audit(`${bg} / ${co}: ${w.pctG(pct)}% (${srules.curveKeyForPct(pct)} curve)`);
        }
      }
      flag.pat = true;
      if (!roundOk) await store.commit();
      return [changes, null];
    },
    tbRows: async (ctx) => {
      hooks.push(['tbRows', ctx.population.map((p) => p.id)]);
      const src = flag.pat && st.tbrows_after ? st.tbrows_after : st.tbrows ?? {};
      const out: wsvc.TbRoundRow[] = [];
      for (const p of ctx.population) {
        const r = src[String(p.id)];
        if (!r) continue;
        const row = { user: { id: p.id }, perf_band: r.perf, pot_band: r.pot, category: r.cat };
        out.push(row);
        if ((st.tbdup ?? []).includes(p.id as number)) out.push({ ...row, perf_band: 'DUP' });
      }
      return out;
    },
    notify: async (actor, bg, rows, cyc, reminder) => {
      hooks.push(['notify', actor.id, bg, rows.map((r) => [r.company, r.mode, r.due_at]), cyc.id, reminder]);
      const n = st.notify ?? { queued: 1, skipped: 0, skips: [] };
      const count = n === 'raise' ? 1 : n.queued;
      for (let i = 0; i < count; i++) t.outbox.push({ id: store.nextId('outbox'), kind: 'tb_round', business_group: bg, reminder: reminder ? 1 : 0 });
      if (n === 'raise') throw new RuntimeError('mail store down');
      return [{ queued: n.queued, skipped: n.skipped }, (n.skips ?? []).map((s) => [...s] as unknown as wsvc.Round2Skip)];
    },
    writeSkips: async (cid, skips, inTx) => { hooks.push(['writeSkips', cid, skips.map((s) => [...s]), inTx]); },
    windowState: async (cell, cid) => { hooks.push(['windowState', cell, cid]); return st.window ?? 'open'; },
    lateHeldRows: async (uid, cell, cid, sid, scope) => {
      hooks.push(['lateHeldRows', uid, cell, cid, sid, [...scope]]);
      if (!scope.length) return [];
      const now = nowUtc();
      return t.late_passes
        .filter((r) => r.cycle_id === cid && r.cell === cell && r.user_id === uid && r.closed_at === null && (r.until_at as string) > now && scope.includes(r.scope_key as string))
        .sort((a, b) => Number(b.id) - Number(a.id))
        .filter((r) => !(st.late_lapsed ?? []).includes(r.id as number)) as never;
    },
    lateCheck: async (cyc, p, cell, scope, unlocking) => {
      hooks.push(['lateCheck', cyc.id, p.id, cell, scope, unlocking]);
      const why = st.late_check?.[String(p.id)];
      if (why) return [null, why];
      return [{ cell, scope, user: p.id, bg: scope, tier: 'bg' }, null];
    },
    lateInsert: async (me, cyc, p, cc, until, reason, note) => {
      const x = cc as { cell: string; scope: string; tier: string; bg: string };
      hooks.push(['lateInsert', me.id, cyc.id, p.id, x.cell, until, reason, note]);
      t.late_passes.push({ id: store.nextId('late_passes'), cycle_id: cyc.id, user_id: p.id, cell: x.cell, subject_id: p.id, scope_key: x.scope || null, tier: x.tier,
        business_group: x.bg, until_at: w.lateUtc(mytMs(until)), reason, given_by: me.id, closed_at: null });
    },
    limitRefusal: async (tier, _ctx, units) => { hooks.push(['limitRefusal', tier, [...units]]); return st.limit ?? null; },
    lockUnitCore: async (u, _ctx, co, note) => {
      hooks.push(['lockUnitCore', u.id, co, note]);
      if (st.lock_core === 'raise') throw new RuntimeError('lock store down');
      return { whole: !!st.whole };
    },
  };
  let resolves = 0;
  const abort = (): never => { throw new f.HttpAbort(500); };
  const fk: fsvc.FitHooks = {
    abilityOff: async (u, ability) => { hooks.push(['abilityOff', u.id, ability]); return st.ability_off ?? null; },
    resolveBgceo: async (u, tier, bg) => {
      hooks.push(['resolveBgceo', u.id, tier, bg]);
      if (st.fitctx === 'abort') abort();
      return { population: st.fitpop ?? [], period: { id: 7 }, business_group: bg } as never;
    },
    finalOveralls: async (pid, ids) => {
      hooks.push(['finalOveralls', pid, [...ids]]);
      const out: Record<string, number> = {};
      for (const i of ids) { const v = st.overalls?.[String(i)]; if (v !== undefined && v !== null) out[String(i)] = v; }
      return out;
    },
    fitMoves: async (u, tier, c2) => {
      hooks.push(['fitMoves', u.id, tier, c2.population.map((p) => p.id), c2.overalls ?? null, c2.join?.lead ?? null]);
      return copy(st.fit) as never;
    },
    curveFor: async (c2) => { hooks.push(['curveFor', c2.population.map((p) => p.id)]); return copy(st.curve) as never; },
    assistRows: async (tier, c2) => { hooks.push(['assistRows', tier, c2.population.map((p) => p.id)]); return ['rows']; },
    bandDistribution: async (rows) => { hooks.push(['bandDistribution', rows]); return { ...(st.counts ?? {}) }; },
    talentBoxResolve: async (_u, tier, adminView, bg) => {
      resolves += 1;
      hooks.push(['talentBoxResolve', tier, adminView, bg]);
      if (st.resolve_abort_at === resolves) abort();
      return copy(c.ctx);
    },
    talentBoxApply: async (u, tier, _ctx, sid, perf, pot, note, fit) => {
      hooks.push(['talentBoxApply', u.id, tier, sid, perf, pot, note, fit]);
      if ((st.apply_raise ?? []).includes(sid)) throw new RuntimeError('boom');
      const [ok, msg] = st.apply?.[String(sid)] ?? [true, ''];
      if (ok) t.apply_log.push({ id: t.apply_log.length + 1, subject_id: sid, perf, pot, fit: fit ? 1 : 0 });
      return [ok, msg];
    },
  };
  const rk: tsvc.RouteHooks = {
    lockForBgceo: async (uid, bg, co, ack) => { hooks.push(['lockForBgceo', uid, bg, co, ack]); return st.lock_for ?? [true, 'Locked.']; },
    outboxKick: async () => { hooks.push(['outboxKick']); },
    flash: async (msg, cat) => { hooks.push(['flash', msg, cat]); },
  };
  const rd: tsvc.RoutesDeps = { store, env, write: hk, fit: fk, routes: rk };
  const fd: fsvc.Round2FitDeps = { store, env, hooks: fk };
  const d: wsvc.Round2WriteDeps = { store, env, hooks: hk };
  const userOf = (id: number): Row | null => { const r = (wd.users ?? []).find((x) => x.id === id); return r ? full(COLS.users, r) : null; };
  const arg = (a: unknown): unknown => {
    if (a !== null && typeof a === 'object' && !Array.isArray(a) && Object.keys(a as object).length === 1) {
      const k = Object.keys(a as object)[0];
      const v = (a as Record<string, unknown>)[k];
      if (k === '$db') return store;
      if (k === '$user') return userOf(v as number);
      if (k === '$ctx') return copy(c.ctx);
      if (k === '$set') return (v as unknown[][]).map((x) => [...x]);
    }
    return copy(a);
  };
  const out: unknown[] = [];
  for (const call of c.calls) {
    hooks = [];
    const x = (Array.isArray(call.args) ? call.args.map(arg) : []) as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
    let res: Record<string, unknown>;
    try {
      res = call.route
        ? { ret: norm(await routeOf(call, userOf, rd, rt)) }
        : { ret: norm(await dispatch(call.fn as string, x, fd, f)) };
    } catch (e) {
      res = { ret: e instanceof f.HttpAbort ? { aborted: e.status } : { raised: (e as Error).name } };
    }
    res.hooks = norm(hooks);
    res.txOpen = store.inTx();
    await store.rollback();
    res.tables = dump(t, known);
    out.push(res);
  }
  return { calls: out };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function dispatch(fn: string, x: any[], d: fsvc.Round2FitDeps, f: F): Promise<unknown> {
  switch (fn) {
    case '_tb_round_fit': return f.roundFit(d, x[1], x[2], x[3]);
    case '_pat_fit_fingerprint': return f.patFitFingerprint(x[0]);
    case '_tb_round_fit_words': return f.roundFitWords(x[0], x[1], x[2], x[3]);
    case '_tb_round_fit_apply': return f.roundFitApply(d, x[1], x[2], x[3], toPy(x[4]));
    case '_tb_fit_apply_core': return (x.length > 5 ? f.fitApplyCore(d, x[1], x[2], x[3], toPy(x[4]), x[5]) : f.fitApplyCore(d, x[1], x[2], x[3], toPy(x[4])));
    case '_tb_r1_note': return f.r1Note(d, x[1], x[2], x[3]);
    default: throw new Error(`unknown fn ${fn}`);
  }
}
async function routeOf(call: Call, userOf: (id: number) => Row | null, rd: tsvc.RoutesDeps, rt: R): Promise<unknown> {
  const req: tsvc.RouteReq = { me: call.me ? (userOf(call.me) as never) : null, method: call.method ?? 'POST', form: call.form ?? {}, args: (call as { args?: never }).args as never ?? {}, headers: call.headers ?? {} };
  switch (call.route) {
    case 'admin_tb_round_actual': return rt.routeActual(rd, req);
    case 'admin_tb_round_open': return rt.routeOpen(rd, req);
    case 'admin_tb_round_remind': return rt.routeRemind(rd, req);
    case 'admin_tb_round_lock': return rt.routeLock(rd, req);
    case 'admin_tb_lock_for_bgceo': return rt.routeLockForBgceo(rd, req);
    case 'tb_round_suggest': return rt.routeSuggest(rd, req);
    case 'tb_round_apply': return rt.routeApply(rd, req);
    case 'tb_r1_note_dismiss': return rt.routeNoteDismiss(rd, req);
    default: throw new Error(`unknown route ${call.route}`);
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */


// The oracle's ai_draft.stored_text_refusal: truthy iff the text holds "ignore previous".
const STUB_SCREEN = { ...sscreen, storedTextRefusal: (t: string) => (/ignore previous/i.test(t ?? '') ? 'injection' : null) };
function build3(edits: Record<string, [string, string][]> = {}): { w: W; f: F; r: R } {
  const m = loadAny(MODEL, edits[MODEL] ?? []);
  const sv = loadAny(SERVICE, edits[SERVICE] ?? [], { './yearend-tbox-round2-model': m });
  const w = loadAny(WRITE, edits[WRITE] ?? [], { './source-screen': STUB_SCREEN, './yearend-tbox-round2-model': m, './yearend-tbox-round2-service': sv }) as unknown as W;
  const f = loadAny(FIT, edits[FIT] ?? [], { './yearend-tbox-round2-write-service': w, './yearend-tbox-round2-model': m, './yearend-tbox-round2-service': sv }) as unknown as F;
  const r = loadAny(ROUTES, edits[ROUTES] ?? [], { './yearend-tbox-round2-write-service': w, './yearend-tbox-round2-fit-service': f, './yearend-tbox-round2-model': m, './yearend-tbox-round2-service': sv }) as unknown as R;
  return { w, f, r };
}
const base = build3();

describe('Year-End slice 3b-3 part 1: Round 2 fit, Apply all and routes, TS vs OneHR (cc994df2)', () => {
  it('the fixture covers every case once', () => {
    expect(CASES).toHaveLength(272);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(272);
    for (const c of CASES) expect(EXPECTED.has(c.id), c.id).toBe(true);
  });
  for (const c of CASES) {
    it(`case ${c.id}`, async () => {
      expect(await run(c, base.w, base.f, base.r)).toEqual(EXPECTED.get(c.id));
    });
  }
});

// ------------------------------------------------------------------------------------------------------------------------
// Part B: a hand TS mutant per guard tag (each must make a case carrying the tag differ from the oracle), or a proved EQUIVALENT.
type Pair = [string, string];
interface Mut { tags: string[]; file: string; m: Pair[] }
interface Equiv extends Mut { why: string }
const mm = (file: string, tags: string[], ...m: Pair[]): Mut => ({ tags, file, m });

const F_SERVICE = FIT;
const R_SERVICE = ROUTES;
const ROUND_REPLY_TAIL = "ok ? 200 : 400];\n  await d.routes.flash(msg, ok ? 'ok' : 'error');\n  return { redirect: boxUrl([['bg', bg], ['company', company], ['round', '2']]) };";
const LOCKFOR_TAIL = "ok ? 200 : 400];\n  await d.routes.flash(msg, ok ? 'ok' : 'error');\n  return { redirect: boxUrl([['bg', bg], ['company', company]]) };";
const DISMISS_LINE = 'if (r.period_id === periodId && r.business_group === bg && r.company === company && r.auto === 1 && r.reverted_at === null) r.note_dismissed_at = this.clock();';
const APPLY_CALL = "const [ok, msg] = await d.hooks.talentBoxApply(me, 'bgceo', ctx, sid, mv.get('perf') || '', mv.get('pot') || '', '', true);";
const SG_BG = "pyStrip(or(get(values, 'bg'), get(values, 'business_group'), isSuper(me) ? '' : (me.bgceo_bg ?? '')));";
const AP_BG = "pyStrip(or(get(f, 'bg'), get(f, 'business_group'), isSuper(me) ? '' : (me.bgceo_bg ?? '')));";
/** the same line with its strip taken off: pyStrip(X) -> X */
const unstrip = (l: string): string => l.replace('pyStrip(', '').replace(/\)(;?)$/, '$1');

const HAND: Mut[] = [
  // fingerprint
  mm(F_SERVICE, ['fp'], ['.slice(0, 16)', '.slice(0, 15)']),
  // words
  mm(F_SERVICE, ['w-head'], ["[['UA', 'BE'], ['ME'], ['AE', 'OU']]", "[['UA'], ['ME'], ['AE', 'OU']]"]),
  mm(F_SERVICE, ['w-head'], ['return pyRound((s * n) / 100.0);', 'return Math.round((s * n) / 100.0);']),
  mm(F_SERVICE, ['w-head'], ['for (const b of bs) s += num(counts, b); return s; });', 'for (const b of bs) s += num(counts, b); return s + 0.5; });']),
  mm(F_SERVICE, ['w-none'], ['return head + (pyTruthy(fit.within_after as never) ?', 'return head + (!pyTruthy(fit.within_after as never) ?']),
  mm(F_SERVICE, ['w-sing'], ["g.c === 1 ? 'person' : 'people'", "g.c === 1 ? 'people' : 'person'"]),
  mm(F_SERVICE, ['w-sort'], ['a.c !== b.c ? b.c - a.c : order(a.f) - order(b.f)', 'a.c !== b.c ? a.c - b.c : order(a.f) - order(b.f)']),
  mm(F_SERVICE, ['w-sort'], ['a.c !== b.c ? b.c - a.c : order(a.f) - order(b.f)', 'a.c !== b.c ? b.c - a.c : order(b.f) - order(a.f)']),
  mm(F_SERVICE, ['w-sort'], ['return i >= 0 ? i : 9;', 'return i >= 0 ? i : -1;']),
  mm(F_SERVICE, ['w-join'], ["[bits.slice(0, -1).join(', '), bits[bits.length - 1]].join(' and ')", "bits.join(', ')"]),
  mm(F_SERVICE, ['w-tail'], ["${within ? '' : ' These bring it closer; the rest needs your judgement.'}", "${!within ? '' : ' These bring it closer; the rest needs your judgement.'}"]),
  // fit
  mm(MODEL, ['fit-unknown-bg'], ["if (!bg || !(p.orgMap()[bg] ?? []).includes(company))", "if (!bg)"]),
  mm(WRITE, ['rt-unknown-bg'], ['return Object.hasOwn(m, bg) && (m[bg] ?? []).includes(company);', 'return true;']),
  mm(F_SERVICE, ['fit-actor'], ['if (why) return { ok: false, error: why };', 'if (why && 0) return { ok: false, error: why };']),
  mm(F_SERVICE, ['fit-ability'], ['if (off) return { ok: false, error: off };', 'if (off && 0) return { ok: false, error: off };']),
  mm(F_SERVICE, ['fit-resolve'], ['"That business group\'s Talent Box isn\'t yours."', '"That business group isn\'t yours."']),
  mm(F_SERVICE, ['fit-scope'], ["d.hooks.resolveBgceo(me, 'bgceo', bg)", "d.hooks.resolveBgceo(me, 'bgceo', '')"]),
  mm(F_SERVICE, ['fit-pop'], ['if (!pop.length) return {', 'if (pop.length < 0) return {']),
  mm(F_SERVICE, ['fit-pop'], ["(p) => mem.includes(p.company || '')", '(p) => true']),
  mm(F_SERVICE, ['fit-join'], ['calibJoin(await snap(d), periodId, bg, lead as string)', 'null as never']),
  mm(F_SERVICE, ['fit-ok'], ['count: fit.moves.length,', 'count: fit.moves.length + 1,']),
  mm(F_SERVICE, ['fit-join'], ['company: lead as string, curve: curve.label', 'company, curve: curve.label']),
  mm(F_SERVICE, ['fit-ok'], ['round_ids: (rows ?? []).map((r) => r.id),', 'round_ids: [],']),
  mm(F_SERVICE, ['fit-ok'], ['curve_pct: curve.pct,', 'curve_pct: null,']),
  // apply core
  mm(F_SERVICE, ['ap-core-cap'], ['wanted.slice(0, 300)', 'wanted.slice(0, 301)']),
  mm(F_SERVICE, ['ap-core-list'], ['Array.isArray(wanted) ? wanted.slice(0, 300) : []', 'true ? (wanted as unknown[]).slice(0, 300) : []']),
  mm(F_SERVICE, ['ap-core-malformed'], ['} catch (e) { if (e instanceof OverflowError) throw e; skipped += 1; continue; }', '} catch (e) { if (e instanceof OverflowError) throw e; continue; }']),
  mm(F_SERVICE, ['ap-core-int'], ['return Math.trunc(x);', 'return Math.round(x);']),
  mm(F_SERVICE, ['ap-core-int'], ['const s = pyIntStrip(v);', 'const s = v;']),
  mm(F_SERVICE, ['ap-core-strip'], ["pyStrOr(o.get('from'), '')", "pyStrOr(o.get('from'), 'x')"]),
  mm(F_SERVICE, ['ap-core-strip'], ["pyStrOr(o.get('to'), '')", "pyStrOr(o.get('to'), 'x')"]),
  mm(F_SERVICE, ['ap-core-axis'], ["pyStrOr(o.get('axis'), 'perf')", "pyStrOr(o.get('axis'), 'pot')"]),
  mm(F_SERVICE, ['ap-core-dup'], ['(got !== undefined && got.has(key[1]))', 'false']),
  mm(F_SERVICE, ['ap-core-stale'], ['!held.has(JSON.stringify(key)) ||', 'false ||']),
  mm(F_SERVICE, ['ap-core-order'], ['order.push(key[0]);', 'order.unshift(key[0]);']),
  mm(F_SERVICE, ['ap-core-pot'], ["mv.get('pot') || ''", "''"]),
  mm(F_SERVICE, ['ap-core-group'], ['else { skipped += mv.size; if', 'else { skipped += 1; if']),
  mm(F_SERVICE, ['ap-core-resolve'], ['{ skipped += mv.size; continue; }', '{ continue; }']),
  mm(F_SERVICE, ['ap-core-refuse'], ['whys.push(msg); }', 'whys.push(msg); break; }']),
  mm(F_SERVICE, ['ap-core-why'], ['if (!whys.includes(msg)) whys.push(msg);', 'whys.push(msg);']),
  mm(F_SERVICE, ['ap-core-why'], ['skipped_why: whys.slice(0, 3)', 'skipped_why: whys.slice(0, 4)']),
  mm(F_SERVICE, ['ap-core-commit'], [APPLY_CALL, "let ok = false; let msg = ''; try { [ok, msg] = await d.hooks.talentBoxApply(me, 'bgceo', ctx, sid, mv.get('perf') || '', mv.get('pot') || '', '', true); } catch { skipped += 0; }"]),
  // apply
  mm(F_SERVICE, ['ap-actor'], ['if (why) return { ok: false, error: why, applied: 0, skipped: 0 };', 'if (why && 0) return { ok: false, error: why, applied: 0, skipped: 0 };']),
  mm(F_SERVICE, ['ap-actor'], ['round2Actor(d.store, d.env, u, bg, company, true)', 'round2Actor(d.store, d.env, u, bg, company, false)']),
  mm(F_SERVICE, ['ap-fit'], ['if (!fit.ok) return { ok: false, error: fit.error, applied: 0, skipped: 0 };', 'if (false) return { ok: false, error: fit.error, applied: 0, skipped: 0 };']),
  mm(F_SERVICE, ['ap-audit'], ['if (applied) {', 'if (applied >= 0) {']),
  mm(F_SERVICE, ['ap-audit'], ["applied === 1 ? '' : 's'", "applied === 1 ? 's' : ''"]),
  mm(F_SERVICE, ['ap-admin-view'], ['fitApplyCore(d, u, bg, now, wanted, isSuper(u))', 'fitApplyCore(d, u, bg, now, wanted, false)']),
  mm(F_SERVICE, ['ap-ok'], ['ok: true, error: null, applied, skipped,', 'ok: true, error: null, applied: skipped, skipped: applied,']),
  // note
  mm(F_SERVICE, ['n-unit'], ['if (!unit) return null;', 'if (false) return null;']),
  mm(F_SERVICE, ['n-row'], ['if (!r || r.note_dismissed_at ||', 'if (r!.note_dismissed_at ||']),
  mm(F_SERVICE, ['n-dismissed'], ['r.note_dismissed_at || !((r.applied || 0) > 0)', '!((r.applied || 0) > 0)']),
  mm(F_SERVICE, ['n-applied'], ['!((r.applied || 0) > 0)', 'false']),
  mm(F_SERVICE, ['n-key'], ['const r = await d.store.fitDoneAuto(ctx.period!.id, bg, key);', 'const r = await d.store.fitDoneAuto(ctx.period!.id, bg, unit);']),
  mm(F_SERVICE, ['n-key'], ['unit: key, label: buLabel(p, bg, key)', 'unit, label: buLabel(p, bg, key)']),
  mm(F_SERVICE, ['n-bg'], ['x.period_id === periodId && x.business_group === bg &&', 'x.period_id === periodId &&']),
  mm(F_SERVICE, ['n-auto'], ['x.company === company && x.auto === 1 && x.reverted_at === null);', 'x.company === company && x.reverted_at === null);']),
  mm(F_SERVICE, ['n-reverted'], ['x.company === company && x.auto === 1 && x.reverted_at === null);', 'x.company === company && x.auto === 1);']),
  mm(F_SERVICE, ['n-sing'], ["n === 1 ? '' : 's'", "n === 1 ? 's' : ''"]),
  mm(F_SERVICE, ['n-ok'], ['n_moves: n,', 'n_moves: n + 1,']),
  mm(F_SERVICE, ['n-ok'], ["dismiss_url: '/tb_r1_note_dismiss'", "dismiss_url: '/dismiss'"]),
  // routes: Suggest
  mm(R_SERVICE, ['rt-login'], ["(r.me ? null : { redirect: '/login' });\n\n/** admin_tb_round_actual", "(r.me ? null : { redirect: '/signin' });\n\n/** admin_tb_round_actual"]),
  mm(R_SERVICE, ['sg-bg'], ["(r.method ?? 'POST') === 'GET'", "'POST' === 'GET'"]),
  mm(R_SERVICE, ['sg-bg'], ['{ ...form(r), ...(r.args ?? {}) }', '{ ...(r.args ?? {}), ...form(r) }']),
  mm(R_SERVICE, ['sg-bg'], ["or(get(values, 'bg'), get(values, 'business_group'), isSuper", "or(get(values, 'bg'), isSuper"]),
  mm(R_SERVICE, ['sg-super'], ["get(values, 'business_group'), isSuper(me) ? '' : (me.bgceo_bg ?? '')", "get(values, 'business_group'), (me.bgceo_bg ?? '')"]),
  mm(R_SERVICE, ['sg-strip'], [SG_BG, unstrip(SG_BG)]),
  mm(R_SERVICE, ['sg-strip'], ["pyStrip(or(get(values, 'company')))", "or(get(values, 'company'))"]),
  mm(R_SERVICE, ['sg-status'], ["const out = await roundFit(fitDeps(d), me, bg, pyStrip(or(get(values, 'company'))));\n  return [{ json: out }, out.ok ? 200 : 400];", "const out = await roundFit(fitDeps(d), me, bg, pyStrip(or(get(values, 'company'))));\n  return [{ json: out }, 200];"]),
  // routes: Apply
  mm(R_SERVICE, ['ap-bad-json'], ["error: 'Which moves?'", "error: 'Which moves'"]),
  mm(R_SERVICE, ['ap-blank'], ["pyJsonLoads(or(get(f, 'moves')) || '[]')", "pyJsonLoads(or(get(f, 'moves')))"]),
  mm(R_SERVICE, ['ap-json-nan'], ["pyJsonLoads(or(get(f, 'moves')) || '[]')", "JSON.parse(or(get(f, 'moves')) || '[]')"]),
  mm(R_SERVICE, ['ap-bg'], [AP_BG, AP_BG.replace("isSuper(me) ? '' : (me.bgceo_bg ?? '')", "''")]),
  mm(R_SERVICE, ['ap-bg'], ["or(get(f, 'bg'), get(f, 'business_group'), isSuper(me) ?", "or(get(f, 'bg'), isSuper(me) ?"]),
  mm(R_SERVICE, ['ap-route'], [AP_BG + "\n  const company = pyStrip(or(get(f, 'company')));", AP_BG + "\n  const company = or(get(f, 'company'));"]),
  mm(R_SERVICE, ['ap-route'], [AP_BG, unstrip(AP_BG)]),
  mm(R_SERVICE, ['ap-status'], ['const out = await roundFitApply(fitDeps(d), me, bg, company, wanted);\n  return [{ json: out }, out.ok ? 200 : 400];', 'const out = await roundFitApply(fitDeps(d), me, bg, company, wanted);\n  return [{ json: out }, 200];']),
  // routes: lock-for
  mm(R_SERVICE, ['lf-gate'], ['routeLockForBgceo(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {\n  const g = superGate(r); if (g) return g;', 'routeLockForBgceo(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {\n  const g = null as Gate; if (g) return g;']),
  mm(R_SERVICE, ['lf-ack'], ["get(form(r), 'offratio_ack')", "or(get(form(r), 'offratio_ack'))"]),
  mm(R_SERVICE, ['lf-ack'], ["(r.me as R2Actor).id, bg, company", "(r.me as R2Actor).id, '', company"]),
  mm(R_SERVICE, ['lf-reply'], [LOCKFOR_TAIL, LOCKFOR_TAIL.replace('200 : 400', '200 : 500')]),
  mm(R_SERVICE, ['lf-reply'], [LOCKFOR_TAIL, LOCKFOR_TAIL.replace("ok ? 'ok' : 'error'", "ok ? 'error' : 'ok'")]),
  mm(R_SERVICE, ['lf-redirect'], [LOCKFOR_TAIL, LOCKFOR_TAIL.replace("['company', company]]", "['company', company], ['round', '2']]")]),
  // routes: Round 2 handlers
  mm(R_SERVICE, ['rt-gate'], ['routeActual(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {\n  const g = superGate(r); if (g) return g;', 'routeActual(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {\n  const g = null as Gate; if (g) return g;']),
  mm(R_SERVICE, ['rt-gate'], ['routeOpen(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {\n  const g = superGate(r); if (g) return g;', 'routeOpen(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {\n  const g = loginGate(r); if (g) return g;']),
  mm(R_SERVICE, ['rt-gate'], ["isSuper(r.me as R2User) ? null : { aborted: 403 }", "isSuper(r.me as R2User) ? null : { aborted: 401 }"]),
  mm(R_SERVICE, ['rt-gate'], ["(!r.me ? { redirect: '/login' } : isSuper", "(!r.me ? { redirect: '/signin' } : isSuper"]),
  mm(R_SERVICE, ['rt-actual'], ["get(form(r), 'actual_pct') as string", "(get(form(r), 'actual_pct') ?? '5') as string"]),
  mm(R_SERVICE, ['rt-remark'], ["get(form(r), 'actual_pct') as string, (pyTruthy(remark as never) ? remark : get(form(r), 'remark')) as string", "get(form(r), 'actual_pct') as string, get(form(r), 'remark') as string"]),
  mm(R_SERVICE, ['rt-remark'], ["))), (pyTruthy(remark as never) ? remark : get(form(r), 'remark')) as string, get(form(r), 'due_on'))", "))), get(form(r), 'remark') as string, get(form(r), 'due_on'))"]),
  mm(R_SERVICE, ['rt-remark'], ["get(form(r), 'actual_pct') as string, (pyTruthy(remark as never) ? remark : get(form(r), 'remark')) as string", "get(form(r), 'actual_pct') as string, remark as string"]),
  mm(R_SERVICE, ['rt-open'], ["pyStrip(or(get(form(r), 'mode')))", "or(get(form(r), 'mode'))"]),
  mm(R_SERVICE, ['rt-kick'], ["get(form(r), 'due_on'));\n  if (ok) await d.routes.outboxKick();", "get(form(r), 'due_on'));\n  if (!ok) await d.routes.outboxKick();"]),
  mm(R_SERVICE, ['rt-kick'], ["round2Remind(writeDeps(d), r.me as R2User, bg, company);\n  if (ok) await d.routes.outboxKick();", "round2Remind(writeDeps(d), r.me as R2User, bg, company);\n  if (!ok) await d.routes.outboxKick();"]),
  mm(R_SERVICE, ['rt-form'], ["pyStrip(or(get(form(r), 'bg'), get(form(r), 'business_group')))", "or(get(form(r), 'bg'), get(form(r), 'business_group'))"]),
  mm(R_SERVICE, ['rt-form'], ["pyStrip(or(get(form(r), 'bg'), get(form(r), 'business_group')))", "pyStrip(or(get(form(r), 'bg')))"]),
  mm(R_SERVICE, ['rt-form'], ["pyStrip(or(get(form(r), 'company')))];", "or(get(form(r), 'company'))];"]),
  mm(R_SERVICE, ['rt-reply'], [ROUND_REPLY_TAIL, ROUND_REPLY_TAIL.replace('200 : 400', '200 : 500')]),
  mm(R_SERVICE, ['rt-reply'], [ROUND_REPLY_TAIL, ROUND_REPLY_TAIL.replace("ok ? 'ok' : 'error'", "ok ? 'error' : 'ok'")]),
  mm(R_SERVICE, ['rt-reply'], ["get(form(r), 'ajax') === '1'", "get(form(r), 'ajax') !== null"]),
  mm(R_SERVICE, ['rt-reply'], ['error: ok ? null : msg, message: ok ? msg : null } }, ok ? 200 : 400];\n  await d.routes.flash(msg, ok ? \'ok\' : \'error\');\n  return { redirect: boxUrl([[\'bg\', bg], [\'company\', company], [\'round\'', 'error: msg, message: ok ? msg : null } }, ok ? 200 : 400];\n  await d.routes.flash(msg, ok ? \'ok\' : \'error\');\n  return { redirect: boxUrl([[\'bg\', bg], [\'company\', company], [\'round\'']),
  mm(R_SERVICE, ['rt-redirect'], [ROUND_REPLY_TAIL, ROUND_REPLY_TAIL.replace(", ['round', '2']", '')]),
  mm(R_SERVICE, ['rt-redirect'], ['const kept = pairs.filter(([, v]) => v);', 'const kept = pairs;']),
  mm(R_SERVICE, ['rt-reply-header'], ["header(r, 'X-Requested-With') === 'XMLHttpRequest'", "header(r, 'X-Requested-With') !== null"]),
  mm(R_SERVICE, ['rt-reply-header'], ['k.toLowerCase() === want', 'k === name']),
  // routes: note dismiss
  mm(R_SERVICE, ['nd-login'], ['routeNoteDismiss(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {\n  const g = loginGate(r); if (g) return g;', 'routeNoteDismiss(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {\n  const g = null as Gate; if (g) return g;']),
  mm(R_SERVICE, ['nd-403'], ['if (!bg || !isBgceoOf(me, bg))', 'if (!bg)']),
  mm(R_SERVICE, ['nd-403'], ['if (!bg || !isBgceoOf(me, bg))', 'if (!isBgceoOf(me, bg))']),
  mm(R_SERVICE, ['nd-403'], ["Only the BG CEO of this business group can dismiss this.' } }, 403]", "Only the BG CEO of this business group can dismiss this.' } }, 400]"]),
  mm(R_SERVICE, ['nd-400'], ['if (!pid || !company)', 'if (!pid)']),
  mm(R_SERVICE, ['nd-400'], ['if (!pid || !company)', 'if (!company)']),
  mm(R_SERVICE, ['nd-form'], ["pyStrip(or(get(f, 'bg'), get(f, 'business_group')));\n  const company = pyStrip(or(get(f, 'company')));\n  if (!bg ||", "or(get(f, 'bg'), get(f, 'business_group'));\n  const company = pyStrip(or(get(f, 'company')));\n  if (!bg ||"]),
  mm(R_SERVICE, ['nd-form'], ["pyStrip(or(get(f, 'bg'), get(f, 'business_group')));\n  const company = pyStrip(or(get(f, 'company')));\n  if (!bg ||", "pyStrip(or(get(f, 'bg')));\n  const company = pyStrip(or(get(f, 'company')));\n  if (!bg ||"]),
  mm(R_SERVICE, ['nd-form'], ["const company = pyStrip(or(get(f, 'company')));\n  if (!bg ||", "const company = or(get(f, 'company'));\n  if (!bg ||"]),
  mm(R_SERVICE, ['nd-ok'], ['return { json: { ok: true } };', 'return { json: { ok: false } };']),
  mm(F_SERVICE, ['nd-where'], [DISMISS_LINE, DISMISS_LINE.replace('r.period_id === periodId && ', '')]),
  mm(F_SERVICE, ['nd-where'], [DISMISS_LINE, DISMISS_LINE.replace('r.business_group === bg && ', '')]),
  mm(F_SERVICE, ['nd-where'], [DISMISS_LINE, DISMISS_LINE.replace('r.company === company && ', '')]),
  mm(F_SERVICE, ['nd-where'], [DISMISS_LINE, DISMISS_LINE.replace('r.auto === 1 && ', '')]),
  mm(F_SERVICE, ['nd-where'], [DISMISS_LINE, DISMISS_LINE.replace(' && r.reverted_at === null', '')]),
  mm(R_SERVICE, ['nd-ok'], ['await d.store.dismissFitNote(pid.id, bg, company);\n  await d.store.commit();', 'await d.store.dismissFitNote(pid.id, bg, company);']),
  mm(F_SERVICE, ['ap-audit'], ['d.env.superRemark()));\n    await d.store.commit();', 'd.env.superRemark()));']),
];

const EQUIVALENT: Equiv[] = [];
const EQUIVALENT_ARMS: Equiv[] = [
  { tags: ['fit-join'], file: FIT, m: [['calibJoin(await snap(d), periodId, bg, lead as string)', 'calibJoin(await snap(d), periodId, bg, company)']],
    why: 'calibJoin finds the join from any member of the group, so the lead and the asked unit give the same join; the null join is killed above' },
  { tags: ['rt-open'], file: ROUTES, m: [["get(form(r), 'due_on'));", "or(get(form(r), 'due_on')));"]],
    why: 'round2Open reads a missing due date and an empty one alike (both mean no date), so wrapping it in or() changes nothing; the stripped mode is killed above' },
  { tags: ['ap-core-int'], file: FIT, m: [['if (n === null) throw new TypeError', 'if (false) throw new TypeError']],
    why: 'a refused string would return null as the id; a null id is in no held key, so the move is skipped exactly as the thrown error would skip it. The digit rules themselves are pinned in test/onehr-py-text-int.test.ts' },
  { tags: ['ap-core-malformed'], file: FIT, m: [["if (!(m instanceof Map)) throw new TypeError('get');", 'void 0;']],
    why: 'the guard only mimics Python\'s AttributeError on .get; without it a null, string, number or array move has no .get, so reading its axis throws: all land in the same catch and count one skip' },
];

const TAGS = [...new Set(CASES.flatMap((c) => c.guards))].sort();
const FLAT = HAND.flatMap((h, i) => h.tags.map((tag) => [`${tag} #${i}`, tag, h] as const));

function buildM(h: Mut): { w: W; f: F; r: R } { return build3({ [h.file]: h.m }); }
async function differs(b: { w: W; f: F; r: R }, tag: string): Promise<boolean> {
  for (const c of CASES.filter((x) => x.guards.includes(tag))) {
    let got: unknown;
    try { got = await run(c, b.w, b.f, b.r); } catch { return true; }
    if (JSON.stringify(got) !== JSON.stringify(EXPECTED.get(c.id))) return true;
  }
  return false;
}

describe('Year-End slice 3b-3 part B: every guard tag is falsified in TypeScript', () => {
  it('there are 76 guard tags', () => { expect(TAGS).toHaveLength(76); });
  it('every tag has a killed mutant or an equivalent, never both, and nothing else is named', () => {
    const hand = new Set(HAND.flatMap((h) => h.tags));
    const eq = new Set(EQUIVALENT.flatMap((e) => e.tags));
    expect(TAGS.filter((t) => !hand.has(t) && !eq.has(t))).toEqual([]);
    expect([...hand].filter((t) => eq.has(t))).toEqual([]);
    expect([...hand, ...eq].filter((t) => !TAGS.includes(t))).toEqual([]);
    for (const a of EQUIVALENT_ARMS) for (const t of a.tags) expect(hand.has(t), `${t} arm needs a killed mutant`).toBe(true);
  });
  it('the unmutated source passes through the same loader', async () => {
    const b = build3({});
    for (const c of CASES) expect(await run(c, b.w, b.f, b.r)).toEqual(EXPECTED.get(c.id));
  });
  it.each(FLAT)('without %s a case tagged with it fails', async (_n, tag, h) => {
    expect(await differs(buildM(h), tag)).toBe(true);
  }, 30000);
  it.each([...EQUIVALENT, ...EQUIVALENT_ARMS].map((e) => [`${e.tags.join(',')}: ${e.why.slice(0, 60)}`, e] as const))('equivalent: %s', async (_n, e) => {
    const b = buildM(e);
    for (const c of CASES) expect(await run(c, b.w, b.f, b.r), c.id).toEqual(EXPECTED.get(c.id));
  }, 60000);
});
