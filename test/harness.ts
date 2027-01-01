import {profileTestPhase} from './profile';
import { createEntitlementTemplate, createEligibilityRule } from '../core/entitlement-template';
import type { ServiceBand } from '../core/leave-compute';
import type { OrgCriteria } from '../core/org-criteria';
/** Test harness: owner-role DB access for setup/seed/reset + migration of the test DB. */
import { and, asc, eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { randomUUID } from 'node:crypto';
import { createDb, client as appClient, type SessionContext } from '../db/client';
import { openImportWorkerOwner } from '../db/worker-connection';
import * as schema from '../db/schema';
import { legacyEnabledModulesIn, legacyEnabledSettingsIn } from '../packs/catalog';
import { resolveEntitlementsTx } from '../core/entitlements';
import type { EntitlementSnapshot } from '../core/entitlement-types';
import { isFixtureResetLockError } from './harness-reset-errors';

// Owner connection (postgres) — bypasses RLS, used only for setup/seed/reset.
export const owner = createDb(process.env.TEST_MIGRATION_DATABASE_URL!);
// The worker's own queue-owner client, exactly as scripts/bank-import-runner.ts opens it. drizzle() rewrites the codecs
// of the client it wraps (json/jsonb parameters pass through as written), so a job driven on `owner.client` can pass
// where the production worker silently differs: a `${JSON.stringify(x)}::jsonb` parameter is encoded a second time
// into a JSON string on this client. Drive worker ticks here when the test is about what the worker writes.
let plainWorkerOwner: ReturnType<typeof openImportWorkerOwner> | null = null;
export const workerOwner = () => (plainWorkerOwner ??= openImportWorkerOwner(process.env.TEST_MIGRATION_DATABASE_URL!));

const ALL_TABLES = [
  'reward_offcycle_year',
  'reward_unit_limit_pin','reward_limit_version',
  'reward_config_change',
  'reward_pat_basis',
  'reward_uploaded_adjustment','reward_uploaded_award','reward_uploaded_version','reward_uploaded_review','reward_advisor_suggestion','reward_advisor_setting','reward_advisor_cycle_setting',
  'reward_role_permission_request','reward_role_permission_version',
  'reward_access_view_session','reward_page_grant','reward_role_permission',
  'reward_setup_cycle','reward_unit_setup','reward_company_year_review','reward_plan_company','reward_plan_setup',
  'reward_snapshot_comp_movement','reward_pat_version','reward_library_revision_audit','reward_library_version','reward_library','reward_setup_grant',
  'job_architecture_import_preview', 'job_architecture_suggestion', 'job_architecture_jd_publication_history', 'job_architecture_jd_publication', 'job_architecture_position_revision', 'job_architecture_catalogue_revision', 'job_architecture_outlier',
  'job_architecture_proposal', 'job_architecture_seat',
  'company_registration_classification',
  'information_payslip_snapshot',
  'app.assistant_question_budget',
  'payroll_individual_import_job', 'payroll_txn_import_outcome', 'payroll_txn_import_attempt',
  'reward_senior_evidence','reward_senior_award','reward_governance_public','reward_governance_history','reward_governance',
  'mobile_integrity_key',
  'mobile_integrity_challenge', // Tenant claims reset; migration-owned installation identity remains stable.
  'app_request_budget', // Shared admission state has no tenant FK; reset explicitly between cases.
  'login_presentation',
  'employment_cost_allocation_row','employment_cost_allocation_set','employment_cost_allocation_head',
  'job_document_attachment','job_document_review','job_document_audit','job_document_revision','job_document_form','job_document',
  // Person-wide disclosure choices survive cosmetic resets, but never a test-fixture reset.
  'employee_home_person_privacy_revision',
  // ESS pending photo bytes must not survive a fixture reset.
  'profile_photo_proposal','profile_change_attachment',
  'lc_onboarding_case_revision','lc_onboarding_private_revision','lc_onboarding_notice','lc_onboarding_config','lc_onboarding_config_history','lc_onboarding_case','lc_onboarding_private','lc_onboarding_note','lc_onboarding_seen',
  // Explicitly clear managed cases and transaction custody/notification receipts between fixtures.
  // The singleton verifier is installation configuration, provisioned explicitly by its fixture.
  'resignation_journey_file','resignation_journey','app.resignation_runtime_state','app.resignation_notification_receipt',
  'system_label_collision_baseline', 'system_label_criteria_epoch',
  'overtime_pattern_epoch','overtime_pattern','overtime_pattern_version','overtime_pattern_version_company','overtime_pattern_version_state','overtime_pattern_legacy_binding','overtime_pattern_assignment','overtime_pattern_assignment_employment',
  'app.attendance_policy_company_epoch','attendance_policy_request_contract',
  'attendance_formula_ot_binding_day','attendance_formula_ot_binding_result','attendance_formula_ot_binding',
  'attendance_formula_result_event','attendance_formula_result',
  'attendance_overtime_policy_part','attendance_overtime_source','attendance_overtime_personnel_context','attendance_overtime_calculation','attendance_overtime_calculation_evidence','attendance_overtime_line','overtime_source_settlement',
  'custom_report_occurrence','custom_report_schedule','custom_report_run',
  'ai_model_run', 'ai_control_policy', 'app.ai_agent_action_pause',
  'performance_assessment_guide_use',
  'hr_orchestration_case',
  'performance_assessment_profit_achievement',
  'performance_assessment_summary',
  'performance_assessment_catalogue','performance_assessment_reminder_run','performance_assessment_reminder_recipient','performance_assessment_reminder_epoch',
  'performance_onehr_cycle', 'performance_onehr_review', 'performance_onehr_panel', 'performance_onehr_calibration', 'performance_onehr_calibration_entry', 'performance_onehr_plan', 'performance_onehr_evidence', 'performance_onehr_result',
  'leave_approval_cc_delivery', 'attendance_workflow_cc_delivery', 'attendance_workflow_preview', 'attendance_workflow_template', 'attendance_workflow_setting', 'attendance_workflow_request', 'attendance_workflow_decision',
  'reward_company_exclusion','reward_access_source_epoch','reward_access_bootstrap','reward_access_observation','reward_access_request','reward_cycle', 'reward_unit', 'reward_member', 'reward_entry', 'reward_decision', 'reward_calendar',
  // Approved Review Plans and history have explicit fixture-reset ownership (ADR-0071).
  'reward_plan_year_company','reward_plan_year','reward_person_history',
  'app.reward_review_plan_write_lease','app.reward_review_plan_company_outbox',
  'mobile_design_draft', 'mobile_design_release',
  'tenant', 'company', 'company_logo', 'person', 'position', 'department', 'cost_center', 'employment',
  'assignment', 'reporting_line', 'leave_type', 'leave_ledger',
  // 491c499f — the adjustment batch header. leave_ledger.adjustment_batch_id points AT it, so it must
  // be truncated too: leaving it out lets a batch row survive between files and the next test's
  // "recent adjustments" list reads a batch whose ledger rows are gone. This is the ADR-0071 leak
  // the comment below records, and it is why the list is edited whenever a leave table is added.
  'leave_adjustment_batch',
  'leave_request', 'leave_request_date', 'leave_cancellation_request',
  // r301 (83511d3b) — a cancellation's copied approval chain (migration 0471). Listed explicitly per the
  // convention above: a leaked pending step would put a phantom level in front of a later file's decision.
  'leave_cancellation_step',
  'app_user', 'role_assignment', 'domain_event', 'app_external_identity', 'app_identity_session', 'app_internal_auth_record', 'deployment_identity_operator', 'app_manual_identity_enrollment',
  'compensation', 'employee_statutory_my', 'people_general_policy', 'people_nric_admission', 'tenant_counter',
  // ADR0128: explicitly reset both legacy and versioned System Testing records.
  'test_execution_attachment', 'test_catalogue_update', 'test_run', 'test_execution', 'test_assignment', 'test_case_version', 'test_case',
  // Board 773bab8f — Support Tickets (migration 10130).
  'support_ticket_upload', 'support_ticket_attachment', 'support_ticket_event', 'support_ticket_message', 'support_ticket', 'support_ticket_counter',
  'feedback_attachment', 'feedback_plan_revision', 'feedback_block', 'feedback_request',
  // 6d671f44 — Create New Employee drafts (migration 0337). Listed explicitly rather than left to the
  // TRUNCATE ... CASCADE from `tenant`: the ADR-0071 note below is what happens when a table is only
  // ever cleared by accident.
  // 85115f2d (10630) — Hiring Default Templates, and which one a draft was filled in from.
  'employee_draft_hiring_template', 'employee_draft', 'hiring_default_template',
  // 59c30760 (11050) — the Auto Email Address Generator: a surviving switch would refuse a shared address in a later test file.
  'work_email_template_company', 'work_email_template', 'work_email_setting',
  // 476f23ed — the movement event-type catalogue (migration 0340). Explicit for the same reason as the
  // line above: a surviving overlay row would rename or switch off an event type for a later test file,
  // and the symptom would be a movement that "disappeared" from Employment History with no obvious cause.
  'movement_event_type',
  // 1d58019a — the termination-reason overlay (migration 0721), explicit for the same reason: a surviving
  // row would rename or switch off a reason for a later test file.
  'termination_reason',
  // 1d58019a Step 2 (migration 0722) — per-type reason lists, Field Controls and movement documents. A
  // surviving rule would silently narrow the New Event form (or refuse a movement) in a later test file.
  'movement_type_termination_reason', 'movement_type_field_rule', 'movement_attachment',
  'holiday', 'holiday_group_holiday', 'attendance', 'attendance_policy', 'travel_request',
  'letter_verification_rate','letter_access_token','letter_recipient_event','letter_artifact','letter_approval_decision','letter_revision','letter_record','letter_job','letter_counter','letter_generation_batch','letter_template_field','letter_template_version','letter_template','letter_merge_field_version','letter_policy_version','letter_asset','letter_capability_grant',
  'import_attempt_event','bank_import_row', 'bank_import_chunk', 'bank_import_job', 'import_attempt_item','import_attempt',
  'payroll_tax_basis_revision', 'payroll_tax_basis_event', 'payroll_tax_basis_batch', 'payroll_tax_basis_preview',
  'payroll_tax_basis_revision','payroll_tax_basis_event','payroll_tax_basis_batch','payroll_tax_basis_preview',
  'payroll_history_import_event','payroll_history_import_revision','payroll_history_import_snapshot','payroll_history_import_record','payroll_history_import_attempt',
  'pay_formula_evaluation','pay_formula_event','pay_formula_test','pay_formula_revision','pay_formula_accumulation','pay_formula',
  'payroll_batch', 'payslip', 'payroll_input', 'payroll_individual_txn', 'employee_cp38', 'company_statutory_my',
  'payroll_leave_exception', 'employment_holiday_calendar',
  'payroll_policy',
  'statutory_ruleset', 'statutory_pack', 'statutory_signing_key', 'statutory_pack_sync_log',
  'claim_type', 'claim_policy', 'claim_request', 'claim_attachment',
  'employee_loan', 'loan_repayment',
  'performance_goal', 'review_goal', 'performance_checkin', 'peer_feedback_request', 'peer_feedback', 'calibration_session', 'calibration_entry', 'performance_attachment',
  // cf21e554 — shift_ot_window cascades from `shift`, but it is listed EXPLICITLY for the reason recorded
  // throughout this list: a table only ever cleared as a side effect is a table that stops being cleared
  // the day the cascade path changes. A leaked window would also switch a later test file's shift onto the
  // clock-time OT basis, and the symptom would be an overtime figure that is wrong for no visible reason.
  'shift', 'shift_ot_window', 'roster_assignment',
  // 18504ca6 — the dated shift-arrangement ladder (migration 0421). Listed EXPLICITLY per the convention
  // above: a leaked period would answer "which shift was this person on" for a LATER test file's employment
  // and silently re-measure its attendance against a shift that file never created.
  'employment_shift_arrangement',
  // cc6006e7 (10570) — toil_request_member cascades from its policy, listed explicitly per the convention above.
  'toil_request_member', 'toil_policy', 'toil_accrual', 'location',
  'clocking_location', 'employee_clocking_location',
  // 5249d43f — registered clocking devices: truncate between test files (the global unique token index
  // means a leaked row can't collide, but a surviving device would make a later gate test false-green).
  'employee_device', 'attendance_clock_capture', 'attendance_attention_review',
  'notification', 'notification_pref', 'notification_delivery', 'notification_cursor', 'notification_event_processing', 'notification_email_policy',
  'account_email_delivery',
  'email_design_version', 'email_design', 'email_asset',
  // 6e122302 — the Notice Board. `notice_recipient` cascades from `notice`, but BOTH are listed for the
  // ADR-0071 reason recorded further down: a table only ever cleared as a side effect is a table that
  // stops being cleared the day the cascade path changes. A surviving notice would also make a later
  // file's dashboard card or popup read a notice whose recipients belong to a deleted tenant.
  'notice', 'notice_recipient', 'notice_revision','notice_attachment','notice_acknowledgement',
  // 6e9a126e — the entitlement redesign's three tables. Listed explicitly per the convention above: a
  // leaked template would trip the (tenant, leave_type, lower(name)) partial-unique index in a later test
  // file, and a leaked archive row would be counted by the listing/CSV assertions.
  'entitlement_template', 'entitlement_eligibility_rule', 'entitlement_reset_archive',
  // 16282297 (10040) — a named selection's members. Cascades from its rule, listed explicitly per the convention above.
  'entitlement_eligibility_member',
  // 1472380d (11150) — the employees taken out of a table chosen by group. Cascades from its rule too, listed for the same reason.
  'entitlement_eligibility_exclusion',
  // df384f3d (10930) — the reasons ticked for a leave type. Before the reasons and the leave types it names.
  'leave_type_reason',
  // dea9ee30 (11080) — a leave type's automatic entitlement schedule. Before the leave types and the logins it names.
  'leave_type_schedule',
  // 80f9d462 (11170) — which part of the year a leave type gives a joiner and a leaver. Before the leave types and the logins it names.
  'leave_type_proration_rule',
  // f03e1456 (10190) — the leave reason list: a leaked name would trip the (tenant, lower(name)) unique index later.
  'leave_reason',
  // 6e7d2d2f (10180) — Payroll Transaction Submission: grants, reviewers, submissions and their children, listed explicitly.
  'payroll_txn_submission_action', 'payroll_txn_submission_attachment', 'payroll_txn_submission_line_version', 'payroll_txn_submission_line',
  'payroll_txn_submission', 'payroll_txn_submitter_pay_item', 'payroll_txn_submitter_grant', 'payroll_txn_submission_reviewer',
  // 6e7d2d2f (10480) — the configurations that give access, and which of them a submission was sent under.
  'payroll_txn_submission_check_line', 'payroll_txn_submission_check',
  'payroll_txn_submission_config_use', 'payroll_txn_submission_config_pay_item', 'payroll_txn_submission_config_master', 'payroll_txn_submission_config',
  // 6e7d2d2f (10210) — a company's monthly cut-off day for Transaction Submissions.
  'payroll_txn_submission_setting',
  // AI-native P1-6 (10270) — an AI Centre team's autonomy choice and its people.
  'ai_team_setting', 'ai_team_member',
  // AI-native P1-7 (10280) — a team's standard time per kind of work.
  'ai_team_standard_time',
  // AI-native P4-3 (10500) — a customer's own teams.
  'ai_own_team',
  // 7ee0135e Stage 2 (10330) — the entitlement tables a Job Grade period had as it ended.
  'benefit_period_snapshot',
  // 7ee0135e revision 3 (10700) — the day an employee's leave follows their current Job Grade.
  'employment_leave_benefit_date',
  // PR 718 (10710) — Performance Core: the KPI record, its corrections and the released results.
  'onehr_kpi_correction', 'onehr_kpi_line', 'onehr_kpi_plan', 'onehr_result_history',
  // b0cdd1da (10780) — OT Claimable Condition: the decision of each request, the templates, their versions and salary ranges.
  'overtime_claim_decision', 'overtime_claim_version_salary', 'overtime_claim_template_version', 'overtime_claim_template',
  // 9f9e4adb (10890) — the dates behind an attendance line of payroll, and the settings they come from.
  'payroll_attendance_deduction_day', 'attendance_deduction_revision',
  // 12010 to 12030 — Performance Year-End: the release, the calculation's inputs and the re-pin queue.
  'onehr_ye_person', 'onehr_ye_cycle', 'onehr_ye_user_role', 'onehr_ye_user_role_module', 'onehr_ye_cycle_exclusion', 'onehr_ye_cycle_participant',
  'onehr_ye_pbt_achievement', 'onehr_ye_cycle_module', 'onehr_ye_offline_result', 'onehr_ye_app_setting', 'onehr_ye_assignment', 'onehr_ye_buceo_seat', 'onehr_ye_chair_lock', 'onehr_ye_report_release',
  'onehr_ye_result_release', 'onehr_ye_talent_release', 'onehr_ye_leader_release', 'onehr_ye_result_pin', 'onehr_ye_rating_record',
  'onehr_ye_pm_group_member', 'onehr_ye_tb_round', 'onehr_ye_calib_unit_join', 'onehr_ye_activity_log', 'onehr_ye_pm_bg_config', 'onehr_ye_kpi_target',
  'onehr_ye_kpi_target_approver', 'onehr_ye_kpi_approval', 'onehr_ye_kpi_result', 'onehr_ye_kpi_nr', 'onehr_ye_cycle_band', 'onehr_ye_cycle_band_rule',
  'onehr_ye_cycle_band_rule_dept', 'onehr_ye_cycle_band_rule_person', 'onehr_ye_rating_band', 'onehr_ye_band_rule', 'onehr_ye_band_rule_dept',
  'onehr_ye_split_year', 'onehr_ye_calib_session', 'onehr_ye_calib_adjustment', 'onehr_ye_group_lock', 'onehr_ye_bu_lock', 'onehr_ye_late_band_pin',
  'onehr_ye_pm_group', 'onehr_ye_calib_bu_group', 'onehr_ye_calib_bu_group_unit', 'onehr_ye_calib_bu_group_person', 'onehr_ye_calib_bu_group_left',
  'onehr_ye_calib_bu_group_out', 'onehr_ye_calib_bu_panel', 'onehr_ye_calib_bu_panel_unit', 'onehr_ye_calib_bu_panel_weight', 'onehr_ye_talent_history',
  'onehr_ye_response', 'onehr_ye_cycle_statement', 'onehr_ye_tc_assessment', 'onehr_ye_tc_assignment', 'onehr_ye_tc_score', 'onehr_ye_tc_band_weight',
  'onehr_ye_repin_queue',
  // 94b2edd0 (10440) — the overtime rules check, its rows and reasons, and the switch.
  'overtime_rules_switch', 'overtime_rules_comparison_group_acceptance', 'overtime_rules_comparison_acceptance', 'overtime_rules_comparison_amount', 'overtime_rules_comparison_line',
  'overtime_rules_comparison',
  // cd72cebb (10460) — a shift's Auto Pre-Planned Overtime revisions, listed explicitly.
  'shift_auto_overtime',
  'shift_auto_overtime_run',
  // 9f7e15ef (10640) — one overtime application of several dates, listed explicitly.
  'overtime_application',
  // cd72cebb (10470) — the check before a shift's overtime windows end, listed explicitly.
  'shift_ot_window_comparison', 'shift_ot_window_comparison_company', 'shift_ot_window_comparison_line',
  'shift_ot_window_comparison_acceptance', 'shift_ot_window_comparison_company_acceptance',
  'tp1_relief', 'employee_tp3_draft',
  'employee_dependent',
  // 23ad620e — emergency-contact register: a leaked live 'primary' row would trip the partial unique
  // index (person_emergency_contact_one_primary_uq) in a later test file. CASCADE from `person` would
  // reach it, but the two tables above are listed explicitly for the same reason and this one matches.
  'person_emergency_contact',
  // a949184a — qualification register: a leaked live is_highest row would trip the partial unique index
  // (employee_qualification_one_highest_uq) across test files.
  'employee_qualification',
  // 0110 — leaking review rows across tests would make the partial-unique index throw spuriously
  // (order-dependent false-green/false-red). Must be truncated between tests.
  'employment_review',
  // 6522d26a — reminder dedup rows + letter documents: a leaked (review, offset) row would trip the
  // unique index (or make a reminder-sweep test see a phantom "already sent") across test files.
  'employment_review_reminder', 'review_document',
  // ADR-0069 — leave encashment: leaking a frozen snapshot across tests would make the partial unique
  // index (employment_id, leave_type_id) WHERE status='frozen' throw spuriously.
  'leave_encashment_policy', 'leave_encashment_snapshot',
  // ADR-0071 — leave-approval rule matrix: these two were MISSING from ALL_TABLES, so resetDb() never
  // truncated them between test files (a currently-live isolation bug). A rule/BU row from an earlier test
  // file would silently survive and match (or throw the wildcard-unique index) in a later one.
  'leave_approval_policy', 'business_unit',
  // 6fadb036 (R17) — reusable approval templates: truncate between test files (same isolation reason as
  // leave_approval_policy above; a surviving template + its unique-name index would collide across files).
  'leave_approval_template',
  // ADR-0072 — real auth: invitations must be truncated between tests, and the global unique index on
  // app_user.workos_user_id would otherwise let a leaked subject collide across test files.
  'app_invitation',
  // ADR-0072 — attendance allowance policy (a leaked row would trip the partial-unique code index).
  'attendance_allowance_policy', 'attendance_allowance_version', 'attendance_allowance_result',
  'attendance_allowance_result_revision','attendance_allowance_transfer','payroll_attendance_allowance_source',
  // ADR-0073 — shared system labels junction: a leaked (label_id, company_id) row would trip the unique
  // index (or make a resolver test see a phantom shared label) across test files.
  'label_company_assignment',
  // 7d309da7 — Personnel profile dropdown catalog: a leaked option row would trip the
  // (tenant, category, value) unique index (or make a seed-idempotency test see phantom rows).
  'profile_option',
  // 9aa894a4 — Leave Year Configuration: a leaked row would trip the (tenant, year) unique index across
  // test files.
  'leave_year_config',
  // f018ce8d — general employee document store: truncate between test files so a leaked bytea row
  // doesn't survive into a later file's count/RLS assertions.
  'employee_document',
  // 88e94371 — attendance-rule library: a leaked rule (or its OT rows) would trip the per-company default /
  // name unique indexes across test files. CASCADE from company already clears them, but list explicitly.
  'attendance_rule', 'attendance_rule_ot_row', 'attendance_rotation',
  // 3d0031e6 — Employee ID Auto Running Number Setup: a leaked active config would trip the partial
  // one-active-per-scope unique indexes (or make a later hire auto-generate unexpectedly) across test files.
  'employee_id_config',
  // R46 orgbank (84719377) — company bank accounts + per-authority statutory payment config. Both cascade
  // from company, but list them explicitly: a leaked row would trip the one-primary-per-company partial
  // unique index / the (company, authority) unique index across test files.
  'company_bank_profile', 'company_statutory_authority',
  // 0280 — scheduled-actions run log. GLOBAL (no tenant_id) and never seeded, so nothing CASCADEs it
  // away: without this entry a run row written by one test file would survive into every later file
  // that calls resetDb, exactly the ADR-0071 isolation bug documented above.
  'job_run',
  // 0295 — operator console provisioning queue. GLOBAL (no tenant_id); its tenant_id column is a RESULT
  // FK, so truncating `tenant` would cascade it away, but list it explicitly per the convention above:
  // a request row leaking between test files would be counted by the RLS/claim assertions.
  'tenant_provision_request',
  // ADR-0077 slice 1 — entitlement + settings rows. All of these would CASCADE from `tenant` (or from
  // `tenant_provision_request`) anyway, but they are listed explicitly per the convention above: a
  // leaked entitlement row would silently change what a later test file's module gate resolves to,
  // which is the hardest class of cross-file bug to attribute.
  //
  // `module` and `setting_definition` are DELIBERATELY ABSENT. They are installation-wide CATALOGS
  // seeded once into the template by scripts/seed-catalogs.ts (C11), not test data — truncating them
  // here would empty the catalog on the first resetDb() and every later FK insert would fail.
  'tenant_module', 'tenant_setting', 'subscription', 'subscription_line', 'usage_snapshot',
  'platform_user', 'tenant_provision_request_module',
  // ADR-0082 slice 2 — the assistant substrate (migration 0451). Listed explicitly per the convention
  // above rather than left to the CASCADE from `tenant`: a leaked assistant_grant row would silently
  // grant a later test file's user the assistant, and a leaked assistant_usage row would make a budget
  // test see a ceiling already consumed.
  'assistant_grant', 'assistant_exchange', 'assistant_budget', 'assistant_usage',
];

/**
 * No-op since the template-database switch (test/global-setup.ts): this worker's database was stamped from
 * an already-migrated template, so there is nothing left to apply.
 *
 * Kept as an exported function because 247 test files call it in `beforeAll`. Those calls used to re-read
 * and hash all ~233 migrations apiece just to discover they had no work to do, which was the single largest
 * cost in the suite. Deleting the call sites would be a 247-file diff for no behavioural gain, so the
 * function stays and simply returns.
 */
export async function migrateTestDb() {
  // Intentionally empty — see the note above.
}


/**
 * The ~100-table TRUNCATE, made to fail FAST and retry instead of hanging.
 *
 * ## The bug this fixes, measured 2026-08-06
 *
 * There are TWO connection pools open on every worker database: `owner` (this file, used for the
 * TRUNCATE) and the application's own pool in db/client.ts, which every `withTenant` call in the code
 * under test uses. Both are up to ten connections.
 *
 * `TRUNCATE ... CASCADE` takes an AccessExclusiveLock on all ~100 tables. If ANY app-pool connection
 * still holds a lock from the test that just finished, the TRUNCATE queues behind it — and because it
 * already holds locks of its own by then, the two can deadlock outright. The server log shows exactly
 * that: "Process A waits for AccessExclusiveLock ... blocked by process B. Process B waits for
 * RowShareLock ... blocked by process A."
 *
 * Without a lock_timeout that wait is UNBOUNDED, so what should be a fast reset became a 15-minute hang
 * that vitest eventually reported as "Hook timed out in 30000ms" — in `beforeEach`, in whichever file
 * happened to draw the short straw. A full run produced seventeen such failures across nine unrelated
 * files, with ZERO assertion failures among them. Every one of them was this.
 *
 * ## Why a timeout + retry rather than something cleverer
 *
 * `lock_timeout` turns an unbounded wait into a fast, named failure, and a lock held by a
 * just-finished test clears in milliseconds — so a couple of retries is all it takes. The last attempt
 * terminates any OTHER backend on this database first: between tests nothing should legitimately be
 * in flight, so a connection still holding locks is either a leak or a straggler, and postgres.js
 * transparently reconnects the app pool afterwards.
 *
 * What this deliberately does NOT do is raise the hook timeout, which would hide the wait rather than
 * remove it, and would keep every one of those runs 15 minutes long.
 */
async function truncateAllTables(): Promise<void> {
  const sqlText = `TRUNCATE ${ALL_TABLES.join(', ')} RESTART IDENTITY CASCADE`;
  const ATTEMPTS = 3;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      // ONE transaction, deliberately. `SET LOCAL` only has meaning inside a transaction, and the pool
      // gives no guarantee that a bare SET and the TRUNCATE that follows land on the SAME connection —
      // so setting it separately could time out a different connection and leave this one unbounded.
      // Sending both in one multi-statement string does not work either: drizzle's execute goes through
      // the extended protocol, which refuses multiple commands.
      await owner.db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
        // Fixture-only reset emits thousands of expected cascade NOTICEs. Keep WARNING/ERROR visible;
        // LOCAL restores the original message level before any test or migration assertion runs.
        await tx.execute(sql`SET LOCAL client_min_messages = 'warning'`);
        // Refuse a lingering transaction before TRUNCATE holds a partial lock set.
        // Both statements stay in this transaction, so successful locks survive through the reset.
        await tx.execute(sql.raw(`LOCK TABLE ${ALL_TABLES.join(', ')} IN ACCESS EXCLUSIVE MODE NOWAIT`));
        await tx.execute(sql.raw(sqlText));
      });
      return;
    } catch (e) {
      // DrizzleQueryError.message contains SQL; only the underlying lock conflict is retryable.
      if (!isFixtureResetLockError(e) || attempt === ATTEMPTS) throw e;
      // Last try: clear anything else still attached to this database, then go again.
      if (attempt === ATTEMPTS - 1) {
        await owner.db
          .execute(
            sql`select pg_terminate_backend(pid) from pg_stat_activity
                where datname = current_database() and pid <> pg_backend_pid()`,
          )
          .catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 250 * attempt));
    }
  }
}

export async function resetDb() { return profileTestPhase('reset', resetDbImpl); }

async function resetDbImpl() {
  // Overrides are per-test state; leaking them across files is the ADR-0071 isolation bug in a new coat.
  clearHarnessEntitlementOverrides();
  await truncateAllTables();
  // ADR-0072: TRUNCATE tenant also drops the reserved system tenant that pre-auth auth events FK to
  // (app.append_auth_event stamps tenant 0…0 for login-failed / reset-request). Re-seed it (idempotent)
  // so the auth-audit writer keeps working across tests. Real tenants are seeded per-test as usual.
  await owner.db.execute(
    sql`INSERT INTO tenant (id, workos_org_id, name)
        VALUES ('00000000-0000-0000-0000-000000000000'::uuid, 'org_system_auth_audit', 'System (auth audit)')
        ON CONFLICT (id) DO NOTHING`,
  );
}

export async function closeAll() { return profileTestPhase('close', closeAllImpl); }

async function closeAllImpl() {
  await appClient.end({ timeout: 5 });
  await owner.client.end({ timeout: 5 });
  const worker = plainWorkerOwner;
  plainWorkerOwner = null;
  await worker?.end({ timeout: 5 });
}

export type Base = {
  tenantId: string;
  companyId: string;
  deptA: string;
  deptB: string;
  positionId: string;
  costCenterId: string;
  annualLeaveTypeId: string;
  adminUserId: string;
};

export async function seedBase(): Promise<Base> { return profileTestPhase('seed', seedBaseImpl); }

async function seedBaseImpl(): Promise<Base> {
  const [t] = await owner.db
    .insert(schema.tenant)
    .values({ workosOrgId: `org_${randomUUID()}`, name: 'Acme Group' })
    .returning({ id: schema.tenant.id });
  const tenantId = t.id;
  const [c] = await owner.db
    .insert(schema.company)
    .values({ tenantId, legalName: 'Acme Sdn Bhd' })
    .returning({ id: schema.company.id });
  const [da] = await owner.db
    .insert(schema.department)
    .values({ tenantId, companyId: c.id, name: 'Finance' })
    .returning({ id: schema.department.id });
  const [dbp] = await owner.db
    .insert(schema.department)
    .values({ tenantId, companyId: c.id, name: 'Operations' })
    .returning({ id: schema.department.id });
  const [pos] = await owner.db
    .insert(schema.position)
    .values({ tenantId, companyId: c.id, title: 'Executive' })
    .returning({ id: schema.position.id });
  const [cc] = await owner.db
    .insert(schema.costCenter)
    .values({ tenantId, companyId: c.id, code: 'CC1', name: 'HQ' })
    .returning({ id: schema.costCenter.id });
  const [lt] = await owner.db
    .insert(schema.leaveType)
    // Configurable Negative Leave Balance Validation (0ef0defd): the PRODUCTION default for the new
    // allow_negative_balance column is false (block over-application at submission). The shared test fixture,
    // however, has always submitted leave against this ANNUAL type WITHOUT seeding a ledger balance — dozens of
    // balance-agnostic tests (backdating, documents, eligibility, approvals, …) rely on that. So the fixture
    // opts ANNUAL OUT of the submit-time balance gate (true) to preserve those tests unchanged; tests that
    // specifically exercise the balance gate create their own type and set the flag explicitly. The
    // approval-time guard (finalizeLeaveApproval) is unaffected by this flag and still fires as before.
    // r301 (83511d3b, migration 0471): `employeeCancelApproved: true` for the same reason — the fixture is a
    // leave type that EXISTED before 0471, and every such type reads true (today's behaviour). The column
    // DEFAULT is false (types created from now on start switched off), so leaving it out would switch
    // cancellation off for every test that gives back approved Annual Leave. Tests of the switch itself set it.
    // AI-native S6b: `aiSensitive: false`, as 9500 and the seed mark Annual Leave. The column DEFAULT is true (a new type
    // keeps its name from the AI until an administrator clears the mark), so leaving it out would withhold "Annual Leave"
    // from every AI turn test. Tests of the mark create their own types.
    .values({ tenantId, code: 'ANNUAL', name: 'Annual Leave', paid: true, allowNegativeBalance: true, employeeCancelApproved: true, aiSensitive: false })
    .returning({ id: schema.leaveType.id });
  // No default leave_policy here: policies now genuinely override the statutory floor
  // (max(floor, policy) at grant), so the base tenant stays floor-only and tests that
  // exercise policies create their own.
  const [au] = await owner.db
    .insert(schema.appUser)
    .values({ tenantId, workosUserId: `user_${randomUUID()}`, personId: null })
    .returning({ id: schema.appUser.id });
  await owner.db
    .insert(schema.roleAssignment)
    .values({ tenantId, appUserId: au.id, companyId: null, role: 'hr_admin' });

  // ADR-0077 slice 1 — the tenant's default entitlements and settings, via the OWNER connection (both
  // tables are SELECT-only or scope-gated to ai_hr_app by design, migration 0313).
  //
  // THE SET IS NOT DEFINED HERE. It is `LEGACY_ENABLED_MODULE_CODES` / `LEGACY_ENABLED_SETTINGS` in
  // packs/catalog.ts, shared with migration 0313's backfill (existing tenants) and db/seed.ts (the demo
  // tenant) — because a parity set that only the test harness knows is not parity, it is a fixture that
  // makes the suite agree with itself while production diverges. That was the original shape of this
  // comment and it was wrong.
  //
  // NARROWED BY THE LIVE ENV, and that is the point rather than a shortcut. The deployment parity set
  // and the set THIS PROCESS runs with are different, because test/env.ts deliberately deletes
  // MULTI_CYCLE_PAYROLL_ENABLED / TYPED_PAY_COMPONENTS_ENABLED / PAYROLL_RESET_ENABLED so the suite
  // exercises the legacy payroll path. Seeding ACTIVE rows for those would be the OPPOSITE of parity —
  // it would switch multi-cycle payroll on for 299 test files the moment slice 3 reads rows instead of
  // env. `legacyEnabledModulesIn(process.env)` makes the row and the flag agree in every environment,
  // including the files that opt a flag in per-test before calling seedBase.
  //
  // WHERE THIS DIVERGES, AND IT IS NOT FOUR FILES. This comment used to name four (the
  // NOTIFICATIONS_ENABLED deleters) as the sole exception. The real number is 46, because the seed set
  // is computed ONCE, here, in beforeEach — while most opt-in files mutate their gate INSIDE the test
  // body, i.e. after this ran. Ordering, not intent, decides whether a row exists:
  //   - test/payroll-reset.test.ts sets PAYROLL_RESET_ENABLED BEFORE seedBase → it gets a row;
  //   - test/multicycle-kernel.test.ts sets MULTI_CYCLE_PAYROLL_ENABLED AFTER → it does not.
  // And the SETTING axis is EMPTY for everyone: test/env.ts deletes all nine tracked gates, so
  // `legacyEnabledSettingsIn` returns the empty set and no test tenant in the suite carries a
  // tenant_setting row until a test writes one with `setSetting`.
  //
  // That last sentence used to read "…and nothing sets PAYROLL_UNLOCK_ENABLED or
  // INDIVIDUAL_TXN_PAY_ENABLED", which was a claim about an UNTRACKED file (test/env.ts loads
  // `.env.local`) that .env.example directly contradicted — it ships PAYROLL_UNLOCK_ENABLED
  // uncommented, and a developer who copied it seeded a tenant_setting row into every test tenant and
  // into adminCtx's snapshot while CI ran with neither. test/env.ts now deletes the whole set and
  // test/module-catalog-drift.test.ts → "the suite's entitlement BASELINE is empty" ASSERTS it, so this
  // paragraph describes a pinned fact rather than a hope about someone's machine.
  //
  // Both facts are now ASSERTED rather than described: `test/module-catalog-drift.test.ts` →
  // 'the slice-3 worklist is a pinned inventory' greps every test file for a mutation of a tracked gate
  // and pins the file→gates map. That map IS slice 3's worklist — each listed file needs a matching
  // `setModule` / `setSetting` call when its gate stops being an env read — and a new file that mutates
  // a gate turns the suite red until it is added, instead of surfacing as an unattributed failure two
  // slices later. Prose could not be trusted with this: it was wrong by an order of magnitude.
  const modules = legacyEnabledModulesIn(process.env);
  if (modules.length > 0) {
    await owner.db.insert(schema.tenantModule).values(
      modules.map((moduleCode) => ({ tenantId, moduleCode, status: 'active' })),
    );
  }
  const settings = legacyEnabledSettingsIn(process.env);
  if (settings.length > 0) {
    await owner.db.insert(schema.tenantSetting).values(
      settings.map(({ key, value }) => ({ tenantId, key, value, source: 'platform' })),
    );
  }

  return {
    tenantId,
    companyId: c.id,
    deptA: da.id,
    deptB: dbp.id,
    positionId: pos.id,
    costCenterId: cc.id,
    annualLeaveTypeId: lt.id,
    adminUserId: au.id,
  };
}

export async function createAppUser(
  tenantId: string,
  personId: string | null,
  role: 'employee' | 'manager' | 'hr_admin' | 'super_admin',
): Promise<string> {
  const [u] = await owner.db
    .insert(schema.appUser)
    .values({ tenantId, workosUserId: `user_${randomUUID()}`, personId })
    .returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId, appUserId: u.id, companyId: null, role });
  return u.id;
}

export async function ledgerBalance(employmentId: string, leaveTypeId: string): Promise<number> {
  const [row] = await owner.db
    .select({ bal: sql<string>`coalesce(sum(${schema.leaveLedger.days}), 0)` })
    .from(schema.leaveLedger)
    .where(
      and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, leaveTypeId)),
    );
  return Number(row?.bal ?? 0);
}

/**
 * The event types appended for an aggregate, IN APPEND ORDER.
 *
 * ⚠️ THE `orderBy` IS LOAD-BEARING AND WAS MISSING UNTIL r252 — 118 test files call this, most of them
 * asserting an exact ordered array, and every one of them was relying on the order Postgres happened to
 * return rows in. That is not a guarantee: without ORDER BY the order is whatever the plan produces, and
 * the plan changes when the data, the statistics or the available INDEXES change.
 *
 * It changed. r252 added `domain_event_recent_idx` for an unrelated reason (the dashboard's activity feed
 * was reading the whole event log), the planner started using it here, and payroll-config.test.ts failed
 * with `created` moved from the front of the array to the back — a green suite going red on a change that
 * could not affect it. The next index, or simply enough rows to flip a plan, would have done the same.
 *
 * `sequence` is a bigserial, so ascending is exactly "the order appendEvent wrote them", which is what
 * every caller means by the array it asserts. Note `latestEventPayload` directly below already sorted by
 * sequence in JS for the same reason — the guarantee was understood there and merely absent here.
 */
export async function eventTypesFor(tenantId: string, aggregateId: string): Promise<string[]> {
  const rows = await owner.db
    .select({ t: schema.domainEvent.eventType })
    .from(schema.domainEvent)
    .where(and(eq(schema.domainEvent.tenantId, tenantId), eq(schema.domainEvent.aggregateId, aggregateId)))
    .orderBy(asc(schema.domainEvent.sequence));
  return rows.map((r) => r.t);
}

/** The payload of the latest (highest-sequence) event of a given type for an aggregate. */
export async function latestEventPayload(
  tenantId: string,
  aggregateId: string,
  eventType: string,
): Promise<Record<string, unknown> | null> {
  const rows = await owner.db
    .select({ payload: schema.domainEvent.payload, seq: schema.domainEvent.sequence })
    .from(schema.domainEvent)
    .where(
      and(
        eq(schema.domainEvent.tenantId, tenantId),
        eq(schema.domainEvent.aggregateId, aggregateId),
        eq(schema.domainEvent.eventType, eventType),
      ),
    );
  if (rows.length === 0) return null;
  rows.sort((a, b) => Number(a.seq) - Number(b.seq));
  return (rows[rows.length - 1].payload ?? null) as Record<string, unknown> | null;
}

/**
 * Turn a module on or off for a tenant (owner connection — the app role can never write these).
 * `status: null` DELETES the row, which is how a test asserts the disabled path: a missing row is
 * disabled (C7), and that is a different state from an explicit `status='disabled'` row.
 *
 * `expiresAt` is the second half of what the resolver actually reads (`expires_at IS NULL OR expires_at
 * > now()`). It is a parameter rather than something a test writes by hand precisely so the in-memory
 * mirror below can stay in step with it: an expired grant that reached the table by raw SQL would read
 * ON through `adminCtx` and OFF through a real session.
 */
export async function setModule(
  tenantId: string,
  moduleCode: string,
  status: 'active' | 'trial' | 'disabled' | null,
  companyId: string | null = null,
  expiresAt: Date | null = null,
): Promise<void> {
  await owner.db.execute(
    sql`DELETE FROM tenant_module WHERE tenant_id = ${tenantId} AND module_code = ${moduleCode}
        AND COALESCE(company_id, '00000000-0000-0000-0000-000000000000'::uuid)
          = COALESCE(${companyId}::uuid, '00000000-0000-0000-0000-000000000000'::uuid)`,
  );
  if (status !== null) {
    await owner.db.insert(schema.tenantModule).values({ tenantId, moduleCode, companyId, status, expiresAt });
  }
  // Mirror it, so a context built AFTER this call sees it (see HARNESS_MODULE_OVERRIDES).
  //
  // An ALREADY-EXPIRED grant is mirrored as absent, matching the resolver. Note the mirror is a
  // point-in-time copy either way: a grant that expires later in the test's wall-clock life stays ON in
  // a snapshot resolved before it lapsed, which is exactly how a real session behaves too.
  const live = status !== null && (expiresAt === null || expiresAt.getTime() > Date.now());
  if (companyId == null) {
    const m = HARNESS_MODULE_OVERRIDES.get(tenantId) ?? new Map<string, string | null>();
    m.set(moduleCode, live ? status : 'disabled');
    HARNESS_MODULE_OVERRIDES.set(tenantId, m);
  } else {
    // THE COMPANY GRAIN, mirrored too (slice 3 review). It used to be dropped with the note "a
    // company-scoped grant needs entitledCtx" — which described a limitation rather than removing one:
    // `toSnapshot` builds `scopedModules` from exactly these rows and `moduleEnabled` step 6 reads them,
    // so a fixture that silently modelled none of it answered a narrower question than the application
    // for the ~247 files that use adminCtx. Mirroring costs nothing and closes the axis.
    const sc = HARNESS_SCOPED_MODULE_OVERRIDES.get(tenantId) ?? new Map<string, Set<string>>();
    const forCode = sc.get(moduleCode) ?? new Set<string>();
    if (live) forCode.add(companyId);
    else forCode.delete(companyId);
    sc.set(moduleCode, forCode);
    HARNESS_SCOPED_MODULE_OVERRIDES.set(tenantId, sc);
  }
}

/**
 * Set a tenant's commercial standing, mirroring it the same way `setModule` mirrors a grant.
 *
 * WHY IT EXISTS (slice 3 review). `moduleEnabled` step 5 is
 * `if (!TENANT_STATUS_GOOD_STANDING.has(snap.tenantStatus)) return false` — the branch that closes EVERY
 * billable module for a suspended or closed tenant, and the branch `toSnapshot`'s
 * TENANT_STATUS_UNRESOLVED fail-closed fix feeds. `harnessSnapshot` hardcoded `tenantStatus: 'active'`,
 * so no test could suspend a tenant and then drive a call through `adminCtx`: the fixture said ON where
 * a real session said OFF. That is the same class of defect as the exemption marker this slice removed,
 * one axis over. Slice 9's suspension overlay hangs off this field, so it needed a fixture before then.
 */
export async function setTenantStatus(
  tenantId: string,
  status: 'active' | 'trial' | 'suspended' | 'closed',
): Promise<void> {
  await owner.db.execute(sql`UPDATE tenant SET status = ${status} WHERE id = ${tenantId}`);
  HARNESS_TENANT_STATUS.set(tenantId, status);
}

/** Set a tenant's value for a setting key (owner connection — bypasses the scope policy on purpose). */
export async function setSetting(tenantId: string, key: string, value: unknown): Promise<void> {
  const sm = HARNESS_SETTING_OVERRIDES.get(tenantId) ?? new Map<string, unknown>();
  sm.set(key, value);
  HARNESS_SETTING_OVERRIDES.set(tenantId, sm);
  await owner.db
    .insert(schema.tenantSetting)
    .values({ tenantId, key, value, source: 'platform' })
    .onConflictDoUpdate({
      target: [schema.tenantSetting.tenantId, schema.tenantSetting.key],
      set: { value, source: 'platform' },
    });
}

/**
 * The snapshot `adminCtx` carries — built from the SAME two helpers `seedBase` uses to decide which
 * rows to insert, so the context and the database cannot disagree.
 *
 * Synthetic and synchronous on purpose: `adminCtx` is called inline by ~247 files and cannot become
 * async without touching all of them. It is safe precisely because it is derived, not guessed —
 * `seedBase` inserts `legacyEnabledModulesIn(process.env)` and `legacyEnabledSettingsIn(process.env)`,
 * and this reads the same two functions against the same env.
 */
/**
 * What `setModule` / `setSetting` have changed for a tenant, mirrored in memory.
 *
 * WHY THIS EXISTS. `adminCtx` is SYNCHRONOUS (247 files call it inline), so its snapshot cannot query
 * the database. Deriving it from `process.env` alone made it agree with a freshly-seeded tenant but
 * NOT with one a test had since modified: a test could `await setModule(t, 'notifications', 'active')`
 * and then dispatch through `adminCtx(b)`, which still answered from the env and never saw the row.
 * That is invisible rather than red — the grant silently does nothing, and on a machine whose
 * .env.local happens to set the flag the test passes for the wrong reason while failing in CI.
 * test/notifications.test.ts was exactly this shape.
 *
 * Mirroring the writes keeps the two in step without making adminCtx async: `setModule` updates the
 * row AND this map, so any context built afterwards reflects it. `entitledCtx` still resolves the real
 * rows and remains the stricter choice; this just removes the trap from the common one.
 */
const HARNESS_MODULE_OVERRIDES = new Map<string, Map<string, string | null>>();
const HARNESS_SETTING_OVERRIDES = new Map<string, Map<string, unknown>>();
/** tenantId → moduleCode → the companyIds holding a live company-scoped grant (`toSnapshot`'s shape). */
const HARNESS_SCOPED_MODULE_OVERRIDES = new Map<string, Map<string, Set<string>>>();
/** tenantId → `tenant.status`. Absent = 'active', which is what `seedBase` inserts. */
const HARNESS_TENANT_STATUS = new Map<string, string>();

/**
 * The statuses that resolve ENABLED — an ALLOW-list, mirroring `snapshotQuery`'s
 * `status IN ('active','trial')` rather than restating it as a deny-list.
 *
 * The first mirror asked "is it null or 'disabled'?" and treated everything else as on. That is not the
 * same predicate: `setModule(t, code, 'suspended')` — or any status a later migration adds to the
 * `tenant_module.status` CHECK — read ON through `adminCtx` and OFF through a real session. A fixture
 * used by ~247 files answering a different question than the application is the exact defect this slice
 * exists to remove, reintroduced one level down; it was latent only because the suite happens to use
 * just 'active' / 'trial' / 'disabled' / null today. `test/entitlement-resolver.test.ts` now asserts the
 * two agree over a status matrix rather than trusting this comment.
 */
const MODULE_STATUS_ENABLED: ReadonlySet<string> = new Set(['active', 'trial']);

/** Cleared by resetDb, so overrides can never leak between test files. */
export function clearHarnessEntitlementOverrides(): void {
  HARNESS_MODULE_OVERRIDES.clear();
  HARNESS_SETTING_OVERRIDES.clear();
  HARNESS_SCOPED_MODULE_OVERRIDES.clear();
  HARNESS_TENANT_STATUS.clear();
}

/**
 * The snapshot `adminCtx` carries. Every field the resolver reads is modelled — the four axes are
 * tenant-wide grants, COMPANY-SCOPED grants, settings and TENANT STANDING — because a fixture used by
 * ~247 files that models three of them answers a narrower question than the application does, silently.
 * `test/entitlement-resolver.test.ts` pins the mirror against the real resolver over all four.
 */
/**
 * EXPORTED at r292. The snapshot `adminCtx` carries, for any tenant id.
 *
 * WHY. r292 put the module gate at the SERVICE boundary (core/module-gate.ts), so a hand-built
 * `SessionContext` literal that reaches a Claims, Attendance, Performance or Payroll service now has to
 * answer a commercial question. A literal with neither `entitlements` nor an exemption marker is the
 * `EntitlementsUnresolvedError` state — "nobody resolved this" — which is exactly right for the resolver
 * to shout about and exactly wrong to leave in ~40 fixtures that model a real employee's session.
 *
 * `adminCtx(b).entitlements` covers the common case; this covers the rest — a foreign tenant in an RLS
 * test, or a context built from a bare tenant id with no `Base` in hand. It is the SAME derivation
 * `adminCtx` uses (LEGACY_ENABLED_MODULE_CODES plus whatever `setModule`/`setSetting` have mirrored), so
 * a fixture cannot drift from what a freshly seeded tenant actually holds. For a test that needs the
 * REAL rows rather than the mirror, `entitledCtx` is still the stricter choice.
 */
export function harnessSnapshot(tenantId: string): EntitlementSnapshot {
  return {
    // The snapshot names the tenant it belongs to — slice 2's attribution guard refuses a snapshot
    // resolved for one tenant being asked about another.
    tenantId,
    enabledModules: (() => {
      const set = new Set(legacyEnabledModulesIn(process.env));
      for (const [code, status] of HARNESS_MODULE_OVERRIDES.get(tenantId) ?? []) {
        if (status !== null && MODULE_STATUS_ENABLED.has(status)) set.add(code);
        else set.delete(code);
      }
      return [...set];
    })(),
    scopedModules: Object.fromEntries(
      [...(HARNESS_SCOPED_MODULE_OVERRIDES.get(tenantId) ?? [])]
        .filter(([, companies]) => companies.size > 0)
        .map(([code, companies]) => [code, [...companies]]),
    ),
    settings: {
      ...Object.fromEntries(legacyEnabledSettingsIn(process.env).map((s) => [s.key, s.value])),
      ...Object.fromEntries(HARNESS_SETTING_OVERRIDES.get(tenantId) ?? []),
    },
    tenantStatus: HARNESS_TENANT_STATUS.get(tenantId) ?? 'active',
  };
}

/**
 * The standard admin fixture context.
 *
 * WHY THIS CARRIES A REAL SNAPSHOT AND NOT `entitlementsExempt: 'harness'`
 * -----------------------------------------------------------------------
 * It used to carry the exemption marker, and that was a genuine defect rather than a convenience.
 * An exempt context answers TRUE for every catalogued module, so the moment slice 3 made the kernel
 * read entitlements instead of env, all 247 adminCtx files silently switched FOUR modules ON that the
 * suite had always run with OFF — `typed_pay_components`, `multi_cycle_payroll`, `toil`,
 * `notifications`.
 *
 * That is not a cosmetic difference. With `typed_pay_components` on, `earningsOf`
 * (core/payroll.ts) sources allowance/overtime/bonus ONLY from typed component rows, which no test
 * tenant has — so `compensation.monthlyAllowance` and payroll_input overtime were being silently
 * DROPPED from every payslip. Worse, most assertions did not notice: comparisons between two
 * employees stayed byte-identical because both lost the allowance equally, and only an absolute-figure
 * assertion caught it. Anyone "fixing" those absolute figures downward would have baked a silent
 * allowance loss into a fully green suite.
 *
 * `seedBase` already goes to real trouble to seed exactly the env-parity set (see its comment). The
 * exemption defeated that from the other side: the two halves of the harness contradicted each other.
 * Deriving the snapshot from the same helpers makes them agree by construction — and, as a bonus, lets
 * these files actually demonstrate a gate CLOSING, which an exempt context structurally never could.
 */
export function adminCtx(b: Base): SessionContext {
  return { tenantId: b.tenantId, userId: b.adminUserId, roles: ['hr_admin'], entitlements: harnessSnapshot(b.tenantId) };
}

/**
 * The fixture context that can actually EXERCISE A GATE — a REAL snapshot, resolved from this tenant's
 * rows, with no exemption marker.
 *
 * HOW THIS DIFFERS FROM `adminCtx` (corrected in slice 3 — the previous text here was wrong once the
 * exemption was removed, and a comment that lies about a fixture's semantics is how the next
 * conversion goes wrong):
 *
 * `adminCtx` carries a SYNTHETIC snapshot derived from `legacyEnabledModulesIn(process.env)` — the
 * same helper `seedBase` uses to choose its rows — so it answers exactly what the seeded tenant has,
 * and a gate CAN close through it. `entitledCtx` resolves the tenant's REAL rows from the database.
 *
 * Prefer `entitledCtx` when the test manipulates entitlements mid-test (setModule/setSetting after
 * the context was built), because a synthetic snapshot is a point-in-time copy and will not see the
 * change. Prefer `adminCtx` for the ~247 files that simply exercise the feature behind a gate: it is
 * synchronous, and it is now honest about what the tenant actually has.
 *
 * Slice 3's acceptance criterion is unchanged: every gate it installs has at least one test proving
 * the REFUSAL, not merely the feature behind it.
 *
 * Resolved as the OWNER, which bypasses RLS — right here, because what it fixtures is the resolver's
 * SEMANTICS, not the policies. `test/entitlement-resolver.test.ts` owns the under-RLS coverage.
 *
 * Call it AFTER the `setModule`/`setSetting` calls a test needs: the snapshot is a point-in-time read,
 * exactly as it is for a real session, so a grant written afterwards is not in it.
 */
export async function entitledCtx(b: Base, roles: string[] = ['hr_admin']): Promise<SessionContext> {
  const entitlements = await owner.db.transaction((tx) => resolveEntitlementsTx(tx, b.tenantId));
  return { tenantId: b.tenantId, userId: b.adminUserId, roles, entitlements };
}

/**
 * 6e9a126e RELEASE THREE — the fixture that replaces `createLeavePolicy` in tests.
 *
 * WHY A HELPER AND NOT 26 HAND-REWRITES. The dropped `leave_policy` row said three things at once: the
 * DAYS (a flat figure or a service-band table), WHO gets them (its grade / company columns), and FROM
 * WHEN. The template layer splits that across two writers — an entitlement template holds the bands, an
 * eligibility rule holds the targeting. Every test that just needed "this leave type grants N days" was
 * expressing the first and defaulting the rest, so one helper restores exactly that intent and keeps the
 * tests about what they were actually testing.
 *
 * TARGETING MAPS ONTO SPECIFICITY, WHICH IS THE ONE BEHAVIOURAL DIFFERENCE WORTH KNOWING. A grade-scoped
 * leave_policy row beat a grade-less one by having a grade. Here, two rules both match and the resolver
 * picks the MOST SPECIFIC (core/entitlement-template.ts, orgCriteriaSpecificity) — so passing `gradeId`
 * produces a rule narrowed by one axis, which still beats an empty-criteria rule. Same outcome, decided
 * in a different place.
 *
 * Returns the template row so a caller can assert on the bands it stored.
 */
export async function seedEntitlement(
  ctx: SessionContext,
  p: {
    leaveTypeId: string;
    /** A flat entitlement — shorthand for a single 0..∞ band. Ignored when `serviceBands` is given. */
    annualDays?: number;
    serviceBands?: ServiceBand[];
    /** Narrows the eligibility rule to one grade, the way leave_policy.grade_id used to. */
    gradeId?: string | null;
    /** Narrows to one company, the way leave_policy.company_id used to. */
    companyId?: string | null;
    validFrom?: string;
    name?: string;
  },
) {
  const bands: ServiceBand[] =
    p.serviceBands ?? [{ fromYears: 0, toYears: null, days: p.annualDays ?? 0 }];
  const validFrom = p.validFrom ?? '2026-01-01';
  const name = p.name ?? `fixture ${p.leaveTypeId.slice(0, 8)} ${validFrom}`;
  const tpl = await createEntitlementTemplate(ctx, {
    leaveTypeId: p.leaveTypeId,
    name,
    serviceBands: bands,
    validFrom,
  });
  const criteria: OrgCriteria = {};
  if (p.gradeId) criteria.gradeIds = [p.gradeId];
  if (p.companyId) criteria.companyIds = [p.companyId];
  await createEligibilityRule(ctx, {
    name: `${name} — eligibility`,
    templateLineageId: tpl.lineageId,
    criteria,
    validFrom,
  });
  return tpl;
}
