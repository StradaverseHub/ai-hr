-- Board 0bf0b3f9 follow-up: the other row rules whose unscoped app.is_admin() arm let an HR administrator of ANY company
-- read (and write) rows of people or employments of the group's OTHER companies (owner, 22 December 2026: "Fix the other
-- nine access rules as one follow-up"; docs/adr/2026-12-22-admin-scope-followup.md, which holds the reliance analysis).
-- Applies after 10360 (it reads app.employed_person_ids(), and restates the WITH CHECK of the two rules 10360 scoped).
--
-- app.is_admin() (0016) is true for an hr_admin grant of any company. Each arm below becomes
--   (SELECT app.is_group_admin())   a group-wide HR administrator or a super administrator: every row, as today;
--   OR (SELECT app.is_admin()) AND  a company-scoped HR administrator, for rows of the companies they administer
--                                   (app.admin_company_ids(), read once per statement) and, for person rows, persons
--                                   with no employment (login-only persons and a hire's person before its employment;
--                                   app.employed_person_ids(), as 10360).
-- A person with employments in C1 and C2 stays visible to the C1 administrator, through the C1 employment.
--
-- SCOPED HERE (each guarded by the exact text it replaces; every other arm, the roles, the commands and the other
-- policies of each table stay as they are):
--   person-keyed, beside the visible-person set (0515 USING; WITH CHECK from 0480 / 0102 / 0137 / 0322 / 0168):
--     employee_dependent_rls, person_emergency_contact_rls, person_photo_rls: USING keeps the group administrator and the
--       employment-less persons; the scoped administrator's own people already pass app.visible_person_ids(), whose
--       administrator arm is app.visible_employment_ids()'s admin_company set (7240). WITH CHECK: the group administrator,
--       or the scoped administrator for a person employed in a company they administer or with no employment
--       (emergency contacts keep the employee's own is_self_person arm). Not the visible-person set: it holds managers'
--       teams, and managers never wrote these rows.
--     employee_tp3_rls, tp1_relief_rls: as above, except the company set is app.payroll_admin_company_ids() (8210; for an
--       HR administrator it holds every company they administer, plus the companies where they are a Payroll partner),
--       so a person who is HR administrator of C1 and Payroll partner of C2 keeps reading and writing C2's TP1/TP3 rows
--       for C2's payroll, as today. A Payroll partner who is not an HR administrator anywhere is unchanged (no arm today;
--       reported to the owner). tp1_relief's WITH CHECK was app.can_see_person(person_id) (per row): it becomes the
--       same text as its USING (self and the visible-person set as before, the administrator arm scoped).
--   employment-keyed:
--     overtime_assignment_employment_read (0558, SELECT): the bare administrator arm becomes the group administrator; the
--       scoped administrator's own companies' employments already pass app.visible_employment_ids(); the payroll arm stays.
--     payroll_employee_result_history_rls (0173) and pii_key_rls (0073), administrator-only, USING and WITH CHECK: the
--       group administrator, or the scoped administrator for an employment (employment_id / subject_employment_id) of a
--       company they administer.
--   WITH CHECK of the two rules 10360 scoped (USING untouched):
--     person_rls (0099): the group administrator, the scoped administrator for a person of their companies or with no
--       employment (a hire's person row passes before its employment exists), or the person themselves.
--     employee_statutory_my_rls (0492): the group administrator, or the scoped administrator for a person of their
--       companies or with no employment. Its old app.can_see_person conjunct (true for every administrator) goes.
--
-- NOT CHANGED: domain_event_read. ADR-0182 (Phase 1, 7360) kept the shared event rule because about fifteen features
-- (delete-safety, repeat-submit receipts, payroll audit, AI Centre, last sign-in) and every INSERT ... RETURNING of an event
-- with no subject read it as the caller; narrowing it is its own owner-approved Phase 2. Reported as an owner decision.
--
-- Read cost (ADR 0181, SCALE-AND-RELEASE-RULES): no per-row authority call is added; two per-row app.can_see_person calls
-- leave WITH CHECK clauses. The new pieces are InitPlans, one hashed sub-plan, and a correlated EXISTS on employment for
-- the scoped administrator only; test/admin-scope-followup-10380-timing.test.ts times old and new text on the
-- 71-company / 1,000-employment fixture.
-- Rollback: restore each replaced text (listed in the guard below) with ALTER POLICY. Applies as the restricted owner
-- (the owner of every table, policy and function named here).
DO $admin_scope_10380_predecessor$
DECLARE r record;installed_q text;installed_c text;expected_q text;expected_c text;rel regclass;
BEGIN
 IF to_regprocedure('app.employed_person_ids()') IS NULL OR to_regprocedure('app.admin_company_ids()') IS NULL
  OR to_regprocedure('app.payroll_admin_company_ids()') IS NULL OR to_regprocedure('app.is_group_admin()') IS NULL THEN
  RAISE EXCEPTION '10380 needs app.employed_person_ids (10360), app.admin_company_ids (7360), app.payroll_admin_company_ids (8210) and app.is_group_admin (0016)' USING ERRCODE='55000';
 END IF;
 FOR r IN SELECT * FROM (VALUES
  ('employee_tp3','employee_tp3_rls','ALL',
   $q$((tenant_id = app.current_tenant_id()) AND ((SELECT app.is_admin()) OR (person_id = ANY ((SELECT app.visible_person_ids())::uuid[]))))$q$,
   $q$"tenant_id" = app.current_tenant_id() AND app.is_admin()$q$),
  ('tp1_relief','tp1_relief_rls','ALL',
   $q$((tenant_id = app.current_tenant_id()) AND ((SELECT app.is_admin()) OR (person_id = ANY ((SELECT app.visible_person_ids())::uuid[]))))$q$,
   $q$tenant_id = app.current_tenant_id() AND app.can_see_person(person_id)$q$),
  ('employee_dependent','employee_dependent_rls','ALL',
   $q$((tenant_id = app.current_tenant_id()) AND ((SELECT app.is_admin()) OR (person_id = ANY ((SELECT app.visible_person_ids())::uuid[]))))$q$,
   $q$tenant_id = app.current_tenant_id() AND app.is_admin()$q$),
  ('person_emergency_contact','person_emergency_contact_rls','ALL',
   $q$((tenant_id = app.current_tenant_id()) AND ((SELECT app.is_admin()) OR (person_id = ANY ((SELECT app.visible_person_ids())::uuid[]))))$q$,
   $q$tenant_id = app.current_tenant_id() AND (app.is_admin() OR app.is_self_person(person_id))$q$),
  ('person_photo','person_photo_rls','ALL',
   $q$((tenant_id = app.current_tenant_id()) AND ((SELECT app.is_admin()) OR (person_id = ANY ((SELECT app.visible_person_ids())::uuid[]))))$q$,
   $q$tenant_id = app.current_tenant_id() AND app.is_admin()$q$),
  ('overtime_pattern_assignment_employment','overtime_assignment_employment_read','SELECT',
   $q$tenant_id=app.current_tenant_id() AND(app.is_admin() OR employment_id=ANY((SELECT app.visible_employment_ids())::uuid[]) OR app.can_admin_payroll_employment(employment_id))$q$,
   NULL),
  ('payroll_employee_result_history','payroll_employee_result_history_rls','ALL',
   $q$tenant_id = app.current_tenant_id() AND app.is_admin()$q$,
   $q$tenant_id = app.current_tenant_id() AND app.is_admin()$q$),
  ('pii_key','pii_key_rls','ALL',
   $q$tenant_id = app.current_tenant_id() AND app.is_admin()$q$,
   $q$tenant_id = app.current_tenant_id() AND app.is_admin()$q$),
  -- person_rls and employee_statutory_my_rls: WITH CHECK only (their USING is 10360's, guarded there and left as is).
  ('person','person_rls','ALL',NULL,
   $q$tenant_id = app.current_tenant_id() AND (app.is_admin() OR app.is_self_person(id))$q$),
  ('employee_statutory_my','employee_statutory_my_rls','ALL',NULL,
   $q$tenant_id = app.current_tenant_id() AND app.is_admin() AND app.can_see_person(person_id)$q$)
 ) v(tbl,pol,cmd,old_using,old_check) LOOP
  rel:=format('public.%I',r.tbl)::regclass;
  SELECT pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid) INTO installed_q,installed_c
   FROM pg_policy p WHERE p.polrelid=rel AND p.polname=r.pol AND p.polcmd=CASE r.cmd WHEN 'ALL' THEN '*' ELSE 'r' END::"char";
  IF NOT FOUND THEN
   RAISE EXCEPTION 'Policy %.% (%) not found; review before restating it',r.tbl,r.pol,r.cmd USING ERRCODE='55000';
  END IF;
  EXECUTE format('CREATE POLICY admin_scope_10380_guard ON %s FOR %s%s%s',rel,r.cmd,
   CASE WHEN r.old_using IS NULL THEN '' ELSE format(' USING (%s)',r.old_using) END,
   CASE WHEN r.old_check IS NULL THEN '' ELSE format(' WITH CHECK (%s)',r.old_check) END);
  SELECT pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid) INTO expected_q,expected_c
   FROM pg_policy p WHERE p.polrelid=rel AND p.polname='admin_scope_10380_guard';
  EXECUTE format('DROP POLICY admin_scope_10380_guard ON %s',rel);
  IF (r.old_using IS NOT NULL AND installed_q IS DISTINCT FROM expected_q) OR installed_c IS DISTINCT FROM expected_c THEN
   RAISE EXCEPTION 'Policy %.% differs from its reviewed text; review before restating it',r.tbl,r.pol USING ERRCODE='55000';
  END IF;
 END LOOP;
END;
$admin_scope_10380_predecessor$;
--> statement-breakpoint
-- The rules apply TO PUBLIC, so their readers are evaluated under every role holding a privilege on each table (and the
-- owner where row security is forced), as 10360 grants its readers. Functions read by USING go to every such role;
-- functions read only by WITH CHECK go to the roles that may INSERT or UPDATE the table. A role granted one of these tables
-- later needs these grants too; without them the rule fails closed (permission denied), never open. app.is_admin() and
-- app.is_group_admin() (0016) were never revoked from PUBLIC.
DO $admin_scope_10380_grants$
DECLARE fn regprocedure;tabs regclass[];writers boolean;r record;
BEGIN
 FOR fn,tabs,writers IN VALUES
  ('app.employed_person_ids()'::regprocedure,ARRAY['public.employee_tp3'::regclass,'public.tp1_relief'::regclass,'public.employee_dependent'::regclass,
   'public.person_emergency_contact'::regclass,'public.person_photo'::regclass],false),
  ('app.payroll_admin_company_ids()'::regprocedure,ARRAY['public.employee_tp3'::regclass,'public.tp1_relief'::regclass],false),
  ('app.admin_company_ids()'::regprocedure,ARRAY['public.payroll_employee_result_history'::regclass,'public.pii_key'::regclass],false),
  ('app.admin_company_ids()'::regprocedure,ARRAY['public.employee_dependent'::regclass,'public.person_emergency_contact'::regclass,'public.person_photo'::regclass,
   'public.person'::regclass,'public.employee_statutory_my'::regclass],true) LOOP
  FOR r IN
   SELECT DISTINCT g.grantee FROM (
    SELECT a.grantee FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
     WHERE c.oid = ANY (tabs) AND (a.grantee<>c.relowner OR c.relforcerowsecurity) AND (NOT writers OR a.privilege_type IN ('INSERT','UPDATE'))
    UNION ALL
    SELECT a.grantee FROM pg_catalog.pg_class c JOIN pg_catalog.pg_attribute att ON att.attrelid=c.oid AND att.attacl IS NOT NULL
     CROSS JOIN LATERAL pg_catalog.aclexplode(att.attacl) a
     WHERE c.oid = ANY (tabs) AND (a.grantee<>c.relowner OR c.relforcerowsecurity) AND (NOT writers OR a.privilege_type IN ('INSERT','UPDATE'))
    UNION ALL
    SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = ANY (tabs) AND c.relforcerowsecurity
   ) g WHERE g.grantee<>0 ORDER BY 1
  LOOP
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',fn,pg_catalog.pg_get_userbyid(r.grantee));
  END LOOP;
 END LOOP;
END;
$admin_scope_10380_grants$;
--> statement-breakpoint
ALTER POLICY employee_tp3_rls ON public.employee_tp3
 USING (tenant_id = app.current_tenant_id() AND (((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM employment e WHERE e.person_id = employee_tp3.person_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])) OR NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids()))))))) OR person_id = ANY ((SELECT app.visible_person_ids())::uuid[])))
 WITH CHECK (tenant_id = app.current_tenant_id() AND ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM employment e WHERE e.person_id = employee_tp3.person_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])) OR NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids())))))))));
--> statement-breakpoint
ALTER POLICY tp1_relief_rls ON public.tp1_relief
 USING (tenant_id = app.current_tenant_id() AND (((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM employment e WHERE e.person_id = tp1_relief.person_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])) OR NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids()))))))) OR person_id = ANY ((SELECT app.visible_person_ids())::uuid[])))
 WITH CHECK (tenant_id = app.current_tenant_id() AND (((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM employment e WHERE e.person_id = tp1_relief.person_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])) OR NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids()))))))) OR person_id = ANY ((SELECT app.visible_person_ids())::uuid[])));
--> statement-breakpoint
ALTER POLICY employee_dependent_rls ON public.employee_dependent
 USING (tenant_id = app.current_tenant_id() AND (((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids())))))) OR person_id = ANY ((SELECT app.visible_person_ids())::uuid[])))
 WITH CHECK (tenant_id = app.current_tenant_id() AND ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM employment e WHERE e.person_id = employee_dependent.person_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids())))))))));
--> statement-breakpoint
ALTER POLICY person_emergency_contact_rls ON public.person_emergency_contact
 USING (tenant_id = app.current_tenant_id() AND (((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids())))))) OR person_id = ANY ((SELECT app.visible_person_ids())::uuid[])))
 WITH CHECK (tenant_id = app.current_tenant_id() AND (((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM employment e WHERE e.person_id = person_emergency_contact.person_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids()))))))) OR app.is_self_person(person_id)));
--> statement-breakpoint
ALTER POLICY person_photo_rls ON public.person_photo
 USING (tenant_id = app.current_tenant_id() AND (((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids())))))) OR person_id = ANY ((SELECT app.visible_person_ids())::uuid[])))
 WITH CHECK (tenant_id = app.current_tenant_id() AND ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM employment e WHERE e.person_id = person_photo.person_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids())))))))));
--> statement-breakpoint
ALTER POLICY overtime_assignment_employment_read ON public.overtime_pattern_assignment_employment
 USING (tenant_id=app.current_tenant_id() AND((SELECT app.is_group_admin()) OR employment_id=ANY((SELECT app.visible_employment_ids())::uuid[]) OR app.can_admin_payroll_employment(employment_id)));
--> statement-breakpoint
ALTER POLICY payroll_employee_result_history_rls ON public.payroll_employee_result_history
 USING (tenant_id = app.current_tenant_id() AND ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND EXISTS (SELECT 1 FROM employment e WHERE e.id = payroll_employee_result_history.employment_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))))
 WITH CHECK (tenant_id = app.current_tenant_id() AND ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND EXISTS (SELECT 1 FROM employment e WHERE e.id = payroll_employee_result_history.employment_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))));
--> statement-breakpoint
ALTER POLICY pii_key_rls ON public.pii_key
 USING (tenant_id = app.current_tenant_id() AND ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND EXISTS (SELECT 1 FROM employment e WHERE e.id = pii_key.subject_employment_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))))
 WITH CHECK (tenant_id = app.current_tenant_id() AND ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND EXISTS (SELECT 1 FROM employment e WHERE e.id = pii_key.subject_employment_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))));
--> statement-breakpoint
ALTER POLICY person_rls ON public.person
 WITH CHECK (tenant_id = app.current_tenant_id() AND (((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM employment e WHERE e.person_id = person.id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (id IN (SELECT unnest((SELECT app.employed_person_ids()))))))) OR app.is_self_person(id)));
--> statement-breakpoint
ALTER POLICY employee_statutory_my_rls ON public.employee_statutory_my
 WITH CHECK (tenant_id = app.current_tenant_id() AND ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (EXISTS (SELECT 1 FROM employment e WHERE e.person_id = employee_statutory_my.person_id AND e.tenant_id = app.current_tenant_id() AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])) OR NOT (person_id IN (SELECT unnest((SELECT app.employed_person_ids())))))))));
