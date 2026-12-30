-- OneHR's own events (aggregate type 'onehr') in the event ledger, as live OneHR's audit log: the super administrator of
-- the whole tenant reads them. Every other module's event reads exactly as it did: the rule's first arm is a column test.
--
-- Two readers go on as they are:
--   - background work with no signed-in user and no agent (the notice sweep), which tells people about their own reviews;
--   - the person who acknowledged a plan, for that one event of their own (the assistant's receipt reads it back).
-- When a person's own plan was closed or shared, which their check-in needs, comes from app.onehr_plan_event_at below:
-- a time and nothing else, for the events domain_event_read (10390) admits.
--
-- The 8040 Audit Trail anchors pin a digest of the domain_event SELECT policies. The pin moves from either of the two sets
-- 12370 reviewed to the same set plus this rule; any other set keeps serving legacy. app.audit_filter_anchor_set() reads
-- as its owner, so it leaves OneHR's events out for the company-scoped administrators it answers.
--
-- Rollback: drop the policy and the function, and restore the earlier digest and anchor set.
SELECT pg_catalog.set_config('app.onehr_event_19043_from',app.audit_filter_policy_digest(),true);
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE POLICY onehr_audit_event_read ON public.domain_event AS RESTRICTIVE FOR SELECT TO ai_hr_app USING(
 aggregate_type<>'onehr'
 OR (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL))
 OR (SELECT app.current_user_id() IS NULL AND coalesce(current_setting('app.agent_principal_id',true),'')='' AND app.is_group_admin())
 OR (event_type='onehr.plan-acknowledged' AND actor_id=(SELECT app.current_user_id())));
--> statement-breakpoint
CREATE FUNCTION app.onehr_plan_event_at(wanted_record uuid,wanted_event text) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT max(e.occurred_at) FROM public.domain_event e
 WHERE e.tenant_id=app.current_tenant_id() AND e.aggregate_type='onehr' AND e.aggregate_id=wanted_record
  AND e.event_type=wanted_event AND wanted_event IN ('onehr.plan-closed','onehr.plan-shared')
  AND ((SELECT app.is_group_admin()) OR (e.subject_employment_id IS NULL AND (SELECT app.is_admin()))
   OR e.subject_employment_id=ANY((SELECT app.visible_employment_ids())::uuid[]))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_plan_event_at(uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_plan_event_at(uuid,text) TO ai_hr_app;
--> statement-breakpoint
DO $onehr_event_19043_anchor$
DECLARE def text:=pg_catalog.pg_get_functiondef('app.audit_filter_anchor_set()'::regprocedure);
 arm constant text:='AND (e.aggregate_type<>''feedback'' OR app.feedback_event_readable(e.aggregate_id,e.subject_employment_id))';
BEGIN
 IF (length(def)-length(replace(def,arm,'')))<>length(arm) THEN
  RAISE EXCEPTION 'app.audit_filter_anchor_set() is not the reviewed one; review before restating it' USING ERRCODE='55000';
 END IF;
 EXECUTE replace(def,arm,'AND e.aggregate_type<>''onehr'' '||arm);
END;
$onehr_event_19043_anchor$;
--> statement-breakpoint
DO $onehr_event_19043_pin$
DECLARE was text:=current_setting('app.onehr_event_19043_from',true);found text:=app.audit_filter_policy_digest();reviewed text;src text;
BEGIN
 reviewed:=CASE was WHEN '871548416056a24fc5782c2f3a62013d' THEN '96d8d7366a87d1d60922c61c9c05f0c1' WHEN '95d72e97af3923d2d8e31f41145cba54' THEN '5855a9e20544eb889a8ef3eeb2dbf81b' END;
 IF reviewed IS NULL THEN
  RAISE WARNING 'domain_event policies differed from the reviewed ones before 19043: the Audit Trail anchors keep serving legacy';
  RETURN;
 END IF;
 IF found IS DISTINCT FROM reviewed THEN
  RAISE EXCEPTION 'domain_event policies after 19043 (digest %) differ from the reviewed ones; review before pinning them',found USING ERRCODE='55000';
 END IF;
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid='app.audit_filter_pins_hold()'::regprocedure;
 IF strpos(src,was)=0 THEN RAISE EXCEPTION 'The Audit Trail pin does not name the reviewed digest %',was USING ERRCODE='55000'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.audit_filter_pins_hold() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS %L',
  replace(src,was,found));
 RAISE NOTICE '19043: Audit Trail anchors pinned to domain_event policy digest %',found;
END;
$onehr_event_19043_pin$;
