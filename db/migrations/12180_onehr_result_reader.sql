SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- What a frozen result says is read through one reader; the table itself answers whether it exists and when.
--   app.onehr_frozen_results: the frozen results of these reviews, for their administrators and line managers,
--     never the person's own (they read the result card). Bands follow app.onehr_frozen_visible (0665). The 360
--     part follows app.onehr_result_360_visible (12150) and is returned only when asked for.
CREATE FUNCTION app.onehr_frozen_results(wanted_reviews uuid[],with_feedback boolean DEFAULT false)
RETURNS TABLE(review_id uuid,id uuid,digest text,frozen_at timestamptz,performance_released_at timestamptz,potential_released_at timestamptz,talent_released_at timestamptz,feedback_released_at timestamptz,result jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)) THEN RETURN; END IF;
 RETURN QUERY SELECT f.review_id,f.id,f.digest,f.frozen_at,f.performance_released_at,f.potential_released_at,f.talent_released_at,f.feedback_released_at,
  jsonb_build_object(
   'performance',CASE WHEN (v.seen->>'performance')::boolean THEN f.result->'performance' ELSE 'null'::jsonb END,
   'performanceSource',CASE WHEN (v.seen->>'performance')::boolean THEN f.result->'performanceSource' ELSE 'null'::jsonb END,
   'potential',CASE WHEN (v.seen->>'potential')::boolean THEN f.result->'potential' ELSE 'null'::jsonb END,
   'potentialSource',CASE WHEN (v.seen->>'potential')::boolean THEN f.result->'potentialSource' ELSE 'null'::jsonb END,
   'talent',CASE WHEN (v.seen->>'talent')::boolean THEN f.result->'talent' ELSE 'null'::jsonb END,
   'anonymousFeedback',CASE WHEN p.panel THEN f.result->'anonymousFeedback' ELSE 'null'::jsonb END,
   'feedback',CASE WHEN p.panel THEN coalesce(f.result->'feedback','[]'::jsonb) ELSE '[]'::jsonb END)
 FROM public.performance_onehr_result f JOIN public.employment e ON e.id=f.employment_id AND e.tenant_id=f.tenant_id
 CROSS JOIN LATERAL (SELECT app.onehr_frozen_visible(f.review_id) AS seen) v
 CROSS JOIN LATERAL (SELECT with_feedback IS TRUE AND app.onehr_result_360_visible(f.review_id) AS panel) p
 WHERE f.review_id=ANY(wanted_reviews) AND f.tenant_id=app.current_tenant_id() AND f.frozen_at IS DISTINCT FROM now()
  AND NOT app.is_self_person(e.person_id) AND (app.onehr_cycle_admin(f.cycle_id) OR app.onehr_manager(f.review_id));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_frozen_results(uuid[],boolean) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_frozen_results(uuid[],boolean) TO ai_hr_app;
--> statement-breakpoint
REVOKE SELECT ON performance_onehr_result FROM ai_hr_app;
--> statement-breakpoint
GRANT SELECT(id,tenant_id,review_id,cycle_id,employment_id,digest,frozen_at,performance_released_at,potential_released_at,talent_released_at,feedback_released_at) ON performance_onehr_result TO ai_hr_app;
