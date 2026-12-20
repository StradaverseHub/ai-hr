-- ADR 0181 Audit Trail filter reads (integrator brief, 1 December 2026): the record-type and user dropdowns read from the
-- viewer's scope anchors instead of proving every type and user absent event by event, as a step of the 7460 read
-- switch ('audit_filter_anchors'). Installed inert: the step is 'legacy', and no policy, existing function or row
-- changes. An installation adopts it when an operator runs app.payroll_read_access_set_mode('audit_filter_anchors',
-- 'precomputed') under its own owner go; app.audit_filter_compare(tenant) is this step's every-user comparison.
--
-- Why (staging, EXPLAIN ANALYZE BUFFERS as ai_hr_app under each persona, 1 December 2026): core/read.ts walks the
-- tenant's distinct record types (and users) by index and keeps one when an EXISTS finds a visible, in-scope event. A
-- type the viewer cannot see is proved absent by reading every one of its events, each through the domain_event
-- policies: about one heap buffer and the policy chain per event. A company-scoped administrator visited 11,584
-- invisible events for the record types (and 13,114 buffers of per-statement set-up: app.admin_company_ids() once
-- directly and once inside app.audit_admin_aggregates(), and app.visible_employment_ids()); a line manager's walk,
-- which runs under row security, skipped 16,835 invisible events and its EXISTS re-check visited 7,245 of them again.
--
-- What precomputed mode reads instead (all as the caller, SECURITY INVOKER, so PostgreSQL's own row security decides
-- every event it returns):
--   * Every event the Audit Trail shows a company-scoped administrator matches one of auditCompanyScope's anchors:
--     their own action, a subject employment in app.visible_employment_ids(), a payload companyId of
--     app.admin_company_ids(), or an aggregate of app.audit_admin_aggregates(). Every event a non-administrator may
--     read matches a subject employment in app.visible_employment_ids() or their own action: those are the
--     permissive SELECT policies on domain_event (domain_event_read, delegated_own_decision_event_read,
--     delegated_own_leave_decision_event_read; the agent policy needs an agent principal, which is served legacy).
--   * Subject employments are walked per employment over a new index domain_event_subject_type_idx (tenant_id,
--     subject_employment_id, aggregate_type, actor_id): a few index probes per employment and type, never the
--     events of a type the viewer cannot see. Own actions and admin aggregates are read by their indexes.
--   * A payload companyId (jsonb ->>) is not leakproof, so under row security it cannot drive an index. Those
--     events are read by app.audit_filter_anchor_set(), a SECURITY DEFINER, over a new partial index on the
--     companyId; it returns only the (record type, user) keys of events that every SELECT policy on domain_event
--     admits for the caller: an administrator passes domain_event_read, and each restrictive policy is evaluated
--     with the very definer functions it calls (access_tax_audit_read, feedback_event_readable,
--     notice_event_readable, import_released_attempt_ids). The two arms that read another table under the caller's
--     own row security (the clock-policy schedule check of 4342 and the notice acknowledgement arm) are not
--     evaluated there: those two event types are read by the invoker over a tiny partial index instead.
--     So the definer returns nothing a row-secured read would not show the caller.
--   * The set-up is computed once: the administered companies once; the admin aggregates and the administrator's
--     visible employments derived from them by the bodies of app.audit_admin_aggregates() and
--     app.visible_employment_ids() (pinned below; a changed body serves legacy at run time).
-- Served legacy: callers with more than 1,000 events in a history-proportional anchor (their own actions, their admin
-- aggregates' events, their companies' payload events: the walk reads those event by event), viewers of more than 64 employments (the walk costs a few index probes per visible employment and
-- record type; on the 70-company fixture, where every employment carries twelve record types, an administrator of
-- about 140 employments read more buffers anchored than legacy, so the walk serves only narrow viewers, the slow case), group administrators (already fast), sessions without a user, agent principals, a tenant the
-- comparison marked untrusted, and any installation whose domain_event policies or pinned bodies differ from those
-- reviewed here (app.audit_filter_pins_hold(), read once per statement). The legacy readers below are the
-- 27 November core/read.ts statements unchanged, so shadow mode and the comparison run both.
--
-- Write path: three more indexes on domain_event (the subject one; a partial one over events that carry a payload
-- companyId; a tiny partial one over the two event types above). Drizzle applies the batch in one transaction, so a
-- CREATE INDEX here would hold a SHARE lock (writes wait) until it commits; they go through
-- online_migration.index_or_defer instead (CONCURRENTLY after the migration on any installation where domain_event is
-- 8 MB or more). Until all three are valid the anchor set serves legacy. A later migration may drop
-- domain_event_subject_idx (the new subject index's prefix) once every installation has built the new one.
DO $audit_filter_anchors_predecessor$
DECLARE r record;
BEGIN
 IF to_regclass('public.payroll_read_access_control') IS NULL THEN
  RAISE EXCEPTION 'The 7460 read switch is missing' USING ERRCODE='55000';
 END IF;
 IF EXISTS(SELECT 1 FROM public.payroll_read_access_control WHERE step='audit_filter_anchors') THEN
  RAISE EXCEPTION 'Read switch step audit_filter_anchors already exists' USING ERRCODE='55000';
 END IF;
 -- Bodies this step re-derives (visible_employment_ids, audit_admin_aggregates), calls as the policies and the legacy
 -- scope call them, or evaluates exactly as the restrictive policies do (the four definers). app.audit_filter_pins_hold()
 -- checks the same list (and the policies) once per statement and serves legacy if any of them changes.
 FOR r IN SELECT * FROM (VALUES
  ('app.visible_employment_ids()','971438f72ad87bfb1897ce711c39b09d'),
  ('app.audit_admin_aggregates()','af86a7daad5b416e23d7b5687784fa39'),
  ('app.admin_company_ids()','721d53202139c58af14d02b22b62d66f'),
  ('app.access_visible_employment_ids()','82072136533e91cc9d77438f4e14787f'),
  ('app.is_admin()','39d0415f9646f37fad28237febefed8c'),
  ('app.is_group_admin()','b95ecae4a12d7f7a93ded86e4f6cf47f'),
  ('app.current_user_id()','3bc28e512c0d45b405e5e34682c31d25'),
  ('app.current_tenant_id()','b69de56599d1d372c0a775eccd111aef'),
  ('app.current_agent_principal()','052350c6c434f4aa4ac30d292ca37252'),
  ('app.access_tax_audit_read(uuid)','cbb4796566f2b2e6c8b21b1d10ce0291'),
  ('app.feedback_event_readable(uuid,uuid)','267bde204611e56cac236f4f37fb964f'),
  ('app.notice_event_readable(uuid,jsonb)','5f07cd36d39ce6aaa9244d8d526a52f0'),
  ('app.import_released_attempt_ids()','976c431f37e07bbd97ac2a1044e83792'),
  ('app.payroll_read_access_on(text)','437a7e7d9d32a852f5cd0bac7098ebf3')) v(fn,body) LOOP
  IF to_regprocedure(r.fn) IS NULL OR (SELECT md5(x.prosrc) FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn)) IS DISTINCT FROM r.body THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before building on it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
 -- The restrictive policies' functions app.audit_filter_anchor_set() calls must stay definers: a definer answers the
 -- same whichever role calls it, so evaluating them inside the anchor set equals evaluating them in the policy.
 FOR r IN SELECT * FROM (VALUES
  ('app.access_tax_audit_read(uuid)'),('app.feedback_event_readable(uuid,uuid)'),('app.notice_event_readable(uuid,jsonb)'),
  ('app.import_released_attempt_ids()')) v(fn) LOOP
  IF NOT (SELECT x.prosecdef FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(r.fn)) THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before building on it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
 IF to_regprocedure('online_migration.index_or_defer(regclass,text,text,boolean)') IS NULL
  OR to_regclass('public.domain_event_subject_type_idx') IS NOT NULL OR to_regclass('public.domain_event_payload_company_idx') IS NOT NULL
  OR to_regclass('public.domain_event_audit_invoker_arm_idx') IS NOT NULL THEN
  RAISE EXCEPTION 'Unexpected domain_event indexes; review before rebuilding them' USING ERRCODE='55000';
 END IF;
END;
$audit_filter_anchors_predecessor$;
--> statement-breakpoint
-- Every SELECT (and ALL) policy on domain_event, as PostgreSQL deparses it: name, kind, command, roles, USING and
-- WITH CHECK. The anchors above are true only for exactly these policies.
CREATE FUNCTION app.audit_filter_policy_digest() RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT md5(string_agg(p.polname||'|'||p.polpermissive::text||'|'||p.polcmd::text||'|'||
   array_to_string(array(SELECT coalesce(r.rolname,'public') FROM unnest(p.polroles) x(o) LEFT JOIN pg_catalog.pg_roles r ON r.oid=x.o ORDER BY 1),',')||'|'||
   coalesce(pg_catalog.pg_get_expr(p.polqual,p.polrelid),'')||'|'||coalesce(pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid),''),'#' ORDER BY p.polname))
 FROM pg_catalog.pg_policy p WHERE p.polrelid='public.domain_event'::regclass AND p.polcmd IN ('r','*');
$$;
--> statement-breakpoint
-- Whether this installation still has the policies (all nine SELECT and ALL policies on domain_event, the restrictive
-- 4342 attendance_clock_policy_audit_read and 5012 domain_event_import_pending among them) and the function bodies
-- reviewed here. Read once per statement by the anchor set; any difference serves legacy.
CREATE FUNCTION app.audit_filter_pins_hold() RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.audit_filter_policy_digest()='b71bd17d67c97fa0bd69623a4ecb01c2'
  -- Each body, whether it is a definer, its SET clauses and its owner (the owner of domain_event): a definer turned
  -- invoker would answer differently inside the anchor set (as the owner) than inside the policy (as the caller).
  AND NOT EXISTS(SELECT 1 FROM (VALUES
   ('app.visible_employment_ids()','971438f72ad87bfb1897ce711c39b09d',true,'{"search_path=pg_catalog, public, pg_temp"}'),
   ('app.audit_admin_aggregates()','af86a7daad5b416e23d7b5687784fa39',true,'{"search_path=pg_catalog, public, pg_temp"}'),
   ('app.admin_company_ids()','721d53202139c58af14d02b22b62d66f',true,'{"search_path=pg_catalog, public, pg_temp"}'),
   ('app.access_visible_employment_ids()','82072136533e91cc9d77438f4e14787f',true,'{"search_path=pg_catalog, public, pg_temp"}'),
   ('app.is_admin()','39d0415f9646f37fad28237febefed8c',false,NULL),
   ('app.is_group_admin()','b95ecae4a12d7f7a93ded86e4f6cf47f',false,NULL),
   ('app.current_user_id()','3bc28e512c0d45b405e5e34682c31d25',false,NULL),
   ('app.current_tenant_id()','b69de56599d1d372c0a775eccd111aef',false,NULL),
   ('app.current_agent_principal()','052350c6c434f4aa4ac30d292ca37252',true,'{"search_path=pg_catalog, public, pg_temp"}'),
   ('app.access_tax_audit_read(uuid)','cbb4796566f2b2e6c8b21b1d10ce0291',true,'{"search_path=pg_catalog, public, pg_temp"}'),
   ('app.feedback_event_readable(uuid,uuid)','267bde204611e56cac236f4f37fb964f',true,'{search_path=pg_catalog}'),
   ('app.notice_event_readable(uuid,jsonb)','5f07cd36d39ce6aaa9244d8d526a52f0',true,'{"search_path=pg_catalog, public, pg_temp"}'),
   ('app.import_released_attempt_ids()','976c431f37e07bbd97ac2a1044e83792',true,'{"search_path=pg_catalog, public, pg_temp"}')) v(fn,body,definer,config)
   WHERE NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc x WHERE x.oid=to_regprocedure(v.fn) AND md5(x.prosrc)=v.body AND x.prosecdef=v.definer
    AND x.proconfig::text IS NOT DISTINCT FROM v.config
    AND x.proowner=(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.domain_event'::regclass)))
  -- The walk's indexes are built and valid (a deferred build has not run yet, or failed): otherwise legacy is cheaper.
  AND (SELECT count(*) FROM pg_catalog.pg_index i WHERE i.indisvalid AND i.indexrelid IN (to_regclass('public.domain_event_subject_type_idx'),
   to_regclass('public.domain_event_payload_company_idx'),to_regclass('public.domain_event_audit_invoker_arm_idx')))=3;
$$;
--> statement-breakpoint
DO $audit_filter_anchors_policies$
DECLARE found text:=app.audit_filter_policy_digest();
BEGIN
 IF found IS DISTINCT FROM 'b71bd17d67c97fa0bd69623a4ecb01c2' THEN
  -- Not an abort: this installation deparses or holds different policies, so the pins never hold and the step serves
  -- legacy everywhere until the difference is reviewed (staging, PostgreSQL 16.15, read 1 December 2026: equal).
  RAISE WARNING 'domain_event policies differ from the reviewed ones (digest %): audit_filter_anchors will serve legacy',found;
 END IF;
END;
$audit_filter_anchors_policies$;
--> statement-breakpoint
-- The three indexes go through online_migration.index_or_defer (2103): built here while domain_event is under 8 MB,
-- otherwise recorded and built with CREATE INDEX CONCURRENTLY by deploy's post-migration step
-- (scripts/post-migrate-online.ts), which blocks no read or write. domain_event_subject_idx (tenant_id,
-- subject_employment_id) stays: it is the new subject index's prefix, and every reader that filters by subject
-- employment keeps it until a later migration drops it once the new index is built on every installation.
SELECT online_migration.index_or_defer('public.domain_event','domain_event_subject_type_idx',
 'ON public.domain_event (tenant_id, subject_employment_id, aggregate_type, actor_id)');
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.domain_event','domain_event_payload_company_idx',
 $d$ON public.domain_event (tenant_id, (payload->>'companyId'), aggregate_type, actor_id) WHERE (payload->>'companyId') IS NOT NULL$d$);
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.domain_event','domain_event_audit_invoker_arm_idx',
 $d$ON public.domain_event (tenant_id, aggregate_type, actor_id) WHERE event_type IN ('attendance-rule.clock-policy.scheduled','notice.acknowledged')$d$);
--> statement-breakpoint
-- The caller's anchors, once per statement. kind: 'legacy' (serve the legacy reader), 'member' (a non-administrator:
-- visible employments only) or 'admin' (a company-scoped administrator: companies, visible employments, admin
-- aggregates as (type, id) pairs and payload-company keys as (type, user) pairs).
-- A definer: it reads company-owned rows and payload-company events without each table's row security, bounded by the
-- current tenant and the session's own grants, exactly as app.admin_company_ids(), app.visible_employment_ids() and
-- app.audit_admin_aggregates() already do. The keys are only of events every domain_event SELECT policy admits for
-- the caller (see the header), so nothing it returns is hidden from the caller's own row-secured read.
CREATE FUNCTION app.audit_filter_anchor_set()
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
 -- Payload-company events every domain_event SELECT policy admits for this administrator. domain_event_read: the
 -- tenant and app.is_admin(). The restrictive policies, arm by arm, with the functions they call; the clock-policy
 -- schedule and notice acknowledgement event types are left to the invoker (their arms read other tables under the
 -- caller's row security).
 released:=app.import_released_attempt_ids();
 SELECT array_agg(k.aggregate_type),array_agg(k.actor_id) INTO key_types,key_actors FROM (
  SELECT DISTINCT e.aggregate_type,e.actor_id FROM public.domain_event e
  WHERE e.tenant_id=v_tenant AND (e.payload->>'companyId') IS NOT NULL AND (e.payload->>'companyId')=ANY(c::text[])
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
-- The legacy record-type reader: core/read.ts auditAggregateTypes as of 27 November 2026, unchanged.
CREATE FUNCTION app.audit_filter_types_legacy() RETURNS SETOF text
LANGUAGE sql STABLE AS $$
 WITH RECURSIVE types(t) AS (
  (SELECT domain_event.aggregate_type FROM public.domain_event WHERE domain_event.tenant_id=app.current_tenant_id()
   ORDER BY domain_event.aggregate_type LIMIT 1)
  UNION ALL
  SELECT (SELECT domain_event.aggregate_type FROM public.domain_event WHERE domain_event.tenant_id=app.current_tenant_id()
   AND domain_event.aggregate_type>types.t ORDER BY domain_event.aggregate_type LIMIT 1)
  FROM types WHERE types.t IS NOT NULL)
 SELECT types.t FROM types
 WHERE types.t IS NOT NULL AND EXISTS (SELECT 1 FROM public.domain_event WHERE domain_event.tenant_id=app.current_tenant_id()
  AND domain_event.aggregate_type=types.t AND (
   NOT (SELECT app.is_admin()) OR (SELECT app.is_group_admin())
   OR domain_event.actor_id=app.current_user_id()
   OR domain_event.subject_employment_id IN (SELECT unnest(app.visible_employment_ids()))
   OR (domain_event.payload->>'companyId') IN (SELECT unnest(app.admin_company_ids())::text)
   OR (domain_event.aggregate_type,domain_event.aggregate_id) IN (SELECT scoped.aggregate_type,scoped.aggregate_id FROM app.audit_admin_aggregates() scoped)))
 ORDER BY types.t;
$$;
--> statement-breakpoint
-- The legacy user reader: core/read.ts auditActors as of 27 November 2026, unchanged, with the area as a parameter
-- (p_area NULL: every area; otherwise the record types in it, or with p_exclude the types outside it).
CREATE FUNCTION app.audit_filter_actors_legacy(p_area text[],p_exclude boolean) RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
 WITH RECURSIVE actors(a) AS (
  (SELECT domain_event.actor_id FROM public.domain_event WHERE domain_event.tenant_id=app.current_tenant_id()
   AND domain_event.actor_id IS NOT NULL ORDER BY domain_event.actor_id LIMIT 1)
  UNION ALL
  SELECT (SELECT domain_event.actor_id FROM public.domain_event WHERE domain_event.tenant_id=app.current_tenant_id()
   AND domain_event.actor_id>actors.a ORDER BY domain_event.actor_id LIMIT 1)
  FROM actors WHERE actors.a IS NOT NULL),
 present(actor_id) AS (
  SELECT actors.a FROM actors WHERE actors.a IS NOT NULL AND EXISTS (SELECT 1 FROM public.domain_event
   WHERE domain_event.tenant_id=app.current_tenant_id() AND domain_event.actor_id=actors.a AND (
    NOT (SELECT app.is_admin()) OR (SELECT app.is_group_admin())
    OR domain_event.actor_id=app.current_user_id()
    OR domain_event.subject_employment_id IN (SELECT unnest(app.visible_employment_ids()))
    OR (domain_event.payload->>'companyId') IN (SELECT unnest(app.admin_company_ids())::text)
    OR (domain_event.aggregate_type,domain_event.aggregate_id) IN (SELECT scoped.aggregate_type,scoped.aggregate_id FROM app.audit_admin_aggregates() scoped))
   AND (p_area IS NULL OR (domain_event.aggregate_type=ANY(p_area))<>coalesce(p_exclude,false)))
  UNION ALL
  SELECT NULL::uuid WHERE EXISTS (SELECT 1 FROM public.domain_event
   WHERE domain_event.tenant_id=app.current_tenant_id() AND domain_event.actor_id IS NULL AND (
    NOT (SELECT app.is_admin()) OR (SELECT app.is_group_admin())
    OR domain_event.actor_id=app.current_user_id()
    OR domain_event.subject_employment_id IN (SELECT unnest(app.visible_employment_ids()))
    OR (domain_event.payload->>'companyId') IN (SELECT unnest(app.admin_company_ids())::text)
    OR (domain_event.aggregate_type,domain_event.aggregate_id) IN (SELECT scoped.aggregate_type,scoped.aggregate_id FROM app.audit_admin_aggregates() scoped))
   AND (p_area IS NULL OR (domain_event.aggregate_type=ANY(p_area))<>coalesce(p_exclude,false))))
 SELECT present.actor_id FROM present;
$$;
--> statement-breakpoint
-- The anchored record-type reader: the same types in the same order, or NULL when the caller is served legacy.
CREATE FUNCTION app.audit_filter_types_anchored() RETURNS text[]
LANGUAGE plpgsql STABLE AS $$
DECLARE a record;v_tenant uuid:=app.current_tenant_id();v_user uuid:=app.current_user_id();result text[];
BEGIN
 SELECT * INTO a FROM app.audit_filter_anchor_set();
 IF a.kind IS DISTINCT FROM 'admin' AND a.kind IS DISTINCT FROM 'member' THEN RETURN NULL; END IF;
 WITH RECURSIVE
 subjects AS (SELECT DISTINCT x AS s FROM unnest(a.visible) x WHERE x IS NOT NULL),
 -- Per visible employment, its record types with an event the caller may read, a few index probes each.
 walk(s,t) AS (
  SELECT subjects.s,(SELECT e.aggregate_type FROM public.domain_event e WHERE e.tenant_id=v_tenant AND e.subject_employment_id=subjects.s
   ORDER BY e.aggregate_type LIMIT 1) FROM subjects
  UNION ALL
  SELECT walk.s,(SELECT e.aggregate_type FROM public.domain_event e WHERE e.tenant_id=v_tenant AND e.subject_employment_id=walk.s
   AND e.aggregate_type>walk.t ORDER BY e.aggregate_type LIMIT 1) FROM walk WHERE walk.t IS NOT NULL),
 found(t) AS (
  SELECT walk.t FROM walk WHERE walk.t IS NOT NULL
  UNION
  SELECT e.aggregate_type FROM public.domain_event e WHERE e.tenant_id=v_tenant AND e.actor_id=v_user
  UNION
  SELECT g.t FROM (SELECT x.t,array_agg(x.id) AS ids FROM unnest(a.aggregate_types,a.aggregate_ids) x(t,id) GROUP BY x.t) g
  WHERE EXISTS (SELECT 1 FROM public.domain_event e WHERE e.tenant_id=v_tenant AND e.aggregate_type=g.t AND e.aggregate_id=ANY(g.ids))
  UNION
  SELECT x FROM unnest(a.key_types) x
  UNION
  SELECT e.aggregate_type FROM public.domain_event e WHERE a.kind='admin' AND e.tenant_id=v_tenant
   AND e.event_type IN ('attendance-rule.clock-policy.scheduled','notice.acknowledged') AND (e.payload->>'companyId')=ANY(a.companies::text[]))
 SELECT array_agg(found.t ORDER BY found.t) INTO result FROM found WHERE found.t IS NOT NULL;
 RETURN coalesce(result,'{}'::text[]);
END;
$$;
--> statement-breakpoint
-- The anchored user reader: the same users (NULL for a system or unlinked principal) as a set, or NULL when the
-- caller is served legacy.
CREATE FUNCTION app.audit_filter_actors_anchored(p_area text[],p_exclude boolean) RETURNS uuid[]
LANGUAGE plpgsql STABLE AS $$
DECLARE a record;v_tenant uuid:=app.current_tenant_id();v_user uuid:=app.current_user_id();result uuid[];ex boolean:=coalesce(p_exclude,false);
BEGIN
 SELECT * INTO a FROM app.audit_filter_anchor_set();
 IF a.kind IS DISTINCT FROM 'admin' AND a.kind IS DISTINCT FROM 'member' THEN RETURN NULL; END IF;
 WITH RECURSIVE
 subjects AS (SELECT DISTINCT x AS s FROM unnest(a.visible) x WHERE x IS NOT NULL),
 walk(s,t) AS (
  SELECT subjects.s,(SELECT e.aggregate_type FROM public.domain_event e WHERE e.tenant_id=v_tenant AND e.subject_employment_id=subjects.s
   ORDER BY e.aggregate_type LIMIT 1) FROM subjects
  UNION ALL
  SELECT walk.s,(SELECT e.aggregate_type FROM public.domain_event e WHERE e.tenant_id=v_tenant AND e.subject_employment_id=walk.s
   AND e.aggregate_type>walk.t ORDER BY e.aggregate_type LIMIT 1) FROM walk WHERE walk.t IS NOT NULL),
 pairs AS MATERIALIZED (SELECT walk.s,walk.t FROM walk WHERE walk.t IS NOT NULL AND (p_area IS NULL OR (walk.t=ANY(p_area))<>ex)),
 -- Per (employment, record type) in the area, its users with an event the caller may read.
 users(s,t,u) AS (
  SELECT pairs.s,pairs.t,(SELECT e.actor_id FROM public.domain_event e WHERE e.tenant_id=v_tenant AND e.subject_employment_id=pairs.s
   AND e.aggregate_type=pairs.t AND e.actor_id IS NOT NULL ORDER BY e.actor_id LIMIT 1) FROM pairs
  UNION ALL
  SELECT users.s,users.t,(SELECT e.actor_id FROM public.domain_event e WHERE e.tenant_id=v_tenant AND e.subject_employment_id=users.s
   AND e.aggregate_type=users.t AND e.actor_id>users.u ORDER BY e.actor_id LIMIT 1) FROM users WHERE users.u IS NOT NULL),
 found(u) AS (
  SELECT users.u FROM users WHERE users.u IS NOT NULL
  UNION
  SELECT NULL::uuid FROM pairs WHERE EXISTS (SELECT 1 FROM public.domain_event e WHERE e.tenant_id=v_tenant AND e.subject_employment_id=pairs.s
   AND e.aggregate_type=pairs.t AND e.actor_id IS NULL)
  UNION
  SELECT v_user WHERE EXISTS (SELECT 1 FROM public.domain_event e WHERE e.tenant_id=v_tenant AND e.actor_id=v_user
   AND (p_area IS NULL OR (e.aggregate_type=ANY(p_area))<>ex))
  UNION
  SELECT e.actor_id FROM unnest(a.aggregate_types,a.aggregate_ids) x(t,id)
   JOIN public.domain_event e ON e.tenant_id=v_tenant AND e.aggregate_type=x.t AND e.aggregate_id=x.id
  WHERE p_area IS NULL OR (x.t=ANY(p_area))<>ex
  UNION
  SELECT k.u FROM unnest(a.key_types,a.key_actors) k(t,u) WHERE p_area IS NULL OR (k.t=ANY(p_area))<>ex
  UNION
  SELECT e.actor_id FROM public.domain_event e WHERE a.kind='admin' AND e.tenant_id=v_tenant
   AND e.event_type IN ('attendance-rule.clock-policy.scheduled','notice.acknowledged') AND (e.payload->>'companyId')=ANY(a.companies::text[])
   AND (p_area IS NULL OR (e.aggregate_type=ANY(p_area))<>ex))
 SELECT array_agg(found.u ORDER BY found.u NULLS LAST) INTO result FROM found;
 RETURN coalesce(result,'{}'::uuid[]);
END;
$$;
--> statement-breakpoint
-- This step's mode for the caller's tenant: 'precomputed' when it serves the tenant (app.payroll_read_access_on),
-- 'shadow' while the step is in shadow mode, otherwise 'legacy'.
CREATE FUNCTION app.audit_filter_mode() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF app.payroll_read_access_on('audit_filter_anchors') THEN RETURN 'precomputed'; END IF;
 IF (SELECT c.mode FROM public.payroll_read_access_control c WHERE c.step='audit_filter_anchors')='shadow' THEN RETURN 'shadow'; END IF;
 RETURN 'legacy';
END;
$$;
--> statement-breakpoint
-- What core/read.ts reads. Shadow mode serves the legacy answer and logs only whether the two agree and their sizes.
CREATE FUNCTION app.audit_filter_types() RETURNS SETOF text
LANGUAGE plpgsql STABLE AS $$
DECLARE m text:=app.audit_filter_mode();served text[];legacy text[];
BEGIN
 IF m<>'legacy' THEN served:=app.audit_filter_types_anchored(); END IF;
 IF m='precomputed' AND served IS NOT NULL THEN
  RETURN QUERY SELECT x.t FROM unnest(served) WITH ORDINALITY x(t,n) ORDER BY x.n;RETURN;
 END IF;
 IF m='shadow' AND served IS NOT NULL THEN
  SELECT coalesce(array_agg(x.t ORDER BY x.n),'{}'::text[]) INTO legacy FROM app.audit_filter_types_legacy() WITH ORDINALITY x(t,n);
  RAISE LOG 'audit_filter_anchors shadow reader=types legacy=% anchored=% same=%',cardinality(legacy),cardinality(served),legacy IS NOT DISTINCT FROM served;
  RETURN QUERY SELECT x.t FROM unnest(legacy) WITH ORDINALITY x(t,n) ORDER BY x.n;RETURN;
 END IF;
 RETURN QUERY SELECT x FROM app.audit_filter_types_legacy() x;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION app.audit_filter_actors(p_area text[],p_exclude boolean) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE AS $$
DECLARE m text:=app.audit_filter_mode();served uuid[];legacy uuid[];
BEGIN
 IF m<>'legacy' THEN served:=app.audit_filter_actors_anchored(p_area,p_exclude); END IF;
 IF m='precomputed' AND served IS NOT NULL THEN
  RETURN QUERY SELECT x FROM unnest(served) x;RETURN;
 END IF;
 IF m='shadow' AND served IS NOT NULL THEN
  SELECT coalesce(array_agg(x ORDER BY x NULLS LAST),'{}'::uuid[]) INTO legacy FROM app.audit_filter_actors_legacy(p_area,p_exclude) x;
  RAISE LOG 'audit_filter_anchors shadow reader=actors legacy=% anchored=% same=%',cardinality(legacy),cardinality(served),legacy IS NOT DISTINCT FROM served;
  RETURN QUERY SELECT x FROM unnest(legacy) x;RETURN;
 END IF;
 RETURN QUERY SELECT x FROM app.audit_filter_actors_legacy(p_area,p_exclude) x;
END;
$$;
--> statement-breakpoint
-- Operator only: the every-user comparison for one tenant. For every user of the tenant, under that user's own role
-- assignments (the claims a sign-in would carry), and for a session with no user and an agent principal's session and as the application role (so row security applies as in a
-- request), it reads the record types, and the users for every area, every half of the tenant's record types and
-- its complement, legacy and anchored. Counts only, in the result and in one log line. A difference marks the
-- tenant's step untrusted; a clean run records the time and leaves the trust as it was. Not a definer: it switches to
-- the application role with SET LOCAL ROLE, which a definer may not do, and back with RESET ROLE; the caller's
-- settings are restored before it returns.
CREATE FUNCTION app.audit_filter_compare(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
 u record;people jsonb;users integer:=0;sessions integer:=0;reads bigint:=0;served bigint:=0;differ bigint:=0;
 all_types text[];half text[];area text[];ex boolean;legacy_t text[];anchored_t text[];legacy_a uuid[];anchored_a uuid[];k integer;
 prior_tenant text:=current_setting('app.tenant_id',true);prior_user text:=current_setting('app.user_id',true);
 prior_roles text:=current_setting('app.roles',true);prior_grants text:=current_setting('app.grants',true);
 prior_agent text:=current_setting('app.agent_principal_id',true);prior_jit text:=current_setting('jit');
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.payroll_read_access_control c WHERE c.step='audit_filter_anchors') THEN RAISE EXCEPTION 'Unknown payroll read access step' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.tenant t WHERE t.id=p_tenant) THEN RAISE EXCEPTION 'Unknown tenant' USING ERRCODE='22023'; END IF;
 SELECT coalesce(array_agg(x.aggregate_type ORDER BY x.aggregate_type),'{}'::text[]) INTO all_types
  FROM (SELECT DISTINCT e.aggregate_type FROM public.domain_event e WHERE e.tenant_id=p_tenant) x;
 half:=array(SELECT x.t FROM unnest(all_types) WITH ORDINALITY x(t,n) WHERE x.n%2=1);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',au.id,
   'roles',coalesce((SELECT string_agg(DISTINCT r.role::text,',') FROM public.role_assignment r WHERE r.app_user_id=au.id),''),
   'grants',coalesce((SELECT json_agg(json_build_object('role',r.role,'companyId',r.company_id) ORDER BY r.role,r.company_id)::text FROM public.role_assignment r WHERE r.app_user_id=au.id),'[]'))
  ORDER BY au.id),'[]'::jsonb) INTO people FROM public.app_user au WHERE au.tenant_id=p_tenant;
 -- Two sessions no user holds, both served legacy: one with no user at all, and one as an agent principal of the
 -- tenant (or, when the tenant has none, an unknown one).
 people:=people||jsonb_build_array(jsonb_build_object('id','','roles','','grants','[]','agent',''),
  jsonb_build_object('id','','roles','','grants','[]','agent',coalesce((SELECT p.id::text FROM app.ai_agent_principal p WHERE p.tenant_id=p_tenant ORDER BY p.id LIMIT 1),gen_random_uuid()::text)));
 -- As every tenant transaction does (scale rule 6): JIT compilation would cost more than these reads themselves.
 PERFORM set_config('jit','off',true);
 BEGIN
  FOR u IN SELECT x.value AS p FROM jsonb_array_elements(people) x LOOP
   sessions:=sessions+1;IF u.p->>'id'<>'' THEN users:=users+1; END IF;
   PERFORM set_config('app.tenant_id',p_tenant::text,true),set_config('app.user_id',u.p->>'id',true),set_config('app.roles',u.p->>'roles',true),
    set_config('app.grants',u.p->>'grants',true),set_config('app.agent_principal_id',coalesce(u.p->>'agent',''),true);
   SET LOCAL ROLE ai_hr_app;
   SELECT coalesce(array_agg(x.t ORDER BY x.n),'{}'::text[]) INTO legacy_t FROM app.audit_filter_types_legacy() WITH ORDINALITY x(t,n);
   anchored_t:=app.audit_filter_types_anchored();
   reads:=reads+1;
   IF anchored_t IS NOT NULL THEN served:=served+1; IF anchored_t IS DISTINCT FROM legacy_t THEN differ:=differ+1; END IF; END IF;
   FOR k IN 1..3 LOOP
    area:=CASE WHEN k=1 THEN NULL ELSE half END;ex:=k=3;
    SELECT coalesce(array_agg(x ORDER BY x NULLS LAST),'{}'::uuid[]) INTO legacy_a FROM app.audit_filter_actors_legacy(area,ex) x;
    anchored_a:=app.audit_filter_actors_anchored(area,ex);
    reads:=reads+1;
    IF anchored_a IS NOT NULL THEN served:=served+1; IF anchored_a IS DISTINCT FROM legacy_a THEN differ:=differ+1; END IF; END IF;
   END LOOP;
   RESET ROLE;
  END LOOP;
 EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM set_config('app.tenant_id',coalesce(prior_tenant,''),true),set_config('app.user_id',coalesce(prior_user,''),true),set_config('app.roles',coalesce(prior_roles,''),true),
   set_config('app.grants',coalesce(prior_grants,''),true),set_config('app.agent_principal_id',coalesce(prior_agent,''),true),set_config('jit',prior_jit,true);
  RAISE;
 END;
 PERFORM set_config('app.tenant_id',coalesce(prior_tenant,''),true),set_config('app.user_id',coalesce(prior_user,''),true),set_config('app.roles',coalesce(prior_roles,''),true),
  set_config('app.grants',coalesce(prior_grants,''),true),set_config('app.agent_principal_id',coalesce(prior_agent,''),true),set_config('jit',prior_jit,true);
 INSERT INTO public.payroll_read_access_tenant AS t(tenant_id,step,trusted,last_compared_at,last_users,last_difference_count)
  VALUES(p_tenant,'audit_filter_anchors',differ=0,now(),users,differ)
  ON CONFLICT(tenant_id,step) DO UPDATE SET trusted=t.trusted AND excluded.trusted,last_compared_at=excluded.last_compared_at,
   last_users=excluded.last_users,last_difference_count=excluded.last_difference_count;
 RAISE LOG 'audit_filter_anchors compare users=% sessions=% reads=% served=% differ=%',users,sessions,reads,served,differ;
 RETURN jsonb_build_object('step','audit_filter_anchors','users',users,'sessions',sessions,'reads',reads,'served',served,'differ',differ,
  'trusted',(SELECT t.trusted FROM public.payroll_read_access_tenant t WHERE t.tenant_id=p_tenant AND t.step='audit_filter_anchors'));
END;
$$;
--> statement-breakpoint
-- Operator only: compare again and trust the tenant's step only when that comparison is clean.
CREATE FUNCTION app.audit_filter_retrust(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE AS $$
DECLARE r jsonb;
BEGIN
 r:=app.audit_filter_compare(p_tenant);
 IF (r->>'differ')::bigint=0 THEN
  UPDATE public.payroll_read_access_tenant t SET trusted=true WHERE t.tenant_id=p_tenant AND t.step='audit_filter_anchors';
  r:=r||jsonb_build_object('trusted',true);
 END IF;
 RETURN r;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.audit_filter_policy_digest(),app.audit_filter_pins_hold(),app.audit_filter_anchor_set(),
 app.audit_filter_types_legacy(),app.audit_filter_actors_legacy(text[],boolean),app.audit_filter_types_anchored(),
 app.audit_filter_actors_anchored(text[],boolean),app.audit_filter_mode(),app.audit_filter_types(),app.audit_filter_actors(text[],boolean),
 app.audit_filter_compare(uuid),app.audit_filter_retrust(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.audit_filter_compare(uuid),app.audit_filter_retrust(uuid) FROM ai_hr_app;
--> statement-breakpoint
-- The application role reads through the dispatchers; the readers, the anchor set and the mode are what they call.
-- The digest and the pins are read only inside the anchor set (a definer) and by operators.
GRANT EXECUTE ON FUNCTION app.audit_filter_anchor_set(),app.audit_filter_types_legacy(),app.audit_filter_actors_legacy(text[],boolean),
 app.audit_filter_types_anchored(),app.audit_filter_actors_anchored(text[],boolean),app.audit_filter_mode(),app.audit_filter_types(),
 app.audit_filter_actors(text[],boolean) TO ai_hr_app;
--> statement-breakpoint
INSERT INTO public.payroll_read_access_control(step,mode) VALUES('audit_filter_anchors','legacy');
