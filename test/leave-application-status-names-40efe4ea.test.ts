/** Board 40efe4ea — HR > Application Status: may a company's HR administrator read the NAME of the person a request waits
 * for, when that person works in another company of the group?
 *
 * Fixture (test/helpers/outside-approver-fixture.ts), all fictional, one tenant with two companies: Nurul works in the
 * first; Daniel works in the second and has no reporting relationship to anybody in the first. Nurul's Annual Leave goes
 * to Daniel by name. Everything is read as the restricted application role; row security is not mocked. */
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { person } from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { decideLeave } from '../core/leave';
import { uuidArrayParam } from '../db/sql-arrays';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

let f: OutsideApproverFixture;
let firstHr: SessionContext, secondHr: SessionContext;
let request: string;

/** An HR administrator of one company only. */
async function companyHr(fixture: OutsideApproverFixture, who: Person, companyId: string): Promise<SessionContext> {
  await owner.db.execute(sql`update public.role_assignment set company_id=${companyId}::uuid where app_user_id=${who.ctx.userId}::uuid and role='hr_admin'`);
  return { ...who.ctx, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId }] };
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  f = await outsideApproverFixture();
  firstHr = await companyHr(f, await f.hire('Hana First HR', 'hr_admin'), f.b.companyId);
  secondHr = await companyHr(f, await f.hire('Sulaiman Second HR', 'hr_admin', 'second'), f.secondCompanyId);
  await f.levels([f.named(f.daniel)]);
  request = await f.apply(f.nurul);
}, 300_000);
afterAll(closeAll);

/** What a reader gets by joining the request's waiting step to the approver's own rows, as any screen would. */
const plainRead = (ctx: SessionContext) => withTenant(ctx, async (tx) => {
  const [row] = await tx.execute<{ requests: number; step_names: string | null; employments: number; persons: number }>(sql`select
    (select count(*)::int from leave_request lr where lr.id=${request}::uuid) as requests,
    (select s.approver_employment_id::text from leave_approval_step s where s.leave_request_id=${request}::uuid and s.status='pending') as step_names,
    (select count(*)::int from employment e where e.id=${f.daniel.employmentId}::uuid) as employments,
    (select count(*)::int from person p where p.id=${f.daniel.personId}::uuid) as persons`);
  return row;
});

describe('40efe4ea: the name of an approver who works in another company', () => {
  it('the fixture is real: the step names Daniel, who works only in the second company', async () => {
    const [row] = await owner.client<{ company: string; name: string }[]>`select e.company_id::text as company,p.full_name as name
      from leave_approval_step s join employment e on e.id=s.approver_employment_id join person p on p.id=e.person_id where s.leave_request_id=${request}::uuid and s.status='pending'`;
    expect(row).toEqual({ company: f.secondCompanyId, name: 'Daniel Lim' });
  });

  it('PROOF: the first company\'s HR reads the request and the step that names Daniel, and cannot read who Daniel is', async () => {
    expect(await plainRead(firstHr)).toEqual({ requests: 1, step_names: f.daniel.employmentId, employments: 0, persons: 0 });
  });

  it('a group-wide HR administrator reads all three; the second company\'s HR reads Daniel and not the request', async () => {
    expect(await plainRead(f.hr)).toEqual({ requests: 1, step_names: f.daniel.employmentId, employments: 1, persons: 1 });
    expect(await plainRead(secondHr)).toEqual({ requests: 0, step_names: null, employments: 1, persons: 1 });
  });
});

/** app.leave_request_approver_names (10840), as the application role calls it. */
const names = (ctx: SessionContext, requests: string[]) => withTenant(ctx, async (tx) => (await tx.execute<{ leave_request_id: string; employment_id: string; full_name: string; employee_code: string | null }>(
  sql`select * from app.leave_request_approver_names(${uuidArrayParam(requests)}) order by full_name`)).map((r) => ({ ...r })));

describe('40efe4ea: app.leave_request_approver_names', () => {
  it('gives the first company\'s HR the name and Employee ID of the approver, and nothing else about them', async () => {
    const [code] = await owner.client<{ code: string | null }[]>`select employee_code as code from employment where id=${f.daniel.employmentId}::uuid`;
    const rows = await names(firstHr, [request]);
    expect(rows).toEqual([{ leave_request_id: request, employment_id: f.daniel.employmentId, full_name: 'Daniel Lim', employee_code: code!.code }]);
    expect(Object.keys(rows[0]!).sort()).toEqual(['employee_code', 'employment_id', 'full_name', 'leave_request_id']);
    expect(await names(f.hr, [request])).toEqual(rows);
    // It opens nothing else: Daniel's own rows stay unreadable to them, before and after.
    expect(await plainRead(firstHr)).toEqual({ requests: 1, step_names: f.daniel.employmentId, employments: 0, persons: 0 });
  });

  it('names who decided, for whom, and nobody the approval does not name', async () => {
    const omar = await f.hire('Omar Bystander', 'employee', 'second');
    await f.levels([f.named(f.daniel), 'hr_admin']);
    const two = await f.apply(f.nurul, 1);
    await decideLeave(f.daniel.ctx, { leaveRequestId: two, decision: 'approved', deciderEmploymentId: f.daniel.employmentId });
    const rows = await names(firstHr, [two]);
    expect(rows.map((r) => r.full_name)).toEqual(['Daniel Lim']);
    expect(rows.map((r) => r.employment_id)).not.toContain(omar.employmentId);
    // A level still to come that names the superior: the superior, and not the superior of anybody else.
    await f.levels(['hr_admin', 'direct_manager']);
    expect((await names(firstHr, [await f.apply(f.nurul, 2)])).map((r) => r.full_name)).toEqual(['Marcus Manager']);
  });

  it.each([
    ['the employee', () => f.nurul.ctx],
    ['the manager of the employee', () => f.manager.ctx],
    ['the approver', () => f.daniel.ctx],
    ['HR of the other company', () => secondHr],
    ['a role the login does not hold', (): SessionContext => ({ ...f.nurul.ctx, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] })],
  ])('refuses %s: no row', async (_who, ctx) => {
    expect(await names(ctx(), [request])).toEqual([]);
  });

  it('refuses a payroll partner of the employee\'s company', async () => {
    const partner = await f.hire('Priya Payroll', 'hr_admin');
    await owner.db.execute(sql`update public.role_assignment set role='payroll_partner',company_id=${f.b.companyId}::uuid where app_user_id=${partner.ctx.userId}::uuid`);
    expect(await names({ ...partner.ctx, roles: ['payroll_partner'], grants: [{ role: 'payroll_partner', companyId: f.b.companyId }] }, [request])).toEqual([]);
  });

  it('refuses another customer, and answers an unknown application exactly as one that is not theirs', async () => {
    expect(await names(adminCtx(await seedBase()), [request])).toEqual([]);
    expect(await names(firstHr, ['00000000-0000-4000-8000-000000000001'])).toEqual([]);
    expect(await names(firstHr, [])).toEqual([]);
  });

  it('refuses a login whose access was changed or archived after the session began', async () => {
    const leaving = await f.hire('Hani Leaving HR', 'hr_admin'), ctx = await companyHr(f, leaving, f.b.companyId);
    expect(await names(ctx, [request])).toHaveLength(1);
    await owner.db.execute(sql`update public.role_assignment set company_id=${f.secondCompanyId}::uuid where app_user_id=${ctx.userId}::uuid`);
    expect(await names(ctx, [request])).toEqual([]);
    await owner.db.execute(sql`update public.role_assignment set company_id=${f.b.companyId}::uuid where app_user_id=${ctx.userId}::uuid`);
    expect(await names(ctx, [request])).toHaveLength(1);
    await owner.db.execute(sql`update public.app_user set archived_at=now() where id=${ctx.userId}::uuid`);
    expect(await names(ctx, [request]).catch(() => 'refused')).toSatisfy((r: unknown) => r === 'refused' || (Array.isArray(r) && r.length === 0));
  });

  it('leaves out an approver whose person record was voided', async () => {
    const voided = await f.hire('Vera Voided', 'employee', 'second');
    await f.levels([f.named(voided)]);
    const theirs = await f.apply(f.nurul, 3);
    expect((await names(firstHr, [theirs])).map((r) => r.full_name)).toEqual(['Vera Voided']);
    await owner.db.update(person).set({ voidedAt: new Date() }).where(eq(person.id, voided.personId));
    expect(await names(firstHr, [theirs])).toEqual([]);
  });

  it('refuses more than 2,000 applications at once', async () => {
    const many = Array.from({ length: 2001 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    await expect(names(firstHr, many)).rejects.toMatchObject({ cause: { code: '54000' } });
    expect(await names(firstHr, [request, ...many.slice(0, 1999)])).toHaveLength(1);
  });

  it('is the application role\'s alone, and is on record as reading with the owner\'s rights', async () => {
    const [row] = await owner.client<{ app: boolean; everyone: boolean; definer: boolean; volatility: string }[]>`select has_function_privilege('ai_hr_app',p.oid,'execute') as app,
      exists(select 1 from aclexplode(p.proacl) a where a.grantee=0) as everyone,p.prosecdef as definer,p.provolatile::text as volatility
      from pg_proc p where p.oid='app.leave_request_approver_names(uuid[])'::regprocedure`;
    expect(row).toEqual({ app: true, everyone: false, definer: true, volatility: 's' });
  });
});
