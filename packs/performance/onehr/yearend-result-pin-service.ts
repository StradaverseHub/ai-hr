// Year-End slice 5a: the result PIN and the release HOLDS. OneHR app.py @ cc994df2:
// `_result_pin` L42836, `_result_unpin_if_unreleased` L42869, `_repin_axes` L43006, `_result_repin` L43017, `_rating_record_org_freeze` L43075,
// `_pin_org_now` L42814, `_pin_still_placed` L42821, `_pm_release_hold` L56837, `_pm_calibration_hold` L56849 (released_only mode only),
// `_tb_round_release_hold` L109216. The per-request pin cache (`_pin_cache_*`, `_pin_map`) is a read cache only: PYTHON_ONLY, not ported (the store reads fresh).
// Every SQL statement with a NOT EXISTS / UNION is a store method (its contract is in its comment); the order of statements, the 400-id chunks, the
// first-pin rule and every comparison are here.
import { pyJson } from './midyear-kpi-import-model';
import { pyInt } from './midyear-checkin-model';
import { talentCategory } from './yearend-talent-move-model';
import { roundGroup, roundLabel, roundState, type R2Ports, type R2Row } from './yearend-tbox-round2-model';

export type PinKind = 'pm' | 'pot' | 'talent';
export interface PinRow { band: string | null; stage: string | null; detail: string | null; business_group: string | null; company: string | null; hod_id: number | null; group_id: number | null }
export type PinOrg = Pick<PinRow, 'business_group' | 'company' | 'hod_id' | 'group_id'>;
export interface PinSubject { id: number }
export interface FinalBand { band: string | null; stage?: string | null; score_valid?: unknown }
export interface PinHooks {
  /** `final_result(db, subject, cycle, kind, ov_map=, use_pin=)`: the band as it reads today (a later slice). */
  finalResult(subject: PinSubject, cycleId: number, kind: 'pm' | 'pot', usePin: boolean, ovMap: unknown): Promise<FinalBand | null>;
  /** `talent_status_for(db, subject, cycle, released_only=False)`. */
  talentStatus(subject: PinSubject, cycleId: number): Promise<{ name?: string } & Record<string, unknown> | null>;
  /** `_rating_record_refresh(db, cycle, [id], "release_pin")`. */
  ratingRefresh(cycleId: number, ids: number[], event: string): Promise<void>;
  /** `app.logger.warning(...)` of the org freeze (the message is already formatted). */
  warn(message: string): void;
}
export interface PinStore {
  /** The pin row of (cycle, subject, kind), else null. */
  pin(cycleId: number, sid: number, kind: PinKind): Promise<PinRow | null>;
  /** Does the person have ANY pin in the cycle? */
  anyPin(cycleId: number, sid: number): Promise<boolean>;
  /** `INSERT OR IGNORE INTO result_pins`. */
  insertPin(cycleId: number, sid: number, kind: PinKind, band: string | null, stage: string | null, org: PinOrg, detail: string | null): Promise<void>;
  /** `UPDATE result_pins SET band, stage, detail` for one kind. */
  updatePin(cycleId: number, sid: number, kind: PinKind, band: string | null, stage: string | null, detail: string | null): Promise<void>;
  /** `UPDATE result_pins SET band, detail` of the talent pin (the stage stays). */
  updateTalentPin(cycleId: number, sid: number, band: string, detail: string): Promise<void>;
  /** users.business_group / company / hod_id of the person (null = no row) and calibration_group_of (the pm_calibration_group_members row of the subject with the highest group_id, else null: the Python read has no ORDER BY and SQLite scans the (group_id, subject_id) index; app writers keep one group per person). */
  orgNow(sid: number): Promise<PinOrg>;
  recordExists(cycleId: number, sid: number): Promise<boolean>;
  /** `UPDATE rating_records SET org_frozen_at=datetime('now') ... AND org_frozen_at IS NULL`. Throws when the table is gone. A SQL store MUST run recordExists, the refresh and this inside a SAVEPOINT (as yearend-late-close-model does): Python's swallow relies on SQLite carrying on after a failed statement, Postgres aborts the transaction. */
  freezeRecord(cycleId: number, sid: number): Promise<void>;
  /** DELETE pins of `kind` for these ids that have NO leader_releases row (same cycle, subject, kind) and NO employee release (talent: talent_releases; else result_releases of the same kind). */
  deleteUnreleasedPins(cycleId: number, kind: PinKind, ids: readonly number[]): Promise<void>;
  /** UPDATE rating_records SET org_frozen_at=NULL for these ids WHERE frozen_at IS NULL AND org_frozen_at IS NOT NULL AND the person has NO pin of any kind left in the cycle. */
  clearFreezeWithoutPins(cycleId: number, ids: readonly number[]): Promise<void>;
  /** DISTINCT subject_id in `ids` with a result_releases row kind pm, or a leader_releases row kind pm / talent, in the cycle. */
  releasedPm(cycleId: number, ids: readonly number[]): Promise<number[]>;
  /** tb_rounds of the period. */
  rounds(periodId: number): Promise<readonly R2Row[]>;
}

const PIN_ORG_KEYS = ['business_group', 'company', 'hod_id', 'group_id'] as const;
const SLUG: Record<string, string> = { 'PIP/Improvement': 'pip-improvement', 'Solid Core': 'solid-core', Star: 'star', 'Super Star': 'super-star' };
const REPIN_EVENTS: Record<string, readonly string[]> = {
  pm_super_override: ['pm'], pm_super_override_clear: ['pm'], pm_final_band: ['pm'], pm_final_band_clear: ['pm', 'pot'], pot_final_band: ['pot'],
  pm_group_lock: ['pm', 'pot'], pm_group_reopen: ['pm', 'pot'], pm_calib_lock_group: ['pm', 'pot'], talent_box_lock_group: ['pm', 'pot'],
  chair_lock: ['pm', 'pot'], calib_unlock_group: ['pm', 'pot'],
};
const REPIN_ON_TIER_LOCKS = true;
const REPIN_TIER_PREFIX: readonly (readonly [string, readonly string[]])[] = [['pm_calib_lock_', ['pm']], ['pot_calib_lock_', ['pot']], ['talent_box_lock_', ['pm', 'pot']], ['calib_unlock_', ['pm', 'pot']]];
const dumps = (o: Record<string, unknown>): string => pyJson(o, true);

/** `_repin_axes(event)`: the axes a refresh with this event re-pins. */
export function repinAxes(event: string): readonly string[] {
  if (Object.hasOwn(REPIN_EVENTS, event)) return REPIN_EVENTS[event];
  if (REPIN_ON_TIER_LOCKS) for (const [pre, axes] of REPIN_TIER_PREFIX) if (event.startsWith(pre)) return axes;
  return [];
}

/** `_REPIN_PERSON_EVENTS`: the events about one named person. They re-pin wherever the person sits now; every other event acts for a scope and
 *  leaves alone a pin whose person has since moved out of it. */
const REPIN_PERSON_EVENTS: ReadonlySet<string> = new Set([
  'pm_super_override', 'pm_super_override_clear', 'pm_final_band', 'pm_final_band_clear', 'pot_final_band', 'pm_group_lock', 'pm_group_reopen',
]);
export const repinScopeWide = (event: string): boolean => !REPIN_PERSON_EVENTS.has(event);

/** `_pin_still_placed`: a pin from before the org columns were kept (all four empty) counts as placed. */
export function pinStillPlaced(pin: PinOrg, orgNow: PinOrg): boolean {
  if (!PIN_ORG_KEYS.some((k) => pin[k] !== null && pin[k] !== undefined)) return true;
  return PIN_ORG_KEYS.every((k) => (pin[k] || null) === (orgNow[k] || null));
}

const pinOf = (s: PinStore, cycleId: number, sid: number, kind: PinKind): Promise<PinRow | null> => (!cycleId || !sid ? Promise.resolve(null) : s.pin(cycleId, sid, kind));
const validOf = (fr: FinalBand): boolean => (fr.score_valid === undefined ? true : Boolean(fr.score_valid));

/** `_rating_record_org_freeze`: never blocks the release that called it. */
export async function ratingRecordOrgFreeze(s: PinStore, h: PinHooks, cycleId: number, sid: number): Promise<void> {
  try {
    if (!(await s.recordExists(cycleId, sid))) await h.ratingRefresh(cycleId, [sid], 'release_pin');
    await s.freezeRecord(cycleId, sid);
  } catch (e) {
    h.warn(`rating record org freeze skipped for subject ${sid} cycle ${cycleId}: ${(e as Error).message}`);
  }
}

/** `_result_pin`: pin the person's result at its first release; true when a pin now exists. Never commits. */
export async function resultPin(s: PinStore, h: PinHooks, cycleId: number, subject: PinSubject | null, kind: string, ovMap?: unknown): Promise<boolean> {
  if (!cycleId || !subject || !['pm', 'pot', 'talent'].includes(kind)) return false;
  const sid = subject.id;
  if (await pinOf(s, cycleId, sid, kind as PinKind)) return true;
  const first = !(await s.anyPin(cycleId, sid));
  let band: string | null; let stage: string | null; let detail: string;
  if (kind === 'talent') {
    const st = await h.talentStatus(subject, cycleId);
    if (!st) return false;
    band = (st.name ?? null) as string | null; stage = 'Final'; detail = dumps(st);
  } else {
    const fr = await h.finalResult(subject, cycleId, kind as 'pm' | 'pot', true, ovMap);
    if (!fr) return false;
    band = fr.band; stage = fr.stage ?? null; detail = dumps({ score_valid: validOf(fr) });
  }
  const org = await s.orgNow(sid);
  await s.insertPin(cycleId, sid, kind as PinKind, band, stage, org, detail);
  if (first) await ratingRecordOrgFreeze(s, h, cycleId, sid);
  return true;
}

/** `_result_unpin_if_unreleased`: after a revoke, take the pin off whoever has NO release of the part left. Never commits. */
export async function resultUnpinIfUnreleased(s: PinStore, cycleId: number, subjectIds: readonly unknown[], kind: string): Promise<void> {
  const ids = [...new Set(subjectIds.filter((x) => x).map((x) => pyInt(x)))];
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400);
    await s.deleteUnreleasedPins(cycleId, kind as PinKind, part);
    await s.clearFreezeWithoutPins(cycleId, part);
  }
}

/** What a re-pin needs: a band writer has just written, so whatever `finalResult` cached is forgotten first. */
export type RepinHooks = PinHooks & { invalidate(cycleId: number, ids?: readonly number[]): void };

/** `resultRepin` over a scope: the people are forgotten and read again in one batch, then re-pinned one by one. */
export async function resultRepinMany(
  s: PinStore, h: RepinHooks & { prime(cycleId: number, ids: readonly number[]): Promise<void> },
  cycleId: number, subjects: readonly PinSubject[], axes: readonly string[], scopeWide = true,
): Promise<Record<number, Record<string, string | null>>> {
  const ids = subjects.map((x) => x.id);
  h.invalidate(cycleId, ids);
  await h.prime(cycleId, ids);
  const out: Record<number, Record<string, string | null>> = {};
  for (const subject of subjects) out[subject.id] = await repinOne(s, h, cycleId, subject, axes, scopeWide);
  return out;
}

/** `_result_repin`: each pinned axis a band writer touched takes the band now; a talent pin is worked out again. Returns {kind: band written}. */
export async function resultRepin(s: PinStore, h: RepinHooks, cycleId: number, subject: PinSubject, axes: readonly string[], scopeWide = false): Promise<Record<string, string | null>> {
  h.invalidate(cycleId, [subject.id]);
  return repinOne(s, h, cycleId, subject, axes, scopeWide);
}

async function repinOne(s: PinStore, h: PinHooks, cycleId: number, subject: PinSubject, axes: readonly string[], scopeWide: boolean): Promise<Record<string, string | null>> {
  const sid = subject.id;
  const orgNow = scopeWide ? await s.orgNow(sid) : null;
  const moved = (p: PinOrg): boolean => !!(scopeWide && orgNow && !pinStillPlaced(p, orgNow));
  const fresh: Record<string, string | null> = {}; const wrote: Record<string, string | null> = {};
  for (const kind of axes) {
    const pin = await pinOf(s, cycleId, sid, kind as PinKind);
    if (pin && moved(pin)) continue;
    const tp0 = await pinOf(s, cycleId, sid, 'talent');
    if (!pin && !(tp0 && !moved(tp0))) continue; // nothing of theirs pinned that this axis feeds
    const fr = await h.finalResult(subject, cycleId, kind as 'pm' | 'pot', false, undefined);
    fresh[kind] = fr ? fr.band : null;
    if (!pin) continue;
    const [band, stage] = fr ? [fr.band, fr.stage ?? null] : [null, null];
    const detail = fr ? dumps({ score_valid: validOf(fr) }) : pin.detail;
    if (band !== pin.band || stage !== pin.stage || detail !== pin.detail) {
      await s.updatePin(cycleId, sid, kind as PinKind, band, stage, detail);
      wrote[kind] = band;
    }
  }
  const tp = await pinOf(s, cycleId, sid, 'talent');
  if (!tp || !Object.keys(fresh).length || moved(tp)) return wrote;
  let old: Record<string, unknown>;
  try { const v = JSON.parse(tp.detail || '{}'); old = v; } catch { old = {}; }
  if (old === null || typeof old !== 'object' || Array.isArray(old)) throw Object.assign(new Error('AttributeError'), { name: 'AttributeError' });
  if (old.imported) return wrote; // HR's imported status: no band of ours placed it
  const ax: Record<string, string | null> = {};
  for (const [kind, key] of [['pm', 'perf'], ['pot', 'pot']] as const) {
    const p = await pinOf(s, cycleId, sid, kind);
    if (p) ax[key] = p.band;
    else if (kind in fresh) ax[key] = fresh[kind];
    else ax[key] = (old[key] as string | null | undefined) ?? null;
  }
  const cat = ax.perf && ax.pot ? talentCategory(ax.perf, ax.pot) : null;
  if (!cat) return wrote; // no status can be placed from these bands: the released one stays
  const detail = dumps({ name: cat, slug: SLUG[cat] ?? '', perf: ax.perf, pot: ax.pot });
  if (detail !== tp.detail) {
    await s.updateTalentPin(cycleId, sid, cat, detail);
    wrote.talent = cat;
  }
  return wrote;
}

/** `_pm_release_hold`: the ids whose PM result is released for the cycle. */
export async function pmReleaseHold(s: PinStore, cycleId: number, ids: readonly number[]): Promise<Set<number>> {
  if (!ids.length || !cycleId) return new Set();
  return new Set(await s.releasedPm(cycleId, ids));
}

/** `_pm_calibration_hold`, `released_only` mode (Fill BU result, late BU KPI amendment). The calibrator / HOD / BU / chair sources of the full mode are a later slice (it throws). */
export async function pmCalibrationHold(s: PinStore, cycleId: number, subjects: readonly PinSubject[], releasedOnly = false): Promise<Record<number, string>> {
  const ids = subjects.map((x) => x.id);
  if (!ids.length || !cycleId) return {};
  if (!releasedOnly) throw new Error('_pm_calibration_hold: the full mode is not ported yet');
  const out: Record<number, string> = {};
  for (const i of await pmReleaseHold(s, cycleId, ids)) out[i] = 'their result is released';
  return out;
}

/** `_tb_round_release_hold`: the units (labels) whose Round 2 is waiting, open or due among these people. */
export async function tbRoundReleaseHold(s: PinStore, p: R2Ports, periodId: number, subs: readonly { business_group: string; company: string | null }[]): Promise<string[]> {
  const held = new Map<string, R2Row>();
  for (const r of await s.rounds(periodId)) if (['waiting', 'open', 'due'].includes(roundState(p, r))) held.set(`${r.business_group}\u0000${r.company}`, r);
  if (!held.size) return [];
  const out = new Set<string>();
  for (const x of subs) {
    const co = x.company || '';
    if (held.has(`${x.business_group}\u0000${co}`)) out.add(roundLabel(p, x.business_group, roundGroup(p, periodId, x.business_group, co).lead));
  }
  return [...out].sort();
}
