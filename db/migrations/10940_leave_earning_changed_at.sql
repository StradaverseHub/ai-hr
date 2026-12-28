-- 10940: when a leave type last changed between days given up front and days earned over the year (board 54667f1a, approved
-- plan, first part: earning methods for other leave types).
--
-- leave_type.earning_changed_at. Two questions need it, and neither can be answered from what is stored today:
--
--  1. Did HR choose this? Before this release only Annual Leave could earn its days over the year. Another leave type may still
--     store Monthly Accrual from before that rule: reported, never credited. NULL says so. Such a type stays as it is until HR
--     chooses a method on the Earning Method card; no run starts to credit it because the rule changed.
--  2. Which days were given before the change? They count towards the new method. They are not taken back and not given again
--     (lib/leave-earning.ts daysGivenBeforeEarning).
--
-- NO BACKFILL, and no data script. NULL, which is every row that exists when this runs, means "no change recorded". Annual Leave
-- never reads the column. No leave type's method changes and nobody's days move.
--
-- One small table (tens of rows per account). ADD COLUMN without a default takes the ACCESS EXCLUSIVE lock for the catalogue
-- change only and does not rewrite the table; lock_timeout bounds the wait. No grant (leave_type is granted to ai_hr_app as a
-- table), policy, function, trigger or index changes. leave_type_rule_version (10030) compares whole rows; the column is written
-- only together with the earning method or when HR puts a stored method into use, each a change of the rules.
-- Applies as the restricted owner.
--
-- Previous build: never names the column. It keeps crediting Annual Leave only, so a type set to earn after this release is not
-- credited while it runs. Rollback: drop the column; set such types back to Full Entitlement first.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_type ADD COLUMN earning_changed_at timestamptz;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
