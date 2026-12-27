-- 10640: one overtime application for several dates (board 9f7e15ef, stage 2).
--
-- An employee may ask for overtime on up to 14 dates at once. Every date stays its own attendance_correction row with its own
-- workflow, decision and history, exactly as a single date is today. This migration adds what holds those rows together:
--
--  1. overtime_application: one row per application, inserted with its dates in one transaction and never changed. It holds the
--     first and last date asked for, the reason and remark, who sent it and whether it was sent on the employee's behalf.
--  2. attendance_correction.overtime_application_id: the application a date was sent in. NULL on every existing row and on
--     every row the phone, the assistant, the auto pre-planned job and the previous web version write; NULL means "an
--     application of its own". No backfill. The foreign key carries the tenant and the employment, so a date can never
--     belong to another customer's or another employee's application. The 0592 guard refuses a change on a routed row.
--  3. attendance_correction_attachment.overtime_application_id: the one supporting file of an application is stored once, on its
--     first date, and names the application, so it can be opened from any of its dates. NULL on every existing file.
--  4. app.overtime_closed_pay_months(): which closed pay months an employment has a payslip in around some dates, with the
--     cut-off settings that place a date in a pay month. The form warns that payroll for a past date is closed; an employee
--     and a manager cannot read those settings themselves. Read only: it takes no lock (the 0602 reader locks the runs),
--     returns no amount and no run identity, and answers only for an employment the caller can already see: one in a company
--     they administer (app.employment_admin_maps, 7760) or one they are related to (app.access_visible_employment_ids, 7240),
--     each set read once, as in 10420. A payslip a later import replaced does not count (app.payroll_history_effective_ids,
--     one call for the closed payslips around the dates). No access function runs per employment or per payslip (the access
--     primitive sweep, docs/adr/2026-12-14-access-primitive-sweep.md, Part 3.1).
--
-- Access. The application is read and inserted by whoever can see the employment, the same rule as its dates; the caller can
-- only name themselves as the sender. An approver outside the reporting line reads the dates that are theirs to decide and
-- NOT the application, because its first and last date could tell them about a date that is not theirs. The file is readable
-- by whoever can read at least one date of the application: the lookup runs under the reader's own rules on
-- attendance_correction. It is a scalar lookup with LIMIT 1 and not an EXISTS on purpose: PostgreSQL may answer an EXISTS by
-- reading every request of every application under those rules first (4.3 s on the group fixture), and never does so for a
-- scalar lookup, which goes to the one application through its index. No function is called with a column of the row (ADR
-- 0181). SELECT and INSERT only: no UPDATE, no DELETE. Row security enabled, not forced, as on attendance_correction.
--
-- Locks: attendance_correction and its file table are held from ADD COLUMN to commit, for the check of a column that is NULL on
-- every row; lock_timeout keeps a busy table from queueing. Applies as the restricted owner. No existing policy, trigger,
-- grant, function or row changes.
--
-- Rollback: the previous web code ignores the new columns and table and handles each date by itself. To remove them, drop the
-- function, the file policy, the two columns and the table; every date stays.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE public.overtime_application (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  employment_id uuid NOT NULL,
  from_date date NOT NULL,
  to_date date NOT NULL,
  reason text NOT NULL,
  remark text,
  submitted_by_user_id uuid NOT NULL,
  on_behalf boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT overtime_application_dates_ck CHECK (to_date >= from_date AND to_date - from_date < 14),
  CONSTRAINT overtime_application_employment_fk FOREIGN KEY (employment_id, tenant_id)
    REFERENCES public.employment (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT overtime_application_subject_uq UNIQUE (id, tenant_id, employment_id)
);
--> statement-breakpoint
CREATE INDEX overtime_application_employment_idx ON public.overtime_application (tenant_id, employment_id);
--> statement-breakpoint
REVOKE ALL ON public.overtime_application FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.overtime_application TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.overtime_application ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY overtime_application_read ON public.overtime_application FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY overtime_application_insert ON public.overtime_application FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[])
  AND submitted_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
ALTER TABLE public.attendance_correction ADD COLUMN overtime_application_id uuid;
--> statement-breakpoint
ALTER TABLE public.attendance_correction ADD CONSTRAINT attendance_correction_overtime_application_fk
 FOREIGN KEY (overtime_application_id, tenant_id, employment_id)
 REFERENCES public.overtime_application (id, tenant_id, employment_id) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.attendance_correction VALIDATE CONSTRAINT attendance_correction_overtime_application_fk;
--> statement-breakpoint
CREATE INDEX attendance_correction_overtime_application_idx ON public.attendance_correction (overtime_application_id)
 WHERE overtime_application_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.attendance_correction_attachment ADD COLUMN overtime_application_id uuid;
--> statement-breakpoint
ALTER TABLE public.attendance_correction_attachment ADD CONSTRAINT attendance_correction_attachment_application_fk
 FOREIGN KEY (overtime_application_id, tenant_id, employment_id)
 REFERENCES public.overtime_application (id, tenant_id, employment_id) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.attendance_correction_attachment VALIDATE CONSTRAINT attendance_correction_attachment_application_fk;
--> statement-breakpoint
CREATE INDEX attendance_correction_attachment_application_idx ON public.attendance_correction_attachment (overtime_application_id)
 WHERE overtime_application_id IS NOT NULL;
--> statement-breakpoint
CREATE POLICY overtime_application_attachment_read ON public.attendance_correction_attachment FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND overtime_application_id IS NOT NULL AND (
  SELECT true FROM public.attendance_correction c WHERE c.overtime_application_id = attendance_correction_attachment.overtime_application_id
   AND c.tenant_id = attendance_correction_attachment.tenant_id LIMIT 1));
--> statement-breakpoint
CREATE FUNCTION app.overtime_closed_pay_months(p_employment uuid, p_from date, p_to date)
RETURNS TABLE (pay_period text, policy_config jsonb, cut_off_day integer, overtime_cut_off_day integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH subject AS MATERIALIZED (
  SELECT e.id,e.tenant_id,e.company_id,e.payroll_policy_id FROM public.employment e
  WHERE e.id=p_employment AND e.tenant_id=app.current_tenant_id() AND app.principal_snapshot_current()
 ), administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part WHERE EXISTS(SELECT 1 FROM subject)
 ), visible AS MATERIALIZED (
  SELECT s.id,s.tenant_id,s.payroll_policy_id FROM subject s CROSS JOIN administered a
  WHERE coalesce((a.part ? 'all') OR (a.part->'ids') ? s.company_id::text,false)
   OR s.id=ANY((SELECT app.access_visible_employment_ids())::uuid[])
 ), slip AS MATERIALIZED (
  SELECT ps.id,b.pay_period,b.company_id,v.tenant_id,v.payroll_policy_id FROM visible v
  JOIN public.payslip ps ON ps.employment_id=v.id AND ps.tenant_id=v.tenant_id
  JOIN public.payroll_batch b ON b.id=ps.batch_id AND b.tenant_id=v.tenant_id AND b.status='closed'
  WHERE b.pay_period>=to_char(p_from-interval '1 month','YYYY-MM') AND b.pay_period<=to_char(p_to+interval '2 months','YYYY-MM')
 ), effective AS MATERIALIZED (
  SELECT x.id FROM app.payroll_history_effective_ids(ARRAY(SELECT s.id FROM slip s)) AS x(id)
 )
 SELECT DISTINCT s.pay_period::text,
  CASE WHEN policy.status='active' THEN jsonb_build_object('cutOff',policy.config->'cutOff','frequency',policy.config->'frequency') END,
  cfg.cut_off_day, cfg.overtime_cut_off_day
 FROM slip s JOIN effective x ON x.id=s.id
 LEFT JOIN public.company_payroll_config cfg ON cfg.company_id=s.company_id AND cfg.tenant_id=s.tenant_id
 LEFT JOIN public.payroll_policy assigned ON assigned.id=s.payroll_policy_id AND assigned.tenant_id=s.tenant_id AND assigned.company_id=s.company_id
 LEFT JOIN public.payroll_policy policy ON policy.id=coalesce(assigned.id,cfg.default_payroll_policy_id) AND policy.tenant_id=s.tenant_id AND policy.company_id=s.company_id;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_closed_pay_months(uuid,date,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.overtime_closed_pay_months(uuid,date,date) TO ai_hr_app;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
