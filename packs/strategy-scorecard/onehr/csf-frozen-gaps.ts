// OneHR CSF port: what a plan still had open when the signing froze it. Source: OneHR, source_module_admin (freeze_plan, its snapshot).
// The plan check is one rule (csf-plan-check.ts), so the database only hands over the plans this transaction froze and keeps the list
// (migration 19821). Every call that can freeze a plan ends with this, in its own transaction: agreeing and signing, a branch manager
// taken off, and the daily settle. A freeze that is undone takes its list with it.
import { sql } from "drizzle-orm";
import type { Tx } from "../../../db/client";
import { csfPlanOpen, type CsfAp, type CsfFactor, type CsfInd, type CsfKpi, type CsfPlanCheckStore, type CsfPlanRow } from "./csf-plan-check";

export interface FrozenData { plan: CsfPlanRow; facs: CsfFactor[]; kpis: CsfKpi[]; aps: CsfAp[]; inds: CsfInd[]; phased: Array<[number, number]>; active: number[] }

/** The plan check's store over one plan. The Group standard and the submitted copy's owners to confirm are not in ai-hr yet, so neither adds a gap. */
function storeOver(d: FrozenData): CsfPlanCheckStore {
  const phased = new Map<number, Set<number>>();
  for (const [kpi, month] of d.phased) phased.set(kpi, (phased.get(kpi) ?? new Set<number>()).add(month));
  return {
    load: () => ({ plan: d.plan, facs: d.facs, kpis: d.kpis, aps: d.aps, inds: d.inds, phased, activeUserIds: new Set(d.active), ownerToConfirm: [] }),
    groupStd: () => null,
    commitAgreed: () => true,
    groupStdDiffs: () => [],
    groupOwnerOf: () => null,
  };
}

/** Lists, as pairs of code and line, what each plan frozen in this transaction still had open. Nothing frozen: nothing done. */
export async function keepFrozenGaps(tx: Tx): Promise<void> {
  const frozen = [...await tx.execute<{ id: number; data: FrozenData }>(sql`SELECT id, data FROM app.onehr_csf_just_frozen()`)];
  for (const { id, data } of frozen) {
    const gaps = csfPlanOpen(storeOver(data), id).map((g) => [g.code, g.where]);
    await tx.execute(sql`SELECT app.onehr_csf_keep_gaps(${id}::integer, ${JSON.stringify(gaps)}::text::jsonb)`);
  }
}

/** frozen_open_gaps: what a plan was frozen with that is still open. `kept` is the list from the freeze, `facts` the plan as it stands (null: nothing was open).
 * A gap that came after the freeze is never shown as one it was frozen with. */
export function openSinceFreeze(kept: ReadonlyArray<readonly [string, string]>, facts: FrozenData | null): Array<{ where: string; text: string }> {
  if (facts === null) return [];
  const had = new Set(kept.map((g) => JSON.stringify([g[0], g[1]])));
  return csfPlanOpen(storeOver(facts), facts.plan.id).filter((g) => had.has(JSON.stringify([g.code, g.where]))).map((g) => ({ where: g.where, text: g.text }));
}
