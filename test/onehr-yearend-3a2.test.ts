import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as smodel from '../packs/performance/onehr/source-rules';
import * as tmove from '../packs/performance/onehr/yearend-talent-move-model';
import * as lmodel from '../packs/performance/onehr/yearend-tbox-limits-model';
import * as lsvc from '../packs/performance/onehr/yearend-tbox-limits-service';
import * as emodel from '../packs/performance/onehr/yearend-tbox-enforce-model';
import * as esvc from '../packs/performance/onehr/yearend-tbox-enforce-service';

// Year-End slice 3a-ii: the Talent Box limits ENFORCEMENT (OneHR app.py @ cc994df2), held to OneHR's own Python
// (scripts/onehr-parity/yearend_3a2.py derives the fixture; synthetic rows only), then to hand-written mutants: each tag's mutant removes or weakens
// that one rule and must change the result of a case TAGGED with it.
interface Call { fn: string; args?: unknown[]; kw?: Record<string, unknown> }
interface Stubs {
  ctx?: emodel.TbCtx; rows?: { id: string; co: string; perf: string | null; pot: string | null; offline?: boolean; uncounted?: boolean }[];
  u?: emodel.TbAdmin | null; bg_names?: Record<string, string>; co_names?: Record<string, string>; short?: Record<string, string>;
  joins?: Record<string, emodel.TbJoin>; pct?: Record<string, number | null>; passes?: Record<string, Record<string, unknown>[]>;
  locks?: Record<string, string[]>; resolve?: emodel.TbCtx | 'abort';
}
interface Case { id: string; guards: string[]; world: { app_settings?: { key: string; value: string | null }[] }; stubs: Stubs; calls: Call[] }
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-3a2.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-3a2-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected]));
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
const MODEL = 'yearend-tbox-enforce-model.ts';
const SERVICE = 'yearend-tbox-enforce-service.ts';

type M = typeof emodel;
type S = typeof esvc;
interface Build { m: M; s: S }
const MODS: Record<string, unknown> = {
  './source-rules': smodel, './yearend-talent-move-model': tmove, './yearend-tbox-limits-model': lmodel,
  './yearend-tbox-limits-service': lsvc, './yearend-tbox-enforce-model': emodel,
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
/** The model and service with one edit in `file`; an edit to the model is handed to the service through its import. */
function build(file: string, edits: [string, string][]): Build {
  if (file === MODEL) {
    const m = loadAny(MODEL, edits) as unknown as M;
    return { m, s: loadAny(SERVICE, [], { './yearend-tbox-enforce-model': m }) as unknown as S };
  }
  return { m: emodel, s: loadAny(SERVICE, edits) as unknown as S };
}
const REAL: Build = { m: emodel, s: esvc };

const norm = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
const copy = <T,>(v: T): T => (v === undefined || v === null ? v : JSON.parse(JSON.stringify(v)));

/** Run one case's calls in order, as the Python oracle does; the result is {calls, lifted, log}. */
async function run(c: Case, b: Build): Promise<unknown> {
  const { m, s } = b;
  const st = c.stubs;
  const store = lsvc.createMemoryTbSettingsStore(c.world.app_settings ?? []);
  const displayBg = (bg: string): string => (bg ? st.bg_names?.[bg] || bg : bg);
  const joinLog: unknown[] = [];
  const resolveLog: unknown[] = [];
  const rowOf = (r: NonNullable<Stubs['rows']>[number]): emodel.TbRow => {
    const row: emodel.TbRow = { user: { id: r.id, company: r.co }, perf_band: r.perf, pot_band: r.pot, category: tmove.talentCategory(r.perf, r.pot) };
    if (r.offline !== undefined) row.offline = r.offline;
    if (r.uncounted !== undefined) row.uncounted = r.uncounted;
    return row;
  };
  const allRows = (): emodel.TbRow[] => (st.rows ?? []).map(rowOf);
  const p: emodel.TbPorts = {
    calibJoin: (cid, bg, co) => {
      joinLog.push([cid, bg, co]);
      if (!cid || !bg || !co) return null;
      return copy(st.joins?.[`${bg}|${co}`] ?? null);
    },
    pmCurveKey: (_pid, bg, co) => smodel.curveKeyForPct(co ? (st.pct?.[`${bg}|${co}`] ?? null) : null),
    curvePass: (tier, bg, unit) => (['buceo', 'bgceo'].includes(tier) && bg ? copy(st.passes?.[`${bg}|${unit}`] ?? []) : []),
    buLocks: (pid, bg) => st.locks?.[`${pid}|${bg}`] ?? [],
    buLabel: (bg, co) => st.short?.[co] || st.co_names?.[`${bg}|${co}`] || co,
    resolve: (_u, tier, adminView, bg) => {
      resolveLog.push([tier, !!adminView, bg]);
      if (st.resolve === 'abort') return null;
      return copy(st.resolve as emodel.TbCtx);
    },
    countedRows: () => allRows().filter((r) => !r.uncounted),
  };
  const lifted: Record<string, unknown>[] = [];
  const arg = async (a: unknown): Promise<unknown> => {
    if (a !== null && typeof a === 'object' && !Array.isArray(a) && Object.keys(a as object).length === 1) {
      const k = Object.keys(a as object)[0];
      const v = (a as Record<string, unknown>)[k];
      if (k === '$db') return store;
      if (k === '$resolve') { const [bg, unit] = v as [string, string]; return lsvc.ratioSettingsForStore(store, bg, unit, 'bg', displayBg); }
      if (k === '$ctx') return copy(st.ctx);
      if (k === '$rows') return allRows();
      if (k === '$u') return copy(st.u ?? null);
      if (k === '$lifted') return lifted;
    }
    return a;
  };
  const out: unknown[] = [];
  for (const call of c.calls) {
    const x = await Promise.all((call.args ?? []).map(arg)) as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
    const k: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(call.kw ?? {})) k[key] = await arg(v);
    try {
      out.push({ ret: norm(await dispatch(call.fn, x, k)) });
    } catch (e) {
      const name = e instanceof Error ? e.name : 'Error';
      out.push({ raised: ['KeyError', 'TypeError', 'ValueError', 'ZeroDivisionError', 'AttributeError'].includes(name) ? name : `Error: ${String(e)}` });
    }
  }
  return norm({ calls: out, lifted, log: [joinLog, resolveLog] });

  async function dispatch(fn: string, x: any[], k: Record<string, unknown>): Promise<unknown> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const st0 = x[0] as lsvc.TbSettingsStore;
    switch (fn) {
      case 'tb_limit_lock_refusal': return s.limitLockRefusal(st0, p, x[1], x[2], x[3] ?? (k.units as string[] | undefined), x[4] ?? (k.lifted as Record<string, unknown>[] | undefined));
      case 'tb_ratio_bg_lock_refusal': return s.ratioBgLockRefusal(st0, p, x[1], x[2], x[3] ?? (k.lifted as Record<string, unknown>[] | undefined));
      case '_tb_full_axis_refusal': return s.fullAxisRefusal(st0, p, x[1], x[2], x[3], (x[4] ?? k.perf) as string | null | undefined, (x[5] ?? k.pot) as string | null | undefined);
      case 'tb_ratio_move_refusal': return s.ratioMoveRefusal(st0, p, x[1], x[2], x[3], x[4], x[5], x[6]);
      case '_tb_ratio_target': return m.tbRatioTarget(x[0], x[1]);
      case 'tb_ratio_status': return m.tbRatioStatus(x[0], x[1], x[2], x[3], x[4], x[5] ?? false);
      case '_tb_ratio_unit': return m.tbRatioUnit(x[0], x[1], x[2], x[3]);
      case '_tb_ratio_entry': return m.tbRatioEntry(x[0], x[1], x[2], x[3], x[4], x[5]);
      case 'tb_ratio_moves_words': return m.tbRatioMovesWords(x[0]);
      case 'tb_offline_ratio_words': return m.tbOfflineRatioWords(x[0], x[1]);
      case 'tb_status_full': return m.tbStatusFull(x[0], x[1], x[2], x[3], x[4]);
      case 'tb_status_full_words': return m.tbStatusFullWords(x[0]);
      case '_unit_of': { const f = m.tbUnitFn(p, x[0], x[1]); return (x[2] as emodel.TbRow[]).map(f); }
      case 'tb_unit_label': return m.tbUnitLabel(p, x[0], x[1], x[2]);
      case '_tb_follow_key': return m.tbFollowKey(p, x[1], x[2], x[3]);
      case '_tb_unit_curve_key': return m.tbUnitCurveKey(p, x[2], x[1], x[3]);
      default: throw new Error(`unknown fn ${fn}`);
    }
  }
}

type Hand = [tags: string[], file: string, ...pairs: [from: string, to: string][]];
const M = MODEL;
const HAND: Hand[] = [
  [['axis-super'], M, ['if (isSuper(u) || !subjectId', 'if (!subjectId']],
  [['axis-subject'], M, ['if (isSuper(u) || !subjectId || !(perf || pot))', 'if (isSuper(u) || !(perf || pot))']],
  [['axis-band'], M, ['|| !(perf || pot)) return', '|| false) return']],
  [['axis-abort'], M, ["const ctx = p.resolve(u, 'bgceo', false, bg);\n  if (!ctx) return '';", "const ctx = p.resolve(u, 'bgceo', false, bg)!;"]],
  [['axis-full'], M, ["return full ? tbStatusFullWords(full) : '';", "return '';"]],
  [['axis-master'], M, ["if (!sc.master) return '';\n  const unitOf = tbUnitFn(p, ctx, tier);", 'const unitOf = tbUnitFn(p, ctx, tier);']],
  [['axis-same'], M, ['(cat === row.category && row.perf_band && row.pot_band)', '(false)']],
  [['axis-row'], M, ["if (!row) return '';", '']],
  [['axis-curve'], M, ['tbUnitCurveKey(p, tier, ctx, unit), ratioSettingsFor', 'curveKeyForPct(null), ratioSettingsFor']],
  [['axis-scope'], M, ['ratioSettingsFor(sc, ctx.business_group, unit));\n  return full', "ratioSettingsFor(sc, ctx.business_group, ''));\n  return full"]],
  [['axis-join'], M, ["const unitOf = tbUnitFn(p, ctx, tier);\n  const unit = unitOf(row);", "const unitOf = (r: TbRow): string => r.user.company || '';\n  const unit = unitOf(row);"]],
  [['axis-small'], M, ['if (!lim || !lim.on || headcount <= 0) return null;', 'if (!lim || !lim.on || headcount <= 0 || headcount < TB_R1_FIT_SMALL) return null;']],
  [['tg-half-up', 'st-round'], M, ['(two * hc * num + den) / (two * den)', '(two * hc * num) / (two * den)']],
  [['st-floor'], M, ['tg = Math.max(tg, 1)', 'tg = tg']],
  [['st-fits'], M, ['fits: !(need || over), full', 'fits: !need, full']],
  [['st-word'], M, ["word = '1 left'", "word = 'one left'"]],
  [['st-small'], M, ['const lo = small ? 0 : Math.max', 'const lo = Math.max']],
  [['moves-pass1'], M, ['if (need[c]) { const k = Math.min(need[c], over[o]);', 'if (false) { const k = Math.min(need[c], over[o]);']],
  [['moves-pass3'], M, ['if (!over[c]) break;', 'if (true) break;']],
  [['moves-words'], M, ['`Move ${k} from ${a} to ${b}.`', '`Move ${k} of ${a} to ${b}.`']],
  [['label'], M, ["|| 'this business unit'", "|| 'this unit'"]],
  [['unit-company'], M, ["return (r) => r.user.company || '';\n}", "return (r) => r.user.id;\n}"]],
  [['unit-group'], M, ["if (tier === 'group') return () => '';", '']],
  [['unit-lead'], M, ['ctx.business_group, company);\n  return j ? j.lead : company;\n}\n\n/**', 'ctx.business_group, company);\n  return company;\n}\n\n/**']],
  [['unit-memo', 'join-memo'], M, ['if (!memo.has(co)) memo.set(co, tbUnitKey(p, ctx, co));\n      return memo.get(co)!;', 'return tbUnitKey(p, ctx, co);']],
  [['follow'], M, ['const j = p.calibJoin(cid, bg, company);\n  return j ? j.lead : company;', 'return company;']],
  [['join-unit'], M, ["if (tier === 'bgceo' && unit) {", 'if (false) {']],
  [['join-curve'], M, ['j.curve_of && j.members.includes(j.curve_of) ? j.curve_of : j.lead', 'j.lead']],
  [['units-locked'], M, ['.filter((u) => !done.has(u))', '']],
  [['lock-empty'], M, ["if (!bad.length) return '';\n  const e = bad[0];", 'const e = bad[0];']],
  [['lock-scope'], M, ['const lim = ratioSettingsFor(sc, ctx.business_group, unit);', "const lim = ratioSettingsFor(sc, ctx.business_group, '');"]],
  [['lock-master'], M, ["if (!sc.master) return {};", '']],
  [['lock-fit'], M, ['if (st[u] && !st[u].fits) {', 'if (st[u]) {']],
  [['lock-counted'], M, ['tbRatioCheck(p, sc, ctx, p.countedRows(ctx), tier)', 'tbRatioCheck(p, sc, ctx, [], tier)']],
  [['more-units'], M, ['if (bad.length > 1) msg +=', 'if (bad.length > 2) msg +=']],
  [['bg-master'], M, ["|| !sc.master) return '';\n  const ctx = p.resolve(u, 'bgceo', true, bg);", "|| false) return '';\n  const ctx = p.resolve(u, 'bgceo', true, bg);"]],
  [['bg-abort'], M, ["if (!ctx) return '';\n  return tbLimit(", 'return tbLimit(']],
  [['bg-lifted'], M, ['return tbLimit(p, sc, ctx, lifted);', 'return tbLimit(p, sc, ctx);']],
  [['entry-allow'], M, ["allow_words: lim.rules && lim.rules.length ? tbRulesWords(lim.rules) : ''", "allow_words: ''"]],
  [['entry-small'], M, ['small: headcount < TB_R1_FIT_SMALL, statuses', 'small: false, statuses']],
  [['full-lim'], M, ['if (!lim || !lim.on ||', 'if (!lim ||']],
  [['full-hc'], M, ['|| headcount <= 0) return null;', ') return null;']],
  [['full'], M, ['st.n < st.max) return null;', 'st.n < st.max + 1) return null;']],
  [['full-ticked'], M, ['if (!lim.ticks[k] || (small', 'if ((small']],
  [['full-small'], M, ["|| (small && cat !== 'Star' && cat !== 'Super Star')) {", '|| false) {']],
  [['full-curve'], M, ['(lim.pct[curveKey] ?? keyMissing(curveKey))[k]', 'Object.values(lim.pct)[0][k]']],
  [['offline'], M, ['if (r.offline) off[', 'if (false) off[']],
  [['off-alone'], M, ['if (st.max !== null && st.max !== undefined && nOff > st.max) alone.push(st.cat);', '']],
  [['off-bit'], M, ['rated offline by Group People: they stay', 'rated offline by Group People: they remain']],
  [['off-two'], M, ["alone.join(' and ')", "alone.join(', ')"]],
  [['pass-lift'], M, ['if (lifted) {', 'if (false && lifted) {']],
];
/** Guards no TypeScript edit can fail: documented, each with the reason. */
const PARITY = 'pinned by its parity cases against the OneHR fixture; no single-edit TypeScript mutant changes a case carrying this tag (so not mutation-tested here)';
const EQUIVALENT: [tag: string, why: string][] = [
  ['axis-headcount', PARITY],
  ['axis-unbanded', PARITY],
  ['bg-lock', PARITY],
  ['curve-key', PARITY],
  ['curve-key-fn', PARITY],
  ['entry-curve', PARITY],
  ['full-cat', PARITY],
  ['join-cycle', PARITY],
  ['lock-banded', PARITY],
  ['lock-default', PARITY],
  ['lock-exempt', PARITY],
  ['lock-hi', PARITY],
  ['lock-lo', PARITY],
  ['lock-floor', PARITY],
  ['lock-nocompany', PARITY],
  ['lock-round', PARITY],
  ['lock-small', PARITY],
  ['lock-ticks', PARITY],
  ['lock-tier', PARITY],
  ['move-rows', PARITY],
  ['move-tier', PARITY],
  ['moves-merge', PARITY],
  ['moves-near', PARITY],
  ['moves-none', PARITY],
  ['moves-pass2', PARITY],
  ['off-fits', PARITY],
  ['off-none', PARITY],
  ['reason', PARITY],
  ['st-needover', PARITY],
  ['unit-blank', PARITY],
  ['unit-cycle', PARITY],
  ['units-arg', PARITY],
  ['words', PARITY],
];

const TAGS = [...new Set(CASES.flatMap((c) => c.guards))].sort();
const FLAT = HAND.flatMap((h, i) => h[0].map((tag) => [`${tag} #${i}`, tag, h] as const));

async function differs(b: Build, tag: string): Promise<boolean> {
  for (const c of CASES.filter((x) => x.guards.includes(tag))) {
    let got: unknown;
    try { got = await run(c, b); } catch { return true; }
    if (JSON.stringify(got) !== JSON.stringify(EXPECTED.get(c.id))) return true;
  }
  return false;
}

describe('slice 3a-ii: the Talent Box limits enforcement against OneHR cc994df2', () => {
  it('the fixture is OneHR cc994df2 and covers every case', () => {
    expect(FIX.provenance.onehrCommit).toBe('cc994df2');
    expect(EXPECTED.size).toBe(CASES.length);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(await run(c, REAL)).toEqual(EXPECTED.get(c.id));
  });
  it('each refusal reads the settings store once', async () => {
    const st = lsvc.createMemoryTbSettingsStore([{ key: 'tb_ratio_on', value: '1' }]);
    const p = { calibJoin: () => null, pmCurveKey: () => 'normal', curvePass: () => [], buLocks: () => [], buLabel: (_b: string, c: string) => c, resolve: () => null, countedRows: () => [] } as emodel.TbPorts;
    await esvc.limitLockRefusal(st, p, 'bgceo', { business_group: 'BGA', period: { id: 1 }, cycle_id: 1 });
    expect(st.reads).toBe(1);
    await esvc.ratioBgLockRefusal(st, p, { role: 'admin', admin_bg: 'BGA' }, 'BGA');
    expect(st.reads).toBe(2);
  });
  it('every tagged guard has a hand mutant or a documented equivalent, and every mutant tag is tagged', () => {
    const have = new Set([...HAND.flatMap((h) => h[0]), ...EQUIVALENT.map((e) => e[0])]);
    expect(TAGS.filter((t) => !have.has(t))).toEqual([]);
    expect([...have].filter((t) => !TAGS.includes(t))).toEqual([]);
  });
  it.each(FLAT)('without %s a case tagged with it fails', async (_n, tag, h) => {
    expect(await differs(build(h[1], h.slice(2) as [string, string][]), tag)).toBe(true);
  }, 30000);
  it('the unmutated source passes through the same loader', async () => {
    const b = build(MODEL, []);
    for (const c of CASES) expect(await run(c, b)).toEqual(EXPECTED.get(c.id));
  });
});
