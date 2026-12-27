/**
 * 29246f3d revision 3: a credit granted now always survives the year-end close and ends on its own expiry date. The close is
 * kept for the credits granted before that while the company had carry forward off, and those keep `carry_forward_at_year_end`
 * false. No service writes such a credit any more, so a test about the close grants one and then calls this.
 */
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { owner } from '../harness';

export async function grantedWithCarryForwardOff(employmentId: string): Promise<void> {
  const rows = await owner.db.update(schema.toilAccrual).set({ carryForwardAtYearEnd: false }).where(eq(schema.toilAccrual.employmentId, employmentId)).returning({ id: schema.toilAccrual.id });
  if (rows.length === 0) throw new Error('The employee has no credit to set back.');
}
