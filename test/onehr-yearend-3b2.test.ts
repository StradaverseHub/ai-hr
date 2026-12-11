import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as emodel from '../packs/performance/onehr/yearend-tbox-enforce-model';
import * as rmodel from '../packs/performance/onehr/yearend-tbox-round2-model';
import * as rsvc from '../packs/performance/onehr/yearend-tbox-round2-service';
import * as wsvc from '../packs/performance/onehr/yearend-tbox-round2-write-service';
import * as srules from '../packs/performance/onehr/source-rules';
import * as sscreen from '../packs/performance/onehr/source-screen';
import * as tmove from '../packs/performance/onehr/yearend-talent-move-model';

// Year-End slice 3b-2: Talent Box Round 2 writers (OneHR app.py @ cc994df2), held to OneHR's own Python
// (scripts/onehr-parity/yearend_3b2.py derives the fixture; synthetic rows only). Part A: all 209 cases through a case -> world adapter,
// the hooks stubbed exactly as the oracle stubs them. Part B (the MUTANTS block at the end): a TS mutant per guard tag, or a proved EQUIVALENT.
interface Call { fn: string; args?: unknown[]; kw?: Record<string, unknown> }
interface Stubs {
  company_short?: Record<string, string>; bg_names?: Record<string, string>; co_names?: Record<string, string>;
  org_map?: Record<string, string[]>; now?: string; super_remark?: string | null; no_period?: boolean; resolve?: 'ok' | 'abort';
  tbrows?: Record<string, { perf: string; pot: string; cat: string }>; tbrows_after?: Record<string, { perf: string; pot: string; cat: string }>;
  tbdup?: number[]; window?: string; notify?: 'raise' | { queued: number; skipped: number; skips?: [unknown, unknown, string][] };
  late_check?: Record<string, string>; late_lapsed?: number[]; pat?: string; cycle?: string; limit?: string | null; whole?: boolean; lock_core?: string;
}
type Row = Record<string, unknown>;
interface Case { id: string; guards: string[]; world: Record<string, Row[]>; ctx: rmodel.R2Ctx; stubs: Stubs; calls: Call[] }
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-3b2.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-3b2-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected]));
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
const MODEL = 'yearend-tbox-round2-model.ts';
const SERVICE = 'yearend-tbox-round2-service.ts';
const WRITE = 'yearend-tbox-round2-write-service.ts';
const DEFAULT_NOW = '2026-12-10 12:00:00';
const CYCLE_ID = 8;

type W = typeof wsvc;
const MODS: Record<string, unknown> = {
  './yearend-tbox-enforce-model': emodel, './yearend-tbox-round2-model': rmodel, './yearend-tbox-round2-service': rsvc,
  './source-rules': srules, './source-screen': sscreen, './yearend-talent-move-model': tmove,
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
];
const MASK = ['r1_taken_at', 'actual_set_at', 'opened_at', 'emailed_at', 'reminded_at', 'updated_at'];
/** A SQLite row: every column present, the unset ones NULL. */
const full = (cols: string[], r: Row): Row => Object.fromEntries(cols.map((c) => [c, r[c] ?? (c === 'cleared_bg_lock' ? 0 : null)]));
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
async function run(c: Case, w: W): Promise<unknown> {
  const st = c.stubs;
  const wd = c.world;
  const t: Record<string, Row[]> = {};
  for (const name of Object.keys(COLS)) t[name] = (wd[name] ?? []).map((r) => full(COLS[name], r));
  // SQLite gives a row inserted without an id the next one (AUTOINCREMENT / INTEGER PRIMARY KEY).
  for (const name of ['talent_box_bu_locks', 'late_passes', 'pm_pbt_achievement', 'pm_calibration_sessions', 'calibration_sessions', 'tb_rounds']) {
    let top = Math.max(0, ...t[name].map((r) => (typeof r.id === 'number' ? r.id : 0)));
    for (const r of t[name]) if (r.id === null) r.id = ++top;
  }
  for (const name of ['calib_unit_joins', 'leader_releases', 'result_releases', 'talent_releases']) t[name] = (wd[name] ?? []).map((r) => ({ ...r }));
  const store = new w.MemoryRound2WriteStore(t as never);
  const env: rsvc.Round2Env = {
    nowMyt: () => st.now ?? DEFAULT_NOW,
    activeCycleId: () => CYCLE_ID,
    activePeriod: () => (st.no_period ? null : { id: 7 }),
    companyShort: (co) => st.company_short?.[co] ?? null,
    displayBg: (bg) => (bg ? st.bg_names?.[bg] || bg : bg),
    displayCompany: (bg, co) => (co ? st.co_names?.[`${bg}|${co}`] || co : co),
    orgMap: () => st.org_map ?? {},
    resolve: () => (st.resolve === 'abort' ? null : copy(c.ctx)),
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
  const d: wsvc.Round2WriteDeps = { store, env, hooks: hk };
  const userOf = (id: number): Row | null => { const r = (wd.users ?? []).find((x) => x.id === id); return r ? full(COLS.users, r) : null; };
  const arg = (a: unknown): unknown => {
    if (a !== null && typeof a === 'object' && !Array.isArray(a) && Object.keys(a as object).length === 1) {
      const k = Object.keys(a as object)[0];
      const v = (a as Record<string, unknown>)[k];
      if (k === '$db') return store;
      if (k === '$user') return userOf(v as number);
    }
    return copy(a);
  };
  const out: unknown[] = [];
  for (const call of c.calls) {
    hooks = [];
    const x = (call.args ?? []).map(arg) as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
    let res: Record<string, unknown>;
    try {
      res = { ret: norm(await dispatch(call.fn, x, d, w)) };
    } catch (e) {
      res = { ret: { raised: (e as Error).name } };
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
async function dispatch(fn: string, x: any[], d: wsvc.Round2WriteDeps, w: W): Promise<unknown> {
  switch (fn) {
    case '_tb_round_seated': return w.round2Seated(d, x[1]);
    case '_tb_round_pct': return w.roundPctWords(x[0]);
    case '_tb_round_actual_save': return w.round2ActualSave(d, x[1], x[2], x[3], x[4], x[5]);
    case '_tb_round_open': return w.round2Open(d, x[1], x[2], x[3], x[4], x[5], x[6]);
    case '_tb_round_remind': return w.round2Remind(d, x[1], x[2], x[3]);
    case '_tb_round_lock': return w.round2Lock(d, x[1], x[2], x[3], x[4]);
    case '_pat_figure': return w.patFigure(x[0]);
    case '_late_reason_error': return w.lateReasonError(x[0]);
    default: throw new Error(`unknown fn ${fn}`);
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// The oracle's ai_draft.stored_text_refusal: truthy iff the text holds "ignore previous" (the screen's own patterns are 3a's, not this slice's).
const STUB_SCREEN = { ...sscreen, storedTextRefusal: (t: string) => (/ignore previous/i.test(t ?? '') ? 'injection' : null) };
const wsvcStub = loadAny(WRITE, [], { './source-screen': STUB_SCREEN }) as unknown as W;

describe('Year-End slice 3b-2: Round 2 writers, TS vs OneHR (cc994df2)', () => {
  it('the fixture covers every case once', () => {
    expect(CASES).toHaveLength(209);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(209);
    for (const c of CASES) expect(EXPECTED.has(c.id), c.id).toBe(true);
  });
  for (const c of CASES) {
    it(`case ${c.id}`, async () => {
      expect(await run(c, wsvcStub)).toEqual(EXPECTED.get(c.id));
    });
  }
});
