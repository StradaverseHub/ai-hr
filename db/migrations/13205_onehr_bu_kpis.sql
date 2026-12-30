-- OneHR BU KPIs: what one unit sets for one KPI in one cycle (production's pm_bu_kpis). One row per
-- (cycle, unit, KPI name). A KPI taken off keeps its row, stamped, so who did it and when stays readable;
-- production deletes the row. The library keeps no numbers: every figure lives here or on a person's line.
ALTER TABLE performance_kpi_library ADD COLUMN bu_level boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE TABLE performance_onehr_bu_kpi (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id),
  cycle_id uuid NOT NULL REFERENCES review_cycle(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES company(id),
  library_id uuid REFERENCES performance_kpi_library(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 300),
  category text NOT NULL DEFAULT '',
  unit_of_measure text NOT NULL DEFAULT '' CHECK (length(unit_of_measure) <= 80),
  -- draftScoringSchema (mechanism, direction, rates or threshold / target / excellence). NULL = not set.
  scoring jsonb,
  -- the Mid-Year half, same shape. NULL = not set.
  mid_scoring jsonb,
  carriers text NOT NULL DEFAULT 'everyone' CHECK (carriers IN ('everyone','departments','grade','pick','holders')),
  -- {departments?: string[], min?: int, max?: int, made?: boolean}
  carriers_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  weight_mode text NOT NULL DEFAULT 'one' CHECK (weight_mode IN ('one','grade','own')),
  weight_bp integer CHECK (weight_bp BETWEEN 0 AND 10000),
  -- [{min: int|null, max: int|null, weightBp: int}] when weight_mode = 'grade'
  weight_bands jsonb NOT NULL DEFAULT '[]'::jsonb,
  taken_off_at timestamptz,
  taken_off_by uuid REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX performance_onehr_bu_kpi_name_uq ON performance_onehr_bu_kpi (tenant_id, cycle_id, company_id, lower(name)) WHERE taken_off_at IS NULL;
--> statement-breakpoint
ALTER TABLE performance_onehr_bu_kpi ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE performance_onehr_bu_kpi FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON performance_onehr_bu_kpi FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT ON performance_onehr_bu_kpi TO ai_hr_app;
--> statement-breakpoint
CREATE POLICY performance_onehr_bu_kpi_read ON performance_onehr_bu_kpi FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND app.onehr_cycle_admin(cycle_id));
