-- ADR 0181 Release B fix D (owner "Yes, after Release B", 1 December 2026), the person_rls step after fix C (7760): person_rls's administration arm asked once per statement
-- instead of once per employment row, as its own step of the 7460 read switch ('person_admin_companies'), so an
-- installation adopts it only when an operator runs app.payroll_read_access_set_mode('person_admin_companies',
-- 'precomputed') under its own owner go. Installed inert: no policy changes here. Independent of 7760's step: either
-- may be on without the other.
--
-- Why: for a reader who is not an administrator anywhere ((SELECT app.is_admin()) false: a Payroll or performance and
-- compensation partner, a manager, an employee, an agent), every person row outside app.visible_person_ids() runs
--   EXISTS (SELECT 1 FROM employment e WHERE e.person_id = person.id AND e.tenant_id = app.current_tenant_id()
--           AND (app.can_admin_payroll_for(e.company_id) OR app.can_admin_perfcomp_for(e.company_id)))
-- and the last term is the same per-row grant walk 7760 replaces in employment_rls: three cost-100 calls for each
-- employment of each person, each walking the session's grants and the company tree per company-scoped grant.
--
-- The restated piece keeps the EXISTS and its join exactly and replaces only that term by
--   app.person_admin_arm(e.company_id, (SELECT app.employment_admin_maps(app.payroll_read_access_on('person_admin_companies'))))
-- reusing 7760's complete per-statement maps (NULL maps, the step not serving the tenant, call the legacy pair). The
-- maps answer for any company exactly as can_admin_payroll_for OR can_admin_perfcomp_for does (7760's header and
-- test/employment-admin-companies.test.ts); 7760's predecessor guard pins the functions they re-derive.
--
-- Left legacy on purpose: the administrator and visible-person arms, WITH CHECK, and every other policy.
--
-- Planner view (the 7240/7245 lesson: person_rls's cost reorders the History joins). The EXISTS is a correlated
-- sub-plan whose selectivity the planner fixes at 0.5 whatever its body, so person row estimates cannot move; its cost
-- per person row can, and the planner charges it for every reader (the OR's terms are costed even where the
-- administrator arm answers first). The sub-plan's new InitPlan (the switch reader and the COST 1 maps) is charged on
-- every person row although it runs once a statement, so the arm's COST is set to keep the sub-plan's per-row cost where
-- the legacy pair puts it: see app.person_admin_arm. test/person-admin-companies.test.ts holds the plan trees, sub-plans
-- included, and their estimates equal for every actor with 7760 legacy and precomputed, and
-- test/payroll-read-policy-timing.test.ts the Transaction View History plans and timings at scale.
DO $person_admin_companies_predecessor$
DECLARE r record;
BEGIN
 IF to_regclass('public.payroll_read_access_control') IS NULL THEN
  RAISE EXCEPTION 'The 7460 read switch is missing' USING ERRCODE='55000';
 END IF;
 -- 7760's maps and arm, which this step reuses and mirrors, as reviewed.
 FOR r IN SELECT * FROM (VALUES
  ('app.employment_admin_maps(boolean)','00567eff4fcafa587c2891c6bfde4840'),
  ('app.employment_admin_arm(uuid,jsonb)','da6281b30e779d0fe7a61f3966d0537d')) v(fn,body) LOOP
  IF to_regprocedure(r.fn) IS NULL OR (SELECT md5(x.prosrc) FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn)) IS DISTINCT FROM r.body THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before restating it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM public.payroll_read_access_control WHERE step='employment_admin_companies') THEN
  RAISE EXCEPTION 'Read switch step employment_admin_companies (7760) is missing' USING ERRCODE='55000';
 END IF;
 IF EXISTS(SELECT 1 FROM public.payroll_read_access_control WHERE step='person_admin_companies')
  OR EXISTS(SELECT 1 FROM public.payroll_read_access_fragment WHERE table_name='person') THEN
  RAISE EXCEPTION 'Read switch step person_admin_companies already exists' USING ERRCODE='55000';
 END IF;
 IF (SELECT regexp_replace(pg_get_expr(p.polwithcheck,p.polrelid),'\s+','','g') FROM pg_policy p WHERE p.polrelid='public.person'::regclass AND p.polname='person_rls')
  IS DISTINCT FROM '((tenant_id=app.current_tenant_id())AND(app.is_admin()ORapp.is_self_person(id)))' THEN
  RAISE EXCEPTION 'Person policy check differs from the reviewed predecessor' USING ERRCODE='55000';
 END IF;
END;
$person_admin_companies_predecessor$;
--> statement-breakpoint
-- can_admin_payroll_for(p_company) OR can_admin_perfcomp_for(p_company) from 7760's maps; the body is
-- app.employment_admin_arm's. Its own function only for its COST: the legacy pair's three cost-100 calls less the
-- sub-plan InitPlan charged per person row (see the planner note above). Not a definer, and without SET.
CREATE FUNCTION app.person_admin_arm(p_company uuid,p_maps jsonb) RETURNS boolean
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
REVOKE ALL ON FUNCTION app.person_admin_arm(uuid,jsonb) FROM PUBLIC;
--> statement-breakpoint
-- person_rls applies TO PUBLIC, so its readers are evaluated under every role holding a privilege on person (and the
-- owner where row security is forced), as 7240 grants its policy readers: the arm, the maps and the switch reader are
-- executable by exactly those roles. A role granted person later needs these grants too; without them the restated
-- policy fails closed (permission denied), never open.
DO $person_admin_companies_grants$
DECLARE fn regprocedure;r record;
BEGIN
 FOREACH fn IN ARRAY ARRAY['app.person_admin_arm(uuid,jsonb)','app.employment_admin_maps(boolean)','app.payroll_read_access_on(text)']::regprocedure[] LOOP
  FOR r IN
   SELECT DISTINCT g.grantee,pg_catalog.pg_get_userbyid(g.grantee) FROM (
    SELECT a.grantee FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
     WHERE c.oid='public.person'::regclass AND (a.grantee<>c.relowner OR c.relforcerowsecurity)
    UNION ALL
    SELECT a.grantee FROM pg_catalog.pg_class c JOIN pg_catalog.pg_attribute att ON att.attrelid=c.oid AND att.attacl IS NOT NULL
     CROSS JOIN LATERAL pg_catalog.aclexplode(att.attacl) a
     WHERE c.oid='public.person'::regclass AND (a.grantee<>c.relowner OR c.relforcerowsecurity)
    UNION ALL
    SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.person'::regclass AND c.relforcerowsecurity
   ) g WHERE g.grantee<>0 ORDER BY pg_catalog.pg_get_userbyid(g.grantee)
  LOOP
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',fn,pg_catalog.pg_get_userbyid(r.grantee));
  END LOOP;
 END LOOP;
END;
$person_admin_companies_grants$;
--> statement-breakpoint
INSERT INTO public.payroll_read_access_control(step,mode) VALUES('person_admin_companies','legacy');
--> statement-breakpoint
INSERT INTO public.payroll_read_access_fragment(table_name,policy_name,ordinal,step,legacy_text,restated_text,inputs) VALUES
 ('person','person_rls',1,NULL,$q$(voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND (((SELECT app.is_admin()) OR (id = ANY ((SELECT app.visible_person_ids())::uuid[]))) OR $q$,NULL,NULL),
 ('person','person_rls',2,'person_admin_companies',
  $q$(EXISTS ( SELECT 1 FROM employment e WHERE ((e.person_id = person.id) AND (e.tenant_id = app.current_tenant_id()) AND (app.can_admin_payroll_for(e.company_id) OR app.can_admin_perfcomp_for(e.company_id)))))$q$,
  $q$(EXISTS ( SELECT 1 FROM employment e WHERE ((e.person_id = person.id) AND (e.tenant_id = app.current_tenant_id()) AND app.person_admin_arm(e.company_id, (SELECT app.employment_admin_maps(app.payroll_read_access_on('person_admin_companies')))))))$q$,
  ARRAY['id']),
 ('person','person_rls',3,NULL,$q$))$q$,NULL,NULL);
--> statement-breakpoint
-- person_rls must be installed exactly as its pieces say (legacy).
DO $person_admin_companies_policy$
BEGIN
 IF NOT app.payroll_read_access_installed_as('person','person_rls',app.payroll_read_access_policy_text('person','person_rls',NULL)) THEN
  RAISE EXCEPTION 'Policy person.person_rls differs from the reviewed predecessor' USING ERRCODE='55000';
 END IF;
END;
$person_admin_companies_policy$;
