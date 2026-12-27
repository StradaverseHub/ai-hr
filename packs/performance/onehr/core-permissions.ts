/**
 * Performance Core slice A — the pack-local permission table for the Feb 2027 launch views (re-scope §1 items 1-3, 7).
 *
 * One row per (role, ability) with the scope it reaches. Nothing else grants a Performance Core ability. The table is
 * shaped to map 1:1 onto ADR-0135 later (see CORE-ACCESS.md): a role is a default group, an ability a capability, a
 * row a grant with its scope kind. Leader roles and the line manager come from seats and HR links (core-seats.ts,
 * the HR master), never from a tick, as in OneHR ("a leader role comes from a seat, never a tick") and as ADR-0135
 * keeps relationship authority with the relationship helpers.
 *
 * Standing rule (Chris 7 Dec 2026, "Yes, everything follows our setting in OneHR"): every "who sees what" here mirrors
 * OneHR's current setting, and each grant cites the OneHR code it mirrors (app.py at cc994df2).
 *
 * Fixed rules the tests hold:
 *   - Only the super admin writes (a KPI-record correction, with a reason and an audit line). BG and BU admins are
 *     view only (OneHR CLAUDE.md, "BG and BU admins are View only on production").
 *   - A leader reads their people's FINAL results only through `leaderSeesFinal` (OneHR `leader_sees_final`): the BG CEO
 *     and a Group Chief at once, the line manager, HOD and BU CEO (a BU calibration group's calibrator counts as their
 *     BU CEO) once the result is released to leaders. Bands and KPI totals only: past talent status is never shown
 *     (re-scope §1 item 3; OneHR CLAUDE.md "Past talent status is never on a page").
 *   - 2027 KPIs and plans: HOD, BU CEO and BG CEO only (OneHR hod/bu/bg.kpi_view); a Group Chief or calibrator has no
 *     such ability in OneHR, so none here.
 *   - Every role has Help (fixed answers, no model).
 */

export const CORE_ROLES = [
  'super_admin', 'bg_admin', 'bu_admin', 'bg_ceo', 'bu_ceo', 'calibrator', 'group_chief', 'hod', 'line_manager', 'employee',
] as const;
export type CoreRole = (typeof CORE_ROLES)[number];
/** Where a role comes from: an admin grant, a seat (core-seats.ts), or the HR master (an employment, a reporting line). */
export const ROLE_SOURCE: Readonly<Record<CoreRole, 'grant' | 'seat' | 'hr_master'>> = {
  super_admin: 'grant', bg_admin: 'grant', bu_admin: 'grant',
  bg_ceo: 'seat', bu_ceo: 'seat', calibrator: 'seat', group_chief: 'seat', hod: 'seat',
  line_manager: 'hr_master', employee: 'hr_master',
};

export type CoreAbility =
  | 'performance.own_kpis.view' | 'performance.own_kpis.download' | 'performance.own_history.view'
  | 'performance.team_kpis.view' | 'performance.team_kpis.download'
  | 'performance.people_status.view' | 'performance.people_kpis.view' | 'performance.people_history.view'
  | 'performance.admin_kpis.view' | 'performance.admin_kpis.download' | 'performance.admin_history.view'
  | 'performance.kpi_record.correct'
  | 'performance.help.view';

/** What each ability is, whether it writes, and the OneHR source it stands for. */
export const CORE_ABILITIES: Readonly<Record<CoreAbility, { write: boolean; view: string; onehr: string }>> = {
  'performance.own_kpis.view': { write: false, view: 'My KPIs', onehr: 'their own KPI record and 70-20-10 plan (read only until the Mid-Year)' },
  'performance.own_kpis.download': { write: false, view: 'My KPIs', onehr: 'my KPIs Excel download' },
  'performance.own_history.view': { write: false, view: 'My KPIs', onehr: 'UROLE "results": their released results, through released_final_band' },
  'performance.team_kpis.view': { write: false, view: 'My team', onehr: 'LEADER_ABILITIES lm.kpi_set (read side, the Early Year closed)' },
  'performance.team_kpis.download': { write: false, view: 'My team', onehr: 'team KPIs Excel download' },
  'performance.people_status.view': { write: false, view: 'Leader', onehr: 'hod/bu/cg/bg/gc.progress: who has submitted, counts, never a result' },
  'performance.people_kpis.view': { write: false, view: 'Leader', onehr: 'LEADER_ABILITIES hod/bu/bg.kpi_view (app.py 13677, 13683, 13697): their people\'s 2027 KPIs and plans' },
  'performance.people_history.view': { write: false, view: 'My team / Leader', onehr: 'leader_sees_final + leader_role_of (app.py 43466, 43493): their people\'s final bands and KPI totals, gated by leaderSeesFinal; never talent' },
  'performance.admin_kpis.view': { write: false, view: 'Admin KPI list', onehr: 'admin KPI list (view)' },
  'performance.admin_kpis.download': { write: false, view: 'Admin KPI list', onehr: 'admin KPI list Excel download' },
  'performance.admin_history.view': { write: false, view: 'Admin person record', onehr: "admin person page: a result in their scope at once, as OneHR's admin reads it (_LEADER_SEES_AT_ONCE, app.py 43292)" },
  'performance.kpi_record.correct': { write: true, view: 'Admin person record', onehr: 'super admin KPI correction with a reason and an audit line' },
  'performance.help.view': { write: false, view: 'Agent panel', onehr: 'HELP_QA fixed answers, no model' },
};

/** The reach of a grant, from the narrowest. ADR-0135 intersects a group grant with the membership's scope. */
export type CoreScope = 'self' | 'reports' | 'department' | 'calibration_group' | 'unit' | 'business_group' | 'tenant';

const OWN: [CoreAbility, CoreScope][] = [
  ['performance.own_kpis.view', 'self'], ['performance.own_kpis.download', 'self'], ['performance.own_history.view', 'self'],
  ['performance.help.view', 'self'],
];

/** The table. A role not listed for an ability does not have it. */
export const CORE_PERMISSIONS: Readonly<Record<CoreRole, ReadonlyArray<readonly [CoreAbility, CoreScope]>>> = {
  employee: OWN,
  // leader_role_of 'lm' (subject.manager_id); LEADER_ABILITIES lm.kpi_set
  line_manager: [['performance.team_kpis.view', 'reports'], ['performance.team_kpis.download', 'reports'], ['performance.people_history.view', 'reports']],
  // leader_role_of 'hod' (only with hod_has_role); hod.progress, hod.kpi_view
  hod: [['performance.people_status.view', 'department'], ['performance.people_kpis.view', 'department'], ['performance.people_history.view', 'department']],
  // leader_role_of 'buceo' (their calibrating unit's BU CEO); bu.progress, bu.kpi_view
  bu_ceo: [['performance.people_status.view', 'unit'], ['performance.people_kpis.view', 'unit'], ['performance.people_history.view', 'unit']],
  // leader_role_of 'buceo' via bu_groups_of_person (a calibrator is their BU-level leader); cg.progress; no cg.kpi_view
  calibrator: [['performance.people_status.view', 'calibration_group'], ['performance.people_history.view', 'calibration_group']],
  // leader_role_of 'bgceo' (is_bgceo_of); bg.progress, bg.kpi_view
  bg_ceo: [['performance.people_status.view', 'business_group'], ['performance.people_kpis.view', 'business_group'], ['performance.people_history.view', 'business_group']],
  // leader_role_of 'group' (pm_calibration_groups calibrator of their group); gc.progress; no gc.kpi_view
  group_chief: [['performance.people_status.view', 'calibration_group'], ['performance.people_history.view', 'calibration_group']],
  bu_admin: [['performance.admin_kpis.view', 'unit'], ['performance.admin_kpis.download', 'unit'], ['performance.admin_history.view', 'unit']],
  bg_admin: [
    ['performance.admin_kpis.view', 'business_group'], ['performance.admin_kpis.download', 'business_group'],
    ['performance.admin_history.view', 'business_group'],
  ],
  super_admin: [
    ['performance.admin_kpis.view', 'tenant'], ['performance.admin_kpis.download', 'tenant'], ['performance.admin_history.view', 'tenant'],
    ['performance.kpi_record.correct', 'tenant'], ['performance.help.view', 'self'],
  ],
};

/** How a viewer leads a person, strongest first: OneHR `leader_role_of` (app.py 43466). A calibrator reads as 'buceo'. */
export type LeaderRelation = 'admin' | 'bgceo' | 'group' | 'buceo' | 'hod' | 'lm';
/** OneHR `_LEADER_SEES_AT_ONCE` (app.py 43292): they decide the final band, so they read it before release 1. */
export const LEADER_SEES_AT_ONCE: readonly LeaderRelation[] = ['admin', 'bgceo', 'group'];
/** The final result kinds a leader reads. OneHR's LEADER_RELEASE_KINDS also has 'talent'; the launch shows no past talent. */
export const LEADER_RESULT_KINDS = ['pm', 'pot'] as const;
export type LeaderResultKind = (typeof LEADER_RESULT_KINDS)[number] | 'talent';

/**
 * OneHR `leader_sees_final` (app.py 43493): may this leader read this person's FINAL result? The BG CEO, a Group Chief
 * and an admin at once; the line manager, HOD and BU CEO once the super admin released it to leaders (release 1,
 * `leader_releases`); no relation, never. Talent is refused here whatever OneHR does (re-scope §1 item 3).
 */
export function leaderSeesFinal(relation: LeaderRelation | null, kind: LeaderResultKind, releasedToLeaders: boolean): boolean {
  if (kind === 'talent' || !relation) return false;
  return LEADER_SEES_AT_ONCE.includes(relation) || releasedToLeaders;
}

/** Every scope through which these roles reach `ability` (empty = no access). A person holds `employee` plus any others. */
export function scopesFor(roles: readonly CoreRole[], ability: CoreAbility): CoreScope[] {
  const out = new Set<CoreScope>();
  for (const r of roles) for (const [a, s] of CORE_PERMISSIONS[r]) if (a === ability) out.add(s);
  return [...out].sort();
}

export function can(roles: readonly CoreRole[], ability: CoreAbility): boolean {
  return scopesFor(roles, ability).length > 0;
}

/** The roles a person holds: `employee` for every active employment, plus their seats, reporting lines and grants. */
export function coreRolesOf(input: { leaderRoles: readonly ('hod' | 'bu_ceo' | 'calibrator' | 'bg_ceo' | 'group_chief')[]; managesSomeone: boolean; adminGrants: readonly ('super_admin' | 'bg_admin' | 'bu_admin')[] }): CoreRole[] {
  const roles = new Set<CoreRole>(['employee', ...input.leaderRoles, ...input.adminGrants]);
  if (input.managesSomeone) roles.add('line_manager');
  return CORE_ROLES.filter((r) => roles.has(r));
}
