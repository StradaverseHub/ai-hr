-- Reset Payroll Process removes the run's income-tax corrections (owner decision, 1 December 2026).
--
-- Production, 1 December 2026: resetting a processed run whose payslips carry income-tax corrections (ADR-0167)
-- failed with a foreign-key refusal. Reset deletes the run's payslips; payroll_tax_basis_revision and
-- payroll_tax_basis_replacement still referenced them and are immutable (0874, 0951), so the payslips could not go.
-- 25 processed runs on production were in this state. The owner chose that a reset also removes those corrections,
-- because the payslips they describe no longer exist after it; reprocessing calculates the month again.
--
-- 1. public.payroll_tax_basis_reset_removal: append-only custody of every removed row, one row per removed revision or
--    replacement, with its complete original row except the two replacement source snapshots (each up to 2 MB, see
--    0951), whose exact hashes are kept. Plain uuid columns for batch, company, payslip, employment and actor: the
--    draft batch and its payslips are deleted later by their own owners and the copy must outlive them. Row security
--    is enabled with no application policy and neither PUBLIC nor ai_hr_app holds a table privilege (the 7600 pattern);
--    rows are written only by the definer below and kept immutable.
-- 2. app.payroll_tax_basis_immutable(): the immutability trigger of the two correction tables. It refuses every UPDATE
--    and DELETE exactly as app.payroll_history_immutable (5055) does, with the same message, except a DELETE run by the
--    table owner (only the definer below; ai_hr_app holds no DELETE privilege) of a row whose payslip belongs to the run
--    named in the transaction-local app.payroll_tax_basis_reset_batch. app.payroll_history_immutable itself, shared by
--    many other tables, is unchanged.
--    Corrections on a payslip that reviewed payroll history captured as its native baseline
--    (app.payroll_history_native_capture.source_payslip_id, 6691/6697) are NOT removed: they are that history's tax
--    predecessor (ADR-0167 maintenance boundary), so the reset stays held by the foreign key until the history is
--    withdrawn, exactly as before.
-- 3. app.payroll_reset_remove_tax_corrections(uuid): called by the native reset (core/payroll.ts resetProcessedBatchTx)
--    inside its transaction, after the reset event id is set and before the payslips are deleted. It refuses unless the
--    run is the caller's tenant's, still processed, the principal is current and may administer that company's payroll,
--    and a reset is in progress. It archives, then deletes the run's replacements and revisions as two set statements,
--    and returns the two counts. EXECUTE to ai_hr_app only.
-- No existing row, column, policy or grant changes. No backfill.
CREATE TABLE public.payroll_tax_basis_reset_removal (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 company_id uuid NOT NULL,
 batch_id uuid NOT NULL,
 reset_event_id uuid NOT NULL,
 removed_by uuid,
 kind text NOT NULL CHECK (kind IN ('revision','replacement')),
 row_id uuid NOT NULL,
 payslip_id uuid NOT NULL,
 employment_id uuid NOT NULL,
 original jsonb NOT NULL CHECK (jsonb_typeof(original)='object'),
 removed_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (kind,row_id)
);
CREATE INDEX payroll_tax_basis_reset_removal_batch ON public.payroll_tax_basis_reset_removal(tenant_id,batch_id,removed_at);
ALTER TABLE public.payroll_tax_basis_reset_removal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payroll_tax_basis_reset_removal FROM PUBLIC,ai_hr_app;
CREATE TRIGGER payroll_tax_basis_reset_removal_immutable BEFORE UPDATE OR DELETE ON public.payroll_tax_basis_reset_removal FOR EACH ROW EXECUTE FUNCTION app.payroll_history_immutable();
--> statement-breakpoint
CREATE FUNCTION app.payroll_tax_basis_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target text:=nullif(current_setting('app.payroll_tax_basis_reset_batch',true),'');
BEGIN
 IF TG_OP='DELETE' AND target IS NOT NULL
  AND current_user=(SELECT pg_catalog.pg_get_userbyid(c.relowner) FROM pg_catalog.pg_class c WHERE c.oid=TG_RELID)
  AND EXISTS(SELECT 1 FROM public.payslip p WHERE p.id=OLD.payslip_id AND p.tenant_id=OLD.tenant_id AND p.batch_id::text=target)
 THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'Payroll import provenance is immutable; append a correction or revert revision';
END $$;
REVOKE ALL ON FUNCTION app.payroll_tax_basis_immutable() FROM PUBLIC;
DROP TRIGGER tax_basis_immutable ON public.payroll_tax_basis_revision;
CREATE TRIGGER tax_basis_immutable BEFORE UPDATE OR DELETE ON public.payroll_tax_basis_revision FOR EACH ROW EXECUTE FUNCTION app.payroll_tax_basis_immutable();
DROP TRIGGER replacement_immutable ON public.payroll_tax_basis_replacement;
CREATE TRIGGER replacement_immutable BEFORE UPDATE OR DELETE ON public.payroll_tax_basis_replacement FOR EACH ROW EXECUTE FUNCTION app.payroll_tax_basis_immutable();
--> statement-breakpoint
CREATE FUNCTION app.payroll_reset_remove_tax_corrections(target_batch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app,pg_temp AS $$
DECLARE b public.payroll_batch%ROWTYPE;reset_event text:=nullif(current_setting('app.payroll_reset_event',true),'');revisions integer;replacements integer;
BEGIN
 SELECT * INTO b FROM public.payroll_batch WHERE id=target_batch AND tenant_id=app.current_tenant_id() FOR UPDATE;
 IF NOT FOUND OR b.status::text<>'processed' OR reset_event IS NULL OR reset_event!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR NOT app.principal_snapshot_current() OR NOT app.can_admin_payroll_for(b.company_id)
 THEN RAISE EXCEPTION 'Payroll reset authority unavailable'; END IF;
 -- Replacements first: they reference both the payslip and the revision. A replacement's payslip always equals its
 -- revision's payslip (0951/7060 binding), so the run's payslips select both sets exactly.
 INSERT INTO public.payroll_tax_basis_reset_removal(tenant_id,company_id,batch_id,reset_event_id,removed_by,kind,row_id,payslip_id,employment_id,original)
 SELECT b.tenant_id,b.company_id,b.id,reset_event::uuid,app.current_user_id(),'replacement',x.id,x.payslip_id,x.employment_id,to_jsonb(x)-'before_source'-'after_source'
 FROM public.payroll_tax_basis_replacement x JOIN public.payslip p ON p.id=x.payslip_id AND p.tenant_id=x.tenant_id
 WHERE p.batch_id=b.id AND x.tenant_id=b.tenant_id AND NOT EXISTS(SELECT 1 FROM app.payroll_history_native_capture c WHERE c.tenant_id=p.tenant_id AND c.source_payslip_id=p.id);
 GET DIAGNOSTICS replacements=ROW_COUNT;
 INSERT INTO public.payroll_tax_basis_reset_removal(tenant_id,company_id,batch_id,reset_event_id,removed_by,kind,row_id,payslip_id,employment_id,original)
 SELECT b.tenant_id,b.company_id,b.id,reset_event::uuid,app.current_user_id(),'revision',r.id,r.payslip_id,r.employment_id,to_jsonb(r)
 FROM public.payroll_tax_basis_revision r JOIN public.payslip p ON p.id=r.payslip_id AND p.tenant_id=r.tenant_id
 WHERE p.batch_id=b.id AND r.tenant_id=b.tenant_id AND NOT EXISTS(SELECT 1 FROM app.payroll_history_native_capture c WHERE c.tenant_id=p.tenant_id AND c.source_payslip_id=p.id);
 GET DIAGNOSTICS revisions=ROW_COUNT;
 IF revisions+replacements>0 THEN
  PERFORM set_config('app.payroll_tax_basis_reset_batch',b.id::text,true);
  DELETE FROM public.payroll_tax_basis_replacement x USING public.payslip p WHERE p.id=x.payslip_id AND p.tenant_id=x.tenant_id AND p.batch_id=b.id AND x.tenant_id=b.tenant_id AND NOT EXISTS(SELECT 1 FROM app.payroll_history_native_capture c WHERE c.tenant_id=p.tenant_id AND c.source_payslip_id=p.id);
  DELETE FROM public.payroll_tax_basis_revision r USING public.payslip p WHERE p.id=r.payslip_id AND p.tenant_id=r.tenant_id AND p.batch_id=b.id AND r.tenant_id=b.tenant_id AND NOT EXISTS(SELECT 1 FROM app.payroll_history_native_capture c WHERE c.tenant_id=p.tenant_id AND c.source_payslip_id=p.id);
  PERFORM set_config('app.payroll_tax_basis_reset_batch','',true);
 END IF;
 RETURN jsonb_build_object('revisions',revisions,'replacements',replacements);
END $$;
REVOKE ALL ON FUNCTION app.payroll_reset_remove_tax_corrections(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.payroll_reset_remove_tax_corrections(uuid) TO ai_hr_app;
