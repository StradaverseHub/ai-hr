/**
 * The OneHR emails on a real database, with the rules for the table owner: a line manager's late-pass reminder and a group
 * admin's progress email, and what a released result does to both the pass and its email. Run it with AIHR_TEST_OWNER_ROLE
 * to have the functions owned by a role row security binds. Nothing is sent: the mail transport fails the test if touched.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { bgAdminMailSweep } from '../packs/performance/onehr/bg-admin-progress-email';
import { addDays, emailsOn } from '../packs/performance/onehr/email-days';
import { setEmailSwitch } from '../packs/performance/onehr/email-service';
import { datedSchedule } from '../packs/performance/onehr/email-timing';
import { latePassMailSweep, recheckLatePassMail } from '../packs/performance/onehr/late-pass-reminder-email';
import { giveLatePass } from '../packs/performance/onehr/late-pass-service';
import { loadOpenings } from '../packs/performance/onehr/late-pass-store';
import { LP_PARTS } from '../packs/performance/onehr/leader-progress-counts';
import { lpCycles } from '../packs/performance/onehr/leader-progress-email';
import { closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

vi.mock('../lib/onehr-mail-ipc', () => new Proxy({}, { get: (_t, name) => (name === 'then' ? undefined : () => { throw new Error('Mail was touched.'); }), has: () => true }));

const today = todayInKualaLumpur();
const year = Number(today.slice(0, 4));
/** The late passes go at 08:30. */
const NOW = new Date(`${addDays(today, 1)}T08:30:00+08:00`);
type Person = { employmentId: string; personId: string; userId: string };
let b: Base, a: SessionContext, starter: SessionContext, cycleId: string, reviewId: string, manager: Person, member: Person, admin: Person, outsider: Person;

const hire = async (name: string): Promise<Person> => {
  const e = await hireEmployee(a, { person: { fullName: name, primaryEmail: `${randomUUID()}@onehr.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
  return { ...e, userId: await createAppUser(b.tenantId, e.personId, 'manager') };
};
const run = <T>(work: Parameters<typeof withTenant<T>>[1]) => withTenant(starter, work);
/** Rows the steps of an assessment would leave behind. */
const plant = (change: SQL) => owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); await tx.execute(change); });
const as = (who: Person): SessionContext => ({ ...a, userId: who.userId, roles: ['manager'], grants: [{ role: 'manager', companyId: null }] });
const released = async (ctx: SessionContext) => (await withTenant(ctx, (tx) => tx.execute<{ out: boolean | null }>(
  sql`select app.onehr_subject_released(${cycleId}::uuid, ${member.employmentId}::uuid) as out`)))[0]!.out;
const open = async (ctx: SessionContext) => (await withTenant(ctx, (tx) => loadOpenings(tx, ctx, cycleId, [manager.employmentId])))
  .get(manager.employmentId, 'pm_approve', member.employmentId).latePassUntil !== undefined;
const sweep = () => run((tx) => latePassMailSweep(tx, b.tenantId, starter.userId!, NOW));
/** The group admins' email on the next day it goes. */
const adminSweep = () => run(async (tx) => {
  const schedule = await datedSchedule(tx, b.tenantId);
  const [cycle] = await lpCycles(tx);
  for (let i = 0; i < 14; i++) {
    const day = addDays(today, i);
    const goes = emailsOn(cycle!.policy, schedule, day, null).find((e) => e.email === 'bga');
    if (goes) return bgAdminMailSweep(tx, b.tenantId, starter.userId!, new Date(`${day}T${goes.time}:00+08:00`));
  }
  throw new Error('The email goes on no day.');
});
const queue = async () => [...await owner.db.execute<{ id: string; kind: string; who: string; address: string | null }>(sql`
  select id, kind, recipient_user_id as who, to_address as address from onehr_email_queue where tenant_id = ${b.tenantId}::uuid order by kind, to_address`)];
const release = () => plant(sql`insert into performance_onehr_result (tenant_id, review_id, cycle_id, employment_id, result, digest, performance_released_at)
  values (${b.tenantId}::uuid, ${reviewId}::uuid, ${cycleId}::uuid, ${member.employmentId}::uuid, '{}', ${'a'.repeat(64)}, now())`);

describe('the emails with the rules for the table owner', () => {
  beforeEach(async () => {
    await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active'); a = await entitledCtx(b);
    starter = { ...await entitledCtx(b, ['super_admin']), userId: await createAppUser(b.tenantId, null, 'super_admin'), roles: ['super_admin'], grants: [{ role: 'super_admin', companyId: null }] };
    manager = await hire('Example Manager'); member = await hire('Example Member'); admin = await hire('Example Admin'); outsider = await hire('Example Outsider');
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
    await owner.db.update(schema.employment).set({ gradeId: grade!.id }).where(eq(schema.employment.tenantId, b.tenantId));
    ({ cycleId } = await perf.createCycle(starter, { name: 'Example annual assessment', companyId: null, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }));
    const policy = defaultPolicy(framework);
    const part = { opensAt: `${addDays(today, -20)}T00:00:00+08:00`, closesAt: `${addDays(today, 20)}T23:00:00+08:00` };
    policy.windows = Object.fromEntries(LP_PARTS.map((cell) => [cell, part]));
    await perf.configureOnehrCycle(starter, cycleId, null, policy); await perf.openCycle(starter, { cycleId });
    const [row] = await owner.db.execute<{ id: string }>(sql`select review_id as id from performance_onehr_review where cycle_id = ${cycleId}::uuid and employment_id = ${member.employmentId}::uuid`);
    reviewId = row!.id;
    // The manager's pass for one member, given yesterday and still open when every email below goes.
    await plant(sql`insert into performance_onehr_late_pass (tenant_id, cycle_id, part, holder_employment_id, subject_employment_id, until_at, reason, given_by, given_at)
      values (${b.tenantId}::uuid, ${cycleId}::uuid, 'pm_approve', ${manager.employmentId}::uuid, ${member.employmentId}::uuid, now() + interval '16 days', 'Example', ${starter.userId}::uuid, now() - interval '1 day')`);
    const roleId = randomUUID();
    await owner.db.execute(sql`insert into onehr_admin_role (tenant_id, id, name, scope_kind) values (${b.tenantId}::uuid, ${roleId}::uuid, 'Example role', 'group')`);
    await owner.db.execute(sql`insert into onehr_admin_role_holder (tenant_id, app_user_id, role_id) values (${b.tenantId}::uuid, ${admin.userId}::uuid, ${roleId}::uuid)`);
    await owner.db.execute(sql`insert into onehr_admin_role_scope (tenant_id, app_user_id, company_id) values (${b.tenantId}::uuid, ${admin.userId}::uuid, ${b.companyId}::uuid)`);
    for (const email of ['admin@onehr.test', 'admin.second@onehr.test']) await owner.db.execute(sql`insert into onehr_admin_notify_email (tenant_id, app_user_id, email)
      values (${b.tenantId}::uuid, ${admin.userId}::uuid, ${email})`);
    for (const kind of ['late_pass_reminder', 'lp_bgadmin']) await run((tx) => setEmailSwitch(tx, b.tenantId, starter.userId!, kind, true));
  });
  afterAll(closeAll);

  it('queues one reminder for the line manager and one progress email for each address of the group admin, once a day', async () => {
    expect([await sweep(), await adminSweep()]).toEqual([{ queued: 1 }, { queued: 2 }]);
    const rows = (await queue()).map(({ kind, who, address }) => [kind, who, kind === 'lp_bgadmin' ? address : null]);
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(expect.arrayContaining([
      ['late_pass_reminder', manager.userId, null], ['lp_bgadmin', admin.userId, 'admin.second@onehr.test'], ['lp_bgadmin', admin.userId, 'admin@onehr.test']]));
    expect([await sweep(), await adminSweep()]).toEqual([{ queued: 0 }, { queued: 0 }]);
    // The day's key itself holds the same address back, in any letter case.
    await expect(plant(sql`insert into onehr_email_queue select (jsonb_populate_record(q, jsonb_build_object('id', gen_random_uuid(), 'to_address', upper(q.to_address)))).*
      from onehr_email_queue q where q.tenant_id = ${b.tenantId}::uuid and q.kind = 'lp_bgadmin' limit 1`)).rejects.toMatchObject({ cause: { constraint_name: 'onehr_email_queue_bg_admin_once' } });
  });

  it('a released result ends the pass for its holder and drops the email already queued', async () => {
    await sweep();
    const [mail] = await queue();
    const due = () => run((tx) => recheckLatePassMail(tx, b.tenantId, mail!.id, NOW));
    expect([await released(as(manager)), await open(as(manager)), await released(starter), await due()]).toEqual([false, true, false, true]);
    await release();
    expect([await released(as(manager)), await open(as(manager)), await released(starter), await due()]).toEqual([true, false, true, false]);
    // Somebody with no part in it is told neither.
    expect(await released(as(outsider))).toBeNull();
  });

  it('no answer about a release opens nothing and reminds nobody', async () => {
    const [{ was }] = await owner.client<{ was: string }[]>`select pg_get_functiondef('app.onehr_subject_released(uuid,uuid)'::regprocedure) as was`;
    await owner.client.unsafe(`CREATE OR REPLACE FUNCTION app.onehr_subject_released(wanted_cycle uuid, wanted_subject uuid) RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS 'SELECT NULL::boolean'`);
    try {
      expect(await open(as(manager))).toBe(false);
      expect(await sweep()).toEqual({ queued: 0 });
      expect(await giveLatePass(starter, { cycleId, personId: member.employmentId, parts: ['pm_results'], until: new Date(Date.now() + 86_400_000), reason: 'Example' }))
        .toEqual({ ok: false, refusal: 'Their results are released, so nothing in this cycle can be opened for them.' });
    } finally { await owner.client.unsafe(was); }
    expect([await open(as(manager)), await sweep()]).toEqual([true, { queued: 1 }]);
  });
});
