/** Board 0c66303a — Leave Management reads less and says the same, against the database:
 *
 *  - the Replacement Leave answer on Leave Entitlement is the one the service gives HR by itself and the one the employee's own
 *    screen gets, for every reason it can have and for every way a company chooses who may ask; where the customer has no active
 *    Replacement Leave type it is not asked;
 *  - the overview's balances, years and year facts, answered from the one read of the employee's leave rows, are those of the
 *    statements they replace: today, in an earlier year and for the leave types HR sees and the employee does not;
 *  - the entitlement recalculations read with the adjustments are those of `listEntitlementRecalcAudit`, in its order.
 *
 * Every comparison is also held against values worked out by hand from the fixture. All names are invented. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { leaveEntitlementOverviewTx, replacementAvailabilityTx } from '../app/admin/leave-config/leave-management/overview-data';
import { employeeBalanceRows } from '../app/leave/balance-rows/rows';
import { listEntitlementRecalcAudit } from '../core/leave';
import { leaveInquirySnapshot, verifiedInquirySelectionTx, type LeaveInquiryContext } from '../core/leave-inquiry';
import { leaveManagementAdjustmentsTx, leaveManagementYearInputsTx } from '../core/leave-management';
import { offeredLeaveYears } from '../core/my-leave';
import { hireEmployee } from '../core/org';
import { readOwnLeaveInputsTx } from '../core/own-leave-inputs';
import { leaveBalancesTx } from '../core/read';
import { replacementRequestAvailability, type ReplacementRequestAvailability } from '../core/replacement-request';
import { setToilPolicy, type ToilPolicyInput } from '../core/toil';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import * as s from '../db/schema';
import { InquiryQueryError, parseInquiryQuery } from '../lib/leave-inquiry-query';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, setModule, type Base } from './harness';
import { actor, day, type Actor } from './helpers/overtime-application-fixture';
import { otherCompany, salary, scopedHr, template } from './helpers/overtime-claim-fixture';

let b: Base, hr: SessionContext, me: Actor;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'attendance', 'active');
  await setModule(b.tenantId, 'toil', 'active');
  hr = await entitledCtx(b);
  me = await actor(b, 'Fictional Hafiz');
});

const queryOf = (employmentId = me.employmentId) => parseInquiryQuery({ emp: employmentId }, 'balances');
/** As the page reads: one session for the snapshot and every read in it. */
const inSnapshot = <T>(read: (tx: Tx, ctx: SessionContext, scope: LeaveInquiryContext) => Promise<T>, { ctx = hr, companyIds = [b.companyId], employmentId = me.employmentId } = {}) =>
  leaveInquirySnapshot(ctx, companyIds, queryOf(employmentId), (tx, scope) => read(tx, ctx, scope));

describe('whether the employee may ask for Replacement Leave', () => {
  const TODAY = day(0);
  let replacement: string;
  const no = (reason: ReplacementRequestAvailability['reason']): ReplacementRequestAvailability => ({ allowed: false, reason });
  const yes = (requiresFirstScheduleConsent: boolean): ReplacementRequestAvailability => ({ allowed: true, requiresFirstScheduleConsent });
  const settings = (over: Partial<ToilPolicyInput> = {}) => setToilPolicy(hr, { companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay',
    allowFirstScheduleEligible: false, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true, ...over });
  /** Who may ask, as the settings page of Replacement Credit stores it. */
  const mayAsk = (requestSelectionMode: 'criteria' | 'named', requestCriteria: Record<string, unknown> | null) =>
    owner.db.update(s.toilPolicy).set({ requestSelectionMode, requestCriteria }).where(eq(s.toilPolicy.companyId, b.companyId));
  const nameThem = async () => {
    const [policy] = await owner.db.select({ id: s.toilPolicy.id }).from(s.toilPolicy).where(eq(s.toilPolicy.companyId, b.companyId));
    await owner.db.insert(s.toilRequestMember).values({ tenantId: b.tenantId, policyId: policy.id, employmentId: me.employmentId });
  };
  /** What Leave Entitlement shows over its table: nothing (null) when the answer is not asked for. */
  const onThePage = (ctx: SessionContext, { companyIds = [b.companyId], employmentId = me.employmentId } = {}) => inSnapshot(async (tx, _, scope) => {
    const overview = await leaveEntitlementOverviewTx(tx, ctx, scope, queryOf(employmentId), { today: TODAY, rawYear: undefined, locale: 'en' });
    return overview.hasReplacementLeave ? replacementAvailabilityTx(tx, ctx, overview, TODAY) : null;
  }, { ctx, companyIds, employmentId });
  /** HR on the page, HR asking the service by itself, and the employee, who has their own session. */
  async function everybody(who: Actor = me, companyIds?: string[]) {
    const now = await entitledCtx(b), own = { ...who.ctx, entitlements: now.entitlements };
    return {
      page: await onThePage(now, { companyIds, employmentId: who.employmentId }),
      service: await replacementRequestAvailability(now, who.employmentId, TODAY),
      employee: await replacementRequestAvailability(own, who.employmentId, TODAY),
    };
  }
  const all = (answer: ReplacementRequestAvailability) => ({ page: answer, service: answer, employee: answer });

  beforeEach(async () => {
    [{ id: replacement }] = await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code: 'REPLACEMENT', name: 'Fictional Replacement Leave' }).returning({ id: s.leaveType.id });
    await settings();
    await salary(b, me, 9000);
  });

  it.each<[string, () => Promise<unknown>, ReplacementRequestAvailability]>([
    ['everything is in order', async () => {}, yes(false)],
    ['Replacement Leave is not part of the account', () => setModule(b.tenantId, 'toil', null), no('module_off')],
    ['the company has saved no settings', () => owner.db.delete(s.toilPolicy).where(eq(s.toilPolicy.companyId, b.companyId)), no('not_enabled')],
    ['the company has it switched off', () => settings({ enabled: false }), no('not_enabled')],
    ['the company takes no requests', () => settings({ employeeRequestEnabled: false }), no('employee_requests_off')],
    ['the older choice leaves their department out', () => settings({ requestEligibility: { departmentIds: [b.deptB] } }), no('not_eligible')],
    ['the older choice names their department', () => settings({ requestEligibility: { departmentIds: [b.deptA] } }), yes(false)],
    ['the filters leave them out', () => mayAsk('criteria', { departmentIds: [b.deptB] }), no('not_eligible')],
    ['the filters match them', () => mayAsk('criteria', { departmentIds: [b.deptA] }), yes(false)],
    ['the list of names is without them', () => mayAsk('named', null), no('not_eligible')],
    ['the list of names has them', async () => { await mayAsk('named', null); await nameThem(); }, yes(false)],
    ['their overtime is paid only', () => template(hr, { entitlement: 'pay' }), no('not_claimable')],
    ['their overtime gives Replacement Leave only', () => template(hr, { entitlement: 'leave' }), yes(false)],
    ['no salary is on record', () => owner.db.delete(s.compensation).where(eq(s.compensation.employmentId, me.employmentId)), no('hr_check_needed')],
    ['overtime pay is protected', () => salary(b, me, 2000, day(-5)), no('first_schedule_protected')],
    ['it is protected and the company asks for their agreement', async () => { await salary(b, me, 2000, day(-5)); await settings({ allowFirstScheduleEligible: true }); }, yes(true)],
  ])('%s: the same answer on the page, by itself and for the employee', async (_name, change, answer) => {
    await change();
    expect(await everybody()).toEqual(all(answer));
  }, 60_000);

  it('follows each employee\'s own company, and is the same for HR of that company only', async () => {
    const second = await otherCompany(b), there = await actor(b, 'Fictional Mei', { companyId: second.companyId, departmentId: second.departmentId });
    await salary(b, there, 9000);
    const both = [b.companyId, second.companyId];
    expect(await everybody(there, both)).toEqual(all(no('not_enabled')));
    expect(await everybody(me, both)).toEqual(all(yes(false)));
    await settings({ companyId: second.companyId, employeeRequestEnabled: false });
    const own = { ...(await scopedHr(b, await actor(b, 'Fictional HR'), [second.companyId])), entitlements: hr.entitlements };
    expect(await onThePage(own, { companyIds: [second.companyId], employmentId: there.employmentId })).toEqual(no('employee_requests_off'));
    expect(await replacementRequestAvailability(own, there.employmentId, TODAY)).toEqual(no('employee_requests_off'));
  }, 60_000);

  it('is not asked where the customer has no Replacement Leave type, or only a retired one', async () => {
    await owner.db.update(s.leaveType).set({ archivedAt: new Date('2026-01-01T00:00:00Z') }).where(eq(s.leaveType.id, replacement));
    // By itself the service still says yes: it is the page that has nothing to explain.
    expect(await everybody()).toEqual({ page: null, service: yes(false), employee: yes(false) });
    await owner.db.delete(s.leaveType).where(eq(s.leaveType.id, replacement));
    expect((await everybody()).page).toBeNull();
    // Found by its role, whatever its code.
    await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code: 'FICTIONAL', name: 'Fictional Time Off In Lieu', role: 'replacement' });
    expect((await everybody()).page).toEqual(yes(false));
  }, 60_000);

  it('somebody the database tells nothing gets no yes, and what is read after it can still be read', async () => {
    const colleague = await actor(b, 'Fictional colleague'), ctx = { ...colleague.ctx, entitlements: hr.entitlements };
    const alone = await replacementRequestAvailability(ctx, me.employmentId, TODAY);
    expect(alone.allowed).toBe(false);
    await withTenant(ctx, async (tx) => {
      expect(await replacementAvailabilityTx(tx, ctx, me, TODAY)).toEqual(alone);
      const [next] = await tx.execute<{ still: number }>(sql`select 1 as still`);
      expect(next!.still).toBe(1);
    });
    // And an employment that is not there.
    const nobody = randomUUID();
    expect(await replacementRequestAvailability(hr, nobody, TODAY)).toEqual(no('no_employment'));
    expect(await withTenant(hr, (tx) => replacementAvailabilityTx(tx, hr, { employmentId: nobody }, TODAY))).toEqual(no('no_employment'));
  }, 60_000);
});

describe('the overview from one read of the employee\'s leave rows', () => {
  const TODAY = '2026-06-15';
  const types: Record<string, string> = {};
  const leaveType = async (key: string, extra: Partial<typeof s.leaveType.$inferInsert> = {}) => {
    const [row] = await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code: key.toUpperCase(), name: `Fictional ${key} leave`, paid: true, counting: 'calendar_days', ...extra }).returning({ id: s.leaveType.id });
    types[key] = row.id;
  };
  const ledger = (key: string, entryType: 'accrual' | 'debit' | 'adjustment', days: string, effectiveOn: string, reason: string | null = null) =>
    owner.db.insert(s.leaveLedger).values({ tenantId: b.tenantId, employmentId: me.employmentId, leaveTypeId: types[key]!, entryType, days, effectiveOn, reason });

  beforeEach(async () => {
    types.annual = b.annualLeaveTypeId;
    me = { ...me, ...(await hireEmployee(hr, { person: { fullName: 'Fictional Farid', primaryEmail: `${randomUUID()}@example.invalid` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-04-10' })) };
    await leaveType('anniversary', { yearCycleOverride: 'a2a' });
    await leaveType('event', { yearCycleOverride: 'event', eventDaysPerEvent: '3' });
    await leaveType('none', { entitlementType: 'none' });
    await leaveType('hidden', { visibleToEmployee: false });
    await leaveType('borrower', { balanceSourceTypeId: b.annualLeaveTypeId });
    await leaveType('female', { eligibility: { gender: ['female'] } as never });
    await leaveType('retired');
    await owner.db.update(s.person).set({ gender: 'male' }).where(eq(s.person.id, me.personId));
    await seedEntitlement(hr, { leaveTypeId: b.annualLeaveTypeId, serviceBands: [{ fromYears: 0, toYears: 2, days: 12 }, { fromYears: 2, toYears: null, days: 16 }], validFrom: '2024-01-01' });
    // Annual: 9.00 at 31 December 2025 (12 − 3); 22.50 on 15 June 2026 (9 + 14 − 2 + 1.50), of which 2 wait.
    await ledger('annual', 'accrual', '12', '2025-03-01');
    await ledger('annual', 'debit', '-3', '2025-07-01');
    await ledger('annual', 'accrual', '14', '2026-01-01');
    await ledger('annual', 'debit', '-2', '2026-02-10');
    await ledger('annual', 'adjustment', '1.5', '2026-03-01', 'Fictional correction');
    await ledger('anniversary', 'accrual', '5', '2025-05-01');
    await ledger('anniversary', 'accrual', '6', '2026-04-01');
    await ledger('hidden', 'accrual', '2', '2026-02-01');
    await ledger('retired', 'accrual', '4', '2026-02-01');
    await ledger('female', 'accrual', '3', '2026-02-01');
    await owner.db.update(s.leaveType).set({ archivedAt: new Date('2026-03-01T00:00:00Z') }).where(eq(s.leaveType.id, types.retired!));
    await owner.db.insert(s.leaveRequest).values([
      { tenantId: b.tenantId, employmentId: me.employmentId, leaveTypeId: types.annual, startDate: '2026-06-10', endDate: '2026-06-11', days: '2', status: 'pending' },
      { tenantId: b.tenantId, employmentId: me.employmentId, leaveTypeId: types.borrower!, startDate: '2026-06-12', endDate: '2026-06-12', days: '1', status: 'pending' },
    ]);
  });

  it('gives the balances of the statements it stands for: every type, every date and every choice the screen makes', async () => {
    await inSnapshot(async (tx, ctx) => {
      const own = await readOwnLeaveInputsTx(tx, me.employmentId, TODAY);
      for (const asOf of [TODAY, '2025-12-31', '2026-03-31']) {
        for (const includeIneligible of [false, true]) {
          const asked = { includeHidden: true, includeArchived: true, includeIneligible, asOf };
          const live = await leaveBalancesTx(tx, ctx, me.employmentId, 'en', asked), ids = live.map((row) => row.leaveTypeId);
          expect(ids, 'the rows are there to be compared').toEqual(expect.arrayContaining(['annual', 'anniversary', 'hidden', 'borrower', ...(asOf === TODAY ? ['retired'] : [])].map((key) => types[key])));
          // The one for women: only when it is asked for, and from its first record on, which is of February 2026.
          expect(ids.includes(types.female!), `for women, ${asOf} ${includeIneligible}`).toBe(includeIneligible && asOf !== '2025-12-31');
          expect(await leaveBalancesTx(tx, ctx, me.employmentId, 'en', asked, own), `${asOf} ${includeIneligible}`).toStrictEqual(live);
        }
        const chosen = { requestedTypeIds: [types.annual!, types.anniversary!] };
        for (const more of [{}, chosen]) {
          const live = await employeeBalanceRows(ctx, me.employmentId, asOf, 'en', {}, { tx, includeIneligible: false, ...more });
          expect(await employeeBalanceRows(ctx, me.employmentId, asOf, 'en', {}, { tx, inputs: own, includeIneligible: false, ...more }), `${asOf} ${Object.keys(more)}`).toStrictEqual(live);
        }
      }
    });
  }, 60_000);

  it('shows the figures worked out by hand, today and at the end of the year before', async () => {
    const read = (rawYear?: string) => inSnapshot((tx, ctx, scope) => leaveEntitlementOverviewTx(tx, ctx, scope, queryOf(), { today: TODAY, rawYear, locale: 'en' }));
    const figure = (overview: Awaited<ReturnType<typeof read>>, key: string) => { const row = overview.rows.find((r) => r.leaveTypeId === types[key])!; return [row.balance, row.asOf]; };
    const now = await read(), before = await read('2025');
    expect([now.years, now.selectedYear, now.hasReplacementLeave]).toEqual([[2026, 2025], 2026, false]);
    expect([figure(now, 'annual'), figure(now, 'anniversary'), figure(now, 'hidden'), figure(now, 'retired')]).toEqual([[22.5, TODAY], [11, TODAY], [2, TODAY], [4, TODAY]]);
    expect(now.ineligibleTypes).toEqual([{ name: 'Fictional female leave', balance: 3 }]);
    expect([before.selectedYear, figure(before, 'annual'), figure(before, 'anniversary')]).toEqual([2025, [9, '2025-12-31'], [5, '2026-03-31']]);
  }, 60_000);

  it('gives the years and the facts of the leave year of the statements it stands for, and their refusal', async () => {
    await inSnapshot(async (tx, ctx, scope) => {
      const selection = await verifiedInquirySelectionTx(tx, ctx, scope, queryOf()), own = await readOwnLeaveInputsTx(tx, me.employmentId, TODAY);
      const ids = [...Object.values(types), types.annual!];
      const live = await leaveManagementYearInputsTx(tx, selection, ids);
      expect(await leaveManagementYearInputsTx(tx, selection, ids, own)).toEqual(live);
      expect(live.hiredOn).toBe('2024-04-10');
      expect([...live.perEventTypeIds]).toEqual([types.event]);
      expect([...live.noBalanceTypeIds]).toEqual([types.none]);
      expect(live.cycleByType.size).toBe(8);
      // The one type with a cycle of its own, and one that follows the company.
      const [{ leaveCycle }] = await owner.db.select({ leaveCycle: s.company.leaveCycle }).from(s.company).where(eq(s.company.id, b.companyId));
      expect([live.cycleByType.get(types.anniversary!), live.cycleByType.get(types.annual!)]).toEqual(['anniversary', leaveCycle]);
      expect(await offeredLeaveYears(ctx, me.employmentId, TODAY, '2024-04-10', live.cycleByType, tx, own)).toEqual([2026, 2025]);
      expect(await offeredLeaveYears(ctx, me.employmentId, TODAY, '2024-04-10', live.cycleByType, tx)).toEqual([2026, 2025]);
      // An employee who is in none of the companies.
      const elsewhere = { ...selection, companyIds: [randomUUID()] };
      for (const inputs of [undefined, own]) await expect(leaveManagementYearInputsTx(tx, elsewhere, ids, inputs)).rejects.toBeInstanceOf(InquiryQueryError);
    });
  }, 60_000);
});

describe('the entitlement recalculations read with the adjustments', () => {
  const YEAR = { from: '2026-01-01', to: '2026-12-31' };
  const read = (period = YEAR, employmentId = me.employmentId) =>
    inSnapshot((tx, ctx, scope) => leaveManagementAdjustmentsTx(tx, ctx, scope, queryOf(employmentId), period), { employmentId });

  it('are the rows of their own read, newest first, with and without an adjustment', async () => {
    const other = await actor(b, 'Fictional Other'), annual = b.annualLeaveTypeId, gone = randomUUID();
    const [study] = await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code: 'STUDY', name: 'Fictional Study Leave' }).returning({ id: s.leaveType.id });
    const [sixteen, seventeen] = await owner.db.insert(s.jobGrade).values([{ tenantId: b.tenantId, code: 'F16', name: 'Fictional Grade 16' }, { tenantId: b.tenantId, code: 'F17', name: 'Fictional Grade 17' }]).returning({ id: s.jobGrade.id });
    const id = (n: number) => `0b1c2d3e-4f50-4a6b-8c7d-${String(n).padStart(12, '0')}`;
    const at = (n: number, createdAt: string, v: Partial<typeof s.leaveEntitlementRecalcAudit.$inferInsert> & { previousEntitlement: string; newEntitlement: string; delta: string; reason: string; effectiveOn: string }) =>
      ({ id: id(n), tenantId: b.tenantId, employmentId: me.employmentId, leaveTypeId: annual, createdAt: new Date(createdAt), ...v });
    await owner.db.insert(s.leaveEntitlementRecalcAudit).values([
      at(1, '2026-03-01T02:00:00Z', { previousEntitlement: '14', newEntitlement: '16', delta: '2', reason: 'movement_recorded', effectiveOn: '2026-03-01', changeEffectiveOn: '2026-02-01', previousGradeId: sixteen!.id, newGradeId: seventeen!.id }),
      // One change writes the rows of two leave types in the same moment: the id decides between them.
      at(2, '2026-05-01T02:00:00Z', { previousEntitlement: '16', newEntitlement: '14.50', delta: '-1.50', reason: 'leave_type_rules', effectiveOn: '2026-05-01' }),
      at(3, '2026-05-01T02:00:00Z', { leaveTypeId: study!.id, previousEntitlement: '3', newEntitlement: '5', delta: '2', reason: 'leave_type_rules', effectiveOn: '2026-05-01' }),
      // A grade that has left the catalogue: the row stays and the name is not there.
      at(4, '2025-06-01T02:00:00Z', { previousEntitlement: '12', newEntitlement: '14', delta: '2', reason: 'movement_applied', effectiveOn: '2025-06-01', previousGradeId: gone, newGradeId: sixteen!.id }),
      { ...at(5, '2026-06-01T02:00:00Z', { previousEntitlement: '1', newEntitlement: '2', delta: '1', reason: 'leave_type_rules', effectiveOn: '2026-06-01' }), employmentId: other.employmentId },
    ]);
    const none = { previousGradeId: null, newGradeId: null, previousGradeName: null, newGradeName: null, gradeChanged: false };
    const expected = [
      { id: id(3), leaveTypeId: study!.id, leaveTypeName: 'Fictional Study Leave', previousEntitlement: 3, newEntitlement: 5, delta: 2, reason: 'leave_type_rules', effectiveOn: '2026-05-01', changeEffectiveOn: null, tookEffectOn: '2026-05-01', ...none, createdAt: '2026-05-01T02:00:00.000Z' },
      { id: id(2), leaveTypeId: annual, leaveTypeName: 'Annual Leave', previousEntitlement: 16, newEntitlement: 14.5, delta: -1.5, reason: 'leave_type_rules', effectiveOn: '2026-05-01', changeEffectiveOn: null, tookEffectOn: '2026-05-01', ...none, createdAt: '2026-05-01T02:00:00.000Z' },
      { id: id(1), leaveTypeId: annual, leaveTypeName: 'Annual Leave', previousEntitlement: 14, newEntitlement: 16, delta: 2, reason: 'movement_recorded', effectiveOn: '2026-03-01', changeEffectiveOn: '2026-02-01', tookEffectOn: '2026-02-01', previousGradeId: sixteen!.id, newGradeId: seventeen!.id, previousGradeName: 'Fictional Grade 16', newGradeName: 'Fictional Grade 17', gradeChanged: true, createdAt: '2026-03-01T02:00:00.000Z' },
      { id: id(4), leaveTypeId: annual, leaveTypeName: 'Annual Leave', previousEntitlement: 12, newEntitlement: 14, delta: 2, reason: 'movement_applied', effectiveOn: '2025-06-01', changeEffectiveOn: null, tookEffectOn: '2025-06-01', previousGradeId: gone, newGradeId: sixteen!.id, previousGradeName: null, newGradeName: 'Fictional Grade 16', gradeChanged: true, createdAt: '2025-06-01T02:00:00.000Z' },
    ];
    expect(await listEntitlementRecalcAudit(hr, me.employmentId)).toEqual(expected);
    expect(await read()).toEqual({ rows: [], more: false, recalculations: expected });

    await owner.db.insert(s.leaveLedger).values({ tenantId: b.tenantId, employmentId: me.employmentId, leaveTypeId: annual, entryType: 'adjustment', days: '1.5', effectiveOn: '2026-04-01', reason: 'Fictional correction' });
    const both = await read();
    expect(both.rows.map((row) => [row.leaveType, row.days, row.effectiveOn])).toEqual([['Annual Leave', 1.5, '2026-04-01']]);
    expect(both.recalculations).toEqual(expected);
    // They are of every year, whatever the period of the list above them.
    expect(await read({ from: '2024-01-01', to: '2024-12-31' })).toEqual({ rows: [], more: false, recalculations: expected });
    expect((await read(YEAR, other.employmentId)).recalculations.map((row) => row.id)).toEqual([id(5)]);
  }, 60_000);

  it('are an empty list for an employee without any', async () => {
    expect(await read()).toEqual({ rows: [], more: false, recalculations: [] });
  }, 60_000);
});
