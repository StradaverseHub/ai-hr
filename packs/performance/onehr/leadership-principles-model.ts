/** The Leadership Principle report's figures (OneHR `principle_breakdown` and the page's ranking). Pure: the page and the PDF share it. */
import type { Policy, Statement } from './model';
import { sourceFigure, sourceRound } from './source-numeric';

export type LpBand = 'Low' | 'Mid' | 'High';
export type LpPrinciple = { name: string; tagline: string; score: number; max: number; pct: number; band: LpBand };
export type LpPerson = {
  id: string; name: string; code: string; group: string; company: string; department: string; title: string; grade: string;
  panel: number; submitted: number; minimum: number;
  /** Null while fewer than the minimum have submitted; the principles are empty with it, as they add up to the score. */
  result: { score: number; max: number; band: LpBand } | null;
  principles: LpPrinciple[];
  /** Who submitted: filled for the super admin and nobody else. */
  raters: string[];
};
export type LpRanked = { name: string; tagline: string; mean: number; max: number; pct: number; rank: number };
export type LpReport = {
  cycle: string; lowMaxPct: number; midMaxPct: number; namesRaters: boolean;
  groups: { id: string; name: string }[]; companies: { id: string; name: string }[]; grades: string[];
  chosen: { group: string; company: string; grade: string };
  people: LpPerson[]; scored: number; strongest: LpRanked[]; weakest: LpRanked[];
};
type Cuts = Pick<Policy, 'lowMaxPct' | 'midMaxPct'>;

/** The cycle's cut-offs, applied to the unrounded score. A principle's cut points are the same shares of its own maximum. */
export const lpBand = (score: number, max: number, cuts: Cuts): LpBand =>
  100 * score <= cuts.lowMaxPct * max ? 'Low' : 100 * score <= cuts.midMaxPct * max ? 'Mid' : 'High';

const points = (s: Statement) => (s.future ? 1.5 : 1);

/** Weighted points per principle, meaned over everyone who submitted, in the framework's order. */
export function lpBreakdown(statements: Statement[], given: Record<string, 'yes' | 'no'>[], cuts: Cuts): LpPrinciple[] {
  if (!given.length) return [];
  const byName = new Map<string, Statement[]>();
  for (const s of statements) byName.set(s.principle, [...(byName.get(s.principle) ?? []), s]);
  return [...byName].map(([name, own]) => {
    const max = own.reduce((n, s) => n + points(s), 0);
    const score = own.reduce((n, s) => n + points(s) * given.filter((a) => a[s.id] === 'yes').length, 0) / given.length;
    return {
      name, tagline: own.find((s) => s.principleDescription)?.principleDescription ?? '',
      score: sourceFigure(score)!, max: sourceFigure(max)!, pct: sourceRound((100 * score) / max), band: lpBand(score, max, cuts),
    };
  });
}

/** The two strongest and two weakest principles over the scored people given; the weakest comes first in its list. */
export function lpRanking(people: LpPerson[]): Pick<LpReport, 'scored' | 'strongest' | 'weakest'> {
  const sums = new Map<string, { tagline: string; max: number; sum: number; n: number }>();
  const scored = people.filter((p) => p.result);
  for (const p of scored) for (const x of p.principles) {
    const at = sums.get(x.name) ?? { tagline: x.tagline, max: x.max, sum: 0, n: 0 };
    at.sum += x.score; at.n++;
    sums.set(x.name, at);
  }
  const ranked = [...sums].map(([name, x]) => ({
    name, tagline: x.tagline, max: x.max, mean: x.sum / x.n, pct: Math.round((100 * (x.sum / x.n)) / x.max),
  })).sort((a, b) => b.mean - a.mean).map((x, i) => ({ ...x, rank: i + 1 }));
  return { scored: scored.length, strongest: ranked.slice(0, 2), weakest: ranked.slice(-2).reverse() };
}
