-- The insight on the Executive Chairman's Talent Box before this Year-End's first release: the latest Year-End released to leaders, or
-- else the newest one Group People's records hold, with the source named (OneHR `_chair_talent_view`, `_chair_history_people`).
-- It answers the same one reader as 20600 and no other: the holder of the seat, signed in as himself. Counts are all the page shows, so no
-- name, Employee ID or band leaves the database: a number, the group, unit, department and talent status, and the three years before it.
-- Once anybody's talent status of the active cycle is released to leaders it answers null, and the insight is that cycle's again.
-- Which earlier status may be read is one rule, moved out of app.onehr_chair_talent_past, whose own answer does not change.
-- Additive: two functions and one replaced, no table. Rollback: put 20600's function back, then drop the two.
CREATE FUNCTION app.onehr_chair_talent_rows(reach integer[], first_year integer, last_year integer, active_cycle integer)
RETURNS TABLE (subject_id integer, year integer, status text, performance text, potential text, imported boolean, cycle_id integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH released AS MATERIALIZED ( -- of two cycles in one year, the later one
    SELECT DISTINCT ON (r.subject_id, c.year) r.subject_id, c.year, c.id AS cycle_id
    FROM public.onehr_ye_leader_release r
      JOIN public.onehr_ye_cycle c ON c.tenant_id = r.tenant_id AND c.id = r.cycle_id AND c.half = 2 AND c.id IS DISTINCT FROM active_cycle
        AND c.year BETWEEN first_year AND last_year
    WHERE r.tenant_id = app.current_tenant_id() AND r.subject_id = ANY (reach) AND r.kind = 'talent'
    ORDER BY r.subject_id, c.year, c.id DESC
  ), own AS ( -- what was kept when the result was worked out
    SELECT r.subject_id, r.year, CASE WHEN pg_input_is_valid(t.detail, 'jsonb') THEN t.detail::jsonb->>'name' END AS status, pm.band AS performance, pot.band AS potential
    FROM released r
      LEFT JOIN public.onehr_ye_result_pin t ON t.tenant_id = app.current_tenant_id() AND t.cycle_id = r.cycle_id AND t.subject_id = r.subject_id AND t.kind = 'talent'
      LEFT JOIN public.onehr_ye_result_pin pm ON pm.tenant_id = app.current_tenant_id() AND pm.cycle_id = r.cycle_id AND pm.subject_id = r.subject_id AND pm.kind = 'pm'
      LEFT JOIN public.onehr_ye_result_pin pot ON pot.tenant_id = app.current_tenant_id() AND pot.cycle_id = r.cycle_id AND pot.subject_id = r.subject_id AND pot.kind = 'pot'
  ), record AS MATERIALIZED (
    SELECT h.subject_id, h.year, h.category, h.performance_band, h.potential_band, h.source = 'import' AS imported, h.ended_at IS NOT NULL AS ended
    FROM public.onehr_ye_talent_history h
    WHERE h.tenant_id = app.current_tenant_id() AND h.subject_id = ANY (reach) AND h.year BETWEEN first_year AND last_year
  ), past AS (
    SELECT h.subject_id, h.year, h.category AS status, h.performance_band AS performance, h.potential_band AS potential, true AS imported
    FROM record h WHERE h.imported AND NOT h.ended
    UNION ALL
    SELECT o.subject_id, o.year, COALESCE(o.status, h.category), COALESCE(o.performance, h.performance_band), COALESCE(o.potential, h.potential_band), false
    FROM own o LEFT JOIN record h ON h.subject_id = o.subject_id AND h.year = o.year
    WHERE h.subject_id IS NULL OR NOT h.ended AND NOT h.imported
  )
  SELECT p.subject_id, p.year, p.status, CASE WHEN b.both THEN p.performance END, CASE WHEN b.both THEN p.potential END, p.imported, r.cycle_id
  FROM past p CROSS JOIN LATERAL (SELECT p.performance IN ('UA', 'BE', 'ME', 'AE', 'OU') AND p.potential IN ('Low', 'Mid', 'High') AS both) b
    LEFT JOIN released r ON r.subject_id = p.subject_id AND r.year = p.year
  WHERE p.status IN ('PIP/Improvement', 'Solid Core', 'Star', 'Super Star')
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_chair_talent_past(for_insight boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH seat AS MATERIALIZED (
    SELECT c.chair FROM (SELECT (app.onehr_chair_state()->>'chair')::uuid AS chair) c
    WHERE c.chair IS NOT NULL AND app.current_agent_principal() IS NULL AND app.current_user_id() IS NOT NULL AND app.onehr_own_employment(c.chair)
      AND for_insight IS NOT NULL AND (for_insight OR app.onehr_chair_talent_on())
  ), act AS MATERIALIZED (
    SELECT c.id, COALESCE(c.year, substring(c.name FROM '\m(20\d\d)\M')::integer) AS year FROM public.onehr_ye_cycle c
    WHERE c.tenant_id = app.current_tenant_id() AND c.is_active = 1 ORDER BY c.id LIMIT 1
  ), span AS MATERIALIZED ( -- the years that may be read; none when the active cycle's year is not known
    SELECT CASE WHEN for_insight THEN act.year - 3 ELSE 0 END AS first, act.year - 1 AS last, act.id AS active FROM act WHERE act.year IS NOT NULL
    UNION ALL SELECT 0, 9999, NULL WHERE NOT for_insight AND NOT EXISTS (SELECT 1 FROM act)
  ), reach AS MATERIALIZED (
    SELECT p.id FROM public.onehr_ye_person p CROSS JOIN seat CROSS JOIN span
    WHERE p.tenant_id = app.current_tenant_id() AND p.role <> 'admin' AND p.left_at IS NULL AND COALESCE(p.business_group, '') <> ''
      AND p.employment_id IS DISTINCT FROM seat.chair
      AND CASE WHEN for_insight THEN EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r WHERE r.tenant_id = p.tenant_id AND r.cycle_id = span.active
          AND r.subject_id = p.id AND r.kind = 'talent')
        ELSE COALESCE(p.is_demo, 0) = 0 AND CASE WHEN btrim(p.job_grade) ~ '^[0-9]{1,4}$' THEN btrim(p.job_grade)::integer >= 12 ELSE false END END
  ), shown AS MATERIALIZED (
    SELECT s.* FROM span CROSS JOIN LATERAL app.onehr_chair_talent_rows((SELECT array_agg(reach.id) FROM reach), span.first, span.last, span.active) s
  )
  SELECT jsonb_build_object(
    'ref', COALESCE((SELECT max(s.year) FROM shown s WHERE NOT s.imported), (SELECT max(s.year) FROM shown s)),
    'rows', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.subject_id, 'year', s.year, 'status', s.status, 'performance', s.performance,
      'potential', s.potential, 'imported', s.imported) ORDER BY s.subject_id, s.year DESC), '[]'::jsonb) FROM shown s))
  FROM seat
$$;--> statement-breakpoint
CREATE FUNCTION app.onehr_chair_talent_last() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH seat AS MATERIALIZED (
    SELECT c.chair FROM (SELECT (app.onehr_chair_state()->>'chair')::uuid AS chair) c
    WHERE c.chair IS NOT NULL AND app.current_agent_principal() IS NULL AND app.current_user_id() IS NOT NULL AND app.onehr_own_employment(c.chair)
  ), act AS MATERIALIZED (
    SELECT c.id, c.name, c.half, COALESCE(c.year, substring(c.name FROM '\m(20\d\d)\M')::integer) AS year FROM public.onehr_ye_cycle c
    WHERE c.tenant_id = app.current_tenant_id() AND c.is_active = 1 ORDER BY c.id LIMIT 1
  ), span AS MATERIALIZED ( -- years before the active cycle's; none when its year is not known or something of it is released
    SELECT act.year - 1 AS last, act.id AS active FROM act WHERE act.year IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r
      WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = act.id AND r.kind = 'talent')
    UNION ALL SELECT 9999, NULL WHERE NOT EXISTS (SELECT 1 FROM act)
  ), reach AS MATERIALIZED ( -- the people of his talent chat (app.onehr_chair_talent_people)
    SELECT p.id, p.business_group, p.company, p.department FROM public.onehr_ye_person p CROSS JOIN seat
    WHERE p.tenant_id = app.current_tenant_id() AND p.role <> 'admin' AND p.left_at IS NULL AND COALESCE(p.business_group, '') <> ''
      AND COALESCE(p.is_demo, 0) = 0 AND p.employment_id IS DISTINCT FROM seat.chair
      AND CASE WHEN btrim(p.job_grade) ~ '^[0-9]{1,4}$' THEN btrim(p.job_grade)::integer >= 12 ELSE false END
  ), shown AS MATERIALIZED (
    SELECT s.* FROM span CROSS JOIN LATERAL app.onehr_chair_talent_rows((SELECT array_agg(reach.id) FROM reach), 0, span.last, span.active) s
  ), pick AS MATERIALIZED ( -- released to leaders first, whatever the year of the records
    SELECT s.year, s.cycle_id FROM shown s WHERE s.cycle_id IS NOT NULL OR s.imported
    ORDER BY (s.cycle_id IS NOT NULL) DESC, s.year DESC, s.cycle_id DESC LIMIT 1
  ), members AS MATERIALIZED (
    SELECT s.subject_id, s.status FROM pick JOIN shown s ON s.year = pick.year AND CASE WHEN pick.cycle_id IS NULL THEN s.imported ELSE s.cycle_id = pick.cycle_id END
  )
  SELECT jsonb_build_object('year', pick.year, 'records', pick.cycle_id IS NULL,
    'label', (SELECT c.name FROM public.onehr_ye_cycle c WHERE c.tenant_id = app.current_tenant_id() AND c.id = pick.cycle_id),
    'released_at', (SELECT min(r.released_at) FROM public.onehr_ye_leader_release r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = pick.cycle_id AND r.kind = 'talent'),
    'next', COALESCE((SELECT act.name FROM act WHERE act.half = 2), (SELECT c.name FROM public.onehr_ye_cycle c
      WHERE c.tenant_id = app.current_tenant_id() AND c.half = 2 AND c.year > pick.year ORDER BY c.year DESC, c.id LIMIT 1)),
    'people', (SELECT jsonb_agg(jsonb_build_object('id', m.subject_id, 'group', reach.business_group, 'company', reach.company,
      'department', reach.department, 'status', m.status) ORDER BY m.subject_id) FROM members m JOIN reach ON reach.id = m.subject_id),
    'past', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.subject_id, 'year', s.year, 'status', s.status) ORDER BY s.subject_id, s.year DESC), '[]'::jsonb)
      FROM shown s JOIN members m ON m.subject_id = s.subject_id WHERE s.year BETWEEN pick.year - 3 AND pick.year - 1))
  FROM seat CROSS JOIN pick
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_talent_rows(integer[], integer, integer, integer) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_talent_last() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chair_talent_last() TO ai_hr_app;
