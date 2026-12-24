/**
 * 7ee0135e r2 — "Edit start date" on Profile > Leave > Benefit Effective, against a real database, through the real
 * server action (session, translations and Next.js edges mocked; the words are the real messages/en.json).
 *
 * Pinned:
 *   • The date moves in ONE place: the Employment History event is corrected with its reason in the audit trail, the card
 *     and Employment History name the same date, the earlier row ends the day before, and every other value the event
 *     recorded (grade, salary) is kept.
 *   • The employee's grade, leave balance, leave ledger and recalculation history do not change when nothing is due; when
 *     a recalculation really is due, its record carries the corrected date.
 *   • The period tables recorded for the old date are marked replaced and recorded again for the new one, in the same
 *     transaction as the correction.
 *   • Every refusal is the service's, whatever is posted: dates, reason, older / first / stale events, a later event,
 *     administrators only, inside their own scope and permission. A refusal writes nothing.
 *   • Closed payroll: refused without the confirmation, in Employment History's words; with it, saved and paid payroll
 *     unchanged.
 *   • Read budget of correctBenefitStartDateAction (ADR 0181).
 * Expected values are written out literally here, independent of the code under test. Fictional fixtures only.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const edge = vi.hoisted(() => ({ session: null as unknown, revalidated: 0 }));
vi.mock('../lib/authz', () => ({ requireAdmin: async () => edge.session }));
vi.mock('next/cache', () => ({ revalidatePath: () => { edge.revalidated += 1; } }));
vi.mock('next/navigation', () => ({ redirect: () => { throw new Error('NEXT_REDIRECT'); }, unstable_rethrow: () => undefined }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return { getTranslations: async (namespace?: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never }), getLocale: async () => 'en' };
});

import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
// Before the actions: core/movement and core/hire-correction import each other, and the actions module alone starts that
// cycle from hire-correction, which leaves movement's list of event types with a hole. The page loads movement first too.
import { createMovementEvent, movementHistory } from '../core/movement';
import { correctBenefitStartDateAction } from '../app/admin/personnel/[employmentId]/actions';
import { previewAccessConfiguration, saveAccessConfiguration } from '../core/access-configuration';
import { accessConfigurationStore } from '../core/access-configuration-store';
import { benefitEffectivePeriodsFor } from '../core/benefit-effective';
import { correctBenefitStartDate } from '../core/benefit-start-date';
import { setCompensation } from '../core/comp';
import { createEligibilityRule, createEntitlementTemplate } from '../core/entitlement-template';
import { openLeaveYear, reprojectEntitlementForEmployment } from '../core/leave';
import { hireEmployee } from '../core/org';
import { leaveBalances } from '../core/read';
import { workforceEmploymentAccess } from '../core/workforce-access';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addCalendarDays } from '../lib/hr-date-calendar';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';

const HIRED = '2025-01-01';
const PROMOTED = '2025-12-31';
const CORRECTED = '2026-01-01';
const REASON = 'Fictional: the new grade starts with the new year';

let b: Base;
let ctx: SessionContext;
let company2: string;
let jg1: string;
let jg2: string;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  ctx = adminCtx(b);
  edge.session = ctx;
  edge.revalidated = 0;
  company2 = (await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Beta Sdn Bhd', country: 'MY' }).returning({ id: schema.company.id }))[0].id;
  const grade = async (code: string) => (await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code, name: code }).returning({ id: schema.jobGrade.id }))[0].id;
  jg1 = await grade('JG1');
  jg2 = await grade('JG2');
  for (const [name, gradeId, days] of [['Fictional JG1 Standard', jg1, 14], ['Fictional JG2 Standard', jg2, 18]] as const) {
    const template = await createEntitlementTemplate(ctx, { leaveTypeId: b.annualLeaveTypeId, name, serviceBands: [{ fromYears: 0, toYears: null, days }], validFrom: '2020-01-01' });
    await createEligibilityRule(ctx, { name: `${name} rule`, templateLineageId: template.lineageId, criteria: { gradeIds: [gradeId] }, validFrom: '2020-01-01' });
  }
});
afterAll(closeAll);

async function hire(code: string, superior?: string) {
  const { employmentId } = await hireEmployee(ctx, {
    person: { fullName: 'Fictional Start Date ' + code, primaryEmail: `${randomUUID()}@fixture.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: HIRED, employeeCode: code, gradeId: jg1, reportingManagerEmploymentId: superior,
    grantLeaveTypes: [{ id: b.annualLeaveTypeId, code: 'ANNUAL' }],
  });
  await setCompensation(ctx, { employmentId, basicSalary: 3000, effectiveFrom: HIRED });
  return employmentId;
}
/** JG1 from 01-Jan-2025, JG2 (with a salary) from 31-Dec-2025: the plan's own example. */
async function promoted(code: string) {
  const id = await hire(code);
  await createMovementEvent(ctx, { employmentId: id, kind: 'promotion', effectiveDate: PROMOTED, gradeId: jg2, basicSalary: 4500, remarks: 'Fictional promotion' });
  return id;
}
const card = async (id: string, as: SessionContext = ctx) => benefitEffectivePeriodsFor(as, id, todayInKualaLumpur());
const shape = (rows: Awaited<ReturnType<typeof card>>) => rows!.map((r) => [r.startDate, r.endDate, r.gradeName]);
const liveMovement = async (id: string, kind = 'promotion') => (await movementHistory(ctx, id)).find((r) => r.kind === kind && r.status === 'applied')!;
const gradeOf = async (id: string) => (await owner.db.select({ gradeId: schema.employment.gradeId }).from(schema.employment).where(eq(schema.employment.id, id)))[0].gradeId;
const events = (id: string) => owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.subjectEmploymentId, id)).orderBy(asc(schema.domainEvent.sequence));
const ledger = (id: string) => owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, id)).orderBy(asc(schema.leaveLedger.id));
const recalcs = (id: string) => owner.db.select().from(schema.leaveEntitlementRecalcAudit).where(eq(schema.leaveEntitlementRecalcAudit.employmentId, id)).orderBy(asc(schema.leaveEntitlementRecalcAudit.id));
const annualSnapshots = async (id: string) => (await owner.db.select().from(schema.benefitPeriodSnapshot)
  .where(and(eq(schema.benefitPeriodSnapshot.employmentId, id), eq(schema.benefitPeriodSnapshot.leaveTypeId, b.annualLeaveTypeId))));

type Post = { movementId?: string; date?: string; reason?: string; confirmed?: boolean; extra?: Record<string, string> };
async function post(employmentId: string, p: Post = {}) {
  const data = new FormData();
  data.set('employmentId', employmentId);
  data.set('movementId', p.movementId ?? (await card(employmentId, ctx))!.find((r) => r.startDateLock === null)?.movementId ?? '');
  data.set('effectiveDate', p.date ?? CORRECTED);
  data.set('reason', p.reason ?? REASON);
  if (p.confirmed) data.set('acknowledgeClosedPayroll', '1');
  for (const [key, value] of Object.entries(p.extra ?? {})) data.set(key, value);
  return correctBenefitStartDateAction(data);
}
/** A refusal says this sentence and leaves the employee's events, grade and card exactly as they were. */
async function expectRefused(id: string, p: Post, message: string) {
  const before = { events: await events(id), grade: await gradeOf(id), card: await card(id) };
  expect(await post(id, p)).toEqual({ status: 'refused', message });
  expect({ events: await events(id), grade: await gradeOf(id), card: await card(id) }).toEqual(before);
}

async function closePayroll(id: string, period: string) {
  const [month] = await owner.db.insert(schema.payPeriod).values({ tenantId: b.tenantId, companyId: b.companyId, period, status: 'closed' }).returning({ id: schema.payPeriod.id });
  const [batch] = await owner.db.insert(schema.payrollBatch).values({ tenantId: b.tenantId, companyId: b.companyId, payPeriodId: month.id, payPeriod: period, batchDate: `${period}-25`, status: 'closed' }).returning({ id: schema.payrollBatch.id });
  await owner.db.insert(schema.payslip).values({ tenantId: b.tenantId, batchId: batch.id, employmentId: id, basicSalary: '3000.00', grossPay: '3000.00', statutory: {}, totalDeductions: '0.00', netPay: '3000.00', employerCost: '3000.00' });
  return async () => ({
    batch: await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batch.id)),
    slip: await owner.db.select().from(schema.payslip).where(eq(schema.payslip.employmentId, id)),
  });
}
/** The salary, department and superior records in force, oldest first: [value, from, to]. Read straight from the tables. */
const salaries = async (id: string) => (await owner.db.select().from(schema.compensation)
  .where(and(eq(schema.compensation.employmentId, id), isNull(schema.compensation.supersededAt))).orderBy(asc(schema.compensation.validFrom)))
  .map((r) => [Number(r.basicSalary), r.validFrom, r.validTo]);
const departments = async (id: string) => (await owner.db.select().from(schema.assignment)
  .where(and(eq(schema.assignment.employmentId, id), isNull(schema.assignment.supersededAt))).orderBy(asc(schema.assignment.validFrom)))
  .map((r) => [r.departmentId === b.deptA ? 'A' : r.departmentId === b.deptB ? 'B' : r.departmentId, r.validFrom, r.validTo]);
const superiors = async (id: string) => (await owner.db.select().from(schema.reportingLine)
  .where(and(eq(schema.reportingLine.subordinateEmploymentId, id), eq(schema.reportingLine.lineType, 'administrative'), isNull(schema.reportingLine.supersededAt)))
  .orderBy(asc(schema.reportingLine.validFrom))).map((r) => [r.managerEmploymentId, r.validFrom, r.validTo]);
/** The dates from which Cheque is the recorded payment method. */
const chequeFrom = async (id: string) => (await owner.db.execute<{ on: string }>(sql`select effective_on::text as on from employment_payment_method_history
  where employment_id=${id}::uuid and payment_method='cheque' and superseded_at is null order by effective_on`)).map((r) => r.on);

describe('7ee0135e r2 · the periods and what each start date offers', () => {
  it('hire on JG1 and a promotion to JG2: the current row has no end date, the earlier row ends the day before', async () => {
    const id = await promoted('BSD-PERIODS');
    const rows = (await card(id))!;
    expect(shape(rows)).toEqual([['2025-12-31', null, 'JG2'], ['2025-01-01', '2025-12-30', 'JG1']]);
    expect(rows.map((r) => r.startDateLock)).toEqual([null, 'firstPeriod']);
    expect(rows[0].movementId).toBe((await liveMovement(id)).id);
    expect(rows[1].movementId).toBeNull();
  });

  it('only the current row can be edited, and only while its event is the latest one that changed the details', async () => {
    const id = await promoted('BSD-LOCKS');
    await createMovementEvent(ctx, { employmentId: id, kind: 'demotion', effectiveDate: '2026-02-01', gradeId: jg1 });
    expect((await card(id))!.map((r) => [r.startDate, r.startDateLock])).toEqual([['2026-02-01', null], ['2025-12-31', 'laterEvent'], ['2025-01-01', 'firstPeriod']]);
    await createMovementEvent(ctx, { employmentId: id, kind: 'salaryAdjustment', effectiveDate: '2026-03-01', basicSalary: 4700 });
    expect((await card(id))!.map((r) => r.startDateLock)).toEqual(['laterEvent', 'laterEvent', 'firstPeriod']);
  });

  it('an event scheduled for the future changed nothing yet, so it does not lock the current row', async () => {
    const id = await promoted('BSD-FUTURE');
    await createMovementEvent(ctx, { employmentId: id, kind: 'demotion', effectiveDate: addCalendarDays(todayInKualaLumpur(), 30), gradeId: jg1 });
    const current = (await card(id))!.find((r) => r.endDate === null || r.startDate === PROMOTED)!;
    expect([current.startDate, current.startDateLock]).toEqual([PROMOTED, null]);
    expect(await post(id)).toMatchObject({ status: 'saved' });
    expect((await liveMovement(id)).effectiveDate).toBe(CORRECTED);
  });
});

describe('7ee0135e r2 · saving a corrected start date', () => {
  it('moves the Employment History event with its reason; the grade, leave and recalculation history stay as they are', async () => {
    const id = await hire('BSD-SAVE');
    // The leave year is opened on JG1 (14 days) and the promotion's own recompute posts the difference to JG2 (18 days),
    // as the screens do, so nothing is due when the date is corrected.
    await openLeaveYear(ctx, { year: Number(todayInKualaLumpur().slice(0, 4)), employmentIds: [id] });
    await createMovementEvent(ctx, { employmentId: id, kind: 'promotion', effectiveDate: PROMOTED, gradeId: jg2, basicSalary: 4500, remarks: 'Fictional promotion' });
    await reprojectEntitlementForEmployment(ctx, { employmentId: id, trigger: 'movement_recorded', gradeBefore: { gradeId: jg1 }, changeEffectiveOn: PROMOTED });
    const before = { ledger: await ledger(id), recalcs: await recalcs(id), balances: await leaveBalances(ctx, id), original: await liveMovement(id) };
    expect(before.ledger.length).toBeGreaterThan(0);
    expect(before.recalcs.length).toBeGreaterThan(0);

    expect(await post(id)).toEqual({ status: 'saved', message: 'Start date saved: 01-Jan-2026. Employment History shows the same date.' });

    // One date on both screens, and the earlier row ends the day before it.
    const rows = (await card(id))!;
    expect(shape(rows)).toEqual([['2026-01-01', null, 'JG2'], ['2025-01-01', '2025-12-31', 'JG1']]);
    const history = await movementHistory(ctx, id);
    const live = history.filter((r) => r.kind === 'promotion' && r.status === 'applied');
    expect(live.map((r) => r.effectiveDate)).toEqual(['2026-01-01']);
    expect(rows[0].movementId).toBe(live[0].id);
    expect(live[0].remarks).toBe('Fictional promotion');
    // The original stays in the history as corrected, with the reason in the audit trail.
    expect(history.find((r) => r.id === before.original.id)?.status).toBe('reversed');
    const reversal = (await events(id)).filter((e) => e.eventType === 'employment.movement.reversed');
    expect(reversal.map((e) => e.payload)).toEqual([expect.objectContaining({ movementId: before.original.id, effectiveDate: PROMOTED, reason: REASON, corrected: true })]);
    // Everything else the event recorded is kept, and the salary it set moves with it.
    expect(await gradeOf(id)).toBe(jg2);
    const salary = await owner.db.select().from(schema.compensation).where(and(eq(schema.compensation.employmentId, id), sql`valid_to is null and superseded_at is null`));
    expect(salary.map((r) => [Number(r.basicSalary), r.validFrom])).toEqual([[4500, '2026-01-01']]);
    // No difference is due: not one leave row, balance or recalculation record is added or changed.
    expect(await ledger(id)).toEqual(before.ledger);
    expect(await recalcs(id)).toEqual(before.recalcs);
    expect(await leaveBalances(ctx, id)).toEqual(before.balances);
    // The page is drawn again by the pop-up, keeping its frame: the action invalidates nothing.
    expect(edge.revalidated).toBe(0);
  });

  it('a recalculation that is still due is recorded against the corrected date', async () => {
    const id = await hire('BSD-DUE');
    await openLeaveYear(ctx, { year: Number(todayInKualaLumpur().slice(0, 4)), employmentIds: [id] });
    // Recorded without the screen's recompute: the posted entitlement is still JG1's 14 days.
    await createMovementEvent(ctx, { employmentId: id, kind: 'promotion', effectiveDate: PROMOTED, gradeId: jg2 });
    expect(await recalcs(id)).toEqual([]);
    const today = todayInKualaLumpur();
    expect(await post(id, { date: today })).toMatchObject({ status: 'saved' });
    const [record, ...more] = (await recalcs(id)).filter((r) => r.leaveTypeId === b.annualLeaveTypeId);
    expect(more).toEqual([]);
    expect(record).toMatchObject({ reason: 'movement_recorded', changeEffectiveOn: today, newGradeId: jg2, previousGradeId: jg2 });
    expect(Number(record.delta)).toBeGreaterThan(0);
  });

  it('marks the tables recorded for the old date replaced and records them again for the new one', async () => {
    const id = await promoted('BSD-SNAP');
    const [old, ...none] = await annualSnapshots(id);
    expect(none).toEqual([]);
    expect(old).toMatchObject({ periodStart: '2025-01-01', periodEnd: '2025-12-30', gradeId: jg1, templateName: 'Fictional JG1 Standard', replacedAt: null });
    expect(await post(id)).toMatchObject({ status: 'saved' });
    const after = await annualSnapshots(id);
    expect(after).toHaveLength(2);
    expect(after.find((r) => r.id === old.id)!.replacedAt).not.toBeNull();
    const current = after.find((r) => r.id !== old.id)!;
    expect(current).toMatchObject({ periodStart: '2025-01-01', periodEnd: '2025-12-31', gradeId: jg1, templateName: 'Fictional JG1 Standard', replacedAt: null });
    const past = (await card(id))![1];
    expect(past.tables?.find((t) => t.leaveTypeId === b.annualLeaveTypeId)?.tableName).toBe('Fictional JG1 Standard');
    // Same transaction: the database's now() is the transaction's start, and all three writes carry the same instant.
    const stamps = await owner.db.execute<{ at: string }>(sql`select replaced_at::text as at from benefit_period_snapshot where id=${old.id}::uuid
      union select recorded_at::text from benefit_period_snapshot where id=${current.id}::uuid
      union select occurred_at::text from domain_event where subject_employment_id=${id}::uuid and event_type='employment.movement.reversed'`);
    expect(stamps).toHaveLength(1);
  });

  it('a correction refused after the event was rolled back leaves the recorded tables as they were', async () => {
    const id = await promoted('BSD-ATOMIC');
    const before = { snapshots: await annualSnapshots(id), events: await events(id) };
    const [current] = (await card(id))!;
    await expect(withTenant(ctx, async (tx) => {
      const { editMovementEventTx } = await import('../core/movement');
      await editMovementEventTx(tx, ctx, { employmentId: id, movementId: current.movementId!, kind: 'promotion', gradeId: jg2, basicSalary: 4500, effectiveDate: CORRECTED, reason: REASON });
      throw new Error('fictional failure after the correction');
    })).rejects.toThrow('fictional failure after the correction');
    expect({ snapshots: await annualSnapshots(id), events: await events(id) }).toEqual(before);
  });

  it('takes nothing else from the form: a posted grade, salary or event type is ignored', async () => {
    const id = await promoted('BSD-FORGED');
    expect(await post(id, { extra: { gradeId: jg1, basicSalary: '9999', kind: 'demotion', companyId: company2 } })).toMatchObject({ status: 'saved' });
    expect(await gradeOf(id)).toBe(jg2);
    const live = await liveMovement(id);
    expect([live.kind, live.effectiveDate]).toEqual(['promotion', CORRECTED]);
    const salary = await owner.db.select().from(schema.compensation).where(and(eq(schema.compensation.employmentId, id), sql`valid_to is null and superseded_at is null`));
    expect(salary.map((r) => Number(r.basicSalary))).toEqual([4500]);
  });
});

describe('7ee0135e r2 · refusals are the service\'s, whatever is posted', () => {
  it('the date rules and the reason', async () => {
    const id = await promoted('BSD-DATES');
    await expectRefused(id, { date: HIRED }, 'The start date must be after the previous row’s start date (01-Jan-2025).');
    await expectRefused(id, { date: '2024-06-01' }, 'The start date must be after the previous row’s start date (01-Jan-2025).');
    await expectRefused(id, { date: addCalendarDays(todayInKualaLumpur(), 1) }, 'The start date cannot be later than today. Schedule a future change in Employment History.');
    await expectRefused(id, { date: PROMOTED }, 'This is already the start date.');
    for (const date of ['', '2026-02-30', 'tomorrow']) await expectRefused(id, { date }, 'Enter a valid start date.');
    for (const reason of ['', '   ']) await expectRefused(id, { reason }, 'Enter a reason for the correction.');
    // The day after the previous start and today are both allowed.
    expect(await post(id, { date: '2025-01-02' })).toMatchObject({ status: 'saved' });
    expect(await post(id, { date: todayInKualaLumpur() })).toMatchObject({ status: 'saved' });
    expect(shape(await card(id))[0]).toEqual([todayInKualaLumpur(), null, 'JG2']);
  });

  it('a later event that changed the details: no row can be edited, and a forged post is refused', async () => {
    const id = await promoted('BSD-LATER');
    const promotion = (await liveMovement(id)).id;
    await createMovementEvent(ctx, { employmentId: id, kind: 'salaryAdjustment', effectiveDate: '2026-02-01', basicSalary: 4700 });
    expect((await card(id))!.every((r) => r.startDateLock !== null)).toBe(true);
    await expectRefused(id, { movementId: promotion }, 'A later Employment History movement exists. Correct it in Employment History.');
  });

  it('an older row\'s event, the first row and a page that went stale', async () => {
    const id = await promoted('BSD-OLDER');
    const promotion = (await liveMovement(id)).id;
    const hired = (await movementHistory(ctx, id)).find((r) => r.kind === 'hired')!.id;
    await createMovementEvent(ctx, { employmentId: id, kind: 'demotion', effectiveDate: '2026-02-01', gradeId: jg1 });
    await expectRefused(id, { movementId: promotion, date: '2026-01-15' }, 'A later Employment History movement exists. Correct it in Employment History.');
    const changed = 'This Job Grade period has changed since the page was opened. Close this box, reload the page and try again.';
    for (const movementId of [hired, randomUUID(), 'not-an-id', '']) await expectRefused(id, { movementId, date: '2026-01-15' }, changed);
    // The page still open from before a correction names the event that correction replaced.
    const opened = (await card(id))![0].movementId!;
    expect(await post(id, { movementId: opened, date: '2026-01-15' })).toMatchObject({ status: 'saved' });
    await expectRefused(id, { movementId: opened, date: '2026-01-20' }, changed);

    const first = await hire('BSD-FIRST');
    const firstHired = (await movementHistory(ctx, first)).find((r) => r.kind === 'hired')!.id;
    await expectRefused(first, { movementId: firstHired, date: '2025-02-01' }, 'This is the Group Join Date. Change it through Group Join Date Correction in Employment History.');
  });

  it('administrators only, inside their own companies and tenant', async () => {
    const id = await promoted('BSD-SCOPE');
    const movementId = (await liveMovement(id)).id;
    const input = { employmentId: id, movementId, newStartDate: CORRECTED, reason: REASON };
    const before = await events(id);
    const refused = 'Employee record or permission is unavailable.';
    const employee: SessionContext = { ...ctx, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
    const manager: SessionContext = { ...ctx, roles: ['manager'], grants: [{ role: 'manager', companyId: null }] };
    const betaAdmin: SessionContext = { ...ctx, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: company2 }] };
    for (const as of [employee, manager, betaAdmin, adminCtx(await seedBase())]) {
      await expect(correctBenefitStartDate(as, input)).rejects.toThrow(refused);
      expect(await card(id, as)).toBeNull();
      // The same through the server action, had the session check let it in.
      edge.session = as;
      expect(await post(id, { movementId })).toEqual({ status: 'refused', message: refused });
      edge.session = ctx;
    }
    expect(await events(id)).toEqual(before);
    // Non-vacuity: the same request from an administrator of the employee's company is accepted.
    await correctBenefitStartDate({ ...ctx, grants: [{ role: 'hr_admin', companyId: b.companyId }] }, input);
    expect((await liveMovement(id)).effectiveDate).toBe(CORRECTED);
  });

  it('an administrator who may view the employee but not maintain the record is refused', async () => {
    const id = await promoted('BSD-VIEW');
    const movementId = (await liveMovement(id)).id;
    const viewer = await hireEmployee(ctx, { person: { fullName: 'Fictional Viewer', primaryEmail: `${randomUUID()}@fixture.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: HIRED });
    const userId = await createAppUser(b.tenantId, viewer.personId, 'hr_admin');
    const viewOnly: SessionContext = { ...ctx, userId, personId: viewer.personId, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] };
    const groupAdmin: SessionContext = { ...ctx, grants: [{ role: 'hr_admin', companyId: null }] };
    // Installation-wide catalogue row that survives resetDb: put back whatever happens.
    const [capability] = await owner.db.execute<{ supported: boolean; bindings: unknown }>(sql`select supported,bindings from access_capability where id='workforce.maintain'`);
    try {
      await owner.db.execute(sql`update access_capability set supported=true,bindings='[{"owner":"draft-workforce-consumer-fixture","operation":"maintain"}]'::jsonb where id='workforce.maintain'`);
      const current = await withTenant(groupAdmin, (tx) => accessConfigurationStore.loadCurrent(tx, groupAdmin));
      const edit = { expectedRevision: current.snapshot.revision, command: { kind: 'setOverride' as const, userId, capabilityId: 'workforce.maintain', companyId: b.companyId, effect: 'deny' as const } };
      const preview = await previewAccessConfiguration(groupAdmin, edit, accessConfigurationStore);
      await saveAccessConfiguration(groupAdmin, { ...edit, previewFingerprint: preview.fingerprint }, accessConfigurationStore);
      // What the page asks before it offers the button, and what the service asks on save.
      expect(await workforceEmploymentAccess(viewOnly, id, 'view')).toBe(true);
      expect(await workforceEmploymentAccess(viewOnly, id, 'maintain')).toBe(false);
      const before = await events(id);
      edge.session = viewOnly;
      expect(await post(id, { movementId })).toEqual({ status: 'refused', message: 'Employee record or permission is unavailable.' });
      expect(await events(id)).toEqual(before);
    } finally {
      await owner.db.execute(sql`update access_capability set supported=${capability.supported},bindings=${JSON.stringify(capability.bindings)}::jsonb where id='workforce.maintain'`);
    }
  });
});

describe('7ee0135e r2 · what else the event changed, and where it goes when the date is corrected', () => {
  const event = (id: string, more: Partial<Parameters<typeof createMovementEvent>[1]>) =>
    createMovementEvent(ctx, { employmentId: id, kind: 'promotion', effectiveDate: PROMOTED, gradeId: jg2, ...more });

  it('names the kinds the event really changed, for the row that can be corrected only, and never a figure', async () => {
    const seen: Record<string, unknown> = {};
    for (const [code, more] of [
      ['GRADE', {}], ['SALARY', { basicSalary: 98765.43 }], ['DEPT', { departmentId: b.deptB }],
      ['METHOD', { paymentMethod: 'cheque' }], ['BOTH', { basicSalary: 98765.43, departmentId: b.deptB }],
      // Submitted but the same as before: nothing else changed, so nothing is named.
      ['SAME', { basicSalary: 3000, departmentId: b.deptA }],
    ] as const) {
      const id = await hire('BSD-ALSO-' + code);
      await event(id, more);
      const rows = (await card(id))!;
      expect(rows[1].alsoChanges).toEqual([]);
      seen[code] = rows[0].alsoChanges;
      expect(JSON.stringify(rows)).not.toMatch(/98765\.43|3000\.00/);
    }
    expect(seen).toEqual({ GRADE: [], SALARY: ['salary'], DEPT: ['otherDetails'], METHOD: ['otherDetails'], BOTH: ['salary', 'otherDetails'], SAME: [] });
  });

  it('no closed payroll: the salary, department, superior and payment method all start on the corrected date', async () => {
    const [before, after] = [await hire('BSD-SUP-1'), await hire('BSD-SUP-2')];
    const id = await hire('BSD-MOVES', before);
    await event(id, { basicSalary: 4500, departmentId: b.deptB, managerEmploymentId: after, paymentMethod: 'cheque' });
    expect(await superiors(id)).toEqual([[before, '2025-01-01', '2025-12-31'], [after, '2025-12-31', null]]);
    expect(await chequeFrom(id)).toEqual(['2025-12-31']);
    expect(await salaries(id)).toEqual([[3000, '2025-01-01', '2025-12-31'], [4500, '2025-12-31', null]]);
    expect(await departments(id)).toEqual([['A', '2025-01-01', '2025-12-31'], ['B', '2025-12-31', null]]);
    expect(await post(id, { date: '2026-01-15' })).toMatchObject({ status: 'saved' });
    expect(await salaries(id)).toEqual([[3000, '2025-01-01', '2026-01-15'], [4500, '2026-01-15', null]]);
    expect(await departments(id)).toEqual([['A', '2025-01-01', '2026-01-15'], ['B', '2026-01-15', null]]);
    expect(await superiors(id)).toEqual([[before, '2025-01-01', '2026-01-15'], [after, '2026-01-15', null]]);
    expect(await chequeFrom(id)).toEqual(['2026-01-15']);
    expect((await card(id))![0].alsoChanges).toEqual(['salary', 'otherDetails']);
  });

  // Employment History's own rule (salaryStartAfterClosedPayrollTx): a corrected salary never starts before the end of the
  // last closed payroll month. The other details have no such rule and always start on the corrected date. The pop-up
  // tells HR exactly that, so each case also checks its sentence against the records, day by day.
  const SENTENCE = 'This movement also changed the salary and other details, such as the department or superior. Those changes move to the new date too, but the salary stays as it is for every month up to and including the last closed payroll month.';
  const on = (rows: unknown[][], day: string) => rows.find(([, from, to]) => String(from) <= day && (to === null || day < String(to)))?.[0];
  const days = (from: string, to: string) => { const all: string[] = []; for (let day = from; day <= to; day = addCalendarDays(day, 1)) all.push(day); return all; };
  it.each([
    ['earlier, into a closed month', ['2025-11'], '2025-11-30', '2025-11-15',
      [[3000, '2025-01-01', '2025-12-01'], [4500, '2025-12-01', null]]],
    ['later, out of a closed month', ['2025-12'], '2025-12-31', '2026-01-15',
      [[3000, '2025-01-01', '2025-12-31'], [4500, '2025-12-31', '2026-01-01'], [3000, '2026-01-01', '2026-01-15'], [4500, '2026-01-15', null]]],
    ['later, inside closed months', ['2025-12', '2026-01'], '2026-01-31', '2026-01-15',
      [[3000, '2025-01-01', '2025-12-31'], [4500, '2025-12-31', '2026-02-01'], [4500, '2026-02-01', null]]],
    // December and January are open, and stay as they are because February is closed.
    ['earlier, with a closed month only after both dates', ['2026-02'], '2026-02-28', '2025-12-15',
      [[3000, '2025-01-01', '2025-12-31'], [4500, '2025-12-31', '2026-03-01'], [4500, '2026-03-01', null]]],
  ] as const)('closed payroll, moved %s: the pop-up\'s sentence is true of the salary and of the other details', async (_case, closed, lastClosedDay, date, expected) => {
    const [before, after] = [await hire('BSD-SUP-1'), await hire('BSD-SUP-2')];
    const id = await hire('BSD-HELD', before);
    await event(id, { basicSalary: 4500, departmentId: b.deptB, managerEmploymentId: after, paymentMethod: 'cheque' });
    for (const period of closed) await closePayroll(id, period);
    const salaryBefore = await salaries(id);
    expect((await card(id))![0].alsoChanges).toEqual(['salary', 'otherDetails']);
    expect((await import('../messages/en.json')).default.people.detail.benefitEffective.alsoChanged.both).toBe(SENTENCE);
    expect(await post(id, { date })).toMatchObject({ status: 'refused', needsClosedPayrollConfirmation: true });
    expect(await post(id, { date, confirmed: true })).toMatchObject({ status: 'saved' });
    expect((await liveMovement(id)).effectiveDate).toBe(date);
    // "Those changes move to the new date too"
    expect(await departments(id)).toEqual([['A', '2025-01-01', date], ['B', date, null]]);
    expect(await superiors(id)).toEqual([[before, '2025-01-01', date], [after, date, null]]);
    expect(await chequeFrom(id)).toEqual([date]);
    const salaryAfter = await salaries(id);
    expect(salaryAfter).toEqual(expected);
    // "but the salary stays as it is for every month up to and including the last closed payroll month"
    const held = days(HIRED, lastClosedDay);
    expect(held.length).toBeGreaterThan(300);
    expect(held.filter((day) => on(salaryAfter, day) !== on(salaryBefore, day))).toEqual([]);
    // and from the day after it, the salary is the one the corrected date gives.
    const open = days(addCalendarDays(lastClosedDay, 1), '2026-04-30');
    expect(open.length).toBeGreaterThan(30);
    expect(open.filter((day) => on(salaryAfter, day) !== (day >= date ? 4500 : 3000))).toEqual([]);
  });

  it('an open month before a closed one keeps its salary too, which is why the sentence names every month up to the last closed one', async () => {
    const id = await hire('BSD-GAP');
    await event(id, { basicSalary: 4500, departmentId: b.deptB });
    await closePayroll(id, '2026-02');
    expect(await post(id, { date: '2025-12-15', confirmed: true })).toMatchObject({ status: 'saved' });
    // 20 December is after the corrected date, in a month that is not closed: the department moved, the salary did not.
    expect([on(await departments(id), '2025-12-20'), on(await salaries(id), '2025-12-20')]).toEqual(['B', 3000]);
  });
});

describe('7ee0135e r2 · closed payroll', () => {
  const NOTICE = 'Payroll for 2025-11 is already closed. These changes update the employee record and future processing. Closed payroll, released payslips and statutory submissions remain as finalised. Use the payroll correction process if a paid amount needs adjusting.';

  it('a move into a closed month is refused until HR confirms; then it saves and paid payroll is unchanged', async () => {
    const id = await promoted('BSD-CLOSED');
    const paid = await closePayroll(id, '2025-11');
    const before = { paid: await paid(), events: await events(id) };
    expect(before.paid.slip).toHaveLength(1);
    expect(await post(id, { date: '2025-11-15' })).toEqual({ status: 'refused', message: NOTICE, needsClosedPayrollConfirmation: true });
    expect({ paid: await paid(), events: await events(id) }).toEqual(before);

    expect(await post(id, { date: '2025-11-15', confirmed: true })).toEqual({ status: 'saved', message: 'Start date saved: 15-Nov-2025. Employment History shows the same date.' });
    expect(shape(await card(id))).toEqual([['2025-11-15', null, 'JG2'], ['2025-01-01', '2025-11-14', 'JG1']]);
    expect((await liveMovement(id)).effectiveDate).toBe('2025-11-15');
    expect(await paid()).toEqual(before.paid);
  });

  it('a date that reaches no closed month needs no confirmation', async () => {
    const id = await promoted('BSD-OPEN');
    await closePayroll(id, '2025-11');
    expect(await post(id)).toMatchObject({ status: 'saved' });
  });
});

describe('7ee0135e r2 · read budget (ADR 0181)', () => {
  // correctBenefitStartDateAction: the grade before, the correction (one transaction: event, writers, period tables) and
  // the entitlement recompute. Budgets only go down; raising one needs an ADR note.
  const BUDGET = { transactions: 3, statements: 152 };
  it('correctBenefitStartDateAction stays inside its budget, whatever the number of employees', async () => {
    const measure = async (code: string) => {
      const id = await promoted(code);
      const movementId = (await liveMovement(id)).id;
      const { result, statements, transactions } = await observeStatements(() => post(id, { movementId }));
      expect(result).toMatchObject({ status: 'saved' });
      return { statements: statements.length, transactions };
    };
    const alone = await measure('BSD-BUDGET-1');
    for (let i = 0; i < 6; i++) await promoted(`BSD-OTHER-${i}`);
    const among = await measure('BSD-BUDGET-2');
    console.log('READ_BUDGET_7EE0135E ' + JSON.stringify({ alone, among }));
    expect(alone.statements).toBeGreaterThan(0);
    expect(among).toEqual(alone);
    expect(alone.transactions).toBeLessThanOrEqual(BUDGET.transactions);
    expect(alone.statements).toBeLessThanOrEqual(BUDGET.statements);
  });
});

