-- Assigning an OneHR ticket, as OneHR does it: the super administrator gives it to a BG or BU admin of the business
-- group the writer works in now, whatever that admin's ticks. The assignment is the permission: while the ticket is open
-- that admin may read it, move it on and close it. No reply thread, note, reopen, overview or file. It ends when the
-- ticket is closed, taken back or given to another, or when either of them leaves the business group.
-- app.onehr_ticket_role_ids is what app.onehr_ticket_ids was (20003): the admin role's own reach.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE FUNCTION app.onehr_ticket_may_hold(p_tenant uuid,p_user uuid,p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT p_tenant=app.current_tenant_id() AND EXISTS(SELECT 1 FROM public.app_user u
   JOIN public.onehr_admin_role_holder h ON h.tenant_id=u.tenant_id AND h.app_user_id=u.id
   JOIN public.onehr_admin_role r ON r.tenant_id=h.tenant_id AND r.id=h.role_id AND r.retired_at IS NULL AND r.scope_kind IN ('group','units')
   JOIN public.onehr_admin_role_scope s ON s.tenant_id=h.tenant_id AND s.app_user_id=h.app_user_id
  WHERE u.tenant_id=p_tenant AND u.id=p_user AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
   AND app.onehr_business_group_node(s.company_id)=app.onehr_business_group_node(p_company)
   AND NOT EXISTS(SELECT 1 FROM public.role_assignment a WHERE a.tenant_id=u.tenant_id AND a.app_user_id=u.id
    AND a.role::text='super_admin' AND a.company_id IS NULL));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ticket_may_hold(uuid,uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION app.onehr_ticket_role_ids(p_act boolean) RETURNS uuid[]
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
 WHERE me.super OR (t.onehr_topic IS DISTINCT FROM 'csf_remove_ap'
  AND app.onehr_ticket_writer_company(t.tenant_id,t.reporter_employment_id) IN (SELECT company_id FROM reach));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ticket_role_ids(boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ticket_role_ids(boolean) TO ai_hr_app;
--> statement-breakpoint
-- The open tickets the signed-in person holds by assignment. One they close stays theirs to the end of that transaction,
-- so its history is written.
CREATE FUNCTION app.onehr_ticket_assigned_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(t.id),'{}'::uuid[]) FROM public.support_ticket t
 WHERE t.tenant_id=app.current_tenant_id() AND t.assignee_user_id=app.current_user_id() AND app.principal_snapshot_current()
  AND t.onehr AND t.status<>'draft' AND t.onehr_topic IS DISTINCT FROM 'csf_remove_ap'
  AND (t.status<>'closed' OR (t.closed_by=app.current_user_id() AND t.closed_at=now()))
  AND app.onehr_ticket_may_hold(t.tenant_id,t.assignee_user_id,app.onehr_ticket_writer_company(t.tenant_id,t.reporter_employment_id));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ticket_assigned_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ticket_assigned_ids() TO ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ticket_ids(p_act boolean) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.onehr_ticket_role_ids(p_act) || app.onehr_ticket_assigned_ids();
$$;
--> statement-breakpoint
-- The desk opens for the role's ticket desk, or while a ticket is assigned to the person.
CREATE FUNCTION app.onehr_ticket_door() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.onehr_ticket_desk(false) OR cardinality(app.onehr_ticket_assigned_ids())>0;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ticket_door() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ticket_door() TO ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ticket_report() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 me_tenant uuid := app.current_tenant_id();
 today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
 result jsonb;
BEGIN
 IF NOT app.onehr_ticket_desk(false) THEN RAISE EXCEPTION 'The ticket desk is not open to you' USING ERRCODE='42501'; END IF;
 WITH seen AS MATERIALIZED (SELECT unnest(app.onehr_ticket_role_ids(false)) AS id),
 rows AS (
  SELECT t.ticket_no, t.status, t.subject, coalesce(t.submitted_at,t.created_at) AS raised_at,
   CASE WHEN t.status='closed' THEN t.closed_at END AS closed_at, t.onehr_done, t.resolution_summary,
   p.full_name AS writer, sent.employee_code, grp.id AS group_id, grp.legal_name AS group_name,
   (SELECT cp.full_name FROM public.app_user cu JOIN public.person cp ON cp.id=cu.person_id WHERE cu.id=t.closed_by) AS closer
  FROM seen JOIN public.support_ticket t ON t.id=seen.id AND t.tenant_id=me_tenant
  LEFT JOIN public.employment sent ON sent.id=t.reporter_employment_id AND sent.tenant_id=me_tenant
  LEFT JOIN public.person p ON p.id=sent.person_id
  LEFT JOIN public.company grp ON grp.tenant_id=me_tenant
   AND grp.id=app.onehr_business_group_node(app.onehr_ticket_writer_company(me_tenant,t.reporter_employment_id))
 ), heads AS (
  SELECT app.onehr_business_group_node(e.company_id) AS group_id, count(DISTINCT e.person_id)::int AS people
  FROM public.employment e
  WHERE e.tenant_id=me_tenant AND e.voided_at IS NULL AND e.hired_on<=today AND (e.terminated_on IS NULL OR e.terminated_on>=today)
  GROUP BY 1
 )
 SELECT jsonb_build_object(
  'tickets', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.raised_at DESC, r.ticket_no DESC) FROM rows r),'[]'::jsonb),
  'heads', coalesce((SELECT jsonb_object_agg(h.group_id,h.people) FROM heads h
    WHERE h.group_id IN (SELECT r.group_id FROM rows r)),'{}'::jsonb),
  'cycleStart', (SELECT coalesce(o.participation_opened_on,c.period_start) FROM public.performance_onehr_cycle o
    JOIN public.review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id
    WHERE o.tenant_id=me_tenant AND c.status::text IN ('open','calibration')
    ORDER BY c.period_end DESC, c.created_at DESC, c.id DESC LIMIT 1)
 ) INTO result;
 RETURN result;
END;
$$;
--> statement-breakpoint
ALTER POLICY support_ticket_message_insert ON public.support_ticket_message
 WITH CHECK (tenant_id = app.current_tenant_id() AND author_user_id = (SELECT app.current_user_id()) AND (
  (kind = 'reply' AND reporter_user_id = (SELECT app.current_user_id()) AND EXISTS (SELECT 1 FROM public.support_ticket t
   WHERE t.id = support_ticket_message.ticket_id AND t.status NOT IN ('draft','closed')))
  OR ((SELECT app.principal_snapshot_current()) AND company_id = ANY ((SELECT app.support_desk_company_ids())::uuid[])
   AND EXISTS (SELECT 1 FROM public.support_ticket t WHERE t.id = support_ticket_message.ticket_id AND t.status <> 'draft' AND NOT t.onehr))
  OR ticket_id = ANY ((SELECT app.onehr_ticket_role_ids(true))::uuid[])));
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
   OR (message_kind IN ('reply','internal_note') AND ticket_id = ANY ((SELECT app.onehr_ticket_role_ids(true))::uuid[]))));
--> statement-breakpoint
DROP FUNCTION app.onehr_ticket_assignees(uuid);
--> statement-breakpoint
CREATE FUNCTION app.onehr_ticket_assignees(p_ticket uuid)
RETURNS TABLE(user_id uuid, name text, refused text, current boolean, admin text, units text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH t AS MATERIALIZED (
  SELECT k.tenant_id, k.onehr_topic, k.assignee_user_id, k.reporter_user_id, k.reporter_employment_id,
   app.onehr_ticket_writer_company(k.tenant_id,k.reporter_employment_id) AS company_id
  FROM public.support_ticket k
  WHERE k.id=p_ticket AND k.tenant_id=app.current_tenant_id() AND k.onehr AND k.status<>'draft' AND app.onehr_ye_super()
 ), may AS (
  SELECT h.app_user_id AS id, r.scope_kind, (SELECT string_agg(c.legal_name,', ' ORDER BY c.legal_name) FROM public.onehr_admin_role_scope s
    JOIN public.company c ON c.tenant_id=s.tenant_id AND c.id=s.company_id
    WHERE s.tenant_id=h.tenant_id AND s.app_user_id=h.app_user_id) AS units FROM t
   JOIN public.onehr_admin_role_holder h ON h.tenant_id=t.tenant_id
   JOIN public.onehr_admin_role r ON r.tenant_id=h.tenant_id AND r.id=h.role_id
  WHERE t.onehr_topic IS DISTINCT FROM 'csf_remove_ap' AND app.onehr_ticket_may_hold(t.tenant_id,h.app_user_id,t.company_id)
 ), writer AS MATERIALIZED (
  SELECT e.person_id, y.manager_id, y.hod_id, t.tenant_id FROM t
   JOIN public.employment e ON e.id=t.reporter_employment_id AND e.tenant_id=t.tenant_id
   LEFT JOIN public.onehr_ye_person y ON y.tenant_id=t.tenant_id AND y.employment_id IN
    (SELECT o.id FROM public.employment o WHERE o.tenant_id=t.tenant_id AND o.person_id=e.person_id)
 ), line AS (
  SELECT e.person_id, CASE WHEN y.id=w.manager_id THEN 'manager' ELSE 'hod' END AS reason
  FROM writer w
   JOIN public.onehr_ye_person y ON y.tenant_id=w.tenant_id AND y.id IN (w.manager_id,w.hod_id)
   JOIN public.employment e ON e.id=y.employment_id AND e.tenant_id=w.tenant_id
 )
 SELECT u.id, p.full_name,
  CASE WHEN u.id=t.reporter_user_id OR u.person_id IN (SELECT w.person_id FROM writer w) THEN 'own'
   ELSE (SELECT max(l.reason) FROM line l WHERE l.person_id=u.person_id) END,
  u.id IS NOT DISTINCT FROM t.assignee_user_id,
  CASE WHEN may.scope_kind='group' THEN 'bg' ELSE 'bu' END, CASE WHEN may.scope_kind='units' THEN may.units END
 FROM t CROSS JOIN may JOIN public.app_user u ON u.id=may.id AND u.tenant_id=t.tenant_id
  JOIN public.person p ON p.id=u.person_id
 ORDER BY may.scope_kind<>'group', p.full_name, u.id;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ticket_assignees(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ticket_assignees(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.support_ticket_onehr_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.onehr,NEW.onehr_topic) IS DISTINCT FROM (OLD.onehr,OLD.onehr_topic) THEN
  RAISE EXCEPTION 'A support ticket keeps where it was sent from' USING ERRCODE='42501';
 END IF;
 IF NOT NEW.onehr THEN RETURN NEW; END IF;
 IF NEW.status='draft' THEN RAISE EXCEPTION 'An OneHR ticket is sent at once' USING ERRCODE='23514'; END IF;
 IF NEW.assigned_team IS NOT NULL OR NEW.status='assigned' OR (TG_OP='INSERT' AND NEW.assignee_user_id IS NOT NULL) THEN
  RAISE EXCEPTION 'An OneHR ticket is not assigned this way' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' THEN
  -- Someone who holds the ticket only because it was assigned may move it on and close it, nothing else.
  IF OLD.assignee_user_id=app.current_user_id() AND NOT OLD.id=ANY(app.onehr_ticket_role_ids(true))
   AND ((NEW.assignee_user_id,NEW.priority,NEW.category,NEW.module_code,NEW.page,NEW.subject,NEW.description,NEW.company_id)
    IS DISTINCT FROM (OLD.assignee_user_id,OLD.priority,OLD.category,OLD.module_code,OLD.page,OLD.subject,OLD.description,OLD.company_id)
    OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('in_progress','resolved','closed'))) THEN
   RAISE EXCEPTION 'An assigned ticket is only worked on and closed' USING ERRCODE='42501';
  END IF;
  IF NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id THEN
   IF NOT app.onehr_ye_super() OR OLD.status='closed' OR NEW.status='closed' THEN
    RAISE EXCEPTION 'This OneHR ticket cannot be assigned' USING ERRCODE='42501';
   END IF;
   IF NEW.assignee_user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM app.onehr_ticket_assignees(OLD.id) c
     WHERE c.user_id=NEW.assignee_user_id AND c.refused IS NULL) THEN
    RAISE EXCEPTION 'This person may not be given the ticket' USING ERRCODE='42501';
   END IF;
  END IF;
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
