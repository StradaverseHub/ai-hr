-- Board 44c00a5d (approved plan rev 1), "Deleting safely": salary structures and bonus matrices (reward_library), Rewards
-- plans (reward_policy_group) and PAT versions (reward_pat_version) can be deleted, archived and restored by the
-- whole-group full set-up authority (app.reward_full_config_admin(), 8050), and Group Rewards, CTRO and HR Admin for the
-- whole group may delete a draft review. docs/adr/2026-12-02-rewards-full-config-rights.md.
--
-- One owner for "this set-up item is removed": public.reward_config_item_state, one row per removed item. Nothing is ever
-- hard-deleted: the item, its versions and every binding stay, so a review keeps the version it used. An item no
-- review past Draft uses is "deleted"; one used by a review past Draft is "archived" (the command reports the count:
-- "Used by 3 released reviews - archived, not deleted"). Restore removes the row. Every remove and restore needs a
-- reason of 10 to 2,000 characters and writes the Rewards change log (Activity) in the same transaction with who, when,
-- before/after and the reason; the change-log recipients then reach the other set-up roles.
--
-- The table follows the 7630/8010 owner-only pattern: ENABLE + FORCE row security, one owner policy, no application
-- grant; ai_hr_app reaches it only through the definers below, each of which proves the tenant and the authority.
-- New bindings of a removed item are refused by owner-owned triggers on reward_plan_company and reward_unit_setup
-- (only when a binding column is written; existing bindings and other updates are untouched). Because the set-up tables
-- force row security, six owner-only SELECT policies admit the owner definers below only while one of them has marked
-- its own transaction (app.reward_config_item_owner_reading); no application or purpose role is a target.
--
-- Owner-owned function replacements (docs/SCALE-AND-RELEASE-RULES.md rule 9): app.reward_deletion_reason (from 0689)
-- and app.reward_lifecycle_guard (from 0596) also admit the whole-group full set-up authority; only the marked lines
-- change. The purpose-owned app.reward_maintenance_delete is untouched; the full set-up authority deletes a draft
-- review through the new owner definer app.reward_full_config_unit_delete.
-- Rollback (manual, only if never relied upon): restate the two bodies from 0689 and 0596, drop the triggers, the
-- functions and the table (removed items then show again).
CREATE TABLE public.reward_config_item_state(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 item_kind text NOT NULL CHECK(item_kind IN('library','plan','pat')),
 item_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN('deleted','archived')),
 used_by integer NOT NULL DEFAULT 0 CHECK(used_by>=0),
 reason text NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 10 AND 2000),
 changed_by uuid NOT NULL REFERENCES public.app_user(id),
 changed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,item_kind,item_id),
 CHECK((state='deleted')=(used_by=0))
);
ALTER TABLE public.reward_config_item_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reward_config_item_state FORCE ROW LEVEL SECURITY;
CREATE POLICY reward_config_item_state_owner ON public.reward_config_item_state TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id()) WITH CHECK(tenant_id=app.current_tenant_id());
REVOKE ALL ON public.reward_config_item_state FROM PUBLIC,ai_hr_app;
--> statement-breakpoint

-- 1. The owner definers below read the set-up tables whatever the actor's own row security admits (an item's usage
--    counts every review). Those tables force row security, so each gets one owner-only SELECT policy that is true only
--    while one of these definers has marked its own transaction (once per statement; ai_hr_app is never a target and
--    other owner functions keep their native policies).
CREATE FUNCTION app.reward_config_item_owner_reading() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(current_setting('app.reward_config_item_reading',true),'')=txid_current()::text
$$;
REVOKE ALL ON FUNCTION app.reward_config_item_owner_reading() FROM PUBLIC;
CREATE POLICY reward_config_item_owner_read ON public.reward_library FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading()));
CREATE POLICY reward_config_item_owner_read ON public.reward_library_version FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading()));
CREATE POLICY reward_config_item_owner_read ON public.reward_policy_group FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading()));
CREATE POLICY reward_config_item_owner_read ON public.reward_pat_version FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading()));
CREATE POLICY reward_config_item_owner_read ON public.reward_plan_setup FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading()));
CREATE POLICY reward_config_item_owner_read ON public.reward_unit_setup FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading()));
--> statement-breakpoint

-- 2. Facts about an item: its tenant check, label, change-log area, companies and the number of live reviews past
--    Draft bound to it (set-based; one statement whatever the number of reviews).
CREATE FUNCTION app.reward_config_item_facts(p_kind text,p_item uuid) RETURNS TABLE(label text,area text,company_ids uuid[],used_by integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE previous text:=coalesce(current_setting('app.reward_config_item_reading',true),'');
BEGIN
 PERFORM set_config('app.reward_config_item_reading',txid_current()::text,true);
 RETURN QUERY
 WITH item AS (
  SELECT l.name||' '||l.year AS label,l.kind AS area,'{}'::uuid[] AS company_ids FROM public.reward_library l
   WHERE p_kind='library' AND l.id=p_item AND l.tenant_id=app.current_tenant_id()
  UNION ALL
  SELECT g.name,'plan','{}'::uuid[] FROM public.reward_policy_group g WHERE p_kind='plan' AND g.id=p_item AND g.tenant_id=app.current_tenant_id()
  UNION ALL
  SELECT c.legal_name||' PAT '||v.year||' v'||v.revision,'pat',ARRAY[v.company_id] FROM public.reward_pat_version v
   JOIN public.company c ON c.id=v.company_id AND c.tenant_id=v.tenant_id
   WHERE p_kind='pat' AND v.id=p_item AND v.tenant_id=app.current_tenant_id()
 )
 SELECT i.label,i.area,i.company_ids,(SELECT count(DISTINCT s.unit_id)::integer FROM public.reward_unit_setup s
   JOIN public.reward_unit u ON u.id=s.unit_id AND u.tenant_id=s.tenant_id AND u.deleted_at IS NULL AND u.status<>'draft'
   WHERE s.tenant_id=app.current_tenant_id() AND (
    p_kind='library' AND EXISTS(SELECT 1 FROM public.reward_library_version v WHERE v.tenant_id=s.tenant_id AND v.library_id=p_item AND v.id IN(s.salary_version_id,s.bonus_version_id))
    OR p_kind='plan' AND EXISTS(SELECT 1 FROM public.reward_plan_setup p WHERE p.tenant_id=s.tenant_id AND p.version_id=s.plan_version_id AND p.group_id=p_item)
    OR p_kind='pat' AND s.pat_version_id=p_item))
 FROM item i;
 PERFORM set_config('app.reward_config_item_reading',previous,true);
END $$;
REVOKE ALL ON FUNCTION app.reward_config_item_facts(text,uuid) FROM PUBLIC;
--> statement-breakpoint

-- 3. Remove: delete when no review past Draft uses the item, archive otherwise. Returns the outcome for the page.
CREATE FUNCTION app.reward_config_item_remove(p_kind text,p_item uuid,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); why text:=btrim(coalesce(p_reason,'')); f record; outcome text;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_full_config_admin(),false) THEN
  RAISE EXCEPTION 'reward-config-item-forbidden' USING ERRCODE='42501';
 END IF;
 IF p_kind IS NULL OR p_kind NOT IN('library','plan','pat') OR p_item IS NULL THEN RAISE EXCEPTION 'reward-config-item-missing' USING ERRCODE='22023'; END IF;
 IF char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'reward-config-item-reason' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':config-item:'||p_kind||':'||p_item::text,8080));
 SELECT * INTO f FROM app.reward_config_item_facts(p_kind,p_item);
 IF f.label IS NULL THEN RAISE EXCEPTION 'reward-config-item-missing' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.reward_config_item_state s WHERE s.tenant_id=t AND s.item_kind=p_kind AND s.item_id=p_item) THEN
  RAISE EXCEPTION 'reward-config-item-already-removed' USING ERRCODE='40001';
 END IF;
 outcome:=CASE WHEN f.used_by=0 THEN 'deleted' ELSE 'archived' END;
 INSERT INTO public.reward_config_item_state(tenant_id,item_kind,item_id,state,used_by,reason,changed_by) VALUES(t,p_kind,p_item,outcome,f.used_by,why,actor);
 PERFORM app.reward_config_change_record(f.area,outcome,p_item,left(f.label,300),f.company_ids,NULL,why,f.used_by>0,1,
  jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('key','state','label','State','before','active','after',outcome)),'usedBy',f.used_by,'kind',p_kind),
  NULL,NULL,NULL);
 RETURN jsonb_build_object('state',outcome,'usedBy',f.used_by,'label',f.label);
END $$;
REVOKE ALL ON FUNCTION app.reward_config_item_remove(text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_config_item_remove(text,uuid,text) TO ai_hr_app;
--> statement-breakpoint
-- 4. Restore from the item's history: the item shows and binds again.
CREATE FUNCTION app.reward_config_item_restore(p_kind text,p_item uuid,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); why text:=btrim(coalesce(p_reason,'')); f record; old public.reward_config_item_state;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_full_config_admin(),false) THEN
  RAISE EXCEPTION 'reward-config-item-forbidden' USING ERRCODE='42501';
 END IF;
 IF char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'reward-config-item-reason' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':config-item:'||coalesce(p_kind,'')||':'||coalesce(p_item::text,''),8080));
 DELETE FROM public.reward_config_item_state s WHERE s.tenant_id=t AND s.item_kind=p_kind AND s.item_id=p_item RETURNING * INTO old;
 IF old.item_id IS NULL THEN RAISE EXCEPTION 'reward-config-item-not-removed' USING ERRCODE='40001'; END IF;
 SELECT * INTO f FROM app.reward_config_item_facts(p_kind,p_item);
 PERFORM app.reward_config_change_record(f.area,'restored',p_item,left(f.label,300),f.company_ids,NULL,why,false,1,
  jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('key','state','label','State','before',old.state,'after','active')),'usedBy',f.used_by,'kind',p_kind),
  NULL,NULL,old.state);
 RETURN jsonb_build_object('state','active','before',old.state,'label',f.label);
END $$;
REVOKE ALL ON FUNCTION app.reward_config_item_restore(text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_config_item_restore(text,uuid,text) TO ai_hr_app;
--> statement-breakpoint
-- 5. Reads. The removed ids of one kind (lists hide them; once per statement) for anyone who may read Rewards set-up,
--    and the removed items with their outcome for the full set-up authority (bounded; newest first).
CREATE FUNCTION app.reward_config_removed_ids(p_kind text) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(s.item_id),'{}'::uuid[]) FROM public.reward_config_item_state s
 WHERE s.tenant_id=app.current_tenant_id() AND s.item_kind=p_kind AND app.current_user_id() IS NOT NULL
$$;
REVOKE ALL ON FUNCTION app.reward_config_removed_ids(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_config_removed_ids(text) TO ai_hr_app;
CREATE FUNCTION app.reward_config_removed_items(p_kind text) RETURNS TABLE(item_id uuid,label text,state text,used_by integer,reason text,changed_at timestamptz,changed_by_name text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT s.item_id,f.label,s.state,s.used_by,s.reason,s.changed_at,p.full_name
 FROM public.reward_config_item_state s
 CROSS JOIN LATERAL app.reward_config_item_facts(s.item_kind,s.item_id) f
 LEFT JOIN public.app_user u ON u.id=s.changed_by AND u.tenant_id=s.tenant_id
 LEFT JOIN public.person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id
 WHERE s.tenant_id=app.current_tenant_id() AND s.item_kind=p_kind AND coalesce(app.reward_full_config_admin(),false)
 ORDER BY s.changed_at DESC,s.item_id LIMIT 200
$$;
REVOKE ALL ON FUNCTION app.reward_config_removed_items(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_config_removed_items(text) TO ai_hr_app;
-- What removing one item would do (the page shows "Used by N released reviews - archived, not deleted" before the
-- reason is given): the number of live reviews past Draft bound to it, for the full set-up authority only.
CREATE FUNCTION app.reward_config_item_usage(p_kind text,p_item uuid) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT f.used_by FROM app.reward_config_item_facts(p_kind,p_item) f WHERE coalesce(app.reward_full_config_admin(),false)
$$;
REVOKE ALL ON FUNCTION app.reward_config_item_usage(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_config_item_usage(text,uuid) TO ai_hr_app;
--> statement-breakpoint
-- 6. A removed item is never bound again (plan company bindings and review set-up). Only binding columns are checked.
CREATE FUNCTION app.reward_config_item_binding_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE previous text:=coalesce(current_setting('app.reward_config_item_reading',true),''); removed boolean;
BEGIN
 IF TG_OP='UPDATE' AND NEW.plan_version_id IS NOT DISTINCT FROM OLD.plan_version_id AND NEW.salary_version_id IS NOT DISTINCT FROM OLD.salary_version_id
  AND NEW.bonus_version_id IS NOT DISTINCT FROM OLD.bonus_version_id
  AND (TG_TABLE_NAME<>'reward_unit_setup' OR to_jsonb(NEW)->'pat_version_id' IS NOT DISTINCT FROM to_jsonb(OLD)->'pat_version_id') THEN RETURN NEW; END IF;
 PERFORM set_config('app.reward_config_item_reading',txid_current()::text,true);
 removed:=EXISTS(SELECT 1 FROM public.reward_config_item_state s WHERE s.tenant_id=NEW.tenant_id AND (
   s.item_kind='library' AND s.item_id IN(SELECT v.library_id FROM public.reward_library_version v WHERE v.tenant_id=NEW.tenant_id AND v.id IN(NEW.salary_version_id,NEW.bonus_version_id))
   OR s.item_kind='plan' AND s.item_id IN(SELECT p.group_id FROM public.reward_plan_setup p WHERE p.tenant_id=NEW.tenant_id AND p.version_id=NEW.plan_version_id)
   OR s.item_kind='pat' AND TG_TABLE_NAME='reward_unit_setup' AND s.item_id=(to_jsonb(NEW)->>'pat_version_id')::uuid));
 PERFORM set_config('app.reward_config_item_reading',previous,true);
 IF removed THEN
  RAISE EXCEPTION 'reward-config-item-removed: a deleted or archived Rewards set-up item cannot be used. Restore it first.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.reward_config_item_binding_guard() FROM PUBLIC;
CREATE TRIGGER reward_plan_company_binding_removed BEFORE INSERT OR UPDATE ON public.reward_plan_company FOR EACH ROW EXECUTE FUNCTION app.reward_config_item_binding_guard();
CREATE TRIGGER reward_unit_setup_binding_removed BEFORE INSERT OR UPDATE ON public.reward_unit_setup FOR EACH ROW EXECUTE FUNCTION app.reward_config_item_binding_guard();
--> statement-breakpoint

-- 7. Draft review delete for the whole-group full set-up authority. The deletion checks are the existing ones
--    (app.reward_deletion_reason); only the authority line changes.
CREATE OR REPLACE FUNCTION app.reward_deletion_reason(wanted_unit uuid) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u reward_unit; link record; predicate text; used boolean;
BEGIN
 SELECT * INTO u FROM reward_unit WHERE id=wanted_unit AND tenant_id=app.current_tenant_id();
 -- 44c00a5d: or the whole-group full set-up authority.
 IF u.id IS NULL OR NOT (app.reward_admin(u.company_id) OR coalesce(app.reward_full_config_admin(),false)) THEN RAISE EXCEPTION 'Reward administration access denied' USING ERRCODE='42501'; END IF;
 IF u.deleted_at IS NOT NULL THEN RETURN 'deleted'; END IF;
 IF u.status<>'draft' THEN RETURN 'locked'; END IF;
 IF u.posted_at IS NOT NULL OR u.posted_batch_id IS NOT NULL OR u.approved_digest IS NOT NULL
  OR u.funding_cents<>'{"standard":0,"h":0}'::jsonb OR u.reserved_cents<>'{"standard":0,"h":0}'::jsonb THEN RETURN 'payroll'; END IF;
 IF EXISTS(SELECT 1 FROM reward_decision WHERE tenant_id=u.tenant_id AND unit_id=u.id) THEN RETURN 'decisions'; END IF;
 IF EXISTS(SELECT 1 FROM reward_unit WHERE tenant_id=u.tenant_id AND parent_unit_id=u.id) THEN RETURN 'children'; END IF;
 IF EXISTS(SELECT 1 FROM domain_event WHERE tenant_id=u.tenant_id AND aggregate_type='reward-unit' AND aggregate_id=u.id
  AND event_type IN ('reward-unit.recommendation-updated','reward-unit.facts-imported','reward-unit.senior-membership-updated','reward-unit.onehr-results-imported','reward-unit.lump-updated')) THEN RETURN 'recommendations'; END IF;
 IF EXISTS(SELECT 1 FROM reward_entry WHERE tenant_id=u.tenant_id AND unit_id=u.id AND (
  enacted_compensation_id IS NOT NULL OR source ? 'onehrFactImport'
  OR facts <> '{"talent":null,"performance":null,"confidentiality":"standard","seniorPlan":false,"erCase":false,"pipCase":false,"erDecision":"pending","pipDecision":"pending","caseReason":"","segment":"","branch":"","reviewed":false}'::jsonb
  OR recommendation <> '{"meritBp":null,"promotionGrade":null,"promotionBp":null,"specialBp":null,"multiplierBp":null,"bonusCents":null,"lumpCents":null,"reason":"","currentRoleSummary":"","proposedRoleSummary":""}'::jsonb
 )) THEN RETURN 'recommendations'; END IF;
 -- Initial governance snapshots are owned review scaffolding, retained by the tombstone.
 -- Any proposal, confirmation, budget input, award or private history remains business evidence.
 IF EXISTS(SELECT 1 FROM reward_governance g WHERE g.unit_id=u.id AND g.tenant_id=u.tenant_id AND g.state IS DISTINCT FROM
  jsonb_build_object('version',1,'inputs',jsonb_build_object('forecastCents',NULL,'actualCents',NULL,'targetCents',NULL,'targetMonthsBp',0,'multiplierBp',CASE WHEN u.policy->>'bonusStructure'='branch' THEN 10000 ELSE NULL END,'branchRatings','{}'::jsonb),
   'selection',jsonb_build_object('employmentIds','[]'::jsonb,'proposedBy',u.created_by,'confirmedBy',NULL,'confirmedAt',NULL),'exemption',NULL,'awards','{}'::jsonb,'previousPools',NULL))
 THEN RETURN 'recommendations'; END IF;
 IF EXISTS(SELECT 1 FROM reward_governance_public p WHERE p.unit_id=u.id AND p.tenant_id=u.tenant_id AND
  (p.snapshot->>'status' IS DISTINCT FROM 'not-set' OR p.snapshot->'pools' IS DISTINCT FROM '{"standard":0,"h":0}'::jsonb OR p.snapshot->'selectionConfirmed' IS DISTINCT FROM 'false'::jsonb))
 THEN RETURN 'recommendations'; END IF;
 -- Fail closed for future relational consumers rather than assuming the original three tables
 -- remain the complete dependency graph. Known owned rows are retained by the tombstone.
 FOR link IN SELECT c.oid,c.conrelid,c.conkey,c.confkey FROM pg_constraint c
  WHERE c.contype='f' AND c.confrelid='public.reward_unit'::regclass
   AND c.conrelid NOT IN ('public.reward_member'::regclass,'public.reward_entry'::regclass,'public.reward_decision'::regclass,'public.reward_unit'::regclass,'public.reward_governance'::regclass,'public.reward_governance_public'::regclass)
 LOOP
  SELECT string_agg(format('to_jsonb(t)->%L = to_jsonb($1)->%L',a.attname,b.attname),' AND ' ORDER BY k.n) INTO predicate
   FROM generate_subscripts(link.conkey,1) k(n)
   JOIN pg_attribute a ON a.attrelid=link.conrelid AND a.attnum=link.conkey[k.n]
   JOIN pg_attribute b ON b.attrelid='public.reward_unit'::regclass AND b.attnum=link.confkey[k.n];
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM %s t WHERE %s)',link.conrelid::regclass,predicate) INTO used USING u;
  IF used THEN RETURN 'external'; END IF;
 END LOOP;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_lifecycle_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE target uuid; u reward_unit;
BEGIN
 IF TG_TABLE_NAME='reward_unit' THEN
  IF TG_OP='UPDATE' AND OLD.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Deleted reward history is immutable' USING ERRCODE='23514'; END IF;
  IF NEW.deleted_at IS NOT NULL THEN
   IF TG_OP<>'UPDATE' OR NEW.deleted_by IS DISTINCT FROM app.current_user_id()
    -- 44c00a5d: or the whole-group full set-up authority.
    OR NOT (app.reward_admin(NEW.company_id) OR coalesce(app.reward_full_config_admin(),false)) OR app.reward_deletion_reason(NEW.id) IS NOT NULL
    OR NEW.revision<>OLD.revision+1
    OR (to_jsonb(NEW)-ARRAY['deleted_at','deleted_by','revision','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['deleted_at','deleted_by','revision','updated_at'])
    THEN RAISE EXCEPTION 'Only an unchanged unused draft can be removed' USING ERRCODE='23514'; END IF;
  END IF;
  target:=NEW.parent_unit_id;
 ELSE
  -- Child identity belongs to one review for life; a tombstone cannot lose retained evidence
  -- through UPDATE to a live destination whose NEW-row check alone would otherwise pass.
  IF TG_OP='UPDATE' AND NEW.unit_id IS DISTINCT FROM OLD.unit_id THEN
   RAISE EXCEPTION 'Reward evidence cannot move between reviews' USING ERRCODE='23514';
  END IF;
  target:=CASE WHEN TG_OP='DELETE' THEN OLD.unit_id ELSE NEW.unit_id END;
 END IF;
 IF target IS NOT NULL THEN
  SELECT * INTO u FROM reward_unit WHERE id=target FOR UPDATE;
  IF u.id IS NULL OR u.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Reward review is unavailable' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
-- The draft review delete itself: an unchanged, unused draft (the existing deletion checks), with a reason, logged in
-- the Rewards change log (area 'plan', action 'review-deleted', the review as subject) in the same transaction.
CREATE FUNCTION app.reward_full_config_unit_delete(p_unit uuid,p_revision integer,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); why text:=btrim(coalesce(p_reason,'')); u public.reward_unit; refusal text; label text;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_full_config_admin(),false) THEN RETURN jsonb_build_object('error','scope'); END IF;
 IF p_revision IS NULL OR p_revision<1 THEN RETURN jsonb_build_object('error','changed'); END IF;
 IF char_length(why) NOT BETWEEN 10 AND 2000 THEN RETURN jsonb_build_object('error','reason'); END IF;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','missing'); END IF;
 IF u.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('alreadyDeleted',true); END IF;
 IF u.revision<>p_revision THEN RETURN jsonb_build_object('error','changed'); END IF;
 refusal:=app.reward_deletion_reason(u.id);
 IF refusal IS NOT NULL THEN RETURN jsonb_build_object('error','used','reason',refusal); END IF;
 UPDATE public.reward_unit SET deleted_at=now(),deleted_by=actor,revision=revision+1,updated_at=now() WHERE id=u.id AND tenant_id=u.tenant_id;
 SELECT c.legal_name||' · '||y.name INTO label FROM public.company c JOIN public.reward_cycle y ON y.id=u.cycle_id AND y.tenant_id=u.tenant_id
  WHERE c.id=u.company_id AND c.tenant_id=u.tenant_id;
 PERFORM app.reward_config_change_record('plan','review-deleted',u.id,left(coalesce(label,'Rewards review'),300),ARRAY[u.company_id],(u.revision+1)::text,why,false,1,
  jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('key','state','label','State','before','draft','after','deleted'))),u.id,NULL,NULL);
 RETURN jsonb_build_object('alreadyDeleted',false,'cycleId',u.cycle_id,'revision',u.revision+1);
END $$;
REVOKE ALL ON FUNCTION app.reward_full_config_unit_delete(uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_full_config_unit_delete(uuid,integer,text) TO ai_hr_app;
