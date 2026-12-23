-- 10470 — Shift: the overtime time windows stop applying from a date HR chooses (board cd72cebb, Stage 1; owner decision D2 of
-- 22 December 2026). Runs after 10460.
--
-- A shift's Overtime Schedule (shift_ot_window, 0418) decides which clocked minutes of a working day count as overtime. It is
-- retired shift by shift, from a future date, and only through a check of what that would have changed.
--
--  1. shift_ot_window.retired_from: the first date on which the window no longer applies; NULL (every existing row) = it applies
--     to every date, exactly as today. The rows stay as history. A trigger lets the date be set once, by a group-wide HR
--     administrator, on a future date, when no check of the shift is running and the latest finished one leaves nothing
--     without a reason (a difference, or a company about which the check says little: fewer than three closed months, or not one
--     day compared); after that the row can be neither changed nor removed (a shift nobody ever used can still be deleted, and
--     takes its rows with it).
--  2. The check: shift_ot_window_comparison (one stored report of one shift, there from the moment it is started, so that every
--     administrator's check is seen by the others), _company (a company's closed months and its employees on the shift), _line
--     (an employee's closed month: overtime minutes as recorded for pay and as they would be without the windows, and the days
--     that could not be compared), _acceptance (an employee's difference accepted with a reason) and _company_acceptance (a
--     company about which the check says little accepted with a reason). A background job writes the report and nothing else, and
--     the statement that ends that job without a result, or removes it, marks the report stopped (trigger on bulk_job, for this
--     kind only): a report never counts as running after its job is over, whether or not a worker is there to say so.
--  3. The two bundled own-schedule reads (5082, 5083) also return the date. Each body is the applied one with that one field
--     added; the migration stops if the installed body is not the reviewed one.
--  4. One bulk_job_kind row for the check (tenant_queue: one runs at a time per customer).
--
-- Access: a shift is shared by every company of the customer, so the report is read and written by a group-wide HR administrator
-- only, as themselves and never by an AI agent. Row security on, not forced (as shift_ot_window and shift_auto_overtime).
--
-- Additive: one nullable column without a default or backfill, five new tables, three trigger functions, one kind row. The
-- application of the previous release keeps working: it ignores the date and can still save windows that have none. No foreign
-- key to shift, company or employment: a stored report must not block a delete elsewhere (as 10330). Applies as the restricted owner.
-- Carries no deployment authority.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
DO $source_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.home_own_clock_day(uuid,date,date)'::regprocedure) IS DISTINCT FROM '9395ed063482a7f8ca393ee01dc0497ebf4e30f72e4f18412c28ada492ddc050' THEN
  RAISE EXCEPTION 'app.home_own_clock_day is not the 5082 body';END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.home_own_schedule_range(uuid,date,date)'::regprocedure) IS DISTINCT FROM 'ff27abddc1cbb9af1456cde1ba1ddca5761fd36018c690cd383c69c7b47efc4d' THEN
  RAISE EXCEPTION 'app.home_own_schedule_range is not the 5083 body';END IF;
END;
$source_guard$;
--> statement-breakpoint
ALTER TABLE public.shift_ot_window ADD COLUMN retired_from date;
--> statement-breakpoint
-- Started: completed_at and stopped_at are both empty. Finished: completed_at and the digest of the settings it rests on.
-- Stopped without a result: stopped_at, written by app.stop_shift_ot_window_comparison when its job ends any other way.
CREATE TABLE public.shift_ot_window_comparison (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  shift_id uuid NOT NULL,
  bulk_job_id uuid NOT NULL,
  settings_digest text,
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  stopped_at timestamptz,
  CONSTRAINT shift_ot_window_comparison_identity_uq UNIQUE (id, tenant_id),
  CONSTRAINT shift_ot_window_comparison_job_uq UNIQUE (bulk_job_id),
  CONSTRAINT shift_ot_window_comparison_digest_check CHECK (settings_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT shift_ot_window_comparison_state_check CHECK ((completed_at IS NULL) = (settings_digest IS NULL) AND (completed_at IS NULL OR stopped_at IS NULL))
);
--> statement-breakpoint
CREATE INDEX shift_ot_window_comparison_shift_idx ON public.shift_ot_window_comparison (tenant_id, shift_id, created_at DESC);
--> statement-breakpoint
-- One company: `months`, its last closed payroll months ("YYYY-MM", newest first, at most three), and `people`, its employees who
-- were or can be on the shift. `short_history`: it has such employees and fewer than three closed months to compare, so an
-- equal result says little about it and retiring the windows waits for a reason. The same holds for a company with such employees
-- and no line that compared a day (asked from the lines, which are written after this row).
CREATE TABLE public.shift_ot_window_comparison_company (
  comparison_id uuid NOT NULL,
  company_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  months jsonb NOT NULL,
  people integer NOT NULL,
  short_history boolean NOT NULL GENERATED ALWAYS AS (people > 0 AND jsonb_array_length(months) < 3) STORED,
  PRIMARY KEY (comparison_id, company_id),
  CONSTRAINT shift_ot_window_comparison_company_report_fk FOREIGN KEY (comparison_id, tenant_id)
   REFERENCES public.shift_ot_window_comparison (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT shift_ot_window_comparison_company_people_check CHECK (people >= 0),
  CONSTRAINT shift_ot_window_comparison_company_months_check CHECK (jsonb_typeof(months) = 'array' AND jsonb_array_length(months) <= 3
   AND octet_length(months::text) <= 64)
);
--> statement-breakpoint
-- One employee's closed month in one company. `days` lists the dates that differ and the dates that could not be compared, each
-- with why; a day that could not be compared is not in days_compared. `differs` is what retiring the windows waits for.
CREATE TABLE public.shift_ot_window_comparison_line (
  comparison_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  company_id uuid NOT NULL,
  month date NOT NULL,
  tenant_id uuid NOT NULL,
  recorded_minutes integer NOT NULL,
  proposed_minutes integer NOT NULL,
  days_compared integer NOT NULL,
  days_differing integer NOT NULL,
  days_not_compared integer NOT NULL,
  days jsonb NOT NULL,
  differs boolean NOT NULL GENERATED ALWAYS AS (recorded_minutes <> proposed_minutes OR days_differing > 0) STORED,
  PRIMARY KEY (comparison_id, employment_id, company_id, month),
  CONSTRAINT shift_ot_window_comparison_line_report_fk FOREIGN KEY (comparison_id, tenant_id)
   REFERENCES public.shift_ot_window_comparison (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT shift_ot_window_comparison_line_company_fk FOREIGN KEY (comparison_id, company_id)
   REFERENCES public.shift_ot_window_comparison_company (comparison_id, company_id) ON DELETE CASCADE,
  CONSTRAINT shift_ot_window_comparison_line_counts_check CHECK (recorded_minutes >= 0 AND proposed_minutes >= 0
   AND days_compared >= 0 AND days_not_compared >= 0 AND days_compared + days_not_compared > 0 AND days_differing BETWEEN 0 AND days_compared
   AND (days_compared > 0 OR recorded_minutes + proposed_minutes = 0)),
  CONSTRAINT shift_ot_window_comparison_line_days_check CHECK (jsonb_typeof(days) = 'array' AND jsonb_array_length(days) = days_differing + days_not_compared)
);
--> statement-breakpoint
CREATE TABLE public.shift_ot_window_comparison_acceptance (
  comparison_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  reason text NOT NULL,
  accepted_by_user_id uuid NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comparison_id, employment_id),
  CONSTRAINT shift_ot_window_comparison_acceptance_report_fk FOREIGN KEY (comparison_id, tenant_id)
   REFERENCES public.shift_ot_window_comparison (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT shift_ot_window_comparison_acceptance_reason_check CHECK (length(btrim(reason)) BETWEEN 1 AND 500)
);
--> statement-breakpoint
CREATE TABLE public.shift_ot_window_comparison_company_acceptance (
  comparison_id uuid NOT NULL,
  company_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  reason text NOT NULL,
  accepted_by_user_id uuid NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comparison_id, company_id),
  CONSTRAINT shift_ot_window_comparison_company_acceptance_report_fk FOREIGN KEY (comparison_id, tenant_id)
   REFERENCES public.shift_ot_window_comparison (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT shift_ot_window_comparison_company_acceptance_reason_check CHECK (length(btrim(reason)) BETWEEN 1 AND 500)
);
--> statement-breakpoint
REVOKE ALL ON public.shift_ot_window_comparison, public.shift_ot_window_comparison_company, public.shift_ot_window_comparison_line,
 public.shift_ot_window_comparison_acceptance, public.shift_ot_window_comparison_company_acceptance FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.shift_ot_window_comparison, public.shift_ot_window_comparison_company, public.shift_ot_window_comparison_line,
 public.shift_ot_window_comparison_acceptance, public.shift_ot_window_comparison_company_acceptance TO ai_hr_app;
--> statement-breakpoint
GRANT UPDATE (completed_at, settings_digest) ON public.shift_ot_window_comparison TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.shift_ot_window_comparison ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.shift_ot_window_comparison_company ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.shift_ot_window_comparison_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.shift_ot_window_comparison_acceptance ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.shift_ot_window_comparison_company_acceptance ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_read ON public.shift_ot_window_comparison FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()));
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_insert ON public.shift_ot_window_comparison FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND (SELECT app.current_agent_principal()) IS NULL
  AND created_by_user_id = (SELECT app.current_user_id()) AND completed_at IS NULL AND stopped_at IS NULL);
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_complete ON public.shift_ot_window_comparison FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND created_by_user_id = (SELECT app.current_user_id()) AND completed_at IS NULL
  AND stopped_at IS NULL)
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND completed_at IS NOT NULL);
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_company_read ON public.shift_ot_window_comparison_company FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()));
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_company_insert ON public.shift_ot_window_comparison_company FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND (SELECT app.current_agent_principal()) IS NULL);
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_line_read ON public.shift_ot_window_comparison_line FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()));
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_line_insert ON public.shift_ot_window_comparison_line FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND (SELECT app.current_agent_principal()) IS NULL);
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_acceptance_read ON public.shift_ot_window_comparison_acceptance FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()));
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_acceptance_insert ON public.shift_ot_window_comparison_acceptance FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND (SELECT app.current_agent_principal()) IS NULL
  AND accepted_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_company_acceptance_read ON public.shift_ot_window_comparison_company_acceptance FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()));
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_company_acceptance_insert ON public.shift_ot_window_comparison_company_acceptance FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND (SELECT app.current_agent_principal()) IS NULL
  AND accepted_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
-- A finished report keeps its figures; only a difference, or a company with fewer than three closed months or without a compared day,
-- of a finished report can be accepted. Asked once for all the rows a statement adds, never once per row; one wrong row refuses the whole statement.
CREATE FUNCTION app.guard_shift_ot_window_comparison_rows() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE outside boolean;refused boolean;
BEGIN
 IF TG_TABLE_NAME='shift_ot_window_comparison_acceptance' THEN
  SELECT bool_or(r.id IS NULL),bool_or(r.completed_at IS NULL OR l.employment_id IS NULL) INTO outside,refused FROM added a
   LEFT JOIN public.shift_ot_window_comparison r ON r.id=a.comparison_id AND r.tenant_id=a.tenant_id
   LEFT JOIN public.shift_ot_window_comparison_line l ON l.comparison_id=a.comparison_id AND l.employment_id=a.employment_id AND l.differs;
 ELSIF TG_TABLE_NAME='shift_ot_window_comparison_company_acceptance' THEN
  SELECT bool_or(r.id IS NULL),bool_or(r.completed_at IS NULL OR c.company_id IS NULL) INTO outside,refused FROM added a
   LEFT JOIN public.shift_ot_window_comparison r ON r.id=a.comparison_id AND r.tenant_id=a.tenant_id
   LEFT JOIN public.shift_ot_window_comparison_company c ON c.comparison_id=a.comparison_id AND c.company_id=a.company_id AND c.people>0
    AND (c.short_history OR NOT EXISTS(SELECT 1 FROM public.shift_ot_window_comparison_line l WHERE l.comparison_id=c.comparison_id AND l.company_id=c.company_id AND l.days_compared>0));
 ELSE
  SELECT bool_or(r.id IS NULL),bool_or(r.completed_at IS NOT NULL OR r.stopped_at IS NOT NULL OR r.created_by_user_id IS DISTINCT FROM (SELECT app.current_user_id()))
   INTO outside,refused FROM added a LEFT JOIN public.shift_ot_window_comparison r ON r.id=a.comparison_id AND r.tenant_id=a.tenant_id;
 END IF;
 IF outside THEN RAISE EXCEPTION 'The check is outside your administrator scope' USING ERRCODE='42501';END IF;
 IF refused AND TG_TABLE_NAME='shift_ot_window_comparison_acceptance' THEN
  RAISE EXCEPTION 'Accept a difference of a finished check' USING ERRCODE='23514';END IF;
 IF refused AND TG_TABLE_NAME='shift_ot_window_comparison_company_acceptance' THEN
  RAISE EXCEPTION 'Accept a company with fewer than three closed months, or without a compared day, of a finished check' USING ERRCODE='23514';END IF;
 IF refused THEN RAISE EXCEPTION 'A finished check keeps its figures' USING ERRCODE='23514';END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_shift_ot_window_comparison_rows() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER shift_ot_window_comparison_company_guard AFTER INSERT ON public.shift_ot_window_comparison_company
 REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION app.guard_shift_ot_window_comparison_rows();
--> statement-breakpoint
CREATE TRIGGER shift_ot_window_comparison_line_guard AFTER INSERT ON public.shift_ot_window_comparison_line
 REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION app.guard_shift_ot_window_comparison_rows();
--> statement-breakpoint
CREATE TRIGGER shift_ot_window_comparison_acceptance_guard AFTER INSERT ON public.shift_ot_window_comparison_acceptance
 REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION app.guard_shift_ot_window_comparison_rows();
--> statement-breakpoint
CREATE TRIGGER shift_ot_window_comparison_company_acceptance_guard AFTER INSERT ON public.shift_ot_window_comparison_company_acceptance
 REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION app.guard_shift_ot_window_comparison_rows();
--> statement-breakpoint
-- The end date itself. Whether the settings still match the check is asked by the one writer (core/shift-ot-window-retirement.ts)
-- under the same configuration locks that every shift save takes. While any administrator's check of the shift is running, what it
-- will find is not known yet, so nobody can end the windows.
CREATE FUNCTION app.guard_shift_ot_window_retirement() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE report public.shift_ot_window_comparison;
BEGIN
 IF TG_OP='DELETE' THEN
  -- Depth 1 is a direct delete; deeper is the deletion of the shift or the customer itself.
  IF OLD.retired_from IS NOT NULL AND pg_trigger_depth()=1 THEN
   RAISE EXCEPTION 'Overtime windows with an end date are kept as history' USING ERRCODE='23514';END IF;
  RETURN OLD;
 END IF;
 IF OLD.retired_from IS NOT NULL THEN
  RAISE EXCEPTION 'Overtime windows with an end date are kept as history' USING ERRCODE='23514';END IF;
 IF NEW.retired_from IS NULL THEN RETURN NEW;END IF;
 IF app.is_group_admin() IS NOT TRUE OR app.current_agent_principal() IS NOT NULL THEN
  RAISE EXCEPTION 'Only a group-wide HR administrator may end overtime windows' USING ERRCODE='42501';END IF;
 IF (to_jsonb(NEW)-'retired_from'-'updated_at') IS DISTINCT FROM (to_jsonb(OLD)-'retired_from'-'updated_at') THEN
  RAISE EXCEPTION 'Ending an overtime window changes its end date only' USING ERRCODE='23514';END IF;
 IF NEW.retired_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN
  RAISE EXCEPTION 'End overtime windows on a future date' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM public.shift_ot_window_comparison c WHERE c.tenant_id=NEW.tenant_id AND c.shift_id=NEW.shift_id AND c.completed_at IS NULL AND c.stopped_at IS NULL) THEN
  RAISE EXCEPTION 'A check of this shift is still running' USING ERRCODE='23514';END IF;
 SELECT * INTO report FROM public.shift_ot_window_comparison
  WHERE tenant_id=NEW.tenant_id AND shift_id=NEW.shift_id AND completed_at IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Check the last closed months before ending overtime windows' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM public.shift_ot_window_comparison_line l WHERE l.comparison_id=report.id AND l.differs
  AND NOT EXISTS(SELECT 1 FROM public.shift_ot_window_comparison_acceptance a WHERE a.comparison_id=l.comparison_id AND a.employment_id=l.employment_id)) THEN
  RAISE EXCEPTION 'Every difference must be zero or accepted with a reason' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM public.shift_ot_window_comparison_company c WHERE c.comparison_id=report.id AND c.people>0
  AND (c.short_history OR NOT EXISTS(SELECT 1 FROM public.shift_ot_window_comparison_line l WHERE l.comparison_id=c.comparison_id AND l.company_id=c.company_id AND l.days_compared>0))
  AND NOT EXISTS(SELECT 1 FROM public.shift_ot_window_comparison_company_acceptance a WHERE a.comparison_id=c.comparison_id AND a.company_id=c.company_id)) THEN
  RAISE EXCEPTION 'A company with fewer than three closed months, or without a compared day, must be accepted with a reason' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_shift_ot_window_retirement() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER shift_ot_window_retirement_guard BEFORE UPDATE OR DELETE ON public.shift_ot_window
 FOR EACH ROW EXECUTE FUNCTION app.guard_shift_ot_window_retirement();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.home_own_clock_day(p_employment uuid, p_today date, p_yesterday date) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $bundle$
DECLARE
 wanted_dates date[] := ARRAY[p_yesterday, p_today];
 shift_ids uuid[];
 rule_ids uuid[];
 default_rule uuid;
 punch_rows jsonb;
BEGIN
 SELECT coalesce(array_agg(DISTINCT x) FILTER (WHERE x IS NOT NULL), '{}') INTO shift_ids FROM (
  SELECT ra.shift_id AS x FROM roster_assignment ra WHERE ra.employment_id = p_employment AND ra.shift_date = ANY (wanted_dates)
  UNION ALL SELECT sa.shift_id FROM employment_shift_arrangement sa WHERE sa.employment_id = p_employment AND sa.superseded_at IS NULL
  UNION ALL SELECT e.default_shift_id FROM employment e WHERE e.id = p_employment
  UNION ALL SELECT d.shift_id FROM attendance_day_adjustment d WHERE d.employment_id = p_employment AND d.attendance_date = ANY (wanted_dates)
  UNION ALL SELECT unnest(v.allowed_shift_ids) FROM attendance_rotation v
 ) ids;
 SELECT r.id INTO default_rule FROM attendance_rule r WHERE r.is_default = true LIMIT 1;
 SELECT coalesce(array_agg(DISTINCT x) FILTER (WHERE x IS NOT NULL), '{}') INTO rule_ids FROM (
  SELECT e.attendance_rule_id AS x FROM employment e WHERE e.id = p_employment
  UNION ALL SELECT default_rule
  UNION ALL SELECT s.rule_id FROM shift s WHERE s.id = ANY (shift_ids)
  UNION ALL SELECT v.rule_id FROM attendance_rotation v
 ) ids;
 IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('attendance_clock_capture') AND attname = 'effective_at' AND NOT attisdropped) THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('attendanceId', p.attendance_id, 'id', p.id, 'direction', p.direction, 'time', p.punch_at,
   'captureId', p.clock_capture_id, 'recordedAt', coalesce(c.effective_at, c.server_recorded_at)::text) ORDER BY p.created_at, p.id), '[]'::jsonb)
  INTO punch_rows FROM attendance_punch p LEFT JOIN attendance_clock_capture c ON c.id = p.clock_capture_id
  WHERE p.voided_at IS NULL AND p.attendance_id IN (SELECT a.id FROM attendance a WHERE a.employment_id = p_employment AND a.attendance_date = ANY (wanted_dates));
 ELSE
  SELECT coalesce(jsonb_agg(jsonb_build_object('attendanceId', p.attendance_id, 'id', p.id, 'direction', p.direction, 'time', p.punch_at,
   'captureId', p.clock_capture_id, 'recordedAt', c.server_recorded_at::text) ORDER BY p.created_at, p.id), '[]'::jsonb)
  INTO punch_rows FROM attendance_punch p LEFT JOIN attendance_clock_capture c ON c.id = p.clock_capture_id
  WHERE p.voided_at IS NULL AND p.attendance_id IN (SELECT a.id FROM attendance a WHERE a.employment_id = p_employment AND a.attendance_date = ANY (wanted_dates));
 END IF;
 RETURN jsonb_build_object(
  'openDay', (SELECT a.attendance_date FROM attendance a WHERE a.employment_id = p_employment AND a.attendance_date >= p_yesterday
   AND a.check_in_at IS NOT NULL AND a.check_out_at IS NULL ORDER BY a.attendance_date DESC LIMIT 1),
  'days', (SELECT coalesce(jsonb_agg(jsonb_build_object('attendanceDate', a.attendance_date, 'id', a.id, 'checkIn', a.check_in_at,
   'checkOut', a.check_out_at, 'checkInMethod', a.check_in_method, 'trace', a.calc_trace) ORDER BY a.attendance_date, a.ctid), '[]'::jsonb)
   FROM attendance a WHERE a.employment_id = p_employment AND a.attendance_date = ANY (wanted_dates)),
  'punches', punch_rows,
  'control', (SELECT jsonb_build_object('enabled', e.geofencing_enabled, 'attendancePhotoSetting', e.attendance_photo_setting)
   FROM employment e WHERE e.id = p_employment LIMIT 1),
  'policy', (SELECT jsonb_build_object('scheduleGroupId', e.attendance_rule_id, 'lateAfter', ap.late_after, 'halfDayBefore', ap.half_day_before,
   'workStart', ap.work_start, 'workEnd', ap.work_end, 'breakMinutes', ap.break_minutes, 'workingDays', ap.working_days,
   'halfWorkingDays', ap.half_working_days)
   FROM employment e LEFT JOIN attendance_policy ap ON ap.company_id = e.company_id WHERE e.id = p_employment LIMIT 1),
  'adjustments', (SELECT coalesce(jsonb_agg(to_jsonb(d) || jsonb_build_object('updated_at', d.updated_at::text) ORDER BY d.attendance_date, d.ctid), '[]'::jsonb)
   FROM attendance_day_adjustment d WHERE d.employment_id = p_employment AND d.attendance_date = ANY (wanted_dates)),
  'roster', (SELECT coalesce(jsonb_agg(jsonb_build_object('shiftDate', ra.shift_date, 'isRestDay', ra.is_rest_day, 'shiftId', ra.shift_id)
   ORDER BY ra.shift_date, ra.ctid), '[]'::jsonb)
   FROM roster_assignment ra WHERE ra.employment_id = p_employment AND ra.shift_date = ANY (wanted_dates)),
  'arrangements', (SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId', sa.employment_id, 'shiftType', sa.shift_type, 'shiftId', sa.shift_id,
   'validFrom', sa.valid_from) ORDER BY sa.valid_from, sa.ctid), '[]'::jsonb)
   FROM employment_shift_arrangement sa WHERE sa.employment_id = p_employment AND sa.superseded_at IS NULL),
  'defaultShiftId', (SELECT s.id FROM employment e JOIN shift s ON s.id = e.default_shift_id WHERE e.id = p_employment LIMIT 1),
  'shiftIds', to_jsonb(shift_ids),
  'shifts', (SELECT coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object('archived_at', s.archived_at::text, 'created_at', s.created_at::text,
   'updated_at', s.updated_at::text) ORDER BY s.ctid), '[]'::jsonb) FROM shift s WHERE s.id = ANY (shift_ids)),
  'otWindows', (SELECT coalesce(jsonb_agg(jsonb_build_object('shiftId', w.shift_id, 'label', w.label, 'startTime', w.start_time, 'endTime', w.end_time,
   'endNextDay', w.end_next_day, 'minMinutes', w.min_minutes, 'maxMinutes', w.max_minutes, 'adjustAfterMinutes', w.adjust_after_minutes,
   'adjustDeltaMinutes', w.adjust_delta_minutes, 'retiredFrom', w.retired_from) ORDER BY w.shift_id, w.sort_order, w.ctid), '[]'::jsonb)
   FROM shift_ot_window w WHERE w.shift_id = ANY (shift_ids)),
  'rotations', (SELECT coalesce(jsonb_agg(to_jsonb(v) || jsonb_build_object('created_at', v.created_at::text) ORDER BY v.rule_id, v.effective_from, v.ctid), '[]'::jsonb)
   FROM attendance_rotation v),
  'defaultRuleId', default_rule,
  'ruleIds', to_jsonb(rule_ids),
  'rules', (SELECT coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('created_at', r.created_at::text, 'updated_at', r.updated_at::text)
   ORDER BY r.ctid), '[]'::jsonb) FROM attendance_rule r WHERE r.id = ANY (rule_ids)),
  'otRows', (SELECT coalesce(jsonb_agg(to_jsonb(o) || jsonb_build_object('rate', o.rate::text, 'ph_rate', o.ph_rate::text, 'created_at', o.created_at::text)
   ORDER BY o.rule_id, o.ctid), '[]'::jsonb) FROM attendance_rule_ot_row o WHERE o.rule_id = ANY (rule_ids)),
  'exceptions', (SELECT coalesce(jsonb_agg(jsonb_build_object('ruleId', x.rule_id, 'id', x.id, 'effectiveFrom', x.effective_from, 'enabled', x.enabled)
   ORDER BY x.rule_id, x.effective_from, x.ctid), '[]'::jsonb) FROM attendance_exception_revision x WHERE x.rule_id = ANY (rule_ids)),
  'locations', (SELECT jsonb_build_object('total', coalesce(max(q.total), 0), 'names', coalesce(jsonb_agg(q.name ORDER BY q.ord), '[]'::jsonb)) FROM (
   SELECT cl.name, count(*) OVER () AS total, row_number() OVER (ORDER BY cl.name, cl.id) AS ord
   FROM employee_clocking_location ecl JOIN clocking_location cl ON cl.id = ecl.clocking_location_id
   WHERE ecl.employment_id = p_employment AND (cl.archived_at IS NULL AND EXISTS (
    SELECT 1 FROM clocking_location_company uc JOIN employment ue ON ue.company_id = uc.company_id
    WHERE uc.clocking_location_id = cl.id AND ue.id = ecl.employment_id))
   ORDER BY cl.name, cl.id LIMIT 3) q)
 );
END $bundle$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.home_own_schedule_range(p_employment uuid, p_from date, p_to date) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $bundle$
DECLARE
 shift_ids uuid[];
 rule_ids uuid[];
 default_rule uuid;
BEGIN
 SELECT coalesce(array_agg(DISTINCT x) FILTER (WHERE x IS NOT NULL), '{}') INTO shift_ids FROM (
  SELECT ra.shift_id AS x FROM roster_assignment ra WHERE ra.employment_id = p_employment AND ra.shift_date BETWEEN p_from AND p_to
  UNION ALL SELECT sa.shift_id FROM employment_shift_arrangement sa WHERE sa.employment_id = p_employment AND sa.superseded_at IS NULL
  UNION ALL SELECT e.default_shift_id FROM employment e WHERE e.id = p_employment
  UNION ALL SELECT d.shift_id FROM attendance_day_adjustment d WHERE d.employment_id = p_employment AND d.attendance_date BETWEEN p_from AND p_to
  UNION ALL SELECT unnest(v.allowed_shift_ids) FROM attendance_rotation v
 ) ids;
 SELECT r.id INTO default_rule FROM attendance_rule r WHERE r.is_default = true LIMIT 1;
 SELECT coalesce(array_agg(DISTINCT x) FILTER (WHERE x IS NOT NULL), '{}') INTO rule_ids FROM (
  SELECT e.attendance_rule_id AS x FROM employment e WHERE e.id = p_employment
  UNION ALL SELECT default_rule
  UNION ALL SELECT s.rule_id FROM shift s WHERE s.id = ANY (shift_ids)
  UNION ALL SELECT v.rule_id FROM attendance_rotation v
 ) ids;
 RETURN jsonb_build_object(
  'policy', (SELECT jsonb_build_object('scheduleGroupId', e.attendance_rule_id, 'lateAfter', ap.late_after, 'halfDayBefore', ap.half_day_before,
   'workStart', ap.work_start, 'workEnd', ap.work_end, 'breakMinutes', ap.break_minutes, 'workingDays', ap.working_days,
   'halfWorkingDays', ap.half_working_days)
   FROM employment e LEFT JOIN attendance_policy ap ON ap.company_id = e.company_id WHERE e.id = p_employment LIMIT 1),
  'adjustments', (SELECT coalesce(jsonb_agg(to_jsonb(d) || jsonb_build_object('updated_at', d.updated_at::text) ORDER BY d.attendance_date, d.ctid), '[]'::jsonb)
   FROM attendance_day_adjustment d WHERE d.employment_id = p_employment AND d.attendance_date BETWEEN p_from AND p_to),
  'roster', (SELECT coalesce(jsonb_agg(jsonb_build_object('shiftDate', ra.shift_date, 'isRestDay', ra.is_rest_day, 'shiftId', ra.shift_id)
   ORDER BY ra.shift_date, ra.ctid), '[]'::jsonb)
   FROM roster_assignment ra WHERE ra.employment_id = p_employment AND ra.shift_date BETWEEN p_from AND p_to),
  'arrangements', (SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId', sa.employment_id, 'shiftType', sa.shift_type, 'shiftId', sa.shift_id,
   'validFrom', sa.valid_from) ORDER BY sa.valid_from, sa.ctid), '[]'::jsonb)
   FROM employment_shift_arrangement sa WHERE sa.employment_id = p_employment AND sa.superseded_at IS NULL),
  'defaultShiftId', (SELECT s.id FROM employment e JOIN shift s ON s.id = e.default_shift_id WHERE e.id = p_employment LIMIT 1),
  'shiftIds', to_jsonb(shift_ids),
  'shifts', (SELECT coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object('archived_at', s.archived_at::text, 'created_at', s.created_at::text,
   'updated_at', s.updated_at::text) ORDER BY s.ctid), '[]'::jsonb) FROM shift s WHERE s.id = ANY (shift_ids)),
  'otWindows', (SELECT coalesce(jsonb_agg(jsonb_build_object('shiftId', w.shift_id, 'label', w.label, 'startTime', w.start_time, 'endTime', w.end_time,
   'endNextDay', w.end_next_day, 'minMinutes', w.min_minutes, 'maxMinutes', w.max_minutes, 'adjustAfterMinutes', w.adjust_after_minutes,
   'adjustDeltaMinutes', w.adjust_delta_minutes, 'retiredFrom', w.retired_from) ORDER BY w.shift_id, w.sort_order, w.ctid), '[]'::jsonb)
   FROM shift_ot_window w WHERE w.shift_id = ANY (shift_ids)),
  'rotations', (SELECT coalesce(jsonb_agg(to_jsonb(v) || jsonb_build_object('created_at', v.created_at::text) ORDER BY v.rule_id, v.effective_from, v.ctid), '[]'::jsonb)
   FROM attendance_rotation v),
  'defaultRuleId', default_rule,
  'ruleIds', to_jsonb(rule_ids),
  'rules', (SELECT coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('created_at', r.created_at::text, 'updated_at', r.updated_at::text)
   ORDER BY r.ctid), '[]'::jsonb) FROM attendance_rule r WHERE r.id = ANY (rule_ids)),
  'otRows', (SELECT coalesce(jsonb_agg(to_jsonb(o) || jsonb_build_object('rate', o.rate::text, 'ph_rate', o.ph_rate::text, 'created_at', o.created_at::text)
   ORDER BY o.rule_id, o.ctid), '[]'::jsonb) FROM attendance_rule_ot_row o WHERE o.rule_id = ANY (rule_ids)),
  'exceptions', (SELECT coalesce(jsonb_agg(jsonb_build_object('ruleId', x.rule_id, 'id', x.id, 'effectiveFrom', x.effective_from, 'enabled', x.enabled)
   ORDER BY x.rule_id, x.effective_from, x.ctid), '[]'::jsonb) FROM attendance_exception_revision x WHERE x.rule_id = ANY (rule_ids))
 );
END $bundle$;
--> statement-breakpoint
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES ('shift_ot_window_comparison',null,'tenant_queue','{"shiftId":"string","comparisonId":"string"}',4096,false);
--> statement-breakpoint
-- The end of a check's job. Only the queue's owner ends or removes a job (5013), so this runs as that owner and needs no authority of
-- its own. A job that finished has already completed its report, which then stays as it is.
CREATE FUNCTION app.stop_shift_ot_window_comparison() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE public.shift_ot_window_comparison SET stopped_at=now() WHERE bulk_job_id=OLD.id AND completed_at IS NULL AND stopped_at IS NULL;
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.stop_shift_ot_window_comparison() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER shift_ot_window_comparison_job_ended AFTER UPDATE OF state ON public.bulk_job FOR EACH ROW
 WHEN (NEW.kind='shift_ot_window_comparison' AND NEW.state IN ('completed','failed','cancelled') AND OLD.state IS DISTINCT FROM NEW.state)
 EXECUTE FUNCTION app.stop_shift_ot_window_comparison();
--> statement-breakpoint
CREATE TRIGGER shift_ot_window_comparison_job_removed AFTER DELETE ON public.bulk_job FOR EACH ROW
 WHEN (OLD.kind='shift_ot_window_comparison') EXECUTE FUNCTION app.stop_shift_ot_window_comparison();
