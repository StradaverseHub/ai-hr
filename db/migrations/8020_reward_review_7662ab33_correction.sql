-- Board 7662ab33: correct one staging review that was created under a 2025 cycle and showed "Released" only because it
-- predates checked preparation (reward_unit.preparation_required false). Data only; no schema, policy or grant change.
--
-- Target: review d6c2c3f0-3780-49e2-a6ba-177834d2dd0c of tenant 11111111-1111-1111-1111-111111111111 (staging read
-- 1 December 2026, read-only: annual, draft, legacy, cycle f1796fb6 "2025 Annual Compensation Review" year 2025 holding
-- only this review, policy year 2025, 1 entry, 0 decisions, no governance, no Review Plans lineage, no uploaded awards).
-- On any installation without that review (production, CI) this changes nothing.
--
-- Every precondition is re-read here, with the cycle and review rows locked. If any fails, nothing changes and a
-- NOTICE names the failed precondition. Rerunning after the correction changes nothing (already corrected).
-- The change: the review's single-review cycle moves to year 2026 and is named "2026 Annual Compensation Review"; the
-- review's policy year becomes 2026; it becomes a tracked review (preparation_required true, so it reads Not ready or
-- Ready from its checks and reaches its Company CEO only when opened from Cycle readiness › Companies); its revision
-- moves on. Its entry is kept. One system row in the Rewards Activity log records the correction and the reason.
-- Read the review back on the installation after deployment: deployment does not prove this ran.
DO $$
DECLARE target uuid:='d6c2c3f0-3780-49e2-a6ba-177834d2dd0c'; tenant uuid:='11111111-1111-1111-1111-111111111111';
 u public.reward_unit%ROWTYPE; c public.reward_cycle%ROWTYPE; why text; company_name text; governed boolean; uploaded boolean; bound boolean;
BEGIN
 SELECT r.* INTO u FROM public.reward_unit r WHERE r.id=target AND r.tenant_id=tenant FOR UPDATE;
 IF NOT FOUND THEN RAISE NOTICE '7662ab33: review % is not on this installation; nothing changed',target; RETURN; END IF;
 SELECT x.* INTO c FROM public.reward_cycle x WHERE x.id=u.cycle_id AND x.tenant_id=tenant FOR UPDATE;
 IF c.year=2026 AND u.policy->>'year'='2026' AND u.preparation_required THEN RAISE NOTICE '7662ab33: review % is already corrected; nothing changed',target; RETURN; END IF;
 -- Three of the tables read below force row security, which hides their rows from the restricted owner without a
 -- session login. Lift it for these reads only (the 5400 pattern) and restore it before anything is written.
 ALTER TABLE public.reward_governance NO FORCE ROW LEVEL SECURITY;
 ALTER TABLE public.reward_uploaded_review NO FORCE ROW LEVEL SECURITY;
 ALTER TABLE public.reward_company_year_review NO FORCE ROW LEVEL SECURITY;
 governed:=EXISTS(SELECT 1 FROM public.reward_governance g WHERE g.unit_id=target AND g.tenant_id=tenant);
 uploaded:=EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=target AND x.tenant_id=tenant);
 bound:=EXISTS(SELECT 1 FROM public.reward_company_year_review y WHERE y.unit_id=target AND y.tenant_id=tenant);
 ALTER TABLE public.reward_governance FORCE ROW LEVEL SECURITY;
 ALTER TABLE public.reward_uploaded_review FORCE ROW LEVEL SECURITY;
 ALTER TABLE public.reward_company_year_review FORCE ROW LEVEL SECURITY;
 why:=CASE
  WHEN u.deleted_at IS NOT NULL THEN 'the review is deleted'
  WHEN u.kind<>'annual' THEN 'not an annual review'
  WHEN u.status<>'draft' THEN 'not a draft'
  WHEN u.preparation_required THEN 'already a tracked review'
  WHEN c.year IS DISTINCT FROM 2025 OR u.policy->>'year' IS DISTINCT FROM '2025' THEN 'not a 2025 review'
  WHEN c.opened_at IS NOT NULL THEN 'its cycle was opened'
  WHEN u.policy_group_version_id IS NOT NULL OR u.approved_digest IS NOT NULL THEN 'it has Review Plans lineage or an approval digest'
  WHEN EXISTS(SELECT 1 FROM public.reward_decision d WHERE d.unit_id=target) THEN 'it has approval decisions'
  WHEN EXISTS(SELECT 1 FROM public.reward_unit o WHERE o.cycle_id=u.cycle_id AND o.id<>target) THEN 'its cycle holds another review'
  WHEN EXISTS(SELECT 1 FROM public.reward_unit ch WHERE ch.parent_unit_id=target) THEN 'it has off-cycle requests'
  WHEN (SELECT count(*) FROM public.reward_entry e WHERE e.unit_id=target)<>1 THEN 'its entry count changed'
  WHEN governed THEN 'it has set-up state'
  WHEN uploaded THEN 'it has uploaded awards'
  WHEN bound THEN 'it is bound to a Review Plans year'
 END;
 IF why IS NOT NULL THEN RAISE NOTICE '7662ab33: review % not corrected because %; nothing changed',target,why; RETURN; END IF;
 UPDATE public.reward_cycle SET year=2026,name='2026 Annual Compensation Review' WHERE id=c.id AND tenant_id=tenant;
 UPDATE public.reward_unit SET policy=jsonb_set(policy,'{year}',CASE WHEN jsonb_typeof(policy->'year')='string' THEN to_jsonb('2026'::text) ELSE to_jsonb(2026) END),
  preparation_required=true,revision=revision+1,updated_at=now() WHERE id=target AND tenant_id=tenant;
 SELECT x.legal_name INTO company_name FROM public.company x WHERE x.id=u.company_id AND x.tenant_id=tenant;
 PERFORM set_config('app.tenant_id',tenant::text,true);
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,reason,changed_count,summary)
 VALUES(tenant,'preparation','corrected',target,left('Review correction · '||coalesce(company_name,'Review')||' 2026',300),ARRAY[u.company_id],(u.revision+1)::text,'system',
  'Board 7662ab33: this review was created under a 2025 cycle and showed Released only because it predates checked preparation. It moves to the 2026 reward year and reads its real readiness checks.',
  3,jsonb_build_object('area','preparation','itemLabel',left('Review correction · '||coalesce(company_name,'Review')||' 2026',300),'changedCount',3,'affected','[]'::jsonb,'highImpact','[]'::jsonb,
   'lines',jsonb_build_array(
    jsonb_build_object('key','cycle','label','Cycle','before',c.name,'after','2026 Annual Compensation Review'),
    jsonb_build_object('key','status','label','Status','before','Released (before tracking)','after','Not ready until its checks pass and it is opened'),
    jsonb_build_object('key','year','label','Reward year','before','2025','after','2026'))));
 RAISE NOTICE '7662ab33: review % corrected',target;
END $$;
