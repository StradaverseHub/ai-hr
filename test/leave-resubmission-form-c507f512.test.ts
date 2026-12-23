/** c507f512 Stage 2 — what the Edit & Resubmit form opens with (lib/leave-resubmission.ts), by hand-written values. */
import { describe, expect, it } from 'vitest';
import { resubmissionDuration, resubmissionReason } from '../lib/leave-resubmission';

const span = { startDate: '2026-12-28', endDate: '2026-12-31' };
const ALL = { code: 'ANNUAL', durations: ['full_day', 'half_day_am', 'half_day_pm', 'hourly'] };

describe('the earlier duration', () => {
  it('stays when the leave type still offers it', () => {
    for (const durationType of ['full_day', 'half_day_am', 'half_day_pm', 'hourly'] as const) {
      expect(resubmissionDuration({ ...span, endDate: span.startDate, durationType, halfDayEdge: null }, ALL)).toEqual({ durationType, halfDayEdge: null, durationLost: false, halfDayLost: false });
    }
  });
  it('becomes Full Day, and is reported, when it is not offered any more or never was a duration', () => {
    expect(resubmissionDuration({ ...span, durationType: 'half_day_am', halfDayEdge: null }, { code: 'ANNUAL', durations: ['full_day'] })).toMatchObject({ durationType: 'full_day', durationLost: true });
    expect(resubmissionDuration({ ...span, durationType: 'hourly', halfDayEdge: null }, { code: 'ANNUAL', durations: null })).toMatchObject({ durationType: 'full_day', durationLost: true });
    expect(resubmissionDuration({ ...span, durationType: 'something', halfDayEdge: null }, ALL)).toMatchObject({ durationType: 'full_day', durationLost: false });
  });
  it('a half day on the first or the last date stays only while the type offers that half', () => {
    expect(resubmissionDuration({ ...span, durationType: 'full_day', halfDayEdge: 'both' }, ALL)).toMatchObject({ halfDayEdge: 'both', halfDayLost: false });
    expect(resubmissionDuration({ ...span, durationType: 'full_day', halfDayEdge: 'both' }, { code: 'ANNUAL', durations: ['full_day', 'half_day_pm'] })).toMatchObject({ halfDayEdge: 'first', halfDayLost: true });
    expect(resubmissionDuration({ ...span, durationType: 'full_day', halfDayEdge: 'last' }, { code: 'ANNUAL', durations: null })).toMatchObject({ halfDayEdge: null, halfDayLost: true });
  });
  it('with no leave type to choose, everything stays until the person picks one', () => {
    expect(resubmissionDuration({ ...span, durationType: 'hourly', halfDayEdge: null }, null)).toEqual({ durationType: 'hourly', halfDayEdge: null, durationLost: false, halfDayLost: false });
    expect(resubmissionDuration({ ...span, durationType: 'full_day', halfDayEdge: 'first' }, null)).toMatchObject({ halfDayEdge: 'first', halfDayLost: false });
  });
});

describe('the earlier reason', () => {
  const list = [{ id: '1', name: 'Family matters' }, { id: '2', name: 'Medical' }];
  it('is kept as typed where reasons are typed', () => {
    expect(resubmissionReason({ reason: ' Family trip ', leaveReasonId: null }, [])).toEqual({ reason: 'Family trip', lost: null });
    expect(resubmissionReason({ reason: null, leaveReasonId: null }, [])).toEqual({ reason: null, lost: null });
  });
  it('is the same listed reason, also after it was renamed, or one with the same wording', () => {
    expect(resubmissionReason({ reason: 'Family', leaveReasonId: '1' }, list)).toEqual({ reason: 'Family matters', lost: null });
    expect(resubmissionReason({ reason: 'Medical', leaveReasonId: null }, list)).toEqual({ reason: 'Medical', lost: null });
  });
  it('has to be replaced, and is quoted, when it is not in the list', () => {
    expect(resubmissionReason({ reason: 'Family trip', leaveReasonId: '9' }, list)).toEqual({ reason: null, lost: 'Family trip' });
    expect(resubmissionReason({ reason: null, leaveReasonId: null }, list)).toEqual({ reason: null, lost: null });
  });
});
