/** Boards 08405a0f and ae15b9d4: the off-cycle rules that read the cycle settings of Eligibility & dates and
 * Organisation & route in place of today's fixed months and grade. Pure. Without settings each returns exactly today's
 * rule (packs/rewards/offcycle.ts), so wiring them in changes nothing until Group Rewards saves the settings. The
 * off-cycle owner wires them (integration note in docs/adr/2026-11-30-reward-desk-organisation-eligibility.md). */
import { OFFCYCLE_EC_GRADE, offcycleBlackout, offcycleYearEndExclusion } from './offcycle';
import { rewardCycleSettingsDefaults, type RewardCycleSettings } from './organisation-model';

/** Off-cycle blocked window from the cycle settings; without settings, today's fixed 1 October – 31 January rule. For
 *  the off-cycle owner (packs/rewards/offcycle.ts) to call in place of offcycleBlackout. */
export function rewardOffcycleBlocked(settings: Pick<RewardCycleSettings, 'offcycleBlockedFrom' | 'offcycleBlockedTo'> | null | undefined, today: string): boolean {
  return settings ? today >= settings.offcycleBlockedFrom && today <= settings.offcycleBlockedTo : offcycleBlackout(today);
}
/** Year-end exclusion of an approved off-cycle effective date: inside the salary increase exclusion window of the
 *  settings (that cycle's year), else today's fixed 1 October – 31 December rule. */
export function rewardOffcycleYearEndExclusion(settings: (Pick<RewardCycleSettings, 'blockedFrom' | 'blockedTo'> & { year: number }) | null | undefined, effectiveFrom: string): number | null {
  if (!settings) return offcycleYearEndExclusion(effectiveFrom);
  return effectiveFrom >= settings.blockedFrom && effectiveFrom <= settings.blockedTo ? settings.year : null;
}
/** Does an off-cycle request need the Executive Chairman (grade threshold from the settings, default JG 22)? */
export const rewardOffcycleNeedsEc = (settings: Pick<RewardCycleSettings, 'offcycleEcGrade'> | null | undefined, grade: number) => Number.isFinite(grade) && grade >= (settings?.offcycleEcGrade ?? 22);


/** Board c0085e6b: the stored off-cycle rules the request path enforces (app.reward_offcycle_rules, migration 8140):
 *  the request's cycle Executive Chairman threshold grade (null when that cycle's settings were never saved) and the
 *  saved off-cycle blocked windows of the cycles of the day's year and the year before. */
export type RewardOffcycleBlockedWindow = { year: number; from: string; to: string };
export type RewardOffcycleRules = { ecGrade: number | null; windows: RewardOffcycleBlockedWindow[] };
/** The blocked window `today` falls in, or null. The window of a reward year's cycle is its saved off-cycle blocked
 *  window (Eligibility & dates); a year without saved settings keeps v42's default, 1 October of that year to 31 January
 *  of the next, so with nothing saved this is exactly offcycleBlackout. Two years are enough: the default window of a
 *  year ends on 31 January of the next. */
export function rewardOffcycleBlockedWindow(rules: Pick<RewardOffcycleRules, 'windows'> | null | undefined, today: string): { from: string; to: string } | null {
  const year = Number(today.slice(0, 4));
  for (const y of [year - 1, year]) {
    const saved = (rules?.windows ?? []).filter(w => Number(w.year) === y && /^\d{4}-\d{2}-\d{2}$/.test(w.from) && /^\d{4}-\d{2}-\d{2}$/.test(w.to));
    const windows = saved.length ? saved.map(w => ({ from: w.from, to: w.to })) : [{ from: rewardCycleSettingsDefaults(y).offcycleBlockedFrom, to: rewardCycleSettingsDefaults(y).offcycleBlockedTo }];
    const hit = windows.find(w => rewardOffcycleBlocked({ offcycleBlockedFrom: w.from, offcycleBlockedTo: w.to }, today));
    if (hit) return hit;
  }
  return null;
}
/** The Executive Chairman threshold a request submitted now is pinned to: its cycle's saved grade, else JG 22. */
export const rewardOffcycleEcGrade = (rules: Pick<RewardOffcycleRules, 'ecGrade'> | null | undefined) =>
  Number.isInteger(rules?.ecGrade) && rules!.ecGrade! > 0 ? rules!.ecGrade! : OFFCYCLE_EC_GRADE;
