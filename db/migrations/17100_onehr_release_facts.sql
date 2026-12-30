-- OneHR Year-End: a person's department, grade, title and line manager as they were at release. Group, unit, HOD and calibration group are
-- already kept on onehr_ye_result_pin and stay there (one home per fact). One row per person per cycle, written once: the app login may add
-- and read, never change or delete. When the last pin of the person in the cycle goes (all releases revoked), the row goes with it, except
-- for an archived record. Row security as for the pins: the tenant-wide super admin alone.
CREATE TABLE public.onehr_ye_release_facts (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id integer NOT NULL,
  subject_id integer NOT NULL,
  department text,
  job_grade text,
  job_title text,
  manager_id integer,
  source text NOT NULL CHECK (source IN ('release', 'fill')),
  kept_by integer,
  kept_at text NOT NULL DEFAULT to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  PRIMARY KEY (tenant_id, cycle_id, subject_id)
);--> statement-breakpoint
ALTER TABLE public.onehr_ye_release_facts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_ye_release_facts FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON public.onehr_ye_release_facts TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_ye_release_facts_admin ON public.onehr_ye_release_facts
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.onehr_ye_super()));--> statement-breakpoint
CREATE FUNCTION app.onehr_ye_release_facts_unpin() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM public.onehr_ye_release_facts f
    WHERE f.tenant_id = OLD.tenant_id AND f.cycle_id = OLD.cycle_id AND f.subject_id = OLD.subject_id
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_result_pin p WHERE p.tenant_id = OLD.tenant_id AND p.cycle_id = OLD.cycle_id AND p.subject_id = OLD.subject_id)
      AND NOT EXISTS (SELECT 1 FROM public.onehr_ye_rating_record r WHERE r.tenant_id = OLD.tenant_id AND r.cycle_id = OLD.cycle_id AND r.subject_id = OLD.subject_id AND r.frozen_at IS NOT NULL);
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_release_facts_unpin() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER onehr_ye_release_facts_unpin AFTER DELETE ON public.onehr_ye_result_pin
  FOR EACH ROW EXECUTE FUNCTION app.onehr_ye_release_facts_unpin();
