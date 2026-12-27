-- Performance Core slice B (OneHR launch record) — UNAPPLIED, UNJOURNALED DRAFT.
-- Not in db/migrations and not in meta/_journal.json: the tag, idx and when are allocated at the merge with Zen's modules
-- (docs/MIGRATION-ALLOCATION.md), against the installed watermarks of that day. Declarations: db/onehr-core-schema.ts.
--
-- RLS follows the existing performance tables (0050): tenant wall plus app.can_see_employment. The SERVICE narrows
-- further through the pack-local permission table (core-permissions.ts): staff and line managers read, only the super
-- admin's correction writes (with a reason and an onehr_kpi_correction row in the same transaction). The history
-- table is SELECT-only for the app role: it is loaded once by the owner and never written by a request.

CREATE TABLE onehr_kpi_line (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  employment_id uuid NOT NULL REFERENCES employment(id),
  year integer NOT NULL,
  position integer NOT NULL,
  kpi_name text NOT NULL,
  description text,
  method text NOT NULL,
  unit text,
  weight numeric(6,2) NOT NULL CHECK (weight >= 0 AND weight <= 100),
  mid_year_target numeric(20,4),
  year_end_target numeric(20,4),
  bu_kpi_ref text,
  bu_level integer NOT NULL DEFAULT 0 CHECK (bu_level IN (0, 1)),
  csf_label text,
  source_ref text NOT NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_kpi_line_position_uq ON onehr_kpi_line (tenant_id, employment_id, year, position);--> statement-breakpoint
CREATE INDEX onehr_kpi_line_employment_idx ON onehr_kpi_line (employment_id, year);--> statement-breakpoint

CREATE TABLE onehr_kpi_plan (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  employment_id uuid NOT NULL REFERENCES employment(id),
  year integer NOT NULL,
  experience_70 text,
  exposure_20 text,
  education_10 text,
  source_ref text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_kpi_plan_uq ON onehr_kpi_plan (tenant_id, employment_id, year);--> statement-breakpoint

CREATE TABLE onehr_kpi_correction (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  employment_id uuid NOT NULL REFERENCES employment(id),
  year integer NOT NULL,
  target text NOT NULL CHECK (target IN ('line', 'plan')),
  target_id uuid NOT NULL,
  field text NOT NULL,
  before_value text,
  after_value text,
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  actor_user_id uuid NOT NULL REFERENCES app_user(id),
  created_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX onehr_kpi_correction_employment_idx ON onehr_kpi_correction (employment_id, year);--> statement-breakpoint

CREATE TABLE onehr_result_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  employment_id uuid NOT NULL REFERENCES employment(id),
  cycle_label text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('pm', 'pot')),
  band text,
  stage text,
  score_valid integer NOT NULL DEFAULT 1,
  kpi_total numeric(8,2),
  released_to_person_at timestamptz,
  released_to_leaders_at timestamptz,
  source_ref text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_result_history_uq ON onehr_result_history (tenant_id, employment_id, cycle_label, kind);--> statement-breakpoint

ALTER TABLE onehr_kpi_line ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE onehr_kpi_plan ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE onehr_kpi_correction ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE onehr_result_history ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

GRANT SELECT, UPDATE ON onehr_kpi_line TO ai_hr_app;--> statement-breakpoint
GRANT SELECT, UPDATE ON onehr_kpi_plan TO ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON onehr_kpi_correction TO ai_hr_app;--> statement-breakpoint
GRANT SELECT ON onehr_result_history TO ai_hr_app;--> statement-breakpoint

CREATE POLICY onehr_kpi_line_rls ON onehr_kpi_line FOR ALL
  USING (tenant_id = app.current_tenant_id() AND app.can_see_employment(employment_id))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.can_see_employment(employment_id));--> statement-breakpoint
CREATE POLICY onehr_kpi_plan_rls ON onehr_kpi_plan FOR ALL
  USING (tenant_id = app.current_tenant_id() AND app.can_see_employment(employment_id))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.can_see_employment(employment_id));--> statement-breakpoint
CREATE POLICY onehr_kpi_correction_rls ON onehr_kpi_correction FOR ALL
  USING (tenant_id = app.current_tenant_id() AND app.can_see_employment(employment_id))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.can_see_employment(employment_id));--> statement-breakpoint
CREATE POLICY onehr_result_history_rls ON onehr_result_history FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND app.can_see_employment(employment_id));
