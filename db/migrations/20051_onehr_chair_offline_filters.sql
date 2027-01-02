-- The Executive Chairman's Talent Box: the people Group People rated offline, in its cells and counts (OneHR
-- `_chair_offline_people`), and the filter line over it (`_chair_box_payload`, `calib_chain`); and the facts of his Year-End
-- steps (`_chair_dash`). Who may ask is the rule of app.onehr_ye_chair_read: the holder of the seat, signed in as himself.

-- The bands of an offline Year-End result. Owner only: a login reads them through the function below. No row: not placed.
CREATE TABLE public.onehr_ye_offline_band (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  offline_id integer NOT NULL,
  perf_band text NOT NULL CHECK (perf_band IN ('UA', 'BE', 'ME', 'AE', 'OU')),
  pot_band text NOT NULL CHECK (pot_band IN ('High', 'Mid', 'Low')),
  talent_label text, -- the talent status as Group People recorded it
  PRIMARY KEY (tenant_id, offline_id),
  FOREIGN KEY (tenant_id, offline_id) REFERENCES public.onehr_ye_offline_result(tenant_id, id)
);--> statement-breakpoint
ALTER TABLE public.onehr_ye_offline_band ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_ye_offline_band FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- Which filters his box offers. None until the super admin ticks them; the table's own policy lets nobody else write.
ALTER TABLE public.performance_chair_team ADD COLUMN box_filters text[] NOT NULL DEFAULT '{}'
  CONSTRAINT performance_chair_team_box_filters CHECK (box_filters <@ ARRAY['dept', 'jg', 'cc', 'branch']::text[]);--> statement-breakpoint
GRANT INSERT (box_filters), UPDATE (box_filters) ON public.performance_chair_team TO ai_hr_app;--> statement-breakpoint
-- Somebody's cost centre and work place today. Internal.
CREATE FUNCTION app.onehr_chair_place(wanted_employment uuid) RETURNS TABLE (cost_centre text, branch text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(NULLIF(btrim(c.name), ''), NULLIF(btrim(c.code), ''), ''), COALESCE(NULLIF(btrim(l.name), ''), '')
  FROM public.assignment a
  LEFT JOIN public.cost_center c ON c.id = a.cost_center_id AND c.tenant_id = a.tenant_id
  LEFT JOIN public.location l ON l.id = a.location_id AND l.tenant_id = a.tenant_id
  WHERE a.tenant_id = app.current_tenant_id() AND a.employment_id = wanted_employment AND a.superseded_at IS NULL
    AND a.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
    AND (a.valid_to IS NULL OR a.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  ORDER BY a.valid_from DESC, a.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_place(uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- What his box shows beside app.onehr_ye_chair_read. Somebody offline comes only from a group with a person released to
-- leaders, and from a unit (joined units: their lead) the BG CEO has locked; cost centre and branch only while ticked.
-- NULL for anyone but the holder.
CREATE FUNCTION app.onehr_ye_chair_box_more() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH t AS MATERIALIZED (SELECT app.current_tenant_id() AS id),
  seat AS MATERIALIZED (
    SELECT c.chair FROM (SELECT (app.onehr_chair_state()->>'chair')::uuid AS chair) c
    WHERE c.chair IS NOT NULL AND app.onehr_own_employment(c.chair)
  ), cy AS MATERIALIZED (
    SELECT c.* FROM public.onehr_ye_cycle c, t, seat WHERE c.tenant_id = t.id AND c.is_active = 1 ORDER BY c.id LIMIT 1
  ), live AS MATERIALIZED (
    SELECT cy.id FROM cy WHERE COALESCE(cy.half, 2) = 2 AND COALESCE(cy.no_potential, 0) = 0
  ), ticked AS MATERIALIZED (
    SELECT COALESCE((SELECT m.box_filters FROM public.performance_chair_team m, t WHERE m.tenant_id = t.id), '{}') AS keys
  ), off AS MATERIALIZED (
    SELECT o.id, o.subject_id FROM public.onehr_ye_offline_result o, t, live
    WHERE o.tenant_id = t.id AND o.cycle_id = live.id AND o.scope = 'pmtm' AND o.status = 'current'
  ), who AS MATERIALIZED ( -- never himself, an administrator, a demo account or someone who has left
    SELECT p.* FROM public.onehr_ye_person p, t, seat WHERE p.tenant_id = t.id AND p.role <> 'admin' AND p.left_at IS NULL
      AND COALESCE(p.is_demo, 0) = 0 AND COALESCE(p.business_group, '') <> '' AND p.employment_id IS DISTINCT FROM seat.chair
  ), rel AS MATERIALIZED (
    SELECT who.id, who.business_group, who.employment_id FROM who, t, live WHERE who.id NOT IN (SELECT off.subject_id FROM off)
      AND EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r WHERE r.tenant_id = t.id AND r.cycle_id = live.id AND r.kind = 'talent' AND r.subject_id = who.id)
  ), whole AS MATERIALIZED (
    SELECT s.scope_key FROM public.onehr_ye_calib_session s, t, live
    WHERE s.tenant_id = t.id AND s.cycle_id = live.id AND s.tier = 'bgceo' AND s.locked_at IS NOT NULL
    GROUP BY s.scope_key HAVING count(DISTINCT s.axis) = 2
  ), shown AS (
    SELECT DISTINCT ON (who.id) who.id, who.full_name, who.business_group, who.company, who.department, who.job_grade,
      b.perf_band, b.pot_band, b.talent_label, who.employment_id
    FROM off JOIN who ON who.id = off.subject_id CROSS JOIN t CROSS JOIN live
    JOIN public.onehr_ye_offline_band b ON b.tenant_id = t.id AND b.offline_id = off.id
    LEFT JOIN LATERAL (SELECT j.lead FROM public.onehr_ye_calib_unit_join j WHERE j.tenant_id = t.id AND j.cycle_id = live.id
      AND j.business_group = who.business_group AND j.company = who.company LIMIT 1) j ON true
    WHERE who.business_group IN (SELECT rel.business_group FROM rel) AND COALESCE(who.company, '') <> ''
      AND (who.business_group IN (SELECT whole.scope_key FROM whole) OR EXISTS (SELECT 1 FROM public.onehr_ye_bu_lock l
        WHERE l.tenant_id = t.id AND (l.period_id = live.id OR l.cycle_id = live.id) AND l.locked_at IS NOT NULL
          AND l.business_group = who.business_group AND l.company = COALESCE(j.lead, who.company)))
    ORDER BY who.id, off.id DESC
  )
  SELECT jsonb_build_object(
    'filters', (SELECT to_jsonb(ticked.keys) FROM ticked),
    'offline', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.full_name, 'business_group', s.business_group,
      'company', s.company, 'department', s.department, 'job_grade', s.job_grade, 'performance', s.perf_band, 'potential', s.pot_band,
      'label', s.talent_label) ORDER BY s.id), '[]') FROM shown s),
    'places', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', w.id,
        'cost_centre', CASE WHEN 'cc' = ANY (ticked.keys) THEN COALESCE(a.cost_centre, '') ELSE '' END,
        'branch', CASE WHEN 'branch' = ANY (ticked.keys) THEN COALESCE(a.branch, '') ELSE '' END) ORDER BY w.id), '[]')
      FROM ticked, (SELECT rel.id, rel.employment_id FROM rel UNION SELECT shown.id, shown.employment_id FROM shown) w
      LEFT JOIN LATERAL app.onehr_chair_place(w.employment_id) a ON true
      WHERE ticked.keys && ARRAY['cc', 'branch']::text[]))
  FROM seat
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_chair_box_more() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_chair_box_more() TO ai_hr_app;--> statement-breakpoint
-- The facts of his Year-End steps: his own 360 ratings owed and given, two counts, and the day the results went to leaders.
-- NULL for anyone but the holder.
CREATE FUNCTION app.onehr_ye_chair_steps() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH t AS MATERIALIZED (SELECT app.current_tenant_id() AS id),
  seat AS MATERIALIZED (
    SELECT c.chair FROM (SELECT (app.onehr_chair_state()->>'chair')::uuid AS chair) c
    WHERE c.chair IS NOT NULL AND app.onehr_own_employment(c.chair)
  ), cy AS MATERIALIZED (
    SELECT c.* FROM public.onehr_ye_cycle c, t, seat WHERE c.tenant_id = t.id AND c.is_active = 1 ORDER BY c.id LIMIT 1
  ), live AS MATERIALIZED (
    SELECT cy.id, cy.name FROM cy WHERE COALESCE(cy.half, 2) = 2 AND COALESCE(cy.no_potential, 0) = 0
  ), running AS MATERIALIZED (
    SELECT c.id FROM public.review_cycle c JOIN public.performance_onehr_cycle o ON o.cycle_id = c.id AND o.tenant_id = c.tenant_id, t
    WHERE c.tenant_id = t.id AND c.status IN ('open', 'calibration') AND COALESCE(o.policy->>'kind', 'year_end') = 'year_end'
      AND EXISTS (SELECT 1 FROM live)
    ORDER BY c.period_end DESC, c.created_at DESC, c.id DESC LIMIT 1
  ), owed AS (
    SELECT r.n, r.done FROM running, seat, LATERAL app.onehr_ratings_owed(running.id, ARRAY[seat.chair]) r
  )
  SELECT jsonb_build_object('cycle', (SELECT live.name FROM live),
    'n', COALESCE((SELECT owed.n FROM owed), 0), 'done', COALESCE((SELECT owed.done FROM owed), 0),
    'released_at', (SELECT min(r.released_at) FROM public.onehr_ye_leader_release r, t, live
      WHERE r.tenant_id = t.id AND r.cycle_id = live.id AND r.kind = 'talent'))
  FROM seat
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_chair_steps() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_chair_steps() TO ai_hr_app;
