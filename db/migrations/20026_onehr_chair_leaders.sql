-- The Executive Chairman's Talent Box of his own leaders (OneHR `chair_calls`, `chair_locks`): his working moves, and his one lock.
-- A move counts nowhere until he locks, so no table grant is given on it: the app reaches it through the functions below only, and the
-- calculation login never does. Year-End only, the active cycle only, the holder of the seat only.
CREATE TABLE public.onehr_ye_chair_call (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id integer NOT NULL,
  subject_id integer NOT NULL,
  axis text NOT NULL,
  band text NOT NULL,
  -- His remark is optional.
  reason text NOT NULL DEFAULT '',
  called_by integer NOT NULL,
  called_at text NOT NULL,
  PRIMARY KEY (tenant_id, cycle_id, subject_id, axis),
  CHECK ((axis = 'pm' AND band IN ('UA', 'BE', 'ME', 'AE', 'OU')) OR (axis = 'pot' AND band IN ('Low', 'Mid', 'High')))
);--> statement-breakpoint
ALTER TABLE public.onehr_ye_chair_call ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_ye_chair_call FROM PUBLIC, ai_hr_app;--> statement-breakpoint
ALTER TABLE public.onehr_ye_chair_lock ADD COLUMN moved smallint NOT NULL DEFAULT 0 CHECK (moved IN (0, 1)), ADD COLUMN locked_by integer;--> statement-breakpoint
-- The cycle his box runs in, and himself in it: no row for anyone but the holder, or when the active cycle has no talent status.
CREATE FUNCTION app.onehr_ye_chair_seat_now() RETURNS TABLE(me integer, cycle_id integer, cycle_year integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id, c.id, c.year::integer
  FROM (SELECT (app.onehr_chair_state()->>'chair')::uuid AS chair) s
    JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.employment_id = s.chair
    CROSS JOIN LATERAL (SELECT y.* FROM public.onehr_ye_cycle y WHERE y.tenant_id = app.current_tenant_id() AND y.is_active = 1 ORDER BY y.id LIMIT 1) c
  WHERE s.chair IS NOT NULL AND app.onehr_own_employment(s.chair) AND p.id = app.onehr_ye_me()
    AND COALESCE(c.half, 2) = 2 AND COALESCE(c.no_potential, 0) = 0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_chair_seat_now() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- Who is in his box (OneHR `chair_box_people`): his direct reports who are a BG CEO or a Group Chief, every BU CEO whose units are all locked by
-- their BG CEO, and the leaders Group People added. Never himself, an admin, a leaver or a demo account. No rows for any other caller.
CREATE FUNCTION app.onehr_ye_chair_box() RETURNS TABLE(id integer, kind text, group_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH t AS MATERIALIZED (SELECT app.current_tenant_id() AS id),
  now_ AS MATERIALIZED (SELECT * FROM app.onehr_ye_chair_seat_now()),
  whole AS MATERIALIZED (
    SELECT s.scope_key FROM public.onehr_ye_calib_session s, t, now_
    WHERE s.tenant_id = t.id AND s.cycle_id = now_.cycle_id AND s.tier = 'bgceo' AND s.locked_at IS NOT NULL
    GROUP BY s.scope_key HAVING count(DISTINCT s.axis) = 2
  ), seats AS MATERIALIZED (
    SELECT b.user_id, bool_and(b.business_group IN (SELECT whole.scope_key FROM whole) OR EXISTS (SELECT 1 FROM public.onehr_ye_bu_lock l
        WHERE l.tenant_id = t.id AND l.business_group = b.business_group AND l.company = b.company AND l.locked_at IS NOT NULL
          AND (l.period_id = now_.cycle_id OR l.cycle_id = now_.cycle_id))) AS all_locked
    FROM public.onehr_ye_buceo_seat b, t, now_ WHERE b.tenant_id = t.id GROUP BY b.user_id
  ), people AS (
    SELECT p.id, p.business_group, NULLIF(p.bgceo_bg, '') AS bg, p.manager_id = now_.me AS direct, s.user_id IS NOT NULL AS bu_ceo,
      COALESCE(s.all_locked, false) AS all_locked,
      EXISTS (SELECT 1 FROM public.onehr_ye_pm_group g WHERE g.tenant_id = p.tenant_id AND g.calibrator_id = p.id) AS chief,
      (SELECT m.kind FROM public.performance_chair_member m WHERE m.tenant_id = p.tenant_id AND m.employment_id = p.employment_id AND m.ended_at IS NULL
        AND m.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
        AND (m.valid_to IS NULL OR m.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) LIMIT 1) AS member
    FROM public.onehr_ye_person p CROSS JOIN t CROSS JOIN now_ LEFT JOIN seats s ON s.user_id = p.id
    WHERE p.tenant_id = t.id AND p.id <> now_.me AND p.role <> 'admin' AND p.left_at IS NULL AND p.is_demo = 0
  )
  SELECT p.id, k.kind, CASE k.kind WHEN 'bg' THEN p.bg WHEN 'bu' THEN COALESCE(p.business_group, '') ELSE k.kind END
  FROM people p CROSS JOIN LATERAL (SELECT CASE WHEN p.direct AND p.bg IS NOT NULL THEN 'bg' WHEN p.direct AND p.chief THEN 'gc'
    WHEN p.bu_ceo THEN CASE WHEN p.all_locked THEN 'bu' END ELSE p.member END AS kind) k
  WHERE k.kind IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_chair_box() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- The box as he reads it. NULL for anyone but the holder, and outside a Year-End with a talent status.
CREATE FUNCTION app.onehr_ye_chair_leaders() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('me', n.me, 'cycle', n.cycle_id, 'year', n.cycle_year,
    'locked', EXISTS (SELECT 1 FROM public.onehr_ye_chair_lock l WHERE l.tenant_id = app.current_tenant_id() AND l.cycle_id = n.cycle_id),
    'people', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'business_group', p.business_group, 'company', p.company,
        'kind', b.kind, 'group', b.group_key,
        'released', EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r WHERE r.tenant_id = p.tenant_id AND r.cycle_id = n.cycle_id
          AND r.subject_id = p.id AND r.kind = 'talent'),
        'calls', (SELECT COALESCE(jsonb_object_agg(c.axis, jsonb_build_object('band', c.band, 'reason', c.reason)), '{}') FROM public.onehr_ye_chair_call c
          WHERE c.tenant_id = p.tenant_id AND c.cycle_id = n.cycle_id AND c.subject_id = p.id),
        'locks', (SELECT COALESCE(jsonb_object_agg(l.axis, l.band), '{}') FROM public.onehr_ye_chair_lock l
          WHERE l.tenant_id = p.tenant_id AND l.cycle_id = n.cycle_id AND l.subject_id = p.id)) ORDER BY p.full_name, p.id), '[]')
      FROM app.onehr_ye_chair_box() b JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.id = b.id))
  FROM app.onehr_ye_chair_seat_now() n
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_chair_leaders() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_chair_leaders() TO ai_hr_app;--> statement-breakpoint
-- What both writers check first: the holder, his Year-End, and no lock yet. One at a time per tenant, with the super admin's own box page.
CREATE FUNCTION app.onehr_ye_chair_open(OUT me integer, OUT cycle_id integer, OUT cycle_year integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('onehr-chair:' || app.current_tenant_id()::text, 0));
  SELECT n.me, n.cycle_id, n.cycle_year INTO me, cycle_id, cycle_year FROM app.onehr_ye_chair_seat_now() n;
  IF me IS NULL THEN RAISE EXCEPTION 'yearend: only the Executive Chairman places his leaders' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.onehr_ye_chair_lock l WHERE l.tenant_id = app.current_tenant_id() AND l.cycle_id = onehr_ye_chair_open.cycle_id) THEN
    RAISE EXCEPTION 'yearend: already locked' USING ERRCODE = '22023'; END IF;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_chair_open() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- One move, both axes. `starts` is each axis's band as it came in, worked out by the server's reader: his band the same as that takes his move back.
CREATE FUNCTION app.onehr_ye_chair_move(wanted_subject integer, bands jsonb, starts jsonb, remark text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE own constant uuid := app.current_tenant_id(); at_ record; one_axis text; was text; said text[] := '{}'; person record;
  note constant text := btrim(COALESCE(remark, ''));
  stamp constant text := to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS');
BEGIN
  SELECT * INTO at_ FROM app.onehr_ye_chair_open();
  SELECT p.full_name, p.employee_id INTO person FROM app.onehr_ye_chair_box() b JOIN public.onehr_ye_person p ON p.tenant_id = own AND p.id = b.id
    WHERE b.id = wanted_subject;
  IF NOT FOUND THEN RAISE EXCEPTION 'yearend: not in his Talent Box' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r WHERE r.tenant_id = own AND r.cycle_id = at_.cycle_id AND r.subject_id = wanted_subject
    AND r.kind = 'talent') THEN RAISE EXCEPTION 'yearend: released' USING ERRCODE = '42501'; END IF;
  IF note <> '' AND cardinality(regexp_split_to_array(note, '\s+')) > 300 THEN RAISE EXCEPTION 'yearend: remark over 300 words' USING ERRCODE = '22023'; END IF;
  IF bands->>'pm' IS NULL OR bands->>'pot' IS NULL THEN RAISE EXCEPTION 'yearend: choose both bands' USING ERRCODE = '22023'; END IF;
  FOREACH one_axis IN ARRAY ARRAY['pm', 'pot'] LOOP
    SELECT c.band INTO was FROM public.onehr_ye_chair_call c WHERE c.tenant_id = own AND c.cycle_id = at_.cycle_id AND c.subject_id = wanted_subject AND c.axis = one_axis;
    was := COALESCE(was, starts->>one_axis);
    CONTINUE WHEN was = bands->>one_axis;
    IF bands->>one_axis = starts->>one_axis THEN
      DELETE FROM public.onehr_ye_chair_call c WHERE c.tenant_id = own AND c.cycle_id = at_.cycle_id AND c.subject_id = wanted_subject AND c.axis = one_axis;
    ELSE
      INSERT INTO public.onehr_ye_chair_call AS c (tenant_id, cycle_id, subject_id, axis, band, reason, called_by, called_at)
        VALUES (own, at_.cycle_id, wanted_subject, one_axis, bands->>one_axis, note, at_.me, stamp)
      ON CONFLICT (tenant_id, cycle_id, subject_id, axis) DO UPDATE SET band = EXCLUDED.band, reason = EXCLUDED.reason, called_by = EXCLUDED.called_by,
        called_at = EXCLUDED.called_at;
    END IF;
    said := said || concat(CASE one_axis WHEN 'pm' THEN 'performance ' ELSE 'potential ' END, COALESCE(was, 'not placed'), ' -> ', bands->>one_axis);
  END LOOP;
  IF cardinality(said) = 0 THEN RAISE EXCEPTION 'yearend: nothing to change' USING ERRCODE = '22023'; END IF;
  PERFORM app.onehr_ye_calib_log('chair_move', concat(person.full_name, ' (', person.employee_id, '): ', array_to_string(said, '; '), '. Reason: ',
    COALESCE(NULLIF(note, ''), 'none given')), wanted_subject);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_chair_move(integer, jsonb, jsonb, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_chair_move(integer, jsonb, jsonb, text) TO ai_hr_app;--> statement-breakpoint
-- His one lock, final: everyone in the box at once. `sent` holds each person's bands as they came in and the talent status the server worked out
-- from the final ones: [{id, pm, pot, final_pm, final_pot, category}]. The people and his moves are read again here, and a box that differs is refused.
CREATE FUNCTION app.onehr_ye_chair_lock_box(sent jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE own constant uuid := app.current_tenant_id(); at_ record; people integer[]; changed integer; rows_ jsonb;
  stamp constant text := to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS');
BEGIN
  SELECT * INTO at_ FROM app.onehr_ye_chair_open();
  SELECT array_agg(b.id ORDER BY b.id) INTO people FROM app.onehr_ye_chair_box() b;
  IF people IS NULL THEN RAISE EXCEPTION 'yearend: no one in his Talent Box' USING ERRCODE = '22023'; END IF;
  IF people IS DISTINCT FROM (SELECT array_agg((x->>'id')::integer ORDER BY (x->>'id')::integer) FROM jsonb_array_elements(sent) x) THEN
    RAISE EXCEPTION 'yearend: the Talent Box changed' USING ERRCODE = '22023'; END IF;
  SELECT jsonb_agg(to_jsonb(z)) INTO rows_ FROM (
    SELECT s.id AS subject_id, a.axis, CASE WHEN s.released THEN a.came ELSE COALESCE(c.band, a.came) END AS band, a.final,
      NOT s.released AND c.band IS NOT NULL AS moved, s.released, s.category
    FROM (SELECT (x->>'id')::integer AS id, x, x->>'category' AS category, EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r WHERE r.tenant_id = own
        AND r.cycle_id = at_.cycle_id AND r.subject_id = (x->>'id')::integer AND r.kind = 'talent') AS released FROM jsonb_array_elements(sent) x) s
      CROSS JOIN LATERAL (VALUES ('pm', s.x->>'pm', s.x->>'final_pm'), ('pot', s.x->>'pot', s.x->>'final_pot')) a(axis, came, final)
      LEFT JOIN public.onehr_ye_chair_call c ON c.tenant_id = own AND c.cycle_id = at_.cycle_id AND c.subject_id = s.id AND c.axis = a.axis) z;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(rows_) AS r(subject_id integer, axis text, band text, final text, moved boolean, released boolean, category text) WHERE r.band IS DISTINCT FROM r.final) THEN
    RAISE EXCEPTION 'yearend: the Talent Box changed' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(rows_) AS r(subject_id integer, axis text, band text, final text, moved boolean, released boolean, category text) WHERE r.band IS NULL AND NOT r.released) THEN
    RAISE EXCEPTION 'yearend: someone is not placed yet' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.onehr_ye_chair_lock (tenant_id, cycle_id, subject_id, axis, band, moved, locked_by, locked_at)
    SELECT own, at_.cycle_id, r.subject_id, r.axis, r.band, r.moved::integer, at_.me, stamp FROM jsonb_to_recordset(rows_) AS r(subject_id integer, axis text, band text, final text, moved boolean, released boolean, category text) WHERE r.band IS NOT NULL;
  INSERT INTO public.onehr_ye_talent_history AS h (tenant_id, subject_id, year, category, performance_band, potential_band, source, ended_at)
    SELECT own, p.subject_id, at_.cycle_year, p.category, p.band, q.band, 'calibration', NULL
    FROM jsonb_to_recordset(rows_) AS p(subject_id integer, axis text, band text, final text, moved boolean, released boolean, category text) JOIN jsonb_to_recordset(rows_) AS q(subject_id integer, axis text, band text, final text, moved boolean, released boolean, category text) ON q.subject_id = p.subject_id AND q.axis = 'pot'
    WHERE p.axis = 'pm' AND p.band IS NOT NULL AND q.band IS NOT NULL
  ON CONFLICT (tenant_id, subject_id, year) DO UPDATE SET category = EXCLUDED.category, performance_band = EXCLUDED.performance_band,
    potential_band = EXCLUDED.potential_band, source = EXCLUDED.source, ended_at = NULL;
  SELECT count(*) INTO changed FROM jsonb_to_recordset(rows_) AS r(subject_id integer, axis text, band text, final text, moved boolean, released boolean, category text) WHERE r.moved;
  -- app.onehr_ye_repin_ask takes this event from the super admin only; the seat and the people are checked above.
  INSERT INTO public.onehr_ye_repin_queue (tenant_id, cycle_id, subject_id, event, axes, config_cycle_id, requested_by)
    SELECT own, at_.cycle_id, i, 'chair_lock', NULL, at_.cycle_id, app.current_user_id() FROM unnest(people) AS i;
  PERFORM app.onehr_ye_calib_log('chair_lock', concat('Executive Chairman''s Talent Box locked: ', cardinality(people), ' leaders, ', changed, ' bands moved'), NULL);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_chair_lock_box(jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_chair_lock_box(jsonb) TO ai_hr_app;--> statement-breakpoint
-- The super admin takes a leader out of the box: his working moves for them go too, in the active cycle, never after his lock.
CREATE FUNCTION app.onehr_ye_chair_call_clear(wanted_employment uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE own constant uuid := app.current_tenant_id(); gone integer;
BEGIN
  IF NOT COALESCE(app.onehr_ye_super(), false) THEN RAISE EXCEPTION 'yearend: only the super admin changes his box' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.onehr_ye_chair_call c USING public.onehr_ye_person p, public.onehr_ye_cycle y
    WHERE c.tenant_id = own AND p.tenant_id = own AND p.employment_id = wanted_employment AND c.subject_id = p.id
      AND y.tenant_id = own AND y.id = c.cycle_id AND y.is_active = 1
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_chair_lock l WHERE l.tenant_id = own AND l.cycle_id = c.cycle_id);
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_chair_call_clear(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_chair_call_clear(uuid) TO ai_hr_app;
