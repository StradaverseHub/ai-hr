-- The head of department's level, one home. One head: their latest move, or the band they agreed once they submitted that part, as before.
-- A second head set: with one of the two able to act, that head's own move, or agreed band once submitted. With both, a head's band counts
-- only once that head has submitted the part; two bands are blended by the shares, one stands alone. No row while nothing counts.
-- The blend: each band as its place in the order, weighted by share; exactly halfway takes the lower band.
CREATE FUNCTION app.onehr_gradeh_blend(wanted_axis text, bands text[], shares integer[]) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN sum(x.share) > 0 THEN
      (o.scale)[(sum(array_position(o.scale, x.band) * x.share) / sum(x.share)
        + CASE WHEN 2 * (sum(array_position(o.scale, x.band) * x.share) % sum(x.share)) > sum(x.share) THEN 1 ELSE 0 END)::integer] END
  FROM (SELECT CASE wanted_axis WHEN 'pot' THEN ARRAY['Low', 'Mid', 'High'] ELSE ARRAY['UA', 'BE', 'ME', 'AE', 'OU'] END AS scale) o
  CROSS JOIN unnest(bands, shares) AS x(band, share) GROUP BY o.scale
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_blend(text, text[], integer[]) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE FUNCTION app.onehr_gradeh_hod_level(wanted_cycle uuid, wanted_employment uuid) RETURNS TABLE (employment_id uuid, axis text, band text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH who AS MATERIALIZED (
    SELECT p.employment_id, p.hod2_employment_id IS NOT NULL AS shared FROM onehr_gradeh_person p
    WHERE p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle AND (wanted_employment IS NULL OR p.employment_id = wanted_employment)
  ), heads AS MATERIALIZED (
    SELECT k.employment_id, k.hod_person_id, k.share, count(*) OVER (PARTITION BY k.employment_id) AS live
    FROM app.onehr_gradeh_hods(wanted_cycle) k WHERE EXISTS (SELECT 1 FROM who WHERE who.shared)
  ), calls AS (
    SELECT h.employment_id, q.axis, h.share, COALESCE(v.band, g.band) AS band
    FROM who w JOIN heads h ON h.employment_id = w.employment_id CROSS JOIN (VALUES ('perf'), ('pot')) q (axis)
    LEFT JOIN LATERAL (SELECT m.band FROM onehr_gradeh_hod_move m JOIN app_user u ON u.tenant_id = m.tenant_id AND u.id = m.moved_by
      WHERE m.tenant_id = app.current_tenant_id() AND m.cycle_id = wanted_cycle AND m.employment_id = h.employment_id AND m.axis = q.axis
        AND u.person_id = h.hod_person_id ORDER BY m.id DESC LIMIT 1) v ON true
    LEFT JOIN LATERAL (SELECT a.band FROM onehr_gradeh_hod_agree a JOIN app_user u ON u.tenant_id = a.tenant_id AND u.id = a.agreed_by
      WHERE a.tenant_id = app.current_tenant_id() AND a.cycle_id = wanted_cycle AND a.employment_id = h.employment_id AND a.axis = q.axis
        AND u.person_id = h.hod_person_id ORDER BY a.agreed_at DESC LIMIT 1) g ON true
    WHERE w.shared AND COALESCE(v.band, g.band) IS NOT NULL AND (h.live = 1 AND v.band IS NOT NULL
      OR EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s JOIN app_user u ON u.tenant_id = s.tenant_id AND u.id = s.signed_by
        WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.stage = q.axis AND u.person_id = h.hod_person_id))
  )
  SELECT c.employment_id, c.axis, app.onehr_gradeh_blend(c.axis, array_agg(c.band), array_agg(c.share)) FROM calls c GROUP BY c.employment_id, c.axis
  UNION ALL
  SELECT w.employment_id, q.axis, COALESCE(v.band, g.band) FROM who w CROSS JOIN (VALUES ('perf'), ('pot')) q (axis)
  LEFT JOIN LATERAL (SELECT h.band FROM onehr_gradeh_hod_move h WHERE h.tenant_id = app.current_tenant_id() AND h.cycle_id = wanted_cycle
    AND h.employment_id = w.employment_id AND h.axis = q.axis ORDER BY h.id DESC LIMIT 1) v ON true
  LEFT JOIN LATERAL (SELECT k.band FROM onehr_gradeh_hod_agree k JOIN onehr_gradeh_hod_signoff s ON s.tenant_id = k.tenant_id
      AND s.cycle_id = k.cycle_id AND s.signed_by = k.agreed_by AND s.stage = k.axis
    WHERE k.tenant_id = app.current_tenant_id() AND k.cycle_id = wanted_cycle AND k.employment_id = w.employment_id AND k.axis = q.axis
    ORDER BY k.agreed_at DESC LIMIT 1) g ON true
  WHERE NOT w.shared AND COALESCE(v.band, g.band) IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_level(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- With two heads, the name is whoever has yet to submit.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_hod(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, axis text, hod_name text, needed boolean, submitted boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.employment_id, x.axis, COALESCE(string_agg(k.hod_name, ' and ' ORDER BY k.slot) FILTER (WHERE NOT d.done), string_agg(k.hod_name, ' and ' ORDER BY k.slot)), count(k.slot) > 0,
    count(k.slot) > 0 AND bool_and(d.done)
  FROM app.onehr_gradeh_bu_mine(wanted_cycle, wanted_company) m
  LEFT JOIN app.onehr_gradeh_hods(wanted_cycle) k ON k.employment_id = m.employment_id
  CROSS JOIN (VALUES ('pot'), ('perf')) AS x(axis)
  CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s JOIN app_user u ON u.tenant_id = s.tenant_id AND u.id = s.signed_by
      WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.stage = x.axis AND u.person_id = k.hod_person_id) AS done) d
  GROUP BY m.employment_id, x.axis
$$;--> statement-breakpoint
-- The BU CEO, the release and the results read that level.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_bands(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, axis text, lm_band text, hod_band text, bu_band text, moved boolean, remark text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT q.employment_id, q.axis, x.lm, v.band, COALESCE(b.band, f.band), b.id IS NOT NULL, b.remark
  FROM app.onehr_gradeh_bu_hod(wanted_cycle, wanted_company) q
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = q.employment_id
    AND r.lm_submitted_at IS NOT NULL
  CROSS JOIN LATERAL (SELECT CASE q.axis WHEN 'pot' THEN r.pot_band ELSE r.perf_band END AS lm) x
  LEFT JOIN app.onehr_gradeh_hod_level(wanted_cycle, NULL) v ON v.employment_id = q.employment_id AND v.axis = q.axis
  LEFT JOIN LATERAL (SELECT w.id, w.band, w.remark FROM onehr_gradeh_bu_move w WHERE w.tenant_id = app.current_tenant_id() AND w.cycle_id = wanted_cycle
    AND w.employment_id = q.employment_id AND w.axis = q.axis ORDER BY w.id DESC LIMIT 1) b ON true
  LEFT JOIN onehr_gradeh_bu_band f ON f.tenant_id = app.current_tenant_id() AND f.cycle_id = wanted_cycle AND f.company_id = wanted_company
    AND f.employment_id = q.employment_id AND f.axis = q.axis
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_standing(wanted_cycle uuid, wanted_company uuid, wanted_employment uuid)
  RETURNS TABLE (employment_id uuid, company_id uuid, axis text, band text, final boolean, submitted boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.employment_id, l.company_id, q.axis, COALESCE(z.band, b.band, f.band, v.band, x.lm), z.band IS NOT NULL, r.employment_id IS NOT NULL
  FROM app.onehr_gradeh_lines(wanted_cycle) l CROSS JOIN (VALUES ('perf'), ('pot')) q (axis)
  LEFT JOIN onehr_gradeh_record r ON r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = l.employment_id AND r.lm_submitted_at IS NOT NULL
  CROSS JOIN LATERAL (SELECT CASE q.axis WHEN 'pot' THEN r.pot_band ELSE r.perf_band END AS lm) x
  LEFT JOIN app.onehr_gradeh_hod_level(wanted_cycle, wanted_employment) v ON v.employment_id = l.employment_id AND v.axis = q.axis
  LEFT JOIN LATERAL (SELECT w.band FROM onehr_gradeh_bu_move w WHERE w.tenant_id = app.current_tenant_id() AND w.cycle_id = wanted_cycle
    AND w.employment_id = l.employment_id AND w.axis = q.axis ORDER BY w.id DESC LIMIT 1) b ON true
  LEFT JOIN onehr_gradeh_bu_band f ON f.tenant_id = app.current_tenant_id() AND f.cycle_id = wanted_cycle AND f.company_id = l.company_id
    AND f.employment_id = l.employment_id AND f.axis = q.axis
  LEFT JOIN LATERAL (SELECT m.band FROM onehr_gradeh_final_move m WHERE m.tenant_id = app.current_tenant_id() AND m.cycle_id = wanted_cycle
    AND m.employment_id = l.employment_id AND m.axis = q.axis ORDER BY m.id DESC LIMIT 1) z ON true
  WHERE (wanted_company IS NULL OR l.company_id = wanted_company) AND (wanted_employment IS NULL OR l.employment_id = wanted_employment)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_results(wanted_cycle uuid, wanted_item text, wanted_employment uuid)
  RETURNS TABLE (employment_id uuid, facts jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH c AS (SELECT app.current_tenant_id() AS t, app.onehr_ye_super() AS super,
      (SELECT x.status = 'closed' FROM review_cycle x WHERE x.tenant_id = app.current_tenant_id() AND x.id = wanted_cycle) AS closed),
  kept AS (SELECT k.employment_id, jsonb_object_agg(k.axis, k.band) AS bands, (array_agg(k.company_id ORDER BY k.axis))[1] AS company_id,
      max(k.released_at) AS released_at FROM app.onehr_gradeh_kept(wanted_cycle, wanted_employment) k GROUP BY k.employment_id),
  who AS (SELECT l.employment_id, COALESCE(CASE WHEN c.closed THEN k.company_id END, l.company_id) AS company_id, k.bands,
      CASE WHEN c.closed THEN k.released_at ELSE r.released_at END AS released_at
    FROM c CROSS JOIN app.onehr_gradeh_lines(wanted_cycle) l
    LEFT JOIN kept k ON k.employment_id = l.employment_id
    LEFT JOIN onehr_gradeh_release r ON r.tenant_id = c.t AND r.cycle_id = wanted_cycle AND r.company_id = l.company_id
    WHERE (wanted_employment IS NULL OR l.employment_id = wanted_employment)),
  mine AS (SELECT w.* FROM who w, c
    WHERE wanted_item IN ('gradeh.read', 'gradeh.download') AND (wanted_employment IS NULL OR wanted_item = 'gradeh.read')
      AND (w.released_at IS NOT NULL OR (NOT c.closed AND (c.super OR wanted_employment IS NOT NULL)))
      AND (c.super OR app.onehr_admin_ticked(wanted_item, w.employment_id))),
  level AS MATERIALIZED (SELECT * FROM app.onehr_gradeh_hod_level(wanted_cycle, wanted_employment))
  SELECT m.employment_id, jsonb_build_object(
    'released', m.released_at, 'signed', b.signed_at, 'submitted', d.lm_submitted_at,
    'kept', CASE WHEN m.released_at IS NOT NULL THEN m.bands END,
    'lm', jsonb_build_object('perf', d.perf_band, 'pot', d.pot_band),
    'hod', (SELECT jsonb_object_agg(q.axis, (SELECT h.band FROM level h WHERE h.employment_id = m.employment_id AND h.axis = q.axis))
      FROM (VALUES ('perf'), ('pot')) q (axis)),
    'bu', (SELECT jsonb_object_agg(q.axis, COALESCE(
      (SELECT w.band FROM onehr_gradeh_bu_move w WHERE w.tenant_id = c.t AND w.cycle_id = wanted_cycle AND w.employment_id = m.employment_id AND w.axis = q.axis ORDER BY w.id DESC LIMIT 1),
      (SELECT f.band FROM onehr_gradeh_bu_band f WHERE f.tenant_id = c.t AND f.cycle_id = wanted_cycle AND f.company_id = m.company_id AND f.employment_id = m.employment_id AND f.axis = q.axis)))
      FROM (VALUES ('perf'), ('pot')) q (axis)),
    'final', (SELECT jsonb_object_agg(q.axis, (SELECT z.band FROM onehr_gradeh_final_move z WHERE z.tenant_id = c.t AND z.cycle_id = wanted_cycle
        AND z.employment_id = m.employment_id AND z.axis = q.axis ORDER BY z.id DESC LIMIT 1)) FROM (VALUES ('perf'), ('pot')) q (axis)),
    'perfRating', d.perf_rating, 'potScore', d.pot_score, 'achievements', d.b_achievements, 'strengths', d.b_strengths, 'development', d.b_development,
    'promo', d.promo_nominate, 'promoReason', d.promo_reason,
    'ackSelf', (SELECT a.acknowledged_at FROM onehr_gradeh_ack_self a WHERE a.tenant_id = c.t AND a.cycle_id = wanted_cycle AND a.employment_id = m.employment_id),
    'ackPerson', (SELECT a.talked_on FROM onehr_gradeh_ack_in_person a WHERE a.tenant_id = c.t AND a.cycle_id = wanted_cycle AND a.employment_id = m.employment_id),
    'title', (SELECT p.title FROM app.onehr_assignment a JOIN "position" p ON p.tenant_id = a.tenant_id AND p.id = a.position_id
      WHERE a.tenant_id = c.t AND a.employment_id = m.employment_id AND a.superseded_at IS NULL AND a.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
        AND (a.valid_to IS NULL OR a.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY a.valid_from DESC, a.id LIMIT 1),
    'moves', COALESCE((SELECT jsonb_agg(jsonb_build_object('stage', v.stage, 'axis', v.axis, 'from', v.from_band, 'to', v.band, 'remark', v.remark, 'by',
        (SELECT n.full_name FROM app_user u JOIN person n ON n.tenant_id = u.tenant_id AND n.id = u.person_id WHERE u.tenant_id = c.t AND u.id = v.moved_by))
        ORDER BY v.moved_at, v.rank, v.id)
      FROM (SELECT 1 AS rank, 'hod' AS stage, x.id, x.axis, x.from_band, x.band, x.remark, x.moved_by, x.moved_at FROM onehr_gradeh_hod_move x WHERE x.tenant_id = c.t AND x.cycle_id = wanted_cycle AND x.employment_id = m.employment_id
        UNION ALL SELECT 2, 'bu', x.id, x.axis, x.from_band, x.band, x.remark, x.moved_by, x.moved_at FROM onehr_gradeh_bu_move x WHERE x.tenant_id = c.t AND x.cycle_id = wanted_cycle AND x.employment_id = m.employment_id
        UNION ALL SELECT 3, 'final', x.id, x.axis, x.from_band, x.band, x.remark, x.moved_by, x.moved_at FROM onehr_gradeh_final_move x WHERE x.tenant_id = c.t AND x.cycle_id = wanted_cycle AND x.employment_id = m.employment_id) v), '[]'::jsonb))
  FROM mine m CROSS JOIN c
  LEFT JOIN onehr_gradeh_record d ON d.tenant_id = c.t AND d.cycle_id = wanted_cycle AND d.employment_id = m.employment_id AND d.lm_submitted_at IS NOT NULL
  LEFT JOIN onehr_gradeh_bu_signoff b ON b.tenant_id = c.t AND b.cycle_id = wanted_cycle AND b.company_id = m.company_id
$$;--> statement-breakpoint
-- Everyone taking part with each head of department of theirs: the first as onehr_gradeh_lines has it, and the second when one is set.
CREATE FUNCTION app.onehr_gradeh_hod_lines(wanted_cycle uuid) RETURNS TABLE (employment_id uuid, company_id uuid, hod_employment_id uuid, hod_user uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH l AS MATERIALIZED (SELECT * FROM app.onehr_gradeh_lines(wanted_cycle))
  SELECT l.employment_id, l.company_id, l.hod_employment_id, l.hod_user FROM l
  UNION ALL
  SELECT l.employment_id, l.company_id, p.hod2_employment_id, u.id FROM l
  JOIN onehr_gradeh_person p ON p.tenant_id = app.current_tenant_id() AND p.cycle_id = wanted_cycle AND p.employment_id = l.employment_id
  JOIN employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
  JOIN employment k ON k.tenant_id = p.tenant_id AND k.id = p.hod2_employment_id AND k.person_id <> e.person_id
  JOIN app_user u ON u.tenant_id = k.tenant_id AND u.person_id = k.person_id
  WHERE u.id IS DISTINCT FROM l.hod_user
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_lines(uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- Reopening either head reaches everyone they review, as first or second; the other head's submission stays.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_reopen_state(wanted_cycle uuid, wanted_kind text, wanted_target uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); out jsonb; units uuid[]; mine uuid[];
BEGIN
  IF wanted_kind = 'lm' THEN
    IF NOT EXISTS (SELECT 1 FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.employment_id = wanted_target)
      OR NOT app.onehr_admin_ticked('gradeh.reopen', wanted_target) THEN RETURN NULL; END IF;
    SELECT jsonb_build_object('released', app.onehr_gradeh_released(wanted_cycle, wanted_target),
      'submittedAt', r.lm_submitted_at, 'version', r.version,
      'signerEmploymentId', (SELECT e.id FROM app_user u JOIN employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id
        WHERE u.tenant_id = t AND u.id = r.lm_submitted_by ORDER BY e.voided_at NULLS FIRST, e.terminated_on DESC NULLS FIRST LIMIT 1),
      'acknowledged', EXISTS (SELECT 1 FROM onehr_gradeh_ack_self a WHERE a.tenant_id = t AND a.cycle_id = wanted_cycle AND a.employment_id = wanted_target)
        OR EXISTS (SELECT 1 FROM onehr_gradeh_ack_in_person a WHERE a.tenant_id = t AND a.cycle_id = wanted_cycle AND a.employment_id = wanted_target),
      'agreed', (SELECT count(*) FROM onehr_gradeh_hod_agree g WHERE g.tenant_id = t AND g.cycle_id = wanted_cycle AND g.employment_id = wanted_target
        AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.signed_by = g.agreed_by AND s.stage = g.axis)))
    INTO out FROM onehr_gradeh_record r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_target;
    RETURN COALESCE(out, jsonb_build_object('released', app.onehr_gradeh_released(wanted_cycle, wanted_target), 'submittedAt', NULL));
  ELSIF wanted_kind = 'hod' THEN
    SELECT array_agg(l.employment_id), array_agg(DISTINCT l.company_id) INTO mine, units
      FROM app.onehr_gradeh_hod_lines(wanted_cycle) l WHERE l.hod_user = wanted_target;
    IF NOT app.onehr_ye_super() AND (mine IS NULL OR EXISTS (SELECT 1 FROM unnest(mine) m WHERE NOT app.onehr_admin_ticked('gradeh.reopen', m))
      OR EXISTS (SELECT 1 FROM unnest(units) c WHERE NOT app.onehr_gradeh_reopen_unit(wanted_cycle, c))) THEN RETURN NULL; END IF;
    RETURN jsonb_build_object(
      'released', EXISTS (SELECT 1 FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.company_id = ANY (units) AND app.onehr_gradeh_released(wanted_cycle, l.employment_id)),
      'signed', (SELECT COALESCE(jsonb_object_agg(s.stage, s.signed_at), '{}'::jsonb) FROM onehr_gradeh_hod_signoff s
        WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.signed_by = wanted_target),
      'people', COALESCE(cardinality(mine), 0),
      'units', (SELECT COALESCE(jsonb_agg(jsonb_build_object('companyId', c.id, 'name', c.legal_name, 'signedAt', s.signed_at) ORDER BY c.legal_name), '[]'::jsonb)
        FROM onehr_gradeh_bu_signoff s JOIN company c ON c.tenant_id = s.tenant_id AND c.id = s.company_id
        WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.company_id = ANY (units)),
      'own', (SELECT jsonb_build_object('pot', jsonb_build_array(count(*) FILTER (WHERE axis = 'pot'), max(at) FILTER (WHERE axis = 'pot')),
          'perf', jsonb_build_array(count(*) FILTER (WHERE axis = 'perf'), max(at) FILTER (WHERE axis = 'perf')))
        FROM (SELECT axis, moved_at AS at FROM onehr_gradeh_hod_move WHERE tenant_id = t AND cycle_id = wanted_cycle AND moved_by = wanted_target AND employment_id = ANY (mine)
          UNION ALL SELECT axis, agreed_at FROM onehr_gradeh_hod_agree WHERE tenant_id = t AND cycle_id = wanted_cycle AND agreed_by = wanted_target AND employment_id = ANY (mine)) x));
  ELSIF wanted_kind = 'bu' THEN
    IF NOT EXISTS (SELECT 1 FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.company_id = wanted_target)
      OR NOT app.onehr_gradeh_reopen_unit(wanted_cycle, wanted_target) THEN RETURN NULL; END IF;
    SELECT jsonb_build_object(
      'released', EXISTS (SELECT 1 FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.company_id = wanted_target AND app.onehr_gradeh_released(wanted_cycle, l.employment_id)),
      'name', (SELECT c.legal_name FROM company c WHERE c.tenant_id = t AND c.id = wanted_target),
      'moves', (SELECT count(*) FROM onehr_gradeh_bu_move m JOIN app.onehr_gradeh_lines(wanted_cycle) l ON l.employment_id = m.employment_id AND l.company_id = wanted_target
        WHERE m.tenant_id = t AND m.cycle_id = wanted_cycle),
      'signedAt', s.signed_at, 'signerEmploymentId', s.employment_id)
      INTO out FROM (SELECT 1) one LEFT JOIN (SELECT b.signed_at, (SELECT e.id FROM app_user u JOIN employment e ON e.tenant_id = u.tenant_id AND e.person_id = u.person_id
          WHERE u.tenant_id = t AND u.id = b.signed_by ORDER BY e.voided_at NULLS FIRST, e.terminated_on DESC NULLS FIRST LIMIT 1) AS employment_id
        FROM onehr_gradeh_bu_signoff b WHERE b.tenant_id = t AND b.cycle_id = wanted_cycle AND b.company_id = wanted_target) s ON true;
    RETURN out;
  END IF;
  RAISE EXCEPTION 'That is not something to reopen.';
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_reopen_levels(wanted_cycle uuid, wanted_employment uuid) RETURNS TABLE (kind text, target uuid, holder uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT 'lm', wanted_employment, NULL::uuid FROM onehr_gradeh_record r
    WHERE r.tenant_id = app.current_tenant_id() AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_employment AND r.lm_submitted_at IS NOT NULL
      AND app.onehr_admin_ticked('gradeh.reopen', wanted_employment)
  UNION ALL
  SELECT 'hod', l.hod_user, l.hod_employment_id FROM app.onehr_gradeh_hod_lines(wanted_cycle) l
    WHERE l.employment_id = wanted_employment AND app.onehr_admin_ticked('gradeh.reopen', wanted_employment)
      AND EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.signed_by = l.hod_user)
  UNION ALL
  SELECT 'bu', l.company_id, NULL::uuid FROM app.onehr_gradeh_lines(wanted_cycle) l
    JOIN onehr_gradeh_bu_signoff s ON s.tenant_id = app.current_tenant_id() AND s.cycle_id = wanted_cycle AND s.company_id = l.company_id
    WHERE l.employment_id = wanted_employment AND app.onehr_admin_ticked('gradeh.reopen', wanted_employment)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_gradeh_reopen(wanted_cycle uuid, wanted_kind text, wanted_target uuid, wanted_part text, seen jsonb, fresh boolean) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); me uuid := app.current_user_id(); now_state jsonb; stages text[]; units uuid[]; mine uuid[]; c uuid; saved jsonb;
BEGIN
  IF t IS NULL OR me IS NULL OR fresh IS NULL OR wanted_kind IS NULL OR wanted_kind NOT IN ('lm', 'hod', 'bu') THEN RAISE EXCEPTION 'That is not something to reopen.'; END IF;
  IF wanted_kind = 'hod' AND (wanted_part IS NULL OR wanted_part NOT IN ('pot', 'perf', 'both')) THEN
    RAISE EXCEPTION 'Say which part to reopen: Potential, Performance or both.';
  END IF;
  PERFORM 1 FROM review_cycle r WHERE r.tenant_id = t AND r.id = wanted_cycle AND r.status::text IN ('open', 'calibration') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grade H Appraisal is not running on the active cycle.'; END IF;
  -- The same locks the leaders' own writers take, always in this order.
  IF wanted_kind = 'lm' THEN
    PERFORM 1 FROM onehr_gradeh_record r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_target FOR UPDATE;
  ELSIF wanted_kind = 'hod' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('onehr-gradeh-hod:' || wanted_cycle::text || ':' || wanted_target::text, 0));
    SELECT array_agg(DISTINCT l.company_id ORDER BY l.company_id), array_agg(l.employment_id) INTO units, mine
      FROM app.onehr_gradeh_hod_lines(wanted_cycle) l WHERE l.hod_user = wanted_target;
    FOREACH c IN ARRAY COALESCE(units, '{}') LOOP PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, c); END LOOP;
  ELSE
    PERFORM app.onehr_gradeh_bu_lock(wanted_cycle, wanted_target);
  END IF;
  now_state := app.onehr_gradeh_reopen_state(wanted_cycle, wanted_kind, wanted_target);
  IF now_state IS NULL THEN
    IF wanted_kind = 'lm' THEN RAISE EXCEPTION 'That person is not on the Grade H list for this cycle.'; END IF;
    RAISE EXCEPTION 'That sign-off reaches people outside your group or units, so you can''t reopen it.';
  END IF;
  IF (now_state ->> 'released')::boolean THEN RAISE EXCEPTION 'The results are out, so nothing in this cycle can be reopened.'; END IF;
  stages := CASE WHEN wanted_part = 'perf' THEN ARRAY['perf'] ELSE ARRAY['pot', 'perf'] END;
  IF wanted_kind IN ('lm', 'bu') AND now_state ->> 'submittedAt' IS NULL AND now_state ->> 'signedAt' IS NULL
    OR wanted_kind = 'hod' AND NOT (now_state -> 'signed') ?| stages THEN RAISE EXCEPTION 'Nothing to reopen: it has not been submitted.'; END IF;
  IF now_state IS DISTINCT FROM seen THEN RAISE EXCEPTION 'This page is out of date. Open it again.'; END IF;

  IF wanted_kind = 'lm' THEN
    IF fresh THEN
      SELECT jsonb_build_object('record', to_jsonb(r),
        'kpi', (SELECT COALESCE(jsonb_agg(to_jsonb(k)), '[]') FROM onehr_gradeh_kpi_entry k WHERE k.tenant_id = t AND k.cycle_id = wanted_cycle AND k.employment_id = wanted_target),
        'ratings', (SELECT COALESCE(jsonb_agg(to_jsonb(k)), '[]') FROM onehr_gradeh_rating k WHERE k.tenant_id = t AND k.cycle_id = wanted_cycle AND k.employment_id = wanted_target),
        'answers', (SELECT COALESCE(jsonb_agg(to_jsonb(k)), '[]') FROM onehr_gradeh_lp_answer k WHERE k.tenant_id = t AND k.cycle_id = wanted_cycle AND k.employment_id = wanted_target))
        INTO saved FROM onehr_gradeh_record r WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_target;
      INSERT INTO onehr_gradeh_reopen_copy (tenant_id, cycle_id, kind, target, saved_by, reopened_by, saved)
        SELECT t, wanted_cycle, 'lm', wanted_target, r.lm_submitted_by, me, saved FROM onehr_gradeh_record r
        WHERE r.tenant_id = t AND r.cycle_id = wanted_cycle AND r.employment_id = wanted_target;
      UPDATE onehr_gradeh_kpi_entry SET lm_pct = NULL, lm_reason = NULL, lm_rating = NULL, lm_at = NULL
        WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
      DELETE FROM onehr_gradeh_rating WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
      DELETE FROM onehr_gradeh_lp_answer WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
    END IF;
    DELETE FROM onehr_gradeh_ack_self WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
    DELETE FROM onehr_gradeh_ack_in_person WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
    UPDATE onehr_gradeh_record SET lm_submitted_at = NULL, lm_submitted_by = NULL, version = version + 1, updated_at = now(), updated_by = me,
        b_achievements = CASE WHEN NOT fresh THEN b_achievements END, b_strengths = CASE WHEN NOT fresh THEN b_strengths END,
        b_development = CASE WHEN NOT fresh THEN b_development END, promo_nominate = CASE WHEN NOT fresh THEN promo_nominate END,
        promo_reason = CASE WHEN NOT fresh THEN promo_reason END, conversation_held = conversation_held AND NOT fresh,
        perf_value = CASE WHEN NOT fresh THEN perf_value END, perf_rating = CASE WHEN NOT fresh THEN perf_rating END,
        perf_band = CASE WHEN NOT fresh THEN perf_band END, pot_score = CASE WHEN NOT fresh THEN pot_score END,
        pot_band = CASE WHEN NOT fresh THEN pot_band END
      WHERE tenant_id = t AND cycle_id = wanted_cycle AND employment_id = wanted_target;
    -- A tick was given on the old band. A head of department who has submitted that stage keeps theirs.
    DELETE FROM onehr_gradeh_hod_agree g WHERE g.tenant_id = t AND g.cycle_id = wanted_cycle AND g.employment_id = wanted_target
      AND NOT EXISTS (SELECT 1 FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.signed_by = g.agreed_by AND s.stage = g.axis);
    RETURN now_state;
  END IF;

  IF wanted_kind = 'bu' THEN
    units := ARRAY[wanted_target];
    SELECT array_agg(l.employment_id) INTO mine FROM app.onehr_gradeh_lines(wanted_cycle) l WHERE l.company_id = wanted_target;
  END IF;
  IF fresh THEN
    IF wanted_kind = 'hod' THEN
      SELECT jsonb_build_object(
        'moves', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM onehr_gradeh_hod_move m WHERE m.tenant_id = t AND m.cycle_id = wanted_cycle
          AND m.moved_by = wanted_target AND m.axis = ANY (stages) AND m.employment_id = ANY (mine)),
        'agreed', (SELECT jsonb_agg(to_jsonb(g)) FROM onehr_gradeh_hod_agree g WHERE g.tenant_id = t AND g.cycle_id = wanted_cycle
          AND g.agreed_by = wanted_target AND g.axis = ANY (stages) AND g.employment_id = ANY (mine))) INTO saved;
      DELETE FROM onehr_gradeh_hod_move m WHERE m.tenant_id = t AND m.cycle_id = wanted_cycle AND m.moved_by = wanted_target AND m.axis = ANY (stages) AND m.employment_id = ANY (mine);
      DELETE FROM onehr_gradeh_hod_agree g WHERE g.tenant_id = t AND g.cycle_id = wanted_cycle AND g.agreed_by = wanted_target AND g.axis = ANY (stages) AND g.employment_id = ANY (mine);
    ELSE
      SELECT jsonb_build_object(
        'moves', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM onehr_gradeh_bu_move m WHERE m.tenant_id = t AND m.cycle_id = wanted_cycle AND m.employment_id = ANY (mine)),
        'agreed', (SELECT jsonb_agg(to_jsonb(b)) FROM onehr_gradeh_bu_band b WHERE b.tenant_id = t AND b.cycle_id = wanted_cycle AND b.company_id = wanted_target)) INTO saved;
      DELETE FROM onehr_gradeh_bu_move m WHERE m.tenant_id = t AND m.cycle_id = wanted_cycle AND m.employment_id = ANY (mine);
    END IF;
    -- Nothing removed, nothing to copy.
    IF jsonb_strip_nulls(saved) <> '{}'::jsonb THEN
      INSERT INTO onehr_gradeh_reopen_copy (tenant_id, cycle_id, kind, part, target, saved_by, reopened_by, saved)
        VALUES (t, wanted_cycle, wanted_kind, CASE WHEN wanted_kind = 'hod' THEN wanted_part END, wanted_target,
          CASE WHEN wanted_kind = 'hod' THEN wanted_target
            ELSE (SELECT s.signed_by FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.company_id = wanted_target) END, me, saved);
    END IF;
  END IF;
  IF wanted_kind = 'hod' THEN
    DELETE FROM onehr_gradeh_hod_signoff s WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.signed_by = wanted_target AND s.stage = ANY (stages);
  END IF;
  -- The agreed bands stand only while the unit is signed off; signing again writes them anew.
  DELETE FROM onehr_gradeh_bu_band b WHERE b.tenant_id = t AND b.cycle_id = wanted_cycle AND b.company_id = ANY (units);
  DELETE FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = t AND s.cycle_id = wanted_cycle AND s.company_id = ANY (units);
  RETURN now_state;
END $$;--> statement-breakpoint
-- Every level above now reads the blend, so a second head can be set.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_two_hods_ready() RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT true $$;
