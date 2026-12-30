// The share gate of this year's Career Plan, in OneHR's words (pm_idp_share_validate, pm_career_is_complete).
// OneHR's third action rule, "none", has no setting here yet.
export type ShareGoal = { area: string; onJob: string; fromOthers: string; formalLearning: string };
export type ShareRules = { idpMinGoals: number; idpMaxGoals: number; idpRequireAllActions: boolean };
export type ShareCareer = { aspiration: string; aspirationNow?: string; aspirationLong?: string; mobility: string | null };

export const SHARE_PROFILE_ERROR =
  "Before you share, fill in where you want to go and how far you'd move -- sharing locks your whole career plan, so they can't be added afterwards.";

const MODES = [
  ['onJob', 'on the job'],
  ['fromOthers', 'from others'],
  ['formalLearning', 'formal learning'],
] as const;

export function filledGoals<G extends ShareGoal>(goals: G[]): G[] {
  return goals.filter((g) => [g.area, g.onJob, g.fromOthers, g.formalLearning].some((v) => v.trim()));
}

export function shareGoalErrors(goals: ShareGoal[], rules: ShareRules): string[] {
  const errors: string[] = [];
  const filled = filledGoals(goals);
  const { idpMinGoals: min, idpMaxGoals: max } = rules;
  if (filled.length < min) errors.push(`Add at least ${min} development goal${min === 1 ? '' : 's'} before sharing it.`);
  if (max && filled.length > max) {
    errors.push(`This plan has ${filled.length} goals and the limit is ${max} — fold the smaller ones into a larger goal, or drop them.`);
  }
  for (const g of filled) {
    const seq = goals.indexOf(g) + 1;
    const area = g.area.trim();
    const label = area || `Goal ${seq}`;
    if (!area) errors.push(`Goal ${seq}: name the area you want to develop.`);
    const missing = MODES.filter(([field]) => !g[field].trim()).map(([, words]) => words);
    if (rules.idpRequireAllActions) {
      if (missing.length) errors.push(`'${label}': still needs ${missing.join(', ')}.`);
    } else if (missing.length === MODES.length) {
      errors.push(`'${label}': add at least one action — on the job, from others, or formal learning.`);
    }
  }
  return errors;
}

export function careerProfileComplete(career: ShareCareer): boolean {
  return !!career.mobility && [career.aspiration, career.aspirationNow, career.aspirationLong].some((v) => !!v?.trim());
}

/** What stops this plan being shared, or null. Goals are reported before the profile, at most four at once. */
export function shareBlocker(goals: ShareGoal[], career: ShareCareer, rules: ShareRules): string | null {
  const errors = shareGoalErrors(goals, rules);
  if (errors.length) return errors.slice(0, 4).join(' ');
  return careerProfileComplete(career) ? null : SHARE_PROFILE_ERROR;
}
