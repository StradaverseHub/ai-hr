-- One restrictive read rule for three kinds of assessment event: onehr.career-profile-saved, onehr.company-kpi-filled and
-- onehr.kpis-imported. The application writes them with facts only, never the person's words. Events are append-only, so
-- the rule also looks at what each event holds: one with the lines or words in it is read by a super administrator of the
-- whole tenant and by the hash-chain verifier (the same arm as 5012). Every other event of these kinds reads as usual.
--
-- The 8040 Audit Trail anchors pin a digest of every domain_event SELECT policy (app.audit_filter_pins_hold()). The
-- 10390 policy and its file are unchanged; the pin moves to the digest of the reviewed set plus this rule, and only
-- where a reviewed set was in force before. Two starting points are reviewed: 10390, and 10390 with 12130 (the 360 card
-- events). app.audit_filter_anchor_set() needs no restating: these payloads name no company and 'onehr' is not one of
-- the administrator aggregates.
--
-- Read cost (ADR 0181): the event type is a column test, the payload is opened only for these three types, and the
-- grant arms are InitPlans.
-- Rollback: drop the policy and restore the earlier digest in app.audit_filter_pins_hold().
SELECT pg_catalog.set_config('app.onehr_plan_event_12300_from',app.audit_filter_policy_digest(),true);
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE POLICY onehr_plan_event_read ON public.domain_event AS RESTRICTIVE FOR SELECT TO ai_hr_app USING(
 event_type NOT IN ('onehr.career-profile-saved','onehr.company-kpi-filled','onehr.kpis-imported')
 OR NOT payload ?| ARRAY['previous','next','title','actual','note']
 OR (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL))
 OR (current_setting('app.audit_chain_verification',true)='on' AND (SELECT app.is_group_admin())));
--> statement-breakpoint
DO $onehr_plan_event_12300_pin$
DECLARE was text:=current_setting('app.onehr_plan_event_12300_from',true);found text:=app.audit_filter_policy_digest();reviewed text;src text;
BEGIN
 reviewed:=CASE was WHEN 'a9a31099c0ebaa4927fac31764687c22' THEN 'a909c489b22a548fba25919e14347788' WHEN 'd567af1f518d5ae704a323eb24723a8f' THEN '42414ffdb2afc55d74027f4886690aa9' END;
 IF reviewed IS NULL THEN
  RAISE WARNING 'domain_event policies differed from the reviewed ones before 12300: the Audit Trail anchors keep serving legacy';
  RETURN;
 END IF;
 IF found IS DISTINCT FROM reviewed THEN
  RAISE EXCEPTION 'domain_event policies after 12300 (digest %) differ from the reviewed ones; review before pinning them',found USING ERRCODE='55000';
 END IF;
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid='app.audit_filter_pins_hold()'::regprocedure;
 IF strpos(src,was)=0 THEN RAISE EXCEPTION 'The Audit Trail pin does not name the reviewed digest %',was USING ERRCODE='55000'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.audit_filter_pins_hold() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS %L',
  replace(src,was,found));
 RAISE NOTICE '12300: Audit Trail anchors pinned to domain_event policy digest %',found;
END;
$onehr_plan_event_12300_pin$;
