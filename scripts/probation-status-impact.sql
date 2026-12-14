-- Board 7595a9c5 / migrations 8920 (was 8710) and 8950 (Group Join Date cut-over) — READ-ONLY pre-release impact report.
-- Since 8950 (owner, 14 December 2026: "Should not change old data", "Use 1 Jan 2027") the new rule applies only to a
-- Group Join Date (hired_on) on or after 1 January 2027, so an employment that joined earlier is never listed.
-- Lists every live employment whose Employee Status changes when Probation starts to follow the recorded Confirmation
-- Date only. Self-contained (does not need 8710 applied); the old and new rules are both written out below. The only
-- possible change is Active -> Probation: an employment with no recorded confirmation that the old fallbacks (probation
-- end, provisional end) treated as confirmed, or that had no dates at all.
-- No names: employee code, company, type, dates. Run with a read-only transaction, e.g.
--   PGOPTIONS="-c default_transaction_read_only=on" psql "$DATABASE_URL" -X -A -F ',' -f scripts/probation-status-impact.sql
WITH day AS (SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS d),
live AS (
 SELECT e.*, (SELECT a.employment_type FROM assignment a WHERE a.employment_id=e.id AND a.tenant_id=e.tenant_id
   AND a.valid_to IS NULL AND a.superseded_at IS NULL ORDER BY a.valid_from DESC LIMIT 1) AS employment_type
 FROM employment e WHERE e.voided_at IS NULL AND e.import_pending_attempt_id IS NULL),
rated AS (
 SELECT l.*, day.d,
  CASE WHEN l.blacklisted_at IS NOT NULL THEN 'blacklisted'
   WHEN least(l.resignation_date,l.last_working_date,l.terminated_on) IS NOT NULL AND day.d>=least(l.resignation_date,l.last_working_date,l.terminated_on) THEN 'resigned'
   WHEN least(l.resignation_date,l.last_working_date,l.terminated_on) IS NOT NULL THEN 'active_serving_notice'
   WHEN coalesce(l.final_confirmation_date,l.confirmation_date,l.probation_end_date,l.provisional_end_on) IS NOT NULL
    AND day.d<coalesce(l.final_confirmation_date,l.confirmation_date,l.probation_end_date,l.provisional_end_on) THEN 'probation'
   ELSE 'active' END AS old_status,
  CASE WHEN l.blacklisted_at IS NOT NULL THEN 'blacklisted'
   WHEN least(l.resignation_date,l.last_working_date,l.terminated_on) IS NOT NULL AND day.d>=least(l.resignation_date,l.last_working_date,l.terminated_on) THEN 'resigned'
   WHEN least(l.resignation_date,l.last_working_date,l.terminated_on) IS NOT NULL THEN 'active_serving_notice'
   WHEN l.hired_on<DATE '2027-01-01' AND coalesce(l.final_confirmation_date,l.confirmation_date,l.probation_end_date,l.provisional_end_on) IS NOT NULL
    AND day.d<coalesce(l.final_confirmation_date,l.confirmation_date,l.probation_end_date,l.provisional_end_on) THEN 'probation'
   WHEN l.hired_on>=DATE '2027-01-01' AND (coalesce(l.final_confirmation_date,l.confirmation_date) IS NULL
    OR day.d<coalesce(l.final_confirmation_date,l.confirmation_date)) THEN 'probation'
   ELSE 'active' END AS new_status
 FROM live l CROSS JOIN day)
SELECT t.name AS tenant, c.legal_name AS company, r.employee_code, r.employment_type,
 coalesce(r.join_date,r.hired_on) AS joined_on, r.probation_end_date, r.provisional_end_on,
 r.old_status, r.new_status
FROM rated r JOIN company c ON c.id=r.company_id AND c.tenant_id=r.tenant_id JOIN tenant t ON t.id=r.tenant_id
WHERE r.old_status IS DISTINCT FROM r.new_status
ORDER BY t.name, c.legal_name, r.employee_code;
