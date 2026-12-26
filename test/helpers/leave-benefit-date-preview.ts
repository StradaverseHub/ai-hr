/** 7ee0135e revision 3 — the approved mock-up's figures as the service answers them, for the card's own tests. Fictional names. */
import type { LeaveBenefitDateHistoryAnswer } from '../../app/admin/personnel/[employmentId]/leave-benefit-date-actions';
import type { LeaveBenefitDateFigure, LeaveBenefitDatePreview } from '../../lib/leave-benefit-date';

const annual = { leaveTypeId: 'annual', leaveType: 'Annual Leave', legalMinimumUsed: false, byToday: null } as const;
const whole: LeaveBenefitDateFigure['parts'] = [{ grade: 'current', from: '2026-01-01', to: '2026-12-31', tableDays: 18, days: 18 }];
const split: LeaveBenefitDateFigure['parts'] = [
  { grade: 'kept', from: '2026-01-01', to: '2026-09-30', tableDays: 14, days: 10.5 },
  { grade: 'current', from: '2026-10-01', to: '2026-12-31', tableDays: 18, days: 4.5 },
];

/** Aina, not ticked, compared with 01-Oct-2026: 18.00 against 15.00, 12.00 left against 9.00. */
export const comparison = (over: Partial<LeaveBenefitDatePreview> = {}): LeaveBenefitDatePreview => ({
  asOf: '2026-12-01', gradeName: 'JG2', gradeStartedOn: '2026-07-01', keptGradeName: 'JG1', inUse: null, benefitOn: '2026-10-01', unavailable: null, issue: null,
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

/** The date is not one that can be saved: no second side. */
export const wrongDate = (issue: 'dateMissing' | 'dateBeforeGrade' | 'dateInFuture', benefitOn: string | null): LeaveBenefitDatePreview =>
  comparison({ issue, benefitOn, ticked: null, set: null });

/** View history: two dates, and the two Job Grade periods the card used to list. */
export const history: LeaveBenefitDateHistoryAnswer = {
  status: 'ok',
  periods: [
    { startDate: '2026-07-01', endDate: null, gradeKnown: true, gradeId: 'jg2', gradeName: 'JG2', tables: [{ leaveTypeId: 'annual', leaveTypeName: 'Annual Leave', tableName: 'Fictional JG2 Standard', viaDefault: false }] },
    { startDate: '2025-01-01', endDate: '2026-06-30', gradeKnown: true, gradeId: 'jg1', gradeName: 'JG1', tables: null },
  ],
  dates: [
    { id: 'two', benefitOn: '2026-10-01', gradeName: 'JG2', keptGradeName: 'JG1', setAt: '2026-12-01T02:00:00.000Z', setBy: 'Fictional Admin', reason: 'Fictional letter', carriedOn: false, endedAt: null, endedBy: null, endedKind: null, endedReason: null },
    { id: 'one', benefitOn: '2026-09-01', gradeName: 'JG2', keptGradeName: 'JG1', setAt: '2026-11-01T02:00:00.000Z', setBy: null, reason: 'Fictional first letter', carriedOn: false, endedAt: '2026-12-01T02:00:00.000Z', endedBy: 'Fictional Admin', endedKind: 'replaced', endedReason: null },
  ],
};
