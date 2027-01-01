-- The payslip history filter reads the payslips it is asked about, whatever the statistics say (1 January 2027).
--
-- WHAT WAS WRONG. app.payroll_history_effective_ids decides which payslips count. The payslip row rule asks it once per
-- payslip (app.payroll_history_effective, 7010). Its native_candidates step joined the ids, the payslips, the payroll runs
-- and three history tables in one list, so the planner was free to begin with the history records. Just after an import,
-- when autovacuum had analyzed the payroll runs but not yet the payslips, it did: it read every payslip for each payslip
-- asked. An income tax recalculation preview of 60 employees then took many times as long.
--
-- NOW. The payslips are found by id in a step of their own, then their runs, and only those rows meet the history tables.
-- MATERIALIZED keeps the steps apart. Every condition is the 10400 condition, on the same columns; the ids returned,
-- repeats, NULL members and the NULL array are unchanged (test/payroll-history-effective-11190.test.ts and
-- test/payroll-history-effective-11190-timing.test.ts compare the two texts). The function stays plain SQL, STABLE,
-- INVOKER and without a SET clause, so 8370 and 7010 still inline it. CREATE OR REPLACE keeps its owner and grants.
--
-- No table, policy, grant, index or row changes. Rollback: restore the 10400 body (md5 b1ceab7e883960bf16b5e6c57cff79ff).
-- Applies as the restricted owner (the owner of the function).
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $payroll_history_effective_steady_predecessor$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid=p.prolang
   WHERE p.oid=to_regprocedure('app.payroll_history_effective_ids(uuid[])') AND md5(p.prosrc)='b1ceab7e883960bf16b5e6c57cff79ff'
    AND l.lanname='sql' AND NOT p.prosecdef AND p.provolatile='s' AND p.proretset AND p.proconfig IS NULL) THEN
  RAISE EXCEPTION 'Unexpected app.payroll_history_effective_ids predecessor; review before restating it' USING ERRCODE='55000';
 END IF;
END;
$payroll_history_effective_steady_predecessor$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.payroll_history_effective_ids(p_ids uuid[]) RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
 WITH provided AS MATERIALIZED(SELECT DISTINCT supplied.id FROM unnest(p_ids) supplied(id) WHERE supplied.id IS NOT NULL),
 hidden_revisions AS MATERIALIZED(
  SELECT sr.row_id FROM app.payroll_history_staged_row sr JOIN app.payroll_history_stage stage ON stage.stage_id=sr.stage_id
  WHERE stage.tenant_id=app.current_tenant_id() AND stage.state='staged' AND sr.relation='payroll_history_import_revision'
 ), subject_payslip AS MATERIALIZED(
  -- 11190: the payslips asked about are found by their own id first, then their run, each in a step of its own. Joined in
  -- one list with the history tables, a planner without payslip statistics could read every payslip for each one asked.
  SELECT p.id,p.batch_id,p.employment_id,p.tenant_id FROM provided supplied JOIN public.payslip p ON p.id=supplied.id
  WHERE p.tenant_id=app.current_tenant_id()
 ), subject AS MATERIALIZED(
  SELECT p.id,p.batch_id,p.employment_id,p.tenant_id,original_batch.company_id,original_batch.pay_period,original_batch.payroll_cycle_id
  FROM subject_payslip p JOIN public.payroll_batch original_batch ON original_batch.id=p.batch_id AND original_batch.tenant_id=p.tenant_id
 ), native_candidates AS MATERIALIZED(
  -- Canonical 6693 native_replaced proof, set-wise: a regenerated member of the same original run
  -- remains replaced; another native batch for that employment/month never matches this origin.
  SELECT p.id,c.record_id FROM subject p
  JOIN app.payroll_history_native_capture c ON c.source_batch_id=p.batch_id AND c.tenant_id=p.tenant_id
  JOIN public.payroll_history_import_record identity ON identity.id=c.record_id AND identity.tenant_id=c.tenant_id AND identity.employment_id=p.employment_id
  JOIN public.payroll_history_import_revision adopted ON adopted.record_id=c.record_id AND adopted.ordinal=1
   AND adopted.snapshot_id=c.snapshot_id AND adopted.kind='adopted' AND adopted.native_source=app.payroll_history_native_proof(c)
  WHERE p.company_id=identity.company_id AND p.pay_period=identity.period
   AND(p.payroll_cycle_id IS NULL OR p.payroll_cycle_id=identity.cycle_id)
   AND NOT EXISTS(SELECT 1 FROM hidden_revisions hidden WHERE hidden.row_id=adopted.id)
 ), native_records AS MATERIALIZED(SELECT DISTINCT record_id FROM native_candidates),
 native_latest AS MATERIALIZED(
  SELECT DISTINCT ON(r.record_id) r.record_id,r.snapshot_id,r.id AS revision_id FROM public.payroll_history_import_revision r
  JOIN native_records records ON records.record_id=r.record_id
  WHERE NOT EXISTS(SELECT 1 FROM hidden_revisions hidden WHERE hidden.row_id=r.id)
  ORDER BY r.record_id,r.ordinal DESC
 ), native_replaced AS MATERIALIZED(
  SELECT DISTINCT candidate.id FROM native_candidates candidate JOIN native_latest latest ON latest.record_id=candidate.record_id
  -- 10400: a full revert returned the employee to this run, so its payslip counts again.
  WHERE latest.snapshot_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM app.payroll_history_native_return returned WHERE returned.revision_id=latest.revision_id)
 )
 -- Only the internal probe is deduplicated. Preserve legacy unnest multiplicity, NULL members,
 -- NULL-array emptiness and unknown/other-tenant IDs; NOT IN would incorrectly drop NULL members.
 SELECT candidate.id FROM unnest(p_ids) candidate(id)
 WHERE NOT EXISTS(SELECT 1 FROM public.payroll_history_import_snapshot snapshot
  WHERE snapshot.id=candidate.id AND snapshot.tenant_id=app.current_tenant_id()
  AND CASE WHEN NOT EXISTS(SELECT 1 FROM app.payroll_history_staged_row sr JOIN app.payroll_history_stage stage ON stage.stage_id=sr.stage_id
    WHERE sr.relation='payroll_history_import_snapshot' AND sr.row_id=snapshot.id AND stage.state='staged'
     AND(stage.stage_id::text IS DISTINCT FROM current_setting('app.payroll_history_stage',true) OR NOT app.payroll_history_stage_authorized(stage.stage_id)))
   -- 10400: a revert that returned the employee to their AIHR run points at the kept copy only as evidence.
   THEN(SELECT CASE WHEN EXISTS(SELECT 1 FROM app.payroll_history_native_return returned WHERE returned.revision_id=revision.id) THEN NULL ELSE revision.snapshot_id END
    FROM public.payroll_history_import_revision revision WHERE revision.record_id=snapshot.record_id
    AND NOT EXISTS(SELECT 1 FROM app.payroll_history_staged_row sr JOIN app.payroll_history_stage stage ON stage.stage_id=sr.stage_id
     WHERE sr.relation='payroll_history_import_revision' AND sr.row_id=revision.id AND stage.state='staged'
      AND(stage.stage_id::text IS DISTINCT FROM current_setting('app.payroll_history_stage',true) OR NOT app.payroll_history_stage_authorized(stage.stage_id)))
    ORDER BY revision.ordinal DESC LIMIT 1) IS DISTINCT FROM candidate.id
   ELSE EXISTS(SELECT 1 FROM app.payroll_history_staged_row sr JOIN app.payroll_history_stage stage ON stage.stage_id=sr.stage_id
    WHERE sr.relation='payslip' AND sr.row_id=candidate.id AND stage.state='staged'
     AND(stage.stage_id::text IS DISTINCT FROM current_setting('app.payroll_history_stage',true) OR NOT app.payroll_history_stage_authorized(stage.stage_id))) END)
 AND NOT EXISTS(SELECT 1 FROM native_replaced replaced WHERE replaced.id=candidate.id)
$$;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
