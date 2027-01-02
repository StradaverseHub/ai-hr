/**
 * The BG admin progress email's pick: who gets it, each reason for being left out, and that the count and the run agree.
 * The first part needs no database: it sorts made-up set-ups and compares who is sent with the rule the run had before
 * the pick (BGA_SETUPS sets how many). Nothing is sent: the mail transport fails the test if anything touches it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import {
  bgAdminCandidates, bgAdminCounts, bgAdminMailSweep, bgAdminPick, chooseBgAdmins, type BgAdminCandidate,
} from '../packs/performance/onehr/bg-admin-progress-email';
import { addDays, emailsOn } from '../packs/performance/onehr/email-days';
import { outcome } from '../packs/performance/onehr/email-pick';
import { setEmailSwitch } from '../packs/performance/onehr/email-service';
import { skipEmail } from '../packs/performance/onehr/email-skip';
import { datedSchedule } from '../packs/performance/onehr/email-timing';
import { LP_PARTS } from '../packs/performance/onehr/leader-progress-counts';
import { lpCycles } from '../packs/performance/onehr/leader-progress-email';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

vi.mock('../lib/onehr-mail-ipc', () => new Proxy({}, { get: (_t, name) => (name === 'then' ? undefined : () => { throw new Error('Mail was touched.'); }), has: () => true }));

describe('who is sent, before and after the pick', () => {
  it('is the same on made-up set-ups, each admin not sent it listed once', () => {
    const setups = Number(process.env.BGA_SETUPS ?? 40);
    let seed = 11;
    const chance = (p: number) => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 < p; };
    const upTo = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const tally = { sent: 0, leftOut: 0 };
    for (let s = 0; s < setups; s++) {
      const groups = ['group-1', 'group-2', 'group-3'];
      const candidates: BgAdminCandidate[] = Array.from({ length: 1 + upTo(8) }, (_, i) => {
        const shut = chance(0.2) ? (chance(0.5) ? 'left' as const : 'sign_in_blocked' as const) : null;
        const addresses = chance(0.2) ? [null] : Array.from({ length: 1 + upTo(3) }, (_, n) => `a${i}-${n}@example.test`);
        const held = groups.filter(() => chance(0.4));
        return (held.length ? held : [groups[upTo(3)]!]).flatMap((groupId) =>
          addresses.map((address) => ({ userId: `user-${i}`, address, groupId, name: `Admin ${i}`, shut })));
      }).flat();
      const open = chance(0.85);
      const quiet = new Set(groups.filter(() => chance(0.3)));
      const had = new Set(candidates.filter(() => chance(0.2)).map((c) => `${c.userId}:${c.address}:${c.groupId}`));
      const key = (c: { userId: string; address: string | null; groupId: string }) => `${c.userId}:${c.address}:${c.groupId}`;
      const before = candidates.filter((c) => !c.shut && c.address !== null && open && !had.has(key(c)) && !quiet.has(c.groupId)).map(key);
      const after = chooseBgAdmins(candidates, { open, had: (c) => had.has(key(c)), reports: (g) => !quiet.has(g) });
      expect(after.recipients.map(key)).toEqual(before);
      const sent = new Set(after.recipients.map((r) => r.userId));
      const listed = after.leftOut.map((l) => l.userId);
      expect(new Set(listed).size).toBe(listed.length);
      expect(new Set([...sent, ...listed]).size).toBe(sent.size + listed.length);
      expect(new Set([...sent, ...listed])).toEqual(new Set(candidates.map((c) => c.userId)));
      tally.sent += before.length; tally.leftOut += listed.length;
    }
    expect(tally.sent).toBeGreaterThan(0);
    expect(tally.leftOut).toBeGreaterThan(0);
    if (process.env.BGA_SETUPS) process.stdout.write(`set-ups ${setups}: ${JSON.stringify(tally)}\n`);
  });
});

const today = todayInKualaLumpur();
const year = Number(today.slice(0, 4));
type Person = { employmentId: string; personId: string; userId: string };
let b: Base, a: SessionContext, starter: SessionContext, cycleId: string, emptyGroup: string, who: Record<string, Person>;

const hire = async (name: string): Promise<Person> => {
  const e = await hireEmployee(a, { person: { fullName: name, primaryEmail: `${randomUUID()}@onehr.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
  return { ...e, userId: await createAppUser(b.tenantId, e.personId, 'manager') };
};
const run = <T>(work: Parameters<typeof withTenant<T>>[1]) => withTenant(starter, work);
const on = (value: boolean) => run((tx) => setEmailSwitch(tx, b.tenantId, starter.userId!, 'lp_bgadmin', value));
const at = (day: string) => new Date(`${day}T23:00:00+08:00`);
const theCycle = async () => (await run((tx) => lpCycles(tx))).find((c) => c.id === cycleId)!;
const pickOn = async (day: string, had: string | null = null) => {
  const cycle = await theCycle();
  return run((tx) => bgAdminPick(tx, b.tenantId, cycle, had, at(day)));
};
const reason = (pick: Awaited<ReturnType<typeof pickOn>>, name: string) => pick.leftOut.find((l) => l.userId === who[name]!.userId)?.reason;
const addresses = (pick: Awaited<ReturnType<typeof pickOn>>, name: string) =>
  pick.recipients.filter((r) => r.userId === who[name]!.userId).map((r) => r.address).sort();
/** A OneHR admin role over one whole group. */
const grant = async (name: string, companyId: string) => {
  const roleId = randomUUID(), userId = who[name]!.userId;
  await owner.db.execute(sql`insert into onehr_admin_role (tenant_id, id, name, scope_kind) values (${b.tenantId}::uuid, ${roleId}::uuid, ${`Example role ${roleId}`}, 'group')`);
  await owner.db.execute(sql`insert into onehr_admin_role_holder (tenant_id, app_user_id, role_id) values (${b.tenantId}::uuid, ${userId}::uuid, ${roleId}::uuid)`);
  await owner.db.execute(sql`insert into onehr_admin_role_scope (tenant_id, app_user_id, company_id) values (${b.tenantId}::uuid, ${userId}::uuid, ${companyId}::uuid)`);
};
const address = (name: string, email: string) => owner.db.execute(sql`insert into onehr_admin_notify_email (tenant_id, app_user_id, email)
  values (${b.tenantId}::uuid, ${who[name]!.userId}::uuid, ${email})`);

describe('the pick on a database', () => {
  beforeEach(async () => {
    await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active'); a = await entitledCtx(b);
    starter = { ...await entitledCtx(b, ['super_admin']), userId: await createAppUser(b.tenantId, null, 'super_admin'), roles: ['super_admin'], grants: [{ role: 'super_admin', companyId: null }] };
    who = {};
    for (const name of ['Member', 'Admin', 'Gone', 'Shut', 'Blank', 'Idle', 'Unit', 'Demo', 'Super']) who[name] = await hire(`Example ${name}`);
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
    await owner.db.update(schema.employment).set({ gradeId: grade!.id }).where(eq(schema.employment.tenantId, b.tenantId));
    const [empty] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Example Empty Group' }).returning();
    const [unit] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Example Unit', parentCompanyId: b.companyId }).returning();
    emptyGroup = empty!.id;
    ({ cycleId } = await perf.createCycle(starter, { name: 'Example annual assessment', companyId: null, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }));
    const policy = defaultPolicy(framework);
    const part = { opensAt: `${addDays(today, -20)}T00:00:00+08:00`, closesAt: `${addDays(today, 20)}T23:00:00+08:00` };
    policy.windows = Object.fromEntries(LP_PARTS.map((cell) => [cell, part]));
    await perf.configureOnehrCycle(starter, cycleId, null, policy); await perf.openCycle(starter, { cycleId });
    for (const name of ['Admin', 'Gone', 'Shut', 'Blank', 'Demo', 'Super']) await grant(name, b.companyId);
    await grant('Idle', emptyGroup);
    await grant('Unit', unit!.id);
    for (const name of ['Admin', 'Gone', 'Shut', 'Idle', 'Unit', 'Demo', 'Super']) await address(name, `${name.toLowerCase()}@onehr.test`);
    await address('Admin', 'admin.second@onehr.test');
    await owner.db.execute(sql`update employment set terminated_on = ${addDays(today, -5)}::date where id = ${who.Gone!.employmentId}::uuid`);
    await owner.db.execute(sql`update app_user set archived_at = now() where id = ${who.Shut!.userId}::uuid`);
    await owner.db.execute(sql`insert into role_assignment (tenant_id, app_user_id, role) values (${b.tenantId}::uuid, ${who.Super!.userId}::uuid, 'super_admin')`);
    await owner.db.execute(sql`insert into onehr_ye_person (tenant_id, id, employment_id, role, full_name, email, business_group, company, is_demo)
      values (${b.tenantId}::uuid, 1, ${who.Demo!.employmentId}::uuid, 'admin', 'Example Demo', 'demo@onehr.test', 'Acme Sdn Bhd', 'Acme Sdn Bhd', 1)`);
    await on(true);
  });
  afterAll(closeAll);

  it('sends a group admin one entry for each address', async () => {
    const pick = await pickOn(today);
    expect(pick.held).toBeNull();
    expect(addresses(pick, 'Admin')).toEqual(['admin.second@onehr.test', 'admin@onehr.test']);
    expect(pick.recipients).toHaveLength(2);
  });
  it.each([
    ['Gone', 'left'], ['Shut', 'sign_in_blocked'], ['Blank', 'no_email'], ['Idle', 'nothing_to_do'],
  ])('leaves out %s: %s', async (name, why) => {
    const pick = await pickOn(today);
    expect(addresses(pick, name)).toEqual([]);
    expect(reason(pick, name)).toBe(why);
  });
  it('lists neither a unit, a demo nor a super admin account', async () => {
    const pick = await pickOn(today);
    for (const name of ['Unit', 'Demo', 'Super']) {
      expect(addresses(pick, name)).toEqual([]);
      expect(reason(pick, name)).toBeUndefined();
    }
  });
  it('says the part is closed once it has closed', async () => {
    expect(reason(await pickOn(addDays(today, 30)), 'Admin')).toBe('part_closed');
  });
  it('holds a skipped day, and every day while the email is off', async () => {
    await run((tx) => skipEmail({ ...adminCtx(b), userId: starter.userId, roles: ['super_admin'] }, { email: 'bga', day: addDays(today, 1), reason: 'Example' }, at(today)));
    const skipped = await pickOn(addDays(today, 1));
    expect(skipped.held).toBe('day_skipped');
    expect(outcome(skipped).to).toEqual([]);
    await on(false);
    const pick = await pickOn(today);
    expect(pick.held).toBe('email_off');
    expect(outcome(pick).leftOut.find((l) => l.userId === who.Admin!.userId)?.reason).toBe('email_off');
  });
  it('agrees with the count and the run, names nobody in the email, and then says already sent', async () => {
    const schedule = await run((tx) => datedSchedule(tx, b.tenantId));
    const cycle = await theCycle();
    const day = Array.from({ length: 14 }, (_, i) => addDays(today, i)).find((d) => emailsOn(cycle.policy, schedule, d, null).some((e) => e.email === 'bga'))!;
    const pick = await pickOn(day);
    expect(await run((tx) => bgAdminCounts(tx, b.tenantId, cycle, at(day), null))).toEqual({ people: pick.recipients.length, noEmail: 1, left: pick.leftOut.length });
    const time = emailsOn(cycle.policy, schedule, day, null).find((e) => e.email === 'bga')!.time;
    const result = await run((tx) => bgAdminMailSweep(tx, b.tenantId, starter.userId!, new Date(`${day}T${time}:00+08:00`)));
    const queued = [...await owner.db.execute<{ id: string; to_address: string; body_html: string }>(sql`
      select recipient_user_id as id, to_address, body_html from onehr_email_queue where tenant_id = ${b.tenantId}::uuid`)];
    const named = pick.recipients.map((r) => `${r.userId} ${r.address}`);
    expect(result.queued).toBe(queued.length);
    expect(new Set(queued.map((q) => q.id))).toEqual(new Set(pick.recipients.map((r) => r.userId)));
    for (const mail of queued) expect(named).toContain(`${mail.id} ${mail.to_address}`);
    for (const mail of queued) expect(mail.body_html).not.toContain('Example Member');
    const again = await pickOn(day, day);
    expect(again.recipients).toEqual([]);
    expect(reason(again, 'Admin')).toBe('already_sent');
  });

  /** A second group with someone in it, on Admin's role too. */
  const secondGroup = async () => {
    const [group] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Example Second Group' }).returning();
    const [dept] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: group!.id, name: 'Example Department' }).returning();
    const e = await hireEmployee(a, { person: { fullName: 'Example Other', primaryEmail: `${randomUUID()}@onehr.test` }, companyId: group!.id, departmentId: dept!.id, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
    await owner.db.execute(sql`update employment set grade_id = (select grade_id from employment where id = ${who.Member!.employmentId}::uuid) where id = ${e.employmentId}::uuid`);
    await owner.db.execute(sql`insert into onehr_admin_role_scope (tenant_id, app_user_id, company_id) values (${b.tenantId}::uuid, ${who.Admin!.userId}::uuid, ${group!.id}::uuid)`);
    return group!.id;
  };
  const sendDay = async () => {
    const schedule = await run((tx) => datedSchedule(tx, b.tenantId));
    const cycle = await theCycle();
    const goes = (d: string) => emailsOn(cycle.policy, schedule, d, null).find((e) => e.email === 'bga');
    const day = Array.from({ length: 14 }, (_, i) => addDays(today, i)).find((d) => goes(d))!;
    return { day, cycle, now: new Date(`${day}T${goes(day)!.time}:00+08:00`) };
  };
  const sweep = (now: Date) => run((tx) => bgAdminMailSweep(tx, b.tenantId, starter.userId!, now));
  const queuedEntries = async () => [...await owner.db.execute<{ entry: string }>(sql`
    select recipient_user_id || ' ' || (detail->>'groupId') || ' ' || lower(to_address) as entry
    from onehr_email_queue where tenant_id = ${b.tenantId}::uuid`)].map((r) => r.entry).sort();
  const entriesOf = (pick: Awaited<ReturnType<typeof pickOn>>) =>
    pick.recipients.map((r) => `${r.userId} ${r.groupId} ${r.address.toLowerCase()}`).sort();

  it('queues each address of each group once, as many as the pick and the count, however often it is run', async () => {
    const second = await secondGroup();
    // The same address saved again in capitals is one address.
    await address('Admin', 'ADMIN@onehr.test');
    const { day, cycle, now } = await sendDay();
    const pick = await pickOn(day, day);
    const admin = who.Admin!.userId;
    expect(entriesOf(pick)).toEqual([b.companyId, second].flatMap((group) =>
      [`${admin} ${group} admin.second@onehr.test`, `${admin} ${group} admin@onehr.test`]).sort());
    expect(await run((tx) => bgAdminCounts(tx, b.tenantId, cycle, now, day))).toEqual({ people: 4, noEmail: 1, left: 4 });
    expect(await sweep(now)).toEqual({ queued: 4 });
    expect(await queuedEntries()).toEqual(entriesOf(pick));
    expect(await sweep(now)).toEqual({ queued: 0 });
    expect(await queuedEntries()).toHaveLength(4);
  });
  it('still sends an address added after the day\'s run, and that one only', async () => {
    const { day, cycle, now } = await sendDay();
    expect(await sweep(now)).toEqual({ queued: 2 });
    await address('Admin', 'admin.third@onehr.test');
    const pick = await pickOn(day, day);
    expect(addresses(pick, 'Admin')).toEqual(['admin.third@onehr.test']);
    expect(reason(pick, 'Admin')).toBeUndefined();
    expect(await run((tx) => bgAdminCounts(tx, b.tenantId, cycle, now, day))).toEqual({ people: 1, noEmail: 1, left: 4 });
    expect(await sweep(now)).toEqual({ queued: 1 });
    expect(await queuedEntries()).toHaveLength(3);
  });
  it('queues each entry once when two runs come at once', async () => {
    await secondGroup();
    const { now } = await sendDay();
    const [one, two] = await Promise.all([sweep(now), sweep(now)]);
    expect(one.queued + two.queued).toBe(4);
    const queued = await queuedEntries();
    expect(queued).toHaveLength(4);
    expect(new Set(queued).size).toBe(4);
  });
  it('is read by the tenant-wide super admin only', async () => {
    const cycle = await theCycle();
    await expect(withTenant(a, (tx) => bgAdminPick(tx, b.tenantId, cycle, null, at(today)))).rejects.toThrow(/who gets the BG admin progress email can be read/);
  });
  it('gives the admin rows to the tenant-wide super admin only', async () => {
    const companies = new Map([[b.companyId, { parentId: null, name: 'Acme Sdn Bhd' }]]);
    expect(await run((tx) => bgAdminCandidates(tx, b.tenantId, companies, today))).not.toEqual([]);
    expect(await withTenant(a, (tx) => bgAdminCandidates(tx, b.tenantId, companies, today))).toEqual([]);
    // The query asks for itself too: a connection the row rules do not bind, with nobody signed in, reads nothing.
    expect(await owner.db.transaction((tx) => bgAdminCandidates(tx, b.tenantId, companies, today))).toEqual([]);
  });
});
