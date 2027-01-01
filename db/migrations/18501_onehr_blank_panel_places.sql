-- The data check clears only places nobody has started. An unsubmitted place is private to its rater, so this answers
-- the one question, which places are blank, without giving any of what is in the others.
CREATE FUNCTION app.onehr_blank_panel_places(wanted_cycle uuid) RETURNS TABLE(request_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT p.request_id FROM public.performance_onehr_panel p
  JOIN public.performance_onehr_review r ON r.review_id=p.review_id AND r.tenant_id=p.tenant_id
  WHERE r.cycle_id=wanted_cycle AND p.tenant_id=app.current_tenant_id() AND (SELECT app.onehr_super_panel_all())
    AND p.archived_at IS NULL AND p.submitted_at IS NULL AND p.answers IS NULL AND p.remark='' AND p.principle_comments='{}'::jsonb
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_blank_panel_places(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_blank_panel_places(uuid) TO ai_hr_app;
