-- 29246f3d revision 3 (Replacement Credit: no carry forward) - a count to read BEFORE a production release, READ ONLY.
--
-- After the release every new Replacement Credit ends on its own expiry date, whatever the company had chosen under "Carry
-- unused days across year-end". A company that had it off and closes its replacement-leave year ends unused credits at year
-- end today. Its credits given after the release would live on to their own date unless HR chooses "Fixed calendar date" and
-- 31 December under Credit Expiry. These are the companies to tell first.
--
--   closes_its_year     companies with carry forward off whose replacement-leave year has been closed at least once
--   last_closed_on      the day of the last such close
--   on_a_fixed_date     of those companies, the ones already on a fixed calendar date: nothing to tell them
--   never_closed        companies with carry forward off that never closed a year: nothing ended early there
--   credits_that_end    credits still active, in the companies counted here, that keep the old rule and end at the next close
--
-- One row per customer that has at least one company with carry forward off, then a total. Counts and a customer id only: no
-- company name, no employee, no pay.
--
-- Usage (owner connection, all customers; NOT run by the release or any job):
--   psql "$MIGRATION_DATABASE_URL" -f scripts/count-companies-year-end-close-29246f3d.sql
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '60s';

-- BEGIN report (test/replacement-credit-no-carry-forward-29246f3d.test.ts runs this block verbatim)
WITH off AS (
  SELECT p.tenant_id, p.company_id, p.expiry_unit = 'fixed_date' AS fixed, closed.last_at
    FROM public.toil_policy p
    LEFT JOIN LATERAL (
      SELECT max(d.occurred_at) AS last_at
        FROM public.domain_event d
       WHERE d.tenant_id = p.tenant_id AND d.aggregate_type = 'replacement-leave-year' AND d.aggregate_id = p.company_id
         AND d.event_type = 'replacement-leave-year.closed'
    ) closed ON true
   WHERE NOT p.carry_forward_at_year_end
), held AS (
  SELECT e.tenant_id, e.company_id, count(*) AS credits
    FROM public.toil_accrual a
    JOIN public.employment e ON e.id = a.employment_id AND e.tenant_id = a.tenant_id
   WHERE a.status = 'active' AND NOT a.carry_forward_at_year_end
   GROUP BY e.tenant_id, e.company_id
)
SELECT coalesce(o.tenant_id::text, 'TOTAL') AS customer,
       count(*) FILTER (WHERE o.last_at IS NOT NULL) AS closes_its_year,
       to_char(max(o.last_at) AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') AS last_closed_on,
       count(*) FILTER (WHERE o.last_at IS NOT NULL AND o.fixed) AS on_a_fixed_date,
       count(*) FILTER (WHERE o.last_at IS NULL) AS never_closed,
       coalesce(sum(h.credits), 0)::bigint AS credits_that_end
  FROM off o
  LEFT JOIN held h ON h.tenant_id = o.tenant_id AND h.company_id = o.company_id
 GROUP BY ROLLUP (o.tenant_id)
 ORDER BY (o.tenant_id IS NULL), o.tenant_id
-- END report
;
ROLLBACK;
