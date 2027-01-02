-- Whether the signed-in account holds an administrator's role: such an account appraises nobody in Grade H.
CREATE FUNCTION app.onehr_own_admin_login() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_admin_login(app.current_user_id())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_own_admin_login() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_own_admin_login() TO ai_hr_app;--> statement-breakpoint
-- Grade H: the name and department of each person the signed-in account is the set appraiser of, in one open cycle.
-- Only what the appraisal page shows, only while the appraisal is theirs: a live employment of their own, the line
-- manager's Grade H right, no admin role, and a person who is in the part and still employed. Never themself.
CREATE FUNCTION app.onehr_gradeh_appraisee_names(wanted_cycle uuid) RETURNS TABLE (employment_id uuid, full_name text, department_name text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH d AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today),
  me AS MATERIALIZED (
    SELECT e.id FROM d CROSS JOIN public.app_user u
    JOIN public.person n ON n.tenant_id = u.tenant_id AND n.id = u.person_id AND n.voided_at IS NULL
    JOIN public.employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id AND e.voided_at IS NULL
      AND (e.terminated_on IS NULL OR e.terminated_on > d.today) AND NOT (e.id = ANY (app.import_pending_employment_ids()))
    JOIN public.tenant t ON t.id = u.tenant_id AND t.status IN ('active', 'trial')
    JOIN public.tenant_module m ON m.tenant_id = u.tenant_id AND m.module_code = 'performance' AND m.company_id IS NULL
      AND m.status IN ('active', 'trial') AND m.activated_at <= now() AND (m.expires_at IS NULL OR m.expires_at > now())
    WHERE u.id = app.current_user_id() AND u.tenant_id = app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
      AND NOT app.onehr_own_admin_login()
      AND NOT COALESCE((app.onehr_my_access() -> 'abilitiesOff') ? 'lm.gradeh', false)
  )
  SELECT e.id, n.full_name::text, a.department_name
  FROM d CROSS JOIN public.onehr_gradeh_person p
  JOIN public.review_cycle c ON c.tenant_id = p.tenant_id AND c.id = p.cycle_id AND c.status IN ('open', 'calibration')
  JOIN public.performance_onehr_cycle o ON o.tenant_id = c.tenant_id AND o.cycle_id = c.id
    AND o.policy ->> 'kind' = 'year_end' AND o.policy #> '{modules,gradeh}' = 'true'::jsonb
  JOIN public.employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL
    AND (e.terminated_on IS NULL OR e.terminated_on > d.today) AND NOT (e.id = ANY (app.import_pending_employment_ids()))
  JOIN public.person n ON n.tenant_id = e.tenant_id AND n.id = e.person_id AND n.voided_at IS NULL
  LEFT JOIN LATERAL (
    SELECT dep.name::text AS department_name FROM public.assignment s
    LEFT JOIN public.department dep ON dep.id = s.department_id AND dep.tenant_id = s.tenant_id
    WHERE s.employment_id = e.id AND s.tenant_id = e.tenant_id AND s.superseded_at IS NULL
      AND s.valid_from <= d.today AND (s.valid_to IS NULL OR s.valid_to > d.today)
    ORDER BY s.valid_from DESC LIMIT 1) a ON true
  WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
    AND p.appraiser_employment_id IN (SELECT me.id FROM me)
    AND NOT app.onehr_own_employment(p.employment_id)
    AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_held x
      WHERE x.tenant_id = p.tenant_id AND x.cycle_id = p.cycle_id AND x.employment_id = p.employment_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_appraisee_names(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_appraisee_names(uuid) TO ai_hr_app;
