/** OneHR's calibration reading worked out ahead: which saves queue it. Every save goes through the app's own writers. Invented people, units and figures. */
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import { sql, type SQL } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
const hooks = vi.hoisted(() => ({ ahead: {} as Record<string, string> }));
vi.mock('../lib/ai/provider-data-reviews', async (actual) => { const real = await actual<typeof import('../lib/ai/provider-data-reviews')>(); return { ...real, providerDataReviewStatus: (id: string) => id === 'performance_narrative_selection_v1' ? 'approved' : real.providerDataReviewStatus(id) }; });
vi.mock('../lib/ai/onehr-read-ahead-approvals', async (actual) => ({ ...await actual<typeof import('../lib/ai/onehr-read-ahead-approvals')>(), readAheadReviewStatus: (kind: string) => hooks.ahead[kind] ?? 'pending' }));
import { type Db, type SessionContext } from '../db/client';
import { createCompany } from '../core/admin';
import { setAppUserArchived } from '../core/auth';
import { addPerformanceAttachment } from '../core/performance';
import { terminateEmployment, transferEmployee } from '../core/org';
import { todayInKualaLumpur } from '../lib/hr-date';
import { anthropicAdapter } from '../lib/ai/providers/anthropic';
import * as perf from '../packs/performance/service';
import { endBuGroup, saveBuGroup } from '../packs/performance/onehr/bu-group-service';
import { savePartDates } from '../packs/performance/onehr/cycle-window-service';
import { runReadAhead, type ReadAheadOptions, type Seat } from '../packs/performance/onehr/read-ahead';
import { closeAll, createAppUser, entitledCtx, owner, setModule } from './harness';
import { stubOperatorAiAccount } from './helpers/operator-ai-account';
import { bringBack, buildFixture, cycleRevision, exclude, kpiLine, reviewOf, revisionOf, year, type Fixture } from './performance-unit-exclusion-fixture';

// S is read about; M0 is S's line manager, M1 the HOD, M2 the unit's BU CEO, R the business group's. A takes a seat over.
let f: Fixture, boss: SessionContext, S: string, holding: string, policy: string, lines: { id: string }[];
const SEATS = { hod: 'M1', bu: 'M2', bg: 'R' } as const, ALL = Object.keys(SEATS) as Seat[];
const PART = { hod: 'pm_hod', bu: 'pm_buceo', bg: 'tb_bgceo' } as const;
const id = { hod: randomUUID(), bu: randomUUID(), bg: randomUUID(), seatBu: randomUUID(), seatBg: randomUUID() };
const emp = (name: string) => f.P[name].employmentId, user = (name: string) => f.U[name].userId as string;
const START = `${year - 1}-01-01`, today = todayInKualaLumpur(), dayFromToday = (days: number) => todayInKualaLumpur(new Date(Date.now() + days * 864e5));
/** Sets a case up, leaving no mark. */
const raw = (...changes: SQL[]) => owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); for (const change of changes) await tx.execute(change); });
const lock = (seat: Seat) => sql`update performance_onehr_calibration set performance_locked_at = now() where id = ${id[seat]}`;
const placedLock = (seat: Seat) => sql`update performance_onehr_calibration_entry set performance_locked_at = now() where session_id = ${id[seat]}`;
const confirmed = (...seats: Seat[]) => seats.flatMap((seat) => [lock(seat), placedLock(seat)]);
const inPolicy = (path: string, value: unknown) => sql`update performance_onehr_cycle set policy = jsonb_set(policy, ${`{${path}}`}::text[], ${JSON.stringify(value)}::jsonb) where cycle_id = ${f.cycleId}`;
const dates = (seat: Seat, from: number, to: number) => inPolicy(`windows,${PART[seat]}`, { opensAt: new Date(Date.now() + from * 864e5).toISOString(), closesAt: new Date(Date.now() + to * 864e5).toISOString() });
const kpis = (locked = true) => JSON.stringify(lines.map((l, i) => ({ ...l, locked: locked || i > 0, approvedActual: 100, moderationRemark: '',
  approvalChain: [{ employmentId: emp('M0'), actual: locked || i > 0 ? 100 : null, remark: '', at: locked || i > 0 ? new Date().toISOString() : null }] })));
const one = async <T,>(query: SQL) => Object.values(Array.from(await owner.db.execute<Record<string, T>>(query))[0])[0] as T;
const revision = (seat: Seat) => one<number>(sql`select revision from performance_onehr_calibration where id = ${id[seat]}`);

beforeAll(async () => {
  vi.stubEnv('AI_CONFIG_SECRET', 'fictional-read-ahead-secret-01234567890123456789');
  f = await buildFixture();
  boss = { ...await entitledCtx(f.b, ['super_admin']), userId: await createAppUser(f.b.tenantId, null, 'super_admin'), grants: [{ role: 'super_admin', companyId: null }] };
  S = await reviewOf(f.cycleId, f.P.S);
  lines = ['Invented line', 'Another line', 'Third line', 'Fourth line'].map((title) => kpiLine({ title, moderator: emp('M0'), actual: 100, weightBp: 2500, setting: 'approved' }));
  holding = (await createCompany(f.a, { legalName: 'Invented Holding Sdn Bhd' })).id;
  const t = f.b.tenantId;
  const session = (seat: Seat, kind: string, company: string | null, hod: string | null) => sql`insert into performance_onehr_calibration (id, tenant_id, cycle_id, name, tier, anchor_kind, company_id, anchor_employment_id, reviewer_user_ids)
    values (${id[seat]}, ${t}, ${f.cycleId}, ${`Invented ${seat}`}, ${seat}, ${kind}, ${company}, ${hod}, '{}')`;
  await raw(sql`update company set parent_company_id = ${holding} where id in (${f.b.companyId}, ${f.companyB})`, sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{windows}', '{}') where cycle_id = ${f.cycleId}`,
    session('hod', 'hod', null, emp('M1')), session('bu', 'bu_ceo', f.b.companyId, null), session('bg', 'bg_ceo', holding, null));
  await owner.db.execute(sql`create schema ahead_kept`);
  for (const table of KEPT) {
    await owner.db.execute(sql.raw(`create table ahead_kept.${table} as select * from public.${table}`));
    const columns = await one<string>(sql`select string_agg(quote_ident(attname), ', ' order by attnum) from pg_attribute where attrelid = ${table}::regclass and attnum > 0 and not attisdropped and attgenerated = ''`);
    putBack.push(sql.raw(`delete from public.${table}`), sql.raw(`insert into public.${table} (${columns}) select ${columns} from ahead_kept.${table}`));
  }
  policy = JSON.stringify(await one(sql`select policy from performance_onehr_cycle where cycle_id = ${f.cycleId}`));
}, 120_000);
/** What a save may change about the people, kept as it was before the first one. */
const KEPT = ['employment', 'assignment', 'reporting_line', 'app_user', 'performance_review', 'performance_assessment_participation', 'performance_onehr_review'];
const putBack: SQL[] = [];
beforeEach(async () => {
  hooks.ahead = { pm_calib: 'approved' };
  vi.stubEnv('ONEHR_READ_AHEAD', '1');
  stubOperatorAiAccount({ provider: 'anthropic', model: 'fictional-model', apiKey: 'fictional-key' });
  vi.spyOn(anthropicAdapter, 'generate').mockReset().mockResolvedValue('{"items":[0]}');
  await setModule(f.b.tenantId, 'performance', 'active');
  const t = f.b.tenantId, by = f.a.userId;
  await raw(...putBack, ...['performance_assessment_draft', 'performance_attachment', 'onehr_read_ahead_mark', 'onehr_read_ahead_opening', 'onehr_read_ahead_job', 'performance_assessment_insight', 'ai_model_run', 'performance_assessment_release', 'performance_assessment_unit_exclusion', 'performance_onehr_unit_join',
    'performance_onehr_bu_group_member', 'performance_onehr_calibration_entry', 'performance_hod_assignment', 'performance_leader_seat'].map((table) => sql.raw(`delete from ${table}`)),
    sql`delete from performance_onehr_calibration where id not in (${id.hod}, ${id.bu}, ${id.bg})`, sql`delete from performance_onehr_bu_group`,
    sql`update performance_onehr_calibration set performance_locked_at = null, potential_locked_at = null, locked_at = null`,
    ...ALL.map((seat) => sql`insert into performance_onehr_calibration_entry (tenant_id, session_id, review_id, employment_id, performance) values (${t}, ${id[seat]}, ${S}, ${emp('S')}, 'ME')`),
    sql`insert into performance_hod_assignment (tenant_id, subject_employment_id, hod_employment_id, valid_from, source, created_by) values (${t}, ${emp('S')}, ${emp('M1')}, ${START}, 'admin', ${by})`,
    sql`insert into performance_leader_seat (id, tenant_id, seat_type, company_id, holder_employment_id, valid_from, source, created_by) values
      (${id.seatBu}, ${t}, 'bu_ceo', ${f.b.companyId}, ${emp('M2')}, ${START}, 'admin', ${by}), (${id.seatBg}, ${t}, 'bg_ceo', ${holding}, ${emp('R')}, ${START}, 'admin', ${by})`,
    sql`update performance_onehr_review set results_submitted_at = now(), self_remark = 'Invented self remark', kpis = ${kpis()}::jsonb, manager_performance = 'ME', manager_score = '100' where review_id = ${S}`,
    sql`update performance_onehr_cycle set policy = ${policy}::jsonb, min_job_grade = null where cycle_id = ${f.cycleId}`, sql`update review_cycle set status = 'open' where id = ${f.cycleId}`,
    ...['pm', 'calib'].map((k) => sql`insert into tenant_setting (tenant_id, key, value, source) values (${t}, ${`performance.ai_${k}_enabled`}, 'true', 'customer') on conflict (tenant_id, key) do update set value = 'true'`));
});
afterAll(async () => { await closeAll(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const url = () => { const value = process.env.TEST_MIGRATION_DATABASE_URL; if (!value) throw Error('Timer database missing'); return value; };
type Timer = { db: Db; close: () => Promise<void> };
const mainTimer = (): Timer => ({ db: owner.db as unknown as Db, close: async () => {} });
/** With no room for a job, a pass only queues. */
const look = (open: () => Timer = mainTimer, options: ReadAheadOptions = {}) => runReadAhead(url(), open, [f.b.tenantId], { runCap: 0, ...options });
const marks = async () => Array.from(await owner.db.execute<{ m: string }>(sql`select distinct scope || coalesce(' on ' || on_day, '') m from onehr_read_ahead_mark order by 1`)).map((r) => r.m);
const queued = async () => Array.from(await owner.db.execute<{ s: string }>(sql`select j.seat || ' ' || p.full_name s from onehr_read_ahead_job j join app_user u on u.id = j.reader_user_id join person p on p.id = u.person_id where j.state = 'queued' order by j.seat_rank`)).map((r) => r.s.replace('Person ', ''));
/** The parts seen open already, and nothing waiting: what comes next is the save's own doing. */
const settled = async (...setup: SQL[]) => { await raw(...setup); await look(); await raw(sql`delete from onehr_read_ahead_mark`, sql`delete from onehr_read_ahead_job`); };
const hodChange = async (hod: string | null, validFrom?: string) => {
  const input = { subjectEmploymentIds: [emp('S')], hodEmploymentId: hod, ...(validFrom ? { validFrom } : {}) };
  return perf.applyHodChange(boss, { ...input, fingerprint: (await perf.previewHodChange(boss, input)).fingerprint, acknowledged: true, overrideReason: 'Invented reason' });
};
const group = (employmentIds: string[], calibrator: string, groupId: string | null = null) => saveBuGroup(boss, { groupId, companyId: f.b.companyId, name: 'Invented group', calibratorId: calibrator, employmentIds });
const participate = async (mode: 'add' | 'remove' | 'clear') => perf.setAssessmentParticipation(boss, f.cycleId, await cycleRevision(f.cycleId), emp('S'), await one<number>(sql`select revision from performance_assessment_participation where employment_id = ${emp('S')}`), mode);
const release = (on: boolean) => perf.releaseOnehrResult(boss, S, 'performance', on);

/** The save, what was true before it, and who is queued after the next pass. */
type Case = { setup?: () => SQL[] | Promise<SQL[]>; save: () => Promise<unknown>; marks: string[]; then: string[] };
const EVENTS: Record<string, Case> = {
  'the line manager locks the last KPI': { setup: () => [sql`update performance_onehr_review set kpis = ${kpis(false)}::jsonb, manager_performance = null where review_id = ${S}`],
    save: async () => perf.moderateOnehrKpi(f.U.M0, S, await revisionOf(S), lines[0].id, 100, ''), marks: ['review'], then: ['hod M1'] },
  'the HOD decides the person': { save: async () => perf.saveOnehrCalibration(f.U.M1, id.hod, await revision('hod'), { reviewId: S, axis: 'performance', performance: 'AE', potential: null, performanceNote: 'Invented reason', potentialNote: '' }), marks: ['review'], then: [] },
  'the HOD submits the department': { setup: () => [placedLock('hod')], save: async () => perf.lockOnehrCalibration(f.U.M1, id.hod, await revision('hod'), 'Invented reason', 'performance'), marks: ['session'], then: ['bu M2'] },
  'the BU CEO submits': { setup: () => confirmed('hod'), save: async () => perf.lockOnehrCalibration(f.U.M2, id.bu, await revision('bu'), 'Invented reason', 'performance'), marks: ['review', 'session'], then: ['bg R'] },
  'a submitted department is reopened': { setup: () => confirmed('hod'), save: async () => perf.unlockOnehrCalibration(boss, id.hod, await revision('hod'), 'Invented reason', 'performance'), marks: ['review', 'session'], then: ['hod M1'] },
  'the results are reopened': { save: async () => perf.reopenOnehrKpiResults(boss, S, await revisionOf(S), 'Invented reason'), marks: [], then: [] },
  'the department gets another HOD': { save: () => hodChange(emp('A')), marks: ['employment', 'review'], then: [] },
  'the person no longer has an HOD': { save: () => hodChange(null), marks: ['employment', 'review'], then: ['bu M2'] },
  'the BU CEO\'s seat changes hands': { setup: () => confirmed('hod'), save: () => perf.appointLeaderSeat(boss, { seatType: 'bu_ceo', companyId: f.b.companyId, holderEmploymentId: emp('A') }), marks: ['employment'], then: ['bu A'] },
  'the HOD is given a BU CEO\'s seat elsewhere': { save: () => perf.appointLeaderSeat(boss, { seatType: 'bu_ceo', companyId: f.companyB, holderEmploymentId: emp('M1') }), marks: ['employment'], then: ['bu M2'] },
  'the HOD gives a BU CEO\'s seat up': { setup: () => [sql`insert into performance_leader_seat (id, tenant_id, seat_type, company_id, holder_employment_id, valid_from, source, created_by) values (${f.companyB}, ${f.b.tenantId}, 'bu_ceo', ${f.companyB}, ${emp('M1')}, ${START}, 'admin', ${f.a.userId})`],
    save: () => perf.endLeaderSeat(boss, f.companyB), marks: ['employment'], then: ['hod M1'] },
  'the person is taken out of the cycle and put back': { save: async () => { await participate('remove'); await look(); expect(await queued()).toEqual([]); await participate('add'); }, marks: ['employment'], then: ['hod M1'] },
  'a released result is taken back': { setup: () => confirmed('hod'), save: async () => { await release(true); await look(); expect(await queued()).toEqual([]); await release(false); }, marks: ['review'], then: ['bu M2'] },
  'the person joins a unit group': { setup: () => [...confirmed('hod'), sql`update performance_onehr_calibration_entry set performance = null where session_id <> ${id.hod}`], save: () => group([emp('S')], emp('A')), marks: ['employment', 'group', 'review'], then: ['bu A'] },
  'the HOD is made the calibrator of a unit group': { save: () => group([emp('A')], emp('M1')), marks: ['employment', 'group'], then: ['bu M2'] },
  'the unit group is ended': { setup: async () => {
    await raw(...confirmed('hod'), sql`update performance_onehr_calibration_entry set performance = null where session_id <> ${id.hod}`);
    await group([emp('S')], emp('A'));
    return [];
  }, save: async () => endBuGroup(boss, await one(sql`select id from performance_onehr_bu_group`)), marks: ['employment', 'group', 'review'], then: ['bu M2'] },
  'the person moves to another department': { save: () => transferEmployee(boss, { employmentId: emp('S'), effectiveDate: today, departmentId: f.dept.X }), marks: ['employment'], then: ['hod M1'] },
  'the line manager confirms the rating with a remark': { setup: () => [sql`update performance_onehr_review set manager_performance = null, manager_score = null where review_id = ${S}`, sql`delete from performance_assessment_reviewer_remark`],
    save: async () => perf.confirmOnehrPerformance(f.U.M0, S, await revisionOf(S), 'ME', 'Invented remark'), marks: ['review'], then: ['hod M1'] },
  'a supporting file is added': { setup: () => [sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{modules,evidence}', 'true') where cycle_id = ${f.cycleId}`],
    save: () => addPerformanceAttachment(f.U.S, { reviewId: S, stageKind: null, fileName: 'invented.txt', mimeType: 'text/plain', content: Buffer.from('Invented words') }), marks: ['review'], then: ['hod M1'] },
  'the BU CEO can sign in again': { setup: () => [...confirmed('hod'), sql`update app_user set archived_at = now() where id = ${user('M2')}`],
    save: () => setAppUserArchived(boss, { appUserId: user('M2'), archived: false }), marks: ['account'], then: ['bu M2'] },
  'the department is brought back into the cycle': { setup: async () => { await exclude(boss, f.cycleId, f.b.companyId, f.dept.Y); return []; },
    save: async () => bringBack(boss, f.cycleId, await one(sql`select id from performance_assessment_unit_exclusion where ended_at is null`)), marks: [], then: ['hod M1'] },
  'the person leaves': { save: () => terminateEmployment(boss, { employmentId: emp('S'), terminationDate: today }), marks: ['employment'], then: [] },
  'the BU CEO leaves': { setup: () => confirmed('hod'), save: () => terminateEmployment(boss, { employmentId: emp('M2'), terminationDate: today }), marks: ['employment'], then: [] },
};

/** The seat rule's functions and every one of the app's they call, with the database's own text. */
async function reachedFunctions() {
  type Fn = { name: string; body: string };
  const functions = new Map(Array.from(await owner.db.execute<Fn>(sql`select p.proname name, string_agg(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), ' ') body from pg_proc p where p.pronamespace = 'app'::regnamespace group by p.proname`)).map((x) => [x.name, x.body]));
  const reached = new Set<string>();
  const visit = (name: string) => { if (reached.has(name) || !functions.has(name)) return; reached.add(name); for (const [, next] of functions.get(name)!.matchAll(/\bapp\.(\w+)\s*\(/g)) visit(next); };
  visit('onehr_read_ahead_seats_due'); visit('onehr_read_ahead_seat_turn');
  return { functions, reached };
}
// Under the second owner every table, and every function the seat rule reaches, belongs to a role that row security still binds. The app's
// other functions keep the owner they have, so a save is the app's own in both rounds.
// A run that already gives the whole storage to such a role (AIHR_TEST_OWNER_ROLE) uses that one.
const HANDED = process.env.AIHR_TEST_OWNER_ROLE || null;
const RESTRICTED = HANDED ?? `calibration_events_owner_${process.pid}`;
describe.each([['the superuser who owns the test storage', null], ['an owner with no special rights', RESTRICTED]] as const)('the storage owned by %s', (_name, as) => {
  let timer: Timer = mainTimer(), link: ReturnType<typeof postgres> | undefined;
  const open = () => timer;
  beforeAll(async () => {
    if (!as) { timer = mainTimer(); return; }
    if (!HANDED) {
      await owner.db.execute(sql.raw(`create role ${as} nologin nosuperuser nobypassrls`));
      const objects = await owner.db.execute<{ command: string }>(sql`
        select format('ALTER %s %I.%I OWNER TO %I', case c.relkind when 'v' then 'VIEW' when 'S' then 'SEQUENCE' else 'TABLE' end, n.nspname, c.relname, ${as}::text) command
          from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('app','public') and c.relkind in ('r','p','v','S')
          and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('a','i','e'))
        union all select format('ALTER FUNCTION %s OWNER TO %I', p.oid::regprocedure, ${as}::text) from pg_proc p
          where p.pronamespace = 'app'::regnamespace and (p.proname like 'onehr_read_ahead_%' or p.proname in (select jsonb_array_elements_text(${JSON.stringify([...(await reachedFunctions()).reached])}::jsonb)))
        union all select format('GRANT USAGE, CREATE ON SCHEMA %I TO %I', nspname, ${as}::text) from pg_namespace where nspname in ('app','public')
        union all select format('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO %I', ${as}::text)`);
      await owner.db.transaction(async (tx) => { for (const o of objects) await tx.execute(sql.raw(o.command)); });
    }
    link = postgres(url(), { max: 2, onnotice: () => {}, connection: { role: as } as never });
    const db = drizzle(link) as unknown as Db;
    timer = { db, close: async () => {} };
  }, 120_000);
  afterAll(async () => {
    if (!as) return;
    await link?.end();
    if (HANDED) return;
    await owner.db.execute(sql.raw(`reassign owned by ${as} to current_user`));
    await owner.db.execute(sql.raw(`drop owned by ${as}`));
    await owner.db.execute(sql.raw(`drop role ${as}`));
  }, 120_000);

  it('works with the rights its name says', async () => {
    expect(Array.from(await timer.db.execute(sql`select (rolsuper or rolbypassrls) special from pg_roles where rolname = current_user`))).toEqual([{ special: !as }]);
  });
  it.each(Object.entries(EVENTS))('queues whose turn it is next: %s', async (_event, c) => {
    await settled(...await c.setup?.() ?? []);
    await c.save();
    expect.soft(await marks()).toEqual(c.marks);
    await look(open);
    expect.soft(await queued()).toEqual(c.then);
    expect(await marks()).toEqual([]);
  });
  it.each(Object.entries(EVENTS))('leaves no mark and no job with the kind off: %s', async (_event, c) => {
    await settled(...await c.setup?.() ?? []);
    hooks.ahead = { pm_lm: 'approved', comp_lm: 'approved' };
    await c.save();
    await look(open);
    expect([await marks(), await one(sql`select count(*)::int from onehr_read_ahead_job where seat is not null`), await one(sql`select count(*)::int from ai_model_run`), vi.mocked(anthropicAdapter.generate).mock.calls.length]).toEqual([[], 0, 0, 0]);
  });

  it('queues a seat only while its part is open, and when it opens', async () => {
    await settled(...confirmed('hod'), dates('bu', 2, 9));
    await hodChange(null);
    await look(open);
    expect([await marks(), await queued()]).toEqual([[], []]);
    await savePartDates(boss, { cycleId: f.cycleId, revision: await cycleRevision(f.cycleId), cell: 'pm_buceo', opensOn: dayFromToday(-1), closesOn: dayFromToday(5) }, 'Invented reason');
    await look(open);
    expect(await queued()).toEqual(['bu M2']);
  });
  it('queues again at the next opening what came up after the part closed', async () => {
    await settled(...confirmed('hod'), dates('bu', -2, 2));
    await raw(sql`update performance_onehr_review set self_remark = self_remark where review_id = ${S}`);
    await perf.unlockOnehrCalibration(boss, id.hod, await revision('hod'), 'Invented reason', 'performance');
    await raw(...confirmed('hod'));
    await look(open);
    expect(await queued()).toEqual(['bu M2']);
    await raw(dates('bu', -3, -1));
    await runReadAhead(url(), open, [f.b.tenantId]);
    expect([await queued(), vi.mocked(anthropicAdapter.generate).mock.calls.length]).toEqual([[], 0]);
    await raw(dates('bu', -3, 3));
    await look(open);
    expect(await queued()).toEqual(['bu M2']);
  });
  it('keeps a change dated ahead until its day', async () => {
    const tomorrow = dayFromToday(1);
    await settled(...confirmed('hod'));
    await perf.appointLeaderSeat(boss, { seatType: 'bu_ceo', companyId: f.b.companyId, holderEmploymentId: emp('A'), validFrom: tomorrow });
    await raw(sql`delete from onehr_read_ahead_mark where on_day is null`);
    await look(open);
    expect([await marks(), await queued()]).toEqual([[`employment on ${tomorrow}`], []]);
    await raw(sql`update performance_leader_seat set valid_to = ${today} where valid_to = ${tomorrow}`, sql`update performance_leader_seat set valid_from = ${today} where valid_from = ${tomorrow}`, sql`update onehr_read_ahead_mark set on_day = ${today}`);
    await look(open);
    expect([await marks(), await queued()]).toEqual([[], ['bu A']]);
  });
  it.each([
    ['a BU CEO appointed from tomorrow', () => perf.appointLeaderSeat(boss, { seatType: 'bu_ceo', companyId: f.b.companyId, holderEmploymentId: emp('A'), validFrom: dayFromToday(1) }), 'performance_leader_seat', ['bu M2'], ['bu A']],
    ['an HOD who stops from tomorrow, with no department review made', () => hodChange(null, dayFromToday(1)), 'performance_hod_assignment', [], ['bu M2']],
  ] as const)('takes up on its day what was saved with the kind off: %s', async (_name, save, table, before, after) => {
    const tomorrow = dayFromToday(1);
    await settled(...table === 'performance_leader_seat' ? confirmed('hod') : [sql`delete from performance_onehr_calibration_entry where session_id = ${id.hod}`]);
    await raw(sql`delete from onehr_read_ahead_opening`);
    hooks.ahead = {};
    await save();
    await look(open);
    expect([await marks(), await queued()]).toEqual([[], []]);
    hooks.ahead = { pm_calib: 'approved' };
    await look(open);
    expect([await marks(), await queued()]).toEqual([[`employment on ${tomorrow}`], before]);
    // A part that opens again keeps one mark for the day.
    const ahead = () => one<number>(sql`select count(*)::int from onehr_read_ahead_mark`), noted = await ahead();
    await raw(sql`delete from onehr_read_ahead_opening`);
    await look(open);
    expect(await ahead()).toBe(noted);
    // The day comes.
    await raw(sql`delete from onehr_read_ahead_job`, sql.raw(`update ${table} set valid_to = '${today}' where valid_to = '${tomorrow}'`),
      ...table === 'performance_leader_seat' ? [sql`update performance_leader_seat set valid_from = ${today} where valid_from = ${tomorrow}`] : [],
      sql`update onehr_read_ahead_mark set on_day = ${today}`);
    await look(open);
    expect([await marks(), await queued()]).toEqual([[], after]);
  });
  it('keeps one job for a seat and person, with its place, however many saves', async () => {
    await settled(...confirmed('hod'));
    const due = () => one<string>(sql`select string_agg(due_at::text, ',') from onehr_read_ahead_job`);
    await perf.unlockOnehrCalibration(boss, id.hod, await revision('hod'), 'Invented reason', 'performance');
    await raw(...confirmed('hod'));
    await look(open);
    const first = await due();
    for (const note of ['Another reason', 'A third reason']) {
      await perf.unlockOnehrCalibration(boss, id.hod, await revision('hod'), note, 'performance');
      await raw(...confirmed('hod'));
      await look(open);
    }
    expect([await queued(), await due()]).toEqual([['bu M2'], first]);
  });
});

describe('the save itself', () => {
  const save = () => perf.unlockOnehrCalibration(boss, id.hod, 0, 'Invented reason', 'performance');
  const ready = async () => { await settled(...confirmed('hod'), sql`update performance_onehr_calibration set revision = 0 where id = ${id.hod}`); };
  const saved = () => one<boolean>(sql`select performance_locked_at is null from performance_onehr_calibration where id = ${id.hod}`);
  it('goes through when a mark cannot be written', async () => {
    await ready();
    await owner.db.execute(sql`alter table onehr_read_ahead_mark rename to onehr_read_ahead_mark_away`);
    try { await save(); } finally { await owner.db.execute(sql`alter table onehr_read_ahead_mark_away rename to onehr_read_ahead_mark`); }
    expect([await saved(), await marks()]).toEqual([true, []]);
  });
  it('goes through while the marks are held by someone else', async () => {
    await ready();
    const other = postgres(url(), { max: 1, onnotice: () => {} });
    let free = () => {}, held = () => {};
    const isHeld = new Promise<void>((done) => { held = done; }), wait = new Promise<void>((done) => { free = done; });
    const holding = other.begin(async (tx) => { await tx`lock table onehr_read_ahead_mark in access exclusive mode`; held(); await wait; });
    await isHeld;
    try {
      const state = await Promise.race([save().then(() => 'saved'), new Promise((done) => setTimeout(() => done('waiting'), 5000))]);
      expect(state).toBe('saved');
    } finally { free(); await holding; await other.end(); }
    expect([await saved(), await marks()]).toEqual([true, []]);
  });
});

/** One mark of each scope, whose turn it brings up, and the function that turns it into people or jobs. */
const SCOPES: Record<string, { setup: () => SQL[] | Promise<SQL[]>; about: () => string | Promise<string>; then: string[] }> = {
  review: { setup: () => confirmed('hod'), about: () => S, then: ['bu M2'] },
  session: { setup: () => confirmed('hod'), about: () => id.hod, then: ['bu M2'] },
  employment: { setup: () => confirmed('hod'), about: () => emp('M2'), then: ['bu M2'] },
  account: { setup: () => confirmed('hod'), about: () => user('M2'), then: ['bu M2'] },
  group: { setup: async () => {
    await raw(...confirmed('hod'), sql`update performance_onehr_calibration_entry set performance = null where session_id <> ${id.hod}`);
    await group([emp('S')], emp('A'));
    return [];
  }, about: () => one(sql`select id from performance_onehr_bu_group`), then: ['bu A'] },
  hod: { setup: () => [], about: () => f.cycleId, then: ['hod M1'] },
  bu: { setup: () => confirmed('hod'), about: () => f.cycleId, then: ['bu M2'] },
  bg: { setup: () => confirmed('hod', 'bu'), about: () => f.cycleId, then: ['bg R'] },
};
describe('a mark that meets a fault', () => {
  it.each(Object.entries(SCOPES))('is worked out again at the next pass: %s', async (scope, c) => {
    const part = ALL.find((seat) => seat === scope);
    // A part's own mark is laid by its opening: only that part is open here.
    await settled(...await c.setup(), ...part ? ALL.filter((seat) => seat !== part).map((seat) => dates(seat, -9, -8)) : []);
    if (part) await raw(sql`delete from onehr_read_ahead_opening`);
    else await raw(sql`insert into onehr_read_ahead_mark (tenant_id, scope, scope_id) values (${f.b.tenantId}, ${scope}, ${await c.about()})`);
    const name = scope === 'review' ? 'onehr_read_ahead_queue_seats' : 'onehr_read_ahead_marked_reviews';
    const args = scope === 'review' ? 'uuid[],timestamptz[],text[]' : 'text,uuid';
    await owner.db.execute(sql.raw(`alter function app.${name}(${args}) rename to ${name}_away`));
    try {
      await look();
      expect([await marks(), await queued()]).toEqual([[], []]);
    } finally { await owner.db.execute(sql.raw(`alter function app.${name}_away(${args}) rename to ${name}`)); }
    await look();
    expect([await marks(), await queued()]).toEqual([[], c.then]);
  });
});

/** What the seat rule reads and no save marks, with the reason. Anything else it reads must be noticed. */
const KEY = 'says which row it is; no save changes it', GROUP_CHIEF = 'a Group Chief is no seat here',
  WRITTEN = 'written once, with the row; no save changes it';
const UNMARKED: Record<string, string> = {
  'assignment.employment_id': KEY, 'performance_assessment_participation.cycle_id': KEY, 'performance_assessment_participation.employment_id': KEY, 'performance_assessment_release.review_id': KEY,
  'performance_onehr_calibration.cycle_id': KEY, 'performance_onehr_calibration_entry.employment_id': KEY, 'performance_onehr_calibration_entry.review_id': KEY,
  'performance_onehr_review.cycle_id': KEY, 'performance_onehr_review.employment_id': KEY, 'performance_onehr_review.review_id': KEY, 'performance_review.cycle_id': KEY, 'performance_review.employment_id': KEY,
  'performance_onehr_review.company_id': 'the rule takes the unit from the employment, which is marked',
  'performance_review.status': 'the rule reads the cycle\'s own status, which is among its settings', 'performance_hod_assignment.ended_at': 'the rule goes by the dates, which are marked',
  'performance_leader_seat.calibration_group_id': GROUP_CHIEF, 'performance_onehr_calibration.calibration_group_id': GROUP_CHIEF,
  'performance_assessment_unit_exclusion_pin.cycle_id': 'kept for closed cycles, which have no seat to read for', 'performance_assessment_unit_exclusion_pin.employment_id': 'kept for closed cycles, which have no seat to read for',
  'performance_onehr_result.cycle_id': KEY, 'performance_onehr_result.employment_id': KEY, 'performance_onehr_result.review_id': KEY,
  'performance_leader_seat.created_at': WRITTEN, 'performance_onehr_bu_group.created_at': WRITTEN, 'employment.created_at': WRITTEN, 'performance_calibration_group.created_at': WRITTEN,
  'performance_calibration_group.retired_at': 'retiring a group ends its chief\'s seat in the same save, and the seat is marked',
  'performance_onehr_result.performance_released_at': 'a person with a result has nothing left to read for',
};
describe('what the seat rule reads', () => {
  it('is noticed when it changes, or has a reason not to be', async () => {
    const { functions, reached } = await reachedFunctions();
    expect(reached.size).toBeGreaterThan(5);
    const columns = Array.from(await owner.db.execute<{ t: string; c: string; noticed: boolean }>(sql`select k.relname t, a.attname c, exists (select 1 from pg_trigger g where g.tgrelid = k.oid and g.tgname like 'onehr_read_ahead_seat_%' and g.tgenabled <> 'D'
      and g.tgtype & 16 = 16 and (cardinality(g.tgattr::int2[]) = 0 or a.attnum = any(g.tgattr::int2[]))) noticed
      from pg_class k join pg_attribute a on a.attrelid = k.oid and a.attnum > 0 and not a.attisdropped where k.relnamespace = 'public'::regnamespace and k.relkind = 'r'`));
    const reads = (body: string, table: string) => new RegExp(`\\b(from|join)\\s+(public\\.)?${table}\\b`, 'i').test(body), word = (body: string, name: string) => new RegExp(`\\b${name}\\b`).test(body);
    const settings = functions.get('onehr_read_ahead_cycles')!;
    const missed = columns.filter(({ t, c, noticed }) => !noticed && [...reached].some((name) => reads(functions.get(name)!, t) && word(functions.get(name)!, c))
      && !(reads(settings, t) && word(settings, c))).map(({ t, c }) => `${t}.${c}`).filter((name) => !/\.(id|tenant_id)$/.test(name));
    expect(missed.sort()).toEqual(Object.keys(UNMARKED).sort());
  });
});
