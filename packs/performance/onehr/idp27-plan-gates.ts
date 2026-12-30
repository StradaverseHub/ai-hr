/**
 * The two facts a 70-20-10 write needs that live in records this area does not have yet. Each answers null when it can't
 * be read, and a write is then refused. The join that brings those records in replaces these two bodies and nothing else.
 */
import type { Tx } from '../../../db/client';

/** Whether this person's 2027 KPI setting is already final. */
export async function kpiSettingFinal(_tx: Tx, _employmentId: string, _planYear: number): Promise<boolean | null> {
  return null;
}

/** Whether this person reports to the Executive Chairman while his Moderate tick is off. */
export async function chairModerateOff(_tx: Tx, _employmentId: string): Promise<boolean | null> {
  return null;
}
