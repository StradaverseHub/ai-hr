-- OneHR: one person taken off the reminder email or the leader progress email (OneHR `email_optouts`), until a day or
-- until turned back on. The super admin's alone. A row is never deleted: it is ended.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority: no email switch changes.

CREATE TABLE public.onehr_email_optout (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES public.person(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('reminder', 'leader_progress')),
  until date,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 500),
  set_by uuid NOT NULL REFERENCES public.app_user(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_by uuid REFERENCES public.app_user(id),
  end_reason text CHECK (end_reason IS NULL OR char_length(end_reason) <= 500)
);--> statement-breakpoint
CREATE INDEX onehr_email_optout_person_idx ON public.onehr_email_optout (tenant_id, person_id);--> statement-breakpoint
ALTER TABLE public.onehr_email_optout ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON public.onehr_email_optout TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (ended_at, ended_by, end_reason) ON public.onehr_email_optout TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_email_optout_super ON public.onehr_email_optout
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));
