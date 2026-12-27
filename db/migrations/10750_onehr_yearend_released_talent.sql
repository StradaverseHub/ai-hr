-- 10750 — Year-End released talent status: one function, app.onehr_ye_released_imported_talent(cycle, people).
--
-- An IMPORTED talent status (a year from before OneHR), for the person and their leaders. onehr_ye_talent_history and the pins stay readable
-- by the tenant-wide super admin and the calculation alone; this function is the one other way in. No page calls it yet.
-- A status our own bands placed is not returned here.
-- Everyone who may see it sees the status with both bands. Who, and from when (app.py talent_status_for; leader_role_of, sees_at_once and
-- _led_person_shut, as my_led_person asks them):
--   the person                                  once their talent status is released to them, and only with the Results module right
--   line manager, HOD (who holds the HOD role),
--   BU CEO, BU-level calibrator                 once it is released to leaders
--   BG CEO, Group Chief                         at once
-- A BU CEO's or BG CEO's seat also shows nothing until some result of that seat's people is released to leaders for a Year-End from 2026 on,
-- unless they are also the person's line manager, HOD or Group Chief. The person's own release opens nothing to a leader.
-- What is read: the person's own pin where it can be read (a release freezes it, so a later import can't change it), else the live history,
-- because HR's import releases past years without a pin. Leaders always read the live history, and only where the cycle has no rating record.
-- REFUSED where OneHR would show, because the data isn't here: a cycle with no year or half (OneHR falls back to its name); no user role to go
-- by (OneHR then opens everything); to a leader, a rating record that has no final band (OneHR then shows the import; the bands aren't here); a release with no readable pin beside a rating record (OneHR works the bands out again); a BU CEO known
-- only by buceo_bg; a BU-level seat over a person whose calibration unit differs from HR's; a caller matching several people.
-- REFUSED on purpose: a leaver, an admin account or a Grade H person to a leader. No OneHR page lists them, only a typed address answers.
--
-- It runs as its owner and names the tenant in every read. Additive: no existing object or row changes. Applies as the restricted owner. Carries no deployment authority.

CREATE FUNCTION app.onehr_ye_released_imported_talent(wanted_cycle integer, wanted_subjects integer[])
RETURNS TABLE (subject_id integer, category text, performance_band text, potential_band text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH me AS MATERIALIZED (
    SELECT p.id, p.user_role_id, btrim(COALESCE(p.confirmation_date, '')) AS confirmed, p.years_of_service, NULLIF(btrim(p.bgceo_bg), '') AS bg
    FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id() AND p.id = app.onehr_ye_me()
  ), cy AS MATERIALIZED ( -- a Mid-Year has no talent status
    SELECT c.id, c.year FROM public.onehr_ye_cycle c WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_cycle AND c.half = 2 AND c.year IS NOT NULL
  ), my_role AS MATERIALIZED ( -- `urole_of`: the role given by hand, else Full once confirmed (or by service, where that is switched on), else Basic
    SELECT r.id FROM me JOIN public.onehr_ye_user_role r ON r.tenant_id = app.current_tenant_id() AND CASE
      WHEN EXISTS (SELECT 1 FROM public.onehr_ye_user_role h WHERE h.tenant_id = app.current_tenant_id() AND h.id = me.user_role_id) THEN r.id = me.user_role_id
      WHEN (me.confirmed <> '' AND left(me.confirmed, 10) COLLATE "C" <= to_char(statement_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD'))
        OR (me.years_of_service > 1 AND EXISTS (SELECT 1 FROM public.onehr_ye_app_setting a
          WHERE a.tenant_id = app.current_tenant_id() AND a.key = 'urole_service_counts' AND a.value = '1')) THEN r.builtin = 'full'
      ELSE r.builtin = 'basic' END
  ), own AS MATERIALIZED (
    SELECT me.id, (SELECT CASE WHEN pg_input_is_valid(p.detail, 'jsonb') THEN p.detail::jsonb END FROM public.onehr_ye_result_pin p
        WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = cy.id AND p.subject_id = me.id AND p.kind = 'talent') AS pinned
    FROM me CROSS JOIN cy WHERE me.id = ANY (wanted_subjects)
      AND EXISTS (SELECT 1 FROM public.onehr_ye_talent_release r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = cy.id AND r.subject_id = me.id)
      AND EXISTS (SELECT 1 FROM my_role JOIN public.onehr_ye_user_role_module m ON m.tenant_id = app.current_tenant_id() AND m.role_id = my_role.id AND m.module = 'results')
  ), led AS MATERIALIZED ( -- never themselves, an admin account, a leaver or Grade H (`_led_tabs`)
    SELECT s.subject_id AS id, s.manager OR s.hod OR s.pm_group AS close, s.pm_group, s.bgceo,
      s.bu_seat AND NOT s.moved_unit AS bu_seat, s.bu_calibrator AND NOT s.moved_unit AS bu_calibrator, s.manager OR s.hod AS line
    FROM me CROSS JOIN LATERAL app.onehr_ye_seats_over(me.id, wanted_subjects) s
    JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.id = s.subject_id
    WHERE p.id <> me.id AND p.role <> 'admin' AND p.left_at IS NULL AND upper(btrim(COALESCE(p.job_grade, ''))) <> 'H'
  ), opened AS MATERIALIZED ( -- `anything_released_to_leader`, for each CEO seat
    SELECT COALESCE(bool_or(p.business_group = me.bg), false) AS bg,
      COALESCE(bool_or(EXISTS (SELECT 1 FROM public.onehr_ye_buceo_seat b WHERE b.tenant_id = app.current_tenant_id() AND b.user_id = me.id
        AND b.business_group = p.business_group AND b.company = p.company)), false) AS bu
    FROM me JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.id <> me.id AND p.role <> 'admin' AND p.left_at IS NULL
      AND upper(btrim(COALESCE(p.job_grade, ''))) <> 'H'
    WHERE EXISTS (SELECT 1 FROM led WHERE led.bgceo OR led.bu_seat)
      AND EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r JOIN public.onehr_ye_cycle c ON c.tenant_id = r.tenant_id AND c.id = r.cycle_id
        WHERE r.tenant_id = app.current_tenant_id() AND r.subject_id = p.id AND c.half = 2 AND c.year >= 2026)
  ), from_history AS (
    SELECT own.id FROM own WHERE jsonb_typeof(own.pinned) IS DISTINCT FROM 'object'
    UNION
    SELECT l.id FROM led l CROSS JOIN cy CROSS JOIN opened o
    WHERE (NOT (l.bgceo OR l.bu_seat) OR l.close OR (l.bgceo AND o.bg) OR (l.bu_seat AND o.bu))
      AND (l.bgceo OR l.pm_group OR ((l.line OR l.bu_seat OR l.bu_calibrator) AND EXISTS (SELECT 1 FROM public.onehr_ye_leader_release r
        WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = cy.id AND r.subject_id = l.id AND r.kind = 'talent')))
  )
  SELECT own.id, own.pinned->>'name', own.pinned->>'perf', own.pinned->>'pot' FROM own
  WHERE jsonb_typeof(own.pinned) = 'object' AND own.pinned->'imported' = 'true'::jsonb
    AND own.pinned->>'name' IN ('PIP/Improvement', 'Solid Core', 'Star', 'Super Star')
  UNION ALL
  SELECT f.id, h.category, CASE WHEN b.both THEN h.performance_band END, CASE WHEN b.both THEN h.potential_band END
  FROM from_history f CROSS JOIN cy
  JOIN public.onehr_ye_talent_history h ON h.tenant_id = app.current_tenant_id() AND h.subject_id = f.id AND h.year = cy.year
    AND h.source = 'import' AND h.ended_at IS NULL AND h.category IN ('PIP/Improvement', 'Solid Core', 'Star', 'Super Star')
  CROSS JOIN LATERAL (SELECT h.performance_band IN ('UA', 'BE', 'ME', 'AE', 'OU') AND h.potential_band IN ('Low', 'Mid', 'High') AS both) b
  WHERE NOT EXISTS (SELECT 1 FROM public.onehr_ye_rating_record r WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = cy.id AND r.subject_id = f.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_released_imported_talent(integer, integer[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_released_imported_talent(integer, integer[]) TO ai_hr_app;
