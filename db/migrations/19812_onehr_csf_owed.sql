-- OneHR CSF: a signature the BG CEO or the Group approver owes again for one unit, after the super admin's Reset (19813).
-- Nothing else owes one: not a changed plan, not a new holder of a seat. Until they sign again, the group's signature does not count for that unit.
CREATE TABLE public.onehr_csf_owed (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  group_id uuid NOT NULL REFERENCES public.company(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  fy integer NOT NULL,
  role text NOT NULL CHECK (role IN ('gceo', 'ec')),
  sign_id integer NOT NULL,
  person_id integer NOT NULL,
  signed_at timestamptz NOT NULL,
  cleared_by uuid NOT NULL REFERENCES public.app_user(id),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_how text CHECK (closed_how IN ('signed', 'reopened')),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, sign_id) REFERENCES public.onehr_csf_sign (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES public.onehr_ye_person (tenant_id, id),
  CHECK ((closed_at IS NULL) = (closed_how IS NULL))
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_csf_owed_open ON public.onehr_csf_owed (tenant_id, group_id, company_id, fy, role) WHERE closed_at IS NULL;--> statement-breakpoint
CREATE INDEX onehr_csf_owed_sign_idx ON public.onehr_csf_owed (tenant_id, sign_id);--> statement-breakpoint
ALTER TABLE public.onehr_csf_owed ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_owed FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_owed TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_owed_read ON public.onehr_csf_owed FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND group_id = ANY ((SELECT app.onehr_csf_sign_groups())::uuid[]));--> statement-breakpoint
-- An owed row is never deleted and closes once.
CREATE FUNCTION app.onehr_csf_owed_keep() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL
      AND to_jsonb(NEW) - '{closed_at,closed_how}'::text[] = to_jsonb(OLD) - '{closed_at,closed_how}'::text[] THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'An owed signature closes only when it is signed again.' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_owed_keep() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER onehr_csf_owed_keep BEFORE UPDATE OR DELETE ON public.onehr_csf_owed FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_owed_keep();--> statement-breakpoint
-- A signature given again is a row of its own for its unit; the group's row stays.
ALTER TABLE public.onehr_csf_sign DROP CONSTRAINT onehr_csf_sign_check;--> statement-breakpoint
ALTER TABLE public.onehr_csf_sign ADD CONSTRAINT onehr_csf_sign_unit CHECK (role <> 'bu' OR company_id IS NOT NULL);--> statement-breakpoint
-- The signature that counts. A unit: its own, else none while one is owed, else the group's. The group (unit NULL): none while any unit is owed.
CREATE FUNCTION app.onehr_csf_sign_counts(grp uuid, unit uuid, year integer, as_role text) RETURNS SETOF public.onehr_csf_sign
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.* FROM public.onehr_csf_sign s
  WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp AND s.fy = year AND s.role = as_role AND s.cleared_at IS NULL
    AND (s.company_id = unit OR s.company_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_owed o WHERE o.tenant_id = s.tenant_id AND o.group_id = grp AND o.fy = year AND o.role = as_role
        AND o.closed_at IS NULL AND (unit IS NULL OR o.company_id = unit)))
  ORDER BY s.company_id NULLS LAST LIMIT 1
$$;--> statement-breakpoint
-- The group's own signature as stored, whatever is owed.
CREATE FUNCTION app.onehr_csf_signed_group(grp uuid, year integer, as_role text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.onehr_csf_sign s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp
    AND s.company_id IS NULL AND s.fy = year AND s.role = as_role AND s.cleared_at IS NULL)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_signed(grp uuid, unit uuid, year integer, as_role text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM app.onehr_csf_sign_counts(grp, unit, year, as_role))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_sign_counts(uuid, uuid, integer, text), app.onehr_csf_signed_group(uuid, integer, text) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_bg_skipped(grp uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN app.onehr_csf_signed_group(grp, year, 'gceo') THEN false
    WHEN cardinality(app.onehr_csf_seated('bg_ceo', grp)) = 0 THEN true
    ELSE (SELECT coalesce(bool_and(p.status = 'frozen') AND bool_or(p.signed_gceo_at IS NULL AND p.signed_ec_at IS NOT NULL), false)
      FROM app.onehr_csf_group_plans(grp, year) p) END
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
  IF as_role = 'ec' AND cardinality(app.onehr_csf_seated('bg_ceo', grp)) = 0 AND NOT app.onehr_csf_signed_group(grp, year, 'gceo') THEN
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
  -- a BG CEO's or approver's row for one unit is a signature given again: their agree and their right to sign are the group's
  again boolean := TG_TABLE_NAME = 'onehr_csf_sign' AND NEW.role <> 'bu' AND NEW.company_id IS NOT NULL;
  scope uuid := CASE WHEN NOT again THEN NEW.company_id END;
BEGIN
  IF NEW.company_id IS NOT NULL THEN
    SELECT coalesce(c.parent_company_id, c.id) INTO NEW.group_id FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND c.id = NEW.company_id;
  ELSIF NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND c.id = NEW.group_id AND c.parent_company_id IS NULL) THEN
    RAISE EXCEPTION 'You are not the BG CEO of this group or the Group approver.' USING ERRCODE = '42501';
  END IF;
  -- one agree or signature in a group's year at a time
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', app.current_tenant_id(), NEW.group_id, NEW.fy), 0));
  why := app.onehr_csf_sign_refusal(NEW.group_id, scope, NEW.fy, NEW.role);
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
      AND t.company_id IS NOT DISTINCT FROM scope AND t.fy = NEW.fy AND t.role = NEW.role AND t.cleared_at IS NULL AND t.person_id = NEW.person_id) THEN
      RAISE EXCEPTION 'Agree the CSF plan before signing.' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.onehr_csf_signature g WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.signature_id AND g.person_id = NEW.person_id) THEN
      RAISE EXCEPTION 'Pick your own saved signature.' USING ERRCODE = '42501';
    END IF;
    IF again THEN
      UPDATE public.onehr_csf_owed o SET closed_at = now(), closed_how = 'signed' WHERE o.tenant_id = NEW.tenant_id AND o.group_id = NEW.group_id
        AND o.company_id = NEW.company_id AND o.fy = NEW.fy AND o.role = NEW.role AND o.closed_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'A signature is final.' USING ERRCODE = '42501'; END IF;
    ELSIF NEW.role <> 'bu' AND app.onehr_csf_signed_group(NEW.group_id, NEW.fy, NEW.role) THEN
      RAISE EXCEPTION 'A signature is final.' USING ERRCODE = '42501';
    END IF;
  END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (NEW.tenant_id, NEW.person_id, CASE TG_TABLE_NAME WHEN 'onehr_csf_tick' THEN 'csf_commit_tick' ELSE 'csf_commit_sign' END,
      app.onehr_csf_sign_subject(NEW.group_id, NEW.company_id, NEW.fy) || ' · ' || seat
      || CASE TG_TABLE_NAME WHEN 'onehr_csf_tick' THEN ' · the CSF plan agree: not agreed -> agreed' ELSE CASE WHEN again THEN ' · signature: reset -> signed again' ELSE ' · signature: not signed -> signed' END END);
  RETURN NEW;
END
$$;--> statement-breakpoint
-- A plan's status from the signatures on it: signed when every one it needs is in, else draft. Never freezes, never touches a frozen plan.
CREATE FUNCTION app.onehr_csf_restate(grp uuid, year integer, plan integer, actor integer) RETURNS text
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
    VALUES (app.current_tenant_id(), actor, 'csf_plan_status', format('plan:%s · status: %s -> %s', plan, was, want)
      || CASE WHEN actor IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
  RETURN want;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_restate(uuid, integer, integer, integer) FROM PUBLIC;--> statement-breakpoint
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
      VALUES (app.current_tenant_id(), actor, 'csf_plan_status', format('plan:%s · status: signed -> frozen · frozen by the commitment signing; %s action plan(s): start and end dates kept as their original dates', p.id, dated) || said);
  END LOOP;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_settle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- one signature covers every unit the signer owes; one statement brings them all
  IF NEW.role <> 'bu' AND NEW.company_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.onehr_csf_owed o WHERE o.tenant_id = NEW.tenant_id AND o.group_id = NEW.group_id
    AND o.fy = NEW.fy AND o.role = NEW.role AND o.closed_at IS NULL) THEN
    RAISE EXCEPTION 'Sign again for every unit you owe, not for some of them.' USING ERRCODE = '42501';
  END IF;
  PERFORM app.onehr_csf_settle(NEW.group_id, NEW.fy, NEW.person_id, NEW.role, NEW.company_id);
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_csf_sign_world(grp uuid, year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH mine AS (SELECT b.tenant_id, b.company_id FROM public.onehr_csf_branch_unit b JOIN public.company c ON c.tenant_id = b.tenant_id AND c.id = b.company_id
    WHERE b.tenant_id = app.current_tenant_id() AND coalesce(c.parent_company_id, c.id) = grp),
  whole AS (SELECT grp = ANY (app.onehr_csf_sign_groups()) AS yes)
  SELECT jsonb_build_object(
    'group', g.legal_name,
    'own', NOT whole.yes,
    'units', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name, 'holders', CASE WHEN whole.yes THEN to_jsonb(app.onehr_csf_seated('bu_ceo', c.id)) ELSE '[]' END)), '[]') FROM public.company c
      WHERE c.tenant_id = g.tenant_id AND coalesce(c.parent_company_id, c.id) = g.id AND (whole.yes OR c.id = (SELECT mine.company_id FROM mine))),
    'plans', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'unit', p.company_id, 'version', p.version, 'status', p.status,
      'bu', p.signed_bu_at, 'gceo', p.signed_gceo_at, 'ec', p.signed_ec_at)), '[]') FROM app.onehr_csf_group_plans(g.id, year) p
      WHERE whole.yes OR p.company_id = (SELECT mine.company_id FROM mine)),
    'ticks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'unit', t.company_id, 'role', t.role, 'person', t.person_id, 'wording', t.wording)), '[]') FROM public.onehr_csf_tick t
      WHERE t.tenant_id = g.tenant_id AND t.group_id = g.id AND t.fy = year AND t.cleared_at IS NULL AND whole.yes),
    'signs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'unit', s.company_id, 'role', s.role, 'person', s.person_id, 'signature', s.signature_id, 'wording', s.wording)), '[]') FROM public.onehr_csf_sign s
      WHERE s.tenant_id = g.tenant_id AND s.group_id = g.id AND s.fy = year AND s.cleared_at IS NULL AND whole.yes),
    'owed', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'unit', o.company_id, 'role', o.role, 'person', o.person_id) ORDER BY o.id), '[]') FROM public.onehr_csf_owed o
      WHERE o.tenant_id = g.tenant_id AND o.group_id = g.id AND o.fy = year AND o.closed_at IS NULL AND whole.yes),
    'window', (SELECT jsonb_build_array(w.opens_on, w.closes_on) FROM public.onehr_csf_sign_window w WHERE w.tenant_id = g.tenant_id AND w.fy = year),
    'open', (SELECT coalesce(jsonb_object_agg(o.role, o.open), '{}') FROM public.onehr_csf_sign_open o WHERE o.tenant_id = g.tenant_id AND o.fy = year),
    'gceo', CASE WHEN whole.yes THEN to_jsonb(app.onehr_csf_seated('bg_ceo', g.id)) ELSE '[]' END,
    'approver', CASE WHEN whole.yes THEN app.onehr_csf_approver() END,
    'seatsOn', app.onehr_csf_flag('onehr_csf') AND app.onehr_csf_flag('onehr_csf_seats'),
    'off', (SELECT coalesce(jsonb_agg(a), '[]') FROM unnest(ARRAY['csf.commit_bu', 'csf.commit_bg', 'csf.commit_bm', 'ec.commit_sign']) a WHERE app.onehr_leader_switch_off(a)),
    'admins', (SELECT coalesce(jsonb_agg(p.id), '[]') FROM public.onehr_ye_person p WHERE p.tenant_id = g.tenant_id AND p.left_at IS NULL
      AND (whole.yes OR p.id = app.onehr_csf_signer()) AND (p.id = ANY (app.onehr_csf_seated('bg_ceo', g.id)) OR p.id = app.onehr_csf_signer()
        OR EXISTS (SELECT 1 FROM mine JOIN public.onehr_csf_branch_manager m ON m.tenant_id = mine.tenant_id AND m.company_id = mine.company_id AND m.person_id = p.id)) AND app.onehr_csf_is_admin(p.id)),
    'me', app.onehr_csf_signer(),
    'signatures', (SELECT coalesce(jsonb_agg(x.id), '[]') FROM public.onehr_csf_signature x WHERE x.tenant_id = g.tenant_id AND x.person_id = app.onehr_csf_signer()),
    'cosigners', (SELECT coalesce(jsonb_agg(jsonb_build_object('plan', s.plan_company_id, 'member', s.member_company_id, 'sort', s.sort) ORDER BY s.plan_company_id, s.sort), '[]')
      FROM public.onehr_csf_cosigner s WHERE s.tenant_id = g.tenant_id AND s.group_id = g.id AND whole.yes),
    'branchUnit', (SELECT mine.company_id FROM mine),
    'branches', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', b.code, 'name', b.name) ORDER BY b.sort, b.code), '[]') FROM mine JOIN public.onehr_csf_branch b ON b.tenant_id = mine.tenant_id
      WHERE whole.yes OR EXISTS (SELECT 1 FROM public.onehr_csf_branch_manager m WHERE m.tenant_id = b.tenant_id AND m.branch = b.code AND m.person_id = app.onehr_csf_signer())),
    'managers', (SELECT coalesce(jsonb_agg(jsonb_build_object('branch', m.branch, 'person', m.person_id, 'left', p.left_at IS NOT NULL,
        'owner', EXISTS (SELECT 1 FROM public.onehr_csf_role_person r WHERE r.tenant_id = m.tenant_id AND r.role = 'owner' AND r.person_id = m.person_id)) ORDER BY m.branch), '[]')
      FROM mine JOIN public.onehr_csf_branch_manager m ON m.tenant_id = mine.tenant_id AND m.company_id = mine.company_id JOIN public.onehr_ye_person p ON p.tenant_id = m.tenant_id AND p.id = m.person_id
      WHERE whole.yes OR m.person_id = app.onehr_csf_signer()),
    'branchCommits', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'unit', c.company_id, 'branch', c.branch, 'person', c.person_id, 'wording', c.wording, 'agreed', c.agreed_at,
        'signature', c.signature_id, 'signedWording', c.signed_wording, 'signed', c.signed_at) ORDER BY c.id), '[]') FROM public.onehr_csf_branch_commit c
      WHERE c.tenant_id = g.tenant_id AND c.group_id = g.id AND c.fy = year AND c.cleared_at IS NULL AND (whole.yes OR c.person_id = app.onehr_csf_signer())),
    'today', (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  FROM public.company g CROSS JOIN whole
  WHERE g.tenant_id = app.current_tenant_id() AND g.id = grp AND g.parent_company_id IS NULL AND (whole.yes OR g.id = ANY (app.onehr_csf_branch_groups()))
$$;
