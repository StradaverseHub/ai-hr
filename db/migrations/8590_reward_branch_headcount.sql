-- Board 6035dd7a (owner-approved plan of 7 December 2026, revision 1): the Branch performance rating table's Headcount
-- is counted from employee records, by company first and then by YER Branch. docs/adr/2026-11-30-reward-desk-data-centre-
-- matrices.md (amendment of 8 December 2026) records the decision; it amends the 5 December amendment's point 1 (Data
-- Centre alone holds the YER Branch). Built on 8290 (boards 36a2e10b + a40dcebd) and 8410 (boards 5932fc04 + 8144aa3b).
--
-- One owner per fact, unchanged: Employee Core owns each employment's company (effective-dated through
-- assignment.company_id, else employment.company_id: core/employment-company.ts) and its Branch (employment.org_branch,
-- System Labels › Branch); the Branch performance rating table owns the year's branches; Data Centre's YER Branch section
-- owns each person's YER Branch and segment for the year. New, derived only (nothing stored): a person's YER Branch is
-- their live Data Centre value for the year, else the live row of their own company whose code (or System Labels value)
-- is the Branch on their employee record. A code match wins over a System Labels match.
--
-- The people counted (app.reward_branch_people): every employment active on the count date (hired by then, not voided
-- or import-pending, and no resignation, last working or termination date before it) whose company on that date is a
-- "branch-factor company" (a company with at least one live row in the year's table). The count date is 31 December of
-- the reward year, or today in Kuala Lumpur when that is earlier ("Provisional"). One set-based statement; no per-company,
-- per-branch or per-person loop.
--
-- Changed readers, each still one statement: the table read (headcount, Bonus-eligible, untagged, cross-company, the
-- reconciliation and the count date), the YER Branch section and its population (every active employee of the
-- branch-factor companies, not only the people of a review), the review's branch facts (pricing) and the Cycle readiness
-- D05 / M05. New: the side panel's keyset page of the people counted. The YER Branch save and copy also return each
-- branch's headcount before and after (for Activity). The review revision is not moved by a change on the employee record
-- (an accepted gap: its figures are read from the tables each time).
--
-- No table, column, index, policy, grant change to existing objects or data change; no backfill; no Access-exclusive
-- lock (CREATE OR REPLACE / CREATE FUNCTION only). Every function below is owned by the migration owner (as in 8290).

-- 1. The people a reward year's headcount counts, as at p_ref, with their resolved YER Branch. Internal.
CREATE FUNCTION app.reward_branch_people(p_year integer,p_ref date)
 RETURNS TABLE(employment_id uuid,company_id uuid,branch_id uuid,source text,dc_branch_id uuid,record_branch_id uuid,cross_company boolean,segment text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH t AS MATERIALIZED (SELECT app.current_tenant_id() AS id),
 live AS MATERIALIZED (SELECT br.id,br.company_id,lower(btrim(br.code)) AS code,lower(btrim(o.value)) AS label
   FROM t JOIN public.reward_branch_rating br ON br.tenant_id=t.id AND br.reward_year=p_year AND br.archived_at IS NULL
   LEFT JOIN public.profile_option o ON o.id=br.system_label_id AND o.tenant_id=t.id),
 co AS MATERIALIZED (SELECT DISTINCT live.company_id FROM live),
 cand AS MATERIALIZED (SELECT e.id,e.company_id,nullif(lower(btrim(coalesce(e.org_branch,''))),'') AS org_branch
   FROM t JOIN public.employment e ON e.tenant_id=t.id
   WHERE p_ref IS NOT NULL AND e.voided_at IS NULL AND e.import_pending_attempt_id IS NULL AND e.hired_on<=p_ref
    AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR least(e.resignation_date,e.last_working_date,e.terminated_on)>=p_ref)
    AND (e.company_id IN (SELECT co.company_id FROM co)
     OR e.id IN (SELECT a.employment_id FROM public.assignment a JOIN t ON a.tenant_id=t.id WHERE a.superseded_at IS NULL AND a.company_id IN (SELECT co.company_id FROM co)))),
 -- The company on p_ref: the dated assignment's company, else the employment's (the employment-company rule).
 dated AS MATERIALIZED (SELECT c.id,coalesce(a.company_id,c.company_id) AS company_id,c.org_branch FROM cand c
   LEFT JOIN LATERAL (SELECT a.company_id FROM public.assignment a JOIN t ON a.tenant_id=t.id WHERE a.employment_id=c.id AND a.superseded_at IS NULL
    AND a.valid_from<=p_ref AND (a.valid_to IS NULL OR a.valid_to>p_ref) ORDER BY a.valid_from DESC LIMIT 1) a ON true
   WHERE coalesce(a.company_id,c.company_id) IN (SELECT co.company_id FROM co)),
 rec AS (SELECT DISTINCT ON (d.id) d.id,l.id AS branch_id FROM dated d JOIN live l ON l.company_id=d.company_id AND (l.code=d.org_branch OR l.label=d.org_branch)
   WHERE d.org_branch IS NOT NULL ORDER BY d.id,(l.code=d.org_branch) DESC,l.id)
 SELECT d.id,d.company_id,coalesce(dc.id,rec.branch_id),CASE WHEN dc.id IS NOT NULL THEN 'datacentre' WHEN rec.branch_id IS NOT NULL THEN 'employee_record' END,
  dc.id,rec.branch_id,coalesce(dc.company_id<>d.company_id,false),y.segment
 FROM dated d CROSS JOIN t LEFT JOIN public.reward_yer_branch y ON y.tenant_id=t.id AND y.employment_id=d.id AND y.reward_year=p_year
 LEFT JOIN live dc ON dc.id=y.branch_rating_id LEFT JOIN rec ON rec.id=d.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_people(integer,date) FROM PUBLIC;
--> statement-breakpoint
-- 2. The same people with whether each is bonus-eligible: in their company's branch-factor review of the year and
--    passing its basics (the 8290 YER population rule: not left, not serving notice, confirmed by the review's cut-off,
--    not on the senior plan, not EC confidential), with no active IR / ER case for the year. NULL (and reason
--    'no_review') when the company has no branch-factor review for the year: the dates come from the review. Internal.
CREATE FUNCTION app.reward_branch_eligibility(p_year integer,p_ref date)
 RETURNS TABLE(employment_id uuid,company_id uuid,branch_id uuid,source text,cross_company boolean,segment text,eligible boolean,reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH t AS MATERIALIZED (SELECT app.current_tenant_id() AS id),
 bp AS MATERIALIZED (SELECT * FROM app.reward_branch_people(p_year,p_ref)),
 units AS MATERIALIZED (SELECT u.id,u.company_id,u.policy,u.updated_at FROM t JOIN public.reward_unit u ON u.tenant_id=t.id
   WHERE u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected') AND u.policy->>'year'=p_year::text AND u.policy->>'bonusStructure'='branch'),
 ent AS (SELECT DISTINCT ON (e.employment_id) e.employment_id,un.company_id,e.source,e.facts,un.policy
   FROM units un JOIN public.reward_entry e ON e.unit_id=un.id JOIN t ON e.tenant_id=t.id
   WHERE e.employment_id IN (SELECT bp.employment_id FROM bp) ORDER BY e.employment_id,un.updated_at DESC,un.id),
 er AS (SELECT DISTINCT c.employment_id FROM t JOIN public.reward_er_case c ON c.tenant_id=t.id WHERE c.reward_year=p_year AND c.status='active'),
 why AS (SELECT bp.*,CASE
   WHEN NOT EXISTS(SELECT 1 FROM units WHERE units.company_id=bp.company_id) THEN 'no_review'
   WHEN ent.employment_id IS NULL OR ent.company_id<>bp.company_id THEN 'not_in_review'
   WHEN ent.source->>'leftOn' IS NOT NULL THEN 'left'
   WHEN coalesce((ent.source->>'notice')::boolean,false) THEN 'notice'
   WHEN ent.source->>'confirmedOn' IS NULL OR NOT coalesce(ent.source->>'confirmedOn'<=ent.policy->>'confirmedBy',false) THEN 'not_confirmed'
   WHEN coalesce((ent.facts->>'seniorPlan')::boolean,false) THEN 'senior'
   WHEN coalesce(ent.facts->>'confidentiality','standard')='ec' THEN 'ec'
   WHEN er.employment_id IS NOT NULL THEN 'er_case' END AS reason
  FROM bp LEFT JOIN ent ON ent.employment_id=bp.employment_id LEFT JOIN er ON er.employment_id=bp.employment_id)
 SELECT why.employment_id,why.company_id,why.branch_id,why.source,why.cross_company,why.segment,CASE WHEN why.reason='no_review' THEN NULL ELSE why.reason IS NULL END,why.reason FROM why
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_eligibility(integer,date) FROM PUBLIC;
--> statement-breakpoint
-- 3. The Matrices read with the count date given by the caller (today in Kuala Lumpur, the HR date owner). The 8290 body
--    with the marked changes (6035dd7a): headcount and Bonus-eligible per branch from app.reward_branch_eligibility in one
--    grouped read; the count date, Provisional / Final, untagged people, people whose Data Centre value names another
--    company's branch, every active person of the branch-factor companies and the reconciliation. NULL without view rights.
CREATE FUNCTION app.reward_branch_ratings(p_year integer,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); final_on date; ref date;
BEGIN
 IF t IS NULL OR p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 OR p_today IS NULL OR NOT coalesce(app.reward_branch_rating_viewer(),false) THEN RETURN NULL; END IF;
 final_on:=make_date(p_year,12,31); ref:=least(p_today,final_on);
 RETURN (WITH hp AS MATERIALIZED (SELECT * FROM app.reward_branch_eligibility(p_year,ref)),
  -- 6035dd7a: per branch, the people of its own company whose YER Branch it is.
  hc AS (SELECT hp.branch_id,count(*)::integer AS headcount,count(*) FILTER (WHERE hp.eligible)::integer AS eligible
   FROM hp WHERE hp.branch_id IS NOT NULL AND NOT hp.cross_company GROUP BY hp.branch_id),
  rvco AS (SELECT DISTINCT u.company_id FROM public.reward_unit u WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
   AND u.policy->>'year'=p_year::text AND u.policy->>'bonusStructure'='branch'),
  rows AS (SELECT br.*,c.legal_name AS company,o.value AS label_value,o.label AS label_name,sp.full_name AS supplied_name,
    CASE WHEN br.archived_at IS NULL THEN coalesce(hc.headcount,0) ELSE 0 END AS headcount,
    CASE WHEN br.archived_at IS NULL AND br.company_id IN (SELECT rvco.company_id FROM rvco) THEN coalesce(hc.eligible,0) END AS bonus_eligible
   FROM public.reward_branch_rating br JOIN public.company c ON c.id=br.company_id AND c.tenant_id=t
   LEFT JOIN public.profile_option o ON o.id=br.system_label_id AND o.tenant_id=t LEFT JOIN public.person sp ON sp.id=br.supplied_by_person_id AND sp.tenant_id=t
   LEFT JOIN hc ON hc.branch_id=br.id
   WHERE br.tenant_id=t AND br.reward_year=p_year ORDER BY br.archived_at IS NOT NULL,lower(br.code),br.id LIMIT 2000),
  used AS (SELECT DISTINCT y.branch_rating_id FROM public.reward_yer_branch y JOIN public.reward_branch_rating br ON br.id=y.branch_rating_id AND br.tenant_id=t
   WHERE y.tenant_id=t AND y.reward_year=p_year AND br.archived_at IS NOT NULL)
 SELECT jsonb_build_object('year',p_year,'canManage',coalesce(app.reward_merit_matrix_manage(),false),
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'code',r.code,'name',r.name,'companyId',r.company_id,'company',r.company,
    'systemLabelId',r.system_label_id,'systemLabel',r.label_value,'rating',r.rating,'suppliedByPersonId',r.supplied_by_person_id,'suppliedByName',r.supplied_name,
    'suppliedOn',r.supplied_on,'note',r.note,'archived',r.archived_at IS NOT NULL,'revision',r.revision,'headcount',r.headcount,'bonusEligible',r.bonus_eligible)),'[]'::jsonb) FROM rows r),
  'checks',jsonb_build_object(
   'unrated',(SELECT count(*) FROM rows r WHERE r.archived_at IS NULL AND r.rating IS NULL),
   'unratedWithStaff',(SELECT count(*) FROM rows r WHERE r.archived_at IS NULL AND r.rating IS NULL AND r.headcount>0),
   'missing',(SELECT count(*) FROM used),
   'empty',(SELECT count(*) FROM rows r WHERE r.archived_at IS NULL AND r.headcount=0)),
  -- 6035dd7a: the count and its reconciliation (branch headcount + untagged = every active person of the branch-factor
  -- companies; a Data Centre value naming another company's branch is counted on neither side, so the two differ).
  'count',jsonb_build_object('refDate',ref,'finalOn',final_on,'provisional',p_today<final_on,
   'total',(SELECT count(*) FROM hp),'untagged',(SELECT count(*) FROM hp WHERE hp.branch_id IS NULL),
   'crossCompany',(SELECT count(*) FROM hp WHERE hp.branch_id IS NOT NULL AND hp.cross_company),
   'tagged',(SELECT coalesce(sum(hc.headcount),0) FROM hc),
   'fromRecord',(SELECT count(*) FROM hp WHERE hp.source='employee_record'),
   'companies',(SELECT count(DISTINCT hp.company_id) FROM hp)),
  'labels',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'value',o.value,'label',o.label) ORDER BY o.sort_order,o.label,o.id),'[]'::jsonb)
   FROM (SELECT * FROM public.profile_option o WHERE o.tenant_id=t AND o.category='branch' AND o.is_active ORDER BY o.sort_order,o.label,o.id LIMIT 500) o),
  'companies',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.legal_name,'branchFactor',c.id IN(SELECT rvco.company_id FROM rvco)) ORDER BY c.legal_name,c.id),'[]'::jsonb)
   FROM public.company c WHERE c.tenant_id=t AND c.archived_at IS NULL),
  'pbps',(SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('personId',p.id,'name',p.full_name)),'[]'::jsonb) FROM public.reward_org_seat s
   JOIN public.reward_cycle cy ON cy.id=s.cycle_id AND cy.tenant_id=t AND cy.year=p_year JOIN public.employment e ON e.id=s.employment_id AND e.tenant_id=t AND e.voided_at IS NULL
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t WHERE s.tenant_id=t AND s.seat='pbp'),
  'previous',jsonb_build_object('year',p_year-1,
   'branches',(SELECT count(*) FROM public.reward_branch_rating x WHERE x.tenant_id=t AND x.reward_year=p_year-1 AND x.archived_at IS NULL),
   'reviewBranches',(SELECT count(DISTINCT (u.company_id,lower(btrim(e.facts->>'branch')))) FROM public.reward_unit u JOIN public.reward_entry e ON e.unit_id=u.id AND e.tenant_id=t
     WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.policy->>'year'=(p_year-1)::text AND u.policy->>'bonusStructure'='branch'
      AND btrim(coalesce(e.facts->>'branch',''))<>''))));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_ratings(integer,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_branch_ratings(integer,date) TO ai_hr_app;
--> statement-breakpoint
-- 3a. The 8290 one-argument read (a web build from before this change) now answers with the same body, counted as at
--     today in Kuala Lumpur.
CREATE OR REPLACE FUNCTION app.reward_branch_ratings(p_year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.reward_branch_ratings(p_year,timezone('Asia/Kuala_Lumpur',now())::date)
$$;
--> statement-breakpoint
-- 4. Who may see the names of a year's YER Branch people: everyone for a maintainer (seen NULL, companies NULL); for a
--    PBP, the people of the year's branch-factor reviews where they hold the PBP seat with review.view, limited to those
--    reviews' companies, with the Data check's own visibility rule (the 8290 YER Branch section rule, unchanged); no row
--    for anyone else. Internal.
CREATE FUNCTION app.reward_yer_scope(p_year integer) RETURNS TABLE(manage boolean,seen uuid[],companies uuid[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); me uuid:=app.current_user_id(); my_person uuid; v_seen uuid[]; v_companies uuid[];
BEGIN
 IF t IS NULL OR me IS NULL OR p_year IS NULL THEN RETURN; END IF;
 IF coalesce(app.reward_merit_matrix_manage(),false) THEN RETURN QUERY SELECT true,NULL::uuid[],NULL::uuid[]; RETURN; END IF;
 SELECT au.person_id INTO my_person FROM public.app_user au WHERE au.id=me AND au.tenant_id=t;
 WITH pu AS (SELECT u.id,u.company_id FROM public.reward_unit u
   WHERE u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
    AND u.policy->>'year'=p_year::text AND u.policy->>'bonusStructure'='branch'
    AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t)
    AND 'pbp' IN (SELECT app.reward_roles(u.id)) AND coalesce(app.reward_capability(u.id,'review.view'),false)),
  ecdr AS (SELECT pu.id AS unit_id,d AS employment_id FROM pu CROSS JOIN LATERAL app.reward_group_ec_direct_reports(pu.id) d)
 SELECT array_agg(DISTINCT e.employment_id),array_agg(DISTINCT pu.company_id) INTO v_seen,v_companies
 FROM public.reward_entry e JOIN pu ON pu.id=e.unit_id
 WHERE e.tenant_id=t AND e.employment_id IS NOT NULL AND (e.source->>'personId') IS DISTINCT FROM my_person::text
  AND coalesce(e.facts->>'confidentiality','')='standard' AND e.facts->>'reviewed'='true'
  AND NOT EXISTS(SELECT 1 FROM ecdr WHERE ecdr.unit_id=e.unit_id AND ecdr.employment_id=e.employment_id);
 IF v_seen IS NULL THEN RETURN; END IF;
 RETURN QUERY SELECT false,v_seen,v_companies;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_yer_scope(integer) FROM PUBLIC;
--> statement-breakpoint
-- 5. The side panel: one keyset page (name, employee ID, employment after p_after) of the people a headcount counts —
--    p_kind 'branch' (the people of p_branch's own company whose YER Branch it is), 'untagged' (no YER Branch) or
--    'cross' (a Data Centre value naming another company's branch) — with job grade, segment, eligible and why not, and
--    where their branch came from. Names follow the YER Branch section exactly (app.reward_yer_scope): a maintainer sees
--    everyone, a PBP only their released reviews' people; NULL for anyone else (they see the numbers only). At most 200
--    rows a page. One statement.
CREATE FUNCTION app.reward_branch_headcount_people(p_year integer,p_today date,p_kind text,p_branch uuid,p_after text[],p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); s_manage boolean; s_seen uuid[]; s_companies uuid[]; lim integer; ref date;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 OR p_today IS NULL THEN RETURN NULL; END IF;
 IF p_kind IS NULL OR p_kind NOT IN('branch','untagged','cross') OR (p_kind='branch')<>(p_branch IS NOT NULL)
  OR p_after IS NOT NULL AND cardinality(p_after)<>3 THEN RAISE EXCEPTION 'reward-branch-invalid' USING ERRCODE='22023'; END IF;
 IF NOT coalesce(app.reward_branch_rating_viewer(),false) THEN RETURN NULL; END IF;
 SELECT x.manage,x.seen,x.companies INTO s_manage,s_seen,s_companies FROM app.reward_yer_scope(p_year) x;
 IF s_manage IS NULL THEN RETURN NULL; END IF;
 lim:=least(greatest(coalesce(p_limit,50),1),200); ref:=least(p_today,make_date(p_year,12,31));
 RETURN (WITH br AS (SELECT b.id,b.code,b.name,b.company_id FROM public.reward_branch_rating b WHERE b.tenant_id=t AND b.reward_year=p_year AND b.id=p_branch),
  hp AS MATERIALIZED (SELECT hp.* FROM app.reward_branch_eligibility(p_year,ref) hp
   WHERE CASE p_kind WHEN 'branch' THEN hp.branch_id=p_branch AND NOT hp.cross_company WHEN 'untagged' THEN hp.branch_id IS NULL ELSE hp.branch_id IS NOT NULL AND hp.cross_company END
    AND (s_manage OR hp.employment_id=ANY(s_seen) AND hp.company_id=ANY(s_companies))),
  j AS MATERIALIZED (SELECT hp.*,coalesce(p.full_name,'') AS name,coalesce(e.employee_code,'') AS employee_code,c.legal_name AS company,g.code AS grade,ob.code AS branch_code
   FROM hp JOIN public.employment e ON e.id=hp.employment_id AND e.tenant_id=t AND e.voided_at IS NULL LEFT JOIN public.person p ON p.id=e.person_id AND p.tenant_id=t
   LEFT JOIN public.company c ON c.id=hp.company_id AND c.tenant_id=t LEFT JOIN public.job_grade g ON g.id=e.grade_id AND g.tenant_id=t
   LEFT JOIN public.reward_branch_rating ob ON ob.id=hp.branch_id AND ob.tenant_id=t),
  pg AS (SELECT * FROM j WHERE p_after IS NULL OR (j.name,j.employee_code,j.employment_id::text)>(p_after[1],p_after[2],p_after[3])
   ORDER BY j.name,j.employee_code,j.employment_id::text LIMIT lim+1)
 SELECT jsonb_build_object('year',p_year,'kind',p_kind,'branchId',p_branch,'refDate',ref,'provisional',p_today<make_date(p_year,12,31),'canManage',s_manage,
  'branch',(SELECT jsonb_build_object('id',br.id,'code',br.code,'name',br.name,'company',c.legal_name) FROM br LEFT JOIN public.company c ON c.id=br.company_id AND c.tenant_id=t),
  'total',(SELECT count(*) FROM j),'more',(SELECT count(*) FROM pg)>lim,
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',x.employment_id,'name',x.name,'employeeCode',x.employee_code,'company',x.company,'grade',x.grade,
    'segment',x.segment,'eligible',x.eligible,'reason',x.reason,'source',x.source,'branchCode',x.branch_code,'key',jsonb_build_array(x.name,x.employee_code,x.employment_id::text))
    ORDER BY x.name,x.employee_code,x.employment_id::text),'[]'::jsonb) FROM (SELECT * FROM pg ORDER BY pg.name,pg.employee_code,pg.employment_id::text LIMIT lim) x)));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_headcount_people(integer,date,text,uuid,text[],integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_branch_headcount_people(integer,date,text,uuid,text[],integer) TO ai_hr_app;
--> statement-breakpoint
-- 6. 8290 restated: the people of a reward year who need a YER Branch. Change marked 6035dd7a: also every active
--    employee of the branch-factor companies (app.reward_branch_people as at today in Kuala Lumpur, or 31 December of a
--    past year), with no review (unit_id NULL) unless they are in one; a review's people keep the 8290 rule. Internal.
CREATE OR REPLACE FUNCTION app.reward_yer_population(p_year integer) RETURNS TABLE(employment_id uuid,unit_id uuid,company_id uuid,employee_code text,name text,hr_branch text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH rv AS MATERIALIZED (SELECT DISTINCT ON (e.employment_id) e.employment_id,u.id AS unit_id,u.company_id,coalesce(em.employee_code,e.source->>'employeeCode') AS employee_code,
   coalesce(p.full_name,e.source->>'name') AS name,em.org_branch AS hr_branch
  FROM public.reward_unit u JOIN public.reward_entry e ON e.unit_id=u.id AND e.tenant_id=u.tenant_id
  LEFT JOIN public.employment em ON em.id=e.employment_id AND em.tenant_id=u.tenant_id LEFT JOIN public.person p ON p.id=em.person_id AND p.tenant_id=u.tenant_id
  WHERE u.tenant_id=app.current_tenant_id() AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
   AND u.policy->>'year'=p_year::text AND u.policy->>'bonusStructure'='branch' AND e.employment_id IS NOT NULL
   AND e.source->>'leftOn' IS NULL AND NOT coalesce((e.source->>'notice')::boolean,false) AND e.source->>'confirmedOn' IS NOT NULL
   AND e.source->>'confirmedOn'<=u.policy->>'confirmedBy' AND NOT coalesce((e.facts->>'seniorPlan')::boolean,false)
   AND coalesce(e.facts->>'confidentiality','standard')<>'ec'
  ORDER BY e.employment_id,u.updated_at DESC,u.id),
 -- 6035dd7a
 bp AS (SELECT x.employment_id,x.company_id FROM app.reward_branch_people(p_year,least(timezone('Asia/Kuala_Lumpur',now())::date,make_date(p_year,12,31))) x
  WHERE x.employment_id NOT IN (SELECT rv.employment_id FROM rv))
 SELECT rv.employment_id,rv.unit_id,rv.company_id,rv.employee_code,rv.name,rv.hr_branch FROM rv
 UNION ALL
 SELECT bp.employment_id,NULL::uuid,bp.company_id,em.employee_code,p.full_name,em.org_branch
 FROM bp JOIN public.employment em ON em.id=bp.employment_id AND em.tenant_id=app.current_tenant_id() LEFT JOIN public.person p ON p.id=em.person_id AND p.tenant_id=em.tenant_id
$$;
--> statement-breakpoint
-- 7. Each live branch's headcount now (as at today in Kuala Lumpur, or 31 December of a past year), as {branchId: n},
--    and the branches whose headcount differs between two such reads (code, name, before, after). Internal: the YER
--    Branch save and copy read it before and after their write, in their own transaction, for Activity.
CREATE FUNCTION app.reward_branch_headcounts(p_year integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_object_agg(x.branch_id::text,x.n),'{}'::jsonb) FROM (SELECT bp.branch_id,count(*) AS n
  FROM app.reward_branch_people(p_year,least(timezone('Asia/Kuala_Lumpur',now())::date,make_date(p_year,12,31))) bp
  WHERE bp.branch_id IS NOT NULL AND NOT bp.cross_company GROUP BY bp.branch_id) x
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_headcounts(integer) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION app.reward_branch_headcount_moves(p_year integer,p_before jsonb,p_after jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('branchId',br.id,'code',br.code,'name',br.name,'before',coalesce((p_before->>br.id::text)::integer,0),
   'after',coalesce((p_after->>br.id::text)::integer,0)) ORDER BY lower(br.code),br.id),'[]'::jsonb)
 FROM public.reward_branch_rating br
 WHERE br.tenant_id=app.current_tenant_id() AND br.reward_year=p_year AND br.archived_at IS NULL
  AND coalesce((p_before->>br.id::text)::integer,0)<>coalesce((p_after->>br.id::text)::integer,0)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_branch_headcount_moves(integer,jsonb,jsonb) FROM PUBLIC;
--> statement-breakpoint
-- 8. 8290 restated: the Data Centre YER Branch section. Changes marked 6035dd7a: each person also carries the default
--    YER Branch from their employee record; "missing" and the YER Branch filter use the Data Centre value, else that
--    default (the readiness D05 rule), so the section, the table and the checklist agree. Same audience as before.
CREATE OR REPLACE FUNCTION app.reward_yer_branches(p_year integer,p_company uuid,p_branch uuid,p_segment text,p_missing boolean,p_q text,p_after text[],p_limit integer) RETURNS jsonb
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
  -- 6035dd7a: the live branch of the person's own company named by the Branch on their employee record (the default).
  rb AS MATERIALIZED (SELECT x.employment_id,x.record_branch_id FROM app.reward_branch_people(p_year,least(timezone('Asia/Kuala_Lumpur',now())::date,make_date(p_year,12,31))) x
   WHERE x.record_branch_id IS NOT NULL),
  j AS MATERIALIZED (SELECT pop.*,c.legal_name AS company,y.segment,y.source,y.updated_at,y.revision,up.full_name AS updated_name,br.id AS branch_id,br.code AS branch_code,br.name AS branch_name,
    br.archived_at IS NOT NULL AS branch_archived,df.id AS default_id,df.code AS default_code,df.name AS default_name,
    CASE WHEN br.id IS NOT NULL AND br.archived_at IS NULL THEN br.id ELSE df.id END AS resolved_id,
    ((br.id IS NULL OR br.archived_at IS NOT NULL) AND df.id IS NULL OR y.segment IS NULL) AS missing
   FROM pop JOIN public.company c ON c.id=pop.company_id AND c.tenant_id=t
   LEFT JOIN public.reward_yer_branch y ON y.tenant_id=t AND y.employment_id=pop.employment_id AND y.reward_year=p_year
   LEFT JOIN public.reward_branch_rating br ON br.id=y.branch_rating_id AND br.tenant_id=t LEFT JOIN public.person up ON up.id=y.updated_by_person_id AND up.tenant_id=t
   LEFT JOIN rb ON rb.employment_id=pop.employment_id LEFT JOIN public.reward_branch_rating df ON df.id=rb.record_branch_id AND df.tenant_id=t AND df.company_id=pop.company_id),
  f AS (SELECT * FROM j WHERE (p_company IS NULL OR j.company_id=p_company) AND (p_branch IS NULL OR j.resolved_id=p_branch)
   AND (p_segment IS NULL OR j.segment=p_segment) AND (NOT coalesce(p_missing,false) OR j.missing)
   AND (q IS NULL OR strpos(lower(j.name),q)>0 OR strpos(lower(j.employee_code),q)>0)),
  pg AS (SELECT * FROM f WHERE p_after IS NULL OR (coalesce(f.company,''),coalesce(f.name,''),coalesce(f.employee_code,''),f.employment_id::text)>(p_after[1],p_after[2],p_after[3],p_after[4])
   ORDER BY coalesce(f.company,''),coalesce(f.name,''),coalesce(f.employee_code,''),f.employment_id::text LIMIT lim+1)
 SELECT jsonb_build_object('year',p_year,'canManage',manage,'total',(SELECT count(*) FROM j),'missing',(SELECT count(*) FROM j WHERE j.missing),'more',(SELECT count(*) FROM pg)>lim,
  'rows',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',x.employment_id,'employeeCode',x.employee_code,'name',x.name,'companyId',x.company_id,'company',x.company,
    'hrBranch',x.hr_branch,'branchId',x.branch_id,'branchCode',x.branch_code,'branchName',x.branch_name,'branchArchived',x.branch_archived,'defaultBranchId',x.default_id,'defaultBranchCode',x.default_code,'defaultBranchName',x.default_name,'segment',x.segment,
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
-- 9. 8290 restated: the YER Branch save. Change marked 6035dd7a: it also returns each branch whose headcount the write
--    moved (code, name, before, after), read before and after the write in this transaction.
CREATE OR REPLACE FUNCTION app.reward_yer_branch_save(p_year integer,p_rows jsonb,p_source text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; why text:=nullif(btrim(coalesce(p_reason,'')),'');
 bad integer; changed jsonb; reach jsonb; people uuid[]; todo jsonb; added integer; updated integer; hc_before jsonb; headcount jsonb:='[]'::jsonb;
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
 -- 6035dd7a: each branch's headcount before and after the write (for Activity).
 IF updated>0 THEN hc_before:=app.reward_branch_headcounts(p_year); END IF;
 INSERT INTO public.reward_yer_branch AS y(tenant_id,employment_id,reward_year,branch_rating_id,segment,source,reason,updated_by,updated_by_person_id)
 SELECT t,i."employmentId",p_year,i."branchId",i.segment,p_source,why,actor,actor_person FROM jsonb_to_recordset(todo) AS i("employmentId" uuid,"branchId" uuid,segment text)
 ON CONFLICT (tenant_id,employment_id,reward_year) DO UPDATE SET branch_rating_id=excluded.branch_rating_id,segment=excluded.segment,source=excluded.source,
  reason=excluded.reason,revision=y.revision+1,updated_at=now(),updated_by=excluded.updated_by,updated_by_person_id=excluded.updated_by_person_id;
 IF hc_before IS NOT NULL THEN headcount:=app.reward_branch_headcount_moves(p_year,hc_before,app.reward_branch_headcounts(p_year)); END IF;
 RETURN jsonb_build_object('added',added,'updated',updated-added,'changed',changed,'reach',reach,'headcount',headcount);
END $$;
--> statement-breakpoint
-- 10. 8290 restated: Copy from the previous year. Change marked 6035dd7a: it also returns the headcount moves.
CREATE OR REPLACE FUNCTION app.reward_yer_copy(p_year integer,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; why text:=nullif(btrim(coalesce(p_reason,'')),'');
 people uuid[]; cand jsonb; reach jsonb; copied integer; hc_before jsonb; headcount jsonb:='[]'::jsonb;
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
 -- 6035dd7a: each branch's headcount before and after the write (for Activity).
 IF jsonb_array_length(cand)>0 THEN hc_before:=app.reward_branch_headcounts(p_year); END IF;
 INSERT INTO public.reward_yer_branch(tenant_id,employment_id,reward_year,branch_rating_id,segment,source,reason,updated_by,updated_by_person_id)
 SELECT t,i."employmentId",p_year,i."branchId",i.segment,'copied',why,actor,actor_person FROM jsonb_to_recordset(cand) AS i("employmentId" uuid,"branchId" uuid,segment text) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS copied=ROW_COUNT;
 IF hc_before IS NOT NULL AND copied>0 THEN headcount:=app.reward_branch_headcount_moves(p_year,hc_before,app.reward_branch_headcounts(p_year)); END IF;
 RETURN jsonb_build_object('copied',copied,'reach',reach,'headcount',headcount);
END $$;
--> statement-breakpoint
-- 11. 8290 restated: a branch-factor review's branch facts for the calculation. Change marked 6035dd7a: a person
--     without a live Data Centre YER Branch is priced on the live row of the review's company whose code (or System
--     Labels value) is the Branch on their employee record, the same YER Branch the table counts. Segments stay Data
--     Centre's. Same callers and audience (app.reward_unit_merit).
CREATE OR REPLACE FUNCTION app.reward_unit_branch_facts(p_unit uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('year',(u.policy->>'year')::integer,
  'ratings',(SELECT coalesce(jsonb_object_agg(br.code,br.rating),'{}'::jsonb) FROM public.reward_branch_rating br
   WHERE br.tenant_id=u.tenant_id AND br.reward_year=(u.policy->>'year')::integer AND br.archived_at IS NULL AND br.rating IS NOT NULL),
  'names',(SELECT coalesce(jsonb_object_agg(br.code,br.name),'{}'::jsonb) FROM public.reward_branch_rating br
   WHERE br.tenant_id=u.tenant_id AND br.reward_year=(u.policy->>'year')::integer AND br.archived_at IS NULL AND br.company_id=u.company_id),
  -- 6035dd7a: the Data Centre value, else the review company's live row named by the Branch on the employee record.
  'people',(SELECT coalesce(jsonb_object_agg(e.employment_id::text,jsonb_build_array(coalesce(CASE WHEN br.archived_at IS NULL THEN br.code END,rec.code,''),coalesce(y.segment,''))),'{}'::jsonb)
   FROM public.reward_entry e LEFT JOIN public.reward_yer_branch y ON y.tenant_id=u.tenant_id AND y.employment_id=e.employment_id AND y.reward_year=(u.policy->>'year')::integer
   LEFT JOIN public.reward_branch_rating br ON br.id=y.branch_rating_id AND br.tenant_id=u.tenant_id
   LEFT JOIN public.employment em ON em.id=e.employment_id AND em.tenant_id=u.tenant_id AND em.voided_at IS NULL
   LEFT JOIN LATERAL (SELECT r.code FROM public.reward_branch_rating r LEFT JOIN public.profile_option o ON o.id=r.system_label_id AND o.tenant_id=r.tenant_id
    WHERE (br.id IS NULL OR br.archived_at IS NOT NULL) AND nullif(btrim(coalesce(em.org_branch,'')),'') IS NOT NULL
     AND r.tenant_id=u.tenant_id AND r.reward_year=(u.policy->>'year')::integer AND r.archived_at IS NULL AND r.company_id=u.company_id
     AND (lower(btrim(r.code))=lower(btrim(em.org_branch)) OR lower(btrim(o.value))=lower(btrim(em.org_branch)))
    ORDER BY (lower(btrim(r.code))=lower(btrim(em.org_branch))) DESC,r.id LIMIT 1) rec ON true
   WHERE e.unit_id=u.id AND e.tenant_id=u.tenant_id AND e.employment_id IS NOT NULL))
 FROM public.reward_unit u
 WHERE u.id=p_unit AND u.tenant_id=app.current_tenant_id() AND u.kind='annual' AND u.policy->>'bonusStructure'='branch'
  AND coalesce(u.policy->>'year','')~'^[0-9]{4}$' AND NOT EXISTS(SELECT 1 FROM public.reward_branch_legacy l WHERE l.unit_id=u.id)
  AND (EXISTS(SELECT 1 FROM public.reward_branch_rating br WHERE br.tenant_id=u.tenant_id AND br.reward_year=(u.policy->>'year')::integer)
   OR EXISTS(SELECT 1 FROM public.reward_yer_branch y WHERE y.tenant_id=u.tenant_id AND y.reward_year=(u.policy->>'year')::integer))
$$;
--> statement-breakpoint
-- 12. 8410 restated: Cycle readiness. Changes marked 6035dd7a: D05 takes a person's YER Branch from Data Centre, else
--     the employee record's default (app.reward_branch_people), and M05 counts each branch's people the way the table
--     does. Everything else is the 8410 body, with 8510's filter of voided employments among the Rewards users (kept so a
--     release with both keeps it); still one set-based statement; no lock.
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
   WHERE au.archived_at IS NULL AND au.person_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=t AND e.person_id=au.person_id AND e.voided_at IS NULL
    AND e.hired_on<=p_today AND e.blacklisted_at IS NULL AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR p_today<=least(e.resignation_date,e.last_working_date,e.terminated_on)))),
 seat AS (SELECT m.unit_id,m.role,m.user_id,EXISTS(SELECT 1 FROM actu WHERE actu.user_id=m.user_id) AS active
   FROM public.reward_member m JOIN u ON u.id=m.unit_id WHERE m.tenant_id=t AND m.valid_from<=p_today AND (m.valid_to IS NULL OR m.valid_to>=p_today)),
 missing_roles AS (SELECT r.role,r.n FROM unnest(ARRAY['gr','ctro','ec']) WITH ORDINALITY r(role,n)
   WHERE NOT EXISTS(SELECT 1 FROM public.reward_group_role_grant gg JOIN actu ON actu.user_id=gg.user_id WHERE gg.tenant_id=t AND gg.active AND gg.role=r.role)
    AND NOT EXISTS(SELECT 1 FROM public.reward_setup_grant sg JOIN actu ON actu.user_id=sg.user_id WHERE sg.tenant_id=t AND sg.active AND sg.role=r.role
     AND sg.valid_from<=p_today AND (sg.valid_to IS NULL OR sg.valid_to>=p_today))
    AND NOT EXISTS(SELECT 1 FROM seat WHERE seat.role=r.role AND seat.active)),
 ent AS (SELECT x.unit_id,x.employment_id,x.source,x.facts,x.case_effects,x.recommendation,u.policy,u.snapshot_date FROM public.reward_entry x JOIN u ON u.id=x.unit_id WHERE x.tenant_id=t),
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
 -- 5932fc04: D04, the year's IR / ER cases (active), and those recorded after the PIP / ER decision date.
 erc AS (SELECT c.employment_id,c.recorded_on FROM public.reward_er_case c JOIN cy ON c.reward_year=cy.year WHERE c.tenant_id=t AND c.status='active'),
 nom AS (SELECT cur.* FROM cur WHERE nullif(btrim(coalesce(cur.recommendation->>'promotionGrade','')),'') IS NOT NULL),
 graded AS (SELECT DISTINCT btrim(cur.source->>'grade') AS grade,cur.policy FROM cur WHERE btrim(coalesce(cur.source->>'grade',''))<>''
   AND coalesce(cur.facts->>'confidentiality','standard')<>'ec'),
 -- 36a2e10b + a40dcebd: the year's YER Branch values (Data Centre, reward_yer_branch) and the Branch performance rating
 -- table (Matrices, reward_branch_rating) replace each review's own branch names, ratings and segments.
 yer AS (SELECT y.employment_id,y.segment,br.id AS branch_id FROM cy JOIN public.reward_yer_branch y ON y.tenant_id=t AND y.reward_year=cy.year
   LEFT JOIN public.reward_branch_rating br ON br.id=y.branch_rating_id AND br.tenant_id=t AND br.archived_at IS NULL),
 -- 6035dd7a: the year's people with their resolved YER Branch (Data Centre, else the employee record), as at the cycle
 -- day (31 December of the year at the latest); M05 counts a branch's people from it (one grouped read).
 bp AS MATERIALIZED (SELECT x.* FROM cy CROSS JOIN LATERAL app.reward_branch_people(cy.year,least(p_today,make_date(cy.year,12,31))) x),
 hc AS (SELECT bp.branch_id,count(*) AS n FROM bp WHERE bp.branch_id IS NOT NULL AND NOT bp.cross_company GROUP BY bp.branch_id),
 rated AS (SELECT br.id,br.rating,coalesce(hc.n,0) AS headcount
   FROM cy JOIN public.reward_branch_rating br ON br.tenant_id=t AND br.reward_year=cy.year AND br.archived_at IS NULL LEFT JOIN hc ON hc.branch_id=br.id)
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
   'd05',(SELECT count(DISTINCT elig.employment_id) FROM elig LEFT JOIN yer ON yer.employment_id=elig.employment_id LEFT JOIN bp ON bp.employment_id=elig.employment_id
     WHERE elig.policy->>'bonusStructure'='branch' AND (coalesce(yer.branch_id,bp.branch_id) IS NULL OR yer.segment IS NULL)),
   'd05Total',(SELECT count(DISTINCT elig.employment_id) FROM elig WHERE elig.policy->>'bonusStructure'='branch'),
   'branchCompanies',(SELECT count(DISTINCT u.company_id) FROM u WHERE u.policy->>'bonusStructure'='branch'),
   'd04',(SELECT count(DISTINCT erc.employment_id) FROM erc),
   'd04Late',(SELECT count(DISTINCT erc.employment_id) FROM erc WHERE erc.recorded_on>(SELECT sd.case_due FROM sd)),'d04Due',(SELECT sd.case_due FROM sd),
   'd06',(SELECT count(*) FROM nom WHERE char_length(btrim(coalesce(nom.recommendation->>'reason','')))<30),'d06Total',(SELECT count(*) FROM nom),
   'd07',(SELECT count(*) FROM cur WHERE NOT coalesce((cur.facts->>'reviewed')::boolean,false)
     OR cur.source->>'compensationId' IS NULL OR coalesce((cur.source->>'basicCents')::numeric,0)<=0 OR cur.source->>'currency' IS DISTINCT FROM 'MYR'
     OR coalesce(cur.source->>'payMode','') NOT IN('monthly','custom_period')
     OR (cur.case_effects IS NULL AND coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'='pending')
     OR (coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'='pending')
     OR ((cur.case_effects IS NULL AND coalesce((cur.facts->>'erCase')::boolean,false) AND cur.facts->>'erDecision'<>'pending' OR coalesce((cur.facts->>'pipCase')::boolean,false) AND cur.facts->>'pipDecision'<>'pending')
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
