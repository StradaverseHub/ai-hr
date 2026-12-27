// Year-End step 8d: OneHR 1b5dee4a re-pins a released result inside the request that moved a band (`_rating_record_refresh` -> `_result_repin`).
// Here that request may not read what the new result is worked out from (360 answers, unreleased bands), so the work is split:
//   1. `enqueueRepin`, in the user's own transaction: who was touched, by which event. Nothing about the result.
//   2. `drainRepinQueue`, straight after commit and again on a timer, as the `ai_hr_ye_calc` login: works the results out and corrects the pins.
//
// The drain follows core/letter-email-delivery.ts (due rows, attempts, backoff) with one difference: no lease. A re-pin calls nothing outside
// the database, so claiming the rows, correcting the pins and deleting the rows are one transaction. A crash puts everything back.
//
// Not here: OneHR's refresh also rebuilds the person's rating record and queues AI insights. Neither is ported.
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import { createYearendFinalResults } from './yearend-final-result';
import type { LiveLoaderDeps } from './yearend-live-loader';
import { cycleYearHalf } from './yearend-overalls';
import { createPot360 } from './yearend-pot360-loader';
import { createYearendReleaseStore, lockYearendReleaseWrites } from './yearend-release-store';
import type { AfterCommit } from './yearend-release-route';
import { repinAxes, repinScopeWide, resultRepinMany } from './yearend-result-pin-service';

const q = y.onehrYeRepinQueue;
const AXES = ['pm', 'pot'] as const;
/** People per transaction. The release lock is held for one batch at a time, so a release waits for a batch and not for the queue. */
export const REPIN_BATCH = 50;
/** Batches per drain; what is left waits for the next one. */
export const REPIN_MAX_BATCHES = 100;
const literal = (v: readonly (string | number)[]): string => `{${v.join(',')}}`;

/** Add one row per person for an event that re-pins; 0 when it re-pins nothing. `axes` narrows the event's own, as OneHR's `repin_axes` does,
 *  and like there is ignored for an event that re-pins nothing. `configCycleId` is OneHR's `_config_cycle` of this request: the cycle an admin
 *  is viewing, or null for everyone else (the active one). The tenant and the requester are the transaction's.
 *
 *  A refusal or a fault here fails the user's own change, on purpose. The queue row is the only trace that a released result has to be corrected:
 *  letting the lock through without it would leave that result wrong with nothing to notice it. */
export async function enqueueRepin(tx: Tx, cycleId: number, subjectIds: readonly number[], event: string, configCycleId: number | null, axes?: readonly string[]): Promise<number> {
  const ids = [...new Set(subjectIds.filter((id) => id))].sort((a, b) => a - b);
  if (!cycleId || !ids.length || !repinAxes(event).length || axes?.length === 0) return 0;
  if (axes?.some((a) => !(AXES as readonly string[]).includes(a))) throw new Error(`yearend: ${event} can re-pin pm and pot only`);
  const named = axes ? literal([...new Set(axes)]) : null;
  await tx.execute(sql`SELECT app.onehr_ye_repin_ask(${cycleId}::integer, ${literal(ids)}::integer[], ${event}::text, ${named}::text[], ${configCycleId}::integer)`);
  return ids.length;
}

export interface RepinRefresh {
  recordRefresh(cycleId: number, ids: readonly number[], event: string, uid?: number): Promise<void>;
  recordRefreshAxes(cycleId: number, ids: readonly number[], event: string, uid: number, axes: readonly string[]): Promise<void>;
}

/** The calibration services' `recordRefresh` / `recordRefreshAxes` ports over the queue. `tx` must be the transaction the service writes in, so
 *  that a lock and its re-pins stand or fall together. The drain starts once, after commit, and only when something was queued.
 *  `configCycleId`: see `enqueueRepin`. */
export function repinRefresh(tx: Tx, tenantId: string, configCycleId: number | null, afterCommit: AfterCommit, drainSoon: (tenantId: string) => void): RepinRefresh {
  let told = false;
  const add = async (cycleId: number, ids: readonly number[], event: string, axes?: readonly string[]): Promise<void> => {
    if (!(await enqueueRepin(tx, cycleId, ids, event, configCycleId, axes)) || told) return;
    told = true;
    afterCommit(() => drainSoon(tenantId));
  };
  return {
    recordRefresh: (cycleId, ids, event) => add(cycleId, ids, event),
    recordRefreshAxes: (cycleId, ids, event, _uid, axes) => add(cycleId, ids, event, axes),
  };
}

export interface RepinDrainDeps {
  /** The calc login's own `withTenant` (db/yearend-calc.ts). The app's or the owner's is refused by the loaders. */
  withTenant<T>(ctx: { tenantId: string }, fn: (tx: Tx) => Promise<T>): Promise<T>;
  names: LiveLoaderDeps['names'];
  env: LiveLoaderDeps['env'];
}

export interface RepinDrained { people: number; corrected: number; failed: number; cappedOut: boolean }

type Batch = { cycleId: number; ids: number[] };
type Row = { id: number; subjectId: number; event: string; axes: string[] | null; configCycleId: number | null };

/** The next people due, all of one cycle: the oldest due row's. */
async function nextBatch(tx: Tx, tenantId: string): Promise<Batch | null> {
  const due = and(eq(q.tenantId, tenantId), lte(q.nextAttemptAt, sql`now()`));
  const [first] = await tx.select({ cycleId: q.cycleId }).from(q).where(due).orderBy(asc(q.nextAttemptAt), asc(q.id)).limit(1);
  if (!first) return null;
  const rows = await tx.select({ id: q.subjectId }).from(q).where(and(due, eq(q.cycleId, first.cycleId)))
    .groupBy(q.subjectId).orderBy(sql`min(${q.id})`).limit(REPIN_BATCH);
  return { cycleId: first.cycleId, ids: rows.map((r) => r.id) };
}

/** OneHR's skips, as `_rating_record_refresh` has them: no result in an Early Year, a frozen record is history, nobody without a pin. */
async function repinnable(tx: Tx, tenantId: string, { cycleId, ids }: Batch): Promise<Set<number>> {
  const c = y.onehrYeCycle; const pin = y.onehrYeResultPin; const rec = y.onehrYeRatingRecord; const p = y.onehrYePerson;
  const [cycle] = await tx.select({ name: c.name, year: c.year, half: c.half }).from(c).where(and(eq(c.tenantId, tenantId), eq(c.id, cycleId)));
  if (!cycle || cycleYearHalf(cycle)[1] === 0) return new Set();
  const pinned = await tx.selectDistinct({ id: pin.subjectId }).from(pin)
    .innerJoin(p, and(eq(p.tenantId, pin.tenantId), eq(p.id, pin.subjectId)))
    .where(and(eq(pin.tenantId, tenantId), eq(pin.cycleId, cycleId), inArray(pin.subjectId, ids)));
  const frozen = await tx.select({ id: rec.subjectId, at: rec.frozenAt }).from(rec)
    .where(and(eq(rec.tenantId, tenantId), eq(rec.cycleId, cycleId), inArray(rec.subjectId, ids)));
  const history = new Set(frozen.filter((r) => r.at).map((r) => r.id));
  return new Set(pinned.map((r) => r.id).filter((id) => !history.has(id)));
}

/** One batch, one transaction: claim, correct, delete. The release lock comes first, before anything a release or another drain could change
 *  under it; rows added meanwhile are not seen and stay for the next batch. */
async function drainBatch(tx: Tx, tenantId: string, batch: Batch, deps: RepinDrainDeps): Promise<{ people: number; corrected: number }> {
  await lockYearendReleaseWrites(tx, tenantId);
  const rows: Row[] = await tx.select({ id: q.id, subjectId: q.subjectId, event: q.event, axes: q.axes, configCycleId: q.configCycleId }).from(q)
    .where(and(eq(q.tenantId, tenantId), eq(q.cycleId, batch.cycleId), inArray(q.subjectId, batch.ids))).orderBy(asc(q.id)).for('update');
  if (!rows.length) return { people: 0, corrected: 0 }; // another drain has done them

  // Per person: what the events about them alone asked for, then what is left of the scope-wide ones (those skip a pin whose person has moved).
  // `latest`: axis -> the config cycle of the last row that asked for it. OneHR re-pins in each request, so the last one's is what stands.
  const asked = new Map<number, { own: Set<string>; scope: Set<string>; latest: Map<string, number> }>();
  for (const r of rows) {
    const a = asked.get(r.subjectId) ?? { own: new Set<string>(), scope: new Set<string>(), latest: new Map<string, number>() };
    asked.set(r.subjectId, a);
    const events = repinAxes(r.event);
    for (const axis of events.length ? r.axes ?? events : []) {
      (repinScopeWide(r.event) ? a.scope : a.own).add(axis);
      a.latest.set(axis, r.configCycleId ?? 0);
    }
  }
  const can = await repinnable(tx, tenantId, { cycleId: batch.cycleId, ids: [...asked.keys()] });
  const groups = new Map<string, { scopeWide: boolean; config: number; axes: string[]; ids: number[] }>();
  for (const scopeWide of [false, true]) {
    for (const [id, a] of asked) {
      if (!can.has(id)) continue;
      const wanted = AXES.filter((x) => (scopeWide ? a.scope.has(x) && !a.own.has(x) : a.own.has(x)));
      const configOf = (x: string): number => a.latest.get(x) ?? 0;
      for (const config of new Set(wanted.map(configOf))) {
        const axes = wanted.filter((x) => configOf(x) === config);
        const key = `${scopeWide}:${config}:${axes}`;
        const g = groups.get(key) ?? { scopeWide, config, axes, ids: [] };
        groups.set(key, g);
        g.ids.push(id);
      }
    }
  }

  let corrected = 0;
  if (groups.size) {
    const store = createYearendReleaseStore(tx, tenantId);
    const resultsFor = (configCycleId: number) => createYearendFinalResults(tx, tenantId, {
      names: deps.names, env: deps.env, reasons: false, pot360: createPot360(tx, tenantId, { env: deps.env, configCycleId }),
    }, store);
    const loaded = new Map<number, ReturnType<typeof resultsFor>>();
    const never = async (): Promise<void> => { throw new Error('yearend: a re-pin makes no pin and refreshes no record'); };
    for (const g of groups.values()) {
      const results = loaded.get(g.config) ?? resultsFor(g.config);
      loaded.set(g.config, results);
      const wrote = await resultRepinMany(store, { ...results, ratingRefresh: never, warn: () => {} }, batch.cycleId, g.ids.map((id) => ({ id })), g.axes, g.scopeWide);
      corrected += Object.values(wrote).filter((w) => Object.keys(w).length).length;
    }
  }
  await tx.delete(q).where(and(eq(q.tenantId, tenantId), inArray(q.id, rows.map((r) => r.id))));
  return { people: asked.size, corrected };
}

/** What a failed row keeps. A database error's text carries its parameters, which here are people's results: its code only. */
export function repinErrorText(error: unknown): string {
  for (let e = error, i = 0; e && typeof e === 'object' && i < 5; e = (e as { cause?: unknown }).cause, i += 1) {
    const { code } = e as { code?: unknown };
    if (typeof code === 'string' && /^[A-Z0-9_]{5,30}$/.test(code)) return `database error ${code}`;
  }
  const text = error instanceof Error ? error.message : '';
  return (text.startsWith('yearend: ') ? text : `failed: ${error instanceof Error ? error.name : 'unknown'}`).slice(0, 200);
}

/** A fault of the system, not of the people in the batch: no connection (08, 28, 3D, 57P), no room (53), a missing grant, table, column or
 *  function (3F, 42), or a disk error (58). A statement timeout (57014) is not one: a single heavy person can cause it. */
export function repinFaultIsSystemic(error: unknown): boolean {
  for (let e = error, i = 0; e && typeof e === 'object' && i < 5; e = (e as { cause?: unknown }).cause, i += 1) {
    const { code } = e as { code?: unknown };
    if (typeof code !== 'string') continue;
    if (/^(08|28|3D|3F|42|53|58)[0-9A-Z]{3}$|^57P[0-9A-Z]{2}$/.test(code)) return true;
    if (/^(ECONN[A-Z]+|ETIMEDOUT|ENOTFOUND|EPIPE|CONNECT_TIMEOUT|CONNECTION_[A-Z]+)$/.test(code)) return true;
  }
  return false;
}

/** 1, 2, 4 ... minutes, an hour at most. Never given up: a released result that is wrong stays wrong until it is corrected. */
async function retryLater(tx: Tx, tenantId: string, cycleId: number, subjectId: number, error: unknown, flat: boolean): Promise<void> {
  await tx.update(q).set({
    ...(flat ? { nextAttemptAt: sql`now() + make_interval(mins => 1)` } : {
      attempts: sql`${q.attempts} + 1`,
      nextAttemptAt: sql`now() + make_interval(mins => least(60, power(2, least(${q.attempts}, 6))::integer))`,
    }),
    lastError: repinErrorText(error),
  }).where(and(eq(q.tenantId, tenantId), eq(q.cycleId, cycleId), eq(q.subjectId, subjectId)));
}

/** Correct every released result that is due. Safe to run twice at once: the second waits for the first's lock and finds its rows gone. */
export async function drainRepinQueue(tenantId: string, deps: RepinDrainDeps): Promise<RepinDrained> {
  const out: RepinDrained = { people: 0, corrected: 0, failed: 0, cappedOut: false };
  const run = async (batch: Batch): Promise<void> => {
    const done = await deps.withTenant({ tenantId }, (tx) => drainBatch(tx, tenantId, batch, deps));
    out.people += done.people; out.corrected += done.corrected;
  };
  for (let n = 0; n < REPIN_MAX_BATCHES; n += 1) {
    const batch = await deps.withTenant({ tenantId }, (tx) => nextBatch(tx, tenantId));
    if (!batch) return out;
    try {
      await run(batch);
    } catch (batchError) {
      // Nobody's data is at fault, so nobody backs off: stop here with every row still due, and the next minute's sweep tries again.
      if (repinFaultIsSystemic(batchError)) { out.failed += batch.ids.length; return out; }
      // One person's bad data must not hold the others: each again alone, and only whoever still fails waits.
      const failures: { id: number; error: unknown }[] = [];
      for (const [done, id] of batch.ids.entries()) {
        try {
          await run({ cycleId: batch.cycleId, ids: [id] });
        } catch (error) {
          if (repinFaultIsSystemic(error)) { out.failed += failures.length + batch.ids.length - done; return out; }
          failures.push({ id, error });
        }
      }
      out.failed += failures.length;
      // Several people and all of them the same way: more likely the cycle's set-up than each one's data. They wait one minute, never longer,
      // so fixing it corrects them at once, and the other cycles' rows still get their turn.
      const flat = batch.ids.length > 1 && failures.length === batch.ids.length && new Set(failures.map((f) => repinErrorText(f.error))).size === 1;
      for (const { id, error } of failures) {
        await deps.withTenant({ tenantId }, (tx) => retryLater(tx, tenantId, batch.cycleId, id, error, flat));
      }
    }
  }
  out.cappedOut = (await deps.withTenant({ tenantId }, (tx) => nextBatch(tx, tenantId))) !== null;
  return out;
}
