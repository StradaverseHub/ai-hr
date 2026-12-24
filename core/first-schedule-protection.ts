/**
 * cc6006e7 · WHO THE OVERTIME LAW PROTECTS, answered once for every way a Replacement Credit is asked for or granted.
 *
 * An employee whose monthly wages (basic and fixed allowance) are at or below the Employment Act First Schedule ceiling is
 * entitled to overtime PAY. A credit may take its place only when the company allows it and the employee has agreed.
 *
 * WHY THE DATABASE ANSWERS. Three copies of this check used to read `compensation` as the caller. A line manager may not
 * read a salary, and a salary nobody could read counted as "not protected", so a manager's own grant or approval skipped
 * the rule. `app.first_schedule_standing` (migration 10550) reads it for whoever may decide the credit and says one word.
 * NO AMOUNT COMES BACK, so none can reach a result, an error, an event or a log. Do not read `compensation` for this again.
 *
 * WHICH CEILING is the country pack's decision, at the date asked about. It is never a figure in this file.
 *
 * `unknown` IS NOT "NOT PROTECTED". It means no current salary is on record, or the question could not be answered for this
 * caller. Every caller holds the credit; the overtime stays payable until HR adds the salary.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { packFor } from '../localization/registry';

export type FirstScheduleStanding = 'protected' | 'above_ceiling' | 'unknown';

export async function firstScheduleStandingTx(
  tx: Tx,
  p: { employmentId: string; country: string | null; asOf: string },
): Promise<FirstScheduleStanding> {
  // A country with no pack has no known ceiling. Fail closed (ADR-0080 D3) instead of assuming Malaysia's.
  const ceiling = (await packFor(p.country)?.payroll.loadRuleset(tx, { asOf: p.asOf }))?.ot?.wageCeiling;
  if (typeof ceiling !== 'number' || !Number.isFinite(ceiling)) return 'unknown';
  const [row] = await tx.execute<{ standing: string | null }>(
    sql`select app.first_schedule_standing(${p.employmentId}::uuid, ${String(ceiling)}::numeric, ${p.asOf}::date) as standing`,
  );
  return row?.standing === 'protected' || row?.standing === 'above_ceiling' ? row.standing : 'unknown';
}

/**
 * Why an `unknown` credit is refused, for this caller. Only HR for the employee's own company is told that the salary is
 * missing, because only they may know it and add it. Everyone else, the employee included, is told whom to ask.
 */
export async function creditHeldReasonTx(tx: Tx, employmentId: string): Promise<string> {
  const [row] = await tx.execute<{ hr: boolean }>(sql`select app.can_admin_employment(${employmentId}::uuid) as hr`);
  return row?.hr === true ? 'No current salary on record. Add it, then try again.' : 'Credit not available. Contact HR.';
}
