-- Board b47378d2 (approved 2 December 2026): Reward Desk › Access › Users. One owner per fact:
--  * Company CEO and BU CEO: reward_org_seat (Organisation & route, 7960) is the only owner. Their Reward Desk access is
--    a projection: reward_member rows with source 'org_route', written only by app.reward_access_project in the same
--    transaction as the seat change, onto the cycle's open reviews (draft and on the route). Login: employment, then
--    person, then the person's single unarchived app_user (never email); none or several logins is a coverage gap.
--  * PBP, Payroll and the BU CEO's authorised proxy: reward_scope_grant (new, per cycle): whole group (PBP, Payroll) or
--    named companies, or (proxy) named Business Units, with valid dates and Active / Inactive / Revoked. Projected the
--    same way with source 'scope_grant'. Whole-group Group Rewards, CTRO and Executive Chairman stay in
--    reward_group_role_grant (2250; its guard and audit belong to board 44c00a5d).
--  * reward_member.source 'access' (default) is every existing row: old per-review seats stay as history and keep their
--    existing writers. A row from another source is changed only by the projection (trigger below).
-- New table: RLS on, no policy, no application grant (the 7630 pattern); reached through the definers here. New
-- columns on reward_member: source (NOT NULL DEFAULT 'access', so every existing row is 'access') and scope_grant_id
-- (nullable). Replaced: app.reward_org_seat_set (7960 body plus the projection call and the self rule). No policy text
-- changes. Applies as the restricted ai_hr_owner.
CREATE TABLE public.reward_scope_grant(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 user_id uuid NOT NULL REFERENCES public.app_user(id),
 role text NOT NULL CHECK(role IN('pbp','payroll','bg')),
 covers_user_id uuid REFERENCES public.app_user(id),
 whole_group boolean NOT NULL DEFAULT false,
 company_ids uuid[] NOT NULL DEFAULT '{}',
 business_unit_ids uuid[] NOT NULL DEFAULT '{}',
 valid_from date NOT NULL,
 valid_to date,
 status text NOT NULL DEFAULT 'active' CHECK(status IN('active','inactive','revoked')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 reason text NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 10 AND 2000),
 updated_by uuid NOT NULL REFERENCES public.app_user(id),
 updated_at timestamp with time zone NOT NULL DEFAULT now(),
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id),
 CHECK(valid_to IS NULL OR valid_to>=valid_from),
 CHECK(covers_user_id IS DISTINCT FROM user_id),
 -- The BU CEO role here is only the authorised proxy: Business Units, a person covered and an end date.
 CHECK((role='bg')=(covers_user_id IS NOT NULL)),
 CHECK(role<>'bg' OR (valid_to IS NOT NULL AND NOT whole_group AND cardinality(company_ids)=0 AND cardinality(business_unit_ids)>0)),
 -- PBP and Payroll: the whole group or named companies, never both, never Business Units.
 CHECK(role='bg' OR (cardinality(business_unit_ids)=0 AND (whole_group<>(cardinality(company_ids)>0))))
);
--> statement-breakpoint
CREATE UNIQUE INDEX reward_scope_grant_live ON public.reward_scope_grant(tenant_id,cycle_id,user_id,role,coalesce(covers_user_id,'00000000-0000-0000-0000-000000000000'::uuid)) WHERE status<>'revoked';
--> statement-breakpoint
CREATE INDEX reward_scope_grant_user ON public.reward_scope_grant(tenant_id,user_id) WHERE status='active';
--> statement-breakpoint
ALTER TABLE public.reward_scope_grant ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_scope_grant FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.reward_member ADD COLUMN source text NOT NULL DEFAULT 'access' CHECK(source IN('access','org_route','scope_grant'));
--> statement-breakpoint
ALTER TABLE public.reward_member ADD COLUMN scope_grant_id uuid REFERENCES public.reward_scope_grant(id);
--> statement-breakpoint
-- Access writers (the access request apply, fixtures, legacy paths) never add, change or remove a projected row; they
-- keep writing 'access' rows. Only app.reward_access_project, running as the owner, turns the projection switch on.
CREATE FUNCTION app.reward_member_source_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF coalesce(current_setting('app.reward_access_projection',true),'')='on' AND current_user<>'ai_hr_app' THEN
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
 END IF;
 IF (TG_OP IN('UPDATE','DELETE') AND OLD.source<>'access') OR (TG_OP IN('INSERT','UPDATE') AND (NEW.source<>'access' OR NEW.scope_grant_id IS NOT NULL)) THEN
  RAISE EXCEPTION 'managed-elsewhere: this access comes from %', CASE coalesce(OLD.source,NEW.source) WHEN 'org_route' THEN 'Organisation & route' ELSE 'the Access user table' END USING ERRCODE='42501';
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_member_source_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER reward_member_source_guard BEFORE INSERT OR UPDATE OR DELETE ON public.reward_member FOR EACH ROW EXECUTE FUNCTION app.reward_member_source_guard();
--> statement-breakpoint
-- The 0681 confidentiality floor refresh body for a projection: the same per-entry rule, called only by the projection
-- (no grant) for draft reviews whose BU CEO seats changed. The 0681 function refuses anyone but the company HR
-- administrator, while Organisation & route and the Access table are changed by Group Rewards.
CREATE FUNCTION app.reward_access_projection_confidentiality(wanted_unit uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u public.reward_unit;e public.reward_entry;floor record;next_source jsonb;next_facts jsonb;current_rank int;old_rank int;new_rank int;next_conf text;
BEGIN
 SELECT * INTO u FROM public.reward_unit WHERE id=wanted_unit;
 IF u.id IS NULL OR u.status<>'draft' OR u.deleted_at IS NOT NULL THEN RETURN; END IF;
 FOR e IN SELECT * FROM public.reward_entry x WHERE x.unit_id=u.id AND x.tenant_id=u.tenant_id AND COALESCE(x.source->>'leftOn','')='' LOOP
 SELECT * INTO floor FROM app.reward_confidentiality_floors(u.id,ARRAY[e.employment_id],u.snapshot_date);
 IF e.source->>'confidentialityFloor' IS NOT DISTINCT FROM floor.level AND e.source->'confidentialityReason'->>'managerEmploymentId' IS NOT DISTINCT FROM floor.manager_employment_id::text THEN CONTINUE; END IF;
 next_source:=e.source-ARRAY['confidentialityFloor','confidentialityReason'];
 IF floor.level IS NOT NULL THEN next_source:=next_source||jsonb_build_object('confidentialityFloor',floor.level,'confidentialityReason',jsonb_build_object('seat',floor.level,'managerEmploymentId',floor.manager_employment_id)); END IF;
 current_rank:=CASE e.facts->>'confidentiality' WHEN 'ec' THEN 2 WHEN 'bg' THEN 1 ELSE 0 END;
 old_rank:=CASE e.source->>'confidentialityFloor' WHEN 'ec' THEN 2 WHEN 'bg' THEN 1 ELSE 0 END;
 new_rank:=CASE floor.level WHEN 'ec' THEN 2 WHEN 'bg' THEN 1 ELSE 0 END;
 next_conf:=CASE greatest(CASE WHEN current_rank>old_rank THEN current_rank ELSE 0 END,new_rank) WHEN 2 THEN 'ec' WHEN 1 THEN 'bg' ELSE 'standard' END;
 next_facts:=jsonb_set(e.facts,'{confidentiality}',to_jsonb(next_conf));
 IF next_conf IS DISTINCT FROM e.facts->>'confidentiality' THEN next_facts:=jsonb_set(next_facts,'{reviewed}','false'::jsonb); END IF;
 UPDATE public.reward_entry SET source=next_source,facts=next_facts,updated_at=now() WHERE id=e.id;
 END LOOP;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_projection_confidentiality(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The projection. Set-wise for the cycle's open annual reviews (draft, BU CEO, Group Rewards, CTRO, Executive Chairman;
-- p_units narrows it): the rows Organisation & route (Company CEO per company, BU CEO per Business Unit) and the active
-- scope grants imply, against the projected rows present. One statement removes the projected rows no longer implied
-- and writes the implied ones (adopting an identical old 'access' row). Approved, posted and closed reviews keep the
-- people who acted on them. Owner only (no grant): called by the definers below, the unit-creation trigger and the
-- nightly leaver sweep. Returns the number of rows written or removed.
CREATE FUNCTION app.reward_access_project(p_tenant uuid,p_cycle uuid,p_units uuid[] DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE day date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date; moved integer:=0; refresh uuid[]; k uuid;
BEGIN
 IF p_tenant IS NULL OR p_cycle IS NULL THEN RETURN 0; END IF;
 PERFORM set_config('app.reward_access_projection','on',true);
 WITH target AS (
  SELECT u.id,u.company_id,u.business_unit_id,u.status FROM public.reward_unit u
  WHERE u.tenant_id=p_tenant AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL
   AND u.status IN('draft','bg','gr','ctro','ec') AND (p_units IS NULL OR u.id=ANY(p_units))
 ), login AS (
  SELECT a.person_id,(array_agg(a.id))[1] AS user_id FROM public.app_user a
  WHERE a.tenant_id=p_tenant AND a.person_id IS NOT NULL AND a.archived_at IS NULL
  GROUP BY a.person_id HAVING count(*)=1
 ), org AS (
  SELECT tg.id AS unit_id,l.user_id,s.seat AS role,NULL::uuid AS grant_id,NULL::uuid AS covers,
   (s.updated_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS valid_from,NULL::date AS valid_to,'org_route'::text AS source,0 AS rank
  FROM public.reward_org_seat s
  JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=p_tenant AND e.blacklisted_at IS NULL
   AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR day<=least(e.resignation_date,e.last_working_date,e.terminated_on))
  JOIN login l ON l.person_id=e.person_id
  JOIN target tg ON (s.seat='bu' AND tg.company_id=s.scope_id) OR (s.seat='bg' AND tg.business_unit_id=s.scope_id)
  WHERE s.tenant_id=p_tenant AND s.cycle_id=p_cycle AND s.seat IN('bu','bg')
 ), granted AS (
  SELECT tg.id AS unit_id,g.user_id,g.role,g.id AS grant_id,g.covers_user_id AS covers,g.valid_from,g.valid_to,'scope_grant'::text AS source,1 AS rank
  FROM public.reward_scope_grant g
  JOIN public.app_user a ON a.id=g.user_id AND a.tenant_id=g.tenant_id AND a.archived_at IS NULL
  JOIN target tg ON g.whole_group OR tg.company_id=ANY(g.company_ids) OR tg.business_unit_id=ANY(g.business_unit_ids)
  WHERE g.tenant_id=p_tenant AND g.cycle_id=p_cycle AND g.status='active'
 ), desired AS (
  SELECT DISTINCT ON (unit_id,user_id,role) * FROM (SELECT * FROM org UNION ALL SELECT * FROM granted) x ORDER BY unit_id,user_id,role,rank
 ), removed AS (
  DELETE FROM public.reward_member m USING target tg
  WHERE m.unit_id=tg.id AND m.tenant_id=p_tenant AND m.source<>'access'
   AND NOT EXISTS(SELECT 1 FROM desired d WHERE d.unit_id=m.unit_id AND d.user_id=m.user_id AND d.role=m.role)
  RETURNING m.unit_id,m.role
 ), written AS (
  INSERT INTO public.reward_member(tenant_id,unit_id,user_id,role,valid_from,valid_to,covers_user_id,source,scope_grant_id)
  SELECT p_tenant,d.unit_id,d.user_id,d.role,d.valid_from,d.valid_to,d.covers,d.source,d.grant_id FROM desired d
  ON CONFLICT(unit_id,user_id,role) DO UPDATE SET source=EXCLUDED.source,scope_grant_id=EXCLUDED.scope_grant_id,
   valid_from=EXCLUDED.valid_from,valid_to=EXCLUDED.valid_to,covers_user_id=EXCLUDED.covers_user_id
  WHERE (reward_member.source,reward_member.scope_grant_id,reward_member.valid_from,reward_member.valid_to,reward_member.covers_user_id)
   IS DISTINCT FROM (EXCLUDED.source,EXCLUDED.scope_grant_id,EXCLUDED.valid_from,EXCLUDED.valid_to,EXCLUDED.covers_user_id)
  RETURNING unit_id,role
 ), moved_rows AS (SELECT unit_id,role FROM removed UNION ALL SELECT unit_id,role FROM written)
 SELECT count(*),ARRAY(SELECT DISTINCT r.unit_id FROM moved_rows r JOIN target tg ON tg.id=r.unit_id WHERE r.role='bg' AND tg.status='draft' ORDER BY 1)
 INTO moved,refresh FROM moved_rows;
 -- BU CEO seats set the confidentiality floor of their reports on draft reviews (as an access change does).
 FOREACH k IN ARRAY coalesce(refresh,'{}'::uuid[]) LOOP PERFORM app.reward_access_projection_confidentiality(k); END LOOP;
 PERFORM set_config('app.reward_access_projection','',true);
 RETURN moved;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_project(uuid,uuid,uuid[]) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- A review created later in the cycle (any creator, including the purpose-owned uploaded-awards creator) receives the
-- cycle's Organisation & route and scope-grant access in the creating transaction.
CREATE FUNCTION app.reward_unit_access_projection() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE c record;
BEGIN
 FOR c IN SELECT n.tenant_id,n.cycle_id,array_agg(n.id ORDER BY n.id) AS units FROM created n
  WHERE n.kind='annual' AND n.deleted_at IS NULL
   AND (EXISTS(SELECT 1 FROM public.reward_org_seat s WHERE s.tenant_id=n.tenant_id AND s.cycle_id=n.cycle_id AND s.seat IN('bu','bg'))
    OR EXISTS(SELECT 1 FROM public.reward_scope_grant g WHERE g.tenant_id=n.tenant_id AND g.cycle_id=n.cycle_id AND g.status='active'))
  GROUP BY n.tenant_id,n.cycle_id LOOP
  PERFORM app.reward_access_project(c.tenant_id,c.cycle_id,c.units);
 END LOOP;
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_unit_access_projection() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER reward_unit_access_projection AFTER INSERT ON public.reward_unit REFERENCING NEW TABLE AS created FOR EACH STATEMENT EXECUTE FUNCTION app.reward_unit_access_projection();

--> statement-breakpoint
-- Who may change a scope grant: the whole group needs full Rewards set-up rights (Group Rewards, CTRO or HR Admin for the
-- whole group, or a group administrator, app.reward_full_config_admin); named companies need, for every company before
-- and after the change, that or access management of a review of that company in the cycle (its HR administrator, or a
-- Group Rewards / CTRO seat; app.reward_access_manage). Never one's own access; never while viewing as someone else.
CREATE FUNCTION app.reward_scope_grant_allowed(p_cycle uuid,p_whole_group boolean,p_companies uuid[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false) AND coalesce(app.principal_snapshot_current(),false)
  AND (coalesce(app.reward_full_config_admin(),false) OR coalesce(app.is_group_admin(),false)
   OR (NOT coalesce(p_whole_group,false) AND cardinality(coalesce(p_companies,'{}'))>0 AND NOT EXISTS(
    SELECT 1 FROM unnest(p_companies) c(id) WHERE NOT EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=app.current_tenant_id()
     AND u.cycle_id=p_cycle AND u.company_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL AND app.reward_access_manage(u.id)))))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_scope_grant_allowed(uuid,boolean,uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_scope_grant_allowed(uuid,boolean,uuid[]) TO ai_hr_app;
--> statement-breakpoint
-- Add or change one scope grant (p_id NULL and p_expected 0 to add). Serialised per cycle and behind the access barrier.
-- Validates the person (an active employee's login; any person for Inactive / Revoked), the scope (companies or Business
-- Units of live annual reviews of the cycle) and, for a proxy, that the person covered is the Business Unit's BU CEO in
-- Organisation & route. Then writes, projects, and refuses ('last-holder', "Add a replacement first") when a required
-- role (Payroll; the BU CEO) of an open review loses its last eligible holder. One Rewards change-log row (Activity) and
-- one domain event; the caller appends the co-administrator notice. Returns the grant, its companies before and after,
-- the companies of its scope, the change-log row and the reviews reached.
CREATE FUNCTION app.reward_scope_grant_save(p_id uuid,p_expected integer,p_cycle uuid,p_user uuid,p_role text,p_covers uuid,
 p_whole_group boolean,p_companies uuid[],p_units uuid[],p_valid_from date,p_valid_to date,p_status text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); day date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
 prior public.reward_scope_grant; saved public.reward_scope_grant; why text:=btrim(p_reason); companies uuid[]; old_companies uuid[]:='{}';
 units uuid[]; held text[]; lost text; reached integer; label text; line_after text; change_id uuid;
BEGIN
 IF t IS NULL OR actor IS NULL THEN RAISE EXCEPTION 'Rewards access authority required' USING ERRCODE='42501'; END IF;
 IF p_cycle IS NULL OR p_user IS NULL OR p_role IS NULL OR p_role NOT IN('pbp','payroll','bg') OR p_status IS NULL OR p_status NOT IN('active','revoked')
  OR p_valid_from IS NULL OR (p_valid_to IS NOT NULL AND p_valid_to<p_valid_from) OR why IS NULL OR char_length(why) NOT BETWEEN 10 AND 2000
  OR p_expected IS NULL OR p_expected<0 THEN RAISE EXCEPTION 'invalid-grant' USING ERRCODE='22023'; END IF;
 IF p_role='bg' AND (p_covers IS NULL OR p_valid_to IS NULL OR coalesce(p_whole_group,false) OR cardinality(coalesce(p_units,'{}'))=0 OR cardinality(coalesce(p_companies,'{}'))>0)
  OR p_role<>'bg' AND (p_covers IS NOT NULL OR cardinality(coalesce(p_units,'{}'))>0 OR coalesce(p_whole_group,false)=(cardinality(coalesce(p_companies,'{}'))>0))
  THEN RAISE EXCEPTION 'invalid-scope' USING ERRCODE='22023'; END IF;
 IF p_user=actor OR p_covers=actor THEN RAISE EXCEPTION 'You cannot add or widen your own Rewards access' USING ERRCODE='42501'; END IF;
 PERFORM app.access_workforce_write_lock();
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid-scope' USING ERRCODE='22023'; END IF;
 IF p_id IS NULL THEN
  IF p_expected<>0 THEN RAISE EXCEPTION 'This access changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 ELSE
  SELECT * INTO prior FROM public.reward_scope_grant WHERE id=p_id AND tenant_id=t FOR UPDATE;
  IF prior.id IS NULL OR prior.revision<>p_expected THEN RAISE EXCEPTION 'This access changed. Reload before saving.' USING ERRCODE='40001'; END IF;
  IF prior.cycle_id<>p_cycle OR prior.user_id<>p_user OR prior.role<>p_role OR prior.covers_user_id IS DISTINCT FROM p_covers OR prior.status='revoked'
   THEN RAISE EXCEPTION 'invalid-grant' USING ERRCODE='22023'; END IF;
  old_companies:=CASE WHEN prior.whole_group THEN ARRAY(SELECT DISTINCT u.company_id FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL)
   WHEN prior.role='bg' THEN ARRAY(SELECT DISTINCT u.company_id FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.business_unit_id=ANY(prior.business_unit_ids))
   ELSE prior.company_ids END;
 END IF;
 -- Every named company or Business Unit has a live annual review of the cycle.
 IF EXISTS(SELECT 1 FROM unnest(coalesce(p_companies,'{}')) c(id) WHERE NOT EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.company_id=c.id))
  OR EXISTS(SELECT 1 FROM unnest(coalesce(p_units,'{}')) b(id) WHERE NOT EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.business_unit_id=b.id))
  THEN RAISE EXCEPTION 'invalid-scope' USING ERRCODE='22023'; END IF;
 companies:=CASE WHEN coalesce(p_whole_group,false) THEN ARRAY(SELECT DISTINCT u.company_id FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL)
  WHEN p_role='bg' THEN ARRAY(SELECT DISTINCT u.company_id FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.business_unit_id=ANY(p_units))
  ELSE (SELECT array_agg(DISTINCT c) FROM unnest(p_companies) c) END;
 IF NOT app.reward_scope_grant_allowed(p_cycle,coalesce(p_whole_group,false) OR coalesce(prior.whole_group,false),ARRAY(SELECT DISTINCT x FROM unnest(companies||old_companies) x)) THEN
  RAISE EXCEPTION 'Rewards access authority for these companies is required' USING ERRCODE='42501'; END IF;
 IF p_status='active' AND NOT EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=p_user AND u.tenant_id=t AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
  THEN RAISE EXCEPTION 'Choose an active existing login account in this tenant' USING ERRCODE='22023'; END IF;
 IF p_status='active' AND NOT app.reward_group_person_eligible(p_user) THEN RAISE EXCEPTION 'Choose an active employee' USING ERRCODE='22023'; END IF;
 -- A proxy covers the BU CEO named in Organisation & route for each chosen Business Unit.
 IF p_role='bg' AND EXISTS(SELECT 1 FROM unnest(p_units) b(id) WHERE NOT EXISTS(SELECT 1 FROM public.reward_org_seat s
   JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t JOIN public.app_user a ON a.person_id=e.person_id AND a.tenant_id=t
   WHERE s.tenant_id=t AND s.cycle_id=p_cycle AND s.seat='bg' AND s.scope_id=b.id AND a.id=p_covers))
  THEN RAISE EXCEPTION 'proxy' USING ERRCODE='22023'; END IF;
 units:=ARRAY(SELECT u.id FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL
  AND u.status IN('draft','bg','gr','ctro','ec') AND u.company_id=ANY(companies||old_companies) ORDER BY u.id);
 -- Required roles held on each open review before the change (Payroll and BU CEO are the ones a scope grant can hold).
 held:=ARRAY(SELECT DISTINCT m.unit_id::text||':'||m.role FROM public.reward_member m
  WHERE m.tenant_id=t AND m.unit_id=ANY(units) AND m.role IN('payroll','bg') AND app.reward_member_eligible_internal(m.id));
 IF p_id IS NULL THEN
  INSERT INTO public.reward_scope_grant(tenant_id,cycle_id,user_id,role,covers_user_id,whole_group,company_ids,business_unit_ids,valid_from,valid_to,status,revision,reason,updated_by)
  VALUES(t,p_cycle,p_user,p_role,p_covers,coalesce(p_whole_group,false),CASE WHEN p_role='bg' OR coalesce(p_whole_group,false) THEN '{}' ELSE companies END,
   CASE WHEN p_role='bg' THEN (SELECT array_agg(DISTINCT b) FROM unnest(p_units) b) ELSE '{}' END,p_valid_from,p_valid_to,p_status,1,why,actor) RETURNING * INTO saved;
 ELSE
  UPDATE public.reward_scope_grant SET whole_group=coalesce(p_whole_group,false),
   company_ids=CASE WHEN p_role='bg' OR coalesce(p_whole_group,false) THEN '{}' ELSE companies END,
   business_unit_ids=CASE WHEN p_role='bg' THEN (SELECT array_agg(DISTINCT b) FROM unnest(p_units) b) ELSE '{}' END,
   valid_from=p_valid_from,valid_to=p_valid_to,status=p_status,revision=revision+1,reason=why,updated_by=actor,updated_at=now()
  WHERE id=p_id RETURNING * INTO saved;
 END IF;
 reached:=app.reward_access_project(t,p_cycle,units);
 SELECT split_part(h,':',2) INTO lost FROM unnest(held) h
  WHERE NOT EXISTS(SELECT 1 FROM public.reward_member m WHERE m.unit_id=split_part(h,':',1)::uuid AND m.tenant_id=t AND m.role=split_part(h,':',2) AND app.reward_member_eligible_internal(m.id))
  ORDER BY 1 LIMIT 1;
 IF lost IS NOT NULL THEN RAISE EXCEPTION 'last-holder: %',lost USING ERRCODE='23514'; END IF;
 -- Activity: one Rewards change-log row (area access, the grant as its item) in this transaction. Written here because
 -- app.reward_config_change_record admits an 'access' row only for an applied access request.
 label:='Rewards access · '||coalesce((SELECT p.full_name FROM public.app_user a JOIN public.person p ON p.id=a.person_id AND p.tenant_id=a.tenant_id WHERE a.id=p_user AND a.tenant_id=t),'User')
  ||' · '||CASE p_role WHEN 'pbp' THEN 'PBP' WHEN 'payroll' THEN 'Payroll' ELSE 'BU CEO proxy' END;
 line_after:=CASE WHEN saved.status='revoked' THEN 'Revoked' ELSE CASE WHEN saved.whole_group THEN 'Whole group' WHEN p_role='bg' THEN cardinality(saved.business_unit_ids)||' Business Unit(s)'
  ELSE cardinality(saved.company_ids)||' company(ies)' END||' · '||saved.valid_from||' – '||coalesce(saved.valid_to::text,'open') END;
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
 VALUES(t,'access',CASE WHEN prior.id IS NULL THEN 'scope-granted' WHEN saved.status='revoked' THEN 'scope-revoked' ELSE 'scope-changed' END,saved.id,label,
  ARRAY(SELECT DISTINCT x FROM unnest(companies||old_companies) x ORDER BY 1),NULL,'user',actor,(SELECT a.person_id FROM public.app_user a WHERE a.id=actor AND a.tenant_id=t),why,
  saved.status='revoked',1,jsonb_build_object('area','access','itemLabel',label,'changedCount',1,'affected','[]'::jsonb,
   'highImpact',CASE WHEN saved.status='revoked' THEN '["remove-access"]'::jsonb ELSE '[]'::jsonb END,
   'lines',jsonb_build_array(jsonb_build_object('key',p_role||':'||p_user,'label',label,'before',CASE WHEN prior.id IS NULL THEN NULL ELSE 'Previous scope' END,'after',line_after))),
  NULL,'{}',NULL) RETURNING id INTO change_id;
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'reward-access',p_user,'reward-access.scope-grant.changed','user',actor,jsonb_build_object('grantId',saved.id,'cycleId',p_cycle,'role',p_role,
  'before',CASE WHEN prior.id IS NULL THEN NULL ELSE jsonb_build_object('status',prior.status,'wholeGroup',prior.whole_group,'companyIds',prior.company_ids,'businessUnitIds',prior.business_unit_ids,'validFrom',prior.valid_from,'validTo',prior.valid_to) END,
  'after',jsonb_build_object('status',saved.status,'wholeGroup',saved.whole_group,'companyIds',saved.company_ids,'businessUnitIds',saved.business_unit_ids,'validFrom',saved.valid_from,'validTo',saved.valid_to),
  'revision',saved.revision,'reason',why));
 RETURN jsonb_build_object('id',saved.id,'revision',saved.revision,'companies',to_jsonb(ARRAY(SELECT DISTINCT x FROM unnest(companies||old_companies) x ORDER BY 1)),
  'scope',to_jsonb(ARRAY(SELECT DISTINCT x FROM unnest(companies) x ORDER BY 1)),'changed',reached,'changeId',change_id,'label',label,'highImpact',saved.status='revoked');
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_scope_grant_save(uuid,integer,uuid,uuid,text,uuid,boolean,uuid[],uuid[],date,date,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_scope_grant_save(uuid,integer,uuid,uuid,text,uuid,boolean,uuid[],uuid[],date,date,text,text) TO ai_hr_app;

--> statement-breakpoint
-- The Access Users table's one read for a cycle: scope grants and the Organisation & route Company CEO / BU CEO seats with
-- names, scopes, the resolved login and status. Full set-up rights see the whole group; anyone else who manages access
-- of a review in the cycle sees the rows touching those companies; everyone else gets empty lists.
CREATE FUNCTION app.reward_access_scope_rows(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH t AS (SELECT app.current_tenant_id() AS id,(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS day,
   app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false) AND coalesce(app.principal_snapshot_current(),false) AS live,
   coalesce(app.reward_full_config_admin(),false) OR coalesce(app.is_group_admin(),false) AS full),
 units AS (SELECT u.id,u.company_id,u.business_unit_id,app.reward_access_manage(u.id) AS manage FROM public.reward_unit u,t
   WHERE u.tenant_id=t.id AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND t.live),
 managed AS (SELECT DISTINCT company_id FROM units,t WHERE t.full OR units.manage),
 login AS (SELECT a.person_id,count(*) AS logins,(array_agg(a.id))[1] AS user_id FROM public.app_user a,t
   WHERE a.tenant_id=t.id AND a.person_id IS NOT NULL AND a.archived_at IS NULL GROUP BY a.person_id),
 bu_name AS (SELECT b.id,coalesce(nullif(trim(b.name),''),b.code) AS name FROM public.business_unit b,t WHERE b.tenant_id=t.id AND b.id IN(SELECT business_unit_id FROM units)),
 grants AS (
  SELECT g.*,ARRAY(SELECT DISTINCT u.company_id FROM units u WHERE g.whole_group OR u.company_id=ANY(g.company_ids) OR u.business_unit_id=ANY(g.business_unit_ids)) AS reach
  FROM public.reward_scope_grant g,t WHERE g.tenant_id=t.id AND g.cycle_id=p_cycle AND t.live),
 org AS (
  SELECT s.*,e.person_id,p.full_name,p.primary_email,
   e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR t.day<=least(e.resignation_date,e.last_working_date,e.terminated_on)) AS employed,
   ARRAY(SELECT DISTINCT u.company_id FROM units u WHERE (s.seat='bu' AND u.company_id=s.scope_id) OR (s.seat='bg' AND u.business_unit_id=s.scope_id)) AS reach
  FROM t CROSS JOIN public.reward_org_seat s
  JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t.id
  JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t.id
  WHERE s.tenant_id=t.id AND s.cycle_id=p_cycle AND s.seat IN('bu','bg') AND t.live)
 SELECT jsonb_build_object(
  'grants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',g.id,'userId',g.user_id,'name',p.full_name,'email',p.primary_email,'role',g.role,
     'coversUserId',g.covers_user_id,'coversName',cp.full_name,'wholeGroup',g.whole_group,
     'companies',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.legal_name) ORDER BY c.legal_name,c.id) FROM public.company c WHERE c.id=ANY(g.company_ids) AND c.tenant_id=g.tenant_id),'[]'),
     'units',coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) ORDER BY b.name,b.id) FROM bu_name b WHERE b.id=ANY(g.business_unit_ids)),'[]'),
     'validFrom',g.valid_from,'validTo',g.valid_to,'status',g.status,'revision',g.revision,'reason',g.reason,
     'eligible',app.reward_group_person_eligible(g.user_id)) ORDER BY g.role,p.full_name,g.id)
    FROM grants g JOIN public.app_user a ON a.id=g.user_id AND a.tenant_id=g.tenant_id LEFT JOIN public.person p ON p.id=a.person_id AND p.tenant_id=g.tenant_id
     LEFT JOIN public.app_user ca ON ca.id=g.covers_user_id AND ca.tenant_id=g.tenant_id LEFT JOIN public.person cp ON cp.id=ca.person_id AND cp.tenant_id=g.tenant_id,t
    WHERE t.full OR g.reach && ARRAY(SELECT company_id FROM managed)),'[]'),
  'org',coalesce((SELECT jsonb_agg(jsonb_build_object('seat',o.seat,'scopeId',o.scope_id,
     'scopeName',CASE WHEN o.seat='bg' THEN (SELECT b.name FROM bu_name b WHERE b.id=o.scope_id) ELSE (SELECT c.legal_name FROM public.company c WHERE c.id=o.scope_id AND c.tenant_id=o.tenant_id) END,
     'name',o.full_name,'email',o.primary_email,'employed',o.employed,'since',(o.updated_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date,
     'userId',CASE WHEN l.logins=1 THEN l.user_id END,'logins',coalesce(l.logins,0)) ORDER BY o.seat DESC,o.full_name,o.scope_id)
    FROM org o LEFT JOIN login l ON l.person_id=o.person_id,t WHERE t.full OR o.reach && ARRAY(SELECT company_id FROM managed)),'[]'))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_scope_rows(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_access_scope_rows(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Leavers (People Management): a scope grant whose holder is no longer an active employee with a usable login turns
-- Inactive (its history and reason are kept; read-time suspension stays in force as defence in depth), and every open
-- cycle of the tenant is re-projected, which also drops Organisation & route access of a Company CEO / BU CEO who left.
-- Run once per tenant by the nightly maintenance pass (scripts/review-sweep.ts) through the owner connection; no
-- application grant. Bounded: at most p_limit grants per call (the caller repeats until none is left).
CREATE FUNCTION app.reward_access_leaver_sweep(p_limit integer DEFAULT 500) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); gone integer:=0; projected integer:=0; c uuid;
BEGIN
 IF t IS NULL THEN RETURN jsonb_build_object('deactivated',0,'projected',0); END IF;
 WITH leaver AS (
  SELECT g.id FROM public.reward_scope_grant g WHERE g.tenant_id=t AND g.status='active' AND NOT app.reward_group_person_eligible(g.user_id)
  ORDER BY g.id LIMIT greatest(coalesce(p_limit,500),1) FOR UPDATE SKIP LOCKED
 ), changed AS (
  UPDATE public.reward_scope_grant g SET status='inactive',revision=g.revision+1,updated_at=now() FROM leaver l WHERE g.id=l.id
  RETURNING g.id,g.user_id,g.cycle_id,g.role,g.revision
 ), logged AS (
  INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  SELECT t,'reward-access',x.user_id,'reward-access.scope-grant.changed','system',NULL,
   jsonb_build_object('grantId',x.id,'cycleId',x.cycle_id,'role',x.role,'before',jsonb_build_object('status','active'),'after',jsonb_build_object('status','inactive'),
    'revision',x.revision,'reason','Left the organisation (People Management)')
  FROM changed x RETURNING 1
 ) SELECT count(*) INTO gone FROM logged;
 FOR c IN SELECT DISTINCT u.cycle_id FROM public.reward_unit u WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL
  AND u.status IN('draft','bg','gr','ctro','ec') ORDER BY 1 LOOP
  projected:=projected+app.reward_access_project(t,c,NULL);
 END LOOP;
 RETURN jsonb_build_object('deactivated',gone,'projected',projected);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_leaver_sweep(integer) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 7960 body of app.reward_org_seat_set with two marked b47378d2 changes: the self rule for Company CEO / BU CEO, and the
-- projection of the changed seat onto the cycle's open reviews in the same transaction.
CREATE OR REPLACE FUNCTION app.reward_org_seat_set(p_cycle uuid,p_seat text,p_scope uuid,p_employment uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); before_id uuid; before_name text; after_name text; label text; companies uuid[]; changed integer:=0;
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
 END IF;
 RETURN jsonb_build_object('changed',changed>0,'label',label,'companies',to_jsonb(companies),'before',before_name,'after',after_name);
END $$;

