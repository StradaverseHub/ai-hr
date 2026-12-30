// The user roles page's words and rules that need no database (OneHR `UROLE_MODULES`, `urole_modules_shown`, `_role_save`).
// The modules themselves and the built-ins' start-up ticks live in access-user-role.ts.
import { ALL_USER_ROLE_MODULES, USER_ROLE_MODULES, type UserRoleModule } from './access-user-role';
import { AREAS_OFF, type AreaSwitches } from './access-admin-items';

export const USER_ROLE_LABELS: Record<UserRoleModule, readonly [label: string, note: string]> = {
  pm: ['Performance: their KPI check-in', 'Their own KPIs, in the AI+ check-in'],
  tm_rated: ['360 feedback about them', 'A panel rates them; they read the released report'],
  tm_rate: ['Rating colleagues in the 360', 'When someone puts them on a panel'],
  competency: ['Competency self-assessment', "Their job's competencies, reviewed by their manager"],
  idp: ['Career Plan', 'Role choice and development goals'],
  lms: ['AI+ Learning', 'Programmes, their learning needs, sign-ups'],
  'lms.xp': ['XP, level and badges', "Theirs, and their team's for a line manager; never in a rating"],
  'lms.academy': ['Academy: online courses', "L&D's own courses, at their own pace, with hours, XP and a certificate"],
  'lms.self_log': ['Log my own learning', 'Learning done outside the calendar: counts at once, marked Self, never HRDC'],
  lms_self: ['Own learning on the dashboard', 'Their tracker and record, their own learning rows and Learning this year; AI+ Learning itself stays in their menu'],
  'lms_self.own': ['On their own dashboard', 'Anyone who leads no one'],
  'lms_self.lm': ['When they are a line manager', 'The Yours tab beside their team'],
  'lms_self.hod': ['When they are an HOD', 'The Yours tab beside their department'],
  'lms_self.bu': ['When they are a BU CEO', "Their own learning under the BU's"],
  'lms_self.bg': ['When they are a BG CEO', "Their own learning under the business units'"],
  results: ['Their released results', 'Final bands and talent status, once released'],
  gradeh: ['My Appraisal', 'Grade H staff: KPI achievement, reading the result, acknowledging it'],
};

/** The rows the page shows: a module switched off for everyone has none. Learning's rows stay hidden until its switch exists. */
export const userModulesShown = (areas: AreaSwitches = AREAS_OFF): UserRoleModule[] =>
  ALL_USER_ROLE_MODULES.filter((m) => !m.startsWith('lms') && (m !== 'gradeh' || areas.gradeH));

export const userRoleStamp = (name: string, retired: boolean, modules: readonly string[]): string =>
  JSON.stringify([name, retired, [...modules].sort()]);

export const holderWords = (n: number): string => (n === 1 ? '1 person' : `${n} people`);

export const moduleWords = (modules: readonly string[]): string =>
  modules.length ? modules.map((m) => USER_ROLE_LABELS[m as UserRoleModule]?.[0] ?? m).join(', ') : 'nothing';

export type TickPlan =
  | { ok: false; message: string }
  | { ok: true; before: string[]; after: string[]; add: UserRoleModule[]; remove: UserRoleModule[] };

/** Only a row the page showed, and still shows, can change: a hidden module's stored tick is never touched. */
export function planUserTicks(
  stored: readonly string[], shown: readonly string[], ticked: readonly string[], areas: AreaSwitches = AREAS_OFF,
): TickPlan {
  const editable = userModulesShown(areas).filter((m) => shown.includes(m));
  const has = new Set(stored);
  const add = editable.filter((m) => ticked.includes(m) && !has.has(m));
  const remove = editable.filter((m) => !ticked.includes(m) && has.has(m));
  const after = [...stored.filter((m) => !remove.includes(m as UserRoleModule)), ...add].sort();
  const orphan = add.find((m) => {
    const parent = USER_ROLE_MODULES[m];
    return parent !== null && !after.includes(parent);
  });
  if (orphan) return { ok: false, message: `Tick its parent too before ${USER_ROLE_LABELS[orphan][0]}. Nothing was saved.` };
  return { ok: true, before: [...stored].sort(), after, add, remove };
}
