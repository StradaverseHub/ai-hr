-- Release B fix A (ADR 0181 payroll read addendum, P2 follow-up; owner "Yes, build them", 1 December 2026). Number
-- confirmed provisionally by the coordinator (idx 11140, when 1795495007740).
--
-- app.payroll_original_employer_set() (7470) builds P2's once-per-statement map for payslip_original_employer_read. It
-- is a SECURITY DEFINER owned by the owner of payroll_batch and company, neither of which forces row security, so it
-- reads every run of the tenant regardless of the caller (SET row_security=on does not apply policies to a table's
-- owner); so does the legacy reader app.payroll_tax_basis_original_employer_read (6661/7040), owned the same way. The
-- legacy answer for a run is therefore: the run is the tenant's, principal_snapshot_current holds, and
-- app.payroll_tax_basis_permission(its company, 'payroll.tax-basis.view') holds.
--
-- The cost was that permission. 7470 asked it once per distinct company of the tenant's runs; for a company-scoped
-- administrator on staging (fictional data, about 74 companies) that was about 700 buffers a company, 52,575 per
-- statement, on every payroll run and payslip read once P2 serves the tenant. The permission (0874) is
--   permission IN ('payroll.tax-basis.view', ...) AND principal_snapshot_current() AND can_admin_payroll_for(target)
--   AND <the configured grants>,
-- so for a company where can_admin_payroll_for is false it is false. This restatement asks can_admin_payroll_for (a
-- LANGUAGE sql check over the session's claims) first and the full permission only where it holds (CASE fixes the
-- order), then maps the runs of the permitted companies to true. Every other run is absent, and the arm answers false
-- for an absent run, which is the legacy answer. A run's company belongs to the run's tenant
-- (payroll_batch_company_tenant_fk, 2101), so the tenant's company list covers every run the map is asked about. The
-- '{"none":true}' short-cuts are unchanged. No policy, grant or other function changes.
DO $release_b_a_predecessor$
DECLARE p pg_catalog.pg_proc%ROWTYPE;
BEGIN
 SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('app.payroll_original_employer_set()');
 IF NOT FOUND OR md5(p.prosrc) IS DISTINCT FROM '837ac065822e7902ff67cfaf262b5051' OR p.prosecdef IS DISTINCT FROM true OR p.provolatile<>'s' THEN
  RAISE EXCEPTION 'Unexpected payroll_original_employer_set predecessor; review before restating it' USING ERRCODE='55000';
 END IF;
 SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('app.payroll_tax_basis_permission(uuid,text)');
 IF NOT FOUND OR position('AND app.can_admin_payroll_for(target) AND' in p.prosrc)=0 OR position('app.principal_snapshot_current() AND' in p.prosrc)=0 THEN
  RAISE EXCEPTION 'payroll_tax_basis_permission no longer requires can_admin_payroll_for; review before short-cutting it' USING ERRCODE='55000';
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
 WHERE c.tenant_id=t
  AND CASE WHEN app.can_admin_payroll_for(c.id) THEN app.payroll_tax_basis_permission(c.id,'payroll.tax-basis.view') ELSE false END;
 IF cardinality(permitted)=0 THEN RETURN '{}'::jsonb; END IF;
 RETURN coalesce((SELECT jsonb_object_agg(b.id::text,true) FROM public.payroll_batch b WHERE b.tenant_id=t AND b.company_id=ANY(permitted)),'{}'::jsonb);
END;
$$;
