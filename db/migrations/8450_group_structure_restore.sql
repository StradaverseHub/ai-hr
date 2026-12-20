-- Board bdaae643, plan revision 2 (owner-approved reversal of the 8230 change): the Group structure and organisation
-- tags page (Configure mappings) is the place a company's Business Unit and parent company are prepared, checked by a
-- different person and published again. Applies as the restricted ai_hr_owner. Grants only, behind a cutover fence:
-- no table, column, constraint, index, policy, function body, owner or row changes, and no Access-exclusive lock.
--
-- 1. Cutover fence. The Organization page's Business Unit change (8230) is retired by this migration, so nothing it
--    started may be left half done: no change still waiting for its check, no confirmed change whose employee re-tag is
--    owed, failed or stopped, and no re-tag job still queued or running, in any tenant. Each must be reconciled on the
--    release that still has the 8230 screens (the doer withdraws or the checker decides the waiting change; an HR
--    Admin finishes the re-tag) before this release is installed. Confirmed changes stay as published runs and keep
--    their dated mapping rows: every organisation reader (app.company_org_mapping_at and the readers built on it)
--    orders them with the reviewed runs by effective date, publication time and id, exactly as before.
DO $fence$
DECLARE waiting integer;owed integer;running integer;
BEGIN
 SELECT count(*) INTO waiting FROM public.company_organisation_run r WHERE r.kind='business_unit' AND r.state='prepared';
 SELECT count(*) INTO owed FROM public.company_organisation_run r LEFT JOIN public.bulk_job j ON j.id=r.retag_job_id AND j.tenant_id=r.tenant_id
  WHERE r.kind='business_unit' AND r.state='published' AND (r.retag_job_id IS NULL OR j.state IN('failed','cancelled'));
 SELECT count(*) INTO running FROM public.bulk_job j WHERE j.kind='company_business_unit_retag' AND j.state NOT IN('completed','failed','cancelled');
 IF waiting>0 OR owed>0 OR running>0 THEN
  RAISE EXCEPTION 'Group structure restore (8450) refused: % Business Unit change(s) waiting for a check, % confirmed change(s) with employee tagging owed or stopped, % tagging job(s) queued or running. Reconcile them on the current release first.',waiting,owed,running
   USING ERRCODE='55000';
 END IF;
END $fence$;
--> statement-breakpoint
-- 2. The reviewed Group structure run workflow (2126; prepare restated by 5010) returns to the application with the
--    grant 2126 gave it. Every function body, and so every authorization check, is the installed one: a scoped HR doer
--    prepares; a different login and person (HR of the whole affected scope, or an eligible Group Rewards member)
--    approves the exact digest; the doer stages and publishes. A run closed by 8230's data step ('closed',
--    'page-removed') stays closed: decide requires 'prepared' and process requires 'approved' or 'staging'.
GRANT EXECUTE ON FUNCTION app.prepare_company_organisation_run(jsonb),app.decide_company_organisation_run(uuid,text,boolean,text),app.process_company_organisation_run(uuid,integer),
 app.begin_company_organisation_publication(uuid),app.company_organisation_projection_rows(uuid),app.finish_company_organisation_publication(uuid),app.company_organisation_options(),
 app.company_organisation_run_view(uuid),app.company_organisation_run_report(uuid,integer,integer) TO ai_hr_app;
--> statement-breakpoint
-- 3. The Organization page's Business Unit commands, readers and re-tag entry points (8230) lose their application
--    grant. Their runs, mapping rows, events and notices stay as history; the functions keep their owner EXECUTE only.
REVOKE EXECUTE ON FUNCTION app.company_business_unit_preview(jsonb),app.request_company_business_unit(jsonb),app.decide_company_business_unit(uuid,boolean,text),
 app.withdraw_company_business_unit(uuid,uuid),app.company_business_unit_retag_plan(uuid),app.company_business_unit_retag_started(uuid,uuid),app.company_business_unit_retag_admit(uuid),
 app.company_business_unit_retag_authorised(uuid,uuid),app.company_business_unit_list(uuid[]),app.company_business_unit_choices(uuid[]),app.company_business_unit_waiting_for_me(),
 app.company_business_unit_batch(uuid),app.company_business_unit_history(uuid) FROM ai_hr_app;
