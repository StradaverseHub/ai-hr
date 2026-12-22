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
import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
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

/**
 * The same name as an output expression of the caller's own statement (the Audit Trail pattern): one id per call,
 * evaluated for the rows the statement returns, so naming adds no statement and a page costs the same statements
 * whether or not its rows carry actor ids (batch26 gate, board 0bf0b3f9). A null id yields null without a call.
 */
export function actorDisplayNameSql(userId: AnyColumn | SQL): SQL<string | null> {
  return sql<string | null>`(case when ${userId} is not null then (select actor_names.full_name from app.actor_display_names(array[${userId}]::uuid[]) actor_names) end)`;
}

const embeddedUuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * Every login-id-shaped value inside already-loaded stored data (configuration documents, case documents), lower-cased
 * and de-duplicated. Role strings such as `person:<id>` are included. Non-user ids are harmless: the name function and
 * any directory read keep only login ids of the caller's tenant. Pass only rows the reader was already authorized to
 * load: never a client payload, which would turn the name function into a lookup for any id the client chose.
 */
export function storedUuidsIn(values: readonly unknown[]): string[] {
  const found = new Set<string>(), stack: unknown[] = [...values];
  while (stack.length) {
    const value = stack.pop();
    if (typeof value === 'string') { for (const match of value.matchAll(embeddedUuid)) found.add(match[0].toLowerCase()); }
    else if (Array.isArray(value)) { for (const item of value) stack.push(item); }
    else if (value && typeof value === 'object') { for (const [key, item] of Object.entries(value)) { if (uuid.test(key)) found.add(key.toLowerCase()); stack.push(item); } }
  }
  return [...found];
}
