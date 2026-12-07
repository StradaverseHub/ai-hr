/**
 * TypeScript port of OneHR's scoring, band, talent and career pure rules at the parity baseline `cc994df2`
 * (ai-hr rewrite P1 slice 2a).
 *
 * Each function mirrors the OneHR definition named in its comment, recorded in scripts/onehr-parity/parity-manifest.json,
 * argument for argument, and is held to the re-derived fixture by test/onehr-parity-rules-cc994df2.test.ts. Python
 * semantics the rules rely on (truthiness, float() and int() parsing, slicing by code point) are reproduced here, not
 * approximated. Assessment rules only, never pay.
 */
import { pctBTransform, pctMechanismBBase, pctMechanismBExcellence, ratingMechanismA, type Method } from './source-scorers';

/** OneHR `PM_BAND_ORDER` / `PM_BAND_LABELS`. */
export const pmBandOrder = ['UA', 'BE', 'ME', 'AE', 'OU'] as const;
/** OneHR `TC_LADDER_TOP`: the grade a job's own ladder stops at unless the job lists its own. */
export const tcLadderTopDefault = 20;

type Py = unknown;
/** Python truthiness: None, False, 0, '', [] and {} are false. */
export function pyTruthy(v: Py): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

/** Python `float(text)` on an already stripped string: digits with single underscores, a fraction, an exponent, or
 * inf / infinity / nan in any case. Throws where Python raises ValueError. */
export function pyFloat(text: string): number {
  const s = text.trim();
  if (/^[+-]?(inf|infinity)$/i.test(s)) return s.startsWith('-') ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(s)) return NaN;
  const d = '\\d(?:_?\\d)*';
  if (!new RegExp(`^[+-]?(?:${d}(?:\\.(?:${d})?)?|\\.${d})(?:[eE][+-]?${d})?$`).test(s)) throw new Error('ValueError');
  return Number(s.replaceAll('_', ''));
}

/** Python `str(v).strip()[:cap]` for the scalar kinds OneHR's `clean()` accepts. A float that is a whole number
 * reads back from JSON without its ".0", so it prints as Python's int would: keep such values out of cases. */
const pyStr = (v: string | number | boolean) => (typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v));
/** Python `round(v, 2)` for v >= 0: correctly rounded on the double's exact value (toFixed does that), and an exact
 * tie (only a multiple of 1/8 can be one) goes to the even hundredth. `3.005` is 3.00 here, as in Python. */
export function pyRound2(v: number): number {
  if (Number.isInteger(v * 8) && v.toFixed(3).endsWith('5')) {
    const n = Math.floor(v * 100);
    return (n % 2 === 0 ? n : n + 1) / 100;
  }
  return Number(v.toFixed(2));
}
const capText = (s: string, cap: number) => Array.from(s.trim()).slice(0, cap).join('');

// ---- scoring and scale --------------------------------------------------------------------------------------------

export type MechanismCfg = { mechanism: 'A' | 'B'; variant: 'base' | 'excellence' | string };
export type KpiLine = {
  method: Method; rate1: number; rate2: number; rate3: number; rate4: number; rate5: number;
  threshold: number; target: number; excellence: number; multiple: number | null; rating_line?: Py;
};

/** OneHR `pm_score_kpi_line`: null until submitted; a rating line, or a Mechanism A group, scores 1-5 against
 * Rate 1-5; otherwise Mechanism B by the group's variant. A null multiple reads as 0 (capped at 100). */
export function scoreKpiLine(cfg: MechanismCfg, t: KpiLine, actual: number | null): { mechanism: string; value: number } | null {
  if (actual === null || actual === undefined) return null;
  if (pyTruthy(t.rating_line) || cfg.mechanism === 'A')
    return { mechanism: 'A', value: ratingMechanismA(actual, t.method, t.rate1, t.rate2, t.rate3, t.rate4, t.rate5) };
  const value = cfg.variant === 'excellence'
    ? pctMechanismBExcellence(actual, t.method, t.threshold, t.target, t.excellence)
    : pctMechanismBBase(actual, t.method, t.threshold, t.target, t.multiple || 0);
  return { mechanism: cfg.mechanism, value };
}

type Rates = Partial<Record<'rate1' | 'rate2' | 'rate3' | 'rate4' | 'rate5', number | null>>;
const ratesOf = (t: Rates) => [t.rate1, t.rate2, t.rate3, t.rate4, t.rate5].map((r) => r ?? null);

/** OneHR `pm_ladder_monotonic`: Rate 1-5 strictly rise ('more') or strictly fall (anything else); a missing rung fails. */
export function ladderMonotonic(t: Rates, method: string): boolean {
  const r = ratesOf(t);
  if (r.some((x) => x === null)) return false;
  const pairs = r.slice(1).map((b, i) => [r[i] as number, b as number]);
  return method === 'more' ? pairs.every(([a, b]) => a < b) : pairs.every(([a, b]) => a > b);
}

export type Approval = { action: string; adjusted_value: number | null; original_value: number | null };
/** OneHR `pm_effective_value`: the last approval step's outcome, else the self-submitted value, else null. */
export function effectiveValue(t: { approvals?: Approval[] | null; result?: { actual_value: number | null } | null }): number | null {
  const approvals = t.approvals ?? [];
  if (approvals.length) {
    const last = approvals[approvals.length - 1];
    return last.action === 'adjust' ? last.adjusted_value : last.original_value;
  }
  return t.result ? t.result.actual_value : null;
}

/** OneHR `pm_scale_error`: null when a line's scale can be scored, else why not. Missing values pass (the caller's
 * completeness check). Only the `dict` form of `vals` is ported; ai-hr has no sqlite rows. */
export function scaleError(cfg: MechanismCfg | null, method: string | null, vals: Rates & {
  threshold?: number | null; target?: number | null; excellence?: number | null;
}, kpiName?: string | null): string | null {
  const name = kpiName ? `'${kpiName}': ` : '';
  const more = (method || 'more') !== 'less';
  if (!cfg) return null;
  if (cfg.mechanism === 'A') {
    const r = ratesOf(vals);
    if (r.some((x) => x === null)) return null;
    for (let i = 1; i < 5; i++) {
      const a = r[i - 1] as number, b = r[i] as number;
      if (a === b) return `${name}Rate ${i + 1} can't be the same as Rate ${i}: each rating needs its own figure.`;
      if (more && b < a) return `${name}Rate ${i + 1} must be higher than Rate ${i}: higher is better, so the figures rise from Rate 1 to Rate 5.`;
      if (!more && b > a) return `${name}Rate ${i + 1} must be lower than Rate ${i}: lower is better, so the figures fall from Rate 1 to Rate 5.`;
    }
    return null;
  }
  const thr = vals.threshold ?? null, tgt = vals.target ?? null;
  if (tgt === null) return null;
  if (tgt === 0) return `${name}The target can't be 0: achievement is worked out against the target.`;
  if (thr !== null && more && thr >= tgt) return `${name}The threshold must be below the target: higher is better.`;
  if (thr !== null && !more && thr <= tgt) return `${name}The threshold must be above the target: lower is better.`;
  if (cfg.variant === 'excellence') {
    const exc = vals.excellence ?? null;
    if (exc !== null && pctBTransform(exc, (method || 'more') as Method, tgt) < 100 - 1e-9)
      return more
        ? `${name}The excellence must be at or beyond the target: higher is better, so it sits at or above the target.`
        : `${name}The excellence must be at or beyond the target: lower is better, so it sits at or below the target.`;
  }
  return null;
}

// ---- bands and curves ---------------------------------------------------------------------------------------------

/** OneHR `pm_band_distance`: how many bands apart; 0 for an unrecognised band. */
export function bandDistance(from: string | null, to: string | null): number {
  const a = pmBandOrder.indexOf(from as never), b = pmBandOrder.indexOf(to as never);
  return a < 0 || b < 0 ? 0 : Math.abs(b - a);
}

/** OneHR `pm_curve_key_for_pct`: '<70' negative, 70-130 normal (both ends), '>130' positive; unset is normal. */
export function curveKeyForPct(pct: number | null): 'negative' | 'normal' | 'positive' {
  if (pct === null || pct === undefined) return 'normal';
  if (pct < 70) return 'negative';
  if (pct > 130) return 'positive';
  return 'normal';
}

const indexIn = (order: readonly string[], band: string) => {
  const i = order.indexOf(band);
  if (i < 0) throw new Error(`ValueError: ${band} is not in the band order`);
  return i;
};

export type BlendMode = { mode: 'blend' | 'replace' | 'after' | string; bg: number; chief: number };
/** OneHR `calib_suggest`: [suggested band or null, the halfway tie as 'ME or AE' or null, why]. */
export function calibSuggest(bgBand: string | null, chiefBand: string | null, m: BlendMode,
  order?: readonly string[] | null): [string | null, string | null, string] {
  if (!chiefBand) return [bgBand, null, "only the BG CEO's call is in"];
  if (!bgBand || m.mode === 'replace' || m.mode === 'after')
    return [chiefBand, null, "the Group Chief's call" + (bgBand ? '' : ' (no BG CEO call)')];
  if (bgBand === chiefBand) return [bgBand, null, 'both calls agree'];
  const o = [...(order && order.length ? order : pmBandOrder)];
  const x = (indexIn(o, bgBand) * m.bg + indexIn(o, chiefBand) * m.chief) / 100;
  const lo = Math.floor(x);
  if (Math.abs(x - lo - 0.5) < 1e-9) return [null, `${o[lo]} or ${o[lo + 1]}`, 'halfway between the two calls'];
  return [o[Math.round(x)], null, 'the blend of the two calls'];
}

/** OneHR `bu_blend_n`: several calibrators' bands, weighted and averaged; exactly halfway takes the LOWER band; a part
 * with no band (or no weight) is left out and the others share its weight. Null when no part has a band. */
export function buBlendN(parts: readonly (readonly [string | null, number | null])[], order: readonly string[]): string | null {
  const o = [...order];
  const ps = parts.filter(([b, w]) => b !== null && o.includes(b) && (w || 0) > 0).map(([b, w]) => [o.indexOf(b as string), w as number]);
  if (!ps.length) return null;
  const x = ps.reduce((s, [i, w]) => s + i * w, 0) / ps.reduce((s, [, w]) => s + w, 0);
  const lo = Math.floor(x + 1e-9);
  return x - lo <= 0.5 + 1e-9 ? o[lo] : o[Math.min(lo + 1, o.length - 1)];
}

/** OneHR `_band_five_from_form`: [{label: start}, null] or [null, why]. UA starts at 1.00; BE..OU are numbers from
 * 1.00 to 5.00 with at most two decimals, each strictly above the one before. Commas are removed before reading. */
export function bandFiveFromForm(form: Record<string, string | null | undefined>): [Record<string, number> | null, string | null] {
  const out: Record<string, number> = { UA: 1.0 };
  for (const lab of pmBandOrder.slice(1)) {
    const raw = (form[`min_${lab}`] || '').trim().replaceAll(',', '');
    if (!raw) return [null, `Enter where ${lab} starts.`];
    let v: number;
    try { v = pyFloat(raw); } catch { return [null, `${lab} must start at a number.`]; }
    if (!Number.isFinite(v) || v < 1 || v > 5) return [null, `${lab} must start between 1.00 and 5.00.`];
    if (Math.abs(v * 100 - Math.round(v * 100)) > 1e-6)
      return [null, `${lab} must use at most two decimals (e.g. ${pyRound2(v).toFixed(2)}).`];
    out[lab] = pyRound2(v);
  }
  for (let i = 1; i < pmBandOrder.length; i++) {
    const prev = pmBandOrder[i - 1], lab = pmBandOrder[i];
    if (!(out[lab] > out[prev])) return [null, `${lab} must start higher than ${prev} (${out[prev].toFixed(2)}).`];
  }
  return [out, null];
}

// ---- talent -------------------------------------------------------------------------------------------------------

/** OneHR `potential_band` with its thresholds passed in: both cut-offs inclusive. OneHR falls back to the settings
 * table (`get_thresholds`) when none are given; ai-hr's caller always passes them, so a missing pair throws. */
export function potentialBand(score: number | null, thresholds?: readonly [number, number] | null): 'Low' | 'Mid' | 'High' | null {
  if (score === null || score === undefined) return null;
  if (!thresholds || !thresholds.length) throw new Error('get_thresholds reads settings: pass the thresholds');
  const [lowMax, midMax] = thresholds;
  if (score <= lowMax) return 'Low';
  if (score <= midMax) return 'Mid';
  return 'High';
}

// ---- career -------------------------------------------------------------------------------------------------------

/** OneHR `_jg_rank`: Python `int(jg)`, and 0 (below every real grade) for a letter grade or anything unreadable. */
export function jgRank(jg: Py): number {
  if (typeof jg === 'boolean') return jg ? 1 : 0;
  if (typeof jg === 'number') return Number.isFinite(jg) ? Math.trunc(jg) : 0;
  if (typeof jg === 'string') {
    const s = jg.trim();
    return /^[+-]?\d(?:_?\d)*$/.test(s) ? Number.parseInt(s.replaceAll('_', ''), 10) : 0;
  }
  return 0;
}

export type CareerRole = { grade?: Py; next_step?: Py; [k: string]: Py };
/** OneHR `_career_cap_grades`: roles within `span` grades above the current one (never below), plus the next step of
 * the person's own job wherever it sits above. No-op when the current grade is unknown. */
export function careerCapGrades<R extends CareerRole>(roles: R[], current: Py, span = 2): R[] {
  if (current === null || current === undefined) return roles;
  const cur = jgRank(current);
  return roles.filter((r) => {
    const d = jgRank(r.grade) - cur;
    return (d >= 0 && d <= span) || (pyTruthy(r.next_step) && d > 0);
  });
}

/** OneHR `tc_ladder_top`: the job's own listed top, else TC_LADDER_TOP. A listed entry without `top` is the default. */
export function tcLadderTop(tops: Record<string, Record<string, Py> | null>, base: string): Py {
  const entry = tops[base];
  const row = pyTruthy(entry) ? (entry as Record<string, Py>) : {};
  return Object.hasOwn(row, 'top') ? row.top : tcLadderTopDefault;
}

export type IdpGoal = {
  title: string; area: string; item_ids: string[];
  action_experience: string; action_exposure: string; action_education: string;
};
/** OneHR `_pm_parse_idp_goals`: the model's JSON array of goals, keeping only goals that cite at least one id this
 * person's own results produced and that have words; fields capped; at most `maxGoals`. [] on anything unparseable.
 * JSON.parse is stricter than Python's json.loads only on NaN / Infinity, which OneHR's prompt never asks for. */
export function parseIdpGoals(raw: string | null, validIds: readonly string[], maxGoals: number): IdpGoal[] {
  let text = (raw || '').trim();
  if (text.startsWith('```')) {
    text = text.replace(/^`+|`+$/g, '').trim();
    if (text.slice(0, 4).toLowerCase() === 'json') text = text.slice(4).trim();
  }
  const i = text.indexOf('['), j = text.lastIndexOf(']');
  if (i === -1 || j === -1 || j < i) return [];
  let data: unknown;
  try { data = JSON.parse(text.slice(i, j + 1)); } catch { return []; }
  if (!Array.isArray(data)) return [];
  const clean = (v: unknown, cap: number) =>
    typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? capText(pyStr(v), cap) : '';
  const iter = (v: unknown): unknown[] => {
    if (!pyTruthy(v)) return [];
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') return Array.from(v);
    if (typeof v === 'object') return Object.keys(v as object);
    throw new TypeError('item_ids is not iterable');
  };
  const goals: IdpGoal[] = [];
  for (const item of data) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const it = item as Record<string, unknown>;
    const ids = iter(it.item_ids).filter((x): x is string => typeof x === 'string' && validIds.includes(x));
    const area = clean(it.area, 200), title = clean(it.title, 120);
    if (!ids.length || !(area || title)) continue;
    goals.push({
      title: title || area, area: area || title, item_ids: ids,
      action_experience: clean(it.experience, 1000), action_exposure: clean(it.exposure, 1000),
      action_education: clean(it.education, 1000),
    });
    if (goals.length >= maxGoals) break;
  }
  return goals;
}
