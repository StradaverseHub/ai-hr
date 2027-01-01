-- Who may change which part of a competency review, and when:
--   the person's answers, notes, remark and submission: only the person, only until they submit;
--   the manager's calls, notes, remark and the lock: only the effective reviewer, only once the person has submitted;
--   after the lock: nobody. The status only moves forward;
--   both sides: only for someone taking part, in an open cycle with the competency part on, before the review is closed;
--   submitted and locked only with every answer in place, and the manager's side is written once, with the lock.
-- A review starts blank. Owner maintenance (no signed-in user, not the app role) is left alone.
-- What is on the list of competencies is 0540's rule. ai-hr has no admin reopen yet. OneHR has one: when it is ported it
-- needs its own narrow, audited function here, never a way round this guard.
CREATE OR REPLACE FUNCTION app.onehr_competency_manager_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE old_self jsonb; new_self jsonb; old_calls jsonb; new_calls jsonb; self_touched boolean; calls_touched boolean;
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
  IF self_touched AND (OLD.competency_status <> 'pending' OR NOT EXISTS (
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
  IF NOT (self_touched OR calls_touched) THEN RETURN NEW; END IF;

  IF NOT coalesce(app.assessment_review_participates(OLD.review_id), false) OR NOT EXISTS (
       SELECT 1 FROM performance_review p JOIN review_cycle c ON c.id = p.cycle_id AND c.tenant_id = p.tenant_id
         JOIN performance_onehr_cycle o ON o.cycle_id = c.id AND o.tenant_id = c.tenant_id
       WHERE p.id = OLD.review_id AND p.tenant_id = OLD.tenant_id AND p.closed_at IS NULL
         AND c.status IN ('open', 'calibration') AND coalesce((o.policy->'modules'->>'tm')::boolean, false)) THEN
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
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_competency_manager_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_competency_blank_start() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF app.current_user_id() IS NULL AND current_user <> 'ai_hr_app' THEN RETURN NEW; END IF;
  IF NEW.competency_status <> 'pending' OR coalesce(NEW.competency_self_remark, '') <> '' OR coalesce(NEW.competency_manager_remark, '') <> ''
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.competencies) s
       WHERE s->>'self' IS NOT NULL OR s->>'manager' IS NOT NULL OR coalesce(s->>'selfRemark', '') <> '' OR coalesce(s->>'managerRemark', '') <> '') THEN
    RAISE EXCEPTION 'A competency review starts blank.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_competency_blank_start() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER onehr_competency_blank_start BEFORE INSERT ON performance_onehr_review
FOR EACH ROW EXECUTE FUNCTION app.onehr_competency_blank_start();
--> statement-breakpoint
CREATE TRIGGER onehr_competency_manager_guard
BEFORE UPDATE OF competencies, competency_status, competency_self_remark, competency_self_sections,
  competency_manager_remark, competency_manager_sections ON performance_onehr_review
FOR EACH ROW EXECUTE FUNCTION app.onehr_competency_manager_guard();
