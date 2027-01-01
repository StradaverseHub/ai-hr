-- The talent pool (OneHR onehr_talent.py): who may open it, whose people it holds, and the released Stars and Super Stars.
-- Its two leader switches start off: a CEO seat opens the page only once the super admin has ticked it. Every later talent
-- pool page asks app.onehr_talent_pool_scope(). Additive.

-- 1. Leader switches: these start off and need a stored tick. Every other switch stays on until it is switched off.
CREATE FUNCTION app.onehr_leader_default_off() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ARRAY['bu.talent_pool', 'bg.talent_pool']
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_leader_default_off() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_leader_default_off() TO ai_hr_app;--> statement-breakpoint
-- Every switch that is off now, stored or by default: the one list the two readers below share.
CREATE FUNCTION app.onehr_leader_switches_off() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT l.ability FROM public.onehr_leader_ability l WHERE l.tenant_id = app.current_tenant_id() AND NOT l.allowed
  UNION
  SELECT d.ability FROM unnest(app.onehr_leader_default_off()) d(ability)
  WHERE NOT EXISTS (SELECT 1 FROM public.onehr_leader_ability l
    WHERE l.tenant_id = app.current_tenant_id() AND l.ability = d.ability AND l.allowed)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_leader_switches_off() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_leader_switch_off(wanted text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.onehr_leader_switches_off() o(ability) WHERE o.ability = wanted)
$$;--> statement-breakpoint
-- My access: as 18900, with the switches off read from the list above.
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
    'abilitiesOff', (SELECT COALESCE(jsonb_agg(o.ability ORDER BY o.ability), '[]'::jsonb) FROM app.onehr_leader_switches_off() o(ability)),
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

-- 2. The caller's ticked CEO seats: a unit (business group and company) or, with no company, a whole business group.
CREATE FUNCTION app.onehr_talent_pool_seats() RETURNS TABLE(business_group text, company text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS MATERIALIZED (
    SELECT p.id, p.bgceo_bg FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id() AND p.id = app.onehr_ye_me()
  )
  SELECT s.business_group, s.company FROM me
    JOIN public.onehr_ye_buceo_seat s ON s.tenant_id = app.current_tenant_id() AND s.user_id = me.id
    WHERE NOT app.onehr_leader_switch_off('bu.talent_pool')
  UNION ALL
  SELECT me.bgceo_bg, NULL FROM me WHERE COALESCE(me.bgceo_bg, '') <> '' AND NOT app.onehr_leader_switch_off('bg.talent_pool')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_pool_seats() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- Whether the caller has a talent pool at all: the link and "not found" ask this.
CREATE FUNCTION app.onehr_talent_pool_open() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.onehr_talent_pool_seats())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_pool_open() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_talent_pool_open() TO ai_hr_app;--> statement-breakpoint

-- 3. THE scope (OneHR _scope): the people of those seats, by where they are filed and never by where they are calibrated.
-- Never the caller, their own line upwards, another seat holder, a calibrator, the Executive Chairman, an administrator,
-- a leaver or a Grade H holder.
CREATE FUNCTION app.onehr_talent_pool_scope() RETURNS TABLE(subject_id integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH RECURSIVE me AS MATERIALIZED (
    SELECT p.id, p.manager_id, p.hod_id FROM public.onehr_ye_person p
    WHERE p.tenant_id = app.current_tenant_id() AND p.id = app.onehr_ye_me()
  ), up(id) AS (
    SELECT v.id FROM me CROSS JOIN LATERAL (VALUES (me.manager_id), (me.hod_id)) v(id) WHERE v.id IS NOT NULL
    UNION
    SELECT p.manager_id FROM up JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.id = up.id
      WHERE p.manager_id IS NOT NULL
  ), seat AS MATERIALIZED (SELECT * FROM app.onehr_talent_pool_seats()),
  buceo AS MATERIALIZED (SELECT s.user_id FROM public.onehr_ye_buceo_seat s WHERE s.tenant_id = app.current_tenant_id())
  SELECT p.id FROM public.onehr_ye_person p CROSS JOIN me
  WHERE p.tenant_id = app.current_tenant_id() AND p.id <> me.id AND p.role <> 'admin' AND p.left_at IS NULL
    AND (EXISTS (SELECT 1 FROM seat WHERE seat.company IS NULL AND seat.business_group = p.business_group)
      OR (EXISTS (SELECT 1 FROM seat WHERE seat.business_group = p.business_group AND seat.company = p.company)
        AND p.id NOT IN (SELECT buceo.user_id FROM buceo)))
    AND upper(btrim(COALESCE(p.job_grade, ''))) <> 'H' AND COALESCE(p.bgceo_bg, '') = ''
    AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_pm_group g WHERE g.tenant_id = p.tenant_id AND g.calibrator_id = p.id)
    AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_app_setting a WHERE a.tenant_id = p.tenant_id AND a.key = 'exec_chair_id'
      AND btrim(a.value) = p.id::text)
    AND p.employment_id IS DISTINCT FROM (app.onehr_chair_state()->>'chair')::uuid
    AND p.id NOT IN (SELECT up.id FROM up)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_pool_scope() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_talent_pool_scope() TO ai_hr_app;--> statement-breakpoint

-- 4. The Year-Ends from 2026 with a talent status of these people released to leaders. "waiting" is who in the scope has no
-- talent release that year: a year is complete when none of them has both final bands. No band leaves this function.
CREATE FUNCTION app.onehr_talent_pool_years() RETURNS TABLE(cycle_id integer, year integer, released_at text, waiting integer[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH scope AS MATERIALIZED (SELECT s.subject_id FROM app.onehr_talent_pool_scope() s)
  SELECT c.id, c.year, max(r.released_at), ARRAY(SELECT s.subject_id FROM scope s WHERE NOT EXISTS (
      SELECT 1 FROM public.onehr_ye_leader_release x WHERE x.tenant_id = app.current_tenant_id() AND x.cycle_id = c.id
        AND x.subject_id = s.subject_id AND x.kind = 'talent') ORDER BY s.subject_id)
  FROM scope JOIN public.onehr_ye_leader_release r ON r.tenant_id = app.current_tenant_id() AND r.subject_id = scope.subject_id AND r.kind = 'talent'
    JOIN public.onehr_ye_cycle c ON c.tenant_id = r.tenant_id AND c.id = r.cycle_id AND c.half = 2 AND c.year >= 2026
  GROUP BY c.id, c.year
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_pool_years() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_talent_pool_years() TO ai_hr_app;--> statement-breakpoint

-- 5. The list for one of those Year-Ends, in one read: Stars and Super Stars whose talent status is released to leaders, that
-- year only. A cycle that is not one of the years above gives nobody. A caller with no talent pool gets null.
CREATE FUNCTION app.onehr_talent_pool(pool_cycle integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH scope AS MATERIALIZED (
    SELECT p.* FROM app.onehr_talent_pool_scope() s JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.id = s.subject_id
  ), pinned AS (
    SELECT scope.*, CASE WHEN pg_input_is_valid(t.detail, 'jsonb') THEN t.detail::jsonb->>'name' END AS status
    FROM scope JOIN public.onehr_ye_cycle c ON c.tenant_id = app.current_tenant_id() AND c.id = pool_cycle AND c.half = 2 AND c.year >= 2026
      JOIN public.onehr_ye_leader_release r ON r.tenant_id = c.tenant_id AND r.cycle_id = c.id AND r.subject_id = scope.id AND r.kind = 'talent'
      JOIN public.onehr_ye_result_pin t ON t.tenant_id = c.tenant_id AND t.cycle_id = c.id AND t.subject_id = scope.id AND t.kind = 'talent'
  )
  SELECT CASE WHEN app.onehr_talent_pool_open() THEN jsonb_build_object(
    'byUnit', EXISTS (SELECT 1 FROM app.onehr_talent_pool_seats() s WHERE s.company IS NULL)
      OR (SELECT count(*) > 1 FROM (SELECT DISTINCT scope.business_group, scope.company FROM scope) u),
    'people', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'title', p.job_title, 'grade', p.job_grade,
        'department', p.department, 'businessGroup', p.business_group, 'company', p.company, 'status', p.status) ORDER BY p.id)
      FROM pinned p WHERE p.status IN ('Super Star', 'Star')), '[]'::jsonb)) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_pool(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_talent_pool(integer) TO ai_hr_app;
