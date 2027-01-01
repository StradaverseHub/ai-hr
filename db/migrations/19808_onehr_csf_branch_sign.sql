-- OneHR CSF port: a unit whose plan several companies sign needs all of them, and a branch's manager agrees and signs the plan once for their branch.
-- Source: OneHR, source_module_commit (_unit_bu_signers, _signer_sign, _bm_done, settle_freeze) and source_module_admin (branch managers, co-signers). The same rules
-- are in csf-signing.ts and csf-signing-bm.ts; change both together. The replaced functions are 19804's and 19806's with only that added.

-- The unit whose plan a company signs: its own when it has one that year, else the plan it co-signs.
CREATE FUNCTION app.onehr_csf_plan_unit(grp uuid, unit uuid, year integer) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT p.company_id FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = unit),
    (SELECT p.company_id FROM public.onehr_csf_cosigner s JOIN app.onehr_csf_group_plans(grp, year) p ON p.company_id = s.plan_company_id
      WHERE s.tenant_id = app.current_tenant_id() AND s.member_company_id = unit))
$$;--> statement-breakpoint
-- The companies whose BU CEO signs a unit's plan, in order: the unit itself, or its co-signers when it has any (its own seat then makes no step).
CREATE FUNCTION app.onehr_csf_bu_signers(grp uuid, plan_unit uuid, year integer) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH m AS (
    SELECT s.member_company_id AS id, s.sort, c.legal_name, false AS own FROM public.onehr_csf_cosigner s JOIN public.company c ON c.tenant_id = s.tenant_id AND c.id = s.member_company_id
      WHERE s.tenant_id = app.current_tenant_id() AND s.plan_company_id = plan_unit
    UNION ALL
    SELECT plan_unit, 0, '', true WHERE NOT EXISTS (SELECT 1 FROM public.onehr_csf_cosigner s WHERE s.tenant_id = app.current_tenant_id() AND s.plan_company_id = plan_unit))
  SELECT coalesce(array_agg(m.id ORDER BY m.sort, m.legal_name, m.id), '{}') FROM m
  WHERE app.onehr_csf_signed(grp, m.id, year, 'bu')
    OR m.own AND EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = plan_unit AND p.signed_bu_at IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = plan_unit AND p.status = 'frozen' AND p.signed_ec_at IS NOT NULL AND p.signed_bu_at IS NULL)
      AND EXISTS (SELECT 1 FROM unnest(app.onehr_csf_seated('bu_ceo', m.id)) h WHERE app.onehr_csf_is_admin(h) OR NOT h = ANY (app.onehr_csf_seated('bg_ceo', grp)))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_bu_step(grp uuid, unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT cardinality(app.onehr_csf_bu_signers(grp, unit, year)) > 0
    OR EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = unit AND p.signed_bu_at IS NOT NULL)
$$;--> statement-breakpoint
-- Every company that signs the plan has signed. A signature counts for one plan: a co-signer with a plan of its own that year signed that one, not this.
CREATE FUNCTION app.onehr_csf_bu_done(grp uuid, plan_unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(bool_and(app.onehr_csf_signed(grp, u, year, 'bu') AND app.onehr_csf_plan_unit(grp, u, year) = plan_unit), false)
  FROM unnest(app.onehr_csf_bu_signers(grp, plan_unit, year)) u
$$;--> statement-breakpoint
-- The branches of a unit with a manager who can sign: active, no admin, not the unit's BU CEO, an Owner, the switch on.
CREATE FUNCTION app.onehr_csf_branch_signers(unit uuid) RETURNS TABLE (branch text, person_id integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.branch, m.person_id FROM public.onehr_csf_branch_unit b
  JOIN public.onehr_csf_branch_manager m ON m.tenant_id = b.tenant_id AND m.company_id = b.company_id
  JOIN public.onehr_ye_person p ON p.tenant_id = m.tenant_id AND p.id = m.person_id AND p.left_at IS NULL
  WHERE b.tenant_id = app.current_tenant_id() AND b.company_id = unit AND NOT app.onehr_csf_is_admin(m.person_id)
    AND NOT m.person_id = ANY (app.onehr_csf_seated('bu_ceo', unit)) AND NOT app.onehr_leader_switch_off('csf.commit_bm')
    AND EXISTS (SELECT 1 FROM public.onehr_csf_role_person r WHERE r.tenant_id = m.tenant_id AND r.role = 'owner' AND r.person_id = m.person_id)
$$;--> statement-breakpoint
-- Every branch that has a signer has signed. A signature stays with its branch when the manager changes; a branch nobody can sign for holds nothing up.
CREATE FUNCTION app.onehr_csf_branch_done(grp uuid, unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM app.onehr_csf_branch_signers(unit) b WHERE NOT EXISTS (SELECT 1 FROM public.onehr_csf_branch_commit c
    WHERE c.tenant_id = app.current_tenant_id() AND c.group_id = grp AND c.company_id = unit AND c.fy = year AND c.branch = b.branch AND c.cleared_at IS NULL AND c.signature_id IS NOT NULL))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_refusal(grp uuid, unit uuid, year integer, as_role text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me integer := app.onehr_csf_signer();
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  win record;
  plan record;
  pu uuid := app.onehr_csf_plan_unit(grp, unit, year);
  orphans integer;
  own text;
BEGIN
  IF me IS NULL THEN RETURN 'Only the person in the seat agrees or signs, in their own session.'; END IF;
  IF as_role = 'bu' THEN
    IF NOT me = ANY (app.onehr_csf_seated('bu_ceo', unit)) THEN RETURN 'You do not hold the BU CEO seat of this unit.'; END IF;
    IF (CASE WHEN pu IS NULL THEN NOT app.onehr_csf_bu_step(grp, unit, year) ELSE NOT unit = ANY (app.onehr_csf_bu_signers(grp, pu, year)) END) THEN RETURN 'This unit has no BU CEO step: the BG CEO signs for it, for the group.'; END IF;
  ELSIF as_role = 'bm' THEN
    SELECT m.branch INTO own FROM public.onehr_csf_branch_unit b JOIN public.onehr_csf_branch_manager m ON m.tenant_id = b.tenant_id AND m.company_id = b.company_id
      WHERE b.tenant_id = app.current_tenant_id() AND b.company_id = unit AND m.person_id = me;
    IF own IS NULL OR pu IS DISTINCT FROM unit OR app.onehr_csf_is_admin(me) OR me = ANY (app.onehr_csf_seated('bu_ceo', unit)) THEN
      RETURN 'You do not hold the BU CEO seat of this unit.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.onehr_csf_role_person r WHERE r.tenant_id = app.current_tenant_id() AND r.role = 'owner' AND r.person_id = me) THEN RETURN 'You don''t hold this CSF role.'; END IF;
  ELSIF as_role = 'gceo' AND NOT me = ANY (app.onehr_csf_seated('bg_ceo', grp)) OR as_role = 'ec' AND me IS DISTINCT FROM app.onehr_csf_approver() THEN
    RETURN 'You are not the BG CEO of this group or the Group approver.';
  END IF;
  -- the seat gives the CSF role while the switch is on; a branch's manager holds the Owner role instead
  IF NOT (app.onehr_csf_flag('onehr_csf') AND (as_role = 'bm' OR app.onehr_csf_flag('onehr_csf_seats'))) THEN RETURN 'You don''t hold this CSF role.'; END IF;
  IF NOT app.onehr_csf_is_admin(me) AND app.onehr_leader_switch_off(CASE as_role WHEN 'bu' THEN 'csf.commit_bu' WHEN 'gceo' THEN 'csf.commit_bg' WHEN 'bm' THEN 'csf.commit_bm' ELSE 'ec.commit_sign' END) THEN
    RETURN 'This is switched off for your role in OneHR.';
  END IF;
  SELECT w.opens_on, w.closes_on INTO win FROM public.onehr_csf_sign_window w WHERE w.tenant_id = app.current_tenant_id() AND w.fy = year;
  IF NOT FOUND THEN RETURN 'The signing window has not been set yet.'; END IF;
  IF today < win.opens_on THEN RETURN format('The signing window opens on %s. Agreeing and signing are not taken before then.', win.opens_on); END IF;
  IF today > win.closes_on THEN RETURN format('The signing window closed on %s. Agreeing and signing are closed now.', win.closes_on); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.onehr_csf_sign_open o WHERE o.tenant_id = app.current_tenant_id() AND o.fy = year AND o.role = as_role AND o.open) THEN
    RETURN 'Signing opens for you later.';
  END IF;
  IF as_role IN ('bu', 'bm') THEN
    SELECT p.status INTO plan FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = pu;
    IF NOT FOUND THEN RETURN format('This unit has no CSF plan for FY%s.', year); END IF;
    IF plan.status = 'frozen' THEN RETURN 'This unit''s plan is already frozen (signed off the earlier way); it cannot take a commitment signature.'; END IF;
  END IF;
  IF as_role = 'bm' AND EXISTS (SELECT 1 FROM public.onehr_csf_branch_commit c WHERE c.tenant_id = app.current_tenant_id() AND c.group_id = grp AND c.company_id = unit
    AND c.fy = year AND c.branch = own AND c.cleared_at IS NULL AND c.signature_id IS NOT NULL) THEN RETURN 'A signature is final.'; END IF;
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
-- A branch's manager sees the signing of the branch unit's group, as its BU CEOs do.
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_groups() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT coalesce(c.parent_company_id, c.id)), '{}') FROM public.company c
  WHERE c.tenant_id = app.current_tenant_id() AND app.onehr_csf_flag('onehr_csf')
    AND (app.onehr_ye_super() OR app.onehr_csf_signer() = app.onehr_csf_approver() OR c.id = ANY (app.onehr_csf_seat_units())
      OR EXISTS (SELECT 1 FROM public.onehr_csf_branch_unit b JOIN public.onehr_csf_branch_manager m ON m.tenant_id = b.tenant_id AND m.company_id = b.company_id
        WHERE b.tenant_id = c.tenant_id AND b.company_id = c.id AND m.person_id = app.onehr_csf_signer())
      OR app.onehr_csf_flag('onehr_csf_seats') AND (app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bu_ceo', c.id)) OR app.onehr_csf_signer() = ANY (app.onehr_csf_seated('bg_ceo', coalesce(c.parent_company_id, c.id)))))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_signature_seen(wanted integer, owner integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(owner = app.onehr_csf_signer(), false) OR app.onehr_ye_super() OR EXISTS (SELECT 1 FROM public.onehr_csf_sign s
    WHERE s.tenant_id = app.current_tenant_id() AND s.signature_id = wanted AND s.group_id = ANY (app.onehr_csf_sign_groups()))
    OR EXISTS (SELECT 1 FROM public.onehr_csf_branch_commit c WHERE c.tenant_id = app.current_tenant_id() AND c.signature_id = wanted AND c.group_id = ANY (app.onehr_csf_sign_groups()))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_world(grp uuid, year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH mine AS (SELECT b.tenant_id, b.company_id FROM public.onehr_csf_branch_unit b JOIN public.company c ON c.tenant_id = b.tenant_id AND c.id = b.company_id
    WHERE b.tenant_id = app.current_tenant_id() AND coalesce(c.parent_company_id, c.id) = grp)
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
    'off', (SELECT coalesce(jsonb_agg(a), '[]') FROM unnest(ARRAY['csf.commit_bu', 'csf.commit_bg', 'csf.commit_bm', 'ec.commit_sign']) a WHERE app.onehr_leader_switch_off(a)),
    'admins', (SELECT coalesce(jsonb_agg(p.id), '[]') FROM public.onehr_ye_person p WHERE p.tenant_id = g.tenant_id AND p.left_at IS NULL
      AND (p.id = ANY (app.onehr_csf_seated('bg_ceo', g.id)) OR p.id = app.onehr_csf_signer()
        OR EXISTS (SELECT 1 FROM mine JOIN public.onehr_csf_branch_manager m ON m.tenant_id = mine.tenant_id AND m.company_id = mine.company_id AND m.person_id = p.id)) AND app.onehr_csf_is_admin(p.id)),
    'me', app.onehr_csf_signer(),
    'signatures', (SELECT coalesce(jsonb_agg(x.id), '[]') FROM public.onehr_csf_signature x WHERE x.tenant_id = g.tenant_id AND x.person_id = app.onehr_csf_signer()),
    'cosigners', (SELECT coalesce(jsonb_agg(jsonb_build_object('plan', s.plan_company_id, 'member', s.member_company_id, 'sort', s.sort) ORDER BY s.plan_company_id, s.sort), '[]')
      FROM public.onehr_csf_cosigner s WHERE s.tenant_id = g.tenant_id AND s.group_id = g.id),
    'branchUnit', (SELECT mine.company_id FROM mine),
    'branches', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', b.code, 'name', b.name) ORDER BY b.sort, b.code), '[]') FROM mine JOIN public.onehr_csf_branch b ON b.tenant_id = mine.tenant_id),
    'managers', (SELECT coalesce(jsonb_agg(jsonb_build_object('branch', m.branch, 'person', m.person_id, 'left', p.left_at IS NOT NULL,
        'owner', EXISTS (SELECT 1 FROM public.onehr_csf_role_person r WHERE r.tenant_id = m.tenant_id AND r.role = 'owner' AND r.person_id = m.person_id)) ORDER BY m.branch), '[]')
      FROM mine JOIN public.onehr_csf_branch_manager m ON m.tenant_id = mine.tenant_id AND m.company_id = mine.company_id JOIN public.onehr_ye_person p ON p.tenant_id = m.tenant_id AND p.id = m.person_id),
    'branchCommits', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'unit', c.company_id, 'branch', c.branch, 'person', c.person_id, 'wording', c.wording, 'agreed', c.agreed_at,
        'signature', c.signature_id, 'signedWording', c.signed_wording, 'signed', c.signed_at) ORDER BY c.id), '[]') FROM public.onehr_csf_branch_commit c
      WHERE c.tenant_id = g.tenant_id AND c.group_id = g.id AND c.fy = year AND c.cleared_at IS NULL),
    'today', (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  FROM public.company g
  WHERE g.tenant_id = app.current_tenant_id() AND g.id = grp AND g.parent_company_id IS NULL AND g.id = ANY (app.onehr_csf_sign_groups())
$$;--> statement-breakpoint
-- 19804's settle, callable: a signature's stamp, a branch's signature and a manager taken off all end here.
CREATE FUNCTION app.onehr_csf_settle(grp uuid, year integer, actor integer, stamp_role text DEFAULT NULL, stamp_unit uuid DEFAULT NULL) RETURNS void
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
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', app.current_tenant_id(), grp, year), 0));
  SELECT s.person_id, s.user_id INTO ec FROM public.onehr_csf_sign s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.fy = year AND s.role = 'ec' AND s.cleared_at IS NULL;
  FOR p IN SELECT g.id, g.company_id, g.status FROM app.onehr_csf_group_plans(grp, year) g WHERE g.status <> 'frozen' ORDER BY g.company_id LOOP
    -- a signature stamps its own unit, or every unit still open in its group; another unit moves only once the approver has signed
    mine := coalesce(CASE stamp_role WHEN 'bu' THEN p.company_id = own ELSE stamp_role IS NOT NULL END, false);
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
    SELECT CASE WHEN (x.signed_bu_at IS NOT NULL OR no_bu) AND (x.signed_gceo_at IS NOT NULL OR no_bg) AND x.signed_ec_at IS NOT NULL THEN 'signed' ELSE 'draft' END
      INTO want FROM public.onehr_csf_plan x WHERE x.tenant_id = app.current_tenant_id() AND x.id = p.id;
    IF want <> p.status THEN
      UPDATE public.onehr_csf_plan x SET status = want, updated_at = now() WHERE x.tenant_id = app.current_tenant_id() AND x.id = p.id;
      INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
        VALUES (app.current_tenant_id(), actor, 'csf_plan_status', format('plan:%s · status: %s -> %s', p.id, p.status, want) || said);
    END IF;
    -- the approver's signature alone, with no CEO below to sign, freezes nothing; a unit with branches waits for theirs
    CONTINUE WHEN want <> 'signed' OR ec.person_id IS NULL OR (no_bg AND no_bu) OR NOT app.onehr_csf_branch_done(grp, p.company_id, year);
    UPDATE public.onehr_csf_action a SET original_start_on = a.start_on, original_end_on = a.end_on WHERE a.tenant_id = app.current_tenant_id() AND a.plan_id = p.id;
    GET DIAGNOSTICS dated = ROW_COUNT;
    UPDATE public.onehr_csf_kpi k SET target_signed = CASE WHEN k.target IS NULL THEN 0 ELSE 1 END WHERE k.tenant_id = app.current_tenant_id() AND k.plan_id = p.id;
    UPDATE public.onehr_csf_plan x SET status = 'frozen', frozen_by = ec.user_id, frozen_at = now(), updated_at = now() WHERE x.tenant_id = app.current_tenant_id() AND x.id = p.id;
    INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
      VALUES (app.current_tenant_id(), actor, 'csf_plan_status', format('plan:%s · status: signed -> frozen · frozen by the commitment signing; %s action plan(s): start and end dates kept as their original dates', p.id, dated) || said);
  END LOOP;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_settle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM app.onehr_csf_settle(NEW.group_id, NEW.fy, NEW.person_id, NEW.role, NEW.company_id);
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE FUNCTION app.onehr_csf_branch_settle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM app.onehr_csf_settle(NEW.group_id, NEW.fy, NEW.person_id);
  RETURN NULL;
END
$$;--> statement-breakpoint
-- A branch's manager agrees, then signs, for their own branch in their own session; the server fills every column but the words and the picture.
CREATE FUNCTION app.onehr_csf_branch_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  why text;
  own text;
  me integer := app.onehr_csf_signer();
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT coalesce(c.parent_company_id, c.id) INTO NEW.group_id FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND c.id = NEW.company_id;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', app.current_tenant_id(), NEW.group_id, NEW.fy), 0));
  why := app.onehr_csf_sign_refusal(NEW.group_id, NEW.company_id, NEW.fy, 'bm');
  IF why IS NOT NULL THEN RAISE EXCEPTION '%', why USING ERRCODE = '42501'; END IF;
  SELECT m.branch INTO own FROM public.onehr_csf_branch_manager m WHERE m.tenant_id = app.current_tenant_id() AND m.company_id = NEW.company_id AND m.person_id = me;
  IF own IS DISTINCT FROM NEW.branch THEN RAISE EXCEPTION 'You sign for your own branch only.' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.tenant_id := app.current_tenant_id(); NEW.person_id := me; NEW.agreed_at := now();
    NEW.signature_id := NULL; NEW.signed_wording := NULL; NEW.signed_at := NULL;
    NEW.cleared_at := NULL; NEW.cleared_by := NULL; NEW.clear_reason := NULL;
    IF EXISTS (SELECT 1 FROM public.onehr_csf_branch_commit c WHERE c.tenant_id = NEW.tenant_id AND c.group_id = NEW.group_id AND c.company_id = NEW.company_id
      AND c.fy = NEW.fy AND c.branch = NEW.branch AND c.cleared_at IS NULL AND c.person_id = me) THEN
      RAISE EXCEPTION 'You have already agreed the CSF plan; an agree is final.' USING ERRCODE = '42501';
    END IF;
    -- an earlier manager's agree, never signed, no longer counts and stays on record
    UPDATE public.onehr_csf_branch_commit c SET cleared_at = now(), cleared_by = app.current_user_id(), clear_reason = 'A new branch manager'
      WHERE c.tenant_id = NEW.tenant_id AND c.group_id = NEW.group_id AND c.company_id = NEW.company_id AND c.fy = NEW.fy AND c.branch = NEW.branch AND c.cleared_at IS NULL;
  ELSE
    IF OLD.person_id IS DISTINCT FROM me OR OLD.cleared_at IS NOT NULL THEN RAISE EXCEPTION 'Agree the CSF plan before signing.' USING ERRCODE = '42501'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.onehr_csf_signature g WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.signature_id AND g.person_id = me) THEN
      RAISE EXCEPTION 'Pick your own saved signature.' USING ERRCODE = '42501';
    END IF;
    NEW.signed_at := now();
  END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (NEW.tenant_id, me, CASE TG_OP WHEN 'INSERT' THEN 'csf_commit_tick' ELSE 'csf_commit_sign' END,
      app.onehr_csf_sign_subject(NEW.group_id, NEW.company_id, NEW.fy) || ' / ' || coalesce((SELECT b.name FROM public.onehr_csf_branch b WHERE b.tenant_id = NEW.tenant_id AND b.code = NEW.branch), NEW.branch)
      || ' · Branch manager' || CASE TG_OP WHEN 'INSERT' THEN ' · the CSF plan agree: not agreed -> agreed' ELSE ' · signature: not signed -> signed' END);
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER onehr_csf_branch_commit_guard BEFORE INSERT ON public.onehr_csf_branch_commit FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_branch_guard();--> statement-breakpoint
CREATE TRIGGER onehr_csf_branch_commit_guard_sign BEFORE UPDATE ON public.onehr_csf_branch_commit FOR EACH ROW
  WHEN (NEW.signature_id IS DISTINCT FROM OLD.signature_id) EXECUTE FUNCTION app.onehr_csf_branch_guard();--> statement-breakpoint
CREATE TRIGGER onehr_csf_branch_commit_settle AFTER UPDATE ON public.onehr_csf_branch_commit FOR EACH ROW
  WHEN (OLD.signature_id IS NULL AND NEW.signature_id IS NOT NULL) EXECUTE FUNCTION app.onehr_csf_branch_settle();--> statement-breakpoint
GRANT INSERT (tenant_id, group_id, company_id, fy, branch, wording), UPDATE (signature_id, signed_wording) ON public.onehr_csf_branch_commit TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_branch_commit_add ON public.onehr_csf_branch_commit FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND person_id = (SELECT app.onehr_csf_signer()));--> statement-breakpoint
CREATE POLICY onehr_csf_branch_commit_set ON public.onehr_csf_branch_commit FOR UPDATE TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND person_id = (SELECT app.onehr_csf_signer()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND person_id = (SELECT app.onehr_csf_signer()));--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_plan_unit(uuid, uuid, integer), app.onehr_csf_bu_signers(uuid, uuid, integer), app.onehr_csf_bu_done(uuid, uuid, integer), app.onehr_csf_branch_signers(uuid),
  app.onehr_csf_branch_done(uuid, uuid, integer), app.onehr_csf_settle(uuid, integer, integer, text, uuid), app.onehr_csf_branch_settle(), app.onehr_csf_branch_guard() FROM PUBLIC;
