-- 20656: someone in Grade H today is on no tab of "What you led" and in none of its counts (Python: _led_tabs, no360_sql), in a running
-- cycle and a past one. Grade H Appraisal has its own pages. The grade test is app.assessment_review_eligible's.
CREATE OR REPLACE FUNCTION app.onehr_led_tabs(wanted_cycle uuid)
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
  WHERE o.cycle_id=wanted_cycle AND s.person_id<>me.person_id AND (n.id IS NOT NULL OR s.terminated_on IS NULL OR s.terminated_on>today.d)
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
