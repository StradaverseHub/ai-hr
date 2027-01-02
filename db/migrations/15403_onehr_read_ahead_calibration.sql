-- OneHR AI readings worked out ahead: the calibration reading, one for each calibrator's seat. Queued by hand only for now.
-- Its job always names the seat and the calibration session; the line managers' jobs never name one.
ALTER TABLE public.onehr_read_ahead_job
 ADD CONSTRAINT onehr_read_ahead_job_kind_seat CHECK ((kind = 'pm_calib') = (seat IS NOT NULL));--> statement-breakpoint

-- Holds one person's review row for the rest of the transaction. Called by the function below only.
CREATE FUNCTION app.onehr_read_ahead_hold_review(wanted_review uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
 SET search_path=public,pg_temp AS $$
DECLARE keep text[]:=app.onehr_read_ahead_scope(NULL); held boolean;
BEGIN
 PERFORM 1 FROM performance_onehr_review WHERE review_id=wanted_review AND tenant_id=app.current_tenant_id() FOR UPDATE;
 held:=FOUND;
 PERFORM app.onehr_read_ahead_scope(keep);
 RETURN held;
END $$;--> statement-breakpoint

-- The signed-in reader's turn, held until the transaction ends: the session first, then the person, in the order a calibrator's own
-- save takes them. It is asked before anything is held, and again after, when a change that was under way has landed.
CREATE FUNCTION app.onehr_read_ahead_hold_my_turn(wanted_session uuid, wanted_review uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
 SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT app.onehr_read_ahead_my_turn(wanted_session,wanted_review) THEN RETURN false; END IF;
 PERFORM 1 FROM performance_onehr_calibration WHERE id=wanted_session AND tenant_id=app.current_tenant_id() FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(wanted_review::text,0));
 IF NOT app.onehr_read_ahead_hold_review(wanted_review) THEN RETURN false; END IF;
 RETURN app.onehr_read_ahead_my_turn(wanted_session,wanted_review);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_read_ahead_hold_review(uuid),app.onehr_read_ahead_hold_my_turn(uuid,uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_read_ahead_hold_my_turn(uuid,uuid) TO ai_hr_app;
