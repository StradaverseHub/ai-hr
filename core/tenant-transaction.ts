import { withTenant, type SessionContext, type Tx } from '../db/client';

/**
 * 3ac01b97 — RUN IN THE CALLER'S TENANT TRANSACTION WHEN ONE IS HANDED IN, ELSE IN ONE OF ITS OWN.
 *
 * A nested `withTenant` never joins its caller's transaction (db/client.ts), so a service that may run as one step
 * of a larger, all-or-nothing save takes the caller's `tx` explicitly. The leave type screen's one Save per tab
 * (core/leave-type-tab-save.ts) is that caller: it opens ONE `withTenant` for the session and runs each changed
 * card's own service inside it. The caller must have opened `existingTx` with `withTenant` for the same session;
 * every lock, guard and event the service takes or writes is then part of that one transaction.
 */
export function inTenantTransaction<T>(
  ctx: SessionContext,
  existingTx: Tx | undefined,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return existingTx ? fn(existingTx) : withTenant(ctx, fn);
}
