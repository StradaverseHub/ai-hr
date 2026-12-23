/** SCALE-AND-RELEASE-RULES: 70 populated companies and 1,050 employments, each with one pending leave request and one
 * pending resignation. One person manages a team in the first company and is HR Admin of the second company and of a parent
 * company. Their lists offer exactly what the manifest below says, whichever way they are read: by the list owners, which ask
 * the gates themselves, and by Home's one statement, which holds the gates' SQL copies. The HR role's companies are read
 * once, not once per request. Owner bulk rows are synthetic fixtures, never an application write path. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { withTenant, type SessionContext } from '../db/client';
import { preparedReadCounts } from '../db/prepared-read';
import * as schema from '../db/schema';
import { accountTaskStatement, accountTaskStatementSections, readAccountTaskBundle } from '../core/account-task-bundle';
import { pendingResignationTaskMetadata } from '../core/offboarding';
import { pendingLeaveTaskMetadata } from '../packs/leave/service';
import { observeNativeRead } from './helpers/native-read-observer';
import { closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase } from './harness';

beforeAll(async () => { await migrateTestDb(); await resetDb(); });
afterAll(closeAll);

const COMPANIES = 70, PER_COMPANY = 15;
/** Every shape of a request's current level, in turn. `null` is a request without levels: the Direct Superior decides. */
const LEVELS = [null, 'direct_manager', 'hr_admin', 'payroll', 'manager_manager'] as const;
type Row = { n: number; company: number; companyId: string; slot: number; level: (typeof LEVELS)[number]; personId: string; employmentId: string; leaveId: string; resignationId: string };

it('reads the companies of an HR role once and offers exactly their employees, beside the person\'s own team', async () => {
  const b = await seedBase(), companyIds = [b.companyId, ...Array.from({ length: COMPANIES - 1 }, () => randomUUID())];
  // The role: company 1, and company 2, which is the parent of company 3.
  await owner.db.insert(schema.company).values(companyIds.slice(1).map((id, i) => ({ id, tenantId: b.tenantId, legalName: `Fictional scale company ${String(i + 1).padStart(2, '0')}`,
    parentCompanyId: i + 1 === 3 ? companyIds[2] : null })).sort((x, y) => Number(x.parentCompanyId != null) - Number(y.parentCompanyId != null)));
  const rows: Row[] = Array.from({ length: COMPANIES * PER_COMPANY }, (_, n) => {
    const company = Math.floor(n / PER_COMPANY), slot = n % PER_COMPANY;
    return { n, company, companyId: companyIds[company], slot, level: LEVELS[slot % LEVELS.length], personId: randomUUID(), employmentId: randomUUID(), leaveId: randomUUID(), resignationId: randomUUID() };
  });
  // In the first company: `who` (slot 0) leads slots 1 to 8, and slot 1 leads slots 9 to 14.
  const who = rows[0], deputy = rows[1];
  const lines = rows.filter((row) => row.company === 0 && row !== who).map((row) => ({ subordinate: row.employmentId, manager: (row.slot <= 8 ? who : deputy).employmentId }));
  const json = JSON.stringify(rows), tenant = sql`${b.tenantId}::uuid`;
  const from = sql`from jsonb_to_recordset(${json}::jsonb) as x(n int,"companyId" uuid,level text,"personId" uuid,"employmentId" uuid,"leaveId" uuid,"resignationId" uuid)`;
  await owner.db.execute(sql`insert into person(id,tenant_id,full_name,primary_email) select x."personId",${tenant},'Fictional Scale '||x.n,x."personId"::text||'@scale.example.test' ${from}`);
  await owner.db.execute(sql`insert into employment(id,tenant_id,person_id,company_id,hired_on,employee_code) select x."employmentId",${tenant},x."personId",x."companyId",'2024-01-01','HR-SCALE-'||x.n ${from}`);
  await owner.db.execute(sql`insert into reporting_line(tenant_id,subordinate_employment_id,manager_employment_id,line_type,valid_from)
    select ${tenant},x.subordinate,x.manager,'administrative','2024-01-01' from jsonb_to_recordset(${JSON.stringify(lines)}::jsonb) as x(subordinate uuid,manager uuid)`);
  await owner.db.execute(sql`insert into leave_request(id,tenant_id,employment_id,leave_type_id,start_date,end_date,days,status,created_at)
    select x."leaveId",${tenant},x."employmentId",${b.annualLeaveTypeId}::uuid,'2027-03-01','2027-03-01',1,'pending',now()-x.n*interval '1 second' ${from}`);
  await owner.db.execute(sql`insert into leave_approval_step(tenant_id,leave_request_id,subject_employment_id,step_index,approver_kind,status)
    select ${tenant},x."leaveId",x."employmentId",0,x.level,'pending' ${from} where x.level is not null`);
  await owner.db.execute(sql`insert into resignation_request(id,tenant_id,employment_id,person_id,last_working_day,reason,status)
    select x."resignationId",${tenant},x."employmentId",x."personId",'2027-06-30','Fictional reason','pending' ${from}`);
  const userId = await createAppUser(b.tenantId, who.personId, 'manager');
  await owner.db.insert(schema.roleAssignment).values([1, 2].map((company) => ({ tenantId: b.tenantId, appUserId: userId, role: 'hr_admin' as const, companyId: companyIds[company] })));
  const ctx: SessionContext = { tenantId: b.tenantId, userId, personId: who.personId, roles: ['manager', 'hr_admin'], entitlements: harnessSnapshot(b.tenantId),
    grants: [{ role: 'manager', companyId: null }, ...[1, 2].map((company) => ({ role: 'hr_admin', companyId: companyIds[company] }))] };

  // The manifest: every request of companies 1, 2 and 3; in the first company, what a manager decides and nothing else.
  const asHr = rows.filter((row) => [1, 2, 3].includes(row.company));
  const asManager = rows.filter((row) => row.company === 0 && row !== who && (row.slot <= 8 ? row.level === null || row.level === 'direct_manager' : row.level === 'manager_manager'));
  expect({ asHr: asHr.length, asManager: asManager.length }).toEqual({ asHr: 45, asManager: 5 });
  const leave = [...asHr, ...asManager].map((row) => row.leaveId).sort(), resignations = asHr.map((row) => row.resignationId).sort();
  const ids = (tasks: readonly { id: string }[] | null | undefined) => tasks?.map((task) => task.id).sort();

  const owners = observeNativeRead();
  try {
    expect(ids(await pendingLeaveTaskMetadata(ctx)), 'the leave list itself').toEqual(leave);
    expect(ids(await pendingResignationTaskMetadata(ctx)), 'the resignation list itself').toEqual(resignations);
  } finally { owners.restore(); }
  // One read of the role's companies for each list; no list asks about one employee at a time.
  expect(owners.queries.filter((query) => query.sql.includes('employment_admin_maps'))).toHaveLength(2);
  expect(owners.queries.filter((query) => query.sql.includes('can_admin_employment'))).toHaveLength(0);

  const modules = { attendance: true, claims: true, performance: false, rewards: false, lifecycle: false }, read = { personal: false, notices: false };
  // A process keeps the plans of two texts of this statement (db/prepared-read.ts). This role's text is a third one: it is
  // sent without a name, so it never takes the place of the text every employee sends.
  const named = () => { const sent = preparedReadCounts().get('account-tasks'); return (sent?.prepared ?? 0) + (sent?.overflow ?? 0); }, before = named();
  const bundle = await readAccountTaskBundle(ctx, modules, read);
  expect(named(), 'the statement of an HR role for named companies').toBe(before);
  await readAccountTaskBundle({ ...ctx, roles: ['manager'], grants: [{ role: 'manager', companyId: null }] }, modules, read);
  expect(named(), 'the statement of a manager').toBe(before + 1);
  expect(ids(bundle?.leave), 'Home\'s statement: leave').toEqual(leave);
  expect(ids(bundle?.resignations), 'Home\'s statement: resignations').toEqual(resignations);
  const text = await withTenant(ctx, async (tx) => new PgDialect().sqlToQuery(accountTaskStatement(accountTaskStatementSections(tx, ctx, modules, read), ctx)).sql);
  expect(text.split('employment_admin_maps').length - 1, 'one read of the role\'s companies for every section').toBe(1);
  expect(text).not.toContain('can_admin_employment');
}, 120_000);
