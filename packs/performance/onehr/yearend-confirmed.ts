// Who is confirmed, for the year-end participant rule (`inPopulation`). The date lives in Personnel's record only;
// app.onehr_ye_confirmed (migration 18151) answers with ids, for the people whose row the caller can already read.
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';

/** Stands for "their confirmation date has come": the rule compares it with today, and no screen shows it. */
const COME = '0001-01-01';

/** The same rows with `confirmation_date` set to whether the date has come. `ids` narrows the read to those people. */
export async function withConfirmed<T extends { id?: unknown }>(tx: Tx, rows: readonly T[], ids?: readonly number[]):
Promise<(T & { confirmation_date: string | null })[]> {
  if (!rows.length) return [];
  const wanted = ids ? sql`array[${sql.join(ids.map((i) => sql`${i}`), sql`, `)}]::integer[]` : sql`null::integer[]`;
  const found = [...await tx.execute<{ id: number }>(sql`select id from app.onehr_ye_confirmed(${wanted}) as c(id)`)];
  const come = new Set(found.map((r) => Number(r.id)));
  return rows.map((r) => ({ ...r, confirmation_date: come.has(Number(r.id)) ? COME : null }));
}
