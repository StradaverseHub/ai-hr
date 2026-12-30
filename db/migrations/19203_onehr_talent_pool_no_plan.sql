-- The talent pool's "No plan" filter (OneHR onehr_talent.py _plan_states, _no_plan): the people of the caller's own list who have
-- nothing saved or typed in next year's 70-20-10, or no review in that Early Year at all; the same reading as "not_set" and "none"
-- on app.onehr_talent_pool_person(). Null when no Early Year for the next year has started: the filter is then not offered.
-- Ids only, all from app.onehr_talent_pool(). Additive: one function, no table. Rollback: drop it.
CREATE FUNCTION app.onehr_talent_pool_no_plan(pool_cycle integer) RETURNS integer[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH next_year AS MATERIALIZED (
    SELECT o.cycle_id, r.period_end FROM public.performance_onehr_cycle o JOIN public.review_cycle r ON r.id = o.cycle_id AND r.tenant_id = o.tenant_id
      JOIN public.onehr_ye_cycle c ON c.tenant_id = o.tenant_id AND c.id = pool_cycle
    WHERE o.tenant_id = app.current_tenant_id() AND r.status::text <> 'draft' AND app.onehr_is_early_year(o.policy)
      AND extract(year FROM r.period_end)::integer = c.year + 1
  ), pool AS MATERIALIZED (
    SELECT (x->>'id')::integer AS id FROM jsonb_array_elements(app.onehr_talent_pool(pool_cycle)->'people') x
  )
  SELECT CASE WHEN EXISTS (SELECT 1 FROM next_year) THEN (
    SELECT coalesce(array_agg(p.id ORDER BY p.id), '{}') FROM pool JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.id = pool.id
      LEFT JOIN LATERAL (SELECT v.cycle_id FROM public.performance_onehr_review v JOIN next_year n ON n.cycle_id = v.cycle_id
        WHERE v.tenant_id = p.tenant_id AND v.employment_id = p.employment_id ORDER BY n.period_end DESC, v.created_at DESC LIMIT 1) nx ON true
    WHERE NOT EXISTS (SELECT 1 FROM public.performance_onehr_idp27_plan d WHERE d.tenant_id = p.tenant_id AND d.cycle_id = nx.cycle_id
        AND d.employment_id = p.employment_id AND d.saved_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM public.performance_onehr_idp27_item i WHERE i.tenant_id = p.tenant_id AND i.cycle_id = nx.cycle_id
        AND i.employment_id = p.employment_id)) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_pool_no_plan(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_talent_pool_no_plan(integer) TO ai_hr_app;
