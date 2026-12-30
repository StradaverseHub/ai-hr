-- Who may give a person their 360 report, or take it back: a super administrator of the review's company.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_report_release_admin(wanted_review uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog, public, app AS $$
  SELECT EXISTS(SELECT 1 FROM public.performance_onehr_review r
    WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND r.company_id=ANY(app.onehr_super_company_ids()))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_report_release_admin(uuid) FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_report_release_admin(uuid) TO ai_hr_app;
