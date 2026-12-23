-- Performance Core slice B (OneHR launch record) — UNAPPLIED, UNJOURNALED DRAFT.
-- Not in db/migrations and not in meta/_journal.json: the tag, idx and when are allocated by the release coordinator
-- (docs/MIGRATION-ALLOCATION.md), against the installed watermarks of that day. Declarations: db/onehr-core-schema.ts.
--
-- Reads are those of performance_goal and performance_review today: the tenant wall, then the once-a-statement set of
-- visible employments (0515; never the per-row function) or the performance partner's own companies. The SERVICE narrows
-- further through the pack-local permission table (core-permissions.ts). Writes are the tenant-wide super admin's alone,
-- here as well as in the service: a correction updates a line or plan and adds one onehr_kpi_correction row in the same
-- transaction, and only that super admin reads the correction rows. The history table is SELECT-only for the app role:
-- it is loaded once by the owner (`loadCoreImport`) and never written by a request.
-- test/onehr-core-read-budget.test.ts installs this draft in a test database and proves these rules.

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
-- A line the super admin has moved keeps its OneHR source, so loading the extract again never adds it a second time.
CREATE UNIQUE INDEX onehr_kpi_line_source_uq ON onehr_kpi_line (tenant_id, employment_id, year, source_ref);--> statement-breakpoint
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
  -- Asked for on a method or unit change, optional elsewhere (`reasonRequired`, core-kpi-record.ts): empty, never NULL.
  reason text NOT NULL CHECK (field NOT IN ('method', 'unit') OR length(btrim(reason)) > 0),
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

-- Production's default privileges give ai_hr_app full write on every new table, so take it back first: without this the
-- app role could change or delete a correction's audit row.
REVOKE ALL ON onehr_kpi_line, onehr_kpi_plan, onehr_kpi_correction, onehr_result_history FROM ai_hr_app;--> statement-breakpoint
-- UPDATE only on what a correction may change (LINE_FIELDS and PLAN_FIELDS, core-kpi-record.ts) and its time.
GRANT SELECT, UPDATE (kpi_name, description, method, unit, weight, mid_year_target, year_end_target, csf_label, position, updated_at) ON onehr_kpi_line TO ai_hr_app;--> statement-breakpoint
GRANT SELECT, UPDATE (experience_70, exposure_20, education_10, updated_at) ON onehr_kpi_plan TO ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON onehr_kpi_correction TO ai_hr_app;--> statement-breakpoint
GRANT SELECT ON onehr_result_history TO ai_hr_app;--> statement-breakpoint

CREATE FUNCTION app.onehr_core_corrector() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.current_grants() g WHERE g.role = 'super_admin' AND g.company_id IS NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_core_corrector() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_core_corrector() TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_kpi_line_read ON onehr_kpi_line FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND (employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[])
    OR app.can_admin_perfcomp_employment(employment_id)));--> statement-breakpoint
CREATE POLICY onehr_kpi_line_correct ON onehr_kpi_line FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND app.onehr_core_corrector())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.onehr_core_corrector());--> statement-breakpoint
CREATE POLICY onehr_kpi_plan_read ON onehr_kpi_plan FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND (employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[])
    OR app.can_admin_perfcomp_employment(employment_id)));--> statement-breakpoint
CREATE POLICY onehr_kpi_plan_correct ON onehr_kpi_plan FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND app.onehr_core_corrector())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.onehr_core_corrector());--> statement-breakpoint
CREATE POLICY onehr_kpi_correction_read ON onehr_kpi_correction FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND app.onehr_core_corrector());--> statement-breakpoint
CREATE POLICY onehr_kpi_correction_add ON onehr_kpi_correction FOR INSERT
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.onehr_core_corrector() AND actor_user_id = app.current_user_id());--> statement-breakpoint
CREATE POLICY onehr_result_history_read ON onehr_result_history FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND (employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[])
    OR app.can_admin_perfcomp_employment(employment_id)));
