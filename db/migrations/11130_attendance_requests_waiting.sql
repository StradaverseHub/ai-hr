-- 11130: the attendance requests still waiting for a decision: an index of them, and the visible people asked for once
-- (board 1d8bcf8e).
--
-- Attendance > Approve On Behalf reads every waiting request of the companies a person may decide in, and the decided ones stay in
-- the same table for good.
--
-- 1. THE INDEX. Nothing indexed "still waiting", so the page read every request the account ever had, and the read rules of
-- attendance_workflow_request were asked of each of them: 2.7 s for 2,000 waiting among 22,000, against 0.7 s with this index. It holds
-- only the requests with a level left, so it stays as small as the work that is open. A decision that ends a request moves
-- current_stage to the number of levels, and the request leaves the index. The table can be large, and the index may not block writes
-- while it is built: online_migration.index_or_defer (2103) builds it here under 8 MB; otherwise it is recorded and
-- scripts/post-migrate-online.ts builds it CONCURRENTLY before the new version starts.
--
-- 2. THE READ RULES. PostgreSQL joins the permissive rules of a table with OR and asks them in reverse order of their names. On both
-- tables the first to be asked is app.attendance_workflow_v3_read(request), a function of its own for every row, although for nearly
-- every row the rule on the visible people says yes too, from one list made once for the statement. zz_attendance_visible_first is that
-- same rule again under a name that is asked first. IT LETS NOBODY READ ANYTHING NEW: its condition is the one attendance_correction_rls
-- and attendance_workflow_request_read already have, with a condition more. It speaks only in a transaction that says it reads many
-- requests (app.attendance_visible_first = 'on', the way app.bank_import_point_read works since 0691): making the list costs more than
-- the function for one request, so a read of one request keeps its order. Whoever sets it without need only reads slower.
--
-- No rows, grants or functions change, and the previous build never sets it. The lock wait is bounded, so a busy table fails the
-- migration instead of queueing writers behind it.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.attendance_workflow_request', 'attendance_workflow_request_waiting_idx',
 $d$ON public.attendance_workflow_request (tenant_id, company_id) WHERE current_stage < jsonb_array_length(stages)$d$);
--> statement-breakpoint
CREATE POLICY zz_attendance_visible_first ON public.attendance_workflow_request FOR SELECT TO ai_hr_app
 USING ((SELECT coalesce(current_setting('app.attendance_visible_first', true), '') = 'on')
  AND tenant_id = app.current_tenant_id() AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY zz_attendance_visible_first ON public.attendance_correction FOR SELECT TO ai_hr_app
 USING ((SELECT coalesce(current_setting('app.attendance_visible_first', true), '') = 'on')
  AND tenant_id = app.current_tenant_id() AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
