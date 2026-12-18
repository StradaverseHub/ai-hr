# Movement import across companies: one template for every company, each row on its own date's company (board 7117b03e)

Date: 18 December 2026. Status: built on branch `claude/movement-multi-company-7117b03e`, stacked on
`claude/movement-superior-dates-0eb763ed` (board 0eb763ed, whose on-date Direct Superior rule historical cross-company
rows rely on). No migration. Not installed. The approved plan on board item 7117b03e is the requirement; this record
grants no deployment authority.

## Context

One Movement template already served every company the importer may import for (ac6645ec, 0fa3eb53): a row's company
comes from its Employee ID and dates. The download's company picker, however, started with one company ticked, and the
Reference sheet's Company ID table and the Company drop-down listed only the ticked companies, so a file could not
offer the destination of an Entity Transfer. An Entity Transfer keeps the same Employee ID and the same employment;
only the company (and what follows it) changes from its date (b7b22514, the dated assignment company of 3c88d593).

## Decisions

1. **Template.** `movementImportTemplateData` returns `allCompanies` (every permitted company, from the one statement
   that already authorized the pick). The Company drop-down (Lists) and the "Company ID to enter for each company" table
   always list all of them; the per-company detailed values still come from the picked companies only, with a note
   "Detailed values are listed for N of M companies". The screen shows the picker open, renamed "Show detailed values
   (departments, positions…) for these companies", all ticked when there are 10 or fewer companies, otherwise the
   current company. No per-company loop: the detailed values stay the four set-wise reads of `templateCompanyRowsTx`.
2. **Each row on its own date's company.** The check and the save resolve a row's values against the company the
   employee is in on the row's Effective Date (`companyOnDate`, core/employment-company.ts, the dated assignment
   company), not today's employment company; an Entity Transfer row uses its destination. A row dated before an existing
   later Entity Transfer is checked against that period's company. The row needs import rights on that company, as an
   Entity Transfer row needs both.
2a. **History before a later Entity Transfer is refused for now** (coordinator decision, option b, 18 Dec 2026). A row
   that changes the company or position record (company, department, position, business unit, cost centre, location or
   employment type) on a date in an earlier company period than the employee's current company and position record
   (that is, before a later Entity Transfer, recorded as a movement or an untagged change) is refused at the check with
   the save's own reason, `movement_before_current_record` naming that record's date as DD-MMM-YYYY, so the check and
   the save always give the same answer and nothing is written. Hired, history-classified and Update/Delete rows keep
   their own owners, as do a later information correction or mapping (the writers name or place those) and a back-dated
   insert before a later movement in the same company (inserted in date order, with Remarks). Rows that change no
   company or position value (a back-dated salary change, for example) are unaffected. Importing such history by replaying the later movements through the import (as createMovementEvent does
   for a single back-dated movement) is a possible later item; it would replay statutory and payroll history and needs
   its own decision.
3. **Preview.** Each checked row shows "Company on this date" (with 0eb763ed's Direct Superior on this date). Employment
   History already shows each event's company as of its date (r78c) and the Employment tab today's company.
4. **Isolation.** A Company ID outside the importer's access is refused with exactly the unknown-code refusal; nothing
   reveals whether such a company or employee exists. Errors keep the Error Log's row, Employee ID, column and reason.
5. **One employment.** One employee keeps one employment across companies. A separate employment per company is a
   different model and needs its own decision.
