/** Read cost of migration 10420 (what waits for a leave approver outside the reporting line) on the fictional
 * 71-company / 1,000-employment group fixture with about 4,000 pending requests, 12,000 decided ones and their approval steps.
 *
 * Home, the bell, the phone and the Approvals page ask `app.leave_waiting_outside` for every signed-in employee, so the
 * person nothing waits for must cost next to nothing, and everybody else must pay for their own work, not the group's:
 *  - nobody:    an ordinary employee no step names;
 *  - named:     a Selected Employee on 60 waiting requests, four of them their own (nobody decides their own request, so
 *               those never wait for them), also named on 400 decided ones;
 *  - unitHead:  the head of a group-wide business unit of 700 employees (2,800 waiting requests);
 *  - admin:     a group administrator, who sees every employee in the ordinary way.
 * Each figure is EXPLAIN (ANALYZE, BUFFERS) of the statement in the application role, warm, printed as one
 * `LEAVE_OUTSIDE_TIMING {json}` line, with the number of rows checked against an independent count. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { setLabelGlobal } from '../core/system-labels';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';

let b: Base, fixture: ScaleFixture;
let nobody: SessionContext, named: SessionContext, unitHead: SessionContext;
let unitWaiting = 0;
/** One active employment per persona, who manages nobody and has no login yet: the fixture's three administrators have one,
 * and an administrator asked as a plain employee fails the login proof and reads nothing. */
beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  const people = await owner.db.execute<{ id: string; person_id: string }>(sql`select e.id,e.person_id from employment e
    where e.tenant_id=${b.tenantId}::uuid and e.terminated_on is null and e.voided_at is null
     and not exists(select 1 from reporting_line r where r.manager_employment_id=e.id)
     and not exists(select 1 from app_user u where u.person_id=e.person_id) order by e.company_id,e.id desc limit 3`);
  const login = async (row: { person_id: string }): Promise<SessionContext> => {
    const userId = await createAppUser(b.tenantId, row.person_id, 'employee');
    return { tenantId: b.tenantId, userId, personId: row.person_id, roles: ['employee'], entitlements: harnessSnapshot(b.tenantId) };
  };
  const [first, second, third] = [...people];
  nobody = await login(first!); named = await login(second!); unitHead = await login(third!);

  // A business unit shared by the group, over one department that holds 700 employees of its companies.
  const [home] = await owner.db.execute<{ company_id: string }>(sql`select company_id from employment where id=${third!.id}::uuid`);
  const [away] = await owner.db.execute<{ id: string }>(sql`select id from company where tenant_id=${b.tenantId}::uuid and id<>${home!.company_id}::uuid order by id limit 1`);
  const [unit] = await owner.db.insert(schema.businessUnit).values({ tenantId: b.tenantId, companyId: away!.id, code: 'TIMING', name: 'Fictional Unit', headEmploymentId: third!.id }).returning({ id: schema.businessUnit.id });
  const [department] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: away!.id, name: 'Fictional Unit Department', businessUnitId: unit!.id }).returning({ id: schema.department.id });
  for (const [kind, labelId] of [['business_unit', unit!.id], ['department', department!.id]] as const) await setLabelGlobal(adminCtx(b), { kind, labelId, isGlobal: true });
  // The group fixture gives its employees no placement at all.
  await owner.db.execute(sql`insert into assignment(tenant_id,employment_id,department_id,employment_type,valid_from)
    select e.tenant_id,e.id,${department!.id}::uuid,'full_time',date '2024-01-01' from employment e where e.tenant_id=${b.tenantId}::uuid and e.terminated_on is null and e.voided_at is null
     and e.id not in (${first!.id}::uuid,${second!.id}::uuid,${third!.id}::uuid) and not exists(select 1 from assignment a where a.employment_id=e.id) order by e.id limit 700`);

  // Four waiting and twelve decided requests per employment, each with one step. Every
  // request of the unit's employees asks its head; the named person has 60 waiting and 400 decided steps; the rest wait for HR.
  // The named person's own requests are placed first, so every run holds the four waiting ones the reader must leave out.
  await owner.db.execute(sql`insert into leave_request(tenant_id,employment_id,leave_type_id,start_date,end_date,days,status,created_at)
    select ${b.tenantId}::uuid,e.id,${b.annualLeaveTypeId}::uuid,date '2027-01-04'+(n*7),date '2027-01-04'+(n*7),1,(case when n<4 then 'pending' else 'approved' end)::leave_request_status,now()-(n||' days')::interval
    from employment e cross join generate_series(0,15) n where e.tenant_id=${b.tenantId}::uuid and e.terminated_on is null and e.voided_at is null`);
  await owner.db.execute(sql`with numbered as (
     select q.id,q.employment_id,q.status,q.in_unit,row_number() over(partition by q.status,q.in_unit order by (q.employment_id=${second!.id}::uuid) desc,q.id) as place
     from (select r.*,exists(select 1 from assignment a where a.employment_id=r.employment_id and a.department_id=${department!.id}::uuid and a.valid_to is null and a.superseded_at is null) as in_unit
      from leave_request r where r.tenant_id=${b.tenantId}::uuid) q)
    insert into leave_approval_step(tenant_id,leave_request_id,subject_employment_id,step_index,approver_kind,approver_employment_id,status)
    select ${b.tenantId}::uuid,n.id,n.employment_id,0,
     case when n.in_unit then 'business_unit_head' when n.place<=case when n.status='pending' then 60 else 400 end then 'specific_employee' else 'hr_admin' end,
     case when not n.in_unit and n.place<=case when n.status='pending' then 60 else 400 end then ${second!.id}::uuid end,
     n.status from numbered n`);
  const [count] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from leave_request q where q.status='pending' and exists(
    select 1 from leave_approval_step s where s.leave_request_id=q.id and s.approver_kind='business_unit_head')`);
  unitWaiting = count!.n;
  await owner.client.unsafe('analyze');
}, 300_000);
afterAll(closeAll);

type Plan = { 'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number; 'Actual Rows'?: number };
const measure = async (label: string, ctx: SessionContext, statement: ReturnType<typeof sql>) => {
  const run = () => withTenant(ctx, async (tx) => {
    const [row] = await tx.execute<Record<string, unknown>>(sql`explain (analyze,buffers,format json) ${statement}`);
    const [{ Plan: plan, 'Execution Time': executionMs, 'Planning Time': planningMs }] = row!['QUERY PLAN'] as [{ Plan: Plan; 'Execution Time': number; 'Planning Time': number }];
    return { rows: plan['Actual Rows'] ?? 0, executionMs, planningMs, buffers: (plan['Shared Hit Blocks'] ?? 0) + (plan['Shared Read Blocks'] ?? 0) };
  });
  await run();
  const runs = [await run(), await run(), await run()].sort((x, y) => x.executionMs - y.executionMs);
  console.log('LEAVE_OUTSIDE_TIMING ' + JSON.stringify({ label, ...runs[1] }));
  return runs[1]!;
};
const waiting = sql`select * from app.leave_waiting_outside('leave.application')`;

describe('what waits for an approver outside the reporting line', () => {
  it('costs someone nothing waits for next to nothing, and grows with the approver\'s own work only', async () => {
    const idle = await measure('nobody', nobody, waiting);
    expect(idle.rows).toBe(0);
    expect(idle.buffers).toBeLessThan(400);
    expect(idle.executionMs).toBeLessThan(25);
    const cancellations = await measure('nobody, cancellations', nobody, sql`select * from app.leave_waiting_outside('leave.cancellation')`);
    expect(cancellations.rows).toBe(0);
    expect(cancellations.executionMs).toBeLessThan(25);

    // The steps that name them, counted without the functions under test: 56 of other people wait, their own four do not.
    const [expected] = await owner.db.execute<{ others: number; own: number }>(sql`select count(*) filter(where e.person_id<>${named.personId}::uuid)::int as others,
      count(*) filter(where e.person_id=${named.personId}::uuid)::int as own from leave_approval_step s join leave_request q on q.id=s.leave_request_id
      join employment e on e.id=q.employment_id where s.status='pending' and s.approver_kind='specific_employee'`);
    expect(expected).toEqual({ others: 56, own: 4 });
    const person = await measure('named', named, waiting);
    expect(person.rows).toBe(expected!.others);
    expect(person.executionMs).toBeLessThan(150);

    const head = await measure('unitHead', unitHead, waiting);
    expect(head.rows).toBe(unitWaiting);
    expect(head.rows).toBeGreaterThan(2_500);
    expect(head.executionMs).toBeLessThan(1_500);

    const admin = await measure('admin', fixture.personas.group, waiting);
    expect(admin.rows).toBe(0);
  }, 120_000);

  it('reads one request\'s fields without reading the others\'', async () => {
    const [target] = await owner.db.execute<{ id: string }>(sql`select leave_request_id as id from leave_approval_step where status='pending' and approver_kind='business_unit_head' order by id limit 1`);
    const one = await measure('unitHead, one request', unitHead, sql`select * from app.leave_requests_waiting_outside(${target!.id}::uuid,1)`);
    expect(one.rows).toBe(1);
    expect(one.executionMs).toBeLessThan(300);
    const page = await measure('unitHead, first 200', unitHead, sql`select * from app.leave_requests_waiting_outside(null,200)`);
    expect(page.rows).toBe(200);
  }, 120_000);
});
