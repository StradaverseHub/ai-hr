-- 84c6bd0d (PCB Step 4 zakat sign, ADR-0014 amendment 4 Dec 2026) - READ ONLY report of payslips that may be over-deducted.
--
-- Before the fix, additional-remuneration MTD was CS − MTD(B) + Z instead of CS − [MTD(B) + Z], so any payslip whose recorded
-- working had additional remuneration (trace.Yt > 0) AND zakat paid earlier in the year (trace.Z > 0) deducted too much: up to
-- 2 × Z on the additional leg. This lists those payslips for ONE tenant from the working each payslip recorded when it was
-- processed. Nothing is recalculated in the database and nothing is written.
--
-- Columns:
--   recorded_additional   the additional-remuneration MTD the payslip's working computed (trace.mtdAdditionalCalc);
--   corrected_additional  CS − [MTD(B) + Z] from the same recorded figures (totalTaxYear, totalMtdYear, Z), floored at 0,
--                         rounded up to 5 sen;
--   over_deducted         recorded_additional − corrected_additional. An ESTIMATE for HR to review: it uses the recorded
--                         MTD(B), so it leaves out the few sen the round-once change also moves, and an additional run's working
--                         describes the whole month (cumulative_month = true), so read it once per employee and month.
--   run_status            processed runs can still be reprocessed; closed runs were paid as shown.
-- Payslips written after the fix carry trace.roundingVersion = 2 and are excluded.
--
-- Bounded: one set-based statement scoped to the tenant, LIMIT 5000. Writes nothing (READ ONLY transaction, rolled back).
-- Identifies employees by employee code only.
--
-- Usage (owner connection; a production read needs the owner's explicit permission):
--   psql "$MIGRATION_DATABASE_URL" -v tenant=<tenant uuid> -f scripts/pcb-step4-affected.sql
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '120s';
SELECT set_config('app.tenant_id', :'tenant', true) AS tenant;

WITH slip AS (
  SELECT p.id AS payslip_id, p.employment_id, b.company_id, b.pay_period, b.run_type, b.status AS run_status,
         p.statutory->'pcbMeta' AS meta,
         p.statutory->'pcbMeta'->'trace' AS t
    FROM payslip p
    JOIN payroll_batch b ON b.id = p.batch_id AND b.tenant_id = p.tenant_id
   WHERE p.tenant_id = :'tenant'::uuid
     AND jsonb_typeof(p.statutory->'pcbMeta'->'trace') = 'object'
     AND (p.statutory->'pcbMeta'->'trace'->>'roundingVersion') IS NULL
     AND coalesce((p.statutory->'pcbMeta'->'trace'->>'Yt')::numeric, 0) > 0
     AND coalesce((p.statutory->'pcbMeta'->'trace'->>'Z')::numeric, 0) > 0
     AND (p.statutory->'pcbMeta'->'trace'->>'totalTaxYear') IS NOT NULL
     AND (p.statutory->'pcbMeta'->'trace'->>'totalMtdYear') IS NOT NULL
),
worked AS (
  SELECT s.*,
         (s.t->>'mtdAdditionalCalc')::numeric AS recorded_additional,
         round(ceil(greatest(0, (s.t->>'totalTaxYear')::numeric - ((s.t->>'totalMtdYear')::numeric + (s.t->>'Z')::numeric)) * 20) / 20, 2)
           AS corrected_additional
    FROM slip s
)
SELECT c.legal_name AS company, w.pay_period, w.run_type, w.run_status, e.employee_code,
       (w.t->>'Z')::numeric AS zakat_paid_earlier, (w.t->>'Yt')::numeric AS additional_remuneration,
       w.recorded_additional, w.corrected_additional,
       round(w.recorded_additional - w.corrected_additional, 2) AS over_deducted,
       (w.meta ? 'delta') AS cumulative_month,
       w.payslip_id
  FROM worked w
  JOIN employment e ON e.id = w.employment_id
  JOIN company c ON c.id = w.company_id
 WHERE w.recorded_additional - w.corrected_additional > 0
 ORDER BY c.legal_name, w.pay_period, e.employee_code, w.payslip_id
 LIMIT 5000;

ROLLBACK;
