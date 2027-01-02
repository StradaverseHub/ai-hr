/** OneHR's AI competency reading of a team member worked out ahead: its switch, when it queues, its stop rules. Invented people and replies. */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
const hooks = vi.hoisted(() => ({ review: 'approved', comp: 'approved', pm: 'pending', rule: '', asked: 0, signIn: null as Error | null, lookup: null as Error | null }));
vi.mock('../lib/session', async (importActual) => { const actual = await importActual<typeof import('../lib/session')>(); return { ...actual, readerSession: (id: string) => hooks.signIn ? Promise.reject(hooks.signIn) : actual.readerSession(id) }; });
vi.mock('../packs/performance/onehr/ai-settings', async (importActual) => { const actual = await importActual<typeof import('../packs/performance/onehr/ai-settings')>(); return { ...actual, assessmentAiConfigTx: (...args: Parameters<typeof actual.assessmentAiConfigTx>) => hooks.lookup ? Promise.reject(hooks.lookup) : actual.assessmentAiConfigTx(...args) }; });
vi.mock('../lib/ai/provider-data-reviews', async (importActual) => { const actual = await importActual<typeof import('../lib/ai/provider-data-reviews')>(); return { ...actual, providerDataReviewStatus: (id: string) => id === 'performance_narrative_selection_v1' ? hooks.review : actual.providerDataReviewStatus(id) }; });
vi.mock('../lib/ai/onehr-read-ahead-approvals', async (importActual) => ({ ...await importActual<typeof import('../lib/ai/onehr-read-ahead-approvals')>(), readAheadReviewStatus: (kind: string) => kind === 'comp_lm' ? hooks.comp : hooks.pm }));
// Counted, not replaced: a stop rule must hold before the reading is asked for at all.
vi.mock('../packs/performance/onehr/competency-insight-service', async (importActual) => { const actual = await importActual<typeof import('../packs/performance/onehr/competency-insight-service')>(); return { ...actual, readAheadCompetencyInsight: (...args: Parameters<typeof actual.readAheadCompetencyInsight>) => { hooks.asked += 1; return actual.readAheadCompetencyInsight(...args); } }; });
vi.mock('../packs/performance/onehr/competency-insight-model', async (importActual) => { const actual = await importActual<typeof import('../packs/performance/onehr/competency-insight-model')>(); return { ...actual, plainCompetencyInsight: (...args: Parameters<typeof actual.plainCompetencyInsight>) => { const data = actual.plainCompetencyInsight(...args); return { ...data, paragraph: data.paragraph + hooks.rule }; } }; });
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { anthropicAdapter } from '../lib/ai/providers/anthropic';
import { AuthRequiredError } from '../lib/auth-errors';
import { InternalAuthError } from '../lib/internal-auth/errors';
import { saveCompetencyAnswers, saveCompetencyRemark, submitCompetencySelf } from '../packs/performance/onehr/competency-self-service';
import { getAssessmentCompetencyInsight } from '../packs/performance/onehr/competency-insight-service';
import { runReadAhead, type ReadAheadOptions } from '../packs/performance/onehr/read-ahead';
import { stubOperatorAiAccount } from './helpers/operator-ai-account';
import { closeAll, owner } from './harness';
import { buildFixture, reviewOf, type Fixture } from './performance-unit-exclusion-fixture';

let f: Fixture;
let C: string;
beforeEach(async () => {
  Object.assign(hooks, { review: 'approved', comp: 'approved', pm: 'pending', rule: '', asked: 0, signIn: null, lookup: null });
  vi.stubEnv('AI_CONFIG_SECRET', 'fictional-read-ahead-secret-01234567890123456789');
  vi.stubEnv('ONEHR_READ_AHEAD', '1');
  f = await buildFixture();
  C = await reviewOf(f.cycleId, f.P.C);
  stubOperatorAiAccount({ provider: 'anthropic', model: 'fictional-model', apiKey: 'fictional-key' });
  await aiSwitch(true);
});
afterAll(async () => { await closeAll(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const aiSwitch = (on: boolean) => owner.db.insert(schema.tenantSetting).values({ tenantId: f.b.tenantId, key: 'performance.ai_tc_enabled', value: on, source: 'customer' })
  .onConflictDoUpdate({ target: [schema.tenantSetting.tenantId, schema.tenantSetting.key], set: { value: on } });
const REMARK = 'I led two projects this year.';
async function answer() {
  expect(await saveCompetencyAnswers(f.U.C, C, { 'skill-1': 'yes', 'skill-2': 'yes' })).toMatchObject({ ok: true });
  expect(await saveCompetencyRemark(f.U.C, C, REMARK)).toMatchObject({ ok: true });
}
async function submit() {
  await answer();
  expect(await submitCompetencySelf(f.U.C, C)).toMatchObject({ ok: true });
}
const set = (text: SQL) => owner.db.execute(text);
type Job = { kind: string; review_id: string; reader_user_id: string; state: string; attempts: number; calls: number };
const jobs = async () => Array.from(await owner.db.execute<Job>(sql`select * from onehr_read_ahead_job order by queued_at, id`));
const timerUrl = () => { const url = process.env.TEST_MIGRATION_DATABASE_URL; if (!url) throw Error('Timer database missing'); return url; };
const run = (options: ReadAheadOptions = {}, tenants = [f.b.tenantId]) => runReadAhead(timerUrl(), () => ({ db: owner.db, close: async () => {} }), tenants, options);
const answers = () => vi.spyOn(anthropicAdapter, 'generate').mockReset().mockResolvedValue('{"items":[0]}');
const refuses = () => vi.spyOn(anthropicAdapter, 'generate').mockReset().mockImplementation(() => { throw Error('The provider stub was touched.'); });
const cached = () => owner.db.select().from(schema.assessmentSummary).where(and(eq(schema.assessmentSummary.reviewId, C), eq(schema.assessmentSummary.kind, 'tc')));
const ready = () => getAssessmentCompetencyInsight(f.U.M1, C);
const review = async () => (await owner.db.select().from(schema.onehrReview).where(eq(schema.onehrReview.reviewId, C)))[0];
/** A save of the competency columns, made the way the application marks its transactions. */
const save = (change: SQL, before: SQL = sql`select 1`) => owner.db.transaction(async (tx) => {
  await tx.execute(sql`select set_config('app.onehr_read_ahead_comp_lm', '1', true), set_config('app.tenant_id', ${f.b.tenantId}, true)`);
  // The guards on who may write what are tested elsewhere; only the queue's own trigger is wanted here.
  await tx.execute(sql`alter table performance_onehr_review disable trigger user`);
  await tx.execute(sql`alter table performance_onehr_review enable trigger onehr_read_ahead_competency`);
  await tx.execute(before);
  await tx.execute(sql`update performance_onehr_review set ${change} where review_id = ${C}`);
  const timeout = Array.from(await tx.execute<{ lock_timeout: string }>(sql`show lock_timeout`))[0].lock_timeout;
  await tx.execute(sql`alter table performance_onehr_review enable trigger user`);
  return timeout;
});
/** A competency given after the person submitted, as a fourth entry copied from their first. */
const ADDED = sql`competencies = competencies || jsonb_build_array((competencies -> 0) || '{"id":"added-1","text":"Invented added skill","skillTitle":"Invented added skill","self":null,"selfRemark":"","addedOpen":true}'::jsonb)`;
const added = (field: string, value: string) => sql`competencies = jsonb_set(competencies, array[(jsonb_array_length(competencies) - 1)::text, ${field}::text], ${value}::jsonb)`;
const done = () => set(sql`update onehr_read_ahead_job set state = 'done', attempts = 2`);

describe('switched off', () => {
  it.each([['the server setting', '', 'approved', 'approved', 'pending'], ['the approval of preparing it ahead', '1', 'approved', 'pending', 'pending'],
    ['the approval of the reading itself', '1', 'pending', 'approved', 'pending'], ['its own approval, the performance one being approved', '1', 'approved', 'pending', 'approved'],
    ['everything', '', 'pending', 'pending', 'pending']] as const)('queues, asks, logs and stores nothing without %s', async (_name, setting, reading, comp, pm) => {
    vi.stubEnv('ONEHR_READ_AHEAD', setting); Object.assign(hooks, { review: reading, comp, pm });
    const adapter = refuses();
    await submit();
    expect(await jobs()).toEqual([]);
    await run();
    expect(adapter).not.toHaveBeenCalled();
    expect(await owner.db.select().from(schema.aiModelRun).where(eq(schema.aiModelRun.tenantId, f.b.tenantId))).toEqual([]);
    expect(await cached()).toEqual([]);
  });

  it('marks a save for one kind only as that kind is approved', async () => {
    const marks = () => withTenant(f.U.C, async (tx) => Array.from(await tx.execute<{ pm: string | null; comp: string | null }>(
      sql`select nullif(current_setting('app.onehr_read_ahead', true), '') as pm, nullif(current_setting('app.onehr_read_ahead_comp_lm', true), '') as comp`))[0]);
    expect(await marks()).toEqual({ pm: null, comp: '1' });
    Object.assign(hooks, { comp: 'pending', pm: 'approved' });
    expect(await marks()).toEqual({ pm: '1', comp: null });
  });

  it('skips a job already queued once its approval is withdrawn, and never runs it as the other kind', async () => {
    await submit();
    Object.assign(hooks, { comp: 'pending', pm: 'approved' });
    const adapter = refuses();
    expect(await run()).toMatchObject({ skipped: 1, done: 0 });
    expect(hooks.asked).toBe(0); expect(adapter).not.toHaveBeenCalled(); expect(await cached()).toEqual([]);
  });

  it('ships with its own approval record pending', async () => {
    const actual = await vi.importActual<typeof import('../lib/ai/onehr-read-ahead-approvals')>('../lib/ai/onehr-read-ahead-approvals');
    const { PROVIDER_DATA_REVIEW_RECORDS } = await import('../lib/ai/provider-data-approvals');
    expect(PROVIDER_DATA_REVIEW_RECORDS.filter((r) => r.contractId === 'onehr_read_ahead_comp_lm_v1')).toEqual([{ contractId: 'onehr_read_ahead_comp_lm_v1', status: 'pending', sourceDigest: '', reviewer: 'pending', evidence: 'pending', reviewedAt: 'pending' }]);
    expect(actual.readAheadReviewStatus('comp_lm')).toBe('pending');
  });
});

describe('the queue', () => {
  it('holds nothing while answers are only saved, and one job for the line manager from the submit', async () => {
    await answer();
    expect(await jobs()).toEqual([]);
    expect(await submitCompetencySelf(f.U.C, C)).toMatchObject({ ok: true });
    expect(await jobs()).toMatchObject([{ kind: 'comp_lm', review_id: C, reader_user_id: f.U.M1.userId, state: 'queued', attempts: 0 }]);
  });

  it('queues again when the answers sent in change, and for nothing else', async () => {
    await submit(); await done();
    const untouched = async (change: SQL) => { await save(change); expect(await jobs()).toMatchObject([{ state: 'done' }]); };
    const queued = async (change: SQL) => { await save(change); expect(await jobs()).toMatchObject([{ state: 'queued', attempts: 0 }]); await done(); };
    await untouched(sql`competencies = jsonb_set(competencies, '{0,manager}', '"yes"')`);
    await untouched(sql`competency_status = 'reviewed'`);
    await untouched(sql`competency_status = 'submitted'`);
    await untouched(ADDED);
    await untouched(added('self', '"yes"'));
    await queued(added('addedOpen', 'false'));
    await queued(sql`competencies = jsonb_set(competencies, '{0,self}', '"no"')`);
    await queued(sql`competency_self_remark = 'An invented changed remark.'`);
    // Opened again: nothing is sent in, whatever else the same save changes.
    await untouched(sql`competency_status = 'pending', competency_self_remark = 'Cleared on opening again.'`);
    await untouched(sql`competency_self_remark = 'Typed again before submitting.'`);
    await untouched(sql`competency_status = 'reviewed'`);
    await set(sql`update performance_onehr_review set competency_status = 'pending' where review_id = ${C}`);
    await queued(sql`competency_status = 'submitted'`);
  });

  it('never fails the save', async () => {
    await set(sql`alter table onehr_read_ahead_job add constraint read_ahead_broken check (false) not valid`);
    try {
      await submit();
      expect((await review()).competencyStatus).toBe('submitted'); expect(await jobs()).toEqual([]);
    } finally { await set(sql`alter table onehr_read_ahead_job drop constraint read_ahead_broken`); }
  });

  it('saves all the same while the job row is held, and leaves the save its own lock wait', async () => {
    await set(sql`insert into onehr_read_ahead_job(tenant_id,kind,review_id,context_id,reader_user_id,state) values(${f.b.tenantId},'comp_lm',${C},${C},${f.U.M1.userId},'done')`);
    let release!: () => void, locked!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; }), held = new Promise<void>((resolve) => { locked = resolve; });
    const holder = owner.client.begin(async (tx) => { await tx`select 1 from onehr_read_ahead_job for update`; locked(); await gate; });
    await held;
    try {
      const saved = submit().then(() => 'saved' as const);
      expect(await Promise.race([saved, new Promise<'waiting'>((resolve) => setTimeout(() => resolve('waiting'), 8000))])).toBe('saved');
      expect(await save(sql`competency_self_remark = 'Changed while held.'`, sql`set local lock_timeout = '7s'`)).toBe('7s');
    } finally { release(); await holder; }
    expect(await jobs()).toMatchObject([{ state: 'done' }]);
  }, 30000);
});

describe('the timer', () => {
  beforeEach(async () => { await submit(); });

  it('stores the reading for the line manager only, changes no answer, and the page finds it ready', async () => {
    const before = await review(), adapter = answers();
    expect(await run()).toMatchObject({ state: 'ran', done: 1 });
    expect(await jobs()).toMatchObject([{ state: 'done', attempts: 1, calls: 1 }]);
    expect(await cached()).toMatchObject([{ actorUserId: f.U.M1.userId, contextId: C, source: 'ai' }]);
    expect(await ready()).toMatchObject({ pending: false, source: 'ai' });
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(await review()).toEqual(before);
    for (const ctx of [f.U.C, f.a]) expect(await withTenant(ctx, (tx) => tx.select().from(schema.assessmentSummary))).toEqual([]);
  });

  it('goes by the competency AI switch, not the performance one', async () => {
    await owner.db.insert(schema.tenantSetting).values({ tenantId: f.b.tenantId, key: 'performance.ai_pm_enabled', value: false, source: 'customer' })
      .onConflictDoUpdate({ target: [schema.tenantSetting.tenantId, schema.tenantSetting.key], set: { value: false } });
    answers();
    expect(await run()).toMatchObject({ done: 1, skipped: 0 });
  });

  it('goes stale when the rule text or the answers change', async () => {
    answers(); await run();
    hooks.rule = ' Invented extra rule.'; expect(await ready()).toMatchObject({ pending: true });
    hooks.rule = ''; expect(await ready()).toMatchObject({ pending: false });
    await set(sql`update performance_onehr_review set competency_self_remark = 'An invented changed remark.' where review_id = ${C}`);
    expect(await ready()).toMatchObject({ pending: true });
  });

  it('reads an assessment the manager already completed', async () => {
    await set(sql`update performance_onehr_review set competency_status = 'reviewed' where review_id = ${C}`);
    answers();
    expect(await run()).toMatchObject({ done: 1 });
  });

  const past = '2020-01-01T00:00:00.000Z';
  const stops: [string, () => Promise<unknown>][] = [
    ['the account is archived', () => set(sql`update app_user set archived_at = now() where id = ${f.U.M1.userId}`)],
    ['the AI switch is off', () => aiSwitch(false)],
    ['the cycle is closed', () => set(sql`update review_cycle set status = 'closed' where id = ${f.cycleId}`)],
    ['the competency part is off for the cycle', () => set(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{modules,tm}', 'false') where cycle_id = ${f.cycleId}`)],
    ['the manager part is past its date', () => set(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{windows,tc_approve}', ${JSON.stringify({ opensAt: '2019-01-01T00:00:00.000Z', closesAt: past })}::jsonb) where cycle_id = ${f.cycleId}`)],
    ['the assessment was reopened', () => set(sql`update performance_onehr_review set competency_status = 'pending' where review_id = ${C}`)],
    ['the competency AI switch is off', () => aiSwitch(false)],
    ['the person has left', () => set(sql`update employment set terminated_on = '2020-01-01' where id = ${f.P.C.employmentId}`)],
    ['answers on an added competency are not sent in', async () => { await save(ADDED); await save(added('self', '"yes"')); }],
    ['only a reason on an added competency is not sent in', async () => { await save(ADDED); await save(added('selfRemark', '"An invented reason."')); }],
  ];
  it.each(stops)('asks nothing once %s', async (_name, stop) => {
    await stop();
    const adapter = refuses();
    expect(await run()).toMatchObject({ skipped: 1, done: 0, retried: 0 });
    expect(hooks.asked).toBe(0); expect(adapter).not.toHaveBeenCalled(); expect(await cached()).toEqual([]);
  });

  it('asks nothing once the manager has changed: the page itself refuses the old one', async () => {
    await set(sql`update performance_review set reviewer_employment_id = ${f.P.M2.employmentId} where id = ${C}`);
    const adapter = refuses();
    expect(await run()).toMatchObject({ skipped: 1, done: 0, retried: 0 });
    expect(adapter).not.toHaveBeenCalled(); expect(await cached()).toEqual([]);
  });

  it('never reads for another tenant', async () => {
    const [other] = await owner.db.insert(schema.tenant).values({ workosOrgId: 'org_invented_other', name: 'Invented other group' }).returning({ id: schema.tenant.id });
    const adapter = refuses();
    expect(await run({}, [other.id])).toMatchObject({ done: 0, skipped: 0 });
    await set(sql`update onehr_read_ahead_job set tenant_id = ${other.id}`);
    expect(await run({}, [other.id])).toMatchObject({ skipped: 1, done: 0 });
    expect(hooks.asked).toBe(0); expect(adapter).not.toHaveBeenCalled();
  });

  it('never runs a job of another kind, or one it does not know, as this one', async () => {
    hooks.pm = 'approved';
    const adapter = refuses();
    for (const kind of ['pm_lm', 'invented_kind', 'constructor']) {
      await set(sql`update onehr_read_ahead_job set kind = ${kind}, state = 'queued', due_at = now()`);
      expect(await run()).toMatchObject({ skipped: 1, done: 0 });
    }
    expect(hooks.asked).toBe(0); expect(adapter).not.toHaveBeenCalled();
  });

  it('tries a failed reading three times, then leaves it', async () => {
    const adapter = vi.spyOn(anthropicAdapter, 'generate').mockReset().mockRejectedValue(Error('Invented provider failure.'));
    for (const minutes of [0, 5, 15, 60]) await run({ now: () => new Date(Date.now() + minutes * 60000) });
    expect(await jobs()).toMatchObject([{ state: 'failed', attempts: 3, calls: 3 }]);
    expect(adapter).toHaveBeenCalledTimes(3);
  });

  it.each([['signing the reader in', 'signIn'], ['reading the AI switch', 'lookup']] as const)('tries again when %s fails with an ordinary error', async (_name, step) => {
    const adapter = answers();
    hooks[step] = Error('Invented dropped connection');
    expect(await run()).toMatchObject({ retried: 1, skipped: 0, done: 0 });
    expect(await jobs()).toMatchObject([{ state: 'queued', attempts: 1 }]);
    for (const minutes of [10, 20]) expect(await run({ now: () => new Date(Date.now() + minutes * 60000) })).toMatchObject({ retried: 1 });
    expect(await jobs()).toMatchObject([{ state: 'failed', attempts: 3 }]);
    expect(adapter).not.toHaveBeenCalled();
  });

  it.each([['no session', new AuthRequiredError()], ['a refused built-in login', new InternalAuthError('invalidLogin')]])('skips the job at once for %s', async (_name, refusal) => {
    const adapter = refuses();
    hooks.signIn = refusal;
    expect(await run()).toMatchObject({ skipped: 1, retried: 0 });
    expect(await jobs()).toMatchObject([{ state: 'skipped', attempts: 1 }]);
    expect(adapter).not.toHaveBeenCalled();
  });

  it('counts the other kind against the one day cap', async () => {
    await set(sql`insert into onehr_read_ahead_job(tenant_id,kind,review_id,context_id,reader_user_id,state,calls,calls_on)
      values(${f.b.tenantId},'pm_lm',${C},${C},${f.U.M1.userId},'done',2,(now() at time zone 'Asia/Kuala_Lumpur')::date)`);
    const adapter = answers();
    expect(await run({ dayCap: 2 })).toMatchObject({ done: 0 });
    expect(adapter).not.toHaveBeenCalled();
    expect(await run({ dayCap: 3 })).toMatchObject({ done: 1 });
  });

  it('counts both kinds against the one run cap', async () => {
    hooks.pm = 'approved';
    await set(sql`insert into onehr_read_ahead_job(tenant_id,kind,review_id,context_id,reader_user_id,queued_at,due_at,attempts) values(${f.b.tenantId},'pm_lm',${C},${C},${f.U.M1.userId},now(),now() - interval '1 hour',3)`);
    const adapter = answers();
    // The first job is past its last try: it takes the one place and asks nothing.
    expect(await run({ runCap: 1 })).toMatchObject({ retried: 1, done: 0 });
    expect(adapter).not.toHaveBeenCalled();
    expect(await run({ runCap: 1 })).toMatchObject({ done: 1 });
  });
});
