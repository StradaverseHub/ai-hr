/** Board 40efe4ea — Leave > HR > Application Status: what it lists, what it counts, who each application waits for, and who
 * may read it. Board 46df174c — four statuses, filters with several choices each, and the addresses written before it.
 *
 * One fictional tenant with two companies (test/helpers/outside-approver-fixture.ts). Every application of the first company
 * is made and decided through the real leave services, in one known state each:
 *   no levels; a superior who is no longer set; two levels at the first and at the second; decided by a stand-in; any one of
 *   two people; an HR level; the head of the department; the superior's superior; an approver in the other company; an approver
 *   who has left; approved leave waiting to be cancelled; approved; partly approved; rejected; withdrawn.
 * Expected values are written here, not read back. Row security is not mocked. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { leaveApplicationApprovers, leaveApplicationStatus } from '../core/leave-application-status';
import { cancelOwnLeave, decideLeave, decideLeaveDates } from '../core/leave';
import { ownLeaveApprovalTrails } from '../core/my-leave';
import { ownLeaveRequestList } from '../core/own-leave-screens';
import { APPLICATION_STATUSES, parseApplicationStatusQuery, type ApplicationStatusChoice } from '../lib/leave-application-status';
import { InquiryQueryError, type InquiryParams } from '../lib/leave-inquiry-query';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { MON, addDays, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

let f: OutsideApproverFixture;
let firstHr: SessionContext, secondHr: SessionContext, partner: SessionContext;
let otherLeaveTypeId: string, secondDepartmentId: string;
const people: Record<string, Person> = {};

type Expected = {
  who: string;
  group: 'not_started' | 'in_progress' | 'cancellation' | 'approved' | 'rejected' | 'cancelled';
  /** Approved levels, of how many. */
  levels: [number, number];
  /** [approver type, name], or null for a name when the level names nobody. */
  waitsFor: [string, string | null][];
  partial?: boolean;
};
/** In the order they were applied for, oldest first. */
const EXPECTED = {
  noLevels: { who: 'Nurul Aina', group: 'not_started', levels: [0, 1], waitsFor: [['direct_manager', 'Marcus Manager']] },
  noSuperior: { who: 'Chen Contoh', group: 'not_started', levels: [0, 1], waitsFor: [['direct_manager', null]] },
  firstLevel: { who: 'Nurul Aina', group: 'not_started', levels: [0, 2], waitsFor: [['direct_manager', 'Marcus Manager']] },
  secondLevel: { who: 'Nurul Aina', group: 'in_progress', levels: [1, 2], waitsFor: [['hr_admin', null]] },
  standIn: { who: 'Aina Contoh', group: 'in_progress', levels: [1, 2], waitsFor: [['hr_admin', null]] },
  approved: { who: 'Aina Contoh', group: 'approved', levels: [2, 2], waitsFor: [] },
  rejected: { who: 'Aina Contoh', group: 'rejected', levels: [0, 2], waitsFor: [] },
  withdrawn: { who: 'Aina Contoh', group: 'cancelled', levels: [0, 2], waitsFor: [] },
  anyOne: { who: 'Ben Contoh', group: 'not_started', levels: [0, 1], waitsFor: [['specific_employee', 'Farah Contoh'], ['specific_employee', 'Jason Contoh']] },
  hrLevel: { who: 'Ben Contoh', group: 'not_started', levels: [0, 1], waitsFor: [['hr_admin', null]] },
  unitHead: { who: 'Ben Contoh', group: 'not_started', levels: [0, 1], waitsFor: [['department_head', 'Devi Head']] },
  outside: { who: 'Ben Contoh', group: 'not_started', levels: [0, 1], waitsFor: [['specific_employee', 'Daniel Lim']] },
  left: { who: 'Dara Contoh', group: 'not_started', levels: [0, 1], waitsFor: [['specific_employee', 'Lara Leaver']] },
  cancelling: { who: 'Dara Contoh', group: 'cancellation', levels: [2, 2], waitsFor: [['direct_manager', 'Marcus Manager']] },
  secondUp: { who: 'Dara Contoh', group: 'not_started', levels: [0, 1], waitsFor: [['manager_manager', 'Grace Director']] },
  partial: { who: 'Dara Contoh', group: 'approved', levels: [0, 1], waitsFor: [], partial: true },
} satisfies Record<string, Expected>;
type Case = keyof typeof EXPECTED;
const CASES = Object.keys(EXPECTED) as Case[];
const ids = {} as Record<Case, string>;
let inSecond: string;
const of = (c: Case): Expected => EXPECTED[c];
const nameOf = (id: string) => CASES.find((c) => ids[c] === id) ?? `unexpected ${id}`;
/** Case n was applied for at 00:30 in Malaysia on 2 October 2026 + n days, which is still the day before in UTC. */
const appliedAt = (n: number) => new Date(Date.UTC(2026, 9, 1 + n, 16, 30));
/** The Employee ID of the nth person: Nurul, Marcus, Daniel, Aina, Ben, Chen, Dara, then the approvers. */
const codeOf = (n: number) => `FIC-${100 + n}`;
const appliedDay = (n: number) => addDays('2026-10-02', n);

async function admin(name: string, companyId: string, at: 'first' | 'second', role: 'hr_admin' | 'payroll_partner' = 'hr_admin'): Promise<SessionContext> {
  const who = await f.hire(name, 'hr_admin', at);
  await owner.db.execute(sql`update public.role_assignment set company_id=${companyId}::uuid,role=${role} where app_user_id=${who.ctx.userId}::uuid`);
  return { ...who.ctx, roles: [role], grants: [{ role, companyId }] };
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  f = await outsideApproverFixture();
  firstHr = await admin('Hana First HR', f.b.companyId, 'first');
  secondHr = await admin('Sulaiman Second HR', f.secondCompanyId, 'second');
  partner = await admin('Priya Payroll', f.b.companyId, 'first', 'payroll_partner');
  secondDepartmentId = f.secondDepartmentId;
  for (const [key, name] of Object.entries({ aina: 'Aina Contoh', ben: 'Ben Contoh', chen: 'Chen Contoh', dara: 'Dara Contoh', farah: 'Farah Contoh', jason: 'Jason Contoh',
    devi: 'Devi Head', lara: 'Lara Leaver', siva: 'Siva Standin', grace: 'Grace Director' })) people[key] = await f.hire(name);
  const { aina, ben, chen, dara, farah, jason, devi, lara, siva, grace } = people as Record<string, Person>;
  for (const who of [aina!, ben!, chen!, dara!]) await f.line(who, f.manager);
  await f.line(f.manager, grace!);
  await owner.db.update(schema.department).set({ headEmploymentId: devi!.employmentId }).where(eq(schema.department.id, f.b.deptA));
  const yes = (who: SessionContext, leaveRequestId: string) => decideLeave(who, { leaveRequestId, decision: 'approved' });

  await f.levels(['direct_manager']);
  ids.noLevels = await f.apply(f.nurul, 0);
  ids.noSuperior = await f.apply(chen!, 0);
  await owner.db.update(schema.reportingLine).set({ supersededAt: new Date() }).where(eq(schema.reportingLine.subordinateEmploymentId, chen!.employmentId));

  await f.levels(['direct_manager', 'hr_admin']);
  ids.firstLevel = await f.apply(f.nurul, 1);
  ids.secondLevel = await f.apply(f.nurul, 2);
  await yes(f.manager.ctx, ids.secondLevel);
  ids.standIn = await f.apply(aina!, 0);
  await f.coverFor(f.manager, siva!);
  await yes(siva!.ctx, ids.standIn);
  ids.approved = await f.apply(aina!, 1);
  await yes(f.manager.ctx, ids.approved);
  await yes(f.hr, ids.approved);
  ids.rejected = await f.apply(aina!, 2);
  await decideLeave(f.manager.ctx, { leaveRequestId: ids.rejected, decision: 'rejected', rejectReason: 'Stock count that week' });
  ids.withdrawn = await f.apply(aina!, 3);
  await cancelOwnLeave(aina!.ctx, { leaveRequestId: ids.withdrawn });
  ids.cancelling = await f.apply(dara!, 1);
  await yes(f.manager.ctx, ids.cancelling);
  await yes(f.hr, ids.cancelling);
  await f.cancel(dara!, ids.cancelling, [addDays(MON, 7)]);

  await f.levels([{ ...f.named(farah!), alternates: [f.named(jason!)] }]);
  ids.anyOne = await f.apply(ben!, 0);
  await f.levels(['hr_admin']);
  ids.hrLevel = await f.apply(ben!, 1);
  await f.levels(['department_head']);
  ids.unitHead = await f.apply(ben!, 2);
  await f.levels([f.named(f.daniel)]);
  ids.outside = await f.apply(ben!, 3);
  await f.levels([f.named(lara!)]);
  ids.left = await f.apply(dara!, 0);
  await owner.db.update(schema.employment).set({ terminatedOn: '2026-01-31' }).where(eq(schema.employment.id, lara!.employmentId));
  await f.levels(['manager_manager']);
  ids.secondUp = await f.apply(dara!, 2);

  await f.levels(['direct_manager']);
  await f.dateByDate(true);
  ids.partial = await f.apply(dara!, 3);
  await decideLeaveDates(f.manager.ctx, { leaveRequestId: ids.partial, deciderEmploymentId: f.manager.employmentId, decisions: [0, 1, 2].map((d) => ({ leaveDate: addDays(MON, 21 + d),
    decision: d === 1 ? 'rejected' as const : 'approved' as const, rejectReason: d === 1 ? 'Audit day' : undefined })) });
  await f.dateByDate(false);

  for (const [n, c] of CASES.entries()) await owner.db.update(schema.leaveRequest).set({ createdAt: appliedAt(n) }).where(eq(schema.leaveRequest.id, ids[c]));
  const [row] = await owner.db.insert(schema.leaveRequest).values({ tenantId: f.b.tenantId, employmentId: f.daniel.employmentId, leaveTypeId: f.b.annualLeaveTypeId, startDate: MON,
    endDate: addDays(MON, 1), days: '2', status: 'pending', reason: 'Private to the second company', createdAt: appliedAt(3) }).returning({ id: schema.leaveRequest.id });
  inSecond = row!.id;
  // An Employee ID for everybody, so that naming somebody can be told from naming them with their ID.
  for (const [n, who] of [f.nurul, f.manager, f.daniel, ...Object.values(people)].entries())
    await owner.db.update(schema.employment).set({ employeeCode: codeOf(n) }).where(eq(schema.employment.id, who.employmentId));
  const [type] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'FOTHER', name: 'Fictional Other Leave', paid: true }).returning({ id: schema.leaveType.id });
  otherLeaveTypeId = type!.id;
}, 600_000);
afterAll(closeAll);

const both = () => [f.b.companyId, f.secondCompanyId];
function view(ctx: SessionContext, params: InquiryParams = {}, limit?: number, scope = both()) {
  const query = parseApplicationStatusQuery(params);
  return leaveApplicationStatus(ctx, scope, limit ? { ...query, page: { ...query.page, limit } } : query, 'en');
}
/** Every application, as somebody who presses each of the four boxes reads them. */
async function everyStatus(ctx: SessionContext, params: InquiryParams = {}, scope = both()) {
  const screens = [];
  for (const status of APPLICATION_STATUSES) screens.push(await view(ctx, { ...params, status }, undefined, scope));
  return { companies: screens[0]!.companies, departments: screens[0]!.departments, totals: screens[0]!.totals, rows: screens.flatMap((s) => s.rows), count: screens.reduce((sum, s) => sum + s.read.total.count, 0) };
}
/** The status of the case's application. How far its approval has got makes no difference to it, nor a request to cancel it. */
const statusOf = (c: Case): ApplicationStatusChoice => {
  const { group } = of(c);
  return group === 'not_started' || group === 'in_progress' ? 'pending' : group === 'cancellation' ? 'approved' : group;
};
const exactly = (count: number) => ({ count, capped: false });
/** The four totals that go with these cases. */
const totalsOf = (kept: readonly Case[]) => Object.fromEntries(APPLICATION_STATUSES.map((status) => [status, exactly(kept.filter((c) => statusOf(c) === status).length)]));

describe('what the screen lists', () => {
  it('opens on every application nobody or not everybody has approved, oldest first, with how far it is and who it waits for', async () => {
    const screen = await view(firstHr);
    const pending = CASES.filter((c) => statusOf(c) === 'pending');
    expect(pending.length).toBe(11);
    expect(screen.rows.map((r) => nameOf(r.id))).toEqual(pending);
    expect(new Set(screen.rows.map((r) => r.approvedLevels))).toEqual(new Set([0, 1]));
    for (const row of screen.rows) {
      const c = nameOf(row.id) as Case, want = of(c);
      expect([row.employee, [row.approvedLevels, row.levels], row.approvers.map((a) => [a.kind, a.name]), row.cancelling], c)
        .toEqual([want.who, want.levels, want.waitsFor, false]);
      expect(row.approvers.every((a) => (a.name === null) === (a.code === null)), c).toBe(true);
      expect(row.employeeCode, c).toMatch(/^FIC-10[0-6]$/);
      expect(row).toMatchObject({ company: 'Contoh Retail Sdn Bhd', leaveType: 'Annual Leave', days: 3, durationType: 'full_day' });
      expect(row.department, c).toBeTruthy();
      expect(row.appliedAt.toISOString(), c).toBe(appliedAt(CASES.indexOf(c)).toISOString());
    }
  });

  it.each(APPLICATION_STATUSES)('status %s: exactly its applications, pending ones oldest first and decided ones newest first', async (status) => {
    const { rows } = await view(firstHr, { status });
    const want = CASES.filter((c) => statusOf(c) === status);
    expect(want.length).toBeGreaterThan(0);
    expect(rows.map((r) => nameOf(r.id))).toEqual(status === 'pending' ? want : [...want].reverse());
  });

  it('counts every application once: the four totals are all of them, and the same whichever box is pressed', async () => {
    const { totals, rows, count } = await everyStatus(firstHr);
    expect(totals).toEqual({ pending: exactly(11), approved: exactly(3), rejected: exactly(1), cancelled: exactly(1) });
    expect(rows.map((r) => nameOf(r.id)).sort()).toEqual([...CASES].sort());
    expect(count).toBe(CASES.length);
  });

  it('leave waiting to be cancelled stays under Approved and says who it waits for; the filter lists it alone', async () => {
    const approved = await view(firstHr, { status: 'approved' });
    expect(approved.rows.map((r) => [nameOf(r.id), r.cancelling, r.approvers.map((a) => a.name)])).toEqual([['partial', false, []], ['cancelling', true, ['Marcus Manager']], ['approved', false, []]]);
    // Whatever status stands beside it in the address: it is a choice within Approved.
    for (const params of [{ status: 'approved', cancelling: '1' }, { cancelling: '1' }, { status: 'rejected', cancelling: '1' }]) {
      const only = await view(firstHr, params);
      expect(only.rows.map((r) => nameOf(r.id))).toEqual(['cancelling']);
      // Each total is the number of rows its own box opens: the others open without this filter.
      expect(only.totals).toEqual({ pending: exactly(11), approved: exactly(1), rejected: exactly(1), cancelled: exactly(1) });
      expect(only.read.total).toEqual(exactly(1));
    }
  });

  it('an address from before the four statuses still opens what it can', async () => {
    const list = async (params: InquiryParams) => (await view(firstHr, params)).rows.map((r) => nameOf(r.id));
    const pending = CASES.filter((c) => statusOf(c) === 'pending');
    for (const status of ['waiting', 'not_started', 'in_progress', 'all']) expect(await list({ status }), status).toEqual(pending);
    expect(await list({ status: 'cancellation' })).toEqual(['cancelling']);
    expect(await list({ status: 'waiting', company: f.b.companyId, department: f.b.deptA, type: f.b.annualLeaveTypeId, q: 'nurul' })).toEqual(['noLevels', 'firstLevel', 'secondLevel']);
  });

  it('says so when only some dates were approved', async () => {
    const { rows } = await view(firstHr, { status: 'approved' });
    expect(rows.filter((r) => r.partial).map((r) => nameOf(r.id))).toEqual(['partial']);
  });
});

/** Every filter with the cases it must leave, worked out from EXPECTED alone. */
const waitsFor = (name: string) => (c: Case) => of(c).waitsFor.some(([, who]) => who === name);
const FILTERS: [string, () => InquiryParams, (c: Case, n: number) => boolean][] = [
  ['no filter', () => ({}), () => true],
  ['an employee\'s name, any case', () => ({ q: 'bEN con' }), (c) => of(c).who === 'Ben Contoh'],
  ['an Employee ID', () => ({ q: 'fic-104' }), (c) => of(c).who === 'Ben Contoh'],
  ['a name that is a pattern', () => ({ q: '%' }), () => false],
  ['company', () => ({ company: f.b.companyId }), () => true],
  ['department', () => ({ department: f.b.deptA }), () => true],
  ['a department nobody is in', () => ({ department: f.b.deptB }), () => false],
  ['either of two departments', () => ({ department: [f.b.deptB, f.b.deptA] }), () => true],
  ['leave type', () => ({ type: f.b.annualLeaveTypeId }), () => true],
  ['a leave type nobody applied for', () => ({ type: otherLeaveTypeId }), () => false],
  ['either of two leave types, one of them twice', () => ({ type: [otherLeaveTypeId, f.b.annualLeaveTypeId, otherLeaveTypeId.toUpperCase()] }), () => true],
  ['approver: the direct superior', () => ({ approver: f.manager.employmentId }), waitsFor('Marcus Manager')],
  ['approver: the second of any one', () => ({ approver: people.jason!.employmentId }), waitsFor('Jason Contoh')],
  ['approver: the head of the department', () => ({ approver: people.devi!.employmentId }), waitsFor('Devi Head')],
  ['approver: the superior\'s superior', () => ({ approver: people.grace!.employmentId }), waitsFor('Grace Director')],
  ['approver: somebody in the other company', () => ({ approver: f.daniel.employmentId }), waitsFor('Daniel Lim')],
  ['approver: somebody who has left', () => ({ approver: people.lara!.employmentId }), waitsFor('Lara Leaver')],
  ['approver: a stand-in, who is not the approver', () => ({ approver: people.siva!.employmentId }), () => false],
  ['approver: HR', () => ({ approver: 'role:hr_admin' }), (c) => of(c).waitsFor.some(([kind]) => kind === 'hr_admin')],
  ['approver: Payroll', () => ({ approver: 'role:payroll' }), () => false],
  ['applied on one day, Malaysian time', () => ({ appliedFrom: appliedDay(8), appliedTo: appliedDay(8) }), (_c, n) => n === 8],
  ['applied from', () => ({ appliedFrom: appliedDay(5) }), (_c, n) => n >= 5],
  ['applied to', () => ({ appliedTo: appliedDay(5) }), (_c, n) => n <= 5],
  ['leave that touches the dates', () => ({ from: addDays(MON, 9), to: addDays(MON, 9) }), (c) => ['firstLevel', 'approved', 'hrLevel', 'cancelling'].includes(c)],
  ['several together', () => ({ q: 'nurul', approver: f.manager.employmentId, appliedFrom: appliedDay(1) }), (c, n) => of(c).who === 'Nurul Aina' && waitsFor('Marcus Manager')(c) && n >= 1],
];

describe('the totals equal the list under each filter', () => {
  it.each(FILTERS)('%s', async (_name, params, keep) => {
    const kept = CASES.filter((c, n) => keep(c, n));
    for (const status of APPLICATION_STATUSES) {
      const screen = await view(firstHr, { ...params(), status });
      const want = kept.filter((c) => statusOf(c) === status);
      expect(screen.rows.map((r) => nameOf(r.id)).sort(), status).toEqual([...want].sort());
      expect(screen.read.total, status).toEqual(exactly(want.length));
      // The four totals follow every filter except the status, so they are the same whichever is chosen.
      expect(screen.totals, status).toEqual(totalsOf(kept));
    }
  }, 120_000);

  it('the filters are not all alike: several leave some pending applications and not others', () => {
    const pending = CASES.filter((c) => statusOf(c) === 'pending');
    const partly = FILTERS.filter(([, , keep]) => { const n = CASES.filter((c, i) => keep(c, i) && statusOf(c) === 'pending').length; return n > 0 && n < pending.length; });
    expect(partly.length).toBeGreaterThan(10);
  });

  it('pages forwards, backwards and to the end without missing or repeating an application', async () => {
    for (const params of [{}, { status: 'approved' }, { approver: f.manager.employmentId }] as InquiryParams[]) {
      const whole = (await view(firstHr, params)).rows.map((r) => r.id);
      const seen: string[] = [];
      let after: string | undefined, page = 0;
      do {
        const screen = await view(firstHr, { ...params, ...(after ? { after, page: String(page) } : {}) }, 2);
        expect(screen.read.hasPrev).toBe(seen.length > 0);
        expect(screen.read.total.count).toBe(whole.length);
        if (seen.length) {
          const back = await view(firstHr, { ...params, before: screen.rows[0]!.id }, 2);
          expect(back.rows.map((r) => r.id)).toEqual(seen.slice(-2));
        }
        seen.push(...screen.rows.map((r) => r.id));
        after = screen.read.hasNext ? screen.rows.at(-1)!.id : undefined;
        page += 1;
      } while (after && page < 20);
      expect(seen).toEqual(whole);
      expect((await view(firstHr, { ...params, last: '1' }, 2)).rows.map((r) => r.id)).toEqual(whole.slice(-2));
    }
    // An address whose row is gone opens the first page.
    const lost = await view(firstHr, { after: randomUUID() }, 2);
    expect([lost.read.anchorFound, lost.rows.map((r) => nameOf(r.id))]).toEqual([false, ['noLevels', 'noSuperior']]);
  });
});

describe('who may read it', () => {
  it('HR of one company never sees the other company\'s application: list, totals, filters, address or panel', async () => {
    const all = await everyStatus(firstHr);
    expect(all.companies.map((c) => c.id)).toEqual([f.b.companyId]);
    expect(all.rows.map((r) => r.id)).not.toContain(inSecond);
    expect(all.departments.map((d) => d.id)).not.toContain(secondDepartmentId);
    expect((await everyStatus(firstHr, { q: 'Daniel' })).count).toBe(0);
    // The panel of an application outside the companies, and of one that does not exist, read alike: nothing.
    for (const request of [inSecond, randomUUID()]) expect((await view(firstHr, { request })).details).toBeNull();
    expect(JSON.stringify([all, await view(firstHr, { request: inSecond })])).not.toContain('Private to the second company');
    for (const params of [{ company: f.secondCompanyId }, { department: secondDepartmentId }, { type: randomUUID() }, { company: randomUUID() }] as InquiryParams[])
      await expect(view(firstHr, params)).rejects.toBeInstanceOf(InquiryQueryError);
  });

  it('a forged address: one id from outside among allowed ones refuses the whole list, in every status', async () => {
    const own = { company: f.b.companyId, department: f.b.deptA, type: f.b.annualLeaveTypeId };
    const outside = { company: [f.secondCompanyId, randomUUID()], department: [secondDepartmentId, randomUUID()], type: [randomUUID()] };
    for (const key of ['company', 'department', 'type'] as const) {
      expect((await view(firstHr, { [key]: [own[key], own[key]] })).read.total.count, key).toBe(11);
      for (const id of outside[key]) for (const list of [[own[key], id], [id, own[key]], [id]]) for (const status of ['pending', 'approved'])
        await expect(view(firstHr, { [key]: list, status, request: inSecond }), `${key} ${list.indexOf(id)} of ${list.length}`).rejects.toBeInstanceOf(InquiryQueryError);
    }
    // The companies chosen in the header are the most a group administrator can choose here as well.
    await expect(view(f.hr, { company: [f.secondCompanyId, f.b.companyId] }, undefined, [f.secondCompanyId])).rejects.toBeInstanceOf(InquiryQueryError);
    await expect(view(f.hr, { department: [secondDepartmentId, f.b.deptA] }, undefined, [f.secondCompanyId])).rejects.toBeInstanceOf(InquiryQueryError);
  });

  it('and the other way round: the second company\'s HR sees its own application and nobody of the first', async () => {
    const screen = await everyStatus(secondHr);
    expect(screen.rows.map((r) => r.id)).toEqual([inSecond]);
    expect(screen.totals).toEqual({ pending: exactly(1), approved: exactly(0), rejected: exactly(0), cancelled: exactly(0) });
    for (const c of CASES) expect((await view(secondHr, { request: ids[c] })).details, c).toBeNull();
    // Marcus holds applications in the first company; asking for them from the second finds none, and does not name him.
    const asked = await view(secondHr, { approver: f.manager.employmentId });
    expect([asked.rows, asked.read.total.count, asked.approverName]).toEqual([[], 0, null]);
    expect(await leaveApplicationApprovers(secondHr, both())).toEqual({ people: [], more: false });
  });

  it('a group administrator sees both companies, and only the ones chosen in the header', async () => {
    expect((await view(f.hr)).read.total.count).toBe(12);
    const one = await everyStatus(f.hr, {}, [f.secondCompanyId]);
    expect(one.rows.map((r) => r.id)).toEqual([inSecond]);
    // Several companies and departments at once: together, each alone, and the ones that do not go together.
    const count = async (params: InquiryParams) => (await view(f.hr, params)).read.total.count;
    expect(await count({ company: both() })).toBe(12);
    expect([await count({ company: f.b.companyId }), await count({ company: f.secondCompanyId })]).toEqual([11, 1]);
    expect([await count({ department: [f.b.deptA, secondDepartmentId] }), await count({ department: secondDepartmentId }), await count({ company: f.b.companyId, department: secondDepartmentId })]).toEqual([12, 1, 0]);
    expect((await view(f.hr, { request: ids.noLevels }, undefined, [f.secondCompanyId])).details).toBeNull();
    const none = await view(f.hr, { request: ids.noLevels }, undefined, []);
    expect([none.companies, none.rows, none.details, none.totals.pending.count]).toEqual([[], [], null, 0]);
    expect(await leaveApplicationApprovers(f.hr, [])).toEqual({ people: [], more: false });
  });

  it('refuses an employee, a manager, a payroll partner and a role the login does not hold', async () => {
    const forged: SessionContext = { ...f.nurul.ctx, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] };
    const callers: [string, SessionContext][] = [['employee', f.nurul.ctx], ['manager', f.manager.ctx], ['payroll partner', partner], ['forged role', forged]];
    for (const [who, ctx] of callers) {
      await expect(view(ctx), who).rejects.toBeInstanceOf(InquiryQueryError);
      await expect(view(ctx, { request: ids.noLevels }), who).rejects.toBeInstanceOf(InquiryQueryError);
      await expect(leaveApplicationApprovers(ctx, both()), who).rejects.toBeInstanceOf(InquiryQueryError);
    }
  });

  it('another customer\'s HR administrator reads nothing of this one, by the companies or by the application', async () => {
    const elsewhere = adminCtx(await seedBase());
    const screen = await view(elsewhere, { request: ids.noLevels });
    expect([screen.companies, screen.rows, screen.details, screen.totals.pending.count]).toEqual([[], [], null, 0]);
    expect(await leaveApplicationApprovers(elsewhere, both())).toEqual({ people: [], more: false });
  });

  it('the approvers to choose from are the people something waits for, and nobody else', async () => {
    const { people: offered, more } = await leaveApplicationApprovers(firstHr, both());
    expect([offered.map((p) => p.name), more]).toEqual([['Daniel Lim', 'Devi Head', 'Farah Contoh', 'Grace Director', 'Jason Contoh', 'Lara Leaver', 'Marcus Manager'], false]);
    expect(offered.find((p) => p.name === 'Marcus Manager')).toMatchObject({ id: f.manager.employmentId, code: 'FIC-101' });
    // The chosen one is named on the filter, also somebody of the other company.
    expect((await view(firstHr, { approver: f.daniel.employmentId })).approverName).toBe('Daniel Lim');
  });
});

describe('the employee and HR read the same thing', () => {
  it('the same status and the same current approver, for every application', async () => {
    const who: Record<string, Person> = { 'Nurul Aina': f.nurul, 'Aina Contoh': people.aina!, 'Ben Contoh': people.ben!, 'Chen Contoh': people.chen!, 'Dara Contoh': people.dara! };
    const hr = new Map((await everyStatus(firstHr)).rows.map((r) => [r.id, r]));
    const compared: string[] = [];
    for (const person of Object.values(who)) {
      const own = await ownLeaveRequestList(person.ctx, { status: null, leaveTypeIds: [], oldestFirst: true, locale: 'en' });
      const trails = await ownLeaveApprovalTrails(person.ctx, own.rows.map((r) => r.id));
      for (const mine of own.rows) {
        const c = nameOf(mine.id), row = hr.get(mine.id)!, trail = trails.get(mine.id)!;
        expect([row.status, row.cancelling], c).toEqual([mine.status, mine.status === 'approved' && mine.pendingCancellationId != null]);
        if (mine.status === 'pending') {
          const step = trail.steps.find((s) => s.status === 'pending');
          const names = step ? [step.approverName, ...step.alternateNames].filter((n): n is string => !!n) : trail.singleLevelApproverName ? [trail.singleLevelApproverName] : [];
          expect(row.approvers.flatMap((a) => a.name ?? []).sort(), c).toEqual(names.sort());
          if (step) expect(row.approvers[0]!.kind, c).toBe(step.kind);
          expect(row.approvedLevels, c).toBe(trail.steps.filter((s) => s.status === 'approved').length);
        }
        compared.push(c);
      }
    }
    expect(compared.sort()).toEqual([...CASES].sort());
  });
});

describe('the panel', () => {
  const open = async (c: Case) => { const { details } = await view(firstHr, { request: ids[c] }); expect(details?.row.id, c).toBe(ids[c]); return details!; };

  it('opens an application whatever the list shows, with its reason, and every level in order', async () => {
    const first = await open('firstLevel');
    expect(first).toMatchObject({ reason: 'My cousin\'s wedding', documentName: null, originKnown: true, submittedByName: null, decision: null, rejection: null, cancellation: null, cancelled: null });
    expect(first.submittedAt?.toISOString()).toBe(appliedAt(CASES.indexOf('firstLevel')).toISOString());
    expect(first.approval.map((l) => [l.kind, l.status, l.approvers.map((a) => a.name)])).toEqual([['direct_manager', 'pending', ['Marcus Manager']], ['hr_admin', 'pending', [null]]]);
    const second = await open('secondLevel');
    expect(second.approval.map((l) => [l.kind, l.status, l.decidedByName])).toEqual([['direct_manager', 'approved', 'Marcus Manager'], ['hr_admin', 'pending', null]]);
    expect(second.approval[0]!.decidedAt).toBeInstanceOf(Date);
    const filtered = await view(firstHr, { status: 'rejected', request: ids.firstLevel });
    expect([filtered.rows.map((r) => nameOf(r.id)), filtered.details?.row.id]).toEqual([['rejected'], ids.firstLevel]);
  });

  it('names a stand-in and whose level it was, somebody in the other company, and a superior who is not set', async () => {
    expect((await open('standIn')).approval[0]).toMatchObject({ kind: 'direct_manager', status: 'approved', decidedByName: 'Siva Standin', actingMode: 'delegate' });
    expect((await open('outside')).approval).toMatchObject([{ kind: 'specific_employee', approvers: [{ kind: 'specific_employee', name: 'Daniel Lim' }] }]);
    expect((await open('left')).approval).toMatchObject([{ approvers: [{ name: 'Lara Leaver' }] }]);
    expect((await open('noLevels')).approval).toMatchObject([{ kind: 'direct_manager', status: 'pending', approvers: [{ name: 'Marcus Manager' }] }]);
    expect((await open('noSuperior')).approval).toMatchObject([{ kind: 'direct_manager', status: 'pending', approvers: [{ kind: 'direct_manager', name: null }] }]);
  });

  it('shows the cancellation that waits, the reason of a rejection, the dates of a partial approval and who withdrew', async () => {
    const cancelling = await open('cancelling');
    expect(cancelling.approval.map((l) => l.status)).toEqual(['approved', 'approved']);
    expect(cancelling.cancellation).toMatchObject({ reason: 'The wedding moved', dates: [addDays(MON, 7)] });
    expect(cancelling.cancellation!.levels.map((l) => [l.kind, l.status, l.approvers.map((a) => a.name)])).toEqual([['direct_manager', 'pending', ['Marcus Manager']], ['hr_admin', 'pending', [null]]]);
    const rejected = await open('rejected');
    expect(rejected.rejection?.reason).toBe('Stock count that week');
    expect(rejected.approval[0]).toMatchObject({ status: 'rejected', decidedByName: 'Marcus Manager' });
    const partial = await open('partial');
    expect(partial.perDateOutcome).toMatchObject({ approved: [addDays(MON, 21), addDays(MON, 23)], rejected: [{ date: addDays(MON, 22), reason: 'Audit day' }] });
    expect(partial.decision).toMatchObject({ decidedByName: 'Marcus Manager' });
    const withdrawn = await open('withdrawn');
    expect(withdrawn.cancelled).toMatchObject({ automatic: false, byName: 'Aina Contoh', requestedAt: null });
    expect(withdrawn.cancelled!.at).toBeInstanceOf(Date);
  });
});

it('reading the whole screen, the panel and the approvers writes nothing', async () => {
  const state = async () => (await owner.client<{ state: string }[]>`select concat_ws('|',(select count(*) from domain_event),(select md5(string_agg(r::text,',' order by r.id)) from leave_request r),
    (select md5(string_agg(s::text,',' order by s.id)) from leave_approval_step s),(select md5(string_agg(c::text,',' order by c.id)) from leave_cancellation_request c),
    (select md5(string_agg(l::text,',' order by l.id)) from leave_ledger l)) as state`)[0]!.state;
  const before = await state();
  for (const status of APPLICATION_STATUSES) await view(firstHr, { status, request: ids.cancelling, approver: f.manager.employmentId });
  await leaveApplicationApprovers(firstHr, both());
  expect(await state()).toBe(before);
});
