-- PostgreSQL 16. Installation DBA only, with psql, on the application database, for a new or an existing installation.
-- Creates ai_hr_ye_calc, the login that corrects released Year-End results, and gives it what app.onehr_ye_calc_attach() lists.
-- Run it after migration 12030, and only when Year-End is switched on: until then the queue has no reader. ai_hr_owner has no CREATEROLE, so a
-- migration can't make the login. Safe to run twice: an existing role keeps its password.
-- The password comes from AIHR_BOOTSTRAP_YE_CALC_PW in this process's environment, never from a file or an argument; clear it afterwards.
-- The app reads the same login from YEAREND_CALC_DATABASE_URL.
\set ON_ERROR_STOP on
\set ECHO none
\set ECHO_HIDDEN off
\set VERBOSITY terse
\set calc_pw ''
\getenv calc_pw AIHR_BOOTSTRAP_YE_CALC_PW
SET password_encryption = 'scram-sha-256';
SET client_min_messages = warning;
\o /dev/null
SELECT set_config('aihr_bootstrap.ye_calc_pw', :'calc_pw', false);
\o
\unset calc_pw
BEGIN;
DO $check$
BEGIN
  IF current_setting('server_version_num')::int < 160000 THEN RAISE EXCEPTION 'PostgreSQL 16 required'; END IF;
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('ai_hr_owner', 'ai_hr_app')) <> 2
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('ai_hr_owner', 'ai_hr_app')
       AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
  THEN RAISE EXCEPTION 'Unexpected database role topology'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_hr_ye_calc') THEN
    IF coalesce(current_setting('aihr_bootstrap.ye_calc_pw', true), '') = '' THEN
      RAISE EXCEPTION 'Set AIHR_BOOTSTRAP_YE_CALC_PW: ai_hr_ye_calc does not exist yet and needs a password';
    END IF;
    EXECUTE format('CREATE ROLE ai_hr_ye_calc LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
      current_setting('aihr_bootstrap.ye_calc_pw'));
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO ai_hr_ye_calc', current_database());
END $check$;
DO $verify$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_hr_ye_calc' AND rolcanlogin
    AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
  THEN RAISE EXCEPTION 'ai_hr_ye_calc must be a login with no superuser, BYPASSRLS, CREATEROLE, CREATEDB or REPLICATION attribute'; END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member = 'ai_hr_ye_calc'::regrole OR roleid = 'ai_hr_ye_calc'::regrole)
  THEN RAISE EXCEPTION 'ai_hr_ye_calc must be a member of no role, and no role a member of it'; END IF;
  -- The grants and policies are the table owner's to give, so they are made as ai_hr_owner, not as this session.
  IF to_regprocedure('app.onehr_ye_calc_attach()') IS NULL THEN RAISE EXCEPTION 'Run migration 12030 first'; END IF;
END $verify$;
DO $attach$
DECLARE o name := (SELECT r.rolname FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner WHERE p.oid = 'app.onehr_ye_calc_attach()'::regprocedure);
BEGIN
  EXECUTE format('SET LOCAL ROLE %I', o);
  PERFORM app.onehr_ye_calc_attach();
END $attach$;
COMMIT;
RESET aihr_bootstrap.ye_calc_pw;
