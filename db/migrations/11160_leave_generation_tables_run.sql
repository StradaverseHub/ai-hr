-- 11160: a Generate Entitlement run for the employees in the entitlement tables, and why a leave type gave somebody nothing (board
-- 470dbc9d, revision 2). docs/adr/2026-11-10-leave-family-bulk-jobs.md. Reservation 11160 @ idx 14560 / when 1795495011160, given
-- by the release coordinator, PROVISIONAL. Needs 11070 and none of its neighbours.
--
-- 1. leave_generation_run.target_mode takes one more value, 'tables': the run was made for everybody the entitlement tables of its
--    leave types hold. The employees are worked out by the server when the run starts; the row keeps no filter and no list for it.
--    'criteria' and 'individual' keep their meaning, and no row is changed.
-- 2. leave_generation_run_item.reason_detail: what stands behind the outcome 'no_entitlement', which is one word for several
--    causes: no entitlement table holds the employee, the table starts at more years of service, or the table gives 0 days. Filled
--    in by the run, never afterwards. NULL on every line that exists now and on every other outcome: such a line keeps its
--    general sentence. It names a table, by id and name, and numbers of years; no employee.
--
-- The column has no default, so no line is rewritten. Its CHECK is added NOT VALID and then validated, as 11070 did for its own: the
-- lines are read once, every value NULL. The CHECK of leave_generation_run is read once too (tens of rows for each tenant). The two
-- tables are held until the migration ends; only a run being recorded writes them.
-- Row security, grants and the delete rule (0399, 0400, 10650) are on the two tables and cover the column. No policy, function,
-- trigger or index changes. Writers reviewed: core/leave-generation.ts, core/leave-cohort-worker.ts (a run that failed) and
-- core/leave-entitlement-scheduler.ts, which writes 'criteria' as before.
-- The previous build does not name the column, and reads a run made for the tables as one made by filters.
-- Applies as the restricted owner. Rollback: leave both; to remove them, no row may hold 'tables' any more.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_generation_run
  DROP CONSTRAINT leave_generation_run_mode_check,
  ADD CONSTRAINT leave_generation_run_mode_check CHECK (target_mode IN ('criteria', 'individual', 'tables'));
--> statement-breakpoint
ALTER TABLE public.leave_generation_run_item ADD COLUMN reason_detail jsonb;
--> statement-breakpoint
ALTER TABLE public.leave_generation_run_item
  ADD CONSTRAINT leave_generation_run_item_detail_check CHECK (jsonb_typeof(reason_detail) = 'object') NOT VALID;
--> statement-breakpoint
ALTER TABLE public.leave_generation_run_item VALIDATE CONSTRAINT leave_generation_run_item_detail_check;
--> statement-breakpoint
COMMENT ON COLUMN public.leave_generation_run_item.reason_detail IS 'What stands behind the outcome no_entitlement, as the run worked it out: its kind, the day, and the entitlement table. NULL for every other outcome and for every line before migration 11160.';
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
