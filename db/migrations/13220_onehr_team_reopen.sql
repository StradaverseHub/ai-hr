-- The "LM of N" panel: cycle.team_reopen alone may open a line manager's three steps again, for one person at a time,
-- only where that person AND the line manager are both inside the admin's own group or units. Nothing else is widened.
CREATE FUNCTION app.onehr_team_admin(wanted_part text, wanted_subject uuid, wanted_holder uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(wanted_part IN ('pm_approve', 'tc_approve', 'idp_review') AND wanted_subject IS NOT NULL
    AND app.onehr_admin_ticked('cycle.team_reopen', wanted_subject)
    AND app.onehr_admin_ticked('cycle.team_reopen', wanted_holder), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_team_admin(text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_team_admin(text, uuid, uuid) TO ai_hr_app;--> statement-breakpoint

CREATE POLICY onehr_late_pass_team_insert ON public.performance_onehr_late_pass FOR INSERT WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
  AND app.onehr_team_admin(part, subject_employment_id, holder_employment_id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=holder_employment_id AND e.tenant_id=performance_onehr_late_pass.tenant_id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=subject_employment_id AND e.tenant_id=performance_onehr_late_pass.tenant_id));--> statement-breakpoint
CREATE POLICY onehr_reopen_team_insert ON public.performance_onehr_reopen FOR INSERT WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
  AND app.onehr_team_admin(part, subject_employment_id, holder_employment_id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=holder_employment_id AND e.tenant_id=performance_onehr_reopen.tenant_id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=subject_employment_id AND e.tenant_id=performance_onehr_reopen.tenant_id));--> statement-breakpoint
-- A second reopen of the same step replaces the first.
CREATE POLICY onehr_reopen_team_update ON public.performance_onehr_reopen FOR UPDATE USING (tenant_id = (SELECT app.current_tenant_id())
  AND app.onehr_team_admin(part, subject_employment_id, holder_employment_id));--> statement-breakpoint
-- The panel needs the yes or no of those three steps.
CREATE OR REPLACE FUNCTION app.onehr_step_submitted(wanted_cycle uuid, wanted_part text, wanted_subject uuid, wanted_holder uuid, wanted_request uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN NOT (app.onehr_opening_admin(wanted_subject) OR app.onehr_team_admin(wanted_part, wanted_subject, wanted_holder)) THEN NULL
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
