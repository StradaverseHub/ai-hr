-- Grade H "who is missing": the one answer to who is not on the list, and who is on the KPI route with no lines. The super
-- admin reads everyone; a role with the Grade H download tick reads its own group or units only (app.onehr_admin_ticked).
-- It returns who and their grade, never a rating or that an offline result exists.
CREATE FUNCTION app.onehr_gradeh_missing(wanted_cycle uuid, wanted_kind text) RETURNS TABLE (employment_id uuid, grade text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH may AS MATERIALIZED (
    SELECT r.tenant_id AS t, r.id AS cycle_id FROM public.review_cycle r JOIN public.performance_onehr_cycle o ON o.cycle_id = r.id AND o.tenant_id = r.tenant_id
    WHERE r.tenant_id = app.current_tenant_id() AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') AND o.policy ->> 'kind' = 'year_end'
      AND (app.onehr_ye_super() OR COALESCE((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'gradeh.download', false))
  ), found AS MATERIALIZED (
    SELECT e.id, btrim(g.name) AS grade FROM may JOIN public.employment e ON e.tenant_id = may.t AND e.voided_at IS NULL
      LEFT JOIN public.job_grade g ON g.tenant_id = e.tenant_id AND g.id = e.grade_id
    WHERE wanted_kind = 'gradeh_list' AND upper(btrim(g.name)) = 'H'
      AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_person p WHERE p.tenant_id = may.t AND p.cycle_id = may.cycle_id AND p.employment_id = e.id)
      AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_offline_result f WHERE f.tenant_id = may.t AND f.cycle_id = may.cycle_id AND f.employment_id = e.id AND f.status = 'current')
    UNION ALL
    SELECT p.employment_id, btrim(g.name) FROM may JOIN public.onehr_gradeh_person p ON p.tenant_id = may.t AND p.cycle_id = may.cycle_id AND p.route = 'A'
      JOIN public.employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL
      LEFT JOIN public.job_grade g ON g.tenant_id = e.tenant_id AND g.id = e.grade_id
    WHERE wanted_kind = 'gradeh_kpi_lines'
      AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_held h WHERE h.tenant_id = may.t AND h.cycle_id = may.cycle_id AND h.employment_id = p.employment_id)
      AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_kpi_line l WHERE l.tenant_id = may.t AND l.cycle_id = may.cycle_id AND l.employment_id = p.employment_id)
      AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_offline_result f WHERE f.tenant_id = may.t AND f.cycle_id = may.cycle_id AND f.employment_id = p.employment_id AND f.status = 'current')
  )
  SELECT found.id, found.grade FROM found WHERE app.onehr_admin_ticked('gradeh.download', found.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_missing(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_missing(uuid, text) TO ai_hr_app;
