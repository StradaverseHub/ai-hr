/**
 * A person leaves (OneHR `_mark_user_inactive`): the employment writer owns the fact and calls this in its own
 * transaction, after a termination and after its reversal. app.onehr_leaver (14200) reads the stored employment:
 * with a termination reason, unsubmitted assessments on both sides close, the OneHR admin role is retired (never
 * the last super admin's) and held seats are flagged, each with an audit row. A last date alone, or another
 * employment of the same person (a move), does nothing. Running it twice changes nothing.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';

export async function followEmploymentLeavingTx(tx: Tx, employmentId: string): Promise<void> {
  await tx.execute(sql`select app.onehr_leaver(${employmentId}::uuid)`);
}
