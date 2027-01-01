-- OneHR: who has something of their own waiting in Grade H, for their reminder email (OneHR `gradeh_staff_case`). Facts
-- only: the dates, the deemed deadline and the words are worked out by the app. It gives no band, rating or comment.
-- For the tenant-wide super admin, whose own row the table policies leave out; that row is here like anyone's.
-- One reminder of this kind a person a day, whatever became of it.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority: the email stays switched off.

CREATE FUNCTION app.onehr_gradeh_reminder_people(wanted_cycle uuid, wanted_user uuid)
  RETURNS TABLE (user_id uuid, full_name text, first_name text, preferred_name text, email text, language text,
    route text, sent boolean, lm_submitted_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, n.full_name, n.first_name, n.preferred_name, n.primary_email,
    (SELECT f.email_locale FROM notification_pref f WHERE f.tenant_id = p.tenant_id AND f.recipient_employment_id = p.employment_id
      AND f.category = 'performance' AND f.channel = 'email'),
    p.route, r.staff_submitted_at IS NOT NULL, r.lm_submitted_at
  FROM onehr_gradeh_person p
  JOIN review_cycle c ON c.tenant_id = p.tenant_id AND c.id = p.cycle_id AND c.status IN ('open', 'calibration')
  JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL
    AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  JOIN person n ON n.tenant_id = e.tenant_id AND n.id = e.person_id AND n.voided_at IS NULL
  JOIN app_user u ON u.tenant_id = n.tenant_id AND u.person_id = n.id AND u.archived_at IS NULL
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = p.tenant_id AND r.cycle_id = p.cycle_id AND r.employment_id = p.employment_id
  WHERE app.onehr_ye_super() AND p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle
    AND (wanted_user IS NULL OR u.id = wanted_user)
    -- Someone the cut-off holds out, and someone rated on paper, has no form.
    AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held h WHERE h.tenant_id = p.tenant_id AND h.cycle_id = p.cycle_id AND h.employment_id = p.employment_id)
    AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_offline_result o WHERE o.tenant_id = p.tenant_id AND o.cycle_id = p.cycle_id
      AND o.employment_id = p.employment_id AND o.status = 'current')
    -- An admin account has no page of its own.
    AND NOT EXISTS (SELECT 1 FROM role_assignment a WHERE a.tenant_id = p.tenant_id AND a.app_user_id = u.id
      AND a.role::text IN ('super_admin', 'hr_admin', 'bg_admin', 'bu_admin'))
    AND NOT EXISTS (SELECT 1 FROM onehr_admin_role_holder w JOIN onehr_admin_role ar ON ar.tenant_id = w.tenant_id AND ar.id = w.role_id
      AND ar.retired_at IS NULL WHERE w.tenant_id = p.tenant_id AND w.app_user_id = u.id)
    -- A unit signed off or released waits on nobody.
    AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = p.tenant_id AND s.cycle_id = p.cycle_id AND s.company_id = e.company_id)
    AND NOT app.onehr_gradeh_released(p.cycle_id, p.employment_id)
    AND CASE WHEN r.lm_submitted_at IS NULL THEN p.route = 'A' AND r.staff_submitted_at IS NULL
      ELSE NOT EXISTS (SELECT 1 FROM onehr_gradeh_ack_self k WHERE k.tenant_id = p.tenant_id AND k.cycle_id = p.cycle_id AND k.employment_id = p.employment_id)
        AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_ack_in_person k WHERE k.tenant_id = p.tenant_id AND k.cycle_id = p.cycle_id AND k.employment_id = p.employment_id) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_reminder_people(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_reminder_people(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
CREATE UNIQUE INDEX onehr_email_queue_gradeh_once ON public.onehr_email_queue
  (tenant_id, kind, recipient_user_id, ((created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
  WHERE kind = 'gradeh_reminder';
