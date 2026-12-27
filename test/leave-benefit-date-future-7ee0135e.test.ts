/**
 * 7ee0135e revision 3, stage 2 — A BENEFIT EFFECTIVE DATE STILL TO COME, against a real database.
 *
 * Aina is on JG2 since 01-Jul-2026 and HR saves 01-Oct-2026 on 15-Aug-2026. Pinned, with every figure written out:
 *   · what Save does today: 15.00 days of Annual Leave (10.50 and 4.50) and 14.00 of Medical Leave until the date;
 *   · EVERY READER AGREES before the date, on it and after it: the resolver, Employee Coverage, Assignment Rules, the benefit
 *     scheme, HR's balance grid and its explanation, My Leave, Home and the assistant's explanation;
 *   · the day changes at midnight in Kuala Lumpur, and for nobody else's midnight;
 *   · a leave year opened before the date and one opened after it, this year's and the next one's, and what is carried into it;
 *   · the administrator of one company, the employee's manager and the employee read the same figures.
 * The night of the date is test/leave-benefit-date-nightly-7ee0135e.test.ts. Fictional people only.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const clock = vi.hoisted(() => ({ at: new Date('2026-08-15T12:00:00+08:00') }));
vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => real.todayInKualaLumpur(at ?? clock.at) };
});

import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import '../core/movement';
import { employeeBalanceRows } from '../app/leave/employee-balances/rows';
import { carryForwardReport } from '../core/analytics';
import { benefitSchemeView } from '../core/entitlement-scheme-view';
import { resolveEntitlementForEmployment } from '../core/entitlement-template';
import { explainOwnLeaveEntitlement } from '../core/explainers/entitlement';
import { grantAssistant } from '../core/assistant-grant';
import { accrueEarnedLeave, openLeaveYear, reprojectEntitlementForEmployment } from '../core/leave';
import { LeaveBenefitDateError, clearLeaveBenefitDate, leaveBenefitDateHistoryFor, previewLeaveBenefitDate, setLeaveBenefitDate } from '../core/leave-benefit-date';
import { previewLeaveGeneration, runLeaveGeneration } from '../core/leave-generation';
import { myCurrentLeaveCards, myLeaveDashboard } from '../core/my-leave';
import { employeeAssignmentOverviewFor, leaveEntitlementBreakdown } from '../core/read';
import { todayInKualaLumpur } from '../lib/hr-date';
import { entitlementCoverageDetail } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, setModule } from './harness';
import { BENEFIT_ON, REASON, aina, dates, entries, hire, ledger, promote, promoted, recalculations, table, tick, type World } from './helpers/leave-benefit-date-fixture';
import { ONE_YEAR_IN_2027, SAVED_ON, TABLES, accrualContext, balances, left, seedTwoTypes, sessionOf, waiting } from './helpers/leave-benefit-date-waiting';

const on = (day: string) => { clock.at = new Date(`${day}T12:00:00+08:00`); };
let w: World;
let annual: string;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); on(SAVED_ON); w = await seedTwoTypes(); annual = w.b.annualLeaveTypeId; });
afterAll(closeAll);

const method = (accrualMethod: string) => owner.db.update(schema.leaveType).set({ accrualMethod }).where(eq(schema.leaveType.id, annual));
const show = (employmentId: string, benefitOn?: string, ctx: SessionContext = w.ctx) => previewLeaveBenefitDate(ctx, { employmentId, benefitOn });

describe('saving a date that is still to come', () => {
  it('the comparison: Annual Leave is split at once, Medical Leave is 14.00, then 18.00', async () => {
    const id = await aina(w);
    const preview = await show(id, BENEFIT_ON);
    expect([preview.asOf, preview.latestOn, preview.issue]).toEqual([SAVED_ON, '2027-12-31', null]);
    expect(preview.notTicked.map((row) => [row.leaveType, row.days, row.parts, row.balance])).toEqual([
      ['Annual Leave', 18, [{ grade: 'current', from: '2026-01-01', to: '2026-12-31', tableDays: 18, days: 18 }], 12],
      ['Medical Leave', 18, [{ grade: 'current', from: '2026-01-01', to: '2026-12-31', tableDays: 18, days: 18 }], 18],
    ]);
    const base = { byToday: null, legalMinimumUsed: false };
    expect(preview.ticked).toEqual([
      { ...base, leaveTypeId: annual, leaveType: 'Annual Leave', days: 15, difference: -3, balance: 9, parts: [
        { grade: 'kept', from: '2026-01-01', to: '2026-09-30', tableDays: 14, days: 10.5 },
        { grade: 'current', from: '2026-10-01', to: '2026-12-31', tableDays: 18, days: 4.5 },
      ] },
      { ...base, leaveTypeId: w.sick, leaveType: 'Medical Leave', days: 14, difference: -4, balance: 14, then: { on: BENEFIT_ON, tableDays: 18, days: 18, thisYear: true },
        parts: [{ grade: 'kept', from: '2026-01-01', to: '2026-09-30', tableDays: 14, days: 14 }] },
    ]);
    expect(preview.set!.changes.map((change) => [change.leaveType, change.days, change.before, change.after])).toEqual([['Annual Leave', -3, 12, 9], ['Medical Leave', -4, 18, 14]]);
  });

  it('saving corrects today, and the history says the change is of today; unticking gives it all back', async () => {
    const id = await aina(w);
    const before = await ledger(id);
    await tick(w, id);
    expect(await balances(w, id)).toEqual([9, 14]);
    const set = (await recalculations(id)).filter((row) => row.reason === 'benefit_date_set');
    // `changeEffectiveOn` names a day a change has already taken effect. This one has not.
    expect(set.map((row) => [row.delta, row.effectiveOn, row.changeEffectiveOn]).sort()).toEqual([['-3.00', SAVED_ON, null], ['-4.00', SAVED_ON, null]]);
    expect((await leaveBenefitDateHistoryFor(w.ctx, id))!.map((row) => [row.benefitOn, row.toCome])).toEqual([[BENEFIT_ON, true]]);
    // Nothing the engines run before the date takes it back.
    const saved = await ledger(id);
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'employment_changed' });
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    expect(await ledger(id)).toEqual(saved);

    const { clear } = await show(id);
    expect(clear!.changes.map((change) => change.days)).toEqual([3, 4]);
    await clearLeaveBenefitDate(w.ctx, { employmentId: id, reason: 'Fictional: withdrawn', fingerprint: clear!.fingerprint });
    expect(await balances(w, id)).toEqual([12, 18]);
    expect(await dates(id)).toEqual([[BENEFIT_ON, 'unticked']]);
    expect((await ledger(id)).filter((row) => before.some((old) => old.id === row.id))).toEqual(before);
  });

  it('worked figures for a date in the next leave year', async () => {
    on('2026-12-01');
    const id = await aina(w);
    for (const [benefitOn, next] of [['2027-01-01', 18], ['2027-04-01', 17]] as const) {
      const preview = await show(id, benefitOn);
      expect(preview.ticked!.map((row) => [row.leaveType, row.days, row.nextYear, row.then]), benefitOn).toEqual([
        ['Annual Leave', 14, { from: '2027-01-01', to: '2027-12-31', days: next }, undefined],
        ['Medical Leave', 14, undefined, { on: benefitOn, tableDays: 18, days: 18, thisYear: false }],
      ]);
      expect(preview.set!.changes.map((change) => [change.year, change.days]), benefitOn).toEqual([[2026, -4], [2026, -4]]);
    }
  });

  it('the last date that may be used is the end of the next leave year, by the company\'s own leave year', async () => {
    const id = await aina(w);
    const refused = async (benefitOn: string) => setLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn, reason: REASON, fingerprint: 'none' }).then(() => null, (error: LeaveBenefitDateError) => error.code);
    expect(await refused('2028-01-01')).toBe('dateTooLate');
    expect((await show(id, '2027-12-31')).issue).toBeNull();
    // A leave year that starts with the month an employee joined: this one ends on 28-Feb-2027, the next on 29-Feb-2028.
    await owner.db.update(schema.company).set({ leaveCycle: 'anniversary' }).where(eq(schema.company.id, w.b.companyId));
    const march = await hire(w, 'MARCH', { hiredOn: '2025-03-15' });
    await promote(w, march);
    const shown = await show(march, '2028-03-01');
    expect([shown.latestOn, shown.issue]).toEqual(['2028-02-29', 'dateTooLate']);
    expect((await show(march, '2028-02-29')).issue).toBeNull();
  });

  it('a type only the earlier grade has a table for keeps its days until the date', async () => {
    const [study] = await owner.db.insert(schema.leaveType).values({ tenantId: w.b.tenantId, code: 'STUDY', name: 'Study Leave', paid: true }).returning({ id: schema.leaveType.id });
    await table(w, 'Fictional JG1 Study', study.id, 5, { gradeIds: [w.jg1] });
    const id = await hire(w, 'STUDENT');
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    await promote(w, id);
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'movement_recorded' });
    await tick(w, id);
    expect(await left(id, study.id)).toBe(5);
    const table1 = async (day: string) => (await entitlementCoverageDetail(w.ctx, { leaveTypeId: study.id, employmentId: id, asOf: day }))!.table?.name ?? null;
    expect([await table1('2026-09-30'), await table1(BENEFIT_ON)]).toEqual(['Fictional JG1 Study', null]);
  });
});

/** What each reader says about one leave type on one day: the table it names, and the days it gives. */
async function readers(id: string, employee: SessionContext, leaveTypeId: string, leaveType: string, day: string) {
  on(day);
  const breakdown = (await leaveEntitlementBreakdown(w.ctx, id, leaveTypeId, day, 'en', { derivation: true }))!;
  const resolved = await withTenant(w.ctx, (tx) => resolveEntitlementForEmployment(tx, { employmentId: id, leaveTypeId, asOf: day }));
  const coverage = (await entitlementCoverageDetail(w.ctx, { leaveTypeId, employmentId: id, asOf: day }))!;
  const scheme = (await benefitSchemeView(w.ctx, id, day)).perType.find((row) => row.leaveTypeId === leaveTypeId)!;
  const assigned = (await employeeAssignmentOverviewFor(w.ctx, { employmentId: id, asOf: day }))!.find((row) => row.leaveTypeId === leaveTypeId)!;
  const grid = (await employeeBalanceRows(w.ctx, id, day, 'en')).find((row) => row.leaveTypeId === leaveTypeId)!;
  const own = (await employeeBalanceRows(employee, id, day, 'en', {}, { audience: 'self' })).find((row) => row.leaveTypeId === leaveTypeId)!;
  const card = (await myLeaveDashboard(employee, id, { today: day })).cards.find((row) => row.leaveTypeId === leaveTypeId)!;
  const home = (await myCurrentLeaveCards(employee, id, { today: day })).find((row) => row.leaveTypeId === leaveTypeId)!;
  const why = await explainOwnLeaveEntitlement(employee, { leave_type: leaveType, as_of: day }) as unknown as { employments: { eligibleDays: number; proration: { displayEntitlementDays: number } }[] };
  return {
    table: {
      resolver: resolved?.templateName, coverage: coverage.table?.name, scheme: scheme.templateName, assignment: assigned.tableName,
      breakdown: breakdown.entitlementTemplateName, grid: grid.entitlementTemplateName, myLeave: card.breakdown?.entitlementTemplateName,
    },
    // The full-year figure of the table in force.
    tableDays: {
      coverage: coverage.entitledDays, scheme: scheme.daysAtService, breakdown: breakdown.eligibleDays, myLeave: card.breakdown?.eligibleDays, assistant: why.employments[0].eligibleDays,
    },
    // What this leave year gives.
    entitlement: { breakdown: breakdown.entitlement.displayEntitlementDays, myLeave: card.entitlement, assistant: why.employments[0].proration.displayEntitlementDays },
    balance: { grid: grid.balance, own: own.balance, myLeave: card.balance, home: home.canApplyFor },
  };
}
const all = (keys: Record<string, unknown>, value: unknown) => Object.fromEntries(Object.keys(keys).map((key) => [key, value]));

describe('every reader agrees', () => {
  it('before the date, on it and after it', async () => {
    const id = await waiting(w);
    const employee = await sessionOf(w, id, 'employee');
    vi.stubEnv('AI_CONFIG_SECRET', 'fictional-benefit-date-passphrase');
    await setModule(w.b.tenantId, 'assistant', 'active');
    await grantAssistant(w.ctx, { appUserId: employee.userId! });
    // [day, the table in force, its days, Annual Leave's year, Medical Leave's]. The balances are those of before the night of the date.
    for (const [day, i, tableDays, medical] of [[SAVED_ON, 0, 14, 14], ['2026-09-30', 0, 14, 14], [BENEFIT_ON, 1, 18, 18], ['2026-10-02', 1, 18, 18], ['2026-12-31', 1, 18, 18]] as const) {
      const a = await readers(id, employee, annual, 'Annual Leave', day);
      expect(a, `Annual Leave on ${day}`).toEqual({ table: all(a.table, TABLES.annual[i]), tableDays: all(a.tableDays, tableDays), entitlement: all(a.entitlement, 15), balance: all(a.balance, 9) });
      const m = await readers(id, employee, w.sick, 'Medical Leave', day);
      expect(m, `Medical Leave on ${day}`).toEqual({ table: all(m.table, TABLES.medical[i]), tableDays: all(m.tableDays, tableDays), entitlement: all(m.entitlement, medical), balance: all(m.balance, 14) });
    }
  });

  it('the day changes at midnight in Kuala Lumpur', async () => {
    const id = await waiting(w);
    const employee = await sessionOf(w, id, 'employee');
    const names = async (at: string) => {
      clock.at = new Date(at);
      const card = (await myLeaveDashboard(employee, id, { today: todayInKualaLumpur() })).cards.find((row) => row.leaveTypeId === w.sick)!;
      const coverage = (await entitlementCoverageDetail(w.ctx, { leaveTypeId: w.sick, employmentId: id }))!;
      return [(await show(id)).asOf, card.breakdown!.entitlementTemplateName, card.entitlement, coverage.table!.name, (await leaveBenefitDateHistoryFor(w.ctx, id))![0].toCome];
    };
    expect(await names('2026-09-30T23:59:59+08:00')).toEqual(['2026-09-30', TABLES.medical[0], 14, TABLES.medical[0], true]);
    expect(await names('2026-10-01T00:00:00+08:00')).toEqual(['2026-10-01', TABLES.medical[1], 18, TABLES.medical[1], false]);
  });

  it('an administrator of the one company, the manager and the employee read the same; another company\'s administrator nothing', async () => {
    const id = await waiting(w);
    const managerId = await hire(w, 'MANAGER');
    await owner.db.insert(schema.reportingLine).values({ tenantId: w.b.tenantId, subordinateEmploymentId: id, managerEmploymentId: managerId, lineType: 'administrative', validFrom: '2025-01-01' });
    const beta = await hire(w, 'BETA-ADMIN', { companyId: w.company2 });
    const oneCompany: SessionContext = { ...w.ctx, grants: [{ role: 'hr_admin', companyId: w.b.companyId }] };
    const people = { oneCompany, manager: await sessionOf(w, managerId, 'manager'), employee: await sessionOf(w, id, 'employee') };
    const otherCompany = await sessionOf(w, beta, 'hr_admin', w.company2);
    for (const [day, name, days] of [['2026-09-30', TABLES.medical[0], 14], [BENEFIT_ON, TABLES.medical[1], 18]] as const) {
      on(day);
      for (const [who, as] of Object.entries(people)) {
        const shown = (await leaveEntitlementBreakdown(as, id, w.sick, day, 'en'))!;
        expect([shown.entitlementTemplateName, shown.entitlement.displayEntitlementDays], `${who} on ${day}`).toEqual([name, days]);
      }
      expect(await leaveEntitlementBreakdown(otherCompany, id, w.sick, day, 'en')).toBeNull();
      expect(await entitlementCoverageDetail(otherCompany, { leaveTypeId: w.sick, employmentId: id, asOf: day })).toBeNull();
      expect((await entitlementCoverageDetail(oneCompany, { leaveTypeId: w.sick, employmentId: id, asOf: day }))!.table!.name).toBe(name);
    }
    // A date still to come is set by the same administrators as any other, and by nobody else.
    const next = '2026-11-01';
    on(SAVED_ON);
    for (const as of [people.manager, people.employee, otherCompany]) await expect(show(id, next, as)).rejects.toThrow(/unavailable/);
    await tick(w, id, next, { ctx: oneCompany });
    expect(await dates(id)).toEqual([[BENEFIT_ON, 'replaced'], [next, null]]);
  });
});

describe('leave earned through the year', () => {
  it.each([
    // [method, not ticked and ticked by the day of saving, after each accrual run: 30-Sep, 01-Oct, 31-Dec]
    ['earned_monthly', [12, 9.33], [10.5, 12, 15]],
    ['earned_daily', [11.19, 8.71], [10.47, 10.52, 15.01]],
  ] as const)('%s: the accrual run, as the night runs it, gives the plan\'s figures around the date', async (accrualMethod, byToday, figures) => {
    await method(accrualMethod);
    const id = await promoted(w, 'EARNED');
    await accrueEarnedLeave(w.ctx, { asOf: SAVED_ON, employmentIds: [id] });
    const preview = await show(id, BENEFIT_ON);
    const row = (side: typeof preview.notTicked) => side.find((figure) => figure.leaveTypeId === annual)!;
    expect([row(preview.notTicked).byToday, row(preview.ticked!).byToday]).toEqual(byToday);
    await tick(w, id);
    expect(await left(id, annual)).toBe(byToday[1]);
    const seen: number[] = [];
    for (const asOf of ['2026-09-30', BENEFIT_ON, '2026-12-31']) {
      on(asOf);
      // Nobody is signed in: the run must still find the date, or it would give the days of today's Job Grade.
      await accrueEarnedLeave(accrualContext(w), { asOf, employmentIds: [id] });
      seen.push(await left(id, annual));
    }
    expect(seen).toEqual(figures);
  });
});

describe('the leave year and the date', () => {
  /** What opening 2027 gave: Annual Leave and Medical Leave. */
  const given = (id: string) => Promise.all([annual, w.sick].map(async (type) => (await entries(id, type)).filter(([kind, , day]) => kind === 'accrual' && day === '2027-01-01').map(([, days]) => days)[0]));
  const generate = (ids: string[], year: number) => ({ year, leaveTypeIds: [annual, w.sick], targetMode: 'individual' as const, employmentIds: ids });

  it('a leave year opened before the date, and one opened after it, by the opening and by Leave Generation', async () => {
    const [early, generated, late, lateGenerated] = [await promoted(w, 'EARLY'), await promoted(w, 'EARLY-GENERATED'), await promoted(w, 'LATE'), await promoted(w, 'LATE-GENERATED')];
    for (const id of [early, generated, late, lateGenerated]) {
      expect((await show(id, BENEFIT_ON)).set).toMatchObject({ changes: [], notGivenYet: true });
      await tick(w, id);
      expect(await ledger(id)).toEqual([]);
    }
    on('2026-08-20');
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [early] });
    const preview = await previewLeaveGeneration(w.ctx, generate([generated], 2026));
    const run = await runLeaveGeneration(w.ctx, generate([generated], 2026));
    expect(run.lines.map((line) => [line.leaveTypeName, line.days]).sort()).toEqual([['Annual Leave', 15], ['Medical Leave', 14]]);
    expect(preview.lines.map((line) => line.days)).toEqual(run.lines.map((line) => line.days));
    expect([preview.decidedBy[0].templateName, run.decidedBy[0].templateName]).toEqual([TABLES.annual[0], TABLES.annual[0]]);
    on('2026-10-05');
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [late] });
    const after = await runLeaveGeneration(w.ctx, generate([lateGenerated], 2026));
    expect(after.decidedBy[0].templateName).toBe(TABLES.annual[1]);
    expect([await balances(w, early), await balances(w, generated), await balances(w, late), await balances(w, lateGenerated)]).toEqual([[15, 14], [15, 14], [15, 18], [15, 18]]);
  });

  it('a date in the next leave year: this year stays on the earlier table, and the next is given in two parts', async () => {
    on('2026-12-01');
    const [april, newYear] = [await waiting(w, 'APRIL', { benefitOn: '2027-04-01', hiredOn: ONE_YEAR_IN_2027 }), await waiting(w, 'NEW-YEAR', { benefitOn: '2027-01-01' })];
    expect([await balances(w, april, 2026), await balances(w, newYear, 2026)]).toEqual([[8, 14], [8, 14]]);
    // Opened ahead, before either date.
    on('2026-12-15');
    await openLeaveYear(w.ctx, { year: 2027, employmentIds: [april, newYear] });
    expect([await given(april), await given(newYear)]).toEqual([[17, 14], [18, 18]]);
    // The next recalculation agrees, on the first day and on the last one before the date.
    const before = [await ledger(april), await ledger(newYear)];
    for (const day of ['2027-01-01', '2027-03-31']) {
      on(day);
      for (const id of [april, newYear]) await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'employment_changed' });
    }
    expect([await ledger(april), await ledger(newYear)]).toEqual(before);
  });

  it('the legal minimum still holds before the date: two years of service on 01-Jan-2027 is 18 days of Medical Leave on either table', async () => {
    on('2026-12-01');
    const id = await waiting(w, 'TWO-YEARS', { benefitOn: '2027-04-01' });
    on('2027-01-02');
    await openLeaveYear(w.ctx, { year: 2027, employmentIds: [id] });
    expect(await given(id)).toEqual([17, 18]);
  });

  it('a leave year already opened ahead is corrected with the save, from its own first day', async () => {
    on('2026-12-01');
    const id = await aina(w, 'AHEAD', 6, ONE_YEAR_IN_2027);
    await openLeaveYear(w.ctx, { year: 2027, employmentIds: [id] });
    const { set } = await show(id, '2027-04-01');
    // What 2026 did not carry was taken off when 2027 was opened, and no later correction of 2026 works it out again (a grade that
    // changes, leave taken in December). So the days this save takes off 2026 come out of 2027's balance, and HR reads that here.
    expect(set!.changes.map((change) => [change.leaveType, change.year, change.ahead, change.days, change.before, change.after])).toEqual([
      ['Annual Leave', 2026, false, -4, 12, 8], ['Medical Leave', 2026, false, -4, 18, 14], ['Annual Leave', 2027, true, -1, 14, 13], ['Medical Leave', 2027, true, -4, 14, 10],
    ]);
    const before = await ledger(id);
    await tick(w, id, '2027-04-01');
    expect((await ledger(id)).filter((row) => !before.some((old) => old.id === row.id)).map((row) => [row.effectiveOn, row.entryType, row.days]).sort()).toEqual([
      ['2026-12-01', 'adjustment', '-4.00'], ['2026-12-01', 'adjustment', '-4.00'], ['2027-01-01', 'adjustment', '-1.00'], ['2027-01-01', 'adjustment', '-4.00'],
    ]);
    expect(await balances(w, id)).toEqual([13, 10]);
  });

  it('what is carried into a leave year follows the table in force on the day it opened', async () => {
    // JG1 carries up to 3 days and JG2 up to 5, and this leave type takes the carry from its tables.
    const carry = (name: string, days: string) => owner.db.update(schema.entitlementTemplate).set({ carryMethod: 'fixed', carryDays: days }).where(eq(schema.entitlementTemplate.name, name));
    await carry(TABLES.annual[0], '3');
    await carry(TABLES.annual[1], '5');
    await owner.db.update(schema.leaveType).set({ carryByTableFromYear: 2026 }).where(eq(schema.leaveType.id, annual));
    on('2026-12-01');
    const [april, newYear, never] = [await waiting(w, 'APRIL', { benefitOn: '2027-04-01' }), await waiting(w, 'NEW-YEAR', { benefitOn: '2027-01-01' }), await aina(w, 'NEVER')];
    on('2027-01-02');
    await openLeaveYear(w.ctx, { year: 2027, employmentIds: [april, newYear, never] });
    // 8, 8 and 12 days were left. Given for 2027: 17, 18 and 18.
    expect([await left(april, annual), await left(newYear, annual), await left(never, annual)]).toEqual([17 + 3, 18 + 5, 18 + 5]);
    const report = await carryForwardReport(w.ctx, undefined, { year: 2027 });
    expect([april, newYear, never].map((id) => report.find((row) => row.employmentId === id)?.carried)).toEqual([3, 5, 5]);
    // After the date the year's own opening still answers as it did on its first day.
    on('2027-04-02');
    const shown = (await leaveEntitlementBreakdown(w.ctx, april, annual, '2027-04-02', 'en', { derivation: true }))!;
    expect([shown.entitlementTemplateName, shown.entitlement.displayEntitlementDays]).toEqual([TABLES.annual[1], 17]);
  });
});
