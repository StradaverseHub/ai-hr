-- The rating record is read through one function, and the frozen 360 result is written through one.
--
--   app.onehr_panel_party_reviews  the reviews of one cycle in which the caller takes part as line manager or rater,
--                                  without those of companies where the caller is super administrator
--   app.onehr_rating_records       the rating records of one cycle that the caller administers
--   app.onehr_freeze_result        writes a review's frozen result; the feedback part is built here, never passed in
--
-- A super administrator of the review's companies reads the record as stored. Every other cycle administrator reads it
-- without its time or event, and without the 360 figures while the panel is open. Who recorded a row is returned to nobody.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- Tells the caller only about their own part. A stand-in reviewer is asked for only where the stored reviewer is excluded
-- (0667), so a cycle without exclusions costs one read.
CREATE FUNCTION app.onehr_panel_party_reviews(wanted_cycle uuid)
RETURNS TABLE(review_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH mine AS MATERIALIZED (
  SELECT app.onehr_own_employment_ids() AS ids
 ), reviews AS MATERIALIZED (
  SELECT r.id,r.reviewer_employment_id AS reviewer FROM public.performance_review r
  WHERE r.cycle_id=wanted_cycle AND r.tenant_id=app.current_tenant_id() AND (SELECT cardinality(ids) FROM mine)>0
 ), ruled AS MATERIALIZED (
  SELECT EXISTS(SELECT 1 FROM public.performance_assessment_unit_exclusion x WHERE x.tenant_id=app.current_tenant_id() AND x.cycle_id=wanted_cycle AND x.ended_at IS NULL)
   OR EXISTS(SELECT 1 FROM public.performance_assessment_unit_exclusion_pin x WHERE x.tenant_id=app.current_tenant_id() AND x.cycle_id=wanted_cycle) AS any_rule
 ), reviewers AS MATERIALIZED (
  SELECT DISTINCT r.reviewer FROM reviews r WHERE r.reviewer IS NOT NULL AND (SELECT any_rule FROM ruled)
 ), replaced AS MATERIALIZED (
  SELECT q.reviewer FROM reviewers q WHERE app.assessment_unit_excluded(wanted_cycle,q.reviewer)
 ), moved AS MATERIALIZED (
  SELECT r.id FROM reviews r JOIN replaced x ON x.reviewer=r.reviewer
 ), party AS MATERIALIZED (
  SELECT r.id FROM reviews r WHERE r.reviewer=ANY((SELECT ids FROM mine)::uuid[])
  UNION
  SELECT m.id FROM moved m WHERE app.onehr_effective_reviewer_of(m.id)=ANY((SELECT ids FROM mine)::uuid[])
  UNION
  SELECT a.review_id FROM public.performance_onehr_panel a JOIN reviews r ON r.id=a.review_id
  WHERE a.tenant_id=app.current_tenant_id() AND a.peer_employment_id=ANY((SELECT ids FROM mine)::uuid[])
 ), supers AS MATERIALIZED (
  SELECT app.onehr_super_company_ids() AS ids
 )
 SELECT p.id FROM party p JOIN public.performance_onehr_review o ON o.review_id=p.id AND o.tenant_id=app.current_tenant_id()
 JOIN public.employment e ON e.id=o.employment_id AND e.tenant_id=o.tenant_id
 WHERE NOT (o.company_id=ANY((SELECT ids FROM supers)::uuid[]) AND e.company_id=ANY((SELECT ids FROM supers)::uuid[]))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_panel_party_reviews(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_panel_party_reviews(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.onehr_rating_records(wanted_cycle uuid)
RETURNS TABLE(review_id uuid,snapshot jsonb,last_event text,recorded_at timestamptz,frozen_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH supers AS MATERIALIZED (
  SELECT app.onehr_super_company_ids() AS ids
 ), records AS MATERIALIZED (
  SELECT rr.review_id,rr.snapshot,rr.last_event,rr.recorded_at,rr.frozen_at,o.company_id AS review_company,e.company_id AS employment_company,
   o.company_id=ANY((SELECT ids FROM supers)::uuid[]) AND e.company_id=ANY((SELECT ids FROM supers)::uuid[]) AS super,
   -- Closed by an earlier transaction, so closing and reading in one transaction shows nothing new.
   coalesce(rr.frozen_at<now(),false) OR EXISTS(SELECT 1 FROM public.performance_onehr_result f WHERE f.review_id=rr.review_id AND f.tenant_id=rr.tenant_id AND f.frozen_at<now()) AS closed
  FROM app.onehr_panel_admin_reviews(NULL,wanted_cycle) a
  JOIN public.performance_onehr_review o ON o.review_id=a.review_id AND o.cycle_id=wanted_cycle AND o.tenant_id=app.current_tenant_id()
  JOIN public.employment e ON e.id=o.employment_id AND e.tenant_id=o.tenant_id
  JOIN public.performance_assessment_rating_record rr ON rr.review_id=o.review_id AND rr.tenant_id=o.tenant_id
 ), named AS MATERIALIZED (
  SELECT review_company AS id FROM records UNION SELECT employment_company FROM records
 ), companies AS MATERIALIZED (
  SELECT q.id FROM named q WHERE app.onehr_admin(q.id)
 ), party AS MATERIALIZED (
  SELECT p.review_id FROM app.onehr_panel_party_reviews(wanted_cycle) p
 )
 SELECT r.review_id,
  CASE WHEN r.super OR r.closed THEN r.snapshot ELSE r.snapshot
    ||'{"leadershipScore":null,"submitted":null,"valid":null,"potentialScore":null,"potential360Pct":null,"potentialBasis":null,"computedPotential":null}'::jsonb
    ||CASE WHEN r.snapshot->>'potentialSource'='manager' THEN '{"potential":null,"potentialSource":null}'::jsonb ELSE '{}'::jsonb END END,
  CASE WHEN r.super THEN r.last_event ELSE 'updated' END,
  CASE WHEN r.super THEN r.recorded_at END,
  r.frozen_at
 FROM records r
 WHERE r.review_company IN (SELECT id FROM companies) AND r.employment_company IN (SELECT id FROM companies)
  AND r.review_id NOT IN (SELECT p.review_id FROM party p)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_rating_records(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_rating_records(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The read policy of 0611 stays; without the right it admits nobody.
REVOKE SELECT ON performance_assessment_rating_record FROM ai_hr_app;
--> statement-breakpoint
-- One transaction writes a result and a later one reads it. The rest of the rule is 0529's.
ALTER POLICY onehr_result_read ON performance_onehr_result USING(tenant_id=app.current_tenant_id() AND frozen_at IS DISTINCT FROM now() AND NOT EXISTS(SELECT 1 FROM employment e WHERE e.id=employment_id AND app.is_self_person(e.person_id)) AND (app.onehr_cycle_admin(cycle_id) OR app.onehr_manager(review_id)));
--> statement-breakpoint
CREATE FUNCTION app.onehr_freeze_result(wanted_review uuid,wanted_result jsonb)
RETURNS TABLE(id uuid,digest text) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
DECLARE target record;stored jsonb;
BEGIN
 IF jsonb_typeof(wanted_result) IS DISTINCT FROM 'object' OR wanted_result ? 'anonymousFeedback' THEN
  RAISE EXCEPTION 'The result must be an object without its feedback part' USING ERRCODE='invalid_parameter_value';
 END IF;
 IF wanted_review IS NULL OR NOT EXISTS(SELECT 1 FROM app.onehr_panel_admin_reviews(ARRAY[wanted_review])) THEN
  RAISE EXCEPTION 'Review is not available to this admin' USING ERRCODE='insufficient_privilege';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(wanted_review::text,0));
 SELECT o.tenant_id,o.review_id,o.cycle_id,o.employment_id,cfg.policy,c.status,r.closed_at INTO target FROM public.performance_onehr_review o
  JOIN public.performance_review r ON r.id=o.review_id AND r.tenant_id=o.tenant_id
  JOIN public.review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id
  JOIN public.performance_onehr_cycle cfg ON cfg.cycle_id=o.cycle_id AND cfg.tenant_id=o.tenant_id
  WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id();
 IF EXISTS(SELECT 1 FROM public.performance_onehr_result x WHERE x.review_id=wanted_review AND x.tenant_id=target.tenant_id) THEN
  RAISE EXCEPTION 'This review already has its frozen result' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 IF target.status IS NULL OR target.status NOT IN ('open','calibration') OR target.closed_at IS NOT NULL THEN
  RAISE EXCEPTION 'This review is closed' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 stored:=wanted_result||jsonb_build_object('anonymousFeedback',app.assessment_working_result(wanted_review)->'anonymousFeedback');
 RETURN QUERY INSERT INTO public.performance_onehr_result(tenant_id,review_id,cycle_id,employment_id,result,digest,performance_released_at,potential_released_at,talent_released_at,feedback_released_at)
  SELECT target.tenant_id,target.review_id,target.cycle_id,target.employment_id,stored,
   encode(sha256(convert_to(jsonb_build_object('reviewId',target.review_id,'policy',target.policy,'result',stored)::text,'UTF8')),'hex'),
   rel.performance_released_at,rel.potential_released_at,rel.talent_released_at,rel.feedback_released_at
  FROM (SELECT 1) one LEFT JOIN public.performance_assessment_release rel ON rel.review_id=target.review_id AND rel.tenant_id=target.tenant_id
  RETURNING performance_onehr_result.id,performance_onehr_result.digest;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_freeze_result(uuid,jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_freeze_result(uuid,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- No notification is made from these two events, so they get no processing receipt. The rest is 2504's.
CREATE OR REPLACE FUNCTION app.notification_event_processing_enqueue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.event_type IN ('onehr.feedback-submitted','onehr.feedback-declined') THEN RETURN NEW; END IF;
 INSERT INTO public.notification_event_processing(tenant_id,event_id,consumer,event_sequence)
 VALUES(NEW.tenant_id,NEW.id,'notifications',NEW.sequence);
 IF NEW.event_type='assessment.reminder-queued' THEN
  INSERT INTO public.notification_event_processing(tenant_id,event_id,consumer,event_sequence)
  VALUES(NEW.tenant_id,NEW.id,'assessment-reminders',NEW.sequence);
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
DELETE FROM public.notification_event_processing p USING public.domain_event e WHERE e.id=p.event_id AND e.tenant_id=p.tenant_id AND e.event_type IN ('onehr.feedback-submitted','onehr.feedback-declined');
