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
 *      the 00:00–08:00 MYT boundary behave exactly as on the real day. Node child processes a test spawns get
 *      the same offset through NODE_OPTIONS (test/fake-clock-preload.mjs).
 *   2. The database clock, outside Node. `current_date`, `now()` and every SQL rule built on them are moved
 *      by preloading a wall-clock shim into the PostgreSQL server with the same day offset
 *      (.github/ci/pg-clock-offset.c via .github/ci/postgres.sh); its timers and timeouts stay real. A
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
// Plain JavaScript shared with the child-process preload (allowJs); typed by the export below.
import { installShiftedDate as installShiftedDateJs, reinstateShiftedDate as reinstateShiftedDateJs } from './fake-clock-shift.mjs';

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

/** See test/fake-clock-shift.mjs (plain JavaScript, so spawned child processes can preload the same code). */
export const installShiftedDate: (offsetMs: number) => void = installShiftedDateJs;
/** See test/fake-clock-shift.mjs: undo vitest's `useRealTimers()` restoring the unshifted original Date. */
export const reinstateShiftedDate: () => boolean = reinstateShiftedDateJs;

export const FAKE_CLOCK_OFFSET_ENV = 'AIHR_TEST_FAKE_CLOCK_OFFSET_MS';
const PRELOAD = `--import=${new URL('./fake-clock-preload.mjs', import.meta.url).href}`;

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
  // Node processes this worker spawns inherit the same offset (test/fake-clock-preload.mjs), so a product script
  // run by a test reads the test's day rather than the real one.
  env[FAKE_CLOCK_OFFSET_ENV] = String(offsetDays * DAY_MS);
  const options = env.NODE_OPTIONS ?? '';
  if (!options.includes(PRELOAD)) env.NODE_OPTIONS = `${options} ${PRELOAD}`.trim();
  const observed = todayInKualaLumpur();
  if (observed !== today) throw new Error(`Fake test clock installed but todayInKualaLumpur() reports ${observed}, not ${today}`);
  return { today, offsetDays };
}
