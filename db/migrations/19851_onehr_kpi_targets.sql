-- The KPI targets page for an administrator who covers part of a cycle held for the whole group.
--
-- app.onehr_review_takes_part(review): the one rule for who takes part, moved out of app.assessment_review_participates (17600) as
--   it was. It answers for any caller, so the app role cannot call it: only a function that checks its own caller may.
-- app.assessment_review_participates(review): the same answer as before, that rule and the same caller check.
CREATE FUNCTION app.onehr_review_takes_part(wanted_review uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM performance_review r JOIN review_cycle c ON c.id=r.cycle_id AND c.tenant_id=r.tenant_id
  JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
  JOIN performance_assessment_participation p ON p.cycle_id=r.cycle_id AND p.employment_id=r.employment_id AND p.tenant_id=r.tenant_id
  WHERE r.id=wanted_review AND r.tenant_id=app.current_tenant_id()
   AND (c.status='closed' OR e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
   AND (NOT (EXISTS(SELECT 1 FROM performance_assessment_unit_exclusion x WHERE x.tenant_id=r.tenant_id AND x.cycle_id=r.cycle_id AND x.ended_at IS NULL) OR EXISTS(SELECT 1 FROM performance_assessment_unit_exclusion_pin xp WHERE xp.tenant_id=r.tenant_id AND xp.cycle_id=r.cycle_id))
    OR NOT app.assessment_unit_excluded(r.cycle_id,r.employment_id) OR EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=r.id AND f.tenant_id=r.tenant_id))
   AND CASE WHEN c.status NOT IN ('open','calibration') OR EXISTS(SELECT 1 FROM performance_onehr_result fz WHERE fz.review_id=r.id AND fz.tenant_id=r.tenant_id)
    THEN CASE WHEN p.override='add' THEN true WHEN p.override='remove' THEN false ELSE p.eligible_at_open END
    ELSE NOT EXISTS(SELECT 1 FROM job_grade g WHERE g.id=e.grade_id AND g.tenant_id=e.tenant_id AND upper(regexp_replace(btrim(g.code),'^JG\s*','','i'))='H')
     AND NOT EXISTS(SELECT 1 FROM performance_onehr_cycle oc WHERE oc.cycle_id=r.cycle_id AND oc.tenant_id=r.tenant_id AND oc.min_job_grade IS NOT NULL
      AND NOT coalesce((SELECT CASE WHEN regexp_replace(btrim(g.code),'^JG\s*','','i')~'^[0-9]+$' THEN regexp_replace(btrim(g.code),'^JG\s*','','i')::numeric>=oc.min_job_grade ELSE false END FROM job_grade g WHERE g.id=e.grade_id AND g.tenant_id=e.tenant_id),false))
     AND CASE WHEN p.override='add' THEN true WHEN p.override='remove' THEN false WHEN p.reason IN ('native_rule','existing_review') THEN p.eligible_at_open
      ELSE coalesce(e.confirmation_date<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date,false) OR e.hired_on+interval '1 year'<(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date END
    END)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_review_takes_part(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_review_participates(wanted_review uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT app.onehr_review_takes_part(wanted_review) AND EXISTS(SELECT 1 FROM performance_review r JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
  WHERE r.id=wanted_review AND r.tenant_id=app.current_tenant_id()
   AND (app.assessment_dispatcher_scope() OR app.can_see_employment(e.id) OR app.onehr_cycle_admin(r.cycle_id) OR app.onehr_manager(r.id)
    OR (EXISTS(SELECT 1 FROM performance_assessment_unit_exclusion x WHERE x.tenant_id=r.tenant_id AND x.cycle_id=r.cycle_id AND x.ended_at IS NULL) OR EXISTS(SELECT 1 FROM performance_assessment_unit_exclusion_pin xp WHERE xp.tenant_id=r.tenant_id AND xp.cycle_id=r.cycle_id)) AND app.onehr_effective_reviewer(r.id)
    OR app.onehr_moderator(r.id)
    OR EXISTS(SELECT 1 FROM performance_onehr_panel panel JOIN employment peer ON peer.id=panel.peer_employment_id AND peer.tenant_id=panel.tenant_id JOIN app_user actor ON actor.person_id=peer.person_id AND actor.tenant_id=peer.tenant_id WHERE panel.review_id=r.id AND panel.tenant_id=r.tenant_id AND panel.archived_at IS NULL AND actor.id=app.current_user_id() AND actor.archived_at IS NULL AND NOT app.login_blocked(actor.id) AND (peer.terminated_on IS NULL OR peer.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
    OR EXISTS(SELECT 1 FROM performance_onehr_calibration_entry ce WHERE ce.review_id=r.id AND ce.tenant_id=r.tenant_id AND app.onehr_calibration_access(ce.session_id))))
$$;
--> statement-breakpoint
-- app.onehr_kpi_targets(cycle): each participant's KPI lines as they were set, for the page's caller: the super admin, or an
--   administrator with the pm.read tick, for people whose review and present company they both cover, never themselves. Review rows
--   stay closed to them. A line's result, remark, evidence and approval steps are left out here, not in the app.
CREATE FUNCTION app.onehr_kpi_targets(wanted_cycle uuid)
RETURNS TABLE (review_id uuid, subject uuid, manager_id uuid, name text, code text, company text, manager text, kpis jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.review_id, e.id, pr.reviewer_employment_id, p.full_name, e.employee_code, c.legal_name, mp.full_name,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.line -> 'id', 'title', k.line -> 'title', 'description', k.line -> 'description',
        'weightBp', k.line -> 'weightBp', 'unit', k.line -> 'unit', 'scoring', k.line -> 'scoring',
        'moderatorEmploymentId', k.line -> 'moderatorEmploymentId') ORDER BY k.place), '[]'::jsonb)
      FROM jsonb_array_elements(r.kpis) WITH ORDINALITY k(line, place))
  FROM public.performance_onehr_review r
    JOIN public.performance_review pr ON pr.id = r.review_id AND pr.tenant_id = r.tenant_id
    JOIN public.employment e ON e.id = pr.employment_id AND e.tenant_id = r.tenant_id
    JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
    LEFT JOIN public.company c ON c.id = e.company_id AND c.tenant_id = r.tenant_id
    LEFT JOIN public.employment m ON m.id = pr.reviewer_employment_id AND m.tenant_id = r.tenant_id
    LEFT JOIN public.person mp ON mp.id = m.person_id AND mp.tenant_id = m.tenant_id
  WHERE r.cycle_id = wanted_cycle AND r.tenant_id = app.current_tenant_id()
    AND r.company_id IN (SELECT u.id FROM public.company u WHERE u.tenant_id = r.tenant_id AND app.onehr_scope_admin(u.id))
    AND app.onehr_admin_ticked('pm.read', e.id) AND NOT app.is_self_person(e.person_id)
    AND app.onehr_review_takes_part(r.review_id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_kpi_targets(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_kpi_targets(uuid) TO ai_hr_app;
