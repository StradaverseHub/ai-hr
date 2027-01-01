/** What each leader role may do, and the switch that turns one off (`LEADER_ABILITIES`, `leader_can`). No stored switch =
 * on. Pure: no database. Which tier uses which ability: `leaderTierAbility` (yearend-permissions.ts). */
import { LEADER_ABILITY_LABEL } from './yearend-permissions';

export type AbilityRole = 'lm' | 'mx' | 'hod' | 'bu' | 'cg' | 'bg' | 'gc' | 'ec' | 'csf' | 'learn';

export const LEADER_ABILITIES = [
  'lm.moderate', 'lm.not_relevant', 'lm.behalf', 'lm.competency', 'lm.see_360', 'lm.plan', 'lm.kpi_set', 'lm.idp_feedback',
  'mx.moderate', 'mx.behalf',
  'hod.view', 'hod.move', 'hod.progress', 'hod.kpi_view',
  'bu.view', 'bu.move', 'bu.fit', 'bu.lock', 'bu.progress', 'bu.talent_pool', 'bu.kpi_view',
  'cg.view', 'cg.move', 'cg.fit', 'cg.lock', 'cg.progress',
  'bg.view', 'bg.move', 'bg.lock', 'bg.fit', 'bg.progress', 'bg.talent_pool', 'bg.kpi_view',
  'gc.view', 'gc.move', 'gc.lock', 'gc.progress',
  'ec.view', 'ec.move', 'ec.lock', 'ec.commit_sign',
  'lm.learn_approve', 'lm.learn_nominate', 'lm.learn_confirm', 'lm.learn_excuse', 'hod.learn_approve', 'hod.learn_round',
  'hod.learn_nominate', 'learn.person_view', 'bu.learn_approve',
  'csf.approve', 'csf.plan_edit', 'csf.signoff', 'csf.commit_bu', 'csf.commit_bg', 'csf.commit_bm',
  'lm.gradeh', 'hod.gradeh', 'bu.gradeh', 'hod.gradeh_fit', 'bu.gradeh_fit',
] as const;
export type LeaderAbility = (typeof LEADER_ABILITIES)[number];
export const isLeaderAbility = (v: string): v is LeaderAbility => (LEADER_ABILITIES as readonly string[]).includes(v);
export const abilityRole = (ability: string): AbilityRole => ability.slice(0, ability.indexOf('.')) as AbilityRole;
/** AI+ Learning's abilities do not depend on the review cycle, so a unit out of the cycle keeps them. */
export const isLearningAbility = (ability: string): boolean => ability.startsWith('learn.') || ability.includes('.learn_');

export interface LeaderCycle {
  /** The active cycle's name, for the words; null when none is active. */
  name: string | null;
  /** Set when the leader's own unit or department is out of this cycle. */
  unitOut: { label: string } | null;
}

/** Null = allowed, else the words to show. `ec.*` never depends on a unit taking part. */
export function leaderRefusalOf(ability: string | null, off: ReadonlySet<string>, cycle: LeaderCycle): string | null {
  if (!ability) return null;
  if (cycle.unitOut && !ability.startsWith('ec.') && !isLearningAbility(ability)) {
    return `${cycle.unitOut.label} isn't taking part in ${cycle.name ?? 'this cycle'}, so there's nothing for you to do in it.`;
  }
  return off.has(ability) ? `${LEADER_ABILITY_LABEL[ability] ?? 'This'} is switched off for your role in OneHR.` : null;
}

/** The set of abilities switched off, from stored rows. */
export const abilitiesOff = (rows: Iterable<{ ability: string; allowed: boolean | number }>): Set<string> => {
  const off = new Set<string>();
  for (const row of rows) if (!row.allowed) off.add(row.ability);
  return off;
};

/** A line manager's KPI rating uses `lm.*`; anyone else moderating that KPI uses `mx.*`. */
export const moderationAbility = (isLineManager: boolean, onBehalf: boolean): LeaderAbility =>
  `${isLineManager ? 'lm' : 'mx'}.${onBehalf ? 'behalf' : 'moderate'}`;

/** The Executive Chairman's direct reports have no KPI moderator while his Moderate switch is off. */
export const chairUnmoderated = (p: { managerIsChair: boolean; subjectIsChair: boolean; chairModerates: boolean }): boolean =>
  p.managerIsChair && !p.subjectIsChair && !p.chairModerates;
