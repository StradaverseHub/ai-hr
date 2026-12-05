-- Payroll run register and payslip reads at run size (5 December 2026). One function body: no table, column, view,
-- policy, grant, owner, signature or data change. Allocated 8370 / idx 11770 / when 1795495008370 (docs/MIGRATION-ALLOCATION.md).
--
-- Measured (focused diagnostic run 47530330981, test/payroll-process-fd8156d4.test.ts, one 399-payslip run,
-- track_functions=all): 13 register/detail reads of public.payroll_history_native_payslip spent 22.5 s in its row filter
-- app.payroll_history_native_artifact_allowed (5,758 calls), 19.7 s of it in app.payroll_history_effective (3.4 ms a
-- call). The view calls this definer once per payslip, and the definer called the scalar effective owner as a NESTED SQL
-- function. PostgreSQL keeps a SQL function's plan only for the outer call that built it, so the nested call re-planned
-- app.payroll_history_effective_ids (6695: six materialised CTEs) for every payslip (the 5129 lesson, item 1). Every run
-- register page, payslip list and batch summary paid about 4 ms per payslip: about 20 s for a 5,000-payslip run.
--
-- The one change: the effective term is written as the body of app.payroll_history_effective itself (7010):
--   app.payroll_history_effective(subject_payslip)
--     = EXISTS(SELECT 1 FROM app.payroll_history_effective_ids(ARRAY[subject_payslip]))
-- app.payroll_history_effective_ids is a plain SQL, invoker, STABLE, single-SELECT set-returning function with no SET
-- clause, so the planner inlines it into this definer's own statement, which is planned once per outer statement and
-- reused for every payslip. Same answer for every input: both forms run as the same owner (this definer, or the scalar
-- definer), every relation and function in the set owner's body is schema-qualified, so the different search_path is
-- inert, and app.payroll_history_effective does nothing else. Every other term, branch and order is 7870's, byte for
-- byte. Guarded by the exact 7870 body of this function, the exact 7010 scalar body, the exact 6695 set owner body, the
-- inlining preconditions (SQL, invoker, STABLE, set-returning, no SET clause) and one common owner.
DO $artifact_effective_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc WHERE oid='app.payroll_history_native_artifact_allowed(uuid,uuid,uuid)'::regprocedure AND prosecdef AND provolatile='s')
   IS DISTINCT FROM 'ef2e078bdb4918e855d4a984381f20497d44e931cfe50094d11be5fe55aff825' THEN
  RAISE EXCEPTION 'Expected the 7870 app.payroll_history_native_artifact_allowed body' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='app.payroll_history_effective(uuid)'::regprocedure AND prosecdef AND provolatile='s')
   IS DISTINCT FROM '0b6f7d01e84d4d37145e3cf48564c5c2' THEN
  RAISE EXCEPTION 'Expected the 7010 app.payroll_history_effective body' USING ERRCODE='55000';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid=p.prolang
   WHERE p.oid='app.payroll_history_effective_ids(uuid[])'::regprocedure AND md5(p.prosrc)='9f768a50eb222bb2b2ab3140d0ee0616'
    AND l.lanname='sql' AND NOT p.prosecdef AND p.provolatile='s' AND p.proretset AND p.proconfig IS NULL) THEN
  RAISE EXCEPTION 'Expected the inlinable 6695 app.payroll_history_effective_ids' USING ERRCODE='55000';
 END IF;
 IF (SELECT count(DISTINCT proowner) FROM pg_catalog.pg_proc WHERE oid IN('app.payroll_history_native_artifact_allowed(uuid,uuid,uuid)'::regprocedure,
   'app.payroll_history_effective(uuid)'::regprocedure,'app.payroll_history_effective_ids(uuid[])'::regprocedure))<>1 THEN
  RAISE EXCEPTION 'The payroll history visibility owners must share one owner' USING ERRCODE='55000';
 END IF;
END
$artifact_effective_guard$;
--> statement-breakpoint
-- CREATE OR REPLACE keeps the OID, owner and ACL (6693: EXECUTE to ai_hr_app only), the view and 7300's caller.
CREATE OR REPLACE FUNCTION app.payroll_history_native_artifact_allowed(subject_batch uuid,subject_employment uuid,subject_payslip uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.payroll_history_native_module() AND EXISTS(SELECT 1 FROM public.payroll_batch b
 WHERE b.id=subject_batch AND b.tenant_id=app.current_tenant_id()
 AND NOT EXISTS(SELECT 1 FROM app.payroll_history_staged_row sr JOIN app.payroll_history_stage stage ON stage.stage_id=sr.stage_id WHERE stage.state='staged' AND((sr.relation='payroll_batch' AND sr.row_id=b.id) OR(sr.relation='payslip' AND sr.row_id=subject_payslip)))
 AND(((EXISTS(SELECT 1 FROM app.payroll_history_effective_ids(ARRAY[subject_payslip])) OR app.payroll_history_self_issued(subject_payslip)) AND(app.can_admin_payroll_employment(subject_employment) OR EXISTS(SELECT 1 FROM public.employment own WHERE own.id=subject_employment AND own.tenant_id=b.tenant_id AND app.is_self_person(own.person_id))))
 OR app.can_admin_payroll_for(b.company_id) AND app.can_admin_payroll_employment(subject_employment) AND b.history_import_attempt_id IS NULL AND(
 b.status::text IN('draft','processing','processed') AND EXISTS(SELECT 1 FROM public.pay_period period WHERE period.id=b.pay_period_id AND period.tenant_id=b.tenant_id)
 OR EXISTS(SELECT 1 FROM app.payroll_history_native_capture c JOIN public.payroll_history_import_record r ON r.id=c.record_id AND r.tenant_id=c.tenant_id JOIN public.payroll_history_import_revision adopted ON adopted.record_id=r.id AND adopted.ordinal=1 AND adopted.native_source=app.payroll_history_native_proof(c)
 WHERE c.source_batch_id=b.id AND c.tenant_id=b.tenant_id AND r.company_id=b.company_id AND r.period=b.pay_period AND r.employment_id=subject_employment
 AND NOT EXISTS(SELECT 1 FROM app.payroll_history_staged_row sr JOIN app.payroll_history_stage stage ON stage.stage_id=sr.stage_id WHERE sr.relation='payroll_history_import_revision' AND sr.row_id=adopted.id AND stage.state='staged'))
 -- 7870: the issued payslip of a CLOSED native run that Import Payroll History adopted (0660), as issued.
 OR b.status::text='closed' AND EXISTS(SELECT 1 FROM public.payroll_history_import_snapshot s JOIN public.payslip p ON p.id=s.id AND p.tenant_id=s.tenant_id
 WHERE s.id=subject_payslip AND s.tenant_id=b.tenant_id AND p.batch_id=b.id AND p.employment_id=subject_employment))))
$$;
