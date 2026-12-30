/**
 * Who holds a BU CEO seat, for the scorecard's signing order. Over `app.onehr_seat_directory()` (12520), which answers only
 * for the caller's own seats, their own business group and the companies an admin covers: outside that both say nothing.
 * Business group and unit are the companies' legal names. Not for use until that function has had its review.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';

export interface Seat { businessGroup: string; unit: string }
export interface SeatHolder { employmentId: string; bgCeoOf: string | null; isAdmin: boolean; left: boolean }

export async function seatsOf(tx: Tx, employmentId: string): Promise<Seat[]> {
  const rows = await tx.execute<{ business_group: string; unit: string }>(sql`
    SELECT business_group, unit FROM app.onehr_seat_directory() WHERE employment_id = ${employmentId}::uuid ORDER BY 1, 2`);
  return [...rows].map((r) => ({ businessGroup: r.business_group, unit: r.unit }));
}

/** Null = empty, out of reach, or held twice: never a guess between two holders. */
export async function holderOf(tx: Tx, businessGroup: string, unit: string): Promise<SeatHolder | null> {
  const rows = [...await tx.execute<{ employment_id: string; bg_ceo_of: string | null; is_admin: boolean; has_left: boolean }>(sql`
    SELECT employment_id, bg_ceo_of, is_admin, has_left FROM app.onehr_seat_directory()
    WHERE business_group = ${businessGroup} AND unit = ${unit}`)];
  if (rows.length !== 1) return null;
  const [r] = rows;
  return { employmentId: r!.employment_id, bgCeoOf: r!.bg_ceo_of, isAdmin: r!.is_admin, left: r!.has_left };
}
