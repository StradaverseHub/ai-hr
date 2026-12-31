-- The people rated on paper for a cycle, as the admin's list and the results file show them: the bands that stand, later moves
-- included, with who rated them and when. The super admin's alone; anyone else gets nobody. `here`: they have not left.
CREATE FUNCTION app.onehr_gradeh_offline_people(wanted_cycle uuid)
  RETURNS TABLE (employment_id uuid, perf text, pot text, title text, remark text, rater uuid, rater_name text, rated_on date, here boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.employment_id, s.perf, s.pot,
    (SELECT p.title FROM app.onehr_assignment a JOIN "position" p ON p.tenant_id = a.tenant_id AND p.id = a.position_id
      WHERE a.tenant_id = e.tenant_id AND a.employment_id = e.id AND a.superseded_at IS NULL AND a.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
        AND (a.valid_to IS NULL OR a.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY a.valid_from DESC, a.id LIMIT 1)::text,
    o.remark, o.rated_by_employment_id, n.full_name::text, o.rated_on,
    e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
  FROM app.onehr_gradeh_offline_standing(wanted_cycle, NULL, NULL) s
  JOIN onehr_gradeh_offline_result o ON o.tenant_id = app.current_tenant_id() AND o.cycle_id = wanted_cycle
    AND o.employment_id = s.employment_id AND o.status = 'current'
  JOIN employment e ON e.tenant_id = o.tenant_id AND e.id = o.employment_id
  LEFT JOIN employment b ON b.tenant_id = o.tenant_id AND b.id = o.rated_by_employment_id
  LEFT JOIN person n ON n.tenant_id = b.tenant_id AND n.id = b.person_id
  WHERE app.onehr_ye_super()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_offline_people(uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_offline_people(uuid) TO ai_hr_app;
