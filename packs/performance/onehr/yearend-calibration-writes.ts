// The only way the app writes a calibration: the functions of migration 12700. The app's login may read the
// calibration tables but not change them, so these calls are the writers and the database keeps the last word (own
// band, scope, locked, closed above, remark, Group People's row).
//
// Everything a person reads as a refusal is decided BEFORE these calls, by the server action, in OneHR's order and
// OneHR's words (CALIBRATION.md). An error from here means that check was missed, or something changed in between.
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import type { Band } from './core-bands';
import type { CalibAxis, CalibTier } from './yearend-released-band';

export interface CalibScope { cycleId: number; axis: CalibAxis; tier: CalibTier; scopeKey: string }
export interface CalibRemark { subjectId: number; tier: string; band: Band | null; remark: string; setByGroupPeople: boolean }

/** Checked before it reaches SQL: whole, positive ids only, each once. */
function people(ids: readonly number[]): string {
  if (!ids.length || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) throw new Error('yearend: a calibration needs its people');
  return `{${[...new Set(ids)].join(',')}}`;
}
/** The rows of a raw query, whichever driver is under it. */
function rowsOf(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  return ((result as { rows?: Record<string, unknown>[] }).rows ?? []);
}

/** One person's move. `cameIn` is the band the scope was handed (`cameInBand`), kept as the original and the last seen.
 *  'kept' means nothing changed: Group People had set that same band and no new remark was given. */
export async function moveBand(tx: Tx, s: CalibScope, subjectId: number, band: Band, cameIn: Band | null, remark: string): Promise<'moved' | 'kept'> {
  people([subjectId]);
  const rows = rowsOf(await tx.execute(sql`SELECT app.onehr_ye_calib_move(${s.cycleId}::integer, ${s.axis}::text, ${s.tier}::text, ${s.scopeKey}::text, ${subjectId}::integer, ${band}::text, ${cameIn ?? ''}::text, ${remark}::text) AS outcome`));
  return rows[0]?.outcome === 'kept' ? 'kept' : 'moved';
}

/** Clear this scope's moves for these people; the number cleared. The caller leaves out anyone OneHR keeps. */
export async function resetScope(tx: Tx, s: CalibScope, subjectIds: readonly number[]): Promise<number> {
  const rows = rowsOf(await tx.execute(sql`SELECT app.onehr_ye_calib_reset(${s.cycleId}::integer, ${s.axis}::text, ${s.tier}::text, ${s.scopeKey}::text, ${people(subjectIds)}::integer[]) AS cleared`));
  return Number(rows[0]?.cleared ?? 0);
}

/** Submit a scope. A Group Chief's group locks both axes at once, so it is asked on performance. */
export async function lockScope(tx: Tx, s: CalibScope, subjectIds: readonly number[]): Promise<void> {
  await tx.execute(sql`SELECT app.onehr_ye_calib_lock(${s.cycleId}::integer, ${s.axis}::text, ${s.tier}::text, ${s.scopeKey}::text, ${people(subjectIds)}::integer[])`);
}

/** The super admin's reopen: always both axes, always with a remark. */
export async function unlockScope(tx: Tx, s: Omit<CalibScope, 'axis'>, subjectIds: readonly number[], remark: string): Promise<void> {
  await tx.execute(sql`SELECT app.onehr_ye_calib_unlock(${s.cycleId}::integer, ${s.tier}::text, ${s.scopeKey}::text, ${people(subjectIds)}::integer[], ${remark}::text)`);
}

/** Why these people's scope is shut from above: 'released', 'unit', 'bg' or 'person'. */
export async function closedReasons(tx: Tx, s: CalibScope, subjectIds: readonly number[]): Promise<string[]> {
  const rows = rowsOf(await tx.execute(sql`SELECT c.reason FROM app.onehr_ye_calib_closed(${s.cycleId}::integer, ${s.axis}::text, ${s.tier}::text, ${people(subjectIds)}::integer[]) c WHERE c.reason IS NOT NULL`));
  return rows.map((r) => String(r.reason));
}

/** The remarks this seat may read: its own, and the tier below's. Never one written about the reader. */
export async function scopeRemarks(tx: Tx, s: CalibScope, subjectIds: readonly number[]): Promise<CalibRemark[]> {
  if (!subjectIds.length) return [];
  const rows = rowsOf(await tx.execute(sql`SELECT * FROM app.onehr_ye_calib_remarks(${s.cycleId}::integer, ${s.axis}::text, ${s.tier}::text, ${s.scopeKey}::text, ${people(subjectIds)}::integer[])`));
  return rows.map((r) => ({
    subjectId: Number(r.subject_id), tier: String(r.tier), band: (r.adjusted_band as string | null) ?? null,
    remark: String(r.remark ?? ''), setByGroupPeople: r.gp_set === true,
  }));
}
