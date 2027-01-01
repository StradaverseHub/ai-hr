-- app.onehr_led_cycle_lines(): "Cycles you led", as live lists them for a BG CEO, else a Group Chief: the newest four finished
--   cycles their business group (a chief: the people in their groups now) has results in, or that hold a Talent Box lock of
--   theirs, whoever held the seat then. Each with the lock's day, the business units locked (a BG CEO's only) and how many
--   of those people have a result. Finished: closed, or running with nothing left to do but its 360. Nothing for any
--   other login. Counts and dates only.
CREATE FUNCTION app.onehr_led_cycle_lines()
RETURNS TABLE (cycle_id uuid, name text, closed_on date, mid_year boolean, seat text, locked_on date, units integer, people integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH day AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today), held AS (
    SELECT array_agg(DISTINCT st.company_id) FILTER (WHERE st.seat_type = 'bg_ceo') AS bgs, array_agg(DISTINCT g.id) FILTER (WHERE g.id IS NOT NULL) AS chief
    FROM day CROSS JOIN public.performance_leader_seat st
    LEFT JOIN public.performance_calibration_group g ON st.seat_type = 'group_chief' AND g.id = st.calibration_group_id
      AND g.tenant_id = st.tenant_id AND g.retired_at IS NULL
    WHERE st.tenant_id = app.current_tenant_id() AND st.seat_type IN ('bg_ceo', 'group_chief') AND app.onehr_own_live_employment(st.holder_employment_id)
      AND st.valid_from <= day.today AND (st.valid_to IS NULL OR st.valid_to > day.today)
  ), me AS (
    SELECT CASE WHEN h.bgs IS NOT NULL THEN 'bg' ELSE 'group' END AS seat, h.bgs, h.chief FROM held h WHERE h.bgs IS NOT NULL OR h.chief IS NOT NULL
  ), members AS MATERIALIZED (
    SELECT DISTINCT m.employment_id FROM me CROSS JOIN day JOIN public.performance_calibration_group_member m ON m.group_id = ANY (me.chief)
    WHERE me.seat = 'group' AND m.tenant_id = app.current_tenant_id() AND m.valid_from <= day.today AND (m.valid_to IS NULL OR m.valid_to > day.today)
  )
  SELECT c.id, c.name, c.period_end, coalesce(oc.policy ->> 'kind', 'year_end') = 'mid_year', me.seat, lk.locked_on,
    CASE WHEN me.seat = 'bg' THEN lk.units END, led.people
  FROM me JOIN public.review_cycle c ON c.tenant_id = app.current_tenant_id()
  JOIN public.performance_onehr_cycle oc ON oc.cycle_id = c.id AND oc.tenant_id = c.tenant_id AND NOT app.onehr_is_early_year(oc.policy)
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS people FROM public.performance_onehr_result f
    JOIN public.performance_onehr_review o ON o.review_id = f.review_id AND o.tenant_id = f.tenant_id
    WHERE f.tenant_id = c.tenant_id AND f.cycle_id = c.id
      AND CASE WHEN me.seat = 'bg' THEN app.onehr_business_group_node(o.company_id) = ANY (me.bgs) ELSE f.employment_id IN (SELECT m.employment_id FROM members m) END
  ) led
  CROSS JOIN LATERAL (
    -- A business unit counts once everyone in it is locked, units calibrated together one by one; a Group Chief's calls may
    -- be locked person by person.
    SELECT (max(u.at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS locked_on, count(*)::int AS units FROM (
      SELECT max(x.at) AS at FROM (
        SELECT o.company_id AS unit, CASE WHEN me.seat = 'bg' THEN coalesce(e.locked_at, s.locked_at)
          ELSE coalesce(e.performance_locked_at, s.performance_locked_at, e.locked_at, s.locked_at) END AS at
        FROM public.performance_onehr_calibration_entry e
        JOIN public.performance_onehr_calibration s ON s.id = e.session_id AND s.tenant_id = e.tenant_id
        JOIN public.performance_onehr_review o ON o.review_id = e.review_id AND o.tenant_id = e.tenant_id
        WHERE s.tenant_id = c.tenant_id AND s.cycle_id = c.id AND s.tier::text = me.seat
          AND CASE WHEN me.seat = 'bg' THEN app.onehr_business_group_node(o.company_id) = ANY (me.bgs)
            WHEN s.calibration_group_id IS NOT NULL THEN s.calibration_group_id = ANY (me.chief)
            ELSE e.employment_id IN (SELECT m.employment_id FROM members m) END
      ) x GROUP BY x.unit HAVING CASE WHEN me.seat = 'bg' THEN bool_and(x.at IS NOT NULL) ELSE bool_or(x.at IS NOT NULL) END
    ) u
  ) lk
  WHERE (c.status = 'closed' OR (c.status IN ('open', 'calibration') AND oc.policy #>> '{modules,pm}' = 'false' AND oc.policy #>> '{modules,idp}' = 'false'
      AND oc.policy #>> '{modules,review}' = 'false' AND (coalesce(oc.policy ->> 'opensByDate', 'false') <> 'true' OR EXISTS (
        SELECT 1 FROM jsonb_each(coalesce(oc.policy -> 'windows', '{}')) w WHERE w.key !~ '^(pm|idp)_' AND (w.value ->> 'opensAt')::timestamptz <= now()))))
    AND (led.people > 0 OR lk.locked_on IS NOT NULL)
  ORDER BY c.period_end DESC, c.id LIMIT 4
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_cycle_lines() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_led_cycle_lines() TO ai_hr_app;
