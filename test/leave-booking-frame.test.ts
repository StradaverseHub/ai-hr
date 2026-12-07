/**
 * The leave booking frame (test/helpers/leave-booking-frame.ts) keeps a suite's booked dates inside the leave
 * year its application is judged in, on EVERY run date — so the flat future-leave-year gate in core/leave.ts
 * never refuses a test's ordinary employee just because the suite ran in late December.
 *
 * Walks every day of 2026, 2027 and the leap year 2028 (plus the last days of 2028 into 2029) for the
 * lead/span pairs the leave suites use, and checks each returned frame against the constraints directly.
 */
import { describe, expect, it } from 'vitest';
import { addDays, leaveBookingFrame, mondayOnOrAfter } from './helpers/leave-booking-frame';

const dayIndex = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay(); // 1 = Monday

function* everyDay(from: string, to: string) {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}

// The (leadDays, lastOffset) pairs the converted suites ask for, plus the extremes.
const SHAPES = [
  { leadDays: 0, lastOffset: 0 },
  { leadDays: 8, lastOffset: 4 },
  { leadDays: 8, lastOffset: 18 },
  { leadDays: 14, lastOffset: 25 },
  { leadDays: 21, lastOffset: 4 },
  { leadDays: 21, lastOffset: 39 },
  { leadDays: 60, lastOffset: 120 },
];

describe('leaveBookingFrame', () => {
  it('walks every day of 2026–2028 (a leap year included): every booked date shares the application day’s leave year', () => {
    const days = [...everyDay('2026-01-01', '2029-01-05')];
    expect(days).toContain('2028-02-29');
    expect(days).toContain('2026-12-31');
    expect(days.length).toBe(365 + 365 + 366 + 5);
    let shifted = 0;
    for (const shape of SHAPES) {
      for (const today of days) {
        const f = leaveBookingFrame({ ...shape, today });
        const ctx = `${today} lead ${shape.leadDays} span ${shape.lastOffset}`;
        expect(f.today, ctx).toBe(today);
        // A Monday, at least leadDays after BOTH the real day and the application day.
        expect(weekday(f.monday), ctx).toBe(1);
        expect(dayIndex(f.monday) - dayIndex(f.applyOn), ctx).toBeGreaterThanOrEqual(shape.leadDays);
        expect(dayIndex(f.monday) - dayIndex(f.applyOn), ctx).toBeLessThan(shape.leadDays + 7);
        expect(dayIndex(f.monday) - dayIndex(today), ctx).toBeGreaterThanOrEqual(shape.leadDays);
        // The application is never judged before the real day.
        expect(f.applyOn >= today, ctx).toBe(true);
        // The whole booked span lies in the application day's calendar year (the gate reads the START year;
        // the frame keeps every date in it, so no request straddles two leave years either).
        const year = f.applyOn.slice(0, 4);
        for (let o = 0; o <= shape.lastOffset; o++) expect(addDays(f.monday, o).slice(0, 4), ctx).toBe(year);
        if (f.applyOn === today) {
          // Unshifted: exactly the suites' original Monday.
          expect(f.monday, ctx).toBe(mondayOnOrAfter(addDays(today, shape.leadDays)));
        } else {
          // Shifted only when the original Monday's span would have crossed 31 December, and then onto
          // 1 January of the next year.
          shifted++;
          const original = mondayOnOrAfter(addDays(today, shape.leadDays));
          expect(addDays(original, shape.lastOffset).slice(0, 4), ctx).not.toBe(today.slice(0, 4));
          expect(f.applyOn, ctx).toBe(`${Number(today.slice(0, 4)) + 1}-01-01`);
        }
      }
    }
    expect(shifted, 'the December window is actually exercised').toBeGreaterThan(0);
  });

  it('the dates the 7 Dec 2026 gate failure hit, and their neighbours, by hand', () => {
    // mobile-v2-leave: lead 8, weeks 0–2 ⇒ the original Monday 2026-12-21 reached 2027-01-08.
    expect(leaveBookingFrame({ leadDays: 8, lastOffset: 18, today: '2026-12-07' })).toEqual({ today: '2026-12-07', applyOn: '2027-01-01', monday: '2027-01-11' });
    // Early December still fits: Monday 2026-12-07 + 18 = 2026-12-25.
    expect(leaveBookingFrame({ leadDays: 8, lastOffset: 18, today: '2026-11-29' })).toEqual({ today: '2026-11-29', applyOn: '2026-11-29', monday: '2026-12-07' });
    // A single week from Monday 21 December still ends on Friday 2026-12-25.
    expect(leaveBookingFrame({ leadDays: 0, lastOffset: 4, today: '2026-12-21' })).toEqual({ today: '2026-12-21', applyOn: '2026-12-21', monday: '2026-12-21' });
    expect(leaveBookingFrame({ leadDays: 8, lastOffset: 4, today: '2026-12-31' })).toEqual({ today: '2026-12-31', applyOn: '2027-01-01', monday: '2027-01-11' });
    // Leap year: 2028-12-31 is a Sunday; 1 January 2029 is a Monday.
    expect(leaveBookingFrame({ leadDays: 0, lastOffset: 4, today: '2028-12-31' })).toEqual({ today: '2028-12-31', applyOn: '2029-01-01', monday: '2029-01-01' });
    expect(leaveBookingFrame({ leadDays: 21, lastOffset: 4, today: '2028-02-29' })).toEqual({ today: '2028-02-29', applyOn: '2028-02-29', monday: '2028-03-27' });
  });

  it('refuses a span that cannot fit in one leave year, and nonsense inputs', () => {
    expect(() => leaveBookingFrame({ leadDays: 300, lastOffset: 100, today: '2026-06-01' })).toThrow(/one leave year/);
    expect(() => leaveBookingFrame({ leadDays: -1, lastOffset: 4, today: '2026-06-01' })).toThrow();
    expect(() => leaveBookingFrame({ leadDays: 8, lastOffset: 1.5, today: '2026-06-01' })).toThrow();
  });
});
