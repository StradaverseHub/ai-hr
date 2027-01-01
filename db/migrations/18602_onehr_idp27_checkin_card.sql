-- OneHR: the email to a person who submits a quarterly check-in, their line manager on copy. It is queued by the submit
-- itself, only while the kind is switched on (no row = off). Nothing sends the queue yet.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.

ALTER TABLE public.onehr_email_queue ADD COLUMN cc_user_id uuid REFERENCES public.app_user(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE UNIQUE INDEX onehr_email_queue_checkin_card_once ON public.onehr_email_queue
  (tenant_id, kind, recipient_user_id, (detail->>'cycleId'), (detail->>'q'))
  WHERE kind = 'idp27_ck_card';--> statement-breakpoint

-- Who the email of one employment's check-in goes to: for that person or the super admin only.
CREATE FUNCTION app.onehr_idp27_card_people(p_employment uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH d AS (
    SELECT app.current_tenant_id() AS tenant, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today
    WHERE app.onehr_ye_super() OR app.onehr_idp27_is_mine(p_employment)
  ), people AS (
    SELECT e.id AS employment_id, hp.full_name AS name, hp.primary_email,
      (SELECT u.id FROM public.app_user u WHERE u.tenant_id = e.tenant_id AND u.person_id = e.person_id
        AND u.archived_at IS NULL AND NOT app.login_blocked(u.id) ORDER BY u.id LIMIT 1) AS user_id,
      (e.terminated_on IS NOT NULL AND e.terminated_on <= d.today) OR COALESCE(y.left_at, '') <> '' AS gone
    FROM d JOIN public.employment e ON e.tenant_id = d.tenant AND e.voided_at IS NULL
    JOIN public.person hp ON hp.tenant_id = e.tenant_id AND hp.id = e.person_id AND hp.voided_at IS NULL
    LEFT JOIN LATERAL (SELECT * FROM public.onehr_ye_person p WHERE p.tenant_id = e.tenant_id AND p.employment_id = e.id
      ORDER BY p.id LIMIT 1) y ON true
  )
  SELECT jsonb_build_object(
    'userId', s.user_id, 'name', s.name, 'mailable', NOT s.gone AND COALESCE(s.primary_email, '') <> '',
    'manager', (SELECT jsonb_build_object('userId', m.user_id, 'name', m.name,
        'mailable', NOT m.gone AND m.user_id IS NOT NULL AND COALESCE(m.primary_email, '') <> '')
      FROM d JOIN public.reporting_line r ON r.tenant_id = d.tenant AND r.line_type = 'administrative'
        AND r.superseded_at IS NULL AND r.valid_from <= d.today AND (r.valid_to IS NULL OR r.valid_to > d.today)
      JOIN people m ON m.employment_id = r.manager_employment_id
      WHERE r.subordinate_employment_id = s.employment_id ORDER BY r.valid_from DESC LIMIT 1))
  FROM people s WHERE s.employment_id = p_employment
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_idp27_card_people(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_idp27_card_people(uuid) TO ai_hr_app;--> statement-breakpoint

-- What the email says, for the caller's own submitted check-in while the kind is on; otherwise nothing.
CREATE FUNCTION app.onehr_idp27_card_facts(p_cycle uuid, p_q integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'employmentId', k.employment_id, 'words', s.words, 'cycle', rc.name,
    'year', extract(year FROM rc.period_end)::int + CASE WHEN oc.policy->>'kind' = 'year_end' THEN 1 ELSE 0 END,
    'counts', COALESCE((SELECT jsonb_object_agg(c.status, c.n) FROM (SELECT i.status, count(*) AS n
      FROM public.performance_onehr_idp27_checkin_item i
      WHERE i.tenant_id = k.tenant_id AND i.checkin_id = k.id AND i.status IS NOT NULL GROUP BY i.status) c), '{}'::jsonb),
    'people', app.onehr_idp27_card_people(k.employment_id))
  FROM public.performance_onehr_idp27_checkin k
  JOIN public.onehr_email_setting s ON s.tenant_id = k.tenant_id AND s.kind = 'idp27_ck_card' AND s.is_on
  JOIN public.review_cycle rc ON rc.tenant_id = k.tenant_id AND rc.id = k.cycle_id
  JOIN public.performance_onehr_cycle oc ON oc.tenant_id = k.tenant_id AND oc.cycle_id = k.cycle_id
  WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = p_cycle AND k.quarter = p_q AND k.status = 'submitted'
    AND app.onehr_idp27_is_mine(k.employment_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_idp27_card_facts(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_idp27_card_facts(uuid, integer) TO ai_hr_app;--> statement-breakpoint

-- Queues it, once a person a quarter. The caller gives only the words: who gets it is worked out here.
CREATE FUNCTION app.onehr_idp27_card_queue(p_cycle uuid, p_q integer, p_subject text, p_body text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.onehr_email_queue
    (tenant_id, kind, recipient_user_id, cc_user_id, subject, body_html, detail, batch, created_by)
  SELECT app.current_tenant_id(), 'idp27_ck_card', app.current_user_id(),
    CASE WHEN f.j->'people'->'manager'->>'mailable' = 'true' THEN (f.j->'people'->'manager'->>'userId')::uuid END,
    p_subject, p_body,
    jsonb_build_object('cycleId', p_cycle, 'q', p_q, 'employmentId', f.j->>'employmentId'),
    'idp27_ck_card ' || to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD HH24:MI'), app.current_user_id()
  FROM (SELECT app.onehr_idp27_card_facts(p_cycle, p_q) AS j) f
  WHERE f.j->'people'->>'mailable' = 'true'
  ON CONFLICT DO NOTHING
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_idp27_card_queue(uuid, integer, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_idp27_card_queue(uuid, integer, text, text) TO ai_hr_app;
