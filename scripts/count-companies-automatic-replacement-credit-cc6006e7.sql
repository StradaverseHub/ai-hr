-- cc6006e7 (Replacement Credit Configuration, stage 1) - a count to read BEFORE the release, READ ONLY.
--
-- "Give a Replacement Credit automatically on approval" has no switch on the new page. The stored value stays and keeps
-- working: a company that has it on goes on banking credits when an attendance correction is approved. After the release
-- nobody can switch it on or off on a screen, so the owner decides with these numbers whether the release may go.
--
--   on_in_use       companies that have it on AND use Replacement Credit: credits are given automatically there today
--   on_not_in_use   companies that have it on but do not use Replacement Credit: nothing is given; it would start again if HR
--                   presses "Start using Replacement Credit"
--   module_off      of the two above, companies whose customer has the Replacement Credit module off: nothing is given there
--   credits_90_days / last_credit_on   automatic credits given in the last 90 days, and the day of the last one ever, by
--                   the companies counted here. on_in_use above 0 with no credit means switched on and never used.
--
-- One row per customer that has at least one such company, then a total. NO ROW FOR A CUSTOMER means none of its companies has
-- it on. Counts and a customer id only: no company name, no employee, no pay.
--
-- Usage (owner connection, all customers; NOT run by the migration, the release or any job):
--   psql "$MIGRATION_DATABASE_URL" -f scripts/count-companies-automatic-replacement-credit-cc6006e7.sql
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '60s';

-- BEGIN report (test/replacement-credit-settings-cc6006e7.test.ts runs this block verbatim)
WITH switched_on AS (
  SELECT p.tenant_id, p.company_id, p.enabled,
         EXISTS (SELECT 1 FROM public.tenant_module m
                  WHERE m.tenant_id = p.tenant_id AND m.module_code = 'toil' AND m.status IN ('active', 'trial')
                    AND (m.company_id IS NULL OR m.company_id = p.company_id)
                    AND (m.expires_at IS NULL OR m.expires_at > now())) AS module_on
    FROM public.toil_policy p
   WHERE p.auto_accrue_on_approval
), given AS (
  SELECT e.tenant_id, e.company_id, count(*) FILTER (WHERE a.created_at >= now() - interval '90 days') AS recent, max(a.created_at) AS last_at
    FROM public.toil_accrual a
    JOIN public.employment e ON e.id = a.employment_id AND e.tenant_id = a.tenant_id
   WHERE a.source = 'auto_approval'
   GROUP BY e.tenant_id, e.company_id
)
SELECT coalesce(s.tenant_id::text, 'TOTAL') AS customer,
       count(*) FILTER (WHERE s.enabled) AS on_in_use,
       count(*) FILTER (WHERE NOT s.enabled) AS on_not_in_use,
       count(*) FILTER (WHERE NOT s.module_on) AS module_off,
       coalesce(sum(g.recent), 0)::bigint AS credits_90_days,
       to_char(max(g.last_at) AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') AS last_credit_on
  FROM switched_on s
  LEFT JOIN given g ON g.tenant_id = s.tenant_id AND g.company_id = s.company_id
 GROUP BY ROLLUP (s.tenant_id)
 ORDER BY (s.tenant_id IS NULL), s.tenant_id
-- END report
;
ROLLBACK;
