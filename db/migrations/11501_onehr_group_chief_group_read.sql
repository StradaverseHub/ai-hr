-- OneHR people link, second review (H1): a Group Chief with no admin grant read nobody where the function's owner is an
-- ordinary role (ai_hr_owner, no BYPASSRLS), because the two calibration tables force row security and no read policy
-- named the chief. These two let the holder of a current group_chief seat read that seat's group and its members, and
-- no other group. They answer only what app.onehr_seat_people() lists (review of the frame, 3): the same chief, a group
-- not retired, a current member who has not left, is not voided and is not an unreleased import. Keep the three
-- functions' conditions together. Neither helper reads the calibration tables, whose policies call them.
CREATE FUNCTION app.onehr_chief_group_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 WITH d AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today)
 SELECT ARRAY(
  SELECT s.calibration_group_id FROM d, public.performance_leader_seat s
   JOIN public.employment e ON e.id = s.holder_employment_id AND e.tenant_id = s.tenant_id
   JOIN public.app_user u ON u.person_id = e.person_id AND u.tenant_id = e.tenant_id
   JOIN public.person hp ON hp.id = e.person_id AND hp.tenant_id = e.tenant_id AND hp.voided_at IS NULL
  WHERE s.tenant_id = app.current_tenant_id() AND s.seat_type = 'group_chief'
   AND s.ended_at IS NULL AND s.valid_from <= d.today AND (s.valid_to IS NULL OR s.valid_to > d.today)
   AND u.id = app.current_user_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
   AND e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > d.today)
   AND NOT (e.id = ANY (app.import_pending_employment_ids()))
   AND EXISTS (SELECT 1 FROM public.tenant_module m JOIN public.tenant t ON t.id = m.tenant_id
    WHERE m.tenant_id = app.current_tenant_id() AND m.module_code = 'performance' AND m.company_id IS NULL
     AND m.status IN ('active', 'trial') AND m.activated_at <= now() AND (m.expires_at IS NULL OR m.expires_at > now())
     AND t.status IN ('active', 'trial')))
$$;
--> statement-breakpoint
-- The employments the list may name, answered once per statement and only to a chief. Listed, not excluded, so a row
-- the function's owner cannot see is left out rather than let through.
CREATE FUNCTION app.onehr_chief_listed_employment_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT ARRAY(
  SELECT e.id FROM public.employment e
   JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id AND p.voided_at IS NULL
  WHERE e.tenant_id = app.current_tenant_id() AND (SELECT cardinality(app.onehr_chief_group_ids())) > 0 AND e.voided_at IS NULL
   AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
   AND NOT (e.id = ANY ((SELECT app.import_pending_employment_ids())::uuid[])))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chief_group_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chief_group_ids() TO ai_hr_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chief_listed_employment_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chief_listed_employment_ids() TO ai_hr_app;
--> statement-breakpoint
CREATE POLICY performance_calibration_group_chief_read ON performance_calibration_group FOR SELECT
 USING (tenant_id = app.current_tenant_id() AND retired_at IS NULL
  AND id = ANY ((SELECT app.onehr_chief_group_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY performance_calibration_group_member_chief_read ON performance_calibration_group_member FOR SELECT
 USING (tenant_id = app.current_tenant_id()
  AND group_id = ANY ((SELECT app.onehr_chief_group_ids())::uuid[])
  AND ended_at IS NULL AND valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
  AND (valid_to IS NULL OR valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  AND EXISTS (SELECT 1 FROM performance_calibration_group g WHERE g.id = group_id AND g.retired_at IS NULL)
  AND employment_id = ANY ((SELECT app.onehr_chief_listed_employment_ids())::uuid[]));
