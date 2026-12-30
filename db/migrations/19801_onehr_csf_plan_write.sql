-- OneHR: changing a CSF plan. The columns the app may write, the rule for each line change worked out again from the
-- signed-in person, and a Changes row for every change however it is made.
--
-- The same rules are the plan writer's (packs/strategy-scorecard/onehr/csf-plan-write.ts, over csf-plan-super.ts,
-- csf-target-signed.ts and csf-owner-lock.ts): change both together.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.

CREATE TABLE public.onehr_csf_change (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  plan_id integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('csf', 'kpi', 'ap', 'ind', 'plan')),
  row_id integer,
  label text,
  action text NOT NULL CHECK (action IN ('add', 'edit', 'remove', 'put_back', 'reorder', 'edit_month')),
  month integer CHECK (month BETWEEN 1 AND 12),
  changes jsonb,
  reason text,
  plan_status text NOT NULL,
  by_user uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES public.onehr_csf_plan(tenant_id, id) ON DELETE CASCADE
);--> statement-breakpoint
CREATE INDEX onehr_csf_change_plan_idx ON public.onehr_csf_change (tenant_id, plan_id, id);--> statement-breakpoint
ALTER TABLE public.onehr_csf_change ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_change FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_change TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_change_read ON public.onehr_csf_change FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_change.tenant_id AND p.id = onehr_csf_change.plan_id));--> statement-breakpoint

-- The day a unit's set-up was confirmed: its draft is then read-only on the plan page until it is reopened.
ALTER TABLE public.onehr_csf_setup ADD COLUMN completed_at timestamptz,
  ADD COLUMN completed_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL;--> statement-breakpoint

-- Everything the rules ask about the signed-in person and one plan; null when they can't read that plan. `phase` is
-- csfStage, `inUse` planInUse, `pageOpen` whether the plan page (not the drawer) still writes on it.
CREATE FUNCTION app.onehr_csf_facts(wanted integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH plan AS (
    SELECT p.*, s.open_on, s.close_on, s.completed_at, coalesce(y.running, false) AS running,
      (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today,
      p.company_id = ANY (app.onehr_csf_units()) AS sees, p.company_id = ANY (app.onehr_csf_coord_units()) AS coord,
      p.status <> 'frozen' OR NOT EXISTS (SELECT 1 FROM public.onehr_csf_plan n WHERE n.tenant_id = p.tenant_id
        AND n.company_id = p.company_id AND n.fy = p.fy AND n.status = 'frozen' AND n.version > p.version) AS in_use,
      app.onehr_ye_super() AS super, coalesce(app.onehr_my_access() -> 'adminRole' -> 'items', '[]'::jsonb) AS items
    FROM public.onehr_csf_plan p
    LEFT JOIN public.onehr_csf_setup s ON s.tenant_id = p.tenant_id AND s.company_id = p.company_id AND s.fy = p.fy
    LEFT JOIN public.onehr_csf_year y ON y.tenant_id = p.tenant_id AND y.fy = p.fy
    WHERE p.tenant_id = app.current_tenant_id() AND p.id = wanted
      AND (p.company_id = ANY (app.onehr_csf_units() || app.onehr_csf_coord_units()) OR p.id = ANY (app.onehr_csf_my_plans()))
  )
  SELECT jsonb_build_object('status', status, 'inUse', in_use, 'super', super AND sees, 'coordinator', coord,
    'phase', CASE WHEN CASE WHEN close_on IS NOT NULL THEN today > close_on ELSE running END THEN 'checkin'
      WHEN open_on <= today THEN 'setup' WHEN running THEN 'checkin' ELSE 'signing' END,
    'me', app.onehr_ye_me(), 'ownerRole', app.onehr_csf_holds('owner'),
    'pageOpen', status = 'draft' AND completed_at IS NULL OR status = 'frozen' AND in_use,
    'pageAdmin', sees AND items ? CASE WHEN status = 'frozen' THEN 'csf.amend' ELSE 'csf.plan' END,
    'planKpiAdmin', sees AND (super OR items ? 'csf.plan_kpi'))
  FROM plan
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_facts(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_facts(integer) TO ai_hr_app;--> statement-breakpoint

-- Before a line is added or changed: the writer's own rules again, for whoever is signed in. A load with nobody signed in
-- is the owner's, and passes.
CREATE FUNCTION app.onehr_csf_line_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  kind text := TG_ARGV[0];
  f jsonb;
  was jsonb;
  now_ jsonb := to_jsonb(NEW);
  col text;
  allowed boolean;
  page boolean;
  phase text;
  frozen boolean;
  coord boolean;
  is_super boolean;
  owns boolean := false;
  line record;
BEGIN
  IF app.current_user_id() IS NULL THEN RETURN NEW; END IF;
  -- one change to a plan at a time, and never while its status moves
  PERFORM 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.plan_id FOR UPDATE;
  f := app.onehr_csf_facts(NEW.plan_id);
  IF f IS NULL OR NOT (f ->> 'inUse')::boolean THEN RAISE EXCEPTION 'This plan is read-only.' USING ERRCODE = '42501'; END IF;
  is_super := (f ->> 'super')::boolean; coord := (f ->> 'coordinator')::boolean; phase := f ->> 'phase';
  frozen := f ->> 'status' = 'frozen';
  IF NOT is_super AND phase = 'signing' THEN
    RAISE EXCEPTION 'Set-up has not opened yet, so only the super admin changes this plan.' USING ERRCODE = '42501';
  END IF;
  IF frozen AND btrim(coalesce(current_setting('app.onehr_csf_reason', true), '')) = '' THEN
    RAISE EXCEPTION 'Say why this plan changes.' USING ERRCODE = '42501';
  END IF;
  page := (is_super OR (f ->> 'pageAdmin')::boolean) AND (f ->> 'pageOpen')::boolean;

  -- the KPI and CSF a line sits under are live lines of the plan, and match each other
  IF kind IN ('ap', 'ind') AND now_ ->> 'archived_at' IS NULL AND now_ ->> 'kpi_id' IS NOT NULL
    AND (TG_OP = 'INSERT' OR now_ ->> 'kpi_id' IS DISTINCT FROM to_jsonb(OLD) ->> 'kpi_id' OR now_ ->> 'factor_id' IS DISTINCT FROM to_jsonb(OLD) ->> 'factor_id')
    AND NOT EXISTS (SELECT 1 FROM public.onehr_csf_kpi k WHERE k.tenant_id = NEW.tenant_id AND k.plan_id = NEW.plan_id
      AND k.id = (now_ ->> 'kpi_id')::integer AND k.archived_at IS NULL AND k.factor_id = (now_ ->> 'factor_id')::integer) THEN
    RAISE EXCEPTION 'Pick a KPI of that CSF.' USING ERRCODE = '42501';
  END IF;
  IF kind <> 'csf' AND (TG_OP = 'INSERT' OR now_ ->> 'factor_id' IS DISTINCT FROM to_jsonb(OLD) ->> 'factor_id') THEN
    SELECT x.archived_at, x.group_std_fy INTO line FROM public.onehr_csf_factor x
      WHERE x.tenant_id = NEW.tenant_id AND x.plan_id = NEW.plan_id AND x.id = (now_ ->> 'factor_id')::integer;
    IF now_ ->> 'factor_id' IS NOT NULL AND (NOT FOUND OR line.archived_at IS NOT NULL) THEN
      RAISE EXCEPTION 'That CSF is not in this plan.' USING ERRCODE = '42501';
    END IF;
    IF kind = 'kpi' AND line.group_std_fy IS NOT NULL THEN
      RAISE EXCEPTION 'The Group CSF is changed by Group CSF admin, not here.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF kind = 'csf' THEN allowed := is_super AND page;
    ELSIF kind = 'kpi' THEN allowed := is_super;
    ELSIF kind = 'ind' THEN allowed := page;
    ELSE
      SELECT EXISTS (SELECT 1 FROM public.onehr_csf_kpi k WHERE k.tenant_id = NEW.tenant_id AND k.id = (now_ ->> 'kpi_id')::integer
        AND k.owner_person_id = (f ->> 'me')::integer) AND (f ->> 'ownerRole')::boolean INTO owns;
      allowed := is_super OR page OR coord OR (owns AND phase = 'setup');
    END IF;
    IF NOT coalesce(allowed, false) THEN
      RAISE EXCEPTION '%', CASE WHEN kind IN ('csf', 'kpi') AND NOT is_super THEN 'Only the super admin adds, removes or puts back a KPI or a CSF.'
        ELSE 'You can''t change that on this plan.' END USING ERRCODE = '42501';
    END IF;
    IF kind = 'csf' AND frozen AND coalesce((now_ ->> 'weight')::numeric, 0) <> 0 THEN
      RAISE EXCEPTION 'On a frozen plan a new CSF comes in at weight 0.' USING ERRCODE = '42501';
    END IF;
    IF kind = 'kpi' AND frozen THEN NEW.target_signed := 0; END IF;
    RETURN NEW;
  END IF;

  was := to_jsonb(OLD);
  IF was ->> 'archived_at' IS NOT NULL THEN RAISE EXCEPTION 'That line was removed from this plan.' USING ERRCODE = '42501'; END IF;
  IF (was ->> (CASE kind WHEN 'csf' THEN 'group_std_fy' ELSE 'group_std_ord' END)) IS NOT NULL THEN
    RAISE EXCEPTION 'The Group CSF is changed by Group CSF admin, not here.' USING ERRCODE = '42501';
  END IF;

  IF now_ ->> 'archived_at' IS NOT NULL THEN
    IF NOT is_super OR kind IN ('csf', 'ind') AND NOT page THEN
      RAISE EXCEPTION '%', CASE WHEN is_super THEN 'This plan is read-only.' WHEN kind = 'ap' THEN 'Only the super admin removes an action plan.'
        WHEN kind = 'ind' THEN 'Only the super admin removes a leading indicator.'
        ELSE 'Only the super admin adds, removes or puts back a KPI or a CSF.' END USING ERRCODE = '42501';
    END IF;
    IF (now_ - 'archived_at' - 'archive_reason') IS DISTINCT FROM (was - 'archived_at' - 'archive_reason') THEN
      RAISE EXCEPTION 'A line is removed as it stands.' USING ERRCODE = '42501';
    END IF;
    IF kind = 'csf' AND EXISTS (SELECT 1 FROM public.onehr_csf_kpi k WHERE k.tenant_id = NEW.tenant_id AND k.factor_id = NEW.id AND k.archived_at IS NULL)
      OR kind = 'csf' AND EXISTS (SELECT 1 FROM public.onehr_csf_action a WHERE a.tenant_id = NEW.tenant_id AND a.factor_id = NEW.id AND a.archived_at IS NULL)
      OR kind = 'kpi' AND EXISTS (SELECT 1 FROM public.onehr_csf_kpi k WHERE k.tenant_id = NEW.tenant_id AND k.parent_kpi_id = NEW.id AND k.archived_at IS NULL)
      OR kind = 'kpi' AND EXISTS (SELECT 1 FROM public.onehr_csf_action a WHERE a.tenant_id = NEW.tenant_id AND a.archived_at IS NULL AND NEW.id IN (a.kpi_id, a.part_kpi_id)) THEN
      RAISE EXCEPTION 'Take the lines under it off first.' USING ERRCODE = '42501';
    END IF;
    NEW.archived_at := now(); NEW.archived_by := app.current_user_id();
    RETURN NEW;
  END IF;

  IF kind = 'ap' THEN
    SELECT EXISTS (SELECT 1 FROM public.onehr_csf_kpi k WHERE k.tenant_id = OLD.tenant_id AND k.id = (was ->> 'kpi_id')::integer
      AND k.owner_person_id = (f ->> 'me')::integer) AND (f ->> 'ownerRole')::boolean INTO owns;
  ELSIF kind = 'kpi' THEN
    owns := coalesce(was ->> 'owner_person_id' = f ->> 'me', false) AND (f ->> 'ownerRole')::boolean;
  END IF;

  FOR col IN SELECT n.key FROM jsonb_each(now_) n WHERE n.value IS DISTINCT FROM was -> n.key LOOP
    IF col IN ('owner_person_id', 'co_owner_person_id', 'escalate_person_id') AND now_ ->> col IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person p WHERE p.tenant_id = NEW.tenant_id AND p.id = (now_ ->> col)::integer AND p.left_at IS NULL AND p.role <> 'admin') THEN
      RAISE EXCEPTION 'Pick the owner from the list.' USING ERRCODE = '42501';
    END IF;
    IF col = 'owner_person_id' AND kind IN ('kpi', 'ap') AND now_ ->> col IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_person p JOIN public.employment h ON h.tenant_id = p.tenant_id AND h.id = p.employment_id
        JOIN public.onehr_csf_plan own ON own.tenant_id = p.tenant_id AND own.id = NEW.plan_id
        WHERE p.tenant_id = NEW.tenant_id AND p.id = (now_ ->> col)::integer AND h.company_id = own.company_id AND h.voided_at IS NULL) THEN
      RAISE EXCEPTION 'Pick someone from this unit.' USING ERRCODE = '42501';
    END IF;
    IF kind = 'csf' THEN allowed := is_super;
    ELSIF kind = 'ind' THEN allowed := page;
    ELSIF kind = 'kpi' THEN
      IF col = 'owner_person_id' AND was ->> 'owner_person_id' IS NOT NULL AND phase = 'checkin' THEN
        -- after set-up a held KPI owner: an admin acting for the unit, with a reason
        IF NOT (f ->> 'planKpiAdmin')::boolean THEN
          RAISE EXCEPTION 'After set-up, only Group CSF admin changes the KPI owner, with a reason (for example, the holder has left).' USING ERRCODE = '42501';
        END IF;
        IF btrim(coalesce(current_setting('app.onehr_csf_reason', true), '')) = '' THEN
          RAISE EXCEPTION 'Add a note on why the KPI owner changes.' USING ERRCODE = '42501';
        END IF;
        allowed := true;
      ELSIF is_super THEN allowed := true;
      ELSIF col IN ('target', 'unit', 'ytd_basis') AND frozen THEN
        allowed := was ->> 'target_signed' = '0' AND phase = 'setup' AND coord;
        IF NOT coalesce(allowed, false) THEN
          RAISE EXCEPTION 'KPI %: %', was ->> 'number', CASE WHEN was ->> 'target_signed' = '0'
            THEN 'Only the super admin changes the year target, unit and year reading now.'
            ELSE 'Signed: only the super admin changes the year target, unit and year reading.' END USING ERRCODE = '42501';
        END IF;
      ELSIF col = 'weight' THEN allowed := (page AND NOT frozen) OR (coord AND phase = 'setup');
      ELSIF col = 'is_gate' THEN allowed := page;
      ELSE allowed := page OR coord OR (owns AND phase = 'setup' AND col <> 'owner_person_id');
      END IF;
    ELSE
      IF col = 'owner_person_id' AND now_ ->> col IS NULL AND NOT is_super THEN
        RAISE EXCEPTION 'Only the super admin leaves an action plan with no owner: pick who owns it.' USING ERRCODE = '42501';
      END IF;
      allowed := is_super OR page OR coord OR (owns AND phase = 'setup');
      IF allowed AND col = 'kpi_id' AND NOT (is_super OR page OR coord) THEN
        SELECT EXISTS (SELECT 1 FROM public.onehr_csf_kpi k WHERE k.tenant_id = NEW.tenant_id AND k.id = (now_ ->> 'kpi_id')::integer
          AND k.owner_person_id = (f ->> 'me')::integer) INTO allowed;
      END IF;
    END IF;
    IF NOT coalesce(allowed, false) THEN
      RAISE EXCEPTION '%', CASE WHEN kind = 'csf' THEN 'Only the super admin changes a CSF.'
        ELSE format('You can''t change the %s on this plan.', replace(replace(col, '_person_id', ''), '_', ' ')) END USING ERRCODE = '42501';
    END IF;
  END LOOP;
  IF kind = 'kpi' AND now_ IS DISTINCT FROM was THEN
    NEW.updated_at := now();
    -- a changed baseline is no longer the one that was checked; once a person is named the role shown until then goes
    IF NEW.baseline IS DISTINCT FROM OLD.baseline THEN NEW.baseline_checked_by := NULL; NEW.baseline_checked_at := NULL; END IF;
    IF NEW.owner_person_id IS NOT NULL THEN NEW.owner_role_text := NULL; END IF;
  END IF;
  IF kind = 'ap' THEN
    IF NEW.start_on > NEW.end_on THEN RAISE EXCEPTION 'The start date can''t be after the end date.' USING ERRCODE = '42501'; END IF;
    -- a frozen plan keeps the dates it was signed with
    IF NOT frozen THEN NEW.original_start_on := NEW.start_on; NEW.original_end_on := NEW.end_on; END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_line_guard() FROM PUBLIC;--> statement-breakpoint

-- After it: one Changes row, written here so that no change goes without one.
CREATE FUNCTION app.onehr_csf_line_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  kind text := TG_ARGV[0];
  was jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;
  now_ jsonb := to_jsonb(NEW);
  plan integer := CASE kind WHEN 'plan' THEN (now_ ->> 'id')::integer ELSE (now_ ->> 'plan_id')::integer END;
  diff jsonb;
  done public.onehr_csf_change;
  gone boolean := TG_OP = 'UPDATE' AND now_ ->> 'archived_at' IS NOT NULL AND was ->> 'archived_at' IS NULL;
BEGIN
  IF app.current_user_id() IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND NOT gone THEN
    SELECT jsonb_object_agg(n.key, jsonb_build_array(was -> n.key, n.value)) INTO diff FROM jsonb_each(now_) n
      WHERE n.value IS DISTINCT FROM was -> n.key AND n.key <> 'updated_at';
    IF diff IS NULL THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO public.onehr_csf_change (tenant_id, plan_id, kind, row_id, label, action, changes, reason, plan_status, by_user)
  SELECT NEW.tenant_id, plan, kind, (now_ ->> 'id')::integer,
    left(CASE kind WHEN 'csf' THEN format('CSF %s %s', now_ ->> 'number', now_ ->> 'name') WHEN 'kpi' THEN format('KPI %s %s', now_ ->> 'number', now_ ->> 'name')
      WHEN 'ap' THEN format('Action plan %s', now_ ->> 'name') WHEN 'ind' THEN format('Leading indicator %s', now_ ->> 'name') ELSE 'The plan' END, 200),
    CASE WHEN TG_OP = 'INSERT' THEN 'add' WHEN gone THEN 'remove' ELSE 'edit' END, diff,
    nullif(left(btrim(coalesce(current_setting('app.onehr_csf_reason', true), '')), 400), ''), p.status, app.current_user_id()
  FROM public.onehr_csf_plan p WHERE p.tenant_id = NEW.tenant_id AND p.id = plan
  RETURNING * INTO done;
  -- the audit row, written here because a coordinator or KPI owner can't write that log, and no change can go without one
  INSERT INTO public.onehr_ye_activity_log (tenant_id, user_id, action, detail)
  VALUES (NEW.tenant_id, app.onehr_ye_me(),
    CASE WHEN kind = 'kpi' AND diff ? 'owner_person_id' AND was ->> 'owner_person_id' IS NOT NULL THEN 'csf_kpi_owner_change'
      ELSE 'csf_' || kind || '_' || CASE done.action WHEN 'edit' THEN 'save' WHEN 'remove' THEN 'delete' ELSE done.action END END,
    'plan:' || plan || ': ' || done.label || coalesce(' (' || (SELECT string_agg(k, ', ' ORDER BY k) FROM jsonb_object_keys(diff) k) || ')', '')
      || coalesce('; reason: ' || done.reason, '') || CASE WHEN app.onehr_ye_me() IS NULL THEN ' · by login ' || app.current_user_id() ELSE '' END);
  IF kind <> 'plan' THEN
    UPDATE public.onehr_csf_plan p SET updated_at = now() WHERE p.tenant_id = NEW.tenant_id AND p.id = plan;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_line_log() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER onehr_csf_plan_log AFTER INSERT ON public.onehr_csf_plan FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_log('plan');--> statement-breakpoint
CREATE TRIGGER onehr_csf_factor_guard BEFORE INSERT OR UPDATE ON public.onehr_csf_factor FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_guard('csf');--> statement-breakpoint
CREATE TRIGGER onehr_csf_factor_log AFTER INSERT OR UPDATE ON public.onehr_csf_factor FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_log('csf');--> statement-breakpoint
CREATE TRIGGER onehr_csf_kpi_guard BEFORE INSERT OR UPDATE ON public.onehr_csf_kpi FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_guard('kpi');--> statement-breakpoint
CREATE TRIGGER onehr_csf_kpi_log AFTER INSERT OR UPDATE ON public.onehr_csf_kpi FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_log('kpi');--> statement-breakpoint
CREATE TRIGGER onehr_csf_action_guard BEFORE INSERT OR UPDATE ON public.onehr_csf_action FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_guard('ap');--> statement-breakpoint
CREATE TRIGGER onehr_csf_action_log AFTER INSERT OR UPDATE ON public.onehr_csf_action FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_log('ap');--> statement-breakpoint
CREATE TRIGGER onehr_csf_indicator_guard BEFORE INSERT OR UPDATE ON public.onehr_csf_indicator FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_guard('ind');--> statement-breakpoint
CREATE TRIGGER onehr_csf_indicator_log AFTER INSERT OR UPDATE ON public.onehr_csf_indicator FOR EACH ROW EXECUTE FUNCTION app.onehr_csf_line_log('ind');--> statement-breakpoint

-- On a frozen plan the weights still make 100 once a change is whole: checked at the end of the transaction, so the line
-- taken off and the ones given its weight move together.
CREATE FUNCTION app.onehr_csf_weight_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  total numeric;
BEGIN
  IF app.current_user_id() IS NULL OR NOT EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.plan_id AND p.status = 'frozen') THEN
    RETURN NULL;
  END IF;
  IF TG_ARGV[0] = 'csf' THEN
    SELECT sum(coalesce(x.weight, 0)) INTO total FROM public.onehr_csf_factor x WHERE x.tenant_id = NEW.tenant_id AND x.plan_id = NEW.plan_id AND x.archived_at IS NULL;
  ELSE
    -- a KPI under a CSF that went with it leaves no weight to share
    SELECT sum(coalesce(k.weight, 0)) INTO total FROM public.onehr_csf_kpi k JOIN public.onehr_csf_factor x ON x.tenant_id = k.tenant_id AND x.id = k.factor_id AND x.archived_at IS NULL
      WHERE k.tenant_id = NEW.tenant_id AND k.factor_id = NEW.factor_id AND k.archived_at IS NULL AND k.parent_kpi_id IS NOT DISTINCT FROM NEW.parent_kpi_id;
  END IF;
  IF abs(total - 100) > 0.01 THEN
    RAISE EXCEPTION 'Give the weight it leaves to the others: they must still add up to 100.' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_weight_guard() FROM PUBLIC;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER onehr_csf_factor_weights AFTER UPDATE ON public.onehr_csf_factor DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.weight IS DISTINCT FROM NEW.weight OR OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL AND OLD.weight > 0)
  EXECUTE FUNCTION app.onehr_csf_weight_guard('csf');--> statement-breakpoint
CREATE CONSTRAINT TRIGGER onehr_csf_kpi_weights AFTER UPDATE ON public.onehr_csf_kpi DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL AND OLD.weight > 0)
  EXECUTE FUNCTION app.onehr_csf_weight_guard('kpi');--> statement-breakpoint

-- What the app may write: a new line's own few columns, then only the columns a person fills. Never a stamp, a number once
-- given, a Group column, a status or a signature; no line is deleted.
GRANT INSERT (tenant_id, company_id, fy, title, note, created_by) ON public.onehr_csf_plan TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_plan_start ON public.onehr_csf_plan FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()) AND company_id = ANY ((SELECT app.onehr_csf_units())::uuid[])
    AND created_by = (SELECT app.current_user_id()));--> statement-breakpoint
GRANT INSERT (tenant_id, plan_id, number, name, definition, weight, sort) ON public.onehr_csf_factor TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (name, definition, weight, owner_person_id, co_owner_person_id, archived_at, archive_reason) ON public.onehr_csf_factor TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_factor_add ON public.onehr_csf_factor FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_factor.tenant_id AND p.id = onehr_csf_factor.plan_id));--> statement-breakpoint
CREATE POLICY onehr_csf_factor_change ON public.onehr_csf_factor FOR UPDATE TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_factor.tenant_id AND p.id = onehr_csf_factor.plan_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_factor.tenant_id AND p.id = onehr_csf_factor.plan_id));--> statement-breakpoint
GRANT INSERT (tenant_id, plan_id, factor_id, number, name, sort) ON public.onehr_csf_kpi TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (name, definition, formula, unit, direction, is_gate, baseline, threshold, target, stretch, weight, owner_person_id, source_system, arrives, automatable, ytd_basis, due_on, owner_role_text, archived_at, archive_reason) ON public.onehr_csf_kpi TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_kpi_add ON public.onehr_csf_kpi FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_kpi.tenant_id AND p.id = onehr_csf_kpi.plan_id));--> statement-breakpoint
CREATE POLICY onehr_csf_kpi_change ON public.onehr_csf_kpi FOR UPDATE TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_kpi.tenant_id AND p.id = onehr_csf_kpi.plan_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_kpi.tenant_id AND p.id = onehr_csf_kpi.plan_id));--> statement-breakpoint
GRANT INSERT (tenant_id, plan_id, factor_id, kpi_id, name, sort) ON public.onehr_csf_action TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (factor_id, kpi_id, part_kpi_id, name, what_changes, key_steps, owner_person_id, start_on, end_on, evidence_of_done, weight, kind, target_text, measure_kind, target_value, stretch_value, target_unit, direction, ytd_basis, archived_at, archive_reason) ON public.onehr_csf_action TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_action_add ON public.onehr_csf_action FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_action.tenant_id AND p.id = onehr_csf_action.plan_id));--> statement-breakpoint
CREATE POLICY onehr_csf_action_change ON public.onehr_csf_action FOR UPDATE TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_action.tenant_id AND p.id = onehr_csf_action.plan_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_action.tenant_id AND p.id = onehr_csf_action.plan_id));--> statement-breakpoint
GRANT INSERT (tenant_id, plan_id, factor_id, kpi_id, name, sort) ON public.onehr_csf_indicator TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (factor_id, kpi_id, name, unit, watch_level, trigger_level, direction, response, owner_person_id, sla_days, escalate_person_id, archived_at, archive_reason) ON public.onehr_csf_indicator TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_indicator_add ON public.onehr_csf_indicator FOR INSERT TO ai_hr_app
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_indicator.tenant_id AND p.id = onehr_csf_indicator.plan_id));--> statement-breakpoint
CREATE POLICY onehr_csf_indicator_change ON public.onehr_csf_indicator FOR UPDATE TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_indicator.tenant_id AND p.id = onehr_csf_indicator.plan_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
    AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_indicator.tenant_id AND p.id = onehr_csf_indicator.plan_id));
