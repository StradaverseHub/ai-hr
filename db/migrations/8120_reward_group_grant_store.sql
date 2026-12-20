-- Board df0567ea (approved 2 December 2026): one grant store for Group Rewards, HR Admin and CTRO, granted from
-- Access › Users. The "Manage setup permissions" page (reward_setup_grant writer) is removed. Builds on 8050 (the
-- shared full set-up rights predicate), 8070 (board 44c00a5d: its last-holder trigger and the change-log row of
-- app.reward_save_group_role) and 8090-8110 (boards 5785648f + b47378d2: the Users table, scope grants, the
-- Organisation & route projection). Applies as the restricted ai_hr_owner; replaces only functions it owns
-- (CREATE OR REPLACE keeps each function's owner, SECURITY DEFINER, pinned search path and grants).
--
-- 1. reward_group_role_grant gains valid_from, valid_to, reason and created_by (all nullable: existing grants keep NULL,
--    read as "from the start, open-ended"; every new write sets valid_from and reason) and the role 'hr_admin', a
--    Rewards-only grant: it feeds app.reward_current_group_roles() and so app.reward_full_config_admin() (8050) and
--    app.reward_actor_holds_role('hr_admin'), and never role_assignment, login or HR record policies.
-- 2. Data move, one set-based statement: every group-wide reward_setup_grant row (company_id NULL), active or not,
--    becomes the reward_group_role_grant row of its person and role with the same dates, Active setting, reason and
--    creator. Several rows of one person and role (date ranges never overlap) merge: when any is active, the active
--    ones give the earliest start and the latest end (open when any is open), else all of them do; reason and creator
--    come from the latest. Against an existing whole-group grant of the same person and role: an active grant stays
--    active and keeps its dates, taking the reason and creator when it has none; an inactive grant takes the moved
--    values. The moved setup rows turn inactive (kept for history; the readers that still union both stores during the
--    shadow period would otherwise keep granting what Access › Users may revoke). One system Rewards change-log row
--    per tenant (area group_role, action moved) lists every moved grant with its source setup-grant ids. Company-scoped
--    setup grants are not widened or changed: Access › Users lists them as "(old set-up)" for Edit to Whole group or
--    Revoke. The application role loses INSERT and UPDATE on reward_setup_grant (SELECT kept for history).
-- 3. Dated validity is read through the HR date (Asia/Kuala_Lumpur) by app.reward_current_group_roles,
--    app.reward_config_group_rewards_reachable (7710: review creation needs a current whole-group Group Rewards),
--    app.reward_group_coverage_roles (Group Rewards, CTRO and Executive Chairman only) and the Users read
--    app.reward_access_group_holders (8090; widened: dates, reason, platform group-wide HR Admins "from Security
--    Center" and old company-scoped set-up grants, one statement).
-- 4. One last-holder guard: 8070's trigger function now refuses, per role, ending the last current live holder of
--    Group Rewards, CTRO or HR Admin (switching it off, an end date before today, a start date after today). A live
--    platform group-wide HR Admin counts as an HR Admin holder. A holder whose login already ended is no loss. The
--    trigger now also fires on date changes.
-- 5. app.reward_group_grant_save: grant, edit and revoke from the Users form. Group Rewards, CTRO and HR Admin may be
--    granted by a holder of any of the three or a group administrator (app.reward_full_config_admin()); Executive
--    Chairman by a group administrator, as before. Never oneself (same login or same person). Start date, optional
--    end date, Active, a required reason, optimistic revision. Optionally retires the person's old company-scoped
--    set-up grant of that role in the same transaction (Edit to Whole group). Exactly one Rewards change-log row per
--    change (area group_role; granted / edited / revoked, before and after, reason) and the domain event.
--    app.reward_save_group_role (8070) becomes a thin wrapper over it, so it still writes exactly one row.
-- 6. app.reward_setup_grant_retire: Revoke of an old company-scoped set-up grant, by the same authority, logged once;
--    app.reward_group_grant_people: the form's person list for the same audience.
-- 7. b47378d2 gap: app.reward_org_seat_set (8100 body) refuses clearing or changing a Company CEO / BU CEO when an open
--    review of that scope would lose its last eligible holder of that role ('last-holder', "Add a replacement first"),
--    set-based, as the scope grants do.
-- 8. b47378d2 gap: app.reward_access_lapse_sweep (owner only) lapses stale pending access requests for the nightly pass
--    (scripts/review-sweep.ts); the Access page read no longer writes (it shows a stale pending request as lapsed).
-- Rollback (manual, only if never relied upon): restate the 2250, 7710, 8070, 8090 and 8100 bodies and the 8070
-- trigger, drop the four new functions and the retire policy, reactivate the moved setup rows listed in the 'moved' change-log rows,
-- delete the reward_group_role_grant rows that row created, drop the four columns and restore the role CHECK and the
-- application grants on reward_setup_grant.
ALTER TABLE public.reward_group_role_grant
 ADD COLUMN valid_from date,
 ADD COLUMN valid_to date,
 ADD COLUMN reason text,
 ADD COLUMN created_by uuid REFERENCES public.app_user(id);
--> statement-breakpoint
ALTER TABLE public.reward_group_role_grant
 DROP CONSTRAINT reward_group_role_grant_role_check,
 ADD CONSTRAINT reward_group_role_grant_role_check CHECK (role IN ('gr', 'ctro', 'ec', 'hr_admin')),
 ADD CONSTRAINT reward_group_role_grant_dates CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from),
 ADD CONSTRAINT reward_group_role_grant_reason CHECK (reason IS NULL OR char_length(btrim(reason)) BETWEEN 10 AND 4000);
--> statement-breakpoint

-- 2. The data move. Three of these tables force row security, which hides their rows from the restricted owner without
--    a session tenant; lift it for this one statement (the 8070 pattern) and restore it straight after.
ALTER TABLE public.reward_setup_grant NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reward_group_role_grant NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reward_config_change NO FORCE ROW LEVEL SECURITY;
WITH source AS (
 SELECT s.id, s.tenant_id, s.user_id, s.role, s.valid_from, s.valid_to, s.active, btrim(s.reason) AS reason, s.created_by,
  bool_or(s.active) OVER (PARTITION BY s.tenant_id, s.user_id, s.role) AS any_active
 FROM public.reward_setup_grant s WHERE s.company_id IS NULL
), merged AS (
 SELECT p.tenant_id, p.user_id, p.role, bool_or(p.active) AS active, min(p.valid_from) AS valid_from,
  CASE WHEN bool_or(p.valid_to IS NULL) THEN NULL ELSE max(p.valid_to) END AS valid_to,
  (array_agg(p.reason ORDER BY p.valid_from DESC, p.id DESC))[1] AS reason,
  (array_agg(p.created_by ORDER BY p.valid_from DESC, p.id DESC))[1] AS created_by
 FROM source p WHERE p.active OR NOT p.any_active GROUP BY p.tenant_id, p.user_id, p.role
), sources AS (
 SELECT s.tenant_id, s.user_id, s.role, string_agg(s.id::text, ', ' ORDER BY s.valid_from, s.id) AS ids
 FROM source s GROUP BY s.tenant_id, s.user_id, s.role
), moved AS (
 INSERT INTO public.reward_group_role_grant AS g (tenant_id, user_id, role, active, revision, valid_from, valid_to, reason, created_by)
 SELECT m.tenant_id, m.user_id, m.role, m.active, 1, m.valid_from, m.valid_to, m.reason, m.created_by FROM merged m
 ON CONFLICT (tenant_id, user_id, role) DO UPDATE SET
  active = g.active OR excluded.active,
  valid_from = CASE WHEN g.active THEN CASE WHEN g.valid_from IS NULL THEN NULL ELSE least(g.valid_from, excluded.valid_from) END ELSE excluded.valid_from END,
  valid_to = CASE WHEN g.active THEN CASE WHEN g.valid_to IS NULL OR excluded.valid_to IS NULL THEN NULL ELSE greatest(g.valid_to, excluded.valid_to) END ELSE excluded.valid_to END,
  reason = CASE WHEN g.active THEN coalesce(g.reason, excluded.reason) ELSE excluded.reason END,
  created_by = CASE WHEN g.active THEN coalesce(g.created_by, excluded.created_by) ELSE excluded.created_by END,
  revision = g.revision + 1
 WHERE NOT g.active OR excluded.active
 RETURNING g.tenant_id, g.user_id, g.role, g.active, g.valid_from, g.valid_to, g.revision
), retired AS (
 UPDATE public.reward_setup_grant x SET active = false, revision = x.revision + 1, updated_at = now()
 FROM source s WHERE x.id = s.id AND x.active
 RETURNING x.id
)
INSERT INTO public.reward_config_change(tenant_id, area, action, item_id, item_label, company_ids, version_ref, actor_kind, reason, high_impact, changed_count, summary)
SELECT m.tenant_id, 'group_role', 'moved', NULL, 'Whole-group roles', '{}', NULL, 'system',
 'Board df0567ea: group-wide grants from Manage setup permissions moved into Access › Users unchanged (same person, role, dates, Active setting and reason).',
 false, count(*)::integer,
 jsonb_build_object('area', 'group_role', 'itemLabel', 'Whole-group roles', 'changedCount', count(*), 'affected', '[]'::jsonb, 'highImpact', '[]'::jsonb,
  'retiredSetupRows', (SELECT count(*) FROM retired),
  'lines', jsonb_agg(jsonb_build_object('key', m.role || ':' || m.user_id,
   'label', CASE m.role WHEN 'gr' THEN 'Group Rewards' ELSE 'CTRO' END || ' (whole group) · ' || m.user_id,
   'before', 'Set-up grant ' || s.ids,
   'after', CASE WHEN m.active THEN 'Active' ELSE 'Inactive' END || ' · ' || coalesce(m.valid_from::text, 'start') || ' – ' || coalesce(m.valid_to::text, 'open')
  ) ORDER BY m.role, m.user_id))
FROM moved m JOIN sources s ON s.tenant_id = m.tenant_id AND s.user_id = m.user_id AND s.role = m.role
GROUP BY m.tenant_id;
ALTER TABLE public.reward_config_change FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reward_group_role_grant FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reward_setup_grant FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Stop new writes to the old store (the page and its writer are removed); history stays readable. Retiring an old
-- company-scoped grant goes through app.reward_setup_grant_retire (owner), admitted by this owner-only policy.
REVOKE INSERT, UPDATE ON public.reward_setup_grant FROM ai_hr_app;
CREATE POLICY reward_setup_grant_retire_owner ON public.reward_setup_grant FOR UPDATE TO ai_hr_owner
 USING (tenant_id = app.current_tenant_id() AND company_id IS NOT NULL)
 WITH CHECK (tenant_id = app.current_tenant_id() AND company_id IS NOT NULL AND NOT active);
--> statement-breakpoint

-- 3. Dated validity. 2250 body; the grant must be current on the HR date.
CREATE OR REPLACE FUNCTION app.reward_current_group_roles() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT g.role FROM public.reward_group_role_grant g
  CROSS JOIN (SELECT timezone('Asia/Kuala_Lumpur', now())::date AS today) d
  WHERE g.tenant_id = app.current_tenant_id() AND g.user_id = app.current_user_id()
    AND g.active AND (g.valid_from IS NULL OR g.valid_from <= d.today) AND (g.valid_to IS NULL OR g.valid_to >= d.today)
    AND app.principal_snapshot_current()
    AND app.reward_not_viewing_as() AND app.reward_group_person_eligible(g.user_id);
$$;
--> statement-breakpoint
-- 7710 body; the Group Rewards grant must be current on the HR date.
CREATE OR REPLACE FUNCTION app.reward_config_group_rewards_reachable() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 SELECT EXISTS(SELECT 1 FROM public.reward_group_role_grant g WHERE g.tenant_id=app.current_tenant_id() AND g.role='gr' AND g.active
  AND (g.valid_from IS NULL OR g.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date) AND (g.valid_to IS NULL OR g.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)
  AND app.reward_group_person_eligible(g.user_id))
$$;
--> statement-breakpoint
-- 2250 body; current grants only, and only the three review-route roles (a Rewards-only HR Admin covers no step).
CREATE OR REPLACE FUNCTION app.reward_group_coverage_roles(wanted_unit uuid) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT g.role FROM public.reward_group_role_grant g
  CROSS JOIN (SELECT timezone('Asia/Kuala_Lumpur', now())::date AS today) d
  WHERE g.tenant_id = app.current_tenant_id() AND g.active AND g.role IN ('gr', 'ctro', 'ec')
    AND (g.valid_from IS NULL OR g.valid_from <= d.today) AND (g.valid_to IS NULL OR g.valid_to >= d.today)
    AND app.reward_access(wanted_unit) AND app.principal_snapshot_current()
    AND app.reward_group_person_eligible(g.user_id);
$$;
--> statement-breakpoint
-- The Users read (8090), widened: dates and reason of each whole-group grant; platform group-wide HR Admins (shown
-- read only, changed in Security Center); old company-scoped set-up grants still active (shown "(old set-up)").
-- One statement; the same audience as 8090. is_current: active and within its dates on the HR date.
DROP FUNCTION app.reward_access_group_holders();
--> statement-breakpoint
CREATE FUNCTION app.reward_access_group_holders()
RETURNS TABLE(user_id uuid, name text, email text, role text, active boolean, eligible boolean, revision integer, changed_on date,
  valid_from date, valid_to date, reason text, source text, setup_id uuid, company_id uuid, company_name text, is_current boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH today AS (SELECT timezone('Asia/Kuala_Lumpur', now())::date AS today), audience AS (
    SELECT coalesce(app.principal_snapshot_current(), false) AND coalesce(app.reward_not_viewing_as(), false)
      AND (coalesce(app.is_group_admin(), false) OR coalesce(app.reward_full_config_admin(), false)
           OR EXISTS (SELECT 1 FROM public.reward_member m
                      JOIN public.reward_unit r ON r.id = m.unit_id AND r.tenant_id = m.tenant_id AND r.deleted_at IS NULL
                      WHERE m.tenant_id = app.current_tenant_id() AND m.user_id = app.current_user_id() AND m.role = 'gr'
                        AND app.reward_member_eligible_internal(m.id))) AS allowed
  ), holders AS (
    SELECT g.user_id, p.full_name AS name, p.primary_email AS email, g.role, g.active,
           app.reward_group_person_eligible(g.user_id) AS eligible, g.revision,
           (SELECT max(d.occurred_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date FROM public.domain_event d
             WHERE d.tenant_id = g.tenant_id AND d.aggregate_type = 'reward-access' AND d.aggregate_id = g.user_id
               AND d.event_type = 'reward-access.whole-group-role.changed' AND d.payload->>'role' = g.role) AS changed_on,
           g.valid_from, g.valid_to, g.reason, 'grant'::text AS source, NULL::uuid AS setup_id, NULL::uuid AS company_id, NULL::text AS company_name,
           g.active AND (g.valid_from IS NULL OR g.valid_from <= hr.today) AND (g.valid_to IS NULL OR g.valid_to >= hr.today) AS is_current
    FROM public.reward_group_role_grant g
    CROSS JOIN today hr
    JOIN public.app_user u ON u.id = g.user_id AND u.tenant_id = g.tenant_id
    JOIN public.person p ON p.id = u.person_id AND p.tenant_id = g.tenant_id
    WHERE g.tenant_id = app.current_tenant_id()
    UNION ALL
    SELECT DISTINCT ON (u.id) u.id, p.full_name, p.primary_email, 'hr_admin', NOT app.login_blocked(u.id),
           app.reward_group_person_eligible(u.id), 0, NULL::date, NULL::date, NULL::date, NULL::text, 'security', NULL::uuid, NULL::uuid, NULL::text,
           NOT app.login_blocked(u.id)
    FROM public.role_assignment r
    JOIN public.app_user u ON u.id = r.app_user_id AND u.tenant_id = r.tenant_id AND u.archived_at IS NULL
    JOIN public.person p ON p.id = u.person_id AND p.tenant_id = u.tenant_id
    WHERE r.tenant_id = app.current_tenant_id() AND r.role::text = 'hr_admin' AND r.company_id IS NULL
    UNION ALL
    SELECT s.user_id, p.full_name, p.primary_email, s.role, s.active, app.reward_group_person_eligible(s.user_id), s.revision,
           s.updated_at::date, s.valid_from, s.valid_to, s.reason, 'setup', s.id, s.company_id, c.legal_name,
           s.valid_from <= hr.today AND (s.valid_to IS NULL OR s.valid_to >= hr.today)
    FROM public.reward_setup_grant s
    CROSS JOIN today hr
    JOIN public.company c ON c.id = s.company_id AND c.tenant_id = s.tenant_id
    JOIN public.app_user u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
    JOIN public.person p ON p.id = u.person_id AND p.tenant_id = u.tenant_id
    WHERE s.tenant_id = app.current_tenant_id() AND s.company_id IS NOT NULL AND s.active
  )
  SELECT h.* FROM holders h, audience a WHERE a.allowed
  ORDER BY h.role, h.name, h.user_id, h.source, h.company_name;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_group_holders() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_access_group_holders() TO ai_hr_app;
--> statement-breakpoint

-- 4. The one last-holder guard (8070 trigger function, extended to one rule per role and to dates).
CREATE OR REPLACE FUNCTION app.reward_full_config_last_holder_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE today date:=timezone('Asia/Kuala_Lumpur',now())::date;
BEGIN
 IF OLD.role IN('gr','ctro','hr_admin') AND OLD.active
  AND (OLD.valid_from IS NULL OR OLD.valid_from<=today) AND (OLD.valid_to IS NULL OR OLD.valid_to>=today)
  AND NOT (NEW.active AND NEW.role=OLD.role AND NEW.user_id=OLD.user_id
   AND (NEW.valid_from IS NULL OR NEW.valid_from<=today) AND (NEW.valid_to IS NULL OR NEW.valid_to>=today))
  -- A holder whose login has already ended is no loss.
  AND EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=OLD.user_id AND u.tenant_id=OLD.tenant_id AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
  AND NOT EXISTS(
   SELECT 1 FROM public.reward_group_role_grant g JOIN public.app_user u ON u.id=g.user_id AND u.tenant_id=g.tenant_id
   WHERE g.tenant_id=OLD.tenant_id AND g.role=OLD.role AND g.user_id<>OLD.user_id AND g.active
    AND (g.valid_from IS NULL OR g.valid_from<=today) AND (g.valid_to IS NULL OR g.valid_to>=today)
    AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
   UNION ALL
   SELECT 1 FROM public.role_assignment r JOIN public.app_user u ON u.id=r.app_user_id AND u.tenant_id=r.tenant_id
   WHERE OLD.role='hr_admin' AND r.tenant_id=OLD.tenant_id AND r.role::text='hr_admin' AND r.company_id IS NULL AND r.app_user_id<>OLD.user_id
    AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)) THEN
  RAISE EXCEPTION 'reward-last-full-config-holder: %',OLD.role USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER reward_full_config_last_holder ON public.reward_group_role_grant;
--> statement-breakpoint
CREATE TRIGGER reward_full_config_last_holder AFTER UPDATE OF active, valid_from, valid_to ON public.reward_group_role_grant
 FOR EACH ROW EXECUTE FUNCTION app.reward_full_config_last_holder_guard();
--> statement-breakpoint

-- 5. Grant, edit and revoke a whole-group role from Access › Users.
CREATE FUNCTION app.reward_group_grant_save(p_user uuid, p_role text, p_active boolean, p_expected integer,
 p_valid_from date, p_valid_to date, p_reason text, p_legacy uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); today date:=timezone('Asia/Kuala_Lumpur',now())::date;
 why text:=btrim(p_reason); prior public.reward_group_role_grant; saved public.reward_group_role_grant; legacy public.reward_setup_grant;
 action text; holder text; role_label text; before_line text; after_line text; change_id uuid; next_from date;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.principal_snapshot_current(),false) OR NOT coalesce(app.reward_not_viewing_as(),false) THEN
  RAISE EXCEPTION 'Rewards whole-group role authority required' USING ERRCODE='42501'; END IF;
 IF p_user IS NULL OR p_role IS NULL OR p_role NOT IN('gr','ctro','hr_admin','ec') OR p_active IS NULL OR p_expected IS NULL OR p_expected<0
  OR why IS NULL OR char_length(why) NOT BETWEEN 10 AND 2000 OR (p_valid_to IS NOT NULL AND p_valid_from IS NOT NULL AND p_valid_to<p_valid_from)
  OR (p_legacy IS NOT NULL AND NOT p_active) THEN
  RAISE EXCEPTION 'Select a valid role and provide a reason' USING ERRCODE='22023'; END IF;
 -- Group Rewards, CTRO and HR Admin: a holder of any of the three or a group administrator. Executive Chairman: a
 -- group administrator, as before.
 IF NOT (CASE WHEN p_role='ec' THEN coalesce(app.is_group_admin(),false) ELSE coalesce(app.reward_full_config_admin(),false) END) THEN
  RAISE EXCEPTION 'Rewards whole-group role authority required' USING ERRCODE='42501'; END IF;
 -- Never oneself: the same login or another login of the same person.
 IF p_user=actor OR EXISTS(SELECT 1 FROM public.app_user a JOIN public.app_user b ON b.person_id=a.person_id AND b.tenant_id=a.tenant_id
   WHERE a.id=actor AND a.tenant_id=t AND a.person_id IS NOT NULL AND b.id=p_user) THEN
  RAISE EXCEPTION 'You cannot add or widen your own Rewards access' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text || ':' || p_user::text || ':' || p_role, 2250));
 SELECT * INTO prior FROM public.reward_group_role_grant WHERE tenant_id=t AND user_id=p_user AND role=p_role FOR UPDATE;
 IF coalesce(prior.revision,0)<>p_expected THEN RAISE EXCEPTION 'This Rewards grant changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 IF p_active AND NOT app.reward_group_person_eligible(p_user) THEN RAISE EXCEPTION 'Select an eligible employee in this group' USING ERRCODE='22023'; END IF;
 -- A start date is kept when not given (a grant from before dated validity stays open from the start).
 next_from:=CASE WHEN p_valid_from IS NOT NULL THEN p_valid_from WHEN prior.user_id IS NOT NULL THEN prior.valid_from ELSE today END;
 IF p_valid_to IS NOT NULL AND next_from IS NOT NULL AND p_valid_to<next_from THEN RAISE EXCEPTION 'Select a valid role and provide a reason' USING ERRCODE='22023'; END IF;
 IF p_legacy IS NOT NULL THEN
  SELECT * INTO legacy FROM public.reward_setup_grant s WHERE s.id=p_legacy AND s.tenant_id=t AND s.user_id=p_user AND s.role=p_role
   AND s.company_id IS NOT NULL AND s.active FOR UPDATE;
  IF legacy.id IS NULL THEN RAISE EXCEPTION 'This Rewards grant changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 END IF;
 -- Nothing to change: the same state and dates, or revoking a grant that never existed.
 IF prior.user_id IS NULL AND NOT p_active AND legacy.id IS NULL
  OR prior.user_id IS NOT NULL AND prior.active=p_active AND prior.valid_from IS NOT DISTINCT FROM next_from AND prior.valid_to IS NOT DISTINCT FROM p_valid_to AND legacy.id IS NULL THEN
  RETURN jsonb_build_object('revision',coalesce(prior.revision,0),'changed',false);
 END IF;
 INSERT INTO public.reward_group_role_grant(tenant_id,user_id,role,active,revision,valid_from,valid_to,reason,created_by)
 VALUES(t,p_user,p_role,p_active,p_expected+1,next_from,p_valid_to,why,actor)
 ON CONFLICT(tenant_id,user_id,role) DO UPDATE SET active=excluded.active,revision=excluded.revision,valid_from=excluded.valid_from,
  valid_to=excluded.valid_to,reason=excluded.reason,created_by=coalesce(public.reward_group_role_grant.created_by,excluded.created_by)
 RETURNING * INTO saved;
 IF legacy.id IS NOT NULL THEN
  UPDATE public.reward_setup_grant SET active=false,revision=revision+1,updated_at=now() WHERE id=legacy.id AND tenant_id=t;
 END IF;
 action:=CASE WHEN prior.user_id IS NULL OR (NOT prior.active AND saved.active) THEN 'granted' WHEN prior.active AND NOT saved.active THEN 'revoked' ELSE 'edited' END;
 role_label:=CASE p_role WHEN 'gr' THEN 'Group Rewards' WHEN 'ctro' THEN 'CTRO' WHEN 'hr_admin' THEN 'HR Admin' ELSE 'Executive Chairman' END;
 SELECT p.full_name INTO holder FROM public.app_user u JOIN public.person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id WHERE u.id=p_user AND u.tenant_id=t;
 before_line:=CASE WHEN legacy.id IS NOT NULL THEN 'Old set-up · company ' || coalesce((SELECT c.legal_name FROM public.company c WHERE c.id=legacy.company_id AND c.tenant_id=t),'') || ' · '
   || legacy.valid_from || ' – ' || coalesce(legacy.valid_to::text,'open') || '; ' ELSE '' END
  || CASE WHEN prior.user_id IS NULL THEN 'none' ELSE CASE WHEN prior.active THEN 'Active' ELSE 'Revoked' END || ' · Whole group · '
   || coalesce(prior.valid_from::text,'start') || ' – ' || coalesce(prior.valid_to::text,'open') END;
 after_line:=CASE WHEN saved.active THEN 'Active' ELSE 'Revoked' END || ' · Whole group · ' || coalesce(saved.valid_from::text,'start') || ' – ' || coalesce(saved.valid_to::text,'open');
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
 VALUES(t,'group_role',action,p_user,left(coalesce(holder,'Rewards user') || ' · ' || role_label || ' (whole group)',300),
  CASE WHEN legacy.id IS NULL THEN '{}'::uuid[] ELSE ARRAY[legacy.company_id] END,saved.revision::text,'user',actor,
  (SELECT a.person_id FROM public.app_user a WHERE a.id=actor AND a.tenant_id=t),why,action='revoked',1,
  jsonb_build_object('area','group_role','itemLabel',left(coalesce(holder,'Rewards user') || ' · ' || role_label || ' (whole group)',300),'changedCount',1,
   'affected','[]'::jsonb,'highImpact',CASE WHEN action='revoked' THEN '["remove-access"]'::jsonb ELSE '[]'::jsonb END,
   'lines',jsonb_build_array(jsonb_build_object('key',p_role,'label',role_label,'before',before_line,'after',after_line))),
  NULL,'{}',NULL) RETURNING id INTO change_id;
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'reward-access',p_user,'reward-access.whole-group-role.changed','user',actor,
  jsonb_build_object('role',p_role,'before',prior.active,'after',saved.active,'revision',saved.revision,'reason',why,
   'validFrom',saved.valid_from,'validTo',saved.valid_to,'beforeValidFrom',prior.valid_from,'beforeValidTo',prior.valid_to,'retiredSetupGrant',legacy.id));
 RETURN jsonb_build_object('revision',saved.revision,'changed',true,'changeId',change_id,'action',action,
  'label',left(coalesce(holder,'Rewards user') || ' · ' || role_label || ' (whole group)',300),'highImpact',action='revoked');
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_group_grant_save(uuid,text,boolean,integer,date,date,text,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_group_grant_save(uuid,text,boolean,integer,date,date,text,uuid) TO ai_hr_app;
--> statement-breakpoint
-- 8070's whole-group role writer keeps its signature and grant; it now goes through the one writer above (dates kept,
-- a new grant from today), so a change still writes exactly one Rewards change-log row.
CREATE OR REPLACE FUNCTION app.reward_save_group_role(
  wanted_user uuid, wanted_role text, wanted_active boolean, expected_revision integer, reason text
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  previous public.reward_group_role_grant;
  result jsonb;
BEGIN
  SELECT * INTO previous FROM public.reward_group_role_grant
    WHERE tenant_id = app.current_tenant_id() AND user_id = wanted_user AND role = wanted_role;
  result := app.reward_group_grant_save(wanted_user, wanted_role, wanted_active, expected_revision, NULL, previous.valid_to, reason, NULL);
  RETURN (result->>'revision')::integer;
END;
$$;
--> statement-breakpoint

-- 5b. The people the Users form offers for a whole-group role: logins of current employees, for a holder of full set-up
--     rights or a group administrator only (the same audience that may save); empty for everyone else. One bounded
--     statement; the save re-checks eligibility.
CREATE FUNCTION app.reward_group_grant_people() RETURNS TABLE(user_id uuid, name text, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH gate AS (SELECT (coalesce(app.reward_full_config_admin(),false) OR coalesce(app.is_group_admin(),false)) AND coalesce(app.reward_not_viewing_as(),false) AS ok,
   timezone('Asia/Kuala_Lumpur',now())::date AS today)
 SELECT u.id, p.full_name, p.primary_email
 FROM gate g CROSS JOIN public.app_user u JOIN public.person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id
 WHERE g.ok AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=u.tenant_id AND e.person_id=u.person_id AND e.hired_on<=g.today AND e.blacklisted_at IS NULL
   AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR g.today<=least(e.resignation_date,e.last_working_date,e.terminated_on)))
 ORDER BY p.full_name, u.id LIMIT 5000
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_group_grant_people() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_group_grant_people() TO ai_hr_app;
--> statement-breakpoint

-- 6. Revoke an old company-scoped set-up grant (shown "(old set-up)" in Access › Users).
CREATE FUNCTION app.reward_setup_grant_retire(p_id uuid, p_expected integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); why text:=btrim(p_reason); s public.reward_setup_grant;
 holder text; company_name text; label text; change_id uuid;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.principal_snapshot_current(),false) OR NOT coalesce(app.reward_full_config_admin(),false) THEN
  RAISE EXCEPTION 'Rewards whole-group role authority required' USING ERRCODE='42501'; END IF;
 IF p_id IS NULL OR p_expected IS NULL OR why IS NULL OR char_length(why) NOT BETWEEN 10 AND 2000 THEN
  RAISE EXCEPTION 'Select a valid role and provide a reason' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM public.reward_setup_grant g WHERE g.id=p_id AND g.tenant_id=t AND g.company_id IS NOT NULL AND g.active FOR UPDATE;
 IF s.id IS NULL OR s.revision<>p_expected THEN RAISE EXCEPTION 'This Rewards grant changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 IF s.user_id=actor OR EXISTS(SELECT 1 FROM public.app_user a JOIN public.app_user b ON b.person_id=a.person_id AND b.tenant_id=a.tenant_id
   WHERE a.id=actor AND a.tenant_id=t AND a.person_id IS NOT NULL AND b.id=s.user_id) THEN
  RAISE EXCEPTION 'You cannot add or widen your own Rewards access' USING ERRCODE='42501'; END IF;
 UPDATE public.reward_setup_grant SET active=false,revision=revision+1,updated_at=now() WHERE id=s.id AND tenant_id=t;
 SELECT p.full_name INTO holder FROM public.app_user u JOIN public.person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id WHERE u.id=s.user_id AND u.tenant_id=t;
 SELECT c.legal_name INTO company_name FROM public.company c WHERE c.id=s.company_id AND c.tenant_id=t;
 label:=left(coalesce(holder,'Rewards user') || ' · ' || CASE s.role WHEN 'gr' THEN 'Group Rewards' ELSE 'CTRO' END || ' · ' || coalesce(company_name,'company') || ' (old set-up)',300);
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
 VALUES(t,'group_role','revoked',s.user_id,label,ARRAY[s.company_id],(s.revision+1)::text,'user',actor,(SELECT a.person_id FROM public.app_user a WHERE a.id=actor AND a.tenant_id=t),
  why,true,1,jsonb_build_object('area','group_role','itemLabel',label,'changedCount',1,'affected','[]'::jsonb,'highImpact','["remove-access"]'::jsonb,
   'lines',jsonb_build_array(jsonb_build_object('key',s.role,'label',label,'before','Active · ' || s.valid_from || ' – ' || coalesce(s.valid_to::text,'open'),'after','Revoked'))),
  NULL,'{}',NULL) RETURNING id INTO change_id;
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'reward-access',s.user_id,'reward-access.setup-authority.changed','user',actor,
  jsonb_build_object('grantId',s.id,'role',s.role,'companyId',s.company_id,'before',true,'after',false,'revision',s.revision+1,'reason',why));
 RETURN jsonb_build_object('revision',s.revision+1,'changeId',change_id,'label',label,'highImpact',true,'companyId',s.company_id);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_setup_grant_retire(uuid,integer,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_setup_grant_retire(uuid,integer,text) TO ai_hr_app;
--> statement-breakpoint

-- 7. 8100 body of app.reward_org_seat_set with one marked b47378d2 change: clearing or changing a Company CEO / BU CEO is
--    refused when an open review of the scope would be left with no eligible holder of that role.
CREATE OR REPLACE FUNCTION app.reward_org_seat_set(p_cycle uuid,p_seat text,p_scope uuid,p_employment uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); before_id uuid; before_name text; after_name text; label text; companies uuid[]; changed integer:=0;
 units uuid[]; held uuid[]; lost uuid;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF p_seat IS NULL OR p_seat NOT IN('bu','bg','pbp') OR p_scope IS NULL OR p_today IS NULL THEN RAISE EXCEPTION 'invalid-seat' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 SELECT array_agg(DISTINCT u.company_id ORDER BY u.company_id) INTO companies FROM public.reward_unit u
  WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
   AND CASE WHEN p_seat='bg' THEN u.business_unit_id=p_scope ELSE u.company_id=p_scope END;
 IF companies IS NULL THEN RAISE EXCEPTION 'invalid-seat' USING ERRCODE='22023'; END IF;
 label:=CASE WHEN p_seat='bg' THEN (SELECT b.name FROM public.business_unit b WHERE b.id=p_scope AND b.tenant_id=t) ELSE (SELECT c.legal_name FROM public.company c WHERE c.id=p_scope AND c.tenant_id=t) END;
 IF p_employment IS NOT NULL THEN
  SELECT p.full_name INTO after_name FROM public.employment e JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t
   WHERE e.id=p_employment AND e.tenant_id=t AND e.hired_on<=p_today AND e.blacklisted_at IS NULL
    AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on));
  IF NOT FOUND THEN RAISE EXCEPTION 'inactive-employee' USING ERRCODE='22023'; END IF;
  -- b47378d2: a Company CEO or BU CEO named here becomes that person's Reward Desk access (projection below), so nobody
  -- names themselves (the Access self rule).
  IF p_seat IN('bu','bg') AND EXISTS(SELECT 1 FROM public.employment e JOIN public.app_user a ON a.person_id=e.person_id AND a.tenant_id=t
   WHERE e.id=p_employment AND e.tenant_id=t AND a.id=actor) THEN RAISE EXCEPTION 'self-seat' USING ERRCODE='22023'; END IF;
 END IF;
 SELECT s.employment_id,p.full_name INTO before_id,before_name FROM public.reward_org_seat s JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t
  JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t WHERE s.tenant_id=t AND s.cycle_id=p_cycle AND s.seat=p_seat AND s.scope_id=p_scope;
 IF before_id IS NOT DISTINCT FROM p_employment THEN
  RETURN jsonb_build_object('changed',false,'label',label,'companies',to_jsonb(companies),'before',before_name,'after',after_name);
 END IF;
 -- b47378d2: the open reviews of this scope that hold an eligible person in this role before the change.
 IF p_seat IN('bu','bg') THEN
  units:=ARRAY(SELECT u.id FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL
   AND u.status IN('draft','bg','gr','ctro','ec') AND CASE WHEN p_seat='bg' THEN u.business_unit_id=p_scope ELSE u.company_id=p_scope END);
  held:=ARRAY(SELECT DISTINCT m.unit_id FROM public.reward_member m WHERE m.tenant_id=t AND m.unit_id=ANY(units) AND m.role=p_seat
   AND app.reward_member_eligible_internal(m.id));
 END IF;
 IF p_employment IS NULL THEN
  DELETE FROM public.reward_org_seat WHERE tenant_id=t AND cycle_id=p_cycle AND seat=p_seat AND scope_id=p_scope;
 ELSE
  INSERT INTO public.reward_org_seat(tenant_id,cycle_id,seat,scope_id,employment_id,updated_by) VALUES(t,p_cycle,p_seat,p_scope,p_employment,actor)
  ON CONFLICT(tenant_id,cycle_id,seat,scope_id) DO UPDATE SET employment_id=EXCLUDED.employment_id,updated_by=EXCLUDED.updated_by,updated_at=now();
 END IF;
 GET DIAGNOSTICS changed=ROW_COUNT;
 -- b47378d2: Organisation & route owns who the Company CEO and BU CEO are; their Reward Desk access is projected onto the
 -- cycle's open reviews of this scope in the same transaction.
 IF changed>0 AND p_seat IN('bu','bg') THEN
  PERFORM app.reward_access_project(t,p_cycle,ARRAY(SELECT u.id FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle
   AND u.kind='annual' AND u.deleted_at IS NULL AND CASE WHEN p_seat='bg' THEN u.business_unit_id=p_scope ELSE u.company_id=p_scope END));
  -- b47378d2: an open review that had a Company CEO / BU CEO keeps one ("Add a replacement first"), as scope grants do.
  SELECT h INTO lost FROM unnest(held) h WHERE NOT EXISTS(SELECT 1 FROM public.reward_member m WHERE m.unit_id=h AND m.tenant_id=t AND m.role=p_seat
   AND app.reward_member_eligible_internal(m.id)) LIMIT 1;
  IF lost IS NOT NULL THEN RAISE EXCEPTION 'last-holder: %',p_seat USING ERRCODE='23514'; END IF;
 END IF;
 RETURN jsonb_build_object('changed',changed>0,'label',label,'companies',to_jsonb(companies),'before',before_name,'after',after_name);
END $$;
--> statement-breakpoint

-- 8. The nightly lapse of stale access requests (the 0681 staleness rule without the per-caller filter), owner only,
--    run per tenant by scripts/review-sweep.ts. Bounded per call; a system domain event per lapsed request.
CREATE FUNCTION app.reward_access_lapse_sweep(p_limit integer DEFAULT 500) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); n integer:=0;
BEGIN
 IF t IS NULL THEN RETURN 0; END IF;
 WITH stale AS (
  SELECT q.id FROM public.reward_access_request q WHERE q.tenant_id=t AND q.status='pending' AND (
   EXISTS(SELECT 1 FROM jsonb_each(q.unit_revisions) k LEFT JOIN public.reward_unit r ON r.id=k.key::uuid AND r.tenant_id=q.tenant_id
    WHERE r.id IS NULL OR r.deleted_at IS NOT NULL OR r.status<>'draft' OR r.revision<>k.value::text::int
     OR app.reward_access_members_snapshot(r.id) IS DISTINCT FROM q.before_members->k.key)
   OR EXISTS(SELECT 1 FROM jsonb_each_text(q.people_fingerprints) p
    WHERE p.value IS DISTINCT FROM app.reward_member_people_fingerprint(split_part(p.key,':',2)::uuid,split_part(p.key,':',1)::uuid)))
  ORDER BY q.requested_at,q.id LIMIT greatest(coalesce(p_limit,500),1) FOR UPDATE SKIP LOCKED
 ), lapsed AS (
  UPDATE public.reward_access_request q SET status='lapsed',decided_by=NULL,decided_at=now(),reason='Review or access changed'
  FROM stale s WHERE q.id=s.id RETURNING q.id,q.tenant_id,q.requested_by,q.changes
 ), logged AS (
  INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  SELECT l.tenant_id,'reward-access-request',l.id,'reward-access.lapsed','system',NULL,jsonb_build_object('requestedBy',l.requested_by,'changes',l.changes)
  FROM lapsed l RETURNING 1
 ) SELECT count(*) INTO n FROM logged;
 RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_lapse_sweep(integer) FROM PUBLIC,ai_hr_app;
