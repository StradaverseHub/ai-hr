-- The BG CEO's Talent Box lock: both axes of the group at the 'bgceo' tier, in one call, with one audit line.
-- Every check is app.onehr_ye_calib_lock's (seat, all-or-nothing list, released). An axis already locked on its
-- table is left as it is. The dates, an open Round 2, the ratio and the leader ability are the server action's checks.
CREATE FUNCTION app.onehr_ye_bg_tbox_lock(wanted_cycle integer, wanted_bg text, wanted_subjects integer[])
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE one_axis text; done integer := 0;
BEGIN
  FOREACH one_axis IN ARRAY ARRAY['pm', 'pot'] LOOP
    PERFORM app.onehr_ye_calib_check(wanted_cycle, one_axis, 'bgceo', wanted_bg, wanted_subjects);
    IF EXISTS (SELECT 1 FROM public.onehr_ye_calib_session s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle
      AND s.axis = one_axis AND s.tier = 'bgceo' AND s.scope_key = wanted_bg AND s.locked_at IS NOT NULL) THEN CONTINUE; END IF;
    PERFORM app.onehr_ye_calib_lock(wanted_cycle, one_axis, 'bgceo', wanted_bg, wanted_subjects);
    done := done + 1;
  END LOOP;
  IF done = 0 THEN RAISE EXCEPTION 'yearend: already locked' USING ERRCODE = '22023'; END IF;
  PERFORM app.onehr_ye_calib_log('talent_box_lock', concat('bgceo scope locked on both axes: ', wanted_bg), NULL);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_bg_tbox_lock(integer, text, integer[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_bg_tbox_lock(integer, text, integer[]) TO ai_hr_app;
