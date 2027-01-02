-- 11230 — HR closes attendance: the results are stored and the dates are locked (board 77cc26d7, step 2).
--
-- 1. WHAT IS STORED. One row of attendance_close for each employee and date that was ever closed (its state now), and for each close an
--    attendance_close_result with the recorded day, its attendance_close_line rows (what the date gives to Payroll) and, once the last
--    date of an allowance period is closed, one attendance_close_allowance. A result and its lines never change: closing again after an
--    unlock writes the next revision. attendance_close_event says who unlocked and why, and which leave changed a closed date.
--    attendance_close_check holds what a check found until HR closes it: only its author reads it, and it goes with its job.
--
-- 2. THE LOCK. A statement that changes what was recorded for a closed date is refused, whatever wrote it: clock times, clockings,
--    requests, Roster or Exempt corrections, recorded overtime, the dated roster, the dated shift and Replacement Credit. Each trigger
--    runs once per statement and asks the primary key of attendance_close; the changed columns are compared only when a date is closed.
--    Where a clocking was made from, and a write that changes nothing, are let through. app.attendance_closed_days answers the same
--    question for the services, which refuse earlier and in words.
--
-- 3. NO WAITING. Nobody who writes attendance waits for a close. Closing marks its dates first (state closing), and commits; from then on
--    every new write is refused. app.attendance_close_writers names the transactions that had already written by then. Once those have
--    ended, the check is asked again, and a date is stored only when the whole answer is as it was checked. Marking takes a key share lock
--    on the employment rows (foreign key), and a leave note one on the closed date: neither makes a clocking wait.
--
-- 4. LEAVE. Approving or cancelling leave on a closed date stays allowed; app.mark_closed_attendance_leave notes it on the date.
--
-- 5. ROW RULE of attendance_overtime_source: the same people see the same rows. It asked two functions for every row; it now asks for
--    the payroll companies once per statement and for the attendance row by its key. Evidence of the time:
--    test/attendance-close-11230-timing.test.ts; of the rows: test/attendance-close-row-rule-77cc26d7.test.ts.
--
-- 6. Two kinds of background job: the check and the close.
--
-- ACCESS. Payroll administrators of the company read what was closed; its HR administrators write. Who may close or unlock is asked in
-- the services (attendance.close, attendance.unlock). Nobody deletes, and only the state of a date and the withdrawal of an allowance can
-- be updated. Additive: no existing row is written. With no row here every trigger finds nothing, so a company that never closes keeps
-- exactly what it had. The previous build does not read these tables, and after a rollback of the program closed dates stay locked.
-- Applies as the restricted owner.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE public.attendance_close (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  employment_id uuid NOT NULL,
  attendance_date date NOT NULL,
  company_id uuid NOT NULL,
  state text NOT NULL,
  revision integer NOT NULL DEFAULT 0,
  job_id uuid NOT NULL,
  closed_by uuid,
  closed_at timestamptz,
  unlocked_by uuid,
  unlocked_at timestamptz,
  unlock_reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_close_pk PRIMARY KEY (tenant_id, employment_id, attendance_date),
  CONSTRAINT attendance_close_employment_fk FOREIGN KEY (employment_id, tenant_id) REFERENCES public.employment (id, tenant_id),
  CONSTRAINT attendance_close_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT attendance_close_state_ck CHECK (state IN ('closing', 'closed', 'unlocked', 'open')),
  CONSTRAINT attendance_close_date_ck CHECK (isfinite(attendance_date)),
  CONSTRAINT attendance_close_revision_ck CHECK (revision >= 0 AND CASE state WHEN 'open' THEN revision = 0 WHEN 'closing' THEN true ELSE revision >= 1 END),
  CONSTRAINT attendance_close_closed_ck CHECK (state <> 'closed' OR (closed_by IS NOT NULL AND closed_at IS NOT NULL)),
  CONSTRAINT attendance_close_unlocked_ck CHECK (state <> 'unlocked' OR (unlocked_by IS NOT NULL AND unlocked_at IS NOT NULL AND btrim(coalesce(unlock_reason, '')) <> ''))
);
--> statement-breakpoint
CREATE INDEX attendance_close_company_idx ON public.attendance_close (tenant_id, company_id, attendance_date);
--> statement-breakpoint
CREATE INDEX attendance_close_closing_idx ON public.attendance_close (job_id) WHERE state = 'closing';
--> statement-breakpoint
COMMENT ON COLUMN public.attendance_close.job_id IS 'The background job that marked the date last. No key: the finished job may be cleared, the closed date stays.';
--> statement-breakpoint
CREATE TABLE public.attendance_close_result (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  employment_id uuid NOT NULL,
  attendance_date date NOT NULL,
  revision integer NOT NULL,
  company_id uuid NOT NULL,
  job_id uuid NOT NULL,
  source_digest text NOT NULL,
  late_in integer NOT NULL DEFAULT 0,
  early_out integer NOT NULL DEFAULT 0,
  absent boolean NOT NULL DEFAULT false,
  overtime jsonb NOT NULL DEFAULT '[]'::jsonb,
  payroll text NOT NULL,
  missing_clock text,
  remark text,
  closed_by uuid NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_close_result_pk PRIMARY KEY (tenant_id, employment_id, attendance_date, revision),
  CONSTRAINT attendance_close_result_close_fk FOREIGN KEY (tenant_id, employment_id, attendance_date)
    REFERENCES public.attendance_close (tenant_id, employment_id, attendance_date),
  CONSTRAINT attendance_close_result_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT attendance_close_result_revision_ck CHECK (revision >= 1),
  CONSTRAINT attendance_close_result_digest_ck CHECK (source_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT attendance_close_result_minutes_ck CHECK (late_in >= 0 AND early_out >= 0),
  CONSTRAINT attendance_close_result_overtime_ck CHECK (jsonb_typeof(overtime) = 'array'),
  CONSTRAINT attendance_close_result_payroll_ck CHECK (payroll IN ('included', 'excluded', 'left')),
  CONSTRAINT attendance_close_result_missing_ck CHECK (missing_clock IS NULL OR (missing_clock IN ('in', 'out') AND btrim(coalesce(remark, '')) <> ''))
);
--> statement-breakpoint
COMMENT ON COLUMN public.attendance_close_result.payroll IS 'included: Payroll reads the date. excluded: a Payroll Exclusion covers it. left: the employee had left and no payroll month takes the date.';
--> statement-breakpoint
COMMENT ON COLUMN public.attendance_close_result.missing_clock IS 'The clocking that was missing and that HR accepted, with the remark.';
--> statement-breakpoint
CREATE TABLE public.attendance_close_line (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  employment_id uuid NOT NULL,
  attendance_date date NOT NULL,
  revision integer NOT NULL,
  line_no integer NOT NULL,
  company_id uuid NOT NULL,
  category text NOT NULL,
  line_key text NOT NULL,
  pay_month text NOT NULL,
  pay_component_id uuid,
  item_code text,
  item_name text,
  item_state text NOT NULL,
  effect text NOT NULL,
  input_type text NOT NULL,
  quantity text,
  unit text,
  amount_state text,
  amount numeric,
  unrounded numeric,
  source jsonb NOT NULL,
  CONSTRAINT attendance_close_line_pk PRIMARY KEY (tenant_id, employment_id, attendance_date, revision, line_no),
  CONSTRAINT attendance_close_line_result_fk FOREIGN KEY (tenant_id, employment_id, attendance_date, revision)
    REFERENCES public.attendance_close_result (tenant_id, employment_id, attendance_date, revision),
  CONSTRAINT attendance_close_line_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT attendance_close_line_component_fk FOREIGN KEY (pay_component_id, tenant_id) REFERENCES public.pay_component (id, tenant_id) ON DELETE RESTRICT,
  CONSTRAINT attendance_close_line_category_ck CHECK (category IN ('overtime', 'shift_premium', 'late_early', 'absent', 'formula')),
  CONSTRAINT attendance_close_line_month_ck CHECK (pay_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT attendance_close_line_item_ck CHECK (item_state IN ('known', 'payroll', 'none', 'policy')),
  CONSTRAINT attendance_close_line_effect_ck CHECK (effect IN ('earning', 'deduction')),
  CONSTRAINT attendance_close_line_input_ck CHECK (input_type IN ('quantity', 'amount') AND (unit IS NULL OR unit IN ('minutes', 'hours', 'days'))),
  CONSTRAINT attendance_close_line_amount_ck CHECK (CASE WHEN amount_state = 'shown' THEN amount IS NOT NULL ELSE amount IS NULL AND (amount_state IS NULL OR amount_state IN ('priced_at_payroll', 'not_paid')) END),
  CONSTRAINT attendance_close_line_source_ck CHECK (jsonb_typeof(source) = 'object')
);
--> statement-breakpoint
CREATE INDEX attendance_close_line_component_idx ON public.attendance_close_line (pay_component_id) WHERE pay_component_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE public.attendance_close_allowance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  employment_id uuid NOT NULL,
  company_id uuid NOT NULL,
  policy_id uuid NOT NULL REFERENCES public.attendance_allowance_policy(id),
  policy_version integer NOT NULL,
  policy_code text NOT NULL,
  policy_name text NOT NULL,
  pay_component_id uuid NOT NULL,
  effect text NOT NULL,
  period_from date NOT NULL,
  period_to date NOT NULL,
  dates date[] NOT NULL,
  qualified boolean NOT NULL,
  amount numeric NOT NULL,
  evidence jsonb NOT NULL,
  job_id uuid NOT NULL,
  closed_by uuid NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_by uuid,
  withdrawn_at timestamptz,
  withdrawn_reason text,
  CONSTRAINT attendance_close_allowance_employment_fk FOREIGN KEY (employment_id, tenant_id) REFERENCES public.employment (id, tenant_id),
  CONSTRAINT attendance_close_allowance_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT attendance_close_allowance_component_fk FOREIGN KEY (pay_component_id, tenant_id) REFERENCES public.pay_component (id, tenant_id) ON DELETE RESTRICT,
  CONSTRAINT attendance_close_allowance_effect_ck CHECK (effect IN ('earning', 'deduction')),
  CONSTRAINT attendance_close_allowance_period_ck CHECK (isfinite(period_from) AND isfinite(period_to) AND period_from <= period_to AND cardinality(dates) >= 1),
  CONSTRAINT attendance_close_allowance_evidence_ck CHECK (jsonb_typeof(evidence) = 'object'),
  CONSTRAINT attendance_close_allowance_withdrawn_ck CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL) AND (withdrawn_at IS NULL) = (withdrawn_reason IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX attendance_close_allowance_current_uq ON public.attendance_close_allowance (tenant_id, employment_id, policy_id, period_from) WHERE withdrawn_at IS NULL;
--> statement-breakpoint
CREATE INDEX attendance_close_allowance_company_idx ON public.attendance_close_allowance (tenant_id, company_id, period_from);
--> statement-breakpoint
CREATE INDEX attendance_close_allowance_component_idx ON public.attendance_close_allowance (pay_component_id);
--> statement-breakpoint
CREATE INDEX attendance_close_allowance_policy_idx ON public.attendance_close_allowance (policy_id);
--> statement-breakpoint
CREATE TABLE public.attendance_close_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  employment_id uuid NOT NULL,
  attendance_date date NOT NULL,
  company_id uuid NOT NULL,
  kind text NOT NULL,
  revision integer NOT NULL,
  job_id uuid NOT NULL,
  reason text,
  leave_request_id uuid,
  leave_action text,
  actor_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_close_event_close_fk FOREIGN KEY (tenant_id, employment_id, attendance_date)
    REFERENCES public.attendance_close (tenant_id, employment_id, attendance_date),
  CONSTRAINT attendance_close_event_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT attendance_close_event_kind_ck CHECK (CASE kind
    WHEN 'unlocked' THEN btrim(coalesce(reason, '')) <> '' AND leave_request_id IS NULL AND leave_action IS NULL
    WHEN 'leave_changed' THEN reason IS NULL AND leave_request_id IS NOT NULL AND leave_action IS NOT NULL
    ELSE false END)
);
--> statement-breakpoint
CREATE INDEX attendance_close_event_day_idx ON public.attendance_close_event (tenant_id, employment_id, attendance_date, created_at);
--> statement-breakpoint
CREATE UNIQUE INDEX attendance_close_event_leave_uq ON public.attendance_close_event (tenant_id, employment_id, attendance_date, job_id, leave_request_id, leave_action) WHERE kind = 'leave_changed';
--> statement-breakpoint
COMMENT ON COLUMN public.attendance_close_event.job_id IS 'The close the event belongs to. A leave change counts for a date only while its job is the one of the current result.';
--> statement-breakpoint
CREATE TABLE public.attendance_close_check (
  job_id uuid NOT NULL REFERENCES public.bulk_job(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  employment_id uuid NOT NULL,
  company_id uuid NOT NULL,
  created_by uuid NOT NULL,
  days jsonb NOT NULL,
  allowances jsonb NOT NULL DEFAULT '[]'::jsonb,
  open_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_close_check_pk PRIMARY KEY (job_id, employment_id, company_id),
  CONSTRAINT attendance_close_check_employment_fk FOREIGN KEY (employment_id, tenant_id) REFERENCES public.employment (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT attendance_close_check_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT attendance_close_check_json_ck CHECK (jsonb_typeof(days) = 'array' AND jsonb_typeof(allowances) = 'array' AND jsonb_typeof(open_items) = 'array')
);
--> statement-breakpoint
CREATE INDEX attendance_close_check_author_idx ON public.attendance_close_check (tenant_id, created_by, created_at);
--> statement-breakpoint
CREATE FUNCTION app.attendance_close_transition() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 NEW.updated_at := now();
 IF NEW.state = 'closing' AND NEW.attendance_date >= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN
  RAISE EXCEPTION 'Attendance can be closed only after the date is over' USING ERRCODE = '23514', CONSTRAINT = 'attendance_close_date_over';
 END IF;
 IF TG_OP = 'INSERT' THEN
  IF NEW.state = 'closing' AND NEW.revision = 0 AND NEW.closed_at IS NULL AND NEW.unlocked_at IS NULL THEN RETURN NEW; END IF;
 ELSIF (NEW.tenant_id, NEW.employment_id, NEW.attendance_date) IS NOT DISTINCT FROM (OLD.tenant_id, OLD.employment_id, OLD.attendance_date) THEN
  IF OLD.state IN ('open', 'unlocked') AND NEW.state = 'closing' AND NEW.revision = OLD.revision
   AND (NEW.closed_by, NEW.closed_at, NEW.unlocked_by, NEW.unlocked_at, NEW.unlock_reason) IS NOT DISTINCT FROM (OLD.closed_by, OLD.closed_at, OLD.unlocked_by, OLD.unlocked_at, OLD.unlock_reason) THEN RETURN NEW; END IF;
  IF OLD.state = 'closing' AND (NEW.job_id, NEW.company_id) IS NOT DISTINCT FROM (OLD.job_id, OLD.company_id) THEN
   -- Given up: back to what the date was before this job marked it.
   IF NEW.revision = OLD.revision AND NEW.state = (CASE WHEN OLD.revision = 0 THEN 'open' ELSE 'unlocked' END)
    AND (NEW.closed_by, NEW.closed_at, NEW.unlocked_by, NEW.unlocked_at, NEW.unlock_reason) IS NOT DISTINCT FROM (OLD.closed_by, OLD.closed_at, OLD.unlocked_by, OLD.unlocked_at, OLD.unlock_reason) THEN RETURN NEW; END IF;
   IF NEW.state = 'closed' AND NEW.revision = OLD.revision + 1 AND NEW.closed_by = app.current_user_id()
    AND EXISTS (SELECT 1 FROM public.attendance_close_result r WHERE r.tenant_id = NEW.tenant_id AND r.employment_id = NEW.employment_id
     AND r.attendance_date = NEW.attendance_date AND r.revision = NEW.revision AND r.job_id = NEW.job_id) THEN
    NEW.closed_at := now(); NEW.unlocked_by := NULL; NEW.unlocked_at := NULL; NEW.unlock_reason := NULL;
    RETURN NEW;
   END IF;
  END IF;
  IF OLD.state = 'closed' AND NEW.state = 'unlocked' AND (NEW.revision, NEW.job_id, NEW.company_id, NEW.closed_by, NEW.closed_at) IS NOT DISTINCT FROM (OLD.revision, OLD.job_id, OLD.company_id, OLD.closed_by, OLD.closed_at)
   AND NEW.unlocked_by = app.current_user_id() AND btrim(coalesce(NEW.unlock_reason, '')) <> '' THEN
   NEW.unlocked_at := now();
   RETURN NEW;
  END IF;
 END IF;
 RAISE EXCEPTION 'Attendance close state is not allowed' USING ERRCODE = '23514', CONSTRAINT = 'attendance_close_transition';
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.attendance_close_transition() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER attendance_close_transition BEFORE INSERT OR UPDATE ON public.attendance_close FOR EACH ROW EXECUTE FUNCTION app.attendance_close_transition();
--> statement-breakpoint
REVOKE ALL ON public.attendance_close, public.attendance_close_result, public.attendance_close_line, public.attendance_close_allowance, public.attendance_close_event, public.attendance_close_check FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.attendance_close TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.attendance_close_result, public.attendance_close_line, public.attendance_close_event TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.attendance_close_allowance TO ai_hr_app;
--> statement-breakpoint
GRANT UPDATE (withdrawn_by, withdrawn_at, withdrawn_reason) ON public.attendance_close_allowance TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.attendance_close_check TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.attendance_close ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.attendance_close_result ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.attendance_close_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.attendance_close_allowance ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.attendance_close_event ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.attendance_close_check ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY attendance_close_read ON public.attendance_close FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY attendance_close_insert ON public.attendance_close FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY attendance_close_update ON public.attendance_close FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY attendance_close_result_read ON public.attendance_close_result FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY attendance_close_result_insert ON public.attendance_close_result FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND closed_by = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY attendance_close_line_read ON public.attendance_close_line FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY attendance_close_line_insert ON public.attendance_close_line FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY attendance_close_allowance_read ON public.attendance_close_allowance FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY attendance_close_allowance_insert ON public.attendance_close_allowance FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND closed_by = (SELECT app.current_user_id()) AND withdrawn_at IS NULL);
--> statement-breakpoint
CREATE POLICY attendance_close_allowance_withdraw ON public.attendance_close_allowance FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND withdrawn_at IS NULL)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND withdrawn_by = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY attendance_close_event_read ON public.attendance_close_event FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY attendance_close_event_insert ON public.attendance_close_event FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND kind = 'unlocked' AND actor_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY attendance_close_check_author ON public.attendance_close_check FOR ALL
  USING (tenant_id = (SELECT app.current_tenant_id()) AND created_by = (SELECT app.current_user_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND created_by = (SELECT app.current_user_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE FUNCTION app.attendance_closed_days(p_employments uuid[], p_from date, p_to date) RETURNS TABLE (employment_id uuid, attendance_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT c.employment_id, c.attendance_date FROM public.attendance_close c
 WHERE c.tenant_id = (SELECT app.current_tenant_id()) AND c.employment_id = ANY (p_employments)
  AND c.attendance_date BETWEEN p_from AND p_to AND c.state IN ('closing', 'closed')
 ORDER BY c.employment_id, c.attendance_date;
$$;
--> statement-breakpoint
COMMENT ON FUNCTION app.attendance_closed_days(uuid[], date, date) IS 'Which dates of these employees are closed, yes or no only: everybody who writes attendance has to know, also an approver who reads nothing else of the employee.';
--> statement-breakpoint
CREATE FUNCTION app.guard_closed_attendance_day() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE hit date; ignored text[] := coalesce(TG_ARGV, '{}'::text[]);
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'Attendance is written at read committed only' USING ERRCODE = '25001', CONSTRAINT = 'attendance_closed';
 END IF;
 IF TG_OP = 'INSERT' THEN
  SELECT c.attendance_date INTO hit FROM new_rows n CROSS JOIN LATERAL (
   SELECT x.attendance_date FROM public.attendance_close x WHERE x.tenant_id = n.tenant_id AND x.employment_id = n.employment_id
    AND x.attendance_date = n.attendance_date AND x.state IN ('closing', 'closed') LIMIT 1) c LIMIT 1;
 ELSIF TG_OP = 'DELETE' THEN
  SELECT c.attendance_date INTO hit FROM old_rows o CROSS JOIN LATERAL (
   SELECT x.attendance_date FROM public.attendance_close x WHERE x.tenant_id = o.tenant_id AND x.employment_id = o.employment_id
    AND x.attendance_date = o.attendance_date AND x.state IN ('closing', 'closed') LIMIT 1) c LIMIT 1;
 ELSE
  SELECT c.attendance_date INTO hit FROM (
   SELECT n.tenant_id, n.employment_id, n.attendance_date FROM new_rows n
   UNION ALL SELECT o.tenant_id, o.employment_id, o.attendance_date FROM old_rows o) d CROSS JOIN LATERAL (
   SELECT x.attendance_date FROM public.attendance_close x WHERE x.tenant_id = d.tenant_id AND x.employment_id = d.employment_id
    AND x.attendance_date = d.attendance_date AND x.state IN ('closing', 'closed') LIMIT 1) c LIMIT 1;
  IF hit IS NOT NULL THEN
   -- Something in this statement is on a closed date: now compare what was recorded, row by row.
   SELECT c.attendance_date INTO hit FROM old_rows o FULL JOIN new_rows n ON n.id = o.id JOIN public.attendance_close c
    ON (c.tenant_id = o.tenant_id AND c.employment_id = o.employment_id AND c.attendance_date = o.attendance_date)
     OR (c.tenant_id = n.tenant_id AND c.employment_id = n.employment_id AND c.attendance_date = n.attendance_date)
    WHERE c.state IN ('closing', 'closed') AND (to_jsonb(n) - ignored) IS DISTINCT FROM (to_jsonb(o) - ignored)
    ORDER BY c.attendance_date LIMIT 1;
  END IF;
 END IF;
 IF hit IS NOT NULL THEN
  RAISE EXCEPTION 'Attendance of % is closed', hit USING ERRCODE = '23514', CONSTRAINT = 'attendance_closed', TABLE = TG_TABLE_NAME;
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION app.guard_closed_attendance_roster() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE hit date;
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'The roster is written at read committed only' USING ERRCODE = '25001', CONSTRAINT = 'attendance_closed';
 END IF;
 IF TG_OP = 'INSERT' THEN
  SELECT c.attendance_date INTO hit FROM new_rows n CROSS JOIN LATERAL (
   SELECT x.attendance_date FROM public.attendance_close x WHERE x.tenant_id = n.tenant_id AND x.employment_id = n.employment_id
    AND x.attendance_date = n.shift_date AND x.state IN ('closing', 'closed') LIMIT 1) c LIMIT 1;
 ELSIF TG_OP = 'DELETE' THEN
  SELECT c.attendance_date INTO hit FROM old_rows o CROSS JOIN LATERAL (
   SELECT x.attendance_date FROM public.attendance_close x WHERE x.tenant_id = o.tenant_id AND x.employment_id = o.employment_id
    AND x.attendance_date = o.shift_date AND x.state IN ('closing', 'closed') LIMIT 1) c LIMIT 1;
 ELSE
  -- A note, or the same shift written again, changes nothing of the date.
  SELECT c.attendance_date INTO hit FROM (
   SELECT p.tenant_id, p.employment_id, p.shift_date FROM old_rows o JOIN new_rows n ON n.id = o.id
   CROSS JOIN LATERAL (VALUES (o.tenant_id, o.employment_id, o.shift_date), (n.tenant_id, n.employment_id, n.shift_date)) p(tenant_id, employment_id, shift_date)
   WHERE (n.tenant_id, n.employment_id, n.shift_date, n.shift_id, n.is_rest_day) IS DISTINCT FROM (o.tenant_id, o.employment_id, o.shift_date, o.shift_id, o.is_rest_day)) d CROSS JOIN LATERAL (
   SELECT x.attendance_date FROM public.attendance_close x WHERE x.tenant_id = d.tenant_id AND x.employment_id = d.employment_id
    AND x.attendance_date = d.shift_date AND x.state IN ('closing', 'closed') LIMIT 1) c LIMIT 1;
 END IF;
 IF hit IS NOT NULL THEN
  RAISE EXCEPTION 'Attendance of % is closed', hit USING ERRCODE = '23514', CONSTRAINT = 'attendance_closed', TABLE = TG_TABLE_NAME;
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
-- The dated shift of an employee: refused when the entry is the one in force on a closed date (the newest that starts on or before it).
-- Closing a period at the day before its successor (valid_to) moves no date: the successor's own row does, and that one is asked.
CREATE FUNCTION app.guard_closed_attendance_arrangement() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE hit date; changed jsonb;
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'A dated shift is written at read committed only' USING ERRCODE = '25001', CONSTRAINT = 'attendance_closed';
 END IF;
 IF TG_OP = 'INSERT' THEN
  SELECT jsonb_agg(jsonb_build_array(n.tenant_id, n.employment_id, n.valid_from, n.id)) INTO changed FROM new_rows n WHERE n.superseded_at IS NULL;
 ELSIF TG_OP = 'DELETE' THEN
  SELECT jsonb_agg(jsonb_build_array(o.tenant_id, o.employment_id, o.valid_from, o.id)) INTO changed FROM old_rows o WHERE o.superseded_at IS NULL;
 ELSE
  SELECT jsonb_agg(jsonb_build_array(p.tenant_id, p.employment_id, p.valid_from, p.id)) INTO changed FROM old_rows o JOIN new_rows n ON n.id = o.id
  CROSS JOIN LATERAL (VALUES (o.tenant_id, o.employment_id, o.valid_from, o.id, o.superseded_at IS NULL), (n.tenant_id, n.employment_id, n.valid_from, n.id, n.superseded_at IS NULL)) p(tenant_id, employment_id, valid_from, id, live)
  WHERE p.live AND (n.tenant_id, n.employment_id, n.valid_from, n.shift_id, n.shift_type, n.superseded_at IS NULL) IS DISTINCT FROM (o.tenant_id, o.employment_id, o.valid_from, o.shift_id, o.shift_type, o.superseded_at IS NULL);
 END IF;
 IF changed IS NOT NULL THEN
  SELECT c.attendance_date INTO hit FROM jsonb_array_elements(changed) e(v) JOIN public.attendance_close c
   ON c.tenant_id = (e.v->>0)::uuid AND c.employment_id = (e.v->>1)::uuid AND c.attendance_date >= (e.v->>2)::date AND c.state IN ('closing', 'closed')
  WHERE NOT EXISTS (SELECT 1 FROM public.employment_shift_arrangement later WHERE later.tenant_id = c.tenant_id AND later.employment_id = c.employment_id
   AND later.superseded_at IS NULL AND later.id <> (e.v->>3)::uuid AND later.valid_from > (e.v->>2)::date AND later.valid_from <= c.attendance_date)
  ORDER BY c.attendance_date LIMIT 1;
 END IF;
 IF hit IS NOT NULL THEN
  RAISE EXCEPTION 'Attendance of % is closed', hit USING ERRCODE = '23514', CONSTRAINT = 'attendance_closed', TABLE = TG_TABLE_NAME;
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
-- Replacement Credit: a credit for a closed date cannot be added or reversed, because it decides whether that date's overtime is paid.
-- Using, restoring, expiring or paying out the credit later stays as it is.
CREATE FUNCTION app.guard_closed_attendance_credit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE hit date;
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'Replacement Credit is written at read committed only' USING ERRCODE = '25001', CONSTRAINT = 'attendance_closed';
 END IF;
 IF TG_OP = 'INSERT' THEN
  SELECT c.attendance_date INTO hit FROM new_rows n CROSS JOIN LATERAL (
   SELECT x.attendance_date FROM public.attendance_close x WHERE x.tenant_id = n.tenant_id AND x.employment_id = n.employment_id
    AND x.attendance_date = n.worked_date AND x.state IN ('closing', 'closed') LIMIT 1) c WHERE n.status <> 'reversed' LIMIT 1;
 ELSIF TG_OP = 'DELETE' THEN
  SELECT c.attendance_date INTO hit FROM old_rows o CROSS JOIN LATERAL (
   SELECT x.attendance_date FROM public.attendance_close x WHERE x.tenant_id = o.tenant_id AND x.employment_id = o.employment_id
    AND x.attendance_date = o.worked_date AND x.state IN ('closing', 'closed') LIMIT 1) c WHERE o.status <> 'reversed' LIMIT 1;
 ELSE
  SELECT c.attendance_date INTO hit FROM (
   SELECT p.tenant_id, p.employment_id, p.worked_date FROM old_rows o JOIN new_rows n ON n.id = o.id
   CROSS JOIN LATERAL (VALUES (o.tenant_id, o.employment_id, o.worked_date), (n.tenant_id, n.employment_id, n.worked_date)) p(tenant_id, employment_id, worked_date)
   WHERE (n.tenant_id, n.employment_id, n.worked_date, n.status = 'reversed') IS DISTINCT FROM (o.tenant_id, o.employment_id, o.worked_date, o.status = 'reversed')) d CROSS JOIN LATERAL (
   SELECT x.attendance_date FROM public.attendance_close x WHERE x.tenant_id = d.tenant_id AND x.employment_id = d.employment_id
    AND x.attendance_date = d.worked_date AND x.state IN ('closing', 'closed') LIMIT 1) c LIMIT 1;
 END IF;
 IF hit IS NOT NULL THEN
  RAISE EXCEPTION 'Attendance of % is closed', hit USING ERRCODE = '23514', CONSTRAINT = 'attendance_closed', TABLE = TG_TABLE_NAME;
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_closed_attendance_day(), app.guard_closed_attendance_roster(), app.guard_closed_attendance_arrangement(), app.guard_closed_attendance_credit() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_insert AFTER INSERT ON public.attendance REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_update AFTER UPDATE ON public.attendance REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day('check_in_lat', 'check_in_lng', 'check_in_clocking_location_id', 'check_in_distance_m', 'check_in_geofence_status', 'check_in_radius_m', 'check_in_method', 'check_out_lat', 'check_out_lng', 'check_out_clocking_location_id', 'check_out_distance_m', 'check_out_geofence_status', 'check_out_radius_m', 'check_out_method');
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_delete AFTER DELETE ON public.attendance REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_insert AFTER INSERT ON public.attendance_punch REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_update AFTER UPDATE ON public.attendance_punch REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day('method', 'lat', 'lng', 'clocking_location_id', 'distance_m', 'geofence_status', 'radius_m', 'clock_capture_id');
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_delete AFTER DELETE ON public.attendance_punch REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_insert AFTER INSERT ON public.attendance_correction REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_update AFTER UPDATE ON public.attendance_correction REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_delete AFTER DELETE ON public.attendance_correction REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_insert AFTER INSERT ON public.attendance_day_adjustment REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_update AFTER UPDATE ON public.attendance_day_adjustment REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day('updated_at');
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_delete AFTER DELETE ON public.attendance_day_adjustment REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_insert AFTER INSERT ON public.attendance_overtime_source REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_update AFTER UPDATE ON public.attendance_overtime_source REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_delete AFTER DELETE ON public.attendance_overtime_source REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_day();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_insert AFTER INSERT ON public.roster_assignment REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_roster();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_update AFTER UPDATE ON public.roster_assignment REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_roster();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_delete AFTER DELETE ON public.roster_assignment REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_roster();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_insert AFTER INSERT ON public.employment_shift_arrangement REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_arrangement();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_update AFTER UPDATE ON public.employment_shift_arrangement REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_arrangement();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_delete AFTER DELETE ON public.employment_shift_arrangement REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_arrangement();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_insert AFTER INSERT ON public.toil_accrual REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_credit();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_update AFTER UPDATE ON public.toil_accrual REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_credit();
--> statement-breakpoint
CREATE TRIGGER zz_attendance_closed_delete AFTER DELETE ON public.toil_accrual REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION app.guard_closed_attendance_credit();
--> statement-breakpoint
-- Which transactions have written one of these tables and have not ended. A writer keeps its table lock until it ends, so after the
-- marks are committed this is the complete list of those whose trigger may not have seen them. Nobody is waited for by a lock.
CREATE FUNCTION app.attendance_close_writers() RETURNS text[] LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(DISTINCT l.virtualtransaction), '{}'::text[]) FROM pg_catalog.pg_locks l
 WHERE l.locktype = 'relation' AND l.granted AND l.pid IS DISTINCT FROM pg_backend_pid()
  AND l.database = (SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname = current_database())
  AND l.mode IN ('RowExclusiveLock', 'ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock')
  AND l.relation = ANY (ARRAY['public.attendance'::regclass, 'public.attendance_punch'::regclass, 'public.attendance_correction'::regclass,
   'public.attendance_day_adjustment'::regclass, 'public.attendance_overtime_source'::regclass, 'public.roster_assignment'::regclass,
   'public.employment_shift_arrangement'::regclass, 'public.toil_accrual'::regclass, 'public.leave_request'::regclass,
   'public.leave_request_date'::regclass, 'public.attendance_close_event'::regclass]::oid[]);
$$;
--> statement-breakpoint
-- What a date's result was worked out from, as one value: the day, its clockings, requests, Roster or Exempt correction, recorded
-- overtime, rostered and dated shift, approved leave and Replacement Credit. Settings (shifts, rules, groups, holidays) are not part of
-- it: the close compares the whole answer as well, and the digest says which of the two changed. Every column is named, so that a column
-- a later release adds changes no digest; test/attendance-close-digest-77cc26d7-db.test.ts asks for a decision on each new one. Words
-- (reasons, remarks) and who did it are left out: they give no other result. Runs with the reader's own row rules.
CREATE FUNCTION app.attendance_source_digests(p_employments uuid[], p_dates date[]) RETURNS TABLE (employment_id uuid, attendance_date date, digest text)
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 WITH asked AS MATERIALIZED (
  SELECT DISTINCT a.e, a.d FROM unnest(p_employments, p_dates) a(e, d)
 ), span AS MATERIALIZED (
  SELECT min(a.d) AS f, max(a.d) AS t, array_agg(DISTINCT a.e) AS ids FROM asked a
 ), fact AS (
  SELECT a.employment_id AS e, a.attendance_date AS d, 1 AS part, a.id::text AS k, jsonb_build_array(a.status, a.absence_reason, a.day_type, a.check_in_at, a.check_out_at, a.worked_minutes, a.ot_minutes, a.late_minutes,
    a.early_out_minutes, a.under_minutes, a.late_deduct_minutes, a.early_out_deduct_minutes, a.ot_flat_minutes, a.ot00_minutes, a.ot10_minutes, a.ot15_minutes, a.ot20_minutes, a.ot30_minutes, a.calc_trace,
    a.attested_work_correction_id, a.attested_work_context) AS v
  FROM public.attendance a WHERE a.tenant_id = (SELECT app.current_tenant_id()) AND a.employment_id = ANY ((SELECT s.ids FROM span s)::uuid[]) AND a.attendance_date BETWEEN (SELECT s.f FROM span s) AND (SELECT s.t FROM span s)
  UNION ALL
  SELECT p.employment_id, p.attendance_date, 2, p.id::text, jsonb_build_array(p.punch_at, p.direction)
  FROM public.attendance_punch p WHERE p.tenant_id = (SELECT app.current_tenant_id()) AND p.employment_id = ANY ((SELECT s.ids FROM span s)::uuid[]) AND p.attendance_date BETWEEN (SELECT s.f FROM span s) AND (SELECT s.t FROM span s) AND p.voided_at IS NULL
  UNION ALL
  SELECT c.employment_id, c.attendance_date, 3, c.id::text, jsonb_build_array(c.status, c.request_kind, c.admin_amendment, c.proposed_check_in, c.proposed_check_out, c.requested_ot_minutes, c.approved_ot_minutes, c.ot_approval_method,
    c.planned_start_time, c.planned_end_time, extract(epoch FROM c.applied_at), extract(epoch FROM c.decided_at), extract(epoch FROM c.cancelled_at), c.cancellation_kind, c.removal_punch_id, c.clock_changes, c.auto_preplanned_shift_id, c.overtime_application_id)
  FROM public.attendance_correction c WHERE c.tenant_id = (SELECT app.current_tenant_id()) AND c.employment_id = ANY ((SELECT s.ids FROM span s)::uuid[]) AND c.attendance_date BETWEEN (SELECT s.f FROM span s) AND (SELECT s.t FROM span s)
  UNION ALL
  SELECT j.employment_id, j.attendance_date, 4, j.id::text, jsonb_build_array(j.shift_id, j.day_kind, j.manual_ot_rows)
  FROM public.attendance_day_adjustment j WHERE j.tenant_id = (SELECT app.current_tenant_id()) AND j.employment_id = ANY ((SELECT s.ids FROM span s)::uuid[]) AND j.attendance_date BETWEEN (SELECT s.f FROM span s) AND (SELECT s.t FROM span s)
  UNION ALL
  SELECT o.employment_id, o.attendance_date, 5, o.id::text, jsonb_build_array(o.company_id, o.attendance_id, o.current_calculation_id, o.revision)
  FROM public.attendance_overtime_source o WHERE o.tenant_id = (SELECT app.current_tenant_id()) AND o.employment_id = ANY ((SELECT s.ids FROM span s)::uuid[]) AND o.attendance_date BETWEEN (SELECT s.f FROM span s) AND (SELECT s.t FROM span s)
  UNION ALL
  SELECT r.employment_id, r.shift_date, 6, r.id::text, jsonb_build_array(r.shift_id, r.is_rest_day)
  FROM public.roster_assignment r WHERE r.tenant_id = (SELECT app.current_tenant_id()) AND r.employment_id = ANY ((SELECT s.ids FROM span s)::uuid[]) AND r.shift_date BETWEEN (SELECT s.f FROM span s) AND (SELECT s.t FROM span s)
  UNION ALL
  SELECT t.employment_id, t.worked_date, 7, t.id::text, '{}'::jsonb
  FROM public.toil_accrual t WHERE t.tenant_id = (SELECT app.current_tenant_id()) AND t.employment_id = ANY ((SELECT s.ids FROM span s)::uuid[]) AND t.worked_date BETWEEN (SELECT s.f FROM span s) AND (SELECT s.t FROM span s) AND t.status <> 'reversed'
  UNION ALL
  SELECT l.employment_id, a.d, 8, l.id::text, jsonb_build_array(l.leave_type_id, l.start_date, l.end_date, l.days, l.duration_type, l.half_day_edge, l.half_shift_full_deduction, l.hours, l.from_time, l.to_time)
  FROM public.leave_request l JOIN asked a ON a.e = l.employment_id AND a.d BETWEEN l.start_date AND l.end_date
  WHERE l.tenant_id = (SELECT app.current_tenant_id()) AND l.employment_id = ANY ((SELECT s.ids FROM span s)::uuid[]) AND l.status = 'approved'
  UNION ALL
  SELECT x.subject_employment_id, x.leave_date, 9, x.id::text, jsonb_build_array(x.leave_request_id, x.days)
  FROM public.leave_request_date x WHERE x.tenant_id = (SELECT app.current_tenant_id()) AND x.subject_employment_id = ANY ((SELECT s.ids FROM span s)::uuid[]) AND x.leave_date BETWEEN (SELECT s.f FROM span s) AND (SELECT s.t FROM span s) AND x.status = 'approved'
  UNION ALL
  (SELECT DISTINCT ON (a.e, a.d) a.e, a.d, 10, m.id::text, jsonb_build_array(m.shift_type, m.shift_id)
  FROM asked a JOIN public.employment_shift_arrangement m ON m.employment_id = a.e AND m.valid_from <= a.d
  WHERE m.tenant_id = (SELECT app.current_tenant_id()) AND m.employment_id = ANY ((SELECT s.ids FROM span s)::uuid[]) AND m.superseded_at IS NULL
  ORDER BY a.e, a.d, m.valid_from DESC)
 )
 SELECT a.e, a.d, encode(sha256(convert_to(coalesce(string_agg(f.part::text || ':' || f.k || ':' || f.v::text, E'\n' ORDER BY f.part, f.k), ''), 'UTF8')), 'hex')
 FROM asked a LEFT JOIN fact f ON f.e = a.e AND f.d = a.d GROUP BY a.e, a.d;
$$;
--> statement-breakpoint
-- Approved, cancelled or replaced leave on a closed date: noted, never refused. The table lock makes this transaction one that
-- app.attendance_close_writers names, before it asks which dates are closed: a close that starts at the same moment waits for it and then
-- finds the leave changed. The note holds a key share lock on the closed date (foreign key), which closing and unlocking leave room for.
-- Approved Sick Leave can take dates out of approved Annual Leave (11220): one approval, told first as the replacement of the Annual Leave
-- and then as the approval of the Sick Leave. Such a date gets the first note only, which names both. now() is the time the transaction began.
CREATE FUNCTION app.mark_closed_attendance_leave(p_action text, p_changes jsonb) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE marked integer;
BEGIN
 IF p_action NOT IN ('approval', 'import', 'cancellation', 'replacement') THEN RAISE EXCEPTION 'Unknown leave change' USING ERRCODE = '22023'; END IF;
 LOCK TABLE public.attendance_close_event IN ROW EXCLUSIVE MODE;
 INSERT INTO public.attendance_close_event (tenant_id, employment_id, attendance_date, company_id, kind, revision, job_id, leave_request_id, leave_action, actor_user_id)
 SELECT c.tenant_id, c.employment_id, c.attendance_date, c.company_id, 'leave_changed', c.revision, c.job_id, l.id, p_action, app.current_user_id()
 FROM jsonb_array_elements(p_changes) e(v) JOIN public.leave_request l ON l.id = (e.v->>'requestId')::uuid AND l.tenant_id = app.current_tenant_id()
 JOIN public.attendance_close c ON c.tenant_id = l.tenant_id AND c.employment_id = l.employment_id AND c.state IN ('closing', 'closed')
  AND c.attendance_date BETWEEN l.start_date AND l.end_date AND c.attendance_date = ANY (ARRAY(SELECT jsonb_array_elements_text(e.v->'dates'))::date[])
 WHERE p_action <> 'approval' OR NOT EXISTS (SELECT 1 FROM public.attendance_close_event n WHERE n.tenant_id = c.tenant_id AND n.employment_id = c.employment_id
  AND n.attendance_date = c.attendance_date AND n.job_id = c.job_id AND n.kind = 'leave_changed' AND n.leave_action = 'replacement' AND n.created_at = now())
 ON CONFLICT (tenant_id, employment_id, attendance_date, job_id, leave_request_id, leave_action) WHERE kind = 'leave_changed' DO NOTHING;
 GET DIAGNOSTICS marked = ROW_COUNT;
 RETURN marked;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.attendance_closed_days(uuid[], date, date), app.attendance_close_writers(), app.attendance_source_digests(uuid[], date[]), app.mark_closed_attendance_leave(text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.attendance_closed_days(uuid[], date, date), app.attendance_close_writers(), app.attendance_source_digests(uuid[], date[]), app.mark_closed_attendance_leave(text, jsonb) TO ai_hr_app;
--> statement-breakpoint
-- OFFSET 0 keeps the question for the attendance row a question by its key, asked only for a record of another company. Without it the planner may
-- answer it from a hash of the whole attendance table, whose own rule asks a function for every row: for the HR Admin of one company that took
-- 8.5 s at 120,000 records (test/attendance-close-11230-timing.test.ts).
ALTER POLICY overtime_source_subject ON public.attendance_overtime_source
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])
    OR EXISTS (SELECT 1 FROM public.attendance a WHERE a.tenant_id = attendance_overtime_source.tenant_id AND a.employment_id = attendance_overtime_source.employment_id AND a.attendance_date = attendance_overtime_source.attendance_date OFFSET 0)))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])
    OR EXISTS (SELECT 1 FROM public.attendance a WHERE a.tenant_id = attendance_overtime_source.tenant_id AND a.employment_id = attendance_overtime_source.employment_id AND a.attendance_date = attendance_overtime_source.attendance_date OFFSET 0)));
--> statement-breakpoint
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner) VALUES
 ('attendance_close_check',NULL,'creator','{"companyIds":"array","employmentIds":"array?","from":"string","to":"string"}'::jsonb,1048576,false),
 ('attendance_close',NULL,'tenant_queue','{"checkId":"string","accept":"array"}'::jsonb,1048576,false);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
