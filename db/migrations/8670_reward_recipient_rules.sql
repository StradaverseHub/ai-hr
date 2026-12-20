-- Rewards notice recipients use one blocked-login and still-employed rule; the current-source grade join is bound to
-- its tenant (8 December 2026). Follows 8510. Function bodies only: no table, column, view, policy, grant, owner,
-- signature or data change. Allocated 8670 (docs/MIGRATION-ALLOCATION.md).
--
-- Read-only audit on staging after 8510 (8 December 2026): of the twelve reward%recipient% definers, two never ask
-- app.login_blocked, so an HR Admin reached through role_assignment kept receiving Rewards change and data-sync notices
-- after their login was blocked (for example a leaver past the last working day whose termination date is not yet
-- recorded). Five decided "still employed" with terminated_on IS NULL, which drops a person serving notice whose
-- termination date is already recorded for a later day; the 8430 cancel, plan, rebind and off-cycle recipients use
-- terminated_on IS NULL OR terminated_on > today (Kuala Lumpur). The four owned by ai_hr_owner now use that rule:
--
--   app.reward_config_change_recipients(uuid): an HR Admin whose login is blocked (a leaver past the last working day before termination is recorded) is no longer addressed; a person serving notice with a future termination date still is.
--   app.reward_data_sync_recipients(uuid,boolean): the same two rules for the data-sync notices.
--   app.reward_notification_recipients(uuid,text): a person serving notice with a future termination date is still employed (the login rule is unchanged).
--   app.reward_pool_notification_recipients(uuid): the same still-employed rule.
--   app.reward_current_source(uuid,uuid): the grade join is bound to the employment's tenant (employment.grade_id references job_grade(id) only, and this owner definer reads past row security).
--
-- Left as is: app.reward_upload_checker_recipients(uuid) keeps terminated_on IS NULL. 2208 gave it to the confined
-- role ai_hr_reward_upload_reader, which the restricted migration owner neither is nor belongs to, so a migration
-- cannot replace it without widening that role's membership; its effect is narrow (a Group Rewards member serving
-- notice is not asked to check an uploaded award file) and is a separate decision.
--
-- Not changed (checked, no defect): app.reward_member_people_fingerprint does not hash voided_at, but a void is an
-- employment UPDATE, which the 0681 trigger reward_access_employment_epoch turns into a new person generation that the
-- fingerprint does hash. Every reward% definer pins its search_path, and the sixteen whose path omits public name no
-- public table unqualified.
--
-- Each edit is an exact anchor in the installed definition (pg_get_functiondef), guarded by the exact installed body
-- (SHA-256 of prosrc, read from staging after 8510), checked to occur once before and its replacement once after.
-- CREATE OR REPLACE through that definition keeps owner, grants, signature and settings.
DO $recipient_rules$
DECLARE r jsonb;f regprocedure;src text;def text;e jsonb;
BEGIN
 FOR r IN SELECT * FROM jsonb_array_elements($fix$[{"fn": "app.reward_config_change_recipients(uuid)", "sha": "c22a20ad2a1614f50ddedf6ea095ebf5df2a4391b7cc2ab06f25c6ff8c940a69", "edits": [["AND e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND e.terminated_on IS NULL", "AND e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND (e.terminated_on IS NULL OR e.terminated_on>timezone('Asia/Kuala_Lumpur',now())::date) AND NOT app.login_blocked(a.id)"]]}, {"fn": "app.reward_data_sync_recipients(uuid,boolean)", "sha": "5ec616f883bd02ebcdf215ee416131565a79b2cae23f3041913ebb66f7dda856", "edits": [["e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND e.terminated_on IS NULL", "e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND (e.terminated_on IS NULL OR e.terminated_on>timezone('Asia/Kuala_Lumpur',now())::date) AND NOT app.login_blocked(a.id)"]]}, {"fn": "app.reward_notification_recipients(uuid,text)", "sha": "ffc116dfb8ff4c1b261dc60c3a76765af01373e77127a53ab8193f055fd2dc57", "edits": [["NOT app.login_blocked(u.id) AND e.terminated_on IS NULL", "NOT app.login_blocked(u.id) AND (e.terminated_on IS NULL OR e.terminated_on>timezone('Asia/Kuala_Lumpur',now())::date)"]]}, {"fn": "app.reward_pool_notification_recipients(uuid)", "sha": "ac33d4dd597acd20864d160c76ec862e954fe29fc353991cce337b86dc9152cc", "edits": [["e.hired_on<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND e.terminated_on IS NULL", "e.hired_on<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)"]]}, {"fn": "app.reward_current_source(uuid,uuid)", "sha": "a9c2ad51e6d73a06055eba88ffa6394d182c8f07d2a69da8537263d2c6d0a8b9", "edits": [["LEFT JOIN job_grade g ON g.id=e.grade_id\n", "LEFT JOIN job_grade g ON g.id=e.grade_id AND g.tenant_id=e.tenant_id\n"]]}]$fix$::jsonb) LOOP
  f:=to_regprocedure(r->>'fn');
  SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid=f;
  IF src IS NULL OR encode(sha256(convert_to(src,'UTF8')),'hex')<>r->>'sha' THEN
   RAISE EXCEPTION 'Expected the reviewed body of %',r->>'fn' USING ERRCODE='55000';
  END IF;
  def:=pg_catalog.pg_get_functiondef(f);
  FOR e IN SELECT * FROM jsonb_array_elements(r->'edits') LOOP
   IF (length(def)-length(replace(def,e->>0,'')))/length(e->>0)<>1 THEN
    RAISE EXCEPTION 'Expected one anchor in %: %',r->>'fn',left(e->>0,80) USING ERRCODE='55000';
   END IF;
   def:=replace(def,e->>0,e->>1);
  END LOOP;
  EXECUTE def;
  def:=pg_catalog.pg_get_functiondef(f);
  FOR e IN SELECT * FROM jsonb_array_elements(r->'edits') LOOP
   IF (length(def)-length(replace(def,e->>1,'')))/length(e->>1)<>1 THEN
    RAISE EXCEPTION 'The rule of % did not install',r->>'fn' USING ERRCODE='55000';
   END IF;
  END LOOP;
 END LOOP;
END $recipient_rules$;
