# One Individual Transaction import template, with dated exact duplicates (board 6e53dd5f)

Date: 9 December 2026. Status: built on branch `claude/one-template-import-6e53dd5f`, no migration, not installed. The
approved plan on item 6e53dd5f is the requirement. This record grants no deployment authority.

## Context

Import Excel on Individual Transaction asked for an Input method, One Total for the Month or Day by Day, and offered a
template for each. A file uploaded under the other method was refused whole (`templateMismatch`). The One Total for the
Month template already had an Effective Date per row, but its duplicate check (`dupKey` in `core/payroll-txn-import.ts`)
compared the run, employee, pay item, input method and entered value without the date. That omission was deliberate:
after the January double import, a re-uploaded file with a nudged date had to be caught. As a result, two rows with equal
hours on different dates were refused as duplicates, which blocked day-by-day entry on that template.

## Decisions

1. **One template.** Import Excel offers only the One Total for the Month layout, for both monthly totals and
   day-by-day rows (one row per Effective Date, each saved as its own transaction). The Input method choice is removed.
2. **The layout is read from the file.** The upload no longer carries a method. The background worker reads the
   Monthly Transactions sheet, or a former template's Daily Transactions sheet, and detects the layout from the
   headings (`detectIndividualImportMethod`). It records the detected method on the job and the attempt; the job is
   recorded as monthly until then. A file prepared on the withdrawn Day by Day template is still processed with the Day
   by Day key and rules, including decision aac17dd0 (Day by Day is quantity-only). A file matching neither layout fails
   with `templateMismatch`. No migration is needed: `method` keeps its existing values.
3. **An exact duplicate compares every field the reporter listed.** For monthly-layout rows, `datedKey` is the run
   identity (batch, or company and month when unattached), employee, pay item, Effective Date, Input Type, Quantity and
   Amount. Two refinements keep it no looser than before on the same date:
   - A row with no quantity is an amount entry whether its unit was saved as `amount` or left empty. Both shapes are
     present on staging.
   - A `formula` row's amount is the formula's price of its quantity, so it is not compared, as `dupKey` never compared
     it.
   An unattached row's Pay Cycle differs only when both rows recorded a cycle. Most saved unattached rows recorded none
   (staging, 9 December 2026), so an unknown cycle never lets a row through. Refusals name the earlier file row or the
   saved transaction and its date (`duplicateInFileDated`, `duplicateInRunDated`).
4. **The January safeguard becomes a warning.** A row that matches a SAVED transaction in every field except the
   Effective Date is imported with the non-blocking warning `sameValueOtherDate`, naming the saved date. Rows within one
   file are never compared for this warning: that is ordinary day-by-day entry. Uploading the same file twice is still
   refused, by the dated key and by `source_ref`.
5. **Unchanged.** Rows from the older method-less import keep `dupKey`. The legacy Formula Builder refusal
   (`legacyRows`), the duplicate pass's single ledger read, pricing, confirm re-validation, the import log and Revert
   Import are unchanged.

## Consequences

- A re-uploaded file whose dates were changed is no longer refused. It is flagged before confirmation, and the operator
  decides. The plan made this trade-off explicit, and the reporter approved it.
- Dated rows follow the One Total for the Month rules, so they accept Amount and Formula Builder items with an Input
  Type. The Day by Day restrictions apply only to files on the withdrawn template.

## Verification

`test/one-template-import-6e53dd5f.test.ts` covers the reporter's scenarios through validate and confirm, and through
the background worker:
- the monthly total;
- dated rows with equal hours;
- the same date with a different quantity;
- exact duplicates in the file and against saved rows;
- different employees, months and cycles;
- the same file twice;
- the warning;
- a Day by Day file;
- a wrong layout.

Input Type on a Formula Builder item is covered by `test/individual-txn-import-input-type-7b5b1665.test.ts`.
`test/one-template-import-6e53dd5f.dom.test.tsx` covers the dialog.
