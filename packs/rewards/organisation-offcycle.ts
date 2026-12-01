/** Boards 08405a0f and ae15b9d4: the off-cycle rules that read the cycle settings of Eligibility & dates and
 * Organisation & route in place of today's fixed months and grade. Pure. Without settings each returns exactly today's
 * rule (packs/rewards/offcycle.ts), so wiring them in changes nothing until Group Rewards saves the settings. The
 * off-cycle owner wires them (integration note in docs/adr/2026-11-30-reward-desk-organisation-eligibility.md). */
import { offcycleBlackout, offcycleYearEndExclusion } from './offcycle';
import type { RewardCycleSettings } from './organisation-model';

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

