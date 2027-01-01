-- What a OneHR administrator covers when a OneHR admin role and its scope decide it, beside the Core grant.
--
-- app.onehr_admin(company) is unchanged: the Core grant alone. Every policy, function and service that asks it stays as it is.
-- app.onehr_scope_admin(company): that, or a company inside the caller's own admin scope (app.onehr_my_scope, with
--   everything under it). It says WHERE an administrator looks, never WHAT they may open or change: a caller also asks for
--   the item tick (app.onehr_admin_ticked, or loadAccess in the app).
-- app.onehr_cycle_admin_view(cycle): may open this cycle's admin pages, never may read a person in it. A cycle is often
--   held for the whole group, so a page behind it filters its people by the company each works in now. An administrator whose
--   companies have no review in the cycle yet still opens it. Changing a cycle stays with app.onehr_cycle_admin.
-- app.onehr_admin_covers(item, company): the super admin, or a OneHR admin role that holds the item and covers the company. The
--   Core grant alone never answers it. For functions that check their own caller; the app role cannot call it.
-- app.onehr_cycle_companies(cycle): the companies a OneHR cycle reaches: all of them for a cycle held for the whole group, else its
--   own, and wherever a person with a review in it works now. It answers for any caller, so the app role cannot call it.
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
CREATE FUNCTION app.onehr_admin_covers(wanted_item text, wanted_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.company c WHERE c.id = wanted_company AND c.tenant_id = app.current_tenant_id())
    AND (app.onehr_ye_super() OR (
      coalesce((app.onehr_my_access() -> 'adminRole' -> 'items') ? wanted_item, false)
      AND EXISTS (SELECT 1 FROM app.onehr_my_scope() held(company_id)
        CROSS JOIN LATERAL app.company_subtree(held.company_id) covered(company_id) WHERE covered.company_id = wanted_company)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_admin_covers(text, uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION app.onehr_cycle_companies(wanted_cycle uuid) RETURNS TABLE (company_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.id FROM public.review_cycle rc
    JOIN public.performance_onehr_cycle oc ON oc.cycle_id = rc.id AND oc.tenant_id = rc.tenant_id
    JOIN public.company c ON c.tenant_id = rc.tenant_id
  WHERE rc.id = wanted_cycle AND rc.tenant_id = app.current_tenant_id()
    AND (rc.company_id IS NULL OR c.id = rc.company_id OR c.id IN (SELECT e.company_id FROM public.performance_onehr_review r
      JOIN public.employment e ON e.id = r.employment_id AND e.tenant_id = r.tenant_id
      WHERE r.cycle_id = rc.id AND r.tenant_id = rc.tenant_id))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_cycle_companies(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION app.onehr_cycle_admin_view(wanted_cycle uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(app.onehr_cycle_admin(wanted_cycle), false)
    OR EXISTS (SELECT 1 FROM app.onehr_cycle_companies(wanted_cycle) reached WHERE app.onehr_scope_admin(reached.company_id))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_cycle_admin_view(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_cycle_admin_view(uuid) TO ai_hr_app;
