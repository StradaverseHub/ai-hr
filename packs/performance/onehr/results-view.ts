/**
 * The KPI results card, read only. The server works out every line's score, the overall and its band; a screen prints
 * them and never computes one. The person sees their own card at any time. The line manager sees it once the results are
 * submitted, and until then is told only that they are not. Nobody else is served here.
 */
import { withPerformanceTenant } from '../../../core/module-gate';
import type { SessionContext } from '../../../db/client';
import { bandFor, overallScore, type KPI, type PMBand, type Policy, type Scoring } from './model';
import { pctMechanismBBase, pctMechanismBExcellence, ratingMechanismA } from './source-scorers';
import { isManager, isSelf, loadReview } from './review-access';

export type KpiResultLine = Pick<KPI, 'id' | 'title' | 'category' | 'description' | 'unit' | 'weightBp' | 'scoring' | 'setting' | 'actual' | 'note'> & {
  /** A rating (mechanism A) or an achievement percentage (B); null while there is no result or the scale is incomplete. */
  score: number | null;
};
export type KpiResults = {
  lines: KpiResultLine[];
  /** Shown only when every line has a score: a partial figure is never given as the overall. */
  overall: { mechanism: Scoring['mechanism'] | null; score: number | null; band: PMBand | null };
  /** Why there is no overall or no band yet, in words for the screen. */
  blocked: string | null;
};
export type KpiResultsView = { reviewId: string; name: string; viewer: 'self' | 'manager'; submittedAt: Date | null; remark: string } & (
  | ({ available: true } & KpiResults)
  | { available: false }
);

function lineScore(kpi: KPI): number | null {
  if (kpi.actual == null) return null;
  // OneHR and the rating record score any scale whose figures are all there, in order or not; one with a figure missing has no score.
  const s = kpi.scoring;
  if (s.mechanism === 'A') return s.rates.some(n => n === null) ? null : ratingMechanismA(kpi.actual, s.method, ...s.rates as [number, number, number, number, number]);
  if (s.threshold === null || !s.target) return null;
  if (s.variant === 'base') return pctMechanismBBase(kpi.actual, s.method, s.threshold, s.target, s.multiple ?? 0);
  return s.excellence === null ? null : pctMechanismBExcellence(kpi.actual, s.method, s.threshold, s.target, s.excellence);
}

/** The person's own figures, never the approver's: an approved value belongs to moderation, not to this card. */
export function kpiResults(kpis: readonly KPI[], policy: Pick<Policy, 'aBands' | 'bBands'>, companyId: string): KpiResults {
  const lines = kpis.map(k => ({
    id: k.id, title: k.title, category: k.category, description: k.description, unit: k.unit, weightBp: k.weightBp,
    scoring: k.scoring, setting: k.setting, actual: k.actual, note: k.note, score: lineScore(k),
  }));
  const none = (blocked: string, mechanism: Scoring['mechanism'] | null = null): KpiResults =>
    ({ lines, overall: { mechanism, score: null, band: null }, blocked });
  if (!lines.length) return none('No KPI is set yet.');
  const mechanism = lines[0].scoring.mechanism;
  if (lines.some(l => l.scoring.mechanism !== mechanism)) return none('The KPIs use two ways of scoring, so they have no overall.');
  const waiting = lines.filter(l => l.actual == null).length;
  if (waiting) return none(`${waiting} of ${lines.length} KPIs ${waiting === 1 ? 'has' : 'have'} no result yet.`, mechanism);
  const broken = lines.find(l => l.score == null);
  if (broken) return none(`'${broken.title}': its scale is incomplete.`, mechanism);
  const score = overallScore(lines.map(l => ({ mechanism, weightBp: l.weightBp, score: l.score })));
  if (score == null) return none('The KPIs have no weight yet.', mechanism);
  const minima = mechanism === 'A' ? policy.aBands : policy.bBands.find(b => b.companyId === companyId)?.minima;
  return {
    lines,
    overall: { mechanism, score, band: minima ? bandFor(score, minima) : null },
    blocked: minima ? null : 'The achievement bands are not set for this company.',
  };
}

export async function getKpiResultsView(ctx: SessionContext, reviewId: string): Promise<KpiResultsView> {
  return withPerformanceTenant(ctx, async tx => {
    const { row, native, cycle, kpis } = await loadReview(tx, reviewId);
    const self = await isSelf(tx, row.employmentId);
    if (!self && !(await isManager(tx, reviewId))) throw Error('These KPI results are not open to you.');
    if (!cycle.policy.modules.pm) throw Error('KPI results are not part of this cycle.');
    const head = { reviewId, name: native.name, viewer: self ? 'self' as const : 'manager' as const, submittedAt: row.resultsSubmittedAt };
    if (!self && !row.resultsSubmittedAt) return { ...head, remark: '', available: false };
    return { ...head, remark: row.selfRemark, available: true, ...kpiResults(kpis, cycle.policy, row.companyId) };
  });
}
