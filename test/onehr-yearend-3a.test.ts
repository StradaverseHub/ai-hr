import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as tmodel from '../packs/performance/onehr/yearend-tbox-limits-model';
import * as tsvc from '../packs/performance/onehr/yearend-tbox-limits-service';

// Year-End slice 3a-i: the Talent Box limit SETTINGS (OneHR app.py @ cc994df2: the scopes read, the allowance table, the card's POST parse,
// the audit words and the app_settings writers), held to OneHR's own Python (scripts/onehr-parity/yearend_3a.py derives the fixture; synthetic
// rows only), then to hand-written mutants: each tag's mutant removes or weakens that one rule and must fail a case TAGGED with it.
interface Call { fn: string; args?: unknown[]; kw?: Record<string, unknown> }
interface Case {
  id: string; guards: string[]; world: { app_settings?: { key: string; value: string | null }[] };
  stubs: { bg_names?: Record<string, string>; co_names?: Record<string, string> }; calls: Call[];
}
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-3a.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-3a-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, unknown>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected]));
const ROOT = join(__dirname, '..', 'packs', 'performance', 'onehr');
const MODEL = 'yearend-tbox-limits-model.ts';
const SERVICE = 'yearend-tbox-limits-service.ts';

type M = typeof tmodel;
type S = typeof tsvc;
interface Build { m: M; s: S }
const MODS: Record<string, unknown> = { './yearend-tbox-limits-model': tmodel };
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
    return { m, s: loadAny(SERVICE, [], { './yearend-tbox-limits-model': m }) as unknown as S };
  }
  return { m: tmodel, s: loadAny(SERVICE, edits) as unknown as S };
}
const REAL: Build = { m: tmodel, s: tsvc };

const norm = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
function rowShown(r: { key: string; value: string | null }): { key: string; value: unknown } {
  const v = r.value;
  if (typeof v === 'string' && v.startsWith('{')) {
    try { return { key: r.key, value: JSON.parse(v) }; } catch { /* shown as stored */ }
  }
  return { key: r.key, value: v };
}

/** Run one case's calls in order against one world, as the Python oracle does; the result is {calls, settings}. */
async function run(c: Case, b: Build): Promise<unknown> {
  const { m, s } = b;
  const store = s.createMemoryTbSettingsStore(c.world.app_settings ?? []);
  const names = {
    bg: (bg: string) => c.stubs.bg_names?.[bg] ?? null,
    company: (bg: string, co: string) => c.stubs.co_names?.[`${bg}|${co}`] ?? null,
  };
  const displayBg = (bg: string): string => (bg ? names.bg(bg) || bg : bg);
  const arg = async (a: unknown): Promise<unknown> => {
    if (a !== null && typeof a === 'object' && !Array.isArray(a) && Object.keys(a as object).length === 1) {
      const k = Object.keys(a as object)[0];
      const v = (a as Record<string, unknown>)[k];
      if (k === '$db') return store;
      if (k === '$scopes') return s.ratioScopes(store);
      if (k === '$gscopes') return s.ratioScopes(store, 'gradeh');
      if (k === '$resolve') { const [bg, unit] = v as [string, string]; return s.ratioSettingsForStore(store, bg, unit, 'bg', displayBg); }
      if (k === '$form') return v;
    }
    return a;
  };
  const out: unknown[] = [];
  for (const call of c.calls) {
    const a = await Promise.all((call.args ?? []).map(arg));
    const kw: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(call.kw ?? {})) kw[k] = await arg(v);
    const kind = (kw.kind as 'bg' | 'gradeh' | undefined) ?? 'bg';
    try {
      const ret = await dispatch(call.fn, a, kw, kind);
      out.push({ ret: norm(ret) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      out.push({ raised: msg.startsWith('KeyError') ? 'KeyError' : `Error: ${msg}` });
    }
  }
  return norm({ calls: out, settings: store.dump().map(rowShown) });

  async function dispatch(fn: string, x: any[], k: Record<string, unknown>, kd: 'bg' | 'gradeh'): Promise<unknown> { // eslint-disable-line @typescript-eslint/no-explicit-any
    switch (fn) {
      case '_tb_limit_figure': return m.limitFigure(x[0], x[1], (k.zero_ok as boolean | undefined) ?? false);
      case '_tb_allow_pct_ok': return m.tbAllowPctOk(x[0]);
      case '_tb_ratio_pct_ok': return m.tbRatioPctOk(x[0]);
      case '_tb_pct_ok': return m.tbPctOk(x[0]);
      case '_tb_allow_of': return m.tbAllowOf(x[0]);
      case '_tb_rules_norm': return m.tbRulesNorm(x[0]);
      case '_tb_rules_problem': return m.tbRulesProblem(x[0]);
      case 'tb_rules_allow': return m.tbRulesAllow(x[0], x[1]);
      case 'tb_rules_words': return m.tbRulesWords(x[0]);
      case 'talent_move_allowance': return m.talentMoveAllowance(x[0], x[1]);
      case 'get_talent_move_cap': return m.getTalentMoveCap();
      case '_tb_rules_from_pct': return m.tbRulesFromPct(x[0]);
      case '_tb_scope_norm': return m.tbScopeNorm(x[0]);
      case '_tb_ratio_scopes': return s.ratioScopes(store, (x[1] as 'bg' | 'gradeh' | undefined) ?? kd);
      case 'tb_ratio_settings_for':
        return k.scopes ? m.ratioSettingsFor(k.scopes as ReturnType<M['ratioScopesFrom']>, x[1], x[2], displayBg) : s.ratioSettingsForStore(store, x[1], x[2], 'bg', displayBg);
      case 'get_tb_limits': return s.getTbLimits(store);
      case 'tb_ratio_allowance': return m.ratioAllowance(x[0], x[1], x[2]);
      case 'set_tb_limits': return s.setTbLimits(store, x[0], x[1], x[2], x[3], kd);
      case 'set_tb_master': return s.setTbMaster(store, x[0], kd);
      case 'set_tb_ratio_scope': return s.setTbRatioScope(store, x[0], x[1], x[2], x[3], x[4], kd);
      case 'clear_tb_ratio_scope': return s.clearTbRatioScope(store, x[0], x[1] ?? '', kd);
      case '_tb_limits_parse': return m.limitsParse(x[0], x[1], kd);
      case '_tb_scope_words': return m.scopeWords(x[0], x[1], names);
      case '_tb_scope_diff': return m.scopeDiff(x[0], x[1]);
      case '_tb_limits_changes': return m.limitsChanges(x[0], x[1]);
      default: throw new Error(`unknown fn ${fn}`);
    }
  }
}


type Hand = [tags: string[], file: string, ...pairs: [from: string, to: string][]];
const RULES_BLOCK = "  const rules = tbRulesNorm(cut(get('tb_rules') || '', 4000));\n  if (rules === null) return [null, 'The allowance rules must be whole numbers: people from, to (blank on the last), and the allowance.'];\n  const why = tbRulesProblem(rules);\n  if (why) return [null, why];\n";
const SAVE_RET = "  return [{ op: 'save', bg, unit, on, ticks, pct, rules }, null];";
const NUM_LINE = "if (typeof x !== 'number' || !Number.isInteger(x)) return null;";
const M = MODEL;
const S = SERVICE;
const HAND: Hand[] = [
  // _tb_limit_figure
  [['fig-blank'], M, ['const d = parseDecimal(s);', "if (s === '') return [0, null];\n  const d = parseDecimal(s);"]],
  [['fig-comma'], M, [".trim().replace(/,/g, '');", '.trim();']],
  [['fig-decimals'], M, ['if (!decTwoPlaces(d)) return', 'if (false) return']],
  [['fig-finite'], M, ["d === 'nonfinite' ||", "d === 'nonfinite' && false ||"]],
  [['fig-neg'], M, ['if (!(zero ? zeroOk : !d.neg)) return false;', 'if (!(zero ? zeroOk : true)) return false;']],
  [['fig-number'], M, [' must be a number.', ' must be numeric.']],
  [['fig-ok'], M, ["return [Number(`${d.neg ? '-' : ''}${d.n}e${d.e}`), null];", "return [Math.round(Number(`${d.neg ? '-' : ''}${d.n}e${d.e}`)), null];"]],
  [['fig-upper'], M, ['d.n <= B100 * pow10(Number(-d.e))', 'd.n <= B100 * BigInt(10) * pow10(Number(-d.e))']],
  [['fig-zero'], M, ['if (!(zero ? zeroOk : !d.neg)) return false;', 'if (!(zero ? true : !d.neg)) return false;']],
  [['fig-zero-ok'], M, ['if (!(zero ? zeroOk : !d.neg)) return false;', 'if (!(zero ? false : !d.neg)) return false;']],
  // talent_move_allowance, the cap
  [['tma-floor'], M, ['Math.max(1, Math.floor(', 'Math.max(0, Math.floor(']],
  [['tma-half-up'], M, ['/ 100.0, 9) + 0.5)', '/ 100.0, 9) + 0)']],
  [['tma-nobody'], M, ['if (headcount <= 0) return 0;\n  return Math.max', 'if (headcount < 0) return 0;\n  return Math.max']],
  [['tma-pct-none'], M, ['(pct || 0)', '(pct ?? 50)']],
  [['tma-plain'], M, ['/ 100.0, 9)', '/ 101.0, 9)']],
  [['tma-round9'], M, ['pyRound((headcount * (pct || 0)) / 100.0, 9)', '((headcount * (pct || 0)) / 100.0)']],
  [['tmc-retired'], M, ['return [false, DEFAULT_TALENT_MOVE_CAP_PCT]', 'return [true, DEFAULT_TALENT_MOVE_CAP_PCT]']],
  // share checks
  [['pa-bool'], M, ["if (typeof v === 'boolean') return null;\n  const f = pyFloat(v);\n  return f !== null && Number.isFinite(f) && f >= 0 && f <= TB_RATIO_ALLOW_MAX", "const f = pyFloat(v);\n  return f !== null && Number.isFinite(f) && f >= 0 && f <= TB_RATIO_ALLOW_MAX"]],
  [['pa-decimals'], M, ['pyRound(f, 1) - f', 'pyRound(f, 2) - f']],
  [['pa-number'], M, ["if (typeof v === 'boolean') return null;\n  const f = pyFloat(v);", "if (typeof v === 'boolean') return null;\n  const f = pyFloat(v) ?? 0;"]],
  [['pa-range'], M, ['f <= TB_RATIO_ALLOW_MAX', 'f <= 100']],
  [['pp-range'], M, ['f > 0 && f <= 100', 'f >= 0 && f <= 101']],
  [['pp-range'], M, ['f > 0 && f <= 100', 'f >= 0 && f <= 100']],
  [['pr-bool-quirk'], M, ['export function tbRatioPctOk(v: unknown): number | null {\n  const f = pyFloat(v);', "export function tbRatioPctOk(v: unknown): number | null {\n  if (typeof v === 'boolean') return null;\n  const f = pyFloat(v);"]],
  [['pr-decimals'], M, ['f >= 0 && f <= 100 && Math.abs(pyRound(f, 2)', 'f >= 0 && f <= 100 && Math.abs(pyRound(f, 3)']],
  [['pr-number'], M, ['export function tbRatioPctOk(v: unknown): number | null {\n  const f = pyFloat(v);', 'export function tbRatioPctOk(v: unknown): number | null {\n  const f = pyFloat(v) ?? 0;']],
  [['pr-range'], M, ['f >= 0 && f <= 100 && Math.abs(pyRound(f, 2)', 'f >= -1 && f <= 101 && Math.abs(pyRound(f, 2)']],
  // _tb_allow_of
  [['ao-default'], M, ['const a = tbAllowPctOk(ra) ?? TB_RATIO_DEFAULT_ALLOW_PCT;', 'const a = tbAllowPctOk(ra) ?? 0;']],
  [['ao-dict'], M, ['return [allow, allow.core];', 'return [allow, allow[TB_RATIO_STATUS_KEYS[0]]];']],
  [['ao-number'], M, ['allow[k] = a;', 'allow[k] = a + 1;']],
  // tb_ratio_allowance
  [['al-rules'], M, ['lim.rules && lim.rules.length && (lim.rules_set ?? true) ? lim.rules', 'false ? lim.rules']],
  [['al-pct'], M, ['tbRulesFromPct(lim.allow[k])', 'tbRulesFromPct(50)']],
  [['al-nobody'], M, ['return tbRulesAllow(rules, headcount);', 'return tbRulesAllow(rules, Math.max(1, headcount));']],
  // tb_rules_allow
  [['ra-nobody'], M, ['if (headcount <= 0) return 0;\n  for (const [lo', 'if (headcount < 0) return 0;\n  for (const [lo']],
  [['ra-bounds'], M, ['(hi === null || headcount <= hi)', '(hi === null || headcount < hi)']],
  [['ra-fallback'], M, ['rules[rules.length - 1][2] : 1;', 'rules[rules.length - 1][2] : 0;']],
  [['ra-fallback'], M, ['rules[rules.length - 1][2] : 1;', 'rules[0][2] : 1;']],
  [['rw-words'], M, ['±${a}', '+${a}']],
  // _tb_rules_from_pct
  [['rfp-cap'], M, ['Math.min(TB_RATIO_ALLOW_CAP, talentMoveAllowance', 'Math.min(TB_RATIO_ALLOW_CAP + 1, talentMoveAllowance']],
  [['rfp-max-size'], M, ['|| n >= TB_RULES_MAX_SIZE)', '|| n >= TB_RULES_MAX_SIZE - 1)']],
  [['rfp-steps'], M, ['if (cur >= TB_RATIO_ALLOW_CAP ||', 'if (cur >= TB_RATIO_ALLOW_CAP - 1 ||']],
  // _tb_rules_problem
  [['rp-empty'], M, ['if (!rules || rules.length === 0)', 'if (!rules)']],
  [['rp-rows'], M, ['rules.length > TB_RULES_MAX_ROWS', 'rules.length > TB_RULES_MAX_ROWS + 1']],
  [['rp-allow-min'], M, ['if (a < 1)', 'if (a < 0)']],
  [['rp-allow-max'], M, ['if (a > TB_RULES_MAX_ALLOW)', 'if (a > TB_RULES_MAX_ALLOW + 1)']],
  [['rp-open-mid'], M, ['if (hi === null && !last)', 'if (hi === null && false)']],
  [['rp-end-before'], M, ['if (hi !== null && hi < lo)', 'if (hi !== null && hi < lo - 1)']],
  [['rp-size'], M, ['if ((hi || lo) > TB_RULES_MAX_SIZE)', 'if ((hi || lo) > TB_RULES_MAX_SIZE + 1)']],
  [['rp-first'], M, ['if (i === 0 && lo !== 1)', 'if (i === 0 && lo > 5)']],
  [['rp-first-zero'], M, ["return lo > 1 ? 'The first rule", "return lo > -5 ? 'The first rule"]],
  [['rp-gap'], M, ['if (lo > pHi + 1)', 'if (lo > pHi + 2)']],
  [['rp-overlap'], M, ['if (lo <= pHi)', 'if (lo < pHi)']],
  [['rp-last'], M, ['if (last && hi !== null)', 'if (last && false)']],
  [['rp-ok'], M, ["  }\n  return null;\n}\n\n/** _tb_rules_norm", "  }\n  return 'x';\n}\n\n/** _tb_rules_norm"]],
  // _tb_rules_norm
  [['rn-json'], M, ["export function tbRulesNorm(raw: unknown): Rules | null {\n  let v = raw;\n  if (typeof v === 'string') {", "export function tbRulesNorm(raw: unknown): Rules | null {\n  let v = raw;\n  if (false) {"]],
  [['rn-json-bad'], M, ["export function tbRulesNorm(raw: unknown): Rules | null {\n  let v = raw;\n  if (typeof v === 'string') {\n    try { v = JSON.parse(v); } catch { return null; }", "export function tbRulesNorm(raw: unknown): Rules | null {\n  let v = raw;\n  if (typeof v === 'string') {\n    try { v = JSON.parse(v); } catch { v = [[1, null, 3]]; }"]],
  [['rn-shape'], M, ['if (!Array.isArray(v) || v.length === 0) return null;\n  const out', 'if (false || v.length === 0) return null;\n  const out']],
  [['rn-empty'], M, ['if (!Array.isArray(v) || v.length === 0) return null;\n  const out', 'if (!Array.isArray(v)) return null;\n  const out']],
  [['rn-null-open'], M, ['if (x === null && j === 1)', 'if (false)']],
  [['rn-null-pos'], M, ['if (x === null && j === 1)', 'if (x === null)']],
  [['rn-bool'], M, ["if (typeof x === 'boolean') return null;", "if (typeof x === 'boolean') x = x ? 1 : 0;"]],
  [['rn-str'], M, ["if (typeof x === 'string') {\n        x = x.trim();", "if (false) {\n        x = x.trim();"]],
  [['rn-str-digits'], M, ['/^\\d{1,6}$/', '/^-?\\d{1,6}$/']],
  [['rn-str-width'], M, ['/^\\d{1,6}$/', '/^\\d{1,7}$/']],
  [['rn-int'], M, [NUM_LINE, "if (typeof x !== 'number' || !Number.isInteger(x) || x < 0) return null;"]],
  [['rn-float'], M, [NUM_LINE, "if (typeof x !== 'number') return null;"]],
  [['rn-cell-type'], M, [NUM_LINE, "if (typeof x === 'number' && !Number.isInteger(x)) return null;"]],
  // _tb_scope_norm
  [['sn-json'], M, ["export function tbScopeNorm(raw: unknown): TbScope | null {\n  let v = raw;\n  if (typeof v === 'string') {", "export function tbScopeNorm(raw: unknown): TbScope | null {\n  let v = raw;\n  if (false) {"]],
  [['sn-json-bad'], M, ["export function tbScopeNorm(raw: unknown): TbScope | null {\n  let v = raw;\n  if (typeof v === 'string') {\n    try { v = JSON.parse(v); } catch { return null; }", "export function tbScopeNorm(raw: unknown): TbScope | null {\n  let v = raw;\n  if (typeof v === 'string') {\n    try { v = JSON.parse(v); } catch { v = { on: true, ticks: {} }; }"]],
  [['sn-ticks-dict'], M, ['if (!isDict(v) || !isDict(v.ticks) ||', 'if (!isDict(v) ||']],
  [['sn-on-bool'], M, ["|| typeof v.on !== 'boolean') return null;", '|| false) return null;']],
  [['sn-allow'], M, ['tbAllowOf(v.allow_pct)', 'tbAllowOf(null)']],
  [['sn-rules'], M, ['let rules = tbRulesNorm(v.allow_rules);', 'let rules = null as Rules | null;']],
  [['sn-rules-bad'], M, ['const rulesSet = rules !== null && tbRulesProblem(rules) === null;', 'const rulesSet = rules !== null;']],
  [['sn-pct-rules'], M, ['if (!rulesSet) rules = tbRulesFromPct(one);', 'if (!rulesSet) rules = [];']],
  [['sn-tick-true'], M, ['ticks[k] = v.ticks[k] === true;', 'ticks[k] = !!v.ticks[k];']],
  // _tb_ratio_scopes
  [['sc-kind'], M, ["const rp = kind === 'bg' ? o.pct : null;", 'const rp = o.pct;']],
  [['sc-default'], M, ["TB_RATIO_DEFAULT_ON ? '1' : '0'", "'0'"]],
  [['sc-master'], M, ["const master = masterRaw === '1';", "const master = masterRaw !== '0';"]],
  [['sc-stored'], M, ["const stored = d.has('tb_ratio_on') || d.has('tb_ratio');", "const stored = d.has('tb_ratio');"]],
  [['sc-group-ticks'], M, ['if (isDict(o.ticks)) {', 'if (true) {']],
  [['sc-group-allow'], M, ["if ('allow_pct' in o)", 'if (false)']],
  [['sc-group-rules'], M, ['if (rules !== null && tbRulesProblem(rules) !== null) rules = null;', '']],
  [['sc-group-json'], M, ['catch { raw = {}; }', 'catch { raw = { ticks: {} }; }']],
  [['sc-scopes'], M, ['const sc = tbScopeNorm(val);', 'const sc = null as TbScope | null;']],
  [['sc-scope-skip'], M, ['if (sc === null) continue;', '']],
  [['sc-scope-bg'], M, ['if (!bg) continue;', 'if (false) continue;']],
  // tb_ratio_settings_for
  [['rs-unit-own'], M, ["if (bg && unit && !bg.includes('|') && `${bg}|${unit}` in sc.units)", 'if (false)']],
  [['rs-bg-own'], M, ['} else if (bg && bg in sc.bgs) {', '} else if (false) {']],
  [['rs-unit-bg'], M, ["source = unit ? 'bg' : 'own';", "source = 'own';"]],
  [['rs-label'], M, ["sc.stored ? 'follows All BG'", "sc.stored ? 'follows the group'"]],
  [['rs-default'], M, ["source = sc.stored ? 'group' : 'default';", "source = 'group';"]],
  [['rs-group'], M, ["sc.stored ? 'the group setting'", "sc.stored ? 'follows All BG'"]],
  [['rs-master'], M, ['sc.master && chosen.on && Object', 'chosen.on && Object']],
  [['rs-own-off'], M, ['sc.master && chosen.on && Object', 'sc.master && Object']],
  [['rs-ticks'], M, ['Object.values(chosen.ticks).some(Boolean)', 'true']],
  [['rs-old-pct'], M, ['allow_pct: chosen.allow_pct,', 'allow_pct: 5,']],
  // get_tb_limits
  [['gl-switch'], M, ['switch: sc.master', 'switch: r.on']],
  [['gl-stored'], M, ['stored: sc.stored', 'stored: false']],
  [['gl-default'], M, ['allow_pct: r.allow_pct, rules', 'allow_pct: 7, rules']],
  [['gl-old-rows'], M, ['rules: r.rules, stored', 'rules: r.rules.slice(0, 1), stored']],
  // _tb_limits_parse
  [['lp-op'], M, ["if (op !== 'save' && op !== 'use_parent' && op !== 'master') return", 'if (false) return']],
  [['lp-op-default'], M, ["(get('tb_op') || 'save')", "(get('tb_op') || 'master')"]],
  [['lp-strip'], M, ["const bg = (get('scope_bg') || '').trim();", "const bg = (get('scope_bg') || '');"]],
  [['lp-unit-bg'], M, ['if (unit && !bg) return', 'if (false) return']],
  [['lp-use-parent-trim'], M, ['bg: cut(bg, 200), unit: cut(unit, 200)', 'bg, unit']],
  [['lp-use-parent-stored'], M, ["if (op === 'use_parent' && bg) return [{ op: 'use_parent', bg: cut", "if (false) return [{ op: 'use_parent', bg: cut"]],
  [['lp-use-parent-all'], M, ["if (!bg) return [null, 'All BG is the top setting", "if (false) return [null, 'All BG is the top setting"]],
  [['lp-bg-list'], M, ["if (!g) return [null, 'Pick a business group from the list.'];", 'if (!g) return [null, "x"];']],
  [['lp-bg-list'], M, ["if (!g) return [null, 'Pick a business group from the list.'];", '']],
  [['lp-unit-list'], M, ['if (unit && !g.units.some((x) => x.key === unit))', 'if (false)']],
  [['lp-bg-ok'], M, ["{ op: 'save', bg, unit, on, ticks, pct, rules }", "{ op: 'save', bg: '', unit, on, ticks, pct, rules }"]],
  [['lp-unit-ok'], M, ["{ op: 'save', bg, unit, on, ticks, pct, rules }", "{ op: 'save', bg, unit: '', on, ticks, pct, rules }"]],
  [['lp-master'], M, ["...OPEN, on: get('tb_ratio_on') === '1' }", '...OPEN, on: true }']],
  [['lp-master-scope'], M, ["{ op: 'master', bg: '', unit: '', ...OPEN", "{ op: 'master', bg, unit, ...OPEN"]],
  [['lp-gradeh-curve'], M, ["if (posted) return [null, 'The Grade H section", "if (false) return [null, 'The Grade H section"]],
  [['lp-gradeh-ok'], M, ["if (kind === 'gradeh') {", 'if (false) {']],
  [['lp-bg-curve'], M, ["if (posted) return [null, 'The curve shares are group-wide", "if (false) return [null, 'The curve shares are group-wide"]],
  [['lp-curve-ok'], M, ['pct[c] = row;', 'pct[c] = {};']],
  [['lp-curve-figure'], M, ['if (err !== null) return [null, err];', 'if (false) return [null, err];']],
  [['lp-curve-zero'], M, ['`${name}: the ${word} share`, true)', '`${name}: the ${word} share`, false)']],
  [['lp-curve-sum'], M, ['if (hundredths !== 10000)', 'if (false)']],
  [['lp-curve-sum-exact'], M, ['reduce((s, v) => s + Math.round(v * 100), 0)', 'reduce((s, v) => s + v, 0) * 100']],
  [['lp-curve-order'], M, ['for (const [c, name] of TB_LIMIT_CURVE_ROWS) {\n      const row', 'for (const [c, name] of [...TB_LIMIT_CURVE_ROWS].reverse()) {\n      const row']],
  [['lp-rules-trim'], M, ["cut(get('tb_rules') || '', 4000)", "(get('tb_rules') || '')"]],
  [['lp-rules-unreadable'], M, ["if (rules === null) return [null, 'The allowance rules must", "if (false) return [null, 'The allowance rules must"]],
  [['lp-rules-problem'], M, ['if (why) return [null, why];', 'if (false) return [null, why];']],
  [['lp-rules-order'], M, [RULES_BLOCK, ''], [SAVE_RET, RULES_BLOCK + SAVE_RET]],
  [['lp-no-ticks'], M, ['if (on && !Object.values(ticks).some(Boolean))', 'if (false)']],
  [['lp-no-ticks-off'], M, ['if (on && !Object.values(ticks).some(Boolean))', 'if (!Object.values(ticks).some(Boolean))']],
  [['lp-off'], M, ["const on = get('tb_ratio_on') === '1';\n  if (on &&", "const on = get('tb_ratio_on') !== '0';\n  if (on &&"]],
  [['lp-on-one'], M, ["const on = get('tb_ratio_on') === '1';", "const on = !!get('tb_ratio_on');"]],
  [['lp-tick-one'], M, ["ticks[k] = get(`tb_tick_${k}`) === '1';", "ticks[k] = !!get(`tb_tick_${k}`);"]],
  [['lp-ok'], M, ['ticks, pct, rules }, null];', 'ticks, pct, rules: [] }, null];']],
  [['lp-follow-none'], M, ['const groups = follow || [];', 'const groups = follow as readonly TbFollowGroup[];']],
  // words
  [['sw-all'], M, ["if (!bg) return 'All BG';", 'if (false) return "";']],
  [['sw-bg'], M, ['const b = names.bg?.(bg) || bg;', 'const b = bg;']],
  [['sw-unit'], M, ['names.company?.(bg, unit) || unit', 'unit']],
  [['sd-no-limit'], M, ["if (!own.on && parent.on) return ['no limit'];", "if (false) return ['no limit'];"]],
  [['sd-no-limit-both'], M, ["if (!own.on && parent.on) return ['no limit'];", "if (!own.on) return ['no limit'];"]],
  [['sd-checks'], M, ["out.push('checks the ratio');", "out.push('');"]],
  [['sd-ticks'], M, ['if (!dictEq(own.ticks, parent.ticks))', 'if (false)']],
  [['sd-ticks-none'], M, ["ticked.length ? ticked.join(' · ') : 'no status'", "ticked.join(' · ')"]],
  [['sd-all'], M, ["ticked.join(' · ')", "ticked.join(', ')"]],
  [['sd-rules'], M, ['if (!rulesEq(own.rules, parent.rules))', 'if (false)']],
  [['sd-same'], M, ["  return out;\n}\n\n/** _tb_limits_changes", "  return out.length ? out : ['same'];\n}\n\n/** _tb_limits_changes"]],
  [['ch-on'], M, ['if (was.on !== nu.on)', 'if (false)']],
  [['ch-all'], M, ["nu.on ? 'checked' : 'no limit'", "nu.on ? 'on' : 'no limit'"]],
  [['ch-tick'], M, ['if (was.ticks[k] !== nu.ticks[k])', 'if (false)']],
  [['ch-tick'], M, ["nu.ticks[k] ? 'ticked' : 'unticked'", "nu.ticks[k] ? 'unticked' : 'ticked'"]],
  [['ch-pct'], M, ['if (!dictEq(a, b))', 'if (false)']],
  [['ch-pct-both'], M, ['nu.pct && Object.keys(nu.pct).length && was.pct && Object.keys(was.pct).length', 'nu.pct && Object.keys(nu.pct).length']],
  [['ch-rules'], M, ['if (!rulesEq(was.rules, nu.rules))', 'if (false)']],
  [['ch-same'], M, ['(was ${tbRulesWords(was.rules)})`);\n  return out;', "(was ${tbRulesWords(was.rules)})`);\n  return out.length ? out : ['same'];"]],
  // the writers
  [['w-limits-bool'], S, ['t[k] = !!ticks[k];', 't[k] = ticks[k];']],
  [['w-limits-ticks', 'w-scope-ticks'], S, ['if (!(k in ticks)) throw new Error(`KeyError: ${k}`);', '']],
  [['w-limits-on'], S, ["{ key: kOn, value: on ? '1' : '0' }", "{ key: kOn, value: '1' }"]],
  [['w-limits-pct-none'], S, ['pct ?? (await ratioScopes(store, kind)).pct', 'pct ?? ratioScopesFrom([], kind).pct']],
  [['w-limits-rows'], S, ["if (kind === 'bg') entries.push(", 'if (false) entries.push(']],
  [['w-limits-quirk'], S, ["{ key: 'tb_limit_moves_on', value: '0' }", "{ key: 'tb_limit_moves_on', value: '1' }"]],
  [['w-limits-gradeh'], S, ["if (kind === 'bg') {\n    const use", "if (true) {\n    const use"]],
  [['w-limits-replace'], S, ['for (const e of entries) rows.set(e.key, e.value);', 'for (const e of entries) if (!rows.has(e.key)) rows.set(e.key, e.value);']],
  [['w-master'], S, ["{ key: TB_RATIO_KINDS[kind][0], value: on ? '1' : '0' }", "{ key: TB_RATIO_KINDS[kind][0], value: '1' }"]],
  [['w-master-kind'], S, ['{ key: TB_RATIO_KINDS[kind][0], value', '{ key: TB_RATIO_KINDS.bg[0], value']],
  [['w-scope-key'], S, ['key: tbScopeKey(bg, unit, kind), value', "key: tbScopeKey(bg, '', kind), value"]],
  [['w-scope-kind'], S, ['key: tbScopeKey(bg, unit, kind), value', 'key: tbScopeKey(bg, unit), value']],
  [['w-clear'], S, ["store.remove(tbScopeKey(bg, unit, kind))", "store.remove(tbScopeKey(bg, '', kind))"]],
  [['w-clear-kind'], S, ['store.remove(tbScopeKey(bg, unit, kind))', 'store.remove(tbScopeKey(bg, unit))']],
];
/** Guards no TypeScript edit can fail: documented, each with the reason. */
const EQUIVALENT: [tag: string, why: string][] = [
  ['rn-row-len', 'Python indexes r[2] after the length guard (IndexError without it); in JS r[2] is undefined, which the number check refuses, so the same null results.'],
  ['rn-row-type', 'The tagged rows ("abc", 5) fail the digit or array-length check next in JS, so dropping the Array.isArray guard returns the same null.'],
  ['rs-scopes-read', 'The interpreter resolves $resolve through ratioScopes then ratioSettingsFor; ratioSettingsForStore is held by the one-read test, not by a fixture case.'],
  ['sn-shape', 'A non-dict scope has no .ticks in JS, so the next isDict(v.ticks) guard returns the same null.'],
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

describe('slice 3a-i: the Talent Box limit settings against OneHR cc994df2', () => {
  it('the fixture is OneHR cc994df2 and covers every case', () => {
    expect(FIX.provenance.onehrCommit).toBe('cc994df2');
    expect(EXPECTED.size).toBe(CASES.length);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    expect(await run(c, REAL)).toEqual(EXPECTED.get(c.id));
  });
  it('each reader asks the store once', async () => {
    const st = tsvc.createMemoryTbSettingsStore([{ key: 'tb_ratio_on', value: '1' }]);
    await tsvc.ratioScopes(st); expect(st.reads).toBe(1);
    await tsvc.getTbLimits(st); expect(st.reads).toBe(2);
    await tsvc.ratioSettingsForStore(st, 'BGA', 'CoA'); expect(st.reads).toBe(3);
    await tsvc.ratioScopes(st, 'gradeh'); expect(st.reads).toBe(4);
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
