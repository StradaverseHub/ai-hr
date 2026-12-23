-- Leave Configuration: the delete rule of a leave type (board a32e894e, revision 4), 23 December 2026.
-- Reservation 10540 @ idx 13940 / when 1795495010540, confirmed by the release coordinator.
--
-- THE RULE. A leave type is deleted only when nobody uses it and it has no history in ANY company of the tenant. The rule
-- has one owner, core/leave-type-delete.ts; this migration gives it the answers row security keeps from the administrator
-- who asks, and closes the two ways around it.
--
-- 1. app.leave_type_record_kinds(leave type): which kinds of leave record name the type, over every company. Kinds only:
--    never a count, a company, an employee or a date. The kinds are the `history` referrers of core/leave-type-refs.ts;
--    test/leave-type-referrers.test.ts holds the two together. benefit_period_snapshot (10330) has no foreign key, so
--    nothing but this function knows that it names a type.
-- 2. app.leave_type_reaches_unseen(leave type, day): whether an entitlement table in force on the day may reach a working
--    employee of a company whose staff the administrator may not view. One boolean. Everybody is reached by the type's
--    default table, and by its one table when no selection of the type is in force (the entitlement engine's two fallbacks,
--    core/entitlement-template.ts). A selection by criteria is answered from its companies alone, so it can answer yes for a
--    table nobody there matches; the type is then made inactive first.
-- 3. leave_type: every session of the tenant could delete a row nothing referred to (0002's one policy tests the
--    administrator in WITH CHECK, which a DELETE never reads). A restrictive DELETE rule asks for an administrator.
-- 4. leave_approval_rule: its versions go with their leave type. The DELETE grant 8990 withheld comes with a rule that is
--    8990's own supersede rule word for word (an administrator of every company the version names), and with a deferred
--    trigger that refuses the commit while the leave type still exists. A version can therefore never be removed alone,
--    and the foreign keys of the leave records decide whether the type itself can go.
--
-- Both functions refuse (42501) a session that is not an administrator, or a leave type of another tenant. app.is_admin(),
-- app.admin_company_ids() and app.current_tenant_id() take no column of the row, so each runs once per statement (ADR 0181;
-- test/leave-type-delete-10540-timing.test.ts).
--
-- No table, column, index or data changes. Additive: the previous release keeps working on this schema, except that a
-- session that is not an administrator can no longer delete a leave type, which no screen ever offered. Applies as the
-- restricted owner. Rollback: drop the trigger, the three functions and the two policies, and revoke the DELETE grant.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE FUNCTION app.leave_type_record_kinds(p_leave_type uuid) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_tenant uuid:=app.current_tenant_id();v_kinds text[]:='{}'::text[];
BEGIN
 IF v_tenant IS NULL OR app.is_admin() IS NOT TRUE
  OR NOT EXISTS(SELECT 1 FROM public.leave_type t WHERE t.id=p_leave_type AND t.tenant_id=v_tenant) THEN
  RAISE EXCEPTION 'Only an administrator can ask what a leave type of this organisation holds' USING ERRCODE='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM public.leave_request x WHERE x.leave_type_id=p_leave_type AND x.tenant_id=v_tenant) THEN
  v_kinds:=array_append(v_kinds,'leave_request'); END IF;
 IF EXISTS(SELECT 1 FROM public.leave_ledger x WHERE x.leave_type_id=p_leave_type AND x.tenant_id=v_tenant) THEN
  v_kinds:=array_append(v_kinds,'leave_ledger'); END IF;
 IF EXISTS(SELECT 1 FROM public.leave_encashment_snapshot x WHERE x.leave_type_id=p_leave_type AND x.tenant_id=v_tenant) THEN
  v_kinds:=array_append(v_kinds,'leave_encashment_snapshot'); END IF;
 IF EXISTS(SELECT 1 FROM public.leave_entitlement_recalc_audit x WHERE x.leave_type_id=p_leave_type AND x.tenant_id=v_tenant) THEN
  v_kinds:=array_append(v_kinds,'leave_entitlement_recalc_audit'); END IF;
 IF EXISTS(SELECT 1 FROM public.leave_generation_run_item x WHERE x.leave_type_id=p_leave_type AND x.tenant_id=v_tenant) THEN
  v_kinds:=array_append(v_kinds,'leave_generation_run_item'); END IF;
 IF EXISTS(SELECT 1 FROM public.replacement_leave_request x WHERE x.leave_type_id=p_leave_type AND x.tenant_id=v_tenant) THEN
  v_kinds:=array_append(v_kinds,'replacement_leave_request'); END IF;
 IF EXISTS(SELECT 1 FROM public.benefit_period_snapshot x WHERE x.leave_type_id=p_leave_type AND x.tenant_id=v_tenant) THEN
  v_kinds:=array_append(v_kinds,'benefit_period_snapshot'); END IF;
 RETURN v_kinds;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_type_record_kinds(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_type_record_kinds(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.leave_type_reaches_unseen(p_leave_type uuid,p_as_of date) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_tenant uuid:=app.current_tenant_id();v_seen uuid[];v_unseen uuid[];v_tables uuid[];
BEGIN
 IF v_tenant IS NULL OR p_as_of IS NULL OR app.is_admin() IS NOT TRUE
  OR NOT EXISTS(SELECT 1 FROM public.leave_type t WHERE t.id=p_leave_type AND t.tenant_id=v_tenant) THEN
  RAISE EXCEPTION 'Only an administrator can ask whom a leave type of this organisation reaches' USING ERRCODE='42501';
 END IF;
 -- The administrator's own companies are counted by the caller, employee by employee (checkEntitlementTableOverlapTx).
 v_seen:=coalesce(app.access_workforce_companies('workforce.view'),'{}'::uuid[]);
 SELECT array_agg(c.id) INTO v_unseen FROM public.company c
  WHERE c.tenant_id=v_tenant AND c.id<>ALL(v_seen)
   AND EXISTS(SELECT 1 FROM public.employment e WHERE e.company_id=c.id AND e.tenant_id=v_tenant
    AND e.hired_on<=p_as_of AND (e.terminated_on IS NULL OR e.terminated_on>=p_as_of));
 SELECT array_agg(DISTINCT m.lineage_id) INTO v_tables FROM public.entitlement_template m
  WHERE m.leave_type_id=p_leave_type AND m.tenant_id=v_tenant
   AND m.valid_from<=p_as_of AND (m.valid_to IS NULL OR m.valid_to>p_as_of);
 IF v_unseen IS NULL OR v_tables IS NULL
  OR EXISTS(SELECT 1 FROM public.leave_type t WHERE t.id=p_leave_type AND t.archived_at IS NOT NULL) THEN RETURN false; END IF;
 -- The default table; or the one table, when no selection in force names any table this type ever had.
 RETURN EXISTS(SELECT 1 FROM public.leave_type t WHERE t.id=p_leave_type AND t.default_entitlement_template_lineage_id=ANY(v_tables))
  OR (cardinality(v_tables)=1 AND NOT EXISTS(SELECT 1 FROM public.entitlement_eligibility_rule r
   JOIN public.entitlement_template m ON m.lineage_id=r.template_lineage_id AND m.tenant_id=v_tenant AND m.leave_type_id=p_leave_type
   WHERE r.tenant_id=v_tenant AND r.valid_from<=p_as_of AND (r.valid_to IS NULL OR r.valid_to>p_as_of)))
  OR EXISTS(SELECT 1 FROM public.entitlement_eligibility_rule r
   WHERE r.template_lineage_id=ANY(v_tables) AND r.tenant_id=v_tenant
    AND r.valid_from<=p_as_of AND (r.valid_to IS NULL OR r.valid_to>p_as_of)
    AND CASE WHEN r.selection_mode='named' THEN EXISTS(SELECT 1 FROM public.entitlement_eligibility_member g
       JOIN public.employment e ON e.id=g.employment_id AND e.tenant_id=v_tenant
       WHERE g.rule_id=r.id AND e.company_id=ANY(v_unseen)
        AND e.hired_on<=p_as_of AND (e.terminated_on IS NULL OR e.terminated_on>=p_as_of))
     WHEN jsonb_typeof(r.criteria->'companyIds')='array' AND jsonb_array_length(r.criteria->'companyIds')>0
      THEN (r.criteria->'companyIds') ?| v_unseen::text[]
     ELSE true END);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_type_reaches_unseen(uuid,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_type_reaches_unseen(uuid,date) TO ai_hr_app;
--> statement-breakpoint
CREATE POLICY leave_type_delete_admin_only ON public.leave_type AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING ((SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_approval_rule_remove ON public.leave_approval_rule FOR DELETE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()) AND company_ids <@ (SELECT app.admin_company_ids()));
--> statement-breakpoint
CREATE FUNCTION app.leave_approval_rule_remove_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.leave_type t WHERE t.id=OLD.leave_type_id) THEN
  RAISE EXCEPTION 'A leave approval rule version is removed only together with its leave type' USING ERRCODE='23001';
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_approval_rule_remove_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER leave_approval_rule_remove_guard AFTER DELETE ON public.leave_approval_rule
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.leave_approval_rule_remove_guard();
--> statement-breakpoint
GRANT DELETE ON public.leave_approval_rule TO ai_hr_app;
