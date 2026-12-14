/**
 * The database's own HR day, for test cases whose expected dates meet dates PostgreSQL makes from its clock.
 *
 * test/helpers/pinned-hr-day.ts pins the Node clock per case; nothing in Node can move PostgreSQL's. Two kinds
 * of comparison therefore still failed when a CI database chunk ran over Kuala Lumpur midnight (16:00 UTC; the
 * shape of staging gate 49325417118, PR 500's "Not fixed" list):
 *
 *  1. A day the database STAMPED. A timestamptz defaulted to now() (domain_event.occurred_at, a decision's
 *     created_at) is turned into a day by the product (Rewards cancellation.on, lumpDecision.at). The exact
 *     expectation is the Kuala Lumpur day of that stored instant, converted by PostgreSQL: eventHrDay(). Nothing
 *     waits and nothing is assumed about when the statement ran.
 *  2. A window the database CHECKS against its own day when it is called (valid_from <= hr.today <= valid_to,
 *     a hire or notice date against today). No statement a test can run shares that call's now(), so the case
 *     itself must stay on one database day: createDatabaseHrDay() reads the day from PostgreSQL, does not start
 *     a case that could still be running at the next Kuala Lumpur midnight (it waits for that midnight to pass
 *     instead), and pins the Node clock to the same day, so fixtures, Node services and SQL all name one day.
 *
 * The day is always PostgreSQL's (timezone(HR_LOCAL_TZ, now()), the same conversion as the product's hr.today),
 * and the Node pin is cross-checked against it. Under the opt-in test clock sweep both clocks are shifted by the
 * same whole days, so the two still agree.
 */
import {sql, type SQL} from 'drizzle-orm';
import {HR_LOCAL_TZ} from '../../lib/hr-date';
import {owner} from '../harness';
import {createPinnedHrDay} from './pinned-hr-day';

/**
 * The node project's hookTimeout (vitest.config.ts): the longest one fixture beforeEach can run. A case's
 * longest run after the fence is its fixture hooks plus its own timeout; a case still running past that has
 * already failed on its own limits, so a case the fence lets start cannot reach the next database midnight.
 */
export const FIXTURE_HOOK_MS = 30_000;
/** Room for the database reads around the fence's wait, inside the fence hook's own limit. */
const FENCE_READ_MS = 15_000;

export type DatabaseClock = {
 /** The database instant, epoch milliseconds. */
 at: number;
 /** Its Kuala Lumpur calendar day, converted by PostgreSQL. */
 day: string;
 /** Milliseconds from that instant to the next Kuala Lumpur midnight, measured by PostgreSQL. */
 msToMidnight: number;
};

/** Read PostgreSQL's clock: now() by default, or a stated instant (boundary cases) through the same SQL. */
export async function readDatabaseClock(instant: SQL = sql`now()`): Promise<DatabaseClock> {
 const rows = await owner.db.execute<{at: number; day: string; to_midnight: number}>(sql`
  with clock as (select (${instant})::timestamptz as instant)
  select (extract(epoch from instant) * 1000)::float8 as at,
   to_char(timezone(${HR_LOCAL_TZ}, instant), 'YYYY-MM-DD') as day,
   (extract(epoch from (date_trunc('day', timezone(${HR_LOCAL_TZ}, instant)) + interval '1 day') - timezone(${HR_LOCAL_TZ}, instant)) * 1000)::float8 as to_midnight
  from clock`);
 if (rows.length !== 1) throw new Error('PostgreSQL returned no clock reading.');
 const [row] = rows;
 return {at: Number(row.at), day: row.day, msToMidnight: Number(row.to_midnight)};
}

// Captured at load: a case may fake timers, and the fence must wait in real time.
const realSetTimeout = globalThis.setTimeout;
const realSleep = (ms: number) => new Promise<void>(resolve => realSetTimeout(resolve, ms));

/**
 * The database clock at a moment with at least `budgetMs` left before the next Kuala Lumpur midnight. Closer
 * than that, it waits for the midnight to pass (by PostgreSQL's clock) and reads again. It never shortens a
 * case, retries one, or accepts a reading inside the budget.
 */
export async function awaitWholeDatabaseDay(budgetMs: number, options: {read?: () => Promise<DatabaseClock>; sleep?: (ms: number) => Promise<void>} = {}): Promise<DatabaseClock> {
 const {read = () => readDatabaseClock(), sleep = realSleep} = options;
 let clock = await read();
 for (let wait = 0; wait < 3 && clock.msToMidnight < budgetMs; wait++) {
  await sleep(clock.msToMidnight + 100);
  clock = await read();
 }
 if (clock.msToMidnight < budgetMs) throw new Error(`The database clock is still within ${budgetMs} ms of Kuala Lumpur midnight after waiting for it.`);
 return clock;
}

/**
 * One database HR day per case. Register `pin` in a beforeEach of its own, declared before the fixture hooks,
 * with `hookTimeoutMs` as that hook's limit; `release()` in afterEach. `today()` and `day(offset)` never re-read
 * a clock. `longestCaseMs` is the largest per-case timeout in the file (default: the project's 30 s) and
 * `fixtureHooks` the number of beforeEach hooks that run after the fence; a case whose own timeout exceeds
 * `longestCaseMs` is refused rather than fenced short.
 */
export function createDatabaseHrDay(options: {longestCaseMs?: number; fixtureHooks?: number; read?: () => Promise<DatabaseClock>; sleep?: (ms: number) => Promise<void>} = {}) {
 const {longestCaseMs = 30_000, fixtureHooks = 1, read, sleep} = options;
 const hooksMs = fixtureHooks * FIXTURE_HOOK_MS;
 const node = createPinnedHrDay();
 return {
  /** The fence hook's own limit: its longest wait plus the reads around it. */
  hookTimeoutMs: longestCaseMs + hooksMs + FENCE_READ_MS,
  /** Wait out a Kuala Lumpur midnight the case could reach, then pin the Node clock to the database's day. */
  async pin(context: {task: {name: string; timeout: number}}): Promise<string> {
   const {timeout, name} = context.task;
   if (!(timeout > 0) || timeout > longestCaseMs) throw new Error(`"${name}" allows ${timeout} ms; raise longestCaseMs (${longestCaseMs} ms) so the database-day fence covers it.`);
   const clock = await awaitWholeDatabaseDay(timeout + hooksMs, {read, sleep});
   const day = node.pin(new Date(clock.at));
   if (day !== clock.day) throw new Error(`Node names ${day} for the database instant PostgreSQL calls ${clock.day}.`);
   return day;
  },
  /** Pin the Node clock from a stated instant, for a boundary case; the database clock is not consulted. */
  pinAt: node.pin,
  release: node.release,
  today: node.today,
  day: node.day,
 };
}

/**
 * The Kuala Lumpur day PostgreSQL stamped on the newest matching domain event (occurred_at defaults to now()),
 * converted by PostgreSQL: the exact expected value for a day the product derives from that stamp.
 */
export async function eventHrDay(aggregateId: string, eventType: string): Promise<string> {
 const rows = await owner.db.execute<{day: string}>(sql`select to_char(timezone(${HR_LOCAL_TZ}, occurred_at), 'YYYY-MM-DD') as day
  from domain_event where aggregate_id = ${aggregateId}::uuid and event_type = ${eventType} order by occurred_at desc limit 1`);
 if (rows.length !== 1) throw new Error(`No ${eventType} event is stored for ${aggregateId}.`);
 return rows[0].day;
}
