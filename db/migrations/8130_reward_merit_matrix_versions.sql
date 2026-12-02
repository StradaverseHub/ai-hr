-- Board e87723c4 (owner-approved plan rev 1, 2 December 2026): one versioned group-wide merit matrix per reward year
-- (Configuration › Matrices), bound to each new review, and STAR / SSTAR below the CR floor flagged as catch-up
-- candidates instead of priced. Builds on 7970 (reward_matrix_version, app.reward_matrices, app.reward_matrix_save)
-- and 8050 (app.reward_full_config_admin). The review-creation functions are NOT restated: the binding is a trigger
-- on reward_unit.
--
-- Row security, by design: every definer below runs as the migration owner and reads only tables that do not force
-- row security for their owner (reward_matrix_version, reward_unit, reward_catch_up_legacy), so its answers never
-- depend on the caller's review seats. Released state of a draft review comes from app.reward_preparation_released
-- (3701, its own purpose role). No policy is created or changed.

-- 1. Merit versions: draft / active / superseded. A draft is the one working copy of a year and is edited in place;
--    "Save and make active" turns the draft (or a new version) active and the previous active version superseded.
--    Active and superseded data never change. salary_override revisions keep state NULL.
ALTER TABLE public.reward_matrix_version
 ADD COLUMN state text CHECK(state IN('draft','active','superseded')),
 ADD COLUMN lock_version integer NOT NULL DEFAULT 0 CHECK(lock_version>=0),
 ADD COLUMN saved_at timestamp with time zone,
 ADD COLUMN saved_by uuid REFERENCES public.app_user(id),
 ADD COLUMN saved_by_person_id uuid REFERENCES public.person(id);
--> statement-breakpoint
-- The 7970 merit revisions: the latest of each year is that year's active version, the earlier ones are superseded.
UPDATE public.reward_matrix_version v SET state=CASE WHEN v.revision=(SELECT max(x.revision) FROM public.reward_matrix_version x
  WHERE x.tenant_id=v.tenant_id AND x.year=v.year AND x.kind='merit' AND x.scope_kind='group') THEN 'active' ELSE 'superseded' END
WHERE v.kind='merit';
--> statement-breakpoint
ALTER TABLE public.reward_matrix_version ADD CONSTRAINT reward_matrix_version_merit_state CHECK((kind='merit')=(state IS NOT NULL));
--> statement-breakpoint
CREATE UNIQUE INDEX reward_matrix_version_one_active ON public.reward_matrix_version(tenant_id,year) WHERE kind='merit' AND state='active';
--> statement-breakpoint
CREATE UNIQUE INDEX reward_matrix_version_one_draft ON public.reward_matrix_version(tenant_id,year) WHERE kind='merit' AND state='draft';
--> statement-breakpoint
CREATE UNIQUE INDEX reward_matrix_version_tenant_id ON public.reward_matrix_version(tenant_id,id);
--> statement-breakpoint
-- 2. The review's merit version. NULL on every review created before this migration (they keep the matrix in their
--    own policy) and on reviews created while the year had no active merit version.
ALTER TABLE public.reward_unit ADD COLUMN merit_version_id uuid;
--> statement-breakpoint
ALTER TABLE public.reward_unit ADD CONSTRAINT reward_unit_merit_version_fk FOREIGN KEY(tenant_id,merit_version_id) REFERENCES public.reward_matrix_version(tenant_id,id);
--> statement-breakpoint
CREATE INDEX reward_unit_merit_version_idx ON public.reward_unit(tenant_id,merit_version_id) WHERE merit_version_id IS NOT NULL;
--> statement-breakpoint
-- 3. Reviews released before this change keep the special-pool catch-up they were priced with (the engine reruns on
--    every read, posted reviews included). Recorded once here; nothing writes it afterwards. Released = past Draft,
--    or no preparation step, or Unit set-up released (the limit-controls and 3701 definition). reward_governance forces
--    row security, so it is lifted for this one read only and restored before anything else (the 8020 pattern).
CREATE TABLE public.reward_catch_up_legacy(
 unit_id uuid PRIMARY KEY REFERENCES public.reward_unit(id),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 recorded_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE public.reward_catch_up_legacy ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_catch_up_legacy FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.reward_governance NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO public.reward_catch_up_legacy(unit_id,tenant_id)
SELECT u.id,u.tenant_id FROM public.reward_unit u
LEFT JOIN public.reward_governance g ON g.unit_id=u.id AND g.tenant_id=u.tenant_id
WHERE u.kind='annual' AND u.deleted_at IS NULL
 AND (u.status<>'draft' OR NOT u.preparation_required OR g.state->'preparation'->>'state'='released');
--> statement-breakpoint
ALTER TABLE public.reward_governance FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 4. Who maintains the merit matrix: the full set-up admins (8050: whole-group Group Rewards, CTRO, HR Admin, group
--    administrator), or Group Rewards with the page's Full right as before (7970). Company-scoped roles are unchanged.
CREATE FUNCTION app.reward_merit_matrix_manage() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL AND (coalesce(app.reward_full_config_admin(),false)
  OR coalesce(app.reward_actor_holds_role('gr'),false) AND coalesce(app.reward_config_page_allowed(NULL,'bonus.view','manage'),false))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_merit_matrix_manage() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_merit_matrix_manage() TO ai_hr_app;
--> statement-breakpoint
-- The stored shape: the five talent ratings, three cells each, whole basis points 0 to 10000 in steps of 10 (one
-- decimal place of a percentage). The library service validates first; this keeps a forged call out.
CREATE FUNCTION app.reward_merit_matrix_valid(p_data jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE row_value jsonb; cell jsonb;
BEGIN
 IF p_data IS NULL OR jsonb_typeof(p_data)<>'object' THEN RETURN false; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_data))<>5 OR NOT p_data ?& ARRAY['SSTAR','STAR','SCORE','IMPRO','PIP'] THEN RETURN false; END IF;
 FOR row_value IN SELECT value FROM jsonb_each(p_data) LOOP
  IF jsonb_typeof(row_value)<>'array' OR jsonb_array_length(row_value)<>3 THEN RETURN false; END IF;
  FOR cell IN SELECT value FROM jsonb_array_elements(row_value) LOOP
   IF jsonb_typeof(cell)<>'number' OR cell::text!~'^[0-9]{1,5}$' OR cell::text::integer>10000 OR cell::text::integer%10<>0 THEN RETURN false; END IF;
  END LOOP;
 END LOOP;
 RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_merit_matrix_valid(jsonb) FROM PUBLIC;
--> statement-breakpoint
-- 5. Binding. A new annual review admitted from a plan takes the year's active merit version; nothing else carries
--    one, and a supplied value is ignored. Only app.reward_merit_matrix_save (activation) moves a binding, and only
--    for a draft review that is not yet released.
CREATE FUNCTION app.reward_unit_merit_bind() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 NEW.merit_version_id:=CASE WHEN NEW.kind='annual' AND NEW.policy_group_version_id IS NOT NULL AND coalesce(NEW.policy->>'year','')~'^[0-9]{4}$' THEN
  (SELECT v.id FROM public.reward_matrix_version v WHERE v.tenant_id=NEW.tenant_id AND v.year=(NEW.policy->>'year')::integer AND v.kind='merit' AND v.state='active') END;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_unit_merit_bind() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER reward_unit_merit_bind BEFORE INSERT ON public.reward_unit FOR EACH ROW EXECUTE FUNCTION app.reward_unit_merit_bind();
--> statement-breakpoint
-- SECURITY INVOKER on purpose: current_user is the role writing the row. The application role (table-wide UPDATE
-- since 0524) cannot move a binding; the owner of the merit save (below) can.
CREATE FUNCTION app.reward_unit_merit_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.merit_version_id IS DISTINCT FROM OLD.merit_version_id AND current_user IS DISTINCT FROM pg_catalog.pg_get_userbyid(
   (SELECT p.proowner FROM pg_catalog.pg_proc p WHERE p.oid='app.reward_unit_merit_bind()'::regprocedure)) THEN
  RAISE EXCEPTION 'A review''s merit matrix version changes only through Matrices' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_unit_merit_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER reward_unit_merit_guard BEFORE UPDATE OF merit_version_id ON public.reward_unit FOR EACH ROW EXECUTE FUNCTION app.reward_unit_merit_guard();
--> statement-breakpoint
-- 6. A review's merit facts for the calculation: its bound version (or NULL: the review's own policy matrix) and
--    whether it keeps the earlier catch-up. Same audience as app.reward_unit_limit_version (5500). NULL otherwise.
CREATE FUNCTION app.reward_unit_merit(p_unit uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('catchUpLegacy',EXISTS(SELECT 1 FROM public.reward_catch_up_legacy l WHERE l.unit_id=u.id AND l.tenant_id=u.tenant_id),
  'version',(SELECT jsonb_build_object('id',v.id,'year',v.year,'revision',v.revision,'state',v.state,'data',v.data)
   FROM public.reward_matrix_version v WHERE v.id=u.merit_version_id AND v.tenant_id=u.tenant_id AND v.kind='merit'))
 FROM public.reward_unit u
 WHERE u.id=p_unit AND u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL AND u.kind='annual'
  AND (EXISTS(SELECT 1 FROM app.reward_roles(u.id)) OR app.reward_admin(u.company_id) OR app.reward_setup_allowed(u.company_id,'library_view'))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_unit_merit(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_unit_merit(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 7. The merit save. p_mode 'draft' saves the year's working copy (new, or the one the page shows: p_draft and its
--    p_lock); 'active' makes the submitted values the active version (promoting that draft, or as a new version),
--    supersedes the previous active version and moves every not-yet-released draft review of the year onto it;
--    'discard' deletes the draft (never bound). Released reviews keep their version. Serialised per (tenant, year) on
--    the 7970 key. Returns the version, the previous active data and the review counts; the library service records
--    the reward_config_change row in the same transaction.
CREATE FUNCTION app.reward_merit_matrix_save(p_year integer,p_data jsonb,p_mode text,p_draft uuid,p_lock integer,p_action text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid;
 active_row public.reward_matrix_version%ROWTYPE; draft_row public.reward_matrix_version%ROWTYPE;
 result_id uuid; result_revision integer; result_state text; moved integer:=0; kept integer:=0;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_merit_matrix_manage(),false) THEN RAISE EXCEPTION 'reward-matrix-forbidden' USING ERRCODE='42501'; END IF;
 IF p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 OR p_mode IS NULL OR p_mode NOT IN('draft','active','discard')
  OR p_mode<>'discard' AND (NOT app.reward_merit_matrix_valid(p_data) OR p_action IS NULL OR p_action NOT IN('saved','reset')) THEN
  RAISE EXCEPTION 'reward-matrix-invalid' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-matrix:'||t::text||':'||p_year||':merit:group',0));
 SELECT au.person_id INTO actor_person FROM public.app_user au WHERE au.id=actor AND au.tenant_id=t;
 SELECT * INTO active_row FROM public.reward_matrix_version v WHERE v.tenant_id=t AND v.year=p_year AND v.kind='merit' AND v.state='active';
 SELECT * INTO draft_row FROM public.reward_matrix_version v WHERE v.tenant_id=t AND v.year=p_year AND v.kind='merit' AND v.state='draft' FOR UPDATE;
 -- The page names the draft it shows (or none) and its lock: a draft created, changed or discarded meanwhile refuses.
 IF draft_row.id IS DISTINCT FROM p_draft OR p_draft IS NOT NULL AND draft_row.lock_version IS DISTINCT FROM p_lock THEN
  RAISE EXCEPTION 'reward-matrix-changed' USING ERRCODE='22023'; END IF;
 IF p_mode='discard' THEN
  IF draft_row.id IS NULL THEN RAISE EXCEPTION 'reward-matrix-changed' USING ERRCODE='22023'; END IF;
  DELETE FROM public.reward_matrix_version WHERE id=draft_row.id AND tenant_id=t;
  result_id:=draft_row.id; result_revision:=draft_row.revision; result_state:='discarded';
 ELSIF draft_row.id IS NOT NULL THEN
  IF p_mode='active' AND active_row.id IS NOT NULL THEN UPDATE public.reward_matrix_version SET state='superseded' WHERE id=active_row.id AND tenant_id=t; END IF;
  UPDATE public.reward_matrix_version SET data=p_data,action=p_action,reason=p_reason,state=CASE WHEN p_mode='active' THEN 'active' ELSE 'draft' END,
   saved_at=now(),saved_by=actor,saved_by_person_id=actor_person,lock_version=lock_version+1
  WHERE id=draft_row.id AND tenant_id=t RETURNING id,revision,state INTO result_id,result_revision,result_state;
 ELSE
  IF p_mode='active' AND active_row.id IS NOT NULL THEN UPDATE public.reward_matrix_version SET state='superseded' WHERE id=active_row.id AND tenant_id=t; END IF;
  INSERT INTO public.reward_matrix_version(tenant_id,year,kind,scope_kind,scope_id,revision,data,action,reason,created_by,created_by_person_id,state,saved_at,saved_by,saved_by_person_id)
  SELECT t,p_year,'merit','group',NULL,coalesce(max(v.revision),0)+1,p_data,p_action,p_reason,actor,actor_person,CASE WHEN p_mode='active' THEN 'active' ELSE 'draft' END,now(),actor,actor_person
  FROM public.reward_matrix_version v WHERE v.tenant_id=t AND v.year=p_year AND v.kind='merit' AND v.scope_kind='group'
  RETURNING id,revision,state INTO result_id,result_revision,result_state;
 END IF;
 IF p_mode='active' THEN
  -- Draft reviews not yet released follow the new active version; every other review keeps the version it has.
  UPDATE public.reward_unit u SET merit_version_id=result_id
  WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.status='draft' AND u.merit_version_id IS NOT NULL AND u.merit_version_id<>result_id
   AND u.merit_version_id IN(SELECT v.id FROM public.reward_matrix_version v WHERE v.tenant_id=t AND v.year=p_year AND v.kind='merit')
   AND NOT coalesce(app.reward_preparation_released(u.id),false);
  GET DIAGNOSTICS moved=ROW_COUNT;
  SELECT count(*) INTO kept FROM public.reward_unit u WHERE u.tenant_id=t AND u.deleted_at IS NULL AND u.merit_version_id<>result_id
   AND u.merit_version_id IN(SELECT v.id FROM public.reward_matrix_version v WHERE v.tenant_id=t AND v.year=p_year AND v.kind='merit');
 END IF;
 RETURN jsonb_build_object('versionId',result_id,'revision',result_revision,'state',result_state,
  'previous',CASE WHEN active_row.id IS NULL THEN NULL ELSE jsonb_build_object('id',active_row.id,'revision',active_row.revision,'data',active_row.data) END,
  'draftBefore',CASE WHEN draft_row.id IS NULL THEN NULL ELSE draft_row.data END,'moved',moved,'kept',kept);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_merit_matrix_save(integer,jsonb,text,uuid,integer,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_merit_matrix_save(integer,jsonb,text,uuid,integer,text,text) TO ai_hr_app;
--> statement-breakpoint
-- 8. 7970 restated: the Matrices read. Changes marked e87723c4: the full set-up admins also view; 'merit' is the
--    year's ACTIVE version; meritManage, meritDraft, meritVersions (newest first, at most 50, with the reviews using
--    each and how many of them are released) and meritPrevious (the previous year's active version, for "Copy from").
CREATE OR REPLACE FUNCTION app.reward_matrices(p_year integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); merit_view boolean; salary_view boolean; full_admin boolean;
BEGIN
 IF t IS NULL OR p_year IS NULL THEN RETURN NULL; END IF;
 full_admin:=coalesce(app.reward_full_config_admin(),false);
 merit_view:=full_admin OR coalesce(app.reward_config_page_allowed(NULL,'bonus.view','library_view'),false);
 salary_view:=full_admin OR coalesce(app.reward_config_page_allowed(NULL,'salary.view','library_view'),false);
 IF NOT merit_view AND NOT salary_view THEN RETURN NULL; END IF;
 RETURN (WITH latest AS (SELECT DISTINCT ON (v.kind,v.scope_kind,v.scope_id) v.kind,v.scope_kind,v.scope_id,v.revision,v.data,v.action,v.created_at,p.full_name
   FROM public.reward_matrix_version v LEFT JOIN public.person p ON p.id=v.created_by_person_id AND p.tenant_id=v.tenant_id
   WHERE v.tenant_id=t AND v.year=p_year AND v.kind='salary_override' AND salary_view
   ORDER BY v.kind,v.scope_kind,v.scope_id,v.revision DESC),
  versions AS (SELECT v.id,v.revision,v.state,v.data,v.action,v.reason,v.lock_version,v.created_at,v.saved_at,cp.full_name AS created_name,sp.full_name AS saved_name
   FROM public.reward_matrix_version v LEFT JOIN public.person cp ON cp.id=v.created_by_person_id AND cp.tenant_id=v.tenant_id
   LEFT JOIN public.person sp ON sp.id=v.saved_by_person_id AND sp.tenant_id=v.tenant_id
   WHERE merit_view AND v.tenant_id=t AND v.year=p_year AND v.kind='merit' ORDER BY v.revision DESC LIMIT 50),
  used AS (SELECT u.merit_version_id AS id,count(*)::integer AS reviews,
    count(*) FILTER (WHERE CASE WHEN u.status<>'draft' THEN true ELSE coalesce(app.reward_preparation_released(u.id),false) END)::integer AS released
   FROM public.reward_unit u WHERE u.tenant_id=t AND u.deleted_at IS NULL AND u.merit_version_id IN(SELECT id FROM versions) GROUP BY u.merit_version_id),
  shaped AS (SELECT v.*,jsonb_build_object('id',v.id,'revision',v.revision,'state',v.state,'data',v.data,'action',v.action,'reason',v.reason,'lock',v.lock_version,
    'at',v.created_at,'byName',v.created_name,'savedAt',coalesce(v.saved_at,v.created_at),'savedByName',coalesce(v.saved_name,v.created_name),
    'reviews',coalesce(x.reviews,0),'released',coalesce(x.released,0)) AS j FROM versions v LEFT JOIN used x ON x.id=v.id)
  SELECT jsonb_build_object('meritView',merit_view,'salaryView',salary_view,'meritManage',merit_view AND coalesce(app.reward_merit_matrix_manage(),false),
   'merit',(SELECT s.j FROM shaped s WHERE s.state='active'),
   'meritDraft',(SELECT s.j FROM shaped s WHERE s.state='draft'),
   'meritVersions',(SELECT coalesce(jsonb_agg(s.j ORDER BY s.revision DESC),'[]'::jsonb) FROM shaped s),
   'meritPrevious',(SELECT jsonb_build_object('year',v.year,'revision',v.revision,'data',v.data) FROM public.reward_matrix_version v
     WHERE merit_view AND v.tenant_id=t AND v.year=p_year-1 AND v.kind='merit' AND v.state='active'),
   -- The year's branch-factor reviews, for the Branch factors tab's links to each review's branch rating table.
   'branchReviews',(SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',x.id,'company',x.company) ORDER BY x.company,x.id),'[]'::jsonb) FROM (
     SELECT u.id,c.legal_name AS company FROM public.reward_unit u JOIN public.company c ON c.id=u.company_id AND c.tenant_id=u.tenant_id
     WHERE merit_view AND u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.policy->>'year'=p_year::text AND u.policy->>'bonusStructure'='branch'
     ORDER BY c.legal_name,u.id LIMIT 200) x),
   'overrides',(SELECT coalesce(jsonb_agg(jsonb_build_object('scopeKind',l.scope_kind,'scopeId',l.scope_id,'revision',l.revision,'data',l.data,'at',l.created_at,'byName',l.full_name,
     'label',CASE l.scope_kind WHEN 'company' THEN (SELECT c.legal_name FROM public.company c WHERE c.id=l.scope_id AND c.tenant_id=t)
      ELSE (SELECT coalesce(nullif(btrim(b.label),''),b.name,b.code) FROM public.business_unit b WHERE b.id=l.scope_id AND b.tenant_id=t) END)
     ORDER BY l.scope_kind,l.scope_id),'[]'::jsonb) FROM latest l WHERE l.kind='salary_override' AND l.data IS NOT NULL)));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_matrices(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_matrices(integer) TO ai_hr_app;
--> statement-breakpoint
-- 9. 7970 restated: append one revision. Changes marked e87723c4: the full set-up admins may save (company-scoped
--    roles keep the 7970 rule); a merit save is "Save and make active" through app.reward_merit_matrix_save, so an
--    older caller still gets one active version per year. Returns the new revision, as before.
CREATE OR REPLACE FUNCTION app.reward_matrix_save(p_year integer,p_kind text,p_scope_kind text,p_scope_id uuid,p_data jsonb,p_action text,p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; next_revision integer; draft uuid; draft_lock integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT (coalesce(app.reward_full_config_admin(),false) OR coalesce(app.reward_actor_holds_role('gr'),false)
  AND coalesce(app.reward_config_page_allowed(NULL,CASE WHEN p_kind='merit' THEN 'bonus.view' ELSE 'salary.view' END,'manage'),false))
 THEN RAISE EXCEPTION 'reward-matrix-forbidden' USING ERRCODE='42501'; END IF;
 IF p_kind='merit' THEN
  IF p_scope_kind IS DISTINCT FROM 'group' OR p_scope_id IS NOT NULL THEN RAISE EXCEPTION 'reward-matrix-scope' USING ERRCODE='22023'; END IF;
  SELECT v.id,v.lock_version INTO draft,draft_lock FROM public.reward_matrix_version v WHERE v.tenant_id=t AND v.year=p_year AND v.kind='merit' AND v.state='draft';
  RETURN (app.reward_merit_matrix_save(p_year,p_data,'active',draft,draft_lock,p_action,p_reason)->>'revision')::integer;
 END IF;
 IF p_kind='salary_override' AND (p_scope_kind='company' AND NOT EXISTS(SELECT 1 FROM public.company c WHERE c.id=p_scope_id AND c.tenant_id=t)
   OR p_scope_kind='business_unit' AND NOT EXISTS(SELECT 1 FROM public.business_unit b WHERE b.id=p_scope_id AND b.tenant_id=t)) THEN
  RAISE EXCEPTION 'reward-matrix-scope' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-matrix:'||t::text||':'||p_year||':'||coalesce(p_kind,'')||':'||coalesce(p_scope_id::text,'group'),0));
 SELECT au.person_id INTO actor_person FROM public.app_user au WHERE au.id=actor AND au.tenant_id=t;
 SELECT coalesce(max(v.revision),0)+1 INTO next_revision FROM public.reward_matrix_version v WHERE v.tenant_id=t AND v.year=p_year AND v.kind=p_kind AND v.scope_kind=p_scope_kind
  AND v.scope_id IS NOT DISTINCT FROM p_scope_id;
 INSERT INTO public.reward_matrix_version(tenant_id,year,kind,scope_kind,scope_id,revision,data,action,reason,created_by,created_by_person_id)
  VALUES(t,p_year,p_kind,p_scope_kind,p_scope_id,next_revision,p_data,p_action,p_reason,actor,actor_person);
 RETURN next_revision;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_matrix_save(integer,text,text,uuid,jsonb,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_matrix_save(integer,text,text,uuid,jsonb,text,text) TO ai_hr_app;
