-- app.onehr_led_cycle_lines(): the closed cycles a BG CEO, else a Group Chief, led: the newest four, each with when the Talent
--   Box was locked, across how many business units (a BG CEO's only) and how many of their people were in it. Who led whom
--   is app.onehr_led_tabs' answer alone. Nothing for any other login. Counts and dates only.
CREATE FUNCTION app.onehr_led_cycle_lines()
RETURNS TABLE (cycle_id uuid, name text, closed_on date, mid_year boolean, seat text, locked_on date, units integer, people integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS (
    SELECT CASE WHEN bool_or(st.seat_type = 'bg_ceo') THEN 'bg' WHEN bool_or(g.id IS NOT NULL) THEN 'group' END AS seat
    FROM public.performance_leader_seat st
    LEFT JOIN public.performance_calibration_group g ON st.seat_type = 'group_chief' AND g.id = st.calibration_group_id
      AND g.tenant_id = st.tenant_id AND g.retired_at IS NULL
    WHERE st.tenant_id = app.current_tenant_id() AND st.seat_type IN ('bg_ceo', 'group_chief') AND app.onehr_own_live_employment(st.holder_employment_id)
      AND st.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (st.valid_to IS NULL OR st.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  )
  SELECT c.id, c.name, c.period_end, coalesce(oc.policy ->> 'kind', 'year_end') = 'mid_year', me.seat, lk.locked_on,
    CASE WHEN me.seat = 'bg' THEN lk.units END, led.people
  FROM me JOIN public.review_cycle c ON c.tenant_id = app.current_tenant_id() AND c.status = 'closed'
  JOIN public.performance_onehr_cycle oc ON oc.cycle_id = c.id AND oc.tenant_id = c.tenant_id AND NOT app.onehr_is_early_year(oc.policy)
  CROSS JOIN LATERAL (SELECT count(*)::int AS people, array_agg(l.review_id) AS reviews FROM app.onehr_led_tabs(c.id) l WHERE me.seat = ANY (l.tabs)) led
  CROSS JOIN LATERAL (
    -- A business unit counts once everyone in it is locked; a Group Chief's calls may be locked person by person.
    SELECT (max(u.at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS locked_on, count(*)::int AS units FROM (
      SELECT max(x.at) AS at FROM (
        SELECT app.onehr_calibration_lead_company(c.id, o.company_id) AS unit, CASE WHEN me.seat = 'bg' THEN coalesce(e.locked_at, s.locked_at)
          ELSE coalesce(e.performance_locked_at, s.performance_locked_at, e.locked_at, s.locked_at) END AS at
        FROM public.performance_onehr_calibration_entry e
        JOIN public.performance_onehr_calibration s ON s.id = e.session_id AND s.tenant_id = e.tenant_id
        JOIN public.performance_onehr_review o ON o.review_id = e.review_id AND o.tenant_id = e.tenant_id
        WHERE s.tenant_id = c.tenant_id AND s.cycle_id = c.id AND s.tier::text = me.seat AND e.review_id = ANY (led.reviews)
      ) x GROUP BY x.unit HAVING CASE WHEN me.seat = 'bg' THEN bool_and(x.at IS NOT NULL) ELSE bool_or(x.at IS NOT NULL) END
    ) u
  ) lk
  WHERE me.seat IS NOT NULL AND led.people > 0
  ORDER BY c.period_end DESC, c.id LIMIT 4
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_cycle_lines() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_led_cycle_lines() TO ai_hr_app;
