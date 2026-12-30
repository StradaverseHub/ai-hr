-- OneHR: the save of "where the feedback card is asked". The settings table stays read only to the application role; this
-- function writes the one key feedback_where, for the tenant-wide super admin only, and only while the stored value is still
-- the one the screen showed ('' for none). Answers 'saved', 'stale' or 'refused'.
-- Additive. Applies as the restricted owner. Carries no deployment authority.

CREATE FUNCTION app.onehr_feedback_where_save(wanted text, seen text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE stored text;
BEGIN
  IF NOT coalesce(app.onehr_super_panel_all(), false) OR jsonb_typeof(wanted::jsonb) IS DISTINCT FROM 'object' THEN
    RETURN 'refused';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('onehr.feedback_where:' || app.current_tenant_id()::text, 0));
  SELECT s.value INTO stored FROM public.onehr_ye_app_setting s
  WHERE s.tenant_id = app.current_tenant_id() AND s.key = 'feedback_where';
  IF coalesce(stored, '') IS DISTINCT FROM coalesce(seen, '') THEN
    RETURN 'stale';
  END IF;
  INSERT INTO public.onehr_ye_app_setting (tenant_id, key, value)
  VALUES (app.current_tenant_id(), 'feedback_where', wanted)
  ON CONFLICT (tenant_id, key) DO UPDATE SET value = excluded.value;
  RETURN 'saved';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_feedback_where_save(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_feedback_where_save(text, text) TO ai_hr_app;
