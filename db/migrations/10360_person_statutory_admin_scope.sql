-- Board 0bf0b3f9 (Employee role: data visibility across HR modules), D3: the leak the own-data sweep found, fixed before
-- release (owner "Fix the leak", 21 December 2026; docs/adr/2026-12-21-employee-data-access-panel.md).
--
-- THE LEAK. person_rls (7245 text, its pieces in 7910) and employee_statutory_my_rls (0492) both admit a reader for whom
-- app.is_admin() is true. app.is_admin() (0016) is true for an hr_admin grant of ANY company, so an HR administrator
-- scoped to company C1 read the person row and the statutory row (IC/passport, EPF, SOCSO, tax and bank numbers) of an
-- employee of company C2 in the same group. 0492 scoped the payroll arm of the statutory rule and kept this one.
--
-- THE FIX. Only that arm changes, in both rules; every other arm, WITH CHECK, the roles and the commands stay as they are.
--   (SELECT app.is_group_admin())   a group-wide HR administrator or a super administrator: every row, as today
--                                   (is_admin_for answers true for every company for exactly these grants).
--   OR (SELECT app.is_admin()) AND  a company-scoped HR administrator:
--     person:     the persons with an employment in a company they administer already pass the next arm,
--                 app.visible_person_ids() (its admin arm is app.visible_employment_ids()'s admin_company set), so
--                 this arm adds only the persons with NO employment in the tenant (below);
--     statutory:  an employment of the person in a company they administer (app.admin_company_ids(), the
--                 is_admin_for set read once per statement), or a person with no employment (below).
-- A person with employments in C1 and C2 stays visible to the C1 administrator, through the C1 employment.
--
-- PERSONS WITH NO EMPLOYMENT stay visible to every HR administrator of the tenant, as today. They are login-only persons
-- (0612: a login belongs to a person, an employment is optional) and a hire's person between its INSERT and its
-- employment's (core/org.ts hireEmployee inserts person ... RETURNING before the employment; a RETURNING row must pass
-- the SELECT rule). They belong to no company, so no company scope can name them. The test is "not in the set of persons
-- that have an employment", read once per statement by app.employed_person_ids() (a definer, so another company's
-- employment, which employment_rls hides from the caller, still counts). It is phrased as NOT IN so that a row the
-- current statement is inserting, absent from the statement's snapshot, passes (the 0515 lesson). It is reached only by
-- a company-scoped HR administrator, after the InitPlans for is_group_admin and is_admin; nobody else builds the set.
--
-- Read cost (ADR 0181, SCALE-AND-RELEASE-RULES): no per-row function with a row column is added. The new pieces are
-- InitPlans and one hashed sub-plan per statement; test/person-statutory-admin-scope-10360-timing.test.ts times old and
-- new text with EXPLAIN ANALYZE on the 71-company scale fixture.
--
-- person_rls is assembled from the 7460 read switch's pieces (7910: piece 1 constant, piece 2 the person_admin_companies
-- step, piece 3 constant). This migration rewrites piece 1's text and re-installs the policy from the pieces under the
-- installation's current modes, so it applies whether that step is legacy or precomputed, and the switch keeps working.
-- Each policy is guarded by the exact text it replaces. Rollback: put both texts back (piece 1's legacy_text and the 0492
-- statutory text) and re-install person_rls from its pieces. Applies as the restricted owner (the owner of both tables, their
-- policies, the read switch's pieces and the functions).
DO $person_statutory_admin_scope_predecessor$
DECLARE installed text;expected text;
BEGIN
 IF (SELECT f.legacy_text FROM public.payroll_read_access_fragment f WHERE f.table_name='person' AND f.policy_name='person_rls' AND f.ordinal=1 AND f.step IS NULL)
  IS DISTINCT FROM $q$(voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND (((SELECT app.is_admin()) OR (id = ANY ((SELECT app.visible_person_ids())::uuid[]))) OR $q$ THEN
  RAISE EXCEPTION 'person_rls piece 1 differs from the 7910 text; review before restating it' USING ERRCODE='55000';
 END IF;
 IF (SELECT count(*) FROM public.payroll_read_access_fragment f WHERE f.table_name='person' AND f.policy_name='person_rls')<>3 THEN
  RAISE EXCEPTION 'person_rls pieces differ from 7910; review before restating it' USING ERRCODE='55000';
 END IF;
 IF NOT app.payroll_read_access_installed_as('person','person_rls',app.payroll_read_access_policy_text('person','person_rls',NULL)) THEN
  RAISE EXCEPTION 'Policy person.person_rls differs from its recorded pieces' USING ERRCODE='55000';
 END IF;
 SELECT pg_get_expr(p.polqual,p.polrelid) INTO installed FROM pg_policy p WHERE p.polrelid='public.employee_statutory_my'::regclass AND p.polname='employee_statutory_my_rls';
 CREATE POLICY person_statutory_admin_scope_guard ON public.employee_statutory_my FOR SELECT TO ai_hr_app USING (
  tenant_id = app.current_tenant_id() AND (
   app.is_admin()
   OR app.is_self_person(person_id)
   OR EXISTS (
    SELECT 1 FROM employment e
    WHERE e.person_id = employee_statutory_my.person_id AND app.can_admin_payroll_for(e.company_id)
   )
  )
 );
 SELECT pg_get_expr(p.polqual,p.polrelid) INTO expected FROM pg_policy p WHERE p.polrelid='public.employee_statutory_my'::regclass AND p.polname='person_statutory_admin_scope_guard';
 DROP POLICY person_statutory_admin_scope_guard ON public.employee_statutory_my;
 IF installed IS NULL OR installed IS DISTINCT FROM expected THEN
  RAISE EXCEPTION 'employee_statutory_my_rls differs from the 0492 text; review before restating it' USING ERRCODE='55000';
 END IF;
 IF to_regprocedure('app.employed_person_ids()') IS NOT NULL THEN
  RAISE EXCEPTION 'app.employed_person_ids() already exists' USING ERRCODE='55000';
 END IF;
 IF to_regprocedure('app.actor_display_names(uuid[])') IS NOT NULL THEN
  RAISE EXCEPTION 'app.actor_display_names(uuid[]) already exists' USING ERRCODE='55000';
 END IF;
END;
$person_statutory_admin_scope_predecessor$;
--> statement-breakpoint
-- The persons of the current tenant that have an employment (any status: current, terminated or voided), once per
-- statement. A definer so that an employment the caller cannot see still counts. Answers ids only.
CREATE FUNCTION app.employed_person_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(DISTINCT e.person_id),'{}'::uuid[]) FROM public.employment e WHERE e.tenant_id=app.current_tenant_id()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.employed_person_ids() FROM PUBLIC;
--> statement-breakpoint
-- Both rules apply TO PUBLIC, so their readers are evaluated under every role holding a privilege on either table (and
-- the owner where row security is forced), as 7910 grants its readers. A role granted either table later needs these
-- grants too; without them the rule fails closed (permission denied), never open. app.is_admin() and app.is_group_admin()
-- (0016) were never revoked from PUBLIC, so every such role can already execute them.
DO $person_statutory_admin_scope_grants$
DECLARE fn regprocedure;tabs regclass[];r record;
BEGIN
 -- employed_person_ids() is read by both rules; admin_company_ids() only by the statutory rule (7360 already granted it
 -- to that table's readers' role ai_hr_app), so no other role gains it.
 FOR fn,tabs IN VALUES ('app.employed_person_ids()'::regprocedure,ARRAY['public.person'::regclass,'public.employee_statutory_my'::regclass]),
  ('app.admin_company_ids()'::regprocedure,ARRAY['public.employee_statutory_my'::regclass]) LOOP
  FOR r IN
   SELECT DISTINCT g.grantee FROM (
    SELECT a.grantee FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
     WHERE c.oid = ANY (tabs) AND (a.grantee<>c.relowner OR c.relforcerowsecurity)
    UNION ALL
    SELECT a.grantee FROM pg_catalog.pg_class c JOIN pg_catalog.pg_attribute att ON att.attrelid=c.oid AND att.attacl IS NOT NULL
     CROSS JOIN LATERAL pg_catalog.aclexplode(att.attacl) a
     WHERE c.oid = ANY (tabs) AND (a.grantee<>c.relowner OR c.relforcerowsecurity)
    UNION ALL
    SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = ANY (tabs) AND c.relforcerowsecurity
   ) g WHERE g.grantee<>0 ORDER BY 1
  LOOP
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',fn,pg_catalog.pg_get_userbyid(r.grantee));
  END LOOP;
 END LOOP;
END;
$person_statutory_admin_scope_grants$;
--> statement-breakpoint
UPDATE public.payroll_read_access_fragment SET legacy_text=$q$(voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND ((((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (NOT (id IN (SELECT unnest((SELECT app.employed_person_ids()))))))) OR (id = ANY ((SELECT app.visible_person_ids())::uuid[]))) OR $q$
 WHERE table_name='person' AND policy_name='person_rls' AND ordinal=1 AND step IS NULL;
--> statement-breakpoint
DO $person_statutory_admin_scope_person$
BEGIN
 EXECUTE format('ALTER POLICY person_rls ON public.person USING (%s)',app.payroll_read_access_policy_text('person','person_rls',NULL));
 IF NOT app.payroll_read_access_installed_as('person','person_rls',app.payroll_read_access_policy_text('person','person_rls',NULL)) THEN
  RAISE EXCEPTION 'person_rls was not installed as its pieces say' USING ERRCODE='55000';
 END IF;
END;
$person_statutory_admin_scope_person$;
--> statement-breakpoint
ALTER POLICY employee_statutory_my_rls ON public.employee_statutory_my USING (
 tenant_id = app.current_tenant_id() AND (
  (
   (SELECT app.is_group_admin())
   OR (
    (SELECT app.is_admin())
    AND (
     EXISTS (
      SELECT 1 FROM employment e
      WHERE e.person_id = employee_statutory_my.person_id AND e.tenant_id = app.current_tenant_id()
       AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])
     )
     OR NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids()))))
    )
   )
  )
  OR app.is_self_person(person_id)
  OR EXISTS (
   SELECT 1 FROM employment e
   WHERE e.person_id = employee_statutory_my.person_id AND app.can_admin_payroll_for(e.company_id)
  )
 )
);
--> statement-breakpoint
-- WHO DID THIS (owner 22 December 2026, option A "Show name only"). History screens name the login that acted by
-- joining app_user to person under the reader's row security. With the scoping above, a company-scoped administrator no
-- longer sees the person row of an actor outside their companies (often a group administrator employed in the root
-- company), so those screens showed a raw id or a blank. app.actor_display_names maps login ids to the person's current
-- full name and nothing else (no email, IC, code or employment), within the caller's tenant, for a signed-in caller. It
-- grants no row: the screens keep their own authorization and decide which history rows, and so which actor ids, a
-- reader sees; this only names those ids. Voided persons stay unnamed, as person_rls hides them from everyone. Input is
-- bounded to one page (2,000 distinct ids, lib/pagination.ts ALL_ROW_CEILING); more is refused. One set-based statement.
CREATE FUNCTION app.actor_display_names(p_user_ids uuid[]) RETURNS TABLE(id uuid, full_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF coalesce(cardinality(p_user_ids),0)>2000 THEN
  RAISE EXCEPTION 'Too many actors to name at once' USING ERRCODE='54000';
 END IF;
 RETURN QUERY
  SELECT u.id,p.full_name::text FROM public.app_user u JOIN public.person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id
  WHERE u.id=ANY(p_user_ids) AND u.tenant_id=app.current_tenant_id() AND p.voided_at IS NULL
   AND app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.actor_display_names(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.actor_display_names(uuid[]) TO ai_hr_app;
