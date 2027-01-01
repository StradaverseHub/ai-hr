-- OneHR: the CSF plan. A unit's plan for a year, its CSFs, KPIs, action plans and leading indicators, and who reads it.
-- Nothing is read until the settings `onehr_csf` (the module) and `onehr_csf_seats` (the leaders' seats) are '1'. The plan
-- and its lines are read only here; their writer and its rules come next.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.

-- Who is given a CSF role by hand; the leaders' roles come from their seats.
CREATE TABLE public.onehr_csf_role_person (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  role text NOT NULL CHECK (role IN ('coord', 'owner')),
  person_id integer NOT NULL,
  added_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, role, person_id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE CASCADE
);--> statement-breakpoint
-- A unit's coordinators, several a unit.
CREATE TABLE public.onehr_csf_unit_coordinator (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  person_id integer NOT NULL,
  set_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, company_id, person_id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE CASCADE
);--> statement-breakpoint
-- The group committee's copy list. Someone taken off keeps the row.
CREATE TABLE public.onehr_csf_copy_person (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  person_id integer NOT NULL,
  label text NOT NULL,
  added_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  removed_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE CASCADE
);--> statement-breakpoint
-- The days a unit's set-up opens and closes, set by the super admin.
CREATE TABLE public.onehr_csf_setup (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  company_id uuid NOT NULL REFERENCES public.company(id),
  fy integer NOT NULL,
  open_on date,
  close_on date,
  set_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, company_id, fy)
);--> statement-breakpoint
-- Whether a financial year's first month has started. The monthly calendar replaces this row's writer when it is built.
CREATE TABLE public.onehr_csf_year (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  fy integer NOT NULL,
  running boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, fy)
);--> statement-breakpoint
-- One row per unit, year and version. The business group is the unit's parent, read live.
CREATE TABLE public.onehr_csf_plan (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  company_id uuid NOT NULL REFERENCES public.company(id),
  fy integer NOT NULL,
  version integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed', 'frozen')),
  title text,
  source text NOT NULL DEFAULT 'typed',
  note text,
  signed_bu_by integer,
  signed_bu_at timestamptz,
  signed_gceo_by integer,
  signed_gceo_at timestamptz,
  signed_ec_by integer,
  signed_ec_at timestamptz,
  frozen_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  frozen_at timestamptz,
  frozen_gaps jsonb,
  rebaselined_at timestamptz,
  rebaselined_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  rebaseline_approved_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  rebaseline_reason text,
  created_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, company_id, fy, version),
  FOREIGN KEY (tenant_id, signed_bu_by) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE SET NULL (signed_bu_by),
  FOREIGN KEY (tenant_id, signed_gceo_by) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE SET NULL (signed_gceo_by),
  FOREIGN KEY (tenant_id, signed_ec_by) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE SET NULL (signed_ec_by),
  CHECK (status <> 'frozen' OR frozen_at IS NOT NULL)
);--> statement-breakpoint
-- One row per CSF.
CREATE TABLE public.onehr_csf_factor (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  plan_id integer NOT NULL,
  number integer NOT NULL,
  name text NOT NULL,
  definition text,
  weight numeric,
  is_group_common boolean NOT NULL DEFAULT false,
  owner_person_id integer,
  group_std_fy integer,
  co_owner_person_id integer,
  sort integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  archived_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  archive_reason text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, plan_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES public.onehr_csf_plan(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, owner_person_id) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE SET NULL (owner_person_id),
  FOREIGN KEY (tenant_id, co_owner_person_id) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE SET NULL (co_owner_person_id)
);--> statement-breakpoint
-- One row per KPI or part of one. target_signed: 1 signed with a year target, 0 blank when signed, null never worked out and read as signed.
CREATE TABLE public.onehr_csf_kpi (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  plan_id integer NOT NULL,
  factor_id integer NOT NULL,
  number text NOT NULL,
  name text NOT NULL,
  definition text,
  formula text,
  unit text,
  direction text NOT NULL DEFAULT 'higher' CHECK (direction IN ('higher', 'lower')),
  is_gate boolean NOT NULL DEFAULT false,
  baseline numeric,
  threshold numeric,
  target numeric,
  stretch numeric,
  weight numeric,
  owner_person_id integer,
  parent_kpi_id integer,
  source_system text,
  arrives text NOT NULL DEFAULT 'typed' CHECK (arrives IN ('typed', 'upload', 'feed_planned', 'feed_live')),
  automatable text NOT NULL DEFAULT 'no' CHECK (automatable IN ('yes', 'partly', 'no')),
  frequency text NOT NULL DEFAULT 'monthly',
  ytd_basis text NOT NULL DEFAULT 'sum' CHECK (ytd_basis IN ('sum', 'average', 'latest')),
  due_on text,
  group_std_ord integer,
  baseline_checked_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  baseline_checked_at timestamptz,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  part_role text,
  parts_kind text,
  score_rule text,
  phasing_basis text,
  archived_at timestamptz,
  archived_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  archive_reason text,
  group_unit_added boolean,
  group_unit_weight numeric,
  group_unit_own boolean,
  group_unit_off boolean,
  owner_role_text text,
  target_signed smallint CHECK (target_signed IN (0, 1)),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, plan_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES public.onehr_csf_plan(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, plan_id, factor_id) REFERENCES public.onehr_csf_factor(tenant_id, plan_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, plan_id, parent_kpi_id) REFERENCES public.onehr_csf_kpi(tenant_id, plan_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, owner_person_id) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE SET NULL (owner_person_id)
);--> statement-breakpoint
-- People who fill part of a KPI besides its owner.
CREATE TABLE public.onehr_csf_kpi_person (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  kpi_id integer NOT NULL,
  person_id integer NOT NULL,
  role text NOT NULL DEFAULT 'contributor',
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kpi_id, person_id),
  FOREIGN KEY (tenant_id, kpi_id) REFERENCES public.onehr_csf_kpi(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, person_id) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE CASCADE
);--> statement-breakpoint
-- A KPI's plan by month.
CREATE TABLE public.onehr_csf_kpi_month (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  kpi_id integer NOT NULL,
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  plan_month numeric,
  plan_ytd numeric,
  milestone text,
  PRIMARY KEY (tenant_id, kpi_id, month),
  FOREIGN KEY (tenant_id, kpi_id) REFERENCES public.onehr_csf_kpi(tenant_id, id) ON DELETE CASCADE
);--> statement-breakpoint
-- An action plan: the CSF it serves, and the KPI it moves if any.
CREATE TABLE public.onehr_csf_action (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  plan_id integer NOT NULL,
  factor_id integer NOT NULL,
  kpi_id integer,
  number text,
  name text NOT NULL,
  what_changes text,
  key_steps text,
  owner_person_id integer,
  start_on date,
  end_on date,
  original_start_on date,
  original_end_on date,
  evidence_of_done text,
  weight numeric,
  kind text NOT NULL DEFAULT 'build' CHECK (kind IN ('build', 'working')),
  status text NOT NULL DEFAULT 'open',
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  target_text text,
  measure_kind text NOT NULL DEFAULT 'completion',
  target_value numeric,
  stretch_value numeric,
  target_unit text,
  direction text NOT NULL DEFAULT 'higher' CHECK (direction IN ('higher', 'lower')),
  part_kpi_id integer,
  ytd_basis text NOT NULL DEFAULT 'sum' CHECK (ytd_basis IN ('sum', 'average', 'latest')),
  archived_at timestamptz,
  archived_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  archive_reason text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES public.onehr_csf_plan(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, plan_id, factor_id) REFERENCES public.onehr_csf_factor(tenant_id, plan_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, plan_id, kpi_id) REFERENCES public.onehr_csf_kpi(tenant_id, plan_id, id) ON DELETE SET NULL (kpi_id),
  FOREIGN KEY (tenant_id, plan_id, part_kpi_id) REFERENCES public.onehr_csf_kpi(tenant_id, plan_id, id) ON DELETE SET NULL (part_kpi_id),
  FOREIGN KEY (tenant_id, owner_person_id) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE SET NULL (owner_person_id)
);--> statement-breakpoint
-- An action plan's plan by month.
CREATE TABLE public.onehr_csf_action_month (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  action_id integer NOT NULL,
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  plan_month numeric,
  plan_ytd numeric,
  milestone text,
  PRIMARY KEY (tenant_id, action_id, month),
  FOREIGN KEY (tenant_id, action_id) REFERENCES public.onehr_csf_action(tenant_id, id) ON DELETE CASCADE
);--> statement-breakpoint
-- A leading indicator.
CREATE TABLE public.onehr_csf_indicator (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id integer GENERATED ALWAYS AS IDENTITY,
  plan_id integer NOT NULL,
  factor_id integer,
  kpi_id integer,
  name text NOT NULL,
  unit text,
  watch_level numeric,
  trigger_level numeric,
  direction text NOT NULL DEFAULT 'higher' CHECK (direction IN ('higher', 'lower')),
  response text,
  owner_person_id integer,
  sla_days integer,
  escalate_person_id integer,
  sort integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  archived_by uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  archive_reason text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES public.onehr_csf_plan(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, plan_id, factor_id) REFERENCES public.onehr_csf_factor(tenant_id, plan_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, plan_id, kpi_id) REFERENCES public.onehr_csf_kpi(tenant_id, plan_id, id) ON DELETE SET NULL (kpi_id),
  FOREIGN KEY (tenant_id, owner_person_id) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE SET NULL (owner_person_id),
  FOREIGN KEY (tenant_id, escalate_person_id) REFERENCES public.onehr_ye_person(tenant_id, id) ON DELETE SET NULL (escalate_person_id)
);--> statement-breakpoint
CREATE INDEX onehr_csf_plan_company_idx ON public.onehr_csf_plan (tenant_id, company_id);--> statement-breakpoint
CREATE INDEX onehr_csf_kpi_factor_idx ON public.onehr_csf_kpi (tenant_id, factor_id);--> statement-breakpoint
CREATE INDEX onehr_csf_kpi_owner_idx ON public.onehr_csf_kpi (tenant_id, owner_person_id);--> statement-breakpoint
CREATE INDEX onehr_csf_action_owner_idx ON public.onehr_csf_action (tenant_id, owner_person_id);--> statement-breakpoint
CREATE INDEX onehr_csf_action_kpi_idx ON public.onehr_csf_action (tenant_id, kpi_id);--> statement-breakpoint
CREATE INDEX onehr_csf_indicator_plan_idx ON public.onehr_csf_indicator (tenant_id, plan_id);--> statement-breakpoint
CREATE INDEX onehr_csf_action_plan_idx ON public.onehr_csf_action (tenant_id, plan_id);--> statement-breakpoint
CREATE INDEX onehr_csf_kpi_person_person_idx ON public.onehr_csf_kpi_person (tenant_id, person_id);--> statement-breakpoint
CREATE UNIQUE INDEX onehr_csf_factor_number_uq ON public.onehr_csf_factor (tenant_id, plan_id, number) WHERE archived_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX onehr_csf_kpi_number_uq ON public.onehr_csf_kpi (tenant_id, plan_id, number) WHERE archived_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX onehr_csf_copy_person_uq ON public.onehr_csf_copy_person (tenant_id, person_id) WHERE removed_at IS NULL;--> statement-breakpoint

-- A CSF switch; no row is off.
CREATE FUNCTION app.onehr_csf_flag(wanted text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.onehr_ye_app_setting s
    WHERE s.tenant_id = app.current_tenant_id() AND s.key = wanted AND s.value = '1')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_flag(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_flag(text) TO ai_hr_app;--> statement-breakpoint

-- The units under the signed-in person's own BU CEO or BG CEO seat. An admin or a leaver has none.
CREATE FUNCTION app.onehr_csf_seat_units() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT c.id), '{}') FROM public.company c
  JOIN public.performance_leader_seat s ON s.tenant_id = c.tenant_id AND s.ended_at IS NULL
    AND (s.seat_type = 'bu_ceo' AND s.company_id = c.id OR s.seat_type = 'bg_ceo' AND s.company_id = coalesce(c.parent_company_id, c.id))
    AND s.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
    AND (s.valid_to IS NULL OR s.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  JOIN public.employment h ON h.tenant_id = s.tenant_id AND h.id = s.holder_employment_id
  JOIN public.app_user u ON u.tenant_id = h.tenant_id AND u.person_id = h.person_id AND u.id = app.current_user_id()
  WHERE c.tenant_id = app.current_tenant_id() AND app.onehr_csf_flag('onehr_csf_seats') AND app.onehr_ye_me() IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_seat_units() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_seat_units() TO ai_hr_app;--> statement-breakpoint

-- The signed-in person is given this CSF role (coord or owner).
CREATE FUNCTION app.onehr_csf_holds(wanted text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_csf_flag('onehr_csf') AND EXISTS (SELECT 1 FROM public.onehr_csf_role_person r
    WHERE r.tenant_id = app.current_tenant_id() AND r.role = wanted AND r.person_id = app.onehr_ye_me())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_holds(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_holds(text) TO ai_hr_app;--> statement-breakpoint

-- The units they coordinate: the role and the unit's row, both.
CREATE FUNCTION app.onehr_csf_coord_units() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(c.company_id), '{}') FROM public.onehr_csf_unit_coordinator c
  WHERE c.tenant_id = app.current_tenant_id() AND c.person_id = app.onehr_ye_me() AND app.onehr_csf_holds('coord')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_coord_units() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_coord_units() TO ai_hr_app;--> statement-breakpoint

-- Someone who is not an admin comes in by holding a CSF role, given or from a seat.
CREATE FUNCTION app.onehr_csf_door() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app.onehr_csf_flag('onehr_csf') AND (app.onehr_csf_holds('coord') OR app.onehr_csf_holds('owner')
    OR cardinality(app.onehr_csf_seat_units()) > 0)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_door() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_door() TO ai_hr_app;--> statement-breakpoint

-- The units whose plans they read whole: the super admin all, an admin ticked to see CSF their own scope, a CEO their seat,
-- the group committee every group that has a plan.
CREATE FUNCTION app.onehr_csf_units() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(c.id), '{}') FROM public.company c
  WHERE c.tenant_id = app.current_tenant_id() AND app.onehr_csf_flag('onehr_csf') AND (
    app.onehr_ye_super()
    OR coalesce((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'csf.read', false)
      AND coalesce(app.onehr_my_access() -> 'adminRole' ->> 'scopeKind', 'learning') <> 'learning'
      AND c.id IN (SELECT s.id FROM app.onehr_my_scope() held(company_id) CROSS JOIN LATERAL app.company_subtree(held.company_id) s)
    OR c.id = ANY (app.onehr_csf_seat_units())
    OR app.onehr_csf_door() AND EXISTS (SELECT 1 FROM public.onehr_csf_copy_person x
        WHERE x.tenant_id = c.tenant_id AND x.person_id = app.onehr_ye_me() AND x.removed_at IS NULL)
      AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p JOIN public.company pc ON pc.id = p.company_id AND pc.tenant_id = p.tenant_id
        WHERE p.tenant_id = c.tenant_id AND coalesce(pc.parent_company_id, pc.id) = coalesce(c.parent_company_id, c.id)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_units() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_units() TO ai_hr_app;--> statement-breakpoint

-- The plans they own a KPI or an action plan in.
CREATE FUNCTION app.onehr_csf_my_plans() RETURNS integer[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT l.plan_id), '{}') FROM (
    SELECT k.plan_id FROM public.onehr_csf_kpi k WHERE k.tenant_id = app.current_tenant_id() AND k.owner_person_id = app.onehr_ye_me() AND k.archived_at IS NULL
    UNION SELECT a.plan_id FROM public.onehr_csf_action a WHERE a.tenant_id = app.current_tenant_id() AND a.owner_person_id = app.onehr_ye_me() AND a.archived_at IS NULL
  ) l WHERE app.onehr_csf_door()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_my_plans() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_my_plans() TO ai_hr_app;--> statement-breakpoint

-- The KPIs they fill part of: those lines only, never the plan.
CREATE FUNCTION app.onehr_csf_my_fills() RETURNS integer[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(f.kpi_id), '{}') FROM public.onehr_csf_kpi_person f
  WHERE f.tenant_id = app.current_tenant_id() AND f.person_id = app.onehr_ye_me() AND app.onehr_csf_holds('owner')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_my_fills() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_my_fills() TO ai_hr_app;--> statement-breakpoint

-- Reading: a plan by the rule above; a line with its plan; a line someone only fills or owns by itself.
ALTER TABLE public.onehr_csf_role_person ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_role_person FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.onehr_csf_role_person TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_role_person_super ON public.onehr_csf_role_person TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
ALTER TABLE public.onehr_csf_unit_coordinator ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_unit_coordinator FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.onehr_csf_unit_coordinator TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_unit_coordinator_super ON public.onehr_csf_unit_coordinator TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
ALTER TABLE public.onehr_csf_copy_person ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_copy_person FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_csf_copy_person TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_copy_person_super ON public.onehr_csf_copy_person TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
ALTER TABLE public.onehr_csf_setup ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_setup FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_csf_setup TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_setup_super ON public.onehr_csf_setup TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
ALTER TABLE public.onehr_csf_year ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_year FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_csf_year TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_year_super ON public.onehr_csf_year TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
ALTER TABLE public.onehr_csf_plan ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_plan FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_plan TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_plan_read ON public.onehr_csf_plan FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (company_id = ANY ((SELECT app.onehr_csf_units() || app.onehr_csf_coord_units())::uuid[]) OR id = ANY ((SELECT app.onehr_csf_my_plans())::integer[])));--> statement-breakpoint
ALTER TABLE public.onehr_csf_factor ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_factor FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_factor TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_factor_read ON public.onehr_csf_factor FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_factor.tenant_id AND p.id = onehr_csf_factor.plan_id));--> statement-breakpoint
ALTER TABLE public.onehr_csf_kpi ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_kpi FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_kpi TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_kpi_read ON public.onehr_csf_kpi FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_kpi.tenant_id AND p.id = onehr_csf_kpi.plan_id) OR archived_at IS NULL AND id = ANY ((SELECT app.onehr_csf_my_fills())::integer[])));--> statement-breakpoint
ALTER TABLE public.onehr_csf_kpi_person ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_kpi_person FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_kpi_person TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_kpi_person_read ON public.onehr_csf_kpi_person FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_csf_kpi l WHERE l.tenant_id = onehr_csf_kpi_person.tenant_id AND l.id = onehr_csf_kpi_person.kpi_id));--> statement-breakpoint
ALTER TABLE public.onehr_csf_kpi_month ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_kpi_month FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_kpi_month TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_kpi_month_read ON public.onehr_csf_kpi_month FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_csf_kpi l WHERE l.tenant_id = onehr_csf_kpi_month.tenant_id AND l.id = onehr_csf_kpi_month.kpi_id));--> statement-breakpoint
ALTER TABLE public.onehr_csf_action ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_action FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_action TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_action_read ON public.onehr_csf_action FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_action.tenant_id AND p.id = onehr_csf_action.plan_id));--> statement-breakpoint
ALTER TABLE public.onehr_csf_action_month ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_action_month FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_action_month TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_action_month_read ON public.onehr_csf_action_month FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_csf_action l WHERE l.tenant_id = onehr_csf_action_month.tenant_id AND l.id = onehr_csf_action_month.action_id));--> statement-breakpoint
ALTER TABLE public.onehr_csf_indicator ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_csf_indicator FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT ON public.onehr_csf_indicator TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_csf_indicator_read ON public.onehr_csf_indicator FOR SELECT TO ai_hr_app
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (EXISTS (SELECT 1 FROM public.onehr_csf_plan p WHERE p.tenant_id = onehr_csf_indicator.tenant_id AND p.id = onehr_csf_indicator.plan_id) OR archived_at IS NULL AND owner_person_id = (SELECT app.onehr_ye_me()) AND (SELECT app.onehr_csf_holds('owner'))));
