-- Board 3a58ec92: being employed at a company never adds admin access to it. Payroll cycles are protected like payroll
-- runs and payslips: a payroll cycle row is readable only by someone who administers payroll for its company, or by an
-- employee for the cycles of their own payslips (the cycle name Mine prints beside each payslip).
--
-- Before: payroll_cycle_rls (0150) read tenant-wide, USING (tenant_id = app.current_tenant_id()); only writes asked
-- app.can_admin_payroll_for(company_id). Every admin screen that filtered cycles by its company list therefore showed
-- the cycles of a company the viewer merely works at (Payroll Process, the company's cycle list, reports).
--
-- After: the read rule is
--   tenant AND (company_id = ANY(the companies the session administers payroll for)
--               OR id = ANY(the cycles of the session's own payslips))
-- and the write rule (WITH CHECK) is unchanged. Both answers are read once per statement (an InitPlan), never once per
-- row, by two owner definers with no row column argument:
--   * app.payroll_admin_company_ids() (8210, unchanged, the same answer payroll_exclusion's rules ask): the tenant's
--     companies for which app.can_admin_payroll_for is true (the payroll_batch rule's company test: hr_admin,
--     super_admin or payroll_partner on the company, an ancestor of it, or group-wide), as an array; empty when the
--     session holds no such grant.
--   * app.payroll_own_payslip_cycle_ids() (new): the payroll_cycle ids of the batches that hold a payslip of an
--     employment of the session's own person (the app_user of this tenant with id = the session user). Bounded to the
--     caller's own payslips; reveals only cycle names the employee's own payslips already carry.
-- The answers are live, not stored: payroll_cycle is a per-company catalogue of a handful of rows, so the ADR 0181
-- stored-answer protocol (7210) would add maintenance without a read to save. Timing evidence:
-- test/payroll-cycle-admin-read-8470-policy-timing.test.ts (the scale fixture, EXPLAIN ANALYZE, old and new text).
--
-- Every reader was reviewed (PR for board 3a58ec92): administrator readers (Payroll Process, cycle configuration,
-- payroll runs, imports, reports, payroll learning, formulas) run as a payroll administrator of the company they read;
-- the employee readers (core/read.ts myReleasedPayslipRuns, core/payroll.ts payslipDetail, the mobile payslip list) read
-- the cycles of their own payslips; owner definers and views that read payroll_cycle run as its owner and are
-- unaffected. No table, column, index, data or grant on the table changes. ALTER POLICY takes a brief Access-exclusive
-- lock on payroll_cycle (a small catalogue); no Access configuration lock is taken.
DO $payroll_cycle_8470_predecessor$
DECLARE p pg_catalog.pg_proc%ROWTYPE;
BEGIN
 IF (SELECT count(*) FROM pg_catalog.pg_policy WHERE polrelid='public.payroll_cycle'::regclass) <> 1
  OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='public.payroll_cycle'::regclass AND polname='payroll_cycle_rls'
   AND polcmd='*' AND polpermissive AND polroles='{0}'
   AND pg_catalog.pg_get_expr(polqual,polrelid)='(tenant_id = app.current_tenant_id())'
   AND pg_catalog.pg_get_expr(polwithcheck,polrelid)='((tenant_id = app.current_tenant_id()) AND app.can_admin_payroll_for(company_id))') THEN
  RAISE EXCEPTION 'payroll_cycle_rls is not the 0150 tenant-wide read rule; review before tightening it' USING ERRCODE='55000';
 END IF;
 SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('app.can_admin_payroll_for(uuid)');
 IF NOT FOUND OR pg_catalog.md5(p.prosrc) IS DISTINCT FROM 'fc01a7300d64de6a324c63d973b98fd5' OR p.prosecdef OR p.provolatile<>'s' THEN
  RAISE EXCEPTION 'Unexpected app.can_admin_payroll_for predecessor; review before reading it once per statement' USING ERRCODE='55000';
 END IF;
 SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('app.payroll_admin_company_ids()');
 IF NOT FOUND OR pg_catalog.md5(p.prosrc) IS DISTINCT FROM 'a2eaccfc1136bf3e292a776fb5f907bf' OR NOT p.prosecdef OR p.provolatile<>'s' THEN
  RAISE EXCEPTION 'Unexpected app.payroll_admin_company_ids predecessor (8210); review before payroll_cycle asks it' USING ERRCODE='55000';
 END IF;
 IF pg_catalog.to_regprocedure('app.payroll_own_payslip_cycle_ids()') IS NOT NULL THEN
  RAISE EXCEPTION 'app.payroll_own_payslip_cycle_ids already exists' USING ERRCODE='55000';
 END IF;
END;
$payroll_cycle_8470_predecessor$;
--> statement-breakpoint
CREATE FUNCTION app.payroll_own_payslip_cycle_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(DISTINCT b.payroll_cycle_id),'{}'::uuid[])
 FROM public.app_user u
 JOIN public.employment e ON e.tenant_id=u.tenant_id AND e.person_id=u.person_id
 JOIN public.payslip s ON s.tenant_id=e.tenant_id AND s.employment_id=e.id
 JOIN public.payroll_batch b ON b.tenant_id=s.tenant_id AND b.id=s.batch_id
 WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND b.payroll_cycle_id IS NOT NULL;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_own_payslip_cycle_ids() FROM PUBLIC;
--> statement-breakpoint
-- payroll_cycle_rls is TO PUBLIC: every role holding a privilege on payroll_cycle evaluates it (the 7480 derivation), so
-- each of them may execute both answers (8210 granted app.payroll_admin_company_ids to ai_hr_app only).
DO $payroll_cycle_8470_grants$
DECLARE r record;
BEGIN
 FOR r IN
  SELECT DISTINCT g.grantee FROM (
   SELECT a.grantee FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
    WHERE c.oid='public.payroll_cycle'::regclass AND (a.grantee<>c.relowner OR c.relforcerowsecurity)
   UNION ALL
   SELECT (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='ai_hr_app')
  ) g WHERE g.grantee<>0 AND g.grantee IS NOT NULL
 LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION app.payroll_admin_company_ids(),app.payroll_own_payslip_cycle_ids() TO %I',
   pg_catalog.pg_get_userbyid(r.grantee));
 END LOOP;
END;
$payroll_cycle_8470_grants$;
--> statement-breakpoint
ALTER POLICY "payroll_cycle_rls" ON "payroll_cycle"
  USING ((tenant_id = app.current_tenant_id()) AND ((company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]))
    OR (id = ANY ((SELECT app.payroll_own_payslip_cycle_ids())::uuid[]))));
