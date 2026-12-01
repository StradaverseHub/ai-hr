-- Release B fix A (ADR 0181 payroll read addendum, P2 follow-up; owner "Yes, build them", 1 December 2026). Provisional
-- number: the coordinator confirms or renumbers it before the gate.
--
-- app.payroll_original_employer_set() (7470) builds P2's once-per-statement map for payslip_original_employer_read. It
-- is a SECURITY DEFINER with row_security on, so the payroll runs it reads are filtered by payroll_batch's row security
-- for the caller, exactly as app.payroll_tax_basis_original_employer_read (6661/7040) reads its one run. 7470 read every
-- run of the tenant that way (once for the distinct companies, once for the map), so a company-scoped administrator
-- paid payroll_batch_rls (and its payslip arm) on all of them: on staging (fictional data, 616 runs) 52,575 buffers and
-- about 0.5 s per statement, on every payroll run and payslip read once P2 serves the tenant.
--
-- The legacy answer for a run is: the caller can see it (row security), and payroll_tax_basis_permission(its company,
-- 'payroll.tax-basis.view') holds (with principal_snapshot_current). This restatement asks the permission once per
-- company of the tenant first, then reads, under the same row security, only the runs of the permitted companies. The
-- map holds true for exactly those; every other run is absent, and the arm answers false for an absent run, which is
-- the legacy answer (not permitted, or not visible). The '{"none":true}' short-cuts are unchanged. A run's company
-- belongs to the run's tenant (payroll_batch_company_tenant_fk, 2101), so the tenant's company list covers every run
-- the map is asked about. No policy, grant or other function changes.
DO $release_b_a_predecessor$
DECLARE p pg_catalog.pg_proc%ROWTYPE;
BEGIN
 SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('app.payroll_original_employer_set()');
 IF NOT FOUND OR md5(p.prosrc) IS DISTINCT FROM '837ac065822e7902ff67cfaf262b5051' OR p.prosecdef IS DISTINCT FROM true OR p.provolatile<>'s' THEN
  RAISE EXCEPTION 'Unexpected payroll_original_employer_set predecessor; review before restating it' USING ERRCODE='55000';
 END IF;
END;
$release_b_a_predecessor$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.payroll_original_employer_set() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET row_security=on AS $$
DECLARE t uuid:=app.current_tenant_id();permitted uuid[];
BEGIN
 IF NOT app.payroll_admin_claimed() OR NOT coalesce(app.principal_snapshot_current(),false) THEN RETURN '{"none":true}'::jsonb; END IF;
 SELECT coalesce(array_agg(c.id),'{}'::uuid[]) INTO permitted FROM public.company c
 WHERE c.tenant_id=t AND app.payroll_tax_basis_permission(c.id,'payroll.tax-basis.view');
 IF cardinality(permitted)=0 THEN RETURN '{}'::jsonb; END IF;
 RETURN coalesce((SELECT jsonb_object_agg(b.id::text,true) FROM public.payroll_batch b WHERE b.tenant_id=t AND b.company_id=ANY(permitted)),'{}'::jsonb);
END;
$$;
