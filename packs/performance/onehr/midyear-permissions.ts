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
 *
 * Slice 4, 360 panels (midyear-panel-model.ts):
 *   - admins read a person's panel in their scope: who is on it and whether they submitted, never when
 *     (admin_subject_detail, app.py 119155-119169); BU and BG admins are view only on production, so only the super
 *     admin edits a panel (admin_panel 123511; ADMIN_ACCESS_MAP);
 *   - a rater's NAME beside what they wrote is the super admin's alone; every other admin reads "Rater N" (_rater_order
 *     159524; Chris, 2026-11-11, "Yes, super admin only");
 *   - the rater cap and the panel size are the super admin's rules (360 Feedback › Settings › Rules, _parse_cap_form);
 *     the cap holds for every admin, the super admin included (_rater_cap_refusal 123399).
 *
 * Slice 5, competencies (midyear-competency-model.ts):
 *   - the person reads, answers and submits their OWN self-assessment ('self'): every /technical and /review competency
 *     route takes the signed-in user as the subject and 404s an admin (technical_autosave 30050, _tc_do_submit 74607);
 *     a BG CEO's user role has no `competency`, so participation takes them out (core-participation.ts);
 *   - their line manager reads and reviews their reports ('reports'): _tc_reports_for (29895) is the one list every
 *     manager writer re-derives (_tc_override_one 30434, _tc_approve_assessment 30523, _tc_manager_remark_write 81167);
 *     the seat's lm.competency / lm.behalf switch can take it away. No admin role writes a person's competency; Group
 *     People's Reopen and adding a competency stay in OneHR's admin (only their effect, added_open, is honoured).
 *
 * Slice 6, the email outbox (midyear-outbox-model.ts):
 *   - Email is the super admin's, every page: the outbox, the schedule and Sent (admin_email_schedule, app.py 168513),
 *     the waves (_st_email_waves 152272), the "something changed" switch (REDO_SWITCH_KEY 167076), the templates
 *     (EMAIL_TPL_KINDS 167557) and the switch for each email (admin_email_switch 160288) are all @super_required; no
 *     other admin role reads or writes them ('tenant', super admin only);
 *   - nobody "sends": a writer queues, the sender works each row out again just before it goes. A person's own email
 *     goes only to them; a closed admin's task emails stop (the admin email fix, production since 8 Dec 2026).
 *
 * Slice 8, the KPI targets import (midyear-kpi-import-model.ts):
 *   - every import is the super admin's, in four steps (File, Quality, Changes, Apply) with a backup first
 *     (admin_import_kpi_targets, app.py 48651; _imp_answers defaults to is_super). A line matching its unit's BU KPI is
 *     the super admin's decision. No BG / BU admin or other role reads or writes it ('tenant', super admin only).
 */
import type { CoreRole, CoreScope } from './core-permissions';

export type MidYearAbility =
  | 'performance.checkin.view' | 'performance.checkin.edit' | 'performance.checkin.submit'
  | 'performance.team_checkin.view'
  | 'performance.admin_checkin.view'
  | 'performance.kpi_moderation.act' | 'performance.kpi_behalf.act' | 'performance.manager_remark.write'
  | 'performance.dept_review.view' | 'performance.dept_review.act'
  | 'performance.panel.view' | 'performance.panel.edit' | 'performance.panel.rater_names' | 'performance.panel.rules'
  | 'performance.competency.view' | 'performance.competency.edit' | 'performance.competency.submit'
  | 'performance.team_competency.view' | 'performance.team_competency.act'
  | 'performance.outbox.view' | 'performance.email_settings.edit'
  | 'performance.kpi_import.view' | 'performance.kpi_import.act';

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
  'performance.panel.view': { write: false, view: 'Admin person record', onehr: 'admin_subject_detail (app.py 119155): who is on the panel and whether they submitted, never when, score or answers' },
  'performance.panel.edit': { write: true, view: 'Admin person record', onehr: 'admin_panel (app.py 123511): add, add ticked, restore, each within _rater_cap_refusal and the panel size' },
  'performance.panel.rater_names': { write: false, view: '360 result, record, downloads', onehr: 'is_super: named raters (admin_subject_detail 119155, _rf_360_remarks 135179, admin_export_responses 159561); else "Rater N" (_rater_order 159524)' },
  'performance.panel.rules': { write: true, view: '360 Feedback › Settings › Rules', onehr: '_parse_cap_form (app.py 22012) / effective_assessor_cap (21995) / effective_panel_size (21787): super admin only, None = No maximum' },
  'performance.competency.view': { write: false, view: 'My competencies', onehr: '_tc_context / _competency_overview (app.py 73445 / 73528): their own items; the card never names the level' },
  'performance.competency.edit': { write: true, view: 'My competencies', onehr: '_tc_tool_set_competency (app.py 73797) and _tc_write_overall_note (73924): while pending, or a competency added since (tc_added_open)' },
  'performance.competency.submit': { write: true, view: 'My competencies', onehr: '_tc_do_submit (app.py 74607): every competency answered and the overall remark written; the person\'s own act' },
  'performance.team_competency.view': { write: false, view: 'My team', onehr: '_journey_team_tm_data (app.py 81204): a report\'s answers once submitted, each item Current / Next level' },
  'performance.team_competency.act': { write: true, view: 'My team', onehr: '_tc_override_one / _tc_approve_assessment / _tc_manager_remark_write (app.py 30434 / 30523 / 81167)' },
  'performance.outbox.view': { write: false, view: 'Email › Schedule, Sent', onehr: 'admin_email_schedule (app.py 168513, @super_required): what is queued, sent, skipped or failed, and why' },
  'performance.kpi_import.view': { write: false, view: 'Imports › KPI targets', onehr: 'admin_import_kpi_targets (app.py 48651, super only): the kept file, its Quality and Changes steps' },
  'performance.kpi_import.act': { write: true, view: 'Imports › KPI targets', onehr: 'admin_import_kpi_targets POST (app.py 48563-48712): stage a file, the Quality acknowledgement, the Changes decisions, Apply after a backup (_import_backup)' },
  'performance.email_settings.edit': { write: true, view: 'Email › Settings, Templates', onehr: '@super_required: the waves (_st_email_waves 152272), the redo switch (REDO_SWITCH_KEY 167076), templates (email_tpl_words 167906) and each email\'s switch (admin_email_switch 160288)' },
  'performance.dept_review.act': { write: true, view: 'Dept review', onehr: '_pm_calib_apply tier hod via _dept_review_save_remark (89787): a band and remark per person, saved once (_hod_saved_already 17571)' },
};

const OWN: [MidYearAbility, CoreScope][] = [
  ['performance.checkin.view', 'self'], ['performance.checkin.edit', 'self'], ['performance.checkin.submit', 'self'],
];

/** The table. A role not listed for an ability does not have it; no admin role writes a person's check-in. */
export const MIDYEAR_PERMISSIONS: Readonly<Record<CoreRole, ReadonlyArray<readonly [MidYearAbility, CoreScope]>>> = {
  // _review_record_one / _review_do_confirm: subject = the signed-in user
  // slice 5: _tc_do_submit and the competency writers take the signed-in user as the subject
  employee: [...OWN, ['performance.competency.view', 'self'], ['performance.competency.edit', 'self'], ['performance.competency.submit', 'self']],
  // leader_role_of 'lm' (subject.manager_id)
  line_manager: [
    ['performance.team_checkin.view', 'reports'],
    // _pm_default_moderators / _pm_line_actionable_by: the line manager is the chain's default step
    ['performance.kpi_moderation.act', 'reports'], ['performance.kpi_behalf.act', 'reports'],
    ['performance.manager_remark.write', 'reports'],
    // _tc_reports_for: the line manager reviews their reports' competencies (slice 5)
    ['performance.team_competency.view', 'reports'], ['performance.team_competency.act', 'reports'],
  ],
  // calibration_tier_of 'hod' with hod_has_role: their department's people, never their own band
  hod: [['performance.dept_review.view', 'department'], ['performance.dept_review.act', 'department']],
  bu_ceo: [], calibrator: [], bg_ceo: [], group_chief: [],
  // admin_perms scope: unit / business group, view only
  // admin_subject_detail: the panel, who and whether submitted (slice 4)
  bu_admin: [['performance.admin_checkin.view', 'unit'], ['performance.panel.view', 'unit']],
  bg_admin: [['performance.admin_checkin.view', 'business_group'], ['performance.panel.view', 'business_group']],
  // is_super: the panel editor, named raters and the 360 rules (slice 4)
  super_admin: [['performance.admin_checkin.view', 'tenant'], ['performance.panel.view', 'tenant'], ['performance.panel.edit', 'tenant'],
    ['performance.panel.rater_names', 'tenant'], ['performance.panel.rules', 'tenant'],
    // Email is the super admin's, every page (slice 6)
    ['performance.outbox.view', 'tenant'], ['performance.email_settings.edit', 'tenant'],
    // every import is the super admin's, four steps, backup first (slice 8)
    ['performance.kpi_import.view', 'tenant'], ['performance.kpi_import.act', 'tenant']],
};

export function midyearScopesFor(roles: readonly CoreRole[], ability: MidYearAbility): CoreScope[] {
  const out = new Set<CoreScope>();
  for (const r of roles) for (const [a, s] of MIDYEAR_PERMISSIONS[r]) if (a === ability) out.add(s);
  return [...out].sort();
}

export function midyearCan(roles: readonly CoreRole[], ability: MidYearAbility): boolean {
  return midyearScopesFor(roles, ability).length > 0;
}
