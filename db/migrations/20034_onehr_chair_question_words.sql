-- The log row of each of the Executive Chairman's questions keeps its first 200 characters, as OneHR's does (`ec_talent_ask`). The row is
-- an 'onehr' event, which only the super administrator reads (onehr_audit_event_read, 19044). Who may ask, the six a minute and the
-- order (counted before anything reads the words) are unchanged. The version without words (20031) stays for the build that calls it.
-- Additive: one function. Rollback: drop it.
CREATE FUNCTION app.onehr_chair_chat_ask(question text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF app.onehr_chair_talent_on() IS NOT TRUE OR btrim(COALESCE(question, '')) = '' THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('onehr_chair_chat:' || app.current_user_id()::text, 0));
  IF (SELECT count(*) FROM public.domain_event d WHERE d.tenant_id = app.current_tenant_id() AND d.actor_id = app.current_user_id()
      AND d.event_type = 'onehr.chair-talent-asked' AND d.occurred_at > clock_timestamp() - interval '60 seconds') >= 6 THEN RETURN false; END IF;
  INSERT INTO public.domain_event (tenant_id, aggregate_type, aggregate_id, event_type, actor_type, actor_id, payload)
  VALUES (app.current_tenant_id(), 'onehr', app.current_tenant_id(), 'onehr.chair-talent-asked', 'user', app.current_user_id(),
    jsonb_build_object('question', left(btrim(question), 200)));
  RETURN true;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_chat_ask(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chair_chat_ask(text) TO ai_hr_app;
