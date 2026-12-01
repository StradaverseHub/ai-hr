-- Board 606b13aa: Reward Desk v42 Off-Cycle (stage 3 of umbrella efe64e48). Additive only: one nullable column, no
-- table, policy, grant or existing function changes; no row is read or written by applying it.
--
-- 1. One mid-year set per company and cycle. A new mid-year request (reward_unit.kind='midyear') is refused while the
--    company already has one in the cycle that is not withdrawn or rejected. Only INSERT is checked, so a company that
--    already holds more than one set keeps them; new recommendations join the most recent open one (the service).
--    The transaction-scoped advisory lock serializes two first additions for the same company and cycle. The only
--    writer of mid-year units is createOffcycleReview (packs/rewards/service.ts), which takes the company lock first.
CREATE FUNCTION app.reward_midyear_set_single() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-midyear-set:'||NEW.tenant_id::text||':'||NEW.cycle_id::text||':'||NEW.company_id::text,0));
 IF EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=NEW.tenant_id AND u.cycle_id=NEW.cycle_id AND u.company_id=NEW.company_id
   AND u.kind='midyear' AND u.deleted_at IS NULL AND u.status NOT IN ('withdrawn','rejected') AND u.id<>NEW.id) THEN
  RAISE EXCEPTION 'This company already has a mid-year set for this cycle.' USING ERRCODE='23505';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_midyear_set_single() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER reward_unit_midyear_set_single BEFORE INSERT ON public.reward_unit FOR EACH ROW WHEN (NEW.kind='midyear')
 EXECUTE FUNCTION app.reward_midyear_set_single();
--> statement-breakpoint
-- 2. v42 "Remove from set": ai_hr_app holds no DELETE on reward_entry (0524), so a recommendation leaves a mid-year set
--    being prepared only through this definer. It requires a Company CEO or Group Rewards seat on the set and the
--    off-cycle raise capability; the service also checks the record is visible to the caller and logs the removal.
CREATE FUNCTION app.reward_midyear_remove_entry(wanted_unit uuid,wanted_entry uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u public.reward_unit;removed uuid;
BEGIN
 SELECT * INTO u FROM public.reward_unit WHERE id=wanted_unit AND tenant_id=app.current_tenant_id() AND deleted_at IS NULL FOR UPDATE;
 IF u.id IS NULL OR u.kind<>'midyear' OR u.status<>'draft' THEN
  RAISE EXCEPTION 'Only a recommendation in a mid-year set being prepared can be removed' USING ERRCODE='42501';
 END IF;
 IF app.current_user_id() IS NULL OR NOT EXISTS(SELECT 1 FROM app.reward_roles(u.id) r WHERE r IN ('bu','gr'))
  OR NOT coalesce(app.reward_capability(u.id,'offcycle.raise'),false) THEN
  RAISE EXCEPTION 'Reward Desk access denied' USING ERRCODE='42501';
 END IF;
 DELETE FROM public.reward_entry WHERE id=wanted_entry AND unit_id=u.id AND tenant_id=u.tenant_id AND enacted_compensation_id IS NULL RETURNING employment_id INTO removed;
 IF removed IS NULL THEN RAISE EXCEPTION 'Recommendation not found' USING ERRCODE='P0002'; END IF;
 RETURN removed;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_midyear_remove_entry(uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_midyear_remove_entry(uuid,uuid) TO ai_hr_app;
--> statement-breakpoint
-- 3. The approver's confirmation that they read the role change summary of an off-cycle promotion, kept with the
--    decision (true when confirmed). NULL on every existing decision and on every decision without a promotion. The only
--    writer that names it is decideRewardUnitTx; reward_decision keeps its existing table grants (SELECT, INSERT).
ALTER TABLE public.reward_decision ADD COLUMN role_summary_confirmed boolean;
