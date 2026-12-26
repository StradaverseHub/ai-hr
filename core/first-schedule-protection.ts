/**
 * cc6006e7 · WHO THE OVERTIME LAW PROTECTS, answered once for every way a Replacement Credit is asked for or granted.
 *
 * An employee whose monthly wages (basic and fixed allowance) are at or below the Employment Act First Schedule ceiling is
 * entitled to overtime PAY, and gets no credit instead of it (`creditMayReplaceOvertimePay`).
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

/**
 * 29246f3d · THE ONE RULE, in every company and for every way in: a protected employee is paid overtime and gets no credit
 * instead. There is no setting for it. (`toil_policy.allow_first_schedule_eligible` is still stored and decides nothing.)
 *
 * `agreedRequest` is the one exception: approving a request on which the employee's own agreement is STORED. That was only
 * possible while their company allowed it, and no request sent since then stores one. It is read from the request, never from
 * what a form, the phone app or the assistant sends. An unused credit of such an employee is still paid out, never forfeited.
 */
export const creditMayReplaceOvertimePay = (standing: FirstScheduleStanding, p: { agreedRequest?: boolean } = {}): boolean =>
  standing === 'above_ceiling' || (standing === 'protected' && p.agreedRequest === true);

/** Why, for the person who decides or adds a credit, and for the employee. Neither names a setting: there is none. */
export const PROTECTED_CREDIT_REFUSED =
  'This employee is entitled to overtime pay by law (within the First Schedule), so the overtime is paid and no Replacement Credit is given instead.';
export const PROTECTED_REQUEST_REFUSED =
  'You are entitled to overtime pay by law (within the First Schedule), so your overtime is paid and you cannot ask for a Replacement Credit instead.';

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
