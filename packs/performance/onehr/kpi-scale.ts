/**
 * OneHR `pm_scale_error`: why a KPI line's scale cannot be accepted when it is set, in OneHR's words, or null.
 * A missing figure passes here: completeness is the caller's own check. This gates setting a scale, not scoring one
 * that is already stored (two equal rates still score, as in OneHR).
 */
import type { Scoring } from './model';
import { pctBTransform } from './source-scorers';

export function scaleError(s: Scoring, title?: string): string | null {
  const name = title ? `'${title}': ` : '';
  const more = s.method === 'more';
  if (s.mechanism === 'A') {
    if (s.rates.some((rate) => rate == null)) return null;
    const rates = s.rates as number[];
    for (let i = 1; i < 5; i += 1) {
      const a = rates[i - 1]!, b = rates[i]!;
      if (a === b) return `${name}Rate ${i + 1} can't be the same as Rate ${i}: each rating needs its own figure.`;
      if (more && b < a) return `${name}Rate ${i + 1} must be higher than Rate ${i}: higher is better, so the figures rise from Rate 1 to Rate 5.`;
      if (!more && b > a) return `${name}Rate ${i + 1} must be lower than Rate ${i}: lower is better, so the figures fall from Rate 1 to Rate 5.`;
    }
    return null;
  }
  const { threshold, target, excellence } = s;
  if (target == null) return null;
  if (target === 0) return `${name}The target can't be 0: achievement is worked out against the target.`;
  if (threshold != null && more && threshold >= target) return `${name}The threshold must be below the target: higher is better.`;
  if (threshold != null && !more && threshold <= target) return `${name}The threshold must be above the target: lower is better.`;
  if (s.variant === 'excellence' && excellence != null && pctBTransform(excellence, s.method, target) < 100 - 1e-9) {
    return more
      ? `${name}The excellence must be at or beyond the target: higher is better, so it sits at or above the target.`
      : `${name}The excellence must be at or beyond the target: lower is better, so it sits at or below the target.`;
  }
  return null;
}
