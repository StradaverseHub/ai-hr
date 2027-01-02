import {PERFORMANCE_MIGRATION_IDENTITIES} from './performance-migration-identities';
import originalContractIntent from './fixtures/contract-upgrade-acl-intent.json';
import businessPartnerIntent from './fixtures/business-partner-upgrade-acl-intent.json';
// Independent literal DDL intent union; retain the original Contract member fixture unchanged.
const contractIntent={...originalContractIntent,
 functionsAdded:[...originalContractIntent.functionsAdded,...businessPartnerIntent.functionsAdded],
 tablesAdded:[...originalContractIntent.tablesAdded,...businessPartnerIntent.tablesAdded],
 policiesAdded:[...originalContractIntent.policiesAdded,...businessPartnerIntent.policiesAdded],
};
import {APPROVED_UPGRADE_TAIL,assertApprovedUpgradeTail,migrateApprovedUpgrade,withoutCombinedReleaseNulls} from './helpers/approved-upgrade';
/** ADR-0174 populated upgrade through 2100–2102, on an owned disposable localhost database only.
 * A cross-tenant row present at the boundary must stop the whole upgrade with a readable report and leave
 * the ledger untouched; once that row is resolved the upgrade validates every key, rewrites no row and
 * changes no table, column or policy grant. This supplies no staging acceptance. */
import {createHash,randomUUID} from 'node:crypto';
import {copyFileSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import postgres from 'postgres';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {expect,it} from 'vitest';
import {createDb} from '../db/client';

type Entry={idx:number;version:string;when:number;tag:string;breakpoints:boolean};
const hash=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
const TAIL=[
 {idx:1347,version:'7',when:1793330001500,tag:'2100_employment_helper_tenant_pin',breakpoints:true},
 {idx:1348,version:'7',when:1793330001501,tag:'2101_company_tenant_fk_not_valid',breakpoints:true},
 {idx:1349,version:'7',when:1793330001502,tag:'2102_company_tenant_fk_validate',breakpoints:true},
];

// Frozen Contract member identities; forward allocation updates these literals with their SQL hashes.
const APPROVED_COMBINED_RELEASE_TAGS=[
 '6300_resignation_journey',
 '6301_resignation_configuration',
 '6302_resignation_postings',
 '6303_resignation_email_delivery',
 '6304_resignation_letter_teams',
 '6305_resignation_letter_fields',
 '6306_resignation_case_communications',
 '6307_contract_resignation_directory_bridge',
 '6308_contract_shared_access',
 '6309_contract_shared_flows',
 '6310_contract_shared_builders',
 '6311_shared_document_templates',
 '6312_shared_email_rich_body',
 '6313_native_contract_counter_and_cutover',
 '6314_contract_shared_projections',
 '6315_contract_shared_commands',
 '6316_contract_shared_signing',
 '6317_contract_shared_decision_identity',
 '6318_contract_shared_execution_adapters',
 '6319_contract_shared_worker_binding',
 '6320_contract_shared_identity_context',
 '6321_contract_shared_email_notifications',
 '6322_contract_shared_personnel_postings',
 '6323_contract_posting_movement_authority',
 '6324_contract_posting_projections',
 '6325_contract_posting_receipts_and_tasks',
 '6326_contract_shared_tracker',
 '6327_contract_shared_period_open',
 '6328_contract_shared_case_workspace',
 '6329_contract_shared_assigned_work',
 '6330_contract_shared_ending_handoff',
 '6331_contract_shared_decline',
 '6332_contract_shared_offboarding',
 '6333_contract_shared_email_document_lifecycle',
 '6334_automation_shared_assignment_groups',
 '6335_shared_automation_email_assets',
 '6336_automation_email_test_self',
 '6337_shared_automation_email_asset_delivery',
 '6338_contract_shared_tracker_choices',
 '6339_contract_shared_starting_setup',
 '6340_contract_shared_tracker_retained_cases',
 '6341_contract_shared_review_wording',
 '6342_contract_shared_ending_actions',
 '6343_contract_shared_email_self_binding',
 '6344_contract_shared_email_task_projection',
 '6345_shared_email_test_asset_source',
 '6346_shared_email_case_file_pages',
 '6347_probation_shared_email_asset_proof',
 '6348_shared_groups_preserve_members',
 '6349_shared_groups_member_identity',
 '6350_email_test_current_human',
 '6351_email_test_authority_utf8',
 '6352_contract_shared_virtual_period',
 '6353_contract_shared_case_references',
 '6354_contract_shared_directory_and_signer_caption',
 '6355_contract_shared_period_history',
 '6356_contract_shared_work_page',
 '6357_contract_shared_legacy_inbox_cutover',
 '6358_contract_shared_manual_workflows',
 '6359_contract_shared_release_evidence',
 '6360_contract_shared_native_intake_guard',
 '6361_contract_shared_body_identity',
 '6362_contract_shared_work_page_null_guards',
 '6363_contract_posting_canonical_assignment_receipt',
 '6364_contract_posting_source_projection',
 '6365_contract_posting_native_completion',
 '6366_contract_posting_durable_job_readiness',
 '6367_contract_ordinary_signing_company_gate',
 '6368_contract_work_exact_document_join',
 '6369_contract_tracker_scheduled_period',
 '6370_contract_work_case_source_anchor',
 '6371_contract_case_progress_explanations',
 '6372_contract_case_fallback_receipts',
 '6373_contract_email_assigned_work',
 '6374_contract_letter_purpose_guidance',
 '6375_contract_template_lifecycle',
 '6376_contract_template_draft_publication',
 '6377_contract_routing_check_names',
 '6378_contract_tracker_attention_summary',
 '6379_contract_starting_setup_completion',
 '6380_contract_native_system_kernel',
 '6381_contract_system_period_events',
 '6382_contract_system_mail_digest',
 '6383_contract_system_provenance_rechecks',
 '6384_contract_accept_no_matching_workflow',
 '6385_contract_digest_queue_capability',
 '6386_contract_system_private_row_security',
 '6387_contract_form_response_owner',
 '6388_country_owned_document_sources',
 '6389_contract_form_response_actions',
 '6390_contract_email_document_readiness',
 '6391_contract_letterhead_fallback_evidence',
 '6392_contract_retrospective_ending_legacy_owner',
 '6393_contract_snapshot_native_binding',
 '6394_contract_email_document_identity',
 '6395_contract_form_current_proof',
 '6396_contract_published_form_email_source',
 '6397_shared_email_materialization_start',
 '6398_shared_email_explicit_tenant_start',
 '6399_contract_email_prerequisite_recovery',
 '6400_contract_manual_attention_reconciliation',
 '6401_contract_email_required_files',
 '6402_shared_email_guard_preservation',
 '6403_contract_canonical_form_readiness',
 '6404_contract_intake_paged_read',
 '6405_contract_email_recovery_guard_identity',
 '6406_contract_email_recovery_callback_identity',
 '6407_contract_live_form_source_owner',
 '6408_contract_email_prerequisite_state_binding',
 '6409_contract_unsigned_email_form_sources',
 '6410_contract_original_email_readiness_recheck',
 '6411_contract_form_native_field_parity',
 '6412_contract_setup_ending_email_readiness',
 '6413_contract_setup_preserved_definition_review',
 '6414_contract_email_current_set_source',
 '6415_contract_email_work_archived_company',
 '6416_contract_email_current_explicit_tenant',
 '6417_contract_email_actual_upload_signal_identity',
 '6418_contract_shared_mail_native_compatibility',
 '6419_contract_configuration_directory',
 '6420_contract_historical_email_recovery',
 '6421_contract_posting_protected_job_foundation',
 '6422_contract_posting_recorded_replay_frames',
 '6423_contract_posting_prepared_target_source',
 '6424_contract_posting_bound_target_completion',
 '6425_contract_posting_finish_and_commit_guard',
 '6426_contract_posting_first_producer_readiness',
 '6427_contract_posting_admission_and_status_ports',
 '6428_contract_posting_application_metadata',
 '6429_contract_posting_reconciliation_and_authority',
 '6430_contract_email_document_hr_notices',
 '6431_contract_posting_org_snapshot_owner',
 '6432_contract_shared_navigation_access',
 '6433_contract_email_form_binding_order',
 '6434_contract_empty_opening_technical_finish',
 '6435_automation_offboarding_configuration_compatibility',
 '6436_contract_setup_fingerprint_setwise',
 '6437_contract_completed_email_child_context',
 '6438_contract_setup_membership_fold',
 '6439_contract_resignation_shared_compatibility',
 '6440_own_leave_shared_access',
 '6441_contract_resignation_email_modules',
 '6442_contract_probation_business_partner_owner',
 '6500_ai_provider_candidate_presentation_rls',
 '6501_contract_company_scope_retention',
] as const;

// Approved but not yet installed forward tail; this fixture independently pins journal identity.
const APPROVED_BOARD_TAIL:Entry[]=[
 {idx:5500,version:'7',when:1794841006100,tag:'6100_rewards_review_plans',breakpoints:true},
 {idx:5501,version:'7',when:1794841006101,tag:'6101_reward_person_history',breakpoints:true},
 {idx:5502,version:'7',when:1794841006102,tag:'6102_lifecycle_recipient_directory',breakpoints:true},
 {idx:5503,version:'7',when:1794841006103,tag:'6103_lifecycle_pbp_removal',breakpoints:true},
 {idx:5504,version:'7',when:1794841006104,tag:'6104_lifecycle_recipient_fanout',breakpoints:true},
];
// Append the reviewed board release only after the immutable combined-release prefix.
const APPROVED_BOARD_PENDING_TAIL:Entry[]=[
 {idx:10000,version:'7',when:1794998006600,tag:'6600_probation_reconciliation',breakpoints:true},
 {idx:10001,version:'7',when:1794998006601,tag:'6601_probation_intent_not_employment_activity',breakpoints:true},
 {idx:10010,version:'7',when:1794998006610,tag:'6610_probation_rich_email_definitions',breakpoints:true},
 {idx:10011,version:'7',when:1794998006611,tag:'6611_probation_rich_email_delivery',breakpoints:true},
 {idx:10012,version:'7',when:1794998006612,tag:'6612_probation_email_documents',breakpoints:true},
 {idx:10013,version:'7',when:1794998006613,tag:'6613_probation_email_case_files',breakpoints:true},
 {idx:10020,version:'7',when:1794998006620,tag:'6620_document_routing_required_acknowledgement',breakpoints:true},
 {idx:10021,version:'7',when:1794998006621,tag:'6621_probation_native_document_routing',breakpoints:true},
 {idx:10022,version:'7',when:1794998006622,tag:'6622_probation_unified_letter_publication',breakpoints:true},
 {idx:10023,version:'7',when:1794998006623,tag:'6623_document_route_sendback_round',breakpoints:true},
 {idx:10024,version:'7',when:1794998006624,tag:'6624_probation_letter_content_ownership',breakpoints:true},
 {idx:10025,version:'7',when:1794998006625,tag:'6625_probation_letter_matching_review',breakpoints:true},
 {idx:10026,version:'7',when:1794998006626,tag:'6626_probation_letter_delete_guard',breakpoints:true},
 {idx:10030,version:'7',when:1794998006630,tag:'6630_lifecycle_task_documents',breakpoints:true},
 {idx:10031,version:'7',when:1794998006631,tag:'6631_lifecycle_task_card_documents',breakpoints:true},
 {idx:10040,version:'7',when:1794998006640,tag:'6640_lifecycle_personnel_manager',breakpoints:true},
 {idx:10041,version:'7',when:1794998006641,tag:'6641_lifecycle_manager_recovery_job',breakpoints:true},
 {idx:10042,version:'7',when:1794998006642,tag:'6642_lifecycle_manager_recovery_reader',breakpoints:true},
 {idx:10050,version:'7',when:1794998006650,tag:'6650_pay_formula_business_code_registration',breakpoints:true},
 {idx:10056,version:'7',when:1794998006656,tag:'6656_v9_document_routing_subject',breakpoints:true},
 {idx:10057,version:'7',when:1794998006657,tag:'6657_v9_document_routing_actions',breakpoints:true},
 {idx:10058,version:'7',when:1794998006658,tag:'6658_document_route_returned_content_custody',breakpoints:true},
 {idx:10059,version:'7',when:1794998006659,tag:'6659_v9_routed_document_source_events',breakpoints:true},
 {idx:10060,version:'7',when:1794998006660,tag:'6660_imported_tax_basis_reader',breakpoints:true},
 {idx:10061,version:'7',when:1794998006661,tag:'6661_tax_basis_scoped_subject_page',breakpoints:true},
 {idx:10070,version:'7',when:1794998006670,tag:'6670_offboarding_requisition',breakpoints:true},
 {idx:10071,version:'7',when:1794998006671,tag:'6671_offboarding_requisition_exception',breakpoints:true},
 {idx:10072,version:'7',when:1794998006672,tag:'6672_offboarding_requisition_list',breakpoints:true},
 {idx:10080,version:'7',when:1794998006680,tag:'6680_personnel_completion_phone_metadata',breakpoints:true},
 {idx:10081,version:'7',when:1794998006681,tag:'6681_personnel_completion_custody',breakpoints:true},
 {idx:10082,version:'7',when:1794998006682,tag:'6682_personnel_completion_commands',breakpoints:true},
 {idx:10083,version:'7',when:1794998006683,tag:'6683_personnel_completion_routing_bridge',breakpoints:true},
 {idx:10084,version:'7',when:1794998006684,tag:'6684_personnel_completion_projection',breakpoints:true},
 {idx:10085,version:'7',when:1794998006685,tag:'6685_personnel_completion_signature_projection',breakpoints:true},
 {idx:10086,version:'7',when:1794998006686,tag:'6686_probation_personnel_completion',breakpoints:true},
 {idx:10087,version:'7',when:1794998006687,tag:'6687_probation_personnel_completion_commands',breakpoints:true},
 {idx:10088,version:'7',when:1794998006688,tag:'6688_personnel_completion_recovery',breakpoints:true},
 {idx:10089,version:'7',when:1794998006689,tag:'6689_personnel_completion_recovery_jobs',breakpoints:true},
 {idx:10090,version:'7',when:1794998006690,tag:'6690_payroll_history_item_maintenance',breakpoints:true},
 {idx:10091,version:'7',when:1794998006691,tag:'6691_payroll_history_native_baseline_source',breakpoints:true},
 {idx:10092,version:'7',when:1794998006692,tag:'6692_payroll_history_native_baseline_capture',breakpoints:true},
 {idx:10093,version:'7',when:1794998006693,tag:'6693_payroll_history_native_effective_and_artifact',breakpoints:true},
 {idx:10094,version:'7',when:1794998006694,tag:'6694_payroll_history_native_membership',breakpoints:true},
 {idx:10095,version:'7',when:1794998006695,tag:'6695_payroll_history_stage_boundary',breakpoints:true},
 {idx:10096,version:'7',when:1794998006696,tag:'6696_payroll_history_reviewed_removal_admission',breakpoints:true},
 {idx:10097,version:'7',when:1794998006697,tag:'6697_payroll_history_native_tax_predecessors',breakpoints:true},
 {idx:10098,version:'7',when:1794998006698,tag:'6698_payroll_history_maintenance_read',breakpoints:true},
 {idx:10099,version:'7',when:1794998006699,tag:'6699_payroll_history_maintenance_subjects',breakpoints:true},
 {idx:10100,version:'7',when:1794998006700,tag:'6700_payroll_history_retained_insert',breakpoints:true},
 {idx:10101,version:'7',when:1794998006701,tag:'6701_payroll_history_native_anomaly_membership',breakpoints:true},
 {idx:10360,version:'7',when:1795028006960,tag:'6960_board_public_guidance_function_kinds',breakpoints:true},
 {idx:10370,version:'7',when:1795028006970,tag:'6970_fixed_transaction_import_job',breakpoints:true},
 {idx:10380,version:'7',when:1795028006980,tag:'6980_payroll_transaction_export',breakpoints:true},
 {idx:10390,version:'7',when:1795028006990,tag:'6990_individual_import_template_version',breakpoints:true},
 {idx:10400,version:'7',when:1795028007000,tag:'7000_movement_history_pay_evidence',breakpoints:true},
 {idx:10410,version:'7',when:1795028007010,tag:'7010_payroll_history_point_read_plan',breakpoints:true},
 {idx:10411,version:'7',when:1795028007011,tag:'7011_payroll_tax_basis_picker_set',breakpoints:true},
 {idx:10440,version:'7',when:1795028007040,tag:'7040_payroll_original_employer_row_security',breakpoints:true},
 {idx:10450,version:'7',when:1795028007050,tag:'7050_payroll_history_workbook_company',breakpoints:true},
 {idx:10451,version:'7',when:1795028007051,tag:'7051_payroll_read_authorization',breakpoints:true},
 {idx:10452,version:'7',when:1795028007052,tag:'7052_contract_posting_reporting_end_date',breakpoints:true},
 {idx:10460,version:'7',when:1795028007060,tag:'7060_payroll_reprocess_tax_source',breakpoints:true},
 {idx:10470,version:'7',when:1795028007070,tag:'7070_payroll_tax_basis_group_job',breakpoints:true},
 {idx:10480,version:'7',when:1795028007080,tag:'7080_job_run_deterministic_order',breakpoints:true},
 {idx:10490,version:'7',when:1795028007090,tag:'7090_report_delivery_history_order',breakpoints:true},
 {idx:10500,version:'7',when:1795280007100,tag:'7100_payroll_run_company_review',breakpoints:true},
 {idx:10510,version:'7',when:1795280007110,tag:'7110_payroll_draft_tax_readiness',breakpoints:true},
 {idx:10520,version:'7',when:1795280007120,tag:'7120_payroll_tax_basis_run',breakpoints:true},
 {idx:10530,version:'7',when:1795280007130,tag:'7130_contract_users_person_first',breakpoints:true},
 {idx:10540,version:'7',when:1795280007140,tag:'7140_payroll_individual_import_steps',breakpoints:true},
 {idx:10550,version:'7',when:1795280007150,tag:'7150_contract_list_company_rights_once',breakpoints:true},
 {idx:10570,version:'7',when:1795488671170,tag:'7170_payroll_tax_basis_source_digest',breakpoints:true},
 {idx:10600,version:'7',when:1795495007200,tag:'7200_information_documents_planned_with_values',breakpoints:true},
 {idx:10610,version:'7',when:1795495007210,tag:'7210_access_effective_company',breakpoints:true},
 {idx:10620,version:'7',when:1795495007220,tag:'7220_movement_system_payroll_snapshot_insert',breakpoints:true},
 {idx:10630,version:'7',when:1795495007230,tag:'7230_assignment_current_department_index',breakpoints:true},
 {idx:10640,version:'7',when:1795495007240,tag:'7240_access_visible_employment',breakpoints:true},
 {idx:10645,version:'7',when:1795495007245,tag:'7245_access_visible_employment_policy_restore',breakpoints:true},
 {idx:10650,version:'7',when:1795495007250,tag:'7250_replacement_holiday_queue_voided',breakpoints:true},
 {idx:10660,version:'7',when:1795495007260,tag:'7260_viewer_access_version',breakpoints:true},
 {idx:10680,version:'7',when:1795495007280,tag:'7280_leave_delegated_decision_set',breakpoints:true},
 {idx:10690,version:'7',when:1795495007290,tag:'7290_approval_history_keyset',breakpoints:true},
 {idx:10700,version:'7',when:1795495007300,tag:'7300_pay_component_itemised_payslips',breakpoints:true},
 {idx:10710,version:'7',when:1795495007310,tag:'7310_payroll_tax_import_source_revisions',breakpoints:true},
 {idx:10720,version:'7',when:1795495007320,tag:'7320_employment_search_trigram',breakpoints:true},
 {idx:10730,version:'7',when:1795495007330,tag:'7330_queue_read_offboarding_access',breakpoints:true},
 {idx:10740,version:'7',when:1795495007340,tag:'7340_queue_read_contract_navigation',breakpoints:true},
 {idx:10760,version:'7',when:1795495007360,tag:'7360_audit_trail_company_scope',breakpoints:true},
 {idx:10790,version:'7',when:1795495007390,tag:'7390_custom_pcb_selection',breakpoints:true},
 {idx:10850,version:'7',when:1795495007450,tag:'7450_payroll_run_outstanding',breakpoints:true},
 {idx:10860,version:'7',when:1795495007460,tag:'7460_payroll_read_access_switch',breakpoints:true},
 {idx:10870,version:'7',when:1795495007470,tag:'7470_payroll_read_admin_companies',breakpoints:true},
 {idx:10880,version:'7',when:1795495007480,tag:'7480_payroll_read_own_payslips',breakpoints:true},
 {idx:10890,version:'7',when:1795495007490,tag:'7490_payroll_read_history_filter',breakpoints:true},
 {idx:10900,version:'7',when:1795495007500,tag:'7500_payroll_read_history_summary',breakpoints:true},
 {idx:10930,version:'7',when:1795495007530,tag:'7530_employment_search_visible_set',breakpoints:true},
 {idx:10940,version:'7',when:1795495007540,tag:'7540_employee_cp38_history_last_month',breakpoints:true},
 // Board 4ce2c481 — the totals-only group tax opening definer.
 {idx:10950,version:'7',when:1795495007550,tag:'7550_payroll_group_tax_opening',breakpoints:true},
 {idx:10960,version:'7',when:1795495007560,tag:'7560_payroll_recalc_pending',breakpoints:true},
 // Board 5084d02e — the Form TP3 import kind and its scoped Import Log definer.
 {idx:10970,version:'7',when:1795495007570,tag:'7570_tp3_import_job',breakpoints:true},
 {idx:10980,version:'7',when:1795495007580,tag:'7580_slow_page_indexes',breakpoints:true},
 // Board d9ded29c — the group tax opening counts a saved basis's own taxable benefits in its base.
 {idx:10990,version:'7',when:1795495007590,tag:'7590_payroll_group_tax_opening_noncash_base',breakpoints:true},
 // Board 0735d1b7 — batch invitation bulk-job kind and login merge facts.
 {idx:11000,version:'7',when:1795495007600,tag:'7600_app_user_merge',breakpoints:true},
 // Board 2c1b2fba — Draft Employee page photo side table.
 {idx:11010,version:'7',when:1795495007610,tag:'7610_employee_draft_photo',breakpoints:true},
 // Board 4197534a — the Overtime Pattern draft's planned Eligibility (nullable column and its reference trigger).
 {idx:11020,version:'7',when:1795495007620,tag:'7620_overtime_pattern_planned_eligibility',breakpoints:true},
 // Board 343ae9cf — Reward Desk Cycle readiness: sign-offs, their history, the cycle open gate and its definers.
 {idx:11030,version:'7',when:1795495007630,tag:'7630_reward_cycle_readiness',breakpoints:true},
 // Board e742b5d2 — the company's EPF Contribution Rounding Method (nullable column; NULL is Round by Table).
 {idx:11090,version:'7',when:1795495007690,tag:'7690_company_epf_rate_rounding',breakpoints:true},
 // Board 15c75a96 — External login deletion facts, the manual setup's released username and their definers.
 {idx:11100,version:'7',when:1795495007700,tag:'7700_external_login_deletion',breakpoints:true},
 // Board 9f987772 — CTRO and HR Admin create unit reviews from an active plan without a seat (creation lease, owner completion, creator view).
 {idx:11110,version:'7',when:1795495007710,tag:'7710_reward_unit_creation_by_config_editors',breakpoints:true},
 {idx:11140,version:'7',when:1795495007740,tag:'7740_payroll_original_employer_set_by_company',breakpoints:true},
 {idx:11150,version:'7',when:1795495007750,tag:'7750_payroll_own_payslip_employment_set',breakpoints:true},
 // Release B fix C — the employment_rls administration arm once per statement (inert switch step).
 {idx:11160,version:'7',when:1795495007760,tag:'7760_employment_admin_companies',breakpoints:true},
 // Production 1 Dec 2026 — Reset Payroll Process removes the run's income-tax corrections (archived custody copy, scoped delete trigger, reset definer).
 {idx:11165,version:'7',when:1795495007765,tag:'7765_payroll_reset_tax_corrections',breakpoints:true},
 // Board 02b53b36 — Personnel shows a leaver's last-day job details (the display-day helper and eight readers replaced).
 {idx:11170,version:'7',when:1795495007770,tag:'7770_personnel_leaver_display_day',breakpoints:true},
 // Production 1 Dec 2026 (owner "Yes, extend it") — removing an employee from a processed run archives and removes that employee's income-tax corrections.
 {idx:11175,version:'7',when:1795495007775,tag:'7775_payroll_removal_tax_corrections',breakpoints:true},
 // Board 6a93d02e — a closed run keeps showing the payslip Import Payroll History adopted, as issued.
 {idx:11270,version:'7',when:1795495007870,tag:'7870_payroll_history_closed_issued_artifact',breakpoints:true},
 // Board 179689a3 — First-time login temporary password: the enrollment's awaiting-first-login mark, its definers and the invitation that withdraws an unused one.
 {idx:11300,version:'7',when:1795495007900,tag:'7900_first_login_temporary_password',breakpoints:true},
 // Release B fix D — the person_rls administration arm once per statement (inert switch step).
 {idx:11310,version:'7',when:1795495007910,tag:'7910_person_admin_companies',breakpoints:true},
 // Owner 2 December 2026 — company_organisation_mapping (tenant_id, company_id), online index route (2103).
 {idx:11320,version:'7',when:1795495007920,tag:'7920_company_organisation_mapping_tenant_company',breakpoints:true},
 // Boards 6cf6ad1c / efe64e48 / f156ce40 — Reward Desk Team Review: the CTRO override detail table and the People, successor and Activity readers.
 {idx:11350,version:'7',when:1795495007950,tag:'7950_reward_desk_team_review',breakpoints:true},
 // Boards ae15b9d4 + 08405a0f — Reward Desk Organisation & route and Eligibility & dates: named seats and cycle settings.
 {idx:11360,version:'7',when:1795495007960,tag:'7960_reward_organisation_eligibility',breakpoints:true},
 // Boards e19d105a / 112d05a0 / 5cbc73b6 — Reward Desk Data Centre and Matrices: certification, matrix revisions, the cycle refresh kind and definers.
 {idx:11370,version:'7',when:1795495007970,tag:'7970_reward_data_centre_matrices',breakpoints:true},
 // Boards ce856fee + efe64e48 — Reward Desk Exemptions owner (budget-limit exemption per company and cycle) and the Rules read.
 {idx:11380,version:'7',when:1795495007980,tag:'7980_reward_budget_exemption',breakpoints:true},
 // Board 606b13aa — Reward Desk Off-Cycle: one mid-year set per company and cycle, and the remove-from-set definer.
 {idx:11390,version:'7',when:1795495007990,tag:'7990_reward_midyear_set',breakpoints:true},
 // Board f156ce40 — the Reward Desk v42 Role permissions rows (four owner-owned function replacements, no table change).
 {idx:11400,version:'7',when:1795495008000,tag:'8000_reward_role_grid_v42_rows',breakpoints:true},
 // Boards 3d3b46d4 + 7662ab33 — Cycle readiness › Companies: the per-company readiness owner, the opening record and command.
 {idx:11410,version:'7',when:1795495008010,tag:'8010_reward_company_readiness',breakpoints:true},
 // Board 7662ab33 — the guarded correction of one staging review (data only; a no-op without that review).
 {idx:11420,version:'7',when:1795495008020,tag:'8020_reward_review_7662ab33_correction',breakpoints:true},
 // ADR 0181 Audit Trail filter reads from the scope anchors (read switch step audit_filter_anchors, installed legacy).
 {idx:11440,version:'7',when:1795495008040,tag:'8040_audit_filter_anchors',breakpoints:true},
 // Approved Rewards items, 2 December 2026: the shared full set-up rights predicate (function only).
 {idx:11450,version:'7',when:1795495008050,tag:'8050_reward_full_config_admin',breakpoints:true},
 // Board 347ff415 — Review Plans membership and day owner (function replacements only).
 {idx:11460,version:'7',when:1795495008060,tag:'8060_reward_review_plan_members',breakpoints:true},
 // Board 44c00a5d: the predicate's wiring, the whole-group last-holder guard and the set-up item removal.
 {idx:11470,version:'7',when:1795495008070,tag:'8070_reward_full_config_rights',breakpoints:true},
 {idx:11480,version:'7',when:1795495008080,tag:'8080_reward_config_item_removal',breakpoints:true},
 // Boards 5785648f + b47378d2 — Access › Users: whole-group roles, scope grants, Organisation & route projection, backfill step.
 {idx:11490,version:'7',when:1795495008090,tag:'8090_reward_access_whole_group_users',breakpoints:true},
 {idx:11500,version:'7',when:1795495008100,tag:'8100_reward_access_scope_grants',breakpoints:true},
 {idx:11510,version:'7',when:1795495008110,tag:'8110_reward_access_backfill',breakpoints:true},
 // Board df0567ea: one grant store for Group Rewards, HR Admin and CTRO (the Manage setup permissions page removed).
 {idx:11520,version:'7',when:1795495008120,tag:'8120_reward_group_grant_store',breakpoints:true},
 // Board e87723c4 — merit matrix versions, review binding, catch-up legacy set (no company/tenant key added).
 {idx:11530,version:'7',when:1795495008130,tag:'8130_reward_merit_matrix_versions',breakpoints:true},
 // Board c0085e6b — off-cycle configuration (functions only).
 {idx:11540,version:'7',when:1795495008140,tag:'8140_reward_offcycle_configuration',breakpoints:true},
 // Boards 43b22d5e + 63a82cd0 — withdrawn corrections leave the SQL before-image readers (function replacements only, no key).
 {idx:11560,version:'7',when:1795495008160,tag:'8160_movement_withdrawn_corrections',breakpoints:true},
 // Board 3ce28eef — Organisation & route keeps companies and Business Units in sync (one cycle per reward year).
 {idx:11570,version:'7',when:1795495008170,tag:'8170_reward_org_structure_sync',breakpoints:true},
 // Board c0d8f827 — Cycle readiness reads the whole reward year (function replacements and one internal helper, no key).
 {idx:11590,version:'7',when:1795495008190,tag:'8190_reward_cycle_readiness_year',breakpoints:true},
 // Board 6c833a14 — Payroll Exclusion: one new table with its company/tenant key, grants and row security.
 {idx:11610,version:'7',when:1795495008210,tag:'8210_payroll_exclusion',breakpoints:true},
 // Board bdaae643 — the Organization page owns each company's Business Unit (doer/checker change, Excel import, background re-tag).
 {idx:11630,version:'7',when:1795495008230,tag:'8230_company_business_unit_owner',breakpoints:true},
 // Boards 182c7136 + 88e26a6f — the Rewards nightly employee-data sync and the reward year's data state (new tables and functions, no key).
 {idx:11670,version:'7',when:1795495008270,tag:'8270_reward_year_data_sync',breakpoints:true},
 // Boards 36a2e10b + a40dcebd — the Branch performance rating table and Data Centre's YER Branch (three tables, a bulk-job kind, readiness restated).
 {idx:11690,version:'7',when:1795495008290,tag:'8290_reward_branch_ratings',breakpoints:true},
 // Board 02e2e6f6 — the closed-run change log Unlock applies (one new table, append and consume only).
 {idx:11700,version:'7',when:1795495008300,tag:'8300_payroll_closed_run_change',breakpoints:true},
 // Board 6c833a14 follow-up — payroll_exclusion keeps SELECT, INSERT, UPDATE only (default-privilege DELETE revoked; no key).
 {idx:11730,version:'7',when:1795495008330,tag:'8330_payroll_exclusion_revoke_delete',breakpoints:true},
 // Gate timeouts 5 Dec 2026 — the run register's native payslip filter plans the effective-snapshot owner once per statement (one function body).
 {idx:11770,version:'7',when:1795495008370,tag:'8370_payroll_native_artifact_effective_inline',breakpoints:true},
 // Boards 5932fc04 + 8144aa3b — IR / ER cases (one table keyed (company_id,tenant_id) and (employment_id,tenant_id) to its owners).
 {idx:11810,version:'7',when:1795495008410,tag:'8410_reward_er_cases',breakpoints:true},
 {idx:11830,version:'7',when:1795495008430,tag:'8430_reward_review_cancel_restore',breakpoints:true},
 // Board bdaae643 revision 2 — the Group structure page returns (grants only; no key).
 {idx:11850,version:'7',when:1795495008450,tag:'8450_group_structure_restore',breakpoints:true},
 // Board 3a58ec92 — payroll_cycle's read rule asks payroll administration (and the employee's own payslips) once per statement.
 {idx:11870,version:'7',when:1795495008470,tag:'8470_payroll_cycle_admin_read',breakpoints:true},
 // 8 Dec 2026 — Rewards never takes a voided employment into a review or an IR / ER case (no key or table change).
 {idx:11890,version:'7',when:1795495008490,tag:'8490_reward_voided_employment',breakpoints:true},
 // 8 Dec 2026 — the other Rewards readers filter voided employments (no key or table change).
 {idx:11910,version:'7',when:1795495008510,tag:'8510_reward_voided_employment_reads',breakpoints:true},
 // Board 6035dd7a — Branch performance rating headcount from employee records (company, then YER Branch), one set-wise read.
 {idx:11990,version:'7',when:1795495008590,tag:'8590_reward_branch_headcount',breakpoints:true},
 // Board 87757bca — Group structure publication in the background (one owner-only table keyed (run_id,tenant_id) to its run).
 {idx:12030,version:'7',when:1795495008630,tag:'8630_group_structure_background_publish',breakpoints:true},
 {idx:12070,version:'7',when:1795495008670,tag:'8670_reward_recipient_rules',breakpoints:true},
 {idx:12090,version:'7',when:1795495008690,tag:'8690_reward_upload_checker_rule',breakpoints:true},
 {idx:12230,version:'7',when:1795495008830,tag:'8830_access_role_group_delete_guard',breakpoints:true},
 // Board 045cfc16 rev 2 — Activity shows the person's current grade beside a nomination (one function body).
 {idx:12250,version:'7',when:1795495008850,tag:'8850_reward_activity_current_grade',breakpoints:true},
 // Board fc1ce5ce — Rewards sync: route-before-GR nightly, catch-up, Refresh data requests, wider correction, last check, D01.
 {idx:12260,version:'7',when:1795495008860,tag:'8860_reward_data_sync_route_requests',breakpoints:true},
 // Board 27025296 — the Companies grid (one table keyed (company_id,tenant_id) to its company).
 {idx:12270,version:'7',when:1795495008870,tag:'8870_reward_org_companies_grid',breakpoints:true},
 // Board 0015f666 — the cycle timeline (one table keyed (tenant_id,cycle_id) to its cycle; no company key).
 {idx:12280,version:'7',when:1795495008880,tag:'8880_reward_cycle_timeline',breakpoints:true},
 // Board 948d1662 — a quantity-priced overtime line (no company or tenant key).
 {idx:12310,version:'7',when:1795495008910,tag:'8910_overtime_line_quantity',breakpoints:true},
 // 8 Dec 2026 — Employee Status reads the recorded Confirmation Date only (function bodies; no key or table change).
 {idx:12320,version:'7',when:1795495008920,tag:'8920_employment_status_confirmation',breakpoints:true},
 // 8 Dec 2026 (5b6320fd) — Personnel All Employee Details export (a job kind and a private parts table; no key).
 {idx:12330,version:'7',when:1795495008930,tag:'8930_personnel_details_export',breakpoints:true},
 // 9 Dec 2026 (b390f05c) — why a login's account actions are unavailable (one read-only definer, no table).
 {idx:12340,version:'7',when:1795495008940,tag:'8940_account_access_reasons',breakpoints:true},
 // 14 Dec 2026 (7595a9c5) — blank-means-Probation only for Group Join Dates from 1 Jan 2027 (function bodies, typed facts column; no key or table change).
 {idx:12350,version:'7',when:1795495008950,tag:'8950_employment_status_join_cutover',breakpoints:true},
 // 9 Dec 2026 (d2736b4c) — leave approval CC: template and request columns, the delivery queue and its relay functions.
 {idx:12370,version:'7',when:1795495008970,tag:'8970_leave_approval_cc',breakpoints:true},
 // 14 Dec 2026 (d2736b4c part 2) — leave type approval priority rules: two tables, the company retention guard.
 {idx:12390,version:'7',when:1795495008990,tag:'8990_leave_approval_rules',breakpoints:true},
 // Board 6b85f06a — Rewards access single owner (two tenant-keyed tables, no company key).
 {idx:12410,version:'7',when:1795495009010,tag:'9010_reward_access_single_owner',breakpoints:true},
 // 6b7f4edf (renumbered from 8790, 14 Dec 2026) — Alliance Bank file settings: one nullable jsonb column and its shape check.
 {idx:12430,version:'7',when:1795495009030,tag:'9030_alliance_payment_settings',breakpoints:true},
 // 14 Dec 2026 (5932fc04 rev 2) — Data Centre › Data sets without a running annual review (one read-only definer, no table).
 {idx:12470,version:'7',when:1795495009070,tag:'9070_reward_data_sets_year',breakpoints:true},
 // 14 Dec 2026 (189d139a) — budget sharing within a Business Unit (five private tables, definers, two restated readers).
 {idx:12510,version:'7',when:1795495009110,tag:'9110_reward_budget_sharing',breakpoints:true},
 // 14 Dec 2026 (a8305c22) — error records for Search Error ID (two owner-only tables; the record's company/tenant key).
 {idx:12550,version:'7',when:1795495009150,tag:'9150_error_record',breakpoints:true},
 // (Renumbered from 9050 and 9130, 14 Dec 2026.) Access sweep Part 1.1 — app.access_workforce_company's fast path, installed legacy (no company or tenant key).
 {idx:12570,version:'7',when:1795495009170,tag:'9170_access_workforce_company_fast_path',breakpoints:true},
 // 15 Dec 2026 (f9b437f4) — date first registered with PERKESO (one nullable date on employee_statutory_my).
 {idx:12610,version:'7',when:1795495009210,tag:'9210_perkeso_first_registered',breakpoints:true},
 // 15 Dec 2026 (access sweep Part 2, provisional number) Access sweep Part 2 — attendance task headers run each per-request reader only where the caller's facts can admit (one function body). No company or tenant key.
 {idx:12840,version:'7',when:1795495009440,tag:'9440_attendance_headers_reader_gates',breakpoints:true},
 // 15 Dec 2026 (access sweep Part 2, provisional number) Access sweep Part 2 — My Team subject set checks roles once per company; the boolean reads one subject (two function bodies). No company or tenant key.
 {idx:12850,version:'7',when:1795495009450,tag:'9450_my_team_role_check_per_company',breakpoints:true},
 // 15 Dec 2026 (access sweep Part 2, provisional number) Access sweep Part 2 — AI spend payroll admission checks each employer company once (one function body). No company or tenant key.
 {idx:12860,version:'7',when:1795495009460,tag:'9460_spend_source_payroll_employer_once',breakpoints:true},
 // 15 Dec 2026 — Contract list: per-case permission check only for superior and PBP candidate cases (one function body).
 {idx:12870,version:'7',when:1795495009470,tag:'9470_contract_list_candidate_rows',breakpoints:true},
 // 14 Dec 2026 (AI-native S6b, PROVISIONAL number) — the AI sensitivity mark on four type tables and each company's
 // strict-disclosure setting (keyed (tenant_id, company_id); no foreign key to company, on purpose).
 {idx:12900,version:'7',when:1795495009500,tag:'9500_ai_sensitive_type_mark',breakpoints:true},
 // 14 Dec 2026 (AI-native rebuild S3, provisional 9510) — the AI change review record (three tenant-keyed tables; the
 // company is a nominal id with no key, so no company/tenant key changes).
 {idx:12910,version:'7',when:1795495009510,tag:'9510_ai_change_review',breakpoints:true},
 // 15 Dec 2026 (AI-native rebuild S4, provisional 9520) — agents, agent mandates and agent runs. The run's company is a
 // nominal id with no key; the mandate's agent key is (tenant_id, agent_id), so no company/tenant key changes.
 {idx:12920,version:'7',when:1795495009520,tag:'9520_ai_agent_runs',breakpoints:true},
 // 15 Dec 2026 (AI-native follow-up, provisional 9530) — one owner-only function body (the AI control context's company
 // scope) replaced in place; no table, key or grant changes.
 {idx:12930,version:'7',when:1795495009530,tag:'9530_control_context_visible_check_once',breakpoints:true},
 // 15 Dec 2026 (AI-native rebuild S7, provisional 9540, renumbered from 9530) — the run's goal, Today, ended-mandate triggers and agent_skill_planning.
 // The goal's key is (tenant_id, run_id) to the run, and the one-active-mandate index is not a key, so no company/tenant key changes.
 {idx:12940,version:'7',when:1795495009540,tag:'9540_ai_agent_skill_runs',breakpoints:true},
 // 15 Dec 2026 (6b7f4edf rev 2) — Alliance Excel bank files: nullable bytes and media type on bank_payment_export, exactly-one content check.
 {idx:12960,version:'7',when:1795495009560,tag:'9560_bank_payment_export_bytes',breakpoints:true},
 // 15 Dec 2026 (f9b437f4 revision 3) — "Malaysian Permanent Resident" for SOCSO and EIS (one defaulted boolean, its backfill, the ESS insert baseline). No company or tenant key.
 {idx:12980,version:'7',when:1795495009580,tag:'9580_socso_eis_permanent_resident',breakpoints:true},
 // 15 Dec 2026 (2e1666ba Part 3) — Event / Lifetime Quota leave cycle (override CHECK widened, three nullable quota columns, a nullable request event date). No company or tenant key.
 {idx:13000,version:'7',when:1795495009600,tag:'9600_leave_event_quota',breakpoints:true},
 // 16 Dec 2026 (a76bbe93) — one Entitlement rounding setting (a data copy into the 0475 columns of up-front leave types, and a read-only guard). No company or tenant key.
 {idx:13040,version:'7',when:1795495009640,tag:'9640_leave_entitlement_rounding_one_setting',breakpoints:true},
 // 16 Dec 2026 (access sweep Part 1.2, 9660, first allocated 9620) — the administration-scope fast path, installed legacy; its owner-only admin_scope_serving is keyed by tenant (ON DELETE CASCADE), no company key.
 {idx:13060,version:'7',when:1795495009660,tag:'9660_access_admin_scope_fast_path',breakpoints:true},
 // 16 Dec 2026 (board 3c2cbc4e, 9680) — the authorised signatory's shared owner: functions only. No company or tenant key.
 {idx:13080,version:'7',when:1795495009680,tag:'9680_statutory_signatory_officer',breakpoints:true},
 // 16 Dec 2026 (board a1412a3d, 9690) — one person per Employee ID (exclusion constraint on (tenant_id, employee_code, person_id)); tenant-keyed, no company key.
 {idx:13090,version:'7',when:1795495009690,tag:'9690_employee_code_one_person',breakpoints:true},
 // 16 Dec 2026 (0fa3eb53 step 1) — movement_check may carry replaceHistory (a one-row bulk_job_kind UPDATE). No company or tenant key.
 {idx:13400,version:'7',when:1795495010000,tag:'10000_movement_check_replace_history',breakpoints:true},
 // 17 Dec 2026 (access sweep Part 1.2 follow-up, 10010) — the step's mode installs the administration checks' bodies; two owner policies restated as plain quals. No company or tenant key.
 {idx:13410,version:'7',when:1795495010010,tag:'10010_access_admin_scope_mode_bodies',breakpoints:true},
 // 17 Dec 2026 (2e1666ba rev 4) — leave types on "Company default" take the one cycle every company of their tenant uses (a year_cycle_override data backfill). No key change.
 {idx:13420,version:'7',when:1795495010020,tag:'10020_leave_type_cycle_from_company',breakpoints:true},
 // 17 Dec 2026 (board 030d6d8d, 10030) — leave_type.category (placed from role and name, NOT NULL, CHECK, an insert fill trigger). No company or tenant key.
 {idx:13430,version:'7',when:1795495010030,tag:'10030_leave_type_category',breakpoints:true},
 // 17 Dec 2026 (board 16282297, 10040) — entitlement_eligibility_rule.selection_mode and the new
 // entitlement_eligibility_member table (tenant-keyed through its rule and employment). No company key.
 {idx:13440,version:'7',when:1795495010040,tag:'10040_entitlement_selection_members',breakpoints:true},
 // 17 Dec 2026 (board 3da1419c stage 1, 10100) — Individual import stage timing and Stop Import; the batch's existing tenant and company keys are unchanged.
 {idx:13500,version:'7',when:1795495010100,tag:'10100_individual_import_stop_timing',breakpoints:true},
 // 17 Dec 2026 (board 8a648e1b, 10120) — Preview Recalculation Log read, employee search history part and a partial bulk_job index. No company or tenant key.
 {idx:13520,version:'7',when:1795495010120,tag:'10120_payroll_tax_basis_job_log',breakpoints:true},
 // 17 Dec 2026 (board 773bab8f, 10130) — Support Tickets stage 1: the ticket carries a validated NO ACTION company/tenant key.
 {idx:13530,version:'7',when:1795495010130,tag:'10130_support_tickets',breakpoints:true},
 // 18 Dec 2026 (board 60c7dca0, 10140) — leave on-behalf submitter and acting-mode columns (employment and app_user references, no company key), app.approval_history_page redefined and one read definer.
 {idx:13540,version:'7',when:1795495010140,tag:'10140_leave_on_behalf',breakpoints:true},
 // 18 Dec 2026 (board 132ddc4b, 10150) — "Answer support tickets": one capability, its grants and the desk read rules. No company or tenant key.
 {idx:13550,version:'7',when:1795495010150,tag:'10150_support_ticket_answer_access',breakpoints:true},
 // 18 Dec 2026 (board f092b402, 10160) — Support ticket emails (opt-in): an email category and three restated functions. No company or tenant key.
 {idx:13560,version:'7',when:1795495010160,tag:'10160_support_ticket_email',breakpoints:true},
 // 18 Dec 2026 (board 0a9934e0 stage 1, 10170) — leave_type.min_days_per_application (nullable, CHECK). No company or tenant key.
 {idx:13570,version:'7',when:1795495010170,tag:'10170_leave_type_min_days_per_application',breakpoints:true},
 // 18 Dec 2026 (board 6e7d2d2f stage 1, 10180) — Payroll Transaction Submission for non-HR users; eight new tables keyed by tenant (and company where scoped) with row security and grants.
 {idx:13580,version:'7',when:1795495010180,tag:'10180_payroll_txn_submission',breakpoints:true},
 // 18 Dec 2026 (board f03e1456, 10190) — the new leave_reason table and leave_request.leave_reason_id, keyed (id, tenant_id). No company key.
 {idx:13590,version:'7',when:1795495010190,tag:'10190_leave_reason',breakpoints:true},
 // 18 Dec 2026 (board 383bf151, 10200) — Attendance Breakdown export: a bulk job kind, a private parts table and two definers. No company or tenant key.
 {idx:13600,version:'7',when:1795495010200,tag:'10200_attendance_breakdown_export',breakpoints:true},
 // 19 Dec 2026 (board 6e7d2d2f owner answers, 10210) — one new table keyed by tenant and company (the cut-off setting) with row security and grants; new columns on the submission tables.
 {idx:13610,version:'7',when:1795495010210,tag:'10210_payroll_txn_submission_answers',breakpoints:true},
 // 19 Dec 2026 (board 0c726f32, 10220) — the Malaysia public holiday load: one bulk_job_kind row. No company or tenant key.
 {idx:13620,version:'7',when:1795495010220,tag:'10220_holiday_pack_load',breakpoints:true},
 // 20 Dec 2026 (board 2f9fa1de stage 1, 10230) — holiday.holiday_set_id (nullable) and its (tenant, set) index; state rows of one holiday share a set id. No company or tenant key.
 {idx:13630,version:'7',when:1795495010230,tag:'10230_holiday_set',breakpoints:true},
 // 20 Dec 2026 (access-primitive sweep Part 1.3, 10240) — app.information_payslip_documents reads the payroll history state once per statement. Function body only.
 {idx:13640,version:'7',when:1795495010240,tag:'10240_information_documents_history_set',breakpoints:true},
 // 20 Dec 2026 (access sweep Part 1.2 follow-up, 10250) — a multi-row assignment INSERT records its Group structure tags in one statement: trigger functions and triggers only. No table, column or company/tenant key.
 {idx:13650,version:'7',when:1795495010250,tag:'10250_import_tag_set',breakpoints:true},
 // 20 Dec 2026 (AI-native phase 0 follow-ups, 10260) — app.leave_approval_cc_enqueue names the AI helper that acted. Function body only.
 {idx:13660,version:'7',when:1795495010260,tag:'10260_leave_cc_names_helper',breakpoints:true},
 // 20 Dec 2026 (AI-native P1-6, 10270) — ai_team_setting and ai_team_member: an AI Centre team's autonomy choice and its people. Additive.
 {idx:13670,version:'7',when:1795495010270,tag:'10270_ai_team_settings',breakpoints:true},
 // 21 Dec 2026 (AI-native P1-7, 10280) — the team efficiency page: the Workforce insights permission, ai_team_standard_time and app.ai_team_efficiency. Additive.
 {idx:13680,version:'7',when:1795495010280,tag:'10280_ai_team_efficiency',breakpoints:true},
 // 21 Dec 2026 (board b19e17cd stage 1, 10300) — leave_request.half_day_edge (nullable, 'first'/'last') and its two CHECKs: a half day on the first or last date of a multi-day full-day leave. Additive.
 {idx:13700,version:'7',when:1795495010300,tag:'10300_leave_half_day_edge',breakpoints:true},
 // 21 Dec 2026 (board 29246f3d stage 2, 10310) — toil_policy.expiry_basis: a new enum type and a NOT NULL DEFAULT 'approval_date' column on an existing company-keyed table. No company/tenant key, no backfill.
 {idx:13710,version:'7',when:1795495010310,tag:'10310_toil_expiry_basis',breakpoints:true},
 // 21 Dec 2026 (board 66b9acc6 stage 2, 10320) — a Holiday Group's current calendar written in as its ticks, year by year (data only, re-queue trigger held). No table, column or company/tenant key.
 {idx:13720,version:'7',when:1795495010320,tag:'10320_holiday_group_year_ticks',breakpoints:true},
 // 21 Dec 2026 (7ee0135e Stage 2, 10330) — benefit_period_snapshot: the entitlement tables a Job Grade period had as it ended. Additive.
 {idx:13730,version:'7',when:1795495010330,tag:'10330_benefit_period_snapshot',breakpoints:true},
 // 21 Dec 2026 (board 3eb2a3f8, 10340, PROVISIONAL) — sequential approval by approver source: resolve_v4, v3_outstanding and v3_completed bodies only. No table, column or company/tenant key.
 {idx:13740,version:'7',when:1795495010340,tag:'10340_attendance_sequential_sources',breakpoints:true},
 // 21 Dec 2026 (board 0bf0b3f9 D3, 10360, PROVISIONAL) — person_rls / employee_statutory_my_rls: a company-scoped HR administrator reads only the people of companies they administer (and employment-less persons); app.employed_person_ids.
 {idx:13760,version:'7',when:1795495010360,tag:'10360_person_statutory_admin_scope',breakpoints:true},
 // 21 Dec 2026 (board a32e894e Stages 2-3, 10370, allocated by the release coordinator 22 Dec 2026) — entitlement_template gains its own carry forward (seven nullable columns, CHECKs NOT VALID then validated, seeded set-based from each leave type's current setting); leave_type gains the carry switch and the unpaid-leave pay item (four nullable columns, all NULL; FK to pay_component ON DELETE SET NULL). No table, grant or policy change.
 {idx:13770,version:'7',when:1795495010370,tag:'10370_entitlement_table_carry_and_unpaid_pay_item',breakpoints:true},
 // 22 Dec 2026 (board 0bf0b3f9 follow-up, 10380, PROVISIONAL; after 10360 and a32e894e's 10370) — the other admin-only and person/employment rules (TP3, TP1, family, contacts, photo, overtime members, result history, PII keys) and the WITH CHECK of person_rls / employee_statutory_my_rls follow the HR administrator's companies.
 {idx:13780,version:'7',when:1795495010380,tag:'10380_admin_scope_followup',breakpoints:true},
 // 22 Dec 2026 (board 0bf0b3f9, owner "Narrow them (b)", 10390, PROVISIONAL; after 10380) — domain_event_read: a company-scoped HR administrator no longer reads events about other companies' employees; the 8040 Audit Trail anchors re-pinned; app.catalogue_codes_in_history for the termination-reason / movement-type delete checks.
 {idx:13790,version:'7',when:1795495010390,tag:'10390_domain_event_admin_scope',breakpoints:true},
 // 22 Dec 2026 (10400, PROVISIONAL) — a fully reverted payroll history import returns the employee to their AIHR run: owner-only app.payroll_history_native_return, one revision trigger, two history filter bodies. No company/tenant key.
 {idx:13800,version:'7',when:1795495010400,tag:'10400_payroll_history_revert_returns_to_run',breakpoints:true},
 // 22 Dec 2026 (board b19e17cd revision 2, 10410, PROVISIONAL) — leave_request_half_day_edge_check also admits 'both' (dropped and re-added in one statement, then validated). No table, column, data or company/tenant key.
 {idx:13810,version:'7',when:1795495010410,tag:'10410_leave_half_day_both_edges',breakpoints:true},
 // 22 Dec 2026 (named leave approvers outside the reporting line, 10420) — app.leave_decision_window (owner only), its functions and readers, nine lookup indexes, and two restated functions (the 5144 window hook, 7290's history events). No company/tenant key, no data.
 {idx:13820,version:'7',when:1795495010420,tag:'10420_leave_approver_turn_access',breakpoints:true},
 // 22 Dec 2026 (a stand-in's final leave decision and cancellations, 10430) — four functions (one granted to the application) and two restated 10420 readers. No policy, table, index, data or company/tenant key.
 {idx:13830,version:'7',when:1795495010430,tag:'10430_leave_stand_in_final_decision',breakpoints:true},
 // 22 Dec 2026 (board 94b2edd0, 10440, PROVISIONAL) — overtime rules from Overtime Patterns: version-2 group settings, day-type aware equal priorities, the switch-over check and the switch. Six new tables, four restated guards, one evidence check.
 {idx:13840,version:'7',when:1795495010440,tag:'10440_overtime_rules_switch',breakpoints:true},
 // 22 Dec 2026 (board cd72cebb Stage 2, 10460, PROVISIONAL) — shift_auto_overtime (append-only Auto Pre-Planned Overtime setting per shift) and attendance_correction.auto_preplanned_shift_id with one live auto plan per employee and date; attendance_correction_one_pending_uq is recreated for requests a person files, beside a new one for overtime requests.
 {idx:13860,version:'7',when:1795495010460,tag:'10460_shift_auto_overtime',breakpoints:true},
 // 22 Dec 2026 (board cd72cebb Stage 1, 10470, PROVISIONAL) — shift_ot_window.retired_from, the stored check before it is set (five tables, three trigger functions, one bulk_job_kind row) and the two own-schedule reads returning it. Additive.
 {idx:13870,version:'7',when:1795495010470,tag:'10470_shift_ot_window_retirement',breakpoints:true},
 // 22 Dec 2026 (board 6e7d2d2f revision 2 stage 1, 10480, PROVISIONAL) — Transaction Submission configurations: four new tables with row security and grants, payroll_txn_submitter_grant.config_id (backfilled from each grant's own company and Pay Items, then NOT NULL), payroll_txn_submission.payroll_cycle_id (NULL), definers and restated guards. No new company/tenant key (the new tables reach the company through the submission or the grant).
 {idx:13880,version:'7',when:1795495010480,tag:'10480_payroll_txn_submission_config',breakpoints:true},
 // 22 Dec 2026 (board 6e7d2d2f revision 2 stage 2, 10490, PROVISIONAL) — Transaction Submission check before transfer: two new tables with row security and grants, status transfer_failed and three history actions, payroll_txn_submission.rest_closed_at and three payroll_txn_submission_line columns (NULL), one bulk_job_kind row, one definer and restated guards. No new company/tenant key (the check reaches the company through its submission).
 {idx:13890,version:'7',when:1795495010490,tag:'10490_payroll_txn_submission_transfer_check',breakpoints:true},
 // 22 Dec 2026 (AI-native P4-3, 10500) — ai_own_team: a customer's own teams, built by a group administrator from AI Centre's loops. Additive.
 {idx:13900,version:'7',when:1795495010500,tag:'10500_ai_own_teams',breakpoints:true},
 // 22 Dec 2026 (AI-native P4-4, 10510) — ai_own_team.asks: a team's saved asks (an instruction and read tools), validated jsonb with a lock_timeout. Additive.
 {idx:13910,version:'7',when:1795495010510,tag:'10510_ai_own_team_saved_asks',breakpoints:true},
 // 23 Dec 2026 (AI-native P3-5 follow-up, 10520) — joiner cases follow each person's companies: ten policies and five functions restated, two policies dropped, two functions added. No table or data.
 {idx:13920,version:'7',when:1795495010520,tag:'10520_joiner_case_company_scope',breakpoints:true},
 // 23 Dec 2026 (board 0fad018e, 10530) — leave_shared_group.description, nullable text: what a shared leave group is for. NULL on every existing group. No policy, grant, index or data.
 {idx:13930,version:'7',when:1795495010530,tag:'10530_leave_shared_group_description',breakpoints:true},
 // 23 Dec 2026 (board a32e894e, the delete rule of a leave type, 10540) — two administrator-only answers (functions), a restrictive DELETE rule on leave_type, and a DELETE rule, grant and deferred guard on leave_approval_rule. No table, column, index, data or company/tenant key.
 {idx:13940,version:'7',when:1795495010540,tag:'10540_leave_type_delete_rule',breakpoints:true},
 // 23 Dec 2026 (board cc6006e7 protection fix, 10550, PROVISIONAL) — one definer reader, app.first_schedule_standing: whether the overtime law protects an employee, in one word and never an amount. No table, policy, index, data or company/tenant key.
 {idx:13950,version:'7',when:1795495010550,tag:'10550_replacement_credit_protection_check',breakpoints:true},
 // 23 Dec 2026 (board 07fa93d7 stage 2, 10560) — app.my_tp3_save_draft restated: an employee's own TP3 draft names the form of its assessment year (tp3-2026 up to that year). No table, policy, grant, trigger or data.
 {idx:13960,version:'7',when:1795495010560,tag:'10560_my_tp3_form_by_year',breakpoints:true},
 // 23 Dec 2026 (board cc6006e7 stage 1, 10570, PROVISIONAL) — toil_policy gains request_selection_mode and request_criteria (NULL on every existing row, a CHECK and a unique (id, tenant_id) index) and the new toil_request_member table holds a policy's ticked employees (tenant-keyed through the policy and employment). No company key, no backfill.
 {idx:13970,version:'7',when:1795495010570,tag:'10570_replacement_request_selection',breakpoints:true},
 // 23 Dec 2026 (board c507f512 stage 2, 10580, PROVISIONAL) — leave_request.resubmitted_from_id (NULL on every existing row): the rejected or cancelled application a resubmission was made from. A unique index on the row's own (tenant, employment, id) key, a composite self key on it, a partial unique index (one resubmission per application), one trigger that keeps the link, and app.leave_requests_waiting_outside with one more returned field (dropped and created again). No company/tenant key.
 {idx:13980,version:'7',when:1795495010580,tag:'10580_leave_resubmission',breakpoints:true},
 // 23 Dec 2026 (board cc6006e7 stage 3, 10590, PROVISIONAL) — toil_expiry_unit gains 'fixed_date'; toil_policy gains expiry_fixed_month and expiry_fixed_day and toil_accrual gains expiry_rule (all NULL on every existing row, one CHECK each); one owner-only insert trigger function. No company/tenant key, no policy, no backfill.
 {idx:13990,version:'7',when:1795495010590,tag:'10590_replacement_credit_fixed_expiry',breakpoints:true},
 // 23 Dec 2026 (board 85115f2d, 10630, PROVISIONAL) — hiring_default_template: Hiring Default Templates per company or for all companies (forced row security, grants, a validated company/tenant key), and employee_draft_hiring_template, one row for a draft that a template filled in (its rows follow the draft). employee_draft itself gets no column. No backfill.
 {idx:14030,version:'7',when:1795495010630,tag:'10630_hiring_default_template',breakpoints:true},
 // 23 Dec 2026 (board 9f7e15ef stage 2, 10640, PROVISIONAL) — overtime_application (one row per Self Overtime application of up to 14 dates, append-only, tenant and employment keyed) and a nullable overtime_application_id on attendance_correction and attendance_correction_attachment (NULL on every existing row, composite foreign keys); one read-only function, app.overtime_closed_pay_months.
 {idx:14040,version:'7',when:1795495010640,tag:'10640_overtime_application',breakpoints:true},
 // 24 Dec 2026 (who may delete a row, 10650) — one restrictive DELETE rule for the application role on each of 65 set-up, employee and payroll tables. No table, column, index, grant, function or data.
 {idx:14050,version:'7',when:1795495010650,tag:'10650_delete_admin_rules',breakpoints:true},
 // 23 Dec 2026 (board 4972accf, 10660) — API Builder stage 1: three permissions held by nobody, eight tables, the secret definers and a job kind. Additive.
 {idx:14060,version:'7',when:1795495010660,tag:'10660_api_builder',breakpoints:true},
 // 24 Dec 2026 (board b3a88b4c, 10670, PROVISIONAL) — leave_type.follow_replacement_credit (NOT NULL DEFAULT false, so every existing type reads false) and one CHECK: true only on a Replacement Leave type. No backfill, grant, policy, function or index.
 {idx:14070,version:'7',when:1795495010670,tag:'10670_leave_type_follow_replacement_credit',breakpoints:true},
 // 24 Dec 2026 (board 8753bcbc, 10680, PROVISIONAL) — the movement_check job may carry historicalRecords (one bulk_job_kind input_shape key, a one-row UPDATE), and app.movement_history_pay_evidence also accepts the pay of a historical record (an ALTER POLICY of its insert rule). No table, column or grant.
 {idx:14080,version:'7',when:1795495010680,tag:'10680_movement_historical_records',breakpoints:true},
 // 24 Dec 2026 (board aa66fa72 stage 1, 10690, PROVISIONAL) — Transaction Submission, one configuration: its employees, cut-off day and what happens after it (payroll_txn_submission_config), the configuration of a submission (payroll_txn_submission.config_id, NULL where an older one must choose), one database rule for who may be entered, restated guards; configurations split by their companies so that every login keeps exactly its company and Pay Item pairs.
 {idx:14090,version:'7',when:1795495010690,tag:'10690_payroll_txn_submission_one_config',breakpoints:true},
 // 26 Dec 2026 (board 7ee0135e revision 3 stage 1, 10700, PROVISIONAL) — employment_leave_benefit_date: the day an employee's leave starts to follow their current Job Grade. One new table, two indexes, its policies and grants (no DELETE). Additive.
 {idx:14100,version:'7',when:1795495010700,tag:'10700_leave_benefit_date',breakpoints:true},
 // 27 Dec 2026 (PR 718, 10710, PROVISIONAL) — Performance Core: four new tables (onehr_kpi_line, onehr_kpi_plan, onehr_kpi_correction, onehr_result_history), two functions, their policies and grants (no DELETE). Additive.
 {idx:14110,version:'7',when:1795495010710,tag:'10710_performance_core_record',breakpoints:true},
 // 28 Dec 2026 (board c464e05a, 10760, PROVISIONAL) — Transaction Submission: HR chooses the payroll cycle. payroll_txn_submission.cycle_pending (NOT NULL DEFAULT false, so every existing submission keeps its cycle), payroll_txn_submission_action.cycle_name and the action cycle_chosen, which a submitter neither reads nor writes (two ALTER POLICY), and the restated submission guard. No table, key, index, grant, backfill or data script.
 {idx:14160,version:'7',when:1795495010760,tag:'10760_payroll_txn_submission_cycle_by_hr',breakpoints:true},
 // 28 Dec 2026 (board af21d85f stage 1, 10770, PROVISIONAL) — app.movement_replace_postings(uuid): the waiting and applied Personnel Postings of one employment (source, type, status, movement id) for HR who holds workforce.maintain for it. One definer function and its grant. No table, column, policy or data change.
 {idx:14170,version:'7',when:1795495010770,tag:'10770_movement_replace_postings',breakpoints:true},
 // 28 Dec 2026 (board b0cdd1da stage 1, 10780, PROVISIONAL) — OT Claimable Condition: overtime_claim_template, its versions and their salary range, and overtime_claim_decision, with their rules, guards and readers. Additive.
 {idx:14180,version:'7',when:1795495010780,tag:'10780_overtime_claim_condition',breakpoints:true},
 // 28 Dec 2026 (board 55958aa0, 10800, PROVISIONAL) — API Builder for administrators: the three API Builder permissions for every customer's System and HR Administrators roles (all companies), one system event and a new revision per customer, and app.access_install_defaults restated to give them to both roles. No table change.
 {idx:14200,version:'7',when:1795495010800,tag:'10800_api_builder_administrator_access',breakpoints:true},
 // 28 Dec 2026 (board 52307561, 10810, PROVISIONAL) — the leave benefit date may be any date: employment_leave_benefit_date loses the CHECK that the date is not before the grade, grade_id and kept_grade_id may be null, and one CHECK keeps an earlier grade from standing without the current one. No row, policy, grant or index change.
 {idx:14210,version:'7',when:1795495010810,tag:'10810_leave_benefit_date_any_date',breakpoints:true},
 // 28 Dec 2026 (board d5444f97, 10820, PROVISIONAL) — leave_type.encashment_pay_item_id, overtaken_pay_item_id and negative_pay_item_id: the pay items HR names for leave when an employee resigns (nullable, ON DELETE SET NULL, NULL on every existing type). No backfill, grant, policy, function, trigger or index.
 {idx:14220,version:'7',when:1795495010820,tag:'10820_leave_resignation_pay_items',breakpoints:true},
 // 28 Dec 2026 (board bf9cab9e stage 1, 10830, PROVISIONAL) — leave approval by a superior up to the fifth level: app.leave_superior_kinds, app.leave_superiors and app.leave_superior_reach, the three functions that named the second level (0472, 10420, 10430) replaced with the same signatures and grants, and two partial indexes on the waiting steps. No table or rule change.
 {idx:14230,version:'7',when:1795495010830,tag:'10830_leave_superior_levels',breakpoints:true},
 // 28 Dec 2026 (board 40efe4ea, 10840, PROVISIONAL) — Application Status: app.leave_request_approver_names(uuid[]), the name and Employee ID of the people a leave request waits for or was decided by, for HR of the employee's company. Superiors above the first level come from 10830's app.leave_superiors, which it checks for. One definer function and its grant. No table, column, policy or data change.
 {idx:14240,version:'7',when:1795495010840,tag:'10840_leave_approver_names',breakpoints:true},
 // 28 Dec 2026 (board c3d7050f, 10850, PROVISIONAL) — a full day on a half-day shift may cost a full day, per leave type: leave_type.half_shift_full_deduction (not null, default false) and leave_request.half_shift_full_deduction (null allowed, the rule an application was charged under). No row, policy, grant, function or index changes.
 {idx:14250,version:'7',when:1795495010850,tag:'10850_leave_half_shift_full_deduction',breakpoints:true},
 // 28 Dec 2026 (board 790f6fbc, 10860, PROVISIONAL) — Generate Entitlement Until Month: leave_generation_run.until_month (1 to 12), leave_generation_run_item.earning_method and earned_days, all NULL on every row that predates it, and two optional keys in the leave_generation job's input shape.
 {idx:14260,version:'7',when:1795495010860,tag:'10860_leave_generation_until_month',breakpoints:true},
 // 28 Dec 2026 (board 4ba2e127, 10870, PROVISIONAL) — the approvers shown on the leave form: app.leave_submission_approvers(uuid,uuid[]), the name, Employee ID and position title of an employee's own approvers, for the employee and for somebody who may apply on their behalf. One definer function and its grant. No table, column, policy or data change.
 {idx:14270,version:'7',when:1795495010870,tag:'10870_leave_submission_approvers',breakpoints:true},
 // 28 Dec 2026 (board ba72bef2, 10880, PROVISIONAL) — a leave type may choose its own approval workflow: leave_type.approval_template_id (null allowed), a foreign key that names the tenant with the workflow, and the unique key (tenant_id, id) it needs on leave_approval_template. No row, policy, grant, function or trigger change.
 {idx:14280,version:'7',when:1795495010880,tag:'10880_leave_type_approval_workflow',breakpoints:true},
 // 28 Dec 2026 (board 9f9e4adb, 10890, PROVISIONAL) — Late In, Early Out and Absent payroll deductions from attendance: attendance_deduction_revision (dated, append only) and payroll_attendance_deduction_day (the dates behind a payroll line), one unique index on payroll_individual_txn (deferred on a large table), and the dates a leave decision reads. Nothing is switched on. Additive.
 {idx:14290,version:'7',when:1795495010890,tag:'10890_attendance_payroll_deduction',breakpoints:true},
 // 28 Dec 2026 (board ea12f4c1, 10910, PROVISIONAL) — Entitlement Type: leave_type.entitlement_type (not null, default 'balance', 'balance' or 'none'), and 'none' on a leave type whose every day is already unpaid leave for everybody (unpaid, unpaid leave allowed, no table, no balance, no source or borrower). No policy, grant, function or index changes.
 {idx:14310,version:'7',when:1795495010910,tag:'10910_leave_entitlement_type',breakpoints:true},
 // 29 Dec 2026 (board bf9cab9e stage 2, 10920, PROVISIONAL) — a leave level may ask everyone at once: level_index and open_together (null allowed) on leave_approval_step and leave_cancellation_step, app.leave_open_steps(uuid) and app.leave_cancellation_open_steps(uuid) with the caller's own rights, and seven functions that read the open steps instead of the lowest one. No row, policy, table grant, index or trigger change.
 {idx:14320,version:'7',when:1795495010920,tag:'10920_leave_approval_levels_together',breakpoints:true},
 // 28 Dec 2026 (board df384f3d, 10930, PROVISIONAL) — which leave reasons employees can choose for a leave type: leave_type.reason_shown (not null, default true), the unique key (id, tenant_id) on leave_type, and the new leave_type_reason table (tenant read, admin add and remove, no update), whose two keys name the tenant. No company key, no row changed.
 {idx:14330,version:'7',when:1795495010930,tag:'10930_leave_type_reason',breakpoints:true},
 // 29 Dec 2026 (board 54667f1a part 1, 10940, PROVISIONAL) — when HR last moved a leave type between days given up front and days earned over the year: leave_type.earning_changed_at (null allowed, no backfill). No row, policy, grant, function, trigger or index change.
 {idx:14340,version:'7',when:1795495010940,tag:'10940_leave_earning_changed_at',breakpoints:true},
 // 29 Dec 2026 (board 54667f1a, 10950, PROVISIONAL) — the minimum days per application decides the durations of a leave type: a value conversion of leave_type.min_days_per_application (1, 0.5 or none, from durations) and of an override rule that changed nothing. No table, column, key, policy, grant, function or trigger change.
 {idx:14350,version:'7',when:1795495010950,tag:'10950_leave_minimum_decides_durations',breakpoints:true},
 // 29 Dec 2026 (board 59c30760, 11050, PROVISIONAL) — Auto Email Address Generator: work_email_template and work_email_template_company (a template for all companies or for named ones, one active for each), work_email_setting (the switch, absent = off), app.work_email_shared_templates(uuid[]) for their rules, app.work_emails_taken(text[],uuid,uuid), which answers with taken addresses only, and two plain indexes on person and employee_draft (deferred on a large table). Nothing is switched on. Additive.
 {idx:14450,version:'7',when:1795495011050,tag:'11050_work_email_generator',breakpoints:true},
 // 29 Dec 2026 (board 86f2a191, 11060, PROVISIONAL) — the leave approval workflows are one ordered list: code, priority, all_companies and eligibility on leave_approval_template, the tables leave_approval_template_company, leave_approval_workflow_order and leave_workflow_use, restrictive write rules on the template by company, and app.leave_submission_approvers also names the people of a workflow of the order. An account without assignments and rules gets its order; every other account keeps its lookups. Additive.
 {idx:14460,version:'7',when:1795495011060,tag:'11060_leave_workflow_order',breakpoints:true},
 // 29 Dec 2026 (board a90db304, 11070, PROVISIONAL) — one list of manual and automatic Generate Entitlement runs: how a run was started and how it ended on leave_generation_run (constant defaults 'manual' and 'completed', the rest NULL), leave_generation_run_item.failure_reason and leave_ledger.generation_run_id (NULL on every row that predates it), one unique index on the hour of an automatic run and one partial index on the ledger (deferred on a large table). No policy, grant, function or trigger change.
 {idx:14470,version:'7',when:1795495011070,tag:'11070_leave_generation_execution_records',breakpoints:true},
 // 29 Dec 2026 (board dea9ee30, 11080, PROVISIONAL) — the automatic entitlement schedule of a leave type: the new leave_type_schedule table (tenant read, admin write), one row for each leave type HR has saved a schedule for. No row is written: every leave type starts without a schedule and nothing is switched on. No existing row, policy, grant, function or trigger changes.
 {idx:14480,version:'7',when:1795495011080,tag:'11080_leave_type_schedule',breakpoints:true},
 // 30 Dec 2026 (board 8c6b510b, 11090, PROVISIONAL) — Approve on Behalf decides leave cancellations too: acting_mode, on_behalf_of_employment_id and decided_by_user_id on leave_cancellation_step, and the same three facts of the final decision on leave_cancellation_request (null allowed, a CHECK on the four modes of 10140). No row, policy, grant, function or trigger change.
 {idx:14490,version:'7',when:1795495011090,tag:'11090_leave_cancellation_on_behalf',breakpoints:true},
 // 31 Dec 2026 (board 1d8bcf8e, 11130, PROVISIONAL) — attendance_workflow_request_waiting_idx: the attendance requests still waiting, by company, for Approve On Behalf. And the rule on the visible people, asked first by a transaction that reads many requests (zz_attendance_visible_first): nobody reads anything new, and no row, grant or function changes.
 {idx:14530,version:'7',when:1795495011130,tag:'11130_attendance_requests_waiting',breakpoints:true},
 // 31 Dec 2026 (board df384f3d, 11140, PROVISIONAL) — the Reason field of a leave type is Required or Optional: a type stored as Not shown becomes Optional (leave_type.reason_shown true), and reasons ticked for a type that did not read them are removed, with one system leave-type.updated event for each such type. A baseline from before 10930 has neither, so nothing of it changes. No table, column, policy, grant or function changes.
 {idx:14540,version:'7',when:1795495011140,tag:'11140_leave_reason_two_settings',breakpoints:true},
 // 31 Dec 2026 (board 1472380d, 11150, PROVISIONAL) — the employees HR took out of an entitlement table chosen by group: the new entitlement_eligibility_exclusion table (tenant read, admin add and remove, no update). 11090 to 11140 belong to other items. No row is written, so every employee keeps the table they had. No existing row, policy, grant, function or trigger changes.
 {idx:14550,version:'7',when:1795495011150,tag:'11150_entitlement_selection_exclusions',breakpoints:true},
 // 31 Dec 2026 (board 470dbc9d, 11160, PROVISIONAL) — Generate Entitlement for the employees in the entitlement tables: leave_generation_run.target_mode also takes 'tables' (its CHECK is replaced), and leave_generation_run_item.reason_detail, nullable, keeps what stands behind the outcome no_entitlement. No row is written or changed; no policy, grant, function, trigger or index changes.
 {idx:14560,version:'7',when:1795495011160,tag:'11160_leave_generation_tables_run',breakpoints:true},
 // 31 Dec 2026 (board 80f9d462, 11170, PROVISIONAL) — who gets only a part of the year's leave: the new append-only leave_type_proration_rule table (tenant read, admin add), one row for each leave type from the day after the migration, two triggers on leave_type that write a row for a new type and for a change of the Leave Cycle, employment.end_recorded_at (null on every existing row) with two triggers, and the movement undo's capture triggers on leave_ledger and leave_entitlement_recalc_audit. No ledger row is read or written.
 {idx:14570,version:'7',when:1795495011170,tag:'11170_leave_type_proration_rule',breakpoints:true},
 // 31 Dec 2026 (board 274894d1, 11180, PROVISIONAL) — one replacement public holiday rule for every company: replacement_holiday_policy.company_id may be empty and follows_organisation is new, the check queue gets reconciled_at and individual, an administrator reads the organisation's version, the owner reads the cases first, five read-only functions, two replaced trigger functions and one bulk_job_kind row. No row is written or changed: no rule is saved and nothing is assigned.
 {idx:14580,version:'7',when:1795495011180,tag:'11180_replacement_holiday_organisation_rule',breakpoints:true},
 // 29 Dec 2026 (Performance Year-End, 12010, PROVISIONAL) — Year-End results release: 21 new tables (who takes part, who is released, what was pinned), one function, their policies and grants. Additive.
 {idx:15410,version:'7',when:1795495012010,tag:'12010_onehr_yearend_release',breakpoints:true},
 // 29 Dec 2026 (Performance Year-End, 12020, PROVISIONAL) — Year-End calculation inputs: 35 new tables the application only reads, their policies and grants. Additive.
 {idx:15420,version:'7',when:1795495012020,tag:'12020_onehr_yearend_inputs',breakpoints:true},
 // 29 Dec 2026 (Performance Year-End, 12030, PROVISIONAL) — Year-End re-pin queue: one new table the application cannot read or write, four functions. The login that drains it is the DBA's to create. Additive.
 {idx:15430,version:'7',when:1795495012030,tag:'12030_onehr_yearend_repin_queue',breakpoints:true},
 // 29 Dec 2026 (Performance Year-End, 12040, PROVISIONAL) — Year-End released talent status: one function, no table. Additive.
 {idx:15440,version:'7',when:1795495012040,tag:'12040_onehr_yearend_released_talent',breakpoints:true},
 // 29 Dec 2026 (Performance Year-End, 12050, PROVISIONAL) — the AI agent guard on the Year-End KPI approvals: one trigger, no table. Additive.
 {idx:15450,version:'7',when:1795495012050,tag:'12050_onehr_yearend_kpi_approval_guard',breakpoints:true},
 // 29 Dec 2026: OneHR people link, 12060, PROVISIONAL: one function, app.onehr_seat_people(). No table or policy. Additive.
 {idx:15460,version:'7',when:1795495012060,tag:'12060_onehr_seat_people',breakpoints:true},
 // 29 Dec 2026: OneHR people link, 12070, PROVISIONAL: the same function, closed while Performance is off and to a pending or voided holder.
 {idx:15470,version:'7',when:1795495012070,tag:'12070_onehr_seat_people_module_and_holder',breakpoints:true},
 // 29 Dec 2026: OneHR people link, 12080, PROVISIONAL: a current Group Chief reads their own calibration group and its members. Two SELECT policies.
 {idx:15480,version:'7',when:1795495012080,tag:'12080_onehr_group_chief_group_read',breakpoints:true},
// 29 Dec 2026 (Performance Year-End, 12090, PROVISIONAL) — the line manager's competency review guard: one trigger, no table. Additive.
 {idx:15490,version:'7',when:1795495012090,tag:'12090_onehr_competency_manager_guard',breakpoints:true},
// 30 Dec 2026 (Performance Year-End, 12100, PROVISIONAL) — who a review belongs to and who reviews it: one trigger, no table. Additive.
 {idx:15500,version:'7',when:1795495012100,tag:'12100_onehr_review_reviewer_guard',breakpoints:true},
 // 29 Dec 2026 (360, 12110, PROVISIONAL) — a 360 rater's name beside an answer is the super admin's alone: the panel policies and its reader functions, no table. Additive.
 {idx:15510,version:'7',when:1795495012110,tag:'12110_onehr_panel_rater_anonymity',breakpoints:true},
 // 29 Dec 2026 (360, 12120, PROVISIONAL) — a 360 card starts blank and stays its rater's until submitted: the panel policies and two readers, no table. Additive.
 {idx:15520,version:'7',when:1795495012120,tag:'12120_onehr_panel_blank_insert_private_draft',breakpoints:true},
 // 29 Dec 2026 (360, 12130, PROVISIONAL) — who submitted or declined a 360 card, in the event log: one restrictive policy, no table. Additive.
 {idx:15530,version:'7',when:1795495012130,tag:'12130_onehr_feedback_event_privacy',breakpoints:true},
 // 29 Dec 2026 (360, 12140, PROVISIONAL) — the rating record is read through one function and the 360 result written through one: one policy condition, one lost SELECT, no table.
 {idx:15540,version:'7',when:1795495012140,tag:'12140_onehr_rating_record_reader',breakpoints:true},
 // 30 Dec 2026 (360, 12150, PROVISIONAL) — one rule for who reads the 360 part of a result card, and whether a part has a result for the release step: functions only, no table.
 {idx:15550,version:'7',when:1795495012150,tag:'12150_onehr_result_card_reader',breakpoints:true},
 // 30 Dec 2026 (360, 12160, PROVISIONAL) — a closed result has one writer
 {idx:15560,version:'7',when:1795495012160,tag:'12160_onehr_result_one_writer',breakpoints:true},
 // 30 Dec 2026 (360, 12170, PROVISIONAL) — A date of release of the 360 report needs a closed result
 {idx:15570,version:'7',when:1795495012170,tag:'12170_onehr_feedback_release_closed',breakpoints:true},
 // 30 Dec 2026 (360, 12180, PROVISIONAL) — What a closed result says is read through one reader
 {idx:15580,version:'7',when:1795495012180,tag:'12180_onehr_result_reader',breakpoints:true},
 // 30 Dec 2026 (360, 12190, PROVISIONAL) — A rater saves or declines their own 360 card, dated by the database.
 {idx:15590,version:'7',when:1795495012190,tag:'12190_onehr_panel_own_card',breakpoints:true},
 // 30 Dec 2026 (360, 12200, PROVISIONAL) — A 360 answer stays with who may read it, and a closed result is worked out by the database.
 {idx:15600,version:'7',when:1795495012200,tag:'12200_onehr_360_answers_held',breakpoints:true},
 // 30 Dec 2026 (360, 12210, PROVISIONAL) — One rule says how many raters a 360 needs, and a 360 report is released only once they have submitted.
 {idx:15610,version:'7',when:1795495012210,tag:'12210_onehr_360_minimum_raters',breakpoints:true},
 // 30 Dec 2026 (360, 12220, PROVISIONAL) — A closed result is written from the review's own rows, and its checksum goes to administrators only.
 {idx:15620,version:'7',when:1795495012220,tag:'12220_onehr_frozen_record_from_the_review',breakpoints:true},
 // 30 Dec 2026 (360, 12230, PROVISIONAL) — 360 readers follow the reader's role and whether the 360 has closed.
 {idx:15630,version:'7',when:1795495012230,tag:'12230_onehr_360_readers_by_role',breakpoints:true},
 // 30 Dec 2026 (360, 12240, PROVISIONAL) — An open assessment follows the person's line manager.
 {idx:15640,version:'7',when:1795495012240,tag:'12240_onehr_360_reviewer_follows_line',breakpoints:true},
 // 29 Dec 2026 (Performance KPI results, 12250, PROVISIONAL) — KPI scores, totals and bands as OneHR works them out, and a guard on wrong scales. No table, no stored row changed.
 {idx:15650,version:'7',when:1795495012250,tag:'12250_onehr_kpi_score_parity',breakpoints:true},
 // 12260: the competency self figure waits for submission; restates the capture function only. PROVISIONAL.
 {idx:15660,version:'7',when:1795495012260,tag:'12260_onehr_competency_self_waits',breakpoints:true},
 {idx:15670,version:'7',when:1795495012270,tag:'12270_onehr_supporting_file_rules',breakpoints:true},
 // 29 Dec 2026 (Performance plan privacy, 12280, PROVISIONAL) — nobody but the person reads or writes a draft plan: guards and functions, no table. Additive.
 {idx:15680,version:'7',when:1795495012280,tag:'12280_onehr_plan_privacy',breakpoints:true},
 // A summary reads the career words of its own plan year.
 {idx:15690,version:'7',when:1795495012290,tag:'12290_onehr_career_plan_year',breakpoints:true},
 // Who reads older plan and KPI entries of the event log.
 {idx:15700,version:'7',when:1795495012300,tag:'12300_onehr_plan_event_privacy',breakpoints:true},
 // The reminder job reads the status of a plan, not the plan.
 {idx:15710,version:'7',when:1795495012310,tag:'12310_onehr_plan_reminder_status',breakpoints:true},
 {idx:15720,version:'7',when:1795495012320,tag:'12320_onehr_plan_admin_reading',breakpoints:true},
 {idx:15730,version:'7',when:1795495012330,tag:'12330_onehr_evidence_event_read',breakpoints:true},
 {idx:15740,version:'7',when:1795495012340,tag:'12340_onehr_review_task_facts',breakpoints:true},
 {idx:15750,version:'7',when:1795495012350,tag:'12350_audit_chain_reader',breakpoints:true},
 // 30 Dec 2026 (360, 12360, PROVISIONAL) — The 360 card-event rule and the Talent Box evidence, stated once after the plan stream
 {idx:15760,version:'7',when:1795495012360,tag:'12360_onehr_feedback_event_rule',breakpoints:true},
 {idx:15770,version:'7',when:1795495012370,tag:'12370_onehr_review_event_read',breakpoints:true},
 {idx:15900,version:'7',when:1795495012500,tag:'12500_onehr_access_settings',breakpoints:true},
 {idx:15910,version:'7',when:1795495012510,tag:'12510_onehr_my_access',breakpoints:true},
 {idx:15920,version:'7',when:1795495012520,tag:'12520_onehr_seat_directory',breakpoints:true},
 {idx:16100,version:'7',when:1795495012700,tag:'12700_onehr_yearend_calibration_writes',breakpoints:true},
 {idx:16110,version:'7',when:1795495012710,tag:'12710_onehr_yearend_dept_review',breakpoints:true},
 {idx:16150,version:'7',when:1795495012750,tag:'12750_onehr_yearend_curve_pass',breakpoints:true},
 {idx:16160,version:'7',when:1795495012760,tag:'12760_onehr_yearend_pbt_achievement',breakpoints:true},
 {idx:16170,version:'7',when:1795495012770,tag:'12770_onehr_yearend_cycle_module',breakpoints:true},
 {idx:16173,version:'7',when:1795495012773,tag:'12773_onehr_yearend_group_lock_people',breakpoints:true},
 {idx:16180,version:'7',when:1795495012780,tag:'12780_onehr_yearend_tbox_lock',breakpoints:true},
 {idx:16185,version:'7',when:1795495012785,tag:'12785_onehr_yearend_tbox_step',breakpoints:true},
 {idx:16190,version:'7',when:1795495012790,tag:'12790_onehr_yearend_unit_lock_group',breakpoints:true},
 {idx:16191,version:'7',when:1795495012791,tag:'12791_onehr_yearend_tbox_round2_writes',breakpoints:true},
 {idx:16200,version:'7',when:1795495012800,tag:'12800_onehr_yearend_final_band',breakpoints:true},
 {idx:16210,version:'7',when:1795495012810,tag:'12810_onehr_yearend_release_account',breakpoints:true},
 {idx:16211,version:'7',when:1795495012811,tag:'12811_onehr_yearend_final_band_remark',breakpoints:true},
 {idx:16220,version:'7',when:1795495012820,tag:'12820_onehr_yearend_leader_reads',breakpoints:true},
 {idx:16230,version:'7',when:1795495012830,tag:'12830_onehr_yearend_calc_leader_release',breakpoints:true},
 {idx:16600,version:'7',when:1795495013200,tag:'13200_onehr_late_pass_reopen',breakpoints:true},
 {idx:16601,version:'7',when:1795495013201,tag:'13201_onehr_setting_remark',breakpoints:true},
 {idx:16602,version:'7',when:1795495013202,tag:'13202_onehr_yearend_tbox_round2_bg_reads',breakpoints:true},
 {idx:16603,version:'7',when:1795495013203,tag:'13203_onehr_yearend_bg_tbox_locked',breakpoints:true},
 {idx:16604,version:'7',when:1795495013204,tag:'13204_onehr_yearend_bg_tbox_lock',breakpoints:true},
 {idx:16605,version:'7',when:1795495013205,tag:'13205_onehr_bu_kpis',breakpoints:true},
 {idx:16606,version:'7',when:1795495013206,tag:'13206_onehr_bu_kpi_write',breakpoints:true},
 {idx:16607,version:'7',when:1795495013207,tag:'13207_onehr_early_year',breakpoints:true},
 {idx:16608,version:'7',when:1795495013208,tag:'13208_onehr_early_year_release',breakpoints:true},
 {idx:16610,version:'7',when:1795495013210,tag:'13210_onehr_late_pass_scope',breakpoints:true},
 {idx:16620,version:'7',when:1795495013220,tag:'13220_onehr_team_reopen',breakpoints:true},
 {idx:16621,version:'7',when:1795495013221,tag:'13221_onehr_rater_forms',breakpoints:true},
 {idx:20500,version:'7',when:1795495017100,tag:'17100_onehr_release_facts',breakpoints:true},
 {idx:20600,version:'7',when:1795495017200,tag:'17200_onehr_notice_bar',breakpoints:true},
 {idx:20800,version:'7',when:1795495017400,tag:'17400_onehr_split_year',breakpoints:true},
 {idx:20801,version:'7',when:1795495017401,tag:'17401_onehr_email',breakpoints:true},
 {idx:20802,version:'7',when:1795495017402,tag:'17402_onehr_360_rater_load',breakpoints:true},
 {idx:20803,version:'7',when:1795495017403,tag:'17403_onehr_360_open_cycle_limits',breakpoints:true},
 {idx:20804,version:'7',when:1795495017404,tag:'17404_onehr_360_rater_notes',breakpoints:true},
 {idx:20805,version:'7',when:1795495017405,tag:'17405_onehr_360_rater_rank',breakpoints:true},
 {idx:20806,version:'7',when:1795495017406,tag:'17406_onehr_360_results_guard',breakpoints:true},
 {idx:20807,version:'7',when:1795495017407,tag:'17407_onehr_360_report_release_admin',breakpoints:true},
 {idx:20808,version:'7',when:1795495017408,tag:'17408_onehr_360_release_anyway',breakpoints:true},
 {idx:20809,version:'7',when:1795495017409,tag:'17409_onehr_idp27_plan',breakpoints:true},
 {idx:20810,version:'7',when:1795495017410,tag:'17410_onehr_idp27_checkin',breakpoints:true},
 {idx:20811,version:'7',when:1795495017411,tag:'17411_onehr_idp27_feedback',breakpoints:true},
 {idx:20900,version:'7',when:1795495017500,tag:'17500_onehr_reminder_openings',breakpoints:true},
 {idx:20901,version:'7',when:1795495017501,tag:'17501_onehr_admin_role_writes',breakpoints:true},
 {idx:20902,version:'7',when:1795495017502,tag:'17502_onehr_admin_role_holders',breakpoints:true},
 {idx:20903,version:'7',when:1795495017503,tag:'17503_onehr_admin_role_scope',breakpoints:true},
 {idx:20904,version:'7',when:1795495017504,tag:'17504_onehr_user_roles',breakpoints:true},
 {idx:20905,version:'7',when:1795495017505,tag:'17505_onehr_person_user_role',breakpoints:true},
 {idx:20906,version:'7',when:1795495017506,tag:'17506_onehr_hod_any_group',breakpoints:true},
 {idx:20907,version:'7',when:1795495017507,tag:'17507_onehr_chair_box',breakpoints:true},
 {idx:20908,version:'7',when:1795495017508,tag:'17508_onehr_leader_switches',breakpoints:true},
 {idx:20909,version:'7',when:1795495017509,tag:'17509_onehr_leaver',breakpoints:true},
 {idx:20910,version:'7',when:1795495017510,tag:'17510_onehr_import_run',breakpoints:true},
 {idx:20911,version:'7',when:1795495017511,tag:'17511_onehr_pbt_achievement_import',breakpoints:true},
 {idx:21000,version:'7',when:1795495017600,tag:'17600_onehr_participation_floor_live',breakpoints:true},
 {idx:21100,version:'7',when:1795495017700,tag:'17700_onehr_profile_change',breakpoints:true},
 {idx:21150,version:'7',when:1795495017750,tag:'17750_onehr_profile_catch_up',breakpoints:true},
 {idx:21200,version:'7',when:1795495017800,tag:'17800_onehr_panel_rules',breakpoints:true},
 {idx:21300,version:'7',when:1795495017900,tag:'17900_onehr_chair_calc',breakpoints:true},
 {idx:21301,version:'7',when:1795495017901,tag:'17901_onehr_calibration_group_rules',breakpoints:true},
 {idx:21302,version:'7',when:1795495017902,tag:'17902_onehr_calibration_unit_join',breakpoints:true},
 {idx:21303,version:'7',when:1795495017903,tag:'17903_onehr_joined_unit_readers',breakpoints:true},
 {idx:21304,version:'7',when:1795495017904,tag:'17904_onehr_bu_groups',breakpoints:true},
 {idx:21305,version:'7',when:1795495017905,tag:'17905_onehr_joined_status_card',breakpoints:true},
 {idx:21306,version:'7',when:1795495017906,tag:'17906_onehr_bu_group_rules',breakpoints:true},
 {idx:21550,version:'7',when:1795495018150,tag:'18150_onehr_leaver_seats',breakpoints:true},
 {idx:21551,version:'7',when:1795495018151,tag:'18151_onehr_ye_confirmed',breakpoints:true},
 {idx:21552,version:'7',when:1795495018152,tag:'18152_onehr_held_line',breakpoints:true},
 {idx:21900,version:'7',when:1795495018500,tag:'18500_onehr_record_made',breakpoints:true},
 {idx:21901,version:'7',when:1795495018501,tag:'18501_onehr_blank_panel_places',breakpoints:true},
 {idx:22000,version:'7',when:1795495018600,tag:'18600_onehr_idp27_mail',breakpoints:true},
 {idx:22001,version:'7',when:1795495018601,tag:'18601_onehr_idp27_module_rule',breakpoints:true},
 {idx:22002,version:'7',when:1795495018602,tag:'18602_onehr_idp27_checkin_card',breakpoints:true},
 {idx:22003,version:'7',when:1795495018603,tag:'18603_onehr_idp27_active_cycle',breakpoints:true},
 {idx:22004,version:'7',when:1795495018604,tag:'18604_onehr_admin_notify',breakpoints:true},
 {idx:22005,version:'7',when:1795495018605,tag:'18605_onehr_admin_joiners',breakpoints:true},
 {idx:22300,version:'7',when:1795495018900,tag:'18900_onehr_admin_scope',breakpoints:true},
 {idx:22400,version:'7',when:1795495019000,tag:'19000_onehr_join_12_functions',breakpoints:true},
 {idx:22401,version:'7',when:1795495019001,tag:'19001_onehr_group_admin_finish',breakpoints:true},
 {idx:22410,version:'7',when:1795495019010,tag:'19010_onehr_gradeh_person',breakpoints:true},
 {idx:22411,version:'7',when:1795495019011,tag:'19011_onehr_gradeh_cut_override',breakpoints:true},
 {idx:22412,version:'7',when:1795495019012,tag:'19012_onehr_gradeh_appraisal',breakpoints:true},
 {idx:22413,version:'7',when:1795495019013,tag:'19013_onehr_gradeh_submit',breakpoints:true},
 {idx:22414,version:'7',when:1795495019014,tag:'19014_onehr_gradeh_held',breakpoints:true},
 {idx:22415,version:'7',when:1795495019015,tag:'19015_onehr_gradeh_ack',breakpoints:true},
 {idx:22416,version:'7',when:1795495019016,tag:'19016_onehr_form_text',breakpoints:true},
 {idx:22417,version:'7',when:1795495019017,tag:'19017_onehr_gradeh_setting',breakpoints:true},
 {idx:22418,version:'7',when:1795495019018,tag:'19018_onehr_gradeh_self',breakpoints:true},
 {idx:22419,version:'7',when:1795495019019,tag:'19019_onehr_gradeh_hod',breakpoints:true},
 {idx:22420,version:'7',when:1795495019020,tag:'19020_onehr_gradeh_hod_change',breakpoints:true},
 {idx:22421,version:'7',when:1795495019021,tag:'19021_onehr_gradeh_bu',breakpoints:true},
 {idx:22422,version:'7',when:1795495019022,tag:'19022_onehr_gradeh_bu_open',breakpoints:true},
 {idx:22423,version:'7',when:1795495019023,tag:'19023_onehr_gradeh_rework',breakpoints:true},
 {idx:22424,version:'7',when:1795495019024,tag:'19024_onehr_gradeh_reopen',breakpoints:true},
 {idx:22425,version:'7',when:1795495019025,tag:'19025_onehr_gradeh_pass_unit',breakpoints:true},
 {idx:22426,version:'7',when:1795495019026,tag:'19026_onehr_gradeh_release',breakpoints:true},
 {idx:22427,version:'7',when:1795495019027,tag:'19027_onehr_profile_kpi_lines',breakpoints:true},
 {idx:22428,version:'7',when:1795495019028,tag:'19028_onehr_profile_review',breakpoints:true},
 {idx:22429,version:'7',when:1795495019029,tag:'19029_onehr_profile_bu_kpis',breakpoints:true},
 {idx:22430,version:'7',when:1795495019030,tag:'19030_onehr_profile_state',breakpoints:true},
 {idx:22431,version:'7',when:1795495019031,tag:'19031_onehr_added_items',breakpoints:true},
 {idx:22432,version:'7',when:1795495019032,tag:'19032_onehr_added_unit_kpi',breakpoints:true},
 {idx:22433,version:'7',when:1795495019033,tag:'19033_onehr_add_competency',breakpoints:true},
 {idx:22434,version:'7',when:1795495019034,tag:'19034_onehr_add_competency_until_release',breakpoints:true},
 {idx:22435,version:'7',when:1795495019035,tag:'19035_onehr_unfilled_unit_kpi',breakpoints:true},
 {idx:22436,version:'7',when:1795495019036,tag:'19036_onehr_redo_email',breakpoints:true},
 {idx:22437,version:'7',when:1795495019037,tag:'19037_onehr_competency_until_release',breakpoints:true},
 {idx:22438,version:'7',when:1795495019038,tag:'19038_onehr_redo_email_own_part',breakpoints:true},
 {idx:22439,version:'7',when:1795495019039,tag:'19039_onehr_unit_kpi_answered_line',breakpoints:true},
 {idx:22440,version:'7',when:1795495019040,tag:'19040_onehr_person_kpi',breakpoints:true},
 {idx:22441,version:'7',when:1795495019041,tag:'19041_onehr_named_reviewer_lock',breakpoints:true},
 {idx:22442,version:'7',when:1795495019042,tag:'19042_onehr_reminder_competency_open',breakpoints:true},
 {idx:22443,version:'7',when:1795495019043,tag:'19043_onehr_audit_event_read',breakpoints:true},
 {idx:22444,version:'7',when:1795495019044,tag:'19044_onehr_written_event_read',breakpoints:true},
 {idx:22445,version:'7',when:1795495019045,tag:'19045_onehr_notice_bar_event_read',breakpoints:true},
 {idx:22446,version:'7',when:1795495019046,tag:'19046_onehr_journey_feedback',breakpoints:true},
 {idx:22447,version:'7',when:1795495019047,tag:'19047_onehr_feedback_where_save',breakpoints:true},
 {idx:22448,version:'7',when:1795495019048,tag:'19048_onehr_ask_log',breakpoints:true},
 {idx:22449,version:'7',when:1795495019049,tag:'19049_onehr_join_13_functions',breakpoints:true},
 {idx:22450,version:'7',when:1795495019050,tag:'19050_onehr_admin_360_open',breakpoints:true},
 {idx:22451,version:'7',when:1795495019051,tag:'19051_onehr_profile_state_permission',breakpoints:true},
 {idx:22452,version:'7',when:1795495019052,tag:'19052_onehr_bar_next',breakpoints:true},
 {idx:22453,version:'7',when:1795495019053,tag:'19053_onehr_gradeh_past',breakpoints:true},
 {idx:22910,version:'7',when:1795495019510,tag:'19510_onehr_gradeh_release_kept',breakpoints:true},
 {idx:22911,version:'7',when:1795495019511,tag:'19511_onehr_gradeh_results',breakpoints:true},
 {idx:23200,version:'7',when:1795495019800,tag:'19800_onehr_csf_plan',breakpoints:true},
 {idx:23201,version:'7',when:1795495019801,tag:'19801_onehr_csf_plan_write',breakpoints:true},
 {idx:23202,version:'7',when:1795495019802,tag:'19802_onehr_csf_signing',breakpoints:true},
 {idx:23203,version:'7',when:1795495019803,tag:'19803_onehr_csf_signing_read',breakpoints:true},
 {idx:23204,version:'7',when:1795495019804,tag:'19804_onehr_csf_freeze',breakpoints:true},
 {idx:23205,version:'7',when:1795495019805,tag:'19805_onehr_csf_window_admin',breakpoints:true},
 {idx:23206,version:'7',when:1795495019806,tag:'19806_onehr_csf_signer',breakpoints:true},
 {idx:23207,version:'7',when:1795495019807,tag:'19807_onehr_csf_branch',breakpoints:true},
 {idx:23208,version:'7',when:1795495019808,tag:'19808_onehr_csf_branch_sign',breakpoints:true},
 {idx:23209,version:'7',when:1795495019809,tag:'19809_onehr_csf_branch_people',breakpoints:true},
 {idx:23210,version:'7',when:1795495019810,tag:'19810_onehr_csf_branch_read',breakpoints:true},
 {idx:23211,version:'7',when:1795495019811,tag:'19811_onehr_csf_signer_read',breakpoints:true},
 {idx:23212,version:'7',when:1795495019812,tag:'19812_onehr_csf_owed',breakpoints:true},
 {idx:23213,version:'7',when:1795495019813,tag:'19813_onehr_csf_reset',breakpoints:true},
 {idx:23214,version:'7',when:1795495019814,tag:'19814_onehr_csf_sign_columns',breakpoints:true},
 {idx:23215,version:'7',when:1795495019815,tag:'19815_onehr_csf_sign_history',breakpoints:true},
 {idx:23216,version:'7',when:1795495019816,tag:'19816_onehr_csf_settle_due',breakpoints:true},
 {idx:23217,version:'7',when:1795495019817,tag:'19817_onehr_csf_utc_dates',breakpoints:true},
 {idx:23218,version:'7',when:1795495019818,tag:'19818_onehr_csf_seat_words',breakpoints:true},
 {idx:23219,version:'7',when:1795495019819,tag:'19819_onehr_csf_change_read',breakpoints:true},
 {idx:23220,version:'7',when:1795495019820,tag:'19820_onehr_csf_audit_rows',breakpoints:true},
 {idx:23221,version:'7',when:1795495019821,tag:'19821_onehr_csf_frozen_gaps',breakpoints:true},
 {idx:23222,version:'7',when:1795495019822,tag:'19822_onehr_csf_sign_switch',breakpoints:true},
 {idx:23223,version:'7',when:1795495019823,tag:'19823_onehr_csf_sign_years',breakpoints:true},
 {idx:23224,version:'7',when:1795495019824,tag:'19824_onehr_csf_learning_admin',breakpoints:true},
 {idx:23225,version:'7',when:1795495019825,tag:'19825_onehr_csf_budget_books',breakpoints:true},
 {idx:23226,version:'7',when:1795495019826,tag:'19826_onehr_csf_budget_upload',breakpoints:true},
 {idx:23227,version:'7',when:1795495019827,tag:'19827_onehr_csf_budget_readers',breakpoints:true},
 {idx:23228,version:'7',when:1795495019828,tag:'19828_onehr_csf_budget_review',breakpoints:true},
 {idx:23229,version:'7',when:1795495019829,tag:'19829_onehr_csf_budget_lines',breakpoints:true},
 {idx:23230,version:'7',when:1795495019830,tag:'19830_onehr_csf_signed_copies',breakpoints:true},
 {idx:23231,version:'7',when:1795495019831,tag:'19831_onehr_csf_unit_doc',breakpoints:true},
 {idx:23300,version:'7',when:1795495019900,tag:'19900_onehr_gradeh_offline',breakpoints:true},
 {idx:23301,version:'7',when:1795495019901,tag:'19901_onehr_gradeh_list_set',breakpoints:true},
 {idx:23302,version:'7',when:1795495019902,tag:'19902_onehr_gradeh_kpi_lines_set',breakpoints:true},
 {idx:23303,version:'7',when:1795495019903,tag:'19903_onehr_gradeh_kpi_lines_after_submit',breakpoints:true},
 {idx:23304,version:'7',when:1795495019904,tag:'19904_onehr_gradeh_missing',breakpoints:true},
 {idx:23305,version:'7',when:1795495019905,tag:'19905_onehr_gradeh_second_hod',breakpoints:true},
 {idx:23306,version:'7',when:1795495019906,tag:'19906_onehr_gradeh_hod_level',breakpoints:true},
 {idx:23307,version:'7',when:1795495019907,tag:'19907_onehr_gradeh_bu_hod_shares',breakpoints:true},
 {idx:23308,version:'7',when:1795495019908,tag:'19908_onehr_gradeh_hod_follow',breakpoints:true},
 {idx:23309,version:'7',when:1795495019909,tag:'19909_onehr_gradeh_hod_dated',breakpoints:true},
 {idx:23310,version:'7',when:1795495019910,tag:'19910_onehr_gradeh_self_pin',breakpoints:true},
 {idx:23311,version:'7',when:1795495019911,tag:'19911_onehr_gradeh_list_progress',breakpoints:true},
 {idx:23312,version:'7',when:1795495019912,tag:'19912_onehr_gradeh_offline_take_back',breakpoints:true},
 {idx:23313,version:'7',when:1795495019913,tag:'19913_onehr_gradeh_bu_offline',breakpoints:true},
 {idx:23314,version:'7',when:1795495019914,tag:'19914_onehr_gradeh_offline_release',breakpoints:true},
 {idx:23315,version:'7',when:1795495019915,tag:'19915_onehr_gradeh_offline_moves',breakpoints:true},
 {idx:23316,version:'7',when:1795495019916,tag:'19916_onehr_gradeh_bu_offline_unit',breakpoints:true},
 {idx:23317,version:'7',when:1795495019917,tag:'19917_onehr_gradeh_offline_release_unit',breakpoints:true},
 {idx:23318,version:'7',when:1795495019918,tag:'19918_onehr_gradeh_offline_people',breakpoints:true},
 {idx:23319,version:'7',when:1795495019919,tag:'19919_onehr_cutoff_on_open_cycle',breakpoints:true},
 {idx:23320,version:'7',when:1795495019920,tag:'19920_onehr_gradeh_final_holds',breakpoints:true},
 {idx:23321,version:'7',when:1795495019921,tag:'19921_onehr_gradeh_offline_kept',breakpoints:true},
 {idx:23322,version:'7',when:1795495019922,tag:'19922_onehr_gradeh_move_for_ceo',breakpoints:true},
 {idx:23323,version:'7',when:1795495019923,tag:'19923_onehr_gradeh_results_for_ceo',breakpoints:true},
 {idx:23324,version:'7',when:1795495019924,tag:'19924_onehr_gradeh_one_list',breakpoints:true},
 {idx:23325,version:'7',when:1795495019925,tag:'19925_onehr_gradeh_hod_who_left',breakpoints:true},
 {idx:23326,version:'7',when:1795495019926,tag:'19926_onehr_gradeh_paper_first',breakpoints:true},
 {idx:23360,version:'7',when:1795495019960,tag:'19960_onehr_email_sender',breakpoints:true},
 {idx:23361,version:'7',when:1795495019961,tag:'19961_onehr_email_reminder_once',breakpoints:true},
 {idx:23362,version:'7',when:1795495019962,tag:'19962_onehr_email_optout',breakpoints:true},
 {idx:23363,version:'7',when:1795495019963,tag:'19963_onehr_email_optout_no_delete',breakpoints:true},
 {idx:23364,version:'7',when:1795495019964,tag:'19964_onehr_email_skip',breakpoints:true},
 {idx:23365,version:'7',when:1795495019965,tag:'19965_onehr_gradeh_reminder',breakpoints:true},
 {idx:23366,version:'7',when:1795495019966,tag:'19966_onehr_gradeh_reminder_as_live',breakpoints:true},
 {idx:23367,version:'7',when:1795495019967,tag:'19967_onehr_gradeh_progress',breakpoints:true},
 {idx:23368,version:'7',when:1795495019968,tag:'19968_onehr_gradeh_hod_list',breakpoints:true},
 {idx:23400,version:'7',when:1795495020000,tag:'20000_onehr_ticket_close',breakpoints:true},
 {idx:23401,version:'7',when:1795495020001,tag:'20001_onehr_ticket_done_optional',breakpoints:true},
 {idx:23402,version:'7',when:1795495020002,tag:'20002_onehr_ticket_reply_email',breakpoints:true},
 {idx:23403,version:'7',when:1795495020003,tag:'20003_onehr_ticket_csf_super',breakpoints:true},
 {idx:23404,version:'7',when:1795495020004,tag:'20004_onehr_ticket_desk_notice',breakpoints:true},
 {idx:23405,version:'7',when:1795495020005,tag:'20005_onehr_ticket_overview',breakpoints:true},
 {idx:23406,version:'7',when:1795495020006,tag:'20006_onehr_ticket_assign',breakpoints:true},
 {idx:23407,version:'7',when:1795495020007,tag:'20007_onehr_ticket_reply_frame',breakpoints:true},
 {idx:23408,version:'7',when:1795495020008,tag:'20008_onehr_ticket_assign_live',breakpoints:true},
 {idx:23409,version:'7',when:1795495020009,tag:'20009_onehr_ticket_assign_email',breakpoints:true},
 {idx:23410,version:'7',when:1795495020010,tag:'20010_onehr_kept_org_facts',breakpoints:true},
 {idx:23411,version:'7',when:1795495020011,tag:'20011_onehr_person_conversations',breakpoints:true},
 {idx:23412,version:'7',when:1795495020012,tag:'20012_onehr_job_holder_facts',breakpoints:true},
 {idx:23413,version:'7',when:1795495020013,tag:'20013_onehr_360_late_raters',breakpoints:true},
 {idx:23414,version:'7',when:1795495020014,tag:'20014_onehr_talent_pool',breakpoints:true},
 {idx:23415,version:'7',when:1795495020015,tag:'20015_onehr_talent_pool_person',breakpoints:true},
 {idx:23416,version:'7',when:1795495020016,tag:'20016_onehr_talent_pool_year_box',breakpoints:true},
 {idx:23417,version:'7',when:1795495020017,tag:'20017_onehr_talent_pool_no_plan',breakpoints:true},
 {idx:23418,version:'7',when:1795495020018,tag:'20018_onehr_admin_role_scope',breakpoints:true},
 {idx:23419,version:'7',when:1795495020019,tag:'20019_onehr_kpi_targets',breakpoints:true},
 {idx:23420,version:'7',when:1795495020020,tag:'20020_onehr_kpi_targets_own_row',breakpoints:true},
 {idx:23421,version:'7',when:1795495020021,tag:'20021_onehr_admin_report_reads',breakpoints:true},
 {idx:23422,version:'7',when:1795495020022,tag:'20022_onehr_leader_360_reading',breakpoints:true},
 {idx:23423,version:'7',when:1795495020023,tag:'20023_onehr_leader_released_band',breakpoints:true},
 {idx:23424,version:'7',when:1795495020024,tag:'20024_onehr_chair_review',breakpoints:true},
 {idx:23425,version:'7',when:1795495020025,tag:'20025_onehr_chair_summary',breakpoints:true},
 {idx:23426,version:'7',when:1795495020026,tag:'20026_onehr_chair_leaders',breakpoints:true},
 {idx:23427,version:'7',when:1795495020027,tag:'20027_onehr_led_cycles_kept',breakpoints:true},
 {idx:23428,version:'7',when:1795495020028,tag:'20028_onehr_signin_help',breakpoints:true},
 {idx:23429,version:'7',when:1795495020029,tag:'20029_onehr_csf_signed_copy_making',breakpoints:true},
 {idx:23430,version:'7',when:1795495020030,tag:'20030_onehr_csf_setup_pages',breakpoints:true},
 {idx:23431,version:'7',when:1795495020031,tag:'20031_onehr_chair_talent',breakpoints:true},
 {idx:23432,version:'7',when:1795495020032,tag:'20032_onehr_plan_remark_line_manager',breakpoints:true},
 {idx:23433,version:'7',when:1795495020033,tag:'20033_onehr_chair_talent_past',breakpoints:true},
 {idx:23434,version:'7',when:1795495020034,tag:'20034_onehr_chair_question_words',breakpoints:true},
 {idx:23435,version:'7',when:1795495020035,tag:'20035_onehr_gradeh_conversation',breakpoints:true},
 {idx:23436,version:'7',when:1795495020036,tag:'20036_onehr_chair_talent_last',breakpoints:true},
 {idx:23437,version:'7',when:1795495020037,tag:'20037_onehr_submitted_counts',breakpoints:true},
 {idx:23438,version:'7',when:1795495020038,tag:'20038_onehr_led_cycle_lines',breakpoints:true},
 {idx:23439,version:'7',when:1795495020039,tag:'20039_onehr_led_by_todays_leaders',breakpoints:true},
 {idx:23440,version:'7',when:1795495020040,tag:'20040_onehr_closed_cycle_history',breakpoints:true},
 {idx:23441,version:'7',when:1795495020041,tag:'20041_onehr_led_list_speed',breakpoints:true},
 {idx:23442,version:'7',when:1795495020042,tag:'20042_onehr_calibrator_no_hod_role',breakpoints:true},
 {idx:23443,version:'7',when:1795495020043,tag:'20043_onehr_led_one_cycle_first',breakpoints:true},
 {idx:23444,version:'7',when:1795495020044,tag:'20044_onehr_cycle_closed_day',breakpoints:true},
 {idx:23445,version:'7',when:1795495020045,tag:'20045_onehr_led_tabs_grade_h',breakpoints:true},
 {idx:23446,version:'7',when:1795495020046,tag:'20046_onehr_leader_result_open',breakpoints:true},
 {idx:23447,version:'7',when:1795495020047,tag:'20047_onehr_calibrator_live_group',breakpoints:true},
 {idx:23448,version:'7',when:1795495020048,tag:'20048_onehr_hod_seat_readers',breakpoints:true},
 {idx:23449,version:'7',when:1795495020049,tag:'20049_onehr_hod_seat_scopes',breakpoints:true},
 {idx:23450,version:'7',when:1795495020050,tag:'20050_onehr_led_one_person',breakpoints:true},
 {idx:23451,version:'7',when:1795495020051,tag:'20051_onehr_chair_offline_filters',breakpoints:true},
 {idx:23452,version:'7',when:1795495020052,tag:'20052_onehr_gradeh_owner_rules',breakpoints:true},
 {idx:23453,version:'7',when:1795495020053,tag:'20053_onehr_leader_owner_rules',breakpoints:true},
 {idx:23454,version:'7',when:1795495020054,tag:'20054_onehr_assessment_owner_rules',breakpoints:true},
 {idx:23455,version:'7',when:1795495020055,tag:'20055_onehr_talent_history_and_owner_rules',breakpoints:true},
 {idx:23456,version:'7',when:1795495020056,tag:'20056_onehr_yes_no_checks',breakpoints:true},
 {idx:23457,version:'7',when:1795495020057,tag:'20057_onehr_email_skip_gradeh',breakpoints:true},
 {idx:23458,version:'7',when:1795495020058,tag:'20058_onehr_gradeh_released_super',breakpoints:true},
 {idx:23459,version:'7',when:1795495020059,tag:'20059_onehr_reminder_left_out',breakpoints:true},
 {idx:23460,version:'7',when:1795495020060,tag:'20060_onehr_gradeh_lm_pass_used',breakpoints:true},
 {idx:23461,version:'7',when:1795495020061,tag:'20061_onehr_gradeh_reminder_appraisers',breakpoints:true},
 {idx:23462,version:'7',when:1795495020062,tag:'20062_onehr_gradeh_appraisee_names',breakpoints:true},
 {idx:23463,version:'7',when:1795495020063,tag:'20063_onehr_bg_admin_email_once',breakpoints:true},
 {idx:23464,version:'7',when:1795495020064,tag:'20064_onehr_gradeh_progress_left_out',breakpoints:true},
 {idx:23465,version:'7',when:1795495020065,tag:'20065_onehr_read_ahead',breakpoints:true},
 {idx:23466,version:'7',when:1795495020066,tag:'20066_onehr_read_ahead_competency',breakpoints:true},
 {idx:23467,version:'7',when:1795495020067,tag:'20067_onehr_read_ahead_seat',breakpoints:true},
 {idx:23468,version:'7',when:1795495020068,tag:'20068_onehr_read_ahead_calibration',breakpoints:true},
 {idx:23469,version:'7',when:1795495020069,tag:'20069_onehr_read_ahead_marks',breakpoints:true},
];

it('stops on a cross-tenant row, then validates every company/tenant key without changing data or grants',async()=>{
 const journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8')) as {entries:Entry[]};
 const boundary=journal.entries.findIndex(row=>row.tag===TAIL[0].tag);
 expect(boundary).toBe(668);
 assertApprovedUpgradeTail(journal.entries);
 expect(journal.entries.slice(boundary,boundary+TAIL.length)).toEqual(TAIL);
 expect(journal.entries[boundary-1]).toEqual({idx:811,version:'7',when:1793330001411,tag:'2011_payroll_loops_hardening',breakpoints:true});
 const prefix=journal.entries.slice(0,boundary);
 const folder=mkdtempSync(join(tmpdir(),'tenant-company-fk-upgrade-')),database='ai_hr_tenant_fk_upgrade_'+randomUUID().replaceAll('-','');
 const ownerUrl=new URL(process.env.TEST_MIGRATION_DATABASE_URL!),appUrl=new URL(process.env.TEST_DATABASE_URL!);
 expect(['127.0.0.1','localhost']).toContain(ownerUrl.hostname);expect(['127.0.0.1','localhost']).toContain(appUrl.hostname);
 expect(ownerUrl.username).not.toBe('ai_hr_app');expect(appUrl.username).toBe('ai_hr_app');
 ownerUrl.pathname='/postgres';const admin=postgres(ownerUrl.toString(),{max:1,onnotice:()=>{}});
 ownerUrl.pathname='/'+database;appUrl.pathname='/'+database;
 const storage=createDb(ownerUrl.toString(),{max:1}),application=createDb(appUrl.toString(),{max:1});let created=false;
 const tenantA=randomUUID(),tenantB=randomUUID(),root=randomUUID(),child=randomUUID(),foreign=randomUUID();
 const personA=randomUUID(),personB=randomUUID(),userA=randomUUID(),employmentA=randomUUID(),employmentB=randomUUID(),defect=randomUUID();
 const ledger=()=>storage.client`select id,hash,created_at::text as created_at from drizzle.__drizzle_migrations order by id`;
 const keys=()=>storage.client`select conrelid::regclass::text as rel,conname,convalidated,confdeltype::text as action from pg_constraint
  where contype='f' and confrelid='public.company'::regclass and conname like '%\\_company\\_tenant\\_fk' order by 1`;
 const native=async()=>{
  const rows:Record<string,unknown>={};
  for(const table of ['tenant','company','person','app_user','role_assignment','department','position','cost_center','location','employment']){
   const facts=table==='company'?"to_jsonb(t)-ARRAY['display_group_field','display_group_option_id']":"to_jsonb(t)";
   rows[table]=await storage.client.unsafe(`select ${facts} as row from public.${table} t where ${table==='tenant'?'id':'tenant_id'}=any($1::uuid[]) order by to_jsonb(t)::text`,[[tenantA,tenantB]]);
  }
  return rows;
 };
 // The combined block adds the staged-import marker column (5010, 5070) to some of these tables. It is null on every
 // row no import staged, and only then is the row compared without it. 5161 (draft 9770) adds the company's team minimum the
 // same way: unset on every company that predates it.
 const withoutImportMarker=(rows:Record<string,unknown>)=>Object.fromEntries(Object.entries(rows).map(([table,list])=>[table,
  (list as {row:Record<string,unknown>}[]).map(({row})=>{
   const rest={...withoutCombinedReleaseNulls(table,row)};
   for(const column of ['import_pending_attempt_id',...(table==='company'?['leave_team_minimum_present']:[]),...(table==='employment'?['rehired_from_employment_id']:[])]){
    if(!(column in rest))continue;
    expect(rest[column],table+'.'+column+' on a retained row').toBeNull();
    delete rest[column];
   }
   return {row:rest};
  })]));
 // Everything a grant or policy could change, except the one function ACL 2100 deliberately narrows.
 const privileges=async()=>({
  relations:await storage.client`select c.oid::regclass::text as rel,c.relacl::text as acl,c.relrowsecurity as rls,c.relforcerowsecurity as force
   from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app') and c.relkind in ('r','p','v','m','S') order by 1`,
  columns:await storage.client`select a.attrelid::regclass::text as rel,a.attname::text as col,a.attacl::text as acl from pg_attribute a
   join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app') and a.attacl is not null order by 1,2`,
  functions:await storage.client`select p.oid::regprocedure::text as fn,p.proacl::text as acl from pg_proc p
   where p.pronamespace in ('public'::regnamespace,'app'::regnamespace) and p.oid<>'app.company_subtree(uuid)'::regprocedure order by 1`,
  policies:await storage.client`select schemaname::text,tablename::text,policyname::text,permissive::text,roles::text,cmd::text,qual,with_check from pg_policies
   where schemaname in ('public','app') order by 1,2,3`,
 });
 try{
  await admin.unsafe(`CREATE DATABASE "${database}"`);created=true;
  mkdirSync(join(folder,'meta'));for(const row of prefix)copyFileSync('db/migrations/'+row.tag+'.sql',join(folder,row.tag+'.sql'));
  writeFileSync(join(folder,'meta/_journal.json'),JSON.stringify({...journal,entries:prefix}));
  await migrate(storage.db,{migrationsFolder:folder});
  const beforeLedger=await ledger();expect(beforeLedger).toHaveLength(668);
  expect(beforeLedger.map(row=>row.hash)).toEqual(prefix.map(row=>hash(readFileSync('db/migrations/'+row.tag+'.sql'))));
  expect(await keys()).toEqual([]);

  await storage.client`insert into tenant(id,workos_org_id,name) values(${tenantA},${randomUUID()},'Fictional upgrade group A'),(${tenantB},${randomUUID()},'Fictional upgrade group B')`;
  await storage.client`insert into company(id,tenant_id,legal_name) values(${root},${tenantA},'Fictional A holding'),(${foreign},${tenantB},'Fictional B company')`;
  await storage.client`insert into company(id,tenant_id,legal_name,parent_company_id) values(${child},${tenantA},'Fictional A subsidiary',${root})`;
  await storage.client`insert into person(id,tenant_id,full_name,primary_email) values(${personA},${tenantA},'Fictional A employee','tenant-fk-a@example.invalid'),(${personB},${tenantB},'Fictional B employee','tenant-fk-b@example.invalid')`;
  await storage.client`insert into app_user(id,tenant_id,person_id,workos_user_id) values(${userA},${tenantA},null,${randomUUID()})`;
  await storage.client`insert into role_assignment(tenant_id,app_user_id,role) values(${tenantA},${userA},'hr_admin')`;
  await storage.client`insert into department(tenant_id,company_id,name) values(${tenantA},${root},'Fictional finance'),(${tenantA},${child},'Fictional operations'),(${tenantB},${foreign},'Fictional B finance')`;
  await storage.client`insert into position(tenant_id,company_id,title) values(${tenantA},${child},'Fictional executive')`;
  await storage.client`insert into cost_center(tenant_id,company_id,code,name) values(${tenantA},${root},'CC1','Fictional HQ')`;
  await storage.client`insert into location(tenant_id,company_id,code,name) values(${tenantA},${root},'HQ','Fictional head office')`;
  await storage.client`insert into employment(id,tenant_id,person_id,company_id,hired_on) values(${employmentA},${tenantA},${personA},${child},'2024-01-01'),(${employmentB},${tenantB},${personB},${foreign},'2024-01-01')`;

  // The defect the old plain FK accepted: tenant A's row naming tenant B's company.
  await storage.client`insert into location(id,tenant_id,company_id,code,name) values(${defect},${tenantA},${foreign},'XB','Fictional misfiled site')`;
  for(const row of TAIL)copyFileSync('db/migrations/'+row.tag+'.sql',join(folder,row.tag+'.sql'));
  writeFileSync(join(folder,'meta/_journal.json'),JSON.stringify({...journal,entries:[...prefix,...TAIL]}));
  const withDefect=await native(),beforePrivileges=await privileges();
  const refused=await migrate(storage.db,{migrationsFolder:folder}).then(()=>null,(e:unknown)=>e);
  const chain:{message?:string;detail?:string;code?:string}[]=[];
  for(let cur=refused as {message?:string;detail?:string;code?:string;cause?:unknown}|null,i=0;cur&&i<4;cur=cur.cause as typeof cur,i++)chain.push(cur);
  const report=chain.find(link=>link.code==='23503');
  expect(report?.message).toBe('Rows reference a company of another tenant; review them before validating');
  expect(report?.detail).toMatch(/^public\.location: Key \(company_id, tenant_id\)=\([0-9a-f-]{36}, [0-9a-f-]{36}\) is not present in table "company"\.$/);
  expect(await ledger()).toEqual(beforeLedger);expect(await keys()).toEqual([]);
  expect(await native()).toEqual(withDefect);
  expect(await storage.client`select has_function_privilege('ai_hr_app','app.company_subtree(uuid)','EXECUTE') as callable`).toEqual([{callable:true}]);

  // The owner resolves the defect deliberately; the upgrade itself never rewrites or deletes it.
  // Complete the original exact 2100-2102 proof before later migrations intentionally add
  // private tables/functions and change policies. The forward-to-current phase follows below.
  await storage.client`delete from location where id=${defect}`;
  const upgradeNative=await native();
  await migrate(storage.db,{migrationsFolder:folder});
  const afterLedger=await ledger();
  expect(afterLedger).toHaveLength(668+TAIL.length);expect(afterLedger.slice(0,668)).toEqual(beforeLedger);
  expect(afterLedger.slice(668).map(row=>({hash:row.hash,created_at:row.created_at}))).toEqual(
   TAIL.map(row=>({hash:hash(readFileSync('db/migrations/'+row.tag+'.sql')),created_at:String(row.when)})));
  expect(await native()).toEqual(upgradeNative);
  expect(await privileges()).toEqual(beforePrivileges);
  const installed=await keys();
  expect(installed).toHaveLength(148);
  expect(installed.filter(row=>!row.convalidated)).toEqual([]);
  expect(installed.map(row=>row.rel)).toEqual(expect.arrayContaining(['department','employment','location','role_assignment','app.attendance_policy_company_epoch']));
  expect(await storage.client`select has_function_privilege('ai_hr_app','app.company_subtree(uuid)','EXECUTE') as callable`).toEqual([{callable:false}]);

  const asAdmin=<T>(body:(tx:postgres.TransactionSql)=>Promise<T>)=>application.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${tenantA},true),set_config('app.user_id',${userA},true),set_config('app.roles','hr_admin',true),set_config('app.grants','[{"role":"hr_admin","companyId":null}]',true)`;
   return body(tx);
  });
  expect(await asAdmin(tx=>tx`select app.can_admin_employment(${employmentA}::uuid) as own,app.can_admin_employment(${employmentB}::uuid) as foreign,app.is_admin_for(${foreign}::uuid) as grant_says`))
   .toEqual([{own:true,foreign:false,grant_says:true}]);
  await expect(storage.client`insert into location(tenant_id,company_id,code,name) values(${tenantA},${foreign},'XB','Fictional misfiled site')`)
   .rejects.toMatchObject({code:'23503',constraint_name:'location_company_tenant_fk'});

  const beforeRerun=await native();await migrate(storage.db,{migrationsFolder:folder});
  expect(await ledger()).toEqual(afterLedger);expect(await native()).toEqual(beforeRerun);
  // Rehearse from the combined staging baseline as well as the historical defect boundary.
  const performanceStart=journal.entries.findIndex(row=>row.tag===PERFORMANCE_MIGRATION_IDENTITIES[0].tag);
  expect(performanceStart).toBe(729);
  expect(journal.entries.slice(performanceStart).map(row=>row.tag)).toEqual([
   ...PERFORMANCE_MIGRATION_IDENTITIES.map(row=>row.tag),
   '3500_ai_centre_architecture_compatibility',
   '3501_ai_centre_mandate_write_order',
   '4338_assistant_rewards_return_presentation_snapshot',
   '4339_assistant_rewards_calendar_cancel_presentation_snapshot',
   '4340_ai_management_presentation_snapshot',
   '4341_home_leave_presentation_snapshot',
   '4342_attendance_clock_policy_audit_scope',
   '5000_access_reader_writer_core',
   '5001_access_reader_writer_serialisers',
   '5002_access_reader_writer_profile_values',
   '5003_access_reader_writer_owner_writers',
   '5004_access_reader_writer_payroll_inputs',
   '5005_access_reader_writer_people_values',
   '5006_access_wave4_admin_fair_exclusive',
   '5010_employee_import_staged_job',
   '5011_bulk_job_kernel',
   '5012_import_release_visibility',
   '5013_bulk_job_least_privilege',
   '5014_bulk_job_owner_attribution',
   '5020_personnel_overview_facts',
   '5030_leave_bulk_jobs',
   '5031_leave_ledger_stage',
   '5032_bulk_job_unbounded_kind',
   '5033_leave_follow_up_jobs',
   '5035_leave_stage_digests',
   '5036_leave_type_pending_year_cycle',
   '5040_roster_bulk_jobs',
   '5041_bulk_job_queue_and_watch',
   '5045_attendance_bulk_jobs',
   '5050_payroll_processing_status',
   '5051_payroll_processing_job',
   '5052_payroll_run_group',
   '5053_bulk_job_settle',
   '5054_payroll_partner_point_read',
   '5055_payroll_history_staged_job',
   '5056_payroll_reprocess_job',
   '5060_register_section_import_jobs',
   '5061_register_import_set_release',
   '5062_employee_import_revert_job',
   '5063_register_import_release_key_authority',
   '5064_employee_import_revert_release_hash',
   '5070_system_label_import_staged_job',
   '5071_workforce_capability_tenant_publication',
   '5075_bulk_job_movement_import',
   '5076_workforce_employment_access_set',
   '5077_bulk_job_movement_check',
   '5078_bulk_job_movement_import_revert',
   '5079_movement_revert_capture',
   '5080_access_administrator_coalesced_assert',
   '5081_reward_access_observation_due',
   '5082_home_own_clock_day',
   '5083_home_own_schedule_range',
   '5090_audit_chain_commit_seal',
   '5120_access_review_custody_held_mode',
   '5121_personnel_search_set_mapping',
   // Board staging window 3 (ccd3a65c), renumbered above release candidate 3 and PR 240's 5122.
   '5123_import_history_kind',
   // Board staging window 4 (4452ba3c).
   '5124_attendance_workflow_skipped_levels',
   // Board item 792053e5, renumbered at the Irwin board integration onto release candidate 3.
   '5125_individual_txn_pricing_marker',
   // Board item 2260a06b, renumbered at the Irwin board integration onto release candidate 3.
   '5126_contract_internship_end_dates',
   // Board item 8d02748a, renumbered at the Irwin board integration onto release candidate 3.
   '5127_import_log_actor_labels',
   // Payroll history effective reads (12 November 2026), above PR 240's 5128.
   '5129_payroll_history_effective_reads',
   // Background AI Formula Generator draft job (12 November 2026), above 5129.
   '5130_pay_formula_ai_draft_job',
   // Irwin attendance workflow lane draft (daa76ed4/96a54ed2).
   '5140_attendance_workflow_cross_company_pending',
   '5141_attendance_workflow_escalation',
   '5142_attendance_on_behalf',
   '5143_attendance_final_decision_window',
   '5144_attendance_lane_security_review',
   // 96a54ed2: the AI Centre controls for the two on-behalf reads.
   '5145_ai_attendance_on_behalf_reads',
   // Irwin Schedule Group Overtime Setting (2f803985): per-date rounding (function replacement only).
   '5150_attendance_policy_dated_rounding',
   // Sweep reads each company's net-swing threshold (draft 9760), allocated 5160 (13 November 2026).
   '5160_sweep_swing_thresholds',
   // Manager Today team minimum (draft 9770), allocated 13 November 2026 as 5161.
   '5161_leave_team_minimum_present',
   // Probation and passport loops act as request-only steps (13 November 2026): draft 9780 allocated as 5162, widened CHECKs only.
   '5162_teras_loop_request_acts',
   // Board release 12 November 2026 (docs/MIGRATION-ALLOCATION.md): Rewards, dashboard and On/Off Boarding block.
   '5400_rewards_direct_configuration',
   '5420_rewards_dashboard_preparation_notices',
   '5460_lifecycle_v9_email_recipients',
   '5480_offboarding_items_assignment_load',
   '5500_rewards_limit_controls',
   '5520_rewards_role_permission_grid',
   '5540_rewards_offcycle_company_balance',
   '5560_rewards_limit_controls_role_level',
   '5580_rewards_config_owner_paths',
   '5600_rewards_config_editor_role_levels',
   '5620_rewards_config_grants_creator_lock',
   // Gate repair (13 November 2026): the ADR-0174 composite key for 5460's lc_v9_email_hold.
   '5640_lifecycle_v9_email_hold_company_tenant',
   // Statutory follow-ups (14 November 2026): EPF Bonus 2012 on the seeded-shape default BONUS pay item.
   '5660_pay_component_bonus_epf_bonus_2012',
   // Board 4604dccc (15 November 2026): payroll history binds a record to the company of its month.
   '5680_payroll_history_dated_company',
   // Board 4604dccc r3 (15 November 2026): payslip snapshots from recorded history.
   '5690_information_payslip_snapshot_from_history',
   // Board 511aa74a (15 November 2026): the employment period link of a Rehired event.
   '5695_employment_rehire_link',
   // Board 4604dccc r4 (16 November 2026): the latest saved information correction controls the SQL readers.
   '5696_information_correction_latest_saved',
   // Probation reshape onto shared HR automation (16 November 2026): shared definitions, Personnel postings (whose
   // company key follows ADR-0174) and shared email templates.
   '5740_automation_shared_definitions',
   '5741_personnel_postings',
   '5742_probation_settings_scope',
   '5743_automation_email_templates',
   '5744_probation_case_at_activation',
   '5745_probation_outcome_override_event',
   '5746_probation_tracker_scale_and_extensions',
   '5747_document_signing_review_routing',
   '5748_automation_runs',
   '5749_probation_delegation',
   '5750_probation_tracker_plan_robustness',
   '5751_probation_queues_and_form_routing',
   '5752_probation_letter_routing',
   '5753_probation_outcome_automation',
   // Lane F (16 November 2026): real email for shared workflow steps.
   '5754_automation_email_delivery',
   '5755_probation_routed_assignment',
   '5756_probation_form_approver_choices',
   '5757_probation_legacy_workflow_move',
   '5758_probation_routed_overrides',
   '5759_probation_employee_own_steps_only',
   '5760_probation_queue_kinds_and_pbp_tasks',
   '5761_probation_automation_recipients_and_tracker_steps',
   // Lane J (16 November 2026): imported saved offline evaluation forms.
   '5762_probation_form_import',
   // Lane K (16 November 2026): Probation access roles, scoped members and the Direct Superiors rule.
   '5763_probation_access_roles',
   // Lane K2 (16 November 2026): the shared routings own a case's PBP and Head of Department.
   '5764_probation_routed_holders',
   // Lane L (16 November 2026): letter signers for unsigned signature blocks and Required signers.
   '5765_probation_letter_signers',
   // Release gate (16 November 2026): company deletion sees the reshape's owner-only company referrers.
   '5766_probation_reshape_company_in_use',
   // Board 237c31e6 (16 November 2026): the request-bound approver Employee ID readers.
   '5770_attendance_workflow_approver_codes',
   // Architecture/performance: shared Access for the existing assistant metadata index.
   '5771_assistant_legacy_index_shared_access',
   '5772_movement_employment_periods',
   '5773_movement_payroll_protection_and_delete',
   '5774_employment_payment_method_history',
   '5775_movement_payment_method_field',
   '5776_workforce_payroll_input_invalidation',
   '5777_movement_closed_payroll_metadata',
   '5778_movement_payroll_windows',
   '5779_hire_company_allocation_review',
   // Recruitment slices 1–25 (17 November 2026; renumbered 5700–5727 → 5850–5877).
   '5850_recruiting_partner_role',
   '5851_recruitment_core',
   '5852_recruitment_team_interviews',
   '5853_recruitment_offers_hire_handoff',
   '5854_recruitment_requisitions',
   '5855_recruitment_candidate_privacy',
   '5856_recruitment_report_indexes',
   '5857_recruitment_referrals',
   '5858_recruitment_careers_page',
   '5859_recruitment_tasks',
   '5860_recruitment_agencies',
   '5861_recruitment_screening',
   '5862_recruitment_background_checks',
   '5863_recruitment_talent_pools_blocked_list',
   '5864_recruitment_consume_invitation_access_lock',
   '5865_recruitment_custom_fields',
   '5866_recruitment_position_templates',
   '5867_recruitment_import_export',
   '5868_recruitment_waiting_limits',
   '5869_recruitment_interview_setup',
   '5870_recruitment_candidate_email',
   '5871_recruitment_candidate_email_interviews_offers',
   '5872_recruitment_careers_verified_applicants',
   '5873_recruitment_candidate_response_links',
   '5874_recruitment_candidate_survey',
   '5875_recruitment_referral_rewards_agency_fees',
   '5876_recruitment_ai_match_summary',
   '5877_recruitment_agency_portal',
   ...APPROVED_BOARD_TAIL.map(row=>row.tag),
   ...APPROVED_COMBINED_RELEASE_TAGS,
   ...APPROVED_BOARD_PENDING_TAIL.map(row=>row.tag),
  ]);
  expect(journal.entries.slice(919,924)).toEqual(APPROVED_BOARD_TAIL);
  expect(journal.entries.slice(-APPROVED_BOARD_PENDING_TAIL.length)).toEqual(APPROVED_BOARD_PENDING_TAIL);
  const stagingPrefix=journal.entries.slice(0,performanceStart);
  expect(stagingPrefix.filter(row=>row.tag==='3900_individual_transaction_calculation_method')).toHaveLength(1);
  for(const row of stagingPrefix.slice(prefix.length+TAIL.length)){
   copyFileSync('db/migrations/'+row.tag+'.sql',join(folder,row.tag+'.sql'));
  }
  writeFileSync(join(folder,'meta/_journal.json'),JSON.stringify({...journal,entries:stagingPrefix}));
  await migrateApprovedUpgrade(storage,folder);
  const beforePerformanceLedger=await ledger();
  expect(beforePerformanceLedger).toHaveLength(stagingPrefix.length);
  expect(beforePerformanceLedger.slice(0,afterLedger.length)).toEqual(afterLedger);
  expect(beforePerformanceLedger.slice(afterLedger.length).map(({hash,created_at})=>({hash,created_at}))).toEqual(
   stagingPrefix.slice(afterLedger.length).map(row=>({hash:hash(readFileSync('db/migrations/'+row.tag+'.sql')),created_at:String(row.when)})));
  const clockTable='attendance_clock_policy_revision';
  const clockTableAcl=()=>storage.client`select
   a.grantee::regrole::text as grantee,a.grantor::regrole::text as grantor,a.privilege_type,a.is_grantable
   from pg_class c cross join lateral aclexplode(c.relacl) a
   where c.oid='public.attendance_clock_policy_revision'::regclass order by 1,2,3,4`;
  const beforeClockTableAcl=await clockTableAcl();
  const clockSelectRevoked=(row:(typeof beforeClockTableAcl)[number])=>row.grantee==='ai_hr_app'&&row.privilege_type==='SELECT';
  expect(beforeClockTableAcl.filter(clockSelectRevoked)).toHaveLength(1);
  const beforePerformancePrivileges=await privileges();
  await migrate(storage.db,{migrationsFolder:'db/migrations'});
  const afterPerformancePrivileges=await privileges();
  // The exact signed resignation construction changes only this invoker trigger's
  // subject lookup branch; its identity, owner-only ACL and other callers remain.
  // Contract source admission preserves this native invoker trigger identity,
  // owner-only ACL and all existing callers.
  const [v9Integrity]=await storage.client`select prosecdef as security_definer,
   has_function_privilege('ai_hr_app',oid,'EXECUTE') as app_execute,
   exists(select 1 from aclexplode(coalesce(proacl,acldefault('f',proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as public_execute
   from pg_proc where oid='app.lc_v9_integrity()'::regprocedure`;
  expect(v9Integrity).toEqual({security_definer:false,app_execute:false,public_execute:false});
  // Every function the forward migrations add, with its reviewed EXECUTE privileges: private functions are not
  // callable by the application role, and none is callable by PUBLIC. The policy-side and trigger-WHEN helpers are
  // granted to exactly the roles their policies or the domain_event writers are (test/policy-helper-function-grants).
  const privateFunctions=[
   ...contractIntent.functionsAdded.filter(fn=>!fn.appExecute).map(fn=>fn.signature),
   // Movement5777: shared metadata implementation is private; only the validated public wrappers execute it.
   'app.preserve_payroll_metadata(uuid,boolean)',
   // 5850–5877: Recruitment owner-only helpers and definers (careers, portal, sweeps), not executable by ai_hr_app.
   'app.recruitment_agency_check(uuid,uuid,text,text,text,text,uuid,boolean)','app.recruitment_agency_matches(uuid,uuid,text,text,text,text,uuid)','app.recruitment_agency_portal_anonymous()',
   'app.recruitment_agency_portal_consultants(uuid,uuid,text)','app.recruitment_agency_portal_prune(uuid,uuid)','app.recruitment_agency_portal_session_at(text,text)',
   'app.recruitment_agency_portal_site(text)','app.recruitment_agency_submission_link()','app.recruitment_application_applied_now()',
   'app.recruitment_background_check_cancel_reason_settled()','app.recruitment_background_check_has_detail()','app.recruitment_blocked_lock_key(uuid,uuid)',
   'app.recruitment_blocked_mark(uuid,uuid,uuid,uuid,uuid,uuid,uuid)','app.recruitment_blocked_match(uuid,uuid,uuid,boolean)','app.recruitment_blocked_match_application()',
   'app.recruitment_candidate_email_claim(integer)','app.recruitment_candidate_email_finish(uuid,uuid,text,text)','app.recruitment_candidate_email_hour_count_owner(uuid,uuid)',
   'app.recruitment_candidate_email_purge(integer)','app.recruitment_candidate_email_start(uuid,uuid,text)','app.recruitment_candidate_email_target(uuid,uuid)',
   'app.recruitment_candidate_email_worker_ok()','app.recruitment_careers_email_digest(text)','app.recruitment_careers_prune()',
   'app.recruitment_careers_site_at(text)','app.recruitment_careers_submit(text,uuid,text,text,text,text,text,integer,boolean,text,text,bytea)','app.recruitment_careers_verification_required(uuid,uuid)',
   'app.recruitment_check_candidate_email_queue()','app.recruitment_clear_to_assign()','app.recruitment_enabled_for(uuid)',
   'app.recruitment_guard_agency_detail()','app.recruitment_guard_agency_fee()','app.recruitment_guard_agency_portal_submission()',
   'app.recruitment_guard_agency_setup()','app.recruitment_guard_agency_submission()','app.recruitment_guard_application()',
   'app.recruitment_guard_application_event()','app.recruitment_guard_archive_reason()','app.recruitment_guard_background_check()',
   'app.recruitment_guard_background_check_detail()','app.recruitment_guard_background_check_file()','app.recruitment_guard_background_check_type()',
   'app.recruitment_guard_background_check_type_link()','app.recruitment_guard_blocked()','app.recruitment_guard_candidate()',
   'app.recruitment_guard_candidate_child()','app.recruitment_guard_candidate_email()','app.recruitment_guard_candidate_email_setting()',
   'app.recruitment_guard_candidate_email_template()','app.recruitment_guard_candidate_import()','app.recruitment_guard_careers_application()',
   'app.recruitment_guard_careers_author()','app.recruitment_guard_careers_notice()','app.recruitment_guard_careers_site()',
   'app.recruitment_guard_custom_field()','app.recruitment_guard_custom_field_option()','app.recruitment_guard_custom_value()',
   'app.recruitment_guard_evaluation_form()','app.recruitment_guard_export_template()','app.recruitment_guard_hire_handoff()',
   'app.recruitment_guard_identity()','app.recruitment_guard_interview()','app.recruitment_guard_interview_place()',
   'app.recruitment_guard_interview_question_link()','app.recruitment_guard_interview_setup()','app.recruitment_guard_interviewer()',
   'app.recruitment_guard_interviewer_group_member()','app.recruitment_guard_job()','app.recruitment_guard_job_agency_contract()',
   'app.recruitment_guard_job_careers_page()','app.recruitment_guard_job_referral_portal()','app.recruitment_guard_job_referral_reward()',
   'app.recruitment_guard_job_template()','app.recruitment_guard_offer()','app.recruitment_guard_offer_approval()',
   'app.recruitment_guard_offer_field()','app.recruitment_guard_offer_value()','app.recruitment_guard_position_template()',
   'app.recruitment_guard_position_template_value()','app.recruitment_guard_preview_quota()','app.recruitment_guard_referral()',
   'app.recruitment_guard_referral_reward()','app.recruitment_guard_repeat_application()','app.recruitment_guard_requisition()',
   'app.recruitment_guard_requisition_approval()','app.recruitment_guard_review_mark()','app.recruitment_guard_scorecard()',
   'app.recruitment_guard_screening_answer()','app.recruitment_guard_screening_request()','app.recruitment_guard_stage()',
   'app.recruitment_guard_stage_waiting_rule()','app.recruitment_guard_tag()','app.recruitment_guard_talent_pool()',
   'app.recruitment_guard_talent_pool_member()','app.recruitment_guard_talent_pool_share()','app.recruitment_guard_task_read_marker()',
   'app.recruitment_guard_to_assign()','app.recruitment_referral_freeze_reward()','app.recruitment_referrer_companies()',
   'app.recruitment_response_state(app.recruitment_response_link)','app.recruitment_screening_answered()','app.recruitment_screening_close_for_application()',
   'app.recruitment_screening_close_for_reviewer()','app.recruitment_settle_candidate_import(uuid)','app.recruitment_survey_issue(uuid,uuid,text)',
   'app.recruitment_survey_live(text)','app.recruitment_survey_prune()','app.recruitment_talent_pool_sharing_follows()',
   'app.recruitment_withdraw_interview_emails()',
   // Owner-only team admission, communication custody and immutable receipt trigger.
   'app.resignation_letter_step_mine(jsonb,jsonb)',
   'app.resignation_letter_owner_mine(jsonb)',
   'app.resignation_communication_case_scope(uuid,uuid)',
   'app.resignation_communication_test_immutable()',

   // Native managed-submission cutover: the insert trigger remains owner-only.
   'app.resignation_submission_guard()',
   // Resignation9991/9993: private command verifiers and revoked original Probation implementations.
   'app.offboarding_posting_group_members(text)','app.offboarding_posting_references_ok(uuid,jsonb)','app.offboarding_posting_values_ok(text,jsonb)','app.personnel_posting_approve_probation_v1(uuid,integer,jsonb)','app.personnel_posting_create_probation_v1(text,uuid,uuid,text,jsonb,text,text)','app.personnel_posting_edit_probation_v1(uuid,integer,jsonb)','app.personnel_posting_visible_probation_v1(text,uuid,text)','app.resignation_command_allowed(uuid,jsonb)','app.resignation_journey_subject_guard()','app.resignation_managed_request_guard()','app.resignation_notification_owner()','app.resignation_notification_valid(notification)','app.resignation_pending_steps(jsonb)','app.resignation_runtime_consume(text,uuid,jsonb)','app.resignation_runtime_intent(uuid)',
   // 5763: Probation access helpers, owner only.
   'app.probation_access_scope_check(uuid,uuid,date,date)','app.probation_intake_admin_for(uuid,uuid,uuid)','app.probation_permitted_companies(uuid,text[])','app.probation_permitted_scope(text,uuid[])','app.probation_postings_admin(uuid[])','app.probation_superior_rule()',
   // 5764: the routed holder resolver and routing-rule helpers, owner only.
   'app.probation_routed_holders(uuid[])','app.probation_routing_dimension(jsonb,text[])','app.probation_routing_weight(jsonb,integer)',
   // 5763: Probation access helpers, owner only.
   'app.probation_access_scope_check(uuid,uuid,date,date)','app.probation_intake_admin_for(uuid,uuid,uuid)','app.probation_permitted_companies(uuid,text[])','app.probation_permitted_scope(text,uuid[])','app.probation_postings_admin(uuid[])','app.probation_superior_rule()',
   // 5760: owner-only helpers.
   'app.probation_pending_signer_kinds(uuid)',
   // Board 511aa74a (5695): the rehire link guard is a trigger function, owner only.
   'app.employment_rehire_link_guard()',
   // 5756: approver role, group membership, approver label and form route checks, owner only.
   'app.probation_form_approver_role(text)','app.probation_v9_group_member(text,uuid)','app.probation_form_approver_label(text)','app.probation_validate_form_route(jsonb,integer)',
   // Probation core (5742, 5744-5746, 5749-5751): internal helpers, never granted to the application role.
   'app.probation_company_ancestors(uuid[])',
   'app.probation_config_write_company(uuid,text,jsonb,boolean,integer)',
   'app.probation_did_not_join(uuid)',
   'app.probation_general_delegate(uuid,uuid,text)',
   'app.probation_holders_set(uuid[])',
   'app.probation_settings_materialize(uuid[])',
   'app.probation_settings_scope_check(text,jsonb)',
   'app.probation_source_from_start(jsonb,uuid)',
   'app.probation_visible_among(uuid[])',
   // 5752: routed letter template checks, owner only.
   'app.probation_letter_routed(jsonb)','app.probation_letter_routing_signatures_ok(jsonb)','app.probation_letter_routing_valid(jsonb)',
   // 5753: the posting-approval trigger function, owner only.
   'app.probation_posting_approved()',
   // 5754: the workflow email immutability trigger function, owner only.
   'app.automation_email_immutable()',
   // 5748: the run-log bound check, owner only.
   'app.automation_run_log_valid(jsonb)',
   // 5741: the approval-commit trigger and two internal posting value helpers, never granted to the application role.
   'app.personnel_posting_approval_complete()','app.personnel_posting_day(jsonb)','app.personnel_posting_values_ok(text,jsonb)',
   // Board window 4 (5124): a trigger function, never granted to the application role.
   // 5129: the set-wise effective-snapshot owner, inlined into app.payroll_history_effective and the batch aggregate.
   // Board release block 5400-5560: three trigger functions, owner only.
   // 5580/5600: owner-only readers, trigger functions, the PAT repricing chain and the review creator's source copies.
   // daa76ed4/96a54ed2 (5140-5142): the login rule helper and two trigger functions, never granted to the application role.
   'app.attendance_workflow_approver_login(uuid)','app.attendance_workflow_stage_clock()','app.attendance_correction_submitter_guard()',
   // 5143: the request-bound final-decision read window proof, called only by the owner-run visibility functions.
   'app.attendance_effect_window_employment()',
   // 5144: the window token and proof (owner only).
   'app.attendance_final_window_token(uuid,uuid)','app.attendance_final_window_prove(uuid)',
   'app._access_bootstrap_eligible(uuid,uuid)','app._access_workforce_list_rows(uuid[])','app._ai_control_context_for_purpose(text,boolean,boolean)',
   'app._ai_control_context_policy_facts(text,boolean,boolean)','app._ai_provider_presentation_actor_valid()','app._assert_assistant_rewards_presentation_v1(text)',
   'app._assistant_assigned_index_login(uuid,boolean)','app._assistant_presentation_feature_unpaused_v1()','app._assistant_rewards_calendar_choice_payload_v1()',
   'app._assistant_rewards_cancel_choice_payload_v1()','app._assistant_rewards_return_choice_payload_v1()','app._domain_event_chain_key_held(uuid)',
   'app._domain_event_chain_seal_tenant(uuid)','app._personnel_company_tags(uuid[],date)','app._personnel_employment_tags(uuid[],date)',
   'app.access_administrator_assert_run()','app.access_administrator_guard_tenant()','app.access_capability_effective(uuid)',
   'app.access_lock_assert_strict(uuid,text,text)','app.ai_centre_mandate_bound_tenant()','app.ai_centre_mandate_write_order()',
   'app.attendance_workflow_preview_bind()','app.bulk_job_capability_held(uuid)','app.bulk_job_clear_inputs(uuid,boolean)',
   'app.bulk_job_event_attribution()','app.bulk_job_held(uuid)','app.bulk_job_input_conforms(jsonb,integer,jsonb)',
   'app.bulk_job_input_shape_valid(jsonb)','app.bulk_job_lease_capability(uuid,uuid,text)','app.bulk_job_seal_verify(uuid,text)',
   'app.bulk_job_step_digest(text,integer,jsonb,text,jsonb,text)','app.bulk_job_value_digest(jsonb)','app.domain_event_chain_arm()',
   'app.domain_event_chain_seal_now()','app.employee_import_revert_release(uuid,boolean)','app.employment_void_reference_blockers(uuid[])',
   'app.import_discard_batch(uuid,uuid,uuid,text,integer)','app.import_marker_visible(uuid)','app.import_settle(uuid,uuid,integer)',
   'app.label_import_marker_visible(uuid)','app.leave_ledger_stage_stamp()','app.movement_revert_capture_never_commits()',
   'app.movement_revert_capture_row()','app.notification_event_processing_enqueue()','app.org_structure_statement_lock()',
   'app.payroll_history_effective_ids(uuid[])','app.payroll_history_row_visible(text,uuid)','app.register_import_release(uuid,boolean)',
   'app.reward_access_self_change_guard()','app.reward_config_apply_confirmed_pat(uuid,uuid)','app.reward_config_architecture_for_source(uuid,uuid,uuid,date)',
   'app.reward_config_identity_guard()','app.reward_config_library_capture_revision()','app.reward_config_library_input_guard()',
   'app.reward_config_pat_confirm_apply()','app.reward_config_pat_input_guard()','app.reward_config_planned_policy_snapshot(jsonb,jsonb,jsonb,jsonb)',
   'app.reward_config_policy_source(uuid)','app.reward_config_reprice_draft_pat(uuid,uuid)','app.reward_config_snapshot_pay_change_kind(uuid)',
   'app.reward_config_source_org_tags(uuid,date)','app.reward_config_uploaded_binding()','app.reward_limit_version_guard()',
   'app.system_label_import_discard_batch(uuid,uuid,uuid,uuid,integer)',
  ];
  // 5620 took EXECUTE on the 5580 configuration predicates and the creating flag away from PUBLIC; each is granted to
  // the roles that evaluate it (test/rewards-config-grants-lock.test.ts), so no added function is callable by PUBLIC.
  // 5850–5877: Recruitment's SECURITY INVOKER predicates and normalisers keep the default PUBLIC EXECUTE (they run with the
  // caller's own privileges).
  const publicFunctions:string[]=[
   // 9660: the administration-scope memo's served path keeps the default PUBLIC EXECUTE, as app.is_company_descendant
   // (the question it answers) does: the invoker functions app.is_admin_for and app.can_admin_payroll_for call it as
   // whichever role evaluates them. (10010 dropped 9660's two workers.)
   'app.admin_scope_descendant(uuid,uuid)',
   // 8050: the full set-up rights predicate is executable by every role (row-security predicates call it).
   'app.reward_full_config_admin()',
   // 8070: the full set-up rights rows list is IMMUTABLE and executable by every role, like the predicate.
   'app.reward_full_config_rows()',
   'app.can_admin_recruitment_for(uuid)','app.can_operate_recruitment_job(uuid,uuid)','app.can_read_recruitment_application(uuid,uuid,uuid)',
   'app.can_review_recruitment_job(uuid,uuid)','app.can_see_recruitment_company(uuid)','app.recruitment_candidate_lock_key(uuid,uuid)',
   'app.recruitment_contract_usable(uuid)','app.recruitment_destroying_application(uuid)','app.recruitment_has_job_role(uuid,text[])',
   'app.recruitment_interviews_application(uuid)','app.recruitment_norm_email(text)','app.recruitment_norm_id(text)',
   'app.recruitment_norm_mobile(text)','app.recruitment_norm_name(text)','app.recruitment_offer_value_visible(uuid,uuid,uuid,uuid)',
   'app.recruitment_operates_candidate(uuid,uuid)','app.recruitment_operates_in_company(uuid)','app.recruitment_reads_candidate(uuid)',
   'app.recruitment_reviews_candidate(uuid,uuid)','app.recruitment_scorecards_private(uuid)','app.recruitment_team_in_company(uuid)',
   // 8050: the full set-up rights predicate is executable by every role (row-security predicates of any role call it).
   'app.reward_full_config_admin()',
   // 8070: the always-Full row list is read by every role's row-security predicates.
   'app.reward_full_config_rows()',
  ];
  const addedFunctions=[
   // Handoff corrections: exact native team, date and case-communication entry points; never PUBLIC.
   'app.resignation_letter_step_mine(jsonb,jsonb)',
   'app.resignation_letter_owner_mine(jsonb)',
   'app.resignation_communication_case_scope(uuid,uuid)',
   'app.resignation_communication_test_immutable()',
   'app.resignation_offboarding_date_intent(uuid,date,date)',
   'app.resignation_offboarding_date_store(uuid,integer,date,date,jsonb)',
   'app.resignation_communication_scope(uuid,uuid,uuid)',
   'app.resignation_communication_test_receipt(uuid,integer,uuid,text,uuid,uuid)',
   'app.resignation_communication_test_begin(uuid,integer,uuid,text,uuid,uuid,jsonb)',
   'app.resignation_communication_test_queue(uuid,integer,uuid,text,uuid,jsonb)',
   'app.resignation_communication_runs(uuid,uuid)',
   'app.resignation_communication_offboarding_context(uuid,uuid,uuid)',
   'app.resignation_communication_files(uuid,uuid)',

   // Human-only pending Offboarding posting member labels; application EXECUTE, never PUBLIC.
   'app.offboarding_posting_waiting_members(uuid[])',
   // Scoped company-retention boolean; journey rows retain their existing custody-only RLS.
   'app.resignation_company_in_use(uuid)',
   // Reverse-linked clearance template IDs: scoped native metadata, application EXECUTE only.
   'app.resignation_offboarding_template_ids(uuid)',
   // HMAC-bound missing-decision repair audience: application entry point, never PUBLIC.
   'app.resignation_decision_repair_audience(uuid)',
   // Verified managed-V9 classification; a scoped native boolean, callable by the application only.
   'app.resignation_offboarding_case_managed(uuid)',
   // Final shared directory and managed-submission cutover helpers.
   'app.contract_configuration_directory(uuid[],text,uuid[])','app.resignation_managed_submission_enabled(uuid)','app.resignation_submission_guard()',
   // Resignation9991/9992/9993/9995: explicit native entry points and private implementation identities.
   'app.offboarding_posting_choices(uuid,text)','app.offboarding_posting_due(uuid,date)','app.offboarding_posting_edit_event(uuid,integer,text,jsonb)','app.offboarding_posting_group(uuid,text)','app.offboarding_posting_group_members(text)','app.offboarding_posting_ops(uuid)','app.offboarding_posting_queue_access()','app.offboarding_posting_reassign(text,text)','app.offboarding_posting_receipt(uuid)','app.offboarding_posting_references_ok(uuid,jsonb)','app.offboarding_posting_reject(uuid,integer,text)','app.offboarding_posting_terms(uuid)','app.offboarding_posting_values_ok(text,jsonb)','app.personnel_posting_approve_probation_v1(uuid,integer,jsonb)','app.personnel_posting_create_probation_v1(text,uuid,uuid,text,jsonb,text,text)','app.personnel_posting_edit_probation_v1(uuid,integer,jsonb)','app.personnel_posting_visible_probation_v1(text,uuid,text)','app.resignation_command_allowed(uuid,jsonb)','app.resignation_configuration_usage(text[],text[])','app.resignation_email_assets(uuid,uuid,text)','app.resignation_email_files(uuid,uuid,text)','app.resignation_email_queue(uuid,text,uuid[],uuid[],text,text,jsonb)','app.resignation_handoff_active()','app.resignation_journey_access(uuid)','app.resignation_journey_admit(text,text)','app.resignation_journey_can_act(uuid,text)','app.resignation_journey_context(uuid,uuid)','app.resignation_journey_create(uuid,jsonb,uuid[])','app.resignation_journey_notify(uuid,text,uuid[],text,text)','app.resignation_journey_save(uuid,integer,text,text,jsonb,uuid[],uuid)','app.resignation_journey_subject_guard()','app.resignation_managed_clearance_ready(uuid)','app.resignation_managed_request_guard()','app.resignation_notification_owner()','app.resignation_notification_valid(notification)','app.resignation_offboarding_admit(uuid)','app.resignation_offboarding_intent(uuid)','app.resignation_offboarding_sequence(uuid)','app.resignation_pending_steps(jsonb)','app.resignation_posting_run_rejected(uuid,uuid,text)','app.resignation_request_is_managed(uuid)','app.resignation_run_retry_save(uuid,jsonb)','app.resignation_runtime_consume(text,uuid,jsonb)','app.resignation_runtime_intent(uuid)','app.resignation_runtime_readable(uuid,uuid,uuid)',
   // Board window 4 (5124): the preview binding trigger (owner only) and the superior diagnostic.
   // Board release block 5400-5560 (12 November 2026): the Rewards, dashboard and On/Off Boarding functions. Kept sorted.
   // daa76ed4/96a54ed2 (5140-5144, origin/alpha 65e23a1e7): the attendance resolution, escalation, on-behalf and final-window functions.
   // 5160 (origin/alpha de15677b0): the sweep's net-swing threshold reader.
   // Probation reshape (5740, 5741, 5743; 16 November 2026): shared automation and Personnel postings functions.
   // 5747/5748: document signing review-routing helpers and the shared workflow-run functions.
   // Probation core (5742, 5744-5746, 5749, 5751; 16 November 2026): settings scope, case at activation, override event, set-based access and tracker, delegation, work queues.
   // 5752: routed Probation letters (routing context, route freeze and three owner-only template checks).
   // 5753: Probation outcomes on the shared workflow runner (context, notify, outcome runs, posting effect, posting-approval trigger).
   // 5754: shared workflow email (queue, the private sender's target, start and finish, and the owner-only immutability trigger).
   // 5755: routed Probation steps (assignment facts for the V9 assignment owner).
   // 5756: approver choices on form approval rows (approver role helper, form route validator, group membership and label helpers, routing context and approver freeze).
   // 5757: legacy Probation workflows move to the shared engine (legacy audience, move and its list, daily overdue summary cases).
   // 5762: imported saved evaluation forms (import, the reviewer's list and the original-file download).
   // Board 511aa74a (5695): the rehire link guard, its Roll Back writer and blockers, and the person-state count.
   // 5763: Probation access (role, member and rule commands, the page reader, people search and navigation, permission and scope helpers).
   // 5764: the routed PBP and Head of Department resolver and its two routing-rule helpers, owner only.
   'app._access_bootstrap_eligible(uuid,uuid)','app._access_workforce_list_rows(uuid[])','app._ai_control_context_for_purpose(text,boolean,boolean)',
   'app._ai_control_context_policy_facts(text,boolean,boolean)','app._ai_provider_presentation_actor_valid()','app._assert_assistant_rewards_presentation_v1(text)',
   'app._assistant_assigned_index_login(uuid,boolean)','app._assistant_presentation_feature_unpaused_v1()','app._assistant_rewards_calendar_choice_payload_v1()',
   'app._assistant_rewards_cancel_choice_payload_v1()','app._assistant_rewards_return_choice_payload_v1()','app._domain_event_chain_key_held(uuid)',
   'app._domain_event_chain_seal_tenant(uuid)','app._personnel_company_tags(uuid[],date)','app._personnel_employment_tags(uuid[],date)',
   'app.access_administrator_assert_run()','app.access_administrator_guard_tenant()','app.access_administrator_set_lock(uuid)',
   'app.access_capability_effective(uuid)','app.access_configuration_exclusive_wait(uuid,integer)','app.access_configuration_write_lock()',
   'app.access_editor_presentation_v1()','app.access_lock_assert_strict(uuid,text,text)','app.access_lock_mode_held(uuid)',
   'app.access_profile_policy_read_lock()','app.access_profile_policy_value_lock()','app.access_workforce_employment_permitted(uuid,uuid,timestamp with time zone,uuid,uuid[])',
   'app.access_workforce_list_facts()','app.access_workforce_list_rows_for_ids(uuid[])','app.access_workforce_permitted_companies(text)',
   'app.access_workforce_picker_facts(uuid[])','app.ai_centre_mandate_bound_tenant()','app.ai_centre_mandate_write_order()',
   'app.assistant_rewards_calendar_presentation_choices_v1()','app.assistant_rewards_cancel_presentation_choices_v1()','app.assistant_rewards_return_presentation_choices_v1()',
   'app.attendance_clock_policy_history(uuid,uuid)','app.attendance_correction_submitter_guard()','app.attendance_effect_window_employment()',
   'app.attendance_final_window_prove(uuid)','app.attendance_final_window_token(uuid,uuid)','app.attendance_frozen_actor_identity_keys(jsonb,text)',
   // Board 237c31e6 (5770): the two request-bound approver Employee ID readers, EXECUTE for the application role.
   'app.attendance_pending_visible_headers(uuid)','app.attendance_workflow_approver_codes(uuid[])','app.attendance_workflow_approver_login(uuid)','app.attendance_workflow_close_final_window()',
   'app.attendance_workflow_escalate(uuid,date)','app.attendance_workflow_escalation_due(date,date,uuid,integer)','app.attendance_workflow_escalation_written(uuid,uuid,integer)',
   'app.attendance_workflow_hierarchy_v5(uuid,integer)','app.attendance_workflow_on_behalf_allowed(uuid,integer,text)','app.attendance_workflow_on_behalf_slot(uuid,uuid)',
   'app.attendance_workflow_open_final_window(uuid)','app.attendance_workflow_preview_bind()','app.attendance_workflow_route_approver_codes(uuid,uuid)','app.attendance_workflow_stage_clock()',
   'app.attendance_workflow_superior_diagnostic(uuid,integer)','app.automation_active_users(uuid[])','app.automation_assignment_groups()',
   'app.automation_can_configure(text)','app.automation_can_configure_any()','app.automation_can_run(text,uuid)',
   'app.automation_email_finish(uuid,uuid,text,text)','app.automation_email_immutable()','app.automation_email_queue(text,uuid,text,uuid[],uuid[],text,text)',
   'app.automation_email_start(uuid,uuid,text,jsonb)','app.automation_email_target(uuid,uuid,text)','app.automation_email_template_save(uuid,text,text,boolean,text,text,jsonb,boolean,integer,text)',
   'app.automation_routing_save(uuid,text,jsonb,boolean,integer,text)','app.automation_run_log_valid(jsonb)','app.automation_run_save(uuid,text,text,integer,uuid,jsonb,jsonb,text)',
   'app.automation_run_start(uuid,text,uuid,integer,uuid,text,text,text,jsonb,jsonb)','app.automation_run_subject_access(text,uuid)','app.automation_runner_waiting(text,uuid,uuid)',
   'app.automation_runner_workflows(text,text,uuid)','app.automation_workflow_save(uuid,text,text,boolean,jsonb,integer,text)','app.bulk_job_access(uuid)',
   'app.bulk_job_admit()','app.bulk_job_attribution()','app.bulk_job_capability_held(uuid)',
   'app.bulk_job_clear_inputs(uuid,boolean)','app.bulk_job_enqueue(text,uuid,uuid[],text,bytea,jsonb)','app.bulk_job_event_attribution()',
   'app.bulk_job_fence(uuid,text)','app.bulk_job_held(uuid)','app.bulk_job_input_conforms(jsonb,integer,jsonb)',
   'app.bulk_job_input_shape_valid(jsonb)','app.bulk_job_lease_capability(uuid,uuid,text)','app.bulk_job_mark_watched(uuid)',
   'app.bulk_job_notice_recipients(uuid)','app.bulk_job_pending_steps(uuid,integer)','app.bulk_job_request_cancel(uuid,text)',
   'app.bulk_job_scope_current(text,uuid[])','app.bulk_job_seal_verify(uuid,text)','app.bulk_job_step_digest(text,integer,jsonb,text,jsonb,text)',
   'app.bulk_job_step_update(uuid,integer[],jsonb)','app.bulk_job_steps_put(uuid,boolean,jsonb)','app.bulk_job_value_digest(jsonb)',
   'app.bulk_job_waiting(uuid)','app.bulk_job_worker_ready(text)','app.bulk_job_worker_update(uuid,jsonb)',
   'app.can_admin_recruitment_for(uuid)',
   'app.can_operate_recruitment_job(uuid,uuid)',
   'app.can_read_recruitment_application(uuid,uuid,uuid)',
   'app.can_review_recruitment_job(uuid,uuid)',
   'app.can_see_recruitment_company(uuid)',
   'app.contract_renewal_open(uuid)','app.delegated_approval_subjects(uuid[],text,text)','app.document_signing_can_edit(jsonb,uuid)',
   'app.document_signing_content_visible(uuid,boolean)','app.document_signing_locked(jsonb)','app.document_signing_owner(jsonb)',
   'app.document_signing_owner_step(jsonb)','app.document_signing_pending_steps(jsonb)','app.document_signing_returned(jsonb)',
   'app.document_signing_round_actions(jsonb)','app.domain_event_chain_arm()','app.domain_event_chain_flush(uuid)',
   'app.domain_event_chain_seal_now()','app.domain_event_chain_sealing()','app.employee_import_revert_release(uuid,boolean)',
   'app.employment_rehire_link_guard()','app.employment_rehire_person_state(uuid,date)','app.employment_rehire_rollback(uuid,text)',
   'app.employment_rehire_rollback_blockers(uuid)','app.employment_void_reference_blockers(uuid[])','app.home_leave_presentation_index(text)',
   'app.home_own_clock_day(uuid,date,date)','app.home_own_schedule_range(uuid,date,date)','app.import_activation_conflicts(uuid)',
   'app.import_discard_batch(uuid,uuid,uuid,text,integer)','app.import_hidden_attempt_ids()','app.import_log_actor_facts(text,uuid[])',
   'app.import_marker_released(uuid)','app.import_marker_visible(uuid)','app.import_pending_employment_ids()',
   'app.import_pending_guard()','app.import_pending_person_ids()','app.import_pending_stamp()',
   'app.import_release(uuid)','app.import_released_attempt_ids()','app.import_settle(uuid,uuid,integer)',
   'app.label_import_marker_visible(uuid)','app.leave_ledger_stage_stamp()','app.leave_stage_digests(uuid[],uuid[],boolean)',
   'app.leave_stage_release(uuid,uuid)','app.leave_stage_released_ids()','app.may_have_attendance_task_metadata()',
   'app.movement_revert_capture_never_commits()','app.movement_revert_capture_row()','app.notification_event_processing_enqueue()',
   'app.notification_projection_exists(uuid,uuid,text)','app.org_structure_statement_lock()','app.payroll_batch_period_required()',
   'app.payroll_history_batch_admin_totals(uuid)','app.payroll_history_batch_visible_totals(uuid)','app.payroll_history_effective_ids(uuid[])',
   'app.payroll_history_hidden_rows(text)','app.payroll_history_row_visible(text,uuid)','app.payroll_history_self_employment_ids()',
   'app.payroll_history_stage_busy(uuid)','app.payroll_history_stage_open(uuid,uuid,text)','app.payroll_history_stage_release(uuid)',
   'app.payroll_history_stage_stamp()','app.payroll_input_lock_keys(uuid[],uuid)','app.personnel_list_rows_for_ids(date,uuid[],uuid[])',
   'app.personnel_overview_facts(date,uuid[])','app.personnel_overview_filter_fields(date,uuid[])','app.personnel_overview_narrow_rows(date,uuid[])',
   'app.personnel_overview_page_rows(date,uuid[],uuid[])','app.personnel_overview_page_rows_typed(date,uuid[],uuid[])','app.personnel_posting_approval_complete()',
   'app.personnel_posting_approve(uuid,integer,jsonb)','app.personnel_posting_approver(text)','app.personnel_posting_create(text,uuid,uuid,text,jsonb,text,text)',
   'app.personnel_posting_day(jsonb)','app.personnel_posting_edit(uuid,integer,jsonb)','app.personnel_posting_groups(text[])',
   'app.personnel_posting_people(uuid[])','app.personnel_posting_record_movement(uuid,text)','app.personnel_posting_values_ok(text,jsonb)',
   'app.personnel_posting_visible(text,uuid,text)','app.personnel_private_search_entries(text,uuid[])','app.personnel_search_candidates(uuid[],boolean,boolean,text,text,text,text,text[])',
   'app.probation_access_admin()','app.probation_access_member_add(uuid,uuid,uuid,uuid,date,date)','app.probation_access_member_change(uuid,uuid,uuid,date,date)',
   'app.probation_access_member_revoke(uuid,text)','app.probation_access_navigation()','app.probation_access_people(text)',
   'app.probation_access_role_retire(uuid,integer,text)','app.probation_access_role_save(uuid,text,text[],integer)','app.probation_access_rule_save(boolean,boolean,boolean,integer)',
   'app.probation_access_scope_check(uuid,uuid,date,date)','app.probation_access_view()','app.probation_assignment_facts(uuid,text[],uuid[])',
   'app.probation_automation_active_users(uuid,uuid[])','app.probation_automation_context(uuid)','app.probation_automation_notify(uuid,uuid,text,text,uuid[])',
   'app.probation_case_permitted(uuid,text)','app.probation_company_ancestors(uuid[])','app.probation_config_write_company(uuid,text,jsonb,boolean,integer)',
   'app.probation_decide_other(uuid,integer,text,integer,text)','app.probation_did_not_join(uuid)','app.probation_form_approver_label(text)',
   'app.probation_form_approver_role(text)','app.probation_form_freeze_approvers(uuid,jsonb)','app.probation_form_import(uuid,text,text,bytea,jsonb)',
   'app.probation_form_import_read(uuid)','app.probation_form_imports(uuid)','app.probation_form_routing_context(uuid)',
   'app.probation_general_delegate(uuid,uuid,text)','app.probation_holders_set(uuid[])','app.probation_intake_admin(uuid)',
   'app.probation_intake_admin_for(uuid,uuid,uuid)','app.probation_legacy_audience(uuid,uuid)','app.probation_letter_freeze_route(uuid,jsonb,jsonb)',
   'app.probation_letter_routed(jsonb)','app.probation_letter_routing_context(uuid)','app.probation_letter_routing_signatures_ok(jsonb)',
   'app.probation_letter_routing_valid(jsonb)','app.probation_letter_signers(uuid)','app.probation_max_extensions(jsonb)',
   'app.probation_outcome_automation(uuid)','app.probation_overdue_summary_cases(uuid,date)','app.probation_pending_signer_kinds(uuid)',
   'app.probation_permitted(text,uuid)','app.probation_permitted_companies(uuid,text[])','app.probation_permitted_scope(text,uuid[])',
   'app.probation_posting_approved()','app.probation_postings_admin(uuid[])','app.probation_record_low_result_action(uuid,text)',
   'app.probation_record_override(uuid)','app.probation_record_posting_effect(uuid,uuid,uuid,jsonb,jsonb)','app.probation_reshape_company_in_use(uuid)','app.probation_routed_holders(uuid[])',
   'app.probation_routing_dimension(jsonb,text[])','app.probation_routing_weight(jsonb,integer)','app.probation_settings_materialize(uuid[])',
   'app.probation_settings_scope_admin()',
   'app.probation_settings_scope_check(text,jsonb)','app.probation_settings_scope_refresh(uuid)','app.probation_settings_scope_retire(uuid,integer,text)',
   'app.probation_settings_scope_save(uuid,text,text,uuid[],jsonb,boolean,integer,text)','app.probation_shared_workflow_triggers()','app.probation_source_from_start(jsonb,uuid)',
   'app.probation_superior_rule()','app.probation_task_list(text,integer)','app.probation_tracker_cases()',
   'app.probation_tracker_page(uuid[])','app.probation_v9_group_member(text,uuid)','app.probation_validate_form_route(jsonb,integer)',
   'app.probation_visible_among(uuid[])','app.probation_visible_case_ids()','app.probation_workflow_move(jsonb,text)',
   'app.probation_workflow_moves()',
   'app.recruitment_admin_contacts(uuid)',
   'app.recruitment_agency_check(uuid,uuid,text,text,text,text,uuid,boolean)',
   'app.recruitment_agency_clearing(uuid)',
   'app.recruitment_agency_matches(uuid,uuid,text,text,text,text,uuid)',
   'app.recruitment_agency_portal_anonymous()',
   'app.recruitment_agency_portal_check_code(text,text,text,text,text)',
   'app.recruitment_agency_portal_consultants(uuid,uuid,text)',
   'app.recruitment_agency_portal_email_context(text)',
   'app.recruitment_agency_portal_issue_code(text,text,text,text)',
   'app.recruitment_agency_portal_open(uuid,uuid)',
   'app.recruitment_agency_portal_prune(uuid,uuid)',
   'app.recruitment_agency_portal_session_at(text,text)',
   'app.recruitment_agency_portal_sign_out(text)',
   'app.recruitment_agency_portal_site(text)',
   'app.recruitment_agency_portal_status(text,text)',
   'app.recruitment_agency_portal_submit(text,text,text,uuid,uuid,text,text,text,text,text,text,bytea,boolean)',
   'app.recruitment_agency_portal_view(text,text)',
   'app.recruitment_agency_submission_check(uuid,uuid,text,text,text,text)',
   'app.recruitment_agency_submission_link()',
   'app.recruitment_application_agency(uuid)',
   'app.recruitment_application_applied_now()',
   'app.recruitment_application_needs_review(uuid)',
   'app.recruitment_application_referral(uuid)',
   'app.recruitment_background_check_cancel_reason_settled()',
   'app.recruitment_background_check_candidate_open(uuid,uuid)',
   'app.recruitment_background_check_has_detail()',
   'app.recruitment_background_check_stage_ok(uuid)',
   'app.recruitment_block_candidate(uuid,text)',
   'app.recruitment_blocked_identity_match(text,text,text,text,text,text,text,text)',
   'app.recruitment_blocked_lock_key(uuid,uuid)',
   'app.recruitment_blocked_mark(uuid,uuid,uuid,uuid,uuid,uuid,uuid)',
   'app.recruitment_blocked_match(uuid,uuid,uuid,boolean)',
   'app.recruitment_blocked_match_application()',
   'app.recruitment_blocked_matching(uuid,uuid)',
   'app.recruitment_candidate_duplicate_count(uuid,text,text,text,text,uuid)',
   'app.recruitment_candidate_duplicate_flags(uuid,jsonb)',
   'app.recruitment_candidate_email_claim(integer)',
   'app.recruitment_candidate_email_finish(uuid,uuid,text,text)',
   'app.recruitment_candidate_email_hour_count(uuid)',
   'app.recruitment_candidate_email_hour_count_owner(uuid,uuid)',
   'app.recruitment_candidate_email_linkish(text)',
   'app.recruitment_candidate_email_placeholders_ok(text,text)',
   'app.recruitment_candidate_email_purge(integer)',
   'app.recruitment_candidate_email_sender(text,text)',
   'app.recruitment_candidate_email_start(uuid,uuid,text)',
   'app.recruitment_candidate_email_target(uuid,uuid)',
   'app.recruitment_candidate_email_worker_ok()',
   'app.recruitment_candidate_lock_key(uuid,uuid)',
   'app.recruitment_careers_apply(text,text,uuid,text,text,text,text,text,integer,boolean,text,text,bytea)',
   'app.recruitment_careers_check_code(text,uuid,text,text,text,text)',
   'app.recruitment_careers_client_limited(text)',
   'app.recruitment_careers_email_context(text,uuid)',
   'app.recruitment_careers_email_digest(text)',
   'app.recruitment_careers_issue_code(text,uuid,text,text,text)',
   'app.recruitment_careers_job(text,uuid)',
   'app.recruitment_careers_open(uuid,uuid)',
   'app.recruitment_careers_page(text,text,text,text,integer)',
   'app.recruitment_careers_prune()',
   'app.recruitment_careers_published(uuid,uuid)',
   'app.recruitment_careers_queue_receipt(text,uuid,text,text,text)',
   'app.recruitment_careers_site_at(text)',
   'app.recruitment_careers_submit(text,uuid,text,text,text,text,text,integer,boolean,text,text,bytea)',
   'app.recruitment_careers_verification_required(uuid,uuid)',
   'app.recruitment_check_candidate_email_queue()',
   'app.recruitment_clear_agency_submission(uuid)',
   'app.recruitment_clear_to_assign()',
   'app.recruitment_contract_usable(uuid)',
   'app.recruitment_current_person()',
   'app.recruitment_delete_company_setup(uuid)',
   'app.recruitment_destroy_candidate(uuid)',
   'app.recruitment_destroying(uuid)',
   'app.recruitment_destroying_application(uuid)',
   'app.recruitment_destroying_in(uuid)',
   'app.recruitment_email_context_open(text,uuid)',
   'app.recruitment_enabled_for(uuid)',
   'app.recruitment_export_columns_valid(text[])',
   'app.recruitment_guard_agency_detail()',
   'app.recruitment_guard_agency_fee()',
   'app.recruitment_guard_agency_portal_submission()',
   'app.recruitment_guard_agency_setup()',
   'app.recruitment_guard_agency_submission()',
   'app.recruitment_guard_application()',
   'app.recruitment_guard_application_event()',
   'app.recruitment_guard_archive_reason()',
   'app.recruitment_guard_background_check()',
   'app.recruitment_guard_background_check_detail()',
   'app.recruitment_guard_background_check_file()',
   'app.recruitment_guard_background_check_type()',
   'app.recruitment_guard_background_check_type_link()',
   'app.recruitment_guard_blocked()',
   'app.recruitment_guard_candidate()',
   'app.recruitment_guard_candidate_child()',
   'app.recruitment_guard_candidate_email()',
   'app.recruitment_guard_candidate_email_setting()',
   'app.recruitment_guard_candidate_email_template()',
   'app.recruitment_guard_candidate_import()',
   'app.recruitment_guard_careers_application()',
   'app.recruitment_guard_careers_author()',
   'app.recruitment_guard_careers_notice()',
   'app.recruitment_guard_careers_site()',
   'app.recruitment_guard_custom_field()',
   'app.recruitment_guard_custom_field_option()',
   'app.recruitment_guard_custom_value()',
   'app.recruitment_guard_evaluation_form()',
   'app.recruitment_guard_export_template()',
   'app.recruitment_guard_hire_handoff()',
   'app.recruitment_guard_identity()',
   'app.recruitment_guard_interview()',
   'app.recruitment_guard_interview_place()',
   'app.recruitment_guard_interview_question_link()',
   'app.recruitment_guard_interview_setup()',
   'app.recruitment_guard_interviewer()',
   'app.recruitment_guard_interviewer_group_member()',
   'app.recruitment_guard_job()',
   'app.recruitment_guard_job_agency_contract()',
   'app.recruitment_guard_job_careers_page()',
   'app.recruitment_guard_job_referral_portal()',
   'app.recruitment_guard_job_referral_reward()',
   'app.recruitment_guard_job_template()',
   'app.recruitment_guard_offer()',
   'app.recruitment_guard_offer_approval()',
   'app.recruitment_guard_offer_field()',
   'app.recruitment_guard_offer_value()',
   'app.recruitment_guard_position_template()',
   'app.recruitment_guard_position_template_value()',
   'app.recruitment_guard_preview_quota()',
   'app.recruitment_guard_referral()',
   'app.recruitment_guard_referral_reward()',
   'app.recruitment_guard_repeat_application()',
   'app.recruitment_guard_requisition()',
   'app.recruitment_guard_requisition_approval()',
   'app.recruitment_guard_review_mark()',
   'app.recruitment_guard_scorecard()',
   'app.recruitment_guard_screening_answer()',
   'app.recruitment_guard_screening_request()',
   'app.recruitment_guard_stage()',
   'app.recruitment_guard_stage_waiting_rule()',
   'app.recruitment_guard_tag()',
   'app.recruitment_guard_talent_pool()',
   'app.recruitment_guard_talent_pool_member()',
   'app.recruitment_guard_talent_pool_share()',
   'app.recruitment_guard_task_read_marker()',
   'app.recruitment_guard_to_assign()',
   'app.recruitment_has_job_role(uuid,text[])',
   'app.recruitment_interview_period(timestamp with time zone,integer)',
   'app.recruitment_interviews_application(uuid)',
   'app.recruitment_job_hiring_managers(uuid)',
   'app.recruitment_my_referral_rewards()',
   'app.recruitment_my_referrals()',
   'app.recruitment_norm_email(text)',
   'app.recruitment_norm_id(text)',
   'app.recruitment_norm_mobile(text)',
   'app.recruitment_norm_name(text)',
   'app.recruitment_offer_candidate_reply(uuid)',
   'app.recruitment_offer_value_visible(uuid,uuid,uuid,uuid)',
   'app.recruitment_operates_candidate(uuid,uuid)',
   'app.recruitment_operates_in_company(uuid)',
   'app.recruitment_people_labels(uuid)',
   'app.recruitment_reads_candidate(uuid)',
   'app.recruitment_referral_eligible()',
   'app.recruitment_referral_freeze_reward()',
   'app.recruitment_referral_open(uuid)',
   'app.recruitment_referral_portal(uuid)',
   'app.recruitment_referral_portal_rewards(uuid)',
   'app.recruitment_referrer_companies()',
   'app.recruitment_resolve_review_mark(uuid,text,text)',
   'app.recruitment_response_answer(text,text,text)',
   'app.recruitment_response_link_issue(text,uuid,text)',
   'app.recruitment_response_link_matches(text,uuid,uuid)',
   'app.recruitment_response_state(app.recruitment_response_link)',
   'app.recruitment_response_url_digest(text)',
   'app.recruitment_response_view(text)',
   'app.recruitment_reviews_candidate(uuid,uuid)',
   'app.recruitment_reward_employment_active(uuid)',
   'app.recruitment_reward_facts(uuid)',
   'app.recruitment_reward_payroll_queue(uuid)',
   'app.recruitment_scorecards_private(uuid)',
   'app.recruitment_screening_answered()',
   'app.recruitment_screening_close_for_application()',
   'app.recruitment_screening_close_for_reviewer()',
   'app.recruitment_settle_candidate_import(uuid)',
   'app.recruitment_submit_referral(uuid,text,text,text,text,boolean,text,text,bytea)',
   'app.recruitment_survey_answer(text,jsonb,text)',
   'app.recruitment_survey_issue(uuid,uuid,text)',
   'app.recruitment_survey_live(text)',
   'app.recruitment_survey_prune()',
   'app.recruitment_survey_view(text)',
   'app.recruitment_talent_pool_sharing_follows()',
   'app.recruitment_team_in_company(uuid)',
   'app.recruitment_unblock_candidate(uuid,text)',
   'app.recruitment_user_administers(uuid,uuid)',
   'app.recruitment_user_in_company(uuid,uuid)',
   'app.recruitment_user_labels(uuid)',
   'app.recruitment_withdraw_interview_emails()',
   'app.register_import_release(uuid,boolean)','app.reward_access_observation_due(uuid)',
   'app.reward_access_self_change_guard()','app.reward_actor_holds_role(text)','app.reward_actor_page_level(text)',
   'app.reward_config_apply_confirmed_pat(uuid,uuid)','app.reward_config_architecture_for_source(uuid,uuid,uuid,date)','app.reward_config_change_recipients(uuid)',
   'app.reward_config_change_record(text,text,uuid,text,uuid[],text,text,boolean,integer,jsonb,uuid,uuid[],text)','app.reward_config_change_visible(text,uuid[])','app.reward_config_companies(integer)',
   'app.reward_config_company_eligible(uuid,integer)','app.reward_config_company_structure(uuid,date)','app.reward_config_create_planned_unit(uuid,uuid,uuid)',
   'app.reward_config_creating()','app.reward_config_editor(uuid)','app.reward_config_editor_anywhere()',
   'app.reward_config_grade_choices()','app.reward_config_identity_guard()','app.reward_config_library_capture_revision()',
   'app.reward_config_library_input_guard()','app.reward_config_library_locked(uuid)','app.reward_config_library_used_by(uuid)',
   'app.reward_config_library_viewer()','app.reward_config_page_allowed(uuid,text,text)','app.reward_config_pat_affected_units(uuid,integer)',
   'app.reward_config_pat_confirm_apply()','app.reward_config_pat_history(uuid,integer)','app.reward_config_pat_input_guard()',
   'app.reward_config_planned_policy_snapshot(jsonb,jsonb,jsonb,jsonb)','app.reward_config_policy_source(uuid)','app.reward_config_reprice_draft_pat(uuid,uuid)',
   'app.reward_config_snapshot_pay_change_kind(uuid)','app.reward_config_source_org_tags(uuid,date)','app.reward_config_uploaded_binding()',
   'app.reward_config_uploaded_binding_check(text,text,jsonb,jsonb)','app.reward_config_viewer(uuid)','app.reward_level_rank(text)',
   'app.reward_limit_controls_access()','app.reward_limit_pin_on_submit(uuid,uuid)','app.reward_limit_reapply(uuid[],uuid,text)',
   'app.reward_limit_version_guard()','app.reward_offcycle_balances(uuid)','app.reward_offcycle_company_funding(uuid,boolean)',
   'app.reward_offcycle_cycle_readiness(uuid)','app.reward_offcycle_limit_pin(uuid,uuid)','app.reward_offcycle_limit_version(uuid)',
   'app.reward_offcycle_year_save(uuid,integer,date,date)','app.reward_preparation_notices_v2()','app.reward_role_default_level(text,text)',
   'app.reward_role_level(text,text)','app.reward_role_level_options(text,text)','app.reward_role_permission_immediate()',
   'app.reward_role_permission_level_shape()','app.reward_role_permission_locked(text,text)','app.reward_role_permission_reader()',
   'app.reward_role_permission_request_shape()','app.reward_role_permission_seat()','app.reward_setup_page_allowed(uuid,text,text)',
   'app.reward_unit_level(uuid,text)','app.reward_unit_limit_version(uuid)','app.sweep_swing_thresholds(uuid[])',
   'app.system_label_import_conflicts(uuid)','app.system_label_import_discard_batch(uuid,uuid,uuid,uuid,integer)','app.system_label_import_release_attempt(uuid,uuid)',
  ];
  // Movement5773–5779: exact new function inventory, with no PUBLIC execute and one private implementation.
  addedFunctions.push('app.access_movement_delete_employment(uuid)','app.cost_allocations_after_hire_company_correction(uuid,uuid,text)','app.employment_payment_method_on(uuid,date)','app.preserve_movement_payroll(uuid)','app.preserve_payroll_metadata(uuid,boolean)','app.workforce_payroll_inputs_changed(uuid,date,date,text)','app.workforce_payroll_inputs_changed_windows(uuid,jsonb,text)');
  //6100–6102 and6600–6642: independently reviewed signatures and exact application EXECUTE decisions.
  const approvedFunctions:{fn:string;app:boolean;acl?:string}[]=[
   //6686/87: native private source/custody; only scoped completion and explicit Personnel review are public.
   {fn:'app.probation_letter_completion_actor()',app:false},
   {fn:'app.probation_letter_completion_lock_person(uuid)',app:false},
   {fn:'app.probation_letter_completion_source_unchecked(uuid,uuid,uuid,uuid)',app:false},
   {fn:'app.probation_letter_completion_source(uuid)',app:false},
   {fn:'app.probation_letter_completion_document(uuid)',app:false},
   {fn:'app.probation_native_personnel_keys()',app:false},
   {fn:'app.probation_letter_completion_requested(jsonb)',app:false},
   {fn:'app.probation_letter_completion_identity(uuid)',app:false},
   {fn:'app.probation_letter_completion_receipt(uuid,jsonb,jsonb,integer,text)',app:false},
   {fn:'app.probation_letter_completion_guard()',app:false},
   {fn:'app.probation_letter_completion_initialize(uuid)',app:false},
   {fn:'app.probation_letter_completion_hr(uuid)',app:false},
   {fn:'app.probation_letter_completion_own(uuid)',app:false},
   {fn:'app.probation_letter_completion_reconcile(jsonb,jsonb,jsonb,text,boolean)',app:false},
   {fn:'app.probation_letter_completion_sync(uuid,text)',app:false},
   {fn:'app.probation_letter_completion_assert(uuid,boolean,boolean)',app:false},
   {fn:'app.probation_letter_protected_keys_before_completion_6686()',app:false},
   {fn:'app.probation_content_before_completion_6686(uuid)',app:false},
   {fn:'app.probation_part_access_before_completion_6686(uuid,text)',app:false},
   {fn:'app.probation_definition_save_before_completion_6686(uuid,text,text,jsonb,boolean,integer)',app:false},
   {fn:'app.probation_letter_preview_before_completion_6686(uuid,uuid,jsonb,integer)',app:false},
   {fn:'app.probation_signing_action_before_completion_6687(uuid,jsonb)',app:false},
   {fn:'app.probation_release_signed_letter_before_completion_6687(uuid,uuid,integer,text)',app:false},
   {fn:'app.probation_letter_tasks_before_completion_6687(uuid)',app:false},
   {fn:'app.probation_letter_completion_read(uuid,uuid)',app:true},
   {fn:'app.probation_letter_completion_update(uuid,uuid,integer,jsonb,text,text,jsonb,jsonb)',app:true},
   {fn:'app.probation_letter_personnel_review_claim(uuid,uuid,integer,jsonb,text)',app:true},
   {fn:'app.probation_letter_personnel_review_finish(uuid,uuid,integer,jsonb)',app:true},
   //6690–6699: independent source admission; bridge grantees also proved BEFORE6695 by the owner rehearsal.
   {fn:"app.payroll_history_maintenance_revision_bind()",app:false},
   {fn:"app.payroll_history_maintenance_code_owner(text)",app:false},
   {fn:"app.payroll_history_maintenance_new_destination(text)",app:false},
   {fn:"app.payroll_history_maintenance_item_proven(uuid,uuid,jsonb)",app:false},
   {fn:"app.payroll_history_maintenance_state_matches(jsonb,jsonb)",app:false},
   {fn:"app.payroll_history_maintenance_legacy_proven(uuid,uuid,jsonb,uuid,uuid)",app:false},
   {fn:"app.payroll_history_maintenance_state_bind()",app:false},
   {fn:"app.payroll_history_native_module()",app:true},
   {fn:"app.payroll_history_native_permission(uuid,text)",app:true},
   {fn:"app.payroll_history_native_values(payslip)",app:false},
   {fn:"app.payroll_history_native_source_hash(payslip,payroll_batch,text)",app:false},
   {fn:"app.payroll_history_native_id(uuid,uuid,text)",app:false},
   {fn:"app.payroll_history_native_sources(uuid[])",app:true},
   {fn:"app.payroll_history_native_proof(app.payroll_history_native_capture)",app:false},
   {fn:"app.payroll_history_native_snapshot_bound(payroll_history_import_snapshot)",app:false},
   {fn:"app.payroll_history_native_revision_bound(payroll_history_import_revision)",app:false},
   {fn:"app.payroll_history_native_revision_guard()",app:false},
   {fn:"app.payroll_history_capture_native(uuid,uuid,jsonb,text,text)",app:true},
   {fn:"app.payroll_history_finalize_native(uuid)",app:true},
   {fn:"app.payroll_history_native_replaced(uuid)",app:false},
   {fn:"app.payroll_history_native_baseline(uuid)",app:true},
   {fn:"app.payroll_history_native_artifact_allowed(uuid,uuid,uuid)",app:true},
   {fn:"app.payroll_history_native_write_allowed(uuid,uuid,uuid)",app:true},
   {fn:"app.payroll_history_native_batch_override(uuid)",app:true},
   {fn:"app.payroll_history_native_affected(jsonb)",app:true},
   {fn:"app.payroll_history_native_capture_immutable()",app:false},
   {fn:"app.payroll_history_stage_authorized(uuid)",app:true},
   {fn:"app.payroll_history_stage_join(uuid)",app:true},
   {fn:"app.payroll_history_stage_step(uuid,integer)",app:true},
   {fn:"app.payroll_history_stage_payload(uuid)",app:false},
   {fn:"app.payroll_history_stage_mutation()",app:false},
   {fn:"app.payroll_history_reviewed_job_admission()",app:false},
   {fn:"app.payroll_history_legacy_revert_step_bind()",app:false},
   {fn:"app.payroll_history_native_tax_predecessors(uuid[])",app:true},
   {fn:"app.payroll_history_maintenance_permissions(uuid[])",app:false},
   {fn:"app.payroll_history_maintenance_permission(uuid,text)",app:true},
   {fn:"app.payroll_history_maintenance_page(uuid,text,text,integer,integer,boolean,uuid)",app:true},
   {fn:"app.payroll_history_maintenance_audit(uuid,integer)",app:true},
   {fn:"app.payroll_history_maintenance_segment(jsonb,uuid,text)",app:false},
   {fn:"app.payroll_history_maintenance_identity_page(uuid[],uuid[],text[],text[],integer,integer)",app:false},
   {fn:"app.payroll_history_maintenance_subjects(uuid[],text[],text[],integer,integer)",app:true},
   {fn:"app.payroll_history_maintenance_identity(uuid[],integer,integer)",app:true},
   //6700: frozen505597 kernel-only retained insert plus private deferred custody.
   {fn:'app.payroll_history_maintenance_payslip(uuid,text,uuid,uuid)',app:true},
   {fn:'app.payroll_history_retained_insert_custody()',app:false},
   //6701: metadata-only complete physical membership witness, frozen5e92882d.
   {fn:'app.payroll_history_native_anomaly_complete(uuid,uuid[])',app:true},
   //6680–85/88–89: reviewed source design; private custody and bounded explicit HR recovery.
   {fn:'app.personnel_completion_phone_valid(text)',app:true},
   {fn:'app.personnel_completion_group(text)',app:true},
   {fn:'app.personnel_completion_owner(jsonb,jsonb)',app:true},
   {fn:'app.personnel_completion_locked(jsonb)',app:true},
   {fn:'app.personnel_completion_official(jsonb,jsonb)',app:true},
   {fn:'app.personnel_completion_fingerprint(jsonb,text)',app:true},
   {fn:'app.personnel_completion_custody(jsonb,jsonb,uuid,integer)',app:true},
   {fn:'app.personnel_completion_scalar(jsonb,text)',app:true},
   {fn:'app.personnel_completion_render_values(jsonb)',app:true},
   {fn:'app.personnel_completion_document_projection(jsonb)',app:true},
   {fn:'app.personnel_completion_preparation_projection(jsonb)',app:true},
   {fn:'app.v9_personnel_completion_read(uuid,text)',app:true},
   {fn:'app.v9_personnel_completion_update(uuid,integer,text,jsonb,text,jsonb)',app:true},
   {fn:'app.personnel_completion_assert_current(jsonb,uuid,boolean)',app:false},
   {fn:'app.v9_personnel_completion_guard()',app:false},
   {fn:'app.v9_personnel_completion_sources(uuid)',app:false},
   {fn:'app.lc_v9_work_before_personnel_completion_6684(uuid)',app:false},
   {fn:'app.onboarding_v9_work_before_personnel_completion_6684()',app:false},
   {fn:'app.personnel_completion_recovery_hash(jsonb)',app:false},
   {fn:'app.personnel_completion_recovery_context(uuid,text)',app:false},
   {fn:'app.personnel_completion_recovery_result(text,jsonb,text,jsonb,text,jsonb)',app:false},
   {fn:'app.personnel_completion_recovery_due(text,integer,boolean)',app:false},
   {fn:'app.personnel_completion_recovery_candidates(uuid,text,integer)',app:true},
   {fn:'app.personnel_completion_recovery_review(jsonb)',app:true},
   {fn:'app.personnel_completion_recovery_adopt(jsonb)',app:true},
   {fn:'app.personnel_completion_preview_retained(uuid)',app:true},
   {fn:'app.reward_review_plan_population(integer,date)',app:true},
   {fn:'app.reward_review_plan_rows(integer)',app:true},
   {fn:'app.reward_review_plan_grid(integer,jsonb,integer)',app:true},
   {fn:'app.reward_review_plan_writing()',app:true},
   {fn:'app.reward_review_plan_save(integer,jsonb,jsonb,jsonb,boolean,text)',app:true},
   {fn:'app.reward_review_plan_links()',app:true},
   {fn:'app.reward_review_plan_metadata(integer)',app:true},
   {fn:'app.reward_review_plan_selected(integer,jsonb)',app:true},
   {fn:'app.reward_review_plan_consume_rebind(uuid,integer)',app:true},
   {fn:'app.reward_review_plan_rebind(integer,jsonb,text)',app:true},
   {fn:'app.reward_review_plan_previous_choices(integer)',app:true},
   {fn:'app.reward_review_plan_target_available()',app:false},
   {fn:'app.reward_review_plan_company_enqueue()',app:false},
   {fn:'app.reward_review_plan_company_tick()',app:false},
   {fn:'app.reward_review_plan_company_recipients(uuid)',app:true},
   {fn:'app.reward_review_plan_activate(integer,uuid)',app:true},
   {fn:'app.reward_review_plan_company_rows(integer,date,boolean)',app:true},
   {fn:'app.reward_review_plan_legacy_suggestion_data(integer,date)',app:true},
   {fn:'app.reward_review_plan_track_legacy_setup()',app:false},
   {fn:'app.reward_review_plan_track_legacy_participation()',app:false},
   {fn:'app.reward_review_plan_rebind_recipients(uuid)',app:true},
   {fn:'app.reward_plan_company_in_use(uuid)',app:true},
   {fn:'app.reward_history_company_in_use(uuid)',app:true},
   {fn:'app.reward_history_upload_authorized(uuid)',app:true},
   {fn:'app.reward_history_upload_subject(uuid,uuid)',app:true},
   {fn:'app.reward_history_upload_context(uuid,text[])',app:true},
   {fn:'app.reward_history_shape()',app:false},
   {fn:'app.reward_history_write_guard()',app:false},
   {fn:'app.reward_record_person_history(uuid,jsonb)',app:true},
   {fn:'app.reward_person_history(uuid,uuid)',app:true},
   {fn:'app.reward_history_recorded_entries(uuid)',app:true},
   {fn:'app.reward_history_audit_value(text,jsonb)',app:false},
   {fn:'app.reward_review_activity_changes(uuid[],uuid,uuid)',app:true},
   {fn:'app.lifecycle_recipient_case_allowed(uuid,boolean)',app:false},
   {fn:'app.lifecycle_recipient_accounts(uuid,text,uuid[],text)',app:true},
   //6600: two trigger writers, the population seam and worker tick stay private; only the scoped view is callable.
   {fn:'app.probation_queue_personnel_reconciliation()',app:false},
   {fn:'app.probation_queue_setup_reconciliation()',app:false},
   {fn:'app.probation_reconciliation_population(uuid,uuid)',app:false},
   {fn:'app.probation_reconciliation_schedule_tick()',app:false},
   {fn:'app.probation_reconciliation_view(uuid,integer,integer)',app:true},
   //6610–6613: canonical rich email wrapper, immutable assets, released PDFs and scoped case files.
   {fn:'app.automation_email_asset_integrity()',app:false},
   {fn:'app.automation_rich_email_template_save(uuid,text,text,boolean,text,text,jsonb,boolean,integer,text,jsonb)',app:true},
   {fn:'app.automation_rich_email_queue(text,uuid,text,uuid[],uuid[],text,text,uuid,jsonb)',app:true},
   {fn:'app.probation_rich_email_definitions(uuid)',app:true},
   {fn:'app.probation_automation_email_assets(uuid,uuid,text)',app:true},
   {fn:'app.automation_email_template_protocol_guard()',app:false},
   {fn:'app.automation_email_target_before_probation_rich(uuid,uuid,text)',app:false},
   {fn:'app.probation_email_materialization(uuid,uuid,text)',app:true},
   {fn:'app.automation_email_start_before_probation_rich(uuid,uuid,text,jsonb)',app:false},
   {fn:'app.probation_email_document_refs(uuid,text[])',app:true},
   {fn:'app.automation_email_document_files(uuid,uuid,text)',app:true},
   {fn:'app.probation_email_outcome_document(uuid,uuid,uuid)',app:true},
   {fn:'app.probation_email_case_files_admin(uuid)',app:true},
   {fn:'app.probation_email_case_file_write(uuid,uuid,uuid,integer,text,text,bytea)',app:true},
   {fn:'app.probation_email_case_file_refs(uuid,uuid)',app:true},
   {fn:'app.probation_email_file_choices(uuid)',app:true},
   {fn:'app.automation_email_case_files(uuid,uuid,text)',app:true},
   {fn:'app.probation_email_hold_context(uuid,uuid,uuid,jsonb)',app:true},
   {fn:'app.probation_email_hold_recheck()',app:false},
   {fn:'app.probation_email_file_budget(uuid,uuid[],uuid[])',app:true},
   //6620–6626: existing signing kernels retain ACLs; renamed implementations stay private.
   {fn:'app.v9_document_shared_routing_row(jsonb,jsonb)',app:false},
   {fn:'app.v9_offboarding_document_routings(uuid,integer,text[])',app:true},
   {fn:'app.probation_native_document_routing_references(uuid)',app:true},
   {fn:'app.probation_letter_native_routing_context(uuid)',app:true},
   {fn:'app.probation_native_assignment_facts(uuid,text[],uuid[])',app:true},
   {fn:'app.probation_definition_save_before_unified_letters_6622(uuid,text,text,jsonb,boolean,integer)',app:false},
   {fn:'app.probation_letter_edit_content(uuid,integer,jsonb,jsonb,text)',app:true},
   {fn:'app.probation_signing_action_before_letter_fields_6624(uuid,jsonb)',app:false},
   {fn:'app.probation_letter_template_score_legacy_6625(uuid,uuid)',app:false},
   {fn:'app.probation_letter_template_choices_before_6625(uuid)',app:false},
   {fn:'app.probation_letter_template_delete(uuid,text,integer,text)',app:true},
   //6656–6659: participants receive bounded saved-document projections; source/apply internals are private.
   {fn:'app.v9_signing_current_actor()',app:true},
   {fn:'app.v9_document_content_hash(jsonb)',app:true},
   {fn:'app.v9_document_personnel_reference(jsonb)',app:true},
   {fn:'app.v9_document_route_complete(jsonb)',app:true},
   {fn:'app.v9_document_route_signatures(jsonb)',app:true},
   {fn:'app.v9_document_route_participant(jsonb)',app:true},
   {fn:'app.v9_document_route_content_visible(jsonb)',app:true},
   {fn:'app.v9_document_route_sources(uuid)',app:false},
   //4c2900948: the canonical source is private; the scoped HR display wrapper checks the exact case authority.
   {fn:'app.v9_document_personnel_source_unchecked(uuid)',app:false},
   {fn:'app.v9_document_personnel_values(uuid)',app:true},
   {fn:'app.v9_document_signing_work(text,integer,integer)',app:true},
   {fn:'app.v9_document_native_rules_match(jsonb,jsonb)',app:true},
   {fn:'app.v9_document_route_validate_append(jsonb,jsonb,jsonb)',app:true},
   {fn:'app.v9_document_route_guard()',app:false},
   {fn:'app.v9_document_route_apply(uuid,integer,text,jsonb,text)',app:false},
   {fn:'app.v9_document_route_read(uuid,text)',app:true},
   {fn:'app.v9_document_route_act(uuid,integer,text,jsonb)',app:true},
   {fn:'app.v9_document_route_edit(uuid,integer,text,jsonb,jsonb)',app:true},
   {fn:'app.v9_document_route_hr_complete(jsonb)',app:true},
   //6660/61: fail-loud compatible reader and original-employer SELECT-only subject scope.
   {fn:'app.payroll_import_tax_reader_compatible(uuid,uuid,jsonb)',app:true},
   {fn:'app.payroll_tax_import_source_revision(uuid)',app:true},
   {fn:'app.payroll_tax_basis_subject_page(uuid[],integer,integer)',app:true},
   {fn:'app.payroll_tax_basis_original_employer_read(uuid)',app:true},
   //6670–6672: bounded RVK projections and guarded item exception; history hook is private.
   {fn:'app.offboarding_items_resolved(jsonb)',app:true},
   {fn:'app.offboarding_requisition_history()',app:false},
   {fn:'app.offboarding_requisition(uuid)',app:true},
   {fn:'app.offboarding_requisition_not_returned(uuid,integer,text,text)',app:true},
   {fn:'app.offboarding_requisitions(uuid,text,integer,integer)',app:true},
   //6630/6631: employee-owned metadata/open commands;6640/6642: current manager and scoped recovery metadata.
   {fn:'app.lifecycle_task_document(jsonb,text)',app:true},
   {fn:'app.lifecycle_task_documents(uuid[],integer,integer,uuid)',app:true},
   {fn:'app.lifecycle_open_own_document(uuid,text,integer)',app:true},
   {fn:'app.lifecycle_task_card_documents(uuid[],jsonb)',app:true},
   {fn:'app.lifecycle_personnel_manager(uuid)',app:true},
   {fn:'app.lifecycle_manager_recovery_page(text,integer)',app:true},
   {fn:'app.payroll_tax_basis_worker_managed(uuid)',app:true},
   //7140 (0ec0ee00): step-scoped import binding locks and the bounded Individual import revert request.
   {fn:'app.payroll_txn_import_lock_step_bindings(uuid,integer[])',app:true},
   {fn:'app.payroll_individual_import_request_revert(uuid,jsonb)',app:true},
   {fn:'app.payroll_transaction_export_read(uuid,integer)',app:true},
   {fn:'app.payroll_transaction_export_store(uuid,integer,bytea)',app:true},
   {fn:'app.payroll_tax_basis_source_digest(uuid,integer)',app:true},
   // 7210 (ADR 0181 Phase 2 pilot): owner-only maintenance, verify and mode functions; only the once-per-statement read is granted.
   {fn:'app.access_company_closure_compute(uuid)',app:false},
   {fn:'app.access_effective_company_capability_changed()',app:false},
   {fn:'app.access_effective_company_company_changed()',app:false},
   {fn:'app.access_effective_company_configuration_changed()',app:false},
   {fn:'app.access_effective_company_compute(uuid,uuid[])',app:false},
   {fn:'app.access_effective_company_publication_changed()',app:false},
   {fn:'app.access_effective_company_refresh(uuid,uuid[])',app:false},
   {fn:'app.access_effective_company_retrust(uuid)',app:false},
   {fn:'app.access_effective_company_role_changed()',app:false},
   {fn:'app.access_effective_company_stored(text)',app:false},
   {fn:'app.access_effective_company_tenant_rows_changed()',app:false},
   {fn:'app.access_effective_company_unusable()',app:false},
   {fn:'app.access_effective_company_user_rows_changed()',app:false},
   {fn:'app.access_effective_company_verify(uuid)',app:false},
   {fn:'app.access_precompute_set_mode(text)',app:false},
   {fn:'app.access_workforce_companies(text)',app:true},
   // 7240 (ADR 0181 employment visibility): owner-only compute, maintenance, verify and mode functions; the four readers are granted.
   {fn:'app.access_department_closure_compute(uuid)',app:false},
   {fn:'app.access_department_closure_refresh(uuid)',app:false},
   {fn:'app.access_employment_closure_signature(uuid)',app:false},
   {fn:'app.access_employment_line_window(uuid,date)',app:false},
   {fn:'app.access_reach_compute(uuid,date,uuid[],uuid[],uuid[])',app:false},
   {fn:'app.access_visible_employment_closure_changed()',app:false},
   {fn:'app.access_visible_employment_department_changed()',app:false},
   {fn:'app.access_visible_employment_employment_changed()',app:false},
   {fn:'app.access_visible_employment_ids()',app:true},
   {fn:'app.access_visible_employment_legacy()',app:false},
   {fn:'app.access_visible_employment_line_changed()',app:false},
   {fn:'app.access_visible_employment_refresh(uuid,uuid[],boolean,date)',app:false},
   {fn:'app.access_visible_employment_retrust(uuid)',app:false},
   {fn:'app.access_visible_employment_set_mode(text)',app:false},
   {fn:'app.access_visible_employment_stored()',app:false},
   {fn:'app.access_visible_employment_unusable()',app:false},
   {fn:'app.access_visible_employment_verify(uuid)',app:false},
   // person_rls applies to every role: also every role holding a privilege on person (7240's per-policy grant).
   {fn:'app.access_visible_person_ids()',app:true,acl:'{OWNER=X/OWNER,ai_hr_reward_setup_reader=X/OWNER,ai_hr_app=X/OWNER}'},
   // person_rls applies to every role: also every role holding a privilege on person (7240's per-policy grant).
   {fn:'app.employment_partner_companies()',app:true,acl:'{OWNER=X/OWNER,ai_hr_reward_setup_reader=X/OWNER,ai_hr_app=X/OWNER}'},
   {fn:'app.employment_read_companies()',app:true},
   // 7260 (ADR 0181 Phase 3): the caller's own tenant's access version, for the cached viewer menu profile.
   {fn:'app.viewer_access_version()',app:true},
   // 7280 (ADR 0181 step (d)): the delegated-decision set the five leave read policies ask once per statement.
   {fn:'app.delegated_decision_employment_ids()',app:true},
   // 7280: the non-inlinable membership check those policies apply to that set (keeps the predecessor's row estimate).
   {fn:'app.delegated_decision_includes(uuid,uuid[])',app:true},
   // 7290 (ADR 0181 Phase 4): Approval History keyset page and capped count; the event filter stays owner-only.
   {fn:'app.approval_history_events(timestamp with time zone,timestamp with time zone,text[],text,uuid,uuid,boolean,integer)',app:false},
   {fn:'app.approval_history_page(timestamp with time zone,timestamp with time zone,text[],text,uuid,uuid,boolean,integer)',app:true},
   {fn:'app.approval_history_count_capped(timestamp with time zone,timestamp with time zone,text[],text,uuid,integer)',app:true},
   // 7300 (ADR 0181 write side): the Pay Item stale-run marker's itemised slips, containment before authority.
   {fn:'app.pay_component_itemised_payslips(uuid[],jsonb)',app:true},
   // 7310 (ADR 0181 write side): the reprocess tax review's import revisions, asked only for imported payslips.
   {fn:'app.payroll_tax_import_source_revisions(uuid[])',app:true},
   // 7320 (ADR 0181 Phase 4): the trigram-indexed employee search candidates (ids only, visible set only).
   {fn:'app.employment_search_candidates(text,uuid[],boolean)',app:true},
   // 7330 (ADR 0181 live work queues, Q1): the renamed legacy body, the restated body, the mode setter and the every-user
   // comparison are owner only; the dispatcher keeps the original name and its application grant.
   {fn:'app.offboarding_posting_queue_access_legacy()',app:false},
   {fn:'app.offboarding_posting_queue_access_v2()',app:false},
   {fn:'app.queue_read_compare(text,uuid)',app:false},
   {fn:'app.queue_read_set_mode(text,text)',app:false},
   // 7340: the Contract navigation's renamed legacy body, its restated body and the once-per-statement automation arm.
   {fn:'app.contract_shared_navigation_access_legacy()',app:false},
   {fn:'app.contract_shared_navigation_access_v2()',app:false},
   {fn:'app.contract_staff_automation_v2()',app:false},
   // 7360 (ADR 0182 Phase 1): the Audit Trail company scope's once-per-statement read helpers.
   {fn:'app.admin_company_ids()',app:true},
   {fn:'app.audit_admin_aggregates()',app:true},
   // 7460 (ADR 0181 payroll read addendum, P1): the step check and P1's two guard arms are evaluated by row security as
   // the application role; the composer, the policy check, the mode setter and the every-user comparison are owner only.
   {fn:'app.payroll_read_access_on(text)',app:true,acl:'{OWNER=X/OWNER,ai_hr_app=X/OWNER,ai_hr_reward_setup_reader=X/OWNER}'},
   {fn:'app.payroll_tax_basis_reader_arm(uuid,uuid,boolean)',app:true},
   {fn:'app.payroll_import_tax_reader_arm(uuid,uuid,jsonb,boolean)',app:true},
   {fn:'app.payroll_read_access_forced(text)',app:false},
   {fn:'app.payroll_read_access_policy_text(text,text,jsonb)',app:false},
   {fn:'app.payroll_read_access_installed_as(text,text,text)',app:false},
   {fn:'app.payroll_read_access_set_mode(text,text)',app:false},
   {fn:'app.payroll_read_access_compare(text,uuid)',app:false},
   {fn:'app.payroll_read_access_retrust(text,uuid)',app:false},
   // 7470 (payroll read P2): the per-statement administration maps and their arms are evaluated by row security; the claim check is owner only.
   {fn:'app.payroll_admin_claimed()',app:false},
   {fn:'app.payroll_admin_company_set()',app:true},
   {fn:'app.payroll_admin_employment_set()',app:true},
   {fn:'app.payroll_original_employer_set()',app:true},
   {fn:'app.payroll_admin_company_arm(uuid,jsonb)',app:true},
   {fn:'app.payroll_admin_employment_arm(uuid,jsonb)',app:true},
   {fn:'app.payroll_original_employer_arm(uuid,jsonb)',app:true},
   // 8210 (board 6c833a14): the payroll administrator's companies, asked once per statement by payroll_exclusion's row security.
   {fn:'app.payroll_admin_company_ids()',app:true},
   // 7480 (payroll read P3): the own-payslip person reader and arm are evaluated by row security.
   {fn:'app.payroll_self_person_ids()',app:true},
   {fn:'app.payroll_self_person_arm(uuid,uuid[])',app:true},
   // 7490 (payroll read P4): the stored barrier's touched-set reader and arm are evaluated by row security; recompute, maintenance, verify and rebuild are owner only.
   {fn:'app.payroll_history_store_state()',app:true},
   {fn:'app.payroll_history_effective_arm(uuid,jsonb)',app:true},
   {fn:'app.payroll_history_ineffective_compute(uuid,uuid[])',app:false},
   {fn:'app.payroll_history_ineffective_record_payslips(uuid,uuid[])',app:false},
   {fn:'app.payroll_history_ineffective_batch_payslips(uuid,uuid[])',app:false},
   {fn:'app.payroll_history_ineffective_refresh(uuid,uuid[])',app:false},
   {fn:'app.payroll_history_ineffective_note(text)',app:false},
   {fn:'app.payroll_history_ineffective_commit()',app:false},
   {fn:'app.payroll_history_ineffective_payslip_inserted()',app:false},
   {fn:'app.payroll_history_ineffective_payslip_moved()',app:false},
   {fn:'app.payroll_history_ineffective_batch_moved()',app:false},
   {fn:'app.payroll_history_ineffective_history_changed()',app:false},
   {fn:'app.payroll_history_ineffective_verify(uuid)',app:false},
   {fn:'app.payroll_history_ineffective_rebuild(uuid)',app:false},
   // 10400: a full revert returns the employee to their AIHR run. The planner asks which run; the rule and its trigger are owner only.
   {fn:'app.payroll_history_native_return_run(uuid,uuid)',app:false},
   {fn:'app.payroll_history_native_return_record()',app:false},
   {fn:'app.payroll_history_native_returns(uuid[])',app:true},
   // 7500 (payroll read F): the summary state and served check are evaluated through the security-invoker effective-run view; projection, maintenance, verify and the view swap are owner only.
   {fn:'app.payroll_batch_summary_state()',app:true},
   {fn:'app.payroll_batch_summary_served(uuid,jsonb)',app:true},
   {fn:'app.payroll_batch_summary_bump(uuid[])',app:false},
   {fn:'app.payroll_batch_summary_employment_moved()',app:false},
   {fn:'app.payroll_batch_summary_compute(uuid)',app:false},
   {fn:'app.payroll_batch_summary_project(uuid)',app:false},
   {fn:'app.payroll_batch_summary_verify(uuid)',app:false},
   {fn:'app.payroll_read_access_view_installed_as(text,text)',app:false},
   {fn:'app.payroll_read_access_swap_views(text,text,text)',app:false},
   // 7550 (board 4ce2c481): the totals-only group tax opening, executed by the application's payroll calculation.
   {fn:'app.payroll_group_tax_opening(uuid,text,uuid[])',app:true},
   // 7570 (board 5084d02e): the Form TP3 Import Log read, bounded by app.is_admin_for over each job's companies.
   {fn:'app.tp3_import_log(uuid[],uuid,timestamp with time zone,uuid,integer)',app:true},
   // 7600 (board 0735d1b7): login merge facts and their record/undo writers; each checks app.is_group_admin() in the tenant.
   {fn:'app.login_merge_record(uuid,uuid,text,text,timestamp with time zone,jsonb,text)',app:true},
   {fn:'app.login_merge_undo_record(uuid,text)',app:true},
   {fn:'app.login_merge_active()',app:true},
   {fn:'app.login_merge_facts(uuid)',app:true},
   // 7620 (board 4197534a): the planned-Eligibility reference trigger function; triggers need no EXECUTE grant.
   {fn:'app.check_overtime_planned_eligibility()',app:false},
   // 7630 (board 343ae9cf): Cycle readiness. The authority predicate, the one-statement page read, tick/untick, Open the cycle and the
   // release gate; each definer checks the tenant and whole-group Group Rewards configuration (the gate reads only its own cycle).
   {fn:'app.reward_cycle_readiness_allowed()',app:true},
   {fn:'app.reward_cycle_readiness(uuid,date)',app:true},
   {fn:'app.reward_cycle_readiness_sign(uuid,text,boolean)',app:true},
   {fn:'app.reward_cycle_open(uuid,text[],text)',app:true},
   {fn:'app.reward_cycle_release_admitted(uuid)',app:true},
   // 7700 (board 15c75a96): External login edit/delete definers, each checking the tenant and group administration (the
   // two id readers: any tenant administrator); the rank and held-email helpers are private.
   {fn:'app.external_login_rank(uuid)',app:false},
   {fn:'app.external_login_admit(uuid,text,text)',app:true},
   {fn:'app.released_login_person_ids()',app:true},
   {fn:'app.login_email_held(text,uuid)',app:false},
   {fn:'app.external_login_contact_email(uuid,text)',app:true},
   {fn:'app.external_login_change_details(uuid,text,text,text)',app:true},
   {fn:'app.external_login_delete(uuid,text,text)',app:true},
   {fn:'app.internal_auth_forget(uuid)',app:true},
   {fn:'app.deleted_login_ids()',app:true},
   {fn:'app.login_deletion_fact(uuid)',app:true},
   // 7710 (board 9f987772): the creation lease readers, Group Rewards reachability and the completion's OneHR copy are
   // called only by owner definers; the application calls the creation authority, the completion and the creator view.
   {fn:'app.reward_config_creation_company()',app:false},
   {fn:'app.reward_config_creation_group()',app:false},
   {fn:'app.reward_config_created_unit(uuid)',app:false},
   {fn:'app.reward_config_group_rewards_reachable()',app:false},
   {fn:'app.reward_config_onehr_source(uuid,uuid,integer)',app:false},
   {fn:'app.reward_config_review_creation_allowed(uuid)',app:true},
   {fn:'app.reward_config_created_unit_source(uuid)',app:true},
   {fn:'app.reward_config_created_unit_complete(uuid,jsonb,jsonb,text,jsonb,bigint,bigint)',app:true},
   {fn:'app.reward_config_creator_unit_ids()',app:true},
   {fn:'app.reward_config_creator_setup_rows()',app:true},
   // 7750 (Release B fix B): P3's own-payslip set reader and arm are evaluated by row security as the caller.
   {fn:'app.payroll_self_employment_ids()',app:true},
   {fn:'app.payroll_self_employment_arm(uuid,uuid[])',app:true},
   // 7760 (Release B fix C): the employment_rls administration maps and arm, evaluated by the application role.
   // 7910 also grants the maps and the switch reader to every role person_rls applies to (person's readers).
   {fn:'app.employment_admin_maps(boolean)',app:true,acl:'{OWNER=X/OWNER,ai_hr_app=X/OWNER,ai_hr_reward_setup_reader=X/OWNER}'},
   {fn:'app.employment_admin_arm(uuid,jsonb)',app:true},
   // 7910 (Release B fix D): the person_rls administration arm, evaluated under every role that reads person.
   {fn:'app.person_admin_arm(uuid,jsonb)',app:true,acl:'{OWNER=X/OWNER,ai_hr_app=X/OWNER,ai_hr_reward_setup_reader=X/OWNER}'},
   {fn:'app.person_admin_estimate(uuid,integer)',app:true,acl:'{OWNER=X/OWNER,ai_hr_app=X/OWNER,ai_hr_reward_setup_reader=X/OWNER}'},
   // 7765 (production 1 Dec 2026): the scoped immutability trigger of the two correction tables (no EXECUTE needed) and the
   // reset definer that archives and removes one processed run's corrections inside its reset.
   {fn:'app.payroll_tax_basis_immutable()',app:false},
   {fn:'app.payroll_reset_remove_tax_corrections(uuid)',app:true},
   // 7775 (owner 1 Dec 2026): the removal definer, the per-employee sibling of the 7765 reset definer.
   {fn:'app.payroll_removal_remove_tax_corrections(uuid,uuid[])',app:true},
   // 7770 (board 02b53b36): the inlined display-day helper, called only inside the owner's Personnel readers.
   {fn:'app.personnel_display_day(date,date,date)',app:false},
   // 7900 (board 179689a3): First-time login definers; each re-proves the tenant and group administration, or (sign-in)
   // the exact bound identity; the invitation helper needs the raw token.
   {fn:'app.first_login_role_admitted(text,text,uuid)',app:true},
   {fn:'app.manual_identity_await_first_login(uuid)',app:true},
   {fn:'app.first_login_password_admit(uuid,text,text,boolean)',app:true},
   {fn:'app.manual_identity_first_login_complete(text,text)',app:true},
   {fn:'app.identity_invitation_replaceable_subject(text,text)',app:true},
   // 7950 (6cf6ad1c / efe64e48): the CTRO override writer, the People, successor and Activity readers and the append-only trigger.
   {fn:'app.reward_decision_override_append_only()',app:false},
   {fn:'app.reward_override_record(uuid,uuid,jsonb)',app:true},
   {fn:'app.reward_team_people(uuid)',app:true},
   {fn:'app.reward_successor_candidates(uuid,uuid,text,uuid,integer)',app:true},
   {fn:'app.reward_activity_page(text,uuid,uuid,text,text,date,date,timestamp with time zone,uuid,integer)',app:true},
   // 7960 (ae15b9d4 + 08405a0f): Organisation & route and Eligibility & dates reads and saves; two internal helpers have no grant.
   {fn:'app.reward_cycle_setting_valid(jsonb)',app:false},
   {fn:'app.reward_org_view_allowed()',app:true},
   {fn:'app.reward_org_edit_allowed()',app:true},
   {fn:'app.reward_org_readiness_facts(uuid,date)',app:false},
   {fn:'app.reward_org_route(uuid,date)',app:true},
   {fn:'app.reward_org_employee_search(text,date)',app:true},
   {fn:'app.reward_org_seat_set(uuid,text,uuid,uuid,date)',app:true},
   {fn:'app.reward_cycle_setting_save(uuid,integer,jsonb,date)',app:true},
   {fn:'app.reward_route_company_due_save(uuid,uuid,integer,jsonb)',app:true},
   // 7970 (boards e19d105a / 112d05a0 / 5cbc73b6): the Data check, its certification, the release gate and the Matrices owner. Each
   // application definer checks the tenant and its own authority; the two internal helpers have no application grant.
   {fn:'app.reward_data_issues(uuid[])',app:false},
   {fn:'app.reward_data_digest(uuid)',app:false},
   {fn:'app.reward_data_check(uuid,uuid,uuid,text,text,integer,integer)',app:true},
   {fn:'app.reward_data_certification_state(uuid)',app:true},
   {fn:'app.reward_data_certify(uuid,text)',app:true},
   {fn:'app.reward_data_certification_clear(uuid)',app:true},
   {fn:'app.reward_unit_data_blockers(uuid)',app:true},
   {fn:'app.reward_matrices(integer)',app:true},
   {fn:'app.reward_matrix_save(integer,text,text,uuid,jsonb,text,text)',app:true},
   // 7980 (ce856fee + efe64e48): the Exemptions owner's page read, its save, the review calculation read and the Rules read.
   {fn:'app.reward_budget_exemption_page(uuid)',app:true},
   {fn:'app.reward_save_budget_exemption(uuid,uuid,boolean,text,integer)',app:true},
   {fn:'app.reward_unit_budget_exemption(uuid)',app:true},
   {fn:'app.reward_rules_page(uuid)',app:true},
   // 7990 (board 606b13aa): the one-mid-year-set insert trigger function (no EXECUTE grant) and the remove-from-set definer.
   {fn:'app.reward_midyear_set_single()',app:false},
   {fn:'app.reward_midyear_remove_entry(uuid,uuid)',app:true},
   // 8010 (3d3b46d4 + 7662ab33): Cycle readiness › Companies. The Companies read and Open to Company CEO check the tenant and
   // the Rewards configuration authority per company; the failing-check helper, the per-company owner and the cycle gate are internal.
   {fn:'app.reward_company_failing_checks(boolean,boolean,boolean,boolean,boolean,boolean,text[],boolean,integer)',app:false},
   {fn:'app.reward_cycle_company_facts(uuid,date,uuid[],boolean)',app:false},
   {fn:'app.reward_cycle_opening_admitted(uuid)',app:false},
   {fn:'app.reward_cycle_companies(uuid,date)',app:true},
   {fn:'app.reward_company_opening_company_in_use(uuid)',app:true},
   {fn:'app.reward_companies_open(uuid,uuid[],text,date)',app:true},
   // 8040 (ADR 0181 Audit Trail filter reads): the dispatchers, both readers, the anchor set and the mode are read by the
   // application role; the policy digest, the pins and the every-user comparison are owner only.
   {fn:'app.audit_filter_policy_digest()',app:false},
   {fn:'app.audit_filter_pins_hold()',app:false},
   {fn:'app.audit_filter_anchor_set()',app:true},
   {fn:'app.audit_filter_types_legacy()',app:true},
   {fn:'app.audit_filter_actors_legacy(text[],boolean)',app:true},
   {fn:'app.audit_filter_types_anchored()',app:true},
   {fn:'app.audit_filter_actors_anchored(text[],boolean)',app:true},
   {fn:'app.audit_filter_mode()',app:true},
   {fn:'app.audit_filter_types()',app:true},
   {fn:'app.audit_filter_actors(text[],boolean)',app:true},
   {fn:'app.audit_filter_compare(uuid)',app:false},
   {fn:'app.audit_filter_retrust(uuid)',app:false},
   // 8050 (approved Rewards items, shared base): the full set-up rights predicate, executable by every role so row
   // security predicates may call it; it answers only about the current principal.
   {fn:'app.reward_full_config_admin()',app:true,acl:'{OWNER=X/OWNER,=X/OWNER}'},
   // 8070 (44c00a5d): the full rights rows list (every role), the page-grant writer check (application) and the
   // whole-group last-holder trigger function (owner only).
   {fn:'app.reward_full_config_rows()',app:true,acl:'{OWNER=X/OWNER,=X/OWNER}'},
   {fn:'app.reward_page_grant_writer(uuid)',app:true},
   {fn:'app.reward_full_config_last_holder_guard()',app:false},
   // 8080 (44c00a5d): set-up item removal. The owner-read marker, the facts reader and the binding trigger are owner only;
   // remove, restore, the removed lists, usage, review delete and the delegate helpers are the application's.
   {fn:'app.reward_config_item_owner_reading()',app:false},
   {fn:'app.reward_config_item_facts(text,uuid)',app:false},
   {fn:'app.reward_config_item_remove(text,uuid,text)',app:true},
   {fn:'app.reward_config_item_restore(text,uuid,text)',app:true},
   {fn:'app.reward_config_removed_ids(text)',app:true},
   {fn:'app.reward_config_removed_items(text)',app:true},
   {fn:'app.reward_config_item_usage(text,uuid)',app:true},
   {fn:'app.reward_config_item_binding_guard()',app:false},
   {fn:'app.reward_full_config_unit_delete(uuid,integer,text)',app:true},
   {fn:'app.reward_full_config_delegate_unit()',app:true},
   {fn:'app.reward_full_config_delegate_begin(uuid,text)',app:true},
   {fn:'app.reward_full_config_record_pat_basis(uuid,text,bigint,bigint)',app:true},
   // 8090 (5785648f): the whole-group holders read for the people who administer Rewards access.
   {fn:'app.reward_access_group_holders()',app:true},
   // 8100 (b47378d2): the projection guard and trigger, the projection and its confidentiality refresh and the leaver
   // sweep are owner only; the scope-grant authority, save and the Users read are the application's.
   {fn:'app.reward_member_source_guard()',app:false},
   {fn:'app.reward_access_projection_confidentiality(uuid)',app:false},
   {fn:'app.reward_access_project(uuid,uuid,uuid[])',app:false},
   {fn:'app.reward_unit_access_projection()',app:false},
   {fn:'app.reward_scope_grant_allowed(uuid,boolean,uuid[])',app:true},
   {fn:'app.reward_scope_grant_save(uuid,integer,uuid,uuid,text,uuid,boolean,uuid[],uuid[],date,date,text,text)',app:true},
   {fn:'app.reward_access_scope_rows(uuid)',app:true},
   {fn:'app.reward_access_leaver_sweep(integer)',app:false},
   // 8110 (b47378d2): the backfill plan and apply are owner only (run by scripts/rewards-access-backfill.ts); the
   // conflicts read is the application's.
   {fn:'app.reward_access_backfill_plan(uuid)',app:false},
   {fn:'app.reward_access_backfill(uuid,uuid,boolean)',app:false},
   {fn:'app.reward_access_backfill_conflicts(uuid)',app:true},
   // 8120 (df0567ea): the one whole-group grant writer, the old set-up retire and the form's people are the application's;
   // the nightly lapse of stale access requests is owner only (scripts/review-sweep.ts).
   {fn:'app.reward_group_grant_save(uuid,text,boolean,integer,date,date,text,uuid)',app:true},
   {fn:'app.reward_setup_grant_retire(uuid,integer,text)',app:true},
   {fn:'app.reward_group_grant_people()',app:true},
   {fn:'app.reward_access_lapse_sweep(integer)',app:false},
   // 8140 (c0085e6b): off-cycle configuration authority, enforced rules, the section read and the notice recipients.
   {fn:'app.reward_offcycle_config_allowed()',app:true},
   {fn:'app.reward_offcycle_rules(uuid,date)',app:true},
   {fn:'app.reward_offcycle_section(uuid)',app:true},
   {fn:'app.reward_offcycle_opened_recipients(uuid)',app:true},
   // 8130 (e87723c4): the merit matrix owner. The manage check, the save and the review's merit facts are application
   // definers that check the tenant and their own authority; the shape check and both reward_unit trigger functions
   // have no grant.
   {fn:'app.reward_merit_matrix_manage()',app:true},
   {fn:'app.reward_merit_matrix_valid(jsonb)',app:false},
   {fn:'app.reward_merit_matrix_save(integer,jsonb,text,uuid,integer,text,text)',app:true},
   {fn:'app.reward_unit_merit(uuid)',app:true},
   {fn:'app.reward_unit_merit_bind()',app:false},
   {fn:'app.reward_unit_merit_guard()',app:false},
   // 8060 (347ff415): the Review Plans day (application) and the internal membership reader (no grant).
   {fn:'app.reward_review_plan_day(integer,date)',app:true},
   {fn:'app.reward_review_plan_members(integer,date)',app:false},
   // 8170 (3ce28eef): the organisation-domain company → Business Unit reader, the year cycle, the year list, the
   // organisation sync and the cycle merge are owner only; the year cycle id (Review Plans job) and the two Group Rewards
   // commands are the application's.
   {fn:'app.company_business_unit_facts(date)',app:false},
   {fn:'app.reward_year_cycle_of(integer)',app:false},
   {fn:'app.reward_year_cycle_id(integer)',app:true},
   {fn:'app.reward_year_cycle_ensure(integer,uuid,text)',app:false},
   {fn:'app.reward_year_companies(integer,date)',app:false},
   {fn:'app.reward_org_seen_seed(integer)',app:false},
   {fn:'app.reward_plan_year_started()',app:false},
   {fn:'app.reward_org_move_units(jsonb)',app:false},
   {fn:'app.reward_org_sync(uuid,uuid,integer)',app:false},
   {fn:'app.reward_org_changes_reviewed(integer,uuid[])',app:true},
   {fn:'app.reward_org_change_decide(uuid,text,text)',app:true},
   {fn:'app.reward_year_cycle_merge(integer,boolean)',app:false},
   {fn:'app.reward_org_delete_company(uuid)',app:true},
   // 8190 (c0d8f827): Cycle readiness's year picker (over 8170's app.reward_year_cycle_of) is internal (no grant).
   {fn:'app.reward_readiness_cycles(uuid)',app:false},
   // 8230 (bdaae643): the Business Unit change commands and reads, and the re-tag admission/plan/start, were the
   // application's until 8450 (bdaae643 revision 2) retired them; the company_bu_* helpers and the owner-only
   // close-open-runs data step never had a grant. After the whole tail none of them is the application's.
   {fn:'app.company_bu_at(uuid,date)',app:false},
   {fn:'app.company_bu_doer_authorised(uuid,uuid[])',app:false},
   {fn:'app.company_bu_independent(uuid,uuid)',app:false},
   {fn:'app.company_bu_group_rewards()',app:false},
   {fn:'app.company_bu_may_check(uuid,uuid)',app:false},
   {fn:'app.company_bu_user_name(uuid)',app:false},
   {fn:'app.company_bu_footprint()',app:false},
   {fn:'app.company_bu_population(uuid,date)',app:false},
   {fn:'app.company_bu_checker_recipients(uuid,uuid[])',app:false},
   {fn:'app.company_bu_notice_valid(notification)',app:false},
   {fn:'app.company_business_unit_preview(jsonb)',app:false},
   {fn:'app.request_company_business_unit(jsonb)',app:false},
   {fn:'app.decide_company_business_unit(uuid,boolean,text)',app:false},
   {fn:'app.withdraw_company_business_unit(uuid,uuid)',app:false},
   {fn:'app.company_business_unit_retag_plan(uuid)',app:false},
   {fn:'app.company_business_unit_retag_started(uuid,uuid)',app:false},
   {fn:'app.company_business_unit_retag_admit(uuid)',app:false},
   {fn:'app.company_business_unit_retag_authorised(uuid,uuid)',app:false},
   {fn:'app.company_business_unit_list(uuid[])',app:false},
   {fn:'app.company_business_unit_choices(uuid[])',app:false},
   {fn:'app.company_business_unit_waiting_for_me()',app:false},
   {fn:'app.company_business_unit_batch(uuid)',app:false},
   {fn:'app.company_business_unit_history(uuid)',app:false},
   {fn:'app.company_organisation_close_open_runs(uuid,boolean)',app:false},
   // 8270 (182c7136 + 88e26a6f): the nightly sync's admission, held proofs, runner and writer checks, run steps and the
   // legacy-year rule are owner only (the worker's fixed system kind); the roster (authorize-first: Group Rewards for
   // the review, the held sync or the person's own correction), the recorder and finish (runner or correction held), the
   // Data Centre readers, the update flag / view / accept, the late correction's opening and the notice audience are
   // the application's.
   {fn:'app.reward_year_data_legacy_before(timestamp with time zone)',app:false},
   {fn:'app.reward_data_sync_job_held(uuid)',app:false},
   {fn:'app.reward_data_sync_runner()',app:false},
   {fn:'app.reward_data_correction_held()',app:false},
   {fn:'app.reward_data_sync_writer()',app:false},
   {fn:'app.reward_source_roster_allowed(uuid)',app:false},
   {fn:'app.reward_source_roster_reading()',app:false},
   {fn:'app.reward_data_sync_admit(timestamp with time zone)',app:false},
   {fn:'app.reward_data_sync_begin(uuid)',app:false},
   {fn:'app.reward_data_sync_org_tags(uuid,date)',app:false},
   {fn:'app.reward_source_roster(uuid,date)',app:true},
   {fn:'app.reward_data_sync_architecture(uuid,uuid,date)',app:false},
   {fn:'app.reward_data_sync_record(uuid,uuid,integer,text,text,jsonb,jsonb,jsonb)',app:true},
   {fn:'app.reward_data_sync_finish(uuid,integer)',app:true},
   {fn:'app.reward_data_sync_status(uuid)',app:true},
   {fn:'app.reward_year_data_states()',app:true},
   {fn:'app.reward_data_update_flags(uuid[])',app:true},
   {fn:'app.reward_data_update_pending(uuid)',app:true},
   {fn:'app.reward_data_update_view(uuid)',app:true},
   {fn:'app.reward_data_update_accept(uuid)',app:true},
   {fn:'app.reward_data_changes(uuid,text,text,uuid,text,integer)',app:true},
   {fn:'app.reward_data_correction_begin(uuid,text)',app:true},
   {fn:'app.reward_data_sync_recipients(uuid,boolean)',app:true},
   // 8270 (182c7136): the fixed 31 December snapshot date of a cycle's settings, a trigger function, owner only.
   {fn:'app.reward_cycle_setting_year_fixed()',app:false},
   // 8290 (36a2e10b + a40dcebd): the rating table and YER Branch reads and saves, the recalculation mark and the company
   // remover check are the application's; the viewer predicate, the reach, the row readers, the population and the
   // calculation's branch facts are internal (no grant).
   {fn:'app.reward_branch_rating_viewer()',app:false},
   {fn:'app.reward_branch_reach(integer,uuid[])',app:false},
   {fn:'app.reward_branch_ratings(integer)',app:true},
   {fn:'app.reward_branch_rows(jsonb)',app:false},
   {fn:'app.reward_yer_rows(jsonb)',app:false},
   {fn:'app.reward_branch_rating_save(integer,jsonb,text,text)',app:true},
   {fn:'app.reward_branch_rating_copy(integer)',app:true},
   {fn:'app.reward_yer_population(integer)',app:false},
   {fn:'app.reward_yer_branches(integer,uuid,uuid,text,boolean,text,text[],integer)',app:true},
   {fn:'app.reward_yer_upload_facts(integer,text[])',app:true},
   {fn:'app.reward_yer_branch_save(integer,jsonb,text,text)',app:true},
   {fn:'app.reward_yer_copy(integer,text)',app:true},
   {fn:'app.reward_unit_branch_facts(uuid)',app:false},
   {fn:'app.reward_branch_recalc_mark(uuid,integer)',app:true},
   {fn:'app.reward_branch_rating_company_in_use(uuid)',app:true},
   // 8300 (02e2e6f6, owner approval 5 December 2026): the legacy proof over every import one reviewed removal reverts,
   // beside 6690's single-import form (unchanged); private to the state binding, no application grant.
   {fn:'app.payroll_history_maintenance_legacy_proven(uuid,uuid,jsonb,uuid,uuid[])',app:false},
   // 8410 (5932fc04 + 8144aa3b; first reserved as 8310): the case-list authority, the Group ER contact check, the list, the employee picker and
   // the four commands are the application's; the projection, its insert stamp, the effects, the change-log writer,
   // the effect text and the one-off backfill are owner only.
   {fn:'app.reward_er_contact_current()',app:true},
   {fn:'app.reward_er_case_allowed()',app:true},
   // 8410 gate fix: the companies whose Rewards configuration the principal edits, asked once per statement by the
   // change-log read rule (the rule's role is the application's).
   {fn:'app.reward_config_editor_companies()',app:true},
   // 8410 gate fix: the library-viewer question of the same rule, so the rule never calls app.reward_config_library_viewer()
   // (an application call only, 5620).
   {fn:'app.reward_config_change_library_reader()',app:true},
   {fn:'app.reward_er_case_company_in_use(uuid)',app:true},
   {fn:'app.reward_er_case_effects(uuid,uuid,integer)',app:false},
   {fn:'app.reward_entry_case_effects_stamp()',app:false},
   {fn:'app.reward_er_case_project(uuid,uuid,uuid[],integer)',app:false},
   {fn:'app.reward_er_case_list(integer,text,uuid,uuid,text,integer,integer,date)',app:true},
   {fn:'app.reward_er_case_employees(text,date)',app:true},
   {fn:'app.reward_er_case_log(uuid,uuid,text,uuid,text,uuid[],text,jsonb,integer)',app:false},
   {fn:'app.reward_er_case_effect_text(boolean,boolean,boolean)',app:false},
   {fn:'app.reward_er_case_save(uuid,integer,uuid,integer,text,date,boolean,boolean,boolean,text,text,date)',app:true},
   {fn:'app.reward_er_case_close(uuid,integer,text)',app:true},
   {fn:'app.reward_er_case_upload_check(jsonb,date)',app:true},
   {fn:'app.reward_er_case_upload_apply(jsonb,text,date)',app:true},
   {fn:'app.reward_er_case_upload_logged(uuid,text,text,integer,integer,integer,uuid[])',app:true},
   {fn:'app.reward_er_case_backfill()',app:false},
   // 8430 (6ea6a6fc): Cancel review, Restore, the plan removal preview and command, Archived reviews and the
   // cancelled-review recipients are the application's; the set-based cancel itself is owner only.
   {fn:'app.reward_review_cancel_allowed(uuid)',app:true},
   {fn:'app.reward_review_cancel_rows(uuid[],text,text,text,boolean)',app:false},
   {fn:'app.reward_review_cancel_apply(uuid,integer,text)',app:true},
   {fn:'app.reward_review_restore_apply(uuid,integer,text)',app:true},
   {fn:'app.reward_config_item_reviews(text,uuid)',app:true},
   {fn:'app.reward_config_item_remove_reviews(text,uuid,text,boolean)',app:true},
   {fn:'app.reward_review_archive(uuid[])',app:true},
   {fn:'app.reward_review_cancel_recipients(uuid)',app:true},
   // 8470 (3a58ec92): payroll_cycle's read rule asks, once per statement, 8210's app.payroll_admin_company_ids() and the
   // cycles of the session's own payslips; the rule's role is the application's.
   {fn:'app.payroll_own_payslip_cycle_ids()',app:true},
   {fn:'app.reward_branch_people(integer,date)',app:false},
   {fn:'app.reward_branch_eligibility(integer,date)',app:false},
   {fn:'app.reward_branch_ratings(integer,date)',app:true},
   {fn:'app.reward_yer_scope(integer)',app:false},
   {fn:'app.reward_branch_headcount_people(integer,date,text,uuid,text[],integer)',app:true},
   {fn:'app.reward_branch_headcounts(integer)',app:false},
   {fn:'app.reward_branch_headcount_moves(integer,jsonb,jsonb)',app:false},
   // 8630 (87757bca): Publish, Retry, the job link, the job's plan / step / record / finish and the export rows are the
   // application's (each re-checks its actor and job); the job-run check is internal.
   {fn:'app.company_org_publication_job_run(uuid,uuid)',app:false},
   {fn:'app.company_organisation_publication_start(uuid)',app:true},
   {fn:'app.company_organisation_publication_retry(uuid)',app:true},
   {fn:'app.company_organisation_publication_job(uuid,uuid)',app:true},
   {fn:'app.company_organisation_publication_plan(uuid,uuid)',app:true},
   {fn:'app.company_organisation_publication_step(uuid,uuid,uuid)',app:true},
   {fn:'app.company_organisation_publication_record(uuid,uuid,uuid)',app:true},
   {fn:'app.company_organisation_publication_finish(uuid,uuid,jsonb)',app:true},
   {fn:'app.company_organisation_run_report_rows(uuid)',app:true},
   // 8860 (fc1ce5ce, renumbered from 8560): the correction authority, the Team Review sync state, the Refresh data request and the D01
   // headcount check are the application's; the last-check writer is owner only (the recorder calls it).
   {fn:'app.reward_data_correction_allowed(uuid)',app:true},
   {fn:'app.reward_unit_data_check_put(reward_data_sync_run,uuid,uuid,text,integer,integer)',app:false},
   {fn:'app.reward_unit_sync_state(uuid)',app:true},
   {fn:'app.reward_data_sync_request(uuid)',app:true},
   {fn:'app.reward_cycle_headcount_check(uuid)',app:true},
   // 8870 (27025296): the Companies grid save is the application's; the listed-company rule is a private helper.
   {fn:'app.reward_org_grid_save(uuid,jsonb,date)',app:true},
   {fn:'app.reward_org_listed(text)',app:false},
   // 8880 (0015f666): the timeline commands and reads are the application's; the item JSON and applies-to helpers are private.
   {fn:'app.reward_timeline_item_save(uuid,uuid,integer,jsonb)',app:true},
   {fn:'app.reward_timeline_item_delete(uuid,uuid,integer)',app:true},
   {fn:'app.reward_timeline_item_done(uuid,uuid,integer,boolean)',app:true},
   {fn:'app.reward_timeline_item_reorder(uuid,jsonb)',app:true},
   {fn:'app.reward_timeline_copy_previous_year(uuid)',app:true},
   {fn:'app.reward_timeline_items(uuid)',app:true},
   {fn:'app.reward_timeline_reminders(date)',app:true},
   {fn:'app.reward_timeline_item_json(reward_cycle_timeline_item)',app:false},
   {fn:'app.reward_timeline_applies(jsonb)',app:false},
   // 8920 (7595a9c5, renumbered from 8710): Employee Status's recorded confirmation date and the probation review module's own ladder; both
   // pure, and the application reads both (the status twin and the review intake count).
   {fn:'app.employment_status_confirmation_date(date,date)',app:true},
   {fn:'app.probation_review_status_on(timestamp with time zone,date,date,date,date,date,date,date,date)',app:true},
   // 8930 (5b6320fd, renumbered from 8730): the Personnel export's parts, stored by the finalizing job and read by its creator only.
   {fn:'app.personnel_details_export_read(uuid,integer)',app:true},
   {fn:'app.personnel_details_export_store(uuid,integer,bytea)',app:true},
   // 8940 (b390f05c, renumbered from 8750): the reason a login's account actions are unavailable; a read the account page and Users list make.
   {fn:'app.account_access_reasons(uuid[],text)',app:true},
   // 8950 (7595a9c5 cut-over): rule 5 of Employee Status alone, and the ladder with the Group Join Date; both pure and read by the application.
   {fn:'app.employment_status_probation_on(date,date,date,date,date,date)',app:true},
   {fn:'app.employment_status_on(timestamp with time zone,date,date,date,date,date,date,date,date,date)',app:true},
   // 8950: the narrow Personnel overview relation plus the Group Join Date its status column reads.
   {fn:'app.personnel_overview_filter_fields_hired(date,uuid[])',app:true},
   // 8970 (d2736b4c, renumbered from 8810): the CC queue trigger is internal; the claim and the embedded login relay's target / start /
   // finish wrappers are the application's (each re-checks its lease token and the recipient).
   {fn:'app.leave_approval_cc_enqueue()',app:false},
   {fn:'app.leave_approval_cc_claim(uuid,uuid[])',app:true},
   {fn:'app.internal_auth_leave_cc_target(uuid,uuid,text)',app:true},
   {fn:'app.internal_auth_start_leave_cc(uuid,uuid,text,jsonb)',app:true},
   {fn:'app.internal_auth_finish_leave_cc(uuid,uuid,text,text)',app:true},
   // 8990 (d2736b4c part 2): the company delete panel asks whether a current leave approval rule names the company; the
   // delete trigger is internal.
   {fn:'app.leave_approval_rule_company_in_use(uuid)',app:true},
   {fn:'app.leave_approval_rule_company_delete_guard()',app:false},
   // 9010 (6b85f06a): Rewards access has one owner. The principal check, the company HR Admin (Rewards) companies, the
   // first set-up check, the company HR Admin (Rewards) writer, the carry-over decision, the list review and the owner
   // state read are the application's.
   {fn:'app.reward_grant_principal_current()',app:true},
   {fn:'app.reward_hr_admin_company_ids()',app:true},
   {fn:'app.reward_access_bootstrap_allowed()',app:true},
   {fn:'app.reward_hr_admin_grant_save(uuid,integer,uuid,uuid[],date,date,text,text)',app:true},
   {fn:'app.reward_access_carryover_decide(uuid,integer,boolean,boolean,uuid[],date,date,text)',app:true},
   {fn:'app.reward_access_review_mark(text)',app:true},
   {fn:'app.reward_access_owner_state()',app:true},
   // The one-time carry-over (run once by the migration, re-runnable, lists nobody twice) is owner only.
   {fn:'app.reward_access_carryover_populate()',app:false},
   // 9170 (access-primitive sweep Part 1.1): app.access_workforce_company's previous body and fast branch (the two sides
   // its body is assembled from), and the step's own comparison, are owner only.
   {fn:'app.access_workforce_company_legacy(uuid,text)',app:false},
   {fn:'app.access_workforce_company_fast(uuid,text)',app:false},
   {fn:'app.workforce_company_access_compare(uuid)',app:false},
   // 9470: the 7150 Contract list body, kept owner-only for rollback when the list's body is replaced.
   {fn:'app.contract_shared_page_7150(text,integer,integer)',app:false},
   // 9070 (5932fc04 rev 2): the Data Centre's year-scoped Data sets read, asked in the page's one statement.
   {fn:'app.reward_data_sets(integer)',app:true},
   // 9150 (a8305c22, renumbered from 9090): error records; the request's own transaction captures, the person reads back their own page error's
   // ID, and group administrators search and review. The trigger guard and the reader check are private.
   {fn:'app.error_record_capture(text,text,text,text,text,text,text,text,text,text,text,text[],integer)',app:true},
   {fn:'app.error_record_own_id(text)',app:true},
   {fn:'app.error_record_reader_assert()',app:false},
   {fn:'app.error_record_page(text,timestamp with time zone,timestamp with time zone,text,text,text,text,uuid,text,text,uuid,boolean,integer)',app:true},
   {fn:'app.error_record_count(text,timestamp with time zone,timestamp with time zone,text,text,text,text,uuid,text,text,integer)',app:true},
   {fn:'app.error_record_modules()',app:true},
   {fn:'app.error_record_detail(uuid,text)',app:true},
   {fn:'app.error_record_notes(uuid)',app:true},
   {fn:'app.error_record_review(uuid,text,text,text)',app:true},
   {fn:'app.error_record_company_in_use(uuid)',app:true},
   {fn:'app.error_record_guard()',app:false},
   // 10130 (board 773bab8f) Support Tickets: the ticket guard and the two file/reply triggers are private; the company delete
   // panel asks whether a company has a ticket.
   {fn:'app.support_ticket_guard()',app:false},
   {fn:'app.support_ticket_message_touch()',app:false},
   {fn:'app.support_ticket_attachment_limit()',app:false},
   {fn:'app.support_ticket_company_in_use(uuid)',app:true},
   // 10150 (board 132ddc4b): the desk's companies and the Assign to list / desk notice recipients are the application's;
   // the per-company answerer list they share is owner-only.
   {fn:'app.support_desk_company_ids()',app:true},
   {fn:'app.support_ticket_answerers(uuid,uuid)',app:false},
   {fn:'app.support_ticket_answerer_ids(uuid)',app:true},
   {fn:'app.support_ticket_desk_recipients(uuid)',app:true},
   // 10280 (AI-native P1-7): the team efficiency counts, for a Workforce insights holder.
   {fn:'app.ai_team_efficiency(text,timestamp with time zone,timestamp with time zone)',app:true},
   // 10420 (named leave approvers outside the reporting line): the application reads what waits for the caller and opens and
   // closes one decision window; who the caller is to a step, the two target lists and the window's own read stay owner only.
   {fn:'app.leave_turn_caller()',app:false},
   {fn:'app.leave_step_waits_for(text,uuid,jsonb,uuid[],jsonb[],text[])',app:false},
   {fn:'app.leave_request_outside_targets(uuid)',app:false},
   {fn:'app.leave_cancellation_outside_targets(uuid)',app:false},
   {fn:'app.leave_waiting_outside(text)',app:true},
   {fn:'app.leave_requests_waiting_outside(uuid,integer)',app:true},
   {fn:'app.leave_cancellations_waiting_outside(uuid,integer)',app:true},
   {fn:'app.leave_decision_window_employment()',app:false},
   {fn:'app.open_leave_decision(text,uuid)',app:true},
   {fn:'app.close_leave_decision()',app:true},
   // 10430 (a stand-in's final leave decision): the application opens a stand-in's window; the rule, what waits for a
   // stand-in and the two cancellation readers' shared source stay owner only.
   {fn:'app.leave_stand_in_targets(text,uuid)',app:false},
   {fn:'app.leave_request_turn_targets(uuid)',app:false},
   {fn:'app.leave_cancellation_turn_targets(uuid)',app:false},
   {fn:'app.open_leave_stand_in_decision(text,uuid)',app:true},
   // 10830 (board bf9cab9e): the walk up the reporting line is asked by the application; its list of kinds and the same
   // question from the superior's end stay owner only.
   {fn:'app.leave_superior_kinds()',app:false},
   {fn:'app.leave_superiors(uuid[])',app:true},
   {fn:'app.leave_superior_reach(uuid[],uuid)',app:false},
   // 10920 (board bf9cab9e stage 2): whose turn it is, asked by the application with its own rights.
   {fn:'app.leave_open_steps(uuid)',app:true},
   {fn:'app.leave_cancellation_open_steps(uuid)',app:true},
   // 10870 (board 4ba2e127): the names shown on the leave form; the function itself decides who is answered.
   {fn:'app.leave_submission_approvers(uuid,uuid[])',app:true},
   // 10580 (board c507f512 stage 2): the trigger that keeps a resubmission's link as it was written. Nobody calls it.
   {fn:'app.leave_request_resubmission_fixed()',app:false},
   // 10360 (board 0bf0b3f9 D3): the persons of the tenant that have an employment, read once per statement by person_rls and
   // employee_statutory_my_rls for a company-scoped HR administrator; evaluated under every role reading either table.
   {fn:'app.employed_person_ids()',app:true,acl:'{OWNER=X/OWNER,ai_hr_app=X/OWNER,ai_hr_reward_setup_reader=X/OWNER}'},
   {fn:'app.actor_display_names(uuid[])',app:true},
   // 10390 (board 0bf0b3f9, "Narrow them (b)"): the codes the tenant's history uses, for the termination reason and movement
   // type delete checks, which a company-scoped HR administrator's own domain_event read no longer covers.
   {fn:'app.catalogue_codes_in_history(text)',app:true},
   // 9110 (189d139a): budget sharing within a Business Unit — the exemption's save and attachments, a review's transfers,
   // and the transfer commands (lock, raise, decide, reverse); the pair check, row read and Exemptions section stay owner-only.
   {fn:'app.reward_budget_sharing_section(uuid,uuid)',app:false},
   {fn:'app.reward_save_budget_sharing(uuid,uuid,boolean,boolean,boolean,uuid[],text,date,text,text,integer)',app:true},
   {fn:'app.reward_budget_sharing_evidence_add(uuid,text,text,text)',app:true},
   {fn:'app.reward_budget_sharing_evidence_read(uuid)',app:true},
   {fn:'app.reward_unit_budget_transfers(uuid)',app:true},
   {fn:'app.reward_budget_transfer_pair(uuid,uuid,text[])',app:false},
   {fn:'app.reward_budget_transfer_lock(uuid,uuid,text)',app:true},
   {fn:'app.reward_budget_transfer_raise(uuid,uuid,text,text,text,bigint,text,jsonb)',app:true},
   {fn:'app.reward_budget_transfer_row(uuid)',app:false},
   {fn:'app.reward_budget_transfer_locked(uuid,text)',app:true},
   {fn:'app.reward_budget_transfer_decide(uuid,text,text,integer,jsonb)',app:true},
   {fn:'app.reward_budget_transfer_reverse(uuid,text,integer,jsonb)',app:true},
   {fn:'app.reward_budget_sharing_company_in_use(uuid)',app:true},
   {fn:'app.reward_unit_shares_budget(uuid)',app:true},
   // 9500 (AI-native S6b, provisional): each company's strict-disclosure setting, read by any tenant session and set by
   // a current group administrator acting as a person.
   {fn:'app.ai_strict_disclosure_companies(uuid[])',app:true},
   {fn:'app.ai_strict_disclosure_set(uuid,boolean)',app:true},
   // 9510 (AI-native rebuild S3): the change review record. Prepare, nomination, the row lock, completion, closing, an
   // approver's opening, the four readers and person erasure are the application's; the record guard trigger, the
   // person check and the two part helpers are private.
   {fn:'app.ai_change_review_guard()',app:false},
   {fn:'app._ai_change_review_person()',app:false},
   {fn:'app._ai_change_review_part(app.ai_change_review,uuid)',app:false},
   {fn:'app._ai_change_review_approver_json(uuid,uuid,uuid)',app:false},
   {fn:'app.ai_change_review_prepare(jsonb,text,text,text,jsonb)',app:true},
   {fn:'app.ai_change_review_nominate(uuid)',app:true},
   {fn:'app.ai_change_review_lock(uuid)',app:true},
   {fn:'app.ai_change_review_complete(uuid,uuid,text,jsonb)',app:true},
   {fn:'app.ai_change_review_close(uuid,text,text)',app:true},
   {fn:'app.ai_change_review_approver_open(uuid,text)',app:true},
   {fn:'app.ai_change_review_mine(boolean,timestamp with time zone,uuid,integer)',app:true},
   {fn:'app.ai_change_review_to_approve(timestamp with time zone,uuid,integer)',app:true},
   {fn:'app.ai_change_review_admin(uuid,timestamp with time zone,uuid,integer)',app:true},
   {fn:'app.ai_change_review_card(uuid)',app:true},
   {fn:'app.ai_change_review_redact(uuid)',app:true},
   // 9520 (AI-native rebuild S4): named agents, agent mandates, the runner's run and step records and the acting session.
   // The application calls the person-facing definers, the runner's step definers, the readers, erasure and the five
   // acting record definers; the guards, the acting value's check, the helpers, settle, the resume scan, its put-back and
   // its end of runs without a grantor session, and the triggers are private (all of those run in the owner's own session).
   {fn:'app.ai_agent_guard()',app:false},
   {fn:'app.ai_agent_run_guard()',app:false},
   {fn:'app.ai_agent_run_step_guard()',app:false},
   {fn:'app.ai_agent_acting_present()',app:true},
   {fn:'app.ai_agent_acting()',app:false},
   {fn:'app._ai_agent_run_refusal(app.ai_agent_run)',app:false},
   {fn:'app._ai_agent_session_narrowed(app.ai_agent_run)',app:false},
   {fn:'app._ai_agent_narrowed_grants(uuid,uuid)',app:false},
   {fn:'app.ai_agent_create(text)',app:true},
   {fn:'app.ai_agent_retire(uuid)',app:true},
   {fn:'app.ai_agent_mandate_grant(uuid,text[],text[],uuid[],text[],jsonb,timestamp with time zone,text)',app:true},
   {fn:'app.ai_agent_mandate_covers(uuid,text,integer)',app:true},
   {fn:'app.ai_agent_run_admit(uuid,uuid,text,text,uuid,text,uuid)',app:true},
   {fn:'app.ai_agent_run_claim(uuid,uuid)',app:true},
   {fn:'app.ai_agent_step_plan(uuid,integer,text,text,text,uuid,boolean)',app:true},
   {fn:'app.ai_agent_step_begin(uuid,integer)',app:true},
   {fn:'app.ai_agent_step_record(uuid,integer,text,text,text,uuid,text,uuid)',app:true},
   {fn:'app.ai_agent_run_finish(uuid,text,text,uuid)',app:true},
   {fn:'app.ai_agent_run_settle(uuid,text,text)',app:false},
   {fn:'app.ai_agent_run_resume_admit(uuid)',app:true},
   {fn:'app.ai_agent_run_resume_due(integer)',app:false},
   {fn:'app.ai_agent_run_resume_defer(uuid[],uuid[])',app:false},
   {fn:'app.ai_agent_run_resume_unresolved(uuid[])',app:false},
   {fn:'app.ai_agent_run_stopped(uuid)',app:true},
   {fn:'app.ai_agent_run_wake_on_review()',app:false},
   {fn:'app.ai_agent_run_mine(timestamp with time zone,uuid,integer)',app:true},
   {fn:'app.ai_agent_run_redact(uuid)',app:true},
   {fn:'app.ai_agent_run_cancel(uuid)',app:true},
   {fn:'app.ai_agent_run_admin(uuid,timestamp with time zone,uuid,integer)',app:true},
   {fn:'app.ai_change_review_prepare_acting(jsonb,text,text,text,jsonb)',app:true},
   {fn:'app._ai_change_review_run_record(uuid)',app:false},
   {fn:'app.ai_change_review_nominate_acting(uuid)',app:true},
   {fn:'app.ai_change_review_lock_acting(uuid)',app:true},
   {fn:'app.ai_change_review_commit_acting(uuid,uuid,text,jsonb)',app:true},
   {fn:'app.ai_change_review_close_acting(uuid,text,text)',app:true},
   {fn:'app.ai_agent_event_attribution()',app:false},
   {fn:'app.ai_agent_person_only()',app:false},
   {fn:'app.ai_agent_no_decision()',app:false},
   // 9540 (AI-native rebuild S7): the run's goal (put at admission, read by the running unit), Today, the tenant's agents
   // and the resume tick's ended-mandate statement. The application calls the goal definers, Today and the agent list;
   // the retention and ended-mandate triggers, their shared helper and the resume tick's statement (the owner's own
   // session) are private.
   {fn:'app.ai_agent_run_goal_put(uuid,jsonb,text)',app:true},
   {fn:'app.ai_agent_run_goal_read(uuid)',app:true},
   {fn:'app.ai_agent_run_goal_retention()',app:false},
   {fn:'app.ai_agent_run_today(integer)',app:true},
   {fn:'app.ai_agent_list()',app:true},
   {fn:'app._ai_agent_run_end_mandate_ended(uuid[])',app:false},
   {fn:'app.ai_agent_run_end_on_mandate_revoked()',app:false},
   {fn:'app.ai_agent_run_end_on_agent_retired()',app:false},
   {fn:'app.ai_agent_run_close_ended(integer)',app:false},
   // 9660 (access-primitive sweep Part 1.2): the memo's served path, callable as app.is_company_descendant is (the two
   // invoker functions call it as their caller); the previous bodies, the reviewed fast sources the installed bodies are
   // assembled from, the step's own comparison and the invalidation trigger functions are owner only.
   {fn:'app.admin_scope_descendant(uuid,uuid)',app:true,acl:'{=X/OWNER,OWNER=X/OWNER,ai_hr_app=X/OWNER}'},
   {fn:'app.admin_scope_descendant_fast(uuid,uuid)',app:false},
   {fn:'app.is_admin_for_legacy(uuid)',app:false},
   {fn:'app.is_admin_for_fast(uuid)',app:false},
   {fn:'app.can_admin_payroll_for_legacy(uuid)',app:false},
   {fn:'app.can_admin_payroll_for_fast(uuid)',app:false},
   {fn:'app.has_role_for_legacy(text,uuid)',app:false},
   {fn:'app.has_role_for_fast(text,uuid)',app:false},
   {fn:'app.admin_scope_compare(uuid)',app:false},
   {fn:'app.admin_scope_tree_write_begin()',app:false},
   {fn:'app.admin_scope_tree_write_end()',app:false},
   {fn:'app.admin_scope_run_epoch()',app:false},
   {fn:'app.admin_scope_company_tenant_moved()',app:false},
   {fn:'app.admin_scope_tree_truncated()',app:false},
   {fn:'app.admin_scope_serving_trust()',app:false},
   {fn:'app.admin_scope_serving_mode()',app:false},
   {fn:'app.admin_scope_serving_truncated()',app:false},
   // 9680 (board 3c2cbc4e): the signatory officer owner is owner only; its projection, bounded to payroll administrators
   // of the company, is the application's one entry point (PUBLIC revoked).
   {fn:'app.statutory_signatory_officer(uuid,uuid)',app:false},
   {fn:'app.statutory_signatory_officers(uuid)',app:true},
   // 9690 (board a1412a3d): the Employee ID claim owner is re-created with the optional same-person argument; same
   // grant as before (PUBLIC revoked, ai_hr_app executes).
   {fn:'app.employee_code_claim(uuid,text,uuid,uuid,uuid)',app:true},
   // 10010: the bodies for the step's mode, installed by the mode triggers; owner only.
   {fn:'app.admin_scope_install_bodies(boolean)',app:false},
   // 10010: the epoch bumps once per writing statement (statement triggers over transition tables); owner only. They
   // replace 9660's app.admin_scope_mapping_epoch() and 2126's two row-trigger functions.
   {fn:'app.admin_scope_mapping_rows_epoch()',app:false},
   {fn:'app.company_org_source_rows_changed()',app:false},
   {fn:'app.company_org_identity_rows_changed()',app:false},
   // 10030 (board 030d6d8d): the leave category rule (PUBLIC revoked, ai_hr_app executes: the insert fill trigger runs
   // as the inserting role) and that fill trigger function (owner only).
   {fn:'app.leave_type_category_rule(text,text)',app:true},
   {fn:'app.leave_type_category_fill()',app:false},
   // 11170 (board 80f9d462): the first value of keeps_full_days (PUBLIC revoked, ai_hr_app executes: the trigger below asks it as
   // whoever adds the leave type), and the trigger functions of the rule rows and of employment.end_recorded_at (owner only).
   {fn:'app.leave_type_keeps_full_days(text,text,text)',app:true},
   {fn:'app.leave_type_proration_rule_write()',app:false},
   {fn:'app.employment_end_recorded()',app:false},
   // 10100 (board 3da1419c): the creator's bounded Stop Import request (PUBLIC revoked, ai_hr_app executes) and the
   // owner-only Confirm time trigger function (triggers need no EXECUTE grant).
   {fn:'app.payroll_individual_import_request_cancel(uuid)',app:true},
   {fn:'app.payroll_individual_import_job_confirmed_at()',app:false},
   // 10120 (board 8a648e1b): the Preview Recalculation Log read and the employee search's history part (PUBLIC revoked,
   // ai_hr_app executes).
   {fn:'app.payroll_tax_basis_job_log(timestamp with time zone,uuid,integer)',app:true},
   {fn:'app.payroll_tax_basis_subject_search(uuid[],text,text,uuid,uuid,integer)',app:true},
   // 10140 (board 60c7dca0): the employee's own on-behalf names read (PUBLIC revoked, ai_hr_app executes).
   {fn:'app.own_leave_request_acting(uuid[])',app:true},
   // 10200 (board 383bf151): the Attendance Breakdown export's parts, stored by the finalizing job and read by its creator only.
   {fn:'app.attendance_breakdown_export_read(uuid,integer)',app:true},
   {fn:'app.attendance_breakdown_export_store(uuid,integer,bytea)',app:true},
   // 10180 (board 6e7d2d2f): the caller's submit and review company sets, the submitter employee lookup and the reference
   // counter (PUBLIC revoked, ai_hr_app executes), and the three edit guards (owner only; triggers need no grant).
   {fn:'app.payroll_txn_submit_company_ids()',app:true},
   {fn:'app.payroll_txn_review_company_ids()',app:true},
   {fn:'app.payroll_txn_submitter_employees(uuid,text,text,text[],uuid[],integer)',app:true},
   {fn:'app.payroll_txn_submission_next_seq(integer)',app:true},
   // 10180: the notice recipients of one submission event (reviewers of its company, or its submitter).
   {fn:'app.payroll_txn_submission_notice_recipients(uuid)',app:true},
   {fn:'app.payroll_txn_submission_guard()',app:false},
   {fn:'app.payroll_txn_submission_line_guard()',app:false},
   {fn:'app.payroll_txn_submission_attachment_guard()',app:false},
   // 10210 (board 6e7d2d2f owner answers): the possible duplicates of the caller's own submission (PUBLIC revoked,
   // ai_hr_app executes); the three guards above are restated in place.
   {fn:'app.payroll_txn_submission_duplicates(uuid)',app:true},
   // 10480 (board 6e7d2d2f revision 2): the caller's own (company, Pay Item) pairs, the payroll cycles, the configurations a
   // payroll administrator may see or change, what a submission was sent under, a Master Person's header list and the notice
   // choices (PUBLIC revoked, ai_hr_app executes); the stored payroll administrators of any company are owner only.
   {fn:'app.payroll_txn_submit_items(uuid)',app:true},
   {fn:'app.payroll_txn_submission_cycles(uuid,text)',app:true},
   {fn:'app.payroll_txn_submission_cycle_names(uuid[])',app:true},
   {fn:'app.payroll_txn_config_facts()',app:true},
   {fn:'app.payroll_txn_config_ids(boolean)',app:true},
   {fn:'app.payroll_txn_submission_record_use(uuid,uuid)',app:true},
   {fn:'app.payroll_txn_coordinates()',app:true},
   {fn:'app.payroll_txn_my_page_available()',app:true},
   {fn:'app.payroll_txn_master_submissions(uuid,uuid,text,text,text[],uuid,boolean,integer)',app:true},
   {fn:'app.payroll_txn_same_person(uuid)',app:true},
   {fn:'app.payroll_txn_payroll_admin_users(uuid,uuid)',app:false},
   {fn:'app.payroll_txn_company_payroll_admins(uuid)',app:true},
   {fn:'app.payroll_txn_submission_own_pay(uuid)',app:true},
   // 10490 (stage 2): the caller's own logins, for the check's row rules, and whether a transfer or check of a submission is
   // running, for the company's payroll administrators.
   {fn:'app.payroll_txn_own_logins()',app:true},
   {fn:'app.payroll_txn_submission_jobs(uuid)',app:true},
   // …and the transferred rows whose payroll transaction was deleted since, for its submitter and those administrators.
   {fn:'app.payroll_txn_submission_removed(uuid,uuid[])',app:true},
   // 10690 (board aa66fa72): the caller's own configurations, the Pay Items and employees one of them gives for a company and
   // month, the one rule for eligibility by employment details (caller's own rights), and record_use above with the
   // configuration it records; the guard that gives a new submission its configuration is the owner's.
   {fn:'app.payroll_txn_submit_configs()',app:true},
   {fn:'app.payroll_txn_config_items(uuid,uuid)',app:true},
   {fn:'app.payroll_txn_criteria_employments(jsonb,date,date,uuid[])',app:true},
   {fn:'app.payroll_txn_config_employees(uuid,uuid,text,text,text[],uuid[],uuid,integer)',app:true},
   {fn:'app.payroll_txn_submission_new_guard()',app:false},
   // 10520 (P3-5 follow-up): the companies whose joiner cases the caller's access covers, and whether a settings change
   // reaches open joiner work outside them.
   {fn:'app.onboarding_company_ids()',app:true},
   {fn:'app.onboarding_open_work_elsewhere(text[],text[],boolean)',app:true},
   // 10250 (access sweep Part 1.2 follow-up): a multi-row assignment INSERT's Group structure tags, and the protected
   // Contract posting check both its triggers read. Trigger side only; owner execution.
   {fn:'app.company_org_assignment_framed(uuid,uuid)',app:false},
   {fn:'app.company_org_assignment_record_rows()',app:false},
   // 10440 (board 94b2edd0): the switch-over's own guards, the version-2 form of a resolved policy, and the deferred check of
   // recorded evidence. Trigger side only; owner execution.
   {fn:'app.attendance_group_policy_pattern_source(jsonb)',app:false},
   {fn:'app.overtime_pattern_day_types(jsonb)',app:true},
   {fn:'app.guard_attendance_policy_pattern_evidence()',app:false},
   {fn:'app.guard_attendance_policy_switch_rows()',app:false},
   {fn:'app.guard_overtime_rules_comparison_rows()',app:false},
   {fn:'app.guard_overtime_rules_switch()',app:false},
   {fn:'app.overtime_rules_comparison_unproved_groups(uuid)',app:true},
   // 10470 (board cd72cebb): the guards of that check and of a window's end date, and the mark on a check whose job ended or was
   // removed (owner only; triggers need no grant).
   {fn:'app.guard_shift_ot_window_comparison_rows()',app:false},
   {fn:'app.guard_shift_ot_window_retirement()',app:false},
   {fn:'app.stop_shift_ot_window_comparison()',app:false},
   // 10540 (board a32e894e): what a leave type holds and whom it reaches, for an administrator; the deferred guard that lets a
   // rule version go only together with its leave type (owner only; triggers need no grant).
   {fn:'app.leave_type_record_kinds(uuid)',app:true},
   {fn:'app.leave_type_reaches_unseen(uuid,date)',app:true},
   {fn:'app.leave_approval_rule_remove_guard()',app:false},
   // 10550 (board cc6006e7 protection fix): whether the overtime law protects one employee, in one word and never an amount
   // (PUBLIC revoked, ai_hr_app executes; it checks the tenant, the caller's authority and the ceiling itself).
   {fn:'app.first_schedule_standing(uuid,numeric,date)',app:true},
   // 10590 (board cc6006e7 stage 3): refuses a credit under a fixed calendar expiry date that does not name its rule, which is
   // how the earlier web version is stopped. A trigger function; no grant.
   {fn:'app.guard_toil_accrual_expiry_rule()',app:false},
   // 10640 (board 9f7e15ef stage 2): the closed pay months around some dates for one employment the caller can see, with the
   // cut-off settings and never an amount (PUBLIC revoked, ai_hr_app executes; it checks the tenant and the caller itself).
   {fn:'app.overtime_closed_pay_months(uuid,date,date)',app:true},
   // 10660 (board 4972accf): API Builder. The permission's companies, the secret seal/unseal/slots, the run records and the in-use
   // answer are the application's; the guards are triggers, and closing a run and housekeeping are owner only.
   {fn:'app.api_builder_company_ids(text)',app:true},
   {fn:'app.api_builder_companies_guard()',app:false},
   {fn:'app.api_connection_secret_put(uuid,uuid,text,text)',app:true},
   {fn:'app.api_connection_secrets(uuid)',app:true},
   {fn:'app.api_connection_secret_slots(uuid)',app:true},
   {fn:'app.api_connection_version_guard()',app:false},
   {fn:'app.api_approval_guard()',app:false},
   {fn:'app.api_action_approval_guard()',app:false},
   {fn:'app.api_run_history_guard()',app:false},
   {fn:'app.api_run_batch_record(uuid,integer,boolean,integer,text)',app:true},
   {fn:'app.api_run_close(uuid,text,text,integer,uuid)',app:false},
   {fn:'app.api_run_finish(uuid,text,text,integer)',app:true},
   {fn:'app.api_builder_housekeeping()',app:false},
   {fn:'app.api_builder_company_in_use(uuid)',app:true},
   {fn:'app.api_builder_company_delete_guard()',app:false},
   // 10710 (PR 718): Performance Core. Whether the session is the tenant-wide super admin, and the employments of the companies it
   // is the performance and compensation partner of (PUBLIC revoked, ai_hr_app executes).
   {fn:'app.onehr_competency_manager_guard()',app:false},{fn:'app.onehr_competency_blank_start()',app:false},{fn:'app.performance_review_people_guard()',app:false},
   {fn:'app.onehr_core_corrector()',app:true},
   {fn:'app.onehr_core_partner_employment_ids()',app:true},
   // 10770 (board af21d85f): what Personnel Postings say about one employment, for HR who may maintain it (PUBLIC revoked,
   // ai_hr_app executes; it checks the tenant and the caller itself).
   {fn:'app.movement_replace_postings(uuid)',app:true},
   // 10780 (board b0cdd1da): OT Claimable Condition. The move, the readers and the in-use answer are the application's; the guards are triggers and the authority check is owner only.
   {fn:'app.overtime_claim_template_guard()',app:false},
   {fn:'app.overtime_claim_version_guard()',app:false},
   {fn:'app.overtime_claim_whole()',app:false},
   {fn:'app.overtime_claim_decision_guard()',app:false},
   {fn:'app.overtime_claim_template_move(uuid,uuid,boolean)',app:true},
   {fn:'app.overtime_claim_subject(uuid)',app:false},
   {fn:'app.overtime_claim_candidates(uuid,uuid)',app:true},
   {fn:'app.overtime_claim_salary_matches(uuid,uuid[],date[])',app:true},
   {fn:'app.overtime_claim_keeps_pay(uuid,numeric[],date[])',app:true},
   {fn:'app.overtime_claim_check_wages(uuid[],numeric[],numeric,numeric,text,date)',app:true},
   {fn:'app.overtime_claim_application_keys(uuid[],date,date,date,uuid,integer)',app:true},
   {fn:'app.overtime_claim_company_in_use(uuid)',app:true},
   {fn:'app.overtime_claim_company_delete_guard()',app:false},
   // 10780 end.
   // 10840 (board 40efe4ea): the people a leave request waits for or was decided by, for HR of the employee's company (PUBLIC
   // revoked, ai_hr_app executes; it checks the tenant, the caller's companies and the signed-in principal itself).
   {fn:'app.leave_request_approver_names(uuid[])',app:true},
   // 10890 (board 9f9e4adb): Late In, Early Out and Absent payroll deductions. The guard is a trigger; the dates are read by a leave decision (it checks the tenant and the caller itself).
   {fn:'app.attendance_deduction_revision_guard()',app:false},
   {fn:'app.leave_attendance_deduction_days(uuid[],uuid[])',app:true},
   // 11050 (board 59c30760): Auto Email Address Generator. Which templates name a company outside the caller's (asked by the templates' own rules, as the
   // caller), and which of these addresses are taken in the caller's tenant (a definer that checks the caller itself and answers with addresses only).
   {fn:'app.work_email_shared_templates(uuid[])',app:true},
   {fn:'app.work_emails_taken(text[],uuid,uuid)',app:true},
   // 11180 (board 274894d1): replacement public holidays of the employees the caller administers: the payroll runs that hold their days, their
   // cases, the leave sent before the day was given, one page of the list, and how far the check is (PUBLIC revoked, ai_hr_app executes).
   {fn:'app.attendance_payroll_protection_read(uuid[],date,date)',app:true},
   {fn:'app.replacement_holiday_rows(uuid[])',app:true},
   {fn:'app.replacement_holiday_leave(uuid[])',app:true},
   {fn:'app.replacement_holiday_cases(text,uuid[],text,date,date,uuid,boolean,integer)',app:true},
   {fn:'app.replacement_holiday_check_progress()',app:true},
   // 12010 to 12040: Performance Year-End. The super admin test, the re-pin request and the released talent status are the application's; the
   // seat readers and the calculation login's attach are their owner's alone.
   {fn:'app.onehr_ye_super()',app:true},
   {fn:'app.onehr_ye_me()',app:false},
   {fn:'app.onehr_ye_seats_over(integer,integer[])',app:false},
   {fn:'app.onehr_ye_repin_ask(integer,integer[],text,text[],integer)',app:true},
   {fn:'app.onehr_ye_calc_attach()',app:false},
   {fn:'app.onehr_ye_released_imported_talent(integer,integer[])',app:true},
   // 12060/12070: the people behind a leader seat. The application calls it; it checks who is asking itself.
   {fn:'app.onehr_seat_people()',app:true},
   // 12110 to 12140: the 360 panel's readers, an administrator's changes, the rating record's reader and the frozen result's writer are the
   // application's; the lists of reviews and companies an administrator holds are not.
   {fn:'app.onehr_own_employment_ids()',app:true},
   // Who calibrates a review, whether its 360 is over and the bands it gives meanwhile are read by those
   // readers alone; the two triggers keep a 360 answer to its own form and its own window.
   {fn:'app.onehr_follow_line_manager(uuid,uuid,uuid)',app:false},{fn:'app.onehr_reporting_line_followed()',app:false},{fn:'app.onehr_360_calibrator(uuid,uuid)',app:false},{fn:'app.onehr_360_closed(uuid)',app:false},
   {fn:'app.onehr_360_bands(uuid)',app:false},{fn:'app.onehr_360_manager_ready(uuid)',app:false},{fn:'app.onehr_360_result_ready(uuid)',app:false},
   {fn:'app.peer_feedback_not_360()',app:false},{fn:'app.onehr_panel_answer_window()',app:false},
   {fn:'app.onehr_panel_admin_reviews(uuid[],uuid)',app:false},
   {fn:'app.onehr_panel_members(uuid[],uuid)',app:true},
   {fn:'app.onehr_super_panel_reviews()',app:true},{fn:'app.onehr_super_panel_all()',app:true},
   {fn:'app.onehr_super_company_ids()',app:false},
   {fn:'app.onehr_panel_party_reviews(uuid)',app:true},{fn:'app.onehr_rating_records(uuid)',app:true},{fn:'app.onehr_freeze_result(uuid,jsonb)',app:true},
   // 12150: the one rule for a result's 360 part is internal; the release step's yes or no is the application's.
   {fn:'app.onehr_360_minimum(text,jsonb)',app:false},{fn:'app.onehr_frozen_record(uuid)',app:false},{fn:'app.onehr_result_360_visible(uuid)',app:false},{fn:'app.onehr_admin_360_open(uuid[])',app:true},{fn:'app.onehr_result_resolves(uuid)',app:true},{fn:'app.onehr_frozen_results(uuid[],boolean)',app:true},{fn:'app.assessment_release_to_result()',app:false},{fn:'app.assessment_release_needs_result()',app:false},{fn:'app.onehr_panel_own_card()',app:false},
   {fn:'app.onehr_admin_panel_lock(uuid)',app:true},
   {fn:'app.onehr_admin_panel_member(uuid,text,text,text)',app:true},
   {fn:'app.onehr_panel_request(uuid)',app:true},
   // 12250: Performance KPI results. The total, the band, the scale test and its trigger are their owner's alone.
   {fn:'app.assessment_kpi_overall(jsonb)',app:false},
   {fn:'app.assessment_band_for(double precision,jsonb)',app:false},
   {fn:'app.assessment_scale_valid(jsonb)',app:false},
   {fn:'app.assessment_scale_guard()',app:false},
   // 20018 to 20020: whom an administrator role covers, and the KPI targets a reader may open.
   {fn:'app.onehr_scope_admin(uuid)',app:true},
   {fn:'app.onehr_admin_covers(text,uuid)',app:false},
   {fn:'app.onehr_cycle_companies(uuid)',app:false},
   {fn:'app.onehr_cycle_admin_view(uuid)',app:true},
   {fn:'app.onehr_review_takes_part(uuid)',app:false},
   {fn:'app.onehr_kpi_targets(uuid)',app:true},
   // 20021: the administrator reports; the helpers are owner only.
   {fn:'app.onehr_report_company(uuid)',app:false},
   {fn:'app.onehr_report_person(uuid)',app:false},
   {fn:'app.onehr_report_department(uuid)',app:false},
   {fn:'app.onehr_report_opens(uuid)',app:true},
   {fn:'app.onehr_report_companies(uuid)',app:true},
   {fn:'app.onehr_report_progress(uuid)',app:true},
   {fn:'app.onehr_report_assessors(uuid)',app:true},
   {fn:'app.onehr_report_participants(uuid)',app:true},
   // 20024 and 20026: the Chairman review; the seat and box checks are owner only.
   {fn:'app.onehr_ye_chair_read()',app:true},
   {fn:'app.onehr_ye_chair_leaders()',app:true},
   {fn:'app.onehr_ye_chair_move(integer,jsonb,jsonb,text)',app:true},
   {fn:'app.onehr_ye_chair_lock_box(jsonb)',app:true},
   {fn:'app.onehr_ye_chair_call_clear(uuid)',app:true},
   {fn:'app.onehr_ye_chair_seat_now()',app:false},
   {fn:'app.onehr_ye_chair_box()',app:false},
   {fn:'app.onehr_ye_chair_open()',app:false},
   // 20027: who led a person when a cycle closed; owner only.
   {fn:'app.onehr_led_then(uuid,text,uuid)',app:false},
   {fn:'app.onehr_talent_past(uuid)',app:false},
   // 20028: a sign-in help request.
   {fn:'app.onehr_signin_request_add(uuid,text,text,text,text,text)',app:true},
   // 20029: making the signed copies; who may make one is owner only.
   {fn:'app.onehr_csf_copy_may(uuid,uuid,integer)',app:false},
   {fn:'app.onehr_csf_copy_asked(uuid,uuid,integer)',app:true},
   {fn:'app.onehr_csf_copy_drawn(uuid,uuid,integer)',app:true},
   {fn:'app.onehr_csf_copies_missing(uuid,integer)',app:true},
   {fn:'app.onehr_csf_copy_put(uuid,uuid,integer,text,timestamp with time zone,bytea)',app:true},
   // 20030: the scorecard set-up page; the date and the admin check are owner only.
   {fn:'app.onehr_csf_today()',app:false},
   {fn:'app.onehr_csf_admin_has(text)',app:false},
   {fn:'app.onehr_csf_year_set(integer,boolean)',app:true},
   {fn:'app.onehr_csf_setup_date_set(uuid,integer,text,text,text,boolean)',app:true},
   {fn:'app.onehr_csf_coordinator_set(text,uuid,text,integer[],boolean)',app:true},
   {fn:'app.onehr_csf_given_role_set(text,text,text,boolean)',app:true},
   {fn:'app.onehr_csf_setup_view(integer)',app:true},
   // 20031: the Executive Chairman's talent chat; the cycle it hangs on and the daily clearing are owner only.
   {fn:'app.onehr_chair_talent_on()',app:true},
   {fn:'app.onehr_chair_talent_people()',app:true},
   {fn:'app.onehr_chair_talent_cycle()',app:false},
   {fn:'app.onehr_chair_talent_jobs()',app:true},
   {fn:'app.onehr_chair_chat_ask()',app:true},
   {fn:'app.onehr_chair_chat_save(uuid,text,text)',app:true},
   {fn:'app.onehr_chair_chats()',app:true},
   {fn:'app.onehr_chair_chat_hide(uuid)',app:true},
   {fn:'app.onehr_chair_chats_purge()',app:false},
   // 20033 to 20035: his earlier Year-Ends, the words of his questions in the log, and the Grade H helper's kept conversations.
   {fn:'app.onehr_chair_talent_past(boolean)',app:true},
   {fn:'app.onehr_chair_chat_ask(text)',app:true},
   {fn:'app.onehr_chair_talent_rows(integer[],integer,integer,integer)',app:false},
   {fn:'app.onehr_chair_talent_last()',app:true},
   {fn:'app.onehr_gradeh_chat_mine(uuid,text,uuid)',app:false},
   {fn:'app.onehr_gradeh_chat_save(uuid,text,uuid,text,text,jsonb)',app:true},
   {fn:'app.onehr_gradeh_chat(uuid,text,uuid)',app:true},
   // 20037, 20038: the dashboard's Who has submitted and Cycles you led, and the progress emails' 360 counts; the shared rules are owner only.
   {fn:'app.onehr_user_role_gives(uuid,text)',app:false},
   {fn:'app.onehr_admin_login(uuid)',app:false},
   {fn:'app.onehr_counted_people()',app:false},
   {fn:'app.onehr_ratings_owed(uuid,uuid[])',app:false},
   {fn:'app.onehr_person_takes_part(uuid,uuid)',app:false},
   {fn:'app.onehr_progress_ratings(uuid)',app:true},
   {fn:'app.onehr_submitted_counts(uuid)',app:true},
   {fn:'app.onehr_led_cycle_lines()',app:true},
   // 20039, 20040: What you led by today's leaders, and a closed cycle as its leaders of that time read it; the shared rules are owner only.
   {fn:'app.onehr_calibrator_on(uuid,date)',app:false},
   // 20048-20050: a calibrator holds no HOD role, and one person's tabs worked out alone.
   {fn:'app.onehr_gradeh_ceo_on(uuid,date)',app:false},
   {fn:'app.onehr_department_review_idle(uuid)',app:false},
   {fn:'app.onehr_department_review_shut(uuid)',app:true},
   {fn:'app.onehr_department_review_hods(uuid)',app:true},
   {fn:'app.onehr_led_tabs_of(uuid,uuid)',app:false},
   {fn:'app.onehr_led_cycle_rows_of(uuid,uuid)',app:false},
   {fn:'app.onehr_closed_subject_now(uuid)',app:false},
   {fn:'app.onehr_leader_role_as(uuid,boolean)',app:false},
   {fn:'app.onehr_360_result_out(uuid)',app:false},
   {fn:'app.onehr_result_as(uuid,text,boolean)',app:false},
   {fn:'app.onehr_led_shut()',app:false},
   {fn:'app.onehr_led_open_tabs(uuid)',app:false},
   {fn:'app.onehr_led_open_cycles()',app:true},
   {fn:'app.onehr_led_person_open(uuid)',app:false},
   {fn:'app.onehr_user_role_held(uuid)',app:false},
   {fn:'app.onehr_history_tabs(uuid)',app:false},
   {fn:'app.onehr_history_cycles()',app:true},
   {fn:'app.onehr_history_people(uuid)',app:true},
   // 20041: What you led works the whole list out in one pass a cycle; owner only.
   {fn:'app.onehr_led_role(text[])',app:false},
   {fn:'app.onehr_led_cycle_counts(uuid)',app:false},
   {fn:'app.onehr_led_all()',app:false},
   {fn:'app.onehr_led_cycle_rows(uuid)',app:false},
   {fn:'app.onehr_led_still_shut(text[])',app:false},
   {fn:'app.onehr_led_open_rows(uuid)',app:false},
   {fn:'app.onehr_result_counted(uuid,text,boolean,boolean)',app:false},
   // 20044: the day a cycle closed, for the readers of a past cycle; owner only.
   {fn:'app.onehr_closed_day(uuid)',app:false},
   // 20051: the Executive Chairman's Talent Box filters, its offline people and his Year-End steps.
   {fn:'app.onehr_chair_place(uuid)',app:false},
   {fn:'app.onehr_ye_chair_box_more()',app:true},
   {fn:'app.onehr_ye_chair_steps()',app:true},
   // 20065 to 20069: readings worked out ahead; the application asks only about the signed-in reader's own turn.
   {fn:'app.onehr_read_ahead_noted()',app:false},
   {fn:'app.onehr_read_ahead_comp_answers(jsonb)',app:false},
   {fn:'app.onehr_read_ahead_comp_noted()',app:false},
   {fn:'app.onehr_read_ahead_scope(text[])',app:false},
   {fn:'app.onehr_read_ahead_hod_role(uuid)',app:false},
   {fn:'app.onehr_read_ahead_seat_turn(uuid,uuid,uuid)',app:false},
   {fn:'app.onehr_read_ahead_seats_due(uuid)',app:false},
   {fn:'app.onehr_read_ahead_my_turn(uuid,uuid)',app:true},
   {fn:'app.onehr_read_ahead_hold_review(uuid)',app:false},
   {fn:'app.onehr_read_ahead_hold_my_turn(uuid,uuid)',app:true},
   {fn:'app.onehr_read_ahead_seat_noted()',app:false},
   {fn:'app.onehr_read_ahead_marked_reviews(text,uuid)',app:false},
   {fn:'app.onehr_read_ahead_cycles()',app:false},
   {fn:'app.onehr_read_ahead_queue_seats(uuid[],timestamp with time zone[],text[])',app:false},
  ];
  //6610 deliberately removes the old unchecked template writer from application execution.
  // Canonical legacy/shared writer retains its combined-release ACL; the deferred protocol guard prevents v2 metadata loss.
  addedFunctions.push(...approvedFunctions.map(row=>row.fn));
  privateFunctions.push(...approvedFunctions.filter(row=>!row.app).map(row=>row.fn));
  // Frozen literal Contract intent; never an observed-database allowlist.
  expect(contractIntent.functionsAdded.every(fn=>!fn.publicExecute)).toBe(true);
  const sharedContractDirectory='app.contract_configuration_directory(uuid[],text,uuid[])';
  expect(contractIntent.functionsAdded.filter(fn=>addedFunctions.includes(fn.signature)).map(fn=>fn.signature)).toEqual([sharedContractDirectory]);
  addedFunctions.push(...contractIntent.functionsAdded.filter(fn=>fn.signature!==sharedContractDirectory).map(fn=>fn.signature));
  // The guarded bridge retains one original OID privately; no application/PUBLIC execution.
  const archivedContractDirectory='app.contract_configuration_directory_before_combined(uuid[],text,uuid[])';
  addedFunctions.push(archivedContractDirectory);privateFunctions.push(archivedContractDirectory);
  addedFunctions.push('app.payroll_leaver_self_history()','app.payroll_run_review(uuid)');
  // 12280, 12310, 12340 and 12350: plan, career and KPI answer rules, the reminder job's reads and the audit chain check.
  const planPrivateFunctions=['app.onehr_career_shared(uuid,uuid)','app.onehr_kpi_answer_guard()','app.onehr_plan_privacy_guard()',
   'app.onehr_review_released(uuid)'];
  addedFunctions.push(...planPrivateFunctions,'app.assessment_career_access(uuid,uuid)','app.assessment_promotion_standing(uuid,uuid,date)','app.onehr_career_self_profile(uuid)',
   'app.onehr_json_normal(jsonb)','app.onehr_kpi_moderated(jsonb)','app.onehr_kpi_steps(jsonb)','app.onehr_plan_reminder_status(uuid,uuid)',
   'app.onehr_plan_status_for_admin(uuid)','app.onehr_plan_year(uuid)','app.onehr_reopen_kpi_results(uuid,integer,text)','app.onehr_reopen_plan(uuid,integer,text)','app.onehr_review_task_facts(uuid)',
   'app.verify_audit_chain()');
  privateFunctions.push(...planPrivateFunctions);
  expect(new Set(addedFunctions).size).toBe(addedFunctions.length);
  addedFunctions.sort();
  const beforeFunctions=new Set(beforePerformancePrivileges.functions.map(row=>row.fn));
  // 9690 (board a1412a3d) deliberately drops the four-argument Employee ID claim and re-creates it with the optional
  // same-person argument (listed in approvedFunctions with the same grant). The one reviewed removal: it was there before,
  // it is gone after, and the terminal comparison below leaves it out of the before side.
  const droppedFunctions=['app.employee_code_claim(uuid,text,uuid,uuid)'];
  for(const fn of droppedFunctions){
   expect(beforeFunctions.has(fn),fn).toBe(true);
   expect(afterPerformancePrivileges.functions.some(row=>row.fn===fn),fn).toBe(false);
  }
  expect(afterPerformancePrivileges.functions.find(row=>row.fn==='app.employee_code_claim(uuid,text,uuid,uuid,uuid)')?.acl)
   .toBe(beforePerformancePrivileges.functions.find(row=>row.fn==='app.employee_code_claim(uuid,text,uuid,uuid)')?.acl);
  expect(afterPerformancePrivileges.functions.filter(row=>!beforeFunctions.has(row.fn)).map(row=>row.fn).sort()).toEqual(addedFunctions);
  for(const fn of addedFunctions){
   const [permission]=await storage.client`select has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app_execute,
    exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as public_execute
    from pg_proc p where p.oid=to_regprocedure(${fn})`;
   expect(permission).toEqual({app_execute:!privateFunctions.includes(fn),public_execute:publicFunctions.includes(fn)});
  }
  // Replacement bodies retain their native ACL unless a reviewed literal says otherwise.
  // Every selected new function has only owner EXECUTE plus its explicit app grant.
  // Check the full ACL as a set: another grantee or grant option must fail too.
  const [{owner_role:ownerRole}]=await storage.client<{owner_role:string}[]>`select current_user as owner_role`;
  // Pin intended ownership before any ACL normalization. A different owner cannot
  // excuse itself merely by reissuing the same grants under its own identity.
  const contractFunctionOwners=await storage.client`select p.oid::regprocedure::text as fn,p.proowner::regrole::text as owner
   from pg_proc p where p.oid::regprocedure::text=any(${contractIntent.functionsAdded.map(fn=>fn.signature)}::text[]) order by 1`;
  expect(contractFunctionOwners).toHaveLength(contractIntent.functionsAdded.length);
  for(const expected of contractIntent.functionsAdded){
   const intendedOwner=expected.owner==='MIGRATION_OWNER'?ownerRole:expected.owner;
   expect(contractFunctionOwners.find(row=>row.fn===expected.signature)?.owner,expected.signature+' owner').toBe(intendedOwner);
  }
  const contractTableOwners=await storage.client`select c.oid::regclass::text as rel,c.relowner::regrole::text as owner
   from pg_class c where c.oid::regclass::text=any(${contractIntent.tablesAdded.map(table=>table.table.replace(/^public\./,''))}::text[]) order by 1`;
  expect(contractTableOwners).toHaveLength(contractIntent.tablesAdded.length);
  for(const expected of contractIntent.tablesAdded){
   const rel=expected.table.replace(/^public\./,''),intendedOwner=expected.owner==='MIGRATION_OWNER'?ownerRole:expected.owner;
   expect(contractTableOwners.find(row=>row.rel===rel)?.owner,rel+' owner').toBe(intendedOwner);
  }
  const contractFunctionAcls=await storage.client`select p.oid::regprocedure::text as fn,
   jsonb_agg(jsonb_build_object('grantee',case when a.grantee=p.proowner then 'OWNER' when a.grantee=0 then 'PUBLIC' else a.grantee::regrole::text end,
    'grantor',case when a.grantor=p.proowner then 'OWNER' else a.grantor::regrole::text end,
    'privilege',a.privilege_type,'grantable',a.is_grantable) order by case when a.grantee=p.proowner then 0 else 1 end,a.grantee::regrole::text,a.privilege_type) as acl
   from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   where p.oid::regprocedure::text=any(${contractIntent.functionsAdded.map(fn=>fn.signature)}::text[])
   group by p.oid,p.proowner order by p.oid::regprocedure::text`;
  expect(contractFunctionAcls).toHaveLength(contractIntent.functionsAdded.length);
  for(const expected of contractIntent.functionsAdded){
   const acl=[{grantee:'OWNER',grantor:'OWNER',privilege:'EXECUTE',grantable:false},...(expected.appExecute?[{grantee:'ai_hr_app',grantor:'OWNER',privilege:'EXECUTE',grantable:false}]:[])];
   expect(contractFunctionAcls.find(row=>row.fn===expected.signature)?.acl,expected.signature).toEqual(acl);
  }

  for(const expected of contractIntent.existingFunctionsTouched){
   const [actual]=await storage.client`select has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app_execute,
    exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as public_execute
    from pg_proc p where p.oid=to_regprocedure(${expected.signature})`;
   expect(actual,expected.signature).toEqual({app_execute:expected.appExecute,public_execute:expected.publicExecute});
  }
  // The private trigger may invoke the private signing validator as the canonical writer owner.
  // Application/public execution remains denied above; no caller-controlled search path enters it.
  const [routeGuard]=await storage.client`select p.prosecdef as definer,p.proconfig as config,
   p.proowner=(select proowner from pg_proc where oid='app.v9_document_route_apply(uuid,integer,text,jsonb,text)'::regprocedure) as canonical_owner
   from pg_proc p where p.oid='app.v9_document_route_guard()'::regprocedure`;
  expect(routeGuard.definer).toBe(true);expect(routeGuard.canonical_owner).toBe(true);
  expect(routeGuard.config).toHaveLength(1);expect(routeGuard.config[0].replaceAll(' ','')).toBe('search_path=pg_catalog,public,pg_temp');
  // Literal new routine security metadata; never infer expected privileges from the final function.
  const maintenanceRoutineSecurity=[
   {"fn":"app.payroll_run_review(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_tax_basis_worker_managed(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_txn_import_lock_step_bindings(uuid,integer[])","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, app, pg_temp"]},
   {"fn":"app.payroll_individual_import_request_revert(uuid,jsonb)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, app, pg_temp"]},
   {"fn":"app.payroll_individual_import_request_cancel(uuid)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, app, pg_temp"]},
   {"fn":"app.payroll_tax_basis_job_log(timestamp with time zone,uuid,integer)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_tax_basis_subject_search(uuid[],text,text,uuid,uuid,integer)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.own_leave_request_acting(uuid[])","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submit_company_ids()","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_review_company_ids()","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submitter_employees(uuid,text,text,text[],uuid[],integer)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submission_notice_recipients(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submission_next_seq(integer)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submission_duplicates(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submit_items(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submission_cycles(uuid,text)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submission_cycle_names(uuid[])","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_config_facts()","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_config_ids(boolean)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submission_record_use(uuid,uuid)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_coordinates()","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_my_page_available()","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.onehr_competency_manager_guard()","owner":"OWNER","definer":false,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=public, pg_temp"]},{"fn":"app.onehr_competency_blank_start()","owner":"OWNER","definer":false,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=public, pg_temp"]},{"fn":"app.performance_review_people_guard()","owner":"OWNER","definer":false,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=public, pg_temp"]},
   {"fn":"app.onehr_core_corrector()","owner":"OWNER","definer":false,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.onehr_core_partner_employment_ids()","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.onehr_ye_super()","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.onehr_ye_me()","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.onehr_ye_seats_over(integer,integer[])","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.onehr_ye_repin_ask(integer,integer[],text,text[],integer)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.onehr_ye_calc_attach()","owner":"OWNER","definer":false,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.onehr_ye_released_imported_talent(integer,integer[])","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_master_submissions(uuid,uuid,text,text,text[],uuid,boolean,integer)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_same_person(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_payroll_admin_users(uuid,uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_company_payroll_admins(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submission_own_pay(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_own_logins()","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submission_jobs(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submission_removed(uuid,uuid[])","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submit_configs()","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_config_items(uuid,uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_criteria_employments(jsonb,date,date,uuid[])","owner":"OWNER","definer":false,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_config_employees(uuid,uuid,text,text,text[],uuid[],uuid,integer)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_txn_submission_new_guard()","owner":"OWNER","definer":false,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_tax_basis_source_digest(uuid,integer)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, app, pg_temp"]},
   {"fn":"app.v9_document_shared_routing_row(jsonb,jsonb)","owner":"OWNER","definer":false,"volatility":"i","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.v9_offboarding_document_routings(uuid,integer,text[])","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   // Reviewed protocol-specific metadata; aliases preserve the canonical source owner.
   {"fn":"app.automation_email_start_before_probation_rich(uuid,uuid,text,jsonb)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.automation_email_target_before_probation_rich(uuid,uuid,text)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.automation_email_template_protocol_guard()","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.probation_automation_email_assets(uuid,uuid,text)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.probation_email_materialization(uuid,uuid,text)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_capture_native(uuid,uuid,jsonb,text,text)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_finalize_native(uuid)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_legacy_revert_step_bind()","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_audit(uuid,integer)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_code_owner(text)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_identity(uuid[],integer,integer)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_identity_page(uuid[],uuid[],text[],text[],integer,integer)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_item_proven(uuid,uuid,jsonb)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_legacy_proven(uuid,uuid,jsonb,uuid,uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_legacy_proven(uuid,uuid,jsonb,uuid,uuid[])","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_new_destination(text)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_page(uuid,text,text,integer,integer,boolean,uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_payslip(uuid,text,uuid,uuid)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_permission(uuid,text)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_permissions(uuid[])","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_revision_bind()","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_segment(jsonb,uuid,text)","owner":"OWNER","definer":false,"volatility":"i","strict":false,"language":"plpgsql","config":["search_path=pg_catalog"]},
   {"fn":"app.payroll_history_maintenance_state_bind()","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_maintenance_state_matches(jsonb,jsonb)","owner":"OWNER","definer":false,"volatility":"i","strict":false,"language":"plpgsql","config":["search_path=pg_catalog"]},
   {"fn":"app.payroll_history_maintenance_subjects(uuid[],text[],text[],integer,integer)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_affected(jsonb)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_anomaly_complete(uuid,uuid[])","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_native_artifact_allowed(uuid,uuid,uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_baseline(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_batch_override(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_capture_immutable()","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_id(uuid,uuid,text)","owner":"OWNER","definer":false,"volatility":"i","strict":true,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_module()","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_permission(uuid,text)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_proof(app.payroll_history_native_capture)","owner":"OWNER","definer":false,"volatility":"i","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_replaced(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_revision_bound(payroll_history_import_revision)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_revision_guard()","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_snapshot_bound(payroll_history_import_snapshot)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_source_hash(payslip,payroll_batch,text)","owner":"OWNER","definer":false,"volatility":"i","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_sources(uuid[])","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_tax_predecessors(uuid[])","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_native_values(payslip)","owner":"OWNER","definer":false,"volatility":"i","strict":false,"language":"sql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_native_write_allowed(uuid,uuid,uuid)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_retained_insert_custody()","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_reviewed_job_admission()","owner":"OWNER","definer":false,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, pg_temp"]},
   {"fn":"app.payroll_history_stage_authorized(uuid)","owner":"OWNER","definer":true,"volatility":"s","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_stage_join(uuid)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_stage_mutation()","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_stage_payload(uuid)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
   {"fn":"app.payroll_history_stage_step(uuid,integer)","owner":"OWNER","definer":true,"volatility":"v","strict":false,"language":"plpgsql","config":["search_path=pg_catalog, public, pg_temp"]},
  ].sort((a,b)=>a.fn<b.fn?-1:1);
  const maintenanceRoutines=await storage.client`select p.oid::regprocedure::text as fn,case when pg_get_userbyid(p.proowner)=current_user then 'OWNER' else pg_get_userbyid(p.proowner)::text end as owner,p.prosecdef as definer,p.provolatile::text as volatility,p.proisstrict as strict,l.lanname::text as language,p.proconfig as config from pg_proc p join pg_language l on l.oid=p.prolang where p.oid::regprocedure::text=any(${maintenanceRoutineSecurity.map(row=>row.fn)}::text[])`;
  expect([...maintenanceRoutines].sort((a,b)=>String(a.fn)<String(b.fn)?-1:1)).toEqual(maintenanceRoutineSecurity);
  // Independently parse both reviewed Claim expressions against this table. No broad policy
  // exception: only this exact USING representation may differ; WITH CHECK and every other field stay.
  const expectedClaimQuals=await storage.client.begin(async tx=>{
   const expressions=[
    "tenant_id=app.current_tenant_id() and employment_id=any((select app.visible_employment_ids())::uuid[])",
    "tenant_id=app.current_tenant_id() and employment_id in(select unnest(app.visible_employment_ids()))",
   ],qualifiers:string[]=[];
   for(const expression of expressions){
    await tx.unsafe('create policy performance_expected_claim_membership on public.claim_request for select to ai_hr_app using ('+expression+')');
    const [row]=await tx<{qual:string}[]>`select qual from pg_policies where schemaname='public' and tablename='claim_request' and policyname='performance_expected_claim_membership'`;
    qualifiers.push(row.qual);await tx.unsafe('drop policy performance_expected_claim_membership on public.claim_request');
   }
   return qualifiers;
  });
  // daa76ed4/96a54ed2 (5141-5142): this lane's new and replaced policies, each compared with PostgreSQL's own rendering
  // of the reviewed expression (parsed on the same table and discarded), never with a hand-typed digest.
  const ownerRead="tenant_id=app.current_tenant_id() AND request_id::text=current_setting('app.attendance_workflow_escalating',true) AND current_user=pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc p WHERE p.oid='app.attendance_workflow_escalate(uuid,date)'::regprocedure))";
  const lanePolicies:{table:string;name:string;cmd:'SELECT'|'INSERT';using:string|null;check:string|null;replaces:boolean}[]=[
   {table:'attendance_workflow_escalation',name:'attendance_workflow_escalation_read',cmd:'SELECT',replaces:false,check:null,
    using:"tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.attendance_workflow_request w WHERE w.id=request_id AND w.tenant_id=app.current_tenant_id() AND app.attendance_workflow_v3_read(w.correction_id))"},
   {table:'attendance_workflow_participant_decision',name:'attendance_workflow_escalation_owner_read',cmd:'SELECT',replaces:false,check:null,using:ownerRead},
   {table:'attendance_workflow_participant_reassignment',name:'attendance_workflow_escalation_owner_read',cmd:'SELECT',replaces:false,check:null,using:ownerRead},
   {table:'attendance_workflow_participant_decision',name:'attendance_workflow_v3_participant_insert',cmd:'INSERT',replaces:true,using:null,
    check:"tenant_id=app.current_tenant_id() AND actual_user_id=app.current_user_id() AND EXISTS(SELECT 1 FROM public.attendance_workflow_request w WHERE w.id=request_id AND w.tenant_id=app.current_tenant_id() AND (app.attendance_workflow_v3_decision_slot(w.correction_id) IS NOT NULL OR (acting_mode='on_behalf' AND app.attendance_workflow_on_behalf_slot(w.correction_id,(assigned->>'employmentId')::uuid)->>'slot'=participant_slot)))"},
  ];
  const laneRendered=await storage.client.begin(async tx=>{
   const out:{qual:string|null;with_check:string|null}[]=[];
   for(const policy of lanePolicies){
    await tx.unsafe(`create policy lane_reference on public.${policy.table} for ${policy.cmd}${policy.using?` using (${policy.using})`:''}${policy.check?` with check (${policy.check})`:''}`);
    const [row]=await tx<{qual:string|null;with_check:string|null}[]>`select qual,with_check from pg_policies where schemaname='public' and tablename=${policy.table} and policyname='lane_reference'`;
    out.push(row);await tx.unsafe(`drop policy lane_reference on public.${policy.table}`);
   }
   return out;
  });
  const isLanePolicy=(row:(typeof beforePerformancePrivileges.policies)[number])=>row.schemaname==='public'&&lanePolicies.some(policy=>policy.table===row.tablename&&policy.name===row.policyname);
  for(const [index,policy] of lanePolicies.entries()){
   const [row]=afterPerformancePrivileges.policies.filter(candidate=>candidate.schemaname==='public'&&candidate.tablename===policy.table&&candidate.policyname===policy.name);
   expect(row,policy.name).toMatchObject({permissive:'PERMISSIVE',roles:'{public}',cmd:policy.cmd,qual:laneRendered[index].qual,with_check:laneRendered[index].with_check});
  }
  const isClaimPolicy=(row:(typeof beforePerformancePrivileges.policies)[number])=>row.schemaname==='public'&&row.tablename==='claim_request'&&row.policyname==='claim_request_rls';
  expect(beforePerformancePrivileges.policies.find(isClaimPolicy)?.qual).toBe(expectedClaimQuals[0]);
  expect(afterPerformancePrivileges.policies.find(isClaimPolicy)?.qual).toBe(expectedClaimQuals[1]);
  // Independently pin the complete Employment authority graph on BOTH sides of
  // 3001. Only the two positive membership terms change representation; the
  // outer/inner tenant and void guards, Bank CASE and partner arms stay exact.
  const expectedEmploymentQuals=await storage.client.begin(async tx=>{
   const memberships=[
    'id=any((select app.visible_employment_ids())::uuid[])',
    'id in(select unnest((select app.visible_employment_ids())))',
   ],qualifiers:string[]=[];
   // The third shape is 5054's reviewed rewrite of the 3001 policy: the point-read arm also answers for a payroll
   // partner (app.can_admin_payroll_for), which the original predicate already admitted.
   const shapes:[string,string][]=[[memberships[0],'app.is_admin_for(company_id)'],[memberships[1],'app.is_admin_for(company_id)'],
    [memberships[1],'(app.is_admin_for(company_id) or app.can_admin_payroll_for(company_id))']];
   // The fourth is 7240's: the company questions once per statement and the relationship reader (same rows).
   const companyArm='company_id=any((select app.employment_read_companies())::uuid[]) or id in(select unnest((select app.access_visible_employment_ids())))';
   for(const [membership,administratorArm,arms] of [...shapes.map(([m,a])=>[m,a,null] as [string,string,string|null]),
    [memberships[1],'(app.is_admin_for(company_id) or app.can_admin_payroll_for(company_id))',companyArm] as [string,string,string|null]]){
    const inherited=arms?`(voided_at is null) and ((tenant_id=app.current_tenant_id()) and (${arms}))`:`(voided_at is null) and ((tenant_id=app.current_tenant_id()) and ((${membership}) or app.can_admin_payroll_for(company_id) or app.can_admin_perfcomp_for(company_id)))`;
    const expression=`(voided_at is null) and (tenant_id=app.current_tenant_id()) and case
     when (select current_setting('app.bank_import_point_read',true))='on'
     then case when ${administratorArm} then true else (${inherited}) end
     else (${inherited}) end`;
    await tx.unsafe('create policy performance_expected_employment_membership on public.employment for select to ai_hr_app using ('+expression+')');
    const [row]=await tx<{qual:string}[]>`select qual from pg_policies where schemaname='public' and tablename='employment' and policyname='performance_expected_employment_membership'`;
    qualifiers.push(row.qual);await tx.unsafe('drop policy performance_expected_employment_membership on public.employment');
   }
   return qualifiers;
  });
  const isEmploymentPolicy=(row:(typeof beforePerformancePrivileges.policies)[number])=>row.schemaname==='public'&&row.tablename==='employment'&&row.policyname==='employment_rls';
  const beforeEmployment=beforePerformancePrivileges.policies.find(isEmploymentPolicy),afterEmployment=afterPerformancePrivileges.policies.find(isEmploymentPolicy);
  expect(beforeEmployment?.qual).toBe(expectedEmploymentQuals[0]);
  // 7245 restored the 5054 text after 7240 had restated it (expectedEmploymentQuals[3]), so the installed policy is [2].
  expect(afterEmployment?.qual).toBe(expectedEmploymentQuals[2]);
  expect(expectedEmploymentQuals[3]).not.toBe(expectedEmploymentQuals[2]);
  const wrappedMembership='(id IN ( SELECT unnest(( SELECT app.visible_employment_ids() AS visible_employment_ids)) AS unnest))';
  expect(afterEmployment?.qual?.split(wrappedMembership)).toHaveLength(3);
  // 7240 also replaced person_rls USING with the same predicate in once-per-statement form; everything else is unchanged.
  const expectedPersonQuals=await storage.client.begin(async tx=>{
   const out:string[]=[];
   for(const expression of [
    `(voided_at is null) and ((tenant_id=app.current_tenant_id()) and (((select app.is_admin()) or (id=any((select app.visible_person_ids())::uuid[]))) or (exists(select 1 from employment e where e.person_id=person.id and e.tenant_id=app.current_tenant_id() and (app.can_admin_payroll_for(e.company_id) or app.can_admin_perfcomp_for(e.company_id))))))`,
    `(voided_at is null) and ((tenant_id=app.current_tenant_id()) and ((select app.is_admin()) or (id in(select unnest((select app.access_visible_person_ids())))) or (exists(select 1 from employment e where e.person_id=person.id and e.tenant_id=app.current_tenant_id() and e.company_id=any((select app.employment_partner_companies())::uuid[])))))`,
    // 10360 (board 0bf0b3f9 D3): the administrator arm scoped to the group administrator, or a company-scoped administrator
    // for persons with no employment (the rest of their people pass the visible-person set).
    `(voided_at is null) and ((tenant_id=app.current_tenant_id()) and ((((select app.is_group_admin()) or ((select app.is_admin()) and not (id in (select unnest((select app.employed_person_ids())))))) or (id=any((select app.visible_person_ids())::uuid[]))) or (exists(select 1 from employment e where e.person_id=person.id and e.tenant_id=app.current_tenant_id() and (app.can_admin_payroll_for(e.company_id) or app.can_admin_perfcomp_for(e.company_id))))))`]){
    await tx.unsafe('create policy performance_expected_person on public.person for select to ai_hr_app using ('+expression+')');
    const [row]=await tx<{qual:string}[]>`select qual from pg_policies where schemaname='public' and tablename='person' and policyname='performance_expected_person'`;
    out.push(row.qual);await tx.unsafe('drop policy performance_expected_person on public.person');
   }
   return out;
  });
  const isPersonPolicy=(row:(typeof beforePerformancePrivileges.policies)[number])=>row.schemaname==='public'&&row.tablename==='person'&&row.policyname==='person_rls';
  const beforePerson=beforePerformancePrivileges.policies.find(isPersonPolicy),afterPerson=afterPerformancePrivileges.policies.find(isPersonPolicy);
  expect(beforePerson?.qual).toBe(expectedPersonQuals[0]);
  // 7245 restored the 0676 text after 7240's restatement (expectedPersonQuals[1]); 10360 then scoped its administrator
  // arm (expectedPersonQuals[2]). Nothing else of the policy changed.
  expect(afterPerson?.qual).toBe(expectedPersonQuals[2]);
  // 10380 then scoped its WITH CHECK the same way (asserted with the other 10380 rules below).
  expect(afterPerson?.with_check).toContain('app.is_group_admin()');
  expect({...afterPerson,qual:expectedPersonQuals[0],with_check:beforePerson?.with_check}).toEqual(beforePerson);
  // 7280 replaced only the per-row delegation term of five leave read policies with the once-per-statement set.
  const delegatedLeavePolicies=['leave_request_rls','leave_approval_step_rls','leave_request_date_rls','replacement_leave_request_rls','replacement_leave_request_date_rls'];
  const isDelegatedLeavePolicy=(row:(typeof beforePerformancePrivileges.policies)[number])=>row.schemaname==='public'&&delegatedLeavePolicies.includes(String(row.policyname));
  const beforeDelegated=new Map(beforePerformancePrivileges.policies.filter(isDelegatedLeavePolicy).map(row=>[String(row.policyname),row]));
  expect([...beforeDelegated.keys()].sort()).toEqual([...delegatedLeavePolicies].sort());
  for(const row of afterPerformancePrivileges.policies.filter(isDelegatedLeavePolicy)){
   const before=beforeDelegated.get(String(row.policyname))!,m=String(before.qual).match(/app\.can_decide_via_delegation\(([a-z_]+)\)/);
   expect(m,String(row.policyname)).toBeTruthy();
   expect(row.qual).toBe(String(before.qual).replace(m![0],`app.delegated_decision_includes(${m![1]}, ( SELECT app.delegated_decision_employment_ids() AS delegated_decision_employment_ids))`));
   expect({...row,qual:before.qual}).toEqual(before);
  }
  expect(beforeEmployment).toMatchObject({permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'ALL',with_check:'((tenant_id = app.current_tenant_id()) AND app.is_admin_for(company_id))'});
  expect({...afterEmployment,qual:expectedEmploymentQuals[0]}).toEqual(beforeEmployment);
  // Independently parse the one reviewed Assignment transition from 3102. The
  // same complete tenant/WITH CHECK/role/command metadata must survive replay.
  const expectedAssignmentQuals=await storage.client.begin(async tx=>{
   const expressions=[
    'tenant_id=app.current_tenant_id() and employment_id=any((select app.visible_employment_ids())::uuid[])',
    'tenant_id=app.current_tenant_id() and employment_id in(select unnest((select app.visible_employment_ids())))',
   ],qualifiers:string[]=[];
   for(const expression of expressions){
    await tx.unsafe('create policy performance_expected_assignment_membership on public.assignment for select to ai_hr_app using ('+expression+')');
    const [row]=await tx<{qual:string}[]>`select qual from pg_policies where schemaname='public' and tablename='assignment' and policyname='performance_expected_assignment_membership'`;
    qualifiers.push(row.qual);await tx.unsafe('drop policy performance_expected_assignment_membership on public.assignment');
   }
   return qualifiers;
  });
  const isAssignmentPolicy=(row:(typeof beforePerformancePrivileges.policies)[number])=>row.schemaname==='public'&&row.tablename==='assignment'&&row.policyname==='assignment_rls';
  const beforeAssignment=beforePerformancePrivileges.policies.find(isAssignmentPolicy),afterAssignment=afterPerformancePrivileges.policies.find(isAssignmentPolicy);
  expect(beforeAssignment?.qual).toBe(expectedAssignmentQuals[0]);expect(afterAssignment?.qual).toBe(expectedAssignmentQuals[1]);
  const assignmentMembership='(employment_id IN ( SELECT unnest(( SELECT app.visible_employment_ids() AS visible_employment_ids)) AS unnest))';
  expect(afterAssignment?.qual?.split(assignmentMembership)).toHaveLength(2);
  expect(beforeAssignment).toMatchObject({permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'ALL',with_check:'((tenant_id = app.current_tenant_id()) AND app.can_admin_employment(employment_id))'});
  expect({...afterAssignment,qual:expectedAssignmentQuals[0]}).toEqual(beforeAssignment);
  // Inspect the new receipt table separately, then compare every pre-existing ACL and policy.
  const receiptTable='notification_event_processing';
  const receiptRelation=afterPerformancePrivileges.relations.find(row=>row.rel===receiptTable);
  expect(receiptRelation).toMatchObject({rls:true,force:false});
  const receiptColumns=afterPerformancePrivileges.columns.filter(row=>row.rel===receiptTable);
  expect(receiptColumns.map(row=>row.col)).toEqual(['disposition','processed_at']);
  const receiptPolicies=afterPerformancePrivileges.policies.filter(row=>row.schemaname==='public'&&row.tablename===receiptTable);
  expect(receiptPolicies.map(({policyname,cmd})=>({policyname,cmd}))).toEqual([
   {policyname:'notification_event_processing_complete',cmd:'UPDATE'},
   {policyname:'notification_event_processing_read',cmd:'SELECT'},
  ]);
  expect(await storage.client`select
   has_table_privilege('ai_hr_app','public.notification_event_processing','SELECT') as can_read,
   has_table_privilege('ai_hr_app','public.notification_event_processing','UPDATE') as can_update_all,
   has_table_privilege('ai_hr_app','public.notification_event_processing','INSERT') as can_insert,
   has_table_privilege('ai_hr_app','public.notification_event_processing','DELETE') as can_delete,
   has_column_privilege('ai_hr_app','public.notification_event_processing','disposition','UPDATE') as can_complete,
   has_column_privilege('ai_hr_app','public.notification_event_processing','processed_at','UPDATE') as can_stamp`)
   .toEqual([{can_read:true,can_update_all:false,can_insert:false,can_delete:false,can_complete:true,can_stamp:true}]);
  // 4342 removes only the table-level clock SELECT, replacing it with seven operational columns.
  const beforeClockTable=beforePerformancePrivileges.relations.find(row=>row.rel===clockTable);
  expect(beforeClockTable).toMatchObject({rls:true,force:true});
  expect(await clockTableAcl()).toEqual(beforeClockTableAcl.filter(row=>!clockSelectRevoked(row)));
  const clockReadColumns=['company_id','effective_from','id','ordinal','policy','reason','rule_id','tenant_id'];
  expect(beforePerformancePrivileges.columns.filter(row=>row.rel===clockTable)).toEqual([]);
  expect(afterPerformancePrivileges.columns.filter(row=>row.rel===clockTable).map(row=>row.col)).toEqual(clockReadColumns);
  const clockReads=await storage.client`select a.attname::text as col,
   has_column_privilege('ai_hr_app',a.attrelid,a.attnum,'SELECT') as allowed
   from pg_attribute a where a.attrelid='public.attendance_clock_policy_revision'::regclass
   and a.attnum>0 and not a.attisdropped order by 1`;
  expect(clockReads.filter(row=>row.allowed).map(row=>row.col)).toEqual(clockReadColumns);
  expect(clockReads.filter(row=>!row.allowed).map(row=>row.col)).toEqual(['created_at','created_by_user_id']);
  const clockAuditPolicy=(row:(typeof beforePerformancePrivileges.policies)[number])=>row.schemaname==='public'
   &&row.tablename==='domain_event'&&row.policyname==='attendance_clock_policy_audit_read';
  expect(beforePerformancePrivileges.policies.find(clockAuditPolicy)).toBeUndefined();
  expect(afterPerformancePrivileges.policies.find(clockAuditPolicy)).toMatchObject({
   permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'SELECT',with_check:null,
   qual:expect.stringContaining('attendance-rule.clock-policy.scheduled'),
  });
  // The audit-chain commit seal's private queue tables: RLS on with no policy, and no grant to any client role.
  const sealTables=['app.domain_event_chain_pending','app.domain_event_chain_seal'];
  for(const rel of sealTables){
   const row=afterPerformancePrivileges.relations.find(candidate=>candidate.rel===rel);
   expect(row,rel).toMatchObject({rls:true,force:false});
   expect(String(row?.acl??''),rel).not.toMatch(/(^|[{,])(ai_hr_app)?=/);
   expect(afterPerformancePrivileges.policies.filter(policy=>'app.'+policy.tablename===rel)).toEqual([]);
  }
  // The combined release block (5000-5090): every relation, column grant and policy it adds, reviewed here and then
  // left out of the comparison of pre-existing privileges below. The owner role's name is normalised.
  const ownerAcl=(acl:string|null)=>acl===null?null:acl.split(ownerRole).join('OWNER');
  const digest=(text:string|null)=>text===null?null:createHash('md5').update(text).digest('hex');
  const combinedRelations:Record<string,{rls:boolean;force:boolean;acl:string|null}>={
   // Movement5774: only native routing maintenance writes; history is forced-RLS and never deletable by app.
   'employment_payment_method_history':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   // Board window 4 (5124): stored Preview Assignment snapshots, append-only and forced RLS.
   'attendance_workflow_preview':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // daa76ed4 (5141): immutable escalation history, read-only to the application role.
   'attendance_workflow_escalation':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   // 5144: owner-only window key and spent-transaction record.
   'app.attendance_final_window_key':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.attendance_final_window_spent':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.access_administrator_assert_pending':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.access_administrator_guard':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.access_capability_publication':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.access_capability_tenant_publication':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.bulk_job_seal':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.bulk_job_step_seal':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.import_attempt_release':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.leave_stage_release':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.movement_revert_capture':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'app.movement_revert_capture_seq_seq':{rls:false,force:false,acl:null},
   'app.movement_revert_job_outcome':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'app.payroll_history_stage':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.payroll_history_staged_row':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.system_label_import_release':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'bulk_job':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'bulk_job_kind':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'bulk_job_step':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'bulk_job_worker':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'payroll_run_group':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // Background AI Formula Generator (5130): one row per login, forced RLS; the app role reads and deletes (own finished
   // and the tenant's expired rows) and writes only the listed columns below.
   'pay_formula_ai_draft_job':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=rd/OWNER}'},
  };
  const combinedColumns=[
   // 5130: INSERT of the admission columns, UPDATE of the outcome columns; tenant_id and user_id are never updated.
   {rel:'pay_formula_ai_draft_job',col:'deadline_at',acl:'{ai_hr_app=aw/OWNER}'},
   {rel:'pay_formula_ai_draft_job',col:'expires_at',acl:'{ai_hr_app=aw/OWNER}'},
   {rel:'pay_formula_ai_draft_job',col:'finished_at',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'pay_formula_ai_draft_job',col:'id',acl:'{ai_hr_app=aw/OWNER}'},
   {rel:'pay_formula_ai_draft_job',col:'reason',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'pay_formula_ai_draft_job',col:'requirement_digest',acl:'{ai_hr_app=aw/OWNER}'},
   {rel:'pay_formula_ai_draft_job',col:'result',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'pay_formula_ai_draft_job',col:'started_at',acl:'{ai_hr_app=aw/OWNER}'},
   {rel:'pay_formula_ai_draft_job',col:'state',acl:'{ai_hr_app=aw/OWNER}'},
   {rel:'pay_formula_ai_draft_job',col:'tenant_id',acl:'{ai_hr_app=a/OWNER}'},
   {rel:'pay_formula_ai_draft_job',col:'timeout_ms',acl:'{ai_hr_app=aw/OWNER}'},
   {rel:'pay_formula_ai_draft_job',col:'user_id',acl:'{ai_hr_app=a/OWNER}'},
   {rel:'payroll_run_group',col:'ended_at',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'payroll_run_group',col:'event_id',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'payroll_run_group',col:'outcomes',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'payroll_run_group',col:'result',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'payroll_run_group',col:'sealed_at',acl:'{ai_hr_app=w/OWNER}'},
  ];
  type PolicyWitness={schemaname:string;tablename:string;policyname:string;permissive:string;roles:string;cmd:string;qual:string|null;with_check:string|null};
  // Parse independently reviewed expressions on the real table, exactly as the Claim control above.
  // These temporary comparison policies are removed in this owned disposable database transaction.
  const methodPolicies=await storage.client.begin(async tx=>{
   const names=['movement_expected_method_owner','movement_expected_method_read','movement_expected_method_write'];
   await tx.unsafe("create policy movement_expected_method_owner on public.employment_payment_method_history for all using(current_user<>'ai_hr_app') with check(current_user<>'ai_hr_app')");
   await tx.unsafe("create policy movement_expected_method_read on public.employment_payment_method_history for select using(tenant_id=app.current_tenant_id() and (app.can_admin_employment(employment_id) or exists(select 1 from public.employment e where e.id=employment_id and app.is_self_person(e.person_id))))");
   await tx.unsafe("create policy movement_expected_method_write on public.employment_payment_method_history for all using(tenant_id=app.current_tenant_id() and app.can_admin_employment(employment_id) and app.access_workforce_employment(employment_id,'workforce.maintain')) with check(tenant_id=app.current_tenant_id() and app.can_admin_employment(employment_id) and app.access_workforce_employment(employment_id,'workforce.maintain'))");
   const rows=await tx<PolicyWitness[]>`select schemaname,tablename,replace(policyname,'movement_expected_method_','employment_payment_method_history_') as policyname,permissive,roles::text,cmd,md5(qual) as qual,md5(with_check) as with_check from pg_policies where schemaname='public' and tablename='employment_payment_method_history' and policyname=any(${names}::text[]) order by policyname`;
   expect(rows).toHaveLength(3);
   for(const name of names)await tx.unsafe('drop policy '+name+' on public.employment_payment_method_history');
   return rows;
  });
  const combinedPolicies:PolicyWitness[]=[
   {schemaname:'app',tablename:'movement_revert_capture',policyname:'movement_revert_capture_own_transaction',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'896d23c477ff98ba03c5f769806872cb',with_check:null},
   {schemaname:'app',tablename:'movement_revert_job_outcome',policyname:'movement_revert_job_outcome_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'dd91406dbf38ec27c75ca3c02598b2ad',with_check:null},
   {schemaname:'app',tablename:'movement_revert_job_outcome',policyname:'movement_revert_job_outcome_record',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'96504ac7df85a38ba60b8d60fb88d6e4'},
   {schemaname:'public',tablename:'assignment',policyname:'assignment_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'0f9dd65355006232e921e629437f17ed',with_check:null},
   {schemaname:'public',tablename:'attendance_workflow_preview',policyname:'attendance_workflow_preview_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'cdc05808fee3cfb686b795e84e860d62'},
   {schemaname:'public',tablename:'attendance_workflow_preview',policyname:'attendance_workflow_preview_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'5be0ee6aeebbaa48781aed226acba9e1',with_check:null},
   {schemaname:'public',tablename:'bulk_job',policyname:'bulk_job_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'854f996ebf0fabb3d26bab47074b4367',with_check:null},
   {schemaname:'public',tablename:'bulk_job_step',policyname:'bulk_job_step_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'d7dd4940b61e35f349026181b8e2bf9f',with_check:null},
   {schemaname:'public',tablename:'business_unit',policyname:'business_unit_import_pending',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'compensation',policyname:'compensation_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'0f9dd65355006232e921e629437f17ed',with_check:null},
   {schemaname:'public',tablename:'cost_center',policyname:'cost_center_import_pending',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'department',policyname:'department_import_pending',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'domain_event',policyname:'domain_event_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'employee_dependent',policyname:'employee_dependent_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'e1e347cd1d2f41f260b72723cf6fcd03',with_check:null},
   {schemaname:'public',tablename:'employee_qualification',policyname:'employee_qualification_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'0f9dd65355006232e921e629437f17ed',with_check:null},
   {schemaname:'public',tablename:'employee_statutory_my',policyname:'employee_statutory_my_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'e1e347cd1d2f41f260b72723cf6fcd03',with_check:null},
   {schemaname:'public',tablename:'employment',policyname:'employment_import_pending',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'employment_cost_allocation_head',policyname:'employment_cost_allocation_head_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'0f9dd65355006232e921e629437f17ed',with_check:null},
   {schemaname:'public',tablename:'employment_tax_scheme_my',policyname:'employment_tax_scheme_my_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'0f9dd65355006232e921e629437f17ed',with_check:null},
   {schemaname:'public',tablename:'employment_tax_selection_my',policyname:'employment_tax_selection_my_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'0f9dd65355006232e921e629437f17ed',with_check:null},
   {schemaname:'public',tablename:'grade_group',policyname:'grade_group_import_pending',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'grade_group_member',policyname:'grade_group_member_import_pending',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'import_attempt_item',policyname:'import_attempt_item_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'0f9dd65355006232e921e629437f17ed',with_check:null},
   {schemaname:'public',tablename:'job_grade',policyname:'job_grade_import_pending',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'label_company_assignment',policyname:'label_company_assignment_import_pending',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'leave_ledger',policyname:'leave_ledger_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'0f9dd65355006232e921e629437f17ed',with_check:null},
   {schemaname:'public',tablename:'leave_ledger',policyname:'leave_ledger_stage_hidden',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'04ae78d4be9a45c73791e800606ae4f3',with_check:'750a56c287292289aa2796686ca07de0'},
   // 5130: own read/insert/update while the login's roles are current, own finished delete and the tenant's expired delete.
   {schemaname:'public',tablename:'pay_formula_ai_draft_job',policyname:'pay_formula_ai_draft_job_expired_delete',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'DELETE',qual:'15e7399f642d75240d8949db0ecdd901',with_check:null},
   {schemaname:'public',tablename:'pay_formula_ai_draft_job',policyname:'pay_formula_ai_draft_job_own_delete',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'DELETE',qual:'58d5af6b910eb37fd003f613bf15a31d',with_check:null},
   {schemaname:'public',tablename:'pay_formula_ai_draft_job',policyname:'pay_formula_ai_draft_job_own_insert',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'530d1680fe5109e2378b534d6786176d'},
   {schemaname:'public',tablename:'pay_formula_ai_draft_job',policyname:'pay_formula_ai_draft_job_own_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'1235e2cc02ad2a03cb64db43c0c2be39',with_check:null},
   {schemaname:'public',tablename:'pay_formula_ai_draft_job',policyname:'pay_formula_ai_draft_job_own_update',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'UPDATE',qual:'1235e2cc02ad2a03cb64db43c0c2be39',with_check:'1235e2cc02ad2a03cb64db43c0c2be39'},
   {schemaname:'public',tablename:'payroll_batch',policyname:'payroll_batch_history_stage',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'6ce658a1711835306c3e9cac03d44dda',with_check:null},
   {schemaname:'public',tablename:'payroll_history_import_record',policyname:'payroll_history_import_record_history_stage',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'b86f613f85d47351b877d5c302dd1f31',with_check:null},
   {schemaname:'public',tablename:'payroll_history_import_revision',policyname:'payroll_history_import_revision_history_stage',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'a9343f694013ea4b56643ee2bc1e5225',with_check:null},
   {schemaname:'public',tablename:'payroll_history_import_snapshot',policyname:'payroll_history_import_snapshot_history_stage',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'45e1516e5e1f89eceeac25aea6901daf',with_check:null},
   {schemaname:'public',tablename:'payroll_run_group',policyname:'payroll_run_group_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'ebf95bb6d330d9540e7de0753f0651e7'},
   {schemaname:'public',tablename:'payroll_run_group',policyname:'payroll_run_group_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ebf95bb6d330d9540e7de0753f0651e7',with_check:null},
   {schemaname:'public',tablename:'payroll_run_group',policyname:'payroll_run_group_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'ebf95bb6d330d9540e7de0753f0651e7',with_check:'ebf95bb6d330d9540e7de0753f0651e7'},
   {schemaname:'public',tablename:'payslip',policyname:'payslip_history_stage',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'be7965b44ae497db663f98fe9eb010be',with_check:null},
   {schemaname:'public',tablename:'person',policyname:'person_import_pending',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'person_emergency_contact',policyname:'person_emergency_contact_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'e1e347cd1d2f41f260b72723cf6fcd03',with_check:null},
   {schemaname:'public',tablename:'position',policyname:'position_import_pending',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'profile_option',policyname:'profile_option_import_pending',permissive:'RESTRICTIVE',roles:'{public}',cmd:'ALL',qual:'9e82774b0d29ab4d626e9af1fff8806d',with_check:null},
   {schemaname:'public',tablename:'reporting_line',policyname:'reporting_line_import_pending',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'b1326dc10537d8076dc330a56c78bb62',with_check:null},
  ];
  combinedPolicies.push(...methodPolicies);
  combinedPolicies.sort((a,b)=>a.schemaname.localeCompare(b.schemaname)||a.tablename.localeCompare(b.tablename)||a.policyname.localeCompare(b.policyname));
  const isCombinedRelation=(rel:string)=>Object.hasOwn(combinedRelations,rel);
  expect(Object.fromEntries(afterPerformancePrivileges.relations.filter(row=>isCombinedRelation(row.rel)).map(row=>[row.rel,{rls:row.rls,force:row.force,acl:ownerAcl(row.acl)}])))
   .toEqual(combinedRelations);
  expect(afterPerformancePrivileges.columns.filter(row=>isCombinedRelation(row.rel)).map(row=>({rel:row.rel,col:row.col,acl:ownerAcl(row.acl)}))).toEqual(combinedColumns);
  const isCombinedPolicy=(row:(typeof afterPerformancePrivileges.policies)[number])=>combinedPolicies.some(policy=>policy.schemaname===row.schemaname&&policy.tablename===row.tablename&&policy.policyname===row.policyname);
  expect(afterPerformancePrivileges.policies.filter(isCombinedPolicy).map(row=>({...row,qual:digest(row.qual),with_check:digest(row.with_check)}))).toEqual(combinedPolicies);
  for(const rel of Object.keys(combinedRelations))expect(beforePerformancePrivileges.relations.some(row=>row.rel===rel),rel).toBe(false);
  // Board release block 5400-5600 (12-13 November 2026, docs/MIGRATION-ALLOCATION.md): the seven new tables, the 66 row
  // policies it adds (5580's configuration-editor and owner policies and 5600's owner policies included) (qual/with_check as md5 digests, the migration owner written OWNER) and the one it retires
  // (5400 drops the second-person PAT confirmation policy). Nothing else in the privilege graph may change.
  // Explicit intended grants. The physical migration owner always retains its native ACL;
  // literal ai_hr_owner grants collapse into OWNER only when that is the actual owner role.
  const contractAcl=(literal:Record<string,readonly string[]|undefined>)=>{
   const grants=new Map<string,Set<string>>([['OWNER',new Set(['INSERT','SELECT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'])]]);
   for(const [grantee,privileges]of Object.entries(literal)){
    const role=grantee===ownerRole?'OWNER':grantee;
    if(!privileges?.length)continue;
    const merged=grants.get(role)??new Set<string>();for(const privilege of privileges)merged.add(privilege);grants.set(role,merged);
   }
   const codes=[['INSERT','a'],['SELECT','r'],['UPDATE','w'],['DELETE','d'],['TRUNCATE','D'],['REFERENCES','x'],['TRIGGER','t']];
   return '{'+[...grants].map(([role,privileges])=>role+'='+codes.filter(([privilege])=>privileges.has(privilege!)).map(([,code])=>code).join('')+'/OWNER').join(',')+'}';
  };
  const contractRelations=Object.fromEntries(contractIntent.tablesAdded.map(table=>[table.table.replace(/^public\./,''),{rls:table.rls,force:table.force,acl:contractAcl(table.explicitRolePrivileges)}]));
  const boardRelations:Record<string,{rls:boolean;force:boolean;acl:string|null}>={
   // Actor-only test receipts remain owner-only and forced-RLS.
   'resignation_communication_test':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   // Resignation9991: salary-sensitive state and uploaded receipts are forced-RLS; HMAC material stays owner-only.
   'resignation_journey':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'resignation_journey_number_seq':{rls:false,force:false,acl:null},
   'resignation_journey_file':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'app.resignation_runtime_verifier':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.resignation_runtime_state':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.resignation_notification_receipt':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   ...contractRelations,
   'automation_run':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   // Probation reshape (5740, 5741, 5743; 16 November 2026): four append-only tables, read-only to the application.
   'automation_email_template_version':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   // 5754: queued workflow email, owner only (the application writes through app.automation_email_queue).
   'automation_email_delivery':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   // 5757: moved notify-only Probation workflow definitions, owner only (written through app.probation_workflow_move).
   'probation_workflow_move':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   // 5762: imported saved evaluation forms, owner only (written and read through the app.probation_form_import* functions).
   'probation_form_import':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'probation_access_role':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'probation_access_member':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'probation_access_rule':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'automation_routing_version':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'automation_workflow_version':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'personnel_posting':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   // 5742 (Probation settings scope): versions and company membership, read-only to the application.
   'probation_settings_scope_member':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'probation_settings_scope_version':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'lc_v9_email_hold':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'reward_config_change':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'reward_limit_version':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'reward_offcycle_year':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'reward_role_permission_request':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'reward_role_permission_version':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'reward_unit_limit_pin':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
  };
  const boardPolicyRow=(row:(typeof afterPerformancePrivileges.policies)[number])=>({...row,roles:ownerAcl(row.roles),qual:digest(row.qual),with_check:digest(row.with_check)});
  const boardPolicies=[
   {schemaname:'public',tablename:'automation_email_delivery',policyname:'automation_email_delivery_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'automation_email_template_version',policyname:'automation_email_template_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'automation_email_template_version',policyname:'automation_email_template_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'bac4a95592bbda57aed591f6db313641',with_check:null},
   {schemaname:'public',tablename:'automation_routing_version',policyname:'automation_routing_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'automation_routing_version',policyname:'automation_routing_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'f20caae34239109c303ca06035783833',with_check:null},
   {schemaname:'public',tablename:'automation_run',policyname:'automation_run_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'automation_run',policyname:'automation_run_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'e9cbf47fa5ad06022706718f7647f2b1',with_check:null},
   {schemaname:'public',tablename:'automation_workflow_version',policyname:'automation_workflow_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'automation_workflow_version',policyname:'automation_workflow_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'bac4a95592bbda57aed591f6db313641',with_check:null},
   {schemaname:'public',tablename:'company_registration_classification',policyname:'company_registration_config_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'SELECT',qual:'3f508ac9bab3a400ba652cdcbc225fec',with_check:null},
   {schemaname:'public',tablename:'job_architecture_catalogue_revision',policyname:'reward_config_architecture_catalogue',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'SELECT',qual:'dbbe81253dcbe78bcb5b57df467675ae',with_check:null},
   {schemaname:'public',tablename:'job_architecture_position_revision',policyname:'reward_config_architecture_position',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'SELECT',qual:'ee611118f080c3f4c23c582744c9e6fc',with_check:null},
   {schemaname:'public',tablename:'lc_v9_email_hold',policyname:'v9_email_hold_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'943f46d6c51979e6a3e15d49c833cfd3'},
   {schemaname:'public',tablename:'lc_v9_email_hold',policyname:'v9_email_hold_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'a891360032acbd07afa1f1c6e6c5be0a',with_check:null},
   {schemaname:'public',tablename:'lc_v9_email_hold',policyname:'v9_email_hold_release',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'943f46d6c51979e6a3e15d49c833cfd3',with_check:'63096f37cc862794aecf97d68e8a8239'},
   {schemaname:'public',tablename:'lc_v9_email_hold',policyname:'v9_email_hold_storage_owner',permissive:'PERMISSIVE',roles:'{OWNER}',cmd:'ALL',qual:'b326b5062b2f0e69046810717534cb09',with_check:'b326b5062b2f0e69046810717534cb09'},
   {schemaname:'public',tablename:'personnel_posting',policyname:'personnel_posting_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'personnel_posting',policyname:'personnel_posting_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'8b0333122d2e162cc1eff24b8b0fc365',with_check:null},
   {schemaname:'public',tablename:'probation_access_member',policyname:'probation_access_member_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'probation_access_role',policyname:'probation_access_role_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'probation_access_rule',policyname:'probation_access_rule_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'probation_form_import',policyname:'probation_form_import_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'probation_settings_scope_member',policyname:'probation_settings_scope_member_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'probation_settings_scope_member',policyname:'probation_settings_scope_member_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'782ac6da7f7880201b39db019eaaac01',with_check:null},
   {schemaname:'public',tablename:'probation_settings_scope_version',policyname:'probation_settings_scope_version_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'probation_settings_scope_version',policyname:'probation_settings_scope_version_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'782ac6da7f7880201b39db019eaaac01',with_check:null},
   {schemaname:'public',tablename:'probation_workflow_move',policyname:'probation_workflow_move_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'c380ea6ec96fb7e23eb0498d6d773a76',with_check:'c380ea6ec96fb7e23eb0498d6d773a76'},
   {schemaname:'public',tablename:'reward_config_change',policyname:'reward_config_change_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'59492f3697ba1af7263dfebcdb7c1b78',with_check:'59492f3697ba1af7263dfebcdb7c1b78'},
   {schemaname:'public',tablename:'reward_config_change',policyname:'reward_config_change_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'af03ab3775653991adf37d0a61984a02',with_check:null},
   {schemaname:'public',tablename:'reward_governance',policyname:'reward_pat_draft_governance_config_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'042db60115c525438a1583b0609fcebb',with_check:'042db60115c525438a1583b0609fcebb'},
   {schemaname:'public',tablename:'reward_governance_history',policyname:'reward_pat_draft_history_config_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'INSERT',qual:null,with_check:'7c64acb97dde9a40d6fd64b947f0878f'},
   {schemaname:'public',tablename:'reward_governance_public',policyname:'reward_pat_draft_public_config_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'1692d9ff59891005626ffc283881c409',with_check:'1692d9ff59891005626ffc283881c409'},
   {schemaname:'public',tablename:'reward_library',policyname:'reward_library_config_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'460d9edc04eb8b288e570b264338be1b'},
   {schemaname:'public',tablename:'reward_library',policyname:'reward_library_config_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c5be2466a772025245f339de977e091f',with_check:null},
   {schemaname:'public',tablename:'reward_library',policyname:'reward_library_role_level_insert',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'3db9f2711a716af4114c1d2de6f36690'},
   {schemaname:'public',tablename:'reward_library',policyname:'reward_library_role_level_read',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'9e5d27cf872cd899d911a7f32e4cc4af',with_check:null},
   {schemaname:'public',tablename:'reward_library',policyname:'reward_library_role_level_update',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'UPDATE',qual:'3db9f2711a716af4114c1d2de6f36690',with_check:'3db9f2711a716af4114c1d2de6f36690'},
   {schemaname:'public',tablename:'reward_library_revision_audit',policyname:'reward_library_revision_audit_config_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'INSERT',qual:null,with_check:'9b373c82902eef1a24a76bf152720190'},
   {schemaname:'public',tablename:'reward_library_revision_audit',policyname:'reward_library_revision_audit_config_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'c5be2466a772025245f339de977e091f',with_check:null},
   {schemaname:'public',tablename:'reward_library_version',policyname:'reward_library_version_config_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'86e428b683b8e16ae531f0b2b6fe0506'},
   {schemaname:'public',tablename:'reward_library_version',policyname:'reward_library_version_config_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c5be2466a772025245f339de977e091f',with_check:null},
   {schemaname:'public',tablename:'reward_library_version',policyname:'reward_library_version_config_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'fa548c9c50304e48374aeb96778cc3b3',with_check:'3e6d9aa831224badb17f27d760458c1c'},
   {schemaname:'public',tablename:'reward_library_version',policyname:'reward_library_version_role_level_insert',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'19469ece367ce5db1b948c904a930afe'},
   {schemaname:'public',tablename:'reward_library_version',policyname:'reward_library_version_role_level_read',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'3dd971f5ee9fd9894fcddae5d59219d7',with_check:null},
   {schemaname:'public',tablename:'reward_library_version',policyname:'reward_library_version_role_level_update',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'UPDATE',qual:'19469ece367ce5db1b948c904a930afe',with_check:'19469ece367ce5db1b948c904a930afe'},
   {schemaname:'public',tablename:'reward_limit_version',policyname:'reward_limit_version_insert',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'dc8abe21091318ab10c2bbd508ce87f7'},
   {schemaname:'public',tablename:'reward_limit_version',policyname:'reward_limit_version_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'59492f3697ba1af7263dfebcdb7c1b78',with_check:'59492f3697ba1af7263dfebcdb7c1b78'},
   {schemaname:'public',tablename:'reward_limit_version',policyname:'reward_limit_version_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'f793da3071cf53b7718d88009b667c30',with_check:null},
   {schemaname:'public',tablename:'reward_offcycle_year',policyname:'reward_offcycle_year_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'59492f3697ba1af7263dfebcdb7c1b78',with_check:'59492f3697ba1af7263dfebcdb7c1b78'},
   {schemaname:'public',tablename:'reward_offcycle_year',policyname:'reward_offcycle_year_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'59492f3697ba1af7263dfebcdb7c1b78',with_check:null},
   {schemaname:'public',tablename:'reward_pat_basis',policyname:'reward_pat_basis_config_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'75e09c69c00173db53bdde71101b1450',with_check:'75e09c69c00173db53bdde71101b1450'},
   {schemaname:'public',tablename:'reward_pat_version',policyname:'reward_pat_config_edit',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'e8664043d4e71aa72cda090b8d7579ea',with_check:'0a9ee63b1a7f167a8d2cc559dc366c48'},
   {schemaname:'public',tablename:'reward_pat_version',policyname:'reward_pat_config_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'c477309fc5ff423e0050998366955f1c'},
   {schemaname:'public',tablename:'reward_pat_version',policyname:'reward_pat_config_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'3f508ac9bab3a400ba652cdcbc225fec',with_check:null},
   {schemaname:'public',tablename:'reward_pat_version',policyname:'reward_pat_edit',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'4a6390221289b7a5b68ed462f1ae654d',with_check:'6e4e6815b3f76a0a02dfc631d884d4a6'},
   {schemaname:'public',tablename:'reward_pat_version',policyname:'reward_pat_role_level_insert',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'fb82f1d410f5a0cc23172d46a47934b4'},
   {schemaname:'public',tablename:'reward_pat_version',policyname:'reward_pat_role_level_update',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'UPDATE',qual:'fb82f1d410f5a0cc23172d46a47934b4',with_check:'fb82f1d410f5a0cc23172d46a47934b4'},
   {schemaname:'public',tablename:'reward_plan_company',policyname:'reward_plan_company_config_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'SELECT',qual:'d4bfed513a5dca90ee295d81659abce9',with_check:null},
   {schemaname:'public',tablename:'reward_plan_setup',policyname:'reward_plan_setup_role_level_insert',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'eb77a6877e57fb4ed5e1105c04f429d8'},
   {schemaname:'public',tablename:'reward_plan_setup',policyname:'reward_plan_setup_role_level_update',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'UPDATE',qual:'eb77a6877e57fb4ed5e1105c04f429d8',with_check:'eb77a6877e57fb4ed5e1105c04f429d8'},
   {schemaname:'public',tablename:'reward_role_permission',policyname:'reward_role_permission_immediate_write',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'ALL',qual:'936f1d956dcd8547eb9e662eee9f286c',with_check:'6f8317317731342637ca575bdd15bda7'},
   {schemaname:'public',tablename:'reward_role_permission',policyname:'reward_role_permission_not_own_delete',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'DELETE',qual:'5160b252615da4b17341fc336d0cabd4',with_check:null},
   {schemaname:'public',tablename:'reward_role_permission',policyname:'reward_role_permission_not_own_insert',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'5160b252615da4b17341fc336d0cabd4'},
   {schemaname:'public',tablename:'reward_role_permission',policyname:'reward_role_permission_not_own_update',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'UPDATE',qual:'5160b252615da4b17341fc336d0cabd4',with_check:'5160b252615da4b17341fc336d0cabd4'},
   {schemaname:'public',tablename:'reward_role_permission_request',policyname:'reward_role_permission_request_decide',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'UPDATE',qual:'1829518e556fb0c57877c207e96d879c',with_check:'353ed469b3fc79962a302ab434cd15cf'},
   {schemaname:'public',tablename:'reward_role_permission_request',policyname:'reward_role_permission_request_insert',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'4efd5fd19e4d4b5eca40d71dbbb1db47'},
   {schemaname:'public',tablename:'reward_role_permission_request',policyname:'reward_role_permission_request_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'59492f3697ba1af7263dfebcdb7c1b78',with_check:'59492f3697ba1af7263dfebcdb7c1b78'},
   {schemaname:'public',tablename:'reward_role_permission_request',policyname:'reward_role_permission_request_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'6b7e9d58809ee4629186960da8e36764',with_check:null},
   {schemaname:'public',tablename:'reward_role_permission_request',policyname:'reward_view_as_insert',permissive:'RESTRICTIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'64d386c9dfb279b22c2b1b0801e4fe32'},
   {schemaname:'public',tablename:'reward_role_permission_request',policyname:'reward_view_as_update',permissive:'RESTRICTIVE',roles:'{public}',cmd:'UPDATE',qual:'64d386c9dfb279b22c2b1b0801e4fe32',with_check:'64d386c9dfb279b22c2b1b0801e4fe32'},
   {schemaname:'public',tablename:'reward_role_permission_version',policyname:'reward_role_permission_version_insert',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'c0dcbcb0a01de2cf0e3b99d7cf3893c8'},
   {schemaname:'public',tablename:'reward_role_permission_version',policyname:'reward_role_permission_version_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'59492f3697ba1af7263dfebcdb7c1b78',with_check:'59492f3697ba1af7263dfebcdb7c1b78'},
   {schemaname:'public',tablename:'reward_role_permission_version',policyname:'reward_role_permission_version_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'6b7e9d58809ee4629186960da8e36764',with_check:null},
   {schemaname:'public',tablename:'reward_role_permission_version',policyname:'reward_view_as_insert',permissive:'RESTRICTIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'64d386c9dfb279b22c2b1b0801e4fe32'},
   // 8080 (44c00a5d) restates these six: the full set-up delegate's own review passes, otherwise the 5520 role levels.
   {schemaname:'public',tablename:'reward_senior_award',policyname:'reward_senior_award_role_level_delete',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'DELETE',qual:'53471e02e059435ea9dafe1fd24af9ce',with_check:null},
   {schemaname:'public',tablename:'reward_senior_award',policyname:'reward_senior_award_role_level_insert',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'53471e02e059435ea9dafe1fd24af9ce'},
   {schemaname:'public',tablename:'reward_senior_award',policyname:'reward_senior_award_role_level_read',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'6d419b1a27441a0ffee1973a5755c3af',with_check:null},
   {schemaname:'public',tablename:'reward_senior_award',policyname:'reward_senior_award_role_level_update',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'UPDATE',qual:'53471e02e059435ea9dafe1fd24af9ce',with_check:'53471e02e059435ea9dafe1fd24af9ce'},
   {schemaname:'public',tablename:'reward_senior_evidence',policyname:'reward_senior_evidence_role_level_insert',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'INSERT',qual:null,with_check:'53471e02e059435ea9dafe1fd24af9ce'},
   {schemaname:'public',tablename:'reward_senior_evidence',policyname:'reward_senior_evidence_role_level_read',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'6d419b1a27441a0ffee1973a5755c3af',with_check:null},
   {schemaname:'public',tablename:'reward_setup_grant',policyname:'reward_setup_grant_config_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'SELECT',qual:'194cbd7d3fd11cfc049653fe38684a49',with_check:null},
   {schemaname:'public',tablename:'reward_snapshot_comp_movement',policyname:'reward_config_snapshot_pay_change',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'SELECT',qual:'43dace533fb958e7731144fd5d2a99ee',with_check:null},
   {schemaname:'public',tablename:'reward_unit_limit_pin',policyname:'reward_unit_limit_pin_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'59492f3697ba1af7263dfebcdb7c1b78',with_check:'59492f3697ba1af7263dfebcdb7c1b78'},
   {schemaname:'public',tablename:'reward_unit_limit_pin',policyname:'reward_unit_limit_pin_read',permissive:'PERMISSIVE',roles:'{ai_hr_app}',cmd:'SELECT',qual:'f793da3071cf53b7718d88009b667c30',with_check:null},
   {schemaname:'public',tablename:'reward_unit_setup',policyname:'reward_unit_setup_pat_config_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'ALL',qual:'f11a21eee98956088c3be9e2f59ebb19',with_check:'f11a21eee98956088c3be9e2f59ebb19'},
   {schemaname:'public',tablename:'reward_uploaded_award',policyname:'reward_uploaded_award_config_owner',permissive:'PERMISSIVE',roles:'{ai_hr_owner}',cmd:'SELECT',qual:'4094f5ce20f217ddbff264f02f20fd45',with_check:null},
  ];
  // 5802 intentionally replaces only the two shared definition read predicates.
  // Parse reviewed literal SQL independently; observed policy rows never define expected access.
  const sharedDefinitionReadPolicies=[
   {table:'automation_email_template_version',name:'automation_email_template_read',using:"tenant_id=app.current_tenant_id() AND app.automation_can_manage(module,'templates')"},
   {table:'automation_workflow_version',name:'automation_workflow_read',using:"tenant_id=app.current_tenant_id() AND app.automation_can_manage(module,'workflows')"},
  ];
  const sharedDefinitionReadQuals=await storage.client.begin(async tx=>{
   const parsed:(string|null)[]=[];
   for(const policy of sharedDefinitionReadPolicies){
    await tx.unsafe('create policy upgrade_expected_shared_definition_read on public.'+policy.table+' for select to ai_hr_app using ('+policy.using+')');
    const [row]=await tx<{qual:string|null}[]>`select qual from pg_policies where schemaname='public' and tablename=${policy.table} and policyname='upgrade_expected_shared_definition_read'`;
    parsed.push(row.qual);
    await tx.unsafe('drop policy upgrade_expected_shared_definition_read on public.'+policy.table);
   }
   return parsed;
  });
  sharedDefinitionReadPolicies.forEach((policy,index)=>{
   const expected=boardPolicies.find(row=>row.schemaname==='public'&&row.tablename===policy.table&&row.policyname===policy.name)!;
   // Preserve the independently pinned 5740/5743 source predicate before its reviewed replacement.
   expect(expected.qual,policy.name+' original source').toBe('bac4a95592bbda57aed591f6db313641');
   expect(sharedDefinitionReadQuals[index],policy.name+' parsed replacement').not.toBeNull();
   expected.qual=digest(sharedDefinitionReadQuals[index]);
  });
  const boardRetiredPolicies=[
   {schemaname:'public',tablename:'reward_pat_version',policyname:'reward_pat_check',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'c66ab0b91608107f679757a4c4f058a5',with_check:'48c95b77271b4a3fb728d587ca687b6e'},
  ];
  const samePolicy=(a:Record<string,unknown>,b:Record<string,unknown>)=>a.schemaname===b.schemaname&&a.tablename===b.tablename&&a.policyname===b.policyname;
  const isBoardPolicy=(row:(typeof afterPerformancePrivileges.policies)[number])=>boardPolicies.some(policy=>samePolicy(policy,row));
  const isBoardRetiredPolicy=(row:(typeof afterPerformancePrivileges.policies)[number])=>boardRetiredPolicies.some(policy=>samePolicy(policy,row));
  expect(Object.fromEntries(afterPerformancePrivileges.relations.filter(row=>Object.hasOwn(boardRelations,row.rel)).map(row=>[row.rel,{rls:row.rls,force:row.force,acl:ownerAcl(row.acl)}]))).toEqual(boardRelations);
  for(const rel of Object.keys(boardRelations))expect(beforePerformancePrivileges.relations.some(row=>row.rel===rel),rel).toBe(false);
  expect(afterPerformancePrivileges.columns.filter(row=>Object.hasOwn(boardRelations,row.rel))).toEqual([]);
  expect(afterPerformancePrivileges.policies.filter(isBoardPolicy).map(boardPolicyRow)).toEqual(boardPolicies);
  expect(beforePerformancePrivileges.policies.filter(isBoardPolicy)).toEqual([]);
  expect(beforePerformancePrivileges.policies.filter(isBoardRetiredPolicy).map(boardPolicyRow)).toEqual(boardRetiredPolicies);
  expect(afterPerformancePrivileges.policies.filter(isBoardRetiredPolicy)).toEqual([]);
  // Movement5775 adds only Payment Method to the existing protected-document field set.
  // Independently parse both exact predicates; every role, command and other field stays pinned.
  const expectedAttachment=await storage.client.begin(async tx=>{
   const read:{qual:string|null;with_check:string|null}[]=[],insert:{qual:string|null;with_check:string|null}[]=[];
   for(const method of [false,true]){
    const fields="'basicSalary','currency','payMode','paymentTerm'"+(method?",'paymentMethod'":"");
    const scope="tenant_id=app.current_tenant_id()";
    const protectedRead=`(field not in (${fields}) or app.can_admin_employment(employment_id) or app.can_admin_perfcomp_employment(employment_id) or app.can_admin_payroll_employment(employment_id))`;
    const protectedWrite=`(field not in (${fields}) or app.can_admin_employment(employment_id) or app.can_admin_perfcomp_employment(employment_id))`;
    for(const [kind,clause] of [['select',`using (${scope} and app.access_workforce_employment(employment_id,'workforce.view') and ${protectedRead})`],['insert',`with check (${scope} and app.is_admin() and app.access_workforce_employment(employment_id,'workforce.maintain') and ${protectedWrite})`]]){
     await tx.unsafe('create policy movement_expected_attachment on public.movement_attachment for '+kind+' '+clause);
     const [row]=await tx<{qual:string|null;with_check:string|null}[]>`select qual,with_check from pg_policies where schemaname='public' and tablename='movement_attachment' and policyname='movement_expected_attachment'`;
     (kind==='select'?read:insert).push(row);
     await tx.unsafe('drop policy movement_expected_attachment on public.movement_attachment');
    }
   }
   return {read,insert};
  });
  const isAttachmentRead=(row:(typeof afterPerformancePrivileges.policies)[number])=>row.schemaname==='public'&&row.tablename==='movement_attachment'&&row.policyname==='movement_attachment_read';
  const isAttachmentInsert=(row:(typeof afterPerformancePrivileges.policies)[number])=>row.schemaname==='public'&&row.tablename==='movement_attachment'&&row.policyname==='movement_attachment_insert';
  for(const [predicate,expected] of [[isAttachmentRead,expectedAttachment.read],[isAttachmentInsert,expectedAttachment.insert]] as const){
   const before=beforePerformancePrivileges.policies.find(predicate),after=afterPerformancePrivileges.policies.find(predicate);
   expect(before).toBeDefined();expect(before).toMatchObject(expected[0]);
   expect(after).toEqual({...before,...expected[1]});
  }
  // Recruitment slices 1–25 (5850–5877, renumbered 17 November 2026; docs/MIGRATION-ALLOCATION.md): 105 new relations,
  // 30 column grants and 362 row policies (qual/with_check as md5 digests, the migration owner written OWNER), all new.
  // Captured from a real upgraded database (run 43940310499). Nothing else in the privilege graph changes.
  const recruitmentRelations:Record<string,{rls:boolean;force:boolean;acl:string|null}>={
   'app.recruitment_agency_attempt':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_agency_clear_marker':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_agency_portal_check':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_agency_portal_code':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_agency_portal_context':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_agency_portal_session':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_agency_submission_match':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_blocked_context':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_candidate_email_context':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_careers_attempt':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_careers_code':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_careers_code_check':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_careers_context':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_careers_verification':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_destroy_marker':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_referral_attempt':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_referral_context':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_response_attempt':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_response_link':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.recruitment_survey_invitation':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'recruitment_agency':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_agency_consultant':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_agency_contract':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_agency_contract_terms':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_agency_contract_user':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_agency_fee':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_agency_portal_submission':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'recruitment_agency_submission':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_agency_tag':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_agency_tag_link':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_application':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_application_event':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_application_review_mark':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'recruitment_approval_step':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_archive_reason':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_background_check':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_background_check_detail':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_background_check_file':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_background_check_type':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_background_check_type_link':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_blocked_entry':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'recruitment_blocked_entry_restricted':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'recruitment_blocked_history':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'recruitment_candidate':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_candidate_consent':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_candidate_custom_restricted':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_candidate_custom_value':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_candidate_email':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_candidate_email_setting':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_candidate_email_template':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_candidate_entry':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_candidate_file':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_candidate_import':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_candidate_import_note':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_candidate_import_row':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_candidate_restricted':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_candidate_survey_response':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'recruitment_candidate_tag':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_careers_application':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'recruitment_careers_notice':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_careers_site':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_company_setting':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_custom_field':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_custom_field_option':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_evaluation_form':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_export_template':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_hire_handoff':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_import_preview_quota':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_interview':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_interview_address':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_interviewer_group':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_interviewer_group_member':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_interview_interviewer':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_interview_question':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_interview_question_link':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_interview_room':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_job_agency_contract':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_job_custom_value':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_job_member':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_job_opening':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_offer':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_offer_approval':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_offer_field':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_offer_value':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_position_template':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_position_template_value':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_process':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_process_stage':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_referral':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'recruitment_referral_reward':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_requisition':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_requisition_approval':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_requisition_job':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_scorecard':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_screening_answer':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'recruitment_screening_request':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_stage':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_stage_waiting_rule':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_tag':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_tag_group':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_talent_pool':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'recruitment_talent_pool_member':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_talent_pool_share':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'recruitment_task_read_marker':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'recruitment_to_assign':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
  };
  const recruitmentColumns=[
   {rel:'recruitment_agency_portal_submission',col:'comments',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'decided_at',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'decided_by_user_id',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'decline_reason',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'email',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'full_name',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'mobile',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'permission_confirmed',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'resume_content',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'resume_mime',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'resume_name',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'resume_size',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'state',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_agency_portal_submission',col:'submission_id',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_referral',col:'application_id',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral',col:'candidate_id',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral',col:'company_id',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral',col:'confirmed_at',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral',col:'created_at',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral',col:'id',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral',col:'job_id',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral',col:'referrer_person_id',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral',col:'referrer_user_id',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral',col:'reward_amount',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral',col:'reward_currency',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral',col:'tenant_id',acl:'{ai_hr_app=r/OWNER}'},
   {rel:'recruitment_referral_reward',col:'pay_period',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_referral_reward',col:'sent_at',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_referral_reward',col:'sent_by_user_id',acl:'{ai_hr_app=w/OWNER}'},
   {rel:'recruitment_referral_reward',col:'txn_id',acl:'{ai_hr_app=w/OWNER}'},
  ];
  const recruitmentPolicies=[
   {schemaname:'app',tablename:'recruitment_agency_attempt',policyname:'recruitment_agency_attempt_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'0c74fff1ed33360568922ea1e4f8eb32',with_check:'0c74fff1ed33360568922ea1e4f8eb32'},
   {schemaname:'app',tablename:'recruitment_agency_clear_marker',policyname:'recruitment_agency_clear_marker_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'588f00666dc8284ed3ea01fc72912857',with_check:'588f00666dc8284ed3ea01fc72912857'},
   {schemaname:'app',tablename:'recruitment_agency_portal_check',policyname:'recruitment_agency_portal_check_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'e51cd9a1c7841fdd069447bc27675827',with_check:'e51cd9a1c7841fdd069447bc27675827'},
   {schemaname:'app',tablename:'recruitment_agency_portal_code',policyname:'recruitment_agency_portal_code_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'976fd5f8fdeac31d3ae0600038123f52',with_check:'976fd5f8fdeac31d3ae0600038123f52'},
   {schemaname:'app',tablename:'recruitment_agency_portal_context',policyname:'recruitment_agency_portal_context_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'5156a38ba0b61c1e57e9e737666ed733',with_check:'5156a38ba0b61c1e57e9e737666ed733'},
   {schemaname:'app',tablename:'recruitment_agency_portal_session',policyname:'recruitment_agency_portal_session_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'c1cf91437ddbc02248b22678cb641e0d',with_check:'c1cf91437ddbc02248b22678cb641e0d'},
   {schemaname:'app',tablename:'recruitment_agency_submission_match',policyname:'recruitment_agency_submission_match_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'4d4404ef7491298cd8235446781f09df',with_check:'4d4404ef7491298cd8235446781f09df'},
   {schemaname:'app',tablename:'recruitment_blocked_context',policyname:'recruitment_blocked_context_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'34d7306367a40adc1de0213bfc4bf242',with_check:'34d7306367a40adc1de0213bfc4bf242'},
   {schemaname:'app',tablename:'recruitment_candidate_email_context',policyname:'recruitment_candidate_email_context_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'3c33c9ac5b70d4554e6508a95cfb976b',with_check:'3c33c9ac5b70d4554e6508a95cfb976b'},
   {schemaname:'app',tablename:'recruitment_careers_attempt',policyname:'recruitment_careers_attempt_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'8d36431ccd2c8e4005db9c1c538d6842',with_check:'8d36431ccd2c8e4005db9c1c538d6842'},
   {schemaname:'app',tablename:'recruitment_careers_code',policyname:'recruitment_careers_code_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'c025b1a449482ac444d2671f21f2dc4d',with_check:'c025b1a449482ac444d2671f21f2dc4d'},
   {schemaname:'app',tablename:'recruitment_careers_code_check',policyname:'recruitment_careers_code_check_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'828054b78b5c56ac3c154688a4f68aab',with_check:'828054b78b5c56ac3c154688a4f68aab'},
   {schemaname:'app',tablename:'recruitment_careers_context',policyname:'recruitment_careers_context_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'da43cfec160662a4ad15ffbb85f26069',with_check:'da43cfec160662a4ad15ffbb85f26069'},
   {schemaname:'app',tablename:'recruitment_careers_verification',policyname:'recruitment_careers_verification_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'b6092478d9b664230f5f6409a99cc07b',with_check:'b6092478d9b664230f5f6409a99cc07b'},
   {schemaname:'app',tablename:'recruitment_destroy_marker',policyname:'recruitment_destroy_marker_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'6c3d6edb0ec2a695659f04dd0223d317',with_check:'6c3d6edb0ec2a695659f04dd0223d317'},
   {schemaname:'app',tablename:'recruitment_referral_attempt',policyname:'recruitment_referral_attempt_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'0fc85caddfeb2d595138d789cc4be439',with_check:'0fc85caddfeb2d595138d789cc4be439'},
   {schemaname:'app',tablename:'recruitment_referral_context',policyname:'recruitment_referral_context_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'7636af04c1b6d02ba8bebb529006d6c0',with_check:'7636af04c1b6d02ba8bebb529006d6c0'},
   {schemaname:'app',tablename:'recruitment_response_attempt',policyname:'recruitment_response_attempt_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'4d4a087e2878166d96ad7a513f289e28',with_check:'4d4a087e2878166d96ad7a513f289e28'},
   {schemaname:'app',tablename:'recruitment_response_link',policyname:'recruitment_response_link_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'a9091dd9e31f7243e84827e4ec2af5af',with_check:'a9091dd9e31f7243e84827e4ec2af5af'},
   {schemaname:'app',tablename:'recruitment_survey_invitation',policyname:'recruitment_survey_invitation_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'4a2f04fcc5d114da58656913dffc4bae',with_check:'4a2f04fcc5d114da58656913dffc4bae'},
   {schemaname:'public',tablename:'recruitment_agency',policyname:'recruitment_agency_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_agency',policyname:'recruitment_agency_agency_portal',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'1a18217fc4a69d5e92e8ae9b5040af1f',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency',policyname:'recruitment_agency_context_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'57ba925eca0bff34a978c9639dc9bfdc',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency',policyname:'recruitment_agency_released',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'2e97274e1dd80e3c31d783b765422d38',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_consultant',policyname:'recruitment_agency_consultant_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_agency_consultant',policyname:'recruitment_agency_consultant_agency_portal',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'319b8b7bf3f28332bff48ef6bac1c49d',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_consultant',policyname:'recruitment_agency_consultant_context_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'dab24de130068c57b16efbe6afd5e2d4',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_consultant',policyname:'recruitment_agency_consultant_released',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'74fca31761d647a19b08931b96b46ed4',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_contract',policyname:'recruitment_agency_contract_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_agency_contract',policyname:'recruitment_agency_contract_agency_portal',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'3ae4be66eba538661101078dec4a13b7',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_contract',policyname:'recruitment_agency_contract_context_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'fd47b91fabf73d19422313fe1687fecc',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_contract',policyname:'recruitment_agency_contract_released',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'d2436a7bfa04a32b88d49f9979196c94',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_contract_terms',policyname:'recruitment_agency_contract_terms_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_agency_contract_user',policyname:'recruitment_agency_contract_user_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_agency_contract_user',policyname:'recruitment_agency_contract_user_self',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c3507aad03f3c5fca92b8d982ffc71dd',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_fee',policyname:'recruitment_agency_fee_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_agency_portal_submission',policyname:'recruitment_agency_portal_submission_operate_decide',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_agency_portal_submission',policyname:'recruitment_agency_portal_submission_operate_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_portal_submission',policyname:'recruitment_agency_portal_submission_portal',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'001e3c33cd6c7ad8d510d5eaeb36eb86',with_check:'001e3c33cd6c7ad8d510d5eaeb36eb86'},
   {schemaname:'public',tablename:'recruitment_agency_submission',policyname:'recruitment_agency_submission_agency_portal',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'645371a2e6af49ea4350ba149c14c887',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_submission',policyname:'recruitment_agency_submission_context_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'7c973ce97c215781243854eca9852ac6',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_submission',policyname:'recruitment_agency_submission_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_agency_submission',policyname:'recruitment_agency_submission_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:null},
   {schemaname:'public',tablename:'recruitment_agency_submission',policyname:'recruitment_agency_submission_review',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_agency_tag',policyname:'recruitment_agency_tag_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_agency_tag_link',policyname:'recruitment_agency_tag_link_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_agency_portal',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'e9ee8f62b85f5ca1fa0ebff65fd8e33a',with_check:null},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_blocked_new',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'a4235983c18cc4426b76eb042df10b97',with_check:null},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_blocked_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'dcc7e745f960dd5dd527a1298466c6d5',with_check:null},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_careers_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'7568d5136b415c27d9eadee1b4851169'},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_careers_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'7568d5136b415c27d9eadee1b4851169',with_check:null},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_email_worker_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c25cb773758a7ca2232a4aa74d0e2b4a',with_check:null},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_referral_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'27f45e80a297d02bf33a403b040b6f17'},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_referral_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'27f45e80a297d02bf33a403b040b6f17',with_check:null},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_team_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_team_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'26faf16159ffcce6d5cda1f47a687684',with_check:null},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_team_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'b13624fe77cecb4d5265059a36b872f3',with_check:'b13624fe77cecb4d5265059a36b872f3'},
   {schemaname:'public',tablename:'recruitment_application',policyname:'recruitment_application_to_assign_probe',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'f650b2469c69eef6cc3e6b63d70050bf',with_check:null},
   {schemaname:'public',tablename:'recruitment_application_event',policyname:'recruitment_application_event_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_application_event',policyname:'recruitment_application_event_careers_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'f7277a2140d296147b658e05318108c1'},
   {schemaname:'public',tablename:'recruitment_application_event',policyname:'recruitment_application_event_referral_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'34f09a8fd3c6ba35fda846dabe3de5f6'},
   {schemaname:'public',tablename:'recruitment_application_event',policyname:'recruitment_application_event_team_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'0dd9c4dedf47835023bb8ce7557b62b0'},
   {schemaname:'public',tablename:'recruitment_application_event',policyname:'recruitment_application_event_team_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'da03582b0f083dabfe24209dce2c885a',with_check:null},
   {schemaname:'public',tablename:'recruitment_application_review_mark',policyname:'recruitment_application_review_mark_blocked_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'78eff7e2d0e9e3a32b0eeac67ce3ff03'},
   {schemaname:'public',tablename:'recruitment_application_review_mark',policyname:'recruitment_application_review_mark_blocked_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'78eff7e2d0e9e3a32b0eeac67ce3ff03',with_check:null},
   {schemaname:'public',tablename:'recruitment_application_review_mark',policyname:'recruitment_application_review_mark_blocked_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'78eff7e2d0e9e3a32b0eeac67ce3ff03',with_check:'78eff7e2d0e9e3a32b0eeac67ce3ff03'},
   {schemaname:'public',tablename:'recruitment_application_review_mark',policyname:'recruitment_application_review_mark_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'0d5226bac9173dd1244e856b779f4019',with_check:null},
   {schemaname:'public',tablename:'recruitment_application_review_mark',policyname:'recruitment_application_review_mark_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'0d5226bac9173dd1244e856b779f4019',with_check:null},
   {schemaname:'public',tablename:'recruitment_application_review_mark',policyname:'recruitment_application_review_mark_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'abffa8b3056bb36ea4bb9b0fec7f2a0b',with_check:null},
   {schemaname:'public',tablename:'recruitment_application_review_mark',policyname:'recruitment_application_review_mark_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'abffa8b3056bb36ea4bb9b0fec7f2a0b',with_check:null},
   {schemaname:'public',tablename:'recruitment_application_review_mark',policyname:'recruitment_application_review_mark_open_guard',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'d7cc3779359594a218db2c3d1426f1a1',with_check:null},
   {schemaname:'public',tablename:'recruitment_application_review_mark',policyname:'recruitment_application_review_mark_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'126623df70b43c63a4386302df26456d',with_check:null},
   {schemaname:'public',tablename:'recruitment_approval_step',policyname:'recruitment_approval_step_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_approval_step',policyname:'recruitment_approval_step_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'8967b0c0a39648d52c60f02945e66729',with_check:null},
   {schemaname:'public',tablename:'recruitment_archive_reason',policyname:'recruitment_archive_reason_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_archive_reason',policyname:'recruitment_archive_reason_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check',policyname:'recruitment_background_check_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'ef395a3830c27b5336f7175cb045a735',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check',policyname:'recruitment_background_check_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ef395a3830c27b5336f7175cb045a735',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check',policyname:'recruitment_background_check_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'78c6e2ddff15743aaf3cb0107a2ba65e',with_check:'78c6e2ddff15743aaf3cb0107a2ba65e'},
   {schemaname:'public',tablename:'recruitment_background_check',policyname:'recruitment_background_check_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'78c6e2ddff15743aaf3cb0107a2ba65e',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check',policyname:'recruitment_background_check_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_background_check',policyname:'recruitment_background_check_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'b13624fe77cecb4d5265059a36b872f3',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check',policyname:'recruitment_background_check_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_background_check_detail',policyname:'recruitment_background_check_detail_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'df941be4259a627cd81929d6616f5318',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_detail',policyname:'recruitment_background_check_detail_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'df941be4259a627cd81929d6616f5318',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_detail',policyname:'recruitment_background_check_detail_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'f673f9ddaa7629fc468f24b9957a9b45',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_detail',policyname:'recruitment_background_check_detail_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'f673f9ddaa7629fc468f24b9957a9b45',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_detail',policyname:'recruitment_background_check_detail_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_background_check_detail',policyname:'recruitment_background_check_detail_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_detail',policyname:'recruitment_background_check_detail_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_background_check_file',policyname:'recruitment_background_check_file_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'f0f46dea92b7548d36230e717470289b',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_file',policyname:'recruitment_background_check_file_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'f0f46dea92b7548d36230e717470289b',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_file',policyname:'recruitment_background_check_file_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'c901802ab86e950f7c5c9f98d5929d2b',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_file',policyname:'recruitment_background_check_file_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c901802ab86e950f7c5c9f98d5929d2b',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_file',policyname:'recruitment_background_check_file_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_background_check_file',policyname:'recruitment_background_check_file_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_type',policyname:'recruitment_background_check_type_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_background_check_type',policyname:'recruitment_background_check_type_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_type_link',policyname:'recruitment_background_check_type_link_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'c04014fd342e042cae7d0a16564b4d22',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_type_link',policyname:'recruitment_background_check_type_link_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c04014fd342e042cae7d0a16564b4d22',with_check:null},
   {schemaname:'public',tablename:'recruitment_background_check_type_link',policyname:'recruitment_background_check_type_link_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_background_check_type_link',policyname:'recruitment_background_check_type_link_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'b13624fe77cecb4d5265059a36b872f3',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry',policyname:'recruitment_blocked_entry_active_probe',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'a559d8f85e5e750afd6e81b51f287801',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry',policyname:'recruitment_blocked_entry_blocked_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'294640f1b7974bddd361ffc613503b6f'},
   {schemaname:'public',tablename:'recruitment_blocked_entry',policyname:'recruitment_blocked_entry_blocked_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'294640f1b7974bddd361ffc613503b6f',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry',policyname:'recruitment_blocked_entry_blocked_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'294640f1b7974bddd361ffc613503b6f',with_check:'294640f1b7974bddd361ffc613503b6f'},
   {schemaname:'public',tablename:'recruitment_blocked_entry',policyname:'recruitment_blocked_entry_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'7abaccf04290b38b3c2b3f44ba413bc3',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry',policyname:'recruitment_blocked_entry_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'7abaccf04290b38b3c2b3f44ba413bc3',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry',policyname:'recruitment_blocked_entry_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'c37eb90af6d5fd2774722d47928e8c83',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry',policyname:'recruitment_blocked_entry_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c37eb90af6d5fd2774722d47928e8c83',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry',policyname:'recruitment_blocked_entry_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'f0eccda431c999fea4b0c2a903d3f601',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry_restricted',policyname:'recruitment_blocked_entry_restricted_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry_restricted',policyname:'recruitment_blocked_entry_restricted_blocked_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'48b925cd18a9d88040cbd40d45937357'},
   {schemaname:'public',tablename:'recruitment_blocked_entry_restricted',policyname:'recruitment_blocked_entry_restricted_blocked_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'48b925cd18a9d88040cbd40d45937357',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry_restricted',policyname:'recruitment_blocked_entry_restricted_blocked_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'48b925cd18a9d88040cbd40d45937357',with_check:'48b925cd18a9d88040cbd40d45937357'},
   {schemaname:'public',tablename:'recruitment_blocked_entry_restricted',policyname:'recruitment_blocked_entry_restricted_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'620802f98a18a2bc3e6e550cb8fe2db8',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry_restricted',policyname:'recruitment_blocked_entry_restricted_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'620802f98a18a2bc3e6e550cb8fe2db8',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry_restricted',policyname:'recruitment_blocked_entry_restricted_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'0381ee39161077d19a14ea7ab3fb5aec',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_entry_restricted',policyname:'recruitment_blocked_entry_restricted_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'0381ee39161077d19a14ea7ab3fb5aec',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_history',policyname:'recruitment_blocked_history_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_history',policyname:'recruitment_blocked_history_blocked_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'e7715ded9c0e76dde6086b6133638700'},
   {schemaname:'public',tablename:'recruitment_blocked_history',policyname:'recruitment_blocked_history_blocked_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'e7715ded9c0e76dde6086b6133638700',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_history',policyname:'recruitment_blocked_history_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'d76949331e9ec45849e6abd74e638e1b',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_history',policyname:'recruitment_blocked_history_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'d76949331e9ec45849e6abd74e638e1b',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_history',policyname:'recruitment_blocked_history_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'e19e99c7f121139495b1be82ccc83376',with_check:null},
   {schemaname:'public',tablename:'recruitment_blocked_history',policyname:'recruitment_blocked_history_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'e19e99c7f121139495b1be82ccc83376',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_blocked_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'37e4cd053e2ff03a9d8ac9e14ae8a70e',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_careers_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'311a023306715c4719a1f59a60d9c133'},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_careers_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'311a023306715c4719a1f59a60d9c133',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_duplicate_probe',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'b25c0b8babd0f5663416803dc5c44333',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_email_worker_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'7a8f3d4258815b9819414b214b4e1e49',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_operator_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'ff516705da065a958c8ed83e360eed1d',with_check:'ff516705da065a958c8ed83e360eed1d'},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_referral_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'853a97c491bc2c4c541f89ef0f2f25a1'},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_referral_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'853a97c491bc2c4c541f89ef0f2f25a1',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_team_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'8967b0c0a39648d52c60f02945e66729'},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_team_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'bcbe304dca9b4683ad448c714c94b2ab',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate',policyname:'recruitment_candidate_to_assign_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'cc7faa83d0ff9105aa2584c715515749',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_consent',policyname:'recruitment_candidate_consent_careers_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'54d82372e77406ee2d8658d8c45ad821'},
   {schemaname:'public',tablename:'recruitment_candidate_consent',policyname:'recruitment_candidate_consent_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'ea4b67d239ef03facaa7e8695b657792',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_consent',policyname:'recruitment_candidate_consent_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'edc5c5237953f6d555c3bb979f908562'},
   {schemaname:'public',tablename:'recruitment_candidate_consent',policyname:'recruitment_candidate_consent_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'edc5c5237953f6d555c3bb979f908562',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_custom_restricted',policyname:'recruitment_candidate_custom_restricted_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'36f95be898321dd7189b8ba4d1ec222f',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_custom_restricted',policyname:'recruitment_candidate_custom_restricted_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'36f95be898321dd7189b8ba4d1ec222f',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_custom_restricted',policyname:'recruitment_candidate_custom_restricted_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'10328e878d31a200d4b317639e362092',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_custom_restricted',policyname:'recruitment_candidate_custom_restricted_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'10328e878d31a200d4b317639e362092',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_custom_restricted',policyname:'recruitment_candidate_custom_restricted_operator',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'edc5c5237953f6d555c3bb979f908562',with_check:'edc5c5237953f6d555c3bb979f908562'},
   {schemaname:'public',tablename:'recruitment_candidate_custom_value',policyname:'recruitment_candidate_custom_value_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'0b0383eb765961be561a0d4e17caa3aa',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_custom_value',policyname:'recruitment_candidate_custom_value_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'0b0383eb765961be561a0d4e17caa3aa',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_custom_value',policyname:'recruitment_candidate_custom_value_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'bb75b17cca59ac377a13426802c20ddb',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_custom_value',policyname:'recruitment_candidate_custom_value_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'bb75b17cca59ac377a13426802c20ddb',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_custom_value',policyname:'recruitment_candidate_custom_value_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'042a2fe553d815ae026931dad075b14d',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_custom_value',policyname:'recruitment_candidate_custom_value_write',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'edc5c5237953f6d555c3bb979f908562',with_check:'edc5c5237953f6d555c3bb979f908562'},
   {schemaname:'public',tablename:'recruitment_candidate_email',policyname:'recruitment_candidate_email_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'43d8b6f9152233577bfeb4895cb3709d',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_email',policyname:'recruitment_candidate_email_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'43d8b6f9152233577bfeb4895cb3709d',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_email',policyname:'recruitment_candidate_email_count',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'1b6707fe87ebddf65527c00bc8a7c032',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_email',policyname:'recruitment_candidate_email_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'e18e7e3c8edd15145398ad5172f67cbd',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_email',policyname:'recruitment_candidate_email_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'e18e7e3c8edd15145398ad5172f67cbd',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_email',policyname:'recruitment_candidate_email_queue',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'315a1b24c7e48efadff406cd52eca948'},
   {schemaname:'public',tablename:'recruitment_candidate_email',policyname:'recruitment_candidate_email_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'b13624fe77cecb4d5265059a36b872f3',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_email',policyname:'recruitment_candidate_email_retry',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_candidate_email',policyname:'recruitment_candidate_email_worker',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'a91dc19e6d93f45226f2cfa93e6cf4af',with_check:'a91dc19e6d93f45226f2cfa93e6cf4af'},
   {schemaname:'public',tablename:'recruitment_candidate_email_setting',policyname:'recruitment_candidate_email_setting_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_candidate_email_setting',policyname:'recruitment_candidate_email_setting_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_email_setting',policyname:'recruitment_candidate_email_setting_worker_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'2b0d0603056f6f78d33541089dcbcff3',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_email_template',policyname:'recruitment_candidate_email_template_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_candidate_email_template',policyname:'recruitment_candidate_email_template_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_email_template',policyname:'recruitment_candidate_email_template_worker_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'1dbd279720a34147fd81513107015c26',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_entry',policyname:'recruitment_candidate_entry_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'042a2fe553d815ae026931dad075b14d',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_entry',policyname:'recruitment_candidate_entry_write',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'edc5c5237953f6d555c3bb979f908562',with_check:'edc5c5237953f6d555c3bb979f908562'},
   {schemaname:'public',tablename:'recruitment_candidate_file',policyname:'recruitment_candidate_file_careers_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'0ad2558fa4c8cdf4c0bfb5448d47a1ab'},
   {schemaname:'public',tablename:'recruitment_candidate_file',policyname:'recruitment_candidate_file_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'edc5c5237953f6d555c3bb979f908562',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_file',policyname:'recruitment_candidate_file_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'edc5c5237953f6d555c3bb979f908562'},
   {schemaname:'public',tablename:'recruitment_candidate_file',policyname:'recruitment_candidate_file_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'5f32df2b248a6061f7b461147ff4fee7',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_file',policyname:'recruitment_candidate_file_referral_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'60f821f4c591a95dd6f8167d7f668c83'},
   {schemaname:'public',tablename:'recruitment_candidate_import',policyname:'recruitment_candidate_import_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'c0b30c028f5365e386bd261307cba1fd',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import',policyname:'recruitment_candidate_import_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c0b30c028f5365e386bd261307cba1fd',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import',policyname:'recruitment_candidate_import_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'ad8a0cb3ba7533edce2354111f66a23c'},
   {schemaname:'public',tablename:'recruitment_candidate_import',policyname:'recruitment_candidate_import_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'22063e3e3563b05ecb5a2466db516a25',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import',policyname:'recruitment_candidate_import_settle',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'cf95a8cb31267b3b50d6c572326d23be',with_check:'cf95a8cb31267b3b50d6c572326d23be'},
   {schemaname:'public',tablename:'recruitment_candidate_import',policyname:'recruitment_candidate_import_settle_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'cf95a8cb31267b3b50d6c572326d23be',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import',policyname:'recruitment_candidate_import_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'ad8a0cb3ba7533edce2354111f66a23c',with_check:'ad8a0cb3ba7533edce2354111f66a23c'},
   {schemaname:'public',tablename:'recruitment_candidate_import_note',policyname:'recruitment_candidate_import_note_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'253dc04d46718d6f5b67af97d466f78d',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import_note',policyname:'recruitment_candidate_import_note_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'253dc04d46718d6f5b67af97d466f78d',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import_note',policyname:'recruitment_candidate_import_note_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'c3c987a307c5f42a82fb91227f672f25',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import_note',policyname:'recruitment_candidate_import_note_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c3c987a307c5f42a82fb91227f672f25',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import_note',policyname:'recruitment_candidate_import_note_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'ad8a0cb3ba7533edce2354111f66a23c'},
   {schemaname:'public',tablename:'recruitment_candidate_import_note',policyname:'recruitment_candidate_import_note_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'0654d801fcbd449235bf38894d08c61b',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import_row',policyname:'recruitment_candidate_import_row_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'8cd0b1d626accb5a93fb01a48b724592',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import_row',policyname:'recruitment_candidate_import_row_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'8cd0b1d626accb5a93fb01a48b724592',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import_row',policyname:'recruitment_candidate_import_row_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'ba5c67aaf8e14c0fcd279e041366687b'},
   {schemaname:'public',tablename:'recruitment_candidate_import_row',policyname:'recruitment_candidate_import_row_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'7d4ccbcd3a649149922e9bf8509b9678',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_import_row',policyname:'recruitment_candidate_import_row_settle',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'68493b6f54a20647342916aa7afa7137'},
   {schemaname:'public',tablename:'recruitment_candidate_import_row',policyname:'recruitment_candidate_import_row_settle_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'68493b6f54a20647342916aa7afa7137',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_restricted',policyname:'recruitment_candidate_restricted_blocked_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'e5ebe9f36d7c190c4be771b1d03be944',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_restricted',policyname:'recruitment_candidate_restricted_duplicate_probe',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'f75c7a20b9d655f859f6b26621b1f1c3',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_restricted',policyname:'recruitment_candidate_restricted_operator',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'edc5c5237953f6d555c3bb979f908562',with_check:'edc5c5237953f6d555c3bb979f908562'},
   {schemaname:'public',tablename:'recruitment_candidate_survey_response',policyname:'recruitment_candidate_survey_response_admin_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_survey_response',policyname:'recruitment_candidate_survey_response_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'08a3a2fa735ca8bb9741ebd60573bc7d',with_check:'08a3a2fa735ca8bb9741ebd60573bc7d'},
   {schemaname:'public',tablename:'recruitment_candidate_tag',policyname:'recruitment_candidate_tag_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'edc5c5237953f6d555c3bb979f908562',with_check:null},
   {schemaname:'public',tablename:'recruitment_candidate_tag',policyname:'recruitment_candidate_tag_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'edc5c5237953f6d555c3bb979f908562'},
   {schemaname:'public',tablename:'recruitment_candidate_tag',policyname:'recruitment_candidate_tag_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c6146280ce462aadefba29be4c432d79',with_check:null},
   {schemaname:'public',tablename:'recruitment_careers_application',policyname:'recruitment_careers_application_careers_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'098eb8006a3441e51d85a85ad90a9318'},
   {schemaname:'public',tablename:'recruitment_careers_application',policyname:'recruitment_careers_application_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'ea4b67d239ef03facaa7e8695b657792',with_check:'ea4b67d239ef03facaa7e8695b657792'},
   {schemaname:'public',tablename:'recruitment_careers_application',policyname:'recruitment_careers_application_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'b13624fe77cecb4d5265059a36b872f3',with_check:null},
   {schemaname:'public',tablename:'recruitment_careers_notice',policyname:'recruitment_careers_notice_admin_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_careers_notice',policyname:'recruitment_careers_notice_admin_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:null},
   {schemaname:'public',tablename:'recruitment_careers_notice',policyname:'recruitment_careers_notice_careers_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'fc165e3e184545e30c88ab0931358090',with_check:null},
   {schemaname:'public',tablename:'recruitment_careers_notice',policyname:'recruitment_careers_notice_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'3db46335e0f502aa8cdd0c731406447b',with_check:null},
   {schemaname:'public',tablename:'recruitment_careers_notice',policyname:'recruitment_careers_notice_public',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'382d2043401750932c57de20d1cb3bdb',with_check:null},
   {schemaname:'public',tablename:'recruitment_careers_site',policyname:'recruitment_careers_site_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_careers_site',policyname:'recruitment_careers_site_public',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'aca629112467c21c0106715380b7c391',with_check:null},
   {schemaname:'public',tablename:'recruitment_company_setting',policyname:'recruitment_company_setting_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_company_setting',policyname:'recruitment_company_setting_agency_portal',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'663d49252768735c6be5002644858ea4',with_check:null},
   {schemaname:'public',tablename:'recruitment_company_setting',policyname:'recruitment_company_setting_careers_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'d1cbee26eab47e88cf53b510d6826c89',with_check:null},
   {schemaname:'public',tablename:'recruitment_company_setting',policyname:'recruitment_company_setting_referral_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'96599c19451e449388c6c50add531845',with_check:null},
   {schemaname:'public',tablename:'recruitment_company_setting',policyname:'recruitment_company_setting_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_custom_field',policyname:'recruitment_custom_field_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_custom_field',policyname:'recruitment_custom_field_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'aac8413e54d84b87c65ede51be1e4b2f',with_check:null},
   {schemaname:'public',tablename:'recruitment_custom_field_option',policyname:'recruitment_custom_field_option_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_custom_field_option',policyname:'recruitment_custom_field_option_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'e22a90688905218dd7d56d2564a37921',with_check:null},
   {schemaname:'public',tablename:'recruitment_evaluation_form',policyname:'recruitment_evaluation_form_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_evaluation_form',policyname:'recruitment_evaluation_form_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_export_template',policyname:'recruitment_export_template_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_export_template',policyname:'recruitment_export_template_operator',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'8967b0c0a39648d52c60f02945e66729',with_check:null},
   {schemaname:'public',tablename:'recruitment_hire_handoff',policyname:'recruitment_hire_handoff_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'c05eabf225562f7d1e95f551d7f4157c'},
   {schemaname:'public',tablename:'recruitment_hire_handoff',policyname:'recruitment_hire_handoff_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'b13624fe77cecb4d5265059a36b872f3',with_check:null},
   {schemaname:'public',tablename:'recruitment_import_preview_quota',policyname:'recruitment_import_preview_quota_self',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'c3507aad03f3c5fca92b8d982ffc71dd',with_check:'c3507aad03f3c5fca92b8d982ffc71dd'},
   {schemaname:'public',tablename:'recruitment_interview',policyname:'recruitment_interview_close_review',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'b13624fe77cecb4d5265059a36b872f3',with_check:'b13624fe77cecb4d5265059a36b872f3'},
   {schemaname:'public',tablename:'recruitment_interview',policyname:'recruitment_interview_email_worker_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'660694ccee978172d894c3c121d7e55f',with_check:null},
   {schemaname:'public',tablename:'recruitment_interview',policyname:'recruitment_interview_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_interview',policyname:'recruitment_interview_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'34a7482393ad6587bb13e7691a269f29',with_check:null},
   {schemaname:'public',tablename:'recruitment_interview',policyname:'recruitment_interview_response_worker',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'660694ccee978172d894c3c121d7e55f',with_check:'660694ccee978172d894c3c121d7e55f'},
   {schemaname:'public',tablename:'recruitment_interview',policyname:'recruitment_interview_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_interview_address',policyname:'recruitment_interview_address_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_interview_address',policyname:'recruitment_interview_address_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_interview_interviewer',policyname:'recruitment_interview_interviewer_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:null},
   {schemaname:'public',tablename:'recruitment_interview_interviewer',policyname:'recruitment_interview_interviewer_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_interview_interviewer',policyname:'recruitment_interview_interviewer_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'1c0217337788aa37967d6f24f94fc643',with_check:null},
   {schemaname:'public',tablename:'recruitment_interview_question',policyname:'recruitment_interview_question_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_interview_question',policyname:'recruitment_interview_question_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_interview_question_link',policyname:'recruitment_interview_question_link_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_interview_question_link',policyname:'recruitment_interview_question_link_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_interview_room',policyname:'recruitment_interview_room_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_interview_room',policyname:'recruitment_interview_room_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_interviewer_group',policyname:'recruitment_interviewer_group_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_interviewer_group',policyname:'recruitment_interviewer_group_operator',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'8967b0c0a39648d52c60f02945e66729',with_check:null},
   {schemaname:'public',tablename:'recruitment_interviewer_group_member',policyname:'recruitment_interviewer_group_member_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_interviewer_group_member',policyname:'recruitment_interviewer_group_member_operator',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'8967b0c0a39648d52c60f02945e66729',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_agency_contract',policyname:'recruitment_job_agency_contract_agency_portal',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'b1b6061bdde5c878d39f9bd5d09d041c',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_agency_contract',policyname:'recruitment_job_agency_contract_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_agency_contract',policyname:'recruitment_job_agency_contract_write',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'3677331cd793fef1e7566545a844fcc5',with_check:'3677331cd793fef1e7566545a844fcc5'},
   {schemaname:'public',tablename:'recruitment_job_custom_value',policyname:'recruitment_job_custom_value_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_job_custom_value',policyname:'recruitment_job_custom_value_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'f6f39152d08872e8fdbd3e150436a9f7',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_custom_value',policyname:'recruitment_job_custom_value_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'f6f39152d08872e8fdbd3e150436a9f7',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_custom_value',policyname:'recruitment_job_custom_value_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'3c162a152542fde02485c403701f3ef2',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_member',policyname:'recruitment_job_member_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_job_member',policyname:'recruitment_job_member_screening_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'71f538efaccc97fd58ec26add34c0f49',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_member',policyname:'recruitment_job_member_self',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c3507aad03f3c5fca92b8d982ffc71dd',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_opening',policyname:'recruitment_job_opening_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_job_opening',policyname:'recruitment_job_opening_agency_portal',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'9a0b49e3595d86f7c84924065640e023',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_opening',policyname:'recruitment_job_opening_careers_lock',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'3fd5e8f0c3ae5705f68ab08c25670844',with_check:'68934a3e9455fa72420237eb05902327'},
   {schemaname:'public',tablename:'recruitment_job_opening',policyname:'recruitment_job_opening_careers_public',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'f2996ba4a4b91e7b4315850af3a22564',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_opening',policyname:'recruitment_job_opening_careers_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'3fd5e8f0c3ae5705f68ab08c25670844',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_opening',policyname:'recruitment_job_opening_referral_lock',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'1cb9d790a76af81bab26819f7d6c28d8',with_check:'68934a3e9455fa72420237eb05902327'},
   {schemaname:'public',tablename:'recruitment_job_opening',policyname:'recruitment_job_opening_referral_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'1cb9d790a76af81bab26819f7d6c28d8',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_opening',policyname:'recruitment_job_opening_response_worker_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'e72867eef3e2f87c308ab65f02c64351',with_check:null},
   {schemaname:'public',tablename:'recruitment_job_opening',policyname:'recruitment_job_opening_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'b7681b4f6ec3fd504b7f190ff05a0e7b',with_check:null},
   {schemaname:'public',tablename:'recruitment_offer',policyname:'recruitment_offer_email_worker_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'0fe942492508f8e48e8bf1477a99fc88',with_check:null},
   {schemaname:'public',tablename:'recruitment_offer',policyname:'recruitment_offer_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_offer',policyname:'recruitment_offer_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'42ecdd35c91f2106c83f16a45c73260a',with_check:null},
   {schemaname:'public',tablename:'recruitment_offer',policyname:'recruitment_offer_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'55803bfd7e0219d86eb2700db4e383d3',with_check:'7d6103c125ea2417ec46a8add3e37815'},
   {schemaname:'public',tablename:'recruitment_offer_approval',policyname:'recruitment_offer_approval_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'d1d697706d49ef5decf4df3548fa7fcc',with_check:'d1d697706d49ef5decf4df3548fa7fcc'},
   {schemaname:'public',tablename:'recruitment_offer_approval',policyname:'recruitment_offer_approval_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'3a132319c73765da514b775c5cc924c0'},
   {schemaname:'public',tablename:'recruitment_offer_approval',policyname:'recruitment_offer_approval_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'dbaa61dc9563fdb6262df6a8777982b4',with_check:null},
   {schemaname:'public',tablename:'recruitment_offer_field',policyname:'recruitment_offer_field_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_offer_field',policyname:'recruitment_offer_field_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c4102bd7c24780937e835ccfe12562f5',with_check:null},
   {schemaname:'public',tablename:'recruitment_offer_value',policyname:'recruitment_offer_value_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'7889afaba66ca31ffbb378ab3f96aefe',with_check:null},
   {schemaname:'public',tablename:'recruitment_offer_value',policyname:'recruitment_offer_value_write',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'a560a3224a45f46368cfc9934591b15e',with_check:'a560a3224a45f46368cfc9934591b15e'},
   {schemaname:'public',tablename:'recruitment_position_template',policyname:'recruitment_position_template_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_position_template_value',policyname:'recruitment_position_template_value_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_process',policyname:'recruitment_process_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_process',policyname:'recruitment_process_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_process_stage',policyname:'recruitment_process_stage_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_process_stage',policyname:'recruitment_process_stage_careers_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'db00d9cbcebdffccea695b79baad33d8',with_check:null},
   {schemaname:'public',tablename:'recruitment_process_stage',policyname:'recruitment_process_stage_referral_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'285e271992004875a59032b8ede9871f',with_check:null},
   {schemaname:'public',tablename:'recruitment_process_stage',policyname:'recruitment_process_stage_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_referral',policyname:'recruitment_referral_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'ea4b67d239ef03facaa7e8695b657792',with_check:'ea4b67d239ef03facaa7e8695b657792'},
   {schemaname:'public',tablename:'recruitment_referral',policyname:'recruitment_referral_own',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'cc55eb498d1f20b7156b3027735b3cd2',with_check:null},
   {schemaname:'public',tablename:'recruitment_referral',policyname:'recruitment_referral_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'34a7482393ad6587bb13e7691a269f29',with_check:null},
   {schemaname:'public',tablename:'recruitment_referral',policyname:'recruitment_referral_referral_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'b8b2e787d163f2341debe68bfd145627'},
   {schemaname:'public',tablename:'recruitment_referral',policyname:'recruitment_referral_referral_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'b8b2e787d163f2341debe68bfd145627',with_check:null},
   {schemaname:'public',tablename:'recruitment_referral_reward',policyname:'recruitment_referral_reward_admin_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:null},
   {schemaname:'public',tablename:'recruitment_referral_reward',policyname:'recruitment_referral_reward_decide',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'57aaf67181864842be4c02a080f3a7dc'},
   {schemaname:'public',tablename:'recruitment_referral_reward',policyname:'recruitment_referral_reward_owner',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'0676460b75f75e40337123758f5a1301',with_check:null},
   {schemaname:'public',tablename:'recruitment_referral_reward',policyname:'recruitment_referral_reward_payroll_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'4fb7b4d1a5b5fb9b53ba9c004c5c71bf',with_check:null},
   {schemaname:'public',tablename:'recruitment_referral_reward',policyname:'recruitment_referral_reward_send',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'2080dedb114f06901fdadc55edb61f1c',with_check:'59d9fac2c1b4492d61a410cc27e30ba0'},
   {schemaname:'public',tablename:'recruitment_requisition',policyname:'recruitment_requisition_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_requisition',policyname:'recruitment_requisition_approver_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'fe29afd3f8702e442dc7c63b29060a18',with_check:null},
   {schemaname:'public',tablename:'recruitment_requisition',policyname:'recruitment_requisition_approver_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'9618d6f84b62a1c2500a5cf9e13abe4d',with_check:'fe29afd3f8702e442dc7c63b29060a18'},
   {schemaname:'public',tablename:'recruitment_requisition_approval',policyname:'recruitment_requisition_approval_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'3a132319c73765da514b775c5cc924c0'},
   {schemaname:'public',tablename:'recruitment_requisition_approval',policyname:'recruitment_requisition_approval_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'0f6fb2ac882d8a6cac98ee2add055a56',with_check:null},
   {schemaname:'public',tablename:'recruitment_requisition_job',policyname:'recruitment_requisition_job_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_scorecard',policyname:'recruitment_scorecard_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'e9c764ff3c578e2191abaf2cf9b8e414',with_check:'e9c764ff3c578e2191abaf2cf9b8e414'},
   {schemaname:'public',tablename:'recruitment_scorecard',policyname:'recruitment_scorecard_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'bfe4911eac92ec6a8743233b3e462274'},
   {schemaname:'public',tablename:'recruitment_scorecard',policyname:'recruitment_scorecard_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'415746a8558581721c07dd38ca8b3323',with_check:null},
   {schemaname:'public',tablename:'recruitment_scorecard',policyname:'recruitment_scorecard_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'bfe4911eac92ec6a8743233b3e462274',with_check:'bfe4911eac92ec6a8743233b3e462274'},
   {schemaname:'public',tablename:'recruitment_screening_answer',policyname:'recruitment_screening_answer_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'f99187e51c741d7c4e60c3adf6aaf396',with_check:null},
   {schemaname:'public',tablename:'recruitment_screening_answer',policyname:'recruitment_screening_answer_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'f99187e51c741d7c4e60c3adf6aaf396',with_check:null},
   {schemaname:'public',tablename:'recruitment_screening_answer',policyname:'recruitment_screening_answer_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'5fd0bef69d986c455ee27d2389682031',with_check:'5fd0bef69d986c455ee27d2389682031'},
   {schemaname:'public',tablename:'recruitment_screening_answer',policyname:'recruitment_screening_answer_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'5fd0bef69d986c455ee27d2389682031',with_check:null},
   {schemaname:'public',tablename:'recruitment_screening_answer',policyname:'recruitment_screening_answer_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'4e87d7e0e785a4ae9ffd4ca12cfbc7ec'},
   {schemaname:'public',tablename:'recruitment_screening_answer',policyname:'recruitment_screening_answer_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'b13624fe77cecb4d5265059a36b872f3',with_check:null},
   {schemaname:'public',tablename:'recruitment_screening_request',policyname:'recruitment_screening_request_auto_close',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'af723d93f6924f7134a23f71ea40c854',with_check:'294bb6ac9c48a75931fc9c459e928c8f'},
   {schemaname:'public',tablename:'recruitment_screening_request',policyname:'recruitment_screening_request_auto_close_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'af723d93f6924f7134a23f71ea40c854',with_check:null},
   {schemaname:'public',tablename:'recruitment_screening_request',policyname:'recruitment_screening_request_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'41c09e1e4adef336704d5a7cc9a1876d',with_check:null},
   {schemaname:'public',tablename:'recruitment_screening_request',policyname:'recruitment_screening_request_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'41c09e1e4adef336704d5a7cc9a1876d',with_check:null},
   {schemaname:'public',tablename:'recruitment_screening_request',policyname:'recruitment_screening_request_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'f61ff764d9fad101903551ce6bacf308',with_check:'f61ff764d9fad101903551ce6bacf308'},
   {schemaname:'public',tablename:'recruitment_screening_request',policyname:'recruitment_screening_request_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'f61ff764d9fad101903551ce6bacf308',with_check:null},
   {schemaname:'public',tablename:'recruitment_screening_request',policyname:'recruitment_screening_request_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_screening_request',policyname:'recruitment_screening_request_operate_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:null},
   {schemaname:'public',tablename:'recruitment_screening_request',policyname:'recruitment_screening_request_operate_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'30ae093aca72c0ca77747934d82d1b07',with_check:'30ae093aca72c0ca77747934d82d1b07'},
   {schemaname:'public',tablename:'recruitment_screening_request',policyname:'recruitment_screening_request_own_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'abba5f2a064ee9ec5db871d4e3ba42f2',with_check:null},
   {schemaname:'public',tablename:'recruitment_screening_request',policyname:'recruitment_screening_request_own_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'27147d83654285812b59f81d206f6e39',with_check:'27c5afb38d45d7a6a21dad1fa5621103'},
   {schemaname:'public',tablename:'recruitment_stage',policyname:'recruitment_stage_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_stage',policyname:'recruitment_stage_careers_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'2a8e609bc9f11736faa323539bda9f02',with_check:null},
   {schemaname:'public',tablename:'recruitment_stage',policyname:'recruitment_stage_referral_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'26742543887b35b0b188a8028e53cfc1',with_check:null},
   {schemaname:'public',tablename:'recruitment_stage',policyname:'recruitment_stage_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_stage_waiting_rule',policyname:'recruitment_stage_waiting_rule_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_stage_waiting_rule',policyname:'recruitment_stage_waiting_rule_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_tag',policyname:'recruitment_tag_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_tag',policyname:'recruitment_tag_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_tag_group',policyname:'recruitment_tag_group_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_tag_group',policyname:'recruitment_tag_group_team',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'ee75d82289275822c5e29592924dd07a',with_check:null},
   {schemaname:'public',tablename:'recruitment_talent_pool',policyname:'recruitment_talent_pool_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_talent_pool',policyname:'recruitment_talent_pool_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'70563277b28eaa4273bc79c9e676e3ef',with_check:null},
   {schemaname:'public',tablename:'recruitment_talent_pool',policyname:'recruitment_talent_pool_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'70563277b28eaa4273bc79c9e676e3ef',with_check:null},
   {schemaname:'public',tablename:'recruitment_talent_pool',policyname:'recruitment_talent_pool_shared',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'610769491064a99f99078ed200d6296d',with_check:null},
   {schemaname:'public',tablename:'recruitment_talent_pool_member',policyname:'recruitment_talent_pool_member_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'0e16e679dcefbbbc94190773d236a3f2',with_check:null},
   {schemaname:'public',tablename:'recruitment_talent_pool_member',policyname:'recruitment_talent_pool_member_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'0e16e679dcefbbbc94190773d236a3f2',with_check:null},
   {schemaname:'public',tablename:'recruitment_talent_pool_member',policyname:'recruitment_talent_pool_member_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'456b44c63512330faea8c3b762b78a1c',with_check:null},
   {schemaname:'public',tablename:'recruitment_talent_pool_member',policyname:'recruitment_talent_pool_member_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'456b44c63512330faea8c3b762b78a1c'},
   {schemaname:'public',tablename:'recruitment_talent_pool_member',policyname:'recruitment_talent_pool_member_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'456b44c63512330faea8c3b762b78a1c',with_check:null},
   {schemaname:'public',tablename:'recruitment_talent_pool_share',policyname:'recruitment_talent_pool_share_admin',permissive:'PERMISSIVE',roles:'{public}',cmd:'ALL',qual:'bb4dc0e91cab08bf384b17de8a2de2b9',with_check:'bb4dc0e91cab08bf384b17de8a2de2b9'},
   {schemaname:'public',tablename:'recruitment_talent_pool_share',policyname:'recruitment_talent_pool_share_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'a6acc52c6eb18d8f4b1d79803ad45d17',with_check:null},
   {schemaname:'public',tablename:'recruitment_talent_pool_share',policyname:'recruitment_talent_pool_share_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'a6acc52c6eb18d8f4b1d79803ad45d17',with_check:null},
   {schemaname:'public',tablename:'recruitment_talent_pool_share',policyname:'recruitment_talent_pool_share_own',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c3507aad03f3c5fca92b8d982ffc71dd',with_check:null},
   {schemaname:'public',tablename:'recruitment_task_read_marker',policyname:'recruitment_task_read_marker_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'1609fc6414455e60f0dd50b1f97503dc',with_check:null},
   {schemaname:'public',tablename:'recruitment_task_read_marker',policyname:'recruitment_task_read_marker_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'1609fc6414455e60f0dd50b1f97503dc',with_check:null},
   {schemaname:'public',tablename:'recruitment_task_read_marker',policyname:'recruitment_task_read_marker_own_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'eeaa791d9950b154bbdd0d87b460bb18'},
   {schemaname:'public',tablename:'recruitment_task_read_marker',policyname:'recruitment_task_read_marker_own_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'c3507aad03f3c5fca92b8d982ffc71dd',with_check:null},
   {schemaname:'public',tablename:'recruitment_task_read_marker',policyname:'recruitment_task_read_marker_own_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'c3507aad03f3c5fca92b8d982ffc71dd',with_check:'c3507aad03f3c5fca92b8d982ffc71dd'},
   {schemaname:'public',tablename:'recruitment_to_assign',policyname:'recruitment_to_assign_clear',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'cc71ee00f03a4efc2852c2425a7a3303',with_check:null},
   {schemaname:'public',tablename:'recruitment_to_assign',policyname:'recruitment_to_assign_clear_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'cc71ee00f03a4efc2852c2425a7a3303',with_check:null},
   {schemaname:'public',tablename:'recruitment_to_assign',policyname:'recruitment_to_assign_company_delete',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'f74601a7a50a9a3e86c076d019c5ae7f',with_check:null},
   {schemaname:'public',tablename:'recruitment_to_assign',policyname:'recruitment_to_assign_company_delete_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'f74601a7a50a9a3e86c076d019c5ae7f',with_check:null},
   {schemaname:'public',tablename:'recruitment_to_assign',policyname:'recruitment_to_assign_destroy',permissive:'PERMISSIVE',roles:'{public}',cmd:'DELETE',qual:'18286ff78a420bfb9fdcf754726d19ee',with_check:null},
   {schemaname:'public',tablename:'recruitment_to_assign',policyname:'recruitment_to_assign_destroy_read',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'18286ff78a420bfb9fdcf754726d19ee',with_check:null},
   {schemaname:'public',tablename:'recruitment_to_assign',policyname:'recruitment_to_assign_insert',permissive:'PERMISSIVE',roles:'{public}',cmd:'INSERT',qual:null,with_check:'ad8a0cb3ba7533edce2354111f66a23c'},
   {schemaname:'public',tablename:'recruitment_to_assign',policyname:'recruitment_to_assign_operator',permissive:'PERMISSIVE',roles:'{public}',cmd:'SELECT',qual:'8967b0c0a39648d52c60f02945e66729',with_check:null},
   {schemaname:'public',tablename:'recruitment_to_assign',policyname:'recruitment_to_assign_update',permissive:'PERMISSIVE',roles:'{public}',cmd:'UPDATE',qual:'8967b0c0a39648d52c60f02945e66729',with_check:'8967b0c0a39648d52c60f02945e66729'},
  ];
  const isRecruitmentRelation=(rel:string)=>Object.hasOwn(recruitmentRelations,rel);
  const isRecruitmentPolicy=(row:(typeof afterPerformancePrivileges.policies)[number])=>recruitmentPolicies.some(policy=>samePolicy(policy,row));
  expect(Object.fromEntries(afterPerformancePrivileges.relations.filter(row=>isRecruitmentRelation(row.rel)).map(row=>[row.rel,{rls:row.rls,force:row.force,acl:ownerAcl(row.acl)}]))).toEqual(recruitmentRelations);
  for(const rel of Object.keys(recruitmentRelations))expect(beforePerformancePrivileges.relations.some(row=>row.rel===rel),rel).toBe(false);
  expect(afterPerformancePrivileges.columns.filter(row=>isRecruitmentRelation(row.rel)).map(row=>({rel:row.rel,col:row.col,acl:ownerAcl(row.acl)}))).toEqual(recruitmentColumns);
  expect(afterPerformancePrivileges.policies.filter(isRecruitmentPolicy).map(boardPolicyRow)).toEqual(recruitmentPolicies);
  expect(beforePerformancePrivileges.policies.filter(isRecruitmentPolicy)).toEqual([]);
  //6100–6102 and6600: assert every new security delta before excluding ONLY its exact identity below.
  //6601/6650 replace function bodies while retaining ACLs;6630–6642 add no tables or policies;6641 adds only a job-kind row.
  const approvedRelations:Record<string,{rls:boolean;force:boolean;acl:string}>={
   'app.payroll_history_native_capture':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 10400: the runs reverts returned employees to. Owner only, as the capture it completes.
   'app.payroll_history_native_return':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'payroll_history_native_payslip':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'payroll_history_native_payslip_write':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'app.reward_review_plan_company_outbox':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.reward_review_plan_write_lease':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_history_post_read_lease':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_person_history':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=a/OWNER}'},
   'reward_plan_year':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'reward_plan_year_company':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'lifecycle_personnel_completion_custody':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'probation_letter_completion_custody':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'probation_letter_personnel_proposal':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'automation_email_asset':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'automation_email_case_file':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'automation_email_hold_context':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'probation_reconciliation_intent':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'probation_reconciliation_schedule':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   // 7140 (0ec0ee00): append-only step outcomes of an Individual Transaction import.
   'payroll_txn_import_outcome':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 7450 (a1a80747): the stored outstanding-employee answer per processed run, written by payroll administrators.
   'payroll_run_outstanding':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   // 7540 (bc6b5490): the append-only CP38 correction history (no UPDATE or DELETE for the application).
   'employee_cp38_revision':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 7560 (124a979e): pending recalculation marks from saves by people without payroll administration; append and consume.
   'payroll_recalc_pending':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   // 8210 (6c833a14): Payroll Exclusion, soft removal only (no DELETE for the application).
   'payroll_exclusion':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   // 7600 (0735d1b7): append-only login merge facts; no application grant, read and written only by the 7600 definer functions.
   'app_user_merge':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 7700 (15c75a96): append-only External login deletion facts; no application grant, reached only through the 7700 definers.
   'app_user_deletion':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 7610 (2c1b2fba): a draft's profile photo, readable and written exactly where its draft is.
   'employee_draft_photo':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   // 7630 (343ae9cf): Cycle readiness sign-offs and their append-only history; no application grant, reached only through the 7630 definers.
   'reward_cycle_readiness_signoff':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_cycle_readiness_history':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8010 (3d3b46d4 + 7662ab33): one row per opening to a Company CEO; no application grant, written by app.reward_companies_open only.
   'reward_company_opening':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 7710 (9f987772): the per-transaction review creation lease; owner definers only, no application grant.
   'app.reward_config_creation_lease':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   // 7765 (production 1 Dec 2026): append-only custody of corrections a reset removed; no application grant, written only by the 7765 definer.
   'payroll_tax_basis_reset_removal':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 7950 (6cf6ad1c): the CTRO override detail rows; append-only, no application grant (written by the 7950 definer).
   'reward_decision_override':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 7960 (ae15b9d4 + 08405a0f): named seats per company and cycle settings; no application grant (7960 definers only).
   'reward_org_seat':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_cycle_setting':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8100 / 8110 (b47378d2): Access scope grants and the backfill conflict list; no application grant (8100 / 8110 definers only).
   // 8080 (44c00a5d): removed / archived set-up items; owner only, reached through the 8080 definers.
   'reward_config_item_state':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_scope_grant':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_access_backfill_conflict':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 7970 (e19d105a / 5cbc73b6): Data check certifications and Matrices revisions; no application grant, reached only through the 7970 definers.
   'reward_data_certification':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_matrix_version':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8130 (e87723c4): the reviews released before the catch-up change; no application grant, read only by the 8130 definer.
   'reward_catch_up_legacy':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 7980 (ce856fee): budget-limit exemptions per company and cycle; no application grant, reached only through the 7980 definers.
   'reward_budget_exemption':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 9110 (189d139a): budget sharing within a Business Unit; no application grant, reached only through the 9110 definers.
   'reward_budget_sharing':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_budget_sharing_company':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_budget_sharing_evidence':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_budget_transfer':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_budget_transfer_event':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8170 (3ce28eef): the year cycle, the list last seen and the organisation changes; no application grant (8170 definers only).
   'reward_year_cycle':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_org_seen':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_org_change':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8270 (182c7136): the reward year's data state, the nightly sync runs, each review's update and the kept earlier sources; no application grant (8270 definers and the held sync only).
   'reward_year_data':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_data_sync_run':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_unit_data_update':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_entry_source_prior':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8860 (fc1ce5ce, renumbered from 8560): Refresh data requests and each review's last check; no application grant (8860 definers only).
   'reward_data_sync_request':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_unit_data_check':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8290 (36a2e10b + a40dcebd): the rating table, the YER Branch values and the legacy list; no application grant (8290 definers only).
   'reward_branch_rating':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_yer_branch':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_branch_legacy':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8300 (02e2e6f6): the closed-run change log; append (SELECT, INSERT) and consume (UPDATE of the two consumed columns only).
   'app.payroll_closed_run_change':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 8410 (5932fc04): the IR / ER case list; no application grant, reached only through the 8410 definers.
   'reward_er_case':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8630 (87757bca): a run's background publication; no application grant, reached only through the 8630 definers.
   'company_organisation_publication':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8870 (27025296): each company's bonus structure for a reward year; no application grant (8870 definers only).
   'reward_company_bonus_structure':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8880 (0015f666): the cycle timeline's items and step names; no application grant (8880 definers only).
   'reward_cycle_timeline_item':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8930 (5b6320fd, renumbered from 8730): the Personnel export's file parts; no application grant, reached only through the 8930 definers.
   'app.personnel_details_export_part':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 10200 (383bf151, renumbered from 10170): the Attendance Breakdown export's file parts; no application grant, reached only through the 10200 definers.
   'app.attendance_breakdown_export_part':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 8970 (d2736b4c, renumbered from 8810): the leave approval CC queue; the application reads it (administrators' companies), the definers write it.
   'leave_approval_cc_delivery':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   // 8990 (d2736b4c part 2): leave type approval rules and the tenant's cutover; the application reads and inserts
   // (administrators of the rows' companies), and may only stamp a rule superseded (column grant below). No DELETE.
   // 10540 (board a32e894e) adds DELETE: a rule version goes with its leave type, and only then (the deferred guard).
   'leave_approval_rule':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'leave_approval_rule_cutover':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 11060 (board 86f2a191): the order of the leave approval workflows, the companies of each, and which were ever used.
   'leave_approval_workflow_order':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'leave_approval_template_company':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'leave_workflow_use':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 9010 (6b85f06a): the one-time carry-over list and the access list reviews; no application grant (9010 definers only).
   'reward_access_carryover':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'reward_access_review':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 9150 (a8305c22, renumbered from 9090): error records and their append-only notes; no application grant, reached only through the 9150 definers.
   'app.error_record':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.error_record_note':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 9500 (AI-native S6b, provisional): each company's strict-disclosure setting; no application grant (9500 definers only).
   'app.ai_disclosure_setting':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 9510 (AI-native rebuild S3): the change review record, its sealed input and its approvers; forced row security and
   // no application grant, reached only through the 9510 definers and the retention runner's own session.
   'app.ai_change_review':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.ai_change_review_pending':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.ai_change_review_approver':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   // 9520 (AI-native rebuild S4): the release gate, named agents, runs and steps; forced row security and no application
   // grant, reached only through the 9520 definers (and, for the gate and waiting runs, the owner's own session).
   'app.ai_agent_release_gate':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.ai_agent':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.ai_agent_run':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.ai_agent_run_step':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   // 9540 (AI-native rebuild S7): a run's goal; forced row security and no application grant, reached only through the
   // 9540 definers. The resume tick's expiry watermark (PR 515 review round 2, item 2): one row, forced row security and
   // no grant, read and moved only in the owner's own session.
   'app.ai_agent_run_goal':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   'app.ai_agent_run_expiry_sweep':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER}'},
   // 10040 (16282297): a named selection's employees, per rule version; row security on, not forced (as its rule's
   // table), and the application reads and writes it under the four policies registered below.
   'entitlement_eligibility_member':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   // 10130 (board 773bab8f): Support Tickets. Tickets: read, insert, update (drafts, the writer's two answers, the desk) and
   // delete (drafts only, by policy). Messages, files and history: append-only (read, insert). Staged uploads: the
   // uploader's own. The counter: owner only, written by the guard trigger.
   'support_ticket':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'support_ticket_counter':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'support_ticket_message':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'support_ticket_attachment':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'support_ticket_event':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'support_ticket_upload':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   // 10190 (f03e1456): the leave reason list; row security on, not forced (as leave_type). The application reads,
   // inserts and updates it under the three policies registered below, and has no DELETE: a reason is never deleted.
   'leave_reason':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   // 10930 (df384f3d): the reasons ticked for a leave type; row security on, not forced (as leave_type and leave_reason). The
   // application reads, adds and removes a row and never changes one.
   'leave_type_reason':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   // 11080 (dea9ee30): when a leave type's entitlement is added by itself; row security on, not forced (as leave_type). The
   // application reads, adds and changes a row and never deletes one: turning a schedule off keeps it.
   'leave_type_schedule':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   // 11150 (1472380d): the employees taken out of a table chosen by group; row security on, not forced (as the member table).
   // The application adds and removes a row and never changes one, so there is no UPDATE grant.
   'entitlement_eligibility_exclusion':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   // 11170 (80f9d462): from which day a leave type gives a part of the year; row security on, not forced (as leave_type). The
   // application reads and adds a row and never changes or removes one.
   'leave_type_proration_rule':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 10180 (6e7d2d2f): the eight Payroll Transaction Submission tables; row security on, not forced, and the application
   // writes only what each flow needs (versions and actions are append-only, submissions are never deleted).
   'payroll_txn_submitter_grant':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'payroll_txn_submitter_pay_item':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'payroll_txn_submission_reviewer':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'payroll_txn_submission':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'payroll_txn_submission_line':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'payroll_txn_submission_line_version':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'payroll_txn_submission_attachment':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'payroll_txn_submission_action':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 10210 (6e7d2d2f owner answers): the company's cut-off day; administrators insert and change it, never delete.
   'payroll_txn_submission_setting':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   // 10480 (6e7d2d2f revision 2): configurations with their Pay Items and Master Persons (added and removed), and what each
   // submission was sent under (written only by app.payroll_txn_submission_record_use).
   'payroll_txn_submission_config':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'payroll_txn_submission_config_pay_item':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'payroll_txn_submission_config_master':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'payroll_txn_submission_config_use':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   // 10490 (stage 2): the latest check before transfer and what it found per row (removed only by the owner's retention job).
   'payroll_txn_submission_check':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'payroll_txn_submission_check_line':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   // 10270 (AI-native P1-6): a team's autonomy choice (never deleted) and its people (added and removed).
   'ai_team_setting':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   'ai_team_member':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   // 10330 (7ee0135e Stage 2): write-once period tables; administrators read and insert, only replaced_at changes, never deleted.
   'benefit_period_snapshot':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 10700 (7ee0135e revision 3): a leave benefit date; read and inserted, only ended later (three columns below), never deleted.
   'employment_leave_benefit_date':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 10710 (PR 718): Performance Core. Read by the application; a correction updates named columns only (below) and adds its audit row; no DELETE.
   'onehr_kpi_line':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_kpi_plan':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_kpi_correction':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'onehr_result_history':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   // 12010 to 12030: Performance Year-End. The inputs and the people are read only; the release writes its own rows; the queue is closed to the application.
   'onehr_ye_person':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_cycle':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_user_role':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_user_role_module':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_cycle_exclusion':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_cycle_participant':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_offline_result':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_app_setting':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_assignment':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_pbt_achievement':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_cycle_module':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_buceo_seat':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_chair_lock':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_offline_band':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'onehr_ye_report_release':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'onehr_ye_result_release':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'onehr_ye_talent_release':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'onehr_ye_leader_release':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'onehr_ye_result_pin':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'onehr_ye_rating_record':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_pm_group_member':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_tb_round':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_calib_unit_join':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_activity_log':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=a/OWNER}'},
   'onehr_ye_pm_bg_config':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_kpi_target':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_kpi_target_approver':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_kpi_approval':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_kpi_result':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_kpi_nr':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_cycle_band':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_cycle_band_rule':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_cycle_band_rule_dept':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_cycle_band_rule_person':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_rating_band':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_band_rule':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_band_rule_dept':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_split_year':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_calib_session':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_calib_adjustment':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_group_lock':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_bu_lock':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_late_band_pin':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_pm_group':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_calib_bu_group':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_calib_bu_group_unit':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_calib_bu_group_person':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_calib_bu_group_left':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_calib_bu_group_out':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_calib_bu_panel':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_calib_bu_panel_unit':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_calib_bu_panel_weight':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_talent_history':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_response':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_cycle_statement':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_tc_assessment':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_tc_assignment':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_tc_score':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_tc_band_weight':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=r/OWNER}'},
   'onehr_ye_repin_queue':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // The number columns' own sequences: the application needs, and holds, no grant on them.
   ...Object.fromEntries([
    'onehr_ye_activity_log_id_seq', 'onehr_ye_assignment_id_seq', 'onehr_ye_band_rule_dept_seq_seq', 'onehr_ye_band_rule_id_seq',
    'onehr_ye_bu_lock_id_seq', 'onehr_ye_buceo_seat_seq_seq', 'onehr_ye_calib_adjustment_id_seq', 'onehr_ye_calib_bu_group_id_seq',
    'onehr_ye_calib_bu_panel_id_seq', 'onehr_ye_calib_session_id_seq', 'onehr_ye_cycle_band_rule_dept_seq_seq', 'onehr_ye_cycle_band_rule_id_seq',
    'onehr_ye_group_lock_id_seq', 'onehr_ye_kpi_nr_id_seq', 'onehr_ye_kpi_target_id_seq', 'onehr_ye_late_band_pin_id_seq',
    'onehr_ye_offline_result_id_seq', 'onehr_ye_pm_group_id_seq', 'onehr_ye_pm_group_member_id_seq', 'onehr_ye_rating_band_id_seq',
    'onehr_ye_repin_queue_id_seq', 'onehr_ye_split_year_id_seq', 'onehr_ye_talent_history_id_seq',
   ].map(rel=>[rel,{rls:false,force:false,acl:null}])),
   // 10460 (cd72cebb Stage 2): a shift's Auto Pre-Planned Overtime setting; append-only, so inserted and read, never changed or deleted.
   'shift_auto_overtime':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 10460 (cd72cebb Stage 2): what each run of its job did; append-only as well.
   'shift_auto_overtime_run':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 10470 (cd72cebb Stage 1): the check before a shift's overtime windows end; read and inserted, only its result (completed_at, settings_digest) is set later, never deleted.
   'shift_ot_window_comparison':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'shift_ot_window_comparison_company':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'shift_ot_window_comparison_line':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'shift_ot_window_comparison_acceptance':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'shift_ot_window_comparison_company_acceptance':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 10280 (AI-native P1-7): a team's standard minutes per kind of work, set by a Workforce insights holder.
   'ai_team_standard_time':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   // 10420: one row per deciding transaction of an approver outside the reporting line; reached only through its two functions.
   'app.leave_decision_window':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   // 10440 (board 94b2edd0): the overtime rules check and switch. Written once; only completed_at is ever updated.
   'overtime_rules_comparison':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'overtime_rules_comparison_line':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'overtime_rules_comparison_amount':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'overtime_rules_comparison_acceptance':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'overtime_rules_comparison_group_acceptance':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'overtime_rules_switch':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 10500 (AI-native P4-3): a customer's own teams, archived and never deleted.
   'ai_own_team':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   // 10570 (board cc6006e7): the employees ticked as the only ones who may ask for a replacement credit.
   'toil_request_member':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   // 10630 (board 85115f2d): Hiring Default Templates, kept, changed and deleted by an administrator.
   'hiring_default_template':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'employee_draft_hiring_template':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 11050 (board 59c30760): the generator's templates, the companies they name (never updated by the application) and its switch (never deleted).
   'work_email_template':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arwd/OWNER}'},
   'work_email_template_company':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
   'work_email_setting':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=arw/OWNER}'},
   // 10640 (board 9f7e15ef stage 2): one Self Overtime application of several dates; inserted and read, never changed or deleted.
   'overtime_application':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 10660 (board 4972accf): API Builder. Row security for the application, not forced (the owner-run secret definers and
   // company guard see every row); no DELETE; UPDATE by named column only (approvedColumns); the sealed secrets have no application grant at all.
   'api_connection':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'api_connection_version':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'api_connection_secret':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
   'api_action':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'api_action_version':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'api_approval':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'api_run':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'api_run_batch':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 10780 (board b0cdd1da): OT Claimable Condition. Read and inserted, never deleted; only a template changes, by named column (approvedColumns).
   'overtime_claim_template':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'overtime_claim_template_version':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'overtime_claim_version_salary':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'overtime_claim_decision':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   // 10780 end.
   // 10890 (board 9f9e4adb): settings are only added; the dates behind a payroll line are added and removed with it, never changed.
   'attendance_deduction_revision':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'payroll_attendance_deduction_day':{rls:true,force:false,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ard/OWNER}'},
  };
  const isApprovedRelation=(rel:string)=>Object.hasOwn(approvedRelations,rel);
  expect(Object.fromEntries(afterPerformancePrivileges.relations.filter(row=>isApprovedRelation(row.rel)).map(row=>[row.rel,{rls:row.rls,force:row.force,acl:ownerAcl(row.acl)}]))).toEqual(approvedRelations);
  expect(beforePerformancePrivileges.relations.filter(row=>isApprovedRelation(row.rel))).toEqual([]);
  // 8330 (6c833a14 follow-up): the application role never holds DELETE (or TRUNCATE, REFERENCES, TRIGGER) on
  // payroll_exclusion; removal is soft. This cleanroom has no ALTER DEFAULT PRIVILEGES, so the installations' leak is
  // reproduced here (the owner grants what deploy/bootstrap-db.sql's default privileges would have) and 8330's exact
  // bytes must take it away again, leaving SELECT, INSERT and UPDATE.
  const exclusionPrivileges=async()=>(await storage.client`select p.privilege,has_table_privilege('ai_hr_app','public.payroll_exclusion',p.privilege) as held
   from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) with ordinality p(privilege,ord) order by p.ord`)
   .map(row=>[row.privilege,row.held]);
  const exclusionDesign=[['SELECT',true],['INSERT',true],['UPDATE',true],['DELETE',false],['TRUNCATE',false],['REFERENCES',false],['TRIGGER',false]];
  expect(await exclusionPrivileges()).toEqual(exclusionDesign);
  await storage.client`grant delete,truncate,references,trigger on public.payroll_exclusion to ai_hr_app`;
  expect((await exclusionPrivileges()).filter(([,held])=>held)).toHaveLength(7);
  await storage.client.unsafe(readFileSync('db/migrations/8330_payroll_exclusion_revoke_delete.sql','utf8'));
  expect(await exclusionPrivileges()).toEqual(exclusionDesign);
  const exclusionAcl=(snapshot:typeof afterPerformancePrivileges)=>snapshot.relations.find(row=>row.rel==='payroll_exclusion')?.acl;
  expect(exclusionAcl(await privileges())).toBe(exclusionAcl(afterPerformancePrivileges));
  const approvedColumns=[
   // 10660 (4972accf): what the API Builder services change; never an author, a digest, a salt or a run's outcome.
   ...['approved_connection_version_id','approved_version_id','company_ids','current_version_id','deleted_at','name','paused_at','updated_at'].map(col=>({rel:'api_action',col,acl:'{ai_hr_app=w/OWNER}'})),
   ...['decided_at','decided_by','decision_note','outcome'].map(col=>({rel:'api_approval',col,acl:'{ai_hr_app=w/OWNER}'})),
   ...['archived_at','company_ids','current_version_id','name','updated_at'].map(col=>({rel:'api_connection',col,acl:'{ai_hr_app=w/OWNER}'})),
   ...['batches','bulk_job_id','records','started_at','state'].map(col=>({rel:'api_run',col,acl:'{ai_hr_app=w/OWNER}'})),
   // 8300 (02e2e6f6): Unlock stamps a change consumed; no other column of the log is ever updated.
   ...['consumed_at','consumed_by_history_id'].map(col=>({rel:'app.payroll_closed_run_change',col,acl:'{ai_hr_app=w/OWNER}'})),
   // 10330 (7ee0135e Stage 2): a recorded period is only ever stamped replaced.
   {rel:'benefit_period_snapshot',col:'replaced_at',acl:'{ai_hr_app=w/OWNER}'},
   // 10700 (7ee0135e revision 3): a leave benefit date is only ever ended.
   ...['ended_at','ended_by','ended_kind'].map(col=>({rel:'employment_leave_benefit_date',col,acl:'{ai_hr_app=w/OWNER}'})),
   // 8990 (d2736b4c part 2): a rule version is only ever stamped superseded.
   ...['superseded_at','superseded_by'].map(col=>({rel:'leave_approval_rule',col,acl:'{ai_hr_app=w/OWNER}'})),
   // 11060 (board 86f2a191): of the order row only its version, and who moved it when, ever change.
   ...['changed_at','changed_by','version'].map(col=>({rel:'leave_approval_workflow_order',col,acl:'{ai_hr_app=w/OWNER}'})),
   // 10710 (PR 718): what a super admin's correction may change.
   ...['csf_label','description','kpi_name','method','mid_year_target','position','unit','updated_at','weight','year_end_target'].map(col=>({rel:'onehr_kpi_line',col,acl:'{ai_hr_app=w/OWNER}'})),
   ...['education_10','experience_70','exposure_20','updated_at'].map(col=>({rel:'onehr_kpi_plan',col,acl:'{ai_hr_app=w/OWNER}'})),
   // 12010 (Performance Year-End): a release stamps when a rating record's organisation was frozen.
   {rel:'onehr_ye_rating_record',col:'org_frozen_at',acl:'{ai_hr_app=w/OWNER}'},
   // 10780 (board b0cdd1da): OT Claimable Condition. What the service changes on a template; never its place, its author or its tenant.
   ...['active','all_companies','code','company_ids','current_version_id','deleted_at','deleted_by','updated_at','updated_by'].map(col=>({rel:'overtime_claim_template',col,acl:'{ai_hr_app=w/OWNER}'})),
   // 10780 end.
   // 10440 (board 94b2edd0): a check is only ever stamped finished.
   {rel:'overtime_rules_comparison',col:'completed_at',acl:'{ai_hr_app=w/OWNER}'},
   ...['company_id','employment_id','id','kind','source','superseded_at','tenant_id','year'].map(col=>({rel:'reward_person_history',col,acl:col==='superseded_at'?'{ai_hr_app=rw/OWNER}':'{ai_hr_app=r/OWNER}'})),
   // 10470 (cd72cebb Stage 1): a check of a shift's overtime windows is only ever stamped finished.
   ...['completed_at','settings_digest'].map(col=>({rel:'shift_ot_window_comparison',col,acl:'{ai_hr_app=w/OWNER}'})),
  ];
  expect(afterPerformancePrivileges.columns.filter(row=>isApprovedRelation(row.rel)).map(row=>({...row,acl:ownerAcl(row.acl)}))).toEqual(approvedColumns);
  expect(beforePerformancePrivileges.columns.filter(row=>isApprovedRelation(row.rel))).toEqual([]);
  // PostgreSQL locale ordering treats punctuation differently from JavaScript; compare exact rows in one deterministic order.
  // The same grants, compared as a set: 7240 grants them in an unordered loop, so the stored order follows the server's
  // internal role numbers. Every grantee, right and grantor is still compared, none may be missing or extra.
  const grantSet=(acl:string|null)=>acl===null?null:acl.replace(/^\{|\}$/g,'').split(',').sort();
  expect(afterPerformancePrivileges.functions.filter(row=>approvedFunctions.some(expected=>expected.fn===row.fn)).map(row=>({fn:row.fn,acl:grantSet(ownerAcl(row.acl))})).sort((a,b)=>a.fn<b.fn?-1:a.fn>b.fn?1:0))
   .toEqual(approvedFunctions.map(row=>({fn:row.fn,acl:grantSet(row.acl??(row.app?'{OWNER=X/OWNER,ai_hr_app=X/OWNER}':'{OWNER=X/OWNER}'))})).sort((a,b)=>a.fn<b.fn?-1:a.fn>b.fn?1:0));
  //6690–6699: literal financial/source ownership DDL, independent of the observed upgraded catalogue.
  // The migration author cannot bless its bridge from its final ACL: the separate restricted-owner
  // prefix rehearsal asserts the two predecessor role lists BEFORE6695 and then their literal union.
  expect(await storage.client`select schemaname,tablename,policyname from pg_policies where schemaname='app' and tablename='payroll_history_native_capture'`).toEqual([]);
  const captureColumns:[string,string,boolean,string|null][]=[
   ['snapshot_id','uuid',true,null],['tenant_id','uuid',true,null],['record_id','uuid',true,null],['attempt_id','uuid',true,null],
   ['baseline_batch_id','uuid',true,null],['source_batch_id','uuid',true,null],['source_employment_id','uuid',true,null],
   ['source_payslip_id','uuid',true,null],['source_version','integer',true,null],['source_hash','text',true,null],
   ['created_by','uuid',true,null],['created_at','timestamp with time zone',true,'now()'],
  ];
  expect(await storage.client`select a.attname::text as name,format_type(a.atttypid,a.atttypmod) as type,a.attnotnull as "notNull",a.attgenerated::text as generated,pg_get_expr(d.adbin,d.adrelid) as expression from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid='app.payroll_history_native_capture'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum`)
   .toEqual(captureColumns.map(([name,type,notNull,expression])=>({name,type,notNull,generated:'',expression})));
  expect(await storage.client`select a.attname::text as name,format_type(a.atttypid,a.atttypmod) as type,a.attnotnull as "notNull",a.attgenerated::text as generated,pg_get_expr(d.adbin,d.adrelid) as expression from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid='public.payroll_history_import_revision'::regclass and a.attname in('maintenance','native_source') order by a.attnum`)
   .toEqual(['maintenance','native_source'].map(name=>({name,type:'jsonb',notNull:false,generated:'',expression:null})));
  const captureKeys=[
   {name:'payroll_history_native_capture_pkey',kind:'p',columns:['snapshot_id']},
   {name:'payroll_history_native_capture_record_id_key',kind:'u',columns:['record_id']},
   {name:'payroll_history_native_capture_origin',kind:'u',columns:['tenant_id','source_batch_id','source_employment_id']},
  ].sort((a,b)=>a.name<b.name?-1:1);
  expect(await storage.client`select con.conname::text as name,con.contype::text as kind,array(select a.attname::text from unnest(con.conkey) with ordinality k(num,ord) join pg_attribute a on a.attrelid=con.conrelid and a.attnum=k.num order by k.ord) as columns from pg_constraint con where con.conrelid='app.payroll_history_native_capture'::regclass and con.contype in('p','u') order by con.conname`).toEqual(captureKeys);
  const captureFks=[
   ['snapshot_id','payroll_history_import_snapshot','c',true],['tenant_id','tenant','a',false],['record_id','payroll_history_import_record','a',false],
   ['attempt_id','payroll_history_import_attempt','a',false],['baseline_batch_id','payroll_batch','c',false],['created_by','app_user','a',false],
  ] as const;
  expect(await storage.client`select con.conname::text as name,con.confrelid::regclass::text as target,con.confdeltype::text as "delete",con.confupdtype::text as "update",con.condeferrable as deferrable,con.condeferred as deferred,con.convalidated as validated,array(select a.attname::text from unnest(con.conkey) with ordinality k(num,ord) join pg_attribute a on a.attrelid=con.conrelid and a.attnum=k.num order by k.ord) as columns,array(select a.attname::text from unnest(con.confkey) with ordinality k(num,ord) join pg_attribute a on a.attrelid=con.confrelid and a.attnum=k.num order by k.ord) as "targetColumns" from pg_constraint con where con.conrelid='app.payroll_history_native_capture'::regclass and con.contype='f' order by con.conname`)
   .toEqual(captureFks.map(([column,target,action,deferred])=>({name:'payroll_history_native_capture_'+column+'_fkey',target,delete:action,update:'a',deferrable:deferred,deferred,validated:true,columns:[column],targetColumns:['id']})).sort((a,b)=>a.name<b.name?-1:1));
  // Original native IDs deliberately have no FK: resetting/deleting an original run must retain evidence.
  const captureIndexes=captureKeys.map(key=>({name:key.name,unique:true,primary:key.kind==='p',columns:key.columns,method:'btree'}));
  captureIndexes.push({name:'payroll_history_native_capture_source',unique:false,primary:false,columns:['tenant_id','source_batch_id','record_id'],method:'btree'});
  expect(await storage.client`select idx.relname::text as name,i.indisunique as "unique",i.indisprimary as "primary",array(select a.attname::text from unnest(i.indkey) with ordinality k(num,ord) join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.num order by k.ord) as columns,am.amname::text as method from pg_index i join pg_class idx on idx.oid=i.indexrelid join pg_am am on am.oid=idx.relam where i.indrelid='app.payroll_history_native_capture'::regclass order by idx.relname`)
   .toEqual(captureIndexes.sort((a,b)=>a.name<b.name?-1:1));
  const historyChecks=await storage.client.begin(async tx=>{
   await tx`create temporary table maintenance_admission_reference(maintenance jsonb check(maintenance is null or coalesce((jsonb_typeof(maintenance)='object' and maintenance->>'version'='1' and maintenance->'state'->>'version'='1' and jsonb_typeof(maintenance->'state'->'chains')='object' and length(btrim(maintenance->>'reason')) between 1 and 2000),false)),native_source jsonb check(native_source is null or (jsonb_typeof(native_source)='object' and native_source->>'version'='1' and native_source->>'sourceHash' ~ '^[0-9a-f]{64}$')),source_version integer check(source_version>0),source_hash text check(source_hash ~ '^[0-9a-f]{64}$'))`;
   const rows=await tx<{name:string;definition:string}[]>`select conname::text as name,pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='pg_temp.maintenance_admission_reference'::regclass order by conname`;
   await tx`drop table maintenance_admission_reference`;return new Map(rows.map(row=>[row.name.replace('maintenance_admission_reference_',''),row.definition]));
  });
  for(const [relation,name,suffix] of [
   ['public.payroll_history_import_revision','payroll_history_import_revision_maintenance_check','maintenance_check'],
   ['public.payroll_history_import_revision','payroll_history_native_source_shape','native_source_check'],
   ['app.payroll_history_native_capture','payroll_history_native_capture_source_version_check','source_version_check'],
   ['app.payroll_history_native_capture','payroll_history_native_capture_source_hash_check','source_hash_check'],
  ])expect(await storage.client`select pg_get_constraintdef(oid) as definition from pg_constraint where conrelid=${relation}::regclass and conname=${name}`).toEqual([{definition:historyChecks.get(suffix)}]);
  const nativeViews=[
   {name:'payroll_history_native_payslip',predicate:'app.payroll_history_native_artifact_allowed(p.batch_id,p.employment_id,p.id)',check:false},
   {name:'payroll_history_native_payslip_write',predicate:'app.payroll_history_native_write_allowed(p.batch_id,p.employment_id,p.id)',check:true},
  ];
  const nativeColumns=['id','tenant_id','batch_id','employment_id','basic_salary','allowance','overtime_pay','gross_pay','statutory','other_deductions','total_deductions','net_pay','employer_cost','created_at','bonus','days_worked','version','coverage_from','coverage_to'];
  for(const view of nativeViews){
   const definition=await storage.client.begin(async tx=>{
    await tx.unsafe('create temporary view native_admission_reference with(security_barrier=true) as select p.* from public.payslip p where p.tenant_id=app.current_tenant_id() and '+view.predicate+(view.check?' with cascaded check option':''));
    const [row]=await tx<{definition:string}[]>`select pg_get_viewdef('pg_temp.native_admission_reference'::regclass,true) as definition`;await tx`drop view native_admission_reference`;return row.definition;
   });
   const actualViews=await storage.client<{definition:string;options:string[]}[]>`select pg_get_viewdef(c.oid,true) as definition,c.reloptions as options from pg_class c where c.oid=${'public.'+view.name}::regclass`;
   expect(actualViews.map(row=>({...row,options:[...row.options].sort()})))
    .toEqual([{definition,options:(view.check?['security_barrier=true','check_option=cascaded']:['security_barrier=true']).sort()}]);
   expect(await storage.client`select a.attname::text as name from pg_attribute a where a.attrelid=${'public.'+view.name}::regclass and a.attnum>0 and not a.attisdropped order by a.attnum`).toEqual(nativeColumns.map(name=>({name})));
  }
  const historyTriggers=[
   {rel:'app.payroll_history_native_capture',name:'payroll_history_native_capture_frozen',kind:27,fn:'app.payroll_history_native_capture_immutable()'},
   {rel:'bulk_job',name:'payroll_history_reviewed_job_admission',kind:7,fn:'app.payroll_history_reviewed_job_admission()'},
   ...['payroll_batch','payslip','payroll_history_import_record','payroll_history_import_snapshot','payroll_history_import_revision'].map(rel=>({rel,name:'aaa_'+rel+'_history_stage_mutation',kind:27,fn:'app.payroll_history_stage_mutation()'})),
   {rel:'payroll_history_import_revision',name:'payroll_history_legacy_revert_step_binding',kind:7,fn:'app.payroll_history_legacy_revert_step_bind()'},
   {rel:'payroll_history_import_revision',name:'payroll_history_maintenance_revision_binding',kind:7,fn:'app.payroll_history_maintenance_revision_bind()'},
   {rel:'payroll_history_import_revision',name:'payroll_history_maintenance_state_binding',kind:7,fn:'app.payroll_history_maintenance_state_bind()'},
   {rel:'payroll_history_import_revision',name:'payroll_history_native_revision_binding',kind:7,fn:'app.payroll_history_native_revision_guard()'},
   {rel:'payslip',name:'payroll_history_retained_insert_custody',kind:5,fn:'app.payroll_history_retained_insert_custody()'},
  ].map(row=>({...row,enabled:'O',condition:null,args:0})).sort((a,b)=>a.rel===b.rel?(a.name<b.name?-1:1):a.rel<b.rel?-1:1);
  expect(await storage.client`select t.tgrelid::regclass::text as rel,t.tgname::text as name,t.tgtype::integer as kind,t.tgfoid::regprocedure::text as fn,t.tgenabled::text as enabled,pg_get_expr(t.tgqual,t.tgrelid) as condition,t.tgnargs::integer as args from pg_trigger t where t.tgname=any(${historyTriggers.map(trigger=>trigger.name)}::text[]) order by t.tgrelid::regclass::text,t.tgname`).toEqual(historyTriggers);
  // 10400: the one revision trigger with a WHEN clause, which pg_get_expr cannot print; its owner-only table has no policy.
  expect(await storage.client`select t.tgtype::integer as kind,t.tgenabled::text as enabled,pg_get_triggerdef(t.oid) as definition from pg_trigger t where t.tgname='payroll_history_native_return'`)
   .toEqual([{kind:5,enabled:'O',definition:"CREATE TRIGGER payroll_history_native_return AFTER INSERT ON public.payroll_history_import_revision FOR EACH ROW WHEN (((new.kind = 'revert'::text) AND (new.snapshot_id IS NOT NULL))) EXECUTE FUNCTION app.payroll_history_native_return_record()"}]);
  expect(await storage.client`select policyname from pg_policies where schemaname='app' and tablename='payroll_history_native_return'`).toEqual([]);
  expect(await storage.client`select con.conname::text as name,con.contype::text as kind,con.confrelid::regclass::text as target,con.confdeltype::text as "delete",con.convalidated as validated from pg_constraint con where con.conrelid='app.payroll_history_native_return'::regclass and con.contype in('p','f') order by con.conname`).toEqual([
   {name:'payroll_history_native_return_pkey',kind:'p',target:'-',delete:' ',validated:true},
   {name:'payroll_history_native_return_revision_id_fkey',kind:'f',target:'payroll_history_import_revision',delete:'c',validated:true},
   {name:'payroll_history_native_return_tenant_id_fkey',kind:'f',target:'tenant',delete:'c',validated:true}]);
  // A normal AFTER trigger is insufficient: the accepted revision is written after the payslip
  // in the same worker step, so custody must be a real, initially deferred constraint trigger.
  expect(await storage.client`select t.tgconstraint<>0 as "constraint",t.tgisinternal as internal,t.tgdeferrable as deferrable,t.tginitdeferred as deferred from pg_trigger t where t.tgrelid='public.payslip'::regclass and t.tgname='payroll_history_retained_insert_custody'`)
   .toEqual([{constraint:true,internal:false,deferrable:true,deferred:true}]);
  //6610/6613 add only these three private/checked tables and one nullable canonical-version column.
  // Types/defaults/generated markers are a literal schema review, separate from SQL source hash admission.
  const templateColumnPlan:Record<string,readonly [string,string,boolean,string,string|null][]>= {
   automation_email_asset:[
    ['id','uuid',true,'','gen_random_uuid()'],['tenant_id','uuid',true,'',null],['template_id','uuid',true,'',null],['module','text',true,'',null],['kind','text',true,'',null],['filename','text',true,'',null],['mime_type','text',true,'',null],['content','bytea',true,'',null],['content_hash','text',false,'s',"encode(sha256(content), 'hex'::text)"],['uploaded_by','uuid',true,'',null],['uploaded_by_name','text',true,'',null],['created_at','timestamp with time zone',true,'','now()'],
   ],
   automation_email_case_file:[
    ['id','uuid',true,'','gen_random_uuid()'],['tenant_id','uuid',true,'',null],['case_id','uuid',true,'',null],['template_id','uuid',true,'',null],['slot_id','uuid',true,'',null],['filename','text',true,'',null],['mime_type','text',true,'',null],['content','bytea',true,'',null],['content_hash','text',false,'s',"encode(sha256(content), 'hex'::text)"],['uploaded_by','uuid',true,'',null],['created_at','timestamp with time zone',true,'','now()'],
   ],
   automation_email_hold_context:[
    ['run_id','uuid',true,'',null],['tenant_id','uuid',true,'',null],['case_id','uuid',true,'',null],['template_id','uuid',true,'',null],['facts','jsonb',true,'',null],['needs_check','boolean',true,'','false'],['checked_at','timestamp with time zone',false,'',null],['created_at','timestamp with time zone',true,'','now()'],
   ],
   lifecycle_personnel_completion_custody:[
    ["id","uuid",true,'',"gen_random_uuid()"],
    ["tenant_id","uuid",true,'',null],
    ["case_id","uuid",true,'',null],
    ["document_id","text",true,'',null],
    ["case_revision","integer",true,'',null],
    ["actor_user_id","uuid",false,'',null],
    ["transaction_id","xid8",true,'',null],
    ["operation","text",true,'',null],
    ["before_hash","text",true,'',null],
    ["after_hash","text",true,'',null],
    ["created_at","timestamp with time zone",true,'',"now()"],
   ],
   probation_letter_completion_custody:[
    ['id','uuid',true,'','gen_random_uuid()'],['tenant_id','uuid',true,'',null],['part_id','uuid',true,'',null],['actor_user_id','uuid',true,'',null],['transaction_id','xid8',true,'',null],['part_revision','integer',true,'',null],['before_hash','text',true,'',null],['after_hash','text',true,'',null],['operation','text',true,'',null],['created_at','timestamp with time zone',true,'','now()'],
   ],
   probation_letter_personnel_proposal:[
    ['id','uuid',true,'','gen_random_uuid()'],['tenant_id','uuid',true,'',null],['part_id','uuid',true,'',null],['field_id','text',true,'',null],['field_key','text',true,'',null],['before_value','text',true,'',"''::text"],['after_value','text',true,'',null],['source_fingerprint','text',true,'',null],['status','text',true,'',"'proposed'::text"],['provenance','jsonb',true,'',null],['history','jsonb',true,'',"'[]'::jsonb"],['reviewed_by','uuid',false,'',null],['reviewed_at','timestamp with time zone',false,'',null],['created_at','timestamp with time zone',true,'','now()'],['updated_at','timestamp with time zone',true,'','now()'],
    ['review_transaction','xid8',false,'',null],['review_actor','uuid',false,'',null],['review_source_before','text',false,'',null],['review_part_revision','integer',false,'',null],['review_mode','text',false,'',null],
   ],
  };
  const templateColumns=await storage.client`select c.relname::text as rel,a.attname::text as name,format_type(a.atttypid,a.atttypmod) as type,a.attnotnull as "notNull",a.attgenerated::text as generated,pg_get_expr(d.adbin,d.adrelid) as expression
   from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
   where n.nspname='public' and c.relname=any(${Object.keys(templateColumnPlan)}::text[]) and a.attnum>0 and not a.attisdropped order by c.relname,a.attnum`;
  expect(templateColumns).toEqual(Object.entries(templateColumnPlan).flatMap(([rel,columns])=>columns.map(([name,type,notNull,generated,expression])=>({rel,name,type,notNull,generated,expression}))));
  expect(await storage.client`select format_type(a.atttypid,a.atttypmod) as type,a.attnotnull as "notNull",a.attgenerated::text as generated,pg_get_expr(d.adbin,d.adrelid) as expression from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid='public.automation_email_template_version'::regclass and a.attname='definition'`)
   .toEqual([{type:'jsonb',notNull:false,generated:'',expression:null}]);
  const definitionCheck=await storage.client.begin(async tx=>{
   await tx`create temporary table approved_rich_email_column_reference(definition jsonb check(definition is null or (jsonb_typeof(definition)='object' and pg_column_size(definition)<=300000)))`;
   const[expected]=await tx`select pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='pg_temp.approved_rich_email_column_reference'::regclass and contype='c'`;
   await tx`drop table approved_rich_email_column_reference`;return expected.definition;
  });
  expect(await storage.client`select pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='public.automation_email_template_version'::regclass and conname='automation_email_template_version_definition_check'`).toEqual([{definition:definitionCheck}]);
  expect(await storage.client`select tgdeferrable as deferrable,tginitdeferred as initially_deferred from pg_trigger where tgrelid='public.automation_email_template_version'::regclass and tgname='automation_email_template_protocol_guard'`).toEqual([{deferrable:true,initially_deferred:true}]);
  // Source/immutability and canonical RVK completion hooks have exact reviewed timing/events.
  const templateTriggers=[
   {rel:'automation_email_asset',name:'automation_email_asset_integrity',kind:7,fn:'app.automation_email_asset_integrity()',enabled:'O',condition:null},
   {rel:'automation_email_template_version',name:'automation_email_template_protocol_guard',kind:21,fn:'app.automation_email_template_protocol_guard()',enabled:'O',condition:null},
   {rel:'automation_email_template_version',name:'probation_email_definition_recheck',kind:5,fn:'app.probation_email_hold_recheck()',enabled:'O',condition:null},
   {rel:'lc_onboarding_private',name:'native_personnel_completion_guard',kind:23,fn:'app.v9_personnel_completion_guard()',enabled:'O',condition:null},
   {rel:'lc_onboarding_private',name:'native_routed_document_source_guard',kind:23,fn:'app.v9_document_route_guard()',enabled:'O',condition:null},
   {rel:'lc_v9_case',name:'offboarding_requisition_history',kind:19,fn:'app.offboarding_requisition_history()',enabled:'O',condition:null},
   {rel:'lc_v9_case',name:'v9_personnel_completion_guard',kind:23,fn:'app.v9_personnel_completion_guard()',enabled:'O',condition:null},
   {rel:'lc_v9_case',name:'v9_routed_document_source_guard',kind:23,fn:'app.v9_document_route_guard()',enabled:'O',condition:null},
   {rel:'probation_file',name:'probation_email_document_recheck',kind:5,fn:'app.probation_email_hold_recheck()',enabled:'O',condition:null},
   {rel:'probation_part',name:'probation_letter_completion_guard',kind:23,fn:'app.probation_letter_completion_guard()',enabled:'O',condition:null},
  ];
  expect(await storage.client`select c.relname::text as rel,t.tgname::text as name,t.tgtype::integer as kind,t.tgfoid::regprocedure::text as fn,t.tgenabled::text as enabled,pg_get_expr(t.tgqual,t.tgrelid) as condition from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and t.tgname=any(${templateTriggers.map(trigger=>trigger.name)}::text[]) order by c.relname,t.tgname`).toEqual(templateTriggers);
  type ApprovedPolicy={restrictive?:boolean;table:string;name:string;cmd:'ALL'|'SELECT'|'INSERT'|'UPDATE'|'DELETE';role:'public'|'ai_hr_owner'|'ai_hr_app';using:string|null;check:string|null};
  const view=(column:string)=>`tenant_id=app.current_tenant_id() AND app.reward_config_page_allowed(${column},'plans.manage','library_view')`;
  const manage=(column:string)=>`tenant_id=app.current_tenant_id() AND app.reward_config_page_allowed(${column},'plans.manage','manage')`;
  const own='app.acting_as_owner()';
  const approvedPolicies:ApprovedPolicy[]=[
   // 7610 (2c1b2fba): the draft photo follows its draft's row security.
   {table:'employee_draft_photo',name:'employee_draft_photo_rls',cmd:'ALL',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.employee_draft d WHERE d.id=employee_draft_photo.draft_id AND d.tenant_id=employee_draft_photo.tenant_id)',check:'tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.employee_draft d WHERE d.id=employee_draft_photo.draft_id AND d.tenant_id=employee_draft_photo.tenant_id)'},
   // 7540 (bc6b5490): CP38 history is readable where the employee's CP38 is; appended by an administrator who can see them.
   {table:'employee_cp38_revision',name:'employee_cp38_revision_read',cmd:'SELECT',role:'ai_hr_app',using:'(tenant_id = app.current_tenant_id()) AND (employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]))',check:null},
   {table:'employee_cp38_revision',name:'employee_cp38_revision_insert',cmd:'INSERT',role:'ai_hr_app',using:null,check:'(tenant_id = app.current_tenant_id()) AND (SELECT app.is_admin()) AND (employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]))'},
   // 7450 (a1a80747): visible exactly where the run is; written only by a payroll administrator of the run's company.
   {table:'payroll_run_outstanding',name:'payroll_run_outstanding_read',cmd:'SELECT',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.payroll_batch b WHERE b.id=payroll_run_outstanding.batch_id AND b.tenant_id=payroll_run_outstanding.tenant_id)',check:null},
   {table:'payroll_run_outstanding',name:'payroll_run_outstanding_insert',cmd:'INSERT',role:'ai_hr_app',using:null,check:'tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.payroll_batch b WHERE b.id=payroll_run_outstanding.batch_id AND b.tenant_id=payroll_run_outstanding.tenant_id AND app.can_admin_payroll_for(b.company_id))'},
   {table:'payroll_run_outstanding',name:'payroll_run_outstanding_update',cmd:'UPDATE',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.payroll_batch b WHERE b.id=payroll_run_outstanding.batch_id AND b.tenant_id=payroll_run_outstanding.tenant_id AND app.can_admin_payroll_for(b.company_id))',check:'tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.payroll_batch b WHERE b.id=payroll_run_outstanding.batch_id AND b.tenant_id=payroll_run_outstanding.tenant_id AND app.can_admin_payroll_for(b.company_id))'},
   {table:'payroll_run_outstanding',name:'payroll_run_outstanding_delete',cmd:'DELETE',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.payroll_batch b WHERE b.id=payroll_run_outstanding.batch_id AND b.tenant_id=payroll_run_outstanding.tenant_id AND app.can_admin_payroll_for(b.company_id))',check:null},
   // 7560 (124a979e): recorded by the saver for an employment it can see, as itself; read and consumed by a payroll administrator of the employee's company.
   {table:'payroll_recalc_pending',name:'payroll_recalc_pending_insert',cmd:'INSERT',role:'ai_hr_app',using:null,check:'tenant_id=app.current_tenant_id() AND requested_by IS NOT DISTINCT FROM app.current_user_id() AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=payroll_recalc_pending.employment_id AND e.tenant_id=payroll_recalc_pending.tenant_id)'},
   {table:'payroll_recalc_pending',name:'payroll_recalc_pending_read',cmd:'SELECT',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=payroll_recalc_pending.employment_id AND e.tenant_id=payroll_recalc_pending.tenant_id AND app.can_admin_payroll_for(e.company_id))',check:null},
   {table:'payroll_recalc_pending',name:'payroll_recalc_pending_consume',cmd:'DELETE',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=payroll_recalc_pending.employment_id AND e.tenant_id=payroll_recalc_pending.tenant_id AND app.can_admin_payroll_for(e.company_id))',check:null},
   // 8210 (6c833a14): read and written only by a payroll administrator of the row's company, asked once per statement.
   {table:'payroll_exclusion',name:'payroll_exclusion_read',cmd:'SELECT',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND company_id=ANY((SELECT app.payroll_admin_company_ids())::uuid[])',check:null},
   {table:'payroll_exclusion',name:'payroll_exclusion_insert',cmd:'INSERT',role:'ai_hr_app',using:null,check:'tenant_id=app.current_tenant_id() AND company_id=ANY((SELECT app.payroll_admin_company_ids())::uuid[]) AND removed_at IS NULL AND created_by IS NOT DISTINCT FROM app.current_user_id()'},
   {table:'payroll_exclusion',name:'payroll_exclusion_update',cmd:'UPDATE',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND company_id=ANY((SELECT app.payroll_admin_company_ids())::uuid[])',check:'tenant_id=app.current_tenant_id() AND company_id=ANY((SELECT app.payroll_admin_company_ids())::uuid[])'},
   // 8300 (02e2e6f6): the closed-run change log is visible where its run is; recorded for a closed native run and consumed once, by a payroll administrator of the run's company.
   {table:'app.payroll_closed_run_change',name:'payroll_closed_run_change_read',cmd:'SELECT',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.payroll_batch b WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id)',check:null},
   {table:'app.payroll_closed_run_change',name:'payroll_closed_run_change_insert',cmd:'INSERT',role:'ai_hr_app',using:null,check:"tenant_id=app.current_tenant_id() AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM public.payroll_batch b WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id AND b.status='closed' AND b.history_import_attempt_id IS NULL AND app.can_admin_payroll_for(b.company_id))"},
   {table:'app.payroll_closed_run_change',name:'payroll_closed_run_change_consume',cmd:'UPDATE',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM public.payroll_batch b WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id AND app.can_admin_payroll_for(b.company_id))',check:'tenant_id=app.current_tenant_id() AND consumed_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.payroll_batch b WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id AND app.can_admin_payroll_for(b.company_id))'},
   // 7140 (0ec0ee00): an outcome is visible exactly when its import attempt is, and appended only while it is written.
   {table:'payroll_txn_import_outcome',name:'payroll_txn_import_outcome_read',cmd:'SELECT',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND EXISTS (SELECT 1 FROM public.payroll_txn_import_attempt a WHERE a.id=payroll_txn_import_outcome.attempt_id AND a.tenant_id=payroll_txn_import_outcome.tenant_id)',check:null},
   {table:'payroll_txn_import_outcome',name:'payroll_txn_import_outcome_append',cmd:'INSERT',role:'ai_hr_app',using:null,check:"tenant_id=app.current_tenant_id() AND EXISTS (SELECT 1 FROM public.payroll_txn_import_attempt a WHERE a.id=payroll_txn_import_outcome.attempt_id AND a.tenant_id=payroll_txn_import_outcome.tenant_id AND a.state IN ('validated','importing'))"},
   {table:'ai_provider_candidate',name:'ai_provider_candidate_owner_presentation',cmd:'SELECT',role:'public',using:"current_user=pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.ai_provider_candidate'::regclass)) AND tenant_id=app.current_tenant_id() AND app._ai_provider_presentation_actor_valid()",check:null},
   {table:'probation_letter_completion_custody',name:'probation_letter_completion_custody_tenant',cmd:'ALL',role:'public',using:'tenant_id=app.current_tenant_id()',check:'tenant_id=app.current_tenant_id()'},
   {table:'probation_letter_personnel_proposal',name:'probation_letter_personnel_proposal_tenant',cmd:'ALL',role:'public',using:'tenant_id=app.current_tenant_id()',check:'tenant_id=app.current_tenant_id()'},
   {table:'lifecycle_personnel_completion_custody',name:'personnel_completion_custody_tenant',cmd:'ALL',role:'public',using:'tenant_id=app.current_tenant_id()',check:'tenant_id=app.current_tenant_id()'},
   {table:'payslip',name:'payroll_import_tax_basis_reader_guard',restrictive:true,cmd:'SELECT',role:'ai_hr_app',using:"app.payroll_import_tax_reader_compatible(employment_id,batch_id,statutory->'importedTaxBasis')",check:null},
   {table:'payslip',name:'payslip_original_employer_read',cmd:'SELECT',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND app.payroll_tax_basis_original_employer_read(batch_id)',check:null},
   {table:'automation_email_asset',name:'automation_email_asset_owner',cmd:'ALL',role:'ai_hr_owner',using:own,check:own},
   {table:'automation_email_asset',name:'automation_email_asset_read',cmd:'SELECT',role:'ai_hr_app',using:"tenant_id=app.current_tenant_id() AND app.automation_can_configure(module)",check:null},
   {table:'automation_email_asset',name:'automation_email_asset_insert',cmd:'INSERT',role:'ai_hr_app',using:null,check:"tenant_id=app.current_tenant_id() AND uploaded_by=app.current_user_id() AND app.automation_can_configure(module) AND EXISTS(SELECT 1 FROM automation_email_template_version v WHERE v.tenant_id=automation_email_asset.tenant_id AND v.template_id=automation_email_asset.template_id AND v.module=automation_email_asset.module)"},
   {table:'automation_email_case_file',name:'automation_email_case_file_owner',cmd:'ALL',role:'ai_hr_owner',using:own,check:own},
   {table:'automation_email_case_file',name:'automation_email_case_file_read',cmd:'SELECT',role:'ai_hr_app',using:"tenant_id=app.current_tenant_id() AND app.probation_email_case_files_admin(case_id)",check:null},
   {table:'automation_email_hold_context',name:'automation_email_hold_owner',cmd:'ALL',role:'ai_hr_owner',using:own,check:own},

   {table:'probation_reconciliation_intent',name:'probation_reconciliation_owner',cmd:'ALL',role:'ai_hr_owner',using:own,check:own},
   {table:'probation_reconciliation_schedule',name:'probation_reconciliation_owner',cmd:'ALL',role:'ai_hr_owner',using:own,check:own},
   {table:'reward_plan_year',name:'reward_plan_year_read',cmd:'SELECT',role:'public',using:view('NULL'),check:null},
   {table:'reward_plan_year',name:'reward_plan_year_insert',cmd:'INSERT',role:'public',using:null,check:manage('NULL')+' AND created_by=app.current_user_id()'},
   {table:'reward_plan_year_company',name:'reward_plan_year_company_read',cmd:'SELECT',role:'public',using:view('company_id'),check:null},
   {table:'reward_plan_year_company',name:'reward_plan_year_company_write',cmd:'ALL',role:'public',using:manage('company_id'),check:manage('company_id')},
   {table:'app.reward_review_plan_write_lease',name:'reward_review_plan_lease_owner',cmd:'ALL',role:'ai_hr_owner',using:own,check:own},
   {table:'reward_plan_setup',name:'reward_year_plan_setup_owner',cmd:'ALL',role:'ai_hr_owner',using:"tenant_id=app.current_tenant_id() AND NOT EXISTS(SELECT 1 FROM unnest(company_ids)c WHERE NOT app.reward_config_page_allowed(c,'plans.manage','library_view'))",check:"tenant_id=app.current_tenant_id() AND NOT EXISTS(SELECT 1 FROM unnest(company_ids)c WHERE NOT app.reward_config_page_allowed(c,'plans.manage','manage'))"},
   {table:'reward_plan_company',name:'reward_year_plan_company_owner',cmd:'ALL',role:'ai_hr_owner',using:view('company_id'),check:manage('company_id')},
   {table:'reward_company_year_review',name:'reward_year_company_review_owner',cmd:'SELECT',role:'ai_hr_owner',using:view('company_id'),check:null},
   {table:'company',name:'reward_year_company_owner',cmd:'SELECT',role:'ai_hr_owner',using:view('id'),check:null},
   {table:'employment',name:'reward_year_employment_owner',cmd:'SELECT',role:'ai_hr_owner',using:view('company_id'),check:null},
   {table:'business_unit',name:'reward_year_business_unit_owner',cmd:'SELECT',role:'ai_hr_owner',using:view('NULL'),check:null},
   {table:'reward_pat_version',name:'reward_year_pat_owner',cmd:'SELECT',role:'ai_hr_owner',using:view('company_id'),check:null},
   {table:'reward_library',name:'reward_year_library_owner',cmd:'SELECT',role:'ai_hr_owner',using:view('NULL'),check:null},
   {table:'reward_library_version',name:'reward_year_library_version_owner',cmd:'SELECT',role:'ai_hr_owner',using:view('NULL'),check:null},
   {table:'company_registration_classification',name:'reward_year_registration_owner',cmd:'SELECT',role:'ai_hr_owner',using:view('company_id'),check:null},
   {table:'reward_company_exclusion',name:'reward_review_plan_exclusion_owner',cmd:'ALL',role:'ai_hr_owner',using:manage('company_id'),check:manage('company_id')},
   {table:'app.reward_review_plan_company_outbox',name:'reward_review_plan_outbox_owner',cmd:'ALL',role:'ai_hr_owner',using:own,check:own},
   {table:'reward_plan_year',name:'reward_plan_year_system',cmd:'ALL',role:'ai_hr_owner',using:own,check:own},
   {table:'reward_plan_year_company',name:'reward_plan_year_company_system',cmd:'ALL',role:'ai_hr_owner',using:own,check:own},
   {table:'company_registration_classification',name:'reward_plan_registration_system',cmd:'SELECT',role:'ai_hr_owner',using:own,check:null},
   {table:'reward_unit_setup',name:'reward_review_plan_consume_owner',cmd:'UPDATE',role:'ai_hr_owner',using:"tenant_id=app.current_tenant_id() AND library_rebind_revision IS NOT NULL AND app.reward_not_viewing_as() AND app.reward_access(unit_id) AND(app.reward_capability(unit_id,'figures.edit') OR app.reward_capability(unit_id,'review.decide'))",check:"tenant_id=app.current_tenant_id() AND library_rebind_revision IS NULL AND app.reward_not_viewing_as() AND app.reward_access(unit_id) AND(app.reward_capability(unit_id,'figures.edit') OR app.reward_capability(unit_id,'review.decide'))"},
   {table:'reward_person_history',name:'reward_history_owner_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id()',check:null},
   {table:'reward_person_history',name:'reward_history_owner_insert',cmd:'INSERT',role:'ai_hr_owner',using:null,check:"tenant_id=app.current_tenant_id() AND source='review' AND created_by=app.current_user_id()"},
   {table:'reward_person_history',name:'reward_history_upload_read',cmd:'SELECT',role:'ai_hr_app',using:"tenant_id=app.current_tenant_id() AND source='upload' AND app.reward_history_upload_authorized(company_id) AND app.reward_history_upload_subject(employment_id,company_id)",check:null},
   {table:'reward_person_history',name:'reward_history_insert',cmd:'INSERT',role:'ai_hr_app',using:null,check:"tenant_id=app.current_tenant_id() AND created_by=app.current_user_id() AND app.reward_not_viewing_as() AND source='upload' AND app.reward_history_upload_authorized(company_id)"},
   {table:'reward_person_history',name:'reward_history_supersede',cmd:'UPDATE',role:'ai_hr_app',using:"tenant_id=app.current_tenant_id() AND source='upload' AND superseded_at IS NULL AND app.reward_history_upload_authorized(company_id) AND app.reward_history_upload_subject(employment_id,company_id)",check:"tenant_id=app.current_tenant_id() AND source='upload' AND superseded_at IS NOT NULL AND app.reward_history_upload_authorized(company_id) AND app.reward_history_upload_subject(employment_id,company_id)"},
   {table:'reward_history_post_read_lease',name:'reward_history_post_read_lease_owner',cmd:'ALL',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND transaction_id=txid_current()',check:'tenant_id=app.current_tenant_id() AND transaction_id=txid_current()'},
   {table:'reward_uploaded_award',name:'reward_history_uploaded_post_selection',cmd:'SELECT',role:'ai_hr_owner',using:"tenant_id=app.current_tenant_id() AND app.principal_snapshot_current() AND app.reward_not_viewing_as() AND EXISTS(SELECT 1 FROM public.reward_history_post_read_lease l WHERE l.tenant_id=reward_uploaded_award.tenant_id AND l.unit_id=reward_uploaded_award.unit_id AND l.transaction_id=txid_current()) AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.id=reward_uploaded_award.unit_id AND u.tenant_id=reward_uploaded_award.tenant_id AND u.deleted_at IS NULL AND u.status IN('approved','posted') AND app.reward_admin(u.company_id) AND 'payroll'=ANY(ARRAY(SELECT app.reward_roles(u.id))))",check:null},
   // 7710 (9f987772): the creation lease is owner-only; a seatless creator reads and writes only what its lease names, and
   // reads the set-up progress of the reviews its person created (once-per-statement answers, ADR 0181 form).
   {table:'app.reward_config_creation_lease',name:'reward_config_creation_lease_owner',cmd:'ALL',role:'ai_hr_owner',using:own,check:own},
   {table:'reward_setup_cycle',name:'reward_config_creation_cycle_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND group_id=(SELECT app.reward_config_creation_group())',check:null},
   {table:'reward_setup_cycle',name:'reward_config_creation_cycle_insert',cmd:'INSERT',role:'ai_hr_owner',using:null,check:'tenant_id=app.current_tenant_id() AND group_id=(SELECT app.reward_config_creation_group())'},
   {table:'reward_company_year_review',name:'reward_config_creation_year_insert',cmd:'INSERT',role:'ai_hr_owner',using:null,check:'tenant_id=app.current_tenant_id() AND company_id=(SELECT app.reward_config_creation_company())'},
   {table:'reward_governance',name:'reward_config_creator_governance_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND unit_id=ANY((SELECT app.reward_config_creator_unit_ids())::uuid[])',check:null},
   {table:'reward_governance_history',name:'reward_config_creator_history_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND unit_id=ANY((SELECT app.reward_config_creator_unit_ids())::uuid[])',check:null},
   // 8070 (44c00a5d): extra page access is written by the whole-group full set-up authority too.
   {table:'reward_page_grant',name:'reward_page_grant_full_config',cmd:'ALL',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_full_config_admin())',check:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_full_config_admin())'},
   // 8080 (44c00a5d): removed / archived set-up items (owner only), the owner's usage reads while a removal definer runs,
   // and the full set-up delegate's own draft review (deletion and PAT basis).
   {table:'reward_config_item_state',name:'reward_config_item_state_owner',cmd:'ALL',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id()',check:'tenant_id=app.current_tenant_id()'},
   {table:'reward_library',name:'reward_config_item_owner_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading())',check:null},
   {table:'reward_library_version',name:'reward_config_item_owner_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading())',check:null},
   {table:'reward_policy_group',name:'reward_config_item_owner_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading())',check:null},
   {table:'reward_pat_version',name:'reward_config_item_owner_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading())',check:null},
   {table:'reward_plan_setup',name:'reward_config_item_owner_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading())',check:null},
   {table:'reward_unit_setup',name:'reward_config_item_owner_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading())',check:null},
   {table:'reward_governance',name:'reward_config_item_owner_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading())',check:null},
   {table:'reward_uploaded_review',name:'reward_config_item_owner_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading())',check:null},
   {table:'reward_governance_public',name:'reward_config_item_owner_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading())',check:null},
   {table:'reward_unit',name:'reward_full_config_delegate_read',cmd:'SELECT',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND id=(SELECT app.reward_full_config_delegate_unit())',check:null},
   {table:'reward_unit',name:'reward_full_config_delegate_update',cmd:'UPDATE',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND id=(SELECT app.reward_full_config_delegate_unit())',check:'tenant_id=app.current_tenant_id() AND id=(SELECT app.reward_full_config_delegate_unit())'},
   {table:'reward_entry',name:'reward_full_config_delegate_read',cmd:'SELECT',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())',check:null},
   {table:'reward_entry',name:'reward_full_config_delegate_insert',cmd:'INSERT',role:'ai_hr_app',using:null,check:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())'},
   {table:'reward_entry',name:'reward_full_config_delegate_update',cmd:'UPDATE',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())',check:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())'},
   {table:'reward_governance',name:'reward_full_config_delegate_all',cmd:'ALL',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())',check:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())'},
   {table:'reward_governance_history',name:'reward_full_config_delegate_read',cmd:'SELECT',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())',check:null},
   {table:'reward_governance_history',name:'reward_full_config_delegate_insert',cmd:'INSERT',role:'ai_hr_app',using:null,check:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())'},
   {table:'reward_governance_public',name:'reward_full_config_delegate_all',cmd:'ALL',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())',check:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())'},
   {table:'reward_senior_award',name:'reward_full_config_delegate_all',cmd:'ALL',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())',check:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())'},
   {table:'reward_senior_evidence',name:'reward_full_config_delegate_read',cmd:'SELECT',role:'ai_hr_app',using:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())',check:null},
   {table:'reward_senior_evidence',name:'reward_full_config_delegate_insert',cmd:'INSERT',role:'ai_hr_app',using:null,check:'tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())'},
   // 8120 (df0567ea): the owner retires an old company-scoped Manage setup permissions grant (inactive only).
   {table:'reward_setup_grant',name:'reward_setup_grant_retire_owner',cmd:'UPDATE',role:'ai_hr_owner',using:'tenant_id = app.current_tenant_id() AND company_id IS NOT NULL',check:'tenant_id = app.current_tenant_id() AND company_id IS NOT NULL AND NOT active'},
   // 8270 (182c7136): the roster's forced tables for the held sync and the person reading that review's roster; the
   // forced tables a run's writer reads and re-works for the held sync and a person's own correction.
   {table:'reward_snapshot_comp_movement',name:'reward_data_sync_pay_change',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND ((SELECT app.reward_data_sync_runner()) OR (SELECT app.reward_source_roster_reading()))',check:null},
   {table:'job_architecture_position_revision',name:'reward_data_sync_architecture_position',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND ((SELECT app.reward_data_sync_runner()) OR (SELECT app.reward_source_roster_reading()))',check:null},
   {table:'job_architecture_catalogue_revision',name:'reward_data_sync_architecture_catalogue',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND ((SELECT app.reward_data_sync_runner()) OR (SELECT app.reward_source_roster_reading()))',check:null},
   {table:'reward_governance',name:'reward_data_sync_governance_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer())',check:null},
   {table:'reward_uploaded_review',name:'reward_data_sync_upload_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer())',check:null},
   {table:'reward_unit_setup',name:'reward_data_sync_setup_read',cmd:'SELECT',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer())',check:null},
   {table:'reward_governance_public',name:'reward_data_sync_public_write',cmd:'ALL',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer())',check:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer())'},
   {table:'reward_pat_basis',name:'reward_data_sync_pat_basis_write',cmd:'ALL',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer())',check:'tenant_id=app.current_tenant_id() AND (SELECT app.reward_data_sync_writer())'},
   // 8430 (6ea6a6fc): a new review takes over the company-year row of a cancelled one, owner only, bounded by the
   // creation lease's company (7710's INSERT form).
   {table:'reward_company_year_review',name:'reward_config_creation_year_repoint',cmd:'UPDATE',role:'ai_hr_owner',using:'tenant_id=app.current_tenant_id() AND company_id=(SELECT app.reward_config_creation_company())',check:'tenant_id=app.current_tenant_id() AND company_id=(SELECT app.reward_config_creation_company())'},
   // 8970 (d2736b4c): an administrator reads their own companies' CC rows; the company list is one InitPlan (ADR 0181).
   {table:'leave_approval_cc_delivery',name:'leave_approval_cc_admin_read',cmd:'SELECT',role:'public',using:'tenant_id = app.current_tenant_id() AND (SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])',check:null},
   // 8990 (d2736b4c part 2): every session of the tenant reads the rules (a requester resolves its own chain); an
   // administrator of every company of a row inserts or supersedes it; the cutover needs an administrator of every
   // company of the tenant. The company list is one InitPlan per statement (ADR 0181).
   {table:'leave_approval_rule',name:'leave_approval_rule_read',cmd:'SELECT',role:'public',using:'tenant_id = app.current_tenant_id()',check:null},
   {table:'leave_approval_rule',name:'leave_approval_rule_insert',cmd:'INSERT',role:'public',using:null,check:'tenant_id = app.current_tenant_id() AND (SELECT app.is_admin()) AND company_ids <@ (SELECT app.admin_company_ids())'},
   {table:'leave_approval_rule',name:'leave_approval_rule_supersede',cmd:'UPDATE',role:'public',using:'tenant_id = app.current_tenant_id() AND (SELECT app.is_admin()) AND company_ids <@ (SELECT app.admin_company_ids())',check:'tenant_id = app.current_tenant_id() AND superseded_at IS NOT NULL'},
   {table:'leave_approval_rule_cutover',name:'leave_approval_rule_cutover_read',cmd:'SELECT',role:'public',using:'tenant_id = app.current_tenant_id()',check:null},
   {table:'leave_approval_rule_cutover',name:'leave_approval_rule_cutover_insert',cmd:'INSERT',role:'public',using:null,check:'tenant_id = app.current_tenant_id() AND (SELECT app.is_admin()) AND NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[])))'},
   // 9510 (AI-native rebuild S3): the definers (the physical owner as current user, the session's tenant) and the
   // retention runner's own session (expired rows only). No policy calls a function with a column of the row.
   {table:'app.ai_change_review',name:'ai_change_review_definer_read',cmd:'SELECT',role:'public',using:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())",check:null},
   {table:'app.ai_change_review',name:'ai_change_review_definer_insert',cmd:'INSERT',role:'public',using:null,check:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())"},
   {table:'app.ai_change_review',name:'ai_change_review_definer_update',cmd:'UPDATE',role:'public',using:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())",check:"tenant_id=(SELECT app.current_tenant_id())"},
   {table:'app.ai_change_review',name:'ai_change_review_expired_owner_read',cmd:'SELECT',role:'public',using:"current_user=session_user AND session_user<>'ai_hr_app' AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review'::regclass)) AND expires_at<=now()",check:null},
   {table:'app.ai_change_review',name:'ai_change_review_expired_owner_close',cmd:'UPDATE',role:'public',using:"current_user=session_user AND session_user<>'ai_hr_app' AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review'::regclass)) AND state='prepared' AND expires_at<=now()",check:"state='expired' AND expires_at<=now()"},
   {table:'app.ai_change_review_pending',name:'ai_change_review_pending_definer',cmd:'ALL',role:'public',using:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_pending'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())",check:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_pending'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())"},
   {table:'app.ai_change_review_pending',name:'ai_change_review_pending_expired_owner_read',cmd:'SELECT',role:'public',using:"current_user=session_user AND session_user<>'ai_hr_app' AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_pending'::regclass)) AND expires_at<=now()",check:null},
   {table:'app.ai_change_review_pending',name:'ai_change_review_pending_expired_owner_delete',cmd:'DELETE',role:'public',using:"current_user=session_user AND session_user<>'ai_hr_app' AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_pending'::regclass)) AND expires_at<=now()",check:null},
   {table:'app.ai_change_review_approver',name:'ai_change_review_approver_definer',cmd:'ALL',role:'public',using:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_approver'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())",check:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_approver'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())"},
   {table:'app.ai_change_review_approver',name:'ai_change_review_approver_expired_owner_read',cmd:'SELECT',role:'public',using:"current_user=session_user AND session_user<>'ai_hr_app' AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_approver'::regclass)) AND expires_at<=now()",check:null},
   {table:'app.ai_change_review_approver',name:'ai_change_review_approver_expired_owner_close',cmd:'UPDATE',role:'public',using:"current_user=session_user AND session_user<>'ai_hr_app' AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_approver'::regclass)) AND state='open' AND expires_at<=now()",check:"state='stale' AND expires_at<=now()"},
   // 9520 (AI-native rebuild S4): the definers (the physical owner, the session's tenant); the owner's own session for the
   // release gate (read by the definers) and for waiting runs (the retention runner wakes one); and four RESTRICTIVE
   // application rules: no agent mandate written but through its definer, and no follow-up, learning signal or task
   // memory written while a step acts.
   {table:'app.ai_agent_release_gate',name:'ai_agent_release_gate_owner_read',cmd:'SELECT',role:'public',using:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_release_gate'::regclass))",check:null},
   {table:'app.ai_agent_release_gate',name:'ai_agent_release_gate_owner_write',cmd:'UPDATE',role:'public',using:"current_user=session_user AND session_user<>'ai_hr_app' AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_release_gate'::regclass))",check:'id'},
   {table:'app.ai_agent',name:'ai_agent_definer',cmd:'ALL',role:'public',using:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())",check:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())"},
   {table:'app.ai_agent_run',name:'ai_agent_run_definer',cmd:'ALL',role:'public',using:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())",check:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())"},
   {table:'app.ai_agent_run',name:'ai_agent_run_waiting_owner',cmd:'ALL',role:'public',using:"current_user=session_user AND session_user<>'ai_hr_app' AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run'::regclass)) AND state='awaiting_human'",check:"state='awaiting_human'"},
   // 9540 (AI-native rebuild S7): the goal's definers (the physical owner, the session's tenant), and the owner's own
   // session reading proposed runs (read only) for the resume tick's ended-mandate statement.
   {table:'app.ai_agent_run_goal',name:'ai_agent_run_goal_definer',cmd:'ALL',role:'public',using:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_goal'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())",check:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_goal'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())"},
   {table:'app.ai_agent_run',name:'ai_agent_run_proposed_owner_read',cmd:'SELECT',role:'public',using:"current_user=session_user AND session_user<>'ai_hr_app' AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run'::regclass)) AND state='proposed'",check:null},
   // 9540 (PR 515 review round 2, item 2): the expiry watermark, read and moved only in the owner's own session.
   {table:'app.ai_agent_run_expiry_sweep',name:'ai_agent_run_expiry_sweep_owner_read',cmd:'SELECT',role:'public',using:"current_user=session_user AND session_user<>'ai_hr_app' AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_expiry_sweep'::regclass))",check:null},
   {table:'app.ai_agent_run_expiry_sweep',name:'ai_agent_run_expiry_sweep_owner_move',cmd:'UPDATE',role:'public',using:"current_user=session_user AND session_user<>'ai_hr_app' AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_expiry_sweep'::regclass))",check:'id'},
   {table:'app.ai_agent_run_step',name:'ai_agent_run_step_definer',cmd:'ALL',role:'public',using:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_step'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())",check:"current_user<>'ai_hr_app' AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_agent_run_step'::regclass)) AND tenant_id=(SELECT app.current_tenant_id())"},
   {table:'teras_mandate',name:'teras_mandate_agent_skill_definer_only',restrictive:true,cmd:'INSERT',role:'ai_hr_app',using:null,check:"job_type<>'agent_skill'"},
   {table:'teras_outcome_followup',name:'teras_outcome_followup_not_acting',restrictive:true,cmd:'INSERT',role:'ai_hr_app',using:null,check:'NOT (SELECT app.ai_agent_acting_present())'},
   {table:'teras_learning_signal',name:'teras_learning_signal_not_acting',restrictive:true,cmd:'INSERT',role:'ai_hr_app',using:null,check:'NOT (SELECT app.ai_agent_acting_present())'},
   {table:'teras_task_memory',name:'teras_task_memory_not_acting',restrictive:true,cmd:'ALL',role:'ai_hr_app',using:'NOT (SELECT app.ai_agent_acting_present())',check:'NOT (SELECT app.ai_agent_acting_present())'},
   // 10040 (16282297): the tenant reads a named selection's employees; an administrator writes them (the rule's own
   // company-scoped write policy, 0409, governs which selections). Each function runs once per statement.
   {table:'entitlement_eligibility_member',name:'entitlement_eligibility_member_read',cmd:'SELECT',role:'public',using:'tenant_id = (SELECT app.current_tenant_id())',check:null},
   {table:'entitlement_eligibility_member',name:'entitlement_eligibility_member_insert',cmd:'INSERT',role:'public',using:null,check:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())'},
   {table:'entitlement_eligibility_member',name:'entitlement_eligibility_member_update',cmd:'UPDATE',role:'public',using:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())',check:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())'},
   {table:'entitlement_eligibility_member',name:'entitlement_eligibility_member_delete',cmd:'DELETE',role:'public',using:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())',check:null},
   // 10130 (board 773bab8f) Support Tickets: the writer reads their own tickets, replies, files and 'all' history; the desk
   // reads its companies' submitted tickets with notes. Company lists are one InitPlan per statement (ADR 0181).
   // 10150 (board 132ddc4b): the desk branches read app.support_desk_company_ids() ("Answer support tickets"); the
   // writer's own insert and draft rules keep their 10130 text.
   {table:'support_ticket',name:'support_ticket_read',cmd:'SELECT',role:'public',using:"tenant_id = app.current_tenant_id() AND (reporter_user_id = (SELECT app.current_user_id()) OR (status <> 'draft' AND (SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])))",check:null},
   {table:'support_ticket',name:'support_ticket_insert',cmd:'INSERT',role:'public',using:null,check:"tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id()) AND status IN ('draft','new') AND (SELECT app.principal_snapshot_current()) AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR company_id IN (SELECT g.company_id FROM app.current_grants() g WHERE g.company_id IS NOT NULL) OR company_id IN (SELECT e.company_id FROM public.employment e JOIN public.app_user u ON u.tenant_id = e.tenant_id AND u.person_id = e.person_id WHERE u.id = (SELECT app.current_user_id()) AND e.terminated_on IS NULL)) AND (affected_employment_id IS NULL OR EXISTS (SELECT 1 FROM public.employment v WHERE v.id = support_ticket.affected_employment_id))"},
   {table:'support_ticket',name:'support_ticket_draft_update',cmd:'UPDATE',role:'public',using:"tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id()) AND status = 'draft'",check:"tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id()) AND status IN ('draft','new') AND (SELECT app.principal_snapshot_current()) AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR company_id IN (SELECT g.company_id FROM app.current_grants() g WHERE g.company_id IS NOT NULL) OR company_id IN (SELECT e.company_id FROM public.employment e JOIN public.app_user u ON u.tenant_id = e.tenant_id AND u.person_id = e.person_id WHERE u.id = (SELECT app.current_user_id()) AND e.terminated_on IS NULL)) AND (affected_employment_id IS NULL OR EXISTS (SELECT 1 FROM public.employment v WHERE v.id = support_ticket.affected_employment_id))"},
   {table:'support_ticket',name:'support_ticket_writer_answer',cmd:'UPDATE',role:'public',using:"tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id()) AND status IN ('pending_user','resolved')",check:"tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id()) AND status IN ('open','closed','reopened') AND (status <> 'closed' OR (close_reason = 'confirmed' AND closed_by = (SELECT app.current_user_id())))"},
   {table:'support_ticket',name:'support_ticket_desk_update',cmd:'UPDATE',role:'public',using:"tenant_id = app.current_tenant_id() AND status <> 'draft' AND (SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])",check:"tenant_id = app.current_tenant_id() AND status <> 'draft' AND (SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])"},
   {table:'support_ticket',name:'support_ticket_draft_delete',cmd:'DELETE',role:'public',using:"tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id()) AND status = 'draft'",check:null},
   {table:'support_ticket_message',name:'support_ticket_message_read',cmd:'SELECT',role:'public',using:"tenant_id = app.current_tenant_id() AND ((kind = 'reply' AND reporter_user_id = (SELECT app.current_user_id())) OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])))",check:null},
   {table:'support_ticket_message',name:'support_ticket_message_insert',cmd:'INSERT',role:'public',using:null,check:"tenant_id = app.current_tenant_id() AND author_user_id = (SELECT app.current_user_id()) AND ( (kind = 'reply' AND reporter_user_id = (SELECT app.current_user_id()) AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_message.ticket_id AND t.status NOT IN ('draft','closed'))) OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]) AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_message.ticket_id AND t.status <> 'draft')))"},
   {table:'support_ticket_attachment',name:'support_ticket_attachment_read',cmd:'SELECT',role:'public',using:"tenant_id = app.current_tenant_id() AND ((message_kind <> 'internal_note' AND reporter_user_id = (SELECT app.current_user_id())) OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])))",check:null},
   {table:'support_ticket_attachment',name:'support_ticket_attachment_insert',cmd:'INSERT',role:'public',using:null,check:"tenant_id = app.current_tenant_id() AND uploaded_by = (SELECT app.current_user_id()) AND (message_id IS NULL OR EXISTS (SELECT 1 FROM public.support_ticket_message m WHERE m.id = support_ticket_attachment.message_id AND m.author_user_id = (SELECT app.current_user_id()))) AND ((reporter_user_id = (SELECT app.current_user_id()) AND message_kind IN ('submission','reply') AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_attachment.ticket_id AND t.status NOT IN ('draft','closed'))) OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]) AND message_kind IN ('reply','internal_note') AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_attachment.ticket_id AND t.status <> 'draft')))"},
   {table:'support_ticket_event',name:'support_ticket_event_read',cmd:'SELECT',role:'public',using:"tenant_id = app.current_tenant_id() AND ((visibility = 'all' AND reporter_user_id = (SELECT app.current_user_id())) OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])))",check:null},
   {table:'support_ticket_event',name:'support_ticket_event_insert',cmd:'INSERT',role:'public',using:null,check:"tenant_id = app.current_tenant_id() AND actor_user_id = (SELECT app.current_user_id()) AND ( (reporter_user_id = (SELECT app.current_user_id()) AND visibility = 'all' AND kind IN ('submitted','replied','status_changed','confirmed','reopened','closed')) OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])))"},
   {table:'support_ticket_upload',name:'support_ticket_upload_own',cmd:'ALL',role:'public',using:"tenant_id = app.current_tenant_id() AND uploader_user_id = (SELECT app.current_user_id())",check:"tenant_id = app.current_tenant_id() AND uploader_user_id = (SELECT app.current_user_id())"},
   // 10190 (f03e1456): the tenant reads its leave reasons (the application form offers them); an administrator adds,
   // renames and (de)activates them. No delete policy. Each function runs once per statement.
   {table:'leave_reason',name:'leave_reason_read',cmd:'SELECT',role:'public',using:'tenant_id = (SELECT app.current_tenant_id())',check:null},
   {table:'leave_reason',name:'leave_reason_insert',cmd:'INSERT',role:'public',using:null,check:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())'},
   {table:'leave_reason',name:'leave_reason_update',cmd:'UPDATE',role:'public',using:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())',check:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())'},
   // 10930 (df384f3d): the tenant reads which reasons a leave type offers; an administrator ticks and unticks them.
   {table:'leave_type_reason',name:'leave_type_reason_read',cmd:'SELECT',role:'public',using:'tenant_id = (SELECT app.current_tenant_id())',check:null},
   {table:'leave_type_reason',name:'leave_type_reason_insert',cmd:'INSERT',role:'public',using:null,check:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())'},
   {table:'leave_type_reason',name:'leave_type_reason_delete',cmd:'DELETE',role:'public',using:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())',check:null},
   // 11080 (dea9ee30): the tenant reads its schedules; an administrator saves them. No delete policy and no delete grant.
   {table:'leave_type_schedule',name:'leave_type_schedule_read',cmd:'SELECT',role:'public',using:'tenant_id = (SELECT app.current_tenant_id())',check:null},
   {table:'leave_type_schedule',name:'leave_type_schedule_insert',cmd:'INSERT',role:'public',using:null,check:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())'},
   {table:'leave_type_schedule',name:'leave_type_schedule_update',cmd:'UPDATE',role:'public',using:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())',check:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())'},
   // 11150 (1472380d): the tenant reads who was taken out of a table; an administrator adds and removes. No update policy or grant.
   {table:'entitlement_eligibility_exclusion',name:'entitlement_eligibility_exclusion_read',cmd:'SELECT',role:'public',using:'tenant_id = (SELECT app.current_tenant_id())',check:null},
   {table:'entitlement_eligibility_exclusion',name:'entitlement_eligibility_exclusion_insert',cmd:'INSERT',role:'public',using:null,check:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())'},
   {table:'entitlement_eligibility_exclusion',name:'entitlement_eligibility_exclusion_delete',cmd:'DELETE',role:'public',using:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())',check:null},
   // 11170 (80f9d462): the tenant reads the proration rules; an administrator adds one. No update or delete policy or grant.
   {table:'leave_type_proration_rule',name:'leave_type_proration_rule_read',cmd:'SELECT',role:'public',using:'tenant_id = (SELECT app.current_tenant_id())',check:null},
   {table:'leave_type_proration_rule',name:'leave_type_proration_rule_insert',cmd:'INSERT',role:'public',using:null,check:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())'},
   // 10480 (revision 2) adds the configuration to the grant's three write rules.
   // 10180 (6e7d2d2f): Payroll Transaction Submission. Tenant-pinned; submitters see and write their own rows in the
   // companies they may submit for, reviewers and payroll administrators read their companies' rows. Each function
   // runs once per statement (initPlan).
   {table:"payroll_txn_submitter_grant",name:"payroll_txn_submitter_grant_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (app_user_id = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]))",check:null},
   {table:"payroll_txn_submitter_grant",name:"payroll_txn_submitter_grant_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[])"},
   {table:"payroll_txn_submitter_grant",name:"payroll_txn_submitter_grant_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[])",check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[])"},
   {table:"payroll_txn_submitter_grant",name:"payroll_txn_submitter_grant_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[])",check:null},
   {table:"payroll_txn_submitter_pay_item",name:"payroll_txn_submitter_pay_item_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (app_user_id = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]))",check:null},
   {table:"payroll_txn_submitter_pay_item",name:"payroll_txn_submitter_pay_item_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])"},
   {table:"payroll_txn_submitter_pay_item",name:"payroll_txn_submitter_pay_item_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])",check:null},
   {table:"payroll_txn_submission_reviewer",name:"payroll_txn_submission_reviewer_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (app_user_id = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]))",check:null},
   {table:"payroll_txn_submission_reviewer",name:"payroll_txn_submission_reviewer_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])"},
   {table:"payroll_txn_submission_reviewer",name:"payroll_txn_submission_reviewer_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])",check:null},
   {table:"payroll_txn_submission",name:"payroll_txn_submission_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (submitted_by = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]))",check:null},
   // 10480: a submission starts as a draft, whatever the application sends.
   {table:"payroll_txn_submission",name:"payroll_txn_submission_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND submitted_by = (SELECT app.current_user_id()) AND company_id = ANY ((SELECT app.payroll_txn_submit_company_ids())::uuid[]) AND status = 'draft' AND round = 0"},
   {table:"payroll_txn_submission",name:"payroll_txn_submission_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (submitted_by = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (submitted_by = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]))"},
   {table:"payroll_txn_submission_line",name:"payroll_txn_submission_line_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]))",check:null},
   {table:"payroll_txn_submission_line",name:"payroll_txn_submission_line_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND submitter_user_id = (SELECT app.current_user_id()) AND company_id = ANY ((SELECT app.payroll_txn_submit_company_ids())::uuid[])"},
   {table:"payroll_txn_submission_line",name:"payroll_txn_submission_line_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]))"},
   {table:"payroll_txn_submission_line",name:"payroll_txn_submission_line_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND submitter_user_id = (SELECT app.current_user_id())",check:null},
   {table:"payroll_txn_submission_line_version",name:"payroll_txn_submission_line_version_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]))",check:null},
   {table:"payroll_txn_submission_line_version",name:"payroll_txn_submission_line_version_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND submitter_user_id = (SELECT app.current_user_id()) AND created_by = (SELECT app.current_user_id())"},
   {table:"payroll_txn_submission_attachment",name:"payroll_txn_submission_attachment_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]))",check:null},
   {table:"payroll_txn_submission_attachment",name:"payroll_txn_submission_attachment_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND submitter_user_id = (SELECT app.current_user_id()) AND uploaded_by = (SELECT app.current_user_id())"},
   {table:"payroll_txn_submission_attachment",name:"payroll_txn_submission_attachment_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND submitter_user_id = (SELECT app.current_user_id())",check:null},
   {table:"payroll_txn_submission_action",name:"payroll_txn_submission_action_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND ((submitter_user_id = (SELECT app.current_user_id()) AND action <> 'cycle_chosen') OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]))",check:null},
   {table:"payroll_txn_submission_action",name:"payroll_txn_submission_action_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND actor_user_id = (SELECT app.current_user_id()) AND ((submitter_user_id = (SELECT app.current_user_id()) AND action <> 'cycle_chosen') OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]))"},
   // 10210 (6e7d2d2f owner answers): the company's cut-off day. Submitters, reviewers and payroll administrators of the
   // company read it; its payroll administrators save it, as themselves.
   {table:"payroll_txn_submission_setting",name:"payroll_txn_submission_setting_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (company_id = ANY ((SELECT app.payroll_txn_submit_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]))",check:null},
   {table:"payroll_txn_submission_setting",name:"payroll_txn_submission_setting_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]) AND updated_by = (SELECT app.current_user_id())"},
   {table:"payroll_txn_submission_setting",name:"payroll_txn_submission_setting_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])",check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]) AND updated_by = (SELECT app.current_user_id())"},
   // 10480 (6e7d2d2f revision 2): a configuration is read by the payroll administrators of a company in it, and changed only by
   // an administrator of every company in it (app.payroll_txn_config_ids, once per statement).
   {table:"payroll_txn_submission_config",name:"payroll_txn_submission_config_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND id = ANY ((SELECT app.payroll_txn_config_ids(false))::uuid[])",check:null},
   {table:"payroll_txn_submission_config",name:"payroll_txn_submission_config_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND created_by = (SELECT app.current_user_id()) AND cardinality((SELECT app.payroll_admin_company_ids())) > 0"},
   {table:"payroll_txn_submission_config",name:"payroll_txn_submission_config_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[])",check:"tenant_id = (SELECT app.current_tenant_id()) AND id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[])"},
   {table:"payroll_txn_submission_config",name:"payroll_txn_submission_config_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[])",check:null},
   {table:"payroll_txn_submission_config_pay_item",name:"payroll_txn_submission_config_pay_item_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(false))::uuid[])",check:null},
   {table:"payroll_txn_submission_config_pay_item",name:"payroll_txn_submission_config_pay_item_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[])"},
   {table:"payroll_txn_submission_config_pay_item",name:"payroll_txn_submission_config_pay_item_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[])",check:null},
   {table:"payroll_txn_submission_config_master",name:"payroll_txn_submission_config_master_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(false))::uuid[])",check:null},
   {table:"payroll_txn_submission_config_master",name:"payroll_txn_submission_config_master_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[])"},
   {table:"payroll_txn_submission_config_master",name:"payroll_txn_submission_config_master_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND config_id = ANY ((SELECT app.payroll_txn_config_ids(true))::uuid[])",check:null},
   {table:"payroll_txn_submission_config_use",name:"payroll_txn_submission_config_use_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]))",check:null},
   // 10490 (stage 2): a check is read and written by the company's payroll administrators only, never by its submitter.
   {table:"payroll_txn_submission_check",name:"payroll_txn_submission_check_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])",check:null},
   {table:"payroll_txn_submission_check",name:"payroll_txn_submission_check_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) AND checked_by = (SELECT app.current_user_id()) AND submitter_user_id <> ALL ((SELECT app.payroll_txn_own_logins())::uuid[])"},
   {table:"payroll_txn_submission_check",name:"payroll_txn_submission_check_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) AND submitter_user_id <> ALL ((SELECT app.payroll_txn_own_logins())::uuid[])",check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) AND submitter_user_id <> ALL ((SELECT app.payroll_txn_own_logins())::uuid[])"},
   {table:"payroll_txn_submission_check_line",name:"payroll_txn_submission_check_line_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])",check:null},
   {table:"payroll_txn_submission_check_line",name:"payroll_txn_submission_check_line_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])"},
   {table:"payroll_txn_submission_check_line",name:"payroll_txn_submission_check_line_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])",check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])"},
   // 10270 (AI-native P1-6): an AI Centre team's settings. Written by a current group administrator as themselves.
   {table:"ai_team_setting",name:"ai_team_setting_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id())",check:null},
   {table:"ai_team_setting",name:"ai_team_setting_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND changed_by_user_id = (SELECT app.current_user_id())"},
   {table:"ai_team_setting",name:"ai_team_setting_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin()) AND (SELECT app.principal_snapshot_current()) IS TRUE",check:"tenant_id = (SELECT app.current_tenant_id()) AND changed_by_user_id = (SELECT app.current_user_id())"},
   {table:"ai_team_member",name:"ai_team_member_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND cardinality((SELECT app.payroll_admin_company_ids())) > 0",check:null},
   {table:"ai_team_member",name:"ai_team_member_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND added_by_user_id = (SELECT app.current_user_id())"},
   {table:"ai_team_member",name:"ai_team_member_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin()) AND (SELECT app.principal_snapshot_current()) IS TRUE",check:null},
   // 10330 (7ee0135e Stage 2): the entitlement tables a Job Grade period had as it ended. Administrators, for the employments they see.
   {table:"benefit_period_snapshot",name:"benefit_period_snapshot_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()) AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[])",check:null},
   {table:"benefit_period_snapshot",name:"benefit_period_snapshot_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())"},
   {table:"benefit_period_snapshot",name:"benefit_period_snapshot_replace",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()) AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[])",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()) AND replaced_at IS NOT NULL"},
   // 10700 (7ee0135e revision 3): read wherever the employment is visible; inserted and ended by an administrator of the employee's company.
   {table:"employment_leave_benefit_date",name:"employment_leave_benefit_date_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[])",check:null},
   {table:"employment_leave_benefit_date",name:"employment_leave_benefit_date_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND ended_at IS NULL AND EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employment_leave_benefit_date.employment_id AND e.tenant_id = employment_leave_benefit_date.tenant_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))"},
   {table:"employment_leave_benefit_date",name:"employment_leave_benefit_date_end",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND ended_at IS NULL AND EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employment_leave_benefit_date.employment_id AND e.tenant_id = employment_leave_benefit_date.tenant_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:"tenant_id = (SELECT app.current_tenant_id()) AND ended_at IS NOT NULL"},
   // 10710 (PR 718): read wherever the employment is visible, or by its companies' performance and compensation partner; corrected by the tenant-wide super admin.
   {table:"onehr_kpi_line",name:"onehr_kpi_line_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]) OR employment_id = ANY ((SELECT app.onehr_core_partner_employment_ids())::uuid[]))",check:null},
   {table:"onehr_kpi_line",name:"onehr_kpi_line_correct",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector())"},
   {table:"onehr_kpi_plan",name:"onehr_kpi_plan_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]) OR employment_id = ANY ((SELECT app.onehr_core_partner_employment_ids())::uuid[]))",check:null},
   {table:"onehr_kpi_plan",name:"onehr_kpi_plan_correct",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector())"},
   {table:"onehr_kpi_correction",name:"onehr_kpi_correction_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector())",check:null},
   {table:"onehr_kpi_correction",name:"onehr_kpi_correction_add",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector()) AND actor_user_id = (SELECT app.current_user_id())"},
   {table:"onehr_result_history",name:"onehr_result_history_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]) OR employment_id = ANY ((SELECT app.onehr_core_partner_employment_ids())::uuid[]))",check:null},
   // 12010 to 12030: Performance Year-End. An administrator with no company, or the tenant-wide super admin alone. The queue has no application policy.
   {table:"onehr_ye_person",name:"onehr_ye_person_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_cycle",name:"onehr_ye_cycle_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_user_role",name:"onehr_ye_user_role_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_user_role_module",name:"onehr_ye_user_role_module_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_cycle_exclusion",name:"onehr_ye_cycle_exclusion_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_cycle_participant",name:"onehr_ye_cycle_participant_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_offline_result",name:"onehr_ye_offline_result_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_app_setting",name:"onehr_ye_app_setting_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_assignment",name:"onehr_ye_assignment_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_pbt_achievement",name:"onehr_ye_pbt_achievement_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_cycle_module",name:"onehr_ye_cycle_module_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_buceo_seat",name:"onehr_ye_buceo_seat_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_chair_lock",name:"onehr_ye_chair_lock_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_pm_group_member",name:"onehr_ye_pm_group_member_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_tb_round",name:"onehr_ye_tb_round_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_calib_unit_join",name:"onehr_ye_calib_unit_join_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_report_release",name:"onehr_ye_report_release_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_result_release",name:"onehr_ye_result_release_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_talent_release",name:"onehr_ye_talent_release_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_leader_release",name:"onehr_ye_leader_release_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_result_pin",name:"onehr_ye_result_pin_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_rating_record",name:"onehr_ye_rating_record_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_activity_log",name:"onehr_ye_activity_log_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_pm_bg_config",name:"onehr_ye_pm_bg_config_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_kpi_target",name:"onehr_ye_kpi_target_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_kpi_target_approver",name:"onehr_ye_kpi_target_approver_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_kpi_approval",name:"onehr_ye_kpi_approval_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_kpi_result",name:"onehr_ye_kpi_result_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_kpi_nr",name:"onehr_ye_kpi_nr_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_cycle_band",name:"onehr_ye_cycle_band_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_cycle_band_rule",name:"onehr_ye_cycle_band_rule_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_cycle_band_rule_dept",name:"onehr_ye_cycle_band_rule_dept_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_cycle_band_rule_person",name:"onehr_ye_cycle_band_rule_person_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_rating_band",name:"onehr_ye_rating_band_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_band_rule",name:"onehr_ye_band_rule_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_band_rule_dept",name:"onehr_ye_band_rule_dept_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_split_year",name:"onehr_ye_split_year_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_calib_session",name:"onehr_ye_calib_session_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_calib_adjustment",name:"onehr_ye_calib_adjustment_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_group_lock",name:"onehr_ye_group_lock_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_bu_lock",name:"onehr_ye_bu_lock_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_late_band_pin",name:"onehr_ye_late_band_pin_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_pm_group",name:"onehr_ye_pm_group_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_calib_bu_group",name:"onehr_ye_calib_bu_group_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_calib_bu_group_unit",name:"onehr_ye_calib_bu_group_unit_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_calib_bu_group_person",name:"onehr_ye_calib_bu_group_person_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_calib_bu_group_left",name:"onehr_ye_calib_bu_group_left_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_calib_bu_group_out",name:"onehr_ye_calib_bu_group_out_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_calib_bu_panel",name:"onehr_ye_calib_bu_panel_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_calib_bu_panel_unit",name:"onehr_ye_calib_bu_panel_unit_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_calib_bu_panel_weight",name:"onehr_ye_calib_bu_panel_weight_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid))"},
   {table:"onehr_ye_talent_history",name:"onehr_ye_talent_history_admin",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_response",name:"onehr_ye_response_super",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_cycle_statement",name:"onehr_ye_cycle_statement_super",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_tc_assessment",name:"onehr_ye_tc_assessment_super",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_tc_assignment",name:"onehr_ye_tc_assignment_super",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_tc_score",name:"onehr_ye_tc_score_super",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   {table:"onehr_ye_tc_band_weight",name:"onehr_ye_tc_band_weight_super",cmd:"ALL",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super())"},
   // 10440 (board 94b2edd0): the overtime rules check and switch: the company's current administrators, as themselves; its
   // money only by its payroll administrators.
   {table:"overtime_rules_comparison",name:"overtime_rules_comparison_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {table:"overtime_rules_comparison",name:"overtime_rules_comparison_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND created_by_user_id = (SELECT app.current_user_id()) AND completed_at IS NULL"},
   {table:"overtime_rules_comparison",name:"overtime_rules_comparison_complete",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND created_by_user_id = (SELECT app.current_user_id()) AND completed_at IS NULL",check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND completed_at IS NOT NULL"},
   {table:"overtime_rules_comparison_line",name:"overtime_rules_comparison_line_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {table:"overtime_rules_comparison_line",name:"overtime_rules_comparison_line_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])"},
   {table:"overtime_rules_comparison_amount",name:"overtime_rules_comparison_amount_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])",check:null},
   {table:"overtime_rules_comparison_amount",name:"overtime_rules_comparison_amount_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])"},
   {table:"overtime_rules_comparison_acceptance",name:"overtime_rules_comparison_acceptance_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {table:"overtime_rules_comparison_acceptance",name:"overtime_rules_comparison_acceptance_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND accepted_by_user_id = (SELECT app.current_user_id())"},
   {table:"overtime_rules_comparison_group_acceptance",name:"overtime_rules_comparison_group_acceptance_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {table:"overtime_rules_comparison_group_acceptance",name:"overtime_rules_comparison_group_acceptance_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND accepted_by_user_id = (SELECT app.current_user_id())"},
   {table:"overtime_rules_switch",name:"overtime_rules_switch_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {table:"overtime_rules_switch",name:"overtime_rules_switch_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND switched_by_user_id = (SELECT app.current_user_id())"},
   // 10460 (cd72cebb Stage 2): read by an administrator, saved by a group-wide administrator (a shift is shared by every company).
   {table:"shift_auto_overtime",name:"shift_auto_overtime_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())",check:null},
   {table:"shift_auto_overtime",name:"shift_auto_overtime_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin())"},
   // A run covers employees of every company, so only a group-wide administrator reads it.
   {table:"shift_auto_overtime_run",name:"shift_auto_overtime_run_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin())",check:null},
   {table:"shift_auto_overtime_run",name:"shift_auto_overtime_run_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin())"},
   // 10470 (cd72cebb Stage 1): the check before a shift's overtime windows end. A group-wide administrator, as themselves, never an AI agent.
   {table:"shift_ot_window_comparison",name:"shift_ot_window_comparison_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin())",check:null},
   {table:"shift_ot_window_comparison",name:"shift_ot_window_comparison_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND (SELECT app.current_agent_principal()) IS NULL AND created_by_user_id = (SELECT app.current_user_id()) AND completed_at IS NULL AND stopped_at IS NULL"},
   {table:"shift_ot_window_comparison",name:"shift_ot_window_comparison_complete",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND created_by_user_id = (SELECT app.current_user_id()) AND completed_at IS NULL AND stopped_at IS NULL",check:"tenant_id = (SELECT app.current_tenant_id()) AND completed_at IS NOT NULL"},
   {table:"shift_ot_window_comparison_company",name:"shift_ot_window_comparison_company_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin())",check:null},
   {table:"shift_ot_window_comparison_company",name:"shift_ot_window_comparison_company_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND (SELECT app.current_agent_principal()) IS NULL"},
   {table:"shift_ot_window_comparison_line",name:"shift_ot_window_comparison_line_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin())",check:null},
   {table:"shift_ot_window_comparison_line",name:"shift_ot_window_comparison_line_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND (SELECT app.current_agent_principal()) IS NULL"},
   {table:"shift_ot_window_comparison_acceptance",name:"shift_ot_window_comparison_acceptance_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin())",check:null},
   {table:"shift_ot_window_comparison_acceptance",name:"shift_ot_window_comparison_acceptance_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND (SELECT app.current_agent_principal()) IS NULL AND accepted_by_user_id = (SELECT app.current_user_id())"},
   {table:"shift_ot_window_comparison_company_acceptance",name:"shift_ot_window_comparison_company_acceptance_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin())",check:null},
   {table:"shift_ot_window_comparison_company_acceptance",name:"shift_ot_window_comparison_company_acceptance_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND (SELECT app.current_agent_principal()) IS NULL AND accepted_by_user_id = (SELECT app.current_user_id())"},
   // 10280 (AI-native P1-7): a team's standard times. A Workforce insights holder reads and writes them, as themselves.
   {table:"ai_team_standard_time",name:"ai_team_standard_time_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.access_capability_allowed('ai.workforce_insights'::text, NULL::uuid)) IS TRUE",check:null},
   {table:"ai_team_standard_time",name:"ai_team_standard_time_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.access_capability_allowed('ai.workforce_insights'::text, NULL::uuid)) IS TRUE AND (SELECT app.principal_snapshot_current()) IS TRUE AND changed_by_user_id = (SELECT app.current_user_id())"},
   {table:"ai_team_standard_time",name:"ai_team_standard_time_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.access_capability_allowed('ai.workforce_insights'::text, NULL::uuid)) IS TRUE AND (SELECT app.principal_snapshot_current()) IS TRUE",check:"tenant_id = (SELECT app.current_tenant_id()) AND changed_by_user_id = (SELECT app.current_user_id())"},
   {table:"ai_team_standard_time",name:"ai_team_standard_time_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.access_capability_allowed('ai.workforce_insights'::text, NULL::uuid)) IS TRUE AND (SELECT app.principal_snapshot_current()) IS TRUE",check:null},
   // 10500 (AI-native P4-3): a customer's own teams. A group administrator reads all and writes them as themselves; a member reads the teams they are on.
   {table:"ai_own_team",name:"ai_own_team_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.is_group_admin()) OR members @> (SELECT jsonb_build_array(jsonb_build_object('appUserId', app.current_user_id()::text))))",check:null},
   {table:"ai_own_team",name:"ai_own_team_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND created_by_user_id = (SELECT app.current_user_id()) AND changed_by_user_id = (SELECT app.current_user_id())"},
   {table:"ai_own_team",name:"ai_own_team_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin()) AND (SELECT app.principal_snapshot_current()) IS TRUE",check:"tenant_id = (SELECT app.current_tenant_id()) AND changed_by_user_id = (SELECT app.current_user_id())"},
   // 10540 (board a32e894e): only an administrator deletes a leave type, and its rule versions go under the supersede rule's scope.
   {restrictive:true,table:'leave_type',name:'leave_type_delete_admin_only',cmd:'DELETE',role:'ai_hr_app',using:'(SELECT app.is_admin())',check:null},
   {table:'leave_approval_rule',name:'leave_approval_rule_remove',cmd:'DELETE',role:'public',using:'tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()) AND company_ids <@ (SELECT app.admin_company_ids())',check:null},
   // 10570 (board cc6006e7): the employees ticked as the only ones who may ask. The tenant reads them; an administrator of the policy's company writes them.
   {table:"toil_request_member",name:"toil_request_member_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id())",check:null},
   {table:"toil_request_member",name:"toil_request_member_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND policy_id = ANY (ARRAY(SELECT p.id FROM public.toil_policy p WHERE p.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))"},
   {table:"toil_request_member",name:"toil_request_member_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND policy_id = ANY (ARRAY(SELECT p.id FROM public.toil_policy p WHERE p.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))",check:"tenant_id = (SELECT app.current_tenant_id()) AND policy_id = ANY (ARRAY(SELECT p.id FROM public.toil_policy p WHERE p.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))"},
   {table:"toil_request_member",name:"toil_request_member_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND policy_id = ANY (ARRAY(SELECT p.id FROM public.toil_policy p WHERE p.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))",check:null},
   // 11050 (board 59c30760): an administrator reads the templates that name one of their companies, and changes one only when they
   // administer every company it names; an all-companies template and the switch belong to group administrators. Never an agent.
   {table:"work_email_template",name:"work_email_template_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.is_group_admin()) OR (all_companies AND (SELECT app.is_admin())) OR id = ANY (ARRAY(SELECT c.template_id FROM public.work_email_template_company c WHERE c.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))))",check:null},
   {table:"work_email_template",name:"work_email_template_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND (SELECT app.is_admin())))"},
   {table:"work_email_template",name:"work_email_template_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND (SELECT app.is_admin()) AND id <> ALL ((SELECT app.work_email_shared_templates((SELECT app.admin_company_ids())::uuid[]))::uuid[])))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND (SELECT app.is_admin()) AND id <> ALL ((SELECT app.work_email_shared_templates((SELECT app.admin_company_ids())::uuid[]))::uuid[])))"},
   {table:"work_email_template",name:"work_email_template_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND (SELECT app.is_admin()) AND id <> ALL ((SELECT app.work_email_shared_templates((SELECT app.admin_company_ids())::uuid[]))::uuid[])))",check:null},
   {table:"work_email_template_company",name:"work_email_template_company_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())",check:null},
   {table:"work_email_template_company",name:"work_email_template_company_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND template_id <> ALL ((SELECT app.work_email_shared_templates((SELECT app.admin_company_ids())::uuid[]))::uuid[])"},
   {table:"work_email_template_company",name:"work_email_template_company_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND template_id <> ALL ((SELECT app.work_email_shared_templates((SELECT app.admin_company_ids())::uuid[]))::uuid[])",check:null},
   {table:"work_email_setting",name:"work_email_setting_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())",check:null},
   {table:"work_email_setting",name:"work_email_setting_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin())"},
   {table:"work_email_setting",name:"work_email_setting_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin())",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.is_group_admin())"},
   // 10630 (board 85115f2d): an administrator of the company reads and writes its templates; any administrator reads an
   // all-companies template and only a group administrator writes one. Never an agent.
   {table:"hiring_default_template",name:"hiring_default_template_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR (company_id IS NULL AND (SELECT app.is_admin())))",check:null},
   {table:"hiring_default_template",name:"hiring_default_template_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR (company_id IS NULL AND (SELECT app.is_group_admin())))"},
   {table:"hiring_default_template",name:"hiring_default_template_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR (company_id IS NULL AND (SELECT app.is_group_admin())))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR (company_id IS NULL AND (SELECT app.is_group_admin())))"},
   {table:"hiring_default_template",name:"hiring_default_template_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR (company_id IS NULL AND (SELECT app.is_group_admin())))",check:null},
   // The line beside a draft: seen where its draft is, written once for a template of the draft's company or of all.
   {table:"employee_draft_hiring_template",name:"employee_draft_hiring_template_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.employee_draft d WHERE d.id = employee_draft_hiring_template.draft_id AND d.tenant_id = employee_draft_hiring_template.tenant_id)",check:null},
   {table:"employee_draft_hiring_template",name:"employee_draft_hiring_template_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND EXISTS (SELECT 1 FROM public.employee_draft d JOIN public.hiring_default_template t ON t.tenant_id = d.tenant_id AND (t.company_id IS NULL OR t.company_id = d.company_id) WHERE d.id = employee_draft_hiring_template.draft_id AND d.tenant_id = employee_draft_hiring_template.tenant_id AND t.id = employee_draft_hiring_template.hiring_template_id)"},
   // 10640 (board 9f7e15ef stage 2): an application is read and sent by whoever can see the employment, the sender naming only
   // themselves; its one file is read by whoever can read at least one of its dates.
   {table:"overtime_application",name:"overtime_application_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[])",check:null},
   {table:"overtime_application",name:"overtime_application_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]) AND submitted_by_user_id = (SELECT app.current_user_id())"},
   {table:"attendance_correction_attachment",name:"overtime_application_attachment_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND overtime_application_id IS NOT NULL AND (SELECT true FROM public.attendance_correction c WHERE c.overtime_application_id = attendance_correction_attachment.overtime_application_id AND c.tenant_id = attendance_correction_attachment.tenant_id LIMIT 1)",check:null},
   // 10650 (who may delete a row): restrictive, DELETE only, for the application role; every answer runs once per statement.
   {restrictive:true,table:"attendance_rule",name:"attendance_rule_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"attendance_rule_ot_row",name:"attendance_rule_ot_row_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"claim_form_field",name:"claim_form_field_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"claim_item",name:"claim_item_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"claim_mileage_rate",name:"claim_mileage_rate_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"claim_policy",name:"claim_policy_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"claim_type",name:"claim_type_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"dashboard_card_config",name:"dashboard_card_config_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"entitlement_template",name:"entitlement_template_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"holiday",name:"holiday_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"holiday_group",name:"holiday_group_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"holiday_group_holiday",name:"holiday_group_holiday_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"leave_approval_template",name:"leave_approval_template_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"leave_entitlement_recalc_audit",name:"leave_entitlement_recalc_audit_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"leave_generation_run",name:"leave_generation_run_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"leave_generation_run_item",name:"leave_generation_run_item_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"leave_shared_group",name:"leave_shared_group_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"leave_shared_group_member",name:"leave_shared_group_member_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"leave_shared_group_reset_archive",name:"leave_shared_group_reset_archive_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"movement_event_type",name:"movement_event_type_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"pay_component",name:"pay_component_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"payroll_import_code",name:"payroll_import_code_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"shift",name:"shift_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"shift_ot_window",name:"shift_ot_window_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"tenant_counter",name:"tenant_counter_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"entitlement_eligibility_rule",name:"entitlement_eligibility_rule_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"attendance_allowance_policy",name:"attendance_allowance_policy_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"company_logo",name:"company_logo_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"company_statutory_my",name:"company_statutory_my_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"leave_encashment_policy",name:"leave_encashment_policy_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"payroll_policy",name:"payroll_policy_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"toil_policy",name:"toil_policy_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"business_unit",name:"business_unit_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"cost_center",name:"cost_center_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"department",name:"department_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"position",name:"position_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"leave_approval_policy",name:"leave_approval_policy_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR (leave_type_id IS NOT NULL AND (SELECT app.is_admin()))",check:null},
   {restrictive:true,table:"employee_id_config",name:"employee_id_config_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(company_id IS NULL AND (SELECT app.is_admin())) OR company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"attendance_policy",name:"attendance_policy_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"payroll_cycle",name:"payroll_cycle_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"pay_period",name:"pay_period_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"payroll_batch",name:"payroll_batch_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])",check:null},
   {restrictive:true,table:"reporting_line_scope",name:"reporting_line_scope_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"reporting_line",name:"reporting_line_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_admin())",check:null},
   {restrictive:true,table:"ea_override",name:"ea_override_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = ea_override.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"employee_clocking_location",name:"employee_clocking_location_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employee_clocking_location.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"employee_cp38",name:"employee_cp38_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employee_cp38.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"employee_loan",name:"employee_loan_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employee_loan.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"loan_repayment",name:"loan_repayment_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = loan_repayment.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"employee_qualification",name:"employee_qualification_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employee_qualification.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"employment_pay_component",name:"employment_pay_component_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employment_pay_component.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"employment_review_reminder",name:"employment_review_reminder_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employment_review_reminder.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"employment_shift_arrangement",name:"employment_shift_arrangement_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employment_shift_arrangement.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"leave_encashment_snapshot",name:"leave_encashment_snapshot_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = leave_encashment_snapshot.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"review_document",name:"review_document_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = review_document.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"attendance_day_adjustment",name:"attendance_day_adjustment_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = attendance_day_adjustment.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) AND NOT EXISTS (SELECT 1 FROM public.employment e JOIN public.app_user u ON u.person_id = e.person_id AND u.tenant_id = e.tenant_id WHERE e.id = attendance_day_adjustment.employment_id AND u.id = (SELECT app.current_user_id()))",check:null},
   {restrictive:true,table:"employee_dependent",name:"employee_dependent_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM public.employment e WHERE e.person_id = employee_dependent.person_id AND e.tenant_id = (SELECT app.current_tenant_id()) AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (employee_dependent.person_id IN (SELECT unnest((SELECT app.employed_person_ids()))))))",check:null},
   {restrictive:true,table:"person_emergency_contact",name:"person_emergency_contact_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM public.employment e WHERE e.person_id = person_emergency_contact.person_id AND e.tenant_id = (SELECT app.current_tenant_id()) AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (person_emergency_contact.person_id IN (SELECT unnest((SELECT app.employed_person_ids()))))))",check:null},
   {restrictive:true,table:"person_photo",name:"person_photo_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM public.employment e WHERE e.person_id = person_photo.person_id AND e.tenant_id = (SELECT app.current_tenant_id()) AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (person_photo.person_id IN (SELECT unnest((SELECT app.employed_person_ids()))))))",check:null},
   {restrictive:true,table:"employee_statutory_my",name:"employee_statutory_my_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM public.employment e WHERE e.person_id = employee_statutory_my.person_id AND e.tenant_id = (SELECT app.current_tenant_id()) AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (employee_statutory_my.person_id IN (SELECT unnest((SELECT app.employed_person_ids()))))))",check:null},
   {restrictive:true,table:"person",name:"person_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM public.employment e WHERE e.person_id = person.id AND e.tenant_id = (SELECT app.current_tenant_id()) AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (person.id IN (SELECT unnest((SELECT app.employed_person_ids()))))))",check:null},
   {restrictive:true,table:"app_user",name:"app_user_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"(SELECT app.is_group_admin())",check:null},
   {restrictive:true,table:"payslip",name:"payslip_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = payslip.employment_id AND e.company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"assignment",name:"assignment_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"EXISTS (SELECT 1 FROM public.employment e WHERE e.id = assignment.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {restrictive:true,table:"employment",name:"employment_delete_admin",cmd:"DELETE",role:"ai_hr_app",using:"company_id = ANY ((SELECT app.admin_company_ids())::uuid[])",check:null},
   // 10660 (board 4972accf): API Builder. A person reaches a connection, action or run only with the permission in every one
   // of its companies (app.api_builder_company_ids, once per statement); versions, approvals and batches through their parent.
   {table:"api_connection",name:"api_connection_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_view'))",check:null},
   {table:"api_connection",name:"api_connection_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND created_by = (SELECT app.current_user_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))"},
   {table:"api_connection",name:"api_connection_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))",check:"tenant_id = (SELECT app.current_tenant_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))"},
   {table:"api_connection_version",name:"api_connection_version_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.api_connection c WHERE c.id = api_connection_version.connection_id)",check:null},
   {table:"api_connection_version",name:"api_connection_version_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND created_by = (SELECT app.current_user_id()) AND EXISTS (SELECT 1 FROM public.api_connection c WHERE c.id = api_connection_version.connection_id AND c.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')))"},
   {table:"api_action",name:"api_action_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_view'))",check:null},
   {table:"api_action",name:"api_action_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND created_by = (SELECT app.current_user_id()) AND approved_version_id IS NULL AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))"},
   {table:"api_action",name:"api_action_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND (company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')) OR company_ids <@ (SELECT app.api_builder_company_ids('integration.api_approve')))",check:"tenant_id = (SELECT app.current_tenant_id()) AND (company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')) OR company_ids <@ (SELECT app.api_builder_company_ids('integration.api_approve')))"},
   {table:"api_action_version",name:"api_action_version_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_action_version.action_id)",check:null},
   {table:"api_action_version",name:"api_action_version_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND created_by = (SELECT app.current_user_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')) AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_action_version.action_id AND a.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))) AND EXISTS (SELECT 1 FROM public.api_connection c WHERE c.id = api_action_version.connection_id AND c.archived_at IS NULL AND c.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')))"},
   {table:"api_approval",name:"api_approval_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_approval.action_id)",check:null},
   {table:"api_approval",name:"api_approval_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND requested_by = (SELECT app.current_user_id()) AND outcome = 'pending' AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_approval.action_id AND a.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')))"},
   {table:"api_approval",name:"api_approval_decide",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND outcome = 'pending'",check:"tenant_id = (SELECT app.current_tenant_id()) AND decided_by = (SELECT app.current_user_id()) AND ( (outcome IN ('approved','rejected') AND requested_by <> (SELECT app.current_user_id()) AND version_author <> (SELECT app.current_user_id()) AND connection_author <> (SELECT app.current_user_id()) AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_approval.action_id AND a.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_approve')))) OR (outcome = 'withdrawn' AND requested_by = (SELECT app.current_user_id()) AND EXISTS (SELECT 1 FROM public.api_action a WHERE a.id = api_approval.action_id AND a.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')))))"},
   {table:"api_run",name:"api_run_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_view'))",check:null},
   {table:"api_run",name:"api_run_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND started_by = (SELECT app.current_user_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))"},
   {table:"api_run",name:"api_run_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND started_by = (SELECT app.current_user_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))",check:"tenant_id = (SELECT app.current_tenant_id()) AND company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage'))"},
   {table:"api_run_batch",name:"api_run_batch_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.api_run r WHERE r.id = api_run_batch.run_id)",check:null},
   {table:"api_run_batch",name:"api_run_batch_write",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.api_run r WHERE r.id = api_run_batch.run_id AND r.started_by = (SELECT app.current_user_id()) AND r.company_ids <@ (SELECT app.api_builder_company_ids('integration.api_manage')))"},
   // 10780 (board b0cdd1da): OT Claimable Condition. Templates are read by HR of one of their companies and written by HR of all of them, as they were and as they become.
   {table:"overtime_claim_template",name:"overtime_claim_template_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.is_group_admin()) OR (all_companies AND cardinality((SELECT app.admin_company_ids())::uuid[]) > 0) OR company_ids && (SELECT app.admin_company_ids())::uuid[])",check:null},
   {table:"overtime_claim_template",name:"overtime_claim_template_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND created_by = (SELECT app.current_user_id()) AND updated_by = (SELECT app.current_user_id()) AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND company_ids <@ (SELECT app.admin_company_ids())::uuid[]))"},
   {table:"overtime_claim_template",name:"overtime_claim_template_update",cmd:"UPDATE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND deleted_at IS NULL AND (SELECT app.principal_snapshot_current()) IS TRUE AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND company_ids <@ (SELECT app.admin_company_ids())::uuid[]))",check:"tenant_id = (SELECT app.current_tenant_id()) AND updated_by = (SELECT app.current_user_id()) AND (deleted_by IS NULL OR deleted_by = (SELECT app.current_user_id())) AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND company_ids <@ (SELECT app.admin_company_ids())::uuid[]))"},
   {table:"overtime_claim_template_version",name:"overtime_claim_template_version_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.is_group_admin()) OR (all_companies AND cardinality((SELECT app.admin_company_ids())::uuid[]) > 0) OR company_ids && (SELECT app.admin_company_ids())::uuid[])",check:null},
   {table:"overtime_claim_template_version",name:"overtime_claim_template_version_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE AND created_by = (SELECT app.current_user_id()) AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND company_ids <@ (SELECT app.admin_company_ids())::uuid[])) AND EXISTS (SELECT 1 FROM public.overtime_claim_template t WHERE t.id = overtime_claim_template_version.template_id AND t.tenant_id = overtime_claim_template_version.tenant_id AND t.deleted_at IS NULL AND ((SELECT app.is_group_admin()) OR (NOT t.all_companies AND t.company_ids <@ (SELECT app.admin_company_ids())::uuid[])))"},
   {table:"overtime_claim_version_salary",name:"overtime_claim_version_salary_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.overtime_claim_template_version v WHERE v.id = overtime_claim_version_salary.version_id AND v.tenant_id = overtime_claim_version_salary.tenant_id AND ((SELECT app.is_group_admin()) OR (NOT v.all_companies AND v.company_ids <@ (SELECT app.admin_company_ids())::uuid[])))",check:null},
   {table:"overtime_claim_version_salary",name:"overtime_claim_version_salary_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.overtime_claim_template_version v WHERE v.id = overtime_claim_version_salary.version_id AND v.tenant_id = overtime_claim_version_salary.tenant_id AND v.has_salary_range AND v.created_by = (SELECT app.current_user_id()) AND ((SELECT app.is_group_admin()) OR (NOT v.all_companies AND v.company_ids <@ (SELECT app.admin_company_ids())::uuid[])))"},
   {table:"overtime_claim_decision",name:"overtime_claim_decision_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.employment e WHERE e.id = overtime_claim_decision.employment_id AND e.tenant_id = overtime_claim_decision.tenant_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))",check:null},
   {table:"overtime_claim_decision",name:"overtime_claim_decision_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id())"},
   // 10780 end.
   // 10890 (board 9f9e4adb): the account reads the settings and an administrator adds them in their own name; the dates belong to the payroll administrators of the line's company.
   {table:"attendance_deduction_revision",name:"attendance_deduction_revision_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id())",check:null},
   {table:"attendance_deduction_revision",name:"attendance_deduction_revision_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()) AND created_by = (SELECT app.current_user_id())"},
   {table:"payroll_attendance_deduction_day",name:"payroll_attendance_deduction_day_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])",check:null},
   {table:"payroll_attendance_deduction_day",name:"payroll_attendance_deduction_day_insert",cmd:"INSERT",role:"public",using:null,check:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])"},
   {table:"payroll_attendance_deduction_day",name:"payroll_attendance_deduction_day_delete",cmd:"DELETE",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])",check:null},
   // 11060 (board 86f2a191): every session of the account reads the order; an administrator writes only a workflow whose companies are all theirs.
   {table:"leave_approval_workflow_order",name:"leave_approval_workflow_order_read",cmd:"SELECT",role:"public",using:"tenant_id = app.current_tenant_id()",check:null},
   {table:"leave_approval_workflow_order",name:"leave_approval_workflow_order_start",cmd:"INSERT",role:"public",using:null,check:"tenant_id = app.current_tenant_id() AND (SELECT app.is_admin()) AND (NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[]))) OR (NOT EXISTS (SELECT 1 FROM public.leave_approval_template t WHERE t.tenant_id = app.current_tenant_id() AND t.active) AND NOT EXISTS (SELECT 1 FROM public.leave_approval_policy p WHERE p.tenant_id = app.current_tenant_id() AND p.active) AND NOT EXISTS (SELECT 1 FROM public.leave_approval_rule r WHERE r.tenant_id = app.current_tenant_id() AND r.superseded_at IS NULL)))"},
   {table:"leave_approval_workflow_order",name:"leave_approval_workflow_order_change",cmd:"UPDATE",role:"public",using:"tenant_id = app.current_tenant_id() AND (SELECT app.is_admin())",check:"tenant_id = app.current_tenant_id() AND (SELECT app.is_admin())"},
   {table:"leave_approval_template_company",name:"leave_approval_template_company_read",cmd:"SELECT",role:"public",using:"tenant_id = app.current_tenant_id()",check:null},
   {table:"leave_approval_template_company",name:"leave_approval_template_company_add",cmd:"INSERT",role:"public",using:null,check:"tenant_id = app.current_tenant_id() AND (SELECT app.is_admin()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND NOT EXISTS (SELECT 1 FROM public.leave_approval_template t WHERE t.id = leave_approval_template_company.template_id AND t.all_companies) AND NOT EXISTS (SELECT 1 FROM public.leave_approval_template_company other WHERE other.template_id = leave_approval_template_company.template_id AND NOT (other.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))"},
   {table:"leave_approval_template_company",name:"leave_approval_template_company_remove",cmd:"DELETE",role:"public",using:"tenant_id = app.current_tenant_id() AND (SELECT app.is_admin()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND NOT EXISTS (SELECT 1 FROM public.leave_approval_template_company other WHERE other.template_id = leave_approval_template_company.template_id AND NOT (other.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))",check:null},
   {table:"leave_workflow_use",name:"leave_workflow_use_read",cmd:"SELECT",role:"public",using:"tenant_id = app.current_tenant_id()",check:null},
   {table:"leave_workflow_use",name:"leave_workflow_use_add",cmd:"INSERT",role:"public",using:null,check:"tenant_id = app.current_tenant_id()"},
   {restrictive:true,table:"leave_approval_template",name:"leave_approval_template_scope_insert",cmd:"INSERT",role:"ai_hr_app",using:null,check:"NOT all_companies OR NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[])))"},
   {restrictive:true,table:"leave_approval_template",name:"leave_approval_template_scope_update",cmd:"UPDATE",role:"ai_hr_app",using:"NOT EXISTS (SELECT 1 FROM public.leave_approval_workflow_order o WHERE o.tenant_id = app.current_tenant_id()) OR CASE WHEN all_companies THEN NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[]))) ELSE NOT EXISTS (SELECT 1 FROM public.leave_approval_template_company l WHERE l.template_id = leave_approval_template.id AND NOT (l.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))) END",check:"NOT EXISTS (SELECT 1 FROM public.leave_approval_workflow_order o WHERE o.tenant_id = app.current_tenant_id()) OR CASE WHEN all_companies THEN NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[]))) ELSE NOT EXISTS (SELECT 1 FROM public.leave_approval_template_company l WHERE l.template_id = leave_approval_template.id AND NOT (l.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))) END"},
   {restrictive:true,table:"leave_approval_template",name:"leave_approval_template_scope_delete",cmd:"DELETE",role:"ai_hr_app",using:"NOT EXISTS (SELECT 1 FROM public.leave_approval_workflow_order o WHERE o.tenant_id = app.current_tenant_id()) OR CASE WHEN all_companies THEN NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[]))) ELSE NOT EXISTS (SELECT 1 FROM public.leave_approval_template_company l WHERE l.template_id = leave_approval_template.id AND NOT (l.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))) END",check:null},
   // 11180 (board 274894d1): an administrator reads the organisation's version, which their own roster change applies; the owner, inside the
   // functions that check the caller themselves, reads the cases of the tenant first. It gives ai_hr_app nothing.
   {table:"replacement_holiday_policy",name:"replacement_holiday_policy_organisation_read",cmd:"SELECT",role:"public",using:"tenant_id = (SELECT app.current_tenant_id()) AND company_id IS NULL AND (SELECT NOT (app.employment_admin_maps(true)->'a' ? 'none'))",check:null},
   {table:"replacement_holiday",name:"zz_replacement_holiday_definer_read",cmd:"SELECT",role:"public",using:"current_user <> 'ai_hr_app' AND tenant_id = (SELECT app.current_tenant_id())",check:null},
   // 11130 (board 1d8bcf8e): the rule on the visible people that both tables have already, and one condition more, under a name that is asked
   // first by a transaction that reads many requests. It gives nobody a row they could not read before.
   {table:"attendance_workflow_request",name:"zz_attendance_visible_first",cmd:"SELECT",role:"ai_hr_app",using:"(SELECT coalesce(current_setting('app.attendance_visible_first', true), '') = 'on') AND tenant_id = app.current_tenant_id() AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[])",check:null},
   {table:"attendance_correction",name:"zz_attendance_visible_first",cmd:"SELECT",role:"ai_hr_app",using:"(SELECT coalesce(current_setting('app.attendance_visible_first', true), '') = 'on') AND tenant_id = app.current_tenant_id() AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[])",check:null},
  ];
  const policyIdentity=(policy:ApprovedPolicy)=>({schemaname:policy.table.startsWith('app.')?'app':'public',tablename:policy.table.replace(/^app\./,''),policyname:policy.name});
  const isApprovedPolicy=(row:(typeof afterPerformancePrivileges.policies)[number])=>approvedPolicies.some(policy=>samePolicy(policyIdentity(policy),row));
  expect(beforePerformancePrivileges.policies.filter(isApprovedPolicy)).toEqual([]);
  type ApprovedPolicyRow={schemaname:string;tablename:string;policyname:string;permissive:string;roles:string;cmd:string;qual:string|null;with_check:string|null};
  const renderedApproved=await storage.client.begin(async tx=>{
   const rows:ApprovedPolicyRow[]=[];
   for(const policy of approvedPolicies){
    const table=policy.table.startsWith('app.')?policy.table:'public.'+policy.table;
    await tx.unsafe(`create policy approved_forward_reference on ${table}${policy.restrictive?' as restrictive':''} for ${policy.cmd} to ${policy.role}${policy.using?` using (${policy.using})`:''}${policy.check?` with check (${policy.check})`:''}`);
    const identity=policyIdentity(policy);
    const [row]=await tx<ApprovedPolicyRow[]>`select schemaname::text,tablename::text,policyname::text,permissive::text,roles::text,cmd::text,qual,with_check from pg_policies where schemaname=${identity.schemaname} and tablename=${identity.tablename} and policyname='approved_forward_reference'`;
    rows.push({...row,policyname:policy.name});await tx.unsafe(`drop policy approved_forward_reference on ${table}`);
   }
   return rows;
  });
  const policyOrder=(a:{schemaname:string;tablename:string;policyname:string},b:{schemaname:string;tablename:string;policyname:string})=>{
   const left=[a.schemaname,a.tablename,a.policyname].join('.'),right=[b.schemaname,b.tablename,b.policyname].join('.');return left<right?-1:left>right?1:0;
  };
  expect(afterPerformancePrivileges.policies.filter(isApprovedPolicy)).toEqual(renderedApproved.sort(policyOrder));
  // Resignation9991: exact new policies, parsed independently on their actual tables. No prefix exception.
  const resignationPolicies = [
   {schema:'public',table:'resignation_communication_test',name:'resignation_communication_test_owner',cmd:'ALL',roles:'ai_hr_owner',using:'app.acting_as_owner()',check:'app.acting_as_owner()'},
  {
    "schema": "public",
    "table": "lc_v9_config",
    "name": "resignation_handoff_config_read",
    "cmd": "SELECT",
    "roles": "ai_hr_app",
    "using": "tenant_id=app.current_tenant_id() AND app.resignation_handoff_active()",
    "check": null
  },
  {
    "schema": "public",
    "table": "resignation_journey",
    "name": "resignation_journey_owner",
    "cmd": "ALL",
    "roles": "ai_hr_owner",
    "using": "app.acting_as_owner()",
    "check": "app.acting_as_owner()"
  },
  {
    "schema": "app",
    "table": "resignation_runtime_verifier",
    "name": "resignation_runtime_owner",
    "cmd": "ALL",
    "roles": "ai_hr_owner",
    "using": "app.acting_as_owner()",
    "check": "app.acting_as_owner()"
  },
  {
    "schema": "app",
    "table": "resignation_runtime_state",
    "name": "resignation_runtime_owner",
    "cmd": "ALL",
    "roles": "ai_hr_owner",
    "using": "app.acting_as_owner()",
    "check": "app.acting_as_owner()"
  },
  {
    "schema": "public",
    "table": "resignation_journey",
    "name": "resignation_journey_read",
    "cmd": "SELECT",
    "roles": "ai_hr_app",
    "using": "tenant_id=app.current_tenant_id() AND app.resignation_runtime_readable(id,employment_id,company_id)",
    "check": null
  },
  {
    "schema": "public",
    "table": "resignation_journey_file",
    "name": "resignation_journey_file_owner",
    "cmd": "ALL",
    "roles": "ai_hr_owner",
    "using": "app.acting_as_owner()",
    "check": "app.acting_as_owner()"
  },
  {
    "schema": "public",
    "table": "resignation_journey_file",
    "name": "resignation_journey_file_read",
    "cmd": "SELECT",
    "roles": "ai_hr_app",
    "using": "tenant_id=app.current_tenant_id() AND app.resignation_journey_access(case_id) AND document_id IS NULL",
    "check": null
  },
  {
    "schema": "public",
    "table": "resignation_journey_file",
    "name": "resignation_journey_file_insert",
    "cmd": "INSERT",
    "roles": "ai_hr_app",
    "using": null,
    "check": "tenant_id=app.current_tenant_id() AND uploaded_by=app.current_user_id() AND document_id IS NULL AND EXISTS(SELECT 1 FROM resignation_journey j CROSS JOIN LATERAL jsonb_array_elements(coalesce(j.data->'waits','[]'::jsonb)) w WHERE j.tenant_id=resignation_journey_file.tenant_id AND j.id=resignation_journey_file.case_id AND w->>'kind'='file' AND w->>'id'=resignation_journey_file.task_id AND w->>'slot'=resignation_journey_file.slot AND w->'to' ? app.current_user_id()::text)"
  },
  {
    "schema": "public",
    "table": "lc_v9_case",
    "name": "resignation_handoff_case_read",
    "cmd": "SELECT",
    "roles": "ai_hr_app",
    "using": "tenant_id=app.current_tenant_id() AND app.resignation_handoff_active() AND data->>'resignationSourceCaseId'=current_setting('app.resignation_handoff',true)",
    "check": null
  },
  {
    "schema": "public",
    "table": "lc_v9_case",
    "name": "resignation_handoff_case_insert",
    "cmd": "INSERT",
    "roles": "ai_hr_app",
    "using": null,
    "check": "tenant_id=app.current_tenant_id() AND app.resignation_handoff_active() AND module='off' AND data->>'resignationSourceCaseId'=current_setting('app.resignation_handoff',true) AND EXISTS(SELECT 1 FROM resignation_journey j WHERE j.id::text=current_setting('app.resignation_handoff',true) AND j.tenant_id=lc_v9_case.tenant_id AND j.employment_id=lc_v9_case.employment_id AND j.company_id=lc_v9_case.company_id AND j.offboarding_case_id IS NULL)"
  },
  {
    "schema": "app",
    "table": "resignation_notification_receipt",
    "name": "resignation_notification_owner",
    "cmd": "ALL",
    "roles": "ai_hr_owner",
    "using": "app.acting_as_owner()",
    "check": "app.acting_as_owner()"
  },
  {
    "schema": "public",
    "table": "resignation_request_attachment",
    "name": "resignation_journey_supporting_read",
    "cmd": "SELECT",
    "roles": "ai_hr_app",
    "using": "tenant_id=app.current_tenant_id() AND app.resignation_journey_access(resignation_request_id)",
    "check": null
  }
] as const;
  const isResignationPolicy=(row:(typeof afterPerformancePrivileges.policies)[number])=>resignationPolicies.some(p=>p.schema===row.schemaname&&p.table===row.tablename&&p.name===row.policyname);
  expect(beforePerformancePrivileges.policies.filter(isResignationPolicy)).toEqual([]);
  const resignationRendered=await storage.client.begin(async tx=>{
   const reviewed=[];
   for(const policy of resignationPolicies){
    const qualified=policy.schema+'.'+policy.table;
    await tx.unsafe('create policy upgrade_expected_resignation on '+qualified+' for '+policy.cmd+' to '+policy.roles+(policy.using?' using ('+policy.using+')':'')+(policy.check?' with check ('+policy.check+')':''));
    const [row]=await tx`select qual,with_check from pg_policies where schemaname=${policy.schema} and tablename=${policy.table} and policyname='upgrade_expected_resignation'`;
    reviewed.push(row);await tx.unsafe('drop policy upgrade_expected_resignation on '+qualified);
   }
   return reviewed;
  });
  expect(afterPerformancePrivileges.policies.filter(isResignationPolicy)).toHaveLength(resignationPolicies.length);
  resignationPolicies.forEach((policy,index)=>{
   const actual=afterPerformancePrivileges.policies.find(row=>row.schemaname===policy.schema&&row.tablename===policy.table&&row.policyname===policy.name);
   expect(actual,policy.schema+'.'+policy.table+'.'+policy.name).toEqual({schemaname:policy.schema,tablename:policy.table,policyname:policy.name,permissive:'PERMISSIVE',roles:'{'+policy.roles+'}',cmd:policy.cmd,qual:resignationRendered[index].qual,with_check:resignationRendered[index].with_check});
  });
  // Every new Contract policy has an exact table/name/role/command and independently
  // parsed literal predicate. A prefix is never permission to omit an unexpected policy.
  const contractPolicies=contractIntent.policiesAdded;
  const isContractPolicy=(row:(typeof afterPerformancePrivileges.policies)[number])=>contractPolicies.some(policy=>policy.schema===row.schemaname&&policy.table===row.tablename&&policy.name===row.policyname);
  expect(beforePerformancePrivileges.policies.filter(isContractPolicy)).toEqual([]);
  const contractRendered=await storage.client.begin(async tx=>{
   const reviewed=[];
   for(const policy of contractPolicies){
    const qualified=policy.schema+'.'+policy.table;
    await tx.unsafe('create policy upgrade_expected_contract on '+qualified+' for '+policy.cmd+' to '+policy.roles+(policy.using?' using ('+policy.using+')':'')+(policy.check?' with check ('+policy.check+')':''));
    const [row]=await tx`select qual,with_check from pg_policies where schemaname=${policy.schema} and tablename=${policy.table} and policyname='upgrade_expected_contract'`;
    reviewed.push(row);await tx.unsafe('drop policy upgrade_expected_contract on '+qualified);
   }
   return reviewed;
  });
  expect(afterPerformancePrivileges.policies.filter(isContractPolicy)).toHaveLength(contractPolicies.length);
  contractPolicies.forEach((policy,index)=>{
   const actual=afterPerformancePrivileges.policies.find(row=>row.schemaname===policy.schema&&row.tablename===policy.table&&row.policyname===policy.name);
   expect(actual,policy.schema+'.'+policy.table+'.'+policy.name).toEqual({schemaname:policy.schema,tablename:policy.table,policyname:policy.name,permissive:'PERMISSIVE',roles:'{'+policy.roles+'}',cmd:policy.cmd,qual:contractRendered[index].qual,with_check:contractRendered[index].with_check});
  });
  // 5842 narrows only legacy On/Off asset reads/inserts to rows outside shared automation.
  // Independently parse both 0715 and 5842 literals, then pin every before/after policy field.
  const legacyEmailAssetPolicies=[
   {name:'lc_v9_email_asset_insert',cmd:'INSERT',using:null,check:'tenant_id=app.current_tenant_id() AND app.is_group_admin() AND uploaded_by=app.current_user_id()'},
   {name:'lc_v9_email_asset_read',cmd:'SELECT',using:'tenant_id=app.current_tenant_id() AND app.current_user_id() IS NOT NULL AND (app.is_admin() OR app.is_group_admin())',check:null},
  ];
  type LegacyAssetPredicate={qual:string|null;with_check:string|null};
  const legacyEmailAssetPredicates=await storage.client.begin(async tx=>{
   const reviewed:{before:LegacyAssetPredicate;after:LegacyAssetPredicate}[]=[];
   for(const policy of legacyEmailAssetPolicies){
    const versions:LegacyAssetPredicate[]=[];
    for(const sharedBoundary of [false,true]){
     const prefix=sharedBoundary?'automation_module IS NULL AND ':'';
     await tx.unsafe('create policy upgrade_expected_legacy_email_asset on public.lc_v9_email_asset for '+policy.cmd+' to public'+(policy.using?' using ('+prefix+policy.using+')':'')+(policy.check?' with check ('+prefix+policy.check+')':''));
     const [row]=await tx<LegacyAssetPredicate[]>`select qual,with_check from pg_policies where schemaname='public' and tablename='lc_v9_email_asset' and policyname='upgrade_expected_legacy_email_asset'`;
     versions.push(row);
     await tx.unsafe('drop policy upgrade_expected_legacy_email_asset on public.lc_v9_email_asset');
    }
    reviewed.push({before:versions[0],after:versions[1]});
   }
   return reviewed;
  });
  const legacyEmailAssetIndex=(row:(typeof afterPerformancePrivileges.policies)[number])=>row.schemaname==='public'&&row.tablename==='lc_v9_email_asset'?legacyEmailAssetPolicies.findIndex(policy=>policy.name===row.policyname):-1;
  legacyEmailAssetPolicies.forEach((policy,index)=>{
   const identity={schemaname:'public',tablename:'lc_v9_email_asset',policyname:policy.name,permissive:'PERMISSIVE',roles:'{public}',cmd:policy.cmd};
   expect(beforePerformancePrivileges.policies.filter(row=>legacyEmailAssetIndex(row)===index),policy.name+' original source').toEqual([{...identity,...legacyEmailAssetPredicates[index].before}]);
   expect(afterPerformancePrivileges.policies.filter(row=>legacyEmailAssetIndex(row)===index),policy.name+' reviewed narrowing').toEqual([{...identity,...legacyEmailAssetPredicates[index].after}]);
  });
  const originalLegacyEmailAssetPredicate=(row:(typeof afterPerformancePrivileges.policies)[number])=>{
   const index=legacyEmailAssetIndex(row);
   return index<0?row:{...row,...legacyEmailAssetPredicates[index].before};
  };
  const sixItemRelations={
   'app.movement_history_pay_evidence':{rls:true,force:true,acl:'{OWNER=arwdDxt/OWNER,ai_hr_app=ar/OWNER}'},
   'app.payroll_transaction_export_part':{rls:false,force:false,acl:'{OWNER=arwdDxt/OWNER}'},
  };
  const isSixItemRelation=(rel:string)=>Object.hasOwn(sixItemRelations,rel);
  expect(beforePerformancePrivileges.relations.filter(row=>isSixItemRelation(row.rel))).toEqual([]);
  expect(Object.fromEntries(afterPerformancePrivileges.relations.filter(row=>isSixItemRelation(row.rel))
   .map(row=>[row.rel,{rls:row.rls,force:row.force,acl:ownerAcl(row.acl)}]))).toEqual(sixItemRelations);
  expect(afterPerformancePrivileges.columns.filter(row=>isSixItemRelation(row.rel))).toEqual([]);
  const isSixItemPolicy=(row:(typeof afterPerformancePrivileges.policies)[number])=>
   row.schemaname==='app'&&isSixItemRelation('app.'+row.tablename);
  // Parse the literal access conditions separately from the installed policy catalogue.
  const payEvidenceScope=`tenant_id=app.current_tenant_id() and app.can_admin_employment(employment_id)
   and not exists(select from unnest(company_ids) as c(id) where not coalesce(app.can_admin_payroll_for(c.id),false))`;
  const payEvidenceInsert=`${payEvidenceScope}
   and exists(select from public.domain_event event where event.id=event_id
    and event.tenant_id=app.current_tenant_id() and event.subject_employment_id=employment_id
    and event.actor_id=app.current_user_id() and event.payload->>'hasPayEvidence'='true'
    and (event.event_type in ('employment.history.recorded','employment.history.edited')
     -- 10680 (board 8753bcbc): or a historical record of the Movement import, which is record-only and names its import.
     or (event.event_type='employment.movement.recorded' and event.payload->>'recordOnly'='true'
      and jsonb_typeof(event.payload->'historicalImport')='object')))`;
  const sixItemPolicies=await storage.client.begin(async tx=>{
   await tx.unsafe('create policy upgrade_expected_pay_insert on app.movement_history_pay_evidence for insert to ai_hr_app with check ('+payEvidenceInsert+')');
   await tx.unsafe('create policy upgrade_expected_pay_select on app.movement_history_pay_evidence for select to ai_hr_app using ('+payEvidenceScope+')');
   const rows=await tx`select schemaname::text,tablename::text,policyname::text,permissive::text,roles::text,cmd::text,qual,with_check
    from pg_policies where schemaname='app' and tablename='movement_history_pay_evidence'
    and policyname in ('upgrade_expected_pay_insert','upgrade_expected_pay_select') order by policyname`;
   await tx`drop policy upgrade_expected_pay_insert on app.movement_history_pay_evidence`;
   await tx`drop policy upgrade_expected_pay_select on app.movement_history_pay_evidence`;
   return rows.map(row=>({...row,policyname:row.policyname.replace('upgrade_expected_pay_','movement_history_pay_')}));
  });
  expect(sixItemPolicies).toHaveLength(2);
  expect(beforePerformancePrivileges.policies.filter(isSixItemPolicy)).toEqual([]);
  expect(afterPerformancePrivileges.policies.filter(isSixItemPolicy)).toEqual(sixItemPolicies);
  const payrollReadPolicies=await storage.client.begin(async tx=>{
   const expectedSelfRead={
    payroll_batch:`exists(select 1 from public.payslip s
     join public.employment e on e.id=s.employment_id and e.tenant_id=s.tenant_id
     where s.batch_id=payroll_batch.id and s.tenant_id=payroll_batch.tenant_id and app.is_self_person(e.person_id))`,
    payslip:`exists(select 1 from public.employment e where e.id=payslip.employment_id
     and e.tenant_id=payslip.tenant_id and app.is_self_person(e.person_id))`,
   };
   for(const [table,ownHistory] of Object.entries(expectedSelfRead)){
    await tx.unsafe(`create policy upgrade_expected_current_human_read on public.${table}
     as restrictive for select to ai_hr_app using(case
      when (select app.current_user_id() is null or app.principal_snapshot_current()) then true
      when (select app.payroll_leaver_self_history()) then ${ownHistory} else false end)`);
   }
   const rows=await tx<{
    schemaname:string;tablename:string;policyname:string;permissive:string;roles:string;cmd:string;
    qual:string|null;with_check:string|null;
   }[]>`select schemaname::text,tablename::text,policyname::text,permissive::text,roles::text,cmd::text,qual,with_check
    from pg_policies where schemaname='public' and tablename in ('payroll_batch','payslip')
    and policyname='upgrade_expected_current_human_read' order by tablename`;
   await tx`drop policy upgrade_expected_current_human_read on public.payroll_batch`;
   await tx`drop policy upgrade_expected_current_human_read on public.payslip`;
   return rows.map(row=>({...row,policyname:row.tablename+'_current_human_read'}));
  });
  expect(payrollReadPolicies).toHaveLength(2);
  const isPayrollReadPolicy=(row:(typeof afterPerformancePrivileges.policies)[number])=>
   payrollReadPolicies.some(expected=>row.schemaname===expected.schemaname&&row.tablename===expected.tablename&&row.policyname===expected.policyname);
  expect(beforePerformancePrivileges.policies.filter(isPayrollReadPolicy)).toEqual([]);
  expect(afterPerformancePrivileges.policies.filter(isPayrollReadPolicy)).toEqual(payrollReadPolicies);
  // 7210 (ADR 0181 Phase 2 pilot): four owner-only tables with their owner policies, and the Job descriptions read
  // policies restated once per statement (job_document_read, job_document_revision_read and the FOR ALL
  // job_document_revision_write). Each expected text is normalised by PostgreSQL under a temporary name.
  // 7240 adds four more owner-only tables with the same owner policy; 7330 adds queue_read_control (ADR 0181 live work
  // queues), owner only with the same owner policy shape; 7460 adds the payroll read switch's three owner-only tables;
  // 9660 adds admin_scope_serving (the admin_scope_memo step's serve decision), owner only with the same policy.
  const accessPilotTables=['access_company_closure','access_company_state','access_effective_company','access_precompute_control',
   'access_department_closure','access_employment_precompute_control','access_employment_state','access_reporting_reach','queue_read_control',
   'payroll_read_access_control','payroll_read_access_fragment','payroll_read_access_tenant','payroll_history_ineffective_state',
   'payroll_history_ineffective_payslip','payroll_history_ineffective_commit',
   'payroll_batch_summary_state','payroll_batch_summary','payroll_read_access_view','admin_scope_serving'];
  const accessPilotOwner='for all using(app.acting_as_owner()) with check(app.acting_as_owner())';
  const ownerQual="pg_catalog.pg_has_role(CURRENT_USER,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.app_user'::pg_catalog.regclass),'USAGE')";
  const accessPilotOwnerQual=`for all using(${ownerQual}) with check(${ownerQual})`;
  const accessPilotView="j.company_id=ANY((SELECT app.access_workforce_companies('workforce.view'))::uuid[])";
  const accessPilotRevision=(extra:string)=>`tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.job_document j WHERE j.tenant_id=job_document_revision.tenant_id AND j.id=job_document_revision.job_id AND ${accessPilotView}${extra})`;
  const accessPilotMaintain=" AND j.company_id=ANY((SELECT app.access_workforce_companies('workforce.maintain'))::uuid[])";
  const accessPilotOldWrite="app.job_document_scope(tenant_id,job_id) AND EXISTS(SELECT 1 FROM job_document j WHERE j.id=job_id AND j.tenant_id=job_document_revision.tenant_id AND app.access_workforce_company(j.company_id,'workforce.maintain'))";
  const accessPilotExpected=async(specs:{table:string;name:string;sql:string}[])=>storage.client.begin(async tx=>{
   for(const [i,spec] of specs.entries())await tx.unsafe(`create policy upgrade_expected_access_pilot_${i} on public.${spec.table} ${spec.sql}`);
   const rows=await tx<{schemaname:string;tablename:string;policyname:string;permissive:string;roles:string;cmd:string;qual:string|null;with_check:string|null}[]>`select schemaname::text,tablename::text,policyname::text,permissive::text,roles::text,cmd::text,qual,with_check
    from pg_policies where schemaname='public' and policyname like 'upgrade_expected_access_pilot_%'`;
   for(const [i,spec] of specs.entries())await tx.unsafe(`drop policy upgrade_expected_access_pilot_${i} on public.${spec.table}`);
   return rows.map(row=>({...row,policyname:specs[Number(row.policyname.slice('upgrade_expected_access_pilot_'.length))].name}));
  });
  const accessPilotKey=(row:Record<string,unknown>)=>String(row.tablename)+'.'+String(row.policyname);
  const accessPilotSort=<T extends Record<string,unknown>>(rows:readonly T[])=>[...rows].sort((a,b)=>accessPilotKey(a)<accessPilotKey(b)?-1:1);
  const accessPilotAfter=accessPilotSort(await accessPilotExpected([
   // 10010 states admin_scope_serving's owner policy as app.acting_as_owner()'s predicate, a plain qual.
   ...accessPilotTables.map(table=>({table,name:table+'_owner',sql:table==='admin_scope_serving'?accessPilotOwnerQual:accessPilotOwner})),
   {table:'job_document',name:'job_document_read',sql:"for select to ai_hr_app using(tenant_id=app.current_tenant_id() AND company_id=ANY((SELECT app.access_workforce_companies('workforce.view'))::uuid[]))"},
   {table:'job_document_revision',name:'job_document_revision_read',sql:`for select to ai_hr_app using(${accessPilotRevision('')})`},
   {table:'job_document_revision',name:'job_document_revision_write',sql:`for all to ai_hr_app using(${accessPilotRevision(accessPilotMaintain)}) with check(${accessPilotRevision(accessPilotMaintain)})`},
  ]));
  const accessPilotBefore=accessPilotSort(await accessPilotExpected([
   {table:'job_document',name:'job_document_read',sql:"for select to ai_hr_app using(tenant_id=app.current_tenant_id() AND app.access_workforce_company(company_id,'workforce.view'))"},
   {table:'job_document_revision',name:'job_document_revision_read',sql:'for select to ai_hr_app using(app.job_document_scope(tenant_id,job_id))'},
   {table:'job_document_revision',name:'job_document_revision_write',sql:`for all to ai_hr_app using(${accessPilotOldWrite}) with check(${accessPilotOldWrite})`},
  ]));
  expect(accessPilotAfter).toHaveLength(22);expect(accessPilotBefore).toHaveLength(3);
  const isAccessPilotPolicy=(row:(typeof afterPerformancePrivileges.policies)[number])=>row.schemaname==='public'&&accessPilotAfter.some(expected=>accessPilotKey(expected)===accessPilotKey(row));
  const isAccessPilotReplaced=(row:(typeof beforePerformancePrivileges.policies)[number])=>row.schemaname==='public'&&accessPilotBefore.some(expected=>accessPilotKey(expected)===accessPilotKey(row));
  const isAccessPilotRelation=(rel:string)=>accessPilotTables.includes(rel);
  expect(accessPilotSort(beforePerformancePrivileges.policies.filter(isAccessPilotPolicy))).toEqual(accessPilotBefore);
  expect(accessPilotSort(afterPerformancePrivileges.policies.filter(isAccessPilotPolicy))).toEqual(accessPilotAfter);
  expect(beforePerformancePrivileges.relations.filter(row=>isAccessPilotRelation(row.rel))).toEqual([]);
  const accessPilotRelations=afterPerformancePrivileges.relations.filter(row=>isAccessPilotRelation(row.rel));
  expect(accessPilotRelations.map(row=>[row.rel,row.rls,row.force])).toEqual([...accessPilotTables].sort().map(rel=>[rel,true,true]));
  for(const row of accessPilotRelations)expect(String(row.acl??''),row.rel+' grants nothing to the application role').not.toContain('ai_hr_app');
  // 7220: the nightly movement sweep's system path reads and writes information_payslip_snapshot as the storage owner.
  // Rendered by PostgreSQL from the reviewed text, under temporary names, exactly as the other lanes above.
  const systemPreservePolicies=await storage.client.begin(async tx=>{
   await tx.unsafe(`create policy upgrade_expected_system_preserve_read on public.information_payslip_snapshot for select to ai_hr_owner
    using(tenant_id=app.current_tenant_id() and app.current_user_id() is null
     and app.access_workforce_storage_owner()
     and app.access_workforce_employment(employment_id,'workforce.maintain'))`);
   await tx.unsafe(`create policy upgrade_expected_system_preserve_insert on public.information_payslip_snapshot for insert to ai_hr_owner
    with check(tenant_id=app.current_tenant_id()
     and recorded_by is null and app.current_user_id() is null
     and document_metadata->>'preservationActor'='system'
     and app.access_workforce_storage_owner()
     and app.access_workforce_employment(employment_id,'workforce.maintain')
     and app.is_admin_for(company_id)
     and exists(select 1 from public.payslip p join public.payroll_batch b on b.id=p.batch_id
      where p.id=information_payslip_snapshot.payslip_id and p.employment_id=information_payslip_snapshot.employment_id
       and p.tenant_id=information_payslip_snapshot.tenant_id and b.tenant_id=information_payslip_snapshot.tenant_id
       and b.company_id=information_payslip_snapshot.company_id and b.status='closed'))`);
   const rows=await tx<{
    schemaname:string;tablename:string;policyname:string;permissive:string;roles:string;cmd:string;
    qual:string|null;with_check:string|null;
   }[]>`select schemaname::text,tablename::text,policyname::text,permissive::text,roles::text,cmd::text,qual,with_check
    from pg_policies where schemaname='public' and tablename='information_payslip_snapshot'
    and policyname like 'upgrade_expected_system_preserve_%' order by policyname`;
   await tx`drop policy upgrade_expected_system_preserve_read on public.information_payslip_snapshot`;
   await tx`drop policy upgrade_expected_system_preserve_insert on public.information_payslip_snapshot`;
   return rows.map(row=>({...row,policyname:row.policyname.replace('upgrade_expected_system_preserve_','information_snapshot_system_preserve_')}));
  });
  expect(systemPreservePolicies).toHaveLength(2);
  const isSystemPreservePolicy=(row:(typeof afterPerformancePrivileges.policies)[number])=>
   systemPreservePolicies.some(expected=>row.schemaname===expected.schemaname&&row.tablename===expected.tablename&&row.policyname===expected.policyname);
  expect(beforePerformancePrivileges.policies.filter(isSystemPreservePolicy)).toEqual([]);
  expect(afterPerformancePrivileges.policies.filter(isSystemPreservePolicy)).toEqual(systemPreservePolicies);
  // 7390 (ADR 0183): the application may update the two custom PCB numbers with their tax selection, nothing more.
  const isCustomPcbGrant=(row:Record<string,unknown>)=>row.rel==='employment_tax_selection_my'&&(row.col==='custom_pcb_amount'||row.col==='custom_pcb_rate');
  expect(beforePerformancePrivileges.columns.filter(isCustomPcbGrant)).toEqual([]);
  expect(afterPerformancePrivileges.columns.filter(isCustomPcbGrant).map(row=>[row.col,row.acl])).toEqual([['custom_pcb_amount','{ai_hr_app=w/postgres}'],['custom_pcb_rate','{ai_hr_app=w/postgres}']]);
  // 8080 (44c00a5d) restates 3701's withholding read policy (the full set-up delegate's own review passes); 8120
  // (df0567ea) takes INSERT and UPDATE on reward_setup_grant from the application (SELECT kept). Both are checked here
  // exactly and then compared as they were before.
  const isWithholding=(row:(typeof afterPerformancePrivileges.policies)[number])=>row.schemaname==='public'&&row.tablename==='reward_unit'&&row.policyname==='reward_preparation_unit_withholding';
  const renderedWithholding=await storage.client.begin(async tx=>{
   await tx.unsafe("create policy approved_forward_reference on public.reward_unit as restrictive for select to ai_hr_app using (kind<>'annual' OR NOT preparation_required OR id=(SELECT app.reward_full_config_delegate_unit()) OR EXISTS(SELECT 1 FROM app.reward_roles(id)))");
   const [row]=await tx<{qual:string}[]>`select qual from pg_policies where schemaname='public' and tablename='reward_unit' and policyname='approved_forward_reference'`;
   await tx.unsafe('drop policy approved_forward_reference on public.reward_unit');return row.qual;
  });
  const beforeWithholding=beforePerformancePrivileges.policies.find(isWithholding),afterWithholding=afterPerformancePrivileges.policies.find(isWithholding);
  expect(beforeWithholding).toBeTruthy();expect(afterWithholding?.qual).toBe(renderedWithholding);
  expect({...afterWithholding,qual:beforeWithholding?.qual}).toEqual(beforeWithholding);
  // 8470 (3a58ec92): payroll_cycle_rls reads only the companies the session administers payroll for and the cycles of its
  // own payslips (was tenant-wide); the write rule, role, command and every other policy are unchanged.
  const isPayrollCycleRead=(row:(typeof afterPerformancePrivileges.policies)[number])=>row.schemaname==='public'&&row.tablename==='payroll_cycle'&&row.policyname==='payroll_cycle_rls';
  const renderedPayrollCycleRead=await storage.client.begin(async tx=>{
   await tx.unsafe('create policy approved_forward_reference on public.payroll_cycle for all using ((tenant_id = app.current_tenant_id()) AND ((company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])) OR (id = ANY ((SELECT app.payroll_own_payslip_cycle_ids())::uuid[]))))');
   const [row]=await tx<{qual:string}[]>`select qual from pg_policies where schemaname='public' and tablename='payroll_cycle' and policyname='approved_forward_reference'`;
   await tx.unsafe('drop policy approved_forward_reference on public.payroll_cycle');return row.qual;
  });
  const beforePayrollCycleRead=beforePerformancePrivileges.policies.find(isPayrollCycleRead),afterPayrollCycleRead=afterPerformancePrivileges.policies.find(isPayrollCycleRead);
  expect(beforePayrollCycleRead?.qual).toBe('(tenant_id = app.current_tenant_id())');expect(afterPayrollCycleRead?.qual).toBe(renderedPayrollCycleRead);
  expect({...afterPayrollCycleRead,qual:beforePayrollCycleRead?.qual}).toEqual(beforePayrollCycleRead);
  // 8490 and 8510 add voided_at IS NULL to two existing reader-role employment policies (ALTER POLICY, same name, role
  // and command). Each is checked exactly against an independently parsed predicate and then compared as it was before.
  const voidedAmended=[
   {name:'reward_setup_employment_source',role:'ai_hr_reward_setup_reader',using:'tenant_id=app.current_tenant_id() AND voided_at IS NULL AND app.reward_source_employment_scope(id,company_id)'},
   {name:'reward_upload_notice_employment',role:'ai_hr_reward_upload_reader',using:'tenant_id=app.current_tenant_id() AND voided_at IS NULL'},
  ];
  const isVoidedAmended=(row:(typeof afterPerformancePrivileges.policies)[number])=>row.schemaname==='public'&&row.tablename==='employment'&&voidedAmended.some(policy=>policy.name===row.policyname);
  const renderedVoided=await storage.client.begin(async tx=>{
   const quals=new Map<string,string>();
   for(const policy of voidedAmended){
    await tx.unsafe(`create policy approved_forward_reference on public.employment for select to ${policy.role} using (${policy.using})`);
    const [row]=await tx<{qual:string}[]>`select qual from pg_policies where schemaname='public' and tablename='employment' and policyname='approved_forward_reference'`;
    await tx.unsafe('drop policy approved_forward_reference on public.employment');quals.set(policy.name,row.qual);
   }
   return quals;
  });
  const beforeVoided=new Map(beforePerformancePrivileges.policies.filter(isVoidedAmended).map(row=>[String(row.policyname),row]));
  const afterVoided=afterPerformancePrivileges.policies.filter(isVoidedAmended);
  expect(beforeVoided.size).toBe(voidedAmended.length);expect(afterVoided).toHaveLength(voidedAmended.length);
  for(const row of afterVoided){
   const before=beforeVoided.get(String(row.policyname))!;
   expect(before.qual,String(row.policyname)).not.toContain('voided_at');
   expect(row.qual,String(row.policyname)).toBe(renderedVoided.get(String(row.policyname)));
   expect({...row,qual:before.qual}).toEqual(before);
  }
  const beforeSetupGrant=beforePerformancePrivileges.relations.find(row=>row.rel==='reward_setup_grant');
  expect(beforeSetupGrant).toBeTruthy();
  expect(await storage.client`select has_table_privilege('ai_hr_app','public.reward_setup_grant','INSERT') as ins,has_table_privilege('ai_hr_app','public.reward_setup_grant','UPDATE') as upd,
   has_table_privilege('ai_hr_app','public.reward_setup_grant','SELECT') as sel`).toEqual([{ins:false,upd:false,sel:true}]);
  // 8230 (bdaae643) removed the old Group structure run workflow from application execution; 8450 (bdaae643 revision
  // 2, the owner's reversal) gives each function back exactly the grant 2126 gave it, so after the whole tail its ACL is
  // the one before the tail and the application executes it again. Everything else about it is unchanged.
  const revokedBy8230=['app.prepare_company_organisation_run(jsonb)','app.decide_company_organisation_run(uuid,text,boolean,text)','app.process_company_organisation_run(uuid,integer)',
   'app.begin_company_organisation_publication(uuid)','app.company_organisation_projection_rows(uuid)','app.finish_company_organisation_publication(uuid)','app.company_organisation_options()',
   'app.company_organisation_run_view(uuid)','app.company_organisation_run_report(uuid,integer,integer)'];
  const beforeAclOf=(fn:string)=>beforePerformancePrivileges.functions.find(row=>row.fn===fn)?.acl;
  for(const fn of revokedBy8230){
   expect(beforeAclOf(fn),fn).toBeTruthy();
   const [restored]=await storage.client`select has_function_privilege('ai_hr_app',to_regprocedure(${fn}),'EXECUTE') as app_execute`;
   expect(restored,fn).toEqual({app_execute:true});
   expect(afterPerformancePrivileges.functions.find(row=>row.fn===fn)?.acl,fn).toBe(beforeAclOf(fn));
  }
  // 9010 (6b85f06a): the two 2250 stage rules are re-created so that HR Admin (Rewards) alone does not confine its holder
  // to a review stage; GR, CTRO and EC stay confined. Same names, commands, roles and restrictive form.
  const isStage8610=(row:Record<string,unknown>)=>row.schemaname==='public'&&(row.tablename==='reward_entry'&&row.policyname==='reward_entry_group_stage_update'||row.tablename==='reward_decision'&&row.policyname==='reward_decision_group_stage_insert');
  expect(beforePerformancePrivileges.policies.filter(isStage8610)).toHaveLength(2);
  const stageAfter9010=afterPerformancePrivileges.policies.filter(isStage8610);
  expect(stageAfter9010.map(row=>[row.tablename,row.permissive,row.roles])).toEqual(beforePerformancePrivileges.policies.filter(isStage8610).map(row=>[row.tablename,row.permissive,row.roles]));
  for(const row of stageAfter9010)expect(String(row.with_check),row.policyname).toContain("g.role <> 'hr_admin'::text");
  // 10010 restates the organisation source epoch's owner policy (2126) as app.acting_as_owner()'s predicate, a plain
  // qual: checked here, then compared as it was.
  const epochOwnerQual="pg_has_role(CURRENT_USER, ( SELECT c.relowner\n   FROM pg_class c\n  WHERE (c.oid = ('app_user'::regclass)::oid)), 'USAGE'::text)";
  type PolicyRow=(typeof afterPerformancePrivileges.policies)[number];
  const isEpochOwner=(row:PolicyRow)=>row.schemaname==='public'&&row.tablename==='company_organisation_source_epoch'&&row.policyname==='company_org_epoch_owner';
  expect(afterPerformancePrivileges.policies.filter(isEpochOwner).map(row=>({qual:row.qual,with_check:row.with_check}))).toEqual([{qual:epochOwnerQual,with_check:epochOwnerQual}]);
  expect(beforePerformancePrivileges.policies.filter(isEpochOwner).map(row=>({qual:row.qual,with_check:row.with_check}))).toEqual([{qual:'app.acting_as_owner()',with_check:'app.acting_as_owner()'}]);
  const restoreEpochOwner=(row:PolicyRow):PolicyRow=>isEpochOwner(row)?{...row,qual:'app.acting_as_owner()',with_check:'app.acting_as_owner()'}:row;
  // 10360 (board 0bf0b3f9 D3) scoped employee_statutory_my_rls USING's administrator arm to the administrator's companies
  // (and employment-less persons); WITH CHECK and every other column are unchanged. Checked here, then compared as it was.
  const isStatutoryMy=(row:PolicyRow)=>row.schemaname==='public'&&row.tablename==='employee_statutory_my'&&row.policyname==='employee_statutory_my_rls';
  const beforeStatutoryMy=beforePerformancePrivileges.policies.find(isStatutoryMy)!,afterStatutoryMy=afterPerformancePrivileges.policies.find(isStatutoryMy)!;
  expect(beforeStatutoryMy.qual).toContain('(app.is_admin() OR app.is_self_person(person_id)');
  for(const part of ['( SELECT app.is_group_admin() AS is_group_admin)','( SELECT app.admin_company_ids() AS admin_company_ids)','( SELECT app.employed_person_ids() AS employed_person_ids)','app.is_self_person(person_id)','app.can_admin_payroll_for(e.company_id)'])
   expect(afterStatutoryMy.qual).toContain(part);
  expect(afterStatutoryMy.qual).not.toContain('(app.is_admin() OR');
  // 10380 then scoped its WITH CHECK (asserted with the other 10380 rules below).
  expect({...afterStatutoryMy,qual:beforeStatutoryMy.qual,with_check:beforeStatutoryMy.with_check}).toEqual(beforeStatutoryMy);
  const restoreStatutoryMy=(row:PolicyRow):PolicyRow=>isStatutoryMy(row)?{...row,qual:beforeStatutoryMy.qual}:row;
  // 10380 (board 0bf0b3f9 follow-up) scoped the administrator arm of eight rules (USING and, where they have one, WITH
  // CHECK) and the WITH CHECK of person_rls and employee_statutory_my_rls: each now names the group administrator and no
  // bare app.is_admin() arm. Names, roles, commands and every other column are unchanged. Checked here, then compared as
  // they were (the exact texts are pinned by test/admin-scope-followup-10380.test.ts).
  const scoped10380:Record<string,{policy:string;using:boolean;check:boolean}>={
   employee_tp3:{policy:'employee_tp3_rls',using:true,check:true},tp1_relief:{policy:'tp1_relief_rls',using:true,check:true},
   employee_dependent:{policy:'employee_dependent_rls',using:true,check:true},person_emergency_contact:{policy:'person_emergency_contact_rls',using:true,check:true},
   person_photo:{policy:'person_photo_rls',using:true,check:true},overtime_pattern_assignment_employment:{policy:'overtime_assignment_employment_read',using:true,check:false},
   payroll_employee_result_history:{policy:'payroll_employee_result_history_rls',using:true,check:true},pii_key:{policy:'pii_key_rls',using:true,check:true},
   person:{policy:'person_rls',using:false,check:true},employee_statutory_my:{policy:'employee_statutory_my_rls',using:false,check:true},
  };
  const isScoped10380=(row:PolicyRow)=>row.schemaname==='public'&&Object.hasOwn(scoped10380,String(row.tablename))&&scoped10380[String(row.tablename)].policy===row.policyname;
  const before10380=new Map(beforePerformancePrivileges.policies.filter(isScoped10380).map(row=>[String(row.tablename),row]));
  expect([...before10380.keys()].sort()).toEqual(Object.keys(scoped10380).sort());
  for(const row of afterPerformancePrivileges.policies.filter(isScoped10380)){
   const spec=scoped10380[String(row.tablename)],before=before10380.get(String(row.tablename))!;
   for(const [changed,text] of [[spec.using,row.qual],[spec.check,row.with_check]] as const){
    if(!changed)continue;
    expect(String(text),String(row.policyname)).toContain('app.is_group_admin()');
    expect(String(text).replace(/\s+/g,' '),String(row.policyname)).not.toMatch(/(?:\(|OR )\s*(?:\( SELECT )?app\.is_admin\(\)(?: AS is_admin\))?\s*(?:OR|\))/);
   }
   expect({...row,qual:before.qual,with_check:before.with_check},String(row.policyname)).toEqual(before);
  }
  const restore10380=(row:PolicyRow):PolicyRow=>{if(!isScoped10380(row))return row;const before=before10380.get(String(row.tablename))!;return {...row,qual:before.qual,with_check:before.with_check};};
  // 10390 (board 0bf0b3f9, "Narrow them (b)") replaced domain_event_read's bare administrator arm with the group
  // administrator, or any HR administrator for an event with no subject employment; the rest is unchanged (the exact text
  // is pinned by test/domain-event-admin-scope-10390.test.ts).
  const isDomainEventRead=(row:PolicyRow)=>row.schemaname==='public'&&row.tablename==='domain_event'&&row.policyname==='domain_event_read';
  const beforeDomainEventRead=beforePerformancePrivileges.policies.find(isDomainEventRead)!,afterDomainEventRead=afterPerformancePrivileges.policies.find(isDomainEventRead)!;
  expect(String(beforeDomainEventRead.qual)).toContain('(app.is_admin() OR');
  expect(String(afterDomainEventRead.qual)).toContain('( SELECT app.is_group_admin() AS is_group_admin)');
  expect(String(afterDomainEventRead.qual)).toContain('(subject_employment_id IS NULL)');
  expect(String(afterDomainEventRead.qual)).not.toContain('(app.is_admin() OR');
  expect({...afterDomainEventRead,qual:beforeDomainEventRead.qual}).toEqual(beforeDomainEventRead);
  const restore10390=(row:PolicyRow):PolicyRow=>isDomainEventRead(row)?{...row,qual:beforeDomainEventRead.qual}:row;
  // 10520 (joiner cases follow each person's companies): ten rules ask app.onboarding_company_ids() once per statement, and
  // the two case rules whose arms they took over are gone. Names, roles, commands and every other column are unchanged
  // (behaviour is pinned by test/joiner-case-company-scope-db.test.ts).
  const scoped10520:Record<string,{using:boolean;check:boolean}>={
   onb_case_read:{using:true,check:false},onb_case_update:{using:true,check:false},onb_revision_read:{using:true,check:false},
   onb_v9_revision_append:{using:false,check:true},onb_v9_note_read:{using:true,check:false},onb_v9_note_append:{using:false,check:true},
   onb_v9_note_edit:{using:true,check:true},onb_v9_seen:{using:false,check:true},onb_v9_seen_update:{using:true,check:true},onb_notice_read:{using:true,check:false},
  };
  const isScoped10520=(row:PolicyRow)=>row.schemaname==='public'&&String(row.tablename).startsWith('lc_onboarding_')&&Object.hasOwn(scoped10520,String(row.policyname));
  const before10520=new Map(beforePerformancePrivileges.policies.filter(isScoped10520).map(row=>[String(row.policyname),row]));
  expect([...before10520.keys()].sort()).toEqual(Object.keys(scoped10520).sort());
  expect(afterPerformancePrivileges.policies.filter(isScoped10520)).toHaveLength(10);
  for(const row of afterPerformancePrivileges.policies.filter(isScoped10520)){
   const spec=scoped10520[String(row.policyname)],before=before10520.get(String(row.policyname))!;
   if(spec.using)expect(String(row.qual),String(row.policyname)).toContain('( SELECT app.onboarding_company_ids() AS onboarding_company_ids)');
   if(spec.check)expect(String(row.with_check),String(row.policyname)).toContain('( SELECT app.onboarding_company_ids() AS onboarding_company_ids)');
   expect({...row,...(spec.using?{qual:before.qual}:{}),...(spec.check?{with_check:before.with_check}:{})},String(row.policyname)).toEqual(before);
  }
  const restore10520=(row:PolicyRow):PolicyRow=>{if(!isScoped10520(row))return row;const before=before10520.get(String(row.policyname))!;return {...row,qual:before.qual,with_check:before.with_check};};
  const isDropped10520=(row:PolicyRow)=>row.schemaname==='public'&&row.tablename==='lc_onboarding_case'&&['onb_v9_group_read','onb_v9_case_actions'].includes(String(row.policyname));
  expect(beforePerformancePrivileges.policies.filter(isDropped10520)).toHaveLength(2);
  expect(afterPerformancePrivileges.policies.filter(isDropped10520)).toEqual([]);
  // 12110 and 12120 (a 360 rater's name beside an answer is the super administrator's alone; a draft is its rater's): the
  // three panel rules, each pinned whole. Names, roles, commands and every other column are unchanged (behaviour is pinned
  // by test/onehr-panel-manager-anonymity.test.ts).
  const oneLine=(text:string|null)=>text===null?null:text.replace(/\s+/g,' ');
  const panel12120:Record<string,{qual:string|null;with_check:string|null}>={
   onehr_panel_insert:{qual:null,with_check:`((tenant_id = app.current_tenant_id()) AND (answers IS NULL) AND (remark = ''::text) AND (principle_comments = '{}'::jsonb) AND (submitted_at IS NULL) AND (archived_at IS NULL) AND (reset_at IS NULL) AND (archive_reason IS NULL) AND (app.onehr_manager(review_id) OR app.onehr_cycle_admin(( SELECT performance_review.cycle_id FROM performance_review WHERE (performance_review.id = performance_onehr_panel.review_id)))))`},
   onehr_panel_read:{qual:`((tenant_id = app.current_tenant_id()) AND (NOT (subject_employment_id = ANY (( SELECT app.onehr_own_employment_ids() AS onehr_own_employment_ids)::uuid[]))) AND (((submitted_at IS NOT NULL) AND (( SELECT app.onehr_super_panel_all() AS onehr_super_panel_all) OR (review_id IN ( SELECT s.review_id FROM app.onehr_super_panel_reviews() s(review_id))))) OR ((peer_employment_id = ANY (( SELECT app.onehr_own_employment_ids() AS onehr_own_employment_ids)::uuid[])) AND (app.onehr_feedback_card(request_id) IS NOT NULL))))`,with_check:null},
   onehr_panel_update:{qual:`((tenant_id = app.current_tenant_id()) AND (NOT (subject_employment_id = ANY (( SELECT app.onehr_own_employment_ids() AS onehr_own_employment_ids)::uuid[]))) AND (peer_employment_id = ANY (( SELECT app.onehr_own_employment_ids() AS onehr_own_employment_ids)::uuid[])) AND (app.onehr_feedback_card(request_id) IS NOT NULL))`,with_check:`((tenant_id = app.current_tenant_id()) AND (EXISTS ( SELECT 1 FROM (employment e JOIN app_user u ON (((u.person_id = e.person_id) AND (u.tenant_id = e.tenant_id)))) WHERE ((e.id = performance_onehr_panel.peer_employment_id) AND (u.id = app.current_user_id()) AND (u.archived_at IS NULL) AND (NOT app.login_blocked(u.id))))))`},
  };
  const isPanel12120=(row:PolicyRow)=>row.schemaname==='public'&&row.tablename==='performance_onehr_panel';
  const before11160=new Map(beforePerformancePrivileges.policies.filter(isPanel12120).map(row=>[String(row.policyname),row]));
  expect([...before11160.keys()].sort()).toEqual(Object.keys(panel12120).sort());
  expect(afterPerformancePrivileges.policies.filter(isPanel12120)).toHaveLength(3);
  for(const row of afterPerformancePrivileges.policies.filter(isPanel12120)){
   const before=before11160.get(String(row.policyname))!;
   expect({qual:oneLine(row.qual),with_check:oneLine(row.with_check)},String(row.policyname)).toEqual(panel12120[String(row.policyname)]);
   expect({...row,qual:before.qual,with_check:before.with_check},String(row.policyname)).toEqual(before);
  }
  const restore11160=(row:PolicyRow):PolicyRow=>{if(!isPanel12120(row))return row;const before=before11160.get(String(row.policyname))!;return {...row,qual:before.qual,with_check:before.with_check};};
  // 12130 and 12360 (who submitted or declined a 360 card, in the event log): one added restrictive rule, pinned whole (behaviour is
  // pinned by test/onehr-panel-manager-anonymity.test.ts).
  const isFeedbackEvent12130=(row:PolicyRow)=>row.schemaname==='public'&&row.tablename==='domain_event'&&row.policyname==='onehr_feedback_event_read';
  expect(beforePerformancePrivileges.policies.filter(isFeedbackEvent12130)).toEqual([]);
  expect(afterPerformancePrivileges.policies.filter(isFeedbackEvent12130).map(row=>({...row,qual:oneLine(row.qual)}))).toEqual([{schemaname:'public',tablename:'domain_event',policyname:'onehr_feedback_event_read',permissive:'RESTRICTIVE',roles:'{ai_hr_app}',cmd:'SELECT',with_check:null,
   qual:`((event_type <> ALL (ARRAY['onehr.feedback-submitted'::text, 'onehr.feedback-declined'::text])) OR ( SELECT (EXISTS ( SELECT 1 FROM app.current_grants() g(role, company_id) WHERE ((g.role = 'super_admin'::text) AND (g.company_id IS NULL)))) AS "exists"))`}]);
  // 12140 (the rating record has one reader; a result is read after the transaction that wrote it): the record's table loses
  // only its SELECT, and the result's read rule gains one condition (behaviour is pinned by test/onehr-panel-review-fixes.test.ts).
  const ratingRecord='performance_assessment_rating_record';
  const beforeRatingRecord=beforePerformancePrivileges.relations.find(row=>row.rel===ratingRecord),afterRatingRecord=afterPerformancePrivileges.relations.find(row=>row.rel===ratingRecord);
  expect(String(beforeRatingRecord?.acl)).toMatch(/ai_hr_app=r\//);expect(String(afterRatingRecord?.acl)).not.toContain('ai_hr_app');
  expect({...afterRatingRecord,acl:null}).toEqual({...beforeRatingRecord,acl:null});
  const isResultRead11180=(row:PolicyRow)=>row.schemaname==='public'&&row.tablename==='performance_onehr_result'&&row.policyname==='onehr_result_read';
  const [beforeResultRead]=beforePerformancePrivileges.policies.filter(isResultRead11180),[afterResultRead]=afterPerformancePrivileges.policies.filter(isResultRead11180);
  expect(oneLine(afterResultRead.qual)).toBe(oneLine(beforeResultRead.qual)!.replace('(tenant_id = app.current_tenant_id()) AND ','(tenant_id = app.current_tenant_id()) AND (frozen_at IS DISTINCT FROM now()) AND '));
  expect(afterResultRead.qual).not.toBe(beforeResultRead.qual);
  expect({...afterResultRead,qual:beforeResultRead.qual}).toEqual(beforeResultRead);
  // 12160 (a closed result has one writer): its two write rules go, and the application role keeps only SELECT (behaviour is
  // pinned by test/onehr-result-card-reader.test.ts).
  const resultTable='performance_onehr_result',isResultWrite11191=(row:PolicyRow)=>row.schemaname==='public'&&row.tablename===resultTable&&(row.policyname==='onehr_result_insert'||row.policyname==='onehr_result_update');
  const resultWrites12160=beforePerformancePrivileges.policies.filter(isResultWrite11191);
  expect(resultWrites12160).toHaveLength(2);expect(afterPerformancePrivileges.policies.filter(isResultWrite11191)).toEqual([]);
  // 12230: the reminder job's read of results goes (the job does not use it).
  const isResultDispatchRead11198=(row:PolicyRow)=>row.schemaname==='public'&&row.tablename===resultTable&&row.policyname==='assessment_result_dispatch_read';
  expect(beforePerformancePrivileges.policies.filter(isResultDispatchRead11198)).toHaveLength(1);expect(afterPerformancePrivileges.policies.filter(isResultDispatchRead11198)).toEqual([]);
  const beforeResultTable=beforePerformancePrivileges.relations.find(row=>row.rel===resultTable),afterResultTable=afterPerformancePrivileges.relations.find(row=>row.rel===resultTable);
  expect(String(beforeResultTable?.acl)).toMatch(/ai_hr_app=[a-z]*w/);expect(String(afterResultTable?.acl)).not.toMatch(/ai_hr_app/);
  // 12180: the table's read is by column, every one but the result itself.
  const resultColumns=await storage.client<{column:string;reads:boolean}[]>`select a.attname as "column",has_column_privilege('ai_hr_app',a.attrelid,a.attnum,'SELECT') as reads from pg_attribute a where a.attrelid='public.performance_onehr_result'::regclass and a.attnum>0 and not a.attisdropped`;
  expect(resultColumns.filter(row=>!row.reads).map(row=>row.column)).toEqual(['result']);
  expect({...afterResultTable,acl:null}).toEqual({...beforeResultTable,acl:null});
  // 12190: a rater's own card is updated by column.
  const panelTable='performance_onehr_panel',beforePanelTable=beforePerformancePrivileges.relations.find(row=>row.rel===panelTable),afterPanelTable=afterPerformancePrivileges.relations.find(row=>row.rel===panelTable);
  expect(String(beforePanelTable?.acl)).toMatch(/ai_hr_app=[a-z]*w/);expect(String(afterPanelTable?.acl)).toMatch(/ai_hr_app=[a-vx-z]*\//);
  expect({...afterPanelTable,acl:null}).toEqual({...beforePanelTable,acl:null});
  const panelColumns=await storage.client<{column:string}[]>`select a.attname as "column" from pg_attribute a where a.attrelid='public.performance_onehr_panel'::regclass and a.attnum>0 and not a.attisdropped and has_column_privilege('ai_hr_app',a.attrelid,a.attnum,'UPDATE') order by 1`;
  expect(panelColumns.map(row=>row.column)).toEqual(['answers','archived_at','principle_comments','remark','submitted_at']);
  const restore11180=(row:PolicyRow):PolicyRow=>isResultRead11180(row)?beforeResultRead:row;
  const restore11191=(row:PolicyRow):PolicyRow[]=>isResultRead11180(row)?[resultWrites12160[0],row,resultWrites12160[1]]:[row];
  // 12280 to 12370 (plan privacy): six policies added, two retired, two narrowed. Every one is compared in full.
  const planOwnerRead=(table:string)=>`((CURRENT_USER <> 'ai_hr_app'::name) AND (CURRENT_USER = pg_get_userbyid(( SELECT c.relowner
   FROM pg_class c
  WHERE (c.oid = ('${table}'::regclass)::oid)))) AND (tenant_id = app.current_tenant_id())`;
  const planPolicy=(tablename:string,policyname:string,cmd:string,qual:string|null,with_check:string|null,permissive='PERMISSIVE',roles='{public}')=>({schemaname:'public',tablename,policyname,permissive,roles,cmd,qual,with_check});
  const planAdminRead=(table:string,cycle:string)=>`((tenant_id = app.current_tenant_id()) AND (EXISTS ( SELECT 1
   FROM app.onehr_employment e
  WHERE ((e.id = ${table}.employment_id) AND (e.tenant_id = ${table}.tenant_id) AND app.onehr_admin(e.company_id)${cycle}))))`;
  const addedPlanPolicies=[
   planPolicy('performance_onehr_plan','onehr_plan_admin_read','SELECT',planAdminRead('performance_onehr_plan',` AND (EXISTS ( SELECT 1
           FROM performance_onehr_review r
          WHERE ((r.review_id = performance_onehr_plan.review_id) AND (r.tenant_id = e.tenant_id) AND app.onehr_cycle_admin(r.cycle_id))))`),null,'PERMISSIVE','{ai_hr_app}'),
   planPolicy('performance_assessment_career_profile','onehr_career_profile_admin_read','SELECT',planAdminRead('performance_assessment_career_profile',` AND (EXISTS ( SELECT 1
           FROM performance_onehr_review r
          WHERE ((r.review_id = performance_assessment_career_profile.review_id) AND (r.tenant_id = e.tenant_id) AND app.onehr_cycle_admin(r.cycle_id))))`),null,'PERMISSIVE','{ai_hr_app}'),
   planPolicy('domain_event','onehr_plan_event_read','SELECT',`((event_type <> ALL (ARRAY['onehr.career-profile-saved'::text, 'onehr.company-kpi-filled'::text, 'onehr.kpis-imported'::text, 'onehr.evidence-draft-edited'::text, 'onehr.reviewer-remark-saved'::text, 'onehr.kpi-checkin-saved'::text, 'onehr.talent-overall-remark-saved'::text, 'onehr.goal-progress-updated'::text, 'onehr.evidence-cited'::text, 'onehr.evidence-response-recorded'::text, 'onehr.development-goal-reviewed'::text])) OR (NOT (payload ?| ARRAY['previous'::text, 'next'::text, 'title'::text, 'actual'::text, 'note'::text])) OR ( SELECT (EXISTS ( SELECT 1
           FROM app.current_grants() g(role, company_id)
          WHERE ((g.role = 'super_admin'::text) AND (g.company_id IS NULL)))) AS "exists"))`,null,'RESTRICTIVE','{ai_hr_app}'),
   planPolicy('performance_assessment_career_profile','assessment_career_profile_owner_read','SELECT',`${planOwnerRead('performance_assessment_career_profile')})`,null),
   planPolicy('performance_assessment_draft','assessment_draft_reopen_seed','INSERT',null,`${planOwnerRead('performance_assessment_draft')} AND (kind = ANY (ARRAY['results'::text, 'moderation'::text])) AND (context_id = review_id))`),
   planPolicy('performance_onehr_plan','onehr_plan_owner_read','SELECT',`${planOwnerRead('performance_onehr_plan')})`,null),
  ];
  const planPolicyKey=(row:{tablename?:unknown;policyname?:unknown})=>`${String(row.tablename)}.${String(row.policyname)}`;
  const isAddedPlanPolicy=(row:PolicyRow)=>row.schemaname==='public'&&addedPlanPolicies.some(item=>planPolicyKey(item)===planPolicyKey(row));
  const isRetiredPlanPolicy=(row:PolicyRow)=>row.schemaname==='public'&&['performance_onehr_plan.assessment_plan_dispatch_read','performance_onehr_review.assessment_review_dispatch_read'].includes(planPolicyKey(row));
  expect(beforePerformancePrivileges.policies.filter(isAddedPlanPolicy)).toEqual([]);
  expect(afterPerformancePrivileges.policies.filter(isAddedPlanPolicy)).toHaveLength(addedPlanPolicies.length);
  for(const item of addedPlanPolicies)expect(afterPerformancePrivileges.policies.find(row=>row.schemaname==='public'&&planPolicyKey(row)===planPolicyKey(item)),planPolicyKey(item)).toEqual(item);
  expect(beforePerformancePrivileges.policies.filter(isRetiredPlanPolicy)).toHaveLength(2);
  expect(afterPerformancePrivileges.policies.filter(isRetiredPlanPolicy)).toEqual([]);
  // The two narrowed policies: the earlier text with only these words changed.
  const careerWords=(text:unknown)=>String(text).replace('app.assessment_career_access(employment_id)','app.assessment_career_access(employment_id, review_id)');
  const planAdminWords=(text:unknown)=>String(text).replace('OR (app.onehr_admin(e.company_id) AND',"OR ((performance_onehr_plan.status <> 'draft'::text) AND app.onehr_admin(e.company_id) AND");
  const narrowedPlanPolicies:Record<string,(row:PolicyRow)=>PolicyRow>={
   'performance_assessment_career_profile.assessment_career_profile_access':row=>({...row,qual:careerWords(row.qual),with_check:careerWords(row.with_check)}),
   'performance_onehr_plan.onehr_plan_access':row=>({...row,qual:planAdminWords(row.qual),with_check:planAdminWords(row.with_check).replace('OR app.assessment_plan_reviewer(id)',"OR ((status <> 'draft'::text) AND app.assessment_plan_reviewer(id))")}),
  };
  const beforeNarrowedPlan=new Map(beforePerformancePrivileges.policies.filter(row=>row.schemaname==='public'&&Object.hasOwn(narrowedPlanPolicies,planPolicyKey(row))).map(row=>[planPolicyKey(row),row]));
  expect([...beforeNarrowedPlan.keys()].sort()).toEqual(Object.keys(narrowedPlanPolicies).sort());
  for(const [key,before] of beforeNarrowedPlan){
   const expected=narrowedPlanPolicies[key](before);
   expect(expected.qual,key).not.toBe(before.qual);expect(expected.with_check,key).not.toBe(before.with_check);
   expect(afterPerformancePrivileges.policies.find(row=>row.schemaname==='public'&&planPolicyKey(row)===key),key).toEqual(expected);
  }
  const restorePlanPrivacy=(row:PolicyRow):PolicyRow=>row.schemaname==='public'?beforeNarrowedPlan.get(planPolicyKey(row))??row:row;
  const terminalComparable={
   relations:afterPerformancePrivileges.relations.filter(row=>row.rel!==receiptTable&&!sealTables.includes(row.rel)&&!isCombinedRelation(row.rel)&&!Object.hasOwn(boardRelations,row.rel)&&!isRecruitmentRelation(row.rel)&&!isApprovedRelation(row.rel)&&!isSixItemRelation(row.rel)&&!isAccessPilotRelation(row.rel)).map(row=>
    row.rel===clockTable?{...row,acl:beforeClockTable?.acl}:row.rel===ratingRecord?{...row,acl:beforeRatingRecord?.acl}:row.rel===resultTable?{...row,acl:beforeResultTable?.acl}:row.rel===panelTable?{...row,acl:beforePanelTable?.acl}:row.rel==='reward_setup_grant'?{...row,acl:beforeSetupGrant?.acl}:row),
   columns:afterPerformancePrivileges.columns.filter(row=>!isCustomPcbGrant(row)&&row.rel!==receiptTable&&row.rel!==clockTable&&row.rel!==resultTable&&row.rel!==panelTable&&!isCombinedRelation(row.rel)&&!isRecruitmentRelation(row.rel)&&!isApprovedRelation(row.rel)&&!isSixItemRelation(row.rel)),
   functions:afterPerformancePrivileges.functions.filter(row=>!addedFunctions.includes(row.fn)).map(row=>revokedBy8230.includes(row.fn)?{...row,acl:beforeAclOf(row.fn)}:row),
   policies:afterPerformancePrivileges.policies.filter(row=>!isStage8610(row)&&!receiptPolicies.includes(row)&&!clockAuditPolicy(row)&&!isCombinedPolicy(row)&&!isBoardPolicy(row)&&!isLanePolicy(row)&&!isRecruitmentPolicy(row)&&!isApprovedPolicy(row)&&!isContractPolicy(row)&&!isResignationPolicy(row)&&!isSixItemPolicy(row)&&!isPayrollReadPolicy(row)&&!isAccessPilotPolicy(row)&&!isSystemPreservePolicy(row)&&!isFeedbackEvent12130(row)&&!isAddedPlanPolicy(row)).map(row=>
    isClaimPolicy(row)?{...row,qual:expectedClaimQuals[0]}:isEmploymentPolicy(row)?{...row,qual:expectedEmploymentQuals[0]}:isPersonPolicy(row)?{...row,qual:expectedPersonQuals[0]}:isDelegatedLeavePolicy(row)?{...row,qual:beforeDelegated.get(String(row.policyname))!.qual}:
     isAssignmentPolicy(row)?{...row,qual:expectedAssignmentQuals[0]}:
      isAttachmentRead(row)?{...row,...expectedAttachment.read[0]}:isAttachmentInsert(row)?{...row,...expectedAttachment.insert[0]}:originalLegacyEmailAssetPredicate(row))
     .map(row=>isWithholding(row)?{...row,qual:beforeWithholding!.qual}:isPayrollCycleRead(row)?{...row,qual:beforePayrollCycleRead!.qual}:isVoidedAmended(row)?{...row,qual:beforeVoided.get(String(row.policyname))!.qual}:row)
     .map(restoreEpochOwner).map(restoreStatutoryMy).map(restore10380).map(restore10390).map(restore10520).map(restore11160).map(restore11180).map(restorePlanPrivacy).flatMap(restore11191),
  };
  // 10010 drops 2126's two row-trigger epoch functions (replaced by statement-trigger functions, listed as added).
  const droppedBy10010=['app.company_org_identity_changed()','app.company_org_source_changed()'];
  expect(beforePerformancePrivileges.functions.filter(row=>droppedBy10010.includes(row.fn)).map(row=>row.fn).sort()).toEqual(droppedBy10010);
  expect(afterPerformancePrivileges.functions.filter(row=>droppedBy10010.includes(row.fn))).toEqual([]);
  expect(terminalComparable).toEqual({...beforePerformancePrivileges,functions:beforePerformancePrivileges.functions.filter(row=>!droppedFunctions.includes(row.fn)&&!droppedBy10010.includes(row.fn)),policies:beforePerformancePrivileges.policies.filter(row=>!isStage8610(row)&&!isBoardRetiredPolicy(row)&&!isLanePolicy(row)&&!isAccessPilotReplaced(row)&&!isDropped10520(row)&&!isResultDispatchRead11198(row)&&!isRetiredPlanPolicy(row))});
  const complete=await ledger();expect(complete).toHaveLength(671+APPROVED_UPGRADE_TAIL.length);expect(complete.slice(0,671)).toEqual(afterLedger);
  expect(complete.slice(0,performanceStart)).toEqual(beforePerformanceLedger);
  expect(complete.slice(671).map(row=>({hash:row.hash,created_at:row.created_at}))).toEqual(APPROVED_UPGRADE_TAIL.map(entry=>({hash:hash(readFileSync('db/migrations/'+entry.tag+'.sql')),created_at:String(entry.when)})));
  expect(withoutImportMarker(await native())).toEqual(beforeRerun);
  // The final 2211 expansion adds validated tenant matches beside the original NO ACTION keys.
  const expansionRelations = [
   'company_registration_classification', 'job_architecture_import_preview', 'job_architecture_jd_publication',
   'job_architecture_position_revision', 'job_architecture_proposal', 'job_architecture_seat',
   'job_architecture_suggestion', 'reward_company_year_review', 'reward_page_grant',
   'reward_pat_version', 'reward_plan_company', 'reward_setup_grant',
  ];
  const expansionNames = new Set(expansionRelations.map(rel => rel + '_company_tenant_fk'));
  // 5640 (board release gate repair, 13 November 2026) adds the same validated NO ACTION key to 5460's lc_v9_email_hold.
  // Probation reshape (16 November 2026): 5741's personnel_posting and 5742's settings-scope membership use the same key.
  const boardReleaseKeys = [
   { rel: 'lc_v9_email_hold', conname: 'lc_v9_email_hold_company_tenant_fk', convalidated: true, action: 'a' },
   { rel: 'resignation_journey', conname: 'resignation_journey_company_tenant_fk', convalidated: true, action: 'a' },
   { rel: 'personnel_posting', conname: 'personnel_posting_company_tenant_fk', convalidated: true, action: 'a' },
   { rel: 'probation_access_member', conname: 'probation_access_member_company_tenant_fk', convalidated: true, action: 'a' },
   { rel: 'probation_form_import', conname: 'probation_form_import_company_tenant_fk', convalidated: true, action: 'a' },
   { rel: 'probation_settings_scope_member', conname: 'probation_settings_scope_member_company_tenant_fk', convalidated: true, action: 'a' },
   { rel: 'reward_person_history', conname: 'reward_person_history_company_tenant_fk', convalidated: true, action: 'a' },
   // 8210 (board 6c833a14): Payroll Exclusion's validated NO ACTION company/tenant key.
   { rel: 'payroll_exclusion', conname: 'payroll_exclusion_company_tenant_fk', convalidated: true, action: 'a' },
   // 8290 (boards 36a2e10b + a40dcebd): the Branch performance rating table's validated NO ACTION company/tenant key.
   { rel: 'reward_branch_rating', conname: 'reward_branch_rating_company_tenant_fk', convalidated: true, action: 'a' },
   // 8970 (board d2736b4c): the leave approval CC queue's validated NO ACTION company/tenant key.
   { rel: 'leave_approval_cc_delivery', conname: 'leave_approval_cc_delivery_company_tenant_fk', convalidated: true, action: 'a' },
   // 9150 (board a8305c22, renumbered from 9090): error records' validated NO ACTION company/tenant key (ADR-0174).
   { rel: 'app.error_record', conname: 'error_record_company_tenant_fk', convalidated: true, action: 'a' },
   // 10130 (board 773bab8f): the ticket's validated NO ACTION company/tenant key (ADR-0174).
   { rel: 'support_ticket', conname: 'support_ticket_company_tenant_fk', convalidated: true, action: 'a' },
   // 10180 (board 6e7d2d2f): Payroll Transaction Submission's grant, reviewer and submission tables carry the same
   // validated NO ACTION company/tenant key (lines, versions, attachments and actions reach it through the submission).
   { rel: 'payroll_txn_submitter_grant', conname: 'payroll_txn_submitter_grant_company_tenant_fk', convalidated: true, action: 'a' },
   { rel: 'payroll_txn_submission_reviewer', conname: 'payroll_txn_submission_reviewer_company_tenant_fk', convalidated: true, action: 'a' },
   { rel: 'payroll_txn_submission', conname: 'payroll_txn_submission_company_tenant_fk', convalidated: true, action: 'a' },
   // 10210 (board 6e7d2d2f owner answers): the cut-off setting's validated NO ACTION company/tenant key.
   { rel: 'payroll_txn_submission_setting', conname: 'payroll_txn_submission_setting_company_tenant_fk', convalidated: true, action: 'a' },
   // 10440 (board 94b2edd0): the overtime rules check and switch's validated NO ACTION company/tenant keys.
   { rel: 'overtime_rules_comparison', conname: 'overtime_rules_comparison_company_tenant_fk', convalidated: true, action: 'a' },
   { rel: 'overtime_rules_switch', conname: 'overtime_rules_switch_company_tenant_fk', convalidated: true, action: 'a' },
   // 10630 (board 85115f2d): the Hiring Default Template's validated NO ACTION company/tenant key.
   { rel: 'hiring_default_template', conname: 'hiring_default_template_company_tenant_fk', convalidated: true, action: 'a' },
   // 11050 (board 59c30760): the company a work email template names, its validated NO ACTION company/tenant key.
   { rel: 'work_email_template_company', conname: 'work_email_template_company_company_tenant_fk', convalidated: true, action: 'a' },
   // 11060 (board 86f2a191): the companies of a leave approval workflow, the same validated NO ACTION company/tenant key.
   { rel: 'leave_approval_template_company', conname: 'leave_approval_template_company_company_tenant_fk', convalidated: true, action: 'a' },
  ];
  const boardReleaseNames = new Set(boardReleaseKeys.map(row => row.conname));
  // 6501 adds only these validated NO ACTION company/tenant keys; every other key stays exact.
  const contractScopeKeys = [
   { rel: 'app.contract_system_digest', conname: 'contract_system_digest_company_tenant_fk', convalidated: true, action: 'a' },
   { rel: 'contract_access_member', conname: 'contract_access_member_company_tenant_fk', convalidated: true, action: 'a' },
   { rel: 'contract_shared_settings', conname: 'contract_shared_settings_company_tenant_fk', convalidated: true, action: 'a' },
  ];
  const contractScopeNames = new Set(contractScopeKeys.map(row => row.conname));
  expect(await storage.client`select i.indisvalid as valid,i.indisready as ready,i.indisunique as unique,
   array(select a.attname::text from unnest(i.indkey::smallint[]) with ordinality k(num,ord) join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.num order by k.ord) as columns,
   pg_get_expr(i.indpred,i.indrelid) as predicate from pg_index i where i.indexrelid='public.reward_person_history_company'::regclass`)
   .toEqual([{valid:true,ready:true,unique:false,columns:['tenant_id','company_id'],predicate:null}]);
  const completeKeys = await keys();
  expect(completeKeys.filter(row => contractScopeNames.has(row.conname))).toEqual([...contractScopeKeys].sort((a,b)=>a.rel.localeCompare(b.rel)));
  expect(completeKeys.filter(row => boardReleaseNames.has(row.conname))).toEqual([...boardReleaseKeys].sort((a,b)=>a.rel.localeCompare(b.rel)));
  expect(completeKeys.filter(row => !expansionNames.has(row.conname) && !boardReleaseNames.has(row.conname) && !contractScopeNames.has(row.conname))).toEqual(installed);
  expect(completeKeys.filter(row => expansionNames.has(row.conname))).toEqual(expansionRelations.map(rel => ({
   rel, conname: rel + '_company_tenant_fk', convalidated: true, action: 'a',
  })));
  expect(await asAdmin(tx=>tx`select app.can_admin_employment(${employmentA}::uuid) own,app.can_admin_employment(${employmentB}::uuid) foreign`)).toEqual([{own:true,foreign:false}]);
  const terminalPrivileges=await privileges();
  await migrate(storage.db,{migrationsFolder:'db/migrations'});
  expect(await ledger()).toEqual(complete);expect(withoutImportMarker(await native())).toEqual(beforeRerun);expect(await privileges()).toEqual(terminalPrivileges);expect(await keys()).toEqual(completeKeys);
 }finally{
  await application.client.end();await storage.client.end();if(created)await admin.unsafe(`DROP DATABASE "${database}" WITH (FORCE)`);await admin.end();rmSync(folder,{recursive:true,force:true});
 }
},300000);
