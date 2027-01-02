/** OneHR's calibration reading worked out ahead, for a whole unit at once: the submit's own time, the queue after it, and the day's cap. Invented people and figures. */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
const hooks = vi.hoisted(() => ({ ahead: {} as Record<string, string> }));
vi.mock('../lib/ai/provider-data-reviews', async (actual) => { const real = await actual<typeof import('../lib/ai/provider-data-reviews')>(); return { ...real, providerDataReviewStatus: (id: string) => id === 'performance_narrative_selection_v1' ? 'approved' : real.providerDataReviewStatus(id) }; });
vi.mock('../lib/ai/onehr-read-ahead-approvals', async (actual) => ({ ...await actual<typeof import('../lib/ai/onehr-read-ahead-approvals')>(), readAheadReviewStatus: (kind: string) => hooks.ahead[kind] ?? 'pending' }));
import type { Db } from '../db/client';
import { createCompany } from '../core/admin';
import { todayInKualaLumpur } from '../lib/hr-date';
import { anthropicAdapter } from '../lib/ai/providers/anthropic';
import * as perf from '../packs/performance/service';
import { runReadAhead, type ReadAheadOptions } from '../packs/performance/onehr/read-ahead';
import { closeAll, owner, setModule } from './harness';
import { stubOperatorAiAccount } from './helpers/operator-ai-account';
import { buildFixture, kpiLine, year, type Fixture } from './performance-unit-exclusion-fixture';

const PEOPLE = 300, names = Array.from({ length: PEOPLE }, (_, i) => `N${i}`);
const id = { bu: randomUUID(), bg: randomUUID() };
let f: Fixture;
const raw = (...changes: SQL[]) => owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); for (const change of changes) await tx.execute(change); });
const one = async <T,>(query: SQL) => Object.values(Array.from(await owner.db.execute<Record<string, T>>(query))[0])[0] as T;
const count = (rest: SQL) => one<number>(sql`select count(*)::int from ${rest}`);
const pass = (options: ReadAheadOptions = {}) => { const url = process.env.TEST_MIGRATION_DATABASE_URL; if (!url) throw Error('Timer database missing'); return runReadAhead(url, () => ({ db: owner.db as unknown as Db, close: async () => {} }), [f.b.tenantId], options); };
const reopened = () => raw(sql`update performance_onehr_calibration set performance_locked_at = null, locked_at = null`, sql`update performance_onehr_calibration_entry set performance_locked_at = null, locked_at = null`,
  sql`delete from onehr_read_ahead_mark`, sql`delete from onehr_read_ahead_job`);
const submit = async () => {
  const revision = await one<number>(sql`select revision from performance_onehr_calibration where id = ${id.bu}`), start = performance.now();
  await perf.lockOnehrCalibration(f.U.M2, id.bu, revision, 'Invented reason', 'performance');
  return Math.round(performance.now() - start);
};
const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

beforeAll(async () => {
  vi.stubEnv('AI_CONFIG_SECRET', 'fictional-read-ahead-secret-01234567890123456789');
  vi.stubEnv('ONEHR_READ_AHEAD', '1');
  stubOperatorAiAccount({ provider: 'anthropic', model: 'fictional-model', apiKey: 'fictional-key' });
  f = await buildFixture(async (g) => { for (const name of names) g.P[name] = await g.hire(`Person ${name}`, g.b.companyId, g.dept.Y); });
  await setModule(f.b.tenantId, 'performance', 'active');
  const holding = (await createCompany(f.a, { legalName: 'Invented Holding Sdn Bhd' })).id, t = f.b.tenantId, by = f.a.userId, START = `${year - 1}-01-01`;
  // One high line and one low line with no file, so that each reading has something for the AI to put in order.
  const at = new Date().toISOString(), kpis = JSON.stringify(([['Invented line', 100, 50], ['Another line', 100, 150], ['High line', 200, 200], ['Low line', 20, 20]] as const).map(([title, actual, approved]) => ({
    ...kpiLine({ title, moderator: f.P.M0.employmentId, actual, weightBp: 2500, locked: true, setting: 'approved' }), approvedActual: approved, moderationRemark: 'Invented moderation reason',
    approvalChain: [{ employmentId: f.P.M0.employmentId, actual: approved, remark: 'Invented moderation reason', at }] })));
  const people = JSON.stringify(names.map((name) => f.P[name].employmentId));
  await raw(sql`update company set parent_company_id = ${holding} where id in (${f.b.companyId}, ${f.companyB})`,
    sql`update performance_onehr_cycle set policy = policy || '{"windows":{},"curveStrict":false}'::jsonb where cycle_id = ${f.cycleId}`,
    sql`delete from performance_hod_assignment`, sql`delete from performance_onehr_calibration_entry`,
    sql`insert into performance_onehr_calibration (id, tenant_id, cycle_id, name, tier, anchor_kind, company_id, reviewer_user_ids) values
      (${id.bu}, ${t}, ${f.cycleId}, 'Invented unit', 'bu', 'bu_ceo', ${f.b.companyId}, '{}'), (${id.bg}, ${t}, ${f.cycleId}, 'Invented group', 'bg', 'bg_ceo', ${holding}, '{}')`,
    sql`insert into performance_leader_seat (tenant_id, seat_type, company_id, holder_employment_id, valid_from, source, created_by) values
      (${t}, 'bu_ceo', ${f.b.companyId}, ${f.P.M2.employmentId}, ${START}, 'admin', ${by}), (${t}, 'bg_ceo', ${holding}, ${f.P.R.employmentId}, ${START}, 'admin', ${by})`,
    sql`update performance_onehr_review set results_submitted_at = now(), self_remark = 'Invented self remark', kpis = ${kpis}::jsonb, manager_performance = 'ME', manager_score = '100'
      where cycle_id = ${f.cycleId} and employment_id in (select value::uuid from jsonb_array_elements_text(${people}::jsonb))`,
    sql`insert into performance_onehr_calibration_entry (tenant_id, session_id, review_id, employment_id, performance) select ${t}, s.id, r.review_id, r.employment_id, 'ME'
      from performance_onehr_review r cross join performance_onehr_calibration s where s.id in (${id.bu}, ${id.bg}) and r.cycle_id = ${f.cycleId} and r.employment_id in (select value::uuid from jsonb_array_elements_text(${people}::jsonb))`,
    ...['pm', 'calib'].map((k) => sql`insert into tenant_setting (tenant_id, key, value, source) values (${t}, ${`performance.ai_${k}_enabled`}, 'true', 'customer') on conflict (tenant_id, key) do update set value = 'true'`));
}, 900_000);
afterAll(async () => { await closeAll(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

/** What the marks alone add to confirming everyone in one statement, as the database times it. Undone after. */
const marking = async () => {
  let plan: { Triggers: { 'Trigger Name': string; Time: number; Calls: number }[] } | undefined;
  await owner.db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.onehr_read_ahead_pm_calib', '1', true)`);
    const [row] = await tx.execute<{ 'QUERY PLAN': NonNullable<typeof plan>[] }>(sql`explain (analyze, format json) update performance_onehr_calibration_entry set performance_note = performance_note || '.', performance_locked_at = clock_timestamp() where session_id = ${id.bu}`);
    plan = row['QUERY PLAN'][0];
    throw new Undone();
  }).catch((error) => { if (!(error instanceof Undone)) throw error; });
  const own = plan!.Triggers.filter((t) => t['Trigger Name'].startsWith('onehr_read_ahead_seat_'));
  return { calls: own.reduce((n, t) => n + t.Calls, 0), ms: own.reduce((n, t) => n + t.Time, 0) };
};
class Undone extends Error {}

/** Everyone waiting for the group's reader, whatever ran before: the unit submitted afresh and looked at by one pass. */
const queuedUnit = async (options: ReadAheadOptions = {}) => {
  hooks.ahead = { pm_calib: 'approved' };
  await reopened();
  await raw(sql`delete from onehr_read_ahead_opening`);
  await submit();
  await pass({ ...options, runCap: 0 });
  expect(await count(sql`onehr_read_ahead_job where seat = 'bg' and state = 'queued'`)).toBe(PEOPLE);
};

describe('a whole unit submitted at once', () => {
  it('costs the submit little, and the pass after it queues everyone once', async () => {
    const times = { off: [] as number[], on: [] as number[] };
    for (let round = 0; round < 3; round++) for (const on of round % 2 ? [true, false] : [false, true]) {
      hooks.ahead = on ? { pm_calib: 'approved' } : {};
      await reopened();
      const took = await submit();
      if (round) times[on ? 'on' : 'off'].push(took);
      expect(await count(sql`onehr_read_ahead_mark where scope = 'session' and scope_id = ${id.bu}`)).toBe(on ? 1 : 0);
      expect(await count(sql`onehr_read_ahead_mark where scope = 'review'`)).toBe(on ? PEOPLE : 0);
    }
    await reopened();
    const marks = await marking();
    expect(marks.calls).toBe(PEOPLE);
    hooks.ahead = { pm_calib: 'approved' };
    await pass({ runCap: 0 });
    await reopened();
    await submit();
    const start = performance.now();
    await pass({ runCap: 0 });
    const queueing = Math.round(performance.now() - start);
    process.stdout.write(`${PEOPLE} people: submit off ${times.off} (middle ${middle(times.off)}) ms, on ${times.on} (middle ${middle(times.on)}) ms; the pass after ${queueing} ms; the marks alone ${Math.round(marks.ms)} ms\n`);
    expect(await count(sql`onehr_read_ahead_job where seat = 'bg' and state = 'queued'`)).toBe(PEOPLE);
    expect(await count(sql`onehr_read_ahead_job where seat <> 'bg'`)).toBe(0);
    expect(await count(sql`onehr_read_ahead_mark`)).toBe(0);
    // Loose on purpose: a busy machine must not fail it. The marks' own time is the closer measure.
    expect(marks.ms).toBeLessThan(1000);
    expect(middle(times.on) - middle(times.off)).toBeLessThan(Math.max(400, middle(times.off) * 0.5));
  }, 600_000);

  it('takes the longest due first within the caps, day after day, until everyone is done, and nobody twice', async () => {
    const adapter = vi.spyOn(anthropicAdapter, 'generate').mockReset().mockResolvedValue('{"items":[0]}');
    await queuedUnit();
    // Each a minute longer due than the next, in an order of their own.
    await raw(sql`update onehr_read_ahead_job j set due_at = now() - make_interval(mins => o.n::int) from (select id, row_number() over (order by md5(id::text)) n from onehr_read_ahead_job) o where o.id = j.id`);
    const order = Array.from(await owner.db.execute<{ r: string }>(sql`select review_id r from onehr_read_ahead_job order by due_at`)).map((x) => x.r);
    const finished = async () => Array.from(await owner.db.execute<{ r: string }>(sql`select review_id r from onehr_read_ahead_job where state <> 'queued'`)).map((x) => x.r);
    const first = Date.now();
    for (let day = 0; day < 3; day++) {
      const clock = () => new Date(first + day * 864e5);
      // The timer went on looking through the night.
      await raw(sql`update onehr_read_ahead_opening set seen_at = ${clock().toISOString()}::timestamptz`);
      const took: number[] = [], before = adapter.mock.calls.length;
      for (let n = 0; n < 7; n++) { const had = adapter.mock.calls.length; await pass({ now: clock }); took.push(adapter.mock.calls.length - had); }
      expect(took).toEqual([20, 20, 20, 20, 20, 0, 0]);
      expect(adapter.mock.calls.length - before).toBe(100);
      // No older job was passed over for a newer one.
      const left = new Set(order.slice((day + 1) * 100));
      expect((await finished()).filter((r) => left.has(r))).toEqual([]);
      expect(await count(sql`onehr_read_ahead_job where state = 'queued'`)).toBe(PEOPLE - (day + 1) * 100);
    }
    expect(await count(sql`(select review_id from performance_assessment_insight group by review_id) x`)).toBe(PEOPLE);
    expect(todayInKualaLumpur(new Date(first))).toBe(todayInKualaLumpur());
  }, 900_000);

  it('makes no second call for a reading already made, when its person is marked again', async () => {
    const adapter = vi.spyOn(anthropicAdapter, 'generate').mockReset().mockResolvedValue('{"items":[0]}');
    const clock = () => new Date(Date.now() + 9 * 864e5);
    // The day's first look at the open part queues everyone; only the people marked after it are looked at here.
    await queuedUnit({ now: clock });
    const fifteen = async () => {
      await raw(sql`delete from onehr_read_ahead_job`);
      await raw(sql`insert into onehr_read_ahead_mark (tenant_id, scope, scope_id) select ${f.b.tenantId}, 'review', review_id from performance_onehr_calibration_entry where session_id = ${id.bg} order by review_id limit 15`);
      await pass({ now: clock, runCap: 0 });
    };
    // Their readings are made first, here or already by an earlier test.
    await fifteen();
    await pass({ now: clock });
    expect(await count(sql`performance_assessment_insight where review_id in (select review_id from onehr_read_ahead_job)`)).toBe(15);
    adapter.mockClear();
    await fifteen();
    expect(await count(sql`onehr_read_ahead_job where state = 'queued'`)).toBe(15);
    await pass({ now: clock });
    expect([await count(sql`onehr_read_ahead_job where state = 'queued'`), adapter.mock.calls.length]).toEqual([0, 0]);
  }, 600_000);
});
