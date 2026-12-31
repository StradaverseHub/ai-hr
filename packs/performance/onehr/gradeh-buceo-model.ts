// The BU CEO's Grade H review: the rules with no database in them. One unit at a time, both parts together.
import { opensLater, STAGE_BANDS, type HodStage, type HodStored } from './gradeh-hod-model';
import { GRADEH_DEFAULT_BAND, gradehSetting, gradehTalentLabel } from './gradeh-model';
import { tbRatioEntry, tbStatusFull, tbStatusFullWords } from './yearend-tbox-enforce-model';
import { ratioScopesFrom, ratioSettingsFor } from './yearend-tbox-limits-model';

export type BuBand = {
  lm: string | null; hod: string | null; bu: string | null; moved: boolean; remark: string | null;
  /** The head of department has not submitted this part: a band of theirs shown here is a move they may still change. */
  hodOpen: boolean;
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
export type BuOffline = { employmentId: string; name: string; department: string | null; perf: string; pot: string; self: boolean; moved: string[]; final: boolean; remarks: Partial<Record<'pot' | 'perf', string | null>> };

/** The band that counts now, the default included: it is what sign-off keeps. */
export const buBand = (p: BuPerson, axis: HodStage): string =>
  p.bands[axis].bu ?? p.bands[axis].hod ?? p.bands[axis].lm ?? GRADEH_DEFAULT_BAND[axis];
export const buPair = (p: BuPerson): BuPair => ({ pot: buBand(p, 'pot'), perf: buBand(p, 'perf') });
export const talentOf = (pair: BuPair): string => gradehTalentLabel(pair.perf, pair.pot);

export function buEarlyShut(fallbackAt: string, unit: BuStored, now: Date): string | null {
  const done = unit.people.filter((p) => !p.waiting).length, total = unit.people.length;
  return opensLater(fallbackAt, done, total, `every HOD in ${unit.name} has submitted: ${done} of ${total} people done.`, now);
}

/** The unit's Grade H ratio, with its own settings and its own count. Null while the setting is off. */
export function buRatio(unit: BuStored, offline: readonly BuOffline[], stored: ReadonlyMap<string, string>, cycleId: string) {
  const limits = ratioSettingsFor(ratioScopesFrom([...stored].map(([key, value]) => ({ key, value })), 'gradeh'), unit.groupId, unit.companyId);
  const pairs: BuPair[] = [...unit.people.map(buPair), ...offline], total = pairs.length;
  if (!limits.on || !total) return null;
  const curve = gradehSetting('gradeh_perf_curve_mode', stored, cycleId) === 'pat' ? unit.unitCurve : 'normal';
  const counts: Record<string, number> = {};
  for (const pair of pairs) {
    const status = talentOf(pair);
    counts[status] = (counts[status] ?? 0) + 1;
  }
  return {
    entry: tbRatioEntry(unit.companyId, unit.name, counts, total, curve, limits),
    /** Why a move into this status is refused, or null. */
    full: (status: string) => {
      const full = tbStatusFull(status, counts, total, curve, limits);
      return full && tbStatusFullWords(full);
    },
  };
}
export type BuRatio = ReturnType<typeof buRatio>;

/** Why someone rated on paper cannot be moved here, or null. The page and the move both ask here. */
export function buOfflineBlock(p: BuOffline, unit: BuStored): string | null {
  if (p.final) return "Group People set this person's final band, so it can't be moved here.";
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
