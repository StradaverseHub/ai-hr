/**
 * Board 46df174c — what a leave decision does when a leave settings save has the lock (core/leave-busy-retry.ts): it is tried again,
 * whole, after a pause, within one bound for all the decisions of a call. Everything but that one refusal goes straight to the caller.
 * Against a real database: test/leave-application-history-46df174c-db.test.ts and its cost test.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LEAVE_BUSY_RETRY_MS, leaveBusyBudget, retryWhileLeaveIsBusy } from '../core/leave-busy-retry';
import { LeaveDependencyUnavailable } from '../core/leave-dependency-lock';

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }); });
afterEach(() => { vi.useRealTimers(); });

const busy = () => new LeaveDependencyUnavailable('busy');
/** Fails with these, one after another, then answers. Each attempt takes `ms`. */
const work = (errors: unknown[], ms = 0) => {
  const at: number[] = [], started = performance.now();
  const run = vi.fn(async () => {
    at.push(performance.now() - started);
    const error = errors[at.length - 1];
    if (ms) await new Promise((resolve) => { setTimeout(resolve, ms); });
    if (error) throw error;
    return 'decided';
  });
  return { run, at };
};
const outcome = async (promise: Promise<unknown>) => {
  const settled = promise.then((value) => ({ value }), (error: unknown) => ({ error }));
  await vi.runAllTimersAsync();
  return settled;
};

it('nothing in the way: one attempt, and nothing taken from the bound', async () => {
  const { run } = work([], 900), budget = leaveBusyBudget();
  expect(await outcome(retryWhileLeaveIsBusy(run, budget))).toEqual({ value: 'decided' });
  expect([run.mock.calls.length, budget.leftMs]).toEqual([1, LEAVE_BUSY_RETRY_MS]);
});

it('refused as busy: tried again after pauses that grow, until it is decided', async () => {
  const { run, at } = work([busy(), busy(), busy(), busy(), busy()]), budget = leaveBusyBudget();
  expect(await outcome(retryWhileLeaveIsBusy(run, budget))).toEqual({ value: 'decided' });
  expect(run).toHaveBeenCalledTimes(6);
  const pauses = at.slice(1).map((ms, i) => ms - at[i]!);
  for (const [i, most] of [50, 100, 200, 400, 400].entries()) {
    expect(pauses[i], `pause ${i + 1}`).toBeGreaterThanOrEqual(most / 2 - 1);
    expect(pauses[i], `pause ${i + 1}`).toBeLessThanOrEqual(most + 1);
  }
  expect(budget.leftMs).toBeCloseTo(LEAVE_BUSY_RETRY_MS - at.at(-1)!, 0);
});

it('always busy: the refusal after three seconds, the attempts counted in, and one attempt each for the ones after it', async () => {
  const { run, at } = work(Array.from({ length: 500 }, busy), 300), budget = leaveBusyBudget();
  expect(await outcome(retryWhileLeaveIsBusy(run, budget))).toEqual({ error: expect.objectContaining({ name: 'LeaveDependencyUnavailable', reason: 'busy' }) });
  // The first attempt, three seconds, and at most one attempt that began within them.
  expect(at.at(-1)).toBeLessThanOrEqual(300 + LEAVE_BUSY_RETRY_MS + 1);
  expect(budget.leftMs).toBeLessThanOrEqual(0);
  const next = work([busy()]);
  expect(await outcome(retryWhileLeaveIsBusy(next.run, budget))).toEqual({ error: expect.objectContaining({ reason: 'busy' }) });
  expect(next.run).toHaveBeenCalledTimes(1);
  // One that is not in anybody's way is still decided.
  expect(await outcome(retryWhileLeaveIsBusy(work([]).run, budget))).toEqual({ value: 'decided' });
});

it.each([
  ['the source changed', new LeaveDependencyUnavailable('changed')],
  ['a database lock that timed out', Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' })],
  ['a refusal of a rule', new Error('The leave balance is not enough')],
  ['a busy refusal inside another error', new Error('review', { cause: new LeaveDependencyUnavailable('busy') })],
])('%s: not tried again', async (_what, error) => {
  const { run } = work([error]), budget = leaveBusyBudget();
  expect(await outcome(retryWhileLeaveIsBusy(run, budget))).toEqual({ error });
  expect([run.mock.calls.length, budget.leftMs]).toEqual([1, LEAVE_BUSY_RETRY_MS]);
});

it('another refusal after a busy one ends it', async () => {
  const stale = new Error('moved on'), { run } = work([busy(), stale, busy()]);
  expect(await outcome(retryWhileLeaveIsBusy(run, leaveBusyBudget()))).toEqual({ error: stale });
  expect(run).toHaveBeenCalledTimes(2);
});
