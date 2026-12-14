-- d2736b4c part 1 — CC recipients for leave approval templates (9 December 2026). Allocated 8970 (renumbered from 8810 on 14 December 2026)
-- (docs/MIGRATION-ALLOCATION.md). Modelled on the Attendance CC delivery of 0592 (as restated by 2126).
--
-- 1. leave_approval_template.cc: the template's CC SOURCES (Direct Superior and/or selected employees),
--    validated by core/leave-approval-template.ts; the CHECK bounds the shape.
-- 2. leave_request.approval_cc: the people those sources resolved to at submission, frozen like the
--    approval steps ([{source, employmentId}]: the requester's session may not read another employee's record). A later template edit never re-routes a request.
-- 3. leave_approval_cc_delivery: one row per (event, recipient), queued by an AFTER INSERT trigger on
--    domain_event when a level approves or rejects and when the request is cancelled or withdrawn. The
--    message is a fixed allowlist (employee, leave type, dates, level, action, actor, time): never the
--    reason, remarks or attachments. Only employees with a login and the leave email consent receive it,
--    rechecked immediately before sending, exactly as for Attendance CC.
-- 4. The claim / target / start / finish functions and their internal_auth wrappers (embedded HR login).
--    The standalone identity-email agent needs the installation grant step in deploy/identity-email/database.ts
--    (leaveCcGrants) before it reports the leave CC capability; until then the sweep leaves rows pending.
--
-- Columns are added with constant defaults (no table rewrite). The two CHECKs scan their table once inside
-- this migration's transaction; every existing row holds the default '[]'. Applies as the restricted owner.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_approval_template ADD COLUMN cc jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE public.leave_approval_template ADD CONSTRAINT leave_approval_template_cc_shape
 CHECK (jsonb_typeof(cc) = 'array' AND jsonb_array_length(cc) <= 20);
--> statement-breakpoint
ALTER TABLE public.leave_request ADD COLUMN approval_cc jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE public.leave_request ADD CONSTRAINT leave_request_approval_cc_shape
 CHECK (jsonb_typeof(approval_cc) = 'array' AND jsonb_array_length(approval_cc) <= 50);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
--> statement-breakpoint
CREATE TABLE public.leave_approval_cc_delivery (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 leave_request_id uuid NOT NULL REFERENCES public.leave_request(id),
 company_id uuid NOT NULL REFERENCES public.company(id),
 source_event_id uuid NOT NULL REFERENCES public.domain_event(id),
 source_sequence bigint NOT NULL,
 address text NOT NULL,
 recipient_employment_id uuid NOT NULL REFERENCES public.employment(id),
 recipient_user_id uuid NOT NULL REFERENCES public.app_user(id),
 message jsonb NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','skipped','failed','uncertain')),
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
 last_error text,
 lease_token uuid,
 lease_until timestamptz,
 started_at timestamptz,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 sent_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (source_event_id, recipient_employment_id),
 CONSTRAINT leave_approval_cc_delivery_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company(id, tenant_id),
 CHECK (address = lower(address) AND length(address) BETWEEN 3 AND 320)
);
--> statement-breakpoint
CREATE INDEX leave_approval_cc_due ON public.leave_approval_cc_delivery (tenant_id, next_attempt_at, id) WHERE status = 'pending';
--> statement-breakpoint
CREATE INDEX leave_approval_cc_request ON public.leave_approval_cc_delivery (leave_request_id);
--> statement-breakpoint
ALTER TABLE public.leave_approval_cc_delivery ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.leave_approval_cc_delivery FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT ON public.leave_approval_cc_delivery TO ai_hr_app;
--> statement-breakpoint
-- ADR 0181: the administrator's companies are read once per statement (two InitPlans), never once per row.
CREATE POLICY leave_approval_cc_admin_read ON public.leave_approval_cc_delivery FOR SELECT
 USING (tenant_id = app.current_tenant_id() AND (SELECT app.principal_snapshot_current())
  AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
-- Queue one email per frozen recipient for each decision event. Runs as the owner; reads only what the
-- fixed message needs. A recipient with no login or no email is not queued (nothing could be sent).
CREATE FUNCTION app.leave_approval_cc_enqueue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.leave_request; request_id uuid; action text; level_no integer; actor_name text; applicant_name text;
 type_name text; company uuid; message jsonb;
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
 SELECT p.full_name, e.company_id INTO applicant_name, company FROM public.employment e
 JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
 WHERE e.id = r.employment_id AND e.tenant_id = r.tenant_id;
 SELECT t.name INTO type_name FROM public.leave_type t WHERE t.id = r.leave_type_id AND t.tenant_id = r.tenant_id;
 IF applicant_name IS NULL OR company IS NULL OR type_name IS NULL THEN RETURN NEW; END IF;
 message := jsonb_build_object('reference', r.id, 'applicant', applicant_name, 'leaveType', type_name,
  'startDate', to_char(r.start_date, 'YYYY-MM-DD'), 'endDate', to_char(r.end_date, 'YYYY-MM-DD'), 'level', level_no,
  'action', action, 'actor', coalesce(actor_name, 'System'),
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
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_approval_cc_enqueue() FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER leave_approval_cc_committed_event AFTER INSERT ON public.domain_event FOR EACH ROW
 WHEN (NEW.event_type IN ('leave-request.step.approved','leave-request.approved','leave-request.rejected',
  'leave-request.self-cancelled','leave-request.admin-cancelled','leave-cancellation.approved'))
 EXECUTE FUNCTION app.leave_approval_cc_enqueue();
--> statement-breakpoint
CREATE FUNCTION app.leave_approval_cc_claim(p_token uuid, p_companies uuid[] DEFAULT NULL) RETURNS SETOF uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE admin_companies uuid[];
BEGIN
 IF NOT app.is_admin() OR p_token IS NULL THEN RAISE EXCEPTION 'Notification dispatcher required'; END IF;
 -- Read once, not once per queued row.
 admin_companies := app.admin_company_ids();
 UPDATE public.leave_approval_cc_delivery d SET status = 'uncertain', last_error = 'uncertain', lease_token = NULL,
  lease_until = NULL, updated_at = now()
 WHERE d.tenant_id = app.current_tenant_id() AND d.status = 'pending' AND d.started_at IS NOT NULL AND d.lease_until < now()
  AND d.company_id = ANY (admin_companies) AND (p_companies IS NULL OR d.company_id = ANY (p_companies));
 RETURN QUERY WITH due AS (
  SELECT d.id FROM public.leave_approval_cc_delivery d
  WHERE d.tenant_id = app.current_tenant_id() AND d.status = 'pending' AND d.started_at IS NULL AND d.attempts < 5
   AND d.next_attempt_at <= now() AND (d.lease_until IS NULL OR d.lease_until < now())
   AND d.company_id = ANY (admin_companies) AND (p_companies IS NULL OR d.company_id = ANY (p_companies))
  ORDER BY d.created_at, d.id LIMIT 50 FOR UPDATE OF d SKIP LOCKED)
 UPDATE public.leave_approval_cc_delivery d SET lease_token = p_token, lease_until = now() + interval '60 seconds', updated_at = now()
 FROM due WHERE d.id = due.id RETURNING d.id;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_approval_cc_claim(uuid, uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_approval_cc_claim(uuid, uuid[]) TO ai_hr_app;
--> statement-breakpoint
-- The complete send target, or NULL. Every eligibility fact is read again here, immediately before SMTP:
-- leave email enabled for the tenant, the recipient's own leave email consent, an active login whose
-- email still matches, an active employment in the request's company tree, a role covering that company,
-- and the recipient still frozen on the request.
CREATE FUNCTION identity_email.leave_cc_target(p_id uuid, p_token uuid, p_issuer text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE job public.leave_approval_cc_delivery; identity_user uuid; identity_subject text; locale text := 'en';
BEGIN
 SELECT d.* INTO job FROM public.leave_approval_cc_delivery d JOIN public.tenant t ON t.id = d.tenant_id AND t.status IN ('active','trial')
 WHERE d.id = p_id AND d.lease_token = p_token AND d.status = 'pending' AND d.started_at IS NULL AND d.attempts < 5 AND d.lease_until > now()
  AND EXISTS (SELECT 1 FROM public.notification_email_policy policy WHERE policy.tenant_id = d.tenant_id AND policy.category = 'leave'
   AND policy.enabled AND d.source_sequence > policy.after_sequence);
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT u.id, i.subject, pref.email_locale INTO identity_user, identity_subject, locale
 FROM public.employment e
 JOIN public.app_user u ON u.person_id = e.person_id AND u.tenant_id = e.tenant_id
 JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
 JOIN public.app_external_identity i ON i.app_user_id = u.id AND i.issuer = p_issuer AND i.revoked_at IS NULL
 JOIN public.notification_pref pref ON pref.tenant_id = e.tenant_id AND pref.recipient_employment_id = e.id
  AND pref.category = 'leave' AND pref.channel = 'email' AND pref.enabled AND pref.email_consent_user_id = u.id
  AND pref.email_after_sequence IS NOT NULL AND job.source_sequence > pref.email_after_sequence
 JOIN public.leave_request q ON q.id = job.leave_request_id AND q.tenant_id = e.tenant_id
 WHERE e.id = job.recipient_employment_id AND e.tenant_id = job.tenant_id AND u.id = job.recipient_user_id
  AND u.archived_at IS NULL AND NOT app.login_blocked(u.id) AND lower(p.primary_email) = job.address
  AND e.blacklisted_at IS NULL AND e.hired_on <= (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
  AND (LEAST(e.terminated_on, e.resignation_date, e.last_working_date) IS NULL
   OR LEAST(e.terminated_on, e.resignation_date, e.last_working_date) > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
  AND app.company_org_descendant_for_tenant(job.tenant_id, job.company_id, e.company_id)
  AND EXISTS (SELECT 1 FROM public.role_assignment ra WHERE ra.app_user_id = u.id AND ra.tenant_id = job.tenant_id
   AND ra.role::text IN ('employee','manager','hr_admin','super_admin')
   AND (ra.company_id IS NULL OR ra.company_id = job.company_id OR app.company_org_descendant_for_tenant(job.tenant_id, job.company_id, ra.company_id)))
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(q.approval_cc) frozen
   WHERE frozen->>'employmentId' = e.id::text);
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('kind', 'employee', 'userId', identity_user, 'subject', identity_subject, 'email', job.address,
  'locale', locale, 'message', job.message);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION identity_email.leave_cc_target(uuid, uuid, text) FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION identity_email.start_leave_cc(p_id uuid, p_token uuid, p_issuer text, p_target jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.leave_approval_cc_delivery WHERE id = p_id AND lease_token = p_token AND status = 'pending' FOR UPDATE;
 IF NOT FOUND OR p_target IS NULL OR p_target IS DISTINCT FROM identity_email.leave_cc_target(p_id, p_token, p_issuer) THEN RETURN false; END IF;
 UPDATE public.leave_approval_cc_delivery SET attempts = attempts + 1, started_at = clock_timestamp(), updated_at = now()
 WHERE id = p_id AND lease_token = p_token;
 RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION identity_email.start_leave_cc(uuid, uuid, text, jsonb) FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION identity_email.finish_leave_cc(p_id uuid, p_token uuid, p_outcome text, p_error text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE job public.leave_approval_cc_delivery;
BEGIN
 IF p_outcome NOT IN ('sent','retry','failed','skipped','uncertain') OR p_error IS NOT NULL AND p_error NOT IN ('relayUnavailable',
  'recipientUnavailable','recipientChanged','notEligible','smtpTemporary','smtpRejected','smtpAuthentication','smtpTls','uncertain')
 THEN RAISE EXCEPTION 'Invalid delivery outcome'; END IF;
 SELECT d.* INTO job FROM public.leave_approval_cc_delivery d WHERE d.id = p_id AND d.lease_token = p_token AND d.status = 'pending' FOR UPDATE;
 IF NOT FOUND OR (p_outcome = 'skipped' AND job.started_at IS NOT NULL) OR (p_outcome IN ('sent','retry','uncertain') AND job.started_at IS NULL)
 THEN RETURN false; END IF;
 UPDATE public.leave_approval_cc_delivery SET
  status = CASE WHEN p_outcome = 'retry' AND job.attempts < 5 THEN 'pending' WHEN p_outcome = 'retry' THEN 'failed' ELSE p_outcome END,
  last_error = p_error, sent_at = CASE WHEN p_outcome = 'sent' THEN now() END,
  next_attempt_at = now() + make_interval(secs => LEAST(3600, (60 * power(2, job.attempts))::integer)),
  started_at = CASE WHEN p_outcome = 'retry' AND job.attempts < 5 THEN NULL ELSE started_at END,
  lease_token = NULL, lease_until = NULL, updated_at = now()
 WHERE id = p_id AND lease_token = p_token;
 RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION identity_email.finish_leave_cc(uuid, uuid, text, text) FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.internal_auth_leave_cc_target(p_id uuid, p_token uuid, p_origin text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT identity_email.leave_cc_target(d.id, p_token, p_origin || '/auth/' || d.tenant_id::text)
 FROM public.leave_approval_cc_delivery d WHERE d.id = p_id $$;
--> statement-breakpoint
CREATE FUNCTION app.internal_auth_start_leave_cc(p_id uuid, p_token uuid, p_origin text, p_target jsonb) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT identity_email.start_leave_cc(d.id, p_token, p_origin || '/auth/' || d.tenant_id::text, p_target)
 FROM public.leave_approval_cc_delivery d WHERE d.id = p_id $$;
--> statement-breakpoint
CREATE FUNCTION app.internal_auth_finish_leave_cc(p_id uuid, p_token uuid, p_outcome text, p_error text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT identity_email.finish_leave_cc(p_id, p_token, p_outcome, p_error) $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.internal_auth_leave_cc_target(uuid, uuid, text), app.internal_auth_start_leave_cc(uuid, uuid, text, jsonb),
 app.internal_auth_finish_leave_cc(uuid, uuid, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.internal_auth_leave_cc_target(uuid, uuid, text), app.internal_auth_start_leave_cc(uuid, uuid, text, jsonb),
 app.internal_auth_finish_leave_cc(uuid, uuid, text, text) TO ai_hr_app;
