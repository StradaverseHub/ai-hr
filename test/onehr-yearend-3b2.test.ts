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
// (scripts/onehr-parity/yearend_3b2.py derives the fixture; synthetic rows only). Part A: all 212 cases through a case -> world adapter,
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
  const store = new w.MemoryRound2WriteStore(t as never, () => nowUtc());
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
    expect(CASES).toHaveLength(212);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(212);
    for (const c of CASES) expect(EXPECTED.has(c.id), c.id).toBe(true);
  });
  for (const c of CASES) {
    it(`case ${c.id}`, async () => {
      expect(await run(c, wsvcStub)).toEqual(EXPECTED.get(c.id));
    });
  }
});

// ================================================================================================================ Part B
// Every guard tag the oracle's cases carry is falsified by a hand-written TypeScript mutant of the write service (or of a helper it
// imports: the curve key, the remark rules), or carries a written proof that its edit changes nothing. A mutant must change at least one
// case tagged with each tag it lists; an equivalent's edit is run over EVERY case and must change none.
type Pair = [from: string, to: string];
interface Mut { tags: string[]; m: Pair[]; move?: Pair[]; curve?: (p: number | null) => string }
const mm = (tags: string[], ...m: Pair[]): Mut => ({ tags, m });
interface Equiv extends Mut { why: string }

// source anchors
const NU = 'if (!period || !cyc || !inUnit(d, bg, company)) return [false, NOT_UNIT];';
const SAVE_SUPER = "if (!isSuper(me)) return [false, 'Only the super admin enters the actual PAT.'];";
const R1 = 'const [remark, err] = superBandRemark(remarkIn, storedTextRefusal);\n  if (err) return [false, err];';
const F1 = 'const [pct, why] = patFigure(rawPct);';
const F2 = "if (why || pct === null) return [false, `The actual PAT ${why || 'must be a number, e.g. 84 or 132.5'}.`];";
const S_NU = 'if (!period || !inUnit(d, bg, company)) return [false, NOT_UNIT];\n  const pid = period.id;\n  const [ctx, cwhy] = roundCtx(await snap(d, { periods: [pid] }), me, bg);\n  if (!ctx) return [false, cwhy as string];';
const S_CTX = 'if (!ctx) return [false, cwhy as string];\n  const p = await snap(d, { periods: [pid], locks: [[pid, ctx.business_group]], released: relNeed(ctx) });';
const S_LOCKED = "if (!roundLocked(p, ctx, members)) return [false, `The BG CEO hasn't locked ${label} on the Talent Box yet, so its PAT is still the forecast: change it on PAT Ref.`];";
const S_REL = "if (roundReleased(p, ctx, members)) return [false, `Results are released for people of ${label}, so its PAT can't change now.`];";
const S_ROWS = 'const rows = roundRowsOf(p, pid, bg, members);';
const S_OPEN = "if (rows.some((r) => r.mode)) return [false, `Round 2 has already been opened for ${label}: the actual PAT can't change now.`];";
const S_FORE = 'const forecast = rows.length ? rows[0].forecast_pct : (stored ?? null);';
const S_BEFORE = 'const before = rows.length ? (rows[0].curve_before as string) : curveKeyForPct(forecast);';
const S_PAT = 'const [, perr] = await d.hooks.patSave(me_, period, bg, [[company, rawPct]], true);\n    if (perr) { await d.store.rollback(); return [false, perr]; }';
const S_CATCH = '  } catch (e) {\n    await d.store.rollback();\n    throw e;\n  }\n  return [true, `${label}: actual PAT';
const O_SUPER = "if (!isSuper(me)) return [false, 'Only the super admin opens Round 2.'];";
const O_MODE = "if (mode !== 'admin' && mode !== 'bgceo') return [false, 'Choose how Round 2 is done: here, or sent to the BG CEO.'];";
const O_NU = NU + '\n  const pid = period.id;\n  const [ctx, cwhy]';
const O_CTX = 'if (!ctx) return [false, cwhy as string];\n  if (roundReleased(p, ctx, members)) return';
const O_REL = "if (roundReleased(p, ctx, members)) return [false, `Results are released for people of ${label}, so Round 2 can't open now.`];";
const O_LOCKED = "if (!roundLocked(p, ctx, members)) return [false, `${label} isn't locked on the Talent Box now (it was unlocked since the actual PAT was saved): nothing to open.`];";
const O_SEAT = 'if (!ceos.length) return [false, `${d.env.displayBg(bg) || bg} has nobody in the BG CEO seat: seat someone first, or do Round 2 here.`];';
const O_HELD = "const held = await d.hooks.lateHeldRows(L.id, 'tb_bgceo', cyc.id, null, [bg]);";
const O_CATCH = '  } catch (e) {\n    await d.store.rollback();\n    if (e instanceof ValueError)';
const O_SKIPS = '  await d.hooks.writeSkips(cyc.id, skips, d.store.inTx());\n  if (mode === ';
const R_NU = NU + '\n  const pid = period.id;\n  const p = await';
const R_REMOVE_SKIPS = '  await d.hooks.writeSkips(cyc.id, skips, d.store.inTx());\n  if (sent.queued) return [true,';
const L_NU = 'if (!period || !inUnit(d, bg, company)) return [false, NOT_UNIT];\n  const pid = period.id;\n  const p = await snap(d, { periods: [pid] });\n  const grp = roundGroup(p, pid, bg, company);\n  const { members, lead } = grp;\n  const label = roundLabel(p, bg, lead);\n  const rows = roundRowsOf(p, pid, bg, members);';
const L_CTX = '  if (!ctx) return [false, cwhy as string];\n  // asked as the one locking';
const L_LIM = "const lim = await d.hooks.limitRefusal(isSuper(me) ? 'super' : 'bgceo', ctx, [lead]);\n  if (lim) return [false, lim];";
const L_BGCEO = "if (rows[0].mode === 'bgceo' && st === 'open') return [false, `${label} is with the BG CEO until ${lateDisp(rows[0].due_at).split(',')[0]}: they lock it, or you finish it after that day.`];";
const L_LOCKEDST = "if (st === 'locked') return [false, `Round 2 is already locked for ${label}.`];";
const INUNIT: Pair = ['Object.hasOwn(m, bg) && (m[bg] ?? []).includes(company)', 'Object.hasOwn(m, bg) && true'];
const LOGP: Pair = ['withSuperRemark(detail, d.env.superRemark())', 'detail'];
const SWAP_PAIR = (a: string, b: string): Pair => [`${a}\n  ${b}`, `${b}\n  ${a}`];

const HAND: Mut[] = [
  // ---- helpers
  mm(['pf-direct'], ['if (!raw) return [null, null];', 'if (false) return [null, null];']),
  mm(['as-fig-none'], [F2, F2.replace('why || pct === null', 'why')]),
  mm(['as-comma'], ["const s = raw.replace(/,/g, '').trim();", 'const s = raw.trim();']),
  mm(['as-fig-why'], ["return [null, 'must be a positive number'];", "return [null, 'x'];"]),
  mm(['as-zero'], ['v < 0) return [null', 'v <= 0) return [null']),
  mm(['lr-direct'], ["if (!r) return [null, 'Give a reason: the person sees it.'];", "if (false) return [null, 'Give a reason: the person sees it.'];"]),
  mm(['op-reason-len'], ['[...r].length > 500', '[...r].length > 5000']),
  mm(['op-reason-inj'], ["if (storedTextRefusal(r, 'manager')) return [null, 'Reword the reason", "if (false) return [null, 'Reword the reason"]),
  mm(['op-reason-clean'], ["const r = pyWords(reason ?? '').join(' ');", "const r = (reason ?? '').trim();"]),
  mm(['op-due-at'], ['fmt(t - 8 * 3600_000, true)', 'fmt(t - 7 * 3600_000, true)']),
  { tags: ['wsr-dup'], m: [], move: [['(detail && detail.includes(remark))', 'false']] },
  { tags: ['as-remark-clean'], m: [], move: [["const remark = pyWords(raw ?? '').join(' ');", "const remark = (raw ?? '').trim();"]] },
  { tags: ['as-remark-len'], m: [], move: [['[...remark].length > SUPER_BAND_REMARK_MAX', '[...remark].length > 100000']] },
  { tags: ['as-after-edge'], m: [], curve: (p) => (p === null ? 'normal' : p <= 70 ? 'negative' : p >= 130 ? 'positive' : 'normal') },
  mm(['pc-none'], ["p === null ? 'not entered'", "false ? 'not entered'"]),
  mm(['pc-zero'], ["p === null ? 'not entered'", "!p ? 'not entered'"]),
  mm(['pc-fmt'], ['`${pctG(round2dp(p))}%`', '`${round2dp(p).toFixed(1)}%`']),
  mm(['pc-round'], ['`${pctG(round2dp(p))}%`', '`${pctG(p)}%`']),
  mm(['se-bg'], ['u.bgceo_bg === bg && !u.left_at', '!u.left_at']),
  mm(['se-left'], ['!u.left_at && u.role', 'u.role']),
  mm(['se-admin'], ["&& u.role !== 'admin')", ')']),
  mm(['se-order'], ["u.role !== 'admin').sort((a, b) =>", "u.role !== 'admin').sort((b, a) =>"]),
  // ---- save
  mm(['as-super'], [SAVE_SUPER, '']),
  mm(['as-super-first'], [SAVE_SUPER, ''], [R1 + '\n  ' + F1, R1 + '\n  ' + SAVE_SUPER + '\n  ' + F1]),
  mm(['as-remark'], [R1 + '\n  ' + F1, 'const [remark, err] = superBandRemark(remarkIn, storedTextRefusal);\n  ' + F1]),
  mm(['as-remark-first'], [R1 + '\n  ' + F1 + '\n  ' + F2, F1 + '\n  ' + F2 + '\n  ' + R1]),
  mm(['as-fig-first'], [F1 + '\n  ' + F2 + '\n  const period', 'const period'], [S_NU, S_NU + '\n  ' + F1 + '\n  ' + F2]),
  mm(['as-period'], [S_NU, S_NU.replace('!period || ', '')]),
  mm(['as-ctx'], [S_CTX, S_CTX.replace('if (!ctx) return [false, cwhy as string];\n  ', '')]),
  mm(['as-follow'], ['if (grp.follow !== company) {', 'if (false) {']),
  mm(['as-follow-words'], ['d.env.displayCompany(bg, grp.follow) || grp.follow', 'grp.follow']),
  mm(['as-label'], ['}\n  const members = grp.members;\n  const label = roundLabel(p, bg, grp.lead);\n  if (!roundLocked', '}\n  const members = grp.members;\n  const label = grp.lead;\n  if (!roundLocked']),
  mm(['as-locked'], [S_LOCKED, 'if (false) return [false, "x"];']),
  mm(['as-released'], [S_REL, 'if (false) return [false, "x"];']),
  mm(['as-order-locked'], [S_LOCKED + '\n  ', ''], [S_OPEN, S_OPEN + '\n  ' + S_LOCKED]),
  mm(['as-order-released'], [S_REL + '\n  ' + S_ROWS + '\n  ' + S_OPEN, S_ROWS + '\n  ' + S_OPEN + '\n  ' + S_REL]),
  mm(['as-opened'], [S_OPEN, 'if (false) return [false, "x"];']),
  mm(['as-opened-any'], ['if (rows.some((r) => r.mode)) return', 'if (rows[0]?.mode) return']),
  mm(['as-forecast-stored'], [S_FORE, 'const forecast = rows.length ? rows[0].forecast_pct : null;']),
  mm(['as-forecast-row'], [S_FORE, 'const forecast = (stored ?? null);']),
  mm(['as-forecast-none'], ['(stored ?? null)', '(stored ?? 0)']),
  mm(['as-rows-first'], ['rows[0].forecast_pct : (stored', 'rows[rows.length - 1].forecast_pct : (stored'], ['(rows[0].curve_before as string)', '(rows[rows.length - 1].curve_before as string)']),
  mm(['as-forecast-key'], ['d.store.patStored(pid, bg, company)', 'd.store.patStored(ctx.cycle_id as number, bg, company)']),
  mm(['as-before'], [S_BEFORE, "const before = 'normal' as string;"]),
  mm(['as-before-row'], [S_BEFORE, 'const before = curveKeyForPct(forecast);']),
  mm(['as-after'], ['const after = curveKeyForPct(pct);', 'const after = before;']),
  mm(['as-first'], ['const first = rows.length < members.length;', 'const first = false;']),
  mm(['as-first-count'], ['const first = rows.length < members.length;', 'const first = !rows.length;']),
  mm(['as-first-note'], ["${first ? '; the Round 1 record was taken' : ''}", "${'; the Round 1 record was taken'}"]),
  mm(['as-people-unit'], ["ctx.population.filter((x) => (x.company || '') === m)", 'ctx.population']),
  mm(['as-people'], ['if (people.length) {', 'if (true) {']),
  mm(['as-ignore'], ['if (!this.t.tb_round1_marks.some((x) => x.round_id === m.round_id && x.subject_id === m.subject_id)) this.t.tb_round1_marks.push', 'this.t.tb_round1_marks.push']),
  mm(['as-marks'], ['perf_band: row.perf_band, pot_band: row.pot_band,', 'perf_band: row.pot_band, pot_band: row.perf_band,']),
  mm(['as-tb-before-pat'], [S_PAT, ''], ['try {\n    await d.store.begin();\n    for (const m of members) {', 'try {\n    await d.store.begin();\n    ' + S_PAT + '\n    for (const m of members) {']),
  mm(['as-pat-arg'], ['[[company, rawPct]], true)', '[[company, String(pct)]], true)']),
  mm(['as-pat-round-ok'], ['[[company, rawPct]], true)', '[[company, rawPct]], false)']),
  mm(['as-pat-err'], [S_PAT, 'await d.hooks.patSave(me_, period, bg, [[company, rawPct]], true);']),
  mm(['as-pat-raise'], [S_CATCH, '  } catch (e) {\n    throw e;\n  }\n  return [true, `${label}: actual PAT']),
  mm(['as-commit'], ['    await d.store.commit();\n  } catch (e) {\n    await d.store.rollback();\n    throw e;\n  }\n  return [true, `${label}: actual', '  } catch (e) {\n    await d.store.rollback();\n    throw e;\n  }\n  return [true, `${label}: actual']),
  mm(['as-join-rows'], ['d.store.setActual(pid, bg, members,', 'd.store.setActual(pid, bg, [company],']),
  mm(['as-update'], ['curve_after: after,', 'curve_after: before,']),
  mm(['as-actor'], ['actual_set_by: me_.id', 'actual_set_by: 0']),
  mm(['as-remark-stored'], ['actual_remark: remark as string', "actual_remark: ''"]),
  mm(['as-update-period'], ['d.store.setActual(pid, bg, members,', 'd.store.setActual(ctx.cycle_id as number, bg, members,']),
  mm(['as-update-key'], ['d.store.setActual(pid, bg, members,', "d.store.setActual(pid, bg + 'x', members,"]),
  mm(['as-audit'], ["'tb_round_actual'", "'tb_round_x'"]),
  mm(['as-audit-remark', 'op-audit-super', 'rm-audit-super'], LOGP),
  mm(['as-state-same'], ['before === after ?', 'false ?']),
  mm(['as-state-diff'], ['before === after ?', 'true ?']),
  mm(['as-later', 'as-later-keeps'], ['if (!rows.find((x) => x.company === m)) {', 'if (true) {']),
    mm(['as-unit', 'op-unit', 'rm-unit', 'lk-unit'], INUNIT),
  // ---- open
  mm(['op-super'], [O_SUPER, '']),
  mm(['op-super-first'], SWAP_PAIR(O_SUPER, O_MODE)),
  mm(['op-mode'], [O_MODE, '']),
  mm(['op-mode-first'], [O_MODE + '\n  ' + R1, R1 + '\n  ' + O_MODE]),
  mm(['op-remark'], [R1 + '\n  const period = d.env.activePeriod();\n  const cyc', 'const [remark, err] = superBandRemark(remarkIn, storedTextRefusal);\n  const period = d.env.activePeriod();\n  const cyc']),
  mm(['op-period'], [O_NU, O_NU.replace('!period || ', '')]),
  mm(['op-cycle'], [O_NU, O_NU.replace('!cyc || ', '')]),
  mm(['op-st-partial'], ['rows.length === members.length ? roundState(p, rows[0]) : \'none\';\n  if (st !== \'waiting\')', "rows.length > 0 ? roundState(p, rows[0]) : 'none';\n  if (st !== 'waiting')"]),
  mm(['op-st-none'], ['none: `Enter the actual PAT for ${label} first.`,', "none: 'x',"]),
  mm(['op-st-same'], ["same: `${label}'s curve didn't change, so there is no Round 2 to open.`,", "same: 'x',"]),
  mm(['op-st-open'], ['open: `Round 2 is already open for ${label}.`,', "open: 'x',"]),
  mm(['op-st-due'], ['due: `Round 2 is already open for ${label}.`,', "due: 'x',"]),
  mm(['op-st-locked'], ['locked: `Round 2 is done for ${label}.`,', "locked: 'x',"]),
  mm(['op-order-state'], [O_CTX, 'if (roundReleased(p, ctx, members)) return'], ["const st = rows.length === members.length ? roundState(p, rows[0]) : 'none';\n  if (st !== 'waiting') {", "if (!ctx) return [false, cwhy as string];\n  const st = rows.length === members.length ? roundState(p, rows[0]) : 'none';\n  if (st !== 'waiting') {"]),
  mm(['op-ctx'], [O_CTX, 'if (roundReleased(p, ctx, members)) return']),
  mm(['op-released'], [O_REL, 'if (false) return [false, "x"];']),
  mm(['op-locked'], [O_LOCKED, 'if (false) return [false, "x"];']),
  mm(['op-order-released'], SWAP_PAIR(O_REL, O_LOCKED)),
  mm(['op-admin-noseat', 'op-admin-due'], ["if (mode === 'bgceo') {\n    ceos = await round2Seated(d, bg);", 'if (true) {\n    ceos = await round2Seated(d, bg);']),
  mm(['op-seat'], [O_SEAT, '']),
  mm(['op-seat-label'], ['return [false, `${d.env.displayBg(bg) || bg} has nobody in the BG CEO seat: seat someone first, or do', 'return [false, `${bg} has nobody in the BG CEO seat: seat someone first, or do']),
  mm(['op-due-why'], ['if (dwhy) return [false, dwhy];', '']),
  mm(['op-day-fmt'], ['`${Number(iso.slice(8, 10))} ${MON', '`${iso.slice(8, 10)} ${MON']),
  mm(['op-bgceo-words'], [': sent to the BG CEO to lock by', ': sent to BG CEO to lock by']),
  mm(['op-admin-words'], ['`Round 2 is open for ${label}: re-place it on the admin card', '`Round 2 is open for ${label}: re-place it on admin card']),
  mm(['op-members-unlock'], ['await d.store.deleteLocks(pid, bg, members);\n      await d.store.setCleared', 'await d.store.setCleared']),
  mm(['op-members-unlock-only'], ['l.business_group === bg && members.includes(l.company)', 'l.business_group === bg']),
  mm(['op-members-all'], ['await d.store.deleteLocks(pid, bg, members);', 'await d.store.deleteLocks(pid, bg, [company]);']),
  mm(['op-update-members'], ['await d.store.setOpened(pid, bg, members,', 'await d.store.setOpened(pid, bg, [company],']),
  mm(['op-lock-key'], ['l.business_group === bg && members.includes(l.company)', 'members.includes(l.company)']),
  mm(['op-lock-cycle-col'], ['(l.period_id === periodId || l.cycle_id === periodId)', '(l.period_id === periodId)']),
  mm(['op-cleared-zero'], ['let cleared = 0;', 'let cleared = 1;']),
  mm(['op-whole'], ['if ((pm && pm.locked_at) || (pot && pot.locked_at)) {', 'if (false) {']),
  mm(['op-whole-pm'], ['if ((pm && pm.locked_at) || (pot && pot.locked_at)) {', 'if (pot && pot.locked_at) {']),
  mm(['op-whole-pot'], ['if ((pm && pm.locked_at) || (pot && pot.locked_at)) {', 'if (pm && pm.locked_at) {']),
  mm(['op-whole-by-pm-null'], ['(pm && pm.locked_by ? pm.locked_by : pot ? pot.locked_by : null)', '(pm ? pm.locked_by : pot ? pot.locked_by : null)']),
  mm(['op-whole-by-me'], ['|| me_.id;\n        for', '|| null;\n        for']),
  mm(['as-unit-proto'], ['Object.hasOwn(m, bg) && (m[bg] ?? []).includes(company)', '(m[bg] ?? []).includes(company)']),
  mm(['op-whole-others-sorted'], ["x.company as string))].sort().filter((c) => !members", "x.company as string))].filter((c) => !members"]),
  mm(['op-notify-fresh'], ['fresh = roundRowsOf(await snap(d, { periods: [pid] }), pid, bg, members);', 'fresh = rows;']),
  mm(['op-whole-others'], ['.filter((c) => !members.includes(c))', '.filter((c) => members.includes(c))']),
  mm(['op-whole-unitless'], ["(ctx.population.some((x) => !x.company) ? [''] : [])", '[]']),
  mm(['op-whole-ignore'], ['if (this.t.talent_box_bu_locks.some((l) => l.period_id === periodId && l.business_group === bg && l.company === company)) {', 'if (false) {']),
  mm(['op-whole-key'], ['l.business_group === bg && l.company === company)) {', 'l.business_group === bg)) {']),
  mm(['op-whole-tier'], ["s.cycle_id === periodId && s.tier === 'bgceo' && s.scope_key === bg", 's.cycle_id === periodId && s.scope_key === bg'], ["s.cycle_id === cycleId && s.tier === 'bgceo' && s.scope_key === bg", 's.cycle_id === cycleId && s.scope_key === bg']),
  mm(['op-whole-unlock'], ['await d.store.unlockSessions(pid, ctx.cycle_id as number, bg);\n        cleared = 1;', 'cleared = 1;']),
  mm(['op-whole-unlock-cyc'], ['s.cycle_id === cycleId && s.tier', 's.cycle_id === periodId && s.tier']),
  mm(['op-pass-window'], ["(await d.hooks.windowState('tb_bgceo', cyc.id)) === 'closed'", "(await d.hooks.windowState('tb_bgceo', cyc.id)) !== 'closed'"]),
  mm(['op-window-cell'], ["windowState('tb_bgceo', cyc.id)", "windowState('tb_x', cyc.id)"]),
  mm(['op-pass-until'], ['const untilWall = `${dueDay} 23:59:59`;', 'const untilWall = `${dueDay} 23:59:00`;']),
  mm(['op-pass-reason'], ['`Talent Box Round 2: PAT updated for ${label}`', '`PAT updated for ${label}`']),
  mm(['op-pass-reason-label'], ['`Talent Box Round 2: PAT updated for ${label}`', '`Talent Box Round 2: PAT updated for ${company}`']),
  mm(['op-reason-refusal'], ['if (rerr) throw new ValueError(rerr);', '']),
  mm(['op-pass-loop'], ['for (const L of ceos) {', 'for (const L of ceos.slice(0, 1)) {']),
  mm(['op-held-user'], ["lateHeldRows(L.id, 'tb_bgceo'", "lateHeldRows(ceos[0].id, 'tb_bgceo'"]),
  mm(['op-held-per-ceo'], ['await d.store.extendPass(held[0].id, untilUtc);\n            continue;', 'await d.store.extendPass(held[0].id, untilUtc);\n            break;']),
  mm(['op-held-scope'], ["cyc.id, null, [bg]);", 'cyc.id, null, []);']),
  mm(['op-held'], ['if (held.length) { // a pass', 'if (false) { // a pass']),
  mm(['op-held-continue'], ['await d.store.extendPass(held[0].id, untilUtc);\n            continue;', 'await d.store.extendPass(held[0].id, untilUtc);']),
  mm(['op-held-never-shorten'], ['r.id === id && r.until_at < to', 'r.id === id']),
  mm(['op-held-extend'], ['await d.store.extendPass(held[0].id, untilUtc);', '']),
  mm(['op-pass-check'], ["lateCheck(cyc, L, 'tb_bgceo', bg, true)", "lateCheck(cyc, L, 'tb_bgceo', bg, false)"]),
  mm(['op-check-refusal', 'op-check-refusal-late', 'op-check-refusal-whole'], ['if (w) throw new ValueError(w);', '']),
  mm(['op-check-words'], ['if (e instanceof ValueError) return [false, e.message];', "if (e instanceof ValueError) return [false, 'x'];"]),
  mm(['op-pass'], ['untilWall, reason as string, false)', 'untilWall, reason as string, true)']),
  mm(['op-notify-args'], ['d.hooks.notify(me_, bg, fresh, cyc, false)', 'd.hooks.notify(me_, bg, fresh, cyc, true)']),
  mm(['op-notify-raise'], [O_CATCH, '  } catch (e) {\n    if (e instanceof ValueError)']),
  mm(['op-emailed'], ['if (sent.queued) await d.store.setEmailed', 'if (false) await d.store.setEmailed']),
  mm(['op-emailed-zero'], ['if (sent.queued) await d.store.setEmailed', 'if (true) await d.store.setEmailed']),
  mm(['op-emailed-members'], ['d.store.setEmailed(pid, bg, members,', 'd.store.setEmailed(pid, bg, [company],']),
  mm(['op-sent-note'], ['note = `; email to the BG CEO: ${sent.queued} queued, ${sent.skipped} skipped`', 'note = `; email to the BG CEO: ${sent.skipped} queued, ${sent.queued} skipped`']),
  mm(['op-audit-admin'], ["'Group People re-place it on the admin card'", "'x'"]),
  mm(['op-audit-bgceo'], ['`pushed to the BG CEO to lock by ${dueDay}`', '`pushed to the BG CEO to lock by ${dueAt}`']),
  mm(['op-audit-lifted'], ['; the whole group\'s lock was lifted for it', '; lifted']),
  mm(['op-audit-lifted-only-bgceo'], ["${mode === 'bgceo' && fresh.length && fresh[0].cleared_bg_lock ?", '${fresh.length && fresh[0].cleared_bg_lock ?']),
  mm(['op-update'], ['remark: remark as string, due_at: dueAt', "remark: '', due_at: dueAt"]),
  mm(['op-skips-after'], [O_SKIPS, '  if (mode === ']),
  mm(['op-skips-after-commit'], [O_SKIPS, '  if (mode === '], [O_CATCH.replace('  } catch', '    await d.store.commit();\n  } catch'), '    await d.hooks.writeSkips(cyc.id, skips, d.store.inTx());\n' + O_CATCH.replace('  } catch', '    await d.store.commit();\n  } catch')], ),
  mm(['op-no-email-empty'], ['else if (skips.length) msg', 'else if (true) msg']),
  mm(['op-no-email-words'], ['No email went: ${skips[0][2]}', 'No email went: ${skips[0][1]}']),
  mm(['op-queued-over-skips'], ["if (sent.queued) msg += ' Emailed the BG CEO.';\n  else if", "if (sent.queued) msg += ' Emailed the BG CEO.';\n  if"]),
  // ---- remind
  mm(['rm-super'], ["if (!isSuper(me)) return [false, 'Only the super admin sends the reminder.'];", '']),
  mm(['rm-period'], [R_NU, R_NU.replace('!period || ', '')]),
  mm(['rm-cycle'], [R_NU, R_NU.replace('!cyc || ', '')]),
    mm(['rm-mode'], ["rows.some((r) => r.mode !== 'bgceo') ||", 'false ||']),
  mm(['rm-mode-any'], ["rows.some((r) => r.mode !== 'bgceo')", "rows[0].mode !== 'bgceo'"]),
  mm(['rm-state-open'], ["|| roundState(p, rows[0]) !== 'open') return [false, `${label} has no Round 2 waiting", ') return [false, `${label} has no Round 2 waiting']),
  mm(['rm-label'], ['const label = roundLabel(p, bg, grp.lead);\n  const rows = roundRowsOf(p, pid, bg, grp.members);', 'const label = roundLabel(p, bg, company);\n  const rows = roundRowsOf(p, pid, bg, grp.members);']),
  mm(['rm-seat'], ['if (!(await round2Seated(d, bg)).length) return [false, `${d.env.displayBg(bg) || bg} has nobody in the BG CEO seat: seat someone first.`];', '']),
  mm(['rm-notify-reminder'], ['d.hooks.notify(me_, bg, rows, cyc, true)', 'd.hooks.notify(me_, bg, rows, cyc, false)']),
  mm(['rm-notify-rows'], ['d.hooks.notify(me_, bg, rows, cyc, true)', 'd.hooks.notify(me_, bg, rows.slice(0, 1), cyc, true)']),
  mm(['rm-update'], ['d.store.setReminded(pid, bg, grp.members', 'd.store.setEmailed(pid, bg, grp.members']),
  mm(['rm-members'], ['d.store.setReminded(pid, bg, grp.members', 'd.store.setReminded(pid, bg, [company]']),
  mm(['rm-audit'], ["'tb_round_remind'", "'tb_round_x'"]),
  mm(['rm-audit-counts'], ['Round 2 reminder to the BG CEO: ${sent.queued} queued, ${sent.skipped} skipped', 'Round 2 reminder to the BG CEO: ${sent.skipped} queued, ${sent.queued} skipped']),
  mm(['rm-ok'], ['if (sent.queued) return [true, `Reminder sent', 'if (!sent.queued) return [true, `Reminder sent']),
  mm(['rm-fail-words'], ["skips[0][2] : 'nobody to send to'", "skips[0][1] : 'nobody to send to'"]),
  mm(['rm-fail-empty'], ["'nobody to send to'", "'x'"]),
  mm(['rm-fail-update'], ['await d.store.setReminded(pid, bg, grp.members, nowUtc(d));', 'if (sent.queued) await d.store.setReminded(pid, bg, grp.members, nowUtc(d));']),
  mm(['rm-raise'], ['    await d.store.rollback();\n    throw e;\n  }\n  await d.hooks.writeSkips(cyc.id, skips, d.store.inTx());\n  if (sent.queued) return', '    throw e;\n  }\n  await d.hooks.writeSkips(cyc.id, skips, d.store.inTx());\n  if (sent.queued) return']),
  mm(['rm-skips-after-commit'], [R_REMOVE_SKIPS, '  if (sent.queued) return [true,'], ["skipped`);\n    await d.store.commit();\n  } catch (e) {\n    await d.store.rollback();\n    throw e;\n  }", "skipped`);\n    await d.hooks.writeSkips(cyc.id, skips, d.store.inTx());\n    await d.store.commit();\n  } catch (e) {\n    await d.store.rollback();\n    throw e;\n  }"]),
  // ---- lock
  mm(['lk-super'], ["if (!isSuper(me)) return [false, 'Only the super admin locks Round 2.'];", '']),
  mm(['lk-period'], [L_NU, L_NU.replace('!period || ', '')]),
  mm(['lk-locked'], [L_LOCKEDST, 'if (false) return [false, "x"];']),
  mm(['lk-none'], ["if (st !== 'open' && st !== 'due') return [false, `${label} has no open Round 2 to lock.`];", 'if (false) return [false, "x"];']),
  mm(['lk-none-state'], ["if (st !== 'open' && st !== 'due') return", "if (st !== 'open' && st !== 'due' && st !== 'waiting' && st !== 'same') return"]),
  mm(['lk-partial'], ["const st = rows.length && rows.length === members.length ? roundState(p, rows[0]) : 'none';\n  if (st === 'locked')", "const st = rows.length ? roundState(p, rows[0]) : 'none';\n  if (st === 'locked')"]),
  mm(['lk-with-ceo'], [L_BGCEO, 'if (false) return [false, "x"];']),
  mm(['lk-ok'], ["rows[0].mode === 'bgceo' && st === 'open') return [false, `${label} is with", "st === 'open') return [false, `${label} is with"]),
  mm(['lk-due-ok'], ["rows[0].mode === 'bgceo' && st === 'open') return [false, `${label} is with", "rows[0].mode === 'bgceo') return [false, `${label} is with"]),
  mm(['lk-with-ceo-day'], ["split(',')[0]}: they lock it", "split(',')[1]}: they lock it"]),
  mm(['lk-ctx'], [L_CTX, '  // asked as the one locking']),
  mm(['lk-order-ctx'], [L_CTX, '  // asked as the one locking'], [L_LOCKEDST, "if (!ctx) return [false, cwhy as string];\n  " + L_LOCKEDST]),
  mm(['lk-order-limit'], ['\n  ' + L_LIM, ''], [L_BGCEO, L_LIM + '\n  ' + L_BGCEO]),
  mm(['lk-limit'], ['if (lim) return [false, lim];', '']),
  mm(['lk-limit-tier'], ["isSuper(me) ? 'super' : 'bgceo', ctx, [lead]", "'bgceo', ctx, [lead]"]),
  mm(['lk-limit-units'], ["'bgceo', ctx, [lead]);", "'bgceo', ctx, [company]);"]),
  mm(['lk-lead'], ['lockUnitCore(adminOf(me), ctx, lead,', 'lockUnitCore(adminOf(me), ctx, company,']),
  mm(['lk-core-args'], ['`; Round 2 locked by Group People${', '`; Round 2 locked${']),
  mm(['lk-note-remark'], ["const rr = rows[0].remark || '';", "const rr = '';"]),
  mm(['lk-note-none'], ["${rr && !(d.env.superRemark() ?? '').includes(rr) ?", '${true ?']),
  mm(['lk-note-dup'], ["${rr && !(d.env.superRemark() ?? '').includes(rr) ?", '${rr ?']),
  mm(['lk-note-other'], ["${rr && !(d.env.superRemark() ?? '').includes(rr) ?", '${rr && false ?']),
  mm(['lk-whole'], ["${res.whole ? ' Every business unit is locked.' : ''}", "${!res.whole ? ' Every business unit is locked.' : ''}"]),
  mm(['lk-ok-words'], ['`Round 2 is locked for ${label}.', '`Round 2 locked for ${label}.']),
];

const EQUIVALENT: Equiv[] = [
  { tags: ['rm-rows'], m: [['if (!rows.length || rows.some', 'if (rows.some']],
    why: 'with no rows, roundState(p, undefined) is none, never open, so the open check refuses with the same words; Python needed the guard only because rows[0] raised there' },
];
const EQUIVALENT_ARMS: Equiv[] = [];

const TAGS = [...new Set(CASES.flatMap((c) => c.guards))].sort();
const FLAT = HAND.flatMap((h, i) => h.tags.map((tag) => [`${tag} #${i}`, tag, h] as const));

function build(h: Mut): W {
  const over: Record<string, unknown> = { './source-screen': STUB_SCREEN };
  if (h.move) over['./yearend-talent-move-model'] = loadAny('yearend-talent-move-model.ts', h.move);
  if (h.curve) over['./source-rules'] = { ...srules, curveKeyForPct: h.curve };
  return loadAny(WRITE, h.m, over) as unknown as W;
}
async function differs(b: W, tag: string): Promise<boolean> {
  for (const c of CASES.filter((x) => x.guards.includes(tag))) {
    let got: unknown;
    try { got = await run(c, b); } catch { return true; }
    if (JSON.stringify(got) !== JSON.stringify(EXPECTED.get(c.id))) return true;
  }
  return false;
}

describe('Year-End slice 3b-2 part B: every guard tag is falsified in TypeScript', () => {
  it('there are 206 guard tags', () => { expect(TAGS).toHaveLength(206); });
  it('every tag has a killed mutant or an equivalent, never both, and nothing else is named', () => {
    const hand = new Set(HAND.flatMap((h) => h.tags));
    const eq = new Set(EQUIVALENT.flatMap((e) => e.tags));
    expect(TAGS.filter((t) => !hand.has(t) && !eq.has(t))).toEqual([]);
    expect([...hand].filter((t) => eq.has(t))).toEqual([]);
    expect([...hand, ...eq].filter((t) => !TAGS.includes(t))).toEqual([]);
    for (const a of EQUIVALENT_ARMS) for (const t of a.tags) expect(hand.has(t), `${t} arm needs a killed mutant`).toBe(true);
  });
  it('the unmutated source passes through the same loader', async () => {
    const b = build({ tags: [], m: [] });
    for (const c of CASES) expect(await run(c, b)).toEqual(EXPECTED.get(c.id));
  });
  it.each(FLAT)('without %s a case tagged with it fails', async (_n, tag, h) => {
    expect(await differs(build(h), tag)).toBe(true);
  }, 30000);
  it.each([...EQUIVALENT, ...EQUIVALENT_ARMS].map((e) => [`${e.tags.join(',')}: ${e.why.slice(0, 60)}`, e] as const))('equivalent: %s', async (_n, e) => {
    const b = build(e);
    for (const c of CASES) expect(await run(c, b), c.id).toEqual(EXPECTED.get(c.id));
  }, 60000);
});
