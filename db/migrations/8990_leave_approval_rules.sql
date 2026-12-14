-- d2736b4c part 2 — leave type tab 5 "Who approves it": priority rules (14 December 2026). Allocated 8990
-- (docs/MIGRATION-ALLOCATION.md). Applies as the restricted owner. No data change: the conversion of today's
-- assignments is an administrator command (core/leave-approval-rules.ts convertLeaveApprovalRules) that replays every
-- employee's routing and records leave_approval_rule_cutover only when nothing moves.
--
-- 1. leave_approval_rule: one row per VERSION of a rule. A rule belongs to one leave type, covers one or more
--    companies, has a Priority (unique among the leave type's current rules), Attendance-format criteria (OR groups,
--    plus gradeGroupIds), an optional day range and a NOT NULL template. Edits supersede the current version and
--    insert the next one; nothing is deleted (lineage_id + version + superseded_at are the history).
-- 2. leave_approval_rule_cutover: one row per tenant once the conversion has proved routing-neutral. Before it exists
--    leave_approval_policy keeps routing; after it, leave_approval_rule does and leave_approval_policy is history.
--
-- 3. A company named by a current rule is retained like a Pay Item's selected companies (3700's pattern): the
--    company delete panel reports it through app.leave_approval_rule_company_in_use and a BEFORE DELETE trigger refuses
--    the delete. Superseded versions are history and do not hold the company.
--
-- RLS: every session of the tenant reads both tables (a requester resolves its own chain, as for leave_approval_policy).
-- Writes need an HR administrator whose companies cover every company of the row (admin_company_ids(): one InitPlan per
-- statement, ADR 0181). The cutover row needs an administrator of every company of the tenant. Only the supersede
-- columns are updatable; there is no DELETE grant.
CREATE TABLE public.leave_approval_rule (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 lineage_id uuid NOT NULL,
 version integer NOT NULL CHECK (version BETWEEN 1 AND 100000),
 leave_type_id uuid NOT NULL REFERENCES public.leave_type(id),
 company_ids uuid[] NOT NULL CHECK (cardinality(company_ids) BETWEEN 1 AND 500 AND array_position(company_ids, NULL) IS NULL),
 priority integer NOT NULL CHECK (priority BETWEEN 1 AND 9999),
 criteria jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(criteria) = 'object' AND pg_column_size(criteria) <= 65536),
 min_days integer CHECK (min_days >= 0),
 max_days integer CHECK (max_days >= 0),
 template_id uuid NOT NULL REFERENCES public.leave_approval_template(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid,
 superseded_at timestamptz,
 superseded_by uuid,
 CONSTRAINT leave_approval_rule_day_range CHECK (min_days IS NULL OR max_days IS NULL OR min_days <= max_days),
 CONSTRAINT leave_approval_rule_lineage_version_uq UNIQUE (tenant_id, lineage_id, version)
);
--> statement-breakpoint
CREATE UNIQUE INDEX leave_approval_rule_current_lineage_uq ON public.leave_approval_rule (tenant_id, lineage_id) WHERE superseded_at IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX leave_approval_rule_current_priority_uq ON public.leave_approval_rule (tenant_id, leave_type_id, priority) WHERE superseded_at IS NULL;
--> statement-breakpoint
CREATE INDEX leave_approval_rule_template ON public.leave_approval_rule (template_id) WHERE superseded_at IS NULL;
--> statement-breakpoint
-- Every version, superseded ones included, holds its leave type (core/leave-type-refs.ts: history). The leave type list's
-- in-use test and the leave_type foreign key's delete check probe by leave type.
CREATE INDEX leave_approval_rule_leave_type ON public.leave_approval_rule (leave_type_id);
--> statement-breakpoint
ALTER TABLE public.leave_approval_rule ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.leave_approval_rule FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.leave_approval_rule TO ai_hr_app;
--> statement-breakpoint
GRANT UPDATE (superseded_at, superseded_by) ON public.leave_approval_rule TO ai_hr_app;
--> statement-breakpoint
CREATE POLICY leave_approval_rule_read ON public.leave_approval_rule FOR SELECT
 USING (tenant_id = app.current_tenant_id());
--> statement-breakpoint
CREATE POLICY leave_approval_rule_insert ON public.leave_approval_rule FOR INSERT
 WITH CHECK (tenant_id = app.current_tenant_id() AND (SELECT app.is_admin())
  AND company_ids <@ (SELECT app.admin_company_ids()));
--> statement-breakpoint
CREATE POLICY leave_approval_rule_supersede ON public.leave_approval_rule FOR UPDATE
 USING (tenant_id = app.current_tenant_id() AND (SELECT app.is_admin()) AND company_ids <@ (SELECT app.admin_company_ids()))
 WITH CHECK (tenant_id = app.current_tenant_id() AND superseded_at IS NOT NULL);
--> statement-breakpoint
CREATE TABLE public.leave_approval_rule_cutover (
 tenant_id uuid PRIMARY KEY REFERENCES public.tenant(id),
 converted_at timestamptz NOT NULL DEFAULT now(),
 converted_by uuid,
 report jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(report) = 'object' AND pg_column_size(report) <= 262144)
);
--> statement-breakpoint
ALTER TABLE public.leave_approval_rule_cutover ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.leave_approval_rule_cutover FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.leave_approval_rule_cutover TO ai_hr_app;
--> statement-breakpoint
CREATE POLICY leave_approval_rule_cutover_read ON public.leave_approval_rule_cutover FOR SELECT
 USING (tenant_id = app.current_tenant_id());
--> statement-breakpoint
CREATE POLICY leave_approval_rule_cutover_insert ON public.leave_approval_rule_cutover FOR INSERT
 WITH CHECK (tenant_id = app.current_tenant_id() AND (SELECT app.is_admin())
  AND NOT EXISTS (SELECT 1 FROM public.company c WHERE c.tenant_id = app.current_tenant_id()
   AND NOT (c.id = ANY ((SELECT app.admin_company_ids())::uuid[]))));
--> statement-breakpoint
CREATE FUNCTION app.leave_approval_rule_company_in_use(p_company uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,app SET row_security=on AS $$
 SELECT app.is_admin_for(p_company) AND EXISTS(SELECT 1 FROM public.leave_approval_rule r
 WHERE r.tenant_id=app.current_tenant_id() AND r.superseded_at IS NULL AND p_company=ANY(r.company_ids))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_approval_rule_company_in_use(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_approval_rule_company_in_use(uuid) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.leave_approval_rule_company_delete_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,app SET row_security=on AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.leave_approval_rule r WHERE r.tenant_id=OLD.tenant_id AND r.superseded_at IS NULL AND OLD.id=ANY(r.company_ids)) THEN
  RAISE EXCEPTION 'Company is retained by a leave approval rule' USING ERRCODE='23503';
 END IF;
 RETURN OLD;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_approval_rule_company_delete_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER leave_approval_rule_company_delete_guard BEFORE DELETE ON public.company
 FOR EACH ROW EXECUTE FUNCTION app.leave_approval_rule_company_delete_guard();
