-- Where an OneHR admin role acts: business groups (root companies) or units (companies under one), beside the holder row.
-- OneHR's own: a Core role grant neither gives nor takes it. Rows go with the holder row. The super admin alone reads and writes.
CREATE TABLE public.onehr_admin_role_scope (
  tenant_id uuid NOT NULL,
  app_user_id uuid NOT NULL,
  company_id uuid NOT NULL REFERENCES public.company(id),
  PRIMARY KEY (tenant_id, app_user_id, company_id),
  FOREIGN KEY (tenant_id, app_user_id) REFERENCES public.onehr_admin_role_holder(tenant_id, app_user_id) ON DELETE CASCADE
);--> statement-breakpoint
ALTER TABLE public.onehr_admin_role_scope ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_admin_role_scope FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.onehr_admin_role_scope TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_admin_role_scope_admin ON public.onehr_admin_role_scope
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
-- The signed-in person's own scope, and nobody else's: none when signed out of use, holding no role, or the role is retired.
CREATE FUNCTION app.onehr_my_scope() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.company_id
  FROM public.app_user u
    JOIN public.onehr_admin_role_holder h ON h.tenant_id = u.tenant_id AND h.app_user_id = u.id
    JOIN public.onehr_admin_role r ON r.tenant_id = h.tenant_id AND r.id = h.role_id AND r.retired_at IS NULL
    JOIN public.onehr_admin_role_scope s ON s.tenant_id = h.tenant_id AND s.app_user_id = h.app_user_id
  WHERE u.tenant_id = app.current_tenant_id() AND u.id = app.current_user_id() AND u.archived_at IS NULL
    AND NOT app.login_blocked(u.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_my_scope() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_my_scope() TO ai_hr_app;
