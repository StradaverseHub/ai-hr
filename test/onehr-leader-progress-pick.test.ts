/**
 * The leader progress email's pick: who gets it, every reason for being left out, and that the count and the run agree.
 * The first part needs no database: it sorts made-up set-ups and compares who is sent with the rule the run had before
 * the pick (LP_SETUPS sets how many). Nothing is sent: the mail transport fails the test if anything touches it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { addDays, emailsOn } from '../packs/performance/onehr/email-days';
import { leaderRoles, type AudiencePerson, type AudienceWorld, type LeaderRole } from '../packs/performance/onehr/email-audience';
import { setEmailSwitch } from '../packs/performance/onehr/email-service';
import { skipEmail } from '../packs/performance/onehr/email-skip';
import { datedSchedule } from '../packs/performance/onehr/email-timing';
import { outcome } from '../packs/performance/onehr/email-pick';
import { emailDayList } from '../packs/performance/onehr/email-day-list';
import { chooseLeaders, leaderCounts, leaderProgressMailSweep, leaderProgressPick, lpCycles, unnamedLeaders } from '../packs/performance/onehr/leader-progress-email';
import { seatWorldFrom } from '../packs/performance/onehr/yearend-calibration-hod-model';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

vi.mock('../lib/onehr-mail-ipc', () => new Proxy({}, { get: (_t, name) => (name === 'then' ? undefined : () => { throw new Error('Mail was touched.'); }), has: () => true }));

const ROLES: LeaderRole[] = ['bgceo', 'buceo', 'cg', 'hod'];

describe('who is sent, before and after the pick', () => {
  it('is the same on made-up set-ups, but for demo leaders, who are now sent it as OneHR sends it', () => {
    const setups = Number(process.env.LP_SETUPS ?? 40);
    let seed = 7;
    const chance = (p: number) => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 < p; };
    const upTo = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const tally = { sent: 0, demoAdded: 0, leftOut: 0 };
    for (let s = 0; s < setups; s++) {
      const size = 3 + upTo(14);
      const ids = Array.from({ length: size }, (_, i) => i + 1);
      const people = new Map<number, AudiencePerson>(ids.map((id) => [id, {
        id, appUserId: chance(0.85) ? `user-${id}` : null, hodId: chance(0.6) ? 1 + upTo(size) : null, bgCeoOf: chance(0.2) ? 'Example Group' : null,
        buCeoCompany: null, email: chance(0.85) ? `p${id}@example.test` : '', name: `Person ${upTo(100)}`, left: chance(0.12),
      }]));
      const world: AudienceWorld = {
        people, buCeoHolders: new Set(ids.filter(() => chance(0.25))), calibrators: new Set(ids.filter(() => chance(0.2))),
        seats: seatWorldFrom({ users: [], buceo_seats: [], calib_bu_groups: [], pm_calibration_groups: [] }),
      };
      const set = (p: number) => new Set(ids.filter(() => chance(p)));
      const facts = { adminIds: set(0.1), demoIds: set(0.15), chairId: chance(0.3) ? 1 + upTo(size) : null, optedOutIds: set(0.15) };
      const ticked = ROLES.filter(() => chance(0.75));
      const had = new Set([...set(0.1)].map((id) => `user-${id}`));
      const open = chance(0.9), quiet = set(0.2);
      const reports = (l: { person: { id: number } }) => !quiet.has(l.person.id);
      const before = leaderRoles(world, ticked, facts).filter((l) => !facts.demoIds.has(l.person.id) && !had.has(l.person.appUserId ?? '')
        && open && reports(l) && !facts.optedOutIds.has(l.person.id) && !!l.person.appUserId && !!l.person.email).map((l) => l.person.appUserId);
      const after = chooseLeaders(world, ticked, facts, { had, open, reports, closed: new Map() });
      const demo = (userId: string) => facts.demoIds.has(Number(userId.slice(5)));
      const to = after.recipients.map((r) => r.userId);
      expect(to.filter((u) => !demo(u))).toEqual(before);
      const listed = after.leftOut.map((l) => l.userId);
      expect(new Set([...to, ...listed]).size, 'one entry a person').toBe(to.length + listed.length);
      tally.sent += before.length; tally.demoAdded += to.filter(demo).length; tally.leftOut += listed.length;
    }
    expect(tally.sent).toBeGreaterThan(0);
    expect(tally.leftOut).toBeGreaterThan(0);
    expect(tally.demoAdded).toBeGreaterThan(0);
    if (process.env.LP_SETUPS) process.stdout.write(`set-ups ${setups}: ${JSON.stringify(tally)}\n`);
  });
});

const today = todayInKualaLumpur();
const year = Number(today.slice(0, 4));
const GROUP = 'Example Group';
type Person = { employmentId: string; personId: string; userId: string };
let b: Base, a: SessionContext, starter: SessionContext, cycleId: string, who: Record<string, Person>;

const hire = async (name: string): Promise<Person> => {
  const e = await hireEmployee(a, { person: { fullName: name, primaryEmail: `${randomUUID()}@onehr.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
  return { ...e, userId: await createAppUser(b.tenantId, e.personId, 'manager') };
};
const run = <T>(work: Parameters<typeof withTenant<T>>[1]) => withTenant(starter, work);
const on = (kind: string, value = true) => run((tx) => setEmailSwitch(tx, b.tenantId, starter.userId!, kind, value));
const at = (day: string) => new Date(`${day}T23:00:00+08:00`);
const theCycle = async () => (await run((tx) => lpCycles(tx))).find((c) => c.id === cycleId)!;
const pickOn = async (day: string, had: string | null = null) => {
  const cycle = await theCycle();
  return run((tx) => leaderProgressPick(tx, b.tenantId, cycle, had, at(day)));
};
const reason = (pick: Awaited<ReturnType<typeof pickOn>>, name: string) => pick.leftOut.find((l) => l.userId === who[name].userId)?.reason;
const sent = (pick: Awaited<ReturnType<typeof pickOn>>, name: string) => pick.recipients.some((r) => r.userId === who[name].userId);

describe('the pick on a database', () => {
  beforeEach(async () => {
    vi.stubEnv('ONEHR_CHAIR', '1');
    await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active'); a = await entitledCtx(b);
    starter = { ...await entitledCtx(b, ['super_admin']), userId: await createAppUser(b.tenantId, null, 'super_admin'), roles: ['super_admin'], grants: [{ role: 'super_admin', companyId: null }] };
    who = {};
    for (const name of ['Member', 'Head', 'Gone', 'Admin', 'Chair', 'Silent', 'Stopped', 'Blank', 'Shut', 'Idle', 'Unit', 'Demo']) who[name] = await hire(`Example ${name}`);
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
    await owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.tenantId, b.tenantId));
    ({ cycleId } = await perf.createCycle(starter, { name: 'Example annual assessment', companyId: null, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }));
    const policy = defaultPolicy(framework);
    const part = { opensAt: `${addDays(today, -20)}T00:00:00+08:00`, closesAt: `${addDays(today, 20)}T23:00:00+08:00` };
    policy.windows = { pm_results: part, tc_self: part, idp_self: part };
    await perf.configureOnehrCycle(starter, cycleId, null, policy); await perf.openCycle(starter, { cycleId });
    let id = 0;
    for (const [name, p] of Object.entries(who)) {
      const leads = name === 'Member' || name === 'Unit' ? null : name === 'Idle' ? 'Empty Group' : GROUP;
      await owner.db.execute(sql`insert into onehr_ye_person (tenant_id, id, employment_id, role, full_name, email, business_group, company, bgceo_bg, left_at, is_demo)
        values (${b.tenantId}::uuid, ${++id}, ${p.employmentId}::uuid, ${name === 'Admin' ? 'admin' : 'user'}, ${`Example ${name}`},
          ${name === 'Blank' ? '' : `${name.toLowerCase()}@onehr.test`}, ${GROUP}, 'Example Unit', ${leads}, ${name === 'Gone' ? '2026-01-01' : null}, ${name === 'Demo' ? 1 : 0})`);
      if (name === 'Unit') await owner.db.execute(sql`insert into onehr_ye_buceo_seat (tenant_id, business_group, company, user_id) values (${b.tenantId}::uuid, ${GROUP}, 'Example Unit', ${id})`);
    }
    // The seat's own rules are not under test here.
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`insert into performance_chair_seat (tenant_id, holder_employment_id, valid_from, created_by)
        values (${b.tenantId}::uuid, ${who.Chair.employmentId}::uuid, ${today}::date, ${starter.userId}::uuid)`);
    });
    await owner.db.execute(sql`insert into onehr_email_optout(tenant_id,person_id,kind,reason,set_by)
      values (${b.tenantId}::uuid, ${who.Stopped.personId}::uuid, 'leader_progress', 'Example', ${starter.userId}::uuid)`);
    await owner.db.execute(sql`update app_user set archived_at = now() where id = ${who.Shut.userId}::uuid`);
    await on('lp_bgceo');
  });
  afterEach(() => { vi.unstubAllEnvs(); });
  afterAll(closeAll);

  it('sends to the leader with something to report, and to a demo leader', async () => {
    const pick = await pickOn(today);
    expect(pick.held).toBeNull();
    expect(sent(pick, 'Head')).toBe(true);
    expect(sent(pick, 'Demo')).toBe(true);
  });
  it.each([
    ['Gone', 'left'], ['Admin', 'admin_account'], ['Chair', 'executive_chairman'], ['Unit', 'role_off'], ['Idle', 'nothing_to_do'],
    ['Stopped', 'opted_out'], ['Blank', 'no_email'], ['Shut', 'sign_in_blocked'],
  ])('leaves out %s: %s', async (name, why) => {
    const pick = await pickOn(today);
    expect(sent(pick, name)).toBe(false);
    expect(reason(pick, name)).toBe(why);
  });
  it('says the part is closed once it has closed', async () => {
    expect(reason(await pickOn(addDays(today, 30)), 'Head')).toBe('part_closed');
  });
  it('holds the day when every role is off, and when the day is skipped', async () => {
    await run((tx) => skipEmail({ ...adminCtx(b), userId: starter.userId, roles: ['super_admin'] }, { email: 'lp', day: addDays(today, 1), reason: 'Example' }, at(today)));
    expect((await pickOn(addDays(today, 1))).held).toBe('day_skipped');
    await on('lp_bgceo', false);
    const pick = await pickOn(today);
    expect(pick.held).toBe('email_off');
    expect(outcome(pick).to).toEqual([]);
    expect(outcome(pick).leftOut.find((l) => l.userId === who.Head.userId)?.reason).toBe('email_off');
  });
  it('agrees with the count and the run, and then says already sent', async () => {
    const schedule = await run((tx) => datedSchedule(tx, b.tenantId));
    const cycle = await theCycle();
    const day = Array.from({ length: 14 }, (_, i) => addDays(today, i)).find((d) => emailsOn(cycle.policy, schedule, d, null).some((e) => e.email === 'lp'))!;
    const pick = await pickOn(day);
    const counts = await run((tx) => leaderCounts(tx, b.tenantId, cycle, at(day), null));
    expect(counts).toEqual({ people: pick.recipients.length, optedOut: 1, noEmail: 2, left: pick.leftOut.length + unnamedLeaders(pick) });
    // The day's list names everyone it can, and counts the rest.
    const listed = await emailDayList(starter, cycle.id, day, 'lp', at(today));
    if (listed.kind !== 'now') throw new Error(listed.kind);
    expect([listed.gets.length, listed.left.length + listed.unnamed]).toEqual([counts.people, counts.left]);
    const time = emailsOn(cycle.policy, schedule, day, null).find((e) => e.email === 'lp')!.time;
    const result = await run((tx) => leaderProgressMailSweep(tx, b.tenantId, starter.userId!, new Date(`${day}T${time}:00+08:00`)));
    const queued = [...await owner.db.execute<{ id: string }>(sql`select recipient_user_id as id from onehr_email_queue where tenant_id = ${b.tenantId}::uuid`)].map((r) => r.id);
    expect(result.queued).toBe(pick.recipients.length);
    expect(queued.sort()).toEqual(pick.recipients.map((r) => r.userId).sort());
    expect(reason(await pickOn(day, day), 'Head')).toBe('already_sent');
  });
  it('is read by the tenant-wide super admin only', async () => {
    const cycle = await theCycle();
    await expect(withTenant(a, (tx) => leaderProgressPick(tx, b.tenantId, cycle, null, at(today)))).rejects.toThrow(/who gets the leader progress email can be read/);
  });
});
