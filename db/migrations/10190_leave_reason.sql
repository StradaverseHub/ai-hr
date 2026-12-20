-- Board f03e1456 (18 December 2026): Leave Settings > Leave Reasons. Number 10160 (journal index 13560, when
-- 1795495010160), the next slot above every number on an origin branch on 18 December 2026 (10110 to 10150 are held
-- by other builds; docs/MIGRATION-ALLOCATION.md). ADR: docs/adr/2026-12-18-leave-reasons.md.
--
-- 1. leave_reason: the tenant's one flat list of reasons an employee picks from when applying for leave. Shared by
--    every company of the tenant, as leave types are. A reason is never deleted: the application role has SELECT,
--    INSERT and UPDATE only, and the installation's default privileges (deploy/bootstrap-db.sql, 8330's lesson) are
--    revoked explicitly. Deactivating (active = false) takes a reason off new applications; renaming changes what new
--    applications record. Names are unique per tenant ignoring case ("Family Matters" = "family matters"), stored
--    trimmed, 1 to 100 characters. Row security on, not forced (as leave_type): every user of the tenant reads the
--    list (the application form offers its active reasons); only an administrator inserts or updates. Each function
--    runs once per statement (InitPlan), as 10040's policies.
-- 2. leave_request.leave_reason_id: the listed reason an application chose, nullable. leave_request.reason keeps the
--    wording as it was when the employee submitted (or last edited) the application, so a later rename or
--    deactivation never changes a recorded application. NULL on every application that predates this migration (a
--    typed reason stays text), on every application with no reason, and on a typed reason from a caller that does
--    not offer the list (the mobile app until its own release). Composite with tenant_id (the ADR-0174 shape), so an
--    application can never name another tenant's reason. No backfill.
--
-- Locks: CREATE TABLE takes none on an existing table. ADD COLUMN takes leave_request's ACCESS EXCLUSIVE lock until
-- commit (a catalogue change, no rewrite); the foreign key in the same statement checks the existing rows, all NULL in
-- the new column. lock_timeout bounds the wait so a busy table fails the release fast. No index on the new column: a
-- reason is never deleted and its id never changes, so the key never looks up applications by reason. Applies as the
-- restricted owner.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE TABLE public.leave_reason (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT leave_reason_name_check CHECK (char_length(name) BETWEEN 1 AND 100 AND name = btrim(name)),
  CONSTRAINT leave_reason_id_tenant_uq UNIQUE (id, tenant_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX leave_reason_name_uq ON public.leave_reason (tenant_id, lower(name));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.leave_reason TO ai_hr_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.leave_reason FROM ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.leave_reason ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY leave_reason_read ON public.leave_reason FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY leave_reason_insert ON public.leave_reason FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_reason_update ON public.leave_reason FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
ALTER TABLE public.leave_request ADD COLUMN leave_reason_id uuid,
  ADD CONSTRAINT leave_request_leave_reason_fk FOREIGN KEY (leave_reason_id, tenant_id)
    REFERENCES public.leave_reason (id, tenant_id);
