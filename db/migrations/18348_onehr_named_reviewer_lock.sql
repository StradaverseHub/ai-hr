-- The reviewer named on a review sits where OneHR's line manager sits, also when no reporting line leads to the person.
-- Who may answer or lock is decided above; whether the review is open is read once here, the same for each of them.
CREATE FUNCTION app.onehr_competency_review_open(p_review uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.performance_onehr_review r
    JOIN public.employment e ON e.id = r.employment_id AND e.tenant_id = r.tenant_id
    JOIN public.performance_review p ON p.id = r.review_id AND p.tenant_id = r.tenant_id
    JOIN public.review_cycle c ON c.id = p.cycle_id AND c.tenant_id = p.tenant_id
    JOIN public.performance_onehr_cycle o ON o.cycle_id = c.id AND o.tenant_id = c.tenant_id
    WHERE r.review_id = p_review AND r.tenant_id = app.current_tenant_id() AND p.closed_at IS NULL
      AND c.status IN ('open', 'calibration') AND coalesce((o.policy->'modules'->>'tm')::boolean, false)
      AND (app.is_self_person(e.person_id) OR app.onehr_effective_reviewer(r.review_id)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_competency_review_open(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_competency_review_open(uuid) TO ai_hr_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_competency_manager_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE old_self jsonb; new_self jsonb; old_calls jsonb; new_calls jsonb; self_touched boolean; calls_touched boolean; added_only boolean;
BEGIN
  IF (NEW.competencies, NEW.competency_status, NEW.competency_self_remark, NEW.competency_self_sections,
      NEW.competency_manager_remark, NEW.competency_manager_sections)
     IS NOT DISTINCT FROM (OLD.competencies, OLD.competency_status, OLD.competency_self_remark, OLD.competency_self_sections,
      OLD.competency_manager_remark, OLD.competency_manager_sections) THEN RETURN NEW; END IF;
  IF app.current_user_id() IS NULL THEN
    IF current_user = 'ai_hr_app' THEN RAISE EXCEPTION 'Sign in to change a competency review.' USING ERRCODE = '42501'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.competency_status = 'reviewed' THEN
    RAISE EXCEPTION 'The competency review is locked.' USING ERRCODE = '42501';
  END IF;

  -- Blank values are left out, so a list rebuilt before anyone has answered touches neither side.
  SELECT coalesce(jsonb_object_agg(s->>'id', jsonb_build_array(s->>'self', coalesce(s->>'selfRemark','')))
    FILTER (WHERE s->>'self' IS NOT NULL OR coalesce(s->>'selfRemark','') <> ''), '{}'::jsonb)
    INTO old_self FROM jsonb_array_elements(OLD.competencies) s;
  SELECT coalesce(jsonb_object_agg(s->>'id', jsonb_build_array(s->>'self', coalesce(s->>'selfRemark','')))
    FILTER (WHERE s->>'self' IS NOT NULL OR coalesce(s->>'selfRemark','') <> ''), '{}'::jsonb)
    INTO new_self FROM jsonb_array_elements(NEW.competencies) s;
  SELECT coalesce(jsonb_object_agg(s->>'id', jsonb_build_array(s->>'manager', coalesce(s->>'managerRemark','')))
    FILTER (WHERE s->>'manager' IS NOT NULL OR coalesce(s->>'managerRemark','') <> ''), '{}'::jsonb)
    INTO old_calls FROM jsonb_array_elements(OLD.competencies) s;
  SELECT coalesce(jsonb_object_agg(s->>'id', jsonb_build_array(s->>'manager', coalesce(s->>'managerRemark','')))
    FILTER (WHERE s->>'manager' IS NOT NULL OR coalesce(s->>'managerRemark','') <> ''), '{}'::jsonb)
    INTO new_calls FROM jsonb_array_elements(NEW.competencies) s;

  self_touched := new_self IS DISTINCT FROM old_self
    OR NEW.competency_self_remark IS DISTINCT FROM OLD.competency_self_remark
    OR NEW.competency_self_sections IS DISTINCT FROM OLD.competency_self_sections
    OR (OLD.competency_status = 'pending' AND NEW.competency_status = 'submitted');
  -- The employment row is read under the caller's own rules: whoever cannot see it is not the person.
  -- After submission they answer only what was added since; every earlier answer, the remark and the sections stay.
  -- An answered item leaves its mark only when the person submits it.
  self_touched := self_touched OR NEW.competency_status IN ('submitted', 'reviewed') AND EXISTS (SELECT 1 FROM jsonb_array_elements(OLD.competencies) o
    WHERE o->>'addedOpen' = 'true' AND NOT NEW.competencies @> jsonb_build_array(jsonb_build_object('id', o->>'id', 'addedOpen', true)));
  added_only := OLD.competency_status = 'submitted' AND NEW.competency_status = 'submitted'
    AND NEW.competency_self_remark IS NOT DISTINCT FROM OLD.competency_self_remark
    AND NEW.competency_self_sections IS NOT DISTINCT FROM OLD.competency_self_sections
    AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(old_self || new_self) a WHERE new_self->a IS DISTINCT FROM old_self->a
      AND NOT OLD.competencies @> jsonb_build_array(jsonb_build_object('id', a, 'addedOpen', true)))
    AND app.onehr_competency_add_open(OLD.review_id);
  IF self_touched AND (NOT (OLD.competency_status = 'pending' OR added_only) OR NOT EXISTS (
       SELECT 1 FROM employment e WHERE e.id = OLD.employment_id AND e.tenant_id = OLD.tenant_id AND app.is_self_person(e.person_id))) THEN
    RAISE EXCEPTION 'Only this person can answer or submit their own competencies, and only until they submit.' USING ERRCODE = '42501';
  END IF;

  IF OLD.competency_status = 'submitted' AND NEW.competency_status = 'pending' THEN
    RAISE EXCEPTION 'A competency review only moves forward.' USING ERRCODE = '42501';
  END IF;

  calls_touched := new_calls IS DISTINCT FROM old_calls
    OR NEW.competency_manager_remark IS DISTINCT FROM OLD.competency_manager_remark
    OR NEW.competency_manager_sections IS DISTINCT FROM OLD.competency_manager_sections
    OR NEW.competency_status = 'reviewed';
  IF calls_touched AND (OLD.competency_status <> 'submitted' OR NOT coalesce(app.onehr_effective_reviewer(OLD.review_id), false)) THEN
    RAISE EXCEPTION 'Only this person''s manager can record competency calls, once they have submitted.' USING ERRCODE = '42501';
  END IF;
  IF OLD.competency_status = 'submitted' AND EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.competencies) s
      WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(OLD.competencies) o WHERE o->>'id' = s->>'id'))
    AND NOT (app.onehr_admin(OLD.company_id) AND app.onehr_cycle_admin(OLD.cycle_id) AND app.onehr_competency_add_open(OLD.review_id)) THEN
    RAISE EXCEPTION 'Only an administrator can add a competency once this person has submitted, and only before release.' USING ERRCODE = '42501';
  END IF;
  IF NOT (self_touched OR calls_touched) THEN RETURN NEW; END IF;

  IF NOT coalesce(app.assessment_review_participates(OLD.review_id), false) OR NOT app.onehr_competency_review_open(OLD.review_id) THEN
    RAISE EXCEPTION 'This competency review is not open for changes.' USING ERRCODE = '42501';
  END IF;
  IF calls_touched AND NEW.competency_status <> 'reviewed' THEN
    RAISE EXCEPTION 'Competency calls are recorded when the review is locked.' USING ERRCODE = '42501';
  END IF;
  IF NEW.competency_status <> 'pending' AND (jsonb_array_length(NEW.competencies) = 0 OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(NEW.competencies) s
       WHERE s->>'self' IS NULL OR (NEW.competency_status = 'reviewed' AND (s->>'manager' IS NULL OR s->>'addedOpen' = 'true')))) THEN
    RAISE EXCEPTION 'Every competency needs a rating first.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
