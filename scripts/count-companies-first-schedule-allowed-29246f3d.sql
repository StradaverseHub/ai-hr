-- 29246f3d revision 3, point 4 (Replacement Credit: one First Schedule rule) - a count to read BEFORE a release, READ ONLY.
--
-- After the release an employee within the First Schedule (protected by the overtime law) is paid overtime in every company and
-- gets no Replacement Credit instead. A company that had "Allow employees within the First Schedule" on could give one. These
-- are the companies whose overtime pay can change, so the ones to tell first. Credits already held stay as they are.
--
--   companies_allowed   companies that use Replacement Credit and have the setting on
--   not_in_use          companies with the setting on that do not use Replacement Credit: nothing changes there
--   waiting_requests    in the companies that use it, credit requests still waiting for a decision
--   with_agreement      of those, the ones that hold the employee's agreement: they can still be approved after the release
--
-- One row per customer that has at least one company with the setting on, then a total. Counts and a customer id only: no
-- company name, no employee, no pay.
--
-- Usage (owner connection, all customers; NOT run by the release or any job):
--   psql "$MIGRATION_DATABASE_URL" -f scripts/count-companies-first-schedule-allowed-29246f3d.sql
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '60s';

-- BEGIN report (test/first-schedule-one-rule-29246f3d.test.ts runs this block verbatim)
WITH allowed AS (
  SELECT p.tenant_id, p.company_id, p.enabled
    FROM public.toil_policy p
   WHERE p.allow_first_schedule_eligible
), waiting AS (
  SELECT e.tenant_id, e.company_id, count(*) AS requests, count(*) FILTER (WHERE r.first_schedule_consent) AS agreed
    FROM public.replacement_leave_request r
    JOIN public.employment e ON e.id = r.employment_id AND e.tenant_id = r.tenant_id
   WHERE r.status = 'pending'
   GROUP BY e.tenant_id, e.company_id
)
SELECT coalesce(a.tenant_id::text, 'TOTAL') AS customer,
       count(*) FILTER (WHERE a.enabled) AS companies_allowed,
       count(*) FILTER (WHERE NOT a.enabled) AS not_in_use,
       coalesce(sum(w.requests) FILTER (WHERE a.enabled), 0)::bigint AS waiting_requests,
       coalesce(sum(w.agreed) FILTER (WHERE a.enabled), 0)::bigint AS with_agreement
  FROM allowed a
  LEFT JOIN waiting w ON w.tenant_id = a.tenant_id AND w.company_id = a.company_id
 GROUP BY ROLLUP (a.tenant_id)
 ORDER BY (a.tenant_id IS NULL), a.tenant_id
-- END report
;
ROLLBACK;
