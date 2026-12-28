/** Board ff39792c — Leave > Leave Calendar: who sees whom, with row security on.
 *
 * Everybody below is on approved leave on one day, so what a person sees is a list of names. For each of them the scope rule alone, the month,
 * its count, the week, the List and its count, the day panel, the employee search, the leave types offered, and a leave or an employee typed into the
 * address give the SAME answer:
 *  - an employee: themselves; - a manager: the people below them, directly or through others; - a team lead with one report: that one, and not the rest of
 *    their department, which row security does let them read (D1); - a recorded head with a report: the department and the ones below it;
 *    - a recorded head WITHOUT a report: themselves, because row security shows them nobody else today and this page gives no new access;
 *    - HR of one company, and of the group; - a person who is HR in one company and a manager in another; - a stand-in: themselves.
 *  - What is outside reads as nothing, the same as what does not exist, also when it is typed.
 * All names are invented. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { leaveCalendarPeople, leaveCalendarScope } from '../core/leave-calendar';
import { LEAVE_CALENDAR_SEARCH_ROWS } from '../lib/leave-calendar';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { companiesOf, dayPanelOf, groupHr, leaveTypeOf, screenOf, setHead, storeLeave } from './helpers/leave-calendar-fixture';
import { outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

const DAY = '2027-01-13';
let f: OutsideApproverFixture;
const who: Record<string, Person> = {}, leave: Record<string, string> = {};
let hrFirst: SessionContext, hrSecondAndLead: SessionContext, group: SessionContext;
let ownType: string;

/** Everybody in the first company and in the second. `Operations Head` heads Operations, `Sub Operations` is below it, and only `Operations One`
 * reports to them. `Director Head` heads Projects, where nobody reports to them. */
const FIRST = ['Top Manager', 'Mid Manager', 'Worker One', 'Worker Two', 'Team Lead', 'Lead Report', 'Finance Colleague', 'Operations Head', 'Operations One', 'Operations Two', 'Sub Operations One', 'Director Head', 'Projects One', 'Stand In', 'Covered Manager', 'Covered Report', 'Plain Employee', 'Dual Role', 'Fiona First HR'];
const SECOND = ['Second One', 'Second Two'];

beforeAll(async () => {
  await migrateTestDb(); await resetDb();
  f = await outsideApproverFixture();
  // The fixture's own people are not part of the story.
  const [below] = await owner.db.insert(schema.department).values({ tenantId: f.b.tenantId, companyId: f.b.companyId, name: 'Sub Operations', parentDepartmentId: f.b.deptB }).returning({ id: schema.department.id });
  const [other] = await owner.db.insert(schema.department).values({ tenantId: f.b.tenantId, companyId: f.b.companyId, name: 'Projects' }).returning({ id: schema.department.id });
  const at: Record<string, string> = { 'Operations Head': f.b.deptB, 'Operations One': f.b.deptB, 'Operations Two': f.b.deptB, 'Sub Operations One': below!.id, 'Projects One': other!.id };
  for (const name of [...FIRST, ...SECOND]) {
    who[name] = await f.hire(name, /Manager|Lead$|Head|Dual/.test(name) ? 'manager' : name.endsWith('HR') ? 'hr_admin' : 'employee', SECOND.includes(name) ? 'second' : 'first');
    if (at[name]) await owner.db.update(schema.assignment).set({ departmentId: at[name] }).where(eq(schema.assignment.employmentId, who[name].employmentId));
    leave[name] = await storeLeave(f.b, who[name], DAY);
  }
  await f.line(who['Mid Manager']!, who['Top Manager']!);
  await f.line(who['Worker One']!, who['Mid Manager']!);
  await f.line(who['Worker Two']!, who['Mid Manager']!);
  await f.line(who['Lead Report']!, who['Team Lead']!);
  await f.line(who['Covered Report']!, who['Covered Manager']!);
  await f.line(who['Operations One']!, who['Operations Head']!);
  await f.coverFor(who['Covered Manager']!, who['Stand In']!);
  await setHead(f.b.deptB, who['Operations Head']!);
  await setHead(other!.id, who['Director Head']!);
  // Finance has a leave type nobody else uses, for what the filter offers.
  ownType = await leaveTypeOf(f.b, 'SECRET', 'Confidential Leave');
  await storeLeave(f.b, who['Finance Colleague']!, '2027-01-20', '2027-01-20', { leaveTypeId: ownType });

  const role = async (name: string, companyId: string) => {
    const p = who[name]!;
    await owner.db.execute(sql`update public.role_assignment set company_id=${companyId}::uuid,role='hr_admin' where app_user_id=${p.ctx.userId}::uuid`);
    return { ...p.ctx, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId }] } as SessionContext;
  };
  hrFirst = await role('Fiona First HR', f.b.companyId);
  // HR of the second company, who works in the first one and leads somebody there.
  hrSecondAndLead = await role('Dual Role', f.secondCompanyId);
  await f.line(who['Finance Colleague']!, who['Dual Role']!);
  group = groupHr(f);
}, 600_000);
afterAll(closeAll);

const manager = (name: string) => ({ ...who[name]!.ctx });
/** Whom each person sees, themselves included. */
const CASES: [string, () => SessionContext, string[]][] = [
  ['an employee sees only their own', () => manager('Plain Employee'), ['Plain Employee']],
  ['a manager sees both tiers below them', () => manager('Top Manager'), ['Top Manager', 'Mid Manager', 'Worker One', 'Worker Two']],
  ['the manager in the middle sees down, not up', () => manager('Mid Manager'), ['Mid Manager', 'Worker One', 'Worker Two']],
  ['a team lead with one report sees that one, not the rest of the department', () => manager('Team Lead'), ['Team Lead', 'Lead Report']],
  ['a recorded head with a report sees the whole department and the one below it', () => manager('Operations Head'), ['Operations Head', 'Operations One', 'Operations Two', 'Sub Operations One']],
  ['a recorded head without a report sees only their own', () => manager('Director Head'), ['Director Head']],
  ['a stand-in sees only their own', () => manager('Stand In'), ['Stand In']],
  ['HR of one company sees that company', () => hrFirst, FIRST],
  ['HR of the group sees every company', () => group, [...FIRST, ...SECOND]],
];

const sorted = (names: readonly string[]) => [...names].sort();
const codeOf = (names: readonly string[]) => names.map((n) => who[n]!.employmentId).sort();
/** The people of the fixture itself (Nurul, Marcus, Daniel) have no leave; the scope still holds them. */
const known = (ids: readonly string[]) => { const ours = new Set(Object.values(who).map((p) => p.employmentId)); return ids.filter((id) => ours.has(id)).sort(); };

/** Every way the page can be asked, for one person. */
async function sees(ctx: SessionContext, names: string[], chosen?: readonly string[]) {
  const companies = await companiesOf(ctx, chosen);
  expect(known(await leaveCalendarScope(ctx, companies)), 'the scope rule').toEqual(codeOf(names));
  const month = await screenOf(ctx, {}, chosen), day = month.days!.find((d) => d.day === DAY)!;
  expect(day.total, 'the count of the day').toBe(names.length);
  expect(day.shown.map((p) => p.name), 'the first three of the day').toEqual(sorted(names).slice(0, 3));
  const list = (await screenOf(ctx, { from: DAY, to: DAY, size: '100' }, chosen)).list!;
  expect(list.rows.map((r) => r.name), 'the List').toEqual(sorted(names));
  expect(list.read.total, 'the count of the List').toEqual({ count: names.length, capped: false });
  expect(await dayPanelOf(ctx, DAY, {}, chosen), 'the day panel').toEqual({ names: sorted(names), total: names.length });
  for (const [name, id] of Object.entries(leave)) {
    const { details } = await screenOf(ctx, { leave: id }, chosen);
    expect(details?.name ?? null, `the typed address of ${name}'s leave`).toBe(names.includes(name) ? name : null);
  }
  expect(month.seesOthers).toBe(names.length > 1);
  const week = (await screenOf(ctx, { view: 'week' }, chosen)).days!;
  expect([week.length, week.find((d) => d.day === DAY)!.total], 'the week').toEqual([7, names.length]);
  // The employee search: with nothing typed the first ones, by name and by Employee ID only the ones in scope; and the same for a typed employee.
  const first = await leaveCalendarPeople(ctx, companies, ''), others = first.people.filter((p) => who[p.name]);
  expect(first.people.length).toBeLessThanOrEqual(LEAVE_CALENDAR_SEARCH_ROWS);
  for (const p of others) expect(names, 'the search with nothing typed').toContain(p.name);
  if (names.length < LEAVE_CALENDAR_SEARCH_ROWS - 3) expect(sorted(others.map((p) => p.name))).toEqual(sorted(names));
  for (const [name, person] of Object.entries(who)) {
    const found = (await leaveCalendarPeople(ctx, companies, name.toUpperCase())).people;
    // "Operations One" is a part of "Sub Operations One" too.
    expect(found.map((p) => p.name), `the search for ${name}`).toEqual(sorted(names.filter((n) => n.includes(name))));
    expect(found.some((p) => p.id === person.employmentId)).toBe(names.includes(name));
    const typed = await screenOf(ctx, { people: person.employmentId, day: DAY }, chosen);
    expect([typed.unavailable, typed.people.map((p) => p.name), typed.dayPanel?.rows.map((r) => r.name) ?? null], `${name} typed into the address`)
      .toEqual(names.includes(name) ? [false, [name], [name]] : [true, [], null]);
  }
}

describe('who sees whom', () => {
  it.each(CASES)('%s: month, list, counts, day panel and typed address', async (_title, ctx, names) => { await sees(ctx(), names); }, 180_000);

  it('the rest of the department IS readable for a team lead by row security, so the narrowing is the calendar\'s own (D1)', async () => {
    const readable = await withTenant(manager('Team Lead'), async (tx) => (await tx.execute<{ id: string }>(sql`select e.id from employment e`)).map((r) => r.id));
    expect(readable).toContain(who['Lead Report']!.employmentId);
    const calendar = await leaveCalendarScope(manager('Team Lead'), await companiesOf(manager('Team Lead')));
    for (const id of calendar) expect(readable, 'never wider than row security').toContain(id);
    expect(readable, 'the premise: the department is readable').toContain(who['Finance Colleague']!.employmentId);
    expect(calendar).not.toContain(who['Finance Colleague']!.employmentId);
  });

  it('a recorded head without a report cannot read the department today, so the calendar shows it to them no sooner', async () => {
    const readable = await withTenant(manager('Director Head'), async (tx) => (await tx.execute<{ id: string }>(sql`select e.id from employment e`)).map((r) => r.id));
    expect(readable).toEqual([who['Director Head']!.employmentId]);
  });

  it('a person with two roles sees the company they are HR of and the people who report to them in the other one', async () => {
    await sees(hrSecondAndLead, [...SECOND, 'Dual Role', 'Finance Colleague']);
    // The header narrows both parts: with only the second company chosen, their own and their report's leave in the first is left out.
    await sees(hrSecondAndLead, SECOND, [f.secondCompanyId]);
  }, 180_000);

  it('the companies chosen in the header narrow HR, and a choice outside the role adds nothing', async () => {
    await sees(group, SECOND, [f.secondCompanyId]);
    const ids = await leaveCalendarScope(hrFirst, { allowedIds: [f.b.companyId, f.secondCompanyId], scopeIds: [f.b.companyId, f.secondCompanyId] });
    for (const name of SECOND) expect(ids).not.toContain(who[name]!.employmentId);
  }, 180_000);
});

describe('what is outside reads as nothing', () => {
  it('the leave types offered are the ones of leave the person can see; HR is offered all of them', async () => {
    const codes = async (ctx: SessionContext) => (await screenOf(ctx)).leaveTypes.map((t) => t.code).sort();
    expect(await codes(manager('Plain Employee'))).toEqual(['ANNUAL']);
    expect(await codes(manager('Team Lead'))).toEqual(['ANNUAL']);
    expect(await codes(hrFirst)).toEqual(expect.arrayContaining(['ANNUAL', 'SECRET']));
  });

  it('a typed leave type outside them, and one that does not exist, get the same answer and no rows', async () => {
    for (const type of [ownType, randomUUID()]) for (const view of [{}, { view: 'list' }] as Record<string, string>[]) {
      const screen = await screenOf(manager('Team Lead'), { ...view, type, day: DAY });
      expect([screen.unavailable, screen.days ?? [], screen.list?.rows ?? [], screen.dayPanel]).toEqual([true, [], [], null]);
      expect(screen.leaveTypes.map((t) => t.id)).not.toContain(type);
    }
  });

  it('one person outside among the chosen ones refuses the whole choice, and says neither who nor how many', async () => {
    const inside = who['Lead Report']!.employmentId;
    for (const outside of [who['Finance Colleague']!.employmentId, randomUUID()]) {
      const screen = await screenOf(manager('Team Lead'), { people: `${inside},${outside}` });
      expect([screen.unavailable, screen.days, screen.people.map((p) => p.name)]).toEqual([true, [], ['Lead Report']]);
    }
  });

  it('company, department and team are HR\'s: anybody else who types one gets nothing, and HR nothing outside their companies', async () => {
    await owner.db.update(schema.employment).set({ orgTeam: 'Night' }).where(eq(schema.employment.id, who['Second One']!.employmentId));
    await owner.db.update(schema.employment).set({ orgTeam: 'Day' }).where(eq(schema.employment.id, who['Worker One']!.employmentId));
    const typed = async (ctx: SessionContext, params: Record<string, string>, chosen?: readonly string[]) => { const s = await screenOf(ctx, params, chosen); return s.unavailable ? 'nothing' : s.days!.find((d) => d.day === DAY)!.total; };
    for (const params of [{ company: f.b.companyId }, { department: f.b.deptB }, { team: 'Day' }] as Record<string, string>[]) {
      expect(await typed(manager('Top Manager'), params), JSON.stringify(params)).toBe('nothing');
      expect((await screenOf(manager('Top Manager'), params)).organisation).toBeNull();
    }
    expect([await typed(hrFirst, { company: f.secondCompanyId }), await typed(hrFirst, { department: f.secondDepartmentId }), await typed(hrFirst, { team: 'Night' }), await typed(hrFirst, { team: 'day' }), await typed(hrFirst, { company: randomUUID() })]).toEqual(Array(5).fill('nothing'));
    expect([await typed(hrFirst, { company: f.b.companyId }), await typed(hrFirst, { team: 'Day' }), await typed(group, { team: 'Night' }), await typed(group, { company: f.secondCompanyId })]).toEqual([FIRST.length, 1, 1, SECOND.length]);
    // What the header leaves out cannot be chosen below it.
    expect(await typed(group, { company: f.b.companyId }, [f.secondCompanyId])).toBe('nothing');
    const offered = (await screenOf(hrFirst)).organisation!;
    expect([offered.companies.map((c) => c.id), offered.departments.map((d) => d.id).includes(f.secondDepartmentId), offered.teams]).toEqual([[f.b.companyId], false, ['Day']]);
    expect((await screenOf(group)).organisation!.teams).toEqual(['Day', 'Night']);
  }, 120_000);

  it('a typed leave that does not exist, and one of another person, get the same answer', async () => {
    const answers = await Promise.all([randomUUID(), leave['Worker One']!].map(async (id) => (await screenOf(manager('Plain Employee'), { leave: id })).details));
    expect(answers).toEqual([null, null]);
  });

  it('a session that names another person, or nobody, sees no leave at all', async () => {
    for (const personId of [who['Worker One']!.personId, undefined]) {
      const forged = { ...manager('Plain Employee'), personId };
      const { list, days, seesOthers, leaveTypes } = await screenOf(forged, { from: DAY, to: DAY }).then(async (l) => ({ ...l, days: (await screenOf(forged)).days! }));
      expect([list!.rows, days.reduce((n, d) => n + d.total, 0), seesOthers, leaveTypes]).toEqual([[], 0, false, []]);
    }
  });

  it('a page that starts after somebody else\'s row starts at the first row', async () => {
    const { list } = await screenOf(manager('Plain Employee'), { view: 'list', after: leave['Worker One']!, page: '1' });
    expect([list!.rows.map((r) => r.name), list!.read.anchorFound]).toEqual([['Plain Employee'], false]);
    const { dayPanel } = await screenOf(manager('Plain Employee'), { day: DAY, dayAfter: who['Worker One']!.personId, dayPage: '1' });
    expect([dayPanel!.rows.map((r) => r.name), dayPanel!.read.anchorFound]).toEqual([['Plain Employee'], false]);
  });

  it('a person moved to a department later is not there yet, and a line that ended is not followed', async () => {
    const mover = await f.hire('Future Mover');
    await storeLeave(f.b, mover, DAY);
    await owner.db.update(schema.assignment).set({ departmentId: f.b.deptB, validFrom: '2999-01-01' }).where(eq(schema.assignment.employmentId, mover.employmentId));
    const readable = await withTenant(manager('Operations Head'), async (tx) => (await tx.execute<{ id: string }>(sql`select e.id from employment e`)).map((r) => r.id));
    expect(readable, 'row security shows them already').toContain(mover.employmentId);
    expect(await leaveCalendarScope(manager('Operations Head'), await companiesOf(manager('Operations Head')))).not.toContain(mover.employmentId);
    const past = await f.hire('Past Report');
    await f.line(past, who['Team Lead']!);
    await owner.db.update(schema.reportingLine).set({ validTo: '2024-02-01' }).where(eq(schema.reportingLine.subordinateEmploymentId, past.employmentId));
    expect(await leaveCalendarScope(manager('Team Lead'), await companiesOf(manager('Team Lead')))).not.toContain(past.employmentId);
  });
});
