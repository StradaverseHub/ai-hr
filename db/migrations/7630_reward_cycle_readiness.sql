-- Board 343ae9cf: Reward Desk › Configuration › Cycle readiness (v42 stage 1). Additive only: no existing row, policy,
-- function or grant changes; reward_cycle gains three nullable columns that read NULL on every existing cycle.
--
-- 1. The cycle open gate. "Open the cycle" stamps who opened the year-end cycle to Company CEOs, when, and (when any
--    readiness item was still open) why. Existing cycles stay NULL; a cycle that already has a released annual review
--    is treated as opened by the release gate below, so no backfill is needed.
ALTER TABLE public.reward_cycle ADD COLUMN opened_at timestamp with time zone;
--> statement-breakpoint
ALTER TABLE public.reward_cycle ADD COLUMN opened_by uuid REFERENCES public.app_user(id);
--> statement-breakpoint
ALTER TABLE public.reward_cycle ADD COLUMN open_reason text;
--> statement-breakpoint
-- Every existing row holds NULL in all three columns, so the check validates without a rewrite. reward_cycle's writers
-- (the review-plan creators and the uploaded-awards creator) never name these columns; only app.reward_cycle_open sets them.
ALTER TABLE public.reward_cycle ADD CONSTRAINT reward_cycle_open_stamp CHECK((opened_at IS NULL)=(opened_by IS NULL)
 AND (open_reason IS NULL OR (opened_at IS NOT NULL AND char_length(btrim(open_reason)) BETWEEN 10 AND 2000)));
--> statement-breakpoint
-- 2. Sign-offs: one row per signed-off item of a cycle. The item catalogue (34 v42 rows) is code
--    (packs/rewards/readiness-model.ts); the database holds only the code. Unticking deletes the row; the history below
--    keeps every tick and untick.
CREATE TABLE public.reward_cycle_readiness_signoff(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 item_code text NOT NULL CHECK(item_code ~ '^[A-Z][0-9]{2}$'),
 signed_off_by uuid NOT NULL REFERENCES public.app_user(id),
 signed_off_by_person_id uuid REFERENCES public.person(id),
 signed_off_at timestamp with time zone NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,cycle_id,item_code),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id)
);
--> statement-breakpoint
-- Append-only history of every tick, untick and cycle opening, with the actor and time (the Rewards change log also
-- records each one, area 'preparation'). Never updated or deleted.
CREATE TABLE public.reward_cycle_readiness_history(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 item_code text CHECK(item_code IS NULL OR item_code ~ '^[A-Z][0-9]{2}$'),
 action text NOT NULL CHECK(action IN('signed-off','sign-off-removed','opened')),
 actor_id uuid NOT NULL REFERENCES public.app_user(id),
 actor_person_id uuid REFERENCES public.person(id),
 reason text CHECK(reason IS NULL OR char_length(btrim(reason)) BETWEEN 10 AND 2000),
 open_items integer CHECK(open_items IS NULL OR open_items>=0),
 at timestamp with time zone NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id),
 CONSTRAINT reward_cycle_readiness_history_shape CHECK((action='opened')=(item_code IS NULL) AND (action='opened' OR (reason IS NULL AND open_items IS NULL)))
);
--> statement-breakpoint
CREATE INDEX reward_cycle_readiness_history_cycle ON public.reward_cycle_readiness_history(tenant_id,cycle_id,at DESC);
--> statement-breakpoint
-- Row security is enabled with no application policy and the application role holds no table privilege (the 7600
-- app_user_merge pattern): ai_hr_app reaches both tables only through the definers below, each of which proves the
-- tenant and the Group Rewards configuration authority. No CREATE POLICY here, so no access-rule text changes
-- (ADR 0181 rule 2 does not apply).
ALTER TABLE public.reward_cycle_readiness_signoff ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.reward_cycle_readiness_history ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_cycle_readiness_signoff FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
REVOKE ALL ON public.reward_cycle_readiness_history FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 3. Authority: whole-group Group Rewards configuration, the predicate the Rewards menu uses for Group Rewards
--    configuration (packs/rewards/access-policy.ts). Security invoker: it adds no privilege of its own.
CREATE FUNCTION app.reward_cycle_readiness_allowed() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL
  AND coalesce(app.reward_setup_allowed(NULL,'manage'),false) AND coalesce(app.reward_actor_holds_role('gr'),false)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_readiness_allowed() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_cycle_readiness_allowed() TO ai_hr_app;
--> statement-breakpoint
-- 4. The page read: one statement for the whole cycle, whatever the number of companies or people. NULL for anyone
--    without the authority above. Returns the cycles to choose from, the chosen cycle (p_cycle when it is a cycle with
--    an annual review, else the latest year's), its open stamp, its sign-offs, the calendar dates for the tiles and the
--    set-based facts behind the 17 live checks (mapped to statuses in packs/rewards/readiness-model.ts). Every fact is a
--    count or a date: no salary, award or person-level value leaves the function. p_today is the Kuala Lumpur date from
--    the application's HR date owner (lib/hr-date.ts).
--    Sources (one per check): reward_calendar (C01, C02 and the tiles); reward_member seats, reward_group_role_grant and
--    reward_setup_grant with active employments (C04, O02); reward_entry facts, source and recommendation of the cycle's
--    annual reviews with their employment and dated assignment (O04, D02, D03, D05, D06, D07, M01); the review policy
--    (M01 ranges, E01 cut-offs, E02 window) and its governance inputs (M05 branch ratings, B06 exemptions, G01 budgets);
--    reward_pat_version (B02); reward_unit_setup (G01 pending recalculation).
CREATE FUNCTION app.reward_cycle_readiness(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); chosen uuid; cycles jsonb; result jsonb;
BEGIN
 IF t IS NULL OR NOT coalesce(app.reward_cycle_readiness_allowed(),false) THEN RETURN NULL; END IF;
 IF p_today IS NULL THEN RAISE EXCEPTION 'The Kuala Lumpur date is required' USING ERRCODE='22004'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC,x.created_at DESC,x.id),'[]'::jsonb) INTO cycles
 FROM (SELECT c.id,c.name,c.year,c.created_at FROM public.reward_cycle c WHERE c.tenant_id=t
  AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)
  ORDER BY c.year DESC,c.created_at DESC,c.id LIMIT 50) x;
 IF p_cycle IS NOT NULL AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL) THEN chosen:=p_cycle;
 ELSE chosen:=(cycles->0->>'id')::uuid; END IF;
 IF chosen IS NULL THEN RETURN jsonb_build_object('cycles',cycles,'cycle',NULL); END IF;
 WITH cy AS (SELECT c.id,c.name,c.year,c.opened_at,c.open_reason,p.full_name AS opened_by_name
   FROM public.reward_cycle c LEFT JOIN public.app_user ou ON ou.id=c.opened_by AND ou.tenant_id=c.tenant_id LEFT JOIN public.person p ON p.id=ou.person_id AND p.tenant_id=c.tenant_id
   WHERE c.id=chosen AND c.tenant_id=t),
 u AS (SELECT u.id,u.company_id,u.status,u.policy,u.snapshot_date,u.preparation_required FROM public.reward_unit u
   WHERE u.tenant_id=t AND u.cycle_id=chosen AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')),
 g AS (SELECT u.id,u.company_id,u.status,u.preparation_required,u.policy,gv.state FROM u LEFT JOIN public.reward_governance gv ON gv.unit_id=u.id AND gv.tenant_id=t),
 co AS (SELECT DISTINCT u.company_id FROM u),
 cal AS (SELECT co.company_id,k.bu_due,k.payroll_due,k.case_due,
   coalesce(k.bu_due<k.bg_due AND k.bg_due<k.gr_due AND k.gr_due<k.ctro_due AND k.ctro_due<k.ec_due AND k.ec_due<k.payroll_due,false) AS ordered,
   coalesce(k.case_due<k.bu_due,false) AS case_before
   FROM co LEFT JOIN public.reward_calendar k ON k.tenant_id=t AND k.cycle_id=chosen AND k.company_id=co.company_id),
 cand AS (SELECT m.user_id FROM public.reward_member m JOIN u ON u.id=m.unit_id WHERE m.tenant_id=t
   UNION SELECT gg.user_id FROM public.reward_group_role_grant gg WHERE gg.tenant_id=t AND gg.active
   UNION SELECT sg.user_id FROM public.reward_setup_grant sg WHERE sg.tenant_id=t AND sg.active),
 actu AS (SELECT cand.user_id FROM cand JOIN public.app_user au ON au.id=cand.user_id AND au.tenant_id=t
   WHERE au.archived_at IS NULL AND au.person_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=t AND e.person_id=au.person_id
    AND e.hired_on<=p_today AND e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on)))),
 seat AS (SELECT m.unit_id,m.role,m.user_id,EXISTS(SELECT 1 FROM actu WHERE actu.user_id=m.user_id) AS active
   FROM public.reward_member m JOIN u ON u.id=m.unit_id WHERE m.tenant_id=t AND m.valid_from<=p_today AND (m.valid_to IS NULL OR m.valid_to>=p_today)),
 missing_roles AS (SELECT r.role,r.n FROM unnest(ARRAY['gr','ctro','ec']) WITH ORDINALITY r(role,n)
   WHERE NOT EXISTS(SELECT 1 FROM public.reward_group_role_grant gg JOIN actu ON actu.user_id=gg.user_id WHERE gg.tenant_id=t AND gg.active AND gg.role=r.role)
    AND NOT EXISTS(SELECT 1 FROM public.reward_setup_grant sg JOIN actu ON actu.user_id=sg.user_id WHERE sg.tenant_id=t AND sg.active AND sg.role=r.role
     AND sg.valid_from<=p_today AND (sg.valid_to IS NULL OR sg.valid_to>=p_today))
    AND NOT EXISTS(SELECT 1 FROM seat WHERE seat.role=r.role AND seat.active)),
 ent AS (SELECT x.unit_id,x.employment_id,x.source,x.facts,x.recommendation,u.policy,u.snapshot_date FROM public.reward_entry x JOIN u ON u.id=x.unit_id WHERE x.tenant_id=t),
 cur AS (SELECT ent.* FROM ent WHERE ent.source->>'leftOn' IS NULL),
 -- Eligible before ratings: not serving notice, confirmed by the review's cut-off, not on the senior plan or EC plan.
 elig AS (SELECT cur.* FROM cur WHERE NOT coalesce((cur.source->>'notice')::boolean,false) AND cur.source->>'confirmedOn' IS NOT NULL
   AND cur.source->>'confirmedOn'<=cur.policy->>'confirmedBy' AND NOT coalesce((cur.facts->>'seniorPlan')::boolean,false)
   AND coalesce(cur.facts->>'confidentiality','standard')<>'ec'),
 placed AS (SELECT cur.employment_id,cur.source,e.org_branch,a.found,a.cost_center_id,a.location_id FROM cur
   LEFT JOIN public.employment e ON e.id=cur.employment_id AND e.tenant_id=t
   LEFT JOIN LATERAL (SELECT true AS found,a.cost_center_id,a.location_id FROM public.assignment a WHERE a.tenant_id=t AND a.employment_id=cur.employment_id
    AND a.superseded_at IS NULL AND a.valid_from<=cur.snapshot_date AND (a.valid_to IS NULL OR a.valid_to>cur.snapshot_date) ORDER BY a.valid_from DESC LIMIT 1) a ON true),
 senior AS (SELECT ent.employment_id,(ent.source->>'leftOn' IS NOT NULL OR coalesce((ent.source->>'notice')::boolean,false)
   OR coalesce(least(e.resignation_date,e.last_working_date,e.terminated_on)<=p_today,false)) AS inactive
   FROM ent LEFT JOIN public.employment e ON e.id=ent.employment_id AND e.tenant_id=t WHERE coalesce((ent.facts->>'seniorPlan')::boolean,false)),
 pat AS (SELECT DISTINCT ON (v.company_id) v.company_id,v.inputs FROM public.reward_pat_version v JOIN co ON co.company_id=v.company_id
   WHERE v.tenant_id=t AND v.year=(SELECT year FROM cy) AND v.state='confirmed' ORDER BY v.company_id,v.revision DESC),
 signed AS (SELECT s.item_code,s.signed_off_at,p.full_name FROM public.reward_cycle_readiness_signoff s
   LEFT JOIN public.person p ON p.id=s.signed_off_by_person_id AND p.tenant_id=s.tenant_id WHERE s.tenant_id=t AND s.cycle_id=chosen)
 SELECT jsonb_build_object(
  'cycles',cycles,
  'cycle',(SELECT jsonb_build_object('id',cy.id,'name',cy.name,'year',cy.year,'openedAt',cy.opened_at,'openedByName',cy.opened_by_name,'openReason',cy.open_reason,
    'releasedReview',EXISTS(SELECT 1 FROM g WHERE g.status<>'draft' OR NOT g.preparation_required OR g.state->'preparation'->>'state'='released')) FROM cy),
  'companies',(SELECT count(*) FROM co),'reviews',(SELECT count(*) FROM u),
  'companyCeoDue',(SELECT min(cal.bu_due) FROM cal),
  'windowOpens',(SELECT min((g.state->'preparation'->>'expectedRelease')::date) FROM g WHERE g.state->'preparation'->>'expectedRelease' ~ '^\d{4}-\d{2}-\d{2}$'),
  'signoffs',(SELECT coalesce(jsonb_agg(jsonb_build_object('code',signed.item_code,'at',signed.signed_off_at,'byName',signed.full_name) ORDER BY signed.item_code),'[]'::jsonb) FROM signed),
  'facts',jsonb_build_object(
   'c01Bad',(SELECT count(*) FROM cal WHERE NOT cal.ordered),'c01Payroll',(SELECT max(cal.payroll_due) FROM cal WHERE cal.ordered),
   'c02Bad',(SELECT count(*) FROM cal WHERE NOT cal.case_before),'c02CaseDue',(SELECT max(cal.case_due) FROM cal WHERE cal.case_before),
   'c04Reviews',(SELECT count(*) FROM u WHERE NOT EXISTS(SELECT 1 FROM seat WHERE seat.unit_id=u.id AND seat.role='bu' AND seat.active)
     OR NOT EXISTS(SELECT 1 FROM seat WHERE seat.unit_id=u.id AND seat.role='bg' AND seat.active)),
   'c04MissingRoles',(SELECT coalesce(jsonb_agg(missing_roles.role ORDER BY missing_roles.n),'[]'::jsonb) FROM missing_roles),
   'c04Users',(SELECT count(DISTINCT x.user_id) FROM (SELECT seat.user_id FROM seat WHERE seat.active
     UNION SELECT gg.user_id FROM public.reward_group_role_grant gg JOIN actu ON actu.user_id=gg.user_id WHERE gg.tenant_id=t AND gg.active) x),
   'o02',(SELECT count(DISTINCT u.company_id) FROM u WHERE EXISTS(SELECT 1 FROM unnest(ARRAY['bu','bg','pbp']) r(role)
     WHERE NOT EXISTS(SELECT 1 FROM seat WHERE seat.unit_id=u.id AND seat.role=r.role AND seat.active))),
   'o04Named',(SELECT count(DISTINCT senior.employment_id) FROM senior),'o04Inactive',(SELECT count(DISTINCT senior.employment_id) FROM senior WHERE senior.inactive),
   'd02',(SELECT count(DISTINCT placed.employment_id) FROM placed WHERE btrim(coalesce(placed.source->>'grade',''))='' OR coalesce((placed.source->>'basicCents')::numeric,0)<=0
     OR placed.source->>'hiredOn' IS NULL OR placed.source->>'confirmedOn' IS NULL OR placed.found IS NULL OR placed.cost_center_id IS NULL
     OR (nullif(btrim(coalesce(placed.org_branch,'')),'') IS NULL AND placed.location_id IS NULL)),
   'd03',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE coalesce(elig.facts->>'talent','')='' OR coalesce(elig.facts->>'performance','')=''),
   'd05',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE elig.policy->>'bonusStructure'='branch' AND btrim(coalesce(elig.facts->>'segment',''))=''),
   'd06',(SELECT count(*) FROM cur WHERE nullif(btrim(coalesce(cur.recommendation->>'promotionGrade','')),'') IS NOT NULL
     AND char_length(btrim(coalesce(cur.recommendation->>'reason','')))<30),
   'd07',(SELECT count(*) FROM cur WHERE NOT coalesce((cur.facts->>'reviewed')::boolean,false)
     OR cur.source->>'compensationId' IS NULL OR coalesce((cur.source->>'basicCents')::numeric,0)<=0 OR cur.source->>'currency' IS DISTINCT FROM 'MYR'
     OR coalesce(cur.source->>'payMode','') NOT IN('monthly','custom_period')
     OR (coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'='pending')
     OR (coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'='pending')
     OR ((coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'<>'pending' OR coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'<>'pending')
      AND char_length(btrim(coalesce(cur.facts->>'caseReason','')))<10)),
   'm01',(SELECT count(DISTINCT btrim(cur.source->>'grade')) FROM cur WHERE btrim(coalesce(cur.source->>'grade',''))<>''
     AND coalesce(cur.facts->>'confidentiality','standard')<>'ec' AND NOT (coalesce(cur.policy->'ranges','{}'::jsonb) ? btrim(cur.source->>'grade'))),
   'm05',(SELECT count(DISTINCT btrim(cur.facts->>'branch')) FROM cur JOIN g ON g.id=cur.unit_id WHERE cur.policy->>'bonusStructure'='branch'
     AND btrim(coalesce(cur.facts->>'branch',''))<>''
     AND NOT (coalesce(CASE WHEN jsonb_typeof(g.state->'inputs')='object' THEN g.state->'inputs'->'branchRatings' END,cur.policy->'branchRatings','{}'::jsonb) ? (cur.facts->>'branch'))),
   'b02',(SELECT count(*) FROM co LEFT JOIN pat ON pat.company_id=co.company_id WHERE pat.company_id IS NULL OR pat.inputs->>'targetCents' IS NULL
     OR (pat.inputs->>'actualCents' IS NULL AND pat.inputs->>'forecastCents' IS NULL)),
   'b06',(SELECT count(DISTINCT g.company_id) FROM g WHERE jsonb_typeof(g.state->'exemption')='object'
     AND (btrim(coalesce(g.state->'exemption'->>'reason',''))='' OR g.state->'exemption'->>'confirmedBy' IS NULL)),
   'e01',(SELECT count(*) FROM u WHERE NOT coalesce(left(u.policy->>'joinedBefore',4)=u.policy->>'year' AND left(u.policy->>'confirmedBy',4)=u.policy->>'year',false)),
   'e02',(SELECT count(*) FROM u WHERE NOT coalesce(u.policy->>'blockedFrom'<=u.policy->>'blockedTo'
     AND left(u.policy->>'blockedFrom',4)=u.policy->>'year' AND left(u.policy->>'blockedTo',4)=u.policy->>'year',false)),
   'g01',(SELECT count(DISTINCT g.company_id) FROM g LEFT JOIN public.reward_unit_setup s ON s.unit_id=g.id AND s.tenant_id=t
     WHERE g.preparation_required AND (jsonb_typeof(g.state->'inputs') IS DISTINCT FROM 'object'
      OR coalesce((g.state->'inputs'->>'targetCents')::numeric,0)<=0
      OR (g.state->'inputs'->>'actualCents' IS NULL AND g.state->'inputs'->>'forecastCents' IS NULL)
      OR coalesce(s.pool_recalculation_required,false))))) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_readiness(uuid,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_cycle_readiness(uuid,date) TO ai_hr_app;
--> statement-breakpoint
-- 5. Tick and untick one item. Serialised per cycle (the cycle row lock); an unchanged state changes nothing and
--    returns false. Each change appends one history row; the caller records the change-log row in the same transaction.
CREATE FUNCTION app.reward_cycle_readiness_sign(p_cycle uuid,p_code text,p_signed boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; changed integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_not_viewing_as(),false) OR NOT coalesce(app.reward_cycle_readiness_allowed(),false) THEN
  RAISE EXCEPTION 'Group Rewards cycle readiness authority required' USING ERRCODE='42501'; END IF;
 IF p_code IS NULL OR p_code !~ '^[A-Z][0-9]{2}$' OR p_signed IS NULL THEN RAISE EXCEPTION 'Unknown readiness item' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 SELECT person_id INTO actor_person FROM public.app_user WHERE id=actor AND tenant_id=t;
 IF p_signed THEN
  INSERT INTO public.reward_cycle_readiness_signoff(tenant_id,cycle_id,item_code,signed_off_by,signed_off_by_person_id)
  VALUES(t,p_cycle,p_code,actor,actor_person) ON CONFLICT DO NOTHING;
 ELSE
  DELETE FROM public.reward_cycle_readiness_signoff WHERE tenant_id=t AND cycle_id=p_cycle AND item_code=p_code;
 END IF;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed>0 THEN
  INSERT INTO public.reward_cycle_readiness_history(tenant_id,cycle_id,item_code,action,actor_id,actor_person_id)
  VALUES(t,p_cycle,p_code,CASE WHEN p_signed THEN 'signed-off' ELSE 'sign-off-removed' END,actor,actor_person);
 END IF;
 RETURN changed>0;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_readiness_sign(uuid,text,boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_cycle_readiness_sign(uuid,text,boolean) TO ai_hr_app;
--> statement-breakpoint
-- 6. Open the cycle to Company CEOs, once. p_codes is the code catalogue (packs/rewards/readiness-model.ts). With any
--    catalogue item not signed off, a reason of at least 10 characters is required and recorded. Returns the number of
--    open items at the time of opening.
CREATE FUNCTION app.reward_cycle_open(p_cycle uuid,p_codes text[],p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; opened timestamptz; open_count integer; why text:=nullif(btrim(coalesce(p_reason,'')),'');
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_not_viewing_as(),false) OR NOT coalesce(app.reward_cycle_readiness_allowed(),false) THEN
  RAISE EXCEPTION 'Group Rewards cycle readiness authority required' USING ERRCODE='42501'; END IF;
 IF p_codes IS NULL OR cardinality(p_codes) NOT BETWEEN 1 AND 200 OR EXISTS(SELECT 1 FROM unnest(p_codes) code WHERE code IS NULL OR code !~ '^[A-Z][0-9]{2}$') THEN
  RAISE EXCEPTION 'Unknown readiness catalogue' USING ERRCODE='22023'; END IF;
 SELECT c.opened_at INTO opened FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 IF opened IS NOT NULL THEN RAISE EXCEPTION 'The cycle is already open' USING ERRCODE='23505'; END IF;
 SELECT count(*) INTO open_count FROM (SELECT DISTINCT code FROM unnest(p_codes) code) x
  WHERE NOT EXISTS(SELECT 1 FROM public.reward_cycle_readiness_signoff s WHERE s.tenant_id=t AND s.cycle_id=p_cycle AND s.item_code=x.code);
 IF why IS NOT NULL AND char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Give a reason of 10 to 2,000 characters' USING ERRCODE='23514'; END IF;
 IF open_count>0 AND why IS NULL THEN RAISE EXCEPTION 'A reason is required to open the cycle while readiness items are open' USING ERRCODE='23514'; END IF;
 SELECT person_id INTO actor_person FROM public.app_user WHERE id=actor AND tenant_id=t;
 UPDATE public.reward_cycle SET opened_at=now(),opened_by=actor,open_reason=why WHERE id=p_cycle AND tenant_id=t;
 INSERT INTO public.reward_cycle_readiness_history(tenant_id,cycle_id,item_code,action,actor_id,actor_person_id,reason,open_items)
 VALUES(t,p_cycle,NULL,'opened',actor,actor_person,why,open_count);
 RETURN open_count;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_open(uuid,text[],text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_cycle_open(uuid,text[],text) TO ai_hr_app;
--> statement-breakpoint
-- 7. The release gate (Configuration › Review Set-up › Release to BU CEO): a review's cycle admits a first-stage
--    release once it is opened, or when another annual review of the cycle is already released (a cycle in flight
--    before this gate existed is treated as opened; no backfill). Released means out of draft, a legacy review without
--    checked preparation, or a checked preparation in the released state.
CREATE FUNCTION app.reward_cycle_release_admitted(p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.reward_unit u JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
  WHERE u.id=p_unit AND u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL
   AND (c.opened_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.reward_unit o LEFT JOIN public.reward_governance g ON g.unit_id=o.id AND g.tenant_id=o.tenant_id
    WHERE o.tenant_id=u.tenant_id AND o.cycle_id=u.cycle_id AND o.id<>u.id AND o.kind='annual' AND o.deleted_at IS NULL
     AND (o.status NOT IN('draft','withdrawn','rejected') OR NOT o.preparation_required OR g.state->'preparation'->>'state'='released'))))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_cycle_release_admitted(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_cycle_release_admitted(uuid) TO ai_hr_app;
