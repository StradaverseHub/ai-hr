-- Rewards upload checker recipients use the still-employed rule of the other Rewards notices (8 December 2026).
-- Follows 8670, which changed the four ai_hr_owner-owned recipient functions and left this one. Function body only: no
-- table, column, view, policy, grant, owner, signature or data change. Allocated 8690 (docs/MIGRATION-ALLOCATION.md).
--
-- app.reward_upload_checker_recipients(uuid) decided "still employed" with terminated_on IS NULL, so a Group Rewards
-- member serving notice (termination recorded for a later day) was not asked to check an uploaded award file. It now
-- uses terminated_on IS NULL OR terminated_on > today (Kuala Lumpur), as 8430 and 8670 do; the member-eligibility rule
-- (login, seat dates) is unchanged.
--
-- RELEASE PREREQUISITE (installation DBA, owner-gated): 2208 gave this definer to the confined role
-- ai_hr_reward_upload_reader, and the restricted migration owner is not a member of it, so CREATE OR REPLACE is refused
-- (42501). Immediately before migrate run deploy/runner-control/reward-upload-reader-prerequisite.sql (a temporary
-- INHERIT-only membership: no SET, no ADMIN); immediately after, pass or fail, run
-- deploy/runner-control/reward-upload-reader-cleanup.sql. Without the prerequisite this migration stops with a clear
-- message and, migrations being one transaction, nothing of the release is applied.
--
-- Guarded by the exact installed body (SHA-256 of prosrc, read from staging after 8510; 8670 does not touch it), the
-- anchor checked to occur once before and its replacement once after. CREATE OR REPLACE through the installed
-- definition keeps owner, grants, signature and settings; the owner is checked afterwards.
DO $upload_checker_rule$
DECLARE f regprocedure:='app.reward_upload_checker_recipients(uuid)'::regprocedure;src text;def text;
 anchor constant text:=$a$e.terminated_on IS NULL AND app.is_admin()$a$;
 replacement constant text:=$r$(e.terminated_on IS NULL OR e.terminated_on>timezone('Asia/Kuala_Lumpur',now())::date) AND app.is_admin()$r$;
BEGIN
 IF NOT (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user)
    AND NOT pg_catalog.pg_has_role(current_user,'ai_hr_reward_upload_reader','USAGE') THEN
  RAISE EXCEPTION 'Migration 8690 needs the installation DBA prerequisite deploy/runner-control/reward-upload-reader-prerequisite.sql first'
   USING ERRCODE='42501';
 END IF;
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid=f;
 IF src IS NULL OR encode(sha256(convert_to(src,'UTF8')),'hex')<>'a4efa93a810acd091c03543e72e32b66d74358842dbf3e05e2cab66161490e4e' THEN
  RAISE EXCEPTION 'Expected the reviewed body of app.reward_upload_checker_recipients(uuid)' USING ERRCODE='55000';
 END IF;
 def:=pg_catalog.pg_get_functiondef(f);
 IF (length(def)-length(replace(def,anchor,'')))/length(anchor)<>1 THEN
  RAISE EXCEPTION 'Expected one still-employed anchor in app.reward_upload_checker_recipients(uuid)' USING ERRCODE='55000';
 END IF;
 EXECUTE replace(def,anchor,replacement);
 def:=pg_catalog.pg_get_functiondef(f);
 IF (length(def)-length(replace(def,replacement,'')))/length(replacement)<>1
    OR (SELECT pg_catalog.pg_get_userbyid(proowner) FROM pg_catalog.pg_proc WHERE oid=f)<>'ai_hr_reward_upload_reader' THEN
  RAISE EXCEPTION 'The still-employed rule of app.reward_upload_checker_recipients(uuid) did not install' USING ERRCODE='55000';
 END IF;
END $upload_checker_rule$;
