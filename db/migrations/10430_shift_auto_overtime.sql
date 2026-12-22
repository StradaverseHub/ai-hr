-- 10430 — Shift: Auto Pre-Planned Overtime (board cd72cebb, Stage 2; owner decisions D3–D5 of 22 December 2026).
--
-- A shift may say "everyone on this shift is planned for overtime from this time to that time". A background job then files
-- one ordinary Self Overtime plan per employee and working day for the next 14 days. The plan goes through the employee's
-- own approval workflow and pays nothing by itself: clocking and the existing overtime rules decide.
--
--  1. shift_auto_overtime: the setting, append-only. Each save adds a revision with the date it applies from. The setting
--     on a date is the highest revision that has started by then, so the last saved change wins from its start date onwards
--     and what applied on an earlier date can always be read back. Off is a revision too (enabled = false, no times).
--     An end earlier than the start is the next day; equal times are refused. saved_by_user_id is the administrator under
--     whose current authority the job runs (no foreign key: the record must outlive the account).
--  2. attendance_correction.auto_preplanned_shift_id: the shift whose setting made the plan; NULL = filed by a person (every
--     existing row). No foreign key: a decided plan outlives a deleted shift. Written at insert only: no writer
--     changes it later, and the 0592 guard refuses a change on an application with participant routing. A CHECK keeps it on overtime-only plans, and a partial unique index allows one auto plan per
--     employee and date that is not cancelled, so two overlapping runs can never file a second one. The index covers auto
--     rows only: no plan or correction filed by a person is constrained by it. Its predicate names the three live statuses:
--     'cancelled' was added to the type by 0424, and a value cannot be used in the transaction that adds it (a new
--     installation applies every migration in one).
--  3. attendance_correction_one_pending_uq (0146: one waiting request per employee and date) now covers what a person files. An
--     auto plan nobody has decided is not the employee's request, so it may wait beside their clock correction for the same
--     date. attendance_correction_one_pending_ot_uq keeps the part that must hold for every row: never two waiting requests
--     for overtime on one date, whoever filed them. Every existing row satisfies both, because the old index covered all of
--     them. The recreated index keeps its name: the service reads it from the refusal.
--  4. One bulk_job_kind row for the job (tenant_queue: one runs at a time per customer, a later save is always admitted).
--  5. shift_auto_overtime_run: what each finished run did, append-only. A bulk job is visible to the person it runs as only;
--     the shift page shows the last run to every administrator who may save the setting. causes holds short hashes of the
--     problems the run found, so the next run can tell whether it has anything new to tell HR. No employee data beyond the
--     first few employee codes and dates in result. job_id names the bulk job and shift_id the shift of a run that covered one
--     shift only; no foreign keys: the record outlives both.
--
-- Access: row security enabled (not forced, as shift_ot_window's siblings). The setting is read by an administrator and
-- inserted by a group-wide administrator, because a shift is shared by every company of the customer. A run covers employees
-- of every company, so it is read and inserted by a group-wide administrator only. No UPDATE and no DELETE grant on either.
--
-- Two new tables, one nullable column without a backfill, one CHECK, its indexes, policies and grants, one kind row, and one
-- existing index recreated with a narrower predicate. No existing policy, function, trigger or row changes. Applies as the restricted owner. Carries no deployment authority.
-- Locks: attendance_correction is held ACCESS EXCLUSIVE from the ADD COLUMN until the batch commits, for the validation scan
-- of a column that is NULL on every row and three partial indexes over the waiting rows; lock_timeout keeps a busy table from queueing.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE public.shift_auto_overtime (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  shift_id uuid NOT NULL REFERENCES public.shift(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  effective_from date NOT NULL,
  enabled boolean NOT NULL,
  start_time time,
  end_time time,
  saved_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shift_auto_overtime_revision_positive CHECK (revision > 0),
  CONSTRAINT shift_auto_overtime_times CHECK (
    (enabled AND start_time IS NOT NULL AND end_time IS NOT NULL AND start_time <> end_time)
    OR (NOT enabled AND start_time IS NULL AND end_time IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX shift_auto_overtime_revision_uq ON public.shift_auto_overtime (tenant_id, shift_id, revision);
--> statement-breakpoint
REVOKE ALL ON public.shift_auto_overtime FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.shift_auto_overtime TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.shift_auto_overtime ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY shift_auto_overtime_read ON public.shift_auto_overtime FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY shift_auto_overtime_insert ON public.shift_auto_overtime FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()));
--> statement-breakpoint
CREATE TABLE public.shift_auto_overtime_run (
  job_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  shift_id uuid,
  trigger text NOT NULL,
  completed boolean NOT NULL,
  result jsonb,
  causes text[] NOT NULL DEFAULT '{}',
  finished_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shift_auto_overtime_run_trigger CHECK (trigger IN ('setting','nightly','rules')),
  CONSTRAINT shift_auto_overtime_run_result CHECK (completed = (result IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX shift_auto_overtime_run_latest_idx ON public.shift_auto_overtime_run (tenant_id, finished_at DESC);
--> statement-breakpoint
REVOKE ALL ON public.shift_auto_overtime_run FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.shift_auto_overtime_run TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.shift_auto_overtime_run ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY shift_auto_overtime_run_read ON public.shift_auto_overtime_run FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()));
--> statement-breakpoint
CREATE POLICY shift_auto_overtime_run_insert ON public.shift_auto_overtime_run FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()));
--> statement-breakpoint
ALTER TABLE public.attendance_correction ADD COLUMN auto_preplanned_shift_id uuid;
--> statement-breakpoint
ALTER TABLE public.attendance_correction ADD CONSTRAINT attendance_correction_auto_preplanned_ck CHECK (
  auto_preplanned_shift_id IS NULL
  OR (requested_ot_minutes IS NOT NULL AND planned_start_time IS NOT NULL AND planned_end_time IS NOT NULL
    AND proposed_check_in IS NULL AND proposed_check_out IS NULL AND clock_changes IS NULL)) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.attendance_correction VALIDATE CONSTRAINT attendance_correction_auto_preplanned_ck;
--> statement-breakpoint
CREATE UNIQUE INDEX attendance_correction_auto_preplanned_uq ON public.attendance_correction (tenant_id, employment_id, attendance_date)
 WHERE auto_preplanned_shift_id IS NOT NULL AND status IN ('pending','approved','rejected');
--> statement-breakpoint
DROP INDEX public.attendance_correction_one_pending_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX attendance_correction_one_pending_uq ON public.attendance_correction (employment_id, attendance_date)
 WHERE status = 'pending' AND auto_preplanned_shift_id IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX attendance_correction_one_pending_ot_uq ON public.attendance_correction (employment_id, attendance_date)
 WHERE status = 'pending' AND requested_ot_minutes IS NOT NULL;
--> statement-breakpoint
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES ('auto_preplanned_overtime',null,'tenant_queue','{"trigger":"string","shiftId":"string?"}',4096,false);
