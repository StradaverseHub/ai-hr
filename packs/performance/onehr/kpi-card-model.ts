/**
 * The employee's own KPI card while they fill it in: their private draft laid over the saved lines, scored by the same
 * rules as the read-only results card. Server side only; the screen prints what is here and computes nothing. The draft
 * is the person's alone, so this is never built for another reader.
 */
import type { KPI, PMBand, Policy } from './model';
import { kpiResults, type KpiResultLine, type KpiResults } from './results-view';

export type KpiCardLine = KpiResultLine & {
  band: PMBand | null;
  /** A company or unit line: Group People fills it in. */
  byPeople: boolean;
  /** A standout rating with no supporting file, where the cycle asks for one: submit is refused until it has one. */
  needsFile: boolean;
  /** Already submitted: only a line added since is theirs to fill. */
  locked: boolean;
};
export type KpiCard = Omit<KpiResults, 'lines'> & { lines: KpiCardLine[]; remark: string; editable: boolean; /** Submitted, with a line added since still to answer: the remark stays as it was. */ added: boolean };

export function ownKpiCard({ kpis, policy, companyId, draft, submitted, remark, filed, evidence }: {
  kpis: readonly KPI[]; policy: Pick<Policy, 'aBands' | 'bBands'>; companyId: string;
  draft: { lines: readonly { id: string; actual: number | null; note: string }[]; remark: string } | null;
  submitted: boolean; remark: string;
  /** The KPI ids that have a supporting file. */
  filed: readonly string[];
  evidence: boolean;
}): KpiCard {
  const added = submitted && kpis.some((k) => k.addedOpen);
  const open = (k: KPI) => !k.hrOwned && (!submitted || !!k.addedOpen);
  const shown = kpis.map((k) => {
    const line = !open(k) ? undefined : draft?.lines.find((l) => l.id === k.id);
    return line ? { ...k, actual: line.actual, note: line.note } : k;
  }).sort((a, b) => b.weightBp - a.weightBp);
  const results = kpiResults(shown, policy, companyId);
  const lines = results.lines.map((line, i): KpiCardLine => {
    // One line's band is the overall of a card holding only that line: one banding rule, not a second.
    const band = kpiResults([shown[i]], policy, companyId).overall.band;
    const byPeople = !!shown[i].hrOwned;
    const locked = !open(shown[i]);
    return { ...line, band, byPeople, locked, needsFile: evidence && !locked && (band === 'AE' || band === 'OU') && !filed.includes(line.id) };
  });
  return { ...results, lines, remark: submitted ? remark : draft?.remark ?? remark, editable: !submitted || added, added };
}
