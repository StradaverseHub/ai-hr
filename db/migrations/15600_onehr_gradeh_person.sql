-- OneHR Grade H: who takes part in a year's Grade H appraisal, their route, appraiser and HOD. The person is ai-hr's own
-- employment record; a blank appraiser or HOD means the one the directory holds. Rows are added, never changed or removed, here.
CREATE TABLE public.onehr_gradeh_person (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  employment_id uuid NOT NULL REFERENCES public.employment(id),
  route text NOT NULL CHECK (route IN ('A', 'B')),
  appraiser_employment_id uuid REFERENCES public.employment(id),
  hod_employment_id uuid REFERENCES public.employment(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  added_by uuid NOT NULL REFERENCES public.app_user(id),
  added_reason text NOT NULL CHECK (btrim(added_reason) <> ''),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, cycle_id, employment_id),
  CHECK (appraiser_employment_id IS DISTINCT FROM employment_id),
  CHECK (hod_employment_id IS DISTINCT FROM employment_id)
);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_person ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_person FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_person FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON public.onehr_gradeh_person TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_person_read ON public.onehr_gradeh_person FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.onehr_ye_super())
   OR (SELECT COALESCE((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'gradeh.read', false))
   OR ((SELECT app.onehr_my_access() ->> 'adminRole') IS NULL AND EXISTS (SELECT 1 FROM public.role_assignment a
     WHERE a.tenant_id = (SELECT app.current_tenant_id()) AND a.app_user_id = (SELECT app.current_user_id())
       AND a.company_id IS NOT NULL AND a.role::text IN ('bg_admin', 'bu_admin')))));--> statement-breakpoint
CREATE POLICY onehr_gradeh_person_add ON public.onehr_gradeh_person FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND added_by = (SELECT app.current_user_id())
    AND ((SELECT app.onehr_ye_super())
      OR (SELECT COALESCE((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'gradeh.people', false))));
