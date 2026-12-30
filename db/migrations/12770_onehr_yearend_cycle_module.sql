-- Performance Year-End: the cycle's module switches (OneHR's cycle_modules). No row = on; only
-- active = 0 switches a part off. The app login only reads it; rows come with the import.
CREATE TABLE public.onehr_ye_cycle_module (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  cycle_id integer NOT NULL,
  module_key text NOT NULL,
  active integer NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, cycle_id, module_key)
);--> statement-breakpoint
ALTER TABLE public.onehr_ye_cycle_module ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_ye_cycle_module FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_ye_cycle_module TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_ye_cycle_module_admin ON public.onehr_ye_cycle_module
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid)))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid)));
