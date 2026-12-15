-- 9450 (provisional): My Team checks the caller's roles once per company, and one subject's authority on that subject.
--
-- app.my_team_authorized_subject_ids() (0508) is My Team's subject set: the caller's current administrative reports
-- where the caller is a manager for the report's company, and every current employment of a company the caller is an
-- HR administrator or super administrator for. It ran app.my_team_has_role_for (0507: has_role, has_role_for and a
-- role_assignment read with the company tree walk) up to three times for every current employment it could read,
-- before the reports test, so the cost grew with the scope rather than with the number of companies: about
-- 130-180 us per call for a company-scoped grant (access-primitive sweep ADR, Phase 0 measurement), times three, per
-- employment. app.my_team_subject_authorized(subject) (0508) built that whole set to answer for one subject, and the
-- attendance_attention_review read and insert rules (0507) call it for every row.
--
-- The change:
--  - The set reads the current employments once into a materialized set, checks the three roles once per distinct
--    company of that set (materialized), then keeps an employment when its company's manager check holds and it is
--    a current report, or its company's administrator check holds. app.my_team_has_role_for is STABLE, so one call
--    per company within the statement gives each employment the answer its own call gave.
--  - The boolean goes back to the 0507 rule, word for word: it reads only its subject's row and asks the three
--    questions for that row's company. 0507 is the definition 0508 calls "the exact 0507 authority as a set"; 0508
--    made the boolean delegate to the set so that there was one rule, at the price of building the whole set for
--    every row the attendance_attention_review rules check. The two texts must stay in step, and
--    test/my-team-subject-set-9450.test.ts holds them equal: subject_authorized(s) = (s in the set) for every
--    employment of the scale fixture, under every grant shape.
--  Both functions keep their signature, SQL language, STABLE volatility, invoker security, empty proconfig, owner
--  and privileges. They still read through the caller's row security, as before. No table, policy, grant or data
--  change; no Access configuration lock. Applies as the restricted owner.
CREATE TEMP TABLE my_team_9450_acl ON COMMIT DROP AS
 SELECT p.oid,p.proacl::text AS acl FROM pg_catalog.pg_proc p
 WHERE p.oid IN (to_regprocedure('app.my_team_authorized_subject_ids()'),to_regprocedure('app.my_team_subject_authorized(uuid)'));
--> statement-breakpoint
DO $preimage$
DECLARE observed pg_proc;
BEGIN
 FOR observed IN SELECT * FROM pg_catalog.pg_proc WHERE oid IN (to_regprocedure('app.my_team_authorized_subject_ids()'),to_regprocedure('app.my_team_subject_authorized(uuid)')) LOOP
  IF observed.proowner<>current_user::regrole OR observed.prosecdef OR observed.provolatile<>'s' OR observed.proconfig IS NOT NULL
   OR observed.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='sql')
   -- Parenthesised: PL/pgSQL ends an IF condition at the first THEN outside parentheses, a CASE's own included.
   OR md5(observed.prosrc) IS DISTINCT FROM (CASE observed.proname WHEN 'my_team_authorized_subject_ids' THEN 'f5409568b3708530f78e82dae2b7fc3b'
    WHEN 'my_team_subject_authorized' THEN '0aa47550d24d39e5fb0382343a73cba4' END)
  THEN RAISE EXCEPTION 'Unexpected My Team authority predecessor %',observed.proname USING ERRCODE='55000';END IF;
 END LOOP;
 IF (SELECT count(*) FROM my_team_9450_acl)<>2 THEN RAISE EXCEPTION 'My Team authority functions are missing' USING ERRCODE='55000';END IF;
END $preimage$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.my_team_authorized_subject_ids() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
 -- 9450: one role check per company of the readable current employments, not per employment.
 WITH reports AS MATERIALIZED (SELECT app.my_team_report_ids() AS id),
 subjects AS MATERIALIZED (
  SELECT e.id,e.company_id FROM employment e WHERE e.tenant_id=app.current_tenant_id()
   AND e.hired_on<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
   AND (e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
   AND EXISTS(SELECT 1 FROM app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=e.tenant_id AND u.archived_at IS NULL)
 ), companies AS MATERIALIZED (
  SELECT c.company_id,app.my_team_has_role_for('manager',c.company_id) AS manager,
   (app.my_team_has_role_for('hr_admin',c.company_id) OR app.my_team_has_role_for('super_admin',c.company_id)) AS administrator
  FROM (SELECT DISTINCT s.company_id FROM subjects s) c
 )
 SELECT s.id FROM subjects s JOIN companies c ON c.company_id=s.company_id
 WHERE (c.manager AND s.id IN (SELECT id FROM reports)) OR c.administrator
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.my_team_subject_authorized(subject uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM employment e WHERE e.id=subject AND e.tenant_id=app.current_tenant_id()
  AND e.hired_on<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
  AND (e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  AND EXISTS(SELECT 1 FROM app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=e.tenant_id AND u.archived_at IS NULL)
  AND ((app.my_team_has_role_for('manager',e.company_id) AND e.id IN (SELECT app.my_team_report_ids()))
   OR (app.my_team_has_role_for('hr_admin',e.company_id) OR app.my_team_has_role_for('super_admin',e.company_id))))
$$;
--> statement-breakpoint
DO $postimage$
BEGIN
 IF EXISTS(SELECT 1 FROM my_team_9450_acl a JOIN pg_catalog.pg_proc p ON p.oid=a.oid
   WHERE p.proacl::text IS DISTINCT FROM a.acl OR p.proowner<>current_user::regrole OR p.prosecdef OR p.provolatile<>'s' OR p.proconfig IS NOT NULL)
 THEN RAISE EXCEPTION 'My Team authority functions changed more than their bodies' USING ERRCODE='55000';END IF;
END $postimage$;
--> statement-breakpoint
DROP TABLE pg_temp.my_team_9450_acl;
