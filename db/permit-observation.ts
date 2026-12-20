import {AsyncLocalStorage} from 'node:async_hooks';
import type {DatabaseWorkload} from './admission';

/** Counts one job unit's requests for a further background connection while the unit itself holds every background
 * connection of that pool (docs/adr/2026-12-20-bulk-job-timeout-recording.md). Recording only: it never refuses,
 * delays or reorders a request.
 *
 * `held` is live: it rises when a permit is granted and falls when it is given back, so a unit that let its connection
 * go before asking again is not counted. A counted request is a lead, not proof of a fault: a parallel part of the unit, or
 * a shared read falling back to its own transaction, is about to give its connection back, and then the request
 * succeeds. `timeouts` counts those that did not, and is the signal to act on. */
export type SecondConnectionUse = {requests: number; timeouts: number};
type Observation = {use: SecondConnectionUse; held: Map<object, number>};
const observation = new AsyncLocalStorage<Observation>();

export function observeSecondConnections<T>(use: SecondConnectionUse, work: () => Promise<T>): Promise<T> {
  return observation.run({use, held: new Map()}, work);
}

/** Wraps one permit request of `pool`. Outside an observed unit, or for other workloads, it is the request itself. */
export function observedPermit(pool: object, workload: DatabaseWorkload, backgroundCapacity: number, acquire: () => Promise<() => void>): Promise<() => void> {
  const current = observation.getStore();
  return current && workload === 'background' ? countedPermit(current, pool, backgroundCapacity, acquire) : acquire();
}
async function countedPermit(current: Observation, pool: object, backgroundCapacity: number, acquire: () => Promise<() => void>): Promise<() => void> {
  const held = () => current.held.get(pool) ?? 0;
  const second = held() >= backgroundCapacity;
  if (second) current.use.requests++;
  let release: () => void;
  try {
    release = await acquire();
  } catch (error) {
    if (second && (error as {code?: unknown} | null)?.code === 'queue-timeout') current.use.timeouts++;
    throw error;
  }
  current.held.set(pool, held() + 1);
  let released = false;
  return () => {
    if (!released) { released = true; current.held.set(pool, held() - 1); }
    release();
  };
}
