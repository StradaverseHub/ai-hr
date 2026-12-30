-- A Grade H staff member's own page. They read and write through these functions only: the tables stay closed to them.
-- What the line manager wrote is returned once it is submitted. The nomination and the answers one by one never are.
ALTER TABLE public.onehr_gradeh_record ADD COLUMN staff_note text CHECK (char_length(staff_note) <= 5000);--> statement-breakpoint
CREATE TABLE public.onehr_gradeh_ack_self (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_by uuid NOT NULL REFERENCES public.app_user(id),
  PRIMARY KEY (tenant_id, cycle_id, employment_id),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_record (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_ack_self ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_ack_self FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_ack_self FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_ack_self TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_ack_self_read ON public.onehr_gradeh_ack_self FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND NOT app.onehr_own_employment(employment_id)
    AND ((SELECT app.onehr_ye_super())
      OR (SELECT COALESCE((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'gradeh.read', false))
      OR EXISTS (SELECT 1 FROM public.onehr_gradeh_person p WHERE p.tenant_id = onehr_gradeh_ack_self.tenant_id AND p.cycle_id = onehr_gradeh_ack_self.cycle_id
        AND p.employment_id = onehr_gradeh_ack_self.employment_id AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))));--> statement-breakpoint
-- Acknowledged once, either way.
CREATE POLICY onehr_gradeh_ack_in_person_once ON public.onehr_gradeh_ack_in_person AS RESTRICTIVE FOR INSERT
  WITH CHECK (NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_ack_self s WHERE s.tenant_id = onehr_gradeh_ack_in_person.tenant_id
    AND s.cycle_id = onehr_gradeh_ack_in_person.cycle_id AND s.employment_id = onehr_gradeh_ack_in_person.employment_id));--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_self_route(wanted_cycle uuid, wanted_employment uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.route FROM onehr_gradeh_person p
  WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle AND p.employment_id = wanted_employment
    AND app.onehr_own_employment(p.employment_id)
    AND EXISTS (SELECT 1 FROM review_cycle c WHERE c.tenant_id = p.tenant_id AND c.id = p.cycle_id AND c.status IN ('open', 'calibration'))
    AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_held h WHERE h.tenant_id = p.tenant_id AND h.cycle_id = p.cycle_id AND h.employment_id = p.employment_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_self_route(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_self_route(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_self(wanted_cycle uuid, wanted_employment uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'route', mine.route,
    'lines', CASE WHEN mine.route = 'A' THEN COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'kpiName', l.kpi_name, 'weight', l.weight, 'groupScale', l.group_scale, 'shared', l.bu_kpi_id IS NOT NULL,
        'buPct', l.bu_pct, 'buRating', l.bu_rating, 'targetText', l.target_text, 'multiple', l.multiple, 'staffPct', e.staff_pct)
        || CASE WHEN r.lm_submitted_at IS NULL THEN '{}'::jsonb
          ELSE jsonb_build_object('lmPct', e.lm_pct, 'lmRating', e.lm_rating, 'lmReason', e.lm_reason) END
        ORDER BY l.sort_order, l.kpi_name)
      FROM onehr_gradeh_kpi_line l LEFT JOIN onehr_gradeh_kpi_entry e ON e.tenant_id = l.tenant_id AND e.line_id = l.id
      WHERE l.tenant_id = app.current_tenant_id() AND l.cycle_id = wanted_cycle AND l.employment_id = wanted_employment), '[]'::jsonb) ELSE '[]'::jsonb END,
    'note', r.staff_note, 'sentAt', r.staff_submitted_at, 'submittedAt', r.lm_submitted_at,
    'result', CASE WHEN r.lm_submitted_at IS NULL THEN NULL ELSE jsonb_build_object(
      'perfValue', r.perf_value, 'perfRating', r.perf_rating, 'perfBand', r.perf_band, 'potBand', r.pot_band,
      'yes', (SELECT count(*) FROM onehr_gradeh_lp_answer a WHERE a.tenant_id = r.tenant_id AND a.cycle_id = r.cycle_id
        AND a.employment_id = r.employment_id AND a.answer = 'yes'),
      'ratings', CASE WHEN mine.route = 'B' THEN COALESCE((SELECT jsonb_object_agg(g.attr_key, g.rating) FROM onehr_gradeh_rating g
        WHERE g.tenant_id = r.tenant_id AND g.cycle_id = r.cycle_id AND g.employment_id = r.employment_id), '{}'::jsonb) ELSE '{}'::jsonb END,
      'achievements', r.b_achievements, 'strengths', r.b_strengths, 'development', r.b_development) END,
    'acknowledgedAt', (SELECT s.acknowledged_at FROM onehr_gradeh_ack_self s WHERE s.tenant_id = app.current_tenant_id()
      AND s.cycle_id = wanted_cycle AND s.employment_id = wanted_employment),
    'talkedOn', (SELECT i.talked_on FROM onehr_gradeh_ack_in_person i WHERE i.tenant_id = app.current_tenant_id()
      AND i.cycle_id = wanted_cycle AND i.employment_id = wanted_employment))
  FROM (SELECT app.onehr_gradeh_self_route(wanted_cycle, wanted_employment) AS route) mine
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment
  WHERE mine.route IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_self(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_self(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
-- wanted_lines is {line id: number or null}; a null clears that line, a line left out keeps what is stored. A null note
-- keeps the stored one. Anything refused raises, so nothing of the request is kept.
CREATE FUNCTION app.onehr_gradeh_self_save(wanted_cycle uuid, wanted_employment uuid, wanted_lines jsonb, wanted_note text, wanted_send boolean)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE tenant uuid := app.current_tenant_id(); who uuid := app.current_user_id(); rec onehr_gradeh_record;
BEGIN
  IF who IS NULL OR app.onehr_gradeh_self_route(wanted_cycle, wanted_employment) IS DISTINCT FROM 'A' THEN
    RAISE EXCEPTION 'Not found.';
  END IF;
  INSERT INTO onehr_gradeh_record (tenant_id, cycle_id, employment_id, updated_by) VALUES (tenant, wanted_cycle, wanted_employment, who)
    ON CONFLICT DO NOTHING;
  SELECT * INTO rec FROM onehr_gradeh_record r
    WHERE r.tenant_id = tenant AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment FOR UPDATE;
  IF rec.staff_submitted_at IS NOT NULL OR rec.lm_submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'You have already sent this. It can no longer be changed.';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(wanted_lines) w WHERE NOT EXISTS (SELECT 1 FROM onehr_gradeh_kpi_line l
      WHERE l.tenant_id = tenant AND l.cycle_id = wanted_cycle AND l.employment_id = wanted_employment AND l.id::text = w.key AND l.bu_kpi_id IS NULL)) THEN
    RAISE EXCEPTION 'Not found.';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(wanted_lines) w WHERE w.value IS NOT NULL AND w.value::numeric NOT BETWEEN 0 AND 500) THEN
    RAISE EXCEPTION 'An achievement is out of range.';
  END IF;
  INSERT INTO onehr_gradeh_kpi_entry AS e (tenant_id, cycle_id, employment_id, line_id, staff_pct, staff_at)
    SELECT tenant, wanted_cycle, wanted_employment, w.key::uuid, w.value::numeric, CASE WHEN w.value IS NULL THEN NULL ELSE now() END
    FROM jsonb_each_text(wanted_lines) w
    ON CONFLICT (tenant_id, line_id) DO UPDATE SET staff_pct = excluded.staff_pct, staff_at = excluded.staff_at;
  IF wanted_send AND (
    EXISTS (SELECT 1 FROM onehr_gradeh_kpi_line l LEFT JOIN onehr_gradeh_kpi_entry e ON e.tenant_id = l.tenant_id AND e.line_id = l.id
      WHERE l.tenant_id = tenant AND l.cycle_id = wanted_cycle AND l.employment_id = wanted_employment AND l.bu_kpi_id IS NULL AND e.staff_pct IS NULL)
    OR (SELECT sum(l.weight) FROM onehr_gradeh_kpi_line l
      WHERE l.tenant_id = tenant AND l.cycle_id = wanted_cycle AND l.employment_id = wanted_employment) IS DISTINCT FROM 100) THEN
    RAISE EXCEPTION 'Fill in every KPI first.';
  END IF;
  UPDATE onehr_gradeh_record r SET staff_note = CASE WHEN wanted_note IS NULL THEN r.staff_note ELSE NULLIF(wanted_note, '') END,
      staff_submitted_at = CASE WHEN wanted_send THEN now() END, updated_at = now(), updated_by = who
    WHERE r.tenant_id = tenant AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_self_save(uuid, uuid, jsonb, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_self_save(uuid, uuid, jsonb, text, boolean) TO ai_hr_app;--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_self_ack(wanted_cycle uuid, wanted_employment uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE tenant uuid := app.current_tenant_id(); who uuid := app.current_user_id();
BEGIN
  IF who IS NULL OR app.onehr_gradeh_self_route(wanted_cycle, wanted_employment) IS NULL THEN RAISE EXCEPTION 'Not found.'; END IF;
  PERFORM 1 FROM onehr_gradeh_record r WHERE r.tenant_id = tenant AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment
    AND r.lm_submitted_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM onehr_gradeh_ack_in_person i WHERE i.tenant_id = tenant AND i.cycle_id = wanted_cycle AND i.employment_id = wanted_employment) THEN
    RETURN false;
  END IF;
  INSERT INTO onehr_gradeh_ack_self (tenant_id, cycle_id, employment_id, acknowledged_by) VALUES (tenant, wanted_cycle, wanted_employment, who)
    ON CONFLICT DO NOTHING;
  RETURN FOUND;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_self_ack(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_self_ack(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
-- The page's fixed questions and answers are form words too: loaded, never kept in the code.
ALTER TABLE public.onehr_form_text DROP CONSTRAINT onehr_form_text_form_check;--> statement-breakpoint
ALTER TABLE public.onehr_form_text ADD CONSTRAINT onehr_form_text_form_check CHECK (form IN ('gradeh-appraisal', 'gradeh-scale', 'gradeh-help'));--> statement-breakpoint
CREATE POLICY onehr_form_text_help_read ON public.onehr_form_text FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND form = 'gradeh-help' AND (SELECT app.onehr_gradeh_form_reader()));
