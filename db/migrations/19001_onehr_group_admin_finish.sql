-- 19001: two finishes for the BU calibration groups.
-- 1. app.onehr_led_cycles also lists a running cycle for the calibrator of a group with nobody in it yet, so the leader status
--    card finds the cycle. Such a row carries 0 people; the "who you led" readers take only rows with people.
-- 2. app.onehr_profile_leave_groups: someone who moves unit leaves a calibration group of the unit they came from, in the
--    Personnel writer's own transaction, as OneHR does. Behind 17700's door: it runs only after the change was claimed there.
--    A Calibration BU setting that keeps their calibration where it was keeps the group too. Group Chief groups are not touched.
CREATE OR REPLACE FUNCTION app.onehr_led_cycles() RETURNS TABLE(cycle_id uuid, name text, period_end date, status text, people integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT c.id,c.name,c.period_end,c.status::text,q.people FROM review_cycle c
 JOIN performance_onehr_cycle oc ON oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id
 CROSS JOIN LATERAL (SELECT count(*)::integer AS people FROM app.onehr_led_tabs(c.id)) q
 WHERE c.tenant_id=app.current_tenant_id() AND c.status<>'draft' AND NOT app.onehr_is_early_year(oc.policy)
  AND (q.people>0 OR c.status IN ('open','calibration') AND EXISTS(SELECT 1 FROM performance_onehr_bu_group g
   WHERE g.tenant_id=c.tenant_id AND g.retired_at IS NULL AND app.onehr_own_live_employment(g.calibrator_employment_id)
    AND NOT app.assessment_unit_excluded(c.id,g.calibrator_employment_id)))
 ORDER BY c.period_end DESC,c.id
$$;--> statement-breakpoint
CREATE FUNCTION app.onehr_profile_leave_groups(p_employment uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  f public.onehr_ye_profile_follow := app.onehr_profile_followed(p_employment);
  n integer;
BEGIN
  IF (f.old_facts->>'calibGroup') IS NOT DISTINCT FROM (f.new_facts->>'calibGroup')
    AND (f.old_facts->>'calibUnit') IS NOT DISTINCT FROM (f.new_facts->>'calibUnit') THEN RETURN 0; END IF;
  -- A membership is ended by a named person; a run with nobody signed in leaves it for an administrator.
  IF app.current_user_id() IS NULL THEN RETURN 0; END IF;
  UPDATE public.performance_onehr_bu_group_member m SET ended_by = app.current_user_id(), ended_at = now()
    FROM public.performance_onehr_bu_group g, public.employment e
    WHERE m.tenant_id = t AND m.employment_id = p_employment AND m.ended_at IS NULL AND g.id = m.group_id AND g.tenant_id = t
      AND e.id = p_employment AND e.tenant_id = t AND g.company_id <> e.company_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_leave_groups(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_leave_groups(uuid) TO ai_hr_app;
