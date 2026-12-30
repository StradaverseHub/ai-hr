/** Which parts of OneHR a person has: Full, Basic or a role given by hand (`UROLE_MODULES`, `urole_of`, `urole_allows`).
 * Pure: no database. */

/** Each module and the one it hangs off; a module counts only while every parent does too. */
export const USER_ROLE_MODULES = {
  pm: null, tm_rated: null, tm_rate: null, competency: null, idp: null,
  lms: null, 'lms.xp': 'lms', 'lms.academy': 'lms', 'lms.self_log': 'lms', lms_self: 'lms',
  'lms_self.own': 'lms_self', 'lms_self.lm': 'lms_self', 'lms_self.hod': 'lms_self', 'lms_self.bu': 'lms_self', 'lms_self.bg': 'lms_self',
  results: null, gradeh: null,
} as const;
export type UserRoleModule = keyof typeof USER_ROLE_MODULES;
export const ALL_USER_ROLE_MODULES = Object.keys(USER_ROLE_MODULES) as UserRoleModule[];
export const isUserRoleModule = (v: string): v is UserRoleModule => Object.prototype.hasOwnProperty.call(USER_ROLE_MODULES, v);

export type BuiltInUserRole = 'full' | 'basic';
export const USER_ROLE_DEFAULTS: Record<BuiltInUserRole, ReadonlySet<UserRoleModule>> = {
  full: new Set(ALL_USER_ROLE_MODULES),
  basic: new Set(ALL_USER_ROLE_MODULES.filter((m) => !['pm', 'tm_rated', 'competency'].includes(m))),
};
/** The modules that put a person in the review (`UROLE_REVIEW_MODULES`). */
export const REVIEW_MODULES: readonly UserRoleModule[] = ['pm', 'tm_rated', 'competency'];

/** Automatic role: Full once the confirmation date has come (or, when the setting is on, after more than a year of
 * service); Basic until then. `today` and the date are ISO days in Malaysia time. */
export function automaticUserRole(p: { confirmationDate: string | null; yearsOfService: number | null }, today: string, serviceCounts: boolean): BuiltInUserRole {
  if (p.confirmationDate && p.confirmationDate.slice(0, 10) <= today) return 'full';
  return serviceCounts && (p.yearsOfService ?? 0) > 1 ? 'full' : 'basic';
}

export function userRoleAllows(modules: ReadonlySet<string>, key: UserRoleModule): boolean {
  for (let k: UserRoleModule | null = key; k; k = USER_ROLE_MODULES[k]) if (!modules.has(k)) return false;
  return true;
}
export const userRoleTakesPart = (modules: ReadonlySet<string>): boolean => REVIEW_MODULES.some((m) => userRoleAllows(modules, m));
