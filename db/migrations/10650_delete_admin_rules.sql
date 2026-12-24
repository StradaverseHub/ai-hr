-- Who may DELETE a row, 24 December 2026. Reservation 10650 @ idx 14050 / when 1795495010650, given by the release coordinator.
-- Approved by the owner on 24 December 2026 for set-up tables and employee records. docs/adr/2026-12-24-delete-admin-rules.md.
--
-- THE GAP. Most tables have one FOR ALL rule: USING says who sees a row, WITH CHECK says which administrator may write one.
-- PostgreSQL never reads WITH CHECK for a DELETE, so everybody who could see a row could delete it: any session of the
-- organisation for set-up, and the employee or their manager for an employee record. No screen offers that; the application
-- checks the administrator itself. This migration makes the database hold the same line.
--
-- THE RULE. One RESTRICTIVE rule per table, for DELETE and for the application role only. It is added (AND) to the rules
-- already there, so SELECT, INSERT and UPDATE do not change, and it asks what the table's own WITH CHECK asks, in the
-- once-per-statement forms (ADR 0181): the company sets app.admin_company_ids() and app.payroll_admin_company_ids(). Some
-- differ on purpose: entitlement_eligibility_rule and leave_approval_policy (reasons below), and the employee records whose
-- write rule accepts an administrator of any company, which here must administer the employee's own.
--
-- NOT AFFECTED. A foreign key's own cascade, and work done as the owner of the database (migrations, workers' owner
-- connection, SECURITY DEFINER functions), do not run as ai_hr_app. Payslips of a run are deleted through the view
-- payroll_history_native_payslip_write, which runs as its owner and asks app.can_admin_payroll_employment for each row.
-- Left out, waiting for an answer from the owner: leave_adjustment_batch and pcb_payment. test/delete-admin-rules.test.ts
-- fails when a new table has the gap.
--
-- No table, column, index, grant or data changes. Additive: the previous release keeps working on this schema. CREATE POLICY
-- takes a brief ACCESS EXCLUSIVE lock on each table and reads no row, so the size of a table does not matter; a table that
-- stays busy for 5 seconds refuses the migration, which can be run again. Applies as the restricted owner. Rollback: drop the
-- 65 policies named *_delete_admin.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- Set-up shared by the whole organisation: an administrator.
CREATE POLICY attendance_rule_delete_admin ON public.attendance_rule AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY attendance_rule_ot_row_delete_admin ON public.attendance_rule_ot_row AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY claim_form_field_delete_admin ON public.claim_form_field AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY claim_item_delete_admin ON public.claim_item AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY claim_mileage_rate_delete_admin ON public.claim_mileage_rate AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY claim_policy_delete_admin ON public.claim_policy AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY claim_type_delete_admin ON public.claim_type AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY dashboard_card_config_delete_admin ON public.dashboard_card_config AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY entitlement_template_delete_admin ON public.entitlement_template AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY holiday_delete_admin ON public.holiday AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY holiday_group_delete_admin ON public.holiday_group AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY holiday_group_holiday_delete_admin ON public.holiday_group_holiday AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_approval_template_delete_admin ON public.leave_approval_template AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_entitlement_recalc_audit_delete_admin ON public.leave_entitlement_recalc_audit AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_generation_run_delete_admin ON public.leave_generation_run AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_generation_run_item_delete_admin ON public.leave_generation_run_item AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_shared_group_delete_admin ON public.leave_shared_group AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_shared_group_member_delete_admin ON public.leave_shared_group_member AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_shared_group_reset_archive_delete_admin ON public.leave_shared_group_reset_archive AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY movement_event_type_delete_admin ON public.movement_event_type AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY pay_component_delete_admin ON public.pay_component AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY payroll_import_code_delete_admin ON public.payroll_import_code AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY shift_delete_admin ON public.shift AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY shift_ot_window_delete_admin ON public.shift_ot_window AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY tenant_counter_delete_admin ON public.tenant_counter AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
-- A selection of an entitlement table goes with its leave type, which any administrator may delete once nobody uses it, with
-- the selections that name another administrator's companies. The narrower write rule here would keep those behind, silently.
-- Deleting one selection by itself stays with core/entitlement-template.ts (assertMayDeleteRuleLineage).
CREATE POLICY entitlement_eligibility_rule_delete_admin ON public.entitlement_eligibility_rule AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
-- Set-up of one company: an administrator of that company.
CREATE POLICY attendance_allowance_policy_delete_admin ON public.attendance_allowance_policy AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY company_logo_delete_admin ON public.company_logo AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY company_statutory_my_delete_admin ON public.company_statutory_my AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY leave_encashment_policy_delete_admin ON public.leave_encashment_policy AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_policy_delete_admin ON public.payroll_policy AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY toil_policy_delete_admin ON public.toil_policy AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY business_unit_delete_admin ON public.business_unit AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY cost_center_delete_admin ON public.cost_center AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY department_delete_admin ON public.department AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY position_delete_admin ON public.position AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
-- The same, and a rule for one leave type also goes with that leave type, whichever administrator deletes it (the foreign key
-- would refuse the leave type otherwise).
CREATE POLICY leave_approval_policy_delete_admin ON public.leave_approval_policy AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) OR (leave_type_id IS NOT NULL AND (SELECT app.is_admin())));
--> statement-breakpoint
-- An organisation-wide row (no company): an administrator, as for writing it.
CREATE POLICY employee_id_config_delete_admin ON public.employee_id_config AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((company_id IS NULL AND (SELECT app.is_admin())) OR company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
-- Payroll set-up and runs of one company: its administrators and payroll partners.
CREATE POLICY attendance_policy_delete_admin ON public.attendance_policy AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_cycle_delete_admin ON public.payroll_cycle AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY pay_period_delete_admin ON public.pay_period AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_batch_delete_admin ON public.payroll_batch AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
-- Reporting lines: an administrator. An employee writes a delegate line of their own and never deletes one.
CREATE POLICY reporting_line_scope_delete_admin ON public.reporting_line_scope AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY reporting_line_delete_admin ON public.reporting_line AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
-- Records of one employee: an administrator of the employee's company.
CREATE POLICY ea_override_delete_admin ON public.ea_override AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = ea_override.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY employee_clocking_location_delete_admin ON public.employee_clocking_location AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employee_clocking_location.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY employee_cp38_delete_admin ON public.employee_cp38 AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employee_cp38.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY employee_loan_delete_admin ON public.employee_loan AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employee_loan.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY loan_repayment_delete_admin ON public.loan_repayment AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = loan_repayment.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY employee_qualification_delete_admin ON public.employee_qualification AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employee_qualification.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY employment_pay_component_delete_admin ON public.employment_pay_component AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employment_pay_component.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY employment_review_reminder_delete_admin ON public.employment_review_reminder AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employment_review_reminder.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY employment_shift_arrangement_delete_admin ON public.employment_shift_arrangement AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employment_shift_arrangement.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY leave_encashment_snapshot_delete_admin ON public.leave_encashment_snapshot AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = leave_encashment_snapshot.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY review_document_delete_admin ON public.review_document AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = review_document.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
-- The same, and never one's own attendance.
CREATE POLICY attendance_day_adjustment_delete_admin ON public.attendance_day_adjustment AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = attendance_day_adjustment.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) AND NOT EXISTS (SELECT 1 FROM public.employment e JOIN public.app_user u ON u.person_id = e.person_id AND u.tenant_id = e.tenant_id WHERE e.id = attendance_day_adjustment.employment_id AND u.id = (SELECT app.current_user_id())));
--> statement-breakpoint
-- Records of one person: a group administrator, or an administrator of a company that employs them, or of nobody's employee.
CREATE POLICY employee_dependent_delete_admin ON public.employee_dependent AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM public.employment e WHERE e.person_id = employee_dependent.person_id AND e.tenant_id = (SELECT app.current_tenant_id()) AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (employee_dependent.person_id IN (SELECT unnest((SELECT app.employed_person_ids())))))));
--> statement-breakpoint
CREATE POLICY person_emergency_contact_delete_admin ON public.person_emergency_contact AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM public.employment e WHERE e.person_id = person_emergency_contact.person_id AND e.tenant_id = (SELECT app.current_tenant_id()) AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (person_emergency_contact.person_id IN (SELECT unnest((SELECT app.employed_person_ids())))))));
--> statement-breakpoint
CREATE POLICY person_photo_delete_admin ON public.person_photo AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM public.employment e WHERE e.person_id = person_photo.person_id AND e.tenant_id = (SELECT app.current_tenant_id()) AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (person_photo.person_id IN (SELECT unnest((SELECT app.employed_person_ids())))))));
--> statement-breakpoint
CREATE POLICY employee_statutory_my_delete_admin ON public.employee_statutory_my AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM public.employment e WHERE e.person_id = employee_statutory_my.person_id AND e.tenant_id = (SELECT app.current_tenant_id()) AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (employee_statutory_my.person_id IN (SELECT unnest((SELECT app.employed_person_ids())))))));
--> statement-breakpoint
-- The tables every page reads come last, so their locks are held for the shortest time.
CREATE POLICY person_delete_admin ON public.person AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM public.employment e WHERE e.person_id = person.id AND e.tenant_id = (SELECT app.current_tenant_id()) AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (person.id IN (SELECT unnest((SELECT app.employed_person_ids())))))));
--> statement-breakpoint
CREATE POLICY app_user_delete_admin ON public.app_user AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_group_admin()));
--> statement-breakpoint
CREATE POLICY payslip_delete_admin ON public.payslip AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = payslip.employment_id AND e.company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY assignment_delete_admin ON public.assignment AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (EXISTS (SELECT 1 FROM public.employment e WHERE e.id = assignment.employment_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY employment_delete_admin ON public.employment AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
