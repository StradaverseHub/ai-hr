/**
 * The extra columns of OneHR's two submission status files (`admin_export_pm_status`, `admin_export_tc_status`):
 * counts and yes / no only, never what anyone entered or answered.
 */
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../../../db/client';
import { onehrReview } from '../../../db/schema';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { competencySchema, kpiSchema } from './model';

const headings = {
  pm: ['KPI lines', 'Weight total %', 'Results entered', 'Lines filled by Group People', 'Signed off', 'Signed off on', 'Lines moderated'],
  competency: ['Current-level competencies', 'Next-level competencies', 'Answered by them', 'Answered by line manager', 'Assessment'],
} as const;

/** The headings and each review's cells; nothing for the other parts. One read for the whole list. */
export async function statusColumnsTx(tx: Tx, module: string, reviewIds: string[]): Promise<{ headings: readonly string[]; cells: (reviewId: string) => string[] }> {
  if (module !== 'pm' && module !== 'competency') return { headings: [], cells: () => [] };
  const rows = reviewIds.length ? await tx.select({ id: onehrReview.reviewId, kpis: onehrReview.kpis, competencies: onehrReview.competencies, signed: onehrReview.resultsSubmittedAt, status: onehrReview.competencyStatus })
    .from(onehrReview).where(inArray(onehrReview.reviewId, reviewIds)) : [];
  const of = new Map<string, string[]>(rows.map((r): [string, string[]] => {
    if (module === 'pm') {
      const kpis = z.array(kpiSchema).parse(r.kpis);
      return [r.id, [
        String(kpis.length), kpis.length ? String(kpis.reduce((sum, k) => sum + k.weightBp, 0) / 100) : '',
        String(kpis.filter((k) => !k.hrOwned && k.actual !== null).length), String(kpis.filter((k) => k.hrOwned && k.actual !== null).length),
        r.signed ? 'Yes' : 'No', r.signed ? todayInKualaLumpur(r.signed) : '',
        String(kpis.filter((k) => k.approvedActual !== null || k.approvalChain?.some((s) => s.at)).length),
      ]];
    }
    const list = z.array(competencySchema).parse(r.competencies);
    const answered = list.filter((c) => c.self !== null).length;
    return [r.id, [
      String(list.filter((c) => !c.future).length), String(list.filter((c) => c.future).length),
      String(answered), String(list.filter((c) => c.manager !== null).length),
      r.status === 'reviewed' ? 'Reviewed' : r.status === 'submitted' ? 'Submitted' : answered ? 'Started' : 'Not started',
    ]];
  }));
  return { headings: headings[module], cells: (id) => [...(of.get(id) ?? headings[module].map(() => ''))] };
}
