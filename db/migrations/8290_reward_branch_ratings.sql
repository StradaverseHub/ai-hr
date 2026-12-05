-- Boards 36a2e10b (Branch performance rating table) and a40dcebd (YER Branch and bonus segment in Data Centre), built
-- and released together, owner-approved plans of 4 December 2026. docs/adr/2026-11-30-reward-desk-data-centre-matrices.md
-- (amended 5 December 2026) records the decision. Built on 7970 (Matrices, Data Centre), 8010/8190 (Cycle readiness),
-- 8050 (app.reward_full_config_admin), 8130 (app.reward_merit_matrix_manage, app.reward_unit_merit) and 8170 (one cycle
-- per reward year).
--
-- One owner per fact: the Branch performance rating table (Matrices › Branch factors) owns each YER Branch of a reward
-- year (code, name, company, optional System Labels › Branch link) and its rating; the YER Branch section (Data Centre)
-- owns each bonus-eligible person's YER Branch and bonus segment for the year. A branch-factor review reads both at
-- calculation time (app.reward_unit_merit gains a 'branch' value; no extra statement for any reader). A review's own
-- branch ratings and facts.branch / facts.segment stop being written; a review approved or posted before this change
-- keeps them (reward_branch_legacy, recorded once below), as does every review of a year with no table rows.
--
-- Row security, by design (the 7970 / 8130 / 8170 pattern): the three new tables enable row security with no policy
-- and no application grant; every read and write goes through the definers below, which check the tenant and their own
-- authority first. They run as the migration owner and read only tables that do not force row security for their owner
-- (reward_governance, which forces it, is lifted for the one backfill read only and restored at once, the 8020 / 8130
-- pattern). Who may: maintain both tables, app.reward_merit_matrix_manage() (8130: whole-group Group Rewards, CTRO, HR
-- Admin, group administrator, or Group Rewards with the Matrices Full right); view the rating table, also the Matrices
-- viewers and anyone holding a PBP seat (read only); view the YER Branch section, the maintainers, and a PBP read only for
-- the people and companies of their released reviews (the 7970 Data check scoping).
--
-- Locks: a change that would move a review already approved or posted is refused (its figures are final); a change
-- that reaches a review already open to its Company CEO is accepted with a reason, and the service then queues one
-- reward_branch_recalc job (one review per step, short transactions) that marks each such review changed and tells its
-- current approver. Draft reviews not yet released simply calculate with the new values.
--
-- No Access-exclusive lock. The backfill is bounded by the open reward years' branch-factor reviews.

-- 1. The Branch performance rating table. One row per YER Branch and reward year; a code is unique among a year's live
--    rows; archiving keeps the row (and every YER Branch value naming it) for history.
CREATE TABLE public.reward_branch_rating(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 reward_year integer NOT NULL CHECK(reward_year BETWEEN 2000 AND 2200),
 code text NOT NULL CHECK(code=btrim(code) AND char_length(code) BETWEEN 1 AND 40),
 name text NOT NULL CHECK(name=btrim(name) AND char_length(name) BETWEEN 1 AND 100),
 company_id uuid NOT NULL REFERENCES public.company(id),
 system_label_id uuid REFERENCES public.profile_option(id),
 rating text CHECK(rating IN('OU','AE','ME','BE','UA')),
 supplied_by_person_id uuid REFERENCES public.person(id),
 supplied_on date,
 note text CHECK(note IS NULL OR char_length(note)<=500),
 archived_at timestamp with time zone,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>=1),
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 created_by uuid REFERENCES public.app_user(id),
 updated_at timestamp with time zone NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES public.app_user(id),
 -- ADR-0174: the company is one of the row's own tenant (validated, NO ACTION like the plain key).
 CONSTRAINT reward_branch_rating_company_tenant_fk FOREIGN KEY(company_id,tenant_id) REFERENCES public.company(id,tenant_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX reward_branch_rating_tenant_id ON public.reward_branch_rating(tenant_id,id);
--> statement-breakpoint
CREATE UNIQUE INDEX reward_branch_rating_live_code ON public.reward_branch_rating(tenant_id,reward_year,lower(code)) WHERE archived_at IS NULL;
--> statement-breakpoint
CREATE INDEX reward_branch_rating_company ON public.reward_branch_rating(tenant_id,company_id);
--> statement-breakpoint
ALTER TABLE public.reward_branch_rating ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_branch_rating FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 2. Each person's YER Branch and bonus segment for a reward year (Data Centre). A missing branch or segment is a row
--    without it, or no row. The branch is a row of the same year's rating table (checked by the save).
CREATE TABLE public.reward_yer_branch(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 employment_id uuid NOT NULL REFERENCES public.employment(id),
 reward_year integer NOT NULL CHECK(reward_year BETWEEN 2000 AND 2200),
 branch_rating_id uuid,
 segment text CHECK(segment IN('Sales','Non-sales','Non-exec')),
 source text NOT NULL CHECK(source IN('upload','edited','copied','backfill')),
 reason text CHECK(reason IS NULL OR char_length(reason) BETWEEN 10 AND 4000),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>=1),
 updated_at timestamp with time zone NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES public.app_user(id),
 updated_by_person_id uuid REFERENCES public.person(id),
 PRIMARY KEY(tenant_id,employment_id,reward_year),
 FOREIGN KEY(tenant_id,branch_rating_id) REFERENCES public.reward_branch_rating(tenant_id,id),
 CHECK(branch_rating_id IS NOT NULL OR segment IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX reward_yer_branch_branch ON public.reward_yer_branch(tenant_id,branch_rating_id) WHERE branch_rating_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX reward_yer_branch_year ON public.reward_yer_branch(tenant_id,reward_year);
--> statement-breakpoint
ALTER TABLE public.reward_yer_branch ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_yer_branch FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 3. Reviews approved or posted before this change keep their own branch ratings and facts (recorded once here; nothing
--    writes it afterwards).
CREATE TABLE public.reward_branch_legacy(
 unit_id uuid PRIMARY KEY REFERENCES public.reward_unit(id),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 recorded_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE public.reward_branch_legacy ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_branch_legacy FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
INSERT INTO public.reward_branch_legacy(unit_id,tenant_id)
SELECT u.id,u.tenant_id FROM public.reward_unit u
WHERE u.kind='annual' AND u.deleted_at IS NULL AND u.policy->>'bonusStructure'='branch' AND u.status IN('approved','posted');
--> statement-breakpoint
-- 4. The Activity areas of the two tables (the 5540 list plus branch_rating and yer_branch).
ALTER TABLE public.reward_config_change DROP CONSTRAINT reward_config_change_area_check;
--> statement-breakpoint
ALTER TABLE public.reward_config_change ADD CONSTRAINT reward_config_change_area_check
 CHECK(area IN('salary','bonus','pat','plan','shared','exemption','senior','upload','preparation','access','role_permission','group_role','limit','offcycle','branch_rating','yer_branch'));
--> statement-breakpoint
-- 5. The recalculation after a change reaches open reviews: one background job, one review per step (default lane).
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES('reward_branch_recalc',NULL,'creator','{"year":"number","area":"string","unitIds":"array","changeId":"string?"}'::jsonb,16384,false);
--> statement-breakpoint
-- 6. Backfill, once: every open reward year's branch-factor reviews (not approved, posted, withdrawn or rejected) give
--    the table its branches and ratings (the review's saved ratings, else its policy's) and each person their YER Branch
--    and segment, so nothing is entered again. A branch name matching an active System Labels › Branch value takes that
--    value as its code and the link; otherwise the code is the name. Two companies with the same name get the company's
--    short label after the code. Where two reviews of one company rate the same name differently, the most recently
--    changed review's rating is kept. A person in two reviews of a year keeps the most recently changed one's values.
ALTER TABLE public.reward_governance NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE candidates integer; branches integer; people integer;
BEGIN
 WITH bu AS (SELECT u.id,u.tenant_id,u.company_id,(u.policy->>'year')::integer AS y,u.updated_at,
    coalesce(CASE WHEN jsonb_typeof(g.state->'inputs'->'branchRatings')='object' THEN g.state->'inputs'->'branchRatings' END,
     CASE WHEN jsonb_typeof(u.policy->'branchRatings')='object' THEN u.policy->'branchRatings' END,'{}'::jsonb) AS ratings
   FROM public.reward_unit u LEFT JOIN public.reward_governance g ON g.unit_id=u.id AND g.tenant_id=u.tenant_id
   WHERE u.kind='annual' AND u.deleted_at IS NULL AND u.policy->>'bonusStructure'='branch' AND coalesce(u.policy->>'year','')~'^[0-9]{4}$'
    AND (u.policy->>'year')::integer BETWEEN 2000 AND 2200 AND u.status NOT IN('approved','posted','withdrawn','rejected')),
 named AS (SELECT bu.tenant_id,bu.y,bu.company_id,left(btrim(e.facts->>'branch'),100) AS name,bu.updated_at,NULL::text AS rating
   FROM bu JOIN public.reward_entry e ON e.unit_id=bu.id AND e.tenant_id=bu.tenant_id WHERE btrim(coalesce(e.facts->>'branch',''))<>''
  UNION ALL
  SELECT bu.tenant_id,bu.y,bu.company_id,left(btrim(k.key),100),bu.updated_at,CASE WHEN k.value IN('OU','AE','ME','BE','UA') THEN k.value END
   FROM bu CROSS JOIN LATERAL jsonb_each_text(bu.ratings) k WHERE btrim(k.key)<>''),
 picked AS (SELECT DISTINCT ON (n.tenant_id,n.y,n.company_id,lower(n.name)) n.tenant_id,n.y,n.company_id,n.name,
   (SELECT r.rating FROM named r WHERE r.tenant_id=n.tenant_id AND r.y=n.y AND r.company_id=n.company_id AND lower(r.name)=lower(n.name) AND r.rating IS NOT NULL
    ORDER BY r.updated_at DESC LIMIT 1) AS rating
   FROM named n ORDER BY n.tenant_id,n.y,n.company_id,lower(n.name),n.updated_at DESC),
 labelled AS (SELECT p.*,o.id AS label_id,left(btrim(coalesce(o.value,p.name)),40) AS base
   FROM picked p LEFT JOIN LATERAL (SELECT x.id,x.value FROM public.profile_option x WHERE x.tenant_id=p.tenant_id AND x.category='branch' AND x.is_active
    AND (lower(btrim(x.value))=lower(p.name) OR lower(btrim(x.label))=lower(p.name)) ORDER BY (lower(btrim(x.value))=lower(p.name)) DESC,x.id LIMIT 1) o ON true),
 coded AS (SELECT l.tenant_id,l.y,l.company_id,l.name,l.rating,l.label_id,
   btrim(CASE WHEN count(*) OVER (PARTITION BY l.tenant_id,l.y,lower(l.base))>1
    THEN left(l.base,27)||'-'||left(coalesce(nullif(btrim(c.company_label),''),substr(c.id::text,1,8)),12) ELSE l.base END) AS code
   FROM labelled l JOIN public.company c ON c.id=l.company_id AND c.tenant_id=l.tenant_id),
 ins AS (INSERT INTO public.reward_branch_rating(tenant_id,reward_year,code,name,company_id,system_label_id,rating,note)
  SELECT b.tenant_id,b.y,b.code,b.name,b.company_id,b.label_id,b.rating,'Copied from the review''s own branch rating table on '||to_char(timezone('Asia/Kuala_Lumpur',now()),'DD Mon YYYY')
  FROM coded b WHERE b.code<>''
  ON CONFLICT (tenant_id,reward_year,lower(code)) WHERE archived_at IS NULL DO NOTHING RETURNING id)
 SELECT (SELECT count(*) FROM coded),(SELECT count(*) FROM ins) INTO candidates,branches;
 -- Each person's values: the branch row of the review's company with the same name (one per name: see "picked").
 INSERT INTO public.reward_yer_branch(tenant_id,employment_id,reward_year,branch_rating_id,segment,source)
 SELECT DISTINCT ON (u.tenant_id,e.employment_id,(u.policy->>'year')::integer) u.tenant_id,e.employment_id,(u.policy->>'year')::integer,br.id,
  CASE WHEN e.facts->>'segment' IN('Sales','Non-sales','Non-exec') THEN e.facts->>'segment' END,'backfill'
 FROM public.reward_unit u JOIN public.reward_entry e ON e.unit_id=u.id AND e.tenant_id=u.tenant_id
 LEFT JOIN public.reward_branch_rating br ON br.tenant_id=u.tenant_id AND br.reward_year=(u.policy->>'year')::integer AND br.company_id=u.company_id
  AND lower(br.name)=lower(left(btrim(e.facts->>'branch'),100)) AND br.archived_at IS NULL
 WHERE u.kind='annual' AND u.deleted_at IS NULL AND u.policy->>'bonusStructure'='branch' AND coalesce(u.policy->>'year','')~'^[0-9]{4}$'
  AND (u.policy->>'year')::integer BETWEEN 2000 AND 2200 AND u.status NOT IN('approved','posted','withdrawn','rejected')
  AND e.employment_id IS NOT NULL AND (br.id IS NOT NULL OR e.facts->>'segment' IN('Sales','Non-sales','Non-exec'))
 ORDER BY u.tenant_id,e.employment_id,(u.policy->>'year')::integer,u.updated_at DESC,u.id
 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS people=ROW_COUNT;
 RAISE NOTICE '36a2e10b/a40dcebd backfill: % branches of % names, % YER Branch values (a name not copied had a code clash)',branches,candidates,people;
END $$;
--> statement-breakpoint
ALTER TABLE public.reward_governance FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 7. Who may view the rating table: its maintainers, the Matrices viewers (7970 / 8130) and PBP seat holders.
CREATE FUNCTION app.reward_branch_rating_viewer() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL AND (coalesce(app.reward_merit_matrix_manage(),false)
  OR coalesce(app.reward_full_config_admin(),false) OR coalesce(app.reward_config_page_allowed(NULL,'bonus.view','library_view'),false)
  OR coalesce(app.reward_actor_holds_role('pbp'),false))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_rating_viewer() FROM PUBLIC;
--> statement-breakpoint
-- 8. The reviews a set of people reach in a year, with whether each is open (past draft or released to its Company
--    CEO) and whether it is final (approved or posted). Internal.
CREATE FUNCTION app.reward_branch_reach(p_year integer,p_employments uuid[]) RETURNS TABLE(unit_id uuid,company_id uuid,status text,opened boolean,final boolean,label text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT DISTINCT u.id,u.company_id,u.status,(u.status<>'draft' OR coalesce(app.reward_preparation_released(u.id),false)),u.status IN('approved','posted'),
  coalesce(c.legal_name,'Review')||' '||p_year
 FROM public.reward_unit u JOIN public.reward_entry e ON e.unit_id=u.id AND e.tenant_id=u.tenant_id
 LEFT JOIN public.company c ON c.id=u.company_id AND c.tenant_id=u.tenant_id
 WHERE u.tenant_id=app.current_tenant_id() AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
  AND u.policy->>'bonusStructure'='branch' AND u.policy->>'year'=p_year::text AND e.employment_id=ANY(p_employments)
  AND NOT EXISTS(SELECT 1 FROM public.reward_branch_legacy l WHERE l.unit_id=u.id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_reach(integer,uuid[]) FROM PUBLIC;
--> statement-breakpoint
-- 9. The Matrices read: the year's rows (live first, then archived), headcount, each row's System Labels link, the three
--    checks, the PBPs of the year's Organisation & route (for "Supplied by"), the companies on a branch-factor bonus
--    this year and the previous year's branch count (for "Copy branches from"). NULL without view rights.
CREATE FUNCTION app.reward_branch_ratings(p_year integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();
BEGIN
 IF t IS NULL OR p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 OR NOT coalesce(app.reward_branch_rating_viewer(),false) THEN RETURN NULL; END IF;
 RETURN (WITH rows AS (SELECT br.*,c.legal_name AS company,o.value AS label_value,o.label AS label_name,sp.full_name AS supplied_name,
    (SELECT count(*) FROM public.reward_yer_branch y WHERE y.tenant_id=t AND y.branch_rating_id=br.id)::integer AS headcount
   FROM public.reward_branch_rating br JOIN public.company c ON c.id=br.company_id AND c.tenant_id=t
   LEFT JOIN public.profile_option o ON o.id=br.system_label_id AND o.tenant_id=t LEFT JOIN public.person sp ON sp.id=br.supplied_by_person_id AND sp.tenant_id=t
   WHERE br.tenant_id=t AND br.reward_year=p_year ORDER BY br.archived_at IS NOT NULL,lower(br.code),br.id LIMIT 2000),
  used AS (SELECT DISTINCT y.branch_rating_id FROM public.reward_yer_branch y JOIN public.reward_branch_rating br ON br.id=y.branch_rating_id AND br.tenant_id=t
   WHERE y.tenant_id=t AND y.reward_year=p_year AND br.archived_at IS NOT NULL)
 SELECT jsonb_build_object('year',p_year,'canManage',coalesce(app.reward_merit_matrix_manage(),false),
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'code',r.code,'name',r.name,'companyId',r.company_id,'company',r.company,
    'systemLabelId',r.system_label_id,'systemLabel',r.label_value,'rating',r.rating,'suppliedByPersonId',r.supplied_by_person_id,'suppliedByName',r.supplied_name,
    'suppliedOn',r.supplied_on,'note',r.note,'archived',r.archived_at IS NOT NULL,'revision',r.revision,'headcount',r.headcount)),'[]'::jsonb) FROM rows r),
  'checks',jsonb_build_object(
   'unrated',(SELECT count(*) FROM rows r WHERE r.archived_at IS NULL AND r.rating IS NULL),
   'unratedWithStaff',(SELECT count(*) FROM rows r WHERE r.archived_at IS NULL AND r.rating IS NULL AND r.headcount>0),
   'missing',(SELECT count(*) FROM used),
   'empty',(SELECT count(*) FROM rows r WHERE r.archived_at IS NULL AND r.headcount=0)),
  'labels',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'value',o.value,'label',o.label) ORDER BY o.sort_order,o.label,o.id),'[]'::jsonb)
   FROM (SELECT * FROM public.profile_option o WHERE o.tenant_id=t AND o.category='branch' AND o.is_active ORDER BY o.sort_order,o.label,o.id LIMIT 500) o),
  'companies',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.legal_name,'branchFactor',c.id IN(SELECT u.company_id FROM public.reward_unit u
     WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.policy->>'year'=p_year::text AND u.policy->>'bonusStructure'='branch')) ORDER BY c.legal_name,c.id),'[]'::jsonb)
   FROM public.company c WHERE c.tenant_id=t AND c.archived_at IS NULL),
  'pbps',(SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('personId',p.id,'name',p.full_name)),'[]'::jsonb) FROM public.reward_org_seat s
   JOIN public.reward_cycle cy ON cy.id=s.cycle_id AND cy.tenant_id=t AND cy.year=p_year JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t WHERE s.tenant_id=t AND s.seat='pbp'),
  'previous',jsonb_build_object('year',p_year-1,
   'branches',(SELECT count(*) FROM public.reward_branch_rating x WHERE x.tenant_id=t AND x.reward_year=p_year-1 AND x.archived_at IS NULL),
   'reviewBranches',(SELECT count(DISTINCT (u.company_id,lower(btrim(e.facts->>'branch')))) FROM public.reward_unit u JOIN public.reward_entry e ON e.unit_id=u.id AND e.tenant_id=t
     WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.policy->>'year'=(p_year-1)::text AND u.policy->>'bonusStructure'='branch'
      AND btrim(coalesce(e.facts->>'branch',''))<>''))));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_ratings(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_branch_ratings(integer) TO ai_hr_app;
--> statement-breakpoint
-- 9a. The rating table save's rows, read from its JSON (internal; a bad id or number refuses the save).
CREATE FUNCTION app.reward_branch_rows(p_rows jsonb) RETURNS TABLE(n integer,id uuid,revision integer,code text,name text,company_id uuid,label_id uuid,rating text,supplied_by uuid,note text,archive boolean)
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT x.n::integer,nullif(x.r->>'id','')::uuid,nullif(x.r->>'revision','')::integer,btrim(coalesce(x.r->>'code','')),btrim(coalesce(x.r->>'name','')),
  nullif(x.r->>'companyId','')::uuid,nullif(x.r->>'systemLabelId','')::uuid,nullif(btrim(coalesce(x.r->>'rating','')),''),nullif(x.r->>'suppliedByPersonId','')::uuid,
  nullif(btrim(coalesce(x.r->>'note','')),''),coalesce((x.r->>'archive')::boolean,false)
 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_rows)='array' THEN p_rows ELSE '[]'::jsonb END) WITH ORDINALITY x(r,n)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_rows(jsonb) FROM PUBLIC;
--> statement-breakpoint
-- 9b. The YER Branch save's rows, read from its JSON (internal).
CREATE FUNCTION app.reward_yer_rows(p_rows jsonb) RETURNS TABLE(employment_id uuid,branch_id uuid,segment text,revision integer)
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT nullif(r->>'employmentId','')::uuid,nullif(r->>'branchId','')::uuid,nullif(btrim(coalesce(r->>'segment','')),''),nullif(r->>'revision','')::integer
 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_rows)='array' THEN p_rows ELSE '[]'::jsonb END) r
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_yer_rows(jsonb) FROM PUBLIC;
--> statement-breakpoint
-- 10. The rating table save: add, edit or archive rows (one form, an upload or a copy). p_rows is an array of
--     {id?,revision?,code,name,companyId,systemLabelId?,rating?,suppliedByPersonId?,note?,archive?}; a row with an id
--     must name its current revision. Serialised per (tenant, year). Refused: a forged or stale row, a code used twice
--     among the year's live rows, a company or System Labels value outside the tenant, and any change that moves an
--     approved or posted review. Returns the changed rows (before / after) and the reviews they reach.
CREATE FUNCTION app.reward_branch_rating_save(p_year integer,p_rows jsonb,p_source text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; today date:=timezone('Asia/Kuala_Lumpur',now())::date;
 wanted integer; matched integer; changed jsonb; reach jsonb; people uuid[];
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_merit_matrix_manage(),false) THEN RAISE EXCEPTION 'reward-branch-forbidden' USING ERRCODE='42501'; END IF;
 IF p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 OR p_source IS NULL OR p_source NOT IN('edited','upload','copied') OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 2000 OR p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 10 AND 4000 THEN
  RAISE EXCEPTION 'reward-branch-invalid' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-branch:'||t::text||':'||p_year,0));
 SELECT au.person_id INTO actor_person FROM public.app_user au WHERE au.id=actor AND au.tenant_id=t;
 IF EXISTS(SELECT 1 FROM app.reward_branch_rows(p_rows) i WHERE i.code='' OR char_length(i.code)>40 OR i.name='' OR char_length(i.name)>100 OR i.company_id IS NULL
   OR i.rating IS NOT NULL AND i.rating NOT IN('OU','AE','ME','BE','UA') OR char_length(coalesce(i.note,''))>500 OR i.id IS NOT NULL AND i.revision IS NULL)
  OR (SELECT count(*) FROM app.reward_branch_rows(p_rows) i WHERE i.id IS NOT NULL)<>(SELECT count(DISTINCT i.id) FROM app.reward_branch_rows(p_rows) i WHERE i.id IS NOT NULL)
  OR EXISTS(SELECT 1 FROM app.reward_branch_rows(p_rows) i WHERE NOT EXISTS(SELECT 1 FROM public.company c WHERE c.id=i.company_id AND c.tenant_id=t))
  OR EXISTS(SELECT 1 FROM app.reward_branch_rows(p_rows) i WHERE i.label_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.profile_option o WHERE o.id=i.label_id AND o.tenant_id=t AND o.category='branch'))
  OR EXISTS(SELECT 1 FROM app.reward_branch_rows(p_rows) i WHERE i.supplied_by IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.person p WHERE p.id=i.supplied_by AND p.tenant_id=t)) THEN
  RAISE EXCEPTION 'reward-branch-invalid' USING ERRCODE='22023'; END IF;
 -- Every row with an id is the year's row at the revision the page showed.
 SELECT count(*) INTO wanted FROM app.reward_branch_rows(p_rows) i WHERE i.id IS NOT NULL;
 SELECT count(*) INTO matched FROM app.reward_branch_rows(p_rows) i JOIN public.reward_branch_rating br ON br.id=i.id AND br.tenant_id=t AND br.reward_year=p_year AND br.revision=i.revision;
 IF matched<>wanted THEN RAISE EXCEPTION 'reward-branch-changed' USING ERRCODE='40001'; END IF;
 -- A code is unique among the year's live rows after the change.
 IF EXISTS(SELECT lower(k.code) FROM (
   SELECT i.code FROM app.reward_branch_rows(p_rows) i WHERE NOT i.archive
   UNION ALL SELECT br.code FROM public.reward_branch_rating br WHERE br.tenant_id=t AND br.reward_year=p_year AND br.archived_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM app.reward_branch_rows(p_rows) i WHERE i.id=br.id)) k GROUP BY lower(k.code) HAVING count(*)>1) THEN
  RAISE EXCEPTION 'reward-branch-duplicate' USING ERRCODE='23505'; END IF;
 -- What changes: a rating, an archive (or restore) or the company of a row moves the reviews of the people in it.
 WITH cur AS (SELECT br.*,i.n,i.code AS new_code,i.name AS new_name,i.company_id AS new_company,i.label_id AS new_label,i.rating AS new_rating,i.note AS new_note,
    i.archive AS new_archive,i.supplied_by AS new_supplied FROM app.reward_branch_rows(p_rows) i JOIN public.reward_branch_rating br ON br.id=i.id AND br.tenant_id=t)
 SELECT coalesce(array_agg(DISTINCT y.employment_id),'{}') INTO people FROM cur JOIN public.reward_yer_branch y ON y.tenant_id=t AND y.branch_rating_id=cur.id
 WHERE cur.rating IS DISTINCT FROM cur.new_rating OR (cur.archived_at IS NOT NULL)<>cur.new_archive OR cur.company_id<>cur.new_company;
 IF EXISTS(SELECT 1 FROM app.reward_branch_reach(p_year,people) r WHERE r.final) THEN RAISE EXCEPTION 'reward-branch-locked' USING ERRCODE='55000'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',r.unit_id,'companyId',r.company_id,'status',r.status,'opened',r.opened,'label',r.label) ORDER BY r.label,r.unit_id),'[]'::jsonb)
  INTO reach FROM app.reward_branch_reach(p_year,people) r;
 WITH cur AS (SELECT br.id,br.code,br.name,br.company_id,br.system_label_id,br.rating,br.note,br.archived_at,br.supplied_by_person_id FROM public.reward_branch_rating br
   WHERE br.tenant_id=t AND br.id IN(SELECT i.id FROM app.reward_branch_rows(p_rows) i WHERE i.id IS NOT NULL) FOR UPDATE),
 upd AS (UPDATE public.reward_branch_rating br SET code=i.code,name=i.name,company_id=i.company_id,system_label_id=i.label_id,rating=i.rating,note=i.note,
   archived_at=CASE WHEN i.archive THEN coalesce(br.archived_at,now()) END,
   supplied_by_person_id=CASE WHEN br.rating IS DISTINCT FROM i.rating THEN CASE WHEN i.rating IS NULL THEN NULL ELSE coalesce(i.supplied_by,actor_person) END ELSE coalesce(i.supplied_by,br.supplied_by_person_id) END,
   supplied_on=CASE WHEN br.rating IS DISTINCT FROM i.rating THEN CASE WHEN i.rating IS NULL THEN NULL ELSE today END ELSE br.supplied_on END,
   revision=br.revision+1,updated_at=now(),updated_by=actor
  FROM app.reward_branch_rows(p_rows) i,cur WHERE br.id=i.id AND cur.id=i.id AND br.tenant_id=t
   AND (cur.code,cur.name,cur.company_id,cur.system_label_id,cur.rating,cur.note,cur.archived_at IS NOT NULL,cur.supplied_by_person_id)
    IS DISTINCT FROM (i.code,i.name,i.company_id,i.label_id,i.rating,i.note,i.archive,coalesce(i.supplied_by,cur.supplied_by_person_id))
  RETURNING br.id,br.code,br.name,br.rating,br.archived_at IS NOT NULL AS archived,cur.code AS before_code,cur.name AS before_name,cur.rating AS before_rating,
   cur.archived_at IS NOT NULL AS before_archived,br.company_id),
 ins AS (INSERT INTO public.reward_branch_rating(tenant_id,reward_year,code,name,company_id,system_label_id,rating,supplied_by_person_id,supplied_on,note,archived_at,created_by,updated_by)
  SELECT t,p_year,i.code,i.name,i.company_id,i.label_id,i.rating,CASE WHEN i.rating IS NOT NULL THEN coalesce(i.supplied_by,actor_person) END,CASE WHEN i.rating IS NOT NULL THEN today END,
   i.note,CASE WHEN i.archive THEN now() END,actor,actor
  FROM app.reward_branch_rows(p_rows) i WHERE i.id IS NULL ORDER BY i.n
  RETURNING id,code,name,rating,archived_at IS NOT NULL AS archived,NULL::text AS before_code,NULL::text AS before_name,NULL::text AS before_rating,NULL::boolean AS before_archived,company_id)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'code',x.code,'name',x.name,'rating',x.rating,'archived',x.archived,'companyId',x.company_id,
   'beforeCode',x.before_code,'beforeName',x.before_name,'beforeRating',x.before_rating,'beforeArchived',x.before_archived) ORDER BY lower(x.code),x.id),'[]'::jsonb)
 INTO changed FROM (SELECT * FROM upd UNION ALL SELECT * FROM ins) x;
 RETURN jsonb_build_object('changed',changed,'reach',reach);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_rating_save(integer,jsonb,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_branch_rating_save(integer,jsonb,text,text) TO ai_hr_app;
--> statement-breakpoint
-- 11. "Copy branches from the previous year": the previous year's live rows (code, name, company, System Labels link;
--     never a rating or note), else, for a year before this change, the branch names of that year's branch-factor
--     reviews. Codes the year already has are skipped. Returns the rows added.
CREATE FUNCTION app.reward_branch_rating_copy(p_year integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); added jsonb;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_merit_matrix_manage(),false) THEN RAISE EXCEPTION 'reward-branch-forbidden' USING ERRCODE='42501'; END IF;
 IF p_year IS NULL OR p_year NOT BETWEEN 2001 AND 2200 THEN RAISE EXCEPTION 'reward-branch-invalid' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-branch:'||t::text||':'||p_year,0));
 WITH src AS (
  SELECT x.code,x.name,x.company_id,x.system_label_id FROM public.reward_branch_rating x WHERE x.tenant_id=t AND x.reward_year=p_year-1 AND x.archived_at IS NULL
  UNION ALL
  (SELECT DISTINCT ON (lower(left(btrim(e.facts->>'branch'),40))) left(btrim(e.facts->>'branch'),40),left(btrim(e.facts->>'branch'),100),u.company_id,NULL::uuid
  FROM public.reward_unit u JOIN public.reward_entry e ON e.unit_id=u.id AND e.tenant_id=t
  WHERE NOT EXISTS(SELECT 1 FROM public.reward_branch_rating x WHERE x.tenant_id=t AND x.reward_year=p_year-1)
   AND u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.policy->>'year'=(p_year-1)::text AND u.policy->>'bonusStructure'='branch'
   AND btrim(coalesce(e.facts->>'branch',''))<>''
  ORDER BY lower(left(btrim(e.facts->>'branch'),40)),u.updated_at DESC,u.id)),
 ins AS (INSERT INTO public.reward_branch_rating(tenant_id,reward_year,code,name,company_id,system_label_id,created_by,updated_by)
  SELECT t,p_year,src.code,src.name,src.company_id,src.system_label_id,actor,actor FROM src
  WHERE NOT EXISTS(SELECT 1 FROM public.reward_branch_rating y WHERE y.tenant_id=t AND y.reward_year=p_year AND y.archived_at IS NULL AND lower(y.code)=lower(src.code))
  ON CONFLICT (tenant_id,reward_year,lower(code)) WHERE archived_at IS NULL DO NOTHING
  RETURNING id,code,name,company_id)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',ins.id,'code',ins.code,'name',ins.name,'companyId',ins.company_id) ORDER BY lower(ins.code)),'[]'::jsonb) INTO added FROM ins;
 RETURN jsonb_build_object('added',added);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_rating_copy(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_branch_rating_copy(integer) TO ai_hr_app;
--> statement-breakpoint
-- 12. The people of a reward year who need a YER Branch: every bonus-eligible-before-ratings person (not left, not
--     serving notice, confirmed by the review's cut-off, not on the senior plan, not EC confidential: the 8190 D05 rule)
--     in a live branch-factor review of the year; one row per person (the most recently changed review). Internal.
CREATE FUNCTION app.reward_yer_population(p_year integer) RETURNS TABLE(employment_id uuid,unit_id uuid,company_id uuid,employee_code text,name text,hr_branch text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT DISTINCT ON (e.employment_id) e.employment_id,u.id,u.company_id,coalesce(em.employee_code,e.source->>'employeeCode'),coalesce(p.full_name,e.source->>'name'),em.org_branch
 FROM public.reward_unit u JOIN public.reward_entry e ON e.unit_id=u.id AND e.tenant_id=u.tenant_id
 LEFT JOIN public.employment em ON em.id=e.employment_id AND em.tenant_id=u.tenant_id LEFT JOIN public.person p ON p.id=em.person_id AND p.tenant_id=u.tenant_id
 WHERE u.tenant_id=app.current_tenant_id() AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
  AND u.policy->>'year'=p_year::text AND u.policy->>'bonusStructure'='branch' AND e.employment_id IS NOT NULL
  AND e.source->>'leftOn' IS NULL AND NOT coalesce((e.source->>'notice')::boolean,false) AND e.source->>'confirmedOn' IS NOT NULL
  AND e.source->>'confirmedOn'<=u.policy->>'confirmedBy' AND NOT coalesce((e.facts->>'seniorPlan')::boolean,false)
  AND coalesce(e.facts->>'confidentiality','standard')<>'ec'
 ORDER BY e.employment_id,u.updated_at DESC,u.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_yer_population(integer) FROM PUBLIC;
--> statement-breakpoint
-- 13. The Data Centre YER Branch section: the summary (assigned / missing of the population), one keyset page of
--     people after p_after (company, name, employee ID, employment: the last row's key) with the filters (company, YER
--     Branch, segment, missing only, name or employee ID), whether more follow, the year's live branches and the
--     companies. Maintainers see everyone (p_limit up to 20000, the template). A PBP reads only: the people of the
--     year's branch-factor reviews where they hold the PBP seat with review.view, limited to those reviews' companies,
--     with the Data check's own visibility rule (app.reward_data_check, 7970: never their own record, only validated
--     standard-confidentiality people outside the EC direct reports), at most 200 rows a page. NULL for anyone else.
CREATE FUNCTION app.reward_yer_branches(p_year integer,p_company uuid,p_branch uuid,p_segment text,p_missing boolean,p_q text,p_after text[],p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); me uuid:=app.current_user_id(); q text:=nullif(lower(btrim(coalesce(p_q,''))),'');
 manage boolean:=coalesce(app.reward_merit_matrix_manage(),false); lim integer; my_person uuid; seen uuid[]; scope_companies uuid[];
BEGIN
 IF t IS NULL OR me IS NULL OR p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 THEN RETURN NULL; END IF;
 IF p_after IS NOT NULL AND cardinality(p_after)<>4 THEN RAISE EXCEPTION 'reward-yer-invalid' USING ERRCODE='22023'; END IF;
 lim:=least(greatest(coalesce(p_limit,50),1),CASE WHEN manage THEN 20000 ELSE 200 END);
 IF NOT manage THEN
  SELECT au.person_id INTO my_person FROM public.app_user au WHERE au.id=me AND au.tenant_id=t;
  WITH pu AS (SELECT u.id,u.company_id FROM public.reward_unit u
    WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
     AND u.policy->>'year'=p_year::text AND u.policy->>'bonusStructure'='branch'
     AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t)
     AND 'pbp' IN (SELECT app.reward_roles(u.id)) AND coalesce(app.reward_capability(u.id,'review.view'),false)),
   ecdr AS (SELECT pu.id AS unit_id,d AS employment_id FROM pu CROSS JOIN LATERAL app.reward_group_ec_direct_reports(pu.id) d)
  SELECT array_agg(DISTINCT e.employment_id),array_agg(DISTINCT pu.company_id) INTO seen,scope_companies
  FROM public.reward_entry e JOIN pu ON pu.id=e.unit_id
  WHERE e.tenant_id=t AND e.employment_id IS NOT NULL AND (e.source->>'personId') IS DISTINCT FROM my_person::text
   AND coalesce(e.facts->>'confidentiality','')='standard' AND e.facts->>'reviewed'='true'
   AND NOT EXISTS(SELECT 1 FROM ecdr WHERE ecdr.unit_id=e.unit_id AND ecdr.employment_id=e.employment_id);
  IF seen IS NULL THEN RETURN NULL; END IF;
 END IF;
 RETURN (WITH pop AS MATERIALIZED (SELECT p.* FROM app.reward_yer_population(p_year) p
   WHERE manage OR p.employment_id=ANY(seen) AND p.company_id=ANY(scope_companies)),
  j AS MATERIALIZED (SELECT pop.*,c.legal_name AS company,y.segment,y.source,y.updated_at,y.revision,up.full_name AS updated_name,br.id AS branch_id,br.code AS branch_code,br.name AS branch_name,
    br.archived_at IS NOT NULL AS branch_archived,(br.id IS NULL OR br.archived_at IS NOT NULL OR y.segment IS NULL) AS missing
   FROM pop JOIN public.company c ON c.id=pop.company_id AND c.tenant_id=t
   LEFT JOIN public.reward_yer_branch y ON y.tenant_id=t AND y.employment_id=pop.employment_id AND y.reward_year=p_year
   LEFT JOIN public.reward_branch_rating br ON br.id=y.branch_rating_id AND br.tenant_id=t LEFT JOIN public.person up ON up.id=y.updated_by_person_id AND up.tenant_id=t),
  f AS (SELECT * FROM j WHERE (p_company IS NULL OR j.company_id=p_company) AND (p_branch IS NULL OR j.branch_id=p_branch)
   AND (p_segment IS NULL OR j.segment=p_segment) AND (NOT coalesce(p_missing,false) OR j.missing)
   AND (q IS NULL OR strpos(lower(j.name),q)>0 OR strpos(lower(j.employee_code),q)>0)),
  pg AS (SELECT * FROM f WHERE p_after IS NULL OR (coalesce(f.company,''),coalesce(f.name,''),coalesce(f.employee_code,''),f.employment_id::text)>(p_after[1],p_after[2],p_after[3],p_after[4])
   ORDER BY coalesce(f.company,''),coalesce(f.name,''),coalesce(f.employee_code,''),f.employment_id::text LIMIT lim+1)
 SELECT jsonb_build_object('year',p_year,'canManage',manage,'total',(SELECT count(*) FROM j),'missing',(SELECT count(*) FROM j WHERE j.missing),'more',(SELECT count(*) FROM pg)>lim,
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',x.employment_id,'employeeCode',x.employee_code,'name',x.name,'companyId',x.company_id,'company',x.company,
    'hrBranch',x.hr_branch,'branchId',x.branch_id,'branchCode',x.branch_code,'branchName',x.branch_name,'branchArchived',x.branch_archived,'segment',x.segment,
    'source',x.source,'revision',x.revision,'updatedAt',x.updated_at,'updatedByName',x.updated_name,'unitId',x.unit_id,
    'key',jsonb_build_array(coalesce(x.company,''),coalesce(x.name,''),coalesce(x.employee_code,''),x.employment_id::text))
    ORDER BY coalesce(x.company,''),coalesce(x.name,''),coalesce(x.employee_code,''),x.employment_id::text),'[]'::jsonb)
   FROM (SELECT * FROM pg ORDER BY coalesce(pg.company,''),coalesce(pg.name,''),coalesce(pg.employee_code,''),pg.employment_id::text LIMIT lim) x),
  'branches',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',br.id,'code',br.code,'name',br.name,'companyId',br.company_id,'rating',br.rating) ORDER BY lower(br.code),br.id),'[]'::jsonb)
   FROM public.reward_branch_rating br WHERE br.tenant_id=t AND br.reward_year=p_year AND br.archived_at IS NULL),
  'companies',(SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id',j.company_id,'name',j.company)),'[]'::jsonb) FROM j),
  'previous',jsonb_build_object('year',p_year-1,'values',CASE WHEN manage THEN (SELECT count(*) FROM public.reward_yer_branch y WHERE y.tenant_id=t AND y.reward_year=p_year-1) ELSE 0 END)));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_yer_branches(integer,uuid,uuid,text,boolean,text,text[],integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_yer_branches(integer,uuid,uuid,text,boolean,text,text[],integer) TO ai_hr_app;
--> statement-breakpoint
-- 14. What an upload's employee IDs are: in the year's population (with the current values), an employee outside a
--     branch-factor company, or not found. Maintainers only. At most 20000 IDs.
CREATE FUNCTION app.reward_yer_upload_facts(p_year integer,p_codes text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();
BEGIN
 IF t IS NULL OR p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 OR NOT coalesce(app.reward_merit_matrix_manage(),false) THEN RETURN NULL; END IF;
 IF cardinality(coalesce(p_codes,'{}'))>20000 THEN RAISE EXCEPTION 'reward-yer-invalid' USING ERRCODE='22023'; END IF;
 RETURN (WITH codes AS (SELECT DISTINCT btrim(c) AS code FROM unnest(coalesce(p_codes,'{}')) c WHERE btrim(coalesce(c,''))<>''),
  pop AS (SELECT * FROM app.reward_yer_population(p_year))
 SELECT jsonb_build_object(
  'people',(SELECT coalesce(jsonb_object_agg(pop.employee_code,jsonb_build_object('employmentId',pop.employment_id,'companyId',pop.company_id,
    'branchId',y.branch_rating_id,'segment',y.segment,'revision',y.revision)),'{}'::jsonb)
   FROM pop JOIN codes ON codes.code=pop.employee_code LEFT JOIN public.reward_yer_branch y ON y.tenant_id=t AND y.employment_id=pop.employment_id AND y.reward_year=p_year),
  'known',(SELECT coalesce(jsonb_agg(em.employee_code),'[]'::jsonb) FROM public.employment em JOIN codes ON codes.code=em.employee_code WHERE em.tenant_id=t),
  'branches',(SELECT coalesce(jsonb_object_agg(lower(br.code),br.id),'{}'::jsonb) FROM public.reward_branch_rating br WHERE br.tenant_id=t AND br.reward_year=p_year AND br.archived_at IS NULL)));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_yer_upload_facts(integer,text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_yer_upload_facts(integer,text[]) TO ai_hr_app;
--> statement-breakpoint
-- 15. The YER Branch save: p_rows [{employmentId,branchId|null,segment|null,revision?}] (an edit names the revision it
--     saw; an upload row has none and replaces). Every person must be in the year's population; a branch must be a live
--     row of the year; a reason is required when a review the change reaches is already open, and a change that would
--     move an approved or posted review is refused. Rows whose values do not change are skipped. Returns the counts,
--     the changed people (before / after codes) and the reviews reached.
CREATE FUNCTION app.reward_yer_branch_save(p_year integer,p_rows jsonb,p_source text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; why text:=nullif(btrim(coalesce(p_reason,'')),'');
 bad integer; changed jsonb; reach jsonb; people uuid[]; todo jsonb; added integer; updated integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_merit_matrix_manage(),false) THEN RAISE EXCEPTION 'reward-yer-forbidden' USING ERRCODE='42501'; END IF;
 IF p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 OR p_source IS NULL OR p_source NOT IN('edited','upload') OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 20000 OR why IS NOT NULL AND char_length(why) NOT BETWEEN 10 AND 4000 THEN
  RAISE EXCEPTION 'reward-yer-invalid' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-branch:'||t::text||':'||p_year,0));
 SELECT au.person_id INTO actor_person FROM public.app_user au WHERE au.id=actor AND au.tenant_id=t;
 SELECT count(*) INTO bad FROM app.reward_yer_rows(p_rows) i WHERE i.employment_id IS NULL OR i.branch_id IS NULL AND i.segment IS NULL
  OR i.segment IS NOT NULL AND i.segment NOT IN('Sales','Non-sales','Non-exec')
  OR i.employment_id NOT IN(SELECT p.employment_id FROM app.reward_yer_population(p_year) p)
  OR i.branch_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.reward_branch_rating br WHERE br.id=i.branch_id AND br.tenant_id=t AND br.reward_year=p_year AND br.archived_at IS NULL);
 IF bad>0 OR (SELECT count(*) FROM app.reward_yer_rows(p_rows))<>(SELECT count(DISTINCT x.employment_id) FROM app.reward_yer_rows(p_rows) x) THEN RAISE EXCEPTION 'reward-yer-invalid' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM app.reward_yer_rows(p_rows) i LEFT JOIN public.reward_yer_branch y ON y.tenant_id=t AND y.employment_id=i.employment_id AND y.reward_year=p_year
   WHERE i.revision IS NOT NULL AND coalesce(y.revision,0)<>i.revision) THEN RAISE EXCEPTION 'reward-yer-changed' USING ERRCODE='40001'; END IF;
 -- Only rows that change anything.
 SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',i.employment_id,'branchId',i.branch_id,'segment',i.segment,'isNew',y.employment_id IS NULL)),'[]'::jsonb),
  coalesce(array_agg(i.employment_id),'{}') INTO todo,people
 FROM app.reward_yer_rows(p_rows) i LEFT JOIN public.reward_yer_branch y ON y.tenant_id=t AND y.employment_id=i.employment_id AND y.reward_year=p_year
 WHERE y.employment_id IS NULL OR y.branch_rating_id IS DISTINCT FROM i.branch_id OR y.segment IS DISTINCT FROM i.segment;
 IF EXISTS(SELECT 1 FROM app.reward_branch_reach(p_year,people) r WHERE r.final) THEN RAISE EXCEPTION 'reward-yer-locked' USING ERRCODE='55000'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',r.unit_id,'companyId',r.company_id,'status',r.status,'opened',r.opened,'label',r.label) ORDER BY r.label,r.unit_id),'[]'::jsonb)
  INTO reach FROM app.reward_branch_reach(p_year,people) r;
 IF why IS NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(reach) r WHERE (r->>'opened')::boolean) THEN RAISE EXCEPTION 'reward-yer-reason' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',i."employmentId",'beforeBranch',ob.code,'beforeSegment',y.segment,'afterBranch',nb.code,'afterSegment',i.segment)
   ORDER BY i."employmentId"),'[]'::jsonb)
  INTO changed FROM (SELECT * FROM jsonb_to_recordset(todo) AS x("employmentId" uuid,"branchId" uuid,segment text) ORDER BY 1 LIMIT 200) i
  LEFT JOIN public.reward_yer_branch y ON y.tenant_id=t AND y.employment_id=i."employmentId" AND y.reward_year=p_year
  LEFT JOIN public.reward_branch_rating ob ON ob.id=y.branch_rating_id AND ob.tenant_id=t LEFT JOIN public.reward_branch_rating nb ON nb.id=i."branchId" AND nb.tenant_id=t;
 SELECT count(*) FILTER (WHERE (x->>'isNew')::boolean),count(*) INTO added,updated FROM jsonb_array_elements(todo) x;
 INSERT INTO public.reward_yer_branch AS y(tenant_id,employment_id,reward_year,branch_rating_id,segment,source,reason,updated_by,updated_by_person_id)
 SELECT t,i."employmentId",p_year,i."branchId",i.segment,p_source,why,actor,actor_person FROM jsonb_to_recordset(todo) AS i("employmentId" uuid,"branchId" uuid,segment text)
 ON CONFLICT (tenant_id,employment_id,reward_year) DO UPDATE SET branch_rating_id=excluded.branch_rating_id,segment=excluded.segment,source=excluded.source,
  reason=excluded.reason,revision=y.revision+1,updated_at=now(),updated_by=excluded.updated_by,updated_by_person_id=excluded.updated_by_person_id;
 RETURN jsonb_build_object('added',added,'updated',updated-added,'changed',changed,'reach',reach);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_yer_branch_save(integer,jsonb,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_yer_branch_save(integer,jsonb,text,text) TO ai_hr_app;
--> statement-breakpoint
-- 16. "Copy from the previous year": each person of the year's population without a value takes their previous-year
--     YER Branch (matched to this year's live row of the same code) and segment, else, for a year before this change,
--     the branch and segment of their previous-year branch-factor review (matched by code or name). Existing values
--     are never overwritten. Returns the count and the reviews reached.
CREATE FUNCTION app.reward_yer_copy(p_year integer,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; why text:=nullif(btrim(coalesce(p_reason,'')),'');
 people uuid[]; cand jsonb; reach jsonb; copied integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_merit_matrix_manage(),false) THEN RAISE EXCEPTION 'reward-yer-forbidden' USING ERRCODE='42501'; END IF;
 IF p_year IS NULL OR p_year NOT BETWEEN 2001 AND 2200 OR why IS NOT NULL AND char_length(why) NOT BETWEEN 10 AND 4000 THEN RAISE EXCEPTION 'reward-yer-invalid' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-branch:'||t::text||':'||p_year,0));
 SELECT au.person_id INTO actor_person FROM public.app_user au WHERE au.id=actor AND au.tenant_id=t;
 SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',c.employment_id,'branchId',c.branch_id,'segment',c.segment)),'[]'::jsonb),coalesce(array_agg(c.employment_id),'{}')
 INTO cand,people FROM (
 WITH pop AS (SELECT p.employment_id,p.company_id FROM app.reward_yer_population(p_year) p
   WHERE NOT EXISTS(SELECT 1 FROM public.reward_yer_branch y WHERE y.tenant_id=t AND y.employment_id=p.employment_id AND y.reward_year=p_year)),
  live AS (SELECT br.id,br.code,br.name,br.company_id FROM public.reward_branch_rating br WHERE br.tenant_id=t AND br.reward_year=p_year AND br.archived_at IS NULL),
  prev AS (SELECT y.employment_id,ob.code,NULL::text AS name,y.segment FROM public.reward_yer_branch y LEFT JOIN public.reward_branch_rating ob ON ob.id=y.branch_rating_id AND ob.tenant_id=t
    WHERE y.tenant_id=t AND y.reward_year=p_year-1
   UNION ALL
   (SELECT DISTINCT ON (e.employment_id) e.employment_id,NULL,nullif(btrim(e.facts->>'branch'),''),CASE WHEN e.facts->>'segment' IN('Sales','Non-sales','Non-exec') THEN e.facts->>'segment' END
    FROM public.reward_unit u JOIN public.reward_entry e ON e.unit_id=u.id AND e.tenant_id=t
    WHERE NOT EXISTS(SELECT 1 FROM public.reward_yer_branch y WHERE y.tenant_id=t AND y.reward_year=p_year-1)
     AND u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.policy->>'year'=(p_year-1)::text AND u.policy->>'bonusStructure'='branch'
    ORDER BY e.employment_id,u.updated_at DESC,u.id))
  SELECT pop.employment_id,
  coalesce((SELECT l.id FROM live l WHERE prev.code IS NOT NULL AND lower(l.code)=lower(prev.code) LIMIT 1),
   (SELECT l.id FROM live l WHERE prev.name IS NOT NULL AND (lower(l.code)=lower(prev.name) OR lower(l.name)=lower(prev.name)) ORDER BY (l.company_id=pop.company_id) DESC,l.id LIMIT 1)),
  prev.segment
 FROM pop JOIN prev ON prev.employment_id=pop.employment_id) c(employment_id,branch_id,segment)
 WHERE c.branch_id IS NOT NULL OR c.segment IS NOT NULL;
 IF EXISTS(SELECT 1 FROM app.reward_branch_reach(p_year,people) r WHERE r.final) THEN RAISE EXCEPTION 'reward-yer-locked' USING ERRCODE='55000'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('unitId',r.unit_id,'companyId',r.company_id,'status',r.status,'opened',r.opened,'label',r.label) ORDER BY r.label,r.unit_id),'[]'::jsonb)
  INTO reach FROM app.reward_branch_reach(p_year,people) r;
 IF why IS NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(reach) r WHERE (r->>'opened')::boolean) THEN RAISE EXCEPTION 'reward-yer-reason' USING ERRCODE='22023'; END IF;
 INSERT INTO public.reward_yer_branch(tenant_id,employment_id,reward_year,branch_rating_id,segment,source,reason,updated_by,updated_by_person_id)
 SELECT t,i."employmentId",p_year,i."branchId",i.segment,'copied',why,actor,actor_person FROM jsonb_to_recordset(cand) AS i("employmentId" uuid,"branchId" uuid,segment text) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS copied=ROW_COUNT;
 RETURN jsonb_build_object('copied',copied,'reach',reach);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_yer_copy(integer,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_yer_copy(integer,text) TO ai_hr_app;
--> statement-breakpoint
-- 17. A branch-factor review's branch facts for the calculation: the year's live ratings by code, the names of its own
--     company's live rows (the review's read-only rating view) and, for each person
--     of the review, their YER Branch code and segment ('' when missing, so the review's PPCH-01 block applies). NULL
--     (the review keeps its own values) for a review that is not branch-factor, one recorded in reward_branch_legacy,
--     or one whose year has no rating-table row and no YER Branch value. Internal: read through app.reward_unit_merit.
CREATE FUNCTION app.reward_unit_branch_facts(p_unit uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('year',(u.policy->>'year')::integer,
  'ratings',(SELECT coalesce(jsonb_object_agg(br.code,br.rating),'{}'::jsonb) FROM public.reward_branch_rating br
   WHERE br.tenant_id=u.tenant_id AND br.reward_year=(u.policy->>'year')::integer AND br.archived_at IS NULL AND br.rating IS NOT NULL),
  'names',(SELECT coalesce(jsonb_object_agg(br.code,br.name),'{}'::jsonb) FROM public.reward_branch_rating br
   WHERE br.tenant_id=u.tenant_id AND br.reward_year=(u.policy->>'year')::integer AND br.archived_at IS NULL AND br.company_id=u.company_id),
  'people',(SELECT coalesce(jsonb_object_agg(e.employment_id::text,jsonb_build_array(coalesce(CASE WHEN br.archived_at IS NULL THEN br.code END,''),coalesce(y.segment,''))),'{}'::jsonb)
   FROM public.reward_entry e LEFT JOIN public.reward_yer_branch y ON y.tenant_id=u.tenant_id AND y.employment_id=e.employment_id AND y.reward_year=(u.policy->>'year')::integer
   LEFT JOIN public.reward_branch_rating br ON br.id=y.branch_rating_id AND br.tenant_id=u.tenant_id
   WHERE e.unit_id=u.id AND e.tenant_id=u.tenant_id AND e.employment_id IS NOT NULL))
 FROM public.reward_unit u
 WHERE u.id=p_unit AND u.tenant_id=app.current_tenant_id() AND u.kind='annual' AND u.policy->>'bonusStructure'='branch'
  AND coalesce(u.policy->>'year','')~'^[0-9]{4}$' AND NOT EXISTS(SELECT 1 FROM public.reward_branch_legacy l WHERE l.unit_id=u.id)
  AND (EXISTS(SELECT 1 FROM public.reward_branch_rating br WHERE br.tenant_id=u.tenant_id AND br.reward_year=(u.policy->>'year')::integer)
   OR EXISTS(SELECT 1 FROM public.reward_yer_branch y WHERE y.tenant_id=u.tenant_id AND y.reward_year=(u.policy->>'year')::integer))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_unit_branch_facts(uuid) FROM PUBLIC;
--> statement-breakpoint
-- 18. 8130 restated: a review's Matrices facts for the calculation. Change marked 36a2e10b + a40dcebd: a 'branch' value
--     (app.reward_unit_branch_facts), so every reader that already reads the merit facts gets the branch facts in the
--     same statement. Same audience as before; NULL otherwise.
CREATE OR REPLACE FUNCTION app.reward_unit_merit(p_unit uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('catchUpLegacy',EXISTS(SELECT 1 FROM public.reward_catch_up_legacy l WHERE l.unit_id=u.id AND l.tenant_id=u.tenant_id),
  'version',(SELECT jsonb_build_object('id',v.id,'year',v.year,'revision',v.revision,'state',v.state,'data',v.data)
   FROM public.reward_matrix_version v WHERE v.id=u.merit_version_id AND v.tenant_id=u.tenant_id AND v.kind='merit'),
  -- 36a2e10b + a40dcebd
  'branch',CASE WHEN u.policy->>'bonusStructure'='branch' THEN app.reward_unit_branch_facts(u.id) END)
 FROM public.reward_unit u
 WHERE u.id=p_unit AND u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL AND u.kind='annual'
  AND (EXISTS(SELECT 1 FROM app.reward_roles(u.id)) OR app.reward_admin(u.company_id) OR app.reward_setup_allowed(u.company_id,'library_view'))
$$;
--> statement-breakpoint
-- 18a. One step of the reward_branch_recalc job: a review a rating-table or YER Branch change reached is marked
--      changed (its revision moves on, so a form opened before the change is refused and reloads with the new figures;
--      the figures themselves are always calculated from the tables). Only for a maintainer, for a branch-factor review
--      of the year that uses the tables, is past its draft or released, and is not approved, posted, withdrawn or
--      rejected; NULL (nothing changed) otherwise. The service appends the review's history event and notice.
CREATE FUNCTION app.reward_branch_recalc_mark(p_unit uuid,p_year integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); result jsonb;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT coalesce(app.reward_merit_matrix_manage(),false) THEN RAISE EXCEPTION 'reward-branch-forbidden' USING ERRCODE='42501'; END IF;
 UPDATE public.reward_unit u SET revision=u.revision+1,updated_at=now()
 WHERE u.id=p_unit AND u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.policy->>'bonusStructure'='branch' AND u.policy->>'year'=p_year::text
  AND u.status NOT IN('approved','posted','withdrawn','rejected') AND (u.status<>'draft' OR coalesce(app.reward_preparation_released(u.id),false))
  AND NOT EXISTS(SELECT 1 FROM public.reward_branch_legacy l WHERE l.unit_id=u.id)
 RETURNING jsonb_build_object('unitId',u.id,'companyId',u.company_id,'status',u.status,'revision',u.revision) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_recalc_mark(uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_branch_recalc_mark(uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- 19. Company deletion (core/company-refs.ts): whether a company names a rating-table row, for an administrator of it.
CREATE FUNCTION app.reward_branch_rating_company_in_use(wanted_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT CASE WHEN app.principal_snapshot_current() AND app.is_admin() AND EXISTS (
    SELECT 1 FROM public.company c
    WHERE c.tenant_id = app.current_tenant_id() AND c.id = wanted_company
      AND app.is_admin_for(coalesce(app.company_org_current_parent(c.id), c.id))
  ) THEN EXISTS (
    SELECT 1 FROM public.reward_branch_rating b
    WHERE b.tenant_id = app.current_tenant_id() AND b.company_id = wanted_company
  ) END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_rating_company_in_use(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_branch_rating_company_in_use(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 20. 8190 restated: the Cycle readiness Checklist read. Changes marked 36a2e10b + a40dcebd: D05 counts the year's
--     eligible branch-factor people without a live YER Branch or a segment in Data Centre, and M05 the rating table's
--     live branches with assigned people and no rating. Everything else is the 8190 body.
CREATE OR REPLACE FUNCTION app.reward_cycle_readiness(p_cycle uuid,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); chosen uuid; picked jsonb; cycles jsonb; result jsonb;
BEGIN
 IF t IS NULL OR NOT coalesce(app.reward_cycle_readiness_allowed(),false) THEN RETURN NULL; END IF;
 IF p_today IS NULL THEN RAISE EXCEPTION 'The Kuala Lumpur date is required' USING ERRCODE='22004'; END IF;
 -- c0d8f827: one entry per reward year; a cycle of a year opens that year's cycle (app.reward_year_cycle_of, 8170).
 picked:=app.reward_readiness_cycles(p_cycle); cycles:=picked->'cycles'; chosen:=(picked->>'chosen')::uuid;
 IF chosen IS NULL THEN RETURN jsonb_build_object('cycles',cycles,'cycle',NULL); END IF;
 WITH cy AS (SELECT c.id,c.name,c.year,c.opened_at,c.open_reason,p.full_name AS opened_by_name
   FROM public.reward_cycle c LEFT JOIN public.app_user ou ON ou.id=c.opened_by AND ou.tenant_id=c.tenant_id LEFT JOIN public.person p ON p.id=ou.person_id AND p.tenant_id=c.tenant_id
   WHERE c.id=chosen AND c.tenant_id=t),
 -- c0d8f827: the cycle's settings: the window opening date, the route date defaults and the performance year.
 st AS (SELECT s.settings FROM public.reward_cycle_setting s WHERE s.tenant_id=t AND s.cycle_id=chosen),
 win AS (SELECT (SELECT CASE WHEN st.settings->>'windowOpens' ~ '^\d{4}-\d{2}-\d{2}$' THEN (st.settings->>'windowOpens')::date END FROM st) AS d),
 -- c0d8f827: the reward year's live annual reviews (the year's cycle, or another cycle of the year until the merge).
 u AS (SELECT u.id,u.cycle_id,u.company_id,u.status,u.policy,u.snapshot_date,u.preparation_required FROM cy
   JOIN public.reward_cycle yc ON yc.tenant_id=t AND yc.year=cy.year JOIN public.reward_unit u ON u.tenant_id=t AND u.cycle_id=yc.id
   WHERE u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')),
 g AS (SELECT u.id,u.company_id,u.status,u.preparation_required,u.policy,gv.state FROM u LEFT JOIN public.reward_governance gv ON gv.unit_id=u.id AND gv.tenant_id=t),
 -- 3d3b46d4: the per-company owner; c0d8f827: every listed company of the year, a NULL unit for one without a review.
 cf AS MATERIALIZED (SELECT * FROM app.reward_cycle_company_facts(chosen,p_today,NULL,false)),
 co AS (SELECT DISTINCT cf.company_id FROM cf),
 -- c0d8f827: a company's own route dates (its review's cycle, else this cycle), else the cycle's saved defaults.
 kc AS (SELECT DISTINCT ON (k.company_id) k.company_id,k.bu_due,k.bg_due,k.gr_due,k.ctro_due,k.ec_due,k.payroll_due,k.case_due
   FROM public.reward_calendar k JOIN co ON co.company_id=k.company_id
   WHERE k.tenant_id=t AND (k.cycle_id=chosen OR k.cycle_id IN(SELECT u.cycle_id FROM u WHERE u.company_id=k.company_id))
   ORDER BY k.company_id,(k.cycle_id=chosen) DESC,k.updated_at DESC,k.id),
 sd AS (SELECT (st.settings->'due'->>'bu')::date AS bu,(st.settings->'due'->>'bg')::date AS bg,(st.settings->'due'->>'gr')::date AS gr,
   (st.settings->'due'->>'ctro')::date AS ctro,(st.settings->'due'->>'ec')::date AS ec,(st.settings->'due'->>'payroll')::date AS payroll,
   (st.settings->>'caseDecisionBy')::date AS case_due FROM st),
 k0 AS (SELECT co.company_id,
   CASE WHEN kc.company_id IS NULL THEN sd.bu ELSE kc.bu_due END AS bu_due,CASE WHEN kc.company_id IS NULL THEN sd.bg ELSE kc.bg_due END AS bg_due,
   CASE WHEN kc.company_id IS NULL THEN sd.gr ELSE kc.gr_due END AS gr_due,CASE WHEN kc.company_id IS NULL THEN sd.ctro ELSE kc.ctro_due END AS ctro_due,
   CASE WHEN kc.company_id IS NULL THEN sd.ec ELSE kc.ec_due END AS ec_due,CASE WHEN kc.company_id IS NULL THEN sd.payroll ELSE kc.payroll_due END AS payroll_due,
   CASE WHEN kc.company_id IS NULL THEN sd.case_due ELSE kc.case_due END AS case_due
   FROM co LEFT JOIN kc ON kc.company_id=co.company_id LEFT JOIN sd ON true),
 cal AS (SELECT k0.company_id,k0.bu_due,k0.payroll_due,k0.case_due,
   coalesce(k0.bu_due<k0.bg_due AND k0.bg_due<k0.gr_due AND k0.gr_due<k0.ctro_due AND k0.ctro_due<k0.ec_due AND k0.ec_due<k0.payroll_due,false) AS ordered,
   coalesce(k0.case_due<k0.bu_due,false) AS case_before,
   coalesce(k0.bu_due<=(SELECT win.d FROM win),false) AS early
   FROM k0),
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
 signed AS (SELECT s.item_code,s.signed_off_at,p.full_name FROM public.reward_cycle_readiness_signoff s
   LEFT JOIN public.person p ON p.id=s.signed_off_by_person_id AND p.tenant_id=s.tenant_id WHERE s.tenant_id=t AND s.cycle_id=chosen),
 nom AS (SELECT cur.* FROM cur WHERE nullif(btrim(coalesce(cur.recommendation->>'promotionGrade','')),'') IS NOT NULL),
 graded AS (SELECT DISTINCT btrim(cur.source->>'grade') AS grade,cur.policy FROM cur WHERE btrim(coalesce(cur.source->>'grade',''))<>''
   AND coalesce(cur.facts->>'confidentiality','standard')<>'ec'),
 -- 36a2e10b + a40dcebd: the year's YER Branch values (Data Centre, reward_yer_branch) and the Branch performance rating
 -- table (Matrices, reward_branch_rating) replace each review's own branch names, ratings and segments.
 yer AS (SELECT y.employment_id,y.segment,br.id AS branch_id FROM cy JOIN public.reward_yer_branch y ON y.tenant_id=t AND y.reward_year=cy.year
   LEFT JOIN public.reward_branch_rating br ON br.id=y.branch_rating_id AND br.tenant_id=t AND br.archived_at IS NULL),
 rated AS (SELECT br.id,br.rating,(SELECT count(*) FROM public.reward_yer_branch y WHERE y.tenant_id=t AND y.branch_rating_id=br.id) AS headcount
   FROM cy JOIN public.reward_branch_rating br ON br.tenant_id=t AND br.reward_year=cy.year AND br.archived_at IS NULL)
 SELECT jsonb_build_object(
  'cycles',cycles,
  'cycle',(SELECT jsonb_build_object('id',cy.id,'name',cy.name,'year',cy.year,'openedAt',cy.opened_at,'openedByName',cy.opened_by_name,'openReason',cy.open_reason,
    'releasedReview',EXISTS(SELECT 1 FROM g WHERE g.status<>'draft' OR (g.preparation_required AND g.state->'preparation'->>'state'='released'))) FROM cy),
  'companies',(SELECT count(*) FROM co),'reviews',(SELECT count(*) FROM u),
  'reviewedCompanies',(SELECT count(DISTINCT u.company_id) FROM u),
  'companyCeoDue',(SELECT min(cal.bu_due) FROM cal),
  'windowOpens',(SELECT win.d FROM win),
  'performanceYearTo',coalesce((SELECT CASE WHEN st.settings->>'performanceYearTo' ~ '^\d{4}-\d{2}-\d{2}$' THEN st.settings->>'performanceYearTo' END FROM st),
   (SELECT min(coalesce(u.policy->>'performanceYearTo',(u.policy->>'year')||'-12-31')) FROM u)),
  'signoffs',(SELECT coalesce(jsonb_agg(jsonb_build_object('code',signed.item_code,'at',signed.signed_off_at,'byName',signed.full_name) ORDER BY signed.item_code),'[]'::jsonb) FROM signed),
  'facts',jsonb_build_object(
   'c01Bad',(SELECT count(*) FROM cal WHERE NOT cal.ordered),'c01Early',(SELECT count(*) FROM cal WHERE cal.ordered AND cal.early),
   'c01Total',(SELECT count(*) FROM cal),'c01Window',(SELECT win.d FROM win),'c01Payroll',(SELECT max(cal.payroll_due) FROM cal WHERE cal.ordered),
   'c02Bad',(SELECT count(*) FROM cal WHERE NOT cal.case_before),'c02Total',(SELECT count(*) FROM cal),'c02CaseDue',(SELECT max(cal.case_due) FROM cal WHERE cal.case_before),
   'c04Reviews',(SELECT count(*) FROM cf WHERE cf.unit_id IS NOT NULL AND (NOT cf.company_ceo OR NOT cf.bu_ceo)),'c04Total',(SELECT count(*) FROM cf WHERE cf.unit_id IS NOT NULL),
   'c04MissingRoles',(SELECT coalesce(jsonb_agg(missing_roles.role ORDER BY missing_roles.n),'[]'::jsonb) FROM missing_roles),
   'c04Users',(SELECT count(DISTINCT x.user_id) FROM (SELECT seat.user_id FROM seat WHERE seat.active
     UNION SELECT gg.user_id FROM public.reward_group_role_grant gg JOIN actu ON actu.user_id=gg.user_id WHERE gg.tenant_id=t AND gg.active) x),
   'o02',(SELECT count(DISTINCT cf.company_id) FROM cf WHERE NOT (cf.company_ceo AND cf.bu_ceo AND cf.pbp)),'o02Total',(SELECT count(*) FROM co),
   'o04Named',(SELECT count(DISTINCT senior.employment_id) FROM senior),'o04Inactive',(SELECT count(DISTINCT senior.employment_id) FROM senior WHERE senior.inactive),
   'd02',(SELECT count(DISTINCT placed.employment_id) FROM placed WHERE btrim(coalesce(placed.source->>'grade',''))='' OR coalesce((placed.source->>'basicCents')::numeric,0)<=0
     OR placed.source->>'hiredOn' IS NULL OR placed.source->>'confirmedOn' IS NULL OR placed.found IS NULL OR placed.cost_center_id IS NULL
     OR (nullif(btrim(coalesce(placed.org_branch,'')),'') IS NULL AND placed.location_id IS NULL)),
   'd02Total',(SELECT count(DISTINCT placed.employment_id) FROM placed),
   'd03',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE coalesce(elig.facts->>'talent','')='' OR coalesce(elig.facts->>'performance','')=''),
   'd03Total',(SELECT count(DISTINCT elig.employment_id) FROM elig),
   'd05',(SELECT count(DISTINCT elig.employment_id) FROM elig LEFT JOIN yer ON yer.employment_id=elig.employment_id
     WHERE elig.policy->>'bonusStructure'='branch' AND (yer.branch_id IS NULL OR yer.segment IS NULL)),
   'd05Total',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE elig.policy->>'bonusStructure'='branch'),
   'branchCompanies',(SELECT count(DISTINCT u.company_id) FROM u WHERE u.policy->>'bonusStructure'='branch'),
   'd06',(SELECT count(*) FROM nom WHERE char_length(btrim(coalesce(nom.recommendation->>'reason','')))<30),'d06Total',(SELECT count(*) FROM nom),
   'd07',(SELECT count(*) FROM cur WHERE NOT coalesce((cur.facts->>'reviewed')::boolean,false)
     OR cur.source->>'compensationId' IS NULL OR coalesce((cur.source->>'basicCents')::numeric,0)<=0 OR cur.source->>'currency' IS DISTINCT FROM 'MYR'
     OR coalesce(cur.source->>'payMode','') NOT IN('monthly','custom_period')
     OR (coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'='pending')
     OR (coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'='pending')
     OR ((coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'<>'pending' OR coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'<>'pending')
      AND char_length(btrim(coalesce(cur.facts->>'caseReason','')))<10)),
   'd07Total',(SELECT count(*) FROM cur),
   'm01',(SELECT count(DISTINCT graded.grade) FROM graded WHERE NOT (coalesce(graded.policy->'ranges','{}'::jsonb) ? graded.grade)),
   'm01Total',(SELECT count(DISTINCT graded.grade) FROM graded),
   'm05',(SELECT count(*) FROM rated WHERE rated.headcount>0 AND rated.rating IS NULL),
   'm05Total',(SELECT count(*) FROM rated WHERE rated.headcount>0),
   'b02',(SELECT count(DISTINCT cf.company_id) FROM cf WHERE NOT cf.pat),'b02Total',(SELECT count(*) FROM co),
   'b06',(SELECT count(DISTINCT g.company_id) FROM g WHERE jsonb_typeof(g.state->'exemption')='object'
     AND (btrim(coalesce(g.state->'exemption'->>'reason',''))='' OR g.state->'exemption'->>'confirmedBy' IS NULL)),
   'b06Total',(SELECT count(DISTINCT g.company_id) FROM g WHERE jsonb_typeof(g.state->'exemption')='object'),
   'e01',(SELECT count(*) FROM u WHERE NOT coalesce(left(u.policy->>'joinedBefore',4)=u.policy->>'year' AND left(u.policy->>'confirmedBy',4)=u.policy->>'year',false)),
   'e01Total',(SELECT count(*) FROM u),
   'e02',(SELECT count(*) FROM u WHERE NOT coalesce(u.policy->>'blockedFrom'<=u.policy->>'blockedTo'
     AND left(u.policy->>'blockedFrom',4)=u.policy->>'year' AND left(u.policy->>'blockedTo',4)=u.policy->>'year',false)),
   'e02Total',(SELECT count(*) FROM u),
   'g01',(SELECT count(DISTINCT g.company_id) FROM g LEFT JOIN public.reward_unit_setup s ON s.unit_id=g.id AND s.tenant_id=t
     WHERE g.preparation_required AND (jsonb_typeof(g.state->'inputs') IS DISTINCT FROM 'object'
      OR coalesce((g.state->'inputs'->>'targetCents')::numeric,0)<=0
      OR (g.state->'inputs'->>'actualCents' IS NULL AND g.state->'inputs'->>'forecastCents' IS NULL)
      OR coalesce(s.pool_recalculation_required,false))),
   'g01Total',(SELECT count(DISTINCT g.company_id) FROM g WHERE g.preparation_required),
   'companies',(SELECT count(*) FROM co),'reviewedCompanies',(SELECT count(DISTINCT u.company_id) FROM u))) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
