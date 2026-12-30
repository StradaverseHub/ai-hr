-- One person's AI conversations, for the super administrator: which cycles hold any, and one cycle's words.
-- The conversations stay where they are kept (performance_assessment_conversation, performance_calibration_conversation)
-- and their row rules stay as they are: each is still read directly by the login that wrote it and by nobody else.
-- Both readers below answer the tenant-wide super administrator only (app.onehr_ye_super); anyone else gets no rows.
--
-- Rollback: drop the three functions.
--
-- Every thread the person wrote in, whichever employment they held. "own" is what they said about themselves, and what
-- they said while giving a colleague 360 feedback (its colleague is never named); "lead" is what they said as a leader.
CREATE FUNCTION app.onehr_person_conversation_threads(wanted_employment uuid)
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
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_person_conversation_threads(uuid) FROM PUBLIC;
--> statement-breakpoint
-- The list: counts only, never a word of a conversation, so reading it writes nothing.
CREATE FUNCTION app.onehr_person_conversations(wanted_employment uuid)
RETURNS TABLE(cycle_id uuid,cycle_name text,own_messages integer,own_theirs integer,lead_messages integer,lead_theirs integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT c.id,c.name,count(*) FILTER(WHERE t.side='own')::int,count(*) FILTER(WHERE t.side='own' AND m.value->>'role'='user')::int,
  count(*) FILTER(WHERE t.side='lead')::int,count(*) FILTER(WHERE t.side='lead' AND m.value->>'role'='user')::int
 FROM app.onehr_person_conversation_threads(wanted_employment) t CROSS JOIN LATERAL jsonb_array_elements(t.messages) m
 JOIN public.review_cycle c ON c.id=t.cycle_id AND c.tenant_id=app.current_tenant_id()
 GROUP BY c.id,c.name,c.period_end ORDER BY c.period_end DESC,c.id DESC
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_person_conversations(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_person_conversations(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The open: the log row is written first and in the same transaction, so words that could not be logged are not returned.
-- Only what the page shows leaves: the kept instructions and working state beside a message stay behind.
CREATE FUNCTION app.onehr_open_person_conversation(wanted_employment uuid,wanted_cycle uuid)
RETURNS TABLE(side text,part text,about text,said jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF app.onehr_ye_super() IS NOT TRUE THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM app.onehr_person_conversation_threads(wanted_employment) t WHERE t.cycle_id=wanted_cycle) THEN RETURN; END IF;
 -- The person is named in the payload, not as the row's subject: a subject may read rows about themselves.
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(app.current_tenant_id(),'onehr',wanted_employment,'onehr.conversation-read','user',app.current_user_id(),
  jsonb_build_object('employmentId',wanted_employment,'cycleId',wanted_cycle));
 RETURN QUERY SELECT t.side,t.part,t.about,
  (SELECT jsonb_agg(jsonb_build_object('role',m.value->>'role','text',m.value->>'text','at',m.value->>'at','drafted',m.value->>'kind'='draft') ORDER BY m.ordinality)
   FROM jsonb_array_elements(t.messages) WITH ORDINALITY m)
 FROM app.onehr_person_conversation_threads(wanted_employment) t WHERE t.cycle_id=wanted_cycle;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_open_person_conversation(uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_open_person_conversation(uuid,uuid) TO ai_hr_app;
