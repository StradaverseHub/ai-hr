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
import { inPopulation, populationFacts, type PopulationTables } from './yearend-tbox-round2-read-service';
import type { CalibAxis } from './yearend-released-band';
import { enqueueRepin } from './yearend-repin-queue';
import { lockYearendReleaseWrites } from './yearend-release-store';
import { withConfirmed } from './yearend-confirmed';
import { requireYearendSuper } from './yearend-super-gate';

export const FINAL_BANDS: Readonly<Record<CalibAxis, readonly string[]>> = { pm: ['UA', 'BE', 'ME', 'AE', 'OU'], pot: ['Low', 'Mid', 'High'] };
const NO_BAND: Readonly<Record<CalibAxis, string>> = { pm: 'Choose a performance band.', pot: 'Choose a potential band.' };
const NOT_FINAL = "That person's rating isn't final yet — every KPI line has to be approved before it can be calibrated.";
const BAD_TEXT = 'Reword the remark: it reads like an instruction rather than a reason.';
/** OneHR `SUPER_BAND_REMARK_MAX` (characters) and, on the person route, `FB_SET_WORDS_MAX` (words): both apply. */
export const FINAL_REMARK_MAX = 1000;
const FINAL_REMARK_WORDS = 300;
const TOO_LONG = `Keep the remark under ${FINAL_REMARK_MAX} characters.`;
const TOO_MANY_WORDS = `Keep the remark to ${FINAL_REMARK_WORDS} words.`;
const NO_REMARK = "Write your remark first: a change to someone's final band needs one, and it goes in the audit trail.";
const NOT_IN_CALIBRATION = "Their final band isn't set here: they aren't in this Year-End's calibration (or they have left, or are Grade H).";

export type FinalBandOutcome = { ok: boolean; message: string };

const myDay = (utc: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', year: 'numeric' })
  .format(new Date(`${utc.replace(' ', 'T').replace(/Z$/, '')}Z`));

/**
 * OneHR `_final_band_card`: `calibration_population_sql` (potential) and `pm_calibration_population_sql` (performance, which also
 * needs a KPI target in the cycle), read for the one person.
 */
async function calibrationAxes(tx: Tx, tenantId: string, cycleId: number, subjectId: number): Promise<Record<CalibAxis, boolean>> {
  const read = async (name: string) => {
    const res = await tx.execute(sql`SELECT * FROM ${sql.identifier(name)} WHERE tenant_id = ${tenantId}`);
    return ((res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[])) as Record<string, unknown>[];
  };
  const tables = {
    cycles: await read('onehr_ye_cycle'), cycle_exclusions: await read('onehr_ye_cycle_exclusion'),
    offline_results: await read('onehr_ye_offline_result'), cycle_participants: await read('onehr_ye_cycle_participant'),
    user_roles: await read('onehr_ye_user_role'), user_role_modules: await read('onehr_ye_user_role_module'),
    app_settings: await read('onehr_ye_app_setting'),
  } as unknown as PopulationTables;
  const res = await tx.execute(sql`SELECT u.*, EXISTS (SELECT 1 FROM onehr_ye_kpi_target k WHERE k.tenant_id = u.tenant_id
    AND k.cycle_id = ${cycleId} AND k.subject_id = u.id) AS has_target
    FROM onehr_ye_person u WHERE u.tenant_id = ${tenantId} AND u.id = ${subjectId}`);
  const found = ((res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[])) as (Parameters<typeof inPopulation>[0] & { id?: unknown; has_target?: unknown })[];
  const [u] = await withConfirmed(tx, found, [subjectId]);
  const within = (modules?: readonly string[]) => !!u && inPopulation(u, populationFacts(tables, Date.now(), modules), { bgceoBox: false });
  return { pm: within(['pm']) && u.has_target === true, pot: within() };
}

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
  const axes = await calibrationAxes(tx, tenantId, cycleId, subjectId);
  if (!axes.pm && !axes.pot) return NOT_IN_CALIBRATION;
  if (!axes[axis]) return `${axis === 'pm' ? 'Performance' : 'Potential'}: not at this stage.`;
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

/** OneHR `_super_band_remark`: whitespace collapsed to single spaces, then measured and stored that way. */
const tidyRemark = (remark: string) => remark.split(/\s+/).filter(Boolean).join(' ');

function remarkRefusal(text: string): string | null {
  if (!text) return NO_REMARK;
  if ([...text].length > FINAL_REMARK_MAX) return TOO_LONG;
  return storedTextRefusal(text, 'manager') ? BAD_TEXT : null;
}

const tooManyWords = (text: string) => text.split(' ').length > FINAL_REMARK_WORDS;

/** `tx` is the app login's own transaction; the release lock is its first statement, as a final band re-pins a released result. */
export async function setFinalBand(tx: Tx, tenantId: string, ports: FinalBandPorts, req: FinalBandRequest & { band: string }): Promise<FinalBandOutcome> {
  await lockYearendReleaseWrites(tx, tenantId);
  await requireYearendSuper(tx, tenantId, 'a final band');
  const { cycleId, axis, subjectId, band } = req;
  if (!FINAL_BANDS[axis].includes(band)) return { ok: false, message: NO_BAND[axis] };
  const remark = tidyRemark(req.remark);
  const refused = remarkRefusal(remark);
  if (refused) return { ok: false, message: refused };
  const gated = await finalBandGate(tx, tenantId, cycleId, axis, subjectId, req.meId);
  if (gated) return { ok: false, message: gated };
  if (tooManyWords(remark)) return { ok: false, message: TOO_MANY_WORDS };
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
    ${was.band ?? ''}::text, ${was.source}::text, ${remark}::text)`);
  if (await enqueueRepin(tx, cycleId, [subjectId], axis === 'pm' ? 'pm_final_band' : 'pot_final_band', req.configCycleId)) ports.queued?.();
  const who = await personName(tx, tenantId, subjectId);
  return { ok: true, message: axis === 'pm' ? `${who} is now ${band}.` : `${who}'s potential is now ${band}.` };
}

export async function clearFinalBand(tx: Tx, tenantId: string, ports: Pick<FinalBandPorts, 'queued'>, req: FinalBandRequest): Promise<FinalBandOutcome> {
  await lockYearendReleaseWrites(tx, tenantId);
  await requireYearendSuper(tx, tenantId, 'a final band');
  const { cycleId, axis, subjectId } = req;
  const remark = tidyRemark(req.remark);
  const refused = remarkRefusal(remark);
  if (refused) return { ok: false, message: refused };
  const gated = await finalBandGate(tx, tenantId, cycleId, axis, subjectId, req.meId);
  if (gated) return { ok: false, message: gated };
  if (tooManyWords(remark)) return { ok: false, message: TOO_MANY_WORDS };
  await tx.execute(sql`SELECT app.onehr_ye_calib_final_clear(${cycleId}::integer, ${axis}::text, ${subjectId}::integer, ${remark}::text)`);
  if (await enqueueRepin(tx, cycleId, [subjectId], 'pm_final_band_clear', req.configCycleId, [axis])) ports.queued?.();
  return { ok: true, message: `${await personName(tx, tenantId, subjectId)} is back to the calibrated band.` };
}

async function personName(tx: Tx, tenantId: string, subjectId: number): Promise<string> {
  const p = y.onehrYePerson;
  const [row] = await tx.select({ name: p.fullName }).from(p).where(and(eq(p.tenantId, tenantId), eq(p.id, subjectId)));
  return row?.name ?? '';
}
