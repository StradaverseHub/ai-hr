-- 10440 — Shift: the overtime time windows stop applying from a date HR chooses (board cd72cebb, Stage 1; owner decision D2 of
-- 22 December 2026). Runs after 10430.
--
-- A shift's Overtime Schedule (shift_ot_window, 0418) decides which clocked minutes of a working day count as overtime. It is
-- retired shift by shift, from a future date, and only through a check of what that would have changed.
--
--  1. shift_ot_window.retired_from: the first date on which the window no longer applies; NULL (every existing row) = it applies
--     to every date, exactly as today. The rows stay as history. A trigger lets the date be set once, by a group-wide HR
--     administrator, on a future date, when a finished check of the shift has no difference left without a reason; after that
--     the row can be neither changed nor removed (a shift nobody ever used can still be deleted, and takes its rows with it).
--  2. The check: shift_ot_window_comparison (one stored report of one shift), _line (an employee's closed month: overtime
--     minutes as recorded for pay and as they would be without the windows) and _acceptance (an employee's difference accepted with a
--     reason). A background job writes the report and nothing else.
--  3. The two bundled own-schedule reads (5082, 5083) also return the date. Each body is the applied one with that one field
--     added; the migration stops if the installed body is not the reviewed one.
--  4. One bulk_job_kind row for the check (tenant_queue: one runs at a time per customer).
--
-- Access: a shift is shared by every company of the customer, so the report is read and written by a group-wide HR administrator
-- only, as themselves and never by an AI agent. Row security on, not forced (as shift_ot_window and shift_auto_overtime).
--
-- Additive: one nullable column without a default or backfill, three new tables, two trigger functions, one kind row. The
-- application of the previous release keeps working: it ignores the date and can still save windows that have none. No foreign
-- key to employment: a stored report must not block a delete elsewhere (as 10330). Applies as the restricted owner. Carries no
-- deployment authority.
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
CREATE TABLE public.shift_ot_window_comparison (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  shift_id uuid NOT NULL REFERENCES public.shift(id) ON DELETE CASCADE,
  bulk_job_id uuid NOT NULL,
  -- The closed payroll months compared, per company that had employees on the shift: {"<company id>": ["2026-11", ...]}.
  months jsonb NOT NULL,
  settings_digest text NOT NULL,
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT shift_ot_window_comparison_identity_uq UNIQUE (id, tenant_id),
  CONSTRAINT shift_ot_window_comparison_job_uq UNIQUE (bulk_job_id),
  CONSTRAINT shift_ot_window_comparison_months_check CHECK (jsonb_typeof(months) = 'object' AND octet_length(months::text) <= 1048576),
  CONSTRAINT shift_ot_window_comparison_digest_check CHECK (settings_digest ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE INDEX shift_ot_window_comparison_shift_idx ON public.shift_ot_window_comparison (tenant_id, shift_id, created_at DESC);
--> statement-breakpoint
-- One employee's closed month. `days` lists the dates that differ or could not be worked out again. `differs` is what retiring
-- the windows waits for.
CREATE TABLE public.shift_ot_window_comparison_line (
  comparison_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  month date NOT NULL,
  tenant_id uuid NOT NULL,
  recorded_minutes integer NOT NULL,
  proposed_minutes integer NOT NULL,
  days_compared integer NOT NULL,
  days_differing integer NOT NULL,
  days jsonb NOT NULL,
  differs boolean NOT NULL GENERATED ALWAYS AS (recorded_minutes <> proposed_minutes OR days_differing > 0) STORED,
  PRIMARY KEY (comparison_id, employment_id, month),
  CONSTRAINT shift_ot_window_comparison_line_report_fk FOREIGN KEY (comparison_id, tenant_id)
   REFERENCES public.shift_ot_window_comparison (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT shift_ot_window_comparison_line_counts_check CHECK (recorded_minutes >= 0 AND proposed_minutes >= 0
   AND days_compared > 0 AND days_differing BETWEEN 0 AND days_compared),
  CONSTRAINT shift_ot_window_comparison_line_days_check CHECK (jsonb_typeof(days) = 'array' AND jsonb_array_length(days) = days_differing)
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
REVOKE ALL ON public.shift_ot_window_comparison, public.shift_ot_window_comparison_line, public.shift_ot_window_comparison_acceptance FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.shift_ot_window_comparison, public.shift_ot_window_comparison_line, public.shift_ot_window_comparison_acceptance TO ai_hr_app;
--> statement-breakpoint
GRANT UPDATE (completed_at) ON public.shift_ot_window_comparison TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.shift_ot_window_comparison ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.shift_ot_window_comparison_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.shift_ot_window_comparison_acceptance ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_read ON public.shift_ot_window_comparison FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()));
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_insert ON public.shift_ot_window_comparison FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND (SELECT app.current_agent_principal()) IS NULL
  AND created_by_user_id = (SELECT app.current_user_id()) AND completed_at IS NULL);
--> statement-breakpoint
CREATE POLICY shift_ot_window_comparison_complete ON public.shift_ot_window_comparison FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_group_admin()) AND created_by_user_id = (SELECT app.current_user_id()) AND completed_at IS NULL)
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND completed_at IS NOT NULL);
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
-- A finished report keeps its figures, and only a difference of a finished report can be accepted.
CREATE FUNCTION app.guard_shift_ot_window_comparison_rows() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE report public.shift_ot_window_comparison;
BEGIN
 SELECT * INTO report FROM public.shift_ot_window_comparison WHERE id=NEW.comparison_id AND tenant_id=NEW.tenant_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'The check is outside your administrator scope' USING ERRCODE='42501';END IF;
 IF TG_TABLE_NAME='shift_ot_window_comparison_acceptance' THEN
  IF report.completed_at IS NULL OR NOT EXISTS(SELECT 1 FROM public.shift_ot_window_comparison_line l
   WHERE l.comparison_id=NEW.comparison_id AND l.employment_id=NEW.employment_id AND l.differs) THEN
   RAISE EXCEPTION 'Accept a difference of a finished check' USING ERRCODE='23514';END IF;
 ELSIF report.completed_at IS NOT NULL OR report.created_by_user_id IS DISTINCT FROM app.current_user_id() THEN
  RAISE EXCEPTION 'A finished check keeps its figures' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_shift_ot_window_comparison_rows() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER shift_ot_window_comparison_line_guard BEFORE INSERT ON public.shift_ot_window_comparison_line
 FOR EACH ROW EXECUTE FUNCTION app.guard_shift_ot_window_comparison_rows();
--> statement-breakpoint
CREATE TRIGGER shift_ot_window_comparison_acceptance_guard BEFORE INSERT ON public.shift_ot_window_comparison_acceptance
 FOR EACH ROW EXECUTE FUNCTION app.guard_shift_ot_window_comparison_rows();
--> statement-breakpoint
-- The end date itself. Whether the settings still match the check is asked by the one writer (core/shift-ot-window-retirement.ts)
-- under the same configuration locks that every shift save takes.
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
 SELECT * INTO report FROM public.shift_ot_window_comparison
  WHERE tenant_id=NEW.tenant_id AND shift_id=NEW.shift_id AND completed_at IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Check the last closed months before ending overtime windows' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM public.shift_ot_window_comparison_line l WHERE l.comparison_id=report.id AND l.differs
  AND NOT EXISTS(SELECT 1 FROM public.shift_ot_window_comparison_acceptance a WHERE a.comparison_id=l.comparison_id AND a.employment_id=l.employment_id)) THEN
  RAISE EXCEPTION 'Every difference must be zero or accepted with a reason' USING ERRCODE='23514';END IF;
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
