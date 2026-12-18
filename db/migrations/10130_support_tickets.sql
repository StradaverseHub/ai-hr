-- Board 773bab8f (Support Tickets, stage 1: the ticket loop). Number 10130 allocated by the release coordinator on
-- 18 December 2026 (journal index 13530, timestamp 1795495010130; first allocated 10110, renumbered
-- because 10120 was applied first). Owner decision of 17 December 2026 (plan revision 2):
-- each customer's own HR administrators answer their own users' tickets inside the customer's HR screens. There is no
-- operator desk and no operator read of ticket content or attachments; the module row (support_tickets) comes from the
-- catalogue seed (packs/catalog.ts), never from this migration, and a tenant without a tenant_module row has it off.
--
-- Six new tenant tables, nothing existing changes:
--  - support_ticket: one ticket under one Ticket ID (TKT-YYYY-NNNNNN, per tenant and Malaysian year, allocated in the
--    submitting transaction from support_ticket_counter under its row lock). A draft has no number and is its writer's
--    alone. After submit the original subject, description, company, category, module, page, writer and affected
--    employee never change (app.support_ticket_guard), and the status follows the stage 1 machine.
--  - support_ticket_message: replies (writer and desk) and internal notes (desk only). Append-only.
--  - support_ticket_attachment: the files of the original submission, a reply or a note. Append-only; allow-listed by
--    content (PNG, JPEG, PDF, XLSX, DOCX, CSV), 10 MB a file, 5 a message.
--  - support_ticket_event: the history (submit, assign, priority, status, reply, note, resolve, confirm, reopen, close,
--    copy to Feedback). Append-only; desk-only rows are never readable by the writer.
--  - support_ticket_upload: a writer's or answerer's staged file before it is sent (one file per request, so five
--    10 MB files never ride one request); private to its uploader, removable, cleared by the review sweep.
--  - support_ticket_counter: owner only, no application grant, written only by the guard trigger.
-- Who reads what (once-per-statement answers, ADR 0181; no policy calls a function with a column of the row):
--  - the writer: their own tickets (drafts included), replies, non-note files and the history rows marked 'all';
--  - the desk: every submitted ticket, message, file and history row of a company in app.admin_company_ids() (7360),
--    under app.principal_snapshot_current() (0576), exactly as leave_approval_cc_delivery (8970) reads.
-- Internal notes (and their files and history rows) are desk-only in the read rule itself. The application role has no
-- UPDATE or DELETE on messages, files or history, and no DELETE on a submitted ticket.
CREATE TABLE public.support_ticket (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 ticket_no text CHECK (ticket_no ~ '^TKT-[0-9]{4}-[0-9]{6,}$'),
 company_id uuid NOT NULL REFERENCES public.company(id),
 reporter_user_id uuid NOT NULL,
 reporter_employment_id uuid,
 affected_employment_id uuid,
 category text NOT NULL CHECK (category IN ('system_error','function_not_working','access_permission','payroll','attendance',
  'leave','employee_personnel','data_information','how_to','enhancement','other')),
 priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','critical')),
 priority_rank smallint GENERATED ALWAYS AS (CASE priority WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'normal' THEN 2 ELSE 1 END) STORED,
 module_code text NOT NULL CHECK (module_code ~ '^[a-z][a-z0-9_]{0,39}$'),
 page text CHECK (char_length(page) BETWEEN 1 AND 200),
 subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 200),
 description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 10000),
 status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','new','open','assigned','in_progress','pending_user',
  'pending_development','resolved','closed','reopened')),
 assignee_user_id uuid,
 assigned_team text CHECK (char_length(assigned_team) BETWEEN 1 AND 120),
 root_cause text CHECK (char_length(root_cause) BETWEEN 1 AND 4000),
 corrective_action text CHECK (char_length(corrective_action) BETWEEN 1 AND 4000),
 resolution_summary text CHECK (char_length(resolution_summary) BETWEEN 1 AND 4000),
 resolved_at timestamptz,
 resolved_by uuid,
 closed_at timestamptz,
 closed_by uuid,
 close_reason text CHECK (close_reason IN ('confirmed','desk','auto')),
 reopen_count integer NOT NULL DEFAULT 0 CHECK (reopen_count >= 0),
 feedback_request_id uuid REFERENCES public.feedback_request(id),
 submitted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT support_ticket_identity_uq UNIQUE (id, tenant_id, company_id, reporter_user_id),
 CONSTRAINT support_ticket_writer_uq UNIQUE (id, tenant_id, reporter_user_id),
 CONSTRAINT support_ticket_no_uq UNIQUE (tenant_id, ticket_no),
 -- ADR-0174: the company is one of the ticket's own tenant's companies (same delete action as the single key).
 CONSTRAINT support_ticket_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company(id, tenant_id),
 CONSTRAINT support_ticket_reporter_fk FOREIGN KEY (reporter_user_id, tenant_id) REFERENCES public.app_user(id, tenant_id),
 CONSTRAINT support_ticket_reporter_employment_fk FOREIGN KEY (reporter_employment_id, tenant_id) REFERENCES public.employment(id, tenant_id),
 CONSTRAINT support_ticket_affected_employment_fk FOREIGN KEY (affected_employment_id, tenant_id) REFERENCES public.employment(id, tenant_id),
 CONSTRAINT support_ticket_assignee_fk FOREIGN KEY (assignee_user_id, tenant_id) REFERENCES public.app_user(id, tenant_id),
 CONSTRAINT support_ticket_resolved_by_fk FOREIGN KEY (resolved_by, tenant_id) REFERENCES public.app_user(id, tenant_id),
 CONSTRAINT support_ticket_closed_by_fk FOREIGN KEY (closed_by, tenant_id) REFERENCES public.app_user(id, tenant_id),
 CONSTRAINT support_ticket_draft_shape CHECK ((status = 'draft') = (ticket_no IS NULL) AND (status = 'draft') = (submitted_at IS NULL)),
 CONSTRAINT support_ticket_resolved_shape CHECK (status <> 'resolved' OR (resolution_summary IS NOT NULL AND resolved_at IS NOT NULL)),
 CONSTRAINT support_ticket_closed_shape CHECK ((status = 'closed') = (closed_at IS NOT NULL) AND (status = 'closed') = (close_reason IS NOT NULL)),
 CONSTRAINT support_ticket_assigned_shape CHECK (status <> 'assigned' OR assignee_user_id IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX support_ticket_writer_list ON public.support_ticket (tenant_id, reporter_user_id, updated_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX support_ticket_desk_list ON public.support_ticket (tenant_id, company_id, updated_at DESC, id DESC) WHERE status <> 'draft';
--> statement-breakpoint
CREATE INDEX support_ticket_resolved_due ON public.support_ticket (resolved_at, id) WHERE status = 'resolved';
--> statement-breakpoint
CREATE TABLE public.support_ticket_counter (
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 year integer NOT NULL CHECK (year BETWEEN 2000 AND 9999),
 last_no bigint NOT NULL CHECK (last_no > 0),
 PRIMARY KEY (tenant_id, year)
);
--> statement-breakpoint
CREATE TABLE public.support_ticket_message (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 ticket_id uuid NOT NULL,
 company_id uuid NOT NULL,
 reporter_user_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('reply','internal_note')),
 author_user_id uuid NOT NULL,
 body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 10000),
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT support_ticket_message_identity_uq UNIQUE (id, ticket_id, kind),
 CONSTRAINT support_ticket_message_ticket_fk FOREIGN KEY (ticket_id, tenant_id, company_id, reporter_user_id)
  REFERENCES public.support_ticket(id, tenant_id, company_id, reporter_user_id),
 CONSTRAINT support_ticket_message_author_fk FOREIGN KEY (author_user_id, tenant_id) REFERENCES public.app_user(id, tenant_id)
);
--> statement-breakpoint
CREATE INDEX support_ticket_message_thread ON public.support_ticket_message (ticket_id, created_at, id);
--> statement-breakpoint
CREATE TABLE public.support_ticket_attachment (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 ticket_id uuid NOT NULL,
 company_id uuid NOT NULL,
 reporter_user_id uuid NOT NULL,
 message_id uuid,
 message_kind text NOT NULL CHECK (message_kind IN ('submission','reply','internal_note')),
 file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200 AND file_name !~ '[/\\[:cntrl:]]'),
 content_type text NOT NULL CHECK (content_type IN ('image/png','image/jpeg','application/pdf','text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
 size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
 content bytea NOT NULL,
 sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
 uploaded_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT support_ticket_attachment_size CHECK (octet_length(content) = size_bytes),
 -- The application sniffs every file (lib/support-tickets/files.ts); the same signatures are checked here so a row can
 -- never claim a type its bytes do not have.
 CONSTRAINT support_ticket_attachment_signature CHECK (
  (content_type = 'image/png' AND substring(content FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea)
  OR (content_type = 'image/jpeg' AND substring(content FROM 1 FOR 3) = '\xffd8ff'::bytea)
  OR (content_type = 'application/pdf' AND substring(content FROM 1 FOR 5) = '\x255044462d'::bytea)
  OR (content_type IN ('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document')
   AND substring(content FROM 1 FOR 4) = '\x504b0304'::bytea)
  OR (content_type = 'text/csv' AND position('\x00'::bytea IN content) = 0)),
 CONSTRAINT support_ticket_attachment_message_shape CHECK ((message_kind = 'submission') = (message_id IS NULL)),
 CONSTRAINT support_ticket_attachment_ticket_fk FOREIGN KEY (ticket_id, tenant_id, company_id, reporter_user_id)
  REFERENCES public.support_ticket(id, tenant_id, company_id, reporter_user_id),
 CONSTRAINT support_ticket_attachment_message_fk FOREIGN KEY (message_id, ticket_id, message_kind)
  REFERENCES public.support_ticket_message(id, ticket_id, kind),
 CONSTRAINT support_ticket_attachment_uploader_fk FOREIGN KEY (uploaded_by, tenant_id) REFERENCES public.app_user(id, tenant_id)
);
--> statement-breakpoint
CREATE INDEX support_ticket_attachment_ticket ON public.support_ticket_attachment (ticket_id, message_id);
--> statement-breakpoint
CREATE TABLE public.support_ticket_event (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 ticket_id uuid NOT NULL,
 company_id uuid NOT NULL,
 reporter_user_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('submitted','assigned','priority_changed','status_changed','replied','note_added',
  'resolved','confirmed','reopened','closed','auto_closed','copied_to_feedback')),
 visibility text NOT NULL CHECK (visibility IN ('all','desk')),
 actor_user_id uuid,
 from_status text,
 to_status text,
 detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object' AND octet_length(detail::text) <= 2000),
 -- The statement's clock, not the transaction's: one command writes several history rows, and they read in that order.
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT support_ticket_event_actor_shape CHECK (actor_user_id IS NOT NULL OR kind = 'auto_closed'),
 CONSTRAINT support_ticket_event_ticket_fk FOREIGN KEY (ticket_id, tenant_id, company_id, reporter_user_id)
  REFERENCES public.support_ticket(id, tenant_id, company_id, reporter_user_id),
 CONSTRAINT support_ticket_event_actor_fk FOREIGN KEY (actor_user_id, tenant_id) REFERENCES public.app_user(id, tenant_id)
);
--> statement-breakpoint
CREATE INDEX support_ticket_event_history ON public.support_ticket_event (ticket_id, created_at, id);
--> statement-breakpoint
CREATE TABLE public.support_ticket_upload (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 uploader_user_id uuid NOT NULL,
 -- A draft keeps its staged files; deleting the draft deletes them.
 ticket_id uuid,
 file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200 AND file_name !~ '[/\\[:cntrl:]]'),
 content_type text NOT NULL CHECK (content_type IN ('image/png','image/jpeg','application/pdf','text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
 size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
 content bytea NOT NULL,
 sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT support_ticket_upload_size CHECK (octet_length(content) = size_bytes),
 CONSTRAINT support_ticket_upload_signature CHECK (
  (content_type = 'image/png' AND substring(content FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea)
  OR (content_type = 'image/jpeg' AND substring(content FROM 1 FOR 3) = '\xffd8ff'::bytea)
  OR (content_type = 'application/pdf' AND substring(content FROM 1 FOR 5) = '\x255044462d'::bytea)
  OR (content_type IN ('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document')
   AND substring(content FROM 1 FOR 4) = '\x504b0304'::bytea)
  OR (content_type = 'text/csv' AND position('\x00'::bytea IN content) = 0)),
 CONSTRAINT support_ticket_upload_uploader_fk FOREIGN KEY (uploader_user_id, tenant_id) REFERENCES public.app_user(id, tenant_id),
 CONSTRAINT support_ticket_upload_draft_fk FOREIGN KEY (ticket_id, tenant_id, uploader_user_id)
  REFERENCES public.support_ticket(id, tenant_id, reporter_user_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX support_ticket_upload_owner ON public.support_ticket_upload (tenant_id, uploader_user_id, created_at);
--> statement-breakpoint
CREATE INDEX support_ticket_upload_draft ON public.support_ticket_upload (ticket_id) WHERE ticket_id IS NOT NULL;
--> statement-breakpoint
-- The ticket's own rules, for every writer (the application role and the owner alike): the Ticket ID is allocated here,
-- in the submitting transaction, under the counter row's lock; a submitted ticket's original content never changes; a
-- ticket never returns to draft; and the status follows the stage 1 machine. A writer's two own moves (answering a
-- Pending User Response, confirming a Resolved ticket) change the status only, never the desk's fields.
CREATE FUNCTION app.support_ticket_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_year integer; v_no bigint;
BEGIN
 IF TG_OP = 'INSERT' THEN
  IF NEW.status NOT IN ('draft','new') THEN
   RAISE EXCEPTION 'A support ticket starts as a draft or a new ticket' USING ERRCODE = '23514';
  END IF;
  NEW.ticket_no := NULL; NEW.submitted_at := NULL; NEW.reopen_count := 0; NEW.created_at := now(); NEW.updated_at := now();
  NEW.resolved_at := NULL; NEW.resolved_by := NULL; NEW.closed_at := NULL; NEW.closed_by := NULL; NEW.close_reason := NULL;
 ELSE
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
   OR NEW.reporter_user_id IS DISTINCT FROM OLD.reporter_user_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
   RAISE EXCEPTION 'A support ticket keeps its identity and its writer' USING ERRCODE = '42501';
  END IF;
  IF OLD.status <> 'draft' THEN
   IF (NEW.ticket_no, NEW.submitted_at, NEW.company_id, NEW.reporter_employment_id, NEW.affected_employment_id, NEW.category,
       NEW.module_code, NEW.page, NEW.subject, NEW.description)
    IS DISTINCT FROM (OLD.ticket_no, OLD.submitted_at, OLD.company_id, OLD.reporter_employment_id, OLD.affected_employment_id,
       OLD.category, OLD.module_code, OLD.page, OLD.subject, OLD.description) THEN
    RAISE EXCEPTION 'A submitted support ticket keeps its original content' USING ERRCODE = '42501';
   END IF;
   IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
     (OLD.status IN ('new','open','assigned','in_progress','pending_user','pending_development','reopened')
      AND NEW.status IN ('open','assigned','in_progress','pending_user','pending_development','resolved'))
     OR (OLD.status = 'resolved' AND NEW.status IN ('closed','reopened'))
     OR (OLD.status = 'closed' AND NEW.status = 'reopened')) THEN
    RAISE EXCEPTION 'A support ticket cannot move from % to %', OLD.status, NEW.status USING ERRCODE = '23514';
   END IF;
   IF (OLD.status = 'resolved' AND NEW.status IN ('closed','reopened')) OR (OLD.status = 'pending_user' AND NEW.status = 'open') THEN
    IF (NEW.priority, NEW.assignee_user_id, NEW.assigned_team, NEW.root_cause, NEW.corrective_action, NEW.resolution_summary,
        NEW.resolved_at, NEW.resolved_by, NEW.feedback_request_id)
     IS DISTINCT FROM (OLD.priority, OLD.assignee_user_id, OLD.assigned_team, OLD.root_cause, OLD.corrective_action,
        OLD.resolution_summary, OLD.resolved_at, OLD.resolved_by, OLD.feedback_request_id) THEN
     RAISE EXCEPTION 'This status change cannot also change the ticket' USING ERRCODE = '42501';
    END IF;
   END IF;
  ELSIF NEW.status NOT IN ('draft','new') THEN
   RAISE EXCEPTION 'A draft is submitted as a new ticket' USING ERRCODE = '23514';
  ELSE
   NEW.ticket_no := NULL; NEW.submitted_at := NULL;
  END IF;
  -- The clock and counters are the database's: Resolved and Closed take the transaction's time, leaving Closed clears
  -- the close, and each move into Reopened counts once.
  IF NEW.status = 'resolved' AND OLD.status <> 'resolved' THEN NEW.resolved_at := now(); END IF;
  IF NEW.status = 'closed' AND OLD.status <> 'closed' THEN NEW.closed_at := now(); END IF;
  IF NEW.status <> 'closed' THEN NEW.closed_at := NULL; NEW.closed_by := NULL; NEW.close_reason := NULL; END IF;
  NEW.reopen_count := OLD.reopen_count + CASE WHEN NEW.status = 'reopened' AND OLD.status <> 'reopened' THEN 1 ELSE 0 END;
  NEW.updated_at := now();
 END IF;
 IF NEW.status <> 'draft' AND (TG_OP = 'INSERT' OR OLD.status = 'draft') THEN
  NEW.submitted_at := now();
  NEW.updated_at := now();
  v_year := extract(year FROM (NEW.submitted_at AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer;
  INSERT INTO public.support_ticket_counter AS c (tenant_id, year, last_no) VALUES (NEW.tenant_id, v_year, 1)
   ON CONFLICT (tenant_id, year) DO UPDATE SET last_no = c.last_no + 1
   RETURNING c.last_no INTO v_no;
  NEW.ticket_no := 'TKT-' || v_year::text || '-' || CASE WHEN v_no < 1000000 THEN lpad(v_no::text, 6, '0') ELSE v_no::text END;
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.support_ticket_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER support_ticket_guard BEFORE INSERT OR UPDATE ON public.support_ticket
 FOR EACH ROW EXECUTE FUNCTION app.support_ticket_guard();
--> statement-breakpoint
-- A reply moves the ticket's Last Updated (an internal note does not: the writer would see the desk's private activity).
CREATE FUNCTION app.support_ticket_message_touch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
 IF NEW.kind = 'reply' THEN
  UPDATE public.support_ticket SET updated_at = now() WHERE id = NEW.ticket_id AND tenant_id = NEW.tenant_id;
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.support_ticket_message_touch() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER support_ticket_message_touch AFTER INSERT ON public.support_ticket_message
 FOR EACH ROW EXECUTE FUNCTION app.support_ticket_message_touch();
--> statement-breakpoint
-- Five files a message (the original submission counts as one message), under the ticket's transaction lock.
CREATE FUNCTION app.support_ticket_attachment_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('support-ticket-files:' || NEW.ticket_id::text, 0));
 IF (SELECT count(*) FROM public.support_ticket_attachment a
     WHERE a.ticket_id = NEW.ticket_id AND a.message_id IS NOT DISTINCT FROM NEW.message_id) >= 5 THEN
  RAISE EXCEPTION 'A support ticket message carries at most five files' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.support_ticket_attachment_limit() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER support_ticket_attachment_limit BEFORE INSERT ON public.support_ticket_attachment
 FOR EACH ROW EXECUTE FUNCTION app.support_ticket_attachment_limit();
--> statement-breakpoint
-- The company delete panel's in-use answer (core/company-refs.ts): a company with any ticket, drafts included, is kept.
CREATE FUNCTION app.support_ticket_company_in_use(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.tenant_id = app.current_tenant_id() AND t.company_id = p_company)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.support_ticket_company_in_use(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.support_ticket_company_in_use(uuid) TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.support_ticket ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.support_ticket_counter ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.support_ticket_message ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.support_ticket_attachment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.support_ticket_event ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.support_ticket_upload ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The counter is the owner's alone: only the guard trigger (a definer) reads or moves it.
REVOKE ALL ON public.support_ticket_counter FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.support_ticket TO ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.support_ticket_message, public.support_ticket_attachment, public.support_ticket_event TO ai_hr_app;
--> statement-breakpoint
-- deploy/bootstrap-db.sql gives every new table SELECT, INSERT, UPDATE, DELETE for ai_hr_app by default privilege, so
-- the append-only grant above is only true once the rest is taken away explicitly (the 0313/0722 recipe).
REVOKE UPDATE, DELETE, TRUNCATE ON public.support_ticket_message, public.support_ticket_attachment, public.support_ticket_event FROM ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.support_ticket_upload TO ai_hr_app;
--> statement-breakpoint
-- The writer reads their own tickets (drafts included); the desk reads the submitted tickets of its companies.
CREATE POLICY support_ticket_read ON public.support_ticket FOR SELECT
 USING (tenant_id = app.current_tenant_id() AND (reporter_user_id = (SELECT app.current_user_id())
  OR (status <> 'draft' AND (SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
-- A writer files only under a company they may scope to (an administered company, a company of one of their grants, or a
-- company they work at) and names only an employee they can already see.
CREATE POLICY support_ticket_insert ON public.support_ticket FOR INSERT
 WITH CHECK (tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id())
  AND status IN ('draft','new') AND (SELECT app.principal_snapshot_current())
  AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[])
   OR company_id IN (SELECT g.company_id FROM app.current_grants() g WHERE g.company_id IS NOT NULL)
   OR company_id IN (SELECT e.company_id FROM public.employment e JOIN public.app_user u ON u.tenant_id = e.tenant_id AND u.person_id = e.person_id
    WHERE u.id = (SELECT app.current_user_id()) AND e.terminated_on IS NULL))
  AND (affected_employment_id IS NULL OR EXISTS (SELECT 1 FROM public.employment v WHERE v.id = support_ticket.affected_employment_id)));
--> statement-breakpoint
CREATE POLICY support_ticket_draft_update ON public.support_ticket FOR UPDATE
 USING (tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id()) AND status = 'draft')
 WITH CHECK (tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id())
  AND status IN ('draft','new') AND (SELECT app.principal_snapshot_current())
  AND (company_id = ANY ((SELECT app.admin_company_ids())::uuid[])
   OR company_id IN (SELECT g.company_id FROM app.current_grants() g WHERE g.company_id IS NOT NULL)
   OR company_id IN (SELECT e.company_id FROM public.employment e JOIN public.app_user u ON u.tenant_id = e.tenant_id AND u.person_id = e.person_id
    WHERE u.id = (SELECT app.current_user_id()) AND e.terminated_on IS NULL))
  AND (affected_employment_id IS NULL OR EXISTS (SELECT 1 FROM public.employment v WHERE v.id = support_ticket.affected_employment_id)));
--> statement-breakpoint
-- The writer's own two moves: answer a Pending User Response (back to Open), or confirm a Resolved ticket (Closed or Reopened).
CREATE POLICY support_ticket_writer_answer ON public.support_ticket FOR UPDATE
 USING (tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id()) AND status IN ('pending_user','resolved'))
 WITH CHECK (tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id())
  AND status IN ('open','closed','reopened')
  AND (status <> 'closed' OR (close_reason = 'confirmed' AND closed_by = (SELECT app.current_user_id()))));
--> statement-breakpoint
CREATE POLICY support_ticket_desk_update ON public.support_ticket FOR UPDATE
 USING (tenant_id = app.current_tenant_id() AND status <> 'draft' AND (SELECT app.principal_snapshot_current())
  AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))
 WITH CHECK (tenant_id = app.current_tenant_id() AND status <> 'draft' AND (SELECT app.principal_snapshot_current())
  AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY support_ticket_draft_delete ON public.support_ticket FOR DELETE
 USING (tenant_id = app.current_tenant_id() AND reporter_user_id = (SELECT app.current_user_id()) AND status = 'draft');
--> statement-breakpoint
-- Replies are read by the writer and the desk; internal notes by the desk only.
CREATE POLICY support_ticket_message_read ON public.support_ticket_message FOR SELECT
 USING (tenant_id = app.current_tenant_id() AND ((kind = 'reply' AND reporter_user_id = (SELECT app.current_user_id()))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY support_ticket_message_insert ON public.support_ticket_message FOR INSERT
 WITH CHECK (tenant_id = app.current_tenant_id() AND author_user_id = (SELECT app.current_user_id()) AND (
  (kind = 'reply' AND reporter_user_id = (SELECT app.current_user_id()) AND EXISTS (SELECT 1 FROM public.support_ticket t
   WHERE t.id = support_ticket_message.ticket_id AND t.status NOT IN ('draft','closed')))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])
   AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_message.ticket_id AND t.status <> 'draft'))));
--> statement-breakpoint
CREATE POLICY support_ticket_attachment_read ON public.support_ticket_attachment FOR SELECT
 USING (tenant_id = app.current_tenant_id() AND ((message_kind <> 'internal_note' AND reporter_user_id = (SELECT app.current_user_id()))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY support_ticket_attachment_insert ON public.support_ticket_attachment FOR INSERT
 WITH CHECK (tenant_id = app.current_tenant_id() AND uploaded_by = (SELECT app.current_user_id())
  AND (message_id IS NULL OR EXISTS (SELECT 1 FROM public.support_ticket_message m
   WHERE m.id = support_ticket_attachment.message_id AND m.author_user_id = (SELECT app.current_user_id())))
  AND ((reporter_user_id = (SELECT app.current_user_id()) AND message_kind IN ('submission','reply')
    AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_attachment.ticket_id AND t.status NOT IN ('draft','closed')))
   OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[])
    AND message_kind IN ('reply','internal_note')
    AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_attachment.ticket_id AND t.status <> 'draft'))));
--> statement-breakpoint
CREATE POLICY support_ticket_event_read ON public.support_ticket_event FOR SELECT
 USING (tenant_id = app.current_tenant_id() AND ((visibility = 'all' AND reporter_user_id = (SELECT app.current_user_id()))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY support_ticket_event_insert ON public.support_ticket_event FOR INSERT
 WITH CHECK (tenant_id = app.current_tenant_id() AND actor_user_id = (SELECT app.current_user_id()) AND (
  (reporter_user_id = (SELECT app.current_user_id()) AND visibility = 'all' AND kind IN ('submitted','replied','status_changed','confirmed','reopened','closed'))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY support_ticket_upload_own ON public.support_ticket_upload FOR ALL
 USING (tenant_id = app.current_tenant_id() AND uploader_user_id = (SELECT app.current_user_id()))
 WITH CHECK (tenant_id = app.current_tenant_id() AND uploader_user_id = (SELECT app.current_user_id()));
