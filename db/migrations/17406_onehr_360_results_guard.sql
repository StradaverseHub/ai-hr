SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- The admin's 360 readers keep the closing rule and the minimum number of raters in the database too.
--   app.onehr_360_raters: as in 17405, and no row below the minimum number of raters or while a reopened response is waiting.
--   app.onehr_360_scores: new. Per review the added-up score for the Results download, under the same rules. A super
--     administrator of the company reads it at any time, as on the admin page. No single rater's score leaves it.
-- No table or column changes. Grants: EXECUTE on both to ai_hr_app only. Read cost: one query over the wanted reviews,
-- with the panel read once per review. Rollback: put app.onehr_360_raters back as 17405 left it and drop app.onehr_360_scores.
CREATE OR REPLACE FUNCTION app.onehr_360_raters(wanted_reviews uuid[])
 RETURNS TABLE(review_id uuid, answers jsonb, remark text, comments jsonb)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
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
  AND NOT EXISTS(SELECT 1 FROM performance_onehr_panel w WHERE w.review_id=r.review_id AND w.tenant_id=r.tenant_id
   AND w.archived_at IS NULL AND w.submitted_at IS NULL AND w.reset_at IS NOT NULL)
  AND (SELECT count(*) FROM performance_onehr_panel n WHERE n.review_id=r.review_id AND n.tenant_id=r.tenant_id
   AND n.submitted_at IS NOT NULL AND n.archived_at IS NULL)>=app.onehr_360_minimum(r.grade,o.policy)
 ORDER BY r.review_id,a.rater_rank
$function$;
--> statement-breakpoint
CREATE FUNCTION app.onehr_360_scores(wanted_reviews uuid[])
 RETURNS TABLE(review_id uuid, raters integer, people integer, total double precision, raw_total double precision, maximum double precision, minimum integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $function$
 SELECT r.review_id,count(*)::integer,count(DISTINCT pe.person_id)::integer,
  sum(app.onehr_adjusted_score(a.request_id,x.score,x.maximum)::float8),sum(x.score::float8),max(x.maximum)::float8,
  app.onehr_360_minimum(r.grade,o.policy)
 FROM performance_onehr_review r
 JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
 JOIN review_cycle c ON c.id=r.cycle_id AND c.tenant_id=r.tenant_id
 JOIN performance_onehr_cycle o ON o.cycle_id=r.cycle_id AND o.tenant_id=r.tenant_id
 JOIN performance_onehr_panel a ON a.review_id=r.review_id AND a.tenant_id=r.tenant_id
 JOIN employment pe ON pe.id=a.peer_employment_id AND pe.tenant_id=a.tenant_id
 CROSS JOIN LATERAL (
  SELECT sum(CASE WHEN a.answers->>(st->>'id')='yes' THEN CASE WHEN (st->>'future')::boolean THEN 1.5 ELSE 1 END ELSE 0 END) AS score,
   sum(CASE WHEN (st->>'future')::boolean THEN 1.5 ELSE 1 END) AS maximum FROM jsonb_array_elements(r.statements) st) x
 WHERE r.review_id=ANY(wanted_reviews) AND r.tenant_id=app.current_tenant_id()
  AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL AND x.maximum>0
  AND NOT app.is_self_person(e.person_id)
  AND app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id)
  AND (r.company_id=ANY(app.onehr_super_company_ids()) OR (
   (c.status::text NOT IN ('open','calibration') OR (o.policy#>>'{windows,f360,closesAt}')::timestamptz<=now())
   AND NOT EXISTS(SELECT 1 FROM performance_onehr_panel w WHERE w.review_id=r.review_id AND w.tenant_id=r.tenant_id
    AND w.archived_at IS NULL AND w.submitted_at IS NULL AND w.reset_at IS NOT NULL)
   AND (SELECT count(*) FROM performance_onehr_panel n WHERE n.review_id=r.review_id AND n.tenant_id=r.tenant_id
    AND n.submitted_at IS NOT NULL AND n.archived_at IS NULL)>=app.onehr_360_minimum(r.grade,o.policy)))
 GROUP BY r.review_id,r.grade,o.policy
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_360_scores(uuid[]) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_360_scores(uuid[]) TO ai_hr_app;
