-- Board ce856fee + efe64e48 (Reward Desk v42 stage 2): Configuration › Exemptions and the Rules page read.
-- docs/adr/2026-11-30-reward-desk-limits-rules-access.md. Additive only: one new table and four new functions. No
-- existing table, row, policy, function or grant changes; no backfill.
--
-- 1. The single owner of a budget-limit exemption: one row per company and year-end cycle. An exempt company may exceed
--    only its budget limits (the merit, promotion and special adjustment pools of the standard and JG H plans, and the
--    100% bonus cap); every other guardrail still applies (packs/rewards/engine.ts). A reason of 10 to 2,000 characters
--    is required to exempt a company and to remove an exemption. Removing keeps the row (active=false) so the company's
--    reviews stop falling back to an exemption recorded the earlier way, on the review's own set-up (reward_governance):
--    a company with a row here follows this row; a company with no row keeps the earlier review-level exemption.
--    Every change is also written to the Rewards change log (area 'exemption') by the command in the same transaction.
--    company_id carries no foreign key of its own (core/company-refs.ts stays unchanged): the save below admits only a
--    company that has an annual review in the cycle, and reward_unit holds the company key.
CREATE TABLE public.reward_budget_exemption(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 company_id uuid NOT NULL,
 active boolean NOT NULL,
 reason text NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 10 AND 2000),
 revision integer NOT NULL CHECK(revision>=1),
 changed_by uuid NOT NULL REFERENCES public.app_user(id),
 changed_by_person_id uuid REFERENCES public.person(id),
 changed_at timestamp with time zone NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,cycle_id,company_id),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id)
);
--> statement-breakpoint
-- Row security is enabled with no application policy and the application role holds no table privilege (the 7600 and
-- 7630 pattern): ai_hr_app reaches the table only through the definers below, each of which proves the tenant and the
-- authority. No CREATE POLICY here, so no access-rule text changes (ADR 0181 rule 2 does not apply).
ALTER TABLE public.reward_budget_exemption ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_budget_exemption FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 2. The Exemptions page read: one statement for the whole cycle, whatever the number of companies. NULL for anyone
--    without Limit Controls access (app.reward_limit_controls_access(): Group Rewards edits, CTRO and EC view, narrowed by
--    the Role permissions row "Limit Controls"). Returns the cycles to choose from, the chosen cycle (p_cycle when it is
--    a cycle with an annual review, else the latest year's), every company of the cycle's annual reviews with its
--    business units and the earliest route stage among its reviews, the exemption rows of this owner (active and
--    removed, for their revision), the earlier review-level exemptions of companies that have no row here and the two
--    per-person limits the page's note names. No pay figure leaves the function.
CREATE FUNCTION app.reward_budget_exemption_page(p_cycle uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); access text; chosen uuid; cycles jsonb; result jsonb;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL THEN RETURN NULL; END IF;
 access:=app.reward_limit_controls_access();
 IF access IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC,x.created_at DESC,x.id),'[]'::jsonb) INTO cycles
 FROM (SELECT c.id,c.name,c.year,c.created_at FROM public.reward_cycle c WHERE c.tenant_id=t
  AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)
  ORDER BY c.year DESC,c.created_at DESC,c.id LIMIT 50) x;
 IF p_cycle IS NOT NULL AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL) THEN chosen:=p_cycle;
 ELSE chosen:=(cycles->0->>'id')::uuid; END IF;
 IF chosen IS NULL THEN RETURN jsonb_build_object('access',access,'cycles',cycles,'cycle',NULL,'limits',NULL,'companies','[]'::jsonb,'exemptions','[]'::jsonb,'legacy','[]'::jsonb); END IF;
 WITH u AS (
  SELECT u.id,u.company_id,u.business_unit_id,u.status,
   (u.status<>'draft' OR NOT coalesce(u.preparation_required,false) OR g.state->'preparation'->>'state'='released') AS released,
   (u.status='draft' AND (SELECT d.action FROM public.reward_decision d WHERE d.unit_id=u.id AND d.tenant_id=u.tenant_id ORDER BY d.created_at DESC,d.id DESC LIMIT 1)='return') AS returned,
   array_position(ARRAY['draft','bg','gr','ctro','ec','approved','posted'],u.status) AS step,
   g.state->'exemption' AS legacy
  FROM public.reward_unit u LEFT JOIN public.reward_governance g ON g.unit_id=u.id AND g.tenant_id=u.tenant_id
  WHERE u.tenant_id=t AND u.cycle_id=chosen AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')),
 first AS (SELECT DISTINCT ON (u.company_id) u.company_id,u.status,u.released,coalesce(u.returned,false) AS returned FROM u
  ORDER BY u.company_id,u.released,u.step NULLS LAST,u.id),
 co AS (SELECT u.company_id,c.legal_name AS name,
   string_agg(DISTINCT coalesce(nullif(btrim(b.label),''),b.code),' · ') AS business_units
  FROM u JOIN public.company c ON c.id=u.company_id AND c.tenant_id=t JOIN public.business_unit b ON b.id=u.business_unit_id AND b.tenant_id=t
  GROUP BY u.company_id,c.legal_name),
 ex AS (SELECT e.company_id,e.active,e.reason,e.revision,e.changed_at,p.full_name AS changed_by
  FROM public.reward_budget_exemption e LEFT JOIN public.person p ON p.id=e.changed_by_person_id AND p.tenant_id=e.tenant_id
  WHERE e.tenant_id=t AND e.cycle_id=chosen),
 legacy AS (SELECT DISTINCT ON (u.company_id) u.company_id,u.legacy->>'reason' AS reason,u.legacy->>'confirmedAt' AS confirmed_at FROM u
  WHERE jsonb_typeof(u.legacy)='object' AND coalesce(u.legacy->>'confirmedBy','')<>'' AND NOT EXISTS(SELECT 1 FROM ex WHERE ex.company_id=u.company_id)
  ORDER BY u.company_id,u.id)
 SELECT jsonb_build_object('access',access,'cycles',cycles,
  'cycle',(SELECT jsonb_build_object('id',c.id,'name',c.name,'year',c.year) FROM public.reward_cycle c WHERE c.id=chosen AND c.tenant_id=t),
  -- The per-person limits the page's note names (the cycle year's current Limit Controls version; NULL = the baseline).
  'limits',(SELECT jsonb_build_object('withoutPromotion',v.limit_values->'increase.withoutPromotion'->'value','withPromotion',v.limit_values->'increase.withPromotion'->'value')
   FROM public.reward_limit_version v JOIN public.reward_cycle c ON c.id=chosen AND c.tenant_id=t WHERE v.tenant_id=t AND v.year=c.year ORDER BY v.revision DESC LIMIT 1),
  'companies',coalesce((SELECT jsonb_agg(jsonb_build_object('id',co.company_id,'name',co.name,'businessUnits',co.business_units,'status',f.status,'released',f.released,'returned',f.returned) ORDER BY co.name,co.company_id)
   FROM co JOIN first f ON f.company_id=co.company_id),'[]'::jsonb),
  'exemptions',coalesce((SELECT jsonb_agg(jsonb_build_object('companyId',ex.company_id,'active',ex.active,'reason',ex.reason,'revision',ex.revision,'changedAt',ex.changed_at,'changedBy',ex.changed_by) ORDER BY ex.company_id) FROM ex),'[]'::jsonb),
  'legacy',coalesce((SELECT jsonb_agg(jsonb_build_object('companyId',l.company_id,'reason',l.reason,'confirmedAt',l.confirmed_at) ORDER BY l.company_id) FROM legacy l),'[]'::jsonb))
 INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_exemption_page(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_budget_exemption_page(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 3. Exempt a company, change the reason, or remove the exemption. Group Rewards with Limit Controls edit authority only
--    (never while viewing as someone: app.reward_limit_controls_access() is NULL then). The company must have an annual
--    review in the cycle; the reason is required; the revision is optimistic (0 = no row yet). Serialised per company
--    and cycle. Returns the stored row and what it was before, for the command's change-log entry.
CREATE FUNCTION app.reward_save_budget_exemption(p_cycle uuid,p_company uuid,p_active boolean,p_reason text,p_expected integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; why text:=btrim(coalesce(p_reason,'')); old record; next integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR app.reward_limit_controls_access() IS DISTINCT FROM 'edit' THEN
  RAISE EXCEPTION 'Group Rewards Limit Controls authority required' USING ERRCODE='42501';
 END IF;
 IF p_cycle IS NULL OR p_company IS NULL OR p_active IS NULL OR p_expected IS NULL OR p_expected<0 THEN RAISE EXCEPTION 'Choose a company' USING ERRCODE='22023'; END IF;
 IF char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Give a reason of at least 10 characters.' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.company_id=p_company AND u.kind='annual' AND u.deleted_at IS NULL) THEN
  RAISE EXCEPTION 'This company has no year-end review in this cycle' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':budget-exemption:'||p_cycle::text||':'||p_company::text,7670));
 SELECT e.active,e.reason,e.revision INTO old FROM public.reward_budget_exemption e WHERE e.tenant_id=t AND e.cycle_id=p_cycle AND e.company_id=p_company;
 IF coalesce(old.revision,0)<>p_expected THEN RAISE EXCEPTION 'The exemptions changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 IF NOT p_active AND NOT coalesce(old.active,false) AND NOT EXISTS(SELECT 1 FROM public.reward_unit u JOIN public.reward_governance g ON g.unit_id=u.id AND g.tenant_id=u.tenant_id
   WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.company_id=p_company AND u.kind='annual' AND u.deleted_at IS NULL AND coalesce(g.state->'exemption'->>'confirmedBy','')<>'') THEN
  RAISE EXCEPTION 'This company is not exempt.' USING ERRCODE='22023';
 END IF;
 IF p_active AND coalesce(old.active,false) AND old.reason=why THEN RAISE EXCEPTION 'Nothing changed.' USING ERRCODE='22023'; END IF;
 SELECT person_id INTO actor_person FROM public.app_user WHERE id=actor AND tenant_id=t AND archived_at IS NULL;
 next:=p_expected+1;
 INSERT INTO public.reward_budget_exemption(tenant_id,cycle_id,company_id,active,reason,revision,changed_by,changed_by_person_id,changed_at)
  VALUES(t,p_cycle,p_company,p_active,why,next,actor,actor_person,transaction_timestamp())
  ON CONFLICT(tenant_id,cycle_id,company_id) DO UPDATE SET active=excluded.active,reason=excluded.reason,revision=excluded.revision,
   changed_by=excluded.changed_by,changed_by_person_id=excluded.changed_by_person_id,changed_at=excluded.changed_at;
 RETURN jsonb_build_object('revision',next,'active',p_active,'reason',why,
  'before',CASE WHEN old.revision IS NULL THEN NULL ELSE jsonb_build_object('active',old.active,'reason',old.reason) END);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_save_budget_exemption(uuid,uuid,boolean,text,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_save_budget_exemption(uuid,uuid,boolean,text,integer) TO ai_hr_app;
--> statement-breakpoint
-- 4. The exemption a review calculates with, for anyone who can read the review (the same authorization as
--    app.reward_unit_limit_version from 5500): true or false from this owner, NULL when the company has no row for the
--    review's cycle (the review then keeps its earlier review-level exemption, if any) or the review is not annual.
--    Only the calculation reads it; the reason never leaves this function.
CREATE FUNCTION app.reward_unit_budget_exemption(wanted_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT e.active FROM public.reward_unit r
  JOIN public.reward_budget_exemption e ON e.tenant_id=r.tenant_id AND e.cycle_id=r.cycle_id AND e.company_id=r.company_id
 WHERE r.id=wanted_unit AND r.tenant_id=app.current_tenant_id() AND r.deleted_at IS NULL AND r.kind='annual'
  AND (EXISTS(SELECT 1 FROM app.reward_roles(r.id)) OR app.reward_admin(r.company_id) OR app.reward_setup_allowed(r.company_id,'library_view'));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_unit_budget_exemption(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_unit_budget_exemption(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 5. The Rules page read (v42 Configuration › Rules): Group Rewards, CTRO, Executive Chairman and the PBP team, as v42
--    shows it, each narrowed by the Role permissions row "Rules" on the cycle's reviews. Returns the cycles to choose
--    from, the chosen cycle, the limit values the cycle's year calculates with (the year's current Limit Controls version,
--    NULL for the baseline) and the eligibility dates of the cycle's reviews. Limit values and dates only: no pay figure,
--    person or review content leaves the function. NULL for everyone else, including while viewing as someone.
CREATE FUNCTION app.reward_rules_page(p_cycle uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); chosen uuid; cycles jsonb; result jsonb;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT coalesce(app.reward_not_viewing_as(),false) THEN RETURN NULL; END IF;
 IF NOT (coalesce(app.reward_actor_holds_role('gr'),false) OR coalesce(app.reward_actor_holds_role('ctro'),false)
   OR coalesce(app.reward_actor_holds_role('ec'),false) OR coalesce(app.reward_actor_holds_role('pbp'),false)) THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC,x.created_at DESC,x.id),'[]'::jsonb) INTO cycles
 FROM (SELECT c.id,c.name,c.year,c.created_at FROM public.reward_cycle c WHERE c.tenant_id=t
  AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL AND app.reward_capability(u.id,'rules.view'))
  ORDER BY c.year DESC,c.created_at DESC,c.id LIMIT 50) x;
 IF jsonb_array_length(cycles)=0 THEN RETURN NULL; END IF;
 IF p_cycle IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(cycles) c WHERE c->>'id'=p_cycle::text) THEN chosen:=p_cycle;
 ELSE chosen:=(cycles->0->>'id')::uuid; END IF;
 WITH cy AS (SELECT c.id,c.name,c.year FROM public.reward_cycle c WHERE c.id=chosen AND c.tenant_id=t),
 pol AS (SELECT u.policy FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=chosen AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected'))
 SELECT jsonb_build_object('cycles',cycles,
  'cycle',(SELECT jsonb_build_object('id',cy.id,'name',cy.name,'year',cy.year) FROM cy),
  'version',(SELECT jsonb_build_object('revision',v.revision,'values',v.limit_values) FROM public.reward_limit_version v,cy
   WHERE v.tenant_id=t AND v.year=cy.year ORDER BY v.revision DESC LIMIT 1),
  'dates',(SELECT jsonb_build_object('joinedBefore',min(pol.policy->>'joinedBefore'),'confirmedBy',min(pol.policy->>'confirmedBy'),
   'blockedFrom',min(pol.policy->>'blockedFrom'),'blockedTo',max(pol.policy->>'blockedTo')) FROM pol))
 INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_rules_page(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_rules_page(uuid) TO ai_hr_app;
