-- What a OneHR administrator covers when a OneHR admin role and its scope decide it, beside the Core grant.
--
-- app.onehr_admin(company) is unchanged: the Core grant alone. Every policy, function and service that asks it stays as it is.
-- app.onehr_scope_admin(company): that, or a company inside the caller's own admin scope (app.onehr_my_scope, with
--   everything under it). It says WHERE an administrator looks, never WHAT they may open or change: a caller also asks for
--   the item tick (app.onehr_admin_ticked, or loadAccess in the app).
-- app.onehr_cycle_admin_view(cycle): may open this cycle's admin pages, never may read a person in it. A cycle is often
--   held for the whole group, so a page behind it filters its people by the review's own company,
--   app.onehr_scope_admin(company). Changing a cycle stays with app.onehr_cycle_admin.
CREATE FUNCTION app.onehr_scope_admin(wanted_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(app.onehr_admin(wanted_company), false)
    OR EXISTS (SELECT 1 FROM app.onehr_my_scope() held(company_id)
      CROSS JOIN LATERAL app.company_subtree(held.company_id) covered(company_id)
      WHERE covered.company_id = wanted_company)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_scope_admin(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_scope_admin(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.onehr_cycle_admin_view(wanted_cycle uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(app.onehr_cycle_admin(wanted_cycle), false)
    OR EXISTS (SELECT 1 FROM (
        SELECT DISTINCT r.company_id FROM performance_onehr_review r
          JOIN performance_onehr_cycle oc ON oc.cycle_id = r.cycle_id AND oc.tenant_id = r.tenant_id
          WHERE r.cycle_id = wanted_cycle AND r.tenant_id = app.current_tenant_id()) taking_part
      WHERE app.onehr_scope_admin(taking_part.company_id))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_cycle_admin_view(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_cycle_admin_view(uuid) TO ai_hr_app;
