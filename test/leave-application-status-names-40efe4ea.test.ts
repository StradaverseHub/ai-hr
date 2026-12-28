/** Board 40efe4ea — HR > Application Status: may a company's HR administrator read the NAME of the person a request waits
 * for, when that person works in another company of the group?
 *
 * Fixture (test/helpers/outside-approver-fixture.ts), all fictional, one tenant with two companies: Nurul works in the
 * first; Daniel works in the second and has no reporting relationship to anybody in the first. Nurul's Annual Leave goes
 * to Daniel by name. Everything is read as the restricted application role; row security is not mocked. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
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
