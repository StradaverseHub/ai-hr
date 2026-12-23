/**
 * b19e17cd — the pure parts of the half day on the start date, the end date or both: the label every leave list
 * shows, the choices the apply and edit forms offer, the form reader, the refusal an employee reads, and the mobile
 * command contract (an optional field, so a phone that never sends it keeps exactly the v1 command).
 */
import { describe, expect, it, vi } from 'vitest';

// app/me/actions.ts's framework edges, faked as test/r301-cancel-approved-leave-screens.test.ts fakes them, so the
// refusal is read as the sentence the employee sees.
vi.mock('../lib/session', () => ({ getSession: vi.fn(async () => null) }));
vi.mock('next/navigation', () => ({
  redirect: (p: string): never => {
    throw new Error(`NEXT_REDIRECT:${p}`);
  },
  notFound: vi.fn(() => undefined),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('next-intl/server', async () => {
  const translator = (await import('next-intl')).createTranslator as unknown as (options: Record<string, unknown>) => unknown;
  const messages = (await import('../messages/en.json')).default;
  return {
    getLocale: async () => 'en',
    getTranslations: async (namespace: string) =>
      translator({ locale: 'en', messages, namespace, onError: (e: unknown) => { throw e; } }),
  };
});

import { createTranslator } from 'next-intl';
import { localizeLeaveError } from '../app/me/actions';
import { LeaveHalfDayEdgeNotWorkingDayError } from '../core/leave';
import { durationLabel, halfDayDateText, halfDayEdgeFromForm } from '../lib/leave-duration';
import {
  NO_HALF_DAY_ENDS,
  effectiveHalfDayEnds,
  halfDayEdgeOf,
  halfDayEndsOf,
  halfDayEndsOffered,
} from '../components/leave/half-day-edge-field';
import { LeaveCommand } from '../lib/mobile-api/contract';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';

const t = (key: string, values?: Record<string, string | number>) => `${key}${values ? JSON.stringify(values) : ''}`;

describe('durationLabel', () => {
  it('names the half day on a full-day request and leaves every other label as it was', () => {
    expect(durationLabel(t, 'full_day', null, 'first')).toBe('halfDayEdge.first');
    expect(durationLabel(t, 'full_day', null, 'last')).toBe('halfDayEdge.last');
    expect(durationLabel(t, 'full_day', null, 'both')).toBe('halfDayEdge.first · halfDayEdge.last');
    expect(durationLabel(t, 'full_day', null, null)).toBeNull();
    expect(durationLabel(t, 'full_day', null)).toBeNull();
    expect(durationLabel(t, 'half_day_am', null, null)).toBe('duration.half_day_am');
    expect(durationLabel(t, 'half_day_pm', null)).toBe('duration.half_day_pm');
    expect(durationLabel(t, 'hourly', '2.50')).toBe('hoursUnit{"hours":"2.5"}');
  });

  it('reads in the reporter\'s words, for a request filed before the change too', () => {
    const leave = createTranslator({ locale: 'en', messages: en, namespace: 'leave', onError: (e) => { throw e; } }) as unknown as typeof t;
    expect(durationLabel(leave, 'full_day', null, 'first')).toBe('Start: Second Half (PM)');
    expect(durationLabel(leave, 'full_day', null, 'last')).toBe('End: First Half (AM)');
    expect(durationLabel(leave, 'full_day', null, 'both')).toBe('Start: Second Half (PM) · End: First Half (AM)');
  });
});

describe('the refusal of a half day on a date the leave type does not count (D2)', () => {
  it('names the date with its weekday, and each date when both ends are wrong', async () => {
    const start = 'The start date of this leave (Sat 16-Jan-2027) is not a working day, so it cannot be a half day. Start the leave on a working day.';
    const end = 'The end date of this leave (Sun 24-Jan-2027) is not a working day, so it cannot be a half day. End the leave on a working day.';
    expect(await localizeLeaveError(new LeaveHalfDayEdgeNotWorkingDayError([{ date: '2027-01-16', edge: 'first' }]))).toBe(start);
    expect(await localizeLeaveError(new LeaveHalfDayEdgeNotWorkingDayError([{ date: '2027-01-24', edge: 'last' }]))).toBe(end);
    expect(
      await localizeLeaveError(new LeaveHalfDayEdgeNotWorkingDayError([{ date: '2027-01-16', edge: 'first' }, { date: '2027-01-24', edge: 'last' }])),
    ).toBe(`${start} ${end}`);
  });

  it('writes the date the same way for every reader', () => {
    expect(halfDayDateText('2027-01-13', 'en')).toBe('Wed 13-Jan-2027');
    for (const locale of ['ms', 'zh', 'ta', 'th', 'vi']) expect(halfDayDateText('2027-01-13', locale)).toMatch(/^\S.* 13-Jan-2027$/);
  });
});

describe('the form choices', () => {
  type OfferedType = Parameters<typeof halfDayEndsOffered>[0];
  const offered = (type: OfferedType) => halfDayEndsOffered(type, 'full_day', '2027-01-13', '2027-01-20');

  it('offers the start half with Second Half ticked and the end half with First Half ticked; never Maternity or Emergency', () => {
    expect(offered({ durations: ['full_day', 'half_day_am', 'half_day_pm'], code: 'ANNUAL' })).toEqual({ start: true, end: true });
    expect(offered({ durations: ['full_day', 'half_day_pm'], code: 'ANNUAL' })).toEqual({ start: true, end: false });
    expect(offered({ durations: ['full_day', 'half_day_am'], code: 'ANNUAL' })).toEqual({ start: false, end: true });
    expect(offered({ durations: null, code: 'ANNUAL' })).toEqual({ start: false, end: false });
    expect(offered(undefined)).toEqual({ start: false, end: false });
    expect(offered({ durations: ['half_day_am', 'half_day_pm'], code: 'MATERNITY' })).toEqual({ start: false, end: false });
    expect(offered({ durations: ['half_day_am', 'half_day_pm'], code: 'EMERGENCY' })).toEqual({ start: false, end: false });
    // Emergency Leave drawing an ordinary balance takes the ordinary path, so it may offer one.
    expect(offered({ durations: ['half_day_am'], code: 'EMERGENCY', borrowsBalance: true })).toEqual({ start: false, end: true });
  });

  it('offers a half day only on a full-day span over more than one date', () => {
    const type = { durations: ['half_day_am', 'half_day_pm'], code: 'ANNUAL' };
    expect(halfDayEndsOffered(type, 'full_day', '2027-01-13', '2027-01-20')).toEqual({ start: true, end: true });
    expect(halfDayEndsOffered(type, 'full_day', '2027-01-13', '2027-01-13')).toEqual(NO_HALF_DAY_ENDS);
    expect(halfDayEndsOffered(type, 'full_day', '2027-01-13', '2027-01-12')).toEqual(NO_HALF_DAY_ENDS);
    expect(halfDayEndsOffered(type, 'full_day', '2027-01-13', '')).toEqual(NO_HALF_DAY_ENDS);
    expect(halfDayEndsOffered(type, 'half_day_am', '2027-01-13', '2027-01-20')).toEqual(NO_HALF_DAY_ENDS);
  });

  it('posts only a chosen end that is on offer', () => {
    const both = { start: true, end: true };
    expect(effectiveHalfDayEnds(both, both)).toEqual(both);
    expect(effectiveHalfDayEnds({ start: false, end: true }, both)).toEqual({ start: false, end: true });
    expect(effectiveHalfDayEnds(both, NO_HALF_DAY_ENDS)).toEqual({ start: false, end: false });
  });

  it('maps the two choices to the stored value and back', () => {
    expect(halfDayEdgeOf({ start: true, end: false })).toBe('first');
    expect(halfDayEdgeOf({ start: false, end: true })).toBe('last');
    expect(halfDayEdgeOf({ start: true, end: true })).toBe('both');
    expect(halfDayEdgeOf(NO_HALF_DAY_ENDS)).toBeUndefined();
    expect(halfDayEndsOf('first')).toEqual({ start: true, end: false });
    expect(halfDayEndsOf('last')).toEqual({ start: false, end: true });
    expect(halfDayEndsOf('both')).toEqual({ start: true, end: true });
    for (const none of [null, undefined, '']) expect(halfDayEndsOf(none)).toEqual({ start: false, end: false });
  });

  it('reads the two posted fields', () => {
    const form = (startHalf?: string, endHalf?: string) => {
      const f = new FormData();
      if (startHalf !== undefined) f.set('startHalf', startHalf);
      if (endHalf !== undefined) f.set('endHalf', endHalf);
      return f;
    };
    expect(halfDayEdgeFromForm(form())).toBeUndefined();
    expect(halfDayEdgeFromForm(form('', ''))).toBeNull();
    expect(halfDayEdgeFromForm(form('pm', ''))).toBe('first');
    expect(halfDayEdgeFromForm(form('', 'am'))).toBe('last');
    expect(halfDayEdgeFromForm(form('pm', 'am'))).toBe('both');
    expect(halfDayEdgeFromForm(form('pm'))).toBe('first');
    // The sides are fixed (D1): a start morning or an end afternoon is not a value the form can post.
    expect(halfDayEdgeFromForm(form('am', 'pm'))).toBeNull();
    // The two fields win over the old one.
    const mixed = form('pm', 'am');
    mixed.set('halfDayEdge', 'last');
    expect(halfDayEdgeFromForm(mixed)).toBe('both');
  });

  it('still reads the single field of a form opened before the change: absent, empty and a value', () => {
    const form = (v?: string) => {
      const f = new FormData();
      if (v !== undefined) f.set('halfDayEdge', v);
      return f;
    };
    expect(halfDayEdgeFromForm(form())).toBeUndefined();
    expect(halfDayEdgeFromForm(form(''))).toBeNull();
    expect(halfDayEdgeFromForm(form('middle'))).toBeNull();
    expect(halfDayEdgeFromForm(form('first'))).toBe('first');
    expect(halfDayEdgeFromForm(form('last'))).toBe('last');
  });
});

describe('mobile leave command (v1 contract, additive field)', () => {
  const v1 = {
    requestId: '00000000-0000-4000-8000-000000000001',
    leaveTypeId: '00000000-0000-4000-8000-000000000002',
    startDate: '2027-01-13',
    endDate: '2027-01-20',
    durationType: 'full_day',
  };
  it('a v1 command without the field parses exactly as before', () => {
    expect(LeaveCommand.parse(v1)).toEqual(v1);
    expect('halfDayEdge' in LeaveCommand.parse(v1)).toBe(false);
  });
  it('accepts first, last and both, refuses anything else', () => {
    expect(LeaveCommand.parse({ ...v1, halfDayEdge: 'both' }).halfDayEdge).toBe('both');
    expect(LeaveCommand.parse({ ...v1, halfDayEdge: 'first' }).halfDayEdge).toBe('first');
    expect(LeaveCommand.parse({ ...v1, halfDayEdge: 'last' }).halfDayEdge).toBe('last');
    expect(LeaveCommand.safeParse({ ...v1, halfDayEdge: 'middle' }).success).toBe(false);
    expect(LeaveCommand.safeParse({ ...v1, halfDayEdge: null }).success).toBe(false);
  });
});

describe('messages', () => {
  it('every locale carries the two choices, the label, the preview warning and the refusal, with the date placeholder', () => {
    for (const catalogue of [en, ms, zh, ta, th, viMessages]) {
      const leave = catalogue.leave as unknown as { halfDayEdge: Record<string, string>; errors: Record<string, string> };
      for (const key of ['startLabel', 'endLabel', 'fullDay', 'startPm', 'endAm', 'startPmHint', 'endAmHint', 'wholeDayHint', 'needsLaterEnd', 'first', 'last'])
        expect(leave.halfDayEdge[key]?.length, key).toBeGreaterThan(0);
      // The stored-value labels carry the same half names as the choices; the retired option labels are gone.
      expect(leave.halfDayEdge.first).toContain(leave.halfDayEdge.startPm);
      expect(leave.halfDayEdge.last).toContain(leave.halfDayEdge.endAm);
      for (const retired of ['label', 'none']) expect(leave.halfDayEdge[retired]).toBeUndefined();
      for (const key of ['firstNotWorkingDay', 'lastNotWorkingDay']) expect(leave.halfDayEdge[key]).toContain('{date}');
      for (const key of ['halfDayEdgeFirstNotWorkingDay', 'halfDayEdgeLastNotWorkingDay']) expect(leave.errors[key]).toContain('{date}');
    }
  });
});
