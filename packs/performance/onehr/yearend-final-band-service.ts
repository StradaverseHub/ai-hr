// The super admin's final band, set and cleared, for performance and potential: OneHR `_pm_super_set`, `_pot_super_set` and
// `_super_band_clear`. The remark is asked for first, as `_super_band_remark_gate` does. The server works out the band it was (`original`): the
// screen sends the person, the band and the remark only. Never locked.
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import { storedTextRefusal } from './source-screen';
import { chairOn, liveSnapshots, potEffectiveBand } from './core-live-result';
import { pmEffectiveBand } from './core-bands';
import { loadLiveRows, type LiveLoaderDeps } from './yearend-live-loader';
import type { CalibAxis } from './yearend-released-band';
import { enqueueRepin } from './yearend-repin-queue';
import { lockYearendReleaseWrites } from './yearend-release-store';
import { requireYearendSuper } from './yearend-super-gate';

export const FINAL_BANDS: Readonly<Record<CalibAxis, readonly string[]>> = { pm: ['UA', 'BE', 'ME', 'AE', 'OU'], pot: ['Low', 'Mid', 'High'] };
const NO_BAND: Readonly<Record<CalibAxis, string>> = { pm: 'Choose a performance band.', pot: 'Choose a potential band.' };
const NOT_FINAL = "That person's rating isn't final yet — every KPI line has to be approved before it can be calibrated.";
const BAD_TEXT = "That remark can't be saved. Please reword it.";
const TOO_LONG = 'Keep your remark to 300 words or fewer.';
const NO_REMARK = 'Write your remark first.';

export type FinalBandOutcome = { ok: boolean; message: string };

export interface FinalBandRequest {
  cycleId: number; axis: CalibAxis; subjectId: number; remark: string;
  /** The cycle an admin is viewing, for the re-pin (OneHR `_config_cycle`). */
  configCycleId: number | null;
}

export interface FinalBandPorts {
  /** The live loader on the calculation login (db/yearend-calc.ts), in its own transaction. */
  calc<T>(fn: (calcTx: Tx) => Promise<T>): Promise<T>;
  live: LiveLoaderDeps;
  /** Ran once the queue has a row and the transaction has committed. */
  queued?(): void;
}

function remarkRefusal(remark: string): string | null {
  const text = remark.trim();
  if (!text) return NO_REMARK;
  if (text.split(/\s+/).length > 300) return TOO_LONG;
  return storedTextRefusal(text) ? BAD_TEXT : null;
}

/** `tx` is the app login's own transaction; the release lock is its first statement, as a final band re-pins a released result. */
export async function setFinalBand(tx: Tx, tenantId: string, ports: FinalBandPorts, req: FinalBandRequest & { band: string }): Promise<FinalBandOutcome> {
  await lockYearendReleaseWrites(tx, tenantId);
  await requireYearendSuper(tx, tenantId, 'a final band');
  const { cycleId, axis, subjectId, band } = req;
  if (!FINAL_BANDS[axis].includes(band)) return { ok: false, message: NO_BAND[axis] };
  const refused = remarkRefusal(req.remark);
  if (refused) return { ok: false, message: refused };
  const read = await ports.calc(async (calcTx) => {
    const rows = await loadLiveRows(calcTx, tenantId, cycleId, [subjectId], ports.live);
    const person = liveSnapshots(rows, chairOn(ports.live.env)).get(String(subjectId));
    return person ? { person } : null;
  });
  if (!read) return { ok: false, message: NOT_FINAL };
  if (axis === 'pm' && !read.person.pm.lmOverall) return { ok: false, message: NOT_FINAL };
  const was = axis === 'pm'
    ? pmEffectiveBand(read.person.pm, read.person.pm.lmOverall, ['super'])
    : potEffectiveBand(read.person.pot, read.person.potInput, ['super']);
  await tx.execute(sql`SELECT app.onehr_ye_calib_final(${cycleId}::integer, ${axis}::text, ${subjectId}::integer, ${band}::text,
    ${was.band ?? ''}::text, ${was.source}::text, ${req.remark.trim()}::text)`);
  if (await enqueueRepin(tx, cycleId, [subjectId], axis === 'pm' ? 'pm_final_band' : 'pot_final_band', req.configCycleId)) ports.queued?.();
  const who = await personName(tx, tenantId, subjectId);
  return { ok: true, message: axis === 'pm' ? `${who} is now ${band}.` : `${who}'s potential is now ${band}.` };
}

export async function clearFinalBand(tx: Tx, tenantId: string, ports: Pick<FinalBandPorts, 'queued'>, req: FinalBandRequest): Promise<FinalBandOutcome> {
  await lockYearendReleaseWrites(tx, tenantId);
  await requireYearendSuper(tx, tenantId, 'a final band');
  const { cycleId, axis, subjectId } = req;
  const refused = remarkRefusal(req.remark);
  if (refused) return { ok: false, message: refused };
  await tx.execute(sql`SELECT app.onehr_ye_calib_final_clear(${cycleId}::integer, ${axis}::text, ${subjectId}::integer, ${req.remark.trim()}::text)`);
  if (await enqueueRepin(tx, cycleId, [subjectId], 'pm_final_band_clear', req.configCycleId, [axis])) ports.queued?.();
  return { ok: true, message: `${await personName(tx, tenantId, subjectId)} is back to the calibrated band.` };
}

async function personName(tx: Tx, tenantId: string, subjectId: number): Promise<string> {
  const p = y.onehrYePerson;
  const [row] = await tx.select({ name: p.fullName }).from(p).where(and(eq(p.tenantId, tenantId), eq(p.id, subjectId)));
  return row?.name ?? '';
}
