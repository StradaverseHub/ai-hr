-- 11070: one list of manual and automatic Generate Entitlement runs (board a90db304, revision 1).
-- docs/adr/2026-12-29-entitlement-scheduler.md. Reservation 11070 @ idx 14470 / when 1795495011070, given by the release
-- coordinator, PROVISIONAL. Goes in before 11080 (board dea9ee30, the scheduler), whose runs these rows record.
--
-- NOTHING IS SWITCHED ON. Until 11080's scheduler runs, every row written here is a manual run.
--
-- 1. leave_generation_run: how a run was started (execution_type), which employees an automatic run took (employee_group), how
--    it ended (status), when it started and finished, the hour it stands for (slot_at), the employees that failed, the reason a
--    run stopped, a summary for each leave type, and the two columns a running automatic run is held by (heartbeat_at,
--    claim_token). The row of an automatic run IS its claim: leave_generation_run_slot_uq lets one hour of one tenant and one
--    group be taken once, whatever number of workers ask.
--    employees_failed keeps its meaning of 0399, "reached, and holds no entitlement"; the screen calls it Not Granted.
--    employees_errored is new: something went wrong for the employee. The three counts never overlap.
-- 2. leave_generation_run_item.failure_reason: why one employee and leave type failed. A code, never database text: the CHECK
--    takes a short word only, so neither an error message nor a name can be stored. An automatic run writes a line for a
--    failure only.
-- 3. leave_ledger.generation_run_id: the run that wrote the row, for both kinds of run from now on. Nullable, no default, no
--    backfill. No foreign key: a manual run's record is written after its leave (0399, the ledger comes first), and a key would
--    be checked on every insert of the busiest leave table.
--
-- THE BUSY TABLE. The index covers only rows with a run and may not block writes while it is built:
-- online_migration.index_or_defer (2103) builds it here under 8 MB; otherwise it is recorded and
-- scripts/post-migrate-online.ts builds it CONCURRENTLY before the new version starts.
--
-- Rows that exist now read as Manual and Completed, with their counts unchanged. The defaults are constants, so no table is
-- rewritten. The CHECKs read leave_generation_run once (tens of rows for each tenant).
-- Row security, grants and the delete rule (0399, 0400, 10650) are on the tables and cover the new columns. No policy, function
-- or trigger changes. Writers reviewed: core/leave-generation.ts (inserts), core/leave-cohort-worker.ts (a failed manual run),
-- core/leave-entitlement-scheduler.ts (its own runs).
-- The previous build names none of the columns: its runs are stored as Manual and Completed, its ledger rows without a run.
-- Applies as the restricted owner. Rollback: leave the columns; to remove them, drop the two indexes, the constraints and them.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_generation_run
  ADD COLUMN execution_type text NOT NULL DEFAULT 'manual',
  ADD COLUMN employee_group text,
  ADD COLUMN status text NOT NULL DEFAULT 'completed',
  ADD COLUMN slot_at timestamptz,
  ADD COLUMN started_at timestamptz,
  ADD COLUMN finished_at timestamptz,
  ADD COLUMN employees_errored integer NOT NULL DEFAULT 0,
  ADD COLUMN failure_reason text,
  ADD COLUMN summary jsonb,
  ADD COLUMN heartbeat_at timestamptz,
  ADD COLUMN claim_token uuid;
--> statement-breakpoint
ALTER TABLE public.leave_generation_run
  ADD CONSTRAINT leave_generation_run_execution_check CHECK (execution_type IN ('manual', 'scheduler')
    AND (execution_type = 'scheduler') = (slot_at IS NOT NULL) AND (execution_type = 'scheduler') = (employee_group IS NOT NULL)
    AND (employee_group IS NULL OR employee_group IN ('existing', 'new_joiner'))),
  ADD CONSTRAINT leave_generation_run_status_check CHECK (status IN ('completed', 'partial', 'failed')
    OR (status = 'running' AND execution_type = 'scheduler' AND claim_token IS NOT NULL AND heartbeat_at IS NOT NULL)),
  ADD CONSTRAINT leave_generation_run_errored_check CHECK (employees_errored >= 0),
  ADD CONSTRAINT leave_generation_run_failure_check CHECK (failure_reason ~ '^[a-z_]{1,40}$'),
  ADD CONSTRAINT leave_generation_run_summary_check CHECK (jsonb_typeof(summary) = 'object');
--> statement-breakpoint
CREATE UNIQUE INDEX leave_generation_run_slot_uq ON public.leave_generation_run (tenant_id, slot_at, employee_group)
  WHERE execution_type = 'scheduler';
--> statement-breakpoint
COMMENT ON COLUMN public.leave_generation_run.employees_failed IS 'Reached by the run and holds no entitlement: Not Granted on the screen. An employee something went wrong for is in employees_errored.';
--> statement-breakpoint
COMMENT ON COLUMN public.leave_generation_run.employees_errored IS 'Something went wrong for the employee: Failed on the screen. Never counted in employees_passed or employees_failed as well.';
--> statement-breakpoint
ALTER TABLE public.leave_generation_run_item ADD COLUMN failure_reason text;
--> statement-breakpoint
ALTER TABLE public.leave_generation_run_item
  ADD CONSTRAINT leave_generation_run_item_failure_check CHECK (failure_reason ~ '^[a-z_]{1,40}$') NOT VALID;
--> statement-breakpoint
ALTER TABLE public.leave_generation_run_item VALIDATE CONSTRAINT leave_generation_run_item_failure_check;
--> statement-breakpoint
ALTER TABLE public.leave_ledger ADD COLUMN generation_run_id uuid;
--> statement-breakpoint
COMMENT ON COLUMN public.leave_ledger.generation_run_id IS 'The leave_generation_run that wrote this row, manual or automatic. NULL for every other writer and for every row before migration 11070.';
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.leave_ledger', 'leave_ledger_generation_run_idx',
 $d$ON public.leave_ledger (tenant_id, generation_run_id, employment_id) WHERE generation_run_id IS NOT NULL$d$);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
