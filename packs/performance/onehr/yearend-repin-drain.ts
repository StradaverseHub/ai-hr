// Step 8d: the queue's drain over the real calc login, for the two places that start it: a request, straight after its commit, and the timer
// (scripts/yearend-repin-sweep.ts), which picks up whatever that left.
import { sql } from 'drizzle-orm';
import { yearendCalcDb } from '../../../db/yearend-calc';
import { properName } from './source-guards';
import { drainRepinQueue, repinErrorText, type RepinDrainDeps, type RepinDrained } from './yearend-repin-queue';

/** OneHR's `display_company` without the preferred names an admin may type: those have no table here yet. They reach a role title only. */
const names: RepinDrainDeps['names'] = {
  properName: (title) => String(properName(title)),
  displayCompany: (_bg, company) => String(properName(company)),
};

export async function drainYearendRepins(tenantId: string): Promise<RepinDrained> {
  return drainRepinQueue(tenantId, { withTenant: (ctx, fn) => yearendCalcDb().withTenant(ctx, fn), names, env: process.env });
}

/** What still waits after a drain, retries in their backoff included: a request's re-pin that keeps failing shows here every minute. */
export async function yearendRepinsWaiting(tenantId: string): Promise<{ rows: number; oldestMinutes: number }> {
  const [row] = await yearendCalcDb().withTenant({ tenantId }, (tx) => tx.execute<{ rows: number; oldest: number }>(sql`
    SELECT count(*)::int AS rows, coalesce(floor(extract(epoch FROM now() - min(created_at)) / 60), 0)::int AS oldest FROM onehr_ye_repin_queue`));
  return { rows: row.rows, oldestMinutes: row.oldest };
}

/** Whether the timer must raise the alarm: a row still waiting, in its back-off too, is a released result that is still wrong. A row a request
 *  adds between the drain and the count alarms once for nothing; missing a stuck one would be worse. */
export function repinSweepFailed(done: RepinDrained, waiting: { rows: number }): boolean {
  return done.failed > 0 || done.cappedOut || waiting.rows > 0;
}

/** Start a drain and do not wait for it. The user's change is already saved, so nothing here may fail their request: the rows stay queued and
 *  the timer tries again. */
export function drainYearendRepinsSoon(tenantId: string, drain: (tenantId: string) => Promise<RepinDrained> = drainYearendRepins): void {
  void Promise.resolve().then(() => drain(tenantId)).then(
    (r) => { if (r.failed) console.error(`Year-End re-pin: ${r.failed} left to retry for tenant ${tenantId}`); },
    (error: unknown) => console.error(`Year-End re-pin did not run for tenant ${tenantId}: ${error instanceof Error && error.name === 'YearendCalcConnectionError' ? error.message : repinErrorText(error)}`),
  );
}
