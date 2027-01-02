-- Three yes or no answers about one person go to the readers that ask for them; anybody else gets no answer.
-- The notice: group administrators, whose sessions dispatch notices, and the person.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_notice_stands(wanted_release uuid, wanted_employment uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (app.is_group_admin() OR app.onehr_own_employment(wanted_employment))
   AND EXISTS (SELECT 1 FROM onehr_gradeh_release r WHERE r.tenant_id = app.current_tenant_id() AND r.id = wanted_release
    AND app.onehr_gradeh_released(r.cycle_id, wanted_employment))
$$;--> statement-breakpoint
-- Who reads an opening reads whether it still counts: the dispatcher, an administrator who may open the person's steps,
-- and the holder of an opening about the person. An opening about nobody in particular has no result to wait for.
CREATE OR REPLACE FUNCTION app.onehr_subject_released(wanted_cycle uuid, wanted_subject uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT CASE WHEN wanted_subject IS NULL THEN false
   WHEN NOT (app.assessment_dispatcher_scope() OR app.onehr_opening_admin(wanted_subject) OR app.onehr_admin_ticked('cycle.team_reopen', wanted_subject)
    OR EXISTS(SELECT 1 FROM performance_onehr_late_pass l WHERE l.tenant_id=app.current_tenant_id() AND l.cycle_id=wanted_cycle
     AND l.subject_employment_id=wanted_subject AND app.onehr_own_employment(l.holder_employment_id))
    OR EXISTS(SELECT 1 FROM performance_onehr_reopen o WHERE o.tenant_id=app.current_tenant_id() AND o.cycle_id=wanted_cycle
     AND o.subject_employment_id=wanted_subject AND app.onehr_own_employment(o.holder_employment_id))) THEN NULL
   ELSE EXISTS(SELECT 1 FROM performance_onehr_result r WHERE r.tenant_id=app.current_tenant_id() AND r.cycle_id=wanted_cycle AND r.employment_id=wanted_subject
     AND coalesce(r.performance_released_at, r.potential_released_at, r.talent_released_at, r.feedback_released_at) IS NOT NULL)
    OR EXISTS(SELECT 1 FROM performance_assessment_release x JOIN performance_review v ON v.id=x.review_id AND v.tenant_id=x.tenant_id
     WHERE x.tenant_id=app.current_tenant_id() AND v.cycle_id=wanted_cycle AND v.employment_id=wanted_subject
      AND coalesce(x.performance_released_at, x.potential_released_at, x.talent_released_at, x.feedback_released_at,
       x.performance_leader_released_at, x.potential_leader_released_at, x.talent_leader_released_at) IS NOT NULL) END
$$;--> statement-breakpoint
-- A list is open or closed for the dispatcher and for those who open the assessment itself.
CREATE OR REPLACE FUNCTION app.onehr_competency_add_open(p_review uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.performance_onehr_review r
    JOIN public.performance_review p ON p.id = r.review_id AND p.tenant_id = r.tenant_id
    JOIN public.review_cycle c ON c.id = r.cycle_id AND c.tenant_id = r.tenant_id
    WHERE r.review_id = p_review AND r.tenant_id = app.current_tenant_id() AND (app.assessment_dispatcher_scope() OR app.onehr_review_header(r.review_id) IS NOT NULL)
      AND p.closed_at IS NULL AND c.status IN ('open', 'calibration')
      AND r.competency_status <> 'reviewed'
      AND NOT EXISTS (SELECT 1 FROM public.performance_onehr_result f WHERE f.review_id = r.review_id AND f.tenant_id = r.tenant_id
        AND (f.potential_released_at IS NOT NULL OR f.talent_released_at IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM public.performance_assessment_release x WHERE x.review_id = r.review_id AND x.tenant_id = r.tenant_id
        AND (x.potential_released_at IS NOT NULL OR x.talent_released_at IS NOT NULL OR x.potential_leader_released_at IS NOT NULL OR x.talent_leader_released_at IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person y
        WHERE y.tenant_id = r.tenant_id AND y.employment_id = r.employment_id AND EXISTS (
          SELECT 1 FROM (SELECT k.id FROM public.onehr_ye_cycle k WHERE k.tenant_id = r.tenant_id AND k.is_active = 1 ORDER BY k.id LIMIT 1) a WHERE
            EXISTS (SELECT 1 FROM public.onehr_ye_result_release z WHERE z.tenant_id = r.tenant_id AND z.cycle_id = a.id AND z.subject_id = y.id AND z.kind = 'pot')
            OR EXISTS (SELECT 1 FROM public.onehr_ye_leader_release z WHERE z.tenant_id = r.tenant_id AND z.cycle_id = a.id AND z.subject_id = y.id AND z.kind IN ('pot', 'talent'))
            OR EXISTS (SELECT 1 FROM public.onehr_ye_talent_release z WHERE z.tenant_id = r.tenant_id AND z.cycle_id = a.id AND z.subject_id = y.id))))
$$;
