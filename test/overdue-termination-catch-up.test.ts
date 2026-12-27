/**
 * Rehearsal: the nightly job is switched on after being off for weeks, with terminations already past their date.
 *
 * On an installation whose nightly job never ran, a termination keyed for a future date stays "scheduled" after the date
 * has passed. This runs the REAL job (scripts/review-sweep.ts, its own process) days late, twice, after the payroll run
 * covering the leaving dates was processed and CLOSED, and pins what HR relies on:
 *   1. employment, position and manager line end on the real leaving date, not on the day the job caught up;
 *   2. the ledger keeps both: the effective date, and the day it was applied;
 *   3. no column of the closed pay period, run or payslips changes, including a leaver paid the full month because the
 *      termination was keyed after the run was closed;
 *   4. a withdrawn termination and one that is not due yet are left alone;
 *   5. a second run changes nothing at all.
 * Fictional data only. Expected pay is hand-computed: RM 3,000 basic, calendar-day proration.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee, setReportingLine } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { createMovementEvent, movementHistory, reverseMovementEvent } from '../core/movement';
import { closeBatch, createBatch, generatePayslips } from '../core/payroll';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { plusDays, rowsOf, runNightlyJob } from './helpers/nightly-job';

const TODAY = todayInKualaLumpur();
/** Next month, so every termination is keyed ahead of its date, as HR does. */
const PERIOD = (() => {
  const y = Number(TODAY.slice(0, 4)), m = Number(TODAY.slice(5, 7));
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
})();
const DAYS_IN_PERIOD = new Date(Date.UTC(Number(PERIOD.slice(0, 4)), Number(PERIOD.slice(5, 7)), 0)).getUTCDate();
const BASIC = 3000;
const proratedBasic = (days: number) => Math.round((BASIC * days * 100) / DAYS_IN_PERIOD) / 100;
/** The first night the job runs: 22, 15 and 7 days after the leaving dates below. */
const CATCH_UP_DAY = `${PERIOD}-27`;
const PAY_TABLES = ['pay_period', 'payroll_batch', 'payslip'] as const;
const ALL_TABLES = [...PAY_TABLES, 'employment', 'assignment', 'reporting_line', 'employment_review', 'domain_event', 'notification'] as const;

let b: Base;
let ic = 730000;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'notifications', 'active'); });
afterAll(closeAll);

async function hire(name: string) {
  const e = await hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `${randomUUID()}@overdue-exit.test` },
    companyId: b.companyId, departmentId: b.deptA, positionId: b.positionId, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  await setStatutoryProfileMY(adminCtx(b), { personId: e.personId, icNumber: `900101${++ic}` });
  await setCompensation(adminCtx(b), { employmentId: e.employmentId, basicSalary: BASIC, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  return e.employmentId;
}
const manages = (manager: string, subordinate: string) =>
  setReportingLine(adminCtx(b), { subordinateEmploymentId: subordinate, managerEmploymentId: manager, lineType: 'administrative', validFrom: '2024-01-01' });
const terminate = (employmentId: string, lastDay: string) =>
  createMovementEvent(adminCtx(b), { employmentId, kind: 'termination', effectiveDate: lastDay, endDate: lastDay, terminationReasonCode: 'redundancy' });
const exitRow = async (employmentId: string) => {
  const rows = (await movementHistory(adminCtx(b), employmentId)).filter((r) => r.kind !== 'hired');
  expect(rows).toHaveLength(1);
  return rows[0];
};
const employmentRow = async (id: string) => (await owner.db.select().from(schema.employment).where(eq(schema.employment.id, id)))[0];
const positionEnds = async (id: string) => (await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId, id))).map((a) => a.validTo);
const managerLineEnds = async (id: string) => (await owner.db.select().from(schema.reportingLine).where(eq(schema.reportingLine.subordinateEmploymentId, id))).map((l) => l.validTo);
const appliedEvents = async (id: string) => (await owner.db.select().from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.subjectEmploymentId, id), eq(schema.domainEvent.eventType, 'employment.movement.applied')))).map((e) => e.payload as Record<string, unknown>);

it('closes overdue leavers on their real dates, leaves closed payroll untouched, and a second run does nothing', async () => {
  const manager = await hire('Fictional Staying Manager');
  const early = await hire('Fictional Early Leaver');
  const supervisor = await hire('Fictional Leaving Supervisor');
  const report = await hire('Fictional Supervised Colleague');
  const late = await hire('Fictional Leaver Keyed After Close');
  const withdrawn = await hire('Fictional Withdrawn Leaver');
  const notDue = await hire('Fictional Later Leaver');
  for (const subordinate of [early, supervisor, late, withdrawn, notDue]) await manages(manager, subordinate);
  await manages(supervisor, report);

  await terminate(early, `${PERIOD}-05`);
  await terminate(supervisor, `${PERIOD}-20`);
  await terminate(notDue, plusDays(CATCH_UP_DAY, 3));
  await terminate(withdrawn, `${PERIOD}-08`);
  await reverseMovementEvent(adminCtx(b), { employmentId: withdrawn, movementId: (await exitRow(withdrawn)).id, reason: 'Fictional resignation withdrawn' });

  // The month is processed and closed while the job is off, then one more termination is keyed inside the closed month.
  const { batchId } = await createBatch(adminCtx(b), { companyId: b.companyId, payPeriod: PERIOD });
  await generatePayslips(adminCtx(b), { batchId });
  await closeBatch(adminCtx(b), { batchId });
  await terminate(late, `${PERIOD}-12`);

  const [run] = await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batchId));
  expect(run.status).toBe('closed');
  const basic = async (id: string) => Number((await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, id))))[0].basicSalary);
  // Pay already stopped at the leaving date although the termination had not been applied; the one keyed late was paid in full.
  expect(await basic(early)).toBeCloseTo(proratedBasic(5), 2);
  expect(await basic(supervisor)).toBeCloseTo(proratedBasic(20), 2);
  expect(await basic(late)).toBeCloseTo(BASIC, 2);

  const due: [string, string][] = [[early, `${PERIOD}-05`], [late, `${PERIOD}-12`], [supervisor, `${PERIOD}-20`]];
  for (const [id] of due) expect((await employmentRow(id)).terminatedOn).toBeNull();
  const pay = await rowsOf(b.tenantId, PAY_TABLES);
  expect(pay.payslip.length).toBeGreaterThanOrEqual(7);
  const untouched = { withdrawn: await employmentRow(withdrawn), notDue: await employmentRow(notDue), manager: await employmentRow(manager) };

  const first = await runNightlyJob(CATCH_UP_DAY);
  expect(first.code, first.out).toBe(0);
  expect(first.outcome).toBe('success');
  expect(first.out).toContain(`today ${CATCH_UP_DAY}`);
  expect(first.result.movementsApplied).toBe(3);

  for (const [id, lastDay] of due) {
    expect(await employmentRow(id)).toMatchObject({ terminatedOn: lastDay, resignationDate: lastDay, lastWorkingDate: lastDay, terminationReasonCode: 'redundancy' });
    expect(await positionEnds(id)).toEqual([lastDay]);
    expect(await managerLineEnds(id)).toEqual([lastDay]);
    expect(await exitRow(id)).toMatchObject({ status: 'applied', effectiveDate: lastDay });
    expect(await appliedEvents(id)).toEqual([expect.objectContaining({ effectiveDate: lastDay, appliedOn: CATCH_UP_DAY })]);
  }
  // The leaving supervisor's own report keeps the job but has no manager from that date, for HR to reassign.
  expect(await managerLineEnds(report)).toEqual([`${PERIOD}-20`]);
  expect((await employmentRow(report)).terminatedOn).toBeNull();

  expect(await rowsOf(b.tenantId, PAY_TABLES)).toEqual(pay);
  expect({ withdrawn: await employmentRow(withdrawn), notDue: await employmentRow(notDue), manager: await employmentRow(manager) }).toEqual(untouched);
  for (const id of [withdrawn, notDue, manager]) { expect(await positionEnds(id)).toEqual([null]); expect(await appliedEvents(id)).toEqual([]); }

  const settled = await rowsOf(b.tenantId, ALL_TABLES);
  const second = await runNightlyJob(CATCH_UP_DAY);
  expect(second.code, second.out).toBe(0);
  expect(second.result.movementsApplied).toBe(0);
  expect(await rowsOf(b.tenantId, ALL_TABLES)).toEqual(settled);
}, 300_000);
