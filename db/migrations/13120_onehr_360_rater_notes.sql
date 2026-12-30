-- One entry per submitted rater of a person's 360: their remark and principle comments, with nothing saying whose.
-- The order comes from the content alone, so "Rater N" follows neither who was asked nor who answered first.
CREATE FUNCTION app.onehr_360_rater_notes(wanted_review uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT coalesce(jsonb_agg(v.note ORDER BY md5(v.note::text),v.note::text),'[]'::jsonb) FROM (
  SELECT jsonb_build_object('remark',btrim(a.remark),'comments',app.assessment_principle_comments(r.statements,a.principle_comments)) AS note
  FROM performance_onehr_review r
  JOIN employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
  JOIN performance_onehr_panel a ON a.review_id=r.review_id AND a.tenant_id=r.tenant_id
  WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id()
   AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL
   AND NOT app.is_self_person(e.person_id)
   AND app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id)
   AND coalesce(app.onehr_result_360_visible(r.review_id),false)
 ) v
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_360_rater_notes(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_360_rater_notes(uuid) TO ai_hr_app;
