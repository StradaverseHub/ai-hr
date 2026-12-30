-- Who submitted or declined a 360 card, and when, is for the super administrator of the whole tenant alone. This adds one
-- restrictive read rule for the card's own events (onehr.feedback-submitted, onehr.feedback-declined): a super
-- administrator of the whole tenant reads them (they name no company), and so does the hash-chain verifier, which reads
-- every chained row (the same arm as 5012). The events are still written, and chained.
--
-- The 8040 Audit Trail anchors pin a digest of every domain_event SELECT policy (app.audit_filter_pins_hold()); the pin
-- moves to the new digest, only from a reviewed set: 10390 alone, or 10390 with the plan stream's 12300, 12330 or 12350. app.audit_filter_anchor_set() needs no restating:
-- it offers record types from events whose payload names a company (these payloads are empty) and from the
-- administrator aggregates (none is 'onehr').
--
-- Order: where app.verify_audit_chain() (12350) is already there, the chain is read by that function and the rule is
-- written without the setting, as 12350 writes it, so the two migrations end the same in either order.
--
-- Read cost (ADR 0181): the event type is a column test; the super administrator and group arms are InitPlans.
-- test/onehr-feedback-event-12130-timing.test.ts times it on the 71-company fixture.
-- Rollback: drop the policy and restore the 10390 digest in app.audit_filter_pins_hold().
SELECT pg_catalog.set_config('app.onehr_feedback_event_12130_from',app.audit_filter_policy_digest(),true);
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE POLICY onehr_feedback_event_read ON public.domain_event AS RESTRICTIVE FOR SELECT TO ai_hr_app USING(event_type NOT IN ('onehr.feedback-submitted','onehr.feedback-declined') OR (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL)) OR (current_setting('app.audit_chain_verification',true)='on' AND (SELECT app.is_group_admin())));
--> statement-breakpoint
DO $onehr_feedback_event_12130_chain$
BEGIN
 IF to_regprocedure('app.verify_audit_chain()') IS NOT NULL THEN
  ALTER POLICY onehr_feedback_event_read ON public.domain_event USING(event_type NOT IN ('onehr.feedback-submitted','onehr.feedback-declined')
   OR (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL)));
 END IF;
END;
$onehr_feedback_event_12130_chain$;
--> statement-breakpoint
DO $onehr_feedback_event_12130_pin$
DECLARE was text:=current_setting('app.onehr_feedback_event_12130_from',true);found text:=app.audit_filter_policy_digest();reviewed text;src text;
BEGIN
 reviewed:=CASE was WHEN 'a9a31099c0ebaa4927fac31764687c22' THEN 'd567af1f518d5ae704a323eb24723a8f'
  WHEN 'a909c489b22a548fba25919e14347788' THEN '42414ffdb2afc55d74027f4886690aa9'
  WHEN '430cc3b0c97a157939bbe7d6f8ca425c' THEN 'f1833dd07ce26153ab9aea3e92407234'
  WHEN '65134cf3d4fda301cf0087e3c5444b7a' THEN 'ea17f80c53cbf093b344cb79c4a7f8b2' END;
 IF reviewed IS NULL THEN
  RAISE WARNING 'domain_event policies differed from the reviewed ones before 12130: the Audit Trail anchors keep serving legacy';
  RETURN;
 END IF;
 IF found IS DISTINCT FROM reviewed THEN
  RAISE EXCEPTION 'domain_event policies after 12130 (digest %) differ from the reviewed ones; review before pinning them',found USING ERRCODE='55000';
 END IF;
 SELECT prosrc INTO src FROM pg_catalog.pg_proc WHERE oid='app.audit_filter_pins_hold()'::regprocedure;
 IF strpos(src,was)=0 THEN RAISE EXCEPTION 'The Audit Trail pin does not name the reviewed digest %',was USING ERRCODE='55000'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.audit_filter_pins_hold() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS %L',
  replace(src,was,found));
 RAISE NOTICE '12130: Audit Trail anchors pinned to domain_event policy digest %',found;
END;
$onehr_feedback_event_12130_pin$;
