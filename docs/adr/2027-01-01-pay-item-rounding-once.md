# A pay item's calculated amount is rounded once, by its own Rounding

Date: 1 January 2027. Status: built on branch `claude/pay-item-rounding-80728604` for review (board 80728604, approved plan
revision 1, decisions D1 to D3). No migration: `pay_component.rounding_method` is text without a check constraint. Not
installed. This record grants no deployment authority.

It replaces the rounding part of [ADR-0035](0035-payroll-config-pay-component-completion.md) (1A, #15).

## Context

Three functions turned a calculation into money and disagreed. Two of them rounded to the nearest sen first and then again by
the method, so Round down paid RM2.00 for 1.99999999 and Nearest RM paid RM101.00 for 100.4996. "Exact (no rounding)" gave the
nearest sen. Overtime posted at an hourly or daily rate ignored the setting, and a transaction priced by the item's own
calculation was saved to the nearest sen and paid by the setting, so the saved and the paid amount could differ.

## Decisions

1. **One function.** `roundPayItemAmount` in `lib/pay-item-rounding.ts` is the only place a pay item calculation becomes ringgit
   and sen: the run, saved formulas, back pay, ORP totals, entered and imported transactions, overtime, attendance deductions,
   the rule preview and the formula test. It works in exact decimals, multiplies by the paid days before it divides by the days
   of the month, settles the noise of a binary number at 8 decimals, and applies the method once.
2. **Six methods, in the order of the list.** Exact cuts after two decimals, toward zero; decision 6 is its one exception. Nearest cent is what Exact used to do.
   Nearest 5 Cents is new. Nearest RM, Round up and Round down give whole ringgit. Exactly halfway moves away from zero.
3. **An unknown value is refused** (`invalidRounding`, `UnknownRoundingMethodError`). Reading it as Exact would pay another amount.
4. **A saved one-off amount is final.** It is rounded when it is priced and paid as saved (`settled`). An amount a person typed is
   paid as typed, whatever the item's Rounding. Recurring amounts still follow the item in the run.
5. **Changing an item's Rounding re-prices its system-priced rows in an open run.** Each run works the price out again and writes
   the row when the amount differs. The pricing mark (`pricing_ref`) stays the hash of the rule: the amount already shows the
   change, and a new hash would rewrite every marked row once for nothing.
6. **Overtime under a legal minimum is never cut below it.** Owner decision, 1 January 2027 ("Protect the minimum"): an exception
   to D1, where Exact never rounds up, and for this overtime only. The minimum is a rounded figure, so the legal rate itself can
   miss it by the part of a sen that Exact drops: RM3,000 and 1.5 hours are 32.445, and the minimum is kept as 32.45. Payroll pays
   32.45. `overtimePayPerLine` (`lib/overtime-minimum-pay.ts`) splits each item's amount over its dates with the item's own
   Rounding. Where a date is then below its minimum, every Exact item on that date pays `exactPayItemToNearestCent` for the whole
   group and is split again, until no date is short or nothing is left to raise. The check is on the amount paid, and refuses
   (`statutoryFloor`) as before. Overtime without a minimum, or still at it after the cut, stays cut. A whole-ringgit, Nearest
   5 Cents or Nearest cent item below the minimum is refused, never raised. Only overtime that a pattern posts to Payroll is
   checked against a minimum; entered, imported and recurring overtime was not checked before and is not now.
7. **Amounts saved under the old rule are recognised, and never decide what is paid.** Closed months keep theirs: back pay (decision
   8) and a second run of the month use `payItemAmountBeforeSingleRounding`. An open run also keeps its old amounts until it is processed
   again, so the import, the check of a Transaction Submission and the entry form's "identical entry" warning look for a
   system-priced row by both amounts: what it is priced at now, and what the same calculation was saved as (`amountBefore`: the
   nearest sen for a price rule, the nearest sen and then the method for a saved formula). Run or month, employee, item, input
   type, quantity and date must match as before. Two typed amounts one sen apart stay two entries.
8. **Back pay works the old and the new amount out with the same single rounding**, each row of an item on its own, then added. It
   pays the new amount less the old one and less what earlier back pay paid
   ([record](2027-01-01-back-pay-works-a-paid-month-out-once.md)). Taking the old amount under the old rule was rejected: an item
   that does not follow the salary would get a line for a sen. The old rule only recognises two things: a saved formula calculation
   of the closed month, and an earlier back pay that already paid the month in full. Such a back pay can be a sen (a ringgit for
   the whole-ringgit methods) off today's figure. The next change that moves that month's salary settles it, and the month then
   ends at today's figure. A change that leaves the salary where it is gets no line for it.

Basic Salary, EPF, SOCSO, SKBBK, EIS, tax and the company's rounding of total pay keep their own owners.

## Rollback

Code from before this record does not know `nearest_cent` and `nearest_5_cents` and would read them as Exact. Before a rollback,
set items on those two methods to another one.
