-- The rating forms one rater holds in a cycle, for reopening them: only those whose rated person the caller may reopen,
-- never one whose results are out, and no answer, score or remark.
CREATE FUNCTION app.onehr_rater_forms(wanted_cycle uuid, wanted_rater uuid)
RETURNS TABLE(request_id uuid, subject_employment_id uuid, submitted boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.request_id, p.subject_employment_id, p.submitted_at IS NOT NULL FROM public.performance_onehr_panel p
  JOIN public.performance_onehr_review r ON r.review_id = p.review_id AND r.tenant_id = p.tenant_id
  WHERE p.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND p.peer_employment_id = wanted_rater
    AND p.archived_at IS NULL AND app.onehr_admin_ticked('f360.reopen', p.subject_employment_id)
    AND NOT app.onehr_subject_released(wanted_cycle, p.subject_employment_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_rater_forms(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_rater_forms(uuid, uuid) TO ai_hr_app;
