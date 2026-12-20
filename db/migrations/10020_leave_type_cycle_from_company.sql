-- Board 2e1666ba, plan revision 4 (17 December 2026): Leave Cycle without "Company default". Allocated 10020 by BOARD 3
-- (docs/MIGRATION-ALLOCATION.md). ADR: docs/adr/2026-12-17-leave-cycle-and-credit-day.md.
--
-- The Leave Type editor no longer offers "Company default", which is leave_type.year_cycle_override NULL: the engine
-- resolves NULL to the company's own company.leave_cycle (resolveLeaveYearCycle, core/leave.ts), and that resolution is
-- unchanged by this release. Every leave type now shows its own cycle instead, so this backfill writes, on each type
-- still on NULL, the cycle it already runs on, wherever that is one cycle for the whole tenant.
--
-- 1. Preflight (read-only). The backfill runs as the tables' owner, which row security skips unless it is forced;
--    forced, it would read no company and update no row and report zero instead of failing.
-- 2. The backfill. Per tenant: when every company of the tenant stores the same company.leave_cycle and that value is
--    'calendar' or 'anniversary' (the two values setCompanyLeaveCycle writes, and the only two the engine reads),
--    each of that tenant's leave types whose year_cycle_override IS NULL gets 'c2c' (Calendar Year) or 'a2a'
--    (Anniversary Year), archived types included (their past figures are still shown). resolveLeaveYearCycle maps
--    c2c to calendar and a2a to anniversary, which is exactly what NULL resolved to for every company of that
--    tenant, so no balance, grant, accrual, carry-forward or projected figure moves. A tenant whose companies store
--    different cycles, or any other value, or that has no company, keeps NULL: the editor shows "Choose a leave
--    cycle" there and the engine keeps following each company until HR picks one, so no balance moves without a
--    decision. One set-based statement over every tenant. Idempotent: a backfilled row is no longer NULL, so a
--    second run matches no row. 'c2c' and 'a2a' pass leave_type_year_cycle_override_check (9600) and leave the
--    Event / Lifetime Quota CHECKs untouched (they bind only 'event'). The rule-version trigger (0925, 9500) moves
--    rule_version on each backfilled row, as for any change of a leave type's stored rules.
-- 3. The counts, as NOTICEs in the deploy log: rows set to c2c and to a2a, and the NULL rows left in tenants with
--    more than one cycle (or none the engine reads), so an operator can see who will meet "Choose a leave cycle".
--
-- Writers of leave_type.year_cycle_override reviewed: updateLeaveType (core/admin.ts, the Leave Cycle card; from this
-- release it refuses a blank from that card); the A2C follow-up job (core/leave-follow-up-worker.ts, writes the cycle
-- HR saved); createLeaveType (from this release writes c2c, or a2a when every company of the tenant is anniversary);
-- and two inserts that leave it NULL, as before: the MY pack's tenant catalogue (localization/my/provision.ts, seeded
-- before the tenant has a company) and TOIL's Replacement Leave (core/toil.ts). Readers of the raw value other than
-- resolveLeaveYearCycle test only 'a2c' (Anniversary to Calendar's first year) and 'event' (Event / Lifetime Quota),
-- which this backfill never writes; the Leave Summary explanation names a stored override only for 'a2c'.
-- company.leave_cycle is read here only.
--
-- No table, column, constraint, grant, policy or function is added or changed: the table-level grants of 0001 and the
-- existing tenant RLS policy cover the column 0303 added. A small table (56 rows on staging); the backfill holds row
-- locks on the rows it updates until commit. lock_timeout bounds the wait so a busy table fails the release fast.
DO $preflight$
BEGIN
 IF (SELECT c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.leave_type'::regclass)
  OR (SELECT c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.company'::regclass) THEN
  RAISE EXCEPTION '10020: row security is forced on leave_type or company, so the owner''s backfill would see no row' USING ERRCODE='55000';
 END IF;
END $preflight$;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $backfill$
DECLARE to_c2c bigint;to_a2a bigint;left_null bigint;left_tenants bigint;
BEGIN
 WITH uniform AS (
  SELECT c.tenant_id,min(c.leave_cycle) AS leave_cycle
  FROM public.company c
  GROUP BY c.tenant_id
  HAVING count(DISTINCT c.leave_cycle)=1 AND min(c.leave_cycle) IN ('calendar','anniversary')
 ), b AS (
  UPDATE public.leave_type t
  SET year_cycle_override=CASE u.leave_cycle WHEN 'anniversary' THEN 'a2a' ELSE 'c2c' END
  FROM uniform u
  WHERE t.tenant_id=u.tenant_id
   AND t.year_cycle_override IS NULL
  RETURNING t.year_cycle_override
 )
 SELECT count(*) FILTER (WHERE year_cycle_override='c2c'),count(*) FILTER (WHERE year_cycle_override='a2a')
 INTO to_c2c,to_a2a
 FROM b;
 SELECT count(*),count(DISTINCT t.tenant_id)
 INTO left_null,left_tenants
 FROM public.leave_type t
 WHERE t.year_cycle_override IS NULL;
 RAISE NOTICE '10020: set the leave cycle of % leave type(s) to Calendar Year (c2c) and % to Anniversary Year (a2a), the cycle every company of their tenant uses',
  to_c2c,to_a2a;
 RAISE NOTICE '10020: % leave type(s) in % tenant(s) whose companies do not share one leave cycle keep no cycle of their own; the editor asks HR to choose one',
  left_null,left_tenants;
END $backfill$;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
