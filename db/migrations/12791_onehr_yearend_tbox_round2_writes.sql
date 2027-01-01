-- Talent Box Round 2, the database side. onehr_ye_tb_round (11010) stays read-only to the app login: these functions are
-- its only writers, super admin only. Rows are always named by business group AND unit, so one unit name in two groups
-- never meets. A round's state is derived (onehr_ye_tb_round_state), never stored. Who is calibrated together, the curve
-- keys and each person's Round 1 placement are worked out by the server's reader. OneHR has no "close": locking closes.
CREATE TABLE public.onehr_ye_tb_round1_mark (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  round_id integer NOT NULL,
  subject_id integer NOT NULL,
  perf_band text,
  pot_band text,
  category text,
  PRIMARY KEY (tenant_id, round_id, subject_id),
  FOREIGN KEY (tenant_id, round_id) REFERENCES public.onehr_ye_tb_round (tenant_id, id)
);--> statement-breakpoint
ALTER TABLE public.onehr_ye_tb_round1_mark ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_ye_tb_round1_mark FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_ye_tb_round1_mark TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_ye_tb_round1_mark_admin ON public.onehr_ye_tb_round1_mark
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
-- The shared refusals of the three writers; takes the tenant's round lock. Returns the remark, trimmed (null when none is asked).
CREATE FUNCTION app.onehr_ye_tb_round_check(wanted_period integer, wanted_bg text, wanted_companies text[], wanted_remark text, needs_remark boolean)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE own constant uuid := app.current_tenant_id(); note text := NULLIF(btrim(wanted_remark), '');
BEGIN
  IF own IS NULL OR app.current_user_id() IS NULL OR NOT COALESCE(app.onehr_ye_super(), false) THEN
    RAISE EXCEPTION 'yearend: only the super admin works Round 2' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.onehr_ye_cycle c WHERE c.tenant_id = own AND c.id = wanted_period) THEN
    RAISE EXCEPTION 'yearend: no such cycle' USING ERRCODE = '22023'; END IF;
  IF NULLIF(btrim(wanted_bg), '') IS NULL OR COALESCE(cardinality(wanted_companies), 0) NOT BETWEEN 1 AND 200
    OR EXISTS (SELECT 1 FROM unnest(wanted_companies) AS c WHERE NULLIF(btrim(c), '') IS NULL)
    OR (SELECT count(DISTINCT c) FROM unnest(wanted_companies) AS c) <> cardinality(wanted_companies) THEN
    RAISE EXCEPTION 'yearend: that is not a business unit' USING ERRCODE = '22023'; END IF;
  IF needs_remark AND note IS NULL THEN RAISE EXCEPTION 'yearend: a remark is required' USING ERRCODE = '22023'; END IF;
  IF cardinality(regexp_split_to_array(note, '\s+')) > 300 THEN
    RAISE EXCEPTION 'yearend: a remark is at most 300 words' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('onehr_ye_tb_round:' || own::text, 0));
  RETURN note;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tb_round_check(integer, text, text[], text, boolean) FROM PUBLIC;--> statement-breakpoint
-- A result, leader or talent release for anyone of these units, over the period and the cycle.
CREATE FUNCTION app.onehr_ye_tb_round_released(wanted_cycles integer[], wanted_bg text, wanted_companies text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.onehr_ye_person p
    JOIN (SELECT tenant_id, cycle_id, subject_id FROM public.onehr_ye_result_release
      UNION ALL SELECT tenant_id, cycle_id, subject_id FROM public.onehr_ye_leader_release
      UNION ALL SELECT tenant_id, cycle_id, subject_id FROM public.onehr_ye_talent_release) r
      ON r.tenant_id = p.tenant_id AND r.subject_id = p.id
    WHERE p.tenant_id = app.current_tenant_id() AND p.business_group = wanted_bg AND p.company = ANY(wanted_companies)
      AND r.cycle_id = ANY(wanted_cycles))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tb_round_released(integer[], text, text[]) FROM PUBLIC;--> statement-breakpoint
-- The actual PAT of a locked unit. The first save writes each unit's round row and its Round 1 record; a later one
-- changes only the actual figure and the curve after, while the round is not opened. marks: [{company, subject_id,
-- perf_band, pot_band, category}]. The PAT figure itself has its own writer.
CREATE FUNCTION app.onehr_ye_tb_round_actual(wanted_period integer, wanted_cycle integer, wanted_bg text, wanted_companies text[],
  wanted_pct double precision, forecast double precision, before_key text, after_key text, wanted_remark text, marks jsonb)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  own constant uuid := app.current_tenant_id(); note text; one text; rid integer;
  stamp constant text := to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS');
BEGIN
  note := app.onehr_ye_tb_round_check(wanted_period, wanted_bg, wanted_companies, wanted_remark, true);
  IF wanted_pct IS NULL OR NOT (wanted_pct > '-Infinity'::float8 AND wanted_pct < 'Infinity'::float8)
    OR NULLIF(before_key, '') IS NULL OR NULLIF(after_key, '') IS NULL THEN
    RAISE EXCEPTION 'yearend: the actual PAT must be a number' USING ERRCODE = '22023'; END IF;
  IF NOT app.onehr_ye_tb_round_locked(wanted_period, wanted_cycle, wanted_bg, wanted_companies) THEN
    RAISE EXCEPTION 'yearend: not locked on the Talent Box yet' USING ERRCODE = '22023'; END IF;
  IF app.onehr_ye_tb_round_released(ARRAY[wanted_period, wanted_cycle], wanted_bg, wanted_companies) THEN
    RAISE EXCEPTION 'yearend: results are released' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.onehr_ye_tb_round r WHERE r.tenant_id = own AND r.period_id = wanted_period
    AND r.business_group = wanted_bg AND r.company = ANY(wanted_companies) AND r.mode IS NOT NULL) THEN
    RAISE EXCEPTION 'yearend: Round 2 is already open' USING ERRCODE = '22023'; END IF;
  FOREACH one IN ARRAY wanted_companies LOOP
    IF NOT EXISTS (SELECT 1 FROM public.onehr_ye_tb_round r WHERE r.tenant_id = own AND r.period_id = wanted_period
      AND r.business_group = wanted_bg AND r.company = one) THEN
      SELECT COALESCE(max(r.id), 0) + 1 INTO rid FROM public.onehr_ye_tb_round r WHERE r.tenant_id = own;
      INSERT INTO public.onehr_ye_tb_round (tenant_id, id, period_id, cycle_id, business_group, company, forecast_pct, curve_before, r1_taken_at)
      VALUES (own, rid, wanted_period, wanted_cycle, wanted_bg, one, forecast, before_key, stamp);
      -- only people of that unit: a placement sent for anyone else is dropped
      INSERT INTO public.onehr_ye_tb_round1_mark (tenant_id, round_id, subject_id, perf_band, pot_band, category)
      SELECT own, rid, m.subject_id, m.perf_band, m.pot_band, m.category
      FROM jsonb_to_recordset(COALESCE(marks, '[]'::jsonb)) AS m(company text, subject_id integer, perf_band text, pot_band text, category text)
      JOIN public.onehr_ye_person p ON p.tenant_id = own AND p.id = m.subject_id AND p.business_group = wanted_bg AND p.company = one
      WHERE m.company = one
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
  UPDATE public.onehr_ye_tb_round r SET actual_pct = wanted_pct, curve_after = after_key, actual_set_at = stamp,
    actual_set_by = app.onehr_ye_me(), actual_remark = note
  WHERE r.tenant_id = own AND r.period_id = wanted_period AND r.business_group = wanted_bg AND r.company = ANY(wanted_companies);
  PERFORM app.onehr_ye_calib_log('tb_round_actual', wanted_bg || ' / ' || array_to_string(wanted_companies, ', ') || ': actual PAT '
    || wanted_pct::text || '; curve ' || before_key || ' -> ' || after_key || '. Remark: ' || note, NULL);
END $$;--> statement-breakpoint
-- Locked on the box: a unit lock for every unit, or both of the group's BG CEO sessions locked.
CREATE FUNCTION app.onehr_ye_tb_round_locked(wanted_period integer, wanted_cycle integer, wanted_bg text, wanted_companies text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM unnest(wanted_companies) AS c WHERE NOT EXISTS (
      SELECT 1 FROM public.onehr_ye_bu_lock l WHERE l.tenant_id = app.current_tenant_id() AND l.period_id = wanted_period
        AND l.business_group = wanted_bg AND l.company = c))
    OR (SELECT count(DISTINCT s.axis) FROM public.onehr_ye_calib_session s WHERE s.tenant_id = app.current_tenant_id()
        AND s.tier = 'bgceo' AND s.scope_key = wanted_bg AND s.locked_at IS NOT NULL
        AND s.cycle_id = CASE s.axis WHEN 'pm' THEN wanted_period ELSE wanted_cycle END) = 2
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tb_round_locked(integer, integer, text, text[]) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tb_round_actual(integer, integer, text, text[], double precision, double precision, text, text, text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_tb_round_actual(integer, integer, text, text[], double precision, double precision, text, text, text, jsonb) TO ai_hr_app;--> statement-breakpoint
-- Open. Only a waiting round (actual saved, curve changed, never opened). The units' own locks come off; where the whole
-- group was locked, its sessions open again and every other unit (and anyone with no unit, '') keeps a lock row.
CREATE FUNCTION app.onehr_ye_tb_round_open(wanted_period integer, wanted_bg text, wanted_companies text[], wanted_mode text,
  wanted_remark text, wanted_due text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  own constant uuid := app.current_tenant_id(); note text; cyc integer; fit integer; locked_by_id integer; cleared integer := 0;
  stamp constant text := to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS');
BEGIN
  note := app.onehr_ye_tb_round_check(wanted_period, wanted_bg, wanted_companies, wanted_remark, true);
  IF wanted_mode IS NULL OR wanted_mode NOT IN ('admin', 'bgceo') THEN
    RAISE EXCEPTION 'yearend: choose how Round 2 is done' USING ERRCODE = '22023'; END IF;
  IF wanted_mode = 'bgceo' AND (wanted_due IS NULL OR wanted_due <= stamp) THEN
    RAISE EXCEPTION 'yearend: the BG CEO needs a day to lock by' USING ERRCODE = '22023'; END IF;
  IF wanted_mode = 'bgceo' AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person p WHERE p.tenant_id = own AND p.bgceo_bg = wanted_bg
    AND NULLIF(p.left_at, '') IS NULL AND p.role IS DISTINCT FROM 'admin') THEN
    RAISE EXCEPTION 'yearend: nobody is in the BG CEO seat' USING ERRCODE = '22023'; END IF;
  SELECT count(*), min(r.cycle_id) INTO fit, cyc FROM public.onehr_ye_tb_round r WHERE r.tenant_id = own AND r.period_id = wanted_period
    AND r.business_group = wanted_bg AND r.company = ANY(wanted_companies) AND r.actual_set_at IS NOT NULL
    AND r.curve_before IS DISTINCT FROM r.curve_after AND r.mode IS NULL AND r.locked_at IS NULL;
  IF fit <> cardinality(wanted_companies) THEN
    RAISE EXCEPTION 'yearend: no Round 2 is waiting to be opened' USING ERRCODE = '22023'; END IF;
  IF app.onehr_ye_tb_round_released(ARRAY[wanted_period, cyc], wanted_bg, wanted_companies) THEN
    RAISE EXCEPTION 'yearend: results are released' USING ERRCODE = '22023'; END IF;
  IF NOT app.onehr_ye_tb_round_locked(wanted_period, cyc, wanted_bg, wanted_companies) THEN
    RAISE EXCEPTION 'yearend: not locked on the Talent Box' USING ERRCODE = '22023'; END IF;
  IF wanted_mode = 'bgceo' THEN
    IF EXISTS (SELECT 1 FROM public.onehr_ye_calib_session s WHERE s.tenant_id = own AND s.tier = 'bgceo' AND s.scope_key = wanted_bg
      AND s.locked_at IS NOT NULL AND s.cycle_id = CASE s.axis WHEN 'pm' THEN wanted_period ELSE cyc END) THEN
      SELECT s.locked_by INTO locked_by_id FROM public.onehr_ye_calib_session s WHERE s.tenant_id = own AND s.tier = 'bgceo'
        AND s.scope_key = wanted_bg AND s.locked_by IS NOT NULL
        AND s.cycle_id = CASE s.axis WHEN 'pm' THEN wanted_period ELSE cyc END ORDER BY s.axis LIMIT 1;
      INSERT INTO public.onehr_ye_bu_lock (tenant_id, period_id, cycle_id, business_group, company, locked_by)
      SELECT own, wanted_period, cyc, wanted_bg, u.company, COALESCE(locked_by_id, app.onehr_ye_me())
      FROM (SELECT DISTINCT COALESCE(p.company, '') AS company FROM public.onehr_ye_person p
        WHERE p.tenant_id = own AND p.business_group = wanted_bg) u
      WHERE u.company <> ALL(wanted_companies)
      ON CONFLICT (tenant_id, period_id, business_group, company) DO NOTHING;
      UPDATE public.onehr_ye_calib_session s SET locked_at = NULL, locked_by = NULL WHERE s.tenant_id = own AND s.tier = 'bgceo'
        AND s.scope_key = wanted_bg AND s.cycle_id = CASE s.axis WHEN 'pm' THEN wanted_period ELSE cyc END;
      cleared := 1;
    END IF;
    DELETE FROM public.onehr_ye_bu_lock l WHERE l.tenant_id = own AND (l.period_id = wanted_period OR l.cycle_id = wanted_period)
      AND l.business_group = wanted_bg AND l.company = ANY(wanted_companies);
  END IF;
  UPDATE public.onehr_ye_tb_round r SET mode = wanted_mode, opened_at = stamp, opened_by = app.onehr_ye_me(), remark = note,
    due_at = CASE WHEN wanted_mode = 'bgceo' THEN wanted_due END, cleared_bg_lock = cleared
  WHERE r.tenant_id = own AND r.period_id = wanted_period AND r.business_group = wanted_bg AND r.company = ANY(wanted_companies);
  PERFORM app.onehr_ye_calib_log('tb_round_open', wanted_bg || ' / ' || array_to_string(wanted_companies, ', ') || ': Round 2 opened ('
    || wanted_mode || ')' || CASE WHEN cleared = 1 THEN '; the whole group''s lock was lifted for it' ELSE '' END || '. Remark: ' || note, NULL);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tb_round_open(integer, text, text[], text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_tb_round_open(integer, text, text[], text, text, text) TO ai_hr_app;--> statement-breakpoint
-- Lock (closes the round). Marks the round locked and locks its units again. It does NOT pin bands, take the talent
-- snapshot or lock the whole group: OneHR's unit lock core, not ported, so the app login is not granted this yet.
CREATE FUNCTION app.onehr_ye_tb_round_lock(wanted_period integer, wanted_bg text, wanted_companies text[], wanted_remark text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  own constant uuid := app.current_tenant_id(); note text; fit integer;
  stamp constant text := to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS');
BEGIN
  note := app.onehr_ye_tb_round_check(wanted_period, wanted_bg, wanted_companies, wanted_remark, false);
  SELECT count(*) INTO fit FROM public.onehr_ye_tb_round r WHERE r.tenant_id = own AND r.period_id = wanted_period
    AND r.business_group = wanted_bg AND r.company = ANY(wanted_companies) AND r.mode IS NOT NULL AND r.locked_at IS NULL
    AND NOT (r.mode = 'bgceo' AND COALESCE(r.due_at, '') > stamp);
  IF fit <> cardinality(wanted_companies) THEN
    RAISE EXCEPTION 'yearend: no open Round 2 to lock here' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.onehr_ye_bu_lock (tenant_id, period_id, cycle_id, business_group, company, locked_by)
  SELECT own, r.period_id, r.cycle_id, r.business_group, r.company, app.onehr_ye_me() FROM public.onehr_ye_tb_round r
  WHERE r.tenant_id = own AND r.period_id = wanted_period AND r.business_group = wanted_bg AND r.company = ANY(wanted_companies)
  ON CONFLICT (tenant_id, period_id, business_group, company) DO NOTHING;
  UPDATE public.onehr_ye_tb_round r SET locked_at = stamp, locked_by = app.onehr_ye_me()
  WHERE r.tenant_id = own AND r.period_id = wanted_period AND r.business_group = wanted_bg AND r.company = ANY(wanted_companies);
  PERFORM app.onehr_ye_calib_log('tb_round_lock', wanted_bg || ' / ' || array_to_string(wanted_companies, ', ') || ': Round 2 locked'
    || COALESCE('. Remark: ' || note, ''), NULL);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_tb_round_lock(integer, text, text[], text) FROM PUBLIC;
