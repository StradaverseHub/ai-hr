/**
 * 7ee0135e revision 3, stage 1 — WHAT ENDS THE LEAVE BENEFIT DATE, AND WHAT KEEPS IT. Real database, real writers.
 *
 * "A new Job Grade ends the setting, however it is made. The new grade starts unticked. Importing never ticks the box."
 * Every way the product changes `employment.grade_id` is used here: a movement, its rollback, the movement import, the call
 * Rewards makes, a correction of the employee's information and its withdrawal, and the correction of a start date in
 * Employment History, which steps back over the promotion and records it again. So are the two that change what came BEFORE
 * today's Job Grade: a correction of the original hire, by hand and by import, and a movement recorded late, before the
 * promotion. A date only counts while the employee is in its Job Grade, so a writer nobody thought of cannot leave it deciding
 * somebody's leave; that is checked too.
 */
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => (at ? real.todayInKualaLumpur(at) : '2026-12-01') };
});

import * as schema from '../db/schema';
import { withTenant } from '../db/client';
import { createMovementEvent, editMovementEvent, movementHistory, reverseMovementEvent } from '../core/movement';
// After core/movement: the two import each other, and core/movement reads the name of this one's event as it loads.
import { correctHireDetails } from '../core/hire-correction';
import { commitMovementImport, previewMovementImport } from '../core/movement-import';
import { confirmMovementUpload, previewMovementUpload } from '../core/movement-import-history';
import { correctInformation, previewInformationCorrection, withdrawInformationCorrection } from '../core/information-correction';
import type { InformationChanges } from '../lib/information-correction';
import { reprojectEntitlementForEmployment } from '../core/leave';
import { leaveBenefitDateHistoryFor, leaveBenefitDateInUse, previewLeaveBenefitDate } from '../core/leave-benefit-date';
import { setEmploymentGrade } from '../core/org';
import { toCsv } from '../lib/csv';
import { closeAll, ledgerBalance, migrateTestDb, owner, resetDb } from './harness';
import { checkHistorical, keysOf, line, recorded, resolve, save as saveHistorical } from './helpers/movement-historical-fixture';
import { BENEFIT_ON, FIXTURE_TODAY, JOINED, PROMOTED, aina, dateRows, dates, events, grade, hire, promote, recalculations, seedWorld, table, tick, type World } from './helpers/leave-benefit-date-fixture';

let w: World;
let jg3: string;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
  jg3 = await grade(w, 'JG3');
  await table(w, 'Fictional JG3 Standard', w.b.annualLeaveTypeId, 21, { gradeIds: [jg3] });
});
afterAll(closeAll);

/** The plan's Aina with her box ticked from 01-Oct-2026: 9.00 days left. */
async function ticked(code = 'AINA') {
  const id = await aina(w, code);
  await tick(w, id);
  expect(await dates(id)).toEqual([[BENEFIT_ON, null]]);
  return id;
}
const gradeOf = async (id: string) => (await owner.db.select({ gradeId: schema.employment.gradeId }).from(schema.employment).where(eq(schema.employment.id, id)))[0].gradeId;
const recalculate = (id: string) => reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'movement_recorded' });
const left = (id: string) => ledgerBalance(id, w.b.annualLeaveTypeId);
const liveMovement = async (id: string, kind = 'promotion') => (await movementHistory(w.ctx, id)).find((row) => row.kind === kind && row.status === 'applied')!;
const correct = async (id: string, changes: InformationChanges) => {
  const reason = 'Fictional: signed letter';
  const review = await previewInformationCorrection(w.ctx, { employmentId: id, changes, reason });
  return correctInformation(w.ctx, { employmentId: id, changes, reason, fingerprint: review.fingerprint, method: 'manual' });
};
async function importRows(rows: string[][]) {
  const csv = toCsv(rows);
  const preview = await previewMovementImport(w.ctx, { companyId: w.b.companyId, csv });
  expect(preview.valid).toBe(rows.length - 1);
  return commitMovementImport(w.ctx, {
    companyId: w.b.companyId, csv, selection: preview.selection, inputHash: preview.inputHash,
    fingerprints: Object.fromEntries(preview.employees.map((row) => [row.employeeCode, row.fingerprint!])), acknowledgeExcluded: false,
  });
}
const inUse = async (id: string) => (await leaveBenefitDateInUse(w.ctx, id))!.inUse;
/** Ended, and the new grade starts unticked: the leave of that grade's own table for the whole year. */
async function expectEnded(id: string, kind: string, balance: number) {
  expect(await dates(id)).toEqual([[BENEFIT_ON, kind]]);
  expect(await inUse(id)).toBeNull();
  await recalculate(id);
  expect(await left(id)).toBe(balance);
  const ended = (await events(id)).filter((event) => event.eventType === 'employment.leave_benefit_date.ended');
  expect(ended.map((event) => (event.payload as { kind: string }).kind)).toEqual([kind]);
}

describe('a new Job Grade ends it', () => {
  it('a promotion', async () => {
    const id = await ticked();
    await promote(w, id, { on: '2026-11-15', gradeId: jg3 });
    // 21 days a year on JG3, 6 of them taken.
    await expectEnded(id, 'grade_changed', 15);
  });

  it('a movement import; and importing never ticks the box', async () => {
    const id = await ticked('IMPORTED');
    await importRows([['employee_code', 'event_type', 'effective_date', 'grade_id'], ['IMPORTED', 'promotion', '2026-11-15', jg3]]);
    expect(await gradeOf(id)).toBe(jg3);
    await expectEnded(id, 'grade_changed', 15);
    expect(await dateRows(id)).toHaveLength(1);
  });

  it('the grade change Rewards posts, in its own transaction', async () => {
    const id = await ticked();
    await withTenant(w.ctx, (tx) => setEmploymentGrade(w.ctx, { employmentId: id, gradeId: jg3 }, tx));
    await expectEnded(id, 'grade_changed', 15);
  });

  it('a correction of the employee\'s information, and the withdrawal of one', async () => {
    const id = await ticked();
    await correct(id, { gradeId: jg3 });
    expect(await gradeOf(id)).toBe(jg3);
    expect(await dates(id)).toEqual([[BENEFIT_ON, 'grade_corrected']]);
    // Withdrawing the correction puts JG2 back; the ended date stays ended.
    const [event] = await owner.db.select({ id: schema.domainEvent.id }).from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, id), eq(schema.domainEvent.eventType, 'employment.information.corrected'))).orderBy(desc(schema.domainEvent.sequence)).limit(1);
    await withdrawInformationCorrection(w.ctx, { employmentId: id, eventId: event.id, reason: 'Fictional: wrong letter' });
    expect(await gradeOf(id)).toBe(w.jg2);
    expect(await dates(id)).toEqual([[BENEFIT_ON, 'grade_corrected']]);
  });

  it('a correction that leaves the grade alone ends nothing', async () => {
    const id = await ticked();
    await correct(id, { joinDate: '2025-01-02' });
    expect(await dates(id)).toEqual([[BENEFIT_ON, null]]);
  });

  it('rolling the promotion back', async () => {
    const id = await ticked();
    await reverseMovementEvent(w.ctx, { employmentId: id, movementId: (await liveMovement(id)).id, reason: 'Fictional: wrong person' });
    expect(await gradeOf(id)).toBe(w.jg1);
    // Back on JG1: 14 days, 6 taken.
    await expectEnded(id, 'grade_corrected', 8);
  });

  it('away and back to the same grade: the old date is not revived', async () => {
    const id = await ticked();
    await promote(w, id, { on: '2026-11-15', gradeId: jg3 });
    await promote(w, id, { on: '2026-11-20', gradeId: w.jg2, kind: 'demotion' });
    expect(await gradeOf(id)).toBe(w.jg2);
    await expectEnded(id, 'grade_changed', 12);
    // The grade before today's is JG3 now, and it is that table a new date would keep.
    expect((await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: FIXTURE_TODAY })).keptGradeName).toBe('JG3');
  });

  it('a movement that changes something else ends nothing', async () => {
    const id = await ticked();
    await createMovementEvent(w.ctx, { employmentId: id, kind: 'transfer', effectiveDate: '2026-11-15', departmentId: w.b.deptB });
    expect(await dates(id)).toEqual([[BENEFIT_ON, null]]);
    await recalculate(id);
    expect(await left(id)).toBe(9);
  });

  it('a grade written by something nobody thought of: the date stops counting at once', async () => {
    const id = await ticked();
    await owner.db.update(schema.employment).set({ gradeId: jg3 }).where(eq(schema.employment.id, id));
    expect(await dates(id)).toEqual([[BENEFIT_ON, null]]);
    expect(await inUse(id)).toBeNull();
    await recalculate(id);
    expect(await left(id)).toBe(15);
  });

  describe('a date left behind by a session that may not end it', () => {
    /** Aina went on to JG3 and her JG2 date is still on the record. Nothing leaves this behind today: whoever may change a grade
     *  may end the date too (core/leave-benefit-date-row.ts, and leave-benefit-date-contract-posting-7ee0135e.test.ts for the one
     *  writer who need not be an administrator). */
    async function leftBehind(on = '2026-11-15') {
      const id = await ticked();
      await promote(w, id, { on, gradeId: jg3 });
      await owner.db.update(schema.employmentLeaveBenefitDate).set({ endedAt: null, endedBy: null, endedKind: null }).where(eq(schema.employmentLeaveBenefitDate.employmentId, id));
      expect(await dates(id)).toEqual([[BENEFIT_ON, null]]);
      expect(await inUse(id)).toBeNull();
      expect(await previewLeaveBenefitDate(w.ctx, { employmentId: id, benefitOn: FIXTURE_TODAY })).toMatchObject({ inUse: null, gradeName: 'JG3', keptGradeName: 'JG2' });
      await recalculate(id);
      expect(await left(id)).toBe(15);
      return id;
    }

    // Before the benefit date, on it, and after it: a return to JG2 on or before 01-Oct-2026 is one the date would fit again.
    it.each(['2026-09-01', BENEFIT_ON, '2026-11-20'])('it does not count, and a return to its Job Grade from %s does not bring it back', async (on) => {
      const id = await leftBehind(on === '2026-11-20' ? undefined : '2026-08-01');
      await promote(w, id, { on, gradeId: w.jg2, kind: 'demotion' });
      expect(await gradeOf(id)).toBe(w.jg2);
      expect(await dates(id)).toEqual([[BENEFIT_ON, 'grade_changed']]);
      expect(await inUse(id)).toBeNull();
      await recalculate(id);
      expect(await left(id)).toBe(12);
    });

    it('a change that leaves the Job Grade alone ends it as well', async () => {
      const id = await leftBehind();
      await createMovementEvent(w.ctx, { employmentId: id, kind: 'transfer', effectiveDate: '2026-11-20', departmentId: w.b.deptB });
      expect(await dates(id)).toEqual([[BENEFIT_ON, 'grade_changed']]);
      await recalculate(id);
      expect(await left(id)).toBe(15);
    });
  });
});

describe('the start date of the grade, corrected in Employment History', () => {
  const move = async (id: string, effectiveDate: string, gradeId = w.jg2) =>
    editMovementEvent(w.ctx, { employmentId: id, movementId: (await liveMovement(id)).id, kind: 'promotion', effectiveDate, gradeId, reason: 'Fictional: the letter was corrected' });

  it('to a day on or before the benefit date: carried on, with the corrected start', async () => {
    const id = await ticked();
    expect((await move(id, '2026-08-01')).leaveBenefitDate).toBe('kept');
    expect(await dates(id)).toEqual([[BENEFIT_ON, 'grade_corrected'], [BENEFIT_ON, null]]);
    const [old, live] = await dateRows(id);
    expect([live.gradeId, live.keptGradeId, live.gradeStartedOn, live.benefitOn]).toEqual([w.jg2, w.jg1, '2026-08-01', '2026-10-01']);
    expect(old.gradeStartedOn).toBe(PROMOTED);
    await recalculate(id);
    expect(await left(id)).toBe(9);
    const history = (await leaveBenefitDateHistoryFor(w.ctx, id))!;
    expect(history.map((row) => [row.benefitOn, row.carriedOn, row.endedKind])).toEqual([['2026-10-01', true, null], ['2026-10-01', false, 'grade_corrected']]);
    // The day the two meet is still allowed.
    expect((await move(id, BENEFIT_ON)).leaveBenefitDate).toBe('kept');
    expect((await dateRows(id)).at(-1)).toMatchObject({ gradeStartedOn: '2026-10-01', benefitOn: '2026-10-01', endedAt: null });
  });

  // 52307561: a benefit date may be before the start of the Job Grade, so this correction ends it no longer.
  it('to a day after the benefit date: carried on, and she had JG1 on the day before it', async () => {
    const id = await ticked();
    expect((await move(id, '2026-10-02')).leaveBenefitDate).toBe('kept');
    expect(await gradeOf(id)).toBe(w.jg2);
    expect(await dates(id)).toEqual([[BENEFIT_ON, 'grade_corrected'], [BENEFIT_ON, null]]);
    expect((await dateRows(id)).at(-1)).toMatchObject({ gradeId: w.jg2, keptGradeId: w.jg1, gradeStartedOn: '2026-10-02', benefitOn: BENEFIT_ON });
    await recalculate(id);
    expect(await left(id)).toBe(9);
  });

  it('to another grade: it stays ended', async () => {
    const id = await ticked();
    expect((await move(id, PROMOTED, jg3)).leaveBenefitDate).toBe('ended');
    await expectEnded(id, 'grade_corrected', 15);
  });

  it('an employee without a date: nothing is written about one', async () => {
    const id = await aina(w);
    expect((await move(id, '2026-08-01')).leaveBenefitDate).toBeNull();
    expect(await dateRows(id)).toEqual([]);
    expect((await events(id)).some((event) => event.eventType.startsWith('employment.leave_benefit_date'))).toBe(false);
  });
});

describe('the original hire, corrected while a date is in use', () => {
  const correctHire = async (id: string, p: Pick<Parameters<typeof correctHireDetails>[1], 'changes' | 'hireInformation'>) => {
    const { hiredOn } = await correctHireDetails(w.ctx, { employmentId: id, reason: 'Fictional: the hire letter was corrected', ...p });
    // As the page does after it (app/admin/personnel/[employmentId]/actions.ts correctHireDetailsAction).
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'hire_corrected', changeEffectiveOn: hiredOn });
  };
  /** JG3 from the day she joined, still JG2 from 01-Jul-2026, still ticked from 01-Oct-2026. */
  const expectKeepsJg3 = async (id: string) => {
    expect(await gradeOf(id)).toBe(w.jg2);
    expect(await dates(id)).toEqual([[BENEFIT_ON, 'grade_corrected'], [BENEFIT_ON, null]]);
    const [old, live] = await dateRows(id);
    expect([old.gradeId, old.keptGradeId]).toEqual([w.jg2, w.jg1]);
    expect([live.gradeId, live.keptGradeId, live.gradeStartedOn, live.benefitOn]).toEqual([w.jg2, jg3, PROMOTED, BENEFIT_ON]);
    // JG3, 21 days, for January to September: 15.75. JG2, 18 days, for October to December: 4.50. 20.25, and 6 taken.
    expect(await left(id)).toBe(14.25);
    expect((await recalculations(id)).at(-1)).toMatchObject({ reason: 'hire_corrected', newEntitlement: '20.25' });
  };

  it('to another Job Grade: the date is carried on, and it is the corrected grade\'s table that is kept', async () => {
    const id = await ticked();
    await correctHire(id, { changes: {}, hireInformation: { gradeId: jg3 } });
    await expectKeepsJg3(id);
    // Asked again, the comparison says the same.
    expect(await previewLeaveBenefitDate(w.ctx, { employmentId: id })).toMatchObject({ keptGradeName: 'JG3', inUse: BENEFIT_ON });
  });

  it('something other than the grade: the same row, and nothing is written about it', async () => {
    const id = await ticked();
    const before = await dateRows(id);
    const written = async () => (await events(id)).filter((event) => event.eventType.startsWith('employment.leave_benefit_date')).map((event) => event.id);
    const eventsBefore = await written();
    expect(eventsBefore).toHaveLength(1);
    await correctHire(id, { changes: {}, hireInformation: { joinDate: '2025-01-02' } });
    await correctHire(id, { changes: { departmentId: w.b.deptB } });
    const corrected = (await events(id)).filter((event) => event.eventType === 'employment.hire.corrected' || event.eventType === 'employment.information.corrected');
    expect(corrected.length).toBeGreaterThanOrEqual(2);
    expect(await dateRows(id)).toEqual(before);
    expect(await written()).toEqual(eventsBefore);
    expect(await left(id)).toBe(9);
  });

  describe('by a Movement import', () => {
    const HEADER = ['Company ID', 'Employee ID', 'Employee Name', 'Effective Date', 'Event Type', 'System Fields', 'Before', 'After', 'Action', 'Movement Event ID', 'Reason'];
    /** The file's one row: the Job Grade at hire, on the hire date she already has. */
    const importHireGrade = async (code: string, replaceHistory: boolean) => {
      await owner.db.update(schema.company).set({ companyLabel: 'ACME', country: 'MY' }).where(eq(schema.company.id, w.b.companyId));
      const content = Buffer.from(toCsv([HEADER, ['ACME', code, '', JOINED, 'Hired', 'gradeId', '', 'JG3', '', '', '']]));
      const checked = await previewMovementUpload(w.ctx, { name: 'hired.csv', content, resolve, ...(replaceHistory ? { replaceHistory: true } : {}) });
      expect(checked.preview.employees.flatMap((employee) => employee.rows.flatMap((row) => row.errors))).toEqual([]);
      const result = await confirmMovementUpload(w.ctx, { attemptId: checked.attemptId, previewHash: checked.previewHash, employees: keysOf(checked.preview), acknowledgeExcluded: true, resolve, ...(replaceHistory ? { confirmReplace: 'REPLACE' } : {}) });
      expect(result).toMatchObject({ imported: 1, failed: 0 });
    };
    const hiredOn = async (id: string) => (await owner.db.select({ hiredOn: schema.employment.hiredOn }).from(schema.employment).where(eq(schema.employment.id, id)))[0].hiredOn;

    it('only the grade, not the hire date: carried on, and the import itself recalculates the leave', async () => {
      const id = await ticked('HIREGRADE');
      await importHireGrade('HIREGRADE', false);
      expect(await hiredOn(id)).toBe(JOINED);
      await expectKeepsJg3(id);
    });

    it('with "Overwrite All Existing Movement Records": the promotion goes, the date ends with it, and the leave is recalculated', async () => {
      const id = await ticked('REPLACED');
      await importHireGrade('REPLACED', true);
      expect([await gradeOf(id), await hiredOn(id)]).toEqual([jg3, JOINED]);
      expect(await dates(id)).toEqual([[BENEFIT_ON, 'grade_corrected']]);
      // JG3 since the day she joined: 21 days, 6 taken. Read before anything else recalculates it.
      expect(await left(id)).toBe(15);
      expect((await recalculations(id)).at(-1)).toMatchObject({ reason: 'hire_corrected', newEntitlement: '21.00' });
    });
  });
});

describe('a movement recorded late, before the promotion', () => {
  it('steps back over the promotion and records it again: the date stays in use', async () => {
    const id = await ticked();
    await createMovementEvent(w.ctx, { employmentId: id, kind: 'transfer', effectiveDate: '2026-03-01', departmentId: w.b.deptB, remarks: 'Fictional: recorded late' });
    const live = (await movementHistory(w.ctx, id)).filter((row) => !row.reversed && row.kind !== 'hired').map((row) => [row.kind, row.effectiveDate]).sort();
    expect(live).toEqual([['promotion', PROMOTED], ['transfer', '2026-03-01']]);
    expect(await gradeOf(id)).toBe(w.jg2);
    const counting = (await dateRows(id)).filter((row) => row.endedAt === null);
    expect(counting.map((row) => [row.benefitOn, row.gradeId, row.keptGradeId, row.gradeStartedOn])).toEqual([[BENEFIT_ON, w.jg2, w.jg1, PROMOTED]]);
    expect(await inUse(id)).toBe(BENEFIT_ON);
    await recalculate(id);
    expect(await left(id)).toBe(9);
  });
});

describe('records imported for reference only (Movement import, "Historical records only")', () => {
  it('an earlier grade that was only imported as history is no earlier grade, and the import ends nothing', async () => {
    await owner.db.update(schema.company).set({ companyLabel: 'ACME', country: 'MY' }).where(eq(schema.company.id, w.b.companyId));
    const id = await ticked('HISTORY');
    const only = await hire(w, 'ONLY-HISTORY');
    const checked = await checkHistorical(w.ctx, ['HISTORY', 'ONLY-HISTORY'].map((code) => line(code, '01-Jun-2025', 'Promotion', { 'Job Grade': 'JG3' })));
    expect(await saveHistorical(w.ctx, checked)).toMatchObject({ imported: 2, failed: 0 });
    expect((await recorded(w.ctx, id)).map((row) => [row.kind, row.effectiveDate])).toEqual([['promotion', '2025-06-01']]);
    expect(await dates(id)).toEqual([[BENEFIT_ON, null]]);
    expect(await inUse(id)).toBe(BENEFIT_ON);
    expect((await previewLeaveBenefitDate(w.ctx, { employmentId: id })).keptGradeName).toBe('JG1');
    // No earlier grade, so nothing is kept for any date (52307561: it can be entered all the same).
    expect(await previewLeaveBenefitDate(w.ctx, { employmentId: only, benefitOn: BENEFIT_ON })).toMatchObject({ unavailable: null, noDifference: 'oneGrade', keptGradeName: null });
  });
});
