-- Retained payroll documents ask the payroll history question once per statement (access-primitive sweep, Part 1.3;
-- docs/adr/2026-12-14-access-primitive-sweep.md, amendment of 20 December 2026).
-- app.information_payslip_documents called app.payroll_history_effective for every payslip of the companies in scope,
-- before the join to the retained documents. Staging, a group administrator: 6,868 calls for 2,011 documents, about
-- 470 of the statement's 736 ms. The payslip policy already answers the same question from P4's stored set (7490). This function now uses the same expression as that policy:
-- app.payroll_history_effective_arm(id, state), with the state read once per statement. Same statement: 273 ms.
-- The switch is P4's own, with no new step. Where p4_history_filter does not serve the tenant (legacy, shadow or an
-- untrusted tenant), or this transaction has maintenance notes pending, the state is NULL and every row asks
-- app.payroll_history_effective as before. A payslip touched by a staged import asks it too. Where the step serves the
-- tenant, these documents now depend on the stored set being right, as that policy already does.
-- Body only: the 7200 statement with that one call replaced. Same signature, return type, owner, SECURITY DEFINER,
-- search_path, rows and order; CREATE OR REPLACE keeps the 0698 EXECUTE grant to ai_hr_app. No table, data or grant.
DO $source_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.information_payslip_documents(uuid[],integer,integer,text,uuid,boolean)'::regprocedure) IS DISTINCT FROM '8d8729519ae203af54e3e64e8178727d853014976d73a04d36ee10f87ce09e5c' THEN RAISE EXCEPTION 'Expected the 7200 retained payroll documents source';END IF;
 -- The statement below is dynamic, so a missing function would only fail when it is read: resolve them here.
 PERFORM 'app.payroll_history_effective_arm(uuid,jsonb)'::regprocedure,'app.payroll_history_store_state()'::regprocedure,'app.payroll_read_access_on(text)'::regprocedure;
END;
$source_guard$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.information_payslip_documents(p_companies uuid[],p_year integer,p_month integer,p_cycle text,p_employment uuid DEFAULT NULL,p_intended boolean DEFAULT false) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN QUERY EXECUTE $statement$
 SELECT jsonb_build_object('metadata',f.document_metadata||jsonb_build_object('jobGrade',f.grade,'employmentType',f.employment_type),
 'batch',to_jsonb(b),'payslip',to_jsonb(p)||jsonb_build_object(
 'basic_salary',p.basic_salary::text,'allowance',p.allowance::text,'overtime_pay',p.overtime_pay::text,'bonus',p.bonus::text,
 'gross_pay',p.gross_pay::text,'other_deductions',p.other_deductions::text,'total_deductions',p.total_deductions::text,
 'net_pay',p.net_pay::text,'employer_cost',p.employer_cost::text,'days_worked',p.days_worked::text))
 FROM public.information_payslip_snapshot f JOIN public.payslip p ON p.id=f.payslip_id AND p.tenant_id=f.tenant_id AND p.employment_id=f.employment_id
 JOIN public.payroll_batch b ON b.id=p.batch_id AND b.tenant_id=f.tenant_id AND b.company_id=f.company_id
 JOIN public.employment e ON e.id=p.employment_id AND e.tenant_id=f.tenant_id
 WHERE f.tenant_id=app.current_tenant_id() AND app.principal_snapshot_current() AND cardinality($1)<=100
 AND b.company_id=ANY($1) AND app.can_admin_payroll_for(b.company_id)
 AND ($5 IS NULL OR p.employment_id=$5)
 AND ($2 IS NULL OR left(b.pay_period,4)=$2::text) AND ($3 IS NULL OR substring(b.pay_period,6,2)=lpad($3::text,2,'0'))
 AND ($4 IS NULL OR (CASE WHEN $6 THEN app.payroll_filter_run_type(b.history_import_attempt_id,b.run_type::text,(select pc.run_type::text from public.payroll_cycle pc where pc.id=b.payroll_cycle_id)) ELSE b.run_type::text END)=$4)
 AND (app.payroll_history_effective_arm(p.id,(SELECT CASE WHEN app.payroll_read_access_on('p4_history_filter') THEN app.payroll_history_store_state() END)) OR app.payroll_history_self_issued(p.id))
 ORDER BY b.pay_period DESC,b.run_seq,p.id LIMIT 5001
 $statement$ USING p_companies,p_year,p_month,p_cycle,p_employment,p_intended;
END
$$;
