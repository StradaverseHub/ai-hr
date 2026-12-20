/**
 * Board 0c726f32 — the Malaysia holiday load run as the installed worker runs it: AIHR_DB_PROCESS_ROLE=worker with a
 * pool of two (db/capacity.ts WORKER_POOL_DEFAULT), from queued to completed.
 *
 * With that pool the background lane is ONE connection (db/client.ts backgroundCapacity). A transaction opened inside
 * the job's own transaction therefore waits for a permit its own holder keeps, until admission refuses it after 30
 * seconds; the kernel counts that as a transient refusal and tries again. On staging (20 December 2026) the load sat in
 * "preparing", step 0 of 0, that way. test/holiday-pack-load-0c726f32.test.ts runs the same job on the web pool of ten,
 * where a second background connection exists, and could not see it.
 *
 * Every phase is covered: prepare, the add steps, the group ticks and finalize, for a group-wide administrator and for
 * one whose role names one company (the two branches of the company read). All names are invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';

vi.hoisted(() => {
  vi.stubEnv('AIHR_DB_PROCESS_ROLE', 'worker');
  vi.stubEnv('AIHR_DB_POOL_MAX', '2');
});

import { client as appClient, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { BULK_JOB_HANDLERS } from '../core/bulk-job-handlers';
import { startHolidayPackLoad, isHolidayPackLoadResult } from '../core/holiday-pack-load';
import { MY_HOLIDAYS_2026, MY_STATE_HOLIDAYS_2026, MY_HOLIDAYS_2027, MY_STATE_HOLIDAYS_2027 } from '../localization/my/holidays';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, workerOwner, type Base } from './harness';

const CALENDARS = {
  2026: { national: MY_HOLIDAYS_2026, state: MY_STATE_HOLIDAYS_2026 },
  2027: { national: MY_HOLIDAYS_2027, state: MY_STATE_HOLIDAYS_2027 },
} as const;
let b: Base;

beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});
afterAll(async () => {
  await closeAll();
  vi.unstubAllEnvs();
});

type JobRow = { state: string; error: string | null; result: unknown; steps_done: number; steps_total: number; transient_retries: number };

/** Ticks the real worker until the job ends. Any transient retry fails at once: nothing else uses this database, so a
 * refused connection can only be the job waiting for itself. */
async function runToEnd(jobId: string): Promise<JobRow> {
  for (let i = 0; i < 500; i++) {
    const [row] = await owner.client<JobRow[]>`select state,error,result,steps_done,steps_total,transient_retries from bulk_job where id=${jobId}::uuid`;
    expect(row.transient_retries, `the load waited for its own connection in state ${row.state}, step ${row.steps_done} of ${row.steps_total}`).toBe(0);
    if (['completed', 'failed', 'cancelled'].includes(row.state)) return row;
    if (!(await runBulkJobTick(workerOwner(), { handlers: BULK_JOB_HANDLERS }))) await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('the holiday load did not finish');
}

describe('0c726f32: the load finishes on a worker pool of two connections', () => {
  it.each([
    { who: 'a group-wide administrator', year: 2026 as const, scoped: false },
    { who: 'an administrator of one company', year: 2027 as const, scoped: true },
  ])('$who loads $year with four groups, with no retry', async ({ year, scoped }) => {
    expect(appClient.options.max, 'the pool the installed worker has').toBe(2);
    const companyId = scoped ? b.companyId : null;
    if (scoped) await owner.client`update role_assignment set company_id=${b.companyId}::uuid where app_user_id=${b.adminUserId}::uuid and role='hr_admin'`;
    const ctx: SessionContext = { ...adminCtx(b), grants: [{ role: 'hr_admin', companyId }] };
    const groups = await owner.db.insert(schema.holidayGroup)
      .values(['Selangor', 'Sabah', 'Johor', 'Pulau Pinang'].map((state) => ({ tenantId: b.tenantId, name: `Fictional ${state} Office`, states: [state] })))
      .returning({ id: schema.holidayGroup.id });

    const { jobId } = await startHolidayPackLoad(ctx, { country: 'MY', year, alsoTickGroupIds: groups.map((g) => g.id) });
    const row = await runToEnd(jobId);

    expect(row.state, row.error ?? '').toBe('completed');
    const published = CALENDARS[year].national.length + CALENDARS[year].state.length;
    expect(isHolidayPackLoadResult(row.result)).toBe(true);
    expect(row.result).toMatchObject({ added: published, skipped: 0, failed: 0, clashes: [] });
    const loaded = await owner.db.select({ id: schema.holiday.id }).from(schema.holiday)
      .where(and(eq(schema.holiday.tenantId, b.tenantId), sql`extract(year from ${schema.holiday.holidayDate}) = ${year}`));
    expect(loaded).toHaveLength(published);
    // The tick steps ran too: every group holds at least the national holidays.
    for (const g of groups) {
      const [{ n }] = await owner.client<{ n: number }[]>`select count(*)::int as n from holiday_group_holiday where holiday_group_id=${g.id}::uuid`;
      expect(n).toBeGreaterThanOrEqual(CALENDARS[year].national.length);
    }
  }, 300_000);
});
