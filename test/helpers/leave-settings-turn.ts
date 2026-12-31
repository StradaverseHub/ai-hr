/**
 * 0daeb440 — a save of a leave setting taking its turn: a transaction that holds the leave settings until it is let go, as one step
 * of a recalculation or an application being sent holds them, and the moment a save stands in the queue behind it.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../../db/client';
import { owner } from '../harness';

export async function holdLock(ctx: SessionContext, acquire: (tx: Tx) => Promise<unknown>, maxMs = 12_000): Promise<{ release: () => Promise<void> }> {
  let open!: () => void, entered!: () => void, failed!: (error: unknown) => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  const inside = new Promise<void>((resolve, reject) => { entered = resolve; failed = reject; });
  // Bounds this test's own transaction when an assertion or the handshake fails.
  const watchdog = setTimeout(() => { failed(new Error('the held lock was not let go in time')); open(); }, maxMs);
  const done = withTenant(ctx, async (tx) => { await acquire(tx); entered(); await gate; });
  done.catch(failed);
  await inside;
  return { release: async () => { open(); clearTimeout(watchdog); await done; } };
}

/** How a save asks for the leave settings: alone, or (the scheduler's card of a leave type) shared with background work. */
export type SettingsMode = 'ExclusiveLock' | 'ShareLock';

/** Sessions queued for this tenant's leave settings, for the exclusive side unless said otherwise. */
export async function savesWaiting(tenantId: string, mode: SettingsMode = 'ExclusiveLock'): Promise<number> {
  const [row] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n
    from pg_locks l, (select hashtextextended(${`leave-dependency-configuration:${tenantId}`}, 0) as id) k
    where l.locktype = 'advisory' and not l.granted and l.mode = ${mode} and l.objsubid = 1
      and l.database = (select oid from pg_database where datname = current_database())
      and ((l.classid::bigint << 32) | l.objid::bigint) = k.id`);
  return row.n;
}

/** Starts `save` while `acquire` is held, sees it wait with nothing written, lets go, and answers what it saved. */
export async function saveTakingItsTurn<T>(ctx: SessionContext, acquire: (tx: Tx) => Promise<unknown>, save: () => Promise<T>, whileWaiting?: () => Promise<unknown>, mode: SettingsMode = 'ExclusiveLock'): Promise<T> {
  const held = await holdLock(ctx, acquire);
  let saving: Promise<T> | undefined;
  try {
    saving = save();
    const early = saving.then(() => { throw new Error('it was saved while the leave settings were held'); });
    const queued = (async () => {
      for (let i = 0; i < 400; i++) {
        if ((await savesWaiting(ctx.tenantId, mode)) > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error('no save waited for the leave settings');
    })();
    queued.catch(() => {});
    await Promise.race([queued, early]);
    await whileWaiting?.();
  } finally {
    await held.release();
  }
  return saving;
}
