-- Removing an employee from a processed run removes that employee's income-tax corrections (owner, 1 December 2026).
--
-- 7765 lets Reset Payroll Process archive and remove a whole run's corrections. The same foreign-key refusal remains on
-- the per-employee path: the "Remove employee from payroll" action and a reprocess that drops a leaver both delete
-- the employee's payslip through removeEmployeePayrollTx (core/payroll.ts), and payroll_tax_basis_revision /
-- payroll_tax_basis_replacement still reference it (board c44996cc found it on staging). The owner extended the
-- 1 December decision to this path ("Yes, extend it"): the payslip the correction describes stops existing.
--
-- 1. app.payroll_removal_remove_tax_corrections(uuid, uuid[]): called by removeEmployeePayrollTx inside its
--    transaction, after the removal event id is set and before the payslips are deleted. It refuses unless the run is
--    the caller's tenant's, still processed, the principal is current and may administer that company's payroll, at
--    least one employment is named, and a removal is in progress. It archives the named employments' replacements and
--    revisions on that run into payroll_tax_basis_reset_removal (7765), keyed by the removal event, then deletes them
--    as two set statements through the 7765 scoped trigger, and returns the two counts. EXECUTE to ai_hr_app only.
--    Other employees' corrections on the run, and every other run, are untouched.
--    As in 7765, a correction on a payslip that reviewed payroll history captured as its native baseline
--    (app.payroll_history_native_capture) is left in place: it is that history's tax predecessor, so the removal stays
--    refused by the foreign key until the history is withdrawn.
-- 2. The custody column reset_event_id now records the reset OR removal event that removed the row (comment only).
-- No table, row, column, policy, trigger or grant changes. No backfill.
COMMENT ON COLUMN public.payroll_tax_basis_reset_removal.reset_event_id IS 'The payroll-batch.reset or payroll-batch.employee-payroll-removed event that removed the row (7765, 7775).';
--> statement-breakpoint
CREATE FUNCTION app.payroll_removal_remove_tax_corrections(target_batch uuid,employments uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app,pg_temp AS $$
DECLARE b public.payroll_batch%ROWTYPE;removal_event text:=nullif(current_setting('app.payroll_removal_event',true),'');revisions integer;replacements integer;
BEGIN
 SELECT * INTO b FROM public.payroll_batch WHERE id=target_batch AND tenant_id=app.current_tenant_id() FOR UPDATE;
 IF NOT FOUND OR b.status::text<>'processed' OR coalesce(cardinality(employments),0)=0
  OR removal_event IS NULL OR removal_event!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR NOT app.principal_snapshot_current() OR NOT app.can_admin_payroll_for(b.company_id)
 THEN RAISE EXCEPTION 'Payroll removal authority unavailable'; END IF;
 INSERT INTO public.payroll_tax_basis_reset_removal(tenant_id,company_id,batch_id,reset_event_id,removed_by,kind,row_id,payslip_id,employment_id,original)
 SELECT b.tenant_id,b.company_id,b.id,removal_event::uuid,app.current_user_id(),'replacement',x.id,x.payslip_id,x.employment_id,to_jsonb(x)-'before_source'-'after_source'
 FROM public.payroll_tax_basis_replacement x JOIN public.payslip p ON p.id=x.payslip_id AND p.tenant_id=x.tenant_id
 WHERE p.batch_id=b.id AND x.tenant_id=b.tenant_id AND p.employment_id=ANY(employments) AND NOT EXISTS(SELECT 1 FROM app.payroll_history_native_capture c WHERE c.tenant_id=p.tenant_id AND c.source_payslip_id=p.id);
 GET DIAGNOSTICS replacements=ROW_COUNT;
 INSERT INTO public.payroll_tax_basis_reset_removal(tenant_id,company_id,batch_id,reset_event_id,removed_by,kind,row_id,payslip_id,employment_id,original)
 SELECT b.tenant_id,b.company_id,b.id,removal_event::uuid,app.current_user_id(),'revision',r.id,r.payslip_id,r.employment_id,to_jsonb(r)
 FROM public.payroll_tax_basis_revision r JOIN public.payslip p ON p.id=r.payslip_id AND p.tenant_id=r.tenant_id
 WHERE p.batch_id=b.id AND r.tenant_id=b.tenant_id AND p.employment_id=ANY(employments) AND NOT EXISTS(SELECT 1 FROM app.payroll_history_native_capture c WHERE c.tenant_id=p.tenant_id AND c.source_payslip_id=p.id);
 GET DIAGNOSTICS revisions=ROW_COUNT;
 IF revisions+replacements>0 THEN
  PERFORM set_config('app.payroll_tax_basis_reset_batch',b.id::text,true);
  DELETE FROM public.payroll_tax_basis_replacement x USING public.payslip p WHERE p.id=x.payslip_id AND p.tenant_id=x.tenant_id AND p.batch_id=b.id AND x.tenant_id=b.tenant_id AND p.employment_id=ANY(employments) AND NOT EXISTS(SELECT 1 FROM app.payroll_history_native_capture c WHERE c.tenant_id=p.tenant_id AND c.source_payslip_id=p.id);
  DELETE FROM public.payroll_tax_basis_revision r USING public.payslip p WHERE p.id=r.payslip_id AND p.tenant_id=r.tenant_id AND p.batch_id=b.id AND r.tenant_id=b.tenant_id AND p.employment_id=ANY(employments) AND NOT EXISTS(SELECT 1 FROM app.payroll_history_native_capture c WHERE c.tenant_id=p.tenant_id AND c.source_payslip_id=p.id);
  PERFORM set_config('app.payroll_tax_basis_reset_batch','',true);
 END IF;
 RETURN jsonb_build_object('revisions',revisions,'replacements',replacements);
END $$;
REVOKE ALL ON FUNCTION app.payroll_removal_remove_tax_corrections(uuid,uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.payroll_removal_remove_tax_corrections(uuid,uuid[]) TO ai_hr_app;
