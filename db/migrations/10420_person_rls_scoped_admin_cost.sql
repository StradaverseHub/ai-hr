-- Board 0bf0b3f9 follow-up: person_rls's read cost for a company-scoped HR administrator, with the rule's meaning unchanged.
--
-- THE COST. 10360 scoped person_rls's administrator arm. Before it, (SELECT app.is_admin()) admitted every row of an HR
-- administrator at once. Since 10360 a company-scoped administrator's row that is not admitted by the employment-less arm
-- goes on to the remaining arms, per row:
--   id = ANY ((SELECT app.visible_person_ids())::uuid[])    a linear walk of an array of every person of their companies;
--   EXISTS (SELECT 1 FROM employment e WHERE e.person_id = person.id AND ...)   a correlated sub-plan: an employment
--                                                            lookup and the 7910 step's administration term per row.
-- A person row the administrator may not see runs both. Under stale statistics the planner nested-looped person per
-- employment, and row security is applied before the join's filter, so every person of the tenant was tested once per
-- employment: on the batch26 gate (22 December 2026, test/workforce-employment-access-set.test.ts) 1,946 rescans and
-- 2.0 M rows, 16,001 ms against 645.8 ms under the pre-10360 text. PR 639 worked around it in one reader only.
--
-- THE RESTATEMENT. Same rows for every reader; only the evaluation order and the form of two arms change.
--   (SELECT app.is_group_admin())                                     every row, as before.
--   OR (SELECT app.is_admin()) AND (                                  an HR administrator who is not group-wide: decided
--        NOT (id IN employed persons)                                 here, by up to three hashed sets each built once
--        OR id IN (SELECT unnest(visible persons))                    per statement, and never by the arms below.
--        OR id IN (SELECT e.person_id FROM employment e WHERE <the 7910 step's administration term>))
--   OR (NOT (SELECT app.is_admin())) AND (                            everybody else: the 10360 arms, text and plan
--        id = ANY (visible persons) OR EXISTS (<the 7910 step's piece, unchanged>))      shape unchanged.
-- Why this is the same rule:
--   * app.is_admin() is EXISTS(...) (0016), never NULL, so exactly one of the last two branches applies to a reader that
--     is not group-wide, and that branch holds exactly 10360's arms for that reader.
--   * id IN (SELECT unnest(a)) and id = ANY (a): true exactly when id is an element; otherwise false, or NULL when the
--     set has a NULL (visible_person_ids drops NULLs). person.id is the primary key, never NULL. Row security admits
--     only a true USING, so false and NULL both refuse.
--   * id IN (SELECT e.person_id FROM employment e WHERE T(e)) and EXISTS (SELECT 1 FROM employment e WHERE
--     e.person_id = person.id AND T(e)): T reads no column of person, and the sub-query reads employment under the same
--     reader's employment_rls in both forms, so both are true exactly when such an employment exists. The IN form is
--     uncorrelated, so PostgreSQL hashes it once per statement instead of probing employment per person row. It runs only
--     for an HR administrator whose row the two cheaper sets did not admit; nobody else builds it.
-- test/person-rls-scoped-admin-cost-10420.test.ts compares old and new text row for row for every persona (group, one
-- company, several companies, a company administrator who is also a Payroll partner elsewhere, a manager, a Payroll
-- partner, an employee, a login-only person, a person employed in two companies) with the 7910 step in both modes, and
-- times both texts with EXPLAIN ANALYZE at 3,100 employments under stale (reltuples = -1) and analyzed statistics.
--
-- Read-switch pieces (7460, 7910). person_rls is still assembled from its pieces, now five: constants 1, 3 and 5, and two
-- pieces of the 'person_admin_companies' step: the administrator's employment set (2, new) and the 7910 EXISTS (4, as
-- 7910 recorded it). Both step pieces carry the same term in both modes (legacy: can_admin_payroll_for OR
-- can_admin_perfcomp_for; restated: 7760's maps through app.person_admin_arm with the two estimate calls), so
-- app.payroll_read_access_set_mode swaps both and app.payroll_read_access_compare compares both. The policy is
-- re-installed from the pieces under the installation's current modes, so this applies whether the step is legacy or
-- precomputed. No function, grant, WITH CHECK, role or command changes: every function the new text calls is already in
-- the policy and executable by its readers. Guarded on the exact pieces 10360 and 7910 left. Rollback: restore the three
-- 10360 pieces (ordinal 1 the 10360 text below, 2 the 7910 step piece, 3 '))') and re-install person_rls from them.
-- Applies as the restricted owner (the owner of person, its policies and the read switch's pieces).
DO $person_rls_scoped_admin_cost_predecessor$
DECLARE r record;
BEGIN
 IF (SELECT count(*) FROM public.payroll_read_access_fragment f WHERE f.table_name='person' AND f.policy_name='person_rls')<>3 THEN
  RAISE EXCEPTION 'person_rls pieces differ from 10360; review before restating it' USING ERRCODE='55000';
 END IF;
 FOR r IN SELECT * FROM (VALUES
  (1,NULL::text,$q$(voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND ((((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (NOT (id IN (SELECT unnest((SELECT app.employed_person_ids()))))))) OR (id = ANY ((SELECT app.visible_person_ids())::uuid[]))) OR $q$,NULL::text,NULL::text[]),
  (2,'person_admin_companies',
   $q$(EXISTS ( SELECT 1 FROM employment e WHERE ((e.person_id = person.id) AND (e.tenant_id = app.current_tenant_id()) AND (app.can_admin_payroll_for(e.company_id) OR app.can_admin_perfcomp_for(e.company_id)))))$q$,
   $q$(EXISTS ( SELECT 1 FROM employment e WHERE ((e.person_id = person.id) AND (e.tenant_id = app.current_tenant_id()) AND (app.person_admin_arm(e.company_id, (SELECT app.employment_admin_maps(app.payroll_read_access_on('person_admin_companies')))) OR app.person_admin_estimate(e.company_id, 2) OR app.person_admin_estimate(e.company_id, 3)))))$q$,
   ARRAY['id']),
  (3,NULL,$q$))$q$,NULL,NULL)) v(ordinal,step,legacy_text,restated_text,inputs) LOOP
  IF NOT EXISTS(SELECT 1 FROM public.payroll_read_access_fragment f WHERE f.table_name='person' AND f.policy_name='person_rls' AND f.ordinal=r.ordinal
   AND f.step IS NOT DISTINCT FROM r.step AND f.legacy_text=r.legacy_text AND f.restated_text IS NOT DISTINCT FROM r.restated_text AND f.inputs IS NOT DISTINCT FROM r.inputs) THEN
   RAISE EXCEPTION 'person_rls piece % differs from the 10360 / 7910 text; review before restating it',r.ordinal USING ERRCODE='55000';
  END IF;
 END LOOP;
 IF NOT app.payroll_read_access_installed_as('person','person_rls',app.payroll_read_access_policy_text('person','person_rls',NULL)) THEN
  RAISE EXCEPTION 'Policy person.person_rls differs from its recorded pieces' USING ERRCODE='55000';
 END IF;
 -- The NULL-free administrator test the restatement relies on (0016).
 IF (SELECT regexp_replace(x.prosrc,'\s+',' ','g') FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure('app.is_admin()'))
  IS DISTINCT FROM $q$ SELECT EXISTS (SELECT 1 FROM app.current_grants() g WHERE g.role IN ('hr_admin', 'super_admin')); $q$ THEN
  RAISE EXCEPTION 'app.is_admin() differs from the 0016 text; review before restating person_rls' USING ERRCODE='55000';
 END IF;
END;
$person_rls_scoped_admin_cost_predecessor$;
--> statement-breakpoint
DELETE FROM public.payroll_read_access_fragment WHERE table_name='person' AND policy_name='person_rls';
--> statement-breakpoint
INSERT INTO public.payroll_read_access_fragment(table_name,policy_name,ordinal,step,legacy_text,restated_text,inputs) VALUES
 ('person','person_rls',1,NULL,$q$(voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND ((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND ((NOT (id IN (SELECT unnest((SELECT app.employed_person_ids()))))) OR (id IN (SELECT unnest((SELECT app.visible_person_ids())))) OR $q$,NULL,NULL),
 ('person','person_rls',2,'person_admin_companies',
  $q$(id IN ( SELECT e.person_id FROM employment e WHERE ((e.tenant_id = app.current_tenant_id()) AND (app.can_admin_payroll_for(e.company_id) OR app.can_admin_perfcomp_for(e.company_id)))))$q$,
  $q$(id IN ( SELECT e.person_id FROM employment e WHERE ((e.tenant_id = app.current_tenant_id()) AND (app.person_admin_arm(e.company_id, (SELECT app.employment_admin_maps(app.payroll_read_access_on('person_admin_companies')))) OR app.person_admin_estimate(e.company_id, 2) OR app.person_admin_estimate(e.company_id, 3)))))$q$,
  ARRAY['id']),
 ('person','person_rls',3,NULL,$q$)) OR ((NOT (SELECT app.is_admin())) AND ((id = ANY ((SELECT app.visible_person_ids())::uuid[])) OR $q$,NULL,NULL),
 ('person','person_rls',4,'person_admin_companies',
  $q$(EXISTS ( SELECT 1 FROM employment e WHERE ((e.person_id = person.id) AND (e.tenant_id = app.current_tenant_id()) AND (app.can_admin_payroll_for(e.company_id) OR app.can_admin_perfcomp_for(e.company_id)))))$q$,
  $q$(EXISTS ( SELECT 1 FROM employment e WHERE ((e.person_id = person.id) AND (e.tenant_id = app.current_tenant_id()) AND (app.person_admin_arm(e.company_id, (SELECT app.employment_admin_maps(app.payroll_read_access_on('person_admin_companies')))) OR app.person_admin_estimate(e.company_id, 2) OR app.person_admin_estimate(e.company_id, 3)))))$q$,
  ARRAY['id']),
 ('person','person_rls',5,NULL,$q$))))$q$,NULL,NULL);
--> statement-breakpoint
DO $person_rls_scoped_admin_cost_install$
BEGIN
 EXECUTE format('ALTER POLICY person_rls ON public.person USING (%s)',app.payroll_read_access_policy_text('person','person_rls',NULL));
 IF NOT app.payroll_read_access_installed_as('person','person_rls',app.payroll_read_access_policy_text('person','person_rls',NULL)) THEN
  RAISE EXCEPTION 'person_rls was not installed as its pieces say' USING ERRCODE='55000';
 END IF;
END;
$person_rls_scoped_admin_cost_install$;
