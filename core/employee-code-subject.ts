/**
 * The server half of the Employee ID resolver (board a1412a3d; the rule and its reasons are in
 * lib/employee-code-period.ts). A matcher reads every candidate employment of the Employee IDs it was given in ONE
 * statement, adding these columns to its own select, then resolves each row through EmployeeCodeIndex:
 *
 *   const rows = await tx.select({ id: employment.id, personId: employment.personId, ...employeeCodePeriodColumns(),
 *     ... }).from(employment).where(<the caller's own scope>);
 *   const index = new EmployeeCodeIndex(rows, (r) => normalizeEmployeeCode(r.code), periodFactsOf);
 *   const subject = index.resolve(normalizeEmployeeCode(fileRow.employeeId), fileRow.date);
 *
 * No statement per row and no new visibility: the caller's scope decides the candidates.
 */
import { inArray, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { Tx } from '../db/client';
import { employment } from '../db/schema';
import { chooseEmployeeCodePeriod, periodFactsOf, type EmployeeCodePeriodFacts } from '../lib/employee-code-period';

export { chooseEmployeeCodePeriod, chooseEmployeeCodePeriodForRange, EmployeeCodeIndex, periodFactsOf } from '../lib/employee-code-period';
export type { EmployeeCodePeriodFacts, EmployeeCodeResolution } from '../lib/employee-code-period';

type PeriodSource = {
  resignationDate: PgColumn | SQL;
  lastWorkingDate: PgColumn | SQL;
  terminatedOn: PgColumn | SQL;
  createdAt: PgColumn | SQL;
};

/** The period's end ('YYYY-MM-DD' or null): the earliest of the three exit dates, as Employee Status derives it. */
export function employmentPeriodEndSql(t: PeriodSource = employment): SQL<string | null> {
  return sql<string | null>`(least(${t.resignationDate},${t.lastWorkingDate},${t.terminatedOn}))::text`;
}

/** A fixed-format creation stamp that sorts in time as text (the tie-break between periods). */
export function employmentPeriodOrderSql(t: PeriodSource = employment): SQL<string> {
  return sql<string>`to_char(${t.createdAt} at time zone 'UTC','YYYYMMDDHH24MISSUS')`;
}

/** Both columns, to spread into a Drizzle select over `employment` (or a source with the same columns). */
export function employeeCodePeriodColumns(t: PeriodSource = employment) {
  return { periodEnd: employmentPeriodEndSql(t), periodOrder: employmentPeriodOrderSql(t) };
}

/** ORDER BY for a single lookup that must take the NEWEST period of a code (open first, then latest end). */
export function employmentNewestPeriodFirstSql(t: PeriodSource = employment): SQL {
  return sql`least(${t.resignationDate},${t.lastWorkingDate},${t.terminatedOn}) desc nulls first, ${t.createdAt} desc`;
}

/**
 * For a source that returns one row per employment WITHOUT the period facts (a stored function's projection):
 * keep, per key (the folded Employee ID), the row of the period `asOf(key)` names (no date: the newest period).
 * A key held by one employment passes through untouched; the keys with several employments cost ONE extra
 * statement between them, under the caller's own session. A key whose rows cannot all be placed (two people, or
 * a row this session cannot read) is DROPPED, so the caller answers "not found" rather than pick silently.
 */
export async function choosePeriodRowsTx<T>(
  tx: Tx,
  rows: readonly T[],
  keyOf: (row: T) => string,
  employmentIdOf: (row: T) => string,
  asOf?: (key: string) => string | null | undefined,
): Promise<T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = groups.get(key);
    if (!list) groups.set(key, [row]);
    else if (!list.some((seen) => employmentIdOf(seen) === employmentIdOf(row))) list.push(row);
  }
  const shared = [...groups.values()].filter((list) => list.length > 1);
  const facts = new Map<string, EmployeeCodePeriodFacts>();
  if (shared.length) {
    const ids = [...new Set(shared.flat().map(employmentIdOf))];
    const read = await tx
      .select({ id: employment.id, personId: employment.personId, ...employeeCodePeriodColumns() })
      .from(employment)
      .where(inArray(employment.id, ids));
    for (const row of read) facts.set(row.id, periodFactsOf(row));
  }
  const chosen: T[] = [];
  for (const [key, list] of groups) {
    if (list.length === 1) { chosen.push(list[0]); continue; }
    if (list.some((row) => !facts.has(employmentIdOf(row)))) continue;
    const pick = chooseEmployeeCodePeriod(list, asOf?.(key) ?? null, (row) => facts.get(employmentIdOf(row))!);
    if (pick !== undefined && pick !== 'ambiguous') chosen.push(pick);
  }
  return chosen;
}
