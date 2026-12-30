-- The rater cap counts every person someone rates in a cycle, in any relationship. Whoever may change one review's
-- panel (its administrator or its manager) gets that number and nothing else. The lock makes two adds take turns.
CREATE FUNCTION app.onehr_rater_load(wanted_review uuid, wanted_peer uuid) RETURNS integer
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE wanted_cycle uuid; n integer;
BEGIN
 SELECT r.cycle_id INTO wanted_cycle FROM public.performance_onehr_review r
  WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id() AND (app.onehr_admin(r.company_id) OR app.onehr_manager(r.review_id));
 IF wanted_cycle IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('onehr-rater-cap:'||wanted_cycle::text||':'||wanted_peer::text,0));
 SELECT count(*)::integer INTO n FROM public.performance_onehr_panel p
  JOIN public.performance_onehr_review r ON r.review_id=p.review_id AND r.tenant_id=p.tenant_id
  WHERE r.cycle_id=wanted_cycle AND p.tenant_id=app.current_tenant_id() AND p.peer_employment_id=wanted_peer AND p.archived_at IS NULL;
 RETURN n;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_rater_load(uuid,uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_rater_load(uuid,uuid) TO ai_hr_app;--> statement-breakpoint
-- The bulk build's starting loads: every relationship, not peers only.
CREATE OR REPLACE FUNCTION app.assessment_peer_load(wanted_cycle uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT coalesce(jsonb_object_agg(load.peer_employment_id::text,load.n),'{}'::jsonb) FROM (
  SELECT p.peer_employment_id,count(*)::integer n FROM performance_onehr_panel p JOIN performance_onehr_review r ON r.review_id=p.review_id AND r.tenant_id=p.tenant_id
  WHERE r.cycle_id=wanted_cycle AND p.tenant_id=app.current_tenant_id() AND p.archived_at IS NULL
   AND app.onehr_cycle_admin(wanted_cycle) AND app.can_see_employment(p.peer_employment_id)
  GROUP BY p.peer_employment_id
 ) load
$$;
