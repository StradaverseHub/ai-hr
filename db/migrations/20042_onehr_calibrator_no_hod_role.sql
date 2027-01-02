-- 20042: a calibrator holds no HOD role, in a running cycle as in a past one. A BU CEO seat, a calibration group, a BG CEO seat or a
-- Group Chief group takes the Department Review away, and with it the HOD's read of the results; the HOD links stay as filed.
-- app.onehr_calibrator_on is the one answer, as live's hod_has_role. The same person still reads whoever they lead by their seat or as line manager.
-- Grade H Appraisal keeps its own rule in app.onehr_gradeh_hods and app.onehr_gradeh_hod_role: only a BU CEO or BG CEO seat takes the role there.
CREATE OR REPLACE FUNCTION app.onehr_leader_role_as(wanted_review uuid, kept boolean)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
 me AS (SELECT u.id,u.person_id,u.tenant_id FROM app_user u
  WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)),
 mine AS (SELECT e.id FROM employment e JOIN me ON e.person_id=me.person_id AND e.tenant_id=me.tenant_id CROSS JOIN today
  WHERE e.terminated_on IS NULL OR e.terminated_on>today.d),
 r AS (SELECT o.review_id,coalesce(n.id,o.employment_id) AS employment_id,coalesce(n.company_id,o.company_id) AS company_id,o.tenant_id,o.cycle_id,n.id IS NOT NULL AS past FROM performance_onehr_review o
  JOIN employment s ON s.id=o.employment_id AND s.tenant_id=o.tenant_id JOIN me ON me.tenant_id=o.tenant_id
  LEFT JOIN LATERAL app.onehr_closed_subject_now(o.review_id) n ON NOT kept
  WHERE o.review_id=wanted_review AND s.person_id<>me.person_id)
 SELECT CASE
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bg_ceo'
   AND st.company_id=app.onehr_business_group_node(r.company_id) AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,st.holder_employment_id) AND (NOT kept OR app.onehr_led_then(r.review_id,'bg_ceo',st.holder_employment_id))) THEN 'bg'
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_calibration_group_member m ON m.tenant_id=r.tenant_id AND m.employment_id=r.employment_id
   AND m.valid_from<=today.d AND (m.valid_to IS NULL OR m.valid_to>today.d)
   JOIN performance_calibration_group g ON g.id=m.group_id AND g.tenant_id=m.tenant_id AND g.retired_at IS NULL
   JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='group_chief' AND st.calibration_group_id=g.id
   AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,st.holder_employment_id) AND (NOT kept OR app.onehr_led_then(r.review_id,'group_chief',st.holder_employment_id))) THEN 'group'
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bu_ceo'
   AND st.company_id=r.company_id AND st.valid_from<=today.d AND (st.valid_to IS NULL OR st.valid_to>today.d)
   WHERE st.holder_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,st.holder_employment_id) AND (NOT kept OR app.onehr_led_then(r.review_id,'bu_ceo',st.holder_employment_id))) THEN 'bu'
  WHEN EXISTS(SELECT 1 FROM r CROSS JOIN today JOIN performance_hod_assignment h ON h.tenant_id=r.tenant_id AND h.subject_employment_id=r.employment_id
   AND h.valid_from<=today.d AND (h.valid_to IS NULL OR h.valid_to>today.d)
   WHERE h.hod_employment_id IN (SELECT id FROM mine) AND NOT app.assessment_unit_excluded(r.cycle_id,h.hod_employment_id) AND (NOT kept OR app.onehr_led_then(r.review_id,'hod',h.hod_employment_id)) AND (kept OR NOT app.onehr_calibrator_on(h.hod_employment_id,today.d))) THEN 'hod'
  WHEN EXISTS(SELECT 1 FROM r WHERE CASE WHEN r.past THEN app.performance_current_admin_manager(r.tenant_id,r.employment_id) IN (SELECT id FROM mine) ELSE app.onehr_manager(wanted_review) END) THEN 'lm'
 END
$function$;--> statement-breakpoint
-- Who led them then: a cycle that has not closed asks the same of today.
CREATE OR REPLACE FUNCTION app.onehr_led_then(wanted_review uuid, wanted_kind text, holder uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH r AS (SELECT o.review_id,o.tenant_id,o.employment_id,o.company_id,c.status,
   coalesce((SELECT (f.frozen_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date FROM performance_onehr_result f WHERE f.review_id=o.review_id AND f.tenant_id=o.tenant_id),c.period_end) AS d
  FROM performance_onehr_review o JOIN review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id
  WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id()),
 -- the same person under any of their employments: a move between companies gives a new one
 them AS (SELECT e.id FROM employment e JOIN employment h ON h.person_id=e.person_id AND h.tenant_id=e.tenant_id JOIN r ON r.tenant_id=h.tenant_id WHERE h.id=holder)
 SELECT coalesce((SELECT CASE WHEN r.status<>'closed' THEN wanted_kind<>'hod' OR NOT app.onehr_calibrator_on(holder,(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  WHEN wanted_kind='lm' THEN EXISTS(SELECT 1 FROM performance_review v WHERE v.id=r.review_id AND v.tenant_id=r.tenant_id AND v.reviewer_employment_id IN (SELECT id FROM them))
  WHEN wanted_kind='hod' THEN NOT app.onehr_calibrator_on(holder,r.d) AND EXISTS(SELECT 1 FROM performance_hod_assignment h WHERE h.tenant_id=r.tenant_id AND h.subject_employment_id=r.employment_id
   AND h.hod_employment_id IN (SELECT id FROM them) AND h.valid_from<=r.d AND (h.valid_to IS NULL OR h.valid_to>r.d))
  WHEN wanted_kind IN ('bu_ceo','bg_ceo') THEN EXISTS(SELECT 1 FROM performance_leader_seat st WHERE st.tenant_id=r.tenant_id AND st.seat_type=wanted_kind
   AND st.company_id=CASE wanted_kind WHEN 'bu_ceo' THEN r.company_id ELSE app.onehr_business_group_node(r.company_id) END
   AND st.holder_employment_id IN (SELECT id FROM them) AND st.valid_from<=r.d AND (st.valid_to IS NULL OR st.valid_to>r.d))
  WHEN wanted_kind='group_chief' THEN EXISTS(SELECT 1 FROM performance_calibration_group_member m
   JOIN performance_leader_seat st ON st.tenant_id=m.tenant_id AND st.seat_type='group_chief' AND st.calibration_group_id=m.group_id
   WHERE m.tenant_id=r.tenant_id AND m.employment_id=r.employment_id AND m.valid_from<=r.d AND (m.valid_to IS NULL OR m.valid_to>r.d)
   AND st.holder_employment_id IN (SELECT id FROM them) AND st.valid_from<=r.d AND (st.valid_to IS NULL OR st.valid_to>r.d))
  ELSE false END FROM r),false)
$function$;--> statement-breakpoint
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
 r AS (SELECT o.review_id,coalesce(n.id,o.employment_id) AS employment_id,coalesce(n.company_id,o.company_id) AS company_id,o.tenant_id,n.id IS NOT NULL AS past FROM performance_onehr_review o
  JOIN employment s ON s.id=o.employment_id AND s.tenant_id=o.tenant_id JOIN me ON me.tenant_id=o.tenant_id CROSS JOIN today
  LEFT JOIN LATERAL app.onehr_closed_subject_now(o.review_id) n ON true
  WHERE o.cycle_id=wanted_cycle AND s.person_id<>me.person_id AND (n.id IS NOT NULL OR s.terminated_on IS NULL OR s.terminated_on>today.d)),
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
