-- 10410 — Leave: a half day on both ends of a multi-day leave (board b19e17cd, revision 2).
-- 10300 let a multi-day full-day application carry one half day: 'first' = the afternoon off on start_date, 'last' = the
-- morning off on end_date. This admits a third value, 'both' = the two together, so one application can run from an
-- afternoon to a morning. Only the value CHECK is widened; the column, its NULL default, the full-day CHECK
-- (leave_request_half_day_edge_full_day_check, 10300) and every stored row stay as they are.
-- No data, grant, policy, function, trigger or index changes: no SQL function or policy reads the column.
-- Writers reviewed before the constraint: requestLeave and editLeaveRequest set the column (multi-day full-day only);
-- the partial-cancellation split writes the value of each remaining piece. The Emergency Leave decomposition, the leave
-- history import and the employee import revert never write it (NULL). The new list contains every value the old one
-- allowed, so a server still running the previous code keeps writing valid rows.
-- Locks: the old CHECK is dropped and the wider one added in ONE statement, so there is no moment, even inside this
-- transaction, when the column takes any value. That statement takes ACCESS EXCLUSIVE on leave_request without a scan
-- (NOT VALID). VALIDATE CONSTRAINT then reads the table once; it needs only SHARE UPDATE EXCLUSIVE, but Drizzle applies
-- the batch in one transaction (deploy/DEPLOY.md), so the first lock is held until the batch commits and the window
-- lasts as long as that one scan. lock_timeout keeps a busy table from queueing behind it.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_request
  DROP CONSTRAINT leave_request_half_day_edge_check,
  ADD CONSTRAINT leave_request_half_day_edge_check
    CHECK (half_day_edge IS NULL OR half_day_edge IN ('first', 'last', 'both')) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.leave_request VALIDATE CONSTRAINT leave_request_half_day_edge_check;
