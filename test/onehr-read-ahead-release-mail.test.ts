/**
 * OneHR's calibration reading worked out ahead, together with the release answer and the emails: a released result leaves no
 * reading to make or show, and an email setting and a leader seat are saved in one transaction. Run it with AIHR_TEST_OWNER_ROLE
 * to have the functions owned by a role row security binds. Invented people, units, figures and replies.
 */
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import { sql, type SQL } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const hooks = vi.hoisted(() => ({ reading: 'approved', ahead: {} as Record<string, string> }));
vi.mock('../lib/ai/provider-data-reviews', async (actual) => { const real = await actual<typeof import('../lib/ai/provider-data-reviews')>(); return { ...real, providerDataReviewStatus: (id: string) => id === 'performance_narrative_selection_v1' ? hooks.reading : real.providerDataReviewStatus(id) }; });
vi.mock('../lib/ai/onehr-read-ahead-approvals', async (actual) => ({ ...await actual<typeof import('../lib/ai/onehr-read-ahead-approvals')>(), readAheadReviewStatus: (kind: string) => hooks.ahead[kind] ?? 'pending' }));
vi.mock('../lib/onehr-mail-ipc', () => new Proxy({}, { get: (_t, name) => (name === 'then' ? undefined : () => { throw new Error('Mail was touched.'); }), has: () => true }));
import type { Db, SessionContext, Tx } from '../db/client';
import { createCompany } from '../core/admin';
import { withPerformanceTenant } from '../core/module-gate';
import { anthropicAdapter } from '../lib/ai/providers/anthropic';
import { setEmailSwitch } from '../packs/performance/onehr/email-service';
import { getAssessmentPerformanceInsight } from '../packs/performance/onehr/insight-service';
import { queueSeats, runReadAhead, type Seat } from '../packs/performance/onehr/read-ahead';
import { closeAll, createAppUser, entitledCtx, owner, setModule } from './harness';
import { stubOperatorAiAccount } from './helpers/operator-ai-account';
import { buildFixture, kpiLine, reviewOf, year, type Fixture } from './performance-unit-exclusion-fixture';

// S is read about; M1 is S's HOD, M2 the unit's BU CEO, R the business group's; T leads nobody here.
let f: Fixture, boss: SessionContext, S: string, holding: string, link: ReturnType<typeof postgres>, timer: Db;
const SEATS = { hod: 'M1', bu: 'M2', bg: 'R' } as const, ALL = Object.keys(SEATS) as Seat[];
const id = { hod: randomUUID(), bu: randomUUID(), bg: randomUUID(), seatBu: randomUUID(), seatBg: randomUUID() };
const emp = (name: string) => f.P[name].employmentId, user = (name: string) => f.U[name].userId as string;
const START = `${year - 1}-01-01`;
const raw = (...changes: SQL[]) => owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); for (const change of changes) await tx.execute(change); });
const lock = (seat: Seat) => sql`update performance_onehr_calibration set performance_locked_at = now() where id = ${id[seat]}`;
const before: Record<Seat, () => SQL[]> = { hod: () => [], bu: () => [lock('hod')], bg: () => [lock('hod'), lock('bu')] };
const kpis = () => JSON.stringify((['Invented line', 'Another line', 'High line', 'Low line'] as const).map((title, i) => ({ ...kpiLine({ title, moderator: emp('M0'), actual: [100, 100, 200, 20][i]!, weightBp: 2500, locked: true, setting: 'approved' }),
  approvedActual: [50, 150, 200, 20][i], moderationRemark: 'Invented reason', approvalChain: [{ employmentId: emp('M0'), actual: [50, 150, 200, 20][i], remark: 'Invented reason', at: new Date().toISOString() }] })));
const KIND = 'lp_hod';

beforeAll(async () => {
  vi.stubEnv('AI_CONFIG_SECRET', 'fictional-read-ahead-secret-01234567890123456789');
  f = await buildFixture();
  boss = { ...await entitledCtx(f.b, ['super_admin']), userId: await createAppUser(f.b.tenantId, null, 'super_admin'), grants: [{ role: 'super_admin', companyId: null }] };
  S = await reviewOf(f.cycleId, f.P.S);
  holding = (await createCompany(f.a, { legalName: 'Invented Holding Sdn Bhd' })).id;
  const role = process.env.AIHR_TEST_OWNER_ROLE;
  link = postgres(process.env.TEST_MIGRATION_DATABASE_URL!, { max: 2, onnotice: () => {}, ...(role ? { connection: { role } as never } : {}) });
  timer = drizzle(link) as unknown as Db;
  const t = f.b.tenantId, by = f.a.userId;
  const session = (seat: Seat, kind: string, company: string | null, hod: string | null) => sql`insert into performance_onehr_calibration (id, tenant_id, cycle_id, name, tier, anchor_kind, company_id, anchor_employment_id, reviewer_user_ids)
    values (${id[seat]}, ${t}, ${f.cycleId}, ${`Invented ${seat}`}, ${seat}, ${kind}, ${company}, ${hod}, '{}')`;
  await raw(sql`update company set parent_company_id = ${holding} where id in (${f.b.companyId}, ${f.companyB})`,
    sql`insert into performance_hod_assignment (tenant_id, subject_employment_id, hod_employment_id, valid_from, source, created_by) values (${t}, ${emp('S')}, ${emp('M1')}, ${START}, 'admin', ${by})`,
    session('hod', 'hod', null, emp('M1')), session('bu', 'bu_ceo', f.b.companyId, null), session('bg', 'bg_ceo', holding, null),
    ...ALL.map((seat) => sql`insert into performance_onehr_calibration_entry (tenant_id, session_id, review_id, employment_id, performance) values (${t}, ${id[seat]}, ${S}, ${emp('S')}, 'BE')`),
    sql`update performance_onehr_review set results_submitted_at = now(), self_remark = 'Invented self remark', kpis = ${kpis()}::jsonb where review_id = ${S}`,
    ...['pm', 'calib'].map((k) => sql`insert into tenant_setting (tenant_id, key, value, source) values (${t}, ${`performance.ai_${k}_enabled`}, 'true', 'customer') on conflict (tenant_id, key) do update set value = 'true'`));
}, 120_000);
beforeEach(async () => {
  Object.assign(hooks, { reading: 'approved', ahead: { pm_calib: 'approved' } });
  vi.stubEnv('ONEHR_READ_AHEAD', '1');
  stubOperatorAiAccount({ provider: 'anthropic', model: 'fictional-model', apiKey: 'fictional-key' });
  await setModule(f.b.tenantId, 'performance', 'active');
  const t = f.b.tenantId, by = f.a.userId;
  await raw(...['onehr_read_ahead_mark', 'onehr_read_ahead_opening', 'onehr_read_ahead_job', 'performance_assessment_insight', 'ai_model_run', 'performance_assessment_release', 'performance_leader_seat', 'onehr_email_setting'].map((table) => sql.raw(`delete from ${table}`)),
    sql`update performance_onehr_calibration set performance_locked_at = null`,
    sql`insert into performance_leader_seat (id, tenant_id, seat_type, company_id, holder_employment_id, valid_from, source, created_by) values
      (${id.seatBu}, ${t}, 'bu_ceo', ${f.b.companyId}, ${emp('M2')}, ${START}, 'admin', ${by}), (${id.seatBg}, ${t}, 'bg_ceo', ${holding}, ${emp('R')}, ${START}, 'admin', ${by})`);
});
afterAll(async () => { await link?.end(); await closeAll(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const pass = (options = {}) => runReadAhead(process.env.TEST_MIGRATION_DATABASE_URL!, () => ({ db: timer, close: async () => {} }), [f.b.tenantId], options);
const queue = () => queueSeats(timer, f.b.tenantId, S);
const answers = () => vi.spyOn(anthropicAdapter, 'generate').mockReset().mockResolvedValue('{"items":[0]}');
const rows = async <T extends Record<string, unknown>>(query: SQL) => Array.from(await owner.db.execute<T>(query));
const stored = () => rows<{ by: string; source: string }>(sql`select actor_user_id "by", source from performance_assessment_insight where review_id = ${S}`);
const page = (name: string, seat: Seat, generate = false) => getAssessmentPerformanceInsight(f.U[name], S, id[seat], { generate });
const answer = (name: string) => withPerformanceTenant(f.U[name], async (tx) => Array.from(await tx.execute<{ out: boolean | null }>(sql`select app.onehr_subject_released(${f.cycleId}::uuid, ${emp('S')}::uuid) as out`))[0].out);
const release = (column: 'performance_released_at' | 'performance_leader_released_at') => sql`insert into performance_assessment_release (tenant_id, review_id, ${sql.raw(column)}) values (${f.b.tenantId}, ${S}, now())`;

describe('a reading ahead and a result already out', () => {
  const OUT = (['performance_released_at', 'performance_leader_released_at'] as const).flatMap((column) => ALL.map((seat) => [column, seat] as const));
  it.each(OUT)('with %s set, makes and shows nothing for the %s seat, whose reader gets no release answer', async (column, seat) => {
    const adapter = answers();
    await raw(...before[seat]());
    // Queued while it was due, so the release is the only thing that ends it.
    expect(await queue()).toBe(1);
    await raw(release(column));
    expect(await answer(SEATS[seat])).toBeNull();
    expect(await pass()).toMatchObject({ state: 'ran', done: 0, skipped: 1, retried: 0 });
    expect([adapter.mock.calls.length, await stored(), await rows(sql`select 1 from ai_model_run`)]).toEqual([0, [], []]);
    expect(await page(SEATS[seat], seat)).toMatchObject({ pending: true, data: null });
    await raw(sql`delete from onehr_read_ahead_job`);
    expect(await queue()).toBe(0);
  });
  it.each(ALL)('keeps the %s seat\'s reading, made while it was due, from a reader with no release answer and no seat', async (seat) => {
    const adapter = answers();
    await raw(...before[seat]());
    expect(await queue()).toBe(1);
    expect(await pass()).toMatchObject({ done: 1, skipped: 0 });
    expect(await stored()).toEqual([{ by: user(SEATS[seat]), source: 'ai' }]);
    expect(await page(SEATS[seat], seat)).toMatchObject({ pending: false, source: 'ai' });
    for (const change of [[], [release('performance_released_at')]]) {
      await raw(...change);
      expect(await answer('T')).toBeNull();
      for (const generate of [false, true]) await expect(page('T', seat, generate)).rejects.toThrow();
    }
    expect([adapter.mock.calls.length, (await stored()).length]).toEqual([1, 1]);
  });
});

describe('an email setting and a leader seat in one transaction', () => {
  const signed = async (tx: Tx) => Array.from(await tx.execute(sql`select current_user::text "user", current_setting('app.user_id', true) id, current_setting('app.roles', true) roles, current_setting('app.grants', true) grants, coalesce(current_setting('app.onehr_seat_rule', true), '') rule`))[0];
  /** The email switched on, the unit's seat given to M2, and the email's other switch after it, as one save by the super admin. */
  const save = (fault?: string) => withPerformanceTenant(boss, async (tx) => {
    const first = await signed(tx);
    await setEmailSwitch(tx, boss.tenantId, boss.userId!, KIND, true);
    await tx.execute(sql`insert into performance_leader_seat (tenant_id, seat_type, company_id, holder_employment_id, valid_from, source, created_by) values (${boss.tenantId}, 'bu_ceo', ${f.b.companyId}, ${emp('M2')}, (now() at time zone 'Asia/Kuala_Lumpur')::date, 'admin', ${boss.userId})`);
    expect(await signed(tx)).toEqual(first);
    await setEmailSwitch(tx, boss.tenantId, boss.userId!, 'lp_buceo', true);
    if (fault) throw Error(fault);
  });
  const left = async () => ({
    emails: (await rows<{ kind: string }>(sql`select kind from onehr_email_setting where is_on order by kind`)).map((r) => r.kind),
    seats: (await rows<{ n: number }>(sql`select count(*)::int n from performance_leader_seat where seat_type = 'bu_ceo'`))[0].n,
    marks: (await rows<{ n: number }>(sql`select count(*)::int n from onehr_read_ahead_mark`))[0].n,
    jobs: (await rows<{ seat: string; reader: string }>(sql`select seat, reader_user_id reader from onehr_read_ahead_job where state = 'queued'`)),
  });
  beforeEach(async () => {
    await raw(lock('hod'), sql`delete from performance_leader_seat where seat_type = 'bu_ceo'`);
    await pass({ runCap: 0 });
    await raw(sql`delete from onehr_read_ahead_mark`, sql`delete from onehr_read_ahead_job`);
  });
  it('saves both, and the next pass queues the new holder', async () => {
    await save();
    expect(await left()).toEqual({ emails: ['lp_buceo', KIND].sort(), seats: 1, marks: 1, jobs: [] });
    await pass({ runCap: 0 });
    expect(await left()).toEqual({ emails: ['lp_buceo', KIND].sort(), seats: 1, marks: 0, jobs: [{ seat: 'bu', reader: user('M2') }] });
  });
  it('saves neither, and queues nobody, when the save fails', async () => {
    await expect(save('Invented fault')).rejects.toThrow('Invented fault');
    expect(await left()).toEqual({ emails: [], seats: 0, marks: 0, jobs: [] });
    await pass({ runCap: 0 });
    expect((await left()).jobs).toEqual([]);
  });
});
