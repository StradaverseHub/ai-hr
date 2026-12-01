# EA corrected income accepts totals-only original payslips (amends ADR-0167)

Status: accepted by the owner, 1 December 2026 ("Yes, build all three"), after a production incident the same day.

## Context

ADR-0167 lets newly generated EA, CP8D and EA-derived reports read an income-tax correction. To do that, the EA
statement (`localization/my/reports.ts`, `eaStatement`) first removes what each corrected payslip originally
contributed to the EA boxes, then adds the corrected Pay Items. Until now it refused to remove anything unless the
original payslip passed `hasCompleteHistoricalEaProvenance`: a saved Pay-Item-by-Pay-Item breakdown
(`statutory.componentLines`) that reconciles exactly to the payslip's allowance and bonus. ADR-0167 states the rule as
"EA routing still requires its complete original evidence; imported display lines do not create that evidence."

Imported payroll history never carries that breakdown. Neither do some older processed payslips. So every company that
imported history and then ran Income Tax Recalculation produced corrections that the EA could not read. On production,
on 1 December 2026, a read-only count found 36 companies and 2,869 employments affected for 2026 (about 39,000
corrected imported payslips and 638 corrected processed payslips without a breakdown). Every EA, CP8D, Borang E and
PCB 2(II) screen for those companies failed with a generic error page, because CP8D asked for each corrected employee's
EA statement and the first refusal ended the whole request.

## Decision

1. **A corrected payslip that has no saved Pay Item lines is reversed on its totals.** When the EA adds up the year,
   such a payslip contributes exactly: basic plus overtime to gross salary, bonus to bonus, and allowance less its
   PCB exemptions to allowances. No routing is ever applied to it, because there are no lines to route
   (`accumulateEaRouting` over no lines returns no deltas). `eaIncomePartsForSource` computes that same contribution
   from the same columns, so removing it is exact. The corrected Pay Items are then added by their reviewed
   classification, as they already are for payslips with lines.
2. **Payslips that do have lines keep the existing rule.** A breakdown that exists but does not reconcile, an
   overtime bucket, a converted-overtime amount or an unknown Pay Item code still refuses that employee. No display
   line is treated as routing evidence. The sentence in ADR-0167 therefore still holds; this decision only adds that
   the absence of lines is itself complete evidence that nothing was routed.
3. **One employee never stops a company's list.** CP8D (and everything built on its population: EA picker, PCB 2(II),
   Borang E) computes every corrected employee's EA income in one set-based read (`eaIncomeForEmployments`), with a
   fixed number of statements however many employees there are (scale rule 2). An employee whose correction still
   cannot be read keeps their row with no gross figure and gets a named readiness issue, so agency files stay blocked
   for them exactly as for a missing tax number, and the screens list everyone else. The EA picker marks that person and
   does not let them be ticked. Exporting or recording that return refuses, naming them, rather than leave their income
   out of a filed total.
4. **Screens catch the refusal.** A `PayrollTaxBasisError` that is not tied to one employee (for example a malformed
   saved correction) is shown as its plain message on the statutory screens and EA downloads, not as a generic error.

## Consequences

- Corrected EA income for the 36 affected companies becomes available without any data change, migration or
  recalculation. Original payslips, imports, corrections and filed artefacts are unchanged.
- EA figures for a payslip without a breakdown come out as: original totals removed, corrected items added. A test pins
  that the removal equals what the EA added for that payslip.
- No tax rule, rate, relief, PCB method or Pay Item setting changes. Staging acceptance and a separately authorized
  production install remain required.
