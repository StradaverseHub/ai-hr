-- 10210 — Payroll > Transaction Submission, the owner's answers of 19 December 2026 (board 6e7d2d2f, stage 1 follow-up).
-- Appends to 10180 (applied on staging; never edited).
--
-- A. Cut-off (Q3). payroll_txn_submission_setting holds each company's optional monthly cut-off day, kept by the
--    company's payroll administrators. A submission sent (or resent) after that day of its payroll month is accepted
--    and marked late (late, cutoff_on); it is never refused. The service works the day out with the HR date owner
--    (lib/hr-date.ts); the guard below lets late and cutoff_on change only when the submitter sends it.
-- B. Possible duplicates (Q5). app.payroll_txn_submission_duplicates(uuid) answers, for the caller's own submission
--    and in one statement, which of its rows match a row of another Submitted, Under Review, Resubmitted, Confirmed or
--    (partly) Transferred submission of the same company and payroll month, or an Individual Transaction row of that
--    month (same employee, Pay Item and amount, or quantity for a row its Pay Item prices). The service stores the
--    first match on the row (duplicate_of_*): a flag for the reviewer, never a refusal.
-- D. Retention (Q7, seven years). The nightly pass (scripts/review-sweep.ts, owner connection) removes the rows,
--    versions and attachments of submissions older than seven years and blanks the header's free text (purged_at). The
--    header itself stays as the anchor of its history rows (payroll_txn_submission_action), which follow the audit
--    rule and are not removed. The three 10180 guards are replaced to let only that owner-connection removal through:
--    no login on the session (app.current_user_id() IS NULL) and the session and current role both members of the
--    table owner (the 0579 test, inlined because the application role may not execute the owner helper).
-- E. Imports above 2,000 rows. The bulk-job kind 'payroll_txn_submission_import' (creator-exclusive: one running
--    import per person) adds an uploaded file of up to 20,000 rows to a draft in chunks; import_job_id names the
--    running import so the draft cannot be submitted half loaded.
--
-- Additive: one new table (row security, grants), new nullable or defaulted columns, one index, one new definer, three
-- replaced guard functions (same names, same triggers) and one bulk_job_kind row. No existing row is written.
-- Writers reviewed: core/payroll-txn-submission.ts, core/payroll-txn-submission-transfer.ts,
-- core/payroll-txn-submission-import-job.ts and core/payroll-txn-submission-retention.ts. Applies as the restricted owner.

CREATE TABLE public.payroll_txn_submission_setting (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  cutoff_day smallint CHECK (cutoff_day IS NULL OR cutoff_day BETWEEN 1 AND 31),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_txn_submission_setting_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT payroll_txn_submission_setting_uq UNIQUE (tenant_id, company_id)
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.payroll_txn_submission_setting TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_setting ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_setting_read ON public.payroll_txn_submission_setting FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (company_id = ANY ((SELECT app.payroll_txn_submit_company_ids())::uuid[])
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_setting_insert ON public.payroll_txn_submission_setting FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])
   AND updated_by = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_setting_update ON public.payroll_txn_submission_setting FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])
   AND updated_by = (SELECT app.current_user_id()));
--> statement-breakpoint

ALTER TABLE public.payroll_txn_submission
  ADD COLUMN late boolean NOT NULL DEFAULT false,
  ADD COLUMN cutoff_on date,
  ADD COLUMN import_job_id uuid,
  ADD COLUMN purged_at timestamptz;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_line
  ADD COLUMN duplicate_of_submission_id uuid,
  ADD COLUMN duplicate_of_reference text CHECK (duplicate_of_reference IS NULL OR length(duplicate_of_reference) <= 20),
  ADD COLUMN duplicate_of_txn_id uuid;
--> statement-breakpoint
-- The duplicate read's join: another submission's rows of the same employee and Pay Item (the table is new and small).
CREATE INDEX payroll_txn_submission_line_employment_idx ON public.payroll_txn_submission_line (employment_id, component_id);
--> statement-breakpoint
-- The nightly retention read: oldest first, only headers not yet purged.
CREATE INDEX payroll_txn_submission_retention_idx ON public.payroll_txn_submission (tenant_id, updated_at, id) WHERE purged_at IS NULL;
--> statement-breakpoint

-- B. The caller's own submission only (its submitter, with an active grant for the company); other submitters'
-- submissions and Individual Transaction rows are read here and only their reference or id is returned.
CREATE FUNCTION app.payroll_txn_submission_duplicates(p_submission uuid)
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
     AND o.id <> me.id AND o.status IN ('submitted','in_review','resubmitted','confirmed','partly_transferred','transferred')
   JOIN public.payroll_txn_submission_line ol ON ol.submission_id = o.id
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
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_duplicates(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submission_duplicates(uuid) TO ai_hr_app;
--> statement-breakpoint

-- The 10180 status machine, unchanged, plus: late and cutoff_on change only when the submitter sends the submission;
-- the nightly retention removal (owner connection, no login) may only stamp purged_at and blank the free text.
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid := app.current_user_id(); v_reviewer boolean; v_ok boolean := false;
BEGIN
 IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.company_id <> OLD.company_id OR NEW.submitted_by <> OLD.submitted_by
    OR NEW.pay_period <> OLD.pay_period OR NEW.reference <> OLD.reference OR NEW.ref_year <> OLD.ref_year OR NEW.ref_seq <> OLD.ref_seq
    OR NEW.created_at <> OLD.created_at THEN
   RAISE EXCEPTION 'A submission''s identity cannot change.' USING ERRCODE = '42501';
 END IF;
 IF v_user IS NULL AND OLD.purged_at IS NULL AND NEW.purged_at IS NOT NULL AND NEW.status = OLD.status
    AND pg_catalog.pg_has_role(session_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission'::regclass), 'USAGE')
    AND pg_catalog.pg_has_role(current_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission'::regclass), 'USAGE') THEN
   RETURN NEW;
 END IF;
 IF OLD.purged_at IS NOT NULL OR NEW.purged_at IS NOT NULL THEN
   RAISE EXCEPTION 'This submission was removed under the retention rule.' USING ERRCODE = '42501';
 END IF;
 IF NEW.version <> OLD.version + 1 THEN
   RAISE EXCEPTION 'This submission changed since it was opened.' USING ERRCODE = '40001';
 END IF;
 v_reviewer := OLD.company_id = ANY (app.payroll_txn_review_company_ids());
 IF v_user = OLD.submitted_by THEN
   v_ok := (OLD.status, NEW.status) IN (('draft','draft'),('draft','submitted'),('draft','withdrawn'),('returned','returned'),
     ('returned','resubmitted'),('submitted','withdrawn'),('resubmitted','withdrawn'));
   IF v_ok AND (NEW.late IS DISTINCT FROM OLD.late OR NEW.cutoff_on IS DISTINCT FROM OLD.cutoff_on)
      AND NOT ((OLD.status, NEW.status) IN (('draft','submitted'),('returned','resubmitted'))) THEN
     v_ok := false;
   END IF;
 END IF;
 IF NOT v_ok AND v_reviewer THEN
   v_ok := (OLD.status, NEW.status) IN (('submitted','in_review'),('resubmitted','in_review'),('in_review','returned'),
     ('in_review','rejected'),('in_review','confirmed'),('confirmed','confirmed'),('confirmed','transferred'),
     ('confirmed','partly_transferred'),('partly_transferred','partly_transferred'),('partly_transferred','transferred'))
     AND NEW.late IS NOT DISTINCT FROM OLD.late AND NEW.cutoff_on IS NOT DISTINCT FROM OLD.cutoff_on;
   IF v_ok AND NEW.status = 'confirmed' AND OLD.status = 'in_review' AND v_user = OLD.submitted_by THEN v_ok := false; END IF;
 END IF;
 IF NOT v_ok THEN
   RAISE EXCEPTION 'This change to the submission is not allowed.' USING ERRCODE = '42501';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint

-- 10180's row guard, unchanged, plus the nightly retention removal (owner connection, no login, DELETE only).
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
 SELECT s.status INTO v_status FROM public.payroll_txn_submission s WHERE s.id = v_row.submission_id FOR SHARE;
 IF TG_OP = 'UPDATE' AND v_status IN ('confirmed','partly_transferred') AND v_row.company_id = ANY (app.payroll_txn_review_company_ids())
    AND (NEW.id, NEW.tenant_id, NEW.submission_id, NEW.company_id, NEW.submitter_user_id, NEW.line_no, NEW.employment_id, NEW.employee_code, NEW.employee_name, NEW.component_id,
         NEW.txn_date, NEW.unit, NEW.quantity, NEW.amount, NEW.remarks, NEW.source, NEW.import_row, NEW.created_at,
         NEW.duplicate_of_submission_id, NEW.duplicate_of_reference, NEW.duplicate_of_txn_id)
        IS NOT DISTINCT FROM
        (OLD.id, OLD.tenant_id, OLD.submission_id, OLD.company_id, OLD.submitter_user_id, OLD.line_no, OLD.employment_id, OLD.employee_code, OLD.employee_name, OLD.component_id,
         OLD.txn_date, OLD.unit, OLD.quantity, OLD.amount, OLD.remarks, OLD.source, OLD.import_row, OLD.created_at,
         OLD.duplicate_of_submission_id, OLD.duplicate_of_reference, OLD.duplicate_of_txn_id)
    AND OLD.txn_id IS NULL THEN
   RETURN NEW;
 END IF;
 IF v_user = v_row.submitter_user_id AND v_status IN ('draft','returned')
    AND (TG_OP <> 'UPDATE' OR (NEW.txn_id IS NULL AND NEW.transferred_at IS NULL AND NEW.transfer_error IS NULL)) THEN
   IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
   RETURN NEW;
 END IF;
 RAISE EXCEPTION 'These transaction rows cannot be changed now.' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint

-- 10180's attachment guard, unchanged, plus the nightly retention removal (owner connection, no login, DELETE only).
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_attachment_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.payroll_txn_submission_attachment; v_status text; v_round integer;
BEGIN
 IF TG_OP = 'DELETE' AND app.current_user_id() IS NULL
    AND pg_catalog.pg_has_role(session_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission_attachment'::regclass), 'USAGE')
    AND pg_catalog.pg_has_role(current_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission_attachment'::regclass), 'USAGE') THEN
   RETURN OLD;
 END IF;
 IF TG_OP = 'DELETE' THEN v_row := OLD; ELSE v_row := NEW; END IF;
 SELECT s.status, s.round INTO v_status, v_round FROM public.payroll_txn_submission s WHERE s.id = v_row.submission_id FOR SHARE;
 IF app.current_user_id() IS DISTINCT FROM v_row.submitter_user_id THEN
   RAISE EXCEPTION 'Only the submitter can change the attachments.' USING ERRCODE = '42501';
 END IF;
 IF TG_OP = 'INSERT' AND v_status IN ('draft','returned') THEN RETURN NEW; END IF;
 IF TG_OP = 'DELETE' AND v_status = 'draft' AND v_round = 0 THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'The attachments cannot be changed now.' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint

-- E. A file import of more than 2,000 rows (core/payroll-txn-submission-import-job.ts): the file is the job's source;
-- one running import per person (creator-exclusive); the input names only the submission.
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES ('payroll_txn_submission_import',NULL,'creator','{"submissionId":"string"}'::jsonb,1024,false);
