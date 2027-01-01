-- As in OneHR: someone who has left is off their head of department's Grade H page, its counts and its sign-off. Nothing is deleted.
--
-- Additive: 19905's function with the same columns. Applies as the restricted owner.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_hod_mine(wanted_cycle uuid) RETURNS TABLE (employment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH me AS MATERIALIZED (
    SELECT e.id FROM app_user u JOIN employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id
    WHERE (SELECT app.onehr_gradeh_hod_role()) AND u.id = app.current_user_id() AND u.tenant_id = app.current_tenant_id()
      AND e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  )
  SELECT DISTINCT k.employment_id FROM app.onehr_gradeh_hods(wanted_cycle) k
  JOIN review_cycle c ON c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status IN ('open', 'calibration')
  JOIN employment s ON s.tenant_id = c.tenant_id AND s.id = k.employment_id AND s.voided_at IS NULL
    AND (s.terminated_on IS NULL OR s.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  WHERE k.hod_employment_id IN (SELECT me.id FROM me) AND NOT app.onehr_own_employment(k.employment_id)
    AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = c.tenant_id AND x.cycle_id = c.id AND x.employment_id = k.employment_id)
$$;
