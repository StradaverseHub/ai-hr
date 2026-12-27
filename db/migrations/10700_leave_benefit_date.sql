-- 10700 — 7ee0135e revision 3, Stage 1: the day an employee's LEAVE starts to follow their current Job Grade, when HR ticks
-- "Leave follows this benefit effective date" on Profile > Leave.
--
-- One row per decision. A row with ended_at null is the live one; an employment has at most one. While it is live AND the
-- employee's grade is still grade_id, leave before benefit_on is worked out from the entitlement tables of kept_grade_id
-- (core/leave.ts splitEntitlement). No live row means every leave figure is worked out exactly as before this migration.
-- A changed date ends the old row and inserts a new one, so a row is never edited and never deleted. The reason HR typed is
-- on the employment.leave_benefit_date.* event and not here, because this row is readable wherever the employee's own leave
-- is worked out.
--
-- No foreign key to employment or job_grade, as benefit_period_snapshot (10330): the record outlives the catalogue, and a
-- grade that no eligibility rule names gives the same table whether or not it still exists. The tenant key cascades as every
-- tenant-owned row does.
--
-- Access: row security enabled (not forced, so the trusted movement sweep on the owner connection can end a row when it
-- changes the grade). Read for every employment the session may see, from the stored visibility answer once per statement.
-- Inserted, always live, by an administrator of the employee's own company (app.admin_company_ids(), once per statement, as the
-- 10650 delete rules ask it). The only change, by the same administrators, is ending a live row; an ended row is never touched
-- again. No delete.
--
-- Additive: one new table, two indexes, its policies and grants. No existing object or row changes, and no backfill. Applies as
-- the restricted owner. Carries no deployment authority.
CREATE TABLE public.employment_leave_benefit_date (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  employment_id uuid NOT NULL,
  grade_id uuid NOT NULL,
  kept_grade_id uuid NOT NULL,
  grade_started_on date NOT NULL,
  benefit_on date NOT NULL,
  set_by uuid,
  set_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_by uuid,
  ended_kind text,
  CONSTRAINT employment_leave_benefit_date_not_before_grade CHECK (benefit_on >= grade_started_on),
  CONSTRAINT employment_leave_benefit_date_ended CHECK ((ended_at IS NULL) = (ended_kind IS NULL) AND (ended_at IS NOT NULL OR ended_by IS NULL)),
  CONSTRAINT employment_leave_benefit_date_ended_kind CHECK (ended_kind IS NULL OR ended_kind IN ('unticked', 'replaced', 'grade_changed', 'grade_corrected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX employment_leave_benefit_date_live_uq ON public.employment_leave_benefit_date (tenant_id, employment_id)
  WHERE ended_at IS NULL;
--> statement-breakpoint
CREATE INDEX employment_leave_benefit_date_history_idx ON public.employment_leave_benefit_date (tenant_id, employment_id, set_at);
--> statement-breakpoint
REVOKE ALL ON public.employment_leave_benefit_date FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.employment_leave_benefit_date TO ai_hr_app;
--> statement-breakpoint
GRANT UPDATE (ended_at, ended_by, ended_kind) ON public.employment_leave_benefit_date TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.employment_leave_benefit_date ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY employment_leave_benefit_date_read ON public.employment_leave_benefit_date FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id())
   AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY employment_leave_benefit_date_insert ON public.employment_leave_benefit_date FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND ended_at IS NULL
   AND EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employment_leave_benefit_date.employment_id AND e.tenant_id = employment_leave_benefit_date.tenant_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY employment_leave_benefit_date_end ON public.employment_leave_benefit_date FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND ended_at IS NULL
   AND EXISTS (SELECT 1 FROM public.employment e WHERE e.id = employment_leave_benefit_date.employment_id AND e.tenant_id = employment_leave_benefit_date.tenant_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND ended_at IS NOT NULL);
