-- Board 3ce28eef: Reward Desk › Organisation & route keeps companies and Business Units in sync with the organisation
-- structure (docs/adr/2026-11-30-reward-desk-organisation-eligibility.md, "Year list and organisation changes";
-- docs/adr/2026-11-17-rewards-review-plans.md, "One year cycle"). Applies as the restricted ai_hr_owner. New objects:
-- one organisation-domain reader, three tables (RLS on, no policy, no application grant: definers only), new functions.
-- Restated with CREATE OR REPLACE, each with only its marked changes (signatures, SECURITY, search paths and grants
-- kept): app.reward_review_plan_members (8060), app.reward_config_create_planned_unit (8090),
-- app.reward_policy_binding_guard (7710), app.reward_org_route and app.reward_org_readiness_facts (7960),
-- app.reward_org_seat_set (8120), app.reward_config_change_recipients (8070), app.reward_review_plan_company_enqueue and
-- app.reward_review_plan_company_tick (6100). Purpose-owned functions are not replaced. The backfill at the end only
-- records each open reward year's cycle and its first view of the list; it moves no review (merging a year's older
-- per-company cycles is the separate, dry-run-first data step app.reward_year_cycle_merge, run through
-- scripts/rewards-year-cycle-merge.ts and verified on its own).
--
-- 1. The company → Business Unit fact for a day, owned by the organisation domain (core/company-organisation): one
--    row per company of the tenant with the Group structure's Business Unit (NULL unless the company resolves 'ready'),
--    its status and reason (app.company_org_resolve: legacy | ready | pending), the effective date of the published run
--    that set it, and the next published change of Business Unit after the day (the earliest of the next four dated
--    runs, for "Moves to [BU] on [date]"). The mapping is computed once per day, never per company. Rewards reads the
--    structure only through this function (board bdaae643 may change its body, e.g. drop the parent-company layer,
--    without touching Rewards). Internal: no application grant; owner definers call it.
CREATE FUNCTION app.company_business_unit_facts(p_day date) RETURNS TABLE(company_id uuid,business_unit_id uuid,status text,reason text,effective_on date,next_business_unit_id uuid,next_effective_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET jit=off AS $$
 WITH org AS MATERIALIZED(
  SELECT app.company_org_mapping_at(p_day) AS mapping,
   EXISTS(SELECT 1 FROM company_organisation_run r WHERE r.tenant_id=app.current_tenant_id() AND r.state='published' AND r.kind<>'retag' AND r.effective_on<=p_day) AS activated
 ),later AS MATERIALIZED(
  SELECT d.day,app.company_org_mapping_at(d.day) AS mapping FROM(
   SELECT DISTINCT r.effective_on AS day FROM company_organisation_run r WHERE r.tenant_id=app.current_tenant_id() AND r.state='published' AND r.kind<>'retag' AND r.effective_on>p_day ORDER BY 1 LIMIT 4)d
 ),now_tags AS MATERIALIZED(
  SELECT c.id,app.company_org_resolve(c.id,o.mapping,o.activated) AS tags,nullif(o.mapping->c.id::text->>'mappingVersionId','')::uuid AS run_id
  FROM company c CROSS JOIN org o WHERE c.tenant_id=app.current_tenant_id()
 ),next_tags AS MATERIALIZED(
  SELECT DISTINCT ON(n.id) n.id,l.day,nullif(z.tags->>'businessUnitId','')::uuid AS unit
  FROM now_tags n CROSS JOIN later l CROSS JOIN LATERAL(SELECT app.company_org_resolve(n.id,l.mapping,true) AS tags)z
  WHERE z.tags->>'status'='ready' AND nullif(z.tags->>'businessUnitId','')::uuid IS DISTINCT FROM CASE WHEN n.tags->>'status'='ready' THEN nullif(n.tags->>'businessUnitId','')::uuid END
  ORDER BY n.id,l.day
 ) SELECT n.id,CASE WHEN n.tags->>'status'='ready' THEN nullif(n.tags->>'businessUnitId','')::uuid END,coalesce(n.tags->>'status','legacy'),n.tags->>'reason',r.effective_on,x.unit,x.day
 FROM now_tags n LEFT JOIN company_organisation_run r ON r.tenant_id=app.current_tenant_id() AND r.id=n.run_id LEFT JOIN next_tags x ON x.id=n.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.company_business_unit_facts(date) FROM PUBLIC;
--> statement-breakpoint
-- 2. One cycle per reward year. The year's row names the cycle every review of that year belongs to, whichever plan
--    group or company created it. RLS on with no policy and no application grant (the 7630 pattern): definers only.
CREATE TABLE public.reward_year_cycle(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 year integer NOT NULL CHECK(year BETWEEN 2000 AND 2200),
 cycle_id uuid NOT NULL,
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,year),
 UNIQUE(tenant_id,cycle_id),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id)
);
--> statement-breakpoint
ALTER TABLE public.reward_year_cycle ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_year_cycle FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The year's cycle: its row, else (before the row exists, e.g. a year whose reviews predate this migration) the
-- earliest cycle of the year holding a live annual review. Internal.
CREATE FUNCTION app.reward_year_cycle_of(p_year integer) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(
  (SELECT y.cycle_id FROM public.reward_year_cycle y WHERE y.tenant_id=app.current_tenant_id() AND y.year=p_year),
  (SELECT c.id FROM public.reward_cycle c WHERE c.tenant_id=app.current_tenant_id() AND c.year=p_year
    AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=c.tenant_id AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)
   ORDER BY c.created_at,c.id LIMIT 1))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_year_cycle_of(integer) FROM PUBLIC;
--> statement-breakpoint
-- For the Review Plans job's uploaded-awards branch (app.reward_create_uploaded_unit takes a cycle): the recorded year
-- cycle only, NULL before one exists. A cycle id is not a business value; Rewards module gate as for the other readers.
CREATE FUNCTION app.reward_year_cycle_id(p_year integer) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT y.cycle_id FROM public.reward_year_cycle y WHERE y.tenant_id=app.current_tenant_id() AND y.year=p_year AND app.current_user_id() IS NOT NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_year_cycle_id(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_year_cycle_id(integer) TO ai_hr_app;
--> statement-breakpoint
-- Find or record the year's cycle under a per-year lock: the existing one (app.reward_year_cycle_of), else a new cycle
-- named p_name (default "Rewards YYYY") created by p_actor. Without an actor and without a cycle it records nothing and
-- returns NULL. Internal: the creation definer, the reward-year trigger, the organisation sync and the merge call it.
CREATE FUNCTION app.reward_year_cycle_ensure(p_year integer,p_actor uuid,p_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); found uuid;
BEGIN
 IF t IS NULL OR p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':reward-year-cycle:'||p_year::text,2203));
 SELECT y.cycle_id INTO found FROM public.reward_year_cycle y WHERE y.tenant_id=t AND y.year=p_year;
 IF found IS NOT NULL THEN RETURN found; END IF;
 found:=app.reward_year_cycle_of(p_year);
 IF found IS NULL THEN
  IF p_actor IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.reward_cycle(tenant_id,name,year,created_by) VALUES(t,left(coalesce(nullif(btrim(p_name),''),'Rewards '||p_year),160),p_year,p_actor) RETURNING id INTO found;
 END IF;
 INSERT INTO public.reward_year_cycle(tenant_id,year,cycle_id) VALUES(t,p_year,found);
 RETURN found;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_year_cycle_ensure(integer,uuid,text) FROM PUBLIC;
--> statement-breakpoint
-- 3. Organisation changes. reward_org_seen is the last list each reward year's sync compared against (one row per
--    company, listed or not); reward_org_change is one row per detected change (append-only apart from the team's
--    "reviewed" stamp and the Group Rewards decision on a review past Draft). Display always reads the live list; these
--    rows only say what changed and when. RLS on, no policy, no application grant: definers only.
CREATE TABLE public.reward_org_seen(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 year integer NOT NULL CHECK(year BETWEEN 2000 AND 2200),
 company_id uuid NOT NULL,
 company_name text NOT NULL,
 business_unit_id uuid,
 business_unit_name text,
 structure_business_unit_id uuid,
 structure_business_unit_name text,
 left_out text,
 seen_at timestamp with time zone NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,year,company_id),
 FOREIGN KEY(company_id,tenant_id) REFERENCES public.company(id,tenant_id)
);
--> statement-breakpoint
ALTER TABLE public.reward_org_seen ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_org_seen FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TABLE public.reward_org_change(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 year integer NOT NULL CHECK(year BETWEEN 2000 AND 2200),
 cycle_id uuid,
 company_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('new','moved','renamed','bu_renamed','not_listed')),
 before jsonb,
 after jsonb NOT NULL,
 effective_on date NOT NULL,
 source text NOT NULL CHECK(source IN('group_structure','company','system_labels')),
 source_event_id uuid,
 detected_at timestamp with time zone NOT NULL DEFAULT now(),
 unit_id uuid,
 unit_follow text CHECK(unit_follow IN('moved','after_release','blocked')),
 reviewed_at timestamp with time zone,
 reviewed_by uuid REFERENCES public.app_user(id),
 decision text CHECK(decision IN('apply','keep','superseded')),
 decision_reason text CHECK(decision_reason IS NULL OR char_length(btrim(decision_reason)) BETWEEN 10 AND 2000),
 decided_by uuid REFERENCES public.app_user(id),
 decided_at timestamp with time zone,
 UNIQUE(tenant_id,id),
 FOREIGN KEY(company_id,tenant_id) REFERENCES public.company(id,tenant_id),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id),
 FOREIGN KEY(tenant_id,unit_id) REFERENCES public.reward_unit(tenant_id,id),
 CHECK((reviewed_at IS NULL)=(reviewed_by IS NULL)),
 CHECK((decision IS NULL)=(decided_at IS NULL)),
 CHECK(decision IS NULL OR unit_follow='after_release'),
 CHECK(decision IS NULL OR decision='superseded' OR (decided_by IS NOT NULL AND decision_reason IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX reward_org_change_year ON public.reward_org_change(tenant_id,year,company_id,detected_at);
--> statement-breakpoint
CREATE INDEX reward_org_change_open ON public.reward_org_change(tenant_id,year,detected_at) WHERE reviewed_at IS NULL OR (unit_follow='after_release' AND decision IS NULL);
--> statement-breakpoint
CREATE INDEX reward_org_change_unit ON public.reward_org_change(tenant_id,unit_id) WHERE unit_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.reward_org_change ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_org_change FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 4. The one company list per reward year, unscoped (callers apply their own authority): every company of the tenant,
--    read once and set-based, with left_out NULL for a listed company and otherwise the 8060 reason (archived, currency,
--    grouping, test, the Rewards classification, structure_not_published, no_business_unit, parent_unavailable,
--    structure_cycle, structure). A company the year already holds (a Review Plans row or an annual review of the year)
--    stays listed. Its Business Unit (amended "held" rule): a Draft review follows the day's Group structure; a review
--    past Draft keeps its own Business Unit; without a review a ready company takes the day's Business Unit and a held
--    one its saved plan binding. Also returned: the year's live review (not withdrawn or rejected), its stage and own
--    Business Unit, the structure's status, Business Unit and effective date, and the next dated move. Reviews are read
--    from reward_unit (not the creation ledger), so the list is the same for a person and for the background sync.
CREATE FUNCTION app.reward_year_companies(p_year integer,p_day date) RETURNS TABLE(company_id uuid,company_name text,business_unit_id uuid,business_unit_name text,left_out text,
 unit_id uuid,unit_status text,unit_business_unit_id uuid,structure_status text,structure_business_unit_id uuid,structure_business_unit_name text,structure_effective_on date,
 next_business_unit_id uuid,next_effective_on date,archived_at timestamp with time zone)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET jit=off AS $$
 WITH base AS MATERIALIZED(
 SELECT c.id,c.legal_name,c.archived_at,CASE WHEN c.archived_at IS NOT NULL THEN 'archived' WHEN c.currency<>'MYR' THEN 'currency' WHEN coalesce(r.entity_kind,'legal_entity')<>'legal_entity' THEN 'grouping'
  WHEN coalesce(r.is_test_entity,false) THEN 'test' WHEN coalesce(x.disposition,'visible')<>'visible' THEN x.disposition END AS static_reason
 FROM company c
 LEFT JOIN company_registration_classification r ON r.tenant_id=c.tenant_id AND r.company_id=c.id
 LEFT JOIN reward_company_classification x ON x.tenant_id=c.tenant_id AND x.company_id=c.id
 WHERE c.tenant_id=app.current_tenant_id()
 ),facts AS MATERIALIZED(
 SELECT f.* FROM app.company_business_unit_facts(p_day) f
 ),units AS MATERIALIZED(
 SELECT DISTINCT ON(u.company_id) u.company_id,u.id,u.status,u.business_unit_id
 FROM reward_unit u JOIN reward_cycle c ON c.tenant_id=u.tenant_id AND c.id=u.cycle_id
 WHERE u.tenant_id=app.current_tenant_id() AND c.year=p_year AND u.kind='annual' AND u.deleted_at IS NULL
 ORDER BY u.company_id,(u.status IN('withdrawn','rejected')),u.created_at DESC,u.id
 ),held AS MATERIALIZED(
 SELECT y.company_id,binding.business_unit_id AS binding_unit
 FROM reward_plan_year_company y
 LEFT JOIN LATERAL(SELECT nullif(b->>'businessUnitId','')::uuid AS business_unit_id FROM reward_plan_setup p CROSS JOIN LATERAL jsonb_array_elements(p.bindings)b
  WHERE p.tenant_id=y.tenant_id AND p.version_id=y.plan_version_id AND b->>'companyId'=y.company_id::text LIMIT 1)binding ON true
 WHERE y.tenant_id=app.current_tenant_id() AND y.year=p_year
 ),placed AS MATERIALIZED(
 SELECT b.id,b.legal_name,b.static_reason,b.archived_at,f.status,f.reason,f.business_unit_id AS ready_unit,f.effective_on,f.next_business_unit_id,f.next_effective_on,
  u.id AS review_id,u.status AS review_status,u.business_unit_id AS review_unit,(h.company_id IS NOT NULL OR u.id IS NOT NULL) AS held,
  CASE WHEN b.static_reason IS NOT NULL THEN NULL
   WHEN u.id IS NOT NULL AND u.status='draft' AND f.status='ready' THEN f.business_unit_id
   WHEN u.id IS NOT NULL THEN coalesce(u.business_unit_id,h.binding_unit,f.business_unit_id)
   WHEN f.status='ready' THEN f.business_unit_id
   ELSE h.binding_unit END AS unit
 FROM base b LEFT JOIN facts f ON f.company_id=b.id LEFT JOIN units u ON u.company_id=b.id LEFT JOIN held h ON h.company_id=b.id
 ) SELECT p.id,p.legal_name,p.unit,bu.name,
 CASE WHEN p.static_reason IS NOT NULL THEN p.static_reason WHEN p.held OR p.status='ready' THEN NULL
  WHEN coalesce(p.status,'legacy')='legacy' THEN 'structure_not_published'
  WHEN p.reason='Company not in Group structure' THEN 'no_business_unit'
  WHEN p.reason='Parent company is unavailable' THEN 'parent_unavailable'
  WHEN p.reason='Group structure contains a cycle' THEN 'structure_cycle'
  ELSE 'structure' END,
 CASE WHEN p.review_status NOT IN('withdrawn','rejected') THEN p.review_id END,p.review_status,p.review_unit,
 p.status,p.ready_unit,sbu.name,p.effective_on,p.next_business_unit_id,p.next_effective_on,p.archived_at
 FROM placed p LEFT JOIN business_unit bu ON bu.tenant_id=app.current_tenant_id() AND bu.id=p.unit
 LEFT JOIN business_unit sbu ON sbu.tenant_id=app.current_tenant_id() AND sbu.id=p.ready_unit
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_year_companies(integer,date) FROM PUBLIC;
--> statement-breakpoint
-- Review Plans reads the same list through its viewer filter (the 8060 reward_config_page_allowed predicate).
CREATE OR REPLACE FUNCTION app.reward_review_plan_members(wanted_year integer,wanted_day date) RETURNS TABLE(company_id uuid,company_name text,business_unit_id uuid,business_unit_name text,left_out text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET jit=off AS $$
 -- 3ce28eef: one list per reward year (app.reward_year_companies); this keeps only the viewer's Review Plans scope.
 SELECT m.company_id,m.company_name,m.business_unit_id,m.business_unit_name,m.left_out FROM app.reward_year_companies(wanted_year,wanted_day)m
 WHERE app.reward_config_page_allowed(m.company_id,'plans.manage','library_view')
$$;
--> statement-breakpoint
-- The baseline of the year's list, recorded silently (when the reward year is created, and by the backfill below), so
-- later changes are compared against it. Internal.
CREATE FUNCTION app.reward_org_seen_seed(p_year integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE n integer;
BEGIN
 IF app.current_tenant_id() IS NULL THEN RETURN 0; END IF;
 INSERT INTO public.reward_org_seen(tenant_id,year,company_id,company_name,business_unit_id,business_unit_name,structure_business_unit_id,structure_business_unit_name,left_out)
 SELECT app.current_tenant_id(),p_year,l.company_id,l.company_name,l.business_unit_id,l.business_unit_name,l.structure_business_unit_id,l.structure_business_unit_name,l.left_out
 FROM app.reward_year_companies(p_year,app.reward_review_plan_day(p_year,NULL)) l
 ON CONFLICT(tenant_id,year,company_id) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_seen_seed(integer) FROM PUBLIC;
--> statement-breakpoint
-- Creating a reward year (Review Plans) starts its cycle, so every listed company shows on Organisation & route from day
-- one, and records the list's baseline.
CREATE FUNCTION app.reward_plan_year_started() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN RETURN NEW; END IF;
 PERFORM app.reward_year_cycle_ensure(NEW.year,NEW.created_by,'Rewards '||NEW.year);
 PERFORM app.reward_org_seen_seed(NEW.year);
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_plan_year_started() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER reward_plan_year_started AFTER INSERT ON public.reward_plan_year FOR EACH ROW EXECUTE FUNCTION app.reward_plan_year_started();
--> statement-breakpoint
-- 5. Moving reviews to a new Business Unit (a Draft review following the structure, or a Group Rewards "Apply"): only
--    open annual reviews, only to a Business Unit usable for the company (app.company_org_bu_usable), then the cycle's
--    Company CEO / BU CEO access is re-projected (app.reward_access_project, 8100). The lineage guard admits exactly this
--    owner writer, in this transaction, changing only the Business Unit (and cycle, for the merge). Internal.
CREATE FUNCTION app.reward_org_move_units(p_moves jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); moved integer:=0; cycles uuid[]; units uuid[]; k uuid;
BEGIN
 IF t IS NULL OR p_moves IS NULL OR jsonb_typeof(p_moves)<>'array' OR jsonb_array_length(p_moves)=0 THEN RETURN 0; END IF;
 PERFORM set_config('app.reward_org_moving',txid_current()::text,true);
 WITH target AS (
  SELECT DISTINCT ON((m->>'unitId')::uuid) (m->>'unitId')::uuid AS unit_id,(m->>'businessUnitId')::uuid AS bu FROM jsonb_array_elements(p_moves) m
  WHERE m->>'unitId' IS NOT NULL AND m->>'businessUnitId' IS NOT NULL ORDER BY (m->>'unitId')::uuid
 ), done AS (
  UPDATE public.reward_unit u SET business_unit_id=x.bu,updated_at=now() FROM target x
  WHERE u.tenant_id=t AND u.id=x.unit_id AND u.kind='annual' AND u.deleted_at IS NULL AND u.status IN('draft','bg','gr','ctro','ec')
   AND u.business_unit_id IS DISTINCT FROM x.bu AND app.company_org_bu_usable(x.bu,u.company_id)
  RETURNING u.id,u.cycle_id
 ) SELECT count(*)::integer,array_agg(DISTINCT d.cycle_id),array_agg(d.id) INTO moved,cycles,units FROM done d;
 PERFORM set_config('app.reward_org_moving','',true);
 IF moved>0 THEN FOREACH k IN ARRAY cycles LOOP PERFORM app.reward_access_project(t,k,units); END LOOP; END IF;
 RETURN moved;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_move_units(jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 6. The lineage guard: 7710 body with one marked branch.
CREATE OR REPLACE FUNCTION app.reward_policy_binding_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE binding jsonb; expected_policy jsonb; year_value integer; uploaded boolean:=false; admitted boolean:=false;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.policy_group_version_id IS DISTINCT FROM OLD.policy_group_version_id OR
   (OLD.policy_group_version_id IS NOT NULL AND (NEW.company_id IS DISTINCT FROM OLD.company_id
    OR NEW.business_unit_id IS DISTINCT FROM OLD.business_unit_id OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.cycle_id IS DISTINCT FROM OLD.cycle_id OR NEW.policy->'year' IS DISTINCT FROM OLD.policy->'year')) THEN
   -- Native digest/status publishers have purpose roles with no plan-table access.
   -- Separate PL/pgSQL branches are required: SQL AND does not fence ACL checks.
   -- Bind the real function owner (ai_hr_owner installed; the fixture's migration owner in CI).
   IF current_user=pg_catalog.pg_get_userbyid((SELECT proowner FROM pg_catalog.pg_proc WHERE oid='app.reward_review_plan_rebind(integer,jsonb,text)'::regprocedure)) THEN
    IF app.reward_review_plan_writing() THEN
     IF NEW.tenant_id=OLD.tenant_id AND NEW.id=OLD.id AND NEW.company_id=OLD.company_id AND NEW.business_unit_id IS NOT DISTINCT FROM OLD.business_unit_id AND NEW.cycle_id=OLD.cycle_id AND NEW.kind=OLD.kind AND NEW.policy->'year'=OLD.policy->'year' AND NEW.status=OLD.status AND OLD.status NOT IN('approved','posted','withdrawn','rejected') AND EXISTS(SELECT 1 FROM reward_plan_company c WHERE c.tenant_id=NEW.tenant_id AND c.company_id=NEW.company_id AND c.year=(NEW.policy->>'year')::integer AND c.plan_version_id=NEW.policy_group_version_id) THEN RETURN NEW;END IF;
    END IF;
   END IF;
   -- 3ce28eef: the organisation sync / Apply decision (app.reward_org_move_units) and the year-cycle merge
   -- (app.reward_year_cycle_merge) move an open review's Business Unit or cycle and nothing else, inside their own call.
   IF current_user=pg_catalog.pg_get_userbyid((SELECT proowner FROM pg_catalog.pg_proc WHERE oid='app.reward_org_move_units(jsonb)'::regprocedure)) THEN
    IF coalesce(current_setting('app.reward_org_moving',true),'')=txid_current()::text THEN
     IF (to_jsonb(NEW)-ARRAY['business_unit_id','cycle_id','updated_at'])=(to_jsonb(OLD)-ARRAY['business_unit_id','cycle_id','updated_at']) THEN RETURN NEW;END IF;
    END IF;
   END IF;
   RAISE EXCEPTION 'reward policy lineage is immutable' USING ERRCODE='23514'; END IF;
 ELSIF NEW.kind='annual' THEN
  IF COALESCE(NEW.policy->>'year','') !~ '^(20[0-9]{2}|21[0-9]{2}|2200)$' THEN RAISE EXCEPTION 'reward policy year is invalid' USING ERRCODE='23514'; END IF;
  year_value:=(NEW.policy->>'year')::integer;
  IF (current_user='ai_hr_reward_setup_reader' OR app.reward_config_creating()) AND NEW.tenant_id=app.current_tenant_id() AND NEW.created_by=app.current_user_id() THEN
   IF app.reward_setup_allowed(NEW.company_id,'manage') THEN admitted:=true;
   -- 9f987772: inside the owner creator only, the company its creation lease names (CTRO or HR Admin with Full on
   -- the plan page, checked by the creator). Separate branches: the purpose role never evaluates the lease reader.
   ELSIF current_user<>'ai_hr_reward_setup_reader' AND app.reward_config_creating() THEN
    admitted:=coalesce(app.reward_config_creation_company()=NEW.company_id,false);
   END IF;
  END IF;
  IF admitted THEN
   IF NEW.policy_group_version_id IS NULL THEN
    IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.reward_company_exclusion'::regclass AND attname='award_type' AND NOT attisdropped) THEN
     EXECUTE 'select exists(select 1 from public.reward_company_exclusion where tenant_id=$1 and company_id=$2 and year=$3 and ended_at is null and award_type=''uploaded'')' INTO uploaded USING NEW.tenant_id,NEW.company_id,year_value;
    END IF;
    IF NOT uploaded THEN RAISE EXCEPTION 'Uploaded annual participation is not active' USING ERRCODE='42501';END IF;
   ELSE
    SELECT app.reward_config_planned_policy_snapshot(src.policy,salary.data,bonus.data,pat.inputs) INTO expected_policy
    FROM public.reward_plan_setup p
    JOIN public.reward_plan_company c ON c.tenant_id=p.tenant_id AND c.plan_version_id=p.version_id AND c.company_id=NEW.company_id AND c.year=p.year
    JOIN public.reward_policy_group_version src ON src.tenant_id=p.tenant_id AND src.id=p.version_id
    CROSS JOIN LATERAL jsonb_array_elements(p.bindings) b
    JOIN public.reward_library_version salary ON salary.tenant_id=p.tenant_id AND salary.id=(b->>'salaryVersionId')::uuid AND salary.state='confirmed'
    JOIN public.reward_library_version bonus ON bonus.tenant_id=p.tenant_id AND bonus.id=(b->>'bonusVersionId')::uuid AND bonus.state='confirmed'
    JOIN LATERAL(SELECT inputs FROM public.reward_pat_version pv WHERE pv.tenant_id=p.tenant_id AND pv.company_id=c.company_id AND pv.year=p.year AND pv.state='confirmed' ORDER BY pv.revision DESC LIMIT 1)pat ON true
    WHERE p.tenant_id=NEW.tenant_id AND p.version_id=NEW.policy_group_version_id AND p.state='approved' AND p.year=year_value AND p.snapshot_date=NEW.snapshot_date AND b->>'companyId'=NEW.company_id::text AND b->>'businessUnitId'=NEW.business_unit_id::text;
    IF expected_policy IS NULL OR NEW.policy IS DISTINCT FROM expected_policy THEN
     RAISE EXCEPTION 'Reward policy snapshot does not match approved plan and applied inputs' USING ERRCODE='23514';
    END IF;
   END IF;
  ELSIF current_user='ai_hr_app' THEN
   RAISE EXCEPTION 'Use approved Rewards annual admission' USING ERRCODE='42501';
  ELSE
   binding:=app.reward_policy_for_review(NEW.policy_group_version_id,NEW.company_id,NEW.business_unit_id,year_value);
   IF binding IS NOT NULL AND NEW.policy IS DISTINCT FROM binding->'policy' THEN RAISE EXCEPTION 'reward policy snapshot does not match selected version' USING ERRCODE='23514'; END IF;
  END IF;
 ELSIF NEW.policy_group_version_id IS NOT NULL THEN
  RAISE EXCEPTION 'shared policy binds only a future annual review' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

--> statement-breakpoint
-- Creating a planned review: 8090 body with the marked change.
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
 IF EXISTS(SELECT 1 FROM reward_unit u JOIN reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id WHERE u.tenant_id=t AND u.company_id=wanted_company AND c.year=p.year AND u.kind='annual' AND u.deleted_at IS NULL) OR EXISTS(SELECT 1 FROM reward_company_year_review WHERE tenant_id=t AND company_id=wanted_company AND year=p.year) THEN RAISE EXCEPTION 'Company already has a review for this reward year';END IF;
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
 INSERT INTO reward_company_year_review VALUES(t,wanted_company,p.year,unit,'planned');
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
-- 7. Organisation & route and Cycle readiness read the year's list (app.reward_year_companies) LEFT JOIN the year's
--    reviews, so every listed company shows with or without a review. 7960 body with the marked changes.
CREATE OR REPLACE FUNCTION app.reward_org_readiness_facts(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 -- 3ce28eef: over the year's listed companies; the review (when there is one) is the list's year review.
 WITH t AS (SELECT app.current_tenant_id() AS id),
 cy AS (SELECT c.year FROM t JOIN public.reward_cycle c ON c.tenant_id=t.id AND c.id=p_cycle),
 l AS MATERIALIZED (SELECT x.* FROM cy CROSS JOIN LATERAL app.reward_year_companies(cy.year,app.reward_review_plan_day(cy.year,NULL)) x WHERE x.left_out IS NULL),
 u AS MATERIALIZED (SELECT u.id,u.company_id,u.business_unit_id,u.policy FROM t JOIN l ON true JOIN public.reward_unit u ON u.tenant_id=t.id AND u.id=l.unit_id),
 seat AS (SELECT s.seat,s.scope_id,e.person_id FROM t JOIN public.reward_org_seat s ON s.tenant_id=t.id AND s.cycle_id=p_cycle
   JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t.id),
 m AS (SELECT mm.unit_id,mm.role,au.person_id FROM t JOIN public.reward_member mm ON mm.tenant_id=t.id JOIN u ON u.id=mm.unit_id
   JOIN public.app_user au ON au.id=mm.user_id AND au.tenant_id=t.id AND au.archived_at IS NULL
   WHERE mm.role IN('bu','bg','pbp') AND mm.valid_from<=p_today AND (mm.valid_to IS NULL OR mm.valid_to>=p_today)),
 named AS (SELECT l.company_id,l.unit_id AS id,
   (SELECT s.person_id FROM seat s WHERE s.seat='bu' AND s.scope_id=l.company_id) AS bu,
   (SELECT s.person_id FROM seat s WHERE s.seat='bg' AND s.scope_id=l.business_unit_id) AS bg,
   (SELECT s.person_id FROM seat s WHERE s.seat='pbp' AND s.scope_id=l.company_id) AS pbp FROM l)
 SELECT jsonb_build_object(
  'o01',CASE WHEN NOT EXISTS(SELECT 1 FROM l WHERE l.structure_status IS DISTINCT FROM 'legacy') THEN NULL
   ELSE (SELECT count(*) FROM l WHERE l.structure_status IS DISTINCT FROM 'ready' OR (l.unit_id IS NOT NULL AND l.structure_business_unit_id IS DISTINCT FROM l.unit_business_unit_id)) END,
  'o02',(SELECT count(*) FROM named n WHERE n.bu IS NULL OR n.bg IS NULL OR n.pbp IS NULL
   OR (n.id IS NOT NULL AND (NOT EXISTS(SELECT 1 FROM m WHERE m.unit_id=n.id AND m.role='bu' AND m.person_id=n.bu)
   OR NOT EXISTS(SELECT 1 FROM m WHERE m.unit_id=n.id AND m.role='bg' AND m.person_id=n.bg)
   OR NOT EXISTS(SELECT 1 FROM m WHERE m.unit_id=n.id AND m.role='pbp' AND m.person_id=n.pbp)))),
  'e02',(SELECT count(*) FROM u LEFT JOIN public.reward_cycle_setting cs ON cs.tenant_id=(SELECT id FROM t) AND cs.cycle_id=p_cycle
   WHERE NOT coalesce(u.policy->>'blockedFrom'<=u.policy->>'blockedTo'
    AND coalesce(u.policy->>'performanceYearFrom',(u.policy->>'year')||'-01-01')<=coalesce(u.policy->>'performanceYearTo',(u.policy->>'year')||'-12-31')
    AND coalesce(cs.settings->>'offcycleBlockedFrom'<=cs.settings->>'offcycleBlockedTo',true),false)))
$$;
--> statement-breakpoint
-- The page read: still one statement. Changes from 7960 (marked): one entry per reward year (its cycle,
-- app.reward_year_cycle_of) instead of one per cycle; the companies are the year's listed companies with their review
-- when there is one (unitId and status NULL otherwise), grouped by Business Unit; each carries its unreviewed
-- organisation changes ("flags"), a dated move still to come ("next") and, per named seat, whether the person changed
-- position after being named ("moved": an assignment starting after the seat was saved); "notListed" carries the
-- year's left-out companies with reason and date; "changes" the team's unreviewed changes (since, counts, at most 200
-- items) and the decisions waiting on reviews past Draft.
CREATE OR REPLACE FUNCTION app.reward_org_route(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); chosen uuid; chosen_year integer; plan_day date; cycles jsonb; result jsonb; can_edit boolean;
BEGIN
 IF t IS NULL OR NOT coalesce(app.reward_org_view_allowed(),false) THEN RETURN NULL; END IF;
 IF p_today IS NULL THEN RAISE EXCEPTION 'The Kuala Lumpur date is required' USING ERRCODE='22004'; END IF;
 can_edit:=coalesce(app.reward_org_edit_allowed(),false);
 -- 3ce28eef: one cycle per reward year (the Review Plans years and the years with annual reviews).
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC),'[]'::jsonb) INTO cycles
 FROM (SELECT c.id,c.name,y.year FROM (SELECT p.year FROM public.reward_plan_year p WHERE p.tenant_id=t
   UNION SELECT c.year FROM public.reward_cycle c WHERE c.tenant_id=t AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)) y
  CROSS JOIN LATERAL (SELECT app.reward_year_cycle_of(y.year) AS id) k JOIN public.reward_cycle c ON c.tenant_id=t AND c.id=k.id
  ORDER BY y.year DESC LIMIT 50) x;
 IF p_cycle IS NOT NULL THEN SELECT c.year INTO chosen_year FROM public.reward_cycle c WHERE c.tenant_id=t AND c.id=p_cycle; END IF;
 SELECT (e->>'id')::uuid,(e->>'year')::integer INTO chosen,chosen_year FROM jsonb_array_elements(cycles) e
  ORDER BY (e->>'year')::integer IS NOT DISTINCT FROM chosen_year DESC,(e->>'year')::integer DESC LIMIT 1;
 IF chosen IS NULL THEN RETURN jsonb_build_object('cycles',cycles,'cycle',NULL,'canEdit',can_edit,'patVisible',true); END IF;
 plan_day:=app.reward_review_plan_day(chosen_year,NULL);
 WITH cy AS (SELECT c.id,c.name,c.year FROM public.reward_cycle c WHERE c.id=chosen AND c.tenant_id=t),
 list AS MATERIALIZED (SELECT * FROM app.reward_year_companies(chosen_year,plan_day)),
 listed AS MATERIALIZED (SELECT l.* FROM list l WHERE l.left_out IS NULL),
 u AS MATERIALIZED (SELECT u.id,u.company_id,u.business_unit_id,u.status,u.policy,u.snapshot_date FROM listed l JOIN public.reward_unit u ON u.tenant_id=t AND u.id=l.unit_id),
 seat AS (SELECT s.seat,s.scope_id,s.employment_id,p.full_name AS name,g.code AS grade,c.legal_name AS company,
   (e.hired_on<=p_today AND e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on))) AS active,
   EXISTS(SELECT 1 FROM public.assignment a WHERE a.tenant_id=t AND a.employment_id=s.employment_id AND a.superseded_at IS NULL
    AND a.valid_from>timezone('Asia/Kuala_Lumpur',s.updated_at)::date AND a.valid_from<=p_today) AS moved
   FROM public.reward_org_seat s JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t LEFT JOIN public.job_grade g ON g.id=e.grade_id AND g.tenant_id=t
   LEFT JOIN public.company c ON c.id=e.company_id AND c.tenant_id=t WHERE s.tenant_id=t AND s.cycle_id=chosen),
 m AS (SELECT mm.unit_id,mm.role,p.full_name AS name FROM public.reward_member mm JOIN u ON u.id=mm.unit_id
   JOIN public.app_user au ON au.id=mm.user_id AND au.tenant_id=t AND au.archived_at IS NULL LEFT JOIN public.person p ON p.id=au.person_id AND p.tenant_id=t
   WHERE mm.tenant_id=t AND mm.role IN('bu','bg') AND mm.valid_from<=p_today AND (mm.valid_to IS NULL OR mm.valid_to>=p_today)),
 pat AS (SELECT DISTINCT ON (v.company_id) v.company_id,v.revision,v.inputs FROM public.reward_pat_version v JOIN listed l ON l.company_id=v.company_id
   WHERE v.tenant_id=t AND v.year=chosen_year AND v.state='confirmed' ORDER BY v.company_id,v.revision DESC),
 patlast AS (SELECT v.company_id,max(v.revision) AS revision FROM public.reward_pat_version v JOIN listed l ON l.company_id=v.company_id
   WHERE v.tenant_id=t AND v.year=chosen_year GROUP BY v.company_id),
 cal AS (SELECT k.* FROM public.reward_calendar k JOIN listed l ON l.company_id=k.company_id WHERE k.tenant_id=t AND k.cycle_id=chosen),
 st AS (SELECT s.settings,s.revision,s.updated_at,p.full_name AS updated_by_name FROM public.reward_cycle_setting s
   LEFT JOIN public.app_user au ON au.id=s.updated_by AND au.tenant_id=s.tenant_id LEFT JOIN public.person p ON p.id=au.person_id AND p.tenant_id=s.tenant_id
   WHERE s.tenant_id=t AND s.cycle_id=chosen),
 senior AS (SELECT DISTINCT ON (x.employment_id) x.employment_id,p.full_name AS name,x.source->>'grade' AS grade,c.legal_name AS company
   FROM public.reward_entry x JOIN u ON u.id=x.unit_id JOIN public.employment e ON e.id=x.employment_id AND e.tenant_id=t
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t LEFT JOIN public.company c ON c.id=u.company_id AND c.tenant_id=t
   WHERE x.tenant_id=t AND coalesce((x.facts->>'seniorPlan')::boolean,false) ORDER BY x.employment_id),
 ch AS MATERIALIZED (SELECT x.*,coalesce(l.company_name,x.after->>'company',x.before->>'company') AS company_name FROM public.reward_org_change x LEFT JOIN list l ON l.company_id=x.company_id
   WHERE x.tenant_id=t AND x.year=chosen_year AND (x.reviewed_at IS NULL OR (x.unit_follow='after_release' AND x.decision IS NULL)))
 SELECT jsonb_build_object(
  'cycles',cycles,'canEdit',can_edit,'patVisible',true,'year',chosen_year,'day',plan_day,
  'cycle',(SELECT jsonb_build_object('id',cy.id,'name',cy.name,'year',cy.year) FROM cy),
  'setting',(SELECT jsonb_build_object('settings',st.settings,'revision',st.revision,'updatedAt',st.updated_at,'updatedByName',st.updated_by_name) FROM st),
  'derived',jsonb_build_object(
   'joinedBefore',(SELECT min(u.policy->>'joinedBefore') FROM u),'confirmedBy',(SELECT min(u.policy->>'confirmedBy') FROM u),
   'confirmationPayChangeFrom',(SELECT min(coalesce(u.policy->>'confirmationPayChangeFrom',u.policy->>'blockedFrom')) FROM u),
   'blockedFrom',(SELECT min(u.policy->>'blockedFrom') FROM u),'blockedTo',(SELECT min(u.policy->>'blockedTo') FROM u),
   'performanceYearFrom',(SELECT min(coalesce(u.policy->>'performanceYearFrom',(u.policy->>'year')||'-01-01')) FROM u),
   'performanceYearTo',(SELECT min(coalesce(u.policy->>'performanceYearTo',(u.policy->>'year')||'-12-31')) FROM u),
   'snapshotDate',(SELECT min(u.snapshot_date) FROM u),'caseDecisionBy',(SELECT min(cal.case_due) FROM cal),
   'due',jsonb_build_object('bu',(SELECT min(cal.bu_due) FROM cal),'returned',(SELECT min(cal.returned_due) FROM cal),'bg',(SELECT min(cal.bg_due) FROM cal),
    'gr',(SELECT min(cal.gr_due) FROM cal),'ctro',(SELECT min(cal.ctro_due) FROM cal),'ec',(SELECT min(cal.ec_due) FROM cal),'payroll',(SELECT min(cal.payroll_due) FROM cal))),
  'companies',(SELECT coalesce(jsonb_agg(jsonb_build_object(
    'companyId',l.company_id,'company',l.company_name,'unitId',u.id,'status',u.status,'businessUnitId',l.business_unit_id,'businessUnit',l.business_unit_name,
    'reviewBusinessUnitId',u.business_unit_id,
    'coreStatus',l.structure_status,'coreBusinessUnitId',l.structure_business_unit_id,'coreBusinessUnit',l.structure_business_unit_name,
    'next',CASE WHEN l.next_business_unit_id IS NOT NULL THEN jsonb_build_object('businessUnitId',l.next_business_unit_id,'businessUnit',nbu.name,'effectiveOn',l.next_effective_on) END,
    'bonusStructure',u.policy->>'bonusStructure',
    'seats',jsonb_build_object(
     'bu',(SELECT jsonb_build_object('employmentId',s.employment_id,'name',s.name,'grade',s.grade,'company',s.company,'active',s.active,'moved',s.moved) FROM seat s WHERE s.seat='bu' AND s.scope_id=l.company_id),
     'bg',(SELECT jsonb_build_object('employmentId',s.employment_id,'name',s.name,'grade',s.grade,'company',s.company,'active',s.active,'moved',s.moved) FROM seat s WHERE s.seat='bg' AND s.scope_id=l.business_unit_id),
     'pbp',(SELECT jsonb_build_object('employmentId',s.employment_id,'name',s.name,'grade',s.grade,'company',s.company,'active',s.active,'moved',s.moved) FROM seat s WHERE s.seat='pbp' AND s.scope_id=l.company_id)),
    'access',jsonb_build_object(
     'bu',(SELECT coalesce(jsonb_agg(DISTINCT m.name),'[]'::jsonb) FROM m WHERE m.unit_id=u.id AND m.role='bu' AND m.name IS NOT NULL),
     'bg',(SELECT coalesce(jsonb_agg(DISTINCT m.name),'[]'::jsonb) FROM m JOIN u u2 ON u2.id=m.unit_id WHERE u2.business_unit_id=l.business_unit_id AND m.role='bg' AND m.name IS NOT NULL)),
    'pat',(SELECT jsonb_build_object('revision',pat.revision,'inputs',pat.inputs) FROM pat WHERE pat.company_id=l.company_id),
    'patRevision',coalesce((SELECT patlast.revision FROM patlast WHERE patlast.company_id=l.company_id),0),
    'calendar',(SELECT jsonb_build_object('bu',cal.bu_due,'returned',cal.returned_due,'bg',cal.bg_due,'gr',cal.gr_due,'ctro',cal.ctro_due,'ec',cal.ec_due,'payroll',cal.payroll_due,'caseDue',cal.case_due,'revision',cal.revision)
     FROM cal WHERE cal.company_id=l.company_id),
    'flags',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'before',x.before,'after',x.after,'effectiveOn',x.effective_on,'detectedAt',x.detected_at,
      'unitFollow',x.unit_follow,'reviewed',x.reviewed_at IS NOT NULL,'pending',x.unit_follow='after_release' AND x.decision IS NULL) ORDER BY x.detected_at,x.id),'[]'::jsonb) FROM ch x WHERE x.company_id=l.company_id))
    ORDER BY l.business_unit_name NULLS LAST,l.company_name,l.company_id),'[]'::jsonb)
   FROM listed l LEFT JOIN u ON u.company_id=l.company_id LEFT JOIN public.business_unit nbu ON nbu.id=l.next_business_unit_id AND nbu.tenant_id=t),
  'notListed',(SELECT coalesce(jsonb_agg(jsonb_build_object('companyId',z.company_id,'company',z.company_name,'reason',z.left_out,'since',z.since) ORDER BY z.company_name,z.company_id),'[]'::jsonb)
   FROM (SELECT l.company_id,l.company_name,l.left_out,coalesce((SELECT max(x.effective_on) FROM public.reward_org_change x WHERE x.tenant_id=t AND x.year=chosen_year AND x.company_id=l.company_id AND x.kind='not_listed'),
     timezone('Asia/Kuala_Lumpur',l.archived_at)::date) AS since FROM list l WHERE l.left_out IS NOT NULL ORDER BY l.company_name,l.company_id LIMIT 200) z),
  'changes',jsonb_build_object(
   'since',(SELECT min(x.detected_at) FROM ch x WHERE x.reviewed_at IS NULL),
   'total',(SELECT count(*) FROM ch x WHERE x.reviewed_at IS NULL),
   'counts',(SELECT coalesce(jsonb_object_agg(g.kind,g.n),'{}'::jsonb) FROM (SELECT x.kind,count(*) AS n FROM ch x WHERE x.reviewed_at IS NULL GROUP BY x.kind) g),
   'pending',(SELECT count(*) FROM ch x WHERE x.unit_follow='after_release' AND x.decision IS NULL),
   'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',z.id,'companyId',z.company_id,'company',z.company_name,'kind',z.kind,'before',z.before,'after',z.after,
     'effectiveOn',z.effective_on,'detectedAt',z.detected_at,'source',z.source,'unitFollow',z.unit_follow,'reviewed',z.reviewed_at IS NOT NULL,'pending',z.unit_follow='after_release' AND z.decision IS NULL)
     ORDER BY z.detected_at,z.id),'[]'::jsonb) FROM (SELECT x.* FROM ch x ORDER BY x.detected_at,x.id LIMIT 200) z)),
  'senior',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',x.employment_id,'name',x.name,'grade',x.grade,'company',x.company) ORDER BY x.name,x.employment_id),'[]'::jsonb)
   FROM (SELECT * FROM senior ORDER BY name,employment_id LIMIT 200) x),
  'facts',app.reward_org_readiness_facts(chosen,p_today)) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
-- Naming a seat: 8120 body with the marked change.
CREATE OR REPLACE FUNCTION app.reward_org_seat_set(p_cycle uuid,p_seat text,p_scope uuid,p_employment uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); before_id uuid; before_name text; after_name text; label text; companies uuid[]; changed integer:=0;
 units uuid[]; held uuid[]; lost uuid; cycle_year integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF p_seat IS NULL OR p_seat NOT IN('bu','bg','pbp') OR p_scope IS NULL OR p_today IS NULL THEN RAISE EXCEPTION 'invalid-seat' USING ERRCODE='22023'; END IF;
 SELECT c.year INTO cycle_year FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 -- 3ce28eef: the year's cycle only, and any company on the year's list (or every listed company of the Business Unit),
 -- with or without a review.
 IF p_cycle IS DISTINCT FROM app.reward_year_cycle_of(cycle_year) THEN RAISE EXCEPTION 'invalid-seat' USING ERRCODE='22023'; END IF;
 SELECT array_agg(DISTINCT l.company_id ORDER BY l.company_id) INTO companies FROM app.reward_year_companies(cycle_year,app.reward_review_plan_day(cycle_year,NULL)) l
  WHERE l.left_out IS NULL AND CASE WHEN p_seat='bg' THEN l.business_unit_id=p_scope ELSE l.company_id=p_scope END;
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
-- 8. The organisation sync, run by the Review Plans company tick (kernel background lane rewardPlans, outside any web
--    request) after an organisation event. For each open reward year of the tenant: one set-based comparison of the
--    year's list with its baseline (at most p_limit companies per call; the outbox item stays until a call finds
--    fewer), one reward_org_change row per change (new, moved, renamed, bu_renamed, not_listed), the baseline updated,
--    Draft reviews of moved companies moved to the new Business Unit with their BU CEO access re-projected, reviews past
--    Draft marked "after_release" (any older undecided one for the same review superseded), and, when anything changed,
--    one system Activity row (area preparation, action org-changes) and one rewards-config.changed notice for the
--    batch. A year seen for the first time records its baseline silently. Owner only (physical maintenance).
CREATE FUNCTION app.reward_org_sync(p_tenant uuid,p_event uuid,p_limit integer DEFAULT 100) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app SET jit=off AS $$
DECLARE y record; cyc uuid; cyc_name text; day date; src text; n integer; total integer:=0; found_rows jsonb; moves jsonb; change_id uuid; label text; reason text; counts text;
BEGIN
 IF NOT app.acting_as_owner() THEN RAISE EXCEPTION 'Physical maintenance owner required' USING ERRCODE='42501'; END IF;
 IF p_tenant IS NULL OR p_tenant IS DISTINCT FROM app.current_tenant_id() OR coalesce(p_limit,0)<1 THEN RETURN 0; END IF;
 SELECT CASE WHEN e.event_type LIKE 'company.%' THEN 'company' WHEN e.event_type LIKE 'business-unit.%' OR e.event_type LIKE 'system-label%' THEN 'system_labels' ELSE 'group_structure' END
  INTO src FROM public.domain_event e WHERE e.tenant_id=p_tenant AND e.id=p_event;
 src:=coalesce(src,'group_structure');
 FOR y IN SELECT p.year,p.created_by FROM public.reward_plan_year p WHERE p.tenant_id=p_tenant AND p.is_open ORDER BY p.year LOOP
  cyc:=app.reward_year_cycle_ensure(y.year,y.created_by,'Rewards '||y.year);
  day:=app.reward_review_plan_day(y.year,NULL);
  IF NOT EXISTS(SELECT 1 FROM public.reward_org_seen s WHERE s.tenant_id=p_tenant AND s.year=y.year) THEN PERFORM app.reward_org_seen_seed(y.year); CONTINUE; END IF;
  WITH cur AS MATERIALIZED (SELECT * FROM app.reward_year_companies(y.year,day)),
  d AS MATERIALIZED (
   SELECT c.*,s.company_id IS NOT NULL AS was_seen,s.company_name AS old_name,s.business_unit_id AS old_unit,s.business_unit_name AS old_unit_name,
    s.structure_business_unit_id AS old_structure,s.structure_business_unit_name AS old_structure_name,s.left_out AS old_left_out
   FROM cur c LEFT JOIN public.reward_org_seen s ON s.tenant_id=p_tenant AND s.year=y.year AND s.company_id=c.company_id
   WHERE s.company_id IS NULL OR s.company_name IS DISTINCT FROM c.company_name OR s.left_out IS DISTINCT FROM c.left_out
    OR s.business_unit_id IS DISTINCT FROM c.business_unit_id OR s.business_unit_name IS DISTINCT FROM c.business_unit_name
    OR s.structure_business_unit_id IS DISTINCT FROM c.structure_business_unit_id OR s.structure_business_unit_name IS DISTINCT FROM c.structure_business_unit_name
   ORDER BY c.company_id LIMIT p_limit),
  k AS MATERIALIZED (
   SELECT d.company_id,d.company_name,d.unit_id,d.unit_status,d.structure_business_unit_id,d.structure_effective_on,d.left_out,d.archived_at,v.kind,v.before,v.after
   FROM d CROSS JOIN LATERAL (VALUES
    ('new',CASE WHEN d.was_seen THEN jsonb_build_object('leftOut',d.old_left_out) END,
     jsonb_build_object('company',d.company_name,'businessUnitId',d.business_unit_id,'businessUnit',d.business_unit_name),
     d.left_out IS NULL AND (NOT d.was_seen OR d.old_left_out IS NOT NULL)),
    ('not_listed',jsonb_build_object('company',d.old_name,'businessUnitId',d.old_unit,'businessUnit',d.old_unit_name),
     jsonb_build_object('company',d.company_name,'reason',d.left_out),
     d.was_seen AND d.old_left_out IS NULL AND d.left_out IS NOT NULL),
    -- A move: the structure's Business Unit differs from the one last seen (the structure's, else, before the company
    -- was first placed in the Group structure, the Business Unit the list showed).
    ('moved',jsonb_build_object('company',d.company_name,'businessUnitId',coalesce(d.old_structure,d.old_unit),'businessUnit',CASE WHEN d.old_structure IS NOT NULL THEN d.old_structure_name ELSE d.old_unit_name END),
     jsonb_build_object('company',d.company_name,'businessUnitId',d.structure_business_unit_id,'businessUnit',d.structure_business_unit_name),
     d.was_seen AND d.old_left_out IS NULL AND d.left_out IS NULL AND d.structure_business_unit_id IS NOT NULL AND d.structure_business_unit_id IS DISTINCT FROM coalesce(d.old_structure,d.old_unit)),
    ('renamed',jsonb_build_object('company',d.old_name),jsonb_build_object('company',d.company_name),
     d.was_seen AND d.left_out IS NULL AND d.old_name IS DISTINCT FROM d.company_name),
    ('bu_renamed',jsonb_build_object('company',d.company_name,'businessUnit',d.old_unit_name),jsonb_build_object('company',d.company_name,'businessUnitId',d.business_unit_id,'businessUnit',d.business_unit_name),
     d.was_seen AND d.old_left_out IS NULL AND d.left_out IS NULL AND d.old_unit=d.business_unit_id AND d.old_unit_name IS DISTINCT FROM d.business_unit_name)
   ) v(kind,before,after,hit) WHERE v.hit),
  ins AS (
   INSERT INTO public.reward_org_change(tenant_id,year,cycle_id,company_id,kind,before,after,effective_on,source,source_event_id,unit_id,unit_follow)
   SELECT p_tenant,y.year,cyc,k.company_id,k.kind,k.before,k.after,
    CASE WHEN k.kind='moved' THEN coalesce(k.structure_effective_on,day) WHEN k.kind='not_listed' AND k.left_out='archived' AND k.archived_at IS NOT NULL THEN timezone('Asia/Kuala_Lumpur',k.archived_at)::date ELSE day END,
    CASE WHEN k.kind='moved' THEN 'group_structure' WHEN k.kind='bu_renamed' THEN 'system_labels' ELSE src END,p_event,
    CASE WHEN k.kind='moved' THEN k.unit_id END,
    CASE WHEN k.kind<>'moved' OR k.unit_id IS NULL THEN NULL
     WHEN k.unit_status='draft' THEN CASE WHEN app.company_org_bu_usable(k.structure_business_unit_id,k.company_id) THEN 'moved' ELSE 'blocked' END
     WHEN k.unit_status IN('bg','gr','ctro','ec') THEN 'after_release' END
   FROM k ORDER BY k.company_id,k.kind
   RETURNING id,company_id,kind,before,after,unit_id,unit_follow
  ),
  seen AS (
   INSERT INTO public.reward_org_seen(tenant_id,year,company_id,company_name,business_unit_id,business_unit_name,structure_business_unit_id,structure_business_unit_name,left_out,seen_at)
   SELECT p_tenant,y.year,d.company_id,d.company_name,d.business_unit_id,d.business_unit_name,d.structure_business_unit_id,d.structure_business_unit_name,d.left_out,now() FROM d
   ON CONFLICT(tenant_id,year,company_id) DO UPDATE SET company_name=excluded.company_name,business_unit_id=excluded.business_unit_id,business_unit_name=excluded.business_unit_name,
    structure_business_unit_id=excluded.structure_business_unit_id,structure_business_unit_name=excluded.structure_business_unit_name,left_out=excluded.left_out,seen_at=excluded.seen_at
   RETURNING 1
  )
  SELECT (SELECT count(*)::integer FROM d),(SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.company_id,i.kind),'[]'::jsonb) FROM ins i) INTO n,found_rows;
  total:=total+coalesce(n,0);
  IF jsonb_array_length(found_rows)=0 THEN CONTINUE; END IF;
  UPDATE public.reward_org_change o SET decision='superseded',decided_at=now()
  FROM jsonb_array_elements(found_rows) r WHERE o.tenant_id=p_tenant AND r->>'unit_follow'='after_release' AND o.unit_id=(r->>'unit_id')::uuid
   AND o.unit_follow='after_release' AND o.decision IS NULL AND o.id<>(r->>'id')::uuid;
  SELECT jsonb_agg(jsonb_build_object('unitId',r->>'unit_id','businessUnitId',r->'after'->>'businessUnitId')) INTO moves
  FROM jsonb_array_elements(found_rows) r WHERE r->>'unit_follow'='moved';
  PERFORM app.reward_org_move_units(moves);
  SELECT c.name INTO cyc_name FROM public.reward_cycle c WHERE c.tenant_id=p_tenant AND c.id=cyc;
  label:='Organisation & route · '||coalesce(cyc_name,'Rewards '||y.year);
  SELECT string_agg(g.n||' '||replace(g.kind,'_',' '),', ' ORDER BY g.kind) INTO counts FROM (SELECT r->>'kind' AS kind,count(*) AS n FROM jsonb_array_elements(found_rows) r GROUP BY r->>'kind') g;
  reason:=left('Organisation structure changed ('||CASE src WHEN 'company' THEN 'company records' WHEN 'system_labels' THEN 'System Labels' ELSE 'Group structure' END||'): '||counts,4000);
  INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,reason,high_impact,changed_count,summary)
  SELECT p_tenant,'preparation','org-changes',cyc,label,
   ARRAY(SELECT DISTINCT (r->>'company_id')::uuid FROM jsonb_array_elements(found_rows) r ORDER BY 1),y.year::text,'system',reason,false,jsonb_array_length(found_rows),
   jsonb_build_object('area','preparation','itemLabel',label,'changedCount',jsonb_array_length(found_rows),'affected','[]'::jsonb,'highImpact','[]'::jsonb,'year',y.year,'sourceEventId',p_event,
    'lines',(SELECT jsonb_agg(jsonb_build_object('key',(r->>'kind')||':'||(r->>'company_id'),
     'label',coalesce(r->'after'->>'company',r->'before'->>'company','')||' · '||CASE r->>'kind' WHEN 'new' THEN 'New company' WHEN 'moved' THEN 'Moved' WHEN 'renamed' THEN 'Renamed'
       WHEN 'bu_renamed' THEN 'Business Unit renamed' ELSE 'Not listed' END,
     'before',CASE r->>'kind' WHEN 'renamed' THEN r->'before'->>'company' WHEN 'new' THEN CASE WHEN r->'before'->>'leftOut' IS NOT NULL THEN 'Not listed ('||(r->'before'->>'leftOut')||')' END ELSE r->'before'->>'businessUnit' END,
     'after',CASE r->>'kind' WHEN 'renamed' THEN r->'after'->>'company' WHEN 'not_listed' THEN 'Not listed ('||(r->'after'->>'reason')||')'
       ELSE coalesce(r->'after'->>'businessUnit','')||CASE r->>'unit_follow' WHEN 'moved' THEN ' · Draft review moved' WHEN 'after_release' THEN ' · review past Draft waits for Group Rewards' WHEN 'blocked' THEN ' · review not moved (Business Unit not assigned to the company)' ELSE '' END END)
     ORDER BY r->>'company_id',r->>'kind') FROM jsonb_array_elements(found_rows) r))
  RETURNING id INTO change_id;
  INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
  VALUES(p_tenant,'rewards-config',change_id,'rewards-config.changed','system',NULL,jsonb_build_object('area','preparation','action','org-changes','itemLabel',label,
   'changedCount',jsonb_array_length(found_rows),'actorName',NULL,'reason',left(reason,300),'highImpact',false,'year',y.year));
 END LOOP;
 RETURN total;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_sync(uuid,uuid,integer) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The outbox also takes company renames, archiving and restoring (core/admin.ts) and Business Unit label changes
-- (System Labels). 6100 body with the marked change.
CREATE OR REPLACE FUNCTION app.reward_review_plan_company_enqueue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.event_type IN('company.created','company.registration-classification.changed','reward.company-classified','organisation-tag-run.published',
  -- 3ce28eef
  'company.updated','company.archived','company.unarchived','business-unit.created','business-unit.updated','business-unit.archived','business-unit.unarchived','system-label-import.applied') THEN
  INSERT INTO app.reward_review_plan_company_outbox(event_id,tenant_id,not_before)VALUES(NEW.id,NEW.tenant_id,CASE WHEN NEW.event_type='organisation-tag-run.published' THEN greatest(now(),(NEW.payload->>'effectiveOn')::date::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur') ELSE now() END) ON CONFLICT DO NOTHING;
 END IF;RETURN NEW;
END $$;
--> statement-breakpoint
-- The Review Plans company tick: 6100 body with the marked change.
CREATE OR REPLACE FUNCTION app.reward_review_plan_company_tick() RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog,public,app AS $$
DECLARE item app.reward_review_plan_company_outbox%ROWTYPE;n integer;m integer;source_mapping jsonb;activated boolean;
BEGIN
 IF NOT app.acting_as_owner() THEN RAISE EXCEPTION 'Physical maintenance owner required' USING ERRCODE='42501';END IF;
 SELECT * INTO item FROM app.reward_review_plan_company_outbox WHERE not_before<=now() ORDER BY not_before,created_at,event_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF item.event_id IS NULL THEN RETURN 0;END IF;
 PERFORM set_config('app.tenant_id',item.tenant_id::text,true);PERFORM set_config('app.user_id','',true);PERFORM set_config('jit','off',true);
 IF NOT pg_try_advisory_xact_lock(hashtextextended('access-configuration:'||item.tenant_id::text,0)) THEN RETURN 0;END IF;
 SELECT app.company_org_mapping_at(timezone('Asia/Kuala_Lumpur',now())::date),EXISTS(SELECT 1 FROM company_organisation_run WHERE tenant_id=item.tenant_id AND state='published' AND kind<>'retag' AND effective_on<=timezone('Asia/Kuala_Lumpur',now())::date) INTO source_mapping,activated;
 WITH eligible AS MATERIALIZED(
 SELECT c.id,c.legal_name FROM company c LEFT JOIN company_registration_classification r ON r.tenant_id=c.tenant_id AND r.company_id=c.id LEFT JOIN reward_company_classification x ON x.tenant_id=c.tenant_id AND x.company_id=c.id
 WHERE c.tenant_id=item.tenant_id AND c.archived_at IS NULL AND c.currency='MYR' AND coalesce(r.entity_kind,'legal_entity')='legal_entity' AND NOT coalesce(r.is_test_entity,false) AND coalesce(x.disposition,'visible')='visible'
 AND app.company_org_resolve(c.id,source_mapping,activated)->>'status'='ready'
 ),inserted AS(
 INSERT INTO reward_plan_year_company(tenant_id,year,company_id,plan_type,reason)
 SELECT y.tenant_id,y.year,c.id,coalesce(exclusion.award_type,'standard'),coalesce(exclusion.reason,'') FROM reward_plan_year y CROSS JOIN eligible c LEFT JOIN reward_company_exclusion exclusion ON exclusion.tenant_id=y.tenant_id AND exclusion.year=y.year AND exclusion.company_id=c.id AND exclusion.ended_at IS NULL
 WHERE y.tenant_id=item.tenant_id AND y.is_open AND NOT EXISTS(SELECT 1 FROM reward_plan_year_company p WHERE p.tenant_id=y.tenant_id AND p.year=y.year AND p.company_id=c.id)
 ORDER BY y.year,c.id LIMIT 100 ON CONFLICT DO NOTHING RETURNING tenant_id,year,company_id
 ),events AS(
 INSERT INTO domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload)
 SELECT i.tenant_id,'reward-plan',i.company_id,'reward-plan.company-added','system',jsonb_build_object('companyId',i.company_id,'company',c.legal_name,'year',i.year,'sourceEventId',item.event_id)
 FROM inserted i JOIN eligible c ON c.id=i.company_id RETURNING id
 )SELECT count(*)::integer INTO n FROM events;
 -- 3ce28eef: then the organisation sync for the same event (at most 100 companies per call; the item stays until both
 -- steps are done).
 m:=app.reward_org_sync(item.tenant_id,item.event_id,100);
 IF n<100 AND m<100 THEN DELETE FROM app.reward_review_plan_company_outbox WHERE event_id=item.event_id;END IF;
 RETURN n+m;
END $$;
--> statement-breakpoint
-- 9. Group Rewards commands (app.reward_org_edit_allowed, re-checked here; never while viewing as someone else). The
--    Activity row is written by the caller in the same transaction (packs/rewards/organisation.ts,
--    recordRewardConfigChangeTx) from what these return.
-- Mark changes reviewed for the whole team (all of the year's unreviewed changes, or the ones named; at most 500).
CREATE FUNCTION app.reward_org_changes_reviewed(p_year integer,p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); result jsonb;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 OR cardinality(coalesce(p_ids,'{}'))>500 THEN RAISE EXCEPTION 'invalid-change' USING ERRCODE='22023'; END IF;
 WITH done AS (
  UPDATE public.reward_org_change x SET reviewed_at=now(),reviewed_by=actor
  WHERE x.id IN (SELECT o.id FROM public.reward_org_change o WHERE o.tenant_id=t AND o.year=p_year AND o.reviewed_at IS NULL AND (p_ids IS NULL OR o.id=ANY(p_ids))
   ORDER BY o.detected_at,o.id LIMIT 500 FOR UPDATE)
  RETURNING x.id,x.company_id,x.kind,x.cycle_id
 ) SELECT jsonb_build_object('count',count(*),'cycleId',(array_agg(d.cycle_id) FILTER (WHERE d.cycle_id IS NOT NULL))[1],
   'companies',coalesce(jsonb_agg(DISTINCT d.company_id),'[]'::jsonb),'kinds',coalesce(jsonb_agg(d.kind),'[]'::jsonb)) INTO result FROM done d;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_changes_reviewed(integer,uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_org_changes_reviewed(integer,uuid[]) TO ai_hr_app;
--> statement-breakpoint
-- Decide a change for a review past Draft: Apply moves the review to the new Business Unit (only while it is still open
-- and the Business Unit is usable for the company), Keep leaves it; either needs a reason of 10 to 2000 characters. A
-- decided, superseded or unknown change is refused ('changed').
CREATE FUNCTION app.reward_org_change_decide(p_change uuid,p_decision text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); x public.reward_org_change; u public.reward_unit; target uuid; moved integer:=0;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_org_edit_allowed(),false) THEN RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501'; END IF;
 IF p_decision IS NULL OR p_decision NOT IN('apply','keep') THEN RAISE EXCEPTION 'invalid-decision' USING ERRCODE='22023'; END IF;
 IF char_length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'invalid-reason' USING ERRCODE='22023'; END IF;
 SELECT * INTO x FROM public.reward_org_change WHERE tenant_id=t AND id=p_change FOR UPDATE;
 IF x.id IS NULL OR x.unit_follow IS DISTINCT FROM 'after_release' THEN RAISE EXCEPTION 'invalid-change' USING ERRCODE='22023'; END IF;
 IF x.decision IS NOT NULL THEN RAISE EXCEPTION 'changed' USING ERRCODE='55000'; END IF;
 SELECT * INTO u FROM public.reward_unit WHERE tenant_id=t AND id=x.unit_id FOR UPDATE;
 target:=nullif(x.after->>'businessUnitId','')::uuid;
 IF p_decision='apply' THEN
  IF u.id IS NULL OR u.deleted_at IS NOT NULL OR u.status NOT IN('bg','gr','ctro','ec') OR target IS NULL OR NOT coalesce(app.company_org_bu_usable(target,u.company_id),false) THEN
   RAISE EXCEPTION 'unit-unavailable' USING ERRCODE='22023'; END IF;
  moved:=app.reward_org_move_units(jsonb_build_array(jsonb_build_object('unitId',u.id,'businessUnitId',target)));
 END IF;
 UPDATE public.reward_org_change SET decision=p_decision,decision_reason=btrim(p_reason),decided_by=actor,decided_at=now(),
  reviewed_at=coalesce(reviewed_at,now()),reviewed_by=coalesce(reviewed_by,actor) WHERE tenant_id=t AND id=x.id;
 RETURN jsonb_build_object('changeId',x.id,'unitId',x.unit_id,'cycleId',coalesce(u.cycle_id,x.cycle_id),'companyId',x.company_id,'company',coalesce(x.after->>'company',x.before->>'company'),
  'before',x.before->>'businessUnit','after',x.after->>'businessUnit','decision',p_decision,'moved',moved>0,'stage',u.status,'year',x.year);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_change_decide(uuid,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_org_change_decide(uuid,text,text) TO ai_hr_app;
--> statement-breakpoint
-- 10. Notices. One rewards-config.changed notice per sync batch reaches the same holders as a person's configuration
--     change (Group Rewards, CTRO and HR Admin whole-group grants, set-up grants, review seats, HR Admin roles). 8070
--     body with the marked change: the system rows of the organisation sync are included.
CREATE OR REPLACE FUNCTION app.reward_config_change_recipients(wanted_change uuid) RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH change AS (
  -- 3ce28eef: or the organisation sync's system row.
  SELECT c.* FROM public.reward_config_change c WHERE c.id=wanted_change AND c.tenant_id=app.current_tenant_id()
   AND (c.actor_kind='user' OR (c.actor_kind='system' AND c.area='preparation' AND c.action='org-changes'))
 ), holder AS (
  -- 44c00a5d: also the Rewards-only whole-group HR Admin grant.
  SELECT g.user_id FROM public.reward_group_role_grant g JOIN change c ON c.tenant_id=g.tenant_id
   WHERE g.active AND g.role IN('gr','ctro','hr_admin') AND app.reward_group_person_eligible(g.user_id)
  UNION
  SELECT s.user_id FROM public.reward_setup_grant s JOIN change c ON c.tenant_id=s.tenant_id
   WHERE s.active AND s.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (s.valid_to IS NULL OR s.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)
    AND (s.company_id IS NULL OR s.company_id=ANY(c.company_ids))
  UNION
  SELECT m.user_id FROM public.reward_member m JOIN public.reward_unit u ON u.id=m.unit_id AND u.tenant_id=m.tenant_id AND u.deleted_at IS NULL
   JOIN change c ON c.tenant_id=m.tenant_id AND u.company_id=ANY(c.company_ids)
   WHERE m.role IN('gr','ctro') AND m.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (m.valid_to IS NULL OR m.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)
  UNION
  SELECT r.app_user_id FROM public.role_assignment r JOIN change c ON c.tenant_id=r.tenant_id
   WHERE r.role::text='hr_admin' AND (r.company_id IS NULL OR r.company_id=ANY(c.company_ids)
    OR EXISTS(SELECT 1 FROM unnest(c.company_ids) x WHERE app.is_company_descendant(x,r.company_id)))
 )
 SELECT DISTINCT e.id FROM holder h
  JOIN change c ON true
  JOIN public.app_user a ON a.id=h.user_id AND a.tenant_id=c.tenant_id
  JOIN public.employment e ON e.person_id=a.person_id AND e.tenant_id=a.tenant_id
 WHERE a.archived_at IS NULL AND a.person_id IS NOT NULL AND a.person_id IS DISTINCT FROM c.actor_person_id AND a.id IS DISTINCT FROM c.actor_id
  AND e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND e.terminated_on IS NULL
  AND app.is_admin() AND (app.current_user_id() IS NULL OR app.is_group_admin());
$$;
--> statement-breakpoint
-- 11. Bringing a year's older per-company cycles into the year's cycle (the data step; dry run unless p_apply). Keeps
--     the year's cycle (its row, else the earliest with a live annual review) and, for every other cycle of the year
--     that holds an annual review, moves its live reviews, company route dates, named seats, scope grants and
--     organisation changes into it. Refuses, listing each conflict instead of choosing, when another cycle: was opened
--     (Cycle readiness), has sign-offs, has saved settings that differ, names a different BU CEO, Company CEO or PBP for
--     the same scope, has different route dates for the same company, or has rows in any other table that references
--     reward_cycle. Owner only; the caller sets the tenant (scripts/rewards-year-cycle-merge.ts).
CREATE FUNCTION app.reward_year_cycle_merge(p_year integer,p_apply boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); keep uuid; others uuid[]; refusals jsonb:='[]'::jsonb; fk record; n bigint; moved jsonb; actor uuid; units integer:=0; change_id uuid;
BEGIN
 IF NOT app.acting_as_owner() THEN RAISE EXCEPTION 'Physical maintenance owner required' USING ERRCODE='42501'; END IF;
 IF t IS NULL OR p_year IS NULL THEN RAISE EXCEPTION 'Tenant and year required' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':plans',2203));
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':reward-year-cycle:'||p_year::text,2203));
 keep:=app.reward_year_cycle_of(p_year);
 IF keep IS NULL THEN RETURN jsonb_build_object('year',p_year,'keep',NULL,'others','[]'::jsonb,'refusals','[]'::jsonb,'applied',false); END IF;
 others:=ARRAY(SELECT c.id FROM public.reward_cycle c WHERE c.tenant_id=t AND c.year=p_year AND c.id<>keep
  AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL) ORDER BY c.created_at,c.id);
 IF cardinality(others)=0 THEN
  IF p_apply THEN PERFORM app.reward_year_cycle_ensure(p_year,NULL,NULL); END IF;
  RETURN jsonb_build_object('year',p_year,'keep',keep,'others','[]'::jsonb,'refusals','[]'::jsonb,'applied',p_apply);
 END IF;
 SELECT refusals||coalesce(jsonb_agg(jsonb_build_object('cycleId',c.id,'reason','opened','detail',c.opened_at)),'[]'::jsonb) INTO refusals
  FROM public.reward_cycle c WHERE c.tenant_id=t AND (c.id=ANY(others) OR c.id=keep) AND c.opened_at IS NOT NULL;
 SELECT refusals||coalesce(jsonb_agg(jsonb_build_object('cycleId',s.cycle_id,'reason','signoff','detail',s.item_code)),'[]'::jsonb) INTO refusals
  FROM public.reward_cycle_readiness_signoff s WHERE s.tenant_id=t AND s.cycle_id=ANY(others);
 SELECT refusals||coalesce(jsonb_agg(jsonb_build_object('cycleId',s.cycle_id,'reason','settings')),'[]'::jsonb) INTO refusals
  FROM public.reward_cycle_setting s LEFT JOIN public.reward_cycle_setting k ON k.tenant_id=t AND k.cycle_id=keep
  WHERE s.tenant_id=t AND s.cycle_id=ANY(others) AND s.settings IS DISTINCT FROM k.settings;
 SELECT refusals||coalesce(jsonb_agg(jsonb_build_object('cycleId',s.cycle_id,'reason',CASE s.seat WHEN 'bg' THEN 'bg-seat' ELSE 'company-seat' END,'detail',s.scope_id)),'[]'::jsonb) INTO refusals
  FROM public.reward_org_seat s WHERE s.tenant_id=t AND s.cycle_id=ANY(others) AND EXISTS(SELECT 1 FROM public.reward_org_seat o WHERE o.tenant_id=t AND o.seat=s.seat AND o.scope_id=s.scope_id
   AND (o.cycle_id=keep OR (o.cycle_id=ANY(others) AND o.cycle_id<>s.cycle_id)) AND o.employment_id<>s.employment_id);
 SELECT refusals||coalesce(jsonb_agg(jsonb_build_object('cycleId',k.cycle_id,'reason','calendar','detail',k.company_id)),'[]'::jsonb) INTO refusals
  FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=ANY(others) AND EXISTS(SELECT 1 FROM public.reward_calendar o WHERE o.tenant_id=t AND o.company_id=k.company_id
   AND (o.cycle_id=keep OR (o.cycle_id=ANY(others) AND o.cycle_id<>k.cycle_id))
   AND (o.bu_due,o.returned_due,o.bg_due,o.gr_due,o.ctro_due,o.ec_due,o.payroll_due,o.case_due) IS DISTINCT FROM (k.bu_due,k.returned_due,k.bg_due,k.gr_due,k.ctro_due,k.ec_due,k.payroll_due,k.case_due));
 -- Any other table that references reward_cycle and holds rows of a cycle to be emptied: refuse rather than strand them.
 FOR fk IN SELECT con.conrelid::regclass AS tbl,a.attname AS col FROM pg_catalog.pg_constraint con
  JOIN pg_catalog.pg_attribute a ON a.attrelid=con.conrelid AND a.attnum=con.conkey[array_position(con.confkey,(SELECT x.attnum FROM pg_catalog.pg_attribute x WHERE x.attrelid='public.reward_cycle'::regclass AND x.attname='id'))]
  WHERE con.contype='f' AND con.confrelid='public.reward_cycle'::regclass AND con.conrelid NOT IN('public.reward_unit'::regclass,'public.reward_calendar'::regclass,'public.reward_org_seat'::regclass,
   'public.reward_scope_grant'::regclass,'public.reward_cycle_setting'::regclass,'public.reward_setup_cycle'::regclass,'public.reward_year_cycle'::regclass,'public.reward_org_change'::regclass,
   'public.reward_cycle_readiness_signoff'::regclass)
  ORDER BY 1,2 LOOP
  EXECUTE format('SELECT count(*) FROM %s WHERE %I=ANY($1)',fk.tbl,fk.col) INTO n USING others;
  IF n>0 THEN refusals:=refusals||jsonb_build_array(jsonb_build_object('reason','referenced','detail',fk.tbl::text,'rows',n)); END IF;
 END LOOP;
 IF jsonb_array_length(refusals)>0 OR NOT coalesce(p_apply,false) THEN
  RETURN jsonb_build_object('year',p_year,'keep',keep,'others',to_jsonb(others),'refusals',refusals,'applied',false,
   'units',(SELECT count(*) FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=ANY(others) AND u.deleted_at IS NULL));
 END IF;
 PERFORM set_config('app.reward_org_moving',txid_current()::text,true);
 -- The guard admits the owner of app.reward_org_move_units (this function's owner) changing only the cycle.
 UPDATE public.reward_unit u SET cycle_id=keep,updated_at=now() WHERE u.tenant_id=t AND u.cycle_id=ANY(others) AND u.deleted_at IS NULL;
 GET DIAGNOSTICS units=ROW_COUNT;
 PERFORM set_config('app.reward_org_moving','',true);
 DELETE FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=ANY(others) AND EXISTS(SELECT 1 FROM public.reward_calendar o WHERE o.tenant_id=t AND o.cycle_id=keep AND o.company_id=k.company_id);
 UPDATE public.reward_calendar k SET cycle_id=keep WHERE k.tenant_id=t AND k.cycle_id=ANY(others)
  AND k.id=(SELECT o.id FROM public.reward_calendar o WHERE o.tenant_id=t AND o.cycle_id=ANY(others) AND o.company_id=k.company_id ORDER BY o.updated_at DESC,o.id LIMIT 1);
 DELETE FROM public.reward_calendar k WHERE k.tenant_id=t AND k.cycle_id=ANY(others);
 INSERT INTO public.reward_org_seat(tenant_id,cycle_id,seat,scope_id,employment_id,updated_by,updated_at)
  SELECT DISTINCT ON(s.seat,s.scope_id) t,keep,s.seat,s.scope_id,s.employment_id,s.updated_by,s.updated_at FROM public.reward_org_seat s WHERE s.tenant_id=t AND s.cycle_id=ANY(others)
  ORDER BY s.seat,s.scope_id,s.updated_at DESC ON CONFLICT(tenant_id,cycle_id,seat,scope_id) DO NOTHING;
 DELETE FROM public.reward_org_seat s WHERE s.tenant_id=t AND s.cycle_id=ANY(others);
 UPDATE public.reward_scope_grant g SET cycle_id=keep WHERE g.tenant_id=t AND g.cycle_id=ANY(others);
 DELETE FROM public.reward_cycle_setting s WHERE s.tenant_id=t AND s.cycle_id=ANY(others);
 UPDATE public.reward_org_change x SET cycle_id=keep WHERE x.tenant_id=t AND x.cycle_id=ANY(others);
 SELECT y.created_by INTO actor FROM public.reward_plan_year y WHERE y.tenant_id=t AND y.year=p_year;
 PERFORM app.reward_year_cycle_ensure(p_year,actor,NULL);
 PERFORM app.reward_access_project(t,keep,NULL);
 INSERT INTO public.reward_config_change(tenant_id,area,action,item_id,item_label,company_ids,version_ref,actor_kind,reason,high_impact,changed_count,summary)
 VALUES(t,'preparation','cycles-merged',keep,left('Organisation & route · '||(SELECT c.name FROM public.reward_cycle c WHERE c.tenant_id=t AND c.id=keep),300),'{}',p_year::text,'system',
  'Board 3ce28eef: the reward year''s reviews were brought into one cycle (data step, dry run checked first).',false,units,
  jsonb_build_object('area','preparation','itemLabel','Organisation & route','changedCount',units,'affected','[]'::jsonb,'highImpact','[]'::jsonb,'year',p_year,
   'lines',jsonb_build_array(jsonb_build_object('key','cycle','label','Reviews moved into the year''s cycle','before',cardinality(others)+1||' cycles','after','1 cycle'))))
 RETURNING id INTO change_id;
 RETURN jsonb_build_object('year',p_year,'keep',keep,'others',to_jsonb(others),'refusals','[]'::jsonb,'applied',true,'units',units,'changeId',change_id);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_year_cycle_merge(integer,boolean) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Company deletion (core/admin.ts, core/company-refs.ts 'config'): the list last seen and the detected changes of a
-- company are removed with it. Only an unused company is ever deleted (a company with a review is refused first by its
-- reward_unit rows, so no decided change is lost); the application cannot DELETE these tables, so it calls this
-- definer, which re-checks the company's administrator (the 5867 recruitment pattern) and returns the rows removed.
CREATE FUNCTION app.reward_org_delete_company(p_company uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE removed integer:=0; n integer;
BEGIN
 IF p_company IS NULL OR app.current_tenant_id() IS NULL OR NOT app.is_admin_for(p_company) THEN
  RAISE EXCEPTION 'Deleting a company''s Rewards organisation records needs its administrator' USING ERRCODE='42501';
 END IF;
 DELETE FROM public.reward_org_change WHERE tenant_id=app.current_tenant_id() AND company_id=p_company;
 GET DIAGNOSTICS n=ROW_COUNT; removed:=removed+n;
 DELETE FROM public.reward_org_seen WHERE tenant_id=app.current_tenant_id() AND company_id=p_company;
 GET DIAGNOSTICS n=ROW_COUNT; removed:=removed+n;
 RETURN removed;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_org_delete_company(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_org_delete_company(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 12. Backfill: for every open reward year, record its cycle (the existing one when the year already has reviews,
--     else a new "Rewards YYYY" cycle by the year's creator) and the list's baseline. No review is moved.
DO $$
DECLARE y record;
BEGIN
 FOR y IN SELECT p.tenant_id,p.year,p.created_by FROM public.reward_plan_year p WHERE p.is_open ORDER BY p.tenant_id,p.year LOOP
  PERFORM set_config('app.tenant_id',y.tenant_id::text,true);
  PERFORM app.reward_year_cycle_ensure(y.year,y.created_by,'Rewards '||y.year);
  PERFORM app.reward_org_seen_seed(y.year);
 END LOOP;
 PERFORM set_config('app.tenant_id','',true);
END $$;
