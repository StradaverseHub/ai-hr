-- What the Executive Chairman's review page reads (OneHR `_chair_people`). One function, answering only the holder of the
-- seat; NULL for everyone else, his delegate included. No policy changes, so no other page reads more than before.
-- It returns rows, never a band and never a decision: the population rule, the joined units and the final bands stay with
-- their one home in the application. Nobody's name, number or job title is in it unless their talent status is released to
-- leaders in the active cycle, and never his own. No date of anyone's confirmation: only whether it has come.
-- In a cycle that is not a Year-End, or has no potential result, it holds the cycle and nobody.
CREATE FUNCTION app.onehr_ye_chair_read() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH t AS MATERIALIZED (SELECT app.current_tenant_id() AS id),
  seat AS MATERIALIZED (
    SELECT c.chair FROM (SELECT (app.onehr_chair_state()->>'chair')::uuid AS chair) c
    WHERE c.chair IS NOT NULL AND app.onehr_own_employment(c.chair)
  ), me AS MATERIALIZED (
    SELECT p.id FROM public.onehr_ye_person p, seat, t WHERE p.tenant_id = t.id AND p.employment_id = seat.chair
  ), cy AS MATERIALIZED (
    SELECT c.* FROM public.onehr_ye_cycle c, t WHERE c.tenant_id = t.id AND c.is_active = 1 ORDER BY c.id LIMIT 1
  ), live AS MATERIALIZED ( -- the cycle, only when it has a talent status to show
    SELECT cy.id FROM cy WHERE COALESCE(cy.half, 2) = 2 AND COALESCE(cy.no_potential, 0) = 0
  ), rel AS MATERIALIZED (
    SELECT r.subject_id, r.released_at FROM public.onehr_ye_leader_release r, t, live
    WHERE r.tenant_id = t.id AND r.cycle_id = live.id AND r.kind = 'talent'
  ), come AS MATERIALIZED ( -- the rule of app.onehr_ye_confirmed (18151)
    SELECT p.id FROM public.onehr_ye_person p JOIN public.employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL, t
    WHERE p.tenant_id = t.id AND COALESCE(e.final_confirmation_date, e.extended_confirmation_date, e.confirmation_date)
      <= (statement_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
  ), people AS (
    SELECT p.id, p.role, p.business_group, p.company, p.department, p.job_grade, p.manager_id, p.left_at, p.is_demo,
      p.user_role_id, p.years_of_service, p.id IN (SELECT come.id FROM come) AS confirmed, shown.yes AS released,
      CASE WHEN shown.yes THEN p.full_name END AS full_name, CASE WHEN shown.yes THEN p.employee_id END AS employee_id,
      CASE WHEN shown.yes THEN p.job_title END AS job_title
    FROM public.onehr_ye_person p CROSS JOIN t CROSS JOIN live
    CROSS JOIN LATERAL (SELECT p.id IN (SELECT rel.subject_id FROM rel) AND p.id NOT IN (SELECT me.id FROM me) AS yes) shown
    WHERE p.tenant_id = t.id AND p.role <> 'admin' AND p.left_at IS NULL AND COALESCE(p.business_group, '') <> ''
  )
  SELECT jsonb_build_object(
    'me', (SELECT min(me.id) FROM me),
    'cycle', (SELECT jsonb_build_object('id', cy.id, 'name', cy.name, 'year', cy.year, 'half', cy.half, 'is_active', cy.is_active,
      'no_potential', cy.no_potential, 'min_job_grade', cy.min_job_grade) FROM cy),
    'open', EXISTS (SELECT 1 FROM live),
    'released_at', (SELECT min(rel.released_at) FROM rel),
    'people', (SELECT COALESCE(jsonb_agg(to_jsonb(people) ORDER BY people.id), '[]') FROM people),
    'exclusions', (SELECT COALESCE(jsonb_agg(jsonb_build_object('cycle_id', x.cycle_id, 'business_group', x.business_group, 'company', x.company,
      'department', x.department)), '[]') FROM public.onehr_ye_cycle_exclusion x, t, live WHERE x.tenant_id = t.id AND x.cycle_id = live.id),
    'offline', (SELECT COALESCE(jsonb_agg(jsonb_build_object('cycle_id', o.cycle_id, 'subject_id', o.subject_id, 'scope', o.scope, 'status', o.status)), '[]')
      FROM public.onehr_ye_offline_result o, t, live WHERE o.tenant_id = t.id AND o.cycle_id = live.id AND o.scope = 'pmtm' AND o.status = 'current'),
    'participants', (SELECT COALESCE(jsonb_agg(jsonb_build_object('cycle_id', c.cycle_id, 'subject_id', c.subject_id, 'mode', c.mode)), '[]')
      FROM public.onehr_ye_cycle_participant c, t, live WHERE c.tenant_id = t.id AND c.cycle_id = live.id),
    'roles', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', r.id, 'builtin', r.builtin)), '[]') FROM public.onehr_ye_user_role r, t WHERE r.tenant_id = t.id),
    'role_modules', (SELECT COALESCE(jsonb_agg(jsonb_build_object('role_id', m.role_id, 'module', m.module)), '[]')
      FROM public.onehr_ye_user_role_module m, t WHERE m.tenant_id = t.id),
    'settings', (SELECT COALESCE(jsonb_agg(jsonb_build_object('key', a.key, 'value', a.value)), '[]')
      FROM public.onehr_ye_app_setting a, t WHERE a.tenant_id = t.id AND a.key = 'urole_service_counts'),
    'joins', (SELECT COALESCE(jsonb_agg(jsonb_build_object('cycle_id', j.cycle_id, 'business_group', j.business_group, 'company', j.company,
      'lead', j.lead, 'curve_of', j.curve_of)), '[]') FROM public.onehr_ye_calib_unit_join j, t, live WHERE j.tenant_id = t.id AND j.cycle_id = live.id),
    'unit_locks', (SELECT COALESCE(jsonb_agg(DISTINCT jsonb_build_object('business_group', l.business_group, 'company', l.company)), '[]')
      FROM public.onehr_ye_bu_lock l, t, live WHERE l.tenant_id = t.id AND (l.period_id = live.id OR l.cycle_id = live.id) AND l.locked_at IS NOT NULL),
    -- groups locked whole: both axes at the BG CEO's tier
    'whole_locks', (SELECT COALESCE(jsonb_agg(w.scope_key), '[]') FROM (SELECT s.scope_key FROM public.onehr_ye_calib_session s, t, live
      WHERE s.tenant_id = t.id AND s.cycle_id = live.id AND s.tier = 'bgceo' AND s.locked_at IS NOT NULL
      GROUP BY s.scope_key HAVING count(DISTINCT s.axis) = 2) w))
  FROM seat
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_chair_read() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_chair_read() TO ai_hr_app;
