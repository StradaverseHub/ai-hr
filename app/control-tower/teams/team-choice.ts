/** AI Centre › Operations › Teams shows one team at a time (owner, 27 December 2026: scrolling down to reach the other
 * teams was not user friendly). The address names the team: `?team=` holds one of our teams' slugs, an own team's id, or
 * `new` for the New team form. Pure: what the address asks for, and the address of a choice. */
export const OUR_TEAMS = Object.freeze([
  { slug: 'payroll', words: 'payroll' },
  { slug: 'employee-service', words: 'employeeService' },
  { slug: 'compliance', words: 'compliance' },
  { slug: 'joiners-leavers', words: 'joinersLeavers' },
] as const);
export type OurTeamSlug = (typeof OUR_TEAMS)[number]['slug'];
export const NEW_TEAM = 'new';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

/** One of our teams, or null when the address may name an own team or the New team form, which the page checks against
 * what this person may see. No team, a repeated one or an unknown word is the Payroll team. */
export function ourTeamAsked(team: unknown): OurTeamSlug | null {
  const ours = OUR_TEAMS.find(candidate => candidate.slug === team);
  if (ours) return ours.slug;
  return team === NEW_TEAM || (typeof team === 'string' && UUID.test(team)) ? null : 'payroll';
}

/** The page's address for one team, keeping the month the person was looking at. */
export function teamHref(team: string, period: unknown): string {
  const query = new URLSearchParams({ team });
  if (typeof period === 'string' && PERIOD.test(period)) query.set('period', period);
  return `/control-tower/teams?${query}`;
}
