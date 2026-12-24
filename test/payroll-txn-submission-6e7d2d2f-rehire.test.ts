/** Board 6e7d2d2f stage 1 — which employment PERIOD an Employee ID names in Payroll › Transaction Submission
 * (core/payroll-txn-submission.ts through the shared resolver lib/employee-code-period.ts, board a1412a3d), against the
 * real database. Fictional people, codes and amounts only.
 *
 * Since migration 9690 a rehired person may keep their Employee ID, so one code can name several periods of ONE
 * person. It proves, with fixed fixture dates as the independent expected values:
 *  (a) a typed or imported row WITH a date takes the period current on that date (and a date between two periods
 *      takes the period that followed it);
 *  (b) a row WITHOUT a date takes the one period that overlaps the pay month: the earlier period, which ended
 *      before the month, would have been reported "not employed in the payroll month", and is not;
 *  (c) a row without a date where two periods overlap the month is refused as "choose an employee" (never picked);
 *      two PEOPLE sharing a code cannot exist at all (9690's exclusion constraint), which is asserted directly;
 *  (d) the period facts the definer returns for the resolver (person, period end/order/start) never reach the
 *      employee search result. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import {
  SubmissionError, addSubmissionLine, createSubmission, getSubmission, importSubmissionLines, searchSubmitterEmployees,
} from '../packs/payroll/service';
import { giveSubmissionAccess } from './helpers/payroll-submission-config';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const PERIOD = '2026-11';
const TODAY = '2026-11-20';
const HEADER = 'Employee ID,Employee Name (Optional),Month with Year,Pay Cycle,Pay Item,Effective Date,Input Type,Quantity,Amount,Remark';

let base: Base;
let admin: SessionContext;
let submitter: SessionContext;
let allowanceId: string;
let configId: string;

async function person(name: string) {
  const [p] = await owner.db.insert(schema.person).values({ tenantId: base.tenantId, fullName: name, primaryEmail: `${randomUUID()}@fixture.test` })
    .returning({ id: schema.person.id });
  return p.id;
}
async function period(personId: string, code: string, hiredOn: string, terminatedOn: string | null) {
  const [e] = await owner.db.insert(schema.employment).values({ tenantId: base.tenantId, companyId: base.companyId, personId, hiredOn, employeeCode: code,
    ...(terminatedOn ? { terminatedOn } : {}) }).returning({ id: schema.employment.id });
  return e.id;
}
/** One person, one kept Employee ID, two periods: the first ends `firstEnds`, the second starts `secondStarts`. */
async function rehired(name: string, code: string, firstEnds: string, secondStarts: string) {
  const personId = await person(name);
  const first = await period(personId, code, '2024-01-01', firstEnds);
  const second = await period(personId, code, secondStarts, null);
  return { personId, first, second, code, name };
}
const draft = (employeeCode: string, txnDate: string, amount = '10.00') =>
  ({ employeeCode, componentId: allowanceId, txnDate, unit: null, quantity: null, amount, remarks: null });
const versionOf = async (id: string) => (await owner.db.select({ v: schema.payrollTxnSubmission.version }).from(schema.payrollTxnSubmission)
  .where(eq(schema.payrollTxnSubmission.id, id)))[0].v;
const problemsOf = (p: Promise<unknown>) => p.then(() => 'ok' as const, (e: unknown) => {
  if (e instanceof SubmissionError) return e.detail?.problems ?? e.code;
  throw e;
});
async function newSubmission() {
  const { id } = await createSubmission(submitter, { companyId: base.companyId, payPeriod: PERIOD, today: TODAY });
  return id;
}
const linesOf = async (id: string) => (await getSubmission(submitter, id))!.lines
  .map((l) => ({ employmentId: l.employmentId, txnDate: l.txnDate, source: l.source }));

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  await setModule(base.tenantId, 'payroll', 'active');
  await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  admin = { ...(await entitledCtx(base)), grants: [{ role: 'hr_admin', companyId: null }] };
  const [c] = await owner.db.execute<{ id: string }>(sql`insert into pay_component (tenant_id, code, name, kind)
    values (${base.tenantId}::uuid, 'RH_ALLOW', 'Fictional rehire allowance', 'allowance'::pay_component_kind) returning id`);
  allowanceId = c.id;
  const clerkPerson = await person('Fictional Rehire Clerk');
  await period(clerkPerson, 'RH-CLERK', '2024-01-01', null);
  const [u] = await owner.db.insert(schema.appUser).values({ tenantId: base.tenantId, workosUserId: `user_${randomUUID()}`, personId: clerkPerson })
    .returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId: base.tenantId, appUserId: u.id, companyId: null, role: 'employee' });
  submitter = { ...(await entitledCtx(base, ['employee'])), userId: u.id, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
  configId = (await giveSubmissionAccess(admin, { companyIds: [base.companyId], appUserId: u.id, componentIds: [allowanceId] })).id;
});

describe('6e7d2d2f × a1412a3d: an Employee ID kept across a rehire names the right period', () => {
  it('(a) a typed row with a date takes the period current on that date', async () => {
    // First period ends 12 Nov, second starts 16 Nov: both overlap the November pay month.
    const r = await rehired('Fictional Rehired Nadia', 'RH-001', '2026-11-12', '2026-11-16');
    const id = await newSubmission();
    await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: draft(r.code, '2026-11-10') });
    await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: draft(r.code, '2026-11-20', '11.00') });
    // A date between the periods (14 Nov) belongs to the period that followed it.
    await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: draft(r.code, '2026-11-14', '12.00') });
    expect(await linesOf(id)).toEqual([
      { employmentId: r.first, txnDate: '2026-11-10', source: 'manual' },
      { employmentId: r.second, txnDate: '2026-11-20', source: 'manual' },
      { employmentId: r.second, txnDate: '2026-11-14', source: 'manual' },
    ]);
  });

  it('(a) an imported row with a date takes the period current on that date', async () => {
    const r = await rehired('Fictional Rehired Wei', 'RH-002', '2026-11-12', '2026-11-16');
    const id = await newSubmission();
    const csv = [HEADER, `${r.code},,${PERIOD},,RH_ALLOW,2026-11-05,,,20.00,`, `${r.code},,${PERIOD},,RH_ALLOW,2026-11-25,,,21.00,`].join('\n');
    const result = await importSubmissionLines(submitter, { id, expectedVersion: await versionOf(id), csvText: csv });
    expect({ added: result.added, errors: result.errors }).toEqual({ added: 2, errors: [] });
    expect(await linesOf(id)).toEqual([
      { employmentId: r.first, txnDate: '2026-11-05', source: 'import' },
      { employmentId: r.second, txnDate: '2026-11-25', source: 'import' },
    ]);
  });

  it('(b) a row without a date takes the one period that overlaps the pay month', async () => {
    // First period ended 30 Sep, before November; the second started 1 Nov. Only the second overlaps the month. A row
    // still needs a date to be saved, so the only problem reported is the date: had the ended period been chosen,
    // "not employed in the payroll month" would be reported as well.
    const r = await rehired('Fictional Rehired Arjun', 'RH-003', '2026-09-30', '2026-11-01');
    const id = await newSubmission();
    expect(await problemsOf(addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: draft(r.code, '') }))).toEqual(['date']);
    const csv = [HEADER, `${r.code},,${PERIOD},,RH_ALLOW,,,,20.00,`].join('\n');
    const result = await importSubmissionLines(submitter, { id, expectedVersion: await versionOf(id), csvText: csv });
    expect(result.errors.map((e) => [e.rowNumber, e.problems])).toEqual([[2, ['date']]]);
    // Control: the same person's dated row in the month lands on the second period.
    await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: draft(r.code, '2026-11-03') });
    expect(await linesOf(id)).toEqual([{ employmentId: r.second, txnDate: '2026-11-03', source: 'manual' }]);
  });

  it('(c) a row without a date where two periods overlap the month is refused as "choose an employee"', async () => {
    const r = await rehired('Fictional Rehired Siew Ling', 'RH-004', '2026-11-12', '2026-11-16');
    const id = await newSubmission();
    expect(await problemsOf(addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: draft(r.code, '') }))).toEqual(['employee', 'date']);
    const csv = [HEADER, `${r.code},,${PERIOD},,RH_ALLOW,,,,20.00,`].join('\n');
    const result = await importSubmissionLines(submitter, { id, expectedVersion: await versionOf(id), csvText: csv });
    expect(result.errors.map((e) => [e.rowNumber, e.problems])).toEqual([[2, ['employee', 'date']]]);
    expect(await linesOf(id)).toEqual([]);
  });

  it('(c) two different people can never share an Employee ID (9690), so no row can be resolved across people', async () => {
    const first = await person('Fictional Code Holder Ravi');
    await period(first, 'RH-005', '2024-01-01', null);
    const second = await person('Fictional Code Claimant Mei');
    const refused = await period(second, 'RH-005', '2025-01-01', null).then(() => 'written', (e: unknown) => (e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code);
    expect(refused).toBe('23P01');
    const rows = await owner.client<{ n: number }[]>`select count(*)::int as n from employment where tenant_id = ${base.tenantId}::uuid and employee_code = 'RH-005'`;
    expect(rows[0].n).toBe(1);
  });

  it('(d) the employee search returns identification only, never the period facts', async () => {
    const r = await rehired('Fictional Rehired Kavitha', 'RH-006', '2026-11-12', '2026-11-16');
    const found = await searchSubmitterEmployees(submitter, { configId, companyId: base.companyId, payPeriod: PERIOD, term: 'Kavitha' });
    expect(found.map((e) => e.employmentId).sort()).toEqual([r.first, r.second].sort());
    for (const e of found) {
      expect(Object.keys(e).sort()).toEqual(['employedInPeriod', 'employeeCode', 'employmentId', 'name', 'rows', 'self']);
      expect(e).toEqual({ employmentId: expect.any(String), employeeCode: 'RH-006', name: r.name, employedInPeriod: true, rows: 0, self: false });
      expect(JSON.stringify(e)).not.toContain(r.personId);
      for (const leaked of ['personId', 'person_id', 'facts', 'period_end', 'periodEnd', 'period_order', 'period_start'])
        expect(Object.prototype.hasOwnProperty.call(e, leaked)).toBe(false);
    }
  });
});
