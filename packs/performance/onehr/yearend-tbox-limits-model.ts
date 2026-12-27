/**
 * Year-End slice 3a-i: the Talent Box limit SETTINGS, pure rules.
 *
 * Mirrors OneHR app.py at cc994df2 (Chris 18 Nov 2026 "default ON"; Chris 7 Dec "Yes, everything follows our setting in OneHR"):
 * _tb_limit_figure, _tb_pct_ok, _tb_allow_pct_ok, _tb_ratio_pct_ok, _tb_allow_of, _tb_rules_from_pct, _tb_rules_problem,
 * _tb_rule_span, _tb_rules_norm, tb_rules_allow, tb_rules_words, _tb_scope_norm, _tb_ratio_scopes (the reading half),
 * tb_ratio_settings_for, get_tb_limits (the shaping half), tb_ratio_allowance, _tb_scope_key, _tb_limits_parse,
 * _tb_scope_words, _tb_scope_diff, _tb_limits_changes, talent_move_allowance and the TB_LIMIT_* / TB_RATIO_* constants.
 * Held to OneHR's own Python by scripts/onehr-parity/yearend_3a.py (the fixture) and test/onehr-yearend-3a.test.ts.
 *
 * Result objects keep OneHR's snake_case keys (on, ticks, allow, allow_pct, rules, rules_set, source_label ...) so each
 * one compares to the fixture as it stands. A rules row is [from, to or null, allowance]. The enforcement (the ratio check,
 * the refusals) is slice 3a-ii and is not here.
 *
 * Quirks ported as they are (see YEAREND-ACCESS.md, "Slice 3a-i"): TB_RATIO_DEFAULT_ON is true; get_talent_move_cap is
 * always (false, 10); _tb_ratio_pct_ok(true) is 1 while _tb_allow_pct_ok(true) is null; _tb_rules_norm takes a negative
 * JSON number but not a negative string; a gradeh scopes read never reads a stored curve (always the code's shares).
 */

// ---- constants ----
/** TB_RATIO_STATUSES (L20615) and TB_RATIO_STATUS_KEYS (L20616). */
export const TB_RATIO_STATUSES: readonly (readonly [string, string])[] = [
  ['pip', 'PIP/Improvement'], ['core', 'Solid Core'], ['star', 'Star'], ['super', 'Super Star'],
];
export const TB_RATIO_STATUS_KEYS: readonly string[] = TB_RATIO_STATUSES.map(([k]) => k);
/** TB_LIMIT_CURVES (L20608) and TB_LIMIT_CURVE_ROWS (L20609): key, name, PAT range. */
export const TB_LIMIT_CURVES: readonly string[] = ['negative', 'normal', 'positive'];
export const TB_LIMIT_CURVE_ROWS: readonly (readonly [string, string, string])[] = [
  ['negative', 'Negatively skewed', 'PAT under 70%'], ['normal', 'Normal', 'PAT 70 to 130%'], ['positive', 'Positively skewed', 'PAT over 130%'],
];
/** TB_RATIO_DEFAULT_PCT (L20617): Chris's table, a share of each status per PAT curve. */
export const TB_RATIO_DEFAULT_PCT: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  negative: { pip: 31.25, core: 55.5, star: 12.5, super: 0.75 },
  normal: { pip: 13.5, core: 63.25, star: 21.0, super: 2.25 },
  positive: { pip: 4.25, core: 57.0, star: 33.5, super: 5.25 },
};
export const TB_LIMIT_EXEMPT_TIERS: readonly string[] = ['super', 'chair'];
export const TB_RATIO_LOCK_TIERS: readonly string[] = ['bgceo'];
export const TB_RATIO_DEFAULT_ALLOW_PCT = 5.0;
export const TB_RATIO_ALLOW_MAX = 50;
export const TB_RATIO_ALLOW_CAP = 3;
export const TB_RATIO_DEFAULT_RULES: readonly Rule[] = [[1, 29, 1], [30, 49, 2], [50, null, 3]];
export const TB_RULES_MAX_ROWS = 20;
export const TB_RULES_MAX_SIZE = 99999;
export const TB_RULES_MAX_ALLOW = 999;
/** Chris 18 Nov "default ON": a fresh install checks the ratio. Not a bug. */
export const TB_RATIO_DEFAULT_ON = true;
export const DEFAULT_TALENT_MOVE_CAP_PCT = 10.0;
export const TB_RATIO_SCOPE_PREFIX = 'tb_ratio_scope:';
export const TB_RATIO_KEYS: readonly string[] = ['tb_ratio_on', 'tb_ratio'];
export type TbKind = 'bg' | 'gradeh';
/** TB_RATIO_KINDS (L20634): kind -> [master key, group key, scope prefix]. */
export const TB_RATIO_KINDS: Readonly<Record<TbKind, readonly [string, string, string]>> = {
  bg: ['tb_ratio_on', 'tb_ratio', TB_RATIO_SCOPE_PREFIX],
  gradeh: ['tbh_ratio_on', 'tbh_ratio', 'tbh_ratio_scope:'],
};

// ---- types ----
export type Rule = readonly [number, number | null, number];
export type Rules = readonly Rule[];
export type TbTicks = Record<string, boolean>;
export type TbAllow = Record<string, number>;
export type TbPct = Record<string, Record<string, number>>;
export interface TbScope { on: boolean; ticks: TbTicks; allow: TbAllow; allow_pct: number; rules: Rules; rules_set: boolean }
export interface TbScopes {
  kind: TbKind; master: boolean; stored: boolean; pct: TbPct;
  bgs: Record<string, TbScope>; units: Record<string, TbScope>;
  group: { on: boolean; ticks: TbTicks; allow: TbAllow; allow_pct: number; rules: Rules; rules_set: boolean };
}
export interface TbResolved {
  on: boolean; ticks: TbTicks; pct: TbPct; allow: TbAllow; allow_pct: number; rules: Rules; rules_set: boolean;
  source: string; source_label: string; master: boolean; scope_on: boolean;
}

// ---- Python number reading ----
const PY_FLOAT = /^[+-]?(?:(?:\d+(?:_\d+)*)(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:[eE][+-]?\d+(?:_\d+)*)?$/;
const PY_FLOAT_SPECIAL = /^([+-]?)(inf|infinity|nan)$/i;

/** Python float(v): a number is itself (NaN and inf pass), a bool is 0 or 1, a string is Python's float grammar; else null (TypeError / ValueError). */
export function pyFloat(v: unknown): number | null {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  const sp = PY_FLOAT_SPECIAL.exec(s);
  if (sp) return sp[2].toLowerCase() === 'nan' ? Number.NaN : sp[1] === '-' ? -Infinity : Infinity;
  if (!PY_FLOAT.test(s)) return null;
  return Number(s.replace(/_/g, ''));
}
/** round(x, n) for the guard abs(round(f, n) - f) < 1e-9: the nearest decimal of n places. */
export function pyRound(x: number, n: number): number { return Number(x.toFixed(n)); }

/** Python's "%g" % x (6 significant digits, trailing zeros dropped) for a finite number. */
export function pyG(x: number): string {
  if (x === 0) return Object.is(x, -0) ? '-0' : '0';
  const [m, ex] = x.toExponential(5).split('e');
  const exp = Number(ex);
  if (exp < -4 || exp >= 6) {
    const mant = m.includes('.') ? m.replace(/0+$/, '').replace(/\.$/, '') : m;
    return `${mant}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  }
  const f = x.toFixed(5 - exp);
  return f.includes('.') ? f.replace(/0+$/, '').replace(/\.$/, '') : f;
}

/** Python slicing s[:n] counts code points, not UTF-16 units. */
function cut(s: string, n: number): string {
  return s.length <= n ? s : Array.from(s).slice(0, n).join('');
}
const isDict = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
function dictEq(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => k in b && a[k] === b[k]);
}
function nullDict<T>(): Record<string, T> { return Object.create(null) as Record<string, T>; }

// ---- _tb_limit_figure (a minimal Python Decimal) ----
const DEC_MAIN = /^([+-]?)(?:(\d+(?:_\d+)*)(?:\.(\d+(?:_\d+)*)?)?|\.(\d+(?:_\d+)*))(?:[eE]([+-]?\d+(?:_\d+)*))?$/;
const DEC_SPECIAL = /^[+-]?(?:inf|infinity|nan\d*|snan\d*)$/i;
interface Dec { neg: boolean; n: bigint; e: bigint }

/** Decimal(raw): null when Python raises InvalidOperation, 'nonfinite' for Infinity / NaN, else the exact value n * 10^e. */
function parseDecimal(raw: string): Dec | 'nonfinite' | null {
  if (DEC_SPECIAL.test(raw)) return 'nonfinite';
  const m = DEC_MAIN.exec(raw);
  if (!m) return null;
  const whole = (m[2] ?? '').replace(/_/g, '');
  const frac = (m[3] ?? m[4] ?? '').replace(/_/g, '');
  const exp = BigInt((m[5] ?? '0').replace(/_/g, ''));
  return { neg: m[1] === '-', n: BigInt(`${whole}${frac}` || '0'), e: exp - BigInt(frac.length) };
}

const B0 = BigInt(0);
const B100 = BigInt(100);
/** 10^k as a BigInt (k >= 0); no BigInt literals, the project targets below ES2020. */
function pow10(k: number): bigint { return BigInt(`1${'0'.repeat(k)}`); }

/** The test `0 < d` (or `0 <= d` when zeroOk) and `d <= 100`, exact. */
function decInRange(d: Dec, zeroOk: boolean): boolean {
  const zero = d.n === B0;
  if (!(zero ? zeroOk : !d.neg)) return false;
  if (zero || d.neg) return true;
  const mag = d.n.toString().length + Number(d.e);
  if (mag <= 0) return true;
  if (mag >= 4) return false;
  return d.e >= B0 ? d.n * pow10(Number(d.e)) <= B100 : d.n <= B100 * pow10(Number(-d.e));
}
/** d == d.quantize(Decimal('0.01')): at most 2 decimal places. */
function decTwoPlaces(d: Dec): boolean {
  if (d.n === B0 || d.e >= BigInt(-2)) return true;
  const k = Number(-d.e - BigInt(2));
  return k <= d.n.toString().length && d.n % pow10(k) === B0;
}

/** _tb_limit_figure (L20976): one posted share, "12.5" or "1,000"; [number, null] or [null, the message naming the field]. */
export function limitFigure(raw: string | null | undefined, what: string, zeroOk = false): [number, null] | [null, string] {
  const s = (raw ?? '').trim().replace(/,/g, '');
  const d = parseDecimal(s);
  if (d === null) return [null, `${what} must be a number.`];
  if (d === 'nonfinite' || !decInRange(d, zeroOk)) return [null, `${what} must be ${zeroOk ? '0 or more' : 'above 0'} and at most 100.`];
  if (!decTwoPlaces(d)) return [null, `${what} can have at most 2 decimal places.`];
  return [Number(`${d.neg ? '-' : ''}${d.n}e${d.e}`), null];
}

// ---- shares and allowances ----
/** talent_move_allowance (L21299): people a unit of `headcount` may re-categorise at `pct` %, rounded half up, at least 1; 0 for nobody. */
export function talentMoveAllowance(headcount: number, pct: number | null | undefined): number {
  if (headcount <= 0) return 0;
  return Math.max(1, Math.floor(pyRound((headcount * (pct || 0)) / 100.0, 9) + 0.5));
}
/** get_talent_move_cap: always [false, 10]; the old moves-cap switch is read nowhere (the ratio replaced it). */
export function getTalentMoveCap(): [boolean, number] { return [false, DEFAULT_TALENT_MOVE_CAP_PCT]; }

/** _tb_pct_ok: a limit share above 0 up to 100, 2 decimals; else null. */
export function tbPctOk(v: unknown): number | null {
  const f = pyFloat(v);
  return f !== null && Number.isFinite(f) && f > 0 && f <= 100 && Math.abs(pyRound(f, 2) - f) < 1e-9 ? f : null;
}
/** _tb_allow_pct_ok: a stored allowance %, 0 to 50, 1 decimal; a bool is refused. */
export function tbAllowPctOk(v: unknown): number | null {
  if (typeof v === 'boolean') return null;
  const f = pyFloat(v);
  return f !== null && Number.isFinite(f) && f >= 0 && f <= TB_RATIO_ALLOW_MAX && Math.abs(pyRound(f, 1) - f) < 1e-9 ? f : null;
}
/** _tb_ratio_pct_ok: a status's share, 0 to 100, 2 decimals (a bool passes: true is 1). */
export function tbRatioPctOk(v: unknown): number | null {
  const f = pyFloat(v);
  return f !== null && Number.isFinite(f) && f >= 0 && f <= 100 && Math.abs(pyRound(f, 2) - f) < 1e-9 ? f : null;
}
/** _tb_allow_of: a stored allowance (one number, or the old per-status object) -> [{status: %}, the one %]. */
export function tbAllowOf(ra: unknown): [TbAllow, number] {
  const allow: TbAllow = {};
  if (isDict(ra)) {
    for (const k of TB_RATIO_STATUS_KEYS) allow[k] = tbAllowPctOk(ra[k]) ?? TB_RATIO_DEFAULT_ALLOW_PCT;
    return [allow, allow.core];
  }
  const a = tbAllowPctOk(ra) ?? TB_RATIO_DEFAULT_ALLOW_PCT;
  for (const k of TB_RATIO_STATUS_KEYS) allow[k] = a;
  return [allow, a];
}

// ---- allowance rules ----
const RULES_FROM_PCT = new Map<number, Rules>();
/** _tb_rules_from_pct: today's reading of an allowance % as rules (the allowance capped at 3). */
export function tbRulesFromPct(pct: number | null | undefined): Rules {
  const key = pct ?? 0;
  const hit = RULES_FROM_PCT.get(key);
  if (hit) return hit;
  const rules: Rule[] = [];
  let start = 1;
  let cur: number | null = null;
  for (let n = 1; ; n++) {
    const a = Math.min(TB_RATIO_ALLOW_CAP, talentMoveAllowance(n, pct));
    if (cur === null) cur = a;
    else if (a !== cur) { rules.push([start, n - 1, cur]); start = n; cur = a; }
    if (cur >= TB_RATIO_ALLOW_CAP || n >= TB_RULES_MAX_SIZE) { rules.push([start, null, cur]); break; }
  }
  RULES_FROM_PCT.set(key, rules);
  return rules;
}

/** _tb_rule_span: "5 and above" or "1 to 4". */
export function tbRuleSpan(r: Rule): string { return r[1] === null ? `${r[0]} and above` : `${r[0]} to ${r[1]}`; }

/** _tb_rules_problem (L20692): why a list of rules can't be saved, in the card's words, else null. */
export function tbRulesProblem(rules: Rules | null | undefined): string | null {
  if (!rules || rules.length === 0) return 'Add at least one allowance rule.';
  if (rules.length > TB_RULES_MAX_ROWS) return `At most ${TB_RULES_MAX_ROWS} allowance rules.`;
  for (let i = 0; i < rules.length; i++) {
    const [lo, hi, a] = rules[i];
    const last = i === rules.length - 1;
    if (a < 1) return 'The allowance must be at least 1 person. Use an unticked status for no limit.';
    if (a > TB_RULES_MAX_ALLOW) return `The allowance can be at most ${TB_RULES_MAX_ALLOW} people.`;
    if (hi === null && !last) return `Only the last rule can have no upper end: ${lo} and above is followed by another rule.`;
    if (hi !== null && hi < lo) return `A rule ends before it starts: ${lo} to ${hi} people.`;
    if ((hi || lo) > TB_RULES_MAX_SIZE) return `A rule can name at most ${TB_RULES_MAX_SIZE} people.`;
    if (i === 0 && lo !== 1) return lo > 1 ? 'The first rule must start at 1 person.' : 'A rule starts at 1 person or more.';
    if (i) {
      const pHi = rules[i - 1][1] as number;
      if (lo > pHi + 1) {
        return `No rule covers ${lo === pHi + 2 ? `${pHi + 1}` : `${pHi + 1} to ${lo - 1}`} people. Start this rule at ${pHi + 1}, or end the rule above at ${lo - 1}.`;
      }
      if (lo <= pHi) {
        return `${tbRuleSpan(rules[i - 1])} and ${tbRuleSpan(rules[i])} overlap at ${lo === pHi ? `${lo}` : `${lo} to ${pHi}`} people. Start this rule at ${pHi + 1}.`;
      }
    }
    if (last && hi !== null) return `The last rule needs no upper end, so every unit size is covered: make it ${lo} and above.`;
  }
  return null;
}

/** _tb_rules_norm (L20731): a posted or stored rules list (JSON text or a list) -> whole-number rows, else null. */
export function tbRulesNorm(raw: unknown): Rules | null {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!Array.isArray(v) || v.length === 0) return null;
  const out: Rule[] = [];
  for (const r of v) {
    if (!Array.isArray(r) || r.length !== 3) return null;
    const vals: (number | null)[] = [];
    for (let j = 0; j < 3; j++) {
      let x: unknown = r[j];
      if (x === null && j === 1) { vals.push(null); continue; }
      if (typeof x === 'boolean') return null;
      if (typeof x === 'string') {
        x = x.trim();
        if (!/^\d{1,6}$/.test(x as string)) return null;
        x = parseInt(x as string, 10);
      }
      if (typeof x !== 'number' || !Number.isInteger(x)) return null;
      vals.push(x);
    }
    out.push(vals as unknown as Rule);
  }
  return out;
}

/** tb_rules_allow (L20763): the allowance for a unit of `headcount`; 0 for nobody, the last rule's past the end, 1 with no rules. */
export function tbRulesAllow(rules: Rules | null | undefined, headcount: number): number {
  if (headcount <= 0) return 0;
  for (const [lo, hi, a] of rules ?? []) if (lo <= headcount && (hi === null || headcount <= hi)) return a;
  return rules && rules.length ? rules[rules.length - 1][2] : 1;
}
/** tb_rules_words: "1-29 ±1 · 30-49 ±2 · 50 and above ±3". */
export function tbRulesWords(rules: Rules): string {
  return rules.map(([lo, hi, a]) => `${hi === null ? `${lo} and above` : `${lo}-${hi}`} ±${a}`).join(' · ');
}

// ---- scopes ----
/** _tb_scope_norm: one stored scope (JSON text or an object) -> the scope, or null when unreadable. */
export function tbScopeNorm(raw: unknown): TbScope | null {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!isDict(v) || !isDict(v.ticks) || typeof v.on !== 'boolean') return null;
  const [allow, one] = tbAllowOf(v.allow_pct);
  let rules = tbRulesNorm(v.allow_rules);
  const rulesSet = rules !== null && tbRulesProblem(rules) === null;
  if (!rulesSet) rules = tbRulesFromPct(one);
  const ticks: TbTicks = {};
  for (const k of TB_RATIO_STATUS_KEYS) ticks[k] = v.ticks[k] === true;
  return { on: v.on, ticks, allow, allow_pct: one, rules: rules as Rules, rules_set: rulesSet };
}

/** _tb_ratio_scopes (L20797), the reading half: every stored row of one kind (key, value) -> the scopes. */
export function ratioScopesFrom(rows: readonly { key: string; value: string | null }[], kind: TbKind = 'bg'): TbScopes {
  const [kOn, kGrp, prefix] = TB_RATIO_KINDS[kind];
  const d = new Map<string, string | null>();
  for (const r of rows) {
    const k = r.key;
    const name = k === kOn ? 'tb_ratio_on' : k === kGrp ? 'tb_ratio' : k.startsWith(prefix) ? TB_RATIO_SCOPE_PREFIX + k.slice(prefix.length) : k;
    d.set(name, r.value);
  }
  const pct: TbPct = {};
  for (const c of TB_LIMIT_CURVES) pct[c] = { ...TB_RATIO_DEFAULT_PCT[c] };
  let ticks: TbTicks = {};
  for (const k of TB_RATIO_STATUS_KEYS) ticks[k] = true;
  let [allow, one] = tbAllowOf(null);
  let rules: Rules | null = null;
  const stored = d.has('tb_ratio_on') || d.has('tb_ratio');
  if (d.has('tb_ratio')) {
    let raw: unknown = {};
    try { raw = JSON.parse(d.get('tb_ratio') || '{}'); } catch { raw = {}; }
    const o: Record<string, unknown> = isDict(raw) ? raw : {};
    if (isDict(o.ticks)) {
      ticks = {};
      for (const k of TB_RATIO_STATUS_KEYS) ticks[k] = (o.ticks as Record<string, unknown>)[k] === true;
    }
    if ('allow_pct' in o) [allow, one] = tbAllowOf(o.allow_pct);
    rules = tbRulesNorm(o.allow_rules);
    if (rules !== null && tbRulesProblem(rules) !== null) rules = null;
    const rp = kind === 'bg' ? o.pct : null;
    for (const c of TB_LIMIT_CURVES) {
      const rc = isDict(rp) ? rp[c] : null;
      const row: Record<string, unknown> = isDict(rc) ? rc : {};
      for (const k of TB_RATIO_STATUS_KEYS) {
        const v = tbRatioPctOk(row[k]);
        if (v !== null) pct[c][k] = v;
      }
    }
  }
  const masterRaw = d.has('tb_ratio_on') ? d.get('tb_ratio_on') : TB_RATIO_DEFAULT_ON ? '1' : '0';
  const master = masterRaw === '1';
  const bgs = nullDict<TbScope>();
  const units = nullDict<TbScope>();
  for (const [key, val] of d) {
    if (!key.startsWith(TB_RATIO_SCOPE_PREFIX)) continue;
    const sc = tbScopeNorm(val);
    if (sc === null) continue;
    const rest = key.slice(TB_RATIO_SCOPE_PREFIX.length);
    const at = rest.indexOf('|');
    const bg = at < 0 ? rest : rest.slice(0, at);
    if (!bg) continue;
    if (at >= 0) units[`${bg}|${rest.slice(at + 1)}`] = sc;
    else bgs[bg] = sc;
  }
  return {
    kind, master, stored, pct, bgs, units,
    group: { on: master, ticks, allow, allow_pct: one, rules: rules !== null ? rules : tbRulesFromPct(one), rules_set: rules !== null },
  };
}

/** tb_ratio_settings_for (L20857): the setting that applies to a business group and unit: its own, its group's, or All BG's. */
export function ratioSettingsFor(sc: TbScopes, bgIn?: string | null, unitIn?: string | null, displayBg: (bg: string) => string = (b) => b): TbResolved {
  const bg = bgIn || '';
  const unit = unitIn || '';
  let chosen: { on: boolean; ticks: TbTicks; allow: TbAllow; allow_pct: number; rules: Rules; rules_set?: boolean };
  let source: string;
  let label: string;
  if (bg && unit && !bg.includes('|') && `${bg}|${unit}` in sc.units) {
    chosen = sc.units[`${bg}|${unit}`]; source = 'own'; label = 'its own setting';
  } else if (bg && bg in sc.bgs) {
    chosen = sc.bgs[bg];
    source = unit ? 'bg' : 'own';
    label = unit ? `follows ${displayBg(bg) || bg}` : 'its own setting';
  } else {
    chosen = sc.group;
    source = sc.stored ? 'group' : 'default';
    label = bg || unit ? (sc.stored ? 'follows All BG' : 'the standard setting') : sc.stored ? 'the group setting' : 'the standard setting';
  }
  return {
    on: !!(sc.master && chosen.on && Object.values(chosen.ticks).some(Boolean)),
    ticks: { ...chosen.ticks }, pct: sc.pct, allow: { ...chosen.allow }, allow_pct: chosen.allow_pct,
    rules: [...chosen.rules], rules_set: chosen.rules_set ?? false,
    source, source_label: label, master: sc.master, scope_on: chosen.on,
  };
}

/** get_tb_limits (L20884), the shaping half: the All BG setting for the card. */
export function limitsFrom(sc: TbScopes): {
  on: boolean; switch: boolean; ticks: TbTicks; pct: TbPct; allow: TbAllow; allow_pct: number; rules: Rules; stored: boolean;
} {
  const r = ratioSettingsFor(sc, '', '');
  return { on: r.on, switch: sc.master, ticks: r.ticks, pct: r.pct, allow: r.allow, allow_pct: r.allow_pct, rules: r.rules, stored: sc.stored };
}

/** tb_ratio_allowance (L20894): the allowance for a unit of `headcount` at status `k`, from the setting's rules (or its %). */
export function ratioAllowance(
  headcount: number, k: string, lim: { rules?: Rules | null; rules_set?: boolean; allow: Record<string, number> },
): number {
  const rules = lim.rules && lim.rules.length && (lim.rules_set ?? true) ? lim.rules : tbRulesFromPct(lim.allow[k]);
  return tbRulesAllow(rules, headcount);
}

/** _tb_scope_key: the settings key of a scope. */
export function tbScopeKey(bg: string, unit = '', kind: TbKind = 'bg'): string {
  return TB_RATIO_KINDS[kind][2] + (bg || '') + (unit ? `|${unit}` : '');
}

// ---- the card's POST ----
export interface TbFollowGroup { bg: string; units: readonly { key: string }[] }
export interface TbLimitsParsed {
  op: string; bg: string; unit: string; on: boolean | null; ticks: TbTicks | null; pct: TbPct | null; rules: Rules | null;
}
const OPEN: Pick<TbLimitsParsed, 'on' | 'ticks' | 'pct' | 'rules'> = { on: null, ticks: null, pct: null, rules: null };

/** _tb_limits_parse (L20990): the card's POST (a string-valued form), checked whole: [the parsed save, null] or [null, the first problem]. */
export function limitsParse(
  form: Readonly<Record<string, string | undefined>>, follow: readonly TbFollowGroup[] | null | undefined, kind: TbKind = 'bg',
): [TbLimitsParsed, null] | [null, string] {
  const get = (k: string): string | undefined => (Object.prototype.hasOwnProperty.call(form, k) ? form[k] : undefined);
  const bg = (get('scope_bg') || '').trim();
  const unit = (get('scope_unit') || '').trim();
  const op = (get('tb_op') || 'save').trim();
  if (op !== 'save' && op !== 'use_parent' && op !== 'master') return [null, 'Unknown action for the Talent Box limits.'];
  const groups = follow || [];
  if (unit && !bg) return [null, 'Pick a business group before a unit.'];
  if (op === 'use_parent' && bg) return [{ op: 'use_parent', bg: cut(bg, 200), unit: cut(unit, 200), ...OPEN }, null];
  if (bg) {
    const g = groups.find((x) => x.bg === bg);
    if (!g) return [null, 'Pick a business group from the list.'];
    if (unit && !g.units.some((x) => x.key === unit)) return [null, 'Pick a unit from the list.'];
  }
  if (op === 'master') return [{ op: 'master', bg: '', unit: '', ...OPEN, on: get('tb_ratio_on') === '1' }, null];
  if (op === 'use_parent') {
    if (!bg) return [null, 'All BG is the top setting: it has nothing above it to follow.'];
    return [{ op: 'use_parent', bg, unit, ...OPEN }, null];
  }
  let pct: TbPct | null = null;
  const names = new Set(TB_LIMIT_CURVE_ROWS.flatMap(([c]) => TB_RATIO_STATUS_KEYS.map((s) => `tb_${c}_${s}`)));
  const posted = Object.keys(form).some((k) => names.has(k));
  if (kind === 'gradeh') {
    if (posted) return [null, 'The Grade H section has no curve shares to change.'];
  } else if (bg) {
    if (posted) return [null, 'The curve shares are group-wide: change them at All BG, not for one business group or unit.'];
  } else {
    pct = {};
    for (const [c, name] of TB_LIMIT_CURVE_ROWS) {
      const row: Record<string, number> = {};
      for (const [k, word] of TB_RATIO_STATUSES) {
        const [v, err] = limitFigure(get(`tb_${c}_${k}`), `${name}: the ${word} share`, true);
        if (err !== null) return [null, err];
        row[k] = v as number;
      }
      // Decimal(str(v)) sums exactly; every share has at most 2 decimals, so whole hundredths add exactly.
      const hundredths = Object.values(row).reduce((s, v) => s + Math.round(v * 100), 0);
      if (hundredths !== 10000) return [null, `${name}: the four shares add up to ${pyG(hundredths / 100)}%; they must add up to 100%.`];
      pct[c] = row;
    }
  }
  const rules = tbRulesNorm(cut(get('tb_rules') || '', 4000));
  if (rules === null) return [null, 'The allowance rules must be whole numbers: people from, to (blank on the last), and the allowance.'];
  const why = tbRulesProblem(rules);
  if (why) return [null, why];
  const ticks: TbTicks = {};
  for (const k of TB_RATIO_STATUS_KEYS) ticks[k] = get(`tb_tick_${k}`) === '1';
  const on = get('tb_ratio_on') === '1';
  if (on && !Object.values(ticks).some(Boolean)) return [null, 'Tick at least one talent status to check, or choose No limit.'];
  return [{ op: 'save', bg, unit, on, ticks, pct, rules }, null];
}

/** _tb_scope_words: a scope named in words ("All BG", a group, "<group>, <unit>"). */
export function scopeWords(
  bg: string, unit = '', names: { bg?: (bg: string) => string | null; company?: (bg: string, co: string) => string | null } = {},
): string {
  if (!bg) return 'All BG';
  const b = names.bg?.(bg) || bg;
  if (!unit) return b;
  return `${b}, ${names.company?.(bg, unit) || unit}`;
}

interface TbDiffSide { on: boolean; ticks: TbTicks; rules: Rules }
const wordOf = new Map(TB_RATIO_STATUSES);
const rulesEq = (a: Rules, b: Rules): boolean => a.length === b.length && a.every((r, i) => r[0] === b[i][0] && r[1] === b[i][1] && r[2] === b[i][2]);

/** _tb_scope_diff: what a scope's own setting changes against the one it would follow, in words. */
export function scopeDiff(own: TbDiffSide, parent: TbDiffSide): string[] {
  const out: string[] = [];
  if (!own.on && parent.on) return ['no limit'];
  if (own.on && !parent.on) out.push('checks the ratio');
  const ticked = TB_RATIO_STATUS_KEYS.filter((k) => own.ticks[k]).map((k) => wordOf.get(k) as string);
  if (!dictEq(own.ticks, parent.ticks)) out.push(`checks ${ticked.length ? ticked.join(' · ') : 'no status'}`);
  if (!rulesEq(own.rules, parent.rules)) out.push(`allowance ${tbRulesWords(own.rules)}`);
  return out;
}

/** _tb_limits_changes: the audit words for a save, old -> new. */
export function limitsChanges(
  was: TbDiffSide & { pct?: TbPct | null }, nu: TbDiffSide & { pct?: TbPct | null },
): string[] {
  const out: string[] = [];
  if (was.on !== nu.on) out.push(`${nu.on ? 'checked' : 'no limit'} (was ${was.on ? 'checked' : 'no limit'})`);
  for (const [k, w] of TB_RATIO_STATUSES) {
    if (was.ticks[k] !== nu.ticks[k]) out.push(`${w} ${nu.ticks[k] ? 'ticked' : 'unticked'}`);
  }
  if (nu.pct && Object.keys(nu.pct).length && was.pct && Object.keys(was.pct).length) {
    for (const [c, name] of TB_LIMIT_CURVE_ROWS) {
      const a = was.pct[c];
      const b = nu.pct[c];
      if (!dictEq(a, b)) {
        out.push(`${name}: ${TB_RATIO_STATUS_KEYS.filter((k) => a[k] !== b[k]).map((k) => `${wordOf.get(k)} ${pyG(b[k])}% (was ${pyG(a[k])}%)`).join(' · ')}`);
      }
    }
  }
  if (!rulesEq(was.rules, nu.rules)) out.push(`allowance ${tbRulesWords(nu.rules)} (was ${tbRulesWords(was.rules)})`);
  return out;
}
