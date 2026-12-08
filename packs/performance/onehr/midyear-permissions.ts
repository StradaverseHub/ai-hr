/**
 * Mid-Year group permissions, extending the core table's shape (core-permissions.ts, not edited here). Each slice adds its
 * abilities; every row cites the OneHR code it mirrors (app.py at cc994df2). Standing rule (Chris, 7 Dec): "Yes,
 * everything follows our setting in OneHR".
 *
 * Slice 1, the KPI check-in (MIDYEAR-ACCESS.md):
 *   - the person keys, saves and submits their own figures ('self'): _review_record_one (app.py 66283) and
 *     _review_do_confirm (67139) take the signed-in user as the subject, never another id; the gates are in
 *     midyear-checkin-model.ts;
 *   - their line manager reads the team's check-in ('reports'): the manager's results view (pm_results approval);
 *   - BU, BG and super admins read it in their scope; no admin write is ported in this slice. Group People's Reopen
 *     (_reopen_submission, the one writer, super admin) and an admin-filled result stay in OneHR's admin; the gates
 *     here only respect their effect (a reopen pass, admin_filled rows).
 *
 * Slice 2, moderation and on behalf (midyear-moderation-model.ts):
 *   - a moderation step, an on-behalf assessment and the overall remark are an APPROVER's: whoever stands next in the
 *     line's chain (_pm_line_actionable_by 58635, _pm_team_mine 58500). The line manager ('reports') by default
 *     (_pm_default_moderators 14533); a matrix manager named in a chain acts through the chain alone (ability
 *     mx.moderate / mx.behalf, _pm_mod_ability 14775), which the model checks, not a role row. The seat's switch
 *     (leader_ability_off) and the Executive Chairman's rule (_pm_mod_off 14782) can take it away; no admin role writes it.
 *
 * Slice 3, the HOD's Department Review (midyear-hod-review-model.ts):
 *   - only someone holding the HOD role reviews and submits their department ('department'): calibration_tier_of 'hod'
 *     (app.py 13230) needs hod_has_role (13300), so a calibrator or CEO seat holder has no Department Review
 *     (_hod_review_skip_sql 13258); the seat's hod.view switch can hide it (dash_dept_review). Nobody reviews their own
 *     band (_calib_self_msg). Group People's Set on a row is the super admin's tool in OneHR's admin, not ported here.
 */
import type { CoreRole, CoreScope } from './core-permissions';

export type MidYearAbility =
  | 'performance.checkin.view' | 'performance.checkin.edit' | 'performance.checkin.submit'
  | 'performance.team_checkin.view'
  | 'performance.admin_checkin.view'
  | 'performance.kpi_moderation.act' | 'performance.kpi_behalf.act' | 'performance.manager_remark.write'
  | 'performance.dept_review.view' | 'performance.dept_review.act';

export const MIDYEAR_ABILITIES: Readonly<Record<MidYearAbility, { write: boolean; view: string; onehr: string }>> = {
  'performance.checkin.view': { write: false, view: 'My KPIs', onehr: 'review_state (app.py 32041): their own lines, figures and draft state' },
  'performance.checkin.edit': { write: true, view: 'My KPIs', onehr: '_review_record_one (app.py 66283): a draft figure, gated by window_closed, the lock and _review_line_editable' },
  'performance.checkin.submit': { write: true, view: 'My KPIs', onehr: '_review_do_confirm (app.py 67139): the person\'s own Confirm; the model never submits' },
  'performance.team_checkin.view': { write: false, view: 'My team', onehr: 'leader_role_of "lm" (app.py 43466): the line manager reads their reports\' check-in' },
  'performance.admin_checkin.view': { write: false, view: 'Admin person record', onehr: 'admin person page in scope (admin_perms; BG / BU admins are view only)' },
  'performance.kpi_moderation.act': { write: true, view: 'My team', onehr: '_pm_moderate_commit (app.py 99255): the approver next in the chain confirms or adjusts and locks a line' },
  'performance.kpi_behalf.act': { write: true, view: 'My team', onehr: '_pm_behalf_commit (app.py 99528): figures for someone who did not submit, once their part closed' },
  'performance.manager_remark.write': { write: true, view: 'My team', onehr: '_pm_manager_remark_write (app.py 99699): the approver\'s own overall remark, 300 words' },
  'performance.dept_review.view': { write: false, view: 'Dept review', onehr: 'dash_dept_review (app.py 32884) / hod_review_axes (32831): the HOD\'s parts, submitted or not' },
  'performance.dept_review.act': { write: true, view: 'Dept review', onehr: '_pm_calib_apply tier hod via _dept_review_save_remark (89787): a band and remark per person, saved once (_hod_saved_already 17571)' },
};

const OWN: [MidYearAbility, CoreScope][] = [
  ['performance.checkin.view', 'self'], ['performance.checkin.edit', 'self'], ['performance.checkin.submit', 'self'],
];

/** The table. A role not listed for an ability does not have it; no admin role writes a person's check-in. */
export const MIDYEAR_PERMISSIONS: Readonly<Record<CoreRole, ReadonlyArray<readonly [MidYearAbility, CoreScope]>>> = {
  // _review_record_one / _review_do_confirm: subject = the signed-in user
  employee: OWN,
  // leader_role_of 'lm' (subject.manager_id)
  line_manager: [
    ['performance.team_checkin.view', 'reports'],
    // _pm_default_moderators / _pm_line_actionable_by: the line manager is the chain's default step
    ['performance.kpi_moderation.act', 'reports'], ['performance.kpi_behalf.act', 'reports'],
    ['performance.manager_remark.write', 'reports'],
  ],
  // calibration_tier_of 'hod' with hod_has_role: their department's people, never their own band
  hod: [['performance.dept_review.view', 'department'], ['performance.dept_review.act', 'department']],
  bu_ceo: [], calibrator: [], bg_ceo: [], group_chief: [],
  // admin_perms scope: unit / business group, view only
  bu_admin: [['performance.admin_checkin.view', 'unit']],
  bg_admin: [['performance.admin_checkin.view', 'business_group']],
  super_admin: [['performance.admin_checkin.view', 'tenant']],
};

export function midyearScopesFor(roles: readonly CoreRole[], ability: MidYearAbility): CoreScope[] {
  const out = new Set<CoreScope>();
  for (const r of roles) for (const [a, s] of MIDYEAR_PERMISSIONS[r]) if (a === ability) out.add(s);
  return [...out].sort();
}

export function midyearCan(roles: readonly CoreRole[], ability: MidYearAbility): boolean {
  return midyearScopesFor(roles, ability).length > 0;
}
