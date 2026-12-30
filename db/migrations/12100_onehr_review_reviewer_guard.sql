-- Who a review belongs to and who reviews it are HR's to set: when the cycle opens, when someone joins the roster and
-- when HR reassigns the reviewer. These columns are guarded here; every other column passes as before. Owner
-- maintenance (no signed-in user, not the app role) is left alone.
CREATE OR REPLACE FUNCTION app.performance_review_people_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.reviewer_employment_id, NEW.employment_id, NEW.cycle_id, NEW.tenant_id)
     IS NOT DISTINCT FROM (OLD.reviewer_employment_id, OLD.employment_id, OLD.cycle_id, OLD.tenant_id) THEN RETURN NEW; END IF;
  IF app.current_user_id() IS NULL AND current_user <> 'ai_hr_app' THEN RETURN NEW; END IF;
  IF app.current_user_id() IS NULL
     OR NOT coalesce(app.can_admin_perfcomp_employment(NEW.employment_id), false)
     OR (TG_OP = 'UPDATE' AND NOT coalesce(app.can_admin_perfcomp_employment(OLD.employment_id), false)) THEN
    RAISE EXCEPTION 'Only HR can set who a review belongs to or who reviews it.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.performance_review_people_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER performance_review_people_guard
BEFORE INSERT OR UPDATE OF reviewer_employment_id, employment_id, cycle_id, tenant_id ON performance_review
FOR EACH ROW EXECUTE FUNCTION app.performance_review_people_guard();
