# Organisation report: one text-only BIFF8 sheet from the listing's own rows (board c8fceddc)

Date: 16 December 2026

Status: **Built for review** on branch `claude/org-report-c8fceddc` from the reporter-approved plan revision 3. Not
merged, installed or accepted.

## Context

The reporter asked for an Organisation report on the Organization screen: tick the company fields to include, preview
them, and download an Excel `.xls` that follows the screen's applied search, Status and Statutory filters across all
pages. Revision 3 of the plan puts General, Bank Account and Statutory fields on ONE sheet so every row names its
company. The fields include bank account and statutory employer numbers.

The repository's existing `.xls` writer, `toXlsxReport` in `lib/report-export.ts`, writes HTML-flavoured SpreadsheetML
under an `.xls` name. Excel warns that the content and extension do not match, and it types a digit-only string as a
number, which drops leading zeros and turns long account numbers into exponent form. That writer is used by other
screens and was not changed.

## Decision

1. **The report is the listing.** The search, Status filter, sort, Statutory filter, display groups and display order
   that `app/admin/organization/page.tsx` applied inline moved unchanged into the pure
   `app/admin/organization/listing-rows.ts` (re-exported by `company-rows.tsx`). The page and the report's route both
   call it over the same three scoped reads (`companyRegistrationOverview`, `companyTree`, `companyDisplayGroups`), so
   the report contains exactly the companies the screen lists, in its order, and nothing it would not.
2. **Permission is the company Edit pages' own.** `GET`/`POST /admin/organization/report` require an HR Admin or Super
   Admin session (`isAdmin`, the `scopedAdmin` gate), and the company set is the one `listCompanies(…, { adminOnly:
   true })` returns, which is what the Edit page refuses an out-of-scope id with. No new permission was introduced.
   The `POST` that writes the audit record is refused unless it is a same-origin browser request.
3. **A closed field catalogue.** `lib/organization-report.ts` lists the 22 General, 16 Bank Account and 5 Statutory
   fields. An unknown key refuses the whole request (400) instead of being dropped. Default payroll cycle is offered and
   accepted only while Payroll is enabled, the same rule that hides it on the Edit page. Statutory fields pivot into
   one column per body in `STATUTORY_AUTHORITIES` order, only where they apply: Filing number for EPF, SOCSO and LHDN;
   the HRDF contribution rate for HRD Corp.
4. **One row builder for preview and file.** The preview is the first 100 rows of the same generator that writes the
   file. A Malaysian company with several bank accounts gets one row per account (primary first) once any Bank Account
   field is ticked, repeating its other cells. A company with no account keeps one row. Bank Account and Statutory
   cells are filled only for Malaysian companies, because only they have those tabs.
5. **Genuine BIFF8, every cell text.** `lib/report-xls.ts` writes the sheet with the installed SheetJS
   (`bookType: 'biff8'`, shared string table). Every cell is a string cell, never a number or formula. An empty value
   writes no cell. Column widths are written. SheetJS Community Edition does not write freeze panes or autofilter to
   BIFF8, so neither is promised. The 65,536-row sheet limit is enforced before building: above 65,535 data rows the
   download is refused with 413 and a localized message, which the preview shows first. The closed catalogue stays
   under the 256-column limit, and the column builder asserts that.
6. **Fixed read cost.** The detail reads are one set-based statement per ticked concern: bank profiles, statutory
   payment rows through `packs/payroll/service`, the MY filing identity through the pack registry, and State captions.
   They run only when a ticked column needs them and are narrowed in memory to the listed companies. No reader runs
   per company. The route is registered in `test/read-cost-ratchets/read-budget-registry.json` and measured with
   `observeStatements`.
7. **Audit keys and counts, never values.** Each download appends `organization.report.exported` (aggregate
   `organization-report`, the tenant id) with the actor, the field keys, the company, row and column counts, and the
   filters reduced to closed values plus whether a search was applied. The search text and cell values are not
   recorded. `lib/audit-format.ts` is AI-covered source, so this aggregate is not mapped to an Audit Trail area. Like
   the Org Chart export it lists under Other.

## Consequences

- The listing page's behaviour is unchanged. Its Statutory filter and order are now shared code instead of inline
  code.
- A future field on the company screens is not exported until it is added to the closed catalogue and its label to
  all six locales.
- The report's i18n keys live in `messages/*.json`, which is covered by the AI provider-data source manifest. The
  release coordinator regenerates the manifests and re-binds approvals under rule 19 of
  `docs/SCALE-AND-RELEASE-RULES.md`.
