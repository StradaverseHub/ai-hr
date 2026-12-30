-- A person leaves (or an applied leaving is reversed): OneHR's follower, run in the employment writer's own
-- transaction. It decides from the stored employment, so a second run changes nothing. A definer because whoever
-- ends an employment need not be a OneHR administrator. Leaving needs a termination reason; a person who still has
-- another employment has moved, not left. Nothing is deleted except the OneHR admin role rows; no seat is moved.
CREATE FUNCTION app.onehr_leaver(p_employment uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  e record;
  who text;
  actor integer;
  by_login text;
  h record;
  note record;
BEGIN
  SELECT * INTO e FROM public.employment WHERE id = p_employment AND tenant_id = t;
  IF NOT FOUND THEN RETURN; END IF;
  who := coalesce(e.employee_code, e.id::text);
  SELECT min(p.id) INTO actor FROM public.app_user u
    JOIN public.employment m ON m.tenant_id = u.tenant_id AND m.person_id = u.person_id AND m.voided_at IS NULL
    JOIN public.onehr_ye_person p ON p.tenant_id = m.tenant_id AND p.employment_id = m.id
    WHERE u.tenant_id = t AND u.id = app.current_user_id();
  by_login := CASE WHEN actor IS NULL THEN coalesce(' · by login ' || app.current_user_id()::text, '') ELSE '' END;

  IF e.terminated_on IS NULL THEN
    -- Back again: only the open assessments that leaving closed. The admin role and seats are not put back.
    WITH back AS (
      UPDATE public.performance_onehr_panel p SET archived_at = NULL, archive_reason = NULL
      FROM public.performance_review r, public.review_cycle c, public.employment s, public.employment a
      WHERE p.tenant_id = t AND (p.peer_employment_id = e.id OR p.subject_employment_id = e.id)
        AND p.archive_reason = 'left' AND p.archived_at IS NOT NULL AND p.submitted_at IS NULL
        AND r.id = p.review_id AND r.closed_at IS NULL AND c.id = r.cycle_id AND c.status::text IN ('open', 'calibration')
        AND s.id = p.subject_employment_id AND s.terminated_on IS NULL
        AND a.id = p.peer_employment_id AND a.terminated_on IS NULL
      RETURNING p.request_id
    ), pending AS (
      UPDATE public.peer_feedback_request q SET status = 'pending' FROM back WHERE q.id = back.request_id RETURNING q.id
    )
    INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
      SELECT t, actor, 'leaver_panel_restored', who || ': ' || count(*) || ' open assessment(s) restored' || by_login
      FROM pending HAVING count(*) > 0;
    RETURN;
  END IF;

  IF coalesce(btrim(e.termination_reason_code), '') = '' AND coalesce(btrim(e.termination_reason), '') = '' THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.employment o WHERE o.tenant_id = t AND o.person_id = e.person_id AND o.id <> e.id
      AND o.voided_at IS NULL AND (o.terminated_on IS NULL OR o.terminated_on > e.terminated_on)) THEN RETURN; END IF;

  -- Open work stops: unsubmitted assessments on both sides. Submitted work and finalized results stay.
  WITH closed AS (
    UPDATE public.performance_onehr_panel p SET archived_at = now(), archive_reason = 'left'
    FROM public.performance_review r, public.review_cycle c
    WHERE p.tenant_id = t AND (p.peer_employment_id = e.id OR p.subject_employment_id = e.id)
      AND p.archived_at IS NULL AND p.submitted_at IS NULL
      AND r.id = p.review_id AND r.closed_at IS NULL AND c.id = r.cycle_id AND c.status::text IN ('open', 'calibration')
      AND NOT EXISTS (SELECT 1 FROM public.performance_onehr_result f WHERE f.review_id = r.id)
    RETURNING p.request_id
  ), declined AS (
    UPDATE public.peer_feedback_request q SET status = 'declined' FROM closed WHERE q.id = closed.request_id RETURNING q.id
  )
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    SELECT t, actor, 'leaver_panel_closed', who || ': ' || count(*) || ' open assessment(s) closed, left' || by_login
    FROM declined HAVING count(*) > 0;

  -- The OneHR admin role goes with them, never the last super admin's.
  FOR h IN SELECT r.app_user_id FROM public.onehr_admin_role_holder r
      JOIN public.app_user u ON u.id = r.app_user_id AND u.tenant_id = r.tenant_id
      WHERE r.tenant_id = t AND u.person_id = e.person_id
  LOOP
    IF EXISTS (SELECT 1 FROM public.role_assignment g WHERE g.tenant_id = t AND g.app_user_id = h.app_user_id
          AND g.role::text = 'super_admin' AND g.company_id IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.app_user u JOIN public.role_assignment g ON g.app_user_id = u.id AND g.tenant_id = u.tenant_id
          WHERE u.tenant_id = t AND u.id <> h.app_user_id AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
            AND g.role::text = 'super_admin' AND g.company_id IS NULL) THEN
      INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
        SELECT t, actor, 'admin_retire_hold', who || ': That''s the last active super admin: a new super admin must be added before this account closes or changes role.' || by_login
        WHERE NOT EXISTS (SELECT 1 FROM public.onehr_ye_activity_log l WHERE l.tenant_id = t AND l.action = 'admin_retire_hold' AND starts_with(l.detail, who || ': '));
    ELSE
      DELETE FROM public.onehr_admin_role_scope s WHERE s.tenant_id = t AND s.app_user_id = h.app_user_id;
      DELETE FROM public.onehr_admin_role_holder r WHERE r.tenant_id = t AND r.app_user_id = h.app_user_id;
      INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
        VALUES (t, actor, 'admin_retire_left', who || ': admin role retired, marked as left' || by_login);
    END IF;
  END LOOP;

  -- Seats they hold are flagged, once each; the holder is changed by an administrator.
  FOR note IN
    SELECT who || ': seat needs a new holder (' || s.seat_type || ', ' || s.id || ')' AS detail
      FROM public.performance_leader_seat s WHERE s.tenant_id = t AND s.holder_employment_id = e.id
        AND s.ended_at IS NULL AND (s.valid_to IS NULL OR s.valid_to > today)
    UNION ALL
    SELECT who || ': seat needs a new holder (head of department, ' || count(*) || ' people)'
      FROM public.performance_hod_assignment d WHERE d.tenant_id = t AND d.hod_employment_id = e.id
        AND d.ended_at IS NULL AND (d.valid_to IS NULL OR d.valid_to > today) HAVING count(*) > 0
    UNION ALL
    SELECT who || ': seat needs a new holder (BU CEO, ' || s.business_group || ' / ' || s.company || ')'
      FROM public.onehr_ye_buceo_seat s JOIN public.onehr_ye_person p ON p.tenant_id = s.tenant_id AND p.id = s.user_id
      WHERE s.tenant_id = t AND p.employment_id = e.id
  LOOP
    INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
      SELECT t, actor, 'leaver_seat_vacant', note.detail || by_login
      WHERE NOT EXISTS (SELECT 1 FROM public.onehr_ye_activity_log l WHERE l.tenant_id = t AND l.action = 'leaver_seat_vacant' AND starts_with(l.detail, note.detail));
  END LOOP;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_leaver(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_leaver(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Reports of a leaver: the line leaving ended, with no later line in its place. Within the caller's own companies.
CREATE FUNCTION app.onehr_needs_line_manager() RETURNS TABLE(employment_id uuid, former_manager_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT ON (s.id) s.id, m.id
  FROM public.reporting_line l
  JOIN public.employment m ON m.tenant_id = l.tenant_id AND m.id = l.manager_employment_id
  JOIN public.employment s ON s.tenant_id = l.tenant_id AND s.id = l.subordinate_employment_id
  WHERE l.tenant_id = app.current_tenant_id() AND l.line_type::text = 'administrative' AND l.superseded_at IS NULL
    AND m.terminated_on = l.valid_to
    AND (coalesce(btrim(m.termination_reason_code), '') <> '' OR coalesce(btrim(m.termination_reason), '') <> '')
    AND s.voided_at IS NULL AND (s.terminated_on IS NULL OR s.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    AND app.onehr_admin(s.company_id)
    AND NOT EXISTS (SELECT 1 FROM public.reporting_line n WHERE n.tenant_id = l.tenant_id AND n.subordinate_employment_id = s.id
      AND n.line_type = l.line_type AND n.superseded_at IS NULL AND (n.valid_to IS NULL OR n.valid_to > l.valid_to))
  ORDER BY s.id, l.valid_to DESC
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_needs_line_manager() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_needs_line_manager() TO ai_hr_app;
