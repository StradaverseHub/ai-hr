-- app.onehr_user_role_gives(employment, module): whether the person's user role opens one module, as automaticUserRole and
--   userRoleAllows say it: the role given by hand, else Full once confirmed (or by service, when that setting is on), else Basic.
--   No Year-End record: no. Only a function that checks its own caller may ask it.
CREATE FUNCTION app.onehr_user_role_gives(wanted_employment uuid, wanted_module text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS (
    SELECT p.tenant_id, g.id AS given, CASE
      WHEN COALESCE(e.final_confirmation_date, e.extended_confirmation_date, e.confirmation_date) <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN 'full'
      WHEN COALESCE(p.years_of_service, 0) > 1 AND EXISTS (SELECT 1 FROM public.onehr_ye_app_setting s
        WHERE s.tenant_id = p.tenant_id AND s.key = 'urole_service_counts' AND s.value = '1') THEN 'full'
      ELSE 'basic' END AS automatic
    FROM public.onehr_ye_person p
    JOIN public.employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL
    LEFT JOIN public.onehr_ye_user_role g ON g.tenant_id = p.tenant_id AND g.id = p.user_role_id
    WHERE p.tenant_id = app.current_tenant_id() AND p.employment_id = wanted_employment ORDER BY p.id LIMIT 1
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
-- app.onehr_submitted_counts(cycle): how many of the caller's own people have sent in each part of a running cycle, one row per
--   place they lead and part. Each seat answers to its own "<seat>.progress" switch and to the cycle's unit rule. Counts only:
--   no name, no date, no result. Nothing for an administrator, the Executive Chairman, a login with no seat or no login.
CREATE FUNCTION app.onehr_submitted_counts(wanted_cycle uuid)
RETURNS TABLE (kind text, scope_id uuid, department text, company text, part text, n integer, done integer)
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
  IF EXISTS (SELECT 1 FROM public.role_assignment a WHERE a.tenant_id = t AND a.app_user_id = viewer.id
      AND a.role::text IN ('super_admin', 'hr_admin', 'bg_admin', 'bu_admin'))
    OR EXISTS (SELECT 1 FROM public.onehr_admin_role_holder w JOIN public.onehr_admin_role ar ON ar.tenant_id = w.tenant_id AND ar.id = w.role_id
      AND ar.retired_at IS NULL WHERE w.tenant_id = t AND w.app_user_id = viewer.id) THEN RETURN; END IF;

  SELECT coalesce(array_agg(e.id), '{}') INTO mine FROM public.employment e
    WHERE e.person_id = viewer.person_id AND e.tenant_id = t AND app.onehr_own_live_employment(e.id);
  IF (app.onehr_chair_state() ->> 'chair')::uuid = ANY (mine) THEN RETURN; END IF;

  SELECT coalesce(array_agg(DISTINCT st.company_id) FILTER (WHERE st.seat_type = 'bg_ceo'), '{}'),
    coalesce(array_agg(DISTINCT g.id) FILTER (WHERE st.seat_type = 'group_chief' AND g.id IS NOT NULL), '{}'),
    coalesce(array_agg(DISTINCT app.onehr_calibration_lead_company(wanted_cycle, st.company_id)) FILTER (WHERE st.seat_type = 'bu_ceo'), '{}')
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
  WITH placed AS MATERIALIZED (
    SELECT o.review_id, o.employment_id, o.company_id, o.kpis, o.competencies, o.results_submitted_at, o.competency_status::text AS competency_status
    FROM public.performance_onehr_review o WHERE o.tenant_id = t AND o.cycle_id = wanted_cycle
  ), led AS MATERIALIZED (
    SELECT 'hod'::text AS kind, p.company_id AS scope_id, btrim(app.onehr_report_department(p.employment_id)) AS department, p.review_id
    FROM placed p WHERE NOT p.employment_id = ANY (mine) AND EXISTS (SELECT 1 FROM public.performance_hod_assignment h
      WHERE h.tenant_id = t AND h.subject_employment_id = p.employment_id AND h.hod_employment_id = ANY (heads)
        AND h.valid_from <= today AND (h.valid_to IS NULL OR h.valid_to > today))
    UNION ALL
    SELECT 'bu', u.id, NULL, p.review_id FROM unnest(units) u(id) JOIN placed p ON app.onehr_calibration_lead_company(wanted_cycle, p.company_id) = u.id
    UNION ALL
    SELECT 'cg', g.id, NULL, p.review_id FROM public.performance_onehr_bu_group g
      JOIN public.performance_onehr_bu_group_member m ON m.tenant_id = g.tenant_id AND m.group_id = g.id AND m.ended_at IS NULL
      JOIN placed p ON p.employment_id = m.employment_id AND p.company_id = g.company_id
    WHERE g.tenant_id = t AND g.id = ANY (unit_groups)
    UNION ALL
    SELECT 'bg', b.id, NULL, p.review_id FROM unnest(bgs) b(id) JOIN placed p ON app.onehr_business_group_node(p.company_id) = b.id
    UNION ALL
    SELECT 'gc', NULL, NULL, p.review_id FROM placed p WHERE EXISTS (SELECT 1 FROM public.performance_calibration_group_member m
      WHERE m.tenant_id = t AND m.employment_id = p.employment_id AND m.group_id = ANY (chief)
        AND m.valid_from <= today AND (m.valid_to IS NULL OR m.valid_to > today))
  ), known AS MATERIALIZED (
    SELECT p.*, app.onehr_review_takes_part(p.review_id) AS taking
    FROM placed p WHERE p.review_id IN (SELECT l.review_id FROM led l)
      AND EXISTS (SELECT 1 FROM public.onehr_ye_person y WHERE y.tenant_id = t AND y.employment_id = p.employment_id
        AND y.role IS DISTINCT FROM 'admin' AND y.is_demo IS DISTINCT FROM 1 AND y.left_at IS NULL)
  ), people AS MATERIALIZED (
    SELECT p.*, p.taking AND app.onehr_user_role_gives(p.employment_id, 'pm') AS has_pm,
      p.taking AND app.onehr_user_role_gives(p.employment_id, 'competency') AS has_competency,
      p.taking AND app.onehr_user_role_gives(p.employment_id, 'idp') AS has_plan
    FROM known p
  ), rated AS MATERIALIZED (
    -- Only subjects someone here rates: the two tests below are asked once for each of them.
    SELECT s.review_id FROM placed s WHERE EXISTS (SELECT 1 FROM public.performance_onehr_panel pn JOIN people p ON p.employment_id = pn.peer_employment_id
        WHERE pn.tenant_id = t AND pn.review_id = s.review_id AND pn.archived_at IS NULL)
      AND app.onehr_user_role_gives(s.employment_id, 'tm_rated') AND app.onehr_review_takes_part(s.review_id)
  ), owes AS (
    SELECT pn.peer_employment_id AS employment_id, bool_and(pn.submitted_at IS NOT NULL) AS given
    FROM public.performance_onehr_panel pn JOIN rated s ON s.review_id = pn.review_id
    WHERE pn.tenant_id = t AND pn.archived_at IS NULL GROUP BY 1
  ), planned AS (
    SELECT (extract(year FROM c.period_end)::int + CASE WHEN oc.policy ->> 'kind' = 'year_end' THEN 1 ELSE 0 END) AS year
    FROM public.review_cycle c JOIN public.performance_onehr_cycle oc ON oc.cycle_id = c.id AND oc.tenant_id = c.tenant_id
    WHERE c.id = wanted_cycle AND c.tenant_id = t
  ), parts AS (
    SELECT p.review_id, p.taking, v.part, v.ord, v.owed, v.sent FROM people p LEFT JOIN owes o ON o.employment_id = p.employment_id
    CROSS JOIN LATERAL (VALUES
      ('pm_results', 1, p.has_pm AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.kpis) k WHERE NOT coalesce((k ->> 'hrOwned')::boolean, false)),
        p.results_submitted_at IS NOT NULL),
      ('tc_self', 2, p.has_competency AND coalesce(jsonb_array_length(p.competencies) > 0, false), coalesce(p.competency_status <> 'pending', false)),
      ('idp_self', 3, p.has_plan, EXISTS (SELECT 1 FROM public.performance_onehr_plan pl, planned y
        WHERE pl.tenant_id = t AND pl.employment_id = p.employment_id AND pl.plan_year = y.year AND pl.status::text <> 'draft')),
      ('f360', 4, o.employment_id IS NOT NULL, coalesce(o.given, false))
    ) v(part, ord, owed, sent)
  )
  SELECT l.kind, l.scope_id, l.department, CASE WHEN l.kind = 'hod' THEN c.legal_name END, q.part,
    (count(*) FILTER (WHERE q.owed))::int, (count(*) FILTER (WHERE q.owed AND q.sent))::int
  -- A rating is owed by the rater wherever they sit, taking part or not; an HOD's people are those taking part.
  FROM led l JOIN parts q ON q.review_id = l.review_id AND (l.kind <> 'hod' OR q.taking) LEFT JOIN public.company c ON c.id = l.scope_id AND c.tenant_id = t
  GROUP BY l.kind, l.scope_id, l.department, c.legal_name, q.part, q.ord
  ORDER BY array_position(ARRAY['hod', 'bu', 'cg', 'bg', 'gc'], l.kind), lower(l.department), c.legal_name, l.scope_id, q.ord;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_submitted_counts(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_submitted_counts(uuid) TO ai_hr_app;
