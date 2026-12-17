-- Board 3da1419c stage 1 (Individual Transaction Import Log): stage timing and Stop Import.
-- Six nullable columns on the queue row, NULL on every existing row (no default, no rewrite, no backfill):
--   confirmed_at         Confirm pressed (stamped by the trigger below on the ready -> confirmed transition);
--   import_started_at    the worker began writing the confirmed batch (worker, as the owner);
--   cancel_requested_at, cancel_requested_by
--                        Stop Import pressed, by whom (only through app.payroll_individual_import_request_cancel);
--   cancelled_at         the worker honoured the request: state 'stopped' with error 'cancelled' (worker);
--   metrics              bounded per-stage timings (fixed numeric keys, at most 2 KB; worker).
-- Writers of payroll_individual_import_job reviewed: core/individual-import-job.ts (insert; ready -> confirmed under
-- payroll_individual_import_job_confirm), core/individual-import-worker.ts (owner), app.payroll_individual_import_request_revert
-- (7140) and the function below. No existing column, constraint, policy or grant changes; the application role gets
-- no new column grant, and a trigger refuses its own writes to the new columns. The only new constraint is on the new metrics column, which no existing row holds.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE public.payroll_individual_import_job
 ADD COLUMN confirmed_at timestamptz,
 ADD COLUMN import_started_at timestamptz,
 ADD COLUMN cancel_requested_at timestamptz,
 ADD COLUMN cancel_requested_by uuid,
 ADD COLUMN cancelled_at timestamptz,
 ADD COLUMN metrics jsonb CHECK (metrics IS NULL OR (jsonb_typeof(metrics)='object' AND octet_length(metrics::text)<=2048));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
--> statement-breakpoint
-- Confirm is the creator's own row-secured UPDATE of state (2460 payroll_individual_import_job_confirm). The time is
-- stamped here, by the database. The application role may hold a table-wide UPDATE privilege where an installation's
-- default privileges grant one, so the trigger also refuses any change the application itself makes to the six new
-- columns: only the owner (the worker, and the definer below) writes them.
CREATE FUNCTION app.payroll_individual_import_job_confirmed_at() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,app,pg_temp AS $$
BEGIN
 IF current_user='ai_hr_app' AND (NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
   OR NEW.import_started_at IS DISTINCT FROM OLD.import_started_at
   OR NEW.cancel_requested_at IS DISTINCT FROM OLD.cancel_requested_at
   OR NEW.cancel_requested_by IS DISTINCT FROM OLD.cancel_requested_by
   OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
   OR NEW.metrics IS DISTINCT FROM OLD.metrics) THEN
  RAISE EXCEPTION 'Import stage times are written by the import only' USING ERRCODE='42501';
 END IF;
 IF OLD.state='ready' AND NEW.state='confirmed' THEN NEW.confirmed_at:=now(); END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_individual_import_job_confirmed_at() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER payroll_individual_import_job_confirmed_at
 BEFORE UPDATE OF state,confirmed_at,import_started_at,cancel_requested_at,cancel_requested_by,cancelled_at,metrics
 ON public.payroll_individual_import_job
 FOR EACH ROW EXECUTE FUNCTION app.payroll_individual_import_job_confirmed_at();
--> statement-breakpoint
-- Stop Import: the person who can confirm a batch (its creator, an administrator of the session) may ask a queued or
-- running batch to stop. Only the two request columns move, once; the worker honours the request before its next
-- write step and records cancelled_at. The batch's company scope is checked by the caller in the same transaction
-- through the job's row-security read (every company of the batch, 2460 payroll_individual_import_job_read).
-- Returns 'requested', 'already' (asked before) or 'final' (the batch no longer runs).
CREATE FUNCTION app.payroll_individual_import_request_cancel(p_job uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app,pg_temp AS $$
DECLARE j_id uuid;j_creator uuid;j_state text;j_requested timestamptz;
BEGIN
 IF nullif(current_setting('app.agent_principal_id',true),'') IS NOT NULL OR app.current_user_id() IS NULL OR NOT app.principal_snapshot_current() OR NOT app.is_admin() THEN
  RAISE EXCEPTION 'Import access denied' USING ERRCODE='42501'; END IF;
 SELECT j.id,j.created_by,j.state,j.cancel_requested_at INTO j_id,j_creator,j_state,j_requested
  FROM public.payroll_individual_import_job j WHERE j.id=p_job AND j.tenant_id=app.current_tenant_id() FOR UPDATE;
 IF j_id IS NULL OR j_creator IS DISTINCT FROM app.current_user_id() THEN
  RAISE EXCEPTION 'Import access denied' USING ERRCODE='42501'; END IF;
 IF j_state NOT IN ('pending','validating','confirmed','importing') THEN RETURN 'final'; END IF;
 IF j_requested IS NOT NULL THEN RETURN 'already'; END IF;
 UPDATE public.payroll_individual_import_job SET cancel_requested_at=now(),cancel_requested_by=app.current_user_id() WHERE id=j_id;
 RETURN 'requested';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_individual_import_request_cancel(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_individual_import_request_cancel(uuid) TO ai_hr_app;
