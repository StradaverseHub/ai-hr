/**
 * Performance Core slice B — the release-aware band reader.
 *
 * A TypeScript port, argument for argument, of OneHR's (app.py at cc994df2):
 *   - `released_final_band` (43279): the FINAL band a person may see, only once released, else null;
 *   - `final_result` (43110): a released result is frozen in its pin; otherwise the live band, its final flag and stage;
 *   - `pm_effective_band` (42562): the locked-tier walk, highest authority first
 *       super -> chair -> group -> bgceo -> buceo -> hod -> the line manager's approved band (raw);
 *   - `_rr_tier_bands` (42679): the cumulative tier record that decides "final" and the stage words;
 *   - `talent_chain_pick` and the chain under it (`talent_box_rows`): this scope's own move, the locked tiers, the line
 *     manager's approved rating, the person's own entry once every line is submitted, else a default (UA for performance,
 *     `pot_default_band` for potential) that is shown but NEVER stored.
 * Held to scripts/onehr-parity/fixtures/slice-b-cc994df2.json by test/onehr-core-slice-b.test.ts.
 *
 * The reader is pure: the service reads one person's snapshot (one batched query over the population, never a query a
 * person) and hands it in. It never computes a KPI total: `lmOverall` is the server's approved overall (P1 scorers).
 * Past talent status is never read here: `talent` is not a kind this reader serves.
 */

export type Band = string;
export type ResultKind = 'pm' | 'pot';
export type PmTier = 'super' | 'chair' | 'group' | 'bgceo' | 'buceo' | 'hod';
export type BandSource = PmTier | 'top' | 'raw';

/** OneHR `_MY_SKIP_TIERS`: a Mid-Year stops at the HOD. */
export const MID_YEAR_SKIP: readonly PmTier[] = ['group', 'bgceo', 'buceo', 'chair'];
/** OneHR `PM_SUPER_SCOPE_KEY`, `CHAIR_SOURCE`. */
export const SUPER_SCOPE_KEY = '*';
export const CHAIR_SOURCE = 'top';
/** OneHR `_RESULT_TIER_LABEL`. */
export const RESULT_TIER_LABEL: Readonly<Record<string, string>> = {
  hod: 'HOD', buceo: 'BU CEO', bgceo: 'BG CEO', group: 'Group', top: 'Group', super: 'Super Admin',
};
/** OneHR `_RR_PM_TIERS` with the chair tier placed before super, as `_rr_tier_bands` and `final_result` order them. */
const RECORD_TIERS = ['hod', 'buceo', 'bgceo', 'group', 'chair', 'super'] as const;

export interface CalibrationSession {
  tier: Exclude<PmTier, 'chair'>;
  scopeKey: string;
  lockedAt: string | null;
  /** This person's adjustment in the session (pm_calibration_adjustments), or null when the session holds no row for them. */
  adjustment: { band: Band | null; justification: string | null } | null;
}

/** One person, one cycle: everything the reader needs, read once by the service. */
export interface BandSnapshot {
  cycle: { midYear: boolean };
  subject: {
    id: number | string; businessGroup: string | null; company: string | null; hodId: number | string | null;
    /** OneHR `bu_scope_key`: their (first) calibrator's 'grp:<id>', else their unit. */
    buScopeKey: string | null;
    /** OneHR `bu_shared`: several calibrators, their bands weighted (`bu_panel_call`). */
    buShared: boolean;
    groupId: number | string | null; groupMode: string | null;
    /** OneHR `hod_has_role` of their HOD (core-seats.ts), read only by the Mid-Year final rule. */
    hodHasRole: boolean;
  };
  /** OneHR result_releases (release 2, to the person) by kind. */
  released: Readonly<Partial<Record<ResultKind, boolean>>>;
  /** OneHR result_pins: frozen at the first release of the part. */
  pins: Readonly<Partial<Record<ResultKind, { band: Band | null; stage: string | null; detail: string | null }>>>;
  sessions: readonly CalibrationSession[];
  /** pm_group_locks (pot_group_locks on the potential axis): this person locked one by one in their calibration group. */
  groupPersonLocked: boolean;
  /** That person lock's locked_at, read only by the late-pin check (core-live-result.ts `tierLocks`). */
  groupPersonLockedAt?: string | null;
  /** talent_box_bu_locks rows of the period: a BG CEO box locked one business unit at a time. */
  buLocks: readonly { businessGroup: string; company: string; lockedAt?: string | null }[];
  /** late_band_pins for the pm axis; `holds` is OneHR `_late_pin_holds` (a lock it was taken under still stands). */
  latePin: { band: Band | null; holds: boolean } | null;
  /** The line manager's approved overall label (OneHR `pm_final_overalls`), computed by the server, never the page. */
  lmOverall: Band | null;
  /** The Executive Chairman's locked band (core-live-result.ts `chairLockedBand`: null unless the flag is on). */
  chairBand: Band | null;
  /** chair_locks.locked_at of that band, read only by the late-pin check. */
  chairLockedAt?: string | null;
  /** `bu_panel_call`'s weighted call where buShared. */
  buPanel: BuCall | null;
  /**
   * The shared panel worked out per question, as OneHR `bu_panel_call`: a locked calibrator who kept counts as "the band as
   * it came in", which differs by caller. `fallbackRaw` is the raw band `_bu_came_in` reads when the running band is empty.
   * Given, it replaces `buPanel` in pmEffectiveBand and rrTierBands.
   */
  bu?: { call(cameIn: Band | null): BuCall | null; fallbackRaw: Band | null };
  /** The potential side's live result (core-live-result.ts `potLiveResult`); used only for kind 'pot' with no pin. */
  potLive?: FinalResult | null;
}

export interface BuCall { band: Band; note: string | null; lockedAt?: string | null }
/** OneHR `_bu_came_in`: "the band as it came in" reads no BU, BG, group or super tier. */
export const BU_CAME_IN_SKIP: readonly PmTier[] = ['super', 'group', 'bgceo', 'buceo'];
export interface EffectiveBand { band: Band | null; source: BandSource; note: string }
export interface FinalResult { band: Band; final: boolean; stage: string; scoreValid: boolean }

const truthy = (v: string | null | undefined): v is string => typeof v === 'string' && v.length > 0;

/** OneHR `_late_pin_raw` + `_late_band_pin`: the band a late pass pinned while it holds ('' is filled by the raw band). */
export function latePinRaw(s: BandSnapshot, raw: Band | null): Band | null {
  const pin = s.latePin && s.latePin.holds ? s.latePin.band : null;
  return truthy(pin) ? pin : raw;
}

export function scopeKeys(s: BandSnapshot): Record<Exclude<PmTier, 'chair'>, string | null> {
  const u = s.subject;
  return {
    super: SUPER_SCOPE_KEY,
    group: u.groupId != null && String(u.groupId) !== '0' ? String(u.groupId) : null,
    bgceo: truthy(u.businessGroup) ? u.businessGroup : null,
    buceo: truthy(u.buScopeKey) ? u.buScopeKey : null,
    hod: u.hodId != null && String(u.hodId) !== '0' ? String(u.hodId) : null,
  };
}

export function sessionOf(s: BandSnapshot, tier: CalibrationSession['tier'], key: string): CalibrationSession | undefined {
  return s.sessions.find((x) => x.tier === tier && x.scopeKey === key);
}

/** Does this tier's session count for the person (OneHR's lock rule per tier)? */
function counts(s: BandSnapshot, ses: CalibrationSession): boolean {
  if (ses.tier === 'super') return true; // never locked, always wins
  if (ses.lockedAt) return true;
  if (ses.tier === 'group') return s.groupPersonLocked;
  if (ses.tier === 'bgceo') return s.buLocks.some((l) => l.businessGroup === ses.scopeKey && l.company === (s.subject.company ?? ''));
  return false;
}

/** OneHR `_chair_tier_counts` (app.py 14417): the chair tier takes part only for the whole cascade or a caller that skips
 * nothing but the super admin's tier (a Mid-Year skips it). The flag half (`chair_on`) is the service's: chairBand is null
 * while ONEHR_CHAIR is off. */
export function chairTierCounts(skip: ReadonlySet<PmTier>): boolean {
  return ![...skip].some((t) => t !== 'super');
}

/** OneHR `pm_effective_band`: the highest LOCKED tier's move for this person, else the raw (line manager's) band. */
export function pmEffectiveBand(s: BandSnapshot, rawBand: Band | null, skipTiers: readonly PmTier[] = []): EffectiveBand {
  const raw = latePinRaw(s, rawBand);
  const skip = new Set<PmTier>(s.cycle.midYear ? [...skipTiers, ...MID_YEAR_SKIP] : skipTiers);
  const keys = scopeKeys(s);
  for (const tier of ['super', 'chair', 'group', 'bgceo', 'buceo', 'hod'] as const) {
    if (tier === 'chair') {
      const cb = chairTierCounts(skip) ? s.chairBand : null;
      if (truthy(cb)) return { band: cb, source: CHAIR_SOURCE, note: '' };
      continue;
    }
    const key = keys[tier];
    if (!key || skip.has(tier)) continue;
    if (tier === 'group' && s.subject.groupMode === 'blend') continue; // a blend only suggests
    if (tier === 'buceo' && s.subject.buShared) {
      // came_in is this caller's pin-resolved band through the tiers under the BU CEO (the skip ends the recursion)
      const sh = s.bu ? s.bu.call(pmEffectiveBand(s, rawBand, BU_CAME_IN_SKIP).band) : s.buPanel;
      if (sh) return { band: sh.band, source: 'buceo', note: sh.note ?? '' };
      continue;
    }
    const ses = sessionOf(s, tier, key);
    if (ses && ses.adjustment && counts(s, ses)) return { band: ses.adjustment.band, source: tier, note: ses.adjustment.justification ?? '' };
  }
  return { band: raw, source: 'raw', note: '' };
}

/** OneHR `_rr_tier_bands` (pm axis): {tier: the band AFTER that tier, or null when it has not locked}, lowest first. */
export function rrTierBands(s: BandSnapshot, rawBand: Band | null): Record<(typeof RECORD_TIERS)[number], Band | null> {
  const keys = scopeKeys(s);
  let cur = latePinRaw(s, rawBand);
  const bands = { hod: null, buceo: null, bgceo: null, group: null, chair: null, super: null } as Record<(typeof RECORD_TIERS)[number], Band | null>;
  for (const tier of RECORD_TIERS) {
    if (tier === 'chair') {
      const cb = s.cycle.midYear ? null : s.chairBand;
      if (truthy(cb)) cur = bands.chair = cb;
      continue;
    }
    const key = keys[tier];
    if (!key || (s.cycle.midYear && (MID_YEAR_SKIP as readonly string[]).includes(tier))) continue;
    const ses = sessionOf(s, tier, key);
    if (tier === 'group' && s.subject.groupMode === 'blend') continue;
    if (tier === 'buceo' && s.subject.buShared) {
      // `_rr_tier_bands` passes the RUNNING band as came_in; only an empty one falls back to `_bu_came_in` on no raw band
      const sh = s.bu ? s.bu.call(cur ?? pmEffectiveBand(s, s.bu.fallbackRaw, BU_CAME_IN_SKIP).band) : s.buPanel;
      if (sh) cur = bands.buceo = sh.band;
      continue;
    }
    if (!ses || !counts(s, ses)) continue;
    if (tier === 'super' && !ses.adjustment) continue;
    if (ses.adjustment) cur = ses.adjustment.band;
    bands[tier] = cur;
  }
  return bands;
}

function pinScoreValid(detail: string | null): boolean {
  try {
    const d: unknown = JSON.parse(detail || '{}');
    if (d && typeof d === 'object' && 'score_valid' in d) return Boolean((d as { score_valid: unknown }).score_valid);
    return true;
  } catch {
    return true;
  }
}

/** OneHR `final_result`: one person's FINAL result on one axis, or null when there is no band at all. */
export function finalResult(s: BandSnapshot, kind: ResultKind): FinalResult | null {
  const pin = s.pins[kind];
  if (pin) {
    if (!truthy(pin.band)) return null;
    const stage = truthy(pin.stage) ? pin.stage : 'Final';
    return { band: pin.band, final: stage === 'Final', stage, scoreValid: pinScoreValid(pin.detail) };
  }
  if (kind !== 'pm') return s.potLive ?? null;
  const raw = s.lmOverall;
  const band = pmEffectiveBand(s, raw).band;
  if (!truthy(band)) return null;
  const bands = rrTierBands(s, raw);
  const done = RECORD_TIERS.filter((t) => bands[t] !== null);
  if (s.cycle.midYear) {
    const final = done.some((t) => t === 'hod' || t === 'super') || (!s.subject.hodHasRole && truthy(raw));
    const stage = final ? 'Final' : truthy(raw) ? 'Line manager approved — HOD review not submitted yet' : 'HOD review not submitted yet';
    return { band, final, stage, scoreValid: true };
  }
  const final = done.some((t) => t === 'bgceo' || t === 'group' || t === 'chair' || t === 'super');
  const last = done[done.length - 1];
  const stage = final ? 'Final' : last ? `${RESULT_TIER_LABEL[last]} locked — BG CEO still to lock`
    : truthy(raw) ? 'Line manager approved — not calibrated yet' : 'Not calibrated yet';
  return { band, final, stage, scoreValid: true };
}

/** OneHR `released_final_band`: the FINAL band the person may see, only once it is released to them, else null. */
export function releasedFinalBand(s: BandSnapshot, kind: ResultKind): Band | null {
  if (!s.released[kind]) return null;
  return finalResult(s, kind)?.band ?? null;
}

// ---- The chain under the box (OneHR `talent_box_rows`, `talent_chain_pick`, `pot_default_band`) ----------------------

/** OneHR `talent_chain_pick`: the first step with a band, highest authority first; the default (source 'default') when none. */
export function talentChainPick(steps: readonly (readonly [string, Band | null | undefined])[], fallback: Band): [Band, string] {
  for (const [src, band] of steps) if (truthy(band)) return [band, src];
  return [fallback, 'default'];
}

/**
 * The performance axis, as `talent_box_rows` builds it: this scope's own move; the locked tiers (pmEffectiveBand, raw
 * skipped); the line manager's approved rating; the person's own entry once every line has a submitted result
 * (`ownEntry` is null until then: never a partial figure); else 'UA', shown but never stored.
 */
export function performanceChain(input: { ownMove: { source: string; band: Band | null } | null; effective: EffectiveBand; lm: Band | null; ownEntry: Band | null }): [Band, string] {
  const e = input.effective;
  return talentChainPick([
    [input.ownMove?.source ?? 'scope', input.ownMove?.band ?? null],
    [e.source, e.source !== 'raw' ? e.band : null],
    ['lm', input.lm],
    ['self', input.ownEntry],
  ], 'UA');
}

/** OneHR `POT_DEFAULT_BAND`, `POT_DEFAULT_BAND_NEW`, `pot_default_band`: Low; Mid (or the set starting potential) for the newly confirmed. */
export const POT_DEFAULT_BAND = 'Low';
export const POT_DEFAULT_BAND_NEW = 'Mid';
export function potDefaultBand(newlyConfirmed: { ids: ReadonlySet<number | string>; pot: Readonly<Record<string, Band>> }, subjectId: number | string): Band {
  if (!newlyConfirmed.ids.has(subjectId)) return POT_DEFAULT_BAND;
  return newlyConfirmed.pot[String(subjectId)] || POT_DEFAULT_BAND_NEW;
}
