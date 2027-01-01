-- OneHR: the check-in page reads the latest running cycle the way the admin pages do, two cycles ending on one day
-- included.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.

CREATE OR REPLACE FUNCTION app.onehr_idp27_page_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE((SELECT oc.policy->'modules'->>'idp' = 'true'
    FROM public.review_cycle rc
    JOIN public.performance_onehr_cycle oc ON oc.tenant_id = rc.tenant_id AND oc.cycle_id = rc.id
    WHERE rc.tenant_id = app.current_tenant_id() AND rc.status IN ('open', 'calibration')
    ORDER BY rc.period_end DESC, rc.created_at DESC, rc.id DESC LIMIT 1), false)
$$;
