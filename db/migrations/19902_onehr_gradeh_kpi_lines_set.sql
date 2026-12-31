-- One person's Grade H KPI lines, as the super admin's import gives them; the tables still take no write from the application.

-- Who no import may change any more this cycle: sent by the person, submitted by the line manager, agreed, or released.
CREATE FUNCTION app.onehr_gradeh_kpi_closed(wanted_cycle uuid) RETURNS TABLE (employment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.employment_id FROM onehr_gradeh_person p
  WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle AND app.onehr_ye_super() IS TRUE AND (
    EXISTS (SELECT 1 FROM onehr_gradeh_record r WHERE r.tenant_id = p.tenant_id AND r.cycle_id = p.cycle_id AND r.employment_id = p.employment_id
      AND (r.staff_submitted_at IS NOT NULL OR r.lm_submitted_at IS NOT NULL))
    OR EXISTS (SELECT 1 FROM onehr_gradeh_hod_agree g WHERE g.tenant_id = p.tenant_id AND g.cycle_id = p.cycle_id AND g.employment_id = p.employment_id)
    OR app.onehr_gradeh_released(p.cycle_id, p.employment_id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_kpi_closed(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_kpi_closed(uuid) TO ai_hr_app;--> statement-breakpoint

-- `wanted_lines` is every line the person ends with, in order: name, weight, scale, target, multiple. The same lines (name, weight and
-- scale, in any order) only take the target and multiplier and keep every figure entered; anything else replaces the lines and clears the
-- figures. A line that follows a BU KPI keeps its link, result, target and multiplier. The person goes on the KPI route. `wanted_replace`
-- and `wanted_started` are what the preview said: if either no longer holds, nothing is written.
CREATE FUNCTION app.onehr_gradeh_kpi_lines_set(wanted_cycle uuid, wanted_employment uuid, wanted_lines jsonb, wanted_replace boolean, wanted_started boolean)
  RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); given jsonb; stored jsonb; links jsonb; same boolean; started boolean;
BEGIN
  IF t IS NULL OR app.onehr_ye_super() IS NOT TRUE THEN RAISE EXCEPTION 'Only the super admin imports Grade H KPI lines.'; END IF;
  PERFORM 1 FROM review_cycle r JOIN performance_onehr_cycle o ON o.cycle_id = r.id
    WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') AND o.policy ->> 'kind' = 'year_end' FOR SHARE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  PERFORM 1 FROM onehr_gradeh_person WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_employment FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not on the Grade H list.'; END IF;
  PERFORM 1 FROM onehr_gradeh_record WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_employment FOR UPDATE;
  PERFORM 1 FROM onehr_gradeh_kpi_line WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_employment FOR UPDATE;
  IF wanted_employment IN (SELECT c.employment_id FROM app.onehr_gradeh_kpi_closed(wanted_cycle) c) THEN
    RAISE EXCEPTION 'Their appraisal is already submitted or agreed.';
  END IF;

  IF jsonb_typeof(wanted_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(wanted_lines) = 0 THEN RAISE EXCEPTION 'There are no KPI lines.'; END IF;
  -- each line with its place and its key: the name with case and spacing folded
  SELECT jsonb_agg(l.value || jsonb_build_object('n', l.n, 'key', lower(regexp_replace(btrim(l.value ->> 'name'), '\s+', ' ', 'g'))) ORDER BY l.n)
    INTO given FROM jsonb_array_elements(wanted_lines) WITH ORDINALITY l(value, n);
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(given) g(key text, weight numeric, scale text, target text, multiple numeric)
      WHERE COALESCE(g.key, '') = '' OR COALESCE(g.scale, '') = '' OR g.weight IS NULL OR g.weight <= 0 OR g.weight > 100
        OR char_length(g.target) > 80 OR g.multiple NOT BETWEEN 0 AND 500 OR (g.scale = 'OTHER' AND g.multiple IS NOT NULL)) THEN
    RAISE EXCEPTION 'A KPI line is not complete or is out of range.';
  END IF;
  IF (SELECT count(*) <> count(DISTINCT g.key) OR count(DISTINCT g.scale) <> 1 FROM jsonb_to_recordset(given) g(key text, scale text)) THEN
    RAISE EXCEPTION 'Each KPI goes in once, and one person has one scale.';
  END IF;
  IF (SELECT abs(sum(g.weight) - 100) > 0.01 FROM jsonb_to_recordset(given) g(weight numeric)) THEN RAISE EXCEPTION 'The weights do not total 100%%.'; END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(l) || jsonb_build_object('key', lower(regexp_replace(btrim(l.kpi_name), '\s+', ' ', 'g')))), '[]'::jsonb)
    INTO stored FROM onehr_gradeh_kpi_line l WHERE l.tenant_id = t AND l.cycle_id = wanted_cycle AND l.employment_id = wanted_employment;
  SELECT COALESCE(jsonb_object_agg(s.value ->> 'key', s.value), '{}'::jsonb) INTO links
    FROM jsonb_array_elements(stored) s(value) WHERE s.value ->> 'bu_kpi_id' IS NOT NULL;
  IF EXISTS (SELECT 1 FROM jsonb_each(links) k LEFT JOIN jsonb_to_recordset(given) g(key text, scale text) ON g.key = k.key
      WHERE g.key IS NULL OR (g.scale = 'OTHER') <> (k.value ->> 'group_scale' = 'OTHER')) THEN
    RAISE EXCEPTION 'A line that follows a BU KPI is missing or changes its kind of scale.';
  END IF;
  same := (SELECT array_agg(ROW(g.key, round(g.weight, 2), g.scale)::text ORDER BY g.key) FROM jsonb_to_recordset(given) g(key text, weight numeric, scale text))
    IS NOT DISTINCT FROM
    (SELECT array_agg(ROW(s.key, round(s.weight, 2), s.group_scale)::text ORDER BY s.key) FROM jsonb_to_recordset(stored) s(key text, weight numeric, group_scale text));
  started := EXISTS (SELECT 1 FROM onehr_gradeh_kpi_entry e WHERE e.tenant_id = t AND e.cycle_id = wanted_cycle AND e.employment_id = wanted_employment
      AND (e.staff_pct IS NOT NULL OR e.lm_pct IS NOT NULL OR e.lm_rating IS NOT NULL))
    OR EXISTS (SELECT 1 FROM onehr_gradeh_rating r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment)
    OR EXISTS (SELECT 1 FROM onehr_gradeh_record r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment);
  IF wanted_replace IS DISTINCT FROM NOT same OR (NOT same AND wanted_started IS DISTINCT FROM started) THEN
    RAISE EXCEPTION 'Their lines or figures changed since the file was checked.';
  END IF;

  IF same THEN
    UPDATE onehr_gradeh_kpi_line l SET target_text = NULLIF(g.target, ''), multiple = g.multiple
      FROM jsonb_to_recordset(given) g(key text, target text, multiple numeric)
      WHERE l.tenant_id = t AND l.cycle_id = wanted_cycle AND l.employment_id = wanted_employment AND l.bu_kpi_id IS NULL
        AND lower(regexp_replace(btrim(l.kpi_name), '\s+', ' ', 'g')) = g.key;
  ELSE
    DELETE FROM onehr_gradeh_kpi_entry WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_employment;
    DELETE FROM onehr_gradeh_kpi_line WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_employment;
    INSERT INTO onehr_gradeh_kpi_line (tenant_id, cycle_id, employment_id, kpi_name, weight, group_scale, sort_order, bu_kpi_id, bu_pct, bu_rating, target_text, multiple)
      SELECT t, wanted_cycle, wanted_employment, btrim(g.name), g.weight, g.scale, g.n, k.bu_kpi_id, k.bu_pct, k.bu_rating,
        CASE WHEN k.bu_kpi_id IS NULL THEN NULLIF(g.target, '') ELSE k.target_text END, CASE WHEN k.bu_kpi_id IS NULL THEN g.multiple ELSE k.multiple END
      FROM jsonb_to_recordset(given) g(key text, n integer, name text, weight numeric, scale text, target text, multiple numeric)
      LEFT JOIN LATERAL jsonb_to_record(links -> g.key) k(bu_kpi_id uuid, bu_pct numeric, bu_rating integer, target_text text, multiple numeric) ON true;
  END IF;
  UPDATE onehr_gradeh_person SET route = 'A' WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_employment AND route <> 'A';
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_kpi_lines_set(uuid, uuid, jsonb, boolean, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_kpi_lines_set(uuid, uuid, jsonb, boolean, boolean) TO ai_hr_app;
