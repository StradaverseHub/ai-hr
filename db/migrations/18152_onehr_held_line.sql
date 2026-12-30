-- Lines an import held back: whose, how many, why, who held them and what frees them. Nothing here is worked out or
-- loaded by itself: "ready to load" is read live against the active cycle, and a person marks a line loaded or dropped.
-- The super admin alone, as the imports are. A settled line is a record: it cannot be changed or deleted.
CREATE TABLE public.onehr_held_line (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employment_id uuid NOT NULL REFERENCES public.employment(id),
  kind text NOT NULL CHECK (kind IN ('kpi', 'panel', 'hod')),
  lines integer NOT NULL CHECK (lines BETWEEN 1 AND 500),
  waits_for text NOT NULL CHECK (waits_for IN ('taking_part', 'group_people', 'decision')),
  reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 1000),
  source_file text NOT NULL CHECK (btrim(source_file) <> '' AND length(source_file) <= 200),
  source_rows text NOT NULL DEFAULT '' CHECK (length(source_rows) <= 200),
  held_at timestamptz NOT NULL DEFAULT now(),
  held_by uuid NOT NULL REFERENCES public.app_user(id),
  status text NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'loaded', 'dropped')),
  settled_at timestamptz,
  settled_by uuid REFERENCES public.app_user(id),
  settled_cycle_id uuid REFERENCES public.review_cycle(id),
  PRIMARY KEY (tenant_id, id),
  CHECK (kind <> 'hod' OR lines = 1),
  CHECK ((status = 'held') = (settled_at IS NULL) AND (settled_at IS NULL) = (settled_by IS NULL))
);--> statement-breakpoint
-- The same person, kind and file is held once at a time.
CREATE UNIQUE INDEX onehr_held_line_open_uq ON public.onehr_held_line (tenant_id, employment_id, kind, lower(btrim(source_file))) WHERE status = 'held';--> statement-breakpoint
ALTER TABLE public.onehr_held_line ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_held_line FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON public.onehr_held_line TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (status, settled_at, settled_by, settled_cycle_id) ON public.onehr_held_line TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_held_line_read ON public.onehr_held_line FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_held_line_hold ON public.onehr_held_line FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()) AND status = 'held'
    AND held_by = (SELECT app.current_user_id()) AND EXISTS (SELECT 1 FROM app.onehr_employment e WHERE e.id = employment_id));--> statement-breakpoint
CREATE POLICY onehr_held_line_settle ON public.onehr_held_line FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()) AND status = 'held')
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()) AND status <> 'held'
    AND settled_by = (SELECT app.current_user_id()));
