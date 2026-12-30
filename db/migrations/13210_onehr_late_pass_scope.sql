-- Late passes and reopens follow the admin role: the tick, inside its own group or units, company admin or not.
-- A View only role holds no write tick, so it never writes. Mirrors access.ts adminRefusal and core-intake adminGrantsOf.
CREATE FUNCTION app.onehr_admin_ticked(wanted_item text, wanted_employment uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_ye_super() OR (
    coalesce((app.onehr_my_access() -> 'adminRole' -> 'items') ? wanted_item, false)
    AND EXISTS(SELECT 1 FROM public.employment e
      JOIN public.role_assignment r ON r.tenant_id = e.tenant_id AND r.app_user_id = app.current_user_id()
        AND r.role::text IN ('bg_admin', 'bu_admin') AND r.company_id IS NOT NULL
      WHERE e.id = wanted_employment AND e.tenant_id = app.current_tenant_id() AND NOT app.is_self_person(e.person_id)
        AND e.company_id IN (SELECT s.id FROM app.company_subtree(r.company_id) s)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_admin_ticked(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_admin_ticked(text, uuid) TO ai_hr_app;--> statement-breakpoint

CREATE FUNCTION app.onehr_opening_admin(wanted_employment uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM unnest(ARRAY['cycle.late_pass','pm.reopen','competency.reopen','f360.reopen','idp.reopen']) t(item)
    WHERE app.onehr_admin_ticked(t.item, wanted_employment))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_opening_admin(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_opening_admin(uuid) TO ai_hr_app;--> statement-breakpoint

-- Is the step submitted? The ticked role may not read the review, plan or panel rows itself, so it gets the yes or no only.
CREATE FUNCTION app.onehr_step_submitted(wanted_cycle uuid, wanted_part text, wanted_subject uuid, wanted_holder uuid, wanted_request uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN NOT app.onehr_opening_admin(wanted_subject) THEN NULL
    WHEN wanted_part IN ('pm_results', 'pm_approve', 'tc_self', 'tc_approve') THEN coalesce((
      SELECT CASE wanted_part WHEN 'pm_results' THEN r.results_submitted_at IS NOT NULL WHEN 'pm_approve' THEN r.manager_performance IS NOT NULL
        WHEN 'tc_self' THEN r.competency_status <> 'pending' ELSE r.competency_status = 'reviewed' END
      FROM public.performance_onehr_review r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_subject LIMIT 1), false)
    WHEN wanted_part IN ('idp_self', 'idp_review') THEN coalesce((
      SELECT CASE wanted_part WHEN 'idp_self' THEN p.status <> 'draft' ELSE p.status = 'closed' END
      FROM public.performance_onehr_plan p JOIN public.performance_onehr_review r ON r.review_id = p.review_id AND r.tenant_id = p.tenant_id
      WHERE p.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND p.employment_id = wanted_subject LIMIT 1), false)
    WHEN wanted_part = 'f360' THEN coalesce((
      SELECT bool_and(p.submitted_at IS NOT NULL) FROM public.performance_onehr_panel p
      JOIN public.performance_onehr_review r ON r.review_id = p.review_id AND r.tenant_id = p.tenant_id
      WHERE p.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND p.peer_employment_id = wanted_holder AND p.archived_at IS NULL
        AND (wanted_request IS NULL OR (p.request_id = wanted_request AND p.subject_employment_id = wanted_subject))), false)
  END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_step_submitted(uuid, text, uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_step_submitted(uuid, text, uuid, uuid, uuid) TO ai_hr_app;--> statement-breakpoint

-- Who filled one 360 form, for the admin reopening it.
CREATE FUNCTION app.onehr_feedback_rater(wanted_request uuid, wanted_subject uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.peer_employment_id FROM public.performance_onehr_panel p
  WHERE p.tenant_id = app.current_tenant_id() AND p.request_id = wanted_request AND p.subject_employment_id = wanted_subject
    AND app.onehr_admin_ticked('f360.reopen', wanted_subject)
  LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_feedback_rater(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_feedback_rater(uuid, uuid) TO ai_hr_app;--> statement-breakpoint

DROP POLICY onehr_late_pass_read ON public.performance_onehr_late_pass;--> statement-breakpoint
CREATE POLICY onehr_late_pass_read ON public.performance_onehr_late_pass FOR SELECT USING (tenant_id = (SELECT app.current_tenant_id())
  AND (app.onehr_admin_ticked('cycle.late_pass', coalesce(subject_employment_id, holder_employment_id))
    OR app.onehr_admin_ticked('cycle.team_reopen', coalesce(subject_employment_id, holder_employment_id))
    OR EXISTS(SELECT 1 FROM public.employment e WHERE e.id=holder_employment_id AND app.is_self_person(e.person_id))));--> statement-breakpoint
DROP POLICY onehr_late_pass_insert ON public.performance_onehr_late_pass;--> statement-breakpoint
CREATE POLICY onehr_late_pass_insert ON public.performance_onehr_late_pass FOR INSERT WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
  AND app.onehr_admin_ticked('cycle.late_pass', coalesce(subject_employment_id, holder_employment_id))
  AND app.onehr_admin_ticked('cycle.late_pass', holder_employment_id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=holder_employment_id AND e.tenant_id=performance_onehr_late_pass.tenant_id)
  AND (subject_employment_id IS NULL OR EXISTS(SELECT 1 FROM public.employment e WHERE e.id=subject_employment_id AND e.tenant_id=performance_onehr_late_pass.tenant_id)));--> statement-breakpoint
DROP POLICY onehr_late_pass_update ON public.performance_onehr_late_pass;--> statement-breakpoint
CREATE POLICY onehr_late_pass_update ON public.performance_onehr_late_pass FOR UPDATE USING (tenant_id = (SELECT app.current_tenant_id())
  AND app.onehr_admin_ticked('cycle.late_pass', coalesce(subject_employment_id, holder_employment_id)));--> statement-breakpoint

DROP POLICY onehr_reopen_read ON public.performance_onehr_reopen;--> statement-breakpoint
CREATE POLICY onehr_reopen_read ON public.performance_onehr_reopen FOR SELECT USING (tenant_id = (SELECT app.current_tenant_id())
  AND (app.onehr_opening_admin(subject_employment_id) OR app.onehr_admin_ticked('cycle.team_reopen', subject_employment_id)
    OR EXISTS(SELECT 1 FROM public.employment e WHERE e.id=holder_employment_id AND app.is_self_person(e.person_id))));--> statement-breakpoint
DROP POLICY onehr_reopen_insert ON public.performance_onehr_reopen;--> statement-breakpoint
CREATE POLICY onehr_reopen_insert ON public.performance_onehr_reopen FOR INSERT WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
  AND app.onehr_admin_ticked(CASE WHEN part LIKE 'pm\_%' THEN 'pm.reopen' WHEN part LIKE 'tc\_%' THEN 'competency.reopen'
    WHEN part LIKE 'idp\_%' THEN 'idp.reopen' ELSE 'f360.reopen' END, subject_employment_id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=holder_employment_id AND e.tenant_id=performance_onehr_reopen.tenant_id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=subject_employment_id AND e.tenant_id=performance_onehr_reopen.tenant_id));--> statement-breakpoint
DROP POLICY onehr_reopen_update ON public.performance_onehr_reopen;--> statement-breakpoint
CREATE POLICY onehr_reopen_update ON public.performance_onehr_reopen FOR UPDATE USING (tenant_id = (SELECT app.current_tenant_id())
  AND app.onehr_admin_ticked(CASE WHEN part LIKE 'pm\_%' THEN 'pm.reopen' WHEN part LIKE 'tc\_%' THEN 'competency.reopen'
    WHEN part LIKE 'idp\_%' THEN 'idp.reopen' ELSE 'f360.reopen' END, subject_employment_id));
