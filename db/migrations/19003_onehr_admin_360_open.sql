-- Which of the reviews asked about an administrator may open the 360 of, for the pages and files that read many at once.
-- One rule: app.onehr_result_360_visible stays the reading rule and stays its owner's; this adds that the caller is an
-- administrator of the cycle and the company and holds the 360 tick over the person. A review that does not exist, is in
-- another tenant or may not be opened gives the same answer: no row.
CREATE FUNCTION app.onehr_admin_360_open(wanted_reviews uuid[]) RETURNS TABLE(review_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.review_id FROM public.performance_onehr_review r
  WHERE r.tenant_id = app.current_tenant_id() AND r.review_id = ANY (wanted_reviews)
    AND app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id)
    AND app.onehr_admin_ticked('f360.read', r.employment_id)
    AND app.onehr_result_360_visible(r.review_id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_admin_360_open(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_admin_360_open(uuid[]) TO ai_hr_app;
