-- 54667f1a (Leave Policy) - a count to read BEFORE migration 10950 is installed, READ ONLY.
--
-- 10950 gives every leave type the "Minimum days per application" that stands for the durations it has, and drops an override
-- rule that changes nothing. It guesses nothing: a leave type it cannot say this way stays as it is, and so does every other
-- override rule. Such a setting goes on deciding, but no screen shows it any more. So THE RELEASE WAITS FOR THE OWNER'S ANSWER
-- when any of these four is above 0:
--
--   keeps_one_half_or_hours   no minimum, and only one of the two halves, or hours without both halves
--   keeps_other_minimum       a minimum is set that stands for other durations than the type has
--   keeps_low_maximum         Maximum consecutive leave is below the minimum the type would get
--   other_enabled_rules       leave types with an enabled override rule that is neither the Emergency Leave offer for short
--                             notice, nor a refusal for short notice, nor the refusal for a short balance 10950 drops
--
-- The others say what happens, and need no answer:
--
--   leave_types               all of them, every customer
--   gets_minimum_1            full days only today; gets a minimum of 1 day
--   gets_minimum_half         full and half days today; gets a minimum of 0.5 day
--   stays_without_minimum     full days, half days and hours today; stays without a minimum
--   already_said_by_minimum   a minimum is set already and stands for the durations the type has
--   of_these_minimum_1        of already_said_by_minimum, those with a minimum of 1 day or less and full days only: a full day on
--                             a half-day shift, charged 0.5 day, is refused there today and is accepted after the release
--   balance_rule_dropped      an enabled refusal for a short balance, where negative balance and unpaid leave are both off
--
-- Two rows: active leave types, and inactive ones. COUNTS ONLY: no customer, no name, no code, no id. Safe to run again after the
-- installation: the three "keeps" counts are then the leave types that still have durations of their own.
--
-- Usage (owner connection, all customers; NOT run by the migration, the release or any job):
--   psql "$MIGRATION_DATABASE_URL" -f scripts/count-leave-durations-54667f1a.sql
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '60s';

-- BEGIN report (test/leave-durations-10950-upgrade.test.ts runs this block verbatim)
WITH emergency AS (
  -- The active Emergency Leave type the notice offer leads to: lib/leave-emergency-offer.ts activeEmergencyTypeOf.
  SELECT DISTINCT ON (t.tenant_id) t.tenant_id, t.id
    FROM public.leave_type t
   WHERE t.archived_at IS NULL
     AND CASE WHEN coalesce(t.role, '') <> '' THEN t.role = 'emergency' ELSE upper(t.code) = 'EMERGENCY' END
   ORDER BY t.tenant_id, (coalesce(t.role, '') = ''), t.id
), facts AS (
  SELECT t.id, t.archived_at IS NOT NULL AS inactive, t.min_days_per_application AS minimum, t.max_consecutive_days AS maximum,
         coalesce(t.durations @> '["half_day_am"]'::jsonb, false) AS am,
         coalesce(t.durations @> '["half_day_pm"]'::jsonb, false) AS pm,
         coalesce(t.durations @> '["hourly"]'::jsonb, false) AS hourly,
         coalesce(t.override_rules @> '[{"trigger":"insufficient_balance","enabled":true}]'::jsonb, false) AS balance_rule,
         NOT t.allow_negative_balance AND NOT t.allow_unpaid_leave
           AND coalesce(t.override_rules @> '[{"trigger":"insufficient_balance","action":"block","enabled":true}]'::jsonb, false)
           AND NOT coalesce(t.override_rules @> '[{"trigger":"insufficient_balance","action":"split_unpaid","enabled":true}]'::jsonb, false) AS balance_rule_dropped,
         -- A notice offer that leads anywhere but to the active Emergency Leave type. Without an active one the offer rests.
         EXISTS (SELECT 1
                   FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.override_rules) = 'array' THEN t.override_rules ELSE '[]'::jsonb END) AS r(rule)
                   LEFT JOIN emergency e ON e.tenant_id = t.tenant_id
                   LEFT JOIN public.leave_type target ON target.tenant_id = t.tenant_id AND target.id::text = btrim(r.rule ->> 'targetLeaveTypeId')
                  WHERE r.rule @> '{"trigger":"advance_notice_not_met","action":"convert_to_emergency","enabled":true}'::jsonb
                    AND btrim(coalesce(r.rule ->> 'targetLeaveTypeId', '')) <> ''
                    AND CASE WHEN e.id IS NOT NULL THEN btrim(r.rule ->> 'targetLeaveTypeId') <> e.id::text
                             ELSE NOT coalesce(CASE WHEN coalesce(target.role, '') <> '' THEN target.role = 'emergency' ELSE upper(target.code) = 'EMERGENCY' END, false) END) AS other_offer
    FROM public.leave_type t
), judged AS (
  SELECT f.*,
         NOT f.am AND NOT f.pm AND NOT f.hourly AS full_only,
         f.am AND f.pm AND NOT f.hourly AS halves,
         f.am AND f.pm AND f.hourly AS every_duration
    FROM facts f
), named AS (
  SELECT j.*,
         CASE WHEN j.minimum IS NOT NULL AND (CASE WHEN j.minimum <= 0.5 THEN j.halves ELSE j.full_only END) THEN 'agrees'
              WHEN j.minimum IS NOT NULL THEN 'keeps_minimum'
              WHEN j.every_duration THEN 'none'
              WHEN NOT j.full_only AND NOT j.halves THEN 'keeps_durations'
              WHEN j.maximum < CASE WHEN j.full_only THEN 1 ELSE 0.5 END THEN 'keeps_maximum'
              WHEN j.full_only THEN 'one' ELSE 'half' END AS outcome
    FROM judged j
)
SELECT s.state,
       count(n.id) AS leave_types,
       count(*) FILTER (WHERE n.outcome = 'keeps_durations') AS keeps_one_half_or_hours,
       count(*) FILTER (WHERE n.outcome = 'keeps_minimum') AS keeps_other_minimum,
       count(*) FILTER (WHERE n.outcome = 'keeps_maximum') AS keeps_low_maximum,
       count(*) FILTER (WHERE n.other_offer OR (n.balance_rule AND NOT n.balance_rule_dropped)) AS other_enabled_rules,
       count(*) FILTER (WHERE n.outcome = 'one') AS gets_minimum_1,
       count(*) FILTER (WHERE n.outcome = 'half') AS gets_minimum_half,
       count(*) FILTER (WHERE n.outcome = 'none') AS stays_without_minimum,
       count(*) FILTER (WHERE n.outcome = 'agrees') AS already_said_by_minimum,
       count(*) FILTER (WHERE n.outcome = 'agrees' AND n.minimum = 1) AS of_these_minimum_1,
       count(*) FILTER (WHERE n.balance_rule_dropped) AS balance_rule_dropped
  FROM (VALUES ('active', false), ('inactive', true)) AS s(state, inactive)
  LEFT JOIN named n ON n.inactive = s.inactive
 GROUP BY s.state
 ORDER BY s.state
-- END report
;
ROLLBACK;
