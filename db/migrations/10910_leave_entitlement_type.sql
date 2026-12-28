-- 10910: Entitlement Type of a leave type (board ea12f4c1, plan revision 1).
--
-- leave_type.entitlement_type: 'balance' (Balance-Based: employees are given days and each application uses them) or 'none'
-- (No Balance: no days are given and every day taken is unpaid leave). Read through one helper,
-- lib/leave-entitlement-type.ts; the choice is on the leave type's Basic Information.
--
-- 1. Preflight (read-only). The backfill decides from other tables that are read as their owner, which row security skips
--    unless it is forced. Forced, it would see no ledger row and mark a type whose employees hold days, so it stops instead.
-- 2. The column, with a constant default: every row that exists reads 'balance', exactly as today, and leave_type is not
--    rewritten. The CHECK holds the two values only. It names no other column on purpose: the previous build does not know
--    the column and must be able to save every leave type while a release is being installed.
-- 3. The backfill marks 'none' ONLY where that changes nothing: every day of the type is already unpaid for everybody. All of
--    these must hold: the type is unpaid; Allow Unpaid Leave is on; it has no entitlement table, stopped ones included; no
--    override rule is switched on (a stored rule that is off does nothing today either); it takes its days from no other type
--    and lends its own to none; it is not on the Event / Lifetime Quota cycle, whose quota is measured; it is none of the
--    seven types No Balance is refused for (role first, the code only when no role is recorded); and no employee's days of it
--    add up to anything but 0, above or below. Everything else stays 'balance'. Archived types are included.
--    One statement for every tenant. The ledger is read once, for the candidate types only, whatever its size.
--    leave_type_rule_version (0925, as replaced by 10030) moves rule_version on a marked row, as for any change of its rules.
--
-- Writers of leave_type reviewed: only updateLeaveType (core/admin.ts) sets the column. createLeaveType, the country pack
-- seeds and ensureReplacementLeaveType leave it at the default. duplicateLeaveType copies it with the other rules.
--
-- No grant (a new column inherits the table grant), policy, function, trigger or index. Applies as the restricted owner.
-- Locks: ACCESS EXCLUSIVE on leave_type from step 2 until the migration batch commits; lock_timeout bounds the wait for it.
--
-- Rollback: the previous web code ignores the column, and a marked type behaves in it as it did before. To remove it, drop
-- the constraint and then the column.
DO $preflight$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.relforcerowsecurity
   AND c.oid IN ('public.leave_type'::regclass,'public.leave_ledger'::regclass,'public.entitlement_template'::regclass)) THEN
  RAISE EXCEPTION '10910: row security is forced on a table the backfill reads, so the owner would see no row' USING ERRCODE='55000';
 END IF;
END $preflight$;
--> statement-breakpoint
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_type ADD COLUMN entitlement_type text NOT NULL DEFAULT 'balance'
 CONSTRAINT leave_type_entitlement_type_check CHECK (entitlement_type IN ('balance','none'));
--> statement-breakpoint
WITH candidate AS (
 SELECT t.id FROM public.leave_type t
 WHERE NOT t.paid
  AND t.allow_unpaid_leave
  AND t.balance_source_type_id IS NULL
  AND NOT t.follow_replacement_credit
  AND t.year_cycle_override IS DISTINCT FROM 'event'
  AND NOT coalesce(t.override_rules @> '[{"enabled":true}]'::jsonb,false)
  AND NOT (CASE WHEN coalesce(t.role,'')<>'' THEN t.role IN ('annual','sick','hospitalization','maternity','paternity','emergency','replacement')
   ELSE upper(t.code) IN ('ANNUAL','SICK','HOSPITALIZATION','MATERNITY','PATERNITY','EMERGENCY','REPLACEMENT') END)
  AND NOT EXISTS (SELECT 1 FROM public.entitlement_template e WHERE e.leave_type_id=t.id)
  AND NOT EXISTS (SELECT 1 FROM public.leave_type b WHERE b.balance_source_type_id=t.id)
), held AS (
 SELECT DISTINCT s.leave_type_id FROM (
  SELECT l.leave_type_id FROM public.leave_ledger l
  WHERE l.leave_type_id IN (SELECT c.id FROM candidate c) AND l.days<>0
  GROUP BY l.leave_type_id,l.employment_id HAVING sum(l.days)<>0) s
)
UPDATE public.leave_type AS t SET entitlement_type='none'
 WHERE t.id IN (SELECT c.id FROM candidate c) AND t.id NOT IN (SELECT h.leave_type_id FROM held h);
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
