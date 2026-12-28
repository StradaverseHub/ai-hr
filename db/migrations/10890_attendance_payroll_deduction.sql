-- 10890: Late In, Early Out and Absent payroll deductions from attendance (board 9f9e4adb, revision 1).
-- docs/adr/2026-12-28-attendance-payroll-deduction.md. Reservation 10890 @ idx 14290 / when 1795495010890, given by the
-- release coordinator. It needs none of its neighbours.
--
-- NOTHING IS SWITCHED ON. Without a saved setting no payroll reads or writes anything here, and no company gets one.
--
-- 1. attendance_deduction_revision: what a Schedule Group deducts, append only, one row per save. Pay Item and method for Late
--    In and Early Out, Pay Item for Absent, and the first day it applies to (the day of the save or later). The most recently
--    saved row that has started on a date decides that date; a save replaces an earlier row that had not started by then. Two
--    empty Pay Items switch the deduction off from that day. An acting AI agent run writes none (a_ai_agent_person_only).
-- 2. payroll_attendance_deduction_day: the dates and minutes behind one attendance line of Payroll Transaction Entry, and why
--    a minute was not counted. It holds no amount. A date is charged once per employee and kind, whatever month or run asks:
--    payroll_attendance_deduction_day_once_uq. The rows go with their line (ON DELETE CASCADE) and are replaced, never changed.
-- 3. payroll_individual_txn_attendance_line_uq: one attendance line per employee, company, payroll month, kind and Pay Item.
--    The kind is source_ref, 'deduction:late_early' or 'deduction:absent'; nothing else writes those two values.
-- 4. app.leave_attendance_deduction_days: the dates a leave decision must know, so that approving or cancelling leave asks for
--    the processed payroll that charged the date to be processed again, and puts a closed one in Payroll's leave follow-up.
--    Whoever decides leave has no payroll rights, so this answers for the requests they may decide: dates, never an amount.
-- 5. app.payroll_run_review (10460), restated with two more fields. The result page reads a refusal only through this function's
--    list of fields. attendanceDeduction: the employee and the Pay Item or date that stopped a run. overtimeLimit: the pay item of
--    the monthly overtime limit that stopped it, with the employee and the day where there is one (board e51a0471). The job has
--    recorded that one and the page has asked for it since e51a0471, but 10460 never returned it.
--
-- THE INDEX ON A BUSY TABLE. payroll_individual_txn may be large, so its index must not be built inside the migration.
-- online_migration.index_or_defer (2103) builds plain indexes only, so this adds its twin for a unique one: the table is
-- indexed here under 8 MB, otherwise the definition is recorded and scripts/post-migrate-online.ts builds it CONCURRENTLY
-- before the new version starts. Until it exists no line of this kind can exist either (the version that writes them has not
-- started), and the unique key of (2), built here on an empty table, already refuses a second line for the same date.
--
-- ACCESS. The settings are read by the account, like the Schedule Group they belong to, and hold no amount; they are written by
-- an administrator, as attendance_rule is, in their own name. The days are read and written only by the payroll administrators
-- of the company the line belongs to. Grants: SELECT and INSERT on both, DELETE on the days (a line processed again), UPDATE
-- on neither. No rule calls a function with a column of the row (ADR 0181); test/attendance-deduction-10890-timing.test.ts.
-- txn_id names payroll_individual_txn by id alone: that table has no (id, tenant_id) key and gets none here, because it would
-- be a second index on the busy table. The day names its own tenant, company and employee by tenant-bearing keys.
--
-- Additive: no existing row or rule changes, one function gains two fields, no backfill, no data script (deferred_index gains
-- is_unique, false). The previous web version ignores both tables and attendanceDeduction; it already asks for overtimeLimit, so
-- its result page names that pay item from this migration on. It would pay a line written by the new version as an ordinary
-- one-off transaction and let HR change it, so after a code rollback process the open months again before closing them.
-- Applies as the restricted owner. Rollback of the feature: save an empty setting for the Schedule Group.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE public.attendance_deduction_revision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  rule_id uuid NOT NULL,
  ordinal integer NOT NULL,
  effective_from date NOT NULL,
  saved_on date NOT NULL,
  minutes_component_id uuid,
  minutes_method text,
  absent_component_id uuid,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_deduction_revision_identity_uq UNIQUE (id, tenant_id),
  CONSTRAINT attendance_deduction_revision_ordinal_uq UNIQUE (tenant_id, rule_id, ordinal),
  CONSTRAINT attendance_deduction_revision_ordinal_ck CHECK (ordinal >= 1),
  CONSTRAINT attendance_deduction_revision_dates_ck CHECK (isfinite(saved_on) AND isfinite(effective_from) AND effective_from >= saved_on),
  CONSTRAINT attendance_deduction_revision_method_ck CHECK ((minutes_component_id IS NULL) = (minutes_method IS NULL)
    AND (minutes_method IS NULL OR minutes_method IN ('late_in', 'early_out', 'late_in_early_out'))),
  CONSTRAINT attendance_deduction_revision_rule_fk FOREIGN KEY (rule_id, tenant_id) REFERENCES public.attendance_rule (id, tenant_id) ON DELETE RESTRICT,
  CONSTRAINT attendance_deduction_revision_minutes_fk FOREIGN KEY (minutes_component_id, tenant_id) REFERENCES public.pay_component (id, tenant_id) ON DELETE RESTRICT,
  CONSTRAINT attendance_deduction_revision_absent_fk FOREIGN KEY (absent_component_id, tenant_id) REFERENCES public.pay_component (id, tenant_id) ON DELETE RESTRICT,
  CONSTRAINT attendance_deduction_revision_created_by_fk FOREIGN KEY (created_by, tenant_id) REFERENCES public.app_user (id, tenant_id)
);
--> statement-breakpoint
CREATE INDEX attendance_deduction_revision_minutes_idx ON public.attendance_deduction_revision (minutes_component_id) WHERE minutes_component_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX attendance_deduction_revision_absent_idx ON public.attendance_deduction_revision (absent_component_id) WHERE absent_component_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE public.payroll_attendance_deduction_day (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  company_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  txn_id uuid NOT NULL REFERENCES public.payroll_individual_txn(id) ON DELETE CASCADE,
  kind text NOT NULL,
  attendance_date date NOT NULL,
  late_in_minutes integer,
  early_out_minutes integer,
  leave_minutes integer NOT NULL DEFAULT 0,
  leave_session text,
  overtime_offset_minutes integer NOT NULL DEFAULT 0,
  exempted boolean NOT NULL DEFAULT false,
  counted integer NOT NULL,
  setting_revision_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_attendance_deduction_day_line_uq UNIQUE (txn_id, attendance_date),
  CONSTRAINT payroll_attendance_deduction_day_kind_ck CHECK (kind IN ('late_early', 'absent')),
  CONSTRAINT payroll_attendance_deduction_day_date_ck CHECK (isfinite(attendance_date)),
  CONSTRAINT payroll_attendance_deduction_day_leave_ck CHECK (leave_minutes >= 0
    AND (leave_session IS NULL OR leave_session IN ('AM', 'PM', 'hourly', 'full_day', 'several'))),
  -- The minutes of a day are never more than what was late and early; an absent day is one day and has no minutes.
  CONSTRAINT payroll_attendance_deduction_day_counted_ck CHECK (CASE kind
    WHEN 'late_early' THEN counted >= 0 AND coalesce(late_in_minutes, 0) >= 0 AND coalesce(early_out_minutes, 0) >= 0
      AND overtime_offset_minutes >= 0 AND counted <= coalesce(late_in_minutes, 0) + coalesce(early_out_minutes, 0)
      AND NOT (exempted AND counted > 0)
    ELSE counted = 1 AND late_in_minutes IS NULL AND early_out_minutes IS NULL AND leave_minutes = 0 AND leave_session IS NULL
      AND overtime_offset_minutes = 0 AND NOT exempted END),
  CONSTRAINT payroll_attendance_deduction_day_company_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT payroll_attendance_deduction_day_employment_fk FOREIGN KEY (employment_id, tenant_id) REFERENCES public.employment (id, tenant_id),
  CONSTRAINT payroll_attendance_deduction_day_setting_fk FOREIGN KEY (setting_revision_id, tenant_id)
    REFERENCES public.attendance_deduction_revision (id, tenant_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE UNIQUE INDEX payroll_attendance_deduction_day_once_uq ON public.payroll_attendance_deduction_day (tenant_id, employment_id, kind, attendance_date)
  WHERE counted > 0;
--> statement-breakpoint
CREATE INDEX payroll_attendance_deduction_day_setting_idx ON public.payroll_attendance_deduction_day (setting_revision_id);
--> statement-breakpoint
ALTER TABLE public.attendance_deduction_revision ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.attendance_deduction_revision FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.payroll_attendance_deduction_day ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY attendance_deduction_revision_read ON public.attendance_deduction_revision FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY attendance_deduction_revision_insert ON public.attendance_deduction_revision FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()) AND created_by = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY payroll_attendance_deduction_day_read ON public.payroll_attendance_deduction_day FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_attendance_deduction_day_insert ON public.payroll_attendance_deduction_day FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_attendance_deduction_day_delete ON public.payroll_attendance_deduction_day FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
REVOKE ALL ON public.attendance_deduction_revision, public.payroll_attendance_deduction_day FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.attendance_deduction_revision TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.payroll_attendance_deduction_day TO ai_hr_app;
--> statement-breakpoint
-- A saved setting is never changed or deleted, never starts before the day it is saved, and names deduction items only. The
-- service checks more (the item can work out an amount, is not archived and not statutory) and says it in words.
CREATE FUNCTION app.attendance_deduction_revision_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $guard$
BEGIN
 IF TG_OP <> 'INSERT' THEN
  RAISE EXCEPTION 'Attendance deduction settings are append only' USING ERRCODE = '55000';
 END IF;
 IF NEW.saved_on <> (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN
  RAISE EXCEPTION 'An attendance deduction setting is dated the day it is saved' USING ERRCODE = '22023';
 END IF;
 IF EXISTS (SELECT 1 FROM public.pay_component c WHERE c.id IN (NEW.minutes_component_id, NEW.absent_component_id) AND c.kind::text <> 'deduction') THEN
  RAISE EXCEPTION 'An attendance deduction names a deduction item' USING ERRCODE = '22023';
 END IF;
 RETURN NEW;
END;
$guard$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.attendance_deduction_revision_guard() FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER attendance_deduction_revision_guard BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_deduction_revision
 FOR EACH ROW EXECUTE FUNCTION app.attendance_deduction_revision_guard();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_deduction_revision
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
-- What a leave decision has to know of attendance deductions that payroll already made: for the requests the caller may decide or
-- see (as app.leave_payroll_coverage, 0602, which the same decision asks first) and the regular runs it names, the dates that
-- were counted, the dates leave already reduced, and the company's attendance cut-off day. Dates only, no minutes and no amount.
CREATE FUNCTION app.leave_attendance_deduction_days(request_ids uuid[], batch_ids uuid[])
RETURNS TABLE (request_id uuid, batch_id uuid, attendance_cut_off_day integer, counted_dates jsonb, leave_dates jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $leave_days$
 WITH asked AS MATERIALIZED (
  SELECT lr.id,lr.tenant_id,lr.employment_id,lr.start_date,lr.end_date,e.company_id FROM public.leave_request lr
  JOIN public.employment e ON e.id=lr.employment_id AND e.tenant_id=lr.tenant_id
  WHERE lr.id=ANY(request_ids) AND lr.tenant_id=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.app_user u
   WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
 ), administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part WHERE EXISTS(SELECT 1 FROM asked)
 ), visible AS MATERIALIZED (
  SELECT a.id,a.tenant_id,a.employment_id,a.start_date,a.end_date FROM asked a CROSS JOIN administered m
  WHERE coalesce((m.part ? 'all') OR (m.part->'ids') ? a.company_id::text,false)
   OR a.employment_id=ANY((SELECT app.access_visible_employment_ids())::uuid[])
   OR app.can_decide_via_delegation(a.employment_id)
 )
 SELECT v.id,b.id,cfg.attendance_cut_off_day,
  coalesce(jsonb_agg(DISTINCT d.attendance_date) FILTER (WHERE d.counted>0),'[]'::jsonb),
  coalesce(jsonb_agg(DISTINCT d.attendance_date) FILTER (WHERE d.leave_minutes>0),'[]'::jsonb)
 FROM visible v
 JOIN public.payroll_batch b ON b.id=ANY(batch_ids) AND b.tenant_id=v.tenant_id AND b.run_type='regular' AND b.status IN ('processed','closed')
 LEFT JOIN public.company_payroll_config cfg ON cfg.company_id=b.company_id AND cfg.tenant_id=b.tenant_id
 LEFT JOIN public.payroll_individual_txn t ON t.batch_id=b.id AND t.employment_id=v.employment_id AND t.tenant_id=v.tenant_id AND t.source='attendance'
 LEFT JOIN public.payroll_attendance_deduction_day d ON d.txn_id=t.id AND d.attendance_date BETWEEN v.start_date AND v.end_date
 WHERE EXISTS(SELECT 1 FROM public.payslip ps WHERE ps.batch_id=b.id AND ps.employment_id=v.employment_id AND ps.tenant_id=v.tenant_id)
 GROUP BY v.id,b.id,cfg.attendance_cut_off_day;
$leave_days$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_attendance_deduction_days(uuid[], uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_attendance_deduction_days(uuid[], uuid[]) TO ai_hr_app;
--> statement-breakpoint
-- The applied 10460 text; only 'overtimeLimit' and 'attendanceDeduction' are new: in the list of outcome fields, and in the plan
-- of a job whose run has not settled yet.
CREATE OR REPLACE FUNCTION app.payroll_run_review(p_group uuid)
RETURNS TABLE (
  kind text, pay_period text, started_at timestamptz, settled_end_at timestamptz,
  outcome jsonb, job jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $review$
  WITH selected AS MATERIALIZED (
    SELECT g.*
    FROM public.payroll_run_group g
    WHERE g.id=p_group AND g.tenant_id=app.current_tenant_id()
      AND g.sealed_at IS NOT NULL AND app.principal_snapshot_current()
  ),
  outcomes AS MATERIALIZED (
    SELECT g.id, o.value, o.ordinal
    FROM selected g
    CROSS JOIN LATERAL jsonb_array_elements(g.outcomes) WITH ORDINALITY o(value,ordinal)
  ),
  visible AS MATERIALIZED (
    SELECT o.*, c.id AS company_id
    FROM outcomes o
    JOIN selected g ON g.id=o.id
    JOIN public.company c
      ON c.id=CASE WHEN o.value->>'companyId' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
                  THEN (o.value->>'companyId')::uuid END
      AND c.tenant_id=g.tenant_id AND c.id=ANY(g.company_ids)
    WHERE app.can_admin_payroll_for(c.id)
  ),
  saved AS (
    SELECT g.id, item.value->>'companyId' AS company_id, item.value
    FROM selected g
    CROSS JOIN LATERAL jsonb_array_elements(g.result->'perCompany') item(value)
  )
  SELECT g.kind, g.pay_period, coalesce((g.result->>'startedAt')::timestamptz,g.started_at),
    CASE WHEN (SELECT count(*) FROM visible)=(SELECT count(*) FROM outcomes)
      THEN coalesce((g.result->>'endedAt')::timestamptz,g.ended_at) END,
    (SELECT jsonb_object_agg(f.key,f.value)
      FROM jsonb_each(coalesce(s.value,v.value)) f(key,value)
      WHERE f.key IN ('companyId','companyName','status','batchId','employeesSelected','employeesSucceeded',
        'employeesSkipped','reason','transactionFailure','overtimeHeld','overtimeLimit','attendanceDeduction','historicalTaxPeriod','missingCycleRunType','failed')),
    CASE WHEN j.id IS NOT NULL THEN jsonb_build_object(
      'state',j.state,'stepsTotal',j.steps_total,'stepsDone',j.steps_done,'updatedAt',j.updated_at,'finished_at',j.finished_at,
      'result',jsonb_build_object('payslips',j.result->'payslips','skipped',j.result->'skipped'),
      'plan',jsonb_strip_nulls(jsonb_build_object('failureReason',j.plan->'failureReason','transactionFailure',j.plan->'transactionFailure'))
        ||CASE WHEN jsonb_typeof(j.plan->'overtimeHeld')='object' THEN jsonb_build_object('overtimeHeld',j.plan->'overtimeHeld') ELSE '{}'::jsonb END
        ||CASE WHEN jsonb_typeof(j.plan->'overtimeLimit')='object' THEN jsonb_build_object('overtimeLimit',j.plan->'overtimeLimit') ELSE '{}'::jsonb END
        ||CASE WHEN jsonb_typeof(j.plan->'attendanceDeduction')='object' THEN jsonb_build_object('attendanceDeduction',j.plan->'attendanceDeduction') ELSE '{}'::jsonb END,
      'historicalTaxPeriod',substring(j.error FROM '^Imported wage inputs require review for ([0-9]{4}-(?:0[1-9]|1[0-2]))[.] Preview the historical tax inputs and resolve the named missing evidence[.]$')
    ) END
  FROM visible v
  JOIN selected g ON g.id=v.id
  LEFT JOIN saved s ON s.id=g.id AND s.company_id=v.company_id::text
  LEFT JOIN public.bulk_job j
    ON j.id=CASE WHEN v.value->>'jobId' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
                THEN (v.value->>'jobId')::uuid END
    AND v.value->>'status'='processing' AND j.kind='payroll_process'
    AND j.tenant_id=g.tenant_id AND j.created_by=g.created_by
    AND j.company_ids=ARRAY[v.company_id]
  ORDER BY v.ordinal
$review$;
--> statement-breakpoint
ALTER TABLE online_migration.deferred_index ADD COLUMN is_unique boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- online_migration.index_or_defer (2103) for a unique index.
CREATE FUNCTION online_migration.unique_index_or_defer(p_table regclass, p_index text, p_definition text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $online_unique_index$
BEGIN
 IF pg_relation_size(p_table) < 8388608 THEN
  EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I %s', p_index, p_definition);
 ELSE
  INSERT INTO online_migration.deferred_index (index_name, table_name, definition, is_unique)
  VALUES (p_index, p_table, p_definition, true) ON CONFLICT (index_name) DO NOTHING;
 END IF;
END;
$online_unique_index$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION online_migration.unique_index_or_defer(regclass, text, text) FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
SELECT online_migration.unique_index_or_defer('public.payroll_individual_txn', 'payroll_individual_txn_attendance_line_uq',
 $d$ON public.payroll_individual_txn (tenant_id, company_id, employment_id, pay_period, source_ref, component_id)
  WHERE source = 'attendance' AND source_ref IN ('deduction:late_early', 'deduction:absent')$d$);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
