-- The talent pool's year box (OneHR onehr_talent.py year_box): one released Year-End's nine boxes for the caller's own people, read
-- only, and its line in the activity log. The door is the talent pool's: a ticked BU CEO or BG CEO seat, the people of
-- app.onehr_talent_pool_scope() as it stands today (never the caller), and a Year-End released to leaders. This is the only page
-- that reads an earlier year's talent status. Additive: three functions, no table. Rollback: drop them.

-- 0. Whether this login has the box: the talent pool, and not the Executive Chairman, whose own Talent Box is another page.
CREATE FUNCTION app.onehr_talent_pool_box_open() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_talent_pool_open() AND EXISTS (
    SELECT 1 FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id() AND p.id = app.onehr_ye_me()
      AND p.employment_id IS DISTINCT FROM (app.onehr_chair_state()->>'chair')::uuid
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_app_setting a WHERE a.tenant_id = p.tenant_id AND a.key = 'exec_chair_id' AND btrim(a.value) = p.id::text))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_pool_box_open() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_talent_pool_box_open() TO ai_hr_app;--> statement-breakpoint

-- 1. The box's facts. Null = not found: no box for this login, a pool year
-- that is not one of theirs, or a year not offered. Years offered: the pool year, and each year before it in which someone has a
-- status and both bands. An earlier year comes from HR's imported record (both bands or neither), else from OneHR's own result once
-- that person's talent status was released to leaders, each band only with its own release: the bands and unit kept on the result
-- pin, else the record's bands. An imported year keeps no unit, so today's stands. A record taken back is read by nobody.
-- The pool year's own bands are not here ("performance" and "potential" are null): they come from the one released-band reader.
CREATE FUNCTION app.onehr_talent_pool_year_box(pool_cycle integer, wanted_year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH top AS MATERIALIZED (
    SELECT y.cycle_id, y.year, y.released_at FROM app.onehr_talent_pool_years() y WHERE app.onehr_talent_pool_box_open() AND y.cycle_id = pool_cycle
  ), scope AS MATERIALIZED (
    SELECT p.id, p.full_name, p.job_title, p.department, p.business_group, p.company
    FROM top CROSS JOIN app.onehr_talent_pool_scope() s JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.id = s.subject_id
  ), released AS MATERIALIZED (
    -- Each person's talent releases to leaders, a Year-End up to the pool year; of two cycles in one year, the later one.
    SELECT DISTINCT ON (r.subject_id, c.year) r.subject_id, c.year, c.id AS cycle_id, r.released_at
    FROM scope JOIN public.onehr_ye_leader_release r ON r.tenant_id = app.current_tenant_id() AND r.subject_id = scope.id AND r.kind = 'talent'
      JOIN public.onehr_ye_cycle c ON c.tenant_id = r.tenant_id AND c.id = r.cycle_id AND c.half = 2
      JOIN top ON c.year < top.year OR c.id = top.cycle_id
    ORDER BY r.subject_id, c.year, c.id DESC
  ), own AS (
    SELECT r.subject_id, r.year, CASE WHEN pg_input_is_valid(t.detail, 'jsonb') THEN t.detail::jsonb->>'name' END AS status,
      t.business_group, t.company, pm.band AS performance, pot.band AS potential,
      EXISTS (SELECT 1 FROM public.onehr_ye_leader_release l WHERE l.tenant_id = app.current_tenant_id() AND l.cycle_id = r.cycle_id
        AND l.subject_id = r.subject_id AND l.kind = 'pm') AS pm_out,
      EXISTS (SELECT 1 FROM public.onehr_ye_leader_release l WHERE l.tenant_id = app.current_tenant_id() AND l.cycle_id = r.cycle_id
        AND l.subject_id = r.subject_id AND l.kind = 'pot') AS pot_out
    FROM released r
      LEFT JOIN public.onehr_ye_result_pin t ON t.tenant_id = app.current_tenant_id() AND t.cycle_id = r.cycle_id AND t.subject_id = r.subject_id AND t.kind = 'talent'
      LEFT JOIN public.onehr_ye_result_pin pm ON pm.tenant_id = app.current_tenant_id() AND pm.cycle_id = r.cycle_id AND pm.subject_id = r.subject_id AND pm.kind = 'pm'
      LEFT JOIN public.onehr_ye_result_pin pot ON pot.tenant_id = app.current_tenant_id() AND pot.cycle_id = r.cycle_id AND pot.subject_id = r.subject_id AND pot.kind = 'pot'
  ), record AS (
    SELECT h.subject_id, h.year, h.category, h.performance_band, h.potential_band, h.source = 'import' AS imported, h.ended_at IS NOT NULL AS ended
    FROM top CROSS JOIN scope JOIN public.onehr_ye_talent_history h ON h.tenant_id = app.current_tenant_id() AND h.subject_id = scope.id AND h.year < top.year
  ), past AS (
    SELECT h.subject_id, h.year, h.category AS status, CASE WHEN b.both THEN h.performance_band END AS performance,
      CASE WHEN b.both THEN h.potential_band END AS potential, NULL::text AS business_group, NULL::text AS company, true AS kept
    FROM record h CROSS JOIN LATERAL (SELECT h.performance_band IN ('UA', 'BE', 'ME', 'AE', 'OU') AND h.potential_band IN ('Low', 'Mid', 'High') AS both) b
    WHERE h.imported AND NOT h.ended
    UNION ALL
    SELECT o.subject_id, o.year, coalesce(o.status, h.category), CASE WHEN o.pm_out THEN coalesce(o.performance, h.performance_band) END,
      CASE WHEN o.pot_out THEN coalesce(o.potential, h.potential_band) END, o.business_group, o.company, false
    FROM own o CROSS JOIN top LEFT JOIN record h ON h.subject_id = o.subject_id AND h.year = o.year
    WHERE o.year < top.year AND (h.subject_id IS NULL OR NOT h.ended AND NOT h.imported)
  ), result AS MATERIALIZED (
    SELECT * FROM past WHERE past.status IN ('PIP/Improvement', 'Solid Core', 'Star', 'Super Star')
    UNION ALL
    SELECT o.subject_id, o.year, o.status, NULL, NULL, NULL, NULL, false FROM own o JOIN top ON top.year = o.year
    WHERE o.status IN ('PIP/Improvement', 'Solid Core', 'Star', 'Super Star')
  ), offered AS MATERIALIZED (
    SELECT top.year FROM top
    UNION
    SELECT r.year FROM result r WHERE r.performance IN ('UA', 'BE', 'ME', 'AE', 'OU') AND r.potential IN ('Low', 'Mid', 'High')
  ), pick AS (
    SELECT o.year FROM offered o CROSS JOIN top WHERE o.year = coalesce(wanted_year, top.year)
  ), shown AS (
    SELECT s.id, s.full_name, s.job_title, s.department, r.status, r.performance, r.potential, coalesce(r.kept, false) AS kept,
      CASE WHEN r.company IS NULL THEN s.business_group ELSE r.business_group END AS business_group, coalesce(r.company, s.company) AS company
    FROM pick CROSS JOIN scope s LEFT JOIN result r ON r.subject_id = s.id AND r.year = pick.year
  )
  SELECT jsonb_build_object('year', pick.year, 'poolYear', top.year, 'years', (SELECT jsonb_agg(o.year ORDER BY o.year DESC) FROM offered o),
    'releasedAt', (SELECT max(r.released_at) FROM released r WHERE r.year = pick.year),
    'kept', (SELECT coalesce(bool_or(s.kept), false) FROM shown s),
    'units', (SELECT coalesce(jsonb_agg(jsonb_build_object('businessGroup', u.business_group, 'company', u.company, 'people', u.n)
        ORDER BY u.business_group, u.company), '[]')
      FROM (SELECT s.business_group, s.company, count(*) AS n FROM shown s GROUP BY s.business_group, s.company) u),
    'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.full_name, 'title', s.job_title, 'department', s.department,
        'businessGroup', s.business_group, 'company', s.company, 'status', s.status, 'performance', s.performance, 'potential', s.potential,
        'inPool', EXISTS (SELECT 1 FROM jsonb_array_elements(p.pool->'people') x WHERE (x->>'id')::integer = s.id)) ORDER BY s.id), '[]')
      FROM shown s WHERE s.status IS NOT NULL))
  FROM pick CROSS JOIN top CROSS JOIN LATERAL (SELECT app.onehr_talent_pool(top.cycle_id) AS pool) p
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_pool_year_box(integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_talent_pool_year_box(integer, integer) TO ai_hr_app;--> statement-breakpoint

-- 2. Its log line: who looked, at which year, unit and box, and how many people it showed. Written only for a year and unit the
-- box offers this caller, and never for more people than it holds. False when there is nothing to log. No reader is added.
CREATE FUNCTION app.onehr_talent_pool_box_log(pool_cycle integer, wanted_year integer, unit text, box text, people integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  got jsonb;
BEGIN
  IF box IS NOT NULL AND box !~ '^[123],[123]$' THEN RAISE EXCEPTION 'onehr_talent_pool_box_unknown' USING ERRCODE = '22023'; END IF;
  got := app.onehr_talent_pool_year_box(pool_cycle, wanted_year);
  IF got IS NULL OR people IS NULL OR people < 0 OR people > jsonb_array_length(got->'people') THEN RETURN false; END IF;
  IF unit IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(got->'units') u WHERE u->>'company' = unit) THEN RETURN false; END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (app.current_tenant_id(), app.onehr_ye_me(), 'talent_pool_view', 'Talent Box ' || (got->>'year') || coalesce(', ' || unit, '')
      || coalesce(', box ' || box, '') || ': ' || people || ' people');
  RETURN true;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_pool_box_log(integer, integer, text, text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_talent_pool_box_log(integer, integer, text, text, integer) TO ai_hr_app;
