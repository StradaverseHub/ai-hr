/**
 * Board 0c726f32 — stopping a Malaysia holiday load (app/admin/holidays/pack-load-actions.ts stopHolidayPackLoadAction,
 * core/bulk-job.ts requestBulkJobCancel). Real PostgreSQL, real row security, real worker ticks, the real requireAdmin.
 *
 *  - A queued load is stopped before it adds anything.
 *  - A running load stops before its next step: the holidays its finished steps added stay, the job's own count of them
 *    is right, and a new load adds only the rest.
 *  - A load that keeps being refused as busy shows transient_retries above 0 (what the page reads as "waiting") and can
 *    be stopped all the same.
 *  - A finishing load cannot be stopped; a person who is not an administrator, and another administrator, cannot stop it.
 * All names are invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('../lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()), getSession: async () => state.session }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: (url: string): never => { throw new Error(`NEXT_REDIRECT ${url}`); },
}));

import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { SessionContext } from '../db/client';
import { DatabaseAdmissionError } from '../db/admission';
import * as schema from '../db/schema';
import { runBulkJobTick, type BulkJobHandler } from '../core/bulk-job-worker';
import { BULK_JOB_HANDLERS } from '../core/bulk-job-handlers';
import { HOLIDAY_PACK_STEP_SIZE, holidayPackLoadJobHandler, latestHolidayPackLoadJob } from '../core/holiday-pack-load';
import { startHolidayPackLoadAction, stopHolidayPackLoadAction } from '../app/admin/holidays/pack-load-actions';
import { MY_HOLIDAYS_2027, MY_STATE_HOLIDAYS_2027 } from '../localization/my/holidays';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const PUBLISHED = MY_HOLIDAYS_2027.length + MY_STATE_HOLIDAYS_2027.length;
let b: Base, ctx: SessionContext;

beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  ctx = { ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] };
  state.session = ctx;
});
afterAll(closeAll);

const tick = (handlers: typeof BULK_JOB_HANDLERS = BULK_JOB_HANDLERS) => runBulkJobTick(owner.client, { handlers });
type JobRow = { state: string; steps_done: number; steps_total: number; transient_retries: number; counters: Record<string, number>; stop: boolean };
const job = async (id: string) => (await owner.client<JobRow[]>`select state,steps_done,steps_total,transient_retries,counters,
  cancel_requested_at is not null as stop from bulk_job where id=${id}::uuid`)[0];
async function until(id: string, done: (row: JobRow) => boolean): Promise<JobRow> {
  for (let i = 0; i < 500; i++) {
    const row = await job(id);
    if (done(row)) return row;
    if (['completed', 'failed', 'cancelled'].includes(row.state)) throw new Error(`the load ended as ${row.state} first`);
    if (!(await tick())) await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('the holiday load did not get there');
}
const ended = (row: JobRow) => ['completed', 'failed', 'cancelled'].includes(row.state);
async function start(): Promise<string> {
  const r = await startHolidayPackLoadAction(2027, []);
  if (!r.ok) throw new Error(`not started: ${r.code ?? r.error}`);
  return r.jobId;
}
const loaded = async () => (await owner.db.select({ id: schema.holiday.id }).from(schema.holiday)
  .where(and(eq(schema.holiday.tenantId, b.tenantId), sql`extract(year from ${schema.holiday.holidayDate}) = 2027`))).length;

describe('0c726f32: stopping a holiday load', () => {
  it('stops a queued load before it adds anything', async () => {
    const id = await start();
    expect(await job(id)).toMatchObject({ state: 'queued', stop: false });
    expect(await stopHolidayPackLoadAction(id)).toEqual({ ok: true });
    // Asked for, not yet honoured: the page keeps showing "stop requested" until the worker's next tick.
    expect(await job(id)).toMatchObject({ state: 'queued', stop: true });
    expect((await latestHolidayPackLoadJob(ctx))?.cancel_requested_at).not.toBeNull();
    expect((await until(id, ended)).state).toBe('cancelled');
    expect(await loaded()).toBe(0);
  }, 300_000);

  it('stops a running load, keeps what it added, and a new load adds only the rest', async () => {
    const id = await start();
    const running = await until(id, (r) => r.state === 'running' && r.steps_done === 1);
    expect(running.steps_total).toBeGreaterThan(1);
    expect(await stopHolidayPackLoadAction(id)).toEqual({ ok: true });
    const stopped = await until(id, ended);
    expect(stopped).toMatchObject({ state: 'cancelled', steps_done: 1 });
    expect(await loaded()).toBe(HOLIDAY_PACK_STEP_SIZE);
    expect(stopped.counters.added, 'the count the page shows as kept').toBe(HOLIDAY_PACK_STEP_SIZE);

    const again = await until(await start(), ended);
    expect(again).toMatchObject({ state: 'completed' });
    expect(again.counters).toMatchObject({ added: PUBLISHED - HOLIDAY_PACK_STEP_SIZE, skipped: HOLIDAY_PACK_STEP_SIZE });
    expect(await loaded()).toBe(PUBLISHED);
  }, 300_000);

  it('stops a load that is waiting because the system is busy', async () => {
    const busy: BulkJobHandler = { ...holidayPackLoadJobHandler, prepare: async () => { throw new DatabaseAdmissionError('queue-timeout'); } };
    const handlers = BULK_JOB_HANDLERS.map((h) => (h.kind === busy.kind ? busy : h));
    const id = await start();
    expect(await tick(handlers)).toBe(true);
    expect(await job(id)).toMatchObject({ state: 'preparing', steps_total: 0, transient_retries: 1 });
    expect((await latestHolidayPackLoadJob(ctx))?.transient_retries).toBe(1);
    expect(await stopHolidayPackLoadAction(id)).toEqual({ ok: true });
    expect((await until(id, ended)).state).toBe('cancelled');
    expect(await loaded()).toBe(0);
  }, 300_000);

  it('does not stop a load that is finishing or has ended', async () => {
    const id = await start();
    await until(id, (r) => r.state === 'finalizing');
    expect(await stopHolidayPackLoadAction(id)).toEqual({ ok: false, code: 'tooLate', error: '' });
    expect(await until(id, ended)).toMatchObject({ state: 'completed', stop: false });
    expect(await stopHolidayPackLoadAction(id)).toEqual({ ok: false, code: 'tooLate', error: '' });
  }, 300_000);

  it('refuses a person who is not an administrator, even for their own job id', async () => {
    const id = await start();
    state.session = { ...ctx, roles: ['employee'], grants: [{ role: 'employee', companyId: b.companyId }] } satisfies SessionContext;
    await expect(stopHolidayPackLoadAction(id)).rejects.toThrow('NEXT_REDIRECT /');
    expect((await job(id)).stop).toBe(false);
  });

  it('refuses another administrator, and an id that is not a holiday load', async () => {
    const id = await start();
    const otherId = await createAppUser(b.tenantId, null, 'hr_admin');
    state.session = { ...ctx, userId: otherId } satisfies SessionContext;
    for (const target of [id, randomUUID(), 'not-a-job']) {
      expect(await stopHolidayPackLoadAction(target), target).toEqual({ ok: false, code: 'unavailable', error: '' });
    }
    expect((await job(id)).stop).toBe(false);
    // Non-vacuous: the person who started it can.
    state.session = ctx;
    expect(await stopHolidayPackLoadAction(id)).toEqual({ ok: true });
  });
});
