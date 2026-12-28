-- 10760 — Payroll > Transaction Submission: HR chooses the payroll cycle, not the submitter (board c464e05a, plan revision 1).
-- Appends to 10180, 10210, 10480, 10490 and 10690 (applied; never edited).
--
-- A. payroll_txn_submission.cycle_pending: no payroll cycle is chosen yet. payroll_cycle_id NULL keeps its one meaning, the
--    regular payroll (10480), so "not chosen yet" is a column of its own and every reader asks it first. Every stored
--    submission reads false: it keeps the cycle its submitter chose. A new one starts true.
-- B. payroll_txn_submission_action: the history action 'cycle_chosen' with the cycle's name at that time (cycle_name; NULL =
--    the regular payroll), because a cycle can be renamed or archived later. Its submitter neither reads nor writes one: the
--    two rules of the table say so, and are otherwise as 10180 made them.
-- C. The status guard, 10690's with these differences only:
--    - the payroll month still changes only by the submitter while the submission is a draft or returned;
--    - the payroll cycle is chosen by a payroll administrator who may review the company, once the submission is confirmed and
--      while rows are still open and no check or transfer runs; never on their own submission or one with their own pay (the
--      two tests that every review step passes);
--    - the web version before this one still lets a submitter name a cycle on a draft or returned submission, so that stays
--      possible while it can still run. A later release removes it;
--    - a cycle is an active cycle of the submission's own company, or none where no active cycle is for the regular payroll;
--    - no transfer starts while the cycle is not chosen. The web version before this one does not know cycle_pending: without
--      this it would send such a submission into the regular payroll, during a release or after going back to it.
--
-- Not changed: app.payroll_txn_submission_cycle_names still answers a submitter the cycles of their own submissions, because the
-- web version before this one shows them; this one never asks it for a submitter. A later release narrows it.
--
-- AI agents: 10180's a_ai_agent_no_decision trigger refuses an agent run every change of both tables, whatever the column.
-- No row is rewritten and no data script is needed. The table grants cover the new columns. Writers reviewed:
-- core/payroll-txn-submission.ts, core/payroll-txn-submission-transfer.ts and core/payroll-txn-submission-retention.ts.
-- Applies as the restricted owner (the owner of the submission tables).

-- ── A. No cycle is chosen yet ──
ALTER TABLE public.payroll_txn_submission ADD COLUMN cycle_pending boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission ADD CONSTRAINT payroll_txn_submission_cycle_pending_check
  CHECK (NOT cycle_pending OR payroll_cycle_id IS NULL);
--> statement-breakpoint

-- ── B. Who chose which cycle, and when ──
ALTER TABLE public.payroll_txn_submission_action ADD COLUMN cycle_name text;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_action DROP CONSTRAINT payroll_txn_submission_action_action_check;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_action ADD CONSTRAINT payroll_txn_submission_action_action_check CHECK (action IN ('created','saved',
  'imported','attached','submitted','resubmitted','withdrawn','review_started','returned','rejected','confirmed','checked','cycle_chosen',
  'transfer_started','transferred','partly_transferred','transfer_failed','rest_closed'));
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_action ADD CONSTRAINT payroll_txn_submission_action_cycle_name_check
  CHECK (cycle_name IS NULL OR (action = 'cycle_chosen' AND length(cycle_name) BETWEEN 1 AND 200));
--> statement-breakpoint
ALTER POLICY payroll_txn_submission_action_read ON public.payroll_txn_submission_action
 USING (tenant_id = (SELECT app.current_tenant_id()) AND ((submitter_user_id = (SELECT app.current_user_id()) AND action <> 'cycle_chosen')
   OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[]) OR company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[])));
--> statement-breakpoint
ALTER POLICY payroll_txn_submission_action_insert ON public.payroll_txn_submission_action
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND actor_user_id = (SELECT app.current_user_id())
   AND ((submitter_user_id = (SELECT app.current_user_id()) AND action <> 'cycle_chosen') OR company_id = ANY ((SELECT app.payroll_txn_review_company_ids())::uuid[])));
--> statement-breakpoint

-- ── C. The status machine ──
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid := app.current_user_id(); v_ok boolean := false; v_leaves boolean;
BEGIN
 IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.company_id <> OLD.company_id OR NEW.submitted_by <> OLD.submitted_by
    OR NEW.reference <> OLD.reference OR NEW.ref_year <> OLD.ref_year OR NEW.ref_seq <> OLD.ref_seq OR NEW.created_at <> OLD.created_at THEN
   RAISE EXCEPTION 'A submission''s identity cannot change.' USING ERRCODE = '42501';
 END IF;
 IF NEW.pay_period <> OLD.pay_period
    AND NOT coalesce(v_user = OLD.submitted_by AND OLD.status IN ('draft','returned') AND NEW.status = OLD.status, false) THEN
   RAISE EXCEPTION 'The payroll month cannot be changed now.' USING ERRCODE = '42501';
 END IF;
 IF NEW.payroll_cycle_id IS DISTINCT FROM OLD.payroll_cycle_id OR NEW.cycle_pending <> OLD.cycle_pending THEN
   IF coalesce(v_user = OLD.submitted_by AND OLD.status IN ('draft','returned') AND NEW.status = OLD.status, false) THEN
     -- Only the web version before 10760 does this: its submitter names a cycle and does not know cycle_pending. A cycle they
     -- name is a choice; no cycle never turns "not chosen yet" into the regular payroll. A later release removes this branch.
     IF NEW.payroll_cycle_id IS NOT NULL THEN
       NEW.cycle_pending := false;
     ELSIF NEW.cycle_pending <> OLD.cycle_pending THEN
       RAISE EXCEPTION 'The payroll cycle is chosen by a payroll administrator.' USING ERRCODE = '42501';
     END IF;
   ELSIF NOT coalesce(v_user <> OLD.submitted_by AND OLD.company_id = ANY (app.payroll_txn_review_company_ids()) AND NEW.status = OLD.status
       AND OLD.status IN ('confirmed','transfer_failed','partly_transferred') AND NOT NEW.cycle_pending
       AND EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = OLD.id AND l.txn_id IS NULL AND l.closed_at IS NULL)
       AND (SELECT NOT j.transfer_running AND NOT j.check_running FROM app.payroll_txn_submission_jobs(OLD.id) j), false) THEN
     RAISE EXCEPTION 'The payroll cycle cannot be changed now.' USING ERRCODE = '42501';
   END IF;
   -- An active cycle of the submission's own company, or the regular payroll (null) where no active cycle is for it.
   IF NOT EXISTS (SELECT 1 FROM app.payroll_txn_submission_cycles(OLD.company_id, NEW.pay_period) p
       WHERE CASE WHEN NEW.payroll_cycle_id IS NULL THEN NOT p.cycles @> '[{"runType":"regular"}]'::jsonb
         ELSE p.cycles @> jsonb_build_array(jsonb_build_object('id', NEW.payroll_cycle_id)) END) THEN
     RAISE EXCEPTION 'This payroll cycle is not one of the company.' USING ERRCODE = '42501';
   END IF;
 END IF;
 IF NEW.cycle_pending AND NEW.transfer_job_id IS DISTINCT FROM OLD.transfer_job_id THEN
   RAISE EXCEPTION 'A payroll cycle is chosen before the rows are sent.' USING ERRCODE = '42501';
 END IF;
 IF NEW.config_id IS DISTINCT FROM OLD.config_id
    AND (NOT coalesce(v_user = OLD.submitted_by AND OLD.status IN ('draft','returned') AND NEW.status = OLD.status, false)
      OR NOT EXISTS (SELECT 1 FROM app.payroll_txn_submit_configs() c WHERE c.config_id = NEW.config_id AND c.company_id = OLD.company_id)) THEN
   RAISE EXCEPTION 'The configuration cannot be changed to this one now.' USING ERRCODE = '42501';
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
     -- Sent by the web version before 10690, which names none: the one configuration that gives the submitter the company.
     IF NEW.config_id IS NULL THEN
       NEW.config_id := (SELECT (array_agg(c.config_id))[1] FROM app.payroll_txn_submit_configs() c WHERE c.company_id = OLD.company_id HAVING count(*) = 1);
     END IF;
     IF NEW.config_id IS NULL OR NEW.round <> OLD.round + 1 OR app.payroll_txn_submission_record_use(OLD.id, NEW.config_id) = 0
        OR EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = OLD.id
          AND l.component_id NOT IN (SELECT i.component_id FROM app.payroll_txn_config_items(NEW.config_id, OLD.company_id) i)) THEN
       RAISE EXCEPTION 'This submission holds a Pay Item that is not permitted by its configuration.' USING ERRCODE = '42501';
     END IF;
     IF EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = OLD.id
          AND l.employment_id NOT IN (SELECT e.employment_id FROM app.payroll_txn_config_employees(NEW.config_id, OLD.company_id, OLD.pay_period, NULL, NULL,
            (SELECT array_agg(DISTINCT n.employment_id) FROM public.payroll_txn_submission_line n WHERE n.submission_id = OLD.id), NULL, NULL) e
            WHERE e.employed_in_period)) THEN
       RAISE EXCEPTION 'This submission holds an employee who is not in its configuration.' USING ERRCODE = '42501';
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
