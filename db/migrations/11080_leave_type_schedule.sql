-- 11080: the Automatic Entitlement Scheduler of a leave type (board dea9ee30, revision 1).
-- docs/adr/2026-12-29-entitlement-scheduler.md. Reservation 11080 @ idx 14480 / when 1795495011080, given by the release
-- coordinator, PROVISIONAL. Goes in after 11070 (board a90db304), whose run records are this scheduler's own claims.
--
-- NOTHING IS SWITCHED ON. No row is written here. A leave type without a row was never saved, and today's monthly run
-- (scripts/accrue-earned.ts) goes on for it; that run skips every leave type that has a row, enabled or not (owner decision D4).
--
-- leave_type_schedule: one row for each leave type HR has saved a schedule for.
--   enabled, run_hour        whether it runs, and at which hour of the day in Malaysia (0 to 23), every day.
--   include_existing, include_new_joiners   the employee groups; an enabled schedule has at least one.
--   existing_since, new_joiners_since       since when that group is on without a break. A missed leave year end is made up
--     only for a group that was on that day.
--   stopped_reason           why the system turned it off (the leave type was made inactive, lost its earning method, or became
--     one that has no yearly entitlement). NULL when HR turned it off.
--   saved_at, saved_by       when these settings last changed. A run for an hour before that is not made up.
--   checked_at               when the scheduler last looked at the row. The screen shows a next execution only while this is
--     recent, so it never promises a run that nobody will start.
--
-- NOT COLUMNS ON leave_type: a running Generate Entitlement compares that row, and a change of the hour would restart it.
--
-- WITHIN ONE TENANT. The keys name the tenant, so a row can never join a leave type to another customer. The key to leave_type
-- is ON DELETE CASCADE: a schedule means nothing without its leave type, a leave type with any record cannot be deleted
-- (core/leave-type-refs.ts), and the previous build, which does not know the table, can still delete one.
--
-- ACCESS. Row security on, not forced, as leave_type: the tenant reads; only an administrator adds or changes a row. Nobody
-- deletes one: there is no DELETE grant, and turning a schedule off keeps its row. Each function runs once per statement.
-- The scheduler reads the enabled rows of every account in one statement as the migration owner, like core/sweep-scope.ts.
--
-- Additive: no existing row, policy, grant, function or trigger changes. The previous build ignores the table, and its monthly
-- run covers every leave type again. Applies as the restricted owner. Rollback: drop the table.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE public.leave_type_schedule (
  leave_type_id uuid NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id),
  enabled boolean NOT NULL,
  run_hour smallint NOT NULL,
  include_existing boolean NOT NULL,
  include_new_joiners boolean NOT NULL,
  existing_since timestamptz,
  new_joiners_since timestamptz,
  stopped_reason text,
  saved_by uuid,
  saved_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT leave_type_schedule_pk PRIMARY KEY (leave_type_id),
  CONSTRAINT leave_type_schedule_leave_type_fk FOREIGN KEY (leave_type_id, tenant_id)
    REFERENCES public.leave_type (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT leave_type_schedule_saved_by_fk FOREIGN KEY (saved_by, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT leave_type_schedule_hour_ck CHECK (run_hour BETWEEN 0 AND 23),
  CONSTRAINT leave_type_schedule_groups_ck CHECK (NOT enabled OR include_existing OR include_new_joiners),
  CONSTRAINT leave_type_schedule_since_ck CHECK ((existing_since IS NOT NULL) = (enabled AND include_existing)
    AND (new_joiners_since IS NOT NULL) = (enabled AND include_new_joiners)),
  CONSTRAINT leave_type_schedule_stopped_ck CHECK (stopped_reason IS NULL
    OR (NOT enabled AND stopped_reason IN ('inactive', 'no_method', 'event', 'no_balance', 'replacement_credit')))
);
--> statement-breakpoint
CREATE INDEX leave_type_schedule_enabled_idx ON public.leave_type_schedule (tenant_id) WHERE enabled;
--> statement-breakpoint
REVOKE ALL ON public.leave_type_schedule FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.leave_type_schedule TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.leave_type_schedule ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY leave_type_schedule_read ON public.leave_type_schedule FOR SELECT
  USING (tenant_id = (SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY leave_type_schedule_insert ON public.leave_type_schedule FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
CREATE POLICY leave_type_schedule_update ON public.leave_type_schedule FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.is_admin()));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
