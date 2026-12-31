// The BU CEO's Grade H review: the rules with no database in them. One unit at a time, both parts together.
import { opensLater, STAGE_BANDS, type HodStage, type HodStored } from './gradeh-hod-model';
import { GRADEH_DEFAULT_BAND, gradehSetting, gradehTalentLabel } from './gradeh-model';
import { tbRatioEntry, tbStatusFull, tbStatusFullWords } from './yearend-tbox-enforce-model';
import { ratioScopesFrom, ratioSettingsFor } from './yearend-tbox-limits-model';

export type BuBand = {
  lm: string | null; hod: string | null; bu: string | null; moved: boolean; remark: string | null;
  /** The head of department has not submitted this part: a band of theirs shown here is a move they may still change. */
  hodOpen: boolean;
  /** The super admin's final band, or null. It counts over every other, and holds both parts. */
  final: string | null;
  /** The latest move at the BU CEO's level was the super admin's. */
  byGroup: boolean;
};
export type BuPerson = {
  /** The BU CEO's own record: it counts like anyone's, and they never move it. */
  self: boolean;
  employmentId: string; name: string; department: string | null; route: 'A' | 'B'; perfRating: number | null; potScore: number | null;
  /** Their head of department still has a part to submit. */
  waiting: boolean; bands: Record<HodStage, BuBand>;
};
/** What app.onehr_gradeh_bu_review gives. */
export type BuStored = {
  units: { companyId: string; name: string }[]; companyId: string; groupId: string; name: string; signedAt: string | null;
  openHods: string[]; people: BuPerson[]; unitCurve: HodStored['unitCurve'];
};
export type BuPair = Record<HodStage, string>;
/** Rated on paper: in the curve and the ratio, moved beside the recorded result, never signed off or counted as submitted here. */
export type BuOffline = { employmentId: string; name: string; department: string | null; perf: string; pot: string; self: boolean; moved: string[]; final: boolean; remarks: Partial<Record<'pot' | 'perf', string | null>>; by_group: string[] };

/** The BU level's band, the default included: it is what sign-off keeps. */
export const buBand = (p: BuPerson, axis: HodStage): string =>
  p.bands[axis].bu ?? p.bands[axis].hod ?? p.bands[axis].lm ?? GRADEH_DEFAULT_BAND[axis];
export const buPair = (p: BuPerson): BuPair => ({ pot: buBand(p, 'pot'), perf: buBand(p, 'perf') });
/** The bands the page shows and the ratio counts: the super admin's final band where there is one. */
export const buShown = (p: BuPerson): BuPair => ({ pot: p.bands.pot.final ?? buBand(p, 'pot'), perf: p.bands.perf.final ?? buBand(p, 'perf') });
export const buFinal = (p: BuPerson): boolean => p.bands.pot.final !== null || p.bands.perf.final !== null;
export const talentOf = (pair: BuPair): string => gradehTalentLabel(pair.perf, pair.pot);

export function buEarlyShut(fallbackAt: string, unit: BuStored, now: Date): string | null {
  const done = unit.people.filter((p) => !p.waiting).length, total = unit.people.length;
  return opensLater(fallbackAt, done, total, `every HOD in ${unit.name} has submitted: ${done} of ${total} people done.`, now);
}

/** The unit's Grade H ratio, with its own settings and its own count. Null while the setting is off. */
export function buRatio(unit: BuStored, offline: readonly BuOffline[], stored: ReadonlyMap<string, string>, cycleId: string) {
  return pairsRatio(unit, [...unit.people.map(buShown), ...offline], stored, cycleId);
}

/** The same ratio from the unit's pairs of bands, final bands included. */
export function pairsRatio(unit: Pick<BuStored, 'companyId' | 'groupId' | 'name' | 'unitCurve'>, pairs: readonly BuPair[], stored: ReadonlyMap<string, string>, cycleId: string) {
  const limits = ratioSettingsFor(ratioScopesFrom([...stored].map(([key, value]) => ({ key, value })), 'gradeh'), unit.groupId, unit.companyId);
  const total = pairs.length;
  if (!limits.on || !total) return null;
  const curve = gradehSetting('gradeh_perf_curve_mode', stored, cycleId) === 'pat' ? unit.unitCurve : 'normal';
  const counts: Record<string, number> = {};
  for (const pair of pairs) {
    const status = talentOf(pair);
    counts[status] = (counts[status] ?? 0) + 1;
  }
  const over = (status: string) => tbStatusFull(status, counts, total, curve, limits);
  return {
    over,
    entry: tbRatioEntry(unit.companyId, unit.name, counts, total, curve, limits),
    /** Why a move into this status is refused, or null. */
    full: (status: string) => {
      const full = over(status);
      return full && tbStatusFullWords(full);
    },
  };
}
export type BuRatio = ReturnType<typeof buRatio>;

/** The super admin's warning for a move into a full talent status: it still goes through. */
export function buFullWarning(now: BuPair, next: BuPair, ratio: BuRatio): string | null {
  const status = talentOf(next), full = status === talentOf(now) ? null : ratio?.over(status);
  if (!full) return null;
  const st = ratio?.entry.statuses.find((s) => s.cat === status);
  const figure = st?.target != null ? `${full.n} of ${st.target} ±${st.allow}` : `${full.n}, max ${full.max}`;
  return `${status} is ${full.n > full.max ? 'over' : 'at the top of'} its ratio (${figure}). You can still move: the unit stays off the ratio, and sign-off waits for it.`;
}

const FINAL_SET = "Group People set this person's final band, so it can't be moved here.";
/** Why nobody moves this person on the list here, or null. */
export const buListedBlock = (p: BuPerson): string | null => (buFinal(p) ? FINAL_SET : null);

/** Why someone rated on paper cannot be moved here, or null. The page and the move both ask here. */
export function buOfflineBlock(p: BuOffline, unit: BuStored): string | null {
  if (p.final) return FINAL_SET;
  return unit.people.length ? null : 'Everyone in this unit was rated offline by Group People, so Group People moves them.';
}

/** Why this pair of bands cannot be given, or null. Moving out of a full status, or within one, is always open. */
export function buMoveBlock(p: { self: boolean }, now: BuPair, next: BuPair, ratio: BuRatio): string | null {
  if (p.self) return "You can't calibrate your own band. Your BG CEO does that.";
  if (!STAGE_BANDS.perf.includes(next.perf) || !STAGE_BANDS.pot.includes(next.pot)) return 'Pick a band from the list.';
  if (now.perf === next.perf && now.pot === next.pot) return 'Nothing changed: pick a different band.';
  const status = talentOf(next);
  return status === talentOf(now) ? null : ratio?.full(status) ?? null;
}

/** Why the unit cannot be signed off yet, or null. An open head of department review never holds it up. The page and the sign-off both ask here. */
export function buSignBlock(ratio: BuRatio): string | null {
  if (!ratio || ratio.entry.fits) return null;
  return `Sign-off waits for the curve. ${ratio.entry.reason.replace(/then lock\.$/, 'then sign off.')}`;
}
