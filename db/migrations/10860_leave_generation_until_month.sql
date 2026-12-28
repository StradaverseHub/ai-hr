-- 10860: Generate Entitlement Until Month (board 790f6fbc, plan revision 1).
--
-- What a run of Generate Entitlement was asked, and what it added to each employee's earned leave:
--  1. leave_generation_run.until_month: the month (1 to 12, of the run's leave year) that Monthly Accrual leave types were
--     generated until. NULL = the run used no month, which is every run that exists when this runs.
--  2. leave_generation_run_item.earning_method and earned_days: the leave type's earning method when the run was made, and the
--     earned days the run added to that employee. NULL = not recorded, which is every line that exists when this runs.
--  3. The leave_generation job may carry untilMonth and untilYear (two optional keys of the kind's input shape, as 10680 added
--     historicalRecords). A job queued before this carries neither and is read exactly as before.
--
-- NO BACKFILL and no default: an older run says nothing about a month, because nobody recorded one.
--
-- Records only. No engine reads either table, so no balance, entitlement or accrual changes.
-- Writers reviewed: completeLeaveGeneration (core/leave-generation.ts) is the only one that inserts, and nothing updates them;
-- app.admin_delete rules of 10650 name whole rows, not columns. The CHECK is on a new, all-NULL column, so it is validated here.
-- lock_timeout bounds the wait for the tables. No grant changes (a new column inherits the table grant); no policy, function,
-- trigger or index. Applies as the restricted owner.
--
-- Rollback: the previous web and worker code ignore the columns and send neither key. To remove them, drop the constraint and
-- the columns, and take the two keys out of the input shape once no such job is open.

SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_generation_run ADD COLUMN until_month integer;
--> statement-breakpoint
ALTER TABLE public.leave_generation_run ADD CONSTRAINT leave_generation_run_until_month_check CHECK (until_month BETWEEN 1 AND 12);
--> statement-breakpoint
ALTER TABLE public.leave_generation_run_item ADD COLUMN earning_method text, ADD COLUMN earned_days numeric(6,2);
--> statement-breakpoint
UPDATE public.bulk_job_kind SET input_shape = input_shape || '{"untilMonth":"number?","untilYear":"number?"}'::jsonb WHERE kind = 'leave_generation';
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
