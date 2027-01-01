-- Earlier Year-Ends' talent status for the Executive Chairman's talent chat and the insight on his Talent Box (OneHR `_ec_history`,
-- `_chair_insight_history`). It answers the holder of the seat, signed in as himself; his delegate, a Group Chief, an admin, an agent and
-- everyone else get null. The chat's answer also needs the chat's own switch. No other page calls it.
--
-- Whom it covers: for the chat, the people of app.onehr_chair_talent_people(); for the insight, the people of the active Year-End
-- already released to leaders, and the three years before it. Which years: only years before the active cycle's. HR's imported record
-- is read as it stands; OneHR's own result only once that person's talent status of that Year-End was released to leaders. A record
-- taken back is read by nobody. Both bands or neither. "ref" is the newest such Year-End, used while the active one has nothing released.
-- Additive: one function, no table. Rollback: drop it.
CREATE FUNCTION app.onehr_chair_talent_past(for_insight boolean) RETURNS jsonb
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
  ), released AS MATERIALIZED ( -- of two cycles in one year, the later one
    SELECT DISTINCT ON (r.subject_id, c.year) r.subject_id, c.year, c.id AS cycle_id
    FROM span CROSS JOIN reach JOIN public.onehr_ye_leader_release r ON r.tenant_id = app.current_tenant_id() AND r.subject_id = reach.id AND r.kind = 'talent'
      JOIN public.onehr_ye_cycle c ON c.tenant_id = r.tenant_id AND c.id = r.cycle_id AND c.half = 2 AND c.id IS DISTINCT FROM span.active
        AND c.year BETWEEN span.first AND span.last
    ORDER BY r.subject_id, c.year, c.id DESC
  ), own AS ( -- what was kept when the result was worked out
    SELECT r.subject_id, r.year, CASE WHEN pg_input_is_valid(t.detail, 'jsonb') THEN t.detail::jsonb->>'name' END AS status, pm.band AS performance, pot.band AS potential
    FROM released r
      LEFT JOIN public.onehr_ye_result_pin t ON t.tenant_id = app.current_tenant_id() AND t.cycle_id = r.cycle_id AND t.subject_id = r.subject_id AND t.kind = 'talent'
      LEFT JOIN public.onehr_ye_result_pin pm ON pm.tenant_id = app.current_tenant_id() AND pm.cycle_id = r.cycle_id AND pm.subject_id = r.subject_id AND pm.kind = 'pm'
      LEFT JOIN public.onehr_ye_result_pin pot ON pot.tenant_id = app.current_tenant_id() AND pot.cycle_id = r.cycle_id AND pot.subject_id = r.subject_id AND pot.kind = 'pot'
  ), record AS MATERIALIZED (
    SELECT h.subject_id, h.year, h.category, h.performance_band, h.potential_band, h.source = 'import' AS imported, h.ended_at IS NOT NULL AS ended
    FROM span CROSS JOIN reach JOIN public.onehr_ye_talent_history h ON h.tenant_id = app.current_tenant_id() AND h.subject_id = reach.id
      AND h.year BETWEEN span.first AND span.last
  ), past AS (
    SELECT h.subject_id, h.year, h.category AS status, h.performance_band AS performance, h.potential_band AS potential, true AS imported
    FROM record h WHERE h.imported AND NOT h.ended
    UNION ALL
    SELECT o.subject_id, o.year, COALESCE(o.status, h.category), COALESCE(o.performance, h.performance_band), COALESCE(o.potential, h.potential_band), false
    FROM own o LEFT JOIN record h ON h.subject_id = o.subject_id AND h.year = o.year
    WHERE h.subject_id IS NULL OR NOT h.ended AND NOT h.imported
  ), shown AS MATERIALIZED (
    SELECT p.subject_id, p.year, p.status, p.imported, CASE WHEN b.both THEN p.performance END AS performance, CASE WHEN b.both THEN p.potential END AS potential
    FROM past p CROSS JOIN LATERAL (SELECT p.performance IN ('UA', 'BE', 'ME', 'AE', 'OU') AND p.potential IN ('Low', 'Mid', 'High') AS both) b
    WHERE p.status IN ('PIP/Improvement', 'Solid Core', 'Star', 'Super Star')
  )
  SELECT jsonb_build_object(
    'ref', COALESCE((SELECT max(s.year) FROM shown s WHERE NOT s.imported), (SELECT max(s.year) FROM shown s)),
    'rows', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.subject_id, 'year', s.year, 'status', s.status, 'performance', s.performance,
      'potential', s.potential, 'imported', s.imported) ORDER BY s.subject_id, s.year DESC), '[]'::jsonb) FROM shown s))
  FROM seat
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_talent_past(boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chair_talent_past(boolean) TO ai_hr_app;
