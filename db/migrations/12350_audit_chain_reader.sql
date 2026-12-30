-- Checking the audit chain reads every chained row of the tenant. One function now does that reading and answers with
-- counts and positions only, so the read rules on domain_event need no setting for it.
--
-- domain_event does not force row security, so the function's owner reads every row of the tenant; it refuses to answer
-- if that ever stops being true, because a partial read would report false gaps. It answers a whole-tenant
-- administrator with a current session, exactly as core/audit-chain.ts asked before, and nobody else.
CREATE FUNCTION app.verify_audit_chain() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $verify_audit_chain$
DECLARE wanted uuid:=app.current_tenant_id();counted jsonb;broken jsonb;
BEGIN
 IF wanted IS NULL OR NOT coalesce(app.principal_snapshot_current() AND app.is_group_admin(),false) THEN RETURN NULL; END IF;
 IF pg_catalog.row_security_active('public.domain_event'::regclass) THEN
  RAISE EXCEPTION 'The audit chain cannot be checked: its reader does not see every event' USING ERRCODE='55000';
 END IF;
 -- One pass for the three counts. The third is keyed on sequence, the append order, not on occurred_at, which every
 -- event of a transaction shares. With no chained event the inner minimum is NULL and the count is 0.
 SELECT jsonb_build_object('checked',count(*) FILTER (WHERE d.chain_seq IS NOT NULL),
   'unchained',count(*) FILTER (WHERE d.chain_seq IS NULL),
   'unchainedInsideChain',count(*) FILTER (WHERE d.chain_seq IS NULL AND d.sequence>(SELECT min(c.sequence) FROM public.domain_event c WHERE c.tenant_id=wanted AND c.chain_seq IS NOT NULL)))
  INTO counted FROM public.domain_event d WHERE d.tenant_id=wanted;
 WITH ordered AS (
  SELECT d.chain_seq,d.prev_hash,d.hash,d.tenant_id,d.aggregate_type,d.aggregate_id,d.event_type,d.actor_type,d.actor_id,d.subject_employment_id,d.payload,
   lag(d.hash) OVER (ORDER BY d.chain_seq) AS prior_hash,lag(d.chain_seq) OVER (ORDER BY d.chain_seq) AS prior_seq
  FROM public.domain_event d WHERE d.tenant_id=wanted AND d.chain_seq IS NOT NULL
 ), judged AS (
  SELECT o.chain_seq,CASE
    WHEN o.chain_seq<>coalesce(o.prior_seq,0)+1 THEN 'gap'
    WHEN o.prev_hash IS DISTINCT FROM coalesce(o.prior_hash,'GENESIS') THEN 'reorder'
    WHEN o.hash IS DISTINCT FROM app.domain_event_hash(o.prev_hash,o.tenant_id,o.chain_seq,o.aggregate_type,o.aggregate_id,o.event_type,o.actor_type::text,o.actor_id,o.subject_employment_id,o.payload) THEN 'mutated'
   END AS problem FROM ordered o
 ) SELECT coalesce(jsonb_agg(jsonb_build_object('chainSeq',j.chain_seq,'problem',j.problem) ORDER BY j.chain_seq),'[]'::jsonb)
  INTO broken FROM judged j WHERE j.problem IS NOT NULL;
 RETURN counted||jsonb_build_object('issues',broken);
END;
$verify_audit_chain$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.verify_audit_chain() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.verify_audit_chain() TO ai_hr_app;
--> statement-breakpoint
-- The 8040 Audit Trail anchors pin a digest of the domain_event SELECT policies. The pin moves from the two sets 12330
-- reviewed (with and without 12130) to the same sets without the setting; any other set keeps serving legacy.
SELECT pg_catalog.set_config('app.onehr_event_12350_from',app.audit_filter_policy_digest(),true);
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER POLICY domain_event_import_pending ON public.domain_event
 USING (import_pending_attempt_id IS NULL OR import_pending_attempt_id::text = current_setting('app.import_attempt',true)
  OR import_pending_attempt_id = ANY((SELECT app.import_released_attempt_ids())::uuid[]));
--> statement-breakpoint
ALTER POLICY onehr_plan_event_read ON public.domain_event USING(
 event_type NOT IN ('onehr.career-profile-saved','onehr.company-kpi-filled','onehr.kpis-imported','onehr.evidence-draft-edited')
 OR NOT payload ?| ARRAY['previous','next','title','actual','note']
 OR (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL)));
--> statement-breakpoint
-- 12130's rule follows where that migration is present.
DO $onehr_feedback_event_12350$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='public.domain_event'::regclass AND polname='onehr_feedback_event_read') THEN
  ALTER POLICY onehr_feedback_event_read ON public.domain_event USING(event_type NOT IN ('onehr.feedback-submitted','onehr.feedback-declined')
   OR (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL)));
 END IF;
END;
$onehr_feedback_event_12350$;
--> statement-breakpoint
DO $onehr_event_12350_pin$
DECLARE was text:=current_setting('app.onehr_event_12350_from',true);found text:=app.audit_filter_policy_digest();reviewed text;src text;
BEGIN
 reviewed:=CASE was WHEN '430cc3b0c97a157939bbe7d6f8ca425c' THEN '65134cf3d4fda301cf0087e3c5444b7a' WHEN 'f1833dd07ce26153ab9aea3e92407234' THEN 'ea17f80c53cbf093b344cb79c4a7f8b2' END;
 IF reviewed IS NULL THEN
  RAISE WARNING 'domain_event policies differed from the reviewed ones before 12350: the Audit Trail anchors keep serving legacy';
  RETURN;
 END IF;
 IF found IS DISTINCT FROM reviewed THEN
  RAISE EXCEPTION 'domain_event policies after 12350 (digest %) differ from the reviewed ones; review before pinning them',found USING ERRCODE='55000';
 END IF;
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid='app.audit_filter_pins_hold()'::regprocedure;
 IF strpos(src,was)=0 THEN RAISE EXCEPTION 'The Audit Trail pin does not name the reviewed digest %',was USING ERRCODE='55000'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.audit_filter_pins_hold() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS %L',
  replace(src,was,found));
 RAISE NOTICE '12350: Audit Trail anchors pinned to domain_event policy digest %',found;
END;
$onehr_event_12350_pin$;
