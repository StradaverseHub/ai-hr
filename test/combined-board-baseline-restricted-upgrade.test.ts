/** Exact public F8/Board924 historical replay +145 forward bodies, populated BEFORE either upgrade.
 * Separate from the existing729 rehearsal. Disposable source-derived evidence, never an installed-ledger export.
 * Board business records are produced by the frozen native child, not copied/forged managed state.
 * A second phase applies the independently pinned Board50 plus the separately appended public-guidance migration to both actual1069 databases.
 */
import {createHash,randomUUID} from 'node:crypto';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {withFrozenPostgresPatchHash} from './helpers/approved-phone-dependency';
import postgres from 'postgres';
import {getTableName,sql} from 'drizzle-orm';
import {drizzle} from 'drizzle-orm/postgres-js';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import type {PgTable} from 'drizzle-orm/pg-core';
import {afterAll,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {createDb} from '../db/client';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {todayInKualaLumpur} from '../lib/hr-date';
import {seedCatalogsAt} from '../scripts/seed-catalogs';
import {closeAll,entitledCtx,owner,resetDb,seedBase,setModule} from './harness';
import {assertApprovedUpgradeTail} from './helpers/approved-upgrade';
import {changedBy10950,dropsBalanceRule10950,minimumAfter10950} from './helpers/leave-minimum-10950';
import {copyTenantRowsAtPrefix} from './helpers/prefix-seed';
import {PROJECT_INSTALLED_OWNERSHIP} from './helpers/installed-owner-projection';
import {pgSqlState} from '../lib/db-error';
import {snapshotCatalogue,catalogueDifferences,snapshotPublicRows,purposeOwned,ownerRoleGraph,ownerAttributes,ledger,leftovers} from './helpers/combined-board-baseline-observer';
import {expectPurposeOwnedAfterUploadChecker,expectUploadReaderRefusal,migrateRestrictedWithUploadReaderStep} from './helpers/upload-reader-prerequisite';

type Entry={idx:number;version:string;when:number;tag:string;breakpoints:boolean};
type Journal={version:string;dialect:string;entries:Entry[]};
type Notice={severity:string;code:string;message:string};
type SeedReceipt={source:string;actor:{userId:string;personId:string};businessUnitId:string;checkerUserId:string;
 plan:{year:number;companyId:string;revision:number;versionId:string;planType:'no_awards';reason:string};
 history:{id:string;jobId:string;employmentId:string;companyId:string;year:number;kind:'annual';source:'upload'};
 expected:{incrementCents:string;bonusCents:string;incrementBp:number;bonusMonthsBp:number}};
type ChildResult={kind:'NATIVE_F8_BOARD_BASELINE';mode:'seed'|'read';source:string;receipt:SeedReceipt;
 checks:{plan:boolean;historyMetadata:boolean;uploadCompleted:boolean;privateAmountsDenied:boolean;companyRetention:boolean}};
const F8='f8c90ebcd3c0d4bd8310d9fb1cbab645b2ad108e';
const CANDIDATE='e17b0e022c373af9b713940cb11cfff16fce8c2f';
const PREFIX=924,TAIL=145,BOARD_TAIL=50,GUIDANCE_TAIL=1,SIX_ITEM_TAIL=4,HOTFIX_TAIL=2,PAYROLL_ACCESS_TAIL=1,WORKBOOK_COMPANY_TAIL=1,READ_AUTHORIZATION_TAIL=1,CONTRACT_REPORTING_END_TAIL=1,TAX_REPROCESS_TAIL=1,TAX_BASIS_GROUP_TAIL=1,OWNER='ai_hr_owner';
const GUIDANCE:Entry={idx:10360,version:'7',when:1795028006960,tag:'6960_board_public_guidance_function_kinds',breakpoints:true};
const PAYROLL_HISTORY_HOTFIX:Entry={idx:10410,version:'7',when:1795028007010,tag:'7010_payroll_history_point_read_plan',breakpoints:true};
const PAYROLL_TAX_PICKER:Entry={idx:10411,version:'7',when:1795028007011,tag:'7011_payroll_tax_basis_picker_set',breakpoints:true};
const PAYROLL_ACCESS:Entry={idx:10440,version:'7',when:1795028007040,tag:'7040_payroll_original_employer_row_security',breakpoints:true};
const WORKBOOK_COMPANY:Entry={idx:10450,version:'7',when:1795028007050,tag:'7050_payroll_history_workbook_company',breakpoints:true};
const PAYROLL_READ_AUTHORIZATION:Entry={idx:10451,version:'7',when:1795028007051,tag:'7051_payroll_read_authorization',breakpoints:true};
const CONTRACT_REPORTING_END_DATE:Entry={idx:10452,version:'7',when:1795028007052,tag:'7052_contract_posting_reporting_end_date',breakpoints:true};
const TAX_REPROCESS:Entry={idx:10460,version:'7',when:1795028007060,tag:'7060_payroll_reprocess_tax_source',breakpoints:true};
const TAX_BASIS_GROUP:Entry={idx:10470,version:'7',when:1795028007070,tag:'7070_payroll_tax_basis_group_job',breakpoints:true};
const PAYROLL_REVIEW_TAIL:readonly Entry[]=[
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
 // Approved Rewards items, 2 December 2026 (347ff415, 44c00a5d, 5785648f, b47378d2, df0567ea, e87723c4, c0085e6b).
 {idx:11450,version:'7',when:1795495008050,tag:'8050_reward_full_config_admin',breakpoints:true},
 {idx:11460,version:'7',when:1795495008060,tag:'8060_reward_review_plan_members',breakpoints:true},
 {idx:11470,version:'7',when:1795495008070,tag:'8070_reward_full_config_rights',breakpoints:true},
 {idx:11480,version:'7',when:1795495008080,tag:'8080_reward_config_item_removal',breakpoints:true},
 {idx:11490,version:'7',when:1795495008090,tag:'8090_reward_access_whole_group_users',breakpoints:true},
 {idx:11500,version:'7',when:1795495008100,tag:'8100_reward_access_scope_grants',breakpoints:true},
 {idx:11510,version:'7',when:1795495008110,tag:'8110_reward_access_backfill',breakpoints:true},
 {idx:11520,version:'7',when:1795495008120,tag:'8120_reward_group_grant_store',breakpoints:true},
 {idx:11530,version:'7',when:1795495008130,tag:'8130_reward_merit_matrix_versions',breakpoints:true},
 {idx:11540,version:'7',when:1795495008140,tag:'8140_reward_offcycle_configuration',breakpoints:true},
 // Boards 43b22d5e + 63a82cd0 — withdrawn corrections leave the SQL before-image readers (function replacements only).
 {idx:11560,version:'7',when:1795495008160,tag:'8160_movement_withdrawn_corrections',breakpoints:true},
 // Board 3ce28eef — Organisation & route keeps companies and Business Units in sync (one cycle per reward year).
 {idx:11570,version:'7',when:1795495008170,tag:'8170_reward_org_structure_sync',breakpoints:true},
 // Board c0d8f827 — Cycle readiness reads the whole reward year (function replacements and one internal helper only).
 {idx:11590,version:'7',when:1795495008190,tag:'8190_reward_cycle_readiness_year',breakpoints:true},
 // Board 6c833a14 — Payroll Exclusion (one new table, its grants and row security).
 {idx:11610,version:'7',when:1795495008210,tag:'8210_payroll_exclusion',breakpoints:true},
 // Board bdaae643 — the Organization page owns each company's Business Unit (doer/checker change, Excel import, background re-tag).
 {idx:11630,version:'7',when:1795495008230,tag:'8230_company_business_unit_owner',breakpoints:true},
 // Boards 182c7136 + 88e26a6f — the Rewards nightly employee-data sync and the reward year's data state (new tables and functions).
 {idx:11670,version:'7',when:1795495008270,tag:'8270_reward_year_data_sync',breakpoints:true},
 // Boards 36a2e10b + a40dcebd — the Branch performance rating table and Data Centre's YER Branch (three tables, a bulk-job kind, readiness restated).
 {idx:11690,version:'7',when:1795495008290,tag:'8290_reward_branch_ratings',breakpoints:true},
 // Board 02e2e6f6 — the closed-run change log Unlock applies (one new table, append and consume only).
 {idx:11700,version:'7',when:1795495008300,tag:'8300_payroll_closed_run_change',breakpoints:true},
 // Board 6c833a14 follow-up — payroll_exclusion keeps SELECT, INSERT, UPDATE only (default-privilege DELETE revoked).
 {idx:11730,version:'7',when:1795495008330,tag:'8330_payroll_exclusion_revoke_delete',breakpoints:true},
 // Gate timeouts 5 Dec 2026 — the run register's native payslip filter plans the effective-snapshot owner once per statement (one function body).
 {idx:11770,version:'7',when:1795495008370,tag:'8370_payroll_native_artifact_effective_inline',breakpoints:true},
 // Boards 5932fc04 + 8144aa3b — IR / ER cases on one list, applied automatically in Team Review.
 {idx:11810,version:'7',when:1795495008410,tag:'8410_reward_er_cases',breakpoints:true},
 {idx:11830,version:'7',when:1795495008430,tag:'8430_reward_review_cancel_restore',breakpoints:true},
 // Board bdaae643 revision 2 — the Group structure page returns (2126 run grants back, 8230 Business Unit grants retired; grants only).
 {idx:11850,version:'7',when:1795495008450,tag:'8450_group_structure_restore',breakpoints:true},
 // Board 3a58ec92 — payroll cycles read only by their company's payroll administrators and the employee's own payslips' cycles.
 {idx:11870,version:'7',when:1795495008470,tag:'8470_payroll_cycle_admin_read',breakpoints:true},
 // 8 Dec 2026 — Rewards never takes a voided employment into a review or an IR / ER case (function bodies, one policy predicate).
 {idx:11890,version:'7',when:1795495008490,tag:'8490_reward_voided_employment',breakpoints:true},
 // 8 Dec 2026 — the other Rewards readers (lists, seats, grants, notices, checks) filter voided employments (function bodies, one policy predicate).
 {idx:11910,version:'7',when:1795495008510,tag:'8510_reward_voided_employment_reads',breakpoints:true},
 // Board 6035dd7a — Branch performance rating headcount from employee records (company, then YER Branch), one set-wise read.
 {idx:11990,version:'7',when:1795495008590,tag:'8590_reward_branch_headcount',breakpoints:true},
 // Board 87757bca — Group structure publication in the background (one owner-only table, a bulk-job kind, definers).
 {idx:12030,version:'7',when:1795495008630,tag:'8630_group_structure_background_publish',breakpoints:true},
 {idx:12070,version:'7',when:1795495008670,tag:'8670_reward_recipient_rules',breakpoints:true},
 {idx:12090,version:'7',when:1795495008690,tag:'8690_reward_upload_checker_rule',breakpoints:true},
 // Board a9cfdca9 — Security Center Role / User Groups: editor metadata lists groups; retireGroup refuses default or occupied groups (two function bodies).
 {idx:12230,version:'7',when:1795495008830,tag:'8830_access_role_group_delete_guard',breakpoints:true},
 // Board 045cfc16 rev 2 — Activity shows the person's current grade beside a nomination (one function body).
 {idx:12250,version:'7',when:1795495008850,tag:'8850_reward_activity_current_grade',breakpoints:true},
 // Board fc1ce5ce — Rewards sync: route-before-GR nightly, catch-up, Refresh data requests, wider correction, last check, D01.
 {idx:12260,version:'7',when:1795495008860,tag:'8860_reward_data_sync_route_requests',breakpoints:true},
 // Board 27025296 — the Organisation & route Companies grid (one new table, the grid save, readers restated).
 {idx:12270,version:'7',when:1795495008870,tag:'8870_reward_org_companies_grid',breakpoints:true},
 // Board 0015f666 — the editable cycle timeline (one new table, nullable calendar starts, the timeline definers).
 {idx:12280,version:'7',when:1795495008880,tag:'8880_reward_cycle_timeline',breakpoints:true},
 // Board 948d1662 — a quantity-priced overtime line (three nullable columns and a CHECK).
 {idx:12310,version:'7',when:1795495008910,tag:'8910_overtime_line_quantity',breakpoints:true},
 // 8 Dec 2026 — Employee Status reads the recorded Confirmation Date only; the probation review population keeps its rule (function bodies).
 {idx:12320,version:'7',when:1795495008920,tag:'8920_employment_status_confirmation',breakpoints:true},
 // 8 Dec 2026 (5b6320fd) — Personnel All Employee Details as a background export (job kind, private parts table, two definers).
 {idx:12330,version:'7',when:1795495008930,tag:'8930_personnel_details_export',breakpoints:true},
 // 9 Dec 2026 (b390f05c) — why a login's account actions are unavailable (one read-only definer, no table).
 {idx:12340,version:'7',when:1795495008940,tag:'8940_account_access_reasons',breakpoints:true},
 // 14 Dec 2026 (7595a9c5) — blank-means-Probation only for Group Join Dates from 1 Jan 2027 (function bodies, typed facts column).
 {idx:12350,version:'7',when:1795495008950,tag:'8950_employment_status_join_cutover',breakpoints:true},
 // 9 Dec 2026 (d2736b4c) — leave approval CC: template and request columns, the delivery queue and its relay functions.
 {idx:12370,version:'7',when:1795495008970,tag:'8970_leave_approval_cc',breakpoints:true},
 // 14 Dec 2026 (d2736b4c part 2) — leave type approval priority rules: two tables, the company retention guard.
 {idx:12390,version:'7',when:1795495008990,tag:'8990_leave_approval_rules',breakpoints:true},
 // Board 6b85f06a — Rewards access has one owner (Rewards grants only), carry-over confirmations and list reviews (two new tables, functions).
 {idx:12410,version:'7',when:1795495009010,tag:'9010_reward_access_single_owner',breakpoints:true},
 // 6b7f4edf (renumbered from 8790, 14 Dec 2026) — Alliance Bank file settings: one nullable jsonb column and its shape check.
 {idx:12430,version:'7',when:1795495009030,tag:'9030_alliance_payment_settings',breakpoints:true},
 // 14 Dec 2026 (5932fc04 rev 2) — Data Centre › Data sets without a running annual review (one read-only definer, no table).
 {idx:12470,version:'7',when:1795495009070,tag:'9070_reward_data_sets_year',breakpoints:true},
 // 14 Dec 2026 (189d139a) — budget sharing within a Business Unit (five private tables, definers, two restated readers).
 {idx:12510,version:'7',when:1795495009110,tag:'9110_reward_budget_sharing',breakpoints:true},
 // 14 Dec 2026 (a8305c22) — error records for Search Error ID (two owner-only tables, their definers and a guard trigger).
 {idx:12550,version:'7',when:1795495009150,tag:'9150_error_record',breakpoints:true},
 // (Renumbered from 9050 and 9130, 14 Dec 2026.) Access sweep Part 1.1 — app.access_workforce_company's fast path, installed legacy (function bodies, one control row).
 {idx:12570,version:'7',when:1795495009170,tag:'9170_access_workforce_company_fast_path',breakpoints:true},
 // 15 Dec 2026 (f9b437f4) — date first registered with PERKESO (one nullable date on employee_statutory_my).
 {idx:12610,version:'7',when:1795495009210,tag:'9210_perkeso_first_registered',breakpoints:true},
 // 15 Dec 2026 (access sweep Part 2, provisional number) Access sweep Part 2 — attendance task headers run each per-request reader only where the caller's facts can admit (one function body).
 {idx:12840,version:'7',when:1795495009440,tag:'9440_attendance_headers_reader_gates',breakpoints:true},
 // 15 Dec 2026 (access sweep Part 2, provisional number) Access sweep Part 2 — My Team subject set checks roles once per company; the boolean reads one subject (two function bodies).
 {idx:12850,version:'7',when:1795495009450,tag:'9450_my_team_role_check_per_company',breakpoints:true},
 // 15 Dec 2026 (access sweep Part 2, provisional number) Access sweep Part 2 — AI spend payroll admission checks each employer company once (one function body).
 {idx:12860,version:'7',when:1795495009460,tag:'9460_spend_source_payroll_employer_once',breakpoints:true},
 // 15 Dec 2026 — Contract list: per-case permission check only for superior and PBP candidate cases (one function body).
 {idx:12870,version:'7',when:1795495009470,tag:'9470_contract_list_candidate_rows',breakpoints:true},
 // 14 Dec 2026 (AI-native S6b, PROVISIONAL number) — the AI sensitivity mark (four type tables, derived backfill) and the strict-disclosure setting.
 {idx:12900,version:'7',when:1795495009500,tag:'9500_ai_sensitive_type_mark',breakpoints:true},
 // 14 Dec 2026 (AI-native rebuild S3, provisional 9510) — the AI change review record (three new tables and definers).
 {idx:12910,version:'7',when:1795495009510,tag:'9510_ai_change_review',breakpoints:true},
 // 15 Dec 2026 (AI-native rebuild S4, provisional 9520) — agents, agent mandates, agent runs and the acting session.
 {idx:12920,version:'7',when:1795495009520,tag:'9520_ai_agent_runs',breakpoints:true},
 // 15 Dec 2026 (AI-native follow-up, provisional 9530) — the AI control context's company scope checks each visible employment once.
 {idx:12930,version:'7',when:1795495009530,tag:'9530_control_context_visible_check_once',breakpoints:true},
 // 15 Dec 2026 (AI-native rebuild S7, provisional 9540, renumbered from 9530) — the run's goal, Today, ended-mandate triggers, one active agent mandate and agent_skill_planning.
 {idx:12940,version:'7',when:1795495009540,tag:'9540_ai_agent_skill_runs',breakpoints:true},
 // 15 Dec 2026 (6b7f4edf rev 2) — Alliance Excel bank files: nullable bytes and media type on bank_payment_export, exactly-one content check.
 {idx:12960,version:'7',when:1795495009560,tag:'9560_bank_payment_export_bytes',breakpoints:true},
 // 15 Dec 2026 (f9b437f4 revision 3) — "Malaysian Permanent Resident" for SOCSO and EIS (one defaulted boolean, its backfill, the ESS insert baseline).
 {idx:12980,version:'7',when:1795495009580,tag:'9580_socso_eis_permanent_resident',breakpoints:true},
 // 15 Dec 2026 (2e1666ba Part 3) — Event / Lifetime Quota leave cycle (override CHECK widened, three nullable quota columns, a nullable request event date). No company or tenant key.
 {idx:13000,version:'7',when:1795495009600,tag:'9600_leave_event_quota',breakpoints:true},
 // 16 Dec 2026 (a76bbe93) — one Entitlement rounding setting (a data copy into the 0475 columns of up-front leave types, and a read-only guard). No company or tenant key.
 {idx:13040,version:'7',when:1795495009640,tag:'9640_leave_entitlement_rounding_one_setting',breakpoints:true},
 // 16 Dec 2026 (access sweep Part 1.2, 9660, first allocated 9620) — the administration-scope fast path, installed legacy (function bodies, invalidation triggers, the owner-only serving table, one control row).
 {idx:13060,version:'7',when:1795495009660,tag:'9660_access_admin_scope_fast_path',breakpoints:true},
 // 16 Dec 2026 (board 3c2cbc4e, 9680) — the authorised signatory's shared owner: functions only. No company or tenant key.
 {idx:13080,version:'7',when:1795495009680,tag:'9680_statutory_signatory_officer',breakpoints:true},
 // 16 Dec 2026 (board a1412a3d, 9690) — one person per Employee ID (exclusion constraint on (tenant_id, employee_code, person_id)); tenant-keyed, no company key.
 {idx:13090,version:'7',when:1795495009690,tag:'9690_employee_code_one_person',breakpoints:true},
 // 16 Dec 2026 (0fa3eb53 step 1) — movement_check may carry replaceHistory (one bulk_job_kind input_shape key, a one-row UPDATE).
 {idx:13400,version:'7',when:1795495010000,tag:'10000_movement_check_replace_history',breakpoints:true},
 // 17 Dec 2026 (access sweep Part 1.2 follow-up, 10010) — the step's mode installs the administration checks' bodies; two owner policies restated as plain quals.
 {idx:13410,version:'7',when:1795495010010,tag:'10010_access_admin_scope_mode_bodies',breakpoints:true},
 // 17 Dec 2026 (2e1666ba rev 4) — leave types on "Company default" take the one cycle every company of their tenant uses (a set-based year_cycle_override backfill; mixed tenants untouched).
 {idx:13420,version:'7',when:1795495010020,tag:'10020_leave_type_cycle_from_company',breakpoints:true},
 // 17 Dec 2026 (board 030d6d8d, 10030) — leave_type.category (placed from role and name, NOT NULL, CHECK, an insert fill trigger). No company or tenant key.
 {idx:13430,version:'7',when:1795495010030,tag:'10030_leave_type_category',breakpoints:true},
 // 17 Dec 2026 (board 16282297, 10040) — entitlement_eligibility_rule.selection_mode (default 'criteria') and the new
 // entitlement_eligibility_member table (tenant-keyed through its rule and employment; no company key).
 {idx:13440,version:'7',when:1795495010040,tag:'10040_entitlement_selection_members',breakpoints:true},
 // 17 Dec 2026 (board 3da1419c stage 1, 10100) — Individual import stage timing and Stop Import (nullable columns, a trigger, one definer).
 {idx:13500,version:'7',when:1795495010100,tag:'10100_individual_import_stop_timing',breakpoints:true},
 // 17 Dec 2026 (board 8a648e1b, 10120) — Preview Recalculation Log read, employee search history part (two read-only definers) and a partial bulk_job index.
 {idx:13520,version:'7',when:1795495010120,tag:'10120_payroll_tax_basis_job_log',breakpoints:true},
 // 17 Dec 2026 (board 773bab8f, 10130) — Support Tickets stage 1: six new tables, grants, read rules and four owner functions.
 {idx:13530,version:'7',when:1795495010130,tag:'10130_support_tickets',breakpoints:true},
 // 18 Dec 2026 (board 60c7dca0, 10140) — leave on-behalf submitter and acting-mode columns (nullable), app.approval_history_page redefined, one read definer.
 {idx:13540,version:'7',when:1795495010140,tag:'10140_leave_on_behalf',breakpoints:true},
 // 18 Dec 2026 (board 132ddc4b, 10150) — "Answer support tickets": one capability, grants to System and HR administrator groups, two desk definers and the desk read rules.
 {idx:13550,version:'7',when:1795495010150,tag:'10150_support_ticket_answer_access',breakpoints:true},
 // 18 Dec 2026 (board f092b402, 10160) — Support ticket emails (opt-in): one email category and three restated functions; no rows.
 {idx:13560,version:'7',when:1795495010160,tag:'10160_support_ticket_email',breakpoints:true},
 // 18 Dec 2026 (board 0a9934e0 stage 1, 10170) — leave_type.min_days_per_application (nullable, CHECK; no backfill).
 {idx:13570,version:'7',when:1795495010170,tag:'10170_leave_type_min_days_per_application',breakpoints:true},
 // 18 Dec 2026 (board 6e7d2d2f stage 1, 10180) — Payroll Transaction Submission for non-HR users (eight new tables with row security and grants, definers, guards, one bulk_job_kind row).
 {idx:13580,version:'7',when:1795495010180,tag:'10180_payroll_txn_submission',breakpoints:true},
 // 18 Dec 2026 (board f03e1456, 10190) — the new leave_reason table and leave_request.leave_reason_id (tenant-keyed composite; no company key).
 {idx:13590,version:'7',when:1795495010190,tag:'10190_leave_reason',breakpoints:true},
 // 18 Dec 2026 (board 383bf151, 10200) — Attendance Breakdown export: a bulk job kind, a private parts table and two definers.
 {idx:13600,version:'7',when:1795495010200,tag:'10200_attendance_breakdown_export',breakpoints:true},
 // 19 Dec 2026 (board 6e7d2d2f owner answers, 10210) — Transaction Submission cut-off setting table (row security and grants), new columns, duplicates definer, restated guards, one bulk_job_kind row.
 {idx:13610,version:'7',when:1795495010210,tag:'10210_payroll_txn_submission_answers',breakpoints:true},
 // 19 Dec 2026 (board 0c726f32, 10220) — the Malaysia public holiday load: one bulk_job_kind row.
 {idx:13620,version:'7',when:1795495010220,tag:'10220_holiday_pack_load',breakpoints:true},
 // 20 Dec 2026 (board 2f9fa1de stage 1, 10230) — holiday.holiday_set_id (nullable) and its index; multi-state holidays backfilled into sets with the re-queue trigger held.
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
 // 22 Dec 2026 (board cd72cebb Stage 2, 10460, PROVISIONAL) — shift_auto_overtime (append-only Auto Pre-Planned Overtime setting per shift) and attendance_correction.auto_preplanned_shift_id with one live auto plan per employee and date. Additive.
 {idx:13860,version:'7',when:1795495010460,tag:'10460_shift_auto_overtime',breakpoints:true},
 // 22 Dec 2026 (board cd72cebb Stage 1, 10470, PROVISIONAL) — shift_ot_window.retired_from, the stored check before it is set (five tables, three trigger functions, one bulk_job_kind row) and the two own-schedule reads returning it. Additive.
 {idx:13870,version:'7',when:1795495010470,tag:'10470_shift_ot_window_retirement',breakpoints:true},
 // 22 Dec 2026 (board 6e7d2d2f revision 2 stage 1, 10480, PROVISIONAL) — Transaction Submission configurations: four new tables with row security and grants, payroll_txn_submitter_grant.config_id (backfilled from each grant's own company and Pay Items, then NOT NULL), payroll_txn_submission.payroll_cycle_id (NULL), definers and restated guards.
 {idx:13880,version:'7',when:1795495010480,tag:'10480_payroll_txn_submission_config',breakpoints:true},
 // 22 Dec 2026 (board 6e7d2d2f revision 2 stage 2, 10490, PROVISIONAL) — Transaction Submission check before transfer: two new tables with row security and grants, status transfer_failed and three history actions, payroll_txn_submission.rest_closed_at and three payroll_txn_submission_line columns (NULL), one bulk_job_kind row, one definer and restated guards.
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
 // 23 Dec 2026 (board c507f512 stage 2, 10580, PROVISIONAL) — leave_request.resubmitted_from_id (NULL on every existing row): the rejected or cancelled application a resubmission was made from. A unique index on the row's own (tenant, employment, id) key, a composite self key on it, a partial unique index (one resubmission per application), one trigger that keeps the link, and app.leave_requests_waiting_outside with one more returned field (dropped and created again).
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
 // 31 Dec 2026 (Performance and strategy scorecard, PROVISIONAL): what each step does is in docs/MIGRATION-ALLOCATION.md.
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
 {idx:23439,version:'7',when:1795495020740,tag:'20740_onehr_email_skip_gradeh',breakpoints:true},
 {idx:23440,version:'7',when:1795495020741,tag:'20741_onehr_gradeh_released_super',breakpoints:true},
 {idx:23441,version:'7',when:1795495020742,tag:'20742_onehr_reminder_left_out',breakpoints:true},
 {idx:23442,version:'7',when:1795495020743,tag:'20743_onehr_gradeh_lm_pass_used',breakpoints:true},
 {idx:23443,version:'7',when:1795495020744,tag:'20744_onehr_gradeh_reminder_appraisers',breakpoints:true},
 {idx:23444,version:'7',when:1795495020745,tag:'20745_onehr_gradeh_appraisee_names',breakpoints:true},
 {idx:23445,version:'7',when:1795495020746,tag:'20746_onehr_bg_admin_email_once',breakpoints:true},
 {idx:23464,version:'7',when:1795495020064,tag:'20064_onehr_gradeh_progress_left_out',breakpoints:true},
];
const REPORTING_INDEX_TAIL:readonly Entry[]=[
 {idx:10480,version:'7',when:1795028007080,tag:'7080_job_run_deterministic_order',breakpoints:true},
 {idx:10490,version:'7',when:1795028007090,tag:'7090_report_delivery_history_order',breakpoints:true},
];
const GUIDANCE_SHA256='c1b4926b4d1860e6a4a79019685c39ba0988af3a97f30dbdebf2365565c0972b';
const PREFIX_DIGEST='a1823185bd55be1e39e17ad0469f212339dab21ced58b83f1266f615010efd5b';
const PRIOR_TAIL=144,PRIOR_TAIL_DIGEST='1fad77ff8ff4ac272b07146c3ed4805dadaf190e7ad7e1c7794cfa115f468e77';
const TAIL_DIGEST='63c7c63e258e3a05b2e75b964e0a00b7858638c63a7a524beef60a73077a6277';
const LAST:Entry={idx:5504,version:'7',when:1794841006104,tag:'6104_lifecycle_recipient_fanout',breakpoints:true};
const ATTRIBUTES=[{login:true,inherit:true,super:false,createdb:false,createrole:false,replication:false,bypassrls:false}];
const PURPOSE_READERS:Record<string,string>={
 'app.reward_uploaded_snapshot_roster(uuid,date)':'ai_hr_reward_setup_reader',
 'app.reward_create_planned_unit_bound(uuid,uuid,uuid)':'ai_hr_reward_setup_reader',
 'app.reward_setup_grade_choices()':'ai_hr_reward_setup_reader',
 'app.reward_uploaded_validation(uuid)':'ai_hr_reward_upload_reader',
};
// Exact audited public archive identities, also checked against the canonical history module below.
const HISTORICAL=[
 {tag:'0180_profile_option',when:1781862179000,currentSha256:'2e4c8e82998f00ffdc4e06913ef25c37216f4c86a9ce0a5216bf0abb2bd30898',appliedSha256:'ae128e75c9491bd1d39537fdddd18ad9307b2050f813b8a056d473dcfda9d41f',originalCommit:'b33432256168fc67955e5f183bb84c1a444b63ed'},
 {tag:'0212_dashboard_card_config',when:1781862211000,currentSha256:'f02ea6e29fa45da548a6d2fd524f0822299d7ebb748ad3db742dcf308de6bf56',appliedSha256:'aa9337028da35cd3816d8d66486455595e36aea709c98405868ca36320c99f41',originalCommit:'b8bb0740d3fa5ef1cf60400eb484fa40399e921c'},
];
const sha=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
const exec=promisify(execFile);
afterAll(closeAll);

async function verifyPayrollProcessFourGrants(observer:postgres.Sql,tenantId:string) {
 const allowed=Array.from({length:4},(_,index)=>({
  id:randomUUID(),historyBatchId:randomUUID(),draftBatchId:randomUUID(),period:'2026-0'+String(index+6),
 }));
 const ungrantedCompanyId=randomUUID(),ungrantedBatchId=randomUUID();
 const userId=randomUUID(),attemptId=randomUUID(),source='fictional payroll process regression';
 const sourceHash=sha(source);
 const allowedIds=allowed.map(company=>company.id);
 const grants=allowedIds.map(companyId=>({role:'hr_admin',companyId}));
 await observer.begin(async tx=>{
  // Only the disposable rehearsal database uses fixture inserts in place of an import job.
  await tx`set local session_replication_role = replica`;
  await tx`insert into public.company(id,tenant_id,legal_name)
    select id,${tenantId},'Payroll Process rehearsal '||id from unnest(${[...allowedIds,ungrantedCompanyId]}::uuid[]) ids(id)`;
  await tx`insert into public.app_user(id,tenant_id,workos_user_id) values(${userId},${tenantId},${'user_'+userId})`;
  await tx`insert into public.role_assignment(tenant_id,app_user_id,company_id,role)
    select ${tenantId},${userId},id,'hr_admin' from unnest(${allowedIds}::uuid[]) ids(id)`;
  await tx`insert into public.payroll_history_import_attempt
    (id,tenant_id,created_by,operation_key,source_name,mime_type,source_hash,source_content,company_ids,plan)
    values(${attemptId},${tenantId},${userId},${attemptId},'payroll-process-rehearsal.csv','text/csv',
      ${sourceHash},${Buffer.from(source)},${allowedIds}::uuid[],jsonb_build_object('sourceHash',${sourceHash}::text))`;
  for (const company of allowed) {
   await tx`insert into public.payroll_batch
     (id,tenant_id,company_id,pay_period,batch_date,run_type,status,employee_count,history_import_attempt_id)
     values(${company.historyBatchId},${tenantId},${company.id},'2026-11','2026-11-28','adjustment','closed',0,${attemptId}),
           (${company.draftBatchId},${tenantId},${company.id},${company.period},${company.period+'-28'},'regular','draft',0,null)`;
  }
  await tx`insert into public.payroll_batch(id,tenant_id,company_id,pay_period,batch_date,run_type,status,employee_count)
    values(${ungrantedBatchId},${tenantId},${ungrantedCompanyId},'2026-12','2026-12-28','regular','draft',0)`;
  await tx`set local session_replication_role = origin`;
  await tx`set local role ai_hr_app`;
  await tx`select set_config('app.tenant_id',${tenantId},true),set_config('app.user_id',${userId},true),
    set_config('app.roles','hr_admin',true),set_config('app.grants',${JSON.stringify(grants)},true),
    set_config('app.payroll_tax_basis_reader','1',true),set_config('app.payroll_import_tax_basis_reader','1',true),
    set_config('jit','off',true)`;
  const latestPeriod=async(companyIds:string[])=>{
   const [period]=await tx<{latest:string|null}[]>`select max(b.pay_period) as latest
     from public.payroll_history_effective_batch b join public.company c on c.id=b.company_id
     where b.company_id=any(${companyIds}::uuid[]) and (b.history_import_attempt_id is null or b.employee_count>0)`;
   return period.latest;
  };
  for (const company of allowed) expect(await latestPeriod([company.id])).toBe(company.period);
  expect(await latestPeriod(allowedIds)).toBe('2026-09');
  expect(await latestPeriod([ungrantedCompanyId])).toBeNull();
  const [permission]=await tx<{allowed:boolean;ungranted:boolean}[]>`select
    app.payroll_tax_basis_original_employer_read(${allowed[0].historyBatchId}) as allowed,
    app.payroll_tax_basis_original_employer_read(${ungrantedBatchId}) as ungranted`;
  expect(permission).toEqual({allowed:true,ungranted:false});
 });
}

it('replays exact frozen924 +145, then reviewed Board50 as literal ai_hr_owner, preserving native data and matching a superuser twin',async()=>{
 const root=process.cwd(),base=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
 // Before any connection: only this generated namespace on the existing disposable hosted cluster.
 expect(['postgres:','postgresql:']).toContain(base.protocol);expect(base.hostname).toBe('127.0.0.1');expect(base.port).toBe('5433');
 expect(base.username).toBe('postgres');expect(base.password).toBe('');expect(base.search).toBe('');expect(base.hash).toBe('');
 expect(/^\/ai_hr_test(?:_w(?:_aifocus)?[1-9][0-9]*|_tpl(?:_aifocus)?)?$/.test(base.pathname)).toBe(true);
 const id=randomUUID().replaceAll('-',''),names={base:'ai_hr_exact924_base_'+id,ref:'ai_hr_exact924_ref_'+id,owner:'ai_hr_exact924_owner_'+id};
 const at=(name:string,user=base.username)=>{expect(Object.values(names).includes(name)||name==='postgres').toBe(true);const u=new URL(base);u.pathname='/'+name;u.username=user;u.password='';return u.toString();};
 const folder=realpathSync(mkdtempSync(join(tmpdir(),'aihr-exact924-'))),source=join(folder,'source'),forwardSource=join(folder,'candidate'),migrations=join(folder,'migrations');
 const pools:postgres.Sql[]=[];
 const connect=(url:string,notices?:Notice[])=>{const client=postgres(url,{max:1,connect_timeout:10,onnotice:n=>notices?.push({severity:String(n.severity),code:String(n.code),message:String(n.message)})});pools.push(client);return client;};
 const close=async(client:postgres.Sql)=>{await client.end({timeout:5});const i=pools.indexOf(client);if(i>=0)pools.splice(i,1);};
 let admin:postgres.Sql|undefined;
 try{
  // Frozen public tracked sources only. No live checkout, environment file, network fallback or ledger input.
  for(const [commit,destination] of [[F8,source],[CANDIDATE,forwardSource]] as const){
   expect(execFileSync('git',['rev-parse',commit+'^{commit}'],{cwd:root,encoding:'utf8'}).trim()).toBe(commit);
   mkdirSync(destination);const archive=join(folder,commit+'.tar');
   execFileSync('git',['archive','--format=tar','--output='+archive,commit],{cwd:root});
   execFileSync('tar',['-xf',archive,'-C',destination]);
  }
  for(const file of ['package.json','pnpm-lock.yaml','scripts/seed-catalogs.ts','packs/catalog.ts']){
   expect(readFileSync(join(source,file)).equals(readFileSync(join(forwardSource,file))),file+' same frozen dependency/catalogue source').toBe(true);
   if(file!=='package.json'&&file!=='pnpm-lock.yaml'&&file!=='packs/catalog.ts')expect(readFileSync(join(source,file)).equals(readFileSync(join(root,file))),file+' current prepared catalogue source').toBe(true);
  }
  // Approved additive leaf only. Remove these exact bytes ONCE from the current manifest/lock
  // and require byte-for-byte equality with BOTH frozen archives above. Every pre-existing
  // dependency, version, peer binding, integrity and snapshot therefore remains unchanged.
  // The historical source files and runtime are never overlaid with candidate application code.
  const leafAdditions:Record<string,string[]>={
   'package.json':['    "libphonenumber-js": "1.13.16",\n'],
   'pnpm-lock.yaml':[
    '      libphonenumber-js:\n        specifier: 1.13.16\n        version: 1.13.16\n',
    '  libphonenumber-js@1.13.16:\n    resolution: {integrity: sha512-tIOCM9yx2Go6d5/ZANe0K+G4AZek1Ymx81HxQpf19Sri4zMP95eQbKdnUGHAvFQ4nx0PeLhFqvAfisTADXj3tQ==}\n\n',
    '  libphonenumber-js@1.13.16: {}\n\n',
   ],
   // Board 0364a272 (owner decision, 14 December 2026, "Yes, option 1"): the Organisation names setting is an approved
   // additive leaf of the catalogue source. Only these three lines are approved: its SETTING_CATALOG entry with its comment,
   // and its LEGACY_SETTING_ENV_GATES row. Every other byte of packs/catalog.ts, and all of scripts/seed-catalogs.ts, still
   // matches F8; the frozen runtime seeds without the setting, and an absent row reads the default names.
   'packs/catalog.ts':[
    "  // Board 0364a272: what each organisation level and its head are called on screen (lib/organisation-names.ts); words only.\n  { key: 'organisation.names', moduleCode: 'org', scope: 'tenant', valueType: 'json', defaultValue: { version: 1, revision: '00000000-0000-0000-0000-000000000000', names: {} }, defaultOnInstall: null, customerVisible: true, description: 'Display names of the organisation levels and their role titles, per language. Labels only; codes, access and routes are unchanged.', sortOrder: 330 },\n",
    "  'organisation.names': null, // Board 0364a272: never a deployment flag; an absent row reads the default names.\n",
    // Board 773bab8f (owner decision, 17 December 2026: approved, not billable, module switch only): the Support Tickets module is
    // an approved additive leaf. Only its MODULE_CATALOG row with its comment line and its reserved, unset LEGACY_MODULE_ENV_GATES
    // row are approved; the frozen runtime seeds without the module, and a missing tenant_module row is disabled.
    "  // Board 773bab8f: each customer's own HR administrators answer their users' support tickets; switched on per customer, not billed.\n  { code: 'support_tickets', name: 'Support Tickets', category: 'platform', description: 'Users raise support tickets with attachments; the customer\\'s own HR administrators answer, assign, resolve and close them under one Ticket ID.', dependsOn: ['employees'], billable: false, isCore: false, parentModule: null, packBacked: true, sortOrder: 270 },\n",
    "  support_tickets: 'SUPPORT_TICKETS_ENABLED', // Board 773bab8f: reserved and never set; a missing tenant_module row is disabled.\n",
    // Board 85115f2d (owner decision, 24 December 2026, "Yes"): the Hiring Default Templates switch is an approved additive leaf.
    // Only its SETTING_CATALOG entry with its comment line and its LEGACY_SETTING_ENV_GATES row are approved; the frozen runtime
    // seeds without the setting, and an absent row reads off.
    "  // Board 85115f2d: Hiring Default Templates on People > Settings > Hiring Defaults; off until a group administrator switches it on.\n  { key: 'people.hiring_templates_enabled', moduleCode: 'employees', scope: 'tenant', valueType: 'boolean', defaultValue: false, defaultOnInstall: null, customerVisible: true, description: 'Let HR prepare hiring default templates and choose one when creating a new employee. Off keeps saved templates and leaves employee creation unchanged.', sortOrder: 11 },\n",
    "  'people.hiring_templates_enabled': null, // Board 85115f2d: never a deployment flag; an absent row reads off.\n",
   ],
  };
  // Board 0cb383b6 (owner decision, 17 December 2026, "Approve exceptions"): ONE approved line REPLACEMENT in the catalogue
  // source, which no additive leaf can express. payroll.unlock_enabled moves from platform to tenant scope so group admins
  // control it (ADR-0162, 17 December 2026 amendment). Exactly this frozen F8 line becomes exactly this line, nothing else;
  // it is mapped back below before the byte comparison, so every other F8 byte of packs/catalog.ts stays pinned. This one
  // pair is the whole exception, not a mechanism: any other changed catalogue byte still fails.
  const unlockScopeLine={
   frozen:"  { key: 'payroll.unlock_enabled', moduleCode: 'payroll', scope: 'platform', valueType: 'boolean', defaultValue: false, defaultOnInstall: false, customerVisible: true, description: 'Allow unlocking a closed payroll run back to processed. Reverses the statutory freeze; enabling is an audited platform action.', sortOrder: 20 },\n",
   approved:"  { key: 'payroll.unlock_enabled', moduleCode: 'payroll', scope: 'tenant', valueType: 'boolean', defaultValue: false, defaultOnInstall: false, customerVisible: true, description: 'Allow unlocking a closed payroll run back to processed. Group admins control this tenant-wide setting; changes are audited.', sortOrder: 20 },\n",
  };
  // AI-native Phase 2 (owner decision, 21 December 2026, "Grant the catalogue line"): ONE more approved line replacement. The
  // core Employees row becomes pack-backed (packs/employees, the People and documents tool contracts' service facade); the
  // module stays core, never billable and never switched off. Mapped back like the unlock line; nothing else may differ.
  const employeesPackLine={
   frozen:"  { code: 'employees', name: 'Employees', category: 'core', description: 'Person and employment records — the spine every module reads.', dependsOn: [], billable: false, isCore: true, parentModule: null, packBacked: false, sortOrder: 10 },",
   approved:"  { code: 'employees', name: 'Employees', category: 'core', description: 'Person and employment records — the spine every module reads.', dependsOn: [], billable: false, isCore: true, parentModule: null, packBacked: true, sortOrder: 10 },",
  };
  for(const [file,additions]of Object.entries(leafAdditions)){
   const archived=readFileSync(join(source,file),'utf8');let prepared=readFileSync(join(root,file),'utf8');
   for(const addition of additions){
    expect(archived.includes(addition),file+' leaf is absent from the frozen runtime').toBe(false);
    expect(prepared.split(addition)).toHaveLength(2);prepared=prepared.replace(addition,'');
   }
   if(file==='packs/catalog.ts'){
    expect(archived.split(unlockScopeLine.frozen),'F8 carries the frozen unlock line exactly once').toHaveLength(2);
    expect(archived.includes(unlockScopeLine.approved),'the approved unlock line is absent from the frozen runtime').toBe(false);
    expect(prepared.split(unlockScopeLine.approved),'the approved unlock line occurs exactly once').toHaveLength(2);
    expect(prepared.includes(unlockScopeLine.frozen),'the frozen unlock line is replaced, not kept beside it').toBe(false);
    prepared=prepared.replace(unlockScopeLine.approved,unlockScopeLine.frozen);
    expect(archived.split(employeesPackLine.frozen),'F8 carries the frozen Employees line exactly once').toHaveLength(2);
    expect(prepared.split(employeesPackLine.approved),'the approved Employees line occurs exactly once').toHaveLength(2);
    expect(prepared.includes(employeesPackLine.frozen),'the frozen Employees line is replaced, not kept beside it').toBe(false);
    prepared=prepared.replace(employeesPackLine.approved,employeesPackLine.frozen);
   }
   expect(withFrozenPostgresPatchHash(file,prepared,archived,root),file+' only the exact approved additive leaf (and, for the catalogue, the approved unlock and Employees lines) differs').toBe(archived);
  }
  symlinkSync(realpathSync(join(root,'node_modules')),join(source,'node_modules'),'dir');
  const currentJournal=JSON.parse(readFileSync(join(root,'db/migrations/meta/_journal.json'),'utf8')) as Journal;
  const frozen=JSON.parse(readFileSync(join(source,'db/migrations/meta/_journal.json'),'utf8')) as Journal;
  const candidate=JSON.parse(readFileSync(join(forwardSource,'db/migrations/meta/_journal.json'),'utf8')) as Journal;
  // The original phase still uses ONLY the exact historical candidate archive. A later source
  // cannot redefine its145 bodies, digest, order or rehearsal merely by appending a migration.
  const journal=candidate;
  expect(frozen.entries).toHaveLength(PREFIX);expect(journal.entries).toHaveLength(PREFIX+TAIL);
  expect(currentJournal.entries).toHaveLength(PREFIX+TAIL+BOARD_TAIL+GUIDANCE_TAIL+SIX_ITEM_TAIL+HOTFIX_TAIL+PAYROLL_ACCESS_TAIL+WORKBOOK_COMPANY_TAIL+READ_AUTHORIZATION_TAIL+CONTRACT_REPORTING_END_TAIL+TAX_REPROCESS_TAIL+TAX_BASIS_GROUP_TAIL+REPORTING_INDEX_TAIL.length+PAYROLL_REVIEW_TAIL.length);
  const guidanceStart=PREFIX+TAIL+BOARD_TAIL;
  const guidanceTail=currentJournal.entries.slice(guidanceStart,guidanceStart+GUIDANCE_TAIL);
  expect(guidanceTail).toEqual([GUIDANCE]);
  const sixItemStart=guidanceStart+GUIDANCE_TAIL;
  const sixItemTail=currentJournal.entries.slice(sixItemStart,sixItemStart+SIX_ITEM_TAIL);
  expect(sixItemTail).toHaveLength(SIX_ITEM_TAIL);
  const hotfixStart=sixItemStart+SIX_ITEM_TAIL;
  const hotfixTail=currentJournal.entries.slice(hotfixStart,hotfixStart+HOTFIX_TAIL);
  const payrollAccessStart=hotfixStart+HOTFIX_TAIL;
  const payrollAccessTail=currentJournal.entries.slice(payrollAccessStart,payrollAccessStart+PAYROLL_ACCESS_TAIL);
  const workbookCompanyStart=payrollAccessStart+PAYROLL_ACCESS_TAIL;
  const readAuthorizationStart=workbookCompanyStart+WORKBOOK_COMPANY_TAIL;
  const workbookCompanyTail=currentJournal.entries.slice(workbookCompanyStart,readAuthorizationStart);
  const contractReportingEndStart=readAuthorizationStart+READ_AUTHORIZATION_TAIL;
  const readAuthorizationTail=currentJournal.entries.slice(readAuthorizationStart,contractReportingEndStart);
  const taxReprocessStart=contractReportingEndStart+CONTRACT_REPORTING_END_TAIL;
  const contractReportingEndTail=currentJournal.entries.slice(contractReportingEndStart,taxReprocessStart);
  const taxBasisGroupStart=taxReprocessStart+TAX_REPROCESS_TAIL;
  const taxReprocessTail=currentJournal.entries.slice(taxReprocessStart,taxBasisGroupStart);
  const reportingIndexStart=taxBasisGroupStart+TAX_BASIS_GROUP_TAIL;
  const taxBasisGroupTail=currentJournal.entries.slice(taxBasisGroupStart,reportingIndexStart);
  const reportingIndexTail=currentJournal.entries.slice(reportingIndexStart,reportingIndexStart+REPORTING_INDEX_TAIL.length);
  const payrollRunReviewTail=currentJournal.entries.slice(reportingIndexStart+REPORTING_INDEX_TAIL.length);
  expect(taxReprocessTail).toEqual([TAX_REPROCESS]);
  expect(taxBasisGroupTail).toEqual([TAX_BASIS_GROUP]);
  expect(reportingIndexTail).toEqual(REPORTING_INDEX_TAIL);
  expect(payrollRunReviewTail).toEqual(PAYROLL_REVIEW_TAIL);
  expect(hotfixTail).toEqual([PAYROLL_HISTORY_HOTFIX,PAYROLL_TAX_PICKER]);
  expect(payrollAccessTail).toEqual([PAYROLL_ACCESS]);
  expect(workbookCompanyTail).toEqual([WORKBOOK_COMPANY]);
  expect(readAuthorizationTail).toEqual([PAYROLL_READ_AUTHORIZATION]);
  expect(contractReportingEndTail).toEqual([CONTRACT_REPORTING_END_DATE]);
  expect(sha(readFileSync(join(root,'db/migrations',GUIDANCE.tag+'.sql')))).toBe(GUIDANCE_SHA256);
  expect({...currentJournal,entries:currentJournal.entries.slice(0,PREFIX+TAIL)}).toEqual(candidate);
  // This existing independent owner pins the exact current journal and literal SHA256 of each
  // reviewed forward SQL body. It runs before any connection and again before phase two.
  assertApprovedUpgradeTail(currentJournal.entries);
  expect(frozen.entries[PREFIX-1]).toEqual(LAST);expect(journal.entries.slice(0,PREFIX)).toEqual(frozen.entries);
  // Reuse audited archive owner through a separate public-source module, without importing a legacy test.
  const historicalModule=await import(/* @vite-ignore */ new URL('../.github/ci/migration-history.mjs',import.meta.url).href) as {
   HISTORICAL_MIGRATIONS:typeof HISTORICAL;
   appliedMigrationIdentity:(tag:string,when:number,bytes:Buffer,options:{readArchive:(record:typeof HISTORICAL[number])=>Buffer})=>{hash:string};
  };
  expect(readFileSync(join(root,'.github/ci/migration-history.mjs')).equals(readFileSync(join(source,'.github/ci/migration-history.mjs')))).toBe(true);
  expect(historicalModule.HISTORICAL_MIGRATIONS).toEqual(HISTORICAL);
  mkdirSync(join(migrations,'meta'),{recursive:true});
  const identities=frozen.entries.map(entry=>{
   const bytes=readFileSync(join(source,'db/migrations',entry.tag+'.sql'));
   expect(readFileSync(join(root,'db/migrations',entry.tag+'.sql')).equals(bytes),entry.tag+' immutable prefix SQL').toBe(true);
   const currentHash=sha(bytes),identity=historicalModule.appliedMigrationIdentity(entry.tag,entry.when,bytes,{readArchive:record=>readFileSync(join(source,'.github/ci/historical-migrations',record.tag+'.sql'))});
   const historical=HISTORICAL.find(record=>record.tag===entry.tag);
   const applied=historical?readFileSync(join(source,'.github/ci/historical-migrations',entry.tag+'.sql')):bytes;
   expect(sha(applied)).toBe(identity.hash);writeFileSync(join(migrations,entry.tag+'.sql'),applied);
   return [entry.idx,entry.version,entry.when,entry.tag,entry.breakpoints,currentHash,identity.hash];
  });
  expect(sha(JSON.stringify(identities))).toBe(PREFIX_DIGEST);
  const tail=journal.entries.slice(PREFIX);expect(tail).toHaveLength(TAIL);expect(tail[0].tag).toBe('6300_resignation_journey');
  expect(new Set(tail.map(e=>e.when)).size).toBe(TAIL);
  const tailIdentities=tail.map((entry,i)=>{
   expect(entry.when).toBeGreaterThan(i?tail[i-1].when:LAST.when);
   const bytes=readFileSync(join(forwardSource,'db/migrations',entry.tag+'.sql'));
   expect(readFileSync(join(root,'db/migrations',entry.tag+'.sql')).equals(bytes),entry.tag+' frozen reviewed tail').toBe(true);
   writeFileSync(join(migrations,entry.tag+'.sql'),bytes);
   const hash=sha(bytes);return[entry.idx,entry.version,entry.when,entry.tag,entry.breakpoints,hash,hash];
  });
  expect(sha(JSON.stringify(tailIdentities.slice(0,PRIOR_TAIL)))).toBe(PRIOR_TAIL_DIGEST);
  expect(sha(JSON.stringify(tailIdentities))).toBe(TAIL_DIGEST);
  // The historical timestamp tie remains ordered exactly as public source, never sorted/deduplicated.
  expect(frozen.entries.filter(e=>e.tag==='0220_scheme_leave_combined_limit'||e.tag==='0240_employment_blacklist')).toEqual([
   {idx:220,version:'7',when:1781862219000,tag:'0220_scheme_leave_combined_limit',breakpoints:true},
   {idx:240,version:'7',when:1781862219000,tag:'0240_employment_blacklist',breakpoints:true},
  ]);
  const expectedLedger=journal.entries.map(e=>({hash:sha(readFileSync(join(migrations,e.tag+'.sql'))),created_at:String(e.when)}));
  writeFileSync(join(migrations,'meta/_journal.json'),JSON.stringify({...journal,entries:frozen.entries}));
  admin=connect(at('postgres'));
  const [cluster]=await admin.unsafe<{superuser:string;super:boolean;version:number}[]>(`select current_user::text as superuser,(select rolsuper from pg_roles where rolname=current_user) as super,current_setting('server_version_num')::int as version`);
  expect(cluster.super).toBe(true);expect(cluster.version).toBeGreaterThanOrEqual(160000);expect(await ownerAttributes(admin)).toEqual(ATTRIBUTES);
  const superuser=cluster.superuser;
  await admin.unsafe(`CREATE DATABASE "${names.base}"`);const baseline=connect(at(names.base));
  // Same bootstrap/default-privilege spine as the existing installed-owner rehearsal.
  await baseline.unsafe(`GRANT USAGE ON SCHEMA public TO ai_hr_app;
   ALTER DEFAULT PRIVILEGES FOR ROLE ai_hr_owner IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO ai_hr_app;
   ALTER DEFAULT PRIVILEGES FOR ROLE ai_hr_owner IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO ai_hr_app;
   ALTER DEFAULT PRIVILEGES FOR ROLE "${superuser}" IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO ai_hr_app;
   ALTER DEFAULT PRIVILEGES FOR ROLE "${superuser}" IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO ai_hr_app;
   DO $platform$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ai_hr_platform') THEN GRANT USAGE ON SCHEMA public TO ai_hr_platform;END IF;END $platform$;`);
  await migrate(drizzle(baseline),{migrationsFolder:migrations});expect(await ledger(baseline)).toEqual(expectedLedger.slice(0,PREFIX));
  await seedCatalogsAt(at(names.base));
  await resetDb();const b=await seedBase();await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'rewards','active');
  const [person]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,'Fictional exact924 maker',${randomUUID()+'@exact924.test'}) returning id`);
  await owner.db.execute(sql`update app_user set person_id=${person.id}::uuid where tenant_id=${b.tenantId}::uuid and id=${b.adminUserId}::uuid`);
  const ctx={...await entitledCtx(b),personId:person.id},year=Number(todayInKualaLumpur().slice(0,4)),hiredOn=String(year-3)+'-01-01';
  const employee=await hireEmployee(ctx,{person:{fullName:'Fictional924 worker',primaryEmail:randomUUID()+'@exact924.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:'F8-924',hiredOn});
  await setCompensation(ctx,{employmentId:employee.employmentId,basicSalary:5000,effectiveFrom:hiredOn});
  const target=createDb(at(names.base),{max:1});
  try{
   const tables:PgTable[]=[schema.tenant,schema.company,schema.department,schema.position,schema.costCenter,schema.leaveType,schema.person,schema.appUser,schema.roleAssignment,schema.tenantModule,schema.employment,schema.assignment,schema.compensation,schema.domainEvent];
   for(const table of tables){const count=await copyTenantRowsAtPrefix(owner,target,table,b.tenantId);if(['tenant','company','person','app_user','tenant_module','employment','assignment','compensation','domain_event'].includes(getTableName(table)))expect(count,getTableName(table)+' nonempty').toBeGreaterThan(0);}
   // Explicit sequence values copied above must not make genuinely new native audit events run backwards.
   // Only this disposable baseline generator changes; every copied event image remains intact.
   const [sequence]=await target.client.unsafe<{last:string;maximum:string}[]>(`select setval(pg_get_serial_sequence('public.domain_event','sequence'),(select max(sequence) from public.domain_event),true)::text as last,(select max(sequence)::text from public.domain_event) as maximum`);
   expect(BigInt(sequence.maximum)).toBeGreaterThan(BigInt(0));expect(BigInt(sequence.last)).toBeGreaterThanOrEqual(BigInt(sequence.maximum));
  }finally{await target.client.end({timeout:5});}
  const seedInput={sourceRoot:source,ctx:{tenantId:b.tenantId,userId:b.adminUserId,personId:person.id,roles:['hr_admin']},companyId:b.companyId,departmentId:b.deptA,employmentId:employee.employmentId,employeeCode:'F8-924',year};
  const child=async(mode:'seed'|'read',database:string,receipt?:SeedReceipt)=>{
   const url=at(database),appUrl=at(database,'ai_hr_app');
   const {stdout}=await exec(process.execPath,['--conditions=react-server','--import','tsx',resolve(root,'test/helpers/combined-board-baseline-seed-child.ts'),JSON.stringify({...seedInput,mode,receipt})],{
    cwd:source,env:{...process.env,DATABASE_URL:appUrl,TEST_DATABASE_URL:appUrl,MIGRATION_DATABASE_URL:url,TEST_MIGRATION_DATABASE_URL:url,TSX_TSCONFIG_PATH:join(source,'tsconfig.json'),VITEST_POOL_ID:'1'},timeout:300_000,maxBuffer:4*1024*1024});
   const lines=stdout.split('\n').filter(line=>line.startsWith('EXACT_924_RESULT '));expect(lines).toHaveLength(1);
   const result=JSON.parse(lines[0].slice('EXACT_924_RESULT '.length)) as ChildResult;
   expect(result).toMatchObject({kind:'NATIVE_F8_BOARD_BASELINE',source:F8,mode,checks:{plan:true,historyMetadata:true,uploadCompleted:true,privateAmountsDenied:true,companyRetention:true}});
   if(receipt)expect(result.receipt).toEqual(receipt);return result.receipt;
  };
  const receipt=await child('seed',names.base);
  expect(receipt).toMatchObject({source:F8,actor:{userId:b.adminUserId,personId:person.id},plan:{year,companyId:b.companyId,revision:2,planType:'no_awards'},history:{employmentId:employee.employmentId,companyId:b.companyId,year:year-2,kind:'annual',source:'upload'},expected:{incrementCents:'25000',bonusCents:'500000',incrementBp:500,bonusMonthsBp:10000}});
  expect(receipt.checkerUserId).not.toBe(b.adminUserId);
  // Independent physical PostgreSQL facts: these expectations do not come from the child's PASS flags.
  const verifyNativeFacts=async(client:postgres.Sql)=>{
   const employment=await client.unsafe<{company:string;hired:string;code:string}[]>(`select company_id::text as company,hired_on::text as hired,employee_code as code from employment where tenant_id=$1::uuid and id=$2::uuid`,[b.tenantId,employee.employmentId]);
   expect([...employment]).toEqual([{company:b.companyId,hired:hiredOn,code:'F8-924'}]);
   // Assignment owns employment type. Native independently approved mapping publication projects
   // the actual hire range at its effective day, retaining the earlier placement interval.
   const assignment=await client.unsafe<{company:string;department:string;unit:string|null;type:string;start:string;end:string|null}[]>(`select company_id::text as company,department_id::text as department,business_unit_id::text as unit,employment_type as type,valid_from::text as start,valid_to::text as end from assignment where tenant_id=$1::uuid and employment_id=$2::uuid and superseded_at is null order by valid_from,id`,[b.tenantId,employee.employmentId]);
   expect([...assignment]).toEqual([
    {company:b.companyId,department:b.deptA,unit:null,type:'full_time',start:hiredOn,end:String(year)+'-01-01'},
    {company:b.companyId,department:b.deptA,unit:receipt.businessUnitId,type:'full_time',start:String(year)+'-01-01',end:null},
   ]);
   const classifications=await client.unsafe<{company:string;day:string;unit:string}[]>(`select company_id::text as company,effective_on::text as day,tags->>'businessUnitId' as unit from employment_organisation_classification where tenant_id=$1::uuid and employment_id=$2::uuid and effective_on=$3::date`,[b.tenantId,employee.employmentId,String(year)+'-01-01']);
   expect(classifications.length,'native mapping classification receipts are nonempty').toBeGreaterThan(0);
   for(const classification of classifications)expect(classification).toEqual({company:b.companyId,day:String(year)+'-01-01',unit:receipt.businessUnitId});
   const compensation=await client.unsafe<{salary:string;currency:string;start:string}[]>(`select basic_salary::text as salary,currency,valid_from::text as start from compensation where tenant_id=$1::uuid and employment_id=$2::uuid and superseded_at is null and valid_to is null`,[b.tenantId,employee.employmentId]);
   expect([...compensation]).toEqual([{salary:'5000.00',currency:'MYR',start:hiredOn}]);
   const history=await client.unsafe<{id:string;company:string;employment:string;year:number;kind:string;source:string;creator:string;job:string;increment:string;bonus:string;merit:number;increase:string;months:string}[]>(`select id::text,company_id::text as company,employment_id::text as employment,year,kind,source,created_by::text as creator,upload_batch_id::text as job,increment_cents::text as increment,bonus_cents::text as bonus,merit_bp as merit,total_increase_bp::text as increase,bonus_months_bp::text as months from reward_person_history where tenant_id=$1::uuid and id=$2::uuid and superseded_at is null`,[b.tenantId,receipt.history.id]);
   expect([...history]).toEqual([{id:receipt.history.id,company:b.companyId,employment:employee.employmentId,year:year-2,kind:'annual',source:'upload',creator:b.adminUserId,job:receipt.history.jobId,increment:'25000',bonus:'500000',merit:500,increase:'500',months:'10000'}]);
   const job=await client.unsafe<{creator:string;kind:string;state:string}[]>(`select created_by::text as creator,kind,state from bulk_job where tenant_id=$1::uuid and id=$2::uuid`,[b.tenantId,receipt.history.jobId]);
   expect([...job]).toEqual([{creator:b.adminUserId,kind:'reward_person_history',state:'completed'}]);
   const plan=await client.unsafe<{type:string;reason:string;revision:number;version:string;creator:string;person:string}[]>(`select c.plan_type as type,c.reason,c.revision,c.plan_version_id::text as version,y.created_by::text as creator,y.created_by_person_id::text as person from reward_plan_year_company c join reward_plan_year y using(tenant_id,year) where c.tenant_id=$1::uuid and c.year=$2 and c.company_id=$3::uuid`,[b.tenantId,year,b.companyId]);
   expect([...plan]).toEqual([{type:'no_awards',reason:'Fictional company has no awards this year',revision:2,version:receipt.plan.versionId,creator:b.adminUserId,person:person.id}]);
   const version=await client.unsafe<{creator:string;company:string;unit:string}[]>(`select v.created_by::text as creator,t.company_id::text as company,t.business_unit_id::text as unit from reward_policy_group_version v join reward_policy_group_target t on t.tenant_id=v.tenant_id and t.version_id=v.id where v.tenant_id=$1::uuid and v.id=$2::uuid`,[b.tenantId,receipt.plan.versionId]);
   expect([...version]).toEqual([{creator:b.adminUserId,company:b.companyId,unit:receipt.businessUnitId}]);
   const exclusion=await client.unsafe<{creator:string;type:string;reason:string}[]>(`select created_by::text as creator,award_type as type,reason from reward_company_exclusion where tenant_id=$1::uuid and company_id=$2::uuid and year=$3 and ended_at is null`,[b.tenantId,b.companyId,year]);
   expect([...exclusion]).toEqual([{creator:b.adminUserId,type:'no_awards',reason:'Fictional company has no awards this year'}]);
   const audit=await client.unsafe<{event:string;actor:string;type:string}[]>(`select event_type as event,actor_id::text as actor,actor_type as type from domain_event where tenant_id=$1::uuid and event_type in('reward-plan.created','reward-plan.changed') order by sequence`,[b.tenantId]);
   expect([...audit]).toEqual([{event:'reward-plan.created',actor:b.adminUserId,type:'user'},{event:'reward-plan.changed',actor:b.adminUserId,type:'user'}]);
   const uploadAudit=await client.unsafe<{actor:string;type:string;employment:string;year:number;source:string}[]>(`select actor_id::text as actor,actor_type as type,payload->>'employmentId' as employment,(payload->>'year')::int as year,payload->>'source' as source from domain_event where tenant_id=$1::uuid and aggregate_id=$2::uuid and event_type='reward-person-history.uploaded'`,[b.tenantId,receipt.history.jobId]);
   expect([...uploadAudit]).toEqual([{actor:b.adminUserId,type:'user',employment:employee.employmentId,year:year-2,source:'upload'}]);
  };
  await verifyNativeFacts(baseline);
  const before=await snapshotPublicRows(baseline),columns=Object.fromEntries(Object.entries(before).map(([key,value])=>[key,value.columns]));
  for(const table of ['public.reward_plan_year','public.reward_plan_year_company','public.reward_policy_group_version','public.reward_policy_group_target','public.reward_company_exclusion','public.reward_person_history','public.bulk_job','public.domain_event'])expect(before[table]?.rows.length,table+' actual native rows').toBeGreaterThan(0);
  await close(baseline); // Child pools also close before cloning; CREATE TEMPLATE refuses leaked connections.
  await admin.unsafe(`CREATE DATABASE "${names.ref}" TEMPLATE "${names.base}"`);
  await admin.unsafe(`CREATE DATABASE "${names.owner}" TEMPLATE "${names.base}" OWNER ai_hr_owner`);
  const observer=connect(at(names.owner));await observer.unsafe(`GRANT CONNECT ON DATABASE "${names.owner}" TO ai_hr_app`);
  await observer.unsafe(PROJECT_INSTALLED_OWNERSHIP);await observer.unsafe(readFileSync(join(root,'deploy/runner-control/rewards-deletion-role-prerequisite.sql'),'utf8'));
  expect(await leftovers(observer)).toEqual([]);
  const [ownership]=await observer.unsafe<{database:string;app:string;drizzle:string;ledger:string}[]>(`select (select pg_get_userbyid(datdba) from pg_database where datname=current_database())::text as database,(select pg_get_userbyid(nspowner) from pg_namespace where nspname='app')::text as app,(select pg_get_userbyid(nspowner) from pg_namespace where nspname='drizzle')::text as drizzle,(select pg_get_userbyid(relowner) from pg_class where oid='drizzle.__drizzle_migrations'::regclass)::text as ledger`);
  expect(ownership).toEqual({database:OWNER,app:OWNER,drizzle:OWNER,ledger:OWNER});
  const purposeBefore=await purposeOwned(observer,superuser),graphBefore=await ownerRoleGraph(observer);
  for(const [key,role]of Object.entries(PURPOSE_READERS))expect(purposeBefore.find(row=>row.key===key)?.owner,key).toBe(role);
  expect(graphBefore.filter(e=>e.member===OWNER&&e.role!=='ai_hr_app'&&e.role!=='ai_hr_draft_discard_port')).toEqual([]);
  for(const edge of graphBefore.filter(e=>e.member===OWNER))expect(edge).toMatchObject({inherit:false,set:true,admin:false});
  for(const role of [...new Set(purposeBefore.map(row=>row.owner))].filter(role=>role!=='ai_hr_draft_discard_port'))expect((await observer.unsafe<{member:boolean}[]>(`select pg_has_role('ai_hr_owner',$1,'MEMBER') as member`,[role]))[0].member,role+' not inherited').toBe(false);
  const referenceNotices:Notice[]=[],ownerNotices:Notice[]=[];
  const reference=connect(at(names.ref),referenceNotices),restricted=connect(at(names.owner,OWNER),ownerNotices);
  // Existing stock superuser-reference prerequisite; no purpose-role membership or new grant invented.
  await reference.unsafe(`GRANT EXECUTE ON FUNCTION app.reward_setup_allowed(uuid,text) TO ai_hr_owner`);
  const [login]=await restricted.unsafe<{session:string;current:string;role:string}[]>(`select session_user::text as session,current_user::text as current,current_setting('role') as role`);
  expect(login).toEqual({session:OWNER,current:OWNER,role:'none'});expect(await ownerAttributes(restricted)).toEqual(ATTRIBUTES);
  writeFileSync(join(migrations,'meta/_journal.json'),JSON.stringify(journal));
  await migrate(drizzle(reference),{migrationsFolder:migrations});
  await migrate(drizzle(restricted),{migrationsFolder:migrations}); // Refusal remains a failure; never owner-repaired through the twin.
  for(const client of [reference,restricted])expect(await ledger(client)).toEqual(expectedLedger);
  const warnings=(notices:Notice[])=>notices.filter(n=>n.severity==='WARNING').map(n=>n.code+' '+n.message).sort();
  expect(ownerNotices.filter(n=>n.code==='01006'||n.code==='01007')).toEqual([]);expect(warnings(ownerNotices)).toEqual(warnings(referenceNotices));
  expect(await purposeOwned(observer,superuser)).toEqual(purposeBefore);expect(await ownerRoleGraph(observer)).toEqual(graphBefore);expect(await ownerAttributes(observer)).toEqual(ATTRIBUTES);expect(await leftovers(observer)).toEqual([]);
  const catalogue=await snapshotCatalogue(observer,superuser);expect(catalogueDifferences(await snapshotCatalogue(reference,superuser),catalogue)).toEqual([]);
  for(const [client,name]of [[reference,names.ref],[observer,names.owner]] as const){
   const retained=await snapshotPublicRows(client,columns);
   // Preserve EACH original image with multiplicity, while allowing source-defined new rows.
   // A changed/deleted original row fails; there are no table-wide exclusions or value normalization.
   for(const [table,original]of Object.entries(before)){
    expect(retained[table].columns,table+' original columns').toEqual(original.columns);
    const counts=new Map<string,number>();for(const row of retained[table].rows)counts.set(row,(counts.get(row)??0)+1);
    for(const row of original.rows){expect(counts.get(row)??0,table+' retains original PostgreSQL row image').toBeGreaterThan(0);counts.set(row,counts.get(row)!-1);}
   }
   await verifyNativeFacts(client);
   await child('read',name,receipt);
   const [boundary]=await client.unsafe<{archiveApp:boolean;archivePublic:boolean;expression:string;validated:boolean}[]>(`select has_function_privilege('ai_hr_app','app.contract_configuration_directory_before_combined(uuid[],text,uuid[])','EXECUTE') as "archiveApp",exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='app.contract_configuration_directory_before_combined(uuid[],text,uuid[])'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE') as "archivePublic",regexp_replace(pg_get_expr(c.conbin,c.conrelid),'[[:space:]]','','g') as expression,c.convalidated as validated from pg_constraint c where c.conrelid='public.automation_email_delivery'::regclass and c.conname='automation_email_delivery_module_check'`);
   expect(boundary).toEqual({archiveApp:false,archivePublic:false,expression:"(module=ANY(ARRAY['probation'::text,'contract_staff'::text,'off'::text]))",validated:true});
   const app=connect(at(name,'ai_hr_app'));let archiveRefusal:unknown;
   try{await app.unsafe(`select * from app.contract_configuration_directory_before_combined('{}'::uuid[],'','{}'::uuid[])`);}catch(error){archiveRefusal=error;}
   expect(pgSqlState(archiveRefusal),'archived directory actually refuses app execution').toBe('42501');await close(app);
  }
  expect(await snapshotPublicRows(reference)).toEqual(await snapshotPublicRows(observer));
  const finalRows=await snapshotPublicRows(observer),noopCatalogue=await snapshotCatalogue(observer,superuser);
  await migrate(drizzle(restricted),{migrationsFolder:migrations});
  expect(await ledger(restricted)).toEqual(expectedLedger);expect(await snapshotPublicRows(observer)).toEqual(finalRows);expect(await snapshotCatalogue(observer,superuser)).toEqual(noopCatalogue);expect(await ownerRoleGraph(observer)).toEqual(graphBefore);

  // Phase two begins on the ACTUAL restricted1069 installation and its verified reference twin.
  // Snapshot every public row and its original1069 columns before the50; never re-seed or reconstruct.
  const combinedRows=await snapshotPublicRows(observer),combinedColumns=Object.fromEntries(Object.entries(combinedRows).map(([key,value])=>[key,value.columns]));
  expect(await snapshotPublicRows(reference)).toEqual(combinedRows);
  const combinedPurpose=await purposeOwned(observer,superuser),combinedGraph=await ownerRoleGraph(observer);
  expect(combinedPurpose).toEqual(purposeBefore);expect(combinedGraph).toEqual(graphBefore);
  const [secondLogin]=await restricted.unsafe<{session:string;current:string;role:string}[]>(`select session_user::text as session,current_user::text as current,current_setting('role') as role`);
  expect(secondLogin).toEqual({session:OWNER,current:OWNER,role:'none'});expect(await ownerAttributes(restricted)).toEqual(ATTRIBUTES);
  expect(await leftovers(observer)).toEqual([]);
  assertApprovedUpgradeTail(currentJournal.entries);
  const boardTail=currentJournal.entries.slice(PREFIX+TAIL,PREFIX+TAIL+BOARD_TAIL);expect(boardTail).toHaveLength(BOARD_TAIL);
  expect(boardTail[0].tag).toBe('6600_probation_reconciliation');
  const forwardTail=[...boardTail,...guidanceTail,...sixItemTail,...hotfixTail,...payrollAccessTail,...workbookCompanyTail,...readAuthorizationTail,...contractReportingEndTail,...taxReprocessTail,...taxBasisGroupTail,...reportingIndexTail,...payrollRunReviewTail];
  expect(forwardTail).toHaveLength(BOARD_TAIL+GUIDANCE_TAIL+SIX_ITEM_TAIL+HOTFIX_TAIL+PAYROLL_ACCESS_TAIL+WORKBOOK_COMPANY_TAIL+READ_AUTHORIZATION_TAIL+CONTRACT_REPORTING_END_TAIL+TAX_REPROCESS_TAIL+TAX_BASIS_GROUP_TAIL+REPORTING_INDEX_TAIL.length+PAYROLL_REVIEW_TAIL.length);
  const boardIdentities=forwardTail.map((entry,index)=>{
   expect(entry.when).toBeGreaterThan(index?forwardTail[index-1].when:journal.entries.at(-1)!.when);
   const bytes=readFileSync(join(root,'db/migrations',entry.tag+'.sql'));
   // Identity was admitted above against literal reviewed pins, not a candidate-derived expected catalogue.
   writeFileSync(join(migrations,entry.tag+'.sql'),bytes);
   return {hash:sha(bytes),created_at:String(entry.when)};
  });
  const expectedCurrentLedger=[...expectedLedger,...boardIdentities];expect(expectedCurrentLedger).toHaveLength(PREFIX+TAIL+BOARD_TAIL+GUIDANCE_TAIL+SIX_ITEM_TAIL+HOTFIX_TAIL+PAYROLL_ACCESS_TAIL+WORKBOOK_COMPANY_TAIL+READ_AUTHORIZATION_TAIL+CONTRACT_REPORTING_END_TAIL+TAX_REPROCESS_TAIL+TAX_BASIS_GROUP_TAIL+REPORTING_INDEX_TAIL.length+PAYROLL_REVIEW_TAIL.length);
  const referenceNoticeOffset=referenceNotices.length,ownerNoticeOffset=ownerNotices.length;
  writeFileSync(join(migrations,'meta/_journal.json'),JSON.stringify(currentJournal));
  await migrate(drizzle(reference),{migrationsFolder:migrations});
  // 8690 replaces a definer of the confined upload reader: without the installation DBA's prerequisite it refuses; with
  // it (verbatim, inside 8690's own transaction, revoked before COMMIT) it applies as ai_hr_owner. Everything else runs
  // through the literal restricted login. A restricted refusal fails; never repair from the twin.
  await expectUploadReaderRefusal(observer);
  await migrateRestrictedWithUploadReaderStep(restricted,observer,migrations,currentJournal);
  for(const client of [reference,restricted])expect(await ledger(client)).toEqual(expectedCurrentLedger);
  const referenceBoardNotices=referenceNotices.slice(referenceNoticeOffset),ownerBoardNotices=ownerNotices.slice(ownerNoticeOffset);
  expect(warnings(referenceBoardNotices)).toEqual([]);expect(warnings(ownerBoardNotices)).toEqual([]);
  expect(ownerBoardNotices.filter(n=>n.code==='01006'||n.code==='01007')).toEqual([]);
  expectPurposeOwnedAfterUploadChecker(await purposeOwned(observer,superuser),combinedPurpose,await purposeOwned(reference,superuser));
  expect(await ownerRoleGraph(observer)).toEqual(combinedGraph);expect(await ownerAttributes(observer)).toEqual(ATTRIBUTES);expect(await leftovers(observer)).toEqual([]);
  expect(catalogueDifferences(await snapshotCatalogue(reference,superuser),await snapshotCatalogue(observer,superuser))).toEqual([]);
  for(const [client,name]of [[reference,names.ref],[observer,names.owner]] as const){
   const retained=await snapshotPublicRows(client,combinedColumns);
   for(const [table,original]of Object.entries(combinedRows)){
    expect(retained[table].columns,table+' retains every1069 original column').toEqual(original.columns);
    // 8120 (df0567ea) moves every group-wide Group Rewards / CTRO setup grant into reward_group_role_grant and switches
    // the moved setup row off (company-scoped rows are untouched); test/reward-group-grant-move-upgrade.test.ts proves
    // the move field by field. Here every original setup row must still exist (none deleted, none added).
    if(table==='public.reward_setup_grant'){expect(retained[table].rows,table+' keeps every setup grant row').toHaveLength(original.rows.length);continue;}
    // 10000 (0fa3eb53 step 1) and 10680 (8753bcbc) are one-row UPDATEs: the movement_check kind's input_shape gains the
    // optional keys replaceHistory and historicalRecords. 10860 (790f6fbc) does the same for leave_generation: untilMonth and
    // untilYear. Every original kind row is still there, and nothing else in any of them changes.
    if(table==='public.bulk_job_kind'){
     type KindRow={kind:string;input_shape:Record<string,string>|null};
     const byKind=(rows:string[])=>new Map(rows.map(row=>{const value=JSON.parse(row) as KindRow;return [value.kind,value] as const;}));
     const before=byKind(original.rows),after=byKind(retained[table].rows);
     expect(before.size,table+' has one row per kind').toBe(original.rows.length);const added:Record<string,Record<string,string>>={movement_check:{replaceHistory:'boolean?',historicalRecords:'boolean?'},leave_generation:{untilMonth:'number?',untilYear:'number?'}};
     for(const kind of Object.keys(added))expect(before.has(kind),table+' has the '+kind+' kind').toBe(true);
     for(const [kind,row]of before)expect(after.get(kind),table+' keeps '+kind).toEqual(added[kind]?{...row,input_shape:{...row.input_shape,...added[kind]}}:row);
     continue;
    }
    // 10020 (2e1666ba rev 4) is a set-based UPDATE: a leave type with no cycle of its own (year_cycle_override NULL) gets
    // the cycle every company of its tenant uses, c2c for calendar and a2a for anniversary; a tenant with mixed cycles or
    // no company keeps NULL. The 0925/9500 trigger moves rule_version on each such row. Every original row is still
    // there, the expected cycle is derived here from the original company rows, and nothing else in any row changes.
    // 10950 (54667f1a) is another: the minimum that stands for the row's durations, moving rule_version once more.
    if(table==='public.leave_type'){
     type TypeRow={id:string;tenant_id:string;year_cycle_override?:string|null;rule_version?:number};
     const cycles=new Map<string,Set<string>>();
     for(const row of combinedRows['public.company'].rows){const value=JSON.parse(row) as {tenant_id:string;leave_cycle:string};cycles.set(value.tenant_id,(cycles.get(value.tenant_id)??new Set<string>()).add(value.leave_cycle));}
     const backfill=(row:TypeRow)=>{if(!('year_cycle_override' in row)||row.year_cycle_override!==null)return null;const one=cycles.get(row.tenant_id);if(one?.size!==1)return null;const cycle=[...one][0];return cycle==='calendar'?'c2c':cycle==='anniversary'?'a2a':null;};
     const byId=(rows:string[])=>new Map(rows.map(row=>{const value=JSON.parse(row) as TypeRow;return [value.id,value] as const;}));
     const before=byId(original.rows),after=byId(retained[table].rows);
     expect(before.size,table+' has one row per id').toBe(original.rows.length);expect(after.size,table+' keeps every leave type').toBe(before.size);
     for(const [id,row]of before){
      const to=backfill(row);expect(dropsBalanceRule10950(row),table+' '+id+' has no rule 10950 drops').toBe(false);
      const moves=(to===null?0:1)+(changedBy10950(row)?1:0);
      expect(after.get(id),table+' keeps '+id).toEqual({...row,...(to===null?{}:{year_cycle_override:to}),...('min_days_per_application' in row?{min_days_per_application:minimumAfter10950(row)}:{}),...(moves>0&&'rule_version' in row?{rule_version:Number(row.rule_version)+moves}:{})});
     }
     continue;
    }
    // 10800 (55958aa0) gives a new revision (and updated_at) to each customer whose active System or HR Administrators
    // role received the API Builder permissions, derived here from the original role rows. Every original configuration
    // row is still there, and nothing else in any of them changes.
    if(table==='public.access_configuration'){
     type ConfigRow={tenant_id:string;revision?:string;updated_at?:string};
     const roleRows=combinedRows['public.access_group']?.rows.map(row=>JSON.parse(row) as {tenant_id:string;legacy_key:string|null;retired_at:string|null});
     const holders=roleRows&&new Set(roleRows.filter(row=>(row.legacy_key==='system_administrator'||row.legacy_key==='hr_admin')&&row.retired_at===null).map(row=>row.tenant_id));
     const byTenant=(rows:string[])=>new Map(rows.map(row=>{const value=JSON.parse(row) as ConfigRow;return [value.tenant_id,value] as const;}));
     const before=byTenant(original.rows),after=byTenant(retained[table].rows);
     expect(before.size,table+' has one row per customer').toBe(original.rows.length);expect(after.size,table+' keeps every customer').toBe(before.size);
     for(const [tenant,row]of before){
      const now=after.get(tenant)!;expect(now,table+' keeps '+tenant).toBeDefined();
      const unrevised=(value:ConfigRow)=>Object.fromEntries(Object.entries(value).filter(([key])=>key!=='revision'&&key!=='updated_at'));
      expect(unrevised(now),table+' keeps '+tenant+' apart from its revision').toEqual(unrevised(row));
      const moved=now.revision!==row.revision;
      if(holders)expect(moved,table+' '+tenant+' revision moves exactly when 10800 granted').toBe(holders.has(tenant));
      if(!moved)expect(now,table+' keeps '+tenant).toEqual(row);
     }
     continue;
    }
    const counts=new Map<string,number>();for(const row of retained[table].rows)counts.set(row,(counts.get(row)??0)+1);
    for(const row of original.rows){expect(counts.get(row)??0,table+' retains each1069 PostgreSQL row image with multiplicity').toBeGreaterThan(0);counts.set(row,counts.get(row)!-1);}
   }
   await verifyNativeFacts(client);await child('read',name,receipt);
   // Both canonical module membership and archived RPC privacy remain exactly as the frozen145 phase.
   const [boundary]=await client.unsafe<{archiveApp:boolean;archivePublic:boolean;expression:string;validated:boolean}[]>(`select has_function_privilege('ai_hr_app','app.contract_configuration_directory_before_combined(uuid[],text,uuid[])','EXECUTE') as "archiveApp",exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='app.contract_configuration_directory_before_combined(uuid[],text,uuid[])'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE') as "archivePublic",regexp_replace(pg_get_expr(c.conbin,c.conrelid),'[[:space:]]','','g') as expression,c.convalidated as validated from pg_constraint c where c.conrelid='public.automation_email_delivery'::regclass and c.conname='automation_email_delivery_module_check'`);
   expect(boundary).toEqual({archiveApp:false,archivePublic:false,expression:"(module=ANY(ARRAY['probation'::text,'contract_staff'::text,'off'::text]))",validated:true});
   const app=connect(at(name,'ai_hr_app'));let archiveRefusal:unknown;
   try{await app.unsafe(`select * from app.contract_configuration_directory_before_combined('{}'::uuid[],'','{}'::uuid[])`);}catch(error){archiveRefusal=error;}
   expect(pgSqlState(archiveRefusal),'archived directory still refuses app after Board50').toBe('42501');await close(app);
  }
  // 8120 (df0567ea) records its move with the time it ran and a fresh change-log id, and stamps the switched-off setup
  // rows' updated_at, so the two twins differ only there; everything else in those rows must still match exactly.
  const withoutMoveClock=(snapshot:Awaited<ReturnType<typeof snapshotPublicRows>>)=>{
   // 10800's events, by id in this twin: each also queues one notification_event_processing row under that fresh id.
   const apiBuilderEvents=new Set((snapshot['public.domain_event']?.rows??[]).map(text=>JSON.parse(text) as {id:string;event_type:string})
    .filter(row=>row.event_type==='access-configuration.api-builder-administrators-granted').map(row=>row.id));
   const volatile:Record<string,(row:Record<string,unknown>)=>string[]>={
    'public.reward_config_change':row=>row.area==='group_role'&&row.action==='moved'&&row.actor_kind==='system'?['id','at']:[],
    'public.reward_setup_grant':row=>row.company_id===null&&row.active===false?['updated_at']:[],
    // 8170 (3ce28eef) records each open reward year's cycle (a new "Rewards YYYY" cycle when the year has none) and the
    // list's first view, stamped with the time it ran and a fresh cycle id; only those values differ between the twins.
    'public.reward_cycle':row=>row.name===`Rewards ${row.year}`?['id','created_at']:[],
    'public.reward_year_cycle':()=>['cycle_id','created_at'],
    'public.reward_org_seen':()=>['seen_at'],
    // 8290 (36a2e10b + a40dcebd) backfills the open years' branch-factor reviews into the rating table (fresh ids, the
    // time it ran and a dated note) and each person's YER Branch (that fresh id and the time it ran).
    'public.reward_branch_rating':()=>['id','created_at','updated_at','note'],
    'public.reward_yer_branch':()=>['branch_rating_id','updated_at'],
    'public.reward_branch_legacy':()=>['recorded_at'],
    // 10150 (132ddc4b) grants "Answer support tickets" to each administrator group with a fresh grant id at the time it ran.
    // 10280 (AI-native P1-7) grants "Workforce insights" the same way, to each System administrator group.
    // 10800 (55958aa0) grants the three API Builder permissions the same way, to each System and HR administrator group,
    // and per customer records one system event (fresh id, the time it ran, so its chain hash) and a fresh revision.
    'public.access_group_grant':row=>row.capability_id==='support.ticket.answer'||String(row.capability_id).startsWith('integration.')?['id','created_at']:[],
    'public.domain_event':row=>row.event_type==='access-configuration.api-builder-administrators-granted'?['id','occurred_at','hash']:[],
    'public.notification_event_processing':row=>apiBuilderEvents.has(String(row.event_id))?['event_id']:[],
    'public.access_configuration':()=>['revision','updated_at'],
    // 11060 (86f2a191) starts the order of an account that has nothing to convert, stamped with the time it ran.
    'public.leave_approval_workflow_order':row=>(row.report as {startedBy?:string}|null)?.startedBy==='11060'?['started_at','changed_at']:[],
    // 11170 (80f9d462) writes the first rule of each leave type, with a fresh id and the time it ran.
    'public.leave_type_proration_rule':()=>['id','saved_at'],
   };
   return Object.fromEntries(Object.entries(snapshot).map(([table,value])=>{
    const pick=volatile[table];if(!pick)return [table,value];
    const rows=value.rows.map(text=>{const row=JSON.parse(text) as Record<string,unknown>;for(const key of pick(row))row[key]='<8120 move clock>';return JSON.stringify(row);}).sort();
    return [table,{...value,rows}];
   }));
  };
  expect(withoutMoveClock(await snapshotPublicRows(reference))).toEqual(withoutMoveClock(await snapshotPublicRows(observer)));
  const currentRows=await snapshotPublicRows(observer),currentCatalogue=await snapshotCatalogue(observer,superuser);
  for(const client of [reference,restricted])await migrate(drizzle(client),{migrationsFolder:migrations});
  for(const client of [reference,restricted])expect(await ledger(client)).toEqual(expectedCurrentLedger);
  expect(withoutMoveClock(await snapshotPublicRows(reference))).toEqual(withoutMoveClock(currentRows));expect(await snapshotPublicRows(observer)).toEqual(currentRows);
  expect(catalogueDifferences(await snapshotCatalogue(reference,superuser),currentCatalogue)).toEqual([]);
  expect(await snapshotCatalogue(observer,superuser)).toEqual(currentCatalogue);
  expectPurposeOwnedAfterUploadChecker(await purposeOwned(observer,superuser),combinedPurpose,await purposeOwned(reference,superuser));expect(await ownerRoleGraph(observer)).toEqual(combinedGraph);
  expect(await ownerAttributes(restricted)).toEqual(ATTRIBUTES);expect(await leftovers(observer)).toEqual([]);
  await verifyPayrollProcessFourGrants(observer,b.tenantId);
 }finally{
  for(const client of [...pools].filter(client=>client!==admin))await close(client);
  if(admin){for(const name of Object.values(names))await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);await close(admin);}
  rmSync(folder,{recursive:true,force:true});
 }
},900_000);
