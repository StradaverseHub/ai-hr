/** AI Centre › Operations › Teams shows one team at a time (owner, 27 December 2026: scrolling down to reach the other
 * teams was not user friendly). The address names the team: `?team=` holds one of our teams' slugs, an own team's id, or
 * `new` for the New team form.
 *
 * Loops and Payroll cycle are part of Teams (owner, 27 December 2026: the AI menu goes from 23 pages to 5). Every loop that
 * runs belongs to one team (TEAM_CHECKS), which shows its switch and its last run; a loop's own page opens from its team.
 * Pure: what the address asks for, whose a loop is, and the address of a choice. */
import type { LoopId } from '@/core/loops/types';

export const OUR_TEAMS = Object.freeze([
  { slug: 'payroll', words: 'payroll' },
  { slug: 'employee-service', words: 'employeeService' },
  { slug: 'compliance', words: 'compliance' },
  { slug: 'joiners-leavers', words: 'joinersLeavers' },
] as const);
export type OurTeamSlug = (typeof OUR_TEAMS)[number]['slug'];
export const NEW_TEAM = 'new';
export const TEAMS_HREF = '/control-tower/teams';

/** The loops a team runs. The Audit loop is not one of core/loops' own (core/payroll-audit), so it is named here too. */
export const AUDIT_LOOP = 'loop_payroll_audit';
export type TeamCheckId = LoopId | typeof AUDIT_LOOP;
export const TEAM_CHECKS: Readonly<Record<OurTeamSlug, readonly TeamCheckId[]>> = Object.freeze({
  payroll: Object.freeze(['loop_payroll_inputs', 'loop_salary_payroll', AUDIT_LOOP, 'loop_missed_clock_outs'] as const),
  'employee-service': Object.freeze(['loop_missing_employee_data'] as const),
  compliance: Object.freeze(['loop_probation_ending', 'loop_document_expiry'] as const),
  'joiners-leavers': Object.freeze([] as const),
});

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Our teams for this group: the Payroll team only while it uses payroll. */
export const ourTeamsFor = (payroll: boolean) => OUR_TEAMS.filter(team => payroll || team.slug !== 'payroll');

/** One of our teams, or null when the address may name an own team or the New team form, which the page checks against
 * what this person may see. No team, a repeated one or an unknown word is the first team. */
export function ourTeamAsked(team: unknown, payroll = true): OurTeamSlug | null {
  const teams = ourTeamsFor(payroll), ours = teams.find(candidate => candidate.slug === team);
  if (ours) return ours.slug;
  return team === NEW_TEAM || (typeof team === 'string' && UUID.test(team)) ? null : teams[0].slug;
}

/** The team a loop belongs to. A loop no team names is the first team's, so its page always has somewhere to go back to. */
export const teamOfCheck = (loop: string): (typeof OUR_TEAMS)[number] =>
  OUR_TEAMS.find(team => (TEAM_CHECKS[team.slug] as readonly string[]).includes(loop)) ?? OUR_TEAMS[0];

/** The page's address for one team, keeping the month and company the person was looking at. */
export function teamHref(team: string, period?: unknown, company?: unknown): string {
  const query = new URLSearchParams({ team });
  if (typeof period === 'string' && PERIOD.test(period)) query.set('period', period);
  if (typeof company === 'string' && UUID.test(company)) query.set('company', company);
  return `${TEAMS_HREF}?${query}`;
}
