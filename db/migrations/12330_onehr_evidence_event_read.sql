-- An edited evidence note is recorded as an event that names the note, who and when (onehr.evidence-draft-edited).
-- The kind joins those the 12300 rule covers. Everything else in that rule is unchanged.
--
-- The 8040 Audit Trail anchors pin a digest of the domain_event SELECT policies. The pin moves from either of the two
-- sets 12300 reviewed (with and without 12130) to the same set plus this kind; any other set keeps serving legacy.
--
-- Read cost (ADR 0181): still a column test first; the payload is opened only for the listed kinds.
SELECT pg_catalog.set_config('app.onehr_event_12330_from',app.audit_filter_policy_digest(),true);
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER POLICY onehr_plan_event_read ON public.domain_event USING(
 event_type NOT IN ('onehr.career-profile-saved','onehr.company-kpi-filled','onehr.kpis-imported','onehr.evidence-draft-edited')
 OR NOT payload ?| ARRAY['previous','next','title','actual','note']
 OR (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL))
 OR (current_setting('app.audit_chain_verification',true)='on' AND (SELECT app.is_group_admin())));
--> statement-breakpoint
DO $onehr_event_12330_pin$
DECLARE was text:=current_setting('app.onehr_event_12330_from',true);found text:=app.audit_filter_policy_digest();reviewed text;src text;
BEGIN
 reviewed:=CASE was WHEN 'a909c489b22a548fba25919e14347788' THEN '430cc3b0c97a157939bbe7d6f8ca425c' WHEN '42414ffdb2afc55d74027f4886690aa9' THEN 'f1833dd07ce26153ab9aea3e92407234' END;
 IF reviewed IS NULL THEN
  RAISE WARNING 'domain_event policies differed from the reviewed ones before 12330: the Audit Trail anchors keep serving legacy';
  RETURN;
 END IF;
 IF found IS DISTINCT FROM reviewed THEN
  RAISE EXCEPTION 'domain_event policies after 12330 (digest %) differ from the reviewed ones; review before pinning them',found USING ERRCODE='55000';
 END IF;
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid='app.audit_filter_pins_hold()'::regprocedure;
 IF strpos(src,was)=0 THEN RAISE EXCEPTION 'The Audit Trail pin does not name the reviewed digest %',was USING ERRCODE='55000'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.audit_filter_pins_hold() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS %L',
  replace(src,was,found));
 RAISE NOTICE '12330: Audit Trail anchors pinned to domain_event policy digest %',found;
END;
$onehr_event_12330_pin$;
