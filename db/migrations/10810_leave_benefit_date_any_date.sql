-- 10810 — 52307561: the leave benefit date may be any date, for every current employee.
--
-- A row of employment_leave_benefit_date (10700) may now say nothing about a Job Grade before it. benefit_on may be before the
-- grade started or before the employee joined, so the CHECK that refused it goes. kept_grade_id is null when no earlier Job
-- Grade's tables can be kept for the date: one Job Grade since joining, no Job Grade, an earlier one never recorded, or a date
-- on or before the day the employee joined. grade_id is null when the employee has no Job Grade. grade_id without kept_grade_id
-- is allowed; kept_grade_id without grade_id is not.
--
-- A ROW WITHOUT kept_grade_id CHANGES NOBODY'S LEAVE. It is the box HR ticked and the date they typed, and every reader that
-- works leave out asks for kept_grade_id is not null (core/leave-benefit-date-row.ts, core/own-leave-inputs.ts,
-- core/entitlement-coverage.ts, core/leave-benefit-date-reached.ts).
--
-- Every existing row has both grades and a date on or after the start of the grade, so it satisfies the new CHECK and keeps its
-- meaning. No row, policy, grant, index or function changes and there is no backfill. The table holds at most a few rows per
-- employee, so the CHECK is validated here; lock_timeout bounds the wait for it. Applies as the restricted owner. Carries no
-- deployment authority.
--
-- Rollback: the previous web code saves only rows with both grades, and works from the existing rows as before. It does not know a
-- row without kept_grade_id: until benefit_on it would look for the tables of no Job Grade. End such live rows first
-- (ended_kind 'unticked'), then go back.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.employment_leave_benefit_date
  DROP CONSTRAINT employment_leave_benefit_date_not_before_grade,
  ALTER COLUMN grade_id DROP NOT NULL,
  ALTER COLUMN kept_grade_id DROP NOT NULL,
  ADD CONSTRAINT employment_leave_benefit_date_kept_has_grade CHECK (grade_id IS NOT NULL OR kept_grade_id IS NULL);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
