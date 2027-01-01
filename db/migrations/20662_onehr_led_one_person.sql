-- Opening one person's bands works out that person's tabs first, by the same body as the leader's whole list.
CREATE FUNCTION app.onehr_led_tabs_of(wanted_cycle uuid, wanted_review uuid)
 RETURNS TABLE(review_id uuid, tabs text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
 me AS (SELECT u.id,u.person_id,u.tenant_id FROM app_user u
  WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)),
 mine AS (SELECT e.id FROM employment e JOIN me ON e.person_id=me.person_id AND e.tenant_id=me.tenant_id CROSS JOIN today
  WHERE e.terminated_on IS NULL OR e.terminated_on>today.d),
 -- the HOD rule is the caller's own, so it is asked once and not once a person
 heads AS MATERIALIZED (SELECT mine.id FROM mine CROSS JOIN today WHERE NOT app.onehr_calibrator_on(mine.id,today.d)),
 -- Grade H today, on the person's current employment; no grade counts as not Grade H
 gradeh AS MATERIALIZED (SELECT e.id FROM employment e JOIN job_grade g ON g.id=e.grade_id AND g.tenant_id=e.tenant_id
  WHERE e.tenant_id=app.current_tenant_id() AND upper(regexp_replace(btrim(g.code),'^JG\s*','','i'))='H'),
 r AS (SELECT o.review_id,coalesce(n.id,o.employment_id) AS employment_id,coalesce(n.company_id,o.company_id) AS company_id,o.tenant_id,n.id IS NOT NULL AS past FROM performance_onehr_review o
  JOIN employment s ON s.id=o.employment_id AND s.tenant_id=o.tenant_id JOIN me ON me.tenant_id=o.tenant_id CROSS JOIN today
  LEFT JOIN LATERAL app.onehr_closed_subject_now(o.review_id) n ON true
  WHERE o.cycle_id=wanted_cycle AND (wanted_review IS NULL OR o.review_id=wanted_review) AND s.person_id<>me.person_id AND (n.id IS NOT NULL OR s.terminated_on IS NULL OR s.terminated_on>today.d)
   AND coalesce(n.id,o.employment_id) NOT IN (SELECT id FROM gradeh)),
 tabbed AS (
  SELECT r.review_id,'direct'::text AS tab FROM r WHERE CASE WHEN r.past THEN app.performance_current_admin_manager(r.tenant_id,r.employment_id) IN (SELECT id FROM mine) ELSE app.onehr_manager(r.review_id) END
  UNION ALL
  SELECT r.review_id,'dept' FROM r CROSS JOIN today JOIN performance_hod_assignment h ON h.tenant_id=r.tenant_id AND h.subject_employment_id=r.employment_id
   AND h.valid_from<=today.d AND (h.valid_to IS NULL OR h.valid_to>today.d) WHERE h.hod_employment_id IN (SELECT id FROM heads) AND NOT app.assessment_unit_excluded(wanted_cycle,h.hod_employment_id)
  UNION ALL
  SELECT r.review_id,'bu' FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bu_ceo' AND st.company_id=r.company_id
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d) WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(wanted_cycle,st.holder_employment_id)
  UNION ALL
  SELECT r.review_id,'group' FROM r CROSS JOIN today JOIN performance_calibration_group_member m ON m.tenant_id=r.tenant_id AND m.employment_id=r.employment_id
   AND m.valid_from<=today.d AND (m.valid_to IS NULL OR m.valid_to>today.d)
   JOIN performance_calibration_group g ON g.id=m.group_id AND g.tenant_id=m.tenant_id AND g.retired_at IS NULL
   JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='group_chief' AND st.calibration_group_id=g.id
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d) WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(wanted_cycle,st.holder_employment_id)
  UNION ALL
  SELECT r.review_id,'bg' FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bg_ceo'
   AND st.company_id=app.onehr_business_group_node(r.company_id) AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(wanted_cycle,st.holder_employment_id))
 SELECT t.review_id,array_agg(DISTINCT t.tab ORDER BY t.tab) FROM tabbed t GROUP BY t.review_id
 HAVING EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=t.review_id AND f.tenant_id=app.current_tenant_id()) OR app.assessment_review_eligible(t.review_id)
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_tabs_of(uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_led_tabs(wanted_cycle uuid)
 RETURNS TABLE(review_id uuid, tabs text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT t.review_id,t.tabs FROM app.onehr_led_tabs_of(wanted_cycle,NULL) t
$function$;
--> statement-breakpoint
CREATE FUNCTION app.onehr_led_cycle_rows_of(wanted_cycle uuid, wanted_review uuid)
 RETURNS TABLE(review_id uuid, tabs text[], opens boolean, released boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT t.review_id,t.tabs,
  app.onehr_led_cycle_counts(c.id) AND coalesce(oc.policy->>'kind','year_end')='year_end' AND c.period_end>=DATE '2026-01-01' AND coalesce(x.performance_leader_released_at,x.potential_leader_released_at,x.talent_leader_released_at) IS NOT NULL,
  coalesce(x.performance_leader_released_at,x.potential_leader_released_at,x.talent_leader_released_at,x.performance_released_at,x.potential_released_at,x.talent_released_at) IS NOT NULL
 FROM review_cycle c JOIN performance_onehr_cycle oc ON oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id
 CROSS JOIN LATERAL app.onehr_led_tabs_of(c.id,wanted_review) t LEFT JOIN performance_assessment_release x ON x.review_id=t.review_id AND x.tenant_id=c.tenant_id
 WHERE c.id=wanted_cycle AND c.tenant_id=app.current_tenant_id()
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_cycle_rows_of(uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_led_cycle_rows(wanted_cycle uuid)
 RETURNS TABLE(review_id uuid, tabs text[], opens boolean, released boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT t.review_id,t.tabs,t.opens,t.released FROM app.onehr_led_cycle_rows_of(wanted_cycle,NULL) t
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_led_shut()
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT app.onehr_led_still_shut(ARRAY(SELECT DISTINCT k FROM review_cycle c CROSS JOIN LATERAL app.onehr_led_cycle_rows(c.id) a CROSS JOIN LATERAL unnest(a.tabs) k
  WHERE c.tenant_id=app.current_tenant_id() AND app.onehr_led_cycle_counts(c.id) AND a.opens
   -- a cycle with nothing released to leaders opens nothing, so its people are not worked out
   AND EXISTS(SELECT 1 FROM performance_onehr_review o JOIN performance_assessment_release x ON x.review_id=o.review_id AND x.tenant_id=o.tenant_id
    WHERE o.cycle_id=c.id AND o.tenant_id=c.tenant_id AND coalesce(x.performance_leader_released_at,x.potential_leader_released_at,x.talent_leader_released_at) IS NOT NULL)))
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_led_person_open(wanted_review uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 -- This person's own row answers, unless every tab is one that may still be shut: only then is the whole list asked.
 SELECT coalesce((SELECT CASE WHEN t.opens OR NOT t.tabs<@ARRAY['bu','bg'] THEN true ELSE NOT t.tabs<@app.onehr_led_shut() END
  FROM performance_onehr_review o CROSS JOIN LATERAL app.onehr_led_cycle_rows_of(o.cycle_id,o.review_id) t
  WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id()),false)
$function$;
