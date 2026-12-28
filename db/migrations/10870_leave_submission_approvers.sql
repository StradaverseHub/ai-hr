-- The approvers shown on the leave form before an application is submitted (board 4ba2e127).
-- Approved plan, revision 1; docs/adr/2026-12-09-leave-approval-templates-cc.md (addendum of 28 December 2026).
-- Reservation 10870 @ idx 14270 / when 1795495010870, given by the release coordinator. Needs 10830 (app.leave_superiors).
--
-- WHAT WAS THERE. The leave form says nothing about who will approve. The service can work it out for the employee, because
-- everything a chain is made of (workflows, assignments, rules, the reporting line, department heads) is readable by every
-- session of the tenant. It cannot NAME the people: an employee does not read a superior's employment or person, and
-- 0472 names approvers only beside an application that already exists.
--
-- WHAT CHANGES. One function and its grant. No table, column, policy, index or stored value.
--
--   app.leave_submission_approvers(p_subject, p_approvers) gives, for approvers the service has already worked out, their
--   name, Employee ID and position title, and nothing else. An id is answered only when all three hold:
--
--   1. THE CALLER is a live login of this tenant, not an agent, and is
--        a. the employee the leave is for, or
--        b. somebody who sees that employee under row security and holds leave.apply_on_behalf for the employee's company, or
--        c. somebody who sees that employee and holds the same permission for their own company, which is what puts the
--           Employee box on their leave form.
--      The permission is decided as lib/payroll-permissions.ts decides it: a company's own setting wins over the tenant's,
--      which wins over the default (HR Admin and Super Admin), and a refusal wins over a grant. A role counts for the
--      company its grant names and the companies under it, and only while the login still holds it: a session opened before
--      the role was taken away (app.principal_snapshot_current) gets nothing here.
--   2. THE EMPLOYEE belongs to this tenant and is not voided.
--   3. THE APPROVER can really be asked about that employee: one of the five superiors app.leave_superiors returns, their
--      department or business unit head, or a person named in a workflow in use for them: the organisation default, one a
--      current rule or assignment gives to their company, or one a leave type names itself.
--
--   Everything else returns no row, so a caller cannot learn that an id exists. More than 500 ids is refused before anything
--   is read, for every caller alike; an application asks for a few dozen at most.
--
--   An approver who is right for the employee but cannot act (they left, the person or the employment was voided, or they
--   are the employee) is a row with no name and no Employee ID. The form then says that the approver is not available, and does not say why.
--
-- THE FUNCTION DECIDES NO ROUTE. Which levels an application has, in what order and which are skipped is core/leave.ts,
-- the same functions that write the steps on submission. Point 3 is only an outer limit, so it is a little wider than any
-- one application: a person named by another leave type's workflow of the same company is inside it.
--
-- THE LEAVE TYPE'S OWN WORKFLOW. Board ba72bef2 (approved, not built) adds leave_type.approval_template_id. It is read
-- through to_jsonb, which answers NULL while there is no such column, so this migration does not depend on that one and a
-- workflow chosen there is named here from its first day.
--
-- NOT THE SAME AS app.leave_request_approver_names (10840, board 40efe4ea), which names the approvers of applications that
-- exist, for HR. That one and this one are called by different people, so each keeps its own limits. Neither needs the other.
--
-- COST. One employment by key, the caller's own login, one walk of the reporting line, two head look-ups and the active
-- workflows of the tenant (tens of rows). It does not grow with the number of employees or of applications, and it takes no
-- lock.
--
-- search_path starts with pg_catalog and every relation is schema-qualified (0312, 0472). EXECUTE is revoked from PUBLIC.
--
-- PREVIOUS BUILD. Does not call it and is not affected.
--
-- Rollback: DROP FUNCTION app.leave_submission_approvers(uuid,uuid[]); the form then says that the approvers cannot be shown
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
    OR EXISTS(SELECT 1 FROM public.leave_type y WHERE y.tenant_id=v_tenant AND to_jsonb(y)->>'approval_template_id'=t.id::text))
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
REVOKE ALL ON FUNCTION app.leave_submission_approvers(uuid,uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_submission_approvers(uuid,uuid[]) TO ai_hr_app;
