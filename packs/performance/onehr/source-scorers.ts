/**
 * TypeScript port of OneHR's four pure scorers at the parity baseline `cc994df2` (ai-hr rewrite P1 slice 1).
 *
 * Each function mirrors the OneHR definition of the same name recorded in scripts/onehr-parity/parity-manifest.json,
 * argument for argument, and is held to the re-derived fixture by test/onehr-parity-cc994df2.test.ts. The native
 * scorer (model.ts `scoreKPI`) still follows a644fd6; moving it onto these rules is P2 step 5, not this slice.
 * Assessment rules only, never pay.
 */
import type { PMBand, PotentialBand } from './model';

export type Method = 'more' | 'less';
export type Talent = 'PIP/Improvement' | 'Solid Core' | 'Star' | 'Super Star';

/** OneHR `pm_rating_mechanism_a`: strict floor against Rate1-5, inclusive thresholds, never below 1. */
export function ratingMechanismA(actual: number, method: Method, ...rates: [number, number, number, number, number]): number {
  let rating = 1;
  rates.forEach((threshold, i) => { if (method === 'more' ? actual >= threshold : actual <= threshold) rating = i + 1; });
  return rating;
}

/**
 * OneHR `pm_pct_b_transform`: `value` against the target as a raw %. Lower is better mirrors (2 - value/target).
 * A negative target (a loss) reads the other way round: flip = (method is not 'more') XOR (target < 0).
 * A zero target is refused where the scale is set, so it is never divided by here.
 */
export function pctBTransform(value: number, method: Method, target: number): number {
  return (method !== 'more') !== (target < 0) ? (1 + (1 - value / target)) * 100 : value / target * 100;
}

/** OneHR `pm_apply_multiple`: never below 0; up to 100 as it is; `multiple` scales only the excess over 100. */
export function applyMultiple(raw: number, multiple: number): number {
  if (raw <= 0) return 0;
  if (raw <= 100) return raw;
  return 100 + (raw - 100) * (multiple / 100);
}

/** The zero gate, inclusive both ways: reaching the threshold still scores 0. */
const gated = (actual: number, method: Method, threshold: number) => method === 'more' ? actual <= threshold : actual >= threshold;

/** OneHR `pm_pct_mechanism_b_base`: zero gate, transform, multiplier; never below 0%. */
export function pctMechanismBBase(actual: number, method: Method, threshold: number, target: number, multiple: number): number {
  if (gated(actual, method, threshold)) return 0;
  return applyMultiple(pctBTransform(actual, method, target), multiple);
}

/** OneHR `pm_pct_mechanism_b_excellence`: zero gate, transform, capped at Excellence's own %; never below 0%. */
export function pctMechanismBExcellence(actual: number, method: Method, threshold: number, target: number, excellence: number): number {
  if (gated(actual, method, threshold)) return 0;
  const out = Math.min(pctBTransform(actual, method, target), pctBTransform(excellence, method, target));
  return out > 0 ? out : 0;
}

/** OneHR `TALENT_BOX_CATEGORIES`, keyed potential then performance band. */
export const talentBoxCategories: Readonly<Record<PotentialBand, Readonly<Record<PMBand, Talent>>>> = {
  High: { UA: 'PIP/Improvement', BE: 'Solid Core', ME: 'Star', AE: 'Super Star', OU: 'Super Star' },
  Mid: { UA: 'PIP/Improvement', BE: 'PIP/Improvement', ME: 'Solid Core', AE: 'Star', OU: 'Star' },
  Low: { UA: 'PIP/Improvement', BE: 'PIP/Improvement', ME: 'Solid Core', AE: 'Solid Core', OU: 'Solid Core' },
};

/** OneHR `talent_category`: null when either axis is missing or not a known band. */
export function talentCategory(performance: string | null, potential: string | null): Talent | null {
  if (!performance || !potential) return null;
  return Object.hasOwn(talentBoxCategories, potential) && Object.hasOwn(talentBoxCategories[potential as PotentialBand], performance)
    ? talentBoxCategories[potential as PotentialBand][performance as PMBand] : null;
}
