-- a57a182b (approved Sick Leave replaces approved Annual Leave) - a list to read BEFORE migration 11220 is installed, READ ONLY.
--
-- 11220 switches "Replace approved Annual Leave on the same dates" on for Medical, Hospitalization and Maternity Leave (owner
-- decision D1). It looks at the role and the code of a leave type, never at its name:
--
--   switched on   the type keeps a balance, and its role is sick, hospitalization or maternity; or it has no role and its code is
--                 SICK, HOSPITALIZATION, MATERNITY or MC (capital or small letters)
--   switched off  every other type. HR can switch it on afterwards in Application Rules
--
-- 1. types: every leave type of every customer, the ones that are switched on first. Look for two things: a sick leave type that is
--    missing from the first group, and a type in the first group that is another kind of leave. Nothing else needs an answer.
-- 2. overlaps, counts only: approved applications of the types that are switched on that share a date with approved Annual Leave of
--    the same employment, and how many employees they belong to. 11220 and the new version leave these old records as they are, so
--    above 0 means days charged twice that HR may want to look at.
--
-- No person, no balance and no reason is read. Safe to run again at any time, before and after the installation: it does not read the
-- new column, so a type HR switched afterwards still shows what the migration does. It needs migration 10910.
--
-- Usage (owner connection, all customers; NOT run by the migration, the release or any job):
--   psql "$MIGRATION_DATABASE_URL" -f scripts/list-leave-types-a57a182b.sql
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '60s';

-- BEGIN types (test/leave-replaces-annual-11220-upgrade.test.ts runs this block verbatim)
SELECT CASE WHEN t.entitlement_type <> 'none' AND (t.role IN ('sick', 'hospitalization', 'maternity')
              OR (coalesce(t.role, '') = '' AND upper(t.code) IN ('SICK', 'HOSPITALIZATION', 'MATERNITY', 'MC')))
            THEN 'on' ELSE 'off' END AS switched,
       n.name AS customer, t.code, coalesce(t.role, '') AS role, t.name, t.entitlement_type, t.paid, t.archived_at IS NOT NULL AS inactive, t.id
  FROM public.leave_type t
  JOIN public.tenant n ON n.id = t.tenant_id
 ORDER BY switched DESC, customer, t.code, t.id
-- END types
;

-- BEGIN overlaps
WITH ticked AS (
  SELECT t.id FROM public.leave_type t
   WHERE t.entitlement_type <> 'none' AND (t.role IN ('sick', 'hospitalization', 'maternity')
      OR (coalesce(t.role, '') = '' AND upper(t.code) IN ('SICK', 'HOSPITALIZATION', 'MATERNITY', 'MC')))
), annual AS (
  SELECT t.id FROM public.leave_type t WHERE t.role = 'annual' OR (coalesce(t.role, '') = '' AND upper(t.code) = 'ANNUAL')
)
SELECT count(DISTINCT s.id) AS applications, count(DISTINCT s.employment_id) AS employees
  FROM public.leave_request s
  JOIN public.leave_request a ON a.tenant_id = s.tenant_id AND a.employment_id = s.employment_id AND a.status = 'approved'
   AND a.start_date <= s.end_date AND a.end_date >= s.start_date
 WHERE s.status = 'approved' AND s.leave_type_id IN (SELECT id FROM ticked) AND a.leave_type_id IN (SELECT id FROM annual)
-- END overlaps
;
ROLLBACK;
