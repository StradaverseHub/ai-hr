-- OneHR late passes and reopened submissions: the two things that open a closed step for one person.
-- Parts are window cells (pm_results, tc_self, ...). A pass or reopen never edits what was submitted.
-- The holder (who writes) reads their own rows; the super admin and the cycle's company admins read and write.
CREATE TABLE public.performance_onehr_late_pass (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  part text NOT NULL CHECK (part IN ('pm_results','tc_self','idp_self','f360','pm_approve','tc_approve','idp_review',
    'pm_hod','pm_buceo','tb_bgceo','gradeh_lm','gradeh_hod_pot','gradeh_hod_perf','gradeh_buceo')),
  holder_employment_id uuid NOT NULL REFERENCES public.employment(id),
  subject_employment_id uuid REFERENCES public.employment(id),
  scope_key text,
  until_at timestamptz NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 500),
  given_by uuid NOT NULL REFERENCES public.app_user(id),
  given_at timestamptz NOT NULL DEFAULT now(),
  parent_id uuid,
  closed_at timestamptz,
  closed_by uuid REFERENCES public.app_user(id),
  close_kind text CHECK (close_kind IN ('used','ended')),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES public.performance_onehr_late_pass (tenant_id, id),
  CHECK ((closed_at IS NULL) = (close_kind IS NULL))
);--> statement-breakpoint
CREATE INDEX performance_onehr_late_pass_open ON public.performance_onehr_late_pass (tenant_id, cycle_id, holder_employment_id) WHERE closed_at IS NULL;--> statement-breakpoint
CREATE TABLE public.performance_onehr_reopen (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  part text NOT NULL CHECK (part IN ('pm_results','pm_approve','tc_self','tc_approve','f360','idp_self','idp_review')),
  subject_employment_id uuid NOT NULL REFERENCES public.employment(id),
  holder_employment_id uuid NOT NULL REFERENCES public.employment(id),
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 500),
  follows boolean NOT NULL DEFAULT false,
  days integer CHECK (days BETWEEN 1 AND 14),
  until_at timestamptz,
  reopened_by uuid NOT NULL REFERENCES public.app_user(id),
  reopened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  PRIMARY KEY (tenant_id, id)
);--> statement-breakpoint
CREATE INDEX performance_onehr_reopen_open ON public.performance_onehr_reopen (tenant_id, cycle_id, holder_employment_id) WHERE closed_at IS NULL;--> statement-breakpoint

-- Results out for this person in this cycle: nothing opens for them. Answers yes or no only.
CREATE FUNCTION app.onehr_subject_released(wanted_cycle uuid, wanted_subject uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM performance_onehr_result r WHERE r.tenant_id=app.current_tenant_id() AND r.cycle_id=wanted_cycle AND r.employment_id=wanted_subject
    AND coalesce(r.performance_released_at, r.potential_released_at, r.talent_released_at, r.feedback_released_at) IS NOT NULL)
$$;--> statement-breakpoint

-- The holder submitted: close what was open for those parts, and start the line manager's waiting follow-on.
CREATE FUNCTION app.onehr_openings_used(wanted_cycle uuid, wanted_holder uuid, wanted_parts text[], wanted_subject uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM employment e WHERE e.id=wanted_holder AND e.tenant_id=app.current_tenant_id() AND app.is_self_person(e.person_id)) THEN
    RAISE EXCEPTION 'This is not your step.';
  END IF;
  UPDATE performance_onehr_late_pass SET closed_at=now(), closed_by=app.current_user_id(), close_kind='used'
    WHERE tenant_id=app.current_tenant_id() AND cycle_id=wanted_cycle AND holder_employment_id=wanted_holder AND closed_at IS NULL
    AND part=ANY(wanted_parts) AND (subject_employment_id IS NULL OR wanted_subject IS NULL OR subject_employment_id=wanted_subject);
  UPDATE performance_onehr_reopen SET closed_at=now()
    WHERE tenant_id=app.current_tenant_id() AND cycle_id=wanted_cycle AND holder_employment_id=wanted_holder AND closed_at IS NULL
    AND part=ANY(wanted_parts) AND (wanted_subject IS NULL OR subject_employment_id=wanted_subject)
    AND NOT (follows AND days IS NOT NULL AND until_at IS NULL);
  -- The follow-on's days run from today in Kuala Lumpur, to 23:59 on the last.
  UPDATE performance_onehr_reopen SET until_at=(((now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + days) + time '23:59') AT TIME ZONE 'Asia/Kuala_Lumpur'
    WHERE tenant_id=app.current_tenant_id() AND cycle_id=wanted_cycle AND subject_employment_id=wanted_subject AND closed_at IS NULL
    AND follows AND days IS NOT NULL AND until_at IS NULL
    AND part=ANY(SELECT CASE p WHEN 'pm_results' THEN 'pm_approve' WHEN 'tc_self' THEN 'tc_approve' WHEN 'idp_self' THEN 'idp_review' END FROM unnest(wanted_parts) p);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_subject_released(uuid,uuid), app.onehr_openings_used(uuid,uuid,text[],uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_subject_released(uuid,uuid), app.onehr_openings_used(uuid,uuid,text[],uuid) TO ai_hr_app;--> statement-breakpoint

ALTER TABLE public.performance_onehr_late_pass ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.performance_onehr_reopen ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.performance_onehr_late_pass, public.performance_onehr_reopen FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT SELECT, INSERT ON public.performance_onehr_late_pass, public.performance_onehr_reopen TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (closed_at, closed_by, close_kind) ON public.performance_onehr_late_pass TO ai_hr_app;--> statement-breakpoint
GRANT UPDATE (closed_at, until_at, days) ON public.performance_onehr_reopen TO ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_late_pass_read ON public.performance_onehr_late_pass FOR SELECT USING (tenant_id = (SELECT app.current_tenant_id())
  AND ((SELECT app.onehr_ye_super()) OR app.onehr_cycle_admin(cycle_id)
    OR EXISTS(SELECT 1 FROM public.employment e WHERE e.id=holder_employment_id AND app.is_self_person(e.person_id))));--> statement-breakpoint
CREATE POLICY onehr_late_pass_insert ON public.performance_onehr_late_pass FOR INSERT WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
  AND ((SELECT app.onehr_ye_super()) OR app.onehr_cycle_admin(cycle_id))
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=holder_employment_id AND e.tenant_id=performance_onehr_late_pass.tenant_id)
  AND (subject_employment_id IS NULL OR EXISTS(SELECT 1 FROM public.employment e WHERE e.id=subject_employment_id AND e.tenant_id=performance_onehr_late_pass.tenant_id)));--> statement-breakpoint
CREATE POLICY onehr_late_pass_update ON public.performance_onehr_late_pass FOR UPDATE USING (tenant_id = (SELECT app.current_tenant_id())
  AND ((SELECT app.onehr_ye_super()) OR app.onehr_cycle_admin(cycle_id)));--> statement-breakpoint
CREATE POLICY onehr_reopen_read ON public.performance_onehr_reopen FOR SELECT USING (tenant_id = (SELECT app.current_tenant_id())
  AND ((SELECT app.onehr_ye_super()) OR app.onehr_cycle_admin(cycle_id)
    OR EXISTS(SELECT 1 FROM public.employment e WHERE e.id=holder_employment_id AND app.is_self_person(e.person_id))));--> statement-breakpoint
CREATE POLICY onehr_reopen_insert ON public.performance_onehr_reopen FOR INSERT WITH CHECK (tenant_id = (SELECT app.current_tenant_id())
  AND ((SELECT app.onehr_ye_super()) OR app.onehr_cycle_admin(cycle_id))
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=holder_employment_id AND e.tenant_id=performance_onehr_reopen.tenant_id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=subject_employment_id AND e.tenant_id=performance_onehr_reopen.tenant_id));--> statement-breakpoint
CREATE POLICY onehr_reopen_update ON public.performance_onehr_reopen FOR UPDATE USING (tenant_id = (SELECT app.current_tenant_id())
  AND ((SELECT app.onehr_ye_super()) OR app.onehr_cycle_admin(cycle_id)));
