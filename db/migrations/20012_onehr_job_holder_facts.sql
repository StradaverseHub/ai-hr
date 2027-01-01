SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- How many people hold each kind of job, for the career routes file (OneHR `_tc_profile_holders`): every active person of the
-- workspace, whatever part of it the reader manages. It hands back counts by company, department, title and grade, never a
-- name or an employee number; an employment id only where one of the cycle's own job profiles lists it.
-- Readers: the super administrator, and an administrator of the cycle whose role holds the libraries item. Additive.
-- Rollback: drop app.onehr_job_holder_facts.
CREATE FUNCTION app.onehr_job_holder_facts(wanted_cycle uuid)
 RETURNS TABLE(company_id uuid, listed_employment_id uuid, department text, title text, grade text, people integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
 WITH allowed AS MATERIALIZED (
  SELECT app.onehr_cycle_admin(wanted_cycle) AND (app.onehr_ye_super()
   OR coalesce((app.onehr_my_access()->'adminRole'->'items') ? 'reports.libraries',false)) AS ok
 ), listed AS MATERIALIZED (
  SELECT DISTINCT l.id FROM public.performance_onehr_cycle o
   CROSS JOIN LATERAL jsonb_array_elements(coalesce(o.policy->'profiles','[]'::jsonb)) p
   CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(p->'employmentIds')='array' THEN p->'employmentIds' ELSE '[]'::jsonb END) l(id)
  WHERE o.cycle_id=wanted_cycle AND o.tenant_id=app.current_tenant_id()
 ), today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d)
 SELECT e.company_id,CASE WHEN l.id IS NOT NULL THEN e.id END,coalesce(d.name,''),coalesce(p.title,''),coalesce(g.code,''),count(*)::integer
 FROM public.employment e CROSS JOIN today t
 LEFT JOIN listed l ON l.id=e.id::text
 LEFT JOIN public.job_grade g ON g.id=e.grade_id AND g.tenant_id=e.tenant_id
 LEFT JOIN LATERAL (SELECT a.department_id,a.position_id FROM public.assignment a WHERE a.employment_id=e.id AND a.tenant_id=e.tenant_id
  AND a.superseded_at IS NULL AND a.valid_from<=t.d AND (a.valid_to IS NULL OR a.valid_to>t.d) ORDER BY a.valid_from DESC,a.id LIMIT 1) a ON true
 LEFT JOIN public.department d ON d.id=a.department_id AND d.tenant_id=e.tenant_id
 LEFT JOIN public.position p ON p.id=a.position_id AND p.tenant_id=e.tenant_id
 WHERE (SELECT ok FROM allowed) AND e.tenant_id=app.current_tenant_id() AND e.voided_at IS NULL AND e.import_pending_attempt_id IS NULL
  AND (e.terminated_on IS NULL OR e.terminated_on>t.d)
 GROUP BY 1,2,3,4,5
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_job_holder_facts(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_job_holder_facts(uuid) TO ai_hr_app;
