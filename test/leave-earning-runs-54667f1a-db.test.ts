/**
 * Board 54667f1a, part 1: A LEAVE TYPE THAT IS NOT ANNUAL LEAVE EARNS ITS DAYS OVER THE YEAR, on the real engines and a real
 * database. Study Leave of 12 days a year, so one day a month.
 *
 *  1. Monthly, daily and year end: what is given, when, and that a run repeated, or two runs at once, give nothing twice.
 *  2. Joiner, leaver, changed table, days added by hand or by an import.
 *  3. Every change of method in mid year: days already given count, none are taken back, none are given again.
 *  4. The leave cycles, and that every figure is the one Annual Leave with the same settings gets.
 *  5. A method stored before other leave could earn stays not in use until HR chooses one.
 *  6. Generate Entitlement: its preview is its run, and the reads do not grow with the employees.
 */
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accrueEarnedLeave, reprojectEntitlementForEmployment } from '../core/leave';
import { applyLeaveAdjustmentBatch } from '../core/leave-adjustment';
import { updateEntitlementTemplate } from '../core/entitlement-template';
import { previewLeaveGeneration, runLeaveGeneration } from '../core/leave-generation';
import { hireEmployee } from '../core/org';
import { leaveEntitlementBreakdown } from '../core/read';
import * as schema from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { EARNED, FULL, daysOf, earningWorld, sumIn, type EarningWorld } from './helpers/leave-earning-world';
import { observeStatements } from './helpers/statement-observer';
import { agreed, everyone, lineOf } from './helpers/until-month-world';

let b: Base;
let w: EarningWorld;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = earningWorld(b);
  vi.setSystemTime(new Date('2026-01-01T12:00:00+08:00'));
});
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

const recalculate = (day: string, employmentId: string) => w.on(day, () => reprojectEntitlementForEmployment(w.ctx, { employmentId, asOf: day, trigger: 'test profile change' }));
const status = async (day: string, employmentId: string, typeId: string) => (await w.on(day, () => leaveEntitlementBreakdown(w.ctx, employmentId, typeId, day, undefined, { derivation: true })))!;

describe('what is given, and when', () => {
  it('monthly: a day a month, on the day of the run; a run repeated gives nothing', async () => {
    const study = await w.upFrontType('STUDY');
    const aina = await w.hire('Fictional Aina');
    await w.choose('2026-01-05', study.id, 'earned_monthly');
    expect(await w.rows(aina, study.id), 'choosing a method gives no days').toEqual([]);
    expect((await w.credit('2026-01-31')).granted).toBe(1);
    expect((await w.credit('2026-03-31')).granted).toBe(1);
    expect((await w.credit('2026-03-31')).granted).toBe(0);
    expect(await w.rows(aina, study.id)).toEqual(['1 on 2026-01-31 accrual', '2 on 2026-03-31 accrual']);
    await w.credit('2026-12-31');
    await w.credit('2026-12-31');
    expect(await w.rows(aina, study.id)).toEqual(['1 on 2026-01-31 accrual', '2 on 2026-03-31 accrual', '9 on 2026-12-31 accrual']);
  });

  it('daily: a share for every day, and exactly the year at its end', async () => {
    const study = await w.upFrontType('STUDY');
    const aina = await w.hire('Fictional Aina');
    await w.choose('2026-01-05', study.id, 'earned_daily');
    await w.credit('2026-01-31');
    await w.credit('2026-06-30');
    expect(await w.rows(aina, study.id)).toEqual(['1.02 on 2026-01-31 accrual', '4.93 on 2026-06-30 accrual']);
    await w.credit('2026-12-31');
    expect(sumIn(await w.rows(aina, study.id), 2026)).toBe(12);
  });

  it('year end: nothing before 31 December, the whole year on it, once', async () => {
    const study = await w.upFrontType('STUDY');
    const aina = await w.hire('Fictional Aina');
    await w.choose('2026-01-05', study.id, 'earned_yearly_end');
    expect((await w.credit('2026-12-30')).granted).toBe(0);
    expect((await w.credit('2026-12-31')).granted).toBe(1);
    expect((await w.credit('2026-12-31')).granted).toBe(0);
    expect(await w.rows(aina, study.id)).toEqual(['12 on 2026-12-31 accrual']);
  });

  it('two credit runs, and Generate Entitlement with them, at the same moment give the days once', async () => {
    const study = await w.upFrontType('STUDY');
    const aina = await w.hire('Fictional Aina');
    await w.choose('2026-01-05', study.id, 'earned_monthly');
    const done = await w.on('2026-07-20', () => Promise.allSettled([
      accrueEarnedLeave(w.ctx, { asOf: '2026-07-20' }),
      accrueEarnedLeave(w.ctx, { asOf: '2026-07-20' }),
      runLeaveGeneration(w.ctx, everyone()),
    ]));
    expect(done.filter((r) => r.status === 'fulfilled').length).toBeGreaterThan(0);
    await w.credit('2026-07-20');
    expect(await w.rows(aina, study.id)).toEqual(['7 on 2026-07-20 accrual']);
  });

  it('the balance says that it accrues through the year, and then what was given', async () => {
    const study = await w.upFrontType('STUDY');
    const aina = await w.hire('Fictional Aina');
    await w.choose('2026-01-05', study.id, 'earned_monthly');
    expect((await status('2026-01-05', aina, study.id)).entitlementStatus).toBe('earned_accrual');
    await w.credit('2026-06-30');
    const after = await status('2026-06-30', aina, study.id);
    expect(after.entitlementStatus).toBe('granted');
    expect(after.derivation?.earned.byRule, 'the explanation names the figure the run gave, and the next one').toMatchObject({ figure: 6, nextChangeOn: '2026-07-01', periods: { total: 12, earned: 6 } });
  });
});

describe('joiner, leaver, table, hand', () => {
  it('a joiner earns by the month from the month of joining, by the day from the day, and the whole year at its end', async () => {
    const types = { earned_monthly: await w.upFrontType('MONTHLY'), earned_daily: await w.upFrontType('DAILY'), earned_yearly_end: await w.upFrontType('YEAREND') };
    for (const m of EARNED) await w.choose('2026-01-05', types[m].id, m);
    const { employmentId: joiner } = await w.on('2026-04-20', () => hireEmployee(w.ctx, {
      person: { fullName: 'Fictional Joiner', primaryEmail: 'joiner@t.local' }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2026-04-20', gradeId: null,
      grantLeaveTypes: [{ id: types.earned_monthly.id, code: 'MONTHLY' }, { id: types.earned_daily.id, code: 'DAILY' }, { id: types.earned_yearly_end.id, code: 'YEAREND' }],
    }));
    expect(await w.rows(joiner, types.earned_monthly.id), 'nothing is given on the first day').toEqual([]);
    await w.credit('2026-04-30');
    expect(await w.rows(joiner, types.earned_monthly.id)).toEqual(['1 on 2026-04-30 accrual']);
    // 11 of 365 days.
    expect(await w.rows(joiner, types.earned_daily.id)).toEqual(['0.36 on 2026-04-30 accrual']);
    expect(await w.rows(joiner, types.earned_yearly_end.id)).toEqual([]);
    await w.credit('2026-12-31');
    expect(sumIn(await w.rows(joiner, types.earned_monthly.id), 2026), 'April to December').toBe(9);
    // 256 of 365 days.
    expect(sumIn(await w.rows(joiner, types.earned_daily.id), 2026)).toBe(8.42);
    // Like the same leave given up front, which a joiner of any type but Annual Leave has in full.
    expect(await w.rows(joiner, types.earned_yearly_end.id)).toEqual(['12 on 2026-12-31 accrual']);
  });

  it('a leaver earns up to the last day of service and not after it, Annual Leave included', async () => {
    const types = { earned_monthly: await w.upFrontType('MONTHLY', 12, {}, 'sole table'), earned_daily: await w.upFrontType('DAILY', 12, {}, 'sole table'), earned_yearly_end: await w.upFrontType('YEAREND', 12, {}, 'sole table') };
    for (const m of EARNED) await w.choose('2026-01-05', types[m].id, m);
    await w.monthlyAnnual(12, {}, 'sole table');
    const june = await w.hire('Fictional June Leaver', '2023-01-02', '2026-06-30');
    for (let i = 0; i < 2; i += 1) await w.credit('2026-11-16');
    expect(await w.rows(june, types.earned_monthly.id)).toEqual(['6 on 2026-06-30 accrual']);
    expect(await w.rows(june, types.earned_daily.id)).toEqual(['5.95 on 2026-06-30 accrual']);
    await w.credit('2026-12-31');
    expect(await w.rows(june, types.earned_yearly_end.id), 'left before the last day of the year').toEqual([]);
    // It went on to December until board 80f9d462 gave Annual Leave the same end.
    expect(sumIn(await w.rows(june), 2026), 'Annual Leave: January to June').toBe(6);
    expect(await recalculate('2026-12-31', june)).toMatchObject({ affected: 0 });
  });

  it('a leaver whose last day is recorded late: a recalculation takes back what was credited after it', async () => {
    const study = await w.upFrontType('STUDY', 12, {}, 'sole table');
    await w.choose('2026-01-05', study.id, 'earned_monthly');
    const june = await w.hire('Fictional June Leaver');
    await w.credit('2026-06-30');
    await w.credit('2026-07-01');
    await owner.db.update(schema.employment).set({ terminatedOn: '2026-06-30' }).where(eq(schema.employment.id, june));
    expect(await recalculate('2026-07-10', june)).toEqual({ affected: 1, totalDelta: -1 });
    expect(await recalculate('2026-07-11', june)).toEqual({ affected: 0, totalDelta: 0 });
    expect(sumIn(await w.rows(june, study.id), 2026)).toBe(6);
  });

  it('a changed table: a larger one adds from the start of the year, a smaller one takes nothing back and waits', async () => {
    const more = await w.upFrontType('MORE'), less = await w.upFrontType('LESS');
    const aina = await w.hire('Fictional Aina');
    for (const t of [more, less]) await w.choose('2026-01-05', t.id, 'earned_monthly');
    await w.credit('2026-06-30');
    const table = (lineageId: string, days: number) => w.on('2026-07-01', () => updateEntitlementTemplate(w.ctx, { lineageId, serviceBands: [{ fromYears: 0, toYears: null, days }], validFrom: '2026-07-01' }));
    await table(more.lineageId, 24);
    await table(less.lineageId, 8);
    await w.credit('2026-07-31');
    // 24 ÷ 12 × 7 = 14, less the 6 given.
    expect(await w.rows(aina, more.id)).toEqual(['6 on 2026-06-30 accrual', '8 on 2026-07-31 accrual']);
    expect(await w.rows(aina, less.id), '8 ÷ 12 × 7 = 4.67 is less than the 6 given').toEqual(['6 on 2026-06-30 accrual']);
    expect(await recalculate('2026-08-01', aina), 'neither does a recalculation').toMatchObject({ totalDelta: 2 });
    expect(await w.rows(aina, less.id)).toEqual(['6 on 2026-06-30 accrual']);
    await w.credit('2026-12-31');
    expect([sumIn(await w.rows(aina, more.id), 2026), sumIn(await w.rows(aina, less.id), 2026)]).toEqual([24, 8]);
  });

  it('days HR adds by hand are extra, and stay extra: they neither replace nor repeat a credit', async () => {
    const study = await w.upFrontType('STUDY');
    const aina = await w.hire('Fictional Aina');
    await w.generate('2026-01-01');
    await w.on('2026-02-10', () => applyLeaveAdjustmentBatch(w.ctx, { leaveTypeIds: [study.id], days: 2, reason: 'Fictional course', effectiveOn: '2026-02-10', targetMode: 'individual', employmentIds: [aina] }));
    await w.choose('2026-03-10', study.id, 'earned_monthly');
    await w.credit('2026-11-30');
    await w.credit('2026-12-31');
    await recalculate('2026-12-31', aina);
    expect(await w.rows(aina, study.id)).toEqual(['12 on 2026-01-01 accrual', '2 on 2026-02-10 adjustment']);
  });

  it('is earned only by the employees the leave type is for', async () => {
    const study = await w.upFrontType('STUDY');
    const aina = await w.hire('Fictional Aina'), badrul = await w.hire('Fictional Badrul');
    const [person] = await owner.db.select({ id: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, badrul));
    await owner.db.update(schema.person).set({ gender: 'male' }).where(eq(schema.person.id, person.id));
    await w.setType(study.id, { eligibility: { gender: 'male' } as never });
    await w.choose('2026-01-05', study.id, 'earned_monthly');
    await w.credit('2026-02-28');
    await w.generate('2026-03-31');
    expect(await w.rows(badrul, study.id)).toEqual(['2 on 2026-02-28 accrual', '1 on 2026-03-31 accrual']);
    expect(await w.rows(aina, study.id)).toEqual([]);
  });
});

describe('a changed method in mid year', () => {
  const METHODS = [FULL, ...EARNED] as const;
  const PAIRS = METHODS.flatMap((from) => METHODS.filter((to) => to !== from).map((to) => [from, to] as const));

  it('every direction: what was given counts, no row is ever negative, and the year ends at 12 days', async () => {
    const aina = await w.hire('Fictional Aina');
    const types = new Map<string, string>();
    for (const [i, [from, to]] of PAIRS.entries()) {
      const { id } = await w.upFrontType(`CHANGE_${i}`);
      types.set(`${from} > ${to}`, id);
      if (from !== FULL) await w.choose('2025-12-20', id, from);
    }
    const all = async (day: string) => { await w.generate(day); await w.credit(day); };
    await all('2026-01-01');
    await w.credit('2026-06-30');
    const at = new Map<string, number>();
    for (const [key, id] of types) at.set(key, sumIn(await w.rows(aina, id), 2026));
    for (const [from, to] of PAIRS) await w.choose('2026-07-10', types.get(`${from} > ${to}`)!, to);
    for (const [key, id] of types) expect(sumIn(await w.rows(aina, id), 2026), `${key}: saving runs nothing`).toBe(at.get(key));
    // The same day, a profile change, a run in autumn, and the last day of the year, each of them twice.
    for (const day of ['2026-07-10', '2026-10-01', '2026-12-31']) { await all(day); await recalculate(day, aina); await all(day); }
    for (const [key, id] of types) {
      const rows = await w.rows(aina, id);
      expect(daysOf(rows).every((d) => d > 0), `${key}: ${rows.join(', ')}`).toBe(true);
      expect(sumIn(rows, 2026), `${key}: ${rows.join(', ')}`).toBe(12);
    }
  }, 300_000);

  it('full to monthly: the 12 days given count until December, and the next leave year starts at one day', async () => {
    const study = await w.upFrontType('STUDY');
    const aina = await w.hire('Fictional Aina');
    await w.generate('2026-01-01');
    await w.choose('2026-07-10', study.id, 'earned_monthly');
    await w.credit('2026-07-31');
    await w.credit('2026-12-31');
    expect(await w.rows(aina, study.id)).toEqual(['12 on 2026-01-01 accrual']);
    await w.credit('2027-01-31');
    // No carry forward is set: the year's 12 unused days end, as they do when the next year is opened.
    expect(await w.rows(aina, study.id)).toEqual(['12 on 2026-01-01 accrual', '-12 on 2027-01-01 adjustment', '1 on 2027-01-31 accrual']);
  });

  it('monthly to full: Generate Entitlement adds the rest of the year once, dated the day of the change', async () => {
    const study = await w.upFrontType('STUDY');
    const aina = await w.hire('Fictional Aina'), june = await w.hire('Fictional June Leaver', '2023-01-02', '2026-06-30');
    await w.choose('2026-01-05', study.id, 'earned_monthly');
    await w.credit('2026-06-30');
    await w.choose('2026-07-10', study.id, FULL);
    expect((await w.credit('2026-07-31', { leaveTypeIds: [study.id] })).emptyReason?.kind, 'the credit run no longer covers it').toBe('type_not_swept');
    const preview = await w.preview('2026-08-03');
    expect(lineOf(preview, aina, study.id)).toMatchObject({ outcome: 'granted', days: 6 });
    expect(agreed(await w.generate('2026-08-03'))).toEqual(agreed(preview));
    await w.generate('2026-08-04');
    expect(await w.rows(aina, study.id)).toEqual(['6 on 2026-06-30 accrual', '6 on 2026-07-10 accrual']);
    expect(await w.rows(june, study.id), 'who had left by then keeps what was earned').toEqual(['6 on 2026-06-30 accrual']);
  });

  it('monthly to daily, daily to monthly, monthly to year end: only what is not given yet', async () => {
    const md = await w.upFrontType('MD'), dm = await w.upFrontType('DM'), my = await w.upFrontType('MY');
    const aina = await w.hire('Fictional Aina');
    await w.choose('2026-01-05', md.id, 'earned_monthly');
    await w.choose('2026-01-05', dm.id, 'earned_daily');
    await w.choose('2026-01-05', my.id, 'earned_monthly');
    await w.credit('2026-06-30');
    await w.choose('2026-07-10', md.id, 'earned_daily');
    await w.choose('2026-07-10', dm.id, 'earned_monthly');
    await w.choose('2026-07-10', my.id, 'earned_yearly_end');
    await w.credit('2026-07-10');
    expect(await w.rows(aina, md.id), '191 of 365 days: 6.28').toEqual(['6 on 2026-06-30 accrual', '0.28 on 2026-07-10 accrual']);
    expect(await w.rows(aina, dm.id), 'seven months').toEqual(['5.95 on 2026-06-30 accrual', '1.05 on 2026-07-10 accrual']);
    expect(await w.rows(aina, my.id)).toEqual(['6 on 2026-06-30 accrual']);
    expect(await recalculate('2026-07-11', aina), 'a profile change takes none of them back').toMatchObject({ totalDelta: 0.03 });
    await w.credit('2026-12-31');
    expect(await w.rows(aina, my.id)).toEqual(['6 on 2026-06-30 accrual', '6 on 2026-12-31 accrual']);
  });

  it('Anniversary Year: the days given on 1 January cover the months to December, and are not cut on the anniversary', async () => {
    const after = await w.upFrontType('AFTER', 12, { yearCycleOverride: 'a2a' }), before = await w.upFrontType('BEFORE', 12, { yearCycleOverride: 'a2a' });
    const aina = await w.hire('Fictional Aina', '2023-07-15');
    await w.generate('2026-01-01');
    await w.choose('2026-03-10', before.id, 'earned_monthly');
    await w.credit('2026-06-30');
    await w.choose('2026-09-10', after.id, 'earned_monthly');
    for (const day of ['2026-09-10', '2026-12-31']) { await w.credit(day); await recalculate(day, aina); }
    for (const t of [after, before]) expect(await w.rows(aina, t.id), 'July to December were given').toEqual(['12 on 2026-01-01 accrual']);
    await w.credit('2027-01-31');
    await w.credit('2027-06-30');
    for (const t of [after, before]) expect(await w.rows(aina, t.id), 'January to June 2027').toEqual(['12 on 2026-01-01 accrual', '1 on 2027-01-31 accrual', '5 on 2027-06-30 accrual']);
  });

  it('Anniversary Year, changed between 1 January and the anniversary: no month is given twice in two years, and unused days are cut on the next anniversary only', async () => {
    const plain = await w.upFrontType('PLAIN', 12, { yearCycleOverride: 'a2a' }), carry = await w.upFrontType('CARRY', 12, { yearCycleOverride: 'a2a', carryForwardEnabled: true, carryForwardMax: '3' });
    const aina = await w.hire('Fictional Aina', '2023-07-15'), badrul = await w.hire('Fictional Badrul', '2023-07-15');
    const each = async (check: (rows: string[], taken: boolean, typeId: string) => void) => {
      for (const t of [plain, carry]) for (const who of [aina, badrul]) check(await w.rows(who, t.id), who === badrul, t.id);
    };
    // Every way the days can be given or corrected, twice.
    const all = async (day: string) => { for (let i = 0; i < 2; i += 1) { await w.credit(day); await w.generate(day); for (const who of [aina, badrul]) await recalculate(day, who); } };
    await w.generate('2026-01-01');
    for (const t of [plain, carry]) await w.choose('2026-03-10', t.id, 'earned_monthly');
    await w.on('2026-05-04', () => owner.db.insert(schema.leaveLedger).values([plain, carry].map((t) => ({ tenantId: b.tenantId, employmentId: badrul, leaveTypeId: t.id, entryType: 'debit' as const, days: '-4', effectiveOn: '2026-05-04' }))));
    const before = (taken: boolean) => ['12 on 2026-01-01 accrual', ...(taken ? ['-4 on 2026-05-04 debit'] : [])];

    // The anniversary is in July (the leave year opens with the month of joining): nothing is cut on it and nothing is added until December.
    for (const day of ['2026-03-31', '2026-06-30', '2026-07-01', '2026-07-31', '2026-12-31']) {
      await all(day);
      await each((rows, taken) => expect(rows, day).toEqual(before(taken)));
    }
    // January to June 2027, the rest of that leave year.
    await all('2027-01-31');
    await all('2027-06-30');
    const spring = ['1 on 2027-01-31 accrual', '5 on 2027-06-30 accrual'];
    await each((rows, taken) => expect(rows).toEqual([...before(taken), ...spring]));
    // The next anniversary cuts what is unused, but for the days the type carries forward, as for other leave.
    await all('2027-07-31');
    await all('2027-12-31');
    await each((rows, taken, typeId) => {
      const unused = 12 + 6 - (taken ? 4 : 0) - (typeId === carry.id ? 3 : 0);
      expect(rows).toEqual([...before(taken), ...spring, `-${unused} on 2027-07-01 adjustment`, '1 on 2027-07-31 accrual', '5 on 2027-12-31 accrual']);
      const given = rows.filter((r) => r.endsWith(' accrual'));
      expect([sumIn(given, 2026), sumIn(given, 2027)], 'one entitlement for each calendar year').toEqual([12, 12]);
    });
  }, 300_000);

  it('changed twice in one leave year, with a run after each: never more than one entitlement', async () => {
    const CYCLES = [['Calendar Year', null], ['Anniversary Year', 'a2a'], ['Anniversary to Calendar', 'a2c']] as const;
    // [what the type starts with, then, and back]
    const ORDERS = [[FULL, 'earned_monthly', FULL], ['earned_monthly', FULL, 'earned_monthly'], [FULL, 'earned_daily', FULL], ['earned_daily', FULL, 'earned_daily']] as const;
    const types: { name: string; id: string; order: (typeof ORDERS)[number] }[] = [];
    for (const [c, [cycle, yearCycleOverride]] of CYCLES.entries()) for (const [o, order] of ORDERS.entries()) {
      const { id } = await w.upFrontType(`TWICE_${c}_${o}`, 12, { yearCycleOverride });
      if (order[0] !== FULL) await w.choose('2025-12-20', id, order[0]);
      types.push({ name: `${cycle}: ${order.join(' > ')}`, id, order });
    }
    const people = [await w.hire('Fictional Aina', '2023-07-15'), await w.hire('Fictional Joiner', '2026-04-20')];
    const check = async (day: string) => {
      for (const t of types) for (const [i, who] of people.entries()) {
        const rows = await w.rows(who, t.id), says = `${day}, ${t.name}, employee ${i}: ${rows.join(', ')}`;
        expect(daysOf(rows).every((d) => d > 0), says).toBe(true);
        expect(sumIn(rows, 2026), says).toBeLessThanOrEqual(12);
      }
    };
    const run = async (day: string) => {
      for (let i = 0; i < 2; i += 1) { await w.credit(day); await w.generate(day); for (const who of people) await recalculate(day, who); }
      await check(day);
    };
    // What is given up front is given on 1 January. The others start with a run in August, inside the leave year of both cycles.
    await w.generate('2026-01-01', { leaveTypeIds: types.filter((t) => t.order[0] === FULL).map((t) => t.id) });
    await run('2026-08-31');
    for (const t of types) await w.choose('2026-09-10', t.id, t.order[1]);
    await run('2026-09-30');
    for (const t of types) await w.choose('2026-10-10', t.id, t.order[2]);
    await run('2026-10-31');
    await run('2026-12-31');
    // An employee of the whole year has had all of it in every case: nothing was lost on the way either.
    for (const t of types) { const rows = await w.rows(people[0], t.id); expect(sumIn(rows, 2026), `${t.name}: ${rows.join(', ')}`).toBe(12); }
    // The Anniversary Year that earns runs to June 2027, and its twelve days are given already.
    const running = types.filter((t) => t.name.startsWith('Anniversary Year') && t.order[2] !== FULL);
    expect(running.length).toBe(2);
    for (const t of running) {
      await w.credit('2027-06-30', { leaveTypeIds: [t.id] });
      const rows = (await w.rows(people[0], t.id));
      expect([sumIn(rows, 2026), sumIn(rows, 2027)], `${t.name}: ${rows.join(', ')}`).toEqual([12, 0]);
    }
  }, 300_000);
});

describe('the rules Annual Leave uses', () => {
  const BANDS = [{ from: 0, to: 0.49, result: 0 }, { from: 0.5, to: 1, result: 1 }];
  const SETTINGS: [string, Partial<typeof schema.leaveType.$inferInsert>][] = [
    ['monthly', { accrualMethod: 'earned_monthly' }],
    ['monthly, credited on the 15th', { accrualMethod: 'earned_monthly', accrualDay: 15 }],
    ['monthly, rounded to the half day', { accrualMethod: 'earned_monthly', roundingMethod: 'nearest_half' }],
    ['monthly, a rounding table', { accrualMethod: 'earned_monthly', roundingMethod: 'custom', roundingBands: BANDS }],
    ['monthly, at most 5 days', { accrualMethod: 'earned_monthly', maxBalanceDays: '5' }],
    ['monthly, 3 days carried', { accrualMethod: 'earned_monthly', carryForwardEnabled: true, carryForwardMax: '3' }],
    ['monthly, Anniversary Year', { accrualMethod: 'earned_monthly', yearCycleOverride: 'a2a' }],
    ['monthly, Anniversary to Calendar', { accrualMethod: 'earned_monthly', yearCycleOverride: 'a2c' }],
    ['daily', { accrualMethod: 'earned_daily' }],
    ['daily, Anniversary Year', { accrualMethod: 'earned_daily', yearCycleOverride: 'a2a' }],
    ['year end', { accrualMethod: 'earned_yearly_end' }],
    ['year end, Anniversary Year', { accrualMethod: 'earned_yearly_end', yearCycleOverride: 'a2a' }],
    ['quarterly, no longer offered', { accrualMethod: 'earned_quarterly' }],
  ];

  it('every figure is the one Annual Leave with the same settings gets, over a year and a half', async () => {
    const bands = [{ fromYears: 0, toYears: 2, days: 10 }, { fromYears: 2, toYears: 5, days: 14 }, { fromYears: 5, toYears: null, days: 19 }];
    const pairs: [string, string, string][] = [];
    for (const [i, [name, settings]] of SETTINGS.entries()) {
      const same = await w.upFrontType(`OTHER_${i}`, 10, { ...settings, earningChangedAt: new Date('2025-12-01T00:00:00Z') });
      const annual = await w.upFrontType(`ANNUAL_${i}`, 10, { ...settings, role: 'annual' });
      for (const t of [same, annual]) await w.on('2025-12-01', () => updateEntitlementTemplate(w.ctx, { lineageId: t.lineageId, serviceBands: bands, validFrom: '2025-12-01' }));
      pairs.push([name, same.id, annual.id]);
    }
    const people = [await w.hire('Fictional Long Service', '2019-03-10'), await w.hire('Fictional Second Year', '2024-08-20'), await w.hire('Fictional Joiner', '2026-04-20')];
    for (const day of ['2026-01-31', '2026-05-14', '2026-06-15', '2026-08-31', '2026-12-31', '2027-01-31', '2027-04-30', '2027-07-31']) await w.credit(day);
    let compared = 0;
    for (const [name, same, annual] of pairs) for (const [i, person] of people.entries()) {
      const rows = await w.rows(person, annual);
      expect(await w.rows(person, same), `${name}, employee ${i}`).toEqual(rows);
      compared += rows.length;
    }
    expect(compared).toBeGreaterThan(SETTINGS.length * people.length);
  }, 300_000);
});

describe('a method stored before other leave could earn', () => {
  it('stays not in use: no run credits it, and every screen says so, until HR chooses a method', async () => {
    const old = await w.upFrontType('OLD', 12, { accrualMethod: 'earned_monthly' });
    const annual = await w.monthlyAnnual();
    expect(annual).toBeTruthy();
    const aina = await w.hire('Fictional Aina');
    await w.credit('2026-03-31');
    const generated = await w.generate('2026-03-31');
    expect(lineOf(generated, aina, old.id)).toMatchObject({ outcome: 'earned_method', earnedMethodNotAnnualLeave: true });
    await recalculate('2026-03-31', aina);
    expect(await w.rows(aina, old.id)).toEqual([]);
    expect(sumIn(await w.rows(aina), 2026), 'Annual Leave earns beside it').toBe(3);
    expect((await status('2026-03-31', aina, old.id)).entitlementStatus).toBe('earned_method_not_annual_leave');
    expect((await w.credit('2026-04-30', { leaveTypeIds: [old.id], dryRun: true })).emptyReason).toEqual({ kind: 'type_not_swept', leaveTypeNames: ['Fictional OLD Leave'], sweptLeaveTypeNames: ['Annual Leave'] });

    // A page that posts back what it was given does not start it.
    await w.choose('2026-05-04', old.id, 'earned_monthly', { startEarning: false });
    await w.credit('2026-05-31');
    expect(await w.rows(aina, old.id)).toEqual([]);

    // HR chooses Monthly Accrual on the card: the same method, in use from now on.
    await w.choose('2026-06-04', old.id, 'earned_monthly');
    expect(await w.rows(aina, old.id), 'saving runs nothing').toEqual([]);
    await w.credit('2026-06-30');
    expect(await w.rows(aina, old.id)).toEqual(['6 on 2026-06-30 accrual']);
    expect((await status('2026-06-30', aina, old.id)).entitlementStatus).toBe('granted');
  });
});

describe('Generate Entitlement and the reads', () => {
  it('the preview is the run, for a year in progress, a past year and an Until Month', async () => {
    const monthly = await w.upFrontType('MONTHLY'), full = await w.upFrontType('FULL', 5);
    await w.choose('2024-12-20', monthly.id, 'earned_monthly');
    await w.monthlyAnnual();
    const aina = await w.hire('Fictional Aina');
    for (const over of [{ untilMonth: 2 }, {}, { year: 2025 }]) {
      const rehearsed = await w.preview('2026-05-20', over);
      expect(agreed(await w.generate('2026-05-20', over)), JSON.stringify(over)).toEqual(agreed(rehearsed));
    }
    // The messages say "earned leave" when another type than Annual Leave earns in the run, and what they always said otherwise.
    expect((await w.preview('2026-05-20')).accrual?.otherTypes).toBe(true);
    expect((await w.preview('2026-05-20', { leaveTypeIds: [w.annual] })).accrual).not.toHaveProperty('otherTypes');
    expect((await w.preview('2026-05-20', { leaveTypeIds: [full.id] })).accrual).toBeNull();
    const rows = await w.rows(aina, monthly.id);
    expect(rows.filter((r) => r.includes('2026-'))).toEqual(['2 on 2026-02-28 accrual', '3 on 2026-05-20 accrual']);
    expect(sumIn(await w.rows(aina, full.id), 2026)).toBe(5);
  });

  it('a past year is not credited behind a leave year that has started, and the notice counts employees', async () => {
    const one = await w.upFrontType('ONE'), two = await w.upFrontType('TWO');
    for (const t of [one, two]) await w.choose('2024-12-20', t.id, 'earned_monthly');
    const aina = await w.hire('Fictional Aina');
    await w.credit('2026-01-31');
    const r = await w.generate('2026-02-03', { year: 2025 });
    expect(r.accrual).toMatchObject({ posted: 0, heldBackNextYearStarted: 1 });
    expect(sumIn(await w.rows(aina, one.id), 2025)).toBe(0);
  });

  it('the credit run and the preview read the same number of times for 2 and for 12 employees', async () => {
    const study = await w.upFrontType('STUDY', 12, { eligibility: { gender: 'male' } as never }), second = await w.upFrontType('SECOND');
    for (const t of [study, second]) await w.choose('2026-01-05', t.id, 'earned_monthly');
    await w.monthlyAnnual();
    for (let i = 0; i < 2; i += 1) await w.hire(`Fictional Employee ${i}`);
    const reads = async (day: string) => {
      const run = await w.on(day, () => observeStatements(() => accrueEarnedLeave(w.ctx, { asOf: day })));
      const plan = await w.on(day, () => observeStatements(() => previewLeaveGeneration(w.ctx, everyone())));
      const count = (s: readonly { sql: string }[]) => s.filter((x) => !/^\s*insert/i.test(x.sql)).length;
      return { credit: count(run.statements), rows: run.statements.filter((x) => /insert into "leave_ledger"/i.test(x.sql)).length, preview: count(plan.statements) };
    };
    const few = await reads('2026-02-28');
    for (let i = 2; i < 12; i += 1) await w.hire(`Fictional Employee ${i}`);
    const many = await reads('2026-03-31');
    console.info(`earning reads: 2 employees ${JSON.stringify(few)}, 12 employees ${JSON.stringify(many)}`);
    expect([many.credit, many.preview]).toEqual([few.credit, few.preview]);
    // Second Leave and Annual Leave for each; Study Leave is for nobody here.
    expect([few.rows, many.rows]).toEqual([4, 24]);
  });
});
