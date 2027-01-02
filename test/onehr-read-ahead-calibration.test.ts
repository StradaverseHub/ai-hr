/** OneHR's calibration reading worked out ahead, for the HOD, the BU calibrator and the BG CEO. Invented people, units, figures and replies. */
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, sql, type SQL } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
type Step = (() => Promise<void>) | undefined;
const hooks = vi.hoisted(() => ({ reading: 'approved', ahead: {} as Record<string, string>, rule: '', sources: 0, opened: 0, asserts: 0,
  /** Run after the first look and before the call; inside the transaction that stores, after the check; and as the nth source check begins. */
  between: undefined as Step, storing: undefined as Step, atAssert: undefined as ((n: number) => Promise<void>) | undefined }));
vi.mock('../lib/ai/provider-data-reviews', async (actual) => { const real = await actual<typeof import('../lib/ai/provider-data-reviews')>(); return { ...real, providerDataReviewStatus: (id: string) => id === 'performance_narrative_selection_v1' ? hooks.reading : real.providerDataReviewStatus(id) }; });
vi.mock('../lib/ai/onehr-read-ahead-approvals', async (actual) => ({ ...await actual<typeof import('../lib/ai/onehr-read-ahead-approvals')>(), readAheadReviewStatus: (kind: string) => hooks.ahead[kind] ?? 'pending' }));
vi.mock('../packs/performance/onehr/insight-prompt', async (actual) => { const real = await actual<typeof import('../packs/performance/onehr/insight-prompt')>(); return { ...real, performanceInsightInstruction: (calibrator: boolean) => real.performanceInsightInstruction(calibrator) + hooks.rule }; });
vi.mock('../packs/performance/onehr/insight-source', async (actual) => { const real = await actual<typeof import('../packs/performance/onehr/insight-source')>(); return { ...real, getAssessmentInsightSourceTx: async (...args: Parameters<typeof real.getAssessmentInsightSourceTx>) => { hooks.sources++; await hooks.storing?.(); return real.getAssessmentInsightSourceTx(...args); } }; });
vi.mock('../packs/performance/onehr/evidence-reading', async (actual) => { const real = await actual<typeof import('../packs/performance/onehr/evidence-reading')>(); return { ...real, readAssessmentFileTexts: async (...args: Parameters<typeof real.readAssessmentFileTexts>) => { await hooks.between?.(); return real.readAssessmentFileTexts(...args); } }; });
vi.mock('../packs/performance/onehr/provider-source-authority', async (actual) => { const real = await actual<typeof import('../packs/performance/onehr/provider-source-authority')>(); return { ...real, assertPerformanceProviderSourceTx: async (...args: Parameters<typeof real.assertPerformanceProviderSourceTx>) => { hooks.asserts++; await hooks.atAssert?.(hooks.asserts); return real.assertPerformanceProviderSourceTx(...args); } }; });
import type { Db } from '../db/client';
import * as schema from '../db/schema';
import { createCompany } from '../core/admin';
import { anthropicAdapter } from '../lib/ai/providers/anthropic';
import { getAssessmentPerformanceInsight } from '../packs/performance/onehr/insight-service';
import { withPerformanceTenant } from '../core/module-gate';
import { queueSeats, runReadAhead, type ReadAheadOptions, type Seat } from '../packs/performance/onehr/read-ahead';
import { closeAll, owner, setModule } from './harness';
import { stubOperatorAiAccount } from './helpers/operator-ai-account';
import { buildFixture, kpiLine, reviewOf, year, type Fixture } from './performance-unit-exclusion-fixture';

// S is read about; M1 is S's HOD, M2 the unit's BU CEO, R the business group's.
let f: Fixture, S: string, holding: string, policy: string;
const SEATS = { hod: 'M1', bu: 'M2', bg: 'R' } as const, ALL = Object.keys(SEATS) as Seat[];
const PART = { hod: 'pm_hod', bu: 'pm_buceo', bg: 'tb_bgceo' } as const;
const id = { hod: randomUUID(), bu: randomUUID(), bg: randomUUID(), seatBu: randomUUID(), seatBg: randomUUID() };
const emp = (name: string) => f.P[name].employmentId, user = (name: string) => f.U[name].userId as string;
const START = `${year - 1}-01-01`, WHY = 'Invented moderation reason', SELF = 'Invented self remark';
const raw = (...changes: SQL[]) => owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); for (const change of changes) await tx.execute(change); });
const lock = (seat: Seat) => sql`update performance_onehr_calibration set performance_locked_at = now() where id = ${id[seat]}`;
const unlock = (seat: Seat) => sql`update performance_onehr_calibration set performance_locked_at = null where id = ${id[seat]}`;
/** What has happened by the time each seat's turn comes. */
const before: Record<Seat, () => SQL[]> = { hod: () => [], bu: () => [lock('hod')], bg: () => [lock('hod'), lock('bu')] };
const setting = (feature: 'pm' | 'calib', on: boolean) => sql`insert into tenant_setting (tenant_id, key, value, source) values (${f.b.tenantId}, ${`performance.ai_${feature}_enabled`}, ${JSON.stringify(on)}::jsonb, 'customer') on conflict (tenant_id, key) do update set value = excluded.value`;
const inPolicy = (path: string, value: unknown) => sql`update performance_onehr_cycle set policy = jsonb_set(policy, ${`{${path}}`}::text[], ${JSON.stringify(value)}::jsonb) where cycle_id = ${f.cycleId}`;
const dates = (seat: Seat, from: number, to: number) => inPolicy(`windows,${PART[seat]}`, { opensAt: new Date(Date.now() + from * 864e5).toISOString(), closesAt: new Date(Date.now() + to * 864e5).toISOString() });
const lineUnlocked = () => sql`update performance_onehr_review set kpis = jsonb_set(kpis, '{1,locked}', 'false') where review_id = ${S}`;
const kpis = () => {
  const at = new Date().toISOString();
  const line = (title: string, approved: number, actual = 100) => ({ ...kpiLine({ title, moderator: emp('M0'), actual, weightBp: 2500, locked: true, setting: 'approved' }), approvedActual: approved, moderationRemark: WHY, approvalChain: [{ employmentId: emp('M0'), actual: approved, remark: WHY, at }] });
  // The last two, one high and one low with no file, give the AI something to put in order.
  return JSON.stringify([line('Invented line', 50), line('Another line', 150), line('High line', 200, 200), line('Low line', 20, 20)]);
};

beforeAll(async () => {
  vi.stubEnv('AI_CONFIG_SECRET', 'fictional-read-ahead-secret-01234567890123456789');
  f = await buildFixture();
  S = await reviewOf(f.cycleId, f.P.S);
  holding = (await createCompany(f.a, { legalName: 'Invented Holding Sdn Bhd' })).id;
  policy = JSON.stringify(Array.from(await owner.db.execute<{ policy: unknown }>(sql`select policy from performance_onehr_cycle where cycle_id = ${f.cycleId}`))[0].policy);
  const t = f.b.tenantId, by = f.a.userId;
  const session = (seat: Seat, kind: string, company: string | null, hod: string | null) => sql`insert into performance_onehr_calibration (id, tenant_id, cycle_id, name, tier, anchor_kind, company_id, anchor_employment_id, reviewer_user_ids)
    values (${id[seat]}, ${t}, ${f.cycleId}, ${`Invented ${seat}`}, ${seat}, ${kind}, ${company}, ${hod}, '{}')`;
  await raw(sql`update company set parent_company_id = ${holding} where id in (${f.b.companyId}, ${f.companyB})`,
    sql`insert into performance_hod_assignment (tenant_id, subject_employment_id, hod_employment_id, valid_from, source, created_by) values (${t}, ${emp('S')}, ${emp('M1')}, ${START}, 'admin', ${by})`,
    sql`insert into performance_leader_seat (id, tenant_id, seat_type, company_id, holder_employment_id, valid_from, source, created_by) values
      (${id.seatBu}, ${t}, 'bu_ceo', ${f.b.companyId}, ${emp('M2')}, ${START}, 'admin', ${by}), (${id.seatBg}, ${t}, 'bg_ceo', ${holding}, ${emp('R')}, ${START}, 'admin', ${by})`,
    session('hod', 'hod', null, emp('M1')), session('bu', 'bu_ceo', f.b.companyId, null), session('bg', 'bg_ceo', holding, null),
    ...ALL.map((seat) => sql`insert into performance_onehr_calibration_entry (tenant_id, session_id, review_id, employment_id) values (${t}, ${id[seat]}, ${S}, ${emp('S')})`));
}, 120_000);
/** Everything a case may change, put back. */
beforeEach(async () => {
  Object.assign(hooks, { reading: 'approved', ahead: { pm_calib: 'approved' }, rule: '', sources: 0, opened: 0, asserts: 0, between: undefined, storing: undefined, atAssert: undefined });
  vi.stubEnv('ONEHR_READ_AHEAD', '1');
  stubOperatorAiAccount({ provider: 'anthropic', model: 'fictional-model', apiKey: 'fictional-key' });
  await setModule(f.b.tenantId, 'performance', 'active');
  await raw(sql`delete from onehr_read_ahead_job`, sql`delete from performance_assessment_insight`, sql`delete from ai_model_run`, sql`delete from performance_assessment_release`,
    sql`update performance_onehr_calibration set performance_locked_at = null`, sql`update performance_onehr_calibration_entry set performance_locked_at = null, performance = 'BE', performance_note = ''`,
    sql`update performance_onehr_review set results_submitted_at = now(), self_remark = ${SELF}, kpis = ${kpis()}::jsonb where review_id = ${S}`,
    sql`update performance_onehr_cycle set policy = ${policy}::jsonb where cycle_id = ${f.cycleId}`, sql`update review_cycle set status = 'open' where id = ${f.cycleId}`,
    sql`update employment set terminated_on = null where id = ${emp('S')}`, sql`update performance_hod_assignment set hod_employment_id = ${emp('M1')}`,
    sql`update performance_leader_seat set holder_employment_id = ${emp('M2')} where id = ${id.seatBu}`, sql`update performance_leader_seat set holder_employment_id = ${emp('R')} where id = ${id.seatBg}`,
    setting('pm', true), setting('calib', true));
});
afterAll(async () => { await closeAll(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const url = () => { const value = process.env.TEST_MIGRATION_DATABASE_URL; if (!value) throw Error('Timer database missing'); return value; };
type Timer = { db: Db; close: () => Promise<void> };
const mainTimer = (): Timer => ({ db: owner.db as unknown as Db, close: async () => {} });
const pass = (options: ReadAheadOptions = {}, open: () => Timer = mainTimer) => runReadAhead(url(), () => { hooks.opened++; return open(); }, [f.b.tenantId], options);
const queue = (timer: Db = mainTimer().db) => queueSeats(timer, f.b.tenantId, S);
const answers = (during?: () => Promise<unknown>, items = '{"items":[0]}') => vi.spyOn(anthropicAdapter, 'generate').mockReset().mockImplementation(async () => { await during?.(); return items; });
const jobs = async () => Array.from(await owner.db.execute<{ kind: string; seat: string | null; context_id: string; reader_user_id: string; state: string; calls: number }>(sql`select kind, seat, context_id, reader_user_id, state, calls from onehr_read_ahead_job order by seat_rank`));
const stored = () => owner.db.select().from(schema.assessmentInsight).where(eq(schema.assessmentInsight.reviewId, S));
const runs = () => owner.db.select().from(schema.aiModelRun).where(eq(schema.aiModelRun.tenantId, f.b.tenantId));
const page = (name: string, seat: Seat, generate = false) => getAssessmentPerformanceInsight(f.U[name], S, id[seat], { generate });
const nothing = async () => { expect(await stored()).toEqual([]); };

// The second owner: no superuser, no row-level security exemption, as on a real server. Its name is this run's own.
const RESTRICTED = `calibration_reading_owner_${process.pid}`;
describe.each([['the superuser who owns the test storage', null], ['an owner with no special rights', RESTRICTED]] as const)('the timer as %s', (_name, as) => {
  let timer: Timer = mainTimer(), link: ReturnType<typeof postgres> | undefined;
  beforeAll(async () => {
    if (!as) { timer = mainTimer(); return; }
    await owner.db.execute(sql.raw(`create role ${as} nologin nosuperuser nobypassrls`));
    const objects = await owner.db.execute<{ command: string }>(sql`
      select format('ALTER SCHEMA %I OWNER TO %I', nspname, ${as}::text) command from pg_namespace where nspname in ('app','public','drizzle')
      union all select format('ALTER %s %I.%I OWNER TO %I', case c.relkind when 'v' then 'VIEW' when 'S' then 'SEQUENCE' else 'TABLE' end, n.nspname, c.relname, ${as}::text)
        from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('app','public','drizzle') and c.relkind in ('r','p','v','S')
        and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('a','i','e'))
      union all select format('ALTER %s %I.%I(%s) OWNER TO %I', case p.prokind when 'p' then 'PROCEDURE' when 'a' then 'AGGREGATE' else 'FUNCTION' end, n.nspname, p.proname, pg_get_function_identity_arguments(p.oid), ${as}::text)
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app','public')
        and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')`);
    await owner.db.transaction(async (tx) => { for (const o of objects) await tx.execute(sql.raw(o.command)); });
    link = postgres(url(), { max: 2, onnotice: () => {}, connection: { role: as } as never });
    const db = drizzle(link) as unknown as Db;
    timer = { db, close: async () => {} };
  }, 120_000);
  afterAll(async () => {
    if (!as) return;
    await link?.end();
    await owner.db.execute(sql.raw(`reassign owned by ${as} to current_user`));
    await owner.db.execute(sql.raw(`drop owned by ${as}`));
    await owner.db.execute(sql.raw(`drop role ${as}`));
  }, 120_000);

  it('works with the rights its name says', async () => {
    expect(Array.from(await timer.db.execute(sql`select (rolsuper or rolbypassrls) special from pg_roles where rolname = current_user`))).toEqual([{ special: !as }]);
  });
  it.each(ALL)('queues the %s seat and holds its turn for that leader alone', async (seat) => {
    await raw(...before[seat]());
    expect(await queue(timer.db)).toBe(1);
    expect(await jobs()).toEqual([{ kind: 'pm_calib', seat, context_id: id[seat], reader_user_id: user(SEATS[seat]), state: 'queued', calls: 0 }]);
    const held = (name: string) => withPerformanceTenant(f.U[name], async (tx) => (await tx.execute<{ due: boolean }>(sql`select app.onehr_read_ahead_hold_my_turn(${id[seat]}::uuid, ${S}::uuid) as due`))[0].due);
    for (const other of ALL) expect(await held(SEATS[other])).toBe(other === seat);
    await raw(lock(seat));
    expect(await held(SEATS[seat])).toBe(false);
  });
  it.each(ALL)('leaves the %s seat what that leader\'s own click leaves', async (seat) => {
    await raw(...before[seat]());
    const adapter = answers(), kept = async () => (await stored()).map((row) => [row.contextId, row.actorUserId, row.source, row.data]);
    await queue(timer.db);
    expect(await pass({}, () => timer)).toMatchObject({ state: 'ran', retried: 0 });
    // The job got as far as making the reading, rather than being passed over as no longer due.
    expect(hooks.asserts + hooks.sources).toBeGreaterThan(0);
    const job = { kept: await kept(), calls: adapter.mock.calls.map((call) => JSON.stringify(call)) };
    await raw(sql`delete from performance_assessment_insight`);
    adapter.mockClear();
    await page(SEATS[seat], seat, true).catch(() => null);
    expect(job).toEqual({ kept: await kept(), calls: adapter.mock.calls.map((call) => JSON.stringify(call)) });
  });
});

describe('each seat\'s reading', () => {
  it.each(ALL)('prepares the %s seat\'s reading, sending exactly what that leader\'s own click sends', async (seat) => {
    await raw(...before[seat]());
    const adapter = answers();
    expect(await queue()).toBe(1);
    expect(await jobs()).toEqual([{ kind: 'pm_calib', seat, context_id: id[seat], reader_user_id: user(SEATS[seat]), state: 'queued', calls: 0 }]);
    expect(await pass()).toMatchObject({ state: 'ran', done: 1, skipped: 0, retried: 0 });
    expect(await stored()).toMatchObject([{ contextId: id[seat], actorUserId: user(SEATS[seat]), source: 'ai' }]);
    expect(await jobs()).toMatchObject([{ state: 'done', calls: 1 }]);
    const ready = await page(SEATS[seat], seat);
    expect(ready).toMatchObject({ pending: false, source: 'ai' });
    expect(adapter).toHaveBeenCalledTimes(1);
    await raw(sql`delete from performance_assessment_insight`);
    expect((await page(SEATS[seat], seat, true)).data).toEqual(ready.data);
    expect(adapter).toHaveBeenCalledTimes(2);
    const [job, click] = adapter.mock.calls.map((call) => JSON.stringify(call));
    expect(job).toBe(click);
    for (const word of ['Person ', WHY, SELF, 'Invented line', 'Another line', 'High line', 'Low line']) expect(job).not.toContain(word);
  });
});

describe('switched off', () => {
  const locks: [string, () => unknown][] = [
    ['the server setting', () => vi.stubEnv('ONEHR_READ_AHEAD', '')],
    ['the approval of the reading itself', () => { hooks.reading = 'pending'; }],
    ['the approval of this kind, with both of the line manager\'s given', () => { hooks.ahead = { pm_lm: 'approved', comp_lm: 'approved' }; }],
  ];
  it.each(locks)('queues, asks, records and stores nothing without %s', async (_name, off) => {
    await queue();
    off();
    const adapter = answers();
    await pass();
    expect([adapter.mock.calls.length, hooks.sources, await runs(), await stored()]).toEqual([0, 0, [], []]);
    await raw(sql`delete from onehr_read_ahead_job`);
    expect(await queue()).toBe(0);
    expect(await jobs()).toEqual([]);
  });
  it.each(['pm', 'calib'] as const)('asks, records and stores nothing with the company\'s %s AI switch off', async (feature) => {
    await queue(); await raw(setting(feature, false));
    const adapter = answers();
    expect(await pass()).toMatchObject({ done: 0, skipped: 1 });
    expect([adapter.mock.calls.length, hooks.sources, await runs(), await stored()]).toEqual([0, 0, [], []]);
  });
  it('opens no connection with no kind approved', async () => {
    hooks.ahead = {};
    expect(await pass()).toMatchObject({ state: 'off' });
    expect(hooks.opened).toBe(0);
  });
  it('leaves the line managers\' kinds off when only this one is approved', async () => {
    await raw(sql`insert into onehr_read_ahead_job (tenant_id, kind, review_id, context_id, reader_user_id) select ${f.b.tenantId}, k, ${S}, ${S}, ${user('M0')} from unnest(array['pm_lm','comp_lm']) k`);
    const adapter = answers();
    expect(await pass()).toMatchObject({ done: 0, skipped: 2 });
    expect([adapter.mock.calls.length, await runs(), await stored()]).toEqual([0, [], []]);
  });
  it('ships with its own record pending', async () => {
    const actual = await vi.importActual<typeof import('../lib/ai/onehr-read-ahead-approvals')>('../lib/ai/onehr-read-ahead-approvals');
    const { PROVIDER_DATA_REVIEW_RECORDS } = await import('../lib/ai/provider-data-approvals');
    expect(PROVIDER_DATA_REVIEW_RECORDS.filter((r) => r.contractId === 'onehr_read_ahead_pm_calib_v1')).toEqual([{ contractId: 'onehr_read_ahead_pm_calib_v1', status: 'pending', sourceDigest: '', reviewer: 'pending', evidence: 'pending', reviewedAt: 'pending' }]);
    expect(actual.readAheadReviewStatus('pm_calib')).toBe('pending');
  });
  it('marks the application\'s own transactions for this kind alone', async () => {
    const { withTenant } = await import('../db/client');
    const marks = () => withTenant(f.a, async (tx) => Array.from(await tx.execute(sql`select coalesce(current_setting('app.onehr_read_ahead_pm_calib', true), '') calib, coalesce(current_setting('app.onehr_read_ahead', true), '') pm, coalesce(current_setting('app.onehr_read_ahead_comp_lm', true), '') comp`))[0]);
    expect(await marks()).toEqual({ calib: '1', pm: '', comp: '' });
    hooks.ahead = { pm_lm: 'approved' };
    expect(await marks()).toEqual({ calib: '', pm: '1', comp: '' });
  });
});

describe('a kind and its seat', () => {
  const add = (kind: string, seat: string | null) => sql`insert into onehr_read_ahead_job (tenant_id, kind, review_id, context_id, reader_user_id, seat) values (${f.b.tenantId}, ${kind}, ${S}, ${seat ? id.hod : S}, ${user('M1')}, ${seat})`;
  it('go together in the database', async () => {
    for (const [kind, seat] of [['pm_calib', null], ['pm_lm', 'hod'], ['comp_lm', 'hod']] as const) await expect(raw(add(kind, seat))).rejects.toMatchObject({ cause: { constraint_name: 'onehr_read_ahead_job_kind_seat' } });
    await raw(add('pm_calib', 'hod'), add('pm_lm', null), add('comp_lm', null));
    expect(await jobs()).toHaveLength(3);
  });
  it('go together for the timer too', async () => {
    hooks.ahead = { pm_calib: 'approved', pm_lm: 'approved', comp_lm: 'approved' };
    const adapter = answers();
    const rules = Array.from(await owner.db.execute<{ n: string; d: string }>(sql`select conname n, pg_get_constraintdef(oid) d from pg_constraint where conname in ('onehr_read_ahead_job_kind_seat', 'onehr_read_ahead_job_session')`));
    expect(rules).toHaveLength(2);
    for (const rule of rules) await owner.db.execute(sql.raw(`alter table onehr_read_ahead_job drop constraint ${rule.n}`));
    try {
      // The line manager's own job for the same person is good but for the seat it names.
      await raw(sql`insert into onehr_read_ahead_job (tenant_id, kind, review_id, context_id, reader_user_id, seat) values (${f.b.tenantId}, 'pm_lm', ${S}, ${S}, ${user('M0')}, 'hod')`, add('pm_calib', null));
      expect(await pass()).toMatchObject({ done: 0, skipped: 2, retried: 0 });
      expect([adapter.mock.calls.length, hooks.asserts]).toEqual([0, 0]);
      await raw(sql`delete from onehr_read_ahead_job`);
    } finally { for (const rule of rules) await owner.db.execute(sql.raw(`alter table onehr_read_ahead_job add constraint ${rule.n} ${rule.d}`)); }
  });
  it('skips a job whose session is another tier\'s', async () => {
    await queue(); await raw(sql`update onehr_read_ahead_job set seat = 'bu'`);
    answers();
    expect(await pass()).toMatchObject({ done: 0, skipped: 1 });
    expect(hooks.asserts).toBe(0);
  });
});

/** Each thing that ends the HOD's turn, or the timer's leave to prepare it. */
const ends: [string, () => Promise<unknown>][] = [
  ['a KPI line is unlocked', () => raw(lineUnlocked())],
  ['the tier submits', () => raw(lock('hod'))],
  ['a higher tier submits', () => raw(lock('bu'))],
  ['the result is released', () => raw(sql`insert into performance_assessment_release (tenant_id, review_id, performance_released_at) values (${f.b.tenantId}, ${S}, now())`)],
  ['the results are reopened', () => raw(sql`update performance_onehr_review set results_submitted_at = null where review_id = ${S}`)],
  ['the cycle closes', () => raw(sql`update review_cycle set status = 'closed' where id = ${f.cycleId}`)],
  ['the seat changes hands', () => raw(sql`update performance_hod_assignment set hod_employment_id = ${emp('A')}`)],
  ['the person leaves', () => raw(sql`update employment set terminated_on = current_date - 5 where id = ${emp('S')}`)],
  ['the module goes off', () => setModule(f.b.tenantId, 'performance', 'disabled')],
  ['the performance part of the cycle goes off', () => raw(inPolicy('modules,pm', false))],
  ['the calibration part of the cycle goes off', () => raw(inPolicy('modules,calibration', false))],
  ['the performance AI switch goes off', () => raw(setting('pm', false))],
  ['the calibration AI switch goes off', () => raw(setting('calib', false))],
  ['the part closes', () => raw(dates('hod', -9, -2))],
  ['the approval is taken back', async () => { hooks.ahead = { comp_lm: 'approved' }; }],
];
describe('no longer due', () => {
  it.each(ends)('when the job is taken: %s', async (_name, change) => {
    await queue(); await change();
    const adapter = answers();
    await pass();
    // `asserts` counts the steps of a reading: none was begun.
    expect([adapter.mock.calls.length, hooks.asserts, await runs()]).toEqual([0, 0, []]);
    await nothing();
  });
  it.each(ends)('just before the call: %s', async (_name, change) => {
    await queue();
    const adapter = answers();
    hooks.between = async () => { await change(); };
    expect(await pass()).toMatchObject({ done: 0 });
    expect([hooks.sources > 0, adapter.mock.calls.length]).toEqual([true, 0]);
    await nothing();
  });
  it.each(ends)('during the call: %s', async (_name, change) => {
    await queue();
    const adapter = answers(change);
    expect(await pass()).toMatchObject({ done: 0 });
    expect(adapter).toHaveBeenCalledTimes(1);
    await nothing();
  });
  it.each(ALL)('for the %s seat before its part opens and after it closes, and not in between', async (seat) => {
    for (const [from, to, done] of [[2, 9, 0], [-9, -2, 0], [-2, 9, 1]] as const) {
      await raw(...before[seat](), dates(seat, from, to)); await queue(); answers();
      expect([from, (await pass()).done]).toEqual([from, done]);
    }
  });
  it('is settled before a call is counted', async () => {
    await queue(); answers();
    hooks.between = () => raw(lock('hod'));
    await pass();
    expect(await jobs()).toMatchObject([{ state: 'skipped', calls: 0 }]);
  });
  it('stays settled when the change is undone before the reading would be stored', async () => {
    await queue();
    const adapter = answers();
    let locked = false, checks = 0;
    hooks.between = async () => { await raw(lock('hod')); locked = true; };
    // The check before the call finds the lock; it is taken back only at the one after.
    hooks.atAssert = async () => { if (locked && ++checks === 2) await raw(unlock('hod')); };
    expect(await pass()).toMatchObject({ done: 0, skipped: 1 });
    expect([locked, adapter.mock.calls.length]).toEqual([true, 0]);
    await nothing();
  });
  it('is asked again as the call is let through', async () => {
    await queue();
    const adapter = answers();
    let landed = false;
    // The first check made after the call is counted.
    hooks.atAssert = async () => { if (!landed && (await jobs())[0].calls === 1) { landed = true; await raw(lock('hod')); } };
    expect(await pass()).toMatchObject({ done: 0, skipped: 1 });
    expect([landed, adapter.mock.calls.length]).toEqual([true, 0]);
    await nothing();
  });
  it('never reads the manager\'s values once a line is unlocked', async () => {
    await queue();
    const adapter = answers();
    // After the job is taken and before anything about the person is read.
    hooks.atAssert = async (n) => { if (n === 1) await raw(lineUnlocked()); };
    expect(await pass()).toMatchObject({ done: 0, skipped: 1 });
    expect([hooks.sources, adapter.mock.calls.length]).toEqual([0, 0]);
    await nothing();
  });
  it('makes a submit, a KPI unlock and a reopen wait until the reading is stored', async () => {
    await queue();
    const tried: unknown[] = [];
    answers(async () => {
      hooks.storing = async () => {
        hooks.storing = undefined;
        for (const change of [lock('hod'), lineUnlocked(), sql`select pg_advisory_xact_lock(hashtextextended(${S}, 0))`]) tried.push(await owner.db.transaction(async (tx) => {
          await tx.execute(sql`set local session_replication_role = replica`); await tx.execute(sql`set local lock_timeout = '150ms'`); await tx.execute(change); return 'landed';
        }).catch((error) => (error as { cause?: { code?: string } }).cause?.code));
      };
    });
    expect(await pass()).toMatchObject({ done: 1 });
    expect(tried).toEqual(['55P03', '55P03', '55P03']);
  });
  it('still keeps the plain reading when it is the provider that fails', async () => {
    await queue(); answers(() => Promise.reject(Error('Invented outage')));
    await pass();
    expect(await stored()).toMatchObject([{ source: 'plain', retry: true }]);
  });
});

describe('the stored reading', () => {
  it('keeps the two seats of one person apart', async () => {
    await raw(lock('hod'), sql`update performance_leader_seat set holder_employment_id = ${emp('M2')} where id = ${id.seatBg}`);
    await queue(); answers(); await pass();
    expect(await jobs()).toMatchObject([{ seat: 'bu', state: 'done' }]);
    await raw(lock('bu'));
    expect(await page('M2', 'bg')).toMatchObject({ pending: true, data: null });
    await queue(); await pass();
    const rows = await stored();
    expect(rows.map((r) => [r.actorUserId, r.contextId]).sort()).toEqual([[user('M2'), id.bu], [user('M2'), id.bg]].sort());
    await raw(sql`delete from performance_assessment_insight where context_id = ${id.bu}`);
    expect([(await page('M2', 'bu')).pending, (await page('M2', 'bg')).pending]).toEqual([true, false]);
  });
  it.each([
    ['a line is unlocked', () => raw(lineUnlocked())],
    ['the results are reopened', () => raw(sql`update performance_onehr_review set results_submitted_at = null where review_id = ${S}`)],
    ['the HOD takes the submission back', () => raw(unlock('hod'))],
    ['the HOD\'s band changes', () => raw(sql`update performance_onehr_calibration_entry set performance = 'ME' where session_id = ${id.hod}`)],
    ['the rule text changes', async () => { hooks.rule = ' Invented extra rule.'; }],
  ] as [string, () => Promise<unknown>][])('is not shown as current once %s', async (_name, change) => {
    await raw(lock('hod')); await queue(); answers(); await pass();
    expect((await page('M2', 'bu')).pending).toBe(false);
    await change();
    const now = await page('M2', 'bu').catch(() => null);
    // A reopened result has nothing to read, so the page has no reading to wait for either.
    expect([now?.pending || now?.status === 'none' || !now, now?.data ?? null]).toEqual([true, null]);
  });
});

describe('the day\'s calls', () => {
  /** Calls already made today, by jobs that are finished. */
  const spent = (seat: string | null, calls: number) => sql`insert into onehr_read_ahead_job (tenant_id, kind, review_id, context_id, reader_user_id, seat, state, calls, calls_on)
    values (${f.b.tenantId}, ${seat ? 'pm_calib' : 'pm_lm'}, ${S}, ${seat ? id.bg : S}, ${user('T')}, ${seat}, 'done', ${calls}, (now() at time zone 'Asia/Kuala_Lumpur')::date)`;
  it.each([['the calibrators\' share', 'bg', 100], ['the whole day', null, 200]] as const)('stop at %s', async (_name, seat, limit) => {
    await queue(); answers();
    await raw(spent(seat, limit));
    expect(await pass()).toMatchObject({ done: 0, skipped: 0 });
    await raw(sql`update onehr_read_ahead_job set calls = ${limit - 1} where state = 'done'`);
    expect(await pass()).toMatchObject({ done: 1 });
  });
  it('still take a line manager\'s job when the calibrators\' share is used', async () => {
    await queue(); answers();
    await raw(spent('bg', 100), sql`insert into onehr_read_ahead_job (tenant_id, kind, review_id, context_id, reader_user_id) values (${f.b.tenantId}, 'pm_lm', ${S}, ${S}, ${user('M0')})`);
    expect(await pass()).toMatchObject({ skipped: 1 });
    expect((await jobs()).map((j) => [j.kind, j.state])).toContainEqual(['pm_calib', 'queued']);
  });
  it('can be set on the server', async () => {
    await queue(); answers(); await raw(spent('bg', 3));
    vi.stubEnv('ONEHR_READ_AHEAD_SEAT_DAY_CAP', '3');
    expect(await pass()).toMatchObject({ done: 0 });
    vi.stubEnv('ONEHR_READ_AHEAD_SEAT_DAY_CAP', '4');
    expect(await pass()).toMatchObject({ done: 1 });
  });
});

describe('queueing', () => {
  it('queues one job however often it is asked, and again once it is done', async () => {
    expect([await queue(), await queue(), (await jobs()).length]).toEqual([1, 1, 1]);
    answers(); await pass();
    expect(await jobs()).toMatchObject([{ state: 'done' }]);
    await queue();
    expect(await jobs()).toMatchObject([{ state: 'queued' }]);
  });
});
