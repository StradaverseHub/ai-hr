-- Release B fix B (ADR 0181 payroll read addendum, P3 follow-up; owner "Yes, build them", 1 December 2026). Provisional
-- number: the coordinator confirms or renumbers it before the gate.
--
-- P3 (7480) kept the own-payslip arm of payslip_rls as a correlated EXISTS over employment and replaced only the
-- is_self_person call inside it, because replacing the whole EXISTS moved a partner's History plan while P4's per-row
-- history chain was still live. With P2-P4 serving (staging, 1 December 2026, fictional data) that EXISTS is now the
-- cost: a company-scoped administrator's payslip read spent 638,817 of 699,111 buffers in it, run 6,840 times (once
-- per payslip whose admin arm is false), because every probe applies employment's own row security to the employment.
--
-- The legacy arm admits a payslip when the caller can see its employment (employment's row security, as the caller)
-- and that employment's person is the caller's (app.is_self_person). That is membership in one small set:
--   * app.payroll_self_employment_ids(): SECURITY INVOKER, so employment's row security applies exactly as inside the
--     EXISTS; the employments whose person is one of app.payroll_self_person_ids() (7480: what is_self_person reads).
--     Read once per statement (an InitPlan), through employment_person_idx; at most a handful of rows.
--   * app.payroll_self_employment_arm(employment, ids): employment = ANY(ids); when the step does not serve the tenant
--     (ids NULL) it runs the legacy EXISTS itself, as the caller.
-- The same predicate over the same rows in the same statement snapshot, so every answer is unchanged.
--
-- This replaces P3's restated piece in public.payroll_read_access_fragment (its legacy piece is unchanged). Where P3
-- is 'precomputed' (it serves), payslip_rls is moved to the new text in this transaction, guarded by PostgreSQL's
-- deparse of the text the pieces gave before the change; elsewhere no policy changes and the new text is installed by
-- the next app.payroll_read_access_set_mode. WITH CHECK, roles and commands are unchanged.
DO $release_b_b_predecessor$
BEGIN
 IF (SELECT f.restated_text FROM public.payroll_read_access_fragment f WHERE f.table_name='payslip' AND f.policy_name='payslip_rls' AND f.ordinal=4 AND f.step='p3_own_payslips')
   IS DISTINCT FROM $q$(EXISTS ( SELECT 1 FROM employment e WHERE ((e.id = payslip.employment_id) AND app.payroll_self_person_arm(e.person_id, (SELECT CASE WHEN app.payroll_read_access_on('p3_own_payslips') THEN app.payroll_self_person_ids() END)))))$q$
  OR to_regprocedure('app.payroll_self_person_ids()') IS NULL OR to_regprocedure('app.payroll_self_employment_ids()') IS NOT NULL THEN
  RAISE EXCEPTION 'P3 own-payslip piece differs from 7480; review before restating it' USING ERRCODE='55000';
 END IF;
 IF NOT app.payroll_read_access_installed_as('payslip','payslip_rls',app.payroll_read_access_policy_text('payslip','payslip_rls',NULL)) THEN
  RAISE EXCEPTION 'payslip_rls differs from its recorded pieces' USING ERRCODE='55000';
 END IF;
END;
$release_b_b_predecessor$;
--> statement-breakpoint
-- NULL for a session with no signed-in user (an agent principal; app.current_user_id() is NULL): the arm then runs the
-- legacy EXISTS per payslip, so a session whose reading of employment raises (employment's row security without a
-- user, CI run 46569915720) still raises exactly where it raised before. A signed-in user with no person of their own
-- (most administrators) gets the empty set: app.is_self_person is false for every employment, so the legacy EXISTS is
-- false for every payslip; running it per payslip cost a one-company administrator 0.47 s -> 11.8 s (CI run
-- 46573087343). With a person, employment's row security is applied to that person's employments here, once.
CREATE FUNCTION app.payroll_self_employment_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN app.current_user_id() IS NULL THEN NULL
  WHEN cardinality(s.ids)=0 THEN '{}'::uuid[]
  ELSE (SELECT coalesce(array_agg(e.id ORDER BY e.id),'{}'::uuid[]) FROM public.employment e WHERE e.person_id = ANY (s.ids)) END
 FROM (SELECT app.payroll_self_person_ids() AS ids) s;
$$;
--> statement-breakpoint
-- COST 4000: the planner cost of the correlated sub-plan this replaces (an employment index probe plus its row
-- security, about ten units a payslip). With the cost of a plain function (0.25 a row) the planner judged the payslip
-- filter cheap and scanned every payslip first while P4's per-row history chain was still legacy: a single-company
-- administrator's History read went from 0.28 s to 2.8 s on the 71-company fixture (CI run 46569915720), the 7480 lesson.
CREATE FUNCTION app.payroll_self_employment_arm(p_employment uuid,p_ids uuid[]) RETURNS boolean
LANGUAGE plpgsql STABLE COST 4000 AS $$
BEGIN
 IF p_ids IS NULL THEN
  RETURN EXISTS(SELECT 1 FROM public.employment e WHERE e.id = p_employment AND app.is_self_person(e.person_id));
 END IF;
 RETURN coalesce(p_employment = ANY(p_ids),false);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_self_employment_ids(),app.payroll_self_employment_arm(uuid,uuid[]) FROM PUBLIC;
--> statement-breakpoint
-- payslip_rls is TO PUBLIC: every role holding a privilege on payslip evaluates it (the 7470 derivation).
DO $release_b_b_grants$
DECLARE r record;
BEGIN
 FOR r IN
  SELECT DISTINCT g.grantee FROM (
   SELECT a.grantee FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
    WHERE c.oid='public.payslip'::regclass AND (a.grantee<>c.relowner OR c.relforcerowsecurity)
   UNION ALL
   SELECT a.grantee FROM pg_catalog.pg_attribute att JOIN pg_catalog.pg_class c ON c.oid=att.attrelid CROSS JOIN LATERAL pg_catalog.aclexplode(att.attacl) a
    WHERE c.oid='public.payslip'::regclass AND att.attacl IS NOT NULL AND (a.grantee<>c.relowner OR c.relforcerowsecurity)
   UNION ALL
   SELECT (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='ai_hr_app')
  ) g WHERE g.grantee<>0 AND g.grantee IS NOT NULL
 LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION app.payroll_self_employment_ids(),app.payroll_self_employment_arm(uuid,uuid[]) TO %I',pg_catalog.pg_get_userbyid(r.grantee));
 END LOOP;
END;
$release_b_b_grants$;
--> statement-breakpoint
-- Replace the restated piece; where P3 serves, move payslip_rls to it now (the swap app.payroll_read_access_set_mode
-- does, guarded the same way).
DO $release_b_b_swap$
DECLARE serving boolean;next text;
BEGIN
 UPDATE public.payroll_read_access_fragment SET restated_text=
  $q$CASE WHEN app.payroll_self_employment_arm(employment_id, (SELECT CASE WHEN app.payroll_read_access_on('p3_own_payslips') THEN app.payroll_self_employment_ids() END)) THEN true ELSE false END$q$
 WHERE table_name='payslip' AND policy_name='payslip_rls' AND ordinal=4 AND step='p3_own_payslips';
 SELECT c.mode='precomputed' INTO serving FROM public.payroll_read_access_control c WHERE c.step='p3_own_payslips';
 IF serving THEN
  SET LOCAL lock_timeout='5s';
  next:=app.payroll_read_access_policy_text('payslip','payslip_rls',NULL);
  EXECUTE format('ALTER POLICY payslip_rls ON public.payslip USING (%s)',next);
 END IF;
 IF NOT app.payroll_read_access_installed_as('payslip','payslip_rls',app.payroll_read_access_policy_text('payslip','payslip_rls',NULL)) THEN
  RAISE EXCEPTION 'payslip_rls differs from its recorded pieces after the P3 restatement' USING ERRCODE='55000';
 END IF;
END;
$release_b_b_swap$;
