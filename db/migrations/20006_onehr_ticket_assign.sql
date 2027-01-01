-- An OneHR ticket may be assigned by the super administrator, to someone who may already act on it: a holder of an OneHR
-- admin role with ticketing.read and ticketing.act whose companies include where the writer works now. Assigning gives
-- no right of its own. As in OneHR, the writer, their line manager and their HOD are listed but refused, a CSF scorecard
-- ticket goes to nobody, and a closed ticket is not reassigned. A team and the status 'assigned' stay unused.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE FUNCTION app.onehr_ticket_assignees(p_ticket uuid)
RETURNS TABLE(user_id uuid, name text, refused text, current boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH t AS MATERIALIZED (
  SELECT k.tenant_id, k.onehr_topic, k.assignee_user_id, k.reporter_user_id, k.reporter_employment_id,
   app.onehr_ticket_writer_company(k.tenant_id,k.reporter_employment_id) AS company_id
  FROM public.support_ticket k
  WHERE k.id=p_ticket AND k.tenant_id=app.current_tenant_id() AND k.onehr AND k.status<>'draft' AND app.onehr_ye_super()
 ), may AS (
  SELECT DISTINCT h.app_user_id AS id FROM t
   JOIN public.onehr_admin_role_holder h ON h.tenant_id=t.tenant_id
   JOIN public.onehr_admin_role r ON r.tenant_id=h.tenant_id AND r.id=h.role_id AND r.retired_at IS NULL
   JOIN public.onehr_admin_role_item i ON i.tenant_id=r.tenant_id AND i.role_id=r.id AND i.item='ticketing.read'
   JOIN public.onehr_admin_role_item j ON j.tenant_id=r.tenant_id AND j.role_id=r.id AND j.item='ticketing.act'
  WHERE t.onehr_topic IS DISTINCT FROM 'csf_remove_ap' AND EXISTS(SELECT 1 FROM public.onehr_admin_role_scope s
    CROSS JOIN LATERAL app.access_company_closure_compute(t.tenant_id) c
    WHERE s.tenant_id=t.tenant_id AND s.app_user_id=h.app_user_id AND c.ancestor_id=s.company_id AND c.descendant_id=t.company_id)
   AND NOT EXISTS(SELECT 1 FROM public.role_assignment a WHERE a.tenant_id=t.tenant_id AND a.app_user_id=h.app_user_id
    AND a.role::text='super_admin' AND a.company_id IS NULL)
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
  u.id IS NOT DISTINCT FROM t.assignee_user_id
 FROM t CROSS JOIN may JOIN public.app_user u ON u.id=may.id AND u.tenant_id=t.tenant_id
  JOIN public.person p ON p.id=u.person_id
 WHERE u.archived_at IS NULL AND NOT app.login_blocked(u.id)
 ORDER BY p.full_name, u.id;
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
