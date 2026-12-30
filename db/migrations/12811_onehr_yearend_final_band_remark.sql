-- The final band remark takes OneHR's limits: whitespace collapsed, 1000 characters (`_super_band_remark`) and 300 words (the person route).
CREATE OR REPLACE FUNCTION app.onehr_ye_calib_final(wanted_cycle integer, wanted_axis text, wanted_subject integer, new_band text, came_in text,
  came_from text, remark text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  own constant uuid := app.current_tenant_id();
  sid integer; was public.onehr_ye_calib_adjustment%ROWTYPE; had boolean; note text := NULLIF(btrim(regexp_replace(remark, '\s+', ' ', 'g')), '');
  stamp constant text := to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'); first_band text; person_name text;
BEGIN
  IF app.current_user_id() IS NULL OR own IS NULL OR NOT app.onehr_ye_super() THEN
    RAISE EXCEPTION 'yearend: only the super admin decides a final band' USING ERRCODE = '42501'; END IF;
  IF wanted_axis IS NULL OR wanted_axis NOT IN ('pm', 'pot') THEN RAISE EXCEPTION 'yearend: no such axis' USING ERRCODE = '22023'; END IF;
  SELECT p.full_name INTO person_name FROM public.onehr_ye_person p WHERE p.tenant_id = own AND p.id = wanted_subject;
  IF NOT FOUND THEN RAISE EXCEPTION 'yearend: no such person' USING ERRCODE = '22023'; END IF;
  IF app.onehr_ye_calib_is_self(wanted_subject) THEN RAISE EXCEPTION 'yearend: nobody moves their own band' USING ERRCODE = '42501'; END IF;
  IF new_band IS NULL OR NOT (CASE wanted_axis WHEN 'pot' THEN new_band IN ('High', 'Mid', 'Low')
    ELSE new_band IN ('UA', 'BE', 'ME', 'AE', 'OU')
      OR EXISTS (SELECT 1 FROM public.onehr_ye_cycle_band b WHERE b.tenant_id = own AND b.cycle_id = wanted_cycle AND b.label = new_band)
      OR EXISTS (SELECT 1 FROM public.onehr_ye_rating_band b WHERE b.tenant_id = own AND b.label = new_band) END) THEN
    RAISE EXCEPTION 'yearend: no such band' USING ERRCODE = '22023'; END IF;
  -- refused, never trimmed
  IF note IS NULL THEN RAISE EXCEPTION 'yearend: a super admin''s band change needs a remark' USING ERRCODE = '22023'; END IF;
  IF char_length(note) > 1000 OR cardinality(regexp_split_to_array(note, '\s+')) > 300 THEN
    RAISE EXCEPTION 'yearend: the remark is too long' USING ERRCODE = '22023'; END IF;
  sid := app.onehr_ye_calib_open(wanted_cycle, wanted_axis, 'super', '*');
  SELECT * INTO was FROM public.onehr_ye_calib_adjustment a WHERE a.tenant_id = own AND a.axis = wanted_axis AND a.session_id = sid
    AND a.subject_id = wanted_subject FOR UPDATE;
  had := FOUND;
  first_band := COALESCE(NULLIF(CASE WHEN had THEN was.original_band END, ''), came_in, '');
  IF had THEN
    UPDATE public.onehr_ye_calib_adjustment a SET adjusted_band = new_band, original_band = first_band, seen_band = COALESCE(came_in, ''),
      justification = note, adjusted_by = app.onehr_ye_me(), adjusted_by_user = app.current_user_id(), adjusted_at = stamp
    WHERE a.tenant_id = own AND a.axis = wanted_axis AND a.session_id = sid AND a.subject_id = wanted_subject;
  ELSE
    INSERT INTO public.onehr_ye_calib_adjustment (tenant_id, axis, id, session_id, subject_id, original_band, adjusted_band, seen_band, justification,
      adjusted_by, adjusted_by_user, adjusted_at)
    SELECT own, wanted_axis, COALESCE(max(a.id), 0) + 1, sid, wanted_subject, first_band, new_band, COALESCE(came_in, ''), note,
      app.onehr_ye_me(), app.current_user_id(), stamp
    FROM public.onehr_ye_calib_adjustment a WHERE a.tenant_id = own;
  END IF;
  PERFORM app.onehr_ye_calib_log(CASE wanted_axis WHEN 'pm' THEN 'pm_calibration_override' ELSE 'calibration_override' END,
    CASE wanted_axis
      WHEN 'pm' THEN concat(person_name, ': ', first_band, ' -> ', new_band, ' (super override of ', came_from, ' band) — ', note)
      ELSE concat(person_name, ': potential ', COALESCE(NULLIF(first_band, ''), 'no band'), ' -> ', new_band, ' (super, over the ', came_from,
        ' band) — ', note) END,
    wanted_subject);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_final(integer, text, integer, text, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_calib_final(integer, text, integer, text, text, text, text) TO ai_hr_app;--> statement-breakpoint
-- The final band is taken off: the person goes back to the calibrated band. A remark always.
CREATE OR REPLACE FUNCTION app.onehr_ye_calib_final_clear(wanted_cycle integer, wanted_axis text, wanted_subject integer, remark text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE own constant uuid := app.current_tenant_id(); note text := NULLIF(btrim(regexp_replace(remark, '\s+', ' ', 'g')), ''); person_name text;
BEGIN
  IF app.current_user_id() IS NULL OR own IS NULL OR NOT app.onehr_ye_super() THEN
    RAISE EXCEPTION 'yearend: only the super admin clears a final band' USING ERRCODE = '42501'; END IF;
  IF wanted_axis IS NULL OR wanted_axis NOT IN ('pm', 'pot') THEN RAISE EXCEPTION 'yearend: no such axis' USING ERRCODE = '22023'; END IF;
  SELECT p.full_name INTO person_name FROM public.onehr_ye_person p WHERE p.tenant_id = own AND p.id = wanted_subject;
  IF NOT FOUND THEN RAISE EXCEPTION 'yearend: no such person' USING ERRCODE = '22023'; END IF;
  IF app.onehr_ye_calib_is_self(wanted_subject) THEN RAISE EXCEPTION 'yearend: nobody moves their own band' USING ERRCODE = '42501'; END IF;
  IF note IS NULL THEN RAISE EXCEPTION 'yearend: a super admin''s band change needs a remark' USING ERRCODE = '22023'; END IF;
  IF char_length(note) > 1000 OR cardinality(regexp_split_to_array(note, '\s+')) > 300 THEN
    RAISE EXCEPTION 'yearend: the remark is too long' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('onehr_ye_calib:' || own::text, 0));
  DELETE FROM public.onehr_ye_calib_adjustment a USING public.onehr_ye_calib_session s
    WHERE a.tenant_id = own AND s.tenant_id = own AND a.axis = wanted_axis AND s.axis = wanted_axis AND a.session_id = s.id
      AND s.cycle_id = wanted_cycle AND s.tier = 'super' AND s.scope_key = '*' AND a.subject_id = wanted_subject;
  PERFORM app.onehr_ye_calib_log('pm_calibration_override_clear',
    concat(person_name, ': final band cleared, back to the cascade (remark: ', note, ')'), wanted_subject);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_calib_final_clear(integer, text, integer, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_calib_final_clear(integer, text, integer, text) TO ai_hr_app;
