SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- A closed result has one writer.
--   performance_onehr_result: app.onehr_freeze_result (12140) adds the row; the application role only reads it.
--   app.assessment_release_to_result: the four dates of release to the person follow performance_assessment_release into
--     the closed result, whoever writes the release. Leader dates stay on the release row only.
DROP POLICY onehr_result_insert ON performance_onehr_result;
--> statement-breakpoint
DROP POLICY onehr_result_update ON performance_onehr_result;
--> statement-breakpoint
REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON performance_onehr_result FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.assessment_release_to_result() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE public.performance_onehr_result r SET performance_released_at=NEW.performance_released_at,potential_released_at=NEW.potential_released_at,
  talent_released_at=NEW.talent_released_at,feedback_released_at=NEW.feedback_released_at
 WHERE r.review_id=NEW.review_id AND r.tenant_id=NEW.tenant_id
  AND (r.performance_released_at,r.potential_released_at,r.talent_released_at,r.feedback_released_at)
   IS DISTINCT FROM (NEW.performance_released_at,NEW.potential_released_at,NEW.talent_released_at,NEW.feedback_released_at);
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.assessment_release_to_result() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER assessment_release_to_result AFTER INSERT OR UPDATE ON performance_assessment_release
 FOR EACH ROW EXECUTE FUNCTION app.assessment_release_to_result();
