/** The leader switches this product has a reader for, with OneHR's words (`LEADER_ABILITIES`). A switch is listed here
 * only when a server write or read refuses it; a part not built here has no switch on the page. Pure: client-safe. */
import type { LeaderAbility } from './access-leader';

export type SwitchRole = 'lm' | 'mx' | 'hod' | 'bu' | 'bg' | 'gc';

export const LEADER_SWITCHES: readonly { ability: LeaderAbility; role: SwitchRole }[] = (
  [
    'lm.moderate', 'lm.competency', 'lm.plan', 'mx.moderate',
    'hod.view', 'hod.move',
    'bu.view', 'bu.move', 'bu.fit', 'bu.lock', 'bu.talent_pool',
    'bg.view', 'bg.move', 'bg.fit', 'bg.lock', 'bg.talent_pool',
    'gc.view', 'gc.move', 'gc.lock',
  ] as const
).map((ability) => ({ ability, role: ability.slice(0, ability.indexOf('.')) as SwitchRole }));

export const isLeaderSwitch = (v: string): v is LeaderAbility => LEADER_SWITCHES.some((s) => s.ability === v);

export const switchRefusal = (label: string): string => `${label} is switched off for your role in OneHR.`;

export const SWITCH_LABEL: Readonly<Record<string, string>> = {
  'lm.moderate': "Moderate their reports' KPI results",
  'lm.competency': 'Review the competency self-assessment',
  'lm.plan': 'Review and close the Career Plan',
  'mx.moderate': 'Moderate the KPI lines that name them',
  'hod.view': 'See the Department Review',
  'hod.move': 'Move a band with a remark, and submit',
  'bu.view': "See the unit's curve",
  'bu.move': 'Move a band within the curve rule',
  'bu.fit': 'Fit the curve with AI',
  'bu.lock': 'Lock the unit',
  'bu.talent_pool': 'See the talent pool',
  'bg.view': 'See the Talent Box',
  'bg.move': 'Move someone in the Talent Box',
  'bg.fit': 'Suggest with AI in Round 2 (units sent back)',
  'bg.lock': 'Lock a business unit (final)',
  'bg.talent_pool': 'See the talent pool',
  'gc.view': "See the calibration group's Talent Box",
  'gc.move': 'Move someone in it',
  'gc.lock': 'Lock a batch',
};
