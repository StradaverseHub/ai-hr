-- OneHR user roles (Full, Basic and custom): the two tables of 11010 take the super admin's writes, and
-- the two built-in roles are made where a company has none, with the ticks OneHR starts them on.
ALTER TABLE public.onehr_ye_user_role
  ADD COLUMN name text,
  ADD COLUMN retired_at timestamptz,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();--> statement-breakpoint
UPDATE public.onehr_ye_user_role SET name = CASE builtin WHEN 'full' THEN 'Full' ELSE 'Basic' END
  WHERE name IS NULL AND builtin IN ('full', 'basic');--> statement-breakpoint
CREATE UNIQUE INDEX onehr_ye_user_role_name_uq ON public.onehr_ye_user_role (tenant_id, lower(name));--> statement-breakpoint
CREATE UNIQUE INDEX onehr_ye_user_role_builtin_uq ON public.onehr_ye_user_role (tenant_id, builtin);--> statement-breakpoint
WITH made AS (
  INSERT INTO public.onehr_ye_user_role (tenant_id, id, builtin, name)
  SELECT t.id, COALESCE((SELECT max(r.id) FROM public.onehr_ye_user_role r WHERE r.tenant_id = t.id), 0) + b.n, b.builtin, b.name
  FROM public.tenant t
  CROSS JOIN (VALUES ('full', 'Full', 1), ('basic', 'Basic', 2)) AS b(builtin, name, n)
  WHERE NOT EXISTS (SELECT 1 FROM public.onehr_ye_user_role r WHERE r.tenant_id = t.id AND r.builtin = b.builtin)
  RETURNING tenant_id, id, builtin
)
INSERT INTO public.onehr_ye_user_role_module (tenant_id, role_id, module)
SELECT made.tenant_id, made.id, m.module
FROM made
CROSS JOIN (VALUES
  ('pm'),
  ('tm_rated'),
  ('tm_rate'),
  ('competency'),
  ('idp'),
  ('lms'),
  ('lms.xp'),
  ('lms.academy'),
  ('lms.self_log'),
  ('lms_self'),
  ('lms_self.own'),
  ('lms_self.lm'),
  ('lms_self.hod'),
  ('lms_self.bu'),
  ('lms_self.bg'),
  ('results'),
  ('gradeh')
) AS m(module)
WHERE made.builtin = 'full' OR m.module NOT IN ('pm', 'tm_rated', 'competency');--> statement-breakpoint
GRANT INSERT, UPDATE ON public.onehr_ye_user_role TO ai_hr_app;--> statement-breakpoint
GRANT INSERT, DELETE ON public.onehr_ye_user_role_module TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_ye_user_role_super_insert ON public.onehr_ye_user_role AS RESTRICTIVE FOR INSERT WITH CHECK (app.onehr_ye_super());--> statement-breakpoint
CREATE POLICY onehr_ye_user_role_super_update ON public.onehr_ye_user_role AS RESTRICTIVE FOR UPDATE USING (app.onehr_ye_super()) WITH CHECK (app.onehr_ye_super());--> statement-breakpoint
CREATE POLICY onehr_ye_user_role_super_delete ON public.onehr_ye_user_role AS RESTRICTIVE FOR DELETE USING (app.onehr_ye_super());--> statement-breakpoint
CREATE POLICY onehr_ye_user_role_module_super_insert ON public.onehr_ye_user_role_module AS RESTRICTIVE FOR INSERT WITH CHECK (app.onehr_ye_super());--> statement-breakpoint
CREATE POLICY onehr_ye_user_role_module_super_update ON public.onehr_ye_user_role_module AS RESTRICTIVE FOR UPDATE USING (app.onehr_ye_super()) WITH CHECK (app.onehr_ye_super());--> statement-breakpoint
CREATE POLICY onehr_ye_user_role_module_super_delete ON public.onehr_ye_user_role_module AS RESTRICTIVE FOR DELETE USING (app.onehr_ye_super());--> statement-breakpoint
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
    SELECT p.confirmation_date, p.years_of_service, r.id AS role_id FROM public.onehr_ye_person p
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
