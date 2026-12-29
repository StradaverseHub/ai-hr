-- 10950: the minimum days per application decides which durations a leave type allows (board 54667f1a, plan revision 1).
--
-- Until now two settings said it: the ticks under Allowed Durations (leave_type.durations) and the minimum. From now on the
-- minimum says it alone (lib/leave-durations.ts): 1 day or more, full days only; 0.5 day, full days and half days; no minimum,
-- full days, half days and hours. This migration gives every leave type of every tenant, archived ones included, the minimum
-- that stands for the durations it has. Which full, half and hourly applications it accepts does not change. leave_type.durations
-- is not written: it stays in step from here on, because every save of the minimum writes it (core/admin.ts updateLeaveType).
--
-- 1. Preflight (read-only). The conversion runs as the table's owner, which row security skips unless it is forced; forced, it
--    would see no row and convert nothing.
-- 2. The minimum, only where none is set:
--      no durations (null, empty or full day only)  -> 1
--      First Half and Second Half                   -> 0.5
--      First Half, Second Half and Hourly           -> stays without a minimum
--    LEFT AS THEY ARE, because the minimum cannot say what they say: only one of the two halves; hours without both halves; a
--    minimum already set that stands for other durations; and a Maximum consecutive leave below the minimum the type would get,
--    a pair the services refuse. Such a leave type keeps the answer it has today: its own durations, and its minimum compared
--    with the days charged. Each is named by its id in a WARNING. Count them before a release, on any installation, with
--    scripts/count-leave-durations-54667f1a.sql (read only, counts only); above 0 the release waits for the owner.
-- 3. DISCARD PLANS, before the first row is written. The rule-version trigger rewrites each row with jsonb_populate_record, and
--    PostgreSQL keeps the columns that call saw first until the transaction ends. An installation takes all its waiting
--    migrations in one transaction. If an earlier one changed a leave type (10020, 10910) and a later one added a column, every
--    row written here would lose what that column holds: refused where it may not be empty (category, 10030), lost without a
--    word where it may. DISCARD PLANS makes the trigger look at the table again. It touches this session only.
-- 4. The Override Leave Application section leaves the screen. An enabled rule "refuse when the balance is not enough" is dropped
--    where negative balance and unpaid leave are both off and no other balance rule is on: such an application is refused all the
--    same, and kept, the rule would beat the settings HR can still see if one of them is switched on later. Every other rule
--    stays as it is. Rules that are off do nothing and stay. An enabled "refuse" for too little notice is the same as no rule.
--
-- No column default for the minimum, on purpose: every writer that creates a leave type states 1 itself. The build before this
-- one reads the two columns as two settings; with a default it would create leave types whose half days it then refuses.
--
-- THE BUILD BEFORE THIS ONE on a converted row: durations are what they were, so the same choices are offered. It compares the
-- new minimum with the days charged. A minimum of 0.5 refuses nothing there. A minimum of 1 refuses one application it accepted
-- before: a full day that is charged 0.5 day in all, because the day is a half-day shift without the full-day deduction.
--
-- Writers of leave_type reviewed: createLeaveType, updateLeaveType, duplicateLeaveType (core/admin.ts), ensureReplacementLeaveType
-- (core/toil.ts) and the country pack's seed (localization/my/provision.ts). The rule-version trigger (0925, as replaced by 10030)
-- moves rule_version once on a row this changes, as for any change of its rules. No table, column, constraint, index, grant, policy
-- or function changes. Applies as the restricted owner. Row locks on the rows it changes, until commit; lock_timeout bounds the
-- wait. Run twice it changes nothing.
DO $preflight$
BEGIN
 IF (SELECT c.relforcerowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.leave_type'::regclass) THEN
  RAISE EXCEPTION '10950: row security is forced on leave_type, so the owner would see no row' USING ERRCODE='55000';
 END IF;
END $preflight$;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DISCARD PLANS;
--> statement-breakpoint
DO $convert$
DECLARE full_days bigint;half_days bigint;rules_dropped bigint;kept bigint;kept_ids text;
BEGIN
 WITH facts AS (
  SELECT t.id,t.min_days_per_application AS minimum,t.max_consecutive_days AS maximum,
   coalesce(t.durations @> '["half_day_am"]'::jsonb,false) AS am,
   coalesce(t.durations @> '["half_day_pm"]'::jsonb,false) AS pm,
   coalesce(t.durations @> '["hourly"]'::jsonb,false) AS hourly,
   NOT t.allow_negative_balance AND NOT t.allow_unpaid_leave
    AND coalesce(t.override_rules @> '[{"trigger":"insufficient_balance","action":"block","enabled":true}]'::jsonb,false)
    AND NOT coalesce(t.override_rules @> '[{"trigger":"insufficient_balance","action":"split_unpaid","enabled":true}]'::jsonb,false) AS drops_rule
  FROM public.leave_type t
 ), wanted AS (
  SELECT f.id,f.drops_rule,
   CASE WHEN f.minimum IS NOT NULL THEN NULL
    WHEN NOT f.am AND NOT f.pm AND NOT f.hourly AND coalesce(f.maximum>=1,true) THEN 1
    WHEN f.am AND f.pm AND NOT f.hourly AND coalesce(f.maximum>=0.5,true) THEN 0.5 END AS new_minimum
  FROM facts f
 ), changed AS (
  UPDATE public.leave_type AS t
  SET min_days_per_application=coalesce(w.new_minimum,t.min_days_per_application),
   override_rules=CASE WHEN w.drops_rule THEN (
     SELECT jsonb_agg(r.rule ORDER BY r.place) FROM jsonb_array_elements(t.override_rules) WITH ORDINALITY AS r(rule,place)
     WHERE NOT r.rule @> '{"trigger":"insufficient_balance","action":"block","enabled":true}'::jsonb)
    ELSE t.override_rules END
  FROM wanted w
  WHERE t.id=w.id AND (w.new_minimum IS NOT NULL OR w.drops_rule)
  RETURNING w.new_minimum,w.drops_rule
 )
 SELECT count(*) FILTER (WHERE new_minimum=1),count(*) FILTER (WHERE new_minimum=0.5),count(*) FILTER (WHERE drops_rule)
 INTO full_days,half_days,rules_dropped FROM changed;
 RAISE NOTICE '10950: minimum of 1 day set on % leave type(s), 0.5 day on %; a balance rule that changed nothing dropped on %',full_days,half_days,rules_dropped;

 -- What the minimum still does not stand for, after the conversion.
 SELECT count(*),string_agg(s.id::text,', ' ORDER BY s.id) INTO kept,kept_ids FROM (
  SELECT t.id,t.min_days_per_application AS minimum,
   coalesce(t.durations @> '["half_day_am"]'::jsonb,false) AS am,
   coalesce(t.durations @> '["half_day_pm"]'::jsonb,false) AS pm,
   coalesce(t.durations @> '["hourly"]'::jsonb,false) AS hourly
  FROM public.leave_type t) s
 WHERE NOT CASE WHEN s.minimum IS NULL THEN s.am AND s.pm AND s.hourly
   WHEN s.minimum<=0.5 THEN s.am AND s.pm AND NOT s.hourly
   ELSE NOT s.am AND NOT s.pm AND NOT s.hourly END;
 IF kept>0 THEN
  RAISE WARNING '10950: % leave type(s) keep their own durations, because no minimum stands for them: %',kept,kept_ids;
 END IF;
END $convert$;
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
