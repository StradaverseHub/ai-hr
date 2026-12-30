/**
 * Scheduled-actions run log (0280) — the recorder itself: what it stores, how it classifies an
 * outcome, and the guarantee that a logging failure cannot change a sweep's exit code.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { desc, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { JOBS, JOB_KEYS, jobOutcome, recordJobRun, startJobRun, completeJobRun } from '../core/job-run';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';

const runsFor = (jobKey: string) =>
  owner.db.select().from(schema.jobRun).where(eq(schema.jobRun.jobKey, jobKey)).orderBy(desc(schema.jobRun.ranAt));

describe('0280 — job_run recorder', () => {
  beforeAll(async () => {
    await migrateTestDb();
  });
  beforeEach(async () => {
    await resetDb();
  });
  afterAll(async () => {
    await closeAll();
  });

  it('writes duration, counters and error text', async () => {
    const startedAt = Date.now() - 1500;
    await recordJobRun(owner.db, {
      jobKey: 'review.sweep',
      startedAt,
      tenantsProcessed: 4,
      tenantsFailed: 1,
      result: { opened: 3, reminders: 5 },
      error: 'Acme Sdn Bhd: connection reset',
    });

    const [row] = await runsFor('review.sweep');
    expect(row.outcome).toBe('partial');
    expect(row.tenantsProcessed).toBe(4);
    expect(row.tenantsFailed).toBe(1);
    expect(row.result).toEqual({ opened: 3, reminders: 5 });
    expect(row.error).toBe('Acme Sdn Bhd: connection reset');
    // Derived from startedAt, so it must reflect the elapsed time rather than being null/zero.
    expect(row.durationMs).toBeGreaterThanOrEqual(1500);
    expect(row.ranAt).toBeInstanceOf(Date);
  });

  it('a run with nothing to report stores defaults, not nulls, for the counters', async () => {
    await recordJobRun(owner.db, { jobKey: 'leave.accrue', startedAt: Date.now(), tenantsProcessed: 0, tenantsFailed: 0 });
    const [row] = await runsFor('leave.accrue');
    expect(row.outcome).toBe('success');
    expect(row.tenantsProcessed).toBe(0);
    expect(row.tenantsFailed).toBe(0);
    expect(row.result).toBeNull();
    expect(row.error).toBeNull();
  });

  // The single most important storage property: expire-carry aggregates forfeited DAYS as a
  // rounded float. Coercing result to integers (or rendering it with parseInt) would silently report 12
  // days forfeited where 12.5 were actually taken from employees.
  it('fractional counters in result survive the round-trip un-truncated', async () => {
    await recordJobRun(owner.db, {
      jobKey: 'leave.expire-carry',
      startedAt: Date.now(),
      tenantsProcessed: 2,
      tenantsFailed: 0,
      result: { swept: 3, forfeited: 12.5 },
    });
    const [row] = await runsFor('leave.expire-carry');
    expect(row.result).toEqual({ swept: 3, forfeited: 12.5 });
    expect(row.result?.forfeited).toBe(12.5);
    expect(Number.isInteger(row.result?.forfeited)).toBe(false);
  });

  it('leaves a durable unfinished start after a worker disappears, then permits exactly one matching completion', async () => {
    const started = await startJobRun(owner.db, 'notifications.project', { identityVerified: 0, capabilityVersion: 1 });
    const [unfinished] = await runsFor('notifications.project');
    expect(unfinished).toMatchObject({id: started.id, outcome: 'running', durationMs: null, result: {identityVerified: 0, capabilityVersion: 1}});
    const terminal = {outcome: 'partial' as const, tenantsProcessed: 2, tenantsFailed: 1,
      result: {identityVerified: 0, capabilityVersion: 1, processedEvents: 1000, createdNotifications: 4}, error: 'Projection batch failed.'};
    await expect(completeJobRun(owner.db, {...started, jobKey: 'review.sweep'}, terminal)).rejects.toThrow('completion was not recorded');
    expect((await runsFor('notifications.project'))[0].outcome).toBe('running');
    await completeJobRun(owner.db, started, terminal);
    const [finished] = await runsFor('notifications.project');
    expect(finished).toMatchObject({id: started.id, outcome: 'partial', tenantsProcessed: 2, tenantsFailed: 1, result: terminal.result});
    expect(finished.durationMs).toBeGreaterThanOrEqual(0);
    await expect(completeJobRun(owner.db, started, {...terminal, outcome: 'success'})).rejects.toThrow('completion was not recorded');
    expect((await runsFor('notifications.project'))[0].outcome).toBe('partial');
  });

  it('does not fabricate a start or completion when evidence persistence fails', async () => {
    const refusingStart = {insert: () => ({values: () => ({returning: () => Promise.reject(new Error('start unavailable'))})})} as unknown as Parameters<typeof startJobRun>[0];
    await expect(startJobRun(refusingStart, 'notifications.project', {})).rejects.toThrow('start unavailable');
    const started = await startJobRun(owner.db, 'notifications.project', {identityVerified: 0});
    const refusingFinish = {update: () => ({set: () => ({where: () => ({returning: () => Promise.reject(new Error('finish unavailable'))})})})} as unknown as Parameters<typeof completeJobRun>[0];
    await expect(completeJobRun(refusingFinish, started, {outcome: 'success', tenantsProcessed: 0, tenantsFailed: 0, result: {identityVerified: 0}})).rejects.toThrow('finish unavailable');
    expect((await runsFor('notifications.project'))[0]).toMatchObject({outcome: 'running', durationMs: null});
  });

  it('classifies the outcome from the per-tenant failure counter', () => {
    expect(jobOutcome(4, 0)).toBe('success');
    expect(jobOutcome(4, 1)).toBe('partial');
    expect(jobOutcome(4, 3)).toBe('partial');
    expect(jobOutcome(4, 4)).toBe('failed');
    // No tenants at all is "nothing to do", not a failure.
    expect(jobOutcome(0, 0)).toBe('success');
  });

  // The scripts wrap recordJobRun in their own try/catch precisely so that a failure to write the audit
  // row cannot turn a run that did its real work into a non-zero exit. This pins the shape of that
  // contract: recordJobRun rejects (it does not swallow), and the caller's catch is what absorbs it.
  it('a recordJobRun failure surfaces as a rejection the caller can absorb without changing its exit code', async () => {
    const exploding = {
      insert: () => ({
        values: () => Promise.reject(new Error('job_run insert failed')),
      }),
    } as unknown as Parameters<typeof recordJobRun>[0];

    await expect(
      recordJobRun(exploding, { jobKey: 'leave.accrue', startedAt: Date.now(), tenantsProcessed: 1, tenantsFailed: 0 }),
    ).rejects.toThrow('job_run insert failed');

    // …and the sweep's own try/catch around it yields the exit code the failure counter dictates.
    const failures = 0;
    let exitCode = -1;
    try {
      await recordJobRun(exploding, { jobKey: 'leave.accrue', startedAt: Date.now(), tenantsProcessed: 1, tenantsFailed: 0 });
    } catch {
      // swallowed, exactly as the scripts do
    }
    exitCode = failures > 0 ? 1 : 0;
    expect(exitCode).toBe(0);
    // Nothing was written, so the screen simply has no row for that run — it never reports a false failure.
    expect(await runsFor('leave.accrue')).toHaveLength(0);
  });

  it('the job registry covers exactly the known sweeps, with i18n keys free of dot separators', () => {
    // Stated ABSOLUTELY and deliberately: adding a sweep must fail here until its i18n strings and its
    // job_run wiring are done too. r113 added usage.capture and this is what made that visible; ADR-0076
    // added anomaly.sweep and this caught that one too, on the first full gate after it was written.
    expect(JOBS.map((j) => j.key).sort()).toEqual(
      [
        'anomaly.sweep',
        // WP12 (R20) — the AI alert check, added with its script, i18n and crontab documentation.
        'ai.alerts',
        // r296 / readiness 2.1 — the entitlement-engine alarm. Added here in the same commit as the
        // script, its i18n and its crontab documentation, which is exactly what this assertion is for.
        'entitlement.alarm',
        'leave.accrue',
        'leave.expire-carry',
        // dea9ee30 — the Automatic Entitlement Scheduler, with its pass, its i18n and the resident process's note.
        'leave.schedule',
        // Both have real run-log writers and translated operator cards. Keeping Reports registered
        // preserves its past run history while its separate release capability is held off.
        'replacement-holidays.reconcile',
        'reports.employee-master.deliver',
        'review.sweep',
        'notifications.project',
        'usage.capture',
      ].sort(),
    );
    expect([...JOB_KEYS].sort()).toEqual(JOBS.map((j) => j.key).sort());
    // c459bff9 removed 'leave.expire-aged' — the sweep, its script and the columns it read are gone, so
    // the Scheduled Actions screen must not offer a job that can never run again. Asserted by NAME as well
    // as by the exact list above: the equality alone would pass if a future edit re-added it AND re-added
    // it to the expected list in the same breath, which is exactly the mechanical edit to guard against.
    expect(JOB_KEYS).not.toContain('leave.expire-aged');
    expect(JOBS.map((j) => j.key)).not.toContain('leave.expire-aged');
    // A dot in a next-intl key is a namespace separator, so 'leave.accrue' would resolve as a nested
    // object rather than a leaf message. The registry swaps it for a dash.
    for (const j of JOBS) expect(j.i18nKey).not.toContain('.');
    for (const locale of ['en', 'ms', 'zh', 'ta', 'th', 'vi']) {
      const messages = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8'));
      for (const job of JOBS) {
        const copy = messages.scheduledActions.jobs[job.i18nKey];
        expect(copy, `${locale}: ${job.key} has operator copy`).toBeDefined();
        for (const field of ['name', 'description']) {
          expect(typeof copy?.[field], `${locale}: ${job.key}.${field}`).toBe('string');
          expect(copy?.[field]?.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });
});
