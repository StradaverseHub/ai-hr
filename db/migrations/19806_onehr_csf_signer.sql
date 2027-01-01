-- OneHR CSF port: a seat holder who also holds an admin role signs from the seat. Source: OneHR, source_module_commit (_holds_role, _ability_on,
-- _seat_is_step): while the seats are on, the seat is enough, and a leader switch never stops an admin. They still sign only for their own seat, in their
-- own session. The functions below are 19802's and 19803's with only that changed.
CREATE FUNCTION app.onehr_csf_signer() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN count(*) = 1 THEN min(p.id) END FROM public.onehr_ye_person p
  WHERE p.tenant_id = app.current_tenant_id() AND p.left_at IS NULL AND app.onehr_own_employment(p.employment_id)
$$;--> statement-breakpoint
-- An admin: the record says so, or their login is a super admin or holds an admin role (an L&D role is not one).
CREATE FUNCTION app.onehr_csf_is_admin(wanted integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.onehr_ye_person p WHERE p.tenant_id = app.current_tenant_id() AND p.id = wanted AND (p.role = 'admin'
    OR EXISTS (SELECT 1 FROM public.employment e JOIN public.app_user u ON u.tenant_id = e.tenant_id AND u.person_id = e.person_id AND u.archived_at IS NULL
      WHERE e.tenant_id = p.tenant_id AND e.id = p.employment_id AND (
        EXISTS (SELECT 1 FROM public.role_assignment r WHERE r.tenant_id = u.tenant_id AND r.app_user_id = u.id AND r.role::text = 'super_admin' AND r.company_id IS NULL)
        OR EXISTS (SELECT 1 FROM public.onehr_admin_role_holder h JOIN public.onehr_admin_role o ON o.tenant_id = h.tenant_id AND o.id = h.role_id AND o.scope_kind <> 'learning'
          WHERE h.tenant_id = u.tenant_id AND h.app_user_id = u.id)))))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_signer(), app.onehr_csf_is_admin(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_signer() TO ai_hr_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_bu_step(grp uuid, unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN app.onehr_csf_signed(grp, unit, year, 'bu') OR EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = unit AND p.signed_bu_at IS NOT NULL) THEN true
    WHEN EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = unit AND p.status = 'frozen' AND p.signed_ec_at IS NOT NULL) THEN false
    ELSE EXISTS (SELECT 1 FROM unnest(app.onehr_csf_seated('bu_ceo', unit)) h WHERE app.onehr_csf_is_admin(h) OR NOT h = ANY (app.onehr_csf_seated('bg_ceo', grp))) END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_refusal(grp uuid, unit uuid, year integer, as_role text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me integer := app.onehr_csf_signer();
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  win record;
  plan record;
  orphans integer;
BEGIN
  IF me IS NULL THEN RETURN 'Only the person in the seat agrees or signs, in their own session.'; END IF;
  IF as_role = 'bu' THEN
    IF NOT me = ANY (app.onehr_csf_seated('bu_ceo', unit)) THEN RETURN 'You do not hold the BU CEO seat of this unit.'; END IF;
    IF NOT app.onehr_csf_bu_step(grp, unit, year) THEN RETURN 'This unit has no BU CEO step: the BG CEO signs for it, for the group.'; END IF;
  ELSIF as_role = 'gceo' AND NOT me = ANY (app.onehr_csf_seated('bg_ceo', grp)) OR as_role = 'ec' AND me IS DISTINCT FROM app.onehr_csf_approver() THEN
    RETURN 'You are not the BG CEO of this group or the Group approver.';
  END IF;
  -- the seat gives the CSF role while the switch is on
  IF NOT (app.onehr_csf_flag('onehr_csf') AND app.onehr_csf_flag('onehr_csf_seats')) THEN RETURN 'You don''t hold this CSF role.'; END IF;
  IF NOT app.onehr_csf_is_admin(me) AND app.onehr_leader_switch_off(CASE as_role WHEN 'bu' THEN 'csf.commit_bu' WHEN 'gceo' THEN 'csf.commit_bg' ELSE 'ec.commit_sign' END) THEN
    RETURN 'This is switched off for your role in OneHR.';
  END IF;
  SELECT w.opens_on, w.closes_on INTO win FROM public.onehr_csf_sign_window w WHERE w.tenant_id = app.current_tenant_id() AND w.fy = year;
  IF NOT FOUND THEN RETURN 'The signing window has not been set yet.'; END IF;
  IF today < win.opens_on THEN RETURN format('The signing window opens on %s. Agreeing and signing are not taken before then.', win.opens_on); END IF;
  IF today > win.closes_on THEN RETURN format('The signing window closed on %s. Agreeing and signing are closed now.', win.closes_on); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.onehr_csf_sign_open o WHERE o.tenant_id = app.current_tenant_id() AND o.fy = year AND o.role = as_role AND o.open) THEN
    RETURN 'Signing opens for you later.';
  END IF;
  IF as_role = 'bu' THEN
    SELECT p.status INTO plan FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = unit;
    IF NOT FOUND THEN RETURN format('This unit has no CSF plan for FY%s.', year); END IF;
    IF plan.status = 'frozen' THEN RETURN 'This unit''s plan is already frozen (signed off the earlier way); it cannot take a commitment signature.'; END IF;
  END IF;
  IF app.onehr_csf_signed(grp, unit, year, as_role) THEN RETURN 'A signature is final.'; END IF;
  IF as_role = 'gceo' AND app.onehr_csf_bg_skipped(grp, year) THEN RETURN 'Every plan of the group is already final, so there is nothing left to sign.'; END IF;
  IF as_role = 'ec' AND cardinality(app.onehr_csf_seated('bg_ceo', grp)) = 0 AND NOT app.onehr_csf_signed(grp, NULL, year, 'gceo') THEN
    SELECT count(*) INTO orphans FROM app.onehr_csf_group_plans(grp, year) p WHERE p.status <> 'frozen' AND NOT app.onehr_csf_bu_step(grp, p.company_id, year);
    IF orphans > 0 THEN RETURN format('Seat a BG CEO first: %s unit(s) of this group have no BU CEO and no BG CEO to sign for them.', orphans); END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year)) THEN RETURN 'There is no CSF plan to agree to yet.'; END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  why text;
  seat text;
BEGIN
  IF NEW.company_id IS NOT NULL THEN
    SELECT coalesce(c.parent_company_id, c.id) INTO NEW.group_id FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND c.id = NEW.company_id;
  ELSIF NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND c.id = NEW.group_id AND c.parent_company_id IS NULL) THEN
    RAISE EXCEPTION 'You are not the BG CEO of this group or the Group approver.' USING ERRCODE = '42501';
  END IF;
  -- one agree or signature in a group's year at a time
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', app.current_tenant_id(), NEW.group_id, NEW.fy), 0));
  why := app.onehr_csf_sign_refusal(NEW.group_id, NEW.company_id, NEW.fy, NEW.role);
  IF why IS NOT NULL THEN RAISE EXCEPTION '%', why USING ERRCODE = '42501'; END IF;
  NEW.tenant_id := app.current_tenant_id(); NEW.person_id := app.onehr_csf_signer();
  NEW.cleared_at := NULL; NEW.cleared_by := NULL; NEW.clear_reason := NULL;
  seat := CASE NEW.role WHEN 'bu' THEN 'BU CEO' WHEN 'gceo' THEN 'BG CEO' ELSE 'Group approver' END;
  IF TG_TABLE_NAME = 'onehr_csf_tick' THEN
    NEW.agreed_at := now();
    IF EXISTS (SELECT 1 FROM public.onehr_csf_tick t WHERE t.tenant_id = NEW.tenant_id AND t.group_id = NEW.group_id AND t.company_id IS NOT DISTINCT FROM NEW.company_id
      AND t.fy = NEW.fy AND t.role = NEW.role AND t.cleared_at IS NULL AND t.person_id = NEW.person_id) THEN
      RAISE EXCEPTION 'You have already agreed the CSF plan; an agree is final.' USING ERRCODE = '42501';
    END IF;
    -- the seat changed hands before a signature: the earlier holder's agree no longer counts, and stays on record
    UPDATE public.onehr_csf_tick t SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = 'The seat changed hands before it was signed.'
      WHERE t.tenant_id = NEW.tenant_id AND t.group_id = NEW.group_id AND t.company_id IS NOT DISTINCT FROM NEW.company_id AND t.fy = NEW.fy AND t.role = NEW.role AND t.cleared_at IS NULL;
  ELSE
    NEW.signed_at := now(); NEW.user_id := app.current_user_id();
    IF NEW.role <> 'ec' AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_tick t WHERE t.tenant_id = NEW.tenant_id AND t.group_id = NEW.group_id
      AND t.company_id IS NOT DISTINCT FROM NEW.company_id AND t.fy = NEW.fy AND t.role = NEW.role AND t.cleared_at IS NULL AND t.person_id = NEW.person_id) THEN
      RAISE EXCEPTION 'Agree the CSF plan before signing.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.onehr_csf_signature g WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.signature_id AND g.person_id = NEW.person_id) THEN
      RAISE EXCEPTION 'Pick your own saved signature.' USING ERRCODE = '42501';
    END IF;
  END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (NEW.tenant_id, NEW.person_id, CASE TG_TABLE_NAME WHEN 'onehr_csf_tick' THEN 'csf_commit_tick' ELSE 'csf_commit_sign' END,
      app.onehr_csf_sign_subject(NEW.group_id, NEW.company_id, NEW.fy) || ' · ' || seat
      || CASE TG_TABLE_NAME WHEN 'onehr_csf_tick' THEN ' · the CSF plan agree: not agreed -> agreed' ELSE ' · signature: not signed -> signed' END);
  RETURN NEW;
END
$$;--> statement-breakpoint
-- The groups whose signing they see: a seat shows its own group to an admin who holds it too.
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_groups() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT coalesce(c.parent_company_id, c.id)), '{}') FROM public.company c
  WHERE c.tenant_id = app.current_tenant_id() AND app.onehr_csf_flag('onehr_csf')
    AND (app.onehr_ye_super() OR app.onehr_csf_signer() = app.onehr_csf_approver() OR c.id = ANY (app.onehr_csf_seat_units())
      OR app.onehr_csf_flag('onehr_csf_seats') AND (app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bu_ceo', c.id)) OR app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bg_ceo', coalesce(c.parent_company_id, c.id)))))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_signature_seen(wanted integer, owner integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(owner = app.onehr_csf_signer(), false) OR app.onehr_ye_super() OR EXISTS (SELECT 1 FROM public.onehr_csf_sign s
    WHERE s.tenant_id = app.current_tenant_id() AND s.signature_id = wanted AND s.group_id = ANY (app.onehr_csf_sign_groups()))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_world(grp uuid, year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'group', g.legal_name,
    'units', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name, 'holders', to_jsonb(app.onehr_csf_seated('bu_ceo', c.id)))), '[]') FROM public.company c
      WHERE c.tenant_id = g.tenant_id AND coalesce(c.parent_company_id, c.id) = g.id),
    'plans', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'unit', p.company_id, 'version', p.version, 'status', p.status,
      'bu', p.signed_bu_at, 'gceo', p.signed_gceo_at, 'ec', p.signed_ec_at)), '[]') FROM app.onehr_csf_group_plans(g.id, year) p),
    'ticks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'unit', t.company_id, 'role', t.role, 'person', t.person_id, 'wording', t.wording)), '[]') FROM public.onehr_csf_tick t
      WHERE t.tenant_id = g.tenant_id AND t.group_id = g.id AND t.fy = year AND t.cleared_at IS NULL),
    'signs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'unit', s.company_id, 'role', s.role, 'person', s.person_id, 'signature', s.signature_id, 'wording', s.wording)), '[]') FROM public.onehr_csf_sign s
      WHERE s.tenant_id = g.tenant_id AND s.group_id = g.id AND s.fy = year AND s.cleared_at IS NULL),
    'window', (SELECT jsonb_build_array(w.opens_on, w.closes_on) FROM public.onehr_csf_sign_window w WHERE w.tenant_id = g.tenant_id AND w.fy = year),
    'open', (SELECT coalesce(jsonb_object_agg(o.role, o.open), '{}') FROM public.onehr_csf_sign_open o WHERE o.tenant_id = g.tenant_id AND o.fy = year),
    'gceo', to_jsonb(app.onehr_csf_seated('bg_ceo', g.id)),
    'approver', app.onehr_csf_approver(),
    'seatsOn', app.onehr_csf_flag('onehr_csf') AND app.onehr_csf_flag('onehr_csf_seats'),
    'off', (SELECT coalesce(jsonb_agg(a), '[]') FROM unnest(ARRAY['csf.commit_bu', 'csf.commit_bg', 'ec.commit_sign']) a WHERE app.onehr_leader_switch_off(a)),
    'admins', (SELECT coalesce(jsonb_agg(p.id), '[]') FROM public.onehr_ye_person p WHERE p.tenant_id = g.tenant_id AND p.left_at IS NULL
      AND (p.id = ANY (app.onehr_csf_seated('bg_ceo', g.id)) OR p.id = app.onehr_csf_signer()) AND app.onehr_csf_is_admin(p.id)),
    'me', app.onehr_csf_signer(),
    'signatures', (SELECT coalesce(jsonb_agg(x.id), '[]') FROM public.onehr_csf_signature x WHERE x.tenant_id = g.tenant_id AND x.person_id = app.onehr_csf_signer()),
    'today', (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  FROM public.company g
  WHERE g.tenant_id = app.current_tenant_id() AND g.id = grp AND g.parent_company_id IS NULL AND g.id = ANY (app.onehr_csf_sign_groups())
$$;--> statement-breakpoint
ALTER POLICY onehr_csf_tick_add ON public.onehr_csf_tick WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND person_id = (SELECT app.onehr_csf_signer()));--> statement-breakpoint
ALTER POLICY onehr_csf_sign_add ON public.onehr_csf_sign WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND person_id = (SELECT app.onehr_csf_signer()));--> statement-breakpoint
ALTER POLICY onehr_csf_signature_add ON public.onehr_csf_signature WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND person_id = (SELECT app.onehr_csf_signer()) AND cardinality((SELECT app.onehr_csf_sign_groups())) > 0);
