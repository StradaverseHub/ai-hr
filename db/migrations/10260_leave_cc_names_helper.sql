-- The leave copy (CC) email names the AI helper that acted, instead of 'System'
-- (docs/adr/2026-12-14-ai-native-rebuild.md, "Phase 0 follow-ups", owner approval of 20 December 2026).
-- Body only: the 8970 trigger function with one more source for the actor's name. A person is still named first. Same
-- signature, owner, SECURITY DEFINER and search_path; CREATE OR REPLACE keeps the 8970 revokes and its trigger.
-- No table, data, policy or grant. Emails already queued keep their text.
DO $source_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.leave_approval_cc_enqueue()'::regprocedure) IS DISTINCT FROM '4550ca4185a6400e3b2264d31fa5e1491539b9aa9f7611cc4ea50301226e41aa' THEN
  RAISE EXCEPTION 'app.leave_approval_cc_enqueue is not the 8970 body'; END IF;
END;
$source_guard$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.leave_approval_cc_enqueue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.leave_request; request_id uuid; action text; level_no integer; actor_name text; applicant_name text;
 helper_name text; type_name text; company uuid; message jsonb;
BEGIN
 IF NEW.aggregate_type = 'leave-request' AND NEW.event_type IN ('leave-request.step.approved','leave-request.approved',
    'leave-request.rejected','leave-request.self-cancelled','leave-request.admin-cancelled') THEN
  request_id := NEW.aggregate_id;
 ELSIF NEW.aggregate_type = 'leave-cancellation-request' AND NEW.event_type = 'leave-cancellation.approved' THEN
  IF coalesce(NEW.payload->>'leaveRequestId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN NEW; END IF;
  request_id := (NEW.payload->>'leaveRequestId')::uuid;
 ELSE
  RETURN NEW;
 END IF;
 SELECT q.* INTO r FROM public.leave_request q WHERE q.id = request_id AND q.tenant_id = NEW.tenant_id;
 IF NOT FOUND OR jsonb_array_length(r.approval_cc) = 0 THEN RETURN NEW; END IF;
 action := CASE NEW.event_type
  WHEN 'leave-request.step.approved' THEN 'approved' WHEN 'leave-request.approved' THEN 'approved'
  WHEN 'leave-request.rejected' THEN 'rejected' WHEN 'leave-request.self-cancelled' THEN 'withdrawn'
  ELSE 'cancelled' END;
 IF NEW.event_type IN ('leave-request.step.approved','leave-request.rejected')
    AND coalesce(NEW.payload->>'step','') ~ '^[0-9]{1,2}$' THEN
  level_no := (NEW.payload->>'step')::integer + 1;
 ELSIF NEW.event_type = 'leave-request.approved' THEN
  SELECT max(s.step_index) + 1 INTO level_no FROM public.leave_approval_step s
  WHERE s.leave_request_id = r.id AND s.tenant_id = r.tenant_id AND s.status = 'approved';
 END IF;
 SELECT p.full_name INTO actor_name FROM public.app_user u JOIN public.person p ON p.id = u.person_id AND p.tenant_id = u.tenant_id
 WHERE u.id = NEW.actor_id AND u.tenant_id = NEW.tenant_id;
 -- An AI helper acting for a person has no person row. Its stamp is the database's own (9520 refuses a forged one).
 IF NEW.actor_type = 'agent' AND NEW.payload->'agentAttribution'->>'kind' = 'mandate' THEN
  helper_name := CASE NEW.payload->'agentAttribution'->>'agentKey' WHEN 'leave' THEN 'Leave helper' ELSE 'AI helper' END;
 END IF;
 SELECT p.full_name, e.company_id INTO applicant_name, company FROM public.employment e
 JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
 WHERE e.id = r.employment_id AND e.tenant_id = r.tenant_id;
 SELECT t.name INTO type_name FROM public.leave_type t WHERE t.id = r.leave_type_id AND t.tenant_id = r.tenant_id;
 IF applicant_name IS NULL OR company IS NULL OR type_name IS NULL THEN RETURN NEW; END IF;
 message := jsonb_build_object('reference', r.id, 'applicant', applicant_name, 'leaveType', type_name,
  'startDate', to_char(r.start_date, 'YYYY-MM-DD'), 'endDate', to_char(r.end_date, 'YYYY-MM-DD'), 'level', level_no,
  'action', action, 'actor', coalesce(actor_name, helper_name, 'System'),
  'occurredAt', to_char(NEW.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 INSERT INTO public.leave_approval_cc_delivery (tenant_id, leave_request_id, company_id, source_event_id, source_sequence,
  address, recipient_employment_id, recipient_user_id, message)
 SELECT r.tenant_id, r.id, company, NEW.id, NEW.sequence, lower(p.primary_email), e.id, u.id, message
 FROM (SELECT DISTINCT (x->>'employmentId')::uuid AS employment_id FROM jsonb_array_elements(r.approval_cc) x
       WHERE coalesce(x->>'employmentId','') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') frozen
 JOIN public.employment e ON e.id = frozen.employment_id AND e.tenant_id = r.tenant_id
 JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
 JOIN LATERAL (SELECT a.id FROM public.app_user a WHERE a.person_id = e.person_id AND a.tenant_id = e.tenant_id
   AND a.archived_at IS NULL ORDER BY a.created_at, a.id LIMIT 1) u ON true
 WHERE e.id <> r.employment_id AND p.primary_email IS NOT NULL AND length(p.primary_email) BETWEEN 3 AND 320
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
