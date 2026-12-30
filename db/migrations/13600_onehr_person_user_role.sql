-- Giving a person a user role by hand: only `user_role_id` becomes writable, and only by the super admin.
-- The access reader takes the confirmation date from the employment record, its one home.
GRANT UPDATE (user_role_id) ON public.onehr_ye_person TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_ye_person_super_update ON public.onehr_ye_person AS RESTRICTIVE FOR UPDATE USING (app.onehr_ye_super()) WITH CHECK (app.onehr_ye_super());--> statement-breakpoint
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
    LEFT JOIN public.onehr_admin_role_holder h ON h.tenant_id = r.tenant_id AND h.role_id = r.id AND h.app_user_id = me.user_id
    WHERE h.app_user_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.role_assignment a
      WHERE a.tenant_id = app.current_tenant_id() AND a.app_user_id = me.user_id AND a.company_id IS NOT NULL
        AND ((a.role::text = 'bg_admin' AND r.builtin = 'bg') OR (a.role::text = 'bu_admin' AND r.builtin = 'bu')))
    ORDER BY (h.app_user_id IS NOT NULL) DESC, r.builtin LIMIT 1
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
REVOKE ALL ON FUNCTION app.onehr_my_access() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_my_access() TO ai_hr_app;
