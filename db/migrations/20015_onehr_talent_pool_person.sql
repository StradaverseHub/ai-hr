-- One person's page in the talent pool (OneHR onehr_talent.py person_payload) and its line in the activity log. The door is
-- the talent pool list itself: app.onehr_talent_pool() holds the scope, the release and the Star rule, so a person outside
-- it gives null and no log line. Additive: two functions, no table. Rollback: drop both.

-- 1. The page's facts. Bands are not here: they come from the one released-band reader. The 360 leaves as principle names
-- only, and only for the rule a line manager reads by: closed, nothing reopened, the minimum met, a number grade and three
-- other people. No count, score or rater leaves. Nothing about an earlier year is read.
CREATE FUNCTION app.onehr_talent_pool_person(pool_cycle integer, wanted integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  who jsonb;
  p public.onehr_ye_person%ROWTYPE;
  pool_year integer;
  rv record;
  nx record;
  strong jsonb := '[]'; gaps jsonb := '[]'; lp_strong jsonb := '[]'; lp_gaps jsonb := '[]';
  three60 text := 'not_released';
  submitted integer; others integer;
  next_lines jsonb := '[]'; year_lines jsonb; kpis_final boolean := false;
  plan_state text := 'none'; plan_items jsonb := '[]'; plan_saved boolean := false; plan_typed boolean := false;
BEGIN
  SELECT x INTO who FROM jsonb_array_elements(app.onehr_talent_pool(pool_cycle)->'people') x WHERE (x->>'id')::integer = wanted;
  IF who IS NULL THEN RETURN NULL; END IF;
  SELECT y.* INTO p FROM public.onehr_ye_person y WHERE y.tenant_id = t AND y.id = wanted;
  SELECT c.year INTO pool_year FROM public.onehr_ye_cycle c WHERE c.tenant_id = t AND c.id = pool_cycle;

  -- That Year-End's review of theirs.
  SELECT r.*, o.policy INTO rv FROM public.performance_onehr_review r
    JOIN public.review_cycle c ON c.id = r.cycle_id AND c.tenant_id = t
    JOIN public.performance_onehr_cycle o ON o.cycle_id = r.cycle_id AND o.tenant_id = t
    WHERE r.tenant_id = t AND r.employment_id = p.employment_id AND c.status::text <> 'draft'
      AND o.policy->>'kind' = 'year_end' AND extract(year FROM c.period_end)::integer = pool_year
    ORDER BY c.period_end DESC, r.created_at DESC LIMIT 1;

  IF rv.review_id IS NOT NULL THEN
    -- Competencies of the current level, once their manager has reviewed them: the manager's answer, else their own.
    IF rv.competency_status = 'reviewed' THEN
      WITH line AS (
        SELECT coalesce(nullif(btrim(c.v->>'skillTitle'), ''), c.v->>'text') AS title, coalesce(c.v->>'manager', c.v->>'self') AS answer, c.n
        FROM jsonb_array_elements(rv.competencies) WITH ORDINALITY c(v, n) WHERE NOT coalesce((c.v->>'future')::boolean, false)
      ), named AS (
        SELECT line.title, min(line.n) AS n, bool_or(line.answer = 'no') AS gap FROM line WHERE line.answer IN ('yes', 'no') GROUP BY line.title
      )
      SELECT coalesce(jsonb_agg(named.title ORDER BY named.n) FILTER (WHERE NOT named.gap), '[]'), coalesce(jsonb_agg(named.title ORDER BY named.n) FILTER (WHERE named.gap), '[]')
        INTO strong, gaps FROM named;
    END IF;

    IF app.onehr_360_closed(rv.review_id) AND NOT EXISTS (SELECT 1 FROM public.performance_onehr_panel a WHERE a.tenant_id = t
        AND a.review_id = rv.review_id AND a.archived_at IS NULL AND a.submitted_at IS NULL AND a.reset_at IS NOT NULL) THEN
      SELECT count(*), count(DISTINCT e.person_id) FILTER (WHERE e.person_id IS DISTINCT FROM (SELECT u.person_id FROM public.app_user u
            WHERE u.tenant_id = t AND u.id = app.current_user_id())
          AND e.person_id IS DISTINCT FROM (SELECT s.person_id FROM public.employment s WHERE s.tenant_id = t AND s.id = rv.employment_id))
        INTO submitted, others
        FROM public.performance_onehr_panel a JOIN public.employment e ON e.id = a.peer_employment_id AND e.tenant_id = t
        WHERE a.tenant_id = t AND a.review_id = rv.review_id AND a.archived_at IS NULL AND a.submitted_at IS NOT NULL;
      IF submitted > 0 THEN three60 := 'too_few'; END IF;
      IF submitted >= app.onehr_360_minimum(rv.grade, rv.policy) AND others >= 3
          AND btrim(regexp_replace(coalesce(rv.grade, ''), '^\s*JG\s*', '', 'i')) ~ '^\d*$' THEN
        three60 := 'shown';
        -- Shares are compared as whole counts, never as a rounded percentage: strong from three quarters, mixed from two fifths.
        WITH answer AS (
          SELECT s.v->>'principle' AS principle, s.n, a.answers->>(s.v->>'id') AS said
          FROM jsonb_array_elements(rv.statements) WITH ORDINALITY s(v, n) CROSS JOIN public.performance_onehr_panel a
          WHERE a.tenant_id = t AND a.review_id = rv.review_id AND a.archived_at IS NULL AND a.submitted_at IS NOT NULL
        ), share AS (
          SELECT answer.principle, min(answer.n) AS n, count(*) FILTER (WHERE answer.said = 'yes') AS yes, count(*) AS total
          FROM answer WHERE answer.said IN ('yes', 'no') GROUP BY answer.principle
        ), word AS (
          SELECT share.*, CASE WHEN share.yes * 4 >= share.total * 3 THEN 'strong' WHEN share.yes * 5 >= share.total * 2 THEN 'mixed' ELSE 'developing' END AS word FROM share
        ), low AS (
          SELECT w.principle, w.n FROM word w WHERE w.word = 'developing'
          UNION ALL
          (SELECT w.principle, w.n FROM word w WHERE w.word = 'mixed' AND NOT EXISTS (SELECT 1 FROM word d WHERE d.word = 'developing')
            ORDER BY w.yes::numeric / w.total, w.n LIMIT 2)
        )
        SELECT coalesce((SELECT jsonb_agg(w.principle ORDER BY w.n) FROM word w WHERE w.word = 'strong'), '[]'),
          coalesce((SELECT jsonb_agg(l.principle ORDER BY l.n) FROM low l), '[]') INTO lp_strong, lp_gaps;
      END IF;
    END IF;
  END IF;

  -- That year's KPIs once the performance result is released to leaders. The approver's figure stands before their own. The
  -- review does not say which KPI was set as not relevant, so with one of those the lines stay away rather than mislead.
  IF rv.review_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.onehr_ye_leader_release l WHERE l.tenant_id = t
        AND l.cycle_id = pool_cycle AND l.subject_id = wanted AND l.kind = 'pm')
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_kpi_nr n WHERE n.tenant_id = t AND n.cycle_id = pool_cycle
        AND n.subject_id = wanted AND n.undone_at IS NULL) THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('title', k.v->>'title', 'weightBp', k.v->'weightBp', 'unit', coalesce(k.v->>'unit', ''),
        'target', CASE WHEN k.v#>>'{scoring,mechanism}' = 'A' THEN coalesce(k.v#>>'{scoring,target}', k.v#>>'{scoring,rates,2}')
          ELSE k.v#>>'{scoring,target}' END::numeric,
        'result', coalesce(k.v->>'approvedActual', k.v->>'actual')::numeric) ORDER BY k.n), '[]') INTO year_lines
      FROM jsonb_array_elements(rv.kpis) WITH ORDINALITY k(v, n) WHERE k.v->>'setting' = 'approved';
  END IF;

  -- The year after: the plan and the KPIs show only once final.
  SELECT r.review_id, r.cycle_id, r.kpis INTO nx FROM public.performance_onehr_review r
    JOIN public.review_cycle c ON c.id = r.cycle_id AND c.tenant_id = t
    JOIN public.performance_onehr_cycle o ON o.cycle_id = r.cycle_id AND o.tenant_id = t
    WHERE r.tenant_id = t AND r.employment_id = p.employment_id AND c.status::text <> 'draft'
      AND app.onehr_is_early_year(o.policy) AND extract(year FROM c.period_end)::integer = pool_year + 1
    ORDER BY c.period_end DESC, r.created_at DESC LIMIT 1;
  IF nx.review_id IS NOT NULL THEN
    kpis_final := jsonb_array_length(nx.kpis) > 0 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(nx.kpis) k WHERE k->>'setting' IS DISTINCT FROM 'approved');
    IF kpis_final THEN
      SELECT jsonb_agg(jsonb_build_object('title', k.v->>'title', 'weightBp', k.v->'weightBp', 'unit', coalesce(k.v->>'unit', ''),
          'target', CASE WHEN k.v#>>'{scoring,mechanism}' = 'A' THEN coalesce(k.v#>>'{scoring,target}', k.v#>>'{scoring,rates,2}')
            ELSE k.v#>>'{scoring,target}' END::numeric) ORDER BY k.n) INTO next_lines
        FROM jsonb_array_elements(nx.kpis) WITH ORDINALITY k(v, n);
    END IF;
    SELECT d.saved_at IS NOT NULL INTO plan_saved FROM public.performance_onehr_idp27_plan d
      WHERE d.tenant_id = t AND d.cycle_id = nx.cycle_id AND d.employment_id = p.employment_id;
    plan_saved := coalesce(plan_saved, false);
    plan_typed := EXISTS (SELECT 1 FROM public.performance_onehr_idp27_item i WHERE i.tenant_id = t AND i.cycle_id = nx.cycle_id AND i.employment_id = p.employment_id);
    plan_state := CASE WHEN plan_saved AND kpis_final THEN 'set' WHEN plan_saved OR plan_typed THEN 'draft' ELSE 'not_set' END;
    IF plan_state = 'set' THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('part', i.part, 'kind', i.kind, 'title', i.title, 'person', i.person_name, 'details', i.details,
          'from', i.from_on, 'to', i.to_on, 'frequency', i.frequency, 'metric', i.metric) ORDER BY i.part DESC, i.seq, i.id), '[]') INTO plan_items
        FROM public.performance_onehr_idp27_item i WHERE i.tenant_id = t AND i.cycle_id = nx.cycle_id AND i.employment_id = p.employment_id;
    END IF;
  END IF;

  RETURN who || jsonb_build_object('year', pool_year,
    'manager', (SELECT m.full_name FROM public.onehr_ye_person m WHERE m.tenant_id = t AND m.id = p.manager_id),
    'joinedOn', (SELECT e.hired_on FROM public.employment e WHERE e.tenant_id = t AND e.id = p.employment_id),
    'strengths', jsonb_build_object('competency', strong, 'principle', lp_strong),
    'gaps', jsonb_build_object('competency', gaps, 'principle', lp_gaps), 'three60', three60,
    'plan', jsonb_build_object('state', plan_state, 'items', plan_items),
    'nextKpis', jsonb_build_object('state', CASE WHEN kpis_final THEN 'final' WHEN nx.review_id IS NOT NULL THEN 'draft' ELSE 'none' END,
      'lines', next_lines),
    'yearKpis', year_lines);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_pool_person(integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_talent_pool_person(integer, integer) TO ai_hr_app;--> statement-breakpoint

-- 2. The log line, written after the page has its answer: who looked, at whom, and which part they opened. The words are
-- made here, so a caller can log only someone in their own pool. False when there is nothing to log. No reader is added.
CREATE FUNCTION app.onehr_talent_pool_log(pool_cycle integer, wanted integer, part text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  person_name text;
BEGIN
  IF part IS NOT NULL AND part NOT IN ('year', 'plan', 'kpis') THEN RAISE EXCEPTION 'onehr_talent_pool_part_unknown' USING ERRCODE = '22023'; END IF;
  SELECT x->>'name' INTO person_name FROM jsonb_array_elements(app.onehr_talent_pool(pool_cycle)->'people') x WHERE (x->>'id')::integer = wanted;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail, target_user_id)
    VALUES (app.current_tenant_id(), app.onehr_ye_me(), 'talent_pool_view', 'Talent pool: ' || person_name
      || CASE part WHEN 'year' THEN ', the year''s report' WHEN 'plan' THEN ', the 70-20-10' WHEN 'kpis' THEN ', the KPIs' ELSE '' END, wanted);
  RETURN true;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_talent_pool_log(integer, integer, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_talent_pool_log(integer, integer, text) TO ai_hr_app;
