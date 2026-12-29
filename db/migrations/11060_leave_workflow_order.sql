-- 11060: the leave approval workflows are one list, read from the top (board 86f2a191, approved plan revision 3).
--
-- Until now a workflow (leave_approval_template) had a name, its levels and its CC people. Who follows it was written somewhere
-- else: in leave_approval_policy, one leave type and company at a time, or, after the conversion of 8990, in leave_approval_rule.
-- From now on a workflow says itself which companies and employees it is for, and has a place in one order. For each application
-- the first active workflow, from the top, that covers the employee decides; where none does, the built-in steps (Direct
-- Superior, then HR). A workflow the leave type itself chose (10880) still comes first, for the employees it covers.
--
-- THE SWITCH IS PER ACCOUNT. leave_approval_workflow_order has one row for an account whose list decides. Without that row the
-- lookups of before decide, every screen of before stays, and nothing here is read. The row is written by the conversion
-- (core/leave-workflow-conversion.ts, run by scripts/convert-leave-workflow-order.ts), only after it has replayed every employee
-- and found no difference, and by step 6 below.
--
-- 1. leave_approval_template: code (unique in the account whatever its letter case), priority (the place in the order, NULL for an
--    archived workflow; the screen numbers the active ones 1, 2, 3), all_companies, eligibility (the Attendance workflow's groups:
--    any value within a field, every filled field of a group, any group). New columns are NULL or have a default.
-- 2. leave_approval_template_company: the companies of a workflow that is not for all of them. Its key holds the company: one
--    that a workflow names is not deleted until HR takes it out of the workflow (core/company-refs.ts).
-- 3. leave_workflow_use: a workflow that has decided an application, written once, by the application. Its key is what
--    stops the delete of a workflow that was used. Nothing about the application or the employee is in it.
-- 4. leave_approval_workflow_order: the switch, the version an order was read at (a stale order is refused), and the evidence of
--    the conversion.
-- 5. app.leave_submission_approvers (10870) also names the people of a workflow that the order may give the employee.
--
-- ROW SECURITY. Every session of the account reads all four, because the employee who applies resolves the workflow. Writing:
--   an administrator of some companies writes only a workflow whose companies are all theirs, and "all companies" is written only
--   by an administrator of every company (plan D6). That holds for the workflow's own row, so also for its priority: the places of
--   somebody else's workflows cannot be moved, and priority is a double so that a row goes between two others without touching
--   them. The restrictive rules on leave_approval_template ask nothing of an account that has no order row: there an administrator
--   writes a workflow exactly as before.
--   app.is_admin() and app.admin_company_ids() take no column of a row, so each runs once per statement (ADR 0181).
-- An acting AI agent run writes neither the companies nor the order (a_ai_agent_person_only), as it cannot write the workflow. It
-- may file an application, so leave_workflow_use has no such trigger.
--
-- 6. THE ACCOUNTS WITH NOTHING TO CONVERT. An account without one active assignment and without one current rule sends everybody
--    to its default workflow, or to the built-in steps when it has no active workflow at all. Such an account gets its order here:
--    the default covers all companies and comes first, every other active workflow covers all companies and comes after it, so it
--    decides nothing until HR moves it up. The same approvers for everyone, by construction. AN ACCOUNT WITH ACTIVE WORKFLOWS AND
--    NO DEFAULT IS LEFT ALONE, because there the first workflow of the list would take over from the built-in steps: the script
--    handles it. Every account with an assignment or a rule is left alone as well.
--
-- DISCARD PLANS comes before step 6. The rule-version trigger rewrites the row with jsonb_populate_record, and PostgreSQL keeps the
-- columns that call saw first until the transaction ends (10950's header). It touches this session only.
--
-- leave_approval_policy, leave_approval_rule, leave_approval_rule_cutover and is_tenant_default are not changed and not read
-- after the switch. They stay so that THE PREVIOUS BUILD, which knows none of the new columns, keeps sending every application
-- where it went before. A workflow the previous build creates has no code, no companies and no place: it covers nobody.
-- Rollback: restore 10870's body, then drop the three policies on leave_approval_template, the three tables and the four columns.
--
-- Needs 8990 (leave_approval_rule), 10870 and 10880 (the key (tenant_id, id) of leave_approval_template).
-- Applies as the restricted owner. leave_approval_template holds a few rows per account. lock_timeout bounds the wait.
DO $preflight$
BEGIN
 IF (SELECT bool_or(c.relforcerowsecurity) FROM pg_catalog.pg_class c
     WHERE c.oid IN ('public.leave_approval_template'::regclass,'public.leave_approval_policy'::regclass,'public.leave_approval_rule'::regclass)) THEN
  RAISE EXCEPTION '11060: row security is forced on a leave approval table, so the owner would see no row' USING ERRCODE='55000';
 END IF;
END $preflight$;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE public.leave_approval_template
 ADD COLUMN code text CONSTRAINT leave_approval_template_code_ck CHECK (code ~ '^[A-Za-z0-9_-]{1,40}$'),
 ADD COLUMN priority double precision CONSTRAINT leave_approval_template_priority_ck CHECK (priority > 0 AND priority < 1000000000),
 ADD COLUMN all_companies boolean NOT NULL DEFAULT false,
 ADD COLUMN eligibility jsonb NOT NULL DEFAULT '{}'::jsonb
  CONSTRAINT leave_approval_template_eligibility_ck CHECK (jsonb_typeof(eligibility) = 'object' AND pg_column_size(eligibility) <= 262144);
--> statement-breakpoint
CREATE UNIQUE INDEX leave_approval_template_code_uq ON public.leave_approval_template (tenant_id, lower(code));
--> statement-breakpoint
-- Two active workflows of an account never share a place. Checked at the end of the statement, so that one UPDATE can number a
-- whole list again; a partial UNIQUE cannot be deferred, an exclusion of equal values can.
ALTER TABLE public.leave_approval_template
 ADD CONSTRAINT leave_approval_template_priority_ex EXCLUDE USING btree (tenant_id WITH =, priority WITH =) WHERE (active)
 DEFERRABLE INITIALLY IMMEDIATE;
--> statement-breakpoint
CREATE TABLE public.leave_approval_workflow_order (
 tenant_id uuid PRIMARY KEY REFERENCES public.tenant(id),
 version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
 started_at timestamptz NOT NULL DEFAULT now(),
 started_by uuid,
 report jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(report) = 'object' AND pg_column_size(report) <= 262144),
 changed_at timestamptz NOT NULL DEFAULT now(),
 changed_by uuid
);
--> statement-breakpoint
CREATE TABLE public.leave_approval_template_company (
 template_id uuid NOT NULL,
 company_id uuid NOT NULL,
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 PRIMARY KEY (template_id, company_id),
 CONSTRAINT leave_approval_template_company_template_fk FOREIGN KEY (tenant_id, template_id)
  REFERENCES public.leave_approval_template (tenant_id, id) ON DELETE CASCADE,
 CONSTRAINT leave_approval_template_company_company_tenant_fk FOREIGN KEY (company_id, tenant_id)
  REFERENCES public.company (id, tenant_id)
);
--> statement-breakpoint
CREATE INDEX leave_approval_template_company_company_idx ON public.leave_approval_template_company (company_id, tenant_id);
--> statement-breakpoint
CREATE TABLE public.leave_workflow_use (
 template_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 first_used_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT leave_workflow_use_template_fk FOREIGN KEY (tenant_id, template_id)
  REFERENCES public.leave_approval_template (tenant_id, id)
);
--> statement-breakpoint
ALTER TABLE public.leave_approval_workflow_order ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.leave_approval_template_company ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.leave_workflow_use ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.leave_approval_workflow_order, public.leave_approval_template_company, public.leave_workflow_use FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.leave_approval_workflow_order TO ai_hr_app;
--> statement-breakpoint
GRANT UPDATE (version, changed_at, changed_by) ON public.leave_approval_workflow_order TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.leave_approval_template_company TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.leave_workflow_use TO ai_hr_app;
--> statement-breakpoint
CREATE POLICY leave_approval_workflow_order_read ON public.leave_approval_workflow_order FOR SELECT
 USING (tenant_id = app.current_tenant_id());
--> statement-breakpoint
-- An administrator of every company switches an account. In an account that has no active workflow, assignment or rule there is
-- nobody to move, so the administrator who adds its first workflow may.
CREATE POLICY leave_approval_workflow_order_start ON public.leave_approval_workflow_order FOR INSERT
 WITH CHECK (tenant_id = app.current_tenant_id() AND (SELECT app.is_admin()) AND (
  NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id()
   AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[])))
  OR (NOT EXISTS (SELECT 1 FROM public.leave_approval_template t WHERE t.tenant_id = app.current_tenant_id() AND t.active)
   AND NOT EXISTS (SELECT 1 FROM public.leave_approval_policy p WHERE p.tenant_id = app.current_tenant_id() AND p.active)
   AND NOT EXISTS (SELECT 1 FROM public.leave_approval_rule r WHERE r.tenant_id = app.current_tenant_id() AND r.superseded_at IS NULL))));
--> statement-breakpoint
CREATE POLICY leave_approval_workflow_order_change ON public.leave_approval_workflow_order FOR UPDATE
 USING (tenant_id = app.current_tenant_id() AND (SELECT app.is_admin()))
 WITH CHECK (tenant_id = app.current_tenant_id() AND (SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_approval_template_company_read ON public.leave_approval_template_company FOR SELECT
 USING (tenant_id = app.current_tenant_id());
--> statement-breakpoint
-- A company is added to, or taken out of, a workflow only by an administrator of it and of every company the workflow has.
CREATE POLICY leave_approval_template_company_add ON public.leave_approval_template_company FOR INSERT
 WITH CHECK (tenant_id = app.current_tenant_id() AND (SELECT app.is_admin())
  AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])
  AND NOT EXISTS (SELECT 1 FROM public.leave_approval_template t WHERE t.id = leave_approval_template_company.template_id AND t.all_companies)
  AND NOT EXISTS (SELECT 1 FROM public.leave_approval_template_company other WHERE other.template_id = leave_approval_template_company.template_id
   AND NOT (other.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY leave_approval_template_company_remove ON public.leave_approval_template_company FOR DELETE
 USING (tenant_id = app.current_tenant_id() AND (SELECT app.is_admin())
  AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])
  AND NOT EXISTS (SELECT 1 FROM public.leave_approval_template_company other WHERE other.template_id = leave_approval_template_company.template_id
   AND NOT (other.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY leave_workflow_use_read ON public.leave_workflow_use FOR SELECT
 USING (tenant_id = app.current_tenant_id());
--> statement-breakpoint
CREATE POLICY leave_workflow_use_add ON public.leave_workflow_use FOR INSERT
 WITH CHECK (tenant_id = app.current_tenant_id());
--> statement-breakpoint
CREATE POLICY leave_approval_template_scope_insert ON public.leave_approval_template AS RESTRICTIVE FOR INSERT TO ai_hr_app
 WITH CHECK (NOT all_companies OR NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id()
  AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY leave_approval_template_scope_update ON public.leave_approval_template AS RESTRICTIVE FOR UPDATE TO ai_hr_app
 USING (NOT EXISTS (SELECT 1 FROM public.leave_approval_workflow_order o WHERE o.tenant_id = app.current_tenant_id())
  OR CASE WHEN all_companies
   THEN NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id()
    AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[])))
   ELSE NOT EXISTS (SELECT 1 FROM public.leave_approval_template_company l WHERE l.template_id = leave_approval_template.id
    AND NOT (l.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))) END)
 WITH CHECK (NOT EXISTS (SELECT 1 FROM public.leave_approval_workflow_order o WHERE o.tenant_id = app.current_tenant_id())
  OR CASE WHEN all_companies
   THEN NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id()
    AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[])))
   ELSE NOT EXISTS (SELECT 1 FROM public.leave_approval_template_company l WHERE l.template_id = leave_approval_template.id
    AND NOT (l.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))) END);
--> statement-breakpoint
CREATE POLICY leave_approval_template_scope_delete ON public.leave_approval_template AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING (NOT EXISTS (SELECT 1 FROM public.leave_approval_workflow_order o WHERE o.tenant_id = app.current_tenant_id())
  OR CASE WHEN all_companies
   THEN NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id()
    AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[])))
   ELSE NOT EXISTS (SELECT 1 FROM public.leave_approval_template_company l WHERE l.template_id = leave_approval_template.id
    AND NOT (l.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))) END);
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.leave_approval_workflow_order
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.leave_approval_template_company
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
-- Replaces 10870's body. The leave form names an approver only when a workflow in use for the employee names them, and in an
-- account with an order that is any active workflow for their company. The three lines that say so are new, the rest is 10870's
-- text; CREATE OR REPLACE keeps its grants. What it knew before stays inside its limit, because the previous build still asks it.
DO $source_guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='app.leave_submission_approvers(uuid,uuid[])'::regprocedure) IS DISTINCT FROM 'bb866baf72343414e41151b4117b5f83' THEN
  RAISE EXCEPTION 'app.leave_submission_approvers is not the 10870 body' USING ERRCODE='55000'; END IF;
END;
$source_guard$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.leave_submission_approvers(uuid,uuid[]); the form then says that the approvers cannot be shown
-- and an application can still be submitted.
CREATE FUNCTION app.leave_submission_approvers(p_subject uuid,p_approvers uuid[])
RETURNS TABLE(employment_id uuid,full_name text,employee_code text,position_title text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_tenant uuid:=app.current_tenant_id();v_person uuid;v_subject public.employment;v_allowed boolean;
BEGIN
 IF coalesce(cardinality(p_approvers),0)>500 THEN
  RAISE EXCEPTION 'Too many approvers to name at once' USING ERRCODE='54000';
 END IF;
 IF v_tenant IS NULL OR coalesce(cardinality(p_approvers),0)=0 OR app.ai_agent_acting_present() THEN RETURN; END IF;
 SELECT u.person_id INTO v_person FROM public.app_user u
  WHERE u.id=app.current_user_id() AND u.tenant_id=v_tenant AND u.archived_at IS NULL AND NOT app.login_blocked(u.id);
 IF NOT FOUND THEN RETURN; END IF;
 SELECT e.* INTO v_subject FROM public.employment e WHERE e.id=p_subject AND e.tenant_id=v_tenant AND e.voided_at IS NULL
  AND (e.import_pending_attempt_id IS NULL OR e.import_pending_attempt_id=ANY(app.import_released_attempt_ids()));
 IF NOT FOUND THEN RETURN; END IF;

 IF v_person IS DISTINCT FROM v_subject.person_id THEN
  IF app.principal_snapshot_current() IS NOT TRUE THEN RETURN; END IF;
  -- Row security on employment, asked once: the caller's relationships (7240) or an administrator role (7760).
  IF NOT coalesce(v_subject.id=ANY(app.access_visible_employment_ids())
    OR app.employment_admin_arm(v_subject.company_id,app.employment_admin_maps(true)),false) THEN RETURN; END IF;
  SELECT EXISTS(
   SELECT 1 FROM (
     SELECT v_subject.company_id AS id
     UNION
     SELECT me.company_id FROM public.employment me
      WHERE me.person_id=v_person AND me.tenant_id=v_tenant AND me.voided_at IS NULL AND me.terminated_on IS NULL
    ) asked
    CROSS JOIN LATERAL (SELECT coalesce(array_agg(DISTINCT g.role),'{}') AS roles FROM app.current_grants() g
     WHERE g.company_id IS NULL OR g.company_id=asked.id OR app.is_company_descendant(asked.id,g.company_id)) held
    CROSS JOIN LATERAL (SELECT count(*) AS settings,count(p.company_id)>0 AS own FROM public.payroll_permission_grant p
     WHERE p.tenant_id=v_tenant AND p.permission_key='leave.apply_on_behalf' AND (p.company_id=asked.id OR p.company_id IS NULL)) configured
   WHERE CASE WHEN configured.settings=0 THEN held.roles&&ARRAY['hr_admin','super_admin']
    ELSE EXISTS(SELECT 1 FROM public.payroll_permission_grant p
     WHERE p.tenant_id=v_tenant AND p.permission_key='leave.apply_on_behalf' AND p.role::text=ANY(held.roles)
      AND CASE WHEN configured.own THEN p.company_id=asked.id ELSE p.company_id IS NULL END
     GROUP BY p.role HAVING bool_and(p.allowed)) END
  ) INTO v_allowed;
  IF v_allowed IS NOT TRUE THEN RETURN; END IF;
 END IF;

 RETURN QUERY
 WITH workflow(levels) AS MATERIALIZED (
  SELECT t.levels FROM public.leave_approval_template t WHERE t.tenant_id=v_tenant AND t.active AND (
    t.is_tenant_default
    OR EXISTS(SELECT 1 FROM public.leave_approval_rule r WHERE r.tenant_id=v_tenant AND r.template_id=t.id AND r.superseded_at IS NULL
      AND v_subject.company_id=ANY(r.company_ids))
    OR EXISTS(SELECT 1 FROM public.leave_approval_policy a WHERE a.tenant_id=v_tenant AND a.template_id=t.id AND a.active
      AND a.company_id=v_subject.company_id)
    OR EXISTS(SELECT 1 FROM public.leave_type y WHERE y.tenant_id=v_tenant AND to_jsonb(y)->>'approval_template_id'=t.id::text)
    OR (EXISTS(SELECT 1 FROM public.leave_approval_workflow_order o WHERE o.tenant_id=v_tenant) AND (t.all_companies
     OR EXISTS(SELECT 1 FROM public.leave_approval_template_company l WHERE l.template_id=t.id AND l.company_id=v_subject.company_id))))
  UNION ALL
  SELECT a.levels FROM public.leave_approval_policy a
   WHERE a.tenant_id=v_tenant AND a.active AND a.template_id IS NULL AND a.company_id=v_subject.company_id
 ), related(id) AS MATERIALIZED (
  SELECT s.superior_employment_id FROM app.leave_superiors(ARRAY[v_subject.id]) s
  UNION SELECT app.subject_head(v_subject.id,'department_head')
  UNION SELECT app.subject_head(v_subject.id,'business_unit_head')
 ), asked(id) AS (
  SELECT DISTINCT x.id FROM unnest(p_approvers) AS x(id) WHERE x.id IS NOT NULL
 )
 SELECT asked.id,able.full_name,able.employee_code,able.title
 FROM asked
 LEFT JOIN LATERAL (SELECT n.full_name,e.employee_code,(SELECT z.title FROM public.assignment a JOIN public.position z ON z.id=a.position_id
    WHERE a.employment_id=e.id AND a.tenant_id=v_tenant AND a.valid_to IS NULL AND a.superseded_at IS NULL
    ORDER BY a.valid_from DESC,a.id LIMIT 1) AS title
  FROM public.employment e JOIN public.person n ON n.id=e.person_id AND n.tenant_id=v_tenant AND n.voided_at IS NULL
  WHERE e.id=asked.id AND e.tenant_id=v_tenant AND e.voided_at IS NULL AND e.blacklisted_at IS NULL
   AND e.person_id<>v_subject.person_id
   AND (e.import_pending_attempt_id IS NULL OR e.import_pending_attempt_id=ANY(app.import_released_attempt_ids()))
   AND (LEAST(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL
    OR current_date<=LEAST(e.resignation_date,e.last_working_date,e.terminated_on))) able ON true
 WHERE EXISTS(SELECT 1 FROM related r WHERE r.id=asked.id)
  OR EXISTS(SELECT 1 FROM workflow w WHERE jsonb_path_exists(w.levels,'$.**.employmentId ? (@ == $id)',jsonb_build_object('id',asked.id::text)));
END;
$$;
--> statement-breakpoint
DISCARD PLANS;
--> statement-breakpoint
-- 6. The accounts with nothing to convert.
DO $start$
DECLARE accounts uuid[];placed bigint;
BEGIN
 SELECT coalesce(array_agg(n.id),'{}') INTO accounts FROM public.tenant n
 WHERE NOT EXISTS (SELECT 1 FROM public.leave_approval_policy p WHERE p.tenant_id=n.id AND p.active)
  AND NOT EXISTS (SELECT 1 FROM public.leave_approval_rule r WHERE r.tenant_id=n.id AND r.superseded_at IS NULL)
  AND (NOT EXISTS (SELECT 1 FROM public.leave_approval_template t WHERE t.tenant_id=n.id AND t.active)
   OR EXISTS (SELECT 1 FROM public.leave_approval_template t WHERE t.tenant_id=n.id AND t.active AND t.is_tenant_default));
 WITH numbered AS (
  SELECT t.id,t.active,
   row_number() OVER (PARTITION BY t.tenant_id ORDER BY t.active DESC,(t.active AND t.is_tenant_default) DESC,t.created_at,t.id) AS place
  FROM public.leave_approval_template t WHERE t.tenant_id=ANY(accounts)
 )
 UPDATE public.leave_approval_template AS t
 SET code='WF-'||lpad(n.place::text,greatest(3,length(n.place::text)),'0'),
  priority=CASE WHEN n.active THEN n.place END,all_companies=n.active
 FROM numbered n WHERE n.id=t.id;
 GET DIAGNOSTICS placed=ROW_COUNT;
 -- The default has decided applications, and a workflow a leave type chose may have: neither is deleted as "never used".
 INSERT INTO public.leave_workflow_use(template_id,tenant_id)
 SELECT t.id,t.tenant_id FROM public.leave_approval_template t WHERE t.tenant_id=ANY(accounts)
  AND (t.is_tenant_default OR EXISTS (SELECT 1 FROM public.leave_type y WHERE y.tenant_id=t.tenant_id AND y.approval_template_id=t.id));
 INSERT INTO public.leave_approval_workflow_order(tenant_id,report)
 SELECT a.id,'{"startedBy":"11060","reason":"no assignments and no rules"}'::jsonb FROM unnest(accounts) AS a(id);
 RAISE NOTICE '11060: % accounts had nothing to convert and use the order now (% workflows placed)',cardinality(accounts),placed;
END $start$;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
