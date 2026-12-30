-- OneHR Grade H: the year's KPI lines, the line manager's appraisal record and its answers. A draft is the appraiser's;
-- an administrator who may read Grade H reads it; the person appraised never does. Nothing here is ever deleted.
CREATE FUNCTION app.onehr_gradeh_appraises(wanted_employment uuid, wanted_appraiser uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT NOT app.onehr_own_employment(wanted_employment) AND CASE
    WHEN wanted_appraiser IS NOT NULL THEN app.onehr_own_employment(wanted_appraiser)
    ELSE EXISTS (SELECT 1 FROM reporting_line l WHERE l.tenant_id = app.current_tenant_id()
      AND l.subordinate_employment_id = wanted_employment AND l.line_type = 'administrative' AND l.superseded_at IS NULL
      AND l.valid_from <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      AND (l.valid_to IS NULL OR l.valid_to > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      AND app.onehr_own_employment(l.manager_employment_id)) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_appraises(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_appraises(uuid, uuid) TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_person_appraiser_read ON public.onehr_gradeh_person FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND app.onehr_gradeh_appraises(employment_id, appraiser_employment_id));--> statement-breakpoint
-- KPI lines are written by the slices that load them; here they are read only.
CREATE TABLE public.onehr_gradeh_kpi_line (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  kpi_name text NOT NULL,
  weight numeric NOT NULL,
  group_scale text NOT NULL,
  bu_kpi_id uuid,
  bu_pct numeric,
  bu_rating integer,
  target_text text,
  multiple numeric,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_person (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
CREATE TABLE public.onehr_gradeh_record (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  staff_submitted_at timestamptz,
  b_achievements text,
  b_strengths text,
  b_development text,
  promo_nominate text CHECK (promo_nominate IN ('no', 'yes')),
  promo_reason text,
  conversation_held boolean NOT NULL DEFAULT false,
  lm_submitted_at timestamptz,
  lm_submitted_by uuid REFERENCES public.app_user(id),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.app_user(id),
  PRIMARY KEY (tenant_id, cycle_id, employment_id),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_person (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
CREATE TABLE public.onehr_gradeh_kpi_entry (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  line_id uuid NOT NULL,
  staff_pct numeric,
  staff_at timestamptz,
  lm_pct numeric,
  lm_reason text,
  lm_rating integer CHECK (lm_rating BETWEEN 1 AND 5),
  lm_at timestamptz,
  PRIMARY KEY (tenant_id, line_id),
  FOREIGN KEY (tenant_id, line_id) REFERENCES public.onehr_gradeh_kpi_line (tenant_id, id),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_person (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
CREATE TABLE public.onehr_gradeh_rating (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  attr_key text NOT NULL,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  PRIMARY KEY (tenant_id, cycle_id, employment_id, attr_key),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_person (tenant_id, cycle_id, employment_id)
);--> statement-breakpoint
CREATE TABLE public.onehr_gradeh_lp_answer (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  lp integer NOT NULL CHECK (lp BETWEEN 1 AND 7),
  stmt integer NOT NULL CHECK (stmt IN (1, 2)),
  answer text NOT NULL CHECK (answer IN ('yes', 'not_yet')),
  PRIMARY KEY (tenant_id, cycle_id, employment_id, lp, stmt),
  FOREIGN KEY (tenant_id, cycle_id, employment_id) REFERENCES public.onehr_gradeh_person (tenant_id, cycle_id, employment_id)
);
--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_kpi_line ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_kpi_line FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_kpi_line FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_kpi_line_read ON public.onehr_gradeh_kpi_line FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND NOT app.onehr_own_employment(employment_id)
    AND ((SELECT app.onehr_ye_super())
      OR (SELECT COALESCE((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'gradeh.read', false))
      OR EXISTS (SELECT 1 FROM public.onehr_gradeh_person p WHERE p.tenant_id = onehr_gradeh_kpi_line.tenant_id AND p.cycle_id = onehr_gradeh_kpi_line.cycle_id
        AND p.employment_id = onehr_gradeh_kpi_line.employment_id AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))));--> statement-breakpoint
GRANT SELECT ON public.onehr_gradeh_kpi_line TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_record ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_record FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_record FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_record_read ON public.onehr_gradeh_record FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND NOT app.onehr_own_employment(employment_id)
    AND ((SELECT app.onehr_ye_super())
      OR (SELECT COALESCE((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'gradeh.read', false))
      OR EXISTS (SELECT 1 FROM public.onehr_gradeh_person p WHERE p.tenant_id = onehr_gradeh_record.tenant_id AND p.cycle_id = onehr_gradeh_record.cycle_id
        AND p.employment_id = onehr_gradeh_record.employment_id AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_gradeh_record TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_record_add ON public.onehr_gradeh_record FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_record.tenant_id AND p.cycle_id = onehr_gradeh_record.cycle_id AND p.employment_id = onehr_gradeh_record.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id)) AND lm_submitted_at IS NULL);--> statement-breakpoint
CREATE POLICY onehr_gradeh_record_change ON public.onehr_gradeh_record FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_record.tenant_id AND p.cycle_id = onehr_gradeh_record.cycle_id AND p.employment_id = onehr_gradeh_record.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id)) AND lm_submitted_at IS NULL)
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_record.tenant_id AND p.cycle_id = onehr_gradeh_record.cycle_id AND p.employment_id = onehr_gradeh_record.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id)));
--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_kpi_entry ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_kpi_entry FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_kpi_entry FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_kpi_entry_read ON public.onehr_gradeh_kpi_entry FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND NOT app.onehr_own_employment(employment_id)
    AND ((SELECT app.onehr_ye_super())
      OR (SELECT COALESCE((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'gradeh.read', false))
      OR EXISTS (SELECT 1 FROM public.onehr_gradeh_person p WHERE p.tenant_id = onehr_gradeh_kpi_entry.tenant_id AND p.cycle_id = onehr_gradeh_kpi_entry.cycle_id
        AND p.employment_id = onehr_gradeh_kpi_entry.employment_id AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_gradeh_kpi_entry TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_kpi_entry_add ON public.onehr_gradeh_kpi_entry FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_kpi_entry.tenant_id AND p.cycle_id = onehr_gradeh_kpi_entry.cycle_id AND p.employment_id = onehr_gradeh_kpi_entry.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_record r WHERE r.tenant_id = onehr_gradeh_kpi_entry.tenant_id
      AND r.cycle_id = onehr_gradeh_kpi_entry.cycle_id AND r.employment_id = onehr_gradeh_kpi_entry.employment_id AND r.lm_submitted_at IS NOT NULL));--> statement-breakpoint
CREATE POLICY onehr_gradeh_kpi_entry_change ON public.onehr_gradeh_kpi_entry FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_kpi_entry.tenant_id AND p.cycle_id = onehr_gradeh_kpi_entry.cycle_id AND p.employment_id = onehr_gradeh_kpi_entry.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_record r WHERE r.tenant_id = onehr_gradeh_kpi_entry.tenant_id
      AND r.cycle_id = onehr_gradeh_kpi_entry.cycle_id AND r.employment_id = onehr_gradeh_kpi_entry.employment_id AND r.lm_submitted_at IS NOT NULL))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_kpi_entry.tenant_id AND p.cycle_id = onehr_gradeh_kpi_entry.cycle_id AND p.employment_id = onehr_gradeh_kpi_entry.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_record r WHERE r.tenant_id = onehr_gradeh_kpi_entry.tenant_id
      AND r.cycle_id = onehr_gradeh_kpi_entry.cycle_id AND r.employment_id = onehr_gradeh_kpi_entry.employment_id AND r.lm_submitted_at IS NOT NULL));
--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_rating ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_rating FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_rating FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_rating_read ON public.onehr_gradeh_rating FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND NOT app.onehr_own_employment(employment_id)
    AND ((SELECT app.onehr_ye_super())
      OR (SELECT COALESCE((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'gradeh.read', false))
      OR EXISTS (SELECT 1 FROM public.onehr_gradeh_person p WHERE p.tenant_id = onehr_gradeh_rating.tenant_id AND p.cycle_id = onehr_gradeh_rating.cycle_id
        AND p.employment_id = onehr_gradeh_rating.employment_id AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_gradeh_rating TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_rating_add ON public.onehr_gradeh_rating FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_rating.tenant_id AND p.cycle_id = onehr_gradeh_rating.cycle_id AND p.employment_id = onehr_gradeh_rating.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_record r WHERE r.tenant_id = onehr_gradeh_rating.tenant_id
      AND r.cycle_id = onehr_gradeh_rating.cycle_id AND r.employment_id = onehr_gradeh_rating.employment_id AND r.lm_submitted_at IS NOT NULL));--> statement-breakpoint
CREATE POLICY onehr_gradeh_rating_change ON public.onehr_gradeh_rating FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_rating.tenant_id AND p.cycle_id = onehr_gradeh_rating.cycle_id AND p.employment_id = onehr_gradeh_rating.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_record r WHERE r.tenant_id = onehr_gradeh_rating.tenant_id
      AND r.cycle_id = onehr_gradeh_rating.cycle_id AND r.employment_id = onehr_gradeh_rating.employment_id AND r.lm_submitted_at IS NOT NULL))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_rating.tenant_id AND p.cycle_id = onehr_gradeh_rating.cycle_id AND p.employment_id = onehr_gradeh_rating.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_record r WHERE r.tenant_id = onehr_gradeh_rating.tenant_id
      AND r.cycle_id = onehr_gradeh_rating.cycle_id AND r.employment_id = onehr_gradeh_rating.employment_id AND r.lm_submitted_at IS NOT NULL));
--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_lp_answer ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_gradeh_lp_answer FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_gradeh_lp_answer FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_lp_answer_read ON public.onehr_gradeh_lp_answer FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()) AND NOT app.onehr_own_employment(employment_id)
    AND ((SELECT app.onehr_ye_super())
      OR (SELECT COALESCE((app.onehr_my_access() -> 'adminRole' -> 'items') ? 'gradeh.read', false))
      OR EXISTS (SELECT 1 FROM public.onehr_gradeh_person p WHERE p.tenant_id = onehr_gradeh_lp_answer.tenant_id AND p.cycle_id = onehr_gradeh_lp_answer.cycle_id
        AND p.employment_id = onehr_gradeh_lp_answer.employment_id AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.onehr_gradeh_lp_answer TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_gradeh_lp_answer_add ON public.onehr_gradeh_lp_answer FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_lp_answer.tenant_id AND p.cycle_id = onehr_gradeh_lp_answer.cycle_id AND p.employment_id = onehr_gradeh_lp_answer.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_record r WHERE r.tenant_id = onehr_gradeh_lp_answer.tenant_id
      AND r.cycle_id = onehr_gradeh_lp_answer.cycle_id AND r.employment_id = onehr_gradeh_lp_answer.employment_id AND r.lm_submitted_at IS NOT NULL));--> statement-breakpoint
CREATE POLICY onehr_gradeh_lp_answer_change ON public.onehr_gradeh_lp_answer FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_lp_answer.tenant_id AND p.cycle_id = onehr_gradeh_lp_answer.cycle_id AND p.employment_id = onehr_gradeh_lp_answer.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_record r WHERE r.tenant_id = onehr_gradeh_lp_answer.tenant_id
      AND r.cycle_id = onehr_gradeh_lp_answer.cycle_id AND r.employment_id = onehr_gradeh_lp_answer.employment_id AND r.lm_submitted_at IS NOT NULL))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND EXISTS (SELECT 1 FROM public.onehr_gradeh_person p
      WHERE p.tenant_id = onehr_gradeh_lp_answer.tenant_id AND p.cycle_id = onehr_gradeh_lp_answer.cycle_id AND p.employment_id = onehr_gradeh_lp_answer.employment_id
        AND app.onehr_gradeh_appraises(p.employment_id, p.appraiser_employment_id))
    AND NOT EXISTS (SELECT 1 FROM public.onehr_gradeh_record r WHERE r.tenant_id = onehr_gradeh_lp_answer.tenant_id
      AND r.cycle_id = onehr_gradeh_lp_answer.cycle_id AND r.employment_id = onehr_gradeh_lp_answer.employment_id AND r.lm_submitted_at IS NOT NULL));
