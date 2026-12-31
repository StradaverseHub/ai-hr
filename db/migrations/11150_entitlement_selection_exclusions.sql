-- 11150: the employees HR took out of an entitlement table (board 1472380d, revision 1).
-- docs/adr/2026-12-17-entitlement-tables-own-selection.md, amended 31 December 2026. Reservation 11150 @ idx 14550 /
-- when 1795495011150, given by the release coordinator, PROVISIONAL.
--
-- An entitlement table takes its employees by group (entitlement_eligibility_rule.selection_mode 'criteria') or by name
-- ('named', with entitlement_eligibility_member, 10040). An employee may be in only one table of a leave type. When two tables
-- hold the same person HR chooses the one to follow, and the other table gets a row here: a group keeps its conditions and leaves
-- the person out, a list of names no longer counts the name. A person taken out stays out, whatever changes in their record, until
-- HR puts them back.
--
-- WHO IS IN A TABLE on a day = the employees its rule version in force matches or names, without the rows of THAT version here with
-- valid_from on or before the day. The rows belong to the version, as the members do: an edit that starts later inserts a new
-- version with its own rows, so the closed one still says who it covered.
--
-- valid_from, AND NO NEW RULE VERSION FOR A MOVE. Between two tables that hold the same person the later started rule wins
-- (core/entitlement-template.ts beatsEligibility). A new version for every move would start later, and so could change the table of
-- employees HR did not move. The date keeps the days before the move as they were and leaves every rule where it stands.
--
-- A separate table, not a second meaning of the member table: that one LISTS who is in, and every reader of it would otherwise have
-- to ask which of the two it is reading.
--
-- WITHIN ONE TENANT. Both keys name the tenant, so a row can never join another customer's rule or employee (the ADR-0174 shape).
-- Deleting a rule version or an employment deletes its rows.
--
-- ACCESS, as the member table: the tenant reads (an employee's own balance is worked out in their own session); only an
-- administrator adds or removes a row. Nobody changes one, so there is no UPDATE grant. The administrator's COMPANIES are judged on
-- the RULE row, which the service writes in the same transaction: 0409 refuses a rule whose companies are not all theirs. Each
-- function takes no column of the row, so it runs once per statement.
--
-- Additive: no existing row, policy, grant, function or trigger changes, and no row is written. With no row here every employee
-- gets exactly the table they got before. The previous build does not read the table: after a rollback of the program an employee who
-- was taken out is in both tables again, as before HR moved them, and the rows stay for when the program comes back.
-- Applies as the restricted owner.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE public.entitlement_eligibility_exclusion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  rule_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  valid_from date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT entitlement_eligibility_exclusion_rule_fk FOREIGN KEY (rule_id, tenant_id)
    REFERENCES public.entitlement_eligibility_rule (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT entitlement_eligibility_exclusion_employment_fk FOREIGN KEY (employment_id, tenant_id)
    REFERENCES public.employment (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT entitlement_eligibility_exclusion_uq UNIQUE (rule_id, employment_id)
);
--> statement-breakpoint
CREATE INDEX entitlement_eligibility_exclusion_employment_idx
  ON public.entitlement_eligibility_exclusion (tenant_id, employment_id);
--> statement-breakpoint
REVOKE ALL ON public.entitlement_eligibility_exclusion FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.entitlement_eligibility_exclusion TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.entitlement_eligibility_exclusion ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY entitlement_eligibility_exclusion_read ON public.entitlement_eligibility_exclusion FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY entitlement_eligibility_exclusion_insert ON public.entitlement_eligibility_exclusion FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY entitlement_eligibility_exclusion_delete ON public.entitlement_eligibility_exclusion FOR DELETE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
