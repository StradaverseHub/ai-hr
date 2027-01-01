-- A 360 report below the minimum number of raters may be released when the releaser has answered the warning with
-- "Release anyway": a super administrator, in the same transaction, naming the review and the count seen (17408).
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_release_needs_result() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE answered integer; needed integer;
BEGIN
 IF NEW.feedback_released_at IS NULL OR TG_OP='UPDATE' AND NEW.feedback_released_at IS NOT DISTINCT FROM OLD.feedback_released_at
  AND NEW.review_id=OLD.review_id THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.performance_onehr_result r WHERE r.review_id=NEW.review_id AND r.tenant_id=NEW.tenant_id) THEN
  RAISE EXCEPTION 'Close this assessment before releasing its 360 report.' USING ERRCODE='check_violation';
 END IF;
 -- The same lock closing a result takes, so an answer cannot leave the panel between this count and the release.
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.review_id::text,0));
 SELECT app.onehr_360_minimum(r.grade,c.policy),(SELECT count(DISTINCT p.peer_employment_id) FROM public.performance_onehr_panel p
   WHERE p.review_id=r.review_id AND p.tenant_id=r.tenant_id AND p.submitted_at IS NOT NULL AND p.archived_at IS NULL)
  INTO needed,answered FROM public.performance_onehr_review r JOIN public.performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
  WHERE r.review_id=NEW.review_id AND r.tenant_id=NEW.tenant_id;
 IF needed IS NULL OR answered<needed AND NOT (
   current_setting('app.onehr_release_anyway',true) IS NOT DISTINCT FROM NEW.review_id::text||':'||answered::text
   AND app.onehr_report_release_admin(NEW.review_id)) THEN
  RAISE EXCEPTION 'Only % of % raters have submitted. Ask for more before releasing.',coalesce(answered,0),coalesce(needed,1) USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END $$;
