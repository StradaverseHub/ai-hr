-- Board 0bf0b3f9, domain events (owner, 22 December 2026: "Narrow them (b)"; docs/adr/2026-12-22-domain-event-admin-scope.md).
-- Applies after 10380. domain_event_read let an HR administrator of ANY company read every event of the tenant
-- (app.is_admin(), 0037/0515), including the events about the employees of the group's OTHER companies.
--
-- domain_event_read (SELECT): ONLY the bare administrator arm changes, to
--   (SELECT app.is_group_admin())                    a group-wide HR administrator or a super administrator: every event;
--   OR (SELECT app.is_admin()) AND subject IS NULL   any HR administrator: every event about no employee (settings,
--                                                    payroll runs, catalogues, sign-ins, AI Centre, imports), as today.
-- The tenant conjunct and the visible-employment arm stay byte-identical, so a company-scoped administrator still reads
-- every event about the employments of the companies they administer (app.visible_employment_ids(), 7240), their own and
-- their team's; employees and managers are unchanged. Events about another company's employee drop out for them.
-- Guarded on the exact installed text (compared after PostgreSQL renders it); a difference stops the migration.
--
-- Consequences handled here (reliance analysis in the ADR):
--  1. The 8040 Audit Trail anchors pin a digest of every domain_event SELECT policy (app.audit_filter_pins_hold()).
--     Their definer app.audit_filter_anchor_set() admits payload-company events "every domain_event SELECT policy
--     admits"; it is restated with the new rule's subject condition, then the pin moves to the new digest, so the
--     anchors keep serving (no fallback to legacy) and offer no record type or user the caller's own read hides.
--     The pin moves only when this installation held the reviewed 8040 digest before; otherwise it stays (legacy, as
--     8040 already serves there) with a warning.
--  2. INSERT ... RETURNING of an event needs the new row to pass the SELECT rules: subject-less events and events about
--     the administrator's own companies' employees still pass; the writers are listed in the ADR.
--  3. Delete-safety of termination reasons and movement types (tenant-wide codes) counted the codes history uses through
--     the caller's own read; a company-scoped administrator would no longer see codes used only on other companies'
--     events. app.catalogue_codes_in_history() answers it for the whole tenant, for an HR administrator only.
--
-- Read cost (ADR 0181): no per-row authority call; the administrator arms become InitPlans.
-- test/domain-event-admin-scope-10390-timing.test.ts times old and new text on the 71-company fixture.
-- Rollback: restore the old USING (below) with ALTER POLICY, the 8040 bodies of the two functions, and drop the new one.
DO $domain_event_scope_10390_predecessor$
DECLARE installed text;expected text;
BEGIN
 IF to_regprocedure('app.audit_filter_pins_hold()') IS NULL OR to_regprocedure('app.audit_filter_anchor_set()') IS NULL
  OR to_regprocedure('app.audit_filter_policy_digest()') IS NULL OR to_regprocedure('app.is_group_admin()') IS NULL THEN
  RAISE EXCEPTION '10390 needs the 8040 audit filter functions and app.is_group_admin (0016)' USING ERRCODE='55000';
 END IF;
 IF to_regprocedure('app.catalogue_codes_in_history(text)') IS NOT NULL THEN
  RAISE EXCEPTION 'app.catalogue_codes_in_history(text) already exists; review before creating it' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='app.audit_filter_anchor_set()'::regprocedure) IS DISTINCT FROM '5c56413b9aad30cbf94fbf89304728f9'
  OR (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='app.audit_filter_pins_hold()'::regprocedure) IS DISTINCT FROM 'dfaf3ffa53f9f64f051340e31c85c36e' THEN
  RAISE EXCEPTION 'The 8040 audit filter anchor set or pins differ from their reviewed bodies; review before restating them' USING ERRCODE='55000';
 END IF;
 SELECT pg_get_expr(p.polqual,p.polrelid) INTO installed FROM pg_catalog.pg_policy p
  WHERE p.polrelid='public.domain_event'::regclass AND p.polname='domain_event_read' AND p.polcmd='r';
 IF NOT FOUND THEN
  RAISE EXCEPTION 'Policy domain_event.domain_event_read (SELECT) not found; review before restating it' USING ERRCODE='55000';
 END IF;
 CREATE POLICY domain_event_scope_10390_guard ON public.domain_event FOR SELECT USING (((tenant_id = app.current_tenant_id()) AND (app.is_admin() OR ((subject_employment_id IS NOT NULL) AND (subject_employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[]))))));
 SELECT pg_get_expr(p.polqual,p.polrelid) INTO expected FROM pg_catalog.pg_policy p
  WHERE p.polrelid='public.domain_event'::regclass AND p.polname='domain_event_scope_10390_guard';
 DROP POLICY domain_event_scope_10390_guard ON public.domain_event;
 IF installed IS DISTINCT FROM expected THEN
  RAISE EXCEPTION 'Policy domain_event.domain_event_read differs from its reviewed text; review before restating it' USING ERRCODE='55000';
 END IF;
END;
$domain_event_scope_10390_predecessor$;
--> statement-breakpoint
-- Whether this installation held the reviewed 8040 digest before the rule changes (a setting local to the migration's
-- transaction).
SELECT pg_catalog.set_config('app.domain_event_scope_10390_reviewed',(app.audit_filter_policy_digest()='b71bd17d67c97fa0bd69623a4ecb01c2')::text,true);
--> statement-breakpoint
ALTER POLICY domain_event_read ON public.domain_event
 USING ((tenant_id = app.current_tenant_id()) AND (((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (subject_employment_id IS NULL))) OR ((subject_employment_id IS NOT NULL) AND (subject_employment_id = ANY ((SELECT app.visible_employment_ids())::uuid[])))));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.audit_filter_anchor_set()
RETURNS TABLE(kind text,visible uuid[],companies uuid[],aggregate_types text[],aggregate_ids uuid[],key_types text[],key_actors uuid[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_tenant uuid:=app.current_tenant_id();v_user uuid:=app.current_user_id();c uuid[];released uuid[];
BEGIN
 kind:='legacy';
 IF v_tenant IS NULL OR v_user IS NULL OR app.current_agent_principal() IS NOT NULL OR app.is_group_admin()
  OR app.audit_filter_pins_hold() IS NOT TRUE THEN
  RETURN NEXT;RETURN;
 END IF;
 -- The walk reads the caller's own actions event by event: past 1,000 of them the legacy reader is the bounded one.
 IF (SELECT count(*) FROM (SELECT 1 FROM public.domain_event e WHERE e.tenant_id=v_tenant AND e.actor_id=v_user LIMIT 1001) x)>1000 THEN
  RETURN NEXT;RETURN;
 END IF;
 IF NOT app.is_admin() THEN
  visible:=app.visible_employment_ids();
  -- The walk costs a few probes per visible employment and record type; past 64 employments the legacy reader is the
  -- cheaper one (see the header).
  IF cardinality(visible)>64 THEN visible:=NULL;RETURN NEXT;RETURN; END IF;
  kind:='member';
  RETURN NEXT;RETURN;
 END IF;
 kind:='admin';
 c:=app.admin_company_ids();companies:=c;
 -- The cap first, cheaply: at most 65 employments of the administered companies are read to decide it.
 IF (SELECT count(*) FROM (SELECT 1 FROM public.employment e WHERE e.tenant_id=v_tenant AND e.company_id=ANY(c) LIMIT 65) x)>64 THEN
  kind:='legacy';companies:=NULL;RETURN NEXT;RETURN;
 END IF;
 -- app.visible_employment_ids() for an administrator: the employments of every administered company that has one,
 -- and the precomputed visible employments; no NULL, ordered.
 SELECT coalesce(array_agg(z.id ORDER BY z.id),'{}'::uuid[]) INTO visible FROM (
  SELECT e.id FROM public.employment e WHERE e.tenant_id=v_tenant AND e.company_id=ANY(c)
  UNION
  SELECT y FROM unnest(app.access_visible_employment_ids()) y) z WHERE z.id IS NOT NULL;
 IF cardinality(visible)>64 THEN kind:='legacy';visible:=NULL;companies:=NULL;RETURN NEXT;RETURN; END IF;
 -- app.audit_admin_aggregates() with its company scope computed once.
 SELECT array_agg(a.aggregate_type),array_agg(a.aggregate_id) INTO aggregate_types,aggregate_ids FROM (
  WITH scope AS (SELECT unnest(c) AS company_id),
  t AS (SELECT v_tenant AS tenant_id)
  SELECT 'company'::text AS aggregate_type,s.company_id AS aggregate_id FROM scope s
  UNION ALL SELECT 'payroll-batch',x.id FROM public.payroll_batch x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'pay-period',x.id FROM public.pay_period x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'payroll-cycle',x.id FROM public.payroll_cycle x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'leave-approval-policy',x.id FROM public.leave_approval_policy x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'shift',x.id FROM public.shift x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'payroll-policy',x.id FROM public.payroll_policy x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'position',x.id FROM public."position" x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'review-cycle',x.id FROM public.review_cycle x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'department',x.id FROM public.department x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'cost-center',x.id FROM public.cost_center x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'business-unit',x.id FROM public.business_unit x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'statutory-report',x.id FROM public.statutory_report x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'attendance-allowance-policy',x.id FROM public.attendance_allowance_policy x,t WHERE x.tenant_id=t.tenant_id AND x.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT DISTINCT 'app-user',u.id FROM public.app_user u JOIN public.employment e ON e.person_id=u.person_id AND e.tenant_id=u.tenant_id,t
   WHERE u.tenant_id=t.tenant_id AND e.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT DISTINCT 'person',e.person_id FROM public.employment e,t WHERE e.tenant_id=t.tenant_id AND e.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT DISTINCT 'employee-statutory',m.id FROM public.employee_statutory_my m JOIN public.employment e ON e.person_id=m.person_id AND e.tenant_id=m.tenant_id,t
   WHERE m.tenant_id=t.tenant_id AND e.company_id IN (SELECT company_id FROM scope)
  UNION ALL SELECT 'compensation',x.id FROM public.compensation x JOIN public.employment e ON e.id=x.employment_id AND e.tenant_id=x.tenant_id,t
   WHERE x.tenant_id=t.tenant_id AND e.company_id IN (SELECT company_id FROM scope)
 ) a;
 -- The admin aggregates' events (the users reader reads them event by event) and the payload-company events (read
 -- below): past 1,000 of either, the legacy reader is the bounded one.
 IF (SELECT count(*) FROM (SELECT 1 FROM unnest(aggregate_types,aggregate_ids) x(t,id) JOIN public.domain_event e
   ON e.tenant_id=v_tenant AND e.aggregate_type=x.t AND e.aggregate_id=x.id LIMIT 1001) y)>1000
  OR (SELECT count(*) FROM (SELECT 1 FROM public.domain_event e WHERE e.tenant_id=v_tenant AND (e.payload->>'companyId') IS NOT NULL
   AND (e.payload->>'companyId')=ANY(c::text[]) LIMIT 1001) y)>1000 THEN
  kind:='legacy';visible:=NULL;companies:=NULL;aggregate_types:=NULL;aggregate_ids:=NULL;RETURN NEXT;RETURN;
 END IF;
 -- Payload-company events every domain_event SELECT policy admits for this administrator. domain_event_read (10390):
 -- the tenant, and an event with no subject or with a subject among the caller's visible employments (for a
 -- company-scoped administrator, app.visible_employment_ids() is `visible` above). The restrictive policies, arm by
 -- arm, with the functions they call; the clock-policy
 -- schedule and notice acknowledgement event types are left to the invoker (their arms read other tables under the
 -- caller's row security).
 released:=app.import_released_attempt_ids();
 SELECT array_agg(k.aggregate_type),array_agg(k.actor_id) INTO key_types,key_actors FROM (
  SELECT DISTINCT e.aggregate_type,e.actor_id FROM public.domain_event e
  WHERE e.tenant_id=v_tenant AND (e.payload->>'companyId') IS NOT NULL AND (e.payload->>'companyId')=ANY(c::text[])
   AND (e.subject_employment_id IS NULL OR e.subject_employment_id=ANY(visible))
   AND e.event_type NOT IN ('attendance-rule.clock-policy.scheduled','notice.acknowledged')
   AND (e.event_type<>'employee.tax.updated' OR app.access_tax_audit_read(e.aggregate_id))
   AND (e.import_pending_attempt_id IS NULL OR e.import_pending_attempt_id::text=current_setting('app.import_attempt',true)
    OR e.import_pending_attempt_id=ANY(released)
    OR (current_setting('app.audit_chain_verification',true)='on' AND app.is_group_admin()))
   AND (e.aggregate_type<>'feedback' OR app.feedback_event_readable(e.aggregate_id,e.subject_employment_id))
   AND ((e.aggregate_type<>'notice' AND e.event_type NOT LIKE 'notice.%') OR app.notice_event_readable(e.aggregate_id,e.payload))
 ) k;
 RETURN NEXT;
END;
$$;
--> statement-breakpoint
-- The pin: the 8040 body with the reviewed digest replaced by this installation's digest after the change above. It moves
-- only where the reviewed 8040 digest held, so the new digest is the reviewed 8040 policies with exactly this rule
-- restated (the guard above); test/domain-event-admin-scope-10390.test.ts pins its value.
DO $domain_event_scope_10390_pin$
DECLARE found text:=app.audit_filter_policy_digest();src text;
BEGIN
 IF current_setting('app.domain_event_scope_10390_reviewed',true) IS DISTINCT FROM 'true' THEN
  RAISE WARNING 'domain_event policies differed from the reviewed 8040 ones before 10390: the Audit Trail anchors keep serving legacy';
  RETURN;
 END IF;
 IF found IS DISTINCT FROM 'a9a31099c0ebaa4927fac31764687c22' THEN
  RAISE EXCEPTION 'domain_event policies after 10390 (digest %) differ from the reviewed ones; review before pinning them',found USING ERRCODE='55000';
 END IF;
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid='app.audit_filter_pins_hold()'::regprocedure;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.audit_filter_pins_hold() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS %L',
  replace(src,'b71bd17d67c97fa0bd69623a4ecb01c2',found));
 RAISE NOTICE '10390: Audit Trail anchors pinned to domain_event policy digest %',found;
END;
$domain_event_scope_10390_pin$;
--> statement-breakpoint
-- Which termination reason / movement type codes the tenant's history uses, for the delete and behaviour-lock checks
-- (core/termination-reason-catalog.ts, core/movement-type.ts). The codes are tenant-wide settings any HR administrator
-- may delete, so the answer must cover every company's history, not only the rows the caller's own read admits. A
-- definer, bounded by the current tenant and answering only an HR administrator (the only callers); it returns codes
-- only, never an event or an employee.
CREATE FUNCTION app.catalogue_codes_in_history(p_catalogue text) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_tenant uuid:=app.current_tenant_id();result text[];
BEGIN
 IF v_tenant IS NULL OR NOT coalesce(app.is_admin(),false) THEN RETURN '{}'::text[]; END IF;
 IF p_catalogue='termination_reason' THEN
  SELECT coalesce(array_agg(DISTINCT x.code ORDER BY x.code),'{}'::text[]) INTO result FROM (
   SELECT e.termination_reason_code AS code FROM public.employment e WHERE e.tenant_id=v_tenant AND e.termination_reason_code IS NOT NULL
   UNION
   SELECT d.payload->>'terminationReasonCode' FROM public.domain_event d WHERE d.tenant_id=v_tenant AND d.payload ? 'terminationReasonCode'
   UNION
   SELECT d.payload->'input'->>'terminationReasonCode' FROM public.domain_event d WHERE d.tenant_id=v_tenant AND d.payload->'input' ? 'terminationReasonCode'
  ) x WHERE x.code IS NOT NULL;
 ELSIF p_catalogue='movement_type' THEN
  SELECT coalesce(array_agg(DISTINCT x.code ORDER BY x.code),'{}'::text[]) INTO result FROM (
   SELECT d.payload->'movement'->>'type' AS code FROM public.domain_event d WHERE d.tenant_id=v_tenant AND d.payload->'movement'->>'type' IS NOT NULL
   UNION
   SELECT d.payload->>'type' FROM public.domain_event d WHERE d.tenant_id=v_tenant
    AND d.event_type IN ('employment.movement.recorded','employment.movement.scheduled') AND d.payload->>'type' IS NOT NULL
  ) x WHERE x.code IS NOT NULL;
 ELSE
  RAISE EXCEPTION 'Unknown catalogue %',p_catalogue USING ERRCODE='22023';
 END IF;
 RETURN result;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.catalogue_codes_in_history(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.catalogue_codes_in_history(text) TO ai_hr_app;
