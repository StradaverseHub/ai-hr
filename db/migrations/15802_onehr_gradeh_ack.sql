-- An acknowledgement recorded by the line manager after a talk in person: the date of the talk and who recorded it.
-- It is not the staff member's own sign-in. Added once, never changed.
CREATE TABLE public.onehr_gradeh_ack_in_person (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  talked_on date NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_ack_in_person ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_ack_in_person FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_ack_in_person FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON public.onehr_gradeh_ack_in_person TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_ack_in_person_read ON public.onehr_gradeh_ack_in_person FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND NOT app.onehr_own_employment(employment_id)
    AND ((SELECT app.onehr_ye_super())
      OR (SELECT COALESCE((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'gradeh.read', false))
      OR EXISTS (SELECT 1 FROM public.onehr_gradeh_person p WHERE p.tenant_id = onehr_gradeh_ack_in_person.tenant_id AND p.cycle_id = onehr_gradeh_ack_in_person.cycle_id
        AND p.employment_id = onehr_gradeh_ack_in_person.employment_id AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))));--> statement-breakpoint
CREATE POLICY onehr_gradeh_ack_in_person_add ON public.onehr_gradeh_ack_in_person FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p WHERE p.tenant_id = onehr_gradeh_ack_in_person.tenant_id AND p.cycle_id = onehr_gradeh_ack_in_person.cycle_id
      AND p.employment_id = onehr_gradeh_ack_in_person.employment_id AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))
    AND EXISTS (SELECT 1 FROM public.onehr_gradeh_record r WHERE r.tenant_id = onehr_gradeh_ack_in_person.tenant_id AND r.cycle_id = onehr_gradeh_ack_in_person.cycle_id
      AND r.employment_id = onehr_gradeh_ack_in_person.employment_id AND r.lm_submitted_at IS NOT NULL));
