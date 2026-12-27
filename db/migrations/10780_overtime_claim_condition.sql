-- 10780: OT Claimable Condition (board b0cdd1da, stage 1). docs/adr/2026-12-28-ot-claimable-condition.md.
--
-- HR keeps an ordered list of templates that say which employees may claim Overtime Pay, Replacement Leave, both or neither.
-- The first active template that matches an employee on the overtime date decides; no match leaves both allowed. This
-- migration adds the templates, the record of each decision and the readers a submission asks.
--
-- TABLES
--  1. overtime_claim_template: one row per template. code is unique among the templates not deleted, whatever its case. position is
--     the order, unique per tenant; only app.overtime_claim_template_move and the guard below set it. all_companies and
--     company_ids repeat the current version's companies, so that the rules read their own row; a constraint trigger refuses a
--     template that differs from its version at commit. Deleted: deleted_at is stamped, the place is given up, the row stays.
--  2. overtime_claim_template_version: everything a template says, append only. A save adds a version; an application keeps the
--     one that decided it. legal_note_confirmed_by/_at: the person who ticked that the legal note was checked, and when.
--  3. overtime_claim_version_salary: the Basic Salary range of a version, in a table of its own because fewer people read it.
--  4. overtime_claim_decision: append only, one row for each overtime request and for each worked date of a Replacement Credit
--     request. version_id is NULL when no template matched. Requests filed before this migration, and by the previous web
--     version while it still runs, have no row and read "Not recorded"; nothing requires one.
--
-- ACCESS
--  Templates and versions are read by HR who administer at least one of their companies, and written only by HR who administer
--  every company of the row as it was AND as it becomes. "All Companies" is written by a group-wide administrator alone. The
--  salary range is read and written only by HR who may write its version. A decision is inserted by the transaction that files
--  the request (a guard proves it) and read by HR of the employee's company; no employee or manager reads any of the four.
--  No function is called with a column of the row (ADR 0181).
--  An acting AI agent run writes none of them: a_ai_agent_person_only on the three template tables (it neither confirms the
--  legal note nor switches a template on), a_ai_agent_no_decision on the decisions, as attendance_correction has.
--
-- READERS a submission asks. All three answer for one employment to: HR of the employee's company (the group administrator the
-- automatic overtime job runs as included); the employee; and a person who may request overtime for the employee, by the rule
-- of core/attendance-on-behalf.ts. Everybody else gets an ERROR and never an empty answer: an empty answer would read as "no
-- template, both allowed".
--  app.overtime_claim_candidates: the active templates of one of the employee's companies, in order. No name, no code, no salary range.
--  app.overtime_claim_salary_matches: whether the salary on record for each date is inside the range of a SAVED version that is in
--    force. The caller passes no figure, so nobody can find a salary by trying figures. No row for a version not in force.
--  app.overtime_claim_keeps_pay: whether an employee keeps the right to Overtime Pay under Replacement Leave Only: true unless
--    every salary that counts is above a PUBLISHED overtime ceiling. The wages (basic plus fixed allowance) and the proof of the
--    ceiling are those of app.first_schedule_standing (10550), which answers NULL to an indirect superior and so cannot be used.
--    Unlike 10550 it also looks at the currency: the ceilings are Malaysian law and in ringgit, so a salary in another currency
--    is not shown to be above one and keeps the pay. The currency is written here and never passed in, and only a ceiling
--    published for Malaysia is accepted. test/overtime-claim-matching-b0cdd1da.test.ts ties it to the country pack.
-- The settings page asks a fourth one, app.overtime_claim_check_wages: for "Check matches" it answers yes or no per employee, never an
--    amount, and only to HR of every company asked about.
-- Its Applications tab asks a fifth one, app.overtime_claim_application_keys: which overtime requests come next, ids and dates only, of
--    employees in the companies the caller administers. The read rules of attendance_correction ask three functions for each row, about
--    0.3 ms, which over a month of a whole group's requests is seconds. The page reads the 51 requests it shows under those rules as
--    before, so nothing is shown that they do not allow (the way of app.attendance_pending_visible_headers, 2503).
--
-- Additive: no existing row, rule or function changes, and the previous web version keeps working. With no template every
-- submission is decided as today. Locks: creating the foreign keys and the company trigger holds attendance_correction,
-- replacement_leave_request and company for a moment; lock_timeout keeps a busy table from queueing. Applies as the
-- restricted owner. Rollback: switch every template off.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE public.overtime_claim_template (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  code text NOT NULL,
  position integer,
  active boolean NOT NULL DEFAULT false,
  current_version_id uuid NOT NULL,
  all_companies boolean NOT NULL,
  company_ids uuid[] NOT NULL DEFAULT '{}',
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_by uuid,
  deleted_at timestamptz,
  CONSTRAINT overtime_claim_template_identity_uq UNIQUE (id, tenant_id),
  CONSTRAINT overtime_claim_template_position_uq UNIQUE (tenant_id, position) DEFERRABLE INITIALLY IMMEDIATE,
  CONSTRAINT overtime_claim_template_code_ck CHECK (code = btrim(code) AND char_length(code) BETWEEN 1 AND 40),
  CONSTRAINT overtime_claim_template_scope_ck CHECK (all_companies = (cardinality(company_ids) = 0) AND cardinality(company_ids) <= 500),
  CONSTRAINT overtime_claim_template_deleted_ck CHECK ((deleted_at IS NULL) = (position IS NOT NULL) AND (deleted_at IS NULL) = (deleted_by IS NULL)
    AND (deleted_at IS NULL OR NOT active)),
  CONSTRAINT overtime_claim_template_created_by_fk FOREIGN KEY (created_by, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT overtime_claim_template_updated_by_fk FOREIGN KEY (updated_by, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT overtime_claim_template_deleted_by_fk FOREIGN KEY (deleted_by, tenant_id) REFERENCES public.app_user (id, tenant_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX overtime_claim_template_code_uq ON public.overtime_claim_template (tenant_id, lower(code)) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE TABLE public.overtime_claim_template_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  template_id uuid NOT NULL,
  number integer NOT NULL,
  name text NOT NULL,
  description text,
  entitlement text NOT NULL,
  all_companies boolean NOT NULL,
  company_ids uuid[] NOT NULL DEFAULT '{}',
  criteria jsonb NOT NULL DEFAULT '{}',
  shift_ids uuid[] NOT NULL DEFAULT '{}',
  schedule_group_ids uuid[] NOT NULL DEFAULT '{}',
  has_salary_range boolean NOT NULL DEFAULT false,
  legal_note_confirmed_by uuid,
  legal_note_confirmed_at timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT overtime_claim_template_version_identity_uq UNIQUE (id, tenant_id),
  CONSTRAINT overtime_claim_template_version_number_uq UNIQUE (template_id, number),
  CONSTRAINT overtime_claim_template_version_number_ck CHECK (number >= 1),
  CONSTRAINT overtime_claim_template_version_name_ck CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 120),
  CONSTRAINT overtime_claim_template_version_description_ck CHECK (description IS NULL OR char_length(description) BETWEEN 1 AND 500),
  CONSTRAINT overtime_claim_template_version_entitlement_ck CHECK (entitlement IN ('pay', 'leave', 'both', 'none')),
  CONSTRAINT overtime_claim_template_version_scope_ck CHECK (all_companies = (cardinality(company_ids) = 0) AND cardinality(company_ids) <= 500),
  CONSTRAINT overtime_claim_template_version_schedule_ck CHECK (cardinality(shift_ids) <= 500 AND cardinality(schedule_group_ids) <= 500),
  -- The employee filters are the shared ones. The company is not among them (the template has its own), nor gender,
  -- nationality, religion and race.
  CONSTRAINT overtime_claim_template_version_criteria_ck CHECK (jsonb_typeof(criteria) = 'object' AND criteria - ARRAY['departmentIds', 'employmentTypes',
    'orgDivision', 'orgBranch', 'orgRegion', 'orgLine', 'orgSection', 'orgTeam', 'orgBase', 'employmentCategory', 'businessUnitIds', 'positionIds',
    'costCenterIds', 'workLocationIds', 'gradeIds', 'employmentStatuses', 'confirmationStatuses']::text[] = '{}'::jsonb),
  CONSTRAINT overtime_claim_template_version_legal_note_ck CHECK ((legal_note_confirmed_by IS NULL) = (legal_note_confirmed_at IS NULL)
    AND (legal_note_confirmed_by IS NULL OR (legal_note_confirmed_by = created_by AND entitlement IN ('leave', 'none')))),
  CONSTRAINT overtime_claim_template_version_template_fk FOREIGN KEY (template_id, tenant_id)
    REFERENCES public.overtime_claim_template (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT overtime_claim_template_version_created_by_fk FOREIGN KEY (created_by, tenant_id) REFERENCES public.app_user (id, tenant_id)
);
--> statement-breakpoint
-- Deferred: the template and its first version are inserted in one transaction and name each other.
ALTER TABLE public.overtime_claim_template ADD CONSTRAINT overtime_claim_template_current_version_fk
  FOREIGN KEY (current_version_id, tenant_id) REFERENCES public.overtime_claim_template_version (id, tenant_id) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
CREATE TABLE public.overtime_claim_version_salary (
  version_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  min_amount numeric(12, 2),
  max_amount numeric(12, 2),
  currency text NOT NULL,
  CONSTRAINT overtime_claim_version_salary_range_ck CHECK ((min_amount IS NOT NULL OR max_amount IS NOT NULL)
    AND (min_amount IS NULL OR min_amount >= 0) AND (max_amount IS NULL OR max_amount >= 0)
    AND (min_amount IS NULL OR max_amount IS NULL OR min_amount <= max_amount)),
  CONSTRAINT overtime_claim_version_salary_currency_ck CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT overtime_claim_version_salary_version_fk FOREIGN KEY (version_id, tenant_id)
    REFERENCES public.overtime_claim_template_version (id, tenant_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE public.overtime_claim_decision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  employment_id uuid NOT NULL,
  attendance_correction_id uuid REFERENCES public.attendance_correction(id) ON DELETE CASCADE,
  replacement_request_id uuid REFERENCES public.replacement_leave_request(id) ON DELETE CASCADE,
  worked_date date NOT NULL,
  version_id uuid,
  entitlement text NOT NULL,
  result text NOT NULL,
  shift_id uuid,
  schedule_group_id uuid,
  decided_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT overtime_claim_decision_correction_uq UNIQUE (attendance_correction_id),
  CONSTRAINT overtime_claim_decision_replacement_uq UNIQUE (replacement_request_id, worked_date),
  CONSTRAINT overtime_claim_decision_request_ck CHECK (num_nonnulls(attendance_correction_id, replacement_request_id) = 1),
  CONSTRAINT overtime_claim_decision_default_ck CHECK (version_id IS NOT NULL OR entitlement = 'both'),
  -- Only what was let through is filed. 'pay_kept': Replacement Leave Only, and the employee keeps the right to Overtime Pay.
  CONSTRAINT overtime_claim_decision_result_ck CHECK (CASE WHEN attendance_correction_id IS NOT NULL
    THEN (result = 'allowed' AND entitlement IN ('pay', 'both')) OR (result = 'pay_kept' AND entitlement = 'leave')
    ELSE result = 'allowed' AND entitlement IN ('leave', 'both') END),
  CONSTRAINT overtime_claim_decision_employment_fk FOREIGN KEY (employment_id, tenant_id)
    REFERENCES public.employment (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT overtime_claim_decision_version_fk FOREIGN KEY (version_id, tenant_id)
    REFERENCES public.overtime_claim_template_version (id, tenant_id)
);
--> statement-breakpoint
CREATE INDEX overtime_claim_decision_version_idx ON public.overtime_claim_decision (version_id) WHERE version_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX overtime_claim_decision_employment_idx ON public.overtime_claim_decision (tenant_id, employment_id);
--> statement-breakpoint
REVOKE ALL ON public.overtime_claim_template, public.overtime_claim_template_version, public.overtime_claim_version_salary,
 public.overtime_claim_decision FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.overtime_claim_template, public.overtime_claim_template_version, public.overtime_claim_version_salary,
 public.overtime_claim_decision TO ai_hr_app;
--> statement-breakpoint
-- The place is not among them: a move goes through app.overtime_claim_template_move.
GRANT UPDATE (code, active, current_version_id, all_companies, company_ids, updated_by, updated_at, deleted_by, deleted_at)
 ON public.overtime_claim_template TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.overtime_claim_template ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_claim_template_version ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_claim_version_salary ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_claim_decision ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY overtime_claim_template_read ON public.overtime_claim_template FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.is_group_admin())
  OR (all_companies AND cardinality((SELECT app.admin_company_ids())::uuid[]) > 0) OR company_ids && (SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY overtime_claim_template_insert ON public.overtime_claim_template FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE
  AND created_by = (SELECT app.current_user_id()) AND updated_by = (SELECT app.current_user_id())
  AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND company_ids <@ (SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
-- USING asks about the companies the template has, WITH CHECK about the ones it gets.
CREATE POLICY overtime_claim_template_update ON public.overtime_claim_template FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND deleted_at IS NULL AND (SELECT app.principal_snapshot_current()) IS TRUE
  AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND company_ids <@ (SELECT app.admin_company_ids())::uuid[])))
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND updated_by = (SELECT app.current_user_id())
  AND (deleted_by IS NULL OR deleted_by = (SELECT app.current_user_id()))
  AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND company_ids <@ (SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
CREATE POLICY overtime_claim_template_version_read ON public.overtime_claim_template_version FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.is_group_admin())
  OR (all_companies AND cardinality((SELECT app.admin_company_ids())::uuid[]) > 0) OR company_ids && (SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
-- The version's own companies, and the template's as they are now: a version can never be added to somebody else's template.
CREATE POLICY overtime_claim_template_version_insert ON public.overtime_claim_template_version FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.principal_snapshot_current()) IS TRUE
  AND created_by = (SELECT app.current_user_id())
  AND ((SELECT app.is_group_admin()) OR (NOT all_companies AND company_ids <@ (SELECT app.admin_company_ids())::uuid[]))
  AND EXISTS (SELECT 1 FROM public.overtime_claim_template t WHERE t.id = overtime_claim_template_version.template_id
   AND t.tenant_id = overtime_claim_template_version.tenant_id AND t.deleted_at IS NULL
   AND ((SELECT app.is_group_admin()) OR (NOT t.all_companies AND t.company_ids <@ (SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY overtime_claim_version_salary_read ON public.overtime_claim_version_salary FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.overtime_claim_template_version v
  WHERE v.id = overtime_claim_version_salary.version_id AND v.tenant_id = overtime_claim_version_salary.tenant_id
   AND ((SELECT app.is_group_admin()) OR (NOT v.all_companies AND v.company_ids <@ (SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY overtime_claim_version_salary_insert ON public.overtime_claim_version_salary FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.overtime_claim_template_version v
  WHERE v.id = overtime_claim_version_salary.version_id AND v.tenant_id = overtime_claim_version_salary.tenant_id
   AND v.has_salary_range AND v.created_by = (SELECT app.current_user_id())
   AND ((SELECT app.is_group_admin()) OR (NOT v.all_companies AND v.company_ids <@ (SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY overtime_claim_decision_read ON public.overtime_claim_decision FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.employment e WHERE e.id = overtime_claim_decision.employment_id
  AND e.tenant_id = overtime_claim_decision.tenant_id AND e.company_id = ANY ((SELECT app.admin_company_ids())::uuid[])));
--> statement-breakpoint
-- The guard below ties the row to a request this very transaction filed; the request's own rules said who may file it.
CREATE POLICY overtime_claim_decision_insert ON public.overtime_claim_decision FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.overtime_claim_template
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.overtime_claim_template_version
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.overtime_claim_version_salary
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_no_decision BEFORE INSERT OR UPDATE OR DELETE ON public.overtime_claim_decision
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_no_decision('any');
--> statement-breakpoint
-- The template's place, its switch and its deletion. A definer: the order and the limit count templates the caller may not
-- read. A new template goes last and starts switched off. The tenant's list is locked, so two people never get one place.
CREATE FUNCTION app.overtime_claim_template_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.active OR NEW.deleted_at IS NOT NULL THEN
   RAISE EXCEPTION 'A new OT Claimable Condition template starts switched off' USING ERRCODE='23514'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('overtime-claim-templates:'||NEW.tenant_id::text,0));
  SELECT coalesce(max(t.position),0)+1 INTO NEW.position FROM public.overtime_claim_template t WHERE t.tenant_id=NEW.tenant_id;
  RETURN NEW;
 END IF;
 IF NEW.deleted_at IS NOT NULL THEN
  NEW.position:=NULL; NEW.active:=false;
 ELSIF NEW.active AND NOT OLD.active THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('overtime-claim-templates:'||NEW.tenant_id::text,0));
  IF (SELECT count(*) FROM public.overtime_claim_template t WHERE t.tenant_id=NEW.tenant_id AND t.active)>=100 THEN
   RAISE EXCEPTION 'At most 100 OT Claimable Condition templates can be switched on' USING ERRCODE='23514',CONSTRAINT='overtime_claim_template_active_max'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_claim_template_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER overtime_claim_template_guard BEFORE INSERT OR UPDATE ON public.overtime_claim_template
 FOR EACH ROW EXECUTE FUNCTION app.overtime_claim_template_guard();
--> statement-breakpoint
-- Every listed company, shift and Schedule Group belongs to the row's own tenant (a UUID array cannot carry a foreign key).
CREATE FUNCTION app.overtime_claim_version_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF (SELECT count(DISTINCT x) FROM unnest(NEW.company_ids) x)<>cardinality(NEW.company_ids)
  OR EXISTS(SELECT 1 FROM unnest(NEW.company_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.company c WHERE c.id=x AND c.tenant_id=NEW.tenant_id))
  OR EXISTS(SELECT 1 FROM unnest(NEW.shift_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.shift s WHERE s.id=x AND s.tenant_id=NEW.tenant_id))
  OR EXISTS(SELECT 1 FROM unnest(NEW.schedule_group_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.attendance_rule r WHERE r.id=x AND r.tenant_id=NEW.tenant_id)) THEN
  RAISE EXCEPTION 'OT Claimable Condition: companies, shifts and Schedule Groups must be distinct ones of the tenant' USING ERRCODE='23503';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_claim_version_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER overtime_claim_version_guard BEFORE INSERT ON public.overtime_claim_template_version
 FOR EACH ROW EXECUTE FUNCTION app.overtime_claim_version_guard();
--> statement-breakpoint
-- At commit: the template repeats the companies of one of its own versions, and a version has a salary range exactly when it
-- says so. A range can therefore never be added to a version later.
CREATE FUNCTION app.overtime_claim_whole() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='overtime_claim_template' THEN
  IF EXISTS(SELECT 1 FROM public.overtime_claim_template t WHERE t.id=NEW.id AND NOT EXISTS(SELECT 1 FROM public.overtime_claim_template_version v
    WHERE v.id=t.current_version_id AND v.template_id=t.id AND v.tenant_id=t.tenant_id AND v.all_companies=t.all_companies AND v.company_ids=t.company_ids)) THEN
   RAISE EXCEPTION 'OT Claimable Condition: the template and its version name different companies' USING ERRCODE='23514'; END IF;
 ELSIF EXISTS(SELECT 1 FROM public.overtime_claim_template_version v WHERE v.id=NEW.id
   AND v.has_salary_range<>EXISTS(SELECT 1 FROM public.overtime_claim_version_salary r WHERE r.version_id=v.id)) THEN
  RAISE EXCEPTION 'OT Claimable Condition: the salary range of the version is incomplete' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_claim_whole() FROM PUBLIC;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER overtime_claim_template_whole AFTER INSERT OR UPDATE OF current_version_id, all_companies, company_ids ON public.overtime_claim_template
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.overtime_claim_whole();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER overtime_claim_version_whole AFTER INSERT ON public.overtime_claim_template_version
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.overtime_claim_whole();
--> statement-breakpoint
-- A decision belongs to a request that this transaction filed for the same employee and date, and repeats its version's answer.
CREATE FUNCTION app.overtime_claim_decision_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT (EXISTS(SELECT 1 FROM public.attendance_correction c WHERE c.id=NEW.attendance_correction_id AND c.tenant_id=NEW.tenant_id
    AND c.employment_id=NEW.employment_id AND c.attendance_date=NEW.worked_date AND c.requested_ot_minutes IS NOT NULL AND c.created_at=transaction_timestamp())
   OR EXISTS(SELECT 1 FROM public.replacement_leave_request r WHERE r.id=NEW.replacement_request_id AND r.tenant_id=NEW.tenant_id
    AND r.employment_id=NEW.employment_id AND r.created_at=transaction_timestamp())) THEN
  RAISE EXCEPTION 'The overtime claim decision is recorded only with the request it decides' USING ERRCODE='42501';
 END IF;
 IF NEW.version_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.overtime_claim_template_version v
   WHERE v.id=NEW.version_id AND v.tenant_id=NEW.tenant_id AND v.entitlement=NEW.entitlement) THEN
  RAISE EXCEPTION 'The overtime claim decision differs from its template' USING ERRCODE='23514';
 END IF;
 NEW.decided_at:=transaction_timestamp();
 RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_claim_decision_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER overtime_claim_decision_guard BEFORE INSERT ON public.overtime_claim_decision
 FOR EACH ROW EXECUTE FUNCTION app.overtime_claim_decision_guard();
--> statement-breakpoint
-- One place up or down. Allowed to whoever may write the template: only employees of its own companies can be affected, because
-- a template the caller cannot read shares no company with it. Such templates are stepped over and keep their own order.
-- p_neighbour is the template the caller saw next to it; false when the list has changed since, and nothing is moved.
CREATE FUNCTION app.overtime_claim_template_move(p_template uuid,p_neighbour uuid,p_up boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();everywhere boolean:=app.is_group_admin();held jsonb;mine public.overtime_claim_template;
 administered uuid[];beside uuid;place integer;
BEGIN
 held:=app.employment_admin_maps(true)->'a';
 administered:=ARRAY(SELECT c.id FROM public.company c WHERE c.tenant_id=t AND coalesce((held ? 'all') OR (held->'ids') ? c.id::text,false));
 IF t IS NULL OR p_up IS NULL OR app.principal_snapshot_current() IS NOT TRUE OR app.current_agent_principal() IS NOT NULL THEN
  RAISE EXCEPTION 'Only an administrator orders the OT Claimable Condition templates' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('overtime-claim-templates:'||t::text,0));
 SELECT x.* INTO mine FROM public.overtime_claim_template x WHERE x.id=p_template AND x.tenant_id=t AND x.deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT (coalesce(everywhere,false) OR (NOT mine.all_companies AND mine.company_ids<@administered)) THEN
  RAISE EXCEPTION 'Only an administrator of every company of the template moves it' USING ERRCODE='42501'; END IF;
 SELECT x.id,x.position INTO beside,place FROM public.overtime_claim_template x
 WHERE x.tenant_id=t AND x.deleted_at IS NULL AND (coalesce(everywhere,false) OR x.all_companies OR x.company_ids&&administered)
  AND CASE WHEN p_up THEN x.position<mine.position ELSE x.position>mine.position END
 ORDER BY abs(x.position-mine.position) LIMIT 1;
 IF beside IS NULL OR beside IS DISTINCT FROM p_neighbour THEN RETURN false; END IF;
 UPDATE public.overtime_claim_template x SET position=CASE WHEN x.id=mine.id THEN place WHEN p_up THEN x.position+1 ELSE x.position-1 END
 WHERE x.tenant_id=t AND x.position BETWEEN least(place,mine.position) AND greatest(place,mine.position);
 RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_claim_template_move(uuid,uuid,boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.overtime_claim_template_move(uuid,uuid,boolean) TO ai_hr_app;
--> statement-breakpoint
-- Who may ask the three readers about an employee (header). Returns the employee's tenant, or raises. The application cannot call
-- it. The permission to request for an employee: a company's own setting wins over the tenant's, which wins over the default
-- (lib/payroll-permissions.ts 'attendance.request_on_behalf': HR, super administrator, manager), and a refusal wins over a grant.
CREATE FUNCTION app.overtime_claim_subject(p_employment uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();subject public.employment;held text[];allowed boolean;
BEGIN
 SELECT e.* INTO subject FROM public.employment e WHERE e.id=p_employment AND e.tenant_id=t AND e.voided_at IS NULL;
 IF subject.id IS NOT NULL THEN
  IF coalesce(app.is_self_person(subject.person_id),false) OR coalesce(app.can_admin_employment(subject.id),false) THEN RETURN t; END IF;
  held:=ARRAY(SELECT DISTINCT g.role::text FROM app.current_grants() g
   WHERE g.company_id IS NULL OR g.company_id=subject.company_id OR app.is_company_descendant(subject.company_id,g.company_id));
  WITH configured AS (SELECT p.role::text AS role,p.allowed,p.company_id FROM public.payroll_permission_grant p WHERE p.tenant_id=t
    AND p.permission_key='attendance.request_on_behalf' AND (p.company_id=subject.company_id OR p.company_id IS NULL)),
   effective AS (SELECT c.role,c.allowed FROM configured c WHERE (c.company_id IS NOT NULL)=EXISTS(SELECT 1 FROM configured own WHERE own.company_id IS NOT NULL))
  SELECT CASE WHEN EXISTS(SELECT 1 FROM effective)
    THEN EXISTS(SELECT 1 FROM effective a WHERE a.allowed AND a.role=ANY(held) AND NOT EXISTS(SELECT 1 FROM effective d WHERE d.role=a.role AND NOT d.allowed))
    ELSE held&&ARRAY['hr_admin','super_admin','manager'] END INTO allowed;
  IF allowed AND EXISTS(SELECT 1 FROM public.app_user u JOIN public.employment me ON me.person_id=u.person_id AND me.tenant_id=u.tenant_id
    WHERE u.id=app.current_user_id() AND u.tenant_id=t AND u.archived_at IS NULL AND NOT app.login_blocked(u.id) AND u.person_id<>subject.person_id
     AND me.terminated_on IS NULL AND app.is_admin_report_of(subject.id,me.id)) THEN RETURN t; END IF;
 END IF;
 RAISE EXCEPTION 'OT Claimable Condition cannot be read for this employee' USING ERRCODE='42501';
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_claim_subject(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION app.overtime_claim_candidates(p_employment uuid,p_company uuid)
RETURNS TABLE(version_id uuid,place integer,entitlement text,criteria jsonb,shift_ids uuid[],schedule_group_ids uuid[],has_salary_range boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.overtime_claim_subject(p_employment);
BEGIN
 -- No company: the employer of the date is not proven. The answer is then only whether any template is on at all, as one row
 -- without a version, so that the caller refuses instead of reading "no template".
 IF p_company IS NULL THEN
  RETURN QUERY SELECT NULL::uuid,0,NULL::text,NULL::jsonb,NULL::uuid[],NULL::uuid[],NULL::boolean
   WHERE EXISTS(SELECT 1 FROM public.overtime_claim_template x WHERE x.tenant_id=t AND x.active AND x.deleted_at IS NULL);
  RETURN;
 END IF;
 -- The employee's own companies only: the present one, and those of the dated records.
 IF NOT EXISTS(SELECT 1 FROM public.employment e WHERE e.id=p_employment AND e.company_id=p_company)
  AND NOT EXISTS(SELECT 1 FROM public.assignment a WHERE a.employment_id=p_employment AND a.company_id=p_company AND a.superseded_at IS NULL) THEN
  RAISE EXCEPTION 'OT Claimable Condition cannot be read for this company' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT v.id,x.position,v.entitlement,v.criteria,v.shift_ids,v.schedule_group_ids,v.has_salary_range
  FROM public.overtime_claim_template x JOIN public.overtime_claim_template_version v ON v.id=x.current_version_id AND v.tenant_id=x.tenant_id
  WHERE x.tenant_id=t AND x.active AND x.deleted_at IS NULL AND (x.all_companies OR p_company=ANY(x.company_ids))
  ORDER BY x.position;
END;
$$;
--> statement-breakpoint
-- One row for each version that is in force and each date; a version without a row is no longer in force, and the caller refuses.
CREATE FUNCTION app.overtime_claim_salary_matches(p_employment uuid,p_versions uuid[],p_dates date[]) RETURNS TABLE(version_id uuid,on_date date,matches boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.overtime_claim_subject(p_employment);
BEGIN
 RETURN QUERY SELECT r.version_id,d.day,EXISTS(SELECT 1 FROM public.compensation k WHERE k.employment_id=p_employment AND k.tenant_id=t AND k.superseded_at IS NULL
   AND k.valid_from<=d.day AND (k.valid_to IS NULL OR k.valid_to>d.day) AND k.currency=r.currency
   AND (r.min_amount IS NULL OR k.basic_salary>=r.min_amount) AND (r.max_amount IS NULL OR k.basic_salary<=r.max_amount))
  FROM public.overtime_claim_version_salary r
  JOIN public.overtime_claim_template x ON x.current_version_id=r.version_id AND x.tenant_id=r.tenant_id AND x.active AND x.deleted_at IS NULL
  CROSS JOIN (SELECT DISTINCT q.day FROM unnest(p_dates) q(day) WHERE q.day IS NOT NULL) d
  WHERE r.tenant_id=t AND r.version_id=ANY(p_versions);
END;
$$;
--> statement-breakpoint
-- p_ceilings and p_dates go in pairs. The salary covering the date and the present one (the row the overtime law check reads)
-- must both be in ringgit and above the date's ceiling; no salary on record keeps the right.
CREATE FUNCTION app.overtime_claim_keeps_pay(p_employment uuid,p_ceilings numeric[],p_dates date[]) RETURNS TABLE(on_date date,keeps boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.overtime_claim_subject(p_employment);
BEGIN
 RETURN QUERY SELECT a.day,NOT coalesce(
   (a.ceiling=4000
    OR EXISTS(SELECT 1 FROM public.statutory_component_override o WHERE o.tenant_id=t AND o.country='MY' AND o.body='ot'
      AND o.archived_at IS NULL AND o.effective_from<=a.day AND o.data->'wageCeiling'=to_jsonb(a.ceiling))
    OR EXISTS(SELECT 1 FROM public.statutory_ruleset r WHERE r.tenant_id=t AND r.country='MY'
      AND r.archived_at IS NULL AND r.effective_from<=a.day AND r.data->'ot'->'wageCeiling'=to_jsonb(a.ceiling))
    OR EXISTS(SELECT 1 FROM public.statutory_pack s WHERE s.country='MY' AND s.effective_from<=a.day AND s.data->'ot'->'wageCeiling'=to_jsonb(a.ceiling)))
   AND pay.covered AND pay.present AND pay.ringgit AND pay.lowest>a.ceiling,false)
  FROM unnest(p_ceilings,p_dates) a(ceiling,day)
  CROSS JOIN LATERAL (SELECT min(k.basic_salary+coalesce(k.monthly_allowance,0)) AS lowest,
    bool_or(k.valid_from<=a.day AND (k.valid_to IS NULL OR k.valid_to>a.day)) AS covered,bool_or(k.valid_to IS NULL) AS present,
    bool_and(k.currency='MYR') AS ringgit
   FROM public.compensation k WHERE k.employment_id=p_employment AND k.tenant_id=t AND k.superseded_at IS NULL
    AND (k.valid_to IS NULL OR (k.valid_from<=a.day AND k.valid_to>a.day))) pay
  WHERE a.day IS NOT NULL;
END;
$$;
--> statement-breakpoint
-- "Check matches" on the page, for HR of EVERY company asked about; anybody else gets an error. Which employees have a salary on
-- record for the date, whether it is inside the range being typed, and whether their wages are at or below the company's overtime
-- ceiling or in another currency than ringgit, on the basis of app.overtime_claim_keeps_pay. No amount comes back. These people may read the salaries themselves; row
-- security asks who may, for every salary of every employee, which takes seconds in a large group.
CREATE FUNCTION app.overtime_claim_check_wages(p_companies uuid[],p_ceilings numeric[],p_min numeric,p_max numeric,p_currency text,p_as_of date)
RETURNS TABLE(employee uuid,recorded boolean,in_range boolean,may_be_protected boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();held jsonb:=app.employment_admin_maps(true)->'a';
BEGIN
 IF t IS NULL OR p_as_of IS NULL OR app.current_agent_principal() IS NOT NULL OR EXISTS(SELECT 1 FROM unnest(p_companies) x WHERE NOT EXISTS(
   SELECT 1 FROM public.company c WHERE c.id=x AND c.tenant_id=t AND coalesce((held ? 'all') OR (held->'ids') ? c.id::text,false))) THEN
  RAISE EXCEPTION 'Only an administrator of every company checks who matches an OT Claimable Condition template' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT e.id,bool_or(k.covers),bool_or(k.covers AND k.currency=p_currency AND (p_min IS NULL OR k.basic_salary>=p_min)
    AND (p_max IS NULL OR k.basic_salary<=p_max)),coalesce(min(a.ceiling) IS NOT NULL AND (min(k.wages)<=min(a.ceiling) OR bool_or(k.currency<>'MYR')),false)
  FROM unnest(p_companies,p_ceilings) a(company,ceiling)
  JOIN public.employment e ON e.company_id=a.company AND e.tenant_id=t AND e.voided_at IS NULL
  JOIN LATERAL (SELECT s.basic_salary,s.currency,s.basic_salary+coalesce(s.monthly_allowance,0) AS wages,
    s.valid_from<=p_as_of AND (s.valid_to IS NULL OR s.valid_to>p_as_of) AS covers
   FROM public.compensation s WHERE s.employment_id=e.id AND s.tenant_id=t AND s.superseded_at IS NULL
    AND (s.valid_to IS NULL OR (s.valid_from<=p_as_of AND s.valid_to>p_as_of))) k ON true
  GROUP BY e.id;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_claim_check_wages(uuid[],numeric[],numeric,numeric,text,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.overtime_claim_check_wages(uuid[],numeric[],numeric,numeric,text,date) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.overtime_claim_application_keys(p_employments uuid[],p_from date,p_to date,p_before date,p_before_id uuid,p_limit integer)
RETURNS TABLE(request uuid,worked date)
LANGUAGE sql STABLE SECURITY DEFINER ROWS 51 SET search_path=pg_catalog,public,pg_temp AS $$
 WITH held AS MATERIALIZED (SELECT app.current_tenant_id() AS tenant,app.employment_admin_maps(true)->'a' AS admin),
  administered AS MATERIALIZED (SELECT c.id FROM held JOIN public.company c ON c.tenant_id=held.tenant
   AND coalesce((held.admin ? 'all') OR (held.admin->'ids') ? c.id::text,false))
 SELECT q.id,q.attendance_date
 FROM held CROSS JOIN unnest(p_employments) x(id)
 JOIN public.employment e ON e.id=x.id AND e.tenant_id=held.tenant JOIN administered ON administered.id=e.company_id
 JOIN public.attendance_correction q ON q.employment_id=e.id AND q.tenant_id=held.tenant
 WHERE q.requested_ot_minutes IS NOT NULL AND q.attendance_date>=p_from AND (p_to IS NULL OR q.attendance_date<=p_to)
  AND (p_before IS NULL OR (q.attendance_date,q.id)<(p_before,p_before_id))
 ORDER BY q.attendance_date DESC,q.id DESC LIMIT least(p_limit,200)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_claim_application_keys(uuid[],date,date,date,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.overtime_claim_application_keys(uuid[],date,date,date,uuid,integer) TO ai_hr_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_claim_candidates(uuid,uuid),app.overtime_claim_salary_matches(uuid,uuid[],date[]),
 app.overtime_claim_keeps_pay(uuid,numeric[],date[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.overtime_claim_candidates(uuid,uuid),app.overtime_claim_salary_matches(uuid,uuid[],date[]),
 app.overtime_claim_keeps_pay(uuid,numeric[],date[]) TO ai_hr_app;
--> statement-breakpoint
-- Company retention, as 10660: the delete panel's in-use answer (to an administrator of the company or of one above it) and the
-- delete guard. A company that a template names is kept until the template is deleted or no longer names it.
CREATE FUNCTION app.overtime_claim_company_in_use(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH RECURSIVE up(id,path) AS (
  SELECT c.id,ARRAY[c.id] FROM public.company c WHERE c.tenant_id=app.current_tenant_id() AND c.id=p_company
  UNION ALL
  SELECT parent.id,up.path||parent.id FROM up JOIN public.company parent ON parent.id=app.company_org_current_parent(up.id)
  WHERE parent.tenant_id=app.current_tenant_id() AND NOT parent.id=ANY(up.path)
 )
 SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role IN ('hr_admin','super_admin')
   AND (g.company_id IS NULL OR g.company_id IN (SELECT up.id FROM up)))
  AND EXISTS(SELECT 1 FROM public.overtime_claim_template x WHERE x.tenant_id=app.current_tenant_id() AND x.deleted_at IS NULL AND p_company=ANY(x.company_ids))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_claim_company_in_use(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.overtime_claim_company_in_use(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.overtime_claim_company_delete_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.overtime_claim_template x WHERE x.tenant_id=OLD.tenant_id AND x.deleted_at IS NULL AND OLD.id=ANY(x.company_ids)) THEN
  RAISE EXCEPTION 'Company is retained by an OT Claimable Condition template' USING ERRCODE='23503';
 END IF;
 RETURN OLD;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_claim_company_delete_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER overtime_claim_company_delete_guard BEFORE DELETE ON public.company
 FOR EACH ROW EXECUTE FUNCTION app.overtime_claim_company_delete_guard();
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
