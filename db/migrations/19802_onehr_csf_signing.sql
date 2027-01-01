-- OneHR CSF port: signing a year's plans. The window, the per-role switch, saved signatures, agrees (ticks) and signatures.
-- Source: OneHR, source_module (the csf_commit_* tables) and source_module_commit (check_ready, tick, sign). The same rules are in csf-signing.ts and
-- csf-signing-read.ts, which give the words on screen; change both together.
-- A tick or a signature is written only by the signer, in their own session, holding the seat, inside the open window. Nothing
-- here is deleted or changed by the app; a cleared row keeps its place with who, when and why.
-- Not here yet: branch managers, co-signed units, the budget, signed copies, Reopen and Reset.

CREATE TABLE public.onehr_csf_sign_window (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  fy integer NOT NULL CHECK (fy BETWEEN 2000 AND 2100),
  opens_on date NOT NULL,
  -- empty: open until a date is given
  closes_on date,
  set_by uuid REFERENCES public.app_user(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, fy),
  CHECK (closes_on IS NULL OR closes_on >= opens_on)
);--> statement-breakpoint
CREATE TABLE public.onehr_csf_sign_window_log (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  fy integer NOT NULL,
  old_opens_on date,
  old_closes_on date,
  new_opens_on date NOT NULL,
  new_closes_on date,
  reason text,
  changed_by uuid REFERENCES public.app_user(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);--> statement-breakpoint
-- Which signers may sign yet, role by role. No row = held.
CREATE TABLE public.onehr_csf_sign_open (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  fy integer NOT NULL CHECK (fy BETWEEN 2000 AND 2100),
  role text NOT NULL CHECK (role IN ('bm', 'bu', 'gceo', 'ec')),
  open boolean NOT NULL DEFAULT false,
  set_by uuid REFERENCES public.app_user(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, fy, role)
);--> statement-breakpoint
CREATE TABLE public.onehr_csf_signature (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  person_id integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('draw', 'upload')),
  -- a PNG of at most 2 MB
  image bytea NOT NULL CHECK (octet_length(image) BETWEEN 9 AND 2097152 AND substring(image FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES public.onehr_ye_person (tenant_id, id)
);--> statement-breakpoint
-- company_id is empty for the BG CEO and the Group approver, who sign for the whole business group (group_id).
CREATE TABLE public.onehr_csf_tick (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  group_id uuid NOT NULL REFERENCES public.company(id),
  company_id uuid REFERENCES public.company(id),
  fy integer NOT NULL,
  role text NOT NULL CHECK (role IN ('bu', 'gceo')),
  person_id integer NOT NULL,
  wording text NOT NULL CHECK (btrim(wording) <> '' AND length(wording) <= 400),
  agreed_at timestamptz NOT NULL DEFAULT now(),
  cleared_at timestamptz,
  cleared_by uuid REFERENCES public.app_user(id),
  clear_reason text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES public.onehr_ye_person (tenant_id, id),
  CHECK ((role = 'bu') = (company_id IS NOT NULL)),
  CHECK (cleared_at IS NULL OR btrim(coalesce(clear_reason, '')) <> '')
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_csf_tick_active ON public.onehr_csf_tick (tenant_id, group_id, company_id, fy, role) NULLS NOT DISTINCT WHERE cleared_at IS NULL;--> statement-breakpoint
CREATE TABLE public.onehr_csf_sign (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  group_id uuid NOT NULL REFERENCES public.company(id),
  company_id uuid REFERENCES public.company(id),
  fy integer NOT NULL,
  role text NOT NULL CHECK (role IN ('bu', 'gceo', 'ec')),
  person_id integer NOT NULL,
  user_id uuid NOT NULL REFERENCES public.app_user(id),
  signature_id integer NOT NULL,
  wording text NOT NULL CHECK (btrim(wording) <> '' AND length(wording) <= 400),
  signed_at timestamptz NOT NULL DEFAULT now(),
  cleared_at timestamptz,
  cleared_by uuid REFERENCES public.app_user(id),
  clear_reason text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES public.onehr_ye_person (tenant_id, id),
  FOREIGN KEY (tenant_id, signature_id) REFERENCES public.onehr_csf_signature (tenant_id, id),
  CHECK ((role = 'bu') = (company_id IS NOT NULL)),
  CHECK (cleared_at IS NULL OR btrim(coalesce(clear_reason, '')) <> '')
);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_csf_sign_active ON public.onehr_csf_sign (tenant_id, group_id, company_id, fy, role) NULLS NOT DISTINCT WHERE cleared_at IS NULL;--> statement-breakpoint
CREATE INDEX onehr_csf_sign_signature ON public.onehr_csf_sign (tenant_id, signature_id);--> statement-breakpoint
ALTER TABLE public.onehr_csf_sign_window ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_csf_sign_window_log ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_csf_sign_open ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_csf_signature ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_csf_tick ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_csf_sign ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_sign_window, public.onehr_csf_sign_window_log, public.onehr_csf_sign_open, public.onehr_csf_signature,
  public.onehr_csf_tick, public.onehr_csf_sign FROM PUBLIC, ai_hr_app;--> statement-breakpoint

-- Who sits in a seat today, as OneHR people. seat 'bu_ceo' takes the unit, 'bg_ceo' the group.
CREATE FUNCTION app.onehr_csf_seated(wanted_seat text, wanted_company uuid) RETURNS integer[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT p.id), '{}') FROM public.performance_leader_seat s
  JOIN public.onehr_ye_person p ON p.tenant_id = s.tenant_id AND p.employment_id = s.holder_employment_id AND p.left_at IS NULL
  WHERE s.tenant_id = app.current_tenant_id() AND s.seat_type = wanted_seat AND s.company_id = wanted_company AND s.ended_at IS NULL
    AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
    AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
$$;--> statement-breakpoint
CREATE FUNCTION app.onehr_csf_approver() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT min(p.id) FROM public.onehr_ye_person p
  WHERE p.tenant_id = app.current_tenant_id() AND p.left_at IS NULL AND p.employment_id = (app.onehr_chair_state() ->> 'chair')::uuid
$$;--> statement-breakpoint
-- The newest version of each unit's plan in the group, one row a unit.
CREATE FUNCTION app.onehr_csf_group_plans(grp uuid, year integer) RETURNS SETOF public.onehr_csf_plan
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT ON (p.company_id) p.* FROM public.onehr_csf_plan p
  JOIN public.company c ON c.tenant_id = p.tenant_id AND c.id = p.company_id
  WHERE p.tenant_id = app.current_tenant_id() AND p.fy = year AND coalesce(c.parent_company_id, c.id) = grp
  ORDER BY p.company_id, p.version DESC, p.id DESC
$$;--> statement-breakpoint
CREATE FUNCTION app.onehr_csf_signed(grp uuid, unit uuid, year integer, as_role text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.onehr_csf_sign s WHERE s.tenant_id = app.current_tenant_id() AND s.group_id = grp
    AND s.company_id IS NOT DISTINCT FROM unit AND s.fy = year AND s.role = as_role AND s.cleared_at IS NULL)
$$;--> statement-breakpoint
-- A BU CEO seat makes a step unless it is empty or the group's own BG CEO sits in it.
CREATE FUNCTION app.onehr_csf_bu_step(grp uuid, unit uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN app.onehr_csf_signed(grp, unit, year, 'bu') OR EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = unit AND p.signed_bu_at IS NOT NULL) THEN true
    WHEN EXISTS (SELECT 1 FROM app.onehr_csf_group_plans(grp, year) p WHERE p.company_id = unit AND p.status = 'frozen' AND p.signed_ec_at IS NOT NULL) THEN false
    ELSE EXISTS (SELECT 1 FROM unnest(app.onehr_csf_seated('bu_ceo', unit)) h JOIN public.onehr_ye_person p ON p.tenant_id = app.current_tenant_id() AND p.id = h
      WHERE p.role = 'admin' OR NOT h = ANY (app.onehr_csf_seated('bg_ceo', grp))) END
$$;--> statement-breakpoint
-- The BG CEO's signature is not needed: nobody is seated, or the Group approver signed every unit past them.
CREATE FUNCTION app.onehr_csf_bg_skipped(grp uuid, year integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN app.onehr_csf_signed(grp, NULL, year, 'gceo') THEN false
    WHEN cardinality(app.onehr_csf_seated('bg_ceo', grp)) = 0 THEN true
    ELSE (SELECT coalesce(bool_and(p.status = 'frozen') AND bool_or(p.signed_gceo_at IS NULL AND p.signed_ec_at IS NOT NULL), false)
      FROM app.onehr_csf_group_plans(grp, year) p) END
$$;--> statement-breakpoint

-- Why the signed-in person may not agree or sign here now; null when they may. An admin has no seat of their own to sign from.
CREATE FUNCTION app.onehr_csf_sign_refusal(grp uuid, unit uuid, year integer, as_role text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me integer := app.onehr_ye_me();
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  win record;
  plan record;
  orphans integer;
BEGIN
  IF me IS NULL OR app.onehr_ye_super() THEN RETURN 'Only the person in the seat agrees or signs, in their own session.'; END IF;
  IF as_role = 'bu' THEN
    IF NOT me = ANY (app.onehr_csf_seated('bu_ceo', unit)) THEN RETURN 'You do not hold the BU CEO seat of this unit.'; END IF;
    IF NOT app.onehr_csf_bu_step(grp, unit, year) THEN RETURN 'This unit has no BU CEO step: the BG CEO signs for it, for the group.'; END IF;
  ELSIF as_role = 'gceo' AND NOT me = ANY (app.onehr_csf_seated('bg_ceo', grp)) OR as_role = 'ec' AND me IS DISTINCT FROM app.onehr_csf_approver() THEN
    RETURN 'You are not the BG CEO of this group or the Group approver.';
  END IF;
  -- the seat gives the CSF role while the switch is on
  IF NOT (app.onehr_csf_flag('onehr_csf') AND app.onehr_csf_flag('onehr_csf_seats')) THEN RETURN 'You don''t hold this CSF role.'; END IF;
  IF app.onehr_leader_switch_off(CASE as_role WHEN 'bu' THEN 'csf.commit_bu' WHEN 'gceo' THEN 'csf.commit_bg' ELSE 'ec.commit_sign' END) THEN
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
CREATE FUNCTION app.onehr_csf_sign_subject(grp uuid, unit uuid, year integer) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT format('FY%s %s', year, (SELECT c.legal_name FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND c.id = grp))
    || coalesce(' / ' || (SELECT c.legal_name FROM public.company c WHERE c.tenant_id = app.current_tenant_id() AND c.id = unit), '')
$$;--> statement-breakpoint

-- The one gate for an agree and a signature. The database fills who, when and the group; the caller's own words for them are ignored.
CREATE FUNCTION app.onehr_csf_sign_guard() RETURNS trigger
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
  NEW.tenant_id := app.current_tenant_id(); NEW.person_id := app.onehr_ye_me();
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
CREATE TRIGGER onehr_csf_tick_guard BEFORE INSERT ON public.onehr_csf_tick FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_sign_guard();--> statement-breakpoint
CREATE TRIGGER onehr_csf_sign_guard BEFORE INSERT ON public.onehr_csf_sign FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_sign_guard();--> statement-breakpoint

-- What was agreed or signed never changes, whoever asks: only a live row may be cleared, once, with who, when and why.
CREATE FUNCTION app.onehr_csf_sign_keep() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME <> 'onehr_csf_signature' THEN
    IF to_jsonb(OLD) ->> 'cleared_at' IS NULL AND to_jsonb(NEW) ->> 'cleared_at' IS NOT NULL
      AND to_jsonb(NEW) - '{cleared_at,cleared_by,clear_reason}'::text[] = to_jsonb(OLD) - '{cleared_at,cleared_by,clear_reason}'::text[] THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'A signature is final.' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
CREATE TRIGGER onehr_csf_tick_keep BEFORE UPDATE OR DELETE ON public.onehr_csf_tick FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_sign_keep();--> statement-breakpoint
CREATE TRIGGER onehr_csf_sign_keep BEFORE UPDATE OR DELETE ON public.onehr_csf_sign FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_sign_keep();--> statement-breakpoint
CREATE TRIGGER onehr_csf_signature_keep BEFORE UPDATE OR DELETE ON public.onehr_csf_signature FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_sign_keep();--> statement-breakpoint

-- The window and the switches: the super admin's, each change logged.
CREATE FUNCTION app.onehr_csf_sign_setting_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  act text;
  said text;
  why text;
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
    act := 'csf_commit_sign_open';
    said := format('FY%s · %s signing: %s', NEW.fy, CASE to_jsonb(NEW) ->> 'role' WHEN 'bm' THEN 'Branch manager' WHEN 'bu' THEN 'BU CEO' WHEN 'gceo' THEN 'BG CEO' ELSE 'Group approver' END,
      CASE WHEN (to_jsonb(NEW) ->> 'open')::boolean THEN 'open' ELSE 'held' END);
  END IF;
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
    VALUES (NEW.tenant_id, app.onehr_ye_me(), act, said || CASE WHEN app.onehr_ye_me() IS NULL THEN ' · by login ' || coalesce(app.current_user_id()::text, 'none') ELSE '' END);
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER onehr_csf_sign_window_log BEFORE INSERT OR UPDATE ON public.onehr_csf_sign_window FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_sign_setting_log();--> statement-breakpoint
CREATE TRIGGER onehr_csf_sign_open_log BEFORE INSERT OR UPDATE ON public.onehr_csf_sign_open FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_sign_setting_log();--> statement-breakpoint

-- The business groups whose signing the signed-in person sees: the super admin and the Group approver all, a CEO seat its own group.
CREATE FUNCTION app.onehr_csf_sign_groups() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT coalesce(c.parent_company_id, c.id)), '{}') FROM public.company c
  WHERE c.tenant_id = app.current_tenant_id() AND app.onehr_csf_flag('onehr_csf')
    AND (app.onehr_ye_super() OR app.onehr_ye_me() = app.onehr_csf_approver() OR c.id = ANY (app.onehr_csf_seat_units()))
$$;--> statement-breakpoint
-- A saved signature is seen by its owner, the super admin, and those who see a group it signed in.
CREATE FUNCTION app.onehr_csf_signature_seen(wanted integer, owner integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(owner = app.onehr_ye_me(), false) OR app.onehr_ye_super() OR EXISTS (SELECT 1 FROM public.onehr_csf_sign s
    WHERE s.tenant_id = app.current_tenant_id() AND s.signature_id = wanted AND s.group_id = ANY (app.onehr_csf_sign_groups()))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_seated(text, uuid), app.onehr_csf_approver(), app.onehr_csf_group_plans(uuid, integer), app.onehr_csf_signed(uuid, uuid, integer, text),
  app.onehr_csf_bu_step(uuid, uuid, integer), app.onehr_csf_bg_skipped(uuid, integer), app.onehr_csf_sign_refusal(uuid, uuid, integer, text), app.onehr_csf_sign_subject(uuid, uuid, integer),
  app.onehr_csf_sign_guard(), app.onehr_csf_sign_keep(), app.onehr_csf_sign_setting_log(), app.onehr_csf_sign_groups(), app.onehr_csf_signature_seen(integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_sign_groups(), app.onehr_csf_signature_seen(integer, integer) TO ai_hr_app;--> statement-breakpoint

GRANT SELECT ON public.onehr_csf_sign_window, public.onehr_csf_sign_window_log, public.onehr_csf_sign_open, public.onehr_csf_signature, public.onehr_csf_tick, public.onehr_csf_sign TO ai_hr_app;--> statement-breakpoint
GRANT INSERT (tenant_id, fy, opens_on, closes_on), UPDATE (opens_on, closes_on) ON public.onehr_csf_sign_window TO ai_hr_app;--> statement-breakpoint
GRANT INSERT (tenant_id, fy, role, open), UPDATE (open) ON public.onehr_csf_sign_open TO ai_hr_app;--> statement-breakpoint
GRANT INSERT (tenant_id, person_id, kind, image) ON public.onehr_csf_signature TO ai_hr_app;--> statement-breakpoint
GRANT INSERT (tenant_id, group_id, company_id, fy, role, wording) ON public.onehr_csf_tick TO ai_hr_app;--> statement-breakpoint
GRANT INSERT (tenant_id, group_id, company_id, fy, role, signature_id, wording) ON public.onehr_csf_sign TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_sign_window_read ON public.onehr_csf_sign_window FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.onehr_ye_super()) OR (SELECT app.onehr_csf_door())));--> statement-breakpoint
CREATE POLICY onehr_csf_sign_window_add ON public.onehr_csf_sign_window FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_csf_sign_window_set ON public.onehr_csf_sign_window FOR UPDATE TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_csf_sign_window_log_read ON public.onehr_csf_sign_window_log FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_csf_sign_open_read ON public.onehr_csf_sign_open FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND ((SELECT app.onehr_ye_super()) OR (SELECT app.onehr_csf_door())));--> statement-breakpoint
CREATE POLICY onehr_csf_sign_open_add ON public.onehr_csf_sign_open FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_csf_sign_open_set ON public.onehr_csf_sign_open FOR UPDATE TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE POLICY onehr_csf_signature_read ON public.onehr_csf_signature FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND app.onehr_csf_signature_seen(id, person_id));--> statement-breakpoint
CREATE POLICY onehr_csf_signature_add ON public.onehr_csf_signature FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND person_id = (SELECT app.onehr_ye_me()) AND cardinality((SELECT app.onehr_csf_sign_groups())) > 0);--> statement-breakpoint
CREATE POLICY onehr_csf_tick_read ON public.onehr_csf_tick FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND group_id = ANY ((SELECT app.onehr_csf_sign_groups())::uuid[]));--> statement-breakpoint
CREATE POLICY onehr_csf_tick_add ON public.onehr_csf_tick FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND person_id = (SELECT app.onehr_ye_me()));--> statement-breakpoint
CREATE POLICY onehr_csf_sign_read ON public.onehr_csf_sign FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND group_id = ANY ((SELECT app.onehr_csf_sign_groups())::uuid[]));--> statement-breakpoint
CREATE POLICY onehr_csf_sign_add ON public.onehr_csf_sign FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND person_id = (SELECT app.onehr_ye_me()));
