/** 7ee0135e revision 3 — the approved mock-up's figures as the service answers them, for the card's own tests. Fictional names. */
import type { LeaveBenefitDateHistoryAnswer } from '../../app/admin/personnel/[employmentId]/leave-benefit-date-actions';
import type { LeaveBenefitDateFigure, LeaveBenefitDateNoDifference, LeaveBenefitDatePreview } from '../../lib/leave-benefit-date';

const annual = { leaveTypeId: 'annual', leaveType: 'Annual Leave', legalMinimumUsed: false, byToday: null } as const;
const whole: LeaveBenefitDateFigure['parts'] = [{ grade: 'current', from: '2026-01-01', to: '2026-12-31', tableDays: 18, days: 18 }];
const split: LeaveBenefitDateFigure['parts'] = [
  { grade: 'kept', from: '2026-01-01', to: '2026-09-30', tableDays: 14, days: 10.5 },
  { grade: 'current', from: '2026-10-01', to: '2026-12-31', tableDays: 18, days: 4.5 },
];

/** Aina, not ticked, compared with 01-Oct-2026: 18.00 against 15.00, 12.00 left against 9.00. */
export const comparison = (over: Partial<LeaveBenefitDatePreview> = {}): LeaveBenefitDatePreview => ({
  asOf: '2026-12-01', joinedOn: '2025-01-01', gradeName: 'JG2', gradeStartedOn: '2026-07-01', keptGradeName: 'JG1', reference: 'latestGrade', defaultOn: '2026-10-01',
  inUse: null, benefitOn: '2026-10-01', unavailable: null, issue: null, noDifference: null,
  leaveYear: { from: '2026-01-01', to: '2026-12-31' },
  notTicked: [{ ...annual, days: 18, difference: 0, parts: whole, balance: 12 }],
  ticked: [{ ...annual, days: 15, difference: -3, parts: split, balance: 9 }],
  same: [{ leaveTypeId: 'sick', leaveType: 'Medical Leave', days: 14 }], notSplit: [], frozen: [],
  set: { changes: [{ leaveTypeId: 'annual', leaveType: 'Annual Leave', year: 2026, ahead: false, days: -3, before: 12, after: 9 }], belowZero: false, notGivenYet: false, fingerprint: 'fp-set' },
  clear: null, ...over,
});

/** The same once it is saved. */
export const inUseNow = (over: Partial<LeaveBenefitDatePreview> = {}): LeaveBenefitDatePreview => comparison({
  inUse: '2026-10-01', set: null,
  clear: { changes: [{ leaveTypeId: 'annual', leaveType: 'Annual Leave', year: 2026, ahead: false, days: 3, before: 9, after: 12 }], belowZero: false, notGivenYet: false, fingerprint: 'fp-clear' }, ...over,
});

/** There is no date, or not a real one: no second side. */
export const noDate = (): LeaveBenefitDatePreview => comparison({ issue: 'dateMissing', benefitOn: null, ticked: null, set: null });

/** 52307561 — a date that changes nothing this leave year: saved all the same, and `noDifference` says why. */
export const noChange = (noDifference: LeaveBenefitDateNoDifference, over: Partial<LeaveBenefitDatePreview> = {}): LeaveBenefitDatePreview => comparison({
  noDifference, notTicked: [], ticked: [],
  same: [
    { leaveTypeId: 'annual', leaveType: 'Annual Leave', days: 14 }, { leaveTypeId: 'hospital', leaveType: 'Hospitalisation Leave', days: 60 },
    { leaveTypeId: 'marriage', leaveType: 'Marriage Leave', days: 3 }, { leaveTypeId: 'sick', leaveType: 'Medical Leave', days: 14 },
    { leaveTypeId: 'care', leaveType: 'Family Care Leave', days: 5 }, { leaveTypeId: 'study', leaveType: 'Examination Leave', days: 5 },
    { leaveTypeId: 'birthday', leaveType: 'Birthday Leave', days: 1 }, { leaveTypeId: 'bereavement', leaveType: 'Compassionate Leave', days: 3 },
  ],
  set: { changes: [], belowZero: false, notGivenYet: false, fingerprint: 'fp-no-change' }, ...over,
});

/** The approved picture's Aina: 01-Jan-2015, seven years before she joined. */
export const beforeJoining = (over: Partial<LeaveBenefitDatePreview> = {}): LeaveBenefitDatePreview => noChange('beforeLeaveYear', {
  joinedOn: '2022-03-01', keptGradeName: null, benefitOn: '2015-01-01', defaultOn: '2026-07-01',
  same: [{ leaveTypeId: 'annual', leaveType: 'Annual Leave', days: 18, wholeYear: { tableDays: 18, balance: 11, tickedBalance: 11 } }], ...over,
});

/** The approved picture's Daniel: one Job Grade since he joined, not ticked. */
export const oneGrade = (over: Partial<LeaveBenefitDatePreview> = {}): LeaveBenefitDatePreview => noChange('oneGrade', {
  joinedOn: '2024-01-15', gradeName: 'JG1', gradeStartedOn: '2024-01-15', keptGradeName: null, reference: 'oneGrade', defaultOn: '2024-01-15', benefitOn: '2024-01-15', ...over,
});

const medical = { leaveTypeId: 'sick', leaveType: 'Medical Leave', legalMinimumUsed: false, byToday: null } as const;
const threeGone: LeaveBenefitDateFigure[] = [{ ...annual, days: 15, difference: -3, parts: split, balance: 9 }];

/** The same Aina in August, before the date arrives: Annual Leave is split at once, and Medical Leave goes back to 14 days until the date. */
export const toCome = (over: Partial<LeaveBenefitDatePreview> = {}): LeaveBenefitDatePreview => comparison({
  asOf: '2026-08-15',
  notTicked: [
    { ...annual, days: 18, difference: 0, parts: whole, balance: 12 },
    { ...medical, days: 18, difference: 0, parts: whole, balance: 18 },
  ],
  ticked: [
    ...threeGone,
    { ...medical, days: 14, difference: -4, parts: [{ grade: 'kept', from: '2026-01-01', to: '2026-12-31', tableDays: 14, days: 14 }], balance: 14, then: { on: '2026-10-01', tableDays: 18, days: 18, thisYear: true } },
  ],
  same: [{ leaveTypeId: 'birthday', leaveType: 'Birthday Leave', days: 1 }],
  set: {
    changes: [
      { leaveTypeId: 'annual', leaveType: 'Annual Leave', year: 2026, ahead: false, days: -3, before: 12, after: 9 },
      { leaveTypeId: 'sick', leaveType: 'Medical Leave', year: 2026, ahead: false, days: -4, before: 18, after: 14 },
    ],
    belowZero: false, notGivenYet: false, fingerprint: 'fp-to-come',
  },
  ...over,
});

/** Saved, and the date has not arrived. */
export const toComeInUse = (over: Partial<LeaveBenefitDatePreview> = {}): LeaveBenefitDatePreview => toCome({
  inUse: '2026-10-01', set: null,
  clear: {
    changes: [
      { leaveTypeId: 'annual', leaveType: 'Annual Leave', year: 2026, ahead: false, days: 3, before: 9, after: 12 },
      { leaveTypeId: 'sick', leaveType: 'Medical Leave', year: 2026, ahead: false, days: 4, before: 14, after: 18 },
    ],
    belowZero: false, notGivenYet: false, fingerprint: 'fp-clear-to-come',
  },
  ...over,
});

/** A date in the leave year after this one: 2026 stays on the JG1 table to its end, and 2027 is split. */
export const nextYearDate = (over: Partial<LeaveBenefitDatePreview> = {}): LeaveBenefitDatePreview => toCome({
  benefitOn: '2027-04-01',
  ticked: [
    { ...annual, days: 14, difference: -4, parts: [{ grade: 'kept', from: '2026-01-01', to: '2026-12-31', tableDays: 14, days: 14 }], balance: 8, nextYear: { from: '2027-01-01', to: '2027-12-31', days: 17 } },
    { ...medical, days: 14, difference: -4, parts: [{ grade: 'kept', from: '2026-01-01', to: '2026-12-31', tableDays: 14, days: 14 }], balance: 14, then: { on: '2027-04-01', tableDays: 18, days: 18, thisYear: false } },
  ],
  set: { ...toCome().set!, changes: toCome().set!.changes.map((change) => ({ ...change, days: -4, after: change.before - 4 })), fingerprint: 'fp-next-year' },
  ...over,
});

/** View history: two dates, and the two Job Grade periods the card used to list. */
export const history: LeaveBenefitDateHistoryAnswer = {
  status: 'ok',
  periods: [
    { startDate: '2026-07-01', endDate: null, gradeKnown: true, gradeId: 'jg2', gradeName: 'JG2', tables: [{ leaveTypeId: 'annual', leaveTypeName: 'Annual Leave', tableName: 'Fictional JG2 Standard', viaDefault: false }] },
    { startDate: '2025-01-01', endDate: '2026-06-30', gradeKnown: true, gradeId: 'jg1', gradeName: 'JG1', tables: null },
  ],
  dates: [
    { id: 'two', benefitOn: '2026-10-01', gradeId: 'jg2', gradeName: 'JG2', keptGradeId: 'jg1', keptGradeName: 'JG1', setAt: '2026-12-01T02:00:00.000Z', setBy: 'Fictional Admin', reason: 'Fictional letter', carriedOn: false, toCome: false, endedAt: null, endedBy: null, endedKind: null, endedReason: null },
    { id: 'one', benefitOn: '2026-09-01', gradeId: 'jg2', gradeName: 'JG2', keptGradeId: 'jg1', keptGradeName: 'JG1', setAt: '2026-11-01T02:00:00.000Z', setBy: null, reason: 'Fictional first letter', carriedOn: false, toCome: false, endedAt: '2026-12-01T02:00:00.000Z', endedBy: 'Fictional Admin', endedKind: 'replaced', endedReason: null },
  ],
};
