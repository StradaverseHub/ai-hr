/**
 * 52307561 — A DATE THAT KEEPS NO JOB GRADE NEVER REACHES AN ENGINE, against a real database.
 *
 * HR may tick the box for an employee with one Job Grade, with none, with an earlier one that was never recorded, or who has not
 * started, and may enter a date before the employee joined. Such a row is live and in use, and it must change nothing. The danger
 * is silent: a reader that takes it looks for the tables of "no Job Grade" until the date, and answers with the DEFAULT table.
 *
 * So every leave type here has a default table with days nobody else gives (10 of Annual Leave, 9 of Medical Leave), and every
 * such employee has a TWIN hired the same way who never had a row. Pinned:
 *   · every reader gives both the same answer, before the date, on it and after it: the resolver, Employee Coverage, Assignment
 *     Rules, the benefit scheme, HR's grid and explanation, My Leave, Home, the carry forward report;
 *   · every engine gives both the same entries: year opening, accrual, recalculation, Leave Generation, the nightly check;
 *   · the card still shows the tick, the date and why nothing differs;
 *   · no file but the known ones reads the table, and each of them asks for a kept grade.
 * And beside them a date years ahead that DOES keep a grade: the earlier table, never under the legal minimum, until the night of
 * the date. Fictional people only.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const clock = vi.hoisted(() => ({ at: new Date('2026-08-15T12:00:00+08:00') }));
vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => real.todayInKualaLumpur(at ?? clock.at) };
});

import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import '../core/movement';
import { employeeBalanceRows } from '../app/leave/employee-balances/rows';
import { carryForwardReport } from '../core/analytics';
import { benefitSchemeView } from '../core/entitlement-scheme-view';
import { resolveEntitlementForEmployment } from '../core/entitlement-template';
import { accrueEarnedLeave, legalMinimumFor, openLeaveYear, reprojectEntitlementForEmployment } from '../core/leave';
import { leaveBenefitDateHistoryFor, previewLeaveBenefitDate } from '../core/leave-benefit-date';
import { sweepReachedLeaveBenefitDates } from '../core/leave-benefit-date-reached';
import { previewLeaveGeneration } from '../core/leave-generation';
import { myCurrentLeaveCards, myLeaveDashboard } from '../core/my-leave';
import { employeeAssignmentOverviewFor, leaveEntitlementBreakdown } from '../core/read';
import { waitsForDate } from '../lib/leave-benefit-date';
import { entitlementCoverageDetail, entitlementCoveragePage } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { aina, dateRows, dates, entries, hire, ledger, promote, table, tick, type World } from './helpers/leave-benefit-date-fixture';
import { SAVED_ON, left, nightContext, reachedEvents, seedTwoTypes, sessionOf } from './helpers/leave-benefit-date-waiting';

/** Every twin joined on the day of the plan's Aina. */
const JOINED_ON = '2022-03-01';
/** Still to come when it is saved: a reader that took the row would answer with the default table until then. */
const COMING = '2027-06-01';

const on = (day: string) => { clock.at = new Date(`${day}T12:00:00+08:00`); };
let w: World;
let annual: string;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  on(SAVED_ON);
  w = await seedTwoTypes();
  annual = w.b.annualLeaveTypeId;
  for (const [name, type, days] of [['Fictional Default Annual', annual, 10], ['Fictional Default Medical', w.sick, 9]] as const) {
    const { lineageId } = await table(w, name, type, days, { departmentIds: [w.dept2] });
    await owner.db.update(schema.leaveType).set({ defaultEntitlementTemplateLineageId: lineageId }).where(eq(schema.leaveType.id, type));
  }
});
afterAll(closeAll);

type Kind = 'oneGrade' | 'noGrade' | 'notRecorded' | 'beforeJoining' | 'notStarted';
const employ: Record<Kind, (code: string) => Promise<string>> = {
  oneGrade: (code) => hire(w, code, { hiredOn: JOINED_ON }),
  noGrade: (code) => hire(w, code, { hiredOn: JOINED_ON, gradeId: null }),
  notRecorded: async (code) => {
    const id = await hire(w, code, { hiredOn: JOINED_ON, gradeId: null });
    await promote(w, id);
    return id;
  },
  beforeJoining: (code) => aina(w, code, 6, JOINED_ON),
  notStarted: (code) => hire(w, code, { hiredOn: '2026-11-01' }),
};
/** What each reader says of the two leave types on one day: the table it names, its days, and the balance. No ids, no names. */
async function read(id: string, day: string, started: boolean) {
  const employee = await withSession(id);
  const own = started ? (await myLeaveDashboard(employee, id, { today: day })).cards : [];
  const home = started ? await myCurrentLeaveCards(employee, id, { today: day }) : [];
  const scheme = (await benefitSchemeView(w.ctx, id, day)).perType;
  const assigned = (await employeeAssignmentOverviewFor(w.ctx, { employmentId: id, asOf: day }))!;
  const grid = await employeeBalanceRows(w.ctx, id, day, 'en');
  const answers = [];
  for (const type of [annual, w.sick]) {
    const of = <T extends { leaveTypeId: string }>(rows: readonly T[]) => rows.find((row) => row.leaveTypeId === type);
    const resolved = await withTenant(w.ctx, (tx) => resolveEntitlementForEmployment(tx, { employmentId: id, leaveTypeId: type, asOf: day }));
    const coverage = await entitlementCoverageDetail(w.ctx, { leaveTypeId: type, employmentId: id, asOf: day });
    const listed = (await entitlementCoveragePage(w.ctx, { leaveTypeId: type, asOf: day, filter: {}, cursor: null })).rows.find((row) => row.employmentId === id);
    const shown = await leaveEntitlementBreakdown(w.ctx, id, type, day, 'en', { derivation: true });
    const card = of(own);
    answers.push({
      resolver: resolved?.templateName ?? null,
      coverage: [coverage?.table?.name ?? null, coverage?.entitledDays ?? null, listed?.table?.name ?? null, listed?.entitledDays ?? null],
      scheme: [of(scheme)?.templateName ?? null, of(scheme)?.daysAtService ?? null],
      assignment: [of(assigned)?.tableName ?? null, of(assigned)?.via ?? null],
      explanation: [shown?.entitlementTemplateName ?? null, shown?.eligibleDays ?? null, shown?.entitlement.displayEntitlementDays ?? null],
      grid: [of(grid)?.entitlementTemplateName ?? null, of(grid)?.balance ?? null],
      myLeave: [card?.breakdown?.entitlementTemplateName ?? null, card?.entitlement ?? null, card?.balance ?? null],
      home: of(home)?.canApplyFor ?? null,
    });
  }
  return answers;
}
const sessions = new Map<string, ReturnType<typeof sessionOf>>();
beforeEach(() => sessions.clear());
const withSession = (id: string) => sessions.get(id) ?? sessions.set(id, sessionOf(w, id, 'employee')).get(id)!;
const both = async (id: string) => [await entries(id, annual), await entries(id, w.sick)];

describe('a twin without a row gets the same from every reader and every engine', () => {
  // [who, the date, why it changes nothing, the table of Annual Leave and how it is reached]
  const cases = [
    ['oneGrade', COMING, 'oneGrade', 'Fictional JG1 Standard', 'rule'],
    ['oneGrade', '2015-01-01', 'oneGrade', 'Fictional JG1 Standard', 'rule'],
    ['noGrade', COMING, 'noGrade', 'Fictional Default Annual', 'default'],
    ['notRecorded', COMING, 'earlierGradeNotRecorded', 'Fictional JG2 Standard', 'rule'],
    ['beforeJoining', '2015-01-01', 'beforeLeaveYear', 'Fictional JG2 Standard', 'rule'],
    ['notStarted', COMING, 'oneGrade', 'Fictional JG1 Standard', 'rule'],
  ] as const;
  it.each(cases)('%s, %s', async (kind, benefitOn, why, tableName, via) => {
    // The carry of a new leave year comes from the tables too: 3 days on JG1's, 5 on JG2's, none on the default.
    for (const [name, days] of [['Fictional JG1 Standard', '3'], ['Fictional JG2 Standard', '5']] as const) {
      await owner.db.update(schema.entitlementTemplate).set({ carryMethod: 'fixed', carryDays: days }).where(eq(schema.entitlementTemplate.name, name));
    }
    await owner.db.update(schema.leaveType).set({ carryByTableFromYear: 2026 }).where(eq(schema.leaveType.id, annual));
    const id = await employ[kind]('WITH-ROW');
    const twin = await employ[kind]('TWIN');

    // The card: every current employee may save it, it says why nothing differs, and it reads the row back.
    const preview = await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn });
    expect(preview).toMatchObject({ unavailable: null, issue: null, noDifference: why, ticked: [], notTicked: [], notSplit: [], set: { changes: [], belowZero: false, notGivenYet: false } });
    expect(waitsForDate(preview)).toBe(false);
    const before = await ledger(id);
    await tick(w, id, benefitOn);
    expect(await ledger(id)).toEqual(before);
    const [row] = await dateRows(id);
    expect([row.keptGradeId, row.benefitOn, row.endedAt]).toEqual([null, benefitOn, null]);
    expect(row.gradeId).toBe(kind === 'noGrade' ? null : kind === 'oneGrade' || kind === 'notStarted' ? w.jg1 : w.jg2);
    expect(row.gradeStartedOn).toBe(kind === 'notStarted' ? '2026-11-01' : kind === 'oneGrade' || kind === 'noGrade' ? JOINED_ON : '2026-07-01');
    expect(await previewLeaveBenefitDate(w.ctx, { employmentId: id })).toMatchObject({ inUse: benefitOn, benefitOn, noDifference: why, set: null, clear: { changes: [] } });
    expect((await leaveBenefitDateHistoryFor(w.ctx, id))!).toMatchObject([{ benefitOn, keptGradeId: null, keptGradeName: null, toCome: false, endedKind: null }]);

    const night = await nightContext(w);
    const same = async (day: string) => {
      const never = await read(twin, day, kind !== 'notStarted' || day >= '2026-11-01');
      expect(await read(id, day, kind !== 'notStarted' || day >= '2026-11-01'), `readers on ${day}`).toEqual(never);
      expect(await both(id), `entries on ${day}`).toEqual(await both(twin));
      return never;
    };
    for (const [day, run] of [
      [SAVED_ON, () => openLeaveYear(w.ctx, { year: 2026, employmentIds: [id, twin] })],
      ['2026-12-31', () => accrueEarnedLeave(w.ctx, { asOf: '2026-12-31', employmentIds: [id, twin] })],
      ['2027-01-02', () => openLeaveYear(w.ctx, { year: 2027, employmentIds: [id, twin] })],
      ['2027-05-31', async () => undefined],
      [COMING, async () => undefined],
      ['2027-06-02', async () => undefined],
    ] as const) {
      on(day);
      await run();
      for (const each of [id, twin]) await reprojectEntitlementForEmployment(w.ctx, { employmentId: each, trigger: 'employment_changed' });
      // Nobody here has a date that arrives.
      expect(await sweepReachedLeaveBenefitDates(night, { today: day }, owner.withTenant)).toEqual({ reached: 0, corrected: 0, failed: 0 });
      const answer = await same(day);
      // Both the same, and right: the table of today's Job Grade, or the default for whoever has none, as a joiner has before the first day.
      const joined = kind !== 'notStarted' || day >= '2026-11-01';
      expect([answer[0].resolver, answer[0].assignment], day).toEqual(joined ? [tableName, [tableName, via]] : ['Fictional Default Annual', ['Fictional Default Annual', 'default']]);
    }
    expect(await reachedEvents(id)).toEqual([]);
    const carried = (await carryForwardReport(w.ctx, undefined, { year: 2027 })).filter((line) => [id, twin].includes(line.employmentId));
    expect(carried).toHaveLength(2);
    expect(carried[0].carried).toBe(carried[1].carried);
    const next = await previewLeaveGeneration(w.ctx, { year: 2028, leaveTypeIds: [annual, w.sick], targetMode: 'individual', employmentIds: [id, twin] });
    const days = (of: string) => next.lines.filter((line) => line.employmentId === of).map((line) => [line.leaveTypeName, line.days]).sort();
    expect(days(id).length).toBeGreaterThan(0);
    expect(days(id)).toEqual(days(twin));
    expect(await dates(id)).toEqual([[benefitOn, null]]);
  }, 60_000);

  it.each(['earned_monthly', 'earned_daily'])('leave earned through the year, %s, as the night runs it', async (accrualMethod) => {
    await owner.db.update(schema.leaveType).set({ accrualMethod }).where(eq(schema.leaveType.id, annual));
    const [id, twin] = [await employ.oneGrade('WITH-ROW'), await employ.oneGrade('TWIN')];
    await tick(w, id, COMING);
    for (const asOf of ['2026-09-30', '2026-12-31', '2027-05-31', COMING]) {
      on(asOf);
      await accrueEarnedLeave({ tenantId: w.b.tenantId, roles: ['hr_admin'], entitlementsExempt: 'sweeps' }, { asOf, employmentIds: [id, twin] });
      expect(await both(id), asOf).toEqual(await both(twin));
    }
    // 14 days for 2026, on JG1's table and not on the default one's 10.
    expect(await left(id, annual, 2026)).toBe(14);
  });
});

describe('who reads the table', () => {
  const SQL = /\b(?:from|join) (?:employment_leave_benefit_date\b|\$\{employmentLeaveBenefitDate\})/g;
  const files = ['core', 'app', 'lib', 'packs', 'components', 'scripts'].flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => /\.(?:ts|tsx|mjs|js|sql)$/.test(name) && !name.includes('node_modules')).map((name) => join(root, name)))
    .filter((file) => /employment_leave_benefit_date|employmentLeaveBenefitDate/.test(readFileSync(file, 'utf8'))).sort();

  // A new name here is a new reader. One that works leave out asks `kept_grade_id is not null`, and is compared with the twin above.
  it('nobody but the row\'s own module, the card\'s service, the nightly check, coverage, My Leave and the plan\'s digest', () => {
    expect(files).toEqual([
      'core/entitlement-coverage.ts', 'core/leave-benefit-date-reached.ts', 'core/leave-benefit-date-row.ts', 'core/leave-benefit-date.ts', 'core/leave-stage.ts', 'core/own-leave-inputs.ts',
    ]);
  });
  it.each(['core/entitlement-coverage.ts', 'core/leave-benefit-date-reached.ts', 'core/own-leave-inputs.ts'])('%s asks for a kept grade in its own SQL', (file) => {
    const source = readFileSync(file, 'utf8');
    const reads = source.match(SQL) ?? [];
    expect(reads.length).toBeGreaterThan(0);
    expect(source.match(/kept_grade_id is not null|employmentLeaveBenefitDate\.keptGradeId\)\} is not null/g)?.length).toBe(reads.length);
  });
});

describe('a date years ahead that does keep a Job Grade', () => {
  it('the earlier table until then, never under the legal minimum, and today\'s from the night of the date', async () => {
    const [study] = await owner.db.insert(schema.leaveType).values({ tenantId: w.b.tenantId, code: 'STUDY', name: 'Study Leave', paid: true }).returning({ id: schema.leaveType.id });
    await table(w, 'Fictional JG1 Study', study.id, 5, { gradeIds: [w.jg1] });
    await table(w, 'Fictional JG2 Study', study.id, 8, { gradeIds: [w.jg2] });
    const [newYear, july] = [await aina(w, 'NEW-YEAR', 0, JOINED_ON), await aina(w, 'JULY', 0, JOINED_ON)];
    await tick(w, newYear, '2030-01-01');
    await tick(w, july, '2030-07-01');
    for (const id of [newYear, july]) expect([await left(id, annual, 2026), await left(id, study.id, 2026)]).toEqual([14, 5]);
    const night = await nightContext(w);
    const sweep = (day: string) => { on(day); return sweepReachedLeaveBenefitDates(night, { today: day }, owner.withTenant); };
    const given = async (id: string, year: number) => Promise.all([annual, study.id].map(async (type) =>
      (await entries(id, type)).filter(([kind, , day]) => kind === 'accrual' && day === `${year}-01-01`).map(([, days]) => days)[0]));
    // JG1 gives 14. The country pack asks for 16 after more than five years: Aina has six on 01-Mar-2028, so from the leave year 2029.
    // At exactly five years (the leave year 2028) the pack's own figure is asked, because that year is the pack's to decide.
    const atFive = Math.max(14, legalMinimumFor('MY')('ANNUAL', 5));
    for (const [year, days] of [[2027, [14, 5]], [2028, [atFive, 5]], [2029, [16, 5]]] as const) {
      expect(await sweep(`${year}-01-01`)).toEqual({ reached: 0, corrected: 0, failed: 0 });
      await openLeaveYear(w.ctx, { year, employmentIds: [newYear, july] });
      expect([await given(newYear, year), await given(july, year)], String(year)).toEqual([days, days]);
    }
    expect(await sweep('2029-12-31')).toEqual({ reached: 0, corrected: 0, failed: 0 });
    // Only NEW-YEAR's date is there. From it: 18 and 8.
    expect((await sweep('2030-01-01')).reached).toBe(1);
    await openLeaveYear(w.ctx, { year: 2030, employmentIds: [newYear, july] });
    // JULY: half a year at 14 and half at 18 is 16.00.
    expect([await given(newYear, 2030), await given(july, 2030)]).toEqual([[18, 8], [16, 5]]);
    expect(await sweep('2030-06-30')).toEqual({ reached: 0, corrected: 0, failed: 0 });
    const before = await ledger(july);
    expect(await sweep('2030-07-01')).toEqual({ reached: 1, corrected: 1, failed: 0 });
    // Annual Leave is given by the month already. Everything else that has two tables steps up on the night.
    const added = (await ledger(july)).filter((row) => !before.some((old) => old.id === row.id));
    expect(added.filter((row) => row.leaveTypeId === study.id).map((row) => [row.entryType, row.days, row.effectiveOn])).toEqual([['adjustment', '3.00', '2030-07-01']]);
    expect(added.some((row) => row.leaveTypeId === annual)).toBe(false);
    expect(await sweep('2030-07-02')).toEqual({ reached: 0, corrected: 0, failed: 0 });
    expect([(await reachedEvents(newYear)).length, (await reachedEvents(july)).length]).toEqual([1, 1]);
  }, 60_000);
});

describe('a release changes nobody\'s days (D2)', () => {
  it('rows of before the migration keep both grades, and an employee without a row has none written', async () => {
    const [ticked, never] = [await aina(w, 'TICKED', 6, JOINED_ON), await aina(w, 'NEVER', 6, JOINED_ON)];
    await tick(w, ticked);
    const rows = await owner.db.select({ employmentId: schema.employmentLeaveBenefitDate.employmentId, complete: sql<boolean>`grade_id is not null and kept_grade_id is not null and benefit_on >= grade_started_on` })
      .from(schema.employmentLeaveBenefitDate).where(inArray(schema.employmentLeaveBenefitDate.employmentId, [ticked, never]));
    expect(rows).toEqual([{ employmentId: ticked, complete: true }]);
    expect([await left(ticked, annual), await left(never, annual)]).toEqual([9, 12]);
  });
});
