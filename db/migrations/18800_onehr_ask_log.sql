-- The Ask OneHR questions log, as OneHR has it: the questions the guide could not answer, newest first, at most 1,000, over the
-- last 90 days, with this week's counts. Read by the super admin only (app.onehr_ye_super, 12010); never who asked.
-- Rows are not deleted: as in OneHR, a question leaves the log after 90 days because no reader goes further back.

-- The question text is reachable only through app.assessment_guide_report below.
REVOKE SELECT ON public.performance_assessment_guide_use FROM ai_hr_app;--> statement-breakpoint
GRANT SELECT (id, tenant_id, actor_user_id, status, created_at) ON public.performance_assessment_guide_use TO ai_hr_app;--> statement-breakpoint

-- Replaces 0540's function. Changes: super admin only; everyone who asked counts, with or without a current employment; the week's
-- counts take no filter; `places` gives the filters their choices with headcounts.
CREATE OR REPLACE FUNCTION app.assessment_guide_report(wanted_company uuid DEFAULT NULL,wanted_group text DEFAULT NULL,wanted_department text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT app.onehr_ye_super() THEN RAISE EXCEPTION 'Super administrator access is required' USING ERRCODE='42501'; END IF;
 WITH org AS (
 SELECT DISTINCT ON (e.person_id) e.person_id,c.id AS company_id,c.legal_name AS company,coalesce(bg.legal_name,'') AS business_group,
  btrim(coalesce(d.name,'')) AS department,e.terminated_on IS NULL OR e.terminated_on>=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS here
 FROM employment e JOIN company c ON c.id=e.company_id AND c.tenant_id=e.tenant_id
 LEFT JOIN company bg ON bg.id=c.parent_company_id AND bg.tenant_id=c.tenant_id
 LEFT JOIN LATERAL (SELECT a.department_id FROM assignment a WHERE a.employment_id=e.id AND a.tenant_id=e.tenant_id AND a.superseded_at IS NULL AND a.valid_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (a.valid_to IS NULL OR a.valid_to>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date) ORDER BY a.valid_from DESC,a.id LIMIT 1) a ON true
 LEFT JOIN department d ON d.id=a.department_id AND d.tenant_id=e.tenant_id
 WHERE e.tenant_id=app.current_tenant_id() AND e.voided_at IS NULL
 ORDER BY e.person_id,e.hired_on DESC,e.id
 ), questions AS (
 SELECT g.created_at AS at,g.question,coalesce(o.company,'') AS company,coalesce(o.business_group,'') AS "businessGroup",coalesce(o.department,'') AS department
 FROM performance_assessment_guide_use g JOIN app_user u ON u.id=g.actor_user_id AND u.tenant_id=g.tenant_id
 LEFT JOIN org o ON o.person_id=u.person_id
 WHERE g.tenant_id=app.current_tenant_id() AND g.status='unanswered' AND g.created_at>=now()-interval '90 days'
  AND (wanted_company IS NULL OR o.company_id=wanted_company) AND (wanted_group IS NULL OR coalesce(o.business_group,'')=wanted_group)
  AND (wanted_department IS NULL OR coalesce(o.department,'')=btrim(wanted_department))
 ORDER BY g.created_at DESC,g.id DESC LIMIT 1000
 ), recent AS (
 SELECT status,actor_user_id FROM performance_assessment_guide_use
 WHERE tenant_id=app.current_tenant_id() AND status IN ('answered','unanswered','declined') AND created_at>=now()-interval '7 days'
 ), places AS (
 SELECT business_group AS "businessGroup",company_id AS "companyId",company,department,count(*)::int AS people FROM org WHERE here GROUP BY 1,2,3,4
 )
 SELECT jsonb_build_object(
 'rows',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.at DESC) FROM questions q),'[]'::jsonb),
 'places',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p."businessGroup",p.company,p.department) FROM places p),'[]'::jsonb),
 'week',jsonb_build_object('answered',(SELECT count(*) FROM recent WHERE status='answered'),'unanswered',(SELECT count(*) FROM recent WHERE status='unanswered'),'declined',(SELECT count(*) FROM recent WHERE status='declined'),'people',(SELECT count(DISTINCT actor_user_id) FROM recent))) INTO result;
 RETURN result;
END $$;
