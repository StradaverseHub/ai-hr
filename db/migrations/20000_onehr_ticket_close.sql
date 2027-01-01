-- OneHR's tickets on the support desk (18400's Help sends them). They stay in public.support_ticket, marked `onehr`; every other
-- ticket keeps the rules of 10130 and 10150.
--  1. An OneHR ticket closes only with what was done, the reply to the writer and who closed it. The reply is
--     resolution_summary, who closed it is closed_by; what was done is onehr_done, for the desk only.
--  2. Who sees one: the super administrator; an OneHR admin role with ticketing.read, for people in its own companies.
--     Acting on it needs ticketing.act as well. The desk capability of 10150 gives neither.
--  3. An OneHR ticket has no waiting "resolved" state: it is closed in the transaction that answers it.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE public.support_ticket
 ADD COLUMN onehr boolean NOT NULL DEFAULT false,
 ADD COLUMN onehr_done text,
 ADD CONSTRAINT support_ticket_onehr_done CHECK (onehr_done IS NULL OR (onehr AND onehr_done ~ '\S' AND char_length(onehr_done) <= 1000)),
 ADD CONSTRAINT support_ticket_onehr_closed CHECK (NOT onehr OR status <> 'closed' OR (onehr_done IS NOT NULL
  AND resolution_summary IS NOT NULL AND resolution_summary ~ '\S' AND char_length(resolution_summary) <= 1000
  AND closed_by IS NOT NULL AND close_reason IS NOT NULL AND close_reason = 'desk'));
--> statement-breakpoint
CREATE INDEX support_ticket_onehr ON public.support_ticket (tenant_id, submitted_at DESC) WHERE onehr;
--> statement-breakpoint
-- Whether the signed-in person has OneHR's ticket desk: to read (false) or to act (true, which needs both ticks).
CREATE FUNCTION app.onehr_ticket_desk(p_act boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(app.principal_snapshot_current() AND a.access IS NOT NULL AND (app.onehr_ye_super() OR (
   coalesce(a.access->'adminRole'->'items' ? 'ticketing.read',false)
   AND (NOT p_act OR coalesce(a.access->'adminRole'->'items' ? 'ticketing.act',false))
   AND EXISTS(SELECT 1 FROM app.onehr_my_scope()))),false)
 FROM (SELECT app.onehr_my_access() AS access) a;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ticket_desk(boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ticket_desk(boolean) TO ai_hr_app;
--> statement-breakpoint
-- The OneHR tickets the signed-in person may read (false) or act on (true). A role's reach is judged on where the writer
-- works now, not where the ticket was sent from; a writer with no employment is the super administrator's alone.
CREATE FUNCTION app.onehr_ticket_ids(p_act boolean) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH me AS MATERIALIZED (
  SELECT app.current_tenant_id() AS tenant_id, app.onehr_ye_super() AS super WHERE app.onehr_ticket_desk(p_act)
 ),
 reach AS MATERIALIZED (
  SELECT DISTINCT k.descendant_id AS company_id FROM me CROSS JOIN LATERAL app.access_company_closure_compute(me.tenant_id) k
  WHERE NOT me.super AND k.ancestor_id IN (SELECT app.onehr_my_scope())
 )
 SELECT coalesce(array_agg(t.id),'{}'::uuid[])
 FROM me JOIN public.support_ticket t ON t.tenant_id=me.tenant_id AND t.onehr AND t.status<>'draft'
 WHERE me.super OR (
  SELECT now_at.company_id FROM public.employment sent
   JOIN public.employment now_at ON now_at.person_id=sent.person_id AND now_at.tenant_id=sent.tenant_id AND now_at.voided_at IS NULL
  WHERE sent.id=t.reporter_employment_id AND sent.tenant_id=t.tenant_id
  ORDER BY now_at.hired_on<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date DESC, now_at.hired_on DESC, now_at.id LIMIT 1
 ) IN (SELECT company_id FROM reach);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ticket_ids(boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ticket_ids(boolean) TO ai_hr_app;
--> statement-breakpoint
-- OneHR's own rules, after support_ticket_guard (triggers run in name order).
CREATE FUNCTION app.support_ticket_onehr_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.onehr IS DISTINCT FROM OLD.onehr THEN
  RAISE EXCEPTION 'A support ticket keeps where it was sent from' USING ERRCODE='42501';
 END IF;
 IF NOT NEW.onehr THEN RETURN NEW; END IF;
 IF NEW.status='draft' THEN RAISE EXCEPTION 'An OneHR ticket is sent at once' USING ERRCODE='23514'; END IF;
 IF NEW.assignee_user_id IS NOT NULL OR NEW.assigned_team IS NOT NULL OR NEW.status='assigned' THEN
  RAISE EXCEPTION 'An OneHR ticket is not assigned' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.status='closed' AND OLD.status<>'closed' AND NEW.closed_by IS DISTINCT FROM app.current_user_id() THEN
   RAISE EXCEPTION 'An OneHR ticket is closed by the person signed in' USING ERRCODE='42501';
  END IF;
  IF OLD.status='closed' AND NEW.status='closed' AND (NEW.onehr_done,NEW.resolution_summary,NEW.closed_by,NEW.closed_at)
   IS DISTINCT FROM (OLD.onehr_done,OLD.resolution_summary,OLD.closed_by,OLD.closed_at) THEN
   RAISE EXCEPTION 'A closed OneHR ticket keeps how it was closed' USING ERRCODE='42501';
  END IF;
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.support_ticket_onehr_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER support_ticket_onehr_guard BEFORE INSERT OR UPDATE ON public.support_ticket
 FOR EACH ROW EXECUTE FUNCTION app.support_ticket_onehr_guard();
--> statement-breakpoint
CREATE FUNCTION app.support_ticket_onehr_settled() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.support_ticket t WHERE t.id=NEW.id AND t.onehr AND t.status='resolved') THEN
  RAISE EXCEPTION 'An OneHR ticket is closed when it is answered' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.support_ticket_onehr_settled() FROM PUBLIC;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER support_ticket_onehr_settled AFTER UPDATE ON public.support_ticket
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.onehr AND NEW.status='resolved')
 EXECUTE FUNCTION app.support_ticket_onehr_settled();
--> statement-breakpoint
-- The Assign to list and the desk notices are the support desk's own: neither names anyone for an OneHR ticket.
CREATE OR REPLACE FUNCTION app.support_ticket_answerer_ids(p_ticket uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT a.id FROM public.support_ticket t CROSS JOIN LATERAL app.support_ticket_answerers(t.tenant_id,t.company_id) a(id)
 WHERE t.id=p_ticket AND t.tenant_id=app.current_tenant_id() AND t.status<>'draft' AND NOT t.onehr AND app.principal_snapshot_current()
  AND t.company_id=ANY(app.support_desk_company_ids());
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.support_ticket_desk_recipients(p_event uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT a.id FROM public.domain_event ev
 JOIN public.support_ticket t ON t.id=ev.aggregate_id AND t.tenant_id=ev.tenant_id AND t.status<>'draft' AND NOT t.onehr
 CROSS JOIN LATERAL app.support_ticket_answerers(t.tenant_id,t.company_id) a(id)
 WHERE ev.id=p_event AND ev.tenant_id=app.current_tenant_id() AND ev.aggregate_type='support-ticket'
  AND ev.event_type IN ('support-ticket.submitted','support-ticket.writer-replied','support-ticket.reopened')
  AND (t.reporter_user_id=app.current_user_id()
   OR (ev.actor_type='user' AND ev.actor_id=app.current_user_id())
   OR (app.principal_snapshot_current() AND t.company_id=ANY(app.support_desk_company_ids()))
   OR app.is_group_admin());
$$;
--> statement-breakpoint
-- 10150's policies, each desk half now for tickets that are not OneHR's, with OneHR's own half beside it.
ALTER POLICY support_ticket_read ON public.support_ticket
 USING (tenant_id = app.current_tenant_id() AND (reporter_user_id = (SELECT app.current_user_id())
  OR (status <> 'draft' AND NOT onehr AND (SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]))
  OR (onehr AND id = ANY ((SELECT app.onehr_ticket_ids(false))::uuid[]))));
--> statement-breakpoint
ALTER POLICY support_ticket_desk_update ON public.support_ticket
 USING (tenant_id = app.current_tenant_id() AND status <> 'draft' AND (
  (NOT onehr AND (SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]))
  OR (onehr AND id = ANY ((SELECT app.onehr_ticket_ids(true))::uuid[]))))
 WITH CHECK (tenant_id = app.current_tenant_id() AND status <> 'draft' AND (
  (NOT onehr AND (SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]))
  OR (onehr AND id = ANY ((SELECT app.onehr_ticket_ids(true))::uuid[]))));
--> statement-breakpoint
ALTER POLICY support_ticket_message_read ON public.support_ticket_message
 USING (tenant_id = app.current_tenant_id() AND ((kind = 'reply' AND reporter_user_id = (SELECT app.current_user_id()))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])
   AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_message.ticket_id AND NOT t.onehr))
  OR ticket_id = ANY ((SELECT app.onehr_ticket_ids(false))::uuid[])));
--> statement-breakpoint
ALTER POLICY support_ticket_message_insert ON public.support_ticket_message
 WITH CHECK (tenant_id = app.current_tenant_id() AND author_user_id = (SELECT app.current_user_id()) AND (
  (kind = 'reply' AND reporter_user_id = (SELECT app.current_user_id()) AND EXISTS (SELECT 1 FROM public.support_ticket t
   WHERE t.id = support_ticket_message.ticket_id AND t.status NOT IN ('draft','closed')))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])
   AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_message.ticket_id AND t.status <> 'draft' AND NOT t.onehr))
  OR ticket_id = ANY ((SELECT app.onehr_ticket_ids(true))::uuid[])));
--> statement-breakpoint
ALTER POLICY support_ticket_attachment_read ON public.support_ticket_attachment
 USING (tenant_id = app.current_tenant_id() AND ((message_kind <> 'internal_note' AND reporter_user_id = (SELECT app.current_user_id()))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])
   AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_attachment.ticket_id AND NOT t.onehr))
  OR ticket_id = ANY ((SELECT app.onehr_ticket_ids(false))::uuid[])));
--> statement-breakpoint
ALTER POLICY support_ticket_attachment_insert ON public.support_ticket_attachment
 WITH CHECK (tenant_id = app.current_tenant_id() AND uploaded_by = (SELECT app.current_user_id())
  AND (message_id IS NULL OR EXISTS (SELECT 1 FROM public.support_ticket_message m
   WHERE m.id = support_ticket_attachment.message_id AND m.author_user_id = (SELECT app.current_user_id())))
  AND ((reporter_user_id = (SELECT app.current_user_id()) AND message_kind IN ('submission','reply')
    AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_attachment.ticket_id AND t.status NOT IN ('draft','closed')))
   OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])
    AND message_kind IN ('reply','internal_note')
    AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_attachment.ticket_id AND t.status <> 'draft' AND NOT t.onehr))
   OR (message_kind IN ('reply','internal_note') AND ticket_id = ANY ((SELECT app.onehr_ticket_ids(true))::uuid[]))));
--> statement-breakpoint
ALTER POLICY support_ticket_event_read ON public.support_ticket_event
 USING (tenant_id = app.current_tenant_id() AND ((visibility = 'all' AND reporter_user_id = (SELECT app.current_user_id()))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])
   AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_event.ticket_id AND NOT t.onehr))
  OR ticket_id = ANY ((SELECT app.onehr_ticket_ids(false))::uuid[])));
--> statement-breakpoint
ALTER POLICY support_ticket_event_insert ON public.support_ticket_event
 WITH CHECK (tenant_id = app.current_tenant_id() AND actor_user_id = (SELECT app.current_user_id()) AND (
  (reporter_user_id = (SELECT app.current_user_id()) AND visibility = 'all' AND kind IN ('submitted','replied','status_changed','confirmed','reopened','closed'))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])
   AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_event.ticket_id AND NOT t.onehr))
  OR ticket_id = ANY ((SELECT app.onehr_ticket_ids(true))::uuid[])));
