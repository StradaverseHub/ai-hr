-- 10490 — Payroll > Transaction Submission: check before transfer, return after confirming, closing the rows left over and
-- Transfer Failed (board 6e7d2d2f, plan revision 2, stage 2). Appends to 10180, 10210 and 10480 (never edited).
--
-- A. Check before transfer. payroll_txn_submission_check is the latest check of a submission (who ran it, the version of
--    the submission it looked at, its background job); payroll_txn_submission_check_line holds what it found for each row
--    not yet transferred: the reason it cannot be transferred (null = valid), the amount it would be paid and an
--    Individual Transaction of the same employee, Pay Item and amount already in the month. Read and written by the
--    company's payroll administrators only: the submitter never sees an amount a Pay Item prices. The bulk-job kind
--    'payroll_txn_submission_check' (default lane) fills it and writes no payroll row. A transfer is started from a
--    finished check of the submission as it stands, names itself on it (transfer_job_id) and leaves out the rows it refused.
-- B. Statuses. 'transfer_failed': a transfer ran and no row went through; it can be transferred again or returned.
--    'confirmed' and 'transfer_failed' can go back to 'returned' while no row has been transferred. 'returned' can be
--    rejected by a payroll administrator, so that a submission whose submitter has left does not stay open for good.
-- C. Closing the rest. A payroll administrator closes the rows of a partly transferred submission that will not be
--    transferred, with a reason, kept on each row; rest_closed_at on the submission then ends it: a closed row is never
--    transferred and nothing on the submission changes again.
-- D. app.payroll_txn_submission_jobs tells any payroll administrator of the company whether a transfer or check of a
--    submission is running (a background job's own row is readable by the person who started it only).
-- E. app.payroll_txn_submission_removed names the transferred rows whose payroll transaction was deleted since, so the page
--    does not go on saying they are in payroll. A submitter cannot read payroll transactions, so it answers for them too.
--
-- Additive for rows: new nullable columns, two new tables, one bulk_job_kind row, two CHECK lists that gain values. No row
-- is written. The two guards and the duplicates definer are replaced under the same names. Existing payroll tables are
-- read, never changed. Writers reviewed: core/payroll-txn-submission.ts, core/payroll-txn-submission-transfer.ts and
-- core/payroll-txn-submission-retention.ts. Applies as the restricted owner.

-- ── B. Statuses and actions ──
ALTER TABLE public.payroll_txn_submission DROP CONSTRAINT payroll_txn_submission_status_check;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission ADD CONSTRAINT payroll_txn_submission_status_check CHECK (status IN ('draft','submitted','in_review',
  'returned','resubmitted','confirmed','transfer_failed','partly_transferred','transferred','rejected','withdrawn'));
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_action DROP CONSTRAINT payroll_txn_submission_action_action_check;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_action ADD CONSTRAINT payroll_txn_submission_action_action_check CHECK (action IN ('created','saved',
  'imported','attached','submitted','resubmitted','withdrawn','review_started','returned','rejected','confirmed','checked','transfer_started',
  'transferred','partly_transferred','transfer_failed','rest_closed'));
--> statement-breakpoint

-- ── C. The rows that will not be transferred ──
ALTER TABLE public.payroll_txn_submission ADD COLUMN rest_closed_at timestamptz;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission ADD CONSTRAINT payroll_txn_submission_rest_closed_check
  CHECK (rest_closed_at IS NULL OR status = 'partly_transferred');
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_line
  ADD COLUMN closed_reason text,
  ADD COLUMN closed_by uuid REFERENCES public.app_user(id),
  ADD COLUMN closed_at timestamptz;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_line ADD CONSTRAINT payroll_txn_submission_line_closed_check CHECK (
  (closed_at IS NULL AND closed_by IS NULL AND closed_reason IS NULL)
  OR (closed_at IS NOT NULL AND closed_by IS NOT NULL AND length(closed_reason) BETWEEN 1 AND 1000 AND txn_id IS NULL));
--> statement-breakpoint
-- Individual Transaction shows which submission a row came from: one read by the ids of the rows on screen.
CREATE INDEX payroll_txn_submission_line_txn_idx ON public.payroll_txn_submission_line (txn_id) WHERE txn_id IS NOT NULL;
--> statement-breakpoint

-- ── A. Check before transfer ──
CREATE TABLE public.payroll_txn_submission_check (
  submission_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  company_id uuid NOT NULL,
  submitter_user_id uuid NOT NULL,
  submission_version integer NOT NULL CHECK (submission_version > 0),
  job_id uuid NOT NULL,
  checked_by uuid NOT NULL REFERENCES public.app_user(id),
  -- As it was then: a payroll partner cannot read a colleague's person row.
  checked_by_name text CHECK (length(checked_by_name) <= 300),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  transfer_job_id uuid,
  CONSTRAINT payroll_txn_submission_check_submission_fk FOREIGN KEY (submission_id, tenant_id, company_id, submitter_user_id)
    REFERENCES public.payroll_txn_submission (id, tenant_id, company_id, submitted_by)
);
--> statement-breakpoint
CREATE TABLE public.payroll_txn_submission_check_line (
  line_id uuid PRIMARY KEY REFERENCES public.payroll_txn_submission_line(id) ON DELETE CASCADE,
  submission_id uuid NOT NULL REFERENCES public.payroll_txn_submission_check(submission_id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  company_id uuid NOT NULL,
  job_id uuid NOT NULL,
  problem text CHECK (problem IS NULL OR length(problem) BETWEEN 1 AND 60),
  amount numeric(12,2),
  same_txn_id uuid
);
--> statement-breakpoint
CREATE INDEX payroll_txn_submission_check_line_submission_idx ON public.payroll_txn_submission_check_line (submission_id, job_id);
--> statement-breakpoint
-- The caller's own logins as one set, for the rules below: 10480's app.payroll_txn_same_person answers about one login, which a
-- row rule would ask again for each row. A login without a person has only itself.
CREATE FUNCTION app.payroll_txn_own_logins() RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT coalesce(array_agg(u.id), '{}'::uuid[]) FROM public.app_user u
 WHERE u.tenant_id = app.current_tenant_id() AND (u.id = app.current_user_id() OR u.person_id = (SELECT mine.person_id FROM public.app_user mine
   WHERE mine.id = app.current_user_id() AND mine.tenant_id = app.current_tenant_id()))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_own_logins() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_own_logins() TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.payroll_txn_submission_check TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.payroll_txn_submission_check_line TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_check ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_check_read ON public.payroll_txn_submission_check FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_check_insert ON public.payroll_txn_submission_check FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])
   AND checked_by = (SELECT app.current_user_id()) AND submitter_user_id <> ALL ((SELECT app.payroll_txn_own_logins())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_check_update ON public.payroll_txn_submission_check FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])
   AND submitter_user_id <> ALL ((SELECT app.payroll_txn_own_logins())::uuid[]))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])
   AND submitter_user_id <> ALL ((SELECT app.payroll_txn_own_logins())::uuid[]));
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_check_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_check_line_read ON public.payroll_txn_submission_check_line FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_check_line_insert ON public.payroll_txn_submission_check_line FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_check_line_update ON public.payroll_txn_submission_check_line FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]));
--> statement-breakpoint
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES ('payroll_txn_submission_check',NULL,'none','{"submissionId":"string"}'::jsonb,1024,false);
--> statement-breakpoint

-- ── D. Whether a transfer or a check is running ──
CREATE FUNCTION app.payroll_txn_submission_jobs(p_submission uuid) RETURNS TABLE(transfer_running boolean, check_running boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT EXISTS (SELECT 1 FROM public.bulk_job j WHERE j.id = x.transfer_job_id AND j.tenant_id = x.tenant_id AND j.kind = 'payroll_txn_submission_transfer'
     AND j.state IN ('queued','preparing','running','finalizing','discarding')),
   EXISTS (SELECT 1 FROM public.payroll_txn_submission_check k JOIN public.bulk_job j ON j.id = k.job_id AND j.tenant_id = k.tenant_id
     AND j.kind = 'payroll_txn_submission_check' WHERE k.submission_id = x.id AND j.state IN ('queued','preparing','running','finalizing','discarding'))
 FROM public.payroll_txn_submission x
 WHERE x.id = p_submission AND x.tenant_id = app.current_tenant_id() AND x.company_id = ANY (app.payroll_admin_company_ids())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_jobs(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submission_jobs(uuid) TO ai_hr_app;
--> statement-breakpoint

-- ── E. Rows whose transaction was deleted from Individual Transaction ──
CREATE FUNCTION app.payroll_txn_submission_removed(p_submission uuid, p_lines uuid[]) RETURNS SETOF uuid
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT l.id FROM public.payroll_txn_submission x JOIN public.payroll_txn_submission_line l ON l.submission_id = x.id
 WHERE x.id = p_submission AND x.tenant_id = app.current_tenant_id() AND (x.submitted_by = app.current_user_id() OR x.company_id = ANY (app.payroll_admin_company_ids()))
   AND l.id = ANY (p_lines) AND l.txn_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.payroll_individual_txn t WHERE t.id = l.txn_id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_removed(uuid, uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submission_removed(uuid, uuid[]) TO ai_hr_app;
--> statement-breakpoint

-- ── The status machine and the row guard ──
-- 10480's, plus: Transfer Failed; a confirmed submission goes back to its submitter while no row has been transferred;
-- the rows left over are closed once and for all; and neither happens while a transfer runs.
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid := app.current_user_id(); v_ok boolean := false; v_leaves boolean;
BEGIN
 IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.company_id <> OLD.company_id OR NEW.submitted_by <> OLD.submitted_by
    OR NEW.reference <> OLD.reference OR NEW.ref_year <> OLD.ref_year OR NEW.ref_seq <> OLD.ref_seq OR NEW.created_at <> OLD.created_at THEN
   RAISE EXCEPTION 'A submission''s identity cannot change.' USING ERRCODE = '42501';
 END IF;
 IF (NEW.pay_period <> OLD.pay_period OR NEW.payroll_cycle_id IS DISTINCT FROM OLD.payroll_cycle_id)
    AND NOT coalesce(v_user = OLD.submitted_by AND OLD.status IN ('draft','returned') AND NEW.status = OLD.status, false) THEN
   RAISE EXCEPTION 'The payroll month and cycle cannot be changed now.' USING ERRCODE = '42501';
 END IF;
 IF v_user IS NULL AND OLD.purged_at IS NULL AND NEW.purged_at IS NOT NULL AND NEW.status = OLD.status
    AND pg_catalog.pg_has_role(session_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission'::regclass), 'USAGE')
    AND pg_catalog.pg_has_role(current_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission'::regclass), 'USAGE') THEN
   RETURN NEW;
 END IF;
 IF OLD.purged_at IS NOT NULL OR NEW.purged_at IS NOT NULL THEN
   RAISE EXCEPTION 'This submission was removed under the retention rule.' USING ERRCODE = '42501';
 END IF;
 IF OLD.rest_closed_at IS NOT NULL THEN
   RAISE EXCEPTION 'The remaining rows of this submission were closed.' USING ERRCODE = '42501';
 END IF;
 IF NEW.version <> OLD.version + 1 THEN
   RAISE EXCEPTION 'This submission changed since it was opened.' USING ERRCODE = '40001';
 END IF;
 IF v_user = OLD.submitted_by THEN
   v_ok := (OLD.status, NEW.status) IN (('draft','draft'),('draft','submitted'),('draft','withdrawn'),('returned','returned'),
     ('returned','resubmitted'),('submitted','withdrawn'),('resubmitted','withdrawn'));
   IF v_ok AND (OLD.status, NEW.status) IN (('draft','submitted'),('returned','resubmitted')) THEN
     IF NEW.round <> OLD.round + 1 OR app.payroll_txn_submission_record_use(OLD.id) = 0
        OR EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = OLD.id
          AND l.component_id NOT IN (SELECT i.component_id FROM app.payroll_txn_submit_items(OLD.company_id) i)) THEN
       RAISE EXCEPTION 'This submission holds a Pay Item that is not permitted for the company.' USING ERRCODE = '42501';
     END IF;
   ELSIF NEW.late IS DISTINCT FROM OLD.late OR NEW.cutoff_on IS DISTINCT FROM OLD.cutoff_on THEN
     v_ok := false;
   END IF;
 ELSIF OLD.company_id = ANY (app.payroll_txn_review_company_ids()) THEN
   v_ok := (OLD.status, NEW.status) IN (('submitted','in_review'),('resubmitted','in_review'),('in_review','returned'),
     ('in_review','rejected'),('in_review','confirmed'),('returned','rejected'),('confirmed','confirmed'),('confirmed','transferred'),
     ('confirmed','partly_transferred'),('confirmed','transfer_failed'),('confirmed','returned'),('transfer_failed','transfer_failed'),
     ('transfer_failed','transferred'),('transfer_failed','partly_transferred'),('transfer_failed','returned'),
     ('partly_transferred','partly_transferred'),('partly_transferred','transferred'))
     AND NEW.late IS NOT DISTINCT FROM OLD.late AND NEW.cutoff_on IS NOT DISTINCT FROM OLD.cutoff_on;
   v_leaves := (NEW.status = 'returned' AND OLD.status IN ('confirmed','transfer_failed')) OR NEW.rest_closed_at IS NOT NULL;
   IF v_ok AND v_leaves AND coalesce((SELECT j.transfer_running FROM app.payroll_txn_submission_jobs(OLD.id) j), true) THEN
     RAISE EXCEPTION 'A transfer of this submission is running.' USING ERRCODE = '42501';
   END IF;
   IF v_ok AND NEW.status = 'returned' AND EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = OLD.id AND l.txn_id IS NOT NULL) THEN
     RAISE EXCEPTION 'Rows of this submission were already transferred.' USING ERRCODE = '42501';
   END IF;
   IF v_ok AND NEW.rest_closed_at IS NOT NULL AND EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = OLD.id
       AND l.txn_id IS NULL AND l.closed_at IS NULL) THEN
     RAISE EXCEPTION 'Every remaining row is closed with a reason first.' USING ERRCODE = '42501';
   END IF;
   IF v_ok AND app.payroll_txn_same_person(OLD.submitted_by) THEN
     RAISE EXCEPTION 'You sent this submission yourself.' USING ERRCODE = '42501';
   END IF;
   IF v_ok AND app.payroll_txn_submission_own_pay(OLD.id) THEN
     RAISE EXCEPTION 'This submission contains your own pay.' USING ERRCODE = '42501';
   END IF;
 END IF;
 IF NOT coalesce(v_ok, false) THEN
   RAISE EXCEPTION 'This change to the submission is not allowed.' USING ERRCODE = '42501';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- 10480's row guard, plus: a closed row never changes again, and a row is closed only on a partly transferred submission by
-- the person closing it.
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_line_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.payroll_txn_submission_line; v_status text; v_user uuid := app.current_user_id();
BEGIN
 IF TG_OP = 'DELETE' AND v_user IS NULL
    AND pg_catalog.pg_has_role(session_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission_line'::regclass), 'USAGE')
    AND pg_catalog.pg_has_role(current_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission_line'::regclass), 'USAGE') THEN
   RETURN OLD;
 END IF;
 IF TG_OP = 'DELETE' THEN v_row := OLD; ELSE v_row := NEW; END IF;
 IF TG_OP = 'UPDATE' AND (NEW.id <> OLD.id OR NEW.submission_id <> OLD.submission_id) THEN
   RAISE EXCEPTION 'A transaction row stays in its submission.' USING ERRCODE = '42501';
 END IF;
 SELECT s.status INTO v_status FROM public.payroll_txn_submission s WHERE s.id = v_row.submission_id FOR SHARE;
 IF TG_OP = 'UPDATE' AND v_status IN ('confirmed','transfer_failed','partly_transferred') AND v_row.company_id = ANY (app.payroll_txn_review_company_ids())
    AND NOT app.payroll_txn_same_person(v_row.submitter_user_id)
    AND (NEW.id, NEW.tenant_id, NEW.submission_id, NEW.company_id, NEW.submitter_user_id, NEW.line_no, NEW.employment_id, NEW.employee_code, NEW.employee_name, NEW.component_id,
         NEW.txn_date, NEW.unit, NEW.quantity, NEW.amount, NEW.remarks, NEW.source, NEW.import_row, NEW.created_at,
         NEW.duplicate_of_submission_id, NEW.duplicate_of_reference, NEW.duplicate_of_txn_id)
        IS NOT DISTINCT FROM
        (OLD.id, OLD.tenant_id, OLD.submission_id, OLD.company_id, OLD.submitter_user_id, OLD.line_no, OLD.employment_id, OLD.employee_code, OLD.employee_name, OLD.component_id,
         OLD.txn_date, OLD.unit, OLD.quantity, OLD.amount, OLD.remarks, OLD.source, OLD.import_row, OLD.created_at,
         OLD.duplicate_of_submission_id, OLD.duplicate_of_reference, OLD.duplicate_of_txn_id)
    AND OLD.txn_id IS NULL AND OLD.closed_at IS NULL
    AND (NEW.closed_at IS NULL OR (v_status = 'partly_transferred' AND NEW.closed_by = v_user)) THEN
   RETURN NEW;
 END IF;
 IF v_user = v_row.submitter_user_id AND v_status IN ('draft','returned')
    AND (TG_OP <> 'UPDATE' OR (NEW.txn_id IS NULL AND NEW.transferred_at IS NULL AND NEW.transfer_error IS NULL AND NEW.closed_at IS NULL)) THEN
   IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
   RETURN NEW;
 END IF;
 RAISE EXCEPTION 'These transaction rows cannot be changed now.' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint

-- 10210's possible duplicates, with Transfer Failed among the submissions still to be paid, and without closed rows, which never are.
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_duplicates(p_submission uuid)
 RETURNS TABLE(line_id uuid, other_submission_id uuid, other_reference text, other_txn_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 WITH me AS (
   SELECT x.id, x.tenant_id, x.company_id, x.pay_period FROM public.payroll_txn_submission x
   WHERE x.id = p_submission AND x.tenant_id = app.current_tenant_id() AND x.submitted_by = app.current_user_id()
     AND x.company_id = ANY (app.payroll_txn_submit_company_ids())
 ), mine AS (
   SELECT l.id, l.employment_id, l.component_id, l.amount, l.quantity FROM public.payroll_txn_submission_line l JOIN me ON l.submission_id = me.id
 ), others AS (
   SELECT ol.employment_id, ol.component_id, ol.amount, ol.quantity, o.id AS sid, o.reference, NULL::uuid AS tid, o.created_at AS at, 0 AS pri
   FROM me JOIN public.payroll_txn_submission o ON o.tenant_id = me.tenant_id AND o.company_id = me.company_id AND o.pay_period = me.pay_period
     AND o.id <> me.id AND o.status IN ('submitted','in_review','resubmitted','confirmed','transfer_failed','partly_transferred','transferred')
   JOIN public.payroll_txn_submission_line ol ON ol.submission_id = o.id AND ol.closed_at IS NULL
   WHERE ol.employment_id IN (SELECT employment_id FROM mine)
 ), runs AS (
   SELECT b.id FROM me JOIN public.payroll_batch b ON b.tenant_id = me.tenant_id AND b.company_id = me.company_id AND b.pay_period = me.pay_period
 ), txns AS (
   SELECT t.employment_id, t.component_id, t.amount, t.quantity, NULL::uuid AS sid, NULL::text AS reference, t.id AS tid, t.created_at AS at, 1 AS pri
   FROM me JOIN public.payroll_individual_txn t ON t.tenant_id = me.tenant_id
   WHERE t.component_id IS NOT NULL AND t.employment_id IN (SELECT employment_id FROM mine)
     AND (t.batch_id IN (SELECT id FROM runs) OR (t.batch_id IS NULL AND t.company_id = me.company_id AND t.pay_period = me.pay_period))
     AND NOT (t.source IS NOT DISTINCT FROM 'submission' AND t.source_ref IN (SELECT id::text FROM mine))
 )
 SELECT DISTINCT ON (m.id) m.id, c.sid, c.reference, c.tid
 FROM mine m JOIN (SELECT * FROM others UNION ALL SELECT * FROM txns) c
   ON c.employment_id = m.employment_id AND c.component_id = m.component_id
  AND CASE WHEN m.amount IS NOT NULL THEN c.amount = m.amount ELSE m.quantity IS NOT NULL AND c.quantity = m.quantity END
 ORDER BY m.id, c.pri, c.at, c.sid, c.tid
$$;
