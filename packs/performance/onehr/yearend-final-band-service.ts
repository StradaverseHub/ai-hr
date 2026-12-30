// The super admin's final band, set and cleared, for performance and potential: OneHR `_pm_super_set`, `_pot_super_set` and
// `_super_band_clear`. The remark is asked for first, as `_super_band_remark_gate` does. The server works out the band it was (`original`): the
// screen sends the person, the band and the remark only. Never locked.
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import { storedTextRefusal } from './source-screen';
import { isGradeH } from './core-participation';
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

const myDay = (utc: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', year: 'numeric' })
  .format(new Date(`${utc.replace(' ', 'T').replace(/Z$/, '')}Z`));

/**
 * Why this person's band on this axis cannot be set or cleared, or null: OneHR `_fb_set_plan` (active Year-End, not
 * Grade H, not left, nobody their own, never once it is released to them). The set and clear writers below ask it, and the
 * page shows the same words. `meId` 0 = the super admin has no HR record.
 */
export async function finalBandGate(tx: Tx, tenantId: string, cycleId: number, axis: CalibAxis, subjectId: number, meId: number): Promise<string | null> {
  if (subjectId === meId) return 'Nobody sets their own band.';
  const c = y.onehrYeCycle;
  const [cycle] = await tx.select({ active: c.isActive, half: c.half, noPotential: c.noPotential }).from(c)
    .where(and(eq(c.tenantId, tenantId), eq(c.id, cycleId)));
  if (!cycle?.active || cycle.half === 1) return 'Final bands are set in the active Year-End only.';
  if (axis === 'pot' && cycle.noPotential) return 'This cycle has no potential band.';
  const p = y.onehrYePerson;
  const [person] = await tx.select({ grade: p.jobGrade, leftAt: p.leftAt }).from(p).where(and(eq(p.tenantId, tenantId), eq(p.id, subjectId)));
  if (!person) return 'Choose a person.';
  if (person.leftAt) return 'They have left.';
  if (isGradeH(person.grade)) return "Grade H bands are not set here.";
  const r = y.onehrYeResultRelease;
  const t = y.onehrYeTalentRelease;
  const released = [
    ...await tx.select({ at: r.releasedAt }).from(r).where(and(eq(r.tenantId, tenantId), eq(r.cycleId, cycleId), eq(r.subjectId, subjectId), eq(r.kind, axis))),
    ...await tx.select({ at: t.releasedAt }).from(t).where(and(eq(t.tenantId, tenantId), eq(t.cycleId, cycleId), eq(t.subjectId, subjectId))),
  ].map((row) => String(row.at)).sort();
  return released.length ? `Released to them on ${myDay(released[0])}: their result is final.` : null;
}

export interface FinalBandRequest {
  cycleId: number; axis: CalibAxis; subjectId: number; remark: string;
  /** The acting super admin's own person id, 0 with no HR record. */
  meId: number;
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
  const gated = await finalBandGate(tx, tenantId, cycleId, axis, subjectId, req.meId);
  if (gated) return { ok: false, message: gated };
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
  const gated = await finalBandGate(tx, tenantId, cycleId, axis, subjectId, req.meId);
  if (gated) return { ok: false, message: gated };
  await tx.execute(sql`SELECT app.onehr_ye_calib_final_clear(${cycleId}::integer, ${axis}::text, ${subjectId}::integer, ${req.remark.trim()}::text)`);
  if (await enqueueRepin(tx, cycleId, [subjectId], 'pm_final_band_clear', req.configCycleId, [axis])) ports.queued?.();
  return { ok: true, message: `${await personName(tx, tenantId, subjectId)} is back to the calibrated band.` };
}

async function personName(tx: Tx, tenantId: string, subjectId: number): Promise<string> {
  const p = y.onehrYePerson;
  const [row] = await tx.select({ name: p.fullName }).from(p).where(and(eq(p.tenantId, tenantId), eq(p.id, subjectId)));
  return row?.name ?? '';
}
