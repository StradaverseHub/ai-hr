/**
 * Submitted Grade H bands worked out again after the super admin changes the bands or the points, until results are released.
 * A band a head of department or BU CEO moved keeps its axis; an appraisal that no longer works out is left alone.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { draftScores, type Draft, type DraftLine } from './gradeh-appraisal-model';

type Settings = Parameters<typeof draftScores>[1];
type Row = Pick<Draft, 'route' | 'ratings' | 'answers'> & {
  id: string; version: number; moved: ('perf' | 'pot')[];
  perfValue: number | null; perfRating: number | null; perfBand: string | null; potScore: number | null; potBand: string | null;
  lines: Pick<DraftLine, 'kpiName' | 'weight' | 'groupScale' | 'multiple' | 'shared' | 'buPct' | 'buRating' | 'staffPct' | 'lmPct' | 'lmRating'>[];
};
type Change = { id: string; version: number; perfValue?: number | null; perfRating?: number; perfBand?: string; potScore?: number; potBand?: string };
/** `values`: performance figures that move with the band the same. `scores`: potential scores that move. */
export type GradehRework = { perf: number; pot: number; values: number; scores: number; people: number };

const differs = (a: number | null, b: number) => a === null || Math.abs(a - b) > 1e-9;

/** What changes for one person: 'bands' for new cut-offs (both axes), 'points' for new points (potential alone). */
export function gradehReworkOne(row: Row, settings: Settings, mode: 'bands' | 'points'): Change | null {
  const c = draftScores({
    route: row.route, ratings: row.ratings, answers: row.answers, record: {} as Draft['record'],
    lines: row.lines.map((l) => ({ ...l, id: '', targetText: null, lmReason: null, checkedAt: null })),
  }, settings);
  const out: Change = { id: row.id, version: row.version };
  const potMoved = row.moved.includes('pot');
  if (mode === 'bands' && !row.moved.includes('perf') && c.perfBand && c.perfRating !== null) {
    if (c.perfBand !== row.perfBand) Object.assign(out, { perfValue: c.perfValue, perfRating: c.perfRating, perfBand: c.perfBand });
    else if (c.perfValue !== null && (differs(row.perfValue, c.perfValue) || c.perfRating !== row.perfRating)) {
      Object.assign(out, { perfValue: c.perfValue, perfRating: c.perfRating });
    }
  }
  if (c.potBand && c.potScore !== null) {
    if (mode === 'points') {
      // The score always reads against the cycle's own most, so it follows the points even where the band was moved.
      if (differs(row.potScore, c.potScore)) out.potScore = c.potScore;
      if (!potMoved && c.potBand !== row.potBand) out.potBand = c.potBand;
    } else if (!potMoved && c.potBand !== row.potBand) Object.assign(out, { potScore: c.potScore, potBand: c.potBand });
  }
  return Object.keys(out).length > 2 ? out : null;
}

/** Works the cycle out on `settings`, and writes it when `apply`. The caller has checked who asks; the database checks again. */
export async function reworkGradeh(tx: Tx, cycleId: string, settings: Settings, mode: 'bands' | 'points', apply: boolean): Promise<GradehRework> {
  const [read] = [...await tx.execute<{ rows: Row[] | null }>(sql`select app.onehr_gradeh_rework_list(${cycleId}::uuid) as rows`)];
  if (!read?.rows) throw new Error('Not found.');
  const changes = read.rows.flatMap((r) => gradehReworkOne(r, settings, mode) ?? []);
  if (apply && changes.length) {
    const [done] = [...await tx.execute<{ n: number }>(sql`select app.onehr_gradeh_rework(${cycleId}::uuid, ${JSON.stringify(changes)}::jsonb) as n`)];
    if (done?.n !== changes.length) throw new Error('This record changed. Reload before saving.');
  }
  return {
    perf: changes.filter((c) => c.perfBand).length, pot: changes.filter((c) => c.potBand).length,
    values: changes.filter((c) => c.perfRating !== undefined && !c.perfBand).length, scores: changes.filter((c) => c.potScore !== undefined).length,
    people: changes.length,
  };
}
