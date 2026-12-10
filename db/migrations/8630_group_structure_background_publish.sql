-- Board 87757bca (follow-up to bdaae643 revision 2): Group structure publication runs in the background. Applies as the
-- restricted ai_hr_owner. One new owner-only table, one bulk-job kind, new definers, and three restated 2126 function
-- bodies (each from its exact installed source plus the lines named below). No change to an existing table, column,
-- constraint, index, policy or owner, no data change and no Access-exclusive lock.
--
-- Publish (app.company_organisation_publication_start, in the doer's request) keeps every check the old Continue path
-- made (process + begin: the current scoped HR doer, a current independent checker, the exact fresh frozen source) and,
-- in one transaction, writes the run's dated mapping rows, marks the run 'published' (so the new structure applies from
-- its effective date at once, through the unchanged readers keyed on 'published': app.company_org_mapping_at and every
-- reader built on it, Rewards, Review Plans and personnel facts, as the 8230 Business Unit change did), appends the
-- organisation-tag-run.published event with the same payload as before, and records the publication. The caller then
-- queues a 'company_organisation_publication' job in the same transaction and links it
-- (app.company_organisation_publication_job). Each employee whose tags change is then brought in line by the job, one
-- employee per step: the employment's company is re-derived on its projection date and refused with a reason when it no
-- longer matches the frozen row (or the employment ended); the stored assignment is projected by the native owner
-- (core/org.ts projectEmploymentOrganisationAssignmentTx) and the employee's classification and its
-- employment.organisation-tagged event are recorded exactly as the old finish did (same idempotency key
-- organisation-run:<run>:<employment>, skipped when an identical classification exists). A row's 'staged' flag marks an
-- employee brought in line, so a published run still ends with every row staged, exactly as before.
--
-- While a publication of the tenant is updating employees (company_organisation_publication.finished_at IS NULL, one at
-- a time by a partial unique index), no other Group structure change can be published (Publish, Retry and the old
-- begin_company_organisation_publication refuse); proposals can still be prepared and checked. The run view reports
-- such a run as 'publishing' with its progress; the stored run state stays 'published'.
--
-- Writers of company_organisation_run_row reviewed: prepare (insert), process (staged, stale outcome), begin (none),
-- finish (none) and the new start (staged), step (failed outcome and reason), record (staged, outcome back to 'changed'
-- and its original reason) and finish_job (failed outcome and reason for refused steps). Only publications started by
-- the new start reach the new writers.
CREATE TABLE public.company_organisation_publication(
 run_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 job_id uuid,
 started_by uuid NOT NULL,
 started_at timestamp with time zone NOT NULL DEFAULT now(),
 finished_at timestamp with time zone,
 attempts integer NOT NULL DEFAULT 1 CHECK(attempts>=1),
 FOREIGN KEY(run_id,tenant_id) REFERENCES public.company_organisation_run(id,tenant_id),
 FOREIGN KEY(started_by,tenant_id) REFERENCES public.app_user(id,tenant_id)
);
--> statement-breakpoint
-- One publication updates employees at a time per tenant.
CREATE UNIQUE INDEX company_organisation_publication_one_open ON public.company_organisation_publication(tenant_id) WHERE finished_at IS NULL;
--> statement-breakpoint
ALTER TABLE public.company_organisation_publication ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.company_organisation_publication FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The background job (core/company-organisation-publication-job.ts, default lane). User-started only, never scheduled.
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES('company_organisation_publication',NULL,'tenant','{"runId":"string"}'::jsonb,1024,false);
--> statement-breakpoint
-- The run the caller's own running publication job serves. Internal.
CREATE FUNCTION app.company_org_publication_job_run(p_run uuid,p_job uuid) RETURNS public.company_organisation_run LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r company_organisation_run;BEGIN
 SELECT x.* INTO r FROM company_organisation_run x JOIN company_organisation_publication p ON p.run_id=x.id AND p.tenant_id=x.tenant_id
  JOIN bulk_job j ON j.id=p.job_id AND j.tenant_id=p.tenant_id
 WHERE x.id=p_run AND x.tenant_id=app.current_tenant_id() AND x.state='published' AND p.job_id=p_job AND p.finished_at IS NULL
  AND j.kind='company_organisation_publication' AND j.created_by=app.current_user_id() AND x.requested_by=app.current_user_id()
  AND j.input->>'runId'=p_run::text AND j.state IN('preparing','running','finalizing');
 IF r.id IS NULL THEN RAISE EXCEPTION 'Group structure publication is unavailable' USING ERRCODE='42501';END IF;
 RETURN r;
END $$;
--> statement-breakpoint
-- Publish. Returns {"outcome":"started","companyIds":[…]} (the caller queues and links the job in the same transaction),
-- "stale" (the source changed: the run is marked stale exactly as the old Continue did), "busy" (another publication of
-- the tenant is still updating employees; nothing changed) or "published" (already published; nothing changed).
CREATE FUNCTION app.company_organisation_publication_start(p_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r company_organisation_run;v_actor uuid:=app.current_user_id();v_counts jsonb;BEGIN
 PERFORM app.company_org_lock();SELECT * INTO r FROM company_organisation_run WHERE id=p_id AND tenant_id=app.current_tenant_id() FOR UPDATE;
 IF r.id IS NULL OR NOT app.principal_snapshot_current() OR r.requested_by IS DISTINCT FROM v_actor OR NOT app.company_org_hr(v_actor,r.authority_company_ids) OR NOT app.company_org_hr_proposed(v_actor,r.authority_company_ids,r.mapping) OR EXISTS(SELECT 1 FROM unnest(r.company_ids) c WHERE NOT app.access_workforce_company(c,'workforce.maintain')) THEN RAISE EXCEPTION 'The current scoped HR doer must execute this run' USING ERRCODE='42501';END IF;
 IF r.state='published' THEN RETURN jsonb_build_object('outcome','published');END IF;
 IF r.state NOT IN('approved','staging') OR r.checked_by IS NULL THEN RAISE EXCEPTION 'Independent approval is required before staging';END IF;
 IF EXISTS(SELECT 1 FROM company_organisation_publication p WHERE p.tenant_id=r.tenant_id AND p.finished_at IS NULL) THEN RETURN jsonb_build_object('outcome','busy');END IF;
 IF NOT app.company_org_run_fresh(r.id) OR NOT app.company_org_run_checker(r.checked_by,r.id) THEN
  UPDATE company_organisation_run SET state='stale',failure='Source or actor eligibility changed. Prepare and approve a fresh preview.' WHERE id=r.id;
  UPDATE company_organisation_run_row SET outcome='failed',reason='The approved source changed; no version was published.' WHERE run_id=r.id AND outcome<>'skipped';
  PERFORM app.company_org_append_event(r.tenant_id,'organisation-tag-run',r.id,'organisation-tag-run.stale','user',v_actor,jsonb_build_object('digest',r.digest));
  RETURN jsonb_build_object('outcome','stale');
 END IF;
 PERFORM 1 FROM company WHERE tenant_id=r.tenant_id AND id=ANY(r.company_ids) ORDER BY id FOR UPDATE;
 -- The counts the published event carried before: every row staged.
 SELECT jsonb_build_object('total',count(*),'changed',count(*) FILTER(WHERE outcome='changed'),'unchanged',count(*) FILTER(WHERE outcome='unchanged'),'skipped',count(*) FILTER(WHERE outcome='skipped'),'failed',count(*) FILTER(WHERE outcome='failed'),'staged',count(*)) INTO v_counts FROM company_organisation_run_row WHERE run_id=r.id;
 -- Nothing to do for an unchanged or skipped employee; a changed one is staged when the job has brought it in line.
 UPDATE company_organisation_run_row SET staged=(outcome<>'changed') WHERE run_id=r.id AND staged IS DISTINCT FROM (outcome<>'changed');
 IF r.kind<>'retag' THEN
  INSERT INTO company_organisation_mapping(run_id,tenant_id,company_id,business_unit_id,parent_company_id,business_group_id)
  SELECT r.id,r.tenant_id,entry.key::uuid,nullif(entry.value->>'businessUnitId','')::uuid,nullif(entry.value->>'parentCompanyId','')::uuid,(app.company_org_resolve(entry.key::uuid,r.mapping,true)->>'businessGroupId')::uuid
  FROM jsonb_each(r.mapping) entry WHERE entry.key::uuid=ANY(r.company_ids);
 END IF;
 UPDATE company_organisation_run SET state='published',published_at=now() WHERE id=r.id;
 INSERT INTO company_organisation_publication(run_id,tenant_id,started_by) VALUES(r.id,r.tenant_id,v_actor);
 UPDATE company_organisation_source_epoch SET revision=revision+1 WHERE tenant_id=r.tenant_id;
 PERFORM app.company_org_append_event(r.tenant_id,'organisation-tag-run',r.id,'organisation-tag-run.published','user',v_actor,jsonb_build_object('digest',r.digest,'effectiveOn',r.effective_on,'checkedBy',r.checked_by,'counts',v_counts));
 RETURN jsonb_build_object('outcome','started','companyIds',to_jsonb(r.company_ids));
END $$;
--> statement-breakpoint
-- Retry failed employees (or a stopped job's remaining ones): the doer reopens the finished or stopped publication for a
-- new job. Returns {"outcome":"retry","companyIds":[…]} (the caller queues and links the job in the same transaction),
-- "busy" (another publication is updating employees) or "nothing" (no employee is left to update).
CREATE FUNCTION app.company_organisation_publication_retry(p_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r company_organisation_run;p company_organisation_publication;v_actor uuid:=app.current_user_id();v_job_state text;v_left integer;BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('company-organisation:'||app.current_tenant_id()::text,0));
 SELECT * INTO r FROM company_organisation_run WHERE id=p_id AND tenant_id=app.current_tenant_id();
 SELECT * INTO p FROM company_organisation_publication WHERE run_id=p_id AND tenant_id=app.current_tenant_id() FOR UPDATE;
 IF r.id IS NULL OR p.run_id IS NULL OR r.state<>'published' OR NOT app.principal_snapshot_current() OR r.requested_by IS DISTINCT FROM v_actor OR NOT app.company_org_hr(v_actor,r.authority_company_ids) OR EXISTS(SELECT 1 FROM unnest(r.company_ids) c WHERE NOT app.access_workforce_company(c,'workforce.maintain')) THEN RAISE EXCEPTION 'The current scoped HR doer must execute this run' USING ERRCODE='42501';END IF;
 SELECT j.state INTO v_job_state FROM bulk_job j WHERE j.id=p.job_id AND j.tenant_id=p.tenant_id;
 IF p.finished_at IS NULL AND v_job_state IN('queued','preparing','running','finalizing','discarding') THEN RAISE EXCEPTION 'Employees are still being updated' USING ERRCODE='55000';END IF;
 IF EXISTS(SELECT 1 FROM company_organisation_publication o WHERE o.tenant_id=p.tenant_id AND o.finished_at IS NULL AND o.run_id<>p.run_id) THEN RETURN jsonb_build_object('outcome','busy');END IF;
 SELECT count(*) INTO v_left FROM company_organisation_run_row WHERE run_id=r.id AND outcome IN('changed','failed') AND NOT staged;
 IF v_left=0 THEN RETURN jsonb_build_object('outcome','nothing');END IF;
 UPDATE company_organisation_publication SET finished_at=NULL,job_id=NULL,attempts=attempts+1 WHERE run_id=p.run_id AND tenant_id=p.tenant_id;
 PERFORM app.company_org_append_event(r.tenant_id,'organisation-tag-run',r.id,'organisation-tag-run.retried','user',v_actor,jsonb_build_object('digest',r.digest,'employees',v_left,'attempt',p.attempts+1));
 RETURN jsonb_build_object('outcome','retry','companyIds',to_jsonb(r.company_ids));
END $$;
--> statement-breakpoint
-- Links the job the caller queued in this transaction to the publication it started or reopened.
CREATE FUNCTION app.company_organisation_publication_job(p_id uuid,p_job uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.principal_snapshot_current() OR NOT EXISTS(SELECT 1 FROM bulk_job j WHERE j.id=p_job AND j.tenant_id=app.current_tenant_id() AND j.kind='company_organisation_publication'
  AND j.created_by=app.current_user_id() AND j.state='queued' AND j.input->>'runId'=p_id::text) THEN RAISE EXCEPTION 'Group structure publication is unavailable' USING ERRCODE='42501';END IF;
 UPDATE company_organisation_publication p SET job_id=p_job FROM company_organisation_run r
 WHERE p.run_id=p_id AND p.tenant_id=app.current_tenant_id() AND r.id=p.run_id AND r.tenant_id=p.tenant_id AND r.requested_by=app.current_user_id() AND p.finished_at IS NULL AND p.job_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Group structure publication is unavailable' USING ERRCODE='42501';END IF;
END $$;
--> statement-breakpoint
-- The job's prepare, once per job: the creator's HR administration with workforce.maintain over the run's whole
-- authority scope (set-based, without the sign-in admission bridge, as the 8230 re-tag job did), then the employees still
-- to bring in line, one statement.
CREATE FUNCTION app.company_organisation_publication_plan(p_run uuid,p_job uuid) RETURNS TABLE(employment_id uuid,company_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r company_organisation_run;BEGIN
 r:=app.company_org_publication_job_run(p_run,p_job);
 IF NOT app.principal_snapshot_current() OR NOT app.company_bu_doer_authorised(app.current_user_id(),r.authority_company_ids) OR EXISTS(SELECT 1 FROM unnest(r.company_ids) c WHERE NOT app.access_workforce_company(c,'workforce.maintain')) THEN RAISE EXCEPTION 'HR administration of the entire affected scope is required' USING ERRCODE='42501';END IF;
 RETURN QUERY SELECT x.employment_id,x.company_id FROM company_organisation_run_row x WHERE x.run_id=r.id AND x.tenant_id=r.tenant_id AND x.outcome IN('changed','failed') AND NOT x.staged ORDER BY x.employment_id;
END $$;
--> statement-breakpoint
-- One employee, before its projection: whether it still belongs to the frozen row. Returns {"done":true} (already
-- brought in line), {"failed":true,"reason":…} (recorded on the row; the others carry on) or {"projectionOn":…}.
CREATE FUNCTION app.company_organisation_publication_step(p_run uuid,p_job uuid,p_employment uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r company_organisation_run;x company_organisation_run_row;v_reason text;BEGIN
 r:=app.company_org_publication_job_run(p_run,p_job);
 SELECT * INTO x FROM company_organisation_run_row WHERE run_id=r.id AND tenant_id=r.tenant_id AND employment_id=p_employment FOR UPDATE;
 IF x.run_id IS NULL OR x.outcome NOT IN('changed','failed') THEN RAISE EXCEPTION 'This employee is not part of the publication' USING ERRCODE='42501';END IF;
 IF x.staged THEN RETURN jsonb_build_object('done',true);END IF;
 IF app.company_org_employment_company(p_employment,coalesce(x.projection_on,r.effective_on)) IS DISTINCT FROM x.company_id THEN v_reason:='Moved to another company after the check';
 ELSIF x.projection_on IS NOT NULL AND NOT app.company_org_active(p_employment,x.projection_on) THEN v_reason:='Employment ended after the check';
 END IF;
 IF v_reason IS NOT NULL THEN
  UPDATE company_organisation_run_row SET outcome='failed',reason=v_reason WHERE run_id=x.run_id AND employment_id=x.employment_id;
  RETURN jsonb_build_object('failed',true,'reason',v_reason);
 END IF;
 RETURN jsonb_build_object('projectionOn',x.projection_on);
END $$;
--> statement-breakpoint
-- One employee, after its projection: the old finish's per-employee check and record (the stored assignment carries the
-- new Business Unit on the projection date; one classification and event, keyed organisation-run:<run>:<employment>,
-- none when an identical classification exists), then the row is staged. Idempotent.
CREATE FUNCTION app.company_organisation_publication_record(p_run uuid,p_job uuid,p_employment uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r company_organisation_run;x company_organisation_run_row;k text;new_id uuid;BEGIN
 PERFORM app.access_workforce_write_lock();
 r:=app.company_org_publication_job_run(p_run,p_job);
 SELECT * INTO x FROM company_organisation_run_row WHERE run_id=r.id AND tenant_id=r.tenant_id AND employment_id=p_employment FOR UPDATE;
 IF x.run_id IS NULL OR x.outcome NOT IN('changed','failed') OR NOT app.access_workforce_employment(p_employment,'workforce.maintain') THEN RAISE EXCEPTION 'Organisation write scope is unavailable' USING ERRCODE='42501';END IF;
 IF x.staged THEN RETURN jsonb_build_object('done',true);END IF;
 IF x.projection_on IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM assignment a WHERE a.tenant_id=r.tenant_id AND a.employment_id=x.employment_id AND a.superseded_at IS NULL AND a.valid_from<=x.projection_on AND (a.valid_to IS NULL OR a.valid_to>x.projection_on) AND coalesce(a.company_id,(SELECT company_id FROM employment WHERE id=a.employment_id AND tenant_id=a.tenant_id))=x.company_id AND a.business_unit_id IS NOT DISTINCT FROM nullif(x.after_tags->>'businessUnitId','')::uuid) THEN
  RAISE EXCEPTION 'The employee''s assignment could not be brought in line with the new structure' USING ERRCODE='55000';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM employment_organisation_classification c WHERE c.tenant_id=r.tenant_id AND c.employment_id=x.employment_id AND c.company_id=x.company_id AND c.effective_on=r.effective_on AND c.tags=x.after_tags) THEN
  k:='organisation-run:'||r.id::text||':'||x.employment_id::text;
  INSERT INTO employment_organisation_classification(tenant_id,employment_id,company_id,effective_on,mapping_version_id,tags,trigger,actor_id,idempotency_key)
   VALUES(r.tenant_id,x.employment_id,x.company_id,r.effective_on,(x.after_tags->>'mappingVersionId')::uuid,x.after_tags,CASE WHEN r.kind='retag' THEN 'retag' ELSE 'restructure' END,r.requested_by,k) ON CONFLICT(tenant_id,idempotency_key) DO NOTHING RETURNING id INTO new_id;
  IF new_id IS NOT NULL THEN PERFORM app.company_org_append_event(r.tenant_id,'employment',x.employment_id,'employment.organisation-tagged','user',r.requested_by,x.employment_id,jsonb_build_object('companyId',x.company_id,'before',x.before_tags,'after',x.after_tags,'effectiveOn',r.effective_on,'trigger',CASE WHEN r.kind='retag' THEN 'retag' ELSE 'restructure' END,'runId',r.id,'checkedBy',r.checked_by));END IF;
 END IF;
 UPDATE company_organisation_run_row SET staged=true,outcome='changed',reason=CASE WHEN x.outcome='failed' THEN x.after_tags->>'reason' ELSE x.reason END WHERE run_id=x.run_id AND employment_id=x.employment_id;
 RETURN jsonb_build_object('recorded',new_id IS NOT NULL);
END $$;
--> statement-breakpoint
-- The job's finalize: a step the kernel refused (p_errors: its employment id and message) and any employee left
-- behind are recorded as failed with the reason; the publication is finished, with its event and counts.
CREATE FUNCTION app.company_organisation_publication_finish(p_run uuid,p_job uuid,p_errors jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r company_organisation_run;v_counts jsonb;BEGIN
 r:=app.company_org_publication_job_run(p_run,p_job);
 PERFORM 1 FROM company_organisation_publication WHERE run_id=r.id AND tenant_id=r.tenant_id FOR UPDATE;
 IF jsonb_typeof(coalesce(p_errors,'[]'::jsonb))<>'array' THEN RAISE EXCEPTION 'Invalid publication errors' USING ERRCODE='22023';END IF;
 UPDATE company_organisation_run_row x SET outcome='failed',reason=left(coalesce(nullif(btrim(e.message),''),'This employee could not be updated.'),1000)
 FROM (SELECT DISTINCT ON (value->>'ref') value->>'ref' AS ref,value->>'message' AS message FROM jsonb_array_elements(coalesce(p_errors,'[]'::jsonb)) ORDER BY value->>'ref') e
 WHERE x.run_id=r.id AND x.tenant_id=r.tenant_id AND x.employment_id::text=e.ref AND NOT x.staged AND x.outcome IN('changed','failed');
 UPDATE company_organisation_run_row SET outcome='failed',reason='This employee was not updated. Use Retry failed employees.' WHERE run_id=r.id AND tenant_id=r.tenant_id AND outcome='changed' AND NOT staged;
 UPDATE company_organisation_publication SET finished_at=now() WHERE run_id=r.id AND tenant_id=r.tenant_id;
 SELECT jsonb_build_object('updated',count(*) FILTER(WHERE outcome='changed' AND staged),'failed',count(*) FILTER(WHERE outcome='failed')) INTO v_counts FROM company_organisation_run_row WHERE run_id=r.id;
 PERFORM app.company_org_append_event(r.tenant_id,'organisation-tag-run',r.id,'organisation-tag-run.employees-updated','user',r.requested_by,jsonb_build_object('digest',r.digest,'jobId',p_job,'counts',v_counts));
 RETURN v_counts;
END $$;
--> statement-breakpoint
-- The complete report rows of a run for Download complete report: admitted once, one statement, ordered as the report.
CREATE FUNCTION app.company_organisation_run_report_rows(p_id uuid) RETURNS TABLE(employment_id uuid,employee text,employee_code text,company_id uuid,company text,status text,before_tags jsonb,after_tags jsonb,before_labels jsonb,after_labels jsonb,outcome text,reason text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.company_org_run_access(p_id) THEN RAISE EXCEPTION 'Organisation report is unavailable' USING ERRCODE='42501';END IF;
 RETURN QUERY SELECT x.employment_id,x.employee_name,x.employee_code,x.company_id,x.company_name,x.status,x.before_tags,x.after_tags,x.before_labels,x.after_labels,x.outcome,x.reason
 FROM company_organisation_run_row x WHERE x.run_id=p_id AND x.tenant_id=app.current_tenant_id() ORDER BY x.employment_id;
END $$;
--> statement-breakpoint
-- Restated from 2126 with the publication's progress: 'state' reads 'publishing' while its employees are being updated,
-- 'publication' carries the progress, failures and Retry, and 'publishBlocked' says another publication is running.
CREATE OR REPLACE FUNCTION app.company_organisation_run_view(p_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r company_organisation_run;counts jsonb;p company_organisation_publication;v_job text;v_status text;v_publication jsonb;v_state text;BEGIN
 IF NOT app.company_org_run_access(p_id) THEN RAISE EXCEPTION 'Organisation run is unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM company_organisation_run WHERE id=p_id AND tenant_id=app.current_tenant_id();
 SELECT jsonb_build_object('total',count(*),'changed',count(*) FILTER(WHERE outcome='changed'),'unchanged',count(*) FILTER(WHERE outcome='unchanged'),'skipped',count(*) FILTER(WHERE outcome='skipped'),'failed',count(*) FILTER(WHERE outcome='failed'),'staged',count(*) FILTER(WHERE staged)) INTO counts FROM company_organisation_run_row WHERE run_id=r.id;
 v_state:=r.state;
 SELECT * INTO p FROM company_organisation_publication WHERE run_id=r.id AND tenant_id=r.tenant_id;
 IF p.run_id IS NOT NULL THEN
  SELECT j.state INTO v_job FROM bulk_job j WHERE j.id=p.job_id AND j.tenant_id=p.tenant_id;
  v_status:=CASE WHEN p.finished_at IS NOT NULL THEN 'finished' WHEN v_job='queued' THEN 'queued' WHEN v_job IN('preparing','running','finalizing','discarding') THEN 'running' ELSE 'stopped' END;
  IF p.finished_at IS NULL THEN v_state:='publishing';END IF;
  SELECT jsonb_build_object('status',v_status,'attempt',p.attempts,'startedAt',p.started_at,'finishedAt',p.finished_at,
   'total',count(*) FILTER(WHERE outcome IN('changed','failed')),'updated',count(*) FILTER(WHERE outcome='changed' AND staged),'failed',count(*) FILTER(WHERE outcome='failed'),
   'canRetry',v_status IN('finished','stopped') AND count(*) FILTER(WHERE outcome IN('changed','failed') AND NOT staged)>0 AND r.requested_by=app.current_user_id()
    AND NOT EXISTS(SELECT 1 FROM company_organisation_publication o WHERE o.tenant_id=r.tenant_id AND o.finished_at IS NULL AND o.run_id<>r.id) AND app.company_org_hr(app.current_user_id(),r.authority_company_ids),
   'failures',(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',f.employment_id,'employee',f.employee_name,'employeeCode',f.employee_code,'company',f.company_name,'reason',f.reason) ORDER BY f.employee_name,f.employment_id),'[]') FROM(
    SELECT employment_id,employee_name,employee_code,company_name,reason FROM company_organisation_run_row WHERE run_id=r.id AND outcome='failed' ORDER BY employee_name,employment_id LIMIT 200)f))
  INTO v_publication FROM company_organisation_run_row WHERE run_id=r.id;
 END IF;
 RETURN jsonb_build_object('id',r.id,'kind',r.kind,'effectiveOn',r.effective_on,'state',v_state,'digest',r.digest,'requestedBy',r.requested_by,'checkedBy',r.checked_by,'counts',counts,'companyIds',r.company_ids,'structure',coalesce(r.structure,'[]'),'failure',r.failure,'canApprove',r.state='prepared' AND app.company_org_run_checker(app.current_user_id(),r.id),'canProcess',r.state IN('approved','staging') AND r.requested_by=app.current_user_id() AND app.company_org_hr(app.current_user_id(),r.authority_company_ids),
  'publication',v_publication,'publishBlocked',EXISTS(SELECT 1 FROM company_organisation_publication o WHERE o.tenant_id=r.tenant_id AND o.finished_at IS NULL AND o.run_id<>r.id));
END $$;
--> statement-breakpoint
-- Restated from 2126 with one more refusal: the old Continue path never publishes while a background publication of
-- the tenant is still updating employees.
CREATE OR REPLACE FUNCTION app.begin_company_organisation_publication(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r company_organisation_run;entry record;BEGIN
 PERFORM app.company_org_lock();SELECT * INTO r FROM company_organisation_run WHERE id=p_id AND tenant_id=app.current_tenant_id() FOR UPDATE;
 IF r.id IS NULL OR NOT app.principal_snapshot_current() OR r.requested_by IS DISTINCT FROM app.current_user_id() OR NOT app.company_org_hr(r.requested_by,r.authority_company_ids) OR NOT app.company_org_hr_proposed(r.requested_by,r.authority_company_ids,r.mapping) OR NOT app.company_org_run_checker(r.checked_by,r.id) OR r.state<>'staging' OR EXISTS(SELECT 1 FROM company_organisation_run_row WHERE run_id=r.id AND NOT staged) OR NOT app.company_org_run_fresh(r.id) THEN RAISE EXCEPTION 'The exact current approved population must be staged before publication' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM company_organisation_publication p WHERE p.tenant_id=r.tenant_id AND p.finished_at IS NULL) THEN RAISE EXCEPTION 'Another Group structure change is still updating employees. Publish this one when it finishes.' USING ERRCODE='55000';END IF;
 PERFORM 1 FROM company WHERE tenant_id=r.tenant_id AND id=ANY(r.company_ids) ORDER BY id FOR UPDATE;
 PERFORM 1 FROM employment WHERE tenant_id=r.tenant_id AND id IN(SELECT employment_id FROM company_organisation_run_row WHERE run_id=r.id) ORDER BY id FOR UPDATE;
 PERFORM 1 FROM assignment WHERE tenant_id=r.tenant_id AND employment_id IN(SELECT employment_id FROM company_organisation_run_row WHERE run_id=r.id) ORDER BY id FOR UPDATE;
 INSERT INTO company_organisation_publish_lease(xact_id,tenant_id,run_id,actor_id) VALUES(pg_current_xact_id(),r.tenant_id,r.id,app.current_user_id());
 IF r.kind<>'retag' THEN
  FOR entry IN SELECT key,value FROM jsonb_each(r.mapping) WHERE key::uuid=ANY(r.company_ids) LOOP
   INSERT INTO company_organisation_mapping(run_id,tenant_id,company_id,business_unit_id,parent_company_id,business_group_id)
   VALUES(r.id,r.tenant_id,entry.key::uuid,nullif(entry.value->>'businessUnitId','')::uuid,nullif(entry.value->>'parentCompanyId','')::uuid,(app.company_org_resolve(entry.key::uuid,r.mapping,true)->>'businessGroupId')::uuid);
  END LOOP;
 END IF;
END $$;
--> statement-breakpoint
-- Grants: Publish, Retry, the job link, the job's prepare/step/record/finish and the export rows are the application's;
-- the job-run check is internal. The restated view and begin keep their installed grants (CREATE OR REPLACE).
DO $$ DECLARE f record;BEGIN FOR f IN SELECT p.oid::regprocedure signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app' AND p.proname IN(
 'company_org_publication_job_run','company_organisation_publication_start','company_organisation_publication_retry','company_organisation_publication_job','company_organisation_publication_plan',
 'company_organisation_publication_step','company_organisation_publication_record','company_organisation_publication_finish','company_organisation_run_report_rows') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,ai_hr_app',f.signature);
 IF f.proname<>'company_org_publication_job_run' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ai_hr_app',f.signature);END IF;
 END LOOP;END $$;
