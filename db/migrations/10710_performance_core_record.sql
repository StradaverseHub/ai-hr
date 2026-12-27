-- 10710 — Performance Core (PR 718): OneHR's approved 2027 KPI record and the released 2026 results. Declarations: db/onehr-core-schema.ts.
--
-- Four new tables. onehr_kpi_line and onehr_kpi_plan hold a person's approved KPI lines and 70-20-10 plan; onehr_kpi_correction
-- is the audit row of each correction; onehr_result_history holds the 2026 results. Nothing fills them here: a screen shows
-- "no record" until the owner runs the loader (`loadCoreImport`), which no page or job calls.
--
-- Reads: the tenant wall, then the employments the session may see (app.visible_employment_ids(), which holds an administrator's
-- companies) or those of the companies where it holds the performance and compensation partner role. The second set is
-- app.onehr_core_partner_employment_ids(): the same people as app.can_admin_perfcomp_employment(employment_id) adds on
-- performance_goal and performance_review, asked once per statement and never per row. It is not app.employment_partner_companies(),
-- which also holds the payroll partner's companies, nor app.onehr_partner_company_ids(), which is the performance_partner role.
-- The SERVICE narrows further through the pack-local permission table (core-permissions.ts); whether a result is released is
-- decided there, not here.
--
-- Writes are the tenant-wide super admin's alone, here as well as in the service: a correction updates a line or plan and adds one
-- onehr_kpi_correction row in the same transaction, and only that super admin reads the correction rows. The history table is
-- SELECT-only for the app role: it is loaded by the owner and never written by a request. No DELETE anywhere.
-- Row security is enabled and not forced, so the loader on the owner connection can fill the tables.
--
-- Additive: no existing object or row changes, and no backfill. Applies as the restricted owner. Carries no deployment authority.

CREATE TABLE public.onehr_kpi_line (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  employment_id uuid NOT NULL REFERENCES public.employment(id),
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
CREATE UNIQUE INDEX onehr_kpi_line_position_uq ON public.onehr_kpi_line (tenant_id, employment_id, year, position);--> statement-breakpoint
-- A line the super admin has moved keeps its OneHR source, so loading the extract again never adds it a second time.
CREATE UNIQUE INDEX onehr_kpi_line_source_uq ON public.onehr_kpi_line (tenant_id, employment_id, year, source_ref);--> statement-breakpoint
CREATE INDEX onehr_kpi_line_employment_idx ON public.onehr_kpi_line (employment_id, year);--> statement-breakpoint

CREATE TABLE public.onehr_kpi_plan (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  employment_id uuid NOT NULL REFERENCES public.employment(id),
  year integer NOT NULL,
  experience_70 text,
  exposure_20 text,
  education_10 text,
  source_ref text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_kpi_plan_uq ON public.onehr_kpi_plan (tenant_id, employment_id, year);--> statement-breakpoint

CREATE TABLE public.onehr_kpi_correction (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  employment_id uuid NOT NULL REFERENCES public.employment(id),
  year integer NOT NULL,
  target text NOT NULL CHECK (target IN ('line', 'plan')),
  target_id uuid NOT NULL,
  field text NOT NULL,
  before_value text,
  after_value text,
  -- Asked for on a method or unit change, optional elsewhere (`reasonRequired`, core-kpi-record.ts): empty, never NULL.
  reason text NOT NULL CHECK (field NOT IN ('method', 'unit') OR length(btrim(reason)) > 0),
  actor_user_id uuid NOT NULL REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX onehr_kpi_correction_employment_idx ON public.onehr_kpi_correction (employment_id, year);--> statement-breakpoint

CREATE TABLE public.onehr_result_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  employment_id uuid NOT NULL REFERENCES public.employment(id),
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
CREATE UNIQUE INDEX onehr_result_history_uq ON public.onehr_result_history (tenant_id, employment_id, cycle_label, kind);--> statement-breakpoint

ALTER TABLE public.onehr_kpi_line ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_kpi_plan ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_kpi_correction ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_result_history ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

-- Production's default privileges give ai_hr_app full write on every new table, so take it back first: without this the
-- app role could change or delete a correction's audit row.
REVOKE ALL ON public.onehr_kpi_line, public.onehr_kpi_plan, public.onehr_kpi_correction, public.onehr_result_history FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- UPDATE only on what a correction may change (LINE_FIELDS and PLAN_FIELDS, core-kpi-record.ts) and its time.
GRANT SELECT, UPDATE (kpi_name, description, method, unit, weight, mid_year_target, year_end_target, csf_label, position, updated_at) ON public.onehr_kpi_line TO ai_hr_app;--> statement-breakpoint
GRANT SELECT, UPDATE (experience_70, exposure_20, education_10, updated_at) ON public.onehr_kpi_plan TO ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON public.onehr_kpi_correction TO ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_result_history TO ai_hr_app;--> statement-breakpoint

CREATE FUNCTION app.onehr_core_corrector() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.current_grants() g WHERE g.role = 'super_admin' AND g.company_id IS NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_core_corrector() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_core_corrector() TO ai_hr_app;--> statement-breakpoint
-- Employments in the companies the session holds performance_comp_partner for: group-wide, the company itself or one above it.
-- The grants are read once, each company is asked once, and a session without the role gets an empty set.
CREATE FUNCTION app.onehr_core_partner_employment_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH held AS MATERIALIZED (
    SELECT jsonb_agg(jsonb_build_object('role', g.role, 'companyId', g.company_id)) AS grants
    FROM app.current_grants() g WHERE g.role = 'performance_comp_partner'
  ), covered AS MATERIALIZED (
    SELECT c.id FROM held JOIN public.company c ON held.grants IS NOT NULL AND c.tenant_id = app.current_tenant_id()
    WHERE app.grants_have_role_for(held.grants, 'performance_comp_partner', c.id)
  )
  SELECT coalesce(array_agg(e.id ORDER BY e.id), '{}'::uuid[]) FROM public.employment e
  WHERE e.tenant_id = app.current_tenant_id() AND e.company_id IN (SELECT id FROM covered)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_core_partner_employment_ids() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_core_partner_employment_ids() TO ai_hr_app;--> statement-breakpoint
-- 9520's guard, as on every decision table: an approved KPI record is corrected by a person, never by an AI agent's acting step.
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.onehr_kpi_line
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.onehr_kpi_plan
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.onehr_kpi_correction
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');--> statement-breakpoint
CREATE POLICY onehr_kpi_line_read ON public.onehr_kpi_line FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]) OR employment_id = ANY ((SELECT app.onehr_core_partner_employment_ids())::uuid[])));--> statement-breakpoint
CREATE POLICY onehr_kpi_line_correct ON public.onehr_kpi_line FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector()));--> statement-breakpoint
CREATE POLICY onehr_kpi_plan_read ON public.onehr_kpi_plan FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]) OR employment_id = ANY ((SELECT app.onehr_core_partner_employment_ids())::uuid[])));--> statement-breakpoint
CREATE POLICY onehr_kpi_plan_correct ON public.onehr_kpi_plan FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector()));--> statement-breakpoint
CREATE POLICY onehr_kpi_correction_read ON public.onehr_kpi_correction FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector()));--> statement-breakpoint
CREATE POLICY onehr_kpi_correction_add ON public.onehr_kpi_correction FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_core_corrector()) AND actor_user_id = (SELECT app.current_user_id()));--> statement-breakpoint
CREATE POLICY onehr_result_history_read ON public.onehr_result_history FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]) OR employment_id = ANY ((SELECT app.onehr_core_partner_employment_ids())::uuid[])));
