SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- A rater saves or declines their own feedback card.
--   app.onehr_panel_own_card: a direct save by the app role is for a card still in use, submits or declines it but not both,
--     and is dated by the database. The administrator's and manager's functions are untouched. No row changes.
-- The app role's update is held to the answers, the remarks and those two dates.
CREATE FUNCTION app.onehr_panel_own_card() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF current_user<>'ai_hr_app' OR NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
 IF OLD.archived_at IS NOT NULL THEN RAISE EXCEPTION 'This feedback card is no longer in use.' USING ERRCODE='check_violation'; END IF;
 IF NEW.archived_at IS NOT NULL THEN
  IF NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
   RAISE EXCEPTION 'Submit or decline this feedback, not both.' USING ERRCODE='check_violation';
  END IF;
  NEW.archived_at:=now();
 END IF;
 IF NEW.submitted_at IS NOT NULL AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN NEW.submitted_at:=now(); END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_panel_own_card() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER onehr_panel_own_card BEFORE UPDATE ON performance_onehr_panel
 FOR EACH ROW EXECUTE FUNCTION app.onehr_panel_own_card();
--> statement-breakpoint
REVOKE UPDATE ON performance_onehr_panel FROM ai_hr_app;
--> statement-breakpoint
GRANT UPDATE(answers,remark,principle_comments,submitted_at,archived_at) ON performance_onehr_panel TO ai_hr_app;
