// OneHR CSF port: the daily settle. Source: OneHR, source_module_commit_mail (make_missing_all), its settle half. A plan can come due with no new
// signature: the BG CEO seat empties, or a branch manager or a BU CEO leaves. Every group the approver has signed is settled again, one transaction each, so one
// group's failure never undoes another's. The rule itself is app.onehr_csf_settle (migration 19812), called through 19816; nothing is decided here.
// Run once a day per tenant by scripts/review-sweep.ts. With CSF switched off the database names no group. The signed copies live makes in the same
// run are not built in ai-hr.
import { sql } from "drizzle-orm";
import type { SessionContext, Tx } from "../../../db/client";
import { keepFrozenGaps } from "./csf-frozen-gaps";

type RunTransaction = <T>(ctx: SessionContext, work: (tx: Tx) => Promise<T>) => Promise<T>;
export interface CsfSettleSweep { groups: number; frozen: number; failed: string[] }

export async function sweepCsfSettle(ctx: SessionContext, runTransaction: RunTransaction): Promise<CsfSettleSweep> {
  const due = await runTransaction(ctx, async (tx) => [...await tx.execute<{ id: string; fy: number }>(sql`SELECT group_id AS id, fy FROM app.onehr_csf_settle_groups() ORDER BY fy, group_id`)]);
  const out: CsfSettleSweep = { groups: due.length, frozen: 0, failed: [] };
  for (const g of due) {
    try {
      out.frozen += await runTransaction(ctx, async (tx) => {
        const n = [...await tx.execute<{ n: number }>(sql`SELECT app.onehr_csf_settle_due(${g.id}::uuid, ${g.fy}::integer) AS n`)][0]?.n ?? 0;
        await keepFrozenGaps(tx);
        return n;
      });
    } catch (e) {
      out.failed.push(`FY${g.fy} ${g.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return out;
}
