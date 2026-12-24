/**
 * One HR business day per test case, read once from the HR date owner (lib/hr-date.ts).
 *
 * A case that derives its dates from todayInKualaLumpur() on every use builds fixtures on one day and
 * asserts on the next when the run crosses Kuala Lumpur midnight (gate run 43456019606: a capture written
 * for "day 3" at 23:59 and read back as "day 3" at 00:00 named two different dates). pin() captures the
 * day once and runs the process clock from that day's noon, still advancing in real time, so the case's
 * dates and the services' own todayInKualaLumpur() checks (for example "Activation cannot backdate")
 * agree for the whole case. Only Date is faked; timers, performance and the database are untouched.
 *
 * The database clock is NOT pinned: SQL rules such as the attendance policy revision guard
 * ("Activate attendance policies on an explicit future date", effective_from > now() in Kuala Lumpur) read
 * the real PostgreSQL day. A case pinned at 23:59:5x and still running at 00:00 would therefore name
 * day(1) as "tomorrow" while PostgreSQL already calls it today (alpha-staging gates 48086953319 and
 * 48099498881, 16:01 UTC). So pin() refuses to start a case that could still be running at the next Kuala
 * Lumpur midnight: inside that window it waits until just after midnight and pins the new day, so both
 * clocks name the same day from the case's first statement to its last.
 */
import {vi} from 'vitest';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {addCalendarDays} from '../../lib/hr-date-calendar';

/** Vitest's default hook and case timeouts (vitest.config.ts). */
const DEFAULT_HOOK_TIMEOUT_MS=30_000,DEFAULT_CASE_TIMEOUT_MS=30_000;
/** Margin past midnight before pinning, so the database's own now() is already on the new day. */
const PAST_MIDNIGHT_MS=1_000;

/**
 * How long to wait at `now` before pinning so that a case taking up to `caseBudgetMs` (its beforeEach and
 * body, bounded by their timeouts) ends before the next Kuala Lumpur midnight. 0 when enough of the day remains.
 */
export function msBeforeSafeHrDayStart(now:Date,caseBudgetMs:number):number{
 const nextMidnight=Date.parse(`${addCalendarDays(todayInKualaLumpur(now),1)}T00:00:00+08:00`);
 const remaining=nextMidnight-now.getTime();
 return remaining>caseBudgetMs?0:remaining+PAST_MIDNIGHT_MS;
}

const realSleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));

export function createPinnedHrDay({longestCaseTimeoutMs=DEFAULT_CASE_TIMEOUT_MS}:{longestCaseTimeoutMs?:number}={}){
 // A case lasts at most its beforeEach (hook timeout) plus its body (its own timeout).
 const caseBudgetMs=DEFAULT_HOOK_TIMEOUT_MS+longestCaseTimeoutMs;
 let pinned:string|null=null;
 const today=()=>{if(!pinned)throw new Error('Pin the HR day in beforeEach before deriving case dates.');return pinned;};
 return {
  /**
   * Pass to beforeEach as its timeout: the longest midnight wait plus the hook's own work.
   * beforeEach(async()=>{await hrDay.pin();...},hrDay.hookTimeoutMs)
   */
  hookTimeoutMs:caseBudgetMs+PAST_MIDNIGHT_MS+DEFAULT_HOOK_TIMEOUT_MS,
  /** Capture the HR day once for this case and start the process clock at its Kuala Lumpur noon. */
  async pin({now=()=>new Date(),sleep=realSleep}:{now?:()=>Date;sleep?:(ms:number)=>Promise<void>}={}):Promise<string>{
   const wait=msBeforeSafeHrDayStart(now(),caseBudgetMs);
   if(wait>0)await sleep(wait);
   pinned=todayInKualaLumpur(now());
   vi.useFakeTimers({toFake:['Date'],shouldAdvanceTime:true});
   vi.setSystemTime(new Date(`${pinned}T12:00:00+08:00`));
   return pinned;
  },
  release(){vi.useRealTimers();pinned=null;},
  today,
  /** The pinned day shifted by whole calendar days; never re-reads the clock. */
  day:(offset:number)=>addCalendarDays(today(),offset),
 };
}
