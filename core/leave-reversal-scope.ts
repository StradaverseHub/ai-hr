/**
 * Undoing a bulk leave action is ALL OR NOTHING.
 *
 * An adjustment batch and a B/F import run are readable across the whole tenant, while the ledger rows they wrote
 * are limited to the employees a session may see. An HR administrator of one company therefore finds a group action
 * and reads only part of it. Undoing that part would stamp the action undone for everyone and leave the other
 * companies' days in place with no way to undo them, so the caller refuses before it writes anything.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';

/** Whether this session administers every company, so nothing is hidden from it. One answer for a whole statement. */
export const ADMINISTERS_EVERY_COMPANY = sql<boolean>`exists(select 1 from app.current_grants() g
    where g.role in ('hr_admin', 'super_admin') and g.company_id is null)`;

/**
 * True when some of the `written` ledger rows are hidden from this session, which could read only `readable` of them.
 * `written` is the count the action recorded when it was made: rows, not people targeted or lines in a file.
 *
 * An administrator of every company has nothing hidden from them. For that session a missing row was REMOVED (an
 * operator reset deletes by leave type), and what is left can still be undone.
 */
export async function hiddenFromReversalTx(tx: Tx, readable: number, written: number): Promise<boolean> {
  if (readable >= written) return false;
  const rows = await tx.execute<{ every: boolean }>(sql`select ${ADMINISTERS_EVERY_COMPANY} as every`);
  return rows[0]?.every !== true;
}
