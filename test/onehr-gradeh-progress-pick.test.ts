/**
 * The two Grade H progress emails on a real database: who gets each, one reason for everyone else, and that the run, the
 * re-check, the calendar's count and the day agree. Nothing is sent: the mail transport fails the test if anything touches it.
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
import type { LeftOutReason } from '../packs/performance/onehr/email-pick';
import { firstOpen, leadDays, sendDays } from '../packs/performance/onehr/gradeh-progress-days';
import { gradehProgressSweep, recheckGradehProgress } from '../packs/performance/onehr/gradeh-progress-email';
import { chooseGradehProgress, gradehProgressPick, type ProgressRole } from '../packs/performance/onehr/gradeh-progress-pick';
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
  // Opened five days ago and closing in three: today is one of the leader's days.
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
  await on(GH_PROG_KIND.hod); await on(GH_PROG_KIND.buceo);
});
afterEach(() => { vi.unstubAllEnvs(); });
afterAll(closeAll);

// The choice as it was before the pick (c86199640a): a leader who had not opted out, on one of their send days as counted from
// the day a part first opened, with no "ready for you" note that day and no email of that day queued yet.
type Made = { userId: string; stopped: boolean; open: () => boolean; days: Set<string>; daysBefore: Set<string>; noFirstDay: boolean; byFallback: boolean };
const chosenBefore = (leaders: readonly Made[], f: { day: string; had: ReadonlySet<string>; noted: ReadonlySet<string> }) =>
  leaders.filter((c) => !c.stopped).filter((c) => c.daysBefore.has(f.day) && !f.noted.has(c.userId)).filter((c) => !f.had.has(c.userId)).map((c) => c.userId);

describe('who is sent, before and after the pick', () => {
  it('is the same on made-up set-ups, but that a part with no opening date has the days OneHR gives it', () => {
    const setups = Number(process.env.GH_SETUPS ?? 40);
    let seed = 11;
    const chance = (p: number) => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 < p; };
    const upTo = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const day = '2031-03-15';
    const tally = { sent: 0, noFirstDayAdded: 0, fallbackDayAdded: 0, dropped: 0, leftOut: 0 };
    for (let s = 0; s < setups; s++) {
      const sendTime = chance(0.5) ? '09:00' : '17:00';
      const part = () => {
        const window = {
          opensAt: chance(0.75) ? `${addDays(day, upTo(11) - 8)}T${chance(0.5) ? '00:00' : '20:00'}:00+08:00` : null,
          closesAt: chance(0.85) ? `${addDays(day, [-1, 0, 3, 3, 0, 5, 12][upTo(7)]!)}T23:00:00+08:00` : null,
        };
        const fallback = chance(0.4) ? `${addDays(day, upTo(9) - 5)} 01:00:00` : '';
        const waits = { all: chance(0.5), last: chance(0.6) ? new Date(`${addDays(day, upTo(9) - 6)}T04:00:00Z`) : null };
        return { window, fallback, waits };
      };
      const size = 2 + upTo(12);
      const leaders: Made[] = Array.from({ length: size }, (_, i) => {
        const parts = Array.from({ length: 1 + upTo(3) }, part);
        const open = chance(0.5);
        return {
          userId: `user-${i}`, stopped: chance(0.15), open: () => open,
          days: new Set(parts.flatMap((p) => [...leadDays(p.window, p.fallback, p.waits, sendTime)])),
          daysBefore: new Set(parts.flatMap((p) => [...sendDays(p.window, p.window.opensAt ? firstOpen(p.window, p.fallback, p.waits) : null, sendTime)])),
          noFirstDay: parts.some((p) => !p.window.opensAt && !p.fallback && leadDays(p.window, '', p.waits, sendTime).has(day)),
          byFallback: parts.some((p) => !p.window.opensAt && !!p.fallback && leadDays(p.window, p.fallback, p.waits, sendTime).has(day)),
        };
      });
      const dropped = [{ userId: 'user-gone', reason: 'nothing_to_do' as const }];
      const set = (p: number) => new Set(leaders.filter(() => chance(p)).map((c) => c.userId));
      const facts = { day, at: new Date(`${day}T${sendTime}:00+08:00`), had: set(0.1), noted: set(0.1) };
      const before = chosenBefore(leaders, facts);
      const after = chooseGradehProgress(leaders, dropped, facts);
      const to = after.recipients.map((r) => r.userId);
      expect(before.filter((u) => !to.includes(u)), 'nobody is lost').toEqual([]);
      const added = to.filter((u) => !before.includes(u));
      const of = (u: string) => leaders.find((c) => c.userId === u)!;
      expect(added.filter((u) => !of(u).noFirstDay && !of(u).byFallback), 'added for no other cause').toEqual([]);
      const listed = after.leftOut.map((l) => l.userId);
      expect(new Set([...to, ...listed]).size, 'one entry a person').toBe(to.length + listed.length);
      expect(to.length + listed.length).toBe(leaders.length + dropped.length);
      tally.sent += before.length; tally.noFirstDayAdded += added.filter((u) => of(u).noFirstDay).length;
      tally.fallbackDayAdded += added.filter((u) => !of(u).noFirstDay).length; tally.dropped += dropped.length; tally.leftOut += listed.length;
    }
    expect(tally.sent).toBeGreaterThan(0);
    expect(tally.leftOut).toBeGreaterThan(0);
    expect(tally.noFirstDayAdded).toBeGreaterThan(0);
    expect(tally.fallbackDayAdded).toBeGreaterThan(0);
    if (process.env.GH_SETUPS) process.stdout.write(`set-ups ${setups}: ${JSON.stringify(tally)}\n`);
  });
});

const ROLES = ['hod', 'buceo'] as const;
const leaderOf = (role: ProgressRole) => (role === 'hod' ? hod : head);
const pickOn = (day = today, now = NOW) => run((tx) => gradehProgressPick(tx, b.tenantId, day, now));
/** What the pick says of one role's only leader on a day: a reason, `held:` and the reason, or `sent`. */
const says = async (role: ProgressRole, day = today) => {
  const { recipients, held, leftOut } = (await pickOn(day))!.roles[role];
  const who = leaderOf(role).userId;
  const left = leftOut.filter((p) => p.userId === who).map((p) => p.reason);
  const goes = recipients.filter((r) => r.userId === who).length;
  expect(left.length + goes, 'in one list, once').toBe(1);
  return left[0] ?? (held ? `held:${held}` : 'sent');
};
const sweep = (when = NOW) => run((tx) => gradehProgressSweep(tx, b.tenantId, starter.userId!, when));
const queue = async () => [...await owner.db.execute<{ id: string; recipient_user_id: string; kind: string }>(sql`select id, recipient_user_id, kind
  from onehr_email_queue where tenant_id = ${b.tenantId} and kind in (${GH_PROG_KIND.hod}, ${GH_PROG_KIND.buceo}) order by kind`)];
const optOut = (who: Person, kind: string) => owner.db.execute(sql`insert into onehr_email_optout(tenant_id,person_id,kind,reason,set_by)
  values (${b.tenantId},${who.personId},${kind},'Example',${starter.userId})`);
const gone = (who: Person) => owner.db.update(schema.employment).set({ terminatedOn: addDays(today, -1) }).where(eq(schema.employment.id, who.employmentId));
const blocked = (who: Person) => owner.db.execute(sql`update app_user set archived_at = now() where id = ${who.userId}`);
const admin = (who: Person) => owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: who.userId, companyId: null, role: 'hr_admin' });
const roleOff = (ability: string) => asStarter(sql`insert into onehr_leader_ability(tenant_id,ability,allowed) values (${b.tenantId},${ability},false)`);
const chair = async (who: Person) => {
  vi.stubEnv('ONEHR_CHAIR', '1');
  // The seat's own rules are not under test here.
  await owner.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    await tx.execute(sql`insert into performance_chair_seat (tenant_id, holder_employment_id, valid_from, created_by)
      values (${b.tenantId}, ${who.employmentId}, ${today}::date, ${starter.userId})`);
  });
};
const noAddress = (who: Person) => owner.db.execute(sql`update person set primary_email = 'none' where id = ${who.personId}`);
const readyNote = (role: ProgressRole) => owner.db.execute(sql`insert into onehr_email_queue(tenant_id,recipient_user_id,kind,subject,body_html,status,batch)
  values (${b.tenantId},${leaderOf(role).userId},${GH_READY_KIND[role]},'Example','<p>Example</p>','sent',gen_random_uuid())`);
const signStages = () => asStarter(sql`insert into onehr_gradeh_hod_signoff(tenant_id,cycle_id,signed_by,stage,people)
  values (${b.tenantId},${cycleId},${hod.userId},'pot',3), (${b.tenantId},${cycleId},${hod.userId},'perf',3)`);
const signUnit = () => asStarter(sql`insert into onehr_gradeh_bu_signoff(tenant_id,cycle_id,company_id,people,signed_by)
  values (${b.tenantId},${cycleId},${b.companyId},3,${head.userId})`);
const releaseUnit = () => asStarter(sql`insert into onehr_gradeh_release(tenant_id,cycle_id,company_id,people,released_by)
  values (${b.tenantId},${cycleId},${b.companyId},3,${starter.userId})`);
const skip = (email: 'gradeh' | 'gh_lp_hod' | 'gh_lp_buceo') =>
  skipEmail(asSuper(), { email, day: today, reason: 'Example' }, new Date(`${today}T00:00:00+08:00`));

type Case = [string, () => Promise<unknown>, LeftOutReason | 'held:email_off' | 'held:day_skipped'];
const casesFor = (role: ProgressRole): Case[] => {
  const who = () => leaderOf(role);
  return [
    ['no email address', () => noAddress(who()), 'no_email'],
    ["opted out of Everyone's reminder", () => optOut(who(), 'reminder'), 'opted_out'],
    ['opted out of Leader progress', () => optOut(who(), 'leader_progress'), 'opted_out'],
    ['already queued today', () => sweep(), 'already_sent'],
    ['a ready note today', () => readyNote(role), 'other_email_today'],
    ['the switch off', () => on(GH_PROG_KIND[role], false), 'held:email_off'],
    ['this email skipped today', () => skip(`gh_lp_${role}`), 'held:day_skipped'],
    ['the Grade H day skipped', () => skip('gradeh'), 'held:day_skipped'],
    ['left', () => gone(who()), 'left'],
    ['sign-in blocked', () => blocked(who()), 'sign_in_blocked'],
    ['an admin account', () => admin(who()), 'admin_account'],
    ['the Executive Chairman', () => chair(who()), 'executive_chairman'],
    ['the role off', () => roleOff(role === 'hod' ? 'hod.gradeh' : 'bu.gradeh'), 'role_off'],
    ...role === 'hod' ? [['both stages signed', signStages, 'nothing_to_do'] as Case]
      : [['the unit signed off', signUnit, 'nothing_to_do'] as Case, ['the unit released', releaseUnit, 'nothing_to_do'] as Case],
  ];
};

describe.each(ROLES)('why the %s Grade H progress email leaves a leader out', (role) => {
  it('goes to the leader when nothing stands in the way', async () => { expect(await says(role)).toBe('sent'); });
  it.each(casesFor(role))('%s', async (_title, change, reason) => {
    await change();
    expect(await says(role)).toBe(reason);
    // A run queues nothing for this leader, unless the run itself is the reason.
    const before = (await queue()).filter((r) => r.recipient_user_id === leaderOf(role).userId).length;
    await sweep();
    expect((await queue()).filter((r) => r.recipient_user_id === leaderOf(role).userId)).toHaveLength(before);
    expect(before).toBe(reason === 'already_sent' ? 1 : 0);
  });
  it('says not a send day while the part is open, and part closed once it is not', async () => {
    expect(await says(role, addDays(today, 1))).toBe('not_send_day');
    expect(await says(role, addDays(today, 10))).toBe('part_closed');
  });
});

describe('the pick and its reader', () => {
  const named = (tx: Parameters<Parameters<typeof run>[0]>[0]) => tx.execute(sql`select * from app.onehr_gradeh_progress_left_out_super(${cycleId}::uuid, null::uuid)`);
  it('gives the pick to the super admin only', async () => {
    const hr = { ...await entitledCtx(b, ['hr_admin']), userId: await createAppUser(b.tenantId, null, 'hr_admin') };
    await expect(withTenant(hr, (tx) => gradehProgressPick(tx, b.tenantId, today, NOW))).rejects.toThrow('who gets the Grade H progress emails');
  });
  it('names nobody through the reader to anyone but this tenant’s super admin', async () => {
    await gone(head); await blocked(hod);
    expect((await run(named)).length).toBe(2);
    const hr = { ...await entitledCtx(b, ['hr_admin']), userId: await createAppUser(b.tenantId, null, 'hr_admin') };
    expect([...await withTenant(hr, named)]).toEqual([]);
    const other = await seedBase();
    const theirs: SessionContext = { ...await entitledCtx(other, ['super_admin']), userId: await createAppUser(other.tenantId, null, 'super_admin'), roles: ['super_admin'] };
    expect([...await withTenant(theirs, named)]).toEqual([]);
  });
  it('splits leaders with one reason each, the earlier one winning', () => {
    const leader = (userId: string, more: { stopped?: boolean; days?: string[]; open?: boolean } = {}) =>
      ({ userId, stopped: more.stopped ?? false, days: new Set(more.days ?? ['2031-01-06']), open: () => more.open ?? true });
    const facts = { day: '2031-01-06', at: new Date('2031-01-06T01:00:00Z'), had: new Set(['a']), noted: new Set(['a', 'b', 'c']) };
    const out = chooseGradehProgress([leader('a', { stopped: true }), leader('b', { stopped: true }), leader('c'),
      leader('d', { days: [] }), leader('e', { days: [], open: false }), leader('f')], [{ userId: 'g', reason: 'left' }], facts);
    expect(out.recipients.map((r) => r.userId)).toEqual(['f']);
    expect(out.leftOut.map((p) => `${p.userId} ${p.reason}`)).toEqual(['g left', 'a already_sent', 'b opted_out', 'c other_email_today',
      'd not_send_day', 'e part_closed']);
  });
});

describe('the run, the re-check, the calendar and the day', () => {
  const recheck = (id: string) => run((tx) => recheckGradehProgress(tx, b.tenantId, id, NOW));
  it('queues one email for each leader the pick names, and only once', async () => {
    expect((await sweep()).queued).toBe(2);
    expect((await queue()).map((r) => [r.kind, r.recipient_user_id])).toEqual([[GH_PROG_KIND.buceo, head.userId], [GH_PROG_KIND.hod, hod.userId]]);
    expect((await sweep()).queued).toBe(0);
  });
  it('keeps a queued email while the pick still names its leader, and drops it once it does not', async () => {
    await sweep();
    const [c, h] = await queue();
    expect([await recheck(c!.id), await recheck(h!.id)]).toEqual([true, true]);
    await signStages(); await blocked(head);
    expect([await recheck(c!.id), await recheck(h!.id)]).toEqual([false, false]);
  });
  const counted = async (day: string, now: Date) => {
    const calendar = await emailCalendar(starter, cycleId, now);
    const listed = await emailDay(starter, cycleId, day, now);
    return ROLES.map((role) => {
      const email = `gh_lp_${role}`;
      const row = listed.find((r) => r.email === email);
      return { calendar: calendar.days[day]?.find((e) => e.email === email)?.n ?? 0, day: row?.people ?? 0, optedOut: row?.optedOut ?? 0 };
    });
  };
  const early = new Date(`${today}T08:00:00+08:00`);
  it('shows the same number on the calendar and the day as a run queues', async () => {
    const one = { calendar: 1, day: 1, optedOut: 0 };
    expect(await counted(today, early)).toEqual([one, one]);
    expect(await counted(addDays(today, 3), early)).toEqual([one, one]);
    await optOut(hod, 'leader_progress'); await readyNote('buceo');
    const [h, c] = await counted(today, early);
    expect([h!.calendar, h!.day, c!.calendar, c!.day]).toEqual([0, 0, 0, 0]);
    expect((await sweep()).queued).toBe(0);
  });
});

describe('a part with no opening date', () => {
  const part = { closesAt: '2031-03-20T23:00:00+08:00' };
  const waits = { all: false, last: null };
  it('goes 3 days before the close and on the day when there is no fallback time either', () => {
    expect([...leadDays(part, '', waits, '09:00')].sort()).toEqual(['2031-03-17', '2031-03-20']);
  });
  it('counts from the fallback time when there is one, and drops the days before it', () => {
    expect([...leadDays(part, '2031-03-18 00:00:00', waits, '09:00')].sort()).toEqual(['2031-03-18', '2031-03-20']);
    expect([...leadDays({}, '2031-03-18 00:00:00', waits, '09:00')]).toEqual(['2031-03-18']);
    const done = { all: true, last: new Date('2031-03-10T00:00:00Z') };
    expect([...leadDays(part, '2031-03-18 00:00:00', done, '09:00')].sort()).toEqual(['2031-03-10', '2031-03-17', '2031-03-20']);
    // A first day long passed: only the days counted back from the close are still ahead.
    expect([...leadDays(part, '2031-03-18 00:00:00', { all: true, last: null }, '09:00')].sort()).toEqual(['1970-01-01', '2031-03-17', '2031-03-20']);
  });
  it('has no send day with neither date and no fallback time', () => {
    expect([...leadDays({}, '', waits, '09:00')]).toEqual([]);
  });
  it('is sent on those days', async () => {
    for (const cell of ['gradeh_hod_pot', 'gradeh_hod_perf', 'gradeh_buceo']) {
      await owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, ${`{windows,${cell},opensAt}`}::text[], 'null') where cycle_id = ${cycleId}`);
    }
    for (const role of ROLES) {
      expect(await says(role)).toBe('sent');
      expect(await says(role, addDays(today, 3))).toBe('sent');
      expect(await says(role, addDays(today, 1))).toBe('part_closed');
    }
    expect((await sweep()).queued).toBe(2);
  });
  it('is sent from the fallback day when there is a fallback time', async () => {
    for (const cell of ['gradeh_hod_pot', 'gradeh_hod_perf', 'gradeh_buceo']) {
      await owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, ${`{windows,${cell},opensAt}`}::text[], 'null') where cycle_id = ${cycleId}`);
    }
    for (const key of ['hod_fallback_at', 'bu_fallback_at']) {
      await asStarter(sql`insert into onehr_gradeh_setting(tenant_id,key,value,updated_by)
        values (${b.tenantId},${`${key}@${cycleId}`},${`${addDays(today, 1)} 00:00:00`},${starter.userId})`);
    }
    for (const role of ROLES) {
      // 3 days before the close is before the fallback day, so it is dropped.
      expect(await says(role)).toBe('part_closed');
      expect(await says(role, addDays(today, 1))).toBe('sent');
      expect(await says(role, addDays(today, 3))).toBe('sent');
    }
  });
});
