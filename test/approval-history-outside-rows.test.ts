/** The words of an Approval History row for a leave approver outside the reporting line (migration 10420): the leave
 * dates in the reader's language and what was decided. Every other row reads as before. No database. */
import { describe, expect, it } from 'vitest';
import { actionKeyOf, formatLeaveDates, leaveDatesOf, shapeApprovalHistoryItems } from '../lib/approval-history';

const plain = (text: string) => text.replace(/\s+/g, ' ');
const dates = (startDate: string, endDate = startDate) => ({ startDate, endDate });
const row = (eventType: string, payload: unknown) => ({ id: 'a', aggregateType: 'leave-request', eventType, occurredAt: new Date('2027-01-04T02:00:00Z'),
  subjectName: 'Nurul Aina', deciderName: 'Daniel Outside', isAuto: false, onBehalfOfName: null, payload });

describe('leave dates in Approval History', () => {
  it('are written once, as a range, in the reader\'s language', () => {
    expect(plain(formatLeaveDates(dates('2027-01-18', '2027-01-20'), 'en'))).toMatch(/^18 ?– ?20 January 2027$/);
    expect(plain(formatLeaveDates(dates('2027-01-18'), 'en'))).toBe('18 January 2027');
    expect(plain(formatLeaveDates(dates('2026-12-30', '2027-01-04'), 'en'))).toMatch(/^30 December 2026 – 4 January 2027$/);
    expect(plain(formatLeaveDates(dates('2027-01-18', '2027-01-20'), 'ms'))).toMatch(/Januari 2027$/);
  });
  it('are read only from a reduced row of two real dates', () => {
    expect(leaveDatesOf({ leaveDates: dates('2027-01-18', '2027-01-20') })).toEqual(dates('2027-01-18', '2027-01-20'));
    for (const payload of [null, undefined, {}, { leaveDates: null }, { leaveDates: { startDate: '2027-01-18' } }, { leaveDates: dates('18 Jan', '20 Jan') }, { startDate: '2027-01-18', endDate: '2027-01-20' }])
      expect(leaveDatesOf(payload)).toBeNull();
  });
  it('a date-by-date decision says its outcome only when the row names the date', () => {
    const leaveDates = dates('2027-01-18');
    expect(actionKeyOf('leave-request.date.decided', { decision: 'approved', leaveDates })).toBe('approved');
    expect(actionKeyOf('leave-request.date.decided', { decision: 'rejected', leaveDates })).toBe('rejected');
    expect(actionKeyOf('leave-request.date.decided', { decision: 'approved', leaveDate: '2027-01-18' })).toBe('perDayDecision');
    expect(actionKeyOf('leave-cancellation.step.approved', { leaveDates })).toBe('stepApproved');
    expect(actionKeyOf('leave-cancellation.approved', {})).toBe('approved');
  });
  it('an ordinary row carries no dates', () => {
    const [reduced, ordinary] = shapeApprovalHistoryItems([row('leave-request.approved', { decision: 'approved', actingMode: 'assigned', leaveDates: dates('2027-01-18') }),
      row('leave-request.approved', { decision: 'approved', deciderEmploymentId: null })]);
    expect(reduced).toMatchObject({ subjectName: 'Nurul Aina', actionKey: 'approved', leaveDates: dates('2027-01-18') });
    expect(ordinary).not.toHaveProperty('leaveDates');
  });
});
