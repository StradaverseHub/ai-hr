-- 20043: the list of one cycle goes through the other cycles only when a CEO tab on it may still be shut. Same rows as 20041.
-- A CEO tab is open once one result of theirs is out to leaders in any Year-End; most often the cycle on screen has one itself.
CREATE FUNCTION app.onehr_led_cycle_rows(wanted_cycle uuid) RETURNS TABLE(review_id uuid, tabs text[], opens boolean, released boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT t.review_id,t.tabs,
  app.onehr_led_cycle_counts(c.id) AND coalesce(oc.policy->>'kind','year_end')='year_end' AND c.period_end>=DATE '2026-01-01' AND coalesce(x.performance_leader_released_at,x.potential_leader_released_at,x.talent_leader_released_at) IS NOT NULL,
  coalesce(x.performance_leader_released_at,x.potential_leader_released_at,x.talent_leader_released_at,x.performance_released_at,x.potential_released_at,x.talent_released_at) IS NOT NULL
 FROM review_cycle c JOIN performance_onehr_cycle oc ON oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id
 CROSS JOIN LATERAL app.onehr_led_tabs(c.id) t LEFT JOIN performance_assessment_release x ON x.review_id=t.review_id AND x.tenant_id=c.tenant_id
 WHERE c.id=wanted_cycle AND c.tenant_id=app.current_tenant_id()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_cycle_rows(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_led_all() RETURNS TABLE(cycle_id uuid, review_id uuid, tabs text[], opens boolean, released boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT c.id,t.review_id,t.tabs,t.opens,t.released FROM review_cycle c CROSS JOIN LATERAL app.onehr_led_cycle_rows(c.id) t
 WHERE c.tenant_id=app.current_tenant_id() AND app.onehr_led_cycle_counts(c.id)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_led_open_rows(wanted_cycle uuid) RETURNS TABLE(review_id uuid, open_tabs text[], leader text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH t AS MATERIALIZED (SELECT * FROM app.onehr_led_cycle_rows(wanted_cycle)),
 here AS MATERIALIZED (SELECT app.onehr_led_still_shut(ARRAY(SELECT DISTINCT k FROM t CROSS JOIN LATERAL unnest(t.tabs) k WHERE t.opens)) AS tabs),
 -- a tab this cycle does not open may be open through another one
 shut AS MATERIALIZED (SELECT CASE WHEN EXISTS(SELECT 1 FROM t WHERE t.tabs&&here.tabs) THEN app.onehr_led_shut() ELSE here.tabs END AS tabs FROM here)
 SELECT q.review_id,q.open_tabs,app.onehr_led_role(q.tabs) FROM (SELECT t.review_id,t.tabs,ARRAY(SELECT x FROM unnest(t.tabs) x WHERE x<>ALL(shut.tabs)) AS open_tabs FROM t CROSS JOIN shut) q
 WHERE cardinality(q.open_tabs)>0
$$;
