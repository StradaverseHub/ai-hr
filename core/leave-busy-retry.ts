/**
 * Board 46df174c — a leave decision a person is waiting for asks again by itself while a leave settings save has the lock.
 *
 * Saving a leave type, an entitlement table or a leave reason holds the leave settings lock alone for the moment it takes. A decision
 * asks for the same lock shared and without waiting (core/leave-dependency-lock.ts), so it is refused as `busy` in that moment, with
 * nothing written. Trying again a little later succeeds.
 *
 * `run` IS THE WHOLE TRANSACTION, from its first statement: nothing the refused attempt read is used again, and no lock or connection is
 * held during a pause. Only that one refusal is tried again. `changed`, a step that moved on, a refusal of a rule and a database error
 * go straight to the caller.
 */
import { LeaveDependencyUnavailable } from './leave-dependency-lock';

/** How long all the decisions of one call may spend on being refused as busy and trying again, together. */
export const LEAVE_BUSY_RETRY_MS = 3_000;
const FIRST_PAUSE_MS = 50, LONGEST_PAUSE_MS = 400;

/** What is left of it. One call makes one, and every decision of the call takes from it. */
export type LeaveBusyBudget = { leftMs: number };
export const leaveBusyBudget = (): LeaveBusyBudget => ({ leftMs: LEAVE_BUSY_RETRY_MS });

const isBusy = (error: unknown) => error instanceof LeaveDependencyUnavailable && error.reason === 'busy';

/** Once the budget is used up, a busy refusal is the answer: a later decision of the call then has its one attempt. */
export async function retryWhileLeaveIsBusy<T>(run: () => Promise<T>, budget: LeaveBusyBudget): Promise<T> {
  const had = budget.leftMs;
  let refusedAt: number | null = null;
  try {
    for (let longest = FIRST_PAUSE_MS; ; longest = Math.min(LONGEST_PAUSE_MS, longest * 2)) {
      try {
        return await run();
      } catch (error) {
        if (!isBusy(error)) throw error;
        refusedAt ??= performance.now();
        const left = had - (performance.now() - refusedAt);
        if (left <= 0) throw error;
        // Half of the pause is spread, so that two decisions refused together do not come back together.
        await new Promise((resolve) => { setTimeout(resolve, Math.min(left, longest / 2 + (Math.random() * longest) / 2)); });
      }
    }
  } finally {
    // The attempts after the first refusal count too: they may wait for other locks.
    if (refusedAt !== null) budget.leftMs = had - (performance.now() - refusedAt);
  }
}
