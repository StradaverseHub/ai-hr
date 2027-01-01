-- Who the pending-work reader of Everyone's reminder passes over and why, for the super admin's list of who an email leaves
-- out. `seen` is the employments that reader (app.assessment_pending_work, 19042) has just answered for: the assessed, their
-- reviewers, moderators and open panels. Calibrators are added here, as that answer names them by login only.
-- `leavers` are the assessed who have left and were nobody else's reader, which that answer no longer holds.
-- An administrator's account is named whether or not that reader passes it over.
CREATE FUNCTION app.onehr_reminder_left_out_super(wanted_cycle uuid, seen uuid[]) RETURNS TABLE (user_id uuid, reason text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH cycle AS MATERIALIZED (
    SELECT c.id, c.tenant_id, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today FROM review_cycle c
    WHERE app.onehr_ye_super() AND c.id = wanted_cycle AND c.tenant_id = app.current_tenant_id() AND c.status IN ('open', 'calibration')
  ), candidates AS MATERIALIZED (
    SELECT id FROM unnest(seen) id WHERE id IS NOT NULL
    UNION SELECT e.id FROM cycle c JOIN performance_onehr_calibration s ON s.cycle_id = c.id AND s.tenant_id = c.tenant_id
      CROSS JOIN LATERAL unnest(s.reviewer_user_ids || app.onehr_calibration_seat_users(s.id)) uid
      JOIN app_user u ON u.id = uid AND u.tenant_id = s.tenant_id JOIN employment e ON e.person_id = u.person_id AND e.tenant_id = u.tenant_id
  ), leavers AS (
    SELECT r.employment_id AS id FROM cycle c JOIN performance_onehr_review r ON r.cycle_id = c.id AND r.tenant_id = c.tenant_id
    JOIN employment e ON e.id = r.employment_id AND e.tenant_id = r.tenant_id
    JOIN performance_assessment_participation t ON t.cycle_id = r.cycle_id AND t.employment_id = r.employment_id AND t.tenant_id = r.tenant_id
    WHERE e.terminated_on <= c.today AND (t.override = 'add' OR t.override IS NULL AND t.eligible_at_open)
      AND NOT EXISTS (SELECT 1 FROM candidates k WHERE k.id = r.employment_id)
  ), people AS (
    SELECT id, false AS gone FROM candidates UNION ALL SELECT id, true FROM leavers
  ), accounts AS (
    SELECT u.id, u.tenant_id, u.archived_at IS NOT NULL OR app.login_blocked(u.id) AS blocked,
      bool_and(k.gone OR coalesce(LEAST(e.resignation_date, e.last_working_date, e.terminated_on) < c.today, false)) AS gone,
      bool_and(e.blacklisted_at IS NOT NULL OR coalesce(LEAST(e.resignation_date, e.last_working_date, e.terminated_on) < c.today, false)) AS shut
    FROM cycle c JOIN people k ON true JOIN employment e ON e.id = k.id AND e.tenant_id = c.tenant_id
    JOIN app_user u ON u.person_id = e.person_id AND u.tenant_id = e.tenant_id GROUP BY u.id, u.tenant_id, u.archived_at
  )
  SELECT id, reason FROM (SELECT a.id, CASE WHEN a.gone THEN 'left' WHEN a.blocked OR a.shut THEN 'sign_in_blocked'
    WHEN EXISTS (SELECT 1 FROM role_assignment g WHERE g.tenant_id = a.tenant_id AND g.app_user_id = a.id
        AND g.role::text IN ('super_admin', 'hr_admin', 'bg_admin', 'bu_admin'))
      OR EXISTS (SELECT 1 FROM onehr_admin_role_holder w JOIN onehr_admin_role ar ON ar.tenant_id = w.tenant_id AND ar.id = w.role_id
        AND ar.retired_at IS NULL WHERE w.tenant_id = a.tenant_id AND w.app_user_id = a.id) THEN 'admin_account' END AS reason FROM accounts a) x
  WHERE reason IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_reminder_left_out_super(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_reminder_left_out_super(uuid, uuid[]) TO ai_hr_app;
