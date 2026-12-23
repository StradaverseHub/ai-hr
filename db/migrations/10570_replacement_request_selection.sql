-- 10570: Replacement Credit Configuration, who may ask for a credit (board cc6006e7, plan revision 3, stage 1).
--
-- A company's choice of the employees who may send a replacement credit request is saved as a selection:
--   request_selection_mode NULL        no new choice was saved. The earlier value (request_eligibility) decides, read by
--                                      the same matcher as before (core/replacement-eligibility.ts). Every row that exists
--                                      when this migration runs is in this state, so no company's answer changes.
--   request_selection_mode 'criteria'  everyone matching request_criteria (core/org-criteria.ts OrgCriteria) on the day the
--                                      request is sent, later joiners included.
--   request_selection_mode 'named'     the employees in toil_request_member for this policy, and nobody else.
-- NO BACKFILL. request_eligibility is kept as it is, also after a new choice is saved: the previous web code reads it.
--
-- Writers of toil_policy reviewed before the CHECK below. core/module-activation.ts does not write the two new columns, so
-- its rows stay (NULL, NULL). core/toil.ts setToilPolicy leaves them alone, except that a caller which passes the earlier
-- request_eligibility value replaces the choice and sets both to NULL. core/replacement-credit-settings.ts (new) writes only
-- the shapes the CHECK allows.
--
-- The member table is read by every session of the tenant, like the policy it belongs to: an employee's own availability and
-- submission run the check as that employee. It holds identifiers only, exactly what request_eligibility.employmentIds
-- already showed the same readers. Only an administrator of the policy's company writes it. The company list and the
-- policies are read once per statement (InitPlans); no function is called with a column of the row. Both foreign keys are
-- composite with tenant_id, so a member can never name another tenant's policy or employment. Applies as the restricted
-- owner. toil_policy holds one row per company; lock_timeout bounds the wait for it and for employment (the foreign key).
--
-- Rollback: the previous web code ignores the new columns and table. To remove them, drop the table, the index, the
-- constraint and the two columns; a company that saved a new choice then follows its request_eligibility again.

SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.toil_policy ADD COLUMN request_selection_mode text, ADD COLUMN request_criteria jsonb;
--> statement-breakpoint
ALTER TABLE public.toil_policy ADD CONSTRAINT toil_policy_request_selection_check CHECK (
  (request_selection_mode IS NULL AND request_criteria IS NULL)
  OR (request_selection_mode IS NOT NULL AND request_selection_mode = 'criteria'
      AND request_criteria IS NOT NULL AND jsonb_typeof(request_criteria) = 'object')
  OR (request_selection_mode IS NOT NULL AND request_selection_mode = 'named' AND request_criteria IS NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX toil_policy_id_tenant_uq ON public.toil_policy (id, tenant_id);
--> statement-breakpoint

CREATE TABLE public.toil_request_member (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  policy_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT toil_request_member_policy_fk FOREIGN KEY (policy_id, tenant_id)
    REFERENCES public.toil_policy (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT toil_request_member_employment_fk FOREIGN KEY (employment_id, tenant_id)
    REFERENCES public.employment (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT toil_request_member_uq UNIQUE (policy_id, employment_id)
);
--> statement-breakpoint
CREATE INDEX toil_request_member_employment_idx ON public.toil_request_member (tenant_id, employment_id);
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON public.toil_request_member TO ai_hr_app;
--> statement-breakpoint

-- Row security enabled, not forced: the same as toil_policy and entitlement_eligibility_member.
ALTER TABLE public.toil_request_member ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY toil_request_member_read ON public.toil_request_member FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY toil_request_member_insert ON public.toil_request_member FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND policy_id = ANY (ARRAY(
    SELECT p.id FROM public.toil_policy p WHERE p.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY toil_request_member_update ON public.toil_request_member FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND policy_id = ANY (ARRAY(
    SELECT p.id FROM public.toil_policy p WHERE p.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND policy_id = ANY (ARRAY(
    SELECT p.id FROM public.toil_policy p WHERE p.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE POLICY toil_request_member_delete ON public.toil_request_member FOR DELETE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND policy_id = ANY (ARRAY(
    SELECT p.id FROM public.toil_policy p WHERE p.company_id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
