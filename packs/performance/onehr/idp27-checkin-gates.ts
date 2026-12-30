/**
 * The facts a check-in needs that live in records this area does not have yet. With nothing wired every quarter is shut.
 * The join that brings those records in replaces these two bodies and nothing else.
 */
import type { Tx } from '../../../db/client';
import type { QuarterDates } from './idp27-checkin-model';

/** The four quarters' opening and closing days for this cycle's plan. None recorded means no date, which is closed. */
export async function idp27QuarterDates(_tx: Tx, _cycleId: string, _planYear: number): Promise<readonly QuarterDates[]> {
  return [];
}

/**
 * Whether the person's own development plan for this year was approved after their 70-20-10 became final, so that one
 * counts instead. Null when it can't be read, and a write is then refused.
 */
export async function ownPlanCountsInstead(_tx: Tx, _employmentId: string, _planYear: number): Promise<boolean | null> {
  return null;
}
