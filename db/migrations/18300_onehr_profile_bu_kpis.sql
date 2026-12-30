-- The BU KPI lines of an open review follow a change of unit, department or grade. The reader and the writer need the change
-- claimed in this transaction (17700), and the writer builds every line itself from the saved setup.

-- The setup is open in an Early Year, or before the Department Review starts. No start date = open.
CREATE FUNCTION app.onehr_profile_bu_open(p_cycle uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp SET timezone = 'UTC' AS $$
  SELECT EXISTS (SELECT 1 FROM public.review_cycle c JOIN public.performance_onehr_cycle o ON o.cycle_id = c.id AND o.tenant_id = c.tenant_id
    WHERE c.id = p_cycle AND c.tenant_id = app.current_tenant_id() AND c.status IN ('open', 'calibration')
      AND (coalesce(o.policy->>'kind', '') = 'early_year' OR coalesce(nullif(o.policy->'windows'->'pm_hod'->>'opensAt', '')::timestamptz > now(), true)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_bu_open(uuid) FROM PUBLIC;--> statement-breakpoint

-- Someone has acted on the line: a result (a draft included), a check-in, a moderation, or it is Group People's own. Every line
-- that was part of a submission counts; one the setup added after it is still a draft and does not.
CREATE FUNCTION app.onehr_profile_bu_acted(p_line jsonb, p_submitted boolean) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(p_line->>'locked', '') = 'true' OR coalesce(p_line->>'hrOwned', '') = 'true'
    OR coalesce(p_line->>'actual', '') <> '' OR coalesce(p_line->>'note', '') <> '' OR p_line->>'checkIn' IS NOT NULL
    OR coalesce(p_line->>'approvedActual', '') <> '' OR coalesce(p_line->>'moderationRemark', '') <> ''
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_line->'approvalChain') = 'array' THEN p_line->'approvalChain' ELSE '[]' END) a WHERE a->>'at' IS NOT NULL)
    OR (p_submitted AND coalesce(p_line->>'setting', '') <> 'draft')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_bu_acted(jsonb, boolean) FROM PUBLIC;--> statement-breakpoint

-- What the setup weighs for this person, in basis points. NULL = not theirs: another unit's, taken off, not covered, or no weight.
CREATE FUNCTION app.onehr_profile_bu_weight(p_review uuid, p_setup uuid) RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  s record; r record;
  dept text; g integer; held jsonb;
BEGIN
  SELECT * INTO s FROM public.performance_onehr_bu_kpi x WHERE x.tenant_id = t AND x.id = p_setup AND x.taken_off_at IS NULL;
  SELECT x.*, e.employee_code AS code, e.company_id AS now_company INTO r FROM public.performance_onehr_review x
    JOIN public.employment e ON e.id = x.employment_id AND e.tenant_id = t WHERE x.tenant_id = t AND x.review_id = p_review;
  IF s.id IS NULL OR r.review_id IS NULL OR s.cycle_id <> r.cycle_id OR s.company_id <> r.company_id OR r.company_id <> r.now_company
    OR NOT app.assessment_review_participates(p_review) THEN RETURN NULL; END IF;
  g := CASE WHEN btrim(coalesce(r.grade, '')) ~ '^[0-9]{1,4}(\.[0-9]+)?$' THEN trunc(btrim(r.grade)::numeric) END;
  SELECT k INTO held FROM jsonb_array_elements(r.kpis) WITH ORDINALITY q(k, i)
    WHERE k->>'buKpiId' = s.id::text OR lower(btrim(k->>'title')) = lower(btrim(s.name)) ORDER BY (k->>'buKpiId' IS NOT DISTINCT FROM s.id::text) DESC, i LIMIT 1;
  IF s.carriers = 'departments' THEN
    SELECT btrim(d.name) INTO dept FROM public.assignment a JOIN public.department d ON d.id = a.department_id AND d.tenant_id = t
      WHERE a.tenant_id = t AND a.employment_id = r.employment_id AND a.superseded_at IS NULL
        AND a.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (a.valid_to IS NULL OR a.valid_to >= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      ORDER BY a.valid_from DESC LIMIT 1;
    IF NOT coalesce(s.carriers_config->'departments' ? coalesce(dept, ''), false) THEN RETURN NULL; END IF;
  ELSIF s.carriers = 'grade' THEN
    IF g IS NULL OR g < coalesce((s.carriers_config->>'min')::numeric, g) OR g > coalesce((s.carriers_config->>'max')::numeric, g) THEN RETURN NULL; END IF;
  ELSIF s.carriers IN ('pick', 'holders') THEN -- the people it was saved for, or a line that already follows it
    IF NOT coalesce(s.carriers_config->'people' ? r.code, false) AND held->>'buKpiId' IS DISTINCT FROM s.id::text THEN RETURN NULL; END IF;
  END IF;
  RETURN CASE s.weight_mode
    WHEN 'own' THEN coalesce((held->>'weightBp')::integer, s.weight_bp)
    WHEN 'grade' THEN (SELECT (b->>'weightBp')::integer FROM jsonb_array_elements(s.weight_bands) WITH ORDINALITY q(b, i)
      WHERE g >= coalesce((b->>'min')::numeric, g) AND g <= coalesce((b->>'max')::numeric, g) ORDER BY i LIMIT 1)
    ELSE s.weight_bp END;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_bu_weight(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Read: the open reviews standing in the person's unit, their lines without a single answer, and the setups that matter to them:
-- their unit's, and any other unit's a line still follows. `weightBp` null = not theirs.
CREATE FUNCTION app.onehr_profile_bu_lines(p_employment uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
BEGIN
  PERFORM app.onehr_profile_followed(p_employment);
  PERFORM app.onehr_profile_unit_locks(p_employment);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'reviewId', r.review_id, 'companyId', r.company_id, 'open', app.onehr_profile_bu_open(r.cycle_id), 'submitted', r.results_submitted_at IS NOT NULL,
    'released', EXISTS (SELECT 1 FROM public.performance_onehr_result f WHERE f.tenant_id = t AND f.review_id = r.review_id),
    'lines', (SELECT coalesce(jsonb_agg((k - 'checkIn') || '{"actual":null,"note":"","approvedActual":null,"moderationRemark":"","approvalChain":[],"settingApprovals":[],"settingRemark":"","locked":false}' ORDER BY i), '[]')
      FROM jsonb_array_elements(r.kpis) WITH ORDINALITY q(k, i)),
    'acted', (SELECT coalesce(jsonb_agg(k->>'id'), '[]') FROM jsonb_array_elements(r.kpis) k WHERE app.onehr_profile_bu_acted(k, r.results_submitted_at IS NOT NULL)),
    'setups', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'companyId', s.company_id, 'libraryId', s.library_id, 'name', s.name, 'category', s.category,
        'unit', s.unit_of_measure, 'scoring', s.scoring, 'ready', coalesce(app.assessment_scoring_ready(s.scoring) AND app.assessment_scale_valid(s.scoring), false),
        'weightBp', app.onehr_profile_bu_weight(r.review_id, s.id)) ORDER BY s.name, s.id), '[]')
      FROM public.performance_onehr_bu_kpi s WHERE s.tenant_id = t AND s.cycle_id = r.cycle_id AND s.taken_off_at IS NULL
        AND (s.company_id = r.company_id OR EXISTS (SELECT 1 FROM jsonb_array_elements(r.kpis) k WHERE k->>'buKpiId' = s.id::text)))
    ) ORDER BY r.review_id), '[]')
  FROM public.performance_onehr_review r
  JOIN public.employment e ON e.id = r.employment_id AND e.tenant_id = t AND e.company_id = r.company_id
  JOIN public.review_cycle c ON c.id = r.cycle_id AND c.tenant_id = t AND c.status IN ('open', 'calibration')
  JOIN public.performance_review pr ON pr.id = r.review_id AND pr.tenant_id = t AND pr.closed_at IS NULL
  WHERE r.tenant_id = t AND r.employment_id = p_employment);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_bu_lines(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_bu_lines(uuid) TO ai_hr_app;--> statement-breakpoint

-- Write one line. The caller says which line and setup and what should happen; the database works out the rest and refuses anything
-- the rules do not give. NULL = the scorecard would hold one title twice, so nothing changed.
CREATE FUNCTION app.onehr_profile_bu_write(p_employment uuid, p_review uuid, p_what text, p_setup uuid, p_line uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  r record; s record;
  line jsonb; following jsonb; lines jsonb; made jsonb;
  weight integer;
  linked boolean;
BEGIN
  PERFORM app.onehr_profile_followed(p_employment);
  PERFORM app.onehr_profile_unit_locks(p_employment);
  SELECT x.* INTO r FROM public.performance_onehr_review x JOIN public.employment e ON e.id = x.employment_id AND e.tenant_id = t AND e.company_id = x.company_id
    WHERE x.tenant_id = t AND x.review_id = p_review AND x.employment_id = p_employment FOR UPDATE OF x;
  SELECT * INTO s FROM public.performance_onehr_bu_kpi x WHERE x.tenant_id = t AND x.id = p_setup AND x.taken_off_at IS NULL;
  IF r.review_id IS NULL OR s.id IS NULL OR s.cycle_id <> r.cycle_id OR NOT app.onehr_profile_bu_open(r.cycle_id)
    OR NOT EXISTS (SELECT 1 FROM public.performance_review pr WHERE pr.tenant_id = t AND pr.id = p_review AND pr.closed_at IS NULL)
    OR EXISTS (SELECT 1 FROM public.performance_onehr_result f WHERE f.tenant_id = t AND f.review_id = p_review)
  THEN RAISE EXCEPTION 'onehr_profile_bu_closed' USING ERRCODE = '42501'; END IF;
  weight := app.onehr_profile_bu_weight(p_review, p_setup);
  SELECT k INTO line FROM jsonb_array_elements(r.kpis) k WHERE k->>'id' = p_line::text LIMIT 1;
  SELECT k INTO following FROM jsonb_array_elements(r.kpis) k WHERE k->>'buKpiId' = p_setup::text LIMIT 1;
  linked := coalesce(line->>'buKpiId' = p_setup::text, false);
  IF line IS NOT NULL AND app.onehr_profile_bu_acted(line, r.results_submitted_at IS NOT NULL) THEN RAISE EXCEPTION 'onehr_profile_bu_acted_on' USING ERRCODE = '42501'; END IF;

  IF p_what IN ('removed', 'returned') THEN
    IF NOT linked OR weight IS NOT NULL OR (p_what = 'removed') <> coalesce(line->'buPrev'->>'added' = 'true', false) THEN RAISE EXCEPTION 'onehr_profile_bu_not_due' USING ERRCODE = '42501'; END IF;
    IF p_what = 'returned' THEN
      made := (line || (CASE WHEN jsonb_typeof(line->'buPrev') = 'object' THEN line->'buPrev' ELSE '{}' END)) - 'added' - 'buKpiId' - 'buPrev';
    END IF;
  ELSIF p_what IN ('added', 'updated') THEN
    IF weight IS NULL OR NOT coalesce(app.assessment_scoring_ready(s.scoring) AND app.assessment_scale_valid(s.scoring), false)
      OR (p_what = 'added') <> (line IS NULL) OR p_line IS NULL OR (following IS NOT NULL AND NOT linked)
      OR (p_what = 'updated' AND NOT linked AND lower(btrim(line->>'title')) <> lower(btrim(s.name)))
    THEN RAISE EXCEPTION 'onehr_profile_bu_not_due' USING ERRCODE = '42501'; END IF;
    made := jsonb_build_object('title', s.name, 'category', s.category, 'description', '', 'weightBp', weight, 'unit', s.unit_of_measure,
      'scoring', s.scoring, 'libraryId', s.library_id, 'buKpiId', s.id);
    IF p_what = 'added' THEN
      made := jsonb_build_object('id', p_line, 'buPrev', '{"added":true}'::jsonb, 'moderatorEmploymentId', NULL, 'approvalChain', '[]'::jsonb, 'setting', 'draft',
        'settingApprovals', '[]'::jsonb, 'settingRemark', '', 'actual', NULL, 'note', '', 'approvedActual', NULL, 'moderationRemark', '', 'locked', false) || made;
    ELSE
      made := line || made || jsonb_build_object('buPrev', CASE WHEN linked AND line->>'buPrev' IS NOT NULL THEN line->'buPrev' ELSE
        jsonb_build_object('title', line->'title', 'weightBp', line->'weightBp', 'unit', line->'unit', 'category', coalesce(line->>'category', ''),
          'description', line->'description', 'libraryId', line->'libraryId', 'scoring', line->'scoring') END);
    END IF;
  ELSE RAISE EXCEPTION 'onehr_profile_bu_not_due' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(v ORDER BY i), '[]') INTO lines FROM (
    SELECT CASE WHEN k->>'id' = p_line::text THEN made ELSE k END AS v, i FROM jsonb_array_elements(r.kpis) WITH ORDINALITY q(k, i)
    UNION ALL SELECT made, 100000 WHERE p_what = 'added') n WHERE v IS NOT NULL;
  IF (SELECT count(*) <> count(DISTINCT lower(btrim(k->>'title'))) FROM jsonb_array_elements(lines) k) AND p_what <> 'removed' THEN RETURN NULL; END IF;
  UPDATE public.performance_onehr_review SET kpis = lines, revision = revision + 1 WHERE tenant_id = t AND review_id = p_review;
  RETURN jsonb_build_object('before', line, 'after', made, 'totalBp', (SELECT coalesce(sum((k->>'weightBp')::integer), 0) FROM jsonb_array_elements(lines) k));
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_profile_bu_write(uuid, uuid, text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_profile_bu_write(uuid, uuid, text, uuid, uuid) TO ai_hr_app;
