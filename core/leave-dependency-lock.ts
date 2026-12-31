/** UNRELEASED. Canonical writers and the human-confirmation owner join these advisory locks. They
 * protect participating transactions; they are NOT a universal database constraint or authority.
 * Caller owns fresh access checks, complete dependency coverage and whole-transaction rollback on
 * refusal. Acquire before protected reads; do not catch a busy refusal and continue to write. */
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client';
import { ACCESS_CONFIGURATION_LOCK_WAIT_MS, accessLockModeHeldTx, acquireBoundedAdvisoryLockTx, holdsAdvisoryLockAloneTx } from './access-configuration-lock';
import { pgSqlState } from '../lib/db-error';

/** `busy`: another writer holds a dependency lock right now, so retrying shortly can succeed.
 * `changed` (default): the nominated source changed between reads or is malformed, so the same request
 * will be refused again; the person must review their choice. Either way nothing was written. */
export class LeaveDependencyUnavailable extends Error {
  constructor(readonly reason: 'busy' | 'changed' = 'changed') { super('Leave source is unavailable; review it again.'); this.name = 'LeaveDependencyUnavailable'; }
}
const uuid = z.guid();

/** dea9ee30 — which employments' locks a transaction holds, noted here by the two owners below once the database has granted them.
 * A writer that runs inside its caller's interval instead of taking the locks itself (`daysNotAddedTx`, core/leave.ts) asks it, so a
 * caller that never took them is refused, without a statement. In memory, by the transaction object: a savepoint has its own, and
 * one that is rolled back takes its locks with it. */
const owned = new WeakMap<Tx, Set<string>>();
const ownedKey = (tenantId: string, employmentId: string) => `${tenantId.toLowerCase()}:${employmentId.toLowerCase()}`;
function noteOwned(tx: Tx, tenantId: string, employmentIds: readonly string[]): void {
  const keys = owned.get(tx) ?? new Set<string>();
  for (const id of employmentIds) keys.add(ownedKey(tenantId, id));
  owned.set(tx, keys);
}
/** Refuses a transaction that does not hold the exclusive lock of each of these employments: an error of the program, not of a person. */
export function assertLeaveDependenciesOwnedTx(tx: Tx, tenantId: string, employmentIds: readonly string[]): void {
  const keys = owned.get(tx);
  if (employmentIds.length === 0 || employmentIds.some((id) => !keys?.has(ownedKey(tenantId, id)))) {
    throw new Error('Leave dependency locks are not held by this transaction');
  }
}

function tryDependencyLock(key: string, shared: boolean): SQL {
  return shared ? sql`pg_try_advisory_xact_lock_shared(hashtextextended(${key},0))`
    : sql`pg_try_advisory_xact_lock(hashtextextended(${key},0))`;
}

async function granted(tx: Tx, tenantId: string, lock: SQL): Promise<boolean> {
  // CASE prevents a mismatched carrier from acquiring a foreign tenant's advisory lock. No waiting:
  // a busy source requires a fresh review rather than an unbounded response or an automatic retry.
  const [row] = await tx.execute<{ acquired: boolean }>(sql`select case
    when app.current_tenant_id()=${tenantId}::uuid
      and current_setting('transaction_isolation')='read committed'
      and current_setting('transaction_read_only')='off'
    then ${lock}
    else false end as acquired`);
  return row?.acquired === true;
}
async function acquire(tx: Tx, tenantId: string, lock: SQL): Promise<void> {
  if (!(await granted(tx, tenantId, lock))) throw new LeaveDependencyUnavailable('busy');
}
/** 0daeb440: `lock` asks for the configuration shared, and perhaps for subjects after it; `subjects` is the same without the
 * configuration. A writer that holds the configuration alone may run an ordinary command inside its own transaction. While another
 * save queues for the configuration, PostgreSQL 16 refuses that command's no-wait shared request, though the writer's own hold
 * already covers it: only the subjects are asked for then. One more statement, on the refusal path alone. */
async function acquireUnderSharedConfiguration(tx: Tx, tenantId: string, lock: SQL, subjects: SQL): Promise<void> {
  if (await granted(tx, tenantId, lock)) return;
  if (!(await holdsAdvisoryLockAloneTx(tx, `leave-dependency-configuration:${tenantId}`))) throw new LeaveDependencyUnavailable('busy');
  await acquire(tx, tenantId, subjects);
}

/** Shared configuration phase for a bounded server-owned target discovery, followed by subject locks
 * and a fresh source read before any write. This phase alone never protects employment balances. */
export async function lockLeaveDependencyReadConfigurationTx(tx: Tx, tenantId: string): Promise<void> {
  if (!uuid.safeParse(tenantId).success) throw new LeaveDependencyUnavailable();
  tenantId=tenantId.toLowerCase();
  await acquireUnderSharedConfiguration(tx, tenantId, tryDependencyLock(`leave-dependency-configuration:${tenantId}`, true), sql`true`);
}

/** Configuration writers must join exclusively before changing any participating dependency.
 * Existing Access/annual-role/payroll/credit/row lock order still needs complete owner integration.
 * This helper intentionally supplies no claim that a caller already owns those prerequisites. */
export async function lockLeaveDependencyConfigurationTx(tx: Tx, tenantId: string): Promise<void> {
  if (!uuid.safeParse(tenantId).success) throw new LeaveDependencyUnavailable();
  tenantId=tenantId.toLowerCase();
  await acquire(tx, tenantId, tryDependencyLock(`leave-dependency-configuration:${tenantId}`, false));
}

/** The longest a save waits for its turn while it holds the exclusive Access lock, which every other request of the tenant
 * queues behind (docs/SCALE-AND-RELEASE-RULES.md rule 1). Under PostgreSQL's deadlock check of one second, too. */
export const LEAVE_CONFIGURATION_WAIT_UNDER_ACCESS_MS = 500;

/** 0daeb440: the same exclusive lock for a save a PERSON is waiting for. It takes its turn instead of refusing at the first
 * moment another transaction (one step of a recalculation, an application being sent) has the lock. While it queues, a new
 * shared request waits behind it or is refused as busy and tried again by its worker, so a long background run lets it in after
 * the step it is on. Background work and assistant actions keep the no-wait form above.
 *
 * THE BOUND follows what this transaction already holds: up to `ACCESS_CONFIGURATION_LOCK_WAIT_MS` (5 s) with no Access lock or
 * the shared one; `LEAVE_CONFIGURATION_WAIT_UNDER_ACCESS_MS` with the exclusive one. That caller already waited out every worker
 * step and application that holds Access, so what is left in front of it is another settings save. Reached, it is the busy
 * refusal callers already handle, with nothing written. Uncontended, it is one statement, as the no-wait form is. */
export async function lockLeaveDependencyConfigurationWaitTx(tx: Tx, tenantId: string): Promise<void> {
  if (!uuid.safeParse(tenantId).success) throw new LeaveDependencyUnavailable();
  tenantId = tenantId.toLowerCase();
  const key = `leave-dependency-configuration:${tenantId}`;
  const [row] = await tx.execute<{ carrier: boolean; acquired: boolean }>(sql`select c.ok as carrier,
      case when c.ok then ${tryDependencyLock(key, false)} else false end as acquired
    from (select app.current_tenant_id()=${tenantId}::uuid
      and current_setting('transaction_isolation')='read committed'
      and current_setting('transaction_read_only')='off' as ok) c`);
  if (row?.acquired === true) return;
  if (row?.carrier !== true) throw new LeaveDependencyUnavailable('busy');
  const underAccess = (await accessLockModeHeldTx(tx, tenantId)) === 'X';
  try {
    await acquireBoundedAdvisoryLockTx(tx, key, false, underAccess ? LEAVE_CONFIGURATION_WAIT_UNDER_ACCESS_MS : ACCESS_CONFIGURATION_LOCK_WAIT_MS);
  } catch (error) {
    if (pgSqlState(error) === '55P03') throw new LeaveDependencyUnavailable('busy');
    throw error;
  }
}

/** Ordinary commands share stable configuration, then serialize each affected employment, covering
 * all its borrower types rather than only the selected leave type. IDs are server-owned, deduplicated
 * and sorted before the first await. Partial acquisition is released by the required outer rollback. */
export async function lockLeaveDependenciesTx(tx: Tx, tenantId: string, employmentIds: readonly string[]): Promise<void> {
  if (!uuid.safeParse(tenantId).success || employmentIds.length === 0
    || employmentIds.some(id => !uuid.safeParse(id).success)) throw new LeaveDependencyUnavailable();
  // UUID equality in PostgreSQL ignores letter case. Capture canonical keys BEFORE dedupe/order
  // so an accepted uppercase UUID cannot own a different key for the same physical subject.
  tenantId=tenantId.toLowerCase();
  const subjects = [...new Set(employmentIds.map(id=>id.toLowerCase()))].sort();
  const configuration = tryDependencyLock(`leave-dependency-configuration:${tenantId}`, true);
  const subjectLock = (id: string) => tryDependencyLock(`leave-dependency-employment:${tenantId}:${id}`, false);
  if (subjects.length === 1) {
    // CASE keeps configuration first and never touches the subject when it fails.
    await acquireUnderSharedConfiguration(tx, tenantId, sql`case when ${configuration} then ${subjectLock(subjects[0])} else false end`, subjectLock(subjects[0]));
    noteOwned(tx, tenantId, subjects);
    return;
  }
  // The configuration and every subject in ONE statement, in the same order and with the same keys (a cohort batch
  // used to pay one round trip per employee while it held the tenant's Access lock). CASE keeps configuration first
  // and touches no subject when it fails; any refused subject refuses the whole set, and whatever was acquired is
  // released by the required outer rollback, exactly as before.
  const keys = subjects.map(id => `leave-dependency-employment:${tenantId}:${id}`);
  const all = sql`(select coalesce(bool_and(pg_try_advisory_xact_lock(hashtextextended(k.key,0))),false)
    from unnest(${`{${keys.join(',')}}`}::text[]) as k(key))`;
  await acquireUnderSharedConfiguration(tx, tenantId, sql`case when ${configuration} then ${all} else false end`, all);
  noteOwned(tx, tenantId, subjects);
}

/** For ordinary writers admitted under the shared Access lock: shared configuration, then each affected
 * employment, WAITING with the bounded Access-lock wait instead of refusing. Writers no longer serialize on the
 * exclusive Access lock, so two requests for one employment (a double tap) can meet here, and a no-wait
 * refusal would surface as a false "busy" on the hottest path. IDs are deduplicated and sorted; configuration
 * is taken first, matching the no-wait owner above. */
export async function lockLeaveDependenciesWaitTx(tx: Tx, tenantId: string, employmentIds: readonly string[]): Promise<void> {
  if (!uuid.safeParse(tenantId).success || employmentIds.some(id => !uuid.safeParse(id).success)) throw new LeaveDependencyUnavailable();
  tenantId = tenantId.toLowerCase();
  const subjects = [...new Set(employmentIds.map(id => id.toLowerCase()))].sort();
  const [row] = await tx.execute<{ acquired: boolean }>(sql`select app.current_tenant_id()=${tenantId}::uuid
    and current_setting('transaction_isolation')='read committed'
    and current_setting('transaction_read_only')='off' as acquired`);
  if (row?.acquired !== true) throw new LeaveDependencyUnavailable('busy');
  try {
    await acquireBoundedAdvisoryLockTx(tx, `leave-dependency-configuration:${tenantId}`, true);
    for (const id of subjects) await acquireBoundedAdvisoryLockTx(tx, `leave-dependency-employment:${tenantId}:${id}`, false);
    noteOwned(tx, tenantId, subjects);
  } catch (error) {
    // A bound reached is the same outcome callers already handle: nothing written, retry shortly.
    if (pgSqlState(error) === '55P03') throw new LeaveDependencyUnavailable('busy');
    throw error;
  }
}

/** A person attribute can feed leave cohorts, so writers of those attributes serialise with leave commands on
 * every employment of that person. The RLS-visible employments are nominated first, then locked in key order. */
export async function lockPersonLeaveDependenciesWaitTx(tx: Tx, tenantId: string, employmentId: string): Promise<void> {
  const rows = await tx.execute<{ id: string }>(sql`select peer.id from public.employment subject
    join public.employment peer on peer.person_id=subject.person_id and peer.tenant_id=subject.tenant_id
    where subject.id=${employmentId}::uuid`);
  await lockLeaveDependenciesWaitTx(tx, tenantId, rows.length ? Array.from(rows, row => row.id) : [employmentId]);
}

/** Explicit SOURCE-READ interval for an actual READ COMMITTED READ ONLY transaction. Same physical
 * keys as ordinary writers; shared subject mode coexists with other source readers but conflicts
 * with every participating employment-exclusive writer. This grants no effect authority, never
 * changes transaction mode, and must follow the caller's current Access/own-subject authorization.
 * PostgreSQL's advisory-lock/SET TRANSACTION docs describe these distinct mechanisms; actual
 * app-role/read-only/lock-mode interleavings remain required verification, not a source guarantee.
 */
async function acquireReadOnlySource(tx:Tx,tenantId:string,key:string):Promise<void>{
 const [row]=await tx.execute<{acquired:boolean}>(sql`select case
  when app.current_tenant_id()=${tenantId}::uuid and current_setting('transaction_isolation')='read committed'
   and current_setting('transaction_read_only')='on'
  then pg_try_advisory_xact_lock_shared(hashtextextended(${key},0)) else false end as acquired`);
 if(row?.acquired!==true)throw new LeaveDependencyUnavailable('busy');
}
export async function lockLeaveReadOnlySourceConfigurationTx(tx:Tx,tenantId:string):Promise<void>{
 if(!uuid.safeParse(tenantId).success)throw new LeaveDependencyUnavailable();tenantId=tenantId.toLowerCase();
 await acquireReadOnlySource(tx,tenantId,`leave-dependency-configuration:${tenantId}`);
}
/** Complete nominated subject set is captured/deduped/ordered before first await. Any busy/partial
 * refusal requires the WHOLE caller transaction to roll back, exactly as for ordinary commands. */
export async function lockLeaveReadOnlySourceDependenciesTx(tx:Tx,tenantId:string,employmentIds:readonly string[]):Promise<void>{
 if(!uuid.safeParse(tenantId).success||employmentIds.length===0||employmentIds.some(id=>!uuid.safeParse(id).success))throw new LeaveDependencyUnavailable();
 tenantId=tenantId.toLowerCase();const subjects=[...new Set(employmentIds.map(id=>id.toLowerCase()))].sort();
 await acquireReadOnlySource(tx,tenantId,`leave-dependency-configuration:${tenantId}`);
 for(const id of subjects)await acquireReadOnlySource(tx,tenantId,`leave-dependency-employment:${tenantId}:${id}`);
}
