-- Board e742b5d2 (30 November 2026): EPF Contribution Rounding Method for Manual, Top-up and Semi-Auto EPF.
-- Reserved in docs/MIGRATION-ALLOCATION.md (journal index 11090, when 1795495007690).
--
-- company_statutory_my.epf_rate_rounding is the company's choice of how an ENTERED EPF percentage is rounded:
--   'table'        Round by Table: the wage goes up to its RM20 / RM100 (RM1 above RM20,000) step, the rate is
--                  applied, and the contribution goes up to the next RM1;
--   'next_ringgit' Round to Next Ringgit: the rate is applied to the actual wage and the contribution goes up
--                  to the next RM1.
-- NULL means Round by Table, so every existing company and every new company starts on Round by Table with no
-- backfill. The payroll kernel reads it once per batch (core/payroll.ts) and the MY pack applies it only to
-- Manual (by percentage), Top-up (existing percentage election), Semi-Auto (employee rate only) and unconverted
-- legacy voluntary_excess elections (localization/my/payroll.ts). Auto (statutory) never reads it.
--
-- Nullable with no default because the table is populated (docs/SCALE-AND-RELEASE-RULES.md rule 10): every
-- existing row reads NULL. Writers of company_statutory_my, reviewed before the CHECK: setCompanyStatutoryMY and
-- initializeCompanyStatutoryMY (localization/my/company-statutory.ts) are the only application writers, and neither
-- writes this column before this migration; 7550 and 7590 only read the table. Existing rows satisfy the CHECK
-- (NULL), so validating it on install only reads the table.
--
-- Covered by the table's existing row security (0016: tenant read; WITH CHECK app.is_admin_for(company_id)) and
-- grants (0015: ai_hr_app SELECT, INSERT, UPDATE, DELETE). No new table, policy, grant, function or row change.
-- Rollback (before any value is written): ALTER TABLE public.company_statutory_my DROP COLUMN epf_rate_rounding;
ALTER TABLE public.company_statutory_my ADD COLUMN epf_rate_rounding text;
--> statement-breakpoint
ALTER TABLE public.company_statutory_my ADD CONSTRAINT company_statutory_my_epf_rate_rounding_ck
 CHECK (epf_rate_rounding IS NULL OR epf_rate_rounding IN ('table', 'next_ringgit'));
