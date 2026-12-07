-- Board 6ea6a6fc (approved plan rev 1): cancel and restore a Rewards review, and remove a review plan together with
-- the reviews created from it. docs/adr/2026-12-07-reward-review-cancel-restore.md.
--
-- One decider for "may cancel / restore this review": app.reward_review_cancel_allowed(unit) - the whole-group full
-- set-up authority (app.reward_full_config_admin(), 8050: whole-group Group Rewards, CTRO or HR Admin, or a group
-- administrator), the company's HR Admin (app.reward_admin(company)), or a Group Rewards / CTRO seat on the review.
-- Cancel is refused once a review is Approved or Posted (corrections then go through an off-cycle change). A cancelled
-- review keeps status 'withdrawn' (shown as Cancelled), every entry and decision, and leaves the approval route.
--
-- The commands are owner definers so an authority without a seat on the review can act on it; each proves the tenant,
-- the authority, the revision and the state, takes one lock order (the reviews in id order, then their annual parents),
-- writes the Rewards change log (Activity: who, when, why) in the same transaction, and never loops per row:
--  - app.reward_review_cancel_rows: the one set-based cancel (internal);
--  - app.reward_review_cancel_apply: Cancel review (the service stamps the 'reward-unit.cancelled' event);
--  - app.reward_review_restore_apply: Restore, to the step recorded by the latest cancel; refused when the review plan
--    was removed, another review now holds the company's year, or (off-cycle) the balance no longer covers it;
--  - app.reward_config_item_reviews / app.reward_config_item_remove_reviews: removing a review plan lists its live
--    reviews (Drafts included) and cancels them in the same transaction when asked to, else refuses;
--  - app.reward_review_archive: Approvals > Archived reviews (Group Rewards, CTRO, EC) and the data check of live reviews
--    whose plan was removed;
--  - app.reward_review_cancel_recipients: the approvers waiting on the cancelled review (notification port).
--
-- A cancelled review frees its company's year: the annual unique index and the planned creator ignore status
-- 'withdrawn'; the creator takes over the cancelled review's company-year row through one owner-only UPDATE policy
-- bounded by its creation lease (7710's form). Owner-owned replacements (docs/SCALE-AND-RELEASE-RULES.md rule 9):
-- app.reward_config_create_planned_unit (8170 body), app.reward_preparation_decision_guard (3701 body) and
-- app.reward_preparation_notices_v2 (5420 body); only the marked lines change. No purpose-owned object is touched.
-- Rollback (manual, only if never relied upon): restate the three bodies, swap the index back, drop the policy and
-- the new functions. No data is changed by this migration.

-- 1. The company's year is held by a live annual review; a cancelled one no longer holds it.
CREATE UNIQUE INDEX reward_annual_unit_live_unique ON public.reward_unit(cycle_id,company_id,business_unit_id)
 WHERE kind='annual' AND deleted_at IS NULL AND status<>'withdrawn';
--> statement-breakpoint
DROP INDEX public.reward_annual_unit_unique;
--> statement-breakpoint

-- 2. The decider. Not viewing as someone else; a live review of this tenant.
CREATE FUNCTION app.reward_review_cancel_allowed(p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false) AND EXISTS(
  SELECT 1 FROM public.reward_unit u WHERE u.id=p_unit AND u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL
   AND (coalesce(app.reward_full_config_admin(),false) OR coalesce(app.reward_admin(u.company_id),false)
    OR EXISTS(SELECT 1 FROM app.reward_roles(u.id) r(role) WHERE r.role IN('gr','ctro'))))
$$;
REVOKE ALL ON FUNCTION app.reward_review_cancel_allowed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_review_cancel_allowed(uuid) TO ai_hr_app;
--> statement-breakpoint

-- 3. The one set-based cancel. The caller has proved the authority; this locks the reviews (id order) and their annual
--    parents (id order), cancels every one still before Approved, logs each in the change log and, when asked, appends
--    each review's 'reward-unit.cancelled' event (same payload shape as the service's). Returns one object per review.
CREATE FUNCTION app.reward_review_cancel_rows(p_ids uuid[],p_reason text,p_by text,p_source text,p_events boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();actor uuid:=app.current_user_id();actor_person uuid;result jsonb;
BEGIN
 IF t IS NULL OR actor IS NULL THEN RAISE EXCEPTION 'Rewards review cancellation requires a signed-in user' USING ERRCODE='42501';END IF;
 IF char_length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 4000 THEN RAISE EXCEPTION 'Rewards review cancellation requires a reason' USING ERRCODE='22023';END IF;
 SELECT a.person_id INTO actor_person FROM public.app_user a WHERE a.id=actor AND a.tenant_id=t AND a.archived_at IS NULL;
 PERFORM 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.id=ANY(p_ids) ORDER BY u.id FOR UPDATE;
 PERFORM 1 FROM public.reward_unit p WHERE p.tenant_id=t
  AND p.id IN(SELECT c.parent_unit_id FROM public.reward_unit c WHERE c.tenant_id=t AND c.id=ANY(p_ids) AND c.parent_unit_id IS NOT NULL)
  ORDER BY p.id FOR UPDATE;
 PERFORM set_config('app.reward_review_lifecycle',txid_current()::text,true);
 WITH before AS MATERIALIZED(
  SELECT u.id,u.status,u.revision,u.approved_digest,u.company_id,c.legal_name AS company,y.year AS cycle_year,y.name AS cycle_name
  FROM public.reward_unit u JOIN public.company c ON c.id=u.company_id AND c.tenant_id=u.tenant_id
  JOIN public.reward_cycle y ON y.id=u.cycle_id AND y.tenant_id=u.tenant_id
  WHERE u.tenant_id=t AND u.id=ANY(p_ids) AND u.deleted_at IS NULL AND u.status IN('draft','bg','gr','ctro','ec')
 ),changed AS(
  UPDATE public.reward_unit u SET status='withdrawn',approved_digest=NULL,revision=u.revision+1,updated_at=now()
  FROM before b WHERE u.id=b.id AND u.tenant_id=t RETURNING u.*
 ),hashed AS MATERIALIZED(
  SELECT b.*,encode(sha256(convert_to(to_jsonb(x)::text,'UTF8')),'hex') AS row_hash FROM before b JOIN changed x ON x.id=b.id
 ),logged AS(
  INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
  SELECT t,'plan','review-cancelled',h.id,left(h.company||' · '||h.cycle_name,300),ARRAY[h.company_id],(h.revision+1)::text,'user',actor,actor_person,btrim(p_reason),false,1,
   jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('key','state','label','State','before',h.status,'after','cancelled')),'source',p_source),h.id,'{}'::uuid[],NULL
  FROM hashed h RETURNING id
 ),evented AS(
  INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  SELECT t,'reward-unit',h.id,'reward-unit.cancelled','user',actor,jsonb_build_object('cancelRowHash',h.row_hash,'fromStage',h.status,'reason',btrim(p_reason),
   'revision',h.revision,'before',jsonb_build_object('status',h.status,'revision',h.revision),'after',jsonb_build_object('status','withdrawn','revision',h.revision+1),
   'priorDigest',h.approved_digest,'companyId',h.company_id,'company',h.company,'year',h.cycle_year,'by',p_by,'source',p_source)
  FROM hashed h WHERE p_events RETURNING id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',h.id,'fromStage',h.status,'revision',h.revision,'hash',h.row_hash,'priorDigest',h.approved_digest,
  'companyId',h.company_id,'company',h.company,'year',h.cycle_year,'logged',(SELECT count(*) FROM logged),'evented',(SELECT count(*) FROM evented)) ORDER BY h.id),'[]'::jsonb)
 INTO result FROM hashed h;
 PERFORM set_config('app.reward_review_lifecycle','',true);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION app.reward_review_cancel_rows(uuid[],text,text,text,boolean) FROM PUBLIC;
--> statement-breakpoint

-- 4. Cancel review (header, Approvals, the data check). The service stamps the event with the returned facts.
CREATE FUNCTION app.reward_review_cancel_apply(p_unit uuid,p_revision integer,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();why text:=btrim(coalesce(p_reason,''));u public.reward_unit;roles text[];by_role text;rows jsonb;uploaded boolean;
 previous text:=coalesce(current_setting('app.reward_config_item_reading',true),'');
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL THEN RETURN jsonb_build_object('error','scope');END IF;
 IF char_length(why) NOT BETWEEN 10 AND 4000 THEN RETURN jsonb_build_object('error','reason');END IF;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','missing');END IF;
 IF NOT app.reward_review_cancel_allowed(u.id) THEN RETURN jsonb_build_object('error','scope');END IF;
 IF u.revision IS DISTINCT FROM p_revision THEN RETURN jsonb_build_object('error','changed');END IF;
 IF u.status IN('approved','posted') THEN RETURN jsonb_build_object('error','approved');END IF;
 IF u.status NOT IN('draft','bg','gr','ctro','ec') THEN RETURN jsonb_build_object('error','closed');END IF;
 roles:=ARRAY(SELECT app.reward_roles(u.id));
 -- An uploaded review keeps its own route rule (2208): Group Rewards or the company's HR Admin.
 PERFORM set_config('app.reward_config_item_reading',txid_current()::text,true);
 uploaded:=EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t);
 PERFORM set_config('app.reward_config_item_reading',previous,true);
 IF uploaded AND NOT('gr'=ANY(roles) OR coalesce(app.reward_admin(u.company_id),false)) THEN RETURN jsonb_build_object('error','uploaded');END IF;
 by_role:=CASE WHEN 'gr'=ANY(roles) THEN 'gr' WHEN 'ctro'=ANY(roles) THEN 'ctro' ELSE 'hr_admin' END;
 rows:=app.reward_review_cancel_rows(ARRAY[u.id],why,by_role,'review',false);
 IF jsonb_array_length(rows)<>1 THEN RAISE EXCEPTION 'Rewards review cancellation did not apply' USING ERRCODE='40001';END IF;
 RETURN (rows->0)||jsonb_build_object('by',by_role);
END $$;
REVOKE ALL ON FUNCTION app.reward_review_cancel_apply(uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_review_cancel_apply(uuid,integer,text) TO ai_hr_app;
--> statement-breakpoint

-- 5. Restore a cancelled review to the step its latest cancel recorded (fromStage), with the approval digest it had
--    then (priorDigest), so its current approver decides it as before. Locks: the company-year key review creation
--    takes (annual), the review, then its annual parents (off-cycle). Refused when the review plan was removed, when
--    another live annual review holds the company's year, and (off-cycle past Draft) when the company's balance no
--    longer covers the request or another open request covers one of its people. An uploaded review is not restored.
CREATE FUNCTION app.reward_review_restore_apply(p_unit uuid,p_revision integer,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();actor uuid:=app.current_user_id();why text:=btrim(coalesce(p_reason,''));u public.reward_unit;yr integer;
 previous text:=coalesce(current_setting('app.reward_config_item_reading',true),'');cancelled jsonb;target text;uploaded boolean;removed boolean;
 frozen bigint;committed bigint;own bigint;label text;company_name text;
BEGIN
 IF t IS NULL OR actor IS NULL THEN RETURN jsonb_build_object('error','scope');END IF;
 IF char_length(why) NOT BETWEEN 10 AND 4000 THEN RETURN jsonb_build_object('error','reason');END IF;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t AND deleted_at IS NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','missing');END IF;
 IF NOT app.reward_review_cancel_allowed(u.id) THEN RETURN jsonb_build_object('error','scope');END IF;
 SELECT y.year,y.name,c.legal_name INTO yr,label,company_name FROM public.reward_cycle y JOIN public.company c ON c.id=u.company_id AND c.tenant_id=y.tenant_id
  WHERE y.id=u.cycle_id AND y.tenant_id=t;
 IF u.kind='annual' THEN PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':company-year:'||u.company_id::text||':'||yr::text,2203));END IF;
 SELECT * INTO u FROM public.reward_unit WHERE id=p_unit AND tenant_id=t FOR UPDATE;
 IF u.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('error','missing');END IF;
 IF u.revision IS DISTINCT FROM p_revision THEN RETURN jsonb_build_object('error','changed');END IF;
 IF u.status<>'withdrawn' THEN RETURN jsonb_build_object('error','state');END IF;
 PERFORM set_config('app.reward_config_item_reading',txid_current()::text,true);
 uploaded:=EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t);
 removed:=EXISTS(SELECT 1 FROM public.reward_unit_setup s JOIN public.reward_plan_setup p ON p.tenant_id=s.tenant_id AND p.version_id=s.plan_version_id
  JOIN public.reward_config_item_state x ON x.tenant_id=p.tenant_id AND x.item_kind='plan' AND x.item_id=p.group_id
  WHERE s.unit_id=u.id AND s.tenant_id=t);
 PERFORM set_config('app.reward_config_item_reading',previous,true);
 IF uploaded THEN RETURN jsonb_build_object('error','uploaded');END IF;
 SELECT ev.payload INTO cancelled FROM public.domain_event ev WHERE ev.tenant_id=t AND ev.aggregate_type='reward-unit' AND ev.aggregate_id=u.id
  AND ev.event_type='reward-unit.cancelled' ORDER BY ev.occurred_at DESC,ev.sequence DESC LIMIT 1;
 target:=cancelled->>'fromStage';
 IF target IS NULL OR target NOT IN('draft','bg','gr','ctro','ec','approved') THEN RETURN jsonb_build_object('error','unknown');END IF;
 IF removed THEN RETURN jsonb_build_object('error','plan');END IF;
 IF u.kind='annual' AND EXISTS(SELECT 1 FROM public.reward_unit o JOIN public.reward_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id
  WHERE o.tenant_id=t AND o.company_id=u.company_id AND c.year=yr AND o.kind='annual' AND o.deleted_at IS NULL AND o.status<>'withdrawn' AND o.id<>u.id) THEN
  RETURN jsonb_build_object('error','taken');
 END IF;
 IF u.kind<>'annual' AND u.parent_unit_id IS NOT NULL AND target IN('bg','gr','ctro','ec','approved') THEN
  PERFORM 1 FROM public.reward_unit p WHERE p.tenant_id=t AND p.cycle_id=u.cycle_id AND p.company_id=u.company_id AND p.kind='annual' AND p.status='posted'
   AND p.deleted_at IS NULL ORDER BY p.id FOR UPDATE;
  SELECT coalesce(sum((p.funding_cents->>'standard')::bigint+(p.funding_cents->>'h')::bigint),0) INTO frozen FROM public.reward_unit p
   WHERE p.tenant_id=t AND p.cycle_id=u.cycle_id AND p.company_id=u.company_id AND p.kind='annual' AND p.status='posted' AND p.deleted_at IS NULL;
  SELECT coalesce(sum((c.reserved_cents->>'standard')::bigint+(c.reserved_cents->>'h')::bigint),0) INTO committed
   FROM public.reward_unit c JOIN public.reward_unit p ON p.id=c.parent_unit_id AND p.tenant_id=c.tenant_id
   WHERE c.tenant_id=t AND c.id<>u.id AND c.kind<>'annual' AND c.deleted_at IS NULL AND c.status IN('bg','gr','ctro','ec','approved','posted')
    AND p.cycle_id=u.cycle_id AND p.company_id=u.company_id AND p.kind='annual' AND p.status='posted' AND p.deleted_at IS NULL;
  own:=coalesce((u.reserved_cents->>'standard')::bigint,0)+coalesce((u.reserved_cents->>'h')::bigint,0);
  IF own>greatest(0,frozen-committed) THEN RETURN jsonb_build_object('error','funding');END IF;
  IF EXISTS(SELECT 1 FROM public.reward_entry own_entry JOIN public.reward_entry other_entry ON other_entry.employment_id=own_entry.employment_id AND other_entry.tenant_id=own_entry.tenant_id
   JOIN public.reward_unit other_unit ON other_unit.id=other_entry.unit_id AND other_unit.tenant_id=other_entry.tenant_id
   JOIN public.reward_unit p ON p.id=other_unit.parent_unit_id AND p.tenant_id=other_unit.tenant_id
   WHERE own_entry.unit_id=u.id AND own_entry.tenant_id=t AND other_unit.id<>u.id AND other_unit.deleted_at IS NULL
    AND other_unit.status IN('bg','gr','ctro','ec','approved') AND p.cycle_id=u.cycle_id AND p.company_id=u.company_id) THEN
   RETURN jsonb_build_object('error','duplicate');
  END IF;
 END IF;
 PERFORM set_config('app.reward_review_lifecycle',txid_current()::text,true);
 UPDATE public.reward_unit SET status=target,approved_digest=CASE WHEN target='draft' THEN NULL ELSE cancelled->>'priorDigest' END,
  revision=revision+1,updated_at=now() WHERE id=u.id AND tenant_id=t;
 PERFORM set_config('app.reward_review_lifecycle','',true);
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,actor_id,actor_person_id,reason,high_impact,changed_count,summary,subject_unit_id,subject_entry_ids,restored_from)
 VALUES(t,'plan','review-restored',u.id,left(company_name||' · '||label,300),ARRAY[u.company_id],(u.revision+1)::text,'user',actor,
  (SELECT a.person_id FROM public.app_user a WHERE a.id=actor AND a.tenant_id=t AND a.archived_at IS NULL),why,false,1,
  jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('key','state','label','State','before','cancelled','after',target))),u.id,'{}'::uuid[],NULL);
 RETURN jsonb_build_object('unitId',u.id,'toStage',target,'revision',u.revision,'currentRevision',u.revision+1,'companyId',u.company_id,'company',company_name,'year',yr);
END $$;
REVOKE ALL ON FUNCTION app.reward_review_restore_apply(uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_review_restore_apply(uuid,integer,text) TO ai_hr_app;
--> statement-breakpoint

-- 6. 3701's preparation decision guard, restated: a Restore (the owner's marked call above) returns a cancelled review
--    to its recorded step even while its preparation is not released. Only the marked lines change.
CREATE OR REPLACE FUNCTION app.reward_preparation_decision_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,app AS $$
BEGIN
 IF NEW.kind<>'annual' OR NOT NEW.preparation_required OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
 -- 6ea6a6fc: the owner's Restore (app.reward_review_restore_apply, which marks its own transaction) returns a cancelled
 -- review to its recorded step. The mark counts only inside that definer's owner.
 IF OLD.status='withdrawn' AND coalesce(current_setting('app.reward_review_lifecycle',true),'')=txid_current()::text
  AND current_user=pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc p WHERE p.oid='app.reward_review_restore_apply(uuid,integer,text)'::regprocedure)) THEN RETURN NEW; END IF;
 IF NEW.status IN('withdrawn','rejected') OR coalesce((app.reward_preparation_view(NEW.id)->>'released')::boolean,false) THEN RETURN NEW; END IF;
 IF NEW.status='draft' AND OLD.status NOT IN('posted','withdrawn','rejected') THEN
  IF 'gr'=ANY(ARRAY(SELECT app.reward_roles(NEW.id))) AND EXISTS(
   SELECT 1 FROM public.reward_governance_history h WHERE h.unit_id=NEW.id AND h.tenant_id=NEW.tenant_id
   AND h.kind='preparation-reopen' AND h.actor_id=app.current_user_id() AND length(trim(h.reason))>=10
   AND h.xmin=pg_current_xact_id()::xid) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'A current reasoned Group Rewards change is required to restart preparation';
 END IF;
 IF NOT coalesce((app.reward_preparation_view(NEW.id)->>'released')::boolean,false) THEN
  RAISE EXCEPTION 'Preparation must be independently checked and released before a review decision';
 END IF;
 RETURN NEW;
END $$;

--> statement-breakpoint

-- 7. Review creation takes over a cancelled review's company-year row: one owner-only UPDATE rule, bounded like 7710's
--    INSERT rule by the creation lease's company (a once-per-statement answer). app.reward_config_create_planned_unit
--    (8170 body) changes only the company-year guard and the row write (marked).
CREATE POLICY reward_config_creation_year_repoint ON public.reward_company_year_review FOR UPDATE TO ai_hr_owner
 USING(tenant_id=app.current_tenant_id() AND company_id=(SELECT app.reward_config_creation_company()))
 WITH CHECK(tenant_id=app.current_tenant_id() AND company_id=(SELECT app.reward_config_creation_company()));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_config_create_planned_unit(wanted_version uuid,wanted_company uuid,wanted_business_unit uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE t uuid:=app.current_tenant_id();actor uuid:=app.current_user_id();p reward_plan_setup%ROWTYPE;b jsonb;s jsonb;v jsonb;pat reward_pat_version%ROWTYPE;policy jsonb;cycle uuid;existing_cycle_name text;unit uuid:=gen_random_uuid();source jsonb;row record;overlap boolean;pending_names text;company_tags jsonb;plan_year integer;seated boolean;
BEGIN
 -- The same lock order as setupTenant and the installed 4100 entry point, ahead of the plan and company locks.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('access-configuration:'||t::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':plans',2203));
 -- 9f987772: Group Rewards (set-up authority) or CTRO and HR Admin, as the configuration editor of the company with Full
 -- on the plan page (app.reward_config_page_allowed). 'seated' keeps its 7710 meaning for the lease and the own-pay rule;
 -- since 5785648f nobody is seated on the review.
 seated:=coalesce(app.reward_setup_allowed(wanted_company,'manage'),false);
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_not_viewing_as(),false) OR NOT(seated OR coalesce(app.reward_config_page_allowed(wanted_company,'plans.manage','manage'),false)) THEN RAISE EXCEPTION 'Group Rewards plan creation authority required' USING ERRCODE='42501';END IF;
 -- 5620: the company-year key's plan year is read here, by this function under its own row security, and a plan it
 -- cannot see is refused before that lock (5580/5600 hashed a NULL year, so no lock was taken at all).
 SELECT year INTO plan_year FROM reward_plan_setup WHERE tenant_id=t AND version_id=wanted_version AND state='approved';
 IF plan_year IS NULL THEN RAISE EXCEPTION 'Current approved plan and available legal employer required';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':company-year:'||wanted_company::text||':'||plan_year::text,2203));
 -- The annual-admission guard (app.reward_policy_binding_guard) admits this owner writer only inside this call.
 PERFORM set_config('app.reward_config_creating',txid_current()::text,true);
 SELECT * INTO p FROM reward_plan_setup WHERE tenant_id=t AND version_id=wanted_version AND state='approved';
 IF p.version_id IS NULL OR p.year IS DISTINCT FROM plan_year OR NOT app.reward_config_company_eligible(wanted_company,p.year) OR p.snapshot_date>timezone('Asia/Kuala_Lumpur',now())::date THEN RAISE EXCEPTION 'Current approved plan and available legal employer required';END IF;
 -- 5785648f: Group Rewards is a whole-group role. Every review, whoever creates it, is finished and routed by Group Rewards
 -- reaching it through an active, eligible whole-group grant (app.reward_roles, 2250), so one must exist before any creation.
 IF NOT app.reward_config_group_rewards_reachable() THEN RAISE EXCEPTION 'No Group Rewards person can reach this review' USING ERRCODE='42501';END IF;
 -- The creation lease: this transaction, this actor, this company and plan group. The owner policies on
 -- reward_setup_cycle and reward_company_year_review and the completion definers admit only what it names.
 IF EXISTS(SELECT 1 FROM app.reward_config_creation_lease WHERE tenant_id=t AND xact_id=txid_current()) THEN RAISE EXCEPTION 'Finish the review being created first';END IF;
 INSERT INTO app.reward_config_creation_lease(tenant_id,xact_id,actor_id,company_id,group_id,unit_id,seated) VALUES(t,txid_current(),actor,wanted_company,p.group_id,unit,seated);
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':pat:'||wanted_company::text||':'||p.year::text,2203));
 company_tags:=app.reward_config_company_structure(wanted_company,p.snapshot_date);IF company_tags->>'status' IS DISTINCT FROM 'ready' OR nullif(company_tags->>'businessUnitId','')::uuid IS DISTINCT FROM wanted_business_unit THEN RAISE EXCEPTION 'Confirmed dated company Business unit required at the approved plan snapshot' USING ERRCODE='22023';END IF;
 SELECT value INTO b FROM jsonb_array_elements(p.bindings) WHERE value->>'companyId'=wanted_company::text AND value->>'businessUnitId'=wanted_business_unit::text;
 IF b IS NULL OR NOT EXISTS(SELECT 1 FROM reward_plan_company c WHERE c.tenant_id=t AND c.company_id=wanted_company AND c.year=p.year AND c.plan_version_id=wanted_version) THEN RAISE EXCEPTION 'Company is not assigned to this approved plan';END IF;
 -- 6ea6a6fc: a cancelled review (status withdrawn) no longer holds the company's year; every other status still does.
 IF EXISTS(SELECT 1 FROM reward_unit u JOIN reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id WHERE u.tenant_id=t AND u.company_id=wanted_company AND c.year=p.year AND u.kind='annual' AND u.deleted_at IS NULL AND u.status<>'withdrawn') OR EXISTS(SELECT 1 FROM reward_company_year_review r WHERE r.tenant_id=t AND r.company_id=wanted_company AND r.year=p.year AND NOT EXISTS(SELECT 1 FROM reward_unit x WHERE x.id=r.unit_id AND x.tenant_id=r.tenant_id AND x.status='withdrawn' AND x.deleted_at IS NULL)) THEN RAISE EXCEPTION 'Company already has a review for this reward year';END IF;
 SELECT rv.data INTO s FROM reward_library_version rv JOIN reward_library l ON l.id=rv.library_id AND l.tenant_id=rv.tenant_id WHERE rv.id=(b->>'salaryVersionId')::uuid AND rv.tenant_id=t AND rv.state='confirmed' AND l.kind='salary' AND l.year=p.year;
 SELECT rv.data INTO v FROM reward_library_version rv JOIN reward_library l ON l.id=rv.library_id AND l.tenant_id=rv.tenant_id WHERE rv.id=(b->>'bonusVersionId')::uuid AND rv.tenant_id=t AND rv.state='confirmed' AND l.kind='bonus' AND l.year=p.year;
 SELECT * INTO pat FROM reward_pat_version WHERE tenant_id=t AND company_id=wanted_company AND year=p.year AND state='confirmed' ORDER BY revision DESC LIMIT 1;
 IF s IS NULL OR v IS NULL OR pat.id IS NULL OR(pat.inputs->>'targetCents')::bigint<=0 OR coalesce(pat.inputs->>'actualCents',pat.inputs->>'forecastCents') IS NULL THEN RAISE EXCEPTION 'Confirmed libraries and PAT are required';END IF;
 source:=app.reward_config_policy_source(wanted_version);policy:=source->'policy';
 policy:=app.reward_config_planned_policy_snapshot(policy,s,v,pat.inputs);
 -- 3ce28eef: every review of the year joins the year's cycle (app.reward_year_cycle_ensure: found or started under the
 -- year lock); the plan group's link is still recorded for its first review. The cycle name is the year's.
 cycle:=app.reward_year_cycle_ensure(p.year,actor,p.cycle_name);
 IF NOT EXISTS(SELECT 1 FROM reward_setup_cycle link WHERE link.tenant_id=t AND link.group_id=p.group_id AND link.year=p.year) THEN INSERT INTO reward_setup_cycle VALUES(t,p.group_id,p.year,wanted_version,cycle);END IF;
 INSERT INTO reward_unit(id,tenant_id,created_by,cycle_id,company_id,business_unit_id,policy,policy_group_version_id,snapshot_date) VALUES(unit,t,actor,cycle,wanted_company,wanted_business_unit,policy,wanted_version,p.snapshot_date);
 -- 6ea6a6fc: the year row of a cancelled review is taken over by this review (the creation lease's company only,
 -- reward_config_creation_year_repoint); otherwise the row is new.
 UPDATE reward_company_year_review SET unit_id=unit,kind='planned' WHERE tenant_id=t AND company_id=wanted_company AND year=p.year;
 IF NOT FOUND THEN INSERT INTO reward_company_year_review VALUES(t,wanted_company,p.year,unit,'planned');END IF;
 INSERT INTO reward_unit_setup(unit_id,tenant_id,plan_version_id,salary_version_id,bonus_version_id,pat_version_id) VALUES(unit,t,wanted_version,(b->>'salaryVersionId')::uuid,(b->>'bonusVersionId')::uuid,pat.id);
 -- 5785648f: no per-review Group Rewards seat for the creator (Group Rewards cannot be per-review). The creation lease
 -- admits the completion in this transaction; afterwards the creator reaches the review through their own grants.
 SELECT string_agg(coalesce(e.employee_code,e.id::text)||' · '||pe.full_name,'; ' ORDER BY e.employee_code,e.id) INTO pending_names FROM employment e JOIN person pe ON pe.id=e.person_id AND pe.tenant_id=e.tenant_id AND pe.import_pending_attempt_id IS NULL WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND e.hired_on<=p.snapshot_date AND(e.terminated_on IS NULL OR e.terminated_on>p.snapshot_date) AND app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'companyId'=wanted_company::text AND coalesce(app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'status','pending') NOT IN('legacy','ready');
 IF pending_names IS NOT NULL THEN RAISE EXCEPTION 'Group structure tagging is pending: %',pending_names;END IF;
 SELECT EXISTS(SELECT 1 FROM employment e JOIN assignment a ON a.employment_id=e.id AND a.tenant_id=e.tenant_id WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'companyId'=wanted_company::text AND e.hired_on<=p.snapshot_date AND(e.terminated_on IS NULL OR e.terminated_on>p.snapshot_date) AND (CASE WHEN app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'status'='legacy' THEN a.business_unit_id ELSE nullif(app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'businessUnitId','')::uuid END)=wanted_business_unit AND a.valid_from<=p.snapshot_date AND(a.valid_to IS NULL OR a.valid_to>p.snapshot_date) AND a.superseded_at IS NULL GROUP BY e.id HAVING count(*)>1) INTO overlap;
 IF overlap THEN RAISE EXCEPTION 'An employee has overlapping assignments; correct Personnel before creating reviews';END IF;
 FOR row IN SELECT e.*,a.id AS assignment_id,a.position_id AS assignment_position_id,j.code AS grade_code,pe.full_name,comp.id AS compensation_id,comp.basic_salary,comp.currency AS comp_currency,comp.pay_mode,comp.valid_from AS pay_from,pr.id AS review_id,pr.overall_rating
 FROM employment e JOIN person pe ON pe.id=e.person_id AND pe.tenant_id=e.tenant_id AND pe.import_pending_attempt_id IS NULL JOIN assignment a ON a.employment_id=e.id AND a.tenant_id=e.tenant_id
 LEFT JOIN job_grade j ON j.id=e.grade_id AND j.tenant_id=e.tenant_id
 LEFT JOIN LATERAL(SELECT * FROM compensation c WHERE c.employment_id=e.id AND c.tenant_id=e.tenant_id AND c.valid_from<=p.snapshot_date AND(c.valid_to IS NULL OR c.valid_to>p.snapshot_date) AND c.superseded_at IS NULL ORDER BY c.valid_from DESC,c.id DESC LIMIT 1)comp ON true
 LEFT JOIN LATERAL(SELECT r.id,r.overall_rating FROM performance_review r JOIN review_cycle c ON c.id=r.cycle_id AND c.tenant_id=r.tenant_id WHERE r.employment_id=e.id AND r.tenant_id=e.tenant_id AND r.closed_at IS NOT NULL AND c.period_start<=make_date(p.year,12,31) AND c.period_end>=make_date(p.year,1,1) ORDER BY r.closed_at DESC,r.id DESC LIMIT 1)pr ON true
 WHERE e.tenant_id=t AND e.import_pending_attempt_id IS NULL AND app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'companyId'=wanted_company::text AND e.hired_on<=p.snapshot_date AND(e.terminated_on IS NULL OR e.terminated_on>p.snapshot_date) AND (CASE WHEN app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'status'='legacy' THEN a.business_unit_id ELSE nullif(app.reward_config_source_org_tags(e.id,p.snapshot_date)->>'businessUnitId','')::uuid END)=wanted_business_unit AND a.valid_from<=p.snapshot_date AND(a.valid_to IS NULL OR a.valid_to>p.snapshot_date) AND a.superseded_at IS NULL
 LOOP
 INSERT INTO reward_entry(tenant_id,unit_id,employment_id,source,facts,recommendation) VALUES(t,unit,row.id,jsonb_build_object('employmentId',row.id,'assignmentId',row.assignment_id,'positionId',row.assignment_position_id,'personId',row.person_id,'compensationId',row.compensation_id,'employeeCode',coalesce(row.employee_code,row.id::text),'name',row.full_name,'grade',regexp_replace(coalesce(row.grade_code,''),'^JG[[:space:]]*','','i'),'gradeId',row.grade_id,'basicCents',coalesce(round(row.basic_salary*100),0),'currency',coalesce(row.comp_currency,'MYR'),'payMode',coalesce(row.pay_mode,'monthly'),'hiredOn',row.hired_on,'confirmedOn',row.confirmation_date,'notice',(row.tender_resignation_date IS NOT NULL AND row.tender_resignation_date<=p.snapshot_date) OR(row.resignation_date IS NOT NULL AND row.resignation_date<=p.snapshot_date),'lastPayChange',CASE WHEN row.pay_from>row.hired_on THEN row.pay_from ELSE NULL END,'confirmationPayChange',coalesce(row.pay_from=row.confirmation_date AND row.pay_from>row.hired_on,false),'performanceReviewId',row.review_id,'performanceRating',row.overall_rating,'architecture',app.reward_config_architecture_for_source(unit,row.id,row.assignment_position_id,p.snapshot_date),'payChanges',coalesce((SELECT jsonb_agg(jsonb_build_object('on',x.valid_from,'basicCents',round(x.basic_salary*100),'kind',app.reward_config_snapshot_pay_change_kind(x.id)) ORDER BY x.valid_from,x.id) FROM(SELECT c.*,lag(c.basic_salary)over(ORDER BY c.valid_from,c.id) AS prior_basic FROM compensation c WHERE c.employment_id=row.id AND c.tenant_id=t AND c.superseded_at IS NULL)x WHERE x.prior_basic IS NOT NULL AND x.basic_salary<>x.prior_basic AND x.valid_from>row.hired_on AND x.valid_from BETWEEN make_date(p.year,1,1) AND make_date(p.year+1,12,31)),'[]'::jsonb)),
 '{"talent":null,"performance":null,"confidentiality":"standard","seniorPlan":false,"erCase":false,"pipCase":false,"erDecision":"pending","pipDecision":"pending","caseReason":"","segment":"","branch":"","reviewed":false}'::jsonb,
 '{"meritBp":null,"promotionGrade":null,"promotionBp":null,"specialBp":null,"multiplierBp":null,"bonusCents":null,"lumpCents":null,"reason":"","currentRoleSummary":"","proposedRoleSummary":""}'::jsonb);
 END LOOP;
 -- 9f987772: a creator without a seat never creates the review that covers their own pay. The check is on the PERSON,
 -- so another login of the same person is refused too; the RAISE rolls back the whole company transaction.
 IF NOT seated AND EXISTS(SELECT 1 FROM reward_entry en JOIN employment e ON e.id=en.employment_id AND e.tenant_id=en.tenant_id
  JOIN app_user a ON a.person_id=e.person_id AND a.tenant_id=e.tenant_id WHERE en.unit_id=unit AND en.tenant_id=t AND a.id=actor) THEN
  RAISE EXCEPTION 'Includes your own pay - another administrator must create this review' USING ERRCODE='42501';
 END IF;
 INSERT INTO domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload) VALUES(t,'reward-unit',unit,'reward-unit.approved-plan-admitted','user',actor,jsonb_build_object('creatorSeated',seated,'planVersionId',wanted_version,'salaryVersionId',b->>'salaryVersionId','bonusVersionId',b->>'bonusVersionId','patVersionId',pat.id));
 PERFORM set_config('app.reward_config_creating','',true);
 RETURN unit;
END $$;

--> statement-breakpoint

-- 8. Home's preparing notices (5420 body): only a live review is announced.
CREATE OR REPLACE FUNCTION app.reward_preparation_notices_v2() RETURNS TABLE("unitId" uuid,"companyId" uuid,company text,"businessUnitId" uuid,unit text,cycle text,year integer,"expectedRelease" text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE candidate record; notice jsonb;
BEGIN
 FOR candidate IN SELECT u.id,u.company_id,c.legal_name,u.business_unit_id,coalesce(nullif(trim(b.label),''),b.code) AS unit_label,cy.name AS cycle_name,cy.year AS cycle_year
  FROM public.reward_unit u JOIN public.company c ON c.id=u.company_id AND c.tenant_id=u.tenant_id
  JOIN public.business_unit b ON b.id=u.business_unit_id AND b.tenant_id=u.tenant_id
  JOIN public.reward_cycle cy ON cy.id=u.cycle_id AND cy.tenant_id=u.tenant_id
  -- 6ea6a6fc: a cancelled (or rejected) review is no longer announced as preparing.
  WHERE u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL AND u.kind='annual' AND u.preparation_required AND u.status NOT IN('withdrawn','rejected')
  ORDER BY c.legal_name,unit_label,cy.name,u.id
 LOOP
  notice:=app.reward_preparation_view(candidate.id);
  IF notice IS NOT NULL AND NOT (notice->>'released')::boolean AND NOT (notice->>'setupVisible')::boolean THEN
   "unitId":=candidate.id;"companyId":=candidate.company_id;company:=candidate.legal_name;"businessUnitId":=candidate.business_unit_id;
   unit:=candidate.unit_label;cycle:=candidate.cycle_name;year:=candidate.cycle_year;"expectedRelease":=notice->>'expectedRelease';RETURN NEXT;
  END IF;
 END LOOP;
END $$;

--> statement-breakpoint

-- 9. Removing a review plan: the reviews created from it (any live status, Drafts included), and those that stay
--    (Approved or Posted). Whole-group full set-up authority only (the remover); one statement, at most 200 of each.
CREATE FUNCTION app.reward_config_item_reviews(p_kind text,p_item uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();previous text:=coalesce(current_setting('app.reward_config_item_reading',true),'');result jsonb;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT coalesce(app.reward_full_config_admin(),false) OR p_kind IS DISTINCT FROM 'plan' OR p_item IS NULL THEN
  RETURN jsonb_build_object('cancel','[]'::jsonb,'stay','[]'::jsonb);
 END IF;
 PERFORM set_config('app.reward_config_item_reading',txid_current()::text,true);
 WITH linked AS MATERIALIZED(
  SELECT u.id,u.status,c.legal_name AS company,coalesce(nullif(btrim(b.label),''),b.code) AS business_unit,y.year,y.name AS cycle
  FROM public.reward_unit u JOIN public.company c ON c.id=u.company_id AND c.tenant_id=u.tenant_id
  JOIN public.business_unit b ON b.id=u.business_unit_id AND b.tenant_id=u.tenant_id
  JOIN public.reward_cycle y ON y.id=u.cycle_id AND y.tenant_id=u.tenant_id
  WHERE u.tenant_id=t AND u.deleted_at IS NULL AND u.status IN('draft','bg','gr','ctro','ec','approved','posted')
   AND EXISTS(SELECT 1 FROM public.reward_unit_setup s JOIN public.reward_plan_setup p ON p.tenant_id=s.tenant_id AND p.version_id=s.plan_version_id
    WHERE s.unit_id=u.id AND s.tenant_id=u.tenant_id AND p.group_id=p_item)
 )
 SELECT jsonb_build_object(
  'cancel',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'company',l.company,'businessUnit',l.business_unit,'year',l.year,'cycle',l.cycle,'status',l.status) ORDER BY l.company,l.business_unit,l.id)
   FROM (SELECT * FROM linked WHERE status IN('draft','bg','gr','ctro','ec') ORDER BY company,business_unit,id LIMIT 200) l),'[]'::jsonb),
  'stay',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'company',l.company,'businessUnit',l.business_unit,'year',l.year,'cycle',l.cycle,'status',l.status) ORDER BY l.company,l.business_unit,l.id)
   FROM (SELECT * FROM linked WHERE status IN('approved','posted') ORDER BY company,business_unit,id LIMIT 200) l),'[]'::jsonb),
  'cancelCount',(SELECT count(*) FROM linked WHERE status IN('draft','bg','gr','ctro','ec')))
 INTO result;
 PERFORM set_config('app.reward_config_item_reading',previous,true);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION app.reward_config_item_reviews(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_config_item_reviews(text,uuid) TO ai_hr_app;
--> statement-breakpoint

-- 10. Remove a set-up item. A review plan with live reviews is refused ('reward-config-item-reviews') unless the remover
--     asks to cancel them: then they are cancelled set-based, with the one reason, in this transaction, before the
--     plan is removed through 8080's own command. Approved and Posted reviews stay as they are. Other kinds: 8080.
CREATE FUNCTION app.reward_config_item_remove_reviews(p_kind text,p_item uuid,p_reason text,p_cancel boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();actor uuid:=app.current_user_id();why text:=btrim(coalesce(p_reason,''));
 previous text:=coalesce(current_setting('app.reward_config_item_reading',true),'');live uuid[]:='{}';by_role text;cancelled jsonb:='[]'::jsonb;outcome jsonb;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_full_config_admin(),false) THEN
  RAISE EXCEPTION 'reward-config-item-forbidden' USING ERRCODE='42501';
 END IF;
 IF p_kind='plan' AND p_item IS NOT NULL AND char_length(why) BETWEEN 10 AND 2000 THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':config-item:'||p_kind||':'||p_item::text,8080));
  PERFORM set_config('app.reward_config_item_reading',txid_current()::text,true);
  SELECT coalesce(array_agg(u.id ORDER BY u.id),'{}') INTO live FROM public.reward_unit u
   WHERE u.tenant_id=t AND u.deleted_at IS NULL AND u.status IN('draft','bg','gr','ctro','ec')
    AND EXISTS(SELECT 1 FROM public.reward_unit_setup s JOIN public.reward_plan_setup p ON p.tenant_id=s.tenant_id AND p.version_id=s.plan_version_id
     WHERE s.unit_id=u.id AND s.tenant_id=u.tenant_id AND p.group_id=p_item)
    AND NOT EXISTS(SELECT 1 FROM public.reward_config_item_state x WHERE x.tenant_id=t AND x.item_kind='plan' AND x.item_id=p_item);
  PERFORM set_config('app.reward_config_item_reading',previous,true);
  IF cardinality(live)>0 AND NOT coalesce(p_cancel,false) THEN RAISE EXCEPTION 'reward-config-item-reviews' USING ERRCODE='22023';END IF;
  IF cardinality(live)>0 THEN
   by_role:=CASE WHEN EXISTS(SELECT 1 FROM app.reward_current_group_roles() r(role) WHERE r.role='gr') THEN 'gr'
    WHEN EXISTS(SELECT 1 FROM app.reward_current_group_roles() r(role) WHERE r.role='ctro') THEN 'ctro' ELSE 'hr_admin' END;
   cancelled:=app.reward_review_cancel_rows(live,why,by_role,'plan-removed',true);
  END IF;
 END IF;
 outcome:=app.reward_config_item_remove(p_kind,p_item,p_reason);
 -- The 8080 outcome is unchanged when no review was cancelled.
 RETURN CASE WHEN jsonb_array_length(cancelled)>0 THEN outcome||jsonb_build_object('cancelled',jsonb_array_length(cancelled)) ELSE outcome END;
END $$;
REVOKE ALL ON FUNCTION app.reward_config_item_remove_reviews(text,uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_config_item_remove_reviews(text,uuid,text,boolean) TO ai_hr_app;
--> statement-breakpoint

-- 11. Approvals > Archived reviews: cancelled reviews in the companies asked for, read-only, for Group Rewards, CTRO and
--     the Executive Chairman (a whole-group grant, or that seat on the review), with who cancelled, when, why and the
--     step it was at; and the data check: live reviews (before Approved) whose review plan was removed. Restore and
--     Cancel are offered where app.reward_review_cancel_allowed's rule holds. One statement, at most 200 of each.
CREATE FUNCTION app.reward_review_archive(p_companies uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();me uuid:=app.current_user_id();previous text:=coalesce(current_setting('app.reward_config_item_reading',true),'');
 whole boolean;full_admin boolean;result jsonb;
BEGIN
 IF t IS NULL OR me IS NULL OR NOT coalesce(app.reward_not_viewing_as(),false) OR NOT app.principal_snapshot_current() THEN
  RETURN jsonb_build_object('allowed',false,'archived','[]'::jsonb,'orphans','[]'::jsonb);
 END IF;
 whole:=EXISTS(SELECT 1 FROM app.reward_current_group_roles() r(role) WHERE r.role IN('gr','ctro','ec'));
 full_admin:=coalesce(app.reward_full_config_admin(),false);
 PERFORM set_config('app.reward_config_item_reading',txid_current()::text,true);
 WITH seats AS MATERIALIZED(
  SELECT m.unit_id,array_agg(DISTINCT m.role) AS roles FROM public.reward_member m
  WHERE m.tenant_id=t AND m.user_id=me AND m.role IN('gr','ctro','ec') AND app.reward_member_eligible_internal(m.id) GROUP BY m.unit_id
 ),scope AS MATERIALIZED(
  SELECT u.id,u.status,u.revision,u.kind,u.company_id,c.legal_name AS company,coalesce(nullif(btrim(b.label),''),b.code) AS business_unit,
   y.name AS cycle,y.year,coalesce(s.roles,'{}') AS roles
  FROM public.reward_unit u JOIN public.company c ON c.id=u.company_id AND c.tenant_id=u.tenant_id
  JOIN public.business_unit b ON b.id=u.business_unit_id AND b.tenant_id=u.tenant_id
  JOIN public.reward_cycle y ON y.id=u.cycle_id AND y.tenant_id=u.tenant_id
  LEFT JOIN seats s ON s.unit_id=u.id
  WHERE u.tenant_id=t AND u.deleted_at IS NULL AND u.company_id=ANY(p_companies) AND u.status IN('draft','bg','gr','ctro','ec','withdrawn')
   AND (whole OR s.unit_id IS NOT NULL)
 ),archived AS(
  SELECT sc.*,ev.occurred_at AS cancelled_at,ev.payload AS payload,
   (SELECT pr.full_name FROM public.app_user au JOIN public.person pr ON pr.id=au.person_id AND pr.tenant_id=au.tenant_id
     WHERE au.id=ev.actor_id AND au.tenant_id=t AND app.access_workforce_person(pr.id,'workforce.view')) AS cancelled_by
  FROM (SELECT * FROM scope WHERE status='withdrawn') sc
  LEFT JOIN LATERAL(SELECT e.occurred_at,e.payload,e.actor_id FROM public.domain_event e WHERE e.tenant_id=t AND e.aggregate_type='reward-unit'
   AND e.aggregate_id=sc.id AND e.event_type='reward-unit.cancelled' ORDER BY e.occurred_at DESC,e.sequence DESC LIMIT 1) ev ON true
  ORDER BY ev.occurred_at DESC NULLS LAST,sc.id LIMIT 200
 ),orphans AS(
  SELECT sc.* FROM scope sc WHERE sc.status IN('draft','bg','gr','ctro','ec')
   AND EXISTS(SELECT 1 FROM public.reward_unit_setup s JOIN public.reward_plan_setup p ON p.tenant_id=s.tenant_id AND p.version_id=s.plan_version_id
    JOIN public.reward_config_item_state x ON x.tenant_id=p.tenant_id AND x.item_kind='plan' AND x.item_id=p.group_id
    WHERE s.unit_id=sc.id AND s.tenant_id=t)
  ORDER BY sc.company,sc.business_unit,sc.id LIMIT 200
 )
 SELECT jsonb_build_object('allowed',whole OR EXISTS(SELECT 1 FROM seats),
  'archived',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'kind',a.kind,'companyId',a.company_id,'company',a.company,
    'businessUnit',a.business_unit,'cycle',a.cycle,'year',a.year,'cancelledAt',a.cancelled_at,'cancelledBy',a.cancelled_by,
    'reason',a.payload->>'reason','fromStage',a.payload->>'fromStage',
    'canRestore',(full_admin OR coalesce(app.reward_admin(a.company_id),false) OR a.roles&&ARRAY['gr','ctro']
      OR EXISTS(SELECT 1 FROM app.reward_current_group_roles() r(role) WHERE r.role IN('gr','ctro'))) AND a.payload->>'fromStage' IS NOT NULL)
    ORDER BY a.cancelled_at DESC NULLS LAST,a.id) FROM archived a),'[]'::jsonb),
  'orphans',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'revision',o.revision,'companyId',o.company_id,'company',o.company,
    'businessUnit',o.business_unit,'cycle',o.cycle,'year',o.year,'status',o.status,
    'canCancel',full_admin OR coalesce(app.reward_admin(o.company_id),false) OR o.roles&&ARRAY['gr','ctro']
      OR EXISTS(SELECT 1 FROM app.reward_current_group_roles() r(role) WHERE r.role IN('gr','ctro')))
    ORDER BY o.company,o.business_unit,o.id) FROM orphans o),'[]'::jsonb))
 INTO result;
 PERFORM set_config('app.reward_config_item_reading',previous,true);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION app.reward_review_archive(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_review_archive(uuid[]) TO ai_hr_app;
--> statement-breakpoint

-- 12. The approvers waiting on a review when it was cancelled: the seat holders of its recorded step (Business Unit
--     head for a Draft; the BU CEO proxy with the BU CEO), and that step's whole-group grant holders, never the person
--     who cancelled it. Read by the notification sweep (the 6100 rebind reader's audience rule).
CREATE FUNCTION app.reward_review_cancel_recipients(wanted_event uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 WITH target AS MATERIALIZED(
  SELECT u.id,u.tenant_id,ev.actor_id,CASE WHEN ev.payload->>'fromStage'='draft' THEN 'bu' ELSE ev.payload->>'fromStage' END AS seat
  FROM domain_event ev JOIN reward_unit u ON u.tenant_id=ev.tenant_id AND u.id=ev.aggregate_id
  WHERE ev.tenant_id=app.current_tenant_id() AND ev.id=wanted_event AND ev.aggregate_type='reward-unit' AND ev.event_type='reward-unit.cancelled'
   AND u.deleted_at IS NULL AND u.status='withdrawn' AND ev.payload->>'fromStage' IN('draft','bg','gr','ctro','ec')
   AND app.is_admin() AND(app.current_user_id() IS NULL OR app.reward_admin(u.company_id))
 ),holders AS(
  SELECT m.user_id,u.actor_id FROM reward_member m JOIN target u ON u.id=m.unit_id AND u.tenant_id=m.tenant_id
  WHERE(m.role=u.seat OR u.seat='bg' AND m.role='proxy_bg') AND app.reward_member_eligible_internal(m.id)
  UNION SELECT g.user_id,u.actor_id FROM reward_group_role_grant g JOIN target u ON u.tenant_id=g.tenant_id AND g.role=u.seat
  WHERE g.active AND app.reward_group_person_eligible(g.user_id)
 )SELECT DISTINCT e.id FROM holders h JOIN app_user a ON a.id=h.user_id AND a.tenant_id=app.current_tenant_id() JOIN employment e ON e.tenant_id=a.tenant_id AND e.person_id=a.person_id
 WHERE h.user_id IS DISTINCT FROM h.actor_id AND a.archived_at IS NULL AND NOT app.login_blocked(a.id)
  AND e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND(e.terminated_on IS NULL OR e.terminated_on>timezone('Asia/Kuala_Lumpur',now())::date)
$$;
REVOKE ALL ON FUNCTION app.reward_review_cancel_recipients(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.reward_review_cancel_recipients(uuid) TO ai_hr_app;
