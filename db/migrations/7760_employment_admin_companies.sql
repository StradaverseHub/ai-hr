-- ADR 0181 Release B fix C (owner "Yes, build them", 1 December 2026): the employment_rls administration arm asked once
-- per statement instead of once per row, as a step of the 7460 read switch (payroll_read_access_control), so an
-- installation adopts it only when an operator runs app.payroll_read_access_set_mode('employment_admin_companies',
-- 'precomputed') under its own owner go. Installed inert: no policy changes here.
--
-- Why: staging (7240 precomputed, 1 December) still spends about 90 buffers a row in employment_rls for a
-- company-scoped administrator: 87,138 buffers for a 974-row employment read, about 95,000 for the Home payment
-- method check. For every row outside app.visible_employment_ids() the normal branch asks
--   app.can_admin_payroll_for(company_id) OR app.can_admin_perfcomp_for(company_id)
-- which the planner expands to can_admin_payroll_for OR is_admin_for OR has_role_for('performance_comp_partner', ...);
-- each walks the session's grants and calls the SECURITY DEFINER company-tree walk per company-scoped grant, per row.
--
-- The restated piece is app.employment_admin_arm(company_id, maps), where maps is built once per statement (an
-- InitPlan, evaluated only if a row reaches the arm) by app.employment_admin_maps(serves), serves being
-- app.payroll_read_access_on('employment_admin_companies') (NULL maps, the step not serving the tenant, call the legacy
-- pair). The maps are complete, derived from the grants exactly as the legacy functions read them:
--   {"none": true}                 no hr_admin, super_admin, payroll_partner or performance_comp_partner grant;
--   {"p": part, "a": part, "r": part} for can_admin_payroll_for (hr_admin, super_admin, payroll_partner), is_admin_for
--                                  (hr_admin, super_admin) and has_role_for('performance_comp_partner'), each part
--                                  {"none": true} (no such grant), {"all": true} (such a grant without a company, which
--                                  every legacy function answers true for any company) or {"ids": {company: true}}:
--                                  every granted company, and every company of the tenant whose company-tree walk
--                                  (app.company_org_descendant_for_tenant: up through app.company_org_parent_for_tenant,
--                                  each step a company of the tenant, stopping on a loop) reaches a granted company
--                                  of the tenant. That set is built downwards from the granted companies over each
--                                  tenant company's parent, read once through app.company_org_parent_for_tenant itself
--                                  (so published organisation runs and their effective dates count as they do today).
-- A company absent from a part answers false, as every legacy function would for it. The parent reader is asked once
-- per tenant company, and only when a company-scoped grant exists; a group or super administrator's maps read no table.
--
-- Left legacy on purpose: the point-read branch (app.bank_import_point_read = 'on'), WITH CHECK, and person_rls.
--
-- Planner view (the 7240/7245 and 7280 lessons). The whole USING sits under a CASE on the point-read setting, so the
-- row estimates of employment reads do not depend on these terms; their per-row cost does. The arm is one PL/pgSQL call
-- of COST 300, the three cost-100 calls it stands for. The maps' InitPlan is the switch reader plus one call of COST 1:
-- person_rls reads employment in a correlated sub-query, and the planner charges that sub-query's InitPlans on every
-- person row although they run once a statement; a dearer InitPlan moved the employment-person join from a hash join
-- to a nested loop in an earlier build of this migration. test/employment-admin-companies.test.ts holds the main plan
-- trees and estimates equal for every actor, and pins the functions these maps re-derive (a change to any of them must
-- revisit app.employment_admin_maps; the operator's every-user comparison would also find the difference and fall back).
DO $employment_admin_companies_predecessor$
DECLARE r record;p pg_catalog.pg_proc%ROWTYPE;
BEGIN
 IF to_regclass('public.payroll_read_access_control') IS NULL THEN
  RAISE EXCEPTION 'The 7460 read switch is missing' USING ERRCODE='55000';
 END IF;
 -- The rule the maps re-derive, body by body.
 FOR r IN SELECT * FROM (VALUES
  ('app.current_grants()','679ec30dd6af3cbb0062da878bb11a8e'),
  ('app.grants_have_role_for(jsonb,text,uuid)','3f18bf0fb0482ea472c649521198989c'),
  ('app.is_company_descendant(uuid,uuid)','c2eef5afe581a29e6d041200bdcac85c'),
  ('app.company_org_descendant_for_tenant(uuid,uuid,uuid)','611ae737787339a50c98e136d4b0e964'),
  ('app.company_org_parent_for_tenant(uuid,uuid)','3ae3f6628230ba9775a4a5609922e1e2'),
  ('app.payroll_read_access_on(text)','437a7e7d9d32a852f5cd0bac7098ebf3')) v(fn,body) LOOP
  IF to_regprocedure(r.fn) IS NULL OR (SELECT md5(x.prosrc) FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn)) IS DISTINCT FROM r.body THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before restating it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
 -- The three calls the arm stands for, with the planner attributes its COST 300 assumes.
 FOR r IN SELECT * FROM (VALUES
  ('app.is_admin_for(uuid)','8a83ceba9a9ccfcc503bf3591a38d6ef',false),
  ('app.can_admin_payroll_for(uuid)','fc01a7300d64de6a324c63d973b98fd5',false),
  ('app.can_admin_perfcomp_for(uuid)','57f094709f0279dfb4c21c4002d064c1',false),
  ('app.has_role_for(text,uuid)','e8a6315d53cf3e89b21852823e1d3589',true)) v(fn,body,definer) LOOP
  SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid=to_regprocedure(r.fn);
  IF NOT FOUND OR md5(p.prosrc) IS DISTINCT FROM r.body OR p.prosecdef IS DISTINCT FROM r.definer OR p.provolatile<>'s' OR p.proretset
   OR p.prorettype IS DISTINCT FROM ('boolean'::regtype)::oid OR p.procost<>100 OR p.proparallel<>'u'
   OR p.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname='sql') THEN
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
-- A definer: it reads every company of the tenant (an administrator of three companies cannot see the others under
-- company row security). COST 1: see the planner note above.
CREATE FUNCTION app.employment_admin_maps(p_serves boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER COST 1 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid;result jsonb;
BEGIN
 IF p_serves IS NOT TRUE THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role IN ('hr_admin','super_admin','payroll_partner','performance_comp_partner')) THEN
  RETURN '{"none":true}'::jsonb;
 END IF;
 t:=app.current_tenant_id();
 WITH RECURSIVE
 grants AS MATERIALIZED (
  SELECT g.company_id,g.role IN ('hr_admin','super_admin','payroll_partner') AS p,g.role IN ('hr_admin','super_admin') AS a,
   g.role='performance_comp_partner' AS r
  FROM app.current_grants() g WHERE g.role IN ('hr_admin','super_admin','payroll_partner','performance_comp_partner')),
 scoped AS MATERIALIZED (SELECT DISTINCT g.company_id FROM grants g WHERE g.company_id IS NOT NULL),
 parents AS MATERIALIZED (SELECT c.id,app.company_org_parent_for_tenant(t,c.id) AS parent FROM public.company c WHERE c.tenant_id=t),
 -- Downwards from each granted company of the tenant: (ancestor, company) for every company whose walk reaches it.
 down(ancestor,id) AS (
  SELECT s.company_id,s.company_id FROM scoped s JOIN parents p ON p.id=s.company_id
  UNION
  SELECT d.ancestor,p.id FROM down d JOIN parents p ON p.parent=d.id
 ),
 -- A granted company answers true for itself even outside the tenant (the legacy functions compare it first).
 reach AS MATERIALIZED (SELECT d.ancestor,d.id FROM down d UNION SELECT s.company_id,s.company_id FROM scoped s)
 SELECT jsonb_build_object(
  'p',CASE WHEN EXISTS(SELECT 1 FROM grants g WHERE g.p AND g.company_id IS NULL) THEN '{"all":true}'::jsonb
           WHEN NOT EXISTS(SELECT 1 FROM grants g WHERE g.p) THEN '{"none":true}'::jsonb
           ELSE jsonb_build_object('ids',(SELECT coalesce(jsonb_object_agg(x.id::text,true),'{}'::jsonb)
            FROM (SELECT DISTINCT h.id FROM reach h JOIN grants g ON g.company_id=h.ancestor AND g.p) x)) END,
  'a',CASE WHEN EXISTS(SELECT 1 FROM grants g WHERE g.a AND g.company_id IS NULL) THEN '{"all":true}'::jsonb
           WHEN NOT EXISTS(SELECT 1 FROM grants g WHERE g.a) THEN '{"none":true}'::jsonb
           ELSE jsonb_build_object('ids',(SELECT coalesce(jsonb_object_agg(x.id::text,true),'{}'::jsonb)
            FROM (SELECT DISTINCT h.id FROM reach h JOIN grants g ON g.company_id=h.ancestor AND g.a) x)) END,
  'r',CASE WHEN EXISTS(SELECT 1 FROM grants g WHERE g.r AND g.company_id IS NULL) THEN '{"all":true}'::jsonb
           WHEN NOT EXISTS(SELECT 1 FROM grants g WHERE g.r) THEN '{"none":true}'::jsonb
           ELSE jsonb_build_object('ids',(SELECT coalesce(jsonb_object_agg(x.id::text,true),'{}'::jsonb)
            FROM (SELECT DISTINCT h.id FROM reach h JOIN grants g ON g.company_id=h.ancestor AND g.r) x)) END)
 INTO result;
 RETURN result;
END;
$$;
--> statement-breakpoint
-- can_admin_payroll_for(p_company) OR is_admin_for(p_company) OR has_role_for('performance_comp_partner', p_company)
-- from the maps. COST 300: the three calls it stands for. Not a definer, and without SET: a plain PL/pgSQL entry.
CREATE FUNCTION app.employment_admin_arm(p_company uuid,p_maps jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE COST 300 AS $$
DECLARE k text:=p_company::text;
BEGIN
 IF p_maps IS NULL THEN RETURN app.can_admin_payroll_for(p_company) OR app.can_admin_perfcomp_for(p_company); END IF;
 IF p_maps ? 'none' THEN RETURN false; END IF;
 RETURN coalesce((p_maps->'p') ? 'all' OR (p_maps->'p'->'ids') ? k,false)
     OR coalesce((p_maps->'a') ? 'all' OR (p_maps->'a'->'ids') ? k,false)
     OR coalesce((p_maps->'r') ? 'all' OR (p_maps->'r'->'ids') ? k,false);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.employment_admin_maps(boolean),app.employment_admin_arm(uuid,jsonb) FROM PUBLIC;
--> statement-breakpoint
-- employment_rls applies TO ai_hr_app only, so only that role evaluates the piece (the switch reader is already
-- granted to it).
GRANT EXECUTE ON FUNCTION app.employment_admin_maps(boolean),app.employment_admin_arm(uuid,jsonb) TO ai_hr_app;
--> statement-breakpoint
INSERT INTO public.payroll_read_access_control(step,mode) VALUES('employment_admin_companies','legacy');
--> statement-breakpoint
INSERT INTO public.payroll_read_access_fragment(table_name,policy_name,ordinal,step,legacy_text,restated_text,inputs) VALUES
 ('employment','employment_rls',1,NULL,$q$(voided_at IS NULL) AND (tenant_id = app.current_tenant_id()) AND CASE WHEN ((SELECT current_setting('app.bank_import_point_read'::text, true)) = 'on'::text) THEN CASE WHEN (app.is_admin_for(company_id) OR app.can_admin_payroll_for(company_id)) THEN true ELSE ((voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND ((id IN (SELECT unnest((SELECT app.visible_employment_ids())))) OR app.can_admin_payroll_for(company_id) OR app.can_admin_perfcomp_for(company_id)))) END ELSE ((voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND ((id IN (SELECT unnest((SELECT app.visible_employment_ids())))) OR $q$,NULL,NULL),
 ('employment','employment_rls',2,'employment_admin_companies',
  $q$app.can_admin_payroll_for(company_id) OR app.can_admin_perfcomp_for(company_id)$q$,
  $q$app.employment_admin_arm(company_id, (SELECT app.employment_admin_maps(app.payroll_read_access_on('employment_admin_companies'))))$q$,
  ARRAY['company_id']),
 ('employment','employment_rls',3,NULL,$q$))) END$q$,NULL,NULL);
--> statement-breakpoint
-- employment_rls must be installed exactly as its pieces say (legacy).
DO $employment_admin_companies_policy$
BEGIN
 IF NOT app.payroll_read_access_installed_as('employment','employment_rls',app.payroll_read_access_policy_text('employment','employment_rls',NULL)) THEN
  RAISE EXCEPTION 'Policy employment.employment_rls differs from the reviewed predecessor' USING ERRCODE='55000';
 END IF;
END;
$employment_admin_companies_policy$;
