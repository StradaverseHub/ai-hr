-- Boards e19d105a (Data Centre), 112d05a0 (PIP and ER decided before release) and 5cbc73b6 (Matrices and salary
-- structure overrides). Additive only: two new append-only tables (RLS on, no policy, no ai_hr_app table grant), one
-- bulk-job kind and nine functions. No existing table, row, policy, function or grant changes; no backfill.
--
-- 1. Data check certification: one row per Certify press for a cycle. A row is never deleted; its only change is the
--    one-time clearing stamp (cleared_at, cleared_reason) when a refresh of the cycle was applied. A certification is
--    current only while its data digest equals the cycle's live digest, so any later change of a reviewed person's
--    source or facts clears it without a writer.
CREATE TABLE public.reward_data_certification(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 certified_by uuid NOT NULL REFERENCES public.app_user(id),
 certified_by_person_id uuid REFERENCES public.person(id),
 certified_at timestamp with time zone NOT NULL DEFAULT now(),
 data_digest text NOT NULL CHECK(data_digest ~ '^[a-f0-9]{32}$'),
 companies integer NOT NULL CHECK(companies>=0),
 people integer NOT NULL CHECK(people>=0),
 cleared_at timestamp with time zone,
 cleared_reason text CHECK(cleared_reason IN('refresh','recertified')),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id),
 CHECK((cleared_at IS NULL)=(cleared_reason IS NULL))
);
--> statement-breakpoint
CREATE INDEX reward_data_certification_cycle_idx ON public.reward_data_certification(tenant_id,cycle_id,certified_at DESC);
--> statement-breakpoint
ALTER TABLE public.reward_data_certification ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_data_certification FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 2. Matrices owner for the values that have no library of their own: the group merit matrix (talent rating x range
--    position, kind 'merit', group scope only) and the agreed company or business-unit salary-structure overrides
--    (kind 'salary_override'). The group salary structure and the bonus months and branch factors stay in
--    reward_library / reward_library_version (ADR 0137). Append-only: each save or reset is a new revision of its
--    (year, kind, scope); the latest revision is current, and data NULL means the scope's override was removed.
CREATE TABLE public.reward_matrix_version(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 year integer NOT NULL CHECK(year BETWEEN 2000 AND 2200),
 kind text NOT NULL CHECK(kind IN('merit','salary_override')),
 scope_kind text NOT NULL CHECK(scope_kind IN('group','business_unit','company')),
 scope_id uuid,
 revision integer NOT NULL CHECK(revision>0),
 data jsonb CHECK(data IS NULL OR jsonb_typeof(data)='object'),
 action text NOT NULL CHECK(action IN('saved','reset','removed')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 4000),
 created_by uuid NOT NULL REFERENCES public.app_user(id),
 created_by_person_id uuid REFERENCES public.person(id),
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 CHECK((scope_kind='group')=(scope_id IS NULL)),
 CHECK(kind<>'merit' OR scope_kind='group'),
 CHECK(kind<>'salary_override' OR scope_kind<>'group'),
 CHECK((action='removed')=(data IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX reward_matrix_version_revision ON public.reward_matrix_version(tenant_id,year,kind,scope_kind,coalesce(scope_id,'00000000-0000-0000-0000-000000000000'::uuid),revision);
--> statement-breakpoint
ALTER TABLE public.reward_matrix_version ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_matrix_version FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 3. The cycle refresh from Employee Core as one background job (packs/rewards/cycle-refresh-job.ts, default lane).
--    mode 'preview' records each not-yet-released review's refresh plan; mode 'apply' applies exactly that plan.
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES('reward_cycle_refresh',NULL,'tenant','{"cycleId":"string","mode":"string","previewJobId":"string?"}'::jsonb,4096,false);
--> statement-breakpoint
-- 4. The data blockers of a set of reviews: one row per (entry, problem) for every person still in the review. One
--    owner for the Data check page, the release gate and readiness D07. Internal: no EXECUTE for ai_hr_app; every
--    caller is a definer below that checks its own authority first. No salary, award or identity value leaves it:
--    basic pay is tested for presence only, and duplicates compare names and dates of birth inside the function.
--    Codes: grade, basic, hire, confirmation (not while still within probation), department, branch, costCentre (missing);
--    gradeCode, departmentCode, branchCode, costCentreCode (not an active System Label available to the company);
--    duplicate (the same person twice in the cycle, or two people with the same normalised name and date of birth);
--    case (a PIP or ER case not decided, or decided without a reason of 10 characters).
CREATE FUNCTION app.reward_data_issues(p_units uuid[]) RETURNS TABLE(unit_id uuid,entry_id uuid,employment_id uuid,code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH u AS (SELECT u.id,u.company_id,u.cycle_id,u.snapshot_date FROM public.reward_unit u
   WHERE u.tenant_id=app.current_tenant_id() AND u.id=ANY(p_units) AND u.deleted_at IS NULL),
 cur AS (SELECT x.id,x.unit_id,x.employment_id,x.source,x.facts,u.company_id,u.cycle_id,u.snapshot_date FROM public.reward_entry x JOIN u ON u.id=x.unit_id
   WHERE x.tenant_id=app.current_tenant_id() AND x.source->>'leftOn' IS NULL),
 placed AS (SELECT cur.*,e.org_branch,e.probation_end_date,e.person_id AS e_person,coalesce(e.company_id,cur.company_id) AS label_company,a.found,a.department_id,a.cost_center_id,a.location_id,
   g.id AS grade_row,g.archived_at AS grade_archived,g.scope_company_ids AS grade_scope,
   d.id AS dept_row,d.archived_at AS dept_archived,d.is_global AS dept_global,d.company_id AS dept_company,
   cc.id AS cc_row,cc.archived_at AS cc_archived,cc.is_global AS cc_global,cc.company_id AS cc_company
   FROM cur LEFT JOIN public.employment e ON e.id=cur.employment_id AND e.tenant_id=app.current_tenant_id()
   LEFT JOIN LATERAL (SELECT true AS found,a.department_id,a.cost_center_id,a.location_id FROM public.assignment a
    WHERE a.tenant_id=app.current_tenant_id() AND a.employment_id=cur.employment_id AND a.superseded_at IS NULL
     AND a.valid_from<=cur.snapshot_date AND (a.valid_to IS NULL OR a.valid_to>cur.snapshot_date) ORDER BY a.valid_from DESC LIMIT 1) a ON true
   LEFT JOIN LATERAL (SELECT g.id,g.archived_at,g.scope_company_ids FROM public.job_grade g WHERE g.tenant_id=app.current_tenant_id()
    AND CASE WHEN cur.source->>'gradeId' ~ '^[0-9a-fA-F-]{36}$' THEN g.id=(cur.source->>'gradeId')::uuid
     ELSE g.archived_at IS NULL AND upper(regexp_replace(g.code,'^JG\s*','','i'))=upper(btrim(coalesce(cur.source->>'grade',''))) END
    ORDER BY g.archived_at NULLS FIRST LIMIT 1) g ON true
   LEFT JOIN public.department d ON d.id=a.department_id AND d.tenant_id=app.current_tenant_id()
   LEFT JOIN public.cost_center cc ON cc.id=a.cost_center_id AND cc.tenant_id=app.current_tenant_id()),
 checked AS (SELECT p.unit_id,p.id,p.employment_id,c.code FROM placed p CROSS JOIN LATERAL (VALUES
   ('grade',btrim(coalesce(p.source->>'grade',''))=''),
   ('basic',p.source->>'compensationId' IS NULL OR coalesce((p.source->>'basicCents')::numeric,0)<=0 OR p.source->>'currency' IS DISTINCT FROM 'MYR'
     OR coalesce(p.source->>'payMode','') NOT IN('monthly','custom_period')),
   ('hire',coalesce(p.source->>'hiredOn','')=''),
   ('confirmation',coalesce(p.source->>'confirmedOn','')='' AND NOT coalesce(p.probation_end_date>=p.snapshot_date,false)),
   ('department',p.found IS NULL OR p.department_id IS NULL),
   ('branch',nullif(btrim(coalesce(p.org_branch,'')),'') IS NULL AND p.location_id IS NULL),
   ('costCentre',p.found IS NULL OR p.cost_center_id IS NULL),
   ('gradeCode',btrim(coalesce(p.source->>'grade',''))<>'' AND (p.grade_row IS NULL OR p.grade_archived IS NOT NULL
     OR (p.grade_scope IS NOT NULL AND cardinality(p.grade_scope)>0 AND NOT p.label_company=ANY(p.grade_scope)))),
   ('departmentCode',p.dept_row IS NOT NULL AND (p.dept_archived IS NOT NULL OR (NOT p.dept_global AND p.dept_company<>p.label_company
     AND NOT EXISTS(SELECT 1 FROM public.label_company_assignment l WHERE l.tenant_id=app.current_tenant_id() AND l.label_kind='department' AND l.label_id=p.dept_row AND l.company_id=p.label_company)))),
   ('costCentreCode',p.cc_row IS NOT NULL AND (p.cc_archived IS NOT NULL OR (NOT p.cc_global AND p.cc_company<>p.label_company
     AND NOT EXISTS(SELECT 1 FROM public.label_company_assignment l WHERE l.tenant_id=app.current_tenant_id() AND l.label_kind='cost_center' AND l.label_id=p.cc_row AND l.company_id=p.label_company)))),
   ('branchCode',nullif(btrim(coalesce(p.org_branch,'')),'') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.profile_option o WHERE o.tenant_id=app.current_tenant_id()
     AND o.category='branch' AND o.value=p.org_branch AND o.is_active AND (o.scope_company_ids IS NULL OR cardinality(o.scope_company_ids)=0 OR p.label_company=ANY(o.scope_company_ids)))),
   ('case',(coalesce((p.facts->>'erCase')::boolean,false) AND coalesce(p.facts->>'erDecision','pending')='pending')
     OR (coalesce((p.facts->>'pipCase')::boolean,false) AND coalesce(p.facts->>'pipDecision','pending')='pending')
     OR ((coalesce((p.facts->>'erCase')::boolean,false) OR coalesce((p.facts->>'pipCase')::boolean,false)) AND char_length(btrim(coalesce(p.facts->>'caseReason','')))<10))
  ) c(code,bad) WHERE c.bad),
 -- Duplicates are compared across every live review of the same cycles, so a person counted in two companies is found.
 peers AS (SELECT x.id,x.unit_id,x.employment_id,ru.cycle_id,coalesce(e.person_id,(x.source->>'personId')::uuid) AS person_id,
   lower(regexp_replace(coalesce(pp.full_name,x.source->>'name',''),'[^[:alnum:]]','','g')) AS name_key,pp.date_of_birth
   FROM public.reward_entry x JOIN public.reward_unit ru ON ru.id=x.unit_id AND ru.tenant_id=x.tenant_id
   LEFT JOIN public.employment e ON e.id=x.employment_id AND e.tenant_id=x.tenant_id
   LEFT JOIN public.person pp ON pp.id=e.person_id AND pp.tenant_id=x.tenant_id
   WHERE x.tenant_id=app.current_tenant_id() AND ru.deleted_at IS NULL AND ru.kind='annual' AND ru.status NOT IN('withdrawn','rejected')
    AND ru.cycle_id IN(SELECT u.cycle_id FROM u) AND x.source->>'leftOn' IS NULL),
 dup AS (SELECT z.unit_id,z.id,z.employment_id FROM (SELECT peers.*,count(*) OVER (PARTITION BY peers.cycle_id,peers.person_id) AS by_person,
    CASE WHEN peers.date_of_birth IS NOT NULL AND peers.name_key<>'' THEN count(*) OVER (PARTITION BY peers.cycle_id,peers.name_key,peers.date_of_birth) END AS by_name
   FROM peers) z WHERE (z.by_person>1 OR z.by_name>1) AND z.unit_id=ANY(p_units))
 SELECT checked.unit_id,checked.id,checked.employment_id,checked.code FROM checked
 UNION ALL SELECT dup.unit_id,dup.id,dup.employment_id,'duplicate' FROM dup
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_issues(uuid[]) FROM PUBLIC;
--> statement-breakpoint
-- 5. The cycle's data digest: every live annual review's people with their source and facts, in entry order. Internal.
CREATE FUNCTION app.reward_data_digest(p_cycle uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT md5(coalesce(string_agg(x.id::text||':'||md5(x.source::text||'|'||x.facts::text),',' ORDER BY x.id),''))
 FROM public.reward_entry x JOIN public.reward_unit u ON u.id=x.unit_id AND u.tenant_id=x.tenant_id
 WHERE x.tenant_id=app.current_tenant_id() AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_digest(uuid) FROM PUBLIC;
--> statement-breakpoint
-- 6. The Data check page (Reward Desk > Configuration > Data Centre > Data check): one statement for a cycle, whatever
--    the number of companies or people. Reviews shown: annual, live, not uploaded, where the viewer holds Group Rewards
--    with data.check or the PBP seat, and review.view (the existing rewardPrelaunchDataCheck predicate). People shown:
--    never the viewer's own record; for anyone but Group Rewards only validated standard-confidentiality people outside
--    the EC direct reports (the existing filter). Returns the cycles, companies with headcounts and blocker counts, the
--    tiles, the PIP / ER decision strip, one page of people with their eligibility tags (the engine's increment and bonus
--    reasons, packs/rewards/engine.ts, mirrored here and pinned by test/reward-data-centre.test.ts), flags and case
--    decision, and up to 200 blockers. Whole-group Group Rewards also get the cycle's data digest and certification.
--    No salary, budget, award or recommendation value is selected. NULL without access.
CREATE FUNCTION app.reward_data_check(p_cycle uuid,p_business_unit uuid,p_company uuid,p_filter text,p_query text,p_offset integer,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); me uuid:=app.current_user_id(); my_person uuid; chosen uuid; cycles jsonb; result jsonb; can_act boolean;
 vis_units uuid[]; gr_units uuid[]; cycle_units uuid[]; scope_units uuid[];
 lim integer:=least(greatest(coalesce(p_limit,50),1),200); off integer:=least(greatest(coalesce(p_offset,0),0),1000000);
 q text:=nullif(lower(btrim(coalesce(p_query,''))),''); f text:=CASE WHEN p_filter IN('out','tag','blockers','cases') THEN p_filter ELSE 'all' END;
BEGIN
 IF t IS NULL OR me IS NULL THEN RETURN NULL; END IF;
 SELECT au.person_id INTO my_person FROM public.app_user au WHERE au.id=me AND au.tenant_id=t;
 can_act:=coalesce(app.reward_cycle_readiness_allowed(),false);
 SELECT array_agg(v.id),array_agg(v.id) FILTER(WHERE v.gr) INTO vis_units,gr_units FROM (
  SELECT u.id,('gr'=ANY(r.roles) AND app.reward_capability(u.id,'data.check')) AS gr,'pbp'=ANY(r.roles) AS pbp
  FROM public.reward_unit u CROSS JOIN LATERAL (SELECT array(SELECT app.reward_roles(u.id)) AS roles) r
  WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
   AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t)) v
 WHERE (v.gr OR v.pbp) AND app.reward_capability(v.id,'review.view');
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
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_check(uuid,uuid,uuid,text,text,integer,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_check(uuid,uuid,uuid,text,text,integer,integer) TO ai_hr_app;
--> statement-breakpoint
-- 7. The cycle's certification state for whole-group Group Rewards (the Data check and readiness D07): the blockers of
--    every live annual review of the cycle, the live digest and the latest certification, current only while its digest
--    equals the live one and it was not cleared. NULL for anyone else.
CREATE FUNCTION app.reward_data_certification_state(p_cycle uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); units uuid[]; live text; last record; blockers integer;
BEGIN
 IF t IS NULL OR p_cycle IS NULL OR NOT coalesce(app.reward_cycle_readiness_allowed(),false) THEN RETURN NULL; END IF;
 SELECT array_agg(u.id) INTO units FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL
  AND u.status NOT IN('withdrawn','rejected') AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t);
 SELECT count(*) INTO blockers FROM app.reward_data_issues(coalesce(units,'{}'));
 live:=app.reward_data_digest(p_cycle);
 SELECT c.certified_at,c.data_digest,c.cleared_at,c.cleared_reason,p.full_name INTO last FROM public.reward_data_certification c
  LEFT JOIN public.person p ON p.id=c.certified_by_person_id AND p.tenant_id=c.tenant_id
  WHERE c.tenant_id=t AND c.cycle_id=p_cycle ORDER BY c.certified_at DESC,c.id DESC LIMIT 1;
 RETURN jsonb_build_object('blockers',blockers,'digest',live,
  'certified',last.certified_at IS NOT NULL AND last.cleared_at IS NULL AND last.data_digest=live,
  'certifiedAt',last.certified_at,'certifiedByName',last.full_name,
  'cleared',CASE WHEN last.certified_at IS NULL THEN NULL WHEN last.cleared_at IS NOT NULL THEN last.cleared_reason WHEN last.data_digest<>live THEN 'data-changed' END);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_certification_state(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_certification_state(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 8. Certify: whole-group Group Rewards only, serialised on the cycle row, refused while any blocker exists or when the
--    data changed since the page was read (p_digest). Appends one row and returns it; an already current certification
--    of the same digest returns false. The caller records the reward_config_change row in the same transaction.
CREATE FUNCTION app.reward_data_certify(p_cycle uuid,p_digest text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; state jsonb; units integer; people integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_cycle_readiness_allowed(),false) THEN RAISE EXCEPTION 'reward-data-certify-forbidden' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'reward-data-certify-not-found' USING ERRCODE='P0002'; END IF;
 SELECT au.person_id INTO actor_person FROM public.app_user au WHERE au.id=actor AND au.tenant_id=t;
 state:=app.reward_data_certification_state(p_cycle);
 IF (state->>'blockers')::integer>0 THEN RAISE EXCEPTION 'reward-data-certify-blockers' USING ERRCODE='P0001'; END IF;
 IF p_digest IS DISTINCT FROM state->>'digest' THEN RAISE EXCEPTION 'reward-data-certify-changed' USING ERRCODE='40001'; END IF;
 IF coalesce((state->>'certified')::boolean,false) THEN RETURN false; END IF;
 UPDATE public.reward_data_certification SET cleared_at=now(),cleared_reason='recertified' WHERE tenant_id=t AND cycle_id=p_cycle AND cleared_at IS NULL;
 SELECT count(DISTINCT u.company_id),count(x.id) INTO units,people FROM public.reward_unit u LEFT JOIN public.reward_entry x ON x.unit_id=u.id AND x.tenant_id=u.tenant_id AND x.source->>'leftOn' IS NULL
  WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected');
 INSERT INTO public.reward_data_certification(tenant_id,cycle_id,certified_by,certified_by_person_id,data_digest,companies,people)
  VALUES(t,p_cycle,actor,actor_person,state->>'digest',units,people);
 RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_certify(uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_certify(uuid,text) TO ai_hr_app;
--> statement-breakpoint
-- 9. Clear the cycle's certification after an applied refresh (the cycle refresh job's finalize). Whole-group Group
--    Rewards; returns whether a current certification was cleared.
CREATE FUNCTION app.reward_data_certification_clear(p_cycle uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); n integer;
BEGIN
 IF t IS NULL OR NOT coalesce(app.reward_cycle_readiness_allowed(),false) THEN RAISE EXCEPTION 'reward-data-certify-forbidden' USING ERRCODE='42501'; END IF;
 UPDATE public.reward_data_certification SET cleared_at=now(),cleared_reason='refresh' WHERE tenant_id=t AND cycle_id=p_cycle AND cleared_at IS NULL;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n>0;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_certification_clear(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_certification_clear(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 10. The release gate: the number of data blockers of one review, for a Group Rewards holder of the review (NULL for
--     anyone else). Release to the Company CEO refuses while it is above zero (packs/rewards/service.ts), beside the
--     7630 cycle-open gate.
CREATE FUNCTION app.reward_unit_data_blockers(p_unit uuid) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF app.current_tenant_id() IS NULL OR p_unit IS NULL OR NOT EXISTS(SELECT 1 FROM app.reward_roles(p_unit) r WHERE r='gr') THEN RETURN NULL; END IF;
 RETURN (SELECT count(*)::integer FROM app.reward_data_issues(ARRAY[p_unit]));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_unit_data_blockers(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_unit_data_blockers(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 11. Matrices: read the current merit matrix and salary-structure overrides of a year (the latest revision per scope),
--     with the scope labels, for the Salary Structures / Bonus Matrices viewers (app.reward_config_page_allowed, 5600).
--     NULL without the view right.
CREATE FUNCTION app.reward_matrices(p_year integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); merit_view boolean; salary_view boolean;
BEGIN
 IF t IS NULL OR p_year IS NULL THEN RETURN NULL; END IF;
 merit_view:=coalesce(app.reward_config_page_allowed(NULL,'bonus.view','library_view'),false);
 salary_view:=coalesce(app.reward_config_page_allowed(NULL,'salary.view','library_view'),false);
 IF NOT merit_view AND NOT salary_view THEN RETURN NULL; END IF;
 RETURN (WITH latest AS (SELECT DISTINCT ON (v.kind,v.scope_kind,v.scope_id) v.kind,v.scope_kind,v.scope_id,v.revision,v.data,v.action,v.created_at,p.full_name
   FROM public.reward_matrix_version v LEFT JOIN public.person p ON p.id=v.created_by_person_id AND p.tenant_id=v.tenant_id
   WHERE v.tenant_id=t AND v.year=p_year AND (v.kind='merit' AND merit_view OR v.kind='salary_override' AND salary_view)
   ORDER BY v.kind,v.scope_kind,v.scope_id,v.revision DESC)
  SELECT jsonb_build_object('meritView',merit_view,'salaryView',salary_view,
   'merit',(SELECT jsonb_build_object('data',l.data,'revision',l.revision,'action',l.action,'at',l.created_at,'byName',l.full_name) FROM latest l WHERE l.kind='merit'),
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
-- 12. Matrices: append one revision. Manage right of the page that owns the value (bonus.view for the merit matrix,
--     salary.view for an override) and Group Rewards. Values are validated by the library service
--     (packs/rewards/libraries.ts) before this call; the definer checks shape, scope and authority. Serialised per
--     (tenant, year, kind, scope); returns the new revision. The caller records the reward_config_change row.
CREATE FUNCTION app.reward_matrix_save(p_year integer,p_kind text,p_scope_kind text,p_scope_id uuid,p_data jsonb,p_action text,p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; next_revision integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_actor_holds_role('gr'),false)
  OR NOT coalesce(app.reward_config_page_allowed(NULL,CASE WHEN p_kind='merit' THEN 'bonus.view' ELSE 'salary.view' END,'manage'),false)
 THEN RAISE EXCEPTION 'reward-matrix-forbidden' USING ERRCODE='42501'; END IF;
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
