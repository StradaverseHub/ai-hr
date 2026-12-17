-- 10040 — Leave entitlement tables own their selection of employees (board 16282297, plan revision 2, phase A).
--
-- An entitlement table's eligibility rule now says HOW it picks its employees:
--   'criteria' — the rule's `criteria` (core/org-criteria.ts OrgCriteria), exactly as every rule written before this
--                migration. The column defaults to it, so every existing row reads 'criteria' and resolves byte for byte
--                as it did.
--   'named'    — the employees listed in `entitlement_eligibility_member` for THAT rule VERSION. The member set is
--                versioned with the rule: an edit that supersedes the rule inserts a new version with its own members,
--                so the previous version's list stays as the record of who it covered.
--
-- Writers of entitlement_eligibility_rule reviewed before the CHECK below: core/entitlement-template.ts (create, update
-- in place, supersede, retire, delete), core/entitlement-selection.ts (new, phase A), core/admin.ts (the leave-type
-- delete cascade) and scripts/reset-entitlement-configuration.ts (delete). None writes selection_mode except the new
-- service, which writes only the two allowed values; the others leave the default.
--
-- The member table is read tenant-wide, like the rule it belongs to: the accrual kernel resolves entitlements under
-- non-admin sessions (an employee's own balance breakdown). Writes need an administrator. Company scope is enforced on
-- the RULE row, whose `criteria.companyIds` the service sets to the members' companies, so 0409's WITH CHECK refuses an
-- administrator who does not administer every one of them. Both foreign keys are composite with tenant_id, so a member
-- can never name another tenant's rule or employment (the ADR-0174 shape). Deleting a rule version deletes its members.
-- Applies as the restricted owner.

ALTER TABLE public.entitlement_eligibility_rule ADD COLUMN selection_mode text NOT NULL DEFAULT 'criteria';
--> statement-breakpoint
ALTER TABLE public.entitlement_eligibility_rule ADD CONSTRAINT entitlement_eligibility_rule_selection_mode_check
  CHECK (selection_mode IN ('criteria', 'named'));
--> statement-breakpoint
CREATE UNIQUE INDEX entitlement_eligibility_rule_id_tenant_uq ON public.entitlement_eligibility_rule (id, tenant_id);
--> statement-breakpoint

CREATE TABLE public.entitlement_eligibility_member (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  rule_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT entitlement_eligibility_member_rule_fk FOREIGN KEY (rule_id, tenant_id)
    REFERENCES public.entitlement_eligibility_rule (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT entitlement_eligibility_member_employment_fk FOREIGN KEY (employment_id, tenant_id)
    REFERENCES public.employment (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT entitlement_eligibility_member_uq UNIQUE (rule_id, employment_id)
);
--> statement-breakpoint
CREATE INDEX entitlement_eligibility_member_employment_idx
  ON public.entitlement_eligibility_member (tenant_id, employment_id);
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON public.entitlement_eligibility_member TO ai_hr_app;
--> statement-breakpoint

-- RLS ENABLED, not forced: the same as entitlement_template and entitlement_eligibility_rule (0396). Every function call
-- takes no column of the row, so each runs once per statement as an InitPlan.
ALTER TABLE public.entitlement_eligibility_member ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY entitlement_eligibility_member_read ON public.entitlement_eligibility_member FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY entitlement_eligibility_member_insert ON public.entitlement_eligibility_member FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY entitlement_eligibility_member_update ON public.entitlement_eligibility_member FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY entitlement_eligibility_member_delete ON public.entitlement_eligibility_member FOR DELETE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
