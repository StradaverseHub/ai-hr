/**
 * Board f9b437f4 — the three payroll checks the foreign-worker SOCSO rule adds (pure; no database).
 *
 *  (a) `socso-entry-date-estimated`: a non-citizen on Auto whose PERKESO entry date was estimated from the Group Join Date;
 *  (b) `socso-entry-age-unknown`: a non-citizen on Auto whose entry age could not be worked out (no date of birth);
 *  (c) `citizenship-nationality-mismatch`: Nationality is filled in and not the country's own while the EPF
 *      citizenship status says citizen;
 *  (d) revision 3, `nationality-not-recorded`: the Nationality is blank (so SOCSO and EIS on Auto were calculated as for a
 *      Malaysian) while the EPF citizenship status says Non-citizen or Permanent resident.
 * Each is a REVIEW (never a block), data-aware (it reads only what the payslip's own statutory trace and the record
 * say) and acknowledgeable as expected through the existing mechanism. The engine's database half is in
 * test/socso-non-citizen-entry-age-f9b437f4-db.test.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  DETECTORS, socsoCategoryFactsOf, type DetectorContext, type PayslipFigures,
} from '../core/payroll-anomaly-detectors';
import { ACKNOWLEDGEABLE_CHECKS, BLOCK_CHECKS } from '../core/loops/acknowledgements';
import { bucketOf, checkCopy, findingDetail, entryOf, fixTabOf, mayBulkExpect } from '../lib/payroll-exceptions';

const IDS = ['socso-entry-date-estimated', 'socso-entry-age-unknown', 'citizenship-nationality-mismatch', 'nationality-not-recorded'] as const;

const figures = (over: Partial<PayslipFigures> = {}): PayslipFigures => ({
  grossPay: 2000, netPay: 1900, basicSalary: 2000, allowance: 0, overtimePay: 0, bonus: 0, totalDeductions: 100, daysWorked: 31,
  statutory: { epfEmployee: 40, socsoEmployee: 9.75, socsoEmployer: 34.15, eisEmployee: 0, pcb: 0 }, ...over,
});
const ctxOf = (statutoryFacts?: DetectorContext['statutoryFacts']): DetectorContext => ({
  employmentId: 'emp-1', current: figures(), prior: null,
  profile: { hasBankProfile: true, hasTaxProfile: true, paymentMethod: 'bank_transfer', hiredOn: '2024-01-01', terminatedOn: null, concurrentPaidEmploymentIds: [] },
  activity: { attendanceDays: 22, approvedLeaveDays: 0 }, period: { start: '2026-12-01', end: '2026-12-31', calendarDays: 31 },
  caps: {}, eventIds: ['ev-1'], ...(statutoryFacts ? { statutoryFacts } : {}),
});
const run = (id: string, ctx: DetectorContext) => DETECTORS.find((d) => d.id === id)!.evaluate(ctx, {});
const basis = (over: Partial<{ entrySource: string; entryDate: string | null; entryAge: number | null }> = {}) =>
  ({ entrySource: 'estimated_from_hire', entryDate: '2024-01-01', entryAge: 30, ...over });

describe('the checks are registered, review-only and acknowledgeable', () => {
  it('all four are detectors that run from the first cycle, never block, and may be marked expected', () => {
    for (const id of IDS) {
      const d = DETECTORS.find((x) => x.id === id);
      expect(d, id).toBeDefined();
      expect(d!.requires.priorCycles, id).toBe(0);
      expect(ACKNOWLEDGEABLE_CHECKS, id).toContain(`anomaly:${id}`);
      expect(BLOCK_CHECKS.has(`anomaly:${id}`), id).toBe(false);
    }
  });

  it('the Exceptions page catalogues them: two missing details with a record tab, one record conflict', () => {
    expect(entryOf('socso-entry-date-estimated')?.key).toBe('socsoEntryDateEstimated');
    expect(bucketOf('socso-entry-date-estimated', 'review')).toBe('missing');
    expect(fixTabOf('socso-entry-date-estimated', null)).toBe('bankStatutory');
    expect(bucketOf('socso-entry-age-unknown', 'review')).toBe('missing');
    expect(fixTabOf('socso-entry-age-unknown', null)).toBe('profile');
    expect(bucketOf('citizenship-nationality-mismatch', 'review')).toBe('check');
    expect(fixTabOf('citizenship-nationality-mismatch', null)).toBeNull();
    expect(checkCopy('citizenship-nationality-mismatch', null).title).toBe('check.citizenshipNationalityMismatch.title');
    // Revision 3 — a missing detail, fixed on the Profile tab (where the Nationality lives).
    expect(entryOf('nationality-not-recorded')?.key).toBe('nationalityNotRecorded');
    expect(bucketOf('nationality-not-recorded', 'review')).toBe('missing');
    expect(fixTabOf('nationality-not-recorded', null)).toBe('profile');
    expect(checkCopy('nationality-not-recorded', null).title).toBe('check.nationalityNotRecorded.title');
    // Never bulk-marked as expected from the group: each person's record is looked at.
    for (const id of IDS) expect(mayBulkExpect({ checkId: id, severity: 'review', variant: null }), id).toBe(false);
  });
});

describe('(a) the PERKESO entry date was estimated from the Group Join Date', () => {
  it('fires as a review with the age and category the payroll used', () => {
    const out = run('socso-entry-date-estimated', ctxOf({ socsoCategory: 1, socsoCategoryBasis: basis(), nationalityConflict: false }));
    expect(out).toEqual([{ detectorId: 'socso-entry-date-estimated', severity: 'review', facts: { entryAge: 30, socsoCategory: 1, entryDate: '2024-01-01' },
      sourceEventIds: ['ev-1'], suggestedAction: 'anomaly.action.socsoEntryDateEstimated' }]);
    expect(findingDetail('socso-entry-date-estimated', out[0].facts)).toEqual({ key: 'detail.socsoEntryDateEstimated.category1', money: {}, numbers: { age: 30 } });
    const second = run('socso-entry-date-estimated', ctxOf({ socsoCategory: 2, socsoCategoryBasis: basis({ entryAge: 57 }), nationalityConflict: false }));
    expect(findingDetail('socso-entry-date-estimated', second[0].facts).key).toBe('detail.socsoEntryDateEstimated.category2');
  });

  it('is silent for a recorded date, an unknown age (that is check b), no basis (citizen, PR, manual) and an old context', () => {
    expect(run('socso-entry-date-estimated', ctxOf({ socsoCategory: 1, socsoCategoryBasis: basis({ entrySource: 'recorded' }), nationalityConflict: false }))).toEqual([]);
    expect(run('socso-entry-date-estimated', ctxOf({ socsoCategory: 2, socsoCategoryBasis: basis({ entryAge: null }), nationalityConflict: false }))).toEqual([]);
    expect(run('socso-entry-date-estimated', ctxOf({ socsoCategory: 1, socsoCategoryBasis: null, nationalityConflict: false }))).toEqual([]);
    expect(run('socso-entry-date-estimated', ctxOf())).toEqual([]);
  });
});

describe('(b) the entry age is unknown', () => {
  it('fires for a non-citizen on Auto with no entry age, whatever the entry source', () => {
    for (const entrySource of ['estimated_from_hire', 'recorded', 'unknown']) {
      const out = run('socso-entry-age-unknown', ctxOf({ socsoCategory: 2, socsoCategoryBasis: basis({ entrySource, entryAge: null }), nationalityConflict: false }));
      expect(out, entrySource).toEqual([{ detectorId: 'socso-entry-age-unknown', severity: 'review', facts: { socsoCategory: 2, entrySource },
        sourceEventIds: ['ev-1'], suggestedAction: 'anomaly.action.socsoEntryAgeUnknown' }]);
    }
    expect(findingDetail('socso-entry-age-unknown', {})).toEqual({ key: 'detail.socsoEntryAgeUnknown', money: {}, numbers: {} });
  });

  it('is silent when the age is known, or there is no basis', () => {
    expect(run('socso-entry-age-unknown', ctxOf({ socsoCategory: 1, socsoCategoryBasis: basis(), nationalityConflict: false }))).toEqual([]);
    expect(run('socso-entry-age-unknown', ctxOf({ socsoCategory: 1, socsoCategoryBasis: null, nationalityConflict: false }))).toEqual([]);
    expect(run('socso-entry-age-unknown', ctxOf())).toEqual([]);
  });
});

describe('(c) Nationality is not Malaysian while the EPF citizenship status says citizen', () => {
  it('fires on the conflict only', () => {
    const out = run('citizenship-nationality-mismatch', ctxOf({ socsoCategory: 1, socsoCategoryBasis: null, nationalityConflict: true }));
    expect(out).toEqual([{ detectorId: 'citizenship-nationality-mismatch', severity: 'review', facts: { eisEmployee: 0, socsoEmployee: 9.75 },
      sourceEventIds: ['ev-1'], suggestedAction: 'anomaly.action.citizenshipNationalityMismatch' }]);
    expect(run('citizenship-nationality-mismatch', ctxOf({ socsoCategory: 1, socsoCategoryBasis: null, nationalityConflict: false }))).toEqual([]);
    expect(run('citizenship-nationality-mismatch', ctxOf())).toEqual([]);
  });
});

describe('the facts are read from the payslip\'s own statutory trace', () => {
  const slip = (socso: unknown) => ({ socsoEmployee: 9.75, statutoryTrace: { version: 1, socso } });

  it('a non-citizen on Auto: the recorded basis, exactly', () => {
    expect(socsoCategoryFactsOf(slip({ category: 1, categoryBasis: { rule: 'non_citizen_entry_age', entrySource: 'estimated_from_hire', entryDate: '2024-01-01', entryAge: 30 } })))
      .toEqual({ socsoCategory: 1, socsoCategoryBasis: { entrySource: 'estimated_from_hire', entryDate: '2024-01-01', entryAge: 30 } });
    expect(socsoCategoryFactsOf(slip({ category: 2, categoryBasis: { rule: 'non_citizen_entry_age', entrySource: 'unknown', entryDate: null, entryAge: null } })))
      .toEqual({ socsoCategory: 2, socsoCategoryBasis: { entrySource: 'unknown', entryDate: null, entryAge: null } });
  });

  it('no basis for a citizen, a manual category, a payslip from before the trace, or anything malformed', () => {
    expect(socsoCategoryFactsOf(slip({ category: 1 }))).toEqual({ socsoCategory: 1, socsoCategoryBasis: null });
    expect(socsoCategoryFactsOf({ socsoEmployee: 9.75 })).toEqual({ socsoCategory: null, socsoCategoryBasis: null });
    expect(socsoCategoryFactsOf(null)).toEqual({ socsoCategory: null, socsoCategoryBasis: null });
    expect(socsoCategoryFactsOf(slip({ category: 1, categoryBasis: { rule: 'something_else', entrySource: 'recorded' } })).socsoCategoryBasis).toBeNull();
    expect(socsoCategoryFactsOf(slip({ category: 3, categoryBasis: { rule: 'non_citizen_entry_age', entrySource: 'recorded', entryAge: -1 } })))
      .toEqual({ socsoCategory: null, socsoCategoryBasis: { entrySource: 'recorded', entryDate: null, entryAge: null } });
  });
});

describe('(d) revision 3: the Nationality is blank while the EPF citizenship status says Non-citizen or Permanent resident', () => {
  const facts = (nationalityNotRecorded: { epfCitizenship: 'pr' | 'non_citizen' } | null | undefined) =>
    ({ socsoCategory: 1 as const, socsoCategoryBasis: null, nationalityConflict: false, nationalityNotRecorded });

  it('fires once with what EPF says, as a review the person\'s record answers', () => {
    for (const epfCitizenship of ['pr', 'non_citizen'] as const) {
      const out = run('nationality-not-recorded', ctxOf(facts({ epfCitizenship })));
      expect(out, epfCitizenship).toEqual([{ detectorId: 'nationality-not-recorded', severity: 'review', facts: { epfCitizenship, eisEmployee: 0 },
        sourceEventIds: ['ev-1'], suggestedAction: 'anomaly.action.nationalityNotRecorded' }]);
    }
    expect(findingDetail('nationality-not-recorded', { epfCitizenship: 'pr' })).toEqual({ key: 'detail.nationalityNotRecorded.pr', money: {}, numbers: {} });
    expect(findingDetail('nationality-not-recorded', { epfCitizenship: 'non_citizen' })).toEqual({ key: 'detail.nationalityNotRecorded.nonCitizen', money: {}, numbers: {} });
  });

  it('is silent when the fact is absent: a filled-in Nationality, an EPF citizen, manual categories, or an older context', () => {
    expect(run('nationality-not-recorded', ctxOf(facts(null)))).toEqual([]);
    expect(run('nationality-not-recorded', ctxOf(facts(undefined)))).toEqual([]);
    expect(run('nationality-not-recorded', ctxOf())).toEqual([]);
  });
});
