-- OneHR: the figures behind the Grade H progress email (OneHR `gradeh_prog_leaders`, `gradeh_prog_view`), for a super admin or
-- the sender. One function for heads of department, a row per line manager's team; one for BU CEOs, a row per department of each
-- unit not yet signed off or released. Counts only: the names are the leader's own (the greeting), a line manager's, a
-- department's and a unit's.
--
-- Left out: an admin account, a leader whose login is closed, one whose Grade H right is switched off, and the Executive Chairman
-- (`chair`, an employment). People are counted as the leader's own Grade H page lists them.
--
-- `deemed_at` or `deemed_days` is the cycle's setting for an appraisal that counts as acknowledged by itself: a fixed time, or
-- whole days after it was submitted. Both blank: never. The same rule as `gradehDeemedDeadline`.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority: the emails stay switched off.
CREATE FUNCTION app.onehr_gradeh_progress_leader(wanted_user uuid, ability_key text, chair uuid)
  RETURNS TABLE (user_id uuid, person_id uuid, full_name text, first_name text, preferred_name text, email text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, n.id, n.full_name, n.first_name, n.preferred_name, n.primary_email
  FROM app_user u JOIN person n ON n.tenant_id = u.tenant_id AND n.id = u.person_id AND n.voided_at IS NULL
  WHERE app.onehr_ye_super() AND u.tenant_id = app.current_tenant_id() AND u.archived_at IS NULL AND (wanted_user IS NULL OR u.id = wanted_user)
    AND NOT app.login_blocked(u.id)
    AND NOT EXISTS (SELECT 1 FROM onehr_leader_ability a WHERE a.tenant_id = u.tenant_id AND a.ability = ability_key AND NOT a.allowed)
    AND NOT EXISTS (SELECT 1 FROM employment c WHERE c.tenant_id = u.tenant_id AND c.id = chair AND c.person_id = n.id)
    AND NOT EXISTS (SELECT 1 FROM role_assignment a WHERE a.tenant_id = u.tenant_id AND a.app_user_id = u.id
      AND a.role::text IN ('super_admin', 'hr_admin', 'bg_admin', 'bu_admin'))
    AND NOT EXISTS (SELECT 1 FROM onehr_admin_role_holder w JOIN onehr_admin_role ar ON ar.tenant_id = w.tenant_id AND ar.id = w.role_id
      AND ar.retired_at IS NULL WHERE w.tenant_id = u.tenant_id AND w.app_user_id = u.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_progress_leader(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_progress_hods(wanted_cycle uuid, wanted_user uuid, as_of timestamptz, deemed_at timestamptz, deemed_days int, chair uuid)
  RETURNS TABLE (user_id uuid, full_name text, first_name text, preferred_name text, email text, language text, units text[],
    pot_signed boolean, perf_signed boolean, pot_reviewed int, perf_reviewed int,
    manager text, people int, submitted int, acknowledged int, last_acknowledged_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH leader AS MATERIALIZED (SELECT * FROM app.onehr_gradeh_progress_leader(wanted_user, 'hod.gradeh', chair)
  ), mine AS MATERIALIZED (
    SELECT DISTINCT l.user_id, l.person_id, k.employment_id
    FROM leader l JOIN app.onehr_gradeh_hods(wanted_cycle) k ON k.hod_person_id = l.person_id
    JOIN review_cycle c ON c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status IN ('open', 'calibration')
    -- Someone who has left is off the list, as in app.onehr_gradeh_lines.
    JOIN employment e ON e.tenant_id = c.tenant_id AND e.id = k.employment_id AND e.voided_at IS NULL
      AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    WHERE NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = c.tenant_id AND x.cycle_id = c.id AND x.employment_id = k.employment_id)
  ), signed AS MATERIALIZED (
    SELECT DISTINCT u.person_id, s.stage FROM onehr_gradeh_hod_signoff s JOIN app_user u ON u.tenant_id = s.tenant_id AND u.id = s.signed_by
    WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle
  ), fact AS (
    SELECT m.user_id, m.person_id, o.legal_name AS unit, r.lm_submitted_at AS sent, t.id AS manager_id, t.name AS manager,
      -- The earliest of: on their own page, in person, or by itself once its time is up. Only a submitted appraisal counts.
      CASE WHEN r.lm_submitted_at IS NOT NULL THEN least(a.acknowledged_at, i.recorded_at, CASE WHEN d.due <= as_of THEN d.due END) END AS acked,
      v.pot, v.perf
    FROM mine m JOIN employment e ON e.tenant_id = app.current_tenant_id() AND e.id = m.employment_id
    JOIN company o ON o.tenant_id = e.tenant_id AND o.id = e.company_id
    JOIN onehr_gradeh_person p ON p.tenant_id = e.tenant_id AND p.cycle_id = wanted_cycle AND p.employment_id = e.id
    LEFT JOIN onehr_gradeh_record r ON r.tenant_id = e.tenant_id AND r.cycle_id = wanted_cycle AND r.employment_id = e.id
    LEFT JOIN onehr_gradeh_ack_self a ON a.tenant_id = e.tenant_id AND a.cycle_id = wanted_cycle AND a.employment_id = e.id
    LEFT JOIN onehr_gradeh_ack_in_person i ON i.tenant_id = e.tenant_id AND i.cycle_id = wanted_cycle AND i.employment_id = e.id
    CROSS JOIN LATERAL (SELECT COALESCE(deemed_at, date_trunc('second', r.lm_submitted_at) + deemed_days * interval '24 hours') AS due) d
    -- A line manager with no name on file is no line manager on file.
    LEFT JOIN LATERAL (SELECT k.id, btrim(n.full_name) AS name FROM employment k JOIN person n ON n.tenant_id = k.tenant_id AND n.id = k.person_id
      WHERE k.tenant_id = e.tenant_id AND btrim(n.full_name) <> '' AND k.id = COALESCE(p.appraiser_employment_id, (SELECT g.manager_employment_id
        FROM reporting_line g WHERE g.tenant_id = e.tenant_id AND g.subordinate_employment_id = e.id AND g.line_type::text = 'administrative'
          AND g.superseded_at IS NULL AND g.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
          AND (g.valid_to IS NULL OR g.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY g.valid_from DESC LIMIT 1))) t ON true
    -- Changed or agreed by this head of department, as their page counts it (app.onehr_gradeh_hod_bands).
    CROSS JOIN LATERAL (SELECT bool_or(x.axis = 'pot' AND x.done) AS pot, bool_or(x.axis = 'perf' AND x.done) AS perf FROM (
      SELECT y.axis, EXISTS (SELECT 1 FROM onehr_gradeh_hod_move h WHERE h.tenant_id = e.tenant_id AND h.cycle_id = wanted_cycle
          AND h.employment_id = e.id AND h.axis = y.axis AND (p.hod2_employment_id IS NULL OR h.moved_by = m.user_id))
        OR EXISTS (SELECT 1 FROM onehr_gradeh_hod_agree k WHERE k.tenant_id = e.tenant_id AND k.cycle_id = wanted_cycle
          AND k.employment_id = e.id AND k.axis = y.axis AND (p.hod2_employment_id IS NULL OR k.agreed_by = m.user_id)
          AND ((k.agreed_by = m.user_id AND k.lm_band IS NOT DISTINCT FROM CASE WHEN r.lm_submitted_at IS NOT NULL THEN y.lm END)
            OR EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = k.tenant_id AND s.cycle_id = k.cycle_id
              AND s.signed_by = k.agreed_by AND s.stage = k.axis))) AS done
      FROM (VALUES ('pot', r.pot_band), ('perf', r.perf_band)) AS y(axis, lm)) x) v
  ), whole AS (
    SELECT f.user_id, array_agg(DISTINCT f.unit) AS units, count(*) FILTER (WHERE f.pot)::int AS pot, count(*) FILTER (WHERE f.perf)::int AS perf
    FROM fact f GROUP BY f.user_id
  )
  SELECT l.user_id, l.full_name, l.first_name, l.preferred_name, l.email,
    (SELECT max(g.language) FROM onehr_gradeh_person g JOIN employment e ON e.tenant_id = g.tenant_id AND e.id = g.employment_id
      WHERE g.tenant_id = app.current_tenant_id() AND g.cycle_id = wanted_cycle AND e.person_id = l.person_id),
    w.units, EXISTS (SELECT 1 FROM signed s WHERE s.person_id = l.person_id AND s.stage = 'pot'),
    EXISTS (SELECT 1 FROM signed s WHERE s.person_id = l.person_id AND s.stage = 'perf'), w.pot, w.perf,
    f.manager, count(*)::int, count(f.sent)::int, count(f.acked)::int, max(f.acked)
  FROM leader l JOIN whole w ON w.user_id = l.user_id JOIN fact f ON f.user_id = l.user_id
  GROUP BY l.user_id, l.person_id, l.full_name, l.first_name, l.preferred_name, l.email, w.units, w.pot, w.perf, f.manager_id, f.manager
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_progress_hods(uuid, uuid, timestamptz, timestamptz, int, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_progress_hods(uuid, uuid, timestamptz, timestamptz, int, uuid) TO ai_hr_app;--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_progress_buceos(wanted_cycle uuid, wanted_user uuid, chair uuid)
  RETURNS TABLE (user_id uuid, full_name text, first_name text, preferred_name text, email text, language text,
    company_id uuid, unit text, department text, people int, finished int, last_finished_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH place AS MATERIALIZED (
    SELECT DISTINCT l.*, o.id AS company_id, o.legal_name AS unit
    FROM app.onehr_gradeh_progress_leader(wanted_user, 'bu.gradeh', chair) l
    JOIN employment e ON e.tenant_id = app.current_tenant_id() AND e.person_id = l.person_id AND e.voided_at IS NULL
      AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    JOIN performance_leader_seat s ON s.tenant_id = e.tenant_id AND s.holder_employment_id = e.id AND s.seat_type::text = 'bu_ceo'
      AND s.ended_at IS NULL AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    JOIN company o ON o.tenant_id = s.tenant_id AND o.id = s.company_id
    WHERE NOT EXISTS (SELECT 1 FROM onehr_gradeh_bu_signoff b WHERE b.tenant_id = o.tenant_id AND b.cycle_id = wanted_cycle AND b.company_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_release b WHERE b.tenant_id = o.tenant_id AND b.cycle_id = wanted_cycle AND b.company_id = o.id)
  ), hod AS MATERIALIZED (
    -- When each person's heads of department had all signed both stages.
    SELECT k.employment_id, max(s.signed_at) AS signed_at FROM app.onehr_gradeh_hods(wanted_cycle) k
    JOIN app_user u ON u.tenant_id = app.current_tenant_id() AND u.person_id = k.hod_person_id
    JOIN onehr_gradeh_hod_signoff s ON s.tenant_id = u.tenant_id AND s.cycle_id = wanted_cycle AND s.signed_by = u.id
    GROUP BY k.employment_id
  ), fact AS (
    SELECT c.company_id, x.employment_id, bool_and(NOT x.needed OR x.submitted) AS done
    FROM (SELECT DISTINCT p.company_id FROM place p) c CROSS JOIN LATERAL app.onehr_gradeh_bu_hod(wanted_cycle, c.company_id) x
    GROUP BY c.company_id, x.employment_id
  )
  SELECT p.user_id, p.full_name, p.first_name, p.preferred_name, p.email,
    (SELECT max(g.language) FROM onehr_gradeh_person g JOIN employment e ON e.tenant_id = g.tenant_id AND e.id = g.employment_id
      WHERE g.tenant_id = app.current_tenant_id() AND g.cycle_id = wanted_cycle AND e.person_id = p.person_id),
    p.company_id, p.unit, d.name, count(*)::int, count(*) FILTER (WHERE f.done)::int, max(h.signed_at) FILTER (WHERE f.done)
  FROM place p JOIN fact f ON f.company_id = p.company_id LEFT JOIN hod h ON h.employment_id = f.employment_id
  LEFT JOIN LATERAL (SELECT NULLIF(btrim(q.name), '') AS name FROM assignment a LEFT JOIN department q ON q.tenant_id = a.tenant_id AND q.id = a.department_id
    WHERE a.tenant_id = app.current_tenant_id() AND a.employment_id = f.employment_id AND a.superseded_at IS NULL
      AND a.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (a.valid_to IS NULL OR a.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    ORDER BY a.valid_from DESC LIMIT 1) d ON true
  GROUP BY p.user_id, p.person_id, p.full_name, p.first_name, p.preferred_name, p.email, p.company_id, p.unit, d.name
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_progress_buceos(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_progress_buceos(uuid, uuid, uuid) TO ai_hr_app;--> statement-breakpoint
-- One progress email a person, a role and a Malaysia day, whatever became of the day's row.
CREATE UNIQUE INDEX onehr_email_queue_gradeh_lp_once ON public.onehr_email_queue
  (tenant_id, kind, recipient_user_id, ((created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date)) WHERE kind IN ('gradeh_lp_hod', 'gradeh_lp_buceo');
