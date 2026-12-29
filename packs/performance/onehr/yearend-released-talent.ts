import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { SLUG } from './yearend-overalls';

/** An imported status with its two bands, the same for every reader who may see it. The bands are null where HR's row doesn't hold both. */
export type ReleasedImportedTalent = { name: string; slug: string; imported: true; perf: string | null; pot: string | null };

/**
 * The imported talent status of these people, as the signed-in caller may see it: their own once released to them (with the Results right);
 * their people's once released to leaders, for a line manager, HOD, BU CEO or BU-level calibrator; at once for a BG CEO or Group Chief,
 * though a CEO's seat stays shut until its first Year-End release to leaders. The database decides
 * (app.onehr_ye_released_imported_talent); anyone it refuses is simply absent from the answer.
 */
export async function releasedImportedTalent(tx: Tx, cycleId: number, subjectIds: readonly number[]): Promise<Map<number, ReleasedImportedTalent>> {
  const out = new Map<number, ReleasedImportedTalent>();
  const ids = [...new Set(subjectIds)];
  if (!cycleId || !ids.length) return out;
  const rows = await tx.execute<{ subject_id: number; category: string; performance_band: string | null; potential_band: string | null }>(sql`
    SELECT * FROM app.onehr_ye_released_imported_talent(${cycleId}, ${sql.param(`{${ids.join(',')}}`)}::integer[])`);
  for (const r of rows) {
    out.set(r.subject_id, { name: r.category, slug: SLUG[r.category] ?? '', imported: true, perf: r.performance_band, pot: r.potential_band });
  }
  return out;
}
