-- "Rater N" is one number for the result page and both downloads: the order of a random rank kept on the panel row.
ALTER TABLE performance_onehr_panel ADD COLUMN rater_rank uuid NOT NULL DEFAULT gen_random_uuid();
--> statement-breakpoint
DROP FUNCTION app.onehr_360_rater_notes(uuid);
--> statement-breakpoint
-- What each submitted rater gave, with nothing saying whose. A review still taking answers returns no row.
CREATE FUNCTION app.onehr_360_raters(wanted_reviews uuid[])
 RETURNS TABLE(review_id uuid, answers jsonb, remark text, comments jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT r.review_id,coalesce(a.answers,'{}'::jsonb),btrim(a.remark),app.assessment_principle_comments(r.statements,a.principle_comments)
 FROM performance_onehr_review r
 JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
 JOIN review_cycle c ON c.id=r.cycle_id AND c.tenant_id=r.tenant_id
 JOIN performance_onehr_cycle o ON o.cycle_id=r.cycle_id AND o.tenant_id=r.tenant_id
 JOIN performance_onehr_panel a ON a.review_id=r.review_id AND a.tenant_id=r.tenant_id
 WHERE r.review_id=ANY(wanted_reviews) AND r.tenant_id=app.current_tenant_id()
  AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL
  AND NOT app.is_self_person(e.person_id)
  AND app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id)
  AND (c.status::text NOT IN ('open','calibration') OR (o.policy#>>'{windows,f360,closesAt}')::timestamptz<=now())
 ORDER BY r.review_id,a.rater_rank
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_360_raters(uuid[]) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_360_raters(uuid[]) TO ai_hr_app;
