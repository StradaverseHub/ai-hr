-- Joiner cases follow each person's companies in the database too (owner, 23 December 2026: "Close both gaps"; the follow-up of
-- the New Joiners page, PR 666; docs/adr/2026-12-23-joiner-case-company-scope.md).
--
-- 0564 and 0713 let everyone in On/Off Boarding's access (access.onboarding), a joiner viewing group or a record group read, and
-- with case actions change, every company's joiner cases. The New Joiners page narrowed its own list; a direct link, the older
-- /lifecycle/onboarding list and SQL as the login did not. Here the same company rule is asked once per statement:
--   app.onboarding_company_ids()
--     an HR administrator (hr_admin or super_admin, of any company): the companies an administrator role covers, exactly
--       app.is_admin_for's answer. Working at, or managing in, another company adds nothing.
--     anyone else: the companies they are actively employed at and the companies their grants name.
-- UNCHANGED: a person with work on a case keeps it in any company. app.onboarding_participant loses only its first arm, On/Off
-- Boarding's access; the joiner, a task's assignee, the requisition teams and approvers and a person mentioned in a note stay.
-- Private case facts (lc_onboarding_private, its revisions), documents and mail already ask app.is_admin_for(company).
--
-- Restated, each guarded by the text or body it replaces: ten policies and five functions. Two permissive policies go, because the
-- restated case policies hold their arms. app.onboarding_open_work_elsewhere answers one yes or no: whether a settings change (a
-- deleted group, a retired item, a changed checklist) reaches open joiner work outside the caller's cases, so that the settings
-- owner can refuse it instead of leaving that work pointing at something that is gone. No table, column, index or data.
--
-- Read cost (ADR 0181): the company set and the reader answers are InitPlans; app.is_admin_for leaves both case policies and the
-- revision read; no per-row authority call is added. test/joiner-case-company-scope-10520-timing.test.ts times old and new text.
-- Rollback: restore the replaced texts below and the five bodies from 0564, 0713 and 2600. Applies as the restricted owner.
DO $joiner_scope_predecessor$
DECLARE r record;installed_q text;installed_c text;expected_q text;expected_c text;rel regclass;body text;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('app.onboarding_participant(uuid)','1827dced1b942dc50c77054660bdf41a'),
  ('app.onboarding_case_labels(uuid)','85f65e296311c8fd3408ed50a87873f8'),
  ('app.onboarding_current_personnel(uuid,date)','330ec3d9f1863cc1e8240ed439a454f6'),
  ('app.onboarding_v9_case_values(uuid)','1ce9ec11ad3ad606a5645c51bf934120'),
  ('app.onboarding_v9_save_case_values(uuid,integer,jsonb)','cdf96987ec4e3b1acadd07093f3a002a')) v(sig,md5) LOOP
  SELECT p.prosrc INTO body FROM pg_catalog.pg_proc p WHERE p.oid=pg_catalog.to_regprocedure(r.sig);
  IF body IS NULL OR pg_catalog.md5(body) IS DISTINCT FROM r.md5 THEN
   RAISE EXCEPTION 'Function % differs from its reviewed body; review before restating it',r.sig USING ERRCODE='55000';
  END IF;
 END LOOP;
 FOR r IN SELECT * FROM (VALUES
  ('lc_onboarding_case','onb_case_read','SELECT',$q$tenant_id=app.current_tenant_id() AND (app.onboarding_participant(id) OR app.is_admin_for(company_id))$q$,NULL),
  ('lc_onboarding_case','onb_case_update','UPDATE',$q$tenant_id=app.current_tenant_id() AND (app.onboarding_participant(id) OR app.is_admin_for(company_id))$q$,$q$tenant_id=app.current_tenant_id()$q$),
  ('lc_onboarding_case_revision','onb_revision_read','SELECT',$q$tenant_id=app.current_tenant_id() AND (app.onboarding_participant(case_id) OR app.is_admin_for(company_id))$q$,NULL),
  ('lc_onboarding_case_revision','onb_v9_revision_append','INSERT',NULL,$q$tenant_id=app.current_tenant_id() AND app.onboarding_v9_case_actor()$q$),
  ('lc_onboarding_note','onb_v9_note_read','SELECT',$q$tenant_id=app.current_tenant_id() AND app.onboarding_v9_sections()->>'notes'='view'$q$,NULL),
  ('lc_onboarding_note','onb_v9_note_append','INSERT',NULL,$q$tenant_id=app.current_tenant_id() AND app.onboarding_v9_case_actor() AND app.onboarding_v9_sections()->>'notes'='view' AND data->>'by'=app.current_user_id()::text$q$),
  ('lc_onboarding_note','onb_v9_note_edit','UPDATE',$q$tenant_id=app.current_tenant_id() AND app.onboarding_v9_case_actor() AND app.onboarding_v9_sections()->>'notes'='view' AND data->>'by'=app.current_user_id()::text$q$,$q$tenant_id=app.current_tenant_id() AND app.onboarding_v9_case_actor() AND data->>'by'=app.current_user_id()::text$q$),
  ('lc_onboarding_seen','onb_v9_seen','INSERT',NULL,$q$tenant_id=app.current_tenant_id() AND user_id=app.current_user_id() AND app.onboarding_v9_page_reader()$q$),
  ('lc_onboarding_seen','onb_v9_seen_update','UPDATE',$q$tenant_id=app.current_tenant_id() AND user_id=app.current_user_id() AND app.onboarding_v9_page_reader()$q$,$q$tenant_id=app.current_tenant_id() AND user_id=app.current_user_id() AND app.onboarding_v9_page_reader()$q$),
  ('lc_onboarding_notice','onb_notice_read','SELECT',$q$tenant_id=app.current_tenant_id() AND user_id=app.current_user_id() AND app.onboarding_participant(case_id)$q$,NULL),
  ('lc_onboarding_case','onb_v9_group_read','SELECT',$q$tenant_id=app.current_tenant_id() AND (app.onboarding_v9_page_reader() OR app.onboarding_v9_record_reader())$q$,NULL),
  ('lc_onboarding_case','onb_v9_case_actions','UPDATE',$q$tenant_id=app.current_tenant_id() AND app.onboarding_v9_case_actor()$q$,$q$tenant_id=app.current_tenant_id() AND app.onboarding_v9_case_actor()$q$)) v(tbl,pol,cmd,old_using,old_check) LOOP
  rel:=format('public.%I',r.tbl)::regclass;
  SELECT pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid) INTO installed_q,installed_c
   FROM pg_policy p WHERE p.polrelid=rel AND p.polname=r.pol AND p.polpermissive AND p.polcmd=CASE r.cmd WHEN 'SELECT' THEN 'r' WHEN 'INSERT' THEN 'a' ELSE 'w' END::"char";
  IF NOT FOUND THEN
   RAISE EXCEPTION 'Policy %.% (%) not found; review before restating it',r.tbl,r.pol,r.cmd USING ERRCODE='55000';
  END IF;
  EXECUTE format('CREATE POLICY joiner_scope_guard ON %s FOR %s%s%s',rel,r.cmd,
   CASE WHEN r.old_using IS NULL THEN '' ELSE format(' USING (%s)',r.old_using) END,
   CASE WHEN r.old_check IS NULL THEN '' ELSE format(' WITH CHECK (%s)',r.old_check) END);
  SELECT pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid) INTO expected_q,expected_c
   FROM pg_policy p WHERE p.polrelid=rel AND p.polname='joiner_scope_guard';
  EXECUTE format('DROP POLICY joiner_scope_guard ON %s',rel);
  IF installed_q IS DISTINCT FROM expected_q OR installed_c IS DISTINCT FROM expected_c THEN
   RAISE EXCEPTION 'Policy %.% differs from its reviewed text; review before restating it',r.tbl,r.pol USING ERRCODE='55000';
  END IF;
 END LOOP;
END;
$joiner_scope_predecessor$;
--> statement-breakpoint
CREATE FUNCTION app.onboarding_company_ids() RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(c.id ORDER BY c.id),'{}'::uuid[]) FROM public.company c
 WHERE c.tenant_id=app.current_tenant_id() AND CASE WHEN app.is_admin()
  THEN EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role IN ('hr_admin','super_admin')
   AND (g.company_id IS NULL OR g.company_id=c.id OR app.is_company_descendant(c.id,g.company_id)))
  ELSE EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.company_id=c.id)
   OR EXISTS(SELECT 1 FROM public.app_user u JOIN public.employment e ON e.person_id=u.person_id AND e.tenant_id=u.tenant_id
    WHERE u.id=app.current_user_id() AND u.tenant_id=c.tenant_id AND e.company_id=c.id AND e.terminated_on IS NULL
     AND e.voided_at IS NULL AND e.import_pending_attempt_id IS NULL) END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onboarding_company_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onboarding_company_ids() TO ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onboarding_participant(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM lc_onboarding_case c WHERE c.tenant_id=app.current_tenant_id() AND c.id=p_id AND (
 (jsonb_array_length(c.data->'requisitions')>0 AND app.onboarding_requisition_group_access()) OR
 EXISTS(SELECT 1 FROM app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=c.tenant_id AND u.person_id::text=c.data->>'personId') OR
 EXISTS(SELECT 1 FROM jsonb_array_elements(c.data->'tasks') t WHERE t->>'assignee'=app.current_user_id()::text) OR
 EXISTS(SELECT 1 FROM jsonb_array_elements(c.data->'requisitions') r,
 jsonb_array_elements(r->'items') i WHERE app.onboarding_group_member(i->>'team') OR
 EXISTS(SELECT 1 FROM jsonb_array_elements(i->'steps') s WHERE s->>'user'=app.current_user_id()::text OR app.onboarding_group_member(s->>'group'))) OR
 EXISTS(SELECT 1 FROM lc_onboarding_note n WHERE n.case_id=c.id AND n.tenant_id=c.tenant_id AND (n.data->'mentions') ? app.current_user_id()::text)))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onboarding_case_labels(p_case uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH c AS (SELECT (data->'local')||(data->'source') AS f FROM lc_onboarding_case
 WHERE id=p_case AND tenant_id=app.current_tenant_id() AND (app.is_admin_for(company_id) OR app.onboarding_participant(id) OR (app.onboarding_v9_page_reader() OR app.onboarding_v9_record_reader()) AND company_id=ANY(app.onboarding_company_ids())))
 SELECT jsonb_strip_nulls(jsonb_build_object(
 'company',(SELECT legal_name FROM company,c WHERE company.tenant_id=app.current_tenant_id() AND company.id::text=c.f->>'company'),
 'businessGroup',(SELECT name FROM business_unit,c WHERE business_unit.tenant_id=app.current_tenant_id() AND business_unit.id::text=c.f->>'businessGroup'),
 'department',(SELECT name FROM department,c WHERE department.tenant_id=app.current_tenant_id() AND department.id::text=c.f->>'department'),
 'title',(SELECT title FROM position,c WHERE position.tenant_id=app.current_tenant_id() AND position.id::text=c.f->>'title'),
 'grade',(SELECT name FROM job_grade,c WHERE job_grade.tenant_id=app.current_tenant_id() AND job_grade.id::text=c.f->>'grade'),
 'supervisor',(SELECT p.full_name FROM employment e JOIN person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id,c WHERE e.tenant_id=app.current_tenant_id() AND e.id::text=c.f->>'supervisor')
 )) WHERE EXISTS(SELECT 1 FROM c)
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onboarding_current_personnel(p_case uuid,p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE c public.lc_onboarding_case%ROWTYPE; source jsonb; labels jsonb; cfg jsonb; private_access boolean; draft_day date; d public.employee_draft%ROWTYPE;
BEGIN
 IF app.current_user_id() IS NULL OR app.login_blocked(app.current_user_id()) OR p_day IS NULL OR NOT isfinite(p_day) THEN RETURN NULL; END IF;
 SELECT * INTO c FROM public.lc_onboarding_case WHERE id=p_case AND tenant_id=app.current_tenant_id();
 IF NOT FOUND OR c.data->>'state' NOT IN ('pending','submitted') OR NOT
   (app.is_admin_for(c.company_id) OR app.onboarding_participant(c.id) OR (app.onboarding_v9_page_reader() OR app.onboarding_v9_record_reader()) AND c.company_id=ANY(app.onboarding_company_ids())) THEN RETURN NULL; END IF;
 SELECT data INTO cfg FROM public.lc_onboarding_config WHERE tenant_id=c.tenant_id;
 private_access:=app.is_admin_for(c.company_id) AND (coalesce(cfg->'access'->'onboarding','[]'::jsonb) ? app.current_user_id()::text OR app.onboarding_v9_sections() IS NULL OR app.onboarding_v9_sections()->>'hr'='view');
 IF c.employment_id IS NOT NULL THEN
   SELECT jsonb_build_object('fullName',coalesce(p.full_name,''),'employeeId',coalesce(e.employee_code,''),'email',coalesce(p.primary_email,''),
    'joinDate',coalesce(e.join_date,e.hired_on)::text,'company',org.company_id::text,
    'department',coalesce(a.department_id::text,''),'title',coalesce(a.position_id::text,''),
    'businessGroup',coalesce(app.company_org_employment_unchecked(e.id,greatest(p_day,e.hired_on))->>'businessUnitId',''),
    'supervisor',coalesce(rl.manager_employment_id::text,'')) || CASE WHEN private_access AND app.is_admin_for(org.company_id) THEN jsonb_build_object(
    'costCentre',coalesce(a.cost_center_id::text,''),'ic',coalesce(st.ic_number,''),'passport',coalesce(st.passport_number,'')) ELSE '{}'::jsonb END
   INTO source FROM public.employment e JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
   JOIN LATERAL (SELECT app.company_org_employment_company(e.id,greatest(p_day,e.hired_on)) AS company_id) org ON true
   LEFT JOIN LATERAL (SELECT x.* FROM public.assignment x WHERE x.employment_id=e.id AND x.tenant_id=e.tenant_id AND x.company_id=org.company_id AND x.superseded_at IS NULL
    AND (x.valid_to IS NULL OR x.valid_to>p_day) ORDER BY (x.valid_from<=p_day) DESC,CASE WHEN x.valid_from<=p_day THEN x.valid_from END DESC,x.valid_from,x.id LIMIT 1) a ON true
   LEFT JOIN LATERAL (SELECT x.manager_employment_id FROM public.reporting_line x WHERE x.subordinate_employment_id=e.id AND x.tenant_id=e.tenant_id AND x.line_type='administrative' AND x.superseded_at IS NULL
    AND (x.valid_to IS NULL OR x.valid_to>p_day) ORDER BY (x.valid_from<=p_day) DESC,CASE WHEN x.valid_from<=p_day THEN x.valid_from END DESC,x.valid_from,x.id LIMIT 1) rl ON true
   LEFT JOIN public.employee_statutory_my st ON st.person_id=e.person_id AND st.tenant_id=e.tenant_id AND private_access
   WHERE e.id=c.employment_id AND e.tenant_id=c.tenant_id AND (org.company_id=c.company_id OR app.is_admin_for(c.company_id) AND app.is_admin_for(org.company_id));
 ELSE
   SELECT * INTO d FROM public.employee_draft WHERE id=c.source_draft_id AND tenant_id=c.tenant_id AND company_id=c.company_id;
   IF NOT FOUND THEN RETURN NULL; END IF;
   BEGIN draft_day:=coalesce(nullif(d.data->'employment'->>'hiredOn','')::date,p_day); EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN draft_day:=p_day; END;
   IF NOT isfinite(draft_day) THEN draft_day:=p_day; END IF;
   source:=jsonb_build_object('fullName',coalesce(d.data->'profile'->>'fullName',''),'employeeId',coalesce(d.reserved_employee_code,d.data->'profile'->>'employeeCode',''),
    'email',coalesce(d.data->'profile'->>'primaryEmail',''),'joinDate',coalesce(d.data->'employment'->>'hiredOn',''),'company',d.company_id::text,
    'department',coalesce(d.data->'employment'->>'departmentId',''),'title',coalesce(d.data->'employment'->>'positionId',''),
    'businessGroup',CASE WHEN app.company_organisation_managed() THEN coalesce(app.company_org_tags_unchecked(d.company_id,draft_day)->>'businessUnitId','') ELSE coalesce((SELECT business_unit_id::text FROM public.department WHERE tenant_id=c.tenant_id AND id::text=d.data->'employment'->>'departmentId'),'') END,
    'supervisor',coalesce(d.data->'employment'->>'reportingManagerEmploymentId','')) || CASE WHEN private_access THEN jsonb_build_object(
    'costCentre',coalesce(d.data->'employment'->>'costCenterId',''),'ic',coalesce(d.data->'profile'->>'icNumber',''),'passport',coalesce(d.data->'profile'->>'passportNumber','')) ELSE '{}'::jsonb END;
 END IF;
 IF source IS NULL THEN RETURN NULL; END IF;
 labels:=jsonb_strip_nulls(jsonb_build_object(
  'company',(SELECT legal_name FROM public.company WHERE tenant_id=c.tenant_id AND id::text=source->>'company'),
  'businessGroup',(SELECT name FROM public.business_unit WHERE tenant_id=c.tenant_id AND id::text=source->>'businessGroup'),
  'department',(SELECT name FROM public.department WHERE tenant_id=c.tenant_id AND id::text=source->>'department'),
  'title',(SELECT title FROM public.position WHERE tenant_id=c.tenant_id AND id::text=source->>'title'),
  'supervisor',(SELECT p.full_name FROM public.employment e JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id WHERE e.tenant_id=c.tenant_id AND e.id::text=source->>'supervisor'),
  'costCentre',(SELECT name FROM public.cost_center WHERE private_access AND tenant_id=c.tenant_id AND id::text=source->>'costCentre')));
 RETURN jsonb_build_object('source',source,'labels',labels);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onboarding_v9_case_values(p_case uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c lc_onboarding_case%ROWTYPE; p jsonb; cfg jsonb; result jsonb; hr boolean;
BEGIN
 IF app.current_user_id() IS NULL OR app.login_blocked(app.current_user_id()) OR NOT app.onboarding_v9_page_reader() THEN RETURN NULL; END IF;
 SELECT * INTO c FROM lc_onboarding_case WHERE id=p_case AND tenant_id=app.current_tenant_id(); IF NOT FOUND OR NOT (c.company_id=ANY(app.onboarding_company_ids())) THEN RETURN NULL; END IF;
 SELECT data INTO p FROM lc_onboarding_private WHERE case_id=c.id AND tenant_id=c.tenant_id;
 SELECT data INTO cfg FROM lc_v9_config WHERE tenant_id=c.tenant_id;
 hr:=app.is_admin_for(c.company_id) AND app.onboarding_v9_sections()->>'hr'='view';
 SELECT jsonb_build_object('caseValues',coalesce(jsonb_object_agg(a.key,a.value) FILTER(WHERE hr OR EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(cfg->'caseForms'->'onb','[]'::jsonb)) f WHERE f->>'key'=a.key AND coalesce((f->>'hrOnly')::boolean,false)=false)),'{}'::jsonb)) INTO result FROM jsonb_each(coalesce(p->'caseValues','{}'::jsonb)) a;
 IF p ? 'caseContactEmail' AND (hr OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(cfg->'caseForms'->'onb','[]'::jsonb)) f WHERE f->>'key'='email' AND f->>'hrOnly'='true')) THEN result:=result||jsonb_build_object('caseContactEmail',p->'caseContactEmail'); END IF;
 RETURN result;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onboarding_v9_save_case_values(p_case uuid,p_revision integer,p_patch jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c lc_onboarding_case%ROWTYPE; prior jsonb; cfg jsonb; answers jsonb;
BEGIN
 IF app.current_user_id() IS NULL OR app.login_blocked(app.current_user_id()) OR NOT app.onboarding_v9_case_actor() OR app.onboarding_v9_sections()->>'case'<>'view' THEN RAISE EXCEPTION 'Onboarding case actions are required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('audit-chain:'||app.current_tenant_id()::text));
 PERFORM pg_advisory_xact_lock(hashtextextended(app.current_tenant_id()::text||':onboarding',0));
 SELECT * INTO c FROM lc_onboarding_case WHERE id=p_case AND tenant_id=app.current_tenant_id() FOR UPDATE;
 IF FOUND AND NOT (c.company_id=ANY(app.onboarding_company_ids())) THEN RAISE EXCEPTION 'Onboarding case actions are required'; END IF;
 IF NOT FOUND OR c.revision<>p_revision OR c.data->>'state' NOT IN ('pending','submitted') OR NOT EXISTS(SELECT 1 FROM lc_onboarding_case written WHERE written.id=c.id AND written.xmin::text::bigint=(txid_current()%4294967296)) THEN RAISE EXCEPTION 'This case changed'; END IF;
 IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k NOT IN ('caseValues','caseContactEmail')) THEN RAISE EXCEPTION 'Invalid case field patch'; END IF;
 SELECT data INTO cfg FROM lc_v9_config WHERE tenant_id=c.tenant_id;
 answers:=coalesce(p_patch->'caseValues','{}'::jsonb);
 IF jsonb_typeof(answers) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_each(answers))>100 OR EXISTS(SELECT 1 FROM jsonb_each(answers) a WHERE jsonb_typeof(a.value)<>'string' OR length(a.value#>>'{}')>10000 OR a.key IN ('name','empNo','joinInput','position','dept','company','group','supervisor','ta','hireType','replacing','email','floor','costCentre','icNo','passportNo','notes','__proto__','constructor','prototype') OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(cfg->'caseForms'->'onb','[]'::jsonb)) f WHERE f->>'key'=a.key AND coalesce((f->>'hrOnly')::boolean,false)=false)) THEN RAISE EXCEPTION 'This case field requires HR access or is unavailable'; END IF;
 IF p_patch ? 'caseContactEmail' AND (jsonb_typeof(p_patch->'caseContactEmail')<>'string' OR length(p_patch->>'caseContactEmail')>254 OR (p_patch->>'caseContactEmail')<>'' AND (p_patch->>'caseContactEmail') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' OR EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(cfg->'caseForms'->'onb','[]'::jsonb)) f WHERE f->>'key'='email' AND f->>'hrOnly'='true')) THEN RAISE EXCEPTION 'This case contact is unavailable'; END IF;
 SELECT data INTO prior FROM lc_onboarding_private WHERE case_id=c.id AND tenant_id=c.tenant_id FOR UPDATE;
 IF prior IS NOT NULL THEN INSERT INTO lc_onboarding_private_revision(case_id,revision,tenant_id,company_id,data) VALUES(c.id,c.revision-1,c.tenant_id,c.company_id,prior) ON CONFLICT DO NOTHING; END IF;
 prior:=coalesce(prior,jsonb_build_object('source','{}'::jsonb,'local','{}'::jsonb));
 prior:=jsonb_set(prior,'{caseValues}',coalesce(prior->'caseValues','{}'::jsonb)||answers,true);
 IF p_patch ? 'caseContactEmail' THEN prior:=jsonb_set(prior,'{caseContactEmail}',p_patch->'caseContactEmail',true); END IF;
 INSERT INTO lc_onboarding_private(case_id,tenant_id,company_id,data) VALUES(c.id,c.tenant_id,c.company_id,prior) ON CONFLICT(case_id) DO UPDATE SET data=EXCLUDED.data;
END;
$$;
--> statement-breakpoint
-- True when a settings change reaches joiner work the caller cannot open: only a yes or no leaves, and only to a settings editor.
CREATE FUNCTION app.onboarding_open_work_elsewhere(p_groups text[],p_items text[],p_checklists boolean) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH scope AS MATERIALIZED (SELECT app.onboarding_company_ids() AS ids,app.is_admin() OR app.onboarding_page_access() AS opens)
 SELECT (app.onboarding_page_access() OR app.is_group_admin()) AND EXISTS(
  SELECT 1 FROM public.lc_onboarding_case c,scope s WHERE c.tenant_id=app.current_tenant_id()
   AND NOT (s.opens AND c.company_id=ANY(s.ids)) AND NOT app.onboarding_participant(c.id) AND (
   coalesce(p_checklists,false) AND c.data->>'state'='submitted' AND c.data->>'personnelStatus'='Draft'
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(c.data->'tasks') t WHERE t->>'group'=ANY(p_groups) AND t->>'status'<>'done')
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(c.data->'requisitions') r,jsonb_array_elements(r->'items') i
    WHERE r->>'cancelledAt' IS NULL AND r->>'handedAt' IS NULL AND (i->>'team'=ANY(p_groups) OR i->>'catalogueId'=ANY(p_items)
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(i->'steps') p WHERE p->>'group'=ANY(p_groups) AND p->>'status'='pending')))))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onboarding_open_work_elsewhere(text[],text[],boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onboarding_open_work_elsewhere(text[],text[],boolean) TO ai_hr_app;
--> statement-breakpoint
ALTER POLICY onb_case_read ON public.lc_onboarding_case
 USING (tenant_id = app.current_tenant_id() AND ((company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[]) AND ((SELECT app.is_admin()) OR (SELECT app.onboarding_v9_page_reader()) OR (SELECT app.onboarding_v9_record_reader()))) OR app.onboarding_participant(id)));
--> statement-breakpoint
ALTER POLICY onb_case_update ON public.lc_onboarding_case
 USING (tenant_id = app.current_tenant_id() AND ((company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[]) AND ((SELECT app.is_admin()) OR (SELECT app.onboarding_v9_case_actor()))) OR app.onboarding_participant(id)));
--> statement-breakpoint
ALTER POLICY onb_revision_read ON public.lc_onboarding_case_revision
 USING (tenant_id = app.current_tenant_id() AND ((company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[]) AND ((SELECT app.is_admin()) OR (SELECT app.onboarding_page_access()))) OR app.onboarding_participant(case_id)));
--> statement-breakpoint
ALTER POLICY onb_v9_revision_append ON public.lc_onboarding_case_revision
 WITH CHECK (tenant_id = app.current_tenant_id() AND company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[]) AND (SELECT app.onboarding_v9_case_actor()));
--> statement-breakpoint
ALTER POLICY onb_v9_note_read ON public.lc_onboarding_note
 USING (tenant_id = app.current_tenant_id() AND (SELECT app.onboarding_v9_sections())->>'notes' = 'view' AND EXISTS (SELECT 1 FROM public.lc_onboarding_case c WHERE c.id = lc_onboarding_note.case_id AND c.tenant_id = app.current_tenant_id() AND c.company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[])));
--> statement-breakpoint
ALTER POLICY onb_v9_note_append ON public.lc_onboarding_note
 WITH CHECK (tenant_id = app.current_tenant_id() AND (SELECT app.onboarding_v9_case_actor()) AND (SELECT app.onboarding_v9_sections())->>'notes' = 'view' AND data->>'by' = app.current_user_id()::text AND EXISTS (SELECT 1 FROM public.lc_onboarding_case c WHERE c.id = lc_onboarding_note.case_id AND c.tenant_id = app.current_tenant_id() AND c.company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[])));
--> statement-breakpoint
ALTER POLICY onb_v9_note_edit ON public.lc_onboarding_note
 USING (tenant_id = app.current_tenant_id() AND (SELECT app.onboarding_v9_case_actor()) AND (SELECT app.onboarding_v9_sections())->>'notes' = 'view' AND data->>'by' = app.current_user_id()::text AND EXISTS (SELECT 1 FROM public.lc_onboarding_case c WHERE c.id = lc_onboarding_note.case_id AND c.tenant_id = app.current_tenant_id() AND c.company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[])))
 WITH CHECK (tenant_id = app.current_tenant_id() AND (SELECT app.onboarding_v9_case_actor()) AND data->>'by' = app.current_user_id()::text AND EXISTS (SELECT 1 FROM public.lc_onboarding_case c WHERE c.id = lc_onboarding_note.case_id AND c.tenant_id = app.current_tenant_id() AND c.company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[])));
--> statement-breakpoint
ALTER POLICY onb_v9_seen ON public.lc_onboarding_seen
 WITH CHECK (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id() AND (SELECT app.onboarding_v9_page_reader()) AND EXISTS (SELECT 1 FROM public.lc_onboarding_case c WHERE c.id = lc_onboarding_seen.case_id AND c.tenant_id = app.current_tenant_id() AND c.company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[])));
--> statement-breakpoint
ALTER POLICY onb_v9_seen_update ON public.lc_onboarding_seen
 USING (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id() AND (SELECT app.onboarding_v9_page_reader()) AND EXISTS (SELECT 1 FROM public.lc_onboarding_case c WHERE c.id = lc_onboarding_seen.case_id AND c.tenant_id = app.current_tenant_id() AND c.company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[])))
 WITH CHECK (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id() AND (SELECT app.onboarding_v9_page_reader()) AND EXISTS (SELECT 1 FROM public.lc_onboarding_case c WHERE c.id = lc_onboarding_seen.case_id AND c.tenant_id = app.current_tenant_id() AND c.company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[])));
--> statement-breakpoint
ALTER POLICY onb_notice_read ON public.lc_onboarding_notice
 USING (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id() AND (((SELECT app.onboarding_page_access()) AND EXISTS (SELECT 1 FROM public.lc_onboarding_case c WHERE c.id = lc_onboarding_notice.case_id AND c.tenant_id = app.current_tenant_id() AND c.company_id = ANY ((SELECT app.onboarding_company_ids())::uuid[]))) OR app.onboarding_participant(case_id)));
--> statement-breakpoint
DROP POLICY onb_v9_group_read ON public.lc_onboarding_case;
--> statement-breakpoint
DROP POLICY onb_v9_case_actions ON public.lc_onboarding_case;
