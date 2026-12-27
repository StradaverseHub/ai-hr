/**
 * Performance Core slice C — the Postgres side of `CoreReadStore` over db/onehr-core-schema.ts. Each method is ONE query
 * over the whole id set (`inArray`), never a query a person. The tables are created by the unapplied draft
 * core-record.draft.sql, allocated at the merge with Zen's modules; RLS there scopes every row to the tenant.
 *
 * `peopleInReach` is injected: the reporting line, HOD links, seats and the admin's company scope come from ai-hr's HR
 * master and ADR-0135's relationship helpers, which this branch does not own. Until the merge supplies it, the store
 * refuses rather than guess a population.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { onehrKpiLine, onehrKpiPlan, onehrResultHistory } from '../../../db/onehr-core-schema';
import type { KpiRecord } from './core-kpi-record';
import type { CoreHistoryRow, CorePerson, CoreReadStore } from './core-read-service';
import type { CoreScope } from './core-permissions';

const num = (v: string | number | null): number | null => (v === null ? null : Number(v));

export function createDrizzleCoreStore(tx: Tx, peopleInReach?: (viewerEmploymentId: string, reach: CoreScope) => Promise<CorePerson[]>): CoreReadStore {
  return {
    async peopleInReach(viewer, reach) {
      if (!peopleInReach) throw Error('The people resolver is supplied at the merge with the HR master.');
      return peopleInReach(viewer, reach);
    },
    async kpiRecords(ids, year) {
      if (!ids.length) return [];
      const [lines, plans] = await Promise.all([
        tx.select().from(onehrKpiLine).where(and(inArray(onehrKpiLine.employmentId, [...ids]), eq(onehrKpiLine.year, year))).orderBy(asc(onehrKpiLine.employmentId), asc(onehrKpiLine.position)),
        tx.select().from(onehrKpiPlan).where(and(inArray(onehrKpiPlan.employmentId, [...ids]), eq(onehrKpiPlan.year, year))),
      ]);
      const out = new Map<string, { employmentId: string; year: number; lines: KpiRecord['lines'][number][]; plan: KpiRecord['plan'] }>();
      const get = (id: string) => out.get(id) ?? out.set(id, { employmentId: id, year, lines: [], plan: null }).get(id)!;
      for (const l of lines) {
        get(l.employmentId).lines.push({
          id: l.id, position: l.position, kpiName: l.kpiName, description: l.description, method: l.method, unit: l.unit,
          weight: Number(l.weight), midYearTarget: num(l.midYearTarget), yearEndTarget: num(l.yearEndTarget),
          buKpiRef: l.buKpiRef, buLevel: l.buLevel === 1, csfLabel: l.csfLabel,
        });
      }
      for (const p of plans) get(p.employmentId).plan = { id: p.id, experience70: p.experience70, exposure20: p.exposure20, education10: p.education10 };
      return [...out.values()];
    },
    async history(ids, cycleLabel) {
      if (!ids.length) return [];
      const rows = await tx.select().from(onehrResultHistory).where(and(inArray(onehrResultHistory.employmentId, [...ids]), eq(onehrResultHistory.cycleLabel, cycleLabel)));
      return rows.map((r): CoreHistoryRow => ({
        employmentId: r.employmentId, cycleLabel: r.cycleLabel, kind: r.kind === 'pot' ? 'pot' : 'pm', band: r.band, stage: r.stage,
        scoreValid: r.scoreValid === 1, kpiTotal: num(r.kpiTotal), releasedToPerson: r.releasedToPersonAt !== null, releasedToLeaders: r.releasedToLeadersAt !== null,
      }));
    },
  };
}
