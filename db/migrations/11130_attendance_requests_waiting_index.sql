-- 11130: the attendance requests still waiting for a decision, by company (board 1d8bcf8e).
--
-- Attendance > Approve On Behalf reads every waiting request of the companies a person may decide in, and the decided ones stay in
-- the same table for good. Nothing indexed "still waiting", so the page read every request the account ever had, and the read rules of
-- attendance_workflow_request were asked of each of them: 2.7 s for 2,000 waiting among 22,000, against 0.7 s with this index. It holds
-- only the requests with a level left, so it stays as small as the work that is open. A decision that ends a request moves
-- current_stage to the number of levels, and the request leaves the index.
-- An index only: no rows, policies, grants or functions change. The table can be large, and the index may not block writes while it is
-- built: online_migration.index_or_defer (2103) builds it here under 8 MB; otherwise it is recorded and scripts/post-migrate-online.ts
-- builds it CONCURRENTLY before the new version starts. The lock wait is bounded so a busy table fails the migration instead of
-- queueing writers behind it.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.attendance_workflow_request', 'attendance_workflow_request_waiting_idx',
 $d$ON public.attendance_workflow_request (tenant_id, company_id) WHERE current_stage < jsonb_array_length(stages)$d$);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
