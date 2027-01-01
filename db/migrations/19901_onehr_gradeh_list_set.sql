-- The list import's change to someone already on the Grade H list: route, appraiser and HOD. The super admin's only; the
-- table itself still takes no UPDATE from the application.
CREATE FUNCTION app.onehr_gradeh_list_set(wanted_cycle uuid, wanted_employment uuid, wanted_route text, wanted_appraiser uuid, wanted_hod uuid)
  RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id();
BEGIN
  IF t IS NULL OR app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin imports the Grade H list.'; END IF;
  PERFORM 1 FROM review_cycle r JOIN performance_onehr_cycle o ON o.cycle_id = r.id
    WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') AND o.policy ->> 'kind' = 'year_end' FOR SHARE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  IF wanted_route IS NULL OR wanted_route NOT IN ('A', 'B') THEN RAISE EXCEPTION 'Choose the route: KPI or Line manager.'; END IF;
  IF wanted_appraiser = wanted_employment OR wanted_hod = wanted_employment THEN RAISE EXCEPTION 'Nobody appraises themselves.'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY[wanted_appraiser, wanted_hod]) w(id) WHERE w.id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM employment e WHERE e.tenant_id = t AND e.id = w.id)) THEN
    RAISE EXCEPTION 'That appraiser or HOD is not in OneHR.';
  END IF;
  UPDATE onehr_gradeh_person SET route = wanted_route, appraiser_employment_id = wanted_appraiser, hod_employment_id = wanted_hod
    WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_employment;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not on the Grade H list.'; END IF;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_list_set(uuid, uuid, text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_list_set(uuid, uuid, text, uuid, uuid) TO ai_hr_app;
