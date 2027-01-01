-- A worked-out result does not close the competency part: the person answers and the manager reviews until the potential
-- result is released. Who may write which half stays with onehr_competency_manager_guard.
CREATE OR REPLACE FUNCTION app.onehr_competency_late_change(o jsonb, n jsonb) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT n - f.part = o - f.part AND app.onehr_competency_add_open((o->>'review_id')::uuid)
    AND (app.onehr_competency_only_added(o, n) OR jsonb_array_length(n->'competencies') = jsonb_array_length(o->'competencies')
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(o->'competencies') WITH ORDINALITY was(c, i)
        WHERE c - f.answer IS DISTINCT FROM (n->'competencies'->(i::int - 1)) - f.answer))
  FROM (SELECT ARRAY['competencies','revision','competency_status','competency_self_remark','competency_self_sections','competency_manager_remark','competency_manager_sections'] AS part,
    ARRAY['self','selfRemark','manager','managerRemark','addedOpen'] AS answer) f
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assessment_competency_sections_validate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE sections jsonb; self_changed boolean; manager_changed boolean;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.competency_self_sections<>'{}'::jsonb OR NEW.competency_manager_sections<>'{}'::jsonb THEN RAISE EXCEPTION 'New competency sections must start empty'; END IF;RETURN NEW;
 END IF;
 self_changed:=NEW.competency_self_sections IS DISTINCT FROM OLD.competency_self_sections;
 manager_changed:=NEW.competency_manager_sections IS DISTINCT FROM OLD.competency_manager_sections;
 IF NOT self_changed AND NOT manager_changed THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM review_cycle c JOIN performance_onehr_cycle cfg ON cfg.cycle_id=c.id AND cfg.tenant_id=c.tenant_id WHERE c.id=NEW.cycle_id AND c.tenant_id=NEW.tenant_id AND c.status IN ('open','calibration') AND coalesce((cfg.policy->'modules'->>'tm')::boolean,false)) OR EXISTS(SELECT 1 FROM performance_onehr_result f WHERE f.review_id=NEW.review_id AND f.tenant_id=NEW.tenant_id) AND NOT app.onehr_competency_add_open(NEW.review_id) OR NOT app.assessment_review_participates(NEW.review_id) THEN RAISE EXCEPTION 'Competency section remarks are closed'; END IF;
 IF self_changed AND (OLD.competency_status<>'pending' OR NEW.competency_status<>'submitted' OR NOT EXISTS(SELECT 1 FROM employment e WHERE e.id=NEW.employment_id AND e.tenant_id=NEW.tenant_id AND app.is_self_person(e.person_id))) THEN RAISE EXCEPTION 'Only the employee may submit their section remarks'; END IF;
 IF manager_changed AND (OLD.competency_status<>'submitted' OR NEW.competency_status<>'reviewed' OR NOT app.onehr_effective_reviewer(NEW.review_id)) THEN RAISE EXCEPTION 'Only the line manager may submit review section remarks'; END IF;
 FOREACH sections IN ARRAY ARRAY[NEW.competency_self_sections,NEW.competency_manager_sections] LOOP
  IF EXISTS(SELECT 1 FROM jsonb_each(sections) section WHERE jsonb_typeof(section.value)<>'string' OR length(section.value#>>'{}')>4000 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.competencies) c WHERE c->>'principle'=section.key)) THEN RAISE EXCEPTION 'Use only assigned competency section remarks'; END IF;
 END LOOP;
 RETURN NEW;
END $$;
