-- OneHR: the count behind "Appraise your Grade H team" in Everyone's reminder (live OneHR's `gradeh_lm_people`), for a super admin
-- or the sender. One row an account with someone ready to appraise, counted as that person's own team page counts them: the set
-- appraiser, otherwise the line manager, never themself; listed, not set aside, still employed, not yet submitted, and with their
-- own KPI part sent where their route has one. A count only: no staff name, band or score.
--
-- Who is read at all is `app.onehr_gradeh_progress_leader`'s: no admin account, closed login or Executive Chairman (`chair`, an
-- employment). `role_off` marks an account whose Grade H appraising right is switched off.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority: the emails stay switched off.
CREATE FUNCTION app.onehr_gradeh_reminder_appraisers(wanted_cycle uuid, wanted_user uuid, chair uuid)
  RETURNS TABLE (user_id uuid, people int, role_off boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH ready AS MATERIALIZED (
    SELECT p.employment_id, COALESCE(p.appraiser_employment_id, l.manager_employment_id) AS appraiser
    FROM review_cycle c
    JOIN onehr_gradeh_person p ON p.tenant_id = c.tenant_id AND p.cycle_id = c.id
    -- Someone who has left, or whose import is not released yet, is off the list, as their appraiser's page drops them.
    JOIN employment e ON e.tenant_id = c.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL
      AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    LEFT JOIN onehr_gradeh_record r ON r.tenant_id = p.tenant_id AND r.cycle_id = p.cycle_id AND r.employment_id = p.employment_id
    LEFT JOIN reporting_line l ON p.appraiser_employment_id IS NULL AND l.tenant_id = p.tenant_id
      AND l.subordinate_employment_id = p.employment_id AND l.line_type::text = 'administrative' AND l.superseded_at IS NULL
      AND l.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (l.valid_to IS NULL OR l.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.status IN ('open', 'calibration')
      AND NOT (p.employment_id = ANY (app.import_pending_employment_ids()))
      AND r.lm_submitted_at IS NULL AND (p.route <> 'A' OR r.staff_submitted_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held x WHERE x.tenant_id = p.tenant_id AND x.cycle_id = p.cycle_id
        AND x.employment_id = p.employment_id)
  )
  SELECT u.user_id, count(DISTINCT r.employment_id)::int,
    EXISTS (SELECT 1 FROM onehr_leader_ability a WHERE a.tenant_id = app.current_tenant_id() AND a.ability = 'lm.gradeh' AND NOT a.allowed)
  -- No right is named here, so that an account with it switched off is still told apart.
  FROM app.onehr_gradeh_progress_leader(wanted_user, '', chair) u
  JOIN employment m ON m.tenant_id = app.current_tenant_id() AND m.person_id = u.person_id AND m.voided_at IS NULL
  JOIN ready r ON r.appraiser = m.id AND r.employment_id <> m.id
  WHERE app.onehr_ye_super()
  GROUP BY u.user_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_reminder_appraisers(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_reminder_appraisers(uuid, uuid, uuid) TO ai_hr_app;
