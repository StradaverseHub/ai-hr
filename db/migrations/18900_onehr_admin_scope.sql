-- OneHR admin roles have one home: the role a person holds (onehr_admin_role_holder) and the companies it covers
-- (onehr_admin_role_scope, read by app.onehr_my_scope). These three functions now read it; the core role list is not used for
-- group and unit admins and stays as it is. Same signatures, owners and grants. Additive.

-- 1. My access: the role held on the Admins page decides. Otherwise as 17505.
CREATE OR REPLACE FUNCTION app.onehr_my_access() RETURNS jsonb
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
  ), my_admin_role AS MATERIALIZED (
    SELECT r.id, r.scope_kind, r.retired_at FROM me JOIN public.onehr_admin_role r ON r.tenant_id = app.current_tenant_id()
    JOIN public.onehr_admin_role_holder h ON h.tenant_id = r.tenant_id AND h.role_id = r.id AND h.app_user_id = me.user_id
  ), my_record AS MATERIALIZED (
    SELECT (SELECT COALESCE(e.final_confirmation_date, e.extended_confirmation_date, e.confirmation_date)::text
        FROM public.employment e WHERE e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL) AS confirmation_date,
      p.years_of_service, r.id AS role_id FROM public.onehr_ye_person p
    LEFT JOIN public.onehr_ye_user_role r ON r.tenant_id = p.tenant_id AND r.id = p.user_role_id
    WHERE p.tenant_id = app.current_tenant_id() AND p.employment_id IN (SELECT mine.id FROM mine) AND p.left_at IS NULL
  ), my_person AS (
    SELECT * FROM my_record WHERE (SELECT count(*) FROM my_record) = 1
  )
  SELECT jsonb_build_object(
    'adminRole', (SELECT jsonb_build_object('scopeKind', r.scope_kind, 'items', CASE WHEN r.retired_at IS NOT NULL THEN '[]'::jsonb ELSE
        COALESCE((SELECT jsonb_agg(i.item ORDER BY i.item) FROM public.onehr_admin_role_item i
          WHERE i.tenant_id = app.current_tenant_id() AND i.role_id = r.id), '[]'::jsonb) END) FROM my_admin_role r),
    'abilitiesOff', COALESCE((SELECT jsonb_agg(l.ability ORDER BY l.ability) FROM public.onehr_leader_ability l
      WHERE l.tenant_id = app.current_tenant_id() AND NOT l.allowed), '[]'::jsonb),
    'userRole', (SELECT jsonb_build_object('confirmationDate', p.confirmation_date, 'yearsOfService', p.years_of_service,
      'modules', CASE WHEN p.role_id IS NOT NULL THEN COALESCE((SELECT jsonb_agg(m.module ORDER BY m.module) FROM public.onehr_ye_user_role_module m
        WHERE m.tenant_id = app.current_tenant_id() AND m.role_id = p.role_id), '[]'::jsonb) END) FROM my_person p),
    'builtinModules', (
      SELECT COALESCE(jsonb_object_agg(r.builtin, COALESCE((
        SELECT jsonb_agg(m.module ORDER BY m.module) FROM public.onehr_ye_user_role_module m
        WHERE m.tenant_id = r.tenant_id AND m.role_id = r.id
      ), '[]'::jsonb)), '{}'::jsonb)
      FROM public.onehr_ye_user_role r
      WHERE r.tenant_id = app.current_tenant_id() AND r.builtin IN ('full', 'basic')
    ),
    'serviceCounts', EXISTS (SELECT 1 FROM public.onehr_ye_app_setting a
      WHERE a.tenant_id = app.current_tenant_id() AND a.key = 'urole_service_counts' AND a.value = '1'))
  FROM me
$$;--> statement-breakpoint

-- 2. The tick, inside the companies of the role's scope and everything under them. Never on one's own record. Otherwise as 13210.
CREATE OR REPLACE FUNCTION app.onehr_admin_ticked(wanted_item text, wanted_employment uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_ye_super() OR (
    coalesce((app.onehr_my_access() -> 'adminRole' -> 'items') ? wanted_item, false)
    AND EXISTS(SELECT 1 FROM public.employment e
      WHERE e.id = wanted_employment AND e.tenant_id = app.current_tenant_id() AND NOT app.is_self_person(e.person_id)
        AND e.company_id IN (SELECT s.id FROM app.onehr_my_scope() held(company_id) CROSS JOIN LATERAL app.company_subtree(held.company_id) s)))
$$;--> statement-breakpoint

-- 3. Seat directory: a holder counts as an admin with a super admin grant or a live OneHR admin role. Otherwise as 12520.
CREATE OR REPLACE FUNCTION app.onehr_seat_directory()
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
        AND a.role::text = 'super_admin')
      OR EXISTS (SELECT 1 FROM public.app_user au
        JOIN public.onehr_admin_role_holder ah ON ah.tenant_id = au.tenant_id AND ah.app_user_id = au.id
        JOIN public.onehr_admin_role ar ON ar.tenant_id = ah.tenant_id AND ar.id = ah.role_id AND ar.retired_at IS NULL
        WHERE au.tenant_id = app.current_tenant_id() AND au.person_id = h.person_id AND au.archived_at IS NULL),
    h.voided_at IS NOT NULL OR COALESCE(h.terminated_on <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date, false)
  FROM me CROSS JOIN seat s
  JOIN unit u ON u.id = s.company_id
  JOIN public.employment h ON h.id = s.holder AND h.tenant_id = app.current_tenant_id()
  WHERE s.seat_type = 'bu_ceo' AND (h.person_id = me.person_id OR u.id IN (SELECT reach.id FROM reach))
$$;
