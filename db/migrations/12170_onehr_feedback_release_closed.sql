SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- The 360 report is released from a closed result.
--   app.assessment_release_needs_result: a new or changed date of release of the 360 report needs a closed result for that
--     review. Withdrawal, the other parts and a date already stored are untouched. No row changes.
CREATE FUNCTION app.assessment_release_needs_result() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.feedback_released_at IS NULL OR TG_OP='UPDATE' AND NEW.feedback_released_at IS NOT DISTINCT FROM OLD.feedback_released_at
  AND NEW.review_id=OLD.review_id THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.performance_onehr_result r WHERE r.review_id=NEW.review_id AND r.tenant_id=NEW.tenant_id) THEN
  RAISE EXCEPTION 'Close this assessment before releasing its 360 report.' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.assessment_release_needs_result() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER assessment_release_needs_result BEFORE INSERT OR UPDATE ON performance_assessment_release
 FOR EACH ROW EXECUTE FUNCTION app.assessment_release_needs_result();
