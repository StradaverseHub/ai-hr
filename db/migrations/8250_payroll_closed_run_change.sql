-- Board 02e2e6f6 (approved plan, part 1): the closed-run change log.
-- A payroll input that changes while a run is CLOSED cannot mark the run (the 0011 trigger freezes a closed batch row,
-- and Close is final until Unlock). The marking paths that skip closed runs (core/payroll.ts markBatchNeedsRecalc,
-- markBatchesNeedRecalcTx, markRunsAffectedByEmploymentChangeTx and its windows variant) record each affected employee of
-- each closed run here instead, in the save's own transaction, without touching the closed batch row. Unlock
-- (unlockClosedBatchTx) marks exactly those employees Reprocess Required on the reopened run and stamps the rows consumed
-- in the same transaction. Everyone else keeps their result.
-- Append and consume only: the application inserts rows and stamps consumed_at once (column grant; the update rule
-- admits only an unconsumed row becoming consumed). No DELETE grant; rows go with their run or employment (cascade).
-- One unconsumed row per run, employee and source (the partial unique index), so repeated saves do not grow the log.
-- Reads never take the Access lock. No existing table, row, policy or function changes; the new table starts empty, so
-- changes made before this migration cannot be detected (the plan's "Good to know").
CREATE TABLE app.payroll_closed_run_change(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 batch_id uuid NOT NULL,
 employment_id uuid NOT NULL,
 source text NOT NULL,
 recorded_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
 recorded_by uuid,
 consumed_at timestamp with time zone,
 consumed_by_history_id uuid,
 CONSTRAINT payroll_closed_run_change_tenant_fk FOREIGN KEY(tenant_id) REFERENCES public.tenant(id),
 CONSTRAINT payroll_closed_run_change_batch_fk FOREIGN KEY(batch_id) REFERENCES public.payroll_batch(id) ON DELETE CASCADE,
 CONSTRAINT payroll_closed_run_change_employment_fk FOREIGN KEY(employment_id) REFERENCES public.employment(id) ON DELETE CASCADE,
 CONSTRAINT payroll_closed_run_change_source CHECK(source ~ '^[a-z_]{1,40}$'),
 CONSTRAINT payroll_closed_run_change_consumed CHECK((consumed_at IS NULL)=(consumed_by_history_id IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX payroll_closed_run_change_open_uq ON app.payroll_closed_run_change(batch_id,employment_id,source) WHERE consumed_at IS NULL;
--> statement-breakpoint
CREATE INDEX payroll_closed_run_change_employment_idx ON app.payroll_closed_run_change(employment_id);
--> statement-breakpoint
ALTER TABLE app.payroll_closed_run_change ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.payroll_closed_run_change FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.payroll_closed_run_change FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT,INSERT ON app.payroll_closed_run_change TO ai_hr_app;
--> statement-breakpoint
GRANT UPDATE(consumed_at,consumed_by_history_id) ON app.payroll_closed_run_change TO ai_hr_app;
--> statement-breakpoint
-- Visible exactly where the run is: the EXISTS reads payroll_batch under the reader's own row security.
CREATE POLICY payroll_closed_run_change_read ON app.payroll_closed_run_change FOR SELECT TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.payroll_batch b
  WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id));
--> statement-breakpoint
-- Recorded only for a CLOSED native run, by a payroll administrator of the run's company (the marking paths run under
-- one; anyone else's save is recorded in payroll_recalc_pending and reaches here through the list refresh).
CREATE POLICY payroll_closed_run_change_insert ON app.payroll_closed_run_change FOR INSERT TO ai_hr_app
 WITH CHECK(tenant_id=app.current_tenant_id() AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM public.payroll_batch b
  WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id AND b.status='closed'
   AND b.history_import_attempt_id IS NULL AND app.can_admin_payroll_for(b.company_id)));
--> statement-breakpoint
-- Consumed once, by Unlock: an unconsumed row of a run the caller administers becomes consumed; nothing else changes.
CREATE POLICY payroll_closed_run_change_consume ON app.payroll_closed_run_change FOR UPDATE TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM public.payroll_batch b
  WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id AND app.can_admin_payroll_for(b.company_id)))
 WITH CHECK(tenant_id=app.current_tenant_id() AND consumed_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.payroll_batch b
  WHERE b.id=payroll_closed_run_change.batch_id AND b.tenant_id=payroll_closed_run_change.tenant_id AND app.can_admin_payroll_for(b.company_id)));
