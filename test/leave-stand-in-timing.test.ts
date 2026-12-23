/** Read cost of migration 10430 (what waits for a stand-in) on the fictional 71-company / 1,000-employment group fixture:
 * every employee has fifteen decided requests, one pending request, one waiting cancellation and four decided ones.
 *
 * Home, the bell, the phone and the Approvals page ask `app.leave_waiting_outside('leave.cancellation')` for every
 * signed-in employee, so the person who stands in for nobody must cost next to nothing, and a stand-in must pay for the
 * teams they cover, not for the group:
 *  - nobody:  an ordinary employee;
 *  - standIn: the stand-in of a manager with 150 direct reports, about two thirds of them in the company the cover reaches;
 *  - claims:  the stand-in of the same manager for claims only, who is asked about the same 150 and gets none;
 *  - unit:    the stand-in of the head of a group-wide business unit of 700 employees, each with a request at the head's level;
 *  - above:   the stand-in of the superior of the manager of 150, for the requests at the manager's manager level;
 *  - admin:   a group administrator, who sees every employee in the ordinary way.
 * Each figure is EXPLAIN (ANALYZE, BUFFERS) of the statement in the application role, warm, printed as one
 * `LEAVE_STAND_IN_TIMING {json}` line. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { setLabelGlobal } from '../core/system-labels';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';

const TEAM = 150;
let b: Base, fixture: ScaleFixture;
let nobody: SessionContext, standIn: SessionContext, claims: SessionContext, unit: SessionContext, above: SessionContext, head: SessionContext;
let unitWaiting = 0;
beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  // The company with the most employees, so the manager, the team and both stand-ins share one: a cover without a named
  // company covers the stand-in's own. Nobody picked has a login yet: the fixture's three administrators sit in that same
  // company with one that holds HR Admin only, and an administrator asked as a plain employee fails the login proof and reads
  // nothing.
  const people = [...await owner.db.execute<{ id: string; person_id: string }>(sql`select e.id,e.person_id from employment e where e.terminated_on is null and e.voided_at is null
    and e.company_id=(select x.company_id from employment x where x.tenant_id=${b.tenantId}::uuid and x.terminated_on is null and x.voided_at is null
     and not exists(select 1 from reporting_line r where x.id in (r.manager_employment_id,r.subordinate_employment_id)) group by x.company_id order by count(*) desc,x.company_id limit 1)
    and not exists(select 1 from reporting_line r where e.id in (r.manager_employment_id,r.subordinate_employment_id))
    and not exists(select 1 from app_user u where u.person_id=e.person_id) order by e.id limit 6`)];
  expect(people).toHaveLength(6);
  const [manager, first, second, third, boss, sixth] = people;
  const [home] = await owner.db.execute<{ company_id: string }>(sql`select company_id from employment where id=${manager!.id}::uuid`);
  const login = async (row: { person_id: string }): Promise<SessionContext> => {
    const userId = await createAppUser(b.tenantId, row.person_id, 'employee');
    return { tenantId: b.tenantId, userId, personId: row.person_id, roles: ['employee'], entitlements: harnessSnapshot(b.tenantId) };
  };
  nobody = await login(first!); standIn = await login(second!); claims = await login(third!); above = await login(sixth!);
  const cover = async (to: string) => (await owner.db.insert(schema.reportingLine).values({ tenantId: b.tenantId, subordinateEmploymentId: manager!.id, managerEmploymentId: to,
    lineType: 'delegate', validFrom: '2024-01-01', scopeCompanyId: null, reason: 'Fictional cover' }).returning({ id: schema.reportingLine.id }))[0]!.id;
  await cover(second!.id);
  await owner.db.insert(schema.reportingLineScope).values({ tenantId: b.tenantId, reportingLineId: await cover(third!.id), module: 'claims' });
  // A team of 150: everybody free in the manager's own company first, then employees of the group's other companies.
  await owner.db.execute(sql`insert into reporting_line(tenant_id,subordinate_employment_id,manager_employment_id,line_type,valid_from)
    select e.tenant_id,e.id,${manager!.id}::uuid,'administrative',date '2024-01-01' from employment e where e.tenant_id=${b.tenantId}::uuid and e.terminated_on is null and e.voided_at is null
     and e.id not in (${manager!.id}::uuid,${first!.id}::uuid,${second!.id}::uuid,${third!.id}::uuid,${boss!.id}::uuid,${sixth!.id}::uuid)
     and not exists(select 1 from reporting_line r where r.subordinate_employment_id=e.id and r.line_type='administrative')
    order by (e.company_id=${home!.company_id}::uuid) desc,e.id limit ${TEAM}`);
  await owner.db.execute(sql`insert into leave_request(tenant_id,employment_id,leave_type_id,start_date,end_date,days,status,created_at)
    select ${b.tenantId}::uuid,e.id,${b.annualLeaveTypeId}::uuid,date '2027-01-04'+(n*7),date '2027-01-04'+(n*7),1,(case when n=0 then 'pending' else 'approved' end)::leave_request_status,now()-(n||' days')::interval
    from employment e cross join generate_series(0,15) n where e.tenant_id=${b.tenantId}::uuid and e.terminated_on is null and e.voided_at is null`);
  await owner.db.execute(sql`with approved as (select q.id,q.employment_id,q.start_date,q.created_at,row_number() over(partition by q.employment_id order by q.start_date) as place
     from leave_request q where q.tenant_id=${b.tenantId}::uuid and q.status='approved')
    insert into leave_cancellation_request(tenant_id,leave_request_id,employment_id,cancel_dates,requested_days,reason,status,created_at)
    select ${b.tenantId}::uuid,a.id,a.employment_id,jsonb_build_array(a.start_date::text),1,'Fictional change of plan',case when a.place=1 then 'pending' else 'rejected' end,a.created_at
     from approved a where a.place<=5`);
  // The head of a business unit shared by the group, over one department of 700 employees, and their stand-in, whose cover
  // names that unit. Each of those employees' waiting requests asks the head.
  const [unitHead, second2] = await owner.db.execute<{ id: string; person_id: string; company_id: string }>(sql`select e.id,e.person_id,e.company_id from employment e where e.tenant_id=${b.tenantId}::uuid and e.terminated_on is null
    and e.voided_at is null and e.company_id<>${home!.company_id}::uuid and not exists(select 1 from reporting_line r where e.id in (r.manager_employment_id,r.subordinate_employment_id))
    and not exists(select 1 from app_user u where u.person_id=e.person_id) order by e.id limit 2`);
  unit = await login(second2!); head = await login(unitHead!);
  const [bu] = await owner.db.insert(schema.businessUnit).values({ tenantId: b.tenantId, companyId: unitHead!.company_id, code: 'TIMING', name: 'Fictional Unit', headEmploymentId: unitHead!.id }).returning({ id: schema.businessUnit.id });
  const [department] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: unitHead!.company_id, name: 'Fictional Unit Department', businessUnitId: bu!.id }).returning({ id: schema.department.id });
  for (const [kind, labelId] of [['business_unit', bu!.id], ['department', department!.id]] as const) await setLabelGlobal(adminCtx(b), { kind, labelId, isGlobal: true });
  await owner.db.insert(schema.reportingLine).values({ tenantId: b.tenantId, subordinateEmploymentId: unitHead!.id, managerEmploymentId: second2!.id, lineType: 'delegate', validFrom: '2024-01-01',
    scopeBusinessUnitId: bu!.id, reason: 'Fictional cover' });
  await owner.db.execute(sql`insert into assignment(tenant_id,employment_id,department_id,employment_type,valid_from)
    select e.tenant_id,e.id,${department!.id}::uuid,'full_time',date '2024-01-01' from employment e where e.tenant_id=${b.tenantId}::uuid and e.terminated_on is null and e.voided_at is null
     and e.id not in (${manager!.id}::uuid,${first!.id}::uuid,${second!.id}::uuid,${third!.id}::uuid,${boss!.id}::uuid,${sixth!.id}::uuid,${unitHead!.id}::uuid,${second2!.id}::uuid) and not exists(select 1 from assignment a where a.employment_id=e.id) order by e.id limit 700`);
  const asked = await owner.db.execute(sql`insert into leave_approval_step(tenant_id,leave_request_id,subject_employment_id,step_index,approver_kind,status)
    select q.tenant_id,q.id,q.employment_id,0,'business_unit_head','pending' from leave_request q join assignment a on a.employment_id=q.employment_id and a.department_id=${department!.id}::uuid
     where q.status='pending' returning id`);
  unitWaiting = asked.length;
  // The rest of the team of 150 asks the manager's own superior.
  await owner.db.insert(schema.reportingLine).values([
    { tenantId: b.tenantId, subordinateEmploymentId: manager!.id, managerEmploymentId: boss!.id, lineType: 'administrative', validFrom: '2024-01-01' },
    { tenantId: b.tenantId, subordinateEmploymentId: boss!.id, managerEmploymentId: sixth!.id, lineType: 'delegate', validFrom: '2024-01-01', reason: 'Fictional cover' }]);
  await owner.db.execute(sql`insert into leave_approval_step(tenant_id,leave_request_id,subject_employment_id,step_index,approver_kind,status)
    select q.tenant_id,q.id,q.employment_id,0,'manager_manager','pending' from leave_request q join reporting_line l on l.subordinate_employment_id=q.employment_id and l.manager_employment_id=${manager!.id}::uuid and l.line_type='administrative'
     where q.status='pending' and not exists(select 1 from leave_approval_step s where s.leave_request_id=q.id)`);
  await owner.client.unsafe('analyze');
}, 300_000);
afterAll(closeAll);

type Plan = { 'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number; 'Actual Rows'?: number };
const measure = async (label: string, ctx: SessionContext, statement: ReturnType<typeof sql>) => {
  const run = () => withTenant(ctx, async (tx) => {
    const [row] = await tx.execute<Record<string, unknown>>(sql`explain (analyze,buffers,format json) ${statement}`);
    const [{ Plan: plan, 'Execution Time': executionMs }] = row!['QUERY PLAN'] as [{ Plan: Plan; 'Execution Time': number }];
    return { rows: plan['Actual Rows'] ?? 0, executionMs, buffers: (plan['Shared Hit Blocks'] ?? 0) + (plan['Shared Read Blocks'] ?? 0) };
  });
  await run();
  const runs = [await run(), await run(), await run()].sort((x, y) => x.executionMs - y.executionMs);
  console.log('LEAVE_STAND_IN_TIMING ' + JSON.stringify({ label, ...runs[1] }));
  return runs[1]!;
};
/** The eighth run in one session: PL/pgSQL may keep one plan for everybody after the fifth, made without the real sizes. */
const settled = (label: string, ctx: SessionContext, statement: ReturnType<typeof sql>) => withTenant(ctx, async (tx) => {
  for (let i = 0; i < 7; i += 1) await tx.execute(statement);
  const [row] = await tx.execute<Record<string, unknown>>(sql`explain (analyze,buffers,format json) ${statement}`);
  const [{ Plan: plan, 'Execution Time': executionMs }] = row!['QUERY PLAN'] as [{ Plan: Plan; 'Execution Time': number }];
  const out = { rows: plan['Actual Rows'] ?? 0, executionMs, buffers: (plan['Shared Hit Blocks'] ?? 0) + (plan['Shared Read Blocks'] ?? 0) };
  console.log('LEAVE_STAND_IN_TIMING ' + JSON.stringify({ label, ...out }));
  return out;
});
const waiting = sql`select * from app.leave_waiting_outside('leave.cancellation')`;
const requests = sql`select * from app.leave_waiting_outside('leave.application')`;

describe('what waits for a stand-in', () => {
  it('costs someone who stands in for nobody next to nothing, and a stand-in the teams they cover', async () => {
    const idle = await measure('nobody', nobody, waiting);
    expect(idle.rows).toBe(0);
    expect(idle.buffers).toBeLessThan(400);
    expect(idle.executionMs).toBeLessThan(25);

    // The cancellations of the team's members the cover reaches (the stand-in's own company), counted without the functions
    // under test.
    const [expected] = await owner.db.execute<{ team: number; home: number }>(sql`select count(*)::int as team,count(*) filter(where e.company_id=stand.company_id)::int as home
      from reporting_line l join leave_cancellation_request q on q.employment_id=l.subordinate_employment_id and q.status='pending' join employment e on e.id=l.subordinate_employment_id
      cross join (select company_id from employment where person_id=${standIn.personId}::uuid) stand where l.line_type='administrative'
       and l.manager_employment_id=(select d.subordinate_employment_id from reporting_line d join employment s on s.id=d.manager_employment_id where d.line_type='delegate' and s.person_id=${standIn.personId}::uuid)`);
    expect(expected!.team).toBe(TEAM);
    expect(expected!.home).toBeGreaterThan(5);
    const covered = await measure('standIn', standIn, waiting);
    expect(covered.rows).toBe(expected!.home);
    expect(covered.executionMs).toBeLessThan(250);
    const page = await measure('standIn, page', standIn, sql`select * from app.leave_cancellations_waiting_outside(null,200)`);
    expect(page.rows).toBe(expected!.home);
    expect(page.executionMs).toBeLessThan(250);

    // Their team's leave requests are in their ordinary list already, so this read returns none of them.
    const ordinary = await measure('standIn, requests', standIn, requests);
    expect(ordinary.rows).toBe(0);
    expect(ordinary.executionMs).toBeLessThan(250);
    const idleRequests = await measure('nobody, requests', nobody, requests);
    expect(idleRequests.rows).toBe(0);
    expect(idleRequests.executionMs).toBeLessThan(25);

    const other = await measure('claims', claims, waiting);
    expect(other.rows).toBe(0);
    expect(other.executionMs).toBeLessThan(250);
    const admin = await measure('admin', fixture.personas.group, waiting);
    expect(admin.rows).toBe(0);
    expect(admin.executionMs).toBeLessThan(100);
  }, 120_000);

  it('costs the stand-in of a unit head what the unit has waiting', async () => {
    expect(unitWaiting).toBeGreaterThan(500);
    const all = await measure('unit', unit, requests);
    expect(all.rows).toBe(unitWaiting);
    expect(all.executionMs).toBeLessThan(500);
    const later = await settled('unit, eighth read', unit, requests);
    expect(later.rows).toBe(unitWaiting);
    expect(later.executionMs).toBeLessThan(500);
    // The head themselves, by the lists of 10420 this migration builds on.
    const own = await settled('unit head, eighth read', head, requests);
    expect(own.rows).toBe(unitWaiting);
    expect(own.executionMs).toBeLessThan(1_500);
    const page = await measure('unit, page', unit, sql`select * from app.leave_requests_waiting_outside(null,200)`);
    expect(page.rows).toBe(200);
    expect(page.executionMs).toBeLessThan(500);
    const [target] = await owner.db.execute<{ id: string }>(sql`select leave_request_id as id from leave_approval_step where status='pending' and approver_kind='business_unit_head' order by id limit 1`);
    const one = await measure('unit, open', unit, sql`select app.open_leave_stand_in_decision('leave.application',${target!.id}::uuid)`);
    expect(one.rows).toBe(1);
    expect(one.executionMs).toBeLessThan(100);
  }, 120_000);

  it('costs the stand-in of a manager\'s manager no more, though the cover is asked about the superior between as well', async () => {
    const [expected] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from leave_approval_step s join employment e on e.id=s.subject_employment_id
      where s.status='pending' and s.approver_kind='manager_manager' and e.company_id=(select company_id from employment where person_id=${above.personId}::uuid)`);
    expect(expected!.n).toBeGreaterThan(5);
    const all = await measure('above', above, requests);
    expect(all.rows).toBe(expected!.n);
    expect(all.executionMs).toBeLessThan(250);
  }, 120_000);

  it('opens one decision by reading one request, not the team\'s', async () => {
    const [target] = await owner.db.execute<{ id: string }>(sql`select q.id from leave_cancellation_request q join reporting_line l on l.subordinate_employment_id=q.employment_id and l.line_type='administrative'
      join employment e on e.id=q.employment_id where q.status='pending' and e.company_id=(select company_id from employment where person_id=${standIn.personId}::uuid) order by q.id limit 1`);
    const one = await measure('standIn, one cancellation', standIn, sql`select * from app.leave_cancellations_waiting_outside(${target!.id}::uuid,1)`);
    expect(one.rows).toBe(1);
    expect(one.executionMs).toBeLessThan(100);
    const opened = await measure('standIn, open', standIn, sql`select app.open_leave_stand_in_decision('leave.cancellation',${target!.id}::uuid)`);
    expect(opened.rows).toBe(1);
    expect(opened.executionMs).toBeLessThan(100);
  }, 120_000);
});
