-- OneHR Grade H settings. One row per setting: "name" is the default, "name@<cycle id>" is one cycle's own value.
-- A missing row means the built-in default.
CREATE TABLE public.onehr_gradeh_setting (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 100),
  value text NOT NULL CHECK (char_length(value) <= 2000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  PRIMARY KEY (tenant_id, key)
);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_setting ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_setting FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_setting FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.onehr_gradeh_setting TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_setting_read ON public.onehr_gradeh_setting FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()));--> statement-breakpoint
CREATE POLICY onehr_gradeh_setting_insert ON public.onehr_gradeh_setting FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_gradeh_setting_update ON public.onehr_gradeh_setting FOR UPDATE TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_gradeh_setting_delete ON public.onehr_gradeh_setting FOR DELETE TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));
