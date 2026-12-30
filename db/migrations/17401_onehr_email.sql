-- OneHR emails: each kind's switch and saved words, and the queue. Both are the super admin's alone.
-- No row in onehr_email_setting means the kind is OFF. Nothing sweeps onehr_email_queue: a queued row is not sent.
CREATE TABLE public.onehr_email_setting (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  kind text NOT NULL,
  is_on boolean NOT NULL DEFAULT false,
  words jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid REFERENCES public.app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind)
);--> statement-breakpoint
CREATE TABLE public.onehr_email_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  kind text NOT NULL,
  recipient_user_id uuid NOT NULL REFERENCES public.app_user(id) ON DELETE CASCADE,
  subject text NOT NULL,
  body_html text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  send_after timestamptz,
  batch text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'cancelled', 'sent')),
  error text,
  created_by uuid REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX onehr_email_queue_status_idx ON public.onehr_email_queue (tenant_id, status, created_at);--> statement-breakpoint
ALTER TABLE public.onehr_email_setting ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_email_setting TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_email_setting_super ON public.onehr_email_setting
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
ALTER TABLE public.onehr_email_queue ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_email_queue TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_email_queue_super ON public.onehr_email_queue
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));
