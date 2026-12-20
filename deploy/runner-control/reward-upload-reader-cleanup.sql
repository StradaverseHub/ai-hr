-- Run as the installation DBA IMMEDIATELY AFTER `pnpm db:migrate` when reward-upload-reader-prerequisite.sql was
-- applied before it, whether the migration passed or failed. Removes the temporary membership and verifies the result.
-- Safe to repeat. Changes no table row.
BEGIN;

REVOKE ai_hr_reward_upload_reader FROM ai_hr_owner;

DO $verify$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE roleid = 'ai_hr_reward_upload_reader'::regrole AND member = 'ai_hr_owner'::regrole)
  THEN RAISE EXCEPTION 'Temporary upload reader membership remains on ai_hr_owner'; END IF;
  IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid = 'app.reward_upload_checker_recipients(uuid)'::regprocedure)
     <> 'ai_hr_reward_upload_reader'
  THEN RAISE EXCEPTION 'app.reward_upload_checker_recipients(uuid) no longer belongs to the upload reader'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_hr_reward_upload_reader'
               AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
     OR has_schema_privilege('ai_hr_reward_upload_reader', 'app', 'CREATE')
     OR pg_has_role('ai_hr_app', 'ai_hr_owner', 'MEMBER')
  THEN RAISE EXCEPTION 'Unexpected role attributes after cleanup'; END IF;
END $verify$;

COMMIT;
