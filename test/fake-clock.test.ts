/**
 * The opt-in test clock (test/fake-clock.ts) must move only what reads the clock, keep Dates real, and stay
 * off unless asked. Each case installs onto the REAL Date and restores it afterwards, so this file behaves the
 * same in an ordinary run and inside a clock sweep (where the setup file has already shifted the worker).
 */
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { todayInKualaLumpur } from '../lib/hr-date';
import { FAKE_TODAY_ENV, fakeDayOffset, fakeTodayFromEnv, installFakeTestClockFromEnv, installShiftedDate, reinstateShiftedDate } from './fake-clock';

type Shifted = DateConstructor & { aihrRealDate?: DateConstructor };
const original = globalThis.Date as Shifted;
const RealDate = original.aihrRealDate ?? original;
const originalConstructor = Object.getOwnPropertyDescriptor(RealDate.prototype, 'constructor')!;
// The real Date remembers its shifted view (for reinstateShiftedDate); cases here install their own, so restore it.
const SHIFTED = Symbol.for('aihr.fakeTestClock.shiftedDate');
const originalShifted = Object.getOwnPropertyDescriptor(RealDate, SHIFTED);
const DAY = 86_400_000;

function onRealClock() {
  globalThis.Date = RealDate;
  Object.defineProperty(RealDate.prototype, 'constructor', { ...originalConstructor, value: RealDate });
}
afterEach(() => {
  vi.useRealTimers();
  globalThis.Date = original;
  Object.defineProperty(RealDate.prototype, 'constructor', originalConstructor);
  if (originalShifted) Object.defineProperty(RealDate, SHIFTED, originalShifted);
  else delete (RealDate as unknown as Record<symbol, unknown>)[SHIFTED];
});

describe('fake test clock', () => {
  it('is off unless the variable names a real calendar day', () => {
    expect(fakeTodayFromEnv({})).toBeNull();
    expect(fakeTodayFromEnv({ [FAKE_TODAY_ENV]: '' })).toBeNull();
    expect(fakeTodayFromEnv({ [FAKE_TODAY_ENV]: '2027-01-02' })).toBe('2027-01-02');
    for (const bad of ['2027-02-30', '02/01/2027', 'tomorrow', '2027-1-2']) expect(() => fakeTodayFromEnv({ [FAKE_TODAY_ENV]: bad })).toThrow(FAKE_TODAY_ENV);
    onRealClock();
    expect(installFakeTestClockFromEnv({})).toBeNull();
    expect(globalThis.Date).toBe(RealDate);
  });

  it('counts whole Kuala Lumpur days, including across the 00:00–08:00 MYT window', () => {
    // 2026-12-31T17:30Z is already 1 January 2027 in Kuala Lumpur.
    expect(fakeDayOffset('2027-01-02', RealDate.UTC(2026, 11, 31, 17, 30))).toBe(1);
    expect(fakeDayOffset('2027-01-02', RealDate.UTC(2026, 11, 31, 15, 30))).toBe(2);
    expect(fakeDayOffset('2026-11-30', RealDate.UTC(2026, 11, 1, 4))).toBe(-1);
  });

  it('shifts only clock reads by whole days and keeps instances real Dates', () => {
    onRealClock();
    const before = RealDate.now();
    installShiftedDate(32 * DAY);
    const now = new Date();
    expect(now.getTime() - before).toBeGreaterThanOrEqual(32 * DAY);
    expect(now.getTime() - before).toBeLessThan(32 * DAY + 60_000);
    expect(Date.now() - RealDate.now()).toBeGreaterThanOrEqual(32 * DAY);
    expect(typeof Date()).toBe('string');
    // Explicit instants are untouched.
    expect(new Date('2026-12-01T00:00:00Z').toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(new Date(0).getTime()).toBe(0);
    expect(Date.UTC(2027, 0, 2)).toBe(RealDate.UTC(2027, 0, 2));
    expect(Date.parse('2027-01-02T00:00:00Z')).toBe(RealDate.parse('2027-01-02T00:00:00Z'));
    // Real Dates on both sides of the boundary.
    expect(now).toBeInstanceOf(Date);
    expect(now).toBeInstanceOf(RealDate);
    expect(new RealDate(0)).toBeInstanceOf(Date);
    expect(now.constructor).toBe(Date);
    expect(Object.prototype.toString.call(now)).toBe('[object Date]');
    class Subclass extends Date {}
    expect(new Subclass()).toBeInstanceOf(Subclass);
    expect(new Subclass().getTime()).toBeGreaterThanOrEqual(before + 32 * DAY);
    // Idempotent for the same offset; a conflicting one is refused rather than stacked.
    expect(() => installShiftedDate(32 * DAY)).not.toThrow();
    expect(() => installShiftedDate(3 * DAY)).toThrow('different fake test clock');
  });

  it('keeps Date.now replaceable, so vi.spyOn(Date, "now") and its restore behave as on the real Date', () => {
    onRealClock();
    installShiftedDate(32 * DAY);
    const spy = vi.spyOn(Date, 'now').mockReturnValue(1234);
    expect(Date.now()).toBe(1234);
    expect(new Date().getTime()).toBeGreaterThan(RealDate.now() + 31 * DAY); // as on the real Date: new Date() ignores the spy
    spy.mockRestore();
    expect(Date.now() - RealDate.now()).toBeGreaterThanOrEqual(32 * DAY);
  });

  it('keeps a subclass\'s static assignments on the subclass, so vi.useFakeTimers can install again and again', () => {
    onRealClock();
    installShiftedDate(32 * DAY);
    class Fake extends Date {}
    (Fake as unknown as { isFake: boolean }).isFake = true;
    (Fake as unknown as { now: () => number }).now = () => 1;
    expect((Date as unknown as { isFake?: boolean }).isFake).toBeUndefined();
    expect((RealDate as unknown as { isFake?: boolean }).isFake).toBeUndefined();
    expect(Date.now() - RealDate.now()).toBeGreaterThanOrEqual(32 * DAY);
    for (let i = 0; i < 2; i++) {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-15T04:00:00Z'));
      expect(new Date().toISOString()).toBe('2026-12-15T04:00:00.000Z');
      vi.useRealTimers();
    }
    expect(Date.now() - RealDate.now()).toBeGreaterThanOrEqual(32 * DAY);
  });

  it('re-shifts after vi.setSystemTime + vi.useRealTimers restored the unshifted original, and leaves a mocked Date alone', () => {
    onRealClock();
    installShiftedDate(32 * DAY);
    vi.setSystemTime(new Date('2026-12-15T04:00:00Z'));
    expect(reinstateShiftedDate()).toBe(false); // a deliberately mocked Date is the test's choice
    expect(new Date().toISOString()).toBe('2026-12-15T04:00:00.000Z');
    vi.useRealTimers();
    // What vitest restores is the original, which reads the real day; the setup files' beforeEach undoes exactly that.
    if (globalThis.Date === RealDate) expect(reinstateShiftedDate()).toBe(true);
    expect(Date.now() - RealDate.now()).toBeGreaterThanOrEqual(32 * DAY);
    expect(new Date()).toBeInstanceOf(Date);
    expect(new Date().constructor).toBe(Date);
  });

  it('hands the same day to Node child processes through NODE_OPTIONS', () => {
    onRealClock();
    const env: NodeJS.ProcessEnv = { [FAKE_TODAY_ENV]: '2027-01-02', PATH: process.env.PATH };
    installFakeTestClockFromEnv(env);
    const childToday = execFileSync(process.execPath, ['-e', "process.stdout.write(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur'}).format(new Date()))"], { env, encoding: 'utf8' });
    expect(childToday).toBe('2027-01-02');
    // Without the variables a child keeps the real clock.
    const realChild = execFileSync(process.execPath, ['-e', 'process.stdout.write(String(Date.now()))'], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
    expect(Math.abs(Number(realChild) - RealDate.now())).toBeLessThan(60_000);
  });

  it('moves todayInKualaLumpur to the requested day', () => {
    onRealClock();
    expect(installFakeTestClockFromEnv({ [FAKE_TODAY_ENV]: '2027-01-02' })).toMatchObject({ today: '2027-01-02' });
    expect(todayInKualaLumpur()).toBe('2027-01-02');
    // A second setup file in the same worker keeps the installed clock instead of reading a zero offset.
    expect(installFakeTestClockFromEnv({ [FAKE_TODAY_ENV]: '2027-01-02' })).toMatchObject({ today: '2027-01-02' });
  });
});
