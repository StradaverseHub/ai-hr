-- The review follows a change of unit or grade. `company_id` and `grade` on performance_onehr_review are read everywhere
-- as the unit and grade of the person now: who administers it, unit KPI rosters, participation, weights by grade.
-- OneHR reads the person's own unit and grade there, a submitted part included, so an open review moves with them.

-- What this person's open reviews hold that a move must respect. `cycleKind` and `hodOpensAt` say whether unit KPIs can still be set up.
CREATE FUNCTION app.onehr_profile_review_state(p_employment uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH mine AS (
    SELECT r.review_id, y.policy FROM public.performance_onehr_review r
    JOIN public.review_cycle c ON c.id = r.cycle_id AND c.tenant_id = r.tenant_id AND c.status IN ('open', 'calibration')
    JOIN public.performance_onehr_cycle y ON y.cycle_id = r.cycle_id AND y.tenant_id = r.tenant_id
    WHERE r.tenant_id = app.current_tenant_id() AND r.employment_id = p_employment)
  SELECT jsonb_build_object(
    'bandTiers', (SELECT coalesce(jsonb_agg(DISTINCT s.tier), '[]') FROM mine JOIN public.performance_onehr_calibration_entry x ON x.review_id = mine.review_id AND x.tenant_id = app.current_tenant_id()
      JOIN public.performance_onehr_calibration s ON s.id = x.session_id AND s.tenant_id = x.tenant_id WHERE x.performance IS NOT NULL OR x.potential IS NOT NULL),
    'released', EXISTS (SELECT 1 FROM mine JOIN public.performance_onehr_result f ON f.review_id = mine.review_id AND f.tenant_id = app.current_tenant_id()),
    'windows', (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('cycleKind', mine.policy->>'kind', 'hodOpensAt', mine.policy #>> '{windows,pm_hod,opensAt}')), '[]') FROM mine))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_review_state(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_review_state(uuid) TO ai_hr_app;--> statement-breakpoint

-- Write: the open reviews take Personnel's unit and grade. A closed or released one stays as it was, and so does the unit of one with a calibrated band.
CREATE FUNCTION app.onehr_profile_move_review(p_employment uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  moved jsonb;
BEGIN
  PERFORM app.onehr_profile_followed(p_employment);
  -- The unit KPI pages take the same locks, so a save there and this move never cross.
  PERFORM pg_advisory_xact_lock(hashtextextended('bu-kpi:' || k.cycle_id || ':' || k.company_id, 0)) FROM (
    SELECT DISTINCT r.cycle_id, u.company_id FROM public.performance_onehr_review r
    JOIN public.employment e ON e.id = r.employment_id AND e.tenant_id = t CROSS JOIN LATERAL (VALUES (r.company_id), (e.company_id)) u(company_id)
    WHERE r.tenant_id = t AND r.employment_id = p_employment ORDER BY 1, 2) k;
  WITH mine AS (
    SELECT r.review_id, r.company_id AS old_company, r.grade AS old_grade,
      CASE WHEN EXISTS (SELECT 1 FROM public.performance_onehr_calibration_entry x WHERE x.tenant_id = t AND x.review_id = r.review_id AND (x.performance IS NOT NULL OR x.potential IS NOT NULL))
        THEN r.company_id ELSE e.company_id END AS new_company,
      coalesce(nullif(btrim(regexp_replace(g.code, '^JG\s*', '', 'i')), ''), r.grade) AS new_grade
    FROM public.performance_onehr_review r
    JOIN public.review_cycle c ON c.id = r.cycle_id AND c.tenant_id = t AND c.status IN ('open', 'calibration')
    JOIN public.performance_review pr ON pr.id = r.review_id AND pr.tenant_id = t AND pr.closed_at IS NULL
    JOIN public.employment e ON e.id = r.employment_id AND e.tenant_id = t
    LEFT JOIN public.job_grade g ON g.id = e.grade_id AND g.tenant_id = t
    WHERE r.tenant_id = t AND r.employment_id = p_employment
      AND NOT EXISTS (SELECT 1 FROM public.performance_onehr_result f WHERE f.tenant_id = t AND f.review_id = r.review_id)
    FOR UPDATE OF r
  ), done AS (
    UPDATE public.performance_onehr_review r SET company_id = m.new_company, grade = m.new_grade, revision = r.revision + 1
    FROM mine m WHERE r.tenant_id = t AND r.review_id = m.review_id AND (m.new_company, m.new_grade) IS DISTINCT FROM (m.old_company, m.old_grade)
    RETURNING r.review_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('reviewId', m.review_id, 'oldCompanyId', m.old_company, 'newCompanyId', m.new_company,
    'oldGrade', m.old_grade, 'newGrade', m.new_grade)), '[]') INTO moved FROM done JOIN mine m USING (review_id);
  RETURN moved;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_move_review(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_move_review(uuid) TO ai_hr_app;
