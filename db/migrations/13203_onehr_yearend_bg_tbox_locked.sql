-- Has the BG CEO's session been locked? Read by the box, after the same seat and scope check as every write.
CREATE FUNCTION app.onehr_ye_bg_tbox_locked(wanted_cycle integer, wanted_axis text, wanted_bg text, wanted_subjects integer[])
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM app.onehr_ye_calib_check(wanted_cycle, wanted_axis, 'bgceo', wanted_bg, wanted_subjects);
  RETURN EXISTS (SELECT 1 FROM public.onehr_ye_calib_session s WHERE s.tenant_id = app.current_tenant_id()
    AND s.cycle_id = wanted_cycle AND s.axis = wanted_axis AND s.tier = 'bgceo' AND s.scope_key = wanted_bg AND s.locked_at IS NOT NULL);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_bg_tbox_locked(integer, text, text, integer[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_bg_tbox_locked(integer, text, text, integer[]) TO ai_hr_app;
