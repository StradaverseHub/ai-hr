// `pm_final_overalls` (app.py, 8665da5) on the Overall rows loader, and the small adapter each caller's port needs. `tx` must be a `withTenant` transaction;
// `names` are the org display names, which have no table and stay the caller's code.
import type { Tx } from '../../../db/client';
import type { ResolveStore } from './yearend-calibration-resolve-service';
import { finalOveralls, overallData, type Overall } from './yearend-overalls';
import { loadOverallRows } from './yearend-overalls-loader';
import type { FitHooks } from './yearend-tbox-round2-fit-service';

export function yearendOverallsPorts(tx: Tx, tenantId: string, names: Parameters<typeof overallData>[1]) {
  /** Every asked person has an entry; null = no overall (no lines, a score missing, or a Mid-Year half missing). One batched read however many people. */
  async function pmFinalOveralls(cycleId: number, ids: readonly number[]): Promise<Map<number, Overall | null>> {
    if (!ids.length) return new Map();
    return finalOveralls(overallData(await loadOverallRows(tx, tenantId, cycleId, ids), names), cycleId, ids).overalls;
  }
  /** The disagreement resolve reads the band label. Someone with an overall but no label still HAS a rating (OneHR tests the dict, not the label). */
  const resolveOveralls: ResolveStore['overalls'] = async (periodId, ids) =>
    new Map([...(await pmFinalOveralls(periodId, ids))].flatMap(([id, o]) => (o ? [[id, o.label] as const] : [])));
  /** The round 2 fit ranks by the score value; with none, OneHR falls back to the person's own score, so they are left out. */
  const fitOveralls: FitHooks['finalOveralls'] = async (periodId, ids) =>
    Object.fromEntries([...(await pmFinalOveralls(periodId, ids.map(Number)))].flatMap(([id, o]) => (o?.value != null ? [[String(id), o.value] as const] : [])));
  return { pmFinalOveralls, resolveOveralls, fitOveralls };
}
