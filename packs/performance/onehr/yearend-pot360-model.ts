// The 360 potential score, ported from OneHR's `subject_band` (unpinned) and what it calls: `_subject_assessor_scores`,
// `_score_band_adjusted` (extreme raters), `combined_potential` (the competency blend) and `potential_band`. Pure: the
// caller loads the rows. `assessorId` is an input only; no result carries a rater, an answer or a score.
import { pyInt } from './midyear-competency-model';
import { pyFloatParse } from './midyear-py-text';

export type PotBand = 'Low' | 'Mid' | 'High';
export interface Points { dc: number; dn: number; vc: number; vn: number }
export interface Tier { n: number; min: number; max: number }

export interface Pot360Rules {
  /** The cycle's own row; null when there is none. `pts360` / `ptsTc` are the four columns dc, dn, vc, vn. */
  cycle: {
    noPotential: number | null; tiersJson: string | null; lowMax: number | null; midMax: number | null;
    pts360: readonly (number | null)[]; ptsTc: readonly (number | null)[];
  } | null;
  /** `min_valid` of the request's config cycle (the viewed cycle for an admin, else the active one). */
  configMinValid: number | null;
  /** app_settings rows by key. */
  settings: Readonly<Record<string, string | null | undefined>>;
  /** The cycle's statements counted by tier. */
  statements: readonly { tierN: number; isFuture: number | null; count: number }[];
  /** `tc_band_weights`. */
  bandWeights: readonly { jobGrade: string; w360: number; wTech: number }[];
  /** Cycle-wide answer counts per rater (submitted, not archived; no admin or demo account). Unanswered rows count in `total`. */
  raterMarks: readonly { assessorId: number; total: number; yes: number; no: number }[];
}

export interface Pot360Subject {
  subjectId: number;
  jobGrade: string | null;
  /** Submitted, not archived ratings of this person in this cycle, in assessor id order, answers by statement id (the order OneHR
   *  reads them, so the float sums match); every answered row. */
  ratings: readonly { assessorId: number; answers: readonly { isFuture: number | null; answer: string | null }[] }[];
  /** The person's competency assessment for the cycle, with every assigned line and its two answers. */
  tc: { status: string; lines: readonly { isFuture: number | null; answer: string | null; managerAnswer: string | null }[] } | null;
  /** The chair's direct report with the Chairman's Competency tick off: a submitted assessment counts. */
  tcUnreviewedCounts: boolean;
}

export interface Pot360Row { subjectId: number; band: PotBand | null; scoreValid: boolean }

const DEFAULT_TIERS: readonly Tier[] = [
  { n: 1, min: 12, max: 14 }, { n: 2, min: 15, max: 17 }, { n: 3, min: 18, max: 20 }, { n: 4, min: 21, max: 23 },
];
const ENGINE_POINTS: Points = { dc: 1, dn: 1.5, vc: 0, vn: 0 };
const DEFAULT_LOW_MAX = 14;
const DEFAULT_MID_MAX = 26;
const DEFAULT_EXTREMES = 5;
const DEFAULT_MIN_VALID = 4;

function parsed(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
const nonEmpty = (v: unknown): v is readonly Tier[] => Array.isArray(v) && v.length > 0;

/** effective_tiers: the cycle's own, else the `tiers` setting, else the four built in. */
function effectiveTiers(tiersJson: string | null | undefined, setting: string | null | undefined): readonly Tier[] {
  const own = parsed(tiersJson);
  if (nonEmpty(own)) return own;
  const set = parsed(setting);
  return nonEmpty(set) ? set : DEFAULT_TIERS;
}
const tiersOf = (r: Pot360Rules): readonly Tier[] => effectiveTiers(r.cycle?.tiersJson, r.settings['tiers']);

/** tier_for_grade: a grade that is not a number reads as 12; outside every tier, the first or the last. */
function tierN(r: Pot360Rules, jobGrade: string | null): number { return tierIn(tiersOf(r), jobGrade); }
/** The same tier from the cycle's own tiers and the `tiers` setting, for a reader without the rest of the rules. */
export function tierForGrade(tiersJson: string | null, setting: string | null | undefined, jobGrade: string | null): number {
  return tierIn(effectiveTiers(tiersJson, setting), jobGrade);
}
function tierIn(tiers: readonly Tier[], jobGrade: string | null): number {
  const level = pyInt(jobGrade) ?? 12;
  const hit = tiers.find((t) => t.min <= level && level <= t.max);
  return (hit ?? (level <= tiers[0]!.max ? tiers[0]! : tiers[tiers.length - 1]!)).n;
}

/** points_for: the cycle's four columns if all are set, else the setting, else the engine's. */
function pointsFor(r: Pot360Rules, kind: '360' | 'tc'): Points {
  const cols = (kind === '360' ? r.cycle?.pts360 : r.cycle?.ptsTc) ?? [];
  let v: unknown = cols.length === 4 && cols.every((x) => x !== null) ? cols : null;
  v ??= parsed(r.settings[kind === '360' ? 'points_360' : 'points_tc']);
  if (!Array.isArray(v) || v.length !== 4 || !v.every((x) => typeof x === 'number')) return ENGINE_POINTS;
  const [dc, dn, vc, vn] = v as number[];
  return { dc: dc!, dn: dn!, vc: vc!, vn: vn! };
}

/** points_earned: 'yes' is Demonstrate, 'no' is Developing, anything else earns nothing. */
function earned(p: Points, isFuture: number | null, answer: string): number {
  if (answer === 'yes') return isFuture ? p.dn : p.dc;
  if (answer === 'no') return isFuture ? p.vn : p.vc;
  return 0;
}

// Python 3.11 sum(): plain left to right.
const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** combined_potential's band_score: the 360 average, blended with the reviewed competency score where it counts. */
function bandScore(r: Pot360Rules, s: Pot360Subject, avg360: number | null, max360: number): number | null {
  if (avg360 === null || !max360 || r.cycle?.noPotential) return null;
  const grade = s.jobGrade === null ? '' : s.jobGrade.trim();
  const w = r.bandWeights.find((x) => x.jobGrade === grade) ?? { w360: 100, wTech: 0 };
  const statusCounts = s.tc && (s.tc.status === 'reviewed' || (s.tcUnreviewedCounts && s.tc.status === 'submitted'));
  if (!statusCounts || !w.wTech) return avg360;
  const p = pointsFor(r, 'tc');
  let score = 0;
  let max = 0;
  let answered = 0;
  for (const line of s.tc!.lines) {
    const weight = line.isFuture ? p.dn : p.dc;
    max += weight;
    const answer = line.managerAnswer || line.answer; // Python `or`: an empty string falls back too
    if (answer === null) continue;
    answered += 1;
    score += earned(p, line.isFuture, answer);
  }
  if (!answered || !max) return avg360;
  // the same float operations, in the same order, as `_potential_blend`
  const pct360 = (avg360 / max360) * 100;
  const top = max360 + max;
  const c3 = ((pct360 * w.w360) / 100 / 100) * top;
  const ct = (((score / max) * 100 * w.wTech) / 100 / 100) * top;
  return ((c3 + ct) / top) * max360;
}

/** potential_band with the cycle's thresholds over the global ones. */
function bandOf(r: Pot360Rules, score: number | null): PotBand | null {
  // a threshold setting that is not a number raises, as OneHR does
  const global = (key: string, fallback: number) => {
    const v = r.settings[key];
    return v === undefined ? fallback : pyFloatParse(v ?? '');
  };
  const low = global('low_max', DEFAULT_LOW_MAX);
  const mid = global('mid_max', DEFAULT_MID_MAX);
  if (score === null) return null;
  if (score <= (r.cycle?.lowMax ?? low)) return 'Low';
  return score <= (r.cycle?.midMax ?? mid) ? 'Mid' : 'High';
}

function extremes(r: Pot360Rules) {
  const num = (key: string) => {
    const v = r.settings[key];
    if (v === undefined) return DEFAULT_EXTREMES;
    try { return pyFloatParse(v ?? ''); } catch { return DEFAULT_EXTREMES; }
  };
  const on = r.settings['extremes_adjust_enabled'] === '1';
  return {
    bonus: num('extremes_bonus_points'),
    penalty: num('extremes_penalty_points'),
    bonusIds: new Set(on ? r.raterMarks.filter((m) => m.no === m.total).map((m) => m.assessorId) : []),
    penaltyIds: new Set(on ? r.raterMarks.filter((m) => m.yes === m.total).map((m) => m.assessorId) : []),
  };
}

/** min_valid_submissions: one for a letter grade, else the config cycle's, else the setting, else 4. */
function minValid(r: Pot360Rules, jobGrade: string | null): number {
  if (jobGrade !== null && pyInt(jobGrade) === null) return 1;
  if (r.configMinValid) return Math.trunc(r.configMinValid);
  const set = r.settings['min_valid'];
  return (set ? pyInt(set) : null) ?? DEFAULT_MIN_VALID;
}

/** Every person's unpinned 360 band and whether enough raters submitted. The band is worked out either way. */
export function pot360(rules: Pot360Rules, subjects: readonly Pot360Subject[]): Pot360Row[] {
  const p360 = pointsFor(rules, '360');
  const x = extremes(rules);
  return subjects.map((s) => {
    const tn = tierN(rules, s.jobGrade);
    let cur = 0;
    let fut = 0;
    for (const st of rules.statements) {
      if (st.tierN !== tn) continue;
      if (st.isFuture === 1) fut += st.count;
      else cur += st.count;
    }
    const ceiling = cur * p360.dc + fut * p360.dn;
    const floor = cur * p360.vc + fut * p360.vn;
    const scores = s.ratings.map((rating) => {
      let total = 0;
      for (const a of rating.answers) if (a.answer !== null) total += earned(p360, a.isFuture, a.answer);
      if (x.bonusIds.has(rating.assessorId)) return Math.min(total + x.bonus, ceiling);
      if (x.penaltyIds.has(rating.assessorId)) return Math.max(total - x.penalty, floor);
      return total;
    });
    const avg = scores.length ? mean(scores) : null;
    return {
      subjectId: s.subjectId,
      band: bandOf(rules, bandScore(rules, s, avg, ceiling)),
      scoreValid: scores.length >= minValid(rules, s.jobGrade),
    };
  });
}
