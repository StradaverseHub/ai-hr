/**
 * The Grade H staff reminder's pick and Everyone's reminder's, on a real database: who gets each, every reason for being left
 * out, and that the count, the run and the re-check agree. Nothing is sent: the mail transport fails the test if anything touches it.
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
import { emailCalendar } from '../packs/performance/onehr/email-calendar';
import { emailDay } from '../packs/performance/onehr/email-day';
import { emailDayList } from '../packs/performance/onehr/email-day-list';
import { emailDayAction, emailDayListAction } from '../app/performance/onehr/email-calendar-actions';
import { outcome } from '../packs/performance/onehr/email-pick';
import { gradehReminderPick, gradehReminderSweep, recheckGradehReminder } from '../packs/performance/onehr/gradeh-reminder-email';
import { addDays } from '../packs/performance/onehr/email-days';
import { recheckReminderMail, reminderMailSweep } from '../packs/performance/onehr/reminder-email';
import { everyoneReminderPick, reminderCounts } from '../packs/performance/onehr/reminder-pick';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

vi.mock('../lib/onehr-mail-ipc', () => new Proxy({}, { get: (_t, name) => (name === 'then' ? undefined : () => { throw new Error('Mail was touched.'); }), has: () => true }));

const signedIn = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('../lib/session', () => ({ getSession: async () => signedIn.session }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const today = todayInKualaLumpur();
const year = Number(today.slice(0, 4));
/** Nine in the morning is the send time; ten is just after it. */
const at = (day: string) => new Date(`${day}T10:00:00+08:00`);
const NOW = at(today);

type Person = { employmentId: string; personId: string; userId: string };
let b: Base, a: SessionContext, starter: SessionContext, cycleId: string, staff: Person[], policy: ReturnType<typeof defaultPolicy>;

const hire = async (name: string, role: 'employee' | 'manager' = 'employee'): Promise<Person> => {
  const e = await hireEmployee(a, { person: { fullName: name, primaryEmail: `${randomUUID()}@onehr.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
  return { ...e, userId: await createAppUser(b.tenantId, e.personId, role) };
};
/** Writes whose own rules need to know who is writing. */
const asStarter = (change: SQL) => owner.db.transaction(async (tx) => {
  await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true), set_config('app.user_id',${starter.userId},true)`);
  await tx.execute(change);
});
const NAMES = ['Example Subject', 'Sample Colleague', 'Invented Person', 'Madeup Worker', 'Specimen Clerk', 'Demo Member'];
const asSuper = (): SessionContext => ({ ...adminCtx(b), userId: starter.userId, roles: ['super_admin'] });
const run = <T>(work: Parameters<typeof withTenant<T>>[1]) => withTenant(starter, work);
const on = (kind: string, value = true) => run((tx) => setEmailSwitch(tx, b.tenantId, starter.userId!, kind, value));
beforeEach(async () => {
  vi.stubEnv('ONEHR_GRADEH', '1');
  await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active'); a = await entitledCtx(b);
  starter = { ...await entitledCtx(b, ['super_admin']), userId: await createAppUser(b.tenantId, null, 'super_admin'), roles: ['super_admin'], grants: [{ role: 'super_admin', companyId: null }] };
  const appraiser = await hire('Pretend Appraiser');
  staff = [];
  for (const n of NAMES) staff.push(await hire(n));
  const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
  await owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.tenantId, b.tenantId));
  ({ cycleId } = await perf.createCycle(starter, { name: 'Example annual assessment', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }));
  policy = defaultPolicy(framework);
  // Opened five days ago and closing in three: today is one of the leader's days and one of the reminder's.
  const part = { opensAt: `${addDays(today, -5)}T00:00:00+08:00`, closesAt: `${addDays(today, 3)}T23:00:00+08:00` };
  policy.profiles = [{ id: randomUUID(), companyId: b.companyId, grade: '12', name: 'Engineering', competencies: [{ id: 'skill-1', principle: 'Technical', text: 'Current skill', future: false }] }];
  policy.windows = { gradeh_kpi: part, gradeh_ack: part };
  await perf.configureOnehrCycle(starter, cycleId, null, policy); await perf.openCycle(starter, { cycleId });
  await owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{modules,gradeh}', 'true') where cycle_id = ${cycleId}`);
  const hod = await hire('Pretend Head', 'manager');
  for (const p of staff) {
    await owner.db.insert(onehrGradehPerson).values({ tenantId: b.tenantId, cycleId, employmentId: p.employmentId, route: 'A', appraiserEmploymentId: appraiser.employmentId, hodEmploymentId: hod.employmentId, addedBy: starter.userId!, addedReason: 'Example' });
  }
  await on('gradeh_reminder');
});
afterEach(() => { vi.unstubAllEnvs(); });
afterAll(closeAll);

const optOut = (who: Person, kind: string) => owner.db.execute(sql`insert into onehr_email_optout(tenant_id,person_id,kind,reason,set_by)
  values (${b.tenantId},${who.personId},${kind},'Example',${starter.userId})`);

const noAddress = (who: Person, value = `not-an-address-${who.userId}`) => owner.db.execute(sql`update person set primary_email = ${value} where id = ${who.personId}`);

const pick = (when = NOW, queuedFor?: string) => run((tx) => gradehReminderPick(tx, b.tenantId, todayInKualaLumpur(when), when, queuedFor));
const reasons = async () => {
  const p = outcome((await pick())!);
  return Object.fromEntries(p.leftOut.map((l) => [staff.findIndex((s) => s.userId === l.userId), l.reason]));
};
const sent = async () => outcome((await pick())!).to.map((p) => staff.findIndex((s) => s.userId === p.userId)).sort();
const sweep = () => run((tx) => gradehReminderSweep(tx, b.tenantId, starter.userId!, NOW));
const queue = async () => [...await owner.db.execute<{ id: string; recipient_user_id: string; status: string }>(sql`select id, recipient_user_id, status
  from onehr_email_queue where tenant_id = ${b.tenantId} and kind = 'gradeh_reminder'`)];
const recheck = (id: string) => run((tx) => recheckGradehReminder(tx, b.tenantId, id, NOW));

describe('Grade H staff reminder: who gets it and who is left out', () => {
  it('sends to everyone waiting, and the sweep queues exactly the pick', async () => {
    expect(await sent()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await reasons()).toEqual({});
    await sweep();
    expect(await queue()).toHaveLength(6);
  });

  it('gives one reason for each person left out', async () => {
    await owner.db.update(schema.employment).set({ terminatedOn: addDays(today, -1) }).where(eq(schema.employment.id, staff[0]!.employmentId));
    await owner.db.execute(sql`update app_user set archived_at = now() where id = ${staff[1]!.userId}`);
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: staff[2]!.userId, role: 'hr_admin' });
    await owner.db.execute(sql`update onehr_gradeh_person set route = 'B' where employment_id = ${staff[3]!.employmentId}`);
    await optOut(staff[4]!, 'reminder');
    expect(await reasons()).toEqual({ 0: 'left', 1: 'sign_in_blocked', 2: 'admin_account', 3: 'nothing_to_do', 4: 'opted_out' });
    expect(await sent()).toEqual([5]);
    await sweep();
    expect((await queue()).map((r) => r.recipient_user_id)).toEqual([staff[5]!.userId]);
  });

  it('says when someone has no usable address', async () => {
    await noAddress(staff[0]!);
    expect(await reasons()).toEqual({ 0: 'no_email' });
    expect(await sent()).toEqual([1, 2, 3, 4, 5]);
  });

  it('says part closed, and results released', async () => {
    await owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{windows,gradeh_kpi,closesAt}', to_jsonb(${`${addDays(today, -1)}T23:00:00+08:00`}::text)) where cycle_id = ${cycleId}`);
    expect(await reasons()).toEqual(Object.fromEntries(NAMES.map((_, i) => [i, 'part_closed'])));
    await asStarter(sql`insert into onehr_gradeh_release(tenant_id,cycle_id,company_id,people,released_by) values (${b.tenantId},${cycleId},${b.companyId},6,${starter.userId})`);
    expect(await reasons()).toEqual(Object.fromEntries(NAMES.map((_, i) => [i, 'results_released'])));
  });

  it('tells apart already sent and served by Everyone\'s reminder, and counts each once', async () => {
    await sweep();
    await owner.db.execute(sql`update onehr_email_queue set kind = 'reminder' where recipient_user_id = ${staff[0]!.userId}`);
    expect(await reasons()).toEqual({ 0: 'other_email_today', 1: 'already_sent', 2: 'already_sent', 3: 'already_sent', 4: 'already_sent', 5: 'already_sent' });
    expect(await sweep()).toEqual({ queued: 0 });
  });

  it('holds the whole day when the email is off or the day is skipped', async () => {
    await on('gradeh_reminder', false);
    expect(await sent()).toEqual([]);
    expect(new Set(Object.values(await reasons()))).toEqual(new Set(['email_off']));
    expect((await pick())!.recipients).toHaveLength(6);
    await on('gradeh_reminder');
    await skipEmail(asSuper(), { email: 'gradeh', day: today, reason: 'Example' }, at(addDays(today, -1)));
    expect(new Set(Object.values(await reasons()))).toEqual(new Set(['day_skipped']));
    expect(await sweep()).toEqual({ queued: 0 });
  });

  it('drops a queued email whose reason has gone, and keeps the rest', async () => {
    await sweep();
    await owner.db.execute(sql`update onehr_gradeh_person set route = 'B' where employment_id = ${staff[0]!.employmentId}`);
    const rows = await queue();
    const idOf = (who: Person) => rows.find((r) => r.recipient_user_id === who.userId)!.id;
    expect(await recheck(idOf(staff[0]!))).toBe(false);
    expect(await recheck(idOf(staff[1]!))).toBe(true);
    expect((await queue()).filter((r) => r.status === 'cancelled')).toHaveLength(1);
  });

  it('is read by the super admin only, and holds nobody from another tenant', async () => {
    await expect(withTenant({ ...starter, userId: staff[0]!.userId, roles: ['employee'], grants: [] }, (tx) =>
      gradehReminderPick(tx, b.tenantId, today, NOW))).rejects.toThrow(/super admin only/);
    await expect(withTenant({ ...starter, userId: staff[0]!.userId, roles: ['employee'], grants: [] }, (tx) =>
      gradehReminderPick(tx, b.tenantId, today, NOW, staff[0]!.userId))).rejects.toThrow(/super admin only/);
    const other = await seedBase();
    const theirs = await withTenant({ ...starter, tenantId: other.tenantId }, (tx) => gradehReminderPick(tx, other.tenantId, today, NOW));
    expect(theirs).toBeNull();
  });
});

describe("Everyone's reminder: who gets it and who is left out", () => {
  const seen = () => `{${staff.map((p) => p.employmentId).join(',')}}`;
  const everyone = (when = NOW, queuedFor?: string) => run((tx) => everyoneReminderPick(tx, b.tenantId, cycleId, todayInKualaLumpur(when), when, queuedFor));
  const who = (userId: string) => staff.findIndex((s) => s.userId === userId);
  const why = async () => Object.fromEntries(outcome((await everyone())!).leftOut.filter((l) => who(l.userId) >= 0).map((l) => [who(l.userId), l.reason]));
  const gets = async () => outcome((await everyone())!).to.map((p) => who(p.userId)).filter((i) => i >= 0).sort();
  const all = (reason: string) => Object.fromEntries(NAMES.map((_, i) => [i, reason]));
  const run1 = () => run((tx) => reminderMailSweep(tx, b.tenantId, starter.userId!, NOW));
  const rows = async () => [...await owner.db.execute<{ id: string; recipient_user_id: string; status: string }>(sql`select id, recipient_user_id, status
    from onehr_email_queue where tenant_id = ${b.tenantId} and kind = 'reminder'`)];
  const again = (id: string) => run((tx) => recheckReminderMail(tx, b.tenantId, id, NOW));
  const windows = (value: object) => owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{windows}', ${JSON.stringify(value)}::jsonb) where cycle_id = ${cycleId}`);
  const open = { opensAt: `${addDays(today, -5)}T00:00:00+08:00`, closesAt: `${addDays(today, 3)}T23:00:00+08:00` };
  const review = (p: Person, set: SQL) => owner.db.execute(sql`update performance_onehr_review set ${set} where cycle_id = ${cycleId} and employment_id = ${p.employmentId}`);

  beforeEach(async () => {
    await owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{modules,gradeh}', 'false') where cycle_id = ${cycleId}`);
    await windows({ tc_self: open }); await on('reminder');
  });

  it('sends to everyone with something waiting, and the sweep and the counts are the pick', async () => {
    expect(await gets()).toEqual([0, 1, 2, 3, 4, 5]);
    await optOut(staff[0]!, 'reminder'); await noAddress(staff[1]!);
    const p = outcome((await everyone())!);
    const counts = await run((tx) => reminderCounts(tx, b.tenantId, cycleId, NOW, today));
    expect(counts.people.sort()).toEqual(p.to.map((r) => r.userId).sort());
    expect(counts).toMatchObject({ optedOut: 1, noEmail: 1 });
    await run1();
    expect((await rows()).map((r) => r.recipient_user_id).sort()).toEqual(counts.people);
  });

  it('gives one reason for each person left out', async () => {
    await owner.db.update(schema.employment).set({ terminatedOn: addDays(today, -1) }).where(eq(schema.employment.id, staff[0]!.employmentId));
    await owner.db.execute(sql`update app_user set archived_at = now() where id = ${staff[1]!.userId}`);
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: staff[2]!.userId, role: 'hr_admin' });
    await review(staff[3]!, sql`competency_status = 'reviewed'`);
    await optOut(staff[4]!, 'reminder');
    await noAddress(staff[5]!);
    expect(await why()).toEqual({ 0: 'left', 1: 'sign_in_blocked', 2: 'admin_account', 3: 'nothing_to_do', 4: 'opted_out', 5: 'no_email' });
    await run1();
    expect((await rows()).filter((r) => who(r.recipient_user_id) >= 0)).toHaveLength(0);
  });

  it('says part closed, results released, and the Executive Chairman', async () => {
    await asStarter(sql`insert into performance_onehr_result(review_id,tenant_id,cycle_id,employment_id,result,digest,frozen_at,potential_released_at)
      select review_id,tenant_id,cycle_id,employment_id,'{"version":1}'::jsonb,'example',now(),now() from performance_onehr_review where cycle_id = ${cycleId} and employment_id = ${staff[0]!.employmentId}`);
    vi.stubEnv('ONEHR_CHAIR', '1');
    await review(staff[1]!, sql`competency_status = 'reviewed'`);
    await asStarter(sql`insert into performance_chair_seat(tenant_id,holder_employment_id,valid_from,created_by) values (${b.tenantId},${staff[1]!.employmentId},${today},${starter.userId})`);
    expect(await why()).toEqual({ 0: 'results_released', 1: 'executive_chairman' });
    const shut = { opensAt: open.opensAt, closesAt: `${addDays(today, -1)}T23:00:00+08:00` };
    await windows({ tc_self: shut, pm_setting: open });
    expect(await why()).toEqual({ ...all('part_closed'), 0: 'results_released', 1: 'executive_chairman' });
  });

  it('tells apart already sent and served by another reminder today', async () => {
    await run1();
    await owner.db.execute(sql`update onehr_email_queue set kind = 'gradeh_reminder' where recipient_user_id = ${staff[0]!.userId}`);
    expect(await why()).toEqual({ ...all('already_sent'), 0: 'other_email_today' });
    expect((await run1()).queued).toBe(0);
  });

  it('holds the whole day when the email is off or the day is skipped, and lists nobody on a day it does not go', async () => {
    await on('reminder', false);
    expect(await why()).toEqual(all('email_off'));
    await on('reminder');
    await skipEmail(asSuper(), { email: 'reminder', day: today, reason: 'Example' }, at(addDays(today, -1)));
    expect(await why()).toEqual(all('day_skipped'));
    expect((await run1()).queued).toBe(0);
    expect(await everyone(at(addDays(today, 1)))).toMatchObject({ recipients: [], leftOut: [], held: null });
  });

  it('sends one email to someone with several roles', async () => {
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: staff[0]!.userId, role: 'manager' });
    await owner.db.insert(schema.reportingLine).values({ tenantId: b.tenantId, managerEmploymentId: staff[0]!.employmentId, subordinateEmploymentId: staff[1]!.employmentId, lineType: 'administrative', validFrom: `${year - 2}-01-01` });
    await review(staff[1]!, sql`competency_status = 'submitted'`);
    await owner.db.execute(sql`update performance_review set reviewer_employment_id = ${staff[0]!.employmentId} where cycle_id = ${cycleId} and employment_id = ${staff[1]!.employmentId}`);
    const mine = (await everyone())!.recipients.filter((r) => r.userId === staff[0]!.userId);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.tasks.length).toBeGreaterThan(1);
    await run1();
    expect((await rows()).filter((r) => r.recipient_user_id === staff[0]!.userId)).toHaveLength(1);
  });

  it('drops a queued email whose reason has gone, and keeps the rest', async () => {
    await run1();
    await review(staff[0]!, sql`competency_status = 'reviewed'`);
    await noAddress(staff[1]!);
    const queued = await rows();
    const idOf = (p: Person) => queued.find((r) => r.recipient_user_id === p.userId)!.id;
    expect(await again(idOf(staff[0]!))).toBe(false);
    expect(await again(idOf(staff[1]!))).toBe(false);
    expect(await again(idOf(staff[2]!))).toBe(true);
    expect((await rows()).filter((r) => r.status === 'cancelled').map((r) => who(r.recipient_user_id)).sort()).toEqual([0, 1]);
  });

  it('is read by the super admin only', async () => {
    const asStaff = { ...starter, userId: staff[0]!.userId, roles: ['employee'], grants: [] };
    await expect(withTenant(asStaff, (tx) => everyoneReminderPick(tx, b.tenantId, cycleId, today, NOW))).rejects.toThrow(/super admin only/);
    await expect(withTenant(asStaff, (tx) => everyoneReminderPick(tx, b.tenantId, cycleId, today, NOW, staff[0]!.userId))).rejects.toThrow(/super admin only/);
    await owner.db.execute(sql`update app_user set archived_at = now() where id = ${staff[1]!.userId}`);
    await expect(run((tx) => tx.execute(sql`select * from app.onehr_reminder_left_out_super(${cycleId}::uuid, ${seen()}::uuid[])`))).resolves.toHaveLength(1);
    await expect(withTenant(asStaff, (tx) => tx.execute(sql`select * from app.onehr_reminder_left_out_super(${cycleId}::uuid, ${seen()}::uuid[])`))).resolves.toHaveLength(0);
  });

  it('keeps to its own tenant and its own business group', async () => {
    const [holding, company] = [randomUUID(), randomUUID()];
    await owner.db.execute(sql`insert into company(id,tenant_id,legal_name) values (${holding},${b.tenantId},'Second Holding')`);
    await owner.db.execute(sql`insert into company(id,tenant_id,legal_name,parent_company_id) values (${company},${b.tenantId},'Other Sdn Bhd',${holding})`);
    const [dept] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: company, name: 'Finance' }).returning();
    const e = await hireEmployee(a, { person: { fullName: 'Another Group', primaryEmail: `${randomUUID()}@onehr.test` }, companyId: company, departmentId: dept!.id, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
    const outsider = await createAppUser(b.tenantId, e.personId, 'employee');
    await owner.db.execute(sql`update app_user set archived_at = now() where id = ${outsider}`);
    const p = (await everyone())!;
    expect([...p.recipients, ...p.leftOut].map((r) => r.userId)).not.toContain(outsider);
    await owner.db.execute(sql`update app_user set archived_at = now() where id = ${staff[1]!.userId}`);
    expect((await everyone())!.leftOut).toContainEqual({ userId: staff[1]!.userId, reason: 'sign_in_blocked' });
    const other = await seedBase();
    const there = { ...starter, tenantId: other.tenantId, userId: await createAppUser(other.tenantId, null, 'super_admin') };
    await expect(withTenant(there, (tx) => everyoneReminderPick(tx, other.tenantId, cycleId, today, NOW))).rejects.toThrow(/access is required/);
    await expect(withTenant(there, (tx) => tx.execute(sql`select * from app.onehr_reminder_left_out_super(${cycleId}::uuid, ${seen()}::uuid[])`))).resolves.toHaveLength(0);
  });
});

describe('the people on one email of a day', () => {
  const early = new Date(`${today}T08:00:00+08:00`);
  const list = (day = today, email: 'gradeh' | 'reminder' = 'gradeh', when = early) => emailDayList(starter, cycleId, day, email, when);
  const now = async () => {
    const read = await list();
    if (read.kind !== 'now') throw new Error(read.kind);
    return read;
  };

  it('lists as many as the day counts, for every email of the day', async () => {
    await optOut(staff[0]!, 'reminder'); await noAddress(staff[1]!);
    await on('reminder');
    const emails = (await emailDay(starter, cycleId, today, early)).filter((x) => x.people !== null);
    expect(emails.map((x) => x.email)).toEqual(expect.arrayContaining(['gradeh']));
    for (const x of emails) {
      const read = await emailDayList(starter, cycleId, today, x.email, early);
      if (read.kind !== 'now') throw new Error(read.kind);
      expect({ email: x.email, gets: read.gets.length, left: read.left.length + read.unnamed }).toEqual({ email: x.email, gets: x.people, left: x.left });
    }
  });

  it("lists Everyone's reminder as the day counts it, with the things waiting", async () => {
    await owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{modules,gradeh}', 'false') where cycle_id = ${cycleId}`);
    const open = { opensAt: `${addDays(today, -5)}T00:00:00+08:00`, closesAt: `${addDays(today, 3)}T23:00:00+08:00` };
    await owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{windows}', ${JSON.stringify({ tc_self: open })}::jsonb) where cycle_id = ${cycleId}`);
    await on('reminder'); await optOut(staff[0]!, 'reminder');
    const { days } = await emailCalendar(starter, cycleId, early);
    const day = Object.keys(days).sort().find((d) => d >= today && days[d]!.some((e) => e.email === 'reminder'))!;
    const counted = (await emailDay(starter, cycleId, day, early)).find((e) => e.email === 'reminder')!;
    const read = await emailDayList(starter, cycleId, day, 'reminder', early);
    if (read.kind !== 'now') throw new Error(read.kind);
    expect([read.gets.length, read.left.length]).toEqual([counted.people, counted.left]);
    expect(read.gets.find((p) => p.name === NAMES[1])?.about).toEqual({ tasks: 1 });
  });

  it('names each person with Employee ID, unit, what it is about and the reason, and no address or rating', async () => {
    await optOut(staff[0]!, 'reminder'); await noAddress(staff[1]!);
    const read = await now();
    expect(read.gets.map((p) => p.name)).toEqual(NAMES.slice(2).sort());
    expect(read.gets[0]).toMatchObject({ eid: expect.any(String), unit: expect.stringMatching(/./), about: { step: 'kpi' } });
    expect(read.left.map((p) => [p.name, p.reason]).sort()).toEqual([[NAMES[0], 'opted_out'], [NAMES[1], 'no_email']].sort());
    expect(JSON.stringify(read)).not.toMatch(/@|"(band|rating|score|remark|email)"/);
  });

  it('says nothing for a past day with nothing queued, and who was queued once it has gone', async () => {
    expect(await list(addDays(today, -1))).toEqual({ kind: 'none' });
    await sweep();
    const read = await list(today, 'gradeh', NOW);
    if (read.kind !== 'sent') throw new Error(read.kind);
    expect(read.rows.map((p) => [p.name, p.status])).toEqual([...NAMES].sort().map((n) => [n, 'waiting']));
  });

  it.each([
    ['a BG admin', 'hr_admin', true], ['an HR admin', 'hr_admin', false], ['an employee', 'employee', false],
  ] as const)('refuses %s the page, the counts and the lists', async (_who, role, scoped) => {
    await sweep();
    const other: SessionContext = {
      ...starter, userId: staff[0]!.userId, roles: [role], grants: [{ role, companyId: scoped ? b.companyId : null }],
    };
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: other.userId!, role, companyId: scoped ? b.companyId : null });
    await expect(emailCalendar(other, cycleId, NOW)).rejects.toThrow(/super admin only/);
    await expect(emailDay(other, cycleId, today, NOW)).rejects.toThrow(/super admin only/);
    await expect(emailDayList(other, cycleId, today, 'gradeh', NOW)).rejects.toThrow(/super admin only/);
    await expect(emailDayList(other, cycleId, addDays(today, 1), 'gradeh', NOW)).rejects.toThrow(/super admin only/);
    signedIn.session = other;
    expect(await emailDayAction(cycleId, today)).toEqual({ error: expect.stringMatching(/super admin only/) });
    expect(await emailDayListAction(cycleId, today, 'gradeh')).toEqual({ error: expect.stringMatching(/super admin only/) });
  });
});
