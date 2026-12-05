/**
 * Board 11feba6f (owner approved 4 Dec 2026) — TIME-BASED PAY STOPS AT THE PAYROLL TENURE. Basic salary was already cut
 * at the payroll end (payrollEmploymentEnd: the earlier of termination and Resignation Date, owner 7da649d3), but pay
 * worked out from daily time records was not: overtime, shift differential, worked hours (hourly pay, per-hour items)
 * and attendance allowance days recorded after a leaver's pay end, or before a joiner's hire date, were still paid.
 * Each day is now clipped to [hire date, payroll end], the same per-day way as a Payroll Exclusion (6c833a14) and a
 * mid-month company transfer (3c88d593). What these tests pin, on the real migrated database with the real engine:
 *   a. a leaver (last paid day the 15th) with overtime on the 10th and the 20th is paid the 10th only: half a
 *      full-month control's overtime, on the payroll input and on the payslip; the control is unchanged;
 *   b. the payroll end is the EARLIER Resignation Date when it precedes the termination date;
 *   c. a joiner is paid no overtime for a day recorded before the hire date;
 *   d. a mid-month company transfer pays exactly what it paid before (the outgoing company pays its own days);
 *   e. worked hours stop at the tenure for every reader, and an hourly leaver's basic is rate x hours inside it;
 *   f. attendance allowance days stop at the payroll end, including an earlier Resignation Date;
 *   g. a run filled before the leaver was recorded is corrected by filling it again, and an employee whose only
 *      overtime day is after the pay end is brought back to zero;
 *   h. formula overtime cash dated outside the tenure is refused by name (code 'coverage'): the employee and the day;
 *   i. shift differential stops at the pay end.
 * All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { ShiftDifferential } from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee, terminateEmployment } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { createBatch, generatePayslips, prefillOvertimeFromAttendance, prefillShiftDifferentialFromRoster } from '../core/payroll';
import { readPayrollAttendanceHoursTx } from '../core/payroll-formula-inputs';
import { allowanceInputsTx } from '../core/attendance-allowance-context';
import { assertOvertimeCashInsideTenureTx, OvertimePayrollError } from '../core/payroll-overtime-pattern';
import { createMovementEvent } from '../core/movement';
import { seedPayComponentCatalog } from '../core/pay-components';
import { assignShift, createShift } from '../core/roster';
import { checkIn, checkOut } from '../core/attendance';
import { adminCtx, closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

describe('11feba6f time-based pay stops at the payroll tenure', () => {
  let base: Base;
  let ctx: SessionContext;
  let ic = 730000;
  beforeAll(migrateTestDb);
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    await setModule(base.tenantId, 'payroll', 'active');
    await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
    await setSetting(base.tenantId, 'payroll.reset_enabled', true);
    ctx = await entitledCtx(base);
    ic = 730000;
  });
  afterAll(closeAll);

  async function hire(name: string, opts: { basic?: number; hiredOn?: string; payMode?: string; rateAmount?: number } = {}) {
    const hiredOn = opts.hiredOn ?? '2024-01-01';
    const e = await hireEmployee(ctx, {
      person: { fullName: name, primaryEmail: `${randomUUID()}@fb11feba6f.test` },
      companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn,
    });
    await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `900101${++ic}` });
    await setCompensation(ctx, {
      employmentId: e.employmentId, basicSalary: opts.basic ?? 3000, monthlyAllowance: 0, effectiveFrom: hiredOn,
      ...(opts.payMode ? { payMode: opts.payMode, rateAmount: opts.rateAmount } : {}),
    });
    return e;
  }
  /** One worked day: 8 hours plus `ot` overtime minutes (so a 120-minute day is 10 worked hours). Written directly, as a
   * late or imported record would be: the point is a day the payroll must refuse to pay, whatever wrote it. */
  const day = (employmentId: string, date: string, ot = 120, minutes = 480) =>
    owner.db.insert(schema.attendance).values({ tenantId: base.tenantId, employmentId, attendanceDate: date, status: 'present', dayType: 'workday', workedMinutes: minutes + ot, otMinutes: ot });
  const inputOf = async (batchId: string, employmentId: string) =>
    (await owner.db.select().from(schema.payrollInput)
      .where(and(eq(schema.payrollInput.batchId, batchId), eq(schema.payrollInput.employmentId, employmentId))))[0];
  const slip = async (batchId: string, employmentId: string) =>
    (await owner.db.select().from(schema.payslip)
      .where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId))))[0];
  const leave = (employmentId: string, on: string) =>
    terminateEmployment(ctx, { employmentId, terminationDate: on, terminationType: 'voluntary' });
  /** The Resignation Date alone, earlier than the termination date (7da649d3: the payroll end is the earlier one). */
  const resignOn = (employmentId: string, on: string) =>
    owner.db.update(schema.employment).set({ resignationDate: on }).where(eq(schema.employment.id, employmentId));
  async function secondCompany() {
    const [co] = await owner.db.insert(schema.company).values({ tenantId: base.tenantId, legalName: 'Fictional Other Entity Sdn Bhd' }).returning({ id: schema.company.id });
    const [d] = await owner.db.insert(schema.department).values({ tenantId: base.tenantId, companyId: co.id, name: 'Fictional Other Ops' }).returning({ id: schema.department.id });
    return { companyId: co.id, departmentId: d.id };
  }

  it('a-c. overtime: leaver, earlier Resignation Date and joiner paid inside the tenure only; the control is unchanged', async () => {
    const control = await hire('Fictional Works All Month');
    const leaver = await hire('Fictional Leaves On The Fifteenth');
    const resigned = await hire('Fictional Resigns Before Termination');
    const joiner = await hire('Fictional Joins On The Sixteenth', { hiredOn: '2026-11-16' });
    for (const e of [control, leaver, resigned]) {
      await day(e.employmentId, '2026-11-10');
      await day(e.employmentId, '2026-11-20');
    }
    await day(resigned.employmentId, '2026-11-18');
    await day(joiner.employmentId, '2026-11-10'); // before the hire date
    await day(joiner.employmentId, '2026-11-20');
    await leave(leaver.employmentId, '2026-11-15');
    await leave(resigned.employmentId, '2026-11-25');
    await resignOn(resigned.employmentId, '2026-11-15'); // so the 18th and the 20th are after the payroll end

    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: '2026-11' });
    await prefillOvertimeFromAttendance(ctx, { batchId });
    const [c, l, r, j] = await Promise.all([control, leaver, resigned, joiner].map((e) => inputOf(batchId, e.employmentId)));
    const full = Number(c.overtimeAmount);
    expect(full).toBeGreaterThan(0);
    // The same wage and day type on every day, so one day is exactly half of the control's two.
    expect(Number(l.overtimeAmount)).toBeCloseTo(full / 2, 2);
    expect(Number(r.overtimeAmount)).toBeCloseTo(full / 2, 2);
    expect(Number(j.overtimeAmount)).toBeCloseTo(full / 2, 2);

    await generatePayslips(ctx, { batchId });
    const [pc, pl, pr, pj] = await Promise.all([control, leaver, resigned, joiner].map((e) => slip(batchId, e.employmentId)));
    expect(Number(pc.overtimePay)).toBeCloseTo(full, 2);
    expect(Number(pl.overtimePay)).toBeCloseTo(full / 2, 2);
    expect(Number(pr.overtimePay)).toBeCloseTo(full / 2, 2);
    expect(Number(pj.overtimePay)).toBeCloseTo(full / 2, 2);
  });

  it('d. a mid-month company transfer is paid exactly as before: the outgoing company pays its own day', async () => {
    const control = await hire('Fictional Stays All Month');
    const mover = await hire('Fictional Moves On The Sixteenth');
    for (const e of [control, mover]) {
      await day(e.employmentId, '2026-11-10');
      await day(e.employmentId, '2026-11-20');
    }
    const two = await secondCompany();
    await createMovementEvent(ctx, { employmentId: mover.employmentId, kind: 'entityTransfer', effectiveDate: '2026-11-16', companyId: two.companyId, departmentId: two.departmentId });
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: '2026-11' });
    await prefillOvertimeFromAttendance(ctx, { batchId });
    const [c, m] = await Promise.all([control, mover].map((e) => inputOf(batchId, e.employmentId)));
    expect(Number(c.overtimeAmount)).toBeGreaterThan(0);
    expect(Number(m.overtimeAmount)).toBeCloseTo(Number(c.overtimeAmount) / 2, 2);
  });

  it('e. worked hours stop at the tenure for every reader; an hourly leaver is paid rate x hours inside it', async () => {
    const control = await hire('Fictional Hourly All Month', { payMode: 'hourly', rateAmount: 20 });
    const leaver = await hire('Fictional Hourly Leaver', { payMode: 'hourly', rateAmount: 20 });
    const joiner = await hire('Fictional Hourly Joiner', { hiredOn: '2026-11-16', payMode: 'hourly', rateAmount: 20 });
    for (const e of [control, leaver, joiner]) {
      await day(e.employmentId, '2026-11-10');
      await day(e.employmentId, '2026-11-20');
    }
    await leave(leaver.employmentId, '2026-11-15');
    const ids = [control.employmentId, leaver.employmentId, joiner.employmentId];
    for (const companyId of [base.companyId, undefined]) {
      const hours = await withTenant(ctx, (tx) => readPayrollAttendanceHoursTx(tx, { employmentIds: ids, periodStart: '2026-11-01', periodEnd: '2026-11-30', ...(companyId ? { companyId } : {}) }));
      expect(hours.get(control.employmentId)).toBe(20);
      expect(hours.get(leaver.employmentId)).toBe(10);
      expect(hours.get(joiner.employmentId)).toBe(10);
    }
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: '2026-11' });
    await generatePayslips(ctx, { batchId });
    const [pc, pl] = await Promise.all([control, leaver].map((e) => slip(batchId, e.employmentId)));
    expect(Number(pc.basicSalary)).toBeCloseTo(400, 2); // 20 hours x RM20
    expect(Number(pl.basicSalary)).toBeCloseTo(200, 2); // 10 hours inside the tenure x RM20
  });

  it('f. attendance allowance days stop at the payroll end, including an earlier Resignation Date', async () => {
    const control = await hire('Fictional Allowance All Month');
    const leaver = await hire('Fictional Allowance Leaver');
    const resigned = await hire('Fictional Allowance Resigned Early');
    for (const e of [control, leaver, resigned]) {
      await day(e.employmentId, '2026-11-10');
      await day(e.employmentId, '2026-11-20');
    }
    await leave(leaver.employmentId, '2026-11-15');
    await leave(resigned.employmentId, '2026-11-25');
    await resignOn(resigned.employmentId, '2026-11-15');
    const inputs = await withTenant(ctx, (tx) => allowanceInputsTx(tx, base.companyId, '2026-11-01', '2026-11-30', '2026-11-30'));
    const daysOf = (id: string) => inputs.find((row) => row.employmentId === id)?.days.map((d) => d.date) ?? [];
    const controlDays = daysOf(control.employmentId);
    expect(controlDays).toContain('2026-11-20');
    const before = controlDays.filter((d) => d <= '2026-11-15');
    expect(before.length).toBeGreaterThan(0);
    expect(daysOf(leaver.employmentId)).toEqual(before);
    expect(daysOf(resigned.employmentId)).toEqual(before);
  });

  it('g. a run filled before the leaver was recorded is corrected by filling it again', async () => {
    const late = await hire('Fictional Late Recorded Leaver');
    const onlyAfter = await hire('Fictional Only Works After');
    await day(late.employmentId, '2026-11-10');
    await day(late.employmentId, '2026-11-20');
    await day(onlyAfter.employmentId, '2026-11-20');
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: '2026-11' });
    await prefillOvertimeFromAttendance(ctx, { batchId });
    const both = Number((await inputOf(batchId, late.employmentId)).overtimeAmount);
    expect(both).toBeGreaterThan(0);
    expect(Number((await inputOf(batchId, onlyAfter.employmentId)).overtimeAmount)).toBeCloseTo(both / 2, 2);

    await leave(late.employmentId, '2026-11-15');
    await leave(onlyAfter.employmentId, '2026-11-15');
    await prefillOvertimeFromAttendance(ctx, { batchId });
    expect(Number((await inputOf(batchId, late.employmentId)).overtimeAmount)).toBeCloseTo(both / 2, 2);
    expect(Number((await inputOf(batchId, onlyAfter.employmentId)).overtimeAmount)).toBe(0);
  });

  it('h. formula overtime cash outside the tenure is refused by name; inside it passes', async () => {
    const leaver = await hire('Fictional Formula Leaver');
    const joiner = await hire('Fictional Formula Joiner', { hiredOn: '2026-11-16' });
    await leave(leaver.employmentId, '2026-11-15');
    await expect(withTenant(ctx, (tx) => assertOvertimeCashInsideTenureTx(tx, { lines: [
      { employmentId: leaver.employmentId, date: '2026-11-10' }, { employmentId: joiner.employmentId, date: '2026-11-20' },
    ] }))).resolves.toBeUndefined();
    await expect(withTenant(ctx, (tx) => assertOvertimeCashInsideTenureTx(tx, { lines: [{ employmentId: leaver.employmentId, date: '2026-11-20' }] })))
      .rejects.toBeInstanceOf(OvertimePayrollError);
    await expect(withTenant(ctx, (tx) => assertOvertimeCashInsideTenureTx(tx, { lines: [{ employmentId: leaver.employmentId, date: '2026-11-20' }] })))
      .rejects.toMatchObject({ code: 'coverage', message: expect.stringMatching(/Fictional Formula Leaver.*2026-11-20.*last paid day, 2026-11-15/) });
    await expect(withTenant(ctx, (tx) => assertOvertimeCashInsideTenureTx(tx, { lines: [{ employmentId: joiner.employmentId, date: '2026-11-10' }] })))
      .rejects.toMatchObject({ code: 'coverage', message: expect.stringMatching(/Fictional Formula Joiner.*2026-11-10.*hire date, 2026-11-16/) });
  });

  it('i. shift differential stops at the pay end', async () => {
    const a = adminCtx(base);
    await seedPayComponentCatalog(a);
    const shiftId = (await createShift(a, { companyId: base.companyId, name: 'Fictional Night', code: 'FNIGHT', startTime: '08:00:00', endTime: '17:00:00', breakMinutes: 60, differential: { kind: 'flat_per_shift', value: 15 } satisfies ShiftDifferential })).id;
    const control = await hire('Fictional Shift All Month');
    const leaver = await hire('Fictional Shift Leaver');
    for (const e of [control, leaver]) {
      for (const d of ['2026-11-10', '2026-11-20']) {
        await assignShift(a, { employmentId: e.employmentId, shiftDate: d, shiftId });
        await checkIn(a, { employmentId: e.employmentId, date: d, time: '08:00:00' });
        await checkOut(a, { employmentId: e.employmentId, date: d, time: '17:00:00' });
      }
    }
    await leave(leaver.employmentId, '2026-11-15'); // recorded late, after the 20th was worked
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: '2026-11' });
    await setModule(base.tenantId, 'typed_pay_components', 'active');
    await prefillShiftDifferentialFromRoster(await entitledCtx(base), { batchId });
    const amount = async (employmentId: string) => {
      const [row] = await owner.db.select({ amount: schema.payrollBatchComponent.amount }).from(schema.payrollBatchComponent)
        .innerJoin(schema.payComponent, eq(schema.payComponent.id, schema.payrollBatchComponent.componentId))
        .where(and(eq(schema.payrollBatchComponent.batchId, batchId), eq(schema.payrollBatchComponent.employmentId, employmentId), eq(schema.payComponent.code, 'SHIFT_DIFFERENTIAL')));
      return row ? Number(row.amount) : null;
    };
    expect(await amount(control.employmentId)).toBe(30);
    expect(await amount(leaver.employmentId)).toBe(15);
  });
});
