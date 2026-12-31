-- OneHR: one email skipped for one day (OneHR `email_skips`). The super admin's alone. A row is never deleted: putting the
-- email back fills undone_by and undone_at. At most one live row for an email and a day.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority: no email switch changes.

CREATE TABLE public.onehr_email_skip (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email IN ('reminder', 'lp', 'bga')),
  day date NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 200),
  created_by uuid NOT NULL REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  undone_by uuid REFERENCES public.app_user(id),
  undone_at timestamptz
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_email_skip_live_idx ON public.onehr_email_skip (tenant_id, email, day) WHERE undone_at IS NULL;--> statement-breakpoint
ALTER TABLE public.onehr_email_skip ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_email_skip FROM ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON public.onehr_email_skip TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (undone_by, undone_at) ON public.onehr_email_skip TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_email_skip_super ON public.onehr_email_skip
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));
