-- OneHR: who the two Grade H progress emails leave out and why, for the super admin's list. It names, by account, the heads of
-- department and BU CEOs that the readers of 19967 do not return: a leader who has left (`left`), a closed login
-- (`sign_in_blocked`), an admin account (`admin_account`), the Executive Chairman (`chair`, an employment), a Grade H right
-- switched off (`role_off`) and a BU CEO whose units are all signed off or released (`nothing_to_do`). Ids and reasons only.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.
CREATE FUNCTION app.onehr_gradeh_progress_left_out_super(wanted_cycle uuid, chair uuid) RETURNS TABLE (user_id uuid, kind text, reason text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH cycle AS MATERIALIZED (
    SELECT c.id, c.tenant_id, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today FROM review_cycle c
    WHERE app.onehr_ye_super() AND c.id = wanted_cycle AND c.tenant_id = app.current_tenant_id() AND c.status IN ('open', 'calibration')
  ), listed AS MATERIALIZED (
    SELECT l.employment_id, l.company_id, l.hod_employment_id FROM cycle c CROSS JOIN LATERAL app.onehr_gradeh_lines(c.id) l
  ), seats AS MATERIALIZED (
    SELECT s.company_id, h.person_id, s.seat_type::text AS seat, h.voided_at IS NOT NULL OR coalesce(h.terminated_on <= c.today, false) AS gone
    FROM cycle c JOIN performance_leader_seat s ON s.tenant_id = c.tenant_id AND s.seat_type::text IN ('bu_ceo', 'bg_ceo')
      AND s.ended_at IS NULL AND s.valid_from <= c.today AND (s.valid_to IS NULL OR s.valid_to > c.today)
    JOIN employment h ON h.tenant_id = s.tenant_id AND h.id = s.holder_employment_id
  ), held AS (
    -- The heads of department of the listed people. A BU or BG CEO holds no head of department role.
    SELECT 'hod' AS kind, k.person_id, k.voided_at IS NOT NULL OR coalesce(k.terminated_on <= c.today, false) AS gone, false AS finished
    FROM cycle c JOIN listed l ON true
    JOIN employment e ON e.tenant_id = c.tenant_id AND e.id = l.employment_id
    JOIN onehr_gradeh_person p ON p.tenant_id = c.tenant_id AND p.cycle_id = c.id AND p.employment_id = l.employment_id
    JOIN employment k ON k.tenant_id = c.tenant_id AND k.id IN (l.hod_employment_id, p.hod2_employment_id) AND k.person_id <> e.person_id
    WHERE NOT EXISTS (SELECT 1 FROM seats s WHERE s.person_id = k.person_id AND NOT s.gone)
    UNION ALL
    SELECT 'buceo', s.person_id, s.gone,
      EXISTS (SELECT 1 FROM onehr_gradeh_bu_signoff b WHERE b.tenant_id = c.tenant_id AND b.cycle_id = c.id AND b.company_id = s.company_id)
        OR EXISTS (SELECT 1 FROM onehr_gradeh_release b WHERE b.tenant_id = c.tenant_id AND b.cycle_id = c.id AND b.company_id = s.company_id)
    FROM cycle c JOIN seats s ON s.seat = 'bu_ceo' WHERE s.company_id IN (SELECT l.company_id FROM listed l)
  ), leaders AS (
    SELECT h.kind, h.person_id, bool_and(h.gone) AS gone, bool_and(h.finished) AS finished FROM held h GROUP BY h.kind, h.person_id
  )
  SELECT x.id, x.kind, x.reason FROM (
    SELECT u.id, l.kind, CASE
      WHEN l.gone OR n.voided_at IS NOT NULL THEN 'left'
      WHEN u.archived_at IS NOT NULL OR app.login_blocked(u.id) THEN 'sign_in_blocked'
      WHEN EXISTS (SELECT 1 FROM role_assignment a WHERE a.tenant_id = u.tenant_id AND a.app_user_id = u.id
          AND a.role::text IN ('super_admin', 'hr_admin', 'bg_admin', 'bu_admin'))
        OR EXISTS (SELECT 1 FROM onehr_admin_role_holder w JOIN onehr_admin_role ar ON ar.tenant_id = w.tenant_id AND ar.id = w.role_id
          AND ar.retired_at IS NULL WHERE w.tenant_id = u.tenant_id AND w.app_user_id = u.id) THEN 'admin_account'
      WHEN EXISTS (SELECT 1 FROM employment e WHERE e.tenant_id = u.tenant_id AND e.id = chair AND e.person_id = l.person_id) THEN 'executive_chairman'
      WHEN EXISTS (SELECT 1 FROM onehr_leader_ability a WHERE a.tenant_id = u.tenant_id AND NOT a.allowed
          AND a.ability = CASE l.kind WHEN 'hod' THEN 'hod.gradeh' ELSE 'bu.gradeh' END) THEN 'role_off'
      WHEN l.finished THEN 'nothing_to_do'
    END AS reason
    FROM cycle c JOIN leaders l ON true
    JOIN app_user u ON u.tenant_id = c.tenant_id AND u.person_id = l.person_id
    JOIN person n ON n.tenant_id = u.tenant_id AND n.id = u.person_id
  ) x WHERE x.reason IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_progress_left_out_super(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_progress_left_out_super(uuid, uuid) TO ai_hr_app;
