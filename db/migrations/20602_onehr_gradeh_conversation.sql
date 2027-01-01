-- The Grade H helper's conversations, kept as OneHR keeps them (`pm_manager_chat`, stages gradeh_unit, gradeh_pot, gradeh_perf): one
-- thread a leader, cycle and part, and for a BU CEO one a unit. Two rows of words a turn: what they asked and what it answered. A message
-- that was screened, sent too fast, sent after the deadline or sent while AI is off is never saved. Like the other review chats they have
-- no clearing date. A table of its own because the two saved-chat tables hang on a review or on a calibration session, and the Chairman's
-- is cleared after 183 days.
--
-- Who reads them: the leader their own last 20 rows, only while the page itself is theirs, and the tenant-wide super administrator through
-- the reader of a person's conversations (20011), whose log row is written first. No table grant.
-- Additive: one table, two functions, and that reader restated with this table added. Rollback: restate 20031's reader, drop the rest.
CREATE TABLE public.performance_gradeh_conversation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  actor_user_id uuid NOT NULL REFERENCES public.app_user(id) ON DELETE CASCADE,
  cycle_id uuid NOT NULL REFERENCES public.review_cycle(id),
  stage text NOT NULL CHECK (stage IN ('potential', 'performance', 'unit')),
  company_id uuid REFERENCES public.company(id),
  messages jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(messages) = 'array'),
  started_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT performance_gradeh_conversation_unit_ck CHECK ((stage = 'unit') = (company_id IS NOT NULL)),
  CONSTRAINT performance_gradeh_conversation_one UNIQUE NULLS NOT DISTINCT (tenant_id, actor_user_id, cycle_id, stage, company_id)
);--> statement-breakpoint
ALTER TABLE public.performance_gradeh_conversation ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON public.performance_gradeh_conversation FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- Whether this part's page is the signed-in leader's own: the same two functions that draw the pages answer it.
CREATE FUNCTION app.onehr_gradeh_chat_mine(wanted_cycle uuid, wanted_stage text, wanted_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(app.current_user_id() IS NOT NULL AND app.current_agent_principal() IS NULL AND CASE
    WHEN wanted_stage IN ('potential', 'performance') AND wanted_company IS NULL THEN app.onehr_gradeh_hod_review(wanted_cycle) IS NOT NULL
    WHEN wanted_stage = 'unit' AND wanted_company IS NOT NULL THEN app.onehr_gradeh_bu_review(wanted_cycle, wanted_company) IS NOT NULL
    ELSE false END, false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_chat_mine(uuid, text, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
-- One question and its answer, with the card the answer carried. False when the page is not theirs.
CREATE FUNCTION app.onehr_gradeh_chat_save(wanted_cycle uuid, wanted_stage text, wanted_company uuid, question text, answer text, card jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE at_now text := to_jsonb(clock_timestamp())#>>'{}'; turn jsonb;
BEGIN
  IF btrim(COALESCE(question, '')) = '' OR btrim(COALESCE(answer, '')) = '' OR app.onehr_gradeh_chat_mine(wanted_cycle, wanted_stage, wanted_company) IS NOT TRUE
    THEN RETURN false; END IF;
  turn := jsonb_build_array(jsonb_build_object('role', 'user', 'text', left(btrim(question), 1000), 'at', at_now),
    jsonb_strip_nulls(jsonb_build_object('role', 'assistant', 'text', left(btrim(answer), 6000), 'at', at_now, 'card', card)));
  INSERT INTO public.performance_gradeh_conversation AS c (tenant_id, actor_user_id, cycle_id, stage, company_id, messages)
  VALUES (app.current_tenant_id(), app.current_user_id(), wanted_cycle, wanted_stage, wanted_company, turn)
  ON CONFLICT ON CONSTRAINT performance_gradeh_conversation_one DO UPDATE SET messages = c.messages || excluded.messages, last_at = now();
  RETURN true;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_chat_save(uuid, text, uuid, text, text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_chat_save(uuid, text, uuid, text, text, jsonb) TO ai_hr_app;--> statement-breakpoint
-- The leader's own thread on reopening: its last 20 rows, oldest first.
CREATE FUNCTION app.onehr_gradeh_chat(wanted_cycle uuid, wanted_stage text, wanted_company uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE((SELECT jsonb_agg(m.value ORDER BY m.ordinality) FROM public.performance_gradeh_conversation c
      CROSS JOIN LATERAL jsonb_array_elements(c.messages) WITH ORDINALITY m
    WHERE c.tenant_id = app.current_tenant_id() AND c.actor_user_id = app.current_user_id() AND c.cycle_id = wanted_cycle AND c.stage = wanted_stage
      AND c.company_id IS NOT DISTINCT FROM wanted_company AND m.ordinality > jsonb_array_length(c.messages) - 20), '[]'::jsonb)
  WHERE app.onehr_gradeh_chat_mine(wanted_cycle, wanted_stage, wanted_company)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_chat(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_chat(uuid, text, uuid) TO ai_hr_app;--> statement-breakpoint
-- The super admin's reader of a person's conversations (20011, 20031) again, with these threads added on the person's side as a leader,
-- headed by the unit's name for a BU CEO. Who may read and the log row each opening writes are unchanged.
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
 UNION ALL
 SELECT g.cycle_id,'lead','gradeh-'||g.stage,co.legal_name::text,g.messages
 FROM logins l JOIN public.performance_gradeh_conversation g ON g.actor_user_id=l.id AND g.tenant_id=l.tenant_id
 LEFT JOIN public.company co ON co.id=g.company_id AND co.tenant_id=g.tenant_id
 WHERE jsonb_array_length(g.messages)>0
$$;
