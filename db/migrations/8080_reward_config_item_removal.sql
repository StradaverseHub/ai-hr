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
-- force row security, nine owner-only SELECT policies admit the owner definers below only while one of them has marked
-- its own transaction (app.reward_config_item_owner_reading); no application or purpose role is a target.
--
-- Owner-owned function replacements (docs/SCALE-AND-RELEASE-RULES.md rule 9): app.reward_deletion_reason (from 0689)
-- and app.reward_lifecycle_guard (from 0596) also admit the whole-group full set-up authority; only the marked lines
-- change. The purpose-owned app.reward_maintenance_delete is untouched; the full set-up authority deletes a draft
-- review through the new owner definer app.reward_full_config_unit_delete. Section 8 lets a full set-up authority without a
-- review seat refresh a review's snapshot and set its Senior plan list (per review, per operation); section 9 restates
-- app.reward_data_check (from 7970) so the Data Centre data check covers every review for that authority.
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
CREATE POLICY reward_config_item_owner_read ON public.reward_governance FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading()));
CREATE POLICY reward_config_item_owner_read ON public.reward_uploaded_review FOR SELECT TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND (SELECT app.reward_config_item_owner_reading()));
CREATE POLICY reward_config_item_owner_read ON public.reward_governance_public FOR SELECT TO ai_hr_owner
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

--> statement-breakpoint
-- 8. Data operations for the whole-group full set-up authority WITHOUT a review seat (a group HR Admin or super_admin:
--    whole-group Group Rewards and CTRO already hold a covering role on every review). The owner's plan gives the three
--    roles snapshot refresh, the data check and the Senior plan list for every company with no scope assignment.
--    A command opts in per review and per operation (packs/rewards/service.ts load(..., delegate)): this definer proves
--    the authority, the live review of this tenant and an allowed operation, and marks the transaction; the policies
--    below then admit exactly that review, once per statement, as a Group Rewards seat reads it: the roster rows a
--    snapshot refresh rewrites and the Senior plan projection. The actor's own line is withheld from every output by
--    the service (visibleEntry), exactly as for a Group Rewards seat holder. No approval step is granted: decisions never opt in, and the
--    approval route reads the seats (app.reward_roles), which this does not change. Forging the mark gains nothing:
--    app.reward_full_config_delegate_unit() re-checks the authority, which already reaches every company.
CREATE FUNCTION app.reward_full_config_delegate_unit() RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN split_part(coalesce(current_setting('app.reward_full_config_delegate',true),''),':',1)=txid_current()::text
  AND coalesce(app.reward_full_config_admin(),false)
  THEN nullif(split_part(current_setting('app.reward_full_config_delegate',true),':',2),'')::uuid END
$$;
CREATE FUNCTION app.reward_full_config_delegate_begin(p_unit uuid,p_operation text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); u public.reward_unit; previous text:=coalesce(current_setting('app.reward_config_item_reading',true),''); released boolean; uploaded boolean;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT coalesce(app.reward_full_config_admin(),false)
  OR p_operation IS NULL OR p_operation NOT IN('snapshot.refresh','senior.manage') THEN RETURN NULL; END IF;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t AND deleted_at IS NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM set_config('app.reward_config_item_reading',txid_current()::text,true);
 SELECT coalesce(g.state->'preparation'->>'state','')='released' INTO released FROM public.reward_governance g WHERE g.unit_id=u.id AND g.tenant_id=t;
 uploaded:=EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t);
 PERFORM set_config('app.reward_config_item_reading',previous,true);
 PERFORM set_config('app.reward_full_config_delegate',txid_current()::text||':'||u.id::text,true);
 RETURN jsonb_build_object('unitId',u.id,'operation',p_operation,'required',coalesce(u.preparation_required,false),'released',coalesce(released,false),'uploaded',uploaded);
END $$;
-- The review's PAT budget basis after a delegated Senior plan save: 2205's purpose-owned recorder needs a Group Rewards
-- seat, so the delegated review records it here with the same checks (owner policies admit the configuration editor).
CREATE FUNCTION app.reward_full_config_record_pat_basis(wanted_unit uuid,wanted_basis text,p_standard_payroll bigint,p_h_payroll bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE u reward_unit%ROWTYPE;actual text;previous text:=coalesce(current_setting('app.reward_config_item_reading',true),'');
BEGIN
 IF app.reward_full_config_delegate_unit() IS DISTINCT FROM wanted_unit THEN RAISE EXCEPTION 'Canonical Rewards basis is unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO u FROM reward_unit WHERE id=wanted_unit AND tenant_id=app.current_tenant_id() FOR UPDATE;
 PERFORM set_config('app.reward_config_item_reading',txid_current()::text,true);
 IF NOT EXISTS(SELECT 1 FROM reward_unit_setup s WHERE s.unit_id=wanted_unit AND s.tenant_id=app.current_tenant_id()) THEN PERFORM set_config('app.reward_config_item_reading',previous,true);RETURN;END IF;
 IF u.id IS NULL OR p_standard_payroll NOT BETWEEN 0 AND 9007199254740991 OR p_h_payroll NOT BETWEEN 0 AND 9007199254740991 OR wanted_basis !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Canonical Rewards basis is unavailable' USING ERRCODE='42501';END IF;
 actual:=app.reward_pat_basis_fingerprint(u.id);
 IF actual IS NULL OR NOT EXISTS(SELECT 1 FROM reward_governance_public p WHERE p.unit_id=u.id AND p.tenant_id=u.tenant_id AND p.snapshot->>'basis'=wanted_basis) THEN RAISE EXCEPTION 'Refresh the current unit budget basis';END IF;
 PERFORM set_config('app.reward_config_item_reading',previous,true);
 INSERT INTO reward_pat_basis(unit_id,tenant_id,fingerprint,engine_basis,standard_payroll,h_payroll) VALUES(u.id,u.tenant_id,actual,wanted_basis,p_standard_payroll,p_h_payroll) ON CONFLICT(unit_id)DO UPDATE SET fingerprint=excluded.fingerprint,engine_basis=excluded.engine_basis,standard_payroll=excluded.standard_payroll,h_payroll=excluded.h_payroll,updated_at=now();
END $$;
REVOKE ALL ON FUNCTION app.reward_full_config_delegate_unit(),app.reward_full_config_delegate_begin(uuid,text),app.reward_full_config_record_pat_basis(uuid,text,bigint,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_full_config_delegate_unit(),app.reward_full_config_delegate_begin(uuid,text),app.reward_full_config_record_pat_basis(uuid,text,bigint,bigint) TO ai_hr_app;
--> statement-breakpoint
CREATE POLICY reward_full_config_delegate_read ON public.reward_unit FOR SELECT TO ai_hr_app USING(tenant_id=app.current_tenant_id() AND id=(SELECT app.reward_full_config_delegate_unit()));
CREATE POLICY reward_full_config_delegate_update ON public.reward_unit FOR UPDATE TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND id=(SELECT app.reward_full_config_delegate_unit())) WITH CHECK(tenant_id=app.current_tenant_id() AND id=(SELECT app.reward_full_config_delegate_unit()));
-- 3701's withholding of a still-preparing review, restated: the delegated review is visible to its delegate.
DROP POLICY reward_preparation_unit_withholding ON public.reward_unit;
CREATE POLICY reward_preparation_unit_withholding ON public.reward_unit AS RESTRICTIVE FOR SELECT TO ai_hr_app
 USING(kind<>'annual' OR NOT preparation_required OR id=(SELECT app.reward_full_config_delegate_unit()) OR EXISTS(SELECT 1 FROM app.reward_roles(id)));
CREATE POLICY reward_full_config_delegate_read ON public.reward_entry FOR SELECT TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()));
CREATE POLICY reward_full_config_delegate_insert ON public.reward_entry FOR INSERT TO ai_hr_app
 WITH CHECK(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()));
CREATE POLICY reward_full_config_delegate_update ON public.reward_entry FOR UPDATE TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()))
 WITH CHECK(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()));
CREATE POLICY reward_full_config_delegate_all ON public.reward_governance TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())) WITH CHECK(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()));
CREATE POLICY reward_full_config_delegate_read ON public.reward_governance_history FOR SELECT TO ai_hr_app USING(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()));
CREATE POLICY reward_full_config_delegate_insert ON public.reward_governance_history FOR INSERT TO ai_hr_app WITH CHECK(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()));
CREATE POLICY reward_full_config_delegate_all ON public.reward_governance_public TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit())) WITH CHECK(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()));
CREATE POLICY reward_full_config_delegate_all ON public.reward_senior_award TO ai_hr_app
 USING(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()))
 WITH CHECK(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()));
CREATE POLICY reward_full_config_delegate_read ON public.reward_senior_evidence FOR SELECT TO ai_hr_app USING(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()));
CREATE POLICY reward_full_config_delegate_insert ON public.reward_senior_evidence FOR INSERT TO ai_hr_app WITH CHECK(tenant_id=app.current_tenant_id() AND unit_id=(SELECT app.reward_full_config_delegate_unit()));
-- 5520's Senior plan level policies, restated: the delegated review passes them (the three roles are always Full on
-- the Senior row); every other review keeps the seat's level.
DROP POLICY reward_senior_award_role_level_read ON public.reward_senior_award;
DROP POLICY reward_senior_award_role_level_insert ON public.reward_senior_award;
DROP POLICY reward_senior_award_role_level_update ON public.reward_senior_award;
DROP POLICY reward_senior_award_role_level_delete ON public.reward_senior_award;
DROP POLICY reward_senior_evidence_role_level_read ON public.reward_senior_evidence;
DROP POLICY reward_senior_evidence_role_level_insert ON public.reward_senior_evidence;
CREATE POLICY reward_senior_award_role_level_read ON public.reward_senior_award AS RESTRICTIVE FOR SELECT TO ai_hr_app
 USING(unit_id=(SELECT app.reward_full_config_delegate_unit()) OR app.reward_level_rank(app.reward_unit_level(unit_id,'senior.manage'))>=1);
CREATE POLICY reward_senior_award_role_level_insert ON public.reward_senior_award AS RESTRICTIVE FOR INSERT TO ai_hr_app
 WITH CHECK(unit_id=(SELECT app.reward_full_config_delegate_unit()) OR app.reward_level_rank(app.reward_unit_level(unit_id,'senior.manage'))>=3);
CREATE POLICY reward_senior_award_role_level_update ON public.reward_senior_award AS RESTRICTIVE FOR UPDATE TO ai_hr_app
 USING(unit_id=(SELECT app.reward_full_config_delegate_unit()) OR app.reward_level_rank(app.reward_unit_level(unit_id,'senior.manage'))>=3)
 WITH CHECK(unit_id=(SELECT app.reward_full_config_delegate_unit()) OR app.reward_level_rank(app.reward_unit_level(unit_id,'senior.manage'))>=3);
CREATE POLICY reward_senior_award_role_level_delete ON public.reward_senior_award AS RESTRICTIVE FOR DELETE TO ai_hr_app
 USING(unit_id=(SELECT app.reward_full_config_delegate_unit()) OR app.reward_level_rank(app.reward_unit_level(unit_id,'senior.manage'))>=3);
CREATE POLICY reward_senior_evidence_role_level_read ON public.reward_senior_evidence AS RESTRICTIVE FOR SELECT TO ai_hr_app
 USING(unit_id=(SELECT app.reward_full_config_delegate_unit()) OR app.reward_level_rank(app.reward_unit_level(unit_id,'senior.manage'))>=1);
CREATE POLICY reward_senior_evidence_role_level_insert ON public.reward_senior_evidence AS RESTRICTIVE FOR INSERT TO ai_hr_app
 WITH CHECK(unit_id=(SELECT app.reward_full_config_delegate_unit()) OR app.reward_level_rank(app.reward_unit_level(unit_id,'senior.manage'))>=3);
--> statement-breakpoint
-- 9. The Data Centre data check (from 7970): the whole-group full set-up authority sees every review of the cycle as Group
--    Rewards does. Only the three marked lines change; owner, grants and search path are kept.
CREATE OR REPLACE FUNCTION app.reward_data_check(p_cycle uuid,p_business_unit uuid,p_company uuid,p_filter text,p_query text,p_offset integer,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); me uuid:=app.current_user_id(); my_person uuid; chosen uuid; cycles jsonb; result jsonb; can_act boolean;
 vis_units uuid[]; gr_units uuid[]; cycle_units uuid[]; scope_units uuid[]; full_admin boolean:=coalesce(app.reward_full_config_admin(),false);
 lim integer:=least(greatest(coalesce(p_limit,50),1),200); off integer:=least(greatest(coalesce(p_offset,0),0),1000000);
 q text:=nullif(lower(btrim(coalesce(p_query,''))),''); f text:=CASE WHEN p_filter IN('out','tag','blockers','cases') THEN p_filter ELSE 'all' END;
BEGIN
 IF t IS NULL OR me IS NULL THEN RETURN NULL; END IF;
 SELECT au.person_id INTO my_person FROM public.app_user au WHERE au.id=me AND au.tenant_id=t;
 can_act:=coalesce(app.reward_cycle_readiness_allowed(),false);
 SELECT array_agg(v.id),array_agg(v.id) FILTER(WHERE v.gr) INTO vis_units,gr_units FROM (
  -- 44c00a5d: the whole-group full set-up authority sees every review as Group Rewards does (no seat needed).
  SELECT u.id,(full_admin OR 'gr'=ANY(r.roles) AND app.reward_capability(u.id,'data.check')) AS gr,'pbp'=ANY(r.roles) AS pbp
  FROM public.reward_unit u CROSS JOIN LATERAL (SELECT array(SELECT app.reward_roles(u.id)) AS roles) r
  WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
   AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t)) v
 WHERE (v.gr OR v.pbp) AND (full_admin OR app.reward_capability(v.id,'review.view'));
 IF vis_units IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC,x.created_at DESC,x.id),'[]'::jsonb) INTO cycles
 FROM (SELECT DISTINCT c.id,c.name,c.year,c.created_at FROM public.reward_cycle c JOIN public.reward_unit u ON u.cycle_id=c.id AND u.tenant_id=c.tenant_id
  WHERE c.tenant_id=t AND u.id=ANY(vis_units) ORDER BY c.year DESC,c.created_at DESC,c.id LIMIT 50) x;
 IF p_cycle IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(cycles) c WHERE c->>'id'=p_cycle::text) THEN chosen:=p_cycle;
 ELSE chosen:=(cycles->0->>'id')::uuid; END IF;
 SELECT array_agg(u.id) INTO cycle_units FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=chosen AND u.id=ANY(vis_units);
 SELECT array_agg(u.id) INTO scope_units FROM public.reward_unit u WHERE u.tenant_id=t AND u.id=ANY(cycle_units)
  AND (p_business_unit IS NULL OR u.business_unit_id=p_business_unit) AND (p_company IS NULL OR u.company_id=p_company);
 WITH cu AS (SELECT u.id,u.company_id,u.business_unit_id,u.revision,u.status,u.policy,u.snapshot_date,u.id=ANY(coalesce(gr_units,'{}')) AS gr,
   (NOT u.preparation_required OR u.status<>'draft' OR coalesce(gv.state->'preparation'->>'state'='released',false)) AS opened,
   c.legal_name AS company,coalesce(nullif(btrim(b.label),''),b.name,b.code) AS business_unit
   FROM public.reward_unit u LEFT JOIN public.reward_governance gv ON gv.unit_id=u.id AND gv.tenant_id=u.tenant_id
   JOIN public.company c ON c.id=u.company_id AND c.tenant_id=u.tenant_id
   JOIN public.business_unit b ON b.id=u.business_unit_id AND b.tenant_id=u.tenant_id WHERE u.tenant_id=t AND u.id=ANY(cycle_units)),
 ecdr AS (SELECT cu.id AS unit_id,d AS employment_id FROM cu CROSS JOIN LATERAL app.reward_group_ec_direct_reports(cu.id) d WHERE NOT cu.gr),
 ent AS (SELECT x.id,x.unit_id,x.employment_id,x.source,x.facts,cu.company_id,cu.business_unit_id,cu.company,cu.business_unit,cu.revision,cu.policy,cu.gr,cu.opened
   FROM public.reward_entry x JOIN cu ON cu.id=x.unit_id WHERE x.tenant_id=t
    AND (x.source->>'personId') IS DISTINCT FROM my_person::text
    AND (cu.gr OR (coalesce(x.facts->>'confidentiality','')='standard' AND x.facts->>'reviewed'='true'
     AND NOT EXISTS(SELECT 1 FROM ecdr WHERE ecdr.unit_id=x.unit_id AND ecdr.employment_id=x.employment_id)))),
 iss AS (SELECT i.entry_id,array_agg(DISTINCT i.code ORDER BY i.code) AS codes FROM app.reward_data_issues(cycle_units) i GROUP BY i.entry_id),
 tagged AS (SELECT ent.*,
   coalesce((ent.facts->>'seniorPlan')::boolean,false) OR (coalesce(ent.policy->>'seniorMembershipMode','')<>'named-members'
    AND coalesce(ent.policy->'seniorGrades','[]'::jsonb) ? coalesce(ent.source->>'grade','')) AS senior,
   ent.source->>'leftOn' IS NOT NULL AND (ent.policy->>'activeAsOf' IS NULL OR ent.source->>'leftOn'<=ent.policy->>'activeAsOf') AS left_review,
   coalesce(ent.policy->'payWindowKeep','{}'::jsonb) ? ent.employment_id::text AS kept,
   CASE WHEN jsonb_typeof(ent.source->'payChanges')='array' THEN EXISTS(SELECT 1 FROM jsonb_array_elements(ent.source->'payChanges') pc
     WHERE pc->>'on'>=ent.policy->>'blockedFrom' AND pc->>'on'<=ent.policy->>'blockedTo')
    ELSE coalesce(ent.source->>'lastPayChange'>=ent.policy->>'blockedFrom' AND ent.source->>'lastPayChange'<=ent.policy->>'blockedTo',false) END AS window_change,
   coalesce((ent.facts->>'erCase')::boolean,false) AS er,coalesce((ent.facts->>'pipCase')::boolean,false) AS pip,
   coalesce((ent.source->>'notice')::boolean,false) AS notice,
   coalesce(iss.codes,'{}') AS blockers
   FROM ent LEFT JOIN iss ON iss.entry_id=ent.id),
 reasoned AS (SELECT tagged.*,
   CASE WHEN left_review THEN 'left' WHEN senior THEN 'senior' WHEN notice THEN 'notice'
    WHEN source->>'hiredOn'>=policy->>'joinedBefore' THEN 'joined'
    WHEN source->>'confirmedOn' IS NULL OR source->>'confirmedOn'>policy->>'confirmedBy' THEN 'confirmed'
    WHEN NOT kept AND coalesce((source->>'confirmationPayChange')::boolean,false) AND source->>'confirmedOn'>=policy->>'blockedFrom' THEN 'confirmationPay'
    WHEN NOT kept AND window_change THEN 'payWindow'
    WHEN coalesce(facts->>'talent','')='' THEN 'noTalent'
    WHEN er AND coalesce(facts->>'erDecision','pending')<>'in' THEN 'erCase'
    WHEN pip AND coalesce(facts->>'pipDecision','pending')<>'lift' THEN 'pipCase'
    WHEN facts->>'talent' IN('IMPRO','PIP') THEN 'nil' END AS increment_reason,
   CASE WHEN left_review THEN 'left' WHEN senior THEN 'senior'
    WHEN notice AND coalesce((policy->>'excludeNotice')::boolean,true) THEN 'notice'
    WHEN er AND coalesce((policy->>'excludeErCase')::boolean,true) THEN 'erCase'
    WHEN source->>'confirmedOn' IS NULL OR source->>'confirmedOn'>policy->>'confirmedBy' THEN 'confirmed'
    WHEN coalesce(facts->>'performance','')='' THEN 'noPerformance'
    WHEN policy->>'minimumBonusRating' IS NOT NULL AND coalesce(array_position(ARRAY['UA','BE','ME','AE','OU'],facts->>'performance'),0)<array_position(ARRAY['UA','BE','ME','AE','OU'],policy->>'minimumBonusRating') THEN 'belowMinimum' END AS bonus_reason,
   (er AND coalesce(facts->>'erDecision','pending')='pending') OR (pip AND coalesce(facts->>'pipDecision','pending')='pending') AS undecided,
   pip OR er OR notice OR senior OR coalesce(facts->>'confidentiality','')IN('bg','ec') OR coalesce(source->>'confidentialityFloor','') IN('bg','ec') AS flagged
   FROM tagged),
 scoped AS (SELECT * FROM reasoned WHERE unit_id=ANY(coalesce(scope_units,'{}'))),
 picked AS (SELECT * FROM scoped WHERE (f='all' OR f='out' AND (increment_reason IS NOT NULL OR bonus_reason IS NOT NULL) OR f='tag' AND flagged
   OR f='blockers' AND cardinality(blockers)>0 OR f='cases' AND (pip OR er))
   AND (q IS NULL OR position(q IN lower(coalesce(source->>'name','')||' '||coalesce(source->>'employeeCode','')))>0)),
 deciders AS (SELECT au.id,p.full_name FROM public.app_user au JOIN public.person p ON p.id=au.person_id AND p.tenant_id=au.tenant_id
   WHERE au.tenant_id=t AND au.id IN(SELECT (facts->>'caseDecidedBy')::uuid FROM scoped WHERE facts->>'caseDecidedBy' ~ '^[0-9a-fA-F-]{36}$')),
 pbps AS (SELECT DISTINCT m.unit_id,m.user_id,p.full_name FROM public.reward_member m JOIN public.app_user au ON au.id=m.user_id AND au.tenant_id=m.tenant_id
   LEFT JOIN public.person p ON p.id=au.person_id AND p.tenant_id=m.tenant_id
   WHERE m.tenant_id=t AND m.unit_id=ANY(coalesce(scope_units,'{}')) AND m.role='pbp' AND (m.valid_to IS NULL OR m.valid_to>=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
 SELECT jsonb_build_object(
  'cycles',cycles,'cycleId',chosen,'canAct',can_act,
  'companies',(SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',cu.id,'companyId',cu.company_id,'company',cu.company,'businessUnitId',cu.business_unit_id,
    'businessUnit',cu.business_unit,'opened',cu.opened,'revision',cu.revision,
    'headcount',(SELECT count(*) FROM reasoned r WHERE r.unit_id=cu.id AND NOT r.left_review),
    'blockers',(SELECT count(DISTINCT r.id) FROM reasoned r WHERE r.unit_id=cu.id AND cardinality(r.blockers)>0),
    'pbps',(SELECT coalesce(jsonb_agg(jsonb_build_object('userId',pbps.user_id,'name',pbps.full_name) ORDER BY pbps.full_name,pbps.user_id),'[]'::jsonb) FROM pbps WHERE pbps.unit_id=cu.id))
    ORDER BY cu.business_unit,cu.company,cu.id),'[]'::jsonb) FROM cu),
  'tiles',(SELECT jsonb_build_object(
    'incrementEligible',count(*) FILTER(WHERE increment_reason IS NULL AND NOT left_review),
    'incrementNil',count(*) FILTER(WHERE increment_reason='nil' OR increment_reason='pipCase' AND facts->>'pipDecision'='confirm'),
    'notInIncrement',count(*) FILTER(WHERE increment_reason IS NOT NULL AND increment_reason<>'nil' AND NOT (increment_reason='pipCase' AND facts->>'pipDecision'='confirm') AND NOT undecided),
    'bonusEligible',count(*) FILTER(WHERE bonus_reason IS NULL AND NOT left_review),'bonusOut',count(*) FILTER(WHERE bonus_reason IS NOT NULL),
    'flagged',count(*) FILTER(WHERE flagged),'pip',count(*) FILTER(WHERE pip),'er',count(*) FILTER(WHERE er),'senior',count(*) FILTER(WHERE senior),
    'blockerPeople',count(*) FILTER(WHERE cardinality(blockers)>0),'blockers',coalesce(sum(cardinality(blockers)),0),
    'people',count(*) FILTER(WHERE NOT left_review)) FROM scoped),
  'cases',(SELECT jsonb_build_object('total',count(*) FILTER(WHERE pip OR er),
    'decided',count(*) FILTER(WHERE (pip OR er) AND NOT undecided AND char_length(btrim(coalesce(facts->>'caseReason','')))>=10),
    'due',(SELECT min(k.case_due) FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=chosen AND k.company_id IN(SELECT s.company_id FROM scoped s))) FROM scoped),
  'filters',(SELECT jsonb_build_object('all',count(*),'out',count(*) FILTER(WHERE increment_reason IS NOT NULL OR bonus_reason IS NOT NULL),
    'tag',count(*) FILTER(WHERE flagged),'blockers',count(*) FILTER(WHERE cardinality(blockers)>0),'cases',count(*) FILTER(WHERE pip OR er)) FROM scoped),
  'total',(SELECT count(*) FROM picked),
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('entryId',p.id,'unitId',p.unit_id,'revision',p.revision,'companyId',p.company_id,'company',p.company,
    'employeeCode',coalesce(p.source->>'employeeCode',''),'name',coalesce(p.source->>'name',''),'grade',coalesce(p.source->>'grade',''),
    'talent',p.facts->>'talent','performance',p.facts->>'performance','incrementReason',p.increment_reason,'bonusReason',p.bonus_reason,
    'joinedBefore',p.policy->>'joinedBefore','confirmedBy',p.policy->>'confirmedBy','left',p.left_review,'opened',p.opened,
    'flags',jsonb_build_object('pip',p.pip,'er',p.er,'notice',p.notice,'senior',p.senior,
     'bgDirect',coalesce(p.facts->>'confidentiality','')='bg' OR coalesce(p.source->>'confidentialityFloor','')='bg',
     'ecDirect',coalesce(p.facts->>'confidentiality','')='ec' OR coalesce(p.source->>'confidentialityFloor','')='ec'),
    'case',jsonb_build_object('er',p.er,'pip',p.pip,'erDecision',coalesce(p.facts->>'erDecision','pending'),'pipDecision',coalesce(p.facts->>'pipDecision','pending'),
     'reason',CASE WHEN p.pip OR p.er THEN p.facts->>'caseReason' END,'decidedAt',p.facts->>'caseDecidedAt',
     'decidedByName',(SELECT d.full_name FROM deciders d WHERE d.id::text=p.facts->>'caseDecidedBy'),'agreedWith',p.facts->>'caseAgreedWithName'),
    'blockers',to_jsonb(p.blockers)) ORDER BY p.business_unit,p.company,coalesce(p.source->>'employeeCode',''),p.id),'[]'::jsonb)
    FROM (SELECT * FROM picked ORDER BY business_unit,company,coalesce(source->>'employeeCode',''),id OFFSET off LIMIT lim) p),
  'blockers',(SELECT coalesce(jsonb_agg(jsonb_build_object('entryId',b.id,'unitId',b.unit_id,'company',b.company,'employeeCode',b.code_no,'name',b.name,'code',b.code,'employmentId',b.employment_id)
    ORDER BY b.company,b.name,b.code),'[]'::jsonb)
    FROM (SELECT s.id,s.unit_id,s.company,coalesce(s.source->>'employeeCode','') AS code_no,coalesce(s.source->>'name','') AS name,s.employment_id,c.code
     FROM scoped s CROSS JOIN LATERAL unnest(s.blockers) c(code) ORDER BY s.company,coalesce(s.source->>'name',''),s.id,c.code LIMIT 200) b),
  'sets',(SELECT jsonb_build_object('people',count(*) FILTER(WHERE NOT left_review),'companies',count(DISTINCT company_id),'businessUnits',count(DISTINCT business_unit_id),
    'rated',count(*) FILTER(WHERE NOT left_review AND coalesce(facts->>'talent','')<>'' AND coalesce(facts->>'performance','')<>''),
    'snapshot',(SELECT max(cu.snapshot_date) FROM cu)) FROM reasoned),
  'digest',CASE WHEN can_act THEN app.reward_data_digest(chosen) END,
  'certification',CASE WHEN can_act THEN app.reward_data_certification_state(chosen) END
 ) INTO result;
 RETURN result;
END $$;
