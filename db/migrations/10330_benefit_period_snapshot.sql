-- 10330 — 7ee0135e Stage 2 (owner decision D1, 21 Dec 2026): which entitlement table each leave type gave an employee in
-- a Job Grade period that has ended, recorded at the moment that period ends.
--
-- One row per leave type that had tables, written inside the movement transaction BEFORE a Promotion / Demotion /
-- Organisation Assignment Change moves employment.grade_id, from the Employee Assignment answer (the engine's own
-- resolver) as at the day before the change, while the outgoing grade is still in place. Write-once: HR never edits it
-- and no entitlement, balance, approval or payroll path reads it. Its only reader is the Profile > Leave "Benefit
-- Effective" card (core/benefit-effective.ts). Reversing or replaying the movement sets replaced_at on its rows; a
-- replay writes new ones.
--
-- No foreign key to job_grade, entitlement_template, leave_type or employment: the record must outlive the catalogue and
-- must not block a delete elsewhere. The tenant key cascades as every tenant-owned row does.
--
-- Access, like leave_entitlement_recalc_audit (0245): row security enabled (not forced, so the trusted sweep on the owner
-- connection records too). Read by an administrator, for the employments that administrator may see, from the stored
-- employment visibility answer once per statement; inserted by an administrator; the only change is replaced_at. No delete.
--
-- Additive: one new table, two indexes, its policies and grants. No existing object or row changes, and no backfill (periods
-- that ended before this release stay "Not recorded"). Applies as the restricted owner. Carries no deployment authority.
CREATE TABLE public.benefit_period_snapshot (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  employment_id uuid NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  grade_id uuid,
  leave_type_id uuid NOT NULL,
  template_lineage_id uuid,
  template_name text,
  via_default boolean NOT NULL DEFAULT false,
  movement_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  replaced_at timestamptz,
  CONSTRAINT benefit_period_snapshot_period_order CHECK (period_end >= period_start),
  CONSTRAINT benefit_period_snapshot_table_named CHECK ((template_lineage_id IS NULL) = (template_name IS NULL))
);
--> statement-breakpoint
CREATE INDEX benefit_period_snapshot_live_idx ON public.benefit_period_snapshot (tenant_id, employment_id, period_end)
  WHERE replaced_at IS NULL;
--> statement-breakpoint
CREATE INDEX benefit_period_snapshot_movement_idx ON public.benefit_period_snapshot (tenant_id, employment_id, movement_id);
--> statement-breakpoint
REVOKE ALL ON public.benefit_period_snapshot FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.benefit_period_snapshot TO ai_hr_app;
--> statement-breakpoint
GRANT UPDATE (replaced_at) ON public.benefit_period_snapshot TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.benefit_period_snapshot ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY benefit_period_snapshot_read ON public.benefit_period_snapshot FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())
   AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY benefit_period_snapshot_insert ON public.benefit_period_snapshot FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY benefit_period_snapshot_replace ON public.benefit_period_snapshot FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin())
   AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()) AND replaced_at IS NOT NULL);
