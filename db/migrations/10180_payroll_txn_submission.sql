-- 10180 — Payroll > Transaction Submission, stage 1 (board 6e7d2d2f): controlled submission and review of payroll
-- transactions by non-HR users, transferred by HR reviewers into Individual Transaction.
--
-- ADDITIVE ONLY. Eight new tables, six new functions, three edit-guard triggers, two agent-acting refusals and one
-- bulk-job kind. No existing table, column,
-- constraint, policy, function or grant changes; nothing existing is read differently. Payroll calculation is untouched:
-- a transfer writes each confirmed row through the existing Individual Transaction writer (core/payroll-individual-txn.ts
-- createIndividualTxnsBulkTx) as source 'submission' with the line id as source_ref, so the existing unique index
-- payroll_individual_txn_source_ref_uq makes a repeated transfer of the same line impossible.
--
-- Actors. A SUBMITTER holds an active payroll_txn_submitter_grant (login x company) with the Pay Items it may key
-- (payroll_txn_submitter_pay_item). A REVIEWER holds a payroll_txn_submission_reviewer row (login x company). Both are
-- maintained by administrators of that company (app.payroll_admin_company_ids()). Nobody gains Individual Transaction or any other
-- payroll screen through either row.
--
-- Row security. Every new table is RLS-enabled with policies that call functions only in their once-per-statement form
-- `= any ((select app.f())::uuid[])`; no policy passes a column of the row to a function (ADR 0181 decision 1). The two set
-- answers, app.payroll_txn_submit_company_ids() and app.payroll_txn_review_company_ids(), read only the caller's own
-- grant and reviewer rows. Submission rows are readable by their submitter, the company's reviewers and its
-- administrators; lines, versions, attachments and the action log carry the submission's company and submitter
-- (composite key to the submission), so each uses the same predicate without a join.
--
-- Data minimisation. A submitter cannot read employment or person rows. app.payroll_txn_submitter_employees returns,
-- for a company the caller holds an active grant for, only the employment id, Employee ID, name, whether the
-- employment covers the month and the period facts the shared Employee ID resolver needs; it reads nothing from pay.
--
-- Writers reviewed: core/payroll-txn-submission.ts (all writes) and core/payroll-txn-submission-transfer.ts (the
-- 'payroll_txn_submission_transfer' job, which stamps lines and settles the submission). Applies as the restricted owner.

CREATE TABLE public.payroll_txn_submitter_grant (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  app_user_id uuid NOT NULL REFERENCES public.app_user(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_txn_submitter_grant_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT payroll_txn_submitter_grant_uq UNIQUE (tenant_id, app_user_id, company_id),
  CONSTRAINT payroll_txn_submitter_grant_identity_uq UNIQUE (id, app_user_id, company_id)
);
--> statement-breakpoint
CREATE INDEX payroll_txn_submitter_grant_company_idx ON public.payroll_txn_submitter_grant (tenant_id, company_id);
--> statement-breakpoint

CREATE TABLE public.payroll_txn_submitter_pay_item (
  grant_id uuid NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  app_user_id uuid NOT NULL,
  company_id uuid NOT NULL,
  component_id uuid NOT NULL REFERENCES public.pay_component(id),
  created_by uuid REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (grant_id, component_id),
  CONSTRAINT payroll_txn_submitter_pay_item_grant_fk FOREIGN KEY (grant_id, app_user_id, company_id)
    REFERENCES public.payroll_txn_submitter_grant (id, app_user_id, company_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX payroll_txn_submitter_pay_item_user_idx ON public.payroll_txn_submitter_pay_item (tenant_id, app_user_id, company_id);
--> statement-breakpoint

CREATE TABLE public.payroll_txn_submission_reviewer (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  app_user_id uuid NOT NULL REFERENCES public.app_user(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  created_by uuid REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_txn_submission_reviewer_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT payroll_txn_submission_reviewer_uq UNIQUE (tenant_id, app_user_id, company_id)
);
--> statement-breakpoint
CREATE INDEX payroll_txn_submission_reviewer_company_idx ON public.payroll_txn_submission_reviewer (tenant_id, company_id);
--> statement-breakpoint

CREATE TABLE public.payroll_txn_submission (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  pay_period text NOT NULL CHECK (pay_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  ref_year integer NOT NULL CHECK (ref_year BETWEEN 2000 AND 2999),
  ref_seq integer NOT NULL CHECK (ref_seq > 0),
  reference text NOT NULL,
  description text CHECK (description IS NULL OR length(description) <= 500),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','in_review','returned','resubmitted','confirmed',
    'partly_transferred','transferred','rejected','withdrawn')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  round integer NOT NULL DEFAULT 0 CHECK (round >= 0),
  submitted_by uuid NOT NULL REFERENCES public.app_user(id),
  -- The submitter's name when the draft was started: reviewers who are not HR cannot read the submitter's person row.
  submitter_name text CHECK (length(submitter_name) <= 300),
  submitted_at timestamptz,
  review_started_by uuid REFERENCES public.app_user(id),
  review_started_at timestamptz,
  decided_by uuid REFERENCES public.app_user(id),
  decided_at timestamptz,
  decision_reason text CHECK (decision_reason IS NULL OR length(decision_reason) <= 1000),
  confirmed_by uuid REFERENCES public.app_user(id),
  confirmed_at timestamptz,
  transferred_by uuid REFERENCES public.app_user(id),
  transferred_at timestamptz,
  transfer_job_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_txn_submission_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT payroll_txn_submission_reference_uq UNIQUE (tenant_id, ref_year, ref_seq),
  CONSTRAINT payroll_txn_submission_identity_uq UNIQUE (id, tenant_id, company_id, submitted_by),
  CONSTRAINT payroll_txn_submission_not_self_confirmed CHECK (confirmed_by IS NULL OR confirmed_by <> submitted_by)
);
--> statement-breakpoint
CREATE INDEX payroll_txn_submission_submitter_idx ON public.payroll_txn_submission (tenant_id, submitted_by, created_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX payroll_txn_submission_company_idx ON public.payroll_txn_submission (tenant_id, company_id, status, created_at DESC, id DESC);
--> statement-breakpoint

CREATE TABLE public.payroll_txn_submission_line (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  submission_id uuid NOT NULL,
  company_id uuid NOT NULL,
  submitter_user_id uuid NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  employment_id uuid NOT NULL REFERENCES public.employment(id),
  -- The Employee ID and name as the submitter's lookup returned them when the row was keyed: the submitter cannot read
  -- employment, and the record shows what was submitted.
  employee_code text,
  employee_name text NOT NULL CHECK (length(employee_name) <= 300),
  component_id uuid NOT NULL REFERENCES public.pay_component(id),
  txn_date date NOT NULL,
  unit text CHECK (unit IS NULL OR unit IN ('amount','qty','hours','days','units','minutes')),
  quantity numeric(12,2) CHECK (quantity IS NULL OR quantity > 0),
  amount numeric(12,2) CHECK (amount IS NULL OR amount > 0),
  remarks text CHECK (remarks IS NULL OR length(remarks) <= 500),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','import')),
  import_row integer,
  txn_id uuid,
  transferred_at timestamptz,
  transfer_error text CHECK (transfer_error IS NULL OR length(transfer_error) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_txn_submission_line_submission_fk FOREIGN KEY (submission_id, tenant_id, company_id, submitter_user_id)
    REFERENCES public.payroll_txn_submission (id, tenant_id, company_id, submitted_by),
  CONSTRAINT payroll_txn_submission_line_no_uq UNIQUE (submission_id, line_no)
);
--> statement-breakpoint
CREATE INDEX payroll_txn_submission_line_submission_idx ON public.payroll_txn_submission_line (submission_id, line_no);
--> statement-breakpoint

CREATE TABLE public.payroll_txn_submission_line_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  submission_id uuid NOT NULL,
  company_id uuid NOT NULL,
  submitter_user_id uuid NOT NULL,
  round integer NOT NULL CHECK (round > 0),
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array'),
  created_by uuid NOT NULL REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_txn_submission_line_version_submission_fk FOREIGN KEY (submission_id, tenant_id, company_id, submitter_user_id)
    REFERENCES public.payroll_txn_submission (id, tenant_id, company_id, submitted_by),
  CONSTRAINT payroll_txn_submission_line_version_uq UNIQUE (submission_id, round)
);
--> statement-breakpoint

CREATE TABLE public.payroll_txn_submission_attachment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  submission_id uuid NOT NULL,
  company_id uuid NOT NULL,
  submitter_user_id uuid NOT NULL,
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  mime_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  content bytea NOT NULL,
  uploaded_by uuid NOT NULL REFERENCES public.app_user(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_txn_submission_attachment_submission_fk FOREIGN KEY (submission_id, tenant_id, company_id, submitter_user_id)
    REFERENCES public.payroll_txn_submission (id, tenant_id, company_id, submitted_by)
);
--> statement-breakpoint
CREATE INDEX payroll_txn_submission_attachment_submission_idx ON public.payroll_txn_submission_attachment (submission_id, uploaded_at);
--> statement-breakpoint

CREATE TABLE public.payroll_txn_submission_action (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  submission_id uuid NOT NULL,
  company_id uuid NOT NULL,
  submitter_user_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('created','saved','imported','attached','submitted','resubmitted','withdrawn',
    'review_started','returned','rejected','confirmed','transfer_started','transferred','partly_transferred')),
  actor_user_id uuid NOT NULL REFERENCES public.app_user(id),
  actor_name text CHECK (length(actor_name) <= 300),
  round integer NOT NULL DEFAULT 0,
  reason text CHECK (reason IS NULL OR length(reason) <= 1000),
  counts jsonb CHECK (counts IS NULL OR jsonb_typeof(counts) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_txn_submission_action_submission_fk FOREIGN KEY (submission_id, tenant_id, company_id, submitter_user_id)
    REFERENCES public.payroll_txn_submission (id, tenant_id, company_id, submitted_by)
);
--> statement-breakpoint
CREATE INDEX payroll_txn_submission_action_submission_idx ON public.payroll_txn_submission_action (submission_id, created_at, id);
--> statement-breakpoint

-- The caller's own set answers. SECURITY DEFINER so a policy reading them never re-enters these tables' row security;
-- they read only rows of the session's own login and tenant. No arguments, so each runs once per statement.
CREATE FUNCTION app.payroll_txn_submit_company_ids() RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT coalesce(array_agg(g.company_id ORDER BY g.company_id), '{}'::uuid[])
 FROM public.payroll_txn_submitter_grant g
 WHERE g.tenant_id = app.current_tenant_id() AND g.app_user_id = app.current_user_id() AND g.active
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submit_company_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submit_company_ids() TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.payroll_txn_review_company_ids() RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT coalesce(array_agg(r.company_id ORDER BY r.company_id), '{}'::uuid[])
 FROM public.payroll_txn_submission_reviewer r
 WHERE r.tenant_id = app.current_tenant_id() AND r.app_user_id = app.current_user_id()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_review_company_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_review_company_ids() TO ai_hr_app;
--> statement-breakpoint

-- The submitter's employee lookup: only for a company the caller holds an ACTIVE grant for (otherwise no rows), only
-- employment id, Employee ID, name, whether the employment covers the month, and the period facts the shared Employee
-- ID resolver needs to choose among one person's periods (board a1412a3d: person, period end = the earliest exit date,
-- creation order, hire date; lib/employee-code-period.ts). Exactly one of p_ids (rows being
-- saved), p_codes (an import's Employee IDs) or p_term (a search of at least two characters) selects; at most
-- 2,000 rows, 30 for a search. Staged import rows stay hidden until released (app.import_marker_visible).
CREATE FUNCTION app.payroll_txn_submitter_employees(p_company uuid, p_period text, p_term text, p_codes text[], p_ids uuid[], p_limit integer)
 RETURNS TABLE(employment_id uuid, employee_code text, display_name text, employed_in_period boolean, person_id uuid, period_end text,
   period_order text, period_start text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 WITH caller AS (
   SELECT g.company_id FROM public.payroll_txn_submitter_grant g
   WHERE g.tenant_id = app.current_tenant_id() AND g.app_user_id = app.current_user_id() AND g.company_id = p_company AND g.active
 ), month AS (
   SELECT to_date(p_period || '-01', 'YYYY-MM-DD') AS first_day,
          (to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month' - interval '1 day')::date AS last_day
   WHERE p_period ~ '^\d{4}-(0[1-9]|1[0-2])$'
 ), term AS (
   SELECT '%' || replace(replace(replace(btrim(p_term), '\', '\\'), '%', '\%'), '_', '\_') || '%' AS pattern
   WHERE p_ids IS NULL AND p_codes IS NULL AND length(btrim(coalesce(p_term, ''))) BETWEEN 2 AND 100
 )
 SELECT e.id, e.employee_code, p.full_name,
        coalesce(m.first_day IS NOT NULL AND e.hired_on <= m.last_day AND (e.terminated_on IS NULL OR e.terminated_on >= m.first_day), false),
        e.person_id, (least(e.resignation_date, e.last_working_date, e.terminated_on))::text,
        to_char(e.created_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS'), e.hired_on::text
 FROM caller c
 JOIN public.employment e ON e.tenant_id = app.current_tenant_id() AND e.company_id = c.company_id
 JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
 LEFT JOIN month m ON true
 LEFT JOIN term t ON true
 WHERE (e.import_pending_attempt_id IS NULL OR app.import_marker_visible(e.import_pending_attempt_id))
   AND ((p_ids IS NOT NULL AND e.id = ANY (p_ids))
     OR (p_ids IS NULL AND p_codes IS NOT NULL AND e.employee_code = ANY (p_codes))
     OR (t.pattern IS NOT NULL AND (e.employee_code ILIKE t.pattern OR p.full_name ILIKE t.pattern)))
 ORDER BY e.employee_code COLLATE "C", e.id
 LIMIT CASE WHEN p_ids IS NULL AND p_codes IS NULL THEN least(greatest(coalesce(p_limit, 30), 1), 30)
            ELSE least(greatest(coalesce(p_limit, 2000), 1), 2000) END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submitter_employees(uuid, text, text, text[], uuid[], integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submitter_employees(uuid, text, text, text[], uuid[], integer) TO ai_hr_app;
--> statement-breakpoint

-- The next reference number of the year, tenant-wide (a submitter cannot see other submitters' rows to count them).
-- Serialised per tenant and year by a transaction lock; NULL for a caller without an active grant.
CREATE FUNCTION app.payroll_txn_submission_next_seq(p_year integer) RETURNS integer
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_tenant uuid := app.current_tenant_id();
BEGIN
 IF v_tenant IS NULL OR p_year IS NULL OR p_year < 2000 OR p_year > 2999 THEN RETURN NULL; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.payroll_txn_submitter_grant g
   WHERE g.tenant_id = v_tenant AND g.app_user_id = app.current_user_id() AND g.active) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('payroll-txn-submission-ref:' || v_tenant::text || ':' || p_year::text, 0));
 RETURN (SELECT coalesce(max(s.ref_seq), 0) + 1 FROM public.payroll_txn_submission s WHERE s.tenant_id = v_tenant AND s.ref_year = p_year);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_next_seq(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submission_next_seq(integer) TO ai_hr_app;
--> statement-breakpoint

-- The status machine, enforced whatever the application sends (lib/payroll-txn-submission-model.ts
-- SUBMISSION_TRANSITIONS). The submitter moves draft/returned work forward or withdraws it before review starts; a
-- reviewer of the company starts review, returns, rejects or confirms (never their own submission) and settles a
-- transfer. Identity columns never change. Invoker rights: it reads only the caller's own reviewer rows.
CREATE FUNCTION app.payroll_txn_submission_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid := app.current_user_id(); v_reviewer boolean; v_ok boolean := false;
BEGIN
 IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.company_id <> OLD.company_id OR NEW.submitted_by <> OLD.submitted_by
    OR NEW.pay_period <> OLD.pay_period OR NEW.reference <> OLD.reference OR NEW.ref_year <> OLD.ref_year OR NEW.ref_seq <> OLD.ref_seq
    OR NEW.created_at <> OLD.created_at THEN
   RAISE EXCEPTION 'A submission''s identity cannot change.' USING ERRCODE = '42501';
 END IF;
 IF NEW.version <> OLD.version + 1 THEN
   RAISE EXCEPTION 'This submission changed since it was opened.' USING ERRCODE = '40001';
 END IF;
 v_reviewer := OLD.company_id = ANY (app.payroll_txn_review_company_ids());
 IF v_user = OLD.submitted_by THEN
   v_ok := (OLD.status, NEW.status) IN (('draft','draft'),('draft','submitted'),('draft','withdrawn'),('returned','returned'),
     ('returned','resubmitted'),('submitted','withdrawn'),('resubmitted','withdrawn'));
 END IF;
 IF NOT v_ok AND v_reviewer THEN
   v_ok := (OLD.status, NEW.status) IN (('submitted','in_review'),('resubmitted','in_review'),('in_review','returned'),
     ('in_review','rejected'),('in_review','confirmed'),('confirmed','confirmed'),('confirmed','transferred'),
     ('confirmed','partly_transferred'),('partly_transferred','partly_transferred'),('partly_transferred','transferred'));
   IF v_ok AND NEW.status = 'confirmed' AND OLD.status = 'in_review' AND v_user = OLD.submitted_by THEN v_ok := false; END IF;
 END IF;
 IF NOT v_ok THEN
   RAISE EXCEPTION 'This change to the submission is not allowed.' USING ERRCODE = '42501';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER payroll_txn_submission_guard BEFORE UPDATE ON public.payroll_txn_submission
 FOR EACH ROW EXECUTE FUNCTION app.payroll_txn_submission_guard();
--> statement-breakpoint

-- Rows are the submitter's while the submission is a draft or returned for correction, and frozen otherwise. A reviewer
-- may only stamp the transfer outcome (txn_id, transferred_at, transfer_error) of a confirmed or partly transferred one.
CREATE FUNCTION app.payroll_txn_submission_line_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.payroll_txn_submission_line; v_status text; v_user uuid := app.current_user_id();
BEGIN
 IF TG_OP = 'DELETE' THEN v_row := OLD; ELSE v_row := NEW; END IF;
 SELECT s.status INTO v_status FROM public.payroll_txn_submission s WHERE s.id = v_row.submission_id FOR SHARE;
 IF TG_OP = 'UPDATE' AND v_status IN ('confirmed','partly_transferred') AND v_row.company_id = ANY (app.payroll_txn_review_company_ids())
    AND (NEW.id, NEW.tenant_id, NEW.submission_id, NEW.company_id, NEW.submitter_user_id, NEW.line_no, NEW.employment_id, NEW.employee_code, NEW.employee_name, NEW.component_id,
         NEW.txn_date, NEW.unit, NEW.quantity, NEW.amount, NEW.remarks, NEW.source, NEW.import_row, NEW.created_at)
        IS NOT DISTINCT FROM
        (OLD.id, OLD.tenant_id, OLD.submission_id, OLD.company_id, OLD.submitter_user_id, OLD.line_no, OLD.employment_id, OLD.employee_code, OLD.employee_name, OLD.component_id,
         OLD.txn_date, OLD.unit, OLD.quantity, OLD.amount, OLD.remarks, OLD.source, OLD.import_row, OLD.created_at)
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
REVOKE ALL ON FUNCTION app.payroll_txn_submission_line_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER payroll_txn_submission_line_guard BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_txn_submission_line
 FOR EACH ROW EXECUTE FUNCTION app.payroll_txn_submission_line_guard();
--> statement-breakpoint

-- Attachments are added while the submission is a draft or returned, and kept afterwards (append-only once submitted:
-- a draft's own file can still be removed).
CREATE FUNCTION app.payroll_txn_submission_attachment_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.payroll_txn_submission_attachment; v_status text; v_round integer;
BEGIN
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
REVOKE ALL ON FUNCTION app.payroll_txn_submission_attachment_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER payroll_txn_submission_attachment_guard BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_txn_submission_attachment
 FOR EACH ROW EXECUTE FUNCTION app.payroll_txn_submission_attachment_guard();
--> statement-breakpoint

-- Row security is ENABLED, not forced (the 10040 pattern): the owner-run definers above read the caller's own rows
-- directly. txn_id deliberately has no foreign key, so deleting an Individual Transaction row keeps working exactly as
-- before; the line keeps the id it was given as the record of what was transferred.
-- Grants: no TRUNCATE, no DELETE on the record of what was submitted and decided.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payroll_txn_submitter_grant TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.payroll_txn_submitter_pay_item TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.payroll_txn_submission_reviewer TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.payroll_txn_submission TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payroll_txn_submission_line TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.payroll_txn_submission_line_version TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.payroll_txn_submission_attachment TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.payroll_txn_submission_action TO ai_hr_app;
--> statement-breakpoint

ALTER TABLE public.payroll_txn_submitter_grant ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submitter_grant_read ON public.payroll_txn_submitter_grant FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (app_user_id = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY payroll_txn_submitter_grant_insert ON public.payroll_txn_submitter_grant FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submitter_grant_update ON public.payroll_txn_submitter_grant FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submitter_grant_delete ON public.payroll_txn_submitter_grant FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint

ALTER TABLE public.payroll_txn_submitter_pay_item ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submitter_pay_item_read ON public.payroll_txn_submitter_pay_item FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (app_user_id = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY payroll_txn_submitter_pay_item_insert ON public.payroll_txn_submitter_pay_item FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submitter_pay_item_delete ON public.payroll_txn_submitter_pay_item FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint

ALTER TABLE public.payroll_txn_submission_reviewer ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_reviewer_read ON public.payroll_txn_submission_reviewer FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (app_user_id = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_reviewer_insert ON public.payroll_txn_submission_reviewer FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_reviewer_delete ON public.payroll_txn_submission_reviewer FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint

ALTER TABLE public.payroll_txn_submission ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_read ON public.payroll_txn_submission FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (submitted_by = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_insert ON public.payroll_txn_submission FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND submitted_by = (SELECT app.current_user_id())
   AND company_id = ANY ((SELECT app.payroll_txn_submit_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_update ON public.payroll_txn_submission FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (submitted_by = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (submitted_by = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])));
--> statement-breakpoint

ALTER TABLE public.payroll_txn_submission_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_line_read ON public.payroll_txn_submission_line FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_line_insert ON public.payroll_txn_submission_line FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND submitter_user_id = (SELECT app.current_user_id())
   AND company_id = ANY ((SELECT app.payroll_txn_submit_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_line_update ON public.payroll_txn_submission_line FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_line_delete ON public.payroll_txn_submission_line FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND submitter_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint

ALTER TABLE public.payroll_txn_submission_line_version ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_line_version_read ON public.payroll_txn_submission_line_version FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_line_version_insert ON public.payroll_txn_submission_line_version FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND submitter_user_id = (SELECT app.current_user_id())
   AND created_by = (SELECT app.current_user_id()));
--> statement-breakpoint

ALTER TABLE public.payroll_txn_submission_attachment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_attachment_read ON public.payroll_txn_submission_attachment FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_attachment_insert ON public.payroll_txn_submission_attachment FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND submitter_user_id = (SELECT app.current_user_id())
   AND uploaded_by = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_attachment_delete ON public.payroll_txn_submission_attachment FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND submitter_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint

ALTER TABLE public.payroll_txn_submission_action ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_action_read ON public.payroll_txn_submission_action FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (submitter_user_id = (SELECT app.current_user_id())
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY payroll_txn_submission_action_insert ON public.payroll_txn_submission_action FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND actor_user_id = (SELECT app.current_user_id())
   AND (submitter_user_id = (SELECT app.current_user_id()) OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])));
--> statement-breakpoint

-- The transfer job (core/payroll-txn-submission-transfer.ts): one step per confirmed row, per-step outcomes, no limit
-- on concurrent jobs beyond one active transfer per submission (refused by the service before admission).
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES ('payroll_txn_submission_transfer',NULL,'none','{"submissionId":"string"}'::jsonb,1024,false);
--> statement-breakpoint

-- Notices (plan point 7). The in-app notification projection (core/notifications.ts, port payrollSubmissionNotice) asks
-- this definer who an event's notice goes to, as app.bulk_job_notice_recipients does for the bulk-job notice. One
-- statement per event, no per-recipient loop: Submitted and Resubmitted go to the company's reviewers (never the
-- submitter themself); Returned and Rejected go to the submitter; Transferred and Partly transferred go to the submitter
-- only when the transfer changed the status (payload notify = true), so a transfer retry that moves nothing new is silent.
-- Each recipient is the login's current employment; a blocked login gets nothing. Reads only the event's own submission.
CREATE FUNCTION app.payroll_txn_submission_notice_recipients(p_event uuid) RETURNS SETOF uuid
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT DISTINCT target.id FROM public.domain_event ev
 JOIN public.payroll_txn_submission x ON x.id = ev.aggregate_id AND x.tenant_id = ev.tenant_id
 CROSS JOIN LATERAL (
  SELECT r.app_user_id AS user_id FROM public.payroll_txn_submission_reviewer r
   WHERE ev.event_type IN ('payroll.txn-submission.submitted', 'payroll.txn-submission.resubmitted')
    AND r.tenant_id = x.tenant_id AND r.company_id = x.company_id AND r.app_user_id <> x.submitted_by
  UNION ALL
  SELECT x.submitted_by WHERE ev.event_type IN ('payroll.txn-submission.returned', 'payroll.txn-submission.rejected')
  UNION ALL
  SELECT x.submitted_by WHERE ev.event_type IN ('payroll.txn-submission.transferred', 'payroll.txn-submission.partly-transferred')
   AND (ev.payload ->> 'notify') = 'true'
 ) who
 JOIN public.app_user u ON u.id = who.user_id AND u.tenant_id = x.tenant_id AND u.person_id IS NOT NULL
 CROSS JOIN LATERAL (SELECT e.id FROM public.employment e WHERE e.person_id = u.person_id AND e.tenant_id = u.tenant_id
   AND e.voided_at IS NULL AND e.import_pending_attempt_id IS NULL
  ORDER BY (e.terminated_on IS NULL) DESC, e.hired_on DESC, e.id LIMIT 1) target
 WHERE ev.id = p_event AND ev.tenant_id = app.current_tenant_id() AND ev.aggregate_type = 'payroll-txn-submission'
  AND NOT app.login_blocked(u.id);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_notice_recipients(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submission_notice_recipients(uuid) TO ai_hr_app;
--> statement-breakpoint

-- Agent acting sessions (9520, ADR on agent runs). A submission's review is a human decision: the reviewer returns,
-- rejects or confirms it, and every decision is recorded in payroll_txn_submission_action. Neither row may be written
-- by an AI agent's acting step, so both refuse ANY write while app.ai_agent_acting is set (the 9520 'any' guard, as on
-- attendance_workflow_decision and letter_approval_decision). People's own sessions and the transfer job are unaffected.
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_txn_submission
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_txn_submission_action
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
