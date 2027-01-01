-- The Executive Chairman's talent chat (OneHR `_ec_people`, `ec_talent`): who is in his reach, the job catalogue it matches on, and his
-- saved chats. Every function below answers one person: the holder of the seat, signed in as himself, while the switch is on. His delegate,
-- a Group Chief and an admin get null. The switch is the row `onehr_ec_pa` of onehr_ye_app_setting: on at '1', off when it is missing.
CREATE FUNCTION app.onehr_chair_talent_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE((SELECT app.onehr_own_employment(s.chair)
    FROM (SELECT (app.onehr_chair_state()->>'chair')::uuid AS chair) s
    WHERE s.chair IS NOT NULL AND app.current_agent_principal() IS NULL AND app.current_user_id() IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.onehr_ye_app_setting a
        WHERE a.tenant_id = app.current_tenant_id() AND a.key = 'onehr_ec_pa' AND a.value = '1')), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_talent_on() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chair_talent_on() TO ai_hr_app;--> statement-breakpoint
-- Active people at job grade 12 and above in any business group, never an admin login, a demo account or himself. Identity fields only:
-- no band, no status of any year, no 360, KPI, competency or Career Plan. A grade that is not a number is below any minimum.
CREATE FUNCTION app.onehr_chair_talent_people() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'employment', x.employment_id, 'company_id', e.company_id, 'name', x.full_name,
      'eid', x.employee_id, 'title', x.job_title, 'department', x.department, 'grade', g.n, 'group', x.business_group, 'company', x.company,
      'manager', m.full_name, 'joined', e.hired_on, 'service', x.years_of_service) ORDER BY x.full_name, x.id)
    FROM public.onehr_ye_person x
      CROSS JOIN LATERAL (SELECT CASE WHEN btrim(x.job_grade) ~ '^[0-9]{1,4}$' THEN btrim(x.job_grade)::integer END AS n) g
      LEFT JOIN public.onehr_ye_person m ON m.tenant_id = x.tenant_id AND m.id = x.manager_id
      LEFT JOIN public.employment e ON e.tenant_id = x.tenant_id AND e.id = x.employment_id AND e.voided_at IS NULL
    WHERE x.tenant_id = app.current_tenant_id() AND x.role <> 'admin' AND x.left_at IS NULL AND COALESCE(x.is_demo, 0) = 0
      AND COALESCE(x.business_group, '') <> '' AND g.n >= 12
      AND x.employment_id IS DISTINCT FROM (app.onehr_chair_state()->>'chair')::uuid), '[]'::jsonb)
  WHERE app.onehr_chair_talent_on()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_talent_people() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chair_talent_people() TO ai_hr_app;--> statement-breakpoint
-- The cycle his chat hangs on: the newest review cycle that is not a draft.
CREATE FUNCTION app.onehr_chair_talent_cycle() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.id FROM public.review_cycle c JOIN public.performance_onehr_cycle o ON o.cycle_id = c.id AND o.tenant_id = c.tenant_id
  WHERE c.tenant_id = app.current_tenant_id() AND c.status <> 'draft' AND app.onehr_chair_talent_on()
  ORDER BY c.period_end DESC, c.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_talent_cycle() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- Job profiles, skills and career routes of that cycle's catalogue, for the skills match, and the key-person rule as saved. No person's answers.
CREATE FUNCTION app.onehr_chair_talent_jobs() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('profiles', COALESCE(o.policy->'profiles', '[]'::jsonb), 'skills', COALESCE(o.policy->'skills', '[]'::jsonb),
    'careerRoutes', COALESCE(o.policy->'careerRoutes', '[]'::jsonb), 'keyRule', COALESCE((SELECT jsonb_object_agg(a.key, a.value)
      FROM public.onehr_ye_app_setting a WHERE a.tenant_id = o.tenant_id
        AND a.key IN ('ec_key_min_years', 'ec_key_min_grade', 'ec_key_sole_holder')), '{}'::jsonb))
  FROM public.performance_onehr_cycle o
  WHERE o.tenant_id = app.current_tenant_id() AND o.cycle_id = app.onehr_chair_talent_cycle()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_talent_jobs() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chair_talent_jobs() TO ai_hr_app;--> statement-breakpoint
-- His saved chats, in the shape of performance_calibration_conversation. No grant: the app reaches them through the functions below.
CREATE TABLE public.performance_chair_conversation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  actor_user_id uuid NOT NULL REFERENCES public.app_user(id) ON DELETE CASCADE,
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  messages jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(messages) = 'array'),
  started_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  hidden_at timestamptz
);--> statement-breakpoint
CREATE INDEX performance_chair_conversation_actor_ix ON public.performance_chair_conversation (tenant_id, actor_user_id, last_at DESC);--> statement-breakpoint
CREATE INDEX performance_chair_conversation_age_ix ON public.performance_chair_conversation (last_at);--> statement-breakpoint
ALTER TABLE public.performance_chair_conversation ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.performance_chair_conversation FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- One question, counted before anything reads it: six a minute. False = too fast, and nothing is counted. No words in the log row.
CREATE FUNCTION app.onehr_chair_chat_ask() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF app.onehr_chair_talent_on() IS NOT TRUE THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('onehr_chair_chat:' || app.current_user_id()::text, 0));
  IF (SELECT count(*) FROM public.domain_event d WHERE d.tenant_id = app.current_tenant_id() AND d.actor_id = app.current_user_id()
      AND d.event_type = 'onehr.chair-talent-asked' AND d.occurred_at > clock_timestamp() - interval '60 seconds') >= 6 THEN RETURN false; END IF;
  INSERT INTO public.domain_event (tenant_id, aggregate_type, aggregate_id, event_type, actor_type, actor_id, payload)
  VALUES (app.current_tenant_id(), 'onehr', app.current_tenant_id(), 'onehr.chair-talent-asked', 'user', app.current_user_id(), '{}'::jsonb);
  RETURN true;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_chat_ask() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chair_chat_ask() TO ai_hr_app;--> statement-breakpoint
-- One question and its answer, into the chat he names when it is his, not hidden and under six months old; else into a new one.
CREATE FUNCTION app.onehr_chair_chat_save(wanted uuid, question text, answer text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE chat uuid; cyc uuid := app.onehr_chair_talent_cycle(); at_now text := to_jsonb(clock_timestamp())#>>'{}'; turn jsonb;
BEGIN
  IF app.onehr_chair_talent_on() IS NOT TRUE OR cyc IS NULL OR btrim(COALESCE(question, '')) = '' OR btrim(COALESCE(answer, '')) = '' THEN RETURN NULL; END IF;
  turn := jsonb_build_array(jsonb_build_object('role', 'user', 'text', left(btrim(question), 6000), 'at', at_now),
    jsonb_build_object('role', 'assistant', 'text', left(btrim(answer), 6000), 'at', at_now));
  UPDATE public.performance_chair_conversation c SET messages = c.messages || turn, last_at = now()
  WHERE c.id = wanted AND c.tenant_id = app.current_tenant_id() AND c.actor_user_id = app.current_user_id() AND c.cycle_id = cyc
    AND c.hidden_at IS NULL AND c.last_at > now() - interval '183 days' AND jsonb_array_length(c.messages) < 400
  RETURNING c.id INTO chat;
  IF chat IS NULL THEN
    INSERT INTO public.performance_chair_conversation (tenant_id, actor_user_id, cycle_id, messages)
    VALUES (app.current_tenant_id(), app.current_user_id(), cyc, turn) RETURNING id INTO chat;
  END IF;
  RETURN chat;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_chat_save(uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chair_chat_save(uuid, text, text) TO ai_hr_app;--> statement-breakpoint
-- His own chats, newest first; a hidden one is gone from his list and stays until the clearing below.
CREATE FUNCTION app.onehr_chair_chats() RETURNS TABLE(id uuid, last_at timestamptz, messages jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.id, c.last_at, c.messages FROM public.performance_chair_conversation c
  WHERE app.onehr_chair_talent_on() AND c.tenant_id = app.current_tenant_id() AND c.actor_user_id = app.current_user_id()
    AND c.hidden_at IS NULL AND c.last_at > now() - interval '183 days'
  ORDER BY c.last_at DESC, c.id DESC LIMIT 30
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_chats() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chair_chats() TO ai_hr_app;--> statement-breakpoint
CREATE FUNCTION app.onehr_chair_chat_hide(wanted uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH gone AS (UPDATE public.performance_chair_conversation c SET hidden_at = now()
    WHERE app.onehr_chair_talent_on() AND c.id = wanted AND c.tenant_id = app.current_tenant_id() AND c.actor_user_id = app.current_user_id()
      AND c.hidden_at IS NULL RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM gone)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_chat_hide(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_chair_chat_hide(uuid) TO ai_hr_app;--> statement-breakpoint
-- The daily clearing: every chat 183 days after its last message, hidden or not, whether the switch is on or off. Run by the retention
-- runner on the owner's login; the app has no way to it.
CREATE FUNCTION app.onehr_chair_chats_purge() RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH old AS (SELECT c.id FROM public.performance_chair_conversation c WHERE c.last_at <= now() - interval '183 days' ORDER BY c.last_at LIMIT 500),
  gone AS (DELETE FROM public.performance_chair_conversation c USING old WHERE c.id = old.id RETURNING 1)
  SELECT count(*)::integer FROM gone
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_chair_chats_purge() FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- The super admin's reader of a person's conversations (20011) again, with these chats added on the person's own side. Who may read and
-- the log row each opening writes are unchanged; a chat past six months is not read even before it is cleared.
CREATE OR REPLACE FUNCTION app.onehr_person_conversation_threads(wanted_employment uuid)
RETURNS TABLE(cycle_id uuid,side text,part text,about text,messages jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH who AS (
  SELECT e.tenant_id,e.person_id FROM public.employment e JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
  WHERE e.id=wanted_employment AND e.tenant_id=app.current_tenant_id() AND p.voided_at IS NULL AND app.onehr_ye_super()
 ), logins AS (
  SELECT u.id,u.tenant_id,u.person_id FROM who w JOIN public.app_user u ON u.person_id=w.person_id AND u.tenant_id=w.tenant_id
 )
 SELECT r.cycle_id,CASE WHEN c.stage='feedback' OR e.person_id=l.person_id THEN 'own' ELSE 'lead' END,c.stage,
  CASE WHEN c.stage='feedback' OR e.person_id=l.person_id THEN NULL ELSE p.full_name END,c.messages
 FROM logins l JOIN public.performance_assessment_conversation c ON c.actor_user_id=l.id AND c.tenant_id=l.tenant_id
 JOIN public.performance_onehr_review r ON r.review_id=c.review_id AND r.tenant_id=c.tenant_id
 JOIN public.employment e ON e.id=r.employment_id AND e.tenant_id=r.tenant_id
 JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 WHERE jsonb_array_length(c.messages)>0
 UNION ALL
 SELECT s.cycle_id,'lead','calibration-'||k.axis,NULL,k.messages
 FROM logins l JOIN public.performance_calibration_conversation k ON k.actor_user_id=l.id AND k.tenant_id=l.tenant_id
 JOIN public.performance_onehr_calibration s ON s.id=k.session_id AND s.tenant_id=k.tenant_id
 WHERE jsonb_array_length(k.messages)>0
 UNION ALL
 SELECT h.cycle_id,'own','chairman',NULL,h.messages
 FROM logins l JOIN public.performance_chair_conversation h ON h.actor_user_id=l.id AND h.tenant_id=l.tenant_id
 WHERE jsonb_array_length(h.messages)>0 AND h.last_at>now()-interval '183 days'
$$;
