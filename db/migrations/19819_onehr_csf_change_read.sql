-- OneHR CSF: the Changes list of a plan is the plan page's, for the admins of its unit. Source: OneHR, source_module_admin (admin_csf_plan, plan_changes).

-- The units an admin role opens in CSF: every unit for the super admin, else the role's own with the CSF page ticked. Never by a seat, a copy or a line.
CREATE FUNCTION app.onehr_csf_admin_units() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(c.id), '{}') FROM public.company c
  WHERE c.tenant_id = app.current_tenant_id() AND app.onehr_csf_flag('onehr_csf') AND (
    app.onehr_ye_super()
    OR coalesce((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'csf.read', false)
      AND coalesce(app.onehr_my_access() -> 'adminRole' ->> 'scopeKind', 'learning') <> 'learning'
      AND c.id IN (SELECT s.id FROM app.onehr_my_scope() held(company_id) CROSS JOIN LATERAL app.company_subtree(held.company_id) s))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_admin_units() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_admin_units() TO ai_hr_app;--> statement-breakpoint
ALTER POLICY onehr_csf_change_read ON public.onehr_csf_change
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_change.tenant_id AND p.id = onehr_csf_change.plan_id
    AND p.company_id = ANY ((SELECT app.onehr_csf_admin_units())::uuid[])));
