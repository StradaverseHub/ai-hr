/** Board 40efe4ea on board bf9cab9e (migration 10830) — Leave > HR > Application Status when a level asks the second, third,
 * fourth or fifth person above the employee.
 *
 * Two lines of five people above employees of the first company: in one every superior works there too, in the other the second
 * to the fifth work only in the second company, whose people the first company's HR cannot read. On each line one application
 * and one request to cancel approved leave wait at each of the levels 2 to 5: sixteen cases, whose superior is written here.
 *
 *  - The list, the panel, the Current approver filter and app.leave_request_approver_names (10840) give the same person.
 *  - The people between, and everybody else on the line, are named nowhere.
 *  - HR of the other company, an employee, a manager, the superior asked and a payroll partner get no name.
 *  - A line that runs in a circle, a superior who is no longer there and two current superiors at the first level.
 *
 * All names are invented. Row security is not mocked. */
import { readFileSync } from 'node:fs';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { uuidArrayParam } from '../db/sql-arrays';
import { leaveApplicationApprovers, leaveApplicationStatus } from '../core/leave-application-status';
import { decideLeave } from '../core/leave';
import { ownLeaveApprovalTrails } from '../core/my-leave';
import { parseApplicationStatusQuery } from '../lib/leave-application-status';
import { SUPERIOR_LEVEL_KINDS } from '../lib/leave-approval-kinds';
import { InquiryQueryError } from '../lib/leave-inquiry-query';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { MON, addDays, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { restorePreOrgRootReportingLines } from './helpers/pre-org-root-reporting-fixture';

const LINES = {
  same: { applicant: 'Salma Applicant', canceller: 'Sam Canceller', above: ['Sara First', 'Siti Second', 'Sofia Third', 'Suresh Fourth', 'Sunil Fifth'] },
  other: { applicant: 'Olga Applicant', canceller: 'Osman Canceller', above: ['Otto First', 'Omar Second', 'Ong Third', 'Oscar Fourth', 'Olive Fifth'] },
} as const;
type Line = keyof typeof LINES;
type Waits = 'application' | 'cancellation';
const DEPTHS = [2, 3, 4, 5] as const;
const CASES = (['same', 'other'] as const).flatMap((line) => (['application', 'cancellation'] as const).flatMap((waits) => DEPTHS.map((depth) => ({ line, waits, depth }))));
const label = (c: (typeof CASES)[number]) => `${c.waits} at level ${c.depth}, superior in the ${c.line === 'same' ? 'same' : 'other'} company`;
const EACH = CASES.map((c) => [label(c), c] as const);

let f: OutsideApproverFixture;
let firstHr: SessionContext, secondHr: SessionContext, partner: SessionContext;
const who: Record<string, Person> = {}, code: Record<string, string> = {}, ids: Record<string, string> = {};
const superior = (line: Line, depth: number) => LINES[line].above[depth - 1]!;
const idOf = (c: { line: Line; waits: Waits; depth: number }) => ids[label(c as (typeof CASES)[number])]!;

async function staff(name: string, companyId: string, at: 'first' | 'second', role: 'hr_admin' | 'payroll_partner' = 'hr_admin'): Promise<SessionContext> {
  const person = await f.hire(name, 'hr_admin', at);
  await owner.db.execute(sql`update public.role_assignment set company_id=${companyId}::uuid,role=${role} where app_user_id=${person.ctx.userId}::uuid`);
  return { ...person.ctx, roles: [role], grants: [{ role, companyId }] };
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  f = await outsideApproverFixture();
  firstHr = await staff('Hana First HR', f.b.companyId, 'first');
  secondHr = await staff('Sulaiman Second HR', f.secondCompanyId, 'second');
  partner = await staff('Priya Payroll', f.b.companyId, 'first', 'payroll_partner');
  for (const [line, names] of Object.entries(LINES)) {
    for (const [i, name] of names.above.entries()) {
      who[name] = await f.hire(name, 'manager', line === 'other' && i > 0 ? 'second' : 'first');
      if (i > 0) await f.line(who[names.above[i - 1]!]!, who[name]!);
    }
    for (const name of [names.applicant, names.canceller]) {
      who[name] = await f.hire(name);
      await f.line(who[name]!, who[names.above[0]]!);
    }
  }
  for (const [n, [name, person]] of Object.entries(who).entries()) {
    code[name] = `FIC-${200 + n}`;
    await owner.db.update(schema.employment).set({ employeeCode: code[name] }).where(eq(schema.employment.id, person.employmentId));
  }
  for (const depth of DEPTHS) {
    await f.levels([SUPERIOR_LEVEL_KINDS[depth - 1]]);
    for (const line of ['same', 'other'] as const) {
      ids[label({ line, waits: 'application', depth })] = await f.apply(who[LINES[line].applicant]!, depth - 2);
      const given = await f.apply(who[LINES[line].canceller]!, depth - 2);
      await decideLeave(f.hr, { leaveRequestId: given, decision: 'approved' });
      await f.cancel(who[LINES[line].canceller]!, given, [addDays(MON, 7 * (depth - 2))]);
      ids[label({ line, waits: 'cancellation', depth })] = given;
    }
  }
}, 600_000);
afterAll(closeAll);

const both = () => [f.b.companyId, f.secondCompanyId];
const view = (ctx: SessionContext, params: Record<string, string> = {}) => leaveApplicationStatus(ctx, both(), parseApplicationStatusQuery(params), 'en');
const names = (ctx: SessionContext, requests: string[]) => withTenant(ctx, async (tx) => (await tx.execute<{ leave_request_id: string; employment_id: string; full_name: string; employee_code: string | null }>(
  sql`select * from app.leave_request_approver_names(${uuidArrayParam(requests)}) order by leave_request_id,full_name`)).map((r) => ({ ...r })));
const some = (n: number) => ({ count: n, capped: false });
/** What waits, in the two lists that hold it: the applications under Pending, and under Approved the leave waiting to be cancelled. */
const waiting = async (ctx: SessionContext, params: Record<string, string> = {}) => ({ pending: await view(ctx, params), cancelling: await view(ctx, { ...params, cancelling: '1' }) });

describe('one application and one cancellation at each level above the first', () => {
  it('the sixteen cases are real: each waits at its own level, and the superior works where it says', async () => {
    for (const [name, c] of EACH) {
      const [step] = await owner.client<{ kind: string }[]>`select s.approver_kind as kind from leave_approval_step s where s.leave_request_id=${idOf(c)}::uuid and s.status='pending' and ${c.waits}='application'
        union all select s.approver_kind from leave_cancellation_step s join leave_cancellation_request q on q.id=s.cancellation_request_id where q.leave_request_id=${idOf(c)}::uuid and s.status='pending' and q.status='pending'`;
      expect(step?.kind, name).toBe(SUPERIOR_LEVEL_KINDS[c.depth - 1]);
      const [works] = await owner.db.select({ companyId: schema.employment.companyId }).from(schema.employment).where(eq(schema.employment.id, who[superior(c.line, c.depth)]!.employmentId));
      expect(works!.companyId, name).toBe(c.line === 'same' ? f.b.companyId : f.secondCompanyId);
    }
    // The first company's HR reads nothing of the superiors who work only in the second.
    const readable = await withTenant(firstHr, async (tx) => [...await tx.execute<{ id: string }>(sql`select e.id from employment e where e.id=any(${uuidArrayParam(DEPTHS.map((d) => who[superior('other', d)]!.employmentId))}::uuid[])`)]);
    expect(readable).toEqual([]);
  });

  it('the list names exactly the superior asked, with their Employee ID', async () => {
    const { pending, cancelling } = await waiting(firstHr);
    expect(pending.totals).toEqual({ pending: some(8), approved: some(8), rejected: some(0), cancelled: some(0) });
    expect([pending.rows.length, cancelling.rows.length]).toEqual([8, 8]);
    const byId = new Map([...pending.rows, ...cancelling.rows].map((r) => [r.id, r]));
    expect(byId.size).toBe(16);
    for (const [name, c] of EACH) {
      const row = byId.get(idOf(c))!, asked = superior(c.line, c.depth);
      expect([row.approvers, row.cancelling], name).toEqual([[{ kind: SUPERIOR_LEVEL_KINDS[c.depth - 1], name: asked, code: code[asked] }], c.waits === 'cancellation']);
    }
  });

  it.each(EACH)('the panel: %s', async (_name, c) => {
    const { details } = await view(firstHr, { request: idOf(c) });
    const asked = superior(c.line, c.depth), level = { kind: SUPERIOR_LEVEL_KINDS[c.depth - 1], status: 'pending', approvers: [{ kind: SUPERIOR_LEVEL_KINDS[c.depth - 1], name: asked, code: code[asked] }] };
    if (c.waits === 'application') expect([details!.approval, details!.cancellation]).toMatchObject([[level], null]);
    else {
      expect(details!.cancellation!.levels).toMatchObject([level]);
      expect(details!.approval).toMatchObject([{ kind: SUPERIOR_LEVEL_KINDS[c.depth - 1], status: 'approved', approvers: [] }]);
    }
  });

  it('the Current approver filter finds what waits for each superior, and only that, at every level', async () => {
    for (const line of ['same', 'other'] as const) {
      for (const depth of DEPTHS) {
        const asked = superior(line, depth), { pending, cancelling } = await waiting(firstHr, { approver: who[asked]!.employmentId });
        expect([pending.rows.map((r) => r.id), cancelling.rows.map((r) => r.id)], asked).toEqual([[idOf({ line, waits: 'application', depth })], [idOf({ line, waits: 'cancellation', depth })]]);
        for (const screen of [pending, cancelling])
          expect([screen.totals, screen.read.total, screen.approverName], asked).toEqual([{ pending: some(1), approved: some(1), rejected: some(0), cancelled: some(0) }, some(1), asked]);
      }
      // The first superior stands on the way to all of them, and nothing waits for them.
      const { totals } = await view(firstHr, { approver: who[superior(line, 1)]!.employmentId });
      expect(totals).toEqual({ pending: some(0), approved: some(0), rejected: some(0), cancelled: some(0) });
    }
  }, 120_000);

  it('the approvers to choose from are those eight superiors', async () => {
    const { people } = await leaveApplicationApprovers(firstHr, both());
    const asked = (['same', 'other'] as const).flatMap((line) => DEPTHS.map((depth) => superior(line, depth)));
    expect(people.map((p) => [p.name, p.id, p.code])).toEqual(asked.sort().map((name) => [name, who[name]!.employmentId, code[name]]));
  });

  it.each(EACH)('the name function: %s', async (_name, c) => {
    const asked = superior(c.line, c.depth), row = { leave_request_id: idOf(c), employment_id: who[asked]!.employmentId, full_name: asked, employee_code: code[asked] };
    // Leave that HR approved also has HR, who decided it.
    const decider = c.waits === 'cancellation' ? 1 : 0;
    const rows = await names(firstHr, [idOf(c)]);
    expect(rows.filter((r) => r.full_name in who)).toEqual([row]);
    expect(rows.length).toBeLessThanOrEqual(1 + decider);
    expect(await names(f.hr, [idOf(c)])).toEqual(rows);
  });

  it('all sixteen at once, as a page asks: the same names, each on its own application', async () => {
    const rows = (await names(firstHr, EACH.map(([, c]) => idOf(c)))).filter((r) => r.full_name in who);
    expect(rows.map((r) => [r.leave_request_id, r.full_name]).sort()).toEqual(EACH.map(([, c]) => [idOf(c), superior(c.line, c.depth)]).sort());
  });

  it('the employee reads the same name on their own application', async () => {
    for (const line of ['same', 'other'] as const) {
      const mine = DEPTHS.map((depth) => idOf({ line, waits: 'application', depth })), trails = await ownLeaveApprovalTrails(who[LINES[line].applicant]!.ctx, mine);
      expect(mine.map((id) => trails.get(id)!.steps.map((s) => [s.kind, s.approverName]))).toEqual(DEPTHS.map((depth) => [[SUPERIOR_LEVEL_KINDS[depth - 1], superior(line, depth)]]));
    }
  });
});

describe('who gets no name', () => {
  const REFUSED: [string, () => SessionContext][] = [
    ['HR of the other company, where the superior works', () => secondHr],
    ['the employee', () => who[LINES.other.applicant]!.ctx],
    ['the employee\'s own superior', () => who[superior('other', 1)]!.ctx],
    ['a superior who is asked', () => who[superior('other', 3)]!.ctx],
    ['a manager in the same company', () => f.manager.ctx],
    ['a payroll partner of the employee\'s company', () => partner],
    ['a role the login does not hold', () => ({ ...f.nurul.ctx, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] })],
  ];
  it.each(REFUSED)('%s: from the function, at any level', async (_who, ctx) => {
    expect(await names(ctx(), EACH.map(([, c]) => idOf(c)))).toEqual([]);
  });

  it.each(REFUSED)('%s: from the page', async (_who, ctx) => {
    for (const depth of DEPTHS) for (const line of ['same', 'other'] as const) {
      const params = { approver: who[superior(line, depth)]!.employmentId, request: idOf({ line, waits: 'application', depth }) };
      if (ctx().userId !== secondHr.userId) { await expect(view(ctx(), params)).rejects.toBeInstanceOf(InquiryQueryError); continue; }
      // They may open the page for their own company: nothing of the first is on it, whoever they ask for.
      const screen = await view(secondHr, params);
      expect([screen.rows, screen.totals.pending, screen.totals.approved, screen.details]).toEqual([[], some(0), some(0), null]);
      expect(JSON.stringify(screen)).not.toMatch(/Applicant|Canceller/);
    }
    if (ctx().userId === secondHr.userId) expect(await leaveApplicationApprovers(secondHr, both())).toEqual({ people: [], more: false });
    else await expect(leaveApplicationApprovers(ctx(), both())).rejects.toBeInstanceOf(InquiryQueryError);
  }, 120_000);
});

/** Last: these change who reports to whom. */
describe('a reporting line that changed after the application', () => {
  const endLine = (of: Person) => owner.db.update(schema.reportingLine).set({ supersededAt: new Date() })
    .where(and(eq(schema.reportingLine.subordinateEmploymentId, of.employmentId), eq(schema.reportingLine.lineType, 'administrative'), isNull(schema.reportingLine.supersededAt)));
  /** A line as an older import left it: today's screens refuse a circle and a second current superior. */
  const addLine = (of: Person, to: Person, validFrom = '2024-01-01') => restorePreOrgRootReportingLines([{ tenantId: f.b.tenantId, subordinateEmploymentId: of.employmentId, managerEmploymentId: to.employmentId, lineType: 'administrative', validFrom }]);

  it('a circle ends the search: the second level still has its person, the third has nobody, and nobody waits for themselves', async () => {
    const [lela, lina, leo, lars] = [await f.hire('Lela Circle'), await f.hire('Lina Circle'), await f.hire('Leo Circle'), await f.hire('Lars Before')];
    await f.line(lela, lina); await f.line(lina, leo); await f.line(leo, lars);
    await f.levels(['manager_manager']);
    const second = await f.apply(lela, 0);
    await f.levels(['third_level_manager']);
    const third = await f.apply(lela, 1);
    expect((await view(firstHr, { approver: lars.employmentId })).rows.map((r) => r.id)).toEqual([third]);
    await endLine(leo);
    await addLine(leo, lela);
    const found = async (person: Person) => (await view(firstHr, { approver: person.employmentId })).rows.map((r) => r.id);
    expect([await found(lina), await found(leo), await found(lars), await found(lela)]).toEqual([[], [second], [], []]);
    const { rows } = await view(firstHr, { q: 'Lela' });
    expect(rows.map((r) => [r.id, r.approvers.map((a) => [a.kind, a.name])])).toEqual([[second, [['manager_manager', 'Leo Circle']]], [third, [['third_level_manager', null]]]]);
    expect((await names(firstHr, [second, third])).map((r) => r.full_name)).toEqual(['Leo Circle']);
    expect((await view(firstHr, { request: third })).details!.approval).toMatchObject([{ kind: 'third_level_manager', approvers: [{ name: null, code: null }] }]);
  });

  it('two current superiors: either may approve the first level, and the level above follows one line, the newest', async () => {
    const [mia, max, moe, old, now] = [await f.hire('Mia Double'), await f.hire('Max Earlier'), await f.hire('Moe Later'), await f.hire('Ola Above Max'), await f.hire('Nora Above Moe')];
    await f.line(mia, max); await f.line(max, old); await f.line(moe, now);
    await f.levels(['direct_manager']);
    const first = await f.apply(mia, 0);
    await f.levels(['manager_manager']);
    const above = await f.apply(mia, 1);
    await addLine(mia, moe, '2025-01-01');
    const { rows } = await view(firstHr, { q: 'Mia' });
    expect(rows.map((r) => [r.id, r.approvers.map((a) => a.name)])).toEqual([[first, ['Max Earlier', 'Moe Later']], [above, ['Nora Above Moe']]]);
    const found = async (person: Person) => (await view(firstHr, { approver: person.employmentId })).rows.map((r) => r.id);
    expect([await found(max), await found(moe), await found(old), await found(now)]).toEqual([[first], [first], [], [above]]);
    expect((await names(firstHr, [first])).map((r) => r.full_name)).toEqual(['Max Earlier', 'Moe Later']);
    expect((await names(firstHr, [above])).map((r) => r.full_name)).toEqual(['Nora Above Moe']);
  });
});

it('10840 stops where 10830 is not installed', async () => {
  const [guard] = readFileSync('db/migrations/10840_leave_approver_names.sql', 'utf8').split('--> statement-breakpoint');
  expect(guard).toContain('DO $source_guard$');
  await owner.client.unsafe(guard!);
  await expect(owner.client.begin(async (tx) => {
    await tx.unsafe('alter function app.leave_superiors(uuid[]) rename to leave_superiors_elsewhere');
    await tx.unsafe(guard!);
  })).rejects.toMatchObject({ code: '55000' });
  const [row] = await owner.client<{ there: boolean }[]>`select to_regprocedure('app.leave_superiors(uuid[])') is not null as there`;
  expect(row!.there).toBe(true);
});
