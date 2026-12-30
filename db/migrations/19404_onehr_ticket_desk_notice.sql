-- A new OneHR ticket puts a notice on the desk of those who may read it: the super administrator, and a holder of an OneHR
-- admin role with ticketing.read whose companies include where the writer works now. A CSF scorecard ticket: the super
-- administrator only. This is app.onehr_ticket_ids (19403) asked about other people; change the two together.
-- app.support_ticket_desk_recipients is 19400's with that second half.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE FUNCTION app.onehr_ticket_readers(p_tenant uuid, p_ticket uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH t AS MATERIALIZED (
  SELECT k.tenant_id, k.onehr_topic, app.onehr_ticket_writer_company(k.tenant_id,k.reporter_employment_id) AS company_id
  FROM public.support_ticket k
  WHERE k.id=p_ticket AND k.tenant_id=p_tenant AND k.onehr AND k.status<>'draft'
   AND EXISTS(SELECT 1 FROM public.tenant_module m JOIN public.tenant n ON n.id=m.tenant_id
    WHERE m.tenant_id=k.tenant_id AND m.module_code='performance' AND m.company_id IS NULL AND m.status IN ('active','trial')
     AND m.activated_at<=now() AND (m.expires_at IS NULL OR m.expires_at>now()) AND n.status IN ('active','trial'))
 ), may AS (
  SELECT a.app_user_id AS id FROM t JOIN public.role_assignment a ON a.tenant_id=t.tenant_id
  WHERE a.role::text='super_admin' AND a.company_id IS NULL
  UNION
  SELECT h.app_user_id FROM t
   JOIN public.onehr_admin_role_holder h ON h.tenant_id=t.tenant_id
   JOIN public.onehr_admin_role r ON r.tenant_id=h.tenant_id AND r.id=h.role_id AND r.retired_at IS NULL
   JOIN public.onehr_admin_role_item i ON i.tenant_id=r.tenant_id AND i.role_id=r.id AND i.item='ticketing.read'
  WHERE t.onehr_topic IS DISTINCT FROM 'csf_remove_ap' AND EXISTS(SELECT 1 FROM public.onehr_admin_role_scope s
    CROSS JOIN LATERAL app.access_company_closure_compute(t.tenant_id) c
    WHERE s.tenant_id=t.tenant_id AND s.app_user_id=h.app_user_id AND c.ancestor_id=s.company_id AND c.descendant_id=t.company_id)
 )
 SELECT may.id FROM may JOIN public.app_user u ON u.id=may.id AND u.tenant_id=p_tenant
 WHERE u.archived_at IS NULL AND NOT app.login_blocked(u.id);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ticket_readers(uuid,uuid) FROM PUBLIC;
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
   OR app.is_group_admin())
 UNION ALL
 SELECT a.id FROM public.domain_event ev
 JOIN public.support_ticket t ON t.id=ev.aggregate_id AND t.tenant_id=ev.tenant_id AND t.onehr
 CROSS JOIN LATERAL app.onehr_ticket_readers(t.tenant_id,t.id) a(id)
 WHERE ev.id=p_event AND ev.tenant_id=app.current_tenant_id() AND ev.aggregate_type='support-ticket'
  AND ev.event_type='support-ticket.submitted'
  AND (t.reporter_user_id=app.current_user_id() OR (ev.actor_type='user' AND ev.actor_id=app.current_user_id()) OR app.is_group_admin());
$$;
