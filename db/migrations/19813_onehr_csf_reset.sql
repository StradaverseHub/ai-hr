-- OneHR CSF: the super admin's Reset of the signing. One unit at a time, for the people chosen, or the group's own signature.
-- It clears what they agreed and signed (kept on record with who, when and why); a plan the approver's signing froze goes back to draft.
-- The BG CEO and the Group approver then owe that one unit (19812); every other signature stands. All of it happens, or none.

-- Which check-in data a plan already has, in the words a refusal shows. The CSF check-in is not built, so none; its tables add themselves here.
CREATE FUNCTION app.onehr_csf_checkin_has(plan integer) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ SELECT '{}'::text[] $$;--> statement-breakpoint
-- Why a frozen plan can't go back to draft; NULL when it can.
CREATE FUNCTION app.onehr_csf_unfreeze_blockers(plan integer) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT nullif(concat_ws('; ', CASE WHEN p.rebaselined_at IS NOT NULL THEN 'its action plan dates were re-baselined' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.onehr_csf_plan v WHERE v.tenant_id = p.tenant_id AND v.company_id = p.company_id AND v.fy = p.fy AND v.version > p.version) THEN 'a later version exists' END,
    (SELECT string_agg('it already has ' || h, '; ') FROM unnest(app.onehr_csf_checkin_has(p.id)) h)), '')
  FROM public.onehr_csf_plan p WHERE p.tenant_id = app.current_tenant_id() AND p.id = plan
$$;--> statement-breakpoint
-- The approver's signing froze the plan: by the person who signed, at or after that signature.
CREATE FUNCTION app.onehr_csf_frozen_by(plan public.onehr_csf_plan, sign public.onehr_csf_sign) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((plan).frozen_by = (sign).user_id AND (plan).frozen_at >= (sign).signed_at, false)
$$;--> statement-breakpoint
-- Takes one role's stamp off a plan, a frozen one back to draft, and works its status out again.
CREATE FUNCTION app.onehr_csf_unstamp(grp uuid, year integer, plan integer, as_role text, actor integer, note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
BEGIN
  IF EXISTS (SELECT 1 FROM public.onehr_csf_plan x WHERE x.tenant_id = me AND x.id = plan AND x.status = 'frozen') THEN
    UPDATE public.onehr_csf_plan x SET status = 'draft', frozen_by = NULL, frozen_at = NULL, updated_at = now() WHERE x.tenant_id = me AND x.id = plan;
    UPDATE public.onehr_csf_kpi k SET target_signed = NULL WHERE k.tenant_id = me AND k.plan_id = plan;
    INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail) VALUES (me, actor, 'csf_plan_status', format('plan:%s · status: frozen -> draft · %s', plan, note)
      || CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
  END IF;
  UPDATE public.onehr_csf_plan x SET
    signed_bu_by = CASE WHEN as_role <> 'bu' THEN x.signed_bu_by END, signed_bu_at = CASE WHEN as_role <> 'bu' THEN x.signed_bu_at END,
    signed_gceo_by = CASE WHEN as_role <> 'gceo' THEN x.signed_gceo_by END, signed_gceo_at = CASE WHEN as_role <> 'gceo' THEN x.signed_gceo_at END,
    signed_ec_by = CASE WHEN as_role <> 'ec' THEN x.signed_ec_by END, signed_ec_at = CASE WHEN as_role <> 'ec' THEN x.signed_ec_at END, updated_at = now()
  WHERE x.tenant_id = me AND x.id = plan;
  PERFORM app.onehr_csf_restate(grp, year, plan, actor);
END
$$;--> statement-breakpoint
-- The BG CEO's or the approver's signature stops counting for one unit, which they then owe. The only writer of an owed row.
CREATE FUNCTION app.onehr_csf_owe(grp uuid, unit uuid, year integer, as_role text, why text, actor integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  p public.onehr_csf_plan;
  eff public.onehr_csf_sign;
  ec public.onehr_csf_sign;
  stop text;
BEGIN
  SELECT * INTO p FROM app.onehr_csf_group_plans(grp, year) g WHERE g.company_id = unit;
  SELECT * INTO eff FROM app.onehr_csf_sign_counts(grp, unit, year, as_role);
  IF p.id IS NULL OR eff.id IS NULL THEN RAISE EXCEPTION 'The page is out of date: someone on it has changed. Reload and try again. Nothing was changed.' USING ERRCODE = '42501'; END IF;
  IF p.status = 'frozen' THEN
    SELECT * INTO ec FROM app.onehr_csf_sign_counts(grp, unit, year, 'ec');
    IF NOT app.onehr_csf_frozen_by(p, ec) THEN
      RAISE EXCEPTION 'This unit''s plan was frozen the earlier way, not by the signing, so its signatures can''t be reset here. Nothing was changed.' USING ERRCODE = '42501';
    END IF;
    stop := app.onehr_csf_unfreeze_blockers(p.id);
    IF stop IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot reset: a frozen plan cannot go back (%: %). Nothing was changed.', (SELECT c.legal_name FROM public.company c WHERE c.tenant_id = p.tenant_id AND c.id = unit), stop USING ERRCODE = '42501';
    END IF;
  END IF;
  IF eff.company_id IS NOT NULL THEN
    UPDATE public.onehr_csf_sign s SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = why WHERE s.tenant_id = eff.tenant_id AND s.id = eff.id;
  END IF;
  INSERT INTO public.onehr_csf_owed (tenant_id, group_id, company_id, fy, role, sign_id, person_id, signed_at, cleared_by, reason)
    VALUES (eff.tenant_id, grp, unit, year, as_role, eff.id, eff.person_id, eff.signed_at, app.current_user_id(), why);
  PERFORM app.onehr_csf_unstamp(grp, year, p.id, as_role, actor, 'un-frozen by the Reset');
END
$$;--> statement-breakpoint
-- One stored signature taken back, and what rests on it. A unit's BU CEO or co-signer (unit = their own company), or a group role for the whole group (unit NULL).
CREATE FUNCTION app.onehr_csf_reopen(grp uuid, unit uuid, year integer, as_role text, why text, actor integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  pu uuid := CASE WHEN unit IS NOT NULL THEN coalesce(app.onehr_csf_plan_unit(grp, unit, year), unit) END;
  p public.onehr_csf_plan;
  ec public.onehr_csf_sign;
  own public.onehr_csf_sign;
  back integer[] := '{}';
  stop text;
  stops text;
  k integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.onehr_csf_sign s WHERE s.tenant_id = me AND s.group_id = grp AND s.company_id IS NOT DISTINCT FROM unit AND s.fy = year AND s.role = as_role AND s.cleared_at IS NULL) THEN
    RAISE EXCEPTION 'There is no signature to reopen here.' USING ERRCODE = '42501';
  END IF;
  IF as_role = 'bu' THEN SELECT * INTO ec FROM app.onehr_csf_sign_counts(grp, pu, year, 'ec');
  ELSE SELECT * INTO ec FROM public.onehr_csf_sign s WHERE s.tenant_id = me AND s.group_id = grp AND s.company_id IS NULL AND s.fy = year AND s.role = 'ec' AND s.cleared_at IS NULL; END IF;
  FOR p IN SELECT * FROM app.onehr_csf_group_plans(grp, year) g WHERE (as_role <> 'bu' OR g.company_id = pu) AND (as_role <> 'gceo' OR g.signed_gceo_at IS NOT NULL OR g.status <> 'frozen') ORDER BY g.company_id LOOP
    IF p.status = 'frozen' THEN
      -- a plan frozen the earlier way is left alone
      SELECT * INTO own FROM public.onehr_csf_sign s WHERE s.tenant_id = me AND s.group_id = grp AND s.company_id = p.company_id AND s.fy = year AND s.role = 'ec' AND s.cleared_at IS NULL;
      CONTINUE WHEN ec.id IS NULL OR NOT (app.onehr_csf_frozen_by(p, ec) OR as_role <> 'bu' AND app.onehr_csf_frozen_by(p, own));
      stop := app.onehr_csf_unfreeze_blockers(p.id);
      IF stop IS NOT NULL THEN stops := concat_ws(' | ', stops, (SELECT c.legal_name FROM public.company c WHERE c.tenant_id = me AND c.id = p.company_id) || ': ' || stop); END IF;
    END IF;
    back := back || p.id;
  END LOOP;
  IF stops IS NOT NULL THEN RAISE EXCEPTION 'Cannot reopen: a frozen plan cannot go back (%). Nothing was changed.', stops USING ERRCODE = '42501'; END IF;
  UPDATE public.onehr_csf_sign s SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = why
    WHERE s.tenant_id = me AND s.group_id = grp AND s.fy = year AND s.role = as_role AND s.cleared_at IS NULL AND (as_role <> 'bu' OR s.company_id = unit);
  UPDATE public.onehr_csf_tick t SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = why
    WHERE t.tenant_id = me AND t.group_id = grp AND t.company_id IS NOT DISTINCT FROM unit AND t.fy = year AND t.role = as_role AND t.cleared_at IS NULL;
  UPDATE public.onehr_csf_owed o SET closed_at = now(), closed_how = 'reopened'
    WHERE o.tenant_id = me AND o.group_id = grp AND o.fy = year AND o.role = as_role AND o.closed_at IS NULL;
  -- with no BG CEO signature standing, only the seated BG CEO's agree is worth keeping
  IF NOT app.onehr_csf_signed_group(grp, year, 'gceo') THEN
    UPDATE public.onehr_csf_tick t SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = why
      WHERE t.tenant_id = me AND t.group_id = grp AND t.company_id IS NULL AND t.fy = year AND t.role = 'gceo' AND t.cleared_at IS NULL
        AND t.person_id IS DISTINCT FROM (SELECT min(h) FROM unnest(app.onehr_csf_seated('bg_ceo', grp)) h);
  END IF;
  FOREACH k IN ARRAY back LOOP PERFORM app.onehr_csf_unstamp(grp, year, k, as_role, actor, 'un-frozen by the Reopen'); END LOOP;
END
$$;--> statement-breakpoint
-- The one door. unit = the plan's unit and keys 'bu:<company id>', 'bm:<branch>', 'gceo', 'ec'; or unit NULL and 'gceo' or 'ec' for the group's own signature.
CREATE FUNCTION app.onehr_csf_reset(grp uuid, unit uuid, year integer, keys text[], reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
  actor integer := app.onehr_csf_signer();
  why text := btrim(coalesce(reason, ''));
  pu uuid;
  k text;
  co uuid;
  agreed boolean;
  gone text := 'The page is out of date: someone on it has changed. Reload and try again. Nothing was changed.';
  who text[] := '{}';
BEGIN
  IF NOT app.onehr_ye_super() THEN RAISE EXCEPTION 'Only the super admin can reset the signing.' USING ERRCODE = '42501'; END IF;
  IF why = '' THEN RAISE EXCEPTION 'A reason is required.' USING ERRCODE = '42501'; END IF;
  IF char_length(why) > 500 THEN RAISE EXCEPTION 'A reason is % characters; the most is 500. Shorten it.', char_length(why) USING ERRCODE = '42501'; END IF;
  IF NOT coalesce(grp = ANY (app.onehr_csf_sign_groups()), false) THEN RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
  IF coalesce(cardinality(keys), 0) = 0 THEN RAISE EXCEPTION 'Choose who signs again.' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', me, grp, year), 0));
  IF unit IS NOT NULL THEN
    pu := app.onehr_csf_plan_unit(grp, unit, year);
    IF pu IS NULL THEN RAISE EXCEPTION 'This unit has no CSF plan for FY%.', year USING ERRCODE = '42501'; END IF;
  END IF;
  -- a line being changed finishes first
  PERFORM 1 FROM public.onehr_csf_plan x WHERE x.tenant_id = me AND x.id IN (SELECT g.id FROM app.onehr_csf_group_plans(grp, year) g WHERE pu IS NULL OR g.company_id = pu) ORDER BY x.id FOR UPDATE;
  FOREACH k IN ARRAY keys LOOP
    IF k IN ('gceo', 'ec') THEN
      IF pu IS NULL THEN PERFORM app.onehr_csf_reopen(grp, NULL, year, k, why, actor); ELSE PERFORM app.onehr_csf_owe(grp, pu, year, k, why, actor); END IF;
      who := who || CASE k WHEN 'gceo' THEN 'BG CEO' ELSE 'Group approver' END;
    ELSIF pu IS NOT NULL AND k ~ '^bu:[0-9a-f-]{36}$' THEN
      co := substr(k, 4)::uuid;
      IF co <> pu AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_cosigner s WHERE s.tenant_id = me AND s.plan_company_id = pu AND s.member_company_id = co) THEN RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
      agreed := EXISTS (SELECT 1 FROM public.onehr_csf_tick t WHERE t.tenant_id = me AND t.group_id = grp AND t.company_id = co AND t.fy = year AND t.role = 'bu' AND t.cleared_at IS NULL);
      IF app.onehr_csf_signed(grp, co, year, 'bu') THEN PERFORM app.onehr_csf_reopen(grp, co, year, 'bu', why, actor);
      ELSIF agreed THEN
        UPDATE public.onehr_csf_tick t SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = why
          WHERE t.tenant_id = me AND t.group_id = grp AND t.company_id = co AND t.fy = year AND t.role = 'bu' AND t.cleared_at IS NULL;
      ELSE RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
      who := who || ('BU CEO, ' || (SELECT c.legal_name FROM public.company c WHERE c.tenant_id = me AND c.id = co));
    ELSIF pu IS NOT NULL AND starts_with(k, 'bm:') THEN
      UPDATE public.onehr_csf_branch_commit c SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = why
        WHERE c.tenant_id = me AND c.group_id = grp AND c.company_id = pu AND c.fy = year AND c.branch = substr(k, 4) AND c.cleared_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
      who := who || ('Branch manager, ' || substr(k, 4));
    ELSE RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM unnest(keys) x WHERE starts_with(x, 'bm:')) AND EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = pu AND p.status = 'frozen') THEN
    RAISE EXCEPTION 'The plan is frozen with the branch managers'' signatures in it, so a branch manager can''t sign again on their own. Choose the BU CEO or the Group approver too, so the plan goes back to draft. Nothing was changed.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (me, actor, 'csf_commit_reset', app.onehr_csf_sign_subject(grp, pu, year) || ' · signs again: ' || array_to_string(who, '; ') || ' · reason: ' || why
      || CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
END
$$;--> statement-breakpoint
-- What the Reset's rules read beyond onehr_csf_sign_world: when each was agreed and signed, and how each plan was frozen. The super admin's only.
CREATE FUNCTION app.onehr_csf_reset_world(grp uuid, year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'agreed', (SELECT coalesce(jsonb_object_agg(t.id, t.agreed_at), '{}') FROM public.onehr_csf_tick t WHERE t.tenant_id = app.current_tenant_id() AND t.group_id = grp AND t.fy = year AND t.cleared_at IS NULL),
    'signed', (SELECT coalesce(jsonb_object_agg(s.id, s.signed_at), '{}') FROM public.onehr_csf_sign s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.fy = year AND s.cleared_at IS NULL),
    'plans', (SELECT coalesce(jsonb_object_agg(p.id, jsonb_build_object('at', p.frozen_at, 'rebaselined', p.rebaselined_at, 'has', to_jsonb(app.onehr_csf_checkin_has(p.id)),
      'by', (SELECT min(s.person_id) FROM public.onehr_csf_sign s WHERE s.tenant_id = p.tenant_id AND s.group_id = grp AND s.fy = year AND s.role = 'ec' AND s.cleared_at IS NULL AND s.user_id = p.frozen_by))), '{}')
      FROM app.onehr_csf_group_plans(grp, year) p))
  WHERE app.onehr_ye_super() AND grp = ANY (app.onehr_csf_sign_groups())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_checkin_has(integer), app.onehr_csf_unfreeze_blockers(integer), app.onehr_csf_frozen_by(public.onehr_csf_plan, public.onehr_csf_sign),
  app.onehr_csf_unstamp(uuid, integer, integer, text, integer, text), app.onehr_csf_owe(uuid, uuid, integer, text, text, integer), app.onehr_csf_reopen(uuid, uuid, integer, text, text, integer),
  app.onehr_csf_reset(uuid, uuid, integer, text[], text), app.onehr_csf_reset_world(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_reset(uuid, uuid, integer, text[], text), app.onehr_csf_reset_world(uuid, integer) TO ai_hr_app;
