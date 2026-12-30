-- OneHR: one row per import run, whatever the import. It holds the uploaded rows while the four steps are walked (a day at most,
-- cleared once applied), who and when, the counts, the answers, and the before-image of each row the apply changed.
-- The tenant-wide super admin alone reads or writes it (app.onehr_ye_super()). No page or job deletes a run.
-- Additive. Applies as the restricted owner. Carries no deployment authority.

CREATE TABLE public.onehr_import_run (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (btrim(kind) <> ''),
  uploaded_by uuid NOT NULL REFERENCES public.app_user(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  filename text NOT NULL,
  opts jsonb NOT NULL DEFAULT '{}'::jsonb,
  file_rows jsonb,
  blank_rows integer NOT NULL DEFAULT 0,
  quality_fp text,
  changes_fp text,
  decisions jsonb NOT NULL DEFAULT '{}'::jsonb,
  reasons jsonb NOT NULL DEFAULT '{}'::jsonb,
  applied_at timestamptz,
  applied_by uuid REFERENCES public.app_user(id),
  counts jsonb,
  before_images jsonb,
  result jsonb,
  PRIMARY KEY (tenant_id, id)
);--> statement-breakpoint
CREATE INDEX onehr_import_run_kind_idx ON public.onehr_import_run (tenant_id, kind, uploaded_at DESC);--> statement-breakpoint
ALTER TABLE public.onehr_import_run ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_import_run FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_import_run TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_import_run_super ON public.onehr_import_run
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));
