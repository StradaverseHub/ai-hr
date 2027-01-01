-- What a plan still had open when the signing froze it. Source: OneHR, source_module_admin (freeze_plan, its snapshot). The plan check is one rule in
-- TypeScript (csf-plan-check.ts), so the freeze leaves the list empty and whoever caused it fills it before the same transaction ends
-- (csf-frozen-gaps.ts): what was open comes from the plan as it was frozen, and a freeze that is undone keeps nothing. Functions only.
-- The settle, as 19820 left it, but a plan frozen again starts with no list.
CREATE OR REPLACE FUNCTION app.onehr_csf_settle(grp uuid, year integer, actor integer, stamp_role text DEFAULT NULL, stamp_unit uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  p record;
  ec record;
  no_bg boolean := app.onehr_csf_bg_skipped(grp, year);
  no_bu boolean;
  want text;
  dated integer;
  said text := CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END;
  own uuid := CASE stamp_role WHEN 'bu' THEN app.onehr_csf_plan_unit(grp, stamp_unit, year) END;
  mine boolean;
  approver uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', app.current_tenant_id(), grp, year), 0));
  SELECT s.person_id INTO ec FROM public.onehr_csf_sign s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.company_id IS NULL AND s.fy = year AND s.role = 'ec' AND s.cleared_at IS NULL;
  FOR p IN SELECT g.id, g.company_id, g.status FROM app.onehr_csf_group_plans(grp, year) g WHERE g.status <> 'frozen' ORDER BY g.company_id LOOP
    -- a signature stamps its own unit, or every unit still open in its group; another unit moves only once the approver has signed
    mine := coalesce(CASE stamp_role WHEN 'bu' THEN p.company_id = own ELSE stamp_role IS NOT NULL AND (stamp_unit IS NULL OR p.company_id = stamp_unit) END, false);
    CONTINUE WHEN NOT mine AND ec.person_id IS NULL;
    -- a line being changed finishes first, so what is signed is what is frozen
    PERFORM 1 FROM public.onehr_csf_plan x WHERE x.tenant_id = app.current_tenant_id() AND x.id = p.id FOR UPDATE;
    -- a co-signed plan takes its BU CEO stamp from the last co-signer, not before
    IF mine AND (stamp_role <> 'bu' OR app.onehr_csf_bu_done(grp, p.company_id, year)) THEN
      UPDATE public.onehr_csf_plan x SET
        signed_bu_by = CASE stamp_role WHEN 'bu' THEN actor ELSE x.signed_bu_by END, signed_bu_at = CASE stamp_role WHEN 'bu' THEN now() ELSE x.signed_bu_at END,
        signed_gceo_by = CASE stamp_role WHEN 'gceo' THEN actor ELSE x.signed_gceo_by END, signed_gceo_at = CASE stamp_role WHEN 'gceo' THEN now() ELSE x.signed_gceo_at END,
        signed_ec_by = CASE stamp_role WHEN 'ec' THEN actor ELSE x.signed_ec_by END, signed_ec_at = CASE stamp_role WHEN 'ec' THEN now() ELSE x.signed_ec_at END,
        updated_at = now()
      WHERE x.tenant_id = app.current_tenant_id() AND x.id = p.id;
    END IF;
    no_bu := NOT app.onehr_csf_bu_step(grp, p.company_id, year);
    want := app.onehr_csf_restate(grp, year, p.id, actor);
    -- the approver's signature that counts for this unit: none while they owe it again
    approver := (SELECT c.user_id FROM app.onehr_csf_sign_counts(grp, p.company_id, year, 'ec') c);
    -- the approver's signature alone, with no CEO below to sign, freezes nothing; a unit with branches waits for theirs
    CONTINUE WHEN want <> 'signed' OR approver IS NULL OR (no_bg AND no_bu) OR NOT app.onehr_csf_branch_done(grp, p.company_id, year);
    UPDATE public.onehr_csf_action a SET original_start_on = a.start_on, original_end_on = a.end_on WHERE a.tenant_id = app.current_tenant_id() AND a.plan_id = p.id;
    GET DIAGNOSTICS dated = ROW_COUNT;
    UPDATE public.onehr_csf_kpi k SET target_signed = CASE WHEN k.target IS NULL THEN 0 ELSE 1 END WHERE k.tenant_id = app.current_tenant_id() AND k.plan_id = p.id;
    UPDATE public.onehr_csf_plan x SET status = 'frozen', frozen_by = approver, frozen_at = now(), frozen_gaps = NULL, updated_at = now() WHERE x.tenant_id = app.current_tenant_id() AND x.id = p.id;
    INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
      VALUES (app.current_tenant_id(), actor, 'csf_plan_status', app.onehr_csf_plan_tag(p.id) || format(' · status: signed -> frozen · frozen by the commitment signing; %s action plan(s): start and end dates kept as their original dates', dated) || said);
  END LOOP;
END
$$;--> statement-breakpoint
-- The plans this very transaction has frozen and not yet listed, each with what the plan check reads: its live lines only, in the check's order.
CREATE FUNCTION app.onehr_csf_just_frozen() RETURNS TABLE (id integer, data jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id, jsonb_build_object(
    'plan', jsonb_build_object('id', p.id, 'businessGroup', g.legal_name, 'company', c.legal_name, 'fy', p.fy, 'status', p.status,
      'signedBuAt', p.signed_bu_at, 'signedGceoAt', p.signed_gceo_at, 'signedEcAt', p.signed_ec_at),
    'facs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'number', f.number, 'name', f.name, 'weight', f.weight, 'groupStdFy', f.group_std_fy)
      ORDER BY f.sort, f.number), '[]') FROM public.onehr_csf_factor f WHERE f.tenant_id = p.tenant_id AND f.plan_id = p.id AND f.archived_at IS NULL),
    'kpis', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'factorId', k.factor_id, 'number', k.number, 'name', k.name, 'direction', k.direction, 'isGate', k.is_gate,
      'threshold', k.threshold, 'target', k.target, 'stretch', k.stretch, 'weight', k.weight, 'ownerUserId', k.owner_person_id, 'unit', k.unit, 'baseline', k.baseline,
      'definition', k.definition, 'sourceSystem', k.source_system, 'groupStdOrd', k.group_std_ord, 'baselineCheckedAt', k.baseline_checked_at,
      'groupUnitWeight', k.group_unit_weight, 'groupUnitOwn', k.group_unit_own::integer, 'ownerRoleText', k.owner_role_text)
      ORDER BY k.sort, k.number COLLATE "C"), '[]') FROM public.onehr_csf_kpi k
      WHERE k.tenant_id = p.tenant_id AND k.plan_id = p.id AND k.parent_kpi_id IS NULL AND k.archived_at IS NULL),
    'aps', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'factorId', a.factor_id, 'number', a.number, 'name', a.name, 'ownerUserId', a.owner_person_id,
      'startOn', a.start_on, 'endOn', a.end_on, 'kpiId', a.kpi_id, 'weight', a.weight) ORDER BY a.sort, a.id), '[]') FROM public.onehr_csf_action a
      WHERE a.tenant_id = p.tenant_id AND a.plan_id = p.id AND a.archived_at IS NULL),
    'inds', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'ownerUserId', i.owner_person_id, 'escalateToUserId', i.escalate_person_id)
      ORDER BY i.sort, i.id), '[]') FROM public.onehr_csf_indicator i WHERE i.tenant_id = p.tenant_id AND i.plan_id = p.id AND i.archived_at IS NULL),
    -- a KPI made of parts also carries the months of the parts that count
    'phased', (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_array(coalesce(k.parent_kpi_id, k.id), m.month)), '[]') FROM public.onehr_csf_kpi k
      JOIN public.onehr_csf_kpi_month m ON m.tenant_id = k.tenant_id AND m.kpi_id = k.id AND m.plan_month IS NOT NULL
      WHERE k.tenant_id = p.tenant_id AND k.plan_id = p.id AND k.archived_at IS NULL AND (k.parent_kpi_id IS NULL OR k.part_role IN ('scored', 'total'))),
    'active', (SELECT coalesce(jsonb_agg(o.id), '[]') FROM public.onehr_ye_person o WHERE o.tenant_id = p.tenant_id AND o.left_at IS NULL AND (
      EXISTS (SELECT 1 FROM public.onehr_csf_kpi k WHERE k.tenant_id = p.tenant_id AND k.plan_id = p.id AND k.archived_at IS NULL AND k.owner_person_id = o.id)
      OR EXISTS (SELECT 1 FROM public.onehr_csf_action a WHERE a.tenant_id = p.tenant_id AND a.plan_id = p.id AND a.archived_at IS NULL AND a.owner_person_id = o.id)
      OR EXISTS (SELECT 1 FROM public.onehr_csf_indicator i WHERE i.tenant_id = p.tenant_id AND i.plan_id = p.id AND i.archived_at IS NULL AND i.owner_person_id = o.id))))
  FROM public.onehr_csf_plan p JOIN public.company c ON c.tenant_id = p.tenant_id AND c.id = p.company_id
  JOIN public.company g ON g.tenant_id = c.tenant_id AND g.id = coalesce(c.parent_company_id, c.id)
  WHERE p.tenant_id = app.current_tenant_id() AND p.status = 'frozen' AND p.frozen_at = now() AND p.frozen_gaps IS NULL
  ORDER BY p.id
$$;--> statement-breakpoint
-- Keeps one of those plans' list, once: pairs of a check's code and the line it is about. The freeze's own row says how many there were.
CREATE FUNCTION app.onehr_csf_keep_gaps(plan integer, gaps jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t uuid := app.current_tenant_id();
  n integer;
  kept constant text := 'start and end dates kept as their original dates';
BEGIN
  IF gaps IS NULL OR jsonb_typeof(gaps) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(gaps) g
    WHERE CASE WHEN jsonb_typeof(g) = 'array' THEN jsonb_array_length(g) <> 2 OR jsonb_typeof(g -> 0) <> 'string' OR jsonb_typeof(g -> 1) <> 'string' ELSE true END) THEN
    RAISE EXCEPTION 'A frozen plan keeps its open gaps as pairs of code and line.' USING ERRCODE = '22023';
  END IF;
  n := jsonb_array_length(gaps);
  UPDATE public.onehr_csf_plan x SET frozen_gaps = gaps WHERE x.tenant_id = t AND x.id = plan AND x.status = 'frozen' AND x.frozen_at = now() AND x.frozen_gaps IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only a plan frozen just now takes its open gaps, and only once.' USING ERRCODE = '42501'; END IF;
  IF n = 0 THEN RETURN; END IF;
  UPDATE public.onehr_ye_activity_log l SET detail = replace(l.detail, kept, kept || format('; frozen with %s open gap%s, listed on the signed copy', n, CASE WHEN n = 1 THEN '' ELSE 's' END))
    WHERE l.tenant_id = t AND l.id = (SELECT max(r.id) FROM public.onehr_ye_activity_log r WHERE r.tenant_id = t AND r.action = 'csf_plan_status'
      AND starts_with(r.detail, app.onehr_csf_plan_tag(plan) || ' · status: signed -> frozen'));
  IF NOT FOUND THEN RAISE EXCEPTION 'The freeze has no audit row to note its open gaps on.'; END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_just_frozen(), app.onehr_csf_keep_gaps(integer, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_just_frozen(), app.onehr_csf_keep_gaps(integer, jsonb) TO ai_hr_app;
