# The two ORP totals count what the payroll holds, one-month entries included

Date: 31 December 2026. Status: built on branch `claude/orp-totals-db45b286` for review (board db45b286, approved plan revision 1,
decisions D1 to D7). No migration. Not installed. This record grants no deployment authority.

It replaces the one-off rule of board 711adcd2 ("an amount entered for one month never raises a daily rate") for the two totals
below and for payroll's own unpaid leave and absence deduction. For "All fixed allowances" that rule stands.

## Context

A pay item has two boxes: Add to Unpaid Leave ORP Calculation and Add to Overtime ORP Calculation. They worked for recurring
amounts only. An Individual Transaction was left out even when its pay item was ticked, an item worked out by a formula was left
out for overtime, and a formula had no way to name the unpaid leave total at all.

## Decisions

1. **Two totals, by name.** *Unpaid Leave ORP (with Basic Salary)* and *Overtime ORP (with Basic Salary)*: Basic Salary plus the
   amounts the ticked pay items have in that payroll, whether fixed, entered for the month, imported or worked out by a formula.
   Nothing entered is RM 0.00; a default amount is never used. In a rule they are the operands `unpaid_leave_orp` and
   `overtime_orp`; in Pay Formula Builder the functions `UnpaidLeaveORP` and `OvertimeORP`.
2. **One owner for the item list, the order and the sum**: `planOrpTotals`, `orpPricingStages` and `sumOrpTotal`
   (`core/pay-rule.ts`). The run, the preview, an entry, an import, a submission, attendance overtime, reprocessing, back pay,
   Pay Formula Builder and the list on the screen all ask it. `core/payroll-orp-totals.ts` reads the rows for many employees at once.
3. **Existing formulas do not change (D1).** "All fixed allowances" still leaves out one-month entries and calculated items.
4. **Payroll's own unpaid leave and absence deduction uses the Unpaid Leave ORP (D2).** A ticked one-month entry raises the daily
   rate of that month only. The divisor and the rounding are unchanged. A one-month entry is an Individual Transaction or an amount
   on the payroll run itself, attendance allowance included.
5. **Never counted, even when ticked (D3):** deductions, benefits not paid in cash, employer contributions, EPF, SOCSO, EIS and PCB.
6. **An item worked out from a total is left out of that total (D4)**, directly or through other items, in both kinds of formula. The
   screen names it. A circle through the *other* total is refused with the names of the items, when a formula is saved and when a
   tick would close it.
7. **Basic Salary in a total is the one the unpaid leave deduction used already (D5):** the full monthly salary for a joiner or leaver;
   in a month with two salaries the two weighted by their days; for a daily or hourly paid employee, what the days or hours earned.
   Recurring amounts count in full and a one-month entry at the amount entered.
8. **Same company, month and cycle only (D6).** Which entries belong to a payroll is the run's own rule, not a second one.
9. **An entry shows an amount from what is entered so far; processing works it out again (D7).** Entries are priced in stages: first
   those that read no total, then those that read a total of them. A changed tick, entry, salary or item marks an open payroll for
   processing again. A closed payroll is never read or written by any of this.
10. **A total is whole or refused.** A reader without payroll authority over the employee, or a missing source, gives "not
    available", never a smaller sum.
11. **The members of a total are not stored with a saved formula.** They are read when the formula runs and recorded with a test
    receipt. Storing them as dependencies would make every tick invalidate every saved formula.

## Consequences

- A company that ticks an item for unpaid leave and pays it for one month gets a larger unpaid leave deduction in that month, and
  smaller EPF, SOCSO, EIS, PCB and HRDF wages, without anyone changing a formula. Before a production install, count the
  one-month entries on items ticked for unpaid leave, with the owner's permission, and tell HR of any company it changes.
- Overtime changes only where HR replaces "Basic salary + All fixed allowances" with the Overtime ORP. Most items are ticked for
  overtime from when the boxes were introduced, so HR should review the ticks first.
- Which items belong in either rate is HR's decision. The product does not decide what counts as wages under the Employment Act.
- The registry, provider and evaluator versions of Pay Formula Builder are unchanged: two functions were added and nothing that
  existed means something else.
