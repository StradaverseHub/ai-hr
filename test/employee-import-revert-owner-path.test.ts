/** The employee import Revert release (draft migrations 5062, 5064) writes its voids on the queue-owner connection with
 * the request tenant and user cleared, so every trigger on person, employment and employee_statutory_my that consults
 * the session takes its owner path, and the deferred last-administrator constraint is asserted once for the set. That
 * is safe only for the triggers reviewed when it was built. This pins them: a new trigger on these tables, or an
 * existing one starting to consult the session, fails here until the revert release is reviewed against it. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {closeAll,migrateTestDb,owner} from './harness';

beforeAll(migrateTestDb);
afterAll(closeAll);

const REVIEWED=['employee_statutory_my.bank_retained_native_fence _bank_retained_native_fence','employee_statutory_my.bank_retained_native_fence_after _bank_retained_native_fence','employee_statutory_my.people_nric_admission guard_people_nric_admission','employee_statutory_my.people_nric_admission_truncate clear_people_nric_admission','employee_statutory_my.people_nric_normalize normalize_people_nric','employee_statutory_my.profile_direct_statutory_guard profile_direct_statutory_guard','employee_statutory_my.statutory_card_identifier_guard guard_card_identifiers','employment.aa_company_org_epoch_delete company_org_source_rows_changed','employment.aa_company_org_epoch_insert company_org_source_rows_changed','employment.aa_company_org_epoch_update company_org_source_rows_changed','employment.access_employment_administrator access_administrator_constraint','employment.access_employment_authority_lock access_lock_legacy_writer','employment.access_visible_employment_delete access_visible_employment_employment_changed','employment.access_visible_employment_update access_visible_employment_employment_changed','employment.access_workforce_flat_info_lock access_workforce_master_statement_lock','employment.access_workforce_flat_info_update access_workforce_flat_info_update','employment.access_workforce_hire_insert access_workforce_hire_insert','employment.access_workforce_hire_lock access_workforce_master_statement_lock','employment.access_workforce_lifecycle_lock access_workforce_master_statement_lock','employment.access_workforce_lifecycle_update access_workforce_lifecycle_update','employment.access_workforce_master_lock access_workforce_master_statement_lock','employment.access_workforce_master_update access_workforce_master_update','employment.access_workforce_service_info_lock access_workforce_master_statement_lock','employment.access_workforce_service_info_update access_workforce_service_info_update','employment.assessment_reminder_touch assessment_reminder_touch','employment.assistant_attendance_root_effect _assistant_attendance_root_effect_fence','employment.assistant_attendance_root_effect_after _assistant_attendance_root_effect_fence','employment.assistant_catalogue_head_dependency_after _assistant_catalogue_dependency_fence','employment.assistant_catalogue_head_dependency_before _assistant_catalogue_dependency_fence','employment.assistant_rewards_return_sealed _assistant_rewards_return_sealed_write','employment.claims_provider_source_row_v1 claims_provider_source_write_guard_v1','employment.claims_provider_source_truncate_v1 claims_provider_source_write_guard_v1','employment.cost_allocation_employment_company check_cost_allocation_company_history','employment.employment_card_identifier_guard guard_card_identifiers','employment.employment_end_recorded_insert employment_end_recorded','employment.employment_end_recorded_update employment_end_recorded','employment.employment_import_pending_guard import_pending_guard','employment.employment_import_pending_stamp import_pending_stamp','employment.employment_rehire_link_insert_guard employment_rehire_link_guard','employment.employment_rehire_link_update_guard employment_rehire_link_guard','employment.employment_void_guard employment_void_guard','employment.entra_employment_changed entra_dirty','employment.label_selection_guard system_label_selection_guard','employment.native_outcome_employment_deleted native_outcome_identity_deleted','employment.payroll_batch_summary_employment_moved payroll_batch_summary_employment_moved','employment.payroll_completion_after _payroll_completion_writer_fence','employment.payroll_completion_before _payroll_completion_writer_fence','employment.performance_completed_employment_after _performance_completed_writer_fence','employment.performance_completed_employment_fence _performance_completed_writer_fence','employment.performance_provider_source_row_v1 performance_provider_source_write_guard_v1','employment.performance_provider_source_truncate_v1 performance_provider_source_write_guard_v1','employment.probation_employment_reconcile probation_queue_personnel_reconciliation','employment.replacement_holiday_dirty enqueue_replacement_holidays','employment.reward_access_employment_epoch reward_access_source_changed','employment.zz_movement_revert_capture movement_revert_capture_row','person.aa_company_org_epoch_delete company_org_source_rows_changed','person.aa_company_org_epoch_insert company_org_source_rows_changed','person.aa_company_org_epoch_update company_org_source_rows_changed','person.access_profile_person_identity access_profile_person_identity','person.access_profile_value_guard access_profile_value_guard','person.access_profile_value_lock access_profile_value_statement_lock','person.assessment_reminder_touch assessment_reminder_touch','person.claims_provider_source_row_v1 claims_provider_source_write_guard_v1','person.claims_provider_source_truncate_v1 claims_provider_source_write_guard_v1','person.employee_master_report_email_changed employee_master_report_email_changed','person.entra_person_changed entra_dirty','person.label_selection_guard system_label_selection_guard','person.native_outcome_person_deleted native_outcome_identity_deleted','person.performance_provider_source_row_v1 performance_provider_source_write_guard_v1','person.performance_provider_source_truncate_v1 performance_provider_source_write_guard_v1','person.person_import_pending_guard import_pending_guard','person.person_import_pending_stamp import_pending_stamp','person.person_void_guard person_void_guard'].map(s=>s.replace(/'/g,''));
/** probation_employment_reconcile (6600) records an owner-only coalesced queue intent from NEW tenant/id,
 * without session authority, admission or notifications. Owner-path voids remain valid; 6601 excludes only
 * that system intent from activity blockers while real probation cases still block reversal. */
/** zz_movement_revert_capture (movement import Revert rehearsal, 5079) fires only WHEN the transaction-local setting
 * app.movement_revert_capture is 'on', which only that rehearsal's rolled-back savepoint sets; the employee import
 * Revert release never sets it, so the trigger's function is not called there. */
/** employment_rehire_link_guard (Board 511aa74a, 5695) fires only WHEN rehired_from_employment_id is set on insert or
 * changed on update; the revert release writes neither. 5695's employment_void_guard rehire branch is reached only
 * after the storage-owner early return, so the release's owner-path voids are unchanged. */
/** access_visible_employment_update / _delete (7240, precomputed employment visibility) are statement triggers that
 * read no session: an update recomputes the stored reporting reach only when company_id, terminated_on or tenant_id
 * changed (a void changes none of them, so the release's voids return at once), and a delete recomputes from the
 * deleted rows' own tenant. Neither consults the owner, tenant, user or a setting. */
/** payroll_batch_summary_employment_moved (payroll read F, 7500) is AFTER UPDATE OF company_id, FOR EACH ROW WHEN the
 * company changed. The revert release's voids never change company_id, so it does not fire for them (and an UPDATE
 * that names company_id with the same value is stopped by the WHEN). When it does fire it only bumps the tenant's
 * row in payroll_batch_summary_state, and only for an employment with imported payslips; it reads no session (tenant
 * comes from NEW.tenant_id), so it is not in SESSION_AWARE. */
/** employment_end_recorded_{insert,update} (board 80f9d462, 11170) are BEFORE INSERT / BEFORE UPDATE OF terminated_on,
 * resignation_date, last_working_date, FOR EACH ROW WHEN the last day they come to is set or changes: they stamp end_recorded_at
 * on the row being written. The release's voids name none of the three columns, so neither fires; they read no session. */
/** aa_company_org_epoch_{insert,update,delete} on employment and person (10010, 17 Dec 2026) replace 2126's row triggers
 * company_org_employment_epoch / company_org_person_epoch (app.company_org_source_changed): AFTER ... FOR EACH STATEMENT
 * with transition tables, app.company_org_source_rows_changed bumps company_organisation_source_epoch once per writing
 * statement for each distinct tenant of its rows (from the rows, ORDER BY tenant; no session, no RAISE; SECURITY DEFINER,
 * as before). Reviewed against the release (5064 app.employee_import_revert_release): its one UPDATE of person and its
 * one UPDATE of employment (a writable CTE, one statement) touch only tenant t, so each moves t's revision once where the
 * row triggers moved it once per row. The epoch's readers compare revisions for equality (the Group structure run's
 * source_epoch, the administration-scope memo key), so the effect at COMMIT is the same; a statement that changes no row
 * moves nothing, as before. Nothing is newly refused, nothing fires twice (one trigger per event, each once per statement),
 * employee_statutory_my has no epoch trigger before or after, and the release issues no DELETE on these tables. */
/** The reviewed triggers whose functions read the session (owner, tenant, user or a setting).
 * access_lock_legacy_writer (reader/writer Access lock, 5003): its employment branch reads only the row's tenant; the
 * session tenant it consults belongs to its authority-table branch, which these tables never reach. On employment it
 * joins the Access lock shared (the release already holds it exclusively, 5064), takes the administrator guard for a
 * person with a login and, under that exclusive hold, advances the Access revision as before. */
const SESSION_AWARE=['_assistant_attendance_root_effect_fence','_payroll_completion_writer_fence','access_administrator_constraint','access_lock_legacy_writer','access_profile_person_identity',
 'access_profile_value_guard','access_profile_value_statement_lock','access_workforce_flat_info_update','access_workforce_hire_insert','access_workforce_lifecycle_update',
 'access_workforce_master_statement_lock','access_workforce_master_update','access_workforce_service_info_update','employment_rehire_link_guard','employment_void_guard','import_pending_stamp',
 'native_outcome_identity_deleted','person_void_guard','profile_direct_statutory_guard','system_label_selection_guard'];

describe('employee import revert release: the triggers its owner-path writes were reviewed against',()=>{
 it('pins every trigger on person, employment and employee_statutory_my',async()=>{
  const rows=await owner.client<{entry:string}[]>`select t.tgrelid::regclass::text||'.'||t.tgname||' '||p.proname as entry from pg_trigger t join pg_proc p on p.oid=t.tgfoid
   where t.tgrelid in ('public.person'::regclass,'public.employment'::regclass,'public.employee_statutory_my'::regclass) and not t.tgisinternal order by t.tgrelid::regclass::text,t.tgname`;
  expect(rows.map(r=>r.entry)).toEqual(REVIEWED);
 });
 it('pins which of those trigger functions consult the session the release clears',async()=>{
  const rows=await owner.client<{name:string}[]>`select distinct p.proname as name from pg_trigger t join pg_proc p on p.oid=t.tgfoid
   where t.tgrelid in ('public.person'::regclass,'public.employment'::regclass,'public.employee_statutory_my'::regclass) and not t.tgisinternal
    and pg_get_functiondef(p.oid) ~ '(access_workforce_storage_owner|current_tenant_id|current_user_id|current_setting)' order by 1`;
  expect(rows.map(r=>r.name)).toEqual(SESSION_AWARE);
 });
});
