/** Exact approved forward tail and its intended populated permission transitions.
 * Historical receipts remain pinned by each owning fixture. No migration or old audit row is skipped. */
import {expect} from 'vitest';
import {PERFORMANCE_MIGRATION_IDENTITIES} from '../performance-migration-identities';
import {createHash} from 'node:crypto';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {copyFileSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {createDb} from '../../db/client';
import {AI_SENSITIVE_TABLES,legacyAiSensitive,legacyTypeNames,type AiSensitiveTable} from './ai-sensitive-legacy';
import {leaveCategoryFor} from '../../lib/leave-category';
import {changedBy10950,dropsBalanceRule10950,minimumAfter10950} from './leave-minimum-10950';
type Database=ReturnType<typeof createDb>;
type Row=Record<string,unknown>;
export const APPROVED_UPGRADE_TAIL=[
 {idx:1353,when:1793330001506,tag:'2106_account_management_subject'},
 {idx:1354,when:1793330001507,tag:'2107_probation_module_permission'},
 {idx:1355,when:1793330001508,tag:'2108_rewards_entity_classification'},
 {idx:1356,when:1793330001509,tag:'2109_org_chart_roots'},
 {idx:1357,when:1793330001510,tag:'2110_pay_formula_personnel_registry'},
 {idx:1358,when:1793330001511,tag:'2111_probation_personnel_mapping'},
 {idx:1380,when:1793330001526,tag:'2126_company_organisation_tagging'},
 {idx:1381,when:1793330001527,tag:'2127_personnel_filter_search'},
 {idx:1382,when:1793330001528,tag:'2128_organisation_account_admission'},
 {idx:1383,when:1793330001530,tag:'2130_approved_company_retention'},
 {idx:1410,when:1793330001610,tag:'2210_personnel_projection_reuse'},
 {idx:1411,when:1793330001611,tag:'2013_payroll_learned_baseline'},
 {idx:1412,when:1793330001612,tag:'2200_job_architecture'},
 {idx:1413,when:1793330001613,tag:'2201_job_architecture_documents'},
 {idx:1414,when:1793330001614,tag:'2202_job_architecture_profile'},
 {idx:1415,when:1793330001615,tag:'2203_rewards_libraries_pat'},
 {idx:1416,when:1793330001616,tag:'2204_rewards_plan_setup'},
 {idx:1417,when:1793330001617,tag:'2205_rewards_review_creation'},
 {idx:1418,when:1793330001618,tag:'2206_rewards_role_permissions'},
 {idx:1419,when:1793330001619,tag:'2207_reward_advisor'},
 {idx:1420,when:1793330001620,tag:'2208_rewards_uploaded_awards'},
 {idx:1421,when:1793330001621,tag:'2209_company_registration_classification'},
 {idx:1422,when:1793330001622,tag:'2211_company_retention_approved_expansion'},
 {idx:1450,when:1793330001650,tag:'2250_rewards_whole_group_grants'},
 {idx:1451,when:1793330001651,tag:'2251_company_display_group'},
 {idx:1500,when:1793330001700,tag:'2300_retire_job_architecture_workflows'},
 {idx:1550,when:1793330001850,tag:'2450_personnel_search_projection'},
 {idx:1551,when:1793330001851,tag:'2451_personnel_company_filter_choices'},
 {idx:1654,when:1793330001854,tag:'2404_payroll_reconciliation_remark'},
 {idx:1655,when:1793330001855,tag:'2405_rewards_review_activity'},
 {idx:1656,when:1793330001856,tag:'2406_payroll_reconciliation_generation'},
 {idx:1660,when:1793330001860,tag:'2460_payroll_individual_import_queue'},
 {idx:1900,when:1793330002200,tag:'2600_onboarding_current_personnel'},
 {idx:2400,when:1793330002700,tag:'3100_pay_formula_saved_availability'},
 {idx:2401,when:1793330002701,tag:'3101_attendance_shared_workflow'},
 {idx:2410,when:1793330002710,tag:'3110_attendance_workflow_owner_rls'},
 {idx:2500,when:1793330002800,tag:'3200_ai_centre_controls'},
 {idx:2501,when:1793330002801,tag:'3201_ai_centre_function_coverage'},
 {idx:2700,when:1793330003000,tag:'3400_system_label_company_scope'},
 {idx:3000,when:1793330003300,tag:'3700_pay_item_company_applicability'},
 {idx:3001,when:1793330003301,tag:'3701_rewards_unit_preparation'},
 {idx:3002,when:1793330003302,tag:'3702_maybank_payment_arrangement'},
 {idx:3003,when:1793330003303,tag:'3703_attendance_formula_versions'},
 {idx:3004,when:1793330003304,tag:'3704_attendance_formula_results'},
 {idx:3005,when:1793330003305,tag:'3705_attendance_formula_payroll_source'},
 {idx:3006,when:1793330003306,tag:'3706_attendance_formula_overtime_binding'},
 {idx:3200,when:1793330003500,tag:'3900_individual_transaction_calculation_method'},
 {idx:3300,when:1793330003600,tag:'4000_attendance_workflow_lifecycle_scope'},
 {idx:3301,when:1793330003601,tag:'4001_personnel_employment_filter_projection'},
 {idx:3302,when:1793330003602,tag:'4002_attendance_prepare_review_only'},
 {idx:3500,when:1793330003800,tag:'4100_rewards_review_creator_independence'},
 {idx:3501,when:1793330003801,tag:'4101_attendance_formula_company_scope'},
 {idx:3600,when:1793330003900,tag:'4200_employee_loop_action_digest'},
 {idx:3601,when:1793330003901,tag:'4201_retire_attendance_formula_builder'},
 {idx:3602,when:1793330003902,tag:'4202_attendance_clock_policy_revisions'},
 {idx:4000,when:1793330004300,tag:'4600_attendance_clock_policy_group_scope'},
 {idx:4001,when:1793330004301,tag:'4601_last_login_event_index'},
 {idx:4200,when:1793330004500,tag:'4800_ai_shared_leave_groups_read'},
 {idx:4201,when:1793330004501,tag:'2103_system_performance_read_guards'},
 {idx:4202,when:1793330004502,tag:'2104_contract_navigation_role_guards'},
 {idx:4203,when:1793330004503,tag:'2105_authorization_navigation_plans'},
 {idx:4204,when:1793330004504,tag:'2124_ai_control_navigation_candidates'},
 {idx:4205,when:1793330004505,tag:'2125_approval_subject_batch'},
 {idx:4206,when:1793330004506,tag:'2129_personnel_native_paging'},
 {idx:4207,when:1793330004507,tag:'2131_ai_read_only_metadata_locks'},
 {idx:4208,when:1793330004508,tag:'2132_ai_metadata_claim_preview_index'},
 {idx:4209,when:1793330004509,tag:'2133_ai_action_read_only_lock'},
 {idx:4210,when:1793330004510,tag:'2134_claim_visibility_set_membership'},
 {idx:4211,when:1793330004511,tag:'2135_profile_presentation_read_lock'},
 {idx:4212,when:1793330004512,tag:'2136_grant_admin_role_precheck'},
 {idx:4213,when:1793330004513,tag:'2137_home_peer_cohort_batch'},
 {idx:4214,when:1793330004514,tag:'2138_ai_pause_company_discovery'},
 {idx:4215,when:1793330004515,tag:'2139_workforce_bounded_read_plan'},
 {idx:4216,when:1793330004516,tag:'2252_probation_navigation_capability_probe'},
 {idx:4217,when:1793330004517,tag:'2141_approval_nonadmin_visibility_batch'},
 {idx:4218,when:1793330004518,tag:'2212_payroll_audit_claim_lookup_indexes'},
 {idx:4219,when:1793330004519,tag:'3210_attendance_shared_workflow_submission_lock'},
 {idx:4220,when:1793330004520,tag:'2302_company_ancestry_early_exit'},
 {idx:4221,when:1793330004521,tag:'2303_admin_grant_direct_scan'},
 {idx:4222,when:1793330004522,tag:'2304_payroll_grant_direct_scan'},
 {idx:4223,when:1793330004523,tag:'2403_personnel_bounded_overview'},
 {idx:4224,when:1793330004524,tag:'2503_attendance_pending_visible_headers'},
 {idx:4225,when:1793330004525,tag:'2504_notification_event_processing'},
 {idx:4226,when:1793330004526,tag:'2505_workforce_picker_facts'},
 {idx:4227,when:1793330004527,tag:'2506_notification_receipt_retention'},
 {idx:4228,when:1793330004528,tag:'2507_attendance_header_column_grants'},
 {idx:4229,when:1793330004529,tag:'2508_notification_receipt_grants'},
 {idx:4230,when:1793330004530,tag:'2509_principal_statement_plan_reuse'},
 {idx:4231,when:1793330004531,tag:'2510_capability_statement_plan_reuse'},
 {idx:4232,when:1793330004532,tag:'2701_personnel_typed_overview_filter_fields'},
 {idx:4233,when:1793330004533,tag:'2903_notification_receipt_cycle_authority'},
 {idx:4234,when:1793330004534,tag:'3001_employment_membership_initplan'},
 {idx:4235,when:1793330004535,tag:'3102_assignment_membership_initplan'},
 {idx:4236,when:1793330004536,tag:'3211_access_editor_native_owner_presentation'},
 {idx:4237,when:1793330004537,tag:'3500_ai_centre_architecture_compatibility'},
 {idx:4238,when:1793330004538,tag:'3501_ai_centre_mandate_write_order'},
 {idx:4239,when:1793330004539,tag:'4338_assistant_rewards_return_presentation_snapshot'},
 {idx:4240,when:1793330004540,tag:'4339_assistant_rewards_calendar_cancel_presentation_snapshot'},
 {idx:4241,when:1793330004541,tag:'4340_ai_management_presentation_snapshot'},
 {idx:4242,when:1793330004542,tag:'4341_home_leave_presentation_snapshot'},
 {idx:4243,when:1793330004543,tag:'4342_attendance_clock_policy_audit_scope'},
 {idx:4400,when:1793330004700,tag:'5000_access_reader_writer_core'},
 {idx:4401,when:1793330004701,tag:'5001_access_reader_writer_serialisers'},
 {idx:4402,when:1793330004702,tag:'5002_access_reader_writer_profile_values'},
 {idx:4403,when:1793330004703,tag:'5003_access_reader_writer_owner_writers'},
 {idx:4404,when:1793330004704,tag:'5004_access_reader_writer_payroll_inputs'},
 {idx:4405,when:1793330004705,tag:'5005_access_reader_writer_people_values'},
 {idx:4406,when:1793330004706,tag:'5006_access_wave4_admin_fair_exclusive'},
 {idx:4410,when:1793330004710,tag:'5010_employee_import_staged_job'},
 {idx:4411,when:1793330004711,tag:'5011_bulk_job_kernel'},
 {idx:4412,when:1793330004712,tag:'5012_import_release_visibility'},
 {idx:4413,when:1793330004713,tag:'5013_bulk_job_least_privilege'},
 {idx:4414,when:1793330004714,tag:'5014_bulk_job_owner_attribution'},
 {idx:4420,when:1793330004720,tag:'5020_personnel_overview_facts'},
 {idx:4430,when:1793330004730,tag:'5030_leave_bulk_jobs'},
 {idx:4431,when:1793330004731,tag:'5031_leave_ledger_stage'},
 {idx:4432,when:1793330004732,tag:'5032_bulk_job_unbounded_kind'},
 {idx:4433,when:1793330004733,tag:'5033_leave_follow_up_jobs'},
 {idx:4435,when:1793330004735,tag:'5035_leave_stage_digests'},
 {idx:4436,when:1793330004736,tag:'5036_leave_type_pending_year_cycle'},
 {idx:4440,when:1793330004740,tag:'5040_roster_bulk_jobs'},
 {idx:4441,when:1793330004741,tag:'5041_bulk_job_queue_and_watch'},
 {idx:4445,when:1793330004745,tag:'5045_attendance_bulk_jobs'},
 {idx:4450,when:1793330004750,tag:'5050_payroll_processing_status'},
 {idx:4451,when:1793330004751,tag:'5051_payroll_processing_job'},
 {idx:4452,when:1793330004752,tag:'5052_payroll_run_group'},
 {idx:4453,when:1793330004753,tag:'5053_bulk_job_settle'},
 {idx:4454,when:1793330004754,tag:'5054_payroll_partner_point_read'},
 {idx:4455,when:1793330004755,tag:'5055_payroll_history_staged_job'},
 {idx:4456,when:1793330004756,tag:'5056_payroll_reprocess_job'},
 {idx:4460,when:1793330004760,tag:'5060_register_section_import_jobs'},
 {idx:4461,when:1793330004761,tag:'5061_register_import_set_release'},
 {idx:4462,when:1793330004762,tag:'5062_employee_import_revert_job'},
 {idx:4463,when:1793330004763,tag:'5063_register_import_release_key_authority'},
 {idx:4464,when:1793330004764,tag:'5064_employee_import_revert_release_hash'},
 {idx:4470,when:1793330004770,tag:'5070_system_label_import_staged_job'},
 {idx:4471,when:1793330004771,tag:'5071_workforce_capability_tenant_publication'},
 {idx:4475,when:1793330004775,tag:'5075_bulk_job_movement_import'},
 {idx:4476,when:1793330004776,tag:'5076_workforce_employment_access_set'},
 {idx:4477,when:1793330004777,tag:'5077_bulk_job_movement_check'},
 {idx:4478,when:1793330004778,tag:'5078_bulk_job_movement_import_revert'},
 {idx:4479,when:1793330004779,tag:'5079_movement_revert_capture'},
 {idx:4480,when:1793330004780,tag:'5080_access_administrator_coalesced_assert'},
 {idx:4481,when:1793330004781,tag:'5081_reward_access_observation_due'},
 {idx:4482,when:1793330004782,tag:'5082_home_own_clock_day'},
 {idx:4483,when:1793330004783,tag:'5083_home_own_schedule_range'},
 {idx:4490,when:1793330004790,tag:'5090_audit_chain_commit_seal'},
 {idx:4520,when:1793330004820,tag:'5120_access_review_custody_held_mode'},
 {idx:4521,when:1793330004821,tag:'5121_personnel_search_set_mapping'},
 {idx:4523,when:1793330004823,tag:'5123_import_history_kind'},
 {idx:4524,when:1793330004824,tag:'5124_attendance_workflow_skipped_levels'},
 {idx:4525,when:1793330004825,tag:'5125_individual_txn_pricing_marker'},
 {idx:4526,when:1793330004826,tag:'5126_contract_internship_end_dates'},
 {idx:4527,when:1793330004827,tag:'5127_import_log_actor_labels'},
 {idx:4529,when:1793330004829,tag:'5129_payroll_history_effective_reads'},
 {idx:4530,when:1793330004830,tag:'5130_pay_formula_ai_draft_job'},
 {idx:4540,when:1793330004840,tag:'5140_attendance_workflow_cross_company_pending'},
 {idx:4541,when:1793330004841,tag:'5141_attendance_workflow_escalation'},
 {idx:4542,when:1793330004842,tag:'5142_attendance_on_behalf'},
 {idx:4543,when:1793330004843,tag:'5143_attendance_final_decision_window'},
 {idx:4544,when:1793330004844,tag:'5144_attendance_lane_security_review'},
 {idx:4545,when:1793330004845,tag:'5145_ai_attendance_on_behalf_reads'},
 {idx:4550,when:1793330004850,tag:'5150_attendance_policy_dated_rounding'},
 {idx:4560,when:1793330004860,tag:'5160_sweep_swing_thresholds'},
 {idx:4561,when:1793330004861,tag:'5161_leave_team_minimum_present'},
 {idx:4562,when:1793330004862,tag:'5162_teras_loop_request_acts'},
 {idx:4800,when:1793330005100,tag:'5400_rewards_direct_configuration'},
 {idx:4820,when:1793330005120,tag:'5420_rewards_dashboard_preparation_notices'},
 {idx:4860,when:1793330005160,tag:'5460_lifecycle_v9_email_recipients'},
 {idx:4880,when:1793330005180,tag:'5480_offboarding_items_assignment_load'},
 {idx:4900,when:1793330005200,tag:'5500_rewards_limit_controls'},
 {idx:4920,when:1793330005220,tag:'5520_rewards_role_permission_grid'},
 {idx:4940,when:1793330005240,tag:'5540_rewards_offcycle_company_balance'},
 {idx:4960,when:1793330005260,tag:'5560_rewards_limit_controls_role_level'},
 {idx:4980,when:1793330005280,tag:'5580_rewards_config_owner_paths'},
 {idx:5000,when:1793330005300,tag:'5600_rewards_config_editor_role_levels'},
 {idx:5020,when:1793330005320,tag:'5620_rewards_config_grants_creator_lock'},
 {idx:5040,when:1793330005340,tag:'5640_lifecycle_v9_email_hold_company_tenant'},
 {idx:5060,when:1793330005360,tag:'5660_pay_component_bonus_epf_bonus_2012'},
 {idx:5080,when:1793330005380,tag:'5680_payroll_history_dated_company'},
 {idx:5090,when:1793330005390,tag:'5690_information_payslip_snapshot_from_history'},
 {idx:5095,when:1793330005395,tag:'5695_employment_rehire_link'},
 {idx:5096,when:1793330005396,tag:'5696_information_correction_latest_saved'},
 {idx:5140,when:1793330005440,tag:'5740_automation_shared_definitions'},
 {idx:5141,when:1793330005441,tag:'5741_personnel_postings'},
 {idx:5142,when:1793330005442,tag:'5742_probation_settings_scope'},
 {idx:5143,when:1793330005443,tag:'5743_automation_email_templates'},
 {idx:5144,when:1793330005444,tag:'5744_probation_case_at_activation'},
 {idx:5145,when:1793330005445,tag:'5745_probation_outcome_override_event'},
 {idx:5146,when:1793330005446,tag:'5746_probation_tracker_scale_and_extensions'},
 {idx:5147,when:1793330005447,tag:'5747_document_signing_review_routing'},
 {idx:5148,when:1793330005448,tag:'5748_automation_runs'},
 {idx:5149,when:1793330005449,tag:'5749_probation_delegation'},
 {idx:5150,when:1793330005450,tag:'5750_probation_tracker_plan_robustness'},
 {idx:5151,when:1793330005451,tag:'5751_probation_queues_and_form_routing'},
 {idx:5152,when:1793330005452,tag:'5752_probation_letter_routing'},
 {idx:5153,when:1793330005453,tag:'5753_probation_outcome_automation'},
 {idx:5154,when:1793330005454,tag:'5754_automation_email_delivery'},
 {idx:5155,when:1793330005455,tag:'5755_probation_routed_assignment'},
 {idx:5156,when:1793330005456,tag:'5756_probation_form_approver_choices'},
 {idx:5157,when:1793330005457,tag:'5757_probation_legacy_workflow_move'},
 {idx:5158,when:1793330005458,tag:'5758_probation_routed_overrides'},
 {idx:5159,when:1793330005459,tag:'5759_probation_employee_own_steps_only'},
 {idx:5160,when:1793330005460,tag:'5760_probation_queue_kinds_and_pbp_tasks'},
 {idx:5161,when:1793330005461,tag:'5761_probation_automation_recipients_and_tracker_steps'},
 {idx:5162,when:1793330005462,tag:'5762_probation_form_import'},
 {idx:5163,when:1793330005463,tag:'5763_probation_access_roles'},
 {idx:5164,when:1793330005464,tag:'5764_probation_routed_holders'},
 {idx:5165,when:1793330005465,tag:'5765_probation_letter_signers'},
 {idx:5166,when:1793330005466,tag:'5766_probation_reshape_company_in_use'},
 {idx:5170,when:1793330005470,tag:'5770_attendance_workflow_approver_codes'},
 {idx:5171,when:1793330005471,tag:'5771_assistant_legacy_index_shared_access'},
 {idx:5172,when:1793330005472,tag:'5772_movement_employment_periods'},
 {idx:5173,when:1793330005473,tag:'5773_movement_payroll_protection_and_delete'},
 {idx:5174,when:1793330005474,tag:'5774_employment_payment_method_history'},
 {idx:5175,when:1793330005475,tag:'5775_movement_payment_method_field'},
 {idx:5176,when:1793330005476,tag:'5776_workforce_payroll_input_invalidation'},
 {idx:5177,when:1793330005477,tag:'5777_movement_closed_payroll_metadata'},
 {idx:5178,when:1793330005478,tag:'5778_movement_payroll_windows'},
 {idx:5179,when:1793330005479,tag:'5779_hire_company_allocation_review'},
 {idx:5250,when:1793330005550,tag:'5850_recruiting_partner_role'},
 {idx:5251,when:1793330005551,tag:'5851_recruitment_core'},
 {idx:5252,when:1793330005552,tag:'5852_recruitment_team_interviews'},
 {idx:5253,when:1793330005553,tag:'5853_recruitment_offers_hire_handoff'},
 {idx:5254,when:1793330005554,tag:'5854_recruitment_requisitions'},
 {idx:5255,when:1793330005555,tag:'5855_recruitment_candidate_privacy'},
 {idx:5256,when:1793330005556,tag:'5856_recruitment_report_indexes'},
 {idx:5257,when:1793330005557,tag:'5857_recruitment_referrals'},
 {idx:5258,when:1793330005558,tag:'5858_recruitment_careers_page'},
 {idx:5259,when:1793330005559,tag:'5859_recruitment_tasks'},
 {idx:5260,when:1793330005560,tag:'5860_recruitment_agencies'},
 {idx:5261,when:1793330005561,tag:'5861_recruitment_screening'},
 {idx:5262,when:1793330005562,tag:'5862_recruitment_background_checks'},
 {idx:5263,when:1793330005563,tag:'5863_recruitment_talent_pools_blocked_list'},
 {idx:5264,when:1793330005564,tag:'5864_recruitment_consume_invitation_access_lock'},
 {idx:5265,when:1793330005565,tag:'5865_recruitment_custom_fields'},
 {idx:5266,when:1793330005566,tag:'5866_recruitment_position_templates'},
 {idx:5267,when:1793330005567,tag:'5867_recruitment_import_export'},
 {idx:5268,when:1793330005568,tag:'5868_recruitment_waiting_limits'},
 {idx:5269,when:1793330005569,tag:'5869_recruitment_interview_setup'},
 {idx:5270,when:1793330005570,tag:'5870_recruitment_candidate_email'},
 {idx:5271,when:1793330005571,tag:'5871_recruitment_candidate_email_interviews_offers'},
 {idx:5272,when:1793330005572,tag:'5872_recruitment_careers_verified_applicants'},
 {idx:5273,when:1793330005573,tag:'5873_recruitment_candidate_response_links'},
 {idx:5274,when:1793330005574,tag:'5874_recruitment_candidate_survey'},
 {idx:5275,when:1793330005575,tag:'5875_recruitment_referral_rewards_agency_fees'},
 {idx:5276,when:1793330005576,tag:'5876_recruitment_ai_match_summary'},
 {idx:5277,when:1793330005577,tag:'5877_recruitment_agency_portal'},
 {idx:5500,when:1794841006100,tag:'6100_rewards_review_plans'},
 {idx:5501,when:1794841006101,tag:'6101_reward_person_history'},
 {idx:5502,when:1794841006102,tag:'6102_lifecycle_recipient_directory'},
 {idx:5503,when:1794841006103,tag:'6103_lifecycle_pbp_removal'},
 {idx:5504,when:1794841006104,tag:'6104_lifecycle_recipient_fanout'},
 {idx:5700,when:1794988006300,tag:'6300_resignation_journey'},
 {idx:5701,when:1794988006301,tag:'6301_resignation_configuration'},
 {idx:5702,when:1794988006302,tag:'6302_resignation_postings'},
 {idx:5703,when:1794988006303,tag:'6303_resignation_email_delivery'},
 {idx:5704,when:1794988006304,tag:'6304_resignation_letter_teams'},
 {idx:5705,when:1794988006305,tag:'6305_resignation_letter_fields'},
 {idx:5706,when:1794988006306,tag:'6306_resignation_case_communications'},
 {idx:5707,when:1794988006307,tag:'6307_contract_resignation_directory_bridge'},
 {idx:5708,when:1794988006308,tag:'6308_contract_shared_access'},
 {idx:5709,when:1794988006309,tag:'6309_contract_shared_flows'},
 {idx:5710,when:1794988006310,tag:'6310_contract_shared_builders'},
 {idx:5711,when:1794988006311,tag:'6311_shared_document_templates'},
 {idx:5712,when:1794988006312,tag:'6312_shared_email_rich_body'},
 {idx:5713,when:1794988006313,tag:'6313_native_contract_counter_and_cutover'},
 {idx:5714,when:1794988006314,tag:'6314_contract_shared_projections'},
 {idx:5715,when:1794988006315,tag:'6315_contract_shared_commands'},
 {idx:5716,when:1794988006316,tag:'6316_contract_shared_signing'},
 {idx:5717,when:1794988006317,tag:'6317_contract_shared_decision_identity'},
 {idx:5718,when:1794988006318,tag:'6318_contract_shared_execution_adapters'},
 {idx:5719,when:1794988006319,tag:'6319_contract_shared_worker_binding'},
 {idx:5720,when:1794988006320,tag:'6320_contract_shared_identity_context'},
 {idx:5721,when:1794988006321,tag:'6321_contract_shared_email_notifications'},
 {idx:5722,when:1794988006322,tag:'6322_contract_shared_personnel_postings'},
 {idx:5723,when:1794988006323,tag:'6323_contract_posting_movement_authority'},
 {idx:5724,when:1794988006324,tag:'6324_contract_posting_projections'},
 {idx:5725,when:1794988006325,tag:'6325_contract_posting_receipts_and_tasks'},
 {idx:5726,when:1794988006326,tag:'6326_contract_shared_tracker'},
 {idx:5727,when:1794988006327,tag:'6327_contract_shared_period_open'},
 {idx:5728,when:1794988006328,tag:'6328_contract_shared_case_workspace'},
 {idx:5729,when:1794988006329,tag:'6329_contract_shared_assigned_work'},
 {idx:5730,when:1794988006330,tag:'6330_contract_shared_ending_handoff'},
 {idx:5731,when:1794988006331,tag:'6331_contract_shared_decline'},
 {idx:5732,when:1794988006332,tag:'6332_contract_shared_offboarding'},
 {idx:5733,when:1794988006333,tag:'6333_contract_shared_email_document_lifecycle'},
 {idx:5734,when:1794988006334,tag:'6334_automation_shared_assignment_groups'},
 {idx:5735,when:1794988006335,tag:'6335_shared_automation_email_assets'},
 {idx:5736,when:1794988006336,tag:'6336_automation_email_test_self'},
 {idx:5737,when:1794988006337,tag:'6337_shared_automation_email_asset_delivery'},
 {idx:5738,when:1794988006338,tag:'6338_contract_shared_tracker_choices'},
 {idx:5739,when:1794988006339,tag:'6339_contract_shared_starting_setup'},
 {idx:5740,when:1794988006340,tag:'6340_contract_shared_tracker_retained_cases'},
 {idx:5741,when:1794988006341,tag:'6341_contract_shared_review_wording'},
 {idx:5742,when:1794988006342,tag:'6342_contract_shared_ending_actions'},
 {idx:5743,when:1794988006343,tag:'6343_contract_shared_email_self_binding'},
 {idx:5744,when:1794988006344,tag:'6344_contract_shared_email_task_projection'},
 {idx:5745,when:1794988006345,tag:'6345_shared_email_test_asset_source'},
 {idx:5746,when:1794988006346,tag:'6346_shared_email_case_file_pages'},
 {idx:5747,when:1794988006347,tag:'6347_probation_shared_email_asset_proof'},
 {idx:5748,when:1794988006348,tag:'6348_shared_groups_preserve_members'},
 {idx:5749,when:1794988006349,tag:'6349_shared_groups_member_identity'},
 {idx:5750,when:1794988006350,tag:'6350_email_test_current_human'},
 {idx:5751,when:1794988006351,tag:'6351_email_test_authority_utf8'},
 {idx:5752,when:1794988006352,tag:'6352_contract_shared_virtual_period'},
 {idx:5753,when:1794988006353,tag:'6353_contract_shared_case_references'},
 {idx:5754,when:1794988006354,tag:'6354_contract_shared_directory_and_signer_caption'},
 {idx:5755,when:1794988006355,tag:'6355_contract_shared_period_history'},
 {idx:5756,when:1794988006356,tag:'6356_contract_shared_work_page'},
 {idx:5757,when:1794988006357,tag:'6357_contract_shared_legacy_inbox_cutover'},
 {idx:5758,when:1794988006358,tag:'6358_contract_shared_manual_workflows'},
 {idx:5759,when:1794988006359,tag:'6359_contract_shared_release_evidence'},
 {idx:5760,when:1794988006360,tag:'6360_contract_shared_native_intake_guard'},
 {idx:5761,when:1794988006361,tag:'6361_contract_shared_body_identity'},
 {idx:5762,when:1794988006362,tag:'6362_contract_shared_work_page_null_guards'},
 {idx:5763,when:1794988006363,tag:'6363_contract_posting_canonical_assignment_receipt'},
 {idx:5764,when:1794988006364,tag:'6364_contract_posting_source_projection'},
 {idx:5765,when:1794988006365,tag:'6365_contract_posting_native_completion'},
 {idx:5766,when:1794988006366,tag:'6366_contract_posting_durable_job_readiness'},
 {idx:5767,when:1794988006367,tag:'6367_contract_ordinary_signing_company_gate'},
 {idx:5768,when:1794988006368,tag:'6368_contract_work_exact_document_join'},
 {idx:5769,when:1794988006369,tag:'6369_contract_tracker_scheduled_period'},
 {idx:5770,when:1794988006370,tag:'6370_contract_work_case_source_anchor'},
 {idx:5771,when:1794988006371,tag:'6371_contract_case_progress_explanations'},
 {idx:5772,when:1794988006372,tag:'6372_contract_case_fallback_receipts'},
 {idx:5773,when:1794988006373,tag:'6373_contract_email_assigned_work'},
 {idx:5774,when:1794988006374,tag:'6374_contract_letter_purpose_guidance'},
 {idx:5775,when:1794988006375,tag:'6375_contract_template_lifecycle'},
 {idx:5776,when:1794988006376,tag:'6376_contract_template_draft_publication'},
 {idx:5777,when:1794988006377,tag:'6377_contract_routing_check_names'},
 {idx:5778,when:1794988006378,tag:'6378_contract_tracker_attention_summary'},
 {idx:5779,when:1794988006379,tag:'6379_contract_starting_setup_completion'},
 {idx:5780,when:1794988006380,tag:'6380_contract_native_system_kernel'},
 {idx:5781,when:1794988006381,tag:'6381_contract_system_period_events'},
 {idx:5782,when:1794988006382,tag:'6382_contract_system_mail_digest'},
 {idx:5783,when:1794988006383,tag:'6383_contract_system_provenance_rechecks'},
 {idx:5784,when:1794988006384,tag:'6384_contract_accept_no_matching_workflow'},
 {idx:5785,when:1794988006385,tag:'6385_contract_digest_queue_capability'},
 {idx:5786,when:1794988006386,tag:'6386_contract_system_private_row_security'},
 {idx:5787,when:1794988006387,tag:'6387_contract_form_response_owner'},
 {idx:5788,when:1794988006388,tag:'6388_country_owned_document_sources'},
 {idx:5789,when:1794988006389,tag:'6389_contract_form_response_actions'},
 {idx:5790,when:1794988006390,tag:'6390_contract_email_document_readiness'},
 {idx:5791,when:1794988006391,tag:'6391_contract_letterhead_fallback_evidence'},
 {idx:5792,when:1794988006392,tag:'6392_contract_retrospective_ending_legacy_owner'},
 {idx:5793,when:1794988006393,tag:'6393_contract_snapshot_native_binding'},
 {idx:5794,when:1794988006394,tag:'6394_contract_email_document_identity'},
 {idx:5795,when:1794988006395,tag:'6395_contract_form_current_proof'},
 {idx:5796,when:1794988006396,tag:'6396_contract_published_form_email_source'},
 {idx:5797,when:1794988006397,tag:'6397_shared_email_materialization_start'},
 {idx:5798,when:1794988006398,tag:'6398_shared_email_explicit_tenant_start'},
 {idx:5799,when:1794988006399,tag:'6399_contract_email_prerequisite_recovery'},
 {idx:5800,when:1794988006400,tag:'6400_contract_manual_attention_reconciliation'},
 {idx:5801,when:1794988006401,tag:'6401_contract_email_required_files'},
 {idx:5802,when:1794988006402,tag:'6402_shared_email_guard_preservation'},
 {idx:5803,when:1794988006403,tag:'6403_contract_canonical_form_readiness'},
 {idx:5804,when:1794988006404,tag:'6404_contract_intake_paged_read'},
 {idx:5805,when:1794988006405,tag:'6405_contract_email_recovery_guard_identity'},
 {idx:5806,when:1794988006406,tag:'6406_contract_email_recovery_callback_identity'},
 {idx:5807,when:1794988006407,tag:'6407_contract_live_form_source_owner'},
 {idx:5808,when:1794988006408,tag:'6408_contract_email_prerequisite_state_binding'},
 {idx:5809,when:1794988006409,tag:'6409_contract_unsigned_email_form_sources'},
 {idx:5810,when:1794988006410,tag:'6410_contract_original_email_readiness_recheck'},
 {idx:5811,when:1794988006411,tag:'6411_contract_form_native_field_parity'},
 {idx:5812,when:1794988006412,tag:'6412_contract_setup_ending_email_readiness'},
 {idx:5813,when:1794988006413,tag:'6413_contract_setup_preserved_definition_review'},
 {idx:5814,when:1794988006414,tag:'6414_contract_email_current_set_source'},
 {idx:5815,when:1794988006415,tag:'6415_contract_email_work_archived_company'},
 {idx:5816,when:1794988006416,tag:'6416_contract_email_current_explicit_tenant'},
 {idx:5817,when:1794988006417,tag:'6417_contract_email_actual_upload_signal_identity'},
 {idx:5818,when:1794988006418,tag:'6418_contract_shared_mail_native_compatibility'},
 {idx:5819,when:1794988006419,tag:'6419_contract_configuration_directory'},
 {idx:5820,when:1794988006420,tag:'6420_contract_historical_email_recovery'},
 {idx:5821,when:1794988006421,tag:'6421_contract_posting_protected_job_foundation'},
 {idx:5822,when:1794988006422,tag:'6422_contract_posting_recorded_replay_frames'},
 {idx:5823,when:1794988006423,tag:'6423_contract_posting_prepared_target_source'},
 {idx:5824,when:1794988006424,tag:'6424_contract_posting_bound_target_completion'},
 {idx:5825,when:1794988006425,tag:'6425_contract_posting_finish_and_commit_guard'},
 {idx:5826,when:1794988006426,tag:'6426_contract_posting_first_producer_readiness'},
 {idx:5827,when:1794988006427,tag:'6427_contract_posting_admission_and_status_ports'},
 {idx:5828,when:1794988006428,tag:'6428_contract_posting_application_metadata'},
 {idx:5829,when:1794988006429,tag:'6429_contract_posting_reconciliation_and_authority'},
 {idx:5830,when:1794988006430,tag:'6430_contract_email_document_hr_notices'},
 {idx:5831,when:1794988006431,tag:'6431_contract_posting_org_snapshot_owner'},
 {idx:5832,when:1794988006432,tag:'6432_contract_shared_navigation_access'},
 {idx:5833,when:1794988006433,tag:'6433_contract_email_form_binding_order'},
 {idx:5834,when:1794988006434,tag:'6434_contract_empty_opening_technical_finish'},
 {idx:5835,when:1794988006435,tag:'6435_automation_offboarding_configuration_compatibility'},
 {idx:5836,when:1794988006436,tag:'6436_contract_setup_fingerprint_setwise'},
 {idx:5837,when:1794988006437,tag:'6437_contract_completed_email_child_context'},
 {idx:5838,when:1794988006438,tag:'6438_contract_setup_membership_fold'},
 {idx:5839,when:1794988006439,tag:'6439_contract_resignation_shared_compatibility'},
 {idx:5840,when:1794988006440,tag:'6440_own_leave_shared_access'},
 {idx:5841,when:1794988006441,tag:'6441_contract_resignation_email_modules'},
 {idx:5842,when:1794988006442,tag:'6442_contract_probation_business_partner_owner'},
 {idx:5900,when:1794988006500,tag:'6500_ai_provider_candidate_presentation_rls'},
 {idx:5901,when:1794988006501,tag:'6501_contract_company_scope_retention'},
 {idx:10000,when:1794998006600,tag:'6600_probation_reconciliation'},
 {idx:10001,when:1794998006601,tag:'6601_probation_intent_not_employment_activity'},
 {idx:10010,when:1794998006610,tag:'6610_probation_rich_email_definitions'},
 {idx:10011,when:1794998006611,tag:'6611_probation_rich_email_delivery'},
 {idx:10012,when:1794998006612,tag:'6612_probation_email_documents'},
 {idx:10013,when:1794998006613,tag:'6613_probation_email_case_files'},
 {idx:10020,when:1794998006620,tag:'6620_document_routing_required_acknowledgement'},
 {idx:10021,when:1794998006621,tag:'6621_probation_native_document_routing'},
 {idx:10022,when:1794998006622,tag:'6622_probation_unified_letter_publication'},
 {idx:10023,when:1794998006623,tag:'6623_document_route_sendback_round'},
 {idx:10024,when:1794998006624,tag:'6624_probation_letter_content_ownership'},
 {idx:10025,when:1794998006625,tag:'6625_probation_letter_matching_review'},
 {idx:10026,when:1794998006626,tag:'6626_probation_letter_delete_guard'},
 {idx:10030,when:1794998006630,tag:'6630_lifecycle_task_documents'},
 {idx:10031,when:1794998006631,tag:'6631_lifecycle_task_card_documents'},
 {idx:10040,when:1794998006640,tag:'6640_lifecycle_personnel_manager'},
 {idx:10041,when:1794998006641,tag:'6641_lifecycle_manager_recovery_job'},
 {idx:10042,when:1794998006642,tag:'6642_lifecycle_manager_recovery_reader'},
 {idx:10050,when:1794998006650,tag:'6650_pay_formula_business_code_registration'},
 {idx:10056,when:1794998006656,tag:'6656_v9_document_routing_subject'},
 {idx:10057,when:1794998006657,tag:'6657_v9_document_routing_actions'},
 {idx:10058,when:1794998006658,tag:'6658_document_route_returned_content_custody'},
 {idx:10059,when:1794998006659,tag:'6659_v9_routed_document_source_events'},
 {idx:10060,when:1794998006660,tag:'6660_imported_tax_basis_reader'},
 {idx:10061,when:1794998006661,tag:'6661_tax_basis_scoped_subject_page'},
 {idx:10070,when:1794998006670,tag:'6670_offboarding_requisition'},
 {idx:10071,when:1794998006671,tag:'6671_offboarding_requisition_exception'},
 {idx:10072,when:1794998006672,tag:'6672_offboarding_requisition_list'},
 {idx:10080,when:1794998006680,tag:'6680_personnel_completion_phone_metadata'},
 {idx:10081,when:1794998006681,tag:'6681_personnel_completion_custody'},
 {idx:10082,when:1794998006682,tag:'6682_personnel_completion_commands'},
 {idx:10083,when:1794998006683,tag:'6683_personnel_completion_routing_bridge'},
 {idx:10084,when:1794998006684,tag:'6684_personnel_completion_projection'},
 {idx:10085,when:1794998006685,tag:'6685_personnel_completion_signature_projection'},
 {idx:10086,when:1794998006686,tag:'6686_probation_personnel_completion'},
 {idx:10087,when:1794998006687,tag:'6687_probation_personnel_completion_commands'},
 {idx:10088,when:1794998006688,tag:'6688_personnel_completion_recovery'},
 {idx:10089,when:1794998006689,tag:'6689_personnel_completion_recovery_jobs'},
 {idx:10090,when:1794998006690,tag:'6690_payroll_history_item_maintenance'},
 {idx:10091,when:1794998006691,tag:'6691_payroll_history_native_baseline_source'},
 {idx:10092,when:1794998006692,tag:'6692_payroll_history_native_baseline_capture'},
 {idx:10093,when:1794998006693,tag:'6693_payroll_history_native_effective_and_artifact'},
 {idx:10094,when:1794998006694,tag:'6694_payroll_history_native_membership'},
 {idx:10095,when:1794998006695,tag:'6695_payroll_history_stage_boundary'},
 {idx:10096,when:1794998006696,tag:'6696_payroll_history_reviewed_removal_admission'},
 {idx:10097,when:1794998006697,tag:'6697_payroll_history_native_tax_predecessors'},
 {idx:10098,when:1794998006698,tag:'6698_payroll_history_maintenance_read'},
 {idx:10099,when:1794998006699,tag:'6699_payroll_history_maintenance_subjects'},
 {idx:10100,when:1794998006700,tag:'6700_payroll_history_retained_insert'},
 {idx:10101,when:1794998006701,tag:'6701_payroll_history_native_anomaly_membership'},
 {idx:10360,when:1795028006960,tag:'6960_board_public_guidance_function_kinds'},
 {idx:10370,when:1795028006970,tag:'6970_fixed_transaction_import_job'},
 {idx:10380,when:1795028006980,tag:'6980_payroll_transaction_export'},
 {idx:10390,when:1795028006990,tag:'6990_individual_import_template_version'},
 {idx:10400,when:1795028007000,tag:'7000_movement_history_pay_evidence'},
 {idx:10410,when:1795028007010,tag:'7010_payroll_history_point_read_plan'},
 {idx:10411,when:1795028007011,tag:'7011_payroll_tax_basis_picker_set'},
 {idx:10440,when:1795028007040,tag:'7040_payroll_original_employer_row_security'},
 {idx:10450,when:1795028007050,tag:'7050_payroll_history_workbook_company'},
 {idx:10451,when:1795028007051,tag:'7051_payroll_read_authorization'},
 {idx:10452,when:1795028007052,tag:'7052_contract_posting_reporting_end_date'},
 {idx:10460,when:1795028007060,tag:'7060_payroll_reprocess_tax_source'},
 {idx:10470,when:1795028007070,tag:'7070_payroll_tax_basis_group_job'},
 {idx:10480,when:1795028007080,tag:'7080_job_run_deterministic_order'},
 {idx:10490,when:1795028007090,tag:'7090_report_delivery_history_order'},
 {idx:10500,when:1795280007100,tag:'7100_payroll_run_company_review'},
 {idx:10510,when:1795280007110,tag:'7110_payroll_draft_tax_readiness'},
 {idx:10520,when:1795280007120,tag:'7120_payroll_tax_basis_run'},
 {idx:10530,when:1795280007130,tag:'7130_contract_users_person_first'},
 {idx:10540,when:1795280007140,tag:'7140_payroll_individual_import_steps'},
 {idx:10550,when:1795280007150,tag:'7150_contract_list_company_rights_once'},
 {idx:10570,when:1795488671170,tag:'7170_payroll_tax_basis_source_digest'},
 {idx:10600,when:1795495007200,tag:'7200_information_documents_planned_with_values'},
 {idx:10610,when:1795495007210,tag:'7210_access_effective_company'},
 {idx:10620,when:1795495007220,tag:'7220_movement_system_payroll_snapshot_insert'},
 {idx:10630,when:1795495007230,tag:'7230_assignment_current_department_index'},
 {idx:10640,when:1795495007240,tag:'7240_access_visible_employment'},
 {idx:10645,when:1795495007245,tag:'7245_access_visible_employment_policy_restore'},
 {idx:10650,when:1795495007250,tag:'7250_replacement_holiday_queue_voided'},
 {idx:10660,when:1795495007260,tag:'7260_viewer_access_version'},
 {idx:10680,when:1795495007280,tag:'7280_leave_delegated_decision_set'},
 {idx:10690,when:1795495007290,tag:'7290_approval_history_keyset'},
 {idx:10700,when:1795495007300,tag:'7300_pay_component_itemised_payslips'},
 {idx:10710,when:1795495007310,tag:'7310_payroll_tax_import_source_revisions'},
 {idx:10720,when:1795495007320,tag:'7320_employment_search_trigram'},
 {idx:10730,when:1795495007330,tag:'7330_queue_read_offboarding_access'},
 {idx:10740,when:1795495007340,tag:'7340_queue_read_contract_navigation'},
 {idx:10760,when:1795495007360,tag:'7360_audit_trail_company_scope'},
 {idx:10790,when:1795495007390,tag:'7390_custom_pcb_selection'},
 {idx:10850,when:1795495007450,tag:'7450_payroll_run_outstanding'},
 {idx:10860,when:1795495007460,tag:'7460_payroll_read_access_switch'},
 {idx:10870,when:1795495007470,tag:'7470_payroll_read_admin_companies'},
 {idx:10880,when:1795495007480,tag:'7480_payroll_read_own_payslips'},
 {idx:10890,when:1795495007490,tag:'7490_payroll_read_history_filter'},
 {idx:10900,when:1795495007500,tag:'7500_payroll_read_history_summary'},
 {idx:10930,when:1795495007530,tag:'7530_employment_search_visible_set'},
 {idx:10940,when:1795495007540,tag:'7540_employee_cp38_history_last_month'},
 // Board 4ce2c481 — the totals-only group tax opening definer (reserved after 7530 and 7540; independent of both).
 {idx:10950,when:1795495007550,tag:'7550_payroll_group_tax_opening'},
 {idx:10960,when:1795495007560,tag:'7560_payroll_recalc_pending'},
 // Board 5084d02e — the Form TP3 import kind and its scoped Import Log definer.
 {idx:10970,when:1795495007570,tag:'7570_tp3_import_job'},
 {idx:10980,when:1795495007580,tag:'7580_slow_page_indexes'},
 // Board d9ded29c — the group tax opening counts a saved basis's own taxable benefits in its base (replaces 7550's body).
 {idx:10990,when:1795495007590,tag:'7590_payroll_group_tax_opening_noncash_base'},
 // Board 0735d1b7 — batch invitation bulk-job kind and login merge facts.
 {idx:11000,when:1795495007600,tag:'7600_app_user_merge'},
 // Board 2c1b2fba — Draft Employee page photo side table.
 {idx:11010,when:1795495007610,tag:'7610_employee_draft_photo'},
 // Board 4197534a — the Overtime Pattern draft's planned Eligibility (nullable column and its reference trigger).
 {idx:11020,when:1795495007620,tag:'7620_overtime_pattern_planned_eligibility'},
 // Board 343ae9cf — Reward Desk Cycle readiness: sign-offs, their history, the cycle open gate (three nullable reward_cycle columns).
 {idx:11030,when:1795495007630,tag:'7630_reward_cycle_readiness'},
 // Board e742b5d2 — the company's EPF Contribution Rounding Method (nullable column; NULL is Round by Table).
 {idx:11090,when:1795495007690,tag:'7690_company_epf_rate_rounding'},
 // Board 15c75a96 — External login deletion facts, the manual setup's released username and their definers.
 {idx:11100,when:1795495007700,tag:'7700_external_login_deletion'},
 // Board 9f987772 — CTRO and HR Admin create unit reviews from an active plan without a seat (creation lease, owner completion, creator view).
 {idx:11110,when:1795495007710,tag:'7710_reward_unit_creation_by_config_editors'},
 {idx:11140,when:1795495007740,tag:'7740_payroll_original_employer_set_by_company'},
 {idx:11150,when:1795495007750,tag:'7750_payroll_own_payslip_employment_set'},
 // Release B fix C — the employment_rls administration arm once per statement (inert switch step).
 {idx:11160,when:1795495007760,tag:'7760_employment_admin_companies'},
 // Production 1 Dec 2026 — Reset Payroll Process removes the run's income-tax corrections (archived custody copy, scoped delete trigger, reset definer).
 {idx:11165,when:1795495007765,tag:'7765_payroll_reset_tax_corrections'},
 // Board 02b53b36 — Personnel shows a leaver's last-day job details (the display-day helper and eight readers replaced).
 {idx:11170,when:1795495007770,tag:'7770_personnel_leaver_display_day'},
 // Production 1 Dec 2026 (owner "Yes, extend it") — removing an employee from a processed run archives and removes that employee's income-tax corrections.
 {idx:11175,when:1795495007775,tag:'7775_payroll_removal_tax_corrections'},
 // Board 6a93d02e — a closed run keeps showing the payslip Import Payroll History adopted, as issued.
 {idx:11270,when:1795495007870,tag:'7870_payroll_history_closed_issued_artifact'},
 // Board 179689a3 — First-time login temporary password: the enrollment's awaiting-first-login mark, its definers and the invitation that withdraws an unused one.
 {idx:11300,when:1795495007900,tag:'7900_first_login_temporary_password'},
 // Release B fix D — the person_rls administration arm once per statement (inert switch step).
 {idx:11310,when:1795495007910,tag:'7910_person_admin_companies'},
 // Owner 2 December 2026 — company_organisation_mapping (tenant_id, company_id), online index route (2103).
 {idx:11320,when:1795495007920,tag:'7920_company_organisation_mapping_tenant_company'},
 // Boards 6cf6ad1c / efe64e48 / f156ce40 — Reward Desk Team Review: the CTRO override detail table and the People, successor and Activity readers.
 {idx:11350,when:1795495007950,tag:'7950_reward_desk_team_review'},
 // Boards ae15b9d4 + 08405a0f — Reward Desk Organisation & route and Eligibility & dates (new tables, no column on a populated table).
 {idx:11360,when:1795495007960,tag:'7960_reward_organisation_eligibility'},
 // Boards e19d105a / 112d05a0 / 5cbc73b6 — Reward Desk Data Centre and Matrices: two append-only tables, the cycle refresh kind and definers (no column on a populated table).
 {idx:11370,when:1795495007970,tag:'7970_reward_data_centre_matrices'},
 // Boards ce856fee + efe64e48 — Reward Desk Exemptions owner (new table, no column on a populated table) and the Rules read.
 {idx:11380,when:1795495007980,tag:'7980_reward_budget_exemption'},
 // Board 606b13aa — Reward Desk Off-Cycle: one mid-year set per company and cycle (insert trigger) and the remove-from-set definer.
 {idx:11390,when:1795495007990,tag:'7990_reward_midyear_set'},
 // Board f156ce40 — the Reward Desk v42 Role permissions rows (function replacements only, no column on a populated table).
 {idx:11400,when:1795495008000,tag:'8000_reward_role_grid_v42_rows'},
 // Boards 3d3b46d4 + 7662ab33 — Cycle readiness › Companies (new table, function replacements, no column on a populated table).
 {idx:11410,when:1795495008010,tag:'8010_reward_company_readiness'},
 // Board 7662ab33 — the guarded correction of one staging review (data only; a no-op without that review).
 {idx:11420,when:1795495008020,tag:'8020_reward_review_7662ab33_correction'},
 // ADR 0181 Audit Trail filter reads from the scope anchors (read switch step audit_filter_anchors, installed legacy).
 {idx:11440,when:1795495008040,tag:'8040_audit_filter_anchors'},
 // Approved Rewards items, 2 December 2026 — the shared full set-up rights predicate (coordinator), Review Plans
 // membership (347ff415), full set-up rights wiring and item removal (44c00a5d), Access › Users (5785648f, b47378d2),
 // one grant store (df0567ea), merit matrix versions (e87723c4), off-cycle configuration (c0085e6b).
 {idx:11450,when:1795495008050,tag:'8050_reward_full_config_admin'},
 {idx:11460,when:1795495008060,tag:'8060_reward_review_plan_members'},
 {idx:11470,when:1795495008070,tag:'8070_reward_full_config_rights'},
 {idx:11480,when:1795495008080,tag:'8080_reward_config_item_removal'},
 {idx:11490,when:1795495008090,tag:'8090_reward_access_whole_group_users'},
 {idx:11500,when:1795495008100,tag:'8100_reward_access_scope_grants'},
 // Board b47378d2: the separately run access backfill step (installs functions only).
 {idx:11510,when:1795495008110,tag:'8110_reward_access_backfill'},
 {idx:11520,when:1795495008120,tag:'8120_reward_group_grant_store'},
 {idx:11530,when:1795495008130,tag:'8130_reward_merit_matrix_versions'},
 {idx:11540,when:1795495008140,tag:'8140_reward_offcycle_configuration'},
 // Boards 43b22d5e + 63a82cd0 — withdrawn corrections leave the SQL before-image readers (function replacements only).
 {idx:11560,when:1795495008160,tag:'8160_movement_withdrawn_corrections'},
 // Board 3ce28eef — Organisation & route keeps companies and Business Units in sync (one cycle per reward year).
 {idx:11570,when:1795495008170,tag:'8170_reward_org_structure_sync'},
 // Board c0d8f827 — Cycle readiness reads the whole reward year (function replacements and one internal helper only).
 {idx:11590,when:1795495008190,tag:'8190_reward_cycle_readiness_year'},
 // Board 6c833a14 — Payroll Exclusion: one new table, its grants, row security and a per-statement policy helper.
 {idx:11610,when:1795495008210,tag:'8210_payroll_exclusion'},
 // Board bdaae643 — the Organization page owns each company's Business Unit (doer/checker change, Excel import, background re-tag).
 {idx:11630,when:1795495008230,tag:'8230_company_business_unit_owner'},
 // Boards 182c7136 + 88e26a6f — the Rewards nightly employee-data sync (second native system kind) and the reward year's data state.
 {idx:11670,when:1795495008270,tag:'8270_reward_year_data_sync'},
 // Boards 36a2e10b + a40dcebd — the Branch performance rating table and Data Centre's YER Branch (three tables, a bulk-job kind, readiness restated).
 {idx:11690,when:1795495008290,tag:'8290_reward_branch_ratings'},
 // Board 02e2e6f6 — the closed-run change log Unlock applies (one new table, append and consume only).
 {idx:11700,when:1795495008300,tag:'8300_payroll_closed_run_change'},
 // Board 6c833a14 follow-up — payroll_exclusion keeps SELECT, INSERT, UPDATE only (default-privilege DELETE revoked).
 {idx:11730,when:1795495008330,tag:'8330_payroll_exclusion_revoke_delete'},
 // Gate timeouts 5 Dec 2026 — the run register's native payslip filter plans the effective-snapshot owner once per statement (one function body).
 {idx:11770,when:1795495008370,tag:'8370_payroll_native_artifact_effective_inline'},
 // Boards 5932fc04 + 8144aa3b — IR / ER cases on one list, applied automatically in Team Review (one new table, one
 // nullable reward_entry column, the Group ER contact role, functions and a one-off backfill of Data check marks).
 {idx:11810,when:1795495008410,tag:'8410_reward_er_cases'},
 {idx:11830,when:1795495008430,tag:'8430_reward_review_cancel_restore'},
 // Board bdaae643 revision 2 — the Group structure page returns: the 2126 run functions regain their application grant,
 // 8230's Business Unit commands and readers lose theirs, behind a cutover fence (no waiting change, owed or running re-tag).
 {idx:11850,when:1795495008450,tag:'8450_group_structure_restore'},
 // Board 3a58ec92 — payroll cycles read only by their company's payroll administrators and, for their own payslips' cycles, by the employee (one policy, two definers).
 {idx:11870,when:1795495008470,tag:'8470_payroll_cycle_admin_read'},
 // 8 Dec 2026 — Rewards never takes a voided employment into a review or an IR / ER case (function bodies, one policy predicate).
 {idx:11890,when:1795495008490,tag:'8490_reward_voided_employment'},
 // 8 Dec 2026 — the other Rewards readers (lists, seats, grants, notices, checks) filter voided employments (function bodies, one policy predicate).
 {idx:11910,when:1795495008510,tag:'8510_reward_voided_employment_reads'},
 // Board 6035dd7a — Branch performance rating headcount from employee records (company, then YER Branch), one set-wise read.
 {idx:11990,when:1795495008590,tag:'8590_reward_branch_headcount'},
 // Board 87757bca — Group structure publication in the background (one owner-only table, a bulk-job kind, definers;
 // the 2126 run view and begin restated).
 {idx:12030,when:1795495008630,tag:'8630_group_structure_background_publish'},
 // 8 Dec 2026 — Rewards notice recipients: one blocked-login and still-employed rule; current-source grade join bound to the tenant (function bodies only).
 {idx:12070,when:1795495008670,tag:'8670_reward_recipient_rules'},
 // 8 Dec 2026 — the upload checker recipients use the same still-employed rule (function body; DBA prerequisite for the upload reader).
 {idx:12090,when:1795495008690,tag:'8690_reward_upload_checker_rule'},
 // Board a9cfdca9 — Security Center Role / User Groups delete guard (renumbered from 8530; two function bodies).
 {idx:12230,when:1795495008830,tag:'8830_access_role_group_delete_guard'},
 // Board 045cfc16 rev 2 — Activity shows the person's current grade beside a nomination (one function body).
 {idx:12250,when:1795495008850,tag:'8850_reward_activity_current_grade'},
 // Board fc1ce5ce — Rewards sync: route-before-GR nightly, catch-up, Refresh data requests, wider correction, last check, D01.
 {idx:12260,when:1795495008860,tag:'8860_reward_data_sync_route_requests'},
 // Board 27025296 — the Organisation & route Companies grid: one new table (company bonus structure), the grid save,
 // and the Organisation & route / readiness readers restated (no data change).
 {idx:12270,when:1795495008870,tag:'8870_reward_org_companies_grid'},
 // Board 0015f666 — the editable cycle timeline: one new table (timeline items), six nullable reward_calendar start
 // columns, the step order relaxed to a warning, the timeline definers (no data change).
 {idx:12280,when:1795495008880,tag:'8880_reward_cycle_timeline'},
 // Board 948d1662 — a quantity-priced overtime line (three nullable attendance_overtime_line columns and their CHECK).
 {idx:12310,when:1795495008910,tag:'8910_overtime_line_quantity'},
 // 8 Dec 2026 — Employee Status reads the recorded Confirmation Date only; the probation review population keeps its rule (function bodies).
 {idx:12320,when:1795495008920,tag:'8920_employment_status_confirmation'},
 // 8 Dec 2026 (5b6320fd) — Personnel All Employee Details as a background export (one job kind, a private parts table, two definers).
 {idx:12330,when:1795495008930,tag:'8930_personnel_details_export'},
 // 9 Dec 2026 (b390f05c) — why a login's account actions are unavailable: one read-only definer, no table.
 {idx:12340,when:1795495008940,tag:'8940_account_access_reasons'},
 // 14 Dec 2026 (7595a9c5) — the blank-means-Probation rule only for Group Join Dates from 1 Jan 2027 (function bodies, typed facts column).
 {idx:12350,when:1795495008950,tag:'8950_employment_status_join_cutover'},
 // 9 Dec 2026 (d2736b4c) — leave approval CC: template and request columns, the delivery queue and its relay functions.
 {idx:12370,when:1795495008970,tag:'8970_leave_approval_cc'},
 // 14 Dec 2026 (d2736b4c part 2) — leave type approval priority rules: two tables, the company retention guard (no data change).
 {idx:12390,when:1795495008990,tag:'8990_leave_approval_rules'},
 // Board 6b85f06a — Rewards access has one owner (Rewards grants only), carry-over confirmations and list reviews (two new tables,
 // a nullable reward_scope_grant cycle for company HR Admin (Rewards) rows, functions and a one-off carry-over list).
 {idx:12410,when:1795495009010,tag:'9010_reward_access_single_owner'},
 // 6b7f4edf (renumbered from 8790, 14 Dec 2026) — Alliance Bank file settings: one nullable jsonb column and its shape check.
 {idx:12430,when:1795495009030,tag:'9030_alliance_payment_settings'},
 // 14 Dec 2026 (5932fc04 rev 2) — Data Centre › Data sets without a running annual review: one read-only definer, no table.
 {idx:12470,when:1795495009070,tag:'9070_reward_data_sets_year'},
 // 14 Dec 2026 (189d139a) — budget sharing within a Business Unit: five private tables, definers, two restated readers.
 {idx:12510,when:1795495009110,tag:'9110_reward_budget_sharing'},
 // 14 Dec 2026 (a8305c22) — error records for Search Error ID: two owner-only tables and their definers.
 {idx:12550,when:1795495009150,tag:'9150_error_record'},
 // (Renumbered from 9050 and 9130, 14 Dec 2026.) Access-primitive sweep Part 1.1 — app.access_workforce_company's precomputed fast path behind the 7460 step
 // workforce_company_access, installed legacy (one control row; function bodies only; no data change).
 {idx:12570,when:1795495009170,tag:'9170_access_workforce_company_fast_path'},
 // 15 Dec 2026 (f9b437f4) — date first registered with PERKESO: one nullable date on employee_statutory_my.
 {idx:12610,when:1795495009210,tag:'9210_perkeso_first_registered'},
 // 15 Dec 2026 (access sweep Part 2, provisional number) Access sweep Part 2 — attendance task headers run each per-request reader only where the caller's facts can admit (one function body).
 {idx:12840,when:1795495009440,tag:'9440_attendance_headers_reader_gates'},
 // 15 Dec 2026 (access sweep Part 2, provisional number) Access sweep Part 2 — My Team subject set checks roles once per company; the boolean reads one subject (two function bodies).
 {idx:12850,when:1795495009450,tag:'9450_my_team_role_check_per_company'},
 // 15 Dec 2026 (access sweep Part 2, provisional number) Access sweep Part 2 — AI spend payroll admission checks each employer company once (one function body).
 {idx:12860,when:1795495009460,tag:'9460_spend_source_payroll_employer_once'},
 // 15 Dec 2026 — Contract list: per-case permission check only for superior and PBP candidate cases (function body only; no data change).
 {idx:12870,when:1795495009470,tag:'9470_contract_list_candidate_rows'},
 // 14 Dec 2026 (AI-native S6b, PROVISIONAL number) — whether a type's name is kept from the AI: one NOT NULL column on
 // each of four type tables, derived from each existing type's names; one private strict-setting table and two definers.
 {idx:12900,when:1795495009500,tag:'9500_ai_sensitive_type_mark'},
 // 14 Dec 2026 (AI-native rebuild S3, provisional 9510) — the AI change review record: three new forced-RLS tables with no
 // application grant, their definers and a retention tick (additive and dormant; no existing object changes).
 {idx:12910,when:1795495009510,tag:'9510_ai_change_review'},
 // 15 Dec 2026 (AI-native rebuild S4, provisional 9520) — named agents, agent mandates, the runner's run and step records,
 // the acting session, its event attribution and the person-only refusals (dormant: the release gate is off).
 {idx:12920,when:1795495009520,tag:'9520_ai_agent_runs'},
 // 15 Dec 2026 (AI-native follow-up, provisional 9530) — the AI control context's company scope checks each
 // navigation-visible employment once: one owner-only function body replaced in place (no table, policy or grant change).
 {idx:12930,when:1795495009530,tag:'9530_control_context_visible_check_once'},
 // 15 Dec 2026 (AI-native rebuild S7, provisional 9540, renumbered from 9530) — one Leave skill end to end: the agent run kind, the run's goal
 // (a new forced-RLS table with no application grant) and Today reader, ended-mandate triggers on teras_mandate and
 // ai_agent, one active agent mandate per grantor and agent, and the AI feature agent_skill_planning (five restated
 // functions, each with one addition).
 {idx:12940,when:1795495009540,tag:'9540_ai_agent_skill_runs'},
 // 15 Dec 2026 (6b7f4edf rev 2) — Alliance Excel bank files: nullable bytes and media type on bank_payment_export.
 {idx:12960,when:1795495009560,tag:'9560_bank_payment_export_bytes'},
 // 15 Dec 2026 (f9b437f4 revision 3) — "Malaysian Permanent Resident" for SOCSO and EIS: one defaulted boolean on
 // employee_statutory_my, its one-time backfill (EPF pr + non-Malaysian Nationality), and the ESS insert baseline.
 {idx:12980,when:1795495009580,tag:'9580_socso_eis_permanent_resident'},
 // 15 Dec 2026 (2e1666ba Part 3) — Event / Lifetime Quota leave cycle: 'event' admitted by the override CHECK, three
 // nullable quota columns on leave_type and a nullable event_date on leave_request (idx 13000: 12880-12990 are held
 // by reservations that land before it).
 {idx:13000,when:1795495009600,tag:'9600_leave_event_quota'},
 // 16 Dec 2026 (a76bbe93) — one Entitlement rounding setting: up-front leave types whose Entitlement rounding is unset
 // get their Rounding method copied into it (rounding_* untouched), behind a read-only guard that refuses when a type's
 // two rules would round its credited days differently (idx 13040: 13020 is held for 9620).
 {idx:13040,when:1795495009640,tag:'9640_leave_entitlement_rounding_one_setting'},
 // 16 Dec 2026 (access-primitive sweep Part 1.2, 9660, first allocated 9620) — app.is_admin_for, app.can_admin_payroll_for
 // and app.has_role_for keep the company-tree walk's answers in a capped per-transaction memo behind the 7460 step
 // admin_scope_memo, installed legacy: function bodies replaced in place (same attributes and grants), private copies of
 // the previous bodies, statement and row triggers on company, company_organisation_mapping and company_organisation_run
 // that move the tenant's organisation epoch, one control row, and the owner-only table admin_scope_serving (empty) with
 // its triggers on the 7460 tables; no existing table, key or data change.
 {idx:13060,when:1795495009660,tag:'9660_access_admin_scope_fast_path'},
 // 16 Dec 2026 (board 3c2cbc4e, 9680) — the authorised signatory's one shared owner: owner-only
 // app.statutory_signatory_officer, the payroll-admin-bounded projection app.statutory_signatory_officers (EXECUTE to
 // ai_hr_app), and app.ea_signatory restated on it (0698 predecessor pinned, same ACL); functions only, no table or data change.
 {idx:13080,when:1795495009680,tag:'9680_statutory_signatory_officer'},
 // 16 Dec 2026 (board a1412a3d, 9690) — one person per Employee ID: employment_employee_code_uq replaced by the exclusion
 // constraint employment_employee_code_person_ex plus a btree index; app.employee_code_claim gains p_same_person (default
 // NULL keeps every existing caller's answer); app.probation_form_import picks the newest period. No data change.
 {idx:13090,when:1795495009690,tag:'9690_employee_code_one_person'},
 // 16 Dec 2026 (0fa3eb53 step 1) — the first five-digit migration: the movement_check job may carry replaceHistory
 // ("Remove all existing Movement events before import"), one bulk_job_kind input_shape key, a one-row UPDATE.
 {idx:13400,when:1795495010000,tag:'10000_movement_check_replace_history'},
 // 17 Dec 2026 (access-primitive sweep Part 1.2 follow-up, 10010) — the admin_scope_memo step's mode installs the
 // bodies of app.is_admin_for, app.can_admin_payroll_for and app.has_role_for (off: the previous bodies; precomputed: the
 // previous SQL text with the memo's served path), through the owner-only app.admin_scope_install_bodies called by the
 // mode triggers; 9660's two PL/pgSQL workers dropped; the two invokers' _fast copies restated as SQL; the owner policies
 // of admin_scope_serving and company_organisation_source_epoch restated as a plain qual. No table, key or data change.
 {idx:13410,when:1795495010010,tag:'10010_access_admin_scope_mode_bodies'},
 // 17 Dec 2026 (2e1666ba rev 4) — Leave Cycle without "Company default": per tenant whose companies all share one
 // leave cycle, its leave types still on NULL take c2c (calendar) or a2a (anniversary); mixed tenants keep NULL. Data only.
 {idx:13420,when:1795495010020,tag:'10020_leave_type_cycle_from_company'},
 // 17 Dec 2026 (board 030d6d8d, 10030; index 13420 is 10020's, left free) — leave_type.category, NOT NULL with a
 // CHECK, placed for every existing type from its role and name (COMBINED_RELEASE_DERIVED_COLUMNS), a BEFORE INSERT
 // fill trigger, and the rule-version trigger skipping a change to the category alone.
 {idx:13430,when:1795495010030,tag:'10030_leave_type_category'},
 // 17 Dec 2026 (board 16282297, 10040) — entitlement tables own their selection: entitlement_eligibility_rule gains
 // selection_mode (NOT NULL DEFAULT 'criteria', so every existing rule reads 'criteria'; COMBINED_RELEASE_DEFAULT_COLUMNS)
 // and a unique (id, tenant_id) index, and the new entitlement_eligibility_member table holds a named rule's employees.
 {idx:13440,when:1795495010040,tag:'10040_entitlement_selection_members'},
 // 17 Dec 2026 (board 3da1419c stage 1, 10100) — Individual import stage timing and Stop Import: six nullable columns on
 // payroll_individual_import_job, the ready -> confirmed time trigger and the creator's bounded stop-request definer.
 {idx:13500,when:1795495010100,tag:'10100_individual_import_stop_timing'},
 // 17 Dec 2026 (board 8a648e1b, 10120) — the Preview Recalculation Log: one read-only definer listing tax-basis jobs of
 // the companies the caller may view (app.payroll_tax_basis_permission), the employee search's history part (replaces the
 // 7011 preload) and a partial bulk_job index through online_migration.index_or_defer (2103). No column.
 {idx:13520,when:1795495010120,tag:'10120_payroll_tax_basis_job_log'},
 // 17 Dec 2026 (board 773bab8f, 10130) — Support Tickets stage 1: six new tenant tables (ticket, counter, message, file,
 // history, staged upload), their grants and read rules, four owner functions. No existing table, policy or function changes.
 {idx:13530,when:1795495010130,tag:'10130_support_tickets'},
 // 18 Dec 2026 (board 60c7dca0, 10140) — Leave Request on Behalf / Approve on Behalf: nullable submitter and acting-mode
 // columns on leave_request and leave_approval_step (COMBINED_RELEASE_NULL_COLUMNS), app.approval_history_page redefined
 // with the same signature, and the owner-only-rows definer app.own_leave_request_acting.
 {idx:13540,when:1795495010140,tag:'10140_leave_on_behalf'},
 // 18 Dec 2026 (board 132ddc4b, 10150) — "Answer support tickets": one company-scoped capability, granted to every active
 // System administrator and HR administrator group (no revision, no event, as 5773), access_install_defaults restated
 // with it in the HR list, two desk-scope definers and the Support Tickets desk read rules rewritten onto them.
 {idx:13550,when:1795495010150,tag:'10150_support_ticket_answer_access'},
 // 18 Dec 2026 (board f092b402, 10160) — Support ticket emails, opt-in: the support_tickets email category (policy check and
 // app.notification_email_enqueue restated with it; no policy row), the Ticket-ID-only message in app.private_workflow_mail,
 // and the Assistant preference completion check (app.assistant_module_action_review_complete) restated with the category.
 {idx:13560,when:1795495010160,tag:'10160_support_ticket_email'},
 // 18 Dec 2026 (board 0a9934e0 stage 1, 10170) — leave_type.min_days_per_application: one nullable column with a CHECK
 // (NULL, or a positive multiple of 0.5); NULL (no minimum) on every existing leave type.
 {idx:13570,when:1795495010170,tag:'10170_leave_type_min_days_per_application'},
 // 18 Dec 2026 (board 6e7d2d2f stage 1, 10180) — Payroll Transaction Submission for non-HR users: eight new tables
 // (row security and grants), the submitter and reviewer company-set definers, the submitter employee lookup, the
 // reference counter, the notice recipients, three edit guards, the 9520 agent-acting refusal on the submission and
 // its action log, and the payroll-txn-submission-transfer bulk_job_kind row. Additive only.
 {idx:13580,when:1795495010180,tag:'10180_payroll_txn_submission'},
 // 18 Dec 2026 (board f03e1456, 10190) — Leave Settings > Leave Reasons: the new leave_reason table (tenant read, admin
 // write, no delete) and leave_request.leave_reason_id, nullable with a composite (id, tenant) key; NULL on every
 // existing application (COMBINED_RELEASE_NULL_COLUMNS). No backfill.
 {idx:13590,when:1795495010190,tag:'10190_leave_reason'},
 // 18 Dec 2026 (board 383bf151, 10200) — Attendance Breakdown "All employees" export: one bulk job kind, one private parts
 // table (RLS on, no application grant) and its store/read definers. No column on any existing table.
 {idx:13600,when:1795495010200,tag:'10200_attendance_breakdown_export'},
 // 19 Dec 2026 (board 6e7d2d2f owner answers, 10210) — the company's Transaction Submission cut-off day (one new
 // table, row security and grants), late/cut-off/import-job/purged columns on the submission, possible-duplicate columns
 // and an employment index on its rows, the duplicates definer, the three edit guards restated (owner retention purge,
 // late marks) and the payroll_txn_submission_import bulk_job_kind row. Additive only.
 {idx:13610,when:1795495010210,tag:'10210_payroll_txn_submission_answers'},
 // 19 Dec 2026 (board 0c726f32, 10220) — System Configuration > Holiday, load the published Malaysia public holiday
 // calendar: the holiday_pack_load bulk_job_kind row only. Additive; no table, column, function or grant.
 {idx:13620,when:1795495010220,tag:'10220_holiday_pack_load'},
 // 20 Dec 2026 (board 2f9fa1de stage 1, 10230) — System Configuration > Holiday, one holiday for several states: the
 // nullable holiday.holiday_set_id and its (tenant, set) index; state rows sharing tenant, country, date, name, type and
 // scope are backfilled into one set (re-queue trigger held for the backfill). Additive; no grant, policy or function.
 {idx:13630,when:1795495010230,tag:'10230_holiday_set'},
 // 20 Dec 2026 (access-primitive sweep Part 1.3, 10240) — app.information_payslip_documents reads the payroll history state once per statement. Function body only.
 {idx:13640,when:1795495010240,tag:'10240_information_documents_history_set'},
 // 20 Dec 2026 (access sweep Part 1.2 follow-up, 10250) — a multi-row INSERT into assignment records its Group structure
 // tags with one INSERT in a statement trigger; single-row writes, updates and Contract posting keep the row route. Two new
 // private functions, one restated trigger function, three triggers on assignment. No table, column, grant or row change.
 {idx:13650,when:1795495010250,tag:'10250_import_tag_set'},
 // 20 Dec 2026 (AI-native phase 0 follow-ups, 10260) — app.leave_approval_cc_enqueue names the AI helper that acted. Function body only.
 {idx:13660,when:1795495010260,tag:'10260_leave_cc_names_helper'},
 // 20 Dec 2026 (AI-native P1-6, 10270) — ai_team_setting and ai_team_member: an AI Centre team's autonomy choice and its people. Additive.
 {idx:13670,when:1795495010270,tag:'10270_ai_team_settings'},
 // 21 Dec 2026 (AI-native P1-7, 10280) — the team efficiency page: the Workforce insights permission, ai_team_standard_time and app.ai_team_efficiency. Additive.
 {idx:13680,when:1795495010280,tag:'10280_ai_team_efficiency'},
 // 21 Dec 2026 (board b19e17cd stage 1, 10300) — leave_request.half_day_edge, nullable with two CHECKs (the values, and full-day
 // rows only); NULL on every existing application (COMBINED_RELEASE_NULL_COLUMNS). No backfill, grant or policy.
 {idx:13700,when:1795495010300,tag:'10300_leave_half_day_edge'},
 // 21 Dec 2026 (board 29246f3d stage 2, 10310) — toil_policy.expiry_basis, a new enum column NOT NULL DEFAULT 'approval_date'; no backfill.
 {idx:13710,when:1795495010310,tag:'10310_toil_expiry_basis'},
 // 21 Dec 2026 (board 66b9acc6 stage 2, 10320) — System Configuration > Holiday Groups: every group's current calendar is
 // written in as its ticks per loaded year (one INSERT … SELECT … ON CONFLICT DO NOTHING, replacement_holiday_dirty held
 // for the insert as 10230 did). Data only: no table, column, grant, policy or trigger definition change.
 {idx:13720,when:1795495010320,tag:'10320_holiday_group_year_ticks'},
 // 21 Dec 2026 (7ee0135e Stage 2, 10330) — benefit_period_snapshot: the entitlement tables a Job Grade period had as it ended. Additive.
 {idx:13730,when:1795495010330,tag:'10330_benefit_period_snapshot'},
 // 21 Dec 2026 (board 3eb2a3f8, 10340, PROVISIONAL) — sequential approval by approver source: resolve_v4, v3_outstanding and v3_completed bodies only. No table, column or company/tenant key.
 {idx:13740,when:1795495010340,tag:'10340_attendance_sequential_sources'},
 // 21 Dec 2026 (board 0bf0b3f9 D3, 10360, PROVISIONAL) — person_rls / employee_statutory_my_rls: a company-scoped HR administrator reads only the people of companies they administer (and employment-less persons); app.employed_person_ids.
 {idx:13760,when:1795495010360,tag:'10360_person_statutory_admin_scope'},
 // 21 Dec 2026 (board a32e894e Stages 2-3, 10370, allocated by the release coordinator 22 Dec 2026) — entitlement_template gains its own carry forward (seven nullable columns, CHECKs NOT VALID then validated, seeded set-based from each leave type's current setting); leave_type gains the carry switch and the unpaid-leave pay item (four nullable columns, all NULL; FK to pay_component ON DELETE SET NULL). No table, grant or policy change.
 {idx:13770,when:1795495010370,tag:'10370_entitlement_table_carry_and_unpaid_pay_item'},
 // 22 Dec 2026 (board 0bf0b3f9 follow-up, 10380, PROVISIONAL; after 10360 and a32e894e's 10370) — the other admin-only and person/employment rules (TP3, TP1, family, contacts, photo, overtime members, result history, PII keys) and the WITH CHECK of person_rls / employee_statutory_my_rls follow the HR administrator's companies.
 {idx:13780,when:1795495010380,tag:'10380_admin_scope_followup'},
 // 22 Dec 2026 (board 0bf0b3f9, owner "Narrow them (b)", 10390, PROVISIONAL; after 10380) — domain_event_read: a company-scoped HR administrator no longer reads events about other companies' employees; the 8040 Audit Trail anchors re-pinned; app.catalogue_codes_in_history for the termination-reason / movement-type delete checks.
 {idx:13790,when:1795495010390,tag:'10390_domain_event_admin_scope'},
 // 22 Dec 2026 (10400, PROVISIONAL) — a fully reverted payroll history import returns the employee to their AIHR run: owner-only app.payroll_history_native_return, one revision trigger, two history filter bodies. No company/tenant key.
 {idx:13800,when:1795495010400,tag:'10400_payroll_history_revert_returns_to_run'},
 // 22 Dec 2026 (board b19e17cd revision 2, 10410, PROVISIONAL) — leave_request_half_day_edge_check also admits 'both' (dropped and re-added in one statement, then validated). No table, column, data or company/tenant key.
 {idx:13810,when:1795495010410,tag:'10410_leave_half_day_both_edges'},
 // 22 Dec 2026 (named leave approvers outside the reporting line, 10420) — app.leave_decision_window (owner only), its functions and readers, nine lookup indexes, and two restated functions (the 5144 window hook, 7290's history events). No company/tenant key, no data.
 {idx:13820,when:1795495010420,tag:'10420_leave_approver_turn_access'},
 // 22 Dec 2026 (a stand-in's final leave decision and cancellations, 10430) — four functions (one granted to the application) and two restated 10420 readers. No policy, table, index, data or company/tenant key.
 {idx:13830,when:1795495010430,tag:'10430_leave_stand_in_final_decision'},
 // 22 Dec 2026 (board 94b2edd0, 10440, PROVISIONAL) — overtime rules from Overtime Patterns: version-2 group settings, day-type aware equal priorities, the switch-over check and the switch. Six new tables, four restated guards, one evidence check.
 {idx:13840,when:1795495010440,tag:'10440_overtime_rules_switch'},
 // 22 Dec 2026 (board cd72cebb Stage 2, 10460, PROVISIONAL) — shift_auto_overtime (append-only Auto Pre-Planned Overtime setting per shift) and attendance_correction.auto_preplanned_shift_id with one live auto plan per employee and date; attendance_correction_one_pending_uq is recreated for requests a person files, beside a new one for overtime requests.
 {idx:13860,when:1795495010460,tag:'10460_shift_auto_overtime'},
 // 22 Dec 2026 (board cd72cebb Stage 1, 10470, PROVISIONAL) — shift_ot_window.retired_from, the stored check before it is set (five tables, three trigger functions, one bulk_job_kind row) and the two own-schedule reads returning it. Additive.
 {idx:13870,when:1795495010470,tag:'10470_shift_ot_window_retirement'},
 // 22 Dec 2026 (board 6e7d2d2f revision 2 stage 1, 10480, PROVISIONAL) — Transaction Submission configurations: four new tables with row security and grants, payroll_txn_submitter_grant.config_id (backfilled from each grant's own company and Pay Items, then NOT NULL), payroll_txn_submission.payroll_cycle_id (NULL), definers and restated guards.
 {idx:13880,when:1795495010480,tag:'10480_payroll_txn_submission_config'},
 // 22 Dec 2026 (board 6e7d2d2f revision 2 stage 2, 10490, PROVISIONAL) — Transaction Submission check before transfer: two new tables with row security and grants, status transfer_failed and three history actions, payroll_txn_submission.rest_closed_at and three payroll_txn_submission_line columns (NULL), one bulk_job_kind row, one definer and restated guards.
 {idx:13890,when:1795495010490,tag:'10490_payroll_txn_submission_transfer_check'},
 // 22 Dec 2026 (AI-native P4-3, 10500) — ai_own_team: a customer's own teams, built by a group administrator from AI Centre's loops. Additive.
 {idx:13900,when:1795495010500,tag:'10500_ai_own_teams'},
 // 22 Dec 2026 (AI-native P4-4, 10510) — ai_own_team.asks: a team's saved asks (an instruction and read tools), validated jsonb with a lock_timeout. Additive.
 {idx:13910,when:1795495010510,tag:'10510_ai_own_team_saved_asks'},
 // 23 Dec 2026 (AI-native P3-5 follow-up, 10520) — joiner cases follow each person's companies: ten policies and five functions restated, two policies dropped, two functions added. No table or data.
 {idx:13920,when:1795495010520,tag:'10520_joiner_case_company_scope'},
 // 23 Dec 2026 (board 0fad018e, 10530) — leave_shared_group.description, nullable text: what a shared leave group is for. NULL on every existing group. No policy, grant, index or data.
 {idx:13930,when:1795495010530,tag:'10530_leave_shared_group_description'},
 // 23 Dec 2026 (board a32e894e, the delete rule of a leave type, 10540) — two administrator-only answers (functions), a restrictive DELETE rule on leave_type, and a DELETE rule, grant and deferred guard on leave_approval_rule. No table, column, index, data or company/tenant key.
 {idx:13940,when:1795495010540,tag:'10540_leave_type_delete_rule'},
 // 23 Dec 2026 (board cc6006e7 protection fix, 10550, PROVISIONAL) — one definer reader, app.first_schedule_standing: whether the overtime law protects an employee, in one word and never an amount. No table, policy, index, data or company/tenant key.
 {idx:13950,when:1795495010550,tag:'10550_replacement_credit_protection_check'},
 // 23 Dec 2026 (board 07fa93d7 stage 2, 10560) — app.my_tp3_save_draft restated: an employee's own TP3 draft names the form of its assessment year (tp3-2026 up to that year). No table, policy, grant, trigger or data.
 {idx:13960,when:1795495010560,tag:'10560_my_tp3_form_by_year'},
 // 23 Dec 2026 (board cc6006e7 stage 1, 10570, PROVISIONAL) — toil_policy gains request_selection_mode and request_criteria (NULL on every existing row, a CHECK and a unique (id, tenant_id) index) and the new toil_request_member table holds a policy's ticked employees (tenant-keyed through the policy and employment). No company key, no backfill.
 {idx:13970,when:1795495010570,tag:'10570_replacement_request_selection'},
 // 23 Dec 2026 (board c507f512 stage 2, 10580, PROVISIONAL) — leave_request.resubmitted_from_id (NULL on every existing row): the rejected or cancelled application a resubmission was made from. A unique index on the row's own (tenant, employment, id) key, a composite self key on it, a partial unique index (one resubmission per application), one trigger that keeps the link, and app.leave_requests_waiting_outside with one more returned field (dropped and created again).
 {idx:13980,when:1795495010580,tag:'10580_leave_resubmission'},
 // 23 Dec 2026 (board cc6006e7 stage 3, 10590, PROVISIONAL) — toil_expiry_unit gains 'fixed_date'; toil_policy gains expiry_fixed_month and expiry_fixed_day and toil_accrual gains expiry_rule (all NULL on every existing row, one CHECK each); one owner-only insert trigger function. No company/tenant key, no policy, no backfill.
 {idx:13990,when:1795495010590,tag:'10590_replacement_credit_fixed_expiry'},
 // 23 Dec 2026 (board 85115f2d, 10630, PROVISIONAL) — hiring_default_template: Hiring Default Templates per company or for all companies (forced row security, grants, a validated company/tenant key), and employee_draft_hiring_template, one row for a draft that a template filled in (its rows follow the draft). employee_draft itself gets no column. No backfill.
 {idx:14030,when:1795495010630,tag:'10630_hiring_default_template'},
 // 23 Dec 2026 (board 9f7e15ef stage 2, 10640, PROVISIONAL) — overtime_application (one row per Self Overtime application of up to 14 dates, append-only, tenant and employment keyed) and a nullable overtime_application_id on attendance_correction and attendance_correction_attachment (NULL on every existing row, composite foreign keys); one read-only function, app.overtime_closed_pay_months.
 {idx:14040,when:1795495010640,tag:'10640_overtime_application'},
 // 24 Dec 2026 (who may delete a row, 10650) — one restrictive DELETE rule for the application role on each of 65 set-up, employee and payroll tables. No table, column, index, grant, function or data.
 {idx:14050,when:1795495010650,tag:'10650_delete_admin_rules'},
 // 23 Dec 2026 (board 4972accf, 10660) — API Builder stage 1: three permissions held by nobody, eight tables, the secret definers and a job kind. Additive.
 {idx:14060,when:1795495010660,tag:'10660_api_builder'},
 // 24 Dec 2026 (board b3a88b4c, 10670, PROVISIONAL) — leave_type.follow_replacement_credit (NOT NULL DEFAULT false, so every existing type reads false) and one CHECK: true only on a Replacement Leave type. No backfill, grant, policy, function or index.
 {idx:14070,when:1795495010670,tag:'10670_leave_type_follow_replacement_credit'},
 // 24 Dec 2026 (board 8753bcbc, 10680, PROVISIONAL) — the movement_check job may carry historicalRecords (one bulk_job_kind input_shape key, a one-row UPDATE), and app.movement_history_pay_evidence also accepts the pay of a historical record (an ALTER POLICY of its insert rule). No table, column or grant.
 {idx:14080,when:1795495010680,tag:'10680_movement_historical_records'},
 // 24 Dec 2026 (board aa66fa72 stage 1, 10690, PROVISIONAL) — Transaction Submission, one configuration: its employees, cut-off day and what happens after it (payroll_txn_submission_config), the configuration of a submission (payroll_txn_submission.config_id, NULL where an older one must choose), one database rule for who may be entered, restated guards; configurations split by their companies so that every login keeps exactly its company and Pay Item pairs.
 {idx:14090,when:1795495010690,tag:'10690_payroll_txn_submission_one_config'},
 // 26 Dec 2026 (board 7ee0135e revision 3 stage 1, 10700, PROVISIONAL) — employment_leave_benefit_date: the day an employee's leave starts to follow their current Job Grade. One new table, two indexes, its policies and grants (no DELETE). Additive.
 {idx:14100,when:1795495010700,tag:'10700_leave_benefit_date'},
 // 27 Dec 2026 (PR 718, 10710, PROVISIONAL) — Performance Core: four new tables (onehr_kpi_line, onehr_kpi_plan, onehr_kpi_correction, onehr_result_history), two functions, their policies and grants (no DELETE). Additive.
 {idx:14110,when:1795495010710,tag:'10710_performance_core_record'},
 // 28 Dec 2026 (board c464e05a, 10760, PROVISIONAL) — Transaction Submission: HR chooses the payroll cycle. payroll_txn_submission.cycle_pending (NOT NULL DEFAULT false, so every existing submission keeps its cycle), payroll_txn_submission_action.cycle_name and the action cycle_chosen, which a submitter neither reads nor writes (two ALTER POLICY), and the restated submission guard. No table, key, index, grant, backfill or data script.
 {idx:14160,when:1795495010760,tag:'10760_payroll_txn_submission_cycle_by_hr'},
 // 28 Dec 2026 (board af21d85f stage 1, 10770, PROVISIONAL) — app.movement_replace_postings(uuid): the waiting and applied Personnel Postings of one employment (source, type, status, movement id) for HR who holds workforce.maintain for it. One definer function and its grant. No table, column, policy or data change.
 {idx:14170,when:1795495010770,tag:'10770_movement_replace_postings'},
 // 28 Dec 2026 (board b0cdd1da stage 1, 10780, PROVISIONAL) — OT Claimable Condition: overtime_claim_template, its versions and their salary range, and overtime_claim_decision, with their rules, guards and readers. Additive.
 {idx:14180,when:1795495010780,tag:'10780_overtime_claim_condition'},
 // 28 Dec 2026 (board 55958aa0, 10800, PROVISIONAL) — API Builder for administrators: the three API Builder permissions for every customer's System and HR Administrators roles (all companies), one system event and a new revision per customer, and app.access_install_defaults restated to give them to both roles. No table change.
 {idx:14200,when:1795495010800,tag:'10800_api_builder_administrator_access'},
 // 28 Dec 2026 (board 52307561, 10810, PROVISIONAL) — the leave benefit date may be any date: employment_leave_benefit_date loses the CHECK that the date is not before the grade, grade_id and kept_grade_id may be null, and one CHECK keeps an earlier grade from standing without the current one. No row, policy, grant or index change.
 {idx:14210,when:1795495010810,tag:'10810_leave_benefit_date_any_date'},
 // 28 Dec 2026 (board d5444f97, 10820, PROVISIONAL) — leave_type.encashment_pay_item_id, overtaken_pay_item_id and negative_pay_item_id: the pay items HR names for leave when an employee resigns (nullable, ON DELETE SET NULL, NULL on every existing type). No backfill, grant, policy, function, trigger or index.
 {idx:14220,when:1795495010820,tag:'10820_leave_resignation_pay_items'},
 // 28 Dec 2026 (board bf9cab9e stage 1, 10830, PROVISIONAL) — leave approval by a superior up to the fifth level: app.leave_superior_kinds, app.leave_superiors and app.leave_superior_reach, the three functions that named the second level (0472, 10420, 10430) replaced with the same signatures and grants, and two partial indexes on the waiting steps. No table or rule change.
 {idx:14230,when:1795495010830,tag:'10830_leave_superior_levels'},
 // 28 Dec 2026 (board 40efe4ea, 10840, PROVISIONAL) — Application Status: app.leave_request_approver_names(uuid[]), the name and Employee ID of the people a leave request waits for or was decided by, for HR of the employee's company. Superiors above the first level come from 10830's app.leave_superiors, which it checks for. One definer function and its grant. No table, column, policy or data change.
 {idx:14240,when:1795495010840,tag:'10840_leave_approver_names'},
 // 28 Dec 2026 (board c3d7050f, 10850, PROVISIONAL) — a full day on a half-day shift may cost a full day, per leave type: leave_type.half_shift_full_deduction (not null, default false) and leave_request.half_shift_full_deduction (null allowed, the rule an application was charged under). No row, policy, grant, function or index changes.
 {idx:14250,when:1795495010850,tag:'10850_leave_half_shift_full_deduction'},
 // 28 Dec 2026 (board 790f6fbc, 10860, PROVISIONAL) — Generate Entitlement Until Month: leave_generation_run.until_month (1 to 12), leave_generation_run_item.earning_method and earned_days, all NULL on every row that predates it, and two optional keys in the leave_generation job's input shape.
 {idx:14260,when:1795495010860,tag:'10860_leave_generation_until_month'},
 // 28 Dec 2026 (board 4ba2e127, 10870, PROVISIONAL) — the approvers shown on the leave form: app.leave_submission_approvers(uuid,uuid[]), the name, Employee ID and position title of an employee's own approvers, for the employee and for somebody who may apply on their behalf. One definer function and its grant. No table, column, policy or data change.
 {idx:14270,when:1795495010870,tag:'10870_leave_submission_approvers'},
 // 28 Dec 2026 (board ba72bef2, 10880, PROVISIONAL) — a leave type may choose its own approval workflow: leave_type.approval_template_id (null allowed), a foreign key that names the tenant with the workflow, and the unique key (tenant_id, id) it needs on leave_approval_template. No row, policy, grant, function or trigger change.
 {idx:14280,when:1795495010880,tag:'10880_leave_type_approval_workflow'},
 // 28 Dec 2026 (board 9f9e4adb, 10890, PROVISIONAL) — Late In, Early Out and Absent payroll deductions from attendance: attendance_deduction_revision (dated, append only) and payroll_attendance_deduction_day (the dates behind a payroll line), one unique index on payroll_individual_txn (deferred on a large table), and the dates a leave decision reads. Nothing is switched on. Additive.
 {idx:14290,when:1795495010890,tag:'10890_attendance_payroll_deduction'},
 // 28 Dec 2026 (board ea12f4c1, 10910, PROVISIONAL) — Entitlement Type: leave_type.entitlement_type (not null, default 'balance', 'balance' or 'none'), and 'none' on a leave type whose every day is already unpaid leave for everybody (unpaid, unpaid leave allowed, no table, no balance, no source or borrower). No policy, grant, function or index changes.
 {idx:14310,when:1795495010910,tag:'10910_leave_entitlement_type'},
 // 29 Dec 2026 (board bf9cab9e stage 2, 10920, PROVISIONAL) — a leave level may ask everyone at once: level_index and open_together (null allowed) on leave_approval_step and leave_cancellation_step, app.leave_open_steps(uuid) and app.leave_cancellation_open_steps(uuid) with the caller's own rights, and seven functions that read the open steps instead of the lowest one. No row, policy, table grant, index or trigger change.
 {idx:14320,when:1795495010920,tag:'10920_leave_approval_levels_together'},
 // 28 Dec 2026 (board df384f3d, 10930, PROVISIONAL) — which leave reasons employees can choose for a leave type: leave_type.reason_shown (not null, default true), the unique key (id, tenant_id) on leave_type, and the new leave_type_reason table (tenant read, admin add and remove, no update), whose two keys name the tenant; a deleted leave type takes its ticks with it (ON DELETE CASCADE). No company key, no row changed.
 {idx:14330,when:1795495010930,tag:'10930_leave_type_reason'},
 // 29 Dec 2026 (board 54667f1a part 1, 10940, PROVISIONAL) — when HR last moved a leave type between days given up front and days earned over the year: leave_type.earning_changed_at (null allowed, no backfill). No row, policy, grant, function, trigger or index change.
 {idx:14340,when:1795495010940,tag:'10940_leave_earning_changed_at'},
 // 29 Dec 2026 (board 54667f1a, 10950, PROVISIONAL) — the minimum days per application decides the durations of a leave type: a value conversion of leave_type.min_days_per_application (1, 0.5 or none, from durations) and of an override rule that changed nothing. No table, column, key, policy, grant, function or trigger change.
 {idx:14350,when:1795495010950,tag:'10950_leave_minimum_decides_durations'},
 // 29 Dec 2026 (board 59c30760, 11050, PROVISIONAL) — Auto Email Address Generator: work_email_template and work_email_template_company (a template for all companies or for named ones, one active for each), work_email_setting (the switch, absent = off), app.work_email_shared_templates(uuid[]) for their rules, app.work_emails_taken(text[],uuid,uuid), which answers with taken addresses only, and two plain indexes on person and employee_draft (deferred on a large table). Nothing is switched on. Additive.
 {idx:14450,when:1795495011050,tag:'11050_work_email_generator'},
 // 29 Dec 2026 (board 86f2a191, 11060, PROVISIONAL) — the leave approval workflows are one ordered list: code, priority, all_companies and eligibility on leave_approval_template, the tables leave_approval_template_company, leave_approval_workflow_order and leave_workflow_use, restrictive write rules on the template by company, and app.leave_submission_approvers also names the people of a workflow of the order. An account without assignments and rules gets its order; every other account keeps its lookups. Additive.
 {idx:14460,when:1795495011060,tag:'11060_leave_workflow_order'},
 // 29 Dec 2026 (board a90db304, 11070, PROVISIONAL) — one list of manual and automatic Generate Entitlement runs: how a run was started and how it ended on leave_generation_run (constant defaults 'manual' and 'completed', the rest NULL), leave_generation_run_item.failure_reason and leave_ledger.generation_run_id (NULL on every row that predates it), one unique index on the hour of an automatic run and one partial index on the ledger (deferred on a large table). No policy, grant, function or trigger change.
 {idx:14470,when:1795495011070,tag:'11070_leave_generation_execution_records'},
 // 29 Dec 2026 (board dea9ee30, 11080, PROVISIONAL) — the automatic entitlement schedule of a leave type: the new leave_type_schedule table (tenant read, admin write), one row for each leave type HR has saved a schedule for. No row is written: every leave type starts without a schedule and nothing is switched on. No existing row, policy, grant, function or trigger changes.
 {idx:14480,when:1795495011080,tag:'11080_leave_type_schedule'},
 // 30 Dec 2026 (board 8c6b510b, 11090, PROVISIONAL) — Approve on Behalf decides leave cancellations too: acting_mode, on_behalf_of_employment_id and decided_by_user_id on leave_cancellation_step, and the same three facts of the final decision on leave_cancellation_request (null allowed, a CHECK on the four modes of 10140). No row, policy, grant, function or trigger change.
 {idx:14490,when:1795495011090,tag:'11090_leave_cancellation_on_behalf'},
 // 31 Dec 2026 (board 1d8bcf8e, 11130, PROVISIONAL) — attendance_workflow_request_waiting_idx: the attendance requests still waiting, by company, for Approve On Behalf. And the rule on the visible people, asked first by a transaction that reads many requests (zz_attendance_visible_first): nobody reads anything new, and no row, grant or function changes.
 {idx:14530,when:1795495011130,tag:'11130_attendance_requests_waiting'},
 // 31 Dec 2026 (board df384f3d, 11140, PROVISIONAL) — the Reason field of a leave type is Required or Optional: a type stored as Not shown becomes Optional (leave_type.reason_shown true), and reasons ticked for a type that did not read them are removed, with one system leave-type.updated event for each such type. A baseline from before 10930 has neither, so nothing of it changes. No table, column, policy, grant or function changes.
 {idx:14540,when:1795495011140,tag:'11140_leave_reason_two_settings'},
 // 31 Dec 2026 (board 1472380d, 11150, PROVISIONAL) — the employees HR took out of an entitlement table, from a day on: the new entitlement_eligibility_exclusion table (tenant read, admin add and remove, no update). 11090 to 11140 belong to other items. No row is written, so every employee keeps the table they had. No existing row, policy, grant, function or trigger changes.
 {idx:14550,when:1795495011150,tag:'11150_entitlement_selection_exclusions'},
 // 31 Dec 2026 (board 470dbc9d, 11160, PROVISIONAL) — Generate Entitlement for the employees in the entitlement tables: leave_generation_run.target_mode also takes 'tables' (its CHECK is replaced), and leave_generation_run_item.reason_detail, nullable, keeps what stands behind the outcome no_entitlement. No row is written or changed; no policy, grant, function, trigger or index changes.
 {idx:14560,when:1795495011160,tag:'11160_leave_generation_tables_run'},
 // 31 Dec 2026 (board 80f9d462, 11170, PROVISIONAL) — who gets only a part of the year's leave: the new append-only leave_type_proration_rule table (tenant read, admin add), one row for each leave type from the day after the migration, two triggers on leave_type that write a row for a new type and for a change of the Leave Cycle, employment.end_recorded_at (null on every existing row) with two triggers, and the movement undo's capture triggers on leave_ledger and leave_entitlement_recalc_audit. No ledger row is read or written.
 {idx:14570,when:1795495011170,tag:'11170_leave_type_proration_rule'},
 // 31 Dec 2026 (board 274894d1, 11180, PROVISIONAL) — one replacement public holiday rule for every company: replacement_holiday_policy.company_id may be empty and follows_organisation is new, the check queue gets reconciled_at and individual, an administrator reads the organisation's version, the owner reads the cases first, five read-only functions, two replaced trigger functions and one bulk_job_kind row. No row is written or changed: no rule is saved and nothing is assigned.
 {idx:14580,when:1795495011180,tag:'11180_replacement_holiday_organisation_rule'},
 // 29 Dec 2026 (Performance Year-End, 12010, PROVISIONAL) — Year-End results release: 21 new tables (who takes part, who is released, what was pinned), one function, their policies and grants. Additive.
 {idx:15410,when:1795495012010,tag:'12010_onehr_yearend_release'},
 // 29 Dec 2026 (Performance Year-End, 12020, PROVISIONAL) — Year-End calculation inputs: 35 new tables the application only reads, their policies and grants. Additive.
 {idx:15420,when:1795495012020,tag:'12020_onehr_yearend_inputs'},
 // 29 Dec 2026 (Performance Year-End, 12030, PROVISIONAL) — Year-End re-pin queue: one new table the application cannot read or write, four functions. The login that drains it is the DBA's to create. Additive.
 {idx:15430,when:1795495012030,tag:'12030_onehr_yearend_repin_queue'},
 // 29 Dec 2026 (Performance Year-End, 12040, PROVISIONAL) — Year-End released talent status: one function, no table. Additive.
 {idx:15440,when:1795495012040,tag:'12040_onehr_yearend_released_talent'},
 // 29 Dec 2026 (Performance Year-End, 12050, PROVISIONAL) — the AI agent guard on the Year-End KPI approvals: one trigger, no table. Additive.
 {idx:15450,when:1795495012050,tag:'12050_onehr_yearend_kpi_approval_guard'},
 // 29 Dec 2026: OneHR people link, 12060, PROVISIONAL: one function, app.onehr_seat_people(). No table or policy. Additive.
 {idx:15460,when:1795495012060,tag:'12060_onehr_seat_people'},
 // 29 Dec 2026: OneHR people link, 12070, PROVISIONAL: the same function, closed while Performance is off and to a pending or voided holder.
 {idx:15470,when:1795495012070,tag:'12070_onehr_seat_people_module_and_holder'},
 // 29 Dec 2026: OneHR people link, 12080, PROVISIONAL: a current Group Chief reads their own calibration group and its members. Two SELECT policies.
 {idx:15480,when:1795495012080,tag:'12080_onehr_group_chief_group_read'},
// 29 Dec 2026 (Performance Year-End, 12090, PROVISIONAL) — the line manager's competency review guard: one trigger, no table. Additive.
 {idx:15490,when:1795495012090,tag:'12090_onehr_competency_manager_guard'},
// 30 Dec 2026 (Performance Year-End, 12100, PROVISIONAL) — who a review belongs to and who reviews it: one trigger, no table. Additive.
 {idx:15500,when:1795495012100,tag:'12100_onehr_review_reviewer_guard'},
 // 29 Dec 2026 (360, 12110, PROVISIONAL) — a 360 rater's name beside an answer is the super admin's alone: the panel policies and its reader functions, no table. Additive.
 {idx:15510,when:1795495012110,tag:'12110_onehr_panel_rater_anonymity'},
 // 29 Dec 2026 (360, 12120, PROVISIONAL) — a 360 card starts blank and stays its rater's until submitted: the panel policies and two readers, no table. Additive.
 {idx:15520,when:1795495012120,tag:'12120_onehr_panel_blank_insert_private_draft'},
 // 29 Dec 2026 (360, 12130, PROVISIONAL) — who submitted or declined a 360 card, in the event log: one restrictive policy, no table. Additive.
 {idx:15530,when:1795495012130,tag:'12130_onehr_feedback_event_privacy'},
 // 29 Dec 2026 (360, 12140, PROVISIONAL) — the rating record is read through one function and the 360 result written through one: one policy condition, one lost SELECT, no table.
 {idx:15540,when:1795495012140,tag:'12140_onehr_rating_record_reader'},
 // 30 Dec 2026 (360, 12150, PROVISIONAL) — one rule for who reads the 360 part of a result card, and whether a part has a result for the release step: functions only, no table.
 {idx:15550,when:1795495012150,tag:'12150_onehr_result_card_reader'},
 // 30 Dec 2026 (360, 12160, PROVISIONAL) — a closed result has one writer
 {idx:15560,when:1795495012160,tag:'12160_onehr_result_one_writer'},
 // 30 Dec 2026 (360, 12170, PROVISIONAL) — A date of release of the 360 report needs a closed result
 {idx:15570,when:1795495012170,tag:'12170_onehr_feedback_release_closed'},
 // 30 Dec 2026 (360, 12180, PROVISIONAL) — What a closed result says is read through one reader
 {idx:15580,when:1795495012180,tag:'12180_onehr_result_reader'},
 // 30 Dec 2026 (360, 12190, PROVISIONAL) — A rater saves or declines their own 360 card, dated by the database.
 {idx:15590,when:1795495012190,tag:'12190_onehr_panel_own_card'},
 // 30 Dec 2026 (360, 12200, PROVISIONAL) — A 360 answer stays with who may read it, and a closed result is worked out by the database.
 {idx:15600,when:1795495012200,tag:'12200_onehr_360_answers_held'},
 // 30 Dec 2026 (360, 12210, PROVISIONAL) — One rule says how many raters a 360 needs, and a 360 report is released only once they have submitted.
 {idx:15610,when:1795495012210,tag:'12210_onehr_360_minimum_raters'},
 // 30 Dec 2026 (360, 12220, PROVISIONAL) — A closed result is written from the review's own rows, and its checksum goes to administrators only.
 {idx:15620,when:1795495012220,tag:'12220_onehr_frozen_record_from_the_review'},
 // 30 Dec 2026 (360, 12230, PROVISIONAL) — 360 readers follow the reader's role and whether the 360 has closed.
 {idx:15630,when:1795495012230,tag:'12230_onehr_360_readers_by_role'},
 // 30 Dec 2026 (360, 12240, PROVISIONAL) — An open assessment follows the person's line manager.
 {idx:15640,when:1795495012240,tag:'12240_onehr_360_reviewer_follows_line'},
 // 29 Dec 2026 (Performance KPI results, 12250, PROVISIONAL) — KPI scores, totals and bands as OneHR works them out, a guard on wrong scales, and self scores wait for submission. No table; unfrozen records of unsubmitted results lose their self figures.
 {idx:15650,when:1795495012250,tag:'12250_onehr_kpi_score_parity'},
 // 12260: the competency self figure waits for submission (PROVISIONAL).
 {idx:15660,when:1795495012260,tag:'12260_onehr_competency_self_waits'},
 {idx:15670,when:1795495012270,tag:'12270_onehr_supporting_file_rules'},
 // 29 Dec 2026 (Performance plan privacy, 12280, PROVISIONAL) — nobody but the person reads or writes a draft plan: guards and functions, no table. Additive.
 {idx:15680,when:1795495012280,tag:'12280_onehr_plan_privacy'},
 // A summary reads the career words of its own plan year.
 {idx:15690,when:1795495012290,tag:'12290_onehr_career_plan_year'},
 // Who reads older plan and KPI entries of the event log.
 {idx:15700,when:1795495012300,tag:'12300_onehr_plan_event_privacy'},
 // The reminder job reads the status of a plan, not the plan.
 {idx:15710,when:1795495012310,tag:'12310_onehr_plan_reminder_status'},
 {idx:15720,when:1795495012320,tag:'12320_onehr_plan_admin_reading'},
 {idx:15730,when:1795495012330,tag:'12330_onehr_evidence_event_read'},
 {idx:15740,when:1795495012340,tag:'12340_onehr_review_task_facts'},
 {idx:15750,when:1795495012350,tag:'12350_audit_chain_reader'},
 // 30 Dec 2026 (360, 12360, PROVISIONAL) — The 360 card-event rule and the Talent Box evidence, stated once after the plan stream
 {idx:15760,when:1795495012360,tag:'12360_onehr_feedback_event_rule'},
 {idx:15770,when:1795495012370,tag:'12370_onehr_review_event_read'},
 {idx:15900,when:1795495012500,tag:'12500_onehr_access_settings'},
 {idx:15910,when:1795495012510,tag:'12510_onehr_my_access'},
 {idx:15920,when:1795495012520,tag:'12520_onehr_seat_directory'},
 {idx:16100,when:1795495012700,tag:'12700_onehr_yearend_calibration_writes'},
 {idx:16110,when:1795495012710,tag:'12710_onehr_yearend_dept_review'},
 {idx:16150,when:1795495012750,tag:'12750_onehr_yearend_curve_pass'},
 {idx:16160,when:1795495012760,tag:'12760_onehr_yearend_pbt_achievement'},
 {idx:16170,when:1795495012770,tag:'12770_onehr_yearend_cycle_module'},
 {idx:16173,when:1795495012773,tag:'12773_onehr_yearend_group_lock_people'},
 {idx:16180,when:1795495012780,tag:'12780_onehr_yearend_tbox_lock'},
 {idx:16185,when:1795495012785,tag:'12785_onehr_yearend_tbox_step'},
 {idx:16190,when:1795495012790,tag:'12790_onehr_yearend_unit_lock_group'},
 {idx:16191,when:1795495012791,tag:'12791_onehr_yearend_tbox_round2_writes'},
 {idx:16200,when:1795495012800,tag:'12800_onehr_yearend_final_band'},
 {idx:16210,when:1795495012810,tag:'12810_onehr_yearend_release_account'},
 {idx:16211,when:1795495012811,tag:'12811_onehr_yearend_final_band_remark'},
 {idx:16220,when:1795495012820,tag:'12820_onehr_yearend_leader_reads'},
 {idx:16230,when:1795495012830,tag:'12830_onehr_yearend_calc_leader_release'},
 {idx:16600,when:1795495013200,tag:'13200_onehr_late_pass_reopen'},
 {idx:16601,when:1795495013201,tag:'13201_onehr_setting_remark'},
 {idx:16602,when:1795495013202,tag:'13202_onehr_yearend_tbox_round2_bg_reads'},
 {idx:16603,when:1795495013203,tag:'13203_onehr_yearend_bg_tbox_locked'},
 {idx:16604,when:1795495013204,tag:'13204_onehr_yearend_bg_tbox_lock'},
 {idx:16605,when:1795495013205,tag:'13205_onehr_bu_kpis'},
 {idx:16606,when:1795495013206,tag:'13206_onehr_bu_kpi_write'},
 {idx:16607,when:1795495013207,tag:'13207_onehr_early_year'},
 {idx:16608,when:1795495013208,tag:'13208_onehr_early_year_release'},
 {idx:16610,when:1795495013210,tag:'13210_onehr_late_pass_scope'},
 {idx:16620,when:1795495013220,tag:'13220_onehr_team_reopen'},
 {idx:16621,when:1795495013221,tag:'13221_onehr_rater_forms'},
 {idx:20500,when:1795495017100,tag:'17100_onehr_release_facts'},
 {idx:20600,when:1795495017200,tag:'17200_onehr_notice_bar'},
 {idx:20800,when:1795495017400,tag:'17400_onehr_split_year'},
 {idx:20801,when:1795495017401,tag:'17401_onehr_email'},
 {idx:20802,when:1795495017402,tag:'17402_onehr_360_rater_load'},
 {idx:20803,when:1795495017403,tag:'17403_onehr_360_open_cycle_limits'},
 {idx:20804,when:1795495017404,tag:'17404_onehr_360_rater_notes'},
 {idx:20805,when:1795495017405,tag:'17405_onehr_360_rater_rank'},
 {idx:20806,when:1795495017406,tag:'17406_onehr_360_results_guard'},
 {idx:20807,when:1795495017407,tag:'17407_onehr_360_report_release_admin'},
 {idx:20808,when:1795495017408,tag:'17408_onehr_360_release_anyway'},
 {idx:20809,when:1795495017409,tag:'17409_onehr_idp27_plan'},
 {idx:20810,when:1795495017410,tag:'17410_onehr_idp27_checkin'},
 {idx:20811,when:1795495017411,tag:'17411_onehr_idp27_feedback'},
 {idx:20900,when:1795495017500,tag:'17500_onehr_reminder_openings'},
 {idx:20901,when:1795495017501,tag:'17501_onehr_admin_role_writes'},
 {idx:20902,when:1795495017502,tag:'17502_onehr_admin_role_holders'},
 {idx:20903,when:1795495017503,tag:'17503_onehr_admin_role_scope'},
 {idx:20904,when:1795495017504,tag:'17504_onehr_user_roles'},
 {idx:20905,when:1795495017505,tag:'17505_onehr_person_user_role'},
 {idx:20906,when:1795495017506,tag:'17506_onehr_hod_any_group'},
 {idx:20907,when:1795495017507,tag:'17507_onehr_chair_box'},
 {idx:20908,when:1795495017508,tag:'17508_onehr_leader_switches'},
 {idx:20909,when:1795495017509,tag:'17509_onehr_leaver'},
 {idx:20910,when:1795495017510,tag:'17510_onehr_import_run'},
 {idx:20911,when:1795495017511,tag:'17511_onehr_pbt_achievement_import'},
 {idx:21000,when:1795495017600,tag:'17600_onehr_participation_floor_live'},
 {idx:21100,when:1795495017700,tag:'17700_onehr_profile_change'},
 {idx:21150,when:1795495017750,tag:'17750_onehr_profile_catch_up'},
 {idx:21200,when:1795495017800,tag:'17800_onehr_panel_rules'},
 {idx:21300,when:1795495017900,tag:'17900_onehr_chair_calc'},
 {idx:21301,when:1795495017901,tag:'17901_onehr_calibration_group_rules'},
 {idx:21302,when:1795495017902,tag:'17902_onehr_calibration_unit_join'},
 {idx:21303,when:1795495017903,tag:'17903_onehr_joined_unit_readers'},
 {idx:21304,when:1795495017904,tag:'17904_onehr_bu_groups'},
 {idx:21305,when:1795495017905,tag:'17905_onehr_joined_status_card'},
 {idx:21306,when:1795495017906,tag:'17906_onehr_bu_group_rules'},
 {idx:21550,when:1795495018150,tag:'18150_onehr_leaver_seats'},
 {idx:21551,when:1795495018151,tag:'18151_onehr_ye_confirmed'},
 {idx:21552,when:1795495018152,tag:'18152_onehr_held_line'},
 {idx:21900,when:1795495018500,tag:'18500_onehr_record_made'},
 {idx:21901,when:1795495018501,tag:'18501_onehr_blank_panel_places'},
 {idx:22000,when:1795495018600,tag:'18600_onehr_idp27_mail'},
 {idx:22001,when:1795495018601,tag:'18601_onehr_idp27_module_rule'},
 {idx:22002,when:1795495018602,tag:'18602_onehr_idp27_checkin_card'},
 {idx:22003,when:1795495018603,tag:'18603_onehr_idp27_active_cycle'},
 {idx:22004,when:1795495018604,tag:'18604_onehr_admin_notify'},
 {idx:22005,when:1795495018605,tag:'18605_onehr_admin_joiners'},
 {idx:22300,when:1795495018900,tag:'18900_onehr_admin_scope'},
 {idx:22400,when:1795495019000,tag:'19000_onehr_join_12_functions'},
 {idx:22401,when:1795495019001,tag:'19001_onehr_group_admin_finish'},
 {idx:22410,when:1795495019010,tag:'19010_onehr_gradeh_person'},
 {idx:22411,when:1795495019011,tag:'19011_onehr_gradeh_cut_override'},
 {idx:22412,when:1795495019012,tag:'19012_onehr_gradeh_appraisal'},
 {idx:22413,when:1795495019013,tag:'19013_onehr_gradeh_submit'},
 {idx:22414,when:1795495019014,tag:'19014_onehr_gradeh_held'},
 {idx:22415,when:1795495019015,tag:'19015_onehr_gradeh_ack'},
 {idx:22416,when:1795495019016,tag:'19016_onehr_form_text'},
 {idx:22417,when:1795495019017,tag:'19017_onehr_gradeh_setting'},
 {idx:22418,when:1795495019018,tag:'19018_onehr_gradeh_self'},
 {idx:22419,when:1795495019019,tag:'19019_onehr_gradeh_hod'},
 {idx:22420,when:1795495019020,tag:'19020_onehr_gradeh_hod_change'},
 {idx:22421,when:1795495019021,tag:'19021_onehr_gradeh_bu'},
 {idx:22422,when:1795495019022,tag:'19022_onehr_gradeh_bu_open'},
 {idx:22423,when:1795495019023,tag:'19023_onehr_gradeh_rework'},
 {idx:22424,when:1795495019024,tag:'19024_onehr_gradeh_reopen'},
 {idx:22425,when:1795495019025,tag:'19025_onehr_gradeh_pass_unit'},
 {idx:22426,when:1795495019026,tag:'19026_onehr_gradeh_release'},
 {idx:22427,when:1795495019027,tag:'19027_onehr_profile_kpi_lines'},
 {idx:22428,when:1795495019028,tag:'19028_onehr_profile_review'},
 {idx:22429,when:1795495019029,tag:'19029_onehr_profile_bu_kpis'},
 {idx:22430,when:1795495019030,tag:'19030_onehr_profile_state'},
 {idx:22431,when:1795495019031,tag:'19031_onehr_added_items'},
 {idx:22432,when:1795495019032,tag:'19032_onehr_added_unit_kpi'},
 {idx:22433,when:1795495019033,tag:'19033_onehr_add_competency'},
 {idx:22434,when:1795495019034,tag:'19034_onehr_add_competency_until_release'},
 {idx:22435,when:1795495019035,tag:'19035_onehr_unfilled_unit_kpi'},
 {idx:22436,when:1795495019036,tag:'19036_onehr_redo_email'},
 {idx:22437,when:1795495019037,tag:'19037_onehr_competency_until_release'},
 {idx:22438,when:1795495019038,tag:'19038_onehr_redo_email_own_part'},
 {idx:22439,when:1795495019039,tag:'19039_onehr_unit_kpi_answered_line'},
 {idx:22440,when:1795495019040,tag:'19040_onehr_person_kpi'},
 {idx:22441,when:1795495019041,tag:'19041_onehr_named_reviewer_lock'},
 {idx:22442,when:1795495019042,tag:'19042_onehr_reminder_competency_open'},
 {idx:22443,when:1795495019043,tag:'19043_onehr_audit_event_read'},
 {idx:22444,when:1795495019044,tag:'19044_onehr_written_event_read'},
 {idx:22445,when:1795495019045,tag:'19045_onehr_notice_bar_event_read'},
 {idx:22446,when:1795495019046,tag:'19046_onehr_journey_feedback'},
 {idx:22447,when:1795495019047,tag:'19047_onehr_feedback_where_save'},
 {idx:22448,when:1795495019048,tag:'19048_onehr_ask_log'},
 {idx:22449,when:1795495019049,tag:'19049_onehr_join_13_functions'},
 {idx:22450,when:1795495019050,tag:'19050_onehr_admin_360_open'},
 {idx:22451,when:1795495019051,tag:'19051_onehr_profile_state_permission'},
 {idx:22452,when:1795495019052,tag:'19052_onehr_bar_next'},
 {idx:22453,when:1795495019053,tag:'19053_onehr_gradeh_past'},
 {idx:22910,when:1795495019510,tag:'19510_onehr_gradeh_release_kept'},
 {idx:22911,when:1795495019511,tag:'19511_onehr_gradeh_results'},
 {idx:23200,when:1795495019800,tag:'19800_onehr_csf_plan'},
 {idx:23201,when:1795495019801,tag:'19801_onehr_csf_plan_write'},
 {idx:23202,when:1795495019802,tag:'19802_onehr_csf_signing'},
 {idx:23203,when:1795495019803,tag:'19803_onehr_csf_signing_read'},
 {idx:23204,when:1795495019804,tag:'19804_onehr_csf_freeze'},
 {idx:23205,when:1795495019805,tag:'19805_onehr_csf_window_admin'},
 {idx:23206,when:1795495019806,tag:'19806_onehr_csf_signer'},
 {idx:23207,when:1795495019807,tag:'19807_onehr_csf_branch'},
 {idx:23208,when:1795495019808,tag:'19808_onehr_csf_branch_sign'},
 {idx:23209,when:1795495019809,tag:'19809_onehr_csf_branch_people'},
 {idx:23210,when:1795495019810,tag:'19810_onehr_csf_branch_read'},
 {idx:23211,when:1795495019811,tag:'19811_onehr_csf_signer_read'},
 {idx:23212,when:1795495019812,tag:'19812_onehr_csf_owed'},
 {idx:23213,when:1795495019813,tag:'19813_onehr_csf_reset'},
 {idx:23214,when:1795495019814,tag:'19814_onehr_csf_sign_columns'},
 {idx:23215,when:1795495019815,tag:'19815_onehr_csf_sign_history'},
 {idx:23216,when:1795495019816,tag:'19816_onehr_csf_settle_due'},
 {idx:23217,when:1795495019817,tag:'19817_onehr_csf_utc_dates'},
 {idx:23218,when:1795495019818,tag:'19818_onehr_csf_seat_words'},
 {idx:23219,when:1795495019819,tag:'19819_onehr_csf_change_read'},
 {idx:23220,when:1795495019820,tag:'19820_onehr_csf_audit_rows'},
 {idx:23221,when:1795495019821,tag:'19821_onehr_csf_frozen_gaps'},
 {idx:23222,when:1795495019822,tag:'19822_onehr_csf_sign_switch'},
 {idx:23223,when:1795495019823,tag:'19823_onehr_csf_sign_years'},
 {idx:23224,when:1795495019824,tag:'19824_onehr_csf_learning_admin'},
 {idx:23225,when:1795495019825,tag:'19825_onehr_csf_budget_books'},
 {idx:23226,when:1795495019826,tag:'19826_onehr_csf_budget_upload'},
 {idx:23227,when:1795495019827,tag:'19827_onehr_csf_budget_readers'},
 {idx:23228,when:1795495019828,tag:'19828_onehr_csf_budget_review'},
 {idx:23229,when:1795495019829,tag:'19829_onehr_csf_budget_lines'},
 {idx:23230,when:1795495019830,tag:'19830_onehr_csf_signed_copies'},
 {idx:23231,when:1795495019831,tag:'19831_onehr_csf_unit_doc'},
 {idx:23300,when:1795495019900,tag:'19900_onehr_gradeh_offline'},
 {idx:23301,when:1795495019901,tag:'19901_onehr_gradeh_list_set'},
 {idx:23302,when:1795495019902,tag:'19902_onehr_gradeh_kpi_lines_set'},
 {idx:23303,when:1795495019903,tag:'19903_onehr_gradeh_kpi_lines_after_submit'},
 {idx:23304,when:1795495019904,tag:'19904_onehr_gradeh_missing'},
 {idx:23305,when:1795495019905,tag:'19905_onehr_gradeh_second_hod'},
 {idx:23306,when:1795495019906,tag:'19906_onehr_gradeh_hod_level'},
 {idx:23307,when:1795495019907,tag:'19907_onehr_gradeh_bu_hod_shares'},
 {idx:23308,when:1795495019908,tag:'19908_onehr_gradeh_hod_follow'},
 {idx:23309,when:1795495019909,tag:'19909_onehr_gradeh_hod_dated'},
 {idx:23310,when:1795495019910,tag:'19910_onehr_gradeh_self_pin'},
 {idx:23311,when:1795495019911,tag:'19911_onehr_gradeh_list_progress'},
 {idx:23312,when:1795495019912,tag:'19912_onehr_gradeh_offline_take_back'},
 {idx:23313,when:1795495019913,tag:'19913_onehr_gradeh_bu_offline'},
 {idx:23314,when:1795495019914,tag:'19914_onehr_gradeh_offline_release'},
 {idx:23315,when:1795495019915,tag:'19915_onehr_gradeh_offline_moves'},
 {idx:23316,when:1795495019916,tag:'19916_onehr_gradeh_bu_offline_unit'},
 {idx:23317,when:1795495019917,tag:'19917_onehr_gradeh_offline_release_unit'},
 {idx:23318,when:1795495019918,tag:'19918_onehr_gradeh_offline_people'},
 {idx:23319,when:1795495019919,tag:'19919_onehr_cutoff_on_open_cycle'},
 {idx:23320,when:1795495019920,tag:'19920_onehr_gradeh_final_holds'},
 {idx:23321,when:1795495019921,tag:'19921_onehr_gradeh_offline_kept'},
 {idx:23322,when:1795495019922,tag:'19922_onehr_gradeh_move_for_ceo'},
 {idx:23323,when:1795495019923,tag:'19923_onehr_gradeh_results_for_ceo'},
 {idx:23324,when:1795495019924,tag:'19924_onehr_gradeh_one_list'},
 {idx:23325,when:1795495019925,tag:'19925_onehr_gradeh_hod_who_left'},
 {idx:23326,when:1795495019926,tag:'19926_onehr_gradeh_paper_first'},
 {idx:23360,when:1795495019960,tag:'19960_onehr_email_sender'},
 {idx:23361,when:1795495019961,tag:'19961_onehr_email_reminder_once'},
 {idx:23362,when:1795495019962,tag:'19962_onehr_email_optout'},
 {idx:23363,when:1795495019963,tag:'19963_onehr_email_optout_no_delete'},
 {idx:23364,when:1795495019964,tag:'19964_onehr_email_skip'},
 {idx:23365,when:1795495019965,tag:'19965_onehr_gradeh_reminder'},
 {idx:23366,when:1795495019966,tag:'19966_onehr_gradeh_reminder_as_live'},
 {idx:23367,when:1795495019967,tag:'19967_onehr_gradeh_progress'},
 {idx:23368,when:1795495019968,tag:'19968_onehr_gradeh_hod_list'},
 {idx:23400,when:1795495020000,tag:'20000_onehr_ticket_close'},
 {idx:23401,when:1795495020001,tag:'20001_onehr_ticket_done_optional'},
 {idx:23402,when:1795495020002,tag:'20002_onehr_ticket_reply_email'},
 {idx:23403,when:1795495020003,tag:'20003_onehr_ticket_csf_super'},
 {idx:23404,when:1795495020004,tag:'20004_onehr_ticket_desk_notice'},
 {idx:23405,when:1795495020005,tag:'20005_onehr_ticket_overview'},
 {idx:23406,when:1795495020006,tag:'20006_onehr_ticket_assign'},
 {idx:23407,when:1795495020007,tag:'20007_onehr_ticket_reply_frame'},
 {idx:23408,when:1795495020008,tag:'20008_onehr_ticket_assign_live'},
 {idx:23409,when:1795495020009,tag:'20009_onehr_ticket_assign_email'},
 {idx:23410,when:1795495020010,tag:'20010_onehr_kept_org_facts'},
 {idx:23411,when:1795495020011,tag:'20011_onehr_person_conversations'},
 {idx:23412,when:1795495020012,tag:'20012_onehr_job_holder_facts'},
 {idx:23413,when:1795495020013,tag:'20013_onehr_360_late_raters'},
 {idx:23414,when:1795495020014,tag:'20014_onehr_talent_pool'},
 {idx:23415,when:1795495020015,tag:'20015_onehr_talent_pool_person'},
 {idx:23416,when:1795495020016,tag:'20016_onehr_talent_pool_year_box'},
 {idx:23417,when:1795495020017,tag:'20017_onehr_talent_pool_no_plan'},
 {idx:23418,when:1795495020018,tag:'20018_onehr_admin_role_scope'},
 {idx:23419,when:1795495020019,tag:'20019_onehr_kpi_targets'},
 {idx:23420,when:1795495020020,tag:'20020_onehr_kpi_targets_own_row'},
 {idx:23421,when:1795495020021,tag:'20021_onehr_admin_report_reads'},
 {idx:23422,when:1795495020022,tag:'20022_onehr_leader_360_reading'},
 {idx:23423,when:1795495020023,tag:'20023_onehr_leader_released_band'},
 {idx:23424,when:1795495020024,tag:'20024_onehr_chair_review'},
 {idx:23425,when:1795495020025,tag:'20025_onehr_chair_summary'},
 {idx:23426,when:1795495020026,tag:'20026_onehr_chair_leaders'},
 {idx:23427,when:1795495020027,tag:'20027_onehr_led_cycles_kept'},
 {idx:23428,when:1795495020028,tag:'20028_onehr_signin_help'},
 {idx:23429,when:1795495020029,tag:'20029_onehr_csf_signed_copy_making'},
 {idx:23430,when:1795495020030,tag:'20030_onehr_csf_setup_pages'},
 {idx:23431,when:1795495020031,tag:'20031_onehr_chair_talent'},
 {idx:23432,when:1795495020032,tag:'20032_onehr_plan_remark_line_manager'},
 {idx:23433,when:1795495020033,tag:'20033_onehr_chair_talent_past'},
 {idx:23434,when:1795495020034,tag:'20034_onehr_chair_question_words'},
 {idx:23435,when:1795495020035,tag:'20035_onehr_gradeh_conversation'},
 {idx:23436,when:1795495020036,tag:'20036_onehr_chair_talent_last'},
 {idx:23437,when:1795495020037,tag:'20037_onehr_submitted_counts'},
 {idx:23438,when:1795495020038,tag:'20038_onehr_led_cycle_lines'},
 {idx:23439,when:1795495020039,tag:'20039_onehr_led_by_todays_leaders'},
 {idx:23440,when:1795495020040,tag:'20040_onehr_closed_cycle_history'},
 {idx:23441,when:1795495020041,tag:'20041_onehr_led_list_speed'},
 {idx:23442,when:1795495020042,tag:'20042_onehr_calibrator_no_hod_role'},
 {idx:23443,when:1795495020043,tag:'20043_onehr_led_one_cycle_first'},
 {idx:23444,when:1795495020044,tag:'20044_onehr_cycle_closed_day'},
 {idx:23445,when:1795495020045,tag:'20045_onehr_led_tabs_grade_h'},
 {idx:23446,when:1795495020046,tag:'20046_onehr_leader_result_open'},
 {idx:23447,when:1795495020047,tag:'20047_onehr_calibrator_live_group'},
 {idx:23448,when:1795495020048,tag:'20048_onehr_hod_seat_readers'},
 {idx:23449,when:1795495020049,tag:'20049_onehr_hod_seat_scopes'},
 {idx:23450,when:1795495020050,tag:'20050_onehr_led_one_person'},
 {idx:23451,when:1795495020051,tag:'20051_onehr_chair_offline_filters'},
 {idx:23452,when:1795495020052,tag:'20052_onehr_gradeh_owner_rules'},
 {idx:23453,when:1795495020053,tag:'20053_onehr_leader_owner_rules'},
 {idx:23454,when:1795495020054,tag:'20054_onehr_assessment_owner_rules'},
 {idx:23455,when:1795495020055,tag:'20055_onehr_talent_history_and_owner_rules'},
 {idx:23456,when:1795495020056,tag:'20056_onehr_yes_no_checks'},
 {idx:23457,when:1795495020057,tag:'20057_onehr_email_skip_gradeh'},
 {idx:23458,when:1795495020058,tag:'20058_onehr_gradeh_released_super'},
 {idx:23459,when:1795495020059,tag:'20059_onehr_reminder_left_out'},
 {idx:23460,when:1795495020060,tag:'20060_onehr_gradeh_lm_pass_used'},
 {idx:23461,when:1795495020061,tag:'20061_onehr_gradeh_reminder_appraisers'},
 {idx:23462,when:1795495020062,tag:'20062_onehr_gradeh_appraisee_names'},
 {idx:23463,when:1795495020063,tag:'20063_onehr_bg_admin_email_once'},
 {idx:23439,when:1795495020740,tag:'20740_onehr_email_skip_gradeh'},
 {idx:23440,when:1795495020741,tag:'20741_onehr_gradeh_released_super'},
 {idx:23441,when:1795495020742,tag:'20742_onehr_reminder_left_out'},
 {idx:23442,when:1795495020743,tag:'20743_onehr_gradeh_lm_pass_used'},
 {idx:23443,when:1795495020744,tag:'20744_onehr_gradeh_reminder_appraisers'},
 {idx:23444,when:1795495020745,tag:'20745_onehr_gradeh_appraisee_names'},
 {idx:23445,when:1795495020746,tag:'20746_onehr_bg_admin_email_once'},
 {idx:23464,when:1795495020064,tag:'20064_onehr_gradeh_progress_left_out'},
] as const;
// Final pending 2109/2126 bytes reviewed from engine 128bc2539; no applied-prefix hashes change.
const APPROVED_UPGRADE_HASHES:Record<string,string>={
 '7140_payroll_individual_import_steps':'c2f75af90ad00c779e3447311ba8efb25ad06066ab46dc744810fba720223d5f',
 '7120_payroll_tax_basis_run':'e5aab381a4d81892cdf95d32d6cd9c857976662135c5f6bb188aec7876c8cc2a',
 '7130_contract_users_person_first':'f365166f4b483dbeaacc03552e97d022c4ede42b35f6b66babbda1f1fdac71e8',
 '7150_contract_list_company_rights_once':'780626af53f87077421ff3ba94c174239c52fd4ab3ab9368243027a3edf10e3c',
 '7170_payroll_tax_basis_source_digest':'cdc4bbc16f68ff86c0964e3b480dd183c5c1fb98ab5847135dde158cf356b1a9',
 '7200_information_documents_planned_with_values':'1346b1797640e36cb3c9af83aaa96b39bdd5a4b91b99411778e606128680c01e',
 '7210_access_effective_company':'b69dafe700e795d50f7d664ac17dfef6d7daffa7f0966ad8ef9c71d5a886eb9a',
 '7220_movement_system_payroll_snapshot_insert':'544c15edadb827658cb8d182a7dc6ae4c1872992d199ef8c72bd6bc311123470',
 '7230_assignment_current_department_index':'09cfad9849af9981f5be010625aecaba17c667c791eed79e57ea59238f7e39d9',
 '7240_access_visible_employment':'dbece9c5d10ca36cfc4bdd2a8c3aad1df6feaa1843eb38892889170f9a9cee74',
 '7245_access_visible_employment_policy_restore':'a6c56530bedd086ccaa8e3287d2e00180307b12509ed376e8e92ff042a56160a',
 '7250_replacement_holiday_queue_voided':'9562ead496a248b27dc6484541071272db724cf3d099070a20932d63005fdb0a',
 '7260_viewer_access_version':'ebc0519c213da029769b94e88156cb26f9d9cff8540b1cc6fed85744fb657be0',
 '7280_leave_delegated_decision_set':'a41cb49410cef8b80c0443939367de24d8959e0ee2a6e20faa77c626f477d8b3',
 '7290_approval_history_keyset':'c29c31fda4ed91e258c9b07884ddab16e8db040a3118d3d0adace495722122f8',
 '7300_pay_component_itemised_payslips':'b078a1a609def1043736cdd4f27e165aa7fc62720f0ec71fe3dee441fb91e9cf',
 '7310_payroll_tax_import_source_revisions':'a1b6a4708f8596d4801f88980ccca2a838ea6c2ce36477b8299a42e1a7ad18c0',
 '7320_employment_search_trigram':'894759d783678ab4344ef836083938e1af40e29b6198cfadd6a91d54d72729d7',
 '7330_queue_read_offboarding_access':'6313303feb1ff5a25f959ae2b99987a5aba2ab2b44ec4bfe29f8fe5cb39044a3',
 '7340_queue_read_contract_navigation':'675007a187d548b3a387483502f6cece7241f293cad6eeecc38d4b739727c56b',
 '7360_audit_trail_company_scope':'9208657d57e69b13a9a4bea1058dc4f66798b943ee21875eeadb74669c88b02b',
 '7390_custom_pcb_selection':'a840b463c061f47cf7245b393258db8fff8bb2623fb90adc44770d4db4ede175',
 '7450_payroll_run_outstanding':'da307ecf6fd170778c9b760cd8adac44b09fb58cecf69d32fcc4ada204d7cb13',
 '7460_payroll_read_access_switch':'cc8bdfb8ec9a19d26c1e5fa5d37ca3ee1aafea4ff665f8f1c9c19775698ca55b',
 '7470_payroll_read_admin_companies':'0ee21a3c7598c50e14284635910b4d29a469c0d1bf35e3dea5ba8a4633fdb1e9',
 '7480_payroll_read_own_payslips':'d446b58e65b6241da5def8c0454eece8c8b5c4a55daca7ee53e97bf8c0bc2e82',
 '7490_payroll_read_history_filter':'c70cfbe6ddbd2c754548060f22fd635e02385c9d7437fd8f0220224deaa01b97',
 '7500_payroll_read_history_summary':'5526740b3133f61d1431b9f44e7a1b4f2812bc7f425638f4bc5ab59ef8342f1f',
 '7530_employment_search_visible_set':'3a5e0426ed5ad68013240199417b701c9ff7b41ae4ca967685957cd892bff974',
 '7540_employee_cp38_history_last_month':'3dc10e2b149d1896d5c3bee787f29a51d0fb91c6a6c7783b42249754404b8589',
 '7550_payroll_group_tax_opening':'a1b8c2d3e074f5a67943c13b0d999f285ba42377bbcc5e5245897dba5409d491',
 '7560_payroll_recalc_pending':'2ed8d79355ad5b105f33f06f61952bc3aa0b5b4fd2e600034bfd0482ff94b94f',
 '7570_tp3_import_job':'3a1388043be5589123fd925c5bae120d933a7dd23e3f8d0747cd4b083692ef79',
 '7580_slow_page_indexes':'18930d7742e81adbede8cbcce550c8048280e0a30eb2712245a02ee067c83ff3',
 '7590_payroll_group_tax_opening_noncash_base':'19f3b55593a3d14a05c8f4bfeead2bea07ae273c5b8e00790b250b332b2fad85',
 '7600_app_user_merge':'4590b9eb51f0ff91cfba0b7ad9761d0f67e965980494beb52b7e5cfdfcbb2321',
 '7610_employee_draft_photo':'d4bcb4fd840325c924d88353d1149ce347630df56c02ab69950ebe29f6ebffb3',
 '7620_overtime_pattern_planned_eligibility':'6faf85476c67e873dfabde8a28130eab8be54ed3d5ae5fdaf579cebfe514356d',
 '7630_reward_cycle_readiness':'313f53a6e813bfda5976dc46ed8464987f3653e86f5bf84b1f9e42cde4d30143',
 '7690_company_epf_rate_rounding':'25b8a0df33a9bee3d0b76efa3588e6e9bdd886a5a08df7f8494fc57572213bda',
 '7700_external_login_deletion':'ce0a8afcbb6e4bf8d2c5f371f2b3c7807197e96bc0900442ae237c8b19ec5200',
 '7710_reward_unit_creation_by_config_editors':'44ff49fdeac31bdd30c568f24be136901a6661b9994c8b7eb05998a791e08a6a',
 '7740_payroll_original_employer_set_by_company':'fc328b0d8941b096fa5196d392c270a16a7551e376e481f43bf7b657c20a3987',
 '7750_payroll_own_payslip_employment_set':'73ce5e4a63673305aa82c27083fb0a6534183d31e49b3e31b52f8fdda7d6e3f0',
 '7760_employment_admin_companies':'40c6c8702bc3b6c49424e89a9f8dabaecf4a212c81324eb5c7590860f308c558',
 '7765_payroll_reset_tax_corrections':'87147c9baa75bba46887fad54416bd1189f3d8ac570454cf289df8a60618a2a2',
 '7770_personnel_leaver_display_day':'4faa0e4798b94be1f98d75d1a1e9a0ceb1cd2bb776e03ececed972b190086df9',
 '7775_payroll_removal_tax_corrections':'c3d8b5e9f3bd222dbe34ba72281f8be72761f49ed4aa69d4f3ba4333f5d4d779',
 '8000_reward_role_grid_v42_rows':'76023c6351ccd28c920bb711dc49fc51c620c47adbb0fcc264233a01e6e62f64',
 '7980_reward_budget_exemption':'67e571e85a4d541f78ffb33865a8bfbfda0fefafef8a91ef243f0aac1387b28d',
 '7950_reward_desk_team_review':'f693511cdd65cda62ee10bec7feca9a92e3c0b8f86f652aacd12bafa07c72b3f',
 '7960_reward_organisation_eligibility':'ad81858f3c00ee0b374971a05e29a753ec56bdde983764b244bdc79f13ca9e70',
 '7990_reward_midyear_set':'e748daaeb4eb4f54e1fc77b59b1f267135449022552d9fadac8671312b505eb5',
 '7970_reward_data_centre_matrices':'c7f3f3b8b508397047c45260bad3cf0bb1b343a9771cb45f04e3e9b3d889d2c1',
 '7870_payroll_history_closed_issued_artifact':'80911a394fac2910e4a1ddf96d9034412514a380f50168d57b6073a33e00931c',
 '7900_first_login_temporary_password':'003f4ac1faff7a24f08e24b458270ee4dc78c16e1f0ddbdfa4a0c032846e1d45',
 '7910_person_admin_companies':'34dc304a41e80ee1bd93af1b5e7d29826cf2d05101126edfb96dfdc7cd5b0dcb',
 '7920_company_organisation_mapping_tenant_company':'3321fbbae91a9908e2cbda8c08e5cff361b6efe94985ed1bfce7336cb9cb7fbd',
 '8010_reward_company_readiness':'3bf001052904faef68e58fd8f3cd7b7b41e9e6caf88c2248891bf942b3927f48',
 '8020_reward_review_7662ab33_correction':'83e72191bde2a48e81197cd0469919ca977af8714209cb957e7dd2c2662a7350',
 '8040_audit_filter_anchors':'d3a7bf506829a8b23b9e6c5cddfc41768510817ff2c1719b4cadd56a7a05a1b8',
 '8050_reward_full_config_admin':'a50341aa1dc8da18bac4d795f5ec52a267e779527d4c32adc67158233755ac97',
 '8060_reward_review_plan_members':'51b06ad9a9bfabebc5a66721e8042d114571b32a93bf8a08ea05c24d08153c77',
 '8070_reward_full_config_rights':'23128a27fb6280d803e4801d04a61bb360f56a5cff36d391c5eba995edf164b2',
 '8080_reward_config_item_removal':'e6a5c03db1b7a80e2a38f549e92b03956bf41dc6be34471dc7c821cd09707fa7',
 '8130_reward_merit_matrix_versions':'5485c859c076bb96d2705f21280bb952dd6e2fafaefe68f5e8af1ccdb497c1e6',
 '8140_reward_offcycle_configuration':'91a1b5609f86b94afa436b80074774ccd334a435996d7dd4d2aa5a6a66e30409',
 '8160_movement_withdrawn_corrections':'278c286d6f4ef66b286ccca12ec1cb9e80ebf32bbde0e4692d38dc5d99dd5890',
 '8170_reward_org_structure_sync':'e539f3a567bd560df0bb6f08f0c4befd0328674e81878f33c14a2b6955f1208a',
 '8190_reward_cycle_readiness_year':'06c813198707dab31873a665a69669928f8c15d082e913ab332ae9dc76a6ad0b',
 '8210_payroll_exclusion':'28725656e8a122a9b3e25acd90cd12bf112c00ff630bfcd39fe71497a99705d5',
 '8230_company_business_unit_owner':'50c532f2b11a7d608af5a13f14bd27cec98532102ae3039ecaf4a8b55e2c00cb',
 '8270_reward_year_data_sync':'316e93ebad0ec8fb21dfe27b6d17e830a4834caa2bbb07bda555568cb56242a7',
 '8290_reward_branch_ratings':'46a894b759b8178e7b2fcd30900028e778e856d1df905ffe1a19d59dabfcff93',
 '8300_payroll_closed_run_change':'8ca55e1c589111f865bd3c40f660d02678a3dbd02112cda8239b775a930c67af',
 '8330_payroll_exclusion_revoke_delete':'c7b9cba8710df2f558463bbc90d6d6e776b0de946db4e6609fe3c76bce863b34',
 '8370_payroll_native_artifact_effective_inline':'e6875fd817d0a7dcdacd01dc60a3319016012fe61f18dfba53a52c48daf0050a',
 '8410_reward_er_cases':'90068dfa98cec8e540829881d7ab061b437ac37ff09adbbb07fba062aa4ff135',
 '8860_reward_data_sync_route_requests':'3f3f82202b61711c6ff51568a8664fb6a00897920dddee0c37e77fbf68e66a0e',
 '8430_reward_review_cancel_restore':'abf6d12d427d2e4aab148d765ac9fc66608a60b7696a0366fc0c91491325a517',
 '8450_group_structure_restore':'083b728f126a1333524842de396419c61aaf485ed70ceccff5a4dbff471d476e',
 '8470_payroll_cycle_admin_read':'4735ff5c69b36bc956907ce622d1a486dbd6a22d6dc462eaf63c523705b5a6eb',
 '8510_reward_voided_employment_reads':'506fef689285c4051f53fc05674c37f4f77261d7fc6c527ea2c68360e635bd0f',
 '8940_account_access_reasons':'67e0a962f7a82a14e944408adfa3644ca495dddc492332d492834c3b790ec2d1',
 '8950_employment_status_join_cutover':'c4a4680a79a7174b93edb4d7a82adb2f2be87d4b0694b867b4106a05606c7efd',
 '9070_reward_data_sets_year':'ce373a92e8a11707d15e086384fc413ddb7fe9b8b2ff236cf3f245a1b0a44810',
 '9110_reward_budget_sharing':'bd9835075153e3ebf39900cc2b76f51efbb090d9a0d1edd9678c7f165c4e0b83',
 '9150_error_record':'169618f8aa6d87a2fa5343d94b7a4774f404ad870d820e049b3405ff0e4ab4f7',
 '9210_perkeso_first_registered':'6677aeb60ef4958d94f97f4aaf0b8c03bfafb43fe7af412ae9f7e0639c7c27f1',
 '9440_attendance_headers_reader_gates':'b626bf24275fa64da3259addd9363fa14a96d4e0bcac73a05dae4081248ba3a5',
 '9450_my_team_role_check_per_company':'6978763ea5b12fec3a10cf409d68e308e17879f5bee4984d67eaa11a0fde54a7',
 '9460_spend_source_payroll_employer_once':'96c6d84abdd139eb72f6016644214b7271bfe84d0cd02c83e188fca98890f666',
 '9470_contract_list_candidate_rows':'51ff468cb28342bad48cbce75e96b143f58f79ae118088746f330efb69dc12bc',
 '9500_ai_sensitive_type_mark':'4031e259b9dea37261492bb5f3f76dceb2a01bed776798a46695b0c3e588e872',
 '9510_ai_change_review':'43625a472fe6fd31d8bda4e2c4373c0cd677c42e37ab64a99578774fd21bf884',
 '9520_ai_agent_runs':'ce20b74900f36b6a1e44af41b6b40e56e08c8c9a07520e7485dfaa0ee29dfae9',
 '9530_control_context_visible_check_once':'8b896b22458d8376e3fb86ac612a249d82fba7298372d44081d6c16d2d12c8bf',
 '9540_ai_agent_skill_runs':'4f7136559fcdff39183e8a5da86258f7ca51268abed68878f9a85ac418ab272a',
 '9560_bank_payment_export_bytes':'69e5576f75a76392a38f5465631e17c4212b5d381131d46d0ce7462492506412',
 '9580_socso_eis_permanent_resident':'76d85ef96fee317f2b61b492b329ed3b1b7b65200c8a8bec4b00bf2d1d52205f',
 '9600_leave_event_quota':'96178a7f11dc39f526e7faa7e3730621f906a44d63a8b049b6fb456ca158ede4',
 '9640_leave_entitlement_rounding_one_setting':'44004b13e40bc84e48bc422fea8962c978da2420eecce5b959186c7b537c4357',
 '9660_access_admin_scope_fast_path':'387653fae2934cbe575a1de9916bfb64e6cce4284e50f5e6b87e3e0378c51e5a',
 '9680_statutory_signatory_officer':'106db6ed07ff4161f98ff7fa8127697c11c03f87e64f2fe5a11a49f89ca0ed9a',
 '9690_employee_code_one_person':'b37f65c009e77c75a36aebb25fe90cff5155ef53b9f2b580c1942ebe3883896a',
 '10000_movement_check_replace_history':'931ce2e1f7c2666e7bc907a2c2c70b9b60c07fd67d2962bf0b53de74c9cc7617',
 '10010_access_admin_scope_mode_bodies':'24fd7ea6ce9a76504b434053b97e4f8e3f2e41303779b46a7957b1d5a96bcd79',
 '10020_leave_type_cycle_from_company':'fe3f9387a288a8c3342bf99a09cc92895b8d3f327d1a9650019cf47512f83acb',
 '10030_leave_type_category':'bfa8ee06a741ff7fb711a3c8178d7606e0dcf5eaf6ccb3533bbf966ee9274c45',
 '10040_entitlement_selection_members':'ef3a70803279a552a415c1c0b92c65412ada829ee47d5d83f925a8e641aabf4f',
 '10100_individual_import_stop_timing':'1440a23988345e1e7ddf7eccc9c0e831f217a71b6b592d143883ce7649d8043e',
 '10120_payroll_tax_basis_job_log':'4e1e8a65715aea4ea10637946d20f38a94e670fffcb0b906366e07cf084a30be',
 '10130_support_tickets':'7877bccae99b52db2bddbb1b49def721c3a05944baad06a274326a9b88ad8bc6',
 '10140_leave_on_behalf':'1d9be41c7f6613529a94ae250f169c8dd37582c42697b6cc6e47946789aaf9ad',
 '10150_support_ticket_answer_access':'c3a063b6a7ec87b98ee7469f4c17514a9224fe4dfd9c9de4b0714c7f44c54743',
 '10160_support_ticket_email':'f7f53051cf8ae7a506a2a8cfea6267147f2c24641fdf33f34bc6450229ffaafe',
 '10170_leave_type_min_days_per_application':'a1eed652cdf21034edba52eb301c233a08bfccc59ede4d96c201b3c4f2aa95a9',
 '10180_payroll_txn_submission':'7b68e63d5406906868e3af50b5223ce4af7aa9042cf48dfb5bfecef27b9a051f',
 '10190_leave_reason':'013616b1fa538c5ae1a2c6a86c50ac0658e40542579a58e2a9887cf620ba864f',
 '10200_attendance_breakdown_export':'7a784565f374a2a99f04a03169f7aba1c3a5dd7e4896d82376103af11bd26fad',
 '10210_payroll_txn_submission_answers':'cd241118cd7ad91289cf6d909cbbe6c6ebdfc791a6c7f7a3dd855cb6d21b1db0',
 '10220_holiday_pack_load':'4d2651517c388810ef7cc6bf3637004fabbb2f9033447948166ff8d945014f26',
 '10230_holiday_set':'2b13c1b77ce2bbccb399daa78a894b7155290bc987eef038f357954deb76c36d',
 '10240_information_documents_history_set':'c546f0f713eae953c604ff1407e185d3eadf3abe3a37f5108b9e3d9837de80a4',
 '10250_import_tag_set':'29c993e7084e1a435fac48496adfe8c9d667c568ede947c5773f2b99cfed17bf',
 '10260_leave_cc_names_helper':'a92ca6464df11e17426e4ea3b4e565a86308fe81c76e11bee80733464d1108ce',
 '10270_ai_team_settings':'ad4f8e79912b6bac351966dffeb99e2f4bfef53fcc800b656f46180a4af77851',
 '10280_ai_team_efficiency':'5729177cf7878570deb0b59e7ff22ae515d3858b4501525d1fe4592e7dbc0515',
 '10300_leave_half_day_edge':'bd302952d08b0fe88c9ba1a2c2305ec064f4dad403608a196a39a6998290964e',
 '10320_holiday_group_year_ticks':'e183fc7380d2256c15d2ce3836fb7edfb2cc1bd26e1c0d2afbfd9eae004bd592',
 '10330_benefit_period_snapshot':'ea215047337e770f60898ab4342cc7d1d7cf212cf008622e3b338b9d7a526b5a',
 '10310_toil_expiry_basis':'8a4b84bd164dc97ffc9d96e9edd4aac547782b3cae7d197438f7db402d5b922b',
 '10340_attendance_sequential_sources':'00e26d201a83032e2f748b2e0296095cf58e2219c816ce533b2c76910a034306',
 '10360_person_statutory_admin_scope':'690ca93dbcf201f6071425bfeedf3322080376ab8a67440bb7e0232223867a31',
 '10370_entitlement_table_carry_and_unpaid_pay_item':'3bf8c42b135a415bb3da656c5ccd42a9ebe791d1bbd1a5d005705b631ca9d77b',
 '10380_admin_scope_followup':'4215181b39d0e8c44f426c80bcad4cb1daa6664e360c6970bbb6f04c804def49',
 '10390_domain_event_admin_scope':'374e1691fb7e796b1706302582310316e3d40cd88291e996c2b3f93516b7a9ac',
 '10400_payroll_history_revert_returns_to_run':'4d5836f60db6cd68ee5c45d45991c7223022009b553bc93d3c8858abd133a21f',
 '10410_leave_half_day_both_edges':'09beabb71220d15aa1cd7766dc8b35ab9c0f7f24cf52a0a1e3d950211bae9be2',
 '10420_leave_approver_turn_access':'e602cff5102c3c736e198acdd2c10809ab56c718224f31fd4cdf3ce6fb9aa896',
 '10430_leave_stand_in_final_decision':'5a437804048ce6de6488ab618c661d5d4e9ffc388dbb46166473a1ada90e77f2',
 '10440_overtime_rules_switch':'ea9b4667d02f8297c8d969e856b277493be7b48392283ed69edb6426ad8f9ce2',
 '10460_shift_auto_overtime':'7bf5d61d302ad8d815e5b61f87376abc81db4711bd88434d7ca5620159904112',
 '10470_shift_ot_window_retirement':'5eac0a782b4443db0c3dbfd105480104412f66b59e07c9fa134892ef4468f22d',
 '10480_payroll_txn_submission_config':'5bf58b84228a686fa7ee41f206dddfbe3080458c15b14e9488e4bb9b52c996f5',
 '10490_payroll_txn_submission_transfer_check':'b79fd837253fa9c541a638d0676452717fa0715155e80bd1cffaff4af94f2d81',
 '10500_ai_own_teams':'6cf845495b0d476f81d386b37aed16b5bd751eeb0563edb5e9e54cd985794805',
 '10510_ai_own_team_saved_asks':'a224a8f2c63c418321a23c39cd05bcbbb18bf1b65e2124fc356b8615d237596a',
 '10520_joiner_case_company_scope':'f6f28b61959ae81fc3f9975454afce7b011bdb4f491cc58206b73548e96113b0',
 '10530_leave_shared_group_description':'bc89da90d37c5e41a01fb0d290339f4dd1028d94699e68c2f1f4296c02eb7141',
 '10540_leave_type_delete_rule':'3bc313a8f7b2c0ee7ef1b7734b7ad493d6fc8e4ab6740082d3fa9fedcb578ffd',
 '10550_replacement_credit_protection_check':'0f151fffdc4f733b583fc2ec4e3322c6d84908c1843bf17048fcc8372aef02eb',
 '10560_my_tp3_form_by_year':'55b801afcd7cc112aa045ed3ecf8c9128e4a1ed54b4342e9afe5977a1f339597',
 '10570_replacement_request_selection':'315693d2908022419dd198233eb68803072ca541ec9381b86109373563456c62',
 '10580_leave_resubmission':'e5d575511d27cb0380b6fbb29e77ddd090cbed0e79ec150bdefd27cee2b95cf7',
 '10590_replacement_credit_fixed_expiry':'198b44a76476ce1983c38359669c5237e08ed8dbf2b6267229eaf94b01b32aa0',
 '10630_hiring_default_template':'d6481323d4b36f066a70960c27989eed2efe1e08f17f0700a47a31cb6dc84475',
 '10640_overtime_application':'35f57cd751b6b5bd5e20c4b35d6230d00a07bfe3ef60c8a8c003924d94820f78',
 '10650_delete_admin_rules':'5637f324ac3bba35bb7edb1d4433f76cad0809d76c3b694c444b3ef560456759',
 '10660_api_builder':'822b9a80bed33f3311073a55859837add5d6e0e76a792e0c9920aa7d069313d8',
 '10670_leave_type_follow_replacement_credit':'6a87046ec787e91d20aafc842885730b91a2d7c06a1031e42c65e590fba8f5c8',
 '10680_movement_historical_records':'cde284ffbdc084ee291df806f8fe960268343534a16f9bc48c0f7f2462136cb1',
 '10690_payroll_txn_submission_one_config':'8891b58a9e7a4f767edeaf67d544a4303b7ce1719a38d195088a17148d801032',
 '10700_leave_benefit_date':'907616dea1d764dd4b14223b940121d8749928e4aa637ac8414a91c0f65dbb8b',
 '10710_performance_core_record':'57c8473bca71f0ea95d41a4443948081883b1fb5315d45f65f3c7215599c3009',
 '10760_payroll_txn_submission_cycle_by_hr':'6ebd9de911c003b78c94e52889a7fe5765042b0fe688bf33f9f63babed8e9089',
 '10770_movement_replace_postings':'f0fd2f6db4d8005ab5b8176693b7b0d497b99819326e4e30790056a8bf932d5d',
 '10780_overtime_claim_condition':'819ab1e6ce0b7bb5b985347f568e232180450e13491415508afa1c69eb58c03c',
 '10800_api_builder_administrator_access':'a9d9aefb6c49f21fb45506cfc30742f8cc2495b9f3c524e1521379e9785f99bf',
 '10810_leave_benefit_date_any_date':'39ad53f0c30021545b95156212700d741c306b119ba84317296e889df82750c8',
 '10820_leave_resignation_pay_items':'c3886726ab3821a7f4fa7af83c320922be4a34e5838e473a743e16ee7aef9b1e',
 '10830_leave_superior_levels':'ee1c9a03b9031701cdadb3db0bad57a02dcaf39f21e03301713e815c8c6df7fe',
 '10840_leave_approver_names':'0b7a548cdb473f1b3d76a8a5e52f85e6a4acddbc77278443ace9314464c87a42',
 '10850_leave_half_shift_full_deduction':'d20fe76cd7fa1e8dd01665e041354d5b4a0f1eefd64cd357696a3b28048987e8',
 '10860_leave_generation_until_month':'7912e5c80b5c0141335de2e5982ea6f1403206a22c0deaeef7b9b24755a8f5c3',
 '10870_leave_submission_approvers':'ad683db90c3d065ab190c2cf9848d385c2f6487e219097efdeae10991e859b4c',
 '10880_leave_type_approval_workflow':'991917cbc59c0b414f11ba88da4c14158bda5db9dc74d9c9209d02785379a7a7',
 '10890_attendance_payroll_deduction':'edb5218fb9d950274b4bf6d1a20b9b22be4e7fd90036ad47cf6b82ebe97b7e42',
 '10910_leave_entitlement_type':'c91fa38608cf57592d1b5a9fdede6c9df479636e74a2d1b27b6e301d2000993b',
 '10920_leave_approval_levels_together':'09475debec0a09fe9506f3f33249ddc875363ab149f3dc54ee07e3878f24c91a',
 '10930_leave_type_reason':'d772375b174ff8783cca8e3da920a6847aff0deaab63efd75d8be820a3937a7f',
 '10940_leave_earning_changed_at':'760ff80dd9287ba3f57e9cec7aab47b48a0f15670348732a64ae88c47b0c6a1b',
 '10950_leave_minimum_decides_durations':'e0f5e6dda500d38bd538bdf50d8ab70f923412008b3e4429ae6ffa419ca1ef04',
 '11050_work_email_generator':'2b49aa76d77d72652262974b5432ee485f7e0a4b84463f8942826913a71ce1d9',
 '11060_leave_workflow_order':'9a6be2d8cfde21578cd26b41b5ede6bf61203fa4b09a92d2d84ea28883ae9481',
 '11070_leave_generation_execution_records':'a0d8f9b6b80d64f2f12d8fff07784ffd12c6339bf695e73f1e4edaa13b4be4b2',
 '11080_leave_type_schedule':'5e41b4af15a0660a4aec616d580a9aa0167f6adf202b8d95f7c9791e7034d5e4',
 '11090_leave_cancellation_on_behalf':'792d68b08db8b11365f95d489176f86eb07512a3dd75e6837bb32e78611380d7',
 '11130_attendance_requests_waiting':'f71061d4649fb8f25423c4946e1e275f7f7961b46b215a4d6f3c9e3be0963324',
 '11140_leave_reason_two_settings':'f5e69b1fbecff67001fd461903dc428b3f6d45043adaf07508f7235a6b63c28c',
 '11150_entitlement_selection_exclusions':'147180c923aa63de63d81cc9ee922134d753a10928409daa473d1adde3d58497',
 '11160_leave_generation_tables_run':'f4d93deedb2ec6456db1c473dbf2586005d81d1b942a9e903e1dcf7ab5e75bec',
 '11170_leave_type_proration_rule':'3c1e0a7a142a48fcfc2f6a1cfaae037ee6520ccc20a25ef5e293182127794980',
 '11180_replacement_holiday_organisation_rule':'c44310fb58fc2f144263c8266ebe9fc35da5e34a671d362f31c0216c4eafd67a',
 '8670_reward_recipient_rules':'6e48a16d65c3dfda66961bd0d8ef6a9d23ed86f27014c27df6964efaaba0966f',
 '8690_reward_upload_checker_rule':'5e779f70c0ad1ac1e33840a592122e2ea2b12b888463059acc788e04be0cd5d9',
 '8830_access_role_group_delete_guard':'144ef70949c939f84828b4e85bdb8d443d3c050725cbc6650da849755ed24565',
 '8920_employment_status_confirmation':'001651d87ff01bcab893edb4eb0b2741aaedc1880bbb36b3aaea4dd179909770',
 '8930_personnel_details_export':'0da718ed447a75a5e866ff3aa110ef50c8753a89446dcd4b764219c4c4cd19e1',
 '8970_leave_approval_cc':'cf1af32fbae3aa699d64891a64af5266cb54a7f0064812bcde5996ce8d5582f0',
 '8990_leave_approval_rules':'8011c18a96811e95cb022157252dc7a4dfb523461036684693556be733220783',
 '9030_alliance_payment_settings':'3fa312c34c1b334361ed3cd9abe761a444029ef46b2249a187f5171d2c80f1fa',
 '8490_reward_voided_employment':'9753485438c66d0beae24a27cad15e2c55980082e4072a655c477b9a2fbccebb',
 '8590_reward_branch_headcount':'1c2202057bb48a52a58c6e74bc673ce9612476821d1bbf145796d36c1d331ea8',
 '8630_group_structure_background_publish':'7dc1372337421d4a08d17721b5afd248bf713eda8f6e8debb46d1dae45937c75',
 '8850_reward_activity_current_grade':'1aa0a51475f757aec6a10124fc623c4cab5fa712e7319550f91d7acf681aae45',
 '8870_reward_org_companies_grid':'d1592f130e5f47dfdb0d6fa2ae93609ac58c1708114e74bf3f539f3d4393356b',
 '8880_reward_cycle_timeline':'b94372b477e38aee753db139e491f87c665abba5a51a7660c89700e987269879',
 '8910_overtime_line_quantity':'2933b44024e34d293f63bd86bbcd60e7e5c95421c563beb8561325bad007f6f5',
 '9010_reward_access_single_owner':'4b915e9004835dd7606289570f8151acf801f1be4d083698ab3268aa71ca06cf',
 '9170_access_workforce_company_fast_path':'84afdb6135611d6012927e81734a6a3a486835e3e22ae180ac649f6dc25cfe04',
 '8120_reward_group_grant_store':'6420db75fb49754b8b69b4108ac7a7145d3186dc9df168e51dd33b7072e8cc79',
 '8110_reward_access_backfill':'970255d22c3f296f52ac5a73311f0e022999d228df7d9d0480e2ab72354be9c5',
 '8100_reward_access_scope_grants':'b495b6863cd5c5d74fdae638664bb92e18e79e91ed3608aca30049aa2469207b',
 '8090_reward_access_whole_group_users':'789382103571ffcec2706f46c6668ff8d2eff7f6c63af04fe6cdfb43a0e69381',
 '7110_payroll_draft_tax_readiness':'e4dd705e57e86344325f407fdf5f73e7d50838bc24475f5317e25afc088cb439',
 '7100_payroll_run_company_review':'558adf2530aa3961163841b6df000b3dbcc9af30d21e309258e3b2a72f2b5ec6',
 '7080_job_run_deterministic_order':'7f7b01ba1053bd6a39e8c5f04f50ae429e6553c04fb420d79318b0ba80bad736',
 '7090_report_delivery_history_order':'f185674e4bbc196afed478ad0941425cc994cdfed329de5f2bfb629cda20c356',
 '7051_payroll_read_authorization':'de2c9597fbf2dfa341270b00d05b0b7336a6ea56700fd5800f2b281b361f983a',
 '7052_contract_posting_reporting_end_date':'b878e9a1355f48088c8b80ed5a1b1cd93bc5ef59a1be125dc77d001d974e37c3',
 '7060_payroll_reprocess_tax_source':'7c7aa0905b7b9b6444c5597d3e8bde9e51ac5582ab8e7d02661450b0c3c83781',
 '7070_payroll_tax_basis_group_job':'12f23a15b7786a8d347bafdb0965a00a3cbf5ea8f9e04d320480df0a6d0d509b',
 '6970_fixed_transaction_import_job':'92209b2a6ef6e821f6310a14980b63bc13921580e6e791223b9edd2f9200f2ed',
 '6980_payroll_transaction_export':'517cc9deb9eb5d764d0ccc30d88b0bfdde80c8f8ff3d2deafc8c05583a751e88',
 '6990_individual_import_template_version':'1272094b42c8c60031aa49a99290ed149011f57ae9aab97e58fac0222fc6411d',
 '7000_movement_history_pay_evidence':'4156a103b335c9078dfc4840ffd1dd5db644a53f7c14d82e5fcd3c1f74abda2c',
 '7010_payroll_history_point_read_plan':'aab79f0fad212e57e740e38f1667c2b811889287a409fb2a95adc69676e4eebc',
 '7011_payroll_tax_basis_picker_set':'55dc3af4efef833fc6d1208557b48219d0e0c534144a868ec72450ce7ed48d08',
 '7040_payroll_original_employer_row_security':'c74f60e1f0a25c721c6b4a1b03b73cc001acd33eed980e89060f9d745cf53115',
 '7050_payroll_history_workbook_company':'cd945c7e0f7c85a15853219b3f191ba2aa14e0a565508b8220dea556d9cc8af6',
 ...Object.fromEntries(PERFORMANCE_MIGRATION_IDENTITIES.map(({tag,hash})=>[tag,hash])),
 '6501_contract_company_scope_retention':'3790725363457523357f24369be874a54440bb14d63c1ba1abeed30666a3bdfd',
 '6442_contract_probation_business_partner_owner':'056eb347fbd5aef43d86ff55b8968d1ab4144436c3ac5baa7e8d21efaaf37c99',
 '6500_ai_provider_candidate_presentation_rls':'ded682ab21306480e2ea982b7bcb48337983b50086569268f52e5045bc7beaea',
 '6441_contract_resignation_email_modules':'6d9821ab2bfde4e13da07a8ad648b47f09e27805e993dd367b0badc36816d995',
 '6307_contract_resignation_directory_bridge':'3d9aee1476b60dac984bd763be78af4c6fd4fd9f2962ae19e61961e659d19150',
 '6439_contract_resignation_shared_compatibility':'be68596bde8fb8e26b0db3973e9f04100212b6c9694d27b03624404684ab76c8',
 '6306_resignation_case_communications':'3ddeecf73214d333678979e29d63a445b3841377e4e1f06d4f0a8d51aa001f65',
 '6304_resignation_letter_teams':'b7769b4044d013cfb630d532d8cc5b7fd2c8635662cf05663a4dcf6746eae4f3',
 '6305_resignation_letter_fields':'4bc7b4108976fe43d7909b6c4f7b8fa20076ff9aef6e3b4be34d24c0110e6025',
 '6300_resignation_journey':'130c0b99586bc316ac5203d27a65bfc0a565c4f608b8ab1ac336a8e8d41d1216',
 '6301_resignation_configuration':'6e064c336c441fbbf01017debe9e1a748957976d3d6b2b96470747d07d7dacb5',
 '6302_resignation_postings':'5d26a0f446c3e72ed01861544af395690b08cdce47b9fc739f0b0d7d1b22a4f5',
 '6303_resignation_email_delivery':'52bf3fa8f4430d37fd4dabd2164f00764e73245b38ee6520d2816dca7e03459b',
 '6100_rewards_review_plans':'ce6c91a351f2c5178101da137c601b363b5bacc8b560f46e808b319d54c9f0e5',
 '6101_reward_person_history':'055838fa4f2ccc7110b4cd56030e4e97e9ddd85d8455f1ade581fb74e51345f8',
 '6102_lifecycle_recipient_directory':'b7ba294ffdf0a95439995c61730407dfda7b204d07ba32f2adc15b94a3f7e2e3',
 '6103_lifecycle_pbp_removal':'3cbe38c2aee6fc1297991d4af368bd1f1176cc33872767068a5d3f332cd973a1',
 '6104_lifecycle_recipient_fanout':'130469c2b2f94235223b767c49bffaab6aa062d5d052605d0e34d5d1db99de9f',
 '6440_own_leave_shared_access':'843ded0c0542c47360989ef70f54dd6eed10c1d9aa5abe7cfa3b191e6e5d1f0c',
 '6420_contract_historical_email_recovery':'cbfb44f6df287476b7e42c93c69f2276f701808ce9cc429adcaa425db8fb09f2',
 '6421_contract_posting_protected_job_foundation':'11855741c65e76f5025dc6ecf5f398ec11ca32da465da8017483ad2d71e25bfd',
 '6422_contract_posting_recorded_replay_frames':'1d31a6d7c8ff3b1c60866eacaf20100ae9d228a6318c0e3b1d8ee1e221c5485f',
 '6423_contract_posting_prepared_target_source':'745bff94b485f6eab07068fa37c8af84730761fe474d112a8f3e2879e9ce3e92',
 '6424_contract_posting_bound_target_completion':'bfcc647be0dc06ac1658b52abdb26dc87a7cac5ac2bec4e8e229aee0820286fe',
 '6425_contract_posting_finish_and_commit_guard':'836bb4381d471e5744e8477574a99b221adcddd066e8cc571b908ceb5bc2be5e',
 '6426_contract_posting_first_producer_readiness':'d9b5e3625c2d569a099805c369eb721d0c0ef1a04a79a4aac8ef3e53055a2295',
 '6427_contract_posting_admission_and_status_ports':'f94fd9292674b0084aa5331eeb5b5be45d6417c47ff707df520937b7c9aac57b',
 '6428_contract_posting_application_metadata':'9477f8b0f029ba475830d8174353b77e47ced60d0b7393a8d11d8df82092f422',
 '6429_contract_posting_reconciliation_and_authority':'d0ce6a32a101e8da9f87dc85da2a64158b720505cc36504a090cb9faf340b472',
 '6430_contract_email_document_hr_notices':'71afc04f48fda2449becba50bd156b698a0f5ce5d2f0f4765c4211904d9389c4',
 '6431_contract_posting_org_snapshot_owner':'ba157898e5a35bfa08931aba91362ac43d985ef6e4c2293cd2cf9f49eeefabc2',
 '6432_contract_shared_navigation_access':'8da44c0a2a09dd09681ce5b839f3ed1b4c46f218e1ad76ef432d9fa6c98aa146',
 '6433_contract_email_form_binding_order':'a693631009b659dcabc5654eb205e65df9a05585fed617362488303a9df4d364',
 '6434_contract_empty_opening_technical_finish':'4c121b4f3d8e35a1573aba4cb1a858492f6a035ec2b0981f31502e816841091d',
 '6435_automation_offboarding_configuration_compatibility':'e0c866f621440434fd45ba1c847b28c8defdf0d7cca57420295d36c1b18282c5',
 '6436_contract_setup_fingerprint_setwise':'0b51b7a40c7f76e2d23ca8f9d0c29be655e01fe52763f4b7c2c57dc0eded8dca',
 '6438_contract_setup_membership_fold':'c62d082c718aa7944883ef5beba674bdfe52c3c130673e764f231df8af2f2d65',
 '6437_contract_completed_email_child_context':'5248b84495325150a4fd07ba578b6398da937290cbc755e18fdd8cff3a380452',
 '6374_contract_letter_purpose_guidance':'d33fdacdaec8347bbd30d9cd27cfba9b7bbb289650440815f7bf8658a3ff1595',
 '6414_contract_email_current_set_source':'1d743062638fa9184c8afba5fbd3d9a4992fb1026ca2a3b5de2d3feebe2a2ae8',
 '6415_contract_email_work_archived_company':'6e0c37f61c66feb80f95a312a23d4f3910a2d7c91f79a0047acaebcdb6914523',
 '6416_contract_email_current_explicit_tenant':'5203f577fa7642f3fb140f30ffbccf45673a49382dc7b2f781963e96fa0770f5',
 '6410_contract_original_email_readiness_recheck':'17ac1a87cb677263918a7dbaa5b08e14573d2bdbd62530a0692851c3f4967fb1',
 '6417_contract_email_actual_upload_signal_identity':'ee2455c7f875d16ea99eec561e98e3b79456d1e1dfcb9acf1a3fda755d2e4076',
 '6418_contract_shared_mail_native_compatibility':'392408cf03500a1ad8dd2d574ce36c6e09a08996aaaabb2eb82d0f6ff1f4f1e3',
 '6419_contract_configuration_directory':'974118bc835a2ac0508bbe4156436c1f4a462268f828a572c6a1449a7bdaf72c',
 '6409_contract_unsigned_email_form_sources':'023348f52876533cb0e773211b08e271959368d898a3b7edf572d62c8924794c',
 '6411_contract_form_native_field_parity':'695077fddbcb4163712b8c49fb6d34eeddba1cb194394c5b43c220471b485d24',
 '6413_contract_setup_preserved_definition_review':'e0e1e6ba6d0ebba90b9b78f7a789a5d67c7f4d84f9a80dbdeaf3767a20f08e66',
 '6373_contract_email_assigned_work':'6a6ef5108fa9473f70dcb2e539447d945a1432b45d9512f705196cdc0c782d1a',
 '6412_contract_setup_ending_email_readiness':'6e5c07eaff52a882a8c6342d0ceb8a9e58be6c74042b05533fdc95dc609cd804',
 '6408_contract_email_prerequisite_state_binding':'727905457b70345256b57e0322bbc55a0426a61f1c3b347d6140da0d579eca7f',
 '6407_contract_live_form_source_owner':'b42fc02e1df81cae00d8c73e8fcef98d0814d3d4f3ca3abece3fc9d38a3373bd',
 '6404_contract_intake_paged_read':'d69268f3cc938840b6984cfdb60315e9d670ff76338ddeb8e30c31428730eb17',
 '6372_contract_case_fallback_receipts':'5a4a0c1c3d3aa5694ae47a8c7f31ed6e7d9eb2022316f1ff4c80886c3e152b5a',
 '6371_contract_case_progress_explanations':'6fb83e2629a5fc599e51f253d3cbae894f0273fc6cbfd0955c798d8f05ddcac8',
 '6406_contract_email_recovery_callback_identity':'4d7e95c4d9a6e01e4e1867c9d2c99a2e080abc3108ccb539750d9266cf025534',
 '6405_contract_email_recovery_guard_identity':'fad87425ec2e8719eaf3f4ffcd92a586ff14dbc82c3e338bc73f0d134baf5c4e',
 '6403_contract_canonical_form_readiness':'199588e0599c3478027e43f59c40a7606671bb30fe8245fff60652f6551c039f',
 '6401_contract_email_required_files':'a429585538814d9751a6a7a86fe23c433682a54d773c612ece427217c1093b25',
 '6399_contract_email_prerequisite_recovery':'f6c20bbdc4e28a5cb31036ac376e7587bd7b77ca7952d397a1bc7f04f57a4f36',
 '6402_shared_email_guard_preservation':'3d7f565347886acfe1ebeff78f1206a1d2bc61387de4e873bf7d86d05bf0cdfa',
 '6396_contract_published_form_email_source':'d658a65e037260f1864ede14b7c048ee93f7250b888524d593e89bd9346ab0d6',
 '6398_shared_email_explicit_tenant_start':'9a03a79f90973cb51eb7e7b02e0d5dcf3ea91f38afa7063c4c67ff3a053fb30c',
 '6395_contract_form_current_proof':'44643617420c889b1f18743b99e3432a800020e8fc70db0b414b1599464532b1',
 '6394_contract_email_document_identity':'595f8d9c1078dffb16a2aff0524420c10f702b9f4fd02e885f07a60a3e56b435',
 '6397_shared_email_materialization_start':'156a7948da7836d8e9e9bbfe9aff3063be26586c726b142d5f3836ce390ddc7b',
 '6386_contract_system_private_row_security':'fd4816c1a9660558a966755e4b2dfd9bd5f72780bf4d546a3c900fdbf896b3b2',
 '6385_contract_digest_queue_capability':'b352d4968c10b3ecb8595a6a0f9828ce242e162c4a5f8566b02126aa174787ef',
 '6384_contract_accept_no_matching_workflow':'f21e2a3ee02e2f17673dce57f3320e614236c17e8efc31e32284ecdf6d007767',
 '6383_contract_system_provenance_rechecks':'2e0c3fc8e1e1952db417de76c3e1a61243155b94d940f7f389ec2ec748f8d2aa',
 '6382_contract_system_mail_digest':'f0352956ff1a038a3fda77ee27c596e9047af5f480815e478f0b31fff2741be8',
 '6381_contract_system_period_events':'df371a0e3532dc25c4f4f69b3e8f5ea96388382abfae891d73d187de550d1921',
 '6380_contract_native_system_kernel':'28983d2af360ba36f4587506df918cc471b338ea0f520db990b2a8e8641c6753',
 '6379_contract_starting_setup_completion':'05ffef386dcc1c2f7612c700ce2d3be58185525f730659f4f507fbc29a78ce80',
 '6378_contract_tracker_attention_summary':'9446565465c8c8f1ec25cbef7f93df6672a03437a7b123b0237f7356e8cfa4a1',
 '6400_contract_manual_attention_reconciliation':'567a501c1dec9dedfd69132626f645e5a0fe489ec09998c981972f22e0bd0975',
 '6377_contract_routing_check_names':'1e73ccf6a9d4d28aa1c206211dc9d53d92068c5b0c18756f86c63d6861055fa3',
 '6376_contract_template_draft_publication':'5add71cdc647ff5ee6200ed435a2d75429c5e86b5158a3cadb70761349e2398f',
 '6375_contract_template_lifecycle':'57bd8be55c0c646ac8b541b1e5e2b796e82072cc9c0564b7d31af2c08630dfe0',
 '6390_contract_email_document_readiness':'56510e47526ce0ab815044d283ff31ed1af1f8631af10f306a0c720bd2f2047b',
 '6392_contract_retrospective_ending_legacy_owner':'d34c7ba568e69bab197b1cdbe3112d24386b5e26eed5775d21566dbeedc6e681',
 '6393_contract_snapshot_native_binding':'aa5900c654a63ad8607084c7245f7cc4d2536ff4ec00402190fa5c88430ed708',
 '6391_contract_letterhead_fallback_evidence':'2f041a122bb5090369d27e59559c5f0d6342d90917a900cc3300837558c9888a',
 '6389_contract_form_response_actions':'e66c1c391bd35cb673e6e5fbaa40af3d9238a5a2e367530c17f56e6d215f1ca8',
 '6388_country_owned_document_sources':'e15604398e043678562179c08a53c8a534164b121fb1b2c89fce6e2a80bcfe00',
 '6387_contract_form_response_owner':'dd0d8981476f558821116f5ced16586994934c0aad1f709dbca2294f4470065f',
 '6361_contract_shared_body_identity':'12d630f93077d139a26a52c4a227d49edb2879e0d382f3abff8a89aacc468314',
 '6359_contract_shared_release_evidence':'8fc880c2d4d671a3b92190a5a933814db0dbce7b725244872466acfa00089111',
 '6358_contract_shared_manual_workflows':'4d3e71335e2cfa3864b7b0980cf7fe2d174608717adb1cd8944d2d089575e9c2',
 '6370_contract_work_case_source_anchor':'14e0235cbff2a0cd6fe97acf26a47b32b46899a485efe6c7a440ef9a1df75a6b',
 '6369_contract_tracker_scheduled_period':'28fa547dc48d49d488328cd6fb71229ab4368596b15d5702cc5c6f221a266d46',
 '6368_contract_work_exact_document_join':'d8b115ca57db54c5c7b87ee92dae948af13b557a1e385f073d9695d0413a7855',
 '6367_contract_ordinary_signing_company_gate':'cd7f5ad4d52dede9a0210796a92c10ed9721fa8ba7fcd37e68e8ea1519db13f0',
 '6366_contract_posting_durable_job_readiness':'d6d2471e14534c8b8e68aa0fba0d0d4e3a2341db2f027cd88320884787359171',
 '6365_contract_posting_native_completion':'b267d52c086b6dabda037ada30eb5902144a236f873916cd82829dc9e7036e26',
 '6344_contract_shared_email_task_projection':'6796ee897abfa5c088b1f215afc5889cc6d1d2b3557d0f0deaac710fb23c4214',
 '6343_contract_shared_email_self_binding':'d00b83a2300a3e26a25b79150d084d61fa224b688a43ccc4475b4e854d74c6d4',
 '6342_contract_shared_ending_actions':'26b4dd8d55fda25ea1f97f8e950243834555a4bc87a0110361a30d4d97c9cad9',
 '6330_contract_shared_ending_handoff':'93453d2576f82d89f1007e0d558d55ca4cd4c8de7175059ccb8faca66390d6dc',
 '6331_contract_shared_decline':'f8c314de620cdc82f282d35908b70677fabcd2c9ad81cd2753d5a27aa80adaef',
 '6332_contract_shared_offboarding':'cbd497768b3ea5731c999dda3cf9ac3389fefd8612352186e4eb3620ca69617f',
 '6333_contract_shared_email_document_lifecycle':'0e53c15e1a2f4d8be4095f1fa4e3baebbde9007bb5b9ccc63f41b8b2baa78cc7',
 '6325_contract_posting_receipts_and_tasks':'97f25f6436ae0dc36e62eaba6cc9432b5a71d4ad47774b70aa916c430f58c6a4',
 '6324_contract_posting_projections':'81a74ca3dbe2554756574c7684273a5ff7be69c615846482e794408459ed79da',
 '6323_contract_posting_movement_authority':'3d77156d9159d3c6a972a1bb6369daa057d72d5536f201c377a55ee1364449a8',
 '6322_contract_shared_personnel_postings':'54a543202440caccc4e32f50eab39eecf76ae2497f2df850b6d6f8af02f793e3',
 '6364_contract_posting_source_projection':'c4b3003dfd78efecdf4e1f9674769dcb8aee9701593bc327cdba24cdb28e746e',
 '6363_contract_posting_canonical_assignment_receipt':'86d530dec94eb6cce45039e05adfba1a3b671764e5b8e687f1e5a64747f0b977',
 '6337_shared_automation_email_asset_delivery':'96c9f4fdbb02063c6335c1d7f83dd5273d94a33515159a883712f7b30a68c925',
 '6335_shared_automation_email_assets':'35f2cf530e008e6c47bc48f36640cc3f328a072ee29f73bb6523c41295485d66',
 '6345_shared_email_test_asset_source':'18e936754a6784f14911a82ea9654c2f3d8d2e9278d1d45c6663ce9c4e81a883',
 '6346_shared_email_case_file_pages':'374d4ac7f8b47ebbd07bbf05374ad89b72cb4eab88e122d34e6a7f6301068c3a',
 '6336_automation_email_test_self':'2f14899f4fffb1c84cf20d6ba60b282b8f443a53471342611648583663a8afcc',
 '6334_automation_shared_assignment_groups':'4b112e626b80a509c6687fbfd3153bd56bd4ddfdda5cf1fb5c236f8bb9ff86f8',
 '6348_shared_groups_preserve_members':'3d5b0933efdee689848653da194bda914e93e7a94246c3b1345ad684e9e7ad9a',
 '6349_shared_groups_member_identity':'970591319022c650ce991c1ff6be1ad6ed7718fd8e7679f0dd88b7cb92fc4873',
 '6351_email_test_authority_utf8':'3ba274eada4346d5cfea1ac8dbb154e2f01374dab24325e45c9fabdd176a8186',
 '6350_email_test_current_human':'a3cd7270229682b341c50f05a7ef50fda655dcbc76d4deda66bc82b414318b0c',
 '6347_probation_shared_email_asset_proof':'b0deeef4ccebf79b41f57c8f44753c67a8039b50eea5414541ab87f81050bb15',
 '6362_contract_shared_work_page_null_guards':'51ecf59479ae4516b699ef3020b08bd1ea4aa6eaf9d4b7ac67ff80c1120a547d',
 '6357_contract_shared_legacy_inbox_cutover':'7e03b54bd2375278e32aef835d2e88bf6fb017145bb3bf488ebffdd0a6dcc32e',
 '6353_contract_shared_case_references':'420746f8e5fc37017e9a87c125cbd457b67e4f99e35bad4ab058c5f66b450319',
 '6360_contract_shared_native_intake_guard':'2e3725db72f7f2a080a2a6d0db9fcd748e800ab2700e65616681c951732419c8',
 '6356_contract_shared_work_page':'f18a09d0a09539f502171b5d8e201298c75e627869c613f5cc90c9c0b71c0dca',
 '6355_contract_shared_period_history':'df2f4fd1dea25a1461fcb9e83bcdc21fc5d5658e6b9cb9618fb0f4f0807bbecc',
 '6339_contract_shared_starting_setup':'115b3dcb22d478e7e106a3bac40c8210ca925cf71bcfa726fea975090a42c2ee',
 '6340_contract_shared_tracker_retained_cases':'3d9992098d14c60bd6464b58b9a95a631238feb0bf09b0f4de019ac521934ca5',
 '6352_contract_shared_virtual_period':'d8686bc5d8eb4b862790f32b8a1e088aecf12d69f9a52a0ce0c077b7c2349018',
 '6341_contract_shared_review_wording':'557fbe13eab31a62eda92dce6e6bb33b0c82139ac3d1d547e4e5366bd41197aa',
 '6354_contract_shared_directory_and_signer_caption':'b76119936a00827c77ec3de038bf3fa3bb61d439559257b4795b7e83e885a0cf',
 '6328_contract_shared_case_workspace':'d463af063a32e5abbba0485bac85c2eade319e1363d40df6ccb4c11c688e4eba',
 '6329_contract_shared_assigned_work':'8880d4a73eb8b577e06ba4aec4d139b1bd0c693b8997e900b4d7dc1946c07d30',
 '6338_contract_shared_tracker_choices':'ffe03a1ed05a62c27ec5fc554c50f0fc1cff854e2dc21ff2428c7db49a77a65a',
 '6327_contract_shared_period_open':'ca6b1667583d3b8544f1a6d8b4eb3168140d67a9fc4c916b9fa98b03f2c49c3c',
 '6326_contract_shared_tracker':'b20ac0a47fb09b78bb02f71566726d0c3b09bb4f574d0e492c85cec4730a0daa',
 '6321_contract_shared_email_notifications':'dffc41e7da79471a45e00cf2fc8914107ac94978e856d40b863eef510f0a58eb',
 '6320_contract_shared_identity_context':'52297a99fc31f991954be72225bd15b1929de02fe0c798558498fb873f511345',
 '6319_contract_shared_worker_binding':'06f410b065580e27f79add6d988e0b3aaacb81ef786416ed395417860885d1e4',
 '6318_contract_shared_execution_adapters':'f166257ff49068e15adda1a78a3070df1661fb65fd67e08e76d1b65643fd10f9',
 '6316_contract_shared_signing':'580fb0f986a84218b127dad7276954331eba90e1398b3b46a4ba4f2b47a68c9d',
 '6317_contract_shared_decision_identity':'5e83fffd290b7cdbceb5d01b17c1b64241228dd905ac4738a721f3798787772b',
 '6315_contract_shared_commands':'e8c5737b8b0757fd2e3ce5c84b572a0933770fac76c6774d799eabcee91699d2',
 '6312_shared_email_rich_body':'96dd54e4b9bd66c015296ec0874b32c6de2af9af7c40b6f5812eaa7d3e408754',
 '6313_native_contract_counter_and_cutover':'caf0bdc349aa0f84c0edfeaeddff55f15318d235ba100c450062e497b929a9ac',
 '6314_contract_shared_projections':'02834a55469bd12ba44b5e6e299cda8f9374f4c22451b69958fac65e32344b25',
 '6308_contract_shared_access':'08671eb8f4654fb52af284d4202fc56f98befc38bca4bcab5b279cdb531dc756',
 '6309_contract_shared_flows':'12ff6216ebe82fcc0456ade8cf6a6f40d4daaf101782aa94136927e2f4f54382',
 '6310_contract_shared_builders':'c0fda7bf21a7d01dd214b7527736910eff7e0260962e1f67efda36ab2ffa97d0',
 '6311_shared_document_templates':'adce2251c00b32bb1913ef5c385f40782fdbb2c28274d3cc611c4305f77c0e12',
 '5779_hire_company_allocation_review':'8a157b18ea8fe5ebaf5d86046f7ba03dd41e6532c03ef2cb7799beafeb4fc8dd',
 '5772_movement_employment_periods':'9a66595ca046bdf0bdaaf0b51e1b87cfd8811156093d37464ef854d36b7d4ef3',
 '5773_movement_payroll_protection_and_delete':'3f54dd21490e301f4c52131d449d32c883f482d67025df610fe5b84c83be1897',
 '5774_employment_payment_method_history':'4e68e7aa1c2e66f605938fef0e59ce86a137ecdbd061c0f3e5a3e5a48ff6c5d8',
 '5775_movement_payment_method_field':'3841610ec8f01675b16ad51b9c9523d77146f8c048790565d9862510909d3155',
 '5776_workforce_payroll_input_invalidation':'28624ba957c14e02dfb7305c5d94b5627be11d4cc66f65e8903e5a921436589f',
 '5777_movement_closed_payroll_metadata':'bb1ed221d194021c059392f21ad7c01c99cf9c0b05f6698b4ffff6579c2707f4',
 '5778_movement_payroll_windows':'789c93999e156c08f6cfac5a79f5f58071cd1f834778454238146809e1b55106',
 '5850_recruiting_partner_role':'eebd1f2ca17bdab497c749fe618dd97cc19bc84c13214970924d9b895e503162',
 '5851_recruitment_core':'50ade8ad665ff40990fe01f82a2bf69ab09bba9093adf38fedfd543557fe20a7',
 '5852_recruitment_team_interviews':'2b929096989e751e6a16a099e6ee234bc53f48e11b769ad112fecba8abaed056',
 '5853_recruitment_offers_hire_handoff':'e97d87dd5fc141ca3c529a03653612ad64ab10af50e128a970a03e6f8fc26817',
 '5854_recruitment_requisitions':'87315d09532f209ee171f1c006f3bbbe317afffa7c178419cc47a3e05021fcd4',
 '5855_recruitment_candidate_privacy':'d96180028d4f297b8bca24559371a31c0cacf8536dce17d787a6f952b455fd74',
 '5856_recruitment_report_indexes':'b9ec7362f649324d4289b04c3571f3a2c26fdc40d35755301438f2d600fa9f31',
 '5857_recruitment_referrals':'52268ed1b6025e4748d788f5fd2a34bb17a6e67d45c19a9fee4f08c2c27668b4',
 '5858_recruitment_careers_page':'98c5e6ebdce10aa7d6876e95649cb97a823e53393a5961b0e1dfeb6954ad3501',
 '5859_recruitment_tasks':'83d93ff216193d0c366e40d7f8f2766502da896691cf47acf2606a808bcf054d',
 '5860_recruitment_agencies':'0cbd79be27f4d9237b76fcf7371ed4b576056d0320899a98d3afc32e40fde681',
 '5861_recruitment_screening':'4634b96c652e9af3c93c2d851df15167224f002bc077619c15b34f74fc717f27',
 '5862_recruitment_background_checks':'0d0f78f4b2772fd2a56b800994c12a8564685e54de308619cdfdfb05b823df21',
 '5863_recruitment_talent_pools_blocked_list':'35ac5bc84226ce430b6eb0fda5292dbede0b80bf0b44dd36ff45f678365223ab',
 '5864_recruitment_consume_invitation_access_lock':'63bffaa21c801d211f8fc08e8b4a2e58b9e98c621398cced8e0acf49a5163180',
 '5865_recruitment_custom_fields':'c81897b94de393def5bf89139fedacec1b9042b81750d89bee19caa46ef8ea7d',
 '5866_recruitment_position_templates':'2f088777563f7f2053f9cbb5d0a311bb7ccd7b988465648621850e0e15947825',
 '5867_recruitment_import_export':'a0421e162e797b31ca1057992cdadb4c225c98058b960b10c2e4ef2ce202ae61',
 '5868_recruitment_waiting_limits':'0bf8c8d9d7561cf1d5ea5b6aa0bc31aa549c216466696f52e84a520371c423ab',
 '5869_recruitment_interview_setup':'e7faa04d5e1e842e72a286922aaf0a9da6cce3ce2d2abddea806eef3a73886d8',
 '5870_recruitment_candidate_email':'275b56b2154860753dbeb809e93c1382aa9441038eaa7be96e7c3fb3bb945a5a',
 '5871_recruitment_candidate_email_interviews_offers':'e8933904fb9beaf918f210bd9726ada6540ae9eb6ebe615a54c389d6c6494581',
 '5872_recruitment_careers_verified_applicants':'f8c4281e296559a7fa4a631bed7d0561b47c69f095cf157c1ed4acb071dfc205',
 '5873_recruitment_candidate_response_links':'0f85a5648dc481f172caa26c6291d48d9146ae8b1489513ce2e495a91a307f4b',
 '5874_recruitment_candidate_survey':'f7476efba283525ad916f21ca502f8e0dcbebf192e2b1569a9fdad5a6ab931f0',
 '5875_recruitment_referral_rewards_agency_fees':'39cdc06b4fff3afaedf50e8061a22420e40fb1bcae89bb42545e1d8246ff4575',
 '5876_recruitment_ai_match_summary':'d23289bec17b303e15f1ea36c2e4f0b72b14fd3d6580885485b167ba00dd8c47',
 '5877_recruitment_agency_portal':'f92d2277433ba41add69ab9574e7f7309be68a9c699524488dcb7ffabb7a62d3',
 '5770_attendance_workflow_approver_codes':'f71cf33a9ced5f4e1007de02388a858bd31c64006a422352193bd7c14e367ec0',
 '5771_assistant_legacy_index_shared_access':'433dfd7549b496b034bdeaa2c06484b700b5dd5647213106d68487f0b485c7c0',
 '5761_probation_automation_recipients_and_tracker_steps':'c39e471adb80e51b56466c264bc6546dc6ce48a354e30d8e9ef3629a82b2184b',
 '5760_probation_queue_kinds_and_pbp_tasks':'c3ab5ddf4c702dd1ca947b3a350c7e852ab8699524c9da7fcad11f19887cdb59',
 '5150_attendance_policy_dated_rounding':'f1549fefc467398d9701ba5428e238134a8ca248fb645046b4b23877280e3408',
 '5145_ai_attendance_on_behalf_reads':'45f46d793d836371aebc7d7e20bcea000edef1a6e517367f8deffd59dd2ec9ff',
 '5144_attendance_lane_security_review':'a8b3b68d4ff8faa0f3f69f62089be537c1c8a7ba4522aefa5c3a5e8d314569ed',
 '5143_attendance_final_decision_window':'e048acb77ceb8115bebc25365c5f0b7a53a9981c7b2533312c0c460e5f6dca9d',
 '5142_attendance_on_behalf':'f6e733a3388ff70ffde812ce669b42b6a55decb3951584a8d8d420100d061125',
 '5141_attendance_workflow_escalation':'b578fbc0588c783b9091ae12753701e5e3322fc3fe53cbae60e5da18ce66ddde',
 '5140_attendance_workflow_cross_company_pending':'3fbdc8541c9ba5b9b03d7cb3a0e212df1db1b9e196822db575cc186bbb33c4c1',
 '5124_attendance_workflow_skipped_levels':'849dba4bf7c3aa39e45eb7f463ef24301a2eea3b10a781cf39858aa218635c6d',
 '5123_import_history_kind':'2da28686e0f48790491ed9677813be1fae9a71f1e9fbbe1c9b51786f401420e7',
 '5127_import_log_actor_labels':'1f90bf32091400f2ec667a8538802248a90bb1336c869a8b8faad349b2530ce2',
 '5129_payroll_history_effective_reads':'2df235f08c69d3547847e6bd8a3cafb1f774bc051ec51b2c2fcf50d8d07596e7',
 '5130_pay_formula_ai_draft_job':'842cf4996cdb4f3d0d8f26fcc205e774d5937f0d612122dafe2b5254e16e84ce',
 '5160_sweep_swing_thresholds':'5217e41181c030728ee879b45cc683c39bc9d7b9c7aed44c4c4abe88a230ee48',
 '5161_leave_team_minimum_present':'fa4c016e8aa6d259e8ec31bec4809c88b46f50dfd157d9ddaf251568623a4660',
 '5162_teras_loop_request_acts':'1b92edf3fe85d66954e50f5677bc1cf5122f8fe92faf22db636181c5ed8503f8',
 '5400_rewards_direct_configuration':'0e55f9de5d62ef07719a876ae208d9206ebc43d716c3bbdba02094a3cb997c6e',
 '5500_rewards_limit_controls':'3a710dc0103dd39b50c734243fd7f2691d6f08dbfb5d94d388d7664eb7ef93b0',
 '5520_rewards_role_permission_grid':'e603208c9cb9ada2e35a7338ede22637dcf886c5763912e5273adce0fd7ce172',
 '5540_rewards_offcycle_company_balance':'25bd51577444f2cea0a0c53a231156f591c6c2f0f0ce56e293aeae9d054850aa',
 '5420_rewards_dashboard_preparation_notices':'b0882911ef0802d34e67408810dfb455e935f25de54ac563460cd4b4755bef96',
 '5460_lifecycle_v9_email_recipients':'117d86c07c68c2bc658b4a33e26797bf23b040ad998fa948dbae1ad1307ef3d0',
 '5480_offboarding_items_assignment_load':'d5dc8975f26a9091f1bafd089aa36619b30eaa222b02ab09538ec63397d22ed3',
 '5560_rewards_limit_controls_role_level':'04d12b358fb70088e9bd9be95b64aa5014068a80035bafc5a2b605f5a308c619',
 '5580_rewards_config_owner_paths':'cf51650518408e4c4e5cc22823924b6fbcff130820be63887ba951f5520e60cd',
 '5600_rewards_config_editor_role_levels':'06a383842db72810be80aa8b276fe10e66236328afe8d4c28651b3d147792aff',
 '5620_rewards_config_grants_creator_lock':'8e322e3dd748f0295456595001e28b418e87a810a80577c821056abd1528538a',
 '5640_lifecycle_v9_email_hold_company_tenant':'66d191aaee14e910480bd7ce7240bd23a76f02e57c66f1c129f40b2562e7d6c7',
 '5660_pay_component_bonus_epf_bonus_2012':'b61c1f10cf2016da97ad257cdbd7b6f8ad8daf261a322fa5260dc0c54f6b6ddf',
 '5680_payroll_history_dated_company':'664b422a2a2128357932b0e0b036fa69ad731eb6c31aa6c4a8ce2a5b6e080faf',
 '5690_information_payslip_snapshot_from_history':'c0ea9c5f84f2dca7466aabdffb2d47d8af6ebd671add371ee49f00d93aedb892',
 '5695_employment_rehire_link':'58e9b0b1f01d0f03e2815ee43152e0bd0137114f7cdf1d79ace22ccb899407d6',
 '5696_information_correction_latest_saved':'235b556dd8c67cdecc2b5bda3859a627ef9a6f719766e36ca97b041fe1258f3e',
 '5740_automation_shared_definitions':'72baaa106846be4ede55607235a4555a0a0f38f6f0958183077c9e9f6dca0569',
 '5741_personnel_postings':'bac24f1f803408ee29db5915e69d47a72f981c45b5b6c5fee469831dcb800cb5',
 '5742_probation_settings_scope':'5b21bd348acedd68cd3267a973a8a62ec9c4f953ff7230e078db6ce50037655c',
 '5743_automation_email_templates':'5b82f328178b8bc5357acb830eceffd89337e13dd563eaec8f931f1f29bce3cd',
 '5744_probation_case_at_activation':'bade792a24fe3f31bc5c8afc1a40404d8919313711a2a050b1c6083b2095494a',
 '5745_probation_outcome_override_event':'450ad5d958411186348239940f3f16302bc17f7642a6e2e6bb3a63212a41a3ed',
 '5746_probation_tracker_scale_and_extensions':'6de6b3a28d10dd05bbb6dd37a84d6a30e42e67748636514ff94c4d04330b6432',
 '5747_document_signing_review_routing':'7fef112b3edec88c5ac54c7a17d8fa8354a96d618e353fa7b24894c925fc20dd',
 '5748_automation_runs':'06de500ccad8a64f68b37b7bd211404f2f717837b511949cc75aa16c8d733065',
 '5749_probation_delegation':'a57888eba4421d3ca4b2a3fdbe55065196005cfdffa7ed011615c6cef93e9dfd',
 '5750_probation_tracker_plan_robustness':'5acc2142a000baade0f4e01c5345fbc1114e9cc980f3a62689004cdfc9851123',
 '5751_probation_queues_and_form_routing':'378318141f25744883a7be53c5435f12acec38c60558bf24eff550d234809134',
 '5752_probation_letter_routing':'c8fa1384eb8fc2eb4111a00ae1210fff9f01ac5cc1687ae22ba635b0f86bb819',
 '5753_probation_outcome_automation':'764d407852799a3f0722417f062a602e996ba7907fd2e88d1005c563d748df93',
 '5755_probation_routed_assignment':'f1c0d942e5649071ff20eafab362dbaf363f2c1dc461684444d00480a3a81ac4',
 '5756_probation_form_approver_choices':'58c393bf5583abeb5a46bc6078ad756aee0691f24b3d68f80fec169218fe996e',
 '5757_probation_legacy_workflow_move':'16519f586b1f89c69f3758ac41cf5456cf4ae91bdd768bfe973e638982e86d21',
 '5758_probation_routed_overrides':'824f6d210d6d9361bf4132246ea40b4662c7e48cee8a67a4af269cca6740ec35',
 '5759_probation_employee_own_steps_only':'df0d15c2435048949c6436329d19db429696906dc2a8760086d9e8688af440f2',
 '5762_probation_form_import':'7accc885810776b61d2b4b5c292798f62aad1f2434280d80cc787d2946e8215d',
 '5763_probation_access_roles':'3a0bae544f30907238605bbf59f79816a130b08b886a2c9904d9ae137d8f9e40',
 '5764_probation_routed_holders':'30f0d7b6c019127bbce33b44061a88c092ba12c803d307cd19d828bdcba9826a',
 '5765_probation_letter_signers':'989f12a1f048f924609e6c881c476bb272f256695e8595f7436f1c3f65adfcd5',
 '5766_probation_reshape_company_in_use':'5f47f0f77e115d29927b9c227b03ec79c5b726c051e31303f14cdb1ab70751dd',
 '5754_automation_email_delivery':'bd1dc53c5461299006b240e7fb3fd25801a5aaaa3b6807be8995f858ffe57c05',
 '4800_ai_shared_leave_groups_read':'774dce41ba113549ec5415586d104b8d5b7712934216f2beb4d9aa0e9f00ffc5',
 '4601_last_login_event_index':'868e30d4a2840d4939a46f303ce999b2e041ae3cb6823eb8b712179ccf7d5788',
 '4600_attendance_clock_policy_group_scope':'b30a62bec597f53266232abe569a040a9a421eaa2239eac232d0e44041352be6',
 '4200_employee_loop_action_digest':'8fb9906f3f5a4828507a87fe0e162826ccbbe76430e4ca39993e9ab1301d967f',
 '4201_retire_attendance_formula_builder':'7929ff4d341d96873c3d7c7f0a6c7253674816ed65e9b8d44171218377559778',
 '4202_attendance_clock_policy_revisions':'4633648e6d0869af1205dcf0911c9b6a02daeb177a16c6a89c5d5bdccf758df6',
 '4100_rewards_review_creator_independence':'2b985ae73e3da8c1ce3e7015829734632bff6ac550021dc644c59b9603083dff',
 '4101_attendance_formula_company_scope':'60d18c40db8d2f8392c81fa5ccb7cf05c12d6448321e744ebbc31605574e28f4',
 '4000_attendance_workflow_lifecycle_scope':'62759d27e18adc62dd458a18d7f1525f9ed2ac498ae58d7d3884f9f200cc0b1f',
 '4001_personnel_employment_filter_projection':'a7cd7536bca8d1b271d6f08eecd11242c4b56e9ba492e57e4b50053737d1c9fd',
 '4002_attendance_prepare_review_only':'c4b5b39f6eb241744e11eb49c96eff188efb11aa3cd5120f4195d2c1052bec36',
 '3900_individual_transaction_calculation_method':'f6f4a31109f66bc5c9038315e249829c2655b870db98a9cbb1ede9cfdab958d4',
 '3400_system_label_company_scope':'58067b76694141c5fc824c66acc24fda05c273dd7d3d85654418e0f52a01b69e',
 '3706_attendance_formula_overtime_binding':'4a46111e9d07cdf8a2167e430ee6c79c78e9c049c79c6c13544ffc68ad39d153',
 '3705_attendance_formula_payroll_source':'50263e2c7628a10a894c4f2ea7e9f912faa7d5b83331ea5b8e7d542cff8e31cc',
 '3704_attendance_formula_results':'f238d8b8893833ec71cd08691856b68b452c37e4444eccbbd241bdf73d3c391b',
 '3703_attendance_formula_versions':'d77ce2a318d153b61f3804defe9858d33649db14ceb19764448d8c2a501a4702',
 '3702_maybank_payment_arrangement':'19334a66cee1af68b561a8a8795dc74748e5825507f268d0138f7aff7cd91dfa',
 '3700_pay_item_company_applicability':'ff67d0990fce26f759b7d0e07a6805aced04e70af893c98dcf41c23774aa9c3c',
 '3701_rewards_unit_preparation':'4d8969bfc0b8f134f8cc01c42a738eb6cc4babdcb1ccfb0ec824a61d9b9fee11',
 '3100_pay_formula_saved_availability':'7bc0ab95aea27bae36f9be299784d3d391b4a315aa0302a9c42c2dbf9996b1b8',
 '3101_attendance_shared_workflow':'f32d12965f2788dc673f0c09e128996a653341bbcf6933e47f211da021617169',
 '3110_attendance_workflow_owner_rls':'39fc4b31666120cb4befe263b8b30433d6752dbaa52cda6cdbe350b3077f8f16',
 '2106_account_management_subject':'d4bbd5d20d9b40294b31d022a3ec0cf29e9a290f10749493c4934db31c5cdd67',
 '2107_probation_module_permission':'da94777be8e2b3f4365851eb785a64baaf9c54e9fb64808f7c72379ee94732f8',
 '2108_rewards_entity_classification':'8f485227fba437d5a24bc8b762630c670c38364d98d10e85802ce6e05bddd1c6',
 '2109_org_chart_roots':'71354dedee1e268a87846e5e983c267f4e1ade19704f5116e476dbc0f784ce2d',
 '2110_pay_formula_personnel_registry':'049f95c71a155eb95846e2d44d837624f5ee07c44c8911aae8e68188f66b9dc8',
 '2111_probation_personnel_mapping':'f280a7cf60fc1f3be24dee090fd8526454c6e65200ff10eba0728cbce82e5e24',
 '2126_company_organisation_tagging':'54e259de501c50db5c5cf930ea4e0d23c85a60e603d6ae7569b572365c83effd',
 '2127_personnel_filter_search':'ce56780cd696e805c4a217316b9d36bc411cfa0f8a5015c53a46e7ff9b606283',
 '2128_organisation_account_admission':'c239e97d982c0e5e2075e30c5b431ef03f8f61ff367f6660602234a6c74dd62d',
 '2130_approved_company_retention':'6d549d157a0c21f1da680daa1546cd45bd2f19187b8d7a9d9a4dc56482d68d2c',
 '2210_personnel_projection_reuse':'84665a381ed31061437c601197d9a9f8da5f8a5573abef5c09c0603b4546d613',
 '2013_payroll_learned_baseline':'bd490fda5f21c713262ecc6c8a29e8ed5dc88e0c963e201be7745bdc5a351da3',
 '2200_job_architecture':'85a609473361238e5aa44aaaea0b788cd0b8d354b6fd67c70be3c3506dd52a64',
 '2201_job_architecture_documents':'54bdaf9bf1a810fc5b7304813fb396a1a3640d323c2e9e2cf236cdf184cb12f7',
 '2202_job_architecture_profile':'2d49add7961177b8032cdf891446e6d4758c4e94e53ed957406bb7fcbdf3224d',
 '2203_rewards_libraries_pat':'f03d8d83b009054cce059cb9b87b35d3ea97bb54a6d63d96e311cfdffc3504ad',
 '2204_rewards_plan_setup':'311201ad2e3e745ea142e6ec8ea275887bfd02097e009f81c6a08ea7ad06e56c',
 '2205_rewards_review_creation':'37ffb2122b551cb7e01c5df2b4765d0ceaf1af030da2fb8c8c7a2977c3dbcd53',
 '2206_rewards_role_permissions':'30788b82fa2a31be1168596e88bd59f73f42db79040f341463e907443aa7edaf',
 '2207_reward_advisor':'be660e08105928d50c81775a9f01eab3a5c1a572dbec9e1a8929f682fc68ef6b',
 '2208_rewards_uploaded_awards':'97012d64969a58fe52f611aee883d61822e3021d5ed49bccac276f217119eefb',
 '2209_company_registration_classification':'9685fcef72990612baedf333b4af3fe8c4d3e0a6ebe9611bcc7eabea466ad0e0',
 '2211_company_retention_approved_expansion':'5e336a948b9490d9355eba65d6f341618334a031c7bdc66562ed9139b7c5f0c4',
 '2250_rewards_whole_group_grants':'dc3437a768104a0be69f38adc395d7d814efb01f0feb66d7fc1af84c971f9e27',
 '2251_company_display_group':'3015af6a8183b9e01fbb42c165fe2ce83eb6d167d0b7cd61210144cd6d292a8a',
 '2300_retire_job_architecture_workflows':'0baf5adae50036cb20634ec362c1302b8c6c45f38ec8610f68e5c1bdc9ebedda',
 '2450_personnel_search_projection':'4e349dd20f6d55562ada2709b092543abab69390a5903a89b49407ed29357fe8',
 '2451_personnel_company_filter_choices':'06e8f11ebe34c106bffba5985db366258a72accfb31ad931bb0825fbd0fe23b6',
 '2404_payroll_reconciliation_remark':'a0b5e3df73af733fd19ec72c1333cbdf21e9a932123be476ea86b4bfafda3974',
 '2405_rewards_review_activity':'fb8f6d1be9e24589969329324174f74a2c3516dedf041ae8dad37f60d19afc20',
 '2406_payroll_reconciliation_generation':'38979689c8df2b486fdd1c104de7dd94e872ba8e0838e1d51cc8be119fa99113',
 '2460_payroll_individual_import_queue':'5919c5fde5796a08c13d2a37174becaa20f86abb896e2aa66be5d3b222a79f4c',
 '2600_onboarding_current_personnel':'ef82561ecfca93f3feab8f38918c3449569b68afe944085cceb8bafd25ab60be',
 '3200_ai_centre_controls':'2182ae4a614d0b847f399af18f9cfc43e82d3c9fd6f42ca960bfe22ebf4f10e2',
 '3201_ai_centre_function_coverage':'0c7239f512174c0d941dcb441cf98bd3a685a8e4d65973dc92f136dfb6b78d8a',
 '3500_ai_centre_architecture_compatibility':'c264d042ea39709e2bcc3b7f9b33b83715a30f05b98437e60b1c1910b1e3bbf3',
 '3501_ai_centre_mandate_write_order':'821312765fb359ee0c761a200b519525d1d667bfe20b11f1889829f6d4976d76',
 '4338_assistant_rewards_return_presentation_snapshot':'1acfa11fd818c5efe53dc74c05aef351fb7b71e238dcd0dfc0d1c978672d84d8',
 '4339_assistant_rewards_calendar_cancel_presentation_snapshot':'6df872ead7dc864a8e2a7c78ee8dcdf9e4bd4d637186c185c54a656acb6f07e9',
 '4340_ai_management_presentation_snapshot':'17973dd386f8fb1fda3a2773de3cd189055bed744730949912b2206a77c4e32c',
 '4341_home_leave_presentation_snapshot':'91ceea84de63aa91d8d5c559c0c7c4ee4cadd86ee14bb0d2c1300be580c2a664',
 '4342_attendance_clock_policy_audit_scope':'bc83887d91db94c2199d600a4ca5293d43d14662fb08c85818d35455ac28f67f',
 '5000_access_reader_writer_core':'fead3e8f0d90a199119cf0578e2cab387f4a4d9a2e56cb4ab96de792d4040527',
 '5001_access_reader_writer_serialisers':'6665dac2d56dd325b0495fbf1e1215326071b7a23043d5c546155abae971c104',
 '5002_access_reader_writer_profile_values':'c976c1b3852df4a7715047912ead0fc53a50492ca9a59c7e72490c8fff4598f1',
 '5003_access_reader_writer_owner_writers':'07f7c70515033c682a9dadd5031c68df282ad56b9eb984423fd2ee807de019cf',
 '5004_access_reader_writer_payroll_inputs':'5f6cf69f2c1c6b1285536727df0bb43d6459a4bbec013e4ea2c0628ab80d4bd0',
 '5005_access_reader_writer_people_values':'4e00488e5571f4d7e17e4f90fa8445150c848fb4159bd50d76f986f1e6354025',
 '5006_access_wave4_admin_fair_exclusive':'3a8ef207e6235548a53d2d49993c81404a097a6dc503eb77e1e5a7115abe8445',
 '5010_employee_import_staged_job':'75b8691265788892e2bf3cc885280a804e4528730fb9c461e77a4a6426670ff6',
 '5011_bulk_job_kernel':'50af4670d06419c82ec7495827cf14db2905fda780b21ee58f17ae2f1df7af58',
 '5012_import_release_visibility':'f0ac24138bdfecb5c2eea63a724808c119db86cc1719936b7f839473c7396ac8',
 '5013_bulk_job_least_privilege':'14ced1c75079a4b5846cbb2c267671cbdbcb77e5810aeb43f73909e3b5a3cde6',
 '5014_bulk_job_owner_attribution':'204bdda42c5a3bbde262c07698d25d34071056b45cf3068189c1cb8c2bb7bdfe',
 '5020_personnel_overview_facts':'e45555e45eee6f644abf2cd2665b9ac7c3c4adad5b46874fc8b1296f648d350f',
 '5030_leave_bulk_jobs':'63cf77be718402bc8cf27653ea4fab7cf08f6ace92a08751597fff8dae4b2b9a',
 '5031_leave_ledger_stage':'89b37fb2f07bd3d12214ddbab3ec681a029d539a1312adcd611f29ff7580b484',
 '5032_bulk_job_unbounded_kind':'87546b29bea2e2103bf6261fef63d04d068906cba48555def165f53e2fd83df4',
 '5033_leave_follow_up_jobs':'d948a22f42e1a65ee259782d0d4856e5e3ba5d069ec344d9f39175f87ce47d42',
 '5035_leave_stage_digests':'494012354aa83806eee58e6c4476016cc2534ec255b58feacd523b0f784638d1',
 '5036_leave_type_pending_year_cycle':'451ac2eefb07ca27865ea92f60bd7819f9882156c7dda88b1686ef4eace69324',
 '5040_roster_bulk_jobs':'c8aada50a9e2fb4a9fc938334fc1e7e0412e9afbb155e108296c2516e6fc3d73',
 '5041_bulk_job_queue_and_watch':'2597d98df5afbbcb1d7dea7a31c1d09c5902753ebc04a40003992dbc8b9d4e2d',
 '5045_attendance_bulk_jobs':'deb95193c213c2d400d5e2d798c3bcf376d07f9635d635be42b663ee1fef4e1c',
 '5050_payroll_processing_status':'1e9ca4115879eff695e815bc7e83ce18eef78ce0982da05a8d292eb5a08bc7d1',
 '5051_payroll_processing_job':'37caaa2ba6bc6ea90552cf3da0a933c9972cc9aff3d56c98c567b28e6891be16',
 '5052_payroll_run_group':'f420568a0612c6da490ea7330d36b464bedad8fc5e25663d268e9750b1886901',
 '5053_bulk_job_settle':'a0edd7cf60bd4cb3dc5c52a924abc749b5af3dde9c53a22034673e2ba78d3f6e',
 '5054_payroll_partner_point_read':'628f65f096449ddfca7075e1fc75e6e727f1e5ea566d83b3610b2924378a5d45',
 '5055_payroll_history_staged_job':'52b094d559f748ff638bdaff0575ad97bce1a1312a719ed1508e25b90333e69b',
 '5056_payroll_reprocess_job':'9c060255355bcb74569ffde8d8974ab433cfaa4a319c837b874abd1a33bcb57c',
 '5060_register_section_import_jobs':'208d2d40dd1c9b6a5c3cc061ac6a9f282e8f20eb1309c69aeb0e15c2a5088346',
 '5061_register_import_set_release':'2e58415bc1ba2925268df41bf07d3b9cf802f274e01476b336b7dd207b843efe',
 '5062_employee_import_revert_job':'1e48068ba30160e2a94e5e511a5dd68bf23f5f968f5fd675da39cc11599d8d43',
 '5063_register_import_release_key_authority':'ae0827b9a2cc63fdc9a2485d4e2762f34800c070da43e2e5b4b2bb2567316f40',
 '5064_employee_import_revert_release_hash':'8862489275a2132ff64547b7e1641afd43c57a2cc4f1660ff9a3a8464d2ff568',
 '5070_system_label_import_staged_job':'9d30e4768feb5b5c0de4bbbe40ec149d746216efdabfa55a9dea3327b93b3270',
 '5071_workforce_capability_tenant_publication':'4d22cd648ea0698c5ce230461862fc4c93e61cbc9196800e0317b680d694a311',
 '5075_bulk_job_movement_import':'11a734038c4f7d7dd31e3f342a1d85103365f7b13f2936bd6c1348f7f30ce190',
 '5076_workforce_employment_access_set':'0e1c2bce56e6ee1380bae2451d2d7ab83b6fff9b33a5eddba2d247595fbc995f',
 '5077_bulk_job_movement_check':'3abc199fe1d6602b771e9c205d5b4f1be15133b10f9deec2f4b33e50d26a4dc1',
 '5078_bulk_job_movement_import_revert':'de9210cf356101a69c19ea695bdc6b7ccc6ec9e0667e19b82e4b1d20dda98f5d',
 '5079_movement_revert_capture':'0e334a7236ee9a2ae433b28bce3e7e011aa8cee9407bea46ca4a225cf6f2d47c',
 '5080_access_administrator_coalesced_assert':'721af90b5e4554c36ce39ee8e8db2ae6b53bdfa2cabc0029b990bd0f78cfd1f2',
 '5081_reward_access_observation_due':'f55738cd1422d1c955c722869e0328f9dcafafeb0042fd2b137165606663460a',
 '5082_home_own_clock_day':'345c604cebcc58946865d6cc93cd248ad693165063a67648d6781243ec652c58',
 '5083_home_own_schedule_range':'75045a4ec8c176c55ddc51ddba0b079e6ca8c5662b004a345945ee335efce70a',
 '5090_audit_chain_commit_seal':'6ce9bebe8c8de296b3b4a03b1d5d52c90c7df79fbdb0b8f8e0617616001e263e',
 '5120_access_review_custody_held_mode':'f99d6938631f4ae17dea7af03b56d5dad4830ef5402b206b097e25ea4854c2a0',
 '5121_personnel_search_set_mapping':'3d9b5a53b963a0f01843d090a96662da3e9f7b5c5bb0650e3064d237a3c60d54',
 '5125_individual_txn_pricing_marker':'d48a8a3e394da801bbb0e9917d74d934ab51a3470bdea1bc8d8be1b110a24837',
 '5126_contract_internship_end_dates':'cbc405c4dde11abbe8f298feaf4af0795c8cf742701f62565547eb9ec9d10796',
 '6701_payroll_history_native_anomaly_membership':'abd915e174cc62841f9d27cfceee147ab956b6daa9810152a5981e67dc53addc',
 '6960_board_public_guidance_function_kinds':'c1b4926b4d1860e6a4a79019685c39ba0988af3a97f30dbdebf2365565c0972b',
 '6700_payroll_history_retained_insert':'3dd03ffb42776f4f56e482004ee7b34807aaf4d91de14e175c1bc389cf477650',
 '6690_payroll_history_item_maintenance':'1c504d948e554570085e1485e852c6116ef5bff82998d31611f4cc81087971e0',
 '6691_payroll_history_native_baseline_source':'38f93cee6e77964a9e22f4d7ee88a9f75bf955c188dfd69cc6711ec321d46dd1',
 '6692_payroll_history_native_baseline_capture':'3d9b0485958a7b3a4882829b18fa92da095e278619ae19588d0ba5b01163e062',
 '6693_payroll_history_native_effective_and_artifact':'204a206fcc16c95617de372d9c640aae6ad8926d9d036d0ec1c90f5fe12b570b',
 '6694_payroll_history_native_membership':'cc46558232ea5ac90d47be03a24e973b682f08cbadadba1dc6502fe6ac105324',
 '6695_payroll_history_stage_boundary':'9657dc8c73dd520c7bd9b0ff9ccf493cf6ab2caa4805fea6ec5bd5d2d70a562d',
 '6696_payroll_history_reviewed_removal_admission':'3e175ce41056f1b045ecb6161fb98f8e0b31382ac37af616b80fad07e3497b23',
 '6697_payroll_history_native_tax_predecessors':'95dc5dd1c46fcb96b1abdb8edd79657c88bbcda1e14a7a51a60120ceb7bd90e4',
 '6698_payroll_history_maintenance_read':'f758f849410c22ebc5309f661f044e9a904089abf2286a7ae265b99e0f6c96ba',
 '6699_payroll_history_maintenance_subjects':'9b04c4f5dc73d6162705b0458b4e91f39b76f24d6cbe214d7d2ef0df4dbf051d',
 '6686_probation_personnel_completion':'6d82db8f3f9a20dd743af7f1815ebe88c239c11e2559578f59c3668b1df544e1',
 '6687_probation_personnel_completion_commands':'ac4efbbe08e669a40527eb2337c141a2b9bb393923ae7ead34ebec99c774de34',
 '6688_personnel_completion_recovery':'15a3e0b9552b82bb674739f987984a22f47f18c589bae6a0160377cc22f0847a',
 '6689_personnel_completion_recovery_jobs':'a5c908bec609f01d42b94593c33dd3c3922b335e7dcd53bdbec3715ce80176f8',
 '6680_personnel_completion_phone_metadata':'3e6abfc893c876c3d06dc73fcd63bf601687da8654e22dfb5d3a4026ac6b738a',
 '6681_personnel_completion_custody':'d5503c79519ebfb660e683b10468fbce572d6b148ebeb07ab022b7b2aa113639',
 '6682_personnel_completion_commands':'dd3e41c9846663e13fa75ab115b3369f65d69dcece272bfa7c0b92bec684d7d1',
 '6683_personnel_completion_routing_bridge':'2d942d447e7b0698da4d1dc1b2a23653dc6f86e8dddb2e94ada58b1307fac021',
 '6684_personnel_completion_projection':'d34b6068d37701dff80ac86c096de293fbc22b58f7183888c236aaafcbe13bb7',
 '6685_personnel_completion_signature_projection':'ef5f807800d39dd62393aaa4d001d0b4e561d4113ea1b85fc08732eb2c5f4bbf',
 '6660_imported_tax_basis_reader':'13de4ad5bac8d8e061bb36b66761175976acf07c7b691c5bf6266ef9e7957f2e',
 '6661_tax_basis_scoped_subject_page':'ddf81c5f662fd3edf4fb457e6032f1037c1019a61d3f9fdfd610c6e51ef9a63e',
 '6670_offboarding_requisition':'f280ef53a8a28c791bd73956673cd9addabfdc12330cd7c945ab50c573f97bb6',
 '6671_offboarding_requisition_exception':'86c06c0ab94a5030082bc34201650e6854da3f90430d0ad42d64f88f165f0c85',
 '6672_offboarding_requisition_list':'bc6b311df58069df599f05a5d8f28099954508c88ffe7acf3e214ef1c2184e71',
 '6610_probation_rich_email_definitions':'b91610ef3bab199c6ed2eb7dc36593f99b8bfb04486dad8d24a5f8d6e38ae0ad',
 '6611_probation_rich_email_delivery':'2df4132bf64a8ccf50b9afeb0b04e83efba746237d2c0dcbc183a14eb0ef30a7',
 '6612_probation_email_documents':'dce3951e891f0e6c56ef58b70c240b68797c8ff7d0e9ce84d7886769af6ada63',
 '6613_probation_email_case_files':'fa8f136c310712a11558820f72515142e3dc562cd1d96cdf49f9096177caaa81',
 '6620_document_routing_required_acknowledgement':'aeac57982cece7b8aadd0801ec39b062a7f4ec47f1c9a1ff59fb25c6bdbe51cc',
 '6621_probation_native_document_routing':'6f53f042e170ee42677302f60196ab5888d71325dc408c628e9bc9c4545463fb',
 '6622_probation_unified_letter_publication':'cb6774c2c8e5c571556f6685cb5d94fbe5f5db11fe8cbd26cf1580333ac1bc79',
 '6623_document_route_sendback_round':'fceea1711942dc00a59071815b20f56747bdd3e000ce0b5c11efa2d239661e5b',
 '6624_probation_letter_content_ownership':'8925ec2f3e7f19b479bc38e137c4bb5c77b7ee722b62166af6be8b6204dca56c',
 '6625_probation_letter_matching_review':'05ba891dbd9b545ef1677f9e08a0209e389847212a259db03998b5e3299b5d2a',
 '6626_probation_letter_delete_guard':'6df1fd8d65a6dd55430e45243be5791767c06b78f93e8386ff15284a956479bf',
 '6656_v9_document_routing_subject':'b9702fe76e5235298209c1fa3806e0e2dc63c5baf58d61d06f0dd93f54e40e62',
 '6657_v9_document_routing_actions':'08dd95f1015ec6449cdbeaa789f03e08a904065b4aa88ef2a16fac168f8f2a97',
 '6658_document_route_returned_content_custody':'6d237dbd7507ab1df2b6cd3aae640a2e2449b01af06e2acf7914c5c9f9b512b8',
 '6659_v9_routed_document_source_events':'b8da258d5fe86fa30285ab84ded24b1f083c90d58461663c347a5e2c2cc2bad3',
 '6642_lifecycle_manager_recovery_reader':'873dcf480dfd74b98fcc05f17f3a5ce290ea9065642f732c996144d82d710ce4',
 '6601_probation_intent_not_employment_activity':'7408e064c0a46d5b76f7fe54388823f458ae36ae47b77fe0722f02d705987c48',
 '6631_lifecycle_task_card_documents':'50ee89cc0d5d9e19ac38a4f1b5f552be07ebdecb9e41805367e62bd75c0363ec',
 '6600_probation_reconciliation':'1bc5855279077f1ec3c72d1bb6cbd89abb82f7a8d40e8d7fc5952b02ba6dfc9c',
 '6640_lifecycle_personnel_manager':'790069457cd719faf5ea8dbe268e99b9c143182dbad4e3e88fb6e5aff10b5183',
 '6641_lifecycle_manager_recovery_job':'1768a82495459e936190d23d163ef4e344663ef8afd6f426d463b8877719eb01',
 '6650_pay_formula_business_code_registration':'b416b1d6177fb3ffcb4d60b1ff422c49c9af653949929d313910486f9aeadd34',
 '6630_lifecycle_task_documents':'292722980ca749eb22705c835a4cd1648a8e5fd29af72a14e89c7b0b7c311e33',
 '12010_onehr_yearend_release':'d6fd6d76c5bde65816c5b4c0b2cd48085926c26a37e532338137b9c66a698092',
 '12020_onehr_yearend_inputs':'f26a83892d77368ccd2b8824e556fa73f46ecc9b2b13884197041c55e86293a1',
 '12030_onehr_yearend_repin_queue':'6a190d076ea9bfb9f058f5ec6e7de6afc1fab5c6a05780e2ea21b75a6ec43b54',
 '12040_onehr_yearend_released_talent':'dee9f7fa4ee1943bbecb48cc8411c22f1cc094d6399948fdd5af3c537befd069',
 '12050_onehr_yearend_kpi_approval_guard':'11ac30fa53c01bdb59ce9333984a0502c99b8c36d4f12864feb930599258252d',
 '12060_onehr_seat_people':'71f0dfc0f4cbbb1bc55eb195b257470b5027f16c82c01e7e5854e0665d3429ba',
 '12070_onehr_seat_people_module_and_holder':'5c94fcd988d2b56a20ca7548dc729ceaf325d5511f1053c687ada4bf38596d32',
 '12080_onehr_group_chief_group_read':'a1edda2342ff678279199c2fac9e93f9e81c0540a0618fb9f4850a5387bd5681',
 '12090_onehr_competency_manager_guard':'78b5bd24144cf24846dbce82e5bbf68e368b6595693eb288201c4444cb3cedb3',
 '12100_onehr_review_reviewer_guard':'662f2bd9b085138420a4882a7fb2a1db069aae1e253317ba9c930d60661c86e9',
 '12110_onehr_panel_rater_anonymity':'02da09d2298c5444a184b92afb4f48c5f8252d58c82a8da53bc425fec9e6dfdd',
 '12120_onehr_panel_blank_insert_private_draft':'d113c0e534289665fe3ef0ac88e5b8a7210bbc60143e7fdd3d62cdf3547cf67f',
 '12130_onehr_feedback_event_privacy':'b541955118927d5f986c90b6d2f78ed9cac1664013f4ccaedcb779ae064ab43c',
 '12140_onehr_rating_record_reader':'61ebe065b9a337dea5955fe89deae7a2f469bbd845459f4d86af51d75b0ce0ec',
 '12150_onehr_result_card_reader':'dd0619cf26f5fe6d72c7fd844146c6a88dbc1f5fcf49b3a1e4dd95ef4d0484c5',
 '12160_onehr_result_one_writer':'50e09b6eea881000b2def0954160947ac1f1c1a71d38e446fafd49ac4a40205b',
 '12170_onehr_feedback_release_closed':'25b26a43a15a10ffbe81f70ff97130109b6c47474a49f40301cf6f12675fa2c6',
 '12180_onehr_result_reader':'f6af886686b1e926af45bbb3d9a576c25c6b6dc29ffe7996d8911ddf9ec85ae8',
 '12190_onehr_panel_own_card':'f6dfae779450e43376c1c25868f2efedde574a7c225c0f5a36cc314e200b9c01',
 '12200_onehr_360_answers_held':'21ef4b089f0948a65587c3851f424e8e478adcd88566458620f5c3e60d93093e',
 '12210_onehr_360_minimum_raters':'951a63af3785253a2870647087121e1352a523a078940a9add9668b9c1ba487c',
 '12220_onehr_frozen_record_from_the_review':'552dc88b655eb9e68fbe822d78aebd3aebeb818da2662a9ccdd5cd4ddbb054cc',
 '12230_onehr_360_readers_by_role':'f69ae56ed13d66fe275b4688c579595052379d4c809ad74d8bb3ec67c44fe9e4',
 '12240_onehr_360_reviewer_follows_line':'d88d98dfda625138781c43b539e0d187b6fde49be00eba13737706ec8ad7ec00',
 '12250_onehr_kpi_score_parity':'11179bd53467fbd0d4967ea85b63c2fe72f48e5a5837fe7ba7809a6a39483c83',
 '12260_onehr_competency_self_waits':'5ced78a99810db95364b8ff5e28538827e05f8e0753715e926fbaf75ebb9c69c',
 '12270_onehr_supporting_file_rules':'255f7334db822258658a2312a12bcede975f306a14b524bb78ae57d105f58914',
 '12280_onehr_plan_privacy':'ac1a17efda15579d040be5a01a4229a2697e7374f47b4d7338b95625fb7f6d4f',
 '12290_onehr_career_plan_year':'5dff9e75a008baf40422aa77a3791f7635a024cde19b2555621fbf3598e3bb23',
 '12300_onehr_plan_event_privacy':'9a7e948f11d65caaaf939ec092cef6b4cc76e00cb869bd146dfcd64e8a6b23b7',
 '12310_onehr_plan_reminder_status':'1cc3d92791fe6b476c26b987863e3462e9a356356301d05492e3eb32c0f248da',
 '12320_onehr_plan_admin_reading':'eaa308fcc9555c5165add5953cf6931cc32f48f7f1b9371b20561201f683da1c',
 '12330_onehr_evidence_event_read':'d8fa42575c02aa0c9b28d9e631ab89a430d7b747644cbcff8a0f46040514a697',
 '12340_onehr_review_task_facts':'03882aa1c17b1dc7cfef237b9f215d2b74e49826fca55beb98f7952ca98c808f',
 '12350_audit_chain_reader':'0f6e0f05eb57184b06f39c64bc078c9c86f20c7b51852c6ea02d0982234412e3',
 '12360_onehr_feedback_event_rule':'6a9f9715f012d2d799b18ed78914db0b447b7a1bfa12d722d47fc118c4792cf8',
 '12370_onehr_review_event_read':'73a07cd5893a1221fc440c330574c5ec7f7bd859e1ea18530428db7164a81e74',
 '12500_onehr_access_settings':'91447033cf200664d15468d5e0e9f3f90f0df47eb1944b0601e4871d6ba8677c',
 '12510_onehr_my_access':'267d5e8a8829054484425c546da02d59e27c2a829a0e3509c83f32d92168f276',
 '12520_onehr_seat_directory':'bd98a191dfc0a596ccc411f5ac139d649bd3c326de3f7dfdda74b43a7d08caa0',
 '12700_onehr_yearend_calibration_writes':'0fb1746a4e995255c5cfa07208d1c64ddabcea2370f8f47f55f7779a083dbfdb',
 '12710_onehr_yearend_dept_review':'e62110ff55bea2a60696971670b8bebd6e90a4c74fe325d139af2ca5b9e73a3d',
 '12750_onehr_yearend_curve_pass':'1d8d203fa4945e3fb1847df27168769aa76d6ad0524edd195f867bd4886d5354',
 '12760_onehr_yearend_pbt_achievement':'391f705362f66c621040dfef920bd6b95c30693c06babb316318c60240ea7b58',
 '12770_onehr_yearend_cycle_module':'4418c9350f7b33c369e78c03a186ba3b5cce4611f669b7a0ac1bc3ef3a98cf26',
 '12773_onehr_yearend_group_lock_people':'06cf4017d3e773dc22294831d21f1ac3796fe28a910d019ad9d33ade3074893f',
 '12780_onehr_yearend_tbox_lock':'9dc61f15418d2ffb38e915aff760af965b0007ff92130164157ec0d9b39986ea',
 '12785_onehr_yearend_tbox_step':'d8fae57dfb4a517bad3652ff1c73dfb12cdd5d2330d05967be6ff1cc797ba364',
 '12790_onehr_yearend_unit_lock_group':'1a6184ae1f14e3c9539065ddb5a60ff4f6cf80867ae21f2578e54346fea615fb',
 '12791_onehr_yearend_tbox_round2_writes':'5c1435340dd331fcaf243d3a78cd990439d8de621d5bf2f45ad5c8c94498266d',
 '12800_onehr_yearend_final_band':'2576ea589911a378e16f58b0b4a0cfa1ea5d79431b379141f9780d16706eff84',
 '12810_onehr_yearend_release_account':'befa9d95a305705306f6d4dc5cfaf9007f5594f0576b4b5135ba2a18e5c11f3b',
 '12811_onehr_yearend_final_band_remark':'e96db02b09dc0856de1d108982c5d90299b486e76ea4be768e2df33492d03651',
 '12820_onehr_yearend_leader_reads':'a8a6bbaa9731eeffc28489d6a0706714dc2c21b1f4f0bac4ba9359c216d631f4',
 '12830_onehr_yearend_calc_leader_release':'ca0732cf3d677266616297d67e65a234c2d32ead52f4560fd0b78ca9943da9de',
 '13200_onehr_late_pass_reopen':'8ec33cf77ce5ad2103c1512424bcc892ff4bb73f71bc2fb34dc10df30d67ad21',
 '13201_onehr_setting_remark':'62314e3c72ea905c3172f681e1a87bed69b7a352aed824678b8bfa16b013fd62',
 '13202_onehr_yearend_tbox_round2_bg_reads':'c9ec3947d844036f6ea0f26d8c9bd031da904ff3be591a00fec78af822e36468',
 '13203_onehr_yearend_bg_tbox_locked':'b75aa584c891edd6bd0b3da095d9f9ab95986499681cd395db399957b1cf89a2',
 '13204_onehr_yearend_bg_tbox_lock':'fc29a3cb059e9e381bf8e1ed0926d1bd0bbed2b42de4f1409d02180f9c7bf5af',
 '13205_onehr_bu_kpis':'17feb0c1d3417cf50048e332dc4d17a2f50e4635f3e092c26a48b5a8b87a4c8b',
 '13206_onehr_bu_kpi_write':'a6b62d6d1f732da58fe14ea4b6aa7805244d622ba7fe52b86e068f4c05a2213c',
 '13207_onehr_early_year':'c3c4ef54756a44ab01c5d5ee499d47f1fec44ba4091439e35d7a62521a8846a8',
 '13208_onehr_early_year_release':'d6649053ffb586f02a6e8d85d9a071930469b6c899858546cd615b9c71f6c1e1',
 '13210_onehr_late_pass_scope':'0be8d5eaae8a843abdb537735c6fba7969aeda153afd678f289391629aa05607',
 '13220_onehr_team_reopen':'1102a76303c42718fe21ff979d80ec3dbf9781060cf199b601b69f6682bd54a6',
 '13221_onehr_rater_forms':'463ef8bde50721f0d980b2a833a7c0a3370f81a75febcfad4572a61025da22ab',
 '17100_onehr_release_facts':'91d99489dcbf5b52baa4a95a08a182f1706776ae8cb6345e42b49a63f62f375d',
 '17200_onehr_notice_bar':'e1e6a72b1e436ff2ffb6e0ea829b65711dcaf9996c5df3a099cae78f2161c1ff',
 '17400_onehr_split_year':'c9864e362dea2796b1f1044f99cf0d0215f33e8125c38f7165afc85d31d55d7f',
 '17401_onehr_email':'74372ea48aaf1b3ec16c3935014841c4314e64406c8517db90b78036ed21d9d4',
 '17402_onehr_360_rater_load':'6c3942143cc91edaedbf119b276041a20ea90e2ef59516b4825addccc0111728',
 '17403_onehr_360_open_cycle_limits':'a3a7048eb558ea090956bd7b51e68cab58adf5b63f6f43e0c4fb45bfd3923b1f',
 '17404_onehr_360_rater_notes':'82b68f956d34ecbd26f9dd3d08f39ee5e809eec0165a53119620d2796014bfb8',
 '17405_onehr_360_rater_rank':'46ae8a9b182141f49c591877e3d359d675576f3181a42bef17b4835bc596de21',
 '17406_onehr_360_results_guard':'f64586062dd3374eb6245c9f818c98d502cf10c06cb0783c3d13a098af7aa250',
 '17407_onehr_360_report_release_admin':'567dd122fd91b3c813b24723151bfb60044c68dd299b9ee7ff4f85022ddc1a1a',
 '17408_onehr_360_release_anyway':'8fdf39c6476fd90332f489468ec82a1e05262febbe4caee125ee1c2058478bac',
 '17409_onehr_idp27_plan':'1f74fac507784525b77cb250d3f409fd164c67daffd2908be40a711dbcb4e4c2',
 '17410_onehr_idp27_checkin':'e64e06b2a9be525463f555733bf2c00808995a61e722d534e95e7340c21af4e7',
 '17411_onehr_idp27_feedback':'89373879e6acc8a7053d4068a3d0b233cc1deb2151ce2cc6c7579818abe9f01e',
 '17500_onehr_reminder_openings':'a37af55fe60e2a054993cfe187ebd19c81981b24142e5289761e5ea4aa804ead',
 '17501_onehr_admin_role_writes':'3f3e1a0bfc16d0b8afa51a8bcebfdfb2b45cc49fbc99234d88098fcb437dc143',
 '17502_onehr_admin_role_holders':'8f8500a60c6a9188d5e26bccab708f86b5fe8410ebe73ff8895a6920cda5efbb',
 '17503_onehr_admin_role_scope':'2b005f6a3e3f2386042f0624cc7c9213680eae334d65bd62937bf7070237df93',
 '17504_onehr_user_roles':'6363dc09c371b6a48ea5414297a99fbade4343658280320df806d261ff0d3617',
 '17505_onehr_person_user_role':'d556f39b5ce4f126866ac352317f8d61095a29a02f052f5aced25aa92b8e3306',
 '17506_onehr_hod_any_group':'4cf33db3561a5fe341f87513a08ff90c047805e0bd768f5b9c03b867c9865336',
 '17507_onehr_chair_box':'50744506cc0c3b8cd4981005223e95766eb789548efa34f22fa0c830ff573c58',
 '17508_onehr_leader_switches':'c40b37b6c6362e10fdc27325725570391aa71818083492601cb3b99779d5ef3c',
 '17509_onehr_leaver':'87715bfb1e77cd02076b4b719d96e5c5168366ab2989ccf4a72e897959662b2d',
 '17510_onehr_import_run':'f0856c38f6044962a4e99b309b5e0010e304d18d85aa07412a12041c622e3cea',
 '17511_onehr_pbt_achievement_import':'5ea3880946f8670f21498677ec89cf62ca90ed692a1963cff3b6ac29d3e064ee',
 '17600_onehr_participation_floor_live':'6b7f8374106238a4ace70b7be51d0bd45476587dc237665b6d8dc33a3be529d8',
 '17700_onehr_profile_change':'e18011c48672620c6ec2d75166276d7201c7d2f15226e0fed126d3d70ccc4d02',
 '17750_onehr_profile_catch_up':'d647282dbda4e1d680b19a59690832a8c6e56dddafc9d771a7b7fa7bcbb9be52',
 '17800_onehr_panel_rules':'10cce4e0a48e43561c409d892a3e9c9afe953199f694b0b751564a155fd8f9eb',
 '17900_onehr_chair_calc':'4605c16aa2c06c902aa5c5a6fd0bbeb9e9621b85106295d7cf9594cbac6e346c',
 '17901_onehr_calibration_group_rules':'49c3d329d0d7a58012f542b66350c697313ba2659d24dd93cfad4e265426a73c',
 '17902_onehr_calibration_unit_join':'2cc43ba287fa83593d014489602b2cf70c157abb7aedc6da990fb6dac174432d',
 '17903_onehr_joined_unit_readers':'db9fcf41c7d8e4eeb92b8aee63419d08d127ac584b06709009a933c23d283ceb',
 '17904_onehr_bu_groups':'aace278fb92c579327c8b33e009b17471dc7a81f248011af3acb38dc6369fb42',
 '17905_onehr_joined_status_card':'cc0297a1d9433d23259e34da1ff8d6ded65a2a0ce446c9b5042503db8fb2ef4d',
 '17906_onehr_bu_group_rules':'ae951cb3e9de56c7dfb78688bd626abdd1457bb2dc71d4468c1247177517c6c7',
 '18150_onehr_leaver_seats':'4b215a4f8a7970bf122b230e1bd742cd089e0d1b03fcf96ea0c094aaeb086439',
 '18151_onehr_ye_confirmed':'301a2bd23aa0ddf29f50bc56e1dee29be72afba8d7c93f1e341a59373121ae21',
 '18152_onehr_held_line':'952adaee204552b556ee785b41dca06126e9cd2893087cea6f84d6cba0787a08',
 '18500_onehr_record_made':'cf040e8d591ead1f97025e2beb8901a0e1718de08195cbd7f18d43169fc23e7f',
 '18501_onehr_blank_panel_places':'ea2a2d9fe1fc70bb88f8e6abf8b0ba557da9365963ab5c3a81fc337fc03615c0',
 '18600_onehr_idp27_mail':'d806232e62a8b5d4baf5933a6c7599f7f3b5a97a991d21ee7e9bc56831858598',
 '18601_onehr_idp27_module_rule':'183aea591d69d38fe2aa3cba0451cdcff366c529856ff299dc455b371146e9c3',
 '18602_onehr_idp27_checkin_card':'a80afc6350dec54957e3eddb8dfed0ef2e8eaa549506f0202c3e4ab41c6f2643',
 '18603_onehr_idp27_active_cycle':'7b47746bf78a317bc20f83683a74eb0cc0433d49b4fa89e1fa72fbd74b9f8288',
 '18604_onehr_admin_notify':'c71c98eba9913598a98f7d6da5a3f7ee7c37467ba4ef9ec1e195a142921c4f6c',
 '18605_onehr_admin_joiners':'7acc89ddc4e0ff2d1706326cf0f42194b77b3fc150251c89dd6f840776d83822',
 '18900_onehr_admin_scope':'fc68456858213d5a85740683e0b2c5a6bc3630208457aaedcef62913db158656',
 '19000_onehr_join_12_functions':'fefa785c1c6bfb236e2f7758e91a0e2ec785bffb1aed40edd5f5742e2cbd384b',
 '19001_onehr_group_admin_finish':'74bf1e9b246d8fbf456079fa6b5302a6ddd876db8885fe0c5c06861fbcb0da71',
 '19010_onehr_gradeh_person':'71caabc6e8aa95364b3f5a366af0905fa21e82024655f238fe797971bc9a7b10',
 '19011_onehr_gradeh_cut_override':'7a20999decd2b60f6313cf0d76962b632336a1f282d9ec003da5b3a1e2a728c8',
 '19012_onehr_gradeh_appraisal':'e1313d9df425e796d67c63065c0e4f1c5f318e6f1aa1026f79cf6429dcdecc96',
 '19013_onehr_gradeh_submit':'65a1859985a7c8ae8c02b6355c16ca8175588fa2ff7d97d852a7398f208f7c64',
 '19014_onehr_gradeh_held':'0a0cff4f62462339d2ad4bb04b176ac06d3b2400e414a7cf032c89fcf43cae5a',
 '19015_onehr_gradeh_ack':'9f1f80e6257754d03c91cd28c4901abeae3f8416e913a81f3937d4c4307dfeac',
 '19016_onehr_form_text':'085a14c65919472ba806ac44aab7319ceb0998efeb4338908a63f183f701f1cf',
 '19017_onehr_gradeh_setting':'9eae376f4e266b5386a51aec2a3a8910d6d9e2ffd91932be5f4618f3e7d04947',
 '19018_onehr_gradeh_self':'a34a735b38469e2a775ad762e73aa0fd6a8de3ffa532d730472f2395213ef47e',
 '19019_onehr_gradeh_hod':'ad7b3860340ed30e4037d38b8020a97d67ae8685ca5c78931879fd65a3de709a',
 '19020_onehr_gradeh_hod_change':'583555ea1f81f678391cf9e8505127fc7de9c4f37fbe26e66c05adfc81181f5d',
 '19021_onehr_gradeh_bu':'5d2dfb2669731ab7f0f67b1d0fcf5a4cd26e57015a2881ab61163d462caf95d4',
 '19022_onehr_gradeh_bu_open':'ee05f6f64a8340e8d04dbee950fc61e0fe38b6d921cffebafbfe557c00452460',
 '19023_onehr_gradeh_rework':'faa42ad86c530685ff774e4134e3a2fc71b720c74536021062599d1179ae747f',
 '19024_onehr_gradeh_reopen':'c58054b89537af093fa424f3f0029216105b5fc9f7af1f5fff64f0fe74a89c5f',
 '19025_onehr_gradeh_pass_unit':'ac2a647087aac4dc512d52a237cb0e2c99c3f450a80bf7e31de0670792b3638f',
 '19026_onehr_gradeh_release':'8085262159b95b4aef61abbf12c018a4d49dcb41d0ba8acc95f204b04a96a626',
 '19027_onehr_profile_kpi_lines':'2197dc275f2364bbf36ac21e8beaadf4583bd2162cb2bf7a414f48da05ff835a',
 '19028_onehr_profile_review':'f4c29d146249c1cc4cd6c063b2fd7970313ebf5e3ffcbf54ff0e372cb3612e7c',
 '19029_onehr_profile_bu_kpis':'a68a69e283784784cb15d3c95c748e499e2ba3a609ee84a00db06308707079e0',
 '19030_onehr_profile_state':'a8426ac7ead6f70e2ab2b6f260af22bd33be0a834f5c16ebc9f5d141a1ccefec',
 '19031_onehr_added_items':'1b3d6f1005a66add9a9beec9166c9f5640cd3a044c36daa519f9ec2ac3306116',
 '19032_onehr_added_unit_kpi':'547981c0a6ed3f9387b0ce3f9bd3b347fe7269ffa3d7de0ebd7e36bb980be1d4',
 '19033_onehr_add_competency':'b2011d700e286a4ae22887a7ba61c474335a286ef23246fc87b7b62bd4db73be',
 '19034_onehr_add_competency_until_release':'b6c877e9f0a735652e4cdd20c7e7e056fd7d29463e32d6a485d77df3122b31de',
 '19035_onehr_unfilled_unit_kpi':'905fc452deb381be2963615b77151d1a2661378114ba212b076e6aa7540729b6',
 '19036_onehr_redo_email':'ad5bf4fa5f04c74a2d4fc2a774f8da99c31f19be078cf15389d3d6b3d8dc70c3',
 '19037_onehr_competency_until_release':'24da809e83b1ff2c33c02f671ad492aaf75394a3f644d2d05edca2b48f7cd036',
 '19038_onehr_redo_email_own_part':'6e1106c2bae482e0592fac6a3c3a8f9fc3e84fb1e22b619d5faba078f45f827d',
 '19039_onehr_unit_kpi_answered_line':'0f20632115e2d5ebd5ac28e4b3104c541c04a474e4ec501132c2c906674fe300',
 '19040_onehr_person_kpi':'4ba6cea48ada7a096fcc98d6e7352bf43e10d8500432c74cbcb6d6286e4b58c8',
 '19041_onehr_named_reviewer_lock':'de85098522bc41302959552572a5259a0ac26775780d8791ff1ec5796c81324d',
 '19042_onehr_reminder_competency_open':'843d143f69c54718b1bc5de8b8c28815357132eda73def066e85a7aef8d2cec7',
 '19043_onehr_audit_event_read':'5bd9616e1ed9521e2269cb1096a9655a63ba55af68ca2a8502be4653485504d8',
 '19044_onehr_written_event_read':'375ff64176285d5f2f99d07a8a9c566bff63b7b9d5014768c86041db0007f477',
 '19045_onehr_notice_bar_event_read':'112cf6daa2bde4e74c4a0a2ea995514843292326f0f6eda196035bb1021dd243',
 '19046_onehr_journey_feedback':'cb1b2fd83456114d423a7e5cc22b6f36169010f197b2f6d77d73977db217becd',
 '19047_onehr_feedback_where_save':'eda0fdca92fb2b12464c10729d91bf9bff32c6a15bbb6c86d62f383c361c77d0',
 '19048_onehr_ask_log':'6e604e0ba3a2782265b7d618b070027dd3261e5983ee0387afaea37e12b26842',
 '19049_onehr_join_13_functions':'8c9a8773c2cf52f58ca1104174d33b9b9fb2a5a80da7c80215337d33bc16f389',
 '19050_onehr_admin_360_open':'9c30c9e32e2ae8b95aad3cdeca596d020e7fef62c4f2e864bf0b35e3f761cc5f',
 '19051_onehr_profile_state_permission':'cfbbc5053aba369ed671cf008d7908fc9259e725b2fd9d9dbf1e783084569372',
 '19052_onehr_bar_next':'91beb5afc1126a8b4e899d3921931d0d82860371e2e10ddf8d56d9cb0b9726c8',
 '19053_onehr_gradeh_past':'6cfc5f0927d3f56b3b858f840b12dbff6d0af1030202bf357c77e8fe4749d01d',
 '19510_onehr_gradeh_release_kept':'76218bd25b0450f7f5f56a7d5f109a37e3f0b0bf7ab7edb44f94c206fb7bb605',
 '19511_onehr_gradeh_results':'02290deba79f53e37ef1c2a2ba1f9b3a15e271279adb229086f734d2aefbdac7',
 '19800_onehr_csf_plan':'b7ffae67f5429b9ef4b086bcaccafad4a5a6017e0e31c6f392bb05c0230b0017',
 '19801_onehr_csf_plan_write':'b8c0bb012a128642717832c390efedf30c2d1f517e36d35d7a4d22dbdcfd5851',
 '19802_onehr_csf_signing':'5ccb541fee844e9b08176d41dd9663968b2fe69728a90309a0934ded4a7310a7',
 '19803_onehr_csf_signing_read':'7374060b82bfd01d75dae1d0b0f9afabf846af6c0cf1582ef12c80fcf2a7ec4f',
 '19804_onehr_csf_freeze':'4575377a60f204c85668fe7cfac84b8eedddd8c7218d19339636132fe8513709',
 '19805_onehr_csf_window_admin':'fa63b8f52df17027ac369f6456ce1f1970fee0c09cdb79572c9fe992092abc02',
 '19806_onehr_csf_signer':'bd7a9ad73c3922dcccce65a07f079bd387a32afe50a4dbe3338890aa6cd5b8e1',
 '19807_onehr_csf_branch':'acc4e56d6711e2edd6d1ed0508d9118ba1d249300078bb79149577806ffe7ead',
 '19808_onehr_csf_branch_sign':'41c45de4d0879a9f4ab4619edebeef8fd4a9f0579be0c8f97a489b0780964e89',
 '19809_onehr_csf_branch_people':'cf33fb3d0d720c09e51aefb7058550ee1f88b5bf1a2efa7c8b02489d0bddc91a',
 '19810_onehr_csf_branch_read':'3bd142b117efeead1441ee4197a4c8c2ca939d99214b33b060857e38213021c5',
 '19811_onehr_csf_signer_read':'30324e7057b8e307892491f4a68544f3db85a6c5bab064aed1288e04065aa1a8',
 '19812_onehr_csf_owed':'37dc48016a0a32f50f50520c216c03f8d515473e9b5a8bd3728430801c52dac1',
 '19813_onehr_csf_reset':'069e75374b14a3194d3e7edcc55fd83fb57c5bb61dea3518a30f5db67c783094',
 '19814_onehr_csf_sign_columns':'d43efcf8eaa70fe6786936f57fc29010073ad9d96704c9db315cdee6427fb06a',
 '19815_onehr_csf_sign_history':'bf3c754622d1d7d32853d6f32ffe9dbedec9fd581112421800b8c0ea6925f281',
 '19816_onehr_csf_settle_due':'1688f805df4bcaf0822085415f251d85f2cf85f7de0e9949c0b3501c1b1fe07b',
 '19817_onehr_csf_utc_dates':'ee65fc4328758586f50bc20871648cf05839772ddf1331d830d37122007fbe8b',
 '19818_onehr_csf_seat_words':'a0bf278e89e0c1f51817f69d92a67ea4615640120a8dd95643671e612b4ecfaf',
 '19819_onehr_csf_change_read':'ee1bc8511760e21a13181f13d7b2bc28269539bbf787db2e0470190617990ba9',
 '19820_onehr_csf_audit_rows':'9d4368fe8998492f4c91e7408a6c1fabb2f5a9917d6e7bf6a7bd26a5edb1071d',
 '19821_onehr_csf_frozen_gaps':'28295738328481b0403b3ac5258ad169bed58e87f788555ccdb989975be79daf',
 '19822_onehr_csf_sign_switch':'ceea76eccb125e6378c83ae35a23a044f5ae0c663ca881cf17c68d776e16ed9b',
 '19823_onehr_csf_sign_years':'b4d45bce84e6ea1e9e547f0660b8fda71bfe68cfa2ad6647c8b8fa27475cdd53',
 '19824_onehr_csf_learning_admin':'f94c09a022a7b5ccf8e9aa48a09073fd3b1e75ccb8131fd214b2c7a447cf7a04',
 '19825_onehr_csf_budget_books':'6aff4a5efcf0f55f73417cbd2dc0b060722dbe5115863c3e9170edc3c6787ff8',
 '19826_onehr_csf_budget_upload':'e22533f8856bf9d967f991ba4a88c35485875e3646ced8d5263b0a130392c74a',
 '19827_onehr_csf_budget_readers':'ce0b72280e7c20b382edc484f5899272f8c6ab2a83aad6d853cc3699857b2c03',
 '19828_onehr_csf_budget_review':'8ecf54b0d230909ec5673403fba6e9b763f9d5983a1ade14a8b88d9552dec63c',
 '19829_onehr_csf_budget_lines':'f43ab81b8bdafb5afc6c6503ae65e14212f621718ddff48a8782647045dcd4ad',
 '19830_onehr_csf_signed_copies':'396119ab34b1d6a620412b70294a797d43bc734a66d4dc4eab12e955a0b0f324',
 '19831_onehr_csf_unit_doc':'1ef1948e7c177132625655c639eb405d3d7a9871e19512d58eeade5e37e1700d',
 '19900_onehr_gradeh_offline':'753d116bb42134fc798efeb2aa5d6e97c2543870951b62142085cadfd3fa14b0',
 '19901_onehr_gradeh_list_set':'3ba7ae1657f2c815cc771de3f652d53064375ba193f1268a0291463a7921b9da',
 '19902_onehr_gradeh_kpi_lines_set':'51bf9105c791d463abd2b46261dc423fe7ae7212d354a58c5a50f431a5d1cb86',
 '19903_onehr_gradeh_kpi_lines_after_submit':'9798e02eb68d8395305731cb7c00b8c113f478a84d3e6769ace3635755c4f376',
 '19904_onehr_gradeh_missing':'3df6a8d18533bf6196bac7149139f687026a5d7cefec1bd9e060740a9b4b7b1c',
 '19905_onehr_gradeh_second_hod':'ab99f723fa92df1d9d2f847decf37421ab3ee1534fe53387480d049e9b144852',
 '19906_onehr_gradeh_hod_level':'5450507964a8c5d80bfe8427f8fbd6289de5a7ca3afd6b896bc4098288e68234',
 '19907_onehr_gradeh_bu_hod_shares':'68ae078dd02bf82234f43153cdbf6b00f06154441af770fdf382b3491466e573',
 '19908_onehr_gradeh_hod_follow':'ff5b119c51f278bbc62360ed012096fe354a14b69b34abe3f058280f27768f79',
 '19909_onehr_gradeh_hod_dated':'2b6067ea55cb8b7a49d24671efcee6880fbf840687d1cf6918a601c31552fd17',
 '19910_onehr_gradeh_self_pin':'b2f1fe95895c5d2bccb690efdcc3f080f64f1d88d0a5c7b4f3af1b66f0bd2e39',
 '19911_onehr_gradeh_list_progress':'f2fb6d2f45a295d3b6fb4c963d8101f53911348122095f8896bca6c11fbd4b8d',
 '19912_onehr_gradeh_offline_take_back':'d01c9cd599d5d26a5e113be5804a099b8d1dd0b2f7c93f5be61a6eecc329692d',
 '19913_onehr_gradeh_bu_offline':'ebec9b97d413f86475294e84a0ee3ee4bf45bd692388639fd57eb79cefcc383e',
 '19914_onehr_gradeh_offline_release':'2891053e7d9bb9cbe6b417a06e1d554fe74b967356238b4d52a4452e2e012f22',
 '19915_onehr_gradeh_offline_moves':'e78117c735d4d50e39ab7d7a15147700b952bcea6d9204605fedae803c54b188',
 '19916_onehr_gradeh_bu_offline_unit':'abc13de305526e6013a9ff5d543fcd61fcb0df5080dbbdb0a14ccf458971a935',
 '19917_onehr_gradeh_offline_release_unit':'8661fe28f1493b8dacd642553df4be406cb3214fd54dad2400908e76ec3b27aa',
 '19918_onehr_gradeh_offline_people':'04cb154a5396aed12be461731a818849c1251b1b5c2318f082f7074146e2c3aa',
 '19919_onehr_cutoff_on_open_cycle':'a584b96b2321892965c7957fef7048c7139270029b9b5a8e16a03c13ce16839a',
 '19920_onehr_gradeh_final_holds':'82e712aa71484697d5fad1b28ea8fd92df934a7763433bacd903adeb0fefd0b0',
 '19921_onehr_gradeh_offline_kept':'faad19a570117588fa3ecd7e22d72e53012727bc33019011204a707951da67b7',
 '19922_onehr_gradeh_move_for_ceo':'56854e02b5714e5629175f06ae969ec3dc2d3b594af57bc1bcb41401388da008',
 '19923_onehr_gradeh_results_for_ceo':'4bfaeef4fd8f2cb2b4dd9d3c6f0c3976277d8a0629c00fa1a912679dc6e214fe',
 '19924_onehr_gradeh_one_list':'78fa54f8b18ad186a39599b1c0cf806e8d229961b755053713be787d14a00638',
 '19925_onehr_gradeh_hod_who_left':'32bda7582b47d811de64d65af69faa02dd7f1c05fec4a83ca4d0ed6771a33f57',
 '19926_onehr_gradeh_paper_first':'7a8174c7a645c49b287daabef03e7488ee278234c06b829e78f3b927a3955487',
 '19960_onehr_email_sender':'f10550f0ed0d8b49a7887497b8ab40bd397b561174de303ac81eb12de3d395eb',
 '19961_onehr_email_reminder_once':'f7a052458f601564d4c7c94d6f8d945ef14c3fa851e64d395f1c71dc1bd9c2c0',
 '19962_onehr_email_optout':'a093aa804351bd37ebe3a9a3a9fa1cc6d83e3ff0fcfd9ac9d251dfb240edc209',
 '19963_onehr_email_optout_no_delete':'d5ad1a964e5894e79f80664df4dd4cbd1ee2027b89f79a1cc4c096d0d71de977',
 '19964_onehr_email_skip':'82036330987b3c93f4f12e741104536bf4d7cdc234292325ae9462c16746ac0a',
 '19965_onehr_gradeh_reminder':'66e9cb5c7d5b50362c3689e2ba59b18f373ef075398a0426ece6df02d321aabc',
 '19966_onehr_gradeh_reminder_as_live':'ecae073f1f03f49b89865da0064d4febfd97ef48e1594e63f707053305c62bc9',
 '19967_onehr_gradeh_progress':'961d562d1ea422066733cc22bd20be0739ae7876dded866c011a78d28d0ecd52',
 '19968_onehr_gradeh_hod_list':'e08e2deed92671f0a861a31623c1a79f0c31b246264a8e19be43d0aeee2b11b0',
 '20000_onehr_ticket_close':'c98d4c0eac93cf2aa299e54ce668adf3338eb75ad08dc5fdcdb841153f389ba0',
 '20001_onehr_ticket_done_optional':'040bf76395565744e34d89f554dcca3f629029d097214da4d395d03470326b70',
 '20002_onehr_ticket_reply_email':'f9af52729b8d55b0ebd0c0db386a20750a95395258fbcc0088ce791b6ac8d7e2',
 '20003_onehr_ticket_csf_super':'5eccebca0e0f01bd7db61795a16f7906ab8af8a04055abfc827a2815a692053e',
 '20004_onehr_ticket_desk_notice':'24ad50355ed87a2ca9360ecbd25e8c9c81084e06791766bbb0d06f1cad3b8a9b',
 '20005_onehr_ticket_overview':'4c27ffffbb629405478d941aa2a369f4a0fa4d049157e56a31e90cf4bb5db1c4',
 '20006_onehr_ticket_assign':'6adda3494c1f805d530d991f6fc9aebe65cfe435776670e14959fc5a625f39f0',
 '20007_onehr_ticket_reply_frame':'e647821b6f2b3becd53950fc866a307604b00f827732609f1e3c47c389d18850',
 '20008_onehr_ticket_assign_live':'3c8145da8d5d5f3400d9dc021970c53c985b028b0946495af4af6232db513225',
 '20009_onehr_ticket_assign_email':'628c7f1d7045ee15f2f7eb9ba7d8795aa1e2b4d1f608af867a1a9d2c14381164',
 '20010_onehr_kept_org_facts':'28f98defccd9dbe793e63ee0a63abb5e16ffc2940e893110ee9ae764fc67fbbe',
 '20011_onehr_person_conversations':'bc1a2e3f222af044d7cc6cadb4b238f75b94bca026ffd223630b2c863acaf66b',
 '20012_onehr_job_holder_facts':'d61bb75ad473f065eb2508ed4ce756bef3de616fa6754da40369afaa921f7062',
 '20013_onehr_360_late_raters':'17e7495bd4b9857bffd786c9bbfe5b7b70fde4212fa4071540599ff410e692e7',
 '20014_onehr_talent_pool':'410b729c22e1f0469f49964a084a28840c57e25c58a7378f2d3d32feca13510c',
 '20015_onehr_talent_pool_person':'446960098f3755d74d4e6904b69146c3830bae2cb48d83d09af65406cae3a237',
 '20016_onehr_talent_pool_year_box':'ce623e6c262ac4377cee1e5962ee136c59cc0dbaa8856cc7c0b00f5224f664db',
 '20017_onehr_talent_pool_no_plan':'03e96dce55c97447883b28573cb66354ccd719e964ad9de16c26f57907afd859',
 '20018_onehr_admin_role_scope':'1ecde53b11ffb1e24a00cd0f5d8ae99c968145d76e4ec660401ecbaa5ff545c3',
 '20019_onehr_kpi_targets':'1119ca75f6a5e875d104e7e6d6dcc6b2203588b9524e631403c0235188a777da',
 '20020_onehr_kpi_targets_own_row':'5e520866320e5d83df909597d5a0fb40f29afa02c3924b6cfe07b27050770655',
 '20021_onehr_admin_report_reads':'384d2cbde76e00d701e6de16b761e54ad82b23faf2f83172ca7b583ccaf9820d',
 '20022_onehr_leader_360_reading':'ecb17ca7f2d3a339fcdd930d7c502e7baeeebdeee2daed54475b0e2c2078c76f',
 '20023_onehr_leader_released_band':'6e480938d3df6ed16ac208c210eadf4526e5f569cfdab218551fffe0430330eb',
 '20024_onehr_chair_review':'39d7dc2e8b433ff81ef3879456aeae69dba7a388ffbd4fc8d91f4d59430b744e',
 '20025_onehr_chair_summary':'ce1624bdae63dca1d552ef42b20b509ca5f03a6fd04fbb08580e28d0467062b2',
 '20026_onehr_chair_leaders':'9213d06f50730d2785866e28e44a0ef3998d5a6d396e141038cfbafec857588c',
 '20027_onehr_led_cycles_kept':'a2ede4a3b0e8c4f6bf9ad76b6c596d1d2d1fba58e087283cba4a2bf9c03c5628',
 '20028_onehr_signin_help':'5409e7a628e5ddfbdddc785dba9df987bd6d50f44a1b8fcd3d9d401842235e67',
 '20029_onehr_csf_signed_copy_making':'4513f618c36e6062d06e4e9b927f8a53513ecc3b6590be0fe982251a963d4fb3',
 '20030_onehr_csf_setup_pages':'8bfdc6fec8f345fbdfd3d933161a0e46032f3247db2b7f083827f68c115759d8',
 '20031_onehr_chair_talent':'66c5188977c5ecf1dffae4651a79cbdca8a38f9e56ba6c546c64bc48fa2ab040',
 '20032_onehr_plan_remark_line_manager':'b29322309c5a7653d2e7c831893cd1973da6f74960e8ddb0a0002865faab4b7b',
 '20033_onehr_chair_talent_past':'195752636c1b3fc5a1fc9683dadbcd614b740cc12e33955492521482a1105e2c',
 '20034_onehr_chair_question_words':'9acba89a8bf97cd16b8b1eef11666440921628bf61301fa72d6d39130b8d46f5',
 '20035_onehr_gradeh_conversation':'d66907d15f57fc3dfb2314767c90cb2a4a09b2e8808e9d2d6ce4c693fc1555ab',
 '20036_onehr_chair_talent_last':'b0c8c830a8a3038117dbfd75bec9af524c7ad0e4600f02231729eb1bef970351',
 '20037_onehr_submitted_counts':'a8e8f90afe8a650d574b76d75649969a8c9c2554dda8579fec6b843a88c72b6b',
 '20038_onehr_led_cycle_lines':'d10692490f939ac245d21f50451a4ea9823f41690552d19c4668cfd0a41b1505',
 '20039_onehr_led_by_todays_leaders':'753be772e33b9321dcd859337fb5835e0ef195cf31f6e36845f3060d386ed019',
 '20040_onehr_closed_cycle_history':'eb77314865efef349aabf8369001a8719dd95954f6ae00f1e878f93188216a68',
 '20041_onehr_led_list_speed':'62019602b1c122cb8a0305c30ed5370909e45bbf7d77ec03ed10ec78773c5b07',
 '20042_onehr_calibrator_no_hod_role':'aef61b4b10b5f9d361717fe4fb28ef5b8c20cc0bba901abc8188773b2e0f7dd1',
 '20043_onehr_led_one_cycle_first':'5f35ac4b4bf2b7e36522e0b2afcbe3e9683360edca611f8c760ee065e915c342',
 '20044_onehr_cycle_closed_day':'e06be5105718b8f03e573b2e2ff8ac4419bc83339fd1c637553588a6130d0ceb',
 '20045_onehr_led_tabs_grade_h':'e1ebf1a8b0b1b5812c996e740aeb7731ace58a2c82f967467e303f5edafece5d',
 '20046_onehr_leader_result_open':'5427b0e48a22287e810e5a409ae20e39614e3f8ddc2a1d86c07b5dfe65ac7b73',
 '20047_onehr_calibrator_live_group':'87bb5944c3716a9b31ca54a369e1afd5a530df8717b6401bb11b8b502932a947',
 '20048_onehr_hod_seat_readers':'5c936cec13c250bbe5aeb39635110c64cf3b96622c71b62641bc3f26dee39c28',
 '20049_onehr_hod_seat_scopes':'a2af536f24883ee6904efcb378a2e68856829691375d128a9247266a5f8901e0',
 '20050_onehr_led_one_person':'8d017c183b75edd7d113438b91e3747116fb7dc19c1c254972c4cc969235eaec',
 '20051_onehr_chair_offline_filters':'029c364a3227d6cebadb6f3d7429a8b79b1cf1c5a948e8404da52c5a9867f66a',
 '20052_onehr_gradeh_owner_rules':'45c0d34ec56082b50068e9c905552e13d9dd95a47b4aec76c54d846e218150d6',
 '20053_onehr_leader_owner_rules':'e75db9e64fc1ae13696dff0cc0a200cf370afe4bbb0ed1224e6df7d5c159a174',
 '20054_onehr_assessment_owner_rules':'4bc44870fd41d5787fe6f514afd44b3cb63ce668696c4ea0c79bbaf2e390f537',
 '20055_onehr_talent_history_and_owner_rules':'85c8ff46adf0b6d5520a9a1f9e891a22d3c98e35506d430a9a41c4955d974d34',
 '20056_onehr_yes_no_checks':'76d5bb7d6e0e0149936fce804cefadec2a06519502e38624a02f897dad8396bb',
 '20057_onehr_email_skip_gradeh':'d090d50802f27eda9a1535a33e708caea6fe3391922ea36f3befd5e289e8f94a',
 '20058_onehr_gradeh_released_super':'ae6ec0ebf129ec28615277a6594c2ec1646651b8db5a489bc77550f7b5b38c68',
 '20059_onehr_reminder_left_out':'778c16bb7832f44adf1cd7f2db4c6a4fedef41c05d9f71a9777507e4ed1c7b60',
 '20060_onehr_gradeh_lm_pass_used':'886d3cdae243225d1802411c53fa1f3969420fdf0a604b8063bb79a63d081a5a',
 '20061_onehr_gradeh_reminder_appraisers':'6f99096b4304b4d7391df008c544aa16999e8273e033b97a2cca142200f7a5e2',
 '20062_onehr_gradeh_appraisee_names':'8f838ba31307cd37c6b353cd5fc2a530a04468ce7756caf2b5974652b8860de6',
 '20063_onehr_bg_admin_email_once':'0c25a18f2b8fab281466a523bc8969c711d304d4d7d693f34e1202740c56e585',
 '20740_onehr_email_skip_gradeh':'d090d50802f27eda9a1535a33e708caea6fe3391922ea36f3befd5e289e8f94a',
 '20741_onehr_gradeh_released_super':'ae6ec0ebf129ec28615277a6594c2ec1646651b8db5a489bc77550f7b5b38c68',
 '20742_onehr_reminder_left_out':'778c16bb7832f44adf1cd7f2db4c6a4fedef41c05d9f71a9777507e4ed1c7b60',
 '20743_onehr_gradeh_lm_pass_used':'886d3cdae243225d1802411c53fa1f3969420fdf0a604b8063bb79a63d081a5a',
 '20744_onehr_gradeh_reminder_appraisers':'6f99096b4304b4d7391df008c544aa16999e8273e033b97a2cca142200f7a5e2',
 '20745_onehr_gradeh_appraisee_names':'8f838ba31307cd37c6b353cd5fc2a530a04468ce7756caf2b5974652b8860de6',
 '20746_onehr_bg_admin_email_once':'0c25a18f2b8fab281466a523bc8969c711d304d4d7d693f34e1202740c56e585',
 '20064_onehr_gradeh_progress_left_out':'2d8083a5c83e14555a8b8e05fe799d0acdd4ef27c740d712fe33ea37c9cba107',
};
export function assertApprovedUpgradeTail(entries:{idx:number;when:number;tag:string}[]){
 expect(entries).toHaveLength(671+APPROVED_UPGRADE_TAIL.length);
 expect(entries.slice(671)).toEqual(APPROVED_UPGRADE_TAIL.map(entry=>({...entry,version:'7',breakpoints:true})));
 for(const entry of APPROVED_UPGRADE_TAIL)expect(createHash('sha256').update(readFileSync('db/migrations/'+entry.tag+'.sql')).digest('hex'),entry.tag+' reviewed pending SQL identity').toBe(APPROVED_UPGRADE_HASHES[entry.tag]);
}
const payload={capabilityId:'probation.module',scope:'tenant',initialHolders:'current-named-admins-and-system-administrators',legacyAssignmentsRetained:true};
export type ApprovedUpgradeWitness={events:Row[];eventsRaw:Row[];grants:Row[];overrides:Row[];configurations:{before:Row;after:Row}[];generations:{before:Row;after:Row}[];
 /** 10020 (2e1666ba rev 4) and 10950 (54667f1a): each leave type one of the two wrote, with its exact before and after values. */
 leaveCycles:{id:string;before:Row;after:Row}[]};
/** The cycle 10020 gives a leave type with none of its own: the one cycle every company of its tenant uses (c2c for
 * calendar, a2a for anniversary); null for a tenant with mixed cycles, another cycle or no company. Derived from the
 * company rows, which 10020 reads and never writes, by the same rule as its SQL. */
async function leaveCycleFromCompanies(db:Database){
 const cycles=new Map<string,Set<string>>();
 for(const row of await db.client`select tenant_id::text as tenant_id,leave_cycle from public.company`)cycles.set(String(row.tenant_id),(cycles.get(String(row.tenant_id))??new Set<string>()).add(String(row.leave_cycle)));
 return (tenantId:string)=>{const one=cycles.get(tenantId);if(one?.size!==1)return null;const [cycle]=[...one];return cycle==='calendar'?'c2c':cycle==='anniversary'?'a2a':null;};
}
const canonical=(row:unknown)=>JSON.stringify(row,(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))):value);
const ordered=(rows:Row[])=>rows.map(canonical).sort();
async function table(db:Database,name:string):Promise<Row[]>{return (await db.client.unsafe('select to_jsonb(t) value from '+name+' t order by to_jsonb(t)::text')).map(row=>row.value as Row);}
/** Every nullable column the combined release block (docs/MIGRATION-ALLOCATION.md, 5000-5090) appends to a table
 * that already holds rows: its ALTER TABLE ... ADD COLUMN statements, by migration. No row that predates the block
 * may hold a value there. migrateApprovedUpgrade proves each column present and null on every row once its
 * migration is applied; a retained row is then compared without it (withoutCombinedReleaseNulls). */
export const COMBINED_RELEASE_NULL_COLUMNS:readonly {tag:string;table:string;columns:readonly string[]}[]=Object.freeze([
 // 3da1419c: an Individual import batch's stage times, stop request and timing record; NULL (not recorded) on every existing batch.
 {tag:'10100_individual_import_stop_timing',table:'payroll_individual_import_job',
  columns:['confirmed_at','import_started_at','cancel_requested_at','cancel_requested_by','cancelled_at','metrics']},
 // 6b7f4edf rev 2: an Excel bank file's bytes and media type; NULL on every generated file that predates 9560 (text content).
 {tag:'9560_bank_payment_export_bytes',table:'bank_payment_export',columns:['content_bytes','content_type']},
 // 5932fc04: an entry's IR / ER case projection; NULL (no case on the list: the earlier marks apply) on every entry
 // that predates 8310 unless its person had a Data check ER mark, which the one-off backfill brings onto the list.
 // fc1ce5ce: the source a sync wrote for each changed person, and who asked for a requested run; NULL on every row that
 // predates 8860 (earlier rows keep only the source they replaced; nightly, final and correction runs name no requester).
 {tag:'8860_reward_data_sync_route_requests',table:'reward_entry_source_prior',columns:['after_source']},
 {tag:'8860_reward_data_sync_route_requests',table:'reward_data_sync_run',columns:['requested_by']},
 // 948d1662: a quantity-priced overtime line's converted quantity; NULL (a money line) on every line that predates 8910.
 {tag:'8910_overtime_line_quantity',table:'attendance_overtime_line',columns:['quantity_unit','quantity_numerator','quantity_denominator']},
 {tag:'8410_reward_er_cases',table:'reward_entry',columns:['case_effects']},
 // 0015f666: a company's own planned start per approval step; NULL (the cycle's start, else the previous step's due
 // date) on every calendar row that predates 8880.
 {tag:'8880_reward_cycle_timeline',table:'reward_calendar',columns:['bu_start','bg_start','gr_start','ctro_start','ec_start','payroll_start']},
 // e87723c4: the review's Matrices merit version; NULL on every review created before 8130 (it keeps its own matrix).
 {tag:'8130_reward_merit_matrix_versions',table:'reward_unit',columns:['merit_version_id']},
 // b47378d2: the scope grant a projected Reward Desk seat came from; NULL on every seat that predates it (old access).
 {tag:'8100_reward_access_scope_grants',table:'reward_member',columns:['scope_grant_id']},
 // df0567ea: a whole-group grant's dates, reason and creator; NULL (from the start, open-ended, none recorded) on every
 // grant that predates them, except grants the 8120 move writes from a group-wide setup grant.
 {tag:'8120_reward_group_grant_store',table:'reward_group_role_grant',columns:['valid_from','valid_to','reason','created_by']},
 // 606b13aa: the role change summary confirmation of an off-cycle decision; NULL on every existing decision.
 {tag:'7990_reward_midyear_set',table:'reward_decision',columns:['role_summary_confirmed']},
 // 343ae9cf: the Cycle readiness open stamp; NULL (not opened through the gate) on every existing reward cycle.
 {tag:'7630_reward_cycle_readiness',table:'reward_cycle',columns:['opened_at','opened_by','open_reason']},
 // e742b5d2: the company's EPF Contribution Rounding Method; NULL (Round by Table) on every existing company row.
 {tag:'7690_company_epf_rate_rounding',table:'company_statutory_my',columns:['epf_rate_rounding']},
 // 15c75a96: when a deleted login's manual setup released its username; NULL (not released) on every existing setup.
 {tag:'7700_external_login_deletion',table:'app_manual_identity_enrollment',columns:['released_at']},
 // 4197534a: a draft's planned Eligibility; NULL (no planned Eligibility) on every existing overtime pattern version.
 {tag:'7620_overtime_pattern_planned_eligibility',table:'overtime_pattern_version',columns:['planned_eligibility']},
 // bc6b5490: the CP38 last-month amount; NULL (the monthly amount throughout) on every existing record.
 {tag:'7540_employee_cp38_history_last_month',table:'employee_cp38',columns:['last_month_amount']},
 {tag:'7390_custom_pcb_selection',table:'employment_tax_selection_my',columns:['custom_pcb_amount','custom_pcb_rate']},
 {tag:'6420_contract_historical_email_recovery',table:'contract_shared_event',columns:['email_reconciliation']},
 {tag:'6420_contract_historical_email_recovery',table:'contract_shared_posting',columns:['after_period_revision']},
 {tag:'6420_contract_historical_email_recovery',table:'app.contract_email_prerequisite_resume',columns:['disposition','begun_xid','begun_backend','begun_login']},
 {tag:'6375_contract_template_lifecycle',table:'automation_document_template',columns:['deleted_at']},
 {tag:'6375_contract_template_lifecycle',table:'automation_document_template_version',columns:['deleted_at']},
 {tag:'6316_contract_shared_signing',table:'contract_shared_letter',columns:['signing_document_id','decision_revision','workflow_run_id','workflow_step_id']},
 {tag:'6317_contract_shared_decision_identity',table:'contract_shared_case_revision',columns:['actor_person_id','actor_name']},
 {tag:'6318_contract_shared_execution_adapters',table:'contract_shared_event',columns:['root_event_id']},
 {tag:'6312_shared_email_rich_body',table:'automation_email_template_version',columns:['body_doc']},
 {tag:'6313_native_contract_counter_and_cutover',table:'employment',columns:['contract_number']},
 {tag:'5010_employee_import_staged_job',table:'employment',columns:['import_pending_attempt_id']},
 {tag:'5010_employee_import_staged_job',table:'person',columns:['import_pending_attempt_id']},
 {tag:'5012_import_release_visibility',table:'domain_event',columns:['import_pending_attempt_id']},
 {tag:'5031_leave_ledger_stage',table:'leave_ledger',columns:['stage_id']},
 {tag:'5036_leave_type_pending_year_cycle',table:'leave_type',columns:['pending_year_cycle_job_id']},
 {tag:'5051_payroll_processing_job',table:'payroll_batch',columns:['processing_job_id','processing_started_at']},
 {tag:'5125_individual_txn_pricing_marker',table:'payroll_individual_txn',columns:['pricing_source','pricing_ref','priced_at']},
 // daa76ed4 Escalation Approval stage clock: NULL on every request submitted before it (never escalates).
 {tag:'5141_attendance_workflow_escalation',table:'attendance_workflow_request',columns:['stage_reached_at','escalate_on']},
 // 96a54ed2 Request On Behalf: NULL on every application filed before it (the employee filed it).
 {tag:'5142_attendance_on_behalf',table:'attendance_correction',columns:['submitted_by_user_id','submitted_by_person_id','submitted_by_name']},
 // 5161 (draft 9770): the team minimum is unset (no minimum) on every company that predates it.
 {tag:'5161_leave_team_minimum_present',table:'company',columns:['leave_team_minimum_present']},
 // Board 511aa74a (5695): no employment that predates it was rehired from another period.
 {tag:'5695_employment_rehire_link',table:'employment',columns:['rehired_from_employment_id']},
 // 80f9d462 (11170): when the last day of an employment was recorded; NULL (not known) on every employment that predates it,
 // whoever has a last day included.
 {tag:'11170_leave_type_proration_rule',table:'employment',columns:['end_recorded_at']},
 {tag:'5760_probation_queue_kinds_and_pbp_tasks',table:'probation_outcome',columns:['extension_months']},
 {tag:'6302_resignation_postings',table:'personnel_posting',columns:['rejected_by','rejected_at','rejection_reason','due_on','baseline_values']},
 // Retained pre-maintenance revisions acquire no inferred item chains or native-source proof.
 {tag:'6690_payroll_history_item_maintenance',table:'payroll_history_import_revision',columns:['maintenance']},
 {tag:'6691_payroll_history_native_baseline_source',table:'payroll_history_import_revision',columns:['native_source']},
 ...['department','position','cost_center','business_unit','label_company_assignment','profile_option','job_grade','grade_group','grade_group_member']
  .map(table=>({tag:'5070_system_label_import_staged_job',table,columns:['import_pending_attempt_id']})),
 // 2e1666ba Part 3 (9600): no leave type that predates it is on the Event / Lifetime Quota cycle, and no request
 // that predates it names an event date.
 {tag:'9600_leave_event_quota',table:'leave_type',columns:['event_days_per_event','event_max_events','event_max_total_days']},
 {tag:'9600_leave_event_quota',table:'leave_request',columns:['event_date']},
 // 60c7dca0 (10140): no request or step that predates it records who submitted it on behalf or how it was decided.
 {tag:'10140_leave_on_behalf',table:'leave_request',columns:['submitted_by_user_id','submitted_by_employment_id','decided_acting_mode','decided_on_behalf_of_employment_id','decided_by_user_id']},
 {tag:'10140_leave_on_behalf',table:'leave_approval_step',columns:['acting_mode','on_behalf_of_employment_id','decided_by_user_id']},
 // f03e1456 (10190): no application that predates it chose a listed reason; its typed reason stays text.
 {tag:'10190_leave_reason',table:'leave_request',columns:['leave_reason_id']},
 // b19e17cd (10300): no application that predates it has a half day on its first or last date.
 {tag:'10300_leave_half_day_edge',table:'leave_request',columns:['half_day_edge']},
 // a32e894e (10370): no leave type that predates it reads carry forward from its tables or names an unpaid-leave pay item.
 {tag:'10370_entitlement_table_carry_and_unpaid_pay_item',table:'leave_type',columns:['unpaid_pay_item_id','carry_by_table_from_year','carry_by_table_confirmed_at','carry_by_table_confirmed_by']},
 // cd72cebb (10460): every application that predates it was filed by a person.
 {tag:'10460_shift_auto_overtime',table:'attendance_correction',columns:['auto_preplanned_shift_id']},
 // 0fad018e (10530): no shared leave group that predates it has a description.
 {tag:'10530_leave_shared_group_description',table:'leave_shared_group',columns:['description']},
 // cc6006e7 (10570): no company that predates it has saved who may ask with the new panel; its earlier value decides.
 {tag:'10570_replacement_request_selection',table:'toil_policy',columns:['request_selection_mode','request_criteria']},
 // c507f512 (10580): no application that predates it is a resubmission of another.
 {tag:'10580_leave_resubmission',table:'leave_request',columns:['resubmitted_from_id']},
 // cc6006e7 stage 3 (10590): no company that predates it has a fixed calendar expiry date, and no credit that predates it says
 // which rule gave its date.
 {tag:'10590_replacement_credit_fixed_expiry',table:'toil_policy',columns:['expiry_fixed_month','expiry_fixed_day']},
 {tag:'10590_replacement_credit_fixed_expiry',table:'toil_accrual',columns:['expiry_rule']},
 // 9f7e15ef stage 2 (10640): every request and file that predates it belongs to no application of several dates.
 {tag:'10640_overtime_application',table:'attendance_correction',columns:['overtime_application_id']},
 {tag:'10640_overtime_application',table:'attendance_correction_attachment',columns:['overtime_application_id']},
 // d5444f97 (10820): no leave type that predates it names a pay item for leave when an employee resigns.
 {tag:'10820_leave_resignation_pay_items',table:'leave_type',columns:['encashment_pay_item_id','overtaken_pay_item_id','negative_pay_item_id']},
 // 790f6fbc (10860): no run that predates it was generated until a month, and none recorded the earning method or the earned days.
 {tag:'10860_leave_generation_until_month',table:'leave_generation_run',columns:['until_month']},
 {tag:'10860_leave_generation_until_month',table:'leave_generation_run_item',columns:['earning_method','earned_days']},
 // ba72bef2 (10880): no leave type that predates it has chosen an approval workflow.
 {tag:'10880_leave_type_approval_workflow',table:'leave_type',columns:['approval_template_id']},
 // bf9cab9e stage 2 (10920): no approval step that predates it belongs to a level that asks everyone at once.
 {tag:'10920_leave_approval_levels_together',table:'leave_approval_step',columns:['level_index','open_together']},
 {tag:'10920_leave_approval_levels_together',table:'leave_cancellation_step',columns:['level_index','open_together']},
 // 54667f1a (10940): no leave type that predates it has a recorded change of how its days arrive.
 {tag:'10940_leave_earning_changed_at',table:'leave_type',columns:['earning_changed_at']},
 // 86f2a191 (11060): no workflow of these fixtures is in an account whose order it starts, so none gets a code or a place.
 {tag:'11060_leave_workflow_order',table:'leave_approval_template',columns:['code','priority']},
 // a90db304 (11070): no run that predates it was started by the scheduler, failed or has a summary; no line has a failure reason; no
 // ledger row names the run that wrote it.
 {tag:'11070_leave_generation_execution_records',table:'leave_generation_run',columns:['employee_group','slot_at','started_at','finished_at','failure_reason','summary','heartbeat_at','claim_token']},
 {tag:'11070_leave_generation_execution_records',table:'leave_generation_run_item',columns:['failure_reason']},
 {tag:'11070_leave_generation_execution_records',table:'leave_ledger',columns:['generation_run_id']},
 // 8c6b510b (11090): no cancellation or step that predates it records how it was decided on behalf of its approver.
 {tag:'11090_leave_cancellation_on_behalf',table:'leave_cancellation_step',columns:['acting_mode','on_behalf_of_employment_id','decided_by_user_id']},
 {tag:'11090_leave_cancellation_on_behalf',table:'leave_cancellation_request',columns:['decided_acting_mode','decided_on_behalf_of_employment_id','decided_by_user_id']},
]);
export const COMBINED_RELEASE_DEFAULT_COLUMNS=Object.freeze([{tag:'8100_reward_access_scope_grants',table:'reward_member',column:'source',value:'access'},{tag:'6375_contract_template_lifecycle',table:'automation_document_template_version',column:'note',value:''},{tag:'6380_contract_native_system_kernel',table:'contract_shared_event',column:'actor_type',value:'user'},{tag:'6990_individual_import_template_version',table:'payroll_individual_import_job',column:'template_version',value:1},{tag:'7060_payroll_reprocess_tax_source',table:'payroll_tax_basis_replacement',column:'recalculated',value:false},
 // 10040 (16282297): every eligibility rule that predates it selects by its criteria, exactly as before.
 {tag:'10040_entitlement_selection_members',table:'entitlement_eligibility_rule',column:'selection_mode',value:'criteria'},
 {tag:'10310_toil_expiry_basis',table:'toil_policy',column:'expiry_basis',value:'approval_date'},
 // 10670 (b3a88b4c): no leave type that predates it follows Replacement Credit.
 {tag:'10670_leave_type_follow_replacement_credit',table:'leave_type',column:'follow_replacement_credit',value:false},
 // 10910 (ea12f4c1): no leave type of these fixtures is one whose every day is already unpaid, so each stays Balance-Based.
 // The types the migration does mark are proved in test/leave-entitlement-type-10910-upgrade.test.ts.
 {tag:'10910_leave_entitlement_type',table:'leave_type',column:'entitlement_type',value:'balance'},
 // 10930 (df384f3d): every leave type that predates it keeps its Reason field.
 {tag:'10930_leave_type_reason',table:'leave_type',column:'reason_shown',value:true},
 // 86f2a191 (11060): no workflow that predates it names its companies.
 {tag:'11060_leave_workflow_order',table:'leave_approval_template',column:'all_companies',value:false},
 // a90db304 (11070): every run that predates it was started by a person and finished; nobody was counted as failed.
 {tag:'11070_leave_generation_execution_records',table:'leave_generation_run',column:'execution_type',value:'manual'},
 {tag:'11070_leave_generation_execution_records',table:'leave_generation_run',column:'status',value:'completed'},
 {tag:'11070_leave_generation_execution_records',table:'leave_generation_run',column:'employees_errored',value:0}] as const);
/** NOT NULL columns a release adds to a table that already holds rows, with a value its migration derives from each
 * row's own columns. The columns that derivation reads must all be in the row (a full-row capture); the value must
 * equal it, and only then is a retained row compared without the column. assertCombinedReleaseNulls proves the same
 * on every row once the migration is applied. */
export const COMBINED_RELEASE_DERIVED_COLUMNS:readonly {tag:string;table:AiSensitiveTable;column:string;reads:readonly string[];derive:(row:Row)=>unknown}[]=Object.freeze(
 // 9500 (AI-native S6b): a type existing before 9500 is marked sensitive exactly when today's word list matches one of
 // its shown names (coordinator ruling 1, 14 Dec 2026), frozen in test/helpers/ai-sensitive-legacy.ts.
 [...AI_SENSITIVE_TABLES.map(table=>({tag:'9500_ai_sensitive_type_mark',table,column:'ai_sensitive',
  reads:table==='leave_type'?['name','i18n']:table==='pay_component'?['name','label']:['name'],derive:(row:Row)=>legacyAiSensitive(table,row)})),
 // 10030 (030d6d8d): a leave type existing before 10030 is placed in its category by the one rule (lib/leave-category.ts),
 // from its role first and then its name.
 {tag:'10030_leave_type_category',table:'leave_type' as const,column:'category',reads:['role','name'],
  derive:(row:Row)=>leaveCategoryFor({role:row.role as string|null,name:row.name as string})}]);
// Snapshot keys that name a widened table by another word.
const SNAPSHOT_TABLE_ALIASES:Readonly<Record<string,string>>={audit:'domain_event',people:'person'};
/** A retained row of a widened table, compared without the combined release's columns. Each one the row carries
 * must be null; a row that lacks them (an original-column capture) is returned unchanged. */
export function withoutCombinedReleaseNulls(name:string,row:Row):Row{
 const tableName=name.replace(/^public\./,''),target=SNAPSHOT_TABLE_ALIASES[tableName]??tableName;
 let normalized=row;
 for(const entry of COMBINED_RELEASE_DEFAULT_COLUMNS)if(entry.table===target&&Object.hasOwn(normalized,entry.column)){expect(normalized[entry.column],tableName+'.'+entry.column+' ('+entry.tag+') on a retained row').toBe(entry.value);const {[entry.column]:_added,...original}=normalized;normalized=original;}
 for(const entry of COMBINED_RELEASE_DERIVED_COLUMNS)if(entry.table===target&&Object.hasOwn(normalized,entry.column)){
  for(const read of entry.reads)expect(Object.hasOwn(normalized,read),tableName+'.'+entry.column+' ('+entry.tag+') is checked against '+read).toBe(true);
  expect(normalized[entry.column],tableName+'.'+entry.column+' ('+entry.tag+') derived on a retained row').toBe(entry.derive(normalized));
  const {[entry.column]:_added,...original}=normalized;normalized=original;
 }
 // 10170 (0a9934e0) added the minimum days per application, empty; 10950 (54667f1a) gives each leave type the one that stands for
 // its durations. A retained row holds exactly that, or nothing where only 10170 ran (which of the two: assertCombinedReleaseNulls).
 if(target==='leave_type'&&Object.hasOwn(normalized,'min_days_per_application')){
  const {min_days_per_application:held,...original}=normalized;
  if(held!==null)expect(Number(held),tableName+'.min_days_per_application (10950) on a retained row').toBe(minimumAfter10950(original));
  normalized=original;
 }
 for(const entry of COMBINED_RELEASE_NULL_COLUMNS)if(entry.table===target)for(const column of entry.columns){
  if(!Object.hasOwn(normalized,column))continue;
  expect(normalized[column],tableName+'.'+column+' ('+entry.tag+') on a retained row').toBeNull();
  const {[column]:_added,...original}=normalized;normalized=original;
 }
 return normalized;
}
/** After the complete migrate: each column whose migration the applied journal holds exists, and no row holds a value. */
async function assertCombinedReleaseNulls(db:Database,migrationsFolder:string){
 const applied=new Set((JSON.parse(readFileSync(join(migrationsFolder,'meta/_journal.json'),'utf8')).entries as {tag:string}[]).map(entry=>entry.tag));
 for(const entry of COMBINED_RELEASE_DEFAULT_COLUMNS){
  if(!applied.has(entry.tag))continue;
  expect(await db.client`select 1 as present from information_schema.columns where table_schema='public' and table_name=${entry.table} and column_name=${entry.column}`,entry.table+'.'+entry.column+' added by '+entry.tag).toEqual([{present:1}]);
  expect(await db.client.unsafe('select count(*)::int as held from public."'+entry.table+'" where "'+entry.column+'" is distinct from $1',[entry.value]),entry.table+'.'+entry.column+' has its default on every upgraded row').toEqual([{held:0}]);
 }
 for(const entry of COMBINED_RELEASE_DERIVED_COLUMNS){
  if(!applied.has(entry.tag))continue;
  expect(await db.client`select 1 as present from information_schema.columns where table_schema='public' and table_name=${entry.table} and column_name=${entry.column} and is_nullable='NO'`,entry.table+'.'+entry.column+' added by '+entry.tag).toEqual([{present:1}]);
  const rows=(await db.client.unsafe('select to_jsonb(t) as value from public."'+entry.table+'" t')).map(row=>row.value as Row);
  for(const value of rows)expect(value[entry.column],entry.table+'.'+entry.column+' derived on '+JSON.stringify(legacyTypeNames(entry.table,value))).toBe(entry.derive(value));
 }
 // 10170, 10950: the minimum on every upgraded row, or none yet where the journal ends between the two.
 if(applied.has('10170_leave_type_min_days_per_application'))for(const {value} of await db.client`select to_jsonb(t) as value from public.leave_type t`){
  const row=value as Row,{min_days_per_application:held,...original}=row;
  expect(held==null?null:Number(held),'leave_type.min_days_per_application of '+row.id).toBe(applied.has('10950_leave_minimum_decides_durations')?minimumAfter10950(original):null);
 }
 for(const entry of COMBINED_RELEASE_NULL_COLUMNS){
  if(!applied.has(entry.tag))continue;
  // Only literal registry identities choose a schema; legacy unqualified entries remain public.
  const identity=/^(?:(public|app)\.)?([a-z_][a-z0-9_]*)$/.exec(entry.table);
  if(!identity)throw Error('Invalid reviewed nullable-column table identity.');
  const schema=identity[1]??'public',tableName=identity[2]!;
  for(const column of entry.columns){
   if(!/^[a-z_][a-z0-9_]*$/.test(column))throw Error('Invalid reviewed nullable-column identity.');
   expect(await db.client`select 1 as present from information_schema.columns where table_schema=${schema} and table_name=${tableName} and column_name=${column}`,entry.table+'.'+column+' added by '+entry.tag).toEqual([{present:1}]);
   expect(await db.client.unsafe('select count(*)::int as held from "'+schema+'"."'+tableName+'" where "'+column+'" is not null'),entry.table+'.'+column+' is null on every upgraded row').toEqual([{held:0}]);
  }
 }
}
/** Stage the complete ordinary prefix immediately before 2107, inspect exactly that transition,
 * then migrate every remaining journal entry. No SQL is installed outside the ordinary migrator. */
export async function migrateApprovedUpgrade(db:Database, migrationsFolder = 'db/migrations'):Promise<ApprovedUpgradeWitness>{
 const journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8'));
 assertApprovedUpgradeTail(journal.entries);
 const boundary=journal.entries.findIndex((entry:{tag:string})=>entry.tag==='2107_probation_module_permission');
 const folder=mkdtempSync(join(tmpdir(),'aihr-approved-permission-upgrade-'));
 try{
  mkdirSync(join(folder,'meta'));
  for(const entry of journal.entries.slice(0,boundary+1))copyFileSync('db/migrations/'+entry.tag+'.sql',join(folder,entry.tag+'.sql'));
  writeFileSync(join(folder,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary)}));
  await migrate(db.db,{migrationsFolder:folder});
  const configs=await table(db,'public.access_configuration'),generations=await table(db,'app.access_profile_write_generation');
  const groups=await table(db,'public.access_group'),users=await table(db,'public.app_user'),legacyAccess=await table(db,'public.probation_access'),memberships=await table(db,'public.access_membership'),capabilities=await table(db,'public.access_capability');
  const groupsBefore=await table(db,'public.access_group_grant'),overridesBefore=await table(db,'public.access_user_override'),eventsBefore=await table(db,'public.domain_event');
  const eligible=(await db.client`select tenant_id from access_configuration union select tenant_id from probation_access order by tenant_id`).map(row=>String(row.tenant_id));
  const namedAdmins=await db.client`select distinct a.tenant_id,a.user_id from probation_access a join app_user u on u.id=a.user_id and u.tenant_id=a.tenant_id where a.role='admin' and a.valid_from<=(now() at time zone 'Asia/Kuala_Lumpur')::date and (a.valid_to is null or a.valid_to>=(now() at time zone 'Asia/Kuala_Lumpur')::date) and u.archived_at is null and not app.login_blocked(u.id) order by a.tenant_id,a.user_id`;
  const [clock]=await db.client`select clock_timestamp()::text at`;
  writeFileSync(join(folder,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary+1)}));
  await migrate(db.db,{migrationsFolder:folder});
  const groupAfter=await table(db,'public.access_group_grant'),overrideAfter=await table(db,'public.access_user_override'),eventsAfter=await table(db,'public.domain_event');
  const eventsRaw=[...await db.client`select * from domain_event order by id`] as Row[];
  const newRows=(before:Row[],after:Row[])=>after.filter(row=>!before.some(old=>old.id===row.id));
  const grants=newRows(groupsBefore,groupAfter),overrides=newRows(overridesBefore,overrideAfter),events=newRows(eventsBefore,eventsAfter);
  for(const [before,after] of [[groupsBefore,groupAfter],[overridesBefore,overrideAfter],[eventsBefore,eventsAfter]])expect(ordered(after.filter(row=>before.some(old=>old.id===row.id)))).toEqual(ordered(before));
  const expectedGroups=groups.filter(row=>eligible.includes(String(row.tenant_id))&&row.system_administrator===true&&row.retired_at===null).map(row=>({tenant_id:row.tenant_id,group_id:row.id,capability_id:'probation.module',company_id:null,retired_at:null}));
  expect(ordered(grants.map(({tenant_id,group_id,capability_id,company_id,retired_at})=>({tenant_id,group_id,capability_id,company_id,retired_at})))).toEqual(ordered(expectedGroups));
  expect(ordered(overrides.map(({tenant_id,user_id,capability_id,effect,company_id,retired_at})=>({tenant_id,user_id,capability_id,effect,company_id,retired_at})))).toEqual(ordered(namedAdmins.map(({tenant_id,user_id})=>({tenant_id,user_id,capability_id:'probation.module',effect:'allow',company_id:null,retired_at:null}))));
  for(const row of [...grants,...overrides]){expect(String(row.id)).toMatch(/^[0-9a-f-]{36}$/);expect(Date.parse(String(row.created_at))).toBeGreaterThanOrEqual(Date.parse(String(clock.at)));}
  expect(events).toHaveLength(eligible.length);
  expect(events.map(row=>String(row.tenant_id)).sort()).toEqual(eligible.slice().sort());
  for(const event of events){
   expect(event).toMatchObject({aggregate_type:'access-configuration',aggregate_id:event.tenant_id,event_type:'probation.module-permission.registered',actor_type:'system',actor_id:null,subject_employment_id:null,payload});
   expect(event.payload).toEqual(payload);expect(String(event.id)).toMatch(/^[0-9a-f-]{36}$/);
   expect(Date.parse(String(event.occurred_at))).toBeGreaterThanOrEqual(Date.parse(String(clock.at)));
  }
  const capabilityAfter=await table(db,'public.access_capability');
  expect(ordered(capabilityAfter.filter(row=>row.id!=='probation.module'))).toEqual(ordered(capabilities));
  expect(capabilityAfter.filter(row=>row.id==='probation.module')).toEqual([{id:'probation.module',scope:'tenant',supported:true,bindings:[{owner:'app.probation_config_admin',operation:'configure-all-entitled-companies'},{owner:'app.probation_request_activation',operation:'activate-reviewed-cutover'},{owner:'app.probation_navigation_access',operation:'page'}]}]);
  expect(await table(db,'public.probation_access')).toEqual(legacyAccess);expect(await table(db,'public.access_membership')).toEqual(memberships);
  const configsAfter=await table(db,'public.access_configuration'),generationsAfter=await table(db,'app.access_profile_write_generation');
  expect(configsAfter).toHaveLength(configs.length);expect(generationsAfter).toHaveLength(generations.length);
  const configurations=configs.map(before=>{
   const after=configsAfter.find(row=>row.tenant_id===before.tenant_id)!;
   expect(after).toEqual({...before,revision:after.revision,updated_at:after.updated_at});
   expect(after.revision).not.toBe(before.revision);expect(Date.parse(String(after.updated_at))).toBeGreaterThanOrEqual(Date.parse(String(clock.at)));
   return {before,after};
  });
  const generationPairs=generations.map(before=>{
   const after=generationsAfter.find(row=>row.tenant_id===before.tenant_id)!;
   expect(after).toEqual({...before,generation:Number(before.generation)+(configs.some(row=>row.tenant_id===before.tenant_id)?1:0)});return {before,after};
  });
  expect(await table(db,'public.access_group')).toEqual(groups);expect(await table(db,'public.app_user')).toEqual(users);
  const [movementClock]=await db.client`select clock_timestamp()::text at`;
  // 10020 (2e1666ba rev 4) is in this final phase: capture every leave type's cycle and rule version before it runs.
  // So is 10950 (54667f1a): capture what it decides from, too.
  const finalTags=(JSON.parse(readFileSync(join(migrationsFolder,'meta/_journal.json'),'utf8')) as {entries:{tag:string}[]}).entries.map(row=>row.tag);
  const appliesLeaveCycles=finalTags.includes('10020_leave_type_cycle_from_company'),appliesLeaveMinimum=finalTags.includes('10950_leave_minimum_decides_durations');
  const leaveTypesBefore=appliesLeaveCycles?[...await db.client`select id::text as id,tenant_id::text as tenant_id,year_cycle_override,rule_version,durations,max_consecutive_days,override_rules,allow_negative_balance,allow_unpaid_leave from public.leave_type order by id`]:[];
  await migrate(db.db,{migrationsFolder});
  // Each leave type with no cycle of its own in a one-cycle tenant now holds exactly that cycle and moved rule_version
  // once (the 0925/9500 trigger); every other leave type kept its cycle. Retained rows are restored only for these.
  const leaveCycleFor=await leaveCycleFromCompanies(db);
  const leaveTypesAfter=new Map((await db.client`select id::text as id,year_cycle_override,rule_version from public.leave_type`).map(row=>[String(row.id),row] as const));
  const leaveCycles=leaveTypesBefore.flatMap(before=>{
   const after=leaveTypesAfter.get(String(before.id));
   expect(after,'leave_type '+before.id+' is retained').toBeDefined();
   const expected=before.year_cycle_override===null?leaveCycleFor(String(before.tenant_id)):null;
   expect(dropsBalanceRule10950(before),'leave_type '+before.id+' of this fixture has no rule 10950 drops').toBe(false);
   const minimumMoves=appliesLeaveMinimum&&changedBy10950(before);
   expect(after!.year_cycle_override,'leave_type '+before.id+' cycle, from its tenant where it had none (10020)').toBe(expected??before.year_cycle_override);
   expect(Number(after!.rule_version),'leave_type '+before.id+' rule_version moved once by each of 10020 and 10950 that wrote it').toBe(Number(before.rule_version)+(expected===null?0:1)+(minimumMoves?1:0));
   if(expected===null&&!minimumMoves)return [];
   return [{id:String(before.id),before:{year_cycle_override:before.year_cycle_override,rule_version:before.rule_version},after:{year_cycle_override:after!.year_cycle_override,rule_version:after!.rule_version}}];
  });
  expect(await db.client`select id from public.company where display_group_field is not null or display_group_option_id is not null`).toEqual([]);
  expect(await db.client`select user_id from public.reward_group_role_grant`).toEqual([]);
  // The combined release appends nullable columns (5012 adds the staged-import marker to domain_event). Each is
  // present and null on every upgraded row, and only then is a retained event compared without it.
  await assertCombinedReleaseNulls(db,migrationsFolder);
  const requestedJournal=JSON.parse(readFileSync(join(migrationsFolder,'meta/_journal.json'),'utf8')) as {entries:{tag:string}[]};
  // Board 55958aa0 (10800): the three API Builder permissions for every active System administrator and HR administrator
  // group, and per customer that received them one system event and a new access configuration revision.
  const includesApiBuilderAdmins=requestedJournal.entries.some(row=>row.tag==='10800_api_builder_administrator_access');
  const apiBuilderHolders=includesApiBuilderAdmins?groups.filter(row=>(row.legacy_key==='system_administrator'||row.legacy_key==='hr_admin')&&row.retired_at===null):[];
  const apiBuilderTenants=[...new Set(apiBuilderHolders.map(row=>String(row.tenant_id)))].sort();
  const apiBuilderCapabilities=['integration.api_view','integration.api_manage','integration.api_approve'];
  const finalEvents=(await table(db,'public.domain_event')).map(row=>withoutCombinedReleaseNulls('domain_event',row));
  expect(finalEvents.filter(row=>eventsAfter.some(prior=>prior.id===row.id))).toEqual(eventsAfter);
  const apiBuilderEvents=finalEvents.filter(row=>!eventsAfter.some(prior=>prior.id===row.id));
  expect(apiBuilderEvents.map(row=>String(row.tenant_id)).sort()).toEqual(apiBuilderTenants);
  for(const event of apiBuilderEvents){
   const roles=[...new Set(apiBuilderHolders.filter(row=>row.tenant_id===event.tenant_id).map(row=>String(row.legacy_key)))].sort();
   expect(event).toMatchObject({aggregate_type:'access-configuration',aggregate_id:event.tenant_id,event_type:'access-configuration.api-builder-administrators-granted',actor_type:'system',actor_id:null,subject_employment_id:null});
   expect(event.payload).toEqual({capabilityIds:apiBuilderCapabilities,roles,scope:'all-companies',board:'55958aa0',migration:'10800_api_builder_administrator_access'});
   expect(Date.parse(String(event.occurred_at))).toBeGreaterThanOrEqual(Date.parse(String(movementClock.at)));
  }
  const apiBuilderEventsRaw=([...await db.client`select * from domain_event order by id`] as Row[]).filter(row=>apiBuilderEvents.some(event=>event.id===row.id));
  const finalGroups=await table(db,'public.access_group_grant'),movementGrants=newRows(groupAfter,finalGroups);
  expect(ordered(finalGroups.filter(row=>groupAfter.some(prior=>prior.id===row.id)))).toEqual(ordered(groupAfter));
  const includesMovement=requestedJournal.entries.some(row=>row.tag==='5773_movement_payroll_protection_and_delete');
  const movementHolders=includesMovement?groups.filter(row=>row.legacy_key==='system_administrator'&&row.retired_at===null):[];
  // Board 132ddc4b (10150): "Answer support tickets" for every active System administrator and HR administrator group.
  const includesSupportAnswer=requestedJournal.entries.some(row=>row.tag==='10150_support_ticket_answer_access');
  const supportHolders=includesSupportAnswer?groups.filter(row=>(row.legacy_key==='system_administrator'||row.legacy_key==='hr_admin')&&row.retired_at===null):[];
  // AI-native P1-7 (10280): "Workforce insights" is added with no holders; no group grant appears.
  const includesInsights=requestedJournal.entries.some(row=>row.tag==='10280_ai_team_efficiency');
  // Board 4972accf (10660): the three API Builder permissions are added with no holders; 10800 (above) then grants them.
  const includesApiBuilder=requestedJournal.entries.some(row=>row.tag==='10660_api_builder');
  expect(ordered(movementGrants.map(({tenant_id,group_id,capability_id,company_id,retired_at})=>({tenant_id,group_id,capability_id,company_id,retired_at})))).toEqual(ordered([
   ...movementHolders.map(group=>({tenant_id:group.tenant_id,group_id:group.id,capability_id:'workforce.movement.delete',company_id:null,retired_at:null})),
   ...supportHolders.map(group=>({tenant_id:group.tenant_id,group_id:group.id,capability_id:'support.ticket.answer',company_id:null,retired_at:null})),
   ...apiBuilderHolders.flatMap(group=>apiBuilderCapabilities.map(capability_id=>({tenant_id:group.tenant_id,group_id:group.id,capability_id,company_id:null,retired_at:null})))]));
  for(const grant of movementGrants){expect(String(grant.id)).toMatch(/^[0-9a-f-]{36}$/);expect(Date.parse(String(grant.created_at))).toBeGreaterThanOrEqual(Date.parse(String(movementClock.at)));}
  expect((await table(db,'public.access_capability')).filter(row=>row.id==='workforce.movement.delete')).toEqual(includesMovement?[{id:'workforce.movement.delete',scope:'company',supported:true,bindings:[{owner:'core/movement.ts:reverseMovementEvent',operation:'delete'},{owner:'core/movement.ts:reverseMovementForImportTx',operation:'import-delete-revert'},{owner:'app/admin/personnel/[employmentId]/movement-history-actions.tsx',operation:'delete-affordance'}]}]:[]);
  expect((await table(db,'public.access_capability')).filter(row=>row.id==='support.ticket.answer')).toEqual(includesSupportAnswer?[{id:'support.ticket.answer',scope:'company',supported:true,bindings:[{owner:'app.support_desk_company_ids',operation:'read-answer'},{owner:'app.support_ticket_answerers',operation:'assign-notify'},{owner:'app/support/desk/page.tsx',operation:'page'}]}]:[]);
  expect((await table(db,'public.access_capability')).filter(row=>row.id==='ai.workforce_insights')).toEqual(includesInsights?[{id:'ai.workforce_insights',scope:'tenant',supported:true,bindings:[{owner:'app.ai_team_efficiency',operation:'read'},{owner:'public.ai_team_standard_time',operation:'configure'},{owner:'app/control-tower/teams/efficiency/page.tsx',operation:'page'}]}]:[]);
  expect((await table(db,'public.access_capability')).filter(row=>String(row.id).startsWith('integration.')).sort((x,y)=>String(x.id)<String(y.id)?-1:1)).toEqual(includesApiBuilder?[
   {id:'integration.api_approve',scope:'company',supported:true,bindings:[{owner:'app.api_builder_company_ids',operation:'approve'},{owner:'core/api-builder/approval.ts',operation:'decide'}]},
   {id:'integration.api_manage',scope:'company',supported:true,bindings:[{owner:'app.api_builder_company_ids',operation:'write'},{owner:'app.api_connection_secret_put',operation:'seal'},{owner:'app.api_connection_secrets',operation:'unseal'},{owner:'core/api-builder/run.ts',operation:'run'}]},
   {id:'integration.api_view',scope:'company',supported:true,bindings:[{owner:'app.api_builder_company_ids',operation:'read'},{owner:'app/admin/settings/api-builder/page.tsx',operation:'page'}]}]:[]);
  expect(await table(db,'public.access_user_override')).toEqual(overrideAfter);
  // Outside 10800's customers the configuration and the profile write generation are exactly as the probation phase left
  // them; each 10800 customer has a new revision (moving its generation once). The witness then carries the final row.
  const finalConfigs=await table(db,'public.access_configuration'),finalGenerations=await table(db,'app.access_profile_write_generation');
  expect(finalConfigs).toHaveLength(configsAfter.length);expect(finalGenerations).toHaveLength(generationsAfter.length);
  const revised=(tenantId:unknown)=>apiBuilderTenants.includes(String(tenantId))&&configsAfter.some(row=>row.tenant_id===tenantId);
  for(const after of configsAfter){
   const final=finalConfigs.find(row=>row.tenant_id===after.tenant_id)!;
   if(!revised(after.tenant_id)){expect(final).toEqual(after);continue;}
   expect(final).toEqual({...after,revision:final.revision,updated_at:final.updated_at});expect(final.revision).not.toBe(after.revision);
   expect(Date.parse(String(final.updated_at))).toBeGreaterThanOrEqual(Date.parse(String(movementClock.at)));
  }
  for(const after of generationsAfter)expect(finalGenerations.find(row=>row.tenant_id===after.tenant_id)).toEqual({...after,generation:Number(after.generation)+(revised(after.tenant_id)?1:0)});
  const finalPair=(rows:Row[])=>({before,after}:{before:Row;after:Row})=>({before,after:rows.find(row=>row.tenant_id===after.tenant_id)!});
  return {events:[...events,...apiBuilderEvents],eventsRaw:[...eventsRaw.filter(row=>events.some(event=>event.id===row.id)),...apiBuilderEventsRaw],grants:[...grants,...movementGrants],overrides,
   configurations:configurations.map(finalPair(finalConfigs)),generations:generationPairs.map(finalPair(finalGenerations)),leaveCycles};
 }finally{rmSync(folder,{recursive:true,force:true});}
}
/** Remove ONLY exact independently validated new rows, or restore ONLY exact independently
 * validated permission revisions. Unexpected audit mutations or extra rows remain visible. */
export function retainedUpgradeRows(name:string,rows:unknown[],witness?:ApprovedUpgradeWitness):unknown[]{
 const tableName=name.replace(/^public\./,'');
 const result=rows.flatMap(item=>{
  const parsed=typeof item==='string'?JSON.parse(item):item;
  const wrapper=parsed as Row;
  const field=wrapper&&typeof wrapper==='object'&&Object.keys(wrapper).length===1&&('row' in wrapper||'value' in wrapper)?('row' in wrapper?'row':'value'):null;
  const row=(field?wrapper[field]:parsed) as Row;
  // A combined-release column must be null on the row before the row is compared without it.
  let normalized=withoutCombinedReleaseNulls(tableName,row);
  if((tableName==='reward_unit'||tableName==='units')&&Object.hasOwn(row,'preparation_required')){
   expect(row.preparation_required,'historical reviews retain unrecorded preparation, never fabricated release proofs').toBe(false);
   const {preparation_required:_preparation,...original}=normalized;normalized=original;
  }
  if(tableName==='pay_component'&&Object.hasOwn(row,'applied_company_ids')){
   expect(row.applied_company_ids,'legacy Pay Items retain all-company availability').toBeNull();
   const {applied_company_ids:_companies,...original}=normalized;normalized=original;
  }
  if(tableName==='company'&&row.display_group_field===null&&row.display_group_option_id===null){
   const {display_group_field:_field,display_group_option_id:_option,...original}=normalized;
   normalized=original;
  }
  if(witness){
   const additions=tableName==='domain_event'||tableName==='audit'?witness.events:tableName==='access_group_grant'?witness.grants:tableName==='access_user_override'?witness.overrides:[];
   const added=additions.find(value=>value.id===row.id);
   if(added){
    const raw=witness.eventsRaw.find(value=>value.id===row.id);
    // A fixture may capture only its original columns (captureTenantUpgradeRows), while a row added in the final phase
    // (10800's events) carries every current column: it is then compared on exactly the fixture's columns, each of which
    // the validated row must have.
    const project=(value:Row)=>Object.keys(normalized).every(key=>Object.hasOwn(value,key))?[canonical(Object.fromEntries(Object.keys(normalized).map(key=>[key,value[key]])))]:[];
    expect([canonical(added),...(raw?[canonical(raw)]:[]),...project(added),...(raw?project(raw):[])]).toContain(canonical(normalized));return [];
   }
   const pairs=name==='app.access_profile_write_generation'?witness.generations:tableName==='access_configuration'?witness.configurations:[];
   const pair=pairs.find(value=>value.after.tenant_id===row.tenant_id);
   if(pair){
    // Fixtures may compare only their original columns. Each present changed field must match
    // the fully validated transition before its original value is restored for comparison.
    normalized={...normalized};
    for(const key of Object.keys(pair.before))if(key in row&&canonical(pair.before[key])!==canonical(pair.after[key])){expect(row[key]).toEqual(pair.after[key]);normalized[key]=pair.before[key];}
   }
   // 10020, 10950: a leave type either wrote must hold exactly the validated values before its originals return.
   const cycle=tableName==='leave_type'?witness.leaveCycles.find(value=>value.id===String(row.id)):undefined;
   if(cycle){
    normalized={...normalized};
    for(const key of ['year_cycle_override','rule_version'])if(key in row){expect(canonical(row[key]),'leave_type.'+key+' (10020, 10950) on '+row.id).toEqual(canonical(cycle.after[key]));normalized[key]=cycle.before[key];}
   }
  }
  return [typeof item==='string'?canonical(normalized):field?{...wrapper,[field]:normalized}:normalized];
 });
 return rows.every(item=>typeof item==='string')?(result as string[]).sort():result;
}
export function retainedUpgradeSnapshot(snapshot:Record<string,unknown>,witness?:ApprovedUpgradeWitness){return Object.fromEntries(Object.entries(snapshot).map(([key,value])=>[key,Array.isArray(value)?retainedUpgradeRows(key,value,witness):value]));}
/** Preserve every original column of the explicitly owned synthetic business rows across a
 * second, full-source phase. Later nullable schema additions are not mistaken for rewritten facts. */
export async function captureTenantUpgradeRows(db:Database,tenantIds:string[],names:string[]){
 const definitions=await Promise.all(names.map(async name=>{
  const [schema,tableName]=name.includes('.')?name.split('.'):['public',name];
  const columns=(await db.client`select column_name from information_schema.columns where table_schema=${schema} and table_name=${tableName} order by ordinal_position`).map(row=>String(row.column_name));
  expect(columns.length,name+' original columns').toBeGreaterThan(0);
  return {name,schema,tableName,columns};
 }));
 const quote=(name:string)=>'"'+name.replaceAll('"','""')+'"';
 const read=async()=>{
  const snapshot:Record<string,unknown>={};
  for(const definition of definitions){
   const scoped=definition.columns.includes('tenant_id')?' where t.tenant_id=any($1::uuid[])':definition.tableName==='tenant'?' where t.id=any($1::uuid[])':'';
   const params=scoped?[tenantIds,definition.columns]:[definition.columns];
   const index=scoped?2:1;
   snapshot[definition.name]=await db.client.unsafe('select value from (select (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(t)) where key=any($'+index+'::text[])) value from '+quote(definition.schema)+'.'+quote(definition.tableName)+' t'+scoped+') retained order by retained.value::text',params);
  }
  return snapshot;
 };
 return {before:await read(),read};
}
