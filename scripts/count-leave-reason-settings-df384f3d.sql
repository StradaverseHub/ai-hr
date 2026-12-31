-- df384f3d (Leave Policy) - a count to read BEFORE migration 11140 is installed, READ ONLY.
--
-- 11140 leaves two settings for the Reason field, Required and Optional, and both offer the reasons HR ticked. The owner is
-- told which of these is above 0; neither needs an answer:
--
--   not_shown                 leave types whose Reason is Not shown: they become Optional, so employees see the field
--   optional_with_old_ticks   Optional leave types that still have reasons ticked from an earlier Required: those ticks are not
--                             read today and are removed, so the type goes on offering every active reason
--
-- The others are for comparison: leave_types (all of them, every customer), required, required_without_ticks (offer every active
-- reason until HR ticks some, before and after).
--
-- Two rows: active leave types, and inactive ones. COUNTS ONLY: no customer, no name, no code, no id. Safe to run again after the
-- installation, when the first two are 0. It needs migration 10930: on an installation without it there is nothing to count.
--
-- Usage (owner connection, all customers; NOT run by the migration, the release or any job):
--   psql "$MIGRATION_DATABASE_URL" -f scripts/count-leave-reason-settings-df384f3d.sql
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '60s';

-- BEGIN report (test/leave-reason-settings-11140-upgrade.test.ts runs this block verbatim)
WITH facts AS (
  SELECT t.archived_at IS NOT NULL AS inactive, t.reason_shown, t.employee_remark_required AS required,
         EXISTS (SELECT 1 FROM public.leave_type_reason k WHERE k.leave_type_id = t.id) AS ticked
    FROM public.leave_type t
)
SELECT s.state,
       count(f.inactive) AS leave_types,
       count(*) FILTER (WHERE NOT f.reason_shown) AS not_shown,
       count(*) FILTER (WHERE f.reason_shown AND NOT f.required AND f.ticked) AS optional_with_old_ticks,
       count(*) FILTER (WHERE f.reason_shown AND f.required) AS required,
       count(*) FILTER (WHERE f.reason_shown AND f.required AND NOT f.ticked) AS required_without_ticks
  FROM (VALUES ('active', false), ('inactive', true)) AS s(state, inactive)
  LEFT JOIN facts f ON f.inactive = s.inactive
 GROUP BY s.state
 ORDER BY s.state
-- END report
;
ROLLBACK;
