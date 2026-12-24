-- cc6006e7 (Replacement Credit, protection fix) - a list for HR to review, READ ONLY.
--
-- Until migration 10550 the overtime-law check read the salary as the person granting the credit. A line manager cannot
-- read a salary, and a salary that could not be read counted as "above the ceiling". This lists, for ONE tenant, the
-- Replacement Credits still standing that were recorded as "not protected" although the salary in force on the day of the
-- grant was at or below the First Schedule ceiling, or no salary was on record.
--
-- NOTHING IS CORRECTED, HERE OR BY THE FIX. HR decides each case: whether the employee agreed, and whether an unused credit
-- should be paid. A credit listed here with expiry_action 'lapse' is the one that could lose the employee money.
--
--   finding        protected   salary at or below the ceiling: the company setting and the agreement were not checked
--                  no_salary   no salary was in force that day, so nobody could tell
--   granted_by_hr  the person who granted it holds an HR administrator role TODAY (their role on the day is not recorded).
--                  "f" is an ordinary manager or approver, which is the fault this fix closes.
--
-- The ceiling is the one in force on the worked date: the newest overtime override, else the newest full ruleset or signed
-- pack, else the built-in figure. A credit whose salary was corrected after the grant can appear although the grant was
-- right on the day. Credits older than the audit event have no recorded answer and are not listed.
--
-- Bounded: one statement for one tenant, LIMIT 5000. Shows an employee ID, never a name and never an amount of pay.
--
-- Usage (owner connection; NOT run by the migration, the release or any job):
--   psql "$MIGRATION_DATABASE_URL" -v tenant=<tenant uuid> -f scripts/list-credits-without-overtime-check-cc6006e7.sql
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '120s';
SELECT set_config('app.tenant_id', :'tenant', true) AS tenant;

-- BEGIN report (test/first-schedule-standing.test.ts runs this block verbatim)
WITH granted AS (
  SELECT a.id, a.employment_id, a.worked_date, a.days_credited, a.days_taken, a.status, a.expiry_action, a.expires_on, a.source,
         d.actor_id, (d.occurred_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS granted_on
    FROM public.domain_event d
    JOIN public.toil_accrual a ON a.id = d.aggregate_id AND a.tenant_id = d.tenant_id
   WHERE d.tenant_id = :'tenant'::uuid
     AND d.aggregate_type = 'toil-accrual' AND d.event_type = 'toil.accrued'
     AND d.payload->>'eligible' = 'false'
     AND a.status <> 'reversed'
)
SELECT c.legal_name AS company, e.employee_code, g.worked_date, g.granted_on, g.source,
       CASE WHEN pay.wages IS NULL THEN 'no_salary' ELSE 'protected' END AS finding,
       EXISTS (SELECT 1 FROM public.role_assignment r WHERE r.app_user_id = g.actor_id AND r.tenant_id = e.tenant_id
                  AND r.role IN ('hr_admin', 'super_admin')) AS granted_by_hr,
       g.days_credited, g.days_taken, g.status, g.expiry_action, g.expires_on, g.id AS credit_id
  FROM granted g
  JOIN public.employment e ON e.id = g.employment_id
  JOIN public.company c ON c.id = e.company_id
  LEFT JOIN LATERAL (
    SELECT k.basic_salary + coalesce(k.monthly_allowance, 0) AS wages
      FROM public.compensation k
     WHERE k.employment_id = g.employment_id AND k.tenant_id = e.tenant_id AND k.superseded_at IS NULL
       AND k.valid_from <= g.granted_on AND (k.valid_to IS NULL OR k.valid_to > g.granted_on)
     ORDER BY k.valid_from DESC, k.recorded_at DESC, k.id LIMIT 1
  ) pay ON true
  CROSS JOIN LATERAL (
    SELECT coalesce(
      (SELECT (o.data->>'wageCeiling')::numeric FROM public.statutory_component_override o
        WHERE o.tenant_id = e.tenant_id AND o.country = 'MY' AND o.body = 'ot' AND o.archived_at IS NULL AND o.effective_from <= g.worked_date
        ORDER BY o.effective_from DESC, o.created_at DESC LIMIT 1),
      (SELECT f.ceiling FROM (
         SELECT (r.data->'ot'->>'wageCeiling')::numeric AS ceiling, r.effective_from, r.created_at AS issued_at, 1 AS rank
           FROM public.statutory_ruleset r
          WHERE r.tenant_id = e.tenant_id AND r.country = 'MY' AND r.archived_at IS NULL AND r.effective_from <= g.worked_date
         UNION ALL
         SELECT (s.data->'ot'->>'wageCeiling')::numeric, s.effective_from, s.issued_at, 0
           FROM public.statutory_pack s WHERE s.country = 'MY' AND s.effective_from <= g.worked_date
       ) f ORDER BY f.effective_from DESC, f.issued_at DESC, f.rank DESC LIMIT 1),
      4000) AS amount
  ) ceiling
 WHERE pay.wages IS NULL OR pay.wages <= ceiling.amount
 ORDER BY company, e.employee_code, g.worked_date, g.id
 LIMIT 5000
-- END report
;
ROLLBACK;
