-- 20655: a cycle keeps the day it closed (Python: _cycle_snapshot_take, at Close), and History reads the leaders of that day.
-- The closure writes performance_onehr_cycle.closed_on in the same transaction; closing again writes it again, so it is the latest Close.
-- app.onehr_closed_day is the one answer, for who led, for the department a History row shows and for the date on the page:
-- the stored day; else the day of the cycle's last cycle-closed event; else, for a cycle brought in already closed with neither,
-- the day that person's result was fixed, or the cycle's last day.
ALTER TABLE performance_onehr_cycle ADD COLUMN closed_on date;--> statement-breakpoint
CREATE FUNCTION app.onehr_closed_day(wanted_review uuid) RETURNS date
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
-- plpgsql, so its plan is kept between calls: a long list asks it once a person
BEGIN
 RETURN (SELECT coalesce(oc.closed_on,
  (SELECT (max(ev.occurred_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date FROM domain_event ev WHERE ev.tenant_id=oc.tenant_id AND ev.aggregate_type='onehr' AND ev.aggregate_id=oc.cycle_id AND ev.event_type='onehr.cycle-closed'),
  (SELECT (f.frozen_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date FROM performance_onehr_result f WHERE f.review_id=o.review_id AND f.tenant_id=o.tenant_id),c.period_end)
 FROM performance_onehr_review o JOIN review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id
 JOIN performance_onehr_cycle oc ON oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id
 WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id());
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_closed_day(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_led_then(wanted_review uuid, wanted_kind text, holder uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH r AS (SELECT o.review_id,o.tenant_id,o.employment_id,o.company_id,c.status,
   CASE WHEN c.status='closed' THEN app.onehr_closed_day(o.review_id) END AS d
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
CREATE OR REPLACE FUNCTION app.onehr_history_people(wanted_cycle uuid) RETURNS TABLE(review_id uuid, tabs text[], full_name text, department text, state text, performance text, potential text, talent text, moves integer, mid_year boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH x AS (SELECT o.review_id,t.tabs,o.employment_id,o.tenant_id,f.frozen_at,coalesce(f.result,CASE WHEN f.id IS NULL THEN app.assessment_working_result(o.review_id) END) AS res,
   coalesce(oc.policy->>'kind','year_end')='mid_year' AS mid,
   coalesce(rel.performance_released_at,rel.performance_leader_released_at) IS NOT NULL AS perf_out,
   coalesce(rel.potential_released_at,rel.potential_leader_released_at) IS NOT NULL AS pot_out,rel.talent_leader_released_at IS NOT NULL AS talent_out,
   app.onehr_closed_day(o.review_id) AS d
  FROM app.onehr_history_tabs(wanted_cycle) t JOIN performance_onehr_review o ON o.review_id=t.review_id AND o.tenant_id=app.current_tenant_id()
  JOIN review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id JOIN performance_onehr_cycle oc ON oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id
  LEFT JOIN performance_onehr_result f ON f.review_id=o.review_id AND f.tenant_id=o.tenant_id
  LEFT JOIN performance_assessment_release rel ON rel.review_id=o.review_id AND rel.tenant_id=o.tenant_id),
 y AS (SELECT x.*,CASE WHEN x.res->>'performance' IS NULL AND x.res->>'potential' IS NULL THEN 'none'
   WHEN x.frozen_at IS NOT NULL AND (x.res->>'performance' IS NULL OR x.perf_out) AND (x.res->>'potential' IS NULL OR x.pot_out
    AND (x.tabs<>ARRAY['team'] OR coalesce(x.res->>'potentialSource','manager')<>'manager' OR coalesce(app.onehr_360_result_out(x.review_id),false))) THEN 'released' ELSE 'waiting' END AS state FROM x)
 SELECT y.review_id,y.tabs,p.full_name,
  (SELECT d.name FROM assignment a JOIN department d ON d.id=a.department_id AND d.tenant_id=a.tenant_id WHERE a.employment_id=y.employment_id AND a.tenant_id=y.tenant_id AND a.superseded_at IS NULL
    AND a.valid_from<=y.d AND (a.valid_to IS NULL OR a.valid_to>y.d) ORDER BY a.valid_from DESC,a.id LIMIT 1),
  y.state,CASE WHEN y.state='released' THEN y.res->>'performance' END,CASE WHEN y.state='released' THEN y.res->>'potential' END,
  CASE WHEN y.state='released' AND y.talent_out THEN y.res->>'talent' END,
  CASE WHEN y.state='released' THEN (SELECT count(*)::integer FROM jsonb_array_elements(app.onehr_result_as(y.review_id,'bg',true)->'axes') ax CROSS JOIN jsonb_array_elements(ax->'steps') st
   WHERE ax->>'final' IS NOT NULL AND st->>'state'='moved') END,y.mid
 FROM y JOIN employment e ON e.id=y.employment_id AND e.tenant_id=y.tenant_id JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 ORDER BY p.full_name,y.review_id
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_history_cycles() RETURNS TABLE(cycle_id uuid, name text, closed_on date, people integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT c.id,c.name,q.closed_on,q.people FROM review_cycle c
 CROSS JOIN LATERAL (SELECT count(*)::integer AS people,max(app.onehr_closed_day(t.review_id)) AS closed_on
  FROM app.onehr_history_tabs(c.id) t) q
 WHERE c.tenant_id=app.current_tenant_id() AND c.status='closed' AND q.people>0 ORDER BY c.period_end DESC,c.id
$$;
