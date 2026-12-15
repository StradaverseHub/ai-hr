-- Board 2e1666ba Part 3 (15 December 2026): the Event / Lifetime Quota leave cycle. Allocated 9600 by the staging
-- release coordinator (docs/MIGRATION-ALLOCATION.md). ADR: docs/adr/2026-12-15-leave-event-lifetime-quota.md.
--
-- A fifth Leave Cycle value, 'event', for leave given per qualifying event or once in a working life (Marriage leave
-- once per employment, Compassionate leave per bereavement). HR sets the days per event and, optionally, the most
-- events and/or the most days over the employee's service; the employee names the event date when applying.
--
--   leave_type.year_cycle_override   CHECK widened from ('a2a','c2c','a2c') (0310) to admit 'event'.
--   leave_type.event_days_per_event  numeric(6,2), NULL; > 0; required when the cycle is 'event'.
--   leave_type.event_max_events      integer, NULL = no limit on the number of events; >= 1.
--   leave_type.event_max_total_days  numeric(7,2), NULL = no limit on the days over service; > 0.
--   leave_request.event_date         date, NULL on every row that is not an Event / Lifetime Quota request.
--
-- Every new column is NULL on every existing row and no existing row is 'event', so every existing figure, request
-- and ledger row is unchanged. The cycle is refused for Annual Leave, Maternity and Paternity (role first, the seeded
-- code when unclassified, as core/leave.ts leaveTypeIs decides): the service refuses it with a reason, and the CHECK
-- below is defence in depth against a hand-crafted write. Writers reviewed: updateLeaveType is the only application
-- writer of year_cycle_override and of the type's role and code together, and validates the final row before it
-- writes; the A2C job writes only 'a2c'. The table-level grants of 0001 and the existing tenant RLS policies on both
-- tables cover the new columns (no column-level grant exists on either table); no table, policy, grant or function is
-- added. Applies as the restricted owner. Every constraint is checked against leave_type's own rows (one small table,
-- 56 rows on staging); ADD COLUMN without a default rewrites nothing. lock_timeout bounds the brief catalogue locks so
-- a busy table fails the release fast instead of queueing reads behind it.
SET LOCAL lock_timeout='5s';
ALTER TABLE public.leave_type DROP CONSTRAINT leave_type_year_cycle_override_check;
ALTER TABLE public.leave_type ADD CONSTRAINT leave_type_year_cycle_override_check
  CHECK (year_cycle_override IN ('a2a', 'c2c', 'a2c', 'event'));
ALTER TABLE public.leave_type
  ADD COLUMN event_days_per_event numeric(6,2),
  ADD COLUMN event_max_events integer,
  ADD COLUMN event_max_total_days numeric(7,2);
ALTER TABLE public.leave_type ADD CONSTRAINT leave_type_event_quota_check CHECK (
  (event_days_per_event IS NULL OR event_days_per_event > 0)
  AND (event_max_events IS NULL OR event_max_events >= 1)
  AND (event_max_total_days IS NULL OR event_max_total_days > 0)
  AND (year_cycle_override IS DISTINCT FROM 'event' OR event_days_per_event IS NOT NULL)
);
ALTER TABLE public.leave_type ADD CONSTRAINT leave_type_event_quota_statutory_check CHECK (
  year_cycle_override IS DISTINCT FROM 'event'
  OR coalesce(nullif(role, ''), lower(code)) NOT IN ('annual', 'maternity', 'paternity')
);
ALTER TABLE public.leave_request ADD COLUMN event_date date;
SET LOCAL lock_timeout TO DEFAULT;
