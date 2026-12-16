-- Board a76bbe93 (16 December 2026): one rounding setting per leave type, "Entitlement rounding". Allocated 9640 by the
-- staging release coordinator (docs/MIGRATION-ALLOCATION.md). ADR: docs/adr/2026-12-16-leave-entitlement-rounding-one-setting.md.
--
-- The earning form's "Rounding method" (leave_type.rounding_*) and its table leave the screen; "Entitlement rounding"
-- (leave_type.entitlement_rounding_*, migration 0475) is the one rounding setting. With this release the application
-- rounds the days credited for leave given up front with the entitlement columns: the hire grant, the year-open grant,
-- the entitlement re-projection, and the Earned to Date figure and Explain line shown for such a type. "Given up front"
-- is every accrual_method that is not an earned one (earned_monthly, earned_quarterly, earned_daily, earned_yearly; the
-- engine's isEarnedMethod). rounding_* stays the Earned to Date rule of the earned (accrual) types only, unchanged.
--
-- 1. Preflight (read-only). The copy runs as the table's owner, which row security skips unless it is forced; forced,
--    the copy would update no row and report zero instead of failing.
-- 2. The copy. For every up-front leave type whose Entitlement rounding is unset (entitlement_rounding_method IS NULL)
--    and whose Rounding method is set, rounding_method, rounding_threshold and rounding_bands are copied into the three
--    entitlement columns, so its credited days are rounded by the same rule after the switch as before it. rounding_*
--    is not touched. One set-based statement over every tenant, archived types included (their past figures are still
--    shown). Idempotent: a copied row has a non-NULL entitlement method, so a second run matches no row. Every copied
--    value passes 0475's entitlement CHECKs (the same method set; bands an array or NULL; no threshold CHECK). The
--    rule-version trigger (0925, 9500) moves rule_version on each copied row, as for any change of the stored rules.
--    One figure moves, and the copy says so: on a copied type that is Annual Leave (role 'annual', or no role and code
--    ANNUAL, the engine's isEarnedAccrualType), the Entitlement shown to an employee who joined during the current leave
--    year was unrounded (it reads the entitlement columns, which were unset) while the days credited were rounded. After
--    the copy that Entitlement is rounded by the same rule as the credited days. No balance moves. Each such type is
--    named in a NOTICE in the deploy log.
-- 3. The guard (read-only). After the copy, every up-front type that carries any rule (the columns the engine's
--    hasAnyLeaveTypeRule reads; a type with none resolves no rounding at all) must round the same way under both rules,
--    compared as the engine resolves them: 'up' and 'down' as such, 'nearest_half' with its threshold (NULL or outside
--    (0,1] reads as 0.5), 'custom' with its table compared as stored (a missing or empty table rounds nothing),
--    anything else as no rounding. Archived types are checked too: their past figures are still shown. A type that
--    already had an Entitlement rounding different from its Rounding method is not copied, and its credited days would
--    move on release; the migration then refuses, naming each tenant and leave type and both rules, and the release
--    transaction rolls back with the copy. The guard adds no constraint and updates nothing.
--
-- No table, column, constraint, grant, policy or function is added or changed: the table-level grants of 0001 and the
-- existing tenant RLS policy cover the columns 0475 added. One small table (56 rows on staging); the copy holds row
-- locks on the rows it updates until commit. lock_timeout bounds the wait so a busy table fails the release fast.
DO $preflight$
BEGIN
 IF (SELECT c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.leave_type'::regclass) THEN
  RAISE EXCEPTION '9640: row security is forced on leave_type, so the owner''s copy would see no row' USING ERRCODE='55000';
 END IF;
END $preflight$;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $copy$
DECLARE copied bigint;shown bigint;listed text;
BEGIN
 WITH c AS (
  UPDATE public.leave_type
  SET entitlement_rounding_method=rounding_method,
   entitlement_rounding_threshold=rounding_threshold,
   entitlement_rounding_bands=rounding_bands
  WHERE entitlement_rounding_method IS NULL
   AND rounding_method IS NOT NULL
   AND (accrual_method IS NULL OR accrual_method NOT IN ('earned_monthly','earned_quarterly','earned_daily','earned_yearly'))
  RETURNING tenant_id,id,code,archived_at,
   (CASE WHEN role IS NOT NULL AND role<>'' THEN role='annual' ELSE upper(code)='ANNUAL' END)
   AND (rounding_method IN ('up','down','nearest_half')
    OR (rounding_method='custom' AND CASE WHEN jsonb_typeof(rounding_bands)='array' THEN jsonb_array_length(rounding_bands)>0 ELSE false END)) AS shown_moves
 )
 SELECT count(*),count(*) FILTER (WHERE shown_moves),
  string_agg(format('tenant %s leave type %s (code %s)%s',tenant_id,id,code,CASE WHEN archived_at IS NOT NULL THEN ' (archived)' ELSE '' END),'; ' ORDER BY tenant_id,id) FILTER (WHERE shown_moves)
 INTO copied,shown,listed
 FROM c;
 RAISE NOTICE '9640: copied Rounding method into Entitlement rounding on % up-front leave type(s)', copied;
 IF shown>0 THEN
  RAISE NOTICE '9640: on % Annual Leave type(s) given up front, the Entitlement shown to employees who joined during the current leave year is now rounded by the same rule as the days credited to them (no balance changes): %',
   shown,listed;
 END IF;
END $copy$;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
--> statement-breakpoint
DO $guard$
DECLARE conflicts bigint;listed text;
BEGIN
 WITH up_front AS (
  SELECT t.tenant_id,t.id,t.archived_at IS NOT NULL AS archived,
   t.rounding_method AS rm,t.rounding_threshold AS rt,t.rounding_bands AS rb,
   t.entitlement_rounding_method AS em,t.entitlement_rounding_threshold AS et,t.entitlement_rounding_bands AS eb
  FROM public.leave_type t
  WHERE (t.accrual_method IS NULL OR t.accrual_method NOT IN ('earned_monthly','earned_quarterly','earned_daily','earned_yearly'))
   AND (t.accrual_method IS NOT NULL OR t.accrual_day IS NOT NULL OR t.carry_forward_max IS NOT NULL
    OR t.carry_forward_percent IS NOT NULL OR t.carry_forward_enabled IS NOT NULL OR t.carry_forward_expiry_mode IS NOT NULL
    OR t.carry_forward_expiry_months IS NOT NULL OR t.carry_forward_expiry_month IS NOT NULL
    OR t.carry_forward_expiry_day IS NOT NULL OR t.rounding_method IS NOT NULL OR t.rounding_bands IS NOT NULL
    OR t.max_balance_days IS NOT NULL)
 ), resolved AS (
  SELECT u.tenant_id,u.id,u.archived,
   jsonb_build_object('m',CASE WHEN u.rm IN ('up','down','nearest_half') THEN u.rm
     WHEN u.rm='custom' THEN CASE WHEN jsonb_typeof(u.rb)='array' THEN CASE WHEN jsonb_array_length(u.rb)>0 THEN 'custom' ELSE 'none' END ELSE 'none' END
     ELSE 'none' END,
    't',CASE WHEN u.rm='nearest_half' THEN CASE WHEN u.rt>0 AND u.rt<=1 THEN u.rt ELSE 0.5 END END,
    'b',CASE WHEN u.rm='custom' THEN CASE WHEN jsonb_typeof(u.rb)='array' THEN CASE WHEN jsonb_array_length(u.rb)>0 THEN u.rb END END END) AS before_rule,
   jsonb_build_object('m',CASE WHEN u.em IN ('up','down','nearest_half') THEN u.em
     WHEN u.em='custom' THEN CASE WHEN jsonb_typeof(u.eb)='array' THEN CASE WHEN jsonb_array_length(u.eb)>0 THEN 'custom' ELSE 'none' END ELSE 'none' END
     ELSE 'none' END,
    't',CASE WHEN u.em='nearest_half' THEN CASE WHEN u.et>0 AND u.et<=1 THEN u.et ELSE 0.5 END END,
    'b',CASE WHEN u.em='custom' THEN CASE WHEN jsonb_typeof(u.eb)='array' THEN CASE WHEN jsonb_array_length(u.eb)>0 THEN u.eb END END END) AS after_rule
  FROM up_front u
 )
 SELECT count(*),
  string_agg(format('tenant %s leave type %s%s: Rounding method %s, Entitlement rounding %s',
    r.tenant_id,r.id,CASE WHEN r.archived THEN ' (archived)' ELSE '' END,
    concat_ws(' ',r.before_rule->>'m',r.before_rule->>'t',r.before_rule->>'b'),
    concat_ws(' ',r.after_rule->>'m',r.after_rule->>'t',r.after_rule->>'b')),'; ' ORDER BY r.tenant_id,r.id)
 INTO conflicts,listed
 FROM resolved r
 WHERE r.before_rule IS DISTINCT FROM r.after_rule;
 IF conflicts>0 THEN
  RAISE EXCEPTION '9640 refused: % leave type(s) given up front already store an Entitlement rounding that rounds differently from their Rounding method, so switching their credited days to Entitlement rounding would change balances. Make the two rules agree on each type listed, then apply again: %',
   conflicts,listed USING ERRCODE='55000';
 END IF;
END $guard$;
