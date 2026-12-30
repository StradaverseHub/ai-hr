SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- Which of these 360s still wait for a rater who holds a live late pass (OneHR `admin_360_hidden`). A late pass row is read only by
-- its holder and by the roles that give one, so the report asks here. It hands back review ids only, never who holds the pass.
-- Readers: an administrator of the cycle and of the person's company. Additive.
-- Rollback: drop app.onehr_360_late_raters.
CREATE FUNCTION app.onehr_360_late_raters(wanted_reviews uuid[])
 RETURNS TABLE(review_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
 SELECT r.review_id FROM public.performance_onehr_review r
 WHERE r.review_id=ANY(wanted_reviews) AND r.tenant_id=app.current_tenant_id()
  AND app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id)
  AND EXISTS(SELECT 1 FROM public.performance_onehr_panel a
   JOIN public.performance_onehr_late_pass l ON l.holder_employment_id=a.peer_employment_id AND l.tenant_id=a.tenant_id
   WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.archived_at IS NULL AND a.submitted_at IS NULL
    AND l.cycle_id=r.cycle_id AND l.part='f360' AND l.closed_at IS NULL AND l.until_at>now())
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_360_late_raters(uuid[]) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_360_late_raters(uuid[]) TO ai_hr_app;
