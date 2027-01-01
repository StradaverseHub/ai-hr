import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { onehrCalibration } from '@/db/schema';

/**
 * The scopes an admin's tracker counts: while the cycle runs, a department review whose HOD is a calibrator today is
 * nobody's work, so nothing waits for it. A closed cycle is shown as it was.
 */
export const trackedScope = (cycleClosed: boolean) => cycleClosed ? sql`true` : sql`not app.onehr_department_review_shut(${onehrCalibration.id})`;

/** Whether this is the department review of an HOD who is a calibrator today: nobody works it, an admin included. */
export async function departmentReviewShut(tx: Tx, sessionId: string): Promise<boolean> {
  const [row] = await tx.execute<{ shut: boolean }>(sql`select app.onehr_department_review_shut(${sessionId}::uuid) as shut`);
  return !!row?.shut;
}
