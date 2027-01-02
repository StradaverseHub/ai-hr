-- OneHR AI readings worked out ahead: the line manager's competency reading, on the list made by 20065.

-- What the person sent in, as the reading takes it. A competency added after submitting is left out until confirmed.
CREATE FUNCTION app.onehr_read_ahead_comp_answers(entries jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_array(e->>'text', coalesce(e->>'skillTitle', e->>'text'), e->>'principle', e->'future', e->>'self', coalesce(e->>'selfRemark', '')) ORDER BY n), '[]'::jsonb)
   FROM jsonb_array_elements(entries) WITH ORDINALITY AS a(e, n) WHERE e->>'addedOpen' IS DISTINCT FROM 'true'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_read_ahead_comp_answers(jsonb) FROM PUBLIC;--> statement-breakpoint

-- As 20065: inside the save's own transaction, only where the server switched this kind on for it, and no failure
-- or wait here loses the save. Queued when the person submits, and when the answers they sent in change after that.
-- The reader is the line manager who reviews this person now; the timer checks them again.
CREATE FUNCTION app.onehr_read_ahead_comp_noted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='200ms' AS $$
BEGIN
 IF current_setting('app.onehr_read_ahead_comp_lm', true) IS DISTINCT FROM '1' THEN RETURN NULL; END IF;
 BEGIN
  IF coalesce(NEW.competency_status, '') NOT IN ('submitted', 'reviewed') THEN RETURN NULL; END IF;
  IF coalesce(OLD.competency_status, '') NOT IN ('submitted', 'reviewed') THEN
   -- Straight to reviewed is an assessment entered for the person: nothing of theirs was submitted.
   IF NEW.competency_status <> 'submitted' THEN RETURN NULL; END IF;
  ELSIF OLD.competency_self_remark IS NOT DISTINCT FROM NEW.competency_self_remark
    AND app.onehr_read_ahead_comp_answers(OLD.competencies) = app.onehr_read_ahead_comp_answers(NEW.competencies) THEN
   RETURN NULL;
  END IF;
  INSERT INTO onehr_read_ahead_job AS j (tenant_id, kind, review_id, context_id, reader_user_id)
  SELECT r.tenant_id, 'comp_lm', r.review_id, r.review_id, u.id
    FROM performance_onehr_review r
    JOIN employment s ON s.id = r.employment_id AND s.tenant_id = r.tenant_id
    JOIN employment m ON m.id = app.onehr_effective_reviewer_of(r.review_id) AND m.tenant_id = r.tenant_id AND m.person_id <> s.person_id
    JOIN app_user u ON u.person_id = m.person_id AND u.tenant_id = r.tenant_id AND u.archived_at IS NULL
   WHERE r.review_id = NEW.review_id AND r.tenant_id = app.current_tenant_id()
  ON CONFLICT (tenant_id, kind, review_id, reader_user_id, context_id) DO UPDATE SET
   state = CASE WHEN j.state = 'running' THEN 'running' ELSE 'queued' END,
   again = (j.state = 'running'), attempts = 0, queued_at = now(), due_at = now(), updated_at = now();
 EXCEPTION WHEN OTHERS THEN NULL;
 END;
 RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_read_ahead_comp_noted() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_competency AFTER UPDATE OF competencies, competency_status, competency_self_remark ON public.performance_onehr_review
 FOR EACH ROW WHEN (OLD.competencies IS DISTINCT FROM NEW.competencies OR OLD.competency_status IS DISTINCT FROM NEW.competency_status OR OLD.competency_self_remark IS DISTINCT FROM NEW.competency_self_remark)
 EXECUTE FUNCTION app.onehr_read_ahead_comp_noted();
