-- OneHR: the new joiner notice to admins' notification addresses, through the email queue. The kind is off until
-- switched on (no row = off). Nothing sends the queue yet.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.

-- The address a queued row goes to, when it is not the recipient's own.
ALTER TABLE public.onehr_email_queue ADD COLUMN to_address text;--> statement-breakpoint

-- Who hears of these new employments, a business group at a time: each admin whose scope holds one of the companies the
-- joiners came into, who has a notification address and is not the person adding them. Nothing unless the caller is an
-- admin and the kind is on. No address is returned.
CREATE FUNCTION app.onehr_admin_joiner_facts(p_employments uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH RECURSIVE d AS (
    SELECT app.current_tenant_id() AS tenant, app.current_user_id() AS actor, s.words
    FROM public.onehr_email_setting s
    WHERE s.tenant_id = app.current_tenant_id() AND s.kind = 'admin_joiners' AND s.is_on
      AND (app.onehr_ye_super() OR app.is_admin())
  ), up AS (
    SELECT e.id AS employment_id, c.id AS company_id, c.parent_company_id, 0 AS step
    FROM d JOIN public.employment e ON e.tenant_id = d.tenant AND e.id = ANY(p_employments) AND e.voided_at IS NULL
    JOIN public.company c ON c.tenant_id = e.tenant_id AND c.id = e.company_id
    UNION ALL
    SELECT up.employment_id, c.id, c.parent_company_id, up.step + 1
    FROM up JOIN public.company c ON c.tenant_id = app.current_tenant_id() AND c.id = up.parent_company_id
    WHERE up.step < 20
  ), grp AS (
    SELECT g.company_id AS group_id, c.legal_name AS name, count(DISTINCT g.employment_id) AS n
    FROM up g JOIN public.company c ON c.tenant_id = app.current_tenant_id() AND c.id = g.company_id
    WHERE g.parent_company_id IS NULL
    GROUP BY g.company_id, c.legal_name
  ), told AS (
    SELECT DISTINCT r.company_id AS group_id, s.app_user_id AS user_id
    FROM d JOIN public.onehr_admin_role_scope s ON s.tenant_id = d.tenant
    JOIN public.onehr_admin_role_holder h ON h.tenant_id = s.tenant_id AND h.app_user_id = s.app_user_id
    JOIN public.onehr_admin_role ar ON ar.tenant_id = h.tenant_id AND ar.id = h.role_id AND ar.retired_at IS NULL
      AND ar.scope_kind IN ('group', 'units')
    JOIN up x ON x.company_id = s.company_id
    JOIN up r ON r.employment_id = x.employment_id AND r.parent_company_id IS NULL
    WHERE s.app_user_id <> d.actor AND app.onehr_admin_mailable(s.app_user_id)
      AND EXISTS (SELECT 1 FROM public.onehr_admin_notify_email n
        WHERE n.tenant_id = d.tenant AND n.app_user_id = s.app_user_id)
  )
  SELECT jsonb_build_object('words', d.words, 'notices', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'userId', t.user_id, 'name', p.full_name, 'groupId', g.group_id, 'group', g.name, 'n', g.n) ORDER BY g.name, t.user_id)
    FROM told t JOIN grp g ON g.group_id = t.group_id
    JOIN public.app_user u ON u.tenant_id = d.tenant AND u.id = t.user_id
    JOIN public.person p ON p.tenant_id = u.tenant_id AND p.id = u.person_id), '[]'::jsonb))
  FROM d
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_admin_joiner_facts(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_admin_joiner_facts(uuid[]) TO ai_hr_app;--> statement-breakpoint

-- Queues one admin's notice, a row to each of their addresses. The caller gives only the words.
CREATE FUNCTION app.onehr_admin_joiner_queue(p_user uuid, p_subject text, p_body text, p_group uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.onehr_email_queue
    (tenant_id, kind, recipient_user_id, to_address, subject, body_html, detail, batch, created_by)
  SELECT n.tenant_id, 'admin_joiners', n.app_user_id, n.email, p_subject, p_body, jsonb_build_object('groupId', p_group),
    'admin_joiners ' || to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD HH24:MI'), app.current_user_id()
  FROM public.onehr_admin_notify_email n
  WHERE n.tenant_id = app.current_tenant_id() AND n.app_user_id = p_user
    AND (app.onehr_ye_super() OR app.is_admin())
    AND app.onehr_admin_mailable(n.app_user_id)
    AND EXISTS (SELECT 1 FROM public.onehr_admin_role_holder h
      WHERE h.tenant_id = n.tenant_id AND h.app_user_id = n.app_user_id)
    AND EXISTS (SELECT 1 FROM public.onehr_email_setting s
      WHERE s.tenant_id = n.tenant_id AND s.kind = 'admin_joiners' AND s.is_on)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_admin_joiner_queue(uuid, text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_admin_joiner_queue(uuid, text, text, uuid) TO ai_hr_app;
