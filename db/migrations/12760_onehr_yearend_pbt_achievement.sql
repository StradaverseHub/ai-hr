-- Performance Year-End: each unit's profit achievement (OneHR's pm_pbt_achievement), which picks its
-- reference curve. No row = the normal curve. The app login only reads it; rows come with the import.
CREATE TABLE public.onehr_ye_pbt_achievement (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  cycle_id integer NOT NULL,
  business_group text NOT NULL,
  company text NOT NULL,
  achievement_pct double precision NOT NULL,
  PRIMARY KEY (tenant_id, cycle_id, business_group, company)
);--> statement-breakpoint
ALTER TABLE public.onehr_ye_pbt_achievement ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_ye_pbt_achievement FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_ye_pbt_achievement TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_ye_pbt_achievement_admin ON public.onehr_ye_pbt_achievement
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid)))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_admin(NULL::uuid)));
