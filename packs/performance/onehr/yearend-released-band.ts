// The one reader of a calibrated band. OneHR `released_final_band`, `_pm_calib_incoming_fn`, `_pot_calib_scope`'s
// `band_fn` and the shown-band part of `_pm_calib_view` / `_pot_calib_rows`.
//
// Three questions, each with one answer here. Never read an adjustment's band anywhere else:
//   releasedBands   what the PERSON may see: the final band, only once it is released to them.
//   cameInBand      what one scope was handed: the band before this scope's own move.
//   shownBand       what one scope's table and Talent Box show now, and where it comes from.
//
// A default (UA, or Low / Mid on potential) is shown and never stored: `isDefault` says so, and no writer may take it
// as a decision. The rows must come from `loadLiveRows`, on the calculation login (db/yearend-calc.ts).
import type { Tx } from '../../../db/client';
import {
  performanceChain, pmEffectiveBand, potDefaultBand, scopeKeys, sessionOf, talentChainPick,
  type Band, type BandSnapshot, type EffectiveBand, type PmTier,
} from './core-bands';
import { leaderSeesFinal, type LeaderRelation } from './core-permissions';
import { chairOn, liveSnapshots, potBandPlaces, potEffectiveBand, type LivePerson } from './core-live-result';
import { createYearendFinalResults } from './yearend-final-result';
import { loadLiveRows, type LiveLoaderDeps } from './yearend-live-loader';
import type { YearendReleaseStore } from './yearend-release-store';

export type CalibAxis = 'pm' | 'pot';
/** The tiers that sit at a calibration table. A calibration group inside a unit is `buceo` with its own scope key. */
export type CalibTier = 'hod' | 'buceo' | 'group' | 'bgceo';

export interface NewlyConfirmed { ids: ReadonlySet<number | string>; pot: Readonly<Record<string, Band>> }

export interface ScopedBandFacts {
  /** The person's own entry, worked out by the server, and only once every line has a submitted result. */
  ownEntry: Band | null;
  newlyConfirmed: NewlyConfirmed;
  /** OneHR `_pot_review_final`: a valid 360 AND the competency approved (or none assigned). Read by the HOD's potential only. */
  potReviewFinal: boolean;
}

export interface ScopedBand {
  cameIn: Band | null;
  cameInFrom: string;
  cameInNote: string;
  /** This scope's own saved move, if any. */
  own: Band | null;
  shown: Band;
  shownFrom: string;
  /** Shown only because nothing came up: never stored, and still waiting for a decision. */
  isDefault: boolean;
}

const RAW = (band: Band | null): EffectiveBand => ({ band, source: 'raw', note: '' });

/** The tiers a scope never inherits from: a call made above it, later, is not what it was handed. */
function skippedAbove(tier: CalibTier): readonly PmTier[] {
  if (tier === 'bgceo') return ['bgceo'];
  if (tier === 'buceo') return ['bgceo', 'group'];
  return [];
}

/** The band this scope was handed. The HOD gets the manager's approved rating (or the raw 360) as it is. */
export function cameInBand(person: LivePerson, axis: CalibAxis, tier: CalibTier, facts: Pick<ScopedBandFacts, 'potReviewFinal'>): EffectiveBand {
  if (axis === 'pm') {
    if (tier === 'hod' || tier === 'group') return RAW(person.pm.lmOverall);
    return pmEffectiveBand(person.pm, person.pm.lmOverall, skippedAbove(tier));
  }
  if (tier === 'hod') return RAW(facts.potReviewFinal && person.potInput.raw360?.scoreValid ? person.potInput.raw360.band : null);
  return potEffectiveBand(person.pot, person.potInput, skippedAbove(tier));
}

/** This scope's own saved move. `scopeKey` is the session's own key, not one guessed from the person. */
export function ownMove(snapshot: BandSnapshot, tier: CalibTier, scopeKey: string): Band | null {
  return sessionOf(snapshot, tier, scopeKey)?.adjustment?.band ?? null;
}

/** The band a scope's table and box show: its own move, then what came up, then the manager's, then the person's own
 *  entry, then the default. */
export function shownBand(person: LivePerson, axis: CalibAxis, tier: CalibTier, scopeKey: string, facts: ScopedBandFacts): ScopedBand {
  const came = cameInBand(person, axis, tier, facts);
  const own = ownMove(axis === 'pm' ? person.pm : person.pot, tier, scopeKey);
  let shown: Band; let shownFrom: string; let cameIn = came.band;
  if (axis === 'pm') {
    [shown, shownFrom] = performanceChain({ ownMove: { source: tier, band: own }, effective: came, lm: person.pm.lmOverall, ownEntry: facts.ownEntry });
  } else {
    // A raw 360 band under its threshold places nobody: it is not a band that came up.
    cameIn = potBandPlaces(came, Boolean(person.potInput.raw360?.scoreValid));
    [shown, shownFrom] = talentChainPick([[tier, own], [came.source, cameIn]], potDefaultBand(facts.newlyConfirmed, person.pot.subject.id));
  }
  return { cameIn, cameInFrom: came.source, cameInNote: came.note, own, shown, shownFrom, isDefault: shownFrom === 'default' };
}

/** The scope key a person falls under at each tier, for finding which session is theirs. */
export { scopeKeys };

/** Everyone in a scope, in one batch: the query count does not grow with the number of people. */
export async function scopedBands(
  tx: Tx, tenantId: string, deps: LiveLoaderDeps,
  scope: { cycleId: number; axis: CalibAxis; tier: CalibTier; scopeKey: string; subjectIds: readonly number[] },
  factsOf: (subjectId: number) => ScopedBandFacts,
): Promise<Map<number, ScopedBand>> {
  const out = new Map<number, ScopedBand>();
  if (!scope.subjectIds.length) return out;
  const live = liveSnapshots(await loadLiveRows(tx, tenantId, scope.cycleId, scope.subjectIds, deps), chairOn(deps.env));
  for (const id of scope.subjectIds) {
    const person = live.get(String(id));
    if (person) out.set(id, shownBand(person, scope.axis, scope.tier, scope.scopeKey, factsOf(id)));
  }
  return out;
}

/** OneHR `released_final_band` and `leader_sees_final`, for many people at once. `audience` is 'person' (what each person
 *  may see of their own: release 2) or the reader's relation to each subject (what that leader may see: release 1; a BG CEO,
 *  Group Chief or admin at once). A subject with no relation is nobody to this reader: never put the reader's own id in the
 *  map. Someone not released to this audience is absent, never present with an empty band, so a caller cannot print
 *  "no band" for a result that is only waiting. */
export async function releasedBands(
  tx: Tx, tenantId: string, deps: LiveLoaderDeps,
  store: Pick<YearendReleaseStore, 'pin' | 'wrotePins' | 'talentReleaseWrites' | 'resultReleases' | 'leaderReleasedIds'>,
  cycleId: number, axis: CalibAxis, subjectIds: readonly number[],
  audience: 'person' | ReadonlyMap<number, LeaderRelation> = 'person',
): Promise<Map<number, Band>> {
  const out = new Map<number, Band>();
  let may: (id: number) => boolean;
  if (audience === 'person') {
    const released = new Set((await store.resultReleases(cycleId, axis)).map((stamp) => Number(stamp.subject_id)));
    may = (id) => released.has(id);
  } else {
    const released = new Set((await store.leaderReleasedIds(axis, cycleId)).map(Number));
    may = (id) => leaderSeesFinal(audience.get(id) ?? null, axis, released.has(id));
  }
  const ids = [...new Set(subjectIds)].filter(may);
  if (!ids.length) return out;
  const results = createYearendFinalResults(tx, tenantId, deps, store);
  await results.prime(cycleId, ids);
  for (const id of ids) {
    const band = (await results.finalResult({ id }, cycleId, axis, true, undefined))?.band;
    if (band) out.set(id, band);
  }
  return out;
}
