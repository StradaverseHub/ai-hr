-- OneHR: who holds each BU CEO seat, for the scorecard's signing order. FOR REVIEW before any area uses it: it names seat holders
-- the row policies would not show, so its reach is kept to the caller's own seats, the units of the caller's own business
-- group, and the companies an admin covers. It returns no name, only the holder's employment.
--
-- bg_ceo_of is the business group whose BG CEO seat the same person also holds. It runs as its owner and names the tenant in every
-- read. Additive. Applies as the restricted owner. Carries no deployment authority.

CREATE FUNCTION app.onehr_seat_directory()
RETURNS TABLE (employment_id uuid, business_group text, unit text, bg_ceo_of text, is_admin boolean, has_left boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS MATERIALIZED (
    SELECT u.id AS user_id, u.person_id FROM public.app_user u
    WHERE u.tenant_id = app.current_tenant_id() AND u.id = app.current_user_id() AND u.archived_at IS NULL
      AND NOT app.login_blocked(u.id)
      AND EXISTS (SELECT 1 FROM public.tenant_module m JOIN public.tenant t ON t.id = m.tenant_id
        WHERE m.tenant_id = app.current_tenant_id() AND m.module_code = 'performance' AND m.company_id IS NULL
          AND m.status IN ('active', 'trial') AND m.activated_at <= now() AND (m.expires_at IS NULL OR m.expires_at > now())
          AND t.status IN ('active', 'trial'))
  ), mine AS MATERIALIZED (
    SELECT e.id, e.company_id FROM me JOIN public.employment e ON e.person_id = me.person_id AND e.tenant_id = app.current_tenant_id()
      JOIN public.person hp ON hp.id = e.person_id AND hp.tenant_id = e.tenant_id AND hp.voided_at IS NULL
    WHERE e.voided_at IS NULL AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      AND NOT (e.id = ANY (app.import_pending_employment_ids()))
  ), unit AS MATERIALIZED (
    SELECT c.id, c.legal_name AS name, g.id AS bg_id, g.legal_name AS bg FROM public.company c
    JOIN public.company g ON g.id = COALESCE(c.parent_company_id, c.id) AND g.tenant_id = c.tenant_id
    WHERE c.tenant_id = app.current_tenant_id()
  ), seat AS MATERIALIZED (
    SELECT s.holder_employment_id AS holder, s.seat_type, s.company_id FROM public.performance_leader_seat s
    WHERE s.tenant_id = app.current_tenant_id() AND s.seat_type IN ('bu_ceo', 'bg_ceo') AND s.ended_at IS NULL
      AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  ), my_groups AS MATERIALIZED (
    SELECT unit.bg_id FROM mine JOIN unit ON unit.id = mine.company_id
  ), reach AS MATERIALIZED (
    SELECT u.id FROM me CROSS JOIN unit u WHERE u.bg_id IN (SELECT my_groups.bg_id FROM my_groups) OR app.onehr_admin(u.id)
  )
  SELECT s.holder, u.bg, u.name,
    (SELECT min(b.bg) FROM seat x JOIN public.employment xe ON xe.id = x.holder AND xe.tenant_id = app.current_tenant_id()
      JOIN unit b ON b.id = x.company_id WHERE x.seat_type = 'bg_ceo' AND xe.person_id = h.person_id),
    EXISTS (SELECT 1 FROM public.app_user au JOIN public.role_assignment a ON a.app_user_id = au.id AND a.tenant_id = au.tenant_id
      WHERE au.tenant_id = app.current_tenant_id() AND au.person_id = h.person_id AND au.archived_at IS NULL
        AND a.role::text IN ('super_admin', 'bg_admin', 'bu_admin')),
    h.voided_at IS NOT NULL OR COALESCE(h.terminated_on <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date, false)
  FROM me CROSS JOIN seat s
  JOIN unit u ON u.id = s.company_id
  JOIN public.employment h ON h.id = s.holder AND h.tenant_id = app.current_tenant_id()
  WHERE s.seat_type = 'bu_ceo' AND (h.person_id = me.person_id OR u.id IN (SELECT reach.id FROM reach))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_seat_directory() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_seat_directory() TO ai_hr_app;
