-- OneHR CSF port: who sets the year's signing window. Source: OneHR, source_module_admin (admin_csf_commit_window) and csf_scope.
-- The super admin, or an admin whose role covers the whole company and is ticked both to see CSF and to plan it. Who can sign stays the super admin's.
CREATE FUNCTION app.onehr_csf_window_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_ye_super() OR app.onehr_csf_flag('onehr_csf') AND coalesce((SELECT a.r ->> 'scopeKind' = 'company' AND a.r -> 'items' ?& ARRAY['csf.read', 'csf.plan']
    FROM (SELECT app.onehr_my_access() -> 'adminRole' AS r) a), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_window_admin() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_window_admin() TO ai_hr_app;--> statement-breakpoint
ALTER POLICY onehr_csf_sign_window_read ON public.onehr_csf_sign_window
  USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.onehr_csf_window_admin()) OR (SELECT app.onehr_csf_door())));--> statement-breakpoint
ALTER POLICY onehr_csf_sign_window_add ON public.onehr_csf_sign_window
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_csf_window_admin()));--> statement-breakpoint
ALTER POLICY onehr_csf_sign_window_set ON public.onehr_csf_sign_window
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_csf_window_admin()));--> statement-breakpoint
ALTER POLICY onehr_csf_sign_window_log_read ON public.onehr_csf_sign_window_log
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_csf_window_admin()));
