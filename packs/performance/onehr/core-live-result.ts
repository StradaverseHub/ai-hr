/**
 * Performance Core slice C — the three rules slice B's oracle stood in for, ported from OneHR (app.py at cc994df2):
 *   - the late-pin "still holds" check: `_late_pin_holds` (22716) over `_late_band_decided` (22785) and the provenance of
 *     `_rr_tier_bands` (42679). A late line-manager pin holds while ONE lock it was taken under still stands: same tier,
 *     same locked_at. No record of its locks (or a record that will not parse) keeps it, the safe side.
 *   - the 360 side of the potential result: `effective_band` (22920), `pot_band_places` (22904) and `final_result`'s
 *     potential branch (43110). The 360's own score (`subject_band`) comes in as `raw360`: that engine is a later port.
 *   - the Executive Chairman tier: `chair_on` (13846), `_chair_locks` / `_chair_locked_band` (14420-14450). OFF by
 *     default (ONEHR_CHAIR unset); `_chair_tier_counts` lives in core-bands.ts.
 * Held to scripts/onehr-parity/fixtures/slice-c-cc994df2.json by test/onehr-core-slice-c.test.ts. Pure: the service reads
 * the rows once for the whole population and hands each person's in.
 */
import {
  type Band, type BandSnapshot, type EffectiveBand, type FinalResult, type PmTier, BU_CAME_IN_SKIP, MID_YEAR_SKIP, RESULT_TIER_LABEL,
  latePinRaw, pmEffectiveBand, rrTierBands, scopeKeys, sessionOf,
} from './core-bands';
import { buPanelCall, type BuPart } from './yearend-bu-panel';

const truthy = (v: string | null | undefined): v is string => typeof v === 'string' && v.length > 0;

// ---- The Executive Chairman tier ----------------------------------------------------------------------------------

/** OneHR `chair_on`: ONEHR_CHAIR=1. Off unless the deployment sets it. */
export function chairOn(env: Readonly<Record<string, string | undefined>> = {}): boolean {
  return env.ONEHR_CHAIR === '1';
}

export interface ChairLock { cycleId: string | number; subjectId: string | number; axis: 'pm' | 'pot'; band: Band; lockedAt: string | null }

/** OneHR `_chair_locks` + `_chair_locked_band` (the skip half is core-bands' `chairTierCounts`): the tier's locked band, else null. */
export function chairLockedBand(on: boolean, locks: readonly ChairLock[], cycleId: string | number | null, axis: 'pm' | 'pot', subjectId: string | number): { band: Band; lockedAt: string | null } | null {
  if (!on || cycleId === null || cycleId === '' || cycleId === 0) return null;
  const r = locks.find((l) => String(l.cycleId) === String(cycleId) && l.axis === axis && String(l.subjectId) === String(subjectId));
  return r ? { band: r.band, lockedAt: r.lockedAt } : null;
}

// ---- The late-pin "still holds" check ------------------------------------------------------------------------------

export type LockTier = 'hod' | 'buceo' | 'bgceo' | 'group' | 'chair' | 'super';

/**
 * {tier: locked_at} of every tier above the line manager that decided this person (moved or kept), as
 * `_late_band_decided` reads `_rr_tier_bands`' provenance: lowest first, LOCKED sessions only (a group by its own lock or
 * this person's, a BG CEO's by the business group or this unit), a shared BU panel by its lock, the super tier only where
 * it holds a row (never locked: ''), and the chair where that band counts. The pin itself is never read here.
 */
export function tierLocks(s: BandSnapshot): Partial<Record<LockTier, string>> {
  const keys = scopeKeys(s);
  const out: Partial<Record<LockTier, string>> = {};
  for (const tier of ['hod', 'buceo', 'bgceo', 'group', 'chair', 'super'] as const) {
    if (tier === 'chair') {
      if (!s.cycle.midYear && truthy(s.chairBand)) out.chair = s.chairLockedAt ?? '';
      continue;
    }
    const key = keys[tier];
    if (!key || (s.cycle.midYear && (MID_YEAR_SKIP as readonly PmTier[]).includes(tier))) continue;
    if (tier === 'group' && s.subject.groupMode === 'blend') continue;
    if (tier === 'buceo' && s.subject.buShared) {
      if (s.buPanel) out.buceo = s.buPanel.lockedAt ?? '';
      continue;
    }
    const ses = sessionOf(s, tier, key);
    if (!ses) continue;
    let lockedAt = ses.lockedAt;
    if (!lockedAt && tier === 'group' && s.groupPersonLocked) lockedAt = s.groupPersonLockedAt ?? null;
    if (!lockedAt && tier === 'bgceo') {
      const bl = s.buLocks.find((l) => l.businessGroup === key && l.company === (s.subject.company ?? ''));
      if (bl) lockedAt = bl.lockedAt ?? null;
    }
    if (tier !== 'super' && !lockedAt) continue;
    if (tier === 'super' && !ses.adjustment) continue;
    out[tier] = lockedAt ?? '';
  }
  return out;
}

/** OneHR `_late_pin_holds`: does the pin taken under `locksJson` (late_band_pins.locks) still hold for this person? */
export function latePinHolds(s: BandSnapshot, locksJson: string | null): boolean {
  let taken: unknown = null;
  try {
    taken = locksJson ? JSON.parse(locksJson) : null;
  } catch {
    taken = null;
  }
  if (!taken || typeof taken !== 'object' || Array.isArray(taken) || Object.keys(taken).length === 0) return true;
  const now = tierLocks(s) as Record<string, string>;
  return Object.entries(taken as Record<string, unknown>).some(([t, at]) => t in now && now[t] === at);
}

// ---- The 360 side of the potential result --------------------------------------------------------------------------

/** What the 360 engine gives (OneHR `subject_band`, unpinned): the band and whether enough raters submitted. */
export interface Pot360 { band: Band | null; scoreValid: boolean }
export interface PotInput { hasPotential: boolean; raw360: Pot360 | null }

/**
 * OneHR `effective_band`: the potential band through the LOCKED tiers, highest first, else the 360's band (late pin
 * applied). `ps` is the person's potential-axis snapshot (calibration_sessions, pot_group_locks, the BU lock by cycle,
 * the pot late pin, the chair's pot lock). A cycle with no potential result reads no tier.
 */
export function potEffectiveBand(ps: BandSnapshot, p: PotInput, skipTiers: readonly PmTier[] = []): EffectiveBand {
  const raw = p.raw360?.band ?? null;
  if (!p.hasPotential) return { band: latePinRaw(ps, raw), source: 'raw', note: '' };
  return pmEffectiveBand(ps, raw, skipTiers);
}

/** OneHR `pot_band_places`: a VALID 360's band, or one a leader or admin set; a raw band below its threshold places nothing. */
export function potBandPlaces(eff: EffectiveBand, scoreValid: boolean): Band | null {
  if (!truthy(eff.band)) return null;
  return scoreValid || eff.source !== 'raw' ? eff.band : null;
}

/** OneHR `final_result(kind='pot')` with no pin: the band, whether it is final, its stage, and the 360's validity. */
export function potLiveResult(ps: BandSnapshot, p: PotInput): FinalResult | null {
  const eff = potEffectiveBand(ps, p);
  const valid = Boolean(p.raw360?.scoreValid);
  const raw = eff.source === 'raw' && valid ? eff.band : null;
  if (!truthy(eff.band) || !potBandPlaces(eff, valid)) return null;
  const bands = rrTierBands(ps, raw);
  const done = (['hod', 'buceo', 'bgceo', 'group', 'chair', 'super'] as const).filter((t) => bands[t] !== null);
  if (ps.cycle.midYear) {
    const final = done.some((t) => t === 'hod' || t === 'super') || (!ps.subject.hodHasRole && truthy(raw));
    return { band: eff.band, final, stage: final ? 'Final' : 'HOD review not submitted yet', scoreValid: valid };
  }
  const final = done.some((t) => t === 'bgceo' || t === 'group' || t === 'chair' || t === 'super');
  const last = done[done.length - 1];
  const stage = final ? 'Final' : last ? `${RESULT_TIER_LABEL[last]} locked — BG CEO still to lock` : 'Not calibrated yet';
  return { band: eff.band, final, stage, scoreValid: valid };
}

// ---- One population's snapshots from one batched read ---------------------------------------------------------------

type Id = string | number;
type Axis = 'pm' | 'pot';
/** The rows the service reads ONCE for a population and a cycle (one query a table, never a query a person). */
export interface LiveRows {
  cycle: { id: Id; midYear: boolean; hasPotential: boolean };
  people: readonly { id: Id; businessGroup: string | null; company: string | null; hodId: Id | null; buScopeKey: string | null; buShared: boolean; hodHasRole: boolean }[];
  groups: readonly { subjectId: Id; groupId: Id; mode: string | null }[];
  releases: readonly { subjectId: Id; kind: Axis }[];
  pins: readonly { subjectId: Id; kind: Axis; band: Band | null; stage: string | null; detail: string | null }[];
  sessions: readonly { axis: Axis; id: Id; tier: Exclude<PmTier, 'chair'>; scopeKey: string; businessGroup?: string; lockedAt: string | null }[];
  adjustments: readonly { axis: Axis; sessionId: Id; subjectId: Id; band: Band | null; justification: string | null }[];
  groupLocks: readonly { axis: Axis; groupId: Id; subjectId: Id; lockedAt: string | null }[];
  buLocks: readonly { axis: Axis; businessGroup: string; company: string; lockedAt: string | null }[];
  latePins: readonly { subjectId: Id; axis: Axis; band: Band | null; locks: string | null }[];
  lmOverall: readonly { subjectId: Id; label: Band | null }[];
  chairLocks: readonly ChairLock[];
  /** The loaded overalls, when `lmOverall` holds a caller's own: a late pin's lock check reads these. */
  holdsOverall?: readonly { subjectId: Id; label: Band | null }[];
  buPanels: readonly { subjectId: Id; axis: Axis; band: Band; note: string | null; lockedAt: string | null }[];
  pot360: readonly { subjectId: Id; band: Band | null; scoreValid: boolean }[];
  /** A shared person's calibrator parts (`loadBuPanels`); given, the panel is worked out here, `buPanels` is not read,
   *  and every shared person in `people` must have an entry on BOTH axes (`liveSnapshots` throws otherwise). */
  buParts?: readonly { subjectId: Id; axis: Axis; parts: readonly BuPart[] }[];
}
export interface LivePerson { pm: BandSnapshot; pot: BandSnapshot; potInput: PotInput }

const k = (v: Id | null | undefined) => (v === null || v === undefined ? '' : String(v));
function by<T>(rows: readonly T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) { const x = key(r); const a = m.get(x); if (a) a.push(r); else m.set(x, [r]); }
  return m;
}

/**
 * Each person's live snapshots on both axes, with the three ports applied: the late pin's `holds` worked out by
 * `latePinHolds` (never a flag), the potential's live result by `potLiveResult`, and the chair's band only while
 * `chairIsOn`. Linear in the rows: everything is indexed once.
 */
export function liveSnapshots(rows: LiveRows, chairIsOn: boolean): Map<string, LivePerson> {
  const grp = new Map(rows.groups.map((g) => [k(g.subjectId), g]));
  const rel = by(rows.releases, (r) => k(r.subjectId));
  const pin = by(rows.pins, (r) => k(r.subjectId));
  const adj = by(rows.adjustments, (r) => `${r.axis}|${k(r.sessionId)}|${k(r.subjectId)}`);
  const glock = by(rows.groupLocks, (r) => `${r.axis}|${k(r.groupId)}|${k(r.subjectId)}`);
  const late = by(rows.latePins, (r) => `${r.axis}|${k(r.subjectId)}`);
  const lm = new Map(rows.lmOverall.map((r) => [k(r.subjectId), r.label]));
  const loaded = rows.holdsOverall ? new Map(rows.holdsOverall.map((r) => [k(r.subjectId), r.label])) : lm;
  const panel = by(rows.buPanels, (r) => `${r.axis}|${k(r.subjectId)}`);
  const parts = new Map((rows.buParts ?? []).map((r) => [`${r.axis}|${k(r.subjectId)}`, r.parts]));
  const p360 = new Map(rows.pot360.map((r) => [k(r.subjectId), r]));
  const out = new Map<string, LivePerson>();
  for (const u of rows.people) {
    const id = k(u.id);
    const g = grp.get(id);
    const pins = Object.fromEntries((pin.get(id) ?? []).map((p) => [p.kind, { band: p.band, stage: p.stage, detail: p.detail }]));
    const released = Object.fromEntries((rel.get(id) ?? []).map((r) => [r.kind, true]));
    const axis = (ax: Axis): BandSnapshot => {
      const gl = g ? glock.get(`${ax}|${k(g.groupId)}|${id}`)?.[0] : undefined;
      const lp = late.get(`${ax}|${id}`)?.[0];
      const pa = panel.get(`${ax}|${id}`)?.[0];
      const chair = chairLockedBand(chairIsOn, rows.chairLocks, rows.cycle.id, ax, u.id);
      const s: BandSnapshot = {
        cycle: { midYear: rows.cycle.midYear },
        subject: { id: u.id, businessGroup: u.businessGroup, company: u.company, hodId: u.hodId, buScopeKey: u.buScopeKey, buShared: u.buShared, groupId: g ? g.groupId : null, groupMode: g?.mode ?? 'own', hodHasRole: u.hodHasRole },
        released, pins,
        // a unit's session is its own business group's; '' is not split
        sessions: rows.sessions.filter((x) => x.axis === ax && (x.tier !== 'buceo' || !x.businessGroup || x.businessGroup === u.businessGroup)).map((x) => {
          const a = adj.get(`${ax}|${k(x.id)}|${id}`)?.[0];
          return { tier: x.tier, scopeKey: x.scopeKey, lockedAt: x.lockedAt, adjustment: a ? { band: a.band, justification: a.justification } : null };
        }),
        groupPersonLocked: Boolean(gl), groupPersonLockedAt: gl?.lockedAt ?? null,
        buLocks: rows.buLocks.filter((l) => l.axis === ax).map((l) => ({ businessGroup: l.businessGroup, company: l.company, lockedAt: l.lockedAt })),
        latePin: null,
        lmOverall: ax === 'pm' ? lm.get(id) ?? null : null,
        chairBand: chair?.band ?? null, chairLockedAt: chair?.lockedAt ?? null,
        buPanel: pa && !rows.buParts ? { band: pa.band, note: pa.note, lockedAt: pa.lockedAt } : null,
      };
      const own = parts.get(`${ax}|${id}`);
      const raw360 = p360.get(id)?.band ?? null;
      // the raw band of this axis, as OneHR reads it for the panel and the late pin
      const raw = ax === 'pm' ? s.lmOverall : raw360;
      if (rows.buParts && u.buShared && !own) throw new Error(`buParts has no ${ax} entry for shared person ${id}`);
      if (own) {
        s.bu = { call: (cameIn) => buPanelCall(own, ax, () => cameIn), fallbackRaw: ax === 'pm' ? null : raw360 };
      }
      // the pin holds only while a lock it was taken under stands, worked out without the pin (OneHR's recursion guard)
      if (lp) {
        // OneHR reads this check over the loaded overall, never a caller's: swap it in, then put the caller's back
        const callers = s.lmOverall;
        if (ax === 'pm') s.lmOverall = loaded.get(id) ?? null;
        {
          const raw = ax === 'pm' ? s.lmOverall : raw360;
          // whether the panel decided this person, and when, is read without the pin too
          if (s.bu) { const held = rrTierBands(s, raw).buceo; s.buPanel = held ? s.bu.call(held) : null; }
          s.latePin = { band: lp.band, holds: latePinHolds(s, lp.locks) };
        }
        s.lmOverall = callers;
      }
      if (s.bu) s.buPanel = s.bu.call(pmEffectiveBand(s, raw, BU_CAME_IN_SKIP).band);
      return s;
    };
    const pm = axis('pm');
    const pot = axis('pot');
    const r = p360.get(id);
    const potInput: PotInput = { hasPotential: rows.cycle.hasPotential, raw360: r ? { band: r.band, scoreValid: r.scoreValid } : null };
    pm.potLive = potLiveResult(pot, potInput);
    out.set(id, { pm, pot, potInput });
  }
  return out;
}
