-- The admin roles page writes a role's name, its retirement and its ticks. Row security from 12500 still lets only the tenant-wide
-- super admin through. Holders stay read-only here. The built-in rows are made by the service, so a new tenant gets them too.
-- Additive: grants and one index; no row changes. Carries no deployment authority.
CREATE UNIQUE INDEX onehr_admin_role_name_uq ON public.onehr_admin_role (tenant_id, lower(name));--> statement-breakpoint
GRANT INSERT, UPDATE (name, retired_at) ON public.onehr_admin_role TO ai_hr_app;--> statement-breakpoint
GRANT INSERT, DELETE ON public.onehr_admin_role_item TO ai_hr_app;
