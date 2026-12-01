-- Board 6a93d02e (approved 1 December 2026, ADR-0186): Import Payroll History may correct a month whose run is CLOSED in
-- Payroll. The closed run's payslip enters history as the record's adopted first revision (0660: snapshot id = payslip
-- id; the payslip row is frozen by payroll_history_adopted_payslip_frozen) and the imported payslip becomes the
-- effective month for year-to-date, tax and EA. The closed run itself stays as issued: its payroll administrators
-- still see the issued payslip in the run register, its payslip print and its header totals.
--
-- Two existing definers are restated with ONE extra branch each (bodies otherwise identical to 6693/6694):
--  * app.payroll_history_native_artifact_allowed admits, to an administrator of the company AND the employment, the
--    adopted payslip of a CLOSED native run (the native artifact view only; effective reads are unchanged);
--  * app.payroll_history_native_batch_override reports such a closed run, so readBatchHeaderTx shows its physical
--    (issued) totals. payroll_history_effective_batch already derives totals for this run through
--    payroll_history_batch_adopted, so the view's result does not change.
-- No table, policy, grant, owner or signature changes. CREATE OR REPLACE keeps each function's OID and ACL. The
-- payroll_history bulk-job kind accepts one more optional input key (closedMonths), below.
CREATE OR REPLACE FUNCTION app.payroll_history_native_artifact_allowed(subject_batch uuid,subject_employment uuid,subject_payslip uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.payroll_history_native_module() AND EXISTS(SELECT 1 FROM public.payroll_batch b
 WHERE b.id=subject_batch AND b.tenant_id=app.current_tenant_id()
 AND NOT EXISTS(SELECT 1 FROM app.payroll_history_staged_row sr JOIN app.payroll_history_stage stage ON stage.stage_id=sr.stage_id WHERE stage.state='staged' AND((sr.relation='payroll_batch' AND sr.row_id=b.id) OR(sr.relation='payslip' AND sr.row_id=subject_payslip)))
 AND(((app.payroll_history_effective(subject_payslip) OR app.payroll_history_self_issued(subject_payslip)) AND(app.can_admin_payroll_employment(subject_employment) OR EXISTS(SELECT 1 FROM public.employment own WHERE own.id=subject_employment AND own.tenant_id=b.tenant_id AND app.is_self_person(own.person_id))))
 OR app.can_admin_payroll_for(b.company_id) AND app.can_admin_payroll_employment(subject_employment) AND b.history_import_attempt_id IS NULL AND(
 b.status::text IN('draft','processing','processed') AND EXISTS(SELECT 1 FROM public.pay_period period WHERE period.id=b.pay_period_id AND period.tenant_id=b.tenant_id)
 OR EXISTS(SELECT 1 FROM app.payroll_history_native_capture c JOIN public.payroll_history_import_record r ON r.id=c.record_id AND r.tenant_id=c.tenant_id JOIN public.payroll_history_import_revision adopted ON adopted.record_id=r.id AND adopted.ordinal=1 AND adopted.native_source=app.payroll_history_native_proof(c)
 WHERE c.source_batch_id=b.id AND c.tenant_id=b.tenant_id AND r.company_id=b.company_id AND r.period=b.pay_period AND r.employment_id=subject_employment
 AND NOT EXISTS(SELECT 1 FROM app.payroll_history_staged_row sr JOIN app.payroll_history_stage stage ON stage.stage_id=sr.stage_id WHERE sr.relation='payroll_history_import_revision' AND sr.row_id=adopted.id AND stage.state='staged'))
 -- 7870: the issued payslip of a CLOSED native run that Import Payroll History adopted (0660), as issued.
 OR b.status::text='closed' AND EXISTS(SELECT 1 FROM public.payroll_history_import_snapshot s JOIN public.payslip p ON p.id=s.id AND p.tenant_id=s.tenant_id
 WHERE s.id=subject_payslip AND s.tenant_id=b.tenant_id AND p.batch_id=b.id AND p.employment_id=subject_employment))))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.payroll_history_native_batch_override(subject uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.principal_snapshot_current() AND(EXISTS(SELECT 1 FROM app.payroll_history_native_capture c JOIN public.payroll_history_import_record identity ON identity.id=c.record_id AND identity.tenant_id=c.tenant_id
 JOIN public.employment e ON e.id=identity.employment_id AND e.tenant_id=c.tenant_id
 JOIN public.payroll_history_import_revision adopted ON adopted.record_id=c.record_id AND adopted.ordinal=1 AND adopted.native_source=app.payroll_history_native_proof(c)
 JOIN LATERAL(SELECT r.snapshot_id FROM public.payroll_history_import_revision r WHERE r.record_id=c.record_id AND NOT EXISTS(SELECT 1 FROM app.payroll_history_staged_row sr JOIN app.payroll_history_stage stage ON stage.stage_id=sr.stage_id WHERE sr.relation='payroll_history_import_revision' AND sr.row_id=r.id AND stage.state='staged') ORDER BY r.ordinal DESC LIMIT 1) latest ON latest.snapshot_id IS NOT NULL
 WHERE c.source_batch_id=subject AND c.tenant_id=app.current_tenant_id() AND(app.can_admin_payroll_for(identity.company_id) OR app.is_self_person(e.person_id))
 AND NOT EXISTS(SELECT 1 FROM app.payroll_history_staged_row sr JOIN app.payroll_history_stage stage ON stage.stage_id=sr.stage_id WHERE sr.relation='payroll_history_import_revision' AND sr.row_id=adopted.id AND stage.state='staged'))
 -- 7870: a CLOSED native run holding a payslip Import Payroll History adopted keeps its issued header for its administrators.
 OR EXISTS(SELECT 1 FROM public.payroll_batch b JOIN public.payslip p ON p.batch_id=b.id AND p.tenant_id=b.tenant_id JOIN public.payroll_history_import_snapshot s ON s.id=p.id AND s.tenant_id=p.tenant_id
 WHERE b.id=subject AND b.tenant_id=app.current_tenant_id() AND b.history_import_attempt_id IS NULL AND b.status::text='closed' AND app.can_admin_payroll_for(b.company_id)))
$$;
--> statement-breakpoint
-- The Import Payroll History job carries the closed-month acknowledgement (reason and tick) to its release, where it is
-- checked again and recorded. One optional object key on the existing kind; refuses an unexpected installed shape.
DO $migration$ BEGIN
 IF (SELECT input_shape FROM public.bulk_job_kind WHERE kind='payroll_history') IS DISTINCT FROM '{"operation":"string","attemptId":"string","previewHash":"string","confirmReplacement":"boolean?","skipReplacements":"boolean?","selectedRecordKeys":"array?","acknowledgeWarnings":"boolean?","expectedCompanyId":"string?"}'::jsonb
 THEN RAISE EXCEPTION 'Unexpected payroll_history job input shape';END IF;
 UPDATE public.bulk_job_kind SET input_shape=input_shape||'{"closedMonths":"object?"}'::jsonb WHERE kind='payroll_history';
END $migration$;
