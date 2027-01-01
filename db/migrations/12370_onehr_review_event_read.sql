-- Seven review events name the record, who, when and which fields changed; what was written stays in its own table.
-- They join the kinds the 12300 rule covers, as 12330 did for edited evidence notes. Everything else in the rule is
-- unchanged.
--
-- The 8040 Audit Trail anchors pin a digest of the domain_event SELECT policies. The pin moves from either of the two
-- sets 12350 reviewed (with and without 12130) to the same set plus these kinds; any other set keeps serving legacy.
--
-- Read cost (ADR 0181): still a column test first; the payload is opened only for the listed kinds.
SELECT pg_catalog.set_config('app.onehr_event_12370_from',app.audit_filter_policy_digest(),true);
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER POLICY onehr_plan_event_read ON public.domain_event USING(
 event_type NOT IN ('onehr.career-profile-saved','onehr.company-kpi-filled','onehr.kpis-imported','onehr.evidence-draft-edited',
  'onehr.reviewer-remark-saved','onehr.kpi-checkin-saved','onehr.talent-overall-remark-saved','onehr.goal-progress-updated',
  'onehr.evidence-cited','onehr.evidence-response-recorded','onehr.development-goal-reviewed')
 OR NOT payload ?| ARRAY['previous','next','title','actual','note']
 OR (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL)));
--> statement-breakpoint
DO $onehr_event_12370_pin$
DECLARE was text:=current_setting('app.onehr_event_12370_from',true);found text:=app.audit_filter_policy_digest();reviewed text;src text;
BEGIN
 reviewed:=CASE was WHEN '65134cf3d4fda301cf0087e3c5444b7a' THEN '871548416056a24fc5782c2f3a62013d' WHEN 'ea17f80c53cbf093b344cb79c4a7f8b2' THEN '95d72e97af3923d2d8e31f41145cba54' END;
 IF reviewed IS NULL THEN
  RAISE WARNING 'domain_event policies differed from the reviewed ones before 12370: the Audit Trail anchors keep serving legacy';
  RETURN;
 END IF;
 IF found IS DISTINCT FROM reviewed THEN
  RAISE EXCEPTION 'domain_event policies after 12370 (digest %) differ from the reviewed ones; review before pinning them',found USING ERRCODE='55000';
 END IF;
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid='app.audit_filter_pins_hold()'::regprocedure;
 IF strpos(src,was)=0 THEN RAISE EXCEPTION 'The Audit Trail pin does not name the reviewed digest %',was USING ERRCODE='55000'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.audit_filter_pins_hold() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS %L',
  replace(src,was,found));
 RAISE NOTICE '12370: Audit Trail anchors pinned to domain_event policy digest %',found;
END;
$onehr_event_12370_pin$;
