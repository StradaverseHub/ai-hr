/**
 * Board 790f6fbc: the people and leave types the "Generate Entitlement Until Month" tests share. Every date is worked out from one
 * fixed Malaysian day, 16 November 2026. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { hireEmployee } from '../../core/org';
import { createEntitlementTemplate } from '../../core/entitlement-template';
import type { LeaveGenerationRequest, LeaveGenerationResult } from '../../core/leave-generation';
import * as schema from '../../db/schema';
import { adminCtx, owner, seedEntitlement, type Base } from '../harness';

export const NOW = new Date('2026-11-16T12:00:00+08:00');
export const TODAY = '2026-11-16';

export function untilMonthWorld(b: Base) {
  const ctx = adminCtx(b);
  const annual = b.annualLeaveTypeId;
  const setType = (id: string, values: Partial<typeof schema.leaveType.$inferInsert>) => owner.db.update(schema.leaveType).set(values).where(eq(schema.leaveType.id, id));
  const addType = async (code: string, name: string, values: Partial<typeof schema.leaveType.$inferInsert> = {}) => {
    const [t] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code, name, paid: true, allowNegativeBalance: true, ...values }).returning({ id: schema.leaveType.id });
    return t.id;
  };
  return {
    ctx,
    annual,
    setType,
    addType,
    /** Annual Leave that earns by the month. Its table comes from an eligibility rule, or is the type's only table. */
    monthlyAnnual: async (days = 12, values: Partial<typeof schema.leaveType.$inferInsert> = {}, by: 'rule' | 'sole table' = 'rule') => {
      await setType(annual, { accrualMethod: 'earned_monthly', ...values });
      const validFrom = '2020-01-01';
      return by === 'rule'
        ? seedEntitlement(ctx, { leaveTypeId: annual, annualDays: days, validFrom })
        : createEntitlementTemplate(ctx, { leaveTypeId: annual, name: 'Only table', serviceBands: [{ fromYears: 0, toYears: null, days }], validFrom });
    },
    /** A leave type given in full at the start of the year. */
    upFront: async (code: string, name: string, days: number) => {
      const id = await addType(code, name);
      await seedEntitlement(ctx, { leaveTypeId: id, annualDays: days, validFrom: '2020-01-01' });
      return id;
    },
    /** A second leave type that reads as Annual Leave. The screens allow one active Annual Leave; the engine takes any number. */
    otherAnnual: async (method: string, days = 24, values: Partial<typeof schema.leaveType.$inferInsert> = {}) => {
      const id = await addType('OTHER_ANNUAL', 'Other Annual Leave', { role: 'annual', accrualMethod: method as never, ...values });
      await seedEntitlement(ctx, { leaveTypeId: id, annualDays: days, validFrom: '2020-01-01' });
      return id;
    },
    hire: async (name: string, hiredOn = '2023-01-02', terminatedOn: string | null = null) => {
      const { employmentId } = await hireEmployee(ctx, {
        person: { fullName: name, primaryEmail: `um_${randomUUID().slice(0, 8)}@t.local` },
        companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn, gradeId: null, grantLeaveTypes: [],
      });
      if (terminatedOn) await owner.db.update(schema.employment).set({ terminatedOn }).where(eq(schema.employment.id, employmentId));
      return employmentId;
    },
    /** Every ledger row of one employee and leave type, as "days on date type". */
    rows: async (employmentId: string, leaveTypeId = annual) =>
      (await owner.db.select({ days: schema.leaveLedger.days, on: schema.leaveLedger.effectiveOn, type: schema.leaveLedger.entryType }).from(schema.leaveLedger)
        .where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, leaveTypeId)))
        .orderBy(asc(schema.leaveLedger.effectiveOn), asc(schema.leaveLedger.createdAt))).map((r) => `${Number(r.days)} on ${r.on} ${r.type}`),
    /** How much is stored: anything a refused or a rehearsed run could have written. */
    stored: async () => {
      const [r] = await owner.db.execute<Record<string, number>>(sql`select (select count(*) from leave_ledger)::int as ledger, (select count(*) from leave_generation_run)::int as runs,
        (select count(*) from leave_generation_run_item)::int as items, (select count(*) from bulk_job)::int as jobs,
        (select count(*) from domain_event where event_type in ('leave-year.opened','leave.earned-accrual.run','leave-generation.run'))::int as events`);
      return { ...r };
    },
  };
}
export type UntilMonthWorld = ReturnType<typeof untilMonthWorld>;

/** Everyone, in 2026 unless said otherwise. */
export const everyone = (untilMonth?: number, over: Partial<LeaveGenerationRequest> = {}): LeaveGenerationRequest => ({
  year: 2026, targetMode: 'criteria', criteria: {}, ...(untilMonth === undefined ? {} : { untilMonth }), ...over,
});

export const lineOf = (r: LeaveGenerationResult, employmentId: string, leaveTypeId: string) =>
  r.lines.find((l) => l.employmentId === employmentId && l.leaveTypeId === leaveTypeId)!;

/** What a preview and the run made from it must agree on. */
export const agreed = (r: LeaveGenerationResult) => ({
  counts: [r.granted, r.skipped, r.forfeits, r.employeesSelected, r.employeesReached, r.employeesPassed, r.employeesFailed, r.employeesNotIncluded],
  untilMonth: r.untilMonth,
  accrual: r.accrual,
  employees: r.employees.map((e) => `${e.employmentId}|${e.status}|${e.days}`).sort(),
  lines: r.lines.map((l) => `${l.employmentId}|${l.leaveTypeId}|${l.outcome}|${l.days}|${l.earnedAccrual}|${l.joinedAfterMonth ?? ''}`).sort(),
});
