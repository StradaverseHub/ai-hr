-- The BU CEO's and calibrator's Talent Box lock: both axes of the unit or group at the 'buceo' tier, in one call.
-- Every check is app.onehr_ye_calib_lock's (seat, all-or-nothing list, released, closed above). The locked sessions
-- are what close the department reviews below (app.onehr_ye_calib_closed, reason 'unit'). An axis already locked on
-- its table is left as it is. The curve, the dates and who must use the box are the server action's checks.
CREATE FUNCTION app.onehr_ye_tbox_lock(wanted_cycle integer, wanted_scope text, wanted_subjects integer[])
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE one_axis text; done integer := 0;
BEGIN
  FOREACH one_axis IN ARRAY ARRAY['pm', 'pot'] LOOP
    PERFORM app.onehr_ye_calib_check(wanted_cycle, one_axis, 'buceo', wanted_scope, wanted_subjects);
    IF EXISTS (SELECT 1 FROM public.onehr_ye_calib_session s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle
      AND s.axis = one_axis AND s.tier = 'buceo' AND s.scope_key = wanted_scope AND s.locked_at IS NOT NULL) THEN CONTINUE; END IF;
    PERFORM app.onehr_ye_calib_lock(wanted_cycle, one_axis, 'buceo', wanted_scope, wanted_subjects);
    done := done + 1;
  END LOOP;
  IF done = 0 THEN RAISE EXCEPTION 'yearend: already locked' USING ERRCODE = '22023'; END IF;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tbox_lock(integer, text, integer[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_tbox_lock(integer, text, integer[]) TO ai_hr_app;
