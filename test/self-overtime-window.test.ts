/**
 * Board 9f7e15ef — the date range Self Overtime opens on, and every address rule that hangs on it. Pure: the date is
 * passed in, so nothing here depends on the day the test runs.
 */
import { describe, expect, it } from 'vitest';
import { todayInKualaLumpur } from '../lib/hr-date';
import {
  dayAfterSelfOvertimeRange,
  resolveSelfOvertimeRange,
  selfOvertimeDefaultRange,
  selfOvertimeRangeParams,
  selfOvertimeReturnQuery,
  selfOvertimeShortcutRanges,
} from '../lib/self-overtime-window';

const TODAY = '2026-12-22';

describe('the default range: first day of the month three months back, to the last day of this month', () => {
  it.each([
    ['22 Dec 2026, the approved example', '2026-12-22', '2026-09-01', '2026-12-31'],
    ['1 January reaches into last year', '2027-01-01', '2026-10-01', '2027-01-31'],
    ['31 May does not slip into March', '2027-05-31', '2027-02-01', '2027-05-31'],
    ['29 February', '2028-02-29', '2027-11-01', '2028-02-29'],
    ['28 February of an ordinary year', '2027-02-28', '2026-11-01', '2027-02-28'],
    ['30 April', '2027-04-30', '2027-01-01', '2027-04-30'],
  ])('%s', (_name, today, from, to) => {
    expect(selfOvertimeDefaultRange(today)).toEqual({ from, to });
  });

  it('turns with the Malaysian day: a minute after midnight in Malaysia is already the next month', () => {
    // 16:00 UTC is midnight in Kuala Lumpur, so the UTC date alone would still say December.
    const before = new Date('2026-12-31T15:59:59Z'), after = new Date('2026-12-31T16:01:00Z');
    expect(selfOvertimeDefaultRange(todayInKualaLumpur(before))).toEqual({ from: '2026-09-01', to: '2026-12-31' });
    expect(selfOvertimeDefaultRange(todayInKualaLumpur(after))).toEqual({ from: '2026-10-01', to: '2027-01-31' });
  });

  it('the two shortcuts are whole months', () => {
    expect(selfOvertimeShortcutRanges(TODAY)).toEqual({
      thisMonth: { from: '2026-12-01', to: '2026-12-31' },
      lastMonth: { from: '2026-11-01', to: '2026-11-30' },
    });
    expect(selfOvertimeShortcutRanges('2027-01-01').lastMonth).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});

describe('what an address opens', () => {
  const fallback = { from: '2026-09-01', to: '2026-12-31' };
  it('no dates, or dates that do not exist, open the default', () => {
    for (const params of [{}, { from: '', to: '' }, { from: '2026-02-30' }, { to: 'tomorrow' }, { preset: 'recent' }]) {
      expect(resolveSelfOvertimeRange(params, TODAY)).toEqual({ range: fallback, isDefault: true });
    }
  });
  it('old links with dates keep their meaning', () => {
    expect(resolveSelfOvertimeRange({ from: '2026-10-01', to: '2026-10-31' }, TODAY)).toEqual({ range: { from: '2026-10-01', to: '2026-10-31' }, isDefault: false });
    expect(resolveSelfOvertimeRange({ preset: 'custom', from: '2026-10-05', to: '2026-10-05' }, TODAY).range).toEqual({ from: '2026-10-05', to: '2026-10-05' });
  });
  it('an emptied From or To stays open', () => {
    expect(resolveSelfOvertimeRange({ preset: 'custom', from: '2026-10-01', to: '' }, TODAY).range).toEqual({ from: '2026-10-01', to: undefined });
    expect(resolveSelfOvertimeRange({ preset: 'custom', from: '', to: '2026-10-31' }, TODAY).range).toEqual({ from: undefined, to: '2026-10-31' });
    expect(resolveSelfOvertimeRange({ preset: 'custom' }, TODAY)).toEqual({ range: { from: undefined, to: undefined }, isDefault: false });
  });
  it('the default is never written into an address, so a bookmark moves with the month; anything else survives a round trip', () => {
    const typed = resolveSelfOvertimeRange({ preset: 'custom', ...fallback }, TODAY);
    expect(typed.isDefault).toBe(true);
    expect(selfOvertimeRangeParams(typed.range, typed.isDefault)).toEqual({ preset: undefined, from: undefined, to: undefined });
    for (const range of [{ from: '2026-10-01', to: '2026-10-31' }, { from: '2026-10-01', to: undefined }, { from: undefined, to: undefined }]) {
      expect(resolveSelfOvertimeRange(selfOvertimeRangeParams(range, false), TODAY)).toEqual({ range, isDefault: false });
    }
  });
});

describe('the first day after the range, which is what "dated after" counts from', () => {
  it('is the next day when the range ends today or later', () => {
    expect(dayAfterSelfOvertimeRange({ from: '2026-09-01', to: '2026-12-31' }, TODAY)).toBe('2027-01-01');
    expect(dayAfterSelfOvertimeRange({ to: TODAY }, TODAY)).toBe('2026-12-23');
  });
  it('is nothing for a range that ended before today, an open one, or the last date there is', () => {
    expect(dayAfterSelfOvertimeRange({ from: '2026-11-01', to: '2026-11-30' }, TODAY)).toBeNull();
    expect(dayAfterSelfOvertimeRange({ from: '2026-11-01' }, TODAY)).toBeNull();
    expect(dayAfterSelfOvertimeRange({ to: '9999-12-31' }, TODAY)).toBeNull();
  });
});

describe('where an accepted application returns to', () => {
  const back = (returnQuery: string, date: string) => Object.fromEntries(new URLSearchParams(selfOvertimeReturnQuery(returnQuery, date, TODAY)));
  it('the plain page when the default already holds the date', () => {
    expect(selfOvertimeReturnQuery('', '2026-12-23', TODAY)).toBe('');
  });
  it('a range widened by whole months when it does not', () => {
    expect(back('', '2027-01-06')).toEqual({ from: '2026-09-01', to: '2027-01-31' });
    expect(back('', '2026-08-14')).toEqual({ from: '2026-08-01', to: '2026-12-31' });
    expect(back('view=applications&from=2026-11-01&to=2026-11-30', '2026-12-23')).toEqual({ view: 'applications', from: '2026-11-01', to: '2026-12-31' });
  });
  it('an open end is left open', () => {
    expect(back('preset=custom&from=2026-11-01', '2027-03-02')).toEqual({ preset: 'custom', from: '2026-11-01' });
  });
  it('the Calendar view, on the month of the new date', () => {
    expect(back('view=calendar&month=2026-12', '2027-01-06')).toEqual({ view: 'calendar', month: '2027-01' });
  });
  it('leaves out a status and a search, which could hide the new application', () => {
    expect(back('view=applications&status=rejected&q=stock', '2026-12-23')).toEqual({ view: 'applications' });
  });
  it('takes nothing else from the posted text', () => {
    const forged = selfOvertimeReturnQuery('view=//evil.example&error=x&toast=y&onBehalfOf=z&from=2026-13-01&next=https://evil.example', '2026-12-23', TODAY);
    expect(forged).toBe('');
    expect(back('view=calendar&month=x"><script>', 'not a date')).toEqual({ view: 'calendar', month: '2026-12' });
  });
});
