// The Year-End bands a signed-in person has been shown, for the pages that print a released band. One reader decides it
// (`releasedBands`); this file only finds the person and the cycles and runs that reader on the calculation login.
import { and, eq } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import { yearendCalcDb } from '../../../db/yearend-calc';
import { loadAccess } from './access-store';
import { potentialBands, pmBands, type PMBand, type PotentialBand } from './model';
import { properName } from './source-guards';
import type { LiveLoaderDeps } from './yearend-live-loader';
import { createPot360 } from './yearend-pot360-loader';
import { createYearendReleaseStore } from './yearend-release-store';
import { releasedBands } from './yearend-released-band';

export function liveDeps(calcTx: Tx, tenantId: string, cycleId: number): LiveLoaderDeps {
  const env = process.env;
  const names = {
    properName: (t: unknown) => String(properName(t as never)),
    displayCompany: (_bg: unknown, company: unknown) => String(properName(company as never)),
  };
  return { names, env, reasons: false, pot360: createPot360(calcTx, tenantId, { env, configCycleId: cycleId }) } as unknown as LiveLoaderDeps;
}

export const calcRun = <T>(tenantId: string, fn: (calcTx: Tx) => Promise<T>) =>
  yearendCalcDb().withTenant({ tenantId }, (calcTx) => fn(calcTx as unknown as Tx));

/** A platform cycle as the pages hold it. */
export type PlatformCycle = { key: string; periodEnd: string; kind: string };
/** What the person has been shown; null is "not released". */
export type YearendShown = { performance: PMBand | null; potential: PotentialBand | null };

const HALF: Record<string, number> = { mid_year: 1, year_end: 2 };

/**
 * The person's own released bands, by the platform cycle's key. A key with no answer means Year-End does not hold that
 * cycle (or that person), so the page keeps the platform's own release. A key with an answer decides, nulls included.
 */
export async function ownReleasedBands(tx: Tx, ctx: SessionContext, cycles: readonly PlatformCycle[]): Promise<Map<string, YearendShown>> {
  const out = new Map<string, YearendShown>();
  const asked = cycles.filter((c) => HALF[c.kind] !== undefined);
  if (!asked.length || !process.env.YEAREND_CALC_DATABASE_URL) return out;
  const tenantId = ctx.tenantId;
  const { link } = await loadAccess(tx, ctx);
  if (!link.me) return out;
  const p = y.onehrYePerson;
  const mine = await tx.select({ id: p.id }).from(p).where(and(eq(p.tenantId, tenantId), eq(p.employeeId, link.me.employeeNo)));
  if (mine.length !== 1) return out;
  const me = Number(mine[0].id);
  try {
    return await calcRun(tenantId, async (calcTx) => {
      const c = y.onehrYeCycle;
      const held = await calcTx.select({ id: c.id, year: c.year, half: c.half }).from(c).where(eq(c.tenantId, tenantId));
      const store = createYearendReleaseStore(calcTx, tenantId);
      for (const cycle of asked) {
        const match = held.filter((h) => Number(h.year) === Number(cycle.periodEnd.slice(0, 4)) && Number(h.half) === HALF[cycle.kind]);
        if (match.length !== 1) continue;
        const id = Number(match[0].id);
        const deps = liveDeps(calcTx, tenantId, id);
        const pm = (await releasedBands(calcTx, tenantId, deps, store, id, 'pm', [me])).get(me);
        const pot = (await releasedBands(calcTx, tenantId, deps, store, id, 'pot', [me])).get(me);
        out.set(cycle.key, {
          performance: pmBands.find((b) => b === pm) ?? null,
          potential: potentialBands.find((b) => b === pot) ?? null,
        });
      }
      return out;
    });
  } catch (error) {
    // No answer is never read as "released": the cycles asked about show no band until the reader works again.
    console.error('[yearend] released bands unavailable', error);
    return new Map(asked.map((c) => [c.key, { performance: null, potential: null }]));
  }
}
