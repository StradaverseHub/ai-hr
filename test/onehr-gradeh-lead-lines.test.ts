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
import { everyoneReminderPick, reminderCounts } from '../packs/performance/onehr/reminder-pick';
import { gradehTeam } from '../packs/performance/onehr/gradeh-appraisal-service';
import { GH_PROG_KIND, GH_READY_KIND } from '../packs/performance/onehr/midyear-outbox-model';
import { addDays } from '../packs/performance/onehr/email-days';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

vi.mock('../lib/onehr-mail-ipc', () => new Proxy({}, { get: (_t, name) => (name === 'then' ? undefined : () => { throw new Error('Mail was touched.'); }), has: () => true }));

const today = todayInKualaLumpur();
const year = Number(today.slice(0, 4));
/** Nine in the morning is the send time; ten is just after it. */
const at = (day: string) => new Date(`${day}T10:00:00+08:00`);
const NOW = at(today);

type Person = { employmentId: string; personId: string; userId: string };
let b: Base, a: SessionContext, starter: SessionContext, cycleId: string, hod: Person, head: Person, appraiser: Person, staff: Person[];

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
  appraiser = await hire('Pretend Appraiser');
  staff = [await hire('Example Subject'), await hire('Sample Colleague'), await hire('Invented Person')];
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
/** A part of everybody's with the same last day, reminded on the saved days too. */
const otherPart = () => owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{windows,pm_results}', ${JSON.stringify(
  { opensAt: `${addDays(today, -5)}T00:00:00+08:00`, closesAt: `${addDays(today, 3)}T23:00:00+08:00` })}::jsonb) where cycle_id = ${cycleId}`);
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

  it("counts the leaders' Grade H parts among the reminder's days, not the staff's own, while Grade H runs", async () => {
    const part = { opensAt: `${addDays(today, -5)}T00:00:00+08:00`, closesAt: `${addDays(today, 3)}T23:00:00+08:00` };
    const windows = (value: object) => owner.db.execute(sql`update performance_onehr_cycle
      set policy = jsonb_set(policy, '{windows}', ${JSON.stringify(value)}::jsonb) where cycle_id = ${cycleId}`);
    const goes = async (day: string) => (await run((tx) => everyoneReminderPick(tx, b.tenantId, cycleId, day, at(day))))!.recipients.length > 0;
    for (const [cell, yes] of [['gradeh_hod_pot', true], ['gradeh_buceo', true], ['gradeh_kpi', false], ['gradeh_lm', true], ['gradeh_ack', false]] as const) {
      await windows({ [cell]: part });
      expect([await goes(today), await goes(addDays(today, 2))], cell).toEqual([yes, false]);
    }
    await windows({ gradeh_lm: part });
    expect(await goes(today)).toBe(true);
    await on('gradeh_reminder', false);
    expect(await goes(today)).toBe(false);
  });

  it('goes the day a part opens at the latest, by the cycle\'s own setting', async () => {
    const settings = (key: string) => asStarter(sql`insert into onehr_gradeh_setting(tenant_id,key,value,updated_by)
      values (${b.tenantId},${key},${`${today} 00:30:00`},${starter.userId})`);
    await owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{windows}', ${JSON.stringify({
      gradeh_hod_pot: { opensAt: `${addDays(today, -5)}T00:00:00+08:00`, closesAt: `${addDays(today, 9)}T23:00:00+08:00` } })}::jsonb) where cycle_id = ${cycleId}`);
    const goes = async () => (await run((tx) => everyoneReminderPick(tx, b.tenantId, cycleId, today, NOW)))!.recipients.length > 0;
    expect(await goes()).toBe(false);
    await settings(`hod_fallback_at@${cycleId}`);
    expect(await goes()).toBe(true);
  });

  it('keeps a line to the days its part gives', async () => {
    // One day before the close is a day of another part's, but not one of the leader's.
    await otherPart();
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

describe("The line manager's Grade H line in Everyone's reminder", () => {
  const LM = '/performance/team/gradeh';
  const dates = (part: { opensAt: string | null; closesAt: string }) => owner.db.execute(sql`update performance_onehr_cycle
    set policy = jsonb_set(policy, '{windows,gradeh_lm}', ${JSON.stringify(part)}::jsonb) where cycle_id = ${cycleId}`);
  const open = { opensAt: `${addDays(today, -5)}T00:00:00+08:00`, closesAt: `${addDays(today, 3)}T23:00:00+08:00` };
  beforeEach(async () => { await dates(open); });

  const lineFor = async (who: Person) => (await queue()).find((r) => r.recipient_user_id === who.userId && r.body_html.includes(LM))?.body_html ?? null;
  /** The count in the appraiser's line, or null with no line. */
  const count = async (who: Person = appraiser, when = NOW) => {
    await sweep(when);
    const body = await lineFor(who);
    return body === null ? null : Number(/(\d+) (?:person|people)/.exec(body)![1]);
  };
  const reason = async (who: Person = appraiser, when = NOW) => {
    const pick = await run((tx) => everyoneReminderPick(tx, b.tenantId, cycleId, todayInKualaLumpur(when), when));
    return pick!.leftOut.filter((p) => p.userId === who.userId).map((p) => p.reason);
  };
  const record = (who: Person, column: 'staff_submitted_at' | 'lm_submitted_at') => asStarter(sql`insert into
    onehr_gradeh_record(tenant_id,cycle_id,employment_id,${sql.raw(column)},updated_by)
    values (${b.tenantId},${cycleId},${who.employmentId},now(),${starter.userId})`);
  const person = (who: Person, set: SQL) => owner.db.execute(sql`update onehr_gradeh_person set ${set}
    where cycle_id = ${cycleId} and employment_id = ${who.employmentId}`);
  const managedBy = (who: Person, manager: Person) => owner.db.execute(sql`insert into reporting_line(tenant_id,subordinate_employment_id,manager_employment_id,line_type,valid_from)
    values (${b.tenantId},${who.employmentId},${manager.employmentId},'administrative',${addDays(today, -30)})`);
  const rightOff = () => asStarter(sql`insert into onehr_leader_ability(tenant_id,ability,allowed) values (${b.tenantId},'lm.gradeh',false)`);
  /** An appraiser hired after the start has no review of their own, so the Grade H line is all their email can hold. */
  const newAppraiser = async () => {
    const who = await hire('Pretend Lead', 'manager');
    await owner.db.execute(sql`update onehr_gradeh_person set appraiser_employment_id = ${who.employmentId} where cycle_id = ${cycleId}`);
    return who;
  };

  it('gives the appraiser a count of their own people, with no staff name', async () => {
    expect(await count()).toBe(3);
    const body = (await lineFor(appraiser))!;
    expect(body).toContain('Appraise your Grade H team');
    for (const name of STAFF_NAMES) expect(body).not.toContain(name);
  });

  it('comes before the head of department line for someone with both', async () => {
    const who = await newAppraiser();
    await owner.db.execute(sql`update onehr_gradeh_person set hod_employment_id = ${who.employmentId} where cycle_id = ${cycleId}`);
    const body = (await count(who), (await lineFor(who))!);
    expect(body.indexOf('Appraise your Grade H team')).toBeLessThan(body.indexOf('Review your Grade H people'));
  });

  const counted: [string, () => Promise<unknown>, number | null][] = [
    ['one already submitted is not counted', () => record(staff[0]!, 'lm_submitted_at'), 2],
    ['one set aside is not counted', () => asStarter(sql`insert into onehr_gradeh_held(tenant_id,cycle_id,employment_id,held_by)
      values (${b.tenantId},${cycleId},${staff[0]!.employmentId},${starter.userId})`), 2],
    ['one who has left is not counted', () => owner.db.update(schema.employment).set({ terminatedOn: addDays(today, -1) }).where(eq(schema.employment.id, staff[0]!.employmentId)), 2],
    ['one waiting for their KPI achievement is not counted', () => person(staff[0]!, sql`route = 'A'`), 2],
    ['their KPI achievement sent, they are counted', async () => { await person(staff[0]!, sql`route = 'A'`); await record(staff[0]!, 'staff_submitted_at'); }, 3],
    ['all waiting: no line', () => owner.db.execute(sql`update onehr_gradeh_person set route = 'A' where cycle_id = ${cycleId}`), null],
    ['the right off', rightOff, null],
    ['an admin account', () => owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: appraiser.userId, companyId: null, role: 'hr_admin' }), null],
    ['the Grade H email switched off', () => on('gradeh_reminder', false), null],
    ['the Grade H day skipped', () => skipEmail(asSuper(), { email: 'gradeh', day: today, reason: 'Example' }, new Date(`${today}T00:00:00+08:00`)), null],
    ['opted out of Leader progress only', () => optOut(appraiser, 'leader_progress'), 3],
    ['a cycle that does not name the part', () => owner.db.execute(sql`update performance_onehr_cycle set policy = policy #- '{windows,gradeh_lm}' where cycle_id = ${cycleId}`), null],
    ['the part closed', () => dates({ ...open, closesAt: `${today}T00:00:00+08:00` }), null],
    ['the part not yet open', () => dates({ opensAt: `${today}T23:00:00+08:00`, closesAt: open.closesAt }), null],
    ['a closing date alone: its own days still send', () => dates({ opensAt: null, closesAt: open.closesAt }), 3],
  ];
  it.each(counted)('%s', async (_name, arrange, people) => {
    await arrange();
    expect(await count()).toBe(people);
  });

  it('goes to the set appraiser, and to the line manager where none is set', async () => {
    const manager = await hire('Pretend Manager', 'manager');
    await managedBy(staff[0]!, manager); await managedBy(staff[1]!, manager);
    await person(staff[0]!, sql`appraiser_employment_id = null`);
    expect(await count(manager)).toBe(1);
    expect(await count()).toBe(2);
  });

  it("says the number that person's own page has ready, whoever set or manages them", async () => {
    const who = await newAppraiser(), manager = await hire('Pretend Manager', 'manager');
    for (const p of staff) await managedBy(p, manager);
    const page = async (p: Person) => (await gradehTeam({ ...adminCtx(b), userId: p.userId, personId: p.personId, roles: ['manager'], grants: [{ role: 'manager', companyId: null }] }))
      .people.filter((x) => x.status === 'Ready for you').length;
    await person(staff[0]!, sql`appraiser_employment_id = null`);
    await record(staff[1]!, 'lm_submitted_at');
    // Set to the same appraiser, with their import not released yet.
    const waiting = await hire('Example Joiner');
    await owner.db.insert(onehrGradehPerson).values({ tenantId: b.tenantId, cycleId, employmentId: waiting.employmentId, route: 'B', appraiserEmploymentId: who.employmentId, addedBy: starter.userId!, addedReason: 'Example' });
    expect(await page(who)).toBe(2);
    await owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); await tx.execute(sql`update employment set import_pending_attempt_id = ${randomUUID()}::uuid where id = ${waiting.employmentId}`); });
    expect([await page(who), await page(manager)]).toEqual([1, 1]);
    expect([await count(who), await count(manager)]).toEqual([1, 1]);
  });

  it("keeps to the part's three days", async () => {
    // One day before the close is a day of another part's, but not one of the appraiser's.
    await otherPart();
    expect(await count(appraiser, at(addDays(today, 2)))).toBeNull();
    expect((await queue()).length).toBeGreaterThan(0);
  });

  it('says the right is off, to nobody else and only on a day of theirs', async () => {
    const who = await newAppraiser();
    await rightOff(); await otherPart();
    expect(await reason(who)).toEqual(['role_off']);
    expect(await reason(who, at(addDays(today, 2)))).toEqual([]);
    expect(await reason(staff[0]!)).not.toContain('role_off');
  });

  it('drops a queued email once the team is done', async () => {
    const who = await newAppraiser();
    expect(await count(who)).toBe(3);
    const id = (await queue()).find((r) => r.recipient_user_id === who.userId)!.id;
    const keeps = () => run((tx) => recheckReminderMail(tx, b.tenantId, id, NOW));
    expect(await keeps()).toBe(true);
    for (const p of staff) await record(p, 'lm_submitted_at');
    expect(await keeps()).toBe(false);
  });

  it('is counted for a super admin or the sender only', async () => {
    const read = sql`select * from app.onehr_gradeh_reminder_appraisers(${cycleId}::uuid, null, null)`;
    expect([...await run((tx) => tx.execute(read))].length).toBe(1);
    const asStaff: SessionContext = { ...adminCtx(b), userId: appraiser.userId, roles: ['employee'], grants: [] };
    expect([...await withTenant(asStaff, (tx) => tx.execute(read))]).toEqual([]);
  });
});
