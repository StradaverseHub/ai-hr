-- OneHR CSF: who agrees to or signs a plan reads that plan. Source: OneHR, source_module_commit (may_read_signed_pack, plan_company_of, bm_scope_of).
-- One rule, app.onehr_csf_signer_plans, asked by the plan's read policy; every line, month and contributor is read through its plan, so they follow.
-- Read only: the line guard still asks app.onehr_csf_facts, which this does not touch, and the Changes log keeps the readers it had.

-- The newest plan of each unit and year that the signed-in person signs or agrees to: a BU CEO their own unit's and the one they co-sign (their own plan
-- that year wins), a BG CEO every plan of their group, the Group approver every plan, a branch's manager the branch unit's. Someone in an admin role
-- counts by their seat, as when they sign; an admin or the unit's own BU CEO is no branch manager. While the seats are off no seat reads by this.
CREATE FUNCTION app.onehr_csf_signer_plans() RETURNS integer[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS MATERIALIZED (SELECT app.onehr_csf_signer() AS id, app.onehr_csf_approver() AS approver, app.onehr_csf_flag('onehr_csf_seats') AS seats
      WHERE app.onehr_csf_flag('onehr_csf') AND app.onehr_csf_signer() IS NOT NULL),
  unit AS MATERIALIZED (SELECT c.id, coalesce(c.parent_company_id, c.id) AS grp, me.id = ANY (app.onehr_csf_seated('bu_ceo', c.id)) AS bu,
      me.id = ANY (app.onehr_csf_seated('bg_ceo', coalesce(c.parent_company_id, c.id))) AS gceo
    FROM public.company c CROSS JOIN me WHERE c.tenant_id = app.current_tenant_id()),
  plan AS (SELECT DISTINCT ON (p.company_id, p.fy) p.id, p.company_id, p.fy FROM public.onehr_csf_plan p
    WHERE p.tenant_id = app.current_tenant_id() ORDER BY p.company_id, p.fy, p.version DESC, p.id DESC)
  SELECT coalesce(array_agg(plan.id), '{}') FROM plan JOIN unit ON unit.id = plan.company_id CROSS JOIN me
  WHERE me.seats AND (unit.bu OR unit.gceo OR coalesce(me.id = me.approver, false)
      OR EXISTS (SELECT 1 FROM public.onehr_csf_cosigner s JOIN unit m ON m.id = s.member_company_id AND m.bu
        WHERE s.tenant_id = app.current_tenant_id() AND s.plan_company_id = plan.company_id AND s.group_id = unit.grp
          AND app.onehr_csf_plan_unit(unit.grp, m.id, plan.fy) = plan.company_id))
    OR NOT unit.bu AND EXISTS (SELECT 1 FROM public.onehr_csf_branch_unit b
        JOIN public.onehr_csf_branch_manager g ON g.tenant_id = b.tenant_id AND g.company_id = b.company_id AND g.person_id = me.id
        WHERE b.tenant_id = app.current_tenant_id() AND b.company_id = plan.company_id)
      AND NOT app.onehr_csf_is_admin(me.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_signer_plans() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_signer_plans() TO ai_hr_app;--> statement-breakpoint
ALTER POLICY onehr_csf_plan_read ON public.onehr_csf_plan
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (company_id = ANY ((SELECT app.onehr_csf_units() || app.onehr_csf_coord_units())::uuid[])
    OR id = ANY ((SELECT app.onehr_csf_my_plans() || app.onehr_csf_signer_plans())::integer[])));--> statement-breakpoint
ALTER POLICY onehr_csf_change_read ON public.onehr_csf_change
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_change.tenant_id AND p.id = onehr_csf_change.plan_id
    AND (p.company_id = ANY ((SELECT app.onehr_csf_units() || app.onehr_csf_coord_units())::uuid[]) OR p.id = ANY ((SELECT app.onehr_csf_my_plans())::integer[]))));
