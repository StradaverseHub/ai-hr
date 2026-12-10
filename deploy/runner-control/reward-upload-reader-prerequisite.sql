-- Run as the installation DBA on the application database IMMEDIATELY BEFORE `pnpm db:migrate` of a release that
-- applies 8690_reward_upload_checker_rule to an installation whose ledger predates it. Then run
-- reward-upload-reader-cleanup.sql IMMEDIATELY AFTER the migration, whether it passed or failed. Safe to repeat.
-- Changes no table row. Owner-gated: it is a privileged (sudo -u postgres) step on every installation.
--
-- Why: 2208 gave app.reward_upload_checker_recipients(uuid) to the confined NOLOGIN role ai_hr_reward_upload_reader.
-- The migration owner (ai_hr_owner) is NOCREATEROLE and a member of no purpose role, so 8690's CREATE OR REPLACE of
-- that definer is refused (42501). Replacing a function needs the privileges of its owner, which PostgreSQL 16 grants
-- through an INHERIT membership; no SET (no hand-over of ownership) and no ADMIN are needed or granted.
BEGIN;

DO $check$
BEGIN
  IF current_setting('server_version_num')::int < 160000 THEN RAISE EXCEPTION 'PostgreSQL 16 required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_hr_owner' AND rolcanlogin
                   AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
     OR (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'app') <> 'ai_hr_owner'
  THEN RAISE EXCEPTION 'Unexpected migration owner or schema ownership'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_hr_reward_upload_reader'
                   AND NOT (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
  THEN RAISE EXCEPTION 'The Rewards upload reader is missing or not inert'; END IF;
  IF to_regprocedure('app.reward_upload_checker_recipients(uuid)') IS NULL
     OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid = 'app.reward_upload_checker_recipients(uuid)'::regprocedure)
        <> 'ai_hr_reward_upload_reader'
  THEN RAISE EXCEPTION 'Unexpected owner of app.reward_upload_checker_recipients(uuid)'; END IF;
  -- Refuse an unexpected starting state rather than later revoking something this file did not grant.
  IF EXISTS (SELECT 1 FROM pg_auth_members a WHERE a.roleid = 'ai_hr_reward_upload_reader'::regrole AND a.member = 'ai_hr_owner'::regrole
               AND NOT (a.inherit_option AND NOT a.set_option AND NOT a.admin_option))
  THEN RAISE EXCEPTION 'ai_hr_owner already holds an unexpected upload reader membership'; END IF;
END $check$;

-- TEMPORARY, for this migration only, and revoked by reward-upload-reader-cleanup.sql.
GRANT ai_hr_reward_upload_reader TO ai_hr_owner WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;

DO $verify$
BEGIN
  IF NOT pg_has_role('ai_hr_owner', 'ai_hr_reward_upload_reader', 'USAGE')
     OR pg_has_role('ai_hr_owner', 'ai_hr_reward_upload_reader', 'SET')
  THEN RAISE EXCEPTION 'The temporary INHERIT-only membership was not established'; END IF;
  IF pg_has_role('ai_hr_app', 'ai_hr_owner', 'MEMBER') THEN RAISE EXCEPTION 'Application must never be a member of owner'; END IF;
END $verify$;

COMMIT;
