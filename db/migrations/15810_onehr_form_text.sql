-- The words of an appraisal form, by form, version, language and key, and its achievement scales, one row a company with
-- no language ('-'). They are loaded from a private file, never kept in
-- the code. Someone who takes part in Grade H or appraises there may read them; only the super admin writes.
CREATE TABLE public.onehr_form_text (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  form text NOT NULL CHECK (form IN ('gradeh-appraisal', 'gradeh-scale')),
  version integer NOT NULL CHECK (version > 0),
  language text NOT NULL CHECK (language ~ '^([a-z]{2}|-)$'),
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 200),
  value text NOT NULL CHECK (btrim(value) <> '' AND char_length(value) <= 2000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  PRIMARY KEY (tenant_id, form, version, language, key)
);--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_form_reader() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT app.onehr_ye_super() OR EXISTS (SELECT 1 FROM onehr_gradeh_person p WHERE p.tenant_id = app.current_tenant_id()
    AND (app.onehr_own_employment(p.employment_id) OR app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_form_reader() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_form_reader() TO ai_hr_app;--> statement-breakpoint
ALTER TABLE public.onehr_form_text ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_form_text FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_form_text FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_form_text TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_form_text_read ON public.onehr_form_text FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND form IN ('gradeh-appraisal', 'gradeh-scale') AND (SELECT app.onehr_gradeh_form_reader()));--> statement-breakpoint
CREATE POLICY onehr_form_text_insert ON public.onehr_form_text FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND updated_by = (SELECT app.current_user_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_form_text_update ON public.onehr_form_text FOR UPDATE TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND updated_by = (SELECT app.current_user_id()) AND (SELECT app.onehr_ye_super()));
