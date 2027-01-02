/**
 * Grade H leaders' lines in Everyone's reminder, on a real database: who gets one, each reason for none, and that the count,
 * the run and the re-check agree. Nothing is sent: the mail transport fails the test if anything touches it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { onehrGradehPerson } from '../db/onehr-gradeh-schema';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { setEmailSwitch } from '../packs/performance/onehr/email-service';
import { skipEmail } from '../packs/performance/onehr/email-skip';
import { recheckReminderMail, reminderMailSweep } from '../packs/performance/onehr/reminder-email';
import { reminderCounts } from '../packs/performance/onehr/reminder-pick';
import { GH_PROG_KIND, GH_READY_KIND } from '../packs/performance/onehr/midyear-outbox-model';
import { addDays, reminderGoes } from '../packs/performance/onehr/email-days';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

vi.mock('../lib/onehr-mail-ipc', () => new Proxy({}, { get: (_t, name) => (name === 'then' ? undefined : () => { throw new Error('Mail was touched.'); }), has: () => true }));

const today = todayInKualaLumpur();
const year = Number(today.slice(0, 4));
/** Nine in the morning is the send time; ten is just after it. */
const at = (day: string) => new Date(`${day}T10:00:00+08:00`);
const NOW = at(today);

type Person = { employmentId: string; personId: string; userId: string };
let b: Base, a: SessionContext, starter: SessionContext, cycleId: string, hod: Person, head: Person;

const hire = async (name: string, role: 'employee' | 'manager' = 'employee'): Promise<Person> => {
  const e = await hireEmployee(a, { person: { fullName: name, primaryEmail: `${randomUUID()}@onehr.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
  return { ...e, userId: await createAppUser(b.tenantId, e.personId, role) };
};
/** Writes whose own rules need to know who is writing. */
const asStarter = (change: SQL) => owner.db.transaction(async (tx) => {
  await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true), set_config('app.user_id',${starter.userId},true)`);
  await tx.execute(change);
});
const asSuper = (): SessionContext => ({ ...adminCtx(b), userId: starter.userId, roles: ['super_admin'] });
const run = <T>(work: Parameters<typeof withTenant<T>>[1]) => withTenant(starter, work);
const on = (kind: string, value = true) => run((tx) => setEmailSwitch(tx, b.tenantId, starter.userId!, kind, value));

beforeEach(async () => {
  vi.stubEnv('ONEHR_GRADEH', '1');
  await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active'); a = await entitledCtx(b);
  starter = { ...await entitledCtx(b, ['super_admin']), userId: await createAppUser(b.tenantId, null, 'super_admin'), roles: ['super_admin'], grants: [{ role: 'super_admin', companyId: null }] };
  const appraiser = await hire('Pretend Appraiser');
  const staff = [await hire('Example Subject'), await hire('Sample Colleague'), await hire('Invented Person')];
  const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
  await owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.tenantId, b.tenantId));
  ({ cycleId } = await perf.createCycle(starter, { name: 'Example annual assessment', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }));
  const policy = defaultPolicy(framework);
  // Opened five days ago and closing in three: today is one of the leader's days and one of the reminder's.
  const part = { opensAt: `${addDays(today, -5)}T00:00:00+08:00`, closesAt: `${addDays(today, 3)}T23:00:00+08:00` };
  policy.profiles = [{ id: randomUUID(), companyId: b.companyId, grade: '12', name: 'Engineering', competencies: [{ id: 'skill-1', principle: 'Technical', text: 'Current skill', future: false }] }];
  policy.windows = { gradeh_hod_pot: part, gradeh_hod_perf: part, gradeh_buceo: part };
  await perf.configureOnehrCycle(starter, cycleId, null, policy); await perf.openCycle(starter, { cycleId });
  // Hired after the start, so neither leader has a review of their own: a Grade H line is all their email can hold.
  hod = await hire('Pretend Head', 'manager'); head = await hire('Pretend Chief', 'manager');
  await owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{modules,gradeh}', 'true') where cycle_id = ${cycleId}`);
  for (const p of staff) {
    await owner.db.insert(onehrGradehPerson).values({ tenantId: b.tenantId, cycleId, employmentId: p.employmentId, route: 'B', appraiserEmploymentId: appraiser.employmentId, hodEmploymentId: hod.employmentId, addedBy: starter.userId!, addedReason: 'Example' });
  }
  await asStarter(sql`insert into performance_leader_seat(tenant_id,seat_type,company_id,holder_employment_id,valid_from,source,created_by)
    values (${b.tenantId},'bu_ceo',${b.companyId},${head.employmentId},${today},'admin',${starter.userId})`);
  await on('reminder'); await on('gradeh_reminder');
});
afterEach(() => { vi.unstubAllEnvs(); });
afterAll(closeAll);

const counts = async (when = NOW) => run((tx) => reminderCounts(tx, b.tenantId, cycleId, when, todayInKualaLumpur(when)));
type Row = { id: string; recipient_user_id: string; subject: string; body_html: string; status: string };
const queue = async () => [...await owner.db.execute<Row>(sql`select id, recipient_user_id, subject, body_html, status from onehr_email_queue
  where tenant_id = ${b.tenantId} and kind = 'reminder' order by recipient_user_id`)];
const sweep = (when = NOW) => run((tx) => reminderMailSweep(tx, b.tenantId, starter.userId!, when));
const STAFF_NAMES = ['Example Subject', 'Sample Colleague', 'Invented Person'];
/** Everyone else has work of their own in the same email: these two are the leaders. */
const leaders = (ids: string[]) => [['hod', hod.userId], ['head', head.userId]].filter(([, id]) => ids.includes(id)).map(([n]) => n);
/** Which leader's email carries a Grade H line. */
const withLine = async () => leaders((await queue()).filter((r) => r.body_html.includes('/gradeh')).map((r) => r.recipient_user_id));
/** Queues, and checks the count shown on the calendar was the number that went. */
const send = async (when = NOW) => {
  const { people } = await counts(when);
  await sweep(when);
  expect((await queue()).filter((r) => r.status === 'queued')).toHaveLength(people.length);
  return withLine();
};
const optOut = (who: Person, kind: string) => owner.db.execute(sql`insert into onehr_email_optout(tenant_id,person_id,kind,reason,set_by)
  values (${b.tenantId},${who.personId},${kind},'Example',${starter.userId})`);

describe("Grade H leaders in Everyone's reminder", () => {
  it('gives each leader one email with their own count and no staff name, and does not go twice', async () => {
    expect(await send()).toEqual(['hod', 'head']);
    const rows = await queue();
    const mine = (who: Person) => rows.filter((r) => r.recipient_user_id === who.userId);
    expect(mine(hod)).toHaveLength(1);
    expect(mine(head)).toHaveLength(1);
    // Three Grade H people under the one head, all in the one unit.
    const [h, c] = [mine(hod)[0]!.body_html, mine(head)[0]!.body_html];
    expect(h).toContain('Review your Grade H people: potential, then performance');
    expect(h).toContain('3 people');
    expect(h).not.toContain('Sign off Grade H');
    expect(c).toContain('Sign off Grade H for Acme Sdn Bhd');
    expect(c).toContain('3 people');
    expect(c).toContain('/performance/unit/gradeh?unit=');
    for (const body of [h, c]) for (const name of STAFF_NAMES) expect(body).not.toContain(name);
    expect((await sweep()).queued).toBe(0);
    expect((await counts()).people).toEqual([]);
  });

  const reasons: [string, () => Promise<unknown>, string[]][] = [
    ["opted out of Everyone's reminder", () => optOut(hod, 'reminder'), ['head']],
    ['opted out of Leader progress only: the work still shows', () => optOut(hod, 'leader_progress'), ['hod', 'head']],
    ['sign-in blocked', () => owner.db.execute(sql`update app_user set archived_at = now() where id = ${hod.userId}`), ['head']],
    ['left', () => owner.db.update(schema.employment).set({ terminatedOn: addDays(today, -1) }).where(eq(schema.employment.id, head.employmentId)), ['hod']],
    ['an admin account', () => owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: head.userId, companyId: null, role: 'hr_admin' }), ['hod']],
    ['the HOD right off', () => asStarter(sql`insert into onehr_leader_ability(tenant_id,ability,allowed) values (${b.tenantId},'hod.gradeh',false)`), ['head']],
    ['the BU CEO right off', () => asStarter(sql`insert into onehr_leader_ability(tenant_id,ability,allowed) values (${b.tenantId},'bu.gradeh',false)`), ['hod']],
    ['both stages signed off', () => asStarter(sql`insert into onehr_gradeh_hod_signoff(tenant_id,cycle_id,signed_by,stage,people)
      values (${b.tenantId},${cycleId},${hod.userId},'pot',3), (${b.tenantId},${cycleId},${hod.userId},'perf',3)`), ['head']],
    ['the unit signed off', () => asStarter(sql`insert into onehr_gradeh_bu_signoff(tenant_id,cycle_id,company_id,people,signed_by)
      values (${b.tenantId},${cycleId},${b.companyId},3,${head.userId})`), ['hod']],
    ['the unit released', () => asStarter(sql`insert into onehr_gradeh_release(tenant_id,cycle_id,company_id,people,released_by)
      values (${b.tenantId},${cycleId},${b.companyId},3,${starter.userId})`), ['hod']],
    ['the Grade H email switched off', () => on('gradeh_reminder', false), []],
    ['the Grade H day skipped', () => skipEmail(asSuper(), { email: 'gradeh', day: today, reason: 'Example' }, new Date(`${today}T00:00:00+08:00`)), []],
    ['the HOD progress email going today takes its line', () => on(GH_PROG_KIND.hod), ['head']],
    ['the BU CEO progress email going today takes its line', () => on(GH_PROG_KIND.buceo), ['hod']],
    ['a skipped progress email takes nothing', async () => {
      await on(GH_PROG_KIND.hod);
      await skipEmail(asSuper(), { email: 'gh_lp_hod', day: today, reason: 'Example' }, new Date(`${today}T00:00:00+08:00`));
    }, ['hod', 'head']],
    ['opted out of the progress email, so it takes nothing', async () => { await on(GH_PROG_KIND.hod); await optOut(hod, 'leader_progress'); }, ['hod', 'head']],
    ['a "ready for you" note that day takes its line', async () => {
      await owner.db.execute(sql`insert into onehr_email_queue(tenant_id,recipient_user_id,kind,subject,body_html,status,batch)
        values (${b.tenantId},${hod.userId},${GH_READY_KIND.hod},'Example','<p>Example</p>','sent',gen_random_uuid())`);
    }, ['head']],
    ['Grade H not running here', async () => { vi.stubEnv('ONEHR_GRADEH', ''); }, []],
  ];
  it.each(reasons)('%s', async (_name, arrange, left) => {
    await arrange();
    expect(await send()).toEqual(left);
  });

  it("counts the leaders' Grade H parts among the reminder's days, not the staff's own", () => {
    const part = { opensAt: `${addDays(today, -5)}T00:00:00+08:00`, closesAt: `${addDays(today, 3)}T23:00:00+08:00` };
    const cycle = { ...defaultPolicy(framework), modules: { ...defaultPolicy(framework).modules, gradeh: true } };
    const timing = { daysBefore: [3], everyDays: 0, everyFrom: '', everyTo: '', sendTime: '09:00' };
    for (const [cell, goes] of [['gradeh_hod_pot', true], ['gradeh_buceo', true], ['gradeh_kpi', false], ['gradeh_lm', false], ['gradeh_ack', false]] as const) {
      expect(reminderGoes({ ...cycle, windows: { [cell]: part } }, today, timing), cell).toBe(goes);
    }
  });

  it('keeps a line to the days its part gives', async () => {
    // One day before the close is a reminder day for everyone, but not one of the leader's.
    await sweep(at(addDays(today, 2)));
    expect((await queue()).length).toBeGreaterThan(0);
    expect(await withLine()).toEqual([]);
  });

  it('drops a queued email whose reason has gone, and keeps one that stands', async () => {
    await sweep();
    const rows = (await queue()).filter((r) => r.body_html.includes('/gradeh'));
    await asStarter(sql`insert into onehr_gradeh_bu_signoff(tenant_id,cycle_id,company_id,people,signed_by)
      values (${b.tenantId},${cycleId},${b.companyId},3,${head.userId})`);
    const keeps = async (who: Person) => run((tx) => recheckReminderMail(tx, b.tenantId, rows.find((r) => r.recipient_user_id === who.userId)!.id, NOW));
    expect(await keeps(head)).toBe(false);
    expect(await keeps(hod)).toBe(true);
    expect(await withLine()).toContain('hod');
  });

  it('is not in another tenant', async () => {
    const other = await seedBase(); await setModule(other.tenantId, 'performance', 'active'); await entitledCtx(other);
    const there: SessionContext = { ...adminCtx(other), userId: await createAppUser(other.tenantId, null, 'super_admin'), roles: ['super_admin'] };
    await withTenant(there, async (tx) => {
      await setEmailSwitch(tx, other.tenantId, there.userId!, 'reminder', true);
      // Another tenant's cycle is not its to read.
      await expect(reminderCounts(tx, other.tenantId, cycleId, NOW, today)).rejects.toThrow('access is required');
      expect((await reminderMailSweep(tx, other.tenantId, there.userId!, NOW)).queued).toBe(0);
    });
  });
});
