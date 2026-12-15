-- Contract list: the per-case permission check runs only for superior and People Business Partner candidate cases
-- (diagnosed 15 December 2026: release gates 49342112531 and 49482307065 timed out the 1,000-case list test, which
-- passes in 7-9 s elsewhere; focused diagnostic runs 49498348078, 49500965055, 49500970477 and 49500975442).
-- 7150 checks company rights once per company, but every case of a company whose grant fails still calls
-- app.contract_shared_permitted('view',company,group,employment): for a viewer with Contract rights in one of 70
-- companies that is about 985 calls, each about fifteen nested definer functions (verified human, login block, company
-- entitlement, administrator, configure, the canonical PBP resolution with its dynamic EXECUTE), measured at 1.2-1.8 s
-- of a list whose joins take milliseconds. Rule 2 of docs/SCALE-AND-RELEASE-RULES.md: no per-row loop in a request.
-- With the company grant false, that call can be true only through its two employment terms:
--  * superior: the current user is in app.contract_manager_users(employment), which needs a reporting_line in this
--    tenant whose subordinate is the employment and whose manager employment belongs to the current user's Person
--    (app.contract_users_for_employment joins app_user.person_id = employment.person_id in the same tenant);
--  * People Business Partner: the current user is in app.contract_pbp_users(employment), which needs a non-revoked
--    'pbp' contract_role_assignment for the current user in the employment's company.
-- The list reads those two necessary conditions once per request with plain column joins and calls the full check only
-- for cases that meet one of them; any other case of a company without the company grant is not visible without a
-- call. The full check still decides every candidate case, so rows, order and paging are unchanged. Same signature,
-- owner and ACL (CREATE OR REPLACE keeps the 6314 EXECUTE grant). No table, policy or data change; the only new object
-- is the owner-only rollback copy below.
-- Guarded by the exact 7150 list body and the exact bodies of every function this equivalence depends on.
-- Rollback: the exact 7150 body is kept, owner-only, as app.contract_shared_page_7150 (no application or PUBLIC
-- execution); restoring it is CREATE OR REPLACE app.contract_shared_page with that function's prosrc. The replacement
-- asserts the list's OID, signature and defaults, SECURITY DEFINER, search_path, volatility, cost, rows, parallel
-- safety, language, owner and ACL unchanged. Number 9470 given by the staging release coordinator on 15 December 2026.
DO $source_guard$
DECLARE signature text;expected text;actual text;page pg_catalog.pg_proc%ROWTYPE;
BEGIN
 FOR signature,expected IN SELECT * FROM(VALUES
  ('app.contract_shared_page(text,integer,integer)','ce1371da52a6b502f68391f3e670acc28f320cbb316afee2ca7c2b902fae679c'),
  ('app.contract_shared_permitted(text,uuid,uuid,uuid)','7f85faa8fa3d9873cf637ffb363ed1817b169c034e69fc1eceb30cb40b17836b'),
  ('app.contract_manager_users(uuid)','e8c0323f8cc35f0c5b209c3795711be21d0520ded89bb0ceedad826cb58b5890'),
  ('app.contract_users_for_employment(uuid)','0e4f5f26a2b83a239a2b2bf6771274a5c4a78ac1ac8598126bb4801889d004c1'),
  ('app.contract_pbp_for_employment(uuid)','1ca85d4bd9678802528f1249049a2446042a39bb7300ca33ec94a26477307c27'),
  ('app.contract_pbp_users(uuid)','3d6a624b19262ebda3b8aa6d63b7d8b922c471263f7bba3f7f567001d36b98d4')
 ) pinned(signature,expected) LOOP
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') INTO actual FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(signature);
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Expected the Contract list source this change depends on: %',signature USING ERRCODE='55000';END IF;
 END LOOP;
 IF to_regprocedure('app.contract_shared_page_7150(text,integer,integer)') IS NOT NULL THEN
  RAISE EXCEPTION 'app.contract_shared_page_7150 already exists' USING ERRCODE='55000';
 END IF;
 SELECT * INTO page FROM pg_catalog.pg_proc p WHERE p.oid='app.contract_shared_page(text,integer,integer)'::regprocedure;
 IF page.prosecdef IS DISTINCT FROM true OR page.provolatile<>'s' OR page.proretset OR page.prorettype IS DISTINCT FROM ('jsonb'::regtype)::oid
  OR page.prolang IS DISTINCT FROM (SELECT l.oid FROM pg_catalog.pg_language l WHERE l.lanname='sql')
  OR page.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, pg_temp']
  OR pg_catalog.pg_get_function_arguments(page.oid) IS DISTINCT FROM 'p_search text DEFAULT ''''::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0'
  OR page.proowner IS DISTINCT FROM (SELECT o.oid FROM pg_catalog.pg_roles o WHERE o.rolname=current_user)
  OR NOT pg_catalog.has_function_privilege('ai_hr_app',page.oid,'EXECUTE') THEN
  RAISE EXCEPTION 'Unexpected Contract list function attributes' USING ERRCODE='55000';
 END IF;
END;
$source_guard$;
--> statement-breakpoint
-- Rollback copy: the exact 7150 body (pinned above), same attributes, owner-only.
DO $keep_7150$
DECLARE src text;
BEGIN
 SELECT p.prosrc INTO src FROM pg_catalog.pg_proc p WHERE p.oid='app.contract_shared_page(text,integer,integer)'::regprocedure;
 EXECUTE format('CREATE FUNCTION app.contract_shared_page_7150(p_search text DEFAULT %L,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0) RETURNS jsonb '
  'LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS %L','',src);
END;
$keep_7150$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.contract_shared_page_7150(text,integer,integer) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
DO $contract_list_body$
DECLARE body text:=$page$
 WITH latest AS MATERIALIZED (
  SELECT DISTINCT ON(c.employment_id) c.* FROM public.contract_case c WHERE c.tenant_id=app.current_tenant_id()
  ORDER BY c.employment_id,(c.data->'term'->>'startOn') DESC,c.created_at DESC,c.id
 ),
 -- Company-level rights once per company: with no employment the shared check is exactly the company grant.
 company_rights AS MATERIALIZED (
  SELECT d.company_id,app.contract_shared_permitted('view',d.company_id,(SELECT coalesce(co.parent_company_id,co.id) FROM public.company co WHERE co.tenant_id=app.current_tenant_id() AND co.id=d.company_id),NULL) AS ok
  FROM (SELECT DISTINCT l.company_id FROM latest l) d
 ),
 -- Necessary conditions of the two employment terms, once per request (a superset: the full check decides).
 -- Superior: employments with a reporting line to an employment of the current user's Person.
 superior_candidates AS MATERIALIZED (
  SELECT DISTINCT r.subordinate_employment_id AS employment_id FROM public.app_user u
  JOIN public.employment m ON m.tenant_id=u.tenant_id AND m.person_id=u.person_id
  JOIN public.reporting_line r ON r.tenant_id=m.tenant_id AND r.manager_employment_id=m.id
  WHERE u.tenant_id=app.current_tenant_id() AND u.id=app.current_user_id()
 ),
 -- People Business Partner: companies where the current user holds a non-revoked PBP assignment.
 pbp_candidates AS MATERIALIZED (
  SELECT DISTINCT a.company_id FROM public.contract_role_assignment a
  WHERE a.tenant_id=app.current_tenant_id() AND a.user_id=app.current_user_id() AND a.role='pbp' AND a.revoked_at IS NULL
 ), visible AS MATERIALIZED (
  SELECT c.id,c.number AS "caseNumber",c.company_id AS "companyId",c.employment_id AS "employmentId",
   p.full_name AS "employeeName",e.employee_code AS "employeeCode",co.legal_name AS company,
   e.contract_start_date::text AS "startOn",e.contract_end_date::text AS "endOn",e.contract_number AS "contractNumber",
   bg.legal_name AS "businessGroup",coalesce(dep.name,'') AS department,
   s.data->>'stage' AS stage,c.data->>'state' AS "legacyState",s.revision AS "sharedRevision",
   coalesce(s.data->'flags','[]'::jsonb) AS flags,s.updated_at::text AS "lastActivityAt",
   s.data->'payConfirmation' IS DISTINCT FROM 'null'::jsonb AND s.data->'payConfirmation' IS NOT NULL AS "payConfirmed",
   coalesce((s.data->'decision'->>'payChanges')::boolean,false) AS "payChanges"
  FROM latest c JOIN public.employment e ON e.tenant_id=c.tenant_id AND e.id=c.employment_id AND e.company_id=c.company_id
  JOIN public.person p ON p.tenant_id=e.tenant_id AND p.id=e.person_id
  JOIN public.company co ON co.tenant_id=c.tenant_id AND co.id=c.company_id
  JOIN public.company bg ON bg.tenant_id=co.tenant_id AND bg.id=coalesce(co.parent_company_id,co.id)
  JOIN company_rights cr ON cr.company_id=c.company_id
  LEFT JOIN public.contract_shared_case s ON s.tenant_id=c.tenant_id AND s.case_id=c.id
  LEFT JOIN LATERAL(SELECT a.business_unit_id,a.department_id FROM public.assignment a WHERE a.tenant_id=e.tenant_id AND a.employment_id=e.id AND a.superseded_at IS NULL
   AND a.valid_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (a.valid_to IS NULL OR a.valid_to>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY a.valid_from DESC,a.id LIMIT 1) a ON true
  LEFT JOIN public.business_unit bu ON bu.tenant_id=e.tenant_id AND bu.id=a.business_unit_id
  LEFT JOIN public.department dep ON dep.tenant_id=e.tenant_id AND dep.id=a.department_id
  -- Same answer as app.contract_shared_case_permitted(c.id,'view') for these joined (company-current) rows: the
  -- per-employment check runs only where the company grant does not already permit the case and the case is a
  -- superior or PBP candidate; without the company grant, a case that is neither cannot be permitted.
  WHERE CASE WHEN cr.ok THEN true
   WHEN c.employment_id IN(SELECT sc.employment_id FROM superior_candidates sc) OR c.company_id IN(SELECT pc.company_id FROM pbp_candidates pc)
    THEN app.contract_shared_permitted('view',c.company_id,bg.id,c.employment_id)
   ELSE false END AND e.voided_at IS NULL AND e.blacklisted_at IS NULL
  AND (coalesce(p_search,'')='' OR concat_ws(' ',p.full_name,e.employee_code,c.number,co.legal_name,bg.legal_name,dep.name) ILIKE '%'||left(p_search,100)||'%')
 ), page AS (
  SELECT * FROM visible ORDER BY "endOn" NULLS LAST,"employeeName",id LIMIT least(greatest(coalesce(p_limit,50),1),100)+1 OFFSET least(greatest(coalesce(p_offset,0),0),100000)
 )
 SELECT jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(page) ORDER BY "endOn" NULLS LAST,"employeeName",id),'[]'::jsonb)) FROM page
$page$;
 before pg_catalog.pg_proc%ROWTYPE;after pg_catalog.pg_proc%ROWTYPE;kept pg_catalog.pg_proc%ROWTYPE;before_args text;
BEGIN
 SELECT * INTO before FROM pg_catalog.pg_proc x WHERE x.oid='app.contract_shared_page(text,integer,integer)'::regprocedure;
 before_args:=pg_catalog.pg_get_function_arguments(before.oid);
 SELECT * INTO kept FROM pg_catalog.pg_proc x WHERE x.oid='app.contract_shared_page_7150(text,integer,integer)'::regprocedure;
 IF kept.prosrc IS DISTINCT FROM before.prosrc OR kept.prosecdef IS DISTINCT FROM before.prosecdef OR kept.provolatile<>before.provolatile
  OR kept.prolang IS DISTINCT FROM before.prolang OR kept.proconfig IS DISTINCT FROM before.proconfig OR kept.proowner IS DISTINCT FROM before.proowner
  OR kept.prorettype IS DISTINCT FROM before.prorettype OR pg_catalog.pg_get_function_arguments(kept.oid) IS DISTINCT FROM before_args
  OR pg_catalog.has_function_privilege('ai_hr_app',kept.oid,'EXECUTE')
  OR EXISTS(SELECT 1 FROM pg_catalog.aclexplode(coalesce(kept.proacl,pg_catalog.acldefault('f',kept.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') THEN
  RAISE EXCEPTION 'app.contract_shared_page_7150 is not an owner-only copy of the 7150 list' USING ERRCODE='55000';
 END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION app.contract_shared_page(p_search text DEFAULT %L,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0) RETURNS jsonb '
  'LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS %L','',body);
 SELECT * INTO after FROM pg_catalog.pg_proc x WHERE x.oid='app.contract_shared_page(text,integer,integer)'::regprocedure;
 IF after.oid<>before.oid OR after.prosrc IS DISTINCT FROM body OR after.prosecdef IS DISTINCT FROM before.prosecdef OR after.provolatile<>before.provolatile
  OR after.procost<>before.procost OR after.prorows<>before.prorows OR after.proparallel<>before.proparallel
  OR after.proleakproof IS DISTINCT FROM before.proleakproof OR after.proisstrict IS DISTINCT FROM before.proisstrict
  OR after.prolang IS DISTINCT FROM before.prolang OR after.proconfig IS DISTINCT FROM before.proconfig
  OR after.proowner IS DISTINCT FROM before.proowner OR after.proacl IS DISTINCT FROM before.proacl
  OR after.prorettype IS DISTINCT FROM before.prorettype OR after.proretset IS DISTINCT FROM before.proretset
  OR pg_catalog.pg_get_function_arguments(after.oid) IS DISTINCT FROM before_args THEN
  RAISE EXCEPTION 'Contract list function attributes changed' USING ERRCODE='55000';
 END IF;
END;
$contract_list_body$;
