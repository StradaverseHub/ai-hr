-- 10300 — Leave: a half day on the first or last day of a multi-day leave (board b19e17cd, stage 1).
-- A full-day application over more than one date may carry one half day on its edge: 'first' = the afternoon off on
-- start_date, 'last' = the morning off on end_date (owner decision D1, 21 December 2026: fixed sides). The row stays
-- duration_type 'full_day' and `days` (ADR-0048, the deduction source of truth) already counts the edge date as 0.5.
-- Additive: one nullable column and two CHECK constraints. Every existing row is NULL, so both constraints hold on the
-- day they are added and no row changes. No grant (leave_request is already granted to ai_hr_app with no column-level
-- grants; a new column inherits the table grant), policy, function, trigger or index changes.
-- Writers reviewed before the constraints: requestLeave and editLeaveRequest set the column (multi-day full-day only);
-- the partial-cancellation split keeps it on the segment that still holds the edge date, which may be a single date,
-- hence start_date <= end_date rather than <; the Emergency Leave decomposition, the leave history import and the
-- employee import revert never write it (NULL).
-- Locks: both CHECKs are added NOT VALID (no scan, a brief lock while the catalog changes) and then validated with
-- VALIDATE CONSTRAINT, which scans under SHARE UPDATE EXCLUSIVE, as 8910_overtime_line_quantity does. Note that the
-- ADD COLUMN's ACCESS EXCLUSIVE lock is held until the migration batch commits (Drizzle applies the batch in one
-- transaction, deploy/DEPLOY.md), so the window stays as short as the validation scan of a column that is NULL on
-- every row; lock_timeout keeps a busy table from queueing behind it.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_request ADD COLUMN half_day_edge text;
--> statement-breakpoint
ALTER TABLE public.leave_request ADD CONSTRAINT leave_request_half_day_edge_check
  CHECK (half_day_edge IS NULL OR half_day_edge IN ('first', 'last')) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.leave_request ADD CONSTRAINT leave_request_half_day_edge_full_day_check
  CHECK (half_day_edge IS NULL OR (duration_type = 'full_day' AND start_date <= end_date)) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.leave_request VALIDATE CONSTRAINT leave_request_half_day_edge_check;
--> statement-breakpoint
ALTER TABLE public.leave_request VALIDATE CONSTRAINT leave_request_half_day_edge_full_day_check;
