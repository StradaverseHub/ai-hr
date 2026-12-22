/**
 * b19e17cd stage 1 — the pure parts of the half day on the first or last date: the label every leave list shows,
 * the choices the apply and edit forms offer, the form reader, and the mobile command contract (an optional field,
 * so a phone that never sends it keeps exactly the v1 command).
 */
import { describe, expect, it } from 'vitest';
import { durationLabel, halfDayEdgeFromForm } from '../lib/leave-duration';
import { effectiveHalfDayEdge, halfDayEdgeOptions } from '../components/leave/half-day-edge-field';
import { LeaveCommand } from '../lib/mobile-api/contract';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';

const t = (key: string, values?: Record<string, string | number>) => `${key}${values ? JSON.stringify(values) : ''}`;

describe('durationLabel', () => {
  it('names the half day on a full-day request and leaves every other label as it was', () => {
    expect(durationLabel(t, 'full_day', null, 'first')).toBe('halfDayEdge.first');
    expect(durationLabel(t, 'full_day', null, 'last')).toBe('halfDayEdge.last');
    expect(durationLabel(t, 'full_day', null, null)).toBeNull();
    expect(durationLabel(t, 'full_day', null)).toBeNull();
    expect(durationLabel(t, 'half_day_am', null, null)).toBe('duration.half_day_am');
    expect(durationLabel(t, 'half_day_pm', null)).toBe('duration.half_day_pm');
    expect(durationLabel(t, 'hourly', '2.50')).toBe('hoursUnit{"hours":"2.5"}');
  });
});

describe('the form choice', () => {
  it('offers first with Second Half ticked and last with First Half ticked; never Maternity or Emergency', () => {
    expect(halfDayEdgeOptions({ durations: ['full_day', 'half_day_am', 'half_day_pm'], code: 'ANNUAL' })).toEqual(['first', 'last']);
    expect(halfDayEdgeOptions({ durations: ['full_day', 'half_day_pm'], code: 'ANNUAL' })).toEqual(['first']);
    expect(halfDayEdgeOptions({ durations: ['full_day', 'half_day_am'], code: 'ANNUAL' })).toEqual(['last']);
    expect(halfDayEdgeOptions({ durations: null, code: 'ANNUAL' })).toEqual([]);
    expect(halfDayEdgeOptions({ durations: ['half_day_am', 'half_day_pm'], code: 'MATERNITY' })).toEqual([]);
    expect(halfDayEdgeOptions({ durations: ['half_day_am', 'half_day_pm'], code: 'EMERGENCY' })).toEqual([]);
    // Emergency Leave drawing an ordinary balance takes the ordinary path, so it may offer one.
    expect(halfDayEdgeOptions({ durations: ['half_day_am'], code: 'EMERGENCY', borrowsBalance: true })).toEqual(['last']);
  });

  it('posts a half day only on a full-day span over more than one date', () => {
    const type = { durations: ['half_day_am', 'half_day_pm'], code: 'ANNUAL' };
    expect(effectiveHalfDayEdge(type, 'full_day', '2027-01-13', '2027-01-20', 'first')).toBe('first');
    expect(effectiveHalfDayEdge(type, 'full_day', '2027-01-13', '2027-01-13', 'first')).toBe('');
    expect(effectiveHalfDayEdge(type, 'half_day_am', '2027-01-13', '2027-01-20', 'last')).toBe('');
    expect(effectiveHalfDayEdge({ durations: ['half_day_am'], code: 'ANNUAL' }, 'full_day', '2027-01-13', '2027-01-20', 'first')).toBe('');
  });

  it('reads the posted field: absent, empty and a value', () => {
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
  it('accepts first and last, refuses anything else', () => {
    expect(LeaveCommand.parse({ ...v1, halfDayEdge: 'first' }).halfDayEdge).toBe('first');
    expect(LeaveCommand.parse({ ...v1, halfDayEdge: 'last' }).halfDayEdge).toBe('last');
    expect(LeaveCommand.safeParse({ ...v1, halfDayEdge: 'middle' }).success).toBe(false);
    expect(LeaveCommand.safeParse({ ...v1, halfDayEdge: null }).success).toBe(false);
  });
});

describe('messages', () => {
  it('every locale carries the choice, the preview warning and the refusal, with the date placeholder', () => {
    for (const catalogue of [en, ms, zh, ta, th, vi]) {
      const leave = catalogue.leave as unknown as { halfDayEdge: Record<string, string>; errors: Record<string, string> };
      for (const key of ['label', 'none', 'first', 'last']) expect(leave.halfDayEdge[key]?.length).toBeGreaterThan(0);
      for (const key of ['firstNotWorkingDay', 'lastNotWorkingDay']) expect(leave.halfDayEdge[key]).toContain('{date}');
      for (const key of ['halfDayEdgeFirstNotWorkingDay', 'halfDayEdgeLastNotWorkingDay']) expect(leave.errors[key]).toContain('{date}');
    }
  });
});
