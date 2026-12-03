-- 5bca6164 (Fixed Transaction proration by its own Start Date and End Date) - release step 7, READ ONLY.
--
-- Counts, for ONE tenant, the live Fixed Transactions on pay items with Prorates on (the row's own override, else the
-- pay item's tick) whose window now prorates a month that no CLOSED payroll has paid for that employee:
--   starts_inside  the Start Date is after the hire date and not on the 1st (with a salary cut-off: any day after hire);
--   ends_inside    the End Date is before the employment end date (the earlier of termination and Resignation Date,
--                  else the Last Working Day; decision 7da649d3) and not on the last day of its month (with a salary
--                  cut-off: any day before the employment end).
-- With a salary cut-off (company cut_off_day, or an active assigned/default policy with cutOff.mode='custom') the month
-- after the start or end month is listed as well, because that month's window can own those days. This over-counts a
-- little for cut-off employees on purpose; nothing here is a payment figure.
--
-- Two sections in one result:
--   rows                 per company and pay month: fixed transactions and employees that follow the new rule from the
--                        next calculation (months not yet run are included: they simply calculate the new way);
--   open_processed_run   each PROCESSED or PROCESSING run of those months holding a payslip of one of those employees:
--                        these are the runs to flag Reprocess Required at release
--                        (scripts/mark-fixed-transaction-proration-5bca6164.ts).
--
-- Bounded: one set-based statement scoped to the tenant, grouped output, LIMIT 2000. Writes nothing (READ ONLY
-- transaction, rolled back). Names no person.
--
-- Usage (owner connection):
--   psql "$MIGRATION_DATABASE_URL" -v tenant=<tenant uuid> -f scripts/count-fixed-transaction-proration-5bca6164.sql
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '120s';
SELECT set_config('app.tenant_id', :'tenant', true) AS tenant;

-- BEGIN candidate CTEs (scripts/mark-fixed-transaction-proration-5bca6164.ts reads this block verbatim)
WITH emp AS (
  SELECT e.id, e.company_id, e.hired_on,
         coalesce(least(e.terminated_on, e.resignation_date), e.last_working_date) AS ends_on,
         (cpc.cut_off_day IS NOT NULL OR coalesce(pol.config->'cutOff'->>'mode', '') = 'custom') AS cut_off
    FROM employment e
    LEFT JOIN company_payroll_config cpc ON cpc.company_id = e.company_id AND cpc.tenant_id = e.tenant_id
    LEFT JOIN payroll_policy pol ON pol.id = coalesce(e.payroll_policy_id, cpc.default_payroll_policy_id)
                                AND pol.tenant_id = e.tenant_id AND pol.status = 'active'
   WHERE e.tenant_id = :'tenant'::uuid
),
candidate AS (
  SELECT q.id, q.employment_id, emp.company_id, emp.cut_off, q.valid_from, q.valid_to,
         (q.valid_from > emp.hired_on AND (emp.cut_off OR extract(day FROM q.valid_from) <> 1)) AS starts_inside,
         (q.valid_to IS NOT NULL AND (emp.ends_on IS NULL OR q.valid_to < emp.ends_on)
           AND (emp.cut_off OR q.valid_to <> (date_trunc('month', q.valid_to) + interval '1 month - 1 day')::date)) AS ends_inside
    FROM employment_pay_component q
    JOIN emp ON emp.id = q.employment_id
    JOIN pay_component pc ON pc.id = q.component_id AND pc.tenant_id = q.tenant_id
   WHERE q.tenant_id = :'tenant'::uuid
     AND q.superseded_at IS NULL
     AND coalesce(q.prorate_override, pc.prorates)
),
affected AS (
  SELECT DISTINCT c.id, c.employment_id, c.company_id, c.starts_inside, c.ends_inside, c.cut_off, m.pay_period
    FROM candidate c
   CROSS JOIN LATERAL (VALUES
      (CASE WHEN c.starts_inside THEN to_char(c.valid_from, 'YYYY-MM') END),
      (CASE WHEN c.starts_inside AND c.cut_off THEN to_char(c.valid_from + interval '1 month', 'YYYY-MM') END),
      (CASE WHEN c.ends_inside THEN to_char(c.valid_to, 'YYYY-MM') END),
      (CASE WHEN c.ends_inside AND c.cut_off THEN to_char(c.valid_to + interval '1 month', 'YYYY-MM') END)
   ) AS m(pay_period)
   WHERE m.pay_period IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM payslip s
         JOIN payroll_batch b ON b.id = s.batch_id AND b.tenant_id = s.tenant_id
        WHERE s.tenant_id = :'tenant'::uuid AND s.employment_id = c.employment_id
          AND b.status = 'closed' AND b.pay_period = m.pay_period)
),
-- END candidate CTEs
summary AS (
  SELECT 'rows'::text AS section, a.company_id, a.pay_period, NULL::uuid AS batch_id, NULL::text AS run_status,
         count(DISTINCT a.id) AS fixed_transactions, count(DISTINCT a.employment_id) AS employees,
         count(DISTINCT a.id) FILTER (WHERE a.starts_inside) AS starts_inside,
         count(DISTINCT a.id) FILTER (WHERE a.ends_inside) AS ends_inside,
         count(DISTINCT a.id) FILTER (WHERE a.cut_off) AS on_salary_cut_off
    FROM affected a
   GROUP BY a.company_id, a.pay_period
),
runs AS (
  SELECT 'open_processed_run'::text AS section, b.company_id, b.pay_period, b.id AS batch_id, b.status::text AS run_status,
         count(DISTINCT a.id) AS fixed_transactions, count(DISTINCT a.employment_id) AS employees,
         count(DISTINCT a.id) FILTER (WHERE a.starts_inside) AS starts_inside,
         count(DISTINCT a.id) FILTER (WHERE a.ends_inside) AS ends_inside,
         count(DISTINCT a.id) FILTER (WHERE a.cut_off) AS on_salary_cut_off
    FROM affected a
    JOIN payslip s ON s.tenant_id = :'tenant'::uuid AND s.employment_id = a.employment_id
    JOIN payroll_batch b ON b.id = s.batch_id AND b.tenant_id = s.tenant_id
                        AND b.pay_period = a.pay_period AND b.status IN ('processed', 'processing')
   GROUP BY b.company_id, b.pay_period, b.id, b.status
)
SELECT * FROM (SELECT * FROM summary UNION ALL SELECT * FROM runs) out
 ORDER BY section DESC, pay_period, company_id, batch_id NULLS FIRST
 LIMIT 2000;

ROLLBACK;
