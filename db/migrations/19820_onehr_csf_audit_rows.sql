-- OneHR CSF: the record of the signing says as much as the source's. A plan's status row names its unit, year and version; a Reset names who held each
-- signature and how many of how many; the whole group's reopen has its own row; a switch says what it was. Source: OneHR, source_module_admin.
-- Every function but the two new ones is its latest body (19802, 19812, 19813) with only the words of its record changed.

-- A plan as the record names it: its id, then the unit, year and version.
CREATE FUNCTION app.onehr_csf_plan_tag(plan integer) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT format('plan:%s', plan) || coalesce((SELECT ' · ' || app.onehr_csf_sign_subject(coalesce(c.parent_company_id, c.id), c.id, x.fy) || ' v' || x.version
    FROM public.onehr_csf_plan x JOIN public.company c ON c.tenant_id = x.tenant_id AND c.id = x.company_id WHERE x.tenant_id = app.current_tenant_id() AND x.id = plan), '')
$$;--> statement-breakpoint
-- Who holds each signature a Reset can take back, by the Reset's own key. No unit: the group's own signatures.
CREATE FUNCTION app.onehr_csf_reset_held(grp uuid, pu uuid, year integer) RETURNS TABLE (key text, person_id integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.role, s.person_id FROM (VALUES ('gceo'), ('ec')) r(role) CROSS JOIN LATERAL app.onehr_csf_sign_counts(grp, pu, year, r.role) s
  UNION ALL
  SELECT 'bu:' || u.id, coalesce((SELECT s.person_id FROM app.onehr_csf_sign_counts(grp, u.id, year, 'bu') s), t.person_id)
    FROM (SELECT pu AS id UNION SELECT c.member_company_id FROM public.onehr_csf_cosigner c WHERE c.tenant_id = app.current_tenant_id() AND c.plan_company_id = pu) u
    LEFT JOIN LATERAL (SELECT min(k.person_id) AS person_id FROM public.onehr_csf_tick k WHERE k.tenant_id = app.current_tenant_id() AND k.group_id = grp AND k.company_id = u.id
      AND k.fy = year AND k.role = 'bu' AND k.cleared_at IS NULL) t ON true
    WHERE pu IS NOT NULL AND (t.person_id IS NOT NULL OR app.onehr_csf_signed(grp, u.id, year, 'bu'))
  UNION ALL
  SELECT 'bm:' || b.branch, b.person_id FROM public.onehr_csf_branch_commit b
    WHERE b.tenant_id = app.current_tenant_id() AND b.group_id = grp AND b.company_id = pu AND b.fy = year AND b.cleared_at IS NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_plan_tag(integer), app.onehr_csf_reset_held(uuid, uuid, integer) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_setting_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  act text;
  said text;
  why text;
  was boolean := false;
BEGIN
  IF app.current_user_id() IS NOT NULL THEN NEW.set_by := app.current_user_id(); NEW.set_at := now(); END IF;
  IF TG_TABLE_NAME = 'onehr_csf_sign_window' THEN
    IF TG_OP = 'UPDATE' THEN
      why := btrim(coalesce(current_setting('app.onehr_csf_reason', true), ''));
      IF why = '' THEN RAISE EXCEPTION 'A reason for changing the dates is needed.' USING ERRCODE = '42501'; END IF;
      IF NEW.opens_on = OLD.opens_on AND NEW.closes_on IS NOT DISTINCT FROM OLD.closes_on THEN
        RAISE EXCEPTION 'Those are the dates already set.' USING ERRCODE = '42501';
      END IF;
    END IF;
    act := 'csf_commit_window';
    said := format('FY%s · signing window: %s to %s', NEW.fy, NEW.opens_on, coalesce(NEW.closes_on::text, 'no closing date')) || coalesce(' · reason: ' || why, '');
    INSERT INTO public.onehr_csf_sign_window_log (tenant_id, fy, old_opens_on, old_closes_on, new_opens_on, new_closes_on, reason, changed_by)
      VALUES (NEW.tenant_id, NEW.fy, CASE WHEN TG_OP = 'UPDATE' THEN OLD.opens_on END, CASE WHEN TG_OP = 'UPDATE' THEN OLD.closes_on END, NEW.opens_on, NEW.closes_on, why, app.current_user_id());
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = NEW.tenant_id AND p.fy = NEW.fy) THEN
      RAISE EXCEPTION 'There is no CSF plan for FY%.', NEW.fy USING ERRCODE = '42501';
    END IF;
    -- a switch with no row is held; a save that changes nothing leaves no row in the record
    IF TG_OP = 'UPDATE' THEN was := (to_jsonb(OLD) ->> 'open')::boolean; END IF;
    IF was = (to_jsonb(NEW) ->> 'open')::boolean THEN RETURN NEW; END IF;
    act := 'csf_commit_sign_open';
    said := format('FY%s · %s signing: %s -> %s', NEW.fy, CASE to_jsonb(NEW) ->> 'role' WHEN 'bm' THEN 'Branch manager' WHEN 'bu' THEN 'BU CEO' WHEN 'gceo' THEN 'BG CEO' ELSE 'Group approver' END,
      CASE WHEN was THEN 'open' ELSE 'held' END, CASE WHEN (to_jsonb(NEW) ->> 'open')::boolean THEN 'open' ELSE 'held' END);
  END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (NEW.tenant_id, app.onehr_ye_me(), act, said || CASE WHEN app.onehr_ye_me() IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_restate(grp uuid, year integer, plan integer, actor integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  was text;
  want text;
BEGIN
  SELECT x.status, CASE WHEN (x.signed_bu_at IS NOT NULL OR NOT app.onehr_csf_bu_step(grp, x.company_id, year)) AND (x.signed_gceo_at IS NOT NULL OR app.onehr_csf_bg_skipped(grp, year))
      AND x.signed_ec_at IS NOT NULL THEN 'signed' ELSE 'draft' END
    INTO was, want FROM public.onehr_csf_plan x WHERE x.tenant_id = app.current_tenant_id() AND x.id = plan;
  IF was = 'frozen' OR was = want THEN RETURN was; END IF;
  UPDATE public.onehr_csf_plan x SET status = want, updated_at = now() WHERE x.tenant_id = app.current_tenant_id() AND x.id = plan;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (app.current_tenant_id(), actor, 'csf_plan_status', app.onehr_csf_plan_tag(plan) || format(' · status: %s -> %s', was, want)
      || CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
  RETURN want;
END
$$;--> statement-breakpoint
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
    UPDATE public.onehr_csf_plan x SET status = 'frozen', frozen_by = approver, frozen_at = now(), updated_at = now() WHERE x.tenant_id = app.current_tenant_id() AND x.id = p.id;
    INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
      VALUES (app.current_tenant_id(), actor, 'csf_plan_status', app.onehr_csf_plan_tag(p.id) || format(' · status: signed -> frozen · frozen by the commitment signing; %s action plan(s): start and end dates kept as their original dates', dated) || said);
  END LOOP;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_unstamp(grp uuid, year integer, plan integer, as_role text, actor integer, note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := app.current_tenant_id();
BEGIN
  IF EXISTS (SELECT 1 FROM public.onehr_csf_plan x WHERE x.tenant_id = me AND x.id = plan AND x.status = 'frozen') THEN
    UPDATE public.onehr_csf_plan x SET status = 'draft', frozen_by = NULL, frozen_at = NULL, updated_at = now() WHERE x.tenant_id = me AND x.id = plan;
    UPDATE public.onehr_csf_kpi k SET target_signed = NULL WHERE k.tenant_id = me AND k.plan_id = plan;
    INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail) VALUES (me, actor, 'csf_plan_status', app.onehr_csf_plan_tag(plan) || format(' · status: frozen -> draft · %s', note)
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
CREATE OR REPLACE FUNCTION app.onehr_csf_reset(grp uuid, unit uuid, year integer, keys text[], reason text) RETURNS void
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
  before jsonb;
  took integer;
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
  -- who held each signature before it goes, for the record
  SELECT coalesce(jsonb_object_agg(t.key, t.person_id), '{}') INTO before FROM app.onehr_csf_reset_held(grp, pu, year) t;
  FOREACH k IN ARRAY keys LOOP
    IF k IN ('gceo', 'ec') THEN
      IF pu IS NULL THEN PERFORM app.onehr_csf_reopen(grp, NULL, year, k, why, actor); ELSE PERFORM app.onehr_csf_owe(grp, pu, year, k, why, actor); END IF;
      who := who || (CASE k WHEN 'gceo' THEN 'BG CEO' ELSE 'Group approver' END || coalesce(' person:' || (before ->> k), ''));
    ELSIF pu IS NOT NULL AND k ~ '^bu:[0-9a-f-]{36}$' THEN
      co := substr(k, 4)::uuid;
      IF co <> pu AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_cosigner s WHERE s.tenant_id = me AND s.plan_company_id = pu AND s.member_company_id = co) THEN RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
      agreed := EXISTS (SELECT 1 FROM public.onehr_csf_tick t WHERE t.tenant_id = me AND t.group_id = grp AND t.company_id = co AND t.fy = year AND t.role = 'bu' AND t.cleared_at IS NULL);
      IF app.onehr_csf_signed(grp, co, year, 'bu') THEN PERFORM app.onehr_csf_reopen(grp, co, year, 'bu', why, actor);
      ELSIF agreed THEN
        UPDATE public.onehr_csf_tick t SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = why
          WHERE t.tenant_id = me AND t.group_id = grp AND t.company_id = co AND t.fy = year AND t.role = 'bu' AND t.cleared_at IS NULL;
      ELSE RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
      who := who || ('BU CEO, ' || (SELECT c.legal_name FROM public.company c WHERE c.tenant_id = me AND c.id = co) || coalesce(' person:' || (before ->> k), ''));
    ELSIF pu IS NOT NULL AND starts_with(k, 'bm:') THEN
      UPDATE public.onehr_csf_branch_commit c SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = why
        WHERE c.tenant_id = me AND c.group_id = grp AND c.company_id = pu AND c.fy = year AND c.branch = substr(k, 4) AND c.cleared_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
      who := who || ('Branch manager, ' || substr(k, 4) || coalesce(' person:' || (before ->> k), ''));
    ELSE RAISE EXCEPTION '%', gone USING ERRCODE = '42501'; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM unnest(keys) x WHERE starts_with(x, 'bm:')) AND EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = pu AND p.status = 'frozen') THEN
    RAISE EXCEPTION 'The plan is frozen with the branch managers'' signatures in it, so a branch manager can''t sign again on their own. Choose the BU CEO or the Group approver too, so the plan goes back to draft. Nothing was changed.' USING ERRCODE = '42501';
  END IF;
  took := (SELECT count(*) FROM public.onehr_csf_sign s WHERE s.tenant_id = me AND s.group_id = grp AND s.fy = year AND s.cleared_at = now());
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (me, actor, CASE WHEN pu IS NULL THEN 'csf_commit_reopen' ELSE 'csf_commit_reset' END, app.onehr_csf_sign_subject(grp, pu, year)
      || CASE WHEN pu IS NULL THEN format(' · reopened %s · cleared %s signature(s)', array_to_string(who, '; '), took)
        ELSE format(' · reset %s of %s · signs again: %s', cardinality(who), (SELECT count(*) FROM jsonb_object_keys(before)), array_to_string(who, '; ')) END || ' · reason: ' || why
      || CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
END
$$;
