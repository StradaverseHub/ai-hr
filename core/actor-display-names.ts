/**
 * Names for "who did this" (board 0bf0b3f9 D3, owner option A, 22 December 2026).
 *
 * History screens hold the login ids of the people who acted. Since migration 10360 a company-scoped administrator no
 * longer reads the person row of someone outside their companies, so joining app_user to person under row security
 * left those actors unnamed. app.actor_display_names (10360) maps login ids of the caller's tenant to the person's
 * current full name and nothing else. It grants no row: each screen keeps its own authorization and decides which
 * history rows, and so which ids, its reader sees.
 *
 * Scale: one statement per page (ids are de-duplicated and sent together), never one per row. The function refuses
 * more than ACTOR_NAME_LIMIT ids; a larger list is sent in page-sized parts.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';

export const ACTOR_NAME_LIMIT = 2000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Login id → current full name, for the ids given (unknown, other-tenant, person-less or voided ids are absent). */
export async function actorDisplayNamesTx(tx: Tx, ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === 'string' && uuid.test(id)).map((id) => id.toLowerCase()))];
  const names = new Map<string, string>();
  for (let i = 0; i < wanted.length; i += ACTOR_NAME_LIMIT) {
    const part = wanted.slice(i, i + ACTOR_NAME_LIMIT);
    const rows = await tx.execute<{ id: string; name: string }>(
      sql`select id::text as id, full_name as name from app.actor_display_names(${`{${part.join(',')}}`}::uuid[])`,
    );
    for (const row of rows) names.set(row.id, row.name);
  }
  return names;
}
