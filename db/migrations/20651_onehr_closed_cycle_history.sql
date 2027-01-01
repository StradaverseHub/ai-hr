-- 20651: a finished cycle as its leaders of that time read it, former leaders included (Python: cycle_history_scopes, _history_rows).
-- Closed cycles only. Who led whom is app.onehr_led_then: the line manager stored on the review, and the HOD, BU CEO and BG CEO on the day
-- the result was fixed. Leavers stay, and a later move changes nothing. A calibrator's or Group Chief's own scope is not listed, as in OneHR.
-- One row a person: final bands once every band they have is out, and how many times they moved. No steps, reasons, remarks or 360.
-- The caller needs a user role that opens Results and is not the built-in Basic one. An administrator, a closed login and a leaver read nothing.
-- app.onehr_user_role_held: the user role somebody holds, moved out of 20550's onehr_user_role_gives, which now asks it.
CREATE FUNCTION app.onehr_user_role_held(wanted_employment uuid) RETURNS TABLE (tenant_id uuid, automatic text, role_id integer, builtin text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS (
    SELECT e.tenant_id, g.id AS given, CASE
      WHEN COALESCE(e.final_confirmation_date, e.extended_confirmation_date, e.confirmation_date) <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN 'full'
      WHEN COALESCE(p.years_of_service, 0) > 1 AND EXISTS (SELECT 1 FROM public.onehr_ye_app_setting s
        WHERE s.tenant_id = e.tenant_id AND s.key = 'urole_service_counts' AND s.value = '1') THEN 'full'
      ELSE 'basic' END AS automatic
    FROM public.employment e
    LEFT JOIN public.onehr_ye_person p ON p.tenant_id = e.tenant_id AND p.employment_id = e.id
    LEFT JOIN public.onehr_ye_user_role g ON g.tenant_id = e.tenant_id AND g.id = p.user_role_id
    WHERE e.tenant_id = app.current_tenant_id() AND e.id = wanted_employment AND e.voided_at IS NULL ORDER BY p.id LIMIT 1
  ), held AS (
    SELECT me.tenant_id, me.automatic, COALESCE(me.given, (SELECT b.id FROM public.onehr_ye_user_role b
      WHERE b.tenant_id = me.tenant_id AND b.builtin = me.automatic)) AS role_id FROM me
  )
  SELECT h.tenant_id, h.automatic, h.role_id, CASE WHEN h.role_id IS NULL THEN h.automatic ELSE (SELECT b.builtin FROM public.onehr_ye_user_role b
    WHERE b.tenant_id = h.tenant_id AND b.id = h.role_id) END FROM held h
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_user_role_held(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_user_role_gives(wanted_employment uuid, wanted_module text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE((SELECT CASE
    WHEN h.role_id IS NOT NULL THEN EXISTS (SELECT 1 FROM public.onehr_ye_user_role_module m
      WHERE m.tenant_id = h.tenant_id AND m.role_id = h.role_id AND m.module = wanted_module)
    ELSE h.automatic = 'full' OR wanted_module NOT IN ('pm', 'tm_rated', 'competency') END FROM app.onehr_user_role_held(wanted_employment) h), false)
$$;--> statement-breakpoint
CREATE FUNCTION app.onehr_history_tabs(wanted_cycle uuid) RETURNS TABLE(review_id uuid, tabs text[])
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH me AS (SELECT u.person_id,u.tenant_id FROM app_user u
  WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id) AND NOT app.onehr_admin_login(u.id)
   AND EXISTS(SELECT 1 FROM employment e WHERE e.person_id=u.person_id AND e.tenant_id=u.tenant_id AND app.onehr_own_live_employment(e.id)
    AND app.onehr_user_role_gives(e.id,'results') AND (SELECT h.builtin FROM app.onehr_user_role_held(e.id) h) IS DISTINCT FROM 'basic')),
 them AS MATERIALIZED (SELECT e.id FROM employment e JOIN me ON e.person_id=me.person_id AND e.tenant_id=me.tenant_id),
 r AS (SELECT o.review_id,o.employment_id,o.company_id,o.tenant_id FROM performance_onehr_review o JOIN me ON me.tenant_id=o.tenant_id
  JOIN review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id AND c.status='closed'
  JOIN performance_onehr_cycle oc ON oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id AND NOT app.onehr_is_early_year(oc.policy)
  JOIN employment s ON s.id=o.employment_id AND s.tenant_id=o.tenant_id AND s.voided_at IS NULL
  WHERE o.cycle_id=wanted_cycle AND s.person_id<>me.person_id),
 -- everyone the caller ever led in each way; the day itself is asked below
 ever AS (
  SELECT r.review_id,'team'::text AS tab,'lm'::text AS kind,v.reviewer_employment_id AS holder FROM r JOIN performance_review v ON v.id=r.review_id AND v.tenant_id=r.tenant_id WHERE v.reviewer_employment_id IN (SELECT id FROM them)
  UNION
  SELECT r.review_id,'dept','hod',h.hod_employment_id FROM r JOIN performance_hod_assignment h ON h.tenant_id=r.tenant_id AND h.subject_employment_id=r.employment_id WHERE h.hod_employment_id IN (SELECT id FROM them)
  UNION
  SELECT r.review_id,'bu',st.seat_type,st.holder_employment_id FROM r JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bu_ceo' AND st.company_id=r.company_id WHERE st.holder_employment_id IN (SELECT id FROM them)
  UNION
  SELECT r.review_id,'bg',st.seat_type,st.holder_employment_id FROM r JOIN performance_leader_seat st ON st.tenant_id=r.tenant_id AND st.seat_type='bg_ceo' AND st.company_id=app.onehr_business_group_node(r.company_id) WHERE st.holder_employment_id IN (SELECT id FROM them))
 SELECT e.review_id,array_agg(DISTINCT e.tab) FROM ever e WHERE app.onehr_led_then(e.review_id,e.kind,e.holder) GROUP BY e.review_id
 HAVING EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=e.review_id AND f.tenant_id=app.current_tenant_id()) OR app.assessment_review_eligible(e.review_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_history_tabs(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION app.onehr_history_cycles() RETURNS TABLE(cycle_id uuid, name text, closed_on date, people integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT c.id,c.name,q.closed_on,q.people FROM review_cycle c
 CROSS JOIN LATERAL (SELECT count(*)::integer AS people,(max(f.frozen_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS closed_on
  FROM app.onehr_history_tabs(c.id) t LEFT JOIN performance_onehr_result f ON f.review_id=t.review_id AND f.tenant_id=c.tenant_id) q
 WHERE c.tenant_id=app.current_tenant_id() AND c.status='closed' AND q.people>0 ORDER BY c.period_end DESC,c.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_history_cycles() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_history_cycles() TO ai_hr_app;--> statement-breakpoint
-- state: released, waiting (a band not out yet) or none (no band). Only a released row carries bands. Talent status is its own release.
-- A line manager reads a potential worked out from the 360 only once the 360's own rule lets them, as in What you led.
CREATE FUNCTION app.onehr_history_people(wanted_cycle uuid) RETURNS TABLE(review_id uuid, tabs text[], full_name text, department text, state text, performance text, potential text, talent text, moves integer, mid_year boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH x AS (SELECT o.review_id,t.tabs,o.employment_id,o.tenant_id,f.frozen_at,coalesce(f.result,CASE WHEN f.id IS NULL THEN app.assessment_working_result(o.review_id) END) AS res,
   coalesce(oc.policy->>'kind','year_end')='mid_year' AS mid,
   coalesce(rel.performance_released_at,rel.performance_leader_released_at) IS NOT NULL AS perf_out,
   coalesce(rel.potential_released_at,rel.potential_leader_released_at) IS NOT NULL AS pot_out,rel.talent_leader_released_at IS NOT NULL AS talent_out,
   coalesce((f.frozen_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date,c.period_end) AS d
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
REVOKE ALL ON FUNCTION app.onehr_history_people(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_history_people(uuid) TO ai_hr_app;
