-- Board 8a648e1b (Recalculate Income Tax): the Preview Recalculation Log lists the preview and recalculation jobs of
-- the companies the caller may view, whoever started them (plan step 4), and Selected Employees finds past employees by
-- a search instead of preloading every one (owner approval of 17 December 2026).
--
-- 1. The log read. bulk_job row security stays creator-only (5013); nothing about it changes. This SECURITY DEFINER
--    read lists jobs of the one kind payroll_tax_basis_group. Bounds and disclosure:
--    * a current principal (app.principal_snapshot_current) of the session's tenant with a user; otherwise no row;
--    * the caller's permitted companies are computed ONCE, from the session tenant's unarchived companies (never from a
--      list the client sends), through app.payroll_tax_basis_permission(company,'payroll.tax-basis.view'); a job is
--      returned only when it has at least one company and every one of its companies is permitted;
--    * pages by (created_at, id) descending, at most 51 rows; the cursor is both parts or neither;
--    * per job: its state, times, step counts and failed-step count, whether it is a preview or a recalculation, the
--      counts summary it recorded when it completed, the year, final month and scope (all employees, or how many were
--      selected) of its input or of the preview it confirmed, the permitted companies' names, the submitter's name,
--      whether the caller submitted it, and whether a recalculation was started from it. Never an employee identifier,
--      a preview, a step payload, an error text, the input itself or a result's references.
--    Read only (STABLE). Opening, confirming and refreshing a job keep their own creator-only checks.
-- 2. The employee search's history part, replacing the page-by-page preload of 7011
--    (app.payroll_tax_basis_subject_page, which stays installed and unused by the application). SECURITY DEFINER because
--    the effective payslip set is owner-only (app.payroll_history_effective_ids), exactly as 7011. Bounds and disclosure:
--    * a current principal of the session's tenant with a user; a term of 2 to 120 characters; at most 500 companies
--      asked for; the cursor is all three parts or none; otherwise no row;
--    * the caller's permitted companies are computed ONCE, from the session tenant's unarchived companies, through
--      app.payroll_tax_basis_permission for both view and recalculate; a company the client asks for (p_companies) only
--      narrows that set and never adds to it;
--    * an employment matches when its Employee ID or its person's name contains the term; it is returned with each
--      permitted company in which it has an effective (app.payroll_history_effective_ids, ONE call over every candidate
--      payslip), visible (app.payroll_history_row_visible) payslip of a processed or closed run, so a leaver or an
--      employee who moved company is found under the company that paid them. One line per employment and company (the
--      same Employee ID in two companies is two lines; never merged);
--    * keyset by (Employee ID in C collation, company, employment), at most 30 rows;
--    * returns the employment, company, Employee ID and name only.
--    Current employees, including those with no payroll yet, are found by the application's own search under row
--    security; it merges both.
-- 3. The log's order. Partial: only this kind's rows, so no other kind's writes pay for it (precedent 7570). CREATE
--    INDEX takes SHARE on bulk_job (job writes wait, reads continue) for the build; it is the last statement here, and
--    lock_timeout 5s bounds the wait for the lock, so a long transaction holding bulk_job makes the release fail cleanly
--    instead of queueing job writes behind it.
-- No table, column, constraint, policy or existing grant changes. Applies as the restricted owner: the functions, the
-- index and the grants belong to the migration owner (no purpose role owns any object touched here). Neither function
-- calls an access primitive.
CREATE FUNCTION app.payroll_tax_basis_job_log(p_before_at timestamptz,p_before_id uuid,p_limit integer)
RETURNS TABLE(id uuid,state text,created_at text,finished_at text,steps_total integer,steps_done integer,failed_steps integer,
 phase text,summary jsonb,active_criteria jsonb,reviewed_criteria jsonb,companies jsonb,submitted_by text,
 created_by_me boolean,confirmed boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH viewer AS MATERIALIZED (
  SELECT app.current_tenant_id() AS tenant_id,app.current_user_id() AS user_id
  WHERE app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL AND app.principal_snapshot_current()
   AND (p_before_at IS NULL)=(p_before_id IS NULL)
 ), permitted AS MATERIALIZED (
  SELECT c.id,c.legal_name
  FROM viewer v JOIN public.company c ON c.tenant_id=v.tenant_id
  WHERE c.archived_at IS NULL AND app.payroll_tax_basis_permission(c.id,'payroll.tax-basis.view')
 ), jobs AS MATERIALIZED (
  SELECT j.id,j.tenant_id,j.created_by,j.state,j.company_ids,j.steps_total,j.steps_done,j.counters,j.result,j.input,
   j.operation_key,j.created_at,j.finished_at
  FROM viewer v
  JOIN public.bulk_job j ON j.tenant_id=v.tenant_id AND j.kind='payroll_tax_basis_group'
  WHERE cardinality(j.company_ids)>0 AND j.company_ids<@ARRAY(SELECT p.id FROM permitted p)
   AND (p_before_at IS NULL OR (j.created_at,j.id)<(p_before_at,p_before_id))
  ORDER BY j.created_at DESC,j.id DESC
  LIMIT least(greatest(coalesce(p_limit,1),1),51)
 )
 SELECT j.id,j.state,
  -- Times at the column's full (microsecond) precision, so the next page starts exactly after the last row.
  to_char(j.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  to_char(j.finished_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  j.steps_total,j.steps_done,
  CASE WHEN coalesce(j.counters->>'failed','') ~ '^[0-9]{1,9}$' THEN (j.counters->>'failed')::integer ELSE 0 END,
  CASE WHEN j.result->>'phase'='confirmation' OR j.input->>'previewJobId' IS NOT NULL OR pj.id IS NOT NULL
   THEN 'confirmation' ELSE 'preview' END,
  CASE WHEN j.state='completed' THEN j.result->'summary' END,
  CASE WHEN jsonb_typeof(j.input->'selections')='array' THEN jsonb_build_object(
   'year',(j.input->'selections'->0->>'year')::integer,'upToMonth',(j.input->'selections'->0->>'upToMonth')::integer,
   'selection',CASE WHEN jsonb_typeof(j.input->'selections'->0->'employmentIds')='array' THEN 'selected' ELSE 'all' END,
   'selectedCount',(SELECT sum(jsonb_array_length(x->'employmentIds')) FROM jsonb_array_elements(j.input->'selections') x
    WHERE jsonb_typeof(x->'employmentIds')='array'))
  END,
  pj.result->'summary',
  (SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.legal_name) ORDER BY c.legal_name,c.id),'[]'::jsonb)
    FROM permitted c WHERE c.id=ANY(j.company_ids)),
  coalesce(actor.full_name,''),
  j.created_by=v.user_id,
  EXISTS(SELECT 1 FROM public.bulk_job cj WHERE cj.tenant_id=j.tenant_id AND cj.created_by=j.created_by
   AND cj.operation_key=j.id AND cj.kind='payroll_tax_basis_group')
 FROM jobs j CROSS JOIN viewer v
 LEFT JOIN public.bulk_job pj ON pj.id=j.operation_key AND pj.tenant_id=j.tenant_id AND pj.created_by=j.created_by
  AND pj.kind='payroll_tax_basis_group'
 LEFT JOIN public.app_user u ON u.id=j.created_by AND u.tenant_id=j.tenant_id
 LEFT JOIN public.person actor ON actor.id=u.person_id AND actor.tenant_id=j.tenant_id
 ORDER BY j.created_at DESC,j.id DESC
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_tax_basis_job_log(timestamptz,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_tax_basis_job_log(timestamptz,uuid,integer) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.payroll_tax_basis_subject_search(p_companies uuid[],p_term text,p_after_code text,p_after_company uuid,
 p_after_id uuid,p_limit integer)
RETURNS TABLE(id uuid,company_id uuid,employee_no text,name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH viewer AS MATERIALIZED (
  SELECT app.current_tenant_id() AS tenant_id,lower(btrim(p_term)) AS term
  WHERE app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL AND app.principal_snapshot_current()
   AND char_length(btrim(coalesce(p_term,''))) BETWEEN 2 AND 120 AND coalesce(cardinality(p_companies),0)<=500
   AND ((p_after_code IS NULL AND p_after_company IS NULL AND p_after_id IS NULL)
    OR (p_after_code IS NOT NULL AND p_after_company IS NOT NULL AND p_after_id IS NOT NULL))
 ), permitted AS MATERIALIZED (
  SELECT c.id FROM viewer v JOIN public.company c ON c.tenant_id=v.tenant_id
  WHERE c.archived_at IS NULL AND (p_companies IS NULL OR c.id=ANY(p_companies))
   AND app.payroll_tax_basis_permission(c.id,'payroll.tax-basis.view')
   AND app.payroll_tax_basis_permission(c.id,'payroll.tax-basis.recalculate')
 ), matched AS MATERIALIZED (
  SELECT e.id,coalesce(e.employee_code,'') AS code,p.full_name
  FROM viewer v
  JOIN public.employment e ON e.tenant_id=v.tenant_id
  JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
  WHERE EXISTS(SELECT 1 FROM permitted)
   AND (position(v.term IN lower(coalesce(e.employee_code,'')))>0 OR position(v.term IN lower(p.full_name))>0)
 ), candidate_slips AS MATERIALIZED (
  SELECT s.id,s.employment_id,b.company_id
  FROM viewer v
  JOIN matched m ON true
  JOIN public.payslip s ON s.employment_id=m.id AND s.tenant_id=v.tenant_id
  JOIN public.payroll_batch b ON b.id=s.batch_id AND b.tenant_id=s.tenant_id
  JOIN permitted c ON c.id=b.company_id
  WHERE b.status IN ('processed','closed')
   AND app.payroll_history_row_visible('payroll_batch',b.id)
   AND app.payroll_history_row_visible('payslip',s.id)
 ), effective AS MATERIALIZED (
  SELECT x.id FROM app.payroll_history_effective_ids(ARRAY(SELECT cs.id FROM candidate_slips cs)) AS x(id)
 ), subjects AS MATERIALIZED (
  SELECT DISTINCT cs.employment_id,cs.company_id FROM candidate_slips cs JOIN effective x ON x.id=cs.id
 )
 SELECT m.id,s.company_id,m.code,m.full_name
 FROM subjects s JOIN matched m ON m.id=s.employment_id
 WHERE p_after_id IS NULL OR (m.code COLLATE "C",s.company_id,m.id)>(p_after_code COLLATE "C",p_after_company,p_after_id)
 ORDER BY m.code COLLATE "C",s.company_id,m.id
 LIMIT least(greatest(coalesce(p_limit,1),1),30)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_tax_basis_subject_search(uuid[],text,text,uuid,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_tax_basis_subject_search(uuid[],text,text,uuid,uuid,integer) TO ai_hr_app;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE INDEX bulk_job_tax_basis_log ON public.bulk_job(tenant_id,created_at DESC,id DESC) WHERE kind='payroll_tax_basis_group';
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
