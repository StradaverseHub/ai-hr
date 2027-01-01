# Individual transaction entry calculation

Status: implemented for approved feedback 71ece96c, pending verification and release.

The individual ledger owns the final transaction amount. Its nullable calculation_method
records explicit entry intent without reinterpreting any historical row.

| Method | Entry | Payroll consumption |
| --- | --- | --- |
| NULL | Existing writer and historical raw input | Preserve the pre-existing catalogue-formula path |
| amount | Entered positive Amount, no quantity | Use saved final amount; bypass formula, catalogue rounding and further proration |
| formula | Positive Qty, Hours, Days or Units | Recompute on save with the linked saved formula; use saved final amount in payroll |

The ledger's existing company, employment, writable-run, period, cycle and permission
checks remain authoritative. The canonical bulk/create-edit transaction revalidates the
method, locks the catalogue and prices each employee's input in that transaction.
The read-only screen preview uses the same pricing owner. A browser-provided calculated
amount is never calculation evidence.

The real selected run/cycle bounds formula sources. Without an explicit cycle, resolve
only the unique configured regular cycle; ambiguous or unavailable context fails closed.
The work date remains on the ledger; the processing month bounds payroll source dates.
Formula evaluation, source permission and exact-money arithmetic remain owned by the
existing saved-formula runtime. Saving a formula requires its existing structural and
dependency validation; optional employee simulation is not an activation requirement.

Final amounts are not formula inputs on a later payroll run. Both payroll generation and
saved-formula simulation read this same method field. The formula identity and immutable
revision reference are retained in the existing reference-only ledger audit event; private
formula values and explanations are not copied into that event.

Old import, fixed-transaction and module writers omit the method and retain existing
behavior. No backfill updates old ledger rows or historical payslips. Existing ledger
rows acquire explicit intent only through an intentional entry edit. Covered by
individual-txn-formula-method.test.ts, actual workspace DOM interactions and the
existing saved-formula and payroll regression suites.

## Amendment 792053e5 — open runs re-price formula-priced rows (11 November 2026)

Approved feedback 792053e5: correcting a Pay Item formula marked the processed run, but reprocessing paid the
amount stored when the row was keyed or imported, so the correction never reached the payslip. The stored final
amount stays the ledger's figure, and it is now re-priced on an OPEN run.

- Each writer stores a pricing marker beside the amount (draft migration 9730): `saved_formula` with the formula
  revision for `calculation_method = 'formula'`, or `pay_item_rule` with the rule's sha256 for a legacy row
  (method NULL) whose Pay Item rule (per hour, per day, Calculated by Formula) produced exactly that amount from the
  row's own inputs. Typed Amounts, Amount-method rows and rows of unknown origin carry no marker and are never re-priced.
- Processing (the whole-run job, its chunks, or synchronous generation) and selective reprocess call
  `repriceIndividualLedgerTx` (packs/payroll/individual-calculation.ts) for the employments being generated, under
  the run's catalogue and company/month keys and before any reader sees the ledger. It reuses the entry pricing
  owners (`deriveIndividualTxnAmountTx`, `priceIndividualTxnInputTx`), writes only when the amount or reference
  changed, and appends a reference-only `payroll.individual-txn.repriced` event per changed row.
- A formula that cannot price a row raises `PayItemFormulaRepriceError`: a reprocess records a Configuration
  incomplete outcome (`PAY_ITEM_FORMULA_FAILED`, Pay Item, dates, reason), keeps the previous result and the
  recalculation mark, so the run cannot close; a whole-run job fails with the named message.
- Closed runs are never generated, so their rows, payslips and events stay exactly as they were.
- Existing rows acquire a marker only through the separate report-first script
  `scripts/mark-individual-txn-pricing-792053e5.ts` (open months, rule unchanged since the row was written, input
  present); the rest are listed for HR review. Covered by payroll-reprocess-formula-792053e5.test.ts and
  792053e5-reprocess-formula-presentation.test.ts.

## Amendment — one owner for `{#Input}`; a Pay Item linked to the Formula Builder (12 November 2026)

Production case NORMAL OT (ONOR): a row keyed as 9.00 hours and priced by the item's inline formula (method NULL,
marker `pay_item_rule`) was processed after the item was linked to a saved Formula Builder formula ending
`* {#Input}`. Payroll built `{#Input}` from the stored amount, so it paid amount × factor, while entry prices a
Formula Builder item from the keyed quantity; reprocess refused the row as "no longer calculates".

- `lib/pay-formula-input.ts` is the single owner of a row's own `{#Input}`, used by entry pricing, re-pricing,
  payroll generation and saved-formula simulation (the formula tester's employee snapshot). The input is the keyed
  Qty, Hours, Days or Units when the amount is a final figure a pricing owner worked out from it (method `formula`,
  or marker `pay_item_rule`); otherwise the saved amount (Amount method, recurring and batch Pay Items, and unmarked
  method-NULL rows, which stay historical raw input). A quantity-input row without a positive quantity in a
  quantity unit has no input and is refused, never priced from its amount.
- `{#PayItemInput}("CODE")` of another item keeps its documented saved monetary amount; it is not the same defect.
- An open run's process or reprocess re-prices a `pay_item_rule` row whose Pay Item now links a Formula Builder
  formula through `priceIndividualTxnInputTx` (method `formula`), and records entry's marker in the same statement:
  method `formula`, `saved_formula`, the formula revision. The reference-only `payroll.individual-txn.repriced`
  event says `reason: 'formula-builder-linked'` with the previous source. Formula failure, a non-positive result and
  a missing quantity still refuse (`PayItemFormulaRepriceError`); there is no fallback to the old amount.
- No saved row or payslip is changed by migration or script. `scripts/report-formula-keyed-input-impact.ts` is a
  read-only report (READ ONLY transactions, named HR administrator, employee code only) of the open-month rows the
  next process or reprocess will move. Covered by payroll-formula-keyed-input.test.ts and pay-formula-input.test.ts.

## Amendment — a Pay Item the employee does not have in this run counts as 0 (13 November 2026)

Production case NORMAL_OT (ONOR), read-only report of 12 November: 145 October transactions at two companies
refused at re-price with "Payroll source PayItemInput is unavailable or not permitted", because the formula adds
`{#PayItemInput}("A0128")` and other allowances that those employees do not have in the run. Owner decision: "A Pay
Item the employee simply doesn't have in this run counts as 0."

- `core/pay-formula-runtime.ts` (`fromMap`) is the one reader of `{#PayItemInput}`, `{#PayItem}`,
  `{#PayItemNoProrate}` and Accumulation members, for entry pricing, payroll processing, re-price/reprocess and the
  formula tester. Checks run in order, each refusing before any 0: an unknown, ambiguous or archived code; a denied
  source permission; a value in the run is used as before; a code the employee HAS in the run whose value cannot be
  determined (an input that is not known, or a calculated value not yet resolved) still refuses; only a code with
  no row at all in the run counts as 0.
- Each zero-counted read is recorded (`missingItems`: source, code, Accumulation group) on the payroll evaluation
  evidence and on the test receipt (its `tested` event), and shown as "Pay Item input (A0128): not in this run,
  counted as 0" after the formula's explanations. "What this formula does" ends with a line naming the Pay Items
  this rule applies to, and dividing by one of them is a "may be 0" check.
- `{#AnotherPayItems}` is unchanged: it reads a saved earlier result, which may be an imported payslip whose lines
  were never a complete Pay Item set, so a missing line there is not evidence of 0.
- No formula that calculated before calculates differently: the rule only replaces a refusal. The source fingerprint
  and evaluation payload change only when an item was counted as 0, and `PAY_FORMULA_PROVIDER_VERSION` is unchanged,
  so saved revisions, passed tests and active formulas need no re-save or re-test. Covered by
  pay-formula-missing-item-zero.test.ts.

## Amendment 7b5b1665 — One Total for the Month writes the row's Input Type (24 November 2026)

Production case NORMAL OT (ONOR): an Amount of 105.40 imported through One Total for the Month was stored without a
method, so payroll fed it to the Formula Builder formula as `{#Input}` and paid MYR 2,468.79. The import now writes
the method for formula Pay Items, as Add new transaction does (aac17dd0); other writers are unchanged.

- Monthly rows on a `formula` or `formula_builder` Pay Item: Input Type `amount` writes method `amount` (positive
  Amount, no Quantity; formula bypassed). Qty, Hours, Days or Units on a Formula Builder item writes method
  `formula`, priced by `priceIndividualTxnInputTx` against the row's run and cycle in preview, at confirmation
  (`previewChanged` when it differs) and by the writer. An inline formula item with its own Hours/Days unit keeps the
  method-NULL `pay_item_rule` path. Both cells filled, an Input Type the item refuses, a blank Input Type on a Formula
  Builder item, or a missing quantity is refused by row and Pay Item; nothing is converted.
- Duplicate checks compare method plus entered value (quantity for `formula`, amount otherwise). A method-NULL
  Formula Builder row of the same run, employee, item and value refuses the new row until HR corrects it (no double
  pay). The method is part of the confirmation binding and the reversal receipt.
- Day by Day is unchanged (owner, 24 November 2026: aac17dd0 kept): quantity-only, Formula Builder items refused; an
  Amount row's refusal now points to One Total for the Month.
- No backfill. `scripts/report-formula-builder-amount-imports-7b5b1665.ts` is a read-only report of open-month imported
  method-NULL Formula Builder lines with unit `amount` or blank, showing what each pays now and as an Amount, for HR to
  correct with Edit. Covered by individual-txn-import-input-type-7b5b1665.test.ts and
  individual-import-log-input-type-7b5b1665.dom.test.tsx.

## Amendment 7fbcc1e0 — a per-day Pay Item priced at the employee's own daily rate (15 December 2026)

Board 7fbcc1e0 (approved plan, revision 1): HR keys only the days for a daily-rate employee on Individual Transaction,
and the amount is that employee's own daily rate × the days. Before this, a `per_day` rule carried one fixed `rate` for
everyone, and no rule read `compensation.rate_amount`. No migration: the rule is jsonb and no CHECK constraint or JSON
schema constrains its keys.

- **Rate source.** A `per_day` rule gains an optional `rateSource`: `fixed` (the default, and how every existing rule
  reads, since an absent key is `fixed`) or `employee_daily_rate`, which carries no `rate` (a stray one is `BAD_KIND`).
  A fixed rule is saved exactly as before, without the key. `PRORATION_CONFLICT` is unchanged. `payRuleDerivesAmount`,
  `payRuleInputUnit` (`days`) and `payRuleAllowsDayByDay` answer the same for both sources.
- **Who owns the rate.** `employeeDailyRateFactsTx` (core/pay-components.ts) reads `pay_mode` and `rate_amount` from the
  compensation row in force on a date (not superseded, `valid_from <= d < valid_to`, the ADR-0078 selection), for any
  number of (employment, date) pairs in one statement. `deriveIndividualTxnAmountTx` prices the rule as rate × days
  through `resolvePayRule`, rounded once by the Pay Item's own Rounding (80728604, `lib/pay-item-rounding.ts`). Preview, save, the day-by-day grid, both import passes and
  open-run re-pricing all go through it, and callers pricing many rows pass one preloaded map rather than reading per
  row. The screen does no arithmetic.
- **Which date's rate (decided 15 December 2026).** The rate is the one in force on the row's own Effective Date. If the
  row has no Effective Date, the rate is the one in force on the last day of the Payroll Month. This is the same rule
  for One total and Day by day, for the preview, the save, both import passes and open-run re-pricing. The coordinator
  accepted it in place of the plan's "period end for One total" because the ledger stores no entry style and re-pricing
  (792053e5) sees only `txn_date`, so one date rule is what keeps all of them in agreement. The two rules differ only
  when One total is keyed with an Effective Date before a mid-month rate change.
- **Refusals.** `EmployeeDailyRateUnavailableError` names the employee and the date: `not_daily` when the compensation in
  force is not `daily` (monthly or hourly), `no_rate` when there is no compensation row, or its rate is missing or 0.
  The entry is refused before anything is saved (`dailyRateNotDaily` / `dailyRateMissing` on screen and in the import).
  A correction of the rate before the payroll is closed re-prices open-run rows on the next process, as for other
  `pay_item_rule` rows; a re-price that is refused fails that row with `formula_failed`.
- **One-off only, refused when assigned.** The automatic daily basic (`payrollRateBasic(rate, eligibleWorkingDays(...))`)
  is unchanged, and the keyed days are paid in addition to it. So that those days cannot be paid twice through a
  recurring item, every writer that creates or changes a recurring assignment refuses an `employee_daily_rate` item
  with `EmployeeDailyRateRecurringError` (core/pay-rule.ts), naming the Pay Item, before anything is written:
  - the one writer of `employment_pay_component` rows (`writeEmploymentPayComponent`: set, add, edit/re-version, the
    Fixed Transaction screen and import, hire drafts, movements and the personnel screen all arrive there);
  - an end-date change that lengthens such a row (`endEmploymentPayComponent`, the pop-up's in-place change). Ending it
    earlier and removing it stay allowed, so a row written before this guard can be cleaned up;
  - a payroll run's item (`setPayrollBatchComponent`, and the run's CSV import names the row at preview), and the
    attendance allowance transfer;
  - a payroll policy's converted-overtime pay item. The policy validator also refuses the rate source on a daily
    policy's own rule, which must keep its own rate.

  The Pay Item save refuses switching an item to `employee_daily_rate` while employees still hold it as a recurring
  (`employment_pay_component`, not superseded, any window, because back pay and reprocessing re-read past windows) or
  payroll run item, with `EmployeeDailyRateRuleInUseError` naming the number of employees. The count is read under the
  saving administrator's row security, like `deletePayComponent`'s in-use guard.

  The kernel's recurring resolution (`resolvePayComponentSet`) still refuses the rule with `PayRuleOneOffOnlyError` as
  the last line of defence. As built, that refusal behaves like `UnsupportedPayComponentError`: it stops the company's
  whole run (nothing is written) rather than becoming one employee's outcome. Making it a per-employee outcome is a
  separate decision.
- **Screens.** The Pay Item editor offers "Per day" with the rate source. The fixed-rate card appears only on an item
  already set that way (or an imported item waiting for a per-day rule); the assistant's catalogue-only panel keeps its
  three input types. Individual Transaction shows, from the server preview, the pay basis, the daily rate used, the
  working days the monthly payroll already pays automatically that month (`eligibleWorkingDays` over the period, the
  employee's tenure and holidays, as the engine counts them), "rate × days", and the in-addition note. Day by day says
  each line uses the rate in force on its own date. The working-day count is an explanation; it does not narrow for a
  company move or a Payroll Exclusion within the month.

## Amendment 7fbcc1e0 revision 2 — a daily-paid employee's days priced at their profile daily rate (17 December 2026)

Board 7fbcc1e0 (approved plan, revision 2): for an employee whose pay mode is Daily, the daily rate applies with no Pay
Item set-up. Revision 1's `employee_daily_rate` rate source stays exactly as decided above, for items set up that way.
No migration (10060, provisionally held, was not needed: see the marker below).

- **Scope.** A one-off Individual Transaction on a Pay Item with no calculation of its own (no rule, or a `fixed` rule;
  `payRuleUsesProfileDailyRate`, core/pay-rule.ts), keyed in Days with a quantity above 0, for an employee whose
  compensation in force on the rate date has pay mode `daily`. Every other case is unchanged: a monthly- or hourly-paid
  employee's entry stays typed; Amount, Qty, Hours or Units stay typed (Amount is how a daily-paid employee is paid a
  fixed sum); items with their own calculation (`formula`, `per_hour`, `per_day` fixed or `employee_daily_rate`,
  `formula_builder`) and the typed kinds (`qty_rate`, `percent_of`, `flat_capped`) keep their behaviour; recurring
  assignments are not involved.
- **One pricing owner.** `deriveIndividualTxnAmountTx` takes the entry style (`profileDailyRate: 'lump' | 'daily'`) from
  every caller that prices a keyed entry: the screen's preview and save, the day-by-day grid, both import passes, the
  pricing marker and open-run re-pricing. Omitted, nothing changes for anyone else. The amount is
  rate × days with the Pay Item's own Rounding applied once (80728604), so RM100 × 30 is 3,000.00 and five
  lines of 1 day at RM100 total 500.00. Callers pricing many lines extend the one `employeeDailyRateFactsTx` read
  (`preloadEmployeeDailyRatesTx`, `preloadIndividualTxnPricingTx`); no line reads compensation on its own.
- **Which date's rate (plan revision 2).** Lump Sum reads the rate in force on the pay month's last day; Day by day reads
  each line's own Effective Date, so a mid-month rate change prices each line at its own date's rate
  (`profileDailyRateDate`). This differs from revision 1's single date rule because the entry style is now recorded:
  a row the profile rate priced carries the `pay_item_rule` marker with `pricing_ref` `profile_daily_rate:lump` or
  `profile_daily_rate:daily` (packs/payroll/individual-calculation.ts). The 5125 check (`payroll_individual_txn_pricing_marker_check`) already accepts that shape
  (method NULL, non-null reference and pricing time), and payroll and `{#Input}` read only the source, so no migration.
  Re-pricing an open run re-reads the rate on the recorded style's date; an Edit keeps the row's style. The Lump Sum
  import layout prices at the month's last day, the withdrawn Day by Day layout at each row's date. A dated day-by-day
  row in the Lump Sum layout is therefore priced at the month-end rate; enter it Day by day on screen for each date's
  own rate.
- **Refusals.** A daily-paid employee with no positive daily rate is refused by name before anything is saved
  (`EmployeeDailyRateUnavailableError` `no_rate`; `dailyRateMissing`). Re-pricing a marked row for an employee no
  longer paid by the day refuses by name (`not_daily`, reported as `formula_failed`) rather than keeping the old figure.
- **Imports.** In the Lump Sum layout a `days` row priced this way replaces any typed Amount, as other calculating items
  do, and the instructions say so. The Day by Day layout accepts `days` on an item with no rule only for an employee paid
  by the day on the row's date. Confirmation re-prices under its locks and refuses `previewChanged` when the figure or
  the employee's pay mode changed. Headings and sheet names are unchanged, so older files are still recognised.
- **Screens and names.** The screen asks `fetchEmployeeDailyRateBasisAction` whether the picked employee is paid by the
  day (rate on the month's last day and the automatic working days), then shows the revision 1 strip, the read-only
  server figure with "Daily rate × days", and on the grid a Daily rate column per line. No arithmetic in the browser.
  "One total for the month" is renamed "Lump Sum" in all six locales (screen, import layout name, template line,
  instructions and the two import refusals); message keys and the stored mode value `lump` are unchanged.

## Amendment 0f4f9b77 — Minutes as an Input Type (17 December 2026)

Board 0f4f9b77 (approved plan, revision 1): a quantity recorded in minutes (30 or 90 minutes of overtime) had to be turned
into hours by hand. `minutes` is appended to the ledger's Input Types (`TXN_UNITS`, lib/payroll-transaction-units.ts) and
to the Formula Builder quantity units (`PAY_FORMULA_QUANTITY_UNITS`, lib/pay-formula-input.ts). The other five keep their
order and behaviour. No migration: `payroll_individual_txn.unit` is free text with no CHECK constraint.

- **Never converted.** A Minutes quantity is stored, listed, exported, imported and shown exactly as keyed: 90 stays 90
  minutes. On a Formula Builder item `{#Input}` is the minutes (method `formula`, priced and re-priced like Qty, Hours,
  Days or Units); a formula that needs hours divides by 60 itself. Nothing in entry, storage, import, display or payroll
  turns minutes into hours, and quantities of different units are never summed together (the panel's group total, the
  payslip's grouped line and the re-priced item summary drop the quantity when units differ, as before).
- **Which items take it (`payRuleAcceptsMinutes`, core/pay-rule.ts).** A Formula Builder item, and an item whose amount
  is typed (no rule, `fixed`, `qty_rate`, `percent_of`, `flat_capped`), where the minutes are kept as the record of the
  typed amount. An item whose own rule prices the keyed quantity keeps its unit: `per_hour` (Hours), `per_day` at a fixed
  or the employee's daily rate (Days), and "Calculated by Formula". For a daily-paid employee on an item with no
  calculation of its own (revision 2 above), only Days is priced at the profile rate; Minutes stays typed, like Hours.
- **Refusals.** The screen offers Minutes only where the item takes it (`TxnPayItem.minutesAllowed`, resolved on the
  server). The Lump Sum import refuses it on a per-hour or per-day item (`inputTypeInvalid`) and on a "Calculated by
  Formula" item (`inputTypeNotAccepted`); the withdrawn Day by Day layout is unchanged (`dailyInputTypeMismatch` /
  `dailyItemUnsupported`). The ledger's component check (`assertTxnComponents`) refuses Minutes on such an item on every
  write path: `TxnQuantityRequiredError` for an item that needs Hours or Days, `InvalidTxnUnitError` otherwise.
- **Display.** "Minutes" in the Input Type list, the quantity box, the transaction list and history, the import result
  and error rows, and "90 minutes" on the payslip screen, the History panel and the payslip PDF
  (`payItemQuantityUnitWord`, core/payslip-earning-lines.ts). The Excel template's Input Types sheet lists it.

## Amendment c6abbfa9 — Overtime Pattern posting priced by the same owner (17 December 2026)

Board c6abbfa9 (approved plan, revision 1; ADR-0123 addendum c6abbfa9): an Overtime Pattern range may post to a Formula
Builder item. The posting is priced here, by `priceOvertimeFormulaQuantityTx`, which shares this owner's run-cycle
resolution and saved-formula evaluation (`calculationCycleTx`, `savedFormulaEvaluationTx`; keyed entry pricing behaves
exactly as before). One employment's overtime for one item and one Convert Unit in a run is evaluated once with
`{#Input}` = the exact group quantity in that unit (up to the formula language's twelve decimals, so it is not limited to
the two decimals a keyed quantity has), the run's company, month and cycle, the month's end as the price date and the
latest overtime date as the work date. It refuses (PayFormulaError) an item that is no longer a Formula ID item, an
unavailable formula, a formula that cannot calculate and a negative result; zero is allowed, because the overtime
statutory floor then decides. It takes no catalogue lock of its own: the transfer, generation and close transactions
already hold the shared Access lock before the run, and the formula runtime checks the Payroll subject itself.

## Amendment — an amount is worked out from the ongoing items it reads (1 January 2027)

Fault found while board 80728604 was reviewed; older than that build. A one-off on a `per_hour`, `per_day` or `formula` item
was worked out from a set of every ongoing item of the employee. One of them linked to a saved formula stopped the
evaluation ("Formula Builder requires an authorized employee and payroll source snapshot"), so the entry form, both import
passes, open-run re-pricing, attendance deductions, overtime posted at a rate and the pay item screen's "Check against an
employee" all refused such a one-off for that employee, although the amount never read the item. An ongoing item that reads
an ORP total stopped them in the same way.

- **Only what is read.** `resolveRuleForEmploymentTx` keeps the employee's rows that the amount reads
  (`payItemRowsReadBy`, core/pay-rule.ts): the items its rule names, the items those name, and the fixed allowances when a
  rule on the way adds them up. Ranks still come from the whole catalogue, and every other row is unable to change the
  amount, so an amount that was worked out before is worked out the same. An item the employee does not have still adds 0.
- **A saved formula that is read is refused by name**, never taken as 0 (`PayItemReadsSavedFormulaError`; `readsSavedFormula`
  on the form and in the import, `READS_SAVED_FORMULA` in the preview). A saved-formula item cannot be one of the fixed
  allowances, so only a rule that names it, or names an item that reads it, is refused. Re-pricing keeps the saved amount
  and the payslip, and names the item. HR enters the amount (Lump Sum, Input Type Amount), which these items accept.
- **Not priced through the formula runtime.** Those amounts were already refused, and working them out here would read the
  employee's formula sources once for each transaction and each import row, and would need the saved-formula item worked out
  before the one-off in a run that is priced again. It is a separate change if HR needs it.
- No migration, and no saved row or payslip changes. Covered by one-off-with-saved-formula-db.test.ts,
  pay-item-rows-read.test.ts and one case each in attendance-deduction-pay-9f9e4adb-db.test.ts and
  payroll-overtime-formula-c6abbfa9-db.test.ts.
