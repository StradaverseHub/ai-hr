/**
 * Opt-in test clock sweep: run the suite as if "today" were another Kuala Lumpur calendar day.
 *
 * WHY THIS EXISTS
 * ---------------
 * On 1 December 2026 test/delegation-org-scope.test.ts started failing on every branch: its delegate window
 * was a hard-coded literal ending 2026-12-01, and the test asserted the delegation was active TODAY. Nothing
 * in the product changed; the calendar did. A grep cannot find the other fixtures like it, because most date
 * literals in the suite are fixed-date logic that is correct forever. Only running the suite on a future day
 * shows which ones silently depend on the real date.
 *
 * WHAT IT MOVES
 * -------------
 * Set AIHR_TEST_FAKE_TODAY=YYYY-MM-DD. Two clocks move together, by the same whole number of days:
 *
 *   1. The Node clock, here. `Date` is replaced by a shifted view of the real one, so `new Date()`,
 *      `Date.now()` and therefore `todayInKualaLumpur()` (lib/hr-date.ts, the HR date owner) name the target
 *      day. It keeps ticking and keeps the real time of day: only the date changes, so durations, ordering and
 *      the 00:00–08:00 MYT boundary behave exactly as on the real day.
 *   2. The database clock, outside Node. `current_date`, `now()` and every SQL rule built on them are moved
 *      by running PostgreSQL itself under libfaketime with the same day offset (.github/ci/postgres.sh). A
 *      SQL-level override cannot do this: `current_date` is a keyword, not a function on the search path.
 *
 * test/global-setup.ts refuses to start a database run unless PostgreSQL really reports the target day, so a
 * moved Node clock can never be paired silently with a real database clock.
 *
 * OFF BY DEFAULT. Unset or empty means this module does nothing. The release gate never sets it: the CI input
 * that does (`test_clock`) skips the gate's receipt entirely and run-unit.mjs refuses it outside a manual run.
 */
import { isCalendarDate } from '../lib/calendar-date';
import { todayInKualaLumpur } from '../lib/hr-date';

export const FAKE_TODAY_ENV = 'AIHR_TEST_FAKE_TODAY';
const DAY_MS = 86_400_000;

/** The requested fake day, or null when the mode is off. A malformed value is an error, never "off". */
export function fakeTodayFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env[FAKE_TODAY_ENV];
  if (value === undefined || value === '') return null;
  if (!isCalendarDate(value)) throw new Error(`${FAKE_TODAY_ENV} must be a calendar day YYYY-MM-DD, got ${JSON.stringify(value)}`);
  return value;
}

const utcDay = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));

/** Whole days from the real Kuala Lumpur day at `realNow` to `target` (negative moves the clock back). */
export function fakeDayOffset(target: string, realNow: number): number {
  return Math.round((utcDay(target) - utcDay(todayInKualaLumpur(new Date(realNow)))) / DAY_MS);
}

type ShiftedDateConstructor = DateConstructor & { readonly aihrRealDate: DateConstructor; readonly aihrOffsetMs: number };

/**
 * Replace globalThis.Date with a view of the real Date shifted by `offsetMs`. Only the no-argument forms read
 * the clock (`new Date()`, `Date()`, `Date.now()`); every explicit date (`new Date('2026-12-01')`,
 * `Date.UTC(...)`, `Date.parse(...)`) is untouched. Instances are real Dates: same prototype, `instanceof Date`
 * holds, and `value.constructor === Date` holds because the shared prototype's constructor is pointed at the
 * view. Idempotent for the same offset; a second, different offset is refused.
 */
export function installShiftedDate(offsetMs: number): void {
  const current = globalThis.Date as Partial<ShiftedDateConstructor>;
  if (current.aihrRealDate) {
    if (current.aihrOffsetMs !== offsetMs) throw new Error('A different fake test clock is already installed');
    return;
  }
  const Real = globalThis.Date;
  const now = () => Real.now() + offsetMs;
  const shifted = new Proxy(Real, {
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget === shifted ? target : newTarget);
    },
    apply() {
      return new Real(now()).toString();
    },
    get(target, property) {
      if (property === 'now') return now;
      if (property === 'aihrRealDate') return Real;
      if (property === 'aihrOffsetMs') return offsetMs;
      return Reflect.get(target, property, target);
    },
  }) as ShiftedDateConstructor;
  Object.defineProperty(Real.prototype, 'constructor', { value: shifted, writable: true, configurable: true, enumerable: false });
  globalThis.Date = shifted;
}

/**
 * Install the Node half when AIHR_TEST_FAKE_TODAY is set; return the target day and offset, or null.
 * Called first thing from the setup files of every test project (test/env.ts, test/dom-setup.ts).
 */
export function installFakeTestClockFromEnv(env: NodeJS.ProcessEnv = process.env): { today: string; offsetDays: number } | null {
  const today = fakeTodayFromEnv(env);
  if (today === null) return null;
  // A worker that already holds the shifted clock (globals can outlive one file's module graph) keeps it:
  // recomputing from the shifted Date.now() would read an offset of zero.
  const installed = globalThis.Date as Partial<ShiftedDateConstructor>;
  const offsetDays = installed.aihrRealDate ? Math.round((installed.aihrOffsetMs ?? 0) / DAY_MS) : fakeDayOffset(today, Date.now());
  installShiftedDate(offsetDays * DAY_MS);
  const observed = todayInKualaLumpur();
  if (observed !== today) throw new Error(`Fake test clock installed but todayInKualaLumpur() reports ${observed}, not ${today}`);
  return { today, offsetDays };
}
