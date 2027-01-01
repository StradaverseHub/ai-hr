-- The Group Chief locks their call for named people, performance and potential together. The band kept is the Group Chief's own move,
-- else the one the server's reader worked out and passed in (p_rows: [{"id", "pm", "pot"}]). One transaction, one audit row.
CREATE FUNCTION app.onehr_ye_calib_group_lock_people(p_cycle integer, p_group text, p_rows jsonb)
RETURNS integer[] LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  own constant uuid := app.current_tenant_id();
  stamp constant text := to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS');
  ids integer[]; done integer[] := '{}'; who integer; ax text; sid integer; band text; passed text; kept text; label text; n integer;
BEGIN
  SELECT array_agg(DISTINCT (r->>'id')::integer) INTO ids FROM jsonb_array_elements(p_rows) r;
  -- the seat, the cycle and the membership, all or nothing
  PERFORM app.onehr_ye_calib_check(p_cycle, 'pm', 'group', p_group, ids);
  sid := app.onehr_ye_calib_open(p_cycle, 'pm', 'group', p_group);
  IF EXISTS (SELECT 1 FROM public.onehr_ye_calib_session s WHERE s.tenant_id = own AND s.axis = 'pm' AND s.id = sid AND s.locked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'yearend: this scope is locked' USING ERRCODE = '42501'; END IF;
  SELECT g.name INTO label FROM public.onehr_ye_pm_group g WHERE g.tenant_id = own AND g.id = p_group::integer;

  FOREACH who IN ARRAY ids LOOP
    IF app.onehr_ye_calib_is_self(who) THEN RAISE EXCEPTION 'yearend: nobody locks their own band' USING ERRCODE = '42501'; END IF;
    IF EXISTS (SELECT 1 FROM app.onehr_ye_calib_closed(p_cycle, 'pm', 'group', ARRAY[who]) c WHERE c.reason = 'released') THEN
      RAISE EXCEPTION 'yearend: closed above (released)' USING ERRCODE = '42501'; END IF;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.onehr_ye_group_lock l WHERE l.tenant_id = own AND l.axis = 'pm' AND l.cycle_id = p_cycle AND l.subject_id = who);
    FOREACH ax IN ARRAY ARRAY['pm', 'pot'] LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.onehr_ye_group_lock l WHERE l.tenant_id = own AND l.axis = ax AND l.cycle_id = p_cycle AND l.subject_id = who);
      sid := app.onehr_ye_calib_open(p_cycle, ax, 'group', p_group);
      CONTINUE WHEN ax = 'pot' AND EXISTS (SELECT 1 FROM public.onehr_ye_calib_session s
        WHERE s.tenant_id = own AND s.axis = ax AND s.id = sid AND s.locked_at IS NOT NULL);
      SELECT r->>ax INTO passed FROM jsonb_array_elements(p_rows) r WHERE (r->>'id')::integer = who LIMIT 1;
      kept := NULL;
      SELECT a.adjusted_band INTO kept FROM public.onehr_ye_calib_adjustment a
        WHERE a.tenant_id = own AND a.axis = ax AND a.session_id = sid AND a.subject_id = who;
      band := COALESCE(kept, passed);
      IF band IS NULL THEN
        IF ax = 'pm' THEN RAISE EXCEPTION 'yearend: no band to lock' USING ERRCODE = '22023'; END IF;
        CONTINUE;
      END IF;
      IF kept IS NULL THEN
        INSERT INTO public.onehr_ye_calib_adjustment (tenant_id, axis, id, session_id, subject_id, original_band, adjusted_band, seen_band,
          justification, adjusted_by, adjusted_by_user, adjusted_at)
        SELECT own, ax, COALESCE(max(a.id), 0) + 1, sid, who, band, band, band, 'Kept as it came in',
          app.onehr_ye_me(), app.current_user_id(), stamp
        FROM public.onehr_ye_calib_adjustment a WHERE a.tenant_id = own;
      END IF;
      INSERT INTO public.onehr_ye_group_lock (tenant_id, axis, id, cycle_id, group_id, subject_id, locked_by)
      SELECT own, ax, COALESCE(max(l.id), 0) + 1, p_cycle, p_group::integer, who, app.onehr_ye_me()
      FROM public.onehr_ye_group_lock l WHERE l.tenant_id = own;
    END LOOP;
    done := done || who;
  END LOOP;

  n := cardinality(done);
  IF n > 0 THEN
    PERFORM app.onehr_ye_calib_log('pm_group_lock',
      concat(label, ': locked ', n, CASE WHEN n = 1 THEN ' person''s call' ELSE ' people''s calls' END), NULL);
  END IF;
  RETURN done;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_group_lock_people(integer, text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_calib_group_lock_people(integer, text, jsonb) TO ai_hr_app;
