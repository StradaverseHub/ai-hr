-- People a confirmation cut-off holds out of the Grade H appraisal. A row here closes the draft to every writer.
CREATE TABLE public.onehr_gradeh_held (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  held_at timestamptz NOT NULL DEFAULT now(),
  held_by uuid NOT NULL,
  PRIMARY KEY (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_held ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_held FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_held FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.onehr_gradeh_held TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_held_read ON public.onehr_gradeh_held FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.onehr_ye_super())
    OR EXISTS (SELECT 1 FROM public.onehr_gradeh_person p WHERE p.tenant_id = onehr_gradeh_held.tenant_id AND p.cycle_id = onehr_gradeh_held.cycle_id
      AND p.employment_id = onehr_gradeh_held.employment_id AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))));--> statement-breakpoint
CREATE POLICY onehr_gradeh_held_add ON public.onehr_gradeh_held FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_gradeh_held_remove ON public.onehr_gradeh_held FOR DELETE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_gradeh_record_not_held_add ON public.onehr_gradeh_record AS RESTRICTIVE FOR INSERT
  WITH CHECK (NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_held h WHERE h.tenant_id = onehr_gradeh_record.tenant_id
    AND h.cycle_id = onehr_gradeh_record.cycle_id AND h.employment_id = onehr_gradeh_record.employment_id));--> statement-breakpoint
CREATE POLICY onehr_gradeh_record_not_held_change ON public.onehr_gradeh_record AS RESTRICTIVE FOR UPDATE
  USING (NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_held h WHERE h.tenant_id = onehr_gradeh_record.tenant_id
    AND h.cycle_id = onehr_gradeh_record.cycle_id AND h.employment_id = onehr_gradeh_record.employment_id));
