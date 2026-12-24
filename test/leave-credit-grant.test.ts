/** 3f49a779 · the pure rules of HR's Add Replacement Credit page: the day's clock records as lines, what to look at, and the credit shown. */
import { describe, expect, it } from 'vitest';
import { clockRecordLines, clockTimeMinutes, clockTimeText, dayRowTimes, orderClockRecords, type ClockRecord } from '../lib/clock-records';
import { attendanceConcern, shownDaysFrom } from '../lib/leave-credit-grant';

const clockIn = (at: string, place: string | null = null): ClockRecord => ({ at, direction: 'in', place });
const clockOut = (at: string, place: string | null = null): ClockRecord => ({ at, direction: 'out', place });
/** Each line as "in-out", `+` for a time on the next day and `?` for a time that is not there. */
const lines = (firstClockIn: string | null, records: ClockRecord[]) =>
  clockRecordLines(orderClockRecords(firstClockIn, records)).map((line) =>
    [line.clockIn, line.clockOut].map((time) => (time ? `${time.at.slice(0, 5)}${time.nextDay ? '+' : ''}` : '?')).join('-'));

describe('a day’s clock records, in the order they happened', () => {
  it.each<[string, string | null, ClockRecord[], string[]]>([
    ['one clock-in and one clock-out', '08:00:00', [clockOut('17:00:00'), clockIn('08:00:00')], ['08:00-17:00']],
    ['a lunch break is two lines', '08:00:00', [clockIn('08:00:00'), clockIn('13:00:00'), clockOut('12:00:00'), clockOut('17:00:00')], ['08:00-12:00', '13:00-17:00']],
    ['work past midnight ends on the next day', '21:55:00', [clockOut('06:05:00'), clockIn('21:55:00')], ['21:55-06:05+']],
    ['a break after midnight stays in order', '21:55:00', [clockIn('01:30:00'), clockOut('01:00:00'), clockOut('06:05:00'), clockIn('21:55:00')], ['21:55-01:00+', '01:30+-06:05+']],
    ['two clock-ins in a row keep a line each', '08:00:00', [clockIn('08:00:00'), clockIn('08:05:00'), clockOut('17:00:00')], ['08:00-?', '08:05-17:00']],
    ['two clock-outs in a row keep a line each', '08:00:00', [clockIn('08:00:00'), clockOut('17:00:00'), clockOut('17:05:00')], ['08:00-17:00', '?-17:05']],
    ['out and in again in the same second closes the line first', '08:00:00', [clockIn('12:00:00'), clockIn('08:00:00'), clockOut('12:00:00')], ['08:00-12:00', '12:00-?']],
    ['a clock-in alone', '08:00:00', [clockIn('08:00:00')], ['08:00-?']],
    ['a clock-out alone, on a day with no clock-in, is that day', null, [clockOut('17:00:00')], ['?-17:00']],
    ['no records, no lines', '08:00:00', [], []],
  ])('%s', (_name, firstClockIn, records, expected) => {
    expect(lines(firstClockIn, records)).toEqual(expected);
  });

  it('names each place of a line once, and none that was not recorded', () => {
    const at = (inAt: string | null, outAt: string | null) => clockRecordLines(orderClockRecords('08:00:00', [clockIn('08:00:00', inAt), clockOut('17:00:00', outAt)]))[0].places;
    expect(at('Site A', 'Site A')).toEqual(['Site A']);
    expect(at('Site A', 'Site B')).toEqual(['Site A', 'Site B']);
    expect(at(null, 'Site B')).toEqual(['Site B']);
    expect(at(null, null)).toEqual([]);
  });

  it('puts a time on the next day after every time of the day itself, and says so in words', () => {
    const { clockIn: start, clockOut: end } = dayRowTimes('21:55:00', '06:05:00');
    expect([clockTimeMinutes(start!), clockTimeMinutes(end!)]).toEqual([1315, 1805]);
    const words = (time: string) => `${time} next day`;
    expect([clockTimeText(start, words), clockTimeText(end, words), clockTimeText(null, words)]).toEqual(['21:55', '06:05 next day', null]);
    expect(dayRowTimes(null, '06:05').clockOut).toEqual({ at: '06:05', nextDay: false });
  });
});

describe('what HR should look at on a date', () => {
  it.each<[string, [string | null, string | null], [string, string], ReturnType<typeof attendanceConcern>]>([
    ['no records', [null, null], ['08:00', '17:00'], 'noRecords'],
    ['a clock-in and no clock-out', ['08:54:00', null], ['08:00', '17:00'], 'noClockOut'],
    ['a clock-out and no clock-in', [null, '17:00:00'], ['08:00', '17:00'], 'noClockIn'],
    ['the end entered is the clock-out', ['08:00:00', '17:00:00'], ['08:00', '17:00'], null],
    ['the end entered is a minute later', ['08:00:00', '17:00:00'], ['08:00', '17:01'], 'pastClockOut'],
    ['everything entered is after the clock-out', ['08:00:00', '17:00:00'], ['18:00', '22:00'], 'pastClockOut'],
    ['past midnight, clocked out the same day', ['14:00:00', '23:00:00'], ['18:00', '01:00'], 'pastClockOut'],
    ['past midnight, inside the night worked', ['21:55:00', '06:05:00'], ['22:00', '06:00'], null],
    ['past midnight, later than the night worked', ['21:55:00', '06:05:00'], ['22:00', '07:00'], 'pastClockOut'],
    ['nothing entered yet', ['08:00:00', '17:00:00'], ['', ''], null],
    ['only an end entered', ['08:00:00', '17:00:00'], ['', '23:00'], null],
  ])('%s', (_name, [inAt, outAt], [start, end], expected) => {
    expect(attendanceConcern({ clockIn: inAt, clockOut: outAt }, { start, end })).toBe(expected);
  });
});

describe('the credit the page showed', () => {
  it('reads a plain figure and nothing else: anything else was not shown, so nothing is credited on it', () => {
    expect(['0', '0.5', '1', '1.25', ' 2 ', '10'].map(shownDaysFrom)).toEqual([0, 0.5, 1, 1.25, 2, 10]);
    for (const odd of ['', '-1', '1e3', 'NaN', 'Infinity', '0x1', '1,5', '1.234', '1000', '.5', '1 1', null, undefined, 1, new File([], 'x')]) expect(shownDaysFrom(odd), String(odd)).toBeNull();
  });
});
