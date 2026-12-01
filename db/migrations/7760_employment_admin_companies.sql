-- ADR 0181 Release B fix C (owner "Yes, build them", 1 December 2026): the employment_rls administration arm asked once
-- per statement instead of once per row, as a step of the 7460 read switch (payroll_read_access_control), so an
-- installation adopts it only when an operator runs app.payroll_read_access_set_mode('employment_admin_companies',
-- 'precomputed') under its own owner go. Installed inert: no policy changes here.
--
-- Why: staging (7240 precomputed, 1 December) still spends about 90 buffers a row in employment_rls for a
-- company-scoped administrator: 87,138 buffers for a 974-row employment read, about 95,000 for the Home payment
-- method check. For every row outside app.visible_employment_ids() the normal branch asks
--   app.can_admin_payroll_for(company_id) OR app.can_admin_perfcomp_for(company_id)
-- and each of those walks the session's grants, calling the SECURITY DEFINER app.is_company_descendant (and, for the
-- performance-and-compensation arm, app.has_role_for) per company-scoped grant, per row.
--
-- The restated pieces pass a map built once per statement (an InitPlan, evaluated only if a row reaches it) to a plain
-- PL/pgSQL arm, as 7470 does for payroll:
--   * can_admin_payroll_for(company_id): 7470's app.payroll_admin_company_set() and app.payroll_admin_company_arm,
--     unchanged ({company: can_admin_payroll_for(company)}, or {"none": true} without an hr_admin, super_admin or
--     payroll_partner grant);
--   * can_admin_perfcomp_for(company_id), which is is_admin_for(company) OR has_role_for('performance_comp_partner',
--     company): app.employment_admin_company_set() ({company: is_admin_for(company)}, or {"none": true} without an
--     hr_admin or super_admin grant) and app.employment_perfcomp_role_set() ({company: has_role_for(...)}, or
--     {"none": true} without a performance_comp_partner grant).
-- A company the map does not hold calls the legacy function, as does a statement where the step does not serve the
-- tenant (the map is then NULL). The maps call the legacy functions themselves, once per company of the tenant, and
-- STABLE functions are fixed within a statement, so no answer changes.
--
-- Left legacy on purpose: the point-read branch (app.bank_import_point_read = 'on', a handful of rows by design, where
-- a per-statement map over every company would cost more than it saves), WITH CHECK, and person_rls.
--
-- Planner view (the 7240/7245 and 7280 lessons): can_admin_payroll_for and is_admin_for are inlinable SQL functions,
-- planned as EXISTS sub-plans; each restated piece wraps its arm in CASE, which the planner estimates the same way (as
-- 7470's batch piece does). has_role_for is a SECURITY DEFINER function (never inlined); its arm is a plain PL/pgSQL
-- function with the same cost (100), volatility and parallel safety. The OR structure of the inlined
-- can_admin_perfcomp_for is kept. test/employment-admin-companies.test.ts holds the plan shapes and estimates equal.
DO $employment_admin_companies_predecessor$
DECLARE r record;p pg_catalog.pg_proc%ROWTYPE;
BEGIN
 IF to_regclass('public.payroll_read_access_control') IS NULL THEN
  RAISE EXCEPTION 'The 7460 read switch is missing' USING ERRCODE='55000';
 END IF;
 FOR r IN SELECT * FROM (VALUES
  ('app.is_admin_for(uuid)','8a83ceba9a9ccfcc503bf3591a38d6ef',false,'sql','boolean'),
  ('app.can_admin_payroll_for(uuid)','fc01a7300d64de6a324c63d973b98fd5',false,'sql','boolean'),
  ('app.can_admin_perfcomp_for(uuid)','57f094709f0279dfb4c21c4002d064c1',false,'sql','boolean'),
  ('app.has_role_for(text,uuid)','e8a6315d53cf3e89b21852823e1d3589',true,'sql','boolean'),
  ('app.payroll_admin_company_set()','d81ceb10d5b0cbe09e839afb1116f321',true,'plpgsql','jsonb'),
  ('app.payroll_admin_company_arm(uuid,jsonb)','a30e8fc3246dbdb42bd8a74ac27cf24b',false,'plpgsql','boolean'),
  ('app.payroll_read_access_on(text)','437a7e7d9d32a852f5cd0bac7098ebf3',true,'plpgsql','boolean')) v(fn,body,definer,lang,ret) LOOP
  SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid=to_regprocedure(r.fn);
  IF NOT FOUND OR md5(p.prosrc) IS DISTINCT FROM r.body OR p.prosecdef IS DISTINCT FROM r.definer OR p.provolatile<>'s' OR p.proretset
   OR p.prorettype IS DISTINCT FROM (r.ret::regtype)::oid OR p.procost<>100 OR p.proparallel<>'u'
   OR p.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname=r.lang) THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before restating it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.payroll_read_access_control WHERE step='employment_admin_companies')
  OR EXISTS(SELECT 1 FROM public.payroll_read_access_fragment WHERE table_name='employment') THEN
  RAISE EXCEPTION 'Read switch step employment_admin_companies already exists' USING ERRCODE='55000';
 END IF;
END;
$employment_admin_companies_predecessor$;
--> statement-breakpoint
-- The legacy functions read the session's grants and the company tree only; as definers these read every company of
-- the tenant (an administrator of three companies cannot see the others under company row security).
CREATE FUNCTION app.employment_admin_company_set() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role IN ('hr_admin','super_admin')) THEN RETURN '{"none":true}'::jsonb; END IF;
 RETURN coalesce((SELECT jsonb_object_agg(c.id::text,app.is_admin_for(c.id)) FROM public.company c WHERE c.tenant_id=app.current_tenant_id()),'{}'::jsonb);
END;
$$;
--> statement-breakpoint
CREATE FUNCTION app.employment_perfcomp_role_set() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='performance_comp_partner') THEN RETURN '{"none":true}'::jsonb; END IF;
 RETURN coalesce((SELECT jsonb_object_agg(c.id::text,app.has_role_for('performance_comp_partner',c.id)) FROM public.company c WHERE c.tenant_id=app.current_tenant_id()),'{}'::jsonb);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.employment_admin_company_set(),app.employment_perfcomp_role_set() FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION app.employment_admin_company_arm(p_company uuid,p_set jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE COST 100 AS $$
DECLARE v text;
BEGIN
 IF p_set IS NOT NULL THEN
  IF p_set ? 'none' THEN RETURN false; END IF;
  v:=p_set->>p_company::text;
  IF v IS NOT NULL THEN RETURN v::boolean; END IF;
 END IF;
 RETURN app.is_admin_for(p_company);
END;
$$;
--> statement-breakpoint
CREATE FUNCTION app.employment_perfcomp_role_arm(p_company uuid,p_set jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE COST 100 AS $$
DECLARE v text;
BEGIN
 IF p_set IS NOT NULL THEN
  IF p_set ? 'none' THEN RETURN false; END IF;
  v:=p_set->>p_company::text;
  IF v IS NOT NULL THEN RETURN v::boolean; END IF;
 END IF;
 RETURN app.has_role_for('performance_comp_partner',p_company);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.employment_admin_company_arm(uuid,jsonb),app.employment_perfcomp_role_arm(uuid,jsonb) FROM PUBLIC;
--> statement-breakpoint
-- employment_rls applies TO ai_hr_app only, so only that role evaluates the pieces (7470's payroll map and arm and the
-- switch reader are already granted to it).
GRANT EXECUTE ON FUNCTION app.employment_admin_company_set(),app.employment_perfcomp_role_set(),app.employment_admin_company_arm(uuid,jsonb),app.employment_perfcomp_role_arm(uuid,jsonb) TO ai_hr_app;
--> statement-breakpoint
INSERT INTO public.payroll_read_access_control(step,mode) VALUES('employment_admin_companies','legacy');
--> statement-breakpoint
INSERT INTO public.payroll_read_access_fragment(table_name,policy_name,ordinal,step,legacy_text,restated_text,inputs) VALUES
 ('employment','employment_rls',1,NULL,$q$(voided_at IS NULL) AND (tenant_id = app.current_tenant_id()) AND CASE WHEN ((SELECT current_setting('app.bank_import_point_read'::text, true)) = 'on'::text) THEN CASE WHEN (app.is_admin_for(company_id) OR app.can_admin_payroll_for(company_id)) THEN true ELSE ((voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND ((id IN (SELECT unnest((SELECT app.visible_employment_ids())))) OR app.can_admin_payroll_for(company_id) OR app.can_admin_perfcomp_for(company_id)))) END ELSE ((voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND ((id IN (SELECT unnest((SELECT app.visible_employment_ids())))) OR $q$,NULL,NULL),
 ('employment','employment_rls',2,'employment_admin_companies',
  $q$app.can_admin_payroll_for(company_id)$q$,
  $q$CASE WHEN app.payroll_admin_company_arm(company_id, (SELECT CASE WHEN app.payroll_read_access_on('employment_admin_companies') THEN app.payroll_admin_company_set() END)) THEN true ELSE false END$q$,
  ARRAY['company_id']),
 ('employment','employment_rls',3,NULL,$q$ OR $q$,NULL,NULL),
 ('employment','employment_rls',4,'employment_admin_companies',
  $q$app.can_admin_perfcomp_for(company_id)$q$,
  $q$(CASE WHEN app.employment_admin_company_arm(company_id, (SELECT CASE WHEN app.payroll_read_access_on('employment_admin_companies') THEN app.employment_admin_company_set() END)) THEN true ELSE false END OR app.employment_perfcomp_role_arm(company_id, (SELECT CASE WHEN app.payroll_read_access_on('employment_admin_companies') THEN app.employment_perfcomp_role_set() END)))$q$,
  ARRAY['company_id']),
 ('employment','employment_rls',5,NULL,$q$))) END$q$,NULL,NULL);
--> statement-breakpoint
-- employment_rls must be installed exactly as its pieces say (legacy).
DO $employment_admin_companies_policy$
BEGIN
 IF NOT app.payroll_read_access_installed_as('employment','employment_rls',app.payroll_read_access_policy_text('employment','employment_rls',NULL)) THEN
  RAISE EXCEPTION 'Policy employment.employment_rls differs from the reviewed predecessor' USING ERRCODE='55000';
 END IF;
END;
$employment_admin_companies_policy$;
