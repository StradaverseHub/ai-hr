-- OneHR AI readings worked out ahead: what makes a calibrator's reading due. A save that can change whose turn it is, or what the
-- reading takes in, leaves a mark here; the server's timer turns the marks into jobs by the seat rule (15402).
-- Only added to, with no key a second save could wait on and no reference to check. Ids and times only.
CREATE TABLE public.onehr_read_ahead_mark (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 tenant_id uuid NOT NULL,
 scope text NOT NULL CONSTRAINT onehr_read_ahead_mark_scope CHECK (scope IN ('review','session','employment','account','group','hod','bu','bg')),
 scope_id uuid NOT NULL,
 -- Empty: look now. A day: look when it comes, for a change dated ahead.
 on_day date,
 marked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);--> statement-breakpoint
-- The seats whose part was open at the timer's last pass, and the dates and settings it was open under.
CREATE TABLE public.onehr_read_ahead_opening (
 tenant_id uuid NOT NULL,
 cycle_id uuid NOT NULL,
 seat text NOT NULL CONSTRAINT onehr_read_ahead_opening_seat CHECK (seat IN ('hod','bu','bg')),
 setup text NOT NULL,
 seen_at timestamptz NOT NULL,
 PRIMARY KEY (tenant_id, cycle_id, seat)
);--> statement-breakpoint
ALTER TABLE public.onehr_read_ahead_mark ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_read_ahead_mark FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_read_ahead_opening ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.onehr_read_ahead_opening FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.onehr_read_ahead_mark, public.onehr_read_ahead_opening FROM PUBLIC, ai_hr_app;--> statement-breakpoint
CREATE POLICY onehr_read_ahead_mark_tenant ON public.onehr_read_ahead_mark
 USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id());--> statement-breakpoint
CREATE POLICY onehr_read_ahead_opening_tenant ON public.onehr_read_ahead_opening
 USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id());--> statement-breakpoint

-- Leaves the mark, inside the save's own transaction, and only where db/client.ts set the marker for this kind. It works nothing out.
-- Arguments: the scope, the column that names it, then any dates that may lie ahead. A row that names another person or group
-- after the save marks both. Should a mark fail, the save goes on and its later rows leave none.
CREATE FUNCTION app.onehr_read_ahead_seat_noted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='50ms' AS $$
DECLARE was jsonb; saved jsonb; today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
BEGIN
 IF current_setting('app.onehr_read_ahead_pm_calib', true) IS DISTINCT FROM '1' THEN RETURN NULL; END IF;
 BEGIN
  IF TG_ARGV[0] = 'review' THEN
   IF TG_OP = 'DELETE' THEN INSERT INTO onehr_read_ahead_mark (tenant_id, scope, scope_id) VALUES (OLD.tenant_id, 'review', OLD.review_id);
   ELSE INSERT INTO onehr_read_ahead_mark (tenant_id, scope, scope_id) VALUES (NEW.tenant_id, 'review', NEW.review_id); END IF;
  ELSE
   saved := to_jsonb(NEW);
   IF TG_OP = 'UPDATE' THEN was := to_jsonb(OLD); END IF;
   INSERT INTO onehr_read_ahead_mark (tenant_id, scope, scope_id, on_day)
   SELECT DISTINCT NEW.tenant_id, TG_ARGV[0], (r->>TG_ARGV[1])::uuid, NULL::date FROM unnest(ARRAY[was, saved]) r WHERE r->>TG_ARGV[1] IS NOT NULL
   UNION ALL
   SELECT DISTINCT NEW.tenant_id, TG_ARGV[0], (saved->>TG_ARGV[1])::uuid, (saved->>d)::date FROM unnest(TG_ARGV[2:]) d
    WHERE saved->>TG_ARGV[1] IS NOT NULL AND (saved->>d)::date > today;
  END IF;
 EXCEPTION WHEN OTHERS THEN PERFORM set_config('app.onehr_read_ahead_pm_calib', '', true);
 END;
 RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_read_ahead_seat_noted() FROM PUBLIC;--> statement-breakpoint

-- The person's own record: a submit, a lock or unlock by the line manager, a corrected value or remark. Nothing before the submit.
CREATE TRIGGER onehr_read_ahead_seat_review AFTER UPDATE OF kpis, results_submitted_at, self_remark ON public.performance_onehr_review
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1' AND NEW.results_submitted_at IS NOT NULL
  AND (OLD.results_submitted_at IS DISTINCT FROM NEW.results_submitted_at OR OLD.self_remark IS DISTINCT FROM NEW.self_remark OR OLD.kpis IS DISTINCT FROM NEW.kpis))
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('review');--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_seat_remark AFTER INSERT OR UPDATE OF remark ON public.performance_assessment_reviewer_remark
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1') EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('review');--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_seat_file AFTER INSERT OR UPDATE OR DELETE ON public.performance_attachment
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1') EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('review');--> statement-breakpoint

-- A person placed in, taken out of or moved between calibrations; a confirmed or reopened band; a confirmed band changed.
CREATE TRIGGER onehr_read_ahead_seat_placed AFTER INSERT OR DELETE ON public.performance_onehr_calibration_entry
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1') EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('review');--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_seat_entry AFTER UPDATE OF session_id, performance_locked_at, locked_at, performance, seen_performance, performance_note ON public.performance_onehr_calibration_entry
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1'
  AND (OLD.session_id IS DISTINCT FROM NEW.session_id OR OLD.performance_locked_at IS DISTINCT FROM NEW.performance_locked_at OR OLD.locked_at IS DISTINCT FROM NEW.locked_at
   OR coalesce(NEW.performance_locked_at, NEW.locked_at) IS NOT NULL AND (OLD.performance IS DISTINCT FROM NEW.performance
    OR OLD.seen_performance IS DISTINCT FROM NEW.seen_performance OR OLD.performance_note IS DISTINCT FROM NEW.performance_note)))
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('review');--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_seat_session AFTER UPDATE OF performance_locked_at, locked_at, tier, anchor_kind, anchor_employment_id, company_id, bu_group_id ON public.performance_onehr_calibration
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1'
  AND (OLD.performance_locked_at, OLD.locked_at, OLD.tier, OLD.anchor_kind, OLD.anchor_employment_id, OLD.company_id, OLD.bu_group_id)
   IS DISTINCT FROM (NEW.performance_locked_at, NEW.locked_at, NEW.tier, NEW.anchor_kind, NEW.anchor_employment_id, NEW.company_id, NEW.bu_group_id))
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('session', 'id');--> statement-breakpoint
-- A result taken back. Releasing one leaves nothing to read.
CREATE TRIGGER onehr_read_ahead_seat_release AFTER UPDATE OF performance_released_at, performance_leader_released_at ON public.performance_assessment_release
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1'
  AND (OLD.performance_released_at, OLD.performance_leader_released_at) IS DISTINCT FROM (NEW.performance_released_at, NEW.performance_leader_released_at))
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('review');--> statement-breakpoint

-- Who holds each seat.
CREATE TRIGGER onehr_read_ahead_seat_hod AFTER INSERT OR UPDATE OF subject_employment_id, hod_employment_id, valid_from, valid_to ON public.performance_hod_assignment
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1')
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('employment', 'subject_employment_id', 'valid_from', 'valid_to');--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_seat_leader AFTER INSERT OR UPDATE OF seat_type, company_id, holder_employment_id, valid_from, valid_to ON public.performance_leader_seat
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1')
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('employment', 'holder_employment_id', 'valid_from', 'valid_to');--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_seat_group AFTER INSERT OR UPDATE OF company_id, calibrator_employment_id, retired_at ON public.performance_onehr_bu_group
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1')
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('group', 'id');--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_seat_calibrator AFTER INSERT OR UPDATE OF calibrator_employment_id, retired_at ON public.performance_onehr_bu_group
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1')
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('employment', 'calibrator_employment_id');--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_seat_member AFTER INSERT OR UPDATE OF group_id, employment_id, ended_at ON public.performance_onehr_bu_group_member
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1')
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('employment', 'employment_id');--> statement-breakpoint

-- Who takes part, and who can sign in: a person read about or a leader who joins, leaves or moves.
CREATE TRIGGER onehr_read_ahead_seat_taking_part AFTER UPDATE OF override, eligible_at_open, reason ON public.performance_assessment_participation
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1'
  AND (OLD.override, OLD.eligible_at_open, OLD.reason) IS DISTINCT FROM (NEW.override, NEW.eligible_at_open, NEW.reason))
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('employment', 'employment_id');--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_seat_employment AFTER UPDATE OF person_id, company_id, hired_on, terminated_on, grade_id, confirmation_date, resignation_date, last_working_date, blacklisted_at ON public.employment
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1'
  AND (OLD.person_id, OLD.company_id, OLD.hired_on, OLD.terminated_on, OLD.grade_id, OLD.confirmation_date, OLD.resignation_date, OLD.last_working_date, OLD.blacklisted_at)
   IS DISTINCT FROM (NEW.person_id, NEW.company_id, NEW.hired_on, NEW.terminated_on, NEW.grade_id, NEW.confirmation_date, NEW.resignation_date, NEW.last_working_date, NEW.blacklisted_at))
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('employment', 'id', 'confirmation_date');--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_seat_unit AFTER INSERT OR UPDATE OF company_id, department_id, valid_from, valid_to, superseded_at ON public.assignment
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1')
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('employment', 'employment_id', 'valid_from', 'valid_to');--> statement-breakpoint
CREATE TRIGGER onehr_read_ahead_seat_account AFTER INSERT OR UPDATE OF person_id, archived_at ON public.app_user
 FOR EACH ROW WHEN (current_setting('app.onehr_read_ahead_pm_calib', true) = '1')
 EXECUTE FUNCTION app.onehr_read_ahead_seat_noted('account', 'id');--> statement-breakpoint

-- The people a wider mark is about, in the calibrations still running: a superset, since the seat rule decides for each.
-- hod, bu and bg take a cycle and give everyone placed at that tier of it.
CREATE FUNCTION app.onehr_read_ahead_marked_reviews(wanted_scope text, wanted_id uuid) RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=public,pg_temp SET app.user_id='' SET app.roles='hr_admin' SET app.grants='[{"role":"hr_admin","companyId":null}]' SET app.onehr_seat_rule='on' AS $$
 WITH people AS MATERIALIZED (
  SELECT o.id FROM employment o WHERE o.tenant_id=app.current_tenant_id() AND o.person_id=(CASE wanted_scope
   WHEN 'employment' THEN (SELECT e.person_id FROM employment e WHERE e.id=wanted_id AND e.tenant_id=app.current_tenant_id())
   WHEN 'account' THEN (SELECT u.person_id FROM app_user u WHERE u.id=wanted_id AND u.tenant_id=app.current_tenant_id()) END)
 ),
 sessions AS MATERIALIZED (
  SELECT s.id FROM performance_onehr_calibration s JOIN review_cycle rc ON rc.id=s.cycle_id AND rc.tenant_id=s.tenant_id AND rc.status IN ('open','calibration')
  WHERE s.tenant_id=app.current_tenant_id() AND s.tier IN ('hod','bu','bg') AND CASE wanted_scope
   WHEN 'session' THEN s.id=wanted_id
   WHEN 'group' THEN s.bu_group_id=wanted_id
   WHEN 'employment' THEN true WHEN 'account' THEN true
   ELSE s.cycle_id=wanted_id AND s.tier=wanted_scope END
  AND (wanted_scope NOT IN ('employment','account') OR s.anchor_employment_id IN (SELECT id FROM people)
   OR s.bu_group_id IN (SELECT g.id FROM performance_onehr_bu_group g WHERE g.tenant_id=s.tenant_id AND g.calibrator_employment_id IN (SELECT id FROM people))
   OR (s.anchor_kind,s.company_id) IN (SELECT st.seat_type,st.company_id FROM performance_leader_seat st WHERE st.tenant_id=s.tenant_id AND st.holder_employment_id IN (SELECT id FROM people)))
 ),
 subjects AS MATERIALIZED (
  SELECT id FROM people
  UNION SELECT a.subject_employment_id FROM performance_hod_assignment a WHERE a.tenant_id=app.current_tenant_id() AND a.hod_employment_id IN (SELECT id FROM people)
  UNION SELECT m.employment_id FROM performance_onehr_bu_group_member m WHERE wanted_scope='group' AND m.group_id=wanted_id AND m.tenant_id=app.current_tenant_id()
 )
 SELECT en.review_id FROM performance_onehr_calibration_entry en WHERE en.tenant_id=app.current_tenant_id() AND en.session_id IN (SELECT id FROM sessions)
 UNION SELECT r.review_id FROM performance_onehr_review r JOIN review_cycle rc ON rc.id=r.cycle_id AND rc.tenant_id=r.tenant_id AND rc.status IN ('open','calibration')
  WHERE r.tenant_id=app.current_tenant_id() AND r.employment_id IN (SELECT id FROM subjects)
$$;--> statement-breakpoint

-- The cycles still running: what says whether a seat's part is open, and one short fingerprint of the settings that reach everyone
-- in the cycle at once, so that a change to them is seen without a mark for each person.
CREATE FUNCTION app.onehr_read_ahead_cycles() RETURNS TABLE(cycle_id uuid, policy jsonb, setup text) LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=public,pg_temp SET app.user_id='' SET app.roles='hr_admin' SET app.grants='[{"role":"hr_admin","companyId":null}]' SET app.onehr_seat_rule='on' AS $$
 SELECT c.cycle_id,
  jsonb_build_object('kind',c.policy->'kind','modules',c.policy->'modules','windows',c.policy->'windows','opensByDate',c.policy->'opensByDate'),
  md5(jsonb_build_array(rc.status,c.min_job_grade,c.policy->'kind',c.policy->'modules',c.policy->'opensByDate',c.policy->'aBands',c.policy->'bBands',
   (SELECT jsonb_agg(jsonb_build_array(x.company_id,x.department_id) ORDER BY x.id) FROM performance_assessment_unit_exclusion x WHERE x.cycle_id=c.cycle_id AND x.tenant_id=c.tenant_id AND x.ended_at IS NULL),
   (SELECT jsonb_agg(jsonb_build_array(j.company_id,j.lead_company_id) ORDER BY j.company_id) FROM performance_onehr_unit_join j WHERE j.cycle_id=c.cycle_id AND j.tenant_id=c.tenant_id),
   (SELECT jsonb_agg(jsonb_build_array(g.id,g.code) ORDER BY g.id) FROM job_grade g WHERE g.tenant_id=c.tenant_id),
   (SELECT jsonb_agg(jsonb_build_array(o.id,o.parent_company_id) ORDER BY o.id) FROM company o WHERE o.tenant_id=c.tenant_id AND o.parent_company_id IS NOT NULL))::text)
 FROM performance_onehr_cycle c JOIN review_cycle rc ON rc.id=c.cycle_id AND rc.tenant_id=c.tenant_id AND rc.status IN ('open','calibration')
 WHERE c.tenant_id=app.current_tenant_id()
$$;--> statement-breakpoint

-- Queues the seats whose turn it is for these people, one job for each seat and reader, and says how many. `open_parts` holds
-- "cycle:seat" for each part open now; empty asks for any. A job still waiting keeps its place.
CREATE FUNCTION app.onehr_read_ahead_queue_seats(wanted_reviews uuid[], marked_ats timestamptz[], open_parts text[]) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=public,pg_temp SET app.user_id='' SET app.roles='hr_admin' SET app.grants='[{"role":"hr_admin","companyId":null}]' SET app.onehr_seat_rule='on' AS $$
DECLARE made integer;
BEGIN
 INSERT INTO onehr_read_ahead_job AS j (tenant_id, kind, review_id, context_id, reader_user_id, seat, due_at)
 SELECT app.current_tenant_id(), 'pm_calib', w.review_id, d.session_id, d.reader_user_id, d.seat, w.marked_at
  FROM (SELECT q.review_id, min(q.marked_at) AS marked_at FROM unnest(wanted_reviews, marked_ats) q(review_id, marked_at) GROUP BY q.review_id) w
  JOIN performance_onehr_review r ON r.review_id = w.review_id AND r.tenant_id = app.current_tenant_id()
   AND (open_parts IS NULL OR ARRAY[r.cycle_id||':hod', r.cycle_id||':bu', r.cycle_id||':bg'] && open_parts)
  CROSS JOIN LATERAL app.onehr_read_ahead_seats_due(w.review_id) d
  WHERE open_parts IS NULL OR r.cycle_id||':'||d.seat = ANY(open_parts)
 ON CONFLICT (tenant_id, kind, review_id, reader_user_id, context_id) DO UPDATE SET
  state = CASE WHEN j.state = 'running' THEN 'running' ELSE 'queued' END, again = (j.state = 'running'), attempts = 0,
  queued_at = CASE WHEN j.state = 'queued' THEN j.queued_at ELSE now() END,
  due_at = CASE WHEN j.state = 'queued' THEN least(j.due_at, EXCLUDED.due_at) ELSE EXCLUDED.due_at END, updated_at = now();
 GET DIAGNOSTICS made = ROW_COUNT;
 RETURN made;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_read_ahead_marked_reviews(text,uuid),app.onehr_read_ahead_cycles(),app.onehr_read_ahead_queue_seats(uuid[],timestamptz[],text[]) FROM PUBLIC;
