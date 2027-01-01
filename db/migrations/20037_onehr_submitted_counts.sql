-- app.onehr_user_role_gives(employment, module): whether the person's user role opens one module, as automaticUserRole and
--   userRoleAllows say it: the role given by hand, else Full once confirmed (or by service, when that setting is on), else Basic.
--   Someone added since the Year-End records came over has none: their confirmation date decides. Only a function that
--   checks its own caller may ask it.
CREATE FUNCTION app.onehr_user_role_gives(wanted_employment uuid, wanted_module text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS (
    SELECT e.tenant_id, g.id AS given, CASE
      WHEN COALESCE(e.final_confirmation_date, e.extended_confirmation_date, e.confirmation_date) <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN 'full'
      WHEN COALESCE(p.years_of_service, 0) > 1 AND EXISTS (SELECT 1 FROM public.onehr_ye_app_setting s
        WHERE s.tenant_id = e.tenant_id AND s.key = 'urole_service_counts' AND s.value = '1') THEN 'full'
      ELSE 'basic' END AS automatic
    FROM public.employment e
    LEFT JOIN public.onehr_ye_person p ON p.tenant_id = e.tenant_id AND p.employment_id = e.id
    LEFT JOIN public.onehr_ye_user_role g ON g.tenant_id = e.tenant_id AND g.id = p.user_role_id
    WHERE e.tenant_id = app.current_tenant_id() AND e.id = wanted_employment AND e.voided_at IS NULL ORDER BY p.id LIMIT 1
  ), held AS (
    SELECT me.tenant_id, me.automatic, COALESCE(me.given, (SELECT b.id FROM public.onehr_ye_user_role b
      WHERE b.tenant_id = me.tenant_id AND b.builtin = me.automatic)) AS role_id FROM me
  )
  SELECT COALESCE((SELECT CASE
    WHEN h.role_id IS NOT NULL THEN EXISTS (SELECT 1 FROM public.onehr_ye_user_role_module m
      WHERE m.tenant_id = h.tenant_id AND m.role_id = h.role_id AND m.module = wanted_module)
    ELSE h.automatic = 'full' OR wanted_module NOT IN ('pm', 'tm_rated', 'competency') END FROM held h), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_user_role_gives(uuid, text) FROM PUBLIC;--> statement-breakpoint
-- app.onehr_admin_login(user): whether a login holds an administrator's role. For the functions here only.
CREATE FUNCTION app.onehr_admin_login(wanted_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.role_assignment a WHERE a.tenant_id = app.current_tenant_id() AND a.app_user_id = wanted_user
      AND a.role::text IN ('super_admin', 'hr_admin', 'bg_admin', 'bu_admin'))
    OR EXISTS (SELECT 1 FROM public.onehr_admin_role_holder w JOIN public.onehr_admin_role ar ON ar.tenant_id = w.tenant_id AND ar.id = w.role_id
      AND ar.retired_at IS NULL WHERE w.tenant_id = app.current_tenant_id() AND w.app_user_id = wanted_user)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_admin_login(uuid) FROM PUBLIC;--> statement-breakpoint
-- app.onehr_counted_people(): everyone a progress count may be about, with the company they work in now: not an administrator,
--   a demo account or a leaver. Someone with no Year-End record counts unless their login is an administrator's.
--   The dashboard and the progress emails both ask it. For the functions here only.
CREATE FUNCTION app.onehr_counted_people() RETURNS TABLE (employment_id uuid, company_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT e.id, e.company_id FROM public.employment e
  WHERE e.tenant_id = app.current_tenant_id() AND e.voided_at IS NULL
    AND (e.terminated_on IS NULL OR e.terminated_on > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    AND CASE WHEN EXISTS (SELECT 1 FROM public.onehr_ye_person y WHERE y.tenant_id = e.tenant_id AND y.employment_id = e.id)
      THEN EXISTS (SELECT 1 FROM public.onehr_ye_person y WHERE y.tenant_id = e.tenant_id AND y.employment_id = e.id
        AND y.role IS DISTINCT FROM 'admin' AND y.is_demo IS DISTINCT FROM 1 AND y.left_at IS NULL)
      ELSE NOT EXISTS (SELECT 1 FROM public.app_user u WHERE u.tenant_id = e.tenant_id AND u.person_id = e.person_id AND u.archived_at IS NULL
        AND app.onehr_admin_login(u.id)) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_counted_people() FROM PUBLIC;--> statement-breakpoint
-- app.onehr_ratings_owed(cycle, raters): how many 360 ratings each of these people owes and has given, for colleagues who take
--   part in the 360. The rater need not take part or have a review. NULL raters: everyone. For the functions here only.
CREATE FUNCTION app.onehr_ratings_owed(wanted_cycle uuid, raters uuid[]) RETURNS TABLE (employment_id uuid, n integer, done integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH asked AS MATERIALIZED (
    SELECT pn.peer_employment_id, pn.review_id, pn.submitted_at, o.employment_id AS subject FROM public.performance_onehr_panel pn
    JOIN public.performance_onehr_review o ON o.review_id = pn.review_id AND o.tenant_id = pn.tenant_id
    WHERE pn.tenant_id = app.current_tenant_id() AND o.cycle_id = wanted_cycle AND pn.archived_at IS NULL
      AND (raters IS NULL OR pn.peer_employment_id = ANY (raters))
  ), rated AS MATERIALIZED (
    -- The two tests are asked once for each subject.
    SELECT s.review_id FROM (SELECT DISTINCT review_id, subject FROM asked) s
    WHERE app.onehr_user_role_gives(s.subject, 'tm_rated') AND app.onehr_review_takes_part(s.review_id)
  )
  SELECT a.peer_employment_id, count(*)::int, count(a.submitted_at)::int FROM asked a JOIN rated USING (review_id)
  WHERE a.peer_employment_id IN (SELECT c.employment_id FROM app.onehr_counted_people() c) GROUP BY 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ratings_owed(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint
-- app.onehr_person_takes_part(cycle, employment): whether someone takes part in a running cycle. With a review and an opening
--   decision the review's own rule answers. Without, the same rule from the person alone, as participantOf says it: grade H,
--   the lowest job grade and the unit rule first, then a choice made by hand, then confirmed or past a year's service.
--   For the functions here only.
CREATE FUNCTION app.onehr_person_takes_part(wanted_cycle uuid, wanted_employment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT CASE WHEN r.id IS NOT NULL AND s.cycle_id IS NOT NULL THEN app.onehr_review_takes_part(r.id)
    WHEN c.status NOT IN ('open', 'calibration') OR e.terminated_on IS NOT NULL OR (c.company_id IS NOT NULL AND c.company_id <> e.company_id) THEN false
    WHEN coalesce(j.grade = 'H', false) OR app.assessment_unit_excluded(c.id, e.id) THEN false
    WHEN oc.min_job_grade IS NOT NULL AND NOT coalesce(CASE WHEN j.grade ~ '^[0-9]+$' THEN j.grade::numeric >= oc.min_job_grade END, false) THEN false
    WHEN s.override IS NOT NULL THEN s.override = 'add'
    WHEN s.reason IN ('native_rule', 'existing_review') THEN s.eligible_at_open
    ELSE coalesce(e.confirmation_date <= d.today, false) OR e.hired_on + interval '1 year' < d.today END
  FROM public.review_cycle c
  JOIN public.performance_onehr_cycle oc ON oc.cycle_id = c.id AND oc.tenant_id = c.tenant_id
  JOIN public.employment e ON e.id = wanted_employment AND e.tenant_id = c.tenant_id AND e.voided_at IS NULL
  CROSS JOIN (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today) d
  LEFT JOIN LATERAL (SELECT upper(regexp_replace(btrim(g.code), '^JG\s*', '', 'i')) AS grade FROM public.job_grade g
    WHERE g.id = e.grade_id AND g.tenant_id = e.tenant_id) j ON true
  LEFT JOIN public.performance_review r ON r.cycle_id = c.id AND r.employment_id = e.id AND r.tenant_id = c.tenant_id
  LEFT JOIN public.performance_assessment_participation s ON s.cycle_id = c.id AND s.employment_id = e.id AND s.tenant_id = c.tenant_id
  WHERE c.id = wanted_cycle AND c.tenant_id = app.current_tenant_id()
  ORDER BY r.id LIMIT 1), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_person_takes_part(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- app.onehr_progress_ratings(cycle): the progress emails' own read: everyone they count, by id, with the 360 ratings owed and
--   given. Two counts a person: not whom they rate, when, or what they said. Answers only a tenant-wide super admin, the
--   login the email job runs as; nothing for anyone else.
CREATE FUNCTION app.onehr_progress_ratings(wanted_cycle uuid) RETURNS TABLE (employment_id uuid, n integer, done integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.employment_id, coalesce(o.n, 0), coalesce(o.done, 0) FROM app.onehr_counted_people() c
  LEFT JOIN app.onehr_ratings_owed(wanted_cycle, NULL) o ON o.employment_id = c.employment_id
  WHERE EXISTS (SELECT 1 FROM public.app_user u JOIN public.role_assignment r ON r.app_user_id = u.id AND r.tenant_id = u.tenant_id
    WHERE u.id = app.current_user_id() AND u.tenant_id = app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
      AND r.role::text = 'super_admin' AND r.company_id IS NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_progress_ratings(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_progress_ratings(uuid) TO ai_hr_app;--> statement-breakpoint
-- app.onehr_submitted_counts(cycle): how many of the caller's own people have sent in each part of a running cycle, one row per
--   place they lead and part, 0 of 0 included: an HOD's departments, a BU CEO's units (a joined unit's one by one; lead_id is
--   the unit its card goes by), each calibration group, the business group, a Group Chief's groups together. Each seat
--   answers to its own "<seat>.progress" switch and to the cycle's unit rule. Counts only: no name, no date, no result.
--   Nothing for an administrator, the Executive Chairman, a login with no seat or no login.
CREATE FUNCTION app.onehr_submitted_counts(wanted_cycle uuid)
RETURNS TABLE (kind text, scope_id uuid, lead_id uuid, department text, company text, part text, n integer, done integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  t uuid := app.current_tenant_id();
  viewer public.app_user;
  mine uuid[]; heads uuid[]; units uuid[]; unit_groups uuid[]; bgs uuid[]; chief uuid[];
BEGIN
  SELECT u.* INTO viewer FROM public.app_user u
    WHERE u.id = app.current_user_id() AND u.tenant_id = t AND u.archived_at IS NULL AND NOT app.login_blocked(u.id);
  IF viewer.id IS NULL OR viewer.person_id IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.review_cycle c JOIN public.performance_onehr_cycle oc ON oc.cycle_id = c.id AND oc.tenant_id = c.tenant_id
    WHERE c.id = wanted_cycle AND c.tenant_id = t AND c.status IN ('open', 'calibration') AND NOT app.onehr_is_early_year(oc.policy)) THEN RETURN; END IF;
  IF app.onehr_admin_login(viewer.id) THEN RETURN; END IF;

  SELECT coalesce(array_agg(e.id), '{}') INTO mine FROM public.employment e
    WHERE e.person_id = viewer.person_id AND e.tenant_id = t AND app.onehr_own_live_employment(e.id);
  IF (app.onehr_chair_state() ->> 'chair')::uuid = ANY (mine) THEN RETURN; END IF;

  SELECT coalesce(array_agg(DISTINCT st.company_id) FILTER (WHERE st.seat_type = 'bg_ceo'), '{}'),
    coalesce(array_agg(DISTINCT g.id) FILTER (WHERE st.seat_type = 'group_chief' AND g.id IS NOT NULL), '{}'),
    coalesce(array_agg(DISTINCT st.company_id) FILTER (WHERE st.seat_type = 'bu_ceo'), '{}')
  INTO bgs, chief, units
  FROM public.performance_leader_seat st
  LEFT JOIN public.performance_calibration_group g ON g.id = st.calibration_group_id AND g.tenant_id = st.tenant_id AND g.retired_at IS NULL
  WHERE st.tenant_id = t AND st.holder_employment_id = ANY (mine) AND st.valid_from <= today AND (st.valid_to IS NULL OR st.valid_to > today)
    AND NOT app.assessment_unit_excluded(wanted_cycle, st.holder_employment_id);
  SELECT coalesce(array_agg(g.id), '{}') INTO unit_groups FROM public.performance_onehr_bu_group g
    WHERE g.tenant_id = t AND g.retired_at IS NULL AND g.calibrator_employment_id = ANY (mine)
      AND NOT app.assessment_unit_excluded(wanted_cycle, g.calibrator_employment_id);
  -- Any other seat takes the HOD's role away, whatever that seat's own switch says and whether or not its unit is in this cycle.
  SELECT coalesce(array_agg(DISTINCT m), '{}') INTO heads FROM unnest(mine) m
    WHERE NOT app.assessment_unit_excluded(wanted_cycle, m)
      AND NOT EXISTS (SELECT 1 FROM public.performance_leader_seat st WHERE st.tenant_id = t AND st.holder_employment_id = ANY (mine)
        AND st.valid_from <= today AND (st.valid_to IS NULL OR st.valid_to > today))
      AND NOT EXISTS (SELECT 1 FROM public.performance_onehr_bu_group g WHERE g.tenant_id = t AND g.retired_at IS NULL AND g.calibrator_employment_id = ANY (mine));

  IF app.onehr_leader_switch_off('hod.progress') THEN heads := '{}'; END IF;
  IF app.onehr_leader_switch_off('bu.progress') THEN units := '{}'; END IF;
  IF app.onehr_leader_switch_off('cg.progress') THEN unit_groups := '{}'; END IF;
  IF app.onehr_leader_switch_off('bg.progress') THEN bgs := '{}'; END IF;
  IF app.onehr_leader_switch_off('gc.progress') THEN chief := '{}'; END IF;
  IF cardinality(heads) + cardinality(units) + cardinality(unit_groups) + cardinality(bgs) + cardinality(chief) = 0 THEN RETURN; END IF;

  RETURN QUERY
  WITH counted AS MATERIALIZED (
    SELECT p.employment_id, p.company_id FROM app.onehr_counted_people() p
  ), headed AS MATERIALIZED (
    SELECT p.employment_id, p.company_id, btrim(app.onehr_report_department(p.employment_id)) AS department
    FROM counted p WHERE NOT p.employment_id = ANY (mine) AND EXISTS (SELECT 1 FROM public.performance_hod_assignment h
      WHERE h.tenant_id = t AND h.subject_employment_id = p.employment_id AND h.hod_employment_id = ANY (heads)
        AND h.valid_from <= today AND (h.valid_to IS NULL OR h.valid_to > today))
  ), scopes AS (
    SELECT DISTINCT 'hod'::text AS kind, h.company_id AS scope_id, h.company_id AS lead_id, h.department FROM headed h
    UNION ALL SELECT 'bu', u.id, app.onehr_calibration_lead_company(wanted_cycle, u.id), NULL FROM unnest(units) u(id)
    UNION ALL SELECT 'cg', g.id, g.id, NULL FROM unnest(unit_groups) g(id)
    UNION ALL SELECT 'bg', b.id, b.id, NULL FROM unnest(bgs) b(id)
    UNION ALL SELECT 'gc', NULL, NULL, NULL WHERE cardinality(chief) > 0
  ), led AS MATERIALIZED (
    SELECT 'hod'::text AS kind, h.company_id AS scope_id, h.department, h.employment_id FROM headed h
    UNION ALL
    SELECT 'bu', p.company_id, NULL, p.employment_id FROM counted p WHERE p.company_id = ANY (units)
    UNION ALL
    SELECT 'cg', g.id, NULL, p.employment_id FROM public.performance_onehr_bu_group g
      JOIN public.performance_onehr_bu_group_member m ON m.tenant_id = g.tenant_id AND m.group_id = g.id AND m.ended_at IS NULL
      JOIN counted p ON p.employment_id = m.employment_id AND p.company_id = g.company_id
    WHERE g.tenant_id = t AND g.id = ANY (unit_groups)
    UNION ALL
    SELECT 'bg', app.onehr_business_group_node(p.company_id), NULL, p.employment_id FROM counted p
      WHERE cardinality(bgs) > 0 AND app.onehr_business_group_node(p.company_id) = ANY (bgs)
    UNION ALL
    SELECT 'gc', NULL, NULL, p.employment_id FROM counted p WHERE EXISTS (SELECT 1 FROM public.performance_calibration_group_member m
      WHERE m.tenant_id = t AND m.employment_id = p.employment_id AND m.group_id = ANY (chief)
        AND m.valid_from <= today AND (m.valid_to IS NULL OR m.valid_to > today))
  ), known AS MATERIALIZED (
    -- Someone may have no review in this cycle: they owe their ratings and, when they take part, their Career Plan.
    SELECT i.employment_id, o.kpis, o.competencies, o.results_submitted_at, o.competency_status::text AS competency_status,
      app.onehr_person_takes_part(wanted_cycle, i.employment_id) AS taking
    FROM (SELECT DISTINCT l.employment_id FROM led l) i
    LEFT JOIN public.performance_onehr_review o ON o.tenant_id = t AND o.cycle_id = wanted_cycle AND o.employment_id = i.employment_id
  ), people AS MATERIALIZED (
    SELECT p.*, p.taking AND app.onehr_user_role_gives(p.employment_id, 'pm') AS has_pm,
      p.taking AND app.onehr_user_role_gives(p.employment_id, 'competency') AS has_competency,
      p.taking AND app.onehr_user_role_gives(p.employment_id, 'idp') AS has_plan
    FROM known p
  ), owes AS MATERIALIZED (
    SELECT r.employment_id, r.done >= r.n AS given FROM app.onehr_ratings_owed(wanted_cycle, (SELECT array_agg(p.employment_id) FROM known p)) r
  ), planned AS (
    SELECT (extract(year FROM c.period_end)::int + CASE WHEN oc.policy ->> 'kind' = 'year_end' THEN 1 ELSE 0 END) AS year
    FROM public.review_cycle c JOIN public.performance_onehr_cycle oc ON oc.cycle_id = c.id AND oc.tenant_id = c.tenant_id
    WHERE c.id = wanted_cycle AND c.tenant_id = t
  ), parts AS (
    SELECT p.employment_id, p.taking, v.part, v.ord, v.owed, v.sent FROM people p LEFT JOIN owes o ON o.employment_id = p.employment_id
    CROSS JOIN LATERAL (VALUES
      ('pm_results', 1, p.has_pm AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.kpis) k WHERE NOT coalesce((k ->> 'hrOwned')::boolean, false)),
        p.results_submitted_at IS NOT NULL),
      ('tc_self', 2, p.has_competency AND coalesce(jsonb_array_length(p.competencies) > 0, false), coalesce(p.competency_status <> 'pending', false)),
      ('idp_self', 3, p.has_plan, EXISTS (SELECT 1 FROM public.performance_onehr_plan pl, planned y
        WHERE pl.tenant_id = t AND pl.employment_id = p.employment_id AND pl.plan_year = y.year AND pl.status::text <> 'draft')),
      ('f360', 4, o.employment_id IS NOT NULL, coalesce(o.given, false))
    ) v(part, ord, owed, sent)
  )
  SELECT s.kind, s.scope_id, s.lead_id, s.department, CASE WHEN s.kind = 'hod' THEN c.legal_name END, v.part,
    (count(*) FILTER (WHERE q.owed))::int, (count(*) FILTER (WHERE q.owed AND q.sent))::int
  -- A rating is owed by the rater wherever they sit, taking part or not; an HOD's people are those taking part.
  FROM scopes s CROSS JOIN (VALUES ('pm_results', 1), ('tc_self', 2), ('idp_self', 3), ('f360', 4)) v(part, ord)
  LEFT JOIN led l ON l.kind = s.kind AND l.scope_id IS NOT DISTINCT FROM s.scope_id AND l.department IS NOT DISTINCT FROM s.department
  LEFT JOIN parts q ON q.employment_id = l.employment_id AND q.ord = v.ord AND (s.kind <> 'hod' OR q.taking)
  LEFT JOIN public.company c ON c.id = s.scope_id AND c.tenant_id = t
  LEFT JOIN public.company g ON g.id = app.onehr_business_group_node(c.id) AND g.tenant_id = t
  GROUP BY s.kind, s.scope_id, s.lead_id, s.department, c.legal_name, g.legal_name, v.part, v.ord
  ORDER BY array_position(ARRAY['hod', 'bu', 'cg', 'bg', 'gc'], s.kind), lower(s.department), CASE WHEN s.kind = 'bu' THEN g.legal_name END,
    c.legal_name, s.scope_id, v.ord;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_submitted_counts(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_submitted_counts(uuid) TO ai_hr_app;
