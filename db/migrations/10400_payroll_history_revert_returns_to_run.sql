-- A fully reverted payroll history import returns the employee to the normal payroll run (owner "Build the fix",
-- 22 December 2026; ADR-0167 and ADR-0186 amendments of that date).
--
-- WHAT WAS WRONG. An import over an OPEN AIHR run keeps a copy of the payslip it replaces (6691/6692) and sets the run's
-- own payslip aside (6693 native_replaced) for as long as the record's latest revision carries any snapshot. A full
-- revert adds a revision that points at that kept copy, so the run's payslip stayed set aside for good and the copy, a
-- payslip of an import run, became the month's figures. The Payroll Process list then said 1 employee "By Import" after
-- the import was reverted, and the run's Reprocess Required mark named an employee the Reprocess page cannot list, so
-- nobody could clear it and the run could never close.
--
-- THE RULE NOW. A revert whose restored snapshot is the kept copy returns the employee to the run the copy was taken
-- from: that run's payslip counts (as first processed, or as reprocessed since), and the copy is kept as evidence only.
-- The copy still becomes the month's figures when the run cannot hold the employee any more at the moment of the revert:
-- the run was deleted, or it is closed without a payslip for them. The database decides this once, when the revert's
-- revision is written, and records it in app.payroll_history_native_return; later changes to the run (reset, reprocess,
-- removal, deletion of the draft) follow the run and never bring the copy back. A new import over the month supersedes
-- the revert as before.
--
--   * app.payroll_history_native_return: one row per such revert revision. Owner-only, like the capture it completes.
--   * app.payroll_history_native_return_run(record, snapshot): the run the employee returns to, or NULL.
--   * An AFTER INSERT trigger on payroll_history_import_revision writes the row, so every revert path (a whole import, one
--     month, chosen employees, removed Pay Items, the background job) gets the same answer and no caller can state it.
--   * app.payroll_history_native_returns(revisions): the same answer for the import planner. Identifiers only.
--   * app.payroll_history_effective_ids (6695) and app.payroll_history_ineffective_compute (7490) read the row. Both are
--     the installed text with only that condition added; effective_ids stays plain SQL, STABLE, INVOKER, with no SET
--     clause (8370 relies on it). The 7490 upkeep needs no new trigger: the revision insert already notes the record and
--     the recompute runs at commit, after the row exists.
--   * Reverts already on file whose run still holds the month are recorded here, and those tenants' stored sets rebuilt.
--
-- No policy, table grant to the application role, payslip, revision, snapshot or run changes. Read cost: one primary-key probe
-- per captured or imported payslip examined; test/payroll-history-revert-returns-10400-timing.test.ts compares old and
-- new text at scale. Rollback: restore both function bodies (6695, 7490), rebuild the stored sets; the table may stay.
-- Applies as the restricted owner (the owner of every object it touches).
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $payroll_history_native_return_predecessor$
DECLARE r record;p pg_catalog.pg_proc%ROWTYPE;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('app.payroll_history_effective_ids(uuid[])','9f768a50eb222bb2b2ab3140d0ee0616',false),
  ('app.payroll_history_ineffective_compute(uuid,uuid[])','6119966a55f4196d3adeab9e8b797b98',true)) v(fn,body,definer) LOOP
  SELECT * INTO p FROM pg_catalog.pg_proc WHERE oid=to_regprocedure(r.fn);
  IF NOT FOUND OR md5(p.prosrc) IS DISTINCT FROM r.body OR p.prosecdef IS DISTINCT FROM r.definer OR p.provolatile<>'s' THEN
   RAISE EXCEPTION 'Unexpected % predecessor; review before restating it',r.fn USING ERRCODE='55000';
  END IF;
 END LOOP;
END;
$payroll_history_native_return_predecessor$;
--> statement-breakpoint
CREATE TABLE app.payroll_history_native_return(
 revision_id uuid PRIMARY KEY REFERENCES public.payroll_history_import_revision(id) ON DELETE CASCADE,
 tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
 -- The run the employee returned to: evidence of the decision, not a live reference (a draft run may be deleted later).
 run_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX payroll_history_native_return_tenant_idx ON app.payroll_history_native_return(tenant_id);
--> statement-breakpoint
ALTER TABLE app.payroll_history_native_return ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.payroll_history_native_return FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The run a revert to this snapshot returns the record's employee to: the run the record's kept copy was taken from,
-- while it is still that company, month and pay cycle, and is either not closed or closed with a payslip for them.
CREATE FUNCTION app.payroll_history_native_return_run(p_record uuid,p_snapshot uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT run.id FROM app.payroll_history_native_capture c
 JOIN public.payroll_history_import_record identity ON identity.id=c.record_id AND identity.tenant_id=c.tenant_id
 JOIN public.payroll_batch run ON run.id=c.source_batch_id AND run.tenant_id=c.tenant_id AND run.company_id=identity.company_id
  AND run.pay_period=identity.period AND (run.payroll_cycle_id IS NULL OR run.payroll_cycle_id=identity.cycle_id)
 WHERE c.record_id=p_record AND c.snapshot_id=p_snapshot
  AND (run.status<>'closed' OR EXISTS(SELECT 1 FROM public.payslip p WHERE p.batch_id=run.id AND p.tenant_id=run.tenant_id AND p.employment_id=identity.employment_id));
$$;
--> statement-breakpoint
CREATE FUNCTION app.payroll_history_native_return_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE run uuid:=app.payroll_history_native_return_run(NEW.record_id,NEW.snapshot_id);
BEGIN
 IF run IS NOT NULL THEN
  INSERT INTO app.payroll_history_native_return(revision_id,tenant_id,run_id) VALUES(NEW.id,NEW.tenant_id,run);
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_history_native_return_run(uuid,uuid),app.payroll_history_native_return_record() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- What the import planner asks for the latest revisions it can already read: has that revision returned the employee to
-- their run, and which run would a full revert return them to now. Identifiers only, never figures; the run and its
-- payslip are then read under the caller's own row security.
CREATE FUNCTION app.payroll_history_native_returns(p_revisions uuid[]) RETURNS TABLE(revision_id uuid,returned boolean,run_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT r.id,EXISTS(SELECT 1 FROM app.payroll_history_native_return n WHERE n.revision_id=r.id),app.payroll_history_native_return_run(c.record_id,c.snapshot_id)
 FROM public.payroll_history_import_revision r JOIN app.payroll_history_native_capture c ON c.record_id=r.record_id AND c.tenant_id=r.tenant_id
 WHERE (SELECT app.payroll_history_native_module()) AND r.tenant_id=(SELECT app.current_tenant_id()) AND r.id=ANY(p_revisions);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_history_native_returns(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_history_native_returns(uuid[]) TO ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER payroll_history_native_return AFTER INSERT ON public.payroll_history_import_revision
 FOR EACH ROW WHEN (NEW.kind='revert' AND NEW.snapshot_id IS NOT NULL) EXECUTE FUNCTION app.payroll_history_native_return_record();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.payroll_history_effective_ids(p_ids uuid[]) RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
 WITH provided AS MATERIALIZED(SELECT DISTINCT supplied.id FROM unnest(p_ids) supplied(id) WHERE supplied.id IS NOT NULL),
 hidden_revisions AS MATERIALIZED(
  SELECT sr.row_id FROM app.payroll_history_staged_row sr JOIN app.payroll_history_stage stage ON stage.stage_id=sr.stage_id
  WHERE stage.tenant_id=app.current_tenant_id() AND stage.state='staged' AND sr.relation='payroll_history_import_revision'
 ), native_candidates AS MATERIALIZED(
  -- Canonical 6693 native_replaced proof, set-wise: a regenerated member of the same original run
  -- remains replaced; another native batch for that employment/month never matches this origin.
  SELECT p.id,c.record_id FROM provided supplied JOIN public.payslip p ON p.id=supplied.id
  JOIN public.payroll_batch original_batch ON original_batch.id=p.batch_id AND original_batch.tenant_id=p.tenant_id
  JOIN app.payroll_history_native_capture c ON c.source_batch_id=p.batch_id AND c.tenant_id=p.tenant_id
  JOIN public.payroll_history_import_record identity ON identity.id=c.record_id AND identity.tenant_id=c.tenant_id AND identity.employment_id=p.employment_id
  JOIN public.payroll_history_import_revision adopted ON adopted.record_id=c.record_id AND adopted.ordinal=1
   AND adopted.snapshot_id=c.snapshot_id AND adopted.kind='adopted' AND adopted.native_source=app.payroll_history_native_proof(c)
  WHERE p.tenant_id=app.current_tenant_id() AND original_batch.company_id=identity.company_id AND original_batch.pay_period=identity.period
   AND(original_batch.payroll_cycle_id IS NULL OR original_batch.payroll_cycle_id=identity.cycle_id)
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
CREATE OR REPLACE FUNCTION app.payroll_history_ineffective_compute(p_tenant uuid,p_ids uuid[]) RETURNS TABLE(payslip_id uuid,reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app,pg_temp AS $$
 WITH cand AS MATERIALIZED(
  SELECT p.id,p.batch_id,p.employment_id FROM public.payslip p WHERE p.tenant_id=p_tenant AND (p_ids IS NULL OR p.id=ANY(p_ids))
 ), superseded AS MATERIALIZED(
  SELECT c.id FROM cand c JOIN public.payroll_history_import_snapshot s ON s.id=c.id AND s.tenant_id=p_tenant
  WHERE (SELECT CASE WHEN EXISTS(SELECT 1 FROM app.payroll_history_native_return returned WHERE returned.revision_id=r.id) THEN NULL ELSE r.snapshot_id END
   FROM public.payroll_history_import_revision r WHERE r.record_id=s.record_id ORDER BY r.ordinal DESC LIMIT 1) IS DISTINCT FROM c.id
 ), native_candidates AS MATERIALIZED(
  SELECT p.id,cap.record_id FROM cand p
  JOIN public.payroll_batch original_batch ON original_batch.id=p.batch_id AND original_batch.tenant_id=p_tenant
  JOIN app.payroll_history_native_capture cap ON cap.source_batch_id=p.batch_id AND cap.tenant_id=p_tenant
  JOIN public.payroll_history_import_record identity ON identity.id=cap.record_id AND identity.tenant_id=cap.tenant_id AND identity.employment_id=p.employment_id
  JOIN public.payroll_history_import_revision adopted ON adopted.record_id=cap.record_id AND adopted.ordinal=1
   AND adopted.snapshot_id=cap.snapshot_id AND adopted.kind='adopted' AND adopted.native_source=app.payroll_history_native_proof(cap)
  WHERE original_batch.company_id=identity.company_id AND original_batch.pay_period=identity.period
   AND (original_batch.payroll_cycle_id IS NULL OR original_batch.payroll_cycle_id=identity.cycle_id)
 ), native_latest AS MATERIALIZED(
  SELECT DISTINCT ON(r.record_id) r.record_id,r.snapshot_id,r.id AS revision_id FROM public.payroll_history_import_revision r
  WHERE r.record_id IN (SELECT n.record_id FROM native_candidates n) ORDER BY r.record_id,r.ordinal DESC
 )
 SELECT s.id,'superseded_snapshot'::text FROM superseded s
 UNION ALL
 SELECT DISTINCT n.id,'native_replaced'::text FROM native_candidates n JOIN native_latest l ON l.record_id=n.record_id
 WHERE l.snapshot_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM app.payroll_history_native_return returned WHERE returned.revision_id=l.revision_id)
  AND NOT EXISTS(SELECT 1 FROM superseded s WHERE s.id=n.id);
$$;
--> statement-breakpoint
-- Records whose latest revision already is such a revert, then the stored set and the import run summaries of their tenants.
DO $payroll_history_native_return_existing$
DECLARE t uuid;
BEGIN
 INSERT INTO app.payroll_history_native_return(revision_id,tenant_id,run_id)
  SELECT latest.id,latest.tenant_id,x.run FROM app.payroll_history_native_capture c
  CROSS JOIN LATERAL (SELECT r.id,r.tenant_id,r.kind,r.snapshot_id FROM public.payroll_history_import_revision r WHERE r.record_id=c.record_id ORDER BY r.ordinal DESC LIMIT 1) latest
  CROSS JOIN LATERAL (SELECT app.payroll_history_native_return_run(c.record_id,latest.snapshot_id) AS run) x
  WHERE latest.kind='revert' AND latest.snapshot_id=c.snapshot_id AND x.run IS NOT NULL;
 FOR t IN SELECT DISTINCT n.tenant_id FROM app.payroll_history_native_return n ORDER BY 1 LOOP
  PERFORM app.payroll_history_ineffective_rebuild(t);
  PERFORM app.payroll_batch_summary_bump(ARRAY[t]);
 END LOOP;
END;
$payroll_history_native_return_existing$;
