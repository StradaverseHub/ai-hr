-- Board 132ddc4b (Support Tickets: let each customer choose which roles answer support tickets). Number 10150 granted by
-- the release coordinator on 18 December 2026 (journal index 13550, timestamp 1795495010150). Applies after
-- 10130_support_tickets, whose read rules it changes. Applies as the restricted owner.
--
-- Stage 1 (10130) let a ticket's company's HR administrators answer it: every desk branch of the Support Tickets read
-- rules read app.admin_company_ids(). Now "Answer support tickets" is a permission like any other in Roles and User
-- Groups (support.ticket.answer, company scope), ticked or cleared per role and per company by each customer.
--
-- What changes.
--  1. The permission. access_capability row support.ticket.answer (company scope, supported, three bindings). Day-one
--     parity: the HR Administrators and System Administrators roles of every customer with configured access receive it
--     for every company (company_id NULL; a member's own role scope still narrows it), as 5773 gave Movement delete to
--     System Administrators. Future customers: app.access_install_defaults (3211) is restated with the permission in the
--     HR Administrators' default list (System Administrators receive every permission already); its predecessor body is
--     md5 checked.
--  2. The desk's companies, once per statement. app.support_desk_company_ids(): the companies of the session's tenant
--     where the signed-in person holds support.ticket.answer, exactly as app.access_allowed_for_tenant (0579, 2510,
--     5071) decides one company (an active login, configured access, the permission as this tenant's catalogue
--     publishes it, no deny override covering the company, and an allow override or a role membership plus that role's
--     grant both covering it), set-wise: the person's few grant scopes are read once and each company is tested against
--     them through one walk of the company tree (app.access_company_closure_compute, 7210), with no per-company call of
--     the permission owner. A customer whose access is not configured yet (no
--     Roles and User Groups screen exists for it) keeps stage 1's desk: an hr_admin or super_admin role assignment
--     covering the company. test/support-tickets-answer-access-db.test.ts compares it with app.access_capability_allowed for
--     every company and person.
--  3. The read rules. The eight desk branches of 10130 (read, desk update, and the desk halves of the message, file and
--     history rules) read app.support_desk_company_ids() instead of app.admin_company_ids(), still under
--     app.principal_snapshot_current() and still once per statement (an InitPlan; no function takes a column of the
--     row). The writer's branches and the insert rules' "a company you may file under" (admin_company_ids, grants,
--     employments) are unchanged: raising tickets is not affected.
--  4. Who answers a ticket. app.support_ticket_answerers(tenant, company) (owner only): the active people who hold the
--     permission for the company. Candidates are the holders of the permission anywhere in the tenant; each is then
--     decided by app.access_allowed_for_tenant itself (not configured: stage 1's admin roles). Bounded (500). Two
--     readers: app.support_ticket_answerer_ids(ticket), the Assign to list, for a caller who answers that ticket; and
--     app.support_ticket_desk_recipients(event), the desk notices' recipients, keyed by the ticket's desk notice event.
--     It answers only a party to that ticket: its writer, the event's own actor, someone who answers for the ticket's
--     company, or the complete-tenant projector (a group administrator's catch-up or the maintenance sweep, both
--     app.is_group_admin()). Any other user of the tenant gets no rows.
--
-- Not changed: the ticket guard (it names no administration scope), the tables, their grants, any other permission,
-- role, membership or override. No configuration revision is moved: the new grants add a permission nobody could hold
-- before, as 5773 did. Locks: catalogue locks for the functions; ALTER POLICY takes ACCESS EXCLUSIVE on the four Support
-- Tickets tables for a moment (they are new in 10130); the grant insert takes ROW EXCLUSIVE on access_group_grant.
DO $support_answer_predecessor$
DECLARE p pg_catalog.pg_proc%ROWTYPE;
BEGIN
 SELECT * INTO STRICT p FROM pg_catalog.pg_proc WHERE oid='app.access_install_defaults(uuid,uuid)'::regprocedure;
 IF pg_catalog.md5(p.prosrc) IS DISTINCT FROM '27cb47a872d9b406c1b370786fb1b45d'
  OR p.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname='plpgsql')
  OR NOT p.prosecdef OR p.provolatile<>'v'
  OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, pg_temp'] THEN
  RAISE EXCEPTION 'Unexpected app.access_install_defaults(uuid,uuid) predecessor' USING ERRCODE='55000';
 END IF;
 IF EXISTS(SELECT 1 FROM public.access_capability c WHERE c.id='support.ticket.answer') THEN
  RAISE EXCEPTION 'support.ticket.answer already registered' USING ERRCODE='55000';
 END IF;
END;
$support_answer_predecessor$;
--> statement-breakpoint
INSERT INTO public.access_capability(id,scope,supported,bindings) VALUES
 ('support.ticket.answer','company',true,
 '[{"owner":"app.support_desk_company_ids","operation":"read-answer"},{"owner":"app.support_ticket_answerers","operation":"assign-notify"},{"owner":"app/support/desk/page.tsx","operation":"page"}]');
--> statement-breakpoint
-- Day-one parity: the same people answer as before, for every customer whose access is configured.
INSERT INTO public.access_group_grant(tenant_id,group_id,capability_id)
 SELECT g.tenant_id,g.id,'support.ticket.answer' FROM public.access_group g
 WHERE g.legacy_key IN ('system_administrator','hr_admin') AND g.retired_at IS NULL
 ORDER BY g.tenant_id,g.id;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.access_install_defaults(t uuid,u uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE root_group uuid; hr_group uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('access-configuration:'||t::text,0));
 IF EXISTS(SELECT 1 FROM public.access_configuration s WHERE s.tenant_id=t AND s.initialized) THEN RETURN false; END IF;
 -- Bootstrap is based on real role rows and current login availability, never GUC role text.
 IF NOT app._access_bootstrap_eligible(t,u) THEN
  RETURN false;
 END IF;
 INSERT INTO public.access_configuration(tenant_id) VALUES(t) ON CONFLICT(tenant_id) DO NOTHING;
 INSERT INTO public.access_group(tenant_id,name,legacy_key,system_administrator) VALUES
  (t,'System Administrators','system_administrator',true),(t,'HR Administrators','hr_admin',false),
  (t,'Managers','manager',false),(t,'Employees','employee',false),
  (t,'Payroll Partners','payroll_partner',false),(t,'Performance and Compensation Partners','performance_comp_partner',false);
 SELECT id INTO root_group FROM public.access_group WHERE tenant_id=t AND legacy_key='system_administrator';
 SELECT id INTO hr_group FROM public.access_group WHERE tenant_id=t AND legacy_key='hr_admin';
 INSERT INTO public.access_group_grant(tenant_id,group_id,capability_id)
  SELECT t,root_group,c.id FROM public.access_capability c;
 INSERT INTO public.access_group_grant(tenant_id,group_id,capability_id)
  SELECT t,hr_group,c.id FROM public.access_capability c WHERE c.id IN ('workforce.view','workforce.maintain','profile.review','support.ticket.answer');
 -- Role-derived memberships are a live view. Existing organizational-manager authority is not copied
 -- into a manager role or a new permission row; its actual owner remains the reporting graph.
 UPDATE public.access_configuration SET initialized=true,revision=gen_random_uuid(),updated_at=now() WHERE tenant_id=t;
 PERFORM app.access_assert_administrator_for(t);
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'access-configuration',t,'access-configuration.initialized','user',u,'{"defaultsCreated":true,"legacyRolesChanged":false}'::jsonb);
 RETURN true;
END;
$$;
--> statement-breakpoint
-- The companies the signed-in person answers support tickets for (see the header, point 2). One answer per statement:
-- called as (SELECT app.support_desk_company_ids()) it is an InitPlan. No argument, so no rule can pass it a column.
CREATE FUNCTION app.support_desk_company_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH me AS MATERIALIZED (
  SELECT u.id AS user_id,u.tenant_id,
   EXISTS(SELECT 1 FROM public.access_configuration s WHERE s.tenant_id=u.tenant_id AND s.initialized) AS configured
  FROM public.app_user u
  WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
 ),
 permission AS MATERIALIZED (
  SELECT c.id FROM me CROSS JOIN LATERAL app.access_capability_effective(me.tenant_id) c
  WHERE me.configured AND c.id='support.ticket.answer' AND c.scope='company' AND c.supported AND jsonb_array_length(c.bindings)>0
 ),
 -- Configured: each way the person holds the permission, as (membership or override scope, grant scope); NULL is every company.
 allow_scope AS MATERIALIZED (
  SELECT o.company_id AS held,NULL::uuid AS granted FROM me JOIN permission p ON true
   JOIN public.access_user_override o ON o.tenant_id=me.tenant_id AND o.user_id=me.user_id AND o.capability_id=p.id
    AND o.effect='allow' AND o.retired_at IS NULL
  UNION
  SELECT m.company_id,a.company_id FROM me JOIN permission p ON true
   JOIN public.access_effective_membership m ON m.tenant_id=me.tenant_id AND m.user_id=me.user_id
   JOIN public.access_group g ON g.id=m.group_id AND g.tenant_id=m.tenant_id AND g.retired_at IS NULL
   JOIN public.access_group_grant a ON a.group_id=g.id AND a.tenant_id=g.tenant_id AND a.capability_id=p.id AND a.retired_at IS NULL
 ),
 deny_scope AS MATERIALIZED (
  SELECT DISTINCT o.company_id AS denied FROM me JOIN permission p ON true
   JOIN public.access_user_override o ON o.tenant_id=me.tenant_id AND o.user_id=me.user_id AND o.capability_id=p.id
    AND o.effect='deny' AND o.retired_at IS NULL
 ),
 -- Not configured yet: stage 1's desk, an HR administrator or super administrator role covering the company.
 legacy_scope AS MATERIALIZED (
  SELECT DISTINCT r.company_id AS held FROM me JOIN public.role_assignment r ON r.tenant_id=me.tenant_id AND r.app_user_id=me.user_id
  WHERE NOT me.configured AND r.role::text IN ('hr_admin','super_admin')
 ),
 -- What a scope covers, as app.access_scope_covers decides it: the company and every company below it in this tenant's
 -- tree (app.access_company_closure_compute walks the tree app.company_org_descendant_for_tenant walks), and for NULL
 -- every company of the tenant (the all-zero key). Walked once per statement, and only when the person holds a scope.
 cover AS MATERIALIZED (
  SELECT k.ancestor_id AS scope,k.descendant_id AS company_id FROM me CROSS JOIN LATERAL app.access_company_closure_compute(me.tenant_id) k
  WHERE EXISTS(SELECT 1 FROM allow_scope) OR EXISTS(SELECT 1 FROM legacy_scope)
  UNION ALL
  SELECT '00000000-0000-0000-0000-000000000000'::uuid,c.id FROM me JOIN public.company c ON c.tenant_id=me.tenant_id
  WHERE EXISTS(SELECT 1 FROM allow_scope) OR EXISTS(SELECT 1 FROM legacy_scope)
 ),
 allowed AS (
  SELECT h.company_id FROM allow_scope s
   JOIN cover h ON h.scope=coalesce(s.held,'00000000-0000-0000-0000-000000000000'::uuid)
   JOIN cover g ON g.scope=coalesce(s.granted,'00000000-0000-0000-0000-000000000000'::uuid) AND g.company_id=h.company_id
  EXCEPT
  SELECT d.company_id FROM deny_scope x JOIN cover d ON d.scope=coalesce(x.denied,'00000000-0000-0000-0000-000000000000'::uuid)
 ),
 legacy AS (
  SELECT h.company_id FROM legacy_scope l JOIN cover h ON h.scope=coalesce(l.held,'00000000-0000-0000-0000-000000000000'::uuid)
 )
 SELECT coalesce(array_agg(DISTINCT x.company_id ORDER BY x.company_id),'{}'::uuid[])
 FROM (SELECT company_id FROM allowed UNION SELECT company_id FROM legacy) x;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.support_desk_company_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.support_desk_company_ids() TO ai_hr_app;
--> statement-breakpoint
-- The people who answer support tickets of one company (see the header, point 4). Owner only: called by the two
-- readers below, each of which first establishes which ticket, and so which tenant and company, the caller may ask about.
CREATE FUNCTION app.support_ticket_answerers(p_tenant uuid,p_company uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH target AS MATERIALIZED (
  SELECT co.tenant_id,co.id AS company_id,
   EXISTS(SELECT 1 FROM public.access_configuration s WHERE s.tenant_id=co.tenant_id AND s.initialized) AS configured
  FROM public.company co WHERE co.id=p_company AND co.tenant_id=p_tenant
 ),
 candidate AS MATERIALIZED (
  SELECT o.user_id FROM target t JOIN public.access_user_override o ON o.tenant_id=t.tenant_id
   AND o.capability_id='support.ticket.answer' AND o.effect='allow' AND o.retired_at IS NULL
  WHERE t.configured
  UNION
  SELECT m.user_id FROM target t
   JOIN public.access_group_grant a ON a.tenant_id=t.tenant_id AND a.capability_id='support.ticket.answer' AND a.retired_at IS NULL
   JOIN public.access_group g ON g.id=a.group_id AND g.tenant_id=a.tenant_id AND g.retired_at IS NULL
   JOIN public.access_effective_membership m ON m.group_id=g.id AND m.tenant_id=g.tenant_id
  WHERE t.configured
  UNION
  SELECT r.app_user_id FROM target t JOIN public.role_assignment r ON r.tenant_id=t.tenant_id AND r.role::text IN ('hr_admin','super_admin')
  WHERE NOT t.configured AND (r.company_id IS NULL OR r.company_id=t.company_id OR app.access_scope_covers(r.company_id,t.company_id,t.tenant_id))
 )
 SELECT u.id FROM target t JOIN candidate k ON true JOIN public.app_user u ON u.id=k.user_id AND u.tenant_id=t.tenant_id
 WHERE u.archived_at IS NULL AND NOT app.login_blocked(u.id)
  AND (NOT t.configured OR app.access_allowed_for_tenant(t.tenant_id,u.id,'support.ticket.answer',t.company_id))
 ORDER BY u.id LIMIT 500;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.support_ticket_answerers(uuid,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The Assign to list: who answers this ticket, for a caller who answers it.
CREATE FUNCTION app.support_ticket_answerer_ids(p_ticket uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT a.id FROM public.support_ticket t CROSS JOIN LATERAL app.support_ticket_answerers(t.tenant_id,t.company_id) a(id)
 WHERE t.id=p_ticket AND t.tenant_id=app.current_tenant_id() AND t.status<>'draft' AND app.principal_snapshot_current()
  AND t.company_id=ANY(app.support_desk_company_ids());
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.support_ticket_answerer_ids(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.support_ticket_answerer_ids(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The desk notices' recipients: who answers the ticket a desk notice event of this tenant is about. Keyed by the event,
-- as app.bulk_job_notice_recipients (5011) is: the ticket command writes the event, and the notification projection
-- (the command's own transaction, or the sweep's maintenance context, which has no signed-in person) resolves it.
CREATE FUNCTION app.support_ticket_desk_recipients(p_event uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT a.id FROM public.domain_event ev
 JOIN public.support_ticket t ON t.id=ev.aggregate_id AND t.tenant_id=ev.tenant_id AND t.status<>'draft'
 CROSS JOIN LATERAL app.support_ticket_answerers(t.tenant_id,t.company_id) a(id)
 WHERE ev.id=p_event AND ev.tenant_id=app.current_tenant_id() AND ev.aggregate_type='support-ticket'
  AND ev.event_type IN ('support-ticket.submitted','support-ticket.writer-replied','support-ticket.reopened')
  AND (t.reporter_user_id=app.current_user_id()
   OR (ev.actor_type='user' AND ev.actor_id=app.current_user_id())
   OR (app.principal_snapshot_current() AND t.company_id=ANY(app.support_desk_company_ids()))
   OR app.is_group_admin());
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.support_ticket_desk_recipients(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.support_ticket_desk_recipients(uuid) TO ai_hr_app;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER POLICY support_ticket_read ON public.support_ticket
 USING (tenant_id = app.current_tenant_id() AND (reporter_user_id = (SELECT app.current_user_id())
  OR (status <> 'draft' AND (SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]))));
--> statement-breakpoint
ALTER POLICY support_ticket_desk_update ON public.support_ticket
 USING (tenant_id = app.current_tenant_id() AND status <> 'draft' AND (SELECT app.principal_snapshot_current())
  AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]))
 WITH CHECK (tenant_id = app.current_tenant_id() AND status <> 'draft' AND (SELECT app.principal_snapshot_current())
  AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]));
--> statement-breakpoint
ALTER POLICY support_ticket_message_read ON public.support_ticket_message
 USING (tenant_id = app.current_tenant_id() AND ((kind = 'reply' AND reporter_user_id = (SELECT app.current_user_id()))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]))));
--> statement-breakpoint
ALTER POLICY support_ticket_message_insert ON public.support_ticket_message
 WITH CHECK (tenant_id = app.current_tenant_id() AND author_user_id = (SELECT app.current_user_id()) AND (
  (kind = 'reply' AND reporter_user_id = (SELECT app.current_user_id()) AND EXISTS (SELECT 1 FROM public.support_ticket t
   WHERE t.id = support_ticket_message.ticket_id AND t.status NOT IN ('draft','closed')))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])
   AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_message.ticket_id AND t.status <> 'draft'))));
--> statement-breakpoint
ALTER POLICY support_ticket_attachment_read ON public.support_ticket_attachment
 USING (tenant_id = app.current_tenant_id() AND ((message_kind <> 'internal_note' AND reporter_user_id = (SELECT app.current_user_id()))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]))));
--> statement-breakpoint
ALTER POLICY support_ticket_attachment_insert ON public.support_ticket_attachment
 WITH CHECK (tenant_id = app.current_tenant_id() AND uploaded_by = (SELECT app.current_user_id())
  AND (message_id IS NULL OR EXISTS (SELECT 1 FROM public.support_ticket_message m
   WHERE m.id = support_ticket_attachment.message_id AND m.author_user_id = (SELECT app.current_user_id())))
  AND ((reporter_user_id = (SELECT app.current_user_id()) AND message_kind IN ('submission','reply')
    AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_attachment.ticket_id AND t.status NOT IN ('draft','closed')))
   OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])
    AND message_kind IN ('reply','internal_note')
    AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_attachment.ticket_id AND t.status <> 'draft'))));
--> statement-breakpoint
ALTER POLICY support_ticket_event_read ON public.support_ticket_event
 USING (tenant_id = app.current_tenant_id() AND ((visibility = 'all' AND reporter_user_id = (SELECT app.current_user_id()))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]))));
--> statement-breakpoint
ALTER POLICY support_ticket_event_insert ON public.support_ticket_event
 WITH CHECK (tenant_id = app.current_tenant_id() AND actor_user_id = (SELECT app.current_user_id()) AND (
  (reporter_user_id = (SELECT app.current_user_id()) AND visibility = 'all' AND kind IN ('submitted','replied','status_changed','confirmed','reopened','closed'))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[]))));
