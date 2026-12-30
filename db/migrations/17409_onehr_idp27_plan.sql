-- OneHR: the 2027 70-20-10 plan. One plan per person and review cycle, its items, and each item's points.
--
-- The person's current line manager writes the plan while it is a draft. The person reads it once it is shared (saved_at).
-- Nobody changes a shared plan, and no admin grant reaches these tables.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.

-- Whether the signed-in person is the current line manager of this staff record. Never their own.
CREATE FUNCTION app.onehr_idp27_manages(p_employment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.app_user u
    JOIN public.employment m ON m.tenant_id = u.tenant_id AND m.person_id = u.person_id
    JOIN public.reporting_line r ON r.tenant_id = u.tenant_id AND r.manager_employment_id = m.id
    JOIN public.employment s ON s.tenant_id = u.tenant_id AND s.id = r.subordinate_employment_id
    CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today) d
    WHERE u.tenant_id = app.current_tenant_id() AND u.id = app.current_user_id()
      AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
      AND s.id = p_employment AND s.person_id <> u.person_id AND s.voided_at IS NULL
      AND m.voided_at IS NULL AND (m.terminated_on IS NULL OR m.terminated_on > d.today)
      AND NOT (m.id IN (SELECT unnest(app.import_pending_employment_ids())))
      AND NOT (s.id IN (SELECT unnest(app.import_pending_employment_ids())))
      AND r.line_type = 'administrative' AND r.superseded_at IS NULL
      AND r.valid_from <= d.today AND (r.valid_to IS NULL OR r.valid_to > d.today)
  )
$$;--> statement-breakpoint
CREATE FUNCTION app.onehr_idp27_is_mine(p_employment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.employment e
    WHERE e.tenant_id = app.current_tenant_id() AND e.id = p_employment AND e.voided_at IS NULL
      AND app.is_self_person(e.person_id)
  )
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_idp27_manages(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_idp27_is_mine(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_idp27_manages(uuid) TO ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_idp27_is_mine(uuid) TO ai_hr_app;--> statement-breakpoint

CREATE TABLE public.performance_onehr_idp27_plan (
  tenant_id uuid NOT NULL,
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  employment_id uuid NOT NULL REFERENCES public.employment(id),
  c70 text CHECK (c70 IN ('shadowing', 'project', 'both')),
  c20 text CHECK (c20 IN ('mentor', 'coach', 'both')),
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.app_user(id),
  saved_at timestamptz,
  saved_by uuid REFERENCES public.app_user(id),
  PRIMARY KEY (tenant_id, cycle_id, employment_id),
  CHECK ((saved_at IS NULL) = (saved_by IS NULL))
);--> statement-breakpoint
CREATE TABLE public.performance_onehr_idp27_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  part integer NOT NULL,
  kind text NOT NULL,
  seq integer NOT NULL,
  person_name text,
  person_role text,
  title text,
  details text,
  from_on date,
  to_on date,
  frequency text,
  metric text,
  session_id text,
  extra jsonb,
  created_by uuid NOT NULL REFERENCES public.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, cycle_id, employment_id)
    REFERENCES public.performance_onehr_idp27_plan (tenant_id, cycle_id, employment_id) ON DELETE CASCADE,
  UNIQUE (tenant_id, id),
  CHECK ((part = 70 AND kind IN ('shadowing', 'project')) OR (part = 20 AND kind IN ('mentor', 'coach'))
    OR (part = 10 AND kind IN ('session', 'proposal')))
);--> statement-breakpoint
CREATE INDEX performance_onehr_idp27_item_plan_ix ON public.performance_onehr_idp27_item (tenant_id, cycle_id, employment_id);--> statement-breakpoint
CREATE UNIQUE INDEX performance_onehr_idp27_item_single_uq ON public.performance_onehr_idp27_item (tenant_id, cycle_id, employment_id, kind)
  WHERE kind IN ('shadowing', 'project', 'mentor', 'coach');--> statement-breakpoint
CREATE TABLE public.performance_onehr_idp27_point (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  item_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('learn', 'kpi', 'topic')),
  seq integer NOT NULL,
  text text NOT NULL,
  FOREIGN KEY (tenant_id, item_id) REFERENCES public.performance_onehr_idp27_item (tenant_id, id) ON DELETE CASCADE
);--> statement-breakpoint
CREATE INDEX performance_onehr_idp27_point_item_ix ON public.performance_onehr_idp27_point (tenant_id, item_id);--> statement-breakpoint

ALTER TABLE public.performance_onehr_idp27_plan ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.performance_onehr_idp27_item ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.performance_onehr_idp27_point ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_plan_read ON public.performance_onehr_idp27_plan FOR SELECT
  USING (tenant_id = app.current_tenant_id()
    AND (app.onehr_idp27_manages(employment_id) OR (saved_at IS NOT NULL AND app.onehr_idp27_is_mine(employment_id))));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_plan_start ON public.performance_onehr_idp27_plan FOR INSERT
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.onehr_idp27_manages(employment_id)
    AND saved_at IS NULL AND updated_by = app.current_user_id()
    AND EXISTS (SELECT 1 FROM public.review_cycle c WHERE c.id = cycle_id AND c.tenant_id = app.current_tenant_id()));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_plan_change ON public.performance_onehr_idp27_plan FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND saved_at IS NULL AND app.onehr_idp27_manages(employment_id))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.onehr_idp27_manages(employment_id)
    AND updated_by = app.current_user_id() AND (saved_by IS NULL OR saved_by = app.current_user_id()));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_item_read ON public.performance_onehr_idp27_item FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_plan p
    WHERE p.tenant_id = performance_onehr_idp27_item.tenant_id AND p.cycle_id = performance_onehr_idp27_item.cycle_id
      AND p.employment_id = performance_onehr_idp27_item.employment_id));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_item_add ON public.performance_onehr_idp27_item FOR INSERT
  WITH CHECK (tenant_id = app.current_tenant_id() AND created_by = app.current_user_id()
    AND app.onehr_idp27_manages(employment_id) AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_plan p
    WHERE p.tenant_id = performance_onehr_idp27_item.tenant_id AND p.cycle_id = performance_onehr_idp27_item.cycle_id
      AND p.employment_id = performance_onehr_idp27_item.employment_id AND p.saved_at IS NULL));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_item_remove ON public.performance_onehr_idp27_item FOR DELETE
  USING (tenant_id = app.current_tenant_id() AND app.onehr_idp27_manages(employment_id)
    AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_plan p
    WHERE p.tenant_id = performance_onehr_idp27_item.tenant_id AND p.cycle_id = performance_onehr_idp27_item.cycle_id
      AND p.employment_id = performance_onehr_idp27_item.employment_id AND p.saved_at IS NULL));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_point_read ON public.performance_onehr_idp27_point FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_item i
    WHERE i.tenant_id = performance_onehr_idp27_point.tenant_id AND i.id = performance_onehr_idp27_point.item_id));--> statement-breakpoint
CREATE POLICY performance_onehr_idp27_point_add ON public.performance_onehr_idp27_point FOR INSERT
  WITH CHECK (tenant_id = app.current_tenant_id() AND EXISTS (SELECT 1 FROM public.performance_onehr_idp27_item i
    JOIN public.performance_onehr_idp27_plan p
      ON p.tenant_id = i.tenant_id AND p.cycle_id = i.cycle_id AND p.employment_id = i.employment_id
    WHERE i.tenant_id = performance_onehr_idp27_point.tenant_id AND i.id = performance_onehr_idp27_point.item_id
      AND p.saved_at IS NULL AND app.onehr_idp27_manages(p.employment_id)));--> statement-breakpoint

REVOKE ALL ON public.performance_onehr_idp27_plan, public.performance_onehr_idp27_item, public.performance_onehr_idp27_point FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON public.performance_onehr_idp27_plan TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (c70, c20, revision, updated_at, updated_by, saved_at, saved_by) ON public.performance_onehr_idp27_plan TO ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.performance_onehr_idp27_item TO ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON public.performance_onehr_idp27_point TO ai_hr_app;
