/**
 * Board b8b9972e — ONE KEYSET PAGE OF A STATUTORY FORM'S PEOPLE, in SQL. The plumbing the four PERKESO Detail
 * Listings (Borang 8A, the EIS (SIP) schedule, SIP 2 and SIP 2A) share; each supplies its own `source` — a
 * set-based subquery aliased `g` with at least `g.employment_id` (uuid) and `g.name` (text) — and its own search.
 *
 * Nothing here reads the whole selection and slices it (docs/SCALE-AND-RELEASE-RULES.md rule 2,
 * docs/architecture/FUTURE-BUILD-CONTRACT.md rule 3). Per page:
 *   1. the anchor's sort key, when the address carries a cursor (one keyed statement, read from the source
 *      itself — the cursor is an id, never a name taken from the address);
 *   2. the page's employment ids, keyset on (name, employment id), one more than the page to learn about Next;
 *   3. a bounded count of the searched list ("1,000+" above the cap, exact on request).
 * The caller then derives the page's rows through its form's OWN derivation, for those ids only.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../db/client';
import {
  cappedTotal,
  keysetReadLimit,
  keysetSlice,
  listCountCap,
  type KeysetPageQuery,
  type ListTotal,
} from '@/lib/pagination';

export type KeysetIdsPage = {
  ids: string[];
  hasPrev: boolean;
  hasNext: boolean;
  anchorFound: boolean;
  total: ListTotal;
};

/** `%term%` for ILIKE, with the pattern characters escaped so a search for "50%" means fifty percent. */
export const likeTerm = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function keysetIdsPage(
  tx: Tx,
  p: {
    /** `( … ) g` — the form's population, one row per employment. */
    source: SQL;
    /** The search condition over `g`, or `sql\`true\``. */
    where: SQL;
    page: Pick<KeysetPageQuery, 'limit' | 'after' | 'before' | 'last' | 'exactCount' | 'size'>;
  },
): Promise<KeysetIdsPage> {
  const { source, where, page } = p;
  const anchorId = page.after ?? page.before;
  let anchor: { name: string; id: string } | null = null;
  if (anchorId) {
    const [a] = Array.from(
      await tx.execute<{ name: string }>(sql`select g.name from ${source} where g.employment_id = ${anchorId}::uuid`),
    );
    if (a) anchor = { name: a.name, id: anchorId };
  }
  const anchorFound = !anchorId || anchor !== null;
  const cursor = anchorFound ? { after: page.after, before: page.before, last: page.last } : { after: undefined, before: undefined, last: false };
  const backwards = cursor.before !== undefined || cursor.last;
  const seek =
    anchor && cursor.after
      ? sql`and (g.name, g.employment_id) > (${anchor.name}, ${anchor.id}::uuid)`
      : anchor && cursor.before
        ? sql`and (g.name, g.employment_id) < (${anchor.name}, ${anchor.id}::uuid)`
        : sql``;
  const order = backwards ? sql`g.name desc, g.employment_id desc` : sql`g.name, g.employment_id`;
  const fetched = Array.from(
    await tx.execute<{ employmentId: string }>(
      sql`select g.employment_id as "employmentId" from ${source} where ${where} ${seek} order by ${order} limit ${keysetReadLimit(page)}`,
    ),
  );
  const slice = keysetSlice(fetched, { ...cursor, limit: page.limit }, anchorFound);
  const cap = listCountCap(page.size);
  const [counted] = Array.from(
    await tx.execute<{ n: number }>(
      page.exactCount
        ? sql`select count(*)::int as n from ${source} where ${where}`
        : sql`select count(*)::int as n from (select 1 from ${source} where ${where} limit ${cap + 1}) bounded`,
    ),
  );
  return {
    ids: slice.rows.map((r) => r.employmentId),
    hasPrev: slice.hasPrev,
    hasNext: slice.hasNext,
    anchorFound,
    total: cappedTotal(Number(counted?.n ?? 0), cap, page.exactCount),
  };
}
