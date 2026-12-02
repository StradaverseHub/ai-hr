/** Board b47378d2 — leavers lose Reward Desk access automatically. Run once per tenant by the nightly maintenance pass
 * (scripts/review-sweep.ts), through the owner connection, so no new bulk-job kind and no new cron line is needed.
 * Each call is one bounded statement set in the database (app.reward_access_leaver_sweep, migration 8100): at most
 * `limit` scope grants of people who are no longer active employees with a usable sign-in turn Inactive (history and
 * reason kept, one domain event each), then every open cycle of the tenant is re-projected, which also removes the
 * Organisation & route access of a Company CEO / BU CEO who left. Read-time suspension stays as defence in depth.
 * Whole-group grants (reward_group_role_grant) are not written here: their holders already stop counting when they
 * leave (app.reward_group_person_eligible) and their guard and audit belong to board 44c00a5d. */
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../db/client';

export type RewardAccessLeaverSweep = { deactivated: number; projected: number };
type RunTransaction = <T>(ctx: SessionContext, work: (tx: Tx) => Promise<T>) => Promise<T>;

export async function sweepRewardAccessLeavers(ctx: SessionContext, runTransaction: RunTransaction, limit = 500): Promise<RewardAccessLeaverSweep> {
  const total = { deactivated: 0, projected: 0 };
  // Bounded: a tenant with more leavers than this in one night finishes on the next nights' passes.
  for (let round = 0; round < 20; round++) {
    const [row] = await runTransaction(ctx, tx => tx.execute<{ r: RewardAccessLeaverSweep }>(sql`select app.reward_access_leaver_sweep(${limit}) as r`));
    total.deactivated += row?.r?.deactivated ?? 0;
    total.projected += row?.r?.projected ?? 0;
    if ((row?.r?.deactivated ?? 0) < limit) break;
  }
  return total;
}

/** b47378d2: stale access requests (their review or people changed) lapse in this nightly pass instead of inside the
 * Access page read. Owner connection, one bounded statement per round (app.reward_access_lapse_sweep, migration 8120);
 * each lapsed request gets a system domain event. The page shows a stale pending request as lapsed until then. */
export async function sweepRewardAccessRequestLapses(ctx: SessionContext, runTransaction: RunTransaction, limit = 500): Promise<number> {
  let lapsed = 0;
  for (let round = 0; round < 20; round++) {
    const [row] = await runTransaction(ctx, tx => tx.execute<{ n: number }>(sql`select app.reward_access_lapse_sweep(${limit}) as n`));
    const n = Number(row?.n ?? 0);
    lapsed += n;
    if (n < limit) break;
  }
  return lapsed;
}
