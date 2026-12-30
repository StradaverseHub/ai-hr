-- The admin report for an administrator who covers part of a cycle held for the whole group. The live app asks one tick for the
-- report and its Excel: reports.read. Review, panel, calibration and profit rows stay closed to them: each function below hands
-- over what one report needs, for people they cover, never themselves, and no result, band, answer or remark.
--
-- app.onehr_report_company(company): the caller may report on this company: the super admin, or a role with the tick that covers it.
CREATE FUNCTION app.onehr_report_company(wanted_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_ye_super() OR (
    coalesce((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'reports.read', false)
    AND EXISTS (SELECT 1 FROM app.onehr_my_scope() held(company_id)
      CROSS JOIN LATERAL app.company_subtree(held.company_id) covered(company_id) WHERE covered.company_id = wanted_company))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_report_company(uuid) FROM PUBLIC;
--> statement-breakpoint
-- app.onehr_report_person(employment): the caller may see this person on a report: covered with the tick, not the caller, and a
--   record that counts (not voided, not still waiting in an import). For the functions here only.
CREATE FUNCTION app.onehr_report_person(wanted_employment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_admin_ticked('reports.read', wanted_employment) AND EXISTS (SELECT 1 FROM public.employment e
    WHERE e.id = wanted_employment AND e.tenant_id = app.current_tenant_id() AND NOT app.is_self_person(e.person_id)
      AND e.voided_at IS NULL AND app.import_marker_visible(e.import_pending_attempt_id))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_report_person(uuid) FROM PUBLIC;
--> statement-breakpoint
-- app.onehr_report_opens(cycle): the caller may build a report on this cycle: they administer it, as before, or they may open its
--   pages (19850) and somebody taking part is in a company they may report on.
CREATE FUNCTION app.onehr_report_opens(wanted_cycle uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(app.onehr_cycle_admin(wanted_cycle), false) OR (app.onehr_cycle_admin_view(wanted_cycle)
    AND EXISTS (SELECT 1 FROM (SELECT DISTINCT r.company_id FROM public.performance_onehr_review r
        WHERE r.cycle_id = wanted_cycle AND r.tenant_id = app.current_tenant_id()) taking_part
      WHERE app.onehr_report_company(taking_part.company_id)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_report_opens(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_report_opens(uuid) TO ai_hr_app;
--> statement-breakpoint
-- app.onehr_report_companies(cycle): the companies the caller may report on, with the profit figure entered for each and for its
--   business group (a company with no figure of its own reads its group's).
CREATE FUNCTION app.onehr_report_companies(wanted_cycle uuid)
RETURNS TABLE (id uuid, name text, parent uuid, group_name text, own_pct numeric, group_pct numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.id, c.legal_name, c.parent_company_id, coalesce(g.legal_name, ''),
    (SELECT f.achievement_pct FROM public.performance_assessment_profit_achievement f
      WHERE f.tenant_id = c.tenant_id AND f.cycle_id = wanted_cycle AND f.company_id = c.id),
    (SELECT f.achievement_pct FROM public.performance_assessment_profit_achievement f
      WHERE f.tenant_id = c.tenant_id AND f.cycle_id = wanted_cycle AND f.company_id = c.parent_company_id)
  FROM public.review_cycle rc JOIN public.company c ON c.tenant_id = rc.tenant_id AND (rc.company_id IS NULL OR c.id = rc.company_id)
    LEFT JOIN public.company g ON g.id = c.parent_company_id AND g.tenant_id = c.tenant_id
  WHERE rc.id = wanted_cycle AND rc.tenant_id = app.current_tenant_id() AND c.archived_at IS NULL
    AND app.onehr_report_opens(wanted_cycle) AND app.onehr_report_company(c.id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_report_companies(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_report_companies(uuid) TO ai_hr_app;
--> statement-breakpoint
-- app.onehr_report_department(employment): the department someone sits in today. For the functions here only.
CREATE FUNCTION app.onehr_report_department(wanted_employment uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT d.name FROM public.assignment a JOIN public.department d ON d.id = a.department_id AND d.tenant_id = a.tenant_id
    WHERE a.employment_id = wanted_employment AND a.tenant_id = app.current_tenant_id() AND a.superseded_at IS NULL
      AND a.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (a.valid_to IS NULL OR a.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
    ORDER BY a.valid_from DESC, a.id LIMIT 1), '')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_report_department(uuid) FROM PUBLIC;
--> statement-breakpoint
-- app.onehr_report_progress(cycle): where each participant's parts stand, as counts and yes or no.
CREATE FUNCTION app.onehr_report_progress(wanted_cycle uuid)
RETURNS TABLE (name text, code text, company_id uuid, department text, grade text, lines jsonb, performance_confirmed boolean,
  results_submitted boolean, competency_status text, competency_count int, calibration text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.full_name, e.employee_code, r.company_id, app.onehr_report_department(e.id), r.grade,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('setting', k.line -> 'setting', 'checkedIn', jsonb_typeof(k.line -> 'checkIn') = 'object')), '[]'::jsonb)
      FROM jsonb_array_elements(r.kpis) k(line)),
    r.manager_performance IS NOT NULL, r.results_submitted_at IS NOT NULL, r.competency_status::text,
    CASE WHEN jsonb_typeof(r.competencies) = 'array' THEN jsonb_array_length(r.competencies) ELSE 0 END,
    coalesce((SELECT CASE
        WHEN bool_or(app.assessment_calibration_axis_confirmed(s.tier, ce.potential_locked_at, s.potential_locked_at)) THEN 'locked'
        WHEN bool_or(ce.potential IS NOT NULL) THEN 'draft' END
      FROM public.performance_onehr_calibration_entry ce
        JOIN public.performance_onehr_calibration s ON s.id = ce.session_id AND s.tenant_id = ce.tenant_id
      WHERE ce.review_id = r.review_id AND ce.tenant_id = r.tenant_id AND s.cycle_id = r.cycle_id), 'none')
  FROM public.performance_onehr_review r
    JOIN public.employment e ON e.id = r.employment_id AND e.tenant_id = r.tenant_id
    JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
  WHERE r.cycle_id = wanted_cycle AND r.tenant_id = app.current_tenant_id()
    AND r.company_id IN (SELECT u.id FROM public.company u WHERE u.tenant_id = app.current_tenant_id() AND app.onehr_report_company(u.id))
    AND app.onehr_report_person(e.id)
    AND app.onehr_review_takes_part(r.review_id)
  ORDER BY p.full_name, r.review_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_report_progress(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_report_progress(uuid) TO ai_hr_app;
--> statement-breakpoint
-- app.onehr_report_assessors(cycle): each assessor's 360 tasks and how many are in, over people the caller covers on both sides,
--   and only for a 360 that has closed (12230). It never says who was rated.
CREATE FUNCTION app.onehr_report_assessors(wanted_cycle uuid)
RETURNS TABLE (name text, code text, company_id uuid, department text, assigned int, done int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH closed AS MATERIALIZED (
    SELECT r.review_id FROM public.performance_onehr_review r JOIN public.employment e ON e.id = r.employment_id AND e.tenant_id = r.tenant_id
    WHERE r.cycle_id = wanted_cycle AND r.tenant_id = app.current_tenant_id()
      AND r.company_id IN (SELECT u.id FROM public.company u WHERE u.tenant_id = app.current_tenant_id() AND app.onehr_report_company(u.id))
      AND app.onehr_report_person(e.id)
      AND app.onehr_360_closed(r.review_id)
  ), tasks AS MATERIALIZED (
    SELECT a.peer_employment_id, count(*)::int AS assigned, count(a.submitted_at)::int AS done
    FROM public.performance_onehr_panel a JOIN closed ON closed.review_id = a.review_id
    WHERE a.tenant_id = app.current_tenant_id() AND a.archived_at IS NULL GROUP BY a.peer_employment_id
  )
  SELECT p.full_name, e.employee_code, e.company_id, app.onehr_report_department(e.id), t.assigned, t.done
  FROM tasks t JOIN public.employment e ON e.id = t.peer_employment_id AND e.tenant_id = app.current_tenant_id()
    JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
  WHERE app.onehr_report_person(e.id)
  ORDER BY p.full_name, e.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_report_assessors(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_report_assessors(uuid) TO ai_hr_app;
--> statement-breakpoint
-- app.onehr_report_participants(cycle): the facts the who-takes-part rule reads for everyone still here in the companies covered.
--   The rule itself stays in the app, in one place (participation-service.ts).
CREATE FUNCTION app.onehr_report_participants(wanted_cycle uuid)
RETURNS TABLE (employment_id uuid, name text, code text, company_id uuid, department text, hired_on date, confirmation_date date,
  job_grade text, eligible_at_open boolean, reason text, override text, revision int, unit_out boolean, frozen boolean, has_review boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT e.id, p.full_name, e.employee_code, e.company_id, app.onehr_report_department(e.id), e.hired_on, e.confirmation_date, g.code,
    s.eligible_at_open, s.reason::text, s.override::text, s.revision, NOT fz.held AND app.assessment_unit_excluded(rc.id, e.id), fz.held,
    EXISTS (SELECT 1 FROM public.performance_review pr WHERE pr.cycle_id = rc.id AND pr.employment_id = e.id AND pr.tenant_id = rc.tenant_id)
  FROM public.review_cycle rc
    JOIN public.employment e ON e.tenant_id = rc.tenant_id AND e.terminated_on IS NULL AND (rc.company_id IS NULL OR e.company_id = rc.company_id)
    JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
    LEFT JOIN public.job_grade g ON g.id = e.grade_id AND g.tenant_id = e.tenant_id
    LEFT JOIN public.performance_assessment_participation s ON s.cycle_id = rc.id AND s.employment_id = e.id AND s.tenant_id = rc.tenant_id
    CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM public.performance_onehr_result f
      WHERE f.cycle_id = rc.id AND f.employment_id = e.id AND f.tenant_id = rc.tenant_id) AS held) fz
  WHERE rc.id = wanted_cycle AND rc.tenant_id = app.current_tenant_id() AND app.onehr_report_opens(wanted_cycle)
    AND e.company_id IN (SELECT u.id FROM public.company u WHERE u.tenant_id = app.current_tenant_id() AND app.onehr_report_company(u.id))
    AND app.onehr_report_person(e.id)
  ORDER BY p.full_name, e.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_report_participants(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_report_participants(uuid) TO ai_hr_app;
--> statement-breakpoint
-- app.assessment_admin_report_history(cycle): as 0540, the caller's own reports, for anyone who may build one.
CREATE OR REPLACE FUNCTION app.assessment_admin_report_history(wanted_cycle uuid)
RETURNS TABLE(params jsonb,at text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT ev.payload->'params',ev.occurred_at::text FROM domain_event ev
 WHERE ev.tenant_id=app.current_tenant_id() AND ev.actor_id=app.current_user_id()
 AND app.onehr_report_opens(wanted_cycle) AND ev.aggregate_id=wanted_cycle
 AND ev.event_type='onehr.admin-report-built' AND ev.occurred_at>=now()-interval '30 days'
 ORDER BY ev.occurred_at DESC,ev.id DESC LIMIT 40
$$;
